#!/usr/bin/env bash
# LearnVist Android APK 构建脚本（零 Gradle，直接用 Android SDK 命令行工具链）
#
# 用法：
#   android/build-apk.sh                 # 构建并签名（默认读取 ~/.android-keys/learnvist-release.jks）
#   ANDROID_HOME=... android/build-apk.sh
#   KEYSTORE=/path/to/keystore.jks KEYSTORE_PASS_FILE=/path/to/pass android/build-apk.sh
#   UNSIGNED=1 android/build-apk.sh      # 只构建未签名 APK
#   DEBUG=1 android/build-apk.sh         # 调试包（android:debuggable + WebView 远程调试），仅用于 adb 端到端验证
#
# 依赖：JDK 17（javac）、Android SDK（platforms;android-34、build-tools;34.0.0）、python3
# 产物：dist/LearnVist-v<versionName>.apk
set -euo pipefail

AND="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$AND/.." && pwd)"
BUILD="$AND/build"
DIST="$ROOT/dist"
WEB_FILES=(index.html styles.css data.js auth.js app.js)

VERSION_NAME="$(sed -n 's/.*android:versionName="\([^"]*\)".*/\1/p' "$AND/AndroidManifest.xml" | head -1)"
VERSION_NAME="${VERSION_NAME:-1.0.0}"

# ---- JDK ----
if [ -z "${JAVA_HOME:-}" ] && [ -x /usr/libexec/java_home ]; then
  JAVA_HOME="$(/usr/libexec/java_home -v 17 2>/dev/null || true)"
fi
if [ -n "${JAVA_HOME:-}" ] && [ -x "$JAVA_HOME/bin/javac" ]; then
  export JAVA_HOME
  export PATH="$JAVA_HOME/bin:$PATH"
fi
if ! command -v javac >/dev/null 2>&1; then
  echo "找不到 javac：请安装 JDK 17 并设置 JAVA_HOME" >&2
  exit 1
fi

# ---- Android SDK ----
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
if [ -z "$SDK" ]; then
  for d in "$HOME/Library/Android/sdk" "$HOME/Android/Sdk"; do
    if [ -d "$d" ]; then SDK="$d"; break; fi
  done
fi
if [ -z "$SDK" ] || [ ! -d "$SDK" ]; then
  echo "找不到 Android SDK：请设置 ANDROID_HOME（需含 platforms/android-34 与 build-tools/34.0.0）" >&2
  exit 1
fi

# 选择 build-tools（优先 34.0.0，否则用已安装的最新版）
BT="$SDK/build-tools/34.0.0"
if [ ! -x "$BT/aapt2" ]; then
  BT="$(ls -1d "$SDK"/build-tools/* 2>/dev/null | sort -V | tail -1 || true)"
fi
if [ -z "$BT" ] || [ ! -x "$BT/aapt2" ]; then
  echo "找不到 build-tools（需要 aapt2/d8/zipalign/apksigner）" >&2
  exit 1
fi

# 选择 platform（优先 android-34，否则用已安装的最高版本）
PLATFORM="$SDK/platforms/android-34/android.jar"
if [ ! -f "$PLATFORM" ]; then
  ALT="$(ls -1d "$SDK"/platforms/android-*/android.jar 2>/dev/null | sort -V | tail -1 || true)"
  PLATFORM="${ALT:-}"
fi
if [ -z "$PLATFORM" ] || [ ! -f "$PLATFORM" ]; then
  echo "找不到 android.jar（需要 platforms;android-34）" >&2
  exit 1
fi

AAPT2="$BT/aapt2"
D8="$BT/d8"
ZIPALIGN="$BT/zipalign"
APKSIGNER="$BT/apksigner"

echo "==> JDK: ${JAVA_HOME:-$(command -v javac)}"
echo "==> SDK: $SDK"
echo "==> build-tools: $(basename "$BT") / platform: $(basename "$(dirname "$PLATFORM")")"

# ---- 1) 准备构建目录与网页资源 ----
rm -rf "$BUILD"
mkdir -p "$BUILD/assets/www" "$BUILD/gen" "$BUILD/classes" "$BUILD/dex" "$DIST"
for f in "${WEB_FILES[@]}"; do
  if [ ! -f "$ROOT/$f" ]; then
    echo "缺少网页文件：$ROOT/$f" >&2
    exit 1
  fi
  cp "$ROOT/$f" "$BUILD/assets/www/$f"
done

# ---- 2) 编译与链接资源（含 assets、AndroidManifest） ----
echo "==> aapt2 compile"
"$AAPT2" compile --dir "$AND/res" -o "$BUILD/res.zip"

echo "==> aapt2 link"
LINK_ARGS=(
  -o "$BUILD/base.apk"
  -I "$PLATFORM"
  --manifest "$AND/AndroidManifest.xml"
  --java "$BUILD/gen"
  -A "$BUILD/assets"
  --no-version-vectors
)
if [ "${DEBUG:-0}" = "1" ]; then
  LINK_ARGS+=(--debug-mode)
fi
"$AAPT2" link "${LINK_ARGS[@]}" "$BUILD/res.zip"

# ---- 3) 编译 Java 源码 ----
echo "==> javac"
MAIN_CLASS="$BUILD/classes/com/mastersumcloud/learnvist/MainActivity.class"
# shellcheck disable=SC2046
javac --release 8 -encoding UTF-8 -Xlint:-options \
  -cp "$PLATFORM" \
  -d "$BUILD/classes" \
  "$BUILD/gen/com/mastersumcloud/learnvist/R.java" \
  "$AND/src/com/mastersumcloud/learnvist/MainActivity.java"

# ---- 4) dex ----
echo "==> d8"
# shellcheck disable=SC2046
"$D8" --lib "$PLATFORM" --min-api 24 --output "$BUILD/dex" \
  $(find "$BUILD/classes" -name '*.class' | sort)

# ---- 5) 组装 APK：加入 classes.dex，resources.arsc 必须不压缩存储（Android 11+ 要求） ----
echo "==> package"
python3 - "$BUILD/base.apk" "$BUILD/dex/classes.dex" "$BUILD/unaligned.apk" <<'PY'
import sys, zipfile

base, dex, out = sys.argv[1], sys.argv[2], sys.argv[3]
with zipfile.ZipFile(base) as zin, zipfile.ZipFile(out, 'w') as zout:
    for item in zin.infolist():
        data = zin.read(item.filename)
        zi = zipfile.ZipInfo(item.filename, date_time=item.date_time)
        zi.external_attr = item.external_attr
        zi.compress_type = zipfile.ZIP_STORED if item.filename == 'resources.arsc' else item.compress_type
        zout.writestr(zi, data)
    zi = zipfile.ZipInfo('classes.dex', date_time=(2026, 1, 1, 0, 0, 0))
    zi.compress_type = zipfile.ZIP_STORED
    zi.external_attr = 0o644 << 16
    zout.writestr(zi, open(dex, 'rb').read())
PY

# ---- 6) 4 字节对齐 ----
echo "==> zipalign"
"$ZIPALIGN" -f -p 4 "$BUILD/unaligned.apk" "$BUILD/aligned.apk"
"$ZIPALIGN" -c -p 4 "$BUILD/aligned.apk" >/dev/null

# ---- 7) 签名 ----
KEYSTORE="${KEYSTORE:-$HOME/.android-keys/learnvist-release.jks}"
KEY_ALIAS="${KEY_ALIAS:-learnvist}"
PASS_FILE="${KEYSTORE_PASS_FILE:-$HOME/.android-keys/learnvist-release.pass}"
OUT_PREFIX="$DIST/LearnVist-v$VERSION_NAME"
if [ "${DEBUG:-0}" = "1" ]; then
  OUT_PREFIX="$OUT_PREFIX-debug"
fi

if [ "${UNSIGNED:-0}" = "1" ] || [ ! -f "$KEYSTORE" ] || [ ! -f "$PASS_FILE" ]; then
  OUT="$OUT_PREFIX-unsigned.apk"
  cp "$BUILD/aligned.apk" "$OUT"
  echo "==> 未签名（未找到签名密钥或设置了 UNSIGNED=1）：$OUT"
  echo "    签名需要：$KEYSTORE 与 $PASS_FILE（chmod 600），或通过 KEYSTORE / KEYSTORE_PASS_FILE 指定"
else
  OUT="$OUT_PREFIX.apk"
  echo "==> apksigner sign"
  "$APKSIGNER" sign \
    --ks "$KEYSTORE" \
    --ks-key-alias "$KEY_ALIAS" \
    --ks-pass "file:$PASS_FILE" \
    --key-pass "file:$PASS_FILE" \
    --out "$OUT" \
    "$BUILD/aligned.apk"
  echo "==> apksigner verify"
  "$APKSIGNER" verify --verbose --print-certs "$OUT" | sed -n '1,12p'
fi

# ---- 8) 自检输出 ----
echo "==> APK 信息"
"$AAPT2" dump badging "$OUT" | grep -E "^(package|sdkVersion|targetSdkVersion|application-label|launchable-activity|uses-permission)" || true
echo "==> 产物：$OUT ($(du -h "$OUT" | awk '{print $1}'))"
echo "BUILD_OK $OUT"

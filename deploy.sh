#!/usr/bin/env bash
# Guess · 语境记单词 —— 自动部署脚本
#
# 用法：
#   ./deploy.sh                 部署（服务器地址来自 DEPLOY_HOST 或本地未跟踪文件 .deploy-target）
#   ./deploy.sh <host>          部署到指定服务器（需已配置好部署公钥）
#   ./deploy.sh --check         只校验：线上 5 个文件是否与本地逐字节一致（不修改任何东西）
#   ./deploy.sh --rollback      回滚到服务器上最近一次部署前的备份
#   ./deploy.sh --help          显示用法
#
# 环境变量：DEPLOY_HOST / DEPLOY_KEY / DEPLOY_TARGET_FILE
# 产物：/var/www/guess（5 个静态文件）；每次部署前自动备份到 /var/www/.guess-backup/<时间戳>，保留最近 5 份
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
HOST="${DEPLOY_HOST:-}"
TARGET_FILE="${DEPLOY_TARGET_FILE:-$ROOT/.deploy-target}"
if [ -z "$HOST" ] && [ -f "$TARGET_FILE" ]; then
  HOST="$(tr -d '[:space:]' < "$TARGET_FILE")"
fi
MODE="deploy"
case "${1:-}" in
  --check)    MODE="check" ;;
  --rollback) MODE="rollback" ;;
  --help|-h)  sed -n '2,12p' "$0"; exit 0 ;;
  "")         ;;
  -*)         echo "未知参数：$1（用 --help 查看用法）" >&2; exit 2 ;;
  *)          HOST="$1" ;;
esac
if [ -z "$HOST" ]; then
  echo "未指定部署服务器：请用 ./deploy.sh <host>、环境变量 DEPLOY_HOST，或在项目根目录 .deploy-target 中写入主机地址。" >&2
  exit 2
fi

KEY="${DEPLOY_KEY:-$HOME/.ssh/guess_deploy}"
SITE_DIR="/var/www/guess"
BACKUP_DIR="/var/www/.guess-backup"
CONF_REMOTE="/etc/nginx/conf.d/guess.conf"
FILES=(index.html styles.css data.js app.js auth.js)
SSH_CMD=(ssh -i "$KEY" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15)
SSH_STR="${SSH_CMD[*]}"
URL="http://$HOST/"

for f in "${FILES[@]}"; do
  if [ ! -f "$ROOT/$f" ]; then
    echo "缺少站点文件：$ROOT/$f" >&2
    exit 1
  fi
done

if [ "$MODE" != "check" ] && [ ! -f "$KEY" ]; then
  echo "找不到部署私钥：$KEY" >&2
  echo "请先向项目负责人获取部署私钥并放到该路径（chmod 600），不要把私钥写入仓库或文档。" >&2
  exit 1
fi

remote() { "${SSH_CMD[@]}" "root@$HOST" "$@"; }
local_sha() { shasum -a 256 "$ROOT/$1" | awk '{print $1}'; }

# ---- 校验 1：服务器上的文件与本地逐字节一致 ----
verify_server_sums() {
  local out f rsum lsum bad=0
  out=$(remote "cd '$SITE_DIR' 2>/dev/null && sha256sum ${FILES[*]} 2>/dev/null" || true)
  for f in "${FILES[@]}"; do
    rsum=$(printf '%s\n' "$out" | awk -v f="$f" '$2==f { print $1 }')
    lsum=$(local_sha "$f")
    if [ -n "$rsum" ] && [ "$rsum" = "$lsum" ]; then
      echo "  [OK] 服务器文件一致：$f"
    else
      echo "  [FAIL] 服务器文件与本地不一致：$f" >&2
      bad=1
    fi
  done
  return $bad
}

# ---- 校验 2：通过公网 HTTP 访问到的内容与本地一致（部署/巡检用） ----
verify_http_sums() {
  local f code live_sum lsum bad=0 tmp
  tmp="$(mktemp -d)"
  for f in "${FILES[@]}"; do
    code=$(curl -sS --max-time 20 -o "$tmp/$f" -w '%{http_code}' "$URL$f" || true)
    lsum=$(local_sha "$f")
    if [ "$code" != "200" ]; then
      echo "  [FAIL] HTTP $URL$f 返回 ${code}（期望 200）" >&2
      bad=1
      continue
    fi
    live_sum=$(shasum -a 256 "$tmp/$f" | awk '{print $1}')
    if [ "$live_sum" = "$lsum" ]; then
      echo "  [OK] 线上内容一致：$URL$f"
    else
      echo "  [FAIL] 线上内容与本地不一致：$URL$f（可能是缓存或上传未生效）" >&2
      bad=1
    fi
  done
  rm -rf "$tmp"
  return $bad
}

# ---- 校验 3：只要求线上 5 个文件都能 200 访问（回滚后用） ----
verify_http_alive() {
  local f code bad=0
  for f in "${FILES[@]}"; do
    code=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code}' "$URL$f" || true)
    if [ "$code" = "200" ]; then
      echo "  [OK] 线上可访问：$URL$f"
    else
      echo "  [FAIL] HTTP $URL$f 返回 ${code}" >&2
      bad=1
    fi
  done
  return $bad
}

case "$MODE" in
  check)
    echo "校验线上站点：$URL"
    verify_http_sums
    echo "校验通过：线上 5 个文件与本地完全一致。"
    ;;

  rollback)
    latest=$(remote "ls -1dt '$BACKUP_DIR'/* 2>/dev/null | head -n 1" || true)
    if [ -z "$latest" ]; then
      echo "回滚失败：服务器 $BACKUP_DIR 下没有可用备份。" >&2
      exit 1
    fi
    echo "回滚到备份：$latest"
    remote "rsync -a --delete '$latest/' '$SITE_DIR/' && chown -R root:root '$SITE_DIR'"
    verify_http_alive
    echo "回滚完成：${URL}（线上已恢复为 $latest 的内容）"
    ;;

  deploy)
    # 1) 部署前备份当前线上版本（保留最近 5 份）
    echo "==> 备份当前线上版本"
    remote "set -e
      mkdir -p '$SITE_DIR' '$BACKUP_DIR'
      if [ -f '$SITE_DIR/index.html' ]; then
        ts=\$(date +%Y%m%d-%H%M%S)
        cp -a '$SITE_DIR' \"$BACKUP_DIR/\$ts\"
        ls -1dt '$BACKUP_DIR'/* | tail -n +6 | xargs -r rm -rf
        echo \"  已备份到 $BACKUP_DIR/\$ts\"
      else
        echo '  首次部署，无需备份'
      fi"

    # 2) 同步站点静态文件（只上传站点需要的 5 个文件，不碰服务器上其他东西）
    echo "==> 同步静态文件到 $SITE_DIR"
    rsync -az --delete -e "$SSH_STR" \
      --include='index.html' --include='styles.css' --include='data.js' --include='app.js' --include='auth.js' --exclude='*' \
      "$ROOT/" "root@$HOST:$SITE_DIR/"
    remote "chown -R root:root '$SITE_DIR'"

    # 3) 同步 nginx 站点配置（内容有变化才上传并 reload）
    if [ -f "$ROOT/deploy/guess.conf" ]; then
      NEW_SUM=$(shasum -a 256 "$ROOT/deploy/guess.conf" | awk '{print $1}')
      OLD_SUM=$(remote "sha256sum '$CONF_REMOTE' 2>/dev/null | awk '{print \$1}'" || true)
      if [ "$NEW_SUM" != "$OLD_SUM" ]; then
        scp -i "$KEY" -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new "$ROOT/deploy/guess.conf" "root@$HOST:$CONF_REMOTE"
        remote "nginx -t && systemctl reload nginx"
        echo "  nginx 配置已更新并重载"
      fi
    fi

    # 4) 确保 nginx 在运行并自检
    echo "==> 服务器自检"
    remote "systemctl is-active --quiet nginx || systemctl enable --now nginx; curl -fsS --max-time 10 -o /dev/null -w '  服务器本地自检: %{http_code}\n' http://127.0.0.1/"

    # 5) 逐字节校验（服务器端 + 公网 HTTP 两端都要一致）
    echo "==> 校验部署结果"
    verify_server_sums
    verify_http_sums
    echo "部署完成：${URL}（全部校验通过）"
    ;;
esac

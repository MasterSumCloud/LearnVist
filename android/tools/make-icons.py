#!/usr/bin/env python3
"""生成 LearnVist 启动图标：深绿圆角底 + 米白斜体衬线 L + 落在 L 脚上的橘色太阳（点）。

与网页 favicon / 首页 logo 的 SVG 使用同一套 64 单位坐标：
- 底板圆角 rx = 14.4 / 64
- L 字形墨迹高度 35.84 / 64，左缘 11.32 / 64，基线 49.91 / 64
- 橘色太阳圆心 (49.24, 45.55) / 64，半径 4.35 / 64

依赖 Pillow；仅在需要重做图标时运行：
    python3 android/tools/make-icons.py
"""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "..", "res")

BG = (28, 37, 33, 255)        # #1C2521
CREAM = (255, 246, 233, 255)  # #FFF6E9
SUN = (217, 85, 42, 255)      # #D9552A
FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Georgia Bold Italic.ttf",
    "/System/Library/Fonts/Supplemental/Georgia Italic.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-BoldItalic.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Italic.ttf",
]

# 以 64 单位设计稿为准，换算成相对 L 字形墨迹高度 h 的比例
SUN_R_RATIO = 4.35 / 35.84        # 太阳半径 / 字高
SUN_CX_OFFSET_RATIO = 1.55 / 35.84  # 太阳圆心相对 L 右缘的偏移 / 字高
SUN_CY_RISE_RATIO = 4.36 / 35.84    # 太阳圆心高出基线 / 字高
# 整枚标记（L + 太阳）的墨迹宽度 / 字高
MARK_W_RATIO = 1440 / 1419 + SUN_CX_OFFSET_RATIO + SUN_R_RATIO


def pick_font():
    for p in FONT_CANDIDATES:
        if os.path.exists(p):
            return p
    raise SystemExit("找不到可用的斜体衬线字体，请修改 FONT_CANDIDATES")


def draw_mark(img, font_path, glyph_h, left, bottom):
    """把 L + 太阳画进 img：L 墨迹高 glyph_h，墨迹左缘 left，基线 bottom。"""
    draw = ImageDraw.Draw(img)
    probe = ImageFont.truetype(font_path, 1000)
    l, t, r, b = draw.textbbox((0, 0), "L", font=probe)
    size = max(10, int(round(1000 * glyph_h / (b - t))))
    font = ImageFont.truetype(font_path, size)
    l, t, r, b = draw.textbbox((0, 0), "L", font=font)
    # 以墨迹包围盒对齐：左缘 = left，底边（基线）= bottom
    x = left - l
    y = bottom - b
    draw.text((x, y), "L", font=font, fill=CREAM)

    glyph_right = x + r
    glyph_bottom = y + b
    rad = glyph_h * SUN_R_RATIO
    cx = glyph_right + glyph_h * SUN_CX_OFFSET_RATIO
    cy = glyph_bottom - glyph_h * SUN_CY_RISE_RATIO
    draw.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=SUN)


def legacy_icon(font_path, size):
    """旧版图标（API < 26 与通知栏备用）：圆角深绿方块 + 米白 L + 橘色太阳。"""
    big = 1024
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, big - 1, big - 1], radius=int(big * 0.225), fill=BG)
    draw_mark(img, font_path, glyph_h=big * 0.56, left=big * 11.32 / 64, bottom=big * 49.91 / 64)
    # 轻微内描边，提升在浅色壁纸上的边缘质感
    d.rounded_rectangle([big // 64, big // 64, big - big // 64 - 1, big - big // 64 - 1],
                        radius=int(big * 0.205), outline=(255, 246, 233, 24), width=max(2, big // 256))
    return img.resize((size, size), Image.LANCZOS)


def adaptive_foreground(font_path, size=432):
    """自适应图标前景（108dp 画布）：透明底 + 安全区内的居中标记（L + 太阳）。"""
    big = size * 4
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    glyph_h = big * 0.40
    mark_w = glyph_h * MARK_W_RATIO
    left = (big - mark_w) / 2
    bottom = (big + glyph_h) / 2
    draw_mark(img, font_path, glyph_h=glyph_h, left=left, bottom=bottom)
    return img.resize((size, size), Image.LANCZOS)


def main():
    font_path = pick_font()
    densities = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
    for name, px in densities.items():
        out = os.path.join(RES, "mipmap-" + name, "ic_launcher.png")
        os.makedirs(os.path.dirname(out), exist_ok=True)
        legacy_icon(font_path, px).save(out, "PNG", optimize=True)
        print("wrote", os.path.relpath(out, HERE), px)

    fg = adaptive_foreground(font_path, 432)
    out = os.path.join(RES, "drawable-xxxhdpi", "ic_launcher_foreground.png")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    fg.save(out, "PNG", optimize=True)
    print("wrote", os.path.relpath(out, HERE), fg.size)

    # 额外导出一张 512 的预览图，方便 README / 商店使用
    preview_dir = os.path.join(HERE, "..", "..", "docs", "screenshots")
    os.makedirs(preview_dir, exist_ok=True)
    legacy_icon(font_path, 512).save(os.path.join(preview_dir, "app-icon.png"), "PNG", optimize=True)
    print("wrote docs/screenshots/app-icon.png 512")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""生成 LearnVist 启动图标（与网页 favicon 一致的深绿底 + 米白斜体 G）。

依赖 Pillow；仅在需要重做图标时运行：
    python3 android/tools/make-icons.py
"""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
RES = os.path.join(HERE, "..", "res")

BG = (28, 37, 33, 255)        # #1C2521
CREAM = (255, 246, 233, 255)  # #FFF6E9
FONT_CANDIDATES = [
    "/System/Library/Fonts/Supplemental/Georgia Bold Italic.ttf",
    "/System/Library/Fonts/Supplemental/Georgia Italic.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-BoldItalic.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Italic.ttf",
]


def pick_font():
    for p in FONT_CANDIDATES:
        if os.path.exists(p):
            return p
    raise SystemExit("找不到可用的斜体衬线字体，请修改 FONT_CANDIDATES")


def draw_centered_g(img, font_path, target_height_ratio, fill):
    """在透明画布中央画一个 G，使其字形高度约占画布的 target_height_ratio。"""
    w, h = img.size
    draw = ImageDraw.Draw(img)
    probe = ImageFont.truetype(font_path, 1000)
    l, t, r, b = draw.textbbox((0, 0), "G", font=probe)
    glyph_h = b - t
    size = max(10, int(round(1000 * (h * target_height_ratio) / glyph_h)))
    font = ImageFont.truetype(font_path, size)
    l, t, r, b = draw.textbbox((0, 0), "G", font=font)
    # 视觉居中：斜体 G 右侧留白略多，向左轻移一点
    x = (w - (r - l)) / 2 - l - w * 0.012
    y = (h - (b - t)) / 2 - t - h * 0.01
    draw.text((x, y), "G", font=font, fill=fill)


def legacy_icon(font_path, size):
    """旧版图标（API < 26 与通知栏备用）：圆角深绿方块 + 米白 G。"""
    big = 1024
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([0, 0, big - 1, big - 1], radius=int(big * 0.225), fill=BG)
    draw_centered_g(img, font_path, 0.62, CREAM)
    # 轻微内描边，提升在浅色壁纸上的边缘质感
    d.rounded_rectangle([big // 64, big // 64, big - big // 64 - 1, big - big // 64 - 1],
                        radius=int(big * 0.205), outline=(255, 246, 233, 24), width=max(2, big // 256))
    return img.resize((size, size), Image.LANCZOS)


def adaptive_foreground(font_path, size=432):
    """自适应图标前景（108dp 画布）：透明底 + 安全区内的米白 G。"""
    big = size * 4
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw_centered_g(img, font_path, 0.36, CREAM)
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

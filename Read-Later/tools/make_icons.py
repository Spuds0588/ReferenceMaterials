#!/usr/bin/env python3
"""Generate the Read Later app icons.

The mark is a white bookmark ribbon on black, drawn from primitives and
downscaled with Lanczos so it stays crisp at every size.

Usage:  python3 tools/make_icons.py

Writes:
  icons/icon-192.png            192x192  rounded square
  icons/icon-512.png            512x512  rounded square
  icons/icon-maskable-512.png   512x512  full bleed, content inside the
                                          Android mask safe zone
  icons/apple-touch-icon.png    180x180  full square
  icons/favicon-32.png          32x32
  favicon.ico                  16/32/48

The SVG files (icons/icon.svg, icons/bookmark-source.svg) are written too.
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"

SUPERSAMPLE = 4
BLACK = (0, 0, 0)
WHITE = (255, 255, 255)


def mark(size: int, maskable: bool, rounded: bool = True) -> Image.Image:
    s = size * SUPERSAMPLE
    icon = Image.new("RGBA", (s, s), (0, 0, 0, 0))

    if maskable:
        ImageDraw.Draw(icon).rectangle((0, 0, s - 1, s - 1), fill=BLACK + (255,))
        content_scale = 0.72
        origin = s * (1 - content_scale) / 2
        scale = s * content_scale
    else:
        if rounded:
            mask = Image.new("L", (s, s), 0)
            radius = round(s * 0.215)
            ImageDraw.Draw(mask).rounded_rectangle(
                (0, 0, s - 1, s - 1), radius=radius, fill=255
            )
            ImageDraw.Draw(icon).rectangle((0, 0, s - 1, s - 1), fill=BLACK + (255,))
            icon.putalpha(mask)
        else:
            ImageDraw.Draw(icon).rectangle((0, 0, s - 1, s - 1), fill=BLACK + (255,))
        scale = s
        origin = 0.0

    def p(x: float, y: float) -> tuple:
        return (origin + x / 512 * scale, origin + y / 512 * scale)

    draw = ImageDraw.Draw(icon)
    unit = scale / 512

    # Bookmark ribbon: rounded top, straight sides, V notch cut from the bottom.
    draw.rounded_rectangle(
        (p(170, 106), p(342, 200)), radius=max(1, round(22 * unit)), fill=WHITE
    )
    draw.rectangle((p(170, 140), p(342, 418)), fill=WHITE)
    notch_fill = BLACK + (255,) if maskable else (0, 0, 0, 0)
    draw.polygon([p(170, 418), p(342, 418), p(256, 330)], fill=notch_fill)

    return icon.resize((size, size), Image.LANCZOS)


SVG_ICON = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="110" fill="#000000"/>
<path d="M192 106h128a22 22 0 0 1 22 22v290l-86-88-86 88V128a22 22 0 0 1 22-22Z" fill="#ffffff"/>
</svg>
"""

SVG_SOURCE = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none">
<path fill-rule="evenodd" clip-rule="evenodd" d="M4 1a1 1 0 0 0-1 1v13l5-5 5 5V2a1 1 0 0 0-1-1H4Z" fill="#000000"/>
</svg>
"""


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    targets = [
        ("icon-192.png", 192, False, True),
        ("icon-512.png", 512, False, True),
        ("icon-maskable-512.png", 512, True, False),
        ("apple-touch-icon.png", 180, False, False),
        ("favicon-32.png", 32, False, True),
    ]
    for name, size, maskable, rounded in targets:
        path = OUT / name
        mark(size, maskable, rounded).save(path, "PNG", optimize=True)
        print(f"wrote {path.relative_to(ROOT)} ({size}x{size})")

    ico_sizes = [16, 32, 48]
    frames = [mark(n, False, True) for n in ico_sizes]
    favicon = ROOT / "favicon.ico"
    frames[-1].save(favicon, format="ICO", sizes=[(n, n) for n in ico_sizes])
    print(f"wrote {favicon.relative_to(ROOT)}")

    (OUT / "icon.svg").write_text(SVG_ICON, encoding="utf-8")
    (OUT / "bookmark-source.svg").write_text(SVG_SOURCE, encoding="utf-8")
    print("wrote icons/icon.svg and icons/bookmark-source.svg")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""dot-ui Glass UI: a frosted copy of the wallpaper, for the glass widgets and Quick Settings.

  glassbg.py PICTURE WIDTH HEIGHT dark|light OUT.jpg

The picture is fitted the way GNOME's 'zoom' option shows it (cover, centred), blurred
strongly, then toned: darker for dark mode, milkier for light mode. Glass surfaces show
the part of this image that lies behind them, so they look like frosted glass with no
live blur (no cost while running, rounded corners stay clean).
"""
import sys

from PIL import Image, ImageEnhance, ImageFilter, ImageOps


def main():
    src, w, h, mode, out = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4], sys.argv[5]
    im = Image.open(src)
    im = ImageOps.exif_transpose(im).convert('RGB')
    im = ImageOps.fit(im, (w, h), Image.LANCZOS)
    small = im.resize((max(1, w // 4), max(1, h // 4)), Image.LANCZOS)
    small = small.filter(ImageFilter.GaussianBlur(14))
    im = small.resize((w, h), Image.BICUBIC).filter(ImageFilter.GaussianBlur(3))
    im = ImageEnhance.Color(im).enhance(1.18)
    if mode == 'light':
        im = Image.blend(im, Image.new('RGB', im.size, (255, 255, 255)), 0.48)
    elif mode == 'paneldark':
        # Quick Settings in dark mode: lighter smoky glass, more of the picture shows through
        im = ImageEnhance.Brightness(im).enhance(0.66)
        im = Image.blend(im, Image.new('RGB', im.size, (24, 24, 28)), 0.12)
    else:
        # dark glass: smoky, mostly black, a little of the picture's colour shows through
        im = ImageEnhance.Brightness(im).enhance(0.40)
        im = Image.blend(im, Image.new('RGB', im.size, (10, 10, 12)), 0.38)
    im.save(out, 'JPEG', quality=90)


if __name__ == '__main__':
    main()

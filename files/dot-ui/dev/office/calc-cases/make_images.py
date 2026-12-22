#!/usr/bin/env python3
"""Imaginary table pictures for the scan test cases: a clean one, a phone-photo-like one and a hand-made invoice."""
import os, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter
HERE = os.path.dirname(os.path.abspath(__file__))
F = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
FB = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'


def table(rows, title, widths, aligns, path, grid=True, total=True):
    W = sum(widths) + 120
    H = 170 + 58 * len(rows)
    im = Image.new('RGB', (W, H), 'white')
    dr = ImageDraw.Draw(im)
    f, fb, ft = ImageFont.truetype(F, 26), ImageFont.truetype(FB, 26), ImageFont.truetype(FB, 34)
    dr.text((60, 40), title, font=ft, fill='black')
    y = 120
    for r, row in enumerate(rows):
        x = 60
        bold = r == 0 or (total and r == len(rows) - 1)
        for c, v in enumerate(row):
            w = widths[c]
            font = fb if bold else f
            tw = dr.textlength(v, font=font)
            tx = x + 14 if aligns[c] == 'l' else x + w - 14 - tw
            dr.text((tx, y + 14), v, font=font, fill='black')
            if grid:
                dr.rectangle([x, y, x + w, y + 58], outline=(90, 90, 90), width=2)
            x += w
        y += 58
    im.save(path)
    return im


def photo(im, path, angle=2.2, seed=3):
    random.seed(seed)
    im = im.convert('L').rotate(angle, expand=True, fillcolor=235, resample=Image.BICUBIC)
    im = im.filter(ImageFilter.GaussianBlur(1.1))
    px = im.load()
    for _ in range(im.size[0] * im.size[1] // 18):
        x, y = random.randrange(im.size[0]), random.randrange(im.size[1])
        px[x, y] = max(0, min(255, px[x, y] + random.randint(-70, 70)))
    w, h = im.size                                     # uneven light, like a phone photo
    shade = Image.linear_gradient('L').resize((w, h)).point(lambda v: 205 + v // 6)
    im = Image.composite(im, shade, im.point(lambda v: 255 if v < 200 else 0))
    im.convert('RGB').save(path, quality=72)


def inr(n):
    s = str(int(n))
    if len(s) <= 3:
        return '₹' + s
    head, tail = s[:-3], s[-3:]
    parts = []
    while len(head) > 2:
        parts.insert(0, head[-2:]); head = head[:-2]
    if head:
        parts.insert(0, head)
    return '₹' + ','.join(parts + [tail])


emp = [('Rahul', 'North', 500000, 200000), ('Priya', 'West', 400000, 150000), ('Arjun', 'North', 620000, 310000),
       ('Meera', 'South', 350000, 90000), ('Kabir', 'East', 280000, 160000), ('Ananya', 'West', 455000, 175000)]
rows = [['Employee', 'Region', 'Sales', 'Expenses']] + [[a, b, inr(c), inr(d)] for a, b, c, d in emp]
rows.append(['Total', '', inr(sum(e[2] for e in emp)), inr(sum(e[3] for e in emp))])
im = table(rows, 'Sharma Traders - March 2026 sales', [230, 190, 230, 230], 'llrr', f'{HERE}/images/sales-clean.png')
photo(im, f'{HERE}/images/sales-photo.jpg')

items = [('Masala tea 250 g', 12, 180), ('Basmati rice 5 kg', 4, 640), ('Cashews 500 g', 6, 520), ('Cardamom 100 g', 10, 230)]
inv = [['Item', 'Qty', 'Rate', 'Amount']] + [[a, str(q), f'{p:.2f}', f'{q * p:,.2f}'] for a, q, p in items]
inv.append(['Total', '', '', f'{sum(q * p for _, q, p in items):,.2f}'])
table(inv, 'Invoice 0042 - Maple Crumb Bakery', [330, 110, 170, 210], 'lrrr', f'{HERE}/images/invoice-nogrid.png', grid=False)
print('ok')

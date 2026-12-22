#!/usr/bin/env python3
"""Imaginary café workbook for Lumi's Calc demos and tests: "Basil & Bean Café" (made up; no real shop or people).

data/cafe.ods
  Orders   ~12,000 order lines, 1 Jul – 31 Dec 2026: Order ID, Date, Time, Channel, Payment, Item, Category, Qty,
           Unit Price, Add-ons, Add-on Total, Line Total (an export: plain values, no formulas)
  Menu     27 items: Item, Category, Price, Food Cost
  Add-ons  Add-on, For, Price, Food Cost
  Budget   Month, Category, Budget, Actual (actuals follow the orders: ingredients = food cost of what was sold,
           delivery commission = 22% of delivery sales)
images/cafe-bill.jpg   a handwritten supplier bill (for the picture scan)
"""
import datetime as dt, os, random, sys, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault('GHOST_LO_PIPE', 'lumi_cases')
os.environ.setdefault('GHOST_LO_TEST_ARGS', f'--headless -env:UserInstallation=file://{HERE}/.lo-profile')
sys.path.insert(0, os.path.expanduser('~/dot-ui/ghost/mcp'))

MENU = [  # item, category, price ₹, food cost ₹, popularity
    ('Mango Smoothie', 'Smoothie', 180, 58, 9), ('Berry Blast Smoothie', 'Smoothie', 220, 80, 6),
    ('Banana Oat Smoothie', 'Smoothie', 190, 60, 5), ('Green Detox Smoothie', 'Smoothie', 230, 88, 3),
    ('Chocolate Peanut Smoothie', 'Smoothie', 240, 84, 6),
    ('Loaded Nachos', 'Nachos', 260, 82, 14),
    ('Penne Arrabbiata', 'Pasta', 320, 96, 8), ('Fettuccine Alfredo', 'Pasta', 360, 118, 9),
    ('Margherita Pizza', 'Pizza', 299, 86, 12), ('Farmhouse Pizza', 'Pizza', 379, 116, 9),
    ('Paneer Tikka Pizza', 'Pizza', 399, 124, 10), ('Pepperoni Pizza', 'Pizza', 449, 152, 6),
    ('BBQ Chicken Pizza', 'Pizza', 469, 160, 7), ('Four Cheese Pizza', 'Pizza', 429, 142, 5),
    ('Cola', 'Soft drink', 60, 22, 10), ('Lemon Soda', 'Soft drink', 60, 16, 7), ('Orange Fizz', 'Soft drink', 60, 22, 4),
    ('Iced Tea', 'Soft drink', 90, 24, 6),
    ('Masala Chai', 'Tea', 50, 11, 14), ('Green Tea', 'Tea', 70, 14, 4), ('Ginger Lemon Tea', 'Tea', 60, 13, 5),
    ('Espresso', 'Coffee', 120, 30, 4), ('Cappuccino', 'Coffee', 160, 40, 11), ('Cafe Latte', 'Coffee', 170, 42, 9),
    ('Cold Coffee', 'Coffee', 180, 48, 12),
]
ADDONS = {  # add-on: (for, price, food cost, chance it is picked)
    'Extra Cheese': ('Nachos', 50, 18, .45), 'Jalapenos': ('Nachos', 30, 8, .35), 'Salsa': ('Nachos', 30, 9, .30),
    'Guacamole': ('Nachos', 70, 30, .20), 'Sour Cream': ('Nachos', 40, 14, .25),
    'Grilled Chicken': ('Pasta', 90, 40, .30), 'Mushrooms': ('Pasta', 50, 18, .25), 'Extra Parmesan': ('Pasta', 40, 16, .35),
    'Garlic Bread': ('Pasta', 60, 15, .40),
}
MONTH_FACTOR = {7: .82, 8: .88, 9: .95, 10: 1.05, 11: 1.12, 12: 1.30}      # monsoon → festive season
HOURS = list(range(9, 23))
HOUR_W = [3, 4, 4, 5, 8, 9, 6, 5, 6, 8, 10, 11, 9, 5]
BUDGET = {'Rent': 85000, 'Staff salaries': 160000, 'Ingredients': None, 'Utilities': 24000, 'Packaging': 9000,
          'Delivery app commission': None, 'Marketing': 15000, 'Maintenance': 6000}


def orders(seed=11):
    rnd = random.Random(seed)
    rows, oid = [], 26001
    d = dt.date(2026, 7, 1)
    names = [m[0] for m in MENU]
    weights = [m[4] for m in MENU]
    info = {m[0]: m for m in MENU}
    while d <= dt.date(2026, 12, 31):
        wk = 1.45 if d.weekday() >= 5 else (1.1 if d.weekday() == 4 else 1.0)
        n = int(rnd.gauss(30, 5) * wk * MONTH_FACTOR[d.month])
        if d in (dt.date(2026, 11, 8), dt.date(2026, 12, 25), dt.date(2026, 12, 31)):     # festival days
            n = int(n * 1.6)
        for _ in range(max(8, n)):
            hour = rnd.choices(HOURS, HOUR_W)[0]
            t = (hour * 60 + rnd.randrange(60)) / 1440
            channel = rnd.choices(['Dine-in', 'Takeaway', 'Delivery app'], [52, 20, 28])[0]
            pay = rnd.choices(['UPI', 'Card', 'Cash'], [58, 27, 15])[0]
            for _ in range(rnd.choices([1, 2, 3, 4], [38, 37, 18, 7])[0]):
                item = rnd.choices(names, weights)[0]
                cat, price = info[item][1], info[item][2]
                qty = rnd.choices([1, 2, 3], [78, 18, 4])[0]
                adds = [a for a, (f, p, c, ch) in ADDONS.items() if f == cat and rnd.random() < ch]
                add_total = sum(ADDONS[a][1] for a in adds) * qty
                rows.append([f'BB-{oid}', d, t, channel, pay, item, cat, qty, price, ', '.join(adds), add_total,
                             price * qty + add_total])
            oid += 1
        d += dt.timedelta(days=1)
    return rows


def budget(rows, seed=5):
    rnd = random.Random(seed)
    cost = {m[0]: m[3] for m in MENU}
    out = []
    for mth in range(7, 13):
        lines = [r for r in rows if r[1].month == mth]
        food = sum(cost[r[5]] * r[7] + sum(ADDONS[a][2] for a in r[9].split(', ') if a) * r[7] for r in lines)
        deliv = sum(r[11] for r in lines if r[3] == 'Delivery app')
        sales = sum(r[11] for r in lines)
        label = dt.date(2026, mth, 1)
        for cat, plan in BUDGET.items():
            if cat == 'Ingredients':
                b, a = round(sales * .30, -3), round(food * rnd.uniform(1.04, 1.10), -2)      # waste on top of recipe cost
            elif cat == 'Delivery app commission':
                b, a = round(sales * .28 * .22, -3), round(deliv * .22, -2)
            elif cat == 'Rent':
                b = a = plan
            elif cat == 'Staff salaries':
                b, a = plan, plan + (12000 if mth in (11, 12) else 0)                        # festive extra shifts
            elif cat == 'Utilities':
                b, a = plan, round(plan * rnd.uniform(.9, 1.25) * (1.15 if mth in (7, 8) else 1), -2)
            elif cat == 'Marketing':
                b, a = plan, round(plan * (1.6 if mth == 10 else rnd.uniform(.7, 1.1)), -2)
            else:
                b, a = plan, round(plan * rnd.uniform(.8, 1.3), -2)
            out.append([label, cat, float(b), float(a)])
    return out


def bill_picture(path):
    """A handwritten supplier bill (made up) for the picture scan."""
    from PIL import Image, ImageDraw, ImageFont, ImageFilter
    font = os.path.join(HERE, '.fonts', 'Caveat.ttf')
    if not os.path.exists(font):          # free handwriting font (SIL OFL), kept out of git
        os.makedirs(os.path.dirname(font), exist_ok=True)
        urllib.request.urlretrieve('https://github.com/google/fonts/raw/main/ofl/caveat/Caveat%5Bwght%5D.ttf', font)
    rows = [('Fresh Farm Supplies - bill 1187', None, 'title'), ('Milk 24 L', '1,440', ''), ('Mozzarella 6 kg', '3,300', ''),
            ('Coffee beans 3 kg', '3,750', ''), ('Tortilla chips 8 kg', '2,080', ''), ('Basil + herbs', '420', ''),
            ('Subtotal', '10,990', 'line'), ('GST 5%', '549.50', ''), ('Delivery charge', '150', ''),
            ('Total', '11,689.50', 'line')]
    rnd = random.Random(3)
    W, H = 900, 980
    im = Image.new('RGB', (W, H), (252, 250, 243))
    d = ImageDraw.Draw(im)
    for y in range(120, H, 72):
        d.line([(0, y), (W, y)], fill=(175, 205, 232), width=2)
    f = ImageFont.truetype(font, 56)
    ft = ImageFont.truetype(font, 62)
    ink, y = (30, 40, 120), 40
    for name, val, kind in rows:
        j = lambda: rnd.randint(-4, 4)
        if kind == 'title':
            d.text((90 + j(), y + j()), name, font=ft, fill=ink)
            y += 96
            continue
        if kind == 'line':
            d.line([(560, y + 10), (830, y + 10)], fill=ink, width=3)
        d.text((110 + j(), y + 12 + j()), name, font=f, fill=ink)
        w = d.textlength(val, font=f)
        d.text((820 - w + j(), y + 12 + j()), val, font=f, fill=ink)
        y += 72
    im = im.rotate(-1.8, resample=Image.BICUBIC, fillcolor=(80, 80, 80)).filter(ImageFilter.GaussianBlur(0.8))
    im.save(path, quality=86)


def main():
    import office_server as O
    import uno
    from com.sun.star.awt.FontWeight import BOLD
    rows = orders()
    bud = budget(rows)
    desk = O._desktop()
    d = desk.loadComponentFromURL('private:factory/scalc', '_blank', 0, (O._prop('Hidden', True),))
    loc = uno.createUnoStruct('com.sun.star.lang.Locale')
    loc.Language, loc.Country = 'en', 'IN'
    nf = d.NumberFormats

    def key(code):
        k = nf.queryKey(code, loc, False)
        return k if k != -1 else nf.addNew(code, loc)
    INR, DATE, TIME, MON = key('[$₹-4009]#,##0'), key('DD/MM/YYYY'), key('HH:MM'), key('MMM YYYY')
    base = dt.date(1899, 12, 30)
    serial = lambda x: float((x - base).days)
    sheets = [
        ('Orders', ['Order ID', 'Date', 'Time', 'Channel', 'Payment', 'Item', 'Category', 'Qty', 'Unit Price', 'Add-ons',
                    'Add-on Total', 'Line Total'],
         [[r[0], serial(r[1]), r[2], r[3], r[4], r[5], r[6], float(r[7]), float(r[8]), r[9], float(r[10]), float(r[11])] for r in rows],
         {1: DATE, 2: TIME, 8: INR, 10: INR, 11: INR}),
        ('Menu', ['Item', 'Category', 'Price', 'Food Cost'], [[m[0], m[1], float(m[2]), float(m[3])] for m in MENU], {2: INR, 3: INR}),
        ('Add-ons', ['Add-on', 'For', 'Price', 'Food Cost'], [[a, f, float(p), float(c)] for a, (f, p, c, _) in ADDONS.items()],
         {2: INR, 3: INR}),
        ('Budget', ['Month', 'Category', 'Budget', 'Actual'], [[serial(r[0]), r[1], r[2], r[3]] for r in bud], {0: MON, 2: INR, 3: INR}),
    ]
    for i, (name, head, data, fmts) in enumerate(sheets):
        if i:
            d.Sheets.insertNewByName(name, i)
        sh = d.Sheets.getByIndex(i)
        sh.Name = name
        allrows = [head] + data
        sh.getCellRangeByPosition(0, 0, len(head) - 1, len(allrows) - 1).DataArray = tuple(tuple(r) for r in allrows)
        for c, k in fmts.items():
            sh.getCellRangeByPosition(c, 1, c, len(allrows) - 1).NumberFormat = k
        sh.getCellRangeByPosition(0, 0, len(head) - 1, 0).CharWeight = BOLD
        sh.getCellRangeByPosition(0, 0, len(head) - 1, len(allrows) - 1).Columns.OptimalWidth = True
    d.CurrentController.setActiveSheet(d.Sheets.getByIndex(0))
    os.makedirs(os.path.join(HERE, 'data'), exist_ok=True)
    out = os.path.join(HERE, 'data', 'cafe.ods')
    d.storeToURL('file://' + out, (O._prop('FilterName', 'calc8'), O._prop('Overwrite', True)))
    d.close(True)
    desk.terminate()
    bill_picture(os.path.join(HERE, 'images', 'cafe-bill.jpg'))
    sales = sum(r[11] for r in rows)
    print(f'{out}: {len(rows)} order lines, {len({r[0] for r in rows})} orders, sales ₹{sales:,.0f}; '
          f'budget {len(bud)} rows; images/cafe-bill.jpg')


if __name__ == '__main__':
    main()

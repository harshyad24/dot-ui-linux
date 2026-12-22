"""Test documents for the design step: a made-up café ("Basil & Bean Café", imaginary, no real shop or people).
Pictures are public Ubuntu wallpapers (/usr/share/backgrounds), scaled down. Built the way Lumi's step 4 builds
documents (the same LibreOffice tools), deliberately plain: default styles, pictures at their default places."""
import os, re, sys
sys.path.insert(0, os.path.expanduser('~/dot-ui/ghost'))

TITLE = 'Basil & Bean Café: Second-Half 2026 Review'
SECTIONS = [
    ('Overview', 'Basil & Bean is a small neighbourhood café with twelve tables, a takeaway counter and two delivery '
     'apps. From July to December 2026 it served about 12,000 orders. This review looks at what sold, how customers '
     'paid and ordered, where the budget went and what to change next year. All numbers here are made up for a test.'),
    ('Sales by category', 'Pizza is the largest category by revenue, followed by pasta and smoothies. Tea and soft '
     'drinks sell in high volume but at low prices, so they matter more for footfall than for revenue. Nachos are a '
     'steady side order that often comes with an add-on such as extra cheese or salsa.', 'table', 'chart'),
    ('Customers and channels', 'Dine-in remains the main channel on weekends, while weekday lunch leans towards '
     'delivery. Delivery orders are larger on average but carry a 22 percent commission, which narrows the margin. '
     'UPI is now the most common payment method, ahead of cards and cash.\n\nRegular customers visit about twice a '
     'month. A simple stamp card could turn weekday visits into a habit without heavy discounts.', 'pic'),
    ('Budget and costs', 'Ingredients stayed within budget for five of six months. December ran over because of the '
     'holiday menu and higher dairy prices. Delivery commission rose with delivery sales; staff costs were flat.', 'table2'),
    ('Next steps', 'Keep the pizza range but trim the two slowest pizzas. Add a weekday lunch combo for delivery '
     'with a better margin. Launch a stamp card in February and review it after three months. Renegotiate the dairy '
     'contract before the next holiday season.', 'pic2'),
]
TABLE = [['Category', 'Orders', 'Revenue (₹)', 'Share'], ['Pizza', '3,412', '13,20,400', '38%'], ['Pasta', '1,960', '6,64,200', '19%'],
         ['Smoothie', '2,105', '4,41,000', '13%'], ['Nachos', '1,388', '3,60,900', '10%'], ['Tea', '2,640', '1,45,200', '4%'],
         ['Soft drink', '1,830', '1,24,400', '4%']]
TABLE2 = [['Month', 'Budget (₹)', 'Actual (₹)', 'Difference'], ['July', '1,80,000', '1,72,400', '−7,600'],
          ['August', '1,80,000', '1,76,900', '−3,100'], ['September', '1,85,000', '1,81,200', '−3,800'],
          ['October', '1,90,000', '1,88,700', '−1,300'], ['November', '1,95,000', '1,93,500', '−1,500'],
          ['December', '2,10,000', '2,31,800', '+21,800']]
CHART = {'type': 'column', 'title': 'Revenue by category (₹ lakh, made-up data)', 'labels': ['Pizza', 'Pasta', 'Smoothie', 'Nachos', 'Tea', 'Soft drink'],
         'series': [{'name': 'Revenue', 'values': [13.2, 6.6, 4.4, 3.6, 1.5, 1.2]}]}
SLIDES = [
    ('Where the money came from', ['Pizza: 38% of revenue', 'Pasta: 19%', 'Smoothies: 13%', 'Tea and soft drinks bring footfall, not revenue'], 'pic'),
    ('How customers order', ['Dine-in leads on weekends', 'Delivery leads at weekday lunch', 'Delivery pays 22% commission',
                             'UPI is the most used payment', 'Cards second, cash third', 'Regulars visit about twice a month',
                             'Weekday visits are the easiest to grow'], None),
    ('Budget vs actual', ['Within budget five of six months', 'December over by ₹21,800', 'Holiday menu and dairy prices',
                          'Staff costs flat'], 'pic2'),
    ('Plan for 2027', ['Trim the two slowest pizzas', 'Weekday lunch combo for delivery', 'Stamp card from February',
                       'Renegotiate dairy before the holidays'], 'pic3'),
]
WALLS = ['ezspain-Ubuntu_Coffee_Mug_Light.png', 'endycal-Flying_Boxes_Light.png', 'cnusr25-Simple_Raccoon_Light.png']


def pictures(folder):
    from PIL import Image
    os.makedirs(folder, exist_ok=True)
    out = {}
    for k, name in zip(('pic', 'pic2', 'pic3'), WALLS):
        src = os.path.join('/usr/share/backgrounds', name)
        dst = os.path.join(folder, k + '.jpg')
        if not os.path.exists(dst):
            im = Image.open(src).convert('RGB')
            im.thumbnail((1280, 1280))
            im.save(dst, quality=88)
        out[k] = dst
    return out


def build(O, app, pics, chartdir, title=TITLE):
    """A new document like step 4 makes it; returns its title (the doc key the tools take)."""
    r = O.office_open(new=app)
    doc = re.search(r'"([^"]+)"', r).group(1)
    if app == 'writer':
        import office_ai
        os.makedirs(chartdir, exist_ok=True)
        O.writer_add(title, style='Title', doc=doc)
        for i, s in enumerate(SECTIONS, 1):
            O.writer_add(s[0], style='Heading 1', doc=doc)
            O.writer_add(s[1], style='Text Body', doc=doc)
            extras = s[2:]
            if 'table' in extras:
                O.writer_insert_table(TABLE, caption='Table: Sales by category', doc=doc)
            if 'table2' in extras:
                O.writer_insert_table(TABLE2, caption='Table: Budget and costs', doc=doc)
            if 'chart' in extras:
                png = office_ai.chart_png(CHART, os.path.join(chartdir, f'chart{i}.png'))
                O.writer_insert_image(png, width_cm=15, caption=CHART['title'], name=f'Chart {i}', doc=doc)
            for k in ('pic', 'pic2'):
                if k in extras:
                    O.writer_insert_image(pics[k], width_cm=14, doc=doc)
    else:
        O.impress_add_slide(title, body='Made-up review for a test · Basil & Bean Café', title_slide=True, doc=doc)
        for t, bullets, pic in SLIDES:
            O.impress_add_slide(t, body='\n'.join(bullets), doc=doc)
            if pic:
                O.impress_insert_image(pics[pic], doc=doc)
    return doc

# Builds the workbook for the Calc formula film (headless LibreOffice on pipe "ghostprep") and works out every
# right answer in plain Python, so the film can check GPT-OSS's formulas against something independent.
#   python3 calc_film_prep.py OUTDIR   -> OUTDIR/tables.ods, OUTDIR/questions.json
import datetime as dt
import json
import random
import sys
import time

import uno
from com.sun.star.beans import PropertyValue

OUT = sys.argv[1]
R = random.Random(7)
EPOCH = dt.date(1899, 12, 30)       # Calc's day 0
def serial(d):
    return (d - EPOCH).days


def connect():
    local = uno.getComponentContext()
    res = local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', local)
    for _ in range(80):
        try:
            return res.resolve('uno:pipe,name=ghostprep;urp;StarOffice.ComponentContext')
        except Exception:
            time.sleep(0.5)
    raise SystemExit('no office')


ctx = connect()
desktop = ctx.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop', ctx)
doc = desktop.loadComponentFromURL('private:factory/scalc', '_blank', 0, ())
sheets = doc.getSheets()
fmts = doc.getNumberFormats()
loc = uno.createUnoStruct('com.sun.star.lang.Locale')
DATE = fmts.queryKey('YYYY-MM-DD', loc, False)
if DATE == -1:
    DATE = fmts.addNew('YYYY-MM-DD', loc)


def sheet(name, idx):
    if idx == 0:
        s = sheets.getByIndex(0)
        s.setName(name)
    else:
        sheets.insertNewByName(name, idx)
        s = sheets.getByName(name)
    return s


def put(s, top, rows):
    """rows: list of lists, written at row `top` (0-based) from column A."""
    w = len(rows[0])
    rng = s.getCellRangeByPosition(0, top, w - 1, top + len(rows) - 1)
    rng.setDataArray(tuple(tuple(r) for r in rows))
    return rng


def bold(s, row, ncols):
    s.getCellRangeByPosition(0, row, ncols - 1, row).CharWeight = 150


Q = []


def ask(sheet_, cell, q, expect, kind='num', note=''):
    Q.append({'sheet': sheet_, 'cell': cell, 'ask': q, 'expect': expect, 'kind': kind, 'note': note})


# ---------------------------------------------------------------- 1. Sales: 3000 rows x 12 columns
REG = ['North', 'South', 'East', 'West']
REPS = ['Asha', 'Ben', 'Chen', 'Dev', 'Ema', 'Farid', 'Gita', 'Hugo']
PROD = {'Laptop': ('Computers', 900), 'Monitor': ('Computers', 220), 'Phone': ('Mobile', 600),
        'Tablet': ('Mobile', 400), 'Headset': ('Audio', 80)}
hdr = ['Order ID', 'Date', 'Region', 'Rep', 'Product', 'Category', 'Units', 'Unit Price', 'Discount', 'Revenue',
       'Cost', 'Returned']
rows = []
start = dt.date(2026, 1, 1)
for i in range(3000):
    p = R.choice(list(PROD))
    cat, base = PROD[p]
    units = R.randint(1, 20)
    price = round(base * R.uniform(0.9, 1.1), 2)
    disc = R.choice([0, 0, 0, 0.05, 0.1])
    rev = round(units * price * (1 - disc), 2)
    cost = round(rev * R.uniform(0.55, 0.8), 2)
    d = start + dt.timedelta(days=R.randint(0, 180))
    rows.append([1001 + i, serial(d), R.choice(REG), R.choice(REPS), p, cat, units, price, disc, rev, cost,
                 R.choice(['No'] * 9 + ['Yes'])])
S = sheet('Sales', 0)
put(S, 0, [hdr] + rows)
bold(S, 0, 12)
S.getCellRangeByPosition(1, 1, 1, 3000).NumberFormat = DATE
col = {h: i for i, h in enumerate(hdr)}
v = lambda r, h: r[col[h]]  # noqa: E731
S.getCellByPosition(13, 0).setString('Ghost answers')

ask('Sales', 'N2', 'total revenue', round(sum(v(r, 'Revenue') for r in rows), 2))
ask('Sales', 'N3', 'total revenue in the North region', round(sum(v(r, 'Revenue') for r in rows if v(r, 'Region') == 'North'), 2))
ask('Sales', 'N4', 'average units per order for Laptop', sum(v(r, 'Units') for r in rows if v(r, 'Product') == 'Laptop') / sum(1 for r in rows if v(r, 'Product') == 'Laptop'))
ask('Sales', 'N5', 'revenue from Phone orders in the East region', round(sum(v(r, 'Revenue') for r in rows if v(r, 'Product') == 'Phone' and v(r, 'Region') == 'East'), 2))
ask('Sales', 'N6', 'number of orders that got a discount', sum(1 for r in rows if v(r, 'Discount') > 0))
ask('Sales', 'N7', 'the biggest revenue of a single order', max(v(r, 'Revenue') for r in rows))
ask('Sales', 'N8', 'date of the most recent order', max(v(r, 'Date') for r in rows), note='a date')
mar = (serial(dt.date(2026, 3, 1)), serial(dt.date(2026, 3, 31)))
ask('Sales', 'N9', 'total revenue for orders in March 2026', round(sum(v(r, 'Revenue') for r in rows if mar[0] <= v(r, 'Date') <= mar[1]), 2))
ask('Sales', 'N10', 'which product was order 2500', rows[2500 - 1001][col['Product']], 'text', 'a lookup')
ask('Sales', 'N11', 'how many different sales reps there are', len(set(v(r, 'Rep') for r in rows)))
ask('Sales', 'N12', 'total revenue of Computers category orders by Asha', round(sum(v(r, 'Revenue') for r in rows if v(r, 'Category') == 'Computers' and v(r, 'Rep') == 'Asha'), 2))
ask('Sales', 'N13', 'number of returned orders', sum(1 for r in rows if v(r, 'Returned') == 'Yes'), note='uses column L')
ask('Sales', 'N14', 'total profit, which is revenue minus cost', round(sum(v(r, 'Revenue') - v(r, 'Cost') for r in rows), 2), note='uses column K')
ask('Sales', 'M2', 'High if this order’s revenue is over 5000, otherwise Low', 'High' if rows[0][col['Revenue']] > 5000 else 'Low', 'text', 'one row')
ask('Sales', 'N16', 'a list of the unique regions', 'spill:' + '|'.join(dict.fromkeys(v(r, 'Region') for r in rows)), 'spill', 'several cells')

# ---------------------------------------------------------------- 2. Grades: 40 students x 6
G = sheet('Grades', 1)
ghdr = ['Student', 'Math', 'Science', 'English', 'History', 'Art']
NAMES = ['Aarav', 'Bela', 'Carlos', 'Diya', 'Elif', 'Femi', 'Gus', 'Hana', 'Ivan', 'Jaya', 'Kofi', 'Lena', 'Mira', 'Nico',
         'Omar', 'Priya', 'Quinn', 'Rosa', 'Sami', 'Tara', 'Uma', 'Vik', 'Wen', 'Xena', 'Yash', 'Zoe', 'Arjun', 'Bea',
         'Cyrus', 'Dina', 'Eli', 'Faye', 'Gopal', 'Hira', 'Ines', 'Jon', 'Kira', 'Leo', 'Maya', 'Nora']
grows = [[n] + [R.randint(48, 100) for _ in range(5)] for n in NAMES]
put(G, 0, [ghdr] + grows)
bold(G, 0, 6)
G.getCellByPosition(7, 0).setString('Ghost answers')
gc = {h: i for i, h in enumerate(ghdr)}
ask('Grades', 'H2', 'class average in Math', sum(r[1] for r in grows) / len(grows))
ask('Grades', 'H3', 'how many students scored above 90 in Science', sum(1 for r in grows if r[2] > 90))
avg2 = sum(grows[0][1:]) / 5
ask('Grades', 'G2', 'letter grade for this student’s average of all subjects: A if 90 or more, B if 80 or more, C if 70 or more, otherwise F',
    'A' if avg2 >= 90 else 'B' if avg2 >= 80 else 'C' if avg2 >= 70 else 'F', 'text', 'nested IF, one row')
ask('Grades', 'H5', 'rank of the first student in Math, highest score is 1', 1 + sum(1 for r in grows if r[1] > grows[0][1]))
best = max(grows, key=lambda r: r[3])
ask('Grades', 'H6', 'name of the student with the highest English score', best[0], 'text', 'INDEX/MATCH')

# ---------------------------------------------------------------- 3. People: 500 rows of text and dates
P = sheet('People', 2)
phdr = ['First', 'Last', 'Email', 'City', 'Joined']
FIRST = ['Anil', 'Beth', 'Cleo', 'Dan', 'Esha', 'Finn', 'Gia', 'Hari', 'Isla', 'Jai']
LAST = ['Rao', 'Smith', 'Khan', 'Lopez', 'Mehta', 'Okafor', 'Ng', 'Silva']
DOM = ['gmail.com', 'outlook.com', 'school.edu', 'company.in']
CITIES = ['Pune', 'Mumbai', 'Delhi', 'Chennai', 'Kolkata']
prows = []
for i in range(500):
    f, l = R.choice(FIRST), R.choice(LAST)
    prows.append([f, l, f'{f.lower()}.{l.lower()}{i}@{R.choice(DOM)}', R.choice(CITIES),
                  serial(dt.date(2023, 1, 1) + dt.timedelta(days=R.randint(0, 1000)))])
put(P, 0, [phdr] + prows)
bold(P, 0, 5)
P.getCellRangeByPosition(4, 1, 4, 500).NumberFormat = DATE
P.getCellByPosition(7, 0).setString('Ghost answers')
ask('People', 'F2', 'full name of this person, first and last with a space', f'{prows[0][0]} {prows[0][1]}', 'text', 'text join')
ask('People', 'G2', 'the domain of this person’s email (the part after @)', prows[0][2].split('@')[1], 'text', 'text functions')
ask('People', 'H3', 'how many people live in Pune', sum(1 for r in prows if r[3] == 'Pune'))
y25 = (serial(dt.date(2025, 1, 1)), serial(dt.date(2025, 12, 31)))
ask('People', 'H4', 'how many people joined in 2025', sum(1 for r in prows if y25[0] <= r[4] <= y25[1]))

# ---------------------------------------------------------------- 4. A report with its table further down
M = sheet('Report', 3)
M.getCellByPosition(0, 0).setString('Quarterly supplies report')
M.getCellByPosition(0, 1).setString('Prepared by the office team. Figures in rupees.')
M.getCellByPosition(0, 3).setString('Notes: two suppliers changed this quarter; see the table below.')
mrows = [[f'Item {i + 1}', R.randint(200, 5000), R.choice(['Paid', 'Paid', 'Due'])] for i in range(200)]
put(M, 15, [['Item', 'Amount', 'Status']] + mrows)
bold(M, 15, 3)
M.getCellByPosition(5, 0).setString('Ghost answers')
ask('Report', 'F2', 'total Amount of all items', sum(r[1] for r in mrows), note='table starts at row 16')
ask('Report', 'F3', 'number of items with status Paid', sum(1 for r in mrows if r[2] == 'Paid'), note='table starts at row 16')

for s in (S, G, P, M):
    s.getColumns().OptimalWidth = True

p = PropertyValue()
p.Name, p.Value = 'FilterName', 'calc8'
doc.storeToURL(uno.systemPathToFileUrl(f'{OUT}/tables.ods'), (p,))
doc.close(True)
json.dump(Q, open(f'{OUT}/questions.json', 'w'), indent=1)
print(f'{len(Q)} questions written')

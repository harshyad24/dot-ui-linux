#!/usr/bin/env python3
"""Imaginary datasets for the Calc test cases (made-up company "Sharma Traders"; no real people or numbers)."""
import os, random, sys
HERE = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault('GHOST_LO_PIPE', 'lumi_cases')
os.environ.setdefault('GHOST_LO_TEST_ARGS', f'--headless -env:UserInstallation=file://{HERE}/.lo-profile')
sys.path.insert(0, os.path.expanduser('~/dot-ui/ghost/mcp'))
import office_server as O

INR = '[$₹-4009]#,##0'          # with the en-IN locale: ₹5,00,000 (Indian grouping)


def new(path, sheet, rows, money_cols):
    desk = O._desktop()
    d = desk.loadComponentFromURL('private:factory/scalc', '_blank', 0, (O._prop('Hidden', True),))
    sh = d.Sheets.getByIndex(0)
    sh.Name = sheet
    sh.getCellRangeByPosition(0, 0, len(rows[0]) - 1, len(rows) - 1).DataArray = tuple(tuple(r) for r in rows)
    import uno
    loc = uno.createUnoStruct('com.sun.star.lang.Locale')
    loc.Language, loc.Country = 'en', 'IN'
    key = d.NumberFormats.queryKey(INR, loc, False)
    key = key if key != -1 else d.NumberFormats.addNew(INR, loc)
    for c in money_cols:
        sh.getCellRangeByPosition(c, 1, c, len(rows) - 1).NumberFormat = key
    from com.sun.star.awt.FontWeight import BOLD
    sh.getCellRangeByPosition(0, 0, len(rows[0]) - 1, 0).CharWeight = BOLD
    sh.getCellRangeByPosition(0, 0, len(rows[0]) - 1, len(rows) - 1).Columns.OptimalWidth = True
    d.storeToURL('file://' + path, (O._prop('FilterName', 'calc8'), O._prop('Overwrite', True)))
    shown = sh.getCellByPosition(money_cols[0], 1).String
    d.close(True)
    return shown


random.seed(7)
emp = [['Employee', 'Sales', 'Expenses'], ['Rahul', 500000.0, 200000.0], ['Priya', 400000.0, 150000.0],
       ['Arjun', 620000.0, 310000.0], ['Meera', 350000.0, 90000.0], ['Kabir', 280000.0, 160000.0], ['Ananya', 455000.0, 175000.0]]
print('employees:', new(f'{HERE}/data/employees.ods', 'Employees', emp, [1, 2]))

names = [r[0] for r in emp[1:]]
regions = {'North': 1.35, 'West': 1.0, 'South': 0.8, 'East': 0.6}
products = ['Tea', 'Spices', 'Rice', 'Dry fruits']
tx = [['Date', 'Employee', 'Region', 'Product', 'Sales']]
for k in range(60):
    r = random.choice(list(regions))
    tx.append([f'2026-{1 + k // 10:02d}-{1 + (k * 3) % 28:02d}', random.choice(names), r, random.choice(products),
               float(round(random.uniform(20000, 140000) * regions[r] / 1000) * 1000)])
print('transactions:', new(f'{HERE}/data/transactions.ods', 'Transactions', tx, [4]))
cust = [['Customer', 'City', 'Orders', 'Spend']]
base = [('Asha Kulkarni', 'Pune', '4', 18500.0), ('Vikram Rao', 'Mysuru', '7', 42000.0), ('Neha Joshi ', 'Pune', '2', 6400.0),
        ('  Rohan Das', 'Kolkata', '5', 23800.0), ('Fatima Shaikh', 'Mumbai  ', '9', 61200.0), ('Imran Khan', 'Delhi', '3', 9900.0),
        ('Sara  Mathew', 'Kochi', '6', 30100.0), ('Vikram Rao', 'Mysuru', '7', 42000.0), ('Asha Kulkarni', 'Pune', '4', 18500.0),
        ('Dev Patel', 'Ahmedabad', '1', 2500.0)]
for a, b_, c, e in base:
    cust.append([a, b_, c, e])                 # Orders are text here on purpose ("numbers stored as text")
print('customers:', new(f'{HERE}/data/customers.ods', 'Customers', cust, [3]))
O._desktop().terminate()

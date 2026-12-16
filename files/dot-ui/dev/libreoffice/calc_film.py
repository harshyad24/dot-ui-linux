# Drives the visible LibreOffice in the film: for each question, go to its sheet and cell, ask Ghost for a formula
# (the add-on's own menu command, the real GPT-OSS), then check what the cell shows against the answer
# calc_film_prep.py worked out in Python. Captions go to OUTDIR/caption.txt for the shell to show.
#   python3 calc_film.py OUTDIR
import json
import sys
import time

import uno

OUT = sys.argv[1]
Q = json.load(open(f'{OUT}/questions.json'))
CAP = f'{OUT}/caption.txt'
n_cap = 0


def caption(text, hold=0.0, mark=None):
    global n_cap
    n_cap += 1
    with open(CAP + '.tmp', 'w') as f:
        f.write(json.dumps({'n': n_cap, 'text': text, 'mark': mark}))
    import os
    os.replace(CAP + '.tmp', CAP)
    time.sleep(hold)


def connect():
    local = uno.getComponentContext()
    res = local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', local)
    for _ in range(240):
        try:
            return res.resolve('uno:pipe,name=ghostfilm;urp;StarOffice.ComponentContext')
        except Exception:
            time.sleep(0.5)
    raise SystemExit('no office')


ctx = connect()
smgr = ctx.ServiceManager
desktop = smgr.createInstanceWithContext('com.sun.star.frame.Desktop', ctx)
dh = smgr.createInstanceWithContext('com.sun.star.frame.DispatchHelper', ctx)
doc = None
for _ in range(120):
    comp = desktop.getCurrentComponent()
    if comp is not None and comp.supportsService('com.sun.star.sheet.SpreadsheetDocument'):
        doc = comp
        break
    time.sleep(0.5)
if doc is None:
    raise SystemExit('no spreadsheet')
ctl = doc.getCurrentController()
time.sleep(4)


def shown(cell):
    from com.sun.star.table.CellContentType import TEXT, VALUE, FORMULA  # noqa: F401
    return cell.getString()


def close_enough(a, b):
    return abs(a - b) <= max(0.01, abs(b) * 1e-9)


def check(q, sheet, cell):
    if cell.getError():
        return False, f'Err:{cell.getError()}'
    if q['kind'] == 'num':
        val = cell.getValue()
        txt = cell.getString()
        return close_enough(val, q['expect']), txt
    if q['kind'] == 'text':
        return cell.getString().strip() == q['expect'], cell.getString()
    # spill: several cells below the answer
    want = q['expect'][len('spill:'):].split('|')
    addr = cell.getCellAddress()
    got = [sheet.getCellByPosition(addr.Column, addr.Row + i).getString() for i in range(len(want) + 1)]
    return sorted(got[:len(want)]) == sorted(want) and not got[len(want)], ' / '.join(g for g in got if g)


results = []
caption('Ghost · Formula from words · LibreOffice Calc + GPT-OSS on this laptop', 3)
caption('Sales: 3000 rows × 12 columns · Grades · People (text, dates) · a report whose table starts at row 16', 3.5)
t_all = time.time()
for i, q in enumerate(Q, 1):
    sheet = doc.getSheets().getByName(q['sheet'])
    ctl.setActiveSheet(sheet)
    cell = sheet.getCellRangeByName(q['cell'])
    ctl.select(cell)
    caption(f'{i}/{len(Q)} · {q["sheet"]} · “{q["ask"]}”', 1.6)
    t0 = time.time()
    frame = ctl.getFrame()
    frame.activate()
    dh.executeDispatch(frame, f'service:org.dotui.ghost.Tools?formula|{q["ask"]}', '', 0, ())
    limit = 300 if i == 1 else 120       # the first one also loads the model
    while time.time() - t0 < limit and not cell.getFormula():
        time.sleep(0.25)
    secs = time.time() - t0
    formula = cell.getFormula()
    if not formula:
        ok, got = False, '(no formula came back)'
    else:
        time.sleep(0.4)
        ok, got = check(q, sheet, cell)
    exp = q['expect'] if q['kind'] != 'spill' else q['expect'][6:].replace('|', ' / ')
    if isinstance(exp, float):
        exp = f'{exp:,.2f}'
    r = {**q, 'formula': formula, 'got': got, 'ok': ok, 'secs': round(secs, 1)}
    results.append(r)
    print(json.dumps(r), flush=True)
    shown_f = formula if len(formula) < 70 else formula[:67] + '…'
    caption(f'{shown_f or "no formula"}  →  {got[:40]}' + ('' if ok else f'   (right answer: {exp})') + f'   · {secs:.1f} s', 3.2 if ok else 4.5, 'ok' if ok else 'bad')

good = sum(r['ok'] for r in results)
caption(f'{good} of {len(results)} formulas right · {time.time() - t_all:.0f} s in all', 5)
json.dump(results, open(f'{OUT}/results.json', 'w'), indent=1)
caption('END')

#!/usr/bin/env python3
"""The "look" styles (Business, Pitch, Sales, Marketing, Research/IEEE) on the made-up café report and deck and a
made-up research paper, in a private headless LibreOffice, no AI: apply, check the content is unchanged, render,
revert, check again.   python3 styles_test.py OUTDIR [style ...]
Writes OUTDIR/<app>-<style>/page-*.png and OUTDIR/sheet-<app>.jpg (all styles side by side)."""
import glob, json, os, re, shutil, sys
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'styles-out'))
WANT = sys.argv[2:] or ['business', 'pitch', 'sales', 'marketing', 'research']
os.environ['GHOST_LO_PIPE'] = 'lumi_design_styles'
os.environ['GHOST_LO_TEST_ARGS'] = f'--headless -env:UserInstallation=file://{HERE}/.lo-profile'
os.environ['GHOST_FILES_HOME'] = os.path.join(OUT, 'home')
sys.path[:0] = [os.path.expanduser('~/dot-ui/ghost'), os.path.expanduser('~/dot-ui/ghost/mcp')]
import office_server as O
import fixtures

PAPER = [('Title', 'Lightweight Demand Forecasting for Small Cafés Using Gradient-Boosted Trees'),
         ('Standard', 'A. Researcher and B. Student'),
         ('Standard', 'Department of Computer Science, Example University (made-up paper for a test)'),
         ('Text Body', 'Abstract—Small food businesses rarely forecast demand, because common tools need data skills '
                       'and expensive software. We test a gradient-boosted tree model on six months of made-up café orders '
                       'and compare it with a seasonal naive baseline. The model lowers the mean absolute error by 21 percent '
                       'while running on an ordinary laptop. All data in this paper is invented for a software test.'),
         ('Text Body', 'Index Terms—demand forecasting, small business, gradient boosting, time series'),
         ('Heading 1', 'Introduction'),
         ('Text Body', 'Forecasting how many orders arrive each day helps a café buy ingredients, plan staff and cut waste. '
                       'Large chains use dedicated systems; small cafés use experience. This paper asks whether a light model '
                       'can close part of that gap with data a café already has: its order history and the calendar.' * 2),
         ('Heading 1', 'Method'),
         ('Heading 2', 'Data'),
         ('Text Body', 'The data covers 184 days of orders split by category, channel and hour. Features are the day of '
                       'the week, holidays, the weather class and the orders of the previous seven days. ' * 3),
         ('Heading 2', 'Model'),
         ('Text Body', 'We train gradient-boosted trees with 300 estimators and a learning rate of 0.05, and compare them '
                       'with a seasonal naive forecast that repeats the value from the same weekday one week earlier. ' * 3),
         ('Heading 1', 'Results'),
         ('Text Body', 'Across the last eight weeks the model reaches a mean absolute error of 9.8 orders per day against '
                       '12.4 for the baseline. The gain is largest on holidays and rainy days. ' * 3),
         ('Heading 1', 'Conclusion'),
         ('Text Body', 'A light model is enough to improve daily forecasts for a small café. Future work adds menu changes '
                       'and promotions as features and tests the method on real shops. ' * 2)]
TABLE = [['Model', 'MAE', 'RMSE'], ['Seasonal naive', '12.4', '16.1'], ['Gradient boosting', '9.8', '12.9']]

res = []


def ok(c, what):
    res.append(('PASS ' if c else 'FAIL ') + what)
    print(res[-1], flush=True)


def tool(name, **a):
    return json.loads(O.srv._tools[name][0](**a))


def paper():
    r = O.office_open(new='writer')
    doc = re.search(r'"([^"]+)"', r).group(1)
    for i, (st, t) in enumerate(PAPER):
        O.writer_add(t, style=st, doc=doc)
        if t == 'Results':
            pass
        if st == 'Text Body' and PAPER[i - 1][1] == 'Results':
            O.writer_insert_table(TABLE, caption='Table: Forecast error on the test weeks (made-up data)', doc=doc)
    return doc


shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(os.path.join(OUT, 'home', 'Documents'), exist_ok=True)
pics = fixtures.pictures(os.path.join(OUT, 'home', 'Pictures', 'fixtures'))
THEMES = json.load(open(os.path.expanduser('~/dot-ui/ghost/design_themes.json')))
for app in ('writer', 'impress'):
    for st in WANT:
        if app == 'impress' and st == 'research':
            continue
        doc = paper() if st == 'research' else fixtures.build(O, app, pics, os.path.join(OUT, 'home', 'Pictures', 'charts'))
        tag = f'{app}-{st}'
        tool('design_begin', backup_dir=os.path.join(OUT, 'backups'), doc=doc)
        f0 = tool('design_fingerprint', doc=doc)
        th = dict(THEMES['presets'][st], key=st)
        a = tool('design_apply', ops=[{'op': 'theme', 'theme': th, 'group': 'theme'}], doc=doc)
        ok(all(x['ok'] for x in a), f'{tag}: applied: {a[0]["text"][:160]}')
        f = tool('design_fingerprint', doc=doc)
        ok(f['same'] is True, f'{tag}: content unchanged')
        r = tool('design_render', outdir=os.path.join(OUT, tag), dpi=60, doc=doc)
        ok(r['count'] >= 1, f'{tag}: {r["count"]} pages')
        if app == 'writer':                       # Word copy, rendered later by a separate LibreOffice
            O.office_save(path=os.path.join(OUT, 'home', 'Documents', f'{tag}.docx'), copy=True, doc=doc)
        v = tool('design_revert', doc=doc)
        f2 = tool('design_fingerprint', doc=doc)
        ok(v['left'] == 0 and f2['same'] is True, f'{tag}: reverted {v["reverted"]} changes, content unchanged')
        rr = tool('design_render', outdir=os.path.join(OUT, tag + '-reverted'), dpi=30, doc=doc)
        ok(rr['count'] >= 1, f'{tag}: reverted render {rr["count"]} pages')

import subprocess
O_DOCS = os.path.join(OUT, 'home', 'Documents')
for f in sorted(glob.glob(os.path.join(O_DOCS, 'writer-*.docx'))):
    tag = os.path.basename(f)[:-5]
    dd = os.path.join(OUT, tag + '-docx')
    os.makedirs(dd, exist_ok=True)
    subprocess.run(['soffice', f'-env:UserInstallation=file://{OUT}/docx-profile', '--headless', '--convert-to', 'pdf',
                    '--outdir', dd, f], capture_output=True, timeout=180)
    pdf = os.path.join(dd, tag + '.pdf')
    ok(os.path.exists(pdf), f'{tag}: .docx copy opens')
    if os.path.exists(pdf):
        subprocess.run(['pdftoppm', '-r', '60', '-png', pdf, os.path.join(dd, 'page')])
WANT = WANT + [s + '-docx' for s in WANT]
from PIL import Image, ImageDraw
for app, n, tw in (('writer', 4, 300), ('impress', 5, 420)):
    rows = sorted([s for s in WANT if os.path.isdir(os.path.join(OUT, f'{app}-{s}'))])
    if not rows:
        continue
    th = int(tw * (1.414 if app == 'writer' else 0.5625))
    W = Image.new('RGB', (tw * n + 10 * n, (th + 24) * len(rows)), '#888888')
    dr = ImageDraw.Draw(W)
    for i, s in enumerate(rows):
        dr.text((4, i * (th + 24) + 4), s, fill='white')
        for j, pth in enumerate(sorted(glob.glob(os.path.join(OUT, f'{app}-{s}', '*.png')))[:n]):
            im = Image.open(pth).convert('RGB')
            im.thumbnail((tw, th))
            W.paste(im, (j * (tw + 10), i * (th + 24) + 20))
    W.save(os.path.join(OUT, f'sheet-{app}.jpg'), quality=88)
print('\n'.join(res))
print('ALL PASS' if all(x.startswith('PASS') for x in res) else 'SOME FAILED')

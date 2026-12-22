#!/usr/bin/env python3
"""Run the Excel-style AI task specifications (cases.json) against Lumi for Calc and write CASES.md.

Each case: open a fresh copy of its made-up dataset (or a blank sheet for a scan) in a private, headless
LibreOffice; give Lumi the user command (the real GPT-OSS model, or the scan pipeline for a picture); press
Insert; then check the sheet. CASES.md records, in the task-spec template, what Lumi understood, what it ran,
what came out and whether every check passed.

    python3 run_cases.py              # all cases
    python3 run_cases.py 1 3 8        # only these (1-based)
GPT-OSS: uses Lumi's model if it is running (port 8090); otherwise starts a private copy on port 8091 and stops
it at the end.
"""
import json, os, re, shutil, subprocess, sys, tempfile, threading, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
G = os.path.expanduser('~/dot-ui/ghost')
WORK = tempfile.mkdtemp(prefix='lumi-cases-')
os.environ['GHOST_LO_PIPE'] = 'lumi_cases'
os.environ['GHOST_LO_TEST_ARGS'] = f'--headless -env:UserInstallation=file://{HERE}/.lo-profile'
sys.path[:0] = [G, os.path.join(G, 'mcp')]
import mcplite, office_ai
import office_server as O


def healthy(port):
    try:
        return urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=2).status == 200
    except Exception:
        return False


def model():
    if os.environ.get('LUMI_URL'):                  # test another model already running (e.g. a Qwen3-VL)
        return os.environ['LUMI_URL'], None
    if healthy(8090):
        return 'http://127.0.0.1:8090', None
    if not healthy(8091):
        p = subprocess.Popen([os.path.expanduser('~/llama.cpp/build/bin/llama-server'), '-hf', 'ggml-org/gpt-oss-20b-GGUF',
                              '--offline', '-ngl', '99', '--n-cpu-moe', '15', '-c', '12288', '-fa', 'on', '--jinja',
                              '-ctk', 'q8_0', '-ctv', 'q8_0', '-np', '1', '--no-webui', '-t', '5',
                              '--chat-template-kwargs', '{"reasoning_effort": "low"}', '--host', '127.0.0.1', '--port', '8091'],
                             cwd=os.path.expanduser('~/llama.cpp'), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             env=dict(os.environ, HF_HOME=os.path.expanduser('~/.cache/huggingface')))
        for _ in range(180):
            if healthy(8091):
                break
            time.sleep(1)
        return 'http://127.0.0.1:8091', p
    return 'http://127.0.0.1:8091', None


EV = []


class Daemon:
    URL = ''
    busy = threading.Lock()
    _conf, GEN, mcp = {}, None, {}

    @staticmethod
    def emit(**kw):
        EV.append(kw)

    start_llama = stop_llama = staticmethod(lambda: True)
    # LUMI_VL=1: the model under test is a vision model (scans go through it, OCR double-checks)
    CURRENT = 'qwen3vl-8b' if os.environ.get('LUMI_VL') else 'gpt-oss'
    brains = staticmethod(lambda: [['gpt-oss', 'GPT-OSS 20B'], ['qwen3vl-8b', 'Qwen3-VL 8B · sees pictures']])
    sees_pictures = staticmethod(lambda: bool(os.environ.get('LUMI_VL')))


# ---------------------------------------------------------------- helpers the checks use
DOC = {'d': None}


def _sh(name):
    return DOC['d'].Sheets.getByName(name)


def sheets():
    return list(DOC['d'].Sheets.ElementNames)


def _c(sheet, ref):
    return _sh(sheet).getCellRangeByName(ref).getCellByPosition(0, 0)


def cell(sheet, ref):
    return _c(sheet, ref).String


def val(sheet, ref):
    return _c(sheet, ref).Value


def formula(sheet, ref):
    return _c(sheet, ref).Formula


def is_number(sheet, ref):
    c = _c(sheet, ref)
    return c.Type.value == 'VALUE' or (c.Type.value == 'FORMULA' and c.FormulaResultType2 == 1)


def last_row(sheet):
    c = _sh(sheet).createCursor()
    c.gotoEndOfUsedArea(False)
    return c.RangeAddress.EndRow + 1


def table(sheet):
    c = _sh(sheet).createCursor()
    c.gotoEndOfUsedArea(False)
    a = c.RangeAddress
    data = _sh(sheet).getCellRangeByPosition(0, 0, a.EndColumn, a.EndRow).DataArray
    return [dict(zip(data[0], r)) for r in data[1:]]


def texts(sheet):
    return [v for r in table(sheet) for v in r.values() if isinstance(v, str)]


def count_rows(sheet, pred):
    return sum(1 for r in table(sheet) if pred(r))


def group_sum(sheet, g, v):
    out = {}
    for r in table(sheet):
        out[r[g]] = out.get(r[g], 0) + r[v]
    return out


def top_group(sheet, g, v):
    s = group_sum(sheet, g, v)
    return max(s, key=s.get)


def cf_formulas(sheet, ref):
    cf = _c(sheet, ref).ConditionalFormat
    return [cf.getByIndex(i).Formula1 for i in range(cf.Count)]


def charts():
    return sum(DOC['d'].Sheets.getByName(n).Charts.Count for n in sheets())


def _report():
    return sheets()[-1]


def _row_of(label):
    sh = _sh(_report())
    for y in range(0, 200):
        if sh.getCellByPosition(0, y).String.strip().casefold() == str(label).casefold():
            return y
    return None


def has_value(sheet, v, tol=1.0):
    """Some cell of the sheet shows this number (a formula's result counts)."""
    c = _sh(sheet).createCursor()
    c.gotoEndOfUsedArea(False)
    a = c.RangeAddress
    data = _sh(sheet).getCellRangeByPosition(0, 0, a.EndColumn, a.EndRow).DataArray
    return any(isinstance(x, float) and abs(x - v) <= tol for r in data for x in r)


def anywhere(v, tol=1.0):
    return any(has_value(n, v, tol) for n in sheets())


def column(sheet, heading):
    """The values under a heading (row 1), by name."""
    return [r.get(heading) for r in table(sheet)]


def heading_like(sheet, word):
    return next((h for h in table(sheet)[0].keys() if word.lower() in str(h).lower()), None) if table(sheet) else None


def found(label):
    return _row_of(label) is not None


def value_next_to(label):
    y = _row_of(label)
    return _sh(_report()).getCellByPosition(1, y).Value if y is not None else float('nan')


def rank_of(label):
    sh, y = _sh(_report()), _row_of(label)
    if y is None:
        return None
    for hy in range(y, -1, -1):
        for x in range(1, 10):
            if sh.getCellByPosition(x, hy).String == 'Rank':
                return int(sh.getCellByPosition(x, y).Value)
    return None


def money_in(text, v):
    n = int(round(v))
    s = str(n)
    head, tail = s[:-3], s[-3:]
    parts = []
    while len(head) > 2:
        parts.insert(0, head[-2:])
        head = head[:-2]
    indian = ','.join(([head] if head else []) + parts + [tail])
    flat = text.replace(' ', '')
    return any(x in flat for x in (indian, f'{n:,}', s))


# ---------------------------------------------------------------- run
def run_case(i, case, desk, cl):
    global staged, said
    EV.clear()
    if case.get('data'):
        src = os.path.join(WORK, f'{i}-{case["data"]}')
        shutil.copy(os.path.join(HERE, 'data', case['data']), src)
        d = desk.loadComponentFromURL('file://' + src, '_blank', 0, ())
    else:
        d = desk.loadComponentFromURL('private:factory/scalc', '_blank', 0, ())
    DOC['d'] = d
    title = d.Title
    t0 = time.time()
    if case.get('image'):
        img = os.path.join(WORK, f'{i}-{case["image"]}')
        shutil.copy(os.path.join(HERE, 'images', case['image']), img)
        office_ai.scan(f'c{i}', img, title)
    else:
        office_ai.chat(f'c{i}', 'calc', title, case['command'], [])
    secs = time.time() - t0
    prop = next((e for e in EV if e.get('kind') == 'proposal'), None)
    staged = prop['ops'] if prop else []
    said = (prop or {}).get('text') or next((e.get('text') for e in reversed(EV) if e.get('kind') == 'done' and e.get('text')), '')
    applied = None
    if staged:
        EV.clear()
        office_ai.apply(f'a{i}', staged)
        applied = next((e for e in EV if e.get('kind') == 'applied'), None)
    res = []
    for what, expr in case['checks']:
        try:
            ok = bool(eval(expr))
        except Exception as e:
            ok, what = False, f'{what} (check failed to run: {type(e).__name__}: {e})'
        res.append((what, ok))
    tools = [o['tool'] for o in staged]
    want = case.get('tools', [])          # [] = answer only, None = any tools
    tool_ok = True if want is None else bool((not want and not tools) or (want and all(w in tools for w in want)))
    d.close(True)
    return {'secs': secs, 'said': said, 'ops': staged, 'applied': applied, 'checks': res, 'tool_ok': tool_ok}


def md_case(i, c, r):
    L = [f'## {i}. {c["name"]}', '',
         f'**Data:** `{c.get("data") or c.get("image")}` (made-up) · **Result:** ' +
         ('✅ PASS' if r['tool_ok'] and all(ok for _, ok in r['checks']) else '❌ FAIL') + f' · {r["secs"]:.0f} s', '',
         '### 1. Problem statement', c['problem'], '', '### 2. User command', f'> {c["command"]}', '',
         '### 3. AI interpretation', '*Expected:*'] + [f'- {x}' for x in c['interpretation']] + [
         '', f'*Lumi understood:* {r["said"] or "—"}', '',
         f'*Operation chosen:* ' + (', '.join(f'`{o["tool"]}`' for o in r['ops']) or 'none (answer only)') +
         (' ✓' if r['tool_ok'] else f' ✗ (expected {", ".join(c.get("tools") or ["no change"])})'), '',
         '### 4. Execution', f'- **Operation:** {c["operation"]}', f'- **Logic:** {c["logic"]}', f'- **Output location:** {c["output"]}']
    for o in r['ops']:
        if o.get('how'):
            L.append(f'- *Lumi ran:* {o["label"]} — `{o["how"][:300]}`')
    L += ['', '### 5. Expected result', c['expected'], '']
    tabs = [t for o in r['ops'] for t in (o.get('preview') or {}).get('tables', [])]
    if tabs:
        rows = tabs[0]['rows'][:8]
        L += ['*What Lumi produced (preview):*', '', '| ' + ' | '.join(map(str, rows[0])) + ' |', '|' + '---|' * len(rows[0])]
        L += ['| ' + ' | '.join(map(str, x)) + ' |' for x in rows[1:]] + ['']
    if r['applied']:
        for s in r['applied'].get('steps') or []:
            for line in str(s).split('\n'):
                if line.startswith('Checked:'):
                    L.append(f'*Lumi\'s own check after Insert:* {line[9:]}')
        L.append('')
    L += ['### 6. Validation'] + [f'- {"✅" if ok else "❌"} {w}' for w, ok in r['checks']] + ['']
    return '\n'.join(L)


def main():
    cases = json.load(open(os.path.join(HERE, 'cases.json')))
    pick = [int(a) for a in sys.argv[1:]] or list(range(1, len(cases) + 1))
    url, started = model()
    Daemon.URL = url
    cl = mcplite.Client(['python3', os.path.join(G, 'mcp/office_server.py')], timeout=60)
    Daemon.mcp['office'] = {'client': cl, 'tools': cl.tools, 'label': 'LibreOffice', 're': None}
    office_ai.init(Daemon)
    desk = O._desktop()
    out, npass = [], 0
    try:
        for i in pick:
            c = cases[i - 1]
            print(f'{i:2}. {c["name"]} …', end=' ', flush=True)
            try:
                r = run_case(i, c, desk, cl)
            except Exception as e:
                r = {'secs': 0, 'said': f'CRASH {type(e).__name__}: {e}', 'ops': [], 'applied': None,
                     'checks': [('ran', False)], 'tool_ok': False}
            ok = r['tool_ok'] and all(x for _, x in r['checks'])
            npass += ok
            print('PASS' if ok else 'FAIL ' + '; '.join(w for w, x in r['checks'] if not x), flush=True)
            out.append(md_case(i, c, r))
    finally:
        cl.close()
        try:
            desk.terminate()
        except Exception:
            pass
        if started:
            started.terminate()
    head = ['# Lumi for Calc — AI task specifications and results', '',
            f'Run {time.strftime("%Y-%m-%d %H:%M")} · GPT-OSS 20B on this computer · **{npass} of {len(pick)} passed**.', '',
            'Each case follows the task-spec template: problem statement, user command, AI interpretation, execution, '
            'expected result, validation. The datasets and pictures are made up (`data/`, `images/`; rebuild them with '
            '`make_data.py` and `make_images.py`). Validation checks the real sheet after Insert, and the expected numbers '
            'are worked out from the data, not typed in.', '']
    with open(os.path.join(HERE, 'CASES.md'), 'w') as f:
        f.write('\n'.join(head + out) + '\n')
    print(f'\n{npass} of {len(pick)} passed → {os.path.join(HERE, "CASES.md")}')


staged, said = [], ''
if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""Picture of a table → a real spreadsheet table (Lumi for LibreOffice Calc).

1. ocr_run.py (RapidOCR, on this computer) gives every piece of text with its box.
2. The text is straightened (the page may be photographed at an angle), grouped into rows by height and into
   columns by the empty gaps between them.
3. Cells become real values: numbers (₹5,00,000 → 500000 with the ₹ format), percentages, dates.
4. Arithmetic that the picture shows becomes formulas when it adds up: a Total row → =SUM(…), Amount = Qty × Rate,
   Profit = Sales − Expenses. When it does not add up, the picture's number is kept and the cell is flagged.
5. Text the reader was unsure about is flagged too; flagged cells get a yellow background and a note.
No model guesses any value: everything written is what the picture says.
"""
import datetime, json, math, os, re, statistics, subprocess, unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
VENV_PY = os.path.join(HERE, '.venv/bin/python')
LOW = 0.85                       # OCR confidence below this → flagged

CUR_SIGNS = {'₹': 'INR', 'rs': 'INR', 'rs.': 'INR', 'inr': 'INR', '$': 'USD', 'usd': 'USD', '€': 'EUR', 'eur': 'EUR',
             '£': 'GBP', 'gbp': 'GBP', '¥': 'JPY'}
FORMATS = {'INR': ('[$₹-4009]#,##0', 'en', 'IN', '₹'), 'USD': ('[$$-409]#,##0', 'en', 'US', '$'),
           'EUR': ('[$€-x-euro2] #,##0', 'en', 'IE', '€'), 'GBP': ('[$£-809]#,##0', 'en', 'GB', '£'),
           'JPY': ('[$¥-411]#,##0', 'ja', 'JP', '¥')}
MONTHS = {m: i + 1 for i, m in enumerate(['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'])}


def ocr(path, timeout=180):
    r = subprocess.run([VENV_PY, '-I', os.path.join(HERE, 'ocr_run.py'), path], capture_output=True, text=True,
                       timeout=timeout)
    if r.returncode:
        tail = (r.stderr or '').strip().splitlines()
        raise RuntimeError('The text reader failed: ' + (tail[-1] if tail else f'exit {r.returncode}'))
    return json.loads(r.stdout or '[]')


# ---------------------------------------------------------------- layout: rows and columns
def _deskew(items):
    angs = []
    for it in items:
        (x0, y0), (x1, y1) = it['box'][0], it['box'][1]
        if x1 - x0 > 3 * abs(it['box'][3][1] - y0 + 1e-9) * 0 + 40:
            angs.append(math.atan2(y1 - y0, x1 - x0))
    a = statistics.median(angs) if angs else 0.0
    ca, sa = math.cos(-a), math.sin(-a)
    for it in items:
        pts = [(x * ca - y * sa, x * sa + y * ca) for x, y in it['box']]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        it.update(x0=min(xs), x1=max(xs), y0=min(ys), y1=max(ys))
        it['cy'], it['h'] = (it['y0'] + it['y1']) / 2, it['y1'] - it['y0']
    return math.degrees(a)


def _rows(items, H):
    rows = []
    for it in sorted(items, key=lambda i: i['cy']):
        if rows and abs(it['cy'] - rows[-1]['cy']) < 0.55 * H:
            r = rows[-1]
            r['items'].append(it)
            r['cy'] = sum(i['cy'] for i in r['items']) / len(r['items'])
        else:
            rows.append({'cy': it['cy'], 'items': [it]})
    for r in rows:
        r['items'].sort(key=lambda i: i['x0'])
    return rows


def _bands(rows, H):
    """Columns = runs of x where table rows have text, split by gaps wider than about one character height."""
    multi = [r for r in rows if len(r['items']) >= 2]
    if not multi:
        return []
    lo = min(i['x0'] for r in multi for i in r['items'])
    hi = max(i['x1'] for r in multi for i in r['items'])
    n = int(hi - lo) + 2
    cov = [0] * n
    for r in multi:
        seen = bytearray(n)
        for i in r['items']:
            for x in range(int(i['x0'] - lo), int(i['x1'] - lo) + 1):
                seen[x] = 1
        for x in range(n):
            cov[x] += seen[x]
    thr = int(0.12 * len(multi))         # a gap may be crossed by a cell or two that spans columns
    runs, start = [], None
    for x in range(n):
        if cov[x] > thr and start is None:
            start = x
        elif cov[x] <= thr and start is not None:
            runs.append([start, x - 1])
            start = None
    if start is not None:
        runs.append([start, n - 1])
    bands = []
    for a, b in runs:
        if bands and a - bands[-1][1] < 0.8 * H:
            bands[-1][1] = b
        else:
            bands.append([a, b])
    return [(a + lo, b + lo) for a, b in bands]


def _grid(rows, bands):
    out = []
    for r in rows:
        cells = [[] for _ in bands]
        for it in r['items']:
            ov = [max(0.0, min(it['x1'], b) - max(it['x0'], a)) for a, b in bands]
            k = max(range(len(bands)), key=lambda j: ov[j]) if max(ov) > 0 else \
                min(range(len(bands)), key=lambda j: abs((bands[j][0] + bands[j][1]) / 2 - (it['x0'] + it['x1']) / 2))
            cells[k].append(it)
        out.append([{'t': ' '.join(i['t'] for i in c).strip(), 's': min((i['s'] for i in c), default=1.0)} for c in cells])
    return out


# ---------------------------------------------------------------- values
_FIX = str.maketrans({'O': '0', 'o': '0', 'D': '0', 'Q': '0', 'l': '1', 'I': '1', '|': '1', 'i': '1', 'S': '5',
                      's': '5', 'B': '8', 'Z': '2', 'z': '2'})


def parse_num(s):
    t = s.strip().replace(' ', '')
    cur = None
    m = re.match(r'^(₹|rs\.?|inr|\$|usd|€|eur|£|gbp|¥)', t, re.I)
    if m:
        cur, t = CUR_SIGNS.get(m.group(1).lower()), t[m.end():]
    m = re.search(r'(₹|\$|€|£|¥)$', t)
    if m:
        cur, t = cur or CUR_SIGNS[m.group(1)], t[:m.start()]
    odd = False
    if not cur and len(t) > 1 and t[1].isdigit() and not t[0].isdigit() and t[0] not in '(-−+.,' and \
            unicodedata.category(t[0])[0] in 'SL' and not t[0].isascii():
        t, odd = t[1:], True               # a currency sign read as another symbol (₹ → 天, ¥ …)
    neg = (t.startswith('(') and t.endswith(')')) or t.startswith('-') or t.startswith('−')
    t = t.strip('()').lstrip('-−+')
    pct = t.endswith('%')
    t = t.rstrip('%')
    fixed = False
    core = re.sub(r'[,.]', '', t)
    if core and not core.isdigit() and sum(c.isdigit() for c in core) / len(core) >= 0.6:
        t2 = t.translate(_FIX)
        if re.sub(r'[,.]', '', t2).isdigit():
            t, fixed = t2, True
    if not re.fullmatch(r'\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?', t):
        return None
    v = float(t.replace(',', ''))
    return {'v': -v if neg else v, 'cur': cur, 'pct': pct, 'fixed': fixed or odd,
            'indian': bool(re.fullmatch(r'\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d+)?', t)), 'dec': len(t.split('.')[1]) if '.' in t else 0}


def parse_date(s):
    t = s.strip()
    m = re.fullmatch(r'(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})', t)
    if m:
        return ('ymd', int(m.group(1)), int(m.group(2)), int(m.group(3)))
    m = re.fullmatch(r'(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})', t)
    if m:
        y = int(m.group(3))
        return ('ab', int(m.group(1)), int(m.group(2)), y + 2000 if y < 100 else y)
    m = re.fullmatch(r'(\d{1,2})\s*([A-Za-z]{3})[a-z]*\.?,?\s*(\d{4})', t)
    if m and m.group(2).lower() in MONTHS:
        return ('dmy', int(m.group(3)), MONTHS[m.group(2).lower()], int(m.group(1)))
    return None


def _serial(y, m, d):
    try:
        return float((datetime.date(y, m, d) - datetime.date(1899, 12, 30)).days)
    except ValueError:
        return None


def _col(n):
    s = ''
    n += 1
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def show(v, fmt):
    """A number as the sheet will show it (for the preview)."""
    if not isinstance(v, float):
        return str(v)
    if fmt and fmt.get('kind') == 'date':
        return (datetime.date(1899, 12, 30) + datetime.timedelta(days=int(v))).strftime('%d/%m/%Y')
    if fmt and fmt.get('kind') == 'pct':
        return f'{v * 100:.{fmt.get("dec", 0)}f}%'
    dec = (fmt or {}).get('dec', 0 if v.is_integer() else 2)
    sign = (fmt or {}).get('sign', '')
    if (fmt or {}).get('cur') == 'INR':
        s = f'{abs(v):.{dec}f}'
        whole, _, frac = s.partition('.')
        head, tail = whole[:-3], whole[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        return ('-' if v < 0 else '') + sign + ','.join(parts + [tail]) + (f'.{frac}' if frac else '')
    return ('-' if v < 0 else '') + sign + f'{abs(v):,.{dec}f}'


# ---------------------------------------------------------------- the whole table
TOTAL = re.compile(r'^\s*(grand\s+|sub\s*-?\s*)?total\b|^\s*sum\b|^\s*net\s+total\b', re.I)


def build(items):
    items = [dict(i) for i in items if str(i.get('t', '')).strip()]
    if not items:
        raise ValueError('No text was found in the picture.')
    angle = _deskew(items)
    H = statistics.median(i['h'] for i in items)
    rows = _rows(items, H)
    bands = _bands(rows, H)
    if len(bands) < 2:
        raise ValueError('No table was found: the text is not in columns. (Lumi reads tables, not plain text.)')
    first = next(k for k, r in enumerate(rows) if len(r['items']) >= 2)
    last = max(k for k, r in enumerate(rows) if len(r['items']) >= 2)
    title = ' '.join(' '.join(i['t'] for i in r['items']) for r in rows[:first]).strip()
    notes = [' '.join(i['t'] for i in r['items']) for r in rows[last + 1:]]
    g = _grid(rows[first:last + 1], bands)
    ncol = len(bands)
    # drop columns the reader left empty
    keep = [c for c in range(ncol) if any(r[c]['t'] for r in g)]
    g = [[r[c] for c in keep] for r in g]
    return _table(g, title, notes, angle, len(items), statistics.mean(i['s'] for i in items))


ROLE_CODES = {'i': 'item', 's': 'section', 'st': 'subtotal', 't': 'tax', 'f': 'fee', 'T': 'total'}


def build_cells(title, header, rows):
    """The same table from cells a vision model copied ({title, header|null, rows: [[cell…, role]]}).
    A row shorter than the others lost its empty cells: its words stay left, its numbers go right."""
    roles, cells = [], []
    for r in rows:
        r = [str(x if x is not None else '').strip() for x in r]
        role = ROLE_CODES.get(r[-1]) if r and r[-1] in ROLE_CODES else None
        if role:
            r = r[:-1]
        roles.append(role or 'item'); cells.append(r)
    ncol = max([len(r) for r in cells] + [len(header or [])])
    if ncol < 2 or not cells:
        raise ValueError('No table was found in the picture.')
    def fit(r):
        if len(r) >= ncol:
            return r[:ncol]
        words = [x for x in r if x and not parse_num(x)]
        nums = [x for x in r if x and parse_num(x)]
        return words + [''] * (ncol - len(words) - len(nums)) + nums
    g = [[{'t': x, 's': 1.0} for x in fit(r)] for r in cells]
    if header:
        g.insert(0, [{'t': str(x or ''), 's': 1.0} for x in fit(list(header))])
    return _table(g, title or '', [], 0.0, sum(1 for r in g for x in r if x['t']), 1.0,
                  header=bool(header), roles=roles)


def _table(g, title, notes, angle, words, conf, header=None, roles=None):
    """g: rows of {'t': text, 's': sureness}. header: True/False when known, else guessed. roles: one per body row."""
    ncol = len(g[0])
    flags = {}                                    # (row, col) in the written table (row 0 = headings) → reason
    if (header is False) if header is not None else _no_header(g):   # a list (Rent 12,000 …) with no heading line
        body = g
        head = ['Item' if c == 0 else ('Amount' if ncol == 2 else f'Amount {c}') for c in range(ncol)]
        notes.insert(0, 'The picture has no heading row, so the columns were named ' + ', '.join(head) + '.')
    else:
        head = [c['t'] for c in g[0]]
        body = g[1:]
        for c, h in enumerate(g[0]):
            if h['s'] < LOW:
                flags[(0, c)] = f'unsure reading of "{h["t"]}"'
    roles = roles if roles and len(roles) == len(body) else _roles(body)
    tot = next((k for k in range(len(body) - 1, -1, -1) if roles[k] == 'total'), None)
    data_rows = [k for k in range(len(body)) if k != tot]
    item_rows = [k for k in data_rows if roles[k] == 'item']
    cols, values = [], [[None] * ncol for _ in body]
    for c in range(ncol):
        cells = [(k, body[k][c]) for k in data_rows if body[k][c]['t']]
        nums = {k: parse_num(x['t']) for k, x in cells}
        dates = {k: parse_date(x['t']) for k, x in cells}
        n_num = sum(1 for v in nums.values() if v)
        n_date = sum(1 for v in dates.values() if v)
        fmt = None
        if cells and n_date >= 0.7 * len(cells) and n_date >= n_num:
            dmy = not any(d[0] == 'ab' and d[2] > 12 for d in dates.values() if d)   # a middle part > 12 → m/d/y
            fmt = {'kind': 'date', 'code': 'DD/MM/YYYY' if dmy else 'MM/DD/YYYY', 'lang': 'en', 'country': 'GB' if dmy else 'US'}
            for k, x in cells:
                d = dates[k]
                sv = None
                if d:
                    if d[0] == 'ab':
                        sv = _serial(d[3], d[2], d[1]) if dmy else _serial(d[3], d[1], d[2])
                    else:
                        sv = _serial(d[1], d[2], d[3])
                values[k][c] = sv if sv is not None else x['t']
                if sv is None:
                    flags[(k + 1, c)] = f'"{x["t"]}" is not a date'
                elif x['s'] < LOW:
                    flags[(k + 1, c)] = f'unsure reading of "{x["t"]}"'
        elif cells and n_num >= 0.7 * len(cells):
            ps = [v for v in nums.values() if v]
            curs = [p['cur'] for p in ps if p['cur']]
            cur = statistics.mode(curs) if curs else None
            if sum(p['indian'] for p in ps) >= max(1, 0.3 * len(ps)) and cur in (None, 'JPY'):
                cur = 'INR'                        # 5,00,000 grouping: rupees (₹ is often read as ¥ or dropped)
            pct = sum(p['pct'] for p in ps) > 0.5 * len(ps)
            dec = max((p['dec'] for p in ps), default=0)
            if pct:
                fmt = {'kind': 'pct', 'code': '0' + ('.' + '0' * dec if dec else '') + '%', 'dec': dec}
            elif cur:
                code, lang, country, sign = FORMATS[cur]
                fmt = {'kind': 'money', 'cur': cur, 'code': code + ('.' + '0' * dec if dec else ''), 'lang': lang,
                       'country': country, 'sign': sign, 'dec': dec}
            else:
                big = any(abs(p['v']) >= 1000 for p in ps)
                fmt = {'kind': 'number', 'code': ('#,##0' if big else '0') + ('.' + '0' * dec if dec else ''), 'dec': dec}
            for k, x in cells:
                p = nums[k]
                if not p:
                    values[k][c] = x['t']
                    flags[(k + 1, c)] = f'"{x["t"]}" is not a number'
                    continue
                values[k][c] = p['v'] / 100 if p['pct'] else p['v']
                if p['fixed']:
                    flags[(k + 1, c)] = f'read as "{x["t"]}", taken as {show(values[k][c], fmt)}'
                elif p['cur'] and cur and p['cur'] != cur:
                    flags[(k + 1, c)] = f'read as "{x["t"]}", taken as {show(values[k][c], fmt)}'
                elif x['s'] < LOW:
                    flags[(k + 1, c)] = f'unsure reading of "{x["t"]}"'
        else:
            for k, x in cells:
                values[k][c] = x['t']
                if x['s'] < LOW:
                    flags[(k + 1, c)] = f'unsure reading of "{x["t"]}"'
        cols.append(fmt)
    notes_out, formulas, checks, expect = list(notes), 0, [], []
    numcols = [c for c in range(ncol) if cols[c] and cols[c]['kind'] in ('money', 'number', 'pct')]
    # row arithmetic: C = A × B, C = A − B, C = A + B (for most rows) → formulas
    for c in numcols:
        best = None
        for a in numcols:
            for b in numcols:
                if len({a, b, c}) < 3 or (b < a and best is None and False):
                    continue
                for op, fn in (('*', lambda x, y: x * y), ('-', lambda x, y: x - y), ('+', lambda x, y: x + y)):
                    if op in '*+' and b < a:
                        continue
                    rs = [k for k in item_rows if all(isinstance(values[k][j], float) for j in (a, b, c))]
                    if len(rs) < 2:
                        continue
                    hit = [k for k in rs if abs(fn(values[k][a], values[k][b]) - values[k][c]) <= 0.006 * max(1, abs(values[k][c]))]
                    if len(hit) >= max(2, 0.8 * len(rs)) and (best is None or len(hit) > len(best[3])):
                        best = (a, b, op, hit, rs)
        if best:
            a, b, op, hit, rs = best
            for k in rs:
                if k in hit:
                    expect.append([k + 1, c, values[k][c]])
                    values[k][c] = f'={_col(a)}{k + 2}{op}{_col(b)}{k + 2}'
                    formulas += 1
                else:
                    flags[(k + 1, c)] = (f'the picture says {show(values[k][c], cols[c])}, but {head[a]} {op} {head[b]} '
                                         f'= {show(eval_op(values[k][a], values[k][b], op), cols[c])}')
            checks.append(f'{head[c]} = {head[a]} {"×" if op == "*" else op} {head[b]} on {len(hit)} of {len(rs)} rows')
    if any(r in ('subtotal', 'tax', 'fee') for r in roles):
        tot = _ledger(body, roles, values, cols, numcols, head, flags, checks, expect)
        formulas += sum(1 for row in values for v in row if isinstance(v, str) and v.startswith('=') and not re.fullmatch(r'=[A-Z]+\d+[*+-][A-Z]+\d+', v))
    elif tot is not None:
        top, bottom = 2, 1 + len(body)        # sheet rows of the data (row 1 = headings)
        for c in numcols:
            p = parse_num(body[tot][c]['t']) if body[tot][c]['t'] else None
            col_vals = [_num_of(values[k][c], values, k) for k in data_rows]
            s = sum(v for v in col_vals if v is not None)
            if not p:
                continue
            want = p['v'] / 100 if p['pct'] else p['v']
            rng = f'{_col(c)}{top}:{_col(c)}{top + tot - 1}' if tot == len(body) - 1 else None
            if rng and abs(s - want) <= 0.006 * max(1, abs(want)):
                values[tot][c] = f'=SUM({rng})'
                expect.append([tot + 1, c, want])
                formulas += 1
                checks.append(f'{head[c]} total {show(want, cols[c])} = the sum of the rows')
            else:
                values[tot][c] = want
                flags[(tot + 1, c)] = (f'the picture says {show(want, cols[c])}, but the rows add up to {show(s, cols[c])}: '
                                       'a number may be misread, or the total is wrong')
        for c in range(ncol):
            if values[tot][c] is None and body[tot][c]['t']:
                values[tot][c] = body[tot][c]['t']
    table = [head] + [[v if v is not None else '' for v in row] for row in values]
    return {'title': title, 'rows': table, 'formats': cols, 'flags': [[r, c, why] for (r, c), why in sorted(flags.items())],
            'total_row': (tot + 1) if tot is not None else None, 'notes': notes_out,
            'roles': {str(k + 1): r for k, r in enumerate(roles) if r != 'item'}, 'angle': round(angle, 1),
            'formulas': formulas, 'checks': checks, 'expect': expect, 'words': words,
            'confidence': round(conf, 3)}


SUBTOTAL = re.compile(r'^\s*sub\s*-?\s*total\b', re.I)
CHARGE = re.compile(r'\b(gst|cgst|sgst|igst|vat|tax(es)?|cess|service|fee|tip|charges?|delivery|add[\s-]?ons?|surcharge|'
                    r'discount|packing|shipping|round(ing)?\s*off)\b|\d\s*%', re.I)


def _label(row):
    return ' '.join(x['t'] for x in row if x['t'] and not parse_num(x['t']))


def _no_header(g):
    """True when the first line is already data: its amount cells are numbers, like the lines below it."""
    if len(g) < 2:
        return False
    amounts = [c for c in range(1, len(g[0])) if g[0][c]['t']]
    return bool(amounts) and all(parse_num(g[0][c]['t']) for c in amounts) and \
        any(parse_num(g[1][c]['t']) for c in amounts if g[1][c]['t'])


def _roles(body):
    """item · section (a name with no amounts above its items) · subtotal · tax / fee (after a subtotal, or named
    like GST 18%) · total."""
    roles = []
    for k, row in enumerate(body):
        lab = _label(row)
        has_num = any(parse_num(x['t']) for x in row[1:] if x['t'])
        if SUBTOTAL.search(lab):
            roles.append('subtotal')
        elif TOTAL.search(lab):
            roles.append('total')
        elif not has_num:
            roles.append('section' if lab and k + 1 < len(body) else 'item')
        elif CHARGE.search(lab) or 'subtotal' in roles:
            roles.append('tax' if re.search(r'gst|vat|tax|cess', lab, re.I) else 'fee')
        else:
            roles.append('item')
    return roles


def _ledger(body, roles, values, cols, numcols, head, flags, checks, expect):
    """Subtotal = SUM of its items, a tax of n% = its base × n% (the base can be a section: 'GST 18% on subs'),
    total = subtotal + taxes and fees. A number that does not match stays as the picture wrote it, marked yellow."""
    row = lambda k: k + 2                               # sheet row of body row k (row 1 = headings)
    sections, cur = {}, None                            # section name → its item rows
    for k, r in enumerate(roles):
        if r == 'section':
            cur = _label(body[k]).rstrip(':').strip().lower(); sections[cur] = []
        elif r == 'item' and cur is not None:
            sections[cur].append(k)
        elif r in ('subtotal', 'total'):
            cur = None
    tot = None
    for c in numcols:
        L = _col(c)
        num = lambda k: _num_of(values[k][c], values, k)
        start, sub = 0, None
        parts = []                                       # the rows the total adds up
        for k, r in enumerate(roles):
            v = values[k][c]
            if r == 'subtotal':
                items = [j for j in range(start, k) if roles[j] == 'item']
                s = sum(num(j) or 0 for j in items)
                if isinstance(v, float) and items and abs(s - v) <= 0.006 * max(1, abs(v)):
                    expect.append([k + 1, c, v]); values[k][c] = f'=SUM({L}{row(start)}:{L}{row(k - 1)})'
                    checks.append(f'{_label(body[k])} {show(v, cols[c])} = the sum of its {len(items)} lines')
                elif isinstance(v, float):
                    flags[(k + 1, c)] = f'the picture says {show(v, cols[c])}, but its lines add up to {show(s, cols[c])}'
                sub, start, parts = k, k + 1, [k]
            elif r in ('tax', 'fee') and isinstance(v, float):
                lab = _label(body[k])
                m = re.search(r'(\d+(?:\.\d+)?)\s*%', lab)
                on = next((n for n in sections if re.search(r'\bon\s+' + re.escape(n[:4]), lab, re.I)), None)
                done = False
                if m:
                    rate = float(m.group(1)) / 100
                    if on and sections[on]:
                        rs = sections[on]
                        base, ref = sum(num(j) or 0 for j in rs), f'SUM({L}{row(rs[0])}:{L}{row(rs[-1])})'
                        what = f'{on} lines'
                    elif sub is not None:
                        base, ref, what = num(sub) or 0, f'{L}{row(sub)}', _label(body[sub])
                    else:
                        its = [j for j in range(k) if roles[j] == 'item']
                        base, ref, what = sum(num(j) or 0 for j in its), f'SUM({L}{row(0)}:{L}{row(k - 1)})', 'the lines above'
                    if base and abs(base * rate - v) <= max(0.011, 0.002 * abs(v)):
                        expect.append([k + 1, c, v]); values[k][c] = f'=ROUND({ref}*{m.group(1)}%;2)'
                        checks.append(f'{lab} {show(v, cols[c])} = {m.group(1)}% of {what}')
                        done = True
                    else:
                        flags[(k + 1, c)] = (f'the picture says {show(v, cols[c])}, but {m.group(1)}% of {what} is '
                                             f'{show(round(base * rate, 2), cols[c])}')
                        done = True
                parts.append(k)
                if not done and r == 'tax':
                    flags[(k + 1, c)] = f'kept as written: no rate found in "{lab}"'
            elif r == 'item' and sub is not None:
                parts.append(k)
            elif r == 'total':
                tot = k
                if v is None and body[k][c]['t'] and parse_num(body[k][c]['t']):
                    p = parse_num(body[k][c]['t']); v = values[k][c] = p['v'] / 100 if p['pct'] else p['v']
                if not parts:                            # no subtotal: everything above
                    parts = [j for j in range(k) if roles[j] in ('item', 'tax', 'fee')]
                s = sum(num(j) or 0 for j in parts)
                if isinstance(v, float) and parts and abs(s - v) <= 0.006 * max(1, abs(v)):
                    expect.append([k + 1, c, v])
                    values[k][c] = ('=' + '+'.join(f'{L}{row(j)}' for j in parts)) if sub is not None else f'=SUM({L}{row(0)}:{L}{row(k - 1)})'
                    checks.append(f'{_label(body[k])} {show(v, cols[c])} = ' +
                                  (' + '.join(_label(body[j]) for j in parts) if sub is not None else 'the sum of the lines'))
                elif isinstance(v, float):
                    flags[(k + 1, c)] = (f'the picture says {show(v, cols[c])}, but ' + ' + '.join(_label(body[j]) for j in parts) +
                                         f' = {show(s, cols[c])}: a number may be misread, or the total is wrong')
    for k, r in enumerate(roles):                        # words in the total row stay words
        for c in range(len(body[k])):
            if values[k][c] is None and body[k][c]['t']:
                values[k][c] = body[k][c]['t']
    return tot


def eval_op(x, y, op):
    return x * y if op == '*' else x - y if op == '-' else x + y


def _num_of(v, values, k):
    """The number a cell holds, also when it became a row formula (=B2*C2)."""
    if isinstance(v, float):
        return v
    m = re.fullmatch(r'=([A-Z]+)(\d+)([*+-])([A-Z]+)(\d+)', str(v))
    if not m:
        return _calc(v, values)
    ci = lambda s: sum((ord(ch) - 64) * 26 ** i for i, ch in enumerate(reversed(s))) - 1
    a, b = values[k][ci(m.group(1))], values[k][ci(m.group(4))]
    return eval_op(a, b, m.group(3)) if isinstance(a, float) and isinstance(b, float) else None


def _calc(v, values):
    """Work out the ledger formulas (=SUM(B2:B4), =B9+B10, =ROUND(B9*18%;2)) from the values table (row 2 = values[0])."""
    if not (isinstance(v, str) and v.startswith('=')):
        return v if isinstance(v, float) else None
    ci = lambda s: sum((ord(ch) - 64) * 26 ** i for i, ch in enumerate(reversed(s))) - 1
    def cell(L, r):
        k, c = int(r) - 2, ci(L)
        return _num_of(values[k][c], values, k) or 0
    e = v[1:]
    e = re.sub(r'SUM\(([A-Z]+)(\d+):([A-Z]+)(\d+)\)',
               lambda m: str(sum(cell(m.group(1), r) for r in range(int(m.group(2)), int(m.group(4)) + 1))), e)
    e = re.sub(r'([A-Z]+)(\d+)', lambda m: str(cell(m.group(1), m.group(2))), e.replace('ROUND(', 'round(').replace(';', ','))
    e = re.sub(r'(\d+(?:\.\d+)?)%', r'(\1/100)', e)
    if not re.fullmatch(r'[\d.+*/(), round-]+', e):
        return None
    try:
        return float(eval(e, {'__builtins__': {}}, {'round': round}))
    except Exception:
        return None


def preview(t, max_rows=10):
    """Rows as the sheet will show them (formulas worked out), for the panel."""
    out = [list(t['rows'][0])]
    vals = [list(r) for r in t['rows'][1:]]
    for k, row in enumerate(vals):
        shown = []
        for c, v in enumerate(row):
            if isinstance(v, str) and v.startswith('=SUM('):
                m = re.match(r'=SUM\(([A-Z]+)(\d+):[A-Z]+(\d+)\)', v)
                nums = [_num_of(vals[j][c], vals, j) for j in range(int(m.group(2)) - 2, int(m.group(3)) - 1)]
                v = sum(n for n in nums if n is not None)
            elif isinstance(v, str) and v.startswith('='):
                v = _num_of(v, vals, k)
            shown.append(show(v, t['formats'][c]) if isinstance(v, float) else str(v))
        out.append(shown)
    return out[:max_rows + 1]


if __name__ == '__main__':
    import sys
    t = build(ocr(sys.argv[1]))
    print(json.dumps({k: v for k, v in t.items() if k != 'rows'}, ensure_ascii=False, indent=1))
    for r in t['rows']:
        print(r)
    for r in preview(t):
        print(' | '.join(r))

"""Lumi for LibreOffice: the chat panel's brain (Writer, Calc, Impress). Runs inside ghost_daemon.py.

The panel sends {"cmd": "office", "op": ..., "id": ...}; every answer is {"ev": "office", "id", "kind", ...}.

  chat      Calc: GPT-OSS plans the job as tool calls. Reading runs at once; every change is only *staged* and comes
            back as a proposal (kind "proposal") that the panel previews. Nothing touches the sheet before Insert.
            Writer/Impress: the model writes the content (kind "draft") for step 1 of the four steps, or stages
            small edits like Calc.
  apply     Run a staged proposal for real (the user pressed Insert). Ctrl+Z undoes each step in LibreOffice.
  plan      Step 2: suggest pictures for the approved content (kind "plan"): slot, prompt, shape.
  images    Step 3: pause GPT-OSS, make each approved picture with FLUX (kind "image" per picture), start GPT-OSS again.
            Pictures go to ~/Pictures/Lumi/<project>/ and never replace a file.
  assemble  Step 4: build the document/slides in the open LibreOffice file, theme, optional export (kind "assembled").
"""
import json, os, re, subprocess, sys, threading, time, urllib.error, urllib.request

D = None                        # ghost_daemon, set by init()
HERE = os.path.dirname(os.path.abspath(__file__))
FLUX = os.path.join(HERE, 'mcp', 'flux_edit.py')
VENV_PY = os.path.join(HERE, '.venv/bin/python')
PICS = os.path.join(os.environ.get('GHOST_FILES_HOME') or os.path.expanduser('~'), 'Pictures', 'Lumi')
_flux = {'p': None}
_cancel = threading.Event()

READ_TOOLS = {'calc_read', 'calc_values', 'calc_profile', 'calc_stats', 'calc_help', 'writer_read', 'impress_read', 'office_list'}
CHECK = {'calc_format', 'calc_color_rules', 'calc_write', 'calc_chart'}     # checked when staged (colours, fonts, formulas)
DRY_RUN = {'calc_report', 'calc_clean', 'calc_add_column', 'calc_sort', 'calc_filter_copy', 'calc_highlight_rows'}   # previewed with real numbers
STAGE_TOOLS = {
    'calc': ['calc_report', 'calc_clean', 'calc_add_column', 'calc_sort', 'calc_filter_copy', 'calc_highlight_rows',
             'calc_write', 'calc_chart', 'calc_format', 'calc_color_rules', 'calc_dropdown', 'calc_add_sheet'],
    'writer': ['writer_add', 'writer_set_paragraph', 'writer_replace', 'writer_style'],
    'impress': ['impress_add_slide'],
}
READ_FOR = {'calc': ['calc_profile', 'calc_stats', 'calc_read', 'calc_help'], 'writer': ['writer_read'], 'impress': ['impress_read']}


def init(daemon):
    global D
    D = daemon


def out(rid, kind, **kw):
    D.emit(ev='office', id=rid, kind=kind, **kw)


def _office():
    for _ in range(80):                       # the MCP servers start in the background after the model loads
        m = D.mcp.get('office')
        if m:
            return m
        time.sleep(0.25)
    raise RuntimeError('The LibreOffice connection did not start.')


def call(name, args, timeout=120):
    return _office()['client'].call(name, args, timeout=timeout)


def schema(name):
    for t in _office()['tools']:
        if t['name'] == name:
            return {'type': 'function', 'function': {'name': name, 'description': t.get('description', ''),
                                                     'parameters': t.get('inputSchema') or {'type': 'object', 'properties': {}}}}
    return None


# answer mode chosen in the panel: how long the model may think before it answers
MODES = {'quick': ('low', 1.0), 'good': ('medium', 1.6), 'accurate': ('high', 5.0)}
MODE = 'good'


def _think_kwargs(effort):
    """Quick / Good / Accurate for the running model: GPT-OSS takes a thinking length, Qwen3-style models turn thinking
    on or off, others only get more or less room for the answer."""
    try:
        import models as MD
        m = D.current_model() if hasattr(D, 'current_model') else None
        kind = MD.efforts(m) if m else 'effort'
    except Exception:
        kind = 'effort'
    if kind == 'effort':
        return {'reasoning_effort': effort}
    if kind == 'thinking':
        return {'enable_thinking': effort != 'low'}
    return {}


def _ensure_write(rid):
    """The model chosen for writing in LibreOffice is the one running (switches once if not). True when it is."""
    if not hasattr(D, 'ensure_job'):
        return True
    m = D.job_model('write')
    if m and m['id'] != D.CURRENT:
        out(rid, 'status', text=f'Loading {m["name"]} for writing (about a minute)…')
    why = D.ensure_job('write')
    if why:
        out(rid, 'error', text=why)
        out(rid, 'done', text='')
        return False
    return True


def roles():
    """Which model does which job, for the panel's labels."""
    try:
        import models as MD
        res = {}
        for job in MD.JOBS:
            m = MD.chosen(job)
            res[job] = {'name': m['name'] if m else '', 'kind': m['kind'] if m else '', 'effort': MD.efforts(m) if m else ''}
        return res
    except Exception:
        return {}


def llm(messages, tools=None, max_tokens=1500, temperature=0.4):
    effort, room = MODES.get(MODE, MODES['good'])
    body = {'messages': messages, 'temperature': temperature, 'max_tokens': int(max_tokens * room),
            'chat_template_kwargs': _think_kwargs(effort)}
    if tools:
        body['tools'] = tools
    req = urllib.request.Request(D.URL + '/v1/chat/completions', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    for attempt in (1, 2):                   # a server hiccup (500/503 while it settles) gets one more try
        try:
            with urllib.request.urlopen(req, timeout=400 if MODE != 'accurate' else 900) as r:
                m = json.loads(r.read())['choices'][0]['message']
            break
        except urllib.error.HTTPError as e:
            if attempt == 2 or e.code not in (500, 502, 503):
                raise
            time.sleep(3)
    # long thinking can use up all the room before the answer: then answer again with medium thinking
    if effort == 'high' and not (m.get('content') or '').strip() and not m.get('tool_calls'):
        body.update(max_tokens=int(max_tokens * MODES['good'][1]), chat_template_kwargs=_think_kwargs('medium'))
        req = urllib.request.Request(D.URL + '/v1/chat/completions', json.dumps(body).encode(), {'Content-Type': 'application/json'})
        with urllib.request.urlopen(req, timeout=400) as r:
            m = json.loads(r.read())['choices'][0]['message']
    return m


def _json(text, kind):
    text = re.sub(r'<think>.*?</think>', '', text or '', flags=re.S)
    m = re.search(r'\{.*\}' if kind == 'obj' else r'\[.*\]', text, re.S)
    if not m:
        return None
    try:
        return json.loads(m.group(0))
    except ValueError:
        return None


# ---------------------------------------------------------------- labels + chart previews
def _cell(ref):
    m = re.fullmatch(r'\$?([A-Za-z]{1,3})\$?(\d+)', ref.strip())
    if not m:
        return None
    c = 0
    for ch in m.group(1).upper():
        c = c * 26 + ord(ch) - 64
    return c - 1, int(m.group(2)) - 1


def _rng(r):
    parts = str(r).replace('$', '').split(':')
    a = _cell(parts[0])
    b = _cell(parts[-1])
    return (a, b) if a and b else None


def label(tool, a):
    try:
        if tool == 'calc_write':
            rows = a.get('rows') or []
            return f'Write {len(rows)} row{"s" * (len(rows) != 1)} from {str(a.get("start", "A1")).upper()}'
        if tool == 'calc_chart':
            return f'{(a.get("type") or "column").title()} chart' + (f' “{a["title"]}”' if a.get('title') else '') + f' from {a.get("range", "").upper()}'
        if tool == 'calc_format':
            bits = [k for k in ('font', 'size', 'background', 'color', 'align', 'border', 'number_format') if a.get(k)] + \
                   [k for k in ('bold', 'italic', 'wrap') if a.get(k)] + (['fit columns'] if a.get('fit') else [])
            return f'Format {a.get("range", "").upper()}: ' + ', '.join(f'{k} {a[k]}' if k in a and isinstance(a[k], (str, int, float)) and not isinstance(a[k], bool) else k for k in bits)
        if tool == 'calc_color_rules':
            sym = {'equal': '', 'not_equal': '≠ ', 'greater': '> ', 'less': '< ', 'greater_equal': '≥ ', 'less_equal': '≤ '}
            return f'Colour coding on {a.get("range", "").upper()}: ' + ', '.join(
                f'{sym.get(r.get("op") or "equal", "")}{r.get("value")} → {r.get("color")}' for r in a.get('rules') or [])
        if tool == 'calc_report':
            tb = a.get('tables') or []
            return (f'New sheet “{a.get("name") or "Report"}”: ' + ', '.join(
                [f'{len(a.get("kpis") or [])} headline numbers'] * bool(a.get('kpis')) +
                [f'table by {x.get("group_by")}' + (f' + {x.get("chart") or "column"} chart' if (x.get('chart') or 'column') != 'none' else '')
                 for x in tb if isinstance(x, dict)]) + ' (live formulas)')
        if tool == 'calc_clean':
            return 'Clean into a new sheet: ' + ', '.join(a.get('actions') or [])
        if tool == 'calc_add_column':
            return f'New column “{a.get("header")}” = {a.get("formula")} (every row)'
        if tool == 'calc_sort':
            return f'Sort by {a.get("by")} ({"high → low" if str(a.get("order", "")).startswith("desc") else "low → high"})' + (
                f', then {a["then_by"]}' if a.get('then_by') else '')
        if tool == 'calc_highlight_rows':
            return f'Highlight rows in {a.get("color") or "yellow"} where ' + _conds_text(a.get('where'))
        if tool == 'calc_filter_copy':
            return f'Copy matching rows to a new sheet “{a.get("name") or "Filtered"}”'
        if tool == 'calc_dropdown':
            return f'Dropdown on {a.get("range", "").upper()}: ' + ' / '.join(map(str, a.get('options') or []))
        if tool == 'calc_add_sheet':
            return f'New sheet “{a.get("name")}”'
        if tool == 'writer_add':
            return f'Add text ({a.get("where") or "end"})' + (f' as {a["style"]}' if a.get('style') else '')
        if tool == 'writer_set_paragraph':
            return f'Change paragraph {a.get("n")}'
        if tool == 'writer_replace':
            return f'Replace “{a.get("find")}” with “{a.get("replace")}”'
        if tool == 'writer_style':
            return f'Style paragraphs {a.get("first")}–{a.get("last") or a.get("first")}'
        if tool == 'impress_add_slide':
            return f'Slide “{a.get("title")}”'
    except Exception:
        pass
    return tool


def _conds_text(where):
    sym = {'equal': '=', 'not_equal': '≠', 'greater': '>', 'less': '<', 'greater_equal': '≥', 'less_equal': '≤', 'contains': 'contains'}
    out = []
    for w in where or []:
        if isinstance(w, dict):
            out.append(f'{w.get("column")} {sym.get(w.get("op") or "equal", w.get("op"))} {w.get("value")}')
        else:
            out.append(str(w))
    return ' and '.join(out) or 'all rows'


def how(op):
    """The execution, Copilot style: the formula, rule or operation this step really runs."""
    a, t, pv = op.get('args') or {}, op['tool'], op.get('preview') or {}
    try:
        if t == 'calc_add_column':
            return f'Formula {pv.get("summary", "").split(" = ", 1)[-1] or a.get("formula")}'
        if t == 'calc_report':
            bits = []
            for x in a.get('tables') or []:
                if isinstance(x, dict):
                    bits.append(f'group by {x.get("group_by")}: ' + ', '.join(map(str, x.get('measures') or ['count']))
                                + (f', sorted by {x["sort"]}' if x.get('sort') else '') + (' + rank' if x.get('rank') else ''))
            ex = pv.get('formula_example', '')
            return 'Aggregation — ' + '; '.join(bits) + (f'. Formulas like {ex.replace(";", ",")}' if ex else '')
        if t == 'calc_highlight_rows':
            return 'Conditional formatting (whole rows) — ' + pv.get('summary', '').split('rule = ', 1)[-1]
        if t == 'calc_color_rules':
            return f'Conditional formatting on {a.get("range")}'
        if t == 'calc_filter_copy':
            return f'Filter — {_conds_text(a.get("where"))}' + (f', sorted by {a["sort_by"]}' if a.get('sort_by') else '')
        if t == 'calc_sort':
            return f'Sort — {a.get("by")} ' + ('high → low' if str(a.get('order', '')).startswith('desc') else 'low → high')
        if t == 'calc_clean':
            return 'Clean — ' + ', '.join(a.get('actions') or []) + ' (copy to a new sheet)'
        if t == 'calc_chart':
            return f'{(a.get("type") or "column").title()} chart of {a.get("range")}'
        if t == 'calc_write':
            fs = [v for r in a.get('rows') or [] for v in (r if isinstance(r, list) else [r]) if isinstance(v, str) and v.startswith('=')]
            return f'Table from {a.get("start", "A1")}' + (f' with formulas like {fs[0]}' if fs else '')
        if t == 'calc_dropdown':
            return f'Data validation list on {a.get("range")}'
        if t == 'calc_format':
            return f'Formatting of {a.get("range")}' + (f' · {op["how_note"]}' if op.get('how_note') else '')
    except Exception:
        pass
    return ''


def _colname(c):
    s = ''
    c += 1
    while c:
        c, r = divmod(c - 1, 26)
        s = chr(65 + r) + s
    return s


def _staged_cells(staged):
    cells = {}
    for op in staged:
        if op['tool'] != 'calc_write':
            continue
        st = _cell(str(op['args'].get('start', 'A1')))
        if not st:
            continue
        for dy, row in enumerate(op['args'].get('rows') or []):
            for dx, v in enumerate(row if isinstance(row, list) else [row]):
                cells[(st[0] + dx, st[1] + dy)] = v
    return cells


def _formula(f, staged, depth=0):
    """The value of a staged formula like =B2*C2, =SUM(D2:D7) or =(B2-C2)/2, for the preview; None when unsure."""
    if depth > 6:
        return None
    cells = _staged_cells(staged)

    def val(ref):
        v = cells.get(_cell(ref))
        if isinstance(v, str) and v.startswith('='):
            v = _formula(v, staged, depth + 1)
        elif isinstance(v, str) and re.fullmatch(r'-?\d+(?:\.\d+)?', v.strip()):
            v = float(v)
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            raise ValueError(ref)
        return float(v)

    def agg(m):
        (c0, r0), (c1, r1) = _rng(m.group(2))
        vs = []
        for x in range(c0, c1 + 1):
            for y in range(r0, r1 + 1):
                try:
                    vs.append(val(f'{_colname(x)}{y + 1}'))
                except ValueError:
                    pass
        if not vs:
            raise ValueError(m.group(0))
        return repr({'SUM': sum(vs), 'AVERAGE': sum(vs) / len(vs), 'MIN': min(vs), 'MAX': max(vs)}[m.group(1).upper()])
    try:
        e = re.sub(r'(?i)\b(SUM|AVERAGE|MIN|MAX)\(\s*(\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+)\s*\)', agg, f[1:])
        e = re.sub(r'\$?\b([A-Za-z]{1,3})\$?(\d+)\b', lambda m: repr(val(m.group(1) + m.group(2))), e)
        import ast
        tree = ast.parse(e, mode='eval')
        ok = (ast.Expression, ast.BinOp, ast.UnaryOp, ast.Constant, ast.Add, ast.Sub, ast.Mult, ast.Div, ast.USub, ast.UAdd)
        if not all(isinstance(n, ok) for n in ast.walk(tree)):
            return None
        v = eval(compile(tree, '<formula>', 'eval'), {'__builtins__': {}})
        return round(v, 6) if isinstance(v, (int, float)) else None
    except Exception:
        return None


def _narrow_chart(a, staged, ask):
    """'a bar chart of revenue' charts the label column + Revenue, not every column of the table."""
    rr = _rng(a.get('range', ''))
    if not rr or ',' in str(a.get('range', '')):
        return a
    m = re.search(r'(?i)\b(chart|graph|plot)\b(.*)', ask or '')
    if not m:
        return a
    tail = m.group(2).lower()
    (c0, r0), (c1, r1) = rr
    if c1 - c0 < 2:
        return a
    cells = _staged_cells(staged)
    heads = {x: str(cells.get((x, r0), '')).strip() for x in range(c0, c1 + 1)}
    want = [x for x in range(c0 + 1, c1 + 1) if heads[x] and re.search(r'\b' + re.escape(heads[x].lower()) + r'\b', tail)]
    if not want or len(want) == c1 - c0:
        return a
    parts = [f'{_colname(c0)}{r0 + 1}:{_colname(c0)}{r1 + 1}'] + [f'{_colname(x)}{r0 + 1}:{_colname(x)}{r1 + 1}' for x in want]
    return {**a, 'range': ','.join(parts)}


def chart_data(staged, a, doc):
    """The numbers a staged chart will show: the sheet as it is, with the staged writes laid over it.
    Several ranges ("A1:A7,F1:F7") are put side by side, as LibreOffice does."""
    parts = [p.strip() for p in str(a.get('range', '')).split(',') if p.strip()]
    if len(parts) > 1:
        grids = [chart_data(staged, {**a, 'range': p}, doc) for p in parts]
        if any(g is None for g in grids):
            return None
        n = min(len(g) for g in grids)
        return [sum((g[y] for g in grids), []) for y in range(n)]
    rr = _rng(a.get('range', ''))
    if not rr:
        return None
    (c0, r0), (c1, r1) = rr
    grid = [[None] * (c1 - c0 + 1) for _ in range(r1 - r0 + 1)]
    try:
        live = json.loads(call('calc_values', {'range': a['range'], 'sheet': a.get('sheet', ''), 'doc': doc}))['rows']
        for y, row in enumerate(live):
            for x, v in enumerate(row):
                grid[y][x] = v if v != '' else None
    except Exception:
        pass
    for op in staged:
        if op['tool'] != 'calc_write':
            continue
        st = _cell(str(op['args'].get('start', 'A1')))
        if not st:
            continue
        for dy, row in enumerate(op['args'].get('rows') or []):
            for dx, v in enumerate(row if isinstance(row, list) else [row]):
                x, y = st[0] + dx - c0, st[1] + dy - r0
                if 0 <= y < len(grid) and 0 <= x < len(grid[0]):
                    if isinstance(v, str) and v.startswith('='):
                        v = _formula(v, staged)   # simple arithmetic and SUM/AVERAGE are worked out; others wait for the sheet
                    elif isinstance(v, str) and re.fullmatch(r'-?\d+(?:\.\d+)?', v.strip()):
                        v = float(v)
                    grid[y][x] = v
    return grid


# ---------------------------------------------------------------- chat
SYS = {
    'calc': ('You are Lumi, the assistant inside LibreOffice Calc. '
             'DATA ALREADY IN THE SHEET (any size): first call calc_profile — it covers EVERY row and gives each column\'s '
             'letter, exact range (e.g. R2:R9552), type and the data problems. Never use calc_read to judge a big table: it '
             'shows only the top rows. Then: '
             'ANALYSE / questions: calc_stats gives exact numbers (counts, averages, sums, shares, per group, with filters). '
             'To analyse a table, call calc_stats for two or three revealing breakdowns (e.g. the main number column per '
             'category), then answer with 4 to 6 short findings, each with its numbers, plus the data problems from the '
             'profile (e.g. mixed currencies). Answer a question in a few plain sentences quoting the numbers. '
             'CLEAN: calc_clean writes a clean copy to a new sheet; for a plain "clean" use trim, numbers and duplicates, '
             'and blanks only when the user says what to fill them with. '
             'TRANSFORM: calc_add_column (a formula for the first data row, filled down every row), calc_sort, '
             'calc_filter_copy (matching rows to a new sheet). '
             'REPORT / summary / dashboard / pivot: calc_report makes a new sheet whose every number is a live formula '
             '(COUNTIFS, AVERAGEIFS…) with a chart per table — use it instead of writing numbers yourself, and never '
             'average or sum money across different currencies (filter with where, or group by the currency). '
             'Colour coding by value is calc_color_rules only (each rule has value, op and color), never calc_format; '
             'to highlight whole rows or transactions that meet a condition use calc_highlight_rows. '
             'When the user asks to rank, compare, summarise or total groups (by region, product, employee…), build it '
             'in the sheet with calc_report ("rank": true when they say rank) AND state the answer; only a plain '
             'question ("which…?", "how many…?") is answered without changing the sheet. '
             'Every condition the user states (a region, a city, a threshold…) must be a filter condition. '
             'Rankings: calc_report with "rank": true. A new column from other columns: calc_add_column with '
             '[Heading] names, e.g. "=[Sales]-[Expenses]". '
             'Colour rules, dropdowns and formats on existing columns use the exact ranges from calc_profile '
             '(down to the last data row) and that sheet name. '
             'NEW TABLES: calc_write (headings in the first row, real numbers as numbers, formulas like =SUM(B2:B9) for '
             'anything computed; fill every column of every row with realistic sample values), then calc_chart (the '
             'table\'s range with its heading row; one number column against the labels: "A1:A7,F1:F7"), calc_dropdown, '
             'calc_color_rules, calc_format (header row bold, dark background, white text; number formats; fit=true). '
             'A general report: headline numbers (count and the averages of the key number columns) and 2 or 3 '
             'tables grouped by the main category columns (e.g. top 10 of a place column, a price or rating band), '
             'each with count and one or two averages; never group a column by itself. '
             'This is LibreOffice, not Excel: formulas use ";" between arguments and $Sheet.A1 / $\'Sheet name\'.A1 for '
             'other sheets; FILTER/SORT/UNIQUE do not spill (wrap them in SUM/COUNTA or use the tools); there is no '
             'LAMBDA or GROUPBY. Follow the LIBREOFFICE REFERENCE below and call calc_help when unsure of a function, '
             'font or format. calc_format takes CSS colour names or #RRGGBB, an installed font, size, align, border. '
             'Plan the WHOLE job in one go and stage each change once. Changes are previewed and only happen when the '
             'user presses Insert, so do not ask for permission and do not read back what you wrote. Never invent the '
             'user\'s numbers: every number you state comes from a tool result. After tool calls that change the sheet, '
             'reply with ONE sentence saying what you understood: the columns you used and the operation you chose '
             '(e.g. "Profit = Sales − Expenses for each employee, as a new column D."). For a question, answer it.'),
    'writer': ('You are Lumi, the assistant inside LibreOffice Writer. When the user asks you to write, draft or create '
               'content (a report, essay, letter, article, proposal…), call draft_document ONCE with the complete text: '
               'a title and sections, each with a heading and two or three full paragraphs of real, specific text '
               '(no placeholders, no markdown). An article, report or essay has 4 to 7 sections: an introduction, one '
               'section for each point the user lists, and a conclusion. When the user asks for a table, give that section a table (rows, first row = '
               'headings). When they ask for a chart, give the section a chart (labels + one or more series of numbers). '
               'Never invent statistics or cite studies, surveys or sources: a number you made up must be marked as '
               'illustrative (the chart title or note says "Illustrative"). Never write template placeholders such as '
               '[Your Name] or [Date]: leave a detail out when you do not know it. Pictures are planned later, do not describe '
               'them in the text. The user reviews it before anything is inserted. For small changes to the '
               'open document (fix a word, change a paragraph, restyle), read it with writer_read first and use the edit '
               'tools; they are previewed before they happen. Questions about the document: read it and answer briefly. '
               'After a tool call reply with one short sentence.'),
    'impress': ('You are Lumi, the assistant inside LibreOffice Impress. When the user asks for a presentation or slides, '
                'call draft_slides ONCE with the complete deck: a title and 4 to 10 slides, each with a short title, '
                '2 to 5 concise bullet points of real content and one or two sentences of speaker notes (no markdown). '
                'Never write template placeholders such as [Your Name], [Company] or [Image: logo]: leave a detail out '
                'when you do not know it; pictures are planned later. '
                'The user reviews it before anything is inserted. Questions about the open presentation: read it '
                '(impress_read) and answer briefly. After a tool call reply with one short sentence.'),
}
DRAFT = {
    'writer': {'type': 'function', 'function': {'name': 'draft_document', 'description':
              'Write new content for the document. It is shown to the user to review and edit before it is inserted.',
              'parameters': {'type': 'object', 'properties': {
                  'title': {'type': 'string'},
                  'sections': {'type': 'array', 'items': {'type': 'object', 'properties': {
                      'heading': {'type': 'string'}, 'text': {'type': 'string', 'description': 'paragraphs separated by blank lines'},
                      'table': {'type': 'array', 'description': 'optional table: rows, the first row = headings',
                                'items': {'type': 'array', 'items': {'type': 'string'}}},
                      'chart': {'type': 'object', 'description': 'optional chart',
                                'properties': {'type': {'type': 'string', 'enum': ['bar', 'column', 'line', 'pie']},
                                               'title': {'type': 'string'}, 'labels': {'type': 'array', 'items': {'type': 'string'}},
                                               'series': {'type': 'array', 'items': {'type': 'object', 'properties': {
                                                   'name': {'type': 'string'}, 'values': {'type': 'array', 'items': {'type': 'number'}}}}},
                                               'illustrative': {'type': 'boolean', 'description': 'true when the numbers are not real data'}}}},
                      'required': ['heading', 'text']}}},
                  'required': ['title', 'sections']}}},
    'impress': {'type': 'function', 'function': {'name': 'draft_slides', 'description':
                'Write a presentation. It is shown to the user to review and edit before the slides are made.',
                'parameters': {'type': 'object', 'properties': {
                    'title': {'type': 'string'},
                    'slides': {'type': 'array', 'items': {'type': 'object', 'properties': {
                        'title': {'type': 'string'}, 'bullets': {'type': 'array', 'items': {'type': 'string'}},
                        'notes': {'type': 'string'}}, 'required': ['title', 'bullets']}}},
                    'required': ['title', 'slides']}}},
}


def _table(t):
    """rows as lists, a list of dicts, or "a | b" text lines -> [[str]] (first row = headings) or None."""
    if isinstance(t, dict):
        t = t.get('rows') or t.get('data')
    if isinstance(t, str):
        t = [[c.strip() for c in l.strip().strip('|').split('|')] for l in t.split('\n')
             if '|' in l and not re.fullmatch(r'[\s|:\-]+', l)]
    if isinstance(t, list) and t and all(isinstance(r, dict) for r in t):
        head = list(t[0].keys())
        t = [head] + [[r.get(h, '') for h in head] for r in t]
    if isinstance(t, list) and len(t) >= 2 and all(isinstance(r, list) for r in t):
        return [[str(v) for v in r] for r in t]
    return None


def _tidy(draft):
    """A section with a table: drop text lines that only repeat its cells (the model often lists them too)."""
    for x in draft.get('sections') or []:
        if not x.get('table'):
            continue
        blocks = re.split(r'\n\s*\n', x['text'])
        def listy(b):        # 2+ short lines that are not sentences: the table again, as text
            ls = [l.strip() for l in b.split('\n') if l.strip()]
            return len(ls) >= 2 and all(len(l) < 70 and not l.endswith(('.', '!', '?', ':')) for l in ls)
        x['text'] = '\n\n'.join(b.strip() for b in blocks if b.strip() and not listy(b))
    return draft


def _extras(ask, draft, want_table, want_chart):
    """The table and chart in a small JSON job of their own: the model skips them inside a long draft."""
    heads = '\n'.join(f'{i}: {x["heading"]}' for i, x in enumerate(draft['sections']))
    want = []
    if want_table:
        want.append('"table": {"section": <number of the section it belongs to>, "rows": [["heading 1", "heading 2", ...], [...], ...]} '
                    '(4 to 8 rows, short cells)')
    if want_chart:
        want.append('"chart": {"section": <number>, "type": "column"|"bar"|"line"|"pie", "title": "...", "labels": [...], '
                    '"series": [{"name": "...", "values": [numbers]}], "illustrative": true} (3 to 6 labels, 1 or 2 series)')
    m = llm([{'role': 'system', 'content': 'You add a table and/or a chart to an article. Reply with one JSON object only, '
              'no notes. Do not claim numbers come from studies: made-up numbers are illustrative and the chart title says so.'},
             {'role': 'user', 'content': f'The user asked: {ask[:1500]}\n\nArticle "{draft["title"]}", sections:\n{heads}\n\n'
              f'Reply with {{{", ".join(want)}}}'}], max_tokens=1800, temperature=0.3)
    j = _json(m.get('content') or '', 'obj') or {}
    secs, n = draft['sections'], len(draft['sections'])

    def where(x, words):
        i = x.get('section') if isinstance(x, dict) else None
        if isinstance(i, int) and 0 <= i < n:
            return i
        for k, sx in enumerate(secs):
            if re.search(words, sx['heading'], re.I):
                return k
        return min(1, n - 1)
    if want_table and (t := _table(j.get('table'))):
        secs[where(j['table'], r'\bvs\.?\b|versus|compar|table')]['table'] = t
    c = j.get('chart')
    if want_chart and isinstance(c, dict):
        fake = _clean_draft('writer', {'sections': [{'heading': 'x', 'text': 'x', 'chart': c}]})
        if fake and fake['sections'][0].get('chart'):
            secs[where(c, r'chart|outcome|result|data|numbers')]['chart'] = fake['sections'][0]['chart']
    return draft


def _clean_draft(app, a):
    if app == 'writer':
        secs = []
        for s in a.get('sections') or []:
            if not isinstance(s, dict) or not (s.get('heading') or s.get('text')):
                continue
            sec = {'heading': str(s.get('heading', '')).strip(), 'text': str(s.get('text', '')).strip()}
            t = _table(s.get('table'))
            if not t and '|' in sec['text']:          # a Markdown table written into the text: lift it out
                lines = sec['text'].split('\n')
                rows = [l for l in lines if l.strip().startswith('|')]
                t = _table('\n'.join(rows))
                if t:
                    sec['text'] = '\n'.join(l for l in lines if not l.strip().startswith('|')).strip()
            if t:
                sec['table'] = t
            c = s.get('chart')
            if isinstance(c, dict) and c.get('labels') and c.get('series'):
                series = [{'name': str(x.get('name', '')), 'values': [float(v) for v in x.get('values') or [] if isinstance(v, (int, float))]}
                          for x in c['series'] if isinstance(x, dict)]
                series = [x for x in series if x['values']]
                if series:
                    sec['chart'] = {'type': c.get('type') if c.get('type') in ('bar', 'column', 'line', 'pie') else 'column',
                                    'title': str(c.get('title', '')), 'labels': [str(l) for l in c['labels']],
                                    'series': series, 'illustrative': c.get('illustrative', True) is not False}
            secs.append(sec)
        return {'title': str(a.get('title') or 'Untitled').strip(), 'sections': secs} if secs else None
    slides = []
    for s in a.get('slides') or []:
        if not isinstance(s, dict):
            continue
        b = s.get('bullets') or []
        if isinstance(b, str):
            b = [x for x in b.split('\n')]
        b = [re.sub(r'^\s*[-•*]\s*', '', str(x)).strip() for x in b if str(x).strip()]
        slides.append({'title': str(s.get('title', '')).strip(), 'bullets': b, 'notes': str(s.get('notes', '') or '').strip()})
    return {'title': str(a.get('title') or 'Presentation').strip(), 'slides': slides} if slides else None


def _holes(rows):
    """True when a table's data rows are mostly blank (the model wrote only the first column)."""
    if not isinstance(rows, list) or len(rows) < 2 or not isinstance(rows[0], list):
        return False
    width = len(rows[0])
    cells = [(r[i] if isinstance(r, list) and i < len(r) else None) for r in rows[1:] for i in range(width)]
    empty = sum(1 for v in cells if v is None or (isinstance(v, str) and not v.strip()))
    return width > 1 and empty / max(1, len(cells)) > 0.25


SHRINK = re.compile(r'\b(remove|delete|drop|cut|fewer|less|shorten|shorter|merge|combine|only|just)\b', re.I)


EDIT = re.compile(r'\b(expand|elaborate|develop|improve|rewrite|re-write|rephrase|reword|shorten|shorter|longer|grammar|'
                  r'spelling|tone|formal|friendly|casual|simplify|simpler|polish|proofread|fix|translate|summari[sz]e)\b', re.I)


def _doc_selection(doc):
    try:
        return json.loads(call('writer_selection', {'doc': doc}, timeout=20)).get('text', '')
    except Exception:
        return ''


def _paras_of(t):
    return len([p for p in re.split(r'\n\s*\n', t or '') if p.strip()])


def _missing(app, ask, new, old):
    """What the user asked for that the draft leaves out (so the model is sent back once or twice)."""
    if app != 'writer':
        n = len(new['slides'])
        return [] if old or n >= 3 or not re.search(r'\b(presentation|deck|slides)\b', ask, re.I) else \
            [f'a presentation needs 4 to 10 slides, you wrote {n}']
    secs, miss = new['sections'], []
    if not old and len(secs) < 3 and re.search(r'\b(article|report|essay|paper|blog|guide|document)\b', ask, re.I):
        miss.append(f'an article needs 4 to 7 sections (introduction, one per point the user listed, conclusion); you wrote {len(secs)}')
    m = re.search(r'(\d+)\s*(?:-|–|to)?\s*\d*\s*(?:para|paragraph|parah|paras)', ask, re.I)
    if m:
        want = int(m.group(1))
        short = [x['heading'] or f'section {i + 1}' for i, x in enumerate(secs) if _paras_of(x['text']) < want]
        if short:
            miss.append(f'each section needs at least {want} paragraphs separated by blank lines; too short: ' + ', '.join(short[:6]))
    return miss


def _carry(new, old):
    """A revision keeps the table and chart of a section unless the model rewrote them."""
    if not old or 'sections' not in new:
        return new
    by = {x['heading'].lower(): x for x in old.get('sections') or []}
    for i, x in enumerate(new['sections']):
        o = by.get(x['heading'].lower()) or (old['sections'][i] if i < len(old['sections']) else None)
        for k in ('table', 'chart'):
            if o and o.get(k) and not x.get(k):
                x[k] = o[k]
    return new


def chat(rid, app, doc, text, history, draft=None):
    asked = text
    if app == 'writer' and EDIT.search(text):          # "expand this" with text selected in the document: change *that*
        sel = _doc_selection(doc)
        if len(sel.strip()) >= 12:
            return rewrite(rid, 'instruct', sel, ask=text, ref={'doc': True})
    tools = [schema(n) for n in READ_FOR[app] + STAGE_TOOLS[app]]
    tools = [t for t in tools if t]
    if app in DRAFT:
        tools.append(DRAFT[app])
    msgs = [{'role': 'system', 'content': SYS[app] + f'\n\nThe open document is "{doc or "the one in front"}". Today is {time.strftime("%A %d %B %Y")}.'
             + _reference(app, text)}]
    for h in (history or [])[-8:]:
        if h.get('role') in ('user', 'assistant') and h.get('content'):
            msgs.append({'role': h['role'], 'content': str(h['content'])[:3000]})
    old_n = 0
    if draft and app in DRAFT:
        parts = draft.get('sections') or draft.get('slides') or []
        old_n = len(parts)
        msgs.append({'role': 'user', 'content': 'This is the draft I am reviewing now:\n' + json.dumps(draft, ensure_ascii=False)[:9000]})
        msgs.append({'role': 'assistant', 'content': 'Understood. I will change that draft as you ask and give back the whole revised draft.'})
        text = (f'{text}\n\n(Change the draft above as asked and call {DRAFT[app]["function"]["name"]} with the WHOLE revised '
                f'draft: all {old_n} {"sections" if app == "writer" else "slides"}, unless I asked to remove some.)')
    msgs.append({'role': 'user', 'content': text})
    staged, said, refused = [], '', []
    profiled, nudged, answer = False, False, ''
    warned, sent_back = False, 0
    first_ask = ' '.join([str(h.get('content', '')) for h in (history or []) if h.get('role') == 'user'][:1])
    old_draft = draft
    out(rid, 'status', text='Thinking…')
    for _step in range(8):
        if _cancel.is_set():
            return out(rid, 'done', text='Stopped.')
        m = llm(msgs, tools, max_tokens=6000 if app != 'calc' else 2500)
        calls = m.get('tool_calls') or []
        said = (m.get('content') or '').strip()
        if not calls and app == 'calc' and not staged and not nudged and BUILD.search(asked):
            nudged, answer = True, said        # "rank all regions": answered in words only → build it in the sheet too
            msgs.append({'role': 'assistant', 'content': said})
            msgs.append({'role': 'user', 'content': 'Now build that in the sheet with calc_report (one table grouped as '
                                                    'asked, "rank": true if I said rank, a chart) so it stays live.'})
            out(rid, 'status', text='Building it in the sheet…')
            continue
        if not calls:
            break
        msgs.append({'role': 'assistant', 'content': m.get('content') or '', 'tool_calls': calls})
        for c in calls:
            name = c['function']['name']
            try:
                args = json.loads(c['function'].get('arguments') or '{}')
            except ValueError:
                args = None
            if args is None:
                res = 'The arguments were not valid JSON; call the tool again.'
            elif name in ('draft_document', 'draft_slides'):
                new = _clean_draft(app, args)
                new_n = len((new or {}).get('sections') or (new or {}).get('slides') or [])
                if not new:
                    res = 'The draft was empty; call it again with the full content.'
                elif old_n and new_n < old_n and not SHRINK.search(text.split('\n\n(')[0]) and not warned:
                    warned = True
                    res = (f'Not accepted: the draft has {old_n} parts but you returned {new_n}. Keep every part and apply '
                           'the change to each of them; call the tool again with the whole draft.')
                elif sent_back < 2 and (miss := _missing(app, asked if old_draft else f'{first_ask} {asked}', new, old_draft)):
                    sent_back += 1
                    print(f'office draft sent back: {miss}', file=sys.stderr, flush=True)
                    out(rid, 'status', text='Completing the draft…')
                    res = ('Not accepted yet. Fix this and call the tool again with the WHOLE draft: ' + '; '.join(miss) + '.')
                else:
                    draft = _carry(new, old_draft)
                    if app == 'writer':
                        full_ask = asked if old_draft else f'{first_ask} {asked}'
                        wt = bool(re.search(r'\btables?\b', full_ask, re.I)) and not any(x.get('table') for x in draft['sections'])
                        wc = bool(re.search(r'\b(chart|graph|plot)s?\b', full_ask, re.I)) and not any(x.get('chart') for x in draft['sections'])
                        if wt or wc:
                            out(rid, 'status', text='Adding the ' + ' and '.join(['table'] * wt + ['chart'] * wc) + '…')
                            try:
                                draft = _extras(full_ask, draft, wt, wc)
                            except Exception as e:
                                print(f'office extras failed: {e}', file=sys.stderr, flush=True)
                    draft = _tidy(draft)
                    print(f'office draft: {len(draft.get("sections") or draft.get("slides"))} parts', file=sys.stderr, flush=True)
                    out(rid, 'draft', app=app, draft=draft)
                    return out(rid, 'done', text='Here is the draft. Edit anything, then approve it to plan pictures.')
            elif name in READ_TOOLS:
                out(rid, 'status', text='Reading the document…')
                if doc and not args.get('doc') and name != 'office_list':
                    args['doc'] = doc
                try:
                    res = call(name, args)
                except Exception as e:
                    res = f'Error: {e}'
                profiled = profiled or name == 'calc_profile'
            elif name == 'calc_write' and _holes(args.get('rows')):
                res = ('Not staged: many cells of this table are empty. Write the whole table again with a value in every '
                       'column of every row (realistic sample values when the user gave no data of their own).')
            elif app == 'calc' and name in ('calc_color_rules', 'calc_dropdown', 'calc_format') and not profiled and \
                    not any(o['tool'] in ('calc_write', 'calc_report', 'calc_filter_copy', 'calc_clean') for o in staged):
                res = ('Not staged: first call calc_profile to get the exact sheet name and column ranges of the data, '
                       'then call this again with them.')
            elif name == 'calc_color_rules' and not _fill_colors(args, asked) and \
                    any(not isinstance(r, dict) or not r.get('color') for r in args.get('rules') or [None]):
                res = 'Not staged: every rule needs a value and a color, e.g. {"value": 4, "op": "greater_equal", "color": "green"}. Call it again.'
            elif name in STAGE_TOOLS[app]:
                if doc and not args.get('doc'):
                    args['doc'] = doc

                args.pop('dry_run', None)
                _sheet_prefix(args)
                op = {'tool': name, 'args': args, 'label': label(name, args)}
                res = 'Staged: it will be done when the user presses Insert. Continue with the next step or finish.'
                if name == 'calc_report' and re.search(r'\brank', asked, re.I) and isinstance(args.get('tables'), list) \
                        and args['tables'] and not any(isinstance(x, dict) and x.get('rank') for x in args['tables']):
                    if isinstance(args['tables'][0], dict):
                        args['tables'][0]['rank'] = True          # the user said "rank": the table gets a Rank column
                        op['label'] = label(name, args)
                if name in CHECK:                 # a wrong colour, font or formula is found now, not at Insert
                    ck = call(name, {**args, 'check': True}, timeout=60)
                    if ck.startswith('Error') or not ck.startswith('OK'):
                        res, op = (ck.replace('Error: ', '') + ' — not staged: fix it and call the tool again '
                                   '(calc_help looks up functions, fonts and colours).'), None
                    elif len(ck) > 2:
                        op['how_note'] = ck[3:].strip(' ()')
                if op and name in DRY_RUN:
                    out(rid, 'status', text=op['label'] + '…')
                    extra = {'ask': asked} if name in ('calc_filter_copy', 'calc_highlight_rows') else {}
                    pv = call(name, {**args, 'dry_run': True, **extra}, timeout=180)
                    miss = re.search(r'No column "([^"]+)"', pv) if pv.startswith('Error') else None
                    new_cols = {str(o['args'].get('header', '')).strip().lower() for o in staged if o['tool'] == 'calc_add_column'}
                    if miss and miss.group(1).strip().lower() in new_cols:
                        # it uses a column an earlier step makes: the numbers exist only after Insert (steps run in order)
                        op['preview'] = {'summary': f'Uses the new column “{miss.group(1)}” from the step above: '
                                                    'its numbers are worked out at Insert.'}
                        res = ('Staged (it uses the new column, so its numbers appear at Insert). Do not stage the '
                               'column again. Continue with the next step or finish.')
                    elif pv.startswith('Error'):
                        res, op = pv + ' — fix the arguments and call the tool again.', None
                    else:
                        op['preview'] = json.loads(pv)
                        res = 'Staged. Preview: ' + json.dumps(op['preview'], ensure_ascii=False)[:2500] + (
                            '\nContinue with the next step or finish. Report these numbers exactly as they are, never other ones.')
                if op:
                    def _same(o):       # the model often stages a step twice (by heading, then by letter): keep the last one
                        if o['tool'] != name:
                            return False
                        if o['args'] == args:
                            return True
                        if name in ('calc_format', 'calc_color_rules', 'calc_dropdown'):
                            return str(o['args'].get('range', '')).upper() == str(args.get('range', '')).upper()
                        if name == 'calc_add_column':       # one step per new column (Variance and Variance % are two)
                            return str(o['args'].get('header', '')).strip().lower() == str(args.get('header', '')).strip().lower()
                        if name in ('calc_filter_copy', 'calc_clean', 'calc_sort'):
                            return True
                        if name == 'calc_report':
                            return (o['args'].get('name') or 'Report') == (args.get('name') or 'Report')
                        return False
                    same = next((k for k, o in enumerate(staged) if _same(o)), None)
                    if same is not None:
                        staged[same] = op
                    else:
                        staged.append(op)
                    out(rid, 'status', text=op['label'] + '…')
            else:
                res = f'Unknown tool {name}.'
            print(f'office {name}({json.dumps(args)[:200] if args else ""}) -> {str(res)[:120]!r}', file=sys.stderr, flush=True)
            if name in STAGE_TOOLS.get(app, []) and str(res).startswith(('Not staged', 'Error')) and 'calc_profile first' not in str(res):
                refused.append(str(res))
            msgs.append({'role': 'tool', 'tool_call_id': c.get('id', ''), 'content': str(res)[:6000]})
    said = re.sub(r'<think>.*?</think>', '', said, flags=re.S).strip()
    if answer and staged:
        said = re.sub(r'<think>.*?</think>', '', answer, flags=re.S).strip()
    elif answer and not said:
        said = answer
    if not staged and refused:        # never claim a change that was not staged
        said = 'I could not prepare that change: ' + refused[-1].split(' — ')[0].replace('Not staged: ', '').replace('Error: ', '')
    if staged:
        # "new sheet Summary" + a report: the report goes into that sheet
        reps = [o for o in staged if o['tool'] == 'calc_report']
        adds = [o for o in staged if o['tool'] == 'calc_add_sheet']
        if reps and adds:
            for r, a in zip(reps, adds):
                if not r['args'].get('name'):
                    r['args']['name'] = a['args'].get('name')
                    r['label'] = label('calc_report', r['args'])
                    if r.get('preview'):
                        r['preview']['sheet'] = r['args']['name']
            staged = [o for o in staged if o['tool'] != 'calc_add_sheet' or o['args'].get('name') not in
                      {r['args'].get('name') for r in reps}]
        # "…in a new sheet called Budget": that sheet is made first and every step without a sheet goes into it
        news = [o['args'].get('name') for o in staged if o['tool'] == 'calc_add_sheet' and o['args'].get('name')]
        if app == 'calc' and len(news) == 1:
            for o in staged:
                if o['tool'] in ('calc_write', 'calc_chart', 'calc_format', 'calc_color_rules', 'calc_dropdown') and not o['args'].get('sheet'):
                    o['args']['sheet'] = news[0]
            staged.sort(key=lambda o: o['tool'] != 'calc_add_sheet')
        _fill_formats(staged, asked)
        for op in staged:
            op['how'] = how(op)
        for op in staged:
            if op['tool'] == 'calc_write':      # say so when a write would replace cells that hold something
                n = _filled(op['args'], doc)
                if n:
                    op['label'] += f' — replaces {n} filled cell{"s" * (n != 1)}'
                    op['warn'] = True
        for op in staged:
            if op['tool'] == 'calc_chart':
                op['args'] = _narrow_chart(op['args'], staged, text)
                op['label'] = label('calc_chart', op['args'])
                op['data'] = chart_data(staged, op['args'], doc)
                op['how'] = how(op)
        out(rid, 'proposal', ops=staged, text=(_plain(said) or 'Here is the preview.') + _winners(staged))
    out(rid, 'done', text=said if not staged else '')


COLOR_WORDS = r'\b(dark green|dark red|dark blue|green|red|yellow|blue|orange|grey|gray|purple|pink|teal)\b'


def _fill_colors(args, ask):
    """Rules without a colour: take the colours the user named, in order ("green for 4+, red below 3")."""
    rules = args.get('rules')
    if not isinstance(rules, list) or not rules or not all(isinstance(r, dict) for r in rules):
        return False
    if all(r.get('color') for r in rules):
        return True
    named = re.findall(COLOR_WORDS, ask or '', re.I)
    if len(named) != len(rules):
        return False
    for r, c in zip(rules, named):
        r.setdefault('color', c.lower())
        r['color'] = r['color'] or c.lower()
    return True


def _filled(a, doc):
    """How many cells that a staged calc_write covers hold something now (0 when its sheet does not exist yet)."""
    st, rows = _cell(str(a.get('start', 'A1'))), a.get('rows') or []
    if not st or not rows:
        return 0
    w = max((len(r) if isinstance(r, list) else 1) for r in rows)
    rng = f'{_colname(st[0])}{st[1] + 1}:{_colname(st[0] + w - 1)}{st[1] + len(rows)}'
    try:
        live = json.loads(call('calc_values', {'range': rng, 'sheet': a.get('sheet', ''), 'doc': doc}))['rows']
    except Exception:
        return 0
    return sum(1 for row in live for v in row if v not in ('', None))


def _sheet_prefix(args):
    """'zomato!D2:D99' / '$zomato.D2:D99' → sheet='zomato', range='D2:D99'."""
    r = args.get('range')
    if isinstance(r, str):
        m = re.fullmatch(r"\$?'?([^'!.]+?)'?[!.](\$?[A-Za-z]{1,3}\$?\d*(?::\$?[A-Za-z]{1,3}\$?\d*)?)", r.strip())
        if m:
            args['range'] = m.group(2)
            args.setdefault('sheet', m.group(1))


BUILD = re.compile(r'\b(rank\w*|summar\w+|report|compare|comparison|breakdown|pivot|dashboard|per (region|product|month|city|employee|category))\b', re.I)
APPLY_ONLY = {'calc_scan_table', 'writer_insert_image', 'impress_insert_image'}   # staged by Lumi itself (scan, Pictures), never offered to the model


VL_PROMPT = ('Copy the table in this picture as compact JSON on ONE line, no spaces, no code fence:\n'
             '{"title":"..."|null,"header":[...]|null,"rows":[[cell,...,role],...]}\n'
             'role is the LAST item of each row: i=item, s=section (a name with no amount that groups the lines below), '
             'st=subtotal, t=tax, f=fee/charge, T=total.\n'
             'Copy words and numbers exactly as written. header is null when the first line is already data (do not invent one).')


def _vl_read(path):
    """The loaded vision model copies the table (cells + row roles). Only for a picture the user handed Lumi."""
    import base64, mimetypes
    data = base64.b64encode(open(path, 'rb').read()).decode()
    mime = mimetypes.guess_type(path)[0] or 'image/png'
    body = {'messages': [{'role': 'user', 'content': [{'type': 'image_url', 'image_url': {'url': f'data:{mime};base64,{data}'}},
                                                      {'type': 'text', 'text': VL_PROMPT}]}],
            'temperature': 0.1, 'max_tokens': 3000}
    req = urllib.request.Request(D.URL + '/v1/chat/completions', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=600) as r:
        j = _json(json.loads(r.read())['choices'][0]['message'].get('content'), 'obj')
    if not j or not isinstance(j.get('rows'), list) or not j['rows']:
        raise ValueError('the model did not return a table')
    return j


def _cross_check(t, words, SC):
    """Mark the numbers the vision model wrote that the plain text reader did not see anywhere in the picture."""
    seen = set()
    for w in words:
        for part in re.findall(r'[\d][\d,.]*', w['t']):
            p = SC.parse_num(part)
            if p:
                seen.add(round(p['v'], 2))
    if not seen:
        return 0
    n, flags = 0, {(r, c) for r, c, _ in t['flags']}
    for r, row in enumerate(t['rows'][1:], 1):
        for c, v in enumerate(row):
            if isinstance(v, float) and (r, c) not in flags and round(v, 2) not in seen and round(v * 100, 2) not in seen:
                t['flags'].append([r, c, f'the second reader did not see {SC.show(v, t["formats"][c])} in the picture: check it'])
                n += 1
    t['flags'].sort()
    return n


def scan(rid, path, doc):
    """A picture of a table → a preview of the spreadsheet table it becomes. With a vision model loaded it copies
    the table and the text reader double-checks its numbers; otherwise the text reader alone (no model)."""
    import office_scan as SC
    tmp = os.path.join(os.environ.get('XDG_RUNTIME_DIR', '/tmp'), 'lumi-scans')
    reader = 'ocr'
    try:
        out(rid, 'status', text='Reading the picture on this computer…')
        words = SC.ocr(path)
        t = None
        if getattr(D, 'sees_pictures', lambda: False)():
            out(rid, 'status', text='The vision model is copying the table (about half a minute)…')
            try:
                j = _vl_read(path)
                t = SC.build_cells(j.get('title'), j.get('header'), j['rows'])
                reader = 'vl'
                t['crossed'] = _cross_check(t, words, SC) if words else 0
            except Exception as e:
                print(f'vision read failed, using the text reader: {e}', file=sys.stderr, flush=True)
                t = None
        if t is None:
            out(rid, 'status', text='Finding rows and columns…')
            t = SC.build(words)
    except Exception as e:
        out(rid, 'done', text=f'I could not turn that picture into a table: {e}')
        return
    finally:
        if os.path.dirname(os.path.abspath(path)) == tmp:      # only the copy the panel made
            try:
                os.remove(path)
            except OSError:
                pass
    rows, fm = t['rows'], t['formats']
    nrow, ncol = len(rows) - 1, len(rows[0])
    money = [rows[0][c] for c, f in enumerate(fm) if f and f.get('kind') == 'money']
    cur = next((f['sign'] for f in fm if f and f.get('kind') == 'money'), '')
    shown = SC.preview(t)
    flagged = {(r, c) for r, c, _ in t['flags']}
    understood = (f'A table of {nrow} rows × {ncol} columns' + (f' titled “{t["title"]}”' if t['title'] else '') +
                  f'; headings {", ".join(rows[0])}' + (f'; {", ".join(money)} are {cur} amounts' if money else '') +
                  _roles_text(t) + '.')
    vl_name = dict(getattr(D, 'brains', lambda: [])()).get(getattr(D, 'CURRENT', ''), 'the vision model').split(' · ')[0]
    if reader == 'vl':
        how = (f'{vl_name} copied the table and its row kinds on this computer; the text reader (RapidOCR) '
               + ('found every number in the picture too' if not t.get('crossed') else f'could not confirm {t["crossed"]} number(s) (yellow)')
               + '. Numbers stored as numbers with their format')
    else:
        how = (f'Text read on this computer (RapidOCR: {t["words"]} pieces, {t["confidence"] * 100:.0f}% sure on average'
               + (f', page straightened by {abs(t["angle"])}°' if abs(t['angle']) >= 0.3 else '') + '). Rows and columns from where '
               'each word sits; numbers stored as numbers with their format')
    how += (f'; {t["formulas"]} cells become formulas because the picture\'s arithmetic adds up: ' + '; '.join(t['checks'])
            if t['formulas'] else '') + '.'
    name = (re.sub(r'\s+', ' ', t['title'])[:28].strip(' -–') or 'Scan') if t['title'] else 'Scan'
    args = {'rows': rows, 'formats': fm, 'flags': t['flags'], 'total_row': t['total_row'], 'expect': t['expect'],
            'roles': t.get('roles') or {}, 'name': name, 'doc': doc}
    notes = [f'{SC._col(c)}{r + 1}: {why}' for r, c, why in t['flags'][:8]]
    if len(t['flags']) > 8:
        notes.append(f'… and {len(t["flags"]) - 8} more cells to check.')
    notes += [f'Text under the table (not written): {n}' for n in t['notes'][:3]]
    pv = {'summary': f'{nrow} rows × {ncol} columns → new sheet “{name}”' + (f' · {len(t["flags"])} cell{"s" * (len(t["flags"]) != 1)} to check (yellow)'
                                                                          if t['flags'] else ' · every cell read clearly'),
          'tables': [{'title': t['title'] or 'Table', 'rows': shown, 'marks': [[r, c] for r, c in flagged if r <= 10],
                      'more': max(0, nrow - 10)}],
          'notes': notes}
    op = {'tool': 'calc_scan_table', 'args': args, 'label': f'New sheet “{name}” from the picture', 'preview': pv, 'how': how}
    out(rid, 'proposal', ops=[op], text=understood)
    out(rid, 'done', text='')


def _reference(app, text):
    """The LibreOffice reference entries that fit this request (looked up on this computer, no model)."""
    if app != 'calc':
        return ''
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        from kb import lookup as KB
        ref = KB.context(text)
    except Exception as e:
        print(f'office reference failed: {e}', file=sys.stderr, flush=True)
        return ''
    return ('\n\nLIBREOFFICE REFERENCE for this request (this computer\'s LibreOffice; follow it over Excel habits; '
            'calc_help looks up more):\n' + ref) if ref else ''


def _plain(said):
    """The one-line 'what I understood': without 'it has been staged / press Insert / anything else?' chatter,
    markdown tables (the preview shows the table) or odd spaces."""
    said = re.sub(r'[\u00a0\u202f\u2007\u2009]', ' ', said or '').replace('\u2011', '-')
    said = '\n'.join(l for l in said.splitlines() if not re.match(r'\s*\|', l))
    said = re.sub(r'\*\*|__|^#+\s*', '', said, flags=re.M)
    said = re.sub(r'\s*\n\s*', ' ', said).strip()
    parts = re.split(r'(?<=[.!?])\s+', said)
    keep = [p for p in parts if not re.search(r'staged|press(ing)? insert|when you (press|click)|anything else|let me know|'
                                              r'would you like|feel free|hope this', p, re.I)]
    return ' '.join(keep or parts[:1])[:600]


COLOR_ANY = (r'\b((?:light|dark|pale|deep|medium)\s?-?)?(gr[ae]y|yellow|green|blue|red|orange|pink|purple|violet|teal|navy|'
             r'salmon|gold|silver|white|black|cyan|beige|lavender|khaki|maroon|olive|coral|tan|brown|ivory|mint)\b')


def _fill_formats(staged, asked):
    """Settings the user asked for in words but no calc_format step carries (bold, a fill colour, a border…):
    header settings go to the one-row step (the header), border / fit to the widest range. Said in HOW."""
    fmts = [o for o in staged if o['tool'] == 'calc_format']
    if not fmts:
        return
    def rows(o):
        m = re.findall(r'(\d+)', str(o['args'].get('range', '')))
        return (int(m[-1]) - int(m[0]) + 1) if len(m) >= 2 else 1
    want = {}
    _fill_format(want, asked)
    have = lambda k: any(o['args'].get(k) not in (None, '', False) for o in fmts)
    head = min(fmts, key=rows) if len(fmts) > 1 else fmts[0]
    wide = max(fmts, key=rows)
    t = asked.lower()
    m = re.fullmatch(r'(.*?)(\d+)(:.*?[A-Z]+)(\d+)', str(wide['args'].get('range', '')))
    if rows(head) > 1 and m and re.search(r'\b(header|heading|headings|title row|first row)\b', t) and \
            not re.search(r'\b(whole|entire|all)\s+(table|sheet|range)\b[^.,;]*\b(bold|background|fill)', t):
        # "header bold with a lightgray background" but one step for the whole table: the header gets its own step
        hr = {**{k: v for k, v in wide['args'].items() if k in ('range', 'sheet', 'doc')},
              'range': m.group(1) + m.group(2) + m.group(3) + m.group(2)}
        for k in ('bold', 'background', 'color', 'italic'):
            if k in wide['args'] and k in want:
                hr[k] = wide['args'].pop(k)
        head = {'tool': 'calc_format', 'args': hr, '_added': ['header row ' + hr['range'].split('.')[-1]]}
        staged.insert(staged.index(wide), head)
        fmts.insert(0, head)
        wide['label'] = label('calc_format', wide['args'])
    for k, v in want.items():
        if have(k):
            continue
        o = wide if k in ('border', 'fit') else head
        o['args'][k] = v
        o.setdefault('_added', []).append(k if v is True else f'{k} {v}')
    for o in fmts:
        if o.get('_added'):
            for k in ('background', 'color', 'font'):    # a colour / font from the words that LibreOffice does not know: leave it out
                if k in o['args'] and any(a.startswith(k + ' ') for a in o['_added']):
                    try:
                        ok = call('calc_format', {'range': o['args'].get('range', 'A1'), k: o['args'][k], 'check': True,
                                                  'doc': o['args'].get('doc', ''), 'sheet': o['args'].get('sheet', '')}, timeout=30)
                    except Exception:
                        ok = 'Error'
                    if not ok.startswith('OK'):
                        o['args'].pop(k)
                        o['_added'] = [a for a in o['_added'] if not a.startswith(k + ' ')]
        if o.get('_added'):
            o['how_note'] = ' · '.join(x for x in (o.get('how_note'), 'added from your words: ' + ', '.join(o.pop('_added'))) if x)
            o['label'] = label('calc_format', o['args'])
        o.pop('_added', None)


OFFICE_FONTS = {'calibri', 'cambria', 'arial', 'times new roman', 'helvetica', 'verdana', 'segoe ui', 'georgia',
                'tahoma', 'consolas', 'courier new', 'garamond', 'aptos', 'century gothic', 'trebuchet ms', 'comic sans ms'}


def _fill_format(args, asked):
    """The format settings named in the user's words, put into args where missing. Returns their names."""
    t, added = asked.lower(), []
    for word, key in (('bold', 'bold'), ('italic', 'italic'), ('wrap', 'wrap')):
        if re.search(rf'\b{word}\b', t) and args.get(key) is None and not re.search(rf'\b(no|not|without|remove)\s+{word}', t):
            args[key] = True
            added.append(word)
    if re.search(r'\b(fit|autofit|auto-fit|widen)\b', t) and not args.get('fit'):
        args['fit'] = True
        added.append('fit columns')
    if re.search(r'\bborders?\b', t) and not args.get('border'):
        args['border'] = 'outline' if re.search(r'\b(around|outline|outside)\b', t) else 'all'
        added.append(f'border {args["border"]}')
    m = re.search(COLOR_ANY + r'\s*(?:background|fill|highlight|shading)|(?:background|fill|shad(?:e|ing))\s*(?:of|in|with|colou?r|:)?\s*' + COLOR_ANY, t)
    if m and not args.get('background'):
        c = ''.join(x for x in (m.group(1), m.group(2)) if x) if m.group(2) else ''.join(x for x in (m.group(3), m.group(4)) if x)
        args['background'] = c.replace(' ', '').replace('-', '')
        added.append(f'background {args["background"]}')
    if not args.get('font'):                         # "Calibri font", "font: Times New Roman" (a real font name only)
        from kb import lookup as KB
        known = {f.lower() for f in KB.fonts()} | OFFICE_FONTS
        hit = next((n for n in sorted(known, key=len, reverse=True)
                    if len(n) > 3 and re.search(rf'\b{re.escape(n)}\b', t)), None)
        if hit and re.search(r'\bfont|typeface|\bin ' + re.escape(hit), t):
            args['font'] = hit.title() if hit in OFFICE_FONTS else next(f for f in KB.fonts() if f.lower() == hit)
            added.append(f'font {args["font"]}')
    m = re.search(COLOR_ANY + r'\s*(?:text|font|letters)|(?:text|font)\s*(?:colou?r)?\s*(?:in|of|:)?\s*' + COLOR_ANY, t)
    if m and not args.get('color'):
        c = ''.join(x for x in (m.group(1), m.group(2)) if x) if m.group(2) else ''.join(x for x in (m.group(3), m.group(4)) if x)
        args['color'] = c.replace(' ', '').replace('-', '')
        added.append(f'text {args["color"]}')
    return added


def _winners(staged):
    """A ranked report answers in words too: ' Top: Pizza (₹15,25,617).' (from the preview's real numbers)."""
    out = []
    for o in staged:
        for tb in ((o.get('preview') or {}).get('tables') or []) if o['tool'] == 'calc_report' else []:
            rows = tb.get('rows') or []
            if len(rows) > 2 and rows[0] and rows[0][-1] == 'Rank':
                first = next((r for r in rows[1:] if r and r[-1] == '1'), None)
                if first:
                    out.append(f'{first[0]} ({first[1]})')
    return (' Top: ' + '; '.join(out) + '.') if out else ''


def _roles_text(t):
    # the kinds of rows the reader found, in words: '; Subscriptions is a section; subtotal, tax and total rows'
    roles, rows = t.get('roles') or {}, t['rows']
    secs = [rows[int(r)][0].rstrip(':') for r, k in roles.items() if k == 'section']
    kinds = [w for w in ('subtotal', 'tax', 'fee', 'total') if w in roles.values()]
    out = ''
    if secs:
        out += f'; {", ".join(secs)} {"is a section" if len(secs) == 1 else "are sections"}'
    if kinds:
        out += f'; {", ".join(kinds[:-1]) + " and " + kinds[-1] if len(kinds) > 1 else kinds[0]} row{"s" * (len(kinds) > 1)}'
    elif t['total_row']:
        out += '; the last row is a total'
    return out


def apply(rid, ops):
    done = []
    for op in ops or []:
        if op.get('tool') not in sum(STAGE_TOOLS.values(), []) and op.get('tool') not in APPLY_ONLY:
            continue
        out(rid, 'status', text=op.get('label', op['tool']) + '…')
        res = call(op['tool'], op.get('args') or {})
        done.append(res)
        if res.startswith('Error'):
            out(rid, 'applied', ok=False, text=res, steps=done)
            return out(rid, 'done', text='')
    out(rid, 'applied', ok=True, text='Inserted. Ctrl+Z in LibreOffice undoes it.', steps=done)
    out(rid, 'done', text='')


# ---------------------------------------------------------------- step 2: plan pictures
def plan(rid, app, draft, kit=''):
    style = ''
    if kit:
        import office_theme as OT
        k = OT.load(kit)
        if k and (k['brief'].get('picture_style') or k['brief'].get('style')):
            style = (' Every picture belongs to one theme, so each prompt ends with this style: "' +
                     (k['brief'].get('picture_style') or k['brief']['style']) + f'" and keeps to the palette {k["brief"].get("palette", "")}.')
    parts = draft.get('slides') if app == 'impress' else draft.get('sections')
    listing = '\n'.join(f'{i}. {p.get("title") or p.get("heading")}: ' + (' / '.join(p.get('bullets', [])) if app == 'impress' else p.get('text', '')[:300])
                        for i, p in enumerate(parts or [], 1))
    n = max(1, min(5, round(len(parts) * 0.5)))
    msgs = [{'role': 'system', 'content':
             'You plan pictures for a document. Pick the parts where a picture adds the most (at most ' + str(n) + '; skip '
             'title, agenda, summary and thank-you parts). For each, write a prompt for an image generator: one or two '
             'sentences describing a concrete scene, its style (e.g. editorial photography, clean flat illustration, 3D '
             'render) and light; no text, letters, logos or charts in the picture.' + style + ' Reply with JSON only: '
             '[{"part": number, "prompt": "...", "aspect": "16:9" | "4:3" | "1:1"}]'},
            {'role': 'user', 'content': f'Title: {draft.get("title")}\n\n{listing}'}]
    out(rid, 'status', text='Planning the pictures…')
    items = None
    for _ in range(2):
        items = _json(llm(msgs, max_tokens=1200, temperature=0.5).get('content'), 'arr')
        if items:
            break
    res = []
    for it in items or []:
        try:
            k = int(it.get('part'))
        except (TypeError, ValueError):
            continue
        if 1 <= k <= len(parts) and it.get('prompt') and not any(r['part'] == k for r in res):
            res.append({'part': k, 'title': parts[k - 1].get('title') or parts[k - 1].get('heading'),
                        'prompt': str(it['prompt']).strip(), 'aspect': it.get('aspect') if it.get('aspect') in ('16:9', '4:3', '1:1') else ('16:9' if app == 'impress' else '4:3'),
                        'include': True})
    if not res:
        return out(rid, 'error', text='The model could not plan the pictures. Try again.')
    out(rid, 'plan', items=sorted(res, key=lambda r: r['part']))
    out(rid, 'done', text='')


# ---------------------------------------------------------------- step 3: make pictures
def _slug(s):
    return (re.sub(r'[^\w]+', '-', s.lower()).strip('-')[:40] or 'project')


def _free(path):
    base, ext = os.path.splitext(path)
    n = 2
    while os.path.exists(path):
        path = f'{base}-{n}{ext}'
        n += 1
    return path


def images(rid, project, items):
    base = os.path.expanduser(D._conf().get('office_pictures') or PICS)       # tests point this at a sandbox
    folder = os.path.join(base, _slug(project or 'project'))
    os.makedirs(folder, exist_ok=True)
    out(rid, 'status', text='Pausing GPT-OSS to free the graphics card…')
    D.stop_llama()
    made = 0
    try:
        for i, it in enumerate(items or []):
            if _cancel.is_set():
                break
            path = _free(os.path.join(folder, f'part{int(it.get("part", i + 1)):02d}.png'))
            out(rid, 'image', key=it.get('key'), state='making', n=i + 1, total=len(items))
            t0 = time.time()
            p = subprocess.Popen([VENV_PY, FLUX, '--output', path, '--prompt', it['prompt'], '--aspect', it.get('aspect', '16:9'),
                                  '--size', str(it.get('size', 768)), '--steps', '20'],
                                 stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=True)
            _flux['p'] = p
            so, se = p.communicate()
            _flux['p'] = None
            if _cancel.is_set():
                break
            if p.returncode == 0 and os.path.exists(path):
                made += 1
                out(rid, 'image', key=it.get('key'), state='ready', path=path, secs=round(time.time() - t0), n=i + 1, total=len(items))
            else:
                err = (se or so or '').strip().splitlines()[-1:] or ['unknown error']
                out(rid, 'image', key=it.get('key'), state='failed', text=err[0][:200], n=i + 1, total=len(items))
    finally:
        out(rid, 'status', text='Waking GPT-OSS again…')
        ok = D.start_llama()
        out(rid, 'images_done', made=made, stopped=_cancel.is_set(), model=ok, folder=folder)
        out(rid, 'done', text='')


def stop():
    _cancel.set()
    p = _flux.get('p')
    if p and p.poll() is None:
        try:
            os.killpg(p.pid, 15)
        except Exception:
            pass


# ---------------------------------------------------------------- writing tools (a section, a selection)
def rewrite(rid, job, text, style='', ask='', ref=None):
    """Expand / improve / tone / shorter / grammar for one piece of text -> kind "rewrite" {text, ref}."""
    text = (text or '').strip()
    if not text:
        out(rid, 'rewrite', ok=False, text='Select some text first.', ref=ref)
        return out(rid, 'done', text='')
    sysmsg = D.GEN.get(job) or D.GEN['improve']
    sysmsg = sysmsg.replace('{style}', style or 'neutral').replace('{today}', time.strftime('%A %d %B %Y'))
    if job == 'expand' or re.search(r'\b(expand|elaborate|develop|longer)\b', ask or '', re.I):
        sysmsg += ' Make it about twice as long, with more detail and examples. Keep paragraphs separated by blank lines.'
    sysmsg += ' Do not invent statistics, studies, sources or quotes.'
    user = f'Text:\n"""\n{text[:12000]}\n"""' + (f'\n\nInstruction: {ask}' if ask else '')
    out(rid, 'status', text={'expand': 'Expanding…', 'tone': f'Making it {style or "neutral"}…', 'shorter': 'Shortening…',
                             'grammar': 'Fixing grammar…'}.get(job, 'Improving…'))
    m = llm([{'role': 'system', 'content': sysmsg}, {'role': 'user', 'content': user}],
            max_tokens=min(4000, len(text) // 2 + (1400 if job == 'expand' else 600)), temperature=0.3)
    new = re.sub(r'<think>.*?</think>', '', m.get('content') or '', flags=re.S).split('</think>')[0].strip()
    new = re.sub(r'^(?:here(?:\'s| is) [^\n]*:\s*\n)', '', new, flags=re.I).strip()
    new = re.sub(r'^```\w*\n|\n```$', '', new).strip().strip('"').strip()
    out(rid, 'rewrite', ok=bool(new), text=new or 'The model gave no text.', old=text, ref=ref)
    out(rid, 'done', text='')


# ---------------------------------------------------------------- charts for Writer: a picture drawn with Pillow
SERIES = ['#d71921', '#1b1b1b', '#8a8a8a', '#c9c9c9', '#5a5a5a']


def chart_png(ch, path, pal=None):
    """pal: the theme's colours for the bars, lines and slices (a theme kit), else Lumi's red and greys."""
    from PIL import Image, ImageDraw, ImageFont
    SERIES = pal or globals()['SERIES']
    W, H, S = 1600, 900, 2
    im = Image.new('RGB', (W, H), 'white')
    d = ImageDraw.Draw(im)

    def font(size, bold=False):
        for f in (f'/usr/share/fonts/truetype/ubuntu/UbuntuSans[wdth,wght].ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'):
            try:
                ft = ImageFont.truetype(f, size)
                if bold and 'wght' in f:
                    try: ft.set_variation_by_name('Bold')
                    except Exception: pass
                return ft
            except OSError:
                continue
        return ImageFont.load_default()
    title = ch.get('title') or ''
    if ch.get('illustrative') and 'illustrative' not in title.lower():
        title = (title + ' (illustrative)').strip()
    d.text((80, 50), title, fill='#111', font=font(44, True))
    labels, series, kind = ch['labels'], ch['series'], ch.get('type', 'column')
    x0, y0, x1, y1 = 140, 170, W - 80, H - 150
    small = font(26)
    if kind == 'pie':
        vals = [max(0, v) for v in series[0]['values'][:len(labels)]]
        tot = sum(vals) or 1
        a, cx, cy, r = -90, 560, (y0 + y1) // 2 + 30, 300
        pal = (SERIES + ['#c9c9c9', '#5a5a5a', '#b0b0b0']) if SERIES is not globals()['SERIES'] else \
            ['#d71921', '#1b1b1b', '#8a8a8a', '#c9c9c9', '#5a5a5a', '#e8a0a4', '#3d3d3d', '#b0b0b0']
        for i, v in enumerate(vals):
            e = a + 360 * v / tot
            d.pieslice((cx - r, cy - r, cx + r, cy + r), a, e, fill=pal[i % len(pal)], outline='white', width=4)
            d.rectangle((1000, 230 + i * 60, 1030, 260 + i * 60), fill=pal[i % len(pal)])
            d.text((1050, 228 + i * 60), f'{labels[i]}  {v:g} ({100 * v / tot:.0f}%)', fill='#222', font=small)
            a = e
    else:
        allv = [v for s_ in series for v in s_['values']]
        import math
        top = max(allv + [0]) or 1
        lo = min(allv + [0])
        raw = ((top - lo) or 1) / 5
        mag = 10 ** math.floor(math.log10(raw))
        step = next(f * mag for f in (1, 2, 2.5, 5, 10) if f * mag >= raw)     # tidy ticks: 0, 20, 40 …
        lo = math.floor(lo / step) * step
        top = lo + step * 5 if lo + step * 5 >= top else math.ceil(top / step) * step
        span = top - lo
        for k in range(round(span / step) + 1):     # grid + scale
            v = lo + step * k
            y = y1 - (y1 - y0) * (v - lo) / span
            d.line((x0, y, x1, y), fill='#e6e6e6', width=2)
            d.text((x0 - 20, y), f'{v:.4g}', fill='#666', font=small, anchor='rm')
        n, m = len(labels), len(series)
        slot = (x1 - x0) / max(1, n)

        def Y(v): return y1 - (y1 - y0) * (v - lo) / span
        for i, l in enumerate(labels):
            d.text((x0 + slot * (i + .5), y1 + 22), l[:22], fill='#333', font=small, anchor='ma')
        for j, s_ in enumerate(series):
            col = SERIES[j % len(SERIES)]
            if kind == 'line':
                pts = [(x0 + slot * (i + .5), Y(v)) for i, v in enumerate(s_['values'][:n])]
                d.line(pts, fill=col, width=6, joint='curve')
                for x, y in pts:
                    d.ellipse((x - 9, y - 9, x + 9, y + 9), fill=col)
            else:
                bw = slot * .7 / m
                for i, v in enumerate(s_['values'][:n]):
                    bx = x0 + slot * i + slot * .15 + bw * j
                    d.rectangle((bx, min(Y(v), Y(0)), bx + bw - 6, max(Y(v), Y(0))), fill=col)
        lx = x0
        for j, s_ in enumerate(series):         # legend
            if not s_['name']:
                continue
            d.rectangle((lx, H - 70, lx + 28, H - 42), fill=SERIES[j % len(SERIES)])
            d.text((lx + 40, H - 72), s_['name'], fill='#222', font=small)
            lx += 80 + d.textlength(s_['name'], font=small)
    im.save(path)
    return path


# ---------------------------------------------------------------- step 4: assemble
def assemble(rid, app, doc, draft, pics, theme, export, new_doc=False):
    if not draft:
        return out(rid, 'error', text='Nothing to assemble.')
    if new_doc:                                    # a fresh file, so a revision never lands under the old copy
        r = call('office_open', {'new': app})
        m = re.search(r'"([^"]+)"', r)
        if r.startswith('Error') or not m:
            out(rid, 'assembled', ok=False, text=r[:300])
            return out(rid, 'done', text='')
        doc = m.group(1)
        out(rid, 'newdoc', doc=doc)
    dk = {'doc': doc} if doc else {}
    steps = []
    pal = None
    if str(theme).startswith('kit:'):                  # charts in the theme's colours
        import office_theme as OT
        k = OT.load(theme[4:])
        if k:
            c = k['colors']
            pal = [c.get('accent2') or c['accent'], c['dark'], c['accent'], OT._mix(c['dark'], '#FFFFFF', 0.55)]

    def run(name, a):
        out(rid, 'status', text={'writer_add': 'Writing…', 'impress_add_slide': 'Making slides…'}.get(name, 'Adding pictures…'))
        r = call(name, {**a, **dk}, timeout=120)
        steps.append(r)
        if r.startswith('Error'):
            raise RuntimeError(r)
        return r

    try:
        if app == 'writer':
            run('writer_add', {'text': draft['title'], 'style': 'Title'})
            for i, s in enumerate(draft['sections'], 1):
                if s.get('heading'):
                    run('writer_add', {'text': s['heading'], 'style': 'Heading 1'})
                paras = [p.strip() for p in re.split(r'\n\s*\n|\n', s.get('text', '')) if p.strip()]
                if paras:
                    run('writer_add', {'text': '\n'.join(paras), 'style': 'Text Body'})
                if s.get('table'):
                    run('writer_insert_table', {'rows': s['table'], 'caption': f'Table: {s.get("heading", "")}'.strip(': ')})
                if s.get('chart'):
                    cdir = os.path.join(os.path.expanduser(D._conf().get('office_pictures') or PICS), 'charts'); os.makedirs(cdir, exist_ok=True)
                    png = chart_png(s['chart'], _free(os.path.join(cdir, f'{_slug(draft["title"])}-chart{i}.png')), pal)
                    cap = s['chart'].get('title') or 'Chart'
                    if s['chart'].get('illustrative') and 'illustrative' not in cap.lower():
                        cap += ' (illustrative numbers, not measured data)'
                    run('writer_insert_image', {'path': png, 'width_cm': 15, 'caption': cap, 'name': f'Chart {i}'})
                if pics.get(str(i)):
                    run('writer_insert_image', {'path': pics[str(i)], 'width_cm': 14})
        else:
            run('impress_add_slide', {'title': draft['title'], 'body': draft.get('subtitle', ''), 'title_slide': True})
            for i, s in enumerate(draft['slides'], 1):
                run('impress_add_slide', {'title': s['title'], 'body': '\n'.join(s.get('bullets') or [])})
                if pics.get(str(i)):
                    run('impress_insert_image', {'path': pics[str(i)]})
            if theme and not str(theme).startswith('kit:'):
                run('impress_theme', {'theme': theme})
        if str(theme).startswith('kit:'):                # step 2's theme: a page picture for every page type
            import office_theme as OT
            k = OT.load(theme[4:])
            if k:
                out(rid, 'status', text=f'Applying your theme “{k["name"]}”…')
                r = call('design_apply', {'ops': [{'op': 'theme', 'theme': OT.as_theme(k), 'group': 'kit'}], **dk}, timeout=300)
                try:
                    res = json.loads(r)
                    steps.append(res[0]['text'])
                    if not res[0]['ok']:
                        out(rid, 'status', text='The theme could not be applied: ' + res[0]['text'][:150])
                except (ValueError, KeyError, IndexError):
                    steps.append(r)
        saved = []
        for ext in export or []:
            words, name = re.sub(r'[^\w\- ]+', '', draft['title']).split(), ''
            for w in words:                            # a readable file name, cut at a word
                if len(name) + len(w) > 60:
                    break
                name = f'{name} {w}'.strip()
            name = f'Documents/{name or "Lumi document"}'
            for n in range(1, 50):                     # a copy; never replace a file: take the next free name
                r = call('office_save', {'path': f'{name}{"" if n == 1 else f" {n}"}.{ext}', 'copy': True, **dk})
                if 'already exists' not in r:
                    break
            saved.append(r)
        out(rid, 'assembled', ok=True, text='Done. Ctrl+Z in LibreOffice undoes each step.', saved=saved)
    except Exception as e:
        out(rid, 'assembled', ok=False, text=str(e)[:300], steps=steps)
    out(rid, 'done', text='')


# ---------------------------------------------------------------- entry
def handle(c):
    global MODE
    rid, op = c.get('id'), c.get('op')
    if op == 'stop':
        return stop()
    if c.get('mode') in MODES:
        MODE = c['mode']
    with D.busy:
        _cancel.clear()
        try:
            if op in ('chat', 'rewrite', 'plan', 'theme_make') and not _ensure_write(rid):
                return
            if op == 'chat':
                chat(rid, c.get('app', 'calc'), c.get('doc', ''), c.get('text', ''), c.get('history') or [], c.get('draft'))
            elif op == 'rewrite':
                txt = _doc_selection(c.get('doc', '')) if c.get('selection') else c.get('text', '')
                if c.get('selection') and not txt.strip():
                    out(rid, 'rewrite', ok=False, text='Select some text in the document first, then press the tool again.', ref={'doc': True})
                    out(rid, 'done', text='')
                else:
                    rewrite(rid, c.get('job', 'improve'), txt, c.get('style', ''), c.get('ask', ''), c.get('ref'))
            elif op == 'selection':
                out(rid, 'selection', **json.loads(call('writer_selection', {'doc': c.get('doc', '')})))
                out(rid, 'done', text='')
            elif op == 'replace_sel':
                r = call('writer_replace_selection', {'text': c.get('text', ''), 'expect': c.get('expect', ''), 'doc': c.get('doc', '')})
                out(rid, 'applied', ok=not r.startswith('Error'), text=r.replace('Error: ', ''))
                out(rid, 'done', text='')
            elif op == 'pictures':               # the panel's Pictures task: FLUX alone, straight from the user's words
                prompt = (c.get('prompt') or '').strip()
                n = max(1, min(3, int(c.get('n') or 1)))
                aspect = c.get('aspect') if c.get('aspect') in ('16:9', '4:3', '1:1') else '16:9'
                images(rid, 'pictures ' + prompt[:40], [{'key': f'{c.get("key", "q")}{k}', 'part': k + 1, 'prompt': prompt,
                                                         'aspect': aspect} for k in range(n)])
            elif op == 'apply':
                apply(rid, c.get('ops'))
            elif op == 'brains':
                out(rid, 'brains', list=getattr(D, 'brains', lambda: [['gpt-oss', 'GPT-OSS 20B']])(),
                    current=getattr(D, 'CURRENT', 'gpt-oss'), roles=roles())
            elif op == 'brain':
                out(rid, 'status', text='Switching model: stopping the old one, loading the new one (about a minute)…')
                why = D.switch_brain(c.get('brain', ''))
                if not why:                              # the panel's choice is the writing model from now on (same as dot-ui › Lumi › Models)
                    try:
                        import models as MD
                        MD.save({**MD.load(), 'write': D.CURRENT})
                    except Exception:
                        pass
                out(rid, 'brains', list=D.brains(), current=D.CURRENT, roles=roles())
                name = dict(D.brains()).get(D.CURRENT, D.CURRENT).split(' · ')[0]
                out(rid, 'done', text=why or f'Now answering with {name}. Your chat starts fresh with it.')
            elif op == 'scan':
                scan(rid, c.get('path', ''), c.get('doc', ''))
            elif op == 'plan':
                plan(rid, c.get('app'), c.get('draft') or {}, c.get('kit', ''))
            elif op in ('theme_make', 'theme_remake', 'theme_saved'):     # step 2: the theme kit
                import office_theme as OT
                OT.init(D)
                if op == 'theme_saved':
                    out(rid, 'theme_saved', list=OT.saved())
                else:
                    kit = None
                    try:
                        if op == 'theme_make':
                            draft = c.get('draft')
                            if not draft:                  # a file Lumi did not write: its own text is the content
                                app_ = c.get('app')
                                txt = call('impress_read' if app_ == 'impress' else 'writer_read', {'doc': c.get('doc', '')})
                                draft = {'title': re.sub(r'\.\w+$', '', os.path.basename(c.get('doc') or '')) or 'Document',
                                         'sections': [{'heading': '', 'text': txt[:3000]}]}
                                c['app'] = 'writer'          # the outline reads sections
                            c['draft'] = draft
                            b = OT.brief(rid, c.get('app'), c.get('draft') or {}, c.get('wish', ''))
                            out(rid, 'theme_brief', brief={k: b[k] for k in ('name', 'mood', 'motif', 'palette', 'colors', 'fonts')})
                            kit = OT.make(rid, b, (c.get('draft') or {}).get('title', ''))
                        else:
                            kit = OT.remake_page(rid, c.get('kit', ''), c.get('page', ''))
                    finally:
                        out(rid, 'status', text='Waking GPT-OSS again…')
                        D.start_llama()
                    out(rid, 'theme_kit', ok=bool(kit), kit=kit, stopped=_cancel.is_set())
                out(rid, 'done', text='')
            elif op == 'images':
                images(rid, c.get('project', ''), c.get('items') or [])
            elif op == 'assemble':
                assemble(rid, c.get('app'), c.get('doc', ''), c.get('draft'), c.get('pics') or {}, c.get('theme', ''), c.get('export') or [],
                         c.get('new_doc', False))
            elif op in ('design', 'design_revert', 'export'):     # step 4 design (Qwen3-VL) and step 5 export
                import office_design as OD
                OD.init(D)
                if op == 'design':
                    OD.design(rid, c.get('app'), c.get('doc', ''), c.get('style', 'auto'), c.get('custom', ''),
                              c.get('dmode', 'auto'), int(c.get('passes') or 2))
                elif op == 'design_revert':
                    OD.revert(rid, c.get('doc', ''), c.get('groups') or None)
                else:
                    OD.export(rid, c.get('doc', ''), c.get('title', ''), c.get('export') or [])
            else:
                out(rid, 'error', text=f'Unknown request {op}.')
        except Exception as e:
            print(f'office {op} failed: {type(e).__name__}: {e}', file=sys.stderr, flush=True)
            out(rid, 'error', text=f'{type(e).__name__}: {e}'[:300])
            out(rid, 'done', text='')

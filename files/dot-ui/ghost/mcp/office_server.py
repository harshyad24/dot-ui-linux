#!/usr/bin/env python3
"""MCP server: LibreOffice (Writer, Calc, Impress) through UNO, LibreOffice's own remote-control API.

Works on the documents that are OPEN in LibreOffice, live (also unsaved ones), so every change shows at once and
Ctrl+Z undoes it. If LibreOffice runs without the connection, one `soffice --accept=...` call switches it on
(a local pipe, only this user can reach it). Saving: a new file never replaces one that exists; saving a file
onto itself keeps a backup first. Nothing is ever deleted.
"""
import builtins, os, re, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mcplite import Server, ToolError
import files_server as F
import uno
from com.sun.star.beans import PropertyValue

PIPE = os.environ.get('GHOST_LO_PIPE', 'ghost_lo')
TEST_ARGS = os.environ.get('GHOST_LO_TEST_ARGS', '').split()     # tests: a private profile, headless
srv = Server('ghost-office')
S, I = {'type': 'string'}, {'type': 'integer'}
DOC = {'type': 'string', 'description': 'Document title (as in its window) or number from office_list; empty = the one in front.'}
_desk = None
_rctx = None        # LibreOffice's own component context (for GraphicProvider etc.)


def _prop(n, v):
    p = PropertyValue(); p.Name, p.Value = n, v
    return p


def _desktop():
    global _desk, _rctx
    if _desk is not None:
        try:
            _desk.getComponents()
            return _desk
        except Exception:
            _desk = None
    ctx = uno.getComponentContext()
    res = ctx.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', ctx)
    url = f'uno:pipe,name={PIPE};urp;StarOffice.ComponentContext'
    for i in range(60):
        try:
            c = res.resolve(url)
            _rctx = c
            _desk = c.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop', c)
            return _desk
        except Exception:
            if i == 0:      # start LibreOffice, or switch the connection on in the one already running
                subprocess.Popen(['soffice', *TEST_ARGS, f'--accept=pipe,name={PIPE};urp;', '--norestore', '--nodefault'],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            time.sleep(0.5)
    raise ToolError('LibreOffice did not start.')


def _kind(d):
    for k, svc in (('Writer', 'com.sun.star.text.TextDocument'), ('Calc', 'com.sun.star.sheet.SpreadsheetDocument'),
                   ('Impress', 'com.sun.star.presentation.PresentationDocument'), ('Draw', 'com.sun.star.drawing.DrawingDocument')):
        try:
            if d.supportsService(svc):
                return k
        except Exception:
            pass
    return None


def _docs():
    out, e = [], _desktop().getComponents().createEnumeration()
    while e.hasMoreElements():
        d = e.nextElement()
        if _kind(d):
            out.append(d)
    return out


def _doc(doc='', want=None):
    docs = _docs()
    if want:
        docs = [d for d in docs if _kind(d) == want]
    if not docs:
        raise ToolError(f'No {want or "LibreOffice"} document is open. Open or create one first (office_open).')
    if doc not in (None, ''):
        s = str(doc).strip()
        if s.isdigit():
            alld = _docs()
            n = int(s)
            if 1 <= n <= len(alld) and (not want or _kind(alld[n - 1]) == want):
                return alld[n - 1]
        m = [d for d in docs if s.lower() in d.Title.lower()]
        if m:
            return m[0]
        raise ToolError(f'No open {want or ""} document called "{doc}". Open ones: ' + ', '.join(d.Title for d in docs))
    cur = _desktop().getCurrentComponent()
    if cur is not None and _kind(cur) and (not want or _kind(cur) == want):
        return cur
    return docs[0]


def _url(p):
    return uno.systemPathToFileUrl(p)


@srv.tool('List the documents open in LibreOffice (number, title, kind, file).')
def office_list():
    docs = _docs()
    if not docs:
        return 'No LibreOffice documents are open.'
    return '\n'.join(f'{i}. {d.Title} ({_kind(d)})' + (f' – {F._short(uno.fileUrlToSystemPath(d.URL))}' if d.URL else ' – not saved yet')
                     for i, d in enumerate(docs, 1))


@srv.tool('Open a document file in LibreOffice (path or name, e.g. "report.docx"), or make a new empty one: new = writer, calc or impress.',
          {'path': S, 'new': {'type': 'string', 'enum': ['writer', 'calc', 'impress']}})
def office_open(path='', new=''):
    d = _desktop()
    if path:
        p = F._resolve(path)
        doc = d.loadComponentFromURL(_url(p), '_default', 0, ())
        return f'Opened {F._short(p)} in {_kind(doc)}.'
    kind = (new or 'writer').lower()
    doc = d.loadComponentFromURL(f'private:factory/{ {"writer": "swriter", "calc": "scalc", "impress": "simpress"}[kind] }', '_blank', 0, ())
    return f'New {kind.title()} document "{doc.Title}" is open.'


# ----- Writer -----
def _paras(doc):
    out, e = [], doc.Text.createEnumeration()
    while e.hasMoreElements():
        p = e.nextElement()
        out.append(p)
    return out


def _ptext(p):
    if p.supportsService('com.sun.star.text.TextTable'):
        return '[table]'
    return p.String


@srv.tool('Read a Writer document: its paragraphs, numbered (the numbers are not part of the text), with their style.', {'doc': DOC})
def writer_read(doc=''):
    d = _doc(doc, 'Writer')
    ps = _paras(d)
    lines = []
    for i, p in enumerate(ps, 1):
        st = '' if p.supportsService('com.sun.star.text.TextTable') else p.ParaStyleName
        lines.append(f'{i}: {_ptext(p)}' + (f'   [{st}]' if st and st not in ('Standard', 'Default Paragraph Style', 'Text Body', 'Body Text') else ''))
    body = '\n'.join(lines)
    return f'"{d.Title}" ({len(ps)} paragraphs):\n' + body[:7000] + ('\n… (cut)' if len(body) > 7000 else '')


STYLE_ALIASES = {'text body': 'body text', 'body text': 'text body', 'default': 'default paragraph style',
                 'normal': 'default paragraph style', 'standard': 'default paragraph style'}


def _style_name(d, style):
    """The document's own name for a paragraph style, matched on its internal or shown name, any case
    (LibreOffice shows "Body Text" for the internal "Text body", and renamed some styles over the years)."""
    want = {style.strip().lower(), STYLE_ALIASES.get(style.strip().lower(), '')} - {''}
    fam = d.StyleFamilies.getByName('ParagraphStyles')
    for n in fam.ElementNames:
        try:
            shown = fam.getByName(n).DisplayName
        except Exception:
            shown = n
        if n.lower() in want or str(shown).lower() in want:
            return n
    raise ToolError(f'No paragraph style called "{style}".')


def _set_style(obj, style, d=None):
    obj.ParaStyleName = _style_name(d, style) if d is not None else style


def _insert_paras(text_obj, cursor, text, style=None, d=None):
    from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK
    parts = text.split('\n')
    for i, part in enumerate(parts):
        if i:
            text_obj.insertControlCharacter(cursor, PARAGRAPH_BREAK, False)
        if style:
            _set_style(cursor, style, d)
        text_obj.insertString(cursor, part, False)


@srv.tool('Add text to a Writer document as new paragraphs (one per line): where = end (default), start, or after:N '
          '(after paragraph N). style optional, e.g. "Heading 1", "Title", "List Bullet".',
          {'text': S, 'where': S, 'style': S, 'doc': DOC}, ['text'])
def writer_add(text, where='end', style='', doc=''):
    d = _doc(doc, 'Writer')
    T = d.Text
    w = (where or 'end').strip().lower()
    from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK
    if w == 'start':
        c = T.createTextCursorByRange(T.Start)
        _insert_paras(T, c, text, style or None, d)
        T.insertControlCharacter(c, PARAGRAPH_BREAK, False)
    elif w.startswith('after'):
        n = int(re.sub(r'\D', '', w) or 0)
        ps = _paras(d)
        if not 1 <= n <= len(ps):
            raise ToolError(f'The document has {len(ps)} paragraphs.')
        c = T.createTextCursorByRange(ps[n - 1].End)
        T.insertControlCharacter(c, PARAGRAPH_BREAK, False)
        _insert_paras(T, c, text, style or None, d)
    else:
        c = T.createTextCursorByRange(T.End)
        if _paras(d)[-1].String != '':
            T.insertControlCharacter(c, PARAGRAPH_BREAK, False)
        _insert_paras(T, c, text, style or None, d)
    return f'Added to "{d.Title}". Ctrl+Z undoes it.'


@srv.tool('Replace the text of paragraph N in a Writer document (empty text removes the paragraph). style optional.',
          {'n': I, 'text': S, 'style': S, 'doc': DOC}, ['n', 'text'])
def writer_set_paragraph(n, text, style='', doc=''):
    d = _doc(doc, 'Writer')
    ps = _paras(d)
    n = int(n)
    if not 1 <= n <= len(ps):
        raise ToolError(f'The document has {len(ps)} paragraphs.')
    p = ps[n - 1]
    if p.supportsService('com.sun.star.text.TextTable'):
        raise ToolError(f'Paragraph {n} is a table.')
    if text == '' and len(ps) > 1:
        c = d.Text.createTextCursorByRange(p.Start)
        c.gotoEndOfParagraph(True)
        if n < len(ps):
            c.goRight(1, True)
        else:
            c2 = d.Text.createTextCursorByRange(ps[n - 2].End)
            c2.gotoRange(p.End, True)
            c = c2
        c.String = ''
        return f'Removed paragraph {n}. Ctrl+Z undoes it.'
    p.String = text
    if style:
        _set_style(p, style, d)
    return f'Changed paragraph {n}. Ctrl+Z undoes it.'


@srv.tool('Find and replace text everywhere in a Writer document.', {'find': S, 'replace': S, 'doc': DOC}, ['find', 'replace'])
def writer_replace(find, replace, doc=''):
    d = _doc(doc, 'Writer')
    rd = d.createReplaceDescriptor()
    rd.SearchString, rd.ReplaceString = find, replace
    n = d.replaceAll(rd)
    return f'Replaced {n} time{"s" * (n != 1)}.' if n else f'"{find}" is not in the document.'


@srv.tool('Set the style of paragraphs first..last in Writer, e.g. "Heading 1", "Heading 2", "Title", "List Bullet", '
          '"Default Paragraph Style". bold/italic optional.',
          {'first': I, 'last': I, 'style': S, 'bold': {'type': 'boolean'}, 'italic': {'type': 'boolean'}, 'doc': DOC}, ['first'])
def writer_style(first, last=0, style='', bold=None, italic=None, doc=''):
    from com.sun.star.awt.FontWeight import BOLD, NORMAL
    from com.sun.star.awt.FontSlant import ITALIC, NONE
    d = _doc(doc, 'Writer')
    ps = _paras(d)
    first, last = int(first), int(last or first)
    if not 1 <= first <= last <= len(ps):
        raise ToolError(f'The document has {len(ps)} paragraphs.')
    for p in ps[first - 1:last]:
        if p.supportsService('com.sun.star.text.TextTable'):
            continue
        if style:
            _set_style(p, style, d)
        if bold is not None:
            p.CharWeight = BOLD if bold else NORMAL
        if italic is not None:
            p.CharPosture = ITALIC if italic else NONE
    return f'Styled paragraph{"s" if last > first else ""} {first}{f"-{last}" if last > first else ""}.'


# ----- Calc -----
def _sheet(d, sheet):
    sh = d.Sheets
    if sheet not in (None, ''):
        if str(sheet).isdigit() and 1 <= int(sheet) <= sh.Count:
            return sh.getByIndex(int(sheet) - 1)
        if sh.hasByName(str(sheet)):
            return sh.getByName(str(sheet))
        raise ToolError(f'No sheet "{sheet}". Sheets: ' + ', '.join(sh.ElementNames))
    return d.CurrentController.ActiveSheet


def _col(n):
    s = ''
    n += 1
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


@srv.tool('Read a Calc spreadsheet: the used cells (or a range like "A1:D20") as rows; formulas are shown with their result.',
          {'range': S, 'sheet': S, 'doc': DOC})
def calc_read(range='', sheet='', doc=''):
    d = _doc(doc, 'Calc')
    sh = _sheet(d, sheet)
    if range:
        r = sh.getCellRangeByName(range)
    else:
        c = sh.createCursor()
        c.gotoEndOfUsedArea(False)
        a = c.RangeAddress
        if a.EndColumn == 0 and a.EndRow == 0 and sh.getCellByPosition(0, 0).Type.value == 'EMPTY':
            return f'Sheet "{sh.Name}" is empty. Sheets: {", ".join(d.Sheets.ElementNames)}'
        r = sh.getCellRangeByPosition(0, 0, min(a.EndColumn, 25), min(a.EndRow, 199))
    a = r.RangeAddress
    rows = []
    for y in builtins.range(a.StartRow, a.EndRow + 1):
        cells = []
        for x in builtins.range(a.StartColumn, a.EndColumn + 1):
            cell = sh.getCellByPosition(x, y)
            f = cell.Formula
            v = cell.String
            cells.append(f'{v} [{f}]' if f.startswith('=') else v)
        rows.append(f'{y + 1}: ' + ' | '.join(cells))
    head = '   ' + ' | '.join(_col(x) for x in builtins.range(a.StartColumn, a.EndColumn + 1))
    body = head + '\n' + '\n'.join(rows)
    return f'"{d.Title}", sheet "{sh.Name}":\n' + body[:7000] + ('\n… (cut)' if len(body) > 7000 else '')


@srv.tool('Write into a Calc spreadsheet starting at a cell (e.g. "A1"): rows is a list of rows, each a list of values. '
          'Text that starts with "=" is a formula (e.g. "=SUM(B2:B9)"). Numbers are stored as numbers.',
          {'start': S, 'rows': {'type': 'array', 'items': {'type': 'array', 'items': {}}}, 'sheet': S, 'doc': DOC}, ['start', 'rows'])
def calc_write(start, rows, sheet='', doc=''):
    d = _doc(doc, 'Calc')
    sh = _sheet(d, sheet)
    if isinstance(rows, str):
        import json
        try:
            rows = json.loads(rows)
        except ValueError:
            rows = [[rows]]
    if rows and not isinstance(rows[0], list):
        rows = [rows]
    a = sh.getCellRangeByName(start).RangeAddress
    n = 0
    for dy, row in enumerate(rows):
        for dx, v in enumerate(row):
            cell = sh.getCellByPosition(a.StartColumn + dx, a.StartRow + dy)
            if isinstance(v, bool):
                cell.String = str(v)
            elif isinstance(v, (int, float)):
                cell.Value = v
            elif v is None:
                continue
            else:
                s = str(v)
                if s.startswith('='):
                    cell.Formula = s
                elif re.fullmatch(r'-?\d+(?:\.\d+)?', s.strip()):
                    cell.Value = float(s)
                else:
                    cell.String = s
            n += 1
    end = f'{_col(a.StartColumn + max(len(r) for r in rows) - 1)}{a.StartRow + len(rows)}' if rows else start
    if rows:
        try:                                         # wide enough to read every value (names were cut off)
            sh.getCellRangeByPosition(a.StartColumn, a.StartRow, a.StartColumn + max(len(r) for r in rows) - 1,
                                      a.StartRow + len(rows) - 1).Columns.OptimalWidth = True
        except Exception:
            pass
    return f'Wrote {n} cells ({start.upper()}:{end}) in sheet "{sh.Name}". Ctrl+Z undoes it.'


@srv.tool('Add a new sheet to a Calc spreadsheet.', {'name': S, 'doc': DOC}, ['name'])
def calc_add_sheet(name, doc=''):
    d = _doc(doc, 'Calc')
    if d.Sheets.hasByName(name):
        raise ToolError(f'A sheet called "{name}" exists.')
    d.Sheets.insertNewByName(name, d.Sheets.Count)
    return f'Added sheet "{name}".'


# ----- Impress -----
@srv.tool('Add a slide to an Impress presentation with a title and body text (one bullet per line). '
          'title_slide = the opening slide: big centred title, body as its subtitle.',
          {'title': S, 'body': S, 'title_slide': {'type': 'boolean'}, 'doc': DOC}, ['title'])
def impress_add_slide(title, body='', title_slide=False, doc=''):
    d = _doc(doc, 'Impress')
    pages = d.DrawPages
    first = pages.getByIndex(0)
    reuse = pages.Count == 1 and all(not getattr(first.getByIndex(i), 'String', '') for i in range(first.Count))
    page = first if reuse else pages.insertNewByIndex(pages.Count - 1)
    page.Layout = 0 if title_slide else 1     # title slide / title + content
    shapes = [page.getByIndex(i) for i in range(page.Count)]
    tshape = next((s for s in shapes if 'TitleText' in s.ShapeType), None)
    bshape = next((s for s in shapes if 'Outliner' in s.ShapeType or 'Subtitle' in s.ShapeType), None)
    if tshape is not None:
        tshape.String = title
        if title_slide:              # the opening slide: title in the middle
            W, H = page.Width, page.Height
            tshape.Position = uno.createUnoStruct('com.sun.star.awt.Point', int(W * 0.08), int(H * (0.30 if body else 0.36)))
            tshape.Size = uno.createUnoStruct('com.sun.star.awt.Size', int(W * 0.84), int(H * 0.26))
    if bshape is not None and body:
        bshape.String = body
    elif bshape is not None:
        page.remove(bshape)          # no empty "Click to add Text" box left behind
    return f'Slide {pages.Count if not reuse else 1} added: "{title}".'


@srv.tool('Read an Impress presentation: the text of every slide.', {'doc': DOC})
def impress_read(doc=''):
    d = _doc(doc, 'Impress')
    out = []
    for i in range(d.DrawPages.Count):
        p = d.DrawPages.getByIndex(i)
        texts = [getattr(p.getByIndex(j), 'String', '') for j in range(p.Count)]
        out.append(f'Slide {i + 1}: ' + ' / '.join(t.replace('\n', '; ') for t in texts if t))
    return '\n'.join(out)


# ----- Calc: values, charts, formatting, colour rules, dropdowns -----
COLORS = {'green': 0xC8E6C9, 'red': 0xF8C4C4, 'yellow': 0xFFF1B8, 'blue': 0xC9DDF8, 'orange': 0xFFD8B0, 'grey': 0xE3E3E3,
          'gray': 0xE3E3E3, 'purple': 0xE1D2F5, 'pink': 0xF9D0E3, 'teal': 0xC4ECE7, 'black': 0x111111, 'white': 0xFFFFFF,
          'dark green': 0x2E7D32, 'dark red': 0xC62828, 'dark blue': 0x1565C0}


def _color(c):
    if c in (None, ''):
        return None
    if isinstance(c, int):
        return c
    t = str(c).strip().lower()
    if t in COLORS:
        return COLORS[t]
    m = re.fullmatch(r'#?([0-9a-f]{6})', t)
    if m:
        return int(m.group(1), 16)
    raise ToolError(f'Unknown colour "{c}". Use a name ({", ".join(sorted(k for k in COLORS if " " not in k))}) or #RRGGBB.')


def _range(sh, name):
    try:
        return sh.getCellRangeByName(str(name).replace('$', '').upper())
    except Exception:
        raise ToolError(f'"{name}" is not a cell range like "A1:D10".')


@srv.tool('Read the values of a Calc range as JSON rows (numbers stay numbers), e.g. for a chart preview.',
          {'range': S, 'sheet': S, 'doc': DOC}, ['range'])
def calc_values(range, sheet='', doc=''):
    import json
    d = _doc(doc, 'Calc')
    r = _range(_sheet(d, sheet), range)
    return json.dumps({'rows': [list(row) for row in r.DataArray]})


CHARTS = {'column': ('BarDiagram', False), 'bar': ('BarDiagram', True), 'line': ('LineDiagram', None),
          'pie': ('PieDiagram', None), 'donut': ('DonutDiagram', None), 'area': ('AreaDiagram', None),
          'scatter': ('XYDiagram', None)}


@srv.tool('Make a chart in Calc from a range of data, e.g. "A1:B8" (first row = headings, first column = labels). '
          'Label and number columns that are apart go comma-separated: "A1:A8,F1:F8" (labels first). '
          'type: column (default), bar, line, pie, donut, area, scatter. anchor = the cell where its top-left corner goes '
          '(default: right of the data).',
          {'range': S, 'type': {'type': 'string', 'enum': list(CHARTS)}, 'title': S, 'anchor': S, 'sheet': S, 'doc': DOC},
          ['range'])
def calc_chart(range, type='column', title='', anchor='', sheet='', doc=''):
    d = _doc(doc, 'Calc')
    sh = _sheet(d, sheet)
    addrs = [_range(sh, part.strip()).RangeAddress for part in str(range).split(',') if part.strip()]
    if not addrs:
        raise ToolError('Give the data range, e.g. "A1:B8".')
    a = addrs[0]
    if a.EndRow == a.StartRow:
        raise ToolError('A chart needs at least two rows (headings + data).')
    if len(addrs) == 1 and a.EndColumn - a.StartColumn >= 2:
        # a whole table: chart the label column against its number columns only (text columns like "Owner" or
        # "Status" would turn into nonsense series)
        def numeric(col):
            vals = [sh.getCellByPosition(col, y) for y in builtins.range(a.StartRow + 1, a.EndRow + 1)]
            return any(v.Type.value in ('VALUE', 'FORMULA') and v.getError() == 0 and v.String.strip() != '' and
                       v.Type.value != 'TEXT' for v in vals)
        nums = [c for c in builtins.range(a.StartColumn + 1, a.EndColumn + 1) if numeric(c)]
        if nums:
            def col_addr(c):
                x = uno.createUnoStruct('com.sun.star.table.CellRangeAddress')
                x.Sheet, x.StartColumn, x.EndColumn, x.StartRow, x.EndRow = a.Sheet, c, c, a.StartRow, a.EndRow
                return x
            addrs = [col_addr(a.StartColumn)] + [col_addr(c) for c in nums]
    right = max(x.EndColumn for x in addrs)
    if anchor:
        pos = _range(sh, anchor).getCellByPosition(0, 0).Position
    else:
        pos = sh.getCellByPosition(right + 2, a.StartRow).Position
    kind, vertical = CHARTS.get((type or 'column').lower(), CHARTS['column'])
    charts = sh.Charts
    n = 1
    while charts.hasByName(f'Lumi chart {n}'):
        n += 1
    name = f'Lumi chart {n}'
    rect = uno.createUnoStruct('com.sun.star.awt.Rectangle', pos.X, pos.Y, 16000, 9000)
    first_col_text = sh.getCellByPosition(a.StartColumn, a.StartRow + 1).Type.value == 'TEXT'
    charts.addNewByName(name, rect, tuple(addrs), True, bool(first_col_text))
    ch = charts.getByName(name).EmbeddedObject
    diag = ch.createInstance(f'com.sun.star.chart.{kind}')
    ch.setDiagram(diag)
    try:
        ch.Diagram.DataRowSource = uno.Enum('com.sun.star.chart.ChartDataRowSource', 'COLUMNS')
    except Exception:
        pass
    if vertical is not None:
        ch.Diagram.Vertical = vertical
    if title:
        ch.HasMainTitle = True
        ch.Title.String = title
    if kind in ('PieDiagram', 'DonutDiagram'):
        ch.HasLegend = True
    return f'Made a {type or "column"} chart "{title or name}" from {range.upper()} in sheet "{sh.Name}". Ctrl+Z undoes it.'


@srv.tool('Format a Calc range: background / color (names like green, red, yellow, blue, grey or #RRGGBB), bold, '
          'number_format (a code like "#,##0.00", "0%", "DD/MM/YYYY"), fit = widen the columns to their text.',
          {'range': S, 'background': S, 'color': S, 'bold': {'type': 'boolean'}, 'number_format': S,
           'fit': {'type': 'boolean'}, 'sheet': S, 'doc': DOC}, ['range'])
def calc_format(range, background='', color='', bold=None, number_format='', fit=None, sheet='', doc=''):
    from com.sun.star.awt.FontWeight import BOLD, NORMAL
    d = _doc(doc, 'Calc')
    sh = _sheet(d, sheet)
    r = _range(sh, range)
    bg, fg = _color(background), _color(color)
    if bg is not None:
        r.CellBackColor = bg
    if fg is not None:
        r.CharColor = fg
    if bold is not None:
        r.CharWeight = BOLD if bold else NORMAL
    if number_format:
        nf = d.NumberFormats
        loc = uno.createUnoStruct('com.sun.star.lang.Locale')
        key = nf.queryKey(number_format, loc, False)
        if key == -1:
            try:
                key = nf.addNew(number_format, loc)
            except Exception:
                raise ToolError(f'"{number_format}" is not a number format code.')
        r.NumberFormat = key
    if fit:
        r.Columns.OptimalWidth = True
    return f'Formatted {range.upper()}.'


OPS = {'equal': 'EQUAL', 'not_equal': 'NOT_EQUAL', 'greater': 'GREATER', 'less': 'LESS',
       'greater_equal': 'GREATER_EQUAL', 'less_equal': 'LESS_EQUAL'}


@srv.tool('Colour coding in Calc that follows the values (conditional formatting): rules is a list of '
          '{"value": "Live", "color": "green"} (op optional: equal (default), not_equal, greater, less, greater_equal, '
          'less_equal). A cell is coloured while its value matches.',
          {'range': S, 'rules': {'type': 'array', 'items': {'type': 'object', 'properties': {
              'value': {}, 'color': S, 'op': {'type': 'string', 'enum': list(OPS)}}}}, 'sheet': S, 'doc': DOC},
          ['range', 'rules'])
def calc_color_rules(range, rules, sheet='', doc=''):
    d = _doc(doc, 'Calc')
    r = _range(_sheet(d, sheet), range)
    styles = d.StyleFamilies.getByName('CellStyles')
    cf = r.ConditionalFormat
    n = 0
    for rule in rules or []:
        col = _color(rule.get('color'))
        if col is None:
            continue
        name = f'Lumi {col:06X}'
        if not styles.hasByName(name):
            st = d.createInstance('com.sun.star.style.CellStyle')
            styles.insertByName(name, st)
            st.CellBackColor = col
            dark = (col >> 16) * 0.3 + ((col >> 8) & 255) * 0.59 + (col & 255) * 0.11 < 110
            st.CharColor = 0xFFFFFF if dark else 0x111111
        v = rule.get('value', '')
        f1 = str(v) if isinstance(v, (int, float)) or re.fullmatch(r'-?\d+(?:\.\d+)?', str(v)) else '"' + str(v).replace('"', '""') + '"'
        op = uno.Enum('com.sun.star.sheet.ConditionOperator', OPS.get(rule.get('op') or 'equal', 'EQUAL'))
        cf.addNew((_prop('Operator', op), _prop('Formula1', f1), _prop('StyleName', name)))
        n += 1
    if not n:
        raise ToolError('No usable rules (each needs a value and a colour).')
    r.ConditionalFormat = cf
    return f'Added {n} colour rule{"s" * (n != 1)} to {range.upper()}.'


@srv.tool('Add a dropdown list to Calc cells (data validation): options = the choices, e.g. ["To do", "Doing", "Done"].',
          {'range': S, 'options': {'type': 'array', 'items': S}, 'sheet': S, 'doc': DOC}, ['range', 'options'])
def calc_dropdown(range, options, sheet='', doc=''):
    d = _doc(doc, 'Calc')
    r = _range(_sheet(d, sheet), range)
    if isinstance(options, str):
        options = [o.strip() for o in re.split(r'[,;]', options) if o.strip()]
    if not options:
        raise ToolError('A dropdown needs at least one option.')
    v = r.Validation
    v.Type = uno.Enum('com.sun.star.sheet.ValidationType', 'LIST')
    v.ShowList = 1
    v.Formula1 = ';'.join('"' + str(o).replace('"', '""') + '"' for o in options)
    r.Validation = v
    return f'Dropdown with {len(options)} choices on {range.upper()}.'


# ----- pictures in Writer and Impress -----
def _graphic(path):
    p = F._resolve(path)
    _desktop()
    gp = _rctx.ServiceManager.createInstanceWithContext('com.sun.star.graphic.GraphicProvider', _rctx)
    g = gp.queryGraphic((_prop('URL', _url(p)),))
    if g is None:
        raise ToolError(f'{F._short(p)} is not a picture LibreOffice can read.')
    px = g.SizePixel
    return g, (px.Width or 1), (px.Height or 1)


@srv.tool('Put a picture into a Writer document, centred on its own line: where = end (default) or after:N '
          '(after paragraph N). width_cm optional (default 15). caption optional (a line under it).',
          {'path': S, 'where': S, 'width_cm': {'type': 'number'}, 'caption': S, 'doc': DOC}, ['path'])
def writer_insert_image(path, where='end', width_cm=15, caption='', doc=''):
    from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK
    from com.sun.star.text.TextContentAnchorType import AS_CHARACTER
    from com.sun.star.style.ParagraphAdjust import CENTER
    d = _doc(doc, 'Writer')
    g, pw, ph = _graphic(path)
    T = d.Text
    w = (where or 'end').strip().lower()
    if w.startswith('after'):
        n = int(re.sub(r'\D', '', w) or 0)
        ps = _paras(d)
        if not 1 <= n <= len(ps):
            raise ToolError(f'The document has {len(ps)} paragraphs.')
        c = T.createTextCursorByRange(ps[n - 1].End)
        T.insertControlCharacter(c, PARAGRAPH_BREAK, False)
    else:
        c = T.createTextCursorByRange(T.End)
        if _paras(d)[-1].String != '':
            T.insertControlCharacter(c, PARAGRAPH_BREAK, False)
    c.ParaAdjust = CENTER
    o = d.createInstance('com.sun.star.text.TextGraphicObject')
    o.Graphic = g
    o.AnchorType = AS_CHARACTER
    wid = int(float(width_cm or 15) * 1000)
    o.Width, o.Height = wid, int(wid * ph / pw)
    T.insertTextContent(c, o, False)
    if caption:
        T.insertControlCharacter(c, PARAGRAPH_BREAK, False)
        c.ParaAdjust = CENTER
        T.insertString(c, caption, False)
    if not w.startswith('after'):            # close the picture's line, so the next text starts below it
        T.insertControlCharacter(c, PARAGRAPH_BREAK, False)
        try:
            c.setPropertyToDefault('ParaAdjust')
        except Exception:
            pass
    return f'Put {F._short(F._resolve(path))} into "{d.Title}". Ctrl+Z undoes it.'


def _place_image(d, page, path, box):
    g, pw, ph = _graphic(path)
    x, y, w, h = box
    if w / h > pw / ph:
        nw, nh = int(h * pw / ph), h
    else:
        nw, nh = w, int(w * ph / pw)
    s = d.createInstance('com.sun.star.drawing.GraphicObjectShape')
    page.add(s)
    s.Graphic = g
    s.Size = uno.createUnoStruct('com.sun.star.awt.Size', nw, nh)
    s.Position = uno.createUnoStruct('com.sun.star.awt.Point', x + (w - nw) // 2, y + (h - nh) // 2)
    return s


@srv.tool('Add a picture to slide N of an Impress presentation (0 or empty = the last slide). It goes on the right half '
          'and the slide text moves to the left half.', {'path': S, 'slide': I, 'doc': DOC}, ['path'])
def impress_insert_image(path, slide=0, doc=''):
    d = _doc(doc, 'Impress')
    pages = d.DrawPages
    n = int(slide or 0) or pages.Count
    if not 1 <= n <= pages.Count:
        raise ToolError(f'The presentation has {pages.Count} slides.')
    page = pages.getByIndex(n - 1)
    W, H = page.Width, page.Height
    body = None
    for i in range(page.Count):
        sh = page.getByIndex(i)
        if 'Outliner' in sh.ShapeType or 'Subtitle' in sh.ShapeType:
            body = sh
    top = int(H * 0.26)
    if body is not None:
        body.Position = uno.createUnoStruct('com.sun.star.awt.Point', int(W * 0.05), top)
        body.Size = uno.createUnoStruct('com.sun.star.awt.Size', int(W * 0.45), int(H * 0.66))
    _place_image(d, page, path, (int(W * 0.53), top, int(W * 0.42), int(H * 0.66)))
    return f'Picture added to slide {n}. Ctrl+Z undoes it.'


THEMES = {'light': (0xFFFFFF, 0x111111, 0x3A3A3A), 'dark': (0x111111, 0xFFFFFF, 0xCFCFCF),
          'monochrome': (0xF2F2F2, 0x000000, 0x4A4A4A)}


@srv.tool('Colour every slide of an Impress presentation: theme = light, dark or monochrome.',
          {'theme': {'type': 'string', 'enum': list(THEMES)}, 'doc': DOC}, ['theme'])
def impress_theme(theme, doc=''):
    d = _doc(doc, 'Impress')
    bg, title, text = THEMES.get((theme or 'light').lower(), THEMES['light'])
    from com.sun.star.drawing.FillStyle import SOLID
    for i in range(d.DrawPages.Count):
        page = d.DrawPages.getByIndex(i)
        b = d.createInstance('com.sun.star.drawing.Background')
        b.FillStyle = SOLID
        b.FillColor = bg
        page.Background = b
        for j in range(page.Count):
            sh = page.getByIndex(j)
            if hasattr(sh, 'String') and 'Graphic' not in sh.ShapeType:
                try:
                    sh.CharColor = title if 'TitleText' in sh.ShapeType else text
                except Exception:
                    pass
    return f'{theme.title()} theme on {d.DrawPages.Count} slides.'



# ----- Writer: the selection, tables -----
def _sel_range(d):
    sel = d.CurrentController.getSelection()
    try:
        if sel.supportsService('com.sun.star.text.TextRanges') and sel.getCount() > 0:
            return sel.getByIndex(0)
    except Exception:
        pass
    return None


@srv.tool('The text selected in a Writer document right now (empty if nothing is selected).', {'doc': DOC})
def writer_selection(doc=''):
    import json
    d = _doc(doc, 'Writer')
    r = _sel_range(d)
    return json.dumps({'text': r.String if r is not None else ''})


@srv.tool('Replace the selected text in a Writer document. expect = the text you read with writer_selection: if the '
          'selection changed since, nothing is replaced.', {'text': S, 'expect': S, 'doc': DOC}, ['text'])
def writer_replace_selection(text, expect='', doc=''):
    d = _doc(doc, 'Writer')
    r = _sel_range(d)
    if r is None or not r.String:
        raise ToolError('Nothing is selected in the document any more.')
    if expect and r.String.replace('\r', '') != expect.replace('\r', ''):
        raise ToolError('The selection changed since it was read; nothing was replaced.')
    T = r.getText()
    c = T.createTextCursorByRange(r)
    c.String = ''
    _insert_paras(T, c, re.sub(r'\n\s*\n+', '\n', text.strip()))
    return f'Replaced the selection in "{d.Title}". Ctrl+Z undoes it.'


@srv.tool('Put a table into a Writer document: rows is a list of rows (the first row = the headings). where = end '
          '(default). caption optional (a line under it).',
          {'rows': {'type': 'array', 'items': {'type': 'array', 'items': {}}}, 'where': S, 'caption': S, 'doc': DOC},
          ['rows'])
def writer_insert_table(rows, where='end', caption='', doc=''):
    from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK
    from com.sun.star.awt.FontWeight import BOLD
    d = _doc(doc, 'Writer')
    rows = [[('' if v is None else str(v)) for v in (r if isinstance(r, list) else [r])] for r in rows or []]
    rows = [r for r in rows if any(x.strip() for x in r)]
    if len(rows) < 2:
        raise ToolError('A table needs a heading row and at least one row.')
    ncol = max(len(r) for r in rows)
    rows = [r + [''] * (ncol - len(r)) for r in rows]
    T = d.Text
    c = T.createTextCursorByRange(T.End)
    if _paras(d)[-1].String != '':
        T.insertControlCharacter(c, PARAGRAPH_BREAK, False)
    t = d.createInstance('com.sun.star.text.TextTable')
    t.initialize(len(rows), ncol)
    T.insertTextContent(c, t, False)
    for y, r in enumerate(rows):
        for x, v in enumerate(r):
            cell = t.getCellByPosition(x, y)
            cell.setString(v)
            if y == 0:
                cc = cell.createTextCursor()
                cc.gotoEnd(True)
                cc.CharWeight = BOLD
                cell.BackColor = 0xE9E9E9
    c = T.createTextCursorByRange(T.End)
    if caption:
        from com.sun.star.style.ParagraphAdjust import CENTER
        c.ParaAdjust = CENTER
        T.insertString(c, caption, False)
        T.insertControlCharacter(c, PARAGRAPH_BREAK, False)
        try:
            c.setPropertyToDefault('ParaAdjust')
        except Exception:
            pass
    return f'Put a {len(rows)}×{ncol} table into "{d.Title}". Ctrl+Z undoes it.'

# ----- saving -----
FILTERS = {'.odt': 'writer8', '.docx': 'MS Word 2007 XML', '.doc': 'MS Word 97', '.ods': 'calc8', '.xlsx': 'Calc MS Excel 2007 XML',
           '.csv': 'Text - txt - csv (StarCalc)', '.odp': 'impress8', '.pptx': 'Impress MS PowerPoint 2007 XML', '.txt': 'Text'}
PDF = {'Writer': 'writer_pdf_Export', 'Calc': 'calc_pdf_Export', 'Impress': 'impress_pdf_Export', 'Draw': 'draw_pdf_Export'}


@srv.tool('Save a LibreOffice document. With path: save as a NEW file (e.g. "Documents/report.docx", ".pdf" exports a PDF; '
          'never replaces an existing file). Without path: save it to its own file (a backup is kept), or to Documents '
          'if it was never saved. copy=true: write a copy and leave the open document as it is.',
          {'path': S, 'copy': {'type': 'boolean'}, 'doc': DOC})
def office_save(path='', copy=False, doc=''):
    d = _doc(doc)
    k = _kind(d)
    if not path and d.URL:
        p = uno.fileUrlToSystemPath(d.URL)
        if os.path.exists(p) and F._inside(p):
            F._backup(p)
        d.store()
        return f'Saved {F._short(p)}.'
    if not path:
        path = os.path.join('Documents', re.sub(r'[^\w\- ]+', '', d.Title).strip() or 'Untitled')
    p = F._resolve(path, must_exist=False)
    ext = os.path.splitext(p)[1].lower()
    if not ext:
        ext = {'Writer': '.odt', 'Calc': '.ods', 'Impress': '.odp'}.get(k, '.odt')
        p += ext
    if os.path.exists(p):
        raise ToolError(f'{F._short(p)} already exists; I never overwrite files. Pick another name.')
    os.makedirs(os.path.dirname(p), exist_ok=True)
    if ext == '.pdf':
        d.storeToURL(_url(p), (_prop('FilterName', PDF.get(k, 'writer_pdf_Export')),))
        return f'Exported {F._short(p)}.'
    flt = FILTERS.get(ext)
    if not flt:
        raise ToolError(f'I can not save as {ext}.')
    if copy:
        d.storeToURL(_url(p), (_prop('FilterName', flt),))
        return f'Saved a copy as {F._short(p)}.'
    d.storeAsURL(_url(p), (_prop('FilterName', flt),))
    return f'Saved as {F._short(p)}.'


if __name__ == '__main__':
    srv.run()

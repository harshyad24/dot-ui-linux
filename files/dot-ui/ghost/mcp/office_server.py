#!/usr/bin/env python3
"""MCP server: LibreOffice (Writer, Calc, Impress) through UNO, LibreOffice's own remote-control API.

Works on the documents that are OPEN in LibreOffice, live (also unsaved ones), so every change shows at once and
Ctrl+Z undoes it. If LibreOffice runs without the connection, one `soffice --accept=...` call switches it on
(a local pipe, only this user can reach it). Saving: a new file never replaces one that exists; saving a file
onto itself keeps a backup first. Nothing is ever deleted.
"""
import builtins, os, re, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(1, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))   # ghost/: kb (the LibreOffice reference)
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
        r = _range(sh, range)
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
def calc_write(start, rows, sheet='', doc='', check=False):
    if isinstance(rows, str):
        import json
        try:
            rows = json.loads(rows)
        except ValueError:
            rows = [[rows]]
    if rows and not isinstance(rows[0], list):
        rows = [rows]
    # formulas made right for LibreOffice first (Excel commas and Sheet!A1, unknown functions refused)
    rows = [[_fix_formula(_semis(v.strip())) if isinstance(v, str) and v.strip().startswith('=') else v for v in r]
            if isinstance(r, list) else r for r in rows]
    if not re.fullmatch(r'\$?[A-Za-z]{1,3}\$?\d+', str(start).strip()):
        raise ToolError(f'start must be one cell like "A1", not "{start}".')
    if check:
        return 'OK'
    d = _doc(doc, 'Calc')
    sh = _sheet(d, sheet)
    a = sh.getCellRangeByName(start).RangeAddress
    n = 0
    if rows and all(isinstance(r, list) for r in rows) and not any(v is None for r in rows for v in r):
        cells = []
        for dy, row in enumerate(rows):
            for dx, v in enumerate(row):
                if isinstance(v, bool):
                    v = str(v)
                elif isinstance(v, str) and not v.startswith('=') and re.fullmatch(r'-?\d+(?:\.\d+)?', v.strip()):
                    v = float(v)
                cells.append((a.StartColumn + dx, a.StartRow + dy, v))
        with _undo(d, 'Lumi table'):
            _write_cells(d, sh, cells, (a.StartColumn, a.StartRow))
            n = len(cells)
            try:
                sh.getCellRangeByPosition(a.StartColumn, a.StartRow, a.StartColumn + max(len(r) for r in rows) - 1,
                                          a.StartRow + len(rows) - 1).Columns.OptimalWidth = True
            except Exception:
                pass
        end = f'{_col(a.StartColumn + max(len(r) for r in rows) - 1)}{a.StartRow + len(rows)}'
        errs = [f'{_col(x)}{y + 1}' for x, y, v in cells if isinstance(v, str) and v.startswith('=') and sh.getCellByPosition(x, y).getError()]
        return (f'Wrote {n} cells ({start.upper()}:{end}) in sheet "{sh.Name}". Ctrl+Z undoes it.\n'
                f'Checked: {sum(1 for c in cells if isinstance(c[2], str) and c[2].startswith("="))} formulas, '
                + (f'errors in {", ".join(errs[:6])}.' if errs else 'no errors.'))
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
        if _last_row(d.Sheets.getByName(name)) <= 1 and d.Sheets.getByName(name).getCellByPosition(0, 0).Type.value == 'EMPTY':
            return f'Sheet "{name}" is there (empty).'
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


# every CSS colour name (lightgray, salmon, navy…); the short names above stay pale highlight fills
CSS = {'aliceblue': 0xF0F8FF, 'antiquewhite': 0xFAEBD7, 'aqua': 0x00FFFF, 'aquamarine': 0x7FFFD4, 'azure': 0xF0FFFF,
       'beige': 0xF5F5DC, 'bisque': 0xFFE4C4, 'blanchedalmond': 0xFFEBCD, 'blueviolet': 0x8A2BE2, 'brown': 0xA52A2A,
       'burlywood': 0xDEB887, 'cadetblue': 0x5F9EA0, 'chartreuse': 0x7FFF00, 'chocolate': 0xD2691E,
       'coral': 0xFF7F50, 'cornflowerblue': 0x6495ED, 'cornsilk': 0xFFF8DC, 'crimson': 0xDC143C, 'cyan': 0x00FFFF,
       'darkblue': 0x00008B, 'darkcyan': 0x008B8B, 'darkgoldenrod': 0xB8860B, 'darkgray': 0xA9A9A9,
       'darkgreen': 0x006400, 'darkgrey': 0xA9A9A9, 'darkkhaki': 0xBDB76B, 'darkmagenta': 0x8B008B,
       'darkolivegreen': 0x556B2F, 'darkorange': 0xFF8C00, 'darkorchid': 0x9932CC, 'darkred': 0x8B0000,
       'darksalmon': 0xE9967A, 'darkseagreen': 0x8FBC8F, 'darkslateblue': 0x483D8B, 'darkslategray': 0x2F4F4F,
       'darkslategrey': 0x2F4F4F, 'darkturquoise': 0x00CED1, 'darkviolet': 0x9400D3, 'deeppink': 0xFF1493,
       'deepskyblue': 0x00BFFF, 'dimgray': 0x696969, 'dimgrey': 0x696969, 'dodgerblue': 0x1E90FF,
       'firebrick': 0xB22222, 'floralwhite': 0xFFFAF0, 'forestgreen': 0x228B22, 'fuchsia': 0xFF00FF,
       'gainsboro': 0xDCDCDC, 'ghostwhite': 0xF8F8FF, 'gold': 0xFFD700, 'goldenrod': 0xDAA520,
       'greenyellow': 0xADFF2F, 'honeydew': 0xF0FFF0, 'hotpink': 0xFF69B4, 'indianred': 0xCD5C5C, 'indigo': 0x4B0082,
       'ivory': 0xFFFFF0, 'khaki': 0xF0E68C, 'lavender': 0xE6E6FA, 'lavenderblush': 0xFFF0F5, 'lawngreen': 0x7CFC00,
       'lemonchiffon': 0xFFFACD, 'lightblue': 0xADD8E6, 'lightcoral': 0xF08080, 'lightcyan': 0xE0FFFF,
       'lightgoldenrodyellow': 0xFAFAD2, 'lightgray': 0xD3D3D3, 'lightgreen': 0x90EE90, 'lightgrey': 0xD3D3D3,
       'lightpink': 0xFFB6C1, 'lightsalmon': 0xFFA07A, 'lightseagreen': 0x20B2AA, 'lightskyblue': 0x87CEFA,
       'lightslategray': 0x778899, 'lightslategrey': 0x778899, 'lightsteelblue': 0xB0C4DE, 'lightyellow': 0xFFFFE0,
       'lime': 0x00FF00, 'limegreen': 0x32CD32, 'linen': 0xFAF0E6, 'magenta': 0xFF00FF, 'maroon': 0x800000,
       'mediumaquamarine': 0x66CDAA, 'mediumblue': 0x0000CD, 'mediumorchid': 0xBA55D3, 'mediumpurple': 0x9370DB,
       'mediumseagreen': 0x3CB371, 'mediumslateblue': 0x7B68EE, 'mediumspringgreen': 0x00FA9A,
       'mediumturquoise': 0x48D1CC, 'mediumvioletred': 0xC71585, 'midnightblue': 0x191970, 'mintcream': 0xF5FFFA,
       'mistyrose': 0xFFE4E1, 'moccasin': 0xFFE4B5, 'navajowhite': 0xFFDEAD, 'navy': 0x000080, 'oldlace': 0xFDF5E6,
       'olive': 0x808000, 'olivedrab': 0x6B8E23, 'orangered': 0xFF4500, 'orchid': 0xDA70D6,
       'palegoldenrod': 0xEEE8AA, 'palegreen': 0x98FB98, 'paleturquoise': 0xAFEEEE, 'palevioletred': 0xDB7093,
       'papayawhip': 0xFFEFD5, 'peachpuff': 0xFFDAB9, 'peru': 0xCD853F, 'plum': 0xDDA0DD, 'powderblue': 0xB0E0E6,
       'rebeccapurple': 0x663399, 'rosybrown': 0xBC8F8F, 'royalblue': 0x4169E1, 'saddlebrown': 0x8B4513,
       'salmon': 0xFA8072, 'sandybrown': 0xF4A460, 'seagreen': 0x2E8B57, 'seashell': 0xFFF5EE, 'sienna': 0xA0522D,
       'silver': 0xC0C0C0, 'skyblue': 0x87CEEB, 'slateblue': 0x6A5ACD, 'slategray': 0x708090, 'slategrey': 0x708090,
       'snow': 0xFFFAFA, 'springgreen': 0x00FF7F, 'steelblue': 0x4682B4, 'tan': 0xD2B48C, 'thistle': 0xD8BFD8,
       'tomato': 0xFF6347, 'turquoise': 0x40E0D0, 'violet': 0xEE82EE, 'wheat': 0xF5DEB3, 'whitesmoke': 0xF5F5F5,
       'yellowgreen': 0x9ACD32}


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
    m = re.fullmatch(r'#?([0-9a-f])([0-9a-f])([0-9a-f])', t)            # #ddd
    if m:
        return int(''.join(ch * 2 for ch in m.groups()), 16)
    k = re.sub(r'[\s_-]+', '', t)                                      # "light gray", "light-grey"
    for name in (k, k.replace('grey', 'gray'), k.replace('gray', 'grey')):
        if name in CSS:
            return CSS[name]
        if name in COLORS:
            return COLORS[name]
    near = [n for n in CSS if k and (k in n or n in k)][:5]
    raise ToolError(f'Unknown colour "{c}". Use a colour name (e.g. {", ".join(near or ["lightgray", "lightyellow", "salmon", "navy"])}) or #RRGGBB.')


# Excel's fonts are not on Linux: the LibreOffice fonts with the same letter widths stand in for them
FONT_SUBS = {'calibri': ['Carlito', 'Lato', 'Liberation Sans'], 'cambria': ['Caladea', 'Liberation Serif'],
             'arial': ['Liberation Sans'], 'helvetica': ['Liberation Sans', 'Nimbus Sans'], 'times new roman': ['Liberation Serif'],
             'times': ['Liberation Serif'], 'courier new': ['Liberation Mono'], 'courier': ['Liberation Mono'],
             'aptos': ['Carlito', 'Lato', 'Ubuntu Sans'], 'segoe ui': ['Ubuntu Sans', 'Noto Sans'], 'verdana': ['DejaVu Sans'],
             'tahoma': ['DejaVu Sans'], 'georgia': ['Liberation Serif', 'Noto Serif'], 'consolas': ['Liberation Mono', 'Ubuntu Mono'],
             'arial narrow': ['Liberation Sans Narrow'], 'garamond': ['Liberation Serif'], 'century gothic': ['URW Gothic'],
             'book antiqua': ['P052'], 'palatino': ['P052'], 'bookman': ['URW Bookman'], 'roboto': ['Noto Sans', 'Ubuntu Sans'],
             'open sans': ['Noto Sans'], 'inter': ['Ubuntu Sans', 'Noto Sans'], 'comic sans ms': ['Ubuntu', 'Lato']}


def _font(name):
    """(family installed on this computer, note or '')."""
    from kb import lookup as KB
    fams = KB.fonts()
    low = {f.lower(): f for f in fams}
    t = str(name).strip().strip('"\'')
    if t.lower() in low:
        return low[t.lower()], ''
    for sub in FONT_SUBS.get(t.lower(), []):
        if sub.lower() in low:
            return low[sub.lower()], f'{t} is not on this computer: used {low[sub.lower()]}, the closest one installed'
    near = [f for f in fams if t.lower() in f.lower()][:4]
    raise ToolError(f'The font "{t}" is not installed. ' + (f'Close: {", ".join(near)}. ' if near else '') +
                    'Installed and good for sheets: Liberation Sans, Lato, Ubuntu Sans, Noto Sans, DejaVu Sans, Liberation Serif.')


ARRAY_FN = ('FILTER', 'SORT', 'SORTBY', 'UNIQUE', 'SEQUENCE', 'RANDARRAY', 'TEXTSPLIT', 'VSTACK', 'HSTACK', 'TAKE', 'DROP',
            'CHOOSECOLS', 'CHOOSEROWS', 'TOCOL', 'TOROW', 'WRAPROWS', 'WRAPCOLS', 'EXPAND')
NOT_IN_LO = {'LAMBDA': 'a helper column (calc_add_column) filled down', 'MAP': 'a helper column filled down',
             'REDUCE': 'a helper column, then SUM', 'SCAN': 'a running total =SUM($D$2:D2) filled down',
             'BYROW': 'a helper column filled down', 'BYCOL': 'one formula per column', 'MAKEARRAY': 'calc_write',
             'GROUPBY': 'calc_report (a live SUMIFS table)', 'PIVOTBY': 'calc_report (a live SUMIFS table)',
             'ARRAYTOTEXT': 'TEXTJOIN(", ";1;range)', 'VALUETOTEXT': 'TEXT(value;"0")', 'IMAGE': 'no picture-in-cell function',
             'STOCKHISTORY': 'nothing (no live data)', 'TRIMRANGE': 'an open range like D2:D (Lumi tools) or whole column D:D'}


def _lock_other_sheets(f):
    """In a column that is filled down, a range on ANOTHER sheet (a lookup table) must not slide:
    $Menu.A2:$Menu.A26 / $Menu.A2:A26 → $Menu.$A$2:$A$26. Ranges on the same sheet are left as written."""
    sheet = r"\$?(?:'(?:[^']|'')+'|[A-Za-z_][\w]*)\."
    pat = re.compile(r'(' + sheet + r')\$?([A-Z]{1,3})\$?(\d+):(?:' + sheet + r')?\$?([A-Z]{1,3})\$?(\d+)')
    parts = re.split(r'("[^"]*")', f)
    for i in range(0, len(parts), 2):
        parts[i] = pat.sub(lambda m: f'{m.group(1) if m.group(1).startswith("$") else "$" + m.group(1)}${m.group(2)}${m.group(3)}:${m.group(4)}${m.group(5)}', parts[i])
    return ''.join(parts)


def _fix_formula(f):
    """An Excel-style formula made right for LibreOffice, or a ToolError that says what to use instead.
    Fixes: 'Sheet'!A1 → $'Sheet'.A1, Sheet1!A1 → $Sheet1.A1. Refuses functions this LibreOffice does not have,
    and a bare array function (it would show only its first value here)."""
    from kb import lookup as KB
    parts = re.split(r'("[^"]*")', f)
    for i in range(0, len(parts), 2):
        p = parts[i]
        p = re.sub(r"'([^']+)'!", lambda m: "$'" + m.group(1) + "'.", p)
        p = re.sub(r'(?<![\w.$])([A-Za-z_][\w]*)!(?=\$?[A-Za-z]{1,3}\$?\d|\$?[A-Za-z]{1,3}:)', r'$\1.', p)
        parts[i] = p
        known = KB.function_names()
        for name in re.findall(r'(?<![\w.$])([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)*)\s*\(', p):
            u = name.upper()
            if u in NOT_IN_LO:
                raise ToolError(f'LibreOffice has no {u}(): use {NOT_IN_LO[u]}.')
            if known and u not in known:
                raise ToolError(f'"{name}" is not a LibreOffice function (look it up with calc_help).')
    f = ''.join(parts)
    m = re.match(r'^=\s*([A-Z.]+)\s*\(', f.upper())
    if m and m.group(1) in ARRAY_FN:
        raise ToolError(f'={m.group(1)}() written into one cell shows only its first value in LibreOffice (no spilling). '
                        f'Wrap it in an aggregate (=SUM({m.group(1)}(…)), =COUNTA(UNIQUE(…))) or use calc_sort / '
                        'calc_filter_copy / calc_report for a list.')
    return f


def _last_row(sh):
    c = sh.createCursor()
    c.gotoEndOfUsedArea(False)
    return c.RangeAddress.EndRow + 1


def _open_range(sh, name):
    """"R", "R:R", "R2:R" or "A1:D" (no end row) → down to the last used row of the sheet."""
    s = str(name).replace('$', '').upper().strip()
    m = re.fullmatch(r'([A-Z]{1,3})(\d*)(?::([A-Z]{1,3})(\d*))?', s)
    if m and not (m.group(2) and (m.group(4) or not m.group(3))):
        a, r0, b, r1 = m.group(1), m.group(2) or '1', m.group(3) or m.group(1), m.group(4)
        if not r1:
            return f'{a}{r0}:{b}{max(_last_row(sh), int(r0))}'
    return s


def _range(sh, name):
    try:
        return sh.getCellRangeByName(_open_range(sh, name))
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
def calc_chart(range, type='column', title='', anchor='', sheet='', doc='', check=False):
    if type and type not in CHARTS:
        raise ToolError(f'Chart type is one of: {", ".join(CHARTS)}.')
    if check:
        for part in str(range).split(','):
            if not re.fullmatch(r"\s*(\$?'?[^.']*'?\.)?\$?[A-Za-z]{1,3}\$?\d*(:\$?[A-Za-z]{1,3}\$?\d*)?\s*", part):
                raise ToolError(f'"{part.strip()}" is not a range like A1:B8.')
        return 'OK'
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


@srv.tool('Format a Calc range: background / color (any CSS colour name like lightgray, lightyellow, navy, or #RRGGBB; '
          'the short names green, red, yellow, blue, orange, grey are pale highlight fills), bold, italic, font (a family '
          'installed here; Excel names like Calibri/Arial are swapped for their LibreOffice twins), size (points), '
          'align (left, center, right), wrap, border (all, outline, bottom, none), number_format (a code like "#,##0.00", '
          '"0.0%", "DD/MM/YYYY", "[$₹-4009]#,##0" for rupees), fit = widen the columns to their text.',
          {'range': S, 'background': S, 'color': S, 'bold': {'type': 'boolean'}, 'italic': {'type': 'boolean'},
           'font': S, 'size': {'type': 'number'}, 'align': {'type': 'string', 'enum': ['left', 'center', 'right']},
           'wrap': {'type': 'boolean'}, 'border': {'type': 'string', 'enum': ['all', 'outline', 'bottom', 'none']},
           'number_format': S, 'fit': {'type': 'boolean'}, 'sheet': S, 'doc': DOC}, ['range'])
def calc_format(range, background='', color='', bold=None, number_format='', fit=None, sheet='', doc='', italic=None,
                font='', size=None, align='', wrap=None, border='', check=False):
    from com.sun.star.awt.FontWeight import BOLD, NORMAL
    from com.sun.star.awt.FontSlant import ITALIC, NONE as UPRIGHT
    d = _doc(doc, 'Calc')
    sh = _sheet(d, sheet)
    r = _range(sh, range)
    bg, fg = _color(background), _color(color)             # every value is checked before anything changes
    fam, note = _font(font) if font else (None, '')
    if size is not None and not (4 <= float(size) <= 96):
        raise ToolError('Font size is in points, between 4 and 96.')
    key = None
    if number_format:
        nf = d.NumberFormats
        loc = uno.createUnoStruct('com.sun.star.lang.Locale')
        if '₹' in number_format or '-4009' in number_format:      # rupees: Indian grouping (5,00,000)
            loc.Language, loc.Country = 'en', 'IN'
        key = nf.queryKey(number_format, loc, False)
        if key == -1:
            try:
                key = nf.addNew(number_format, loc)
            except Exception:
                raise ToolError(f'"{number_format}" is not a number format code.')
    if check:
        return 'OK' + (f' ({note})' if note else '')
    if bg is not None:
        r.CellBackColor = bg
        if fg is None:                                     # keep text readable: white text on lightgray → dark
            lum = lambda c: (c >> 16) * 0.3 + ((c >> 8) & 255) * 0.59 + (c & 255) * 0.11
            ra = r.RangeAddress
            cur = sh.getCellByPosition(ra.StartColumn, ra.StartRow).CharColor
            cur = 0 if cur in (-1, None) else cur          # -1 = automatic (black)
            if abs(lum(cur) - lum(bg)) < 90:
                r.CharColor = 0xFFFFFF if lum(bg) < 110 else 0x111111
                note = (note + '; ' if note else '') + 'text colour changed so it stays readable on ' + str(background)
    if fg is not None:
        r.CharColor = fg
    if bold is not None:
        r.CharWeight = BOLD if bold else NORMAL
    if italic is not None:
        r.CharPosture = ITALIC if italic else UPRIGHT
    if fam:
        r.CharFontName = fam
    if size is not None:
        r.CharHeight = float(size)
    if align:
        r.HoriJustify = uno.Enum('com.sun.star.table.CellHoriJustify', {'left': 'LEFT', 'center': 'CENTER', 'right': 'RIGHT'}[align])
    if wrap is not None:
        r.IsTextWrapped = bool(wrap)
    if border:
        line = uno.createUnoStruct('com.sun.star.table.BorderLine2')
        if border != 'none':
            line.Color, line.OuterLineWidth, line.LineWidth = 0x9E9E9E, 18, 18
        b = r.TableBorder2
        for side in ('TopLine', 'BottomLine', 'LeftLine', 'RightLine', 'HorizontalLine', 'VerticalLine'):
            on = border in ('all', 'none') or (border == 'outline' and side not in ('HorizontalLine', 'VerticalLine'))
            if border == 'bottom':
                on = side == 'BottomLine'
            if on:
                setattr(b, side, line)
                setattr(b, 'Is' + side + 'Valid', True)
        r.TableBorder2 = b
    if key is not None:
        r.NumberFormat = key
    if fit:
        r.Columns.OptimalWidth = True
    return f'Formatted {range.upper()}.' + (f' {note}.' if note else '')


_SYM_OPS = {'=': 'equal', '!=': 'not_equal', '<>': 'not_equal', '>': 'greater', '<': 'less', '>=': 'greater_equal',
            '<=': 'less_equal'}
OPS = {'equal': 'EQUAL', 'not_equal': 'NOT_EQUAL', 'greater': 'GREATER', 'less': 'LESS',
       'greater_equal': 'GREATER_EQUAL', 'less_equal': 'LESS_EQUAL'}


@srv.tool('Colour coding in Calc that follows the values (conditional formatting): rules is a list of '
          '{"value": "Live", "color": "green"} (op optional: equal (default), not_equal, greater, less, greater_equal, '
          'less_equal). A cell is coloured while its value matches.',
          {'range': S, 'rules': {'type': 'array', 'items': {'type': 'object', 'properties': {
              'value': {}, 'op': {'type': 'string', 'enum': list(OPS)},
              'color': {'type': 'string', 'description': 'green, red, yellow, blue, orange, grey, purple, pink, teal or #RRGGBB'}},
              'required': ['value', 'color']}}, 'sheet': S, 'doc': DOC},
          ['range', 'rules'])
def calc_color_rules(range, rules, sheet='', doc='', check=False):
    d = _doc(doc, 'Calc')
    r = _range(_sheet(d, sheet), range)
    for rule in rules or []:
        _color(rule.get('color'))
    if check:
        return 'OK'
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
        m = re.fullmatch(r'\s*(>=|<=|<>|!=|=|>|<)\s*(.+?)\s*', str(v))
        if m and not rule.get('op'):
            rule = {**rule, 'op': _SYM_OPS[m.group(1)]}
            v = m.group(2)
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


# ----- Calc: data tools that see EVERY row (analyse, clean, transform, formula reports) -----
# The model never reads a big table as text: these tools work on the whole table in LibreOffice and hand back
# exact numbers. Reports are written as live formulas (COUNTIFS, AVERAGEIFS…), so every number can be checked
# and follows the data; charts are drawn from those formula cells.
import json as _j
from statistics import median as _median

WOPS = {'equal': '=', 'not_equal': '<>', 'greater': '>', 'less': '<', 'greater_equal': '>=', 'less_equal': '<=',
        'contains': None}
_SYM = {'=': 'equal', '==': 'equal', '!=': 'not_equal', '<>': 'not_equal', '>': 'greater', '<': 'less',
        '>=': 'greater_equal', '<=': 'less_equal'}
_NUMTXT = re.compile(r'[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?')
BAD_CHAR = '�'


def _isnum(v):
    return isinstance(v, float)


_FMT = {'doc': None, 'f': None}


def _as_sheet(key, x):
    try:
        if _FMT['f'] is None:
            _FMT['f'] = _rctx.ServiceManager.createInstanceWithContext('com.sun.star.util.NumberFormatter', _rctx)
        _FMT['f'].attachNumberFormatsSupplier(_FMT['doc'])
        return _FMT['f'].convertNumberToString(key, float(x))
    except Exception:
        return None


def _fmtnum(x, kind=''):
    if x is None:
        return '–'
    if kind.startswith('nf'):
        shown = _as_sheet(int(kind[2:]), x)        # exactly as the sheet will show it (₹11,95,000)
        if shown:
            return shown
        kind = 'int' if float(x).is_integer() else 'dec'
    if kind == 'pct':
        return f'{x * 100:.1f}%'
    if kind == 'int' or (isinstance(x, float) and x.is_integer() and kind != 'dec'):
        return f'{x:,.0f}'
    return f'{x:,.2f}'


def _lit(v):
    """A value as Calc formula text."""
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return repr(int(v)) if float(v).is_integer() else repr(float(v))
    return '"' + str(v).replace('"', '""') + '"'


def _asval(v):
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    s = str(v if v is not None else '').strip()
    return float(s) if re.fullmatch(r'-?\d+(?:\.\d+)?', s) else s


def _source_of(sh):
    """The data sheet a Lumi report was made from ("Source: sheet "X", …" in A2), or None."""
    m = re.match(r'Source: sheet "(.+?)", rows', sh.getCellByPosition(0, 1).String)
    return m.group(1) if m else None


def _data_sheet(d, sheet='', note=None):
    if sheet not in (None, ''):
        try:
            return _sheet(d, sheet)
        except ToolError:
            if note is None:
                raise
            note.append(f'There is no sheet "{sheet}"; this is the data sheet instead.')
    sh = d.CurrentController.ActiveSheet
    src = _source_of(sh)
    return d.Sheets.getByName(src) if src and d.Sheets.hasByName(src) else sh


class _Tab:
    """The table on a sheet: first used row = headings, every row below it = data."""

    def __init__(self, d, sheet=''):
        self.note = []
        self.d, self.sh = d, _data_sheet(d, sheet, self.note)
        _FMT['doc'] = d
        c = self.sh.createCursor()
        c.gotoStartOfUsedArea(False)
        c.gotoEndOfUsedArea(True)
        a = c.RangeAddress
        if a.EndRow <= a.StartRow:
            raise ToolError(f'Sheet "{self.sh.Name}" has no table (a heading row with rows under it).')
        data = self.sh.getCellRangeByPosition(a.StartColumn, a.StartRow, a.EndColumn, a.EndRow).DataArray
        self.c0 = a.StartColumn
        self.hr = a.StartRow                      # 0-based heading row
        self.head = [str(h).strip() or _col(a.StartColumn + i) for i, h in enumerate(data[0])]
        rows = [list(r) for r in data[1:]]
        while rows and all(v == '' for v in rows[-1]):
            rows.pop()
        self.rows = rows
        self.first, self.last = self.hr + 2, self.hr + 1 + len(rows)     # 1-based data rows
        self.derived = {}                         # column index → (date column, 'month'|'quarter'|'year')

    def is_date(self, i):
        try:
            k = self.sh.getCellByPosition(self.c0 + i, self.first - 1).NumberFormat
            return bool(self.d.NumberFormats.getByKey(k).Type & 2) and self.numeric(i)      # NumberFormat.DATE
        except Exception:
            return False

    def _each(self, s):
        """'Add-ons:each' / 'each Add-ons': every item of a comma-separated list column counts on its own."""
        m = re.fullmatch(r'(.+?)\s*[:(]\s*(each|items?|split)\s*\)?', s, re.I) or re.fullmatch(r'each\s+(?:of\s+)?(.+)', s, re.I)
        if not m:
            return None
        si = self.col(m.group(1))
        key = (si, 'each')
        for i, v in self.derived.items():
            if v == key:
                return i
        for r in self.rows:
            v = r[si]
            r.append(tuple(x.strip() for x in str(v).split(',') if x.strip()) if v != '' else ())
        self.head.append(f'{self.head[si]} (each)')
        self.derived[len(self.head) - 1] = key
        return len(self.head) - 1

    def _date_part(self, s):
        """'Date:month', 'month of Date', 'Date (month)', or just 'month' when there is one date column."""
        m = (re.fullmatch(r'(.+?)\s*[:(]\s*(month|quarter|year)\s*\)?', s, re.I) or
             re.fullmatch(r'(month|quarter|year)\s+(?:of|from|in)\s+(.+)', s, re.I))
        if m:
            part, src = (m.group(2), m.group(1)) if m.group(1).lower() not in ('month', 'quarter', 'year') else (m.group(1), m.group(2))
        elif s.lower() in ('month', 'quarter', 'year', 'monthly', 'quarterly', 'yearly'):
            dates = [i for i in range(len(self.head)) if self.is_date(i)]
            if len(dates) != 1:
                return None
            part, src = s.lower().replace('ly', '').replace('quarter', 'quarter'), self.head[dates[0]]
            part = {'month': 'month', 'quarter': 'quarter', 'year': 'year', 'quarterly': 'quarter'}.get(part, part)
        else:
            return None
        return part.lower(), src

    def _derive(self, part, si):
        key = (si, part)
        for i, v in self.derived.items():
            if v == key:
                return i
        import datetime as _dt
        base = _dt.date(1899, 12, 30)
        step = {'month': 1, 'quarter': 3, 'year': 12}[part]
        for r in self.rows:
            v = r[si]
            if _isnum(v):
                dd = base + _dt.timedelta(days=int(v))
                mth = 1 if step == 12 else (dd.month - 1) // step * step + 1
                r.append(float((_dt.date(dd.year, mth, 1) - base).days))
            else:
                r.append('')
        self.head.append({'month': 'Month', 'quarter': 'Quarter', 'year': 'Year'}[part])
        i = len(self.head) - 1
        self.derived[i] = key
        return i

    def label(self, i, v):
        """A group label as people read it: Jul 2026, Q3 2026, 2026 for date parts."""
        if i in self.derived and _isnum(v):
            import datetime as _dt
            dd = _dt.date(1899, 12, 30) + _dt.timedelta(days=int(v))
            part = self.derived[i][1]
            return dd.strftime('%b %Y') if part == 'month' else f'Q{(dd.month - 1) // 3 + 1} {dd.year}' if part == 'quarter' else str(dd.year)
        return _fmtnum(v) if _isnum(v) else v

    def letter(self, i):
        return _col(self.c0 + i)

    def col(self, spec):
        s = str(spec if spec is not None else '').strip()
        if not s:
            raise ToolError('Name a column (its heading or its letter).')
        known = any(s.casefold() == h.casefold() for h in self.head)
        each = self._each(s) if not known else None
        if each is not None:
            return each
        dp = self._date_part(s) if not known else None
        if dp:
            si = self.col(dp[1])
            if not self.is_date(si):
                raise ToolError(f'Column {self.letter(si)} "{self.head[si]}" is not dates, so it has no {dp[0]}.')
            return self._derive(dp[0], si)
        hs = [h.casefold() for h in self.head]
        if s.casefold() in hs:
            return hs.index(s.casefold())
        m = re.fullmatch(r'([A-Za-z]{1,3})(?:\d*(?::\1\d*)?)?', s)
        if m:
            n = 0
            for ch in m.group(1).upper():
                n = n * 26 + ord(ch) - 64
            if 0 <= n - 1 - self.c0 < len(self.head):
                return n - 1 - self.c0
        hits = [i for i, h in enumerate(hs) if s.casefold() in h]
        if len(hits) == 1:
            return hits[0]
        raise ToolError(f'No column "{s}". Columns: ' + ', '.join(f'{self.letter(i)} {h}' for i, h in enumerate(self.head)))

    def ref(self, i):
        name = self.sh.Name.replace("'", "''")
        L = self.letter(i)
        return f"$'{name}'.${L}${self.first}:${L}${self.last}"

    def addr(self, i):
        return f'{self.letter(i)}{self.first}:{self.letter(i)}{self.last}'

    def nf(self, i):
        """The number format key of the column's first data cell, when it is not the plain default."""
        try:
            k = self.sh.getCellByPosition(self.c0 + i, self.first - 1).NumberFormat
            return k or None
        except Exception:
            return None

    def numeric(self, i):
        vals = [r[i] for r in self.rows if r[i] != '']
        return bool(vals) and sum(map(_isnum, vals)) >= 0.8 * len(vals)


def _key(v):
    return v.casefold() if isinstance(v, str) else v


def _conds(t, where):
    out = []
    for w in where or []:
        if isinstance(w, str):
            m = re.fullmatch(r'\s*(.+?)\s*(>=|<=|<>|!=|==|=|>|<)\s*(.*?)\s*', w)
            if not m:
                raise ToolError(f'Could not read the condition "{w}"; use {{"column", "op", "value"}}.')
            w = {'column': m.group(1), 'op': _SYM[m.group(2)], 'value': m.group(3).strip('"\'')}
        op = _SYM.get(str(w.get('op') or 'equal'), str(w.get('op') or 'equal'))
        if op not in WOPS:
            raise ToolError(f'Unknown op "{op}". Use: ' + ', '.join(WOPS))
        out.append((t.col(w.get('column')), op, _asval(w.get('value', ''))))
    return out


def _hit(v, op, x):
    if op == 'contains':
        return str(x).casefold() in str(v).casefold()
    if _isnum(x):
        if not _isnum(v):
            return op == 'not_equal'
    elif _isnum(v):
        return op == 'not_equal'
    a, b = _key(v), _key(x)
    return {'equal': a == b, 'not_equal': a != b, 'greater': a > b, 'less': a < b,
            'greater_equal': a >= b, 'less_equal': a <= b}[op]


def _filter(t, conds):
    return [r for r in t.rows if all(_hit(r[i], op, x) for i, op, x in conds)]


def _esc(d, s):
    """Text for a COUNTIFS criterion, so * ? ~ (or regex characters) in the data match literally."""
    s = str(s)
    try:
        if d.WildcardsEnabled:
            return re.sub(r'([~*?])', r'~\1', s)
        if d.RegularExpressions:
            return re.sub(r'([\\.^$*+?()\[\]{}|])', r'\\\1', s)
    except Exception:
        pass
    return s


def _crit(d, op, x):
    if op == 'contains':
        try:
            wild = d.WildcardsEnabled
        except Exception:
            wild = False
        if not wild:
            raise ToolError('"contains" works in tables and lists, but not in formula reports of this file; use equal.')
        return _lit('*' + _esc(d, x) + '*')
    if _isnum(x):
        return _lit(WOPS[op] + _lit(x))
    return _lit(WOPS[op] + _esc(d, x))


# measures: "count", "count:Col=Value", "share:Col=Value", "sum:Col", "average:Col", "min:Col", "max:Col", "median:Col"
_FN = {'avg': 'average', 'mean': 'average', 'percent': 'share', 'pct': 'share', 'total': 'sum', 'number': 'count'}


def _measures(t, specs):
    out = []
    for s in specs or ['count']:
        if isinstance(s, dict):
            fn = str(s.get('func') or s.get('fn') or s.get('measure') or 'count')
            arg = s.get('column') or ''
            if s.get('value') not in (None, ''):
                arg = f'{arg}={s["value"]}'
            s = f'{fn}:{arg}' if arg else fn
        m = re.fullmatch(r'\s*([A-Za-z]+)\s*(?:[:(]\s*(.*?)\s*\)?)?\s*', str(s))
        if not m:
            raise ToolError(f'Could not read the measure "{s}". Examples: count, average:Price, sum:Votes, share:Delivery=Yes.')
        fn = _FN.get(m.group(1).lower(), m.group(1).lower())
        arg = m.group(2) or ''
        if fn not in ('count', 'share', 'sum', 'average', 'min', 'max', 'median'):
            raise ToolError(f'Unknown measure "{fn}". Use count, sum, average, min, max, median or share.')
        if fn in ('count', 'share') and '=' in arg:
            c, v = arg.split('=', 1)
            i = t.col(c)
            v = _asval(v.strip().strip('"\''))
            head = (f'% {t.head[i]} = {v if not _isnum(v) else _fmtnum(v)}' if fn == 'share'
                    else f'{t.head[i]} = {v if not _isnum(v) else _fmtnum(v)}')
            out.append({'fn': fn, 'i': i, 'v': v, 'head': head, 'kind': 'pct' if fn == 'share' else 'int'})
        elif fn == 'count':
            out.append({'fn': 'count', 'i': None, 'v': None, 'head': 'Count', 'kind': 'int'})
        elif fn == 'share':
            raise ToolError('share needs a column and a value, e.g. share:Has Online delivery=Yes.')
        else:
            i = t.col(arg)
            if not t.numeric(i):
                raise ToolError(f'Column {t.letter(i)} "{t.head[i]}" is not numbers, so it has no {fn}. '
                                'Use count or share:Column=Value for text columns.')
            h = t.head[i]
            whole = all(r[i].is_integer() for r in t.rows if _isnum(r[i]))
            kind = 'dec' if fn in ('average', 'median') or not whole else 'int'
            if t.nf(i) and fn in ('sum', 'min', 'max', 'average', 'median'):
                kind = f'nf{t.nf(i)}'          # money stays money: the source column's own format (₹5,00,000)
            out.append({'fn': fn, 'i': i, 'v': None, 'head': h if h.casefold().startswith(fn) else f'{fn.title()} {h}',
                        'kind': kind})
    return out


def _value(m, rows):
    if m['fn'] == 'count' and m['i'] is None:
        return float(len(rows))
    if m['fn'] in ('count', 'share'):
        n = sum(1 for r in rows if _hit(r[m['i']], 'equal', m['v']))
        return float(n) if m['fn'] == 'count' else (n / len(rows) if rows else None)
    nums = [r[m['i']] for r in rows if _isnum(r[m['i']])]
    if not nums:
        return None
    return {'sum': sum(nums), 'average': sum(nums) / len(nums), 'min': min(nums), 'max': max(nums),
            'median': _median(nums)}[m['fn']]


def _formula(t, m, crits):
    """crits: list of (range ref, criterion formula text) — the group and the filters."""
    cr = ';'.join(f'{a};{b}' for a, b in crits)
    fn, i = m['fn'], m['i']
    if fn == 'count' and i is None:
        return f'=COUNTIFS({cr})' if crits else f'=ROWS({t.ref(0)})'
    if fn in ('count', 'share'):
        c = f'{t.ref(i)};{_crit(t.d, "equal", m["v"])}'
        n = f'COUNTIFS({cr + ";" if cr else ""}{c})'
        return '=' + n if fn == 'count' else f'={n}/' + (f'COUNTIFS({cr})' if crits else f'ROWS({t.ref(0)})')
    if fn == 'median':
        if crits:
            raise ToolError('median works for the whole table only; for groups or filters use average.')
        return f'=MEDIAN({t.ref(i)})'
    whole = {'sum': 'SUM', 'average': 'AVERAGE', 'min': 'MIN', 'max': 'MAX'}[fn]
    ifs = {'sum': 'SUMIFS', 'average': 'AVERAGEIFS', 'min': 'MINIFS', 'max': 'MAXIFS'}[fn]
    return f'={ifs}({t.ref(i)};{cr})' if crits else f'={whole}({t.ref(i)})'


def _groups(t, gi, rows, top, sort, measures, order='', min_count=0):
    """[(label, rows)] for the distinct non-blank values of column gi, sorted and cut to top.
    sort = a measure (default: count, high to low) or "label" (A to Z / small to big)."""
    g, keys = {}, []
    for r in rows:
        for v in (r[gi] if isinstance(r[gi], tuple) else (r[gi],)):     # a list column: each item counts
            if v == '':
                continue
            k = _key(v)
            if k not in g:
                g[k] = [v, []]
                keys.append(k)
            g[k][1].append(r)
    groups = [(g[k][0], g[k][1]) for k in keys]
    if min_count:
        groups = [x for x in groups if len(x[1]) >= min_count]
    s = str(sort or 'count').strip().casefold()
    o = str(order or '').lower()
    if ':' in s or s in ('count', 'sum', 'average', 'min', 'max'):
        try:
            want = _measures(t, [sort])[0]
            hit = next((m for m in measures if m['fn'] == want['fn'] and m['i'] == want['i'] and m['v'] == want['v']), None)
            s = (hit or want)['head'].casefold()
            if not hit:
                measures = measures + [want]
        except ToolError:
            pass
    if s in ('label', 'name', 'value', 'alphabetical', t.head[gi].casefold()):
        groups.sort(key=lambda x: (not _isnum(x[0]), x[0] if _isnum(x[0]) else str(x[0]).casefold()),
                    reverse=o.startswith('desc'))
    else:
        m = (next((m for m in measures if s == m['head'].casefold()), None) or
             next((m for m in measures if s in m['head'].casefold() or m['fn'] == s), None) or
             {'fn': 'count', 'i': None, 'v': None})
        asc = o.startswith('asc')
        vals = {id(x): _value(m, x[1]) for x in groups}
        groups.sort(key=lambda x: (vals[id(x)] is None, (vals[id(x)] or 0) if asc else -(vals[id(x)] or 0)))
    total = len(groups)
    top = int(top if top is not None else 12)
    return (groups[:top] if top > 0 else groups[:200]), total


def _summary(t, spec, conds):
    """One summary table: {group_by, measures, top, sort, order}."""
    gi = t.col(spec.get('group_by') or spec.get('by'))
    ms = _measures(t, spec.get('measures'))
    rows = _filter(t, conds)
    sort = str(spec.get('sort') or '').casefold()
    by_avg = bool(re.match(r'(average|avg|mean|min|max|median|share|percent|%)', sort))
    mc = spec.get('min_count')
    mc = int(mc) if mc not in (None, '') else (5 if by_avg else 0)
    dated = gi in t.derived and t.derived[gi][1] != 'each'
    srt = spec.get('sort') or ('label' if dated else None)
    top = spec.get('top') if not dated or spec.get('top') else 0     # every month, in order
    groups, total = _groups(t, gi, rows, top, srt, ms, spec.get('order'), mc)
    spec['_min'] = mc
    return gi, ms, rows, groups, total


@srv.tool('Profile a Calc table: EVERY row, not a sample. Gives the data range, each column\'s letter, heading, type, '
          'blanks, distinct values, min / average / max of number columns and the commonest values of text columns, '
          'plus data problems (extra spaces, numbers stored as text, duplicate rows, broken characters, mixed '
          'currencies). Call this first for any question or task on data that is already in the sheet.',
          {'sheet': S, 'doc': DOC})
def calc_profile(sheet='', doc=''):
    t = _Tab(_doc(doc, 'Calc'), sheet)
    n = len(t.rows)
    lines = t.note + [f'Sheet "{t.sh.Name}": {n:,} data rows (rows {t.first}–{t.last}), {len(t.head)} columns, '
             f'headings in row {t.hr + 1}. Whole table: {t.letter(0)}{t.hr + 1}:{t.letter(len(t.head) - 1)}{t.last}.']
    issues = []
    spaces = numtxt = bad = 0
    for ci, h in enumerate(t.head):
        vals = [r[ci] for r in t.rows]
        filled = [v for v in vals if v != '']
        blanks = n - len(filled)
        nums = [v for v in filled if _isnum(v)]
        texts = [v for v in filled if not _isnum(v)]
        spaces += sum(1 for v in texts if v != v.strip() or '  ' in v)
        numtxt += sum(1 for v in texts if _NUMTXT.fullmatch(v.strip()) and not re.match(r'0\d', v.strip()))
        bad += sum(1 for v in texts if BAD_CHAR in v)
        distinct = len({_key(v) for v in filled})
        lab = f'{t.letter(ci)} "{h}" ({t.addr(ci)}): '
        if nums and len(nums) >= 0.8 * len(filled):
            avg = sum(nums) / len(nums)
            lab += (f'numbers, min {_fmtnum(min(nums), "dec")}, average {_fmtnum(avg, "dec")}, max {_fmtnum(max(nums), "dec")}, '
                    f'{distinct:,} distinct')
            if distinct <= 12:
                c = {}
                for v in nums:
                    c[v] = c.get(v, 0) + 1
                lab += ' (' + ', '.join(f'{_fmtnum(k)}: {c[k]:,}' for k in sorted(c)) + ')'
        else:
            c = {}
            for v in texts:
                c[_key(v)] = c.get(_key(v), [v, 0])
                c[_key(v)][1] += 1
            top = sorted(c.values(), key=lambda x: -x[1])[:5 if distinct > 6 else 6]
            kind = 'yes/no' if distinct <= 2 and {_key(v) for v in texts} <= {'yes', 'no', 'true', 'false', 'y', 'n'} else 'text'
            lab += f'{kind}, {distinct:,} distinct' + (' (all different)' if distinct == len(filled) and n > 20 else
                                                        ': ' + ', '.join(f'"{v[:30]}" {k:,}' for v, k in top))
        if blanks:
            lab += f'; {blanks:,} blank'
        if texts and sum(1 for v in texts if ', ' in v) >= 0.3 * len(texts):
            lab += f'; comma-separated lists: group_by "{h}:each" counts each item'
        lines.append(lab)
        if re.search(r'currenc', h, re.I) and distinct > 1:
            issues.append(f'column {t.letter(ci)} "{h}" holds {distinct} currencies, so money columns must not be summed '
                          f'or averaged across rows of different currencies (group or filter by {h} first)')
    seen, dup = set(), 0
    for r in t.rows:
        k = tuple(_key(v) for v in r)
        dup += k in seen
        seen.add(k)
    if dup:
        issues.append(f'{dup:,} duplicate rows')
    if spaces:
        issues.append(f'{spaces:,} cells with extra spaces')
    if numtxt:
        issues.append(f'{numtxt:,} numbers stored as text')
    if bad:
        issues.append(f'{bad:,} cells with broken characters (�): the text was damaged before it reached Calc and '
                      'cannot be repaired here')
    lines.append('Problems: ' + ('; '.join(issues) if issues else 'none found') + '.')
    others = []
    for nm in t.d.Sheets.ElementNames:
        if nm != t.sh.Name:
            o = t.d.Sheets.getByName(nm)
            src = _source_of(o)
            others.append(f'"{nm}"' + (f' (a Lumi report on "{src}")' if src else f' ({max(_last_row(o) - 1, 0):,} rows)'))
    if others:
        lines.append('Other sheets: ' + ', '.join(others) + '. Pass sheet= to use one of them.')
    return '\n'.join(lines)[:6000]


@srv.tool('Exact numbers from a Calc table, worked out over EVERY row: use it to answer questions about the data. '
          'measures: list like ["count", "average:Aggregate rating", "sum:Votes", "share:Has Online delivery=Yes", '
          '"max:Price"]. group_by (optional) = a column (or "Date:month" / "Date:quarter" / "Date:year" for a date column): '
          'one line per distinct value, sorted by sort (a measure heading, '
          'or "label") and cut to top. where (optional) = filters [{"column", "op", "value"}], op: equal, not_equal, '
          'greater, less, greater_equal, less_equal, contains.',
          {'measures': {'type': 'array', 'items': S}, 'group_by': S, 'where': {'type': 'array', 'items': {}},
           'top': I, 'sort': S, 'order': {'type': 'string', 'enum': ['desc', 'asc']}, 'sheet': S, 'doc': DOC})
def calc_stats(measures=None, group_by='', where=None, top=15, sort='', order='', sheet='', doc=''):
    t = _Tab(_doc(doc, 'Calc'), sheet)
    conds = _conds(t, where)
    fl = (' where ' + ' and '.join(f'{t.head[i]} {WOPS[op] or "contains"} {_fmtnum(x) if _isnum(x) else x}' for i, op, x in conds)) if conds else ''
    if not group_by:
        ms = _measures(t, measures)
        rows = _filter(t, conds)
        return f'Over {len(rows):,} of {len(t.rows):,} rows{fl}:\n' + '\n'.join(
            f'{m["head"]}: {_fmtnum(_value(m, rows), m["kind"])}' for m in ms)
    gi, ms, rows, groups, total = _summary(t, {'group_by': group_by, 'measures': measures, 'top': top, 'sort': sort,
                                               'order': order}, conds)
    out = [f'{t.head[gi]} | ' + ' | '.join(m['head'] for m in ms)]
    for lab, rs in groups:
        out.append(f'{t.label(gi, lab)} | ' + ' | '.join(_fmtnum(_value(m, rs), m['kind']) for m in ms))
    return (f'{len(rows):,} of {len(t.rows):,} rows{fl}, grouped by {t.head[gi]} ({total:,} groups'
            + (f', top {len(groups)} shown' if len(groups) < total else '') + '):\n' + '\n'.join(out))


def _unique_sheet(d, name):
    base = str(name or 'Report').strip()[:31] or 'Report'
    n, k = base, 2
    while d.Sheets.hasByName(n):
        n, k = f'{base} {k}', k + 1
    return n


class _undo:
    """One Ctrl+Z for a whole tool call (a report writes hundreds of cells)."""
    def __init__(self, d, title):
        self.um, self.title = d.UndoManager, title

    def __enter__(self):
        self.um.enterUndoContext(self.title)

    def __exit__(self, *a):
        self.um.leaveUndoContext()


NF = {'int': '#,##0', 'dec': '#,##0.00', 'pct': '0.0%', '': 'General', 'month': 'MMM YYYY', 'quarter': 'Q YYYY', 'year': 'YYYY'}


def _write_cells(d, sh, cells, origin=(0, 0)):
    """All cells in ONE write (Calc keeps 100 undo steps, also inside one Lumi step), then the few texts that
    Calc would read as a number, date or formula are put back as plain text."""
    ox, oy = origin
    w = max(x for x, _, _ in cells) + 1 - ox
    h = max(y for _, y, _ in cells) + 1 - oy
    grid = [[''] * w for _ in range(h)]
    fix = []
    for x, y, v in cells:
        x, y = x - ox, y - oy
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            grid[y][x] = repr(int(v)) if float(v).is_integer() else repr(float(v))
        elif isinstance(v, str) and v.startswith('='):
            grid[y][x] = v
        else:
            v = str(v)
            grid[y][x] = v
            if re.match(r"\s*[-+=@'\d.(]", v) or re.fullmatch(r'(?i)true|false', v.strip()):
                fix.append((x, y, v))
    # A block written straight into the sheet is not undone by Ctrl+Z (Calc records it, but its undo restores
    # nothing), so: write it on a scratch sheet at the same cells and copy it over — a copy IS undone properly,
    # relative references follow to the target sheet. Callers wrap this in one undo context.
    tmp_name = '_lumi_scratch'
    k = 2
    while d.Sheets.hasByName(tmp_name):
        tmp_name, k = f'_lumi_scratch{k}', k + 1
    d.Sheets.insertNewByName(tmp_name, d.Sheets.Count)
    tmp = d.Sheets.getByName(tmp_name)
    try:
        blk = tmp.getCellRangeByPosition(ox, oy, ox + w - 1, oy + h - 1)
        blk.FormulaArray = tuple(tuple(r) for r in grid)
        for x, y, v in fix:
            tmp.getCellByPosition(ox + x, oy + y).String = v
        sh.copyRange(sh.getCellByPosition(ox, oy).CellAddress, blk.RangeAddress)
    finally:
        d.Sheets.removeByName(tmp_name)


def _fmt_key(d, code):
    nf = d.NumberFormats
    loc = uno.createUnoStruct('com.sun.star.lang.Locale')
    k = nf.queryKey(code, loc, False)
    return k if k != -1 else nf.addNew(code, loc)


@srv.tool('Build a REPORT sheet from a Calc table: every number is a live formula on the data (COUNTIFS, AVERAGEIFS, '
          'SUMIFS…) over every row, so it is exact and updates with the data; charts are drawn from those formula cells. '
          'kpis = headline numbers (measures like "count", "average:Aggregate rating", "share:Has Online delivery=Yes"). '
          'tables = summary tables, each {"group_by": column (or a date column by month / quarter / year: "Date:month"), '
          '"measures": [...], "top": 10, "sort": a measure heading or '
          '(a column of comma-separated lists, like add-ons, by each item: "Add-ons:each") '
          '"label", "order": "desc"/"asc", "title": "...", "chart": "column"|"bar"|"pie"|"line"|"none", '
          '"chart_measure": which measure to chart}. where = filters for the whole report. Use this for summaries, '
          'pivot-style tables, dashboards and reports of data that is in the sheet.',
          {'title': S, 'name': S, 'kpis': {'type': 'array', 'items': S},
           'tables': {'type': 'array', 'items': {'type': 'object', 'properties': {
               'group_by': S, 'measures': {'type': 'array', 'items': S}, 'top': I, 'sort': S,
               'order': {'type': 'string', 'enum': ['desc', 'asc']}, 'title': S,
               'chart': {'type': 'string', 'enum': ['column', 'bar', 'pie', 'line', 'none']}, 'chart_measure': S,
               'min_count': {'type': 'integer', 'description': 'leave out groups with fewer rows (default 5 when sorting by an average)'},
               'rank': {'type': 'boolean', 'description': 'add a Rank column (1 = highest of the sort measure, or lowest with order asc)'}}}},
           'where': {'type': 'array', 'items': {}}, 'sheet': S, 'doc': DOC, 'dry_run': {'type': 'boolean'}},
          ['tables'])
def calc_report(tables=None, title='', name='', kpis=None, where=None, sheet='', doc='', dry_run=False):
    d = _doc(doc, 'Calc')
    t = _Tab(d, sheet)
    conds = _conds(t, where)
    crit_where = [(t.ref(i), _crit(d, op, x)) for i, op, x in conds]
    rows_all = _filter(t, conds)
    reuse = bool(name) and d.Sheets.hasByName(name) and _last_row(d.Sheets.getByName(name)) <= 1 and \
        d.Sheets.getByName(name).getCellByPosition(0, 0).Type.value == 'EMPTY'
    sname = name if reuse else _unique_sheet(d, name or 'Report')
    cells, fmts, charts = [], [], []          # fmts: (x0, y0, x1, y1, kind)
    exp = []                                  # (x, y, value worked out in Python): checked against Calc after insert
    pv = {'kpis': [], 'tables': [], 'charts': [], 'notes': []}
    fl = (' · only rows where ' + ', '.join(f'{t.head[i]} {WOPS[op] or "contains"} {_fmtnum(x) if _isnum(x) else x}'
                                             for i, op, x in conds)) if conds else ''
    title = title or f'{t.sh.Name} report'
    cells += [(0, 0, title), (0, 1, f'Source: sheet "{t.sh.Name}", rows {t.first}–{t.last} ({len(t.rows):,} rows){fl}. '
                                     'Every number below is a formula on that data.')]
    fmts.append((0, 0, 0, 0, 'title'))
    y = 3
    if kpis:
        ms = _measures(t, kpis)
        for k, m in enumerate(ms):
            cells += [(k, y, m['head']), (k, y + 1, _formula(t, m, crit_where))]
            exp.append((k, y + 1, _value(m, rows_all)))
            fmts += [(k, y + 1, k, y + 1, m['kind'])]
            pv['kpis'].append({'label': m['head'], 'value': _fmtnum(_value(m, rows_all), m['kind'])})
        fmts += [(0, y, len(ms) - 1, y, 'kpihead'), (0, y + 1, len(ms) - 1, y + 1, 'kpi')]
        y += 3
    for spec in tables or []:
        if not isinstance(spec, dict):
            raise ToolError('Each table is an object like {"group_by": "City", "measures": ["count"]}.')
        gi, ms, rows, groups, total = _summary(t, spec, conds)
        if not groups:
            raise ToolError(f'No rows to group by {t.head[gi]}' + (' with these filters.' if conds else '.'))
        ttl = spec.get('title') or (f'By {t.head[gi]}' + (f' (top {len(groups)} of {total:,})' if len(groups) < total else ''))
        if spec.get('_min'):
            ttl += f' · groups with at least {spec["_min"]} rows'
        cells.append((0, y, ttl))
        fmts.append((0, y, 0, y, 'h2'))
        hy = y + 1
        cells += [(0, hy, t.head[gi])] + [(1 + k, hy, m['head']) for k, m in enumerate(ms)]
        fmts.append((0, hy, len(ms), hy, 'head'))
        grid = [[t.head[gi]] + [m['head'] for m in ms]]
        rk, rdesc, ranks = _rank_plan(t, spec, ms, groups)
        if rk is not None:
            cells.append((1 + len(ms), hy, 'Rank'))
        width = len(ms) + (rk is not None)
        fmts[-1] = (0, hy, width, hy, 'head')
        for n, (lab, rs) in enumerate(groups):
            ry = hy + 1 + n
            cref = f'${_col(0)}{ry + 1}'
            if gi in t.derived and t.derived[gi][1] == 'each':     # the item appears in the list
                src = t.derived[gi][0]
                gcrit = [(t.ref(src), f'"*"&{cref}&"*"')]
                if not getattr(d, 'WildcardsEnabled', True):
                    gcrit = [(t.ref(src), f'".*"&{cref}&".*"')]
            elif gi in t.derived:                  # a month: Date >= its first day and < the next month's
                src, part = t.derived[gi]
                gcrit = [(t.ref(src), f'">="&{cref}'),
                         (t.ref(src), f'"<"&EDATE({cref};{ {"month": 1, "quarter": 3, "year": 12}[part] })')]
            else:
                gcrit = [(t.ref(gi), f'"="&{cref}' if not (isinstance(lab, str) and _esc(d, lab) != lab)
                          else _crit(d, 'equal', lab))]
            cells.append((0, ry, lab))
            vals = []
            for k, m in enumerate(ms):
                v = _value(m, rs)
                f = _formula(t, m, gcrit + crit_where)
                cells.append((1 + k, ry, f if v is not None else f'=IFERROR({f[1:]};"")'))
                exp.append((1 + k, ry, v))
                vals.append(v)
            if rk is not None:
                col = _col(1 + rk)
                cells.append((1 + len(ms), ry, f'=RANK({col}{ry + 1};${col}${hy + 2}:${col}${hy + 1 + len(groups)};{0 if rdesc else 1})'))
                exp.append((1 + len(ms), ry, float(ranks[n])))
            grid.append([t.label(gi, lab)] + [round(v, 4) if v is not None else None for v in vals])
        last = hy + len(groups)
        ay = last + 1
        cells.append((0, ay, 'All rows'))
        for k, m in enumerate(ms):
            cells.append((1 + k, ay, _formula(t, m, crit_where)))
            exp.append((1 + k, ay, _value(m, rows)))
            fmts.append((1 + k, hy + 1, 1 + k, ay, m['kind']))
        fmts.append((0, ay, width, ay, 'total'))
        if gi in t.derived and t.derived[gi][1] != 'each':
            fmts.append((0, hy + 1, 0, last, t.derived[gi][1]))       # Jul 2026 / Q3 2026 / 2026
        rkh = ['Rank'] if rk is not None else []
        pv['tables'].append({'title': ttl, 'rows': [[str(c) for c in grid[0]] + rkh] +
                             [[g[0]] + [_fmtnum(v, m['kind']) for v, m in zip(g[1:], ms)] + ([str(ranks[n])] if rkh else [])
                              for n, g in enumerate(grid[1:])] +
                             [['All rows'] + [_fmtnum(_value(m, rows), m['kind']) for m in ms] + ([''] if rkh else [])],
                             'more': max(0, total - len(groups))})
        kind = str(spec.get('chart') or 'column').lower()
        if kind != 'none' and len(groups) >= 2:
            want = str(spec.get('chart_measure') or '').casefold()
            k = next((k for k, m in enumerate(ms) if want and want in m['head'].casefold()), None)
            if k is None:
                k = next((k for k, m in enumerate(ms) if m['fn'] not in ('count',)), 0) if len(ms) > 1 else 0
            if kind == 'pie' and ms[k]['fn'] not in ('count', 'sum'):
                kind = 'column'                        # a pie of averages or shares means nothing
            rng = f'A{hy + 1}:A{last + 1},{_col(1 + k)}{hy + 1}:{_col(1 + k)}{last + 1}'
            ctitle = f'{ms[k]["head"]} by {t.head[gi]}'
            charts.append((rng, kind, ctitle, f'{_col(width + 2)}{y + 1}'))
            pv['charts'].append({'title': ctitle, 'type': kind, 'grid': [[g[0], g[1 + k]] for g in grid]})
        y = max(ay + 3, y + 22 if charts and charts[-1][3] == f'{_col(width + 2)}{y + 1}' else ay + 3)
    if re.search(r'currenc', ' '.join(t.head), re.I):
        ci = next(i for i, h in enumerate(t.head) if re.search(r'currenc', h, re.I))
        if len({_key(r[ci]) for r in rows_all if r[ci] != ''}) > 1 and any(
                m['fn'] in ('sum', 'average', 'min', 'max', 'median') and re.search(r'cost|price|amount|revenue|sales|spend|income|salary|fee', m['head'], re.I)
                for spec in tables or [] for m in _measures(t, spec.get('measures'))):
            pv['notes'].append(f'Money columns mix currencies ({t.head[ci]}): their averages or sums across currencies are '
                               f'not meaningful. Filter to one currency, or group by {t.head[ci]}.')
    pv['sheet'] = sname
    pv['formula_example'] = next((v for _, _, v in cells if isinstance(v, str) and v.startswith('=') and 'IFS' in v),
                                 next((v for _, _, v in cells if isinstance(v, str) and v.startswith('=')), ''))
    if dry_run:
        return _j.dumps(pv)
    with _undo(d, 'Lumi report'):
        return _report_write(d, t, sname, cells, fmts, charts, pv, doc, reuse, exp)


def _rank_plan(t, spec, ms, groups):
    """rank: true → which measure column to rank (the sort one), high→low or low→high, and each group's rank."""
    if not spec.get('rank'):
        return None, True, []
    s = str(spec.get('sort') or '').casefold()
    k = None
    if s and s not in ('label', 'name', 'value'):
        try:
            w = _measures(t, [spec['sort']])[0]
            k = next((j for j, m in enumerate(ms) if m['fn'] == w['fn'] and m['i'] == w['i'] and m['v'] == w['v']), None)
        except ToolError:
            k = next((j for j, m in enumerate(ms) if s in m['head'].casefold()), None)
    if k is None:
        k = next((j for j, m in enumerate(ms) if m['fn'] != 'count'), 0)
    desc = not str(spec.get('order') or '').lower().startswith('asc')
    vals = [_value(ms[k], rs) for _, rs in groups]
    ranks = [1 + sum(1 for w in vals if w is not None and v is not None and (w > v if desc else w < v)) for v in vals]
    return k, desc, ranks


def _report_write(d, t, sname, cells, fmts, charts, pv, doc, reuse=False, exp=()):
    if not reuse:
        d.Sheets.insertNewByName(sname, d.Sheets.Count)
    sh = d.Sheets.getByName(sname)
    _write_cells(d, sh, cells)
    from com.sun.star.awt.FontWeight import BOLD
    for x0, y0, x1, y1, kind in fmts:
        r = sh.getCellRangeByPosition(x0, y0, x1, y1)
        if kind in NF:
            r.NumberFormat = _fmt_key(d, NF[kind])
        elif kind.startswith('nf'):
            r.NumberFormat = int(kind[2:])
        elif kind == 'title':
            r.CharHeight, r.CharWeight = 18, BOLD
        elif kind == 'h2':
            r.CharHeight, r.CharWeight = 13, BOLD
        elif kind == 'head':
            r.CharWeight, r.CellBackColor, r.CharColor = BOLD, 0x111111, 0xFFFFFF
        elif kind == 'kpihead':
            r.CharColor = 0x666666
        elif kind == 'kpi':
            r.CharHeight, r.CharWeight = 16, BOLD
        elif kind == 'total':
            r.CharWeight, r.CellBackColor = BOLD, 0xEEEEEE
    width = max(x for x, _, _ in cells) + 1
    sh.getCellRangeByPosition(0, 3, width - 1, max(y for _, y, _ in cells)).Columns.OptimalWidth = True
    errs = []
    for x, yy, v in cells:
        if isinstance(v, str) and v.startswith('=') and sh.getCellByPosition(x, yy).getError():
            errs.append(f'{_col(x)}{yy + 1}')
    made = 0
    for rng, kind, ctitle, anchor in charts:
        try:
            calc_chart(rng, kind, ctitle, anchor, sname, doc)
            made += 1
        except Exception as e:
            print(f'report chart {rng} failed: {type(e).__name__}: {e}', file=sys.stderr, flush=True)
    try:
        d.CurrentController.setActiveSheet(sh)
    except Exception:
        pass
    if errs:
        return f'Error: sheet "{sname}" was made, but these formulas give an error: {", ".join(errs[:8])}.'
    good = sum(1 for x, yy, v in exp if v is None or abs(sh.getCellByPosition(x, yy).Value - v) <= 1e-6 * max(1, abs(v)))
    return (f'Made sheet "{sname}": {len(pv["kpis"])} headline numbers, {len(pv["tables"])} table(s), {made} chart(s)'
            + (f' ({len(charts) - made} could not be drawn)' if made < len(charts) else '') + '; '
            f'every number is a formula on "{t.sh.Name}". Ctrl+Z undoes it.\n'
            f'Checked: {good} of {len(exp)} formula results match a separate count of the {len(t.rows):,} rows'
            + ('.' if good == len(exp) else ' — the others differ, look at them.'))


@srv.tool('Clean a Calc table over every row. actions: trim (extra spaces), numbers (numbers stored as text → numbers), '
          'duplicates (drop repeated rows, the first is kept), blanks (fill empty cells of the given columns with fill). '
          'columns limits trim/numbers/blanks to those columns. The clean table goes to a NEW sheet and the original '
          'stays as it is.',
          {'actions': {'type': 'array', 'items': {'type': 'string', 'enum': ['trim', 'numbers', 'duplicates', 'blanks']}},
           'columns': {'type': 'array', 'items': S}, 'fill': S, 'name': S, 'sheet': S, 'doc': DOC,
           'dry_run': {'type': 'boolean'}}, ['actions'])
def calc_clean(actions, columns=None, fill='', name='', sheet='', doc='', dry_run=False):
    d = _doc(doc, 'Calc')
    t = _Tab(d, sheet)
    acts = [a for a in (actions or []) if a in ('trim', 'numbers', 'duplicates', 'blanks')]
    if not acts:
        raise ToolError('Say what to clean: trim, numbers, duplicates and/or blanks.')
    cols = [t.col(c) for c in columns] if columns else list(range(len(t.head)))
    if 'blanks' in acts and (not columns or fill in (None, '')):
        raise ToolError('blanks needs the columns to fill and the fill value (e.g. "Unknown" or 0).')
    rows = [list(r) for r in t.rows]
    cnt = {'trim': 0, 'numbers': 0, 'duplicates': 0, 'blanks': 0}
    ex = []
    for y, r in enumerate(rows):
        for i in cols:
            v = r[i]
            if not isinstance(v, str):
                continue
            nv = v
            if 'trim' in acts:
                nv = re.sub(r'[ \t ]+', ' ', nv.replace(' ', ' ')).strip()
            if 'numbers' in acts and _NUMTXT.fullmatch(nv) and not re.match(r'[-+]?0\d', nv):
                nv = float(nv.replace(',', ''))
                cnt['numbers'] += 1
            elif nv != v:
                cnt['trim'] += 1
            if 'blanks' in acts and nv == '':
                nv = _asval(fill)
                cnt['blanks'] += (v == '')
            if nv != v:
                if len(ex) < 6:
                    ex.append([f'{t.letter(i)}{t.first + y}', *_show_change(v, nv)])
                r[i] = nv
    if 'duplicates' in acts:
        seen, keep = set(), []
        for r in rows:
            k = tuple(_key(v) for v in r)
            if k in seen:
                cnt['duplicates'] += 1
                continue
            seen.add(k)
            keep.append(r)
        rows = keep
    bad = sum(1 for r in rows for v in r if isinstance(v, str) and BAD_CHAR in v)
    sname = _unique_sheet(d, name or f'{t.sh.Name} (clean)')
    words = {'trim': 'cells trimmed', 'numbers': 'numbers fixed', 'duplicates': 'duplicate rows dropped', 'blanks': 'blanks filled'}
    summary = ', '.join(f'{cnt[a]:,} {words[a]}' for a in acts)
    notes = [f'The clean table goes to a new sheet "{sname}" ({len(rows):,} rows); "{t.sh.Name}" stays as it is.']
    if bad:
        notes.append(f'{bad:,} cells have broken characters (�): that text was damaged before it reached Calc and cannot '
                     'be repaired; the original file is needed for it.')
    if dry_run:
        return _j.dumps({'summary': summary, 'notes': notes,
                         'tables': [{'title': 'Examples', 'rows': [['Cell', 'Before', 'After']] + ex}] if ex else []})
    with _undo(d, 'Lumi clean'):
        d.Sheets.insertNewByName(sname, d.Sheets.Count)
        sh = d.Sheets.getByName(sname)
        out = [tuple(t.head)] + [tuple(v if isinstance(v, (str, float)) else str(v) for v in r) for r in rows]
        rg = sh.getCellRangeByPosition(0, 0, len(t.head) - 1, len(out) - 1)
        rg.DataArray = tuple(out)
        from com.sun.star.awt.FontWeight import BOLD
        sh.getCellRangeByPosition(0, 0, len(t.head) - 1, 0).CharWeight = BOLD
        rg.Columns.OptimalWidth = True
    back = rg.DataArray[1:]
    left = sum(1 for r in back for v in r if isinstance(v, str) and (v != v.strip() or '  ' in v)) if 'trim' in acts else 0
    return (f'Made sheet "{sname}": {summary}. Ctrl+Z undoes it.\n'
            f'Checked: {len(back):,} rows in the new sheet' + (f', {left} cells with extra spaces left' if 'trim' in acts else '') + '.')


def _show_change(v, nv):
    """Before/after text around the first difference, with spaces shown as ·."""
    if not isinstance(nv, str):
        return f'"{v.strip()}" (text)'[:40], f'{_fmtnum(nv)} (number)'
    k = next((i for i, (a, b) in enumerate(zip(v, nv)) if a != b), min(len(v), len(nv)))
    lo = max(0, k - 14)
    cut = lambda x: ('…' if lo else '') + x[lo:lo + 30].replace(' ', '·') + ('…' if len(x) > lo + 30 else '')
    return cut(v) if v.strip() else '(empty)', cut(nv)


def _safe_col(t, ref):
    try:
        return t.col(ref)
    except ToolError:
        return None


def _semis(f):
    """Formula separators: commas outside quotes become semicolons (Calc's own)."""
    out, q = [], False
    for ch in f:
        if ch == '"':
            q = not q
        out.append(';' if ch == ',' and not q else ch)
    return ''.join(out)


@srv.tool('Add a calculated column to a Calc table: a formula written for the FIRST data row (e.g. "=R2*2", '
          '"=IF(R2>=4,\\"Top\\",\\"Other\\")", "=LEFT(J2,FIND(\\",\\",J2&\\",\\")-1)") that is filled down to the last row. '
          'A column can be named by its heading in brackets: "=IF([Aggregate rating]>=4,\\"Top\\",\\"Other\\")". '
          'It goes in the first empty column right of the table.',
          {'header': S, 'formula': S, 'sheet': S, 'doc': DOC, 'dry_run': {'type': 'boolean'}}, ['header', 'formula'])
def calc_add_column(header, formula, sheet='', doc='', dry_run=False):
    from com.sun.star.sheet.FillDirection import TO_BOTTOM
    d = _doc(doc, 'Calc')
    t = _Tab(d, sheet)
    f = _semis(str(formula).strip())
    f = re.sub(r'\[([^\]]+)\]', lambda m: f'{t.letter(t.col(m.group(1)))}{t.first}', f)
    f = _fix_formula(f if f.startswith('=') else '=' + f)
    f = _lock_other_sheets(f)
    # spaces around operators, outside "quoted text": =B2 - C2 → =B2-C2 (as if typed by hand)
    f = ''.join(p if p.startswith('"') else re.sub(r'\s*([-+*/^&=<>;(),])\s*', r'\1', p)
                for p in re.split(r'("[^"]*")', f)).strip()
    if not f.startswith('='):
        f = '=' + f
    x = t.c0 + len(t.head)
    L = _col(x)
    if re.search(rf'\b{L}\$?{t.first}\b', f.replace('$', '')):
        raise ToolError(f'The formula refers to its own column {L}.')
    sh = t.sh
    um = d.UndoManager
    was = d.isModified()
    um.enterUndoContext('Lumi column')
    try:
        sh.getCellByPosition(x, t.hr).String = header
        c = sh.getCellByPosition(x, t.first - 1)
        c.Formula = f
        n = min(5, len(t.rows))
        rg = sh.getCellRangeByPosition(x, t.first - 1, x, t.first - 2 + (n if dry_run else len(t.rows)))
        rg.fillAuto(TO_BOTTOM, 1)
        res = [(sh.getCellByPosition(x, t.first - 1 + k).String, sh.getCellByPosition(x, t.first - 1 + k).getError())
               for k in range(n)]
        if not dry_run:
            col = sh.getCellRangeByPosition(x, t.first - 1, x, t.last - 1)
            refs = [m.group(1) for m in re.finditer(r'(?<![A-Z$])\$?([A-Z]{1,3})\$?' + str(t.first) + r'\b', f)]
            src = next((t.nf(t.col(r)) for r in refs if _safe_col(t, r) is not None and t.nf(t.col(r))), None)
            is_num = sh.getCellByPosition(x, t.first - 1).Type.value == 'FORMULA' and \
                sh.getCellByPosition(x, t.first - 1).FormulaResultType2 == 1      # FormulaResult.VALUE
            pct = re.search(r'%|\b(percent|pct|share|rate|ratio|margin)\b', header, re.I) and \
                '/' in f and not re.search(r'\*\s*100\b', f)
            if is_num and pct:                         # Variance % = (A-B)/B is a fraction: 0.0%, not ₹0
                col.NumberFormat = _fmt_key(d, "0.0%")
            elif src and is_num:
                col.NumberFormat = src                 # Profit = Sales − Expenses keeps the ₹ format
            sh.getCellRangeByPosition(x, t.hr, x, t.last - 1).Columns.OptimalWidth = True
            done = col.DataArray
    finally:
        um.leaveUndoContext()
    if dry_run or all(e for _, e in res):
        um.undo()
        um.clearRedo()
        d.setModified(was)
        if all(e for _, e in res):
            raise ToolError(f'The formula {f} gives an error (Err:{res[0][1]}) on row {t.first}; fix it.')
        return _j.dumps({'summary': f'Column {L} "{header}" = {f}, filled down rows {t.first}–{t.last}',
                         'tables': [{'title': 'First rows', 'rows': [['Row', header]] + [[str(t.first + k), v] for k, (v, e) in enumerate(res)]}]})
    errs = sum(1 for k in range(len(t.rows)) if sh.getCellByPosition(x, t.first - 1 + k).getError()) if len(t.rows) <= 20000 else 0
    vals = [r[0] for r in done]
    if all(_isnum(v) for v in vals if v != ''):
        nums = [v for v in vals if _isnum(v)]
        spread = f'min {_fmtnum(min(nums))}, max {_fmtnum(max(nums))}, total {_fmtnum(sum(nums))}' if nums else 'no numbers'
    else:
        c = {}
        for v in vals:
            c[v] = c.get(v, 0) + 1
        spread = ', '.join(f'{k} {n:,}' for k, n in sorted(c.items(), key=lambda z: -z[1])[:6])
    return (f'Added column {L} "{header}" ({f}) to rows {t.first}–{t.last}. Ctrl+Z undoes it.\n'
            f'Checked: {len(vals):,} rows filled, {errs} errors; {spread}.')


@srv.tool('Sort a Calc table by one or two columns; rows stay together and the heading row stays on top.',
          {'by': S, 'order': {'type': 'string', 'enum': ['asc', 'desc']}, 'then_by': S,
           'then_order': {'type': 'string', 'enum': ['asc', 'desc']}, 'sheet': S, 'doc': DOC, 'dry_run': {'type': 'boolean'}},
          ['by'])
def calc_sort(by, order='asc', then_by='', then_order='asc', sheet='', doc='', dry_run=False):
    d = _doc(doc, 'Calc')
    t = _Tab(d, sheet)
    keys = [(t.col(by), str(order).lower().startswith('desc'))] + ([(t.col(then_by), str(then_order).lower().startswith('desc'))] if then_by else [])
    if dry_run:
        rows = list(t.rows)
        for i, desc in reversed(keys):
            nums = [r for r in rows if _isnum(r[i])]
            txt = [r for r in rows if not _isnum(r[i]) and r[i] != '']
            blank = [r for r in rows if r[i] == '']
            nums.sort(key=lambda r: r[i], reverse=desc)
            txt.sort(key=lambda r: r[i].casefold(), reverse=desc)
            rows = (txt + nums if desc else nums + txt) + blank
        show = [keys[0][0]] + ([keys[1][0]] if len(keys) > 1 else []) + [k for k in range(min(3, len(t.head))) if k not in [kk for kk, _ in keys]][:2]
        return _j.dumps({'summary': 'Sort rows ' + f'{t.first}–{t.last} by ' + ', then '.join(f'{t.head[i]} ({"high→low" if desc else "low→high"})' for i, desc in keys),
                         'tables': [{'title': 'First rows after sorting', 'rows': [[t.head[i] for i in show]] +
                                     [[_fmtnum(r[i]) if _isnum(r[i]) else str(r[i])[:30] for i in show] for r in rows[:6]]}]})
    rg = t.sh.getCellRangeByPosition(t.c0, t.hr, t.c0 + len(t.head) - 1, t.last - 1)
    fields = []
    for i, desc in keys:
        f = uno.createUnoStruct('com.sun.star.table.TableSortField')
        f.Field, f.IsAscending, f.IsCaseSensitive = i, not desc, False
        fields.append(f)
    desc = rg.createSortDescriptor()
    for p in desc:
        if p.Name == 'SortFields':
            p.Value = uno.Any('[]com.sun.star.table.TableSortField', tuple(fields))
        elif p.Name == 'ContainsHeader':
            p.Value = True
    with _undo(d, 'Lumi sort'):
        uno.invoke(rg, 'sort', (desc,))
    i, desc = keys[0]
    col = [r[0] for r in t.sh.getCellRangeByPosition(t.c0 + i, t.first - 1, t.c0 + i, t.last - 1).DataArray]
    nums = [v for v in col if _isnum(v)]
    ok = all((a >= b) if desc else (a <= b) for a, b in zip(nums, nums[1:]))
    return (f'Sorted rows {t.first}–{t.last} by ' + ', then '.join(t.head[i] for i, _ in keys) + '. Ctrl+Z undoes it.\n'
            f'Checked: {t.head[i]} is ' + ('in order' if ok else 'NOT fully in order') + f' over all {len(col):,} rows.')


def _unused_values(t, ask, conds):
    """Values the request names (e.g. "North", a Region) that no condition uses: the model forgot a filter."""
    if not ask:
        return []
    low = ' ' + re.sub(r'[^\w₹.]+', ' ', str(ask).casefold()) + ' '
    used = {str(x).casefold() for _, _, x in conds}
    heads = {h.casefold() for h in t.head}
    norm = lambda v: re.sub(r'[^\w₹.]+', ' ', str(v).casefold()).strip()
    allvals = set()
    cols = []
    for ci, h in enumerate(t.head):
        vals = {r[ci] for r in t.rows if isinstance(r[ci], str) and r[ci].strip()}
        allvals |= {norm(v) for v in vals} if len(vals) <= 2000 else set()
        cols.append((h, vals))
    # a longer value the request names ("Loaded Nachos") covers its words ("Nachos")
    named = {k for k in allvals if len(k) >= 3 and f' {k} ' in low} | {norm(u) for u in used}
    miss = []
    for h, vals in cols:
        if not vals or len(vals) > 60:
            continue
        for v in vals:
            k = norm(v)
            if len(k) >= 3 and k not in heads and f' {k} ' in low and v.casefold() not in used and \
                    not any(k != n and f' {k} ' in f' {n} ' for n in named):
                miss.append((v, h))
    return miss[:3]


@srv.tool('Copy the rows of a Calc table that match filters into a NEW sheet (the original stays): where = '
          '[{"column", "op", "value"}] (op: equal, not_equal, greater, less, greater_equal, less_equal, contains); '
          'columns (optional) = which columns to keep; sort_by / order optional; top = at most this many rows.',
          {'where': {'type': 'array', 'items': {}}, 'columns': {'type': 'array', 'items': S}, 'sort_by': S,
           'order': {'type': 'string', 'enum': ['asc', 'desc']}, 'top': I, 'name': S, 'sheet': S, 'doc': DOC,
           'dry_run': {'type': 'boolean'}, 'ask': S})
def calc_filter_copy(where=None, columns=None, sort_by='', order='desc', top=0, name='', sheet='', doc='', dry_run=False, ask=''):
    d = _doc(doc, 'Calc')
    t = _Tab(d, sheet)
    conds = _conds(t, where)
    miss = _unused_values(t, ask, conds) if dry_run else []
    if miss:
        raise ToolError('The request names ' + ', '.join(f'"{v}" (a value of {h})' for v, h in miss) +
                        ' but no condition uses it. Add the condition, e.g. {"column": "' + miss[0][1] + '", "op": "equal", "value": "' + miss[0][0] + '"}.')
    rows = _filter(t, conds)
    if sort_by:
        i = t.col(sort_by)
        desc = str(order).lower().startswith('desc')
        rows = sorted([r for r in rows if r[i] != ''], key=lambda r: (not _isnum(r[i]), r[i] if _isnum(r[i]) else str(r[i]).casefold()),
                      reverse=desc) + [r for r in rows if r[i] == '']
        if desc:      # numbers first when high→low as well
            rows = [r for r in rows if _isnum(r[i])] + [r for r in rows if not _isnum(r[i])]
    if top:
        rows = rows[:int(top)]
    cols = [t.col(c) for c in columns] if columns else list(range(len(t.head)))
    if not rows:
        raise ToolError('No rows match these filters.')
    sname = _unique_sheet(d, name or 'Filtered')
    head = [t.head[i] for i in cols]
    fl = ' and '.join(f'{t.head[i]} {WOPS[op] or "contains"} {_fmtnum(x) if _isnum(x) else x}' for i, op, x in conds) or 'all rows'
    if dry_run:
        return _j.dumps({'summary': f'{len(rows):,} of {len(t.rows):,} rows ({fl}) → new sheet "{sname}"',
                         'tables': [{'title': 'First rows', 'rows': [head] + [[_fmtnum(r[i]) if _isnum(r[i]) else str(r[i])[:30] for i in cols] for r in rows[:6]]}]})
    with _undo(d, 'Lumi filter'):
        d.Sheets.insertNewByName(sname, d.Sheets.Count)
        sh = d.Sheets.getByName(sname)
        out = [tuple(head)] + [tuple(r[i] for i in cols) for r in rows]
        rg = sh.getCellRangeByPosition(0, 0, len(cols) - 1, len(out) - 1)
        rg.DataArray = tuple(out)
        from com.sun.star.awt.FontWeight import BOLD
        sh.getCellRangeByPosition(0, 0, len(cols) - 1, 0).CharWeight = BOLD
        rg.Columns.OptimalWidth = True
    back = sh.getCellRangeByPosition(0, 1, len(cols) - 1, len(out) - 1).DataArray
    pos = {i: cols.index(i) for i, _, _ in conds if i in cols}
    ok = sum(1 for r in back if all(_hit(r[pos[i]], op, x) for i, op, x in conds if i in pos))
    return (f'Copied {len(rows):,} rows ({fl}) to new sheet "{sname}". Ctrl+Z undoes it.\n'
            f'Checked: {ok:,} of {len(back):,} copied rows meet the conditions.')


@srv.tool('Highlight whole ROWS of a Calc table whose values meet conditions (conditional formatting that follows the '
          'data): where = [{"column", "op", "value"}] (all must hold; op: equal, not_equal, greater, less, greater_equal, '
          'less_equal, contains), color = green, red, yellow, blue, orange, grey, purple, pink, teal or #RRGGBB.',
          {'where': {'type': 'array', 'items': {}}, 'color': S, 'sheet': S, 'doc': DOC, 'dry_run': {'type': 'boolean'}, 'ask': S},
          ['where', 'color'])
def calc_highlight_rows(where, color='yellow', sheet='', doc='', dry_run=False, ask=''):
    d = _doc(doc, 'Calc')
    t = _Tab(d, sheet)
    conds = _conds(t, where)
    miss = _unused_values(t, ask, conds) if dry_run else []
    if miss:
        raise ToolError('The request names ' + ', '.join(f'"{v}" (a value of {h})' for v, h in miss) +
                        ' but no condition uses it. Add the condition, e.g. {"column": "' + miss[0][1] + '", "op": "equal", "value": "' + miss[0][0] + '"}.')
    if not conds:
        raise ToolError('Say which rows: where = [{"column": "Sales", "op": "less", "value": 50000}].')
    col = _color(color or 'yellow')
    rows = _filter(t, conds)
    parts = []
    for i, op, x in conds:
        ref = f'${t.letter(i)}{t.first}'
        if op == 'contains':
            parts.append(f'ISNUMBER(SEARCH({_lit(str(x))};{ref}))')
        elif _isnum(x):
            parts.append(f'AND(ISNUMBER({ref});{ref}{WOPS[op]}{_lit(x)})')
        else:
            parts.append(f'{ref}{WOPS[op]}{_lit(x)}')
    f = parts[0] if len(parts) == 1 else 'AND(' + ';'.join(parts) + ')'
    rng = f'{t.letter(0)}{t.first}:{t.letter(len(t.head) - 1)}{t.last}'
    fl = ' and '.join(f'{t.head[i]} {WOPS[op] or "contains"} {_fmtnum(x) if _isnum(x) else x}' for i, op, x in conds)
    if dry_run:
        show = list(dict.fromkeys([i for i, _, _ in conds] + list(range(min(3, len(t.head))))))[:4]
        return _j.dumps({'summary': f'{len(rows):,} of {len(t.rows):,} rows ({fl}) get a {color} background, '
                                    f'rule =  {f.replace(";", ",")} on {rng}',
                         'tables': [{'title': 'First rows that will be highlighted', 'rows': [[t.head[i] for i in show]] +
                                     [[_fmtnum(r[i]) if _isnum(r[i]) else str(r[i])[:28] for i in show] for r in rows[:6]]}]})
    styles = d.StyleFamilies.getByName('CellStyles')
    name = f'Lumi row {col:06X}'
    if not styles.hasByName(name):
        st = d.createInstance('com.sun.star.style.CellStyle')
        styles.insertByName(name, st)
        st.CellBackColor = col
        dark = (col >> 16) * 0.3 + ((col >> 8) & 255) * 0.59 + (col & 255) * 0.11 < 110
        st.CharColor = 0xFFFFFF if dark else 0x111111
    r = t.sh.getCellRangeByName(rng)
    with _undo(d, 'Lumi highlight'):
        cf = r.ConditionalFormat
        base = uno.createUnoStruct('com.sun.star.table.CellAddress')   # relative refs count from here
        base.Sheet, base.Column, base.Row = r.RangeAddress.Sheet, 0, t.first - 1
        cf.addNew((_prop('Operator', uno.Enum('com.sun.star.sheet.ConditionOperator', 'FORMULA')),
                   _prop('Formula1', f), _prop('StyleName', name), _prop('SourcePosition', base)))
        r.ConditionalFormat = cf
    return (f'Highlighted rows of {rng} where {fl} ({color}). Ctrl+Z undoes it.\n'
            f'Checked: {len(rows):,} of {len(t.rows):,} rows meet the rule and are coloured.')


@srv.tool('Write a table that was read from a picture into a NEW sheet (Lumi\'s scan; values are already typed): '
          'rows (first = headings; numbers as numbers, formulas as "=…"), formats per column ({code, lang, country} or '
          'null), flags [[row, col, reason]] for cells to check, total_row, expect [[row, col, value]] for formula '
          'cells (the picture\'s own numbers), roles {row: section|subtotal|tax|fee|total}.',
          {'rows': {'type': 'array', 'items': {'type': 'array', 'items': {}}}, 'formats': {'type': 'array', 'items': {}},
           'flags': {'type': 'array', 'items': {}}, 'total_row': I, 'expect': {'type': 'array', 'items': {}},
           'roles': {'type': 'object'}, 'name': S, 'doc': DOC}, ['rows'])
def calc_scan_table(rows, formats=None, flags=None, total_row=None, expect=None, name='', doc='', roles=None):
    from com.sun.star.awt.FontWeight import BOLD
    d = _doc(doc, 'Calc')
    if not rows or len(rows) < 2:
        raise ToolError('The table needs a heading row and at least one row.')
    w = max(len(r) for r in rows)
    sname = _unique_sheet(d, re.sub(r'[\[\]*?:/\\]', ' ', name or 'Scan').strip()[:31] or 'Scan')
    cells = [(x, y, v) for y, r in enumerate(rows) for x, v in enumerate(r) if v not in ('', None)]
    with _undo(d, 'Lumi scan'):
        d.Sheets.insertNewByName(sname, d.Sheets.Count)
        sh = d.Sheets.getByName(sname)
        _write_cells(d, sh, [(x, y, float(v) if isinstance(v, int) and not isinstance(v, bool) else v) for x, y, v in cells])
        for c, f in enumerate(formats or []):
            if not f or not f.get('code'):
                continue
            loc = uno.createUnoStruct('com.sun.star.lang.Locale')
            loc.Language, loc.Country = f.get('lang') or '', f.get('country') or ''
            k = d.NumberFormats.queryKey(f['code'], loc, False)
            k = k if k != -1 else d.NumberFormats.addNew(f['code'], loc)
            sh.getCellRangeByPosition(c, 1, c, len(rows) - 1).NumberFormat = k
        hr = sh.getCellRangeByPosition(0, 0, w - 1, 0)
        hr.CharWeight, hr.CellBackColor, hr.CharColor = BOLD, 0x111111, 0xFFFFFF
        for r, kind in (roles or {}).items():       # sections bold; subtotal shaded; total below
            rr = sh.getCellRangeByPosition(0, int(r), w - 1, int(r))
            if kind == 'section':
                rr.CharWeight = BOLD
            elif kind == 'subtotal':
                rr.CharWeight, rr.CellBackColor = BOLD, 0xF5F5F5
        if total_row:
            tr = sh.getCellRangeByPosition(0, int(total_row), w - 1, int(total_row))
            tr.CharWeight, tr.CellBackColor = BOLD, 0xEEEEEE
        for r, c, why in flags or []:
            cell = sh.getCellByPosition(int(c), int(r))
            cell.CellBackColor = 0xFFF1B8
            sh.Annotations.insertNew(cell.CellAddress, f'Lumi: please check — {why}.')
        sh.getCellRangeByPosition(0, 0, w - 1, len(rows) - 1).Columns.OptimalWidth = True
        try:
            d.CurrentController.setActiveSheet(sh)
        except Exception:
            pass
    good = [1 for r, c, v in expect or [] if abs(sh.getCellByPosition(int(c), int(r)).Value - float(v)) <= 0.006 * max(1, abs(float(v)))]
    errs = [f'{_col(x)}{y + 1}' for x, y, v in cells if isinstance(v, str) and v.startswith('=') and sh.getCellByPosition(x, y).getError()]
    nums = sum(1 for _, _, v in cells if isinstance(v, (int, float)) and not isinstance(v, bool))
    return (f'Made sheet "{sname}": {len(rows) - 1} rows × {w} columns from the picture. Ctrl+Z undoes it.\n'
            f'Checked: {len(good)} of {len(expect or [])} formulas give the picture\'s own numbers; {nums} numbers stored as numbers'
            + (f'; formula errors in {", ".join(errs)}' if errs else '') + (f'; {len(flags)} cells marked yellow to check' if flags else '') + '.')


@srv.tool('Look up LibreOffice Calc functions and how-tos in this computer\'s LibreOffice reference: exact syntax '
          '(argument order, ";" separators), functions Excel has that LibreOffice lacks and what to use, fonts, colours, '
          'number formats, chart types, recipes (budget vs actual, average order value, lookups, dates). '
          'query = words or function names, e.g. "XLOOKUP", "percent of total", "month from a date".',
          {'query': S}, ['query'])
def calc_help(query):
    from kb import lookup as KB
    t = KB.context(query, notes=3, funcs=8, limit=5000)
    if re.search(r'\bfonts?\b|typeface', query, re.I):
        t += '\n\nFonts installed: ' + ', '.join(KB.fonts()[:120])
    return (f'From {KB.version()} on this computer:\n\n' + t) if t else 'Nothing found: try other words or a function name.'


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


def _free_name(d, name):
    n, base = 1, name
    while d.GraphicObjects.hasByName(name):
        n += 1
        name = f'{base} {n}'
    return name


@srv.tool('Put a picture into a Writer document, centred on its own line: where = end (default) or after:N '
          '(after paragraph N). width_cm optional (default 15). caption optional (a line under it). name optional '
          '(e.g. "Chart 1" for a chart picture).',
          {'path': S, 'where': S, 'width_cm': {'type': 'number'}, 'caption': S, 'name': S, 'doc': DOC}, ['path'])
def writer_insert_image(path, where='end', width_cm=15, caption='', doc='', name=''):
    from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK
    from com.sun.star.text.TextContentAnchorType import AS_CHARACTER
    from com.sun.star.style.ParagraphAdjust import CENTER
    d = _doc(doc, 'Writer')
    g, pw, ph = _graphic(path)
    T = d.Text
    w = (where or 'end').strip().lower()
    if w == 'cursor':                         # below the paragraph the cursor is in (the panel's Pictures)
        ctrl = d.CurrentController
        vc = ctrl.getViewCursor() if ctrl else None
        if vc is None:
            w = 'end'
        else:
            c = T.createTextCursorByRange(vc.getEnd())
            c.gotoEndOfParagraph(False)
            T.insertControlCharacter(c, PARAGRAPH_BREAK, False)
            w = 'after cursor'
    if w == 'after cursor':
        pass
    elif w.startswith('after'):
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
    if name:
        try:
            o.Name = _free_name(d, name)
        except Exception:
            pass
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
    if n == -1:                               # the slide on screen (the panel's Pictures)
        n = pages.Count
        try:
            cur = d.CurrentController.CurrentPage
            n = next(i + 1 for i in range(pages.Count) if pages.getByIndex(i) == cur)
        except Exception:
            pass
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


@srv.tool('Style every slide of an Impress presentation with one of Lumi\'s designs: business, pitch, sales, marketing, '
          'corporate, modern, academic or editorial (colours, fonts, title slide, decorations). Ctrl+Z undoes it.',
          {'theme': {'type': 'string', 'enum': ['business', 'pitch', 'sales', 'marketing', 'corporate', 'modern', 'academic', 'editorial']},
           'doc': DOC}, ['theme'])
def impress_theme(theme, doc=''):
    d = _doc(doc, 'Impress')
    import json as _js
    presets = _js.load(open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'design_themes.json')))['presets']
    key = (theme or 'business').lower()
    key = {'light': 'corporate', 'dark': 'pitch', 'monochrome': 'business'}.get(key, key)   # older names
    th = dict(presets.get(key) or presets['business'], key=key)
    r = _js.loads(srv._tools['design_apply'][0](ops=[{'op': 'theme', 'theme': th, 'group': 'impress-theme'}], doc=doc))
    if not r or not r[0]['ok']:
        raise ToolError('The design could not be applied: ' + (r[0]['text'] if r else 'unknown error'))
    return f'{th["label"]} design on {d.DrawPages.Count} slides. Ctrl+Z undoes it.'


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


# ----- Lumi's design step (Writer + Impress formatting; internal tools, hidden from the notch chat) -----
import office_design_tools
def _design_graphic(path):
    """Lumi's own design backgrounds only (~/.local/share/dot-ui/design-backgrounds): not a user path."""
    base = os.path.realpath(os.path.join(os.environ.get('XDG_DATA_HOME') or os.path.expanduser('~/.local/share'), 'dot-ui', 'design-backgrounds'))
    rp = os.path.realpath(path)
    if not rp.startswith(base + os.sep) and not rp.startswith(os.path.realpath(tempfile.gettempdir()) + os.sep + 'lumi-design-bg'):
        raise ToolError('not a design background')
    _desktop()
    gp = _rctx.ServiceManager.createInstanceWithContext('com.sun.star.graphic.GraphicProvider', _rctx)
    g = gp.queryGraphic((_prop('URL', uno.systemPathToFileUrl(rp)),))
    if g is None:
        raise ToolError('background picture unreadable')
    return g


office_design_tools.register(srv, {'_doc': _doc, '_kind': _kind, '_prop': _prop, '_url': _url, 'ToolError': ToolError, 'F': F, 'DOC': DOC,
                                   '_design_graphic': _design_graphic})

if __name__ == '__main__':
    srv.run()

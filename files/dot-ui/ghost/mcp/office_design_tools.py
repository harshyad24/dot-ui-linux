"""Lumi's design step for LibreOffice (Writer + Impress): render, measure, format, undo. Loaded by office_server.py.

Internal tools (all named design_*; Lumi's notch chat never sees them):
  design_render     a PDF copy of the open document (the document itself is untouched) -> one PNG per page + the
                    words on each page with their boxes (pdftotext), so overflow is measured, not guessed
  design_layout     every item with an id: Writer paragraphs/pictures/tables, Impress shapes with exact boxes
  design_begin      start a design session: a backup copy, a content fingerprint, an empty change journal
  design_apply      run formatting operations (a theme or single fixes). Every property changed is journalled
  design_revert     put back the changes of some groups (or all), newest first
  design_fingerprint  the words, table cells and pictures: must be the same before and after formatting

Only formatting is touched: fonts, sizes, colours, spacing, margins, backgrounds, positions, sizes and wrapping of
pictures and tables. Words, numbers, table cells and the pictures themselves are never changed.
"""
import hashlib, json, os, re, subprocess, tempfile, time
import uno

S, I, N = {'type': 'string'}, {'type': 'integer'}, {'type': 'number'}
H = {}                                  # helpers from office_server: _doc, _kind, _prop, _url, _style_name, ToolError, F
SESS = {}                               # doc runtime id -> {'journal': [...], 'backup': path, 'fp': str}
MM = 100                                # 1/100 mm per mm


def _err(msg):
    return H['ToolError'](msg)


def _key(d):
    try:
        return d.RuntimeUID
    except Exception:
        return d.Title


def _rgb(c, default=0x000000):
    if isinstance(c, int):
        return c
    s = str(c or '').strip().lstrip('#')
    if re.fullmatch(r'[0-9a-fA-F]{6}', s):
        return int(s, 16)
    return default


def _lum(c):
    r, g, b = [((c >> s) & 255) / 255 for s in (16, 8, 0)]
    f = lambda v: v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)


def contrast(a, b):
    la, lb = sorted((_lum(a), _lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def _readable(fg, bg):
    """A text colour that reads on bg: fg if the contrast is good, else near-black or near-white."""
    if contrast(fg, bg) >= 4.5:
        return fg
    return 0x111111 if _lum(bg) > 0.4 else 0xF5F5F5


def _has_prop(obj, prop):
    try:
        return obj.getPropertySetInfo().hasPropertyByName(prop)
    except Exception:
        return False


# ------------------------------------------------------------------ journal: every change can be put back
class Journal:
    def __init__(self, sess, group):
        self.s, self.g = sess, group

    def set(self, obj, prop, value):
        if prop in ('Position', 'Size') and hasattr(obj, 'getPosition') and not _has_prop(obj, prop):
            old = obj.getPosition() if prop == 'Position' else obj.getSize()
            if (old.X, old.Y) == (value.X, value.Y) if prop == 'Position' else (old.Width, old.Height) == (value.Width, value.Height):
                return False
            (obj.setPosition if prop == 'Position' else obj.setSize)(value)
            self.s['journal'].append({'g': self.g, 'k': 'geom', 'obj': obj, 'prop': prop, 'old': old})
            return True
        try:
            old = obj.getPropertyValue(prop)
        except Exception:
            old = None
        try:
            if old is not None and old == value:
                return False
        except Exception:
            pass
        obj.setPropertyValue(prop, value)
        self.s['journal'].append({'g': self.g, 'k': 'prop', 'obj': obj, 'prop': prop, 'old': old})
        return True

    def added(self, page, shape):
        self.s['journal'].append({'g': self.g, 'k': 'shape', 'obj': page, 'shape': shape})

    def removed(self, page, shape):     # never used for content; kept for accent shapes Lumi itself made
        self.s['journal'].append({'g': self.g, 'k': 'unremove', 'obj': page, 'shape': shape})


def _undo_tail(sess, before):
    tail = sess['journal'][before:]
    sess['journal'] = sess['journal'][:before]
    _revert({'journal': tail, 'doc': sess.get('doc')})


def _revert(sess, groups=None):
    n, keep = 0, []
    for e in reversed(sess['journal']):
        if groups is not None and e['g'] not in groups:
            keep.append(e)
            continue
        try:
            if e['k'] == 'prop':
                if e['old'] is None and e['prop'] == 'Background' and sess.get('doc') is not None:
                    from com.sun.star.drawing.FillStyle import NONE as FNONE
                    b = sess['doc'].createInstance('com.sun.star.drawing.Background')
                    b.FillStyle = FNONE
                    e['obj'].setPropertyValue('Background', b)
                elif e['old'] is None:
                    try:
                        e['obj'].setPropertyToDefault(e['prop'])
                    except Exception:
                        pass
                else:
                    e['obj'].setPropertyValue(e['prop'], e['old'])
            elif e['k'] == 'geom':
                (e['obj'].setPosition if e['prop'] == 'Position' else e['obj'].setSize)(e['old'])
            elif e['k'] == 'shape':
                e['obj'].remove(e['shape'])
            elif e['k'] == 'unremove':
                e['obj'].add(e['shape'])
            n += 1
        except Exception:
            pass
    sess['journal'] = list(reversed(keep))
    return n


# ------------------------------------------------------------------ fingerprint: words, cells, pictures
def _texts_writer(d):
    out = []
    e = d.Text.createEnumeration()
    while e.hasMoreElements():
        p = e.nextElement()
        if p.supportsService('com.sun.star.text.TextTable'):
            for c in p.getCellNames():
                out.append('T:' + p.getCellByName(c).getString())
        else:
            out.append(p.getString())
    for i in range(d.GraphicObjects.Count):
        g = d.GraphicObjects.getByIndex(i)
        try:
            px = g.Graphic.SizePixel
            out.append(f'G:{px.Width}x{px.Height}')
        except Exception:
            out.append('G:?')
    for i in range(d.EmbeddedObjects.Count):
        out.append('E:' + d.EmbeddedObjects.getByIndex(i).Name)
    return out


def _texts_impress(d):
    out = []
    for n in range(d.DrawPages.Count):
        pg = d.DrawPages.getByIndex(n)
        for i in range(pg.Count):
            sh = pg.getByIndex(i)
            if (sh.Name or '').startswith('lumi-'):
                continue
            t = sh.ShapeType
            if 'Graphic' in t:
                try:
                    px = sh.Graphic.SizePixel
                    out.append(f'{n}:G:{px.Width}x{px.Height}')
                except Exception:
                    out.append(f'{n}:G:?')
            elif 'TableShape' in t:
                m = sh.Model
                for r in range(m.Rows.Count):
                    for c in range(m.Columns.Count):
                        out.append(f'{n}:T:' + m.getCellByPosition(c, r).getString())
            elif hasattr(sh, 'String'):
                out.append(f'{n}:' + sh.String)
    return out


def fingerprint(d):
    k = H['_kind'](d)
    parts = _texts_writer(d) if k == 'Writer' else _texts_impress(d) if k in ('Impress', 'Draw') else []
    return hashlib.sha1('\x1e'.join(parts).encode()).hexdigest(), len(parts)


# ------------------------------------------------------------------ render: PDF copy -> PNG pages + word boxes
def _words(pdf):
    html = subprocess.run(['pdftotext', '-bbox', pdf, '-'], capture_output=True, text=True, timeout=120).stdout
    pages = []
    for m in re.finditer(r'<page width="([\d.]+)" height="([\d.]+)">(.*?)</page>', html, re.S):
        ws = [{'x0': float(a), 'y0': float(b), 'x1': float(c), 'y1': float(e), 't': re.sub(r'&\w+;', '?', t)}
              for a, b, c, e, t in re.findall(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>', m.group(3))]
        pages.append({'w': float(m.group(1)), 'h': float(m.group(2)), 'words': ws})
    return pages


def render(d, outdir, dpi=72, pages=None):
    os.makedirs(outdir, exist_ok=True)
    k = H['_kind'](d)
    flt = {'Writer': 'writer_pdf_Export', 'Impress': 'impress_pdf_Export', 'Draw': 'draw_pdf_Export'}.get(k)
    if not flt:
        raise _err('Design works on Writer documents and Impress presentations.')
    stamp = time.strftime('%H%M%S') + f'-{int(time.time() * 1000) % 1000:03d}'
    pdf = os.path.join(outdir, f'render-{stamp}.pdf')
    d.storeToURL(H['_url'](pdf), (H['_prop']('FilterName', flt),))       # a copy: the open document stays as it is
    prefix = os.path.join(outdir, f'page-{stamp}')
    subprocess.run(['pdftoppm', '-r', str(int(dpi)), '-png', pdf, prefix], check=True, timeout=300)
    pngs = sorted(f for f in os.listdir(outdir) if f.startswith(f'page-{stamp}') and f.endswith('.png'))
    info = _words(pdf)
    res = []
    for i, f in enumerate(pngs):
        if pages and (i + 1) not in pages:
            continue
        pg = info[i] if i < len(info) else {'w': 0, 'h': 0, 'words': []}
        res.append({'n': i + 1, 'png': os.path.join(outdir, f), 'w_pt': pg['w'], 'h_pt': pg['h'], 'words': pg['words']})
    return {'pdf': pdf, 'count': len(pngs), 'pages': res}


# ------------------------------------------------------------------ layout: items with ids
PT = 72 / 25.4 / MM                     # 1/100 mm -> pt


def _box(sh):
    p, s = sh.Position, sh.Size
    return [p.X, p.Y, s.Width, s.Height]


def _role(sh):
    t = sh.ShapeType
    if 'TitleText' in t:
        return 'title'
    if 'Subtitle' in t:
        return 'subtitle'
    if 'Outliner' in t:
        return 'body'
    if 'Graphic' in t:
        return 'picture'
    if 'TableShape' in t:
        return 'table'
    if 'OLE2' in t:
        return 'chart'
    if hasattr(sh, 'String') and sh.String:
        return 'text'
    return 'shape'


def _impress_layout(d):
    pages, items = [], []
    for n in range(d.DrawPages.Count):
        pg = d.DrawPages.getByIndex(n)
        W, Hh = pg.Width, pg.Height
        ids = []
        for i in range(pg.Count):
            sh = pg.getByIndex(i)
            if (sh.Name or '').startswith('lumi-'):
                continue
            role = _role(sh)
            it = {'id': len(items) + 1, 'page': n + 1, 'idx': i, 'role': role, 'box': _box(sh)}
            if hasattr(sh, 'String') and role not in ('picture', 'table', 'chart'):
                it['text'] = sh.String[:160]
                it['lines'] = len([x for x in sh.String.split('\n') if x.strip()])
                it['chars'] = len(sh.String)
                try:
                    it['pt'] = round(sh.CharHeight, 1)
                    it['font'] = sh.CharFontName
                except Exception:
                    pass
            if role == 'picture':
                try:
                    px = sh.Graphic.SizePixel
                    it['px'] = [px.Width, px.Height]
                except Exception:
                    pass
            items.append(it)
            ids.append(it['id'])
        pages.append({'n': n + 1, 'w': W, 'h': Hh, 'items': ids})
    return {'app': 'impress', 'pages': pages, 'items': items}


def _writer_page(vc, rng):
    try:
        vc.gotoRange(rng, False)
        return vc.getPage()
    except Exception:
        return 0


def _writer_layout(d, objs=None):
    ps = d.StyleFamilies.getByName('PageStyles').getByName('Standard')
    text_w = ps.Width - ps.LeftMargin - ps.RightMargin
    ctrl = d.CurrentController
    vc = ctrl.getViewCursor() if ctrl else None
    keep = None
    if vc is not None:
        try:
            keep = d.Text.createTextCursorByRange(vc.getStart())
        except Exception:
            keep = None
    items = []
    e = d.Text.createEnumeration()
    while e.hasMoreElements():
        p = e.nextElement()
        if p.supportsService('com.sun.star.text.TextTable'):
            it = {'id': len(items) + 1, 'role': 'table', 'name': p.Name, 'rows': p.Rows.Count, 'cols': p.Columns.Count,
                  'width': p.Width if hasattr(p, 'Width') else 0}
            try:
                it['page'] = _writer_page(vc, p.getCellByName('A1').getStart()) if vc else 0
                names = p.getCellNames()
                it['last_page'] = _writer_page(vc, p.getCellByName(names[-1]).getStart()) if vc else 0
            except Exception:
                it['page'] = 0
            items.append(it)
            if objs is not None:
                objs.append(p)
            continue
        s = p.getString()
        st = p.ParaStyleName
        role = 'title' if st == 'Title' else 'heading' if st.startswith('Heading') else 'caption' if st in ('Caption', 'Figure', 'Table') else 'paragraph'
        has_pic = False
        pe = p.createEnumeration()
        while pe.hasMoreElements():
            portion = pe.nextElement()
            if portion.TextPortionType == 'Frame':
                has_pic = True
        if not s.strip() and not has_pic:
            continue
        it = {'id': len(items) + 1, 'role': role, 'style': st, 'text': s[:140], 'chars': len(s)}
        try:
            it['pt'] = round(p.CharHeight, 1)
            it['font'] = p.CharFontName
        except Exception:
            pass
        if vc is not None:
            it['page'] = _writer_page(vc, p.getStart())
        if has_pic and not s.strip():
            continue                                    # the picture's own line: the picture item below covers it
        items.append(it)
        if objs is not None:
            objs.append(p)
    for i in range(d.GraphicObjects.Count):
        g = d.GraphicObjects.getByIndex(i)
        it = {'id': len(items) + 1, 'role': 'chart' if (g.Name or '').lower().startswith('chart') else 'picture', 'name': g.Name,
              'w': g.Width, 'h': g.Height, 'anchor': str(g.AnchorType.value)}
        try:
            px = g.Graphic.SizePixel
            it['px'] = [px.Width, px.Height]
        except Exception:
            pass
        if vc is not None:
            it['page'] = _writer_page(vc, g.getAnchor())
        items.append(it)
        if objs is not None:
            objs.append(g)
    if vc is not None and keep is not None:
        try:
            vc.gotoRange(keep, False)
        except Exception:
            pass
    pages = max([it.get('page', 1) for it in items] + [1])
    return {'app': 'writer', 'text_w': text_w, 'page_w': ps.Width, 'page_h': ps.Height,
            'margins': [ps.TopMargin, ps.BottomMargin, ps.LeftMargin, ps.RightMargin], 'pages': pages, 'items': items}


def layout(d):
    k = H['_kind'](d)
    if k == 'Writer':
        return _writer_layout(d)
    if k in ('Impress', 'Draw'):
        return _impress_layout(d)
    raise _err('Design works on Writer documents and Impress presentations.')


# ------------------------------------------------------------------ Writer formatting
def _wobj(d, lay_id):
    """The live object for a Writer layout id (ids come from the latest design_layout read)."""
    objs = []
    lay = _writer_layout(d, objs)
    for it, o in zip(lay['items'], objs):
        if it['id'] == lay_id:
            return it, o
    raise _err(f'No item {lay_id}.')


def _para_style(d, name):
    fam = d.StyleFamilies.getByName('ParagraphStyles')
    for n in ([name] + {'Text body': ['Body Text', 'Text Body'], 'Caption': ['Figure', 'Illustration']}.get(name, [])):
        if fam.hasByName(n):
            return fam.getByName(n)
    return None


def _line(pct):
    ls = uno.createUnoStruct('com.sun.star.style.LineSpacing')
    ls.Mode, ls.Height = 0, int(pct)
    return ls


def _writer_theme(d, J, th):
    from com.sun.star.awt.FontWeight import BOLD, NORMAL
    from com.sun.star.style.ParagraphAdjust import LEFT, BLOCK, CENTER
    col, fn, sz, sp = th['colors'], th['fonts'], th['sizes'], th['spacing']
    done = []
    page_bg = _rgb(col.get('page_bg', '#FFFFFF'), 0xFFFFFF)
    text_c = _readable(_rgb(col['text']), page_bg)
    head_c = _readable(_rgb(col['heading']), page_bg)
    accent = _rgb(col['accent'])
    spec = {
        'Title': dict(font=fn['heading'], pt=sz['title'], color=head_c, bold=True, before=0, after=sp['heading_after'] * 2, adjust=th.get('title_align', 'left')),
        'Heading 1': dict(font=fn['heading'], pt=sz['h1'], color=head_c, bold=True, before=sp['heading_before'], after=sp['heading_after']),
        'Heading 2': dict(font=fn['heading'], pt=sz['h2'], color=head_c, bold=True, before=sp['heading_before'] * 0.7, after=sp['heading_after']),
        'Text body': dict(font=fn['body'], pt=sz['body'], color=text_c, bold=False, before=0, after=sp['para_after'], line=sp['line'],
                          adjust='justify' if th.get('body_align') == 'justify' else 'left'),
        'Standard': dict(font=fn['body'], pt=sz['body'], color=text_c),
        'Caption': dict(font=fn['body'], pt=sz['caption'], color=_readable(_rgb(col.get('muted', col['text'])), page_bg), bold=False, adjust='center'),
    }
    adj = {'left': LEFT, 'justify': BLOCK, 'center': CENTER}
    for name, s in spec.items():
        st = _para_style(d, name)
        if st is None:
            continue
        J.set(st, 'CharFontName', s['font'])
        J.set(st, 'CharHeight', float(s['pt']))
        J.set(st, 'CharColor', s['color'])
        if 'bold' in s:
            J.set(st, 'CharWeight', float(BOLD if s['bold'] else NORMAL))
        if 'before' in s:
            J.set(st, 'ParaTopMargin', int(s['before'] * 35.28))
        if 'after' in s:
            J.set(st, 'ParaBottomMargin', int(s['after'] * 35.28))
        if 'line' in s:
            J.set(st, 'ParaLineSpacing', _line(s['line']))
        if 'adjust' in s:
            J.set(st, 'ParaAdjust', adj[s['adjust']])
        if name.startswith('Heading') or name == 'Title':
            J.set(st, 'ParaKeepTogether', True)            # a heading never ends a page alone
        done.append(name)
    # direct formatting (e.g. from a .docx) would hide the styles: give those paragraphs the style's look back
    e = d.Text.createEnumeration()
    while e.hasMoreElements():
        p = e.nextElement()
        if p.supportsService('com.sun.star.text.TextTable'):
            continue
        name = p.ParaStyleName
        key = 'Text body' if name in ('Text body', 'Body Text', 'Text Body') else name
        s = spec.get(key)
        if not s or not p.getString().strip():
            continue
        for prop, v in (('CharFontName', s['font']), ('CharHeight', float(s['pt'])), ('CharColor', s['color'])):
            try:
                if p.getPropertyState(prop).value == 'DIRECT_VALUE':
                    J.set(p, prop, v)
            except Exception:
                pass
    # captions: a short line straight after a table or a picture, or one that starts "Table:", "Figure:"… is a caption
    cap = _para_style(d, 'Caption')
    if cap is not None:
        prev_obj = prev_text = None
        e = d.Text.createEnumeration()
        while e.hasMoreElements():
            p = e.nextElement()
            if p.supportsService('com.sun.star.text.TextTable'):
                if prev_text is not None and len(prev_text.getString()) < 600:
                    J.set(prev_text, 'ParaKeepTogether', True)   # the line that introduces a table stays with it
                prev_obj, prev_text = p, None
                continue
            s = p.getString().strip()
            pic = False
            pe = p.createEnumeration()
            while pe.hasMoreElements():
                if pe.nextElement().TextPortionType == 'Frame':
                    pic = True
            if pic and not s:
                prev_obj = p
                continue
            if s and len(s) <= 120 and p.ParaStyleName in ('Standard', 'Text body', 'Body Text', 'Text Body') and \
                    (prev_obj or re.match(r'(?i)(table|figure|fig\.|chart|picture|photo|image)\s*\d*\s*[:.–-]', s)):
                J.set(p, 'ParaStyleName', cap.Name)
                if prev_obj is not None:                  # the picture or table stays on the page of its caption
                    try:
                        J.set(prev_obj, 'KeepTogether' if prev_obj.supportsService('com.sun.star.text.TextTable') else 'ParaKeepTogether', True)
                    except Exception:
                        pass
                c = spec['Caption']
                for prop, v in (('CharFontName', c['font']), ('CharHeight', float(c['pt'])), ('CharColor', c['color'])):
                    try:
                        if p.getPropertyState(prop).value == 'DIRECT_VALUE':
                            J.set(p, prop, v)
                    except Exception:
                        pass
            if s or pic:
                prev_obj = None
                prev_text = p if s and not pic else None
    # page: margins and background
    ps = d.StyleFamilies.getByName('PageStyles').getByName('Standard')
    m = th['margins_cm']
    for prop, v in (('TopMargin', m['top']), ('BottomMargin', m['bottom']), ('LeftMargin', m['left']), ('RightMargin', m['right'])):
        J.set(ps, prop, int(v * 1000))
    if page_bg != 0xFFFFFF:
        try:
            from com.sun.star.drawing.FillStyle import SOLID
            J.set(ps, 'FillStyle', SOLID)
            J.set(ps, 'FillColor', page_bg)
        except Exception:
            J.set(ps, 'BackColor', page_bg)
    # tables
    for i in range(d.TextTables.Count):
        _writer_table(d, J, d.TextTables.getByIndex(i), th)
    # pictures + charts: centred, a steady width that fits the text area
    tw = ps.Width - ps.LeftMargin - ps.RightMargin
    for i in range(d.GraphicObjects.Count):
        g = d.GraphicObjects.getByIndex(i)
        want = th['image'].get('chart_cm' if (g.Name or '').lower().startswith('chart') else 'writer_cm', 14) * 1000
        _writer_size(J, g, min(want, tw))
    done.append(f'{d.TextTables.Count} tables, {d.GraphicObjects.Count} pictures')
    return done


def _writer_size(J, g, width):
    w, h = g.Width, g.Height
    if not w or not h:
        return
    width = int(width)
    sz = uno.createUnoStruct('com.sun.star.awt.Size', width, int(h * width / w))
    J.set(g, 'Size', sz)


def _writer_table(d, J, t, th, font_pt=None):
    from com.sun.star.awt.FontWeight import BOLD
    from com.sun.star.text.HoriOrientation import FULL
    col = th['colors']
    hb, stripe = _rgb(col['table_header_bg']), _rgb(col.get('table_stripe', '#F4F4F4'))
    ht = _readable(_rgb(col.get('table_header_text', '#FFFFFF')), hb)
    body_c = _readable(_rgb(col['text']), 0xFFFFFF)
    J.set(t, 'HoriOrient', FULL)
    rows = t.Rows.Count
    if rows <= 18:                                   # a small table stays on one page
        J.set(t, 'Split', False)
    J.set(t, 'RepeatHeadline', True)
    for name in t.getCellNames():
        c = t.getCellByName(name)
        r = int(re.sub(r'\D', '', name)) - 1
        bg = hb if r == 0 else (stripe if r % 2 == 0 else 0xFFFFFF)
        J.set(c, 'BackColor', bg)
        cur = c.createTextCursor()
        cur.gotoEnd(True)
        e = c.getText().createEnumeration()
        while e.hasMoreElements():
            p = e.nextElement()
            J.set(p, 'CharFontName', th['fonts']['body'])
            J.set(p, 'CharHeight', float(font_pt or th['sizes'].get('table', th['sizes']['body'] - 1)))
            J.set(p, 'CharColor', ht if r == 0 else body_c)
            if r == 0:
                J.set(p, 'CharWeight', float(BOLD))
    return rows


def _writer_fix(d, J, op, th):
    from com.sun.star.text.TextContentAnchorType import AT_PARAGRAPH, AS_CHARACTER
    from com.sun.star.text.HoriOrientation import LEFT as HL, RIGHT as HR, CENTER as HC, FULL
    from com.sun.star.text.WrapTextMode import PARALLEL, NONE
    k = op.get('op')
    if k == 'shrink_pictures':                       # used by the page-count check, not offered to the model
        pct = max(50, min(float(op.get('pct') or 85), 95)) / 100
        n = 0
        for i in range(d.GraphicObjects.Count):
            g = d.GraphicObjects.getByIndex(i)
            if g.Width * pct >= 6000:
                _writer_size(J, g, g.Width * pct)
                n += 1
        if not n:
            raise _err('pictures are already small.')
        return f'{n} pictures {round(pct * 100)} % size so the document keeps its page count'
    it, obj = _wobj(d, int(op.get('id') or 0))
    ps = d.StyleFamilies.getByName('PageStyles').getByName('Standard')
    tw = ps.Width - ps.LeftMargin - ps.RightMargin
    if k == 'image_width':
        if it['role'] not in ('picture', 'chart'):
            raise _err('image_width is for pictures and charts.')
        cm = max(4.0, min(float(op.get('cm') or 12), tw / 1000))
        _writer_size(J, obj, cm * 1000)
        return f'item {it["id"]} ({it["role"]}) {cm:.1f} cm wide'
    if k == 'wrap':
        if it['role'] not in ('picture', 'chart'):
            raise _err('wrap is for pictures.')
        side = op.get('side', 'none')
        if side == 'none':
            J.set(obj, 'AnchorType', AS_CHARACTER)
            return f'item {it["id"]} on its own line'
        J.set(obj, 'AnchorType', AT_PARAGRAPH)
        J.set(obj, 'HoriOrient', HR if side == 'right' else HL)
        J.set(obj, 'TextWrap', PARALLEL)
        _writer_size(J, obj, min(obj.Width, tw * 0.48))
        for prop in ('LeftMargin', 'RightMargin', 'BottomMargin'):
            J.set(obj, prop, 300)
        return f'item {it["id"]} beside the text ({side})'
    if k == 'keep_with_next':
        J.set(obj, 'ParaKeepTogether', True)
        return f'item {it["id"]} stays with the next paragraph'
    if k == 'page_break_before':
        from com.sun.star.style.BreakType import PAGE_BEFORE
        J.set(obj, 'BreakType', PAGE_BEFORE)
        return f'item {it["id"]} starts a new page'
    if k == 'table_width':
        if it['role'] != 'table':
            raise _err('table_width is for tables.')
        J.set(obj, 'HoriOrient', FULL)                 # centred without a width collapses columns: full width only
        return f'table {it["id"]} full width'
    if k == 'table_font':
        if it['role'] != 'table':
            raise _err('table_font is for tables.')
        pt = max(8.0, min(float(op.get('pt') or 10), 14.0))
        _writer_table(d, J, obj, th, font_pt=pt)
        return f'table {it["id"]} text {pt:g} pt'
    if k == 'caption':
        st = _para_style(d, 'Caption')
        if it['role'] != 'paragraph' or len(it.get('text', '')) > 160 or st is None:
            raise _err('caption is for a short line under a picture or table.')
        J.set(obj, 'ParaStyleName', st.Name)
        return f'item {it["id"]} styled as a caption'
    if k == 'spacing':
        if it['role'] in ('picture', 'chart', 'table'):
            raise _err('spacing is for paragraphs.')
        if op.get('before_pt') is not None:
            J.set(obj, 'ParaTopMargin', int(max(0, min(float(op['before_pt']), 36)) * 35.28))
        if op.get('after_pt') is not None:
            J.set(obj, 'ParaBottomMargin', int(max(0, min(float(op['after_pt']), 36)) * 35.28))
        return f'item {it["id"]} spacing'
    if k == 'text_size':                             # the whole style changes, so every heading of a kind stays alike
        if it['role'] in ('picture', 'chart', 'table'):
            raise _err('text_size is for text.')
        lo, hi = {'title': (18, 40), 'heading': (12, 26), 'caption': (8, 11)}.get(it['role'], (9.5, 13))
        pt = max(lo, min(float(op.get('pt') or 11), hi))
        name = obj.ParaStyleName
        st = d.StyleFamilies.getByName('ParagraphStyles').getByName(name)
        J.set(st, 'CharHeight', pt)
        e = d.Text.createEnumeration()
        while e.hasMoreElements():
            p = e.nextElement()
            if not p.supportsService('com.sun.star.text.TextTable') and p.ParaStyleName == name:
                try:
                    if p.getPropertyState('CharHeight').value == 'DIRECT_VALUE':
                        J.set(p, 'CharHeight', pt)
                except Exception:
                    pass
        return f'all "{st.DisplayName}" text {pt:g} pt'
    if k == 'keep_table':
        if it['role'] != 'table':
            raise _err('keep_table is for tables.')
        J.set(obj, 'Split', False)
        return f'table {it["id"]} kept on one page'
    raise _err(f'Unknown Writer operation {k}.')


def _plain_name(title):
    """'Basil & Bean deck.odp' -> 'Basil and Bean deck' (no file extension, & kept as a word)."""
    t = re.sub(r'\.(odt|ods|odp|docx?|pptx?|xlsx?|rtf|txt)$', '', (title or '').strip(), flags=re.I)
    return re.sub(r'\s+', ' ', t.replace('&', ' and ')).strip()


# ------------------------------------------------------------------ Impress formatting
def _pt(v):
    return int(v * 2540 / 72)


def _shape(pg, idx):
    return pg.getByIndex(idx)


def _pattern_boxes(W, Hh, pattern, n_pics, size='medium'):
    """Where title, text and pictures go for a slide pattern (1/100 mm). The model picks the pattern; code places."""
    mx, top, title_h = int(W * 0.06), int(Hh * 0.07), int(Hh * 0.15)
    body_y = top + title_h + int(Hh * 0.04)
    body_h = Hh - body_y - int(Hh * 0.08)
    full = (mx, body_y, W - 2 * mx, body_h)
    share = {'small': 0.34, 'medium': 0.44, 'large': 0.54}.get(size, 0.44)
    gap = int(W * 0.04)
    title = (mx, top, W - 2 * mx, title_h)
    if pattern == 'title':
        return {'title': (int(W * 0.08), int(Hh * 0.30), int(W * 0.84), int(Hh * 0.24)),
                'subtitle': (int(W * 0.08), int(Hh * 0.56), int(W * 0.84), int(Hh * 0.14)), 'pics': []}
    if pattern == 'text' or not n_pics:
        return {'title': title, 'body': full, 'pics': []}
    pw = int((W - 2 * mx - gap) * share)
    bw = W - 2 * mx - gap - pw
    if pattern == 'image_left':
        pics = (mx, body_y, pw, body_h)
        body = (mx + pw + gap, body_y, bw, body_h)
    elif pattern == 'image_top':
        ph = int(body_h * {'small': 0.42, 'medium': 0.55, 'large': 0.66}.get(size, 0.55))
        pics = (mx, body_y, W - 2 * mx, ph)
        body = (mx, body_y + ph + int(Hh * 0.03), W - 2 * mx, body_h - ph - int(Hh * 0.03))
    else:
        pics = (mx + bw + gap, body_y, pw, body_h)
        body = (mx, body_y, bw, body_h)
    x, y, w, h = pics
    if n_pics > 1:                                   # several pictures share the picture area, stacked
        each = (h - (n_pics - 1) * int(Hh * 0.02)) // n_pics
        boxes = [(x, y + i * (each + int(Hh * 0.02)), w, each) for i in range(n_pics)]
    else:
        boxes = [pics]
    return {'title': title, 'body': body, 'pics': boxes}


def _place(J, sh, box):
    x, y, w, h = [int(v) for v in box]
    J.set(sh, 'Position', uno.createUnoStruct('com.sun.star.awt.Point', x, y))
    J.set(sh, 'Size', uno.createUnoStruct('com.sun.star.awt.Size', w, h))


def _place_pic(J, sh, box, fill=False):
    x, y, w, h = [int(v) for v in box]
    if fill and h > w * 0.8:                         # a tall area: a calm 5:4 crop, not a narrow strip
        h = int(w * 0.8)
    try:
        px = sh.Graphic.SizePixel
        ar = px.Width / max(1, px.Height)
    except Exception:
        ar = sh.Size.Width / max(1, sh.Size.Height)
    if fill:                                         # fill the box, crop the overflow (never stretch)
        try:
            g = sh.Graphic.Size100thMM
            gw, gh = g.Width, g.Height
        except Exception:
            gw, gh = 0, 0
        if gw and gh:
            crop = uno.createUnoStruct('com.sun.star.text.GraphicCrop')
            if w / h > ar:                           # box wider: crop top/bottom
                keep_h = gw / (w / h)
                cut = int(max(0, gh - keep_h) / 2)
                crop.Top, crop.Bottom = cut, cut
            else:
                keep_w = gh * (w / h)
                cut = int(max(0, gw - keep_w) / 2)
                crop.Left, crop.Right = cut, cut
            J.set(sh, 'GraphicCrop', crop)
            _place(J, sh, (x, y, w, h))
            return
    if w / h > ar:
        nw, nh = int(h * ar), h
    else:
        nw, nh = w, int(w / ar)
    _place(J, sh, (x + (w - nw) // 2, y, nw, nh))  # top-aligned with the text beside it


def fit_pt(text, w, h, pt, min_pt, bullets=False):
    """The biggest size up to pt (not below min_pt) at which the text fits a w x h box (1/100 mm). An estimate;
    the rendered page is measured afterwards anyway."""
    import math
    w_pt, h_pt = w * 72 / 2540 - 16 - (18 if bullets else 0), h * 72 / 2540 - 12
    paras = [x for x in (text or '').split('\n')] or ['']
    size = float(pt)
    while size > min_pt:
        per_line = max(1, w_pt / (size * 0.52))
        lines = sum(max(1, math.ceil(len(x) / per_line)) for x in paras)
        if lines * size * 1.22 + (len(paras) - 1) * size * 0.5 <= h_pt:
            break
        size -= 1
    return max(float(min_pt), size)


def _text_style(J, sh, font, pt, color, adjust=None, bold=None, autofit=True, min_pt=None):
    from com.sun.star.awt.FontWeight import BOLD, NORMAL
    if autofit:                                       # pick a size that fits the box (LibreOffice's autofit scaling is unreliable)
        s = sh.Size
        pt = fit_pt(sh.String, s.Width, s.Height, pt, min_pt or max(12, pt * 0.6), bullets='Outliner' in sh.ShapeType)
    J.set(sh, 'CharFontName', font)
    J.set(sh, 'CharHeight', float(pt))
    J.set(sh, 'CharColor', color)
    if 'Outliner' in sh.ShapeType:                   # air between the points
        J.set(sh, 'ParaBottomMargin', _pt(pt * 0.45))
    if bold is not None:
        J.set(sh, 'CharWeight', float(BOLD if bold else NORMAL))
    if adjust is not None:
        from com.sun.star.style.ParagraphAdjust import LEFT, CENTER
        J.set(sh, 'ParaAdjust', CENTER if adjust == 'center' else LEFT)
    try:
        J.set(sh, 'TextFitToSize', uno.Enum('com.sun.star.drawing.TextFitToSizeType', 'NONE'))
    except Exception:
        pass


def _slide_parts(pg):
    parts = {'title': None, 'body': None, 'subtitle': None, 'pics': [], 'other': []}
    for i in range(pg.Count):
        sh = pg.getByIndex(i)
        if (sh.Name or '').startswith('lumi-'):
            continue
        r = _role(sh)
        if r in ('title', 'body', 'subtitle') and parts[r] is None:
            parts[r] = sh
        elif r in ('picture', 'chart'):
            parts['pics'].append(sh)
        else:
            parts['other'].append(sh)
    return parts


def _accent(d, J, pg, W, Hh, color, kind):
    for i in range(pg.Count - 1, -1, -1):             # Lumi's own accent from an earlier run goes first
        sh = pg.getByIndex(i)
        if (sh.Name or '') == 'lumi-accent':
            pg.remove(sh)
            J.removed(pg, sh)
    if kind == 'none':
        return
    from com.sun.star.drawing.LineStyle import NONE
    from com.sun.star.drawing.FillStyle import SOLID
    r = d.createInstance('com.sun.star.drawing.RectangleShape')
    pg.add(r)
    J.added(pg, r)
    r.Name = 'lumi-accent'
    r.LineStyle = NONE
    r.FillStyle = SOLID
    r.FillColor = color
    if kind == 'bar':
        r.Position = uno.createUnoStruct('com.sun.star.awt.Point', int(W * 0.06), int(Hh * 0.215))
        r.Size = uno.createUnoStruct('com.sun.star.awt.Size', int(W * 0.06), int(Hh * 0.008))
    else:                                              # 'side': a strip down the left edge
        r.Position = uno.createUnoStruct('com.sun.star.awt.Point', 0, 0)
        r.Size = uno.createUnoStruct('com.sun.star.awt.Size', int(W * 0.012), Hh)
    try:
        r.ZOrder = 0
    except Exception:
        pass


def _background(d, J, pg, th, first):
    from com.sun.star.drawing.FillStyle import SOLID, GRADIENT
    col, sl = th['colors'], th['slide']
    bg = _rgb(sl.get('title_bg') if first and sl.get('title_bg') else col['slide_bg'])
    b = d.createInstance('com.sun.star.drawing.Background')
    if sl.get('bg') == 'gradient' and not first:
        g = uno.createUnoStruct('com.sun.star.awt.Gradient')
        g.Style = uno.Enum('com.sun.star.awt.GradientStyle', 'LINEAR')
        g.StartColor, g.EndColor = bg, _rgb(col.get('slide_bg2', col['slide_bg']))
        g.Angle, g.StartIntensity, g.EndIntensity = 1800, 100, 100
        b.FillStyle = GRADIENT
        b.FillGradient = g
    else:
        b.FillStyle = SOLID
        b.FillColor = bg
    J.set(pg, 'Background', b)
    return bg


def _impress_slide(d, J, pg, n, th, pattern=None, size=None):
    col, fn, sz, sl = th['colors'], th['fonts'], th['sizes'], th['slide']
    W, Hh = pg.Width, pg.Height
    parts = _slide_parts(pg)
    first = n == 0 and parts['body'] is None
    bg = _background(d, J, pg, th, first)
    head_c = _readable(_rgb(col.get('slide_heading', col['heading'])), bg)
    text_c = _readable(_rgb(col.get('slide_text', col['text'])), bg)
    accent = _rgb(col['accent'])
    if first:
        boxes = _pattern_boxes(W, Hh, 'title', 0)
        if parts['title'] is not None:
            _place(J, parts['title'], boxes['title'])
            _text_style(J, parts['title'], fn['heading'], sz['slide_title_big'], head_c, 'center', True)
        if parts['subtitle'] is not None:
            _place(J, parts['subtitle'], boxes['subtitle'])
            _text_style(J, parts['subtitle'], fn['body'], sz['slide_body'], _readable(_rgb(col.get('muted', col['text'])), bg), 'center')
        _accent(d, J, pg, W, Hh, accent, 'none')
        return 'title slide'
    pattern = pattern or (sl.get('pictures', 'image_right') if parts['pics'] else 'text')
    boxes = _pattern_boxes(W, Hh, pattern, len(parts['pics']), size or 'medium')
    if parts['title'] is not None:
        _place(J, parts['title'], boxes['title'])
        _text_style(J, parts['title'], fn['heading'], sz['slide_title'], head_c, sl.get('title_align', 'left'), True)
    if parts['body'] is not None:
        _place(J, parts['body'], boxes['body'])
        _text_style(J, parts['body'], fn['body'], sz['slide_body'], text_c, 'left', False)
    for sh, box in zip(parts['pics'], boxes['pics']):
        _place_pic(J, sh, box, fill=sl.get('picture_fill', False))
    _accent(d, J, pg, W, Hh, accent, sl.get('accent', 'bar'))
    return pattern


def _impress_theme(d, J, th):
    pats = {}
    for n in range(d.DrawPages.Count):
        pats[n + 1] = _impress_slide(d, J, d.DrawPages.getByIndex(n), n, th)
    # one body size for the whole deck: the biggest every slide can take (up to a calm maximum); a crowded slide
    # keeps its own smaller size rather than shrinking every other slide
    base = float(th['sizes']['slide_body'])
    common = _deck_body(d, J, base + 6, base)
    return [f'{d.DrawPages.Count} slides', ', '.join(sorted(set(pats.values()))) + (f'; body text {common:g} pt on every slide' if common else '')]


def _deck_body(d, J, want, base=None):
    """One body size for the whole deck: the biggest (up to want) that every slide takes; a crowded slide
    (one that cannot reach 90 % of it) keeps its own smaller size instead of shrinking all the others."""
    bodies = []
    for n in range(d.DrawPages.Count):
        b = _slide_parts(d.DrawPages.getByIndex(n))['body']
        if b is not None and b.String.strip():
            s = b.Size
            bodies.append((b, fit_pt(b.String, s.Width, s.Height, want, 12, bullets=True)))
    if not bodies:
        return None
    fits = [f for _, f in bodies]
    common = min([f for f in fits if f >= (base or want) * 0.9] or fits)
    for b, f in bodies:
        pt = min(common, f)
        J.set(b, 'CharHeight', float(pt))
        J.set(b, 'ParaBottomMargin', _pt(pt * 0.45))
    return common


def _deck_body_now(d):
    sz = []
    for n in range(d.DrawPages.Count):
        b = _slide_parts(d.DrawPages.getByIndex(n))['body']
        if b is not None and b.String.strip():
            sz.append(b.CharHeight)
    return max(sz) if sz else 0


def _impress_fix(d, J, op, th):
    k = op.get('op')
    lay = _impress_layout(d)
    if k in ('layout', 'background'):
        n = int(op.get('slide') or 0)
        if not 1 <= n <= d.DrawPages.Count:
            raise _err(f'No slide {n}.')
        pg = d.DrawPages.getByIndex(n - 1)
        if k == 'layout':
            pat = op.get('pattern', 'image_right')
            if pat not in ('text', 'image_right', 'image_left', 'image_top'):
                raise _err('pattern must be text, image_right, image_left or image_top.')
            if pat != 'text' and not _slide_parts(pg)['pics']:
                raise _err(f'slide {n} has no picture.')
            _impress_slide(d, J, pg, n - 1, th, pattern=pat, size=op.get('size') or 'medium')
            return f'slide {n}: {pat.replace("_", " ")} layout ({op.get("size") or "medium"} picture)'
        _background(d, J, pg, th, False)
        return f'slide {n}: background'
    it = next((x for x in lay['items'] if x['id'] == int(op.get('id') or 0)), None)
    if not it:
        raise _err(f'No item {op.get("id")}.')
    sh = d.DrawPages.getByIndex(it['page'] - 1).getByIndex(it['idx'])
    if k == 'text_size':
        if it['role'] in ('picture', 'chart', 'table'):
            raise _err('text_size is for text.')
        lo, hi = (24, 54) if it['role'] == 'title' else (12, 32)
        pt = max(lo, min(float(op.get('pt') or 20), hi))
        if it['role'] == 'body' and _slide_parts(d.DrawPages.getByIndex(it['page'] - 1))['body'] is not None:
            got = _deck_body(d, J, pt)                # body text stays one size across the deck
            return f'body text {got:g} pt on every slide'
        J.set(sh, 'CharHeight', float(pt))
        return f'slide {it["page"]}: item {it["id"]} {pt:g} pt'
    if k == 'fit':
        s = sh.Size
        pt = fit_pt(sh.String, s.Width, s.Height, sh.CharHeight, 12, bullets='Outliner' in sh.ShapeType)
        J.set(sh, 'CharHeight', float(pt))
        return f'slide {it["page"]}: item {it["id"]} {pt:g} pt to fit its box'
    if k == 'grow':                                  # bigger text where the box has room (never past a calm maximum)
        if it['role'] not in ('body', 'text', 'subtitle'):
            raise _err('grow is for body text.')
        s = sh.Size
        cap = float(op.get('max_pt') or 30)
        if it['role'] == 'body' and _slide_parts(d.DrawPages.getByIndex(it['page'] - 1))['body'] is not None:
            now = _deck_body_now(d)                   # grow the whole deck's body text together, as far as every slide allows
            got = _deck_body(d, J, min(cap, 32), now + 1)
            if not got or got <= now + 0.5:
                raise _err('no room to grow on every slide.')
            return f'body text {got:g} pt on every slide (more room was free)'
        pt = fit_pt(sh.String, s.Width, s.Height, min(cap, 32), sh.CharHeight, bullets='Outliner' in sh.ShapeType)
        if pt <= sh.CharHeight + 0.5:
            raise _err('no room to grow.')
        J.set(sh, 'CharHeight', float(pt))
        J.set(sh, 'ParaBottomMargin', _pt(pt * 0.45))
        return f'slide {it["page"]}: item {it["id"]} bigger ({pt:g} pt) to use the space'
    if k == 'align':
        from com.sun.star.style.ParagraphAdjust import LEFT, CENTER
        J.set(sh, 'ParaAdjust', CENTER if op.get('align') == 'center' else LEFT)
        return f'slide {it["page"]}: item {it["id"]} {op.get("align", "left")}'
    if k in ('image_fill', 'image_fit'):
        if it['role'] not in ('picture', 'chart'):
            raise _err(f'{k} is for pictures.')
        p, s = sh.Position, sh.Size
        if k == 'image_fit':
            try:
                J.set(sh, 'GraphicCrop', uno.createUnoStruct('com.sun.star.text.GraphicCrop'))
            except Exception:
                pass
        _place_pic(J, sh, (p.X, p.Y, s.Width, s.Height), fill=(k == 'image_fill'))
        return f'slide {it["page"]}: picture {it["id"]} {"fills its box" if k == "image_fill" else "fits its box"}'
    if k == 'spacing':
        pt = max(0, min(float(op.get('after_pt') or 6), 24))
        J.set(sh, 'ParaBottomMargin', _pt(pt))
        return f'slide {it["page"]}: item {it["id"]} spacing'
    raise _err(f'Unknown Impress operation {k}.')


# ------------------------------------------------------------------ tools
def register(srv, helpers):
    H.update(helpers)
    DOC = helpers['DOC']

    @srv.tool('Internal (Lumi design): render a copy of the document to PNG pages + word boxes. JSON.',
              {'outdir': S, 'dpi': I, 'pages': {'type': 'array', 'items': I}, 'doc': DOC}, ['outdir'])
    def design_render(outdir, dpi=72, pages=None, doc=''):
        d = H['_doc'](doc)
        return json.dumps(render(d, outdir, dpi, pages))

    @srv.tool('Internal (Lumi design): the items of the document with ids and boxes. JSON.', {'doc': DOC})
    def design_layout(doc=''):
        return json.dumps(layout(H['_doc'](doc)))

    @srv.tool('Internal (Lumi design): start a design session (backup copy + fingerprint). JSON.', {'backup_dir': S, 'doc': DOC}, ['backup_dir'])
    def design_begin(backup_dir, doc=''):
        d = H['_doc'](doc)
        k = H['_kind'](d)
        os.makedirs(backup_dir, exist_ok=True)
        ext = {'Writer': '.odt', 'Impress': '.odp'}.get(k, '.odt')
        name = re.sub(r'[^\w\- ]+', '', _plain_name(d.Title)).strip() or 'document'
        path = os.path.join(backup_dir, f'{name} before design {time.strftime("%Y-%m-%d %H%M%S")}{ext}')
        d.storeToURL(H['_url'](path), (H['_prop']('FilterName', {'.odt': 'writer8', '.odp': 'impress8'}[ext]),))
        fp, n = fingerprint(d)
        SESS[_key(d)] = {'journal': [], 'backup': path, 'fp': fp}
        return json.dumps({'backup': path, 'fingerprint': fp, 'parts': n, 'kind': k})

    @srv.tool('Internal (Lumi design): apply formatting operations. ops = [{"op": "theme", "theme": {...}} | fixes]; '
              'group = a label to revert by. JSON results.', {'ops': {'type': 'array'}, 'group': S, 'doc': DOC}, ['ops'])
    def design_apply(ops, group='', doc=''):
        d = H['_doc'](doc)
        k = H['_kind'](d)
        sess = SESS.setdefault(_key(d), {'journal': [], 'backup': None, 'fp': fingerprint(d)[0]})
        sess['doc'] = d
        um = d.UndoManager
        res = []
        um.enterUndoContext('Lumi design')
        try:
            for i, op in enumerate(ops or []):
                g = op.get('group') or group or f'g{len(sess["journal"])}-{i}'
                J = Journal(sess, g)
                before = len(sess['journal'])
                try:
                    th = op.get('theme_spec') or op.get('theme') or {}
                    if op.get('op') == 'theme':
                        txt = _writer_theme(d, J, th) if k == 'Writer' else _impress_theme(d, J, th)
                        res.append({'group': g, 'ok': True, 'text': f'{th.get("label", "Theme")}: ' + '; '.join(txt)})
                    elif k == 'Writer':
                        res.append({'group': g, 'ok': True, 'text': _writer_fix(d, J, op, th)})
                    else:
                        res.append({'group': g, 'ok': True, 'text': _impress_fix(d, J, op, th)})
                except Exception as e:
                    _undo_tail(sess, before)                  # a failed operation leaves nothing half-done
                    res.append({'group': g, 'ok': False, 'text': str(e)[:200]})
                res[-1]['changes'] = len(sess['journal']) - before if res[-1]['ok'] else 0
        finally:
            um.leaveUndoContext()
        return json.dumps(res)

    @srv.tool('Internal (Lumi design): revert design groups (all when groups is empty). JSON.',
              {'groups': {'type': 'array', 'items': S}, 'doc': DOC})
    def design_revert(groups=None, doc=''):
        d = H['_doc'](doc)
        sess = SESS.get(_key(d))
        if not sess:
            return json.dumps({'reverted': 0})
        sess['doc'] = d
        n = _revert(sess, set(groups) if groups else None)
        return json.dumps({'reverted': n, 'left': len(sess['journal'])})

    @srv.tool('Internal (Lumi design): the content fingerprint (words, cells, pictures). JSON.', {'doc': DOC})
    def design_fingerprint(doc=''):
        d = H['_doc'](doc)
        fp, n = fingerprint(d)
        sess = SESS.get(_key(d)) or {}
        return json.dumps({'fingerprint': fp, 'parts': n, 'same': (fp == sess.get('fp')) if sess.get('fp') else None})

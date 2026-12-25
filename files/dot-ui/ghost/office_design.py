"""Lumi for LibreOffice, step 4 "Build & design": Qwen3-VL 8B formats the assembled Writer document or Impress deck.

Only the vision model works in this step (one switch from GPT-OSS at the start, one back at the end):
  1. render     a PDF copy of the document -> one picture per page + the words on it with their boxes
  2. measure    LibreOffice gives every item an id and its exact size and place (the model never guesses coordinates)
  3. rules      measurable problems first, no model: text running out of its box, overlaps, off-page items,
                stretched / tiny / oversized pictures, headings left alone at the bottom of a page
  4. style      the chosen look (a preset, Lumi's pick for the topic, or a custom one the model writes as a spec)
  5. look       the model sees each page with numbered items and replies with problems + fixes from a fixed list
  6. apply      every fix is checked (known operation, an id on that page, numbers in range) and journalled
  7. verify     pages that had problems are rendered again and looked at again (a set number of passes)
Formatting only: words, numbers, table cells, chart values and pictures are never changed; a fingerprint of them is
compared before and after, and any difference undoes everything. A copy of the document from before is kept.
"""
import base64, io, json, os, re, shutil, time, urllib.request

D = None
VL = 'qwen3vl-8b'
HERE = os.path.dirname(os.path.abspath(__file__))
THEMES = json.load(open(os.path.join(HERE, 'design_themes.json')))
BACKUPS = os.path.join(os.environ.get('XDG_DATA_HOME') or os.path.expanduser('~/.local/share'), 'dot-ui', 'office-design-backups')
RUN = os.path.join(os.environ.get('XDG_RUNTIME_DIR', '/tmp'), 'lumi-design')
LOG = []


def init(daemon):
    global D
    D = daemon


def _oa():
    import office_ai
    return office_ai


def out(rid, kind, **kw):
    _oa().out(rid, kind, **kw)


def tool(name, **a):
    r = _oa().call(name, a, timeout=300)
    if isinstance(r, str) and r.startswith('Error'):
        raise RuntimeError(r.replace('Error: ', '')[:300])
    return json.loads(r)


def log(*a):
    LOG.append(' '.join(str(x) for x in a))
    print('design:', *a, flush=True)


# ------------------------------------------------------------------ the vision model
def _png_part(path, max_w=1024):
    from PIL import Image
    im = Image.open(path).convert('RGB')
    if im.width > max_w:
        im = im.resize((max_w, int(im.height * max_w / im.width)))
    b = io.BytesIO()
    im.save(b, 'PNG')
    return {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + base64.b64encode(b.getvalue()).decode()}}


def vl(content, max_tokens=700, system=None):
    msgs = ([{'role': 'system', 'content': system}] if system else []) + [{'role': 'user', 'content': content}]
    body = {'messages': msgs, 'temperature': 0.1, 'max_tokens': max_tokens}
    req = urllib.request.Request(D.URL + '/v1/chat/completions', json.dumps(body).encode(), {'Content-Type': 'application/json'})
    t0 = time.time()
    with urllib.request.urlopen(req, timeout=420) as r:
        txt = json.loads(r.read())['choices'][0]['message'].get('content') or ''
    log(f'vl {time.time() - t0:.0f}s', txt[:300].replace('\n', ' '))
    return txt


def _obj(txt):
    txt = re.sub(r'```(json)?', '', txt or '')
    m = re.search(r'\{.*\}', txt, re.S)
    if not m:
        return None
    s = m.group(0)
    for cand in (s, re.sub(r',\s*([}\]])', r'\1', s)):
        try:
            return json.loads(cand)
        except ValueError:
            pass
    return None


# ------------------------------------------------------------------ marks: numbered boxes on the page picture
def _marked(png, boxes, outpath):
    """Draws each item's number on a copy of the page (boxes in page pixels), so the model can name items."""
    from PIL import Image, ImageDraw, ImageFont
    im = Image.open(png).convert('RGB')
    dr = ImageDraw.Draw(im)
    try:
        ft = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', max(12, im.width // 70))
    except Exception:
        ft = ImageFont.load_default()
    for n, (x0, y0, x1, y1) in boxes:
        dr.rectangle([x0, y0, x1, y1], outline=(230, 0, 140), width=2)
        tag = str(n)
        tw = dr.textlength(tag, font=ft)
        dr.rectangle([x0, y0, x0 + tw + 8, y0 + ft.size + 6], fill=(230, 0, 140))
        dr.text((x0 + 4, y0 + 2), tag, fill='white', font=ft)
    im.save(outpath)
    return outpath


def _px(box, lay_page, rend_page, png):
    """An Impress box (1/100 mm) -> pixels on the rendered page."""
    from PIL import Image
    w, h = Image.open(png).size
    sx, sy = w / lay_page['w'], h / lay_page['h']
    x, y, bw, bh = box
    return (int(x * sx), int(y * sy), int((x + bw) * sx), int((y + bh) * sy))


def _find_words(words, text, w_pt):
    """Where a short text (a heading) sits on the page: the box of its first words, in pt."""
    toks = re.findall(r'\S+', text or '')[:4]
    if not toks:
        return None
    for i in range(len(words) - len(toks) + 1):
        if all(re.sub(r'\W', '', words[i + k]['t']) == re.sub(r'\W', '', toks[k]) for k in range(len(toks))):
            seg = words[i:i + len(toks)]
            return (min(x['x0'] for x in seg), min(x['y0'] for x in seg), max(x['x1'] for x in seg), max(x['y1'] for x in seg))
    return None


# ------------------------------------------------------------------ rules: measured problems, no model
def _inter(a, b):
    x0, y0 = max(a[0], b[0]), max(a[1], b[1])
    x1, y1 = min(a[0] + a[2], b[0] + b[2]), min(a[1] + a[3], b[1] + b[3])
    return max(0, x1 - x0) * max(0, y1 - y0)


def rules(app, lay, rend):
    probs = []                                   # {'page', 'id', 'issue', 'fix'}
    if app == 'impress':
        items = {it['id']: it for it in lay['items']}
        for pg in lay['pages']:
            rp = next((r for r in rend['pages'] if r['n'] == pg['n']), None)
            W, Hh = pg['w'], pg['h']
            mine = [items[i] for i in pg['items']]
            k = rp['w_pt'] / W if rp and W else 0
            for it in mine:
                x, y, w, h = it['box']
                if x < -50 or y < -50 or x + w > W + 50 or y + h > Hh + 50:
                    probs.append({'page': pg['n'], 'id': it['id'], 'issue': 'goes off the slide', 'fix': None})
                if it['role'] in ('body', 'text', 'subtitle', 'title') and rp:
                    bx = (x * k, y * k, (x + w) * k, (y + h) * k)
                    below = [wd for wd in rp['words'] if bx[0] - 4 <= (wd['x0'] + wd['x1']) / 2 <= bx[2] + 4
                             and wd['y1'] > bx[3] + 6 and wd['y0'] < bx[3] + 60 and wd['y0'] > bx[1]]
                    others = [o for o in mine if o is not it]
                    loose = [wd for wd in below if not any(o['box'][0] * k - 4 <= (wd['x0'] + wd['x1']) / 2 <= (o['box'][0] + o['box'][2]) * k + 4
                                                           and o['box'][1] * k - 4 <= (wd['y0'] + wd['y1']) / 2 <= (o['box'][1] + o['box'][3]) * k + 4 for o in others)]
                    if loose:
                        probs.append({'page': pg['n'], 'id': it['id'], 'issue': f'text runs out of its box ({len(loose)} words below it)',
                                      'fix': {'op': 'fit', 'id': it['id']}})
                if it['role'] == 'body' and (it.get('lines', 0) > 7 or it.get('chars', 0) > 430):
                    probs.append({'page': pg['n'], 'id': it['id'], 'issue': f'crowded: {it.get("lines")} lines, {it.get("chars")} characters', 'fix': None})
                if it['role'] == 'body' and rp and it.get('pt'):
                    bx = (x * k, y * k, (x + w) * k, (y + h) * k)
                    inside = [wd for wd in rp['words'] if bx[0] - 4 <= wd['x0'] and wd['x1'] <= bx[2] + 4 and bx[1] - 4 <= wd['y0'] and wd['y1'] <= bx[3] + 8]
                    if inside:
                        used = (max(wd['y1'] for wd in inside) - bx[1]) / max(1, bx[3] - bx[1])
                        if used < 0.65 and it['pt'] < 28:
                            probs.append({'page': pg['n'], 'id': it['id'], 'issue': f'text fills only {used:.0%} of its box: lots of empty space',
                                          'fix': None})
                if it['role'] == 'body' and it.get('pt') and it['pt'] < 16:
                    probs.append({'page': pg['n'], 'id': it['id'], 'issue': f'body text small ({it["pt"]:g} pt)', 'fix': None})
                if it['role'] == 'picture':
                    if w * h < 0.05 * W * Hh:
                        probs.append({'page': pg['n'], 'id': it['id'], 'issue': 'picture very small', 'fix': {'op': 'layout', 'slide': pg['n'], 'pattern': 'image_right', 'size': 'large'}})
                    if it.get('px') and h:
                        ar_box, ar_px = w / h, it['px'][0] / max(1, it['px'][1])
                        if abs(ar_box / ar_px - 1) > 0.04:
                            probs.append({'page': pg['n'], 'id': it['id'], 'issue': 'picture stretched or squashed', 'fix': {'op': 'image_fit', 'id': it['id']}})
            for i, a in enumerate(mine):
                for b in mine[i + 1:]:
                    ov = _inter(a['box'], b['box'])
                    small = min(a['box'][2] * a['box'][3], b['box'][2] * b['box'][3]) or 1
                    if ov / small > 0.04 and not {a['role'], b['role']} <= {'shape'}:
                        has_pic = 'picture' in (a['role'], b['role'])
                        probs.append({'page': pg['n'], 'id': a['id'], 'issue': f'overlaps item {b["id"]}',
                                      'fix': {'op': 'layout', 'slide': pg['n'], 'pattern': 'image_right'} if has_pic else None})
    else:
        tw, ph = lay['text_w'], lay['page_h']
        items = lay['items']
        for i, it in enumerate(items):
            if it['role'] in ('picture', 'chart'):
                w, h = it.get('w', 0), it.get('h', 0)
                if w > tw * 1.01:
                    probs.append({'page': it.get('page'), 'id': it['id'], 'issue': 'wider than the text area', 'fix': {'op': 'image_width', 'id': it['id'], 'cm': tw / 1000}})
                elif h > ph * 0.45:
                    probs.append({'page': it.get('page'), 'id': it['id'], 'issue': f'very tall ({h / ph:.0%} of the page)',
                                  'fix': {'op': 'image_width', 'id': it['id'], 'cm': round(max(6, w / 1000 * ph * 0.36 / h), 1)}})
                elif w < 5000:
                    probs.append({'page': it.get('page'), 'id': it['id'], 'issue': 'picture very small', 'fix': {'op': 'image_width', 'id': it['id'], 'cm': 10}})
            if it['role'] == 'table' and it.get('last_page') and it.get('page') and it['last_page'] > it['page'] and it.get('rows', 99) <= 18:
                probs.append({'page': it['page'], 'id': it['id'], 'issue': 'small table split across two pages', 'fix': {'op': 'keep_table', 'id': it['id']}})
            if it['role'] == 'heading' and i + 1 < len(items) and items[i + 1].get('page') and it.get('page') and items[i + 1]['page'] > it['page']:
                probs.append({'page': it['page'], 'id': it['id'], 'issue': 'heading alone at the bottom of a page', 'fix': {'op': 'keep_with_next', 'id': it['id']}})
        probs += _pushed_pictures(lay, rend)
        fonts = {it.get('font') for it in items if it['role'] == 'paragraph' and it.get('font')}
        if len(fonts) > 2:
            probs.append({'page': 1, 'id': None, 'issue': f'body text uses {len(fonts)} different fonts', 'fix': None})
        if rend['count'] > 1:
            last = rend['pages'][-1]
            if len(last['words']) < 25:
                probs.append({'page': last['n'], 'id': None, 'issue': f'last page nearly empty ({len(last["words"])} words)', 'fix': None})
    hole = re.compile(r'\[(?:your|insert|add|image|logo|photo|picture|name|company|date|title|placeholder|tbd|xx)[^\]]{0,40}\]', re.I)
    for it in lay['items']:                      # template holes the writer left: told, never filled in by Lumi
        m = hole.search(it.get('text') or '')
        if m:
            probs.append({'page': it.get('page') or 1, 'id': it['id'], 'issue': f'placeholder left in the text: {m.group(0)}', 'fix': None})
    return probs


def _blank_from(png, h_pt):
    """How far down (in pt) the page's ink ends: the rendered picture, not the words, so a picture counts as ink."""
    try:
        from PIL import Image
        im = Image.open(png).convert('L')
        W, H = im.size
        px = im.load()
        bg = px[W // 2, H - 3]
        for y in range(H - 1, -1, -1):
            if any(abs(px[x, y] - bg) > 24 for x in range(int(W * 0.08), int(W * 0.92), 3)):
                return (y + 1) * h_pt / H
        return 0
    except Exception:
        return None


def _pushed_pictures(lay, rend):
    """A page that ends in a big empty space because the next page starts with a picture too tall to fit:
    make that picture just small enough to come back (never under 60 % of its size or 7 cm wide)."""
    probs = []
    mm = 72 / 2540
    top_m, bot_m = lay['margins'][0] * mm, lay['margins'][1] * mm
    for pg in rend['pages'][:-1]:
        n = pg['n']
        ink = _blank_from(pg['png'], pg['h_pt'])
        if ink is None:
            continue
        free = pg['h_pt'] - bot_m - ink
        area = pg['h_pt'] - top_m - bot_m
        if free < area * 0.22:
            continue
        nxt = rend['pages'][n] if n < len(rend['pages']) else None
        pics = [it for it in lay['items'] if it['role'] in ('picture', 'chart') and it.get('page') == n + 1]
        if not nxt or not pics:
            continue
        first_word = min((w['y0'] for w in nxt['words']), default=1e9)
        it = next((x for x in pics if x.get('h') and top_m + x['h'] * mm * 0.9 < first_word), None)   # the picture is above any text there
        if not it:
            continue
        h_pt = it['h'] * mm
        want = free - 40                                  # room for its caption and spacing
        if want < h_pt * 0.6 or it['w'] * want / h_pt < 7000:
            continue
        cm = round(it['w'] * want / h_pt / 1000, 1)
        probs.append({'page': n, 'id': it['id'], 'issue': f'page ends with {free / area:.0%} empty: the picture after it did not fit',
                      'fix': {'op': 'image_width', 'id': it['id'], 'cm': cm}})
    return probs


# ------------------------------------------------------------------ style
def _valid_theme(base, ch):
    """Merge a model-written change into a preset: only known keys, real fonts, #RRGGBB colours, sizes in range."""
    th = json.loads(json.dumps(base))
    fonts = THEMES['fonts_ok']
    for k, v in (ch.get('colors') or {}).items():
        if k in th['colors'] and isinstance(v, str) and re.fullmatch(r'#[0-9A-Fa-f]{6}', v.strip()):
            th['colors'][k] = v.strip()
    for k, v in (ch.get('fonts') or {}).items():
        if k in th['fonts'] and isinstance(v, str):
            hit = next((f for f in fonts if f.lower() == v.strip().lower()), None)
            if hit:
                th['fonts'][k] = hit
    rng = {'title': (18, 40), 'h1': (12, 26), 'h2': (11, 20), 'body': (9.5, 13), 'caption': (8, 11), 'table': (8, 12),
           'slide_title_big': (30, 60), 'slide_title': (24, 44), 'slide_body': (16, 32)}
    for k, v in (ch.get('sizes') or {}).items():
        if k in rng:
            try:
                th['sizes'][k] = max(rng[k][0], min(float(v), rng[k][1]))
            except (TypeError, ValueError):
                pass
    sl = ch.get('slide') or {}
    if sl.get('bg') in ('solid', 'gradient'):
        th['slide']['bg'] = sl['bg']
    if sl.get('accent') in ('bar', 'side', 'none'):
        th['slide']['accent'] = sl['accent']
    if sl.get('pictures') in ('image_right', 'image_left', 'image_top'):
        th['slide']['pictures'] = sl['pictures']
    if ch.get('label'):
        th['label'] = str(ch['label'])[:40]
    return th


def choose_style(rid, app, style, custom, outline):
    P = THEMES['presets']
    if style in P:
        return dict(P[style], key=style)
    listing = '\n'.join(f'- {k}: {P[k]["label"]} (for {P[k]["for"]})' for k in THEMES['order'])
    if style == 'custom' and (custom or '').strip():
        out(rid, 'status', text='The vision model is writing your custom style…')
        base = P['modern']
        txt = vl([{'type': 'text', 'text':
                   f'Design a document style for this wish: "{custom.strip()[:300]}".\nThe {app} is about:\n{outline}\n\n'
                   f'Start from this style and change what the wish needs. Fonts must come from: {", ".join(THEMES["fonts_ok"])}. '
                   'Colours as #RRGGBB; text must read clearly on its background. Reply with JSON only:\n'
                   '{"label": "short name", "colors": {"text","heading","accent","muted","table_header_bg","table_header_text",'
                   '"table_stripe","slide_bg","slide_bg2","title_bg","slide_heading","slide_text"}, "fonts": {"heading","body"}, '
                   '"sizes": {"body","h1","slide_title","slide_body"}, "slide": {"bg": "solid"|"gradient", "accent": "bar"|"side"|"none", '
                   '"pictures": "image_right"|"image_left"|"image_top"}}\n\nStarting style: ' + json.dumps({k: base[k] for k in ('colors', 'fonts', 'sizes', 'slide')})}],
                 max_tokens=700)
        ch = _obj(txt) or {}
        th = _valid_theme(base, ch)
        th['label'] = 'Your look'                 # the model's own name for it ("cafe_warm") is not for people
        th['why'] = f'As asked: “{custom.strip()[:90]}”'
        th['key'] = 'custom'
        return th
    out(rid, 'status', text='The vision model is picking a style for the topic…')
    txt = vl([{'type': 'text', 'text':
               f'Pick the best visual style for this {"presentation" if app == "impress" else "document"}.\n{outline}\n\nStyles:\n{listing}\n\n'
               'Reply with JSON only: {"style": "<key>", "accent": "#RRGGBB" or null (a colour that suits the topic, or null to keep the style\'s), '
               '"why": "one short sentence"}'}], max_tokens=200)
    j = _obj(txt) or {}
    key = j.get('style') if j.get('style') in P else 'modern'
    th = dict(P[key], key=key)
    acc = j.get('accent')
    if isinstance(acc, str) and re.fullmatch(r'#[0-9A-Fa-f]{6}', acc.strip()):
        th = _valid_theme(th, {'colors': {'accent': acc.strip()}})
        th['key'] = key
    th['why'] = str(j.get('why') or '')[:160]
    return th


# ------------------------------------------------------------------ looking at a page
OPS = {
    'impress': ('{"op":"layout","pattern":"text"|"image_right"|"image_left"|"image_top","size":"small"|"medium"|"large"} '
                '(re-arranges THIS slide: title on top, text and pictures placed by Lumi; size = how big the picture is)\n'
                '{"op":"text_size","id":N,"pt":N}  {"op":"fit","id":N} (shrink text until it fits its box)  '
                '{"op":"grow","id":N} (bigger text to use empty space)\n'
                '{"op":"align","id":N,"align":"left"|"center"}  {"op":"image_fill","id":N} (crop the picture to fill its box)  '
                '{"op":"image_fit","id":N} (whole picture, no crop)  {"op":"spacing","id":N,"after_pt":N}'),
    'writer': ('{"op":"image_width","id":N,"cm":N} (pictures and charts, 4-16 cm)\n'
               '{"op":"keep_with_next","id":N}  {"op":"page_break_before","id":N}  {"op":"keep_table","id":N} (table on one page)  '
               '{"op":"table_font","id":N,"pt":N}\n'
               '{"op":"caption","id":N} (a short line under a picture/table)  {"op":"spacing","id":N,"before_pt":N,"after_pt":N}  '
               '{"op":"text_size","id":N,"pt":N} (changes every paragraph of that kind, e.g. all headings)'),
}


def _describe(app, it, lay):
    if app == 'impress':
        x, y, w, h = it['box']
        pg = next(p for p in lay['pages'] if p['n'] == it['page'])
        geo = f'x {x / pg["w"]:.0%} y {y / pg["h"]:.0%} w {w / pg["w"]:.0%} h {h / pg["h"]:.0%}' + (f', {it["pt"]:g} pt' if it.get('pt') else '')
    else:
        geo = (f'{it.get("w", 0) / 1000:.1f}x{it.get("h", 0) / 1000:.1f} cm' if it['role'] in ('picture', 'chart')
               else f'{it.get("rows")}x{it.get("cols")}' if it['role'] == 'table' else f'{it.get("pt", "?")} pt {it.get("font", "")}')
    txt = f' "{it["text"][:60]}"' if it.get('text') else ''
    return f'#{it["id"]} {it["role"]}{txt} ({geo})'


KIT_OPS = ('\n{"op":"text_side","side":"left"|"right"|"center"|"top"|"top_left"|"bottom"} (move the title and text of THIS slide to '
           'the calm, empty part of its background picture)  {"op":"veil","on":true|false} (a soft panel behind the text when '
           'the picture under it is busy and the text is hard to read)  {"op":"kit_page","page":"title"|"section"|"content"|'
           '"compare"|"closing"} (use another page of the theme: section = intro/divider, compare = two sides or a table)')
KIT_HELP = ('This slide sits on a full-slide background picture from the theme. Text must sit on a calm, empty part of the '
            'picture and read clearly (light text on dark areas, dark text on light areas). If the text covers a busy '
            'part of the picture, move it with text_side or add a veil. If the slide is the wrong kind of page (e.g. a '
            'comparison shown as a plain list), use kit_page.\n')


def look(rid, app, page, lay, rend, theme, rule_probs, before=None, mode='auto'):
    """The model looks at one page. Returns (problems, fixes, score)."""
    rp = next(r for r in rend['pages'] if r['n'] == page)
    items = [it for it in lay['items'] if it.get('page') == page]
    boxes = []
    if app == 'impress':
        pg = next(p for p in lay['pages'] if p['n'] == page)
        boxes = [(it['id'], _px(it['box'], pg, rp, rp['png'])) for it in items]
    else:
        from PIL import Image
        wpx, hpx = Image.open(rp['png']).size
        k = wpx / rp['w_pt'] if rp['w_pt'] else 1
        for it in items:
            if it['role'] in ('heading', 'title', 'caption') and it.get('text'):
                b = _find_words(rp['words'], it['text'], rp['w_pt'])
                if b:
                    boxes.append((it['id'], (int(b[0] * k) - 3, int(b[1] * k) - 3, int(b[2] * k) + 3, int(b[3] * k) + 3)))
    os.makedirs(os.path.join(RUN, 'marked'), exist_ok=True)
    marked = _marked(rp['png'], boxes, os.path.join(RUN, 'marked', f'p{page}-{int(time.time() * 1000)}.png'))
    kind = 'slide' if app == 'impress' else 'page'
    kit = app == 'impress' and bool((theme or {}).get('kit'))
    probs_txt = '\n'.join(f'- #{p["id"]}: {p["issue"]}' if p['id'] else f'- {p["issue"]}' for p in rule_probs) or '- none'
    hist = ''
    if before:
        hist = '\nEarlier on this ' + kind + ' you found: ' + '; '.join(before)[:500] + '. Fixes were applied. Check whether they are solved.'
    theme_txt = f'{theme.get("label", "")}: headings {theme["fonts"]["heading"]}, body {theme["fonts"]["body"]}, accent {theme["colors"]["accent"]}' if theme else 'the document\'s own look (keep it)'
    prompt = (f'You are a careful layout designer checking {kind} {page} of {len(rend["pages"]) and rend["count"]} of a '
              f'{"presentation" if app == "impress" else "document"}. Look at the picture. Numbered magenta tags mark items.\n'
              f'Style: {theme_txt}.\nItems:\n' + '\n'.join(_describe(app, it, lay) for it in items) +
              f'\nMeasured problems (exact):\n{probs_txt}{hist}\n\n'
              'Be a strict reviewer and compare with the work of a professional designer. Look for: large empty areas, text too '
              'small for the space it has, a picture too small or not lined up with the text, unbalanced left/right weight, '
              'crowded text, text running out of its box, items overlapping, inconsistent sizes. A 10 means nothing could be '
              'improved; most first drafts are 5-7. '
              + (KIT_HELP if kit else '') +
              'Never change words, numbers or pictures; only formatting. Use only these fixes, with item numbers from this '
              f'{kind}:\n{OPS[app]}{KIT_OPS if kit else ""}\n\nReply with JSON only, no explanation:\n'
              '{"score": 1-10, "looks": "one short sentence", "problems": [{"id": N or null, "issue": "short"}], "fixes": [ ... ]}\n'
              'If it already looks good, give an empty fixes list.')
    txt = vl([_png_part(marked), {'type': 'text', 'text': prompt}], max_tokens=600)
    j = _obj(txt) or {}
    ids = {it['id'] for it in items}
    allowed = {'impress': {'layout', 'text_size', 'fit', 'grow', 'align', 'image_fill', 'image_fit', 'spacing'},
               'writer': {'image_width', 'keep_with_next', 'page_break_before', 'keep_table', 'table_font', 'caption', 'spacing', 'text_size'}}[app]
    if kit:
        allowed = allowed | {'text_side', 'veil', 'kit_page'}
    fixes = []
    for f in j.get('fixes') or []:
        if not isinstance(f, dict) or f.get('op') not in allowed:
            continue
        if f['op'] in ('layout', 'text_side', 'veil', 'kit_page'):
            f = {**f, 'slide': page}
        else:
            try:
                f['id'] = int(f.get('id'))
            except (TypeError, ValueError):
                continue
            if f['id'] not in ids:
                continue
        fixes.append(f)
    probs = [p for p in (j.get('problems') or []) if isinstance(p, dict) and p.get('issue')][:8]
    byid = {it['id']: it for it in items}
    for i, f in enumerate(fixes):
        if f['op'] == 'text_size' and byid.get(f['id'], {}).get('pt'):
            cur = byid[f['id']]['pt']
            said = ' '.join(str(p.get('issue', '')) for p in probs if p.get('id') == f['id']).lower()
            try:
                want = float(f.get('pt'))
            except (TypeError, ValueError):
                want = cur
            if 'small' in said and want <= cur:
                fixes[i] = {'op': 'grow', 'id': f['id']} if app == 'impress' else {**f, 'pt': cur + 1}
            elif ('large' in said or 'big' in said) and want >= cur:
                fixes[i] = {**f, 'pt': cur - 2}
    try:
        score = max(1, min(10, int(j.get('score'))))
    except (TypeError, ValueError):
        score = None
    return probs, fixes, score, str(j.get('looks') or '')[:200], marked


# ------------------------------------------------------------------ the step
def _thumbs(rend, n=4):
    return [p['png'] for p in rend['pages'][:n]]


def _outline(lay, app):
    if app == 'impress':
        ts = [it['text'] for it in lay['items'] if it['role'] in ('title', 'subtitle') and it.get('text')]
    else:
        ts = [it['text'] for it in lay['items'] if it['role'] in ('title', 'heading') and it.get('text')]
    return 'Title and headings: ' + ' | '.join(t[:80] for t in ts[:14])


def _fix_key(f):
    return (f.get('op'), f.get('id'), f.get('slide'))


BG_DIR = os.path.join(os.environ.get('XDG_DATA_HOME') or os.path.expanduser('~/.local/share'), 'dot-ui', 'design-backgrounds')
BG_PROMPTS = {     # FLUX backgrounds for the styles that use one: abstract, no text, no people (made once, then reused)
    'business': 'abstract modern corporate architecture, glass skyscraper facade seen from below, deep navy blue and sky blue '
                'tones, soft daylight, clean geometric lines, minimal, professional photography, no text, no people, no logos',
    'pitch': 'abstract bold geometric background, overlapping translucent royal blue planes and soft light beams, a few warm '
             'yellow highlights, smooth gradients, modern startup aesthetic, no text, no people, no logos',
    'sales': 'abstract upward growth concept, rising smooth curved ribbons in deep teal and warm coral orange, soft studio '
             'light, sand coloured background, modern minimal 3d render, no text, no numbers, no people',
    'marketing': 'vibrant fluid gradient background, flowing liquid shapes in violet, hot pink and orange, glossy, soft grain, '
                 'modern creative agency aesthetic, no text, no people, no logos'}


def ensure_background(rid, key):
    """Make the style's FLUX background if it is missing (about 80 s; the graphics card must be free, so the running
    model is stopped first and the caller starts the next one). 'have', 'made' or False."""
    bg = ((THEMES['presets'].get(key) or {}).get('look') or {}).get('bg_image')
    if not bg or bg not in BG_PROMPTS:
        return False
    path = os.path.join(BG_DIR, f'{bg}.png')
    if os.path.exists(path):
        return 'have'
    import subprocess
    flux = os.path.join(HERE, 'mcp', 'flux_edit.py')
    py = os.path.join(HERE, '.venv', 'bin', 'python')
    if not os.path.exists(flux) or not os.path.exists(py):
        return False
    os.makedirs(BG_DIR, exist_ok=True)
    out(rid, 'status', text=f'Making the {THEMES["presets"][key]["label"]} background with FLUX (once, about a minute)…')
    D.stop_llama()
    tmp = path + '.part.png'
    try:
        r = subprocess.run([py, flux, '--output', tmp, '--prompt', BG_PROMPTS[bg], '--aspect', '16:9', '--size', '768',
                            '--steps', '20'], capture_output=True, text=True, timeout=900)
        if r.returncode == 0 and os.path.exists(tmp):
            os.replace(tmp, path)
            return 'made'
        log('background failed', (r.stderr or r.stdout)[-300:])
    except Exception as e:
        log('background failed', e)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    return False


def design(rid, app, doc, style='auto', custom='', mode='auto', passes=2):
    """mode: auto (apply), approve (apply, then the user keeps or undoes each change), fix (keep the look, fix problems)."""
    t0 = time.time()
    LOG.clear()
    shutil.rmtree(RUN, ignore_errors=True)
    os.makedirs(RUN, exist_ok=True)
    dk = {'doc': doc} if doc else {}
    prev = getattr(D, 'CURRENT', 'gpt-oss')
    changes, seen = [], set()
    switched = False
    try:
        vl_id, vl_name = VL, 'Qwen3-VL 8B'
        if hasattr(D, 'job_model'):                       # the vision model chosen for Design (dot-ui › Lumi › Models)
            dm = D.job_model('design')
            if not dm:
                raise RuntimeError('No vision model is on this computer. dot-ui › Lumi › Models shows how to add one.')
            if dm['kind'] != 'vision':
                raise RuntimeError(f'{dm["name"]} cannot see pages. Choose a vision model for Design in dot-ui › Lumi › Models.')
            vl_id, vl_name = dm['id'], dm['name']
        elif not any(k == VL for k, _ in D.brains()):
            raise RuntimeError('Qwen3-VL 8B is not on this computer (~/models/vl).')
        if mode != 'fix' and style in THEMES['presets'] and ensure_background(rid, style) == 'made' and prev == vl_id:
            D.start_llama()                               # the background was made while the vision model was already running
        if prev != vl_id:                                 # one model for writing and design: no switch at all
            out(rid, 'status', text=f'Switching to {vl_name} for design (about a minute)…')
            why = D.switch_brain(vl_id)
            if why:
                raise RuntimeError(why)
            switched = True
            out(rid, 'brains', list=D.brains(), current=D.CURRENT)
        out(rid, 'status', text='Rendering the pages…')
        b = tool('design_begin', backup_dir=BACKUPS, **dk)
        rend0 = tool('design_render', outdir=os.path.join(RUN, 'before'), dpi=60, **dk)
        lay0 = tool('design_layout', **dk)
        before_probs = rules(app, lay0, rend0)
        theme = None
        if mode != 'fix':
            if str(style).startswith('kit:'):            # a theme kit made in step 2 (or a saved one)
                import office_theme as OT
                kit = OT.load(style[4:])
                if not kit:
                    raise RuntimeError('That saved theme is no longer on this computer.')
                theme = OT.as_theme(kit)
                theme['why'] = f'Your theme “{kit["name"]}”: a page picture for every page type'
            else:
                theme = choose_style(rid, app, style, custom, _outline(lay0, app))
            out(rid, 'status', text=f'Applying the {theme.get("label", "style")} style…')
            r = tool('design_apply', ops=[{'op': 'theme', 'theme': theme, 'group': 'theme'}], **dk)
            for x in r:
                if x['ok']:
                    changes.append({'group': 'theme', 'page': None, 'text': x['text'] + (f' — {theme["why"]}' if theme.get('why') else '')})
                else:
                    raise RuntimeError('The style could not be applied: ' + x['text'])
        def balance(tag):
            # a design must not make a Writer document longer: shrink the pictures a step at a time until it is not
            if app != 'writer':
                return
            # a cover band takes the top of page 1: that one extra page is allowed
            extra = 1 if theme and ((theme.get('look') or {}).get('doc_cover') or 'none') != 'none' else 0
            for k in range(4):
                cnt = tool('design_render', outdir=os.path.join(RUN, f'count-{tag}-{k}'), dpi=20, **dk)['count']
                if cnt <= rend0['count'] + extra:
                    return
                g = f'fit-{tag}-{k}'
                r = tool('design_apply', ops=[{'op': 'shrink_pictures', 'pct': 85, 'group': g}], **dk)[0]
                log('page count', cnt, '>', rend0['count'], r)
                if not r['ok']:
                    return
                changes.append({'group': g, 'page': None, 'text': r['text']})

        pages_to_look, notes, scores, looks = None, {}, {}, {}
        for p in range(1, max(1, int(passes)) + 2):            # pass 1 looks at every page; later ones only where fixes went
            balance(p)
            rend = tool('design_render', outdir=os.path.join(RUN, f'pass{p}'), dpi=72, **dk)
            lay = tool('design_layout', **dk)
            rprobs = rules(app, lay, rend)
            todo = pages_to_look or [x['n'] for x in rend['pages']]
            fixes = []
            last = p == max(1, int(passes)) + 1
            for n in todo:
                out(rid, 'status', text=f'{"Checking" if p > 1 else "Looking at"} {"slide" if app == "impress" else "page"} {n} of {rend["count"]}'
                                        f'{" (pass " + str(p) + ")" if p > 1 else ""}…')
                mine = [x for x in rprobs if x['page'] == n]
                probs, vfix, score, look_txt, _ = look(rid, app, n, lay, rend, theme, mine, notes.get(n), mode)
                scores[n], looks[n] = score, look_txt
                vl_notes = [f'#{x.get("id")}: {x["issue"]}' if x.get('id') else x['issue'] for x in probs]
                notes[n] = vl_notes + [x['issue'] for x in mine if not any(v.endswith(x['issue']) for v in vl_notes)]
                if last:
                    continue
                page_fix = [x['fix'] for x in mine if x.get('fix')] + vfix
                for f in page_fix:
                    if _fix_key(f) not in seen or p > 1 and f.get('op') in ('fit',):
                        fixes.append((n, f))
            if last or not fixes:
                break
            out(rid, 'status', text=f'Applying {len(fixes)} fixes…')
            done_pages = set()
            for k, (n, f) in enumerate(fixes):
                g = f'p{p}-{k}'
                th = theme or THEMES['presets']['light']
                r = tool('design_apply', ops=[{**f, 'theme': th, 'group': g}], **dk)[0]
                seen.add(_fix_key(f))
                if r['ok'] and r.get('changes'):
                    changes.append({'group': g, 'page': n, 'text': r['text']})
                    done_pages.add(n)
                elif not r['ok']:
                    log('fix refused', f, r['text'])
            if not done_pages:
                break
            pages_to_look = sorted(done_pages)
        balance('end')
        fp = tool('design_fingerprint', **dk)
        if fp.get('same') is False:
            tool('design_revert', **dk)
            raise RuntimeError('Something other than formatting changed, so every change was undone.')
        rendF = tool('design_render', outdir=os.path.join(RUN, 'after'), dpi=60, **dk)
        remaining = []
        for n, ps in notes.items():
            for x in ps[:3]:
                remaining.append({'page': n, 'issue': x})
        sc = [v for v in scores.values() if v]
        out(rid, 'designed', ok=True, changes=changes, before=_thumbs(rend0), after=_thumbs(rendF), pages=rendF['count'],
            theme=(theme or {}).get('label', 'Kept the document\'s look'), why=(theme or {}).get('why', ''),
            before_issues=[{'page': x['page'], 'issue': x['issue']} for x in before_probs][:12], remaining=remaining[:12],
            score=round(sum(sc) / len(sc), 1) if sc else None, looks=looks, backup=b['backup'], secs=round(time.time() - t0), mode=mode)
    except Exception as e:
        log('failed', type(e).__name__, e)
        out(rid, 'designed', ok=False, text=str(e)[:300])
    finally:
        if switched:
            out(rid, 'status', text='Switching back to the writing model…')
            why = D.switch_brain(prev)
            out(rid, 'brains', list=D.brains(), current=D.CURRENT)
            if why:
                out(rid, 'error', text=why)
        try:
            with open(os.path.join(RUN, 'design.log'), 'w') as f:
                f.write('\n'.join(LOG))
        except OSError:
            pass
        out(rid, 'done', text='')


def revert(rid, doc, groups=None):
    r = tool('design_revert', groups=groups or [], **({'doc': doc} if doc else {}))
    out(rid, 'design_reverted', groups=groups or 'all', n=r.get('reverted', 0))
    out(rid, 'done', text='')


def export(rid, doc, title, exts):
    """Step 5: copies in the chosen formats, in Documents; never replaces a file."""
    dk = {'doc': doc} if doc else {}
    saved = []
    for ext in exts or []:
        plain = re.sub(r'\.(odt|ods|odp|docx?|pptx?|xlsx?|rtf|txt)$', '', (title or '').strip(), flags=re.I).replace('&', ' and ')
        words, name = re.sub(r'[^\w\- ]+', '', plain or 'Lumi document').split(), ''
        for w in words:
            if len(name) + len(w) > 60:
                break
            name = f'{name} {w}'.strip()
        name = f'Documents/{name or "Lumi document"}'
        for n in range(1, 50):
            r = _oa().call('office_save', {'path': f'{name}{"" if n == 1 else f" {n}"}.{ext}', 'copy': True, **dk})
            if 'already exists' not in r:
                break
        saved.append(r)
    out(rid, 'exported', ok=all(not s.startswith('Error') for s in saved), saved=saved)
    out(rid, 'done', text='')

"""Theme kits: step 2 of the Writer/Impress studio (Text → Theme → Pictures → Build & design).

  brief     GPT-OSS reads the approved content (and the user's wish, if any) and writes a theme brief: a name, a mood,
            one visual motif from the topic, a cover scene, colours and fonts.
  make      FLUX draws one background per page type (title, intro/section, content, comparison, closing), all with
            the same seed and motif so they belong together. Each prompt asks for calm empty space where the text goes.
  measure   Lumi measures every picture (edges and brightness in each region): where the calm space really is, whether
            the text there should be light or dark, and whether it needs a soft panel behind it. Qwen3-VL checks the
            finished pages later in the design step and can move the text or add the panel (office_design.py).
  keep      Kits live in ~/.local/share/dot-ui/design-themes/<slug>/ (theme.json + the pictures + previews), so a theme
            can be used again for the next document without drawing it again.
"""
import json, os, random, re, subprocess, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'mcp'))
import page_kinds as PK                                     # noqa: E402

D = None
KITS = os.path.join(os.environ.get('XDG_DATA_HOME') or os.path.expanduser('~/.local/share'), 'dot-ui', 'design-themes')
THEMES = json.load(open(os.path.join(HERE, 'design_themes.json')))
NO_TEXT = ' No text, no letters, no numbers, no logos, no watermark, no frame.'

# What each page's picture must leave free. {scene}, {motif}, {palette}, {style} come from the brief.
PROMPTS = {
    'title': '{scene}. Wide cinematic composition: the main subject sits in the right third of the picture; the left '
             'half is calm, softly out of focus and darker, in {palette}, with plenty of empty space. {style}.',
    'section': 'Minimal abstract background inspired by {motif}: a smooth, mostly flat colour field in {palette} with '
               'a soft gradient and a few subtle shapes along the bottom edge only. A large empty area. {style}.',
    'content': 'Very light, almost white minimal background with a soft tint of {palette}. Small, faded {motif} details '
               'only in the top right corner and along the right edge. The rest is clean empty space. {style}.',
    'compare': 'Very light minimal background made of two calm halves divided by a soft vertical band of light in the '
               'middle, gentle tones of {palette}, faint {motif} details along the top edge only. Lots of clean empty '
               'space. {style}.',
    'closing': '{scene_close}. The subject is small and sits low in the frame, near the bottom edge; the upper two '
               'thirds are a calm, softly blurred, darker area in tones of {palette}, shallow depth of field. {style}.',
}
# where the text may go on each page, best first (fractions of the slide: x, y, w, h)
REGIONS = {'left': (.06, .16, .46, .66), 'right': (.48, .16, .46, .66), 'center': (.12, .22, .76, .56),
           'top': (.06, .07, .88, .26), 'top_left': (.06, .07, .58, .24), 'bottom': (.06, .62, .88, .30),
           'upper': (.12, .10, .76, .44)}
CANDIDATES = {'title': ['left', 'right', 'center'], 'closing': ['upper', 'center', 'left', 'right'],
              'section': ['left', 'center', 'bottom'], 'content': ['top_left', 'top'], 'compare': ['top', 'top_left']}


def init(daemon):
    global D
    D = daemon


def _oa():
    import office_ai
    return office_ai


def out(rid, kind, **kw):
    D.emit(ev='office', id=rid, kind=kind, **kw)


def slug(s):
    return (re.sub(r'[^\w]+', '-', (s or '').lower()).strip('-')[:40] or 'theme')


# ---------------------------------------------------------------- the brief (GPT-OSS)
def _outline(app, draft):
    parts = draft.get('slides') if app == 'impress' else draft.get('sections')
    lines = []
    for p in parts or []:
        t = p.get('title') or p.get('heading') or ''
        b = ' / '.join(p.get('bullets') or []) if app == 'impress' else (p.get('text') or '')
        lines.append(f'- {t}: {b[:160]}')
    return f'Title: {draft.get("title", "")}\n' + '\n'.join(lines[:14])


def _hex(v, default):
    v = str(v or '').strip()
    return v.upper() if re.fullmatch(r'#[0-9A-Fa-f]{6}', v) else default


def brief(rid, app, draft, wish=''):
    """GPT-OSS writes the theme brief. Returns a dict (never None: a plain brief from the title when the model fails)."""
    oa = _oa()
    fonts = [f for f in THEMES['fonts_ok'] if not f.startswith('DejaVu')]    # DejaVu reads dated and runs wide
    msgs = [{'role': 'system', 'content':
             'You are an art director. Design ONE visual theme for a ' + ('presentation' if app == 'impress' else 'report') +
             ' from its content: a mood, one visual motif taken from the topic (objects, materials, places; never people\'s '
             'faces, never text), a photographic or illustrated scene for the cover, a calmer variant for the last page, a '
             'palette described in words and as hex colours, and fonts. Business and sales topics: confident, clean, '
             'premium; research: quiet and precise; marketing: bold. Avoid black-and-white or monochrome looks. '
             f'Fonts only from: {", ".join(fonts)}. Reply with JSON only:\n'
             '{"name": "2-4 word theme name", "mood": "a few words", "motif": "a short noun phrase", '
             '"scene": "one sentence: the cover picture", "scene_close": "one sentence: a calmer picture for the last page", '
             '"style": "the picture style and light, e.g. editorial photography, soft morning light", '
             '"palette": "the colours in words, e.g. deep espresso brown, cream and sage green", '
             '"colors": {"dark": "#RRGGBB", "light": "#RRGGBB", "accent": "#RRGGBB", "accent2": "#RRGGBB"}, '
             '"fonts": {"heading": "...", "body": "..."}, '
             '"picture_style": "one sentence that every other picture in the document should follow"}'},
            {'role': 'user', 'content': _outline(app, draft) + (f'\n\nThe user wants: {wish.strip()[:300]}' if (wish or '').strip() else '')}]
    out(rid, 'status', text='GPT-OSS is writing the theme brief…')
    j = None
    for _ in range(2):
        try:
            j = oa._json(oa.llm(msgs, max_tokens=900, temperature=0.7).get('content'), 'obj')
        except Exception as e:
            print('theme brief failed:', e, file=sys.stderr, flush=True)
        if j and j.get('scene'):
            break
    j = j or {}
    title = draft.get('title') or 'the topic'
    c = j.get('colors') or {}
    f = j.get('fonts') or {}

    def font(v, dflt):
        return next((x for x in fonts if x.lower() == str(v or '').strip().lower()), dflt)
    b = {'name': str(j.get('name') or f'{title[:30]} theme').strip()[:40],
         'mood': str(j.get('mood') or 'clean and confident')[:80],
         'motif': str(j.get('motif') or title)[:80],
         'scene': str(j.get('scene') or f'an elegant photograph about {title}')[:300],
         'scene_close': str(j.get('scene_close') or j.get('scene') or f'a calm photograph about {title}')[:300],
         'style': str(j.get('style') or 'editorial photography, soft natural light')[:160],
         'palette': str(j.get('palette') or 'deep navy, warm white and teal')[:120],
         'colors': {'dark': _hex(c.get('dark'), '#1E2A3A'), 'light': _hex(c.get('light'), '#F6F3EE'),
                    'accent': _hex(c.get('accent'), '#2E9BDA'), 'accent2': _hex(c.get('accent2'), '#F2A541')},
         'fonts': {'heading': font(f.get('heading'), 'Lato'), 'body': font(f.get('body'), 'Lato')},
         'picture_style': str(j.get('picture_style') or j.get('style') or '')[:200],
         'wish': (wish or '').strip()[:300], 'app': app}
    b['prompts'] = {k: (PROMPTS[k].format(**b) + NO_TEXT) for k in PK.KINDS}
    return b


# ---------------------------------------------------------------- measuring a picture
def _rel(rgb):
    """WCAG relative luminance of an (r, g, b) 0-255 colour."""
    def ch(v):
        v /= 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = [ch(x) for x in rgb[:3]]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _lum(rgb):
    r, g, b = [x / 255 for x in rgb]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def measure(path, kind):
    """Where the calm space is on this background and how text must look there.
    -> {'text': region, 'tone': 'light'|'dark' (the colour of the TEXT), 'veil': 0-100 (panel transparency; 100 = none),
        'busy': {region: score}, 'lum': {region: brightness}}"""
    from PIL import Image, ImageFilter, ImageStat
    im = Image.open(path).convert('RGB').resize((192, 108))
    g = im.convert('L')
    edges = g.filter(ImageFilter.FIND_EDGES)
    busy, lum, rel = {}, {}, {}
    for name, (x, y, w, h) in REGIONS.items():
        box = (int(x * 192), int(y * 108), int((x + w) * 192), int((y + h) * 108))
        e = ImageStat.Stat(edges.crop(box)).mean[0] / 255
        st = ImageStat.Stat(g.crop(box))
        busy[name] = round(e * 3 + st.stddev[0] / 255, 3)       # edges matter most; a soft gradient is fine
        lum[name] = round(st.mean[0] / 255, 3)
        rel[name] = _rel(ImageStat.Stat(im.crop(box)).mean)
    cands = CANDIDATES[kind]
    best = min(cands, key=lambda r: busy[r] + 0.03 * cands.index(r))   # a small nudge towards the usual place
    b = busy[best]
    L = rel[best]                                                # WCAG contrast of white / near-black text there
    c_white, c_dark = 1.05 / (L + 0.05), (L + 0.05) / 0.06
    tone = 'light' if c_white >= c_dark else 'dark'
    c = max(c_white, c_dark)
    veil = 100
    if b > 0.30 or c < 2.6:
        veil = 25
    elif b > 0.17 or c < 3.6:
        veil = 45
    elif b > 0.10 or c < 4.5:
        veil = 65
    return {'text': best, 'tone': tone, 'veil': veil, 'busy': busy, 'lum': lum}


def palette_of(paths):
    """Colours taken from the pictures themselves, so the shapes and text match what FLUX really drew."""
    from PIL import Image
    import colorsys
    cols = []
    for p in paths:
        try:
            im = Image.open(p).convert('RGB').resize((96, 54)).quantize(6, method=Image.Quantize.MEDIANCUT)
        except Exception:
            continue
        pal = im.getpalette()[:18]
        counts = sorted(im.getcolors(), reverse=True)
        for n, i in counts:
            cols.append((n, tuple(pal[i * 3:i * 3 + 3])))
    if not cols:
        return {}

    def sat(c):
        return colorsys.rgb_to_hsv(*[x / 255 for x in c])[1]
    hexc = lambda c: '#%02X%02X%02X' % c                               # noqa: E731
    dark = min(cols, key=lambda nc: _lum(nc[1]) - nc[0] / 20000)[1]
    lightest = max(cols, key=lambda nc: _lum(nc[1]) + nc[0] / 20000)[1]
    mids = [nc for nc in cols if 0.32 < _lum(nc[1]) < 0.78 and sat(nc[1]) > 0.3]
    res = {'light': hexc(lightest)}
    if mids:                                                     # a clear, lively colour; else the brief's own
        res['accent'] = hexc(max(mids, key=lambda nc: sat(nc[1]) * (1 + nc[0] / 3000))[1])
    if _lum(dark) < 0.22:
        res['dark'] = hexc(dark)
    return res


# ---------------------------------------------------------------- previews
def _font(size, bold=False, name='Lato'):
    from PIL import ImageFont
    for f in (f'/usr/share/fonts/truetype/lato/Lato-{"Bold" if bold else "Regular"}.ttf',
              '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf' if bold else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'):
        try:
            return ImageFont.truetype(f, size)
        except OSError:
            continue
    return ImageFont.load_default()


def preview(path, m, kind, colors, title, outpath):
    """The background with a mock-up of where the text goes (the real title on the title page)."""
    from PIL import Image, ImageDraw
    im = Image.open(path).convert('RGB').resize((640, 360))
    d = ImageDraw.Draw(im, 'RGBA')
    x, y, w, h = [v * s for v, s in zip(REGIONS[m['text']], (640, 360, 640, 360))]
    dark = tuple(int(colors['dark'][i:i + 2], 16) for i in (1, 3, 5))
    fg = (255, 255, 255) if m['tone'] == 'light' else dark
    if m['veil'] < 100:
        base = dark if m['tone'] == 'light' else (255, 255, 255)
        d.rounded_rectangle((x - 10, y - 10, x + w + 10, y + h + 10), 10, fill=base + (int(255 * (100 - m['veil']) / 100),))
    acc = tuple(int(colors['accent2'][i:i + 2], 16) for i in (1, 3, 5))
    d.rectangle((x, y, x + 46, y + 5), fill=acc)
    label = title if kind == 'title' else PK.LABELS[kind]
    words, line, lines = label.split(), '', []
    f = _font(30 if kind in ('title', 'closing', 'section') else 22, True)
    for wd in words:
        if d.textlength((line + ' ' + wd).strip(), font=f) > w:
            lines.append(line)
            line = wd
        else:
            line = (line + ' ' + wd).strip()
    lines.append(line)
    ty = y + 14
    for ln in lines[:3]:
        d.text((x + (w - d.textlength(ln, font=f)) / 2 if m['text'] == 'center' else x, ty), ln, fill=fg, font=f)
        ty += f.size * 1.2
    if kind in ('content', 'compare'):                       # grey bars for the body text
        cols = 2 if kind == 'compare' else 1
        cw = (560 - 20 * (cols - 1)) / cols
        for c in range(cols):
            for k in range(4):
                bx = 40 + c * (cw + 20)
                d.rounded_rectangle((bx, 130 + k * 36, bx + cw * (0.9 - 0.12 * (k % 2)), 142 + k * 36), 5, fill=dark + (110,))
    im.save(outpath)
    return outpath


# ---------------------------------------------------------------- making a kit (FLUX)
def make(rid, b, title='', kinds=None):
    """FLUX draws the pages (GPT-OSS is stopped first; the caller decides what to start afterwards).
    Returns the kit dict, or None when nothing was made."""
    oa = _oa()
    kinds = [k for k in (kinds or PK.KINDS) if k in PK.KINDS]
    folder = os.path.join(KITS, slug(b['name']))
    n = 2
    while os.path.exists(folder):
        folder = os.path.join(KITS, f'{slug(b["name"])}-{n}')
        n += 1
    os.makedirs(folder)
    seed = random.randint(1, 2 ** 31 - 1)
    out(rid, 'status', text='Pausing GPT-OSS to free the graphics card…')
    D.stop_llama()
    pages = {}
    for i, k in enumerate(kinds):
        if oa._cancel.is_set():
            break
        path = os.path.join(folder, f'{k}.png')
        out(rid, 'theme_page', page=k, state='making', n=i + 1, total=len(kinds))
        t0 = time.time()
        p = subprocess.Popen([oa.VENV_PY, oa.FLUX, '--output', path, '--prompt', b['prompts'][k], '--aspect', '16:9',
                              '--size', '768', '--steps', '20', '--seed', str(seed)],
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=True)
        oa._flux['p'] = p
        so, se = p.communicate()
        oa._flux['p'] = None
        if p.returncode == 0 and os.path.exists(path):
            pages[k] = {'file': f'{k}.png', **{x: y for x, y in measure(path, k).items() if x in ('text', 'tone', 'veil')}}
            out(rid, 'theme_page', page=k, state='ready', path=path, secs=round(time.time() - t0), n=i + 1, total=len(kinds))
        else:
            err = (se or so or '').strip().splitlines()[-1:] or ['unknown error']
            out(rid, 'theme_page', page=k, state='failed', text=err[0][:200], n=i + 1, total=len(kinds))
    if not pages:
        try:
            os.rmdir(folder)
        except OSError:
            pass
        return None
    colors = dict(b['colors'])
    colors.update(palette_of([os.path.join(folder, pages[k]['file']) for k in ('title', 'section') if k in pages]))
    kit = {'name': b['name'], 'slug': os.path.basename(folder), 'made': time.strftime('%Y-%m-%d %H:%M'), 'seed': seed,
           'brief': b, 'colors': colors, 'fonts': b['fonts'], 'pages': pages}
    _previews(folder, kit, title)
    json.dump(kit, open(os.path.join(folder, 'theme.json'), 'w'), indent=1)
    return summary(kit)


def _previews(folder, kit, title):
    for k, pg in kit['pages'].items():
        try:
            preview(os.path.join(folder, pg['file']), pg, k, kit['colors'], title or kit['name'],
                    os.path.join(folder, f'preview-{k}.jpg'))
        except Exception as e:
            print('theme preview failed:', k, e, file=sys.stderr, flush=True)


def remake_page(rid, kit_slug, kind):
    """Draw one page of a saved kit again (a new seed), keeping the rest."""
    oa = _oa()
    kit = load(kit_slug)
    if not kit or kind not in PK.KINDS:
        return None
    folder = os.path.join(KITS, kit['slug'])
    path = os.path.join(folder, f'{kind}.png')
    tmp = path + '.new.png'
    D.stop_llama()
    out(rid, 'theme_page', page=kind, state='making', n=1, total=1)
    t0 = time.time()
    p = subprocess.Popen([oa.VENV_PY, oa.FLUX, '--output', tmp, '--prompt', kit['brief']['prompts'][kind], '--aspect', '16:9',
                          '--size', '768', '--steps', '20', '--seed', str(random.randint(1, 2 ** 31 - 1))],
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=True)
    oa._flux['p'] = p
    p.communicate()
    oa._flux['p'] = None
    if p.returncode != 0 or not os.path.exists(tmp):
        out(rid, 'theme_page', page=kind, state='failed', text='FLUX did not finish.', n=1, total=1)
        return summary(kit)
    old = os.path.join(folder, f'{kind}-{time.strftime("%H%M%S")}.png')     # the earlier picture is kept
    if os.path.exists(path):
        os.replace(path, old)
    os.replace(tmp, path)
    kit['pages'][kind] = {'file': f'{kind}.png', **{x: y for x, y in measure(path, kind).items() if x in ('text', 'tone', 'veil')}}
    _previews(folder, kit, '')
    json.dump(kit, open(os.path.join(folder, 'theme.json'), 'w'), indent=1)
    out(rid, 'theme_page', page=kind, state='ready', path=path, secs=round(time.time() - t0), n=1, total=1)
    return summary(kit)


# ---------------------------------------------------------------- saved kits
def load(kit_slug):
    p = os.path.join(KITS, os.path.basename(kit_slug or ''), 'theme.json')
    try:
        k = json.load(open(p))
        k['slug'] = os.path.basename(os.path.dirname(p))
        return k
    except (OSError, ValueError):
        return None


def summary(kit):
    folder = os.path.join(KITS, kit['slug'])
    pv = lambda k: os.path.join(folder, f'preview-{k}.jpg')           # noqa: E731
    return {'slug': kit['slug'], 'name': kit['name'], 'made': kit.get('made', ''), 'colors': kit['colors'],
            'fonts': kit['fonts'], 'mood': kit['brief'].get('mood', ''),
            'pages': {k: {'path': os.path.join(folder, v['file']), 'preview': pv(k) if os.path.exists(pv(k)) else os.path.join(folder, v['file']),
                          'text': v['text'], 'tone': v['tone'], 'veil': v['veil']} for k, v in kit['pages'].items()}}


def saved():
    res = []
    if os.path.isdir(KITS):
        for name in os.listdir(KITS):
            k = load(name)
            if k and k.get('pages'):
                res.append(summary(k))
    return sorted(res, key=lambda s: s['made'], reverse=True)


# ---------------------------------------------------------------- a kit as a design style
def _mix(a, b, f):
    a = [int(a[i:i + 2], 16) for i in (1, 3, 5)]
    b = [int(b[i:i + 2], 16) for i in (1, 3, 5)]
    return '#%02X%02X%02X' % tuple(int(x + (y - x) * f) for x, y in zip(a, b))


def as_theme(kit, kinds=None):
    """The kit as a full design style for design_apply: the Business preset's sizes and spacing, the kit's colours,
    fonts and pages (absolute paths). kinds: an optional page type per slide."""
    base = json.loads(json.dumps(THEMES['presets']['business']))
    c = kit['colors']
    dark, light, acc, acc2 = c['dark'], c['light'], c['accent'], c.get('accent2', c['accent'])
    base['colors'].update({
        'text': _mix(dark, '#1C1C1C', 0.7),          # body text: nearly neutral, a hint of the theme
        'heading': dark, 'accent': acc, 'accent2': acc2, 'muted': _mix(dark, '#FFFFFF', 0.45),
        'table_header_bg': dark, 'table_header_text': '#FFFFFF', 'table_stripe': _mix(light, '#FFFFFF', 0.45),
        'slide_bg': '#FFFFFF', 'slide_bg2': _mix(light, '#FFFFFF', 0.5), 'slide_heading': dark, 'slide_text': _mix(dark, '#1C1C1C', 0.6),
        'tint': _mix(light, '#FFFFFF', 0.3), 'title_bg': dark})
    base['fonts'] = dict(kit['fonts'])
    base['label'] = kit['name']
    base['key'] = 'kit:' + kit['slug']
    base['for'] = 'your theme kit'
    base['look'] = {'slide_title': 'kit', 'slide_content': 'kit', 'pic_frame': 'offset', 'slide_num': True,
                    'doc_cover': 'kit', 'doc_heading': 'rule_left', 'doc_footer': True}
    folder = os.path.join(KITS, kit['slug'])
    base['kit'] = {'name': kit['name'], 'pages': {k: {**v, 'file': os.path.join(folder, v['file'])} for k, v in kit['pages'].items()}}
    if kinds:
        base['kit']['kinds'] = kinds
    return base


def draft_kinds(app, draft):
    """A page type for every slide of a draft (the title slide Lumi adds first is 'title')."""
    if app != 'impress':
        return None
    sl = [{'title': draft.get('title'), 'body': draft.get('subtitle', ''), 'title_slide': True}]
    sl += [{'title': s.get('title'), 'body': '\n'.join(s.get('bullets') or []), 'pics': 0, 'title_slide': False}
           for s in draft.get('slides') or []]
    return PK.deck_kinds(sl)

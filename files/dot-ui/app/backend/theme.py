"""DOT-UI · Theme: the look of the suite.

- style: 'dotui' (today's look) or 'glass' (frosted see-through widgets, Quick Settings and dock;
  icons stay as they are, the notch stays black). dot-ui@local and nothing-widgets@local draw it.
- accent: 'default' (Nothing white + red, as today) or one premium colour that recolours, at once,
  the desktop widgets (text, Glyph, weather icons, clock hands …), the notch, and Quick Settings
  (active toggles, brightness/volume bars, switches). Every colour has a bright shade for dark
  surfaces and a deep shade for light ones, so it reads in dark and light mode.
- lock: the lock screen's own picture, blur and dim, and widgets placed on it (dot-lock@local).

Everything is in ~/.config/dot-ui/theme.json; the shell extensions watch that file.
"""
import base64
import copy
import hashlib
import io
import json
import os
import subprocess
from pathlib import Path

HOME = Path.home()
CFG = Path(os.environ.get('XDG_CONFIG_HOME', HOME / '.config')) / 'dot-ui' / 'theme.json'
THUMBS = Path(os.environ.get('XDG_CACHE_HOME', HOME / '.cache')) / 'dot-ui' / 'theme-thumbs'
SYSTEM_BG = Path('/usr/share/backgrounds')
CHOOSER = None          # set by dot_ui.py: native file chooser

# id: (name, bright shade for dark surfaces, deep shade for light surfaces, text on the bright shade)
PALETTE = {
    'champagne': ('Champagne', '#E3C58F', '#8C6A2E', '#1C1406'),
    'rosegold':  ('Rose gold', '#EDB8A6', '#9E5845', '#2A120B'),
    'platinum':  ('Platinum', '#DCE2EA', '#556172', '#11151B'),
    'sage':      ('Sage', '#B7CFAC', '#55744B', '#111A0E'),
    'mint':      ('Mint', '#9FE8D0', '#23806A', '#04201A'),
    'ocean':     ('Ocean', '#74D4CD', '#1B7772', '#03201E'),
    'ice':       ('Ice blue', '#AED9F6', '#2B6F9E', '#06192A'),
    'sapphire':  ('Sapphire', '#9DB0FF', '#3A50C2', '#0B1033'),
    'lavender':  ('Lavender', '#CBBBF6', '#6650B0', '#160F2E'),
    'amethyst':  ('Amethyst', '#BB97F6', '#6E3DC0', '#1A0A33'),
    'peach':     ('Peach', '#F8C29A', '#A65A26', '#2A1406'),
    'sand':      ('Sand', '#D9CAAA', '#7A6642', '#1E170A'),
    'forge':     ('Forge', '#FF6A55', '#A8141F', '#2A0503'),
    'crimsongold': ('Crimson Gold', '#F4C542', '#7A560C', '#2A1A02'),
    'crimsoncobalt': ('Crimson Cobalt', '#5AA9FF', '#1D5BB5', '#03142B'),
    'citrinecobalt': ('Citrine Cobalt', '#7FB2FF', '#2449A8', '#06122E'),
    'verdant':   ('Verdant', '#8CCB8C', '#2E6234', '#06200B'),
}

WIDGETS = {
    'weather': ('Weather', 'temperature and sky, from the Weather widget'),
    'battery': ('Battery', 'charge and charging'),
    'calendar': ('Calendar', 'this month, today marked'),
    'music': ('Now playing', 'song and artist; shows what you play to anyone at the screen'),
    'note': ('Note', 'your own line, e.g. “If found, call …”'),
}
SLOTS = ('tl', 'tr', 'bl', 'br', 'under')

DEFAULTS = {
    'style': 'dotui',
    'accent': 'default',
    'lock': {
        'background': 'desktop',      # 'desktop' | 'picture'
        'picture': '',
        'blur': 'strong',              # 'off' | 'soft' | 'strong'
        'dim': 'medium',               # 'light' | 'medium' | 'dark'
        'widgets': [],                 # [{'id': 'weather', 'slot': 'tl'}, …]
        'note': '',
    },
}
CHOICES = {'blur': ('off', 'soft', 'strong'), 'dim': ('light', 'medium', 'dark'), 'background': ('desktop', 'picture')}
# two-tone colours: text in the shade above, fills (active toggles, bars, today, play button) in
# their own colour: (fill on dark surfaces, fill on light surfaces, text on both fills[, fill colour as text on light]).
# Crimson Gold: gold text with hot red fills; a deeper red in light mode.
# Crimson Cobalt: blue text with hot red fills. Citrine Cobalt: blue text with yellow fills (dark text on yellow).
FILLS = {
    'crimsongold': ('#E3241B', '#B0121B', '#FFFFFF'),
    'crimsoncobalt': ('#E3241B', '#B0121B', '#FFFFFF'),
    'citrinecobalt': ('#FFD60A', '#F2C400', '#1A1400', '#8A6A00'),
}

IMAGE_EXT = {'.jpg', '.jpeg', '.png', '.webp'}


def _read():
    try:
        cur = json.loads(CFG.read_text())
    except (OSError, ValueError):
        cur = {}
    out = copy.deepcopy(DEFAULTS)
    if cur.get('style') in ('dotui', 'glass'):
        out['style'] = cur['style']
    if cur.get('accent') in PALETTE:
        out['accent'] = cur['accent']
    lk = cur.get('lock') or {}
    for k, v in lk.items():
        if k in CHOICES and v in CHOICES[k]:
            out['lock'][k] = v
        elif k == 'picture' and isinstance(v, str):
            out['lock'][k] = v
        elif k == 'note' and isinstance(v, str):
            out['lock'][k] = v[:120]
        elif k == 'widgets' and isinstance(v, list):
            out['lock'][k] = [{'id': w['id'], 'slot': w['slot']} for w in v
                              if isinstance(w, dict) and w.get('id') in WIDGETS and w.get('slot') in SLOTS]
    return out


def _colors(acc):
    """bright/deep: text on dark/light surfaces; fill/fillDeep: fills on dark/light; onFill/onFillDeep: text on them."""
    p = PALETTE.get(acc)
    if not p:
        return None
    f = FILLS.get(acc, (p[1], p[2], None))
    return {'bright': p[1], 'deep': p[2], 'on': p[3], 'fill': f[0], 'fillDeep': f[1],
            'onFill': f[2] or p[3], 'onFillDeep': f[2] or '#FFFFFF',
            # the fill colour as text on light surfaces (optional 4th value; pale fills need it)
            'fillText': f[3] if len(f) > 3 else f[1]}


def _write(c):
    """Writes the settings plus the resolved colours, so the extensions need no palette of their own."""
    c = copy.deepcopy(c)
    p = PALETTE.get(c['accent'])
    c['colors'] = _colors(c['accent'])
    CFG.parent.mkdir(parents=True, exist_ok=True)
    tmp = CFG.with_suffix('.tmp')
    tmp.write_text(json.dumps(c, indent=2))
    tmp.replace(CFG)


def _thumb(path, w=320, h=180):
    """Small JPEG of a picture as a data: URL (cached)."""
    try:
        st = os.stat(path)
    except OSError:
        return None
    key = hashlib.sha1(f'{path}|{st.st_mtime}|{w}x{h}'.encode()).hexdigest()[:16]
    f = THUMBS / f'{key}.jpg'
    if not f.exists():
        try:
            from PIL import Image, ImageOps
            im = Image.open(path)
            im = ImageOps.fit(im.convert('RGB'), (w, h), Image.LANCZOS)
            THUMBS.mkdir(parents=True, exist_ok=True)
            im.save(f, 'JPEG', quality=82)
        except Exception:  # noqa: BLE001 — unreadable picture: no thumbnail
            return None
    return 'data:image/jpeg;base64,' + base64.b64encode(f.read_bytes()).decode()


def _gsettings(schema, key):
    try:
        r = subprocess.run(['gsettings', 'get', schema, key], capture_output=True, text=True, timeout=5)
        return r.stdout.strip().strip("'")
    except (OSError, subprocess.SubprocessError):
        return ''


def _desktop_picture():
    dark = _gsettings('org.gnome.desktop.interface', 'color-scheme') == 'prefer-dark'
    uri = _gsettings('org.gnome.desktop.background', 'picture-uri-dark' if dark else 'picture-uri')
    if uri.startswith('file://'):
        from urllib.parse import unquote
        return unquote(uri[7:])
    return uri or None


def _system_pictures(limit=14):
    out = []
    if SYSTEM_BG.is_dir():
        for p in sorted(SYSTEM_BG.rglob('*')):
            if p.suffix.lower() in IMAGE_EXT and p.is_file():
                out.append(str(p))
            if len(out) >= limit:
                break
    return out


def theme_state(**_):
    c = _read()
    desk = _desktop_picture()
    pics = []
    if c['lock']['picture'] and os.path.exists(c['lock']['picture']):
        pics.append(c['lock']['picture'])
    for p in _system_pictures():
        if p not in pics:
            pics.append(p)
    return {
        'settings': c,
        'palette': [{'id': k, 'name': PALETTE[k][0], **_colors(k)} for k in PALETTE],
        'widgets': [{'id': k, 'name': v[0], 'sub': v[1]} for k, v in WIDGETS.items()],
        'desktop': {'path': desk, 'thumb': _thumb(desk) if desk else None},
        'pictures': [{'path': p, 'thumb': _thumb(p)} for p in pics],
        'lockInstalled': (HOME / '.local/share/gnome-shell/extensions/dot-lock@local/metadata.json').exists(),
        'lockEnabled': 'dot-lock@local' in _gsettings('org.gnome.shell', 'enabled-extensions'),
        'dark': _gsettings('org.gnome.desktop.interface', 'color-scheme') == 'prefer-dark',
    }


def theme_set(key, value, **_):
    c = _read()
    if key == 'accent':
        if value != 'default' and value not in PALETTE:
            raise ValueError('unknown colour')
        c['accent'] = value
    elif key == 'style':
        if value not in ('dotui', 'glass'):
            raise ValueError('unknown style')
        c['style'] = value
    elif key in CHOICES:
        if value not in CHOICES[key]:
            raise ValueError(f'bad value for {key}')
        c['lock'][key] = value
    elif key == 'picture':
        if not (isinstance(value, str) and os.path.isfile(value) and Path(value).suffix.lower() in IMAGE_EXT):
            raise ValueError('not a picture')
        c['lock']['picture'] = value
        c['lock']['background'] = 'picture'
    elif key == 'remove_picture':
        # forget the lock screen's own picture: back to the desktop picture
        c['lock']['picture'] = ''
        c['lock']['background'] = 'desktop'
    elif key == 'note':
        c['lock']['note'] = str(value)[:120]
    elif key == 'widgets':
        c['lock']['widgets'] = [{'id': w['id'], 'slot': w['slot']} for w in value
                                if w.get('id') in WIDGETS and w.get('slot') in SLOTS][:8]
    else:
        raise ValueError(f'unknown setting {key}')
    _write(c)
    return theme_state()


def theme_choose_picture(**_):
    if not CHOOSER:
        raise RuntimeError('No file chooser available')
    path = CHOOSER('file')
    if not path:
        return theme_state()
    return theme_set('picture', path)


def theme_reset(**_):
    _write(copy.deepcopy(DEFAULTS))
    return theme_state()


def theme_enable_lock(**_):
    """Adds dot-lock@local to GNOME's enabled extensions (it loads after the next log-in)."""
    cur = _gsettings('org.gnome.shell', 'enabled-extensions')
    try:
        lst = json.loads(cur.replace("'", '"')) if cur.startswith('[') else []
    except ValueError:
        lst = []
    if 'dot-lock@local' not in lst:
        lst.append('dot-lock@local')
        subprocess.run(['gsettings', 'set', 'org.gnome.shell', 'enabled-extensions', json.dumps(lst).replace('"', "'")],
                       check=True, timeout=5)
    return theme_state()


API = {
    'theme.state': theme_state, 'theme.set': theme_set, 'theme.choose_picture': theme_choose_picture,
    'theme.reset': theme_reset, 'theme.enable_lock': theme_enable_lock,
}

"""DOT-UI · Widgets backend.

The desktop widgets are the GNOME Shell extension nothing-widgets@local. Its settings live in
~/.config/nothing-widgets/config.json, which the extension re-reads whenever the file is saved,
so this page only edits that file (keeping every key it does not know about).

Dragging a widget card out of the window is handed to the extension over D-Bus
(org.dotui.Widgets): the shell then moves a live copy of the widget with the pointer and
places it where it is dropped.
"""
import json
import os
from pathlib import Path

from gi.repository import Gio, GLib

CONFIG_DIR = Path(os.environ.get('XDG_CONFIG_HOME', Path.home() / '.config')) / 'nothing-widgets'
CONFIG = CONFIG_DIR / 'config.json'
UUID = 'nothing-widgets@local'
PREVIEWS = Path(__file__).resolve().parent.parent / 'ui' / 'widgets'

SMALL, WIDE, GAP = 160, 340, 20
TALL = 2 * SMALL + GAP

# id, name, what it shows, can it be turned (horizontal/vertical)
WIDGETS = [
    ('clock-large', 'Large Clock', 'Time in big dot-matrix digits', True),
    ('clock-digital', 'Digital Clock', 'Compact time and day', False),
    ('clock-analog', 'Analog Clock', 'Hands with the Nothing red second dot', False),
    ('date', 'Date', 'Day, date and month', False),
    ('battery', 'Battery', 'Charge, time left, health and 24 h history', False),
    ('weather', 'Weather', 'Now and the next hours, from open-meteo.com', True),
    ('media', 'Media Player', 'What is playing, with artwork and controls', True),
    ('photo', 'Photo Frame', 'A photo or a folder of photos, rotating', True),
    ('performance', 'Performance', 'CPU, GPU, memory and temperatures', True),
    ('glyph', 'Glyph Matrix', 'Animated dot-matrix glyphs', False),
    ('wellbeing', 'Screen Time', 'Today\'s screen time and top apps', True),
    ('todo', 'To-do', 'Your list, shared with Lumi: tap to tick, + to add', True),
]

DEFAULTS = {
    'theme': 'auto', 'city': '', 'temperatureUnit': 'celsius', 'photo': '', 'photoInterval': 60,
    'syncThemes': True, 'notificationsTopRight': True, 'weatherForecast': True, 'weatherAutoLocation': False,
    'youtubeThumbnails': True, 'glyphSize': 'small', 'glyphPaused': False,
}

# what the page may change, and how to check it
SETTABLE = {
    'theme': lambda v: v in ('auto', 'dark', 'light'),
    'city': lambda v: isinstance(v, str) and len(v) <= 80,
    'temperatureUnit': lambda v: v in ('celsius', 'fahrenheit'),
    'photo': lambda v: isinstance(v, str) and (v == '' or os.path.exists(os.path.expanduser(v))),
    'photoInterval': lambda v: isinstance(v, int) and 5 <= v <= 86400,
    'syncThemes': lambda v: isinstance(v, bool),
    'notificationsTopRight': lambda v: isinstance(v, bool),
    'weatherForecast': lambda v: isinstance(v, bool),
    'weatherAutoLocation': lambda v: isinstance(v, bool),
    'youtubeThumbnails': lambda v: isinstance(v, bool),
    'glyphSize': lambda v: v in ('small', 'large'),
    'glyphPaused': lambda v: isinstance(v, bool),
}

# set by dot_ui.py: runs a native file chooser on the GTK thread, returns a path or None
CHOOSER = None


def _read():
    try:
        return json.loads(CONFIG.read_text())
    except FileNotFoundError:
        return {}
    except ValueError as e:
        raise RuntimeError(f'config.json has a typo, fix it or reset it: {e}') from e


def _write(cfg):
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    text = json.dumps(cfg, indent=2)
    # written in place (not renamed over) so the extension's file monitor sees one clean change
    with open(CONFIG, 'w') as f:
        f.write(text)


def _bus():
    return Gio.bus_get_sync(Gio.BusType.SESSION, None)


def _extension_state():
    """True when the desktop widgets are running (they own org.dotui.Widgets)."""
    try:
        r = _bus().call_sync('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'NameHasOwner',
                             GLib.Variant('(s)', ('org.dotui.Widgets',)), None, Gio.DBusCallFlags.NONE, 2000, None)
        return r.unpack()[0]
    except GLib.Error:
        return None


def _size(cfg, wid, vertical):
    known = (cfg.get('sizes') or {}).get(wid)
    if known:
        return known
    if wid == 'battery':
        return [SMALL, SMALL] if (cfg.get('layouts') or {}).get('battery') == 'compact' else [WIDE, 246]
    if wid in ('clock-large', 'weather', 'media', 'photo', 'performance', 'wellbeing', 'todo'):
        return [SMALL, TALL] if vertical else [WIDE, SMALL]
    return [SMALL, SMALL]


def state(**_):
    cfg = _read()
    on = cfg.get('widgets') or {}
    layouts = cfg.get('layouts') or {}
    widgets = []
    for wid, name, text, orientable in WIDGETS:
        layout = layouts.get(wid) or (cfg.get('performanceLayout') if wid == 'performance' else None)
        if wid == 'battery':
            layout = layouts.get('battery') or 'detailed'
        elif orientable:
            layout = layout or 'horizontal'
        vertical = layout == 'vertical'
        preview = PREVIEWS / f'{wid}{"-v" if vertical else ""}{"-c" if layout == "compact" else ""}.png'
        if not preview.exists():
            preview = PREVIEWS / f'{wid}.png'
        widgets.append({
            'id': wid, 'name': name, 'text': text, 'on': on.get(wid, True),
            'orientable': orientable, 'layout': layout, 'size': _size(cfg, wid, vertical),
            'stacked': any(wid in (s.get('ids') or []) for s in cfg.get('stacks') or []),
            'preview': preview.as_uri() if preview.exists() else None,
        })
    settings = {k: cfg.get(k, v) for k, v in DEFAULTS.items()}
    return {'widgets': widgets, 'settings': settings, 'extension': _extension_state(), 'config': str(CONFIG)}


def set_option(key, value, **_):
    if key not in SETTABLE or not SETTABLE[key](value):
        raise ValueError(f'{key}: not a valid value')
    cfg = _read()
    if key == 'photo' and value:
        value = os.path.expanduser(value)
    cfg[key] = value
    _write(cfg)
    return state()


def toggle(id, on, **_):  # noqa: A002 - the page sends "id"
    if id not in {w[0] for w in WIDGETS}:
        raise ValueError('unknown widget')
    cfg = _read()
    cfg.setdefault('widgets', {})[id] = bool(on)
    if on:
        (cfg.get('positions') or {}).pop(id, None)   # the extension finds it a free spot
    _write(cfg)
    return state()


def set_layout(id, layout, **_):  # noqa: A002
    allowed = ('detailed', 'compact') if id == 'battery' else ('horizontal', 'vertical')
    if layout not in allowed:
        raise ValueError('not a layout for this widget')
    cfg = _read()
    cfg.setdefault('layouts', {})[id] = layout
    if id == 'performance':
        cfg['performanceLayout'] = layout
    _write(cfg)
    return state()


def reset_layout(**_):
    cfg = _read()
    cfg['positions'] = {}
    cfg['stacks'] = []
    _write(cfg)
    return state()


def _shell_call(method, args, sig):
    try:
        r = _bus().call_sync('org.dotui.Widgets', '/org/dotui/Widgets', 'org.dotui.Widgets', method,
                                       GLib.Variant(sig, args), None, Gio.DBusCallFlags.NONE, 3000, None)
        return r.unpack()[0]
    except GLib.Error as e:
        raise RuntimeError('The desktop widgets are not running yet. Log out and back in once to load the update.') from e


def drag_begin(id, **_):  # noqa: A002
    return _shell_call('DragBegin', (id,), '(s)')


def drag_end(cancel=False, **_):
    return _shell_call('DragEnd', (bool(cancel),), '(b)')


def choose_photo(kind='folder', **_):
    if not CHOOSER:
        raise RuntimeError('No file chooser available')
    path = CHOOSER(kind)
    if not path:
        return state()
    return set_option('photo', path)


def open_config(**_):
    Gio.AppInfo.launch_default_for_uri(CONFIG.as_uri(), None)
    return True


API = {
    'widgets.state': state,
    'widgets.set': set_option,
    'widgets.toggle': toggle,
    'widgets.layout': set_layout,
    'widgets.reset_layout': reset_layout,
    'widgets.drag_begin': drag_begin,
    'widgets.drag_end': drag_end,
    'widgets.choose_photo': choose_photo,
    'widgets.open_config': open_config,
}

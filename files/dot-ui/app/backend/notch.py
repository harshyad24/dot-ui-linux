"""DOT-UI · the notch (dot-ui@local/notch): its settings, and the optional Claude Code hook.

Settings live in ~/.config/dot-ui/notch.json; the shell extension watches the file, so every change
applies straight away. The Claude Code hook is only written into ~/.claude/settings.json when the
user switches it on here (a backup of that file is kept first).
"""
import copy
import json
import os
import shutil
import subprocess
import time
from pathlib import Path

HOME = Path.home()
CFG = Path(os.environ.get('XDG_CONFIG_HOME', HOME / '.config')) / 'dot-ui' / 'notch.json'
DATA = Path(os.environ.get('XDG_DATA_HOME', HOME / '.local/share')) / 'dot-ui'
HOOK = HOME / 'dot-ui' / 'notch' / 'claude_hook.py'
CLAUDE = HOME / '.claude' / 'settings.json'
BACKUPS = HOME / 'dot-ui' / 'backups'

DEFAULTS = {
    'appearance': 'black', 'open': 'hover', 'hoverDelay': 180, 'clock': True,
    'nook': {'music': True, 'mirror': True, 'calendar': True, 'notes': True, 'timer': True, 'todo': True, 'system': False},
    'tabs': {'tray': True, 'music': True, 'calendar': True, 'focus': True, 'prompter': True, 'clipboard': True, 'terminal': True, 'lumi': True},
    'live': {'music': True, 'hud': True, 'battery': True, 'bluetooth': True, 'downloads': True, 'share': True,
             'timer': True, 'calendar': True, 'focus': True, 'claude': True, 'camera': True},
    'lowBattery': 20, 'lyrics': True, 'clipboard': True, 'clipboardSize': 30,
    'focusMin': 25, 'breakMin': 5, 'prompterSpeed': 120, 'shortcut': '<Control><Alt>n',
}
CHOICES = {
    'appearance': ('black', 'glass'), 'open': ('hover', 'click'), 'hoverDelay': (100, 180, 300, 500),
    'lowBattery': (10, 15, 20, 30), 'clipboardSize': (20, 30, 50), 'focusMin': (15, 25, 45, 50, 90),
    'breakMin': (5, 10, 15, 20), 'prompterSpeed': (90, 120, 150, 180),
    'shortcut': ('<Control><Alt>n', '<Super>n', '<Control><Super>space', ''),
}
BOOLS = ('clock', 'lyrics', 'clipboard')
GROUPS = ('nook', 'tabs', 'live')


def _read():
    try:
        cur = json.loads(CFG.read_text())
    except (OSError, ValueError):
        cur = {}
    out = copy.deepcopy(DEFAULTS)
    for k, v in cur.items():
        if k in GROUPS and isinstance(v, dict):
            out[k].update({kk: bool(vv) for kk, vv in v.items() if kk in out[k]})
        elif k in out:
            out[k] = v
    return out


def _write(c):
    CFG.parent.mkdir(parents=True, exist_ok=True)
    tmp = CFG.with_suffix('.tmp')
    tmp.write_text(json.dumps(c, indent=2))
    tmp.replace(CFG)


def _claude_on():
    try:
        s = json.loads(CLAUDE.read_text())
    except (OSError, ValueError):
        return False
    return any(str(HOOK) in h.get('command', '')
               for groups in (s.get('hooks') or {}).values() for g in groups for h in g.get('hooks', []))


def notch_state(**_):
    tray = []
    try:
        tray = json.loads((DATA / 'tray.json').read_text()).get('files', [])
    except (OSError, ValueError):
        pass
    archived = 0
    try:
        archived = len(json.loads((DATA / 'todo-archive.json').read_text()).get('items', []))
    except (OSError, ValueError):
        pass
    cams = sorted(str(p) for p in Path('/dev').glob('video*'))
    return {'settings': _read(), 'claude': _claude_on(), 'claude_installed': CLAUDE.parent.exists(),
            'tray': len(tray), 'archived': archived, 'cameras': cams}


def notch_set(key, value, group=None, **_):
    c = _read()
    if group:
        if group not in GROUPS or key not in c[group]:
            raise ValueError(f'unknown setting {group}.{key}')
        c[group][key] = bool(value)
    elif key in BOOLS:
        c[key] = bool(value)
    elif key in CHOICES:
        if value not in CHOICES[key]:
            raise ValueError(f'bad value for {key}')
        c[key] = value
    else:
        raise ValueError(f'unknown setting {key}')
    _write(c)
    return notch_state()


def notch_reset(**_):
    _write(copy.deepcopy(DEFAULTS))
    return notch_state()


def _hook_entry(event, timeout):
    return {'hooks': [{'type': 'command', 'command': f'python3 {HOOK}', 'timeout': timeout}]}


def notch_claude(on, **_):
    """Add (or remove) dot-ui's hooks in ~/.claude/settings.json. Other settings are left as they are."""
    try:
        s = json.loads(CLAUDE.read_text())
    except FileNotFoundError:
        s = {}
    except ValueError as e:
        raise ValueError(f'~/.claude/settings.json is not valid JSON ({e}); not touching it') from e
    if CLAUDE.exists():
        BACKUPS.mkdir(parents=True, exist_ok=True)
        shutil.copy2(CLAUDE, BACKUPS / f'claude-settings-{time.strftime("%Y%m%d-%H%M%S")}.json')
    hooks = s.setdefault('hooks', {})
    # drop ours first (so switching on twice never adds two)
    for ev in list(hooks):
        groups = [g for g in hooks[ev] if not any(str(HOOK) in h.get('command', '') for h in g.get('hooks', []))]
        if len(groups) == len(hooks[ev]):
            continue
        if groups:
            hooks[ev] = groups
        else:
            del hooks[ev]
    if on:
        hooks.setdefault('PermissionRequest', []).append(_hook_entry('PermissionRequest', 130))
        hooks.setdefault('Notification', []).append(_hook_entry('Notification', 10))
        hooks.setdefault('Stop', []).append(_hook_entry('Stop', 10))
    if not hooks:
        s.pop('hooks', None)
    CLAUDE.parent.mkdir(parents=True, exist_ok=True)
    CLAUDE.write_text(json.dumps(s, indent=2) + '\n')
    return notch_state()


def _gdbus(method, *args):
    subprocess.run(['gdbus', 'call', '--session', '--dest', 'org.dotui.Notch', '--object-path', '/org/dotui/Notch',
                    '--method', f'org.dotui.Notch.{method}', *args], capture_output=True, timeout=5)


def notch_open(tab='nook', **_):
    _gdbus('Open', tab)
    return True


API = {
    'notch.state': notch_state, 'notch.set': notch_set, 'notch.reset': notch_reset,
    'notch.claude': notch_claude, 'notch.open': notch_open,
}

"""DOT-UI · Devices: what is plugged in, and the mouse in detail (buttons, scan, remapping).

Nothing is assumed about a model: the button list is what the mouse reports, plus every input found
by pressing buttons during a scan. A mouse often has several connections ("interfaces"): the pointer
one, and keyboard-type ones that some buttons use. The scan listens to all of them.

Everything comes from the kernel (/proc/bus/input/devices). Remapping is done by
~/dot-ui/devices/mouse_remap.py as the user service dot-ui-mouse.service. Reading the mouse needs a
one-time udev rule (TAG uaccess for that mouse's own input nodes only), installed with pkexec.
"""
import json
import os
import re
import select
import struct
import subprocess
import time
from pathlib import Path

HOME = Path.home()
CONF = Path(os.environ.get('XDG_CONFIG_HOME', HOME / '.config')) / 'dot-ui/mouse.json'
REMAP = HOME / 'dot-ui/devices/mouse_remap.py'
UNIT_DIR = Path(os.environ.get('XDG_CONFIG_HOME', HOME / '.config')) / 'systemd/user'
UNIT = 'dot-ui-mouse.service'
RULE = '/etc/udev/rules.d/70-dot-ui-mouse.rules'
EVENT = struct.Struct('llHHi')
EV_KEY, EV_REL = 1, 2

FRIENDLY = {'BTN_LEFT': 'Left click', 'BTN_RIGHT': 'Right click', 'BTN_MIDDLE': 'Wheel click', 'BTN_SIDE': 'Side button (back)',
            'BTN_EXTRA': 'Side button (forward)', 'TILT_LEFT': 'Wheel tilt left', 'TILT_RIGHT': 'Wheel tilt right'}
ACTIONS = [
    ('default', 'Normal (as the mouse does)'), ('show_apps', 'Show Apps (main menu)'), ('overview', 'Activities overview'),
    ('ghost', 'Lumi: wake / sleep (F5)'), ('quick_settings', 'Quick Settings'), ('screenshot', 'Screenshot'),
    ('copy', 'Copy'), ('paste', 'Paste'), ('undo', 'Undo'), ('switch_window', 'Switch window'), ('close_window', 'Close window'),
    ('play_pause', 'Play / pause'), ('next_track', 'Next track'), ('prev_track', 'Previous track'),
    ('volume_up', 'Volume up'), ('volume_down', 'Volume down'), ('mute', 'Mute'), ('back', 'Back'), ('forward', 'Forward'),
    ('middle_click', 'Middle click'), ('enter', 'Enter'), ('escape', 'Escape'), ('page_up', 'Page up'), ('page_down', 'Page down'),
    ('nothing', 'Do nothing'),
]


def _code_names():
    names = {}
    try:
        for m in re.finditer(r'^#define\s+((?:KEY|BTN)_\w+)\s+(0x[0-9a-fA-F]+|\d+)', Path('/usr/include/linux/input-event-codes.h').read_text(), re.M):
            names.setdefault(int(m.group(2), 0), m.group(1))
    except OSError:
        pass
    for c, n in {272: 'BTN_LEFT', 273: 'BTN_RIGHT', 274: 'BTN_MIDDLE', 275: 'BTN_SIDE', 276: 'BTN_EXTRA', 277: 'BTN_FORWARD', 278: 'BTN_BACK', 279: 'BTN_TASK'}.items():
        names[c] = n
    return names


CODES = _code_names()


def code_name(c):
    return CODES.get(c, f'KEY_{c}')


def friendly(n):
    return FRIENDLY.get(n) or n.replace('KEY_', '').replace('BTN_', '').replace('_', ' ').title()


def _blocks():
    block, out = {}, []
    for line in Path('/proc/bus/input/devices').read_text().splitlines() + ['']:
        if not line.strip():
            if block:
                out.append(block)
            block = {}
            continue
        tag, _, rest = line.partition(': ')
        if tag == 'I':
            f = dict(p.split('=') for p in rest.split())
            block.update(bus=f['Bus'], vendor=f['Vendor'].lower(), product=f['Product'].lower())
        elif tag == 'N':
            block['name'] = rest.split('=', 1)[1].strip('"')
        elif tag == 'S':
            block['sysfs'] = rest.split('=', 1)[1]
        elif tag == 'H':
            block['handlers'] = rest.split('=', 1)[1].split()
        elif tag == 'B':
            k, _, v = rest.partition('=')
            block['bits_' + k] = v.split()
    return out


def _bits(words):
    """Kernel bitmap words (most significant first) -> set of bit numbers."""
    out = set()
    for i, w in enumerate(reversed(words or [])):
        n = int(w, 16)
        for b in range(64):
            if n >> b & 1:
                out.add(i * 64 + b)
    return out


def _kind(b):
    keys = _bits(b.get('bits_KEY'))
    if any(h.startswith('mouse') for h in b.get('handlers', [])) and 272 in keys:
        return 'touchpad' if 'touchpad' in b.get('name', '').lower() else 'mouse'
    if any(h.startswith('js') for h in b.get('handlers', [])):
        return 'gamepad'
    if 'kbd' in b.get('handlers', []) and 30 in keys and 44 in keys:
        return 'keyboard'
    return 'pointer' if b.get('bits_REL') else None


def _node(b):
    return next((f'/dev/input/{h}' for h in b.get('handlers', []) if h.startswith('event')), None)


def _interfaces(devid):
    """Every input node of this device that can send keys or movement: (node, name, is_mouse)."""
    vend, prod = devid.split(':')
    out = []
    for b in _blocks():
        if b['vendor'] == vend and b['product'] == prod and (b.get('bits_KEY') or b.get('bits_REL')) and _node(b):
            out.append((_node(b), b.get('name', ''), _kind(b) == 'mouse'))
    return out


def _conf():
    try:
        return json.loads(CONF.read_text())
    except (OSError, ValueError):
        return {}


def _save(cfg):
    CONF.parent.mkdir(parents=True, exist_ok=True)
    CONF.write_text(json.dumps(cfg, indent=2))


def _service_state():
    r = subprocess.run(['systemctl', '--user', 'is-active', UNIT], capture_output=True, text=True)
    return r.stdout.strip() or 'inactive'


def overview(**_):
    devs, seen = [], set()
    blocks = _blocks()
    pads = {f"{b['vendor']}:{b['product']}": b.get('name') for b in blocks if _kind(b) == 'touchpad'}
    blocks.sort(key=lambda b: (_kind(b) != 'mouse', _kind(b) != 'touchpad'))
    for b in blocks:
        kind = _kind(b)
        if not kind or b.get('name', '').startswith('DOT-UI'):      # skip our own virtual mouse
            continue
        devid = f"{b['vendor']}:{b['product']}"
        if devid in pads:
            kind = 'touchpad'
            b = dict(b, name=pads[devid])
        bus = {'0003': 'USB', '0005': 'Bluetooth', '0011': 'Built-in', '0018': 'Built-in'}.get(b['bus'], 'Other')
        if bus == 'Other' and 'i8042' in b.get('sysfs', ''):
            bus = 'Built-in'
        if devid in seen:            # another interface of a device already listed
            continue
        seen.add(devid)
        name = re.sub(r'^(\w+) \1 ', r'\1 ', b.get('name', 'Unknown'))      # "Razer Razer Basilisk V3" -> "Razer Basilisk V3"
        devs.append({'id': devid, 'kind': kind, 'name': name, 'bus': bus, 'external': bus in ('USB', 'Bluetooth'),
                     'interfaces': len(_interfaces(devid))})
    order = {'mouse': 0, 'keyboard': 1, 'gamepad': 2, 'touchpad': 3, 'pointer': 4}
    devs.sort(key=lambda d: (not d['external'], order.get(d['kind'], 9), d['name']))
    return {'devices': devs}


def mouse(id, **_):  # noqa: A002 - the page sends "id"
    vend, prod = id.split(':')
    blocks = [b for b in _blocks() if b['vendor'] == vend and b['product'] == prod]
    mb = next((b for b in blocks if _kind(b) == 'mouse'), None)
    if not mb:
        return {'present': False}
    keys, rels = _bits(mb.get('bits_KEY')), _bits(mb.get('bits_REL'))
    reported = [code_name(c) for c in sorted(keys) if 272 <= c <= 279]
    if 6 in rels:
        reported += ['TILT_LEFT', 'TILT_RIGHT']
    cfg = _conf() if _conf().get('device') == id else {}
    found = [f for f in cfg.get('found', []) if f['code'] not in reported]
    buttons = [{'code': n, 'label': friendly(n), 'source': 'reported'} for n in reported] + \
              [{'code': f['code'], 'label': f.get('label') or friendly(f['code']), 'source': 'scan', 'via': f.get('via')} for f in found]
    ifaces = _interfaces(id)
    readable = [n for n, _nm, _m in ifaces if os.access(n, os.R_OK)]
    return {
        'present': True, 'id': id, 'name': re.sub(r'^(\w+) \1 ', r'\1 ', mb['name']),
        'buttons': buttons, 'reported': len(reported), 'found': len(found), 'scanned': cfg.get('scanned', []),
        'interfaces': [{'node': n, 'name': nm, 'pointer': m, 'readable': n in readable} for n, nm, m in ifaces],
        'wheel': 8 in rels, 'hi_res_wheel': 11 in rels, 'tilt': 6 in rels,
        'readable': bool(readable) and len(readable) == len(ifaces), 'partly_readable': bool(readable),
        'uinput': os.access('/dev/uinput', os.W_OK),
        'map': cfg.get('map', {}), 'actions': ACTIONS, 'service': _service_state(), 'rule_installed': os.path.exists(RULE),
    }


def setup_permission(id, **_):  # noqa: A002
    """One-time: let the signed-in user read this mouse's own input nodes (and nothing else). Asks for the password."""
    vend, prod = id.split(':')
    head = '# DOT-UI Devices: lets the signed-in user read this mouse (all of its own input nodes) for button scanning and remapping.'
    line = (f'ACTION=="add|change", SUBSYSTEM=="input", KERNEL=="event*", '
            f'ATTRS{{idVendor}}=="{vend}", ATTRS{{idProduct}}=="{prod}", TAG+="uaccess"')
    old = Path(RULE).read_text().splitlines() if os.path.exists(RULE) else []
    keep = [x for x in old if x.strip() and not x.startswith('#') and f'ATTRS{{idVendor}}=="{vend}", ATTRS{{idProduct}}=="{prod}"' not in x]
    content = '\n'.join([head] + keep + [line]) + '\n'
    script = ('set -e; cat > ' + RULE + ' <<\'EOF\'\n' + content + 'EOF\n'
              'udevadm control --reload; udevadm trigger --subsystem-match=input --action=change')
    r = subprocess.run(['pkexec', 'sh', '-c', script], capture_output=True, text=True, timeout=120)
    if r.returncode != 0:
        raise RuntimeError('Permission was not given' if r.returncode in (126, 127) else (r.stderr.strip() or 'pkexec failed'))
    time.sleep(1.0)
    if _service_state() == 'active':
        subprocess.run(['systemctl', '--user', 'restart', UNIT], capture_output=True)
    return mouse(id=id)


def learn(id, seconds=8, **_):  # noqa: A002
    """Wait for one press on ANY of the mouse's interfaces and say what arrived. New inputs are added to the list."""
    info = mouse(id=id)
    nodes = [i for i in info['interfaces'] if i['readable']]
    if not nodes:
        raise RuntimeError('DOT-UI needs permission to read the mouse first')
    was = _service_state() == 'active'
    if was:                      # the remapper holds the mouse; let go while scanning
        subprocess.run(['systemctl', '--user', 'stop', UNIT], capture_output=True)
    fds = {}
    try:
        for i in nodes:
            try:
                fds[os.open(i['node'], os.O_RDONLY | os.O_NONBLOCK)] = i
            except OSError:
                pass
        end = time.time() + float(seconds)
        hit = None
        while time.time() < end and not hit:
            r, _, _ = select.select(list(fds), [], [], 0.2)
            for fd in r:
                try:
                    data = os.read(fd, EVENT.size * 64)
                except OSError:
                    continue
                for k in range(0, len(data), EVENT.size):
                    _s, _u, typ, code, value = EVENT.unpack_from(data, k)
                    if typ == EV_KEY and value == 1:
                        hit = (code_name(code), fds[fd])
                        break
                    if typ == EV_REL and code == 6:
                        hit = ('TILT_LEFT' if value < 0 else 'TILT_RIGHT', fds[fd])
                        break
                if hit:
                    break
        if not hit:
            return {'code': None, 'listened': len(fds)}
        name, iface = hit
        cfg = _conf()
        if cfg.get('device') != id:
            cfg = {'device': id, 'map': {}}
        known = {b['code'] for b in info['buttons']}
        new = name not in known
        if new:
            cfg.setdefault('found', []).append({'code': name, 'label': friendly(name), 'via': iface['name']})
        cfg['scanned'] = sorted(set(cfg.get('scanned', [])) | {name})
        _save(cfg)
        return {'code': name, 'label': friendly(name), 'new': new, 'via': iface['name'], 'listened': len(fds)}
    finally:
        for fd in fds:
            os.close(fd)
        if was:
            subprocess.run(['systemctl', '--user', 'start', UNIT], capture_output=True)


def rename(id, code, label, **_):  # noqa: A002
    cfg = _conf()
    for f in cfg.get('found', []):
        if f['code'] == code:
            f['label'] = label.strip()[:40] or friendly(code)
    _save(cfg)
    return mouse(id=id)


def forget(id, code, **_):  # noqa: A002
    cfg = _conf()
    cfg['found'] = [f for f in cfg.get('found', []) if f['code'] != code]
    cfg.get('map', {}).pop(code, None)
    _save(cfg)
    _apply(bool(cfg.get('map')))
    return mouse(id=id)


def set_button(id, code, action, **_):  # noqa: A002
    cfg = _conf()
    if cfg.get('device') != id:
        cfg = {'device': id, 'map': {}}
    cfg.setdefault('map', {})
    if action in (None, '', 'default'):
        cfg['map'].pop(code, None)
    else:
        cfg['map'][code] = action
    _save(cfg)
    _apply(bool(cfg['map']))
    return mouse(id=id)


def reset(id, **_):  # noqa: A002
    cfg = _conf()
    cfg = {'device': id, 'map': {}, 'found': cfg.get('found', []) if cfg.get('device') == id else []}
    _save(cfg)
    _apply(False)
    return mouse(id=id)


def _apply(on):
    UNIT_DIR.mkdir(parents=True, exist_ok=True)
    unit = UNIT_DIR / UNIT
    text = ('[Unit]\nDescription=DOT-UI mouse button remapping\nAfter=graphical-session.target\n\n'
            f'[Service]\nExecStart=/usr/bin/python3 {REMAP}\nRestart=on-failure\nRestartSec=3\n\n'
            '[Install]\nWantedBy=graphical-session.target\n')
    if not unit.exists() or unit.read_text() != text:
        unit.write_text(text)
        subprocess.run(['systemctl', '--user', 'daemon-reload'], capture_output=True)
    if on:
        subprocess.run(['systemctl', '--user', 'enable', UNIT], capture_output=True)
        subprocess.run(['systemctl', '--user', 'restart', UNIT], capture_output=True)
    else:
        subprocess.run(['systemctl', '--user', 'disable', '--now', UNIT], capture_output=True)


API = {
    'devices.overview': overview,
    'devices.mouse': mouse,
    'devices.setup_permission': setup_permission,
    'devices.learn': learn,
    'devices.rename': rename,
    'devices.forget': forget,
    'devices.set_button': set_button,
    'devices.reset': reset,
}

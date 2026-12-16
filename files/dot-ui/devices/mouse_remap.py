#!/usr/bin/env python3
"""DOT-UI mouse button remapper (Wayland-friendly, no extra packages).

Reads one mouse straight from the kernel (/dev/input/eventN), takes it over (EVIOCGRAB) and
replays everything through a virtual mouse (uinput), except the buttons you remapped: those
become the key presses of the chosen action instead. Settings: ~/.config/dot-ui/mouse.json
  {"device": "1532:0099", "map": {"BTN_SIDE": "show_apps", "TILT_LEFT": "ghost", ...}}
Run as a user service (dot-ui-mouse.service). Stopping it gives the mouse back unchanged.
"""
import fcntl, json, os, re, select, signal, struct, sys, time
from pathlib import Path

CONF = Path(os.environ.get('XDG_CONFIG_HOME', Path.home() / '.config')) / 'dot-ui/mouse.json'
EV_SYN, EV_KEY, EV_REL, EV_MSC = 0, 1, 2, 4
REL_X, REL_Y, REL_HWHEEL, REL_WHEEL, REL_WHEEL_HI, REL_HWHEEL_HI = 0, 1, 6, 8, 11, 12
BUTTONS = {'BTN_LEFT': 272, 'BTN_RIGHT': 273, 'BTN_MIDDLE': 274, 'BTN_SIDE': 275, 'BTN_EXTRA': 276,
           'BTN_FORWARD': 277, 'BTN_BACK': 278, 'BTN_TASK': 279}
K = {'META': 125, 'CTRL': 29, 'ALT': 56, 'SHIFT': 42, 'A': 30, 'C': 46, 'V': 47, 'Z': 44, 'S': 31, 'F4': 62, 'F5': 63,
     'TAB': 15, 'PRINT': 99, 'PLAYPAUSE': 164, 'NEXT': 163, 'PREV': 165, 'VOLUP': 115, 'VOLDOWN': 114, 'MUTE': 113,
     'ENTER': 28, 'ESC': 1, 'PAGEUP': 104, 'PAGEDOWN': 109, 'D': 32}
# action -> key chord (pressed in order, released in reverse) or a mouse button
ACTIONS = {
    'show_apps': ['META', 'A'], 'overview': ['META'], 'ghost': ['F5'], 'quick_settings': ['META', 'S'],
    'screenshot': ['PRINT'], 'copy': ['CTRL', 'C'], 'paste': ['CTRL', 'V'], 'undo': ['CTRL', 'Z'],
    'switch_window': ['ALT', 'TAB'], 'close_window': ['ALT', 'F4'], 'play_pause': ['PLAYPAUSE'],
    'next_track': ['NEXT'], 'prev_track': ['PREV'], 'volume_up': ['VOLUP'], 'volume_down': ['VOLDOWN'],
    'mute': ['MUTE'], 'enter': ['ENTER'], 'escape': ['ESC'], 'page_up': ['PAGEUP'], 'page_down': ['PAGEDOWN'],
    'back': 'BTN_SIDE', 'forward': 'BTN_EXTRA', 'middle_click': 'BTN_MIDDLE', 'nothing': [],
}
def _names():
    n = {}
    try:
        for m in re.finditer(r'^#define\s+((?:KEY|BTN)_\w+)\s+(0x[0-9a-fA-F]+|\d+)', Path('/usr/include/linux/input-event-codes.h').read_text(), re.M):
            n.setdefault(int(m.group(2), 0), m.group(1))
    except OSError:
        pass
    n.update({v: k for k, v in BUTTONS.items()})
    return n


CODE_NAMES = _names()
EVIOCGRAB = 0x40044590
UI_SET_EVBIT, UI_SET_KEYBIT, UI_SET_RELBIT, UI_DEV_CREATE, UI_DEV_DESTROY = 0x40045564, 0x40045565, 0x40045566, 0x5501, 0x5502
EVENT = struct.Struct('llHHi')


def find_nodes(devid):
    """Every /dev/input/eventN of vendor:product that sends keys or movement (mouse first)."""
    vend, prod = devid.lower().split(':')
    block, out = {}, []
    for line in Path('/proc/bus/input/devices').read_text().splitlines() + ['']:
        if not line.strip():
            if block.get('vendor') == vend and block.get('product') == prod and block.get('keys_or_rel'):
                ev = [h for h in block.get('handlers', '').split() if h.startswith('event')]
                if ev:
                    out.append((0 if 'mouse' in block.get('handlers', '') else 1, f'/dev/input/{ev[0]}'))
            block = {}
        elif line.startswith('B: KEY=') or line.startswith('B: REL='):
            block['keys_or_rel'] = True
        elif line.startswith('I:'):
            f = dict(p.split('=') for p in line[3:].split())
            block['vendor'], block['product'] = f['Vendor'].lower(), f['Product'].lower()
        elif line.startswith('H:'):
            block['handlers'] = line.split('=', 1)[1]
    return [n for _, n in sorted(out)]


def find_node(devid):
    nodes = find_nodes(devid)
    return nodes[0] if nodes else None


class Virtual:
    def __init__(self, name):
        self.fd = os.open('/dev/uinput', os.O_WRONLY | os.O_NONBLOCK)
        for ev in (EV_KEY, EV_REL):
            fcntl.ioctl(self.fd, UI_SET_EVBIT, ev)
        for code in sorted(set(range(1, 256)) | set(BUTTONS.values()) | set(K.values())):
            fcntl.ioctl(self.fd, UI_SET_KEYBIT, code)
        for rel in (REL_X, REL_Y, REL_HWHEEL, REL_WHEEL, REL_WHEEL_HI, REL_HWHEEL_HI):
            fcntl.ioctl(self.fd, UI_SET_RELBIT, rel)
        dev = struct.pack('80sHHHHi', name.encode()[:79], 0x03, 0x1d6b, 0x0105, 1, 0) + b'\0' * (4 * 64 * 4)
        os.write(self.fd, dev)
        fcntl.ioctl(self.fd, UI_DEV_CREATE)

    def emit(self, typ, code, value):
        t = time.time()
        os.write(self.fd, EVENT.pack(int(t), int((t % 1) * 1e6), typ, code, value))

    def syn(self):
        self.emit(EV_SYN, 0, 0)

    def chord(self, action, down):
        a = ACTIONS.get(action, [])
        if isinstance(a, str):                              # another mouse button
            self.emit(EV_KEY, BUTTONS[a], 1 if down else 0); self.syn(); return
        keys = [K[k] for k in a]
        for code in (keys if down else reversed(keys)):
            self.emit(EV_KEY, code, 1 if down else 0)
        self.syn()

    def close(self):
        try:
            fcntl.ioctl(self.fd, UI_DEV_DESTROY)
        finally:
            os.close(self.fd)


def load():
    try:
        return json.loads(CONF.read_text())
    except (OSError, ValueError):
        return {}


def serve(cfg):
    devid, mapping = cfg.get('device'), {k: v for k, v in (cfg.get('map') or {}).items() if v and v != 'default'}
    nodes = find_nodes(devid) if devid else []
    if not nodes:
        return 'waiting'
    fds = []
    for n in nodes:
        try:
            fds.append(os.open(n, os.O_RDONLY | os.O_NONBLOCK))
        except PermissionError:
            if not fds and n == nodes[0]:
                raise                                       # not even the pointer part: no permission at all
    out = Virtual('DOT-UI mouse (remapped)')
    try:
        for fd in fds:
            fcntl.ioctl(fd, EVIOCGRAB, 1)
        codes = CODE_NAMES
        held, last_tilt = {}, 0.0
        print(f'remapping {devid} via {len(fds)} of {len(nodes)} interfaces: {mapping}', flush=True)
        while True:
            r, _, _ = select.select(fds, [], [], 1.0)
            for fd in r:
              try:
                data = os.read(fd, EVENT.size * 64)
              except OSError:
                return 'gone'                                 # unplugged
              if not data:
                return 'gone'
              for i in range(0, len(data), EVENT.size):
                _s, _u, typ, code, value = EVENT.unpack_from(data, i)
                if typ == EV_KEY and codes.get(code) in mapping:
                    action = mapping[codes[code]]
                    if value == 1:
                        held[code] = action; out.chord(action, True)
                    elif value == 0 and code in held:
                        out.chord(held.pop(code), False)
                    continue
                if typ == EV_REL and code in (REL_HWHEEL, REL_HWHEEL_HI):
                    side = 'TILT_LEFT' if value < 0 else 'TILT_RIGHT'
                    if side in mapping:
                        if code == REL_HWHEEL and time.time() - last_tilt > 0.35:
                            last_tilt = time.time()
                            out.chord(mapping[side], True); out.chord(mapping[side], False)
                        continue
                if typ == EV_MSC:
                    continue
                out.emit(typ, code, value)               # everything else passes through unchanged
    finally:
        for code, action in held.items():
            out.chord(action, False)
        for fd in fds:
            try:
                fcntl.ioctl(fd, EVIOCGRAB, 0)
            except OSError:
                pass
            os.close(fd)
        out.close()


def main():
    signal.signal(signal.SIGTERM, lambda *a: sys.exit(0))
    while True:
        cfg = load()
        if not cfg.get('map'):
            print('nothing to remap', flush=True)
            return
        try:
            why = serve(cfg)
        except PermissionError:
            print('no permission to read the mouse yet (set it up in DOT-UI › Devices)', flush=True)
            return
        time.sleep(2 if why in ('waiting', 'gone') else 0.2)


if __name__ == '__main__':
    main()

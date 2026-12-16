// Ghost's hands: keyboard (and pointer) input for the skills, e.g. Ctrl+C / Ctrl+V to rewrite selected text.
// Clutter's virtual devices type into any app on Wayland with no extra permissions.
// Points arrive as fractions (0..1) of the primary monitor.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const KEYS = {
    ctrl: 'Control_L', control: 'Control_L', shift: 'Shift_L', alt: 'Alt_L', option: 'Alt_L',
    super: 'Super_L', win: 'Super_L', windows: 'Super_L', meta: 'Super_L', cmd: 'Super_L', command: 'Super_L',
    enter: 'Return', return: 'Return', esc: 'Escape', escape: 'Escape', tab: 'Tab', space: 'space',
    backspace: 'BackSpace', delete: 'Delete', del: 'Delete', insert: 'Insert',
    up: 'Up', down: 'Down', left: 'Left', right: 'Right', arrowup: 'Up', arrowdown: 'Down',
    arrowleft: 'Left', arrowright: 'Right', home: 'Home', end: 'End',
    pageup: 'Page_Up', pagedown: 'Page_Down', pgup: 'Page_Up', pgdn: 'Page_Down',
    capslock: 'Caps_Lock', printscreen: 'Print', menu: 'Menu',
    '+': 'plus', '-': 'minus', '=': 'equal', ',': 'comma', '.': 'period', '/': 'slash',
    ';': 'semicolon', "'": 'apostrophe', '[': 'bracketleft', ']': 'bracketright', '\\': 'backslash', '`': 'grave',
};

function keyval(name) {
    const n = name.trim();
    const low = n.toLowerCase();
    const sym = KEYS[low] ?? (/^f([1-9]|1[0-2])$/.test(low) ? low.toUpperCase() : null);
    if (sym)
        return Clutter[`KEY_${sym}`];
    if ([...n].length === 1)
        return Clutter.unicode_to_keysym(low.codePointAt(0));
    return Clutter[`KEY_${n}`] ?? 0;
}

const BUTTON = {Click: 1, DoubleClick: 1, TripleClick: 1, RightClick: 3, MiddleClick: 2};

export class Hands {
    constructor(hideActors) {
        this._hide = hideActors;          // () => [actors] to make invisible while we look or click
        const seat = Clutter.get_default_backend().get_default_seat();
        this._ptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        this._kbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._held = new Set();
        this._mouseHeld = false;
        this._timeouts = new Set();
    }

    _later(ms, fn) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1, ms), () => {
            this._timeouts.delete(id);
            fn();
            return GLib.SOURCE_REMOVE;
        });
        this._timeouts.add(id);
    }

    _ghosted(on) {
        for (const a of this._hide()) {
            if (!a)
                continue;
            if (on) {
                a._ghostOpacity ??= a.opacity;
                a.opacity = 0;            // fully transparent actors are not picked, so clicks pass through
            } else if (a._ghostOpacity !== undefined) {
                a.opacity = a._ghostOpacity;
                delete a._ghostOpacity;
            }
        }
    }

    _xy(p) {
        const m = Main.layoutManager.primaryMonitor;
        return [m.x + Math.round(p[0] * (m.width - 1)), m.y + Math.round(p[1] * (m.height - 1))];
    }

    _t() {
        return GLib.get_monotonic_time();
    }

    _move(p) {
        const [x, y] = this._xy(p);
        this._ptr.notify_absolute_motion(this._t(), x, y);
    }

    _btn(b, down) {
        this._ptr.notify_button(this._t(), b, down ? Clutter.ButtonState.PRESSED : Clutter.ButtonState.RELEASED);
    }

    _key(kv, down) {
        this._kbd.notify_keyval(this._t(), kv, down ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED);
    }

    /** Turn one action into timed steps: [[delayBeforeMs, fn], ...] */
    _steps(act) {
        const a = act.args ?? {};
        const S = [];
        const go = (ms, fn) => S.push([ms, fn]);
        switch (act.name) {
        case 'Click': case 'DoubleClick': case 'TripleClick': case 'RightClick': case 'MiddleClick': {
            if (a.box)
                go(0, () => this._move(a.box));
            const n = act.name === 'DoubleClick' ? 2 : act.name === 'TripleClick' ? 3 : 1;
            for (let i = 0; i < n; i++) {
                go(a.box && i === 0 ? 90 : 45, () => this._btn(BUTTON[act.name], true));
                go(35, () => this._btn(BUTTON[act.name], false));
            }
            break;
        }
        case 'Hover':
            go(0, () => this._move(a.box));
            break;
        case 'Drag': {
            const end = a.end;
            if (a.start)
                go(0, () => this._move(a.start));
            go(80, () => this._btn(1, true));
            const [sx, sy] = a.start ?? this._cursor();
            for (let i = 1; i <= 10; i++)
                go(50, () => this._move([sx + (end[0] - sx) * i / 10, sy + (end[1] - sy) * i / 10]));
            go(60, () => this._btn(1, false));
            break;
        }
        case 'Swipe': {
            const vert = a.axis === 'vertical';
            const dir = vert ? (a.amount > 0 ? Clutter.ScrollDirection.UP : Clutter.ScrollDirection.DOWN)
                : (a.amount > 0 ? Clutter.ScrollDirection.RIGHT : Clutter.ScrollDirection.LEFT);
            const n = Math.min(15, Math.max(1, Math.round(Math.abs(a.amount))));
            for (let i = 0; i < n; i++)
                go(i ? 30 : 0, () => this._ptr.notify_discrete_scroll(this._t(), dir, Clutter.ScrollSource.WHEEL));
            break;
        }
        case 'Type': {
            const text = a.content ?? '';
            const plain = /^[\x20-\x7e\n\t]*$/.test(text);
            if (!plain || text.length > 160) {
                // long or non-ASCII text: paste it (keeps accents/emoji right and is instant)
                go(0, () => St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text.replace(/\n$/, '')));
                go(60, () => this._key(Clutter.KEY_Control_L, true));
                go(10, () => this._key(Clutter.KEY_v, true));
                go(10, () => this._key(Clutter.KEY_v, false));
                go(10, () => this._key(Clutter.KEY_Control_L, false));
                if (text.endsWith('\n')) {
                    go(120, () => this._key(Clutter.KEY_Return, true));
                    go(10, () => this._key(Clutter.KEY_Return, false));
                }
                break;
            }
            for (const ch of text) {
                const kv = ch === '\n' ? Clutter.KEY_Return : ch === '\t' ? Clutter.KEY_Tab
                    : Clutter.unicode_to_keysym(ch.codePointAt(0));
                go(12, () => this._key(kv, true));
                go(8, () => this._key(kv, false));
            }
            break;
        }
        case 'Hotkey': {
            const kvs = a.keys.map(keyval).filter(k => k);
            for (let r = 0; r < Math.min(128, a.repeat ?? 1); r++) {
                kvs.forEach((k, i) => go(i || r ? 25 : 0, () => this._key(k, true)));
                [...kvs].reverse().forEach(k => go(20, () => this._key(k, false)));
            }
            break;
        }
        case 'KeyDown':
            for (const k of a.keys.map(keyval).filter(k => k))
                go(20, () => {
                    this._key(k, true); this._held.add(k);
                });
            break;
        case 'KeyUp':
            for (const k of a.keys.map(keyval).filter(k => k))
                go(20, () => {
                    this._key(k, false); this._held.delete(k);
                });
            break;
        case 'MouseDown':
            if (a.box)
                go(0, () => this._move(a.box));
            go(60, () => {
                this._btn(1, true); this._mouseHeld = true;
            });
            break;
        case 'MouseUp':
            if (a.box)
                go(0, () => this._move(a.box));
            go(60, () => {
                this._btn(1, false); this._mouseHeld = false;
            });
            break;
        case 'Wait':
            break;
        case 'Sequence':
            for (const kid of act.actions)
                this._steps(kid).forEach((s, i) => S.push(i === 0 ? [Math.max(s[0], 250), s[1]] : s));
            break;
        default:
            throw new Error(`unknown action ${act.name}`);
        }
        return S;
    }

    _cursor() {
        const [x, y] = global.get_pointer();
        const m = Main.layoutManager.primaryMonitor;
        return [(x - m.x) / m.width, (y - m.y) / m.height];
    }

    /** Perform an action; done({ok, why}) when finished. */
    act(action, done) {
        let steps;
        try {
            steps = this._steps(action);
        } catch (e) {
            done({ok: false, why: e.message});
            return;
        }
        this._ghosted(true);
        let i = 0;
        const next = () => {
            if (i >= steps.length) {
                this._later(40, () => {
                    this._ghosted(false);
                    done({ok: true});
                });
                return;
            }
            const [ms, fn] = steps[i++];
            this._later(ms, () => {
                try {
                    fn();
                } catch (e) {
                    logError(e, 'ghost: action');
                }
                next();
            });
        };
        next();
    }

    /** Let go of anything still held (task stopped mid-way). */
    release() {
        for (const k of this._held)
            this._key(k, false);
        this._held.clear();
        if (this._mouseHeld)
            this._btn(1, false);
        this._mouseHeld = false;
        this._ghosted(false);
    }

    destroy() {
        this.release();
        for (const id of this._timeouts)
            GLib.source_remove(id);
        this._timeouts.clear();
        this._ptr = this._kbd = null;
    }
}

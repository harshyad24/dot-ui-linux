// dot-ui notch: small shared helpers (settings, JSON files, little widgets, helper process).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';

export const V = Clutter.Orientation.VERTICAL;
export const HOME = GLib.get_home_dir();
export const DATA = GLib.build_filenamev([GLib.get_user_data_dir(), 'dot-ui']);
export const CONF_PATH = GLib.build_filenamev([GLib.get_user_config_dir(), 'dot-ui', 'notch.json']);
export const HELPER = GLib.build_filenamev([HOME, 'dot-ui', 'notch', 'notch_helper.py']);

export const DEFAULTS = {
    appearance: 'black',            // black | glass
    open: 'hover',                  // hover | click
    hoverDelay: 180,
    clock: true,                    // the clock inside the closed notch
    nook: {music: true, mirror: true, calendar: true, notes: true, timer: true, todo: true, system: false},
    tabs: {tray: true, music: true, calendar: true, focus: true, prompter: true, clipboard: true, terminal: true, lumi: true},
    live: {music: true, hud: true, battery: true, bluetooth: true, downloads: true, share: true,
        timer: true, calendar: true, focus: true, claude: true, camera: true},
    lowBattery: 20,
    lyrics: true,
    clipboard: true,
    clipboardSize: 30,
    focusMin: 25,
    breakMin: 5,
    prompterSpeed: 120,             // words per minute
    shortcut: '<Control><Alt>n',
};

function deepMerge(def, val) {
    if (typeof def !== 'object' || def === null || Array.isArray(def))
        return val === undefined ? def : val;
    const out = {};
    for (const k of Object.keys(def))
        out[k] = deepMerge(def[k], val?.[k]);
    for (const k of Object.keys(val ?? {}))
        if (!(k in out))
            out[k] = val[k];
    return out;
}

export function readJSON(path, def) {
    try {
        const [, b] = GLib.file_get_contents(path);
        return JSON.parse(new TextDecoder().decode(b));
    } catch {
        return def;
    }
}

export function writeJSON(path, obj) {
    try {
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
        GLib.file_set_contents(path, JSON.stringify(obj, null, 1));
    } catch (e) {
        logError(e, 'dot-ui notch write');
    }
}

export function dataFile(name) {
    return GLib.build_filenamev([DATA, name]);
}

/* Settings: ~/.config/dot-ui/notch.json, edited by the DOT-UI app; changes apply straight away. */
export class Conf extends Signals.EventEmitter {
    constructor() {
        super();
        this.load();
        this._mon = Gio.File.new_for_path(CONF_PATH).monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._mon.connect('changed', (_m, _f, _o, ev) => {
            if (ev === Gio.FileMonitorEvent.CHANGES_DONE_HINT || ev === Gio.FileMonitorEvent.CREATED) {
                this.load();
                this.emit('changed');
            }
        });
    }

    load() {
        this.c = deepMerge(DEFAULTS, readJSON(CONF_PATH, {}));
    }

    destroy() {
        this._mon?.cancel();
        this._mon = null;
    }
}

export function fmtClock(s, forceH = false) {
    s = Math.max(0, Math.ceil(s));
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
    return `${h || forceH ? `${h}:` : ''}${String(m).padStart(h || forceH ? 2 : 1, '0')}:${String(x).padStart(2, '0')}`;
}

/** label(text, 'css-class names', {other props}) */
export function label(text, cls = '', props = {}) {
    const l = new St.Label({text, style_class: cls, y_align: Clutter.ActorAlign.CENTER, ...props});
    l.clutter_text.ellipsize = 3;
    return l;
}

export function icon(name, size = 16, style = '') {
    return new St.Icon({icon_name: name, icon_size: size, style});
}

/** A round icon button. */
export function iconBtn(name, cb, {size = 16, cls = 'dn-ib', tip = ''} = {}) {
    const b = new St.Button({style_class: cls, child: icon(name, size), can_focus: true, accessible_name: tip,
        y_align: Clutter.ActorAlign.CENTER});
    b.connect('clicked', () => cb(b));
    return b;
}

export function textBtn(text, cb, cls = 'dn-pill') {
    const b = new St.Button({style_class: cls, label: text, can_focus: true, y_align: Clutter.ActorAlign.CENTER});
    b.connect('clicked', () => cb(b));
    return b;
}

export function box(props = {}, ...kids) {
    const b = new St.BoxLayout(props);
    kids.filter(Boolean).forEach(k => b.add_child(k));
    return b;
}

export function vbox(props = {}, ...kids) {
    return box({orientation: V, ...props}, ...kids);
}

export function spacer() {
    return new St.Widget({x_expand: true});
}

export function later(ms, fn) {
    return GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        fn();
        return GLib.SOURCE_REMOVE;
    });
}

export function clearSource(id) {
    if (id)
        GLib.source_remove(id);
    return 0;
}

export function nowS() {
    return Math.floor(Date.now() / 1000);
}

/** Run a command, resolve with stdout (string). */
export function run(argv, input = null, cancellable = null) {
    return new Promise((resolve, reject) => {
        let p;
        try {
            p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE |
                (input !== null ? Gio.SubprocessFlags.STDIN_PIPE : 0));
        } catch (e) {
            reject(e);
            return;
        }
        p.communicate_utf8_async(input, cancellable, (pp, res) => {
            try {
                const [, out, err] = pp.communicate_utf8_finish(res);
                if (!pp.get_successful() && !out)
                    reject(new Error((err || 'failed').trim()));
                else
                    resolve(out ?? '');
            } catch (e) {
                reject(e);
            }
        });
    });
}

/** notch_helper.py COMMAND ARGS -> parsed JSON */
export async function helper(...args) {
    const out = await run(['python3', HELPER, ...args.map(String)]);
    const d = JSON.parse(out || '{}');
    if (d.error)
        throw new Error(d.error);
    return d;
}

export function openUri(uri) {
    try {
        Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
    } catch (e) {
        logError(e, 'dot-ui notch open');
    }
}

export function launchApp(id) {
    const app = Shell.AppSystem.get_default().lookup_app(id);
    if (app) {
        app.activate();
        return true;
    }
    return false;
}

export function spawn(argv) {
    try {
        Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
    } catch (e) {
        logError(e, 'dot-ui notch spawn');
    }
}

export function fileUri(path) {
    return Gio.File.new_for_path(path).get_uri();
}

export function basename(path) {
    return GLib.path_get_basename(path);
}

export function humanSize(b) {
    if (!b || b < 1)
        return '0 B';
    const u = ['B', 'kB', 'MB', 'GB', 'TB'];
    const i = Math.min(u.length - 1, Math.floor(Math.log(b) / Math.log(1000)));
    const v = b / 1000 ** i;
    return `${v.toFixed(v >= 100 || i === 0 ? 0 : v >= 10 ? 1 : 2)} ${u[i]}`;
}

/** Escape text for Pango markup. */
export function esc(s) {
    return GLib.markup_escape_text(String(s ?? ''), -1);
}

/** Thumbnail / icon for a file path (St widget). */
export function fileIcon(path, size = 40) {
    const f = Gio.File.new_for_path(path);
    let gicon = null;
    try {
        const info = f.query_info('standard::icon,thumbnail::path,standard::content-type', 0, null);
        const thumb = info.get_attribute_byte_string('thumbnail::path');
        if (thumb)
            gicon = Gio.FileIcon.new(Gio.File.new_for_path(thumb));
        else if ((info.get_content_type() ?? '').startsWith('image/'))
            gicon = Gio.FileIcon.new(f);
        else
            gicon = info.get_icon();
    } catch {
        gicon = Gio.ThemedIcon.new('text-x-generic');
    }
    return new St.Icon({gicon, icon_size: size});
}

/** Lumi (ghost.js) registers itself here, so the notch's last tab can show it without importing ghost.js */
export const LUMI = {c: null};

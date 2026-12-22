// DOT-UI lock screen (dot-lock@local): settings from ~/.config/dot-ui/theme.json → "lock", set in DOT-UI › Theme.
//  - background: the desktop picture (GNOME's default) or one picture of your own; blur off/soft/strong; dim.
//  - widgets in five places (corners, or a row under the clock): weather (from the Weather widget's last
//    reading, no network here), battery (UPower), this month, now playing (MPRIS), a note of your own.
// Everything here is display-only: no actor is reactive, no key is handled, the password prompt is untouched.
// It runs in the 'unlock-dialog' session mode only to draw these; it reads files and D-Bus properties, nothing else.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {UnlockDialog} from 'resource:///org/gnome/shell/ui/unlockDialog.js';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

const CFG = GLib.build_filenamev([GLib.get_user_config_dir(), 'dot-ui', 'theme.json']);
const WEATHER = GLib.build_filenamev([GLib.get_user_cache_dir(), 'dot-ui', 'weather-now.json']);
const ICONS = GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-shell', 'extensions', 'nothing-widgets@local', 'icons', 'weather']);
// blur radius before scaling: kept low enough that the picture stays recognisable (GNOME itself uses 90)
const BLUR = {off: 0, soft: 8, strong: 22};
const DIM = {light: 0.82, medium: 0.65, dark: 0.45};
const MARGIN = 56;

function readJson(path) {
    try {
        const [, b] = GLib.file_get_contents(path);
        return JSON.parse(new TextDecoder().decode(b));
    } catch {
        return null;
    }
}

function settings() {
    const t = readJson(CFG) ?? {};
    const l = t.lock ?? {};
    return {
        background: l.background === 'picture' ? 'picture' : 'desktop',
        picture: typeof l.picture === 'string' ? l.picture : '',
        blur: l.blur in BLUR ? l.blur : 'strong',
        dim: l.dim in DIM ? l.dim : 'medium',
        widgets: Array.isArray(l.widgets) ? l.widgets : [],
        note: typeof l.note === 'string' ? l.note.slice(0, 120) : '',
        colors: t.colors && /^#[0-9a-fA-F]{6}$/.test(t.colors.bright ?? '') ? t.colors : null,
    };
}

const label = (text, style_class, extra = {}) => new St.Label({text, style_class, ...extra});

function weatherInfo(code, isDay) {
    if (code === 0) return [isDay ? 'sunny' : 'partly_cloudy_night', isDay ? 'Sunny' : 'Clear'];
    if (code <= 2) return [isDay ? 'partly_cloudy_day' : 'partly_cloudy_night', 'Partly cloudy'];
    if (code === 3) return ['cloudy', 'Cloudy'];
    if (code === 45 || code === 48) return ['rain_or_mist', 'Fog'];
    if (code >= 51 && code <= 57) return ['rain_or_mist', 'Drizzle'];
    if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return ['rain_or_mist', 'Rain'];
    if ((code >= 71 && code <= 77) || code === 85 || code === 86) return ['snow_fall', 'Snow'];
    if (code >= 95) return ['thunder', 'Thunderstorm'];
    return ['cloudy', ''];
}

// one-colour weather icon in the accent colour (same cache as the Weather widget)
function weatherIcon(name, color) {
    const src = Gio.File.new_for_path(GLib.build_filenamev([ICONS, `${name}-white.svg`]));
    if (!color)
        return src;
    const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'dot-ui', 'weather-tint', color.slice(1).toLowerCase()]);
    const out = Gio.File.new_for_path(GLib.build_filenamev([dir, `${name}-white.svg`]));
    if (!out.query_exists(null)) {
        try {
            const [, b] = src.load_contents(null);
            const text = new TextDecoder().decode(b).replace(/fill="(white|#fff|#ffffff)"/gi, `fill="${color}"`);
            GLib.mkdir_with_parents(dir, 0o755);
            out.replace_contents(new TextEncoder().encode(text), null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        } catch {
            return src;
        }
    }
    return out;
}

/* ------------------------------ widgets ------------------------------ */

class Card {
    constructor(compact) {
        this.actor = new St.BoxLayout({style_class: 'dl-card', orientation: Clutter.Orientation.VERTICAL, reactive: false});
        this.compact = compact;
        this._timers = [];
    }

    every(sec, fn) {
        fn();
        this._timers.push(GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, sec, () => {
            fn();
            return GLib.SOURCE_CONTINUE;
        }));
    }

    destroy() {
        this._timers.forEach(id => GLib.source_remove(id));
        this._timers = [];
    }
}

class WeatherCard extends Card {
    constructor(compact, s) {
        super(compact);
        this._color = s.colors?.bright ?? null;
        const row = new St.BoxLayout({style: 'spacing: 12px;'});
        this._icon = new St.Icon({icon_size: compact ? 30 : 42, y_align: Clutter.ActorAlign.CENTER});
        this._temp = label('—', 'dl-big', {y_align: Clutter.ActorAlign.CENTER});
        row.add_child(this._icon);
        row.add_child(this._temp);
        this._what = label('', 'dl-text');
        this._where = label('', 'dl-sub');
        this.actor.add_child(label('WEATHER', 'dl-label'));
        this.actor.add_child(row);
        this.actor.add_child(this._what);
        if (!compact)
            this.actor.add_child(this._where);
        this.every(300, () => this._update());
    }

    _update() {
        const w = readJson(WEATHER);
        if (!w || typeof w.temp !== 'number') {
            this._temp.text = '—';
            this._what.text = 'No reading yet';
            this._icon.gicon = Gio.FileIcon.new(weatherIcon('cloudy', this._color));
            return;
        }
        const [icon, what] = weatherInfo(w.code, w.day);
        this._icon.gicon = Gio.FileIcon.new(weatherIcon(icon, this._color));
        this._temp.text = `${Math.round(w.temp)}°`;
        const hl = typeof w.hi === 'number' ? `  ·  H ${Math.round(w.hi)}°  L ${Math.round(w.lo)}°` : '';
        this._what.text = what + (this.compact ? '' : hl);
        this._where.text = w.place || '';
    }
}

class BatteryCard extends Card {
    constructor(compact, s) {
        super(compact);
        this._fill = s.colors?.fill ?? s.colors?.bright ?? '#ffffff';
        this._pct = label('—', 'dl-big');
        this._state = label('', 'dl-sub');
        this._bar = new St.Widget({style_class: 'dl-bar', x_expand: true, layout_manager: new Clutter.BinLayout()});
        this._barFill = new St.Widget({style: `height: 6px; border-radius: 3px; background-color: ${this._fill};`, x_align: Clutter.ActorAlign.START});
        this._bar.add_child(this._barFill);
        this.actor.add_child(label('BATTERY', 'dl-label'));
        this.actor.add_child(this._pct);
        this.actor.add_child(this._bar);
        this.actor.add_child(this._state);
        this._bar.connect('notify::width', () => this._paint());
        Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE, null, 'org.freedesktop.UPower',
            '/org/freedesktop/UPower/devices/DisplayDevice', 'org.freedesktop.UPower.Device', null, (_o, res) => {
                try {
                    this._proxy = Gio.DBusProxy.new_for_bus_finish(res);
                    this._sig = this._proxy.connect('g-properties-changed', () => this._paint());
                    this._paint();
                } catch {
                    this._state.text = 'No battery';
                }
            });
    }

    _paint() {
        if (!this._proxy)
            return;
        const p = this._proxy.get_cached_property('Percentage')?.unpack();
        const st = this._proxy.get_cached_property('State')?.unpack();
        if (typeof p !== 'number')
            return;
        this._pct.text = `${Math.round(p)}%`;
        this._state.text = st === 1 ? 'Charging' : st === 4 ? 'Full' : st === 5 ? 'Plugged in' : 'On battery';
        const w = this._bar.width;
        this._barFill.width = Math.max(6, Math.round(w * p / 100));
        this._barFill.style = `height: 6px; border-radius: 3px; background-color: ${p <= 15 && st !== 1 ? '#D71921' : this._fill};`;
    }

    destroy() {
        super.destroy();
        if (this._proxy && this._sig)
            this._proxy.disconnect(this._sig);
        this._proxy = null;
    }
}

class CalendarCard extends Card {
    constructor(compact, s) {
        super(compact);
        this._s = s;
        this.every(600, () => this._build());
    }

    _build() {
        this.actor.destroy_all_children();
        const now = new Date();
        const month = now.toLocaleDateString(undefined, {month: 'long'}).toUpperCase();
        this.actor.add_child(label(month, 'dl-label'));
        const grid = new St.Widget({style_class: 'dl-cal', layout_manager: new Clutter.GridLayout()});
        const lay = grid.layout_manager;
        ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach((d, i) => lay.attach(label(d, 'dl-wd'), i, 0, 1, 1));
        const first = new Date(now.getFullYear(), now.getMonth(), 1);
        const offset = (first.getDay() + 6) % 7;
        const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
        const B = this._s.colors?.fill ?? this._s.colors?.bright ?? '#ffffff', ON = this._s.colors?.onFill ?? this._s.colors?.on ?? '#000000';
        for (let d = 1; d <= days; d++) {
            const k = offset + d - 1;
            const today = d === now.getDate();
            lay.attach(label(String(d), 'dl-day', today ? {style: `background-color: ${B}; color: ${ON}; font-weight: 800;`} : {}),
                k % 7, 1 + Math.floor(k / 7), 1, 1);
        }
        this.actor.add_child(grid);
    }
}

class MusicCard extends Card {
    constructor(compact, s) {
        super(compact);
        const row = new St.BoxLayout({style: 'spacing: 12px;'});
        this._art = new St.Widget({style_class: 'dl-art'});
        const col = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, y_align: Clutter.ActorAlign.CENTER});
        this._title = label('', 'dl-text', {style: 'max-width: 210px;'});
        this._artist = label('', 'dl-sub', {style: 'max-width: 210px;'});
        col.add_child(this._title);
        col.add_child(this._artist);
        row.add_child(this._art);
        row.add_child(col);
        this.actor.add_child(label('NOW PLAYING', 'dl-label'));
        this.actor.add_child(row);
        this.actor.hide();
        this.every(3, () => this._poll());
    }

    _poll() {
        Gio.DBus.session.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames',
            null, null, Gio.DBusCallFlags.NONE, 1000, null, (c, res) => {
                let names = [];
                try {
                    [names] = c.call_finish(res).deepUnpack();
                } catch {}
                const players = names.filter(n => n.startsWith('org.mpris.MediaPlayer2.'));
                this._read(players, 0);
            });
    }

    _read(players, i) {
        if (i >= players.length) {
            this.actor.hide();
            return;
        }
        Gio.DBus.session.call(players[i], '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'GetAll',
            new GLib.Variant('(s)', ['org.mpris.MediaPlayer2.Player']), null, Gio.DBusCallFlags.NONE, 1000, null, (c, res) => {
                let p = {};
                try {
                    [p] = c.call_finish(res).recursiveUnpack();
                } catch {}
                const md = p.Metadata ?? {};
                if (p.PlaybackStatus !== 'Playing' && p.PlaybackStatus !== 'Paused' || !md['xesam:title']) {
                    this._read(players, i + 1);
                    return;
                }
                this._title.text = String(md['xesam:title']);
                const a = md['xesam:artist'];
                this._artist.text = Array.isArray(a) ? a.join(', ') : String(a ?? '');
                const art = String(md['mpris:artUrl'] ?? '');
                this._art.style = art.startsWith('file://') ? `background-image: url("${art}");` : '';
                this.actor.show();
            });
    }
}

class NoteCard extends Card {
    constructor(compact, s) {
        super(compact);
        const l = label(s.note || 'Add your note in DOT-UI › Theme', 'dl-wrap');
        l.clutter_text.line_wrap = true;
        this.actor.add_child(label('NOTE', 'dl-label'));
        this.actor.add_child(l);
    }
}

const KINDS = {weather: WeatherCard, battery: BatteryCard, calendar: CalendarCard, music: MusicCard, note: NoteCard};

/* --------------------------- the layer ---------------------------- */

class LockLayer {
    constructor(dialog) {
        this._dialog = dialog;
        this._s = settings();
        this._cards = [];
        const color = this._s.colors?.bright;
        this.actor = new St.Widget({style_class: 'dl-layer', reactive: false, layout_manager: new Clutter.FixedLayout(),
            style: color ? `color: ${color};` : ''});
        this.actor.add_constraint(new Clutter.BindConstraint({source: dialog, coordinate: Clutter.BindCoordinate.SIZE}));
        dialog.insert_child_above(this.actor, dialog._backgroundGroup);

        // the clock itself takes the accent too
        if (color) {
            this._clockStyled = [dialog._clock?._time, dialog._clock?._date].filter(Boolean);
            this._clockStyled.forEach(l => (l.style = `color: ${color};`));
        }

        this._boxes = {};
        for (const slot of ['tl', 'tr', 'bl', 'br']) {
            const b = new St.BoxLayout({style_class: 'dl-col', orientation: Clutter.Orientation.VERTICAL, reactive: false,
                x_align: slot.endsWith('r') ? Clutter.ActorAlign.END : Clutter.ActorAlign.START});
            b.connect('notify::size', () => this._place());
            this.actor.add_child(b);
            this._boxes[slot] = b;
        }
        this._under = new St.BoxLayout({style_class: 'dl-row', x_align: Clutter.ActorAlign.CENTER, reactive: false,
            style: color ? `color: ${color};` : ''});
        dialog._clock?.add_child(this._under);

        for (const w of this._s.widgets) {
            const K = KINDS[w.id];
            if (!K)
                continue;
            const card = new K(w.slot === 'under', this._s);
            this._cards.push(card);
            (w.slot === 'under' ? this._under : this._boxes[w.slot])?.add_child(card.actor);
        }
        Main.layoutManager.connectObject('monitors-changed', () => this._place(), this);
        this._place();
    }

    _place() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m)
            return;
        const b = this._boxes;
        b.tl.set_position(m.x + MARGIN, m.y + MARGIN);
        b.tr.set_position(m.x + m.width - MARGIN - b.tr.width, m.y + MARGIN);
        b.bl.set_position(m.x + MARGIN, m.y + m.height - MARGIN - b.bl.height);
        b.br.set_position(m.x + m.width - MARGIN - b.br.width, m.y + m.height - MARGIN - b.br.height);
    }

    progress(p) {
        this.actor.opacity = Math.round(255 * (1 - p));
    }

    destroy() {
        Main.layoutManager.disconnectObject(this);
        this._cards.forEach(c => c.destroy());
        this._cards = [];
        this._clockStyled?.forEach(l => (l.style = null));
        this._under?.destroy();
        this.actor.destroy();
    }
}

/* --------------------------- extension ---------------------------- */

export default class DotLockExtension extends Extension {
    enable() {
        this._inj = new InjectionManager();
        const P = UnlockDialog.prototype;

        this._inj.overrideMethod(P, '_createBackground', orig => function (monitorIndex) {
            const s = settings();
            const file = s.background === 'picture' && s.picture ? Gio.File.new_for_path(s.picture) : null;
            if (!file || !file.query_exists(null)) {
                orig.call(this, monitorIndex);
                return;
            }
            const monitor = Main.layoutManager.monitors[monitorIndex];
            const widget = new St.Widget({
                style_class: 'screen-shield-background',
                x: monitor.x, y: monitor.y, width: monitor.width, height: monitor.height,
                effect: new Shell.BlurEffect({name: 'blur'}),
            });
            widget.add_child(new St.Widget({
                width: monitor.width, height: monitor.height,
                style: `background-image: url("${file.get_uri()}"); background-size: cover; background-position: center;`,
            }));
            this._backgroundGroup.add_child(widget);
        });

        this._inj.overrideMethod(P, '_updateBackgroundEffects', orig => function () {
            orig.call(this);
            const s = settings();
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            for (const widget of this._backgroundGroup) {
                const effect = widget.get_effect('blur');
                widget.get_children().filter(c => c.name === 'dot-dim').forEach(c => c.destroy());
                if (!effect)
                    continue;
                if (BLUR[s.blur] > 0) {
                    effect.enabled = true;
                    effect.set({brightness: DIM[s.dim], radius: BLUR[s.blur] * scale});
                } else {
                    // no blur: switch the effect off and dim with a plain black layer
                    effect.enabled = false;
                    widget.add_child(new St.Widget({name: 'dot-dim', width: widget.width, height: widget.height,
                        style: `background-color: rgba(0, 0, 0, ${(1 - DIM[s.dim]).toFixed(2)});`}));
                }
            }
        });

        this._inj.overrideMethod(P, '_init', orig => function (...args) {
            orig.call(this, ...args);
            try {
                this._dotLock = new LockLayer(this);
                this.connect('destroy', () => {
                    this._dotLock?.destroy();
                    this._dotLock = null;
                });
            } catch (e) {
                console.error('dot-lock:', e);
            }
        });

        this._inj.overrideMethod(P, '_setTransitionProgress', orig => function (progress) {
            orig.call(this, progress);
            this._dotLock?.progress(progress);
        });

        // a dialog already open (extension enabled while locked): add the layer now
        const d = Main.screenShield?._dialog;
        if (d instanceof UnlockDialog && !d._dotLock) {
            try {
                d._dotLock = new LockLayer(d);
            } catch (e) {
                console.error('dot-lock:', e);
            }
        }
    }

    disable() {
        this._inj?.clear();
        this._inj = null;
        const d = Main.screenShield?._dialog;
        if (d?._dotLock) {
            d._dotLock.destroy();
            d._dotLock = null;
        }
    }
}

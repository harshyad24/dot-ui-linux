// dot-ui notch: live activities. Short "peeks" out of the closed notch: a new song, volume and
// brightness, battery, Bluetooth, downloads, timers, focus, meetings, Quick Share, Claude Code.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {box, vbox, label, icon, textBtn, clearSource, fmtClock, fileUri, openUri} from './util.js';

function peekBox(left, title, sub, right = null, cls = '') {
    const l = typeof left === 'string' ? icon(left, 22) : left;
    const tl = label(title, 'dn-peek-title');
    const sl = sub ? label(sub, 'dn-peek-sub') : null;
    return box({style_class: `dn-peek ${cls}`},
        new St.Bin({style_class: 'dn-peek-ic', child: l, y_align: Clutter.ActorAlign.CENTER}),
        vbox({x_expand: true, y_align: Clutter.ActorAlign.CENTER}, tl, sl),
        right);
}

export class Live {
    constructor(n) {
        this.n = n;
        this.queue = [];
        this.cur = null;
        this.paused = false;
        this._sigs = [];
        const on = k => n.conf.c.live[k];
        const c = (obj, sig, fn) => this._sigs.push([obj, obj.connect(sig, fn)]);

        c(n.media, 'track', (_m, s) => {
            if (!on('music') || this.n.mode === 'open')
                return;
            this.push({id: 'music', ms: 3200, click: () => n.open('music'),
                build: () => peekBox(n._artIcon(s.art, 34, 8), s.title, s.artist || s.app,
                    box({style: 'padding-left: 10px;'}, icon('audio-x-generic-symbolic', 14, 'color: rgba(255,255,255,0.5);')))});
        });
        c(n.battery, 'plug', (_b, charging) => {
            if (!on('battery'))
                return;
            const pct = n.battery.pct;
            this.push({id: 'battery', ms: 2800, build: () => peekBox(charging ? 'battery-good-charging-symbolic' : 'battery-good-symbolic',
                charging ? 'Charging' : 'On battery', `${pct}%`, this._batBar(pct, charging), charging ? 'dn-green' : '')});
        });
        c(n.battery, 'full', () => {
            if (on('battery'))
                this.push({id: 'battery', ms: 3000, build: () => peekBox('battery-full-charged-symbolic', 'Fully charged', 'You can unplug', null, 'dn-green')});
        });
        c(n.battery, 'drop', (_b, pct) => {
            const low = n.conf.c.lowBattery;
            if (on('battery') && !n.battery.charging && (pct === low || pct === 10 || pct === 5))
                this.push({id: 'battery', ms: 5000, build: () => peekBox('battery-caution-symbolic', 'Low battery', `${pct}% left · plug in soon`, this._batBar(pct, false), 'dn-redpeek')});
        });
        c(n.bt, 'device', (_b, d) => {
            if (!on('bluetooth'))
                return;
            this.push({id: `bt-${d.name}`, ms: 3000, build: () => peekBox(`${d.icon}-symbolic`, d.name,
                d.connected ? 'Connected' : 'Disconnected',
                d.battery !== null && d.battery !== undefined && d.connected ? label(`${d.battery}%`, 'dn-peek-num') : null)});
        });
        c(n.camera, 'changed', (_c, camOn) => {
            if (on('camera'))
                this.push({id: 'camera', ms: 2400, build: () => peekBox(camOn ? 'camera-web-symbolic' : 'camera-disabled-symbolic',
                    camOn ? 'Camera on' : 'Camera off', camOn ? 'Camera key' : 'Camera key · nothing can use it', null, camOn ? 'dn-green' : '')});
        });
        c(n.downloads, 'done', (_d, f) => {
            if (!on('downloads'))
                return;
            this.push({id: `dl-${f.path}`, ms: 5000, click: () => openUri(fileUri(f.path)),
                build: () => peekBox('folder-download-symbolic', f.name, 'Downloaded · click to open',
                    textBtn('Tray', () => {
                        n.tray.add([f.path]);
                        this.end();
                    }, 'dn-pill'))});
        });
        c(n.timers, 'done', (_t, e) => {
            if (!on(e.kind === 'timer' ? 'timer' : 'focus'))
                return;
            this._chime();
            if (e.kind === 'timer') {
                this.push({id: 'timer-done', sticky: true, ms: 0, build: () => peekBox(icon('alarm-symbolic', 22, 'color: #ffb347;'), "Time's up",
                    `${fmtClock(e.total)} timer`, box({style: 'spacing: 6px;'},
                        textBtn('+1 min', () => {
                            n.timers.startTimer(60);
                            this.end();
                        }, 'dn-pill'), textBtn('OK', () => this.end(), 'dn-pill dn-red')), 'dn-wide')});
            } else {
                const toBreak = e.kind === 'focus';
                this.push({id: 'focus', ms: 6000, click: () => n.open('focus'),
                    build: () => peekBox(icon(toBreak ? 'emoji-food-symbolic' : 'weather-clear-night-symbolic', 22),
                        toBreak ? 'Focus done · take a break' : 'Break over · back to focus',
                        `${toBreak ? n.conf.c.breakMin : n.conf.c.focusMin} min`, null, toBreak ? 'dn-green' : 'dn-redpeek')});
            }
        });
        c(n.calendar, 'soon', (_c, e) => {
            if (!on('calendar'))
                return;
            const mins = Math.max(0, Math.round((e.start - Date.now() / 1000) / 60));
            this.push({id: `ev-${e.uid}`, ms: e.link ? 0 : 8000, sticky: !!e.link, build: () => peekBox('x-office-calendar-symbolic', e.title,
                mins ? `in ${mins} min${e.where ? ` · ${e.where}` : ''}` : `now${e.where ? ` · ${e.where}` : ''}`,
                box({style: 'spacing: 6px;'}, e.link ? textBtn('Join', () => {
                    openUri(e.link);
                    this.end();
                }, 'dn-pill dn-red') : null, textBtn(e.link ? 'Later' : 'OK', () => this.end(), 'dn-pill')), 'dn-wide')});
        });
        // Do Not Disturb
        this._notif = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        this._sigs.push([this._notif, this._notif.connect('changed::show-banners', () => {
            if (!on('focus'))
                return;
            const dnd = !this._notif.get_boolean('show-banners');
            this.push({id: 'dnd', ms: 2200, build: () => peekBox(dnd ? 'notifications-disabled-symbolic' : 'notifications-symbolic',
                dnd ? 'Do Not Disturb' : 'Notifications on', dnd ? 'Banners are hidden' : '')});
        })]);
        this._patchOsd();
    }

    _batBar(pct, charging) {
        const w = new St.Widget({style_class: 'dn-batbar', y_align: Clutter.ActorAlign.CENTER});
        const f = new St.Widget({style_class: `dn-batfill${charging ? ' dn-charging' : pct <= 20 ? ' dn-low' : ''}`, width: Math.round(30 * pct / 100)});
        w.add_child(f);
        return box({style: 'spacing: 6px; padding-left: 10px;'}, label(`${pct}%`, 'dn-peek-num'), w);
    }

    _chime() {
        try {
            global.display.get_sound_player().play_from_theme('complete', 'dot-ui notch', null);
        } catch {}
    }

    /* ---------- queue ---------- */
    push(p) {
        // same id: replace what is showing or waiting
        if (this.cur?.id === p.id) {
            this.cur = p;
            this._present(p, true);
            return;
        }
        this.queue = this.queue.filter(q => q.id !== p.id);
        if (p.sticky)
            this.queue.unshift(p);
        else
            this.queue.push(p);
        this._next();
    }

    _next() {
        if (this.paused || this.cur || !this.queue.length)
            return;
        const p = this.queue.shift();
        this.cur = p;
        this._present(p, false);
    }

    _present(p, replace) {
        this._t = clearSource(this._t);
        const actor = p.build();
        if (!this.n.showPeek(actor)) {
            // the notch is open or Ghost has it: keep it for later (unless it is only a moment's news)
            this.cur = null;
            if (p.sticky)
                this.queue.unshift(p);
            return;
        }
        if (p.ms)
            this._t = GLib.timeout_add(GLib.PRIORITY_DEFAULT, p.ms, () => {
                this._t = 0;
                this.end();
                return GLib.SOURCE_REMOVE;
            });
        if (!replace && p.sticky)
            this._chime?.();
    }

    end() {
        this._t = clearSource(this._t);
        const was = this.cur;
        this.cur = null;
        was?.done?.();
        if (!this.queue.length || this.paused)
            this.n.endPeek();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, this.queue.length ? 120 : 380, () => {
            this._next();
            return GLib.SOURCE_REMOVE;
        });
    }

    sticky() {
        return !!this.cur?.sticky;
    }

    click() {
        const c = this.cur;
        if (!c)
            return false;
        if (c.click) {
            c.click();
            this.end();
            return true;
        }
        if (c.sticky)
            return true;
        this.end();
        return false;
    }

    pause() {
        this.paused = true;
        if (this.cur) {
            this._t = clearSource(this._t);
            if (this.cur.sticky)
                this.queue.unshift(this.cur);
            this.cur = null;
        }
    }

    resume() {
        if (!this.paused)
            return;
        this.paused = false;
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            this._next();
            return GLib.SOURCE_REMOVE;
        });
    }

    /* ---------- generic + approvals (D-Bus) ---------- */
    note(title, body, iconName = 'dialog-information-symbolic', ms = 4000) {
        this.push({id: `note-${title}`, ms, build: () => peekBox(iconName, title, body)});
    }

    /** Ask a question in the notch. Resolves with the chosen key, or `timeoutKey` after `secs`. */
    ask({id, title, detail, iconName = 'dialog-question-symbolic', buttons, timeoutKey = 'ask', secs = 110}) {
        return new Promise(resolve => {
            let settled = false;
            const finish = k => {
                if (settled)
                    return;
                settled = true;
                clearSource(tid);
                resolve(k);
            };
            const tid = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, secs, () => {
                if (this.cur?.id === id)
                    this.end();
                else
                    this.queue = this.queue.filter(q => q.id !== id);
                finish(timeoutKey);
                return GLib.SOURCE_REMOVE;
            });
            this.push({id, sticky: true, ms: 0, done: () => finish(timeoutKey), build: () => {
                const btns = box({style: 'spacing: 6px; padding-top: 8px;', x_align: Clutter.ActorAlign.END});
                for (const [k, l, cls] of buttons)
                    btns.add_child(textBtn(l, () => {
                        finish(k);
                        this.end();
                    }, `dn-pill ${cls ?? ''}`));
                const d = new St.Label({style_class: 'dn-ask-detail', text: detail ?? ''});
                d.clutter_text.line_wrap = true;
                d.clutter_text.line_wrap_mode = 2;
                d.clutter_text.ellipsize = 3;
                return vbox({style_class: 'dn-peek dn-ask'},
                    box({style: 'spacing: 10px;'}, icon(iconName, 20), label(title, 'dn-peek-title', {x_expand: true})),
                    detail ? d : null, btns);
            }});
        });
    }

    /* ---------- volume / brightness HUD instead of GNOME's OSD ---------- */
    _patchOsd() {
        const osd = Main.osdWindowManager;
        if (!osd || osd._dnPatched)
            return;
        osd._dnPatched = true;
        this._osd = osd;
        this._orig = {show: osd.show, showAll: osd.showAll, showOne: osd.showOne};
        const live = this;
        const primary = () => Main.layoutManager.primaryIndex;
        osd.show = function (gicon, lbl, levels) {
            const lv = levels?.[primary()];
            if (lv && live._hud(gicon, lbl, lv.level, lv.maxLevel)) {
                const rest = {...levels};
                delete rest[primary()];
                return live._orig.show.call(this, gicon, lbl, rest);
            }
            return live._orig.show.call(this, gicon, lbl, levels);
        };
        osd.showAll = function (gicon, lbl, level, maxLevel) {
            if (live._hud(gicon, lbl, level, maxLevel)) {
                const levels = {};
                Main.layoutManager.monitors.forEach((_m, i) => {
                    if (i !== primary())
                        levels[i] = {level, maxLevel};
                });
                return live._orig.show.call(this, gicon, lbl, levels);
            }
            return live._orig.showAll.call(this, gicon, lbl, level, maxLevel);
        };
        osd.showOne = function (idx, gicon, lbl, level, maxLevel) {
            if (idx === primary() && live._hud(gicon, lbl, level, maxLevel))
                return undefined;
            return live._orig.showOne.call(this, idx, gicon, lbl, level, maxLevel);
        };
    }

    _unpatchOsd() {
        if (!this._osd)
            return;
        // our versions sit on the object itself; removing them brings back GNOME's own
        delete this._osd.show;
        delete this._osd.showAll;
        delete this._osd.showOne;
        this._osd._dnPatched = false;
        this._osd = null;
    }

    /** returns true when the notch shows it */
    _hud(gicon, lbl, level, maxLevel) {
        if (!this.n.conf.c.live.hud || level === undefined || level === null || level < 0)
            return false;
        if (this.n.mode === 'open' || this.n.mode === 'ghost')
            return false;
        const max = maxLevel > 0 ? maxLevel : 1;
        const name = gicon?.to_string?.() ?? '';
        const frac = Math.max(0, Math.min(1, level / max));
        const pct = Math.round(100 * level);
        const H = this._hudW;
        if (this.cur?.id === 'hud' && H && H.actor.get_parent()) {
            H.icon.gicon = gicon;
            H.fill.width = Math.round(160 * frac);
            H.fill.style_class = `dn-hud-fill${level > 1 ? ' dn-over' : ''}`;
            H.pct.text = `${pct}`;
            this._t = clearSource(this._t);
            this._t = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1400, () => {
                this._t = 0;
                this.end();
                return GLib.SOURCE_REMOVE;
            });
            return true;
        }
        this.push({id: 'hud', ms: 1400, build: () => {
            const ic = new St.Icon({gicon, icon_size: 18});
            const bar = new St.Widget({style_class: 'dn-hud-bar', width: 160, y_align: Clutter.ActorAlign.CENTER});
            const fill = new St.Widget({style_class: `dn-hud-fill${level > 1 ? ' dn-over' : ''}`, width: Math.round(160 * frac)});
            bar.add_child(fill);
            const p = label(`${pct}`, 'dn-peek-num', {style: 'min-width: 30px; text-align: right;'});
            const a = box({style_class: 'dn-peek dn-hud'}, ic, bar, p);
            this._hudW = {actor: a, icon: ic, fill, pct: p, kind: name};
            return a;
        }});
        return true;
    }

    destroy() {
        this._t = clearSource(this._t);
        this._unpatchOsd();
        for (const [o, id] of this._sigs) {
            try {
                o.disconnect(id);
            } catch {}
        }
        this._sigs = [];
        const c = this.cur;
        this.cur = null;
        c?.done?.();
        this.queue.forEach(q => q.done?.());
        this.queue = [];
    }
}


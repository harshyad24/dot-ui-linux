// dot-ui notch: the Nook, the home row of cards (music, mirror, week, notes, timer, to-do, system).
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {box, vbox, label, icon, iconBtn, textBtn, spacer, clearSource, fmtClock, esc, openUri} from './util.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function sep() {
    return new St.Widget({style_class: 'dn-sep', y_expand: true});
}

/** Lightweight formatting kept in plain text: **bold**, *italic*, __underline__, ~~strike~~. */
export function noteMarkup(text) {
    let s = esc(text);
    s = s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
        .replace(/__(.+?)__/g, '<u>$1</u>')
        .replace(/~~(.+?)~~/g, '<s>$1</s>')
        .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<i>$2</i>');
    return s;
}

/* ------------------------------------------------------------ music */
class MusicCard {
    constructor(n) {
        this.n = n;
        this.actor = vbox({style_class: 'dn-card dn-music', width: 300});
        this.empty = vbox({style_class: 'dn-empty', x_expand: true, y_expand: true, y_align: Clutter.ActorAlign.CENTER},
            icon('audio-x-generic-symbolic', 28, 'color: rgba(255,255,255,0.35);'),
            label('Nothing playing', 'dn-dim', {x_align: Clutter.ActorAlign.CENTER}));
        this.artBin = new St.Bin({style_class: 'dn-art-big'});
        this.title = label('', 'dn-title');
        this.artist = label('', 'dn-dim');
        this.playBtn = iconBtn('media-playback-start-symbolic', () => n.media.playPause(), {size: 18, cls: 'dn-ib dn-ib-big'});
        const ctl = box({style: 'spacing: 6px; padding-top: 4px;'},
            iconBtn('media-skip-backward-symbolic', () => n.media.previous(), {size: 16}),
            this.playBtn,
            iconBtn('media-skip-forward-symbolic', () => n.media.next(), {size: 16}),
            spacer(),
            iconBtn('view-more-horizontal-symbolic', () => n.open('music'), {size: 14, tip: 'More'}));
        const info = vbox({x_expand: true, style: 'spacing: 1px; padding-left: 12px;', y_align: Clutter.ActorAlign.CENTER},
            this.title, this.artist, ctl);
        this.slider = new Slider(0);
        this.slider.x_expand = true;
        this.slider.add_style_class_name('dn-slider');
        this.pos = label('0:00', 'dn-tiny');
        this.len = label('0:00', 'dn-tiny');
        this.slider.connect('drag-end', () => this._seek());
        this.slider.connect('scroll-event', () => Clutter.EVENT_STOP);
        this.full = vbox({x_expand: true, style: 'spacing: 8px;'},
            box({}, this.artBin, info),
            box({style: 'spacing: 8px;'}, this.pos, this.slider, this.len));
        this.actor.add_child(this.empty);
        this.actor.add_child(this.full);
        this._sig = n.media.connect('changed', () => this.sync());
        this.sync();
    }

    _seek() {
        const s = this.n.media.state();
        if (s?.length)
            this.n.media.seekTo(this.slider.value * s.length);
    }

    sync() {
        const s = this.n.media.state();
        this.empty.visible = !s;
        this.full.visible = !!s;
        if (!s)
            return;
        this.title.text = s.title;
        this.artist.text = s.artist || s.app;
        this.playBtn.child.icon_name = s.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        if (s.art !== this._art) {
            this._art = s.art;
            this.artBin.set_child(this.n._artIcon(s.art, 72, 14));
        }
        this.len.text = s.length ? fmtClock(s.length) : '--:--';
    }

    async tick() {
        const s = this.n.media.state();
        if (!s || this.slider._dragging)
            return;
        const p = await this.n.media.position();
        this.pos.text = fmtClock(p);
        if (s.length && !this.slider._dragging)
            this.slider.value = Math.min(1, p / s.length);
    }

    destroy() {
        this.n.media.disconnect(this._sig);
    }
}

/* ------------------------------------------------------------ camera mirror */
class MirrorCard {
    constructor(n) {
        this.n = n;
        this.btn = new St.Button({style_class: 'dn-mirror', can_focus: true,
            child: vbox({x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, style: 'spacing: 4px;'},
                (this.ic = icon('camera-web-symbolic', 22)), (this.lbl = label('Mirror', 'dn-dim', {x_align: Clutter.ActorAlign.CENTER})))});
        this.btn.connect('clicked', () => this.toggle());
        this.actor = new St.Bin({style_class: 'dn-card', child: this.btn, y_align: Clutter.ActorAlign.CENTER});
        this.h = null;
        this.waiting = false;
        this._cam = n.camera.connect('changed', () => this._camChanged());
        this.actor.connect('destroy', () => this.destroy());
        this._idle();
    }

    // resting look: "Mirror", or "Camera off" while the camera key has it switched off
    _idle() {
        const on = this.n.camera.on;
        this.ic.icon_name = on ? 'camera-web-symbolic' : 'camera-disabled-symbolic';
        this.lbl.text = this.waiting ? 'Press camera key' : on ? 'Mirror' : 'Camera off';
    }

    _camChanged() {
        if (!this.n.camera.on) {
            if (this.h)
                this.stop(false);
            this._idle();
            return;
        }
        // asked for the mirror while the camera was off: start as soon as it appears
        if (this.waiting) {
            this.waiting = false;
            clearSource(this._t);
            this.toggle();
            return;
        }
        this._idle();
    }

    toggle() {
        if (this.h) {
            this.stop();
            return;
        }
        if (!this.n.camera.on && !this._rechecking) {
            // a missed change: recheck() emits 'changed', and _camChanged() takes it from there
            this._rechecking = true;
            const on = this.n.camera.recheck();
            this._rechecking = false;
            if (on) {
                if (!this.h)
                    this.toggle();
                return;
            }
        }
        if (!this.n.camera.on) {
            this.waiting = !this.waiting;
            this._idle();
            clearSource(this._t);
            if (this.waiting)
                this._t = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 20, () => {
                    this._t = 0;
                    this.waiting = false;
                    this._idle();
                    return GLib.SOURCE_REMOVE;
                });
            return;
        }
        this.lbl.text = 'Starting…';
        this.ic.icon_name = 'camera-web-symbolic';
        this.n.hold('mirror', true);
        this.h = this.n.helperWindow('mirror', win => {
            const r = this.n.bodyRect();
            win.move_resize_frame(false, Math.round(r.x + r.w / 2 - 240), r.y + r.h + 10, 480, 360);
        }, e => {
            if (e.ev === 'ready')
                this.lbl.text = 'Close';
            if (e.ev === 'error') {
                this.stop(false);
                this.lbl.text = this.n.camera.on ? e.msg.slice(0, 18) : 'Camera off';
            }
            if (e.ev === 'exit')
                this.stop();
        });
        this._moveId = this.n.onPlace(() => {
            const w = this.h?.win;
            if (w) {
                const r = this.n.bodyRect();
                w.move_frame(false, Math.round(r.x + r.w / 2 - 240), r.y + r.h + 10);
            }
        });
    }

    stop(resetLabel = true) {
        this.h?.stop();
        this.h = null;
        this._moveId?.();
        this._moveId = null;
        this.n.hold('mirror', false);
        if (resetLabel)
            this._idle();
    }

    hidden() {
        if (this.h)
            this.stop();
    }

    destroy() {
        if (this._cam)
            this.n.camera.disconnect(this._cam);
        this._cam = 0;
        clearSource(this._t);
        this._t = 0;
        if (this.h)
            this.stop(false);
    }
}

/* ------------------------------------------------------------ week calendar */
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
    'November', 'December'];
const SLOT = 40;        // width of one day on the wheel
const SIDE = 3;         // days shown each side of the chosen one

/** calendar: the month centred on top, the days below on a sideways scroll wheel; tap a day for its appointments */
class DateWheelCard {
    constructor(n) {
        this.n = n;
        this.sel = this._today();
        this.actor = vbox({style_class: 'dn-card dn-wheel-card', width: 300, reactive: true});
        this.monthL = label('', 'dn-wheel-month', {x_align: Clutter.ActorAlign.CENTER});
        this.monthL.clutter_text.ellipsize = 0;
        this.row = box({width: SLOT * (2 * SIDE + 1)});
        this.rowClip = new St.Widget({layout_manager: new Clutter.BinLayout(), clip_to_allocation: true,
            x_align: Clutter.ActorAlign.CENTER, width: SLOT * (2 * SIDE + 1)});
        this.rowClip.add_child(this.row);
        this.list = vbox({style_class: 'dn-wheel-list', y_expand: true});
        this.actor.add_child(this.monthL);
        this.actor.add_child(this.rowClip);
        this.actor.add_child(this.list);
        this._acc = 0;
        this.actor.connect('scroll-event', (_a, ev) => this._scroll(ev));
        this._sig = n.calendar.connect('changed', () => this.sync());
        this.sync();
    }

    _today() {
        const d = GLib.DateTime.new_now_local();
        return GLib.DateTime.new_local(d.get_year(), d.get_month(), d.get_day_of_month(), 0, 0, 0);
    }

    _sameDay(a, b) {
        return a.format('%F') === b.format('%F');
    }

    /** move the wheel by `by` days (kept within what the calendar has loaded) */
    move(by) {
        const t = this._today();
        let next = this.sel.add_days(by);
        if (next.compare(t.add_days(-7)) < 0)
            next = t.add_days(-7);
        if (next.compare(t.add_days(90)) > 0)
            next = t.add_days(90);
        const steps = Math.round(next.difference(this.sel) / GLib.TIME_SPAN_DAY);
        if (!steps)
            return;
        this.sel = next;
        this.sync();
        // slide from where the days were, like a wheel turning
        this.row.remove_transition('translation-x');
        this.row.translation_x = steps * SLOT;
        this.row.ease({translation_x: 0, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_CUBIC});
    }

    _scroll(ev) {
        // a mouse wheel also sends a copy as a smooth scroll: count each turn once
        if (ev.get_flags() & (Clutter.EventFlags.FLAG_POINTER_EMULATED ?? Clutter.EventFlags.POINTER_EMULATED))
            return Clutter.EVENT_STOP;
        const dir = ev.get_scroll_direction();
        if (dir === Clutter.ScrollDirection.SMOOTH) {
            const [dx, dy] = ev.get_scroll_delta();
            this._acc += Math.abs(dx) > Math.abs(dy) ? dx : dy;
            const steps = Math.trunc(this._acc);
            if (steps) {
                this._acc -= steps;
                this.move(steps);
            }
        } else if (dir === Clutter.ScrollDirection.DOWN || dir === Clutter.ScrollDirection.RIGHT) {
            this.move(1);
        } else if (dir === Clutter.ScrollDirection.UP || dir === Clutter.ScrollDirection.LEFT) {
            this.move(-1);
        }
        return Clutter.EVENT_STOP;      // the wheel belongs to the dates here, not to the Home row
    }

    sync() {
        const today = this._today();
        const sel = this.sel;
        this.monthL.text = MONTH_NAMES[sel.get_month() - 1] + (sel.get_year() !== today.get_year() ? ` ${sel.get_year()}` : '');

        this.row.remove_all_children();
        for (let i = -SIDE; i <= SIDE; i++) {
            const d = sel.add_days(i);
            const dist = Math.abs(i);
            const isToday = this._sameDay(d, today);
            const has = this.n.calendar.on(d).length > 0;
            const cls = ['dn-wslot', dist === 0 ? 'dn-wsel' : '', isToday ? 'dn-wtoday' : ''].join(' ');
            const col = vbox({style_class: cls, x_align: Clutter.ActorAlign.CENTER},
                label(d.format('%a').slice(0, 2).toUpperCase(), 'dn-wwd', {x_align: Clutter.ActorAlign.CENTER}),
                new St.Bin({style_class: 'dn-wnum', x_align: Clutter.ActorAlign.CENTER,
                    child: label(String(d.get_day_of_month()), '', {x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER})}),
                new St.Widget({style_class: has ? 'dn-evdot' : 'dn-evdot dn-none', x_align: Clutter.ActorAlign.CENTER}));
            const b = new St.Button({child: col, width: SLOT, opacity: [255, 190, 120, 60][dist], can_focus: true});
            b.connect('clicked', () => {
                if (i === 0)
                    this._openDay();
                else
                    this.move(i);
            });
            this.row.add_child(b);
        }

        this.list.remove_all_children();
        const evs = this.n.calendar.on(sel);
        const days = Math.round(sel.difference(today) / GLib.TIME_SPAN_DAY);
        const when = days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : days === -1 ? 'Yesterday' : sel.format('%a %e %b').replace(/\s+/g, ' ');
        const head = box({style: 'spacing: 6px;'},
            label(when, 'dn-wheel-when'), spacer(),
            evs.length ? label(`${evs.length} ${evs.length === 1 ? 'appointment' : 'appointments'}`, 'dn-tiny') : null);
        if (days !== 0)
            head.add_child(textBtn('Today', () => this.move(-days), 'dn-pill dn-wtoday-btn'));
        this.list.add_child(head);
        if (!this.n.calendar.ok && this.n.calendar.error) {
            this.list.add_child(label('Calendar not reachable', 'dn-dim'));
        } else if (!evs.length) {
            this.list.add_child(box({x_align: Clutter.ActorAlign.CENTER, y_expand: true, style: 'spacing: 6px; padding-top: 6px;'},
                icon('x-office-calendar-symbolic', 14, 'color: rgba(255,255,255,0.4);'), label('No appointments', 'dn-dim')));
        } else {
            for (const e of evs.slice(0, 3))
                this.list.add_child(this._row(e));
            if (evs.length > 3) {
                const more = textBtn(`+${evs.length - 3} more`, () => this._openDay(), 'dn-pill');
                more.x_align = Clutter.ActorAlign.START;
                this.list.add_child(more);
            }
        }
    }

    /** one line per appointment: colour, title, time (and Join for a meeting link) */
    _row(e) {
        const s = GLib.DateTime.new_from_unix_local(e.start), en = GLib.DateTime.new_from_unix_local(e.end);
        const title = label(e.title, 'dn-wev-title', {x_expand: true});
        const row = box({style_class: 'dn-wev'},
            new St.Widget({style: `width: 3px; border-radius: 2px; background-color: ${e.color || '#D71921'};`, y_expand: true}),
            title,
            label(e.allday ? 'All day' : `${s.format('%H:%M')}–${en.format('%H:%M')}`, 'dn-wev-time', {y_align: Clutter.ActorAlign.CENTER}));
        if (e.link)
            row.add_child(textBtn('Join', () => {
                this.n.close();
                openUri(e.link);
            }, 'dn-pill dn-join dn-wev-join'));
        return row;
    }

    /** tap the chosen day again: the Calendar tab, on that day */
    _openDay() {
        this.n.open('calendar');
        this.n.pages.page?.showDay?.(this.sel);
    }

    shown() {
        // each time the notch opens it starts on today
        if (!this._sameDay(this.sel, this._today())) {
            this.sel = this._today();
            this.sync();
        }
    }

    destroy() {
        this.n.calendar.disconnect(this._sig);
    }
}

export function eventTime(e, withDay = false) {
    const s = GLib.DateTime.new_from_unix_local(e.start), en = GLib.DateTime.new_from_unix_local(e.end);
    const today = GLib.DateTime.new_now_local().format('%F') === s.format('%F');
    const day = withDay && !today ? `${s.format('%a')} · ` : '';
    if (e.allday)
        return `${day}All day`;
    return `${day}${s.format('%H:%M')} – ${en.format('%H:%M')}`;
}

export function eventRow(n, e, withDay = false) {
    const color = e.color || '#D71921';
    const row = box({style_class: 'dn-event', style: 'spacing: 8px;'},
        new St.Widget({style: `width: 3px; border-radius: 2px; background-color: ${color};`, y_expand: true}),
        vbox({x_expand: true}, label(e.title, 'dn-evtitle'), label(`${eventTime(e, withDay)}${e.where && !e.link ? ` · ${e.where}` : ''}`, 'dn-tiny')));
    if (e.link) {
        const j = textBtn('Join', () => {
            n.close();
            openUri(e.link);
        }, 'dn-pill dn-join');
        row.add_child(j);
    }
    return row;
}

/* ------------------------------------------------------------ notes */
class NotesCard {
    constructor(n) {
        this.n = n;
        this.actor = box({style_class: 'dn-card dn-notes', width: 270});
        this.view = new St.Label({style_class: 'dn-note-text', reactive: true, x_expand: true, y_expand: true});
        this.view.clutter_text.line_wrap = true;
        this.view.clutter_text.line_wrap_mode = 2;
        this.view.clutter_text.use_markup = true;
        this.view.connect('button-press-event', () => {
            this.edit();
            return Clutter.EVENT_STOP;
        });
        this.entry = new St.Entry({style_class: 'dn-note-entry', x_expand: true, y_expand: true, can_focus: true, visible: false});
        const ct = this.entry.clutter_text;
        ct.single_line_mode = false;
        ct.activatable = false;
        ct.line_wrap = true;
        ct.line_wrap_mode = 2;
        ct.connect('text-changed', () => this.n.notes.set(this.entry.text));
        this.scroll = new St.ScrollView({style_class: 'dn-note-scroll', x_expand: true, y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC,
            child: vbox({x_expand: true}, this.view, this.entry)});
        const fmt = (t, cls, wrap) => {
            const b = new St.Button({label: t, style_class: `dn-fmt ${cls}`, can_focus: true});
            b.connect('clicked', () => this.wrap(wrap));
            return b;
        };
        const tools = box({style: 'spacing: 4px; padding-top: 6px;'},
            spacer(), fmt('B', 'dn-b', '**'), fmt('I', 'dn-i', '*'), fmt('U', 'dn-u', '__'), fmt('S', 'dn-s', '~~'), fmt('•', '', '•'));
        const main = vbox({x_expand: true}, this.scroll, tools);
        this.pagesBox = vbox({style: 'spacing: 6px; padding-left: 8px;', y_align: Clutter.ActorAlign.START});
        this.actor.add_child(main);
        this.actor.add_child(this.pagesBox);
        this._sig = n.notes.connect('changed', () => this.sync());
        this.sync();
    }

    sync() {
        const t = this.n.notes.text;
        this.view.clutter_text.set_markup(t.trim() ? noteMarkup(t) : '<span alpha="45%">Write something…</span>');
        if (this.entry.text !== t)
            this.entry.text = t;
        this.pagesBox.remove_all_children();
        for (let i = 0; i < 3; i++) {
            const b = new St.Button({style_class: `dn-notepage${i === this.n.notes.active ? ' dn-on' : ''}`, label: String(i + 1), can_focus: true});
            b.connect('clicked', () => {
                this.done();
                this.n.notes.select(i);
            });
            this.pagesBox.add_child(b);
        }
    }

    edit() {
        this.view.hide();
        this.entry.show();
        this.n.grabKeys(this.entry);
        const ct = this.entry.clutter_text;
        ct.set_cursor_position(-1);
    }

    done() {
        if (!this.entry.visible)
            return;
        this.entry.hide();
        this.view.show();
        this.sync();
    }

    wrap(mark) {
        if (!this.entry.visible)
            this.edit();
        const ct = this.entry.clutter_text;
        const text = ct.text;
        let a = ct.get_cursor_position(), b = ct.get_selection_bound();
        if (a < 0)
            a = text.length;
        if (b < 0)
            b = a;
        const [s, e] = [Math.min(a, b), Math.max(a, b)];
        const chars = [...text];
        if (mark === '•') {
            const lineStart = chars.slice(0, s).lastIndexOf('\n') + 1;
            chars.splice(lineStart, 0, '•', ' ');
            this.entry.text = chars.join('');
            ct.set_cursor_position(s + 2);
            return;
        }
        const sel = chars.slice(s, e).join('');
        const next = chars.slice(0, s).join('') + mark + sel + mark + chars.slice(e).join('');
        this.entry.text = next;
        ct.set_cursor_position(e + 2 * [...mark].length);
        this.n.grabKeys(this.entry);
    }

    keysReleased() {
        this.done();
    }

    destroy() {
        this.n.notes.disconnect(this._sig);
    }
}

/* ------------------------------------------------------------ timer + stopwatch */
class TimerCard {
    constructor(n) {
        this.n = n;
        this.mode = 'timer';
        this.hms = [0, 5, 0];
        this.actor = vbox({style_class: 'dn-card dn-timercard', width: 260});
        this._sig = n.timers.connect('changed', () => this.sync());
        this._tick = n.timers.connect('tick', () => this.tick());
        this.sync();
    }

    _wheel(i, max, unit) {
        const v = this.hms[i];
        const col = vbox({style_class: 'dn-wheel', reactive: true});
        const mk = (val, cls) => {
            const l = new St.Label({text: String((val + max) % max).padStart(2, '0')});
            l.clutter_text.ellipsize = 0;
            return new St.Button({style_class: `dn-wheel-n ${cls}`, child: l});
        };
        const up = mk(v - 1, 'dn-wheel-side'), mid = mk(v, 'dn-wheel-mid'), dn = mk(v + 1, 'dn-wheel-side');
        up.connect('clicked', () => this._step(i, -1, max));
        dn.connect('clicked', () => this._step(i, 1, max));
        col.add_child(up);
        col.add_child(box({x_align: Clutter.ActorAlign.CENTER}, mid, label(unit, 'dn-wheel-u')));
        col.add_child(dn);
        col.connect('scroll-event', (_a, ev) => {
            const d = ev.get_scroll_direction();
            if (d === Clutter.ScrollDirection.UP)
                this._step(i, -1, max);
            else if (d === Clutter.ScrollDirection.DOWN)
                this._step(i, 1, max);
            else if (d === Clutter.ScrollDirection.SMOOTH) {
                const [, dy] = ev.get_scroll_delta();
                this._acc = (this._acc ?? 0) + dy;
                if (Math.abs(this._acc) >= 1) {
                    this._step(i, Math.sign(this._acc), max);
                    this._acc = 0;
                }
            }
            return Clutter.EVENT_STOP;
        });
        return col;
    }

    _step(i, d, max) {
        this.hms[i] = (this.hms[i] + d + max) % max;
        this.sync();
    }

    sync() {
        const t = this.n.timers;
        this.actor.remove_all_children();
        const tabs = box({style: 'spacing: 4px;'});
        for (const [k, l] of [['timer', 'Timer'], ['watch', 'Stopwatch']]) {
            const b = textBtn(l, () => {
                this.mode = k;
                this.sync();
            }, `dn-seg${this.mode === k ? ' dn-on' : ''}`);
            tabs.add_child(b);
        }
        tabs.add_child(spacer());
        this.actor.add_child(tabs);
        this.big = null;
        if (this.mode === 'timer' && t.timer) {
            this.big = label(fmtClock(t.timerLeft()), 'dn-bignum dn-timer', {x_align: Clutter.ActorAlign.CENTER});
            this.ring = new St.Widget({style_class: 'dn-progress', x_expand: true});
            this.ringFill = new St.Widget({style_class: 'dn-progress-fill'});
            this.ring.add_child(this.ringFill);
            this.actor.add_child(vbox({y_expand: true, y_align: Clutter.ActorAlign.CENTER, style: 'spacing: 8px;'}, this.big, this.ring));
            this.actor.add_child(box({style: 'spacing: 6px;', x_align: Clutter.ActorAlign.CENTER},
                iconBtn(t.timer.paused !== null ? 'media-playback-start-symbolic' : 'media-playback-pause-symbolic', () => t.pauseTimer()),
                textBtn('+1 min', () => t.addTimer(60)),
                iconBtn('process-stop-symbolic', () => t.stopTimer())));
            this.tick();
        } else if (this.mode === 'timer') {
            const wheels = box({style: 'spacing: 2px;', y_expand: true, y_align: Clutter.ActorAlign.CENTER},
                this._wheel(0, 24, 'h'), label(':', 'dn-colon'), this._wheel(1, 60, 'm'), label(':', 'dn-colon'), this._wheel(2, 60, 's'));
            const presets = vbox({style: 'spacing: 4px;', y_align: Clutter.ActorAlign.CENTER});
            for (const m of [1, 5, 10, 25])
                presets.add_child(textBtn(`${m}m`, () => t.startTimer(m * 60), 'dn-pill dn-preset'));
            const go = iconBtn('media-playback-start-symbolic', () => {
                const s = this.hms[0] * 3600 + this.hms[1] * 60 + this.hms[2];
                if (s > 0)
                    t.startTimer(s);
            }, {size: 18, cls: 'dn-ib dn-go'});
            this.actor.add_child(box({style: 'spacing: 10px;', y_expand: true}, wheels, presets, go));
        } else {
            const w = t.watch;
            this.big = label(fmtClock(t.watchTime()), 'dn-bignum', {x_align: Clutter.ActorAlign.CENTER});
            this.laps = vbox({});
            (w?.laps ?? []).slice(0, 3).forEach((l, i) => this.laps.add_child(label(`Lap ${w.laps.length - i}   ${fmtClock(l)}`, 'dn-tiny', {x_align: Clutter.ActorAlign.CENTER})));
            this.actor.add_child(vbox({y_expand: true, y_align: Clutter.ActorAlign.CENTER, style: 'spacing: 4px;'}, this.big, this.laps));
            this.actor.add_child(box({style: 'spacing: 6px;', x_align: Clutter.ActorAlign.CENTER},
                iconBtn(w?.running ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic', () => t.watchToggle()),
                textBtn('Lap', () => t.watchLap()),
                iconBtn('edit-undo-symbolic', () => t.watchReset(), {tip: 'Reset'})));
        }
    }

    tick() {
        const t = this.n.timers;
        if (!this.big)
            return;
        if (this.mode === 'timer' && t.timer) {
            this.big.text = fmtClock(t.timerLeft());
            const f = 1 - t.timerLeft() / t.timer.total;
            const w = this.ring.width;
            if (w)
                this.ringFill.width = Math.round(w * f);
        } else if (this.mode === 'watch') {
            this.big.text = fmtClock(t.watchTime());
        }
    }

    destroy() {
        this.n.timers.disconnect(this._sig);
        this.n.timers.disconnect(this._tick);
    }
}

/* ------------------------------------------------------------ to-do */
export class TodoList {
    constructor(n, {width = 270, entryFirst = true} = {}) {
        this.n = n;
        this.actor = vbox({style_class: 'dn-card dn-todo', width});
        this.entry = new St.Entry({style_class: 'dn-task-entry', hint_text: '＋  New task…', can_focus: true, x_expand: true});
        this.entry.clutter_text.connect('activate', () => {
            n.todo.add(this.entry.text);
            this.entry.text = '';
        });
        this.entry.connect('button-press-event', () => {
            n.grabKeys(this.entry);
            return Clutter.EVENT_PROPAGATE;
        });
        this.list = vbox({style: 'spacing: 2px;'});
        this.scroll = new St.ScrollView({style_class: 'dn-todo-scroll', y_expand: true, hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, child: this.list});
        this.foot = box({style: 'padding-top: 4px;'});
        if (entryFirst)
            this.actor.add_child(this.entry);
        this.actor.add_child(this.scroll);
        this.actor.add_child(this.foot);
        this._sig = n.todo.connect('changed', () => this.sync());
        this.sync();
    }

    sync() {
        const items = this.n.todo.sorted();
        this.list.remove_all_children();
        if (!items.length)
            this.list.add_child(label('All clear ✓', 'dn-dim', {style: 'padding: 10px 4px;'}));
        for (const it of items) {
            const check = iconBtn(it.done ? 'object-select-symbolic' : 'radio-symbolic', () => this.n.todo.toggle(it.id),
                {size: 14, cls: `dn-check${it.done ? ' dn-on' : ''}`});
            const t = label(it.text, it.done ? 'dn-task dn-done' : 'dn-task', {x_expand: true});
            const star = iconBtn(it.star ? 'starred-symbolic' : 'non-starred-symbolic', () => this.n.todo.star(it.id),
                {size: 13, cls: `dn-star${it.star ? ' dn-on' : ''}`});
            const del = iconBtn('window-close-symbolic', () => this.n.todo.remove(it.id), {size: 11, cls: 'dn-del'});
            const row = box({style_class: 'dn-taskrow', reactive: true, track_hover: true}, check, t, star, del);
            del.opacity = 0;
            row.connect('notify::hover', () => {
                del.opacity = row.hover ? 255 : 0;
            });
            this.list.add_child(row);
        }
        this.foot.remove_all_children();
        const done = items.filter(i => i.done).length;
        const open = items.length - done;
        this.foot.add_child(label(`${open} open`, 'dn-tiny'));
        this.foot.add_child(spacer());
        if (done)
            this.foot.add_child(textBtn(`Archive ${done} done`, () => this.n.todo.archiveDone(), 'dn-link'));
    }

    destroy() {
        this.n.todo.disconnect(this._sig);
    }
}

/* ------------------------------------------------------------ system (CPU + battery) */
class SystemCard {
    constructor(n) {
        this.n = n;
        this.actor = vbox({style_class: 'dn-card dn-system', width: 170});
        this.cpuL = label('CPU', 'dn-title');
        this.batL = label('', 'dn-title');
        this.graph = new St.DrawingArea({style_class: 'dn-graph', x_expand: true, height: 54});
        this.graph.connect('repaint', a => {
            const cr = a.get_context();
            const [w, h] = a.get_surface_size();
            const hs = n.cpu.hist;
            cr.setSourceRGBA(0.42, 0.85, 0.55, 0.9);
            cr.setLineWidth(1.6);
            hs.forEach((v, i) => {
                const x = w * i / 29, y = h - h * v / 100;
                if (i)
                    cr.lineTo(x, y);
                else
                    cr.moveTo(x, y);
            });
            cr.stroke();
            cr.$dispose();
        });
        this.actor.add_child(box({style: 'spacing: 6px;'}, icon('computer-symbolic', 14), this.cpuL));
        this.actor.add_child(this.graph);
        this.actor.add_child(box({style: 'spacing: 6px; padding-top: 6px;'}, (this.batI = icon('battery-symbolic', 14)), this.batL));
        this._c = n.cpu.connect('changed', () => this.sync());
        this._b = n.battery.connect('changed', () => this.sync());
        this.sync();
    }

    sync() {
        const h = this.n.cpu.hist;
        this.cpuL.text = `CPU ${h.length ? h[h.length - 1] : '–'}%`;
        const b = this.n.battery;
        this.batL.text = b.pct === null ? 'No battery' : `${b.pct}%${b.charging ? ' · charging' : ''}`;
        this.batI.icon_name = b.charging ? 'battery-good-charging-symbolic' : 'battery-good-symbolic';
        this.graph.queue_repaint();
    }

    shown() {
        this.n.cpu.start();
    }

    hidden() {
        this.n.cpu.stop();
    }

    destroy() {
        this.n.cpu.disconnect(this._c);
        this.n.battery.disconnect(this._b);
        this.hidden();
    }
}

/* ------------------------------------------------------------ the Nook page */
export class Nook {
    constructor(n) {
        this.n = n;
        // the cards sit in a row that scrolls sideways (wheel or touchpad) when they don't all fit
        this.row = box({style_class: 'dn-nook'});
        this.actor = new St.ScrollView({style_class: 'dn-nook-scroll', hscrollbar_policy: St.PolicyType.EXTERNAL,
            vscrollbar_policy: St.PolicyType.NEVER, child: this.row, enable_mouse_scrolling: false});
        this.actor.connect('scroll-event', (_a, ev) => this._wheel(ev));
        const on = n.conf.c.nook;
        this.cards = [];
        const add = (k, C) => {
            if (!on[k])
                return;
            let c;
            try {
                c = new C(n);
            } catch (e) {
                logError(e, `dot-ui notch card ${k}`);     // one broken card never takes the notch down
                return;
            }
            if (this.cards.length)
                this.row.add_child(sep());
            this.cards.push(c);
            this.row.add_child(c.actor);
        };
        add('music', MusicCard);
        add('mirror', MirrorCard);
        add('calendar', DateWheelCard);
        add('notes', NotesCard);
        add('timer', TimerCard);
        add('todo', TodoList);
        add('system', SystemCard);
        if (!this.cards.length)
            this.row.add_child(label('Turn on some cards in DOT-UI › Notch', 'dn-dim'));
    }

    /** as wide as the cards, up to MAX; past that the row scrolls (measured once it is on screen) */
    _fit() {
        const MAX = 1120;
        this.actor.width = -1;
        const [, nat] = this.row.get_preferred_width(-1);
        this.actor.width = Math.min(MAX, Math.ceil(nat));
        this.scrolls = nat > MAX + 1;
    }

    _wheel(ev) {
        if (!this.scrolls)
            return Clutter.EVENT_PROPAGATE;
        const adj = this.actor.hadjustment;
        const d = ev.get_scroll_direction();
        let delta = 0;
        if (d === Clutter.ScrollDirection.UP || d === Clutter.ScrollDirection.LEFT)
            delta = -90;
        else if (d === Clutter.ScrollDirection.DOWN || d === Clutter.ScrollDirection.RIGHT)
            delta = 90;
        else if (d === Clutter.ScrollDirection.SMOOTH) {
            const [dx, dy] = ev.get_scroll_delta();
            delta = (Math.abs(dx) > Math.abs(dy) ? dx : dy) * 40;
        }
        const to = Math.max(0, Math.min(adj.upper - adj.page_size, adj.value + delta));
        if (d === Clutter.ScrollDirection.SMOOTH)
            adj.value = to;
        else
            adj.ease(to, {duration: 180, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        return Clutter.EVENT_STOP;
    }

    shown() {
        this._fit();
        this.cards.forEach(c => c.shown?.());
        this._t = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            this.cards.forEach(c => c.tick?.());
            return GLib.SOURCE_CONTINUE;
        });
        this.cards.forEach(c => c.tick?.());
    }

    hidden() {
        this._t = clearSource(this._t);
        this.cards.forEach(c => c.hidden?.());
    }

    keysReleased() {
        this.cards.forEach(c => c.keysReleased?.());
    }

    destroy() {
        this.hidden();
        this.cards.forEach(c => c.destroy?.());
        this.actor.destroy();
    }
}



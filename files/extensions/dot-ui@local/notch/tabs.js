// dot-ui notch: the bigger tabs (Music, Calendar, Focus, Prompter, Clipboard, Terminal).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';

import {box, vbox, label, icon, iconBtn, textBtn, spacer, clearSource, fmtClock, helper, launchApp, esc, HOME} from './util.js';
import {eventRow} from './nook.js';

// GNOME 50: a scroll view's child must be scrollable (a box is, a label is not)
const scrollOf = (child, style = '') => new St.ScrollView({style, x_expand: true, y_expand: true,
    hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC,
    child: child instanceof St.BoxLayout ? child : vbox({x_expand: true}, child)});

function seg(opts, cur, set) {
    const b = box({style: 'spacing: 4px;'});
    for (const [k, l] of opts)
        b.add_child(textBtn(l, () => set(k), `dn-seg${cur === k ? ' dn-on' : ''}`));
    return b;
}

/* ============================================================ Music */
export class MusicPage {
    constructor(n) {
        this.n = n;
        this.side = 'lyrics';
        this.actor = box({style_class: 'dn-page dn-musicpage', style: 'spacing: 18px;'});
        this.artBin = new St.Bin();
        this.title = label('', 'dn-title dn-big');
        this.artist = label('', 'dn-dim');
        this.app = label('', 'dn-tiny');
        this.play = iconBtn('media-playback-start-symbolic', () => n.media.playPause(), {size: 20, cls: 'dn-ib dn-ib-big'});
        this.shuffle = iconBtn('media-playlist-shuffle-symbolic', () => n.media.toggleShuffle(), {size: 14});
        this.slider = new Slider(0);
        this.slider.x_expand = true;
        this.slider.add_style_class_name('dn-slider');
        this.slider.connect('drag-end', () => {
            const s = n.media.state();
            if (s?.length)
                n.media.seekTo(this.slider.value * s.length);
        });
        this.pos = label('0:00', 'dn-tiny');
        this.len = label('0:00', 'dn-tiny');
        const left = vbox({width: 330, style: 'spacing: 8px;'},
            box({style: 'spacing: 14px;'}, this.artBin, vbox({x_expand: true, y_align: Clutter.ActorAlign.CENTER, style: 'spacing: 2px;'},
                this.title, this.artist, this.app)),
            box({style: 'spacing: 8px;'}, this.pos, this.slider, this.len),
            box({style: 'spacing: 8px;', x_align: Clutter.ActorAlign.CENTER},
                this.shuffle,
                iconBtn('media-skip-backward-symbolic', () => n.media.previous(), {size: 18}),
                this.play,
                iconBtn('media-skip-forward-symbolic', () => n.media.next(), {size: 18}),
                iconBtn('view-restore-symbolic', () => {
                    n.close();
                    n.media.raise();
                }, {size: 14, tip: 'Show the player'})));
        this.right = vbox({width: 360, style: 'spacing: 8px;'});
        this.actor.add_child(left);
        this.actor.add_child(this.right);
        this._sig = n.media.connect('changed', () => this.sync());
        this._mixer = getMixerControl();
        this.sync();
    }

    sync() {
        const s = this.n.media.state();
        this.title.text = s?.title ?? 'Nothing playing';
        this.artist.text = s ? s.artist || '' : 'Play something in any app';
        this.app.text = s ? `on ${s.app}` : '';
        this.play.child.icon_name = s?.playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        this.shuffle.opacity = s?.shuffle ? 255 : 120;
        this.shuffle.visible = s?.shuffle !== undefined && s?.shuffle !== null;
        if (s?.art !== this._art || !this.artBin.child) {
            this._art = s?.art;
            this.artBin.set_child(this.n._artIcon(s?.art ?? '', 112, 18));
        }
        this.len.text = s?.length ? fmtClock(s.length) : '--:--';
        const key = s ? `${s.title}\u0001${s.artist}` : '';
        if (key !== this._key) {
            this._key = key;
            this._lyrics = null;
            if (this.side === 'lyrics' && this._shown)
                this._loadLyrics();
        }
        this._side();
    }

    _side() {
        this.right.remove_all_children();
        this.right.add_child(seg([['lyrics', 'Lyrics'], ['output', 'Output'], ['apps', 'Apps']], this.side, k => {
            this.side = k;
            if (k === 'lyrics' && !this._lyrics)
                this._loadLyrics();
            this._side();
        }));
        if (this.side === 'lyrics')
            this._lyricsView();
        else if (this.side === 'output')
            this._outputs();
        else
            this._apps();
    }

    async _loadLyrics() {
        const s = this.n.media.state();
        if (!s || !this.n.conf.c.lyrics) {
            this._lyrics = null;
            this._side();
            return;
        }
        const key = this._key;
        this._lyrics = {loading: true};
        this._side();
        try {
            const r = await helper('lyrics', s.artist, s.title, s.album, String(Math.round(s.length || 0)));
            if (key === this._key)
                this._lyrics = r;
        } catch (e) {
            if (key === this._key)
                this._lyrics = {found: false, error: e.message};
        }
        if (key === this._key)
            this._side();
    }

    _lyricsView() {
        const L = this._lyrics;
        const s = this.n.media.state();
        this.lyr = null;
        if (!this.n.conf.c.lyrics) {
            this.right.add_child(label('Lyrics are off (DOT-UI › Notch)', 'dn-dim', {y_expand: true}));
            return;
        }
        if (!s) {
            this.right.add_child(label('Nothing playing', 'dn-dim', {y_expand: true}));
            return;
        }
        if (!L || L.loading) {
            this.right.add_child(label('Looking for lyrics…', 'dn-dim', {y_expand: true}));
            return;
        }
        if (!L.found) {
            this.right.add_child(label('No lyrics found for this one', 'dn-dim', {y_expand: true}));
            return;
        }
        if (L.synced) {
            this.lyr = {lines: L.lines.map(([t, x]) => [t, label(x || '♪', 'dn-lyric')]), cur: -1};
            const col = vbox({style: 'spacing: 4px; padding: 40px 0;'});
            this.lyr.lines.forEach(([, l]) => col.add_child(l));
            this.lyr.scroll = scrollOf(col, 'max-height: 170px;');
            this.lyr.scroll.vscrollbar_policy = St.PolicyType.EXTERNAL;
            this.right.add_child(this.lyr.scroll);
        } else {
            const l = new St.Label({style_class: 'dn-lyric-plain', text: L.plain});
            l.clutter_text.line_wrap = true;
            this.right.add_child(scrollOf(l, 'max-height: 170px;'));
        }
        this.right.add_child(label('Lyrics: LRCLIB', 'dn-tiny', {x_align: Clutter.ActorAlign.END}));
    }

    _outputs() {
        const c = this._mixer;
        const list = vbox({style: 'spacing: 3px;'});
        let ids = [];
        try {
            ids = [...(Main.panel.statusArea.quickSettings._volumeOutput?._output?._deviceItems?.keys() ?? [])];
        } catch {}
        const active = c.lookup_device_from_stream?.(c.get_default_sink())?.get_id?.();
        if (ids.length) {
            for (const id of ids) {
                const d = c.lookup_output_id(id);
                if (!d)
                    continue;
                const on = id === active;
                const row = new St.Button({style_class: `dn-row${on ? ' dn-on' : ''}`, x_expand: true,
                    child: box({style: 'spacing: 8px;'}, icon(d.get_icon_name?.() || 'audio-speakers-symbolic', 16),
                        label(`${d.get_description()}${d.get_origin() ? ` · ${d.get_origin()}` : ''}`, '', {x_expand: true}),
                        on ? icon('object-select-symbolic', 14) : new St.Widget())});
                row.connect('clicked', () => {
                    c.change_output(d);
                    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
                        this._side();
                        return GLib.SOURCE_REMOVE;
                    });
                });
                list.add_child(row);
            }
        } else {
            for (const sink of c.get_sinks()) {
                const on = sink === c.get_default_sink();
                const row = new St.Button({style_class: `dn-row${on ? ' dn-on' : ''}`, x_expand: true,
                    child: box({style: 'spacing: 8px;'}, icon('audio-speakers-symbolic', 16), label(sink.get_description(), '', {x_expand: true}))});
                row.connect('clicked', () => {
                    c.set_default_sink(sink);
                    this._side();
                });
                list.add_child(row);
            }
        }
        const dev = c.get_default_sink();
        if (dev) {
            const sl = new Slider(dev.volume / c.get_vol_max_norm());
            sl.x_expand = true;
            sl.add_style_class_name('dn-slider');
            sl.connect('notify::value', () => {
                dev.volume = sl.value * c.get_vol_max_norm();
                dev.push_volume();
            });
            list.add_child(box({style: 'spacing: 8px; padding-top: 6px;'}, icon('audio-volume-high-symbolic', 14), sl));
        }
        this.right.add_child(scrollOf(list, 'max-height: 175px;'));
    }

    _apps() {
        const c = this._mixer;
        const list = vbox({style: 'spacing: 6px;'});
        const streams = c.get_sink_inputs().filter(s => !s.is_event_stream && s.get_name());
        if (!streams.length)
            list.add_child(label('No app is playing sound', 'dn-dim'));
        for (const s of streams) {
            const sl = new Slider(s.volume / c.get_vol_max_norm());
            sl.x_expand = true;
            sl.add_style_class_name('dn-slider');
            sl.connect('notify::value', () => {
                s.volume = sl.value * c.get_vol_max_norm();
                s.push_volume();
            });
            const name = s.get_name();
            const ic = s.get_icon_name() || 'application-x-executable-symbolic';
            list.add_child(vbox({}, box({style: 'spacing: 6px;'}, icon(ic, 14), label(name, 'dn-tiny', {x_expand: true}),
                label(`${Math.round(100 * s.volume / c.get_vol_max_norm())}%`, 'dn-tiny')), sl));
        }
        this.right.add_child(scrollOf(list, 'max-height: 175px;'));
    }

    async tick() {
        const s = this.n.media.state();
        if (!s)
            return;
        const p = await this.n.media.position();
        this.pos.text = fmtClock(p);
        if (s.length && !this.slider._dragging)
            this.slider.value = Math.min(1, p / s.length);
        const L = this.lyr;
        if (L) {
            let i = -1;
            for (let k = 0; k < L.lines.length; k++) {
                if (L.lines[k][0] <= p + 0.25)
                    i = k;
            }
            if (i !== L.cur) {
                if (L.cur >= 0)
                    L.lines[L.cur][1].remove_style_class_name('dn-now');
                L.cur = i;
                if (i >= 0) {
                    const a = L.lines[i][1];
                    a.add_style_class_name('dn-now');
                    const adj = L.scroll.vadjustment;
                    const y = a.get_allocation_box().y1 - 60;
                    adj.ease(Math.max(0, y), {duration: 350, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
                }
            }
        }
    }

    shown() {
        this._shown = true;
        if (this.side === 'lyrics' && !this._lyrics)
            this._loadLyrics();
        this._t = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            this.tick();
            return GLib.SOURCE_CONTINUE;
        });
    }

    hidden() {
        this._shown = false;
        this._t = clearSource(this._t);
    }

    destroy() {
        this.hidden();
        this.n.media.disconnect(this._sig);
        this.actor.destroy();
    }
}

/* ============================================================ Calendar */
export class CalendarPage {
    constructor(n) {
        this.n = n;
        const now = GLib.DateTime.new_now_local();
        this.month = GLib.DateTime.new_local(now.get_year(), now.get_month(), 1, 0, 0, 0);
        this.day = now;
        this.actor = box({style_class: 'dn-page', style: 'spacing: 20px;'});
        this._sig = n.calendar.connect('changed', () => this.sync());
        this.sync();
    }

    /** jump to a day (from the date wheel on Home) */
    showDay(dt) {
        this.day = dt;
        this.month = GLib.DateTime.new_local(dt.get_year(), dt.get_month(), 1, 0, 0, 0);
        this.sync();
    }

    sync() {
        this.actor.remove_all_children();
        const n = this.n;
        const today = GLib.DateTime.new_now_local().format('%F');
        // left: the day's events
        const left = vbox({width: 330, style: 'spacing: 6px;'});
        const isToday = this.day.format('%F') === today;
        left.add_child(box({style: 'spacing: 8px;'},
            label(this.day.format('%a').toUpperCase(), 'dn-cal-wd'), label(this.day.format('%e').trim(), 'dn-cal-d'),
            label(`W${this.day.get_week_of_year()}`, 'dn-cal-wk'), spacer(),
            textBtn('＋ New event', () => {
                n.close();
                launchApp('org.gnome.Calendar.desktop');
            }, 'dn-pill dn-red')));
        const evs = n.calendar.on(this.day);
        const list = vbox({style: 'spacing: 6px;'});
        if (!n.calendar.ok && n.calendar.error)
            list.add_child(label(`Calendar not reachable: ${n.calendar.error}`, 'dn-dim'));
        else if (!evs.length)
            list.add_child(label(isToday ? 'Nothing today' : 'No events', 'dn-dim'));
        evs.forEach(e => list.add_child(eventRow(n, e)));
        // and what comes next
        const after = n.calendar.events.filter(e => e.start >= this.day.add_days(1).to_unix() - this.day.get_hour() * 3600).slice(0, 3);
        if (after.length) {
            list.add_child(label('COMING UP', 'dn-label', {style: 'padding-top: 6px;'}));
            after.forEach(e => list.add_child(eventRow(n, e, true)));
        }
        left.add_child(scrollOf(list, 'max-height: 165px;'));
        // right: the month
        const grid = new St.Widget({layout_manager: new Clutter.GridLayout({column_spacing: 2, row_spacing: 0})});
        const L = grid.layout_manager;
        ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach((d, i) => L.attach(label(d, 'dn-cal-h', {x_align: Clutter.ActorAlign.CENTER}), i, 0, 1, 1));
        const first = this.month;
        const offset = (first.get_day_of_week() + 6) % 7;
        let d = first.add_days(-offset);
        for (let r = 1; r <= 6; r++) {
            for (let c = 0; c < 7; c++) {
                const inMonth = d.get_month() === first.get_month();
                const key = d.format('%F');
                const cls = ['dn-cal-cell'];
                if (!inMonth)
                    cls.push('dn-out');
                if (key === today)
                    cls.push('dn-today');
                if (key === this.day.format('%F'))
                    cls.push('dn-sel');
                const has = n.calendar.on(d).length > 0;
                const dd = d;
                const b = new St.Button({style_class: cls.join(' '), child: vbox({x_align: Clutter.ActorAlign.CENTER},
                    label(String(d.get_day_of_month()), '', {x_align: Clutter.ActorAlign.CENTER}),
                    new St.Widget({style_class: has ? 'dn-evdot' : 'dn-evdot dn-none', x_align: Clutter.ActorAlign.CENTER}))});
                b.connect('clicked', () => {
                    this.day = dd;
                    this.sync();
                });
                L.attach(b, c, r, 1, 1);
                d = d.add_days(1);
            }
        }
        const right = vbox({style: 'spacing: 4px;'},
            box({style: 'spacing: 6px;'}, label(first.format('%B %Y'), 'dn-title', {x_expand: true}),
                iconBtn('go-previous-symbolic', () => {
                    this.month = this.month.add_months(-1);
                    this.sync();
                }, {size: 12}),
                iconBtn('go-next-symbolic', () => {
                    this.month = this.month.add_months(1);
                    this.sync();
                }, {size: 12})),
            grid);
        this.actor.add_child(left);
        this.actor.add_child(right);
    }

    shown() {
        this.n.calendar.refresh();
    }

    destroy() {
        this.n.calendar.disconnect(this._sig);
        this.actor.destroy();
    }
}

/* ============================================================ Focus (pomodoro) */
export class FocusPage {
    constructor(n) {
        this.n = n;
        this.actor = box({style_class: 'dn-page', style: 'spacing: 22px;'});
        this._sig = n.timers.connect('changed', () => this.sync());
        this._tick = n.timers.connect('tick', () => this.tick());
        this._conf = n.conf.connect('changed', () => this.sync());
        this.sync();
    }

    sync() {
        const t = this.n.timers, c = this.n.conf.c;
        this.actor.remove_all_children();
        const f = t.focus;
        const phase = f?.phase ?? 'focus';
        const left = vbox({width: 330, style: 'spacing: 8px;'});
        left.add_child(box({style: 'spacing: 6px;'},
            textBtn('Focus', () => (f ? null : this._set('focus')), `dn-seg dn-focus-seg${phase === 'focus' ? ' dn-on' : ''}`),
            textBtn('Break', () => (f ? null : this._set('break')), `dn-seg dn-break-seg${phase === 'break' ? ' dn-on' : ''}`),
            spacer(),
            label(f ? `Round ${f.round}` : `${c.focusMin} / ${c.breakMin} min`, 'dn-tiny')));
        this.big = label(fmtClock(f ? t.focusLeft() : (this._pick === 'break' ? c.breakMin : c.focusMin) * 60), `dn-bignum dn-huge ${phase === 'focus' ? 'dn-focus' : 'dn-break'}`,
            {x_align: Clutter.ActorAlign.CENTER});
        left.add_child(this.big);
        if (!f) {
            // the ruler: scroll to change the length
            const which = this._pick ?? 'focus';
            const val = which === 'focus' ? c.focusMin : c.breakMin;
            const ruler = box({style_class: 'dn-ruler', reactive: true, x_align: Clutter.ActorAlign.CENTER});
            for (let m = val - 10; m <= val + 10; m += 1) {
                if (m < 1)
                    continue;
                const major = m % 5 === 0;
                ruler.add_child(vbox({style: 'width: 10px;'},
                    label(major ? String(m) : ' ', m === val ? 'dn-tick-l dn-on' : 'dn-tick-l', {x_align: Clutter.ActorAlign.CENTER}),
                    new St.Widget({style_class: `dn-tick${major ? ' dn-major' : ''}${m === val ? ' dn-on' : ''}`, x_align: Clutter.ActorAlign.CENTER})));
            }
            ruler.connect('scroll-event', (_a, ev) => {
                const dir = ev.get_scroll_direction();
                let d = 0;
                if (dir === Clutter.ScrollDirection.UP || dir === Clutter.ScrollDirection.LEFT)
                    d = -1;
                else if (dir === Clutter.ScrollDirection.DOWN || dir === Clutter.ScrollDirection.RIGHT)
                    d = 1;
                else if (dir === Clutter.ScrollDirection.SMOOTH) {
                    const [dx, dy] = ev.get_scroll_delta();
                    this._acc = (this._acc ?? 0) + dx + dy;
                    if (Math.abs(this._acc) >= 1) {
                        d = Math.sign(this._acc);
                        this._acc = 0;
                    }
                }
                if (d)
                    this._len(which, val + d);
                return Clutter.EVENT_STOP;
            });
            left.add_child(ruler);
            left.add_child(box({x_align: Clutter.ActorAlign.CENTER, style: 'spacing: 8px;'},
                iconBtn('list-remove-symbolic', () => this._len(which, val - 5), {size: 12}),
                textBtn(`Start ${which}`, () => t.startFocus(which), 'dn-pill dn-red'),
                iconBtn('list-add-symbolic', () => this._len(which, val + 5), {size: 12})));
        } else {
            left.add_child(box({x_align: Clutter.ActorAlign.CENTER, style: 'spacing: 8px;'},
                iconBtn(f.paused !== null ? 'media-playback-start-symbolic' : 'media-playback-pause-symbolic', () => t.pauseFocus(), {size: 16, cls: 'dn-ib dn-ib-big'}),
                textBtn(phase === 'focus' ? 'Skip to break' : 'Skip break', () => t.skipFocus()),
                textBtn('End', () => t.stopFocus())));
        }
        // right: this week
        const week = t.focusWeek();
        const max = Math.max(60, ...week.map(w => w[1]));
        const bars = box({style: 'spacing: 10px;', y_expand: true});
        for (const [d, m] of week) {
            bars.add_child(vbox({y_align: Clutter.ActorAlign.END},
                new St.Widget({style_class: 'dn-fbar', height: Math.max(3, Math.round(90 * m / max)), x_align: Clutter.ActorAlign.CENTER}),
                label(d, 'dn-tiny', {x_align: Clutter.ActorAlign.CENTER})));
        }
        const total = week.reduce((a, w) => a + w[1], 0);
        this.actor.add_child(left);
        this.actor.add_child(vbox({width: 200, style: 'spacing: 6px;'},
            label('THIS WEEK', 'dn-label'), label(`${Math.floor(total / 60)} h ${total % 60} m focused`, 'dn-title'), bars,
            label(`Today ${week[6][1]} min`, 'dn-tiny')));
    }

    _set(k) {
        this._pick = k;
        this.sync();
    }

    _len(which, v) {
        v = Math.max(1, Math.min(120, v));
        const path = GLib.build_filenamev([GLib.get_user_config_dir(), 'dot-ui', 'notch.json']);
        let cur = {};
        try {
            cur = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(path)[1]));
        } catch {}
        cur[which === 'focus' ? 'focusMin' : 'breakMin'] = v;
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
        GLib.file_set_contents(path, JSON.stringify(cur, null, 2));
        this.n.conf.load();
        this.sync();
    }

    tick() {
        const t = this.n.timers;
        if (t.focus && this.big)
            this.big.text = fmtClock(t.focusLeft());
    }

    destroy() {
        this.n.timers.disconnect(this._sig);
        this.n.timers.disconnect(this._tick);
        this.n.conf.disconnect(this._conf);
        this.actor.destroy();
    }
}

/* ============================================================ Teleprompter */
const VOICE_PY = GLib.build_filenamev([HOME, 'dot-ui', 'ghost', '.venv', 'bin', 'python']);
const VOICE = GLib.build_filenamev([HOME, 'dot-ui', 'ghost', 'ghost_voice.py']);

export class PrompterPage {
    constructor(n) {
        this.n = n;
        this.src = 0;
        this.mode = 'scroll';
        this.running = false;
        this.actor = vbox({style_class: 'dn-page', width: 720, style: 'spacing: 8px;'});
        this.text = new St.Label({style_class: 'dn-prompt'});
        this.text.clutter_text.line_wrap = true;
        this.text.clutter_text.line_wrap_mode = 2;
        this.text.clutter_text.use_markup = true;
        this.scroll = scrollOf(vbox({style: 'padding: 60px 10px 120px;'}, this.text), 'height: 150px;');
        this.scroll.vscrollbar_policy = St.PolicyType.EXTERNAL;
        this.count = label('', 'dn-bignum', {x_align: Clutter.ActorAlign.CENTER, visible: false});
        this.bar = box({style: 'spacing: 8px;'});
        this.actor.add_child(this.bar);
        const stage = new St.Widget({layout_manager: new Clutter.BinLayout(), x_expand: true});
        stage.add_child(this.scroll);
        stage.add_child(this.count);
        this.actor.add_child(stage);
        this._load();
        this._bar();
    }

    _script() {
        if (this.src < 3)
            return this.n.notes.pages[this.src].text.replace(/\*\*|__|~~|\*/g, '');
        return this._clipText ?? '';
    }

    _load() {
        this.words = this._script().split(/(\s+)/);
        this.pos = 0;           // word index reached
        this._render();
        this.scroll.vadjustment.value = 0;
    }

    _render() {
        let k = 0;
        const out = this.words.map(w => {
            if (/^\s+$/.test(w))
                return esc(w);
            const i = k++;
            return i < this.pos ? `<span alpha="40%">${esc(w)}</span>` : esc(w);
        }).join('');
        this.text.clutter_text.set_markup(out || '<span alpha="45%">Pick a note (or copy some text and pick Clipboard), then press Start.</span>');
    }

    _bar() {
        this.bar.remove_all_children();
        const srcs = [[0, 'Note 1'], [1, 'Note 2'], [2, 'Note 3'], [3, 'Clipboard']];
        this.bar.add_child(seg(srcs, this.src, k => {
            this.src = k;
            if (k === 3) {
                St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, t) => {
                    this._clipText = t ?? '';
                    this._load();
                });
            }
            this.stop();
            this._load();
            this._bar();
        }));
        this.bar.add_child(spacer());
        const voiceOk = GLib.file_test(VOICE_PY, GLib.FileTest.EXISTS);
        this.bar.add_child(seg(voiceOk ? [['scroll', 'Scroll'], ['voice', 'Follow my voice']] : [['scroll', 'Scroll']], this.mode, k => {
            this.stop();
            this.mode = k;
            this._bar();
        }));
        this.bar.add_child(iconBtn('list-remove-symbolic', () => this._speed(-10), {size: 12}));
        this.bar.add_child(label(`${this.n.conf.c.prompterSpeed} wpm`, 'dn-tiny'));
        this.bar.add_child(iconBtn('list-add-symbolic', () => this._speed(10), {size: 12}));
        this.bar.add_child(iconBtn('edit-undo-symbolic', () => {
            this.stop();
            this._load();
        }, {size: 13, tip: 'Back to the start'}));
        this.bar.add_child(textBtn(this.running ? 'Pause' : 'Start', () => (this.running ? this.stop() : this.start()), 'dn-pill dn-red'));
        if (this._voiceMsg)
            this.bar.add_child(label(this._voiceMsg, 'dn-tiny'));
    }

    _speed(d) {
        this.n.conf.c.prompterSpeed = Math.max(40, Math.min(300, this.n.conf.c.prompterSpeed + d));
        this._bar();
    }

    start() {
        this.running = true;
        this.n.hold('prompter', true);
        this._bar();
        let c = 3;
        this.count.visible = true;
        this.count.text = '3';
        this._cd = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            c--;
            if (c > 0) {
                this.count.text = String(c);
                return GLib.SOURCE_CONTINUE;
            }
            this._cd = 0;
            this.count.visible = false;
            if (this.mode === 'scroll')
                this._scrollGo();
            else
                this._voiceGo();
            return GLib.SOURCE_REMOVE;
        });
    }

    _scrollGo() {
        let last = GLib.get_monotonic_time();
        this._t = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
            const now = GLib.get_monotonic_time();
            const dt = (now - last) / 1e6;
            last = now;
            // words per minute -> pixels: one line holds about 9 words, a line is ~30 px
            const pxPerSec = this.n.conf.c.prompterSpeed / 60 / 9 * 30;
            const adj = this.scroll.vadjustment;
            adj.value = Math.min(adj.upper - adj.page_size, adj.value + pxPerSec * dt);
            if (adj.value >= adj.upper - adj.page_size - 1) {
                this.stop();
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _voiceGo() {
        // Ghost's offline ears (Silero + Parakeet): each phrase you say moves the script along
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE});
        try {
            this._vp = launcher.spawnv([VOICE_PY, VOICE]);
        } catch (e) {
            this._voiceMsg = 'Voice unavailable';
            this.stop();
            return;
        }
        this._voiceMsg = 'Loading voice…';
        this._bar();
        const stdin = this._vp.get_stdin_pipe();
        const out = new Gio.DataInputStream({base_stream: this._vp.get_stdout_pipe()});
        const vp = this._vp;
        const read = () => out.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
            let line;
            try {
                [line] = s.read_line_finish_utf8(res);
            } catch {
                line = null;
            }
            if (line === null || vp !== this._vp)
                return;
            try {
                const e = JSON.parse(line);
                if (e.ev === 'ready') {
                    stdin.write_all(new TextEncoder().encode('on\n'), null);
                    this._voiceMsg = 'Listening';
                    this._bar();
                } else if (e.ev === 'heard') {
                    this._follow(e.text);
                }
            } catch {}
            read();
        });
        read();
    }

    _follow(heard) {
        const norm = w => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
        const said = heard.split(/\s+/).map(norm).filter(Boolean);
        const script = this.words.filter(w => !/^\s+$/.test(w)).map(norm);
        if (!said.length)
            return;
        // find where the last spoken words sit, a little ahead of where we are
        const tail = said.slice(-3);
        let best = -1, bestScore = 0;
        for (let i = this.pos; i < Math.min(script.length, this.pos + 80); i++) {
            let sc = 0;
            for (let k = 0; k < tail.length; k++) {
                if (script[i - tail.length + 1 + k] === tail[k])
                    sc++;
            }
            if (sc > bestScore) {
                bestScore = sc;
                best = i;
            }
        }
        if (best >= 0 && bestScore >= Math.min(2, tail.length)) {
            this.pos = best + 1;
            this._render();
            const frac = this.pos / Math.max(1, script.length);
            const adj = this.scroll.vadjustment;
            adj.ease(Math.max(0, frac * (adj.upper - 60) - 40), {duration: 500, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        }
    }

    stop() {
        this.running = false;
        this._cd = clearSource(this._cd);
        this._t = clearSource(this._t);
        this.count.visible = false;
        if (this._vp) {
            try {
                this._vp.get_stdin_pipe().write_all(new TextEncoder().encode('quit\n'), null);
            } catch {}
            const vp = this._vp;
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
                vp.force_exit();
                return GLib.SOURCE_REMOVE;
            });
            this._vp = null;
            this._voiceMsg = '';
        }
        this.n.hold('prompter', false);
        this._bar();
    }

    shown() {
        if (!this.running)
            this._load();
    }

    hidden() {
        if (this.running)
            this.stop();
    }

    destroy() {
        this.stop();
        this.actor.destroy();
    }
}

/* ============================================================ Clipboard + Pocket */
export class ClipboardPage {
    constructor(n) {
        this.n = n;
        this.actor = box({style_class: 'dn-page', style: 'spacing: 18px;'});
        this._sig = n.clip.connect('changed', () => this.sync());
        this.sync();
    }

    _item(text, pinned) {
        const short = text.replace(/\s+/g, ' ').trim();
        const b = new St.Button({style_class: 'dn-clip', x_expand: true, can_focus: true,
            child: label(short.length > 90 ? `${short.slice(0, 89)}…` : short, 'dn-clip-t', {x_expand: true})});
        b.connect('clicked', () => {
            this.n.clip.copy(text);
            b.child.text = 'Copied ✓';
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 900, () => {
                this.sync();
                return GLib.SOURCE_REMOVE;
            });
        });
        return box({style: 'spacing: 4px;'}, b,
            iconBtn(pinned ? 'starred-symbolic' : 'non-starred-symbolic', () => (pinned ? this.n.clip.unpin(text) : this.n.clip.pin(text)),
                {size: 12, cls: `dn-star${pinned ? ' dn-on' : ''}`, tip: pinned ? 'Take out of Pocket' : 'Keep in Pocket'}));
    }

    sync() {
        this.actor.remove_all_children();
        const c = this.n.clip;
        const hist = vbox({style: 'spacing: 3px;'});
        if (!this.n.conf.c.clipboard)
            hist.add_child(label('Clipboard history is off (DOT-UI › Notch)', 'dn-dim'));
        else if (!c.history.length)
            hist.add_child(label('Copy something: it shows up here', 'dn-dim'));
        c.history.forEach(h => hist.add_child(this._item(h.text, c.pocket.some(p => p.text === h.text))));
        const pocket = vbox({style: 'spacing: 3px;'});
        if (!c.pocket.length)
            pocket.add_child(label('Star a clip to keep it here', 'dn-dim'));
        c.pocket.forEach(p => pocket.add_child(this._item(p.text, true)));
        this.actor.add_child(vbox({width: 400, style: 'spacing: 6px;'},
            box({}, label('CLIPBOARD', 'dn-label', {x_expand: true}), label('kept until you log out', 'dn-tiny'),
                c.history.length ? textBtn('Clear', () => c.clear(), 'dn-link') : null),
            scrollOf(hist, 'max-height: 170px;')));
        this.actor.add_child(vbox({width: 300, style: 'spacing: 6px;'},
            box({}, label('POCKET', 'dn-label', {x_expand: true}), label('kept', 'dn-tiny')),
            scrollOf(pocket, 'max-height: 170px;')));
    }

    destroy() {
        this.n.clip.disconnect(this._sig);
        this.actor.destroy();
    }
}

/* ============================================================ Terminal (quick commands) */
const IDLE_WIPE_S = Number(GLib.getenv('DOTUI_TERM_IDLE_S')) || 300;
export class TerminalPage {
    constructor(n) {
        this.n = n;
        this.hist = [];
        this.hi = -1;
        this.actor = vbox({style_class: 'dn-page', width: 720, style: 'spacing: 6px;'});
        this.out = new St.Label({style_class: 'dn-term-out', text: ''});
        this.out.clutter_text.line_wrap = true;
        this.out.clutter_text.line_wrap_mode = 2;
        // no "…" ellipsis: with it the label's minimum height is one line and the scroll view sizes the content
        // to that, so it never scrolls and long output stayed stuck on the first commands
        this.out.clutter_text.ellipsize = 0;     // Pango.EllipsizeMode.NONE
        this.scroll = scrollOf(this.out);
        this.scroll.add_style_class_name('dn-term-scroll');
        this.scroll.overlay_scrollbars = false;   // a real slider once the output is taller than the box
        this.scroll.height = 70;     // grows with the output (see _fit)
        this.scroll.visible = false; // nothing to show before the first command
        // follow the newest line: the box grows after the text is set, so scroll when the size really changes;
        // scrolling up to read stops following, scrolling back to the bottom (or a new command) resumes it
        this._follow = true;
        const adj = this.scroll.vadjustment;
        const bottom = () => {
            if (this._follow)
                adj.value = adj.upper - adj.page_size;
        };
        adj.connect('notify::upper', bottom);
        adj.connect('notify::page-size', bottom);
        adj.connect('notify::value', () => {
            this._follow = adj.value >= adj.upper - adj.page_size - 4;
        });
        this.entry = new St.Entry({style_class: 'dn-term-entry', hint_text: '$  type a command, Enter to run (runs in your home folder)', can_focus: true, x_expand: true});
        this.entry.connect('button-press-event', () => {
            n.grabKeys(this.entry);
            return Clutter.EVENT_PROPAGATE;
        });
        this.entry.clutter_text.connect('activate', () => this.run(this.entry.text));
        this.entry.clutter_text.connect('text-changed', () => this._idle());
        this.entry.clutter_text.connect('key-press-event', (_a, ev) => {
            const k = ev.get_key_symbol();
            if (k === Clutter.KEY_Up || k === Clutter.KEY_Down) {
                if (!this.hist.length)
                    return Clutter.EVENT_STOP;
                this.hi = Math.max(0, Math.min(this.hist.length - 1, this.hi + (k === Clutter.KEY_Up ? 1 : -1)));
                this.entry.text = this.hist[this.hi];
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this.stopBtn = textBtn('Stop', () => this.kill(), 'dn-pill dn-red');
        this.stopBtn.visible = false;
        this.actor.add_child(this.scroll);
        this.actor.add_child(box({style: 'spacing: 6px;'}, this.entry, this.stopBtn,
            iconBtn('utilities-terminal-symbolic', () => {
                n.close();
                launchApp('org.gnome.Ptyxis.desktop') || launchApp('org.gnome.Terminal.desktop');
            }, {size: 14, tip: 'Open the full terminal'})));
        this.buf = '';
    }

    /** the output area is as tall as the output, from compact up to 320px; past that it scrolls */
    _fit() {
        this.scroll.visible = this.buf.length > 0;
        const w = this.scroll.width > 50 ? this.scroll.width : 700;
        const [, h] = this.out.get_preferred_height(w - 12);
        const want = Math.max(70, Math.min(320, Math.ceil(h) + 8));
        if (Math.abs(this.scroll.height - want) > 1)
            this.scroll.height = want;
    }

    _append(t) {
        this.buf = (this.buf + t).slice(-20000);
        this.out.text = this.buf;
        this._idle();
        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._fit();
            const a = this.scroll.vadjustment;
            if (this._follow)
                a.value = a.upper - a.page_size;
            return GLib.SOURCE_REMOVE;
        });
    }

    /** a quick terminal: after 5 idle minutes everything in it is wiped (output, history, the half-typed line) */
    _idle() {
        if (this._wipeId)
            GLib.source_remove(this._wipeId);
        this._wipeId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, IDLE_WIPE_S, () => {
            this._wipeId = 0;
            if (this.proc) {          // still running: wait for it
                this._idle();
                return GLib.SOURCE_REMOVE;
            }
            this.clear(true);
            return GLib.SOURCE_REMOVE;
        });
    }

    clear(all = false) {
        this.buf = '';
        this.out.text = '';
        this._follow = true;
        if (all) {
            this.hist = [];
            this.hi = -1;
            this.entry.text = '';
        }
        this._fit();
    }

    run(cmd) {
        cmd = cmd.trim();
        if (!cmd || this.proc)
            return;
        if (cmd === 'clear' || cmd === 'cls') {
            this.entry.text = '';
            this.clear();
            return;
        }
        this._follow = true;
        this.hist.unshift(cmd);
        this.hi = -1;
        this.entry.text = '';
        this._append(`$ ${cmd}\n`);
        try {
            const l = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE | Gio.SubprocessFlags.STDIN_PIPE});
            l.set_cwd(HOME);
            l.setenv('TERM', 'dumb', true);
            this.proc = l.spawnv(['bash', '-lc', cmd]);
            this.proc.get_stdin_pipe().close(null);
        } catch (e) {
            this._append(`${e.message}\n`);
            return;
        }
        this.stopBtn.visible = true;
        this.n.hold('terminal', true);
        const proc = this.proc;
        const stream = proc.get_stdout_pipe();
        const read = () => stream.read_bytes_async(4096, GLib.PRIORITY_DEFAULT, null, (s, res) => {
            let b;
            try {
                b = s.read_bytes_finish(res);
            } catch {
                b = null;
            }
            if (!b || b.get_size() === 0) {
                proc.wait_async(null, () => {
                    const code = proc.get_if_exited() ? proc.get_exit_status() : 'stopped';
                    this._append(code === 0 ? '' : `[exit ${code}]\n`);
                    if (this.proc === proc)
                        this.proc = null;
                    this.stopBtn.visible = false;
                    this.n.hold('terminal', false);
                });
                return;
            }
            this._append(new TextDecoder().decode(b.toArray()));
            read();
        });
        read();
    }

    kill() {
        this.proc?.send_signal(15);
    }

    destroy() {
        this.kill();
        if (this._wipeId)
            GLib.source_remove(this._wipeId);
        this._wipeId = 0;
        this.actor.destroy();
    }
}

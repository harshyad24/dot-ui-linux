// dot-ui notch: ONE notch for everything. Closed it shows the clock (and music / timer ears),
// live activities peek out of it, hovering opens it into the Nook and its tabs, and Ghost (the AI)
// borrows it while awake. Replaces Cartouche's island and Ghost's own shape.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';

import {Conf, box, vbox, label, icon, later, clearSource, HELPER, fmtClock, fileUri} from './util.js';
import {Media, Timers, Todo, Notes, Tray, Clip, Battery, Bluetooth, Camera, Downloads, Calendar, Cpu} from './services.js';
import {Pages} from './pages.js';
import {Live} from './live.js';
import {NotchDBus} from './dbus.js';

const SH = 14;              // shoulder size: the inverse curve where the notch meets the top edge
let INSTANCE = null;

/** The running notch, or null (Ghost and Quick Share use it). */
export function notch() {
    return INSTANCE;
}

function shoulder(side) {
    const a = new St.DrawingArea({width: SH, height: SH});
    a._fill = [0, 0, 0, 1];
    a.connect('repaint', area => {
        const cr = area.get_context();
        cr.setSourceRGBA(...a._fill);
        if (side < 0) {
            cr.moveTo(0, 0); cr.lineTo(SH, 0); cr.lineTo(SH, SH); cr.arcNegative(0, SH, SH, 0, -Math.PI / 2);
        } else {
            cr.moveTo(SH, 0); cr.lineTo(0, 0); cr.lineTo(0, SH); cr.arc(SH, SH, SH, Math.PI, 1.5 * Math.PI);
        }
        cr.closePath();
        cr.fill();
        cr.$dispose();
    });
    return a;
}

/** Little animated equaliser bars for the closed notch while music plays. */
function bars() {
    const a = new St.DrawingArea({width: 18, height: 14, y_align: Clutter.ActorAlign.CENTER});
    a._playing = false;
    a.connect('repaint', area => {
        const cr = area.get_context();
        const t = GLib.get_monotonic_time() / 1e6;
        cr.setSourceRGBA(1, 1, 1, 0.9);
        for (let i = 0; i < 4; i++) {
            const h = a._playing ? 3 + 9 * Math.abs(Math.sin(t * (2.1 + i * 0.7) + i)) : 3;
            cr.rectangle(i * 4.5 + 0.5, 14 - h, 2.6, h);
        }
        cr.fill();
        cr.$dispose();
    });
    return a;
}

export class Notch {
    constructor() {
        INSTANCE = this;
        this.conf = new Conf();
        this.mode = 'closed';               // closed | peek | open | ghost
        this._holds = new Set();            // reasons to stay open (typing, drop, menu…)
        this._ghost = null;

        // services
        this.media = new Media();
        this.timers = new Timers(this.conf);
        this.todo = new Todo();
        this.notes = new Notes();
        this.tray = new Tray();
        this.clip = new Clip(this.conf);
        this.battery = new Battery();
        this.bt = new Bluetooth();
        this.camera = new Camera();
        this.downloads = new Downloads();
        this.calendar = new Calendar();
        this.cpu = new Cpu();

        this._build();
        this.pages = new Pages(this);
        this.live = new Live(this);
        this._wire();
        this._dbus = new NotchDBus(this);
        this._applyConf();
        this.relayout(false);
    }

    /* ------------------------------------------------------------ actors */
    _build() {
        this.actor = new St.Widget({name: 'dotui-notch', reactive: true, track_hover: true, layout_manager: new Clutter.FixedLayout()});
        this.body = new St.Widget({style_class: 'dn-body', clip_to_allocation: true, reactive: true,
            layout_manager: new Clutter.BinLayout()});
        this.shL = shoulder(-1);
        this.shR = shoulder(1);
        this.actor.add_child(this.shL);
        this.actor.add_child(this.body);
        this.actor.add_child(this.shR);

        // closed: [left ear] clock [right ear]
        this.closed = box({style_class: 'dn-closed', x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.START});
        this.earL = box({style_class: 'dn-ear', y_align: Clutter.ActorAlign.CENTER});
        this.earR = box({style_class: 'dn-ear', y_align: Clutter.ActorAlign.CENTER});
        this.clockL = label('', 'dn-clock', {x_align: Clutter.ActorAlign.CENTER, x_expand: true});
        this.dot = new St.Widget({style_class: 'dn-unread', y_align: Clutter.ActorAlign.CENTER, visible: false});
        this.art = new St.Bin({style_class: 'dn-ear-art', y_align: Clutter.ActorAlign.CENTER});
        this.bars = bars();
        this.closed.add_child(this.earL);
        this.closed.add_child(this.clockL);
        this.closed.add_child(this.dot);
        this.closed.add_child(this.earR);

        this.peekBin = new St.Bin({x_align: Clutter.ActorAlign.FILL, y_align: Clutter.ActorAlign.START, visible: false});
        this.openBox = vbox({style_class: 'dn-open', visible: false, x_align: Clutter.ActorAlign.FILL, y_align: Clutter.ActorAlign.START});
        try {
            this.openBox.connect('queue-relayout', () => this._contentChanged());
        } catch {
            this.openBox.connect('notify::allocation', () => this._contentChanged());
        }
        this.ghostBin = new St.Bin({x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.START, visible: false});
        for (const c of [this.closed, this.peekBin, this.openBox, this.ghostBin])
            this.body.add_child(c);

        Main.layoutManager.addChrome(this.actor, {trackFullscreen: true});
        this.body.connect('notify::width', () => this._place());
        this.body.connect('notify::height', () => this._place());
    }

    _wire() {
        // the top-bar clock lives in the notch; GNOME's own one hides behind it
        const dm = Main.panel.statusArea.dateMenu;
        this._dm = dm;
        if (dm) {
            this._dmOpacity = dm.opacity;
            dm.opacity = 0;
            const cd = dm._clockDisplay;
            if (cd) {
                this._clockId = cd.connect('notify::text', () => this._syncClosed());
            }
            this._unreadId = dm._indicator?.connect('notify::visible', () => this._syncClosed());
        }
        this.actor.connect('notify::hover', () => this._hover());
        this.actor.connect('button-press-event', (_a, ev) => this._press(ev));
        this.actor.connect('scroll-event', () => Clutter.EVENT_PROPAGATE);
        this._monId = Main.layoutManager.connect('monitors-changed', () => this.relayout(false));
        this._panelId = Main.panel.connect('notify::height', () => this.relayout(false));
        this.conf.connect('changed', () => this._applyConf());

        this.media.connect('changed', () => this._syncClosed());
        this.timers.connect('changed', () => this._syncClosed());
        this.timers.connect('tick', () => this._syncTick());
        this.downloads.connect('changed', () => this._syncClosed());

        // the bars dance ~30 fps only while music plays and the notch is closed
        this._barTick = 0;

        // drops from apps (Files, browser) while a drag is going on
        this._xdBegin = Main.xdndHandler.connect('drag-begin', () => this._dragBegin());
        this._xdEnd = Main.xdndHandler.connect('drag-end', () => this._dragEnd());
        this._monitor = {dragMotion: ev => this._dragMotion(ev)};
        DND.addDragMonitor(this._monitor);

        // keyboard shortcut to open/close
        this._bindKey();
    }

    _applyConf() {
        const c = this.conf.c;
        const glass = c.appearance === 'glass';
        this.body.style_class = glass ? 'dn-body dn-glass' : 'dn-body';
        if (glass && !this._blur) {
            this._blur = new Shell.BlurEffect({mode: Shell.BlurMode.BACKGROUND, brightness: 0.55, radius: 36});
            this.body.add_effect_with_name('dn-blur', this._blur);
        } else if (!glass && this._blur) {
            this.body.remove_effect_by_name('dn-blur');
            this._blur = null;
        }
        this.shL.visible = this.shR.visible = !glass;
        this.pages?.rebuild();
        this._bindKey();
        this._syncClosed();
    }

    _bindKey() {
        const accel = this.conf.c.shortcut;
        if (accel === this._accelStr)
            return;
        this._unbindKey();
        this._accelStr = accel;
        if (!accel)
            return;
        const id = global.display.grab_accelerator(accel, Meta.KeyBindingFlags.NONE);
        if (id === Meta.KeyBindingAction.NONE)
            return;
        this._accel = id;
        const name = Meta.external_binding_name_for_action(id);
        Main.wm.allowKeybinding(name, Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW);
        this._accelSig = global.display.connect('accelerator-activated', (_d, action) => {
            if (action === this._accel)
                this.toggle();
        });
    }

    _unbindKey() {
        if (this._accel) {
            global.display.ungrab_accelerator(this._accel);
            Main.wm.allowKeybinding(Meta.external_binding_name_for_action(this._accel), Shell.ActionMode.NONE);
        }
        if (this._accelSig)
            global.display.disconnect(this._accelSig);
        this._accel = this._accelSig = 0;
    }

    /* ------------------------------------------------------------ geometry */
    get panelH() {
        const h = Main.panel.height || 32;
        return Main.layoutManager.panelBox.visible ? h : 32;
    }

    _monitor0() {
        return Main.layoutManager.primaryMonitor;
    }

    _place() {
        const m = this._monitor0();
        if (!m)
            return;
        const w = this.body.width, h = this.body.height;
        this.actor.set_size(w + 2 * SH, Math.max(h, SH));
        this.actor.set_position(Math.round(m.x + (m.width - w) / 2 - SH), m.y);
        this.body.set_position(SH, 0);
        this.shL.set_position(0, 0);
        this.shR.set_position(SH + w, 0);
        this._onPlace?.forEach(f => f());
    }

    onPlace(f) {
        (this._onPlace ??= new Set()).add(f);
        return () => this._onPlace.delete(f);
    }

    /** body rectangle in stage coordinates */
    bodyRect() {
        const [x, y] = this.body.get_transformed_position();
        return {x: Math.round(x), y: Math.round(y), w: Math.round(this.body.width), h: Math.round(this.body.height)};
    }

    _targetSize() {
        const ph = this.panelH;
        const pref = a => {
            const [, nw] = a.get_preferred_width(-1);
            const [, nh] = a.get_preferred_height(nw);
            return [Math.ceil(nw), Math.ceil(nh)];
        };
        const radius = this.conf.c.appearance === 'glass' ? 18 : 22;
        let w, h;
        switch (this.mode) {
        case 'open': {
            // adaptive: every tab (and every change inside one) gets exactly the size it needs
            [w, h] = pref(this.openBox);
            w = Math.max(w, 420);
            break;
        }
        case 'peek': {
            [w, h] = pref(this.peekBin);
            w = Math.max(w, 220);
            h = Math.max(h, ph);
            break;
        }
        case 'ghost': {
            [w, h] = pref(this.ghostBin);
            w = Math.max(w, 200);
            h = Math.max(h, ph);
            break;
        }
        default: {
            this.closed.height = ph;
            [w] = pref(this.closed);
            w = Math.max(w, 150);
            h = ph;
        }
        }
        const m = this._monitor0();
        w = Math.min(w, (m?.width ?? 1920) - 40);
        h = Math.min(h, (m?.height ?? 1080) * 0.8);
        this.body.style = `border-radius: 0 0 ${this.mode === 'closed' ? 12 : radius}px ${this.mode === 'closed' ? 12 : radius}px;`;
        return [w, h];
    }

    relayout(animate = true) {
        const [w, h] = this._targetSize();
        if (this._sizeW === w && this._sizeH === h && animate)
            return;
        this._sizeW = w;
        this._sizeH = h;
        this.body.remove_transition('width');
        this.body.remove_transition('height');
        if (!animate || !this.actor.mapped) {
            this.body.set_size(w, h);
            this._place();
            return;
        }
        // shrinking can leave the pointer just outside: that alone must not close the notch
        if (this.mode === 'open')
            this._resizePtr = global.get_pointer().slice(0, 2).join(',');
        this.body.ease({width: w, height: h, duration: 320, mode: Clutter.AnimationMode.EASE_OUT_BACK});
    }

    /** the pointer has not moved since the notch last changed size (so leaving was the notch's doing, not the user's) */
    _stillSinceResize() {
        return this._resizePtr && global.get_pointer().slice(0, 2).join(',') === this._resizePtr;
    }

    /** content inside an open tab changed size (terminal output, a chosen day…): follow it */
    _contentChanged() {
        if (this.mode !== 'open' || this._fitIdle)
            return;
        this._fitIdle = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 90, () => {
            this._fitIdle = 0;
            if (this.mode === 'open')
                this.relayout();
            return GLib.SOURCE_REMOVE;
        });
    }

    /* ------------------------------------------------------------ closed view */
    _syncClosed() {
        if (!this.actor)
            return;
        const c = this.conf.c;
        const dm = this._dm;
        this.clockL.text = c.clock ? dm?._clockDisplay?.text ?? GLib.DateTime.new_now_local().format('%a %e  %H:%M') : '';
        this.clockL.visible = !!c.clock;
        this.dot.visible = !!dm?._indicator?.visible;

        this.earL.remove_all_children();
        this.earR.remove_all_children();
        const s = this.media.state();
        const t = this.timers;
        const right = [];
        const left = [];
        this.bars._playing = false;
        if (s) {
            left.push(this._artIcon(s.art, 20));
            this.bars._playing = s.playing;
            if (!t.timer && !t.focus && !t.watch)
                right.push(this.bars);
        }
        if (this.downloads.active.size) {
            const d = [...this.downloads.active.values()][0];
            left.push(icon('folder-download-symbolic', 15, 'color: #6ab0ff;'));
            if (!s)
                left.push(label(d.name.length > 14 ? `${d.name.slice(0, 13)}…` : d.name, 'dn-ear-text'));
        }
        if (this._qsEar)
            left.push(box({style: 'spacing: 4px;'}, icon('phone-symbolic', 14), label(this._qsEar, 'dn-ear-text')));
        if (t.focus) {
            this._focusL = label(fmtClock(t.focusLeft()), `dn-ear-text ${t.focus.phase === 'focus' ? 'dn-focus' : 'dn-break'}`);
            right.push(box({style: 'spacing: 4px;'}, icon(t.focus.phase === 'focus' ? 'weather-clear-night-symbolic' : 'emoji-food-symbolic', 13), this._focusL));
        } else {
            this._focusL = null;
        }
        if (t.timer) {
            this._timerL = label(fmtClock(t.timerLeft()), 'dn-ear-text dn-timer');
            right.push(box({style: 'spacing: 4px;'}, icon('alarm-symbolic', 13, 'color: #ffb347;'), this._timerL));
        } else {
            this._timerL = null;
        }
        if (t.watch) {
            this._watchL = label(fmtClock(t.watchTime()), 'dn-ear-text');
            right.push(box({style: 'spacing: 4px;'}, icon('stopwatch-symbolic', 13), this._watchL));
        } else {
            this._watchL = null;
        }
        left.forEach(a => {
            a.get_parent()?.remove_child(a);
            this.earL.add_child(a);
        });
        right.forEach(a => {
            a.get_parent()?.remove_child(a);
            this.earR.add_child(a);
        });
        this.earL.visible = left.length > 0;
        this.earR.visible = right.length > 0;
        this._syncBars();
        if (this.mode === 'closed')
            this.relayout();
    }

    _syncTick() {
        const t = this.timers;
        if (this._timerL && t.timer)
            this._timerL.text = fmtClock(t.timerLeft());
        if (this._focusL && t.focus)
            this._focusL.text = fmtClock(t.focusLeft());
        if (this._watchL && t.watch)
            this._watchL.text = fmtClock(t.watchTime());
        if (!!this._timerL !== !!t.timer || !!this._focusL !== !!t.focus)
            this._syncClosed();
    }

    _syncBars() {
        const want = this.mode === 'closed' && this.bars._playing && this.bars.get_parent() === this.earR;
        if (want && !this._barTick) {
            this._barTick = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 40, () => {
                this.bars.queue_repaint();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!want && this._barTick) {
            this._barTick = clearSource(this._barTick);
            this.bars.queue_repaint();
        }
    }

    _artIcon(path, size, radius = 5) {
        if (path) {
            return new St.Widget({style: `width: ${size}px; height: ${size}px; border-radius: ${radius}px; background-image: url("${fileUri(path)}"); background-size: cover;`,
                y_align: Clutter.ActorAlign.CENTER});
        }
        return new St.Bin({style: `width: ${size}px; height: ${size}px; border-radius: ${radius}px; background-color: #2a2a2a;`,
            child: icon('audio-x-generic-symbolic', Math.round(size * 0.55)), y_align: Clutter.ActorAlign.CENTER});
    }

    setQuickShareEar(text) {
        this._qsEar = text;
        this._syncClosed();
    }

    /* ------------------------------------------------------------ states */
    _show(which) {
        this.closed.visible = which === 'closed';
        this.peekBin.visible = which === 'peek';
        this.openBox.visible = which === 'open';
        this.ghostBin.visible = which === 'ghost';
        for (const a of [this.closed, this.peekBin, this.openBox, this.ghostBin]) {
            if (a.visible) {
                a.opacity = 0;
                a.ease({opacity: 255, duration: 220, delay: 60, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            }
        }
    }

    _setMode(m) {
        if (this.mode === m)
            return;
        const was = this.mode;
        this.mode = m;
        if (m !== 'open')
            this._resizePtr = null;
        if (was === 'open')
            this.pages.hidden();
        this._show(m);
        if (m === 'open')
            this.pages.shown();
        this._syncBars();
        this.relayout();
        if (m === 'closed' || m === 'peek')
            this.live.resume();
    }

    open(tab = null) {
        if (this.mode === 'ghost')
            return;
        this._clearTimers();
        if (tab)
            this.pages.select(tab);
        this.live.pause();
        this._setMode('open');
    }

    close() {
        this._clearTimers();
        if (this.mode !== 'open')
            return;
        this.releaseKeys();
        this._holds.clear();
        this._setMode('closed');
        this.live.resume();
    }

    toggle() {
        if (this.mode === 'open')
            this.close();
        else
            this.open();
    }

    hold(reason, on) {
        if (on)
            this._holds.add(reason);
        else
            this._holds.delete(reason);
        if (!on && !this._holds.size && this.mode === 'open' && this.conf.c.open === 'hover') {
            if (this._pointerInside())
                this._watchLeave();
            else
                this._scheduleClose();
        }
    }

    /** after a drag or a keyboard grab hover is unreliable: watch the pointer until it leaves */
    _watchLeave() {
        this._leaveT = clearSource(this._leaveT);
        this._leaveT = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            if (this.mode !== 'open' || this._holds.size) {
                this._leaveT = 0;
                return GLib.SOURCE_REMOVE;
            }
            if (!this._pointerInside() && !this._stillSinceResize()) {
                this._leaveT = 0;
                this._scheduleClose();
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    /** a peek (live activity) wants the notch; returns false if busy */
    showPeek(actor) {
        if (this.mode === 'open' || this.mode === 'ghost')
            return false;
        this.peekBin.set_child(actor);
        if (this.mode === 'peek') {
            actor.opacity = 0;
            actor.ease({opacity: 255, duration: 200, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            this.relayout();
        } else {
            this._setMode('peek');
        }
        return true;
    }

    endPeek() {
        if (this.mode !== 'peek')
            return;
        this._setMode('closed');
        later(10, () => {
            if (this.mode !== 'peek')
                this.peekBin.set_child(null);
        });
    }

    _clearTimers() {
        this._openT = clearSource(this._openT);
        this._closeT = clearSource(this._closeT);
        this._leaveT = clearSource(this._leaveT);
    }

    _hover() {
        const c = this.conf.c;
        if (this.actor.hover) {
            this._closeT = clearSource(this._closeT);
            if ((this.mode === 'closed' || this.mode === 'peek') && c.open === 'hover' && !this._dragging && !this.live.sticky()) {
                this._openT = clearSource(this._openT);
                this._openT = GLib.timeout_add(GLib.PRIORITY_DEFAULT, c.hoverDelay, () => {
                    this._openT = 0;
                    if (this.actor.hover)
                        this.open();
                    return GLib.SOURCE_REMOVE;
                });
            }
        } else {
            this._openT = clearSource(this._openT);
            if (this.mode === 'open' && c.open === 'hover' && !this._holds.size)
                this._scheduleClose();
        }
    }

    _scheduleClose() {
        this._closeT = clearSource(this._closeT);
        this._closeT = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 380, () => {
            this._closeT = 0;
            if (this._holds.size || this._pointerInside())
                return GLib.SOURCE_REMOVE;
            if (this._stillSinceResize())
                this._watchLeave();     // the notch shrank away from a resting pointer: wait for a real move
            else
                this.close();
            return GLib.SOURCE_REMOVE;
        });
    }

    /** hover can be stale right after a keyboard grab ends: ask where the pointer really is */
    _pointerInside() {
        const [x, y] = global.get_pointer();
        const r = this.bodyRect();
        return x >= r.x - SH && x <= r.x + r.w + SH && y >= r.y && y <= r.y + r.h;
    }

    _press(ev) {
        const b = ev.get_button();
        if (this.mode === 'ghost')
            return Clutter.EVENT_PROPAGATE;
        // a button inside (Allow, Join, +1 min…) handles its own click: stopping the event here would cancel it
        for (let a = global.stage.get_event_actor(ev); a && a !== this.actor; a = a.get_parent()) {
            if (a instanceof St.Button)
                return Clutter.EVENT_PROPAGATE;
        }
        if (this.mode === 'closed' || this.mode === 'peek') {
            if (b === 3) {
                this.openDateMenu();
                return Clutter.EVENT_STOP;
            }
            if (b === 2) {
                this.media.playPause();
                return Clutter.EVENT_STOP;
            }
            if (this.mode === 'peek' && this.live.click())
                return Clutter.EVENT_STOP;
            this.open();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    openDateMenu() {
        this.close();
        this._dm?.menu?.toggle();
    }

    /* ------------------------------------------------------------ keyboard (typing in notes, to-do…) */
    /** Give the keyboard to an entry inside the notch. Let go on Escape, a click outside, or 60 s idle. */
    grabKeys(entry) {
        if (!this._grab) {
            this._grab = Main.pushModal(this.actor, {actionMode: Shell.ActionMode.POPUP});
            this._capId = this.actor.connect('captured-event', (_a, ev) => {
                const t = ev.type();
                if (t === Clutter.EventType.KEY_PRESS) {
                    this._armIdle();
                    if (ev.get_key_symbol() === Clutter.KEY_Escape) {
                        this.releaseKeys();
                        return Clutter.EVENT_STOP;
                    }
                } else if (t === Clutter.EventType.BUTTON_PRESS || t === Clutter.EventType.TOUCH_BEGIN) {
                    const [x, y] = ev.get_coords();
                    const [ax, ay] = this.body.get_transformed_position();
                    if (x < ax || y < ay || x > ax + this.body.width || y > ay + this.body.height) {
                        this.releaseKeys();
                        if (this.conf.c.open === 'hover' || this.mode === 'open')
                            this.close();
                        return Clutter.EVENT_PROPAGATE;
                    }
                }
                return Clutter.EVENT_PROPAGATE;
            });
            this.hold('keys', true);
        }
        this._armIdle();
        entry.grab_key_focus();
    }

    _armIdle() {
        this._idleT = clearSource(this._idleT);
        this._idleT = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 60, () => {
            this._idleT = 0;
            this.releaseKeys();
            return GLib.SOURCE_REMOVE;
        });
    }

    releaseKeys() {
        this._idleT = clearSource(this._idleT);
        if (this._capId) {
            this.actor.disconnect(this._capId);
            this._capId = 0;
        }
        if (this._grab) {
            try {
                Main.popModal(this._grab);
            } catch (e) {
                logError(e, 'dot-ui notch popModal');
            }
            this._grab = null;
            global.stage.set_key_focus(null);
            this.pages?.keysReleased();
            this.hold('keys', false);
        }
    }

    /* ------------------------------------------------------------ Ghost borrows the notch */
    hostGhost(view) {
        this._ghost = view;
        if (this.mode === 'open')
            this.close();
        this.live.pause();
        view.get_parent()?.remove_child(view);
        this.ghostBin.set_child(view);
        this._setMode('ghost');
        this.actor.track_hover = false;
    }

    releaseGhost(view) {
        if (this._ghost !== view)
            return;
        this._ghost = null;
        this.ghostBin.set_child(null);
        this.actor.track_hover = true;
        this._setMode('closed');
        this._syncClosed();
        this.live.resume();
    }

    /** Ghost calls this every frame: keep the notch fitted to its view */
    fitGhost() {
        if (this.mode === 'ghost')
            this.relayout();
    }

    /* ------------------------------------------------------------ drops from apps */
    _dragBegin() {
        this._dragging = true;
        this._dropOpen = false;
        this._startDropWin();
    }

    _dragMotion(ev) {
        if (!this._dragging || ev.source !== Main.xdndHandler)
            return DND.DragMotionResult.CONTINUE;
        const r = this.bodyRect();
        const near = ev.y < Math.max(r.h, this.panelH) + 70 && ev.x > r.x - 260 && ev.x < r.x + r.w + 260;
        if (near && !this._dropOpen && this.mode !== 'ghost') {
            this._dropOpen = true;
            this.hold('drop', true);
            this.open('tray');
            this.pages.dropMode(true);
            // let the pointer reach the drop window under the notch
            this.actor.reactive = false;
            this.body.reactive = false;
            later(340, () => this._placeDropWin());
        }
        return DND.DragMotionResult.CONTINUE;
    }

    _dragEnd() {
        this._dragging = false;
        later(400, () => {
            this.actor.reactive = true;
            this.body.reactive = true;
            if (this._dropOpen) {
                this._dropOpen = false;
                this.pages.dropMode(false);
                this.hold('drop', false);
            }
            this._parkDropWin();
        });
        clearSource(this._dropQuit);
        this._dropQuit = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 20, () => {
            this._dropQuit = 0;
            this._stopDropWin();
            return GLib.SOURCE_REMOVE;
        });
    }

    _startDropWin() {
        clearSource(this._dropQuit);
        this._dropQuit = 0;
        if (this._drop)
            return;
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDIN_PIPE});
        const m = this._monitor0();
        launcher.setenv('W', String(Math.round(m.width * 0.5)), true);
        launcher.setenv('H', '200', true);
        let client, proc;
        try {
            client = Meta.WaylandClient.new_subprocess(global.context, launcher, ['python3', HELPER, 'dropwin']);
            proc = client.get_subprocess();
        } catch (e) {
            logError(e, 'dot-ui notch drop window');
            return;
        }
        const d = this._drop = {client, proc, win: null};
        d.stdin = proc.get_stdin_pipe();
        d.out = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
        const read = () => d.out.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
            let line;
            try {
                [line] = s.read_line_finish_utf8(res);
            } catch {
                line = null;
            }
            if (line === null) {
                if (this._drop === d)
                    this._drop = null;
                return;
            }
            try {
                this._dropEvent(JSON.parse(line));
            } catch {}
            read();
        });
        read();
        d.winId = global.display.connect('window-created', (_d, win) => {
            if (!client.owns_window(win))
                return;
            if (win.hide_from_window_list)
                win.hide_from_window_list();
            else
                client.hide_from_window_list?.(win);
            // above/sticky only hold once the window is on screen
            let done = false;
            const ready = () => {
                if (done)
                    return;
                done = true;
                d.win = win;
                win.make_above();
                win.stick();
                if (this._dropOpen)
                    this._placeDropWin();
                else
                    this._parkDropWin();
            };
            win.connect('shown', ready);
            later(400, ready);
        });
    }

    _placeDropWin() {
        const w = this._drop?.win;
        if (!w || !this._dropOpen)
            return;
        const r = this.bodyRect();
        const top = this.panelH + 2;
        w.move_resize_frame(false, r.x, top, r.w, Math.max(40, r.h - top));
    }

    _parkDropWin() {
        const w = this._drop?.win;
        const m = this._monitor0();
        if (w && m)
            w.move_resize_frame(false, m.x + m.width - 2, m.y + m.height - 2, 1, 1);
    }

    _stopDropWin() {
        const d = this._drop;
        this._drop = null;
        if (!d)
            return;
        global.display.disconnect(d.winId);
        try {
            d.stdin.write_all(new TextEncoder().encode('quit\n'), null);
        } catch {}
        later(1500, () => d.proc.force_exit());
    }

    _dropEvent(e) {
        if (e.ev === 'drop') {
            const r = this.bodyRect();
            const absX = r.x + e.x;
            this.pages.dropped(e.files ?? [], e.text ?? null, absX);
        } else if (e.ev === 'over') {
            const r = this.bodyRect();
            this.pages.dropHover(r.x + e.x);
        }
    }

    /* ------------------------------------------------------------ helper windows (camera mirror) */
    /** Run a helper window under the notch. place(win) positions it. Returns {stop()}. */
    helperWindow(cmd, place, onEvent) {
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDIN_PIPE});
        let client;
        try {
            client = Meta.WaylandClient.new_subprocess(global.context, launcher, ['python3', HELPER, cmd]);
        } catch (e) {
            logError(e);
            return null;
        }
        const proc = client.get_subprocess();
        const h = {win: null};
        const out = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
        const read = () => out.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
            let line;
            try {
                [line] = s.read_line_finish_utf8(res);
            } catch {
                line = null;
            }
            if (line === null) {
                onEvent?.({ev: 'exit'});
                return;
            }
            try {
                onEvent?.(JSON.parse(line));
            } catch {}
            read();
        });
        read();
        const wid = global.display.connect('window-created', (_d, win) => {
            if (!client.owns_window(win))
                return;
            h.win = win;
            if (win.hide_from_window_list)
                win.hide_from_window_list();
            else
                client.hide_from_window_list?.(win);
            let done = false;
            const f = () => {
                if (done)
                    return;
                done = true;
                win.make_above();
                win.stick();
                place(win);
                // once more after the app settled its size (it may move itself on first show)
                later(350, () => place(win));
            };
            win.connect('shown', f);
            later(400, f);
        });
        h.stop = () => {
            global.display.disconnect(wid);
            try {
                proc.get_stdin_pipe().write_all(new TextEncoder().encode('quit\n'), null);
            } catch {}
            later(1500, () => proc.force_exit());
        };
        return h;
    }

    /* ------------------------------------------------------------ teardown */
    destroy() {
        INSTANCE = null;
        this._clearTimers();
        this._fitIdle = clearSource(this._fitIdle);
        this.releaseKeys();
        this._barTick = clearSource(this._barTick);
        this._idleT = clearSource(this._idleT);
        this._stopDropWin();
        clearSource(this._dropQuit);
        DND.removeDragMonitor(this._monitor);
        Main.xdndHandler.disconnect(this._xdBegin);
        Main.xdndHandler.disconnect(this._xdEnd);
        Main.layoutManager.disconnect(this._monId);
        Main.panel.disconnect(this._panelId);
        this._unbindKey();
        if (this._dm) {
            this._dm.opacity = this._dmOpacity ?? 255;
            if (this._clockId)
                this._dm._clockDisplay?.disconnect(this._clockId);
            if (this._unreadId)
                this._dm._indicator?.disconnect(this._unreadId);
        }
        this._dbus?.destroy();
        this.live?.destroy();
        this.pages?.destroy();
        for (const s of [this.media, this.timers, this.todo, this.notes, this.clip, this.battery, this.bt, this.camera, this.downloads, this.calendar, this.cpu])
            s?.destroy?.();
        this.conf.destroy();
        Main.layoutManager.removeChrome(this.actor);
        this.actor.destroy();
        this.actor = null;
    }
}


// Lumi (ex-Ghost): the local AI helper. It lives in the last tab of the dot-ui notch (after Terminal). F5 (or the
// Lumi tile) wakes it and opens that tab: GPT-OSS 20B loads through ~/dot-ui/ghost/ghost_daemon.py; F5 again while the
// tab shows unloads it, freeing RAM and VRAM.
// Timers go to the notch's shared timer, so they keep running after Ghost sleeps.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {QuickMenuToggle} from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {Area, MAIN, setMood, paintFace, paintFx} from './ghostface.js';
import {Hands} from './ghostact.js';
import * as Media from './ghostmedia.js';
import {Skills} from './ghostskills.js';
import {WritingTools} from './writingtools.js';
import {OfficeAi} from './officeai.js';
import {notch} from './notch/core.js';
import {LUMI} from './notch/util.js';

const ICON = 'face-cool-symbolic';
const GHOST_DIR = GLib.build_filenamev([GLib.get_home_dir(), 'dot-ui', 'ghost']);
const CONF_PATH = GLib.build_filenamev([GLib.get_user_config_dir(), 'dot-ui', 'ghost.json']);
const IDLE_UNLOAD_S = 600;

function loadConf() {
    const def = {face: 'ball', input: 'voice', wtFloat: true, wtApps: ['org.gnome.TextEditor'], wtShortcut: '<Control><Alt>w'};
    try {
        const [, b] = GLib.file_get_contents(CONF_PATH);
        return Object.assign(def, JSON.parse(new TextDecoder().decode(b)));
    } catch {
        return def;
    }
}
function saveConf(c) {
    try {
        GLib.mkdir_with_parents(GLib.path_get_dirname(CONF_PATH), 0o755);
        GLib.file_set_contents(CONF_PATH, JSON.stringify(c, null, 2));
    } catch (e) {
        logError(e, 'DOT-UI ghost conf');
    }
}
const SITES = {youtube: 'https://www.youtube.com', google: 'https://www.google.com', gmail: 'https://mail.google.com',
    github: 'https://github.com', 'google maps': 'https://maps.google.com', maps: 'https://maps.google.com',
    wikipedia: 'https://www.wikipedia.org', reddit: 'https://www.reddit.com', amazon: 'https://www.amazon.in',
    whatsapp: 'https://web.whatsapp.com', 'whatsapp web': 'https://web.whatsapp.com', chatgpt: 'https://chatgpt.com',
    instagram: 'https://www.instagram.com', netflix: 'https://www.netflix.com', spotify: 'https://open.spotify.com'};
// what was asked and what happened, kept across wakes (for fixing things later; stays on this laptop)
// the to-do list, shared with the To-do desktop widget (nothing-widgets@local)
const TODO_FILE = GLib.build_filenamev([GLib.get_user_data_dir(), 'dot-ui', 'todo.json']);
const LOAD_TIMES = GLib.build_filenamev([GLib.get_user_cache_dir(), 'dot-ui', 'ghost-loadtimes.json']);
const JOURNAL = GLib.build_filenamev([GLib.get_user_cache_dir(), 'dot-ui', 'ghost-journal.log']);
const plain = s => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#+\s*/gm, '').replace(/`([^`]+)`/g, '$1');

/* ---------- where Lumi lives: the last tab of the dot-ui notch (notch/pages.js LumiPage) ---------- */
class Host {
    /** open the notch on Lumi's tab and keep it open while Lumi is doing something */
    attach() {
        const N = notch();
        if (!N)
            return;
        if (N.mode !== 'open' || N.pages.cur !== 'lumi')
            N.open('lumi');
        N.hold('lumi', true);
    }

    /** Lumi is idle: the notch may close again when the pointer leaves (the chat stays in the tab) */
    release() {
        notch()?.hold('lumi', false);
    }

    visible() {
        const N = notch();
        return !!N && N.mode === 'open' && N.pages.cur === 'lumi';
    }

    detach() {
        const N = notch();
        if (!N)
            return;
        N.hold('lumi', false);
        if (this.visible())
            N.close();
    }

    destroy() {
        this.detach();
    }
}

/* ---------- the tile, and Ghost itself ---------- */
export const GhostToggle = GObject.registerClass(
class GhostToggle extends QuickMenuToggle {
    _init() {
        super._init({title: 'Lumi', subtitle: 'Asleep · F5', iconName: ICON, toggleMode: false});
        this.menu.setHeader(ICON, 'Lumi', 'Local AI · GPT-OSS 20B');
        this._conf = loadConf();
        MAIN.style = this._conf.face;
        this._state = 'off';           // off | loading | awake | sleeping
        this._proc = null;
        this._rid = 0;
        this._dead = false;

        this._buildView();
        this._host = new Host();
        this._turns = [];               // the conversation shown in the tab: [{q, a}]
        LUMI.c = this;
        // a gentle read of the model file after login, so the first F5 loads in seconds ("prewarm": false turns it off)
        this._warmId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 120, () => {
            this._warmId = 0;
            if (this._conf.prewarm !== false && this._state === 'off') {
                try {
                    Gio.Subprocess.new(['ionice', '-c3', 'nice', '-n19', 'python3', GLib.build_filenamev([GHOST_DIR, 'prewarm.py'])],
                        Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_SILENCE);
                } catch (e) {
                    logError(e, 'DOT-UI Lumi prewarm');
                }
            }
            return GLib.SOURCE_REMOVE;
        });
        this._hands = new Hands(() => this._hideActors());
        // is any player playing? (follows MPRIS play/pause signals; used to ignore lyrics on the mic)
        this._playing = false;
        const refresh = () => Media.players().then(ps => {
            this._playing = ps.some(p => p.status === 'Playing');
        }).catch(() => {});
        this._mprisSub = Gio.DBus.session.signal_subscribe(null, 'org.freedesktop.DBus.Properties', 'PropertiesChanged',
            '/org/mpris/MediaPlayer2', null, Gio.DBusSignalFlags.NONE, refresh);
        refresh();
        this._busy = false;
        this._buildMenu();
        this.connect('clicked', () => this._press());
        this._bindF5();
        this._exportDBus();
        this._wt = new WritingTools(this);
        try {
            this._office = new OfficeAi(this);     // the movable Lumi button + chat panel over LibreOffice
        } catch (e) {
            logError(e, 'lumi office');
        }
        // the DOT-UI app edits the same file: follow it
        this._confMon = Gio.File.new_for_path(CONF_PATH).monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._confMon.connect('changed', (_m, _f, _o, ev) => {
            if (ev !== Gio.FileMonitorEvent.CHANGES_DONE_HINT && ev !== Gio.FileMonitorEvent.CREATED)
                return;
            const was = this._conf.input;
            this._conf = loadConf();
            MAIN.style = this._conf.face;
            this._radioSyncs?.forEach(f => f());
            this._wt?.sync();
            if (this._tick)
                this._applyShape();
            if (was !== this._conf.input && this._state === 'awake')
                this._afterReply(0);
        });
        this.connect('destroy', () => this._teardown());
        this._sync();
    }

    /** The top-level actor that shows Ghost (the notch, or our own bin). */
    _hideActors() {
        let a = this._v.box;
        while (a.get_parent() && a.get_parent() !== Main.layoutManager.uiGroup && a.get_parent() !== global.stage)
            a = a.get_parent();
        return [a];
    }

    /* ----- view ----- */
    _buildView() {
        const V = this._v = {};
        V.box = new St.BoxLayout({vertical: true, reactive: true, x_expand: true, style: 'padding: 2px 6px 4px 4px; spacing: 8px;'});
        const row = new St.BoxLayout({style: 'spacing: 10px;'});
        V.face = new Area(58, 40, paintFace);
        V.text = new St.Label({text: 'Asleep · press F5 or Wake', y_align: Clutter.ActorAlign.CENTER, x_expand: true,
            style: 'color: white; font-size: 11.5pt; font-weight: 600;'});
        V.fx = new Area(40, 40, paintFx);
        const pill = (txt, cb, tip) => {
            const b = new St.Button({label: txt, can_focus: true, y_align: Clutter.ActorAlign.CENTER, accessible_name: tip,
                style: 'color: white; font-size: 9.5pt; padding: 4px 12px; border-radius: 99px; background-color: rgba(255,255,255,0.10);'});
            b.connect('clicked', cb);
            return b;
        };
        V.wakeBtn = pill('Wake', () => (this._state === 'off' ? this.wake(true) : this.sleep()), 'Wake or sleep Lumi');
        V.newBtn = pill('New chat', () => this._newChat(), 'Forget this conversation');
        row.add_child(V.face);
        row.add_child(V.text);
        row.add_child(V.fx);
        row.add_child(V.newBtn);
        row.add_child(V.wakeBtn);
        V.box.add_child(row);
        // the conversation: earlier turns dimmed above the answer being written now
        const inner = new St.BoxLayout({vertical: true, style: 'spacing: 8px;'});
        V.hist = new St.Label({style: 'color: rgba(255,255,255,0.55); font-size: 10pt; padding: 0 6px 0 8px;'});
        V.hist.clutter_text.line_wrap = true;
        V.hist.clutter_text.line_wrap_mode = 2;
        V.hist.clutter_text.ellipsize = 0;
        V.hist.hide();
        V.body = new St.Label({style: 'color: rgba(255,255,255,0.9); font-size: 10.5pt; padding: 0 6px 0 8px;'});
        V.body.clutter_text.line_wrap = true;
        V.body.clutter_text.line_wrap_mode = 2;
        V.body.clutter_text.ellipsize = 0;
        V.body.hide();
        inner.add_child(V.hist);
        inner.add_child(V.body);
        V.scroll = new St.ScrollView({style: 'max-height: 340px;', hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: false, child: inner});
        const adj = V.scroll.vadjustment;           // follow the newest words
        adj.connect('notify::upper', () => {
            adj.value = adj.upper - adj.page_size;
        });
        V.big = new St.Label({style: 'color: white; font-size: 30pt; font-weight: 800; padding: 0 8px; font-feature-settings: "tnum";'});
        V.entry = new St.Entry({hint_text: 'Ask Lumi…   (Enter to send · Esc to leave)', can_focus: true, x_expand: true,
            style: 'font-size: 11pt; color: white; background-color: rgba(255,255,255,0.10); border-radius: 12px; padding: 7px 12px; border: none;'});
        V.box.add_child(V.scroll);
        V.box.add_child(V.big);
        V.box.add_child(V.entry);
        V.scroll.hide();
        V.big.hide();
        V.entry.connect('button-press-event', () => {
            if (this._state === 'off')
                this.wake(false);
            if (!this._modal)
                this._openEntry();
            return Clutter.EVENT_PROPAGATE;
        });
        V.box.connect('button-press-event', () => {
            if (this._busy) {
                this._send({cmd: 'stop'});
                this._hands.release();
                this._skills?.cancelAll();      // a skill waiting on the model ends now (its answer is dropped)
                this._say('Stopping…');
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        V.entry.clutter_text.connect('activate', () => {
            const t = V.entry.text.trim();
            V.entry.text = '';
            if (t)
                this._ask(t);
            else
                this._closeEntry();
        });
        V.entry.clutter_text.connect('key-press-event', (_a, ev) => {
            if (ev.get_key_symbol() === Clutter.KEY_Escape) {
                this._closeEntry();
                this._host.release();
                notch()?.close();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    /* ----- the notch tab shows this view (notch/pages.js LumiPage) ----- */
    mountView(parent) {
        const V = this._v;
        V.box.get_parent()?.remove_child(V.box);
        parent.add_child(V.box);
        this._syncView();
    }

    unmountView(parent) {
        if (this._modal)
            this._closeEntry();
        if (this._v.box.get_parent() === parent)
            parent.remove_child(this._v.box);
    }

    tabShown(on) {
        this._tabOn = on;
        if (on && !this._tick)
            this._startTick();
        if (!on && this._state === 'off')
            this._stopTick();
    }

    _syncView() {
        const V = this._v;
        V.wakeBtn.label = this._state === 'off' ? 'Wake' : this._state === 'sleeping' ? 'Sleeping…' : 'Sleep';
        V.wakeBtn.reactive = this._state !== 'sleeping' && this._state !== 'loading';
        V.newBtn.visible = this._turns.length > 0 || V.body.visible;
        if (this._state === 'off' && !this._timer)
            this._say('Asleep · press F5 or Wake · loads in a few seconds');
        this._paintHist();
    }

    _paintHist() {
        const V = this._v;
        const old = this._turns.slice(0, -1).slice(-6);
        V.hist.visible = old.length > 0;
        V.hist.text = old.map(x => `You · ${x.q}\nLumi · ${(x.a || '…').split('\n').slice(0, 6).join('\n')}`).join('\n\n');
        const cur = this._turns[this._turns.length - 1];
        if (cur) {                                   // the question being answered now, above its answer
            V.hist.text = (V.hist.text ? V.hist.text + '\n\n' : '') + `You · ${cur.q}` + (!V.body.visible && cur.a ? `\nLumi · ${cur.a}` : '');
            V.hist.visible = true;
        }
        V.scroll.visible = V.hist.visible || V.body.visible;
    }

    _newChat() {
        this._turns = [];
        this._send({cmd: 'reset'});
        this._showBody(null);
        if (this._state === 'awake' && !this._busy)
            this._say(this._idleText());
        this._syncView();
    }

    /** a new question: the last answer goes up into the dimmed history */
    _turn(q) {
        const V = this._v;
        const prev = this._turns[this._turns.length - 1];
        if (prev && !prev.a)
            prev.a = (V.body.visible && V.body.text) || prev.said || '…';
        this._turns.push({q, a: ''});
        if (this._turns.length > 20)
            this._turns.shift();
        this._showBody(null);
        this._paintHist();
        V.newBtn.visible = true;
    }

    _say(t) {
        this._v.text.text = t;
        // remember what Lumi said for this question (a command's result), for the conversation in the tab
        const cur = this._turns?.[this._turns.length - 1];
        if (cur && !cur.a && t && !this._isIdleLine() &&
            !/^(Writing…|…|Thinking…?|Hearing you…|Stopping…|Waking up…|Loading GPT-OSS.*|Still waking up.*|Awake · loaded.*)$/.test(t))
            cur.said = t;
    }

    _idleText() {
        // while Lumi is awake it covers the notch, so a running notch timer is shown on Lumi's own line
        const t = notch()?.timers;
        const left = t?.timer ? t.timerLeft() : 0;
        if (left > 0)
            return `Timer ${this._fmt(left)}${t.timer.paused !== null ? ' (paused)' : ''} · ask below`;
        return this._conf.input === 'voice' && this._voiceOk ? 'Listening… · or type below · F5 to sleep' : 'Ask below · F5 to sleep';
    }

    _isIdleLine() {
        const t = this._v.text.text;
        return /^(Ask below|Listening… · or type below)/.test(t) || /^Timer .* · ask below$/.test(t);
    }

    // follow the notch's timer while awake: the countdown ticks on the idle line, and "Time's up" shows here
    // (the notch's own pop-up is hidden behind Lumi)
    _hookTimers() {
        const T = notch()?.timers;
        if (!T || this._timersHooked === T)
            return;
        this._unhookTimers();
        this._timersHooked = T;
        this._timerSigs = [
            T.connect('tick', () => {
                if (this._state === 'awake' && !this._busy && !this._modal && this._isIdleLine())
                    this._say(this._idleText());
            }),
            T.connect('done', (_t, e) => {
                if (this._state !== 'awake' || e?.kind !== 'timer' || this._busy)
                    return;
                setMood('surprised');           // the notch plays the chime
                this._showBody(null);
                this._say(`Time's up! · ${this._fmt(e.total)} timer`);
                this._afterReply(6000);
            }),
        ];
    }

    _unhookTimers() {
        if (this._timersHooked)
            this._timerSigs.forEach(id => this._timersHooked.disconnect(id));
        this._timersHooked = null;
        this._timerSigs = [];
    }

    _showBody(text, big = null) {
        const V = this._v;
        V.body.visible = text !== null;
        if (text !== null)
            V.body.text = text;
        V.scroll.visible = V.body.visible || V.hist.visible;
        V.big.visible = big !== null;
        if (big !== null)
            V.big.text = big;
        this._applyShape();
    }

    _applyShape() {
        // the notch tab sizes itself to the view
    }

    _show() {
        this._host.attach();
        this._startTick();
        this._syncView();
    }

    _startTick() {
        if (this._tick)
            return;
        this._tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
            if (!this._v.face.is_mapped())
                return GLib.SOURCE_CONTINUE;
            const [px, py] = global.get_pointer();
            const [cx, cy] = this._v.face.get_transformed_position();
            const dx = px - (cx + 29), dy = py - (cy + 20), d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 260);
            MAIN.gaze = [dx / d * k, dy / d * k];
            this._v.face.queue_repaint();
            this._v.fx.queue_repaint();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopTick() {
        if (this._tick)
            GLib.source_remove(this._tick);
        this._tick = 0;
    }

    _hide() {
        this._closeEntry();
        this._showBody(null);
        if (!this._tabOn)
            this._stopTick();
        this._host.detach();
        this._syncView();
    }

    /* ----- typing ----- */
    _openEntry() {
        if (this._modal)
            return;
        const V = this._v;
        this._grab = Main.pushModal(V.box, {actionMode: Shell.ActionMode.POPUP});
        this._modal = true;
        notch()?.hold('lumi-typing', true);
        V.entry.grab_key_focus();
        // During the grab every event comes to the box: a click or touch outside its edges lets go,
        // and so do 20 s without typing, so the desktop is never held.
        this._outside = V.box.connect('captured-event', (_a, ev) => {
            const t = ev.type();
            if (t === Clutter.EventType.KEY_PRESS) {
                this._armRelease();
                return Clutter.EVENT_PROPAGATE;
            }
            if (t !== Clutter.EventType.BUTTON_PRESS && t !== Clutter.EventType.TOUCH_BEGIN)
                return Clutter.EVENT_PROPAGATE;
            const [x, y] = ev.get_coords();
            const [bx, by] = V.box.get_transformed_position();
            const [bw, bh] = V.box.get_transformed_size();
            if (x < bx || y < by || x > bx + bw || y > by + bh) {
                this._closeEntry();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._armRelease();
    }

    _armRelease() {
        if (this._releaseId)
            GLib.source_remove(this._releaseId);
        this._releaseId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 20, () => {
            this._releaseId = 0;
            this._closeEntry();
            return GLib.SOURCE_REMOVE;
        });
    }

    _closeEntry() {
        const V = this._v;
        if (this._outside)
            V.box.disconnect(this._outside);
        this._outside = 0;
        if (this._releaseId)
            GLib.source_remove(this._releaseId);
        this._releaseId = 0;
        if (this._modal) {
            try {
                Main.popModal(this._grab);
            } catch (e) {
                logError(e, 'DOT-UI ghost popModal');
            }
        }
        this._modal = false;
        this._grab = null;
        notch()?.hold('lumi-typing', false);
    }

    /* ----- wake / sleep ----- */
    /** quiet: load the model in the background for Writing Tools / LibreOffice (no face in the notch, no mic) */
    wake(thenAsk = true, quiet = false) {
        if (this._state !== 'off')
            return;
        this._quiet = quiet;
        this._state = 'loading';
        this._loadStart = GLib.get_monotonic_time();
        this._voiceOk = false;
        this._voicePending = true;
        this._micBad = false;
        setMood('sleep');
        if (!quiet)
            this._show();
        this._say('Waking up…');
        this._loadT0 = GLib.get_monotonic_time();
        this._loadTick = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
            if (this._state !== 'loading')
                return GLib.SOURCE_REMOVE;
            const s = Math.round((GLib.get_monotonic_time() - this._loadT0) / 1e6);
            if (GLib.get_monotonic_time() > (this._holdLabel ?? 0) && !this._pending)
                this._say(`Loading GPT-OSS · ${s} s`);
            else if (this._pending)
                this._say(`Still waking up · ${s} s · I'll answer when ready`);
            return GLib.SOURCE_CONTINUE;
        });
        this._pending = null;
        this._startDaemon();
        this._sync();
        // typing mode: the box opens straight away (app commands run now, questions wait for the model)
        if (thenAsk && !quiet && this._conf.input === 'typing')
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
                if (this._state === 'loading')
                    this._openEntry();
                return GLib.SOURCE_REMOVE;
            });
    }

    sleep(why = 'Going to sleep · freeing memory') {
        if (this._state === 'off' || this._state === 'sleeping')
            return;
        this._state = 'sleeping';
        this._listening = false;
        this._stopTimer();          // a timer never outlives Ghost: it would keep the notch
        if (this._afterId)
            GLib.source_remove(this._afterId);
        this._afterId = 0;
        this._clearIdle();
        this._closeEntry();
        this._showBody(null);
        setMood('sleep');
        this._say(why);
        this._stopDaemon();
        this._sync();
        // the daemon reports 'unloaded'; if it never does, close anyway
        this._sleepTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 10, () => {
            this._sleepTimer = 0;
            this._asleep(null);
            return GLib.SOURCE_REMOVE;
        });
    }

    _asleep(vram) {
        if (this._state !== 'sleeping')
            return;
        if (this._sleepTimer)
            GLib.source_remove(this._sleepTimer);
        this._sleepTimer = 0;
        if (vram !== null && vram !== undefined)
            this._say(`Asleep · GPU memory back to ${vram} MB`);
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1400, () => {
            if (this._state === 'sleeping') {
                this._state = 'off';
                this._quiet = false;
                if (!this._timer)
                    this._hide();
                else
                    this._timerView();
                this._sync();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _resetIdle() {
        this._clearIdle();
        this._idle = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, IDLE_UNLOAD_S, () => {
            this._idle = 0;
            this.sleep('Unused for 10 minutes · going to sleep');
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearIdle() {
        if (this._idle)
            GLib.source_remove(this._idle);
        this._idle = 0;
    }

    /* ----- the brain process ----- */
    _startDaemon() {
        try {
            this._proc = Gio.Subprocess.new(['python3', GLib.build_filenamev([GHOST_DIR, 'ghost_daemon.py'])],
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
        } catch (e) {
            this._fail(`Could not start: ${e.message}`);
            return;
        }
        const proc = this._proc;
        this._stdin = proc.get_stdin_pipe();
        const out = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe(), close_base_stream: true});
        const read = () => out.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
            let line;
            try {
                [line] = s.read_line_finish_utf8(res);
            } catch {
                return;
            }
            if (line === null || this._dead)
                return;
            try {
                this._onEvent(JSON.parse(line));
            } catch (e) {
                logError(e, 'DOT-UI ghost event');
            }
            read();
        });
        read();
        proc.wait_async(null, () => {
            if (this._proc !== proc || this._dead)
                return;
            this._proc = null;
            if (this._state === 'sleeping')
                this._asleep(null);
            else if (this._state !== 'off')
                this._fail('The model stopped');
        });
    }

    _send(obj) {
        try {
            this._stdin?.write_all(new TextEncoder().encode(`${JSON.stringify(obj)}\n`), null);
        } catch {}
    }

    _stopDaemon() {
        const proc = this._proc;
        if (!proc)
            return;
        this._send({cmd: 'quit'});
        try {
            this._stdin?.close(null);
        } catch {}
        this._stdin = null;
        GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 12, () => {
            if (this._proc === proc || !this._dead)
                proc.force_exit();
            return GLib.SOURCE_REMOVE;
        });
    }

    _fail(msg) {
        setMood('error');
        this._say(msg);
        this._stopDaemon();
        this._proc = null;
        this._state = 'sleeping';
        this._sleepTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => {
            this._sleepTimer = 0;
            this._asleep(null);
            return GLib.SOURCE_REMOVE;
        });
        this._sync();
    }

    _onEvent(ev) {
        if (ev.ev === 'office') {
            this._office?.onDaemon(ev);
            return;
        }
        switch (ev.ev) {
        case 'ready':
            this._state = 'awake';
            this._loadStart = null;
            this._noteLoadTime(Number(ev.secs));
            setMood('waking');
            this._say(`Awake · loaded in ${ev.secs} s`);
            this._journal(`awake in ${ev.secs}s, voice ${this._voiceOk ? 'ok' : 'OFF: ' + this._voiceWhy}`);
            this._a11yIcon(false);
            this._resetIdle();
            this._sync();
            if (!this._quiet)
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
                    if (this._state === 'awake' && MAIN.mood === 'waking' && !this._quiet)
                        this._afterReply(0);
                    return GLib.SOURCE_REMOVE;
                });
            if (this._pending) {
                const t = this._pending;
                this._pending = null;
                this._toModel(t);
            }
            break;
        case 'ai_edit':                  // FLUX Kontext: the chat model is paused while the GPU edits the picture
            if (ev.id === this._rid) {
                setMood('working');
                if (ev.stage === 'start')
                    this._say('AI editing the picture · about 2–4 min…');
                else if (ev.stage === 'reload')
                    this._say('Picture done · waking Lumi again…');
                this._journal('', `  ai_edit ${ev.stage}${ev.text ? ': ' + ev.text : ''}`);
            }
            break;
        case 'mcp':
            if (ev.id === this._rid && ev.name === 'image_ai_edit')
                break;                       // the ai_edit line stays up
            if (ev.id === this._rid) {
                setMood('working');
                this._say(`Working in ${ev.server}…`);
                this._journal('', `  mcp ${ev.server}: ${ev.name}`);
            }
            break;
        case 'tool':
            this._runTool(ev);
            break;
        case 'voice':                    // arrives after 'ready': the model does not wait for the speech engine
            this._voiceOk = !!ev.ok;
            this._voiceWhy = ev.why;
            this._voicePending = false;
            if (this._state === 'awake' && !this._busy && !this._quiet && !this._modal && this._conf.input === 'voice')
                this._afterReply(0);
            break;
        case 'mic_bad':
            this._micBad = true;
            setMood('error');
            this._showBody(`The microphone is sending only noise (${ev.clipped}% maxed out). Usually something is plugged into the headphone jack, so the laptop listens to the jack instead of its built-in mic. Unplug it, use a headset that has a mic, or pick another input in Settings › Sound.`);
            this._say('Microphone problem');
            break;
        case 'mic_level':
            if (this._listening) {
                setMood('listening');
                this._say(`Tuning your mic (${Math.round(ev.vol * 100)}%)…`);
            }
            break;
        case 'hearing':
            if (this._listening && !this._micBad) {
                this._show();
                setMood('listening');
                this._say('Hearing you…');
            }
            break;
        case 'transcribing':
            if (this._listening && !this._micBad) {
                setMood('thinking');
                this._say('…');
            }
            break;
        case 'heard':
            if (ev.text)
                this._journal(`heard: “${ev.text}”${this._listening ? '' : ' (ignored, not listening)'}`);
            if (!this._listening)
                break;
            if (!ev.text) {
                this._afterReply(0);
                break;
            }
            if (!this._wakeOk(ev.text)) {
                this._journal(`  ignored while media plays: “${ev.text}”`);
                break;
            }
            this._listen(false);
            this._say(`“${ev.text}”`);
            this._holdLabel = GLib.get_monotonic_time() + 1.2e6;
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
                if (this._state === 'awake')
                    this._ask(ev.text, {voice: true});
                return GLib.SOURCE_REMOVE;
            });
            break;
        case 'gen':
        case 'gen_part':
            this._skills?.onEvent(ev);
            break;
        case 'thinking':
            if (ev.id === this._rid) {
                setMood('thinking');
                this._say('Thinking…');
            }
            break;
        case 'delta':
            if (ev.id !== this._rid)
                break;
            if (MAIN.mood !== 'generating') {
                setMood('generating');
                this._say('Writing…');
                this._answer = '';
            }
            this._answer += ev.text;
            this._showBody(plain(this._answer));
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                const adj = this._v.scroll.vadjustment;
                adj.value = adj.upper - adj.page_size;
                return GLib.SOURCE_REMOVE;
            });
            break;
        case 'done':
            if (ev.id !== this._rid)
                break;
            this._journal(`  done${ev.stopped ? ' (stopped)' : ev.needs_user ? ' (needs you)' : ''}: ${(this._answer || '').slice(0, 300)}`);
            this._busy = false;
            this._hands.release();
            this._resetIdle();
            if (ev.stopped) {
                setMood('idle');
                this._showBody(null);
                this._say('Stopped');
                this._afterReply(1500);
                break;
            }
            if (ev.needs_user) {
                setMood('asking');
                this._showBody(plain(this._answer || 'I need you here.'));
                this._say('Your turn');
                this._afterReply(7000);
                break;
            }
            setMood('idle');
            if (this._answer && this._answer.length <= 70 && !this._answer.includes('\n')) {
                // a one-line reply fits in the notch itself
                this._showBody(null);
                this._say(plain(this._answer).trim());
            } else {
                this._say(this._answer ? 'Done' : (this._didTool ? 'Done' : 'No answer'));
            }
            this._afterReply(this._answer && this._answer.length > 70 ? 6000 : 2500);
            break;
        case 'error':
            this._journal(`  ERROR: ${ev.msg}`);
            this._busy = false;
            this._hands.release();
            setMood('error');
            this._say(ev.msg ?? 'Something went wrong');
            if (this._state === 'awake')
                this._afterReply(3500);
            break;
        case 'unloaded':
            this._a11yIcon(true);
            this._asleep(ev.vram_mb);
            break;
        }
    }

    /* ----- asking: firm rules first (no model needed), the model for everything else ----- */
    _ask(text, opts = {}) {
        this._resetIdle();
        text = text.trim()
            .replace(/^(?:(?:hey|hi|ok|okay|yo)[,\s]+)?(?:lumi|loomi|loomy|lumie|lumy|ghost)[,.!\s]+/i, '')
            .replace(/[,\s]+please[.!?]*$/i, '')
            .replace(/[.!?]+$/, '')
            .trim();
        if (!text) {
            this._afterReply(0);
            return;
        }
        if (text.split(/\s+/).length <= 6 && /\b(i'?m done|i am done|go to sleep|goodbye|bye bye|bye ghost|that'?s all|unload)\b/i.test(text)) {
            this.sleep();
            return;
        }
        if (!this._quiet) {
            this._show();
            this._turn(text);
        }
        const tm = text.match(/^(?:set\s+)?(?:a\s+)?timer\s+(?:for\s+)?(\d+(?:\.\d+)?)\s*(s|sec|secs|seconds?|m|min|mins|minutes?|h|hours?)?$/i);
        if (tm) {
            const n = parseFloat(tm[1]), u = (tm[2] ?? 'm')[0].toLowerCase();
            this.startTimer(n * (u === 's' ? 1 : u === 'h' ? 3600 : 60));
            return;
        }
        if (/^(?:stop|cancel|end|clear|turn off|remove|kill)\s+(?:the\s+|my\s+|a\s+)?timer$|^timer\s+(?:off|stop)$/i.test(text)) {
            const had = notch() ? notch().timers.stopTimer() : !!this._timer;
            this._stopTimer();
            this._showBody(null);
            setMood('idle');
            this._say(had ? 'Timer stopped' : 'No timer is running');
            this._afterReply(1500);
            return;
        }
        if (/^(go to sleep|sleep|i'?m done|done|bye|unload)\.?$/i.test(text)) {
            this.sleep();
            return;
        }
        if (this._appAsk(text, !!opts.voice))
            return;
        if (this._mediaAsk(text))
            return;
        // "open settings and turn on night light": a system switch needs no app at all
        const tail = text.replace(/^(?:please\s+)?(?:open|go\s+to)\s+(?:the\s+)?(?:settings|quick\s+settings|control\s+cent(?:er|re))\s*,?\s+(?:and(?:\s+then)?|then)\s+/i, '');
        if (tail !== text && ['switch', 'brightness', 'lock', 'multi'].includes(this._rule(tail)?.[0]))
            text = tail;
        if (this._skillAsk(text))
            return;
        const direct = ['switch', 'brightness', 'lock', 'todo', 'multi'].includes(this._rule(text)?.[0]);
        if (!direct && this._state === 'awake' && this._fastStart(text))
            return;
        const rule = this._rule(text);
        if (rule) {
            const [name, args] = rule;
            if (name === 'open_app' && SITES[args.name.toLowerCase()]) {
                args.url = SITES[args.name.toLowerCase()];
                rule[0] = 'open_url';
            }
            const out = this._tool(rule[0], args);
            this._journal(text, `rule ${rule[0]} ${JSON.stringify(args)} -> ${out.ok ? 'ok' : 'FAILED'}: ${out.text}`);
            if (!out.ok && this._state === 'awake' && !['brightness', 'multi'].includes(rule[0])) {
                this._toModel(text);        // the model may know another way (another name, a website); not for the screen's brightness
                return;
            }
            setMood(out.ok ? 'idle' : 'error');
            const [head, ...rest] = out.text.split('\n');
            this._showBody(rest.length ? rest.join('\n') : null);
            this._say(head);
            this._holdLabel = GLib.get_monotonic_time() + 4e6;
            this._afterReply(rest.length ? 6000 : 2500);
            return;
        }
        if (this._state === 'loading') {
            this._pending = text;
            setMood('thinking');
            this._say("Still waking up · I'll answer when ready");
            return;
        }
        this._toModel(text);
    }

    /**
     * Compound requests: open (or switch to) the app first, then do the rest there with the normal path:
     * "open text editor and write a shopping list", "write a poem in text editor",
     * "open youtube and play lofi", "calculate 125 times 8 using the calculator".
     */
    /** Work inside apps through their MCP tool servers (files, LibreOffice, calendar, clocks, draw.io): the model
     *  gets those tools in the daemon. Plain "open <app>" stays an instant rule. */
    _appAsk(text, voice = false) {
        // LibreOffice editing is typing-only: by voice it can not tell which document, cell or paragraph is meant
        if (voice && /\b(libre ?office|writer|calc|impress|spreadsheets?|presentations?|slides?|word document|excel|powerpoint|cells?|formulas?)\b|\.(?:docx?|odt|ods|odp|xlsx?|pptx?)\b/i.test(text)) {
            this._journal(text, 'voice + LibreOffice -> refused (typing only)');
            setMood('idle');
            this._say('LibreOffice editing works by typing · not by voice');
            this._afterReply(3500);
            return true;
        }
        const APP = /\b(calendar|meetings?|appointments?|agenda|schedule|events?|alarms?|wake me|time in|time is it in|libre ?office|writer|calc|spreadsheets?|impress|presentations?|slides?|draw\.?io|diagrams?|flow ?charts?|mind ?maps?|org charts?|folders?|files?|downloads|my documents|documents folder|in documents|(?:on|to) (?:the |my )?desktop|rename|word document|excel|powerpoint|images?|photos?|pictures?|pics|screenshots?|selfies?|crop|resize|rotate|flip|(?:remove|erase|change|replace|transparent)\b.{0,20}\bbackground|background remov\w*|black and white|gr[ae]yscale|brighten|brightness|contrast|saturation|sharpen|vintage)\b|\b[\w-]+\.(?:txt|md|csv|pdf|docx?|odt|ods|odp|xlsx?|pptx?|drawio|json|png|jpe?g|webp|heic|bmp|gif)\b/i;
        if (!APP.test(text))
            return false;
        if (/brightness/i.test(text) && this._rule(text)?.[0] === 'brightness')
            return false;                     // "brightness up" is the screen: that stays an instant rule
        if (/^(?:open|launch|start|close|quit|show)\s+(?:the\s+|my\s+)?(?:files|calendar|clocks|libre ?office(?:\s+(?:writer|calc|impress))?|writer|calc|impress|draw\.?io|text editor|downloads|documents|desktop|pictures|photos|image viewer)(?:\s+app)?$/i.test(text))
            return false;                     // just opening an app: the instant rule does that
        if (/^(?:write|draft|compose)\b/i.test(text) && /\bsave (?:it )?as\b/i.test(text) && !/libre|writer|docx|odt/i.test(text))
            return false;                     // the writing skill makes text files
        this._journal(text, 'app tools (MCP) -> model');
        if (this._state === 'loading') {
            this._pending = text;
            setMood('thinking');
            this._say("Still waking up · I'll do it when ready");
            return true;
        }
        this._toModel(text);
        return true;
    }

    _fastStart(text) {
        // the rest runs once that app's window is really in front (writing needs the focus), or after 8 s anyway
        const handOff = (did, rest, wait, app = null) => {
            setMood('working');
            this._showBody(null);
            this._say(did);
            let tries = 0;
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, wait, () => {
                if (this._state !== 'awake')
                    return GLib.SOURCE_REMOVE;
                const win = app?.get_windows()[0];
                const front = !app || (win && global.display.focus_window === win);
                if (!front && ++tries < 40) {
                    if (win && tries % 5 === 1)
                        win.activate(global.get_current_time());
                    return GLib.SOURCE_CONTINUE;          // again in `wait` ms… keep it short below
                }
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, app ? 400 : 1, () => {   // let the new window settle
                    if (this._state === 'awake')
                        this._ask(rest);
                    return GLib.SOURCE_REMOVE;
                });
                return GLib.SOURCE_REMOVE;
            });
            return true;
        };
        // "<task> in/using/with <app>": the words must name the app itself ("in text editor"), not a keyword
        // ("on night light" would find Displays)
        const u = text.match(/^(.+?)\s+(?:using|in|with|on)\s+(?:the\s+|my\s+)?([\w .-]{2,30}?)(?:\s+app)?$/i);
        if (u && !SITES[u[2].toLowerCase()] && u[2].split(/\s+/).length <= 3 &&
            !/\b(?:turn|switch|put|log|sign|turned|switched)$/i.test(u[1])) {
            const app = this._findApp(u[2]);
            const nm = app?.get_name().toLowerCase() ?? '', q = u[2].toLowerCase();
            if (app && (nm.includes(q) || q.includes(nm) || q.split(/\s+/).some(w => w.length > 3 && nm.includes(w)))) {
                const running = app.get_n_windows() > 0;
                if (running)
                    app.activate();
                else
                    this._tool('open_app', {name: u[2]});
                return handOff(`${running ? 'Switching to' : 'Opening'} ${app.get_name()}`, u[1], 200, app);
            }
        }
        const m = text.match(/^(?:open|launch|start|go to)\s+(?:the\s+|my\s+)?(.+?)(?:\s+app)?\s*,?\s+(?:and(?:\s+then)?|then)\s+(.+)$/i);
        if (!m || m[1].split(/\s+/).length > 3)
            return false;
        const name = m[1].toLowerCase(), rest = m[2];
        const url = SITES[name] ?? (/^\S+\.[a-z]{2,}(\/\S*)?$/i.test(name) ? name : null);
        if (url) {
            // "open youtube and play lofi": music has its own path, no page needed first
            if (Media.playQuery(rest))
                return handOff('Opening…', rest, 10);
            const out = this._tool('open_url', {url});
            return out.ok ? handOff(out.text, rest, 3000) : false;
        }
        const app = this._findApp(name);
        if (!app)
            return false;
        const out = this._tool('open_app', {name});
        return out.ok ? handOff(out.text, rest, 200, app) : false;
    }

    _journal(...parts) {
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(JOURNAL), 0o700);
            const f = Gio.File.new_for_path(JOURNAL);
            const st = f.append_to(Gio.FileCreateFlags.PRIVATE, null);
            const now = GLib.DateTime.new_now_local().format('%Y-%m-%d %H:%M:%S');
            st.write_all(new TextEncoder().encode(`${now} [${this._conf.input}] ${parts.join(' | ')}\n`), null);
            st.close(null);
        } catch (e) {
            logError(e, 'ghost journal');
        }
    }

    /** Skills (ghostskills.js): language, writing and info jobs done directly. true = handled. */
    _skillAsk(text) {
        const job = this._skillsReady().parse(text);
        if (!job)
            return false;
        const needsModel = job.kind !== 'info';
        if (needsModel && this._state !== 'awake') {
            this._say(this._state === 'loading' ? 'Still waking up · ask again in a moment' : 'Press F5 to wake me first');
            return true;
        }
        this._listen(false);
        this._busy = needsModel;
        setMood(needsModel ? 'working' : 'thinking');
        this._showBody(null);
        const t0 = GLib.get_monotonic_time();
        this._skills.run(job, {say: t => this._say(t)}).catch(e => ({ok: false, text: `That failed: ${e.message}`})).then(out => {
            this._busy = false;
            this._journal(text, `skill ${job.kind}/${job.job ?? job.what ?? ''} ${((GLib.get_monotonic_time() - t0) / 1e6).toFixed(1)}s -> ` +
                `${out.ok ? 'ok' : 'FAILED'}: ${out.text}`);
            setMood(out.ok ? 'idle' : 'error');
            this._showBody(out.body ?? null);
            this._say(out.text);
            this._holdLabel = GLib.get_monotonic_time() + 4e6;
            this._resetIdle();
            this._afterReply(out.body ? 9000 : 3000);
        });
        return true;
    }

    /** Media requests, done like a remote control (see ghostmedia.js). true = handled. */
    _mediaAsk(text) {
        const done = out => {
            this._journal(`media: ${text} -> ${out.ok ? 'ok' : 'FAILED'}: ${out.text}`);
            setMood(out.ok ? (out.title || out.text === 'Playing' ? 'music' : 'idle') : 'error');
            this._showBody(null);
            this._say(out.text);
            this._holdLabel = GLib.get_monotonic_time() + 4e6;
            this._afterReply(3000);
        };
        const startPlaying = q => {
            this._listen(false);
            setMood('working');
            this._showBody(null);
            Media.playYouTube(q, t => this._say(t), () => this._pressPlay())
                .then(done).catch(e => done({ok: false, text: `Couldn't play: ${e.message}`}));
        };
        const ctl = Media.controlWord(text);
        if (ctl) {
            Media.players().then(ps => {
                if (ctl === 'Play' && !ps.some(p => p.status === 'Paused'))
                    startPlaying('music');               // "play the music" with nothing paused: start some
                else
                    Media.control(ctl).then(done);
            }).catch(e => done({ok: false, text: `No media player answered (${e.message})`}));
            return true;
        }
        const pq = Media.playQuery(text);
        if (!pq)
            return false;
        startPlaying(pq.query);
        return true;
    }

    /** Ghost tells apps an assistive tool is present (so they publish their controls); GNOME then shows its
     *  accessibility menu in the top bar. Hide that while Ghost is awake, give it back after. */
    _a11yIcon(show) {
        const ind = Main.panel.statusArea.a11y;
        if (!ind)
            return;
        if (show) {
            if (this._a11yHid)
                ind.container.show();
            this._a11yHid = false;
        } else if (ind.container.visible) {
            ind.container.hide();
            this._a11yHid = true;
            // GNOME may re-show it when the flag lands; hide once more
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
                if (this._a11yHid)
                    ind.container.hide();
                return GLib.SOURCE_REMOVE;
            });
        } else {
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
                if (this._state === 'awake' && ind.container.visible) {
                    ind.container.hide();
                    this._a11yHid = true;
                }
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    /** While something plays, lyrics reach the mic too: act only on control words or "Lumi, …" (Ghost still works). */
    _wakeOk(text) {
        if (!this._playing)
            return true;
        return !!Media.controlWord(text.replace(/^(?:hey |ok |okay )?(?:lumi|loomi|loomy|lumie|lumy|ghost)[,.!\s]+/i, '')) ||
            /^(?:hey |ok |okay )?(?:lumi|loomi|loomy|lumie|lumy|ghost)\b/i.test(text.trim());
    }

    async _pressPlay() {
        const w = global.get_window_actors().map(a => a.meta_window)
            .find(m => /brave|chrom|firefox|vivaldi/i.test(m.get_wm_class() ?? ''));
        if (w)
            w.activate(global.get_current_time());
        await new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => r() ?? GLib.SOURCE_REMOVE));
        await new Promise(r => this._hands.act({name: 'Hotkey', args: {keys: ['k']}}, r));
    }

    _toModel(text) {
        this._journal(`asked model: ${text}`);
        this._listen(false);
        this._busy = true;              // until 'done'/'error': a click on the notch stops it
        this._didTool = false;
        this._rid++;
        this._answer = '';
        setMood('thinking');
        this._say('Thinking…');
        this._showBody(null);
        // both brains get what the desktop widgets show right now (weather, music, system, screen time, to-do)
        const id = this._rid;
        const send = context => {
            if (id === this._rid)
                this._send({cmd: 'ask', id, text, context});
        };
        this._skillsReady().widgetFacts().then(send).catch(() => send(''));
    }

    _skillsReady() {
        this._skills ??= new Skills({
            send: o => this._send(o),
            act: a => new Promise(r => this._hands.act(a, r)),
        });
        return this._skills;
    }

    /* ----- listening (voice) ----- */
    _listen(on) {
        this._listening = on && this._state === 'awake' && this._conf.input === 'voice' && this._voiceOk;
        this._send({cmd: 'listen', on: this._listening});
    }

    /** After a reply: in voice mode go back to listening, in typing mode wait for a click. */
    _afterReply(delayMs) {
        if (this._afterId)
            GLib.source_remove(this._afterId);
        this._afterId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, Math.max(1, delayMs), () => {
            this._afterId = 0;
            if (this._state !== 'awake')
                return GLib.SOURCE_REMOVE;
            if (this._timer) {          // back to the small timer line
                this._timerMini();
                return GLib.SOURCE_REMOVE;
            }
            if (this._conf.input === 'voice' && !this._voiceOk && !this._voicePending) {
                setMood('error');
                this._showBody(null);
                this._say(`No voice yet: ${this._voiceWhy ?? 'speech engine missing'} · click to type`);
                return GLib.SOURCE_REMOVE;
            }
            setMood(this._conf.input === 'voice' ? 'listening' : 'idle');
            // the answer stays in the tab until the next question (it then moves up into the history)
            this._say(this._idleText());
            this._hookTimers();
            this._listen(true);
            const cur = this._turns[this._turns.length - 1];
            if (cur && !cur.a)
                cur.a = (this._v.body.visible && this._v.body.text) || cur.said || '';
            this._paintHist();
            if (this._releaseT)
                GLib.source_remove(this._releaseT);
            this._releaseT = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._v.body.visible ? 12000 : 1500, () => {
                this._releaseT = 0;
                if (!this._busy && !this._modal)
                    this._host.release();   // the notch closes when the pointer is away; the chat stays in the Lumi tab
                return GLib.SOURCE_REMOVE;
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    /* ----- desktop tools: used by firm rules and by the model's tool calls ----- */
    _rule(text) {
        const t = text.trim().replace(/[.!]+$/, '');
        const short = s => s.split(/\s+/).length <= 4;
        let m;
        if ((m = t.match(/^(?:please\s+)?(?:open|launch|start|run)\s+(?:the\s+|my\s+)?(.+?)(?:\s+app)?$/i)) && short(m[1]))
            return /^\S+\.[a-z]{2,}(\/\S*)?$/i.test(m[1]) ? ['open_url', {url: m[1]}] : ['open_app', {name: m[1]}];
        if ((m = t.match(/^(?:please\s+)?(?:close|quit|exit)\s+(?:the\s+|my\s+)?(.+?)(?:\s+app)?$/i)) && short(m[1]))
            return ['close_app', {name: m[1]}];
        if ((m = t.match(/^(?:set\s+(?:the\s+)?)?volume\s+(?:to\s+)?(\d{1,3})\s*%?$/i)))
            return ['set_volume', {percent: parseInt(m[1])}];
        if (/^mute$/i.test(t))
            return ['mute', {on: true}];
        if (/^unmute$/i.test(t))
            return ['mute', {on: false}];
        const td = this._todoWords(t);
        if (td)
            return ['todo', td];
        const many = this._manyWords(t);
        if (many)
            return ['multi', {list: many}];
        const sw = this._switchWords(t);
        if (sw)
            return ['switch', sw];
        const br = this._brightWords(t);
        if (br)
            return ['brightness', br];
        if (/^(?:lock(?:\s+(?:the\s+)?(?:screen|computer|pc|laptop))?|lock\s+it)$/i.test(t))
            return ['lock', {}];
        if ((m = t.match(/^(?:search(?:\s+the\s+web)?(?:\s+for)?|google|look\s+up)\s+(.+)$/i)))
            return ['web_search', {query: m[1]}];
        return null;
    }

    /** to-do list phrases -> {op: add|list|done|remove|clear, text} or null */
    _todoWords(t) {
        const LIST = String.raw`(?:my\s+|the\s+)?(?:to-?do|todo|to do|task|shopping)?\s*(?:list|to-?dos?|todos|tasks)`;
        let m;
        const TODOISH = /\b(?:to-?do|todo|to do)\b|\b(?:my|the)\s+(?:task\s+|shopping\s+)?list\b/i;
        // "add to my list: milk", "add to the to-do list buy milk"
        if ((m = t.match(new RegExp(String.raw`^(?:add|put|write(?:\s+down)?)\s+(?:to|on|in(?:to)?|in\s+to)\s+${LIST}\s*[:,-]?\s+(.+)$`, 'i'))))
            return {op: 'add', text: m[1]};
        if ((m = t.match(new RegExp(String.raw`^(?:(?:can|could|would)\s+you\s+|please\s+)?(?:add|put|write(?:\s+down)?|save|note(?:\s+down)?)\s+(.+?)\s+(?:to|on|in(?:to)?|in\s+to|onto)\s+${LIST}$`, 'i'))))
            return {op: 'add', text: m[1]};
        if ((m = t.match(/^(?:new\s+)?(?:to-?do|todo|task)\s*[:,-]\s*(.+)$/i)) ||
            (m = t.match(/^(?:add\s+(?:a\s+)?(?:to-?do|todo|task)\s*:?\s+)(.+)$/i)))
            return {op: 'add', text: m[1]};
        if ((m = t.match(/^(?:remind me to|don'?t let me forget to)\s+(.+)$/i)) &&
            !/\b(?:at|in|by|on|tomorrow|tonight|today|morning|evening|o'?clock|\d+\s*(?:am|pm|min|minutes?|hours?))\b/i.test(m[1]))
            return {op: 'add', text: m[1]};
        // any question or request to see it: "what's written in my to-do list", "can you access my to-do list", "create my to-do list"
        if (TODOISH.test(t) && !/^(?:add|put|remove|delete|take|cross|clear|clean|mark|tick|check)\b/i.test(t) &&
            /^(?:what|whats|what's|which|show|read|tell|list|open|check|access|see|view|display|give|create|make|start|do\s+i|is\s+there|are\s+there|how\s+many|(?:can|could|would)\s+you)\b/i.test(t))
            return {op: 'list'};
        if (new RegExp(String.raw`^(?:what(?:'s|\s+is|\s+are)\s+(?:on|in)\s+${LIST}|(?:show|read|tell)\s+(?:me\s+)?${LIST}|${LIST}|what\s+(?:do|should)\s+i\s+(?:have\s+to|need\s+to)\s+do(?:\s+today)?)\??$`, 'i').test(t))
            return {op: 'list'};
        if ((m = t.match(new RegExp(String.raw`^(?:remove|delete|take|cross)\s+(.+?)\s+(?:from|off)\s+${LIST}$`, 'i'))))
            return {op: 'remove', text: m[1]};
        if (new RegExp(String.raw`^(?:clear|clean)\s+(?:up\s+)?(?:the\s+|my\s+)?(?:done|completed|finished|ticked)\s*(?:items|tasks|to-?dos)?(?:\s+(?:from|on)\s+${LIST})?$`, 'i').test(t))
            return {op: 'clear'};
        if ((m = t.match(/^(?:mark|tick|check)\s+(?:off\s+)?(.+?)\s+(?:as\s+)?(?:done|complete|completed|finished|off)$/i)) ||
            (m = t.match(/^(?:tick|check|cross)\s+off\s+(.+)$/i)) ||
            (m = t.match(/^i(?:'ve|\s+have)?\s+(?:finished|completed|done|did)\s+(?:with\s+)?(.+)$/i)))
            return {op: 'done', text: m[1]};
        return null;
    }

    _todo(args) {
        const load = () => {
            try {
                return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(TODO_FILE)[1])).items ?? [];
            } catch (e) {
                return [];
            }
        };
        const save = items => {
            GLib.mkdir_with_parents(GLib.path_get_dirname(TODO_FILE), 0o700);
            GLib.file_set_contents(TODO_FILE, JSON.stringify({items}, null, 1));
        };
        const clean = x => String(x ?? '').trim()
            .replace(/^(?:one|1|a|another)\s+(?:more\s+)?(?:thing|item|task|to-?do)\s*(?:called|named|saying|that\s+says)?\s*[:,-]?\s*/i, '')
            .replace(/^(?:something|an?\s+item|a\s+(?:new\s+)?task)\s*(?:called|named|saying)?\s*[:,-]?\s*/i, '')
            .replace(/\s+(?:in|into|in\s+to|to|on)$/i, '').replace(/^(?:to\s+)/i, '').replace(/[.!?]+$/, '').replace(/\s+/g, ' ').slice(0, 120);
        // the list item a spoken phrase means: exact, then contains, then most shared words
        const find = (items, q) => {
            q = clean(q).toLowerCase().replace(/^(?:the|my)\s+/, '');
            const words = q.split(/\W+/).filter(w => w.length > 2);
            return items.find(i => i.text.toLowerCase() === q) ?? items.find(i => i.text.toLowerCase().includes(q) || q.includes(i.text.toLowerCase())) ??
                items.map(i => [i, words.filter(w => i.text.toLowerCase().includes(w)).length]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0]?.[0];
        };
        const items = load();
        const open = items.filter(i => !i.done);
        switch (args.op) {
        case 'add': {
            const text = clean(args.text);
            if (!text)
                return {ok: false, text: 'What should I add?'};
            const t = text[0].toUpperCase() + text.slice(1);
            items.push({id: GLib.uuid_string_random().slice(0, 8), text: t, done: false, added: Math.floor(Date.now() / 1000), doneAt: null});
            save(items);
            return {ok: true, text: `Added “${t}”. ${open.length + 1} on your list.`};
        }
        case 'list':
            if (!open.length)
                return {ok: true, text: items.length ? 'All done. Nothing left on your list.' : 'Your list is empty.'};
            return {ok: true, text: `${open.length} to do:\n` + open.map(i => '○ ' + i.text).join('\n')};
        case 'done': {
            const it = find(open, args.text);
            if (!it)
                return {ok: true, text: `I couldn’t find “${clean(args.text)}” on your list.`};
            it.done = true;
            it.doneAt = Math.floor(Date.now() / 1000);
            save(items);
            return {ok: true, text: `Ticked off “${it.text}”. ${open.length - 1} left.`};
        }
        case 'remove': {
            const it = find(items, args.text);
            if (!it)
                return {ok: true, text: `I couldn’t find “${clean(args.text)}” on your list.`};
            save(items.filter(i => i !== it));
            return {ok: true, text: `Removed “${it.text}”.`};
        }
        case 'clear': {
            const n = items.length - open.length;
            save(open);
            return {ok: true, text: n ? `Cleared ${n} finished item${n > 1 ? 's' : ''}.` : 'Nothing finished to clear.'};
        }
        }
        return {ok: false, text: 'I can’t do that with the list.'};
    }

    /** "turn on night light", "dark mode off", "disable bluetooth", "wifi on" -> {what, on} or null */
    // "make brightness 60", "set the screen brightness to 60%", "brightness at 60", "60% brightness", "dim the screen"
    _brightWords(t) {
        t = t.trim().replace(/^(?:please\s+|can\s+you\s+|could\s+you\s+)+/i, '').replace(/\s+please$/i, '');
        let m = t.match(/^(?:(?:set|make|change|put|turn|adjust|bring)\s+)?(?:the\s+|my\s+)?(?:screen(?:'s)?\s+|display\s+)?brightness\s+(?:to\s+|at\s+|=\s*)?(\d{1,3})\s*(?:%|percent)?$/i) ??
            t.match(/^(\d{1,3})\s*(?:%|percent)?\s+brightness$/i);
        if (m)
            return {percent: parseInt(m[1])};
        m = t.match(/^(?:(?:turn|make|put)\s+)?(?:the\s+)?(?:screen\s+)?brightness\s+(up|down|higher|lower|brighter|darker)$/i) ??
            t.match(/^(increase|raise|lower|decrease|reduce|dim)\s+(?:the\s+)?(?:screen\s+)?(?:brightness|screen|display)$/i) ??
            t.match(/^(brighter|dimmer|darker|dim)(?:\s+(?:the\s+)?screen)?$/i);
        if (m)
            return {step: /up|higher|brighter|increase|raise/i.test(m[1]) ? 15 : -15};
        return null;
    }

    // several things in one go: "turn on bluetooth, wifi and dark mode", "turn off wifi and set brightness to 40"
    _manyWords(t) {
        const parts = t.split(/\s*(?:,\s*(?:and\s+(?:then\s+)?)?|\s+and\s+(?:then\s+)?|\s+then\s+|\s*;\s*)/i).map(s => s.trim()).filter(Boolean);
        if (parts.length < 2)
            return null;
        const list = [];
        let verb = null;                        // "turn on" carries to the next bare name: "turn on wifi, bluetooth"
        for (const p of parts) {
            const v = p.match(/^(?:please\s+)?((?:turn|switch|put)\s+(?:on|off)|enable|disable)\b/i);
            if (v)
                verb = v[1];
            const sw = (verb && !v ? this._switchWords(`${verb} ${p}`) : null) ?? this._switchWords(p);
            if (sw) { list.push(['switch', sw]); continue; }
            const br = this._brightWords(p);
            if (br) { list.push(['brightness', br]); continue; }
            if (/^(?:set\s+(?:the\s+)?)?volume\s+(?:to\s+)?(\d{1,3})\s*%?$/i.test(p)) {
                list.push(['set_volume', {percent: parseInt(p.match(/(\d{1,3})/)[1])}]); continue;
            }
            if (/^(?:lock(?:\s+(?:the\s+)?(?:screen|computer|pc|laptop))?)$/i.test(p)) { list.push(['lock', {}]); continue; }
            return null;                       // one part isn't a plain switch: leave the sentence to the model
        }
        return list;
    }

    _switchWords(t) {
        const THINGS = [['night', /^night\s*-?\s*(?:light|mode)$/], ['dark', /^dark\s+(?:mode|theme)$/],
            ['light', /^light\s+(?:mode|theme)$/], ['wifi', /^(?:the\s+)?(?:wi-?fi|wireless|internet)$/],
            ['bluetooth', /^(?:the\s+)?bluetooth$/], ['airplane', /^(?:the\s+)?(?:airplane|aeroplane|flight|plane)\s+mode$/], ['dnd', /^(?:do\s+not\s+disturb|dnd|notifications?)$/]];
        t = t.replace(/\s+(?:in|from|using)\s+(?:the\s+)?(?:quick\s+)?settings$/i, '');
        if (/^(?:dark|night)\s+(?:mode|theme)$/i.test(t))
            return {what: 'dark', on: true};
        if (/^light\s+(?:mode|theme)$/i.test(t))
            return {what: 'dark', on: false};
        if (/^(?:switch\s+to|use|go)\s+(dark|light)(?:\s+(?:mode|theme))?$/i.test(t))
            return {what: 'dark', on: /dark/i.test(t)};
        let m = t.match(/^(?:please\s+)?(?:turn|switch|put)\s+(on|off)\s+(?:the\s+)?(.+)$/i) ??
            t.match(/^(?:please\s+)?(?:turn|switch|put)\s+(?:the\s+)?(.+?)\s+(on|off)$/i)?.slice(0, 3).reverse() ??
            t.match(/^(?:the\s+)?(.+?)\s+(on|off)$/i)?.slice(0, 3).reverse() ??
            t.match(/^(enable|disable|start|stop)\s+(?:the\s+)?(.+)$/i);
        if (m && m.length === 3 && /^(on|off)$/i.test(m[1]) === false && /^(on|off)$/i.test(m[0]))   // from .reverse()
            m = [null, m[0], m[1]];
        if (!m)
            return null;
        const on = /^(on|enable|start)$/i.test(m[1]);
        const what = m[2].trim().toLowerCase();
        for (const [k, re] of THINGS) {
            if (re.test(what)) {
                if (k === 'light')
                    return {what: 'dark', on: !on};
                if (k === 'dnd' && /notification/.test(what))
                    return {what: 'dnd', on: !on};        // "turn off notifications" = do not disturb on
                return {what: k, on};
            }
        }
        return null;
    }

    _findApp(name) {
        const sys = Shell.AppSystem.get_default();
        let q = name.toLowerCase().trim();
        const alias = {browser: 'x-scheme-handler/https', 'web browser': 'x-scheme-handler/https', internet: 'x-scheme-handler/https'};
        if (alias[q]) {
            const def = Gio.AppInfo.get_default_for_type(alias[q], false);
            const a = def && sys.lookup_app(def.get_id());
            if (a)
                return a;
        }
        const running = sys.get_running().find(a => a.get_name().toLowerCase() === q) ??
            sys.get_running().find(a => a.get_name().toLowerCase().includes(q));
        if (running)
            return running;
        q = q.replace(/\s+/g, ' ');
        for (const group of Gio.DesktopAppInfo.search(q)) {
            for (const id of group) {
                const a = sys.lookup_app(id);
                if (a)
                    return a;
            }
        }
        return null;
    }

    _tool(name, args) {
        try {
            switch (name) {
            case 'open_app': {
                const app = this._findApp(String(args.name ?? ''));
                if (!app)
                    return {ok: false, text: `I couldn't find an app called "${args.name}"`};
                app.activate();
                return {ok: true, text: `Opening ${app.get_name()}`};
            }
            case 'close_app': {
                const app = this._findApp(String(args.name ?? ''));
                if (app?.get_state() === Shell.AppState.RUNNING) {
                    app.request_quit();
                    return {ok: true, text: `Closing ${app.get_name()}`};
                }
                // not tracked as running under that app: match the windows themselves
                const q = String(args.name ?? '').toLowerCase().replace(/\s+/g, '');
                const ids = [app?.get_id()?.replace(/\.desktop$/, '').toLowerCase()].filter(Boolean);
                const tracker = Shell.WindowTracker.get_default();
                const hits = global.get_window_actors().map(w => w.meta_window).filter(w => {
                    const cls = (w.get_wm_class() ?? '').toLowerCase();
                    const an = (tracker.get_window_app(w)?.get_name() ?? '').toLowerCase().replace(/\s+/g, '');
                    return ids.includes(cls) || (q && (cls.includes(q) || an.includes(q)));
                });
                if (!hits.length)
                    return {ok: false, text: `${app?.get_name() ?? args.name} isn't open`};
                hits.forEach(w => w.delete(global.get_current_time()));
                return {ok: true, text: `Closing ${app?.get_name() ?? args.name}`};
            }
            case 'list_open_apps': {
                const names = Shell.AppSystem.get_default().get_running().map(a => a.get_name());
                return {ok: true, text: names.length ? `Open: ${names.join(', ')}` : 'No apps are open'};
            }
            case 'open_url': {
                let url = String(args.url ?? '').trim();
                if (!/^[a-z]+:/i.test(url))
                    url = `https://${url}`;
                Gio.AppInfo.launch_default_for_uri(url, global.create_app_launch_context(0, -1));
                return {ok: true, text: `Opening ${url.replace(/^https?:\/\//, '')}`};
            }
            case 'web_search': {
                const q = String(args.query ?? '');
                Gio.AppInfo.launch_default_for_uri(`https://duckduckgo.com/?q=${encodeURIComponent(q)}`, global.create_app_launch_context(0, -1));
                return {ok: true, text: `Searching the web for "${q}"`};
            }
            case 'todo':
                return this._todo(args);
            case 'switch': {
                const on = !!args.on;
                const word = on ? 'on' : 'off';
                switch (args.what) {
                case 'night':
                    new Gio.Settings({schema_id: 'org.gnome.settings-daemon.plugins.color'}).set_boolean('night-light-enabled', on);
                    return {ok: true, text: `Night Light is ${word}.`};
                case 'dark':
                    new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).set_string('color-scheme', on ? 'prefer-dark' : 'default');
                    return {ok: true, text: on ? 'Dark mode is on.' : 'Light mode is on.'};
                case 'dnd':
                    new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'}).set_boolean('show-banners', !on);
                    return {ok: true, text: `Do Not Disturb is ${word}.`};
                case 'wifi':
                    GLib.spawn_command_line_async(`nmcli radio wifi ${word}`);
                    return {ok: true, text: `Wi-Fi is ${word}.`};
                case 'bluetooth':
                    GLib.spawn_command_line_async(`bluetoothctl power ${word}`);
                    return {ok: true, text: `Bluetooth is ${word}.`};
                case 'airplane':
                    Gio.DBus.session.call_sync('org.gnome.SettingsDaemon.Rfkill', '/org/gnome/SettingsDaemon/Rfkill',
                        'org.freedesktop.DBus.Properties', 'Set', new GLib.Variant('(ssv)',
                            ['org.gnome.SettingsDaemon.Rfkill', 'AirplaneMode', new GLib.Variant('b', on)]), null, 0, 2000, null);
                    return {ok: true, text: `Airplane mode is ${word}.`};
                }
                return {ok: false, text: 'I can’t switch that.'};
            }
            case 'brightness': {
                // GNOME 50: the shell owns the backlight (Main.brightnessManager); the Quick Settings slider sets the same scale
                const scale = Main.brightnessManager?.globalScale;
                if (!scale)
                    return {ok: false, text: 'This screen’s brightness isn’t adjustable from here.'};
                const now = Math.round(scale.value * 100);
                const want = Math.max(5, Math.min(100, Math.round(args.percent ?? now + (args.step ?? 0))));
                scale.value = want / 100;
                return {ok: true, text: `Brightness ${want}%.`};
            }
            case 'multi': {
                const done = args.list.map(([n, a]) => this._tool(n, a));
                const ok = done.every(o => o.ok);
                return {ok: done.some(o => o.ok), text: done.map(o => o.text.replace(/\.$/, '')).join(' · ') + (ok ? '.' : '')};
            }
            case 'lock':
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 600, () => { Main.screenShield?.lock(true); return GLib.SOURCE_REMOVE; });
                return {ok: true, text: 'Locking.'};
            case 'set_volume': {
                const p = Math.max(0, Math.min(100, parseInt(args.percent)));
                GLib.spawn_command_line_async(`wpctl set-volume @DEFAULT_AUDIO_SINK@ ${p}%`);
                return {ok: true, text: `Volume ${p}%`};
            }
            case 'mute':
                GLib.spawn_command_line_async(`wpctl set-mute @DEFAULT_AUDIO_SINK@ ${args.on === false ? 0 : 1}`);
                return {ok: true, text: args.on === false ? 'Sound on' : 'Muted'};
            case 'set_timer': {
                const secs = Math.max(1, parseInt(args.seconds));
                this.startTimer(secs);
                return {ok: true, text: `Timer set for ${this._fmt(secs)}`, timer: true};
            }
            }
            return {ok: false, text: `I don't have a tool called ${name}`};
        } catch (e) {
            logError(e, `DOT-UI ghost tool ${name}`);
            return {ok: false, text: `That didn't work: ${e.message}`};
        }
    }

    _runTool(ev) {
        let args = {};
        try {
            args = JSON.parse(ev.args || '{}');
        } catch {}
        this._didTool = true;
        const out = this._tool(ev.name, args);
        if (!out.timer) {
            setMood(out.ok ? 'working' : 'error');
            this._say(out.text);
        }
        this._send({cmd: 'tool_result', call: ev.call, result: out.text});
    }

    /* ----- timer (works asleep too: no model involved) ----- */
    startTimer(secs) {
        const N = notch();
        if (N) {
            // one timer for the whole desktop: it lives in the notch (and keeps going when Ghost sleeps)
            N.timers.startTimer(secs);
            this._hookTimers();
            setMood('working');
            this._showBody(null);
            this._say(`Timer ${this._fmt(secs)} started · it's on the notch`);
            if (this._state === 'awake')
                this._afterReply(2500);
            return;
        }
        this._stopTimer();
        this._timer = {end: GLib.get_monotonic_time() + secs * 1e6, total: secs};
        this._timer.id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            const left = Math.max(0, (this._timer.end - GLib.get_monotonic_time()) / 1e6);
            MAIN.progress = 1 - left / this._timer.total;
            if (MAIN.mood === 'timer') {
                if (this._timer.mini)
                    this._say(`Timer ${this._fmt(left)} · say “stop timer”`);
                else
                    this._v.big.text = this._fmt(left);
            }
            if (left <= 0) {
                this._timer.id = 0;
                this._timerDone();
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
        this._timerView();
    }

    _fmt(s) {
        s = Math.ceil(s);
        const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
        return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(x).padStart(2, '0')}`;
    }

    _timerView() {
        this._show();
        setMood('timer');
        this._timer.mini = false;
        this._say('Timer');
        this._showBody(null, this._fmt((this._timer.end - GLib.get_monotonic_time()) / 1e6));
        // the big clock only for a moment, then a small line, so the notch stays usable
        if (this._timer.miniId)
            GLib.source_remove(this._timer.miniId);
        const t = this._timer;
        t.miniId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => {
            t.miniId = 0;
            if (this._timer === t && MAIN.mood === 'timer' && !this._busy)
                this._timerMini();
            return GLib.SOURCE_REMOVE;
        });
    }

    _timerMini() {
        if (!this._timer)
            return;
        this._timer.mini = true;
        setMood('timer');
        this._showBody(null);
        this._say(`Timer ${this._fmt((this._timer.end - GLib.get_monotonic_time()) / 1e6)} · say “stop timer”`);
    }

    _timerDone() {
        if (this._timer?.miniId)
            GLib.source_remove(this._timer.miniId);
        this._timer = null;
        setMood('surprised');
        this._say("Time's up!");
        this._showBody(null, null);
        this._chime();
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 6, () => {
            if (this._timer)
                return GLib.SOURCE_REMOVE;
            if (this._state === 'off')
                this._hide();
            else if (this._state === 'awake')
                this._afterReply(0);
            return GLib.SOURCE_REMOVE;
        });
    }

    _chime() {
        try {
            global.display.get_sound_player().play_from_theme('complete', "Time's up", null);
        } catch {}
    }

    _stopTimer() {
        if (this._timer?.id)
            GLib.source_remove(this._timer.id);
        if (this._timer?.miniId)
            GLib.source_remove(this._timer.miniId);
        this._timer = null;
    }

    /* ----- layout previews, to see which shape suits what ----- */
    _tryLayout(kind) {
        const wasOff = this._state === 'off';
        if (this._state === 'loading' || this._state === 'sleeping')
            return;
        this._closeEntry();
        this._show();
        const P = {
            thinking: ['thinking', 'Preview · thinking…', null, null],
            asking: ['asking', 'Preview · quick question', 'Should I only fix the grammar, or also clean up the wording?', null],
            error: ['error', "Preview · can't reach the web", null, null],
            surprised: ['surprised', 'Preview · something new!', null, null],
            long: ['generating', 'Preview · long answer', Array(8).fill('This is how a long answer or a notepad-sized piece of text sits in Lumi. It scrolls when it is taller than the space.').join(' '), null],
            music: ['music', 'Preview · music', 'Song title · Artist', null],
            recording: ['recording', 'Preview · recording', null, '00:12'],
            transcript: ['listening', 'Preview · meeting transcript', 'Live transcript lines appear here as people talk, with the newest line at the bottom.', null],
        }[kind];
        setMood(P[0]);
        this._say(P[1]);
        this._showBody(P[2], P[3]);
        if (this._previewEnd)
            GLib.source_remove(this._previewEnd);
        this._previewEnd = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 7, () => {
            this._previewEnd = 0;
            if (this._timer)
                this._timerView();
            else if (wasOff && this._state === 'off')
                this._hide();
            else if (this._state === 'awake') {
                setMood('idle');
                this._showBody(null);
                this._say(this._idleText());
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    /* ----- menu ----- */
    _buildMenu() {
        this.menu.addAction('Ask Lumi…', () => {
            Main.panel.statusArea.quickSettings.menu.close();
            if (this._state === 'off')
                this.wake(true);
            else if (this._state === 'awake')
                GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                    this._openEntry();
                    return GLib.SOURCE_REMOVE;
                });
        }, 'edit-symbolic');
        const radio = (title, key, options) => {
            this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem(title));
            const items = options.map(([value, label]) => {
                const it = this.menu.addAction(label, () => {
                    this._conf[key] = value;
                    saveConf(this._conf);
                    if (key === 'face')
                        MAIN.style = value;
                    else if (key === 'input')
                        this._afterReply(0);
                    else
                        this._applyShape();
                    sync();
                });
                return [value, it];
            });
            const sync = () => items.forEach(([v, it]) => it.setOrnament(this._conf[key] === v ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NO_DOT));
            sync();
            (this._radioSyncs ??= []).push(sync);
        };
        radio('Input', 'input', [['voice', 'Voice (mic)'], ['typing', 'Typing']]);
        radio('Face', 'face', [['ball', '3D Emoji'], ['cat', 'Cat']]);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem('Try'));
        const sub = new PopupMenu.PopupSubMenuMenuItem('Try a layout');
        for (const [k, label] of [['thinking', 'Thinking'], ['asking', 'Question'], ['error', 'Error'], ['surprised', 'Surprised'],
            ['long', 'Long answer'], ['music', 'Music'], ['recording', 'Recording'], ['transcript', 'Meeting transcript']]) {
            sub.menu.addAction(label, () => {
                Main.panel.statusArea.quickSettings.menu.close();
                this._tryLayout(k);
            });
        }
        sub.menu.addAction('Timer · 1 minute (real)', () => {
            Main.panel.statusArea.quickSettings.menu.close();
            this.startTimer(60);
        });
        this.menu.addMenuItem(sub);
    }

    _sync() {
        this.checked = this._state === 'awake' || this._state === 'loading';
        this.subtitle = {off: 'Asleep · F5', loading: 'Loading…', awake: 'Awake · F5 to sleep', sleeping: 'Unloading…'}[this._state];
        this._syncView?.();
    }

    /** F5 or the tile: wake Lumi, show its tab, or (when the tab already shows) put it to sleep */
    _press() {
        if (this._state === 'off')
            this.wake(true);
        else if (this._quiet)
            this.reveal();
        else if (!this._host.visible() && (this._state === 'awake' || this._state === 'loading')) {
            this._show();
            if (this._state === 'awake' && (this._conf.input === 'typing' || !this._voiceOk))
                this._openEntry();
        } else if (this._state === 'awake' || this._state === 'loading')
            this.sleep();
    }

    /* ----- F5 ----- */
    _bindF5() {
        this._action = global.display.grab_accelerator('F5', Meta.KeyBindingFlags.NONE);
        if (this._action === Meta.KeyBindingAction.NONE) {
            log('DOT-UI ghost: F5 is taken; use the Lumi tile');
            return;
        }
        this._bindName = Meta.external_binding_name_for_action(this._action);
        Main.wm.allowKeybinding(this._bindName, Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP);
        this._accel = global.display.connect('accelerator-activated', (_d, action) => {
            if (action !== this._action)
                return;
            this._press();
        });
    }

    /** Ghost was loaded quietly (Writing Tools): F5 brings its face into the notch as usual */
    reveal() {
        this._quiet = false;
        this._show();
        if (this._state === 'awake')
            this._afterReply(0);
    }

    /* ----- Writing Tools and LibreOffice: one text job on the model, loading it quietly if needed ----- */
    _noteLoadTime(secs) {
        if (!(secs > 0))
            return;
        this.loadEstimate();
        this._loadTimes = [...this._loadTimes, secs].slice(-5);
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(LOAD_TIMES), 0o755);
            GLib.file_set_contents(LOAD_TIMES, JSON.stringify(this._loadTimes));
        } catch {}
    }

    /** How long the last loads took (s), for the Writing Tools progress bar. */
    loadEstimate() {
        if (!this._loadTimes) {
            try {
                const [, b] = GLib.file_get_contents(LOAD_TIMES);
                this._loadTimes = JSON.parse(new TextDecoder().decode(b)).filter(n => n > 0);
            } catch {
                this._loadTimes = [];
            }
        }
        const l = this._loadTimes;
        return l.length ? l.reduce((a, b) => a + b, 0) / l.length : 22;
    }

    /** Start loading the model without showing Ghost (Writing Tools opens -> the model is ready sooner). */
    prewarm() {
        if (this._state === 'off')
            this.wake(false, true);
    }

    async writeJob({job, style = '', text = '', ask = ''}, progress = () => {}, onPart = null) {
        const wait = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            r();
            return GLib.SOURCE_REMOVE;
        }));
        for (let i = 0; i < 30 && this._state === 'sleeping'; i++)
            await wait(500);
        if (this._state === 'off')
            this.wake(false, true);
        const t0 = this._loadStart ?? GLib.get_monotonic_time();
        while (this._state === 'loading') {
            const s = (GLib.get_monotonic_time() - t0) / 1e6;
            progress(`Loading GPT-OSS · ${Math.round(s)} s`, Math.min(0.95, s / this.loadEstimate()));
            await wait(250);
        }
        if (this._state !== 'awake')
            return {error: 'GPT-OSS could not start. Try F5 to see why.'};
        progress(null);
        this._clearIdle();
        this._writing = (this._writing ?? 0) + 1;      // the LibreOffice chat must not put the model to sleep meanwhile
        const ev = await this._skillsReady()._ask('gen', {job, style, text, ask, stream: !!onPart}, 300, onPart);
        this._writing--;
        if (this._state === 'awake')
            this._resetIdle();
        this._journal(`writing tools: ${job}${style ? ' ' + style : ''}`, ev.error ? `FAILED: ${ev.error}` : `ok, ${text.length} -> ${ev.text?.length ?? 0} chars`);
        return ev;
    }

    _exportDBus() {
        const xml = `<node><interface name="org.dotui.Ghost">
            <method name="Write"><arg type="s" name="request" direction="in"/><arg type="s" name="reply" direction="out"/></method>
            <method name="State"><arg type="s" name="state" direction="out"/></method>
            <method name="Note"><arg type="s" name="text" direction="in"/></method>
        </interface></node>`;
        const self = this;
        this._dbus = Gio.DBusExportedObject.wrapJSObject(xml, {
            WriteAsync([json], inv) {
                let req;
                try {
                    req = JSON.parse(json);
                } catch {
                    inv.return_value(new GLib.Variant('(s)', [JSON.stringify({error: 'bad request'})]));
                    return;
                }
                const N = self._notch();
                let peeked = false;
                self.writeJob(req, t => {
                    if (t && !peeked && N) {
                        peeked = true;
                        N.live.note('Lumi', `${req.label ?? 'Writing'} · loading GPT-OSS…`, 'document-edit-symbolic', 5000);
                    }
                }).catch(e => ({error: e.message})).then(ev => {
                    inv.return_value(new GLib.Variant('(s)', [JSON.stringify(ev.error ? {error: ev.error} : {text: ev.text})]));
                });
            },
            State() {
                return JSON.stringify({state: self._state, quiet: !!self._quiet});
            },
            Note(text) {
                self._notch()?.live.note('Lumi', text, 'document-edit-symbolic', 4500);
            },
        });
        this._dbus.export(Gio.DBus.session, '/org/dotui/Ghost');
        this._dbusName = Gio.bus_own_name(Gio.BusType.SESSION, 'org.dotui.Ghost', Gio.BusNameOwnerFlags.NONE, null, null, null);
    }

    _notch() {
        try {
            return notch();
        } catch {
            return null;
        }
    }

    _teardown() {
        this._dead = true;
        this._unhookTimers();
        this._wt?.destroy();
        this._office?.destroy();
        this._dbus?.unexport();
        if (this._dbusName)
            Gio.bus_unown_name(this._dbusName);
        this._confMon?.cancel();
        if (this._accel)
            global.display.disconnect(this._accel);
        if (this._action) {
            global.display.ungrab_accelerator(this._action);
            Main.wm.allowKeybinding(this._bindName, Shell.ActionMode.NONE);
        }
        for (const id of [this._idle, this._loadTick, this._sleepTimer, this._previewEnd, this._afterId])
            if (id)
                GLib.source_remove(id);
        this._stopTimer();
        if (this._proc) {
            this._send({cmd: 'quit'});
            try {
                this._stdin?.close(null);
            } catch {}
            // the daemon unloads the model when its stdin closes; make sure it is gone
            const p = this._proc;
            GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 10, () => {
                p.force_exit();
                return GLib.SOURCE_REMOVE;
            });
        }
        if (this._mprisSub)
            Gio.DBus.session.signal_unsubscribe(this._mprisSub);
        this._a11yIcon(true);
        this._hands.destroy();
        this._hide();
        this._host.destroy();
        if (LUMI.c === this)
            LUMI.c = null;
        if (this._warmId)
            GLib.source_remove(this._warmId);
        this._warmId = 0;
        if (this._releaseT)
            GLib.source_remove(this._releaseT);
        this._releaseT = 0;
        this._v.box.destroy();
    }
});

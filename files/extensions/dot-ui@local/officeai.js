// Lumi for LibreOffice: a small movable Lumi button over Writer, Calc and Impress windows. Click it and it opens into
// the chat panel (~/dot-ui/office/lumi_office.py); the panel's "–" (or Esc) folds it back into the button.
// Drag the button anywhere on the window: the spot is remembered (relative to the window's bottom-left corner).
// The panel talks to Lumi's daemon through this file; Lumi is woken quietly when needed.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const PANEL = GLib.build_filenamev([GLib.get_home_dir(), 'dot-ui', 'office', 'lumi_office.py']);
const CONF = GLib.build_filenamev([GLib.get_user_config_dir(), 'dot-ui', 'office-ai.json']);
const BTN = 46, PW = 420, PH = 660;
const APPS = {writer: 'writer', calc: 'calc', impress: 'impress'};

function docOf(win) {
    if (!win || win.get_window_type() !== Meta.WindowType.NORMAL)
        return null;
    const cls = (win.get_wm_class() || '').toLowerCase();
    const title = win.get_title() || '';
    const m = /^(.*?)\s+[-—–]\s+LibreOffice\s+(Writer|Calc|Impress)\s*$/i.exec(title);
    if (m)
        return {app: m[2].toLowerCase(), doc: m[1].trim(), win};
    const c = /libreoffice-(writer|calc|impress)/.exec(cls);
    if (c)
        return {app: APPS[c[1]], doc: title.replace(/\s+[-—–]\s+LibreOffice.*$/i, ''), win};
    return null;
}

function isLight() {
    try {
        return new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).get_string('color-scheme') !== 'prefer-dark';
    } catch {
        return false;
    }
}

export class OfficeAi {
    constructor(ghost) {
        this._g = ghost;
        this._conf = {dx: 18, dy: 96};
        try {
            const [, b] = GLib.file_get_contents(CONF);
            Object.assign(this._conf, JSON.parse(new TextDecoder().decode(b)));
        } catch {}
        this._cur = null;           // {app, doc, win} the LibreOffice window the button belongs to
        this._open = false;         // panel shown (or meant to be shown when its window is back in front)
        this._queue = [];
        this._jobs = new Set();     // requests sent to the daemon and not done yet
        this._woke = false;
        this._timers = new Set();

        // a plain reactive widget, not St.Button: on GNOME 50 the button's click gesture takes the press, and the
        // press is needed here to tell a drag from a click
        const face = new St.Widget({style_class: 'lo-ai-btn', reactive: true, track_hover: true, visible: false,
            layout_manager: new Clutter.BinLayout()});
        const spark = Gio.icon_new_for_string(GLib.build_filenamev([HERE, 'icons', 'wt-sparkle-symbolic.svg']));
        face.add_child(new St.Icon({gicon: spark, style_class: 'lo-ai-spark', x_expand: true, y_expand: true,
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER}));
        this.btn = face;
        // no trackFullscreen: the layout manager would show the button again whenever the overview closes (a flash
        // over the desktop); _sync alone decides when it shows
        Main.layoutManager.addChrome(this.btn);
        this.btn.connect('button-press-event', (_a, ev) => this._press(ev));
        this.btn.connect('motion-event', (_a, ev) => this._motion(ev));
        this.btn.connect('button-release-event', (_a, ev) => this._release(ev));

        this._focusId = global.display.connect('notify::focus-window', () => {
            this._watchTitle();
            this._later(80, () => this._sync());
        });
        // never over the Activities overview or the app grid: only on a LibreOffice document
        this._ovIds = [Main.overview.connect('showing', () => this._sync()), Main.overview.connect('hidden', () => this._later(60, () => this._sync()))];
        // light or dark, live: the button and the open panel follow the system style
        try {
            this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
            this._themeId = this._iface.connect('changed::color-scheme', () => this._theme());
        } catch {}
        this._theme();
        this._wsId = global.workspace_manager.connect('active-workspace-changed', () => this._later(60, () => this._sync()));
        this._watchTitle();
        this._sync();
    }

    _theme() {
        const light = isLight();
        this.btn[light ? 'add_style_class_name' : 'remove_style_class_name']('light');
        this._tell({type: 'theme', dark: !light});
    }

    _later(ms, f) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._timers.delete(id);
            f();
            return GLib.SOURCE_REMOVE;
        });
        this._timers.add(id);
    }

    /** A new LibreOffice window is titled "LibreOffice" first and gets its document name a moment later. */
    _watchTitle() {
        if (this._tw)
            this._tw.disconnect(this._twId);
        this._tw = global.display.focus_window;
        this._twId = this._tw?.connect('notify::title', () => this._later(60, () => this._sync()));
    }

    /* ------------------------------------------------------------ which window, where */
    _sync() {
        const fw = global.display.focus_window;
        if (Main.overview.visible || Main.overview.animationInProgress) {
            this.btn.hide();
            return;                                   // the panel is a window: the overview shows it as one
        }
        if (fw && this._panel?.win === fw)
            return;                                   // typing in the panel: leave everything as it is
        const here = w => w && !w.minimized && !w.is_fullscreen() &&
            w.located_on_workspace(global.workspace_manager.get_active_workspace());
        const d = here(fw) ? docOf(fw) : null;
        if (d && (!this._cur || this._cur.win !== d.win))
            this._watch(d.win);
        if (d)
            this._cur = d;
        if (!d) {                                     // another app in front: tuck both away
            this.btn.hide();
            this._panelVisible(false);
            return;
        }
        if (this._open) {
            this.btn.hide();
            this._show();
        } else {
            this._place();
            this.btn.show();
        }
    }

    _watch(win) {
        this._unwatch();
        this._w = win;
        this._wIds = [win.connect('position-changed', () => this._follow()), win.connect('size-changed', () => this._follow()),
            win.connect('notify::minimized', () => this._sync()),
            win.connect('notify::fullscreen', () => this._sync()),
            win.connect('unmanaged', () => {
                this._unwatch();
                this._cur = null;
                this._open = false;
                this._maybeSleep();
                this.btn.hide();
                this._panelVisible(false);
            })];
    }

    _unwatch() {
        for (const id of this._wIds || [])
            this._w?.disconnect(id);
        this._wIds = [];
        this._w = null;
    }

    _follow() {
        this._place();
        if (this._open && this._panel?.win)
            this._placePanel(this._panel.win);
    }

    _place() {
        const w = this._cur?.win;
        if (!w)
            return;
        const r = w.get_frame_rect();
        const x = Math.max(r.x + 4, Math.min(r.x + r.width - BTN - 4, r.x + this._conf.dx));
        const y = Math.max(r.y + 40, Math.min(r.y + r.height - BTN - 4, r.y + r.height - this._conf.dy));
        this.btn.set_position(Math.round(x), Math.round(y));
    }

    /* ------------------------------------------------------------ drag or click */
    _press(ev) {
        if (ev.get_button() !== 1)
            return Clutter.EVENT_PROPAGATE;
        const [sx, sy] = ev.get_coords();
        this._drag = {sx, sy, bx: this.btn.x, by: this.btn.y, moved: false, grab: null};
        try {
            this._drag.grab = global.stage.grab(this.btn);     // while held, every pointer event comes to the button
        } catch {}
        return Clutter.EVENT_STOP;
    }

    _motion(ev) {
        const d = this._drag;
        if (!d)
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = ev.get_coords();
        if (!d.moved && Math.hypot(x - d.sx, y - d.sy) > 6)
            d.moved = true;
        if (d.moved) {
            const r = this._cur?.win?.get_frame_rect();
            let nx = d.bx + x - d.sx, ny = d.by + y - d.sy;
            if (r) {
                nx = Math.max(r.x + 4, Math.min(r.x + r.width - BTN - 4, nx));
                ny = Math.max(r.y + 40, Math.min(r.y + r.height - BTN - 4, ny));
            }
            this.btn.set_position(Math.round(nx), Math.round(ny));
        }
        return Clutter.EVENT_STOP;
    }

    _release(ev) {
        const d = this._drag;
        if (!d || ev.get_button() !== 1)
            return Clutter.EVENT_PROPAGATE;
        this._drag = null;
        d.grab?.dismiss();
        if (d.moved) {
            const r = this._cur?.win?.get_frame_rect();
            if (r) {
                this._conf.dx = this.btn.x - r.x;
                this._conf.dy = r.y + r.height - this.btn.y;
                this._save();
            }
        } else {
            this.open();
        }
        return Clutter.EVENT_STOP;
    }

    _save() {
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(CONF), 0o755);
            GLib.file_set_contents(CONF, JSON.stringify({dx: this._conf.dx, dy: this._conf.dy}));
        } catch {}
    }

    /* ------------------------------------------------------------ the panel window */
    open() {
        if (!this._cur)
            return;
        this._open = true;
        this.btn.hide();
        this._ensurePanel();
        this._show();
        if (this._g._state !== 'awake')             // the model loads only now, while you read or type
            this._waitAwake(true);
    }

    _show() {
        if (!this._panel)
            return;
        this._tell({type: 'show', app: this._cur?.app, doc: this._cur?.doc, dark: !isLight()});
        this._sendState();
        if (this._panel.win) {
            this._panel.win.get_compositor_private()?.show();
            this._placePanel(this._panel.win);
            this._panel.win.raise();
            this._panel.win.activate(global.get_current_time());
        }
    }

    _panelVisible(on) {
        // the shell hides the panel itself: neither GTK's hide nor minimise takes on this undecorated Wayland client
        if (!on && this._panel?.win) {
            this._panel.win.get_compositor_private()?.hide();
            this._tell({type: 'hide'});
        }
    }

    collapse() {
        this._open = false;
        this._panelVisible(false);
        this._maybeSleep();
        if (this._cur) {
            this._place();
            this.btn.show();
            this._cur.win.activate(global.get_current_time());
        }
    }

    _placePanel(win) {
        const r = this._cur?.win?.get_frame_rect();
        const mon = Main.layoutManager.monitors[win.get_monitor()] ?? Main.layoutManager.primaryMonitor;
        const wa = Main.layoutManager.getWorkAreaForMonitor(mon.index);
        let x = this.btn.x + BTN + 10;
        let y = this.btn.y + BTN - PH;
        if (r && this.btn.x > r.x + r.width / 2)
            x = this.btn.x - PW - 10;                              // button on the right half: open to its left
        x = Math.max(wa.x + 8, Math.min(wa.x + wa.width - PW - 8, x));
        y = Math.max(wa.y + 8, Math.min(wa.y + wa.height - PH - 8, y));
        win.move_resize_frame(false, Math.round(x), Math.round(y), PW, PH);
    }

    _ensurePanel() {
        if (this._panel)
            return;
        const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDIN_PIPE});
        let client;
        try {
            client = Meta.WaylandClient.new_subprocess(global.context, launcher, ['python3', PANEL]);
        } catch (e) {
            logError(e, 'lumi office');
            return;
        }
        const proc = client.get_subprocess();
        const p = {proc, win: null, stdin: proc.get_stdin_pipe()};
        this._panel = p;
        const out = new Gio.DataInputStream({base_stream: proc.get_stdout_pipe()});
        const read = () => out.read_line_async(GLib.PRIORITY_DEFAULT, null, (s, res) => {
            let line;
            try {
                [line] = s.read_line_finish_utf8(res);
            } catch {
                line = null;
            }
            if (line === null) {                       // the panel went away: forget it, the button stays
                if (this._panel === p) {
                    this._panel = null;
                    this._open = false;
                    this._sync();
                }
                return;
            }
            try {
                this._fromPanel(JSON.parse(line));
            } catch (e) {
                logError(e, 'lumi office message');
            }
            read();
        });
        read();
        p.wid = global.display.connect('window-created', (_d, win) => {
            if (!client.owns_window(win))
                return;
            p.win = win;                            // GTK makes a new window each time the panel is shown again
            win.hide_from_window_list?.();
            win.connect('unmanaged', () => {
                if (p.win === win)
                    p.win = null;
            });
            const f = () => {
                if (p.win !== win)
                    return;
                win.make_above();
                if (this._open) {
                    this._placePanel(win);
                    win.activate(global.get_current_time());
                }
            };
            win.connect('shown', f);
            this._later(300, f);
        });
    }

    _tell(obj) {
        if (!this._panel)
            return;
        try {
            this._panel.stdin.write_all(new TextEncoder().encode(`${JSON.stringify(obj)}\n`), null);
        } catch (e) {
            logError(e, 'lumi office write');
        }
    }

    _fromPanel(m) {
        switch (m.type) {
        case 'ready':
            if (this._open)
                this._show();
            break;
        case 'collapse':
            this.collapse();
            break;
        case 'send':
            this._toLumi(m.msg);
            break;
        case 'open':
            if (m.path)
                try {
                    Gio.AppInfo.launch_default_for_uri(GLib.filename_to_uri(m.path, null), null);
                } catch {}
            break;
        }
    }

    /* ------------------------------------------------------------ Lumi */
    _toLumi(msg) {
        const g = this._g;
        g._clearIdle?.();
        if (msg.id && msg.op !== 'stop')
            this._jobs.add(msg.id);
        if (g._state === 'awake') {
            g._send(msg);
            return;
        }
        this._queue.push(msg);
        this._waitAwake(true);
    }

    /** Wake the model quietly (no face, no mic) and show the progress in the panel; flush queued requests. */
    _waitAwake(fresh = false) {
        if (fresh)
            this._wakeTried = 0;
        if (this._waiting)
            return;
        this._waiting = true;
        const t0 = GLib.get_monotonic_time();
        const tick = () => {
            const g = this._g;
            const s = (GLib.get_monotonic_time() - t0) / 1e6;
            if (g._state === 'awake') {
                this._waiting = false;
                this._tell({type: 'state', state: 'awake'});
                const q = this._queue;
                this._queue = [];
                q.forEach(m => g._send(m));
                if (!q.length)
                    g._resetIdle?.();
                return;
            }
            if (!this._open && !this._queue.length) {        // minimised while it loaded: let it go
                this._waiting = false;
                this._maybeSleep();
                return;
            }
            if (g._state === 'off') {
                if (!this._wakeTried) {
                    this._wakeTried = GLib.get_monotonic_time();
                    this._woke = true;                      // the chat woke it, so the chat may put it back to sleep
                    g.wake(false, true);
                } else if (GLib.get_monotonic_time() - this._wakeTried > 3e6) {
                    this._waiting = false;
                    this._queue = [];
                    this._jobs.clear();
                    this._tell({type: 'lumi', ev: {ev: 'office', id: '*', kind: 'error', text: 'GPT-OSS could not start. Press F5 to see why.'}});
                    this._tell({type: 'state', state: 'off'});
                    return;
                }
            }
            const est = g.loadEstimate?.() ?? 22;
            this._tell({type: 'state', state: 'loading', progress: Math.min(0.95, s / est),
                text: g._state === 'sleeping' ? 'GPT-OSS is going to sleep · waking it again…' : `Waking GPT-OSS · ${Math.round(s)} s`});
            this._later(400, tick);
        };
        tick();
    }

    /** The chat is minimised (or its document closed): free the GPU and memory again, unless something still runs,
     *  or Lumi was already awake for something else (F5, the notch, Writing Tools). */
    _maybeSleep() {
        const g = this._g;
        if (this._open || !this._woke || this._jobs.size || this._queue.length || g._writing)
            return;
        if (!g._quiet || !(g._state === 'awake' || g._state === 'loading'))
            return;
        this._woke = false;
        g.sleep('LibreOffice chat closed · freeing memory');
    }

    _sendState() {
        const st = this._g._state;
        this._tell({type: 'state', state: st === 'awake' || st === 'off' ? st : st});
    }

    /** Called by ghost.js for every {ev: 'office'} line from the daemon. */
    onDaemon(ev) {
        this._tell({type: 'lumi', ev});
        if (ev.kind === 'done') {
            this._jobs.delete(ev.id);
            if (this._g._state === 'awake')
                this._g._resetIdle?.();
            if (!this._jobs.size)
                this._later(500, () => this._maybeSleep());     // pictures finished after the chat was minimised
        }
    }

    destroy() {
        for (const id of this._timers)
            GLib.source_remove(id);
        this._timers.clear();
        global.display.disconnect(this._focusId);
        for (const id of this._ovIds || [])
            Main.overview.disconnect(id);
        global.workspace_manager.disconnect(this._wsId);
        if (this._themeId)
            this._iface.disconnect(this._themeId);
        if (this._tw)
            this._tw.disconnect(this._twId);
        this._tw = null;
        this._unwatch();
        if (this._panel) {
            global.display.disconnect(this._panel.wid);
            this._tell({type: 'quit'});
            const proc = this._panel.proc;
            GLib.timeout_add(GLib.PRIORITY_LOW, 1500, () => {
                proc.force_exit();
                return GLib.SOURCE_REMOVE;
            });
            this._panel = null;
        }
        this.btn.destroy();
    }
}

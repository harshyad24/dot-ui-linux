// dot-ui notch: the open notch: header tabs + the page shown (Nook, Tray, Music, Calendar…).
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {box, vbox, label, icon, iconBtn, textBtn, spacer, helper, fileUri, basename, fileIcon, humanSize, openUri, spawn, HOME, LUMI} from './util.js';
import {Nook} from './nook.js';
import {MusicPage, CalendarPage, FocusPage, PrompterPage, ClipboardPage, TerminalPage} from './tabs.js';

export const TABS = [
    ['nook', 'Home', 'go-home-symbolic', Nook],
    ['tray', 'Tray', 'folder-symbolic', null],
    ['music', 'Music', 'audio-x-generic-symbolic', MusicPage],
    ['calendar', 'Calendar', 'x-office-calendar-symbolic', CalendarPage],
    ['focus', 'Focus', 'alarm-symbolic', FocusPage],
    ['prompter', 'Prompter', 'format-justify-left-symbolic', PrompterPage],
    ['clipboard', 'Clipboard', 'edit-paste-symbolic', ClipboardPage],
    ['terminal', 'Terminal', 'utilities-terminal-symbolic', TerminalPage],
    ['lumi', 'Lumi', 'face-cool-symbolic', null],     // the last place: Lumi's own page (LumiPage below)
];

/* ============================================================ Lumi (the AI helper lives in this tab) */
class LumiPage {
    constructor(n) {
        this.n = n;
        this.actor = vbox({style_class: 'dn-page dn-lumipage', width: 700});
        if (LUMI.c)
            LUMI.c.mountView(this.actor);
        else
            this.actor.add_child(label('Lumi is not running. Turn on dot-ui, then press F5.', 'dn-dim'));
    }

    shown() {
        LUMI.c?.tabShown(true);
    }

    hidden() {
        LUMI.c?.tabShown(false);
    }

    destroy() {
        LUMI.c?.unmountView(this.actor);
        this.actor.destroy();
    }
}
const QS_SEND = GLib.build_filenamev([HOME, 'dot-ui', 'share', 'qs_send.py']);
const APP = GLib.build_filenamev([HOME, 'dot-ui', 'app', 'dot_ui.py']);

/* ============================================================ Tray */
class TrayPage {
    constructor(n) {
        this.n = n;
        this.sel = null;
        this.actor = vbox({style_class: 'dn-page dn-traypage', width: 760, style: 'spacing: 8px;'});
        this.zone = vbox({style_class: 'dn-dropzone', x_expand: true});
        this.qs = new St.Button({style_class: 'dn-qs-target', can_focus: true,
            child: vbox({x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, style: 'spacing: 6px;'},
                icon('send-to-symbolic', 26), label('Share', 'dn-title', {x_align: Clutter.ActorAlign.CENTER}),
                label('drop here, or pick a file', 'dn-tiny', {x_align: Clutter.ActorAlign.CENTER}))});
        this.qs.connect('clicked', () => {
            if (this.sel)
                this.share([this.sel]);
            else if (n.tray.files.length)
                this.share(n.tray.files.map(f => f.path));
            else
                this.share([]);
        });
        this.actions = box({style: 'spacing: 6px;'});
        this.actor.add_child(box({style: 'spacing: 10px;'}, this.zone, this.qs));
        this.actor.add_child(this.actions);
        this._sig = n.tray.connect('changed', () => this.sync());
        this.sync();
    }

    sync() {
        const files = this.n.tray.files;
        if (this.sel && !files.some(f => f.path === this.sel))
            this.sel = null;
        this.zone.remove_all_children();
        if (!files.length) {
            this.zone.add_child(vbox({x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, style: 'spacing: 6px;'},
                icon('folder-download-symbolic', 26, 'color: rgba(255,255,255,0.45);'),
                label('Files Tray', 'dn-title', {x_align: Clutter.ActorAlign.CENTER}),
                label('Drag files onto the notch to keep them handy', 'dn-tiny', {x_align: Clutter.ActorAlign.CENTER})));
        } else {
            const row = box({style: 'spacing: 6px;'});
            for (const f of files) {
                const on = f.path === this.sel;
                const tile = new St.Button({style_class: `dn-file${on ? ' dn-on' : ''}`, can_focus: true,
                    child: vbox({style: 'spacing: 4px;', x_align: Clutter.ActorAlign.CENTER},
                        new St.Bin({child: fileIcon(f.path, 44), style: 'height: 48px;'}),
                        label(basename(f.path), 'dn-file-name', {x_align: Clutter.ActorAlign.CENTER}))});
                tile.connect('clicked', () => {
                    const now = GLib.get_monotonic_time();
                    if (this._last === f.path && now - this._lastT < 450) {
                        this.n.close();
                        openUri(fileUri(f.path));
                        return;
                    }
                    this._last = f.path;
                    this._lastT = now;
                    this.sel = on ? null : f.path;
                    this._formats = null;
                    this.sync();
                });
                row.add_child(tile);
            }
            const sv = new St.ScrollView({x_expand: true, hscrollbar_policy: St.PolicyType.EXTERNAL, vscrollbar_policy: St.PolicyType.NEVER,
                child: row, style: 'height: 106px; -st-hfade-offset: 40px;', enable_mouse_scrolling: false});
            sv.connect('scroll-event', (_a, ev) => {
                const adj = sv.hadjustment;
                const d = ev.get_scroll_direction();
                let delta = d === Clutter.ScrollDirection.UP || d === Clutter.ScrollDirection.LEFT ? -90
                    : d === Clutter.ScrollDirection.DOWN || d === Clutter.ScrollDirection.RIGHT ? 90 : 0;
                if (d === Clutter.ScrollDirection.SMOOTH) {
                    const [dx, dy] = ev.get_scroll_delta();
                    delta = (Math.abs(dx) > Math.abs(dy) ? dx : dy) * 40;
                }
                adj.value = Math.max(0, Math.min(adj.upper - adj.page_size, adj.value + delta));
                return Clutter.EVENT_STOP;
            });
            this.zone.add_child(sv);
        }
        this._actions();
    }

    _actions() {
        const a = this.actions;
        a.remove_all_children();
        const p = this.sel;
        if (p) {
            a.add_child(label(basename(p), 'dn-title', {style: 'max-width: 200px;'}));
            try {
                a.add_child(label(humanSize(Gio.File.new_for_path(p).query_info('standard::size', 0, null).get_size()), 'dn-tiny'));
            } catch {}
            a.add_child(spacer());
            a.add_child(textBtn('Open', () => {
                this.n.close();
                openUri(fileUri(p));
            }));
            a.add_child(textBtn('Show', () => {
                this.n.close();
                Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1',
                    'ShowItems', new GLib.Variant('(ass)', [[fileUri(p)], '']), null, Gio.DBusCallFlags.NONE, -1, null, null);
            }));
            a.add_child(textBtn('Copy', () => this.copy([p])));
            a.add_child(textBtn('Share', () => this.share([p])));
            if (this._formats === null) {
                this._formats = [];
                helper('formats', p).then(r => {
                    if (this.sel === p) {
                        this._formats = r.formats ?? [];
                        this._actions();
                    }
                }).catch(() => {});
            }
            if (this._formats?.length) {
                a.add_child(label('Convert', 'dn-tiny', {style: 'padding-left: 6px;'}));
                for (const f of this._formats)
                    a.add_child(textBtn(f.toUpperCase(), () => this.convert(p, f), 'dn-pill dn-fmtbtn'));
            }
            a.add_child(iconBtn('user-trash-symbolic', () => this.n.tray.remove(p), {size: 13, tip: 'Take out of the tray (the file stays)'}));
        } else {
            const n = this.n.tray.files.length;
            a.add_child(label(n ? `${n} file${n > 1 ? 's' : ''} · click one for actions, double-click to open` : 'Files stay where they are; the tray only points at them', 'dn-tiny', {x_expand: true}));
            a.add_child(textBtn('Paste files', () => this.paste()));
            if (n) {
                a.add_child(textBtn('Copy all', () => this.copy(this.n.tray.files.map(f => f.path))));
                a.add_child(textBtn('Clear', () => this.n.tray.clear(), 'dn-link'));
            }
        }
        if (this._msg)
            a.add_child(label(this._msg, 'dn-tiny dn-msg'));
    }

    say(m) {
        this._msg = m;
        this._actions();
        GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 4, () => {
            if (this._msg === m) {
                this._msg = '';
                this._actions();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    paste() {
        const cb = St.Clipboard.get_default();
        const take = text => {
            const paths = (text ?? '').split(/\r?\n/).map(l => l.trim()).filter(l => l.startsWith('file://') || l.startsWith('/'))
                .map(l => (l.startsWith('file://') ? Gio.File.new_for_uri(l).get_path() : l)).filter(Boolean);
            const added = this.n.tray.add(paths);
            this.say(added ? `Added ${added}` : 'No files on the clipboard');
        };
        cb.get_mimetypes(St.ClipboardType.CLIPBOARD).includes('x-special/gnome-copied-files')
            ? cb.get_content(St.ClipboardType.CLIPBOARD, 'x-special/gnome-copied-files', (_c, bytes) => take(new TextDecoder().decode(bytes?.toArray?.() ?? new Uint8Array())))
            : cb.get_content(St.ClipboardType.CLIPBOARD, 'text/uri-list', (_c, bytes) => {
                const t = bytes ? new TextDecoder().decode(bytes.toArray()) : '';
                if (t)
                    take(t);
                else
                    cb.get_text(St.ClipboardType.CLIPBOARD, (_c2, tx) => take(tx));
            });
    }

    copy(paths) {
        const data = `copy\n${paths.map(fileUri).join('\n')}`;
        St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, 'x-special/gnome-copied-files', new GLib.Bytes(new TextEncoder().encode(data)));
        this.say(`Copied ${paths.length > 1 ? `${paths.length} files` : 'it'}: paste in Files`);
    }

    share(paths) {
        this.n.close();
        spawn(['python3', QS_SEND, ...paths]);
    }

    async convert(p, fmt) {
        this.say(`Converting to ${fmt.toUpperCase()}…`);
        this.n.hold('convert', true);
        try {
            const r = await helper('convert', p, fmt);
            this.n.tray.add([r.path]);
            this.sel = r.path;
            this._formats = null;
            this.sync();
            this.say(`Saved ${basename(r.path)}`);
        } catch (e) {
            this.say(`Could not convert: ${e.message.slice(0, 80)}`);
        }
        this.n.hold('convert', false);
    }

    dropMode(on) {
        this.zone.style_class = on ? 'dn-dropzone dn-drop-armed' : 'dn-dropzone';
        this.qs.style_class = on ? 'dn-qs-target dn-drop-armed' : 'dn-qs-target';
        if (!on) {
            this.zone.remove_style_pseudo_class('drop');
            this.qs.remove_style_pseudo_class('drop');
        }
    }

    dropHover(absX) {
        const [qx] = this.qs.get_transformed_position();
        const overQs = absX >= qx;
        if (overQs) {
            this.qs.add_style_pseudo_class('drop');
            this.zone.remove_style_pseudo_class('drop');
        } else {
            this.zone.add_style_pseudo_class('drop');
            this.qs.remove_style_pseudo_class('drop');
        }
    }

    dropped(files, text, absX) {
        const [qx] = this.qs.get_transformed_position();
        if (!files.length && text) {
            const paths = text.split(/\r?\n/).filter(l => l.startsWith('file://')).map(l => Gio.File.new_for_uri(l.trim()).get_path());
            files = paths;
        }
        if (!files.length)
            return;
        if (absX >= qx) {
            this.share(files);
        } else {
            const n = this.n.tray.add(files);
            this.say(n ? `Added ${n} to the tray` : 'Already in the tray');
        }
    }

    shown() {
        this.n.tray.prune();
    }

    destroy() {
        this.n.tray.disconnect(this._sig);
        this.actor.destroy();
    }
}

/* ============================================================ the open notch */
export class Pages {
    constructor(n) {
        this.n = n;
        this.cur = 'nook';
        this.page = null;
        this.header = box({style_class: 'dn-head'});
        this.stack = new St.Bin({x_align: Clutter.ActorAlign.FILL, y_align: Clutter.ActorAlign.START});
        n.openBox.add_child(this.header);
        n.openBox.add_child(this.stack);
        this.rebuild();
    }

    _enabled() {
        const t = this.n.conf.c.tabs;
        return TABS.filter(([k]) => k === 'nook' || t[k] || (k === 'lumi' && t[k] === undefined));
    }

    rebuild() {
        if (!this._enabled().some(([k]) => k === this.cur))
            this.cur = 'nook';
        this._header();
        this._mount(true);
    }

    _header() {
        const h = this.header;
        h.remove_all_children();
        for (const [k, name, ic] of this._enabled()) {
            const on = k === this.cur;
            const pill = k === 'nook' || k === 'tray';
            const b = new St.Button({style_class: `dn-tab${on ? ' dn-on' : ''}${pill ? '' : ' dn-tab-ic'}`, can_focus: true, accessible_name: name,
                child: pill ? box({style: 'spacing: 6px;'}, icon(ic, 13), label(name, '')) : icon(ic, 14)});
            b.connect('clicked', () => this.select(k));
            if (!pill) {
                b.connect('notify::hover', () => this._tip(b.hover ? name : ''));
            }
            h.add_child(b);
        }
        this.tip = label('', 'dn-tiny', {style: 'padding-left: 8px;'});
        h.add_child(this.tip);
        h.add_child(spacer());
        const dm = this.n._dm;
        const unread = !!dm?._indicator?.visible;
        h.add_child(iconBtn(unread ? 'notification-new-symbolic' : 'notifications-symbolic', () => this.n.openDateMenu(),
            {size: 14, cls: `dn-ib${unread ? ' dn-unread-btn' : ''}`, tip: 'Notifications and calendar'}));
        h.add_child(iconBtn('emblem-system-symbolic', () => {
            this.n.close();
            spawn(['env', 'DOTUI_PAGE=notch', 'python3', APP]);
        }, {size: 14, tip: 'Notch settings'}));
    }

    _tip(t) {
        if (this.tip)
            this.tip.text = t;
    }

    _mount(force = false) {
        if (this.page && !force && this.page._key === this.cur)
            return;
        const wasShown = this._shown;
        if (this.page) {
            if (wasShown)
                this.page.hidden?.();
            this.page.destroy?.();
            this.page = null;
        }
        const t = TABS.find(([k]) => k === this.cur);
        const C = t[0] === 'tray' ? TrayPage : t[0] === 'lumi' ? LumiPage : t[3];
        try {
            this.page = new C(this.n);
        } catch (e) {
            logError(e, `dot-ui notch page ${this.cur}`);
            this.page = {actor: label(`This tab hit a problem: ${e.message}`, 'dn-dim'), destroy() {
                this.actor.destroy();
            }};
        }
        this.page._key = this.cur;
        this.stack.set_child(this.page.actor);
        if (wasShown)
            this.page.shown?.();
    }

    select(k) {
        if (k === 'home')
            k = 'nook';     // shown as "Home"; 'nook' stays the internal name
        if (!this._enabled().some(([x]) => x === k))
            k = 'nook';
        if (k === this.cur && this.page)
            return;
        this.n.releaseKeys();
        this.cur = k;
        this._header();
        this._mount(true);
        this.n.relayout();
    }

    shown() {
        this._shown = true;
        this._header();
        this._mount();
        this.page?.shown?.();
        this.n.relayout(false);
        this.n.relayout();
    }

    hidden() {
        this._shown = false;
        this.page?.hidden?.();
        this.n.releaseKeys();
    }

    keysReleased() {
        this.page?.keysReleased?.();
    }

    dropMode(on) {
        if (on && this.cur !== 'tray')
            this.select('tray');
        this.page?.dropMode?.(on);
    }

    dropHover(x) {
        this.page?.dropHover?.(x);
    }

    dropped(files, text, x) {
        if (this.cur !== 'tray')
            this.select('tray');
        this.page?.dropped?.(files, text, x);
    }

    destroy() {
        if (this._shown)
            this.page?.hidden?.();
        this.page?.destroy?.();
        this.page = null;
    }
}

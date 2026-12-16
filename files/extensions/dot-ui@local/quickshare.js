/* DOT-UI · Quick Share: send and receive files with Android phones on the same Wi-Fi.
   The protocol runs in ~/dot-ui/quickshare (qs_daemon.py receives, qs_send.py sends). */
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {QuickMenuToggle} from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {fmtBytes, wrapped} from './common.js';
import {notch} from './notch/core.js';

const QS_DIR = GLib.build_filenamev([GLib.get_home_dir(), 'dot-ui', 'quickshare']);
const CONF = GLib.build_filenamev([GLib.get_user_config_dir(), 'dot-ui', 'quickshare.json']);
const ICON = 'send-to-symbolic';

function loadConf() {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(CONF)[1]));
    } catch {
        return {receive: false};
    }
}

function saveConf(c) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(CONF), 0o700);
    GLib.file_set_contents(CONF, JSON.stringify(c, null, 1));
}

function summary(files, texts) {
    if (files.length === 1)
        return `“${files[0].name}” (${fmtBytes(files[0].size)})`;
    if (files.length)
        return `${files.length} files (${fmtBytes(files.reduce((a, f) => a + f.size, 0))})`;
    return texts.length === 1 ? `“${texts[0]}”` : `${texts.length} texts`;
}

function launch(argv) {
    try {
        Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
    } catch (e) {
        logError(e, 'DOT-UI quick share');
    }
}

function showInFiles(path) {
    Gio.DBus.session.call('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1',
        'ShowItems', new GLib.Variant('(ass)', [[Gio.File.new_for_path(path).get_uri()], '']), null,
        Gio.DBusCallFlags.NONE, -1, null, null);
}

/* The question "accept this?" as a dialog in the middle of the screen, like AirDrop: a banner can be
   missed or taken over by the island, and the phone only waits so long. Enter does nothing on purpose,
   so typing elsewhere can never accept files by accident; Escape declines. */
const AskDialog = GObject.registerClass(
class AskDialog extends ModalDialog.ModalDialog {
    _init(e, onAnswer) {
        super._init({styleClass: 'fos-qs-ask', destroyOnClose: true});
        this._onAnswer = onAnswer;
        this._answered = false;
        this.contentLayout.add_child(new Dialog.MessageDialogContent({
            title: `${e.from} wants to share`,
            description: summary(e.files, e.texts),
        }));
        this.contentLayout.add_child(new St.Label({text: String(e.pin ?? ''), style_class: 'fos-qs-pin', x_align: Clutter.ActorAlign.CENTER}));
        this.contentLayout.add_child(new St.Label({text: 'Check that the phone shows the same PIN.', style_class: 'fos-qs-hint', x_align: Clutter.ActorAlign.CENTER}));
        this.addButton({label: 'Decline', action: () => this._finish(false), key: Clutter.KEY_Escape});
        this.addButton({label: 'Accept', action: () => this._finish(true)});
    }

    _finish(ok) {
        if (!this._answered) {
            this._answered = true;
            this._onAnswer(ok);
        }
        this.close();
    }

    /* the phone gave up or the time ran out */
    dismiss() {
        this._answered = true;
        this.close();
    }
});

export const QuickShareToggle = GObject.registerClass(
class QuickShareToggle extends QuickMenuToggle {
    _init() {
        super._init({title: 'Quick Share', iconName: ICON, toggleMode: true});
        this.menu.setHeader(ICON, 'Quick Share', 'Android phones on this Wi-Fi');
        this._conf = loadConf();
        this._proc = null;
        this._name = null;
        this._asks = new Map();
        this._dead = false;

        this._status = wrapped('', 'fos-qs-status');
        const statusItem = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        statusItem.add_child(this._status);
        this.menu.addMenuItem(statusItem);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Send Files to a Phone…', () => {
            Main.panel.closeQuickSettings?.();
            launch(['python3', GLib.build_filenamev([QS_DIR, 'qs_send.py'])]);
        }, 'document-send-symbolic');
        this.menu.addAction('Open Downloads', () => {
            Main.panel.closeQuickSettings?.();
            const dl = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) ?? GLib.get_home_dir();
            Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(dl).get_uri(), null);
        }, 'folder-download-symbolic');

        this.checked = !!this._conf.receive;
        this.connect('notify::checked', () => {
            this._conf.receive = this.checked;
            saveConf(this._conf);
            this._apply();
        });
        // the DOT-UI app's Quick Share page edits the same file: follow it
        this._confMon = Gio.File.new_for_path(CONF).monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._confMon.connect('changed', (_m, _f, _o, ev) => {
            if (ev !== Gio.FileMonitorEvent.CHANGES_DONE_HINT && ev !== Gio.FileMonitorEvent.CREATED)
                return;
            const want = !!loadConf().receive;
            if (want !== this.checked)
                this.checked = want;
        });
        this.connect('destroy', () => {
            this._confMon?.cancel();
            this._dead = true;
            this._stop();
            this._source?.destroy();
        });
        this._apply();
    }

    /* ---------- receiver process ---------- */
    _apply() {
        if (this.checked && !this._proc)
            this._start();
        else if (!this.checked && this._proc)
            this._stop();
        this._sync();
    }

    _start() {
        try {
            this._proc = Gio.Subprocess.new(['python3', GLib.build_filenamev([QS_DIR, 'qs_daemon.py'])],
                Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE);
        } catch (e) {
            this._error = e.message;
            this._proc = null;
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
                logError(e, 'DOT-UI quick share event');
            }
            read();
        });
        read();
        proc.wait_async(null, () => {
            if (this._proc !== proc || this._dead)
                return;
            this._proc = null;
            this._name = null;
            // it stopped on its own: try again in a few seconds while Quick Share is on
            if (this.checked && (this._restarts = (this._restarts ?? 0) + 1) <= 5)
                GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 5, () => {
                    if (!this._dead && this.checked && !this._proc)
                        this._start();
                    return GLib.SOURCE_REMOVE;
                });
            this._sync();
        });
    }

    _stop() {
        const proc = this._proc;
        this._proc = null;
        this._name = null;
        if (proc) {
            try {
                this._send({cmd: 'quit'});
                this._stdin?.close(null);
            } catch {}
            GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 3, () => {
                proc.force_exit();
                return GLib.SOURCE_REMOVE;
            });
        }
        for (const n of this._asks.values())
            n.destroy();
        this._asks.clear();
    }

    _send(obj) {
        this._stdin?.write_all(new TextEncoder().encode(`${JSON.stringify(obj)}\n`), null);
    }

    /* ---------- events from the receiver ---------- */
    _onEvent(e) {
        switch (e.ev) {
        case 'ready':
            this._name = e.name;
            this._error = null;
            this._restarts = 0;
            break;
        case 'error':
            this._error = e.error;
            break;
        case 'ask': {
            const dialog = new AskDialog(e, ok => this._answer(e.id, ok));
            dialog.connect('destroy', () => this._asks.delete(e.id));
            if (dialog.open()) {
                this._asks.set(e.id, {destroy: () => dialog.dismiss()});
                break;
            }
            dialog.destroy();       // the screen is locked or another dialog is up: fall back to a notification
            const n = this._notify(`${e.from} wants to share`,
                `${summary(e.files, e.texts)}\nPIN ${e.pin}: check the phone shows the same.`,
                [['Decline', () => this._answer(e.id, false)], ['Accept', () => this._answer(e.id, true)]],
                MessageTray.Urgency.CRITICAL);
            n.connect('destroy', () => this._asks.delete(e.id));
            this._asks.set(e.id, n);
            break;
        }
        case 'expired':
            this._asks.get(e.id)?.destroy();
            this._asks.delete(e.id);
            break;
        case 'started':
            this._progress = {from: e.from, done: 0, total: e.bytes};
            break;
        case 'progress':
            if (this._progress) {
                this._progress.done = e.done;
                this._progress.total = e.total;
            }
            break;
        case 'received': {
            this._progress = null;
            const paths = e.paths;
            const name = GLib.path_get_basename(paths[0]);
            this._notchReceived(e.from, paths);
            this._notify(`From ${e.from}`, paths.length === 1 ? `${name} is in Downloads` : `${paths.length} files are in Downloads`, [
                ['Show in Files', () => showInFiles(paths[0])],
                ['Open', () => Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(paths.length === 1 ? paths[0] : GLib.path_get_dirname(paths[0])).get_uri(), null)],
            ]);
            break;
        }
        case 'text': {
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, e.text);
            const short = e.text.length > 120 ? `${e.text.slice(0, 117)}…` : e.text;
            const actions = e.kind === 'url' && /^https?:\/\//i.test(e.text)
                ? [['Open Link', () => Gio.AppInfo.launch_default_for_uri(e.text, null)]] : [];
            this._notify(`${e.kind === 'url' ? 'Link' : 'Text'} from ${e.from}`, `${short}\nCopied to the clipboard.`, actions);
            break;
        }
        case 'declined':
            this._progress = null;
            break;
        case 'failed':
            this._progress = null;
            this._notify(`Transfer from ${e.from ?? 'phone'} stopped`, e.error ?? '', []);
            break;
        }
        this._sync();
    }

    _answer(id, accept) {
        this._send({cmd: 'answer', id, accept});
    }

    _notify(title, body, actions, urgency = MessageTray.Urgency.NORMAL) {
        if (!this._source) {
            this._source = new MessageTray.Source({title: 'Quick Share', iconName: ICON});
            this._source.connect('destroy', () => (this._source = null));
            Main.messageTray.add(this._source);
        }
        const n = new MessageTray.Notification({source: this._source, title, body, urgency});
        for (const [label, fn] of actions)
            n.addAction(label, fn);
        this._source.addNotification(n);
        return n;
    }

    _sync() {
        if (this._dead)
            return;
        let sub, text;
        if (!this.checked) {
            sub = 'Off';
            text = 'Phones can\'t see this laptop. You can still send files to a phone.';
        } else if (this._error) {
            sub = 'Problem';
            text = this._error;
        } else if (this._progress) {
            const p = this._progress.total ? Math.round(100 * this._progress.done / this._progress.total) : 0;
            sub = `Receiving ${p} %`;
            text = `Receiving from ${this._progress.from}…`;
        } else if (this._name) {
            sub = 'Visible';
            text = `Android phones on this Wi-Fi see “${this._name}” in their Quick Share list.`;
        } else {
            sub = 'Starting…';
            text = 'Getting ready…';
        }
        this.subtitle = sub;
        this._status.text = text;
        // the notch shows receiving progress beside the clock
        const N = notch();
        if (N && N.conf.c.live.quickshare) {
            const p = this._progress;
            N.setQuickShareEar(p ? `${p.total ? Math.round(100 * p.done / p.total) : 0}%` : null);
        }
    }

    _notchReceived(from, paths) {
        const N = notch();
        if (!N || !N.conf.c.live.quickshare)
            return;
        const name = GLib.path_get_basename(paths[0]);
        N.live.note(`From ${from}`, paths.length === 1 ? `${name} · in Downloads` : `${paths.length} files · in Downloads`, ICON, 5000);
        N.tray.add(paths);
    }
});

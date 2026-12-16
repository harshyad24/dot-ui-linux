// dot-ui notch on the session bus: org.dotui.Notch at /org/dotui/Notch (name owned: org.dotui.Notch).
//   ~/.local/bin/dotui-notch open|close|toggle|tab X|timer 5m|focus|peek …  and the Claude Code hook use it.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const XML = `<node><interface name="org.dotui.Notch">
  <method name="Open"><arg type="s" name="tab" direction="in"/></method>
  <method name="Close"/>
  <method name="Toggle"/>
  <method name="Timer"><arg type="s" name="cmd" direction="in"/><arg type="u" name="secs" direction="in"/></method>
  <method name="Focus"><arg type="s" name="cmd" direction="in"/></method>
  <method name="Peek"><arg type="s" name="title" direction="in"/><arg type="s" name="body" direction="in"/><arg type="s" name="icon" direction="in"/></method>
  <method name="Ask"><arg type="s" name="json" direction="in"/><arg type="s" name="choice" direction="out"/></method>
  <method name="AddToTray"><arg type="as" name="paths" direction="in"/></method>
  <method name="State"><arg type="s" name="json" direction="out"/></method>
</interface></node>`;

export class NotchDBus {
    constructor(n) {
        this.n = n;
        this._impl = Gio.DBusExportedObject.wrapJSObject(XML, this);
        this._impl.export(Gio.DBus.session, '/org/dotui/Notch');
        this._own = Gio.bus_own_name(Gio.BusType.SESSION, 'org.dotui.Notch', Gio.BusNameOwnerFlags.REPLACE, null, null, null);
    }

    Open(tab) {
        this.n.open(tab || null);
    }

    Close() {
        this.n.close();
    }

    Toggle() {
        this.n.toggle();
    }

    Timer(cmd, secs) {
        const t = this.n.timers;
        switch (cmd) {
        case 'start': t.startTimer(secs); break;
        case 'add': t.addTimer(secs); break;
        case 'pause': t.pauseTimer(); break;
        case 'stop': t.stopTimer(); break;
        case 'stopwatch': t.watchToggle(); break;
        case 'lap': t.watchLap(); break;
        case 'reset': t.watchReset(); break;
        }
    }

    Focus(cmd) {
        const t = this.n.timers;
        if (cmd === 'start' || cmd === 'focus')
            t.startFocus('focus');
        else if (cmd === 'break')
            t.startFocus('break');
        else if (cmd === 'pause')
            t.pauseFocus();
        else if (cmd === 'skip')
            t.skipFocus();
        else if (cmd === 'stop')
            t.stopFocus();
    }

    Peek(title, body, icon) {
        this.n.live.note(title, body, icon || 'dialog-information-symbolic');
    }

    /** {id, title, detail, icon, buttons: [[key, label, style]], timeout_key, secs, kind} -> chosen key */
    AskAsync([json], invocation) {
        let a;
        try {
            a = JSON.parse(json);
        } catch {
            invocation.return_value(new GLib.Variant('(s)', ['ask']));
            return;
        }
        if (a.kind === 'claude' && !this.n.conf.c.live.claude) {
            invocation.return_value(new GLib.Variant('(s)', [a.timeout_key ?? 'ask']));
            return;
        }
        this.n.live.ask({
            id: a.id ?? `ask-${GLib.uuid_string_random().slice(0, 6)}`,
            title: a.title ?? 'Question',
            detail: a.detail ?? '',
            iconName: a.icon ?? 'dialog-question-symbolic',
            buttons: a.buttons ?? [['yes', 'Yes', 'dn-red'], ['no', 'No']],
            timeoutKey: a.timeout_key ?? 'ask',
            secs: Math.max(5, Math.min(600, a.secs ?? 110)),
        }).then(k => invocation.return_value(new GLib.Variant('(s)', [k])));
    }

    AddToTray(paths) {
        this.n.tray.add(paths);
    }

    State() {
        const n = this.n, t = n.timers;
        return JSON.stringify({
            mode: n.mode, tab: n.pages.cur,
            timer: t.timer ? Math.round(t.timerLeft()) : null,
            focus: t.focus ? {phase: t.focus.phase, left: Math.round(t.focusLeft())} : null,
            stopwatch: t.watch ? Math.round(t.watchTime()) : null,
            media: n.media.state(),
        });
    }

    destroy() {
        this._impl.unexport();
        Gio.bus_unown_name(this._own);
    }
}

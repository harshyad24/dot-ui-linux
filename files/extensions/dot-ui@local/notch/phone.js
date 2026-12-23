// dot-ui notch: phone calls from dot-ui Phone (org.dotui.PhoneService, Bluetooth hands-free).
// Incoming call: name + Answer / Decline. On a call: name, timer, mute, hang up; click opens the Phone app.
// While the notch runs it tells the Phone service so, and the service then shows no notification for calls.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import {box, vbox, label, icon, clearSource, fmtClock} from './util.js';

const NAME = 'org.dotui.PhoneService';
const PATH = '/org/dotui/PhoneService';
const IFACE = 'org.dotui.PhoneService';
const ORDER = ['incoming', 'waiting', 'active', 'dialing', 'alerting', 'held'];
const STATE = {incoming: 'Incoming call', waiting: 'Call waiting', dialing: 'Calling…', alerting: 'Ringing…', active: '', held: 'On hold'};

function roundBtn(iconName, cls, tip, cb) {
    const b = new St.Button({style_class: `dn-callbtn ${cls}`, child: icon(iconName, 16), can_focus: true,
        accessible_name: tip, y_align: Clutter.ActorAlign.CENTER});
    b.connect('clicked', () => cb(b));
    return b;
}

export class PhoneLive {
    constructor(n) {
        this.n = n;
        this.calls = [];
        this.muted = false;
        this._bus = Gio.DBus.session;
        this._sig = this._bus.signal_subscribe(NAME, IFACE, 'Event', PATH, null, Gio.DBusSignalFlags.NONE,
            (_c, _s, _p, _i, _n, params) => {
                const [kind, data] = params.deep_unpack();
                if (kind === 'state') {
                    try {
                        this._state(JSON.parse(data));
                    } catch {}
                }
            });
        // say hello whenever the Phone service (re)starts, then read its state
        this._watch = Gio.bus_watch_name(Gio.BusType.SESSION, NAME, Gio.BusNameWatcherFlags.NONE,
            () => this._hello(), () => this._state({calls: []}));
    }

    _call(method, params = {}) {
        return new Promise((resolve, reject) => {
            this._bus.call(NAME, PATH, IFACE, 'Call', new GLib.Variant('(ss)', [method, JSON.stringify(params)]),
                null, Gio.DBusCallFlags.NONE, 15000, null, (c, r) => {
                    try {
                        const out = JSON.parse(c.call_finish(r).deep_unpack()[0]);
                        out.ok ? resolve(out.data) : reject(new Error(out.error));
                    } catch (e) {
                        reject(e);
                    }
                });
        });
    }

    async _hello() {
        try {
            await this._call('shell_hello');
            this._state(await this._call('state'));
        } catch (e) {
            console.debug(`dot-ui notch phone: ${e.message}`);
        }
    }

    _state(st) {
        this.muted = !!st.muted;
        this.calls = (st.calls || []).slice().sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
        const c = this.calls[0];
        const key = c ? `${c.path}|${c.state}|${this.muted}|${c.name}` : '';
        if (key === this._key)
            return;
        this._key = key;
        this._tick = clearSource(this._tick);
        const live = this.n.live;
        if (!c) {
            if (live.cur?.id === 'call')
                live.end();
            live.queue = live.queue.filter(q => q.id !== 'call');
            return;
        }
        const ringing = c.state === 'incoming' || c.state === 'waiting';
        live.push({
            id: 'call', sticky: true, ms: 0,
            click: ringing ? null : () => this._openApp(),
            build: () => this._build(c, ringing),
        });
    }

    _build(c, ringing) {
        const who = c.name || c.number || 'Unknown';
        const sub = label(ringing ? `${STATE[c.state]}${c.name && c.name !== c.number ? ` · ${c.number}` : ''}`
            : STATE[c.state] || '', ringing ? 'dn-peek-sub' : 'dn-peek-sub dn-call-time');
        const ic = new St.Bin({style_class: `dn-peek-ic dn-call-ic${ringing ? ' dn-ringing' : ''}`,
            child: icon('call-start-symbolic', 20), y_align: Clutter.ActorAlign.CENTER});
        let right;
        if (ringing) {
            right = box({style: 'spacing: 10px; padding-left: 12px;'},
                roundBtn('call-stop-symbolic', 'dn-callbtn-end', 'Decline', () => this._call('hangup', {path: c.path}).catch(() => {})),
                roundBtn('call-start-symbolic', 'dn-callbtn-answer', 'Answer', () => this._call('answer', {path: c.path}).catch(() => {})));
        } else {
            right = box({style: 'spacing: 10px; padding-left: 12px;'},
                roundBtn(this.muted ? 'microphone-disabled-symbolic' : 'audio-input-microphone-symbolic',
                    `dn-callbtn-mute${this.muted ? ' dn-on' : ''}`, this.muted ? 'Unmute' : 'Mute',
                    () => this._call('mute', {on: !this.muted}).catch(() => {})),
                roundBtn('call-stop-symbolic', 'dn-callbtn-end', 'Hang up', () => this._call('hangup', {path: c.path}).catch(() => {})));
            if (c.state === 'active') {
                const t = () => {
                    sub.text = `${fmtClock(Date.now() / 1000 - c.since)}${this.muted ? ' · muted' : ''}`;
                };
                t();
                this._tick = clearSource(this._tick);
                this._tick = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, () => {
                    if (!sub.get_stage())
                        return GLib.SOURCE_CONTINUE;
                    t();
                    return GLib.SOURCE_CONTINUE;
                });
            }
        }
        return box({style_class: `dn-peek dn-wide dn-call${ringing ? ' dn-call-ringing' : ''}`},
            ic, vbox({x_expand: true, y_align: Clutter.ActorAlign.CENTER}, label(who, 'dn-peek-title'), sub), right);
    }

    _openApp() {
        try {
            Gio.DesktopAppInfo.new('org.dotui.Phone.desktop')?.launch([], null);
        } catch (e) {
            console.debug(`dot-ui notch phone: ${e.message}`);
        }
    }

    destroy() {
        this._tick = clearSource(this._tick);
        if (this._sig)
            this._bus.signal_unsubscribe(this._sig);
        if (this._watch)
            Gio.bus_unwatch_name(this._watch);
        this._sig = this._watch = 0;
    }
}

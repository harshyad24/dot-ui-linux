#!/usr/bin/env python3
"""dot-ui Phone — calls and messages from your phone on this computer, over Bluetooth only.

Nothing is installed on the phone. It uses the standard Bluetooth profiles that car kits use:
  calls     HFP hands-free  -> PipeWire's own call service (org.pipewire.Telephony, session bus;
                               switched on by ~/.config/wireplumber/wireplumber.conf.d/51-dot-ui-phone.conf)
  contacts  PBAP            -> BlueZ obexd (org.bluez.obex, session bus)
  recents   PBAP call history
  messages  MAP             -> BlueZ obexd

This service owns org.dotui.PhoneService on the session bus. The Phone app and the shell talk to it with
  Call(method, json) -> json        GetState() -> json        signal Event(kind, json)
When the phone connects, contacts, recent calls and messages sync by themselves.
TEMPORARY MEMORY: all of it lives only in this process's memory while the phone is connected. Nothing is written
to disk, and everything is erased the moment the phone disconnects (or this service stops).

  phone_daemon.py            run (a user service starts it at login)
  DOTUI_PHONE_FAKE=1         a made-up demo phone, for tests and films (no Bluetooth used)
"""
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

import gi
from gi.repository import Gio, GLib  # noqa: E402

HOME = Path.home()
CONF = Path(os.environ.get('XDG_CONFIG_HOME', HOME / '.config')) / 'dot-ui' / 'phone.json'
RUN = Path(os.environ.get('XDG_RUNTIME_DIR', '/tmp'))
# the log survives a reboot (for finding problems) but never holds names, numbers or message text
LOG = Path(os.environ.get('XDG_CACHE_HOME', HOME / '.cache')) / 'dot-ui' / 'phone.log'
FAKE = bool(os.environ.get('DOTUI_PHONE_FAKE'))

SLOW = {'send', 'sync'}       # these talk to the phone for seconds: answered from a worker thread
BUS_NAME = 'org.dotui.PhoneService'
OBJ = '/org/dotui/PhoneService'
IFACE_XML = '''<node><interface name="org.dotui.PhoneService">
  <method name="GetState"><arg type="s" direction="out"/></method>
  <method name="Call"><arg name="method" type="s" direction="in"/><arg name="params" type="s" direction="in"/>
    <arg type="s" direction="out"/></method>
  <signal name="Event"><arg name="kind" type="s"/><arg name="data" type="s"/></signal>
</interface></node>'''

UUID_HFP_AG = '0000111f-0000-1000-8000-00805f9b34fb'
UUID_PBAP = '0000112f-0000-1000-8000-00805f9b34fb'
UUID_MAP = '00001132-0000-1000-8000-00805f9b34fb'


def log(*a):
    try:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        if LOG.exists() and LOG.stat().st_size > 400_000:
            LOG.replace(LOG.with_suffix('.old.log'))
        with open(LOG, 'a') as f:
            f.write(time.strftime('%H:%M:%S ') + ' '.join(str(x) for x in a) + '\n')
    except OSError:
        pass


def unpack(v):
    return v.unpack() if isinstance(v, GLib.Variant) else v


def digits(n):
    """Last 10 digits: the same person whether the number is written +91 98…, 098… or 98…"""
    d = re.sub(r'\D', '', n or '')
    return d[-10:]


def clean_number(n):
    n = (n or '').strip()
    if not re.fullmatch(r'[0-9+*#,;pPwW ()\-.]{1,40}', n):
        raise ValueError('That is not a phone number')
    return re.sub(r'[ ()\-.]', '', n)


# ---------------------------------------------------------------- vCards (contacts, call history)

def _vcard_unfold(text):
    return re.sub(r'\r?\n[ \t]', '', text)


def _qp_decode(s):
    import quopri
    try:
        return quopri.decodestring(s.encode()).decode('utf-8', 'replace')
    except Exception:  # noqa: BLE001
        return s


def parse_vcards(text):
    """[{name, numbers:[{type, number}], call:{kind, when}}] from a PBAP vCard list (2.1 or 3.0)."""
    out = []
    for block in re.findall(r'BEGIN:VCARD(.*?)END:VCARD', _vcard_unfold(text), re.S | re.I):
        card = {'name': '', 'numbers': []}
        for line in block.splitlines():
            if ':' not in line:
                continue
            head, val = line.split(':', 1)
            parts = head.split(';')
            key = parts[0].upper().split('.')[-1]
            params = [p.upper() for p in parts[1:]]
            if any('QUOTED-PRINTABLE' in p for p in params):
                val = _qp_decode(val)
            if key == 'FN' and val.strip():
                card['name'] = val.strip()
            elif key == 'N' and not card['name']:
                bits = [b for b in val.split(';') if b.strip()]
                card['name'] = ' '.join(reversed(bits[:2])).strip()
            elif key == 'TEL' and val.strip():
                kind = next((t.split('=')[-1].lower() for t in params
                             if any(w in t for w in ('CELL', 'HOME', 'WORK', 'MAIN', 'FAX'))), 'mobile')
                card['numbers'].append({'type': 'mobile' if kind == 'cell' else kind, 'number': val.strip()})
            elif key == 'X-IRMC-CALL-DATETIME':
                kind = next((p.split('=')[-1].lower() for p in params
                             if any(w in p for w in ('MISSED', 'RECEIVED', 'DIALED'))), 'call')
                card['call'] = {'kind': kind, 'when': _iso(val.strip())}
        if card['name'] or card['numbers']:
            out.append(card)
    return out


def _iso(ts):
    """20261222T101500 (or with Z / +0530) -> 2026-12-22T10:15:00"""
    m = re.match(r'(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})', ts or '')
    return f'{m[1]}-{m[2]}-{m[3]}T{m[4]}:{m[5]}:{m[6]}' if m else ''


# ---------------------------------------------------------------- bMessage (MAP)

def bmessage(number, text):
    body = f'BEGIN:MSG\r\n{text}\r\nEND:MSG\r\n'
    return ('BEGIN:BMSG\r\nVERSION:1.0\r\nSTATUS:READ\r\nTYPE:SMS_GSM\r\nFOLDER:TELECOM/MSG/OUTBOX\r\n'
            'BEGIN:BENV\r\nBEGIN:VCARD\r\nVERSION:2.1\r\nN:\r\n'
            f'TEL:{number}\r\nEND:VCARD\r\n'
            'BEGIN:BBODY\r\nCHARSET:UTF-8\r\n'
            f'LENGTH:{len(body.encode())}\r\n{body}END:BBODY\r\nEND:BENV\r\nEND:BMSG\r\n')


def bmessage_text(raw):
    m = re.search(r'BEGIN:MSG\r?\n(.*?)\r?\nEND:MSG', raw, re.S)
    return m[1] if m else ''


# ---------------------------------------------------------------- the service

class Phone:
    def __init__(self):
        self.mem = {}                    # TEMPORARY MEMORY: contacts / recents / messages, only while connected
        self.shell = None                # the notch (shell) handles call alerts while it is running
        self.ag_seen = 0.0
        self.hfp_try = 0.0
        self.session = Gio.bus_get_sync(Gio.BusType.SESSION)
        self.system = None if FAKE else Gio.bus_get_sync(Gio.BusType.SYSTEM)
        self.conf = self._load_conf()
        self.adapter = None              # BlueZ adapter path
        self.powered = False
        self.devices = {}                # path -> props (phones only)
        self.ags = {}                    # telephony audio gateway path -> address
        self.calls = {}                  # call path -> {number, name, state, incoming, since, ag}
        self.muted = False
        self.loops = {}                  # 'in'/'out' -> Popen (pw-loopback while a call is on this computer)
        self.sync = {'contacts': '', 'recents': '', 'messages': '', 'at': ''}
        self.syncing = False
        self.was_connected = set()
        self.names = {}                  # last 10 digits -> contact name
        self.notes = {}                  # notification id -> call path
        self.obex_sessions = {}          # target -> session path
        self.obex_lock = threading.Lock()  # one phone transfer at a time
        self._load_names()
        self._own()
        if FAKE:
            self._fake_init()
        else:
            self._watch_bluez()
            self._watch_telephony()
            self._watch_obex()
        self._watch_notifications()
        GLib.timeout_add_seconds(60, self._poll)
        if not FAKE:
            GLib.timeout_add_seconds(2, self._reconcile)

    # ---- config and storage

    def _load_conf(self):
        try:
            return json.loads(CONF.read_text())
        except (OSError, ValueError):
            return {}

    def _save_conf(self):
        CONF.parent.mkdir(parents=True, exist_ok=True)
        CONF.write_text(json.dumps(self.conf, indent=2))

    def _read(self, name, default):
        return self.mem.get(name, default)

    def _write(self, name, data):
        self.mem[name] = data

    def forget(self):
        """Erases everything synced from the phone (on disconnect: nothing is kept)."""
        self.mem = {}
        self.names = {}
        self.sync = {'contacts': '', 'recents': '', 'messages': '', 'at': ''}
        self.emit('cleared', {})

    def _load_names(self):
        self.names = {}
        for c in self._read('contacts.json', []):
            for n in c.get('numbers', []):
                if digits(n['number']):
                    self.names.setdefault(digits(n['number']), c['name'])

    def name_for(self, number, fallback=''):
        return self.names.get(digits(number)) or fallback or number

    # ---- D-Bus: our own service

    def _own(self):
        info = Gio.DBusNodeInfo.new_for_xml(IFACE_XML).interfaces[0]
        self.session.register_object(OBJ, info, self._on_method, None, None)
        Gio.bus_own_name_on_connection(self.session, BUS_NAME, Gio.BusNameOwnerFlags.NONE, None,
                                       lambda *_: (log('name lost: another Phone service runs'), loop.quit()))

    def emit(self, kind, data=None):
        self.session.emit_signal(None, OBJ, BUS_NAME, 'Event',
                                 GLib.Variant('(ss)', (kind, json.dumps(data if data is not None else {}, default=str))))

    def changed(self):
        self.emit('state', self.state())

    def _on_method(self, _conn, sender, _path, _iface, method, params, inv):
        try:
            if method == 'Call' and params.unpack()[0] == 'shell_hello':
                self._shell_hello(sender)
            if method == 'GetState':
                inv.return_value(GLib.Variant('(s)', (json.dumps(self.state(), default=str),)))
                return
            name, raw = params.unpack()
            args = json.loads(raw or '{}')
            fn = getattr(self, 'api_' + name, None)
            if not fn:
                raise ValueError(f'unknown method {name}')
            if name in SLOW:
                threading.Thread(target=self._slow, args=(fn, args, inv), daemon=True).start()
                return
            res = fn(**args)
            inv.return_value(GLib.Variant('(s)', (json.dumps({'ok': True, 'data': res}, default=str),)))
        except Exception as e:  # noqa: BLE001 — the app shows it
            log('error', method, e)
            inv.return_value(GLib.Variant('(s)', (json.dumps({'ok': False, 'error': str(e)}),)))

    def _slow(self, fn, args, inv):
        try:
            with self.obex_lock:
                res = fn(**args)
            inv.return_value(GLib.Variant('(s)', (json.dumps({'ok': True, 'data': res}, default=str),)))
        except Exception as e:  # noqa: BLE001
            msg = e.message if isinstance(e, GLib.Error) else str(e)
            log('error', fn.__name__, msg)
            inv.return_value(GLib.Variant('(s)', (json.dumps({'ok': False, 'error': msg}),)))

    def _bg(self, fn, *a):
        def run():
            with self.obex_lock:
                try:
                    fn(*a)
                except Exception as e:  # noqa: BLE001
                    log('background', fn.__name__, e)
        threading.Thread(target=run, daemon=True).start()

    # ---- state

    def address(self):
        if FAKE:
            return 'FA:KE:00:00:00:01'
        chosen = self.conf.get('address')
        if chosen and any(d.get('Address') == chosen for d in self.devices.values()):
            return chosen
        con = [d['Address'] for d in self.devices.values() if d.get('Connected')]
        return con[0] if con else chosen

    def phone(self):
        a = self.address()
        d = next((d for d in self.devices.values() if d.get('Address') == a), None)
        if not d:
            return None
        return {'address': a, 'name': d.get('Alias') or d.get('Name') or a, 'connected': bool(d.get('Connected')),
                'calls': any(v == a for v in self.ags.values()), 'battery': d.get('Battery'),
                'kind': 'iphone' if self._is_apple(d) else 'android'}

    @staticmethod
    def _is_apple(d):
        name = (d.get('Name') or d.get('Alias') or '').lower()
        return 'iphone' in name or (d.get('Modalias') or '').startswith('bluetooth:v004C')

    def state(self):
        return {
            'fake': FAKE,
            'bluetooth': 'on' if self.powered else ('off' if self.adapter else 'none'),
            'phones': [{'address': d.get('Address'), 'name': d.get('Alias') or d.get('Name'),
                        'connected': bool(d.get('Connected')), 'chosen': d.get('Address') == self.address()}
                       for d in self.devices.values()],
            'phone': self.phone(),
            'calls': [dict(v, path=k) for k, v in self.calls.items()],
            'muted': self.muted,
            'sync': self.sync,
            'syncing': self.syncing,
        }

    # ---- BlueZ (system bus): adapter, paired phones, connection

    def _watch_bluez(self):
        om = Gio.DBusProxy.new_sync(self.system, Gio.DBusProxyFlags.DO_NOT_AUTO_START, None, 'org.bluez', '/',
                                    'org.freedesktop.DBus.ObjectManager', None)
        self.system.signal_subscribe('org.bluez', 'org.freedesktop.DBus.ObjectManager', None, '/', None,
                                     Gio.DBusSignalFlags.NONE, self._bluez_om, None)
        self.system.signal_subscribe('org.bluez', 'org.freedesktop.DBus.Properties', 'PropertiesChanged', None, None,
                                     Gio.DBusSignalFlags.NONE, self._bluez_props, None)
        try:
            objs = om.call_sync('GetManagedObjects', None, Gio.DBusCallFlags.NONE, 5000, None).unpack()[0]
        except GLib.Error as e:
            log('bluez not available', e.message)
            return
        for path, ifaces in objs.items():
            self._bluez_add(path, ifaces)
        self._after_bluez()

    def _bluez_add(self, path, ifaces):
        if 'org.bluez.Adapter1' in ifaces and not self.adapter:
            self.adapter = path
            self.powered = bool(ifaces['org.bluez.Adapter1'].get('Powered'))
        d = ifaces.get('org.bluez.Device1')
        if d and d.get('Paired') and self._is_phone(d):
            self.devices[path] = dict(d)
        if 'org.bluez.Battery1' in ifaces and path in self.devices:
            self.devices[path]['Battery'] = ifaces['org.bluez.Battery1'].get('Percentage')

    @staticmethod
    def _is_phone(d):
        uuids = set(d.get('UUIDs') or [])
        return d.get('Icon') == 'phone' or ((d.get('Class') or 0) >> 8) & 0x1F == 2 or UUID_HFP_AG in uuids

    def _bluez_om(self, _c, _s, _p, _i, sig, params, _u):
        path, data = params.unpack()
        if sig == 'InterfacesAdded':
            self._bluez_add(path, data)
        elif sig == 'InterfacesRemoved':
            if 'org.bluez.Device1' in data:
                self.devices.pop(path, None)
            if 'org.bluez.Adapter1' in data and path == self.adapter:
                self.adapter, self.powered = None, False
        self._after_bluez()

    def _bluez_props(self, _c, _s, path, _i, _sig, params, _u):
        iface, changed, _inv = params.unpack()
        if iface == 'org.bluez.Adapter1' and path == self.adapter and 'Powered' in changed:
            self.powered = bool(changed['Powered'])
        elif iface == 'org.bluez.Device1':
            if path in self.devices:
                self.devices[path].update(changed)
            elif changed.get('Paired'):
                self._reload_device(path)
        elif iface == 'org.bluez.Battery1' and path in self.devices:
            self.devices[path]['Battery'] = changed.get('Percentage', self.devices[path].get('Battery'))
        else:
            return
        self._after_bluez()

    def _reload_device(self, path):
        try:
            p = Gio.DBusProxy.new_sync(self.system, Gio.DBusProxyFlags.NONE, None, 'org.bluez', path,
                                       'org.freedesktop.DBus.Properties', None)
            d = p.call_sync('GetAll', GLib.Variant('(s)', ('org.bluez.Device1',)), Gio.DBusCallFlags.NONE, 3000, None).unpack()[0]
            if d.get('Paired') and self._is_phone(d):
                self.devices[path] = dict(d)
        except GLib.Error:
            pass

    def _after_bluez(self):
        a = self.address()
        con = {d['Address'] for d in self.devices.values() if d.get('Connected')}
        if a in con and a not in self.was_connected:
            log('phone connected', a)
            self._load_names()
            # hands-free first (calls), then the sync once the phone has settled
            GLib.timeout_add_seconds(2, lambda: (self._connect_hfp(a), False)[1])
            GLib.timeout_add_seconds(6, lambda: (self._bg(self.api_sync), False)[1])
        if a not in con and a in self.was_connected:
            log('phone disconnected', a, '- synced data erased')
            self.obex_sessions.clear()
            self.forget()
        self.was_connected = con
        self.changed()

    def _device_path(self, addr):
        return next((p for p, d in self.devices.items() if d.get('Address') == addr), None)

    def _connect_hfp(self, addr):
        if any(v == addr for v in self.ags.values()):
            return
        path = self._device_path(addr)
        if not path:
            return
        self.system.call(
            'org.bluez', path, 'org.bluez.Device1', 'ConnectProfile', GLib.Variant('(s)', (UUID_HFP_AG,)), None,
            Gio.DBusCallFlags.NONE, 20000, None, lambda c, r: self._done(c, r, 'hands-free connect'))

    def _done(self, conn, res, what):
        try:
            conn.call_finish(res)
        except GLib.Error as e:
            log(what, 'failed:', e.message)

    # ---- PipeWire telephony (session bus): calls

    def _watch_telephony(self):
        # calls are listed by each phone link (/org/pipewire/Telephony/agN is its own ObjectManager), so no path filter
        self.session.signal_subscribe('org.pipewire.Telephony', 'org.freedesktop.DBus.ObjectManager', None,
                                      None, None, Gio.DBusSignalFlags.NONE, self._tel_om, None)
        self.session.signal_subscribe('org.pipewire.Telephony', 'org.freedesktop.DBus.Properties', 'PropertiesChanged',
                                      None, None, Gio.DBusSignalFlags.NONE, self._tel_props, None)
        try:
            objs = self._tel_objects(3000)
            for path, ifaces in objs.items():
                self._tel_add(path, ifaces)
        except GLib.Error as e:
            log('telephony service not available (is 51-dot-ui-phone.conf in place?):', e.message)
        self.changed()

    def _tel_objects(self, timeout):
        """Phone links and their calls. Each link (agN) lists its own calls, so ask each one too."""
        def managed(path):
            return self.session.call_sync('org.pipewire.Telephony', path, 'org.freedesktop.DBus.ObjectManager',
                                          'GetManagedObjects', None, None, Gio.DBusCallFlags.NO_AUTO_START,
                                          timeout, None).unpack()[0]
        objs = dict(managed('/org/pipewire/Telephony'))
        for path, ifaces in list(objs.items()):
            if 'org.pipewire.Telephony.AudioGateway1' in ifaces:
                try:
                    objs.update(managed(path))
                except GLib.Error:
                    pass
        return objs

    def _tel_add(self, path, ifaces):
        ag = ifaces.get('org.pipewire.Telephony.AudioGateway1')
        if ag is not None and path not in self.ags:
            self.ags[path] = (ag.get('Address') or '').upper()
            log('calls available from', self.ags[path])
        c = ifaces.get('org.pipewire.Telephony.Call1')
        if c is not None:
            number = c.get('LineIdentification') or ''
            st = c.get('State') or ''
            if path in self.calls:                      # already known: only the state may have moved on
                self._call_state(path, st, number, c.get('Name'))
                return
            self.calls[path] = {'number': number, 'name': self.name_for(number, c.get('Name')), 'state': st,
                                'incoming': st in ('incoming', 'waiting'), 'since': time.time(),
                                'ag': path.rsplit('/', 1)[0]}
            log('call', path, st)
            self._call_changed(path)

    def _call_state(self, path, st, number='', name=None):
        c = self.calls[path]
        moved = st and st != c['state']
        if moved:
            if st == 'active':
                c['since'] = time.time()
            log('call', path, c['state'], '->', st)
            c['state'] = st
        if number and number != c['number']:
            c['number'] = number
            c['name'] = self.name_for(number, name or c.get('name'))
            moved = True
        if moved:
            self._call_changed(path)
            self.changed()

    def _call_removed(self, path):
        c = self.calls.pop(path, None)
        if not c:
            return
        log('call ended', path)
        self._close_note(path)
        self._log_call(c)
        if not self.calls:
            self._audio(False)
            self.muted = False
        self.emit('call-ended', dict(c, path=path))

    def _reconcile(self):
        """Every 2 s while a phone is connected: the truth from PipeWire, in case an announcement was missed.
        Also brings the hands-free (calls) link back when the phone dropped it."""
        p = self.phone()
        if not p or not p['connected']:
            return GLib.SOURCE_CONTINUE
        try:
            objs = self._tel_objects(1500)
        except GLib.Error:
            objs = {}
        ags = {k: (v['org.pipewire.Telephony.AudioGateway1'].get('Address') or '').upper()
               for k, v in objs.items() if 'org.pipewire.Telephony.AudioGateway1' in v}
        calls = {k: v['org.pipewire.Telephony.Call1'] for k, v in objs.items() if 'org.pipewire.Telephony.Call1' in v}
        changed = ags != self.ags
        if changed:
            log('calls link', 'up' if ags else 'down')
        self.ags = ags
        for k, c in calls.items():
            if k not in self.calls:
                log('call found by check', k)
            self._tel_add(k, {'org.pipewire.Telephony.Call1': c})
        for k in [k for k in self.calls if k not in calls]:
            self._call_removed(k)
            changed = True
        now = time.time()
        if any(v == p['address'].upper() for v in self.ags.values()):
            self.ag_seen = now
        elif now - self.hfp_try > 20:
            self.hfp_try = now
            log('calls link missing: reconnecting hands-free')
            self._connect_hfp(p['address'])
        if changed:
            self.changed()
        return GLib.SOURCE_CONTINUE

    def _tel_om(self, _c, _s, _p, _i, sig, params, _u):
        path, data = params.unpack()
        if sig == 'InterfacesAdded':
            self._tel_add(path, data)
        elif sig == 'InterfacesRemoved':
            if 'org.pipewire.Telephony.AudioGateway1' in data:
                self.ags.pop(path, None)
            if 'org.pipewire.Telephony.Call1' in data:
                self._call_removed(path)
        self.changed()

    def _tel_props(self, _c, _s, path, _i, _sig, params, _u):
        iface, changed, _inv = params.unpack()
        if iface != 'org.pipewire.Telephony.Call1' or path not in self.calls:
            return
        self._call_state(path, changed.get('State', ''), changed.get('LineIdentification', ''), changed.get('Name'))

    def _call_changed(self, path):
        c = self.calls.get(path)
        if not c:
            return
        if c['state'] in ('incoming', 'waiting'):
            self._notify_call(path, c)
        else:
            self._close_note(path)
        # call audio through this computer while any call is live here
        self._audio(any(v['state'] in ('active', 'dialing', 'alerting', 'held') for v in self.calls.values()))
        self.emit('call', dict(c, path=path))

    def _log_call(self, c):
        rec = self._read('recents.json', [])
        kind = 'missed' if c.get('incoming') and c['state'] in ('incoming', 'waiting') else (
            'received' if c.get('incoming') else 'dialed')
        rec.insert(0, {'number': c['number'], 'name': c['name'], 'kind': kind,
                       'when': time.strftime('%Y-%m-%dT%H:%M:%S'), 'local': True})
        self._write('recents.json', rec[:500])

    def _ag_for_phone(self):
        a = (self.address() or '').upper()
        return next((p for p, v in self.ags.items() if v == a), None) or next(iter(self.ags), None)

    # ---- call audio: the phone's voice to the speakers, the microphone to the phone

    def _bt_nodes(self):
        a = (self.address() or '').upper()
        try:
            dump = json.loads(subprocess.run(['pw-dump'], capture_output=True, text=True, timeout=5).stdout or '[]')
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return None, None
        src = sink = None
        for o in dump:
            p = (o.get('info') or {}).get('props') or {}
            if o.get('type') != 'PipeWire:Interface:Node' or (p.get('api.bluez5.address') or '').upper() != a:
                continue
            prof = p.get('api.bluez5.profile') or ''
            if 'a2dp' in prof:
                continue
            if p.get('media.class') == 'Audio/Source':
                src = p.get('node.name')
            elif p.get('media.class') == 'Audio/Sink':
                sink = p.get('node.name')
        return src, sink

    @staticmethod
    def _local_devices():
        """The computer's own speaker and microphone (never a Bluetooth one), by node name."""
        try:
            dump = json.loads(subprocess.run(['pw-dump'], capture_output=True, text=True, timeout=5).stdout or '[]')
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return None, None
        nodes = {}
        want = {}
        for o in dump:
            if o.get('type') == 'PipeWire:Interface:Node':
                p = (o.get('info') or {}).get('props') or {}
                nodes[p.get('node.name')] = p.get('media.class')
            if o.get('type') == 'PipeWire:Interface:Metadata':
                for m in o.get('metadata') or []:
                    if m.get('key') in ('default.configured.audio.sink', 'default.audio.sink',
                                        'default.configured.audio.source', 'default.audio.source'):
                        v = m.get('value')
                        name = v.get('name') if isinstance(v, dict) else None
                        if name:
                            want.setdefault('sink' if 'sink' in m['key'] else 'source', []).append(name)
        def pick(kind, cls, prefix):
            for n in want.get(kind, []):
                if n in nodes and not n.startswith('bluez'):
                    return n
            return next((n for n, c in nodes.items() if c == cls and (n or '').startswith(prefix)), None)
        return pick('sink', 'Audio/Sink', 'alsa_output'), pick('source', 'Audio/Source', 'alsa_input')

    # Call audio. Your voice goes through WebRTC voice processing (the engine browsers use for video calls)
    # before it reaches the phone: it takes out background noise, the caller's voice coming back from the
    # laptop speakers (echo), and evens out the level. If that cannot start, plain audio is used.
    EC_SINK, EC_SOURCE = 'dot-ui-phone-ec-sink', 'dot-ui-phone-ec-source'
    EC_CONF = """context.properties = { log.level = 1 }
context.spa-libs = { audio.convert.* = audioconvert/libspa-audioconvert  support.* = support/libspa-support }
context.modules = [
  { name = libpipewire-module-rt  args = { nice.level = -11 } flags = [ ifexists nofail ] }
  { name = libpipewire-module-protocol-native }
  { name = libpipewire-module-client-node }
  { name = libpipewire-module-adapter }
  { name = libpipewire-module-echo-cancel
    args = {
      library.name = aec/libspa-aec-webrtc
      node.latency = 480/48000
      audio.rate = 48000  audio.channels = 1  audio.position = [ MONO ]
      monitor.mode = false
      aec.args = {
        webrtc.high_pass_filter = true
        webrtc.noise_suppression = true
        webrtc.gain_control = true
        webrtc.extended_filter = true
        webrtc.delay_agnostic = true
        webrtc.experimental_agc = true
        webrtc.experimental_ns = true
      }
      capture.props = { node.name = "dot-ui-phone-ec-capture" @MIC@ node.dont-reconnect = true }
      source.props = { node.name = "%(src)s" node.description = "Phone microphone (cleaned)"
                       priority.session = 1 priority.driver = 1 node.passive = true }
      sink.props = { node.name = "%(sink)s" node.description = "Phone call (echo reference)"
                     priority.session = 1 priority.driver = 1 node.passive = true }
      playback.props = { node.name = "dot-ui-phone-ec-playback" media.role = Phone
                         node.description = "Phone call" @SPK@ }
    }
  }
]
""" % {'src': EC_SOURCE, 'sink': EC_SINK}

    def _audio(self, on):
        if FAKE:
            return
        if not on:
            for p in self.loops.values():
                p.terminate()
            self.loops.clear()
            self._boost(False)
            return
        if self.loops:
            return
        src, sink = self._bt_nodes()
        if not src and not sink:
            # the call audio channel opens a moment after the call starts: look again shortly
            GLib.timeout_add(800, lambda: (self._audio(bool(self.calls)), False)[1])
            return
        spk, mic = self._local_devices()
        self.ec = False
        conf = self.EC_CONF.replace('@MIC@', f'target.object = "{mic}"' if mic else '') \
                           .replace('@SPK@', f'target.object = "{spk}"' if spk else '')
        try:
            path = Path(os.environ.get('XDG_RUNTIME_DIR', '/tmp')) / 'dot-ui-phone-ec.conf'
            path.write_text(conf)
            self.loops['ec'] = subprocess.Popen(['pipewire', '-c', str(path)])
        except OSError as e:
            log('voice cleaning could not start:', e)
        self._boost(True)
        # changing the boost clicks for about half a second: connect the phone only after that
        GLib.timeout_add(800, lambda: (self._audio_wait(src, sink, spk, 0), False)[1])

    def _audio_wait(self, src, sink, spk, tries):
        """Wait (without blocking) until the voice cleaner's nodes exist, then connect the phone to them."""
        if not self.calls or 'in' in self.loops or 'out' in self.loops:
            return
        names = self._node_names() if 'ec' in self.loops and self.loops['ec'].poll() is None else set()
        if not {self.EC_SINK, self.EC_SOURCE} <= names and 'ec' in self.loops and tries < 12:
            GLib.timeout_add(250, lambda: (self._audio_wait(src, sink, spk, tries + 1), False)[1])
            return
        self.ec = {self.EC_SINK, self.EC_SOURCE} <= names
        if not self.ec and 'ec' in self.loops:
            self.loops.pop('ec').terminate()
        log('call audio', 'cleaned (noise + echo removal)' if self.ec else 'plain')
        if src:
            to = self.EC_SINK if self.ec else spk
            play = 'media.role=Phone node.description="Phone call"' + (f' target.object={to}' if to else '')
            if self.ec:
                play += ' node.dont-reconnect=true'
            self.loops['in'] = subprocess.Popen(
                ['pw-loopback', '-n', 'dot-ui-phone-voice', '--capture-props', f'target.object={src} node.dont-reconnect=true',
                 '--playback-props', play])
        if sink and not self.muted:
            self._mic(sink)

    @staticmethod
    def _node_names():
        try:
            dump = json.loads(subprocess.run(['pw-dump'], capture_output=True, text=True, timeout=5).stdout or '[]')
        except (OSError, ValueError, subprocess.SubprocessError):
            return set()
        return {((o.get('info') or {}).get('props') or {}).get('node.name') for o in dump
                if o.get('type', '').endswith(':Node')}

    def _mic(self, sink):
        if getattr(self, 'ec', False):
            cap = f'target.object={self.EC_SOURCE} node.dont-reconnect=true node.description="Phone microphone"'
        else:
            _spk, mic = self._local_devices()
            cap = 'media.role=Phone node.description="Phone microphone"' + (f' target.object={mic}' if mic else '')
        self.loops['out'] = subprocess.Popen(
            ['pw-loopback', '-n', 'dot-ui-phone-mic', '--capture-props', cap,
             '--playback-props', f'target.object={sink} node.dont-reconnect=true'])

    # The laptop's built-in mic boost (+30 dB) mostly amplifies hiss. Turn it down while a call is on
    # (the voice processing evens the level out), then put back exactly what was there.
    BOOST = 'Internal Mic Boost'

    def _boost(self, on):
        if on and getattr(self, 'boost_saved', None) is None:
            try:
                out = subprocess.run(['amixer', '-c', '0', 'sget', self.BOOST], capture_output=True, text=True,
                                     timeout=3).stdout
                vals = [int(v) for v in re.findall(r': (?:Capture )?(\d+) \[', out)]
                if vals and max(vals) > 1:
                    self.boost_saved = max(vals)
                    subprocess.run(['amixer', '-q', '-c', '0', 'sset', self.BOOST, '1'], timeout=3)
                    log('mic boost lowered for the call', self.boost_saved, '-> 1')
            except (OSError, ValueError, subprocess.SubprocessError):
                pass
        elif not on and getattr(self, 'boost_saved', None) is not None:
            try:
                subprocess.run(['amixer', '-q', '-c', '0', 'sset', self.BOOST, str(self.boost_saved)], timeout=3)
                log('mic boost restored', self.boost_saved)
            except (OSError, subprocess.SubprocessError):
                pass
            self.boost_saved = None

    # ---- notifications (incoming call with Answer / Decline, new messages)

    def _watch_notifications(self):
        self.session.signal_subscribe('org.freedesktop.Notifications', 'org.freedesktop.Notifications', 'ActionInvoked',
                                      '/org/freedesktop/Notifications', None, Gio.DBusSignalFlags.NONE, self._note_action, None)

    def _notify(self, title, body, actions, urgency=1, replace=0, category=''):
        hints = {'urgency': GLib.Variant('y', urgency), 'desktop-entry': GLib.Variant('s', 'org.dotui.Phone')}
        if category:
            hints['category'] = GLib.Variant('s', category)
        if urgency == 2:
            hints['resident'] = GLib.Variant('b', True)
        try:
            r = self.session.call_sync('org.freedesktop.Notifications', '/org/freedesktop/Notifications',
                                       'org.freedesktop.Notifications', 'Notify',
                                       GLib.Variant('(susssasa{sv}i)', ('Phone', replace, 'org.dotui.Phone', title, body,
                                                                        actions, hints, 0 if urgency == 2 else 8000)),
                                       None, Gio.DBusCallFlags.NONE, 3000, None)
            return r.unpack()[0]
        except GLib.Error as e:
            log('notify failed', e.message)
            return 0

    def _shell_hello(self, sender):
        if self.shell == sender:
            return
        self.shell = sender
        log('notch shows calls')
        def gone(_c, _s, _p, _i, _sig, params, _u):
            name, _old, new = params.unpack()
            if name == self.shell and not new:
                log('notch gone: calls use notifications')
                self.shell = None
        self.session.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
                                      '/org/freedesktop/DBus', sender, Gio.DBusSignalFlags.NONE, gone, None)

    def api_shell_hello(self):
        return True

    def _notify_call(self, path, c):
        if self.shell:
            return          # the notch shows the call with Answer / Decline
        old = next((k for k, v in self.notes.items() if v == path), 0)
        nid = self._notify(f'Incoming call · {c["name"] or c["number"] or "Unknown"}',
                           c['number'] if c['name'] != c['number'] else 'Phone',
                           ['answer', 'Answer', 'decline', 'Decline'], urgency=2, replace=old, category='call.incoming')
        if nid:
            self.notes[nid] = path

    def _close_note(self, path):
        for nid in [k for k, v in self.notes.items() if v == path]:
            self.notes.pop(nid, None)
            self.session.call('org.freedesktop.Notifications', '/org/freedesktop/Notifications',
                              'org.freedesktop.Notifications', 'CloseNotification', GLib.Variant('(u)', (nid,)), None,
                              Gio.DBusCallFlags.NONE, 2000, None, None)

    def _note_action(self, _c, _s, _p, _i, _sig, params, _u):
        nid, action = params.unpack()
        if nid in self.notes:
            path = self.notes[nid]
            try:
                self.api_answer(path) if action == 'answer' else self.api_hangup(path)
            except Exception as e:  # noqa: BLE001
                log('note action', e)
        elif action == 'open' or action == 'default':
            subprocess.Popen(['python3', str(Path(__file__).with_name('phone.py'))])

    # ---- OBEX (session bus): contacts, call history, messages

    def _watch_obex(self):
        self.session.signal_subscribe('org.bluez.obex', 'org.freedesktop.DBus.ObjectManager', 'InterfacesAdded', '/',
                                      None, Gio.DBusSignalFlags.NONE, self._obex_added, None)

    def _obex_added(self, _c, _s, _p, _i, _sig, params, _u):
        path, ifaces = params.unpack()
        m = ifaces.get('org.bluez.obex.Message1')
        if m and m.get('Folder', '').endswith('inbox') and not m.get('Read'):
            log('new message object', path)
            GLib.timeout_add_seconds(1, lambda: (self._bg(self._sync_messages, True), False)[1])

    def _obex(self, method, iface, path, args, sig, timeout=30000):
        return self.session.call_sync('org.bluez.obex', path, iface, method, args, GLib.VariantType(sig) if sig else None,
                                      Gio.DBusCallFlags.NONE, timeout, None)

    def _obex_session(self, target):
        if target in self.obex_sessions:
            return self.obex_sessions[target]
        a = self.address()
        r = self._obex('CreateSession', 'org.bluez.obex.Client1', '/org/bluez/obex',
                       GLib.Variant('(sa{sv})', (a, {'Target': GLib.Variant('s', target)})), '(o)', 40000)
        self.obex_sessions[target] = r.unpack()[0]
        return self.obex_sessions[target]

    def _wait_transfer(self, tpath, timeout=90):
        end = time.time() + timeout
        while time.time() < end:
            try:
                st = self._obex('Get', 'org.freedesktop.DBus.Properties', tpath,
                                GLib.Variant('(ss)', ('org.bluez.obex.Transfer1', 'Status')), '(v)', 3000).unpack()[0]
            except GLib.Error:
                return True       # finished transfers are removed from the bus
            if st == 'complete':
                return True
            if st == 'error':
                return False
            time.sleep(0.2)
        return False

    def _pull_phonebook(self, book, fmt='vcard30'):
        s = self._obex_session('pbap')
        self._obex('Select', 'org.bluez.obex.PhonebookAccess1', s, GLib.Variant('(ss)', ('int', book)), None)
        tmp = Path(tempfile.mkdtemp(prefix='dotui-phone-', dir=RUN))
        try:
            target = str(tmp / f'{book}.vcf')
            r = self._obex('PullAll', 'org.bluez.obex.PhonebookAccess1', s,
                           GLib.Variant('(sa{sv})', (target, {'Format': GLib.Variant('s', fmt)})), '(oa{sv})', 60000)
            tpath, props = r.unpack()
            if not self._wait_transfer(tpath):
                raise RuntimeError('the phone stopped sending')
            f = Path(props.get('Filename') or target)
            return f.read_text(errors='replace') if f.exists() else ''
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def _sync_contacts(self):
        cards = parse_vcards(self._pull_phonebook('pb'))
        contacts = sorted([{'name': c['name'] or c['numbers'][0]['number'], 'numbers': c['numbers']}
                           for c in cards if c['numbers']], key=lambda c: c['name'].lower())
        self._write('contacts.json', contacts)
        self._load_names()
        return len(contacts)

    def _sync_recents(self):
        cards = parse_vcards(self._pull_phonebook('cch'))
        rec = [{'number': c['numbers'][0]['number'] if c['numbers'] else '',
                'name': c['name'] or self.name_for(c['numbers'][0]['number'] if c['numbers'] else ''),
                'kind': c.get('call', {}).get('kind', 'call'), 'when': c.get('call', {}).get('when', '')}
               for c in cards]
        local = [r for r in self._read('recents.json', []) if r.get('local')]
        seen = {(digits(r['number']), r['when'][:16]) for r in rec}
        rec += [r for r in local if (digits(r['number']), r['when'][:16]) not in seen]
        rec.sort(key=lambda r: r.get('when') or '', reverse=True)
        self._write('recents.json', rec[:500])
        return len(rec)

    def _map_list(self, folder, count=150):
        s = self._obex_session('map')
        self._obex('SetFolder', 'org.bluez.obex.MessageAccess1', s, GLib.Variant('(s)', ('/telecom/msg',)), None)
        r = self._obex('ListMessages', 'org.bluez.obex.MessageAccess1', s,
                       GLib.Variant('(sa{sv})', (folder, {'MaxCount': GLib.Variant('q', count)})), '(a{oa{sv}})', 60000)
        return r.unpack()[0]

    def _map_body(self, mpath):
        tmp = Path(tempfile.mkdtemp(prefix='dotui-phone-', dir=RUN))
        try:
            target = str(tmp / 'msg.bmsg')
            r = self._obex('Get', 'org.bluez.obex.Message1', mpath, GLib.Variant('(sb)', (target, False)), '(oa{sv})', 30000)
            tpath, props = r.unpack()
            if not self._wait_transfer(tpath, 30):
                return None
            f = Path(props.get('Filename') or target)
            return bmessage_text(f.read_text(errors='replace')) if f.exists() else None
        except GLib.Error:
            return None
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def _sync_messages(self, new_only=False):
        store = {m['id']: m for m in self._read('messages.json', [])}
        fresh = []
        for folder, direction in (('inbox', 'in'), ('sent', 'out')):
            try:
                listing = self._map_list(folder, 40 if new_only else 150)
            except GLib.Error as e:
                if folder == 'sent':
                    continue        # some phones (iPhone) share no sent folder
                raise RuntimeError(e.message)
            for mpath, p in listing.items():
                mid = f'{folder}:{mpath.rsplit("message", 1)[-1]}'
                if mid in store:
                    continue
                num = p.get('SenderAddress') if direction == 'in' else p.get('RecipientAddress')
                who = p.get('Sender') if direction == 'in' else p.get('Recipient')
                text = p.get('Subject') or ''
                if int(p.get('Size') or 0) > len(text.encode()) + 2:
                    text = self._map_body(mpath) or text
                m = {'id': mid, 'number': num or who or '', 'name': self.name_for(num or '', who),
                     'text': text, 'when': _iso(p.get('Timestamp')), 'dir': direction, 'read': bool(p.get('Read', True))}
                store[mid] = m
                fresh.append(m)
        msgs = sorted(store.values(), key=lambda m: m.get('when') or '')
        self._write('messages.json', msgs[-3000:])
        for m in fresh:
            if new_only and m['dir'] == 'in':
                self._notify(m['name'] or m['number'], m['text'][:200], ['open', 'Open'], category='im.received')
                self.emit('message', m)
        return len(msgs)

    def _poll(self):
        p = self.phone()
        if p and p['connected'] and not self.syncing and not FAKE and not self.obex_lock.locked():
            self._bg(self._sync_messages, True)
        return GLib.SOURCE_CONTINUE

    # ---------------------------------------------------------------- API (the app and the shell)

    def api_state(self):
        return self.state()

    def api_contacts(self):
        return self._read('contacts.json', [])

    def api_recents(self):
        return self._read('recents.json', [])

    def api_conversations(self):
        threads = {}
        for m in self._read('messages.json', []):
            k = digits(m['number']) or m['number']
            t = threads.setdefault(k, {'key': k, 'number': m['number'], 'name': m['name'], 'unread': 0})
            t.update(last=m['text'], when=m['when'], dir=m['dir'])
            if m['dir'] == 'in' and not m.get('read', True):
                t['unread'] += 1
            if m['name'] and m['name'] != m['number']:
                t['name'] = m['name']
        return sorted(threads.values(), key=lambda t: t.get('when') or '', reverse=True)

    def api_thread(self, key):
        return [m for m in self._read('messages.json', []) if (digits(m['number']) or m['number']) == key]

    def api_dial(self, number):
        number = clean_number(number)
        if FAKE:
            return self._fake_call(number, 'dialing', incoming=False)
        ag = self._ag_for_phone()
        if not ag:
            raise RuntimeError('Calls are not connected. Connect your phone first.')
        self.session.call_sync('org.pipewire.Telephony', ag, 'org.pipewire.Telephony.AudioGateway1', 'Dial',
                               GLib.Variant('(s)', (number,)), None, Gio.DBusCallFlags.NONE, 10000, None)
        return True

    def _call_path(self, path):
        if path and path in self.calls:
            return path
        order = ('incoming', 'waiting', 'active', 'dialing', 'alerting', 'held')
        for st in order:
            for k, v in self.calls.items():
                if v['state'] == st:
                    return k
        raise RuntimeError('No call')

    def api_answer(self, path=''):
        path = self._call_path(path)
        if FAKE:
            self.calls[path].update(state='active', since=time.time())
            self._call_changed(path)
            self.changed()
            return True
        self.session.call_sync('org.pipewire.Telephony', path, 'org.pipewire.Telephony.Call1', 'Answer', None, None,
                               Gio.DBusCallFlags.NONE, 10000, None)
        return True

    def api_hangup(self, path=''):
        path = self._call_path(path)
        if FAKE:
            c = self.calls.pop(path)
            self._close_note(path)
            self._log_call(c)
            self.emit('call-ended', dict(c, path=path))
            self.changed()
            return True
        self.session.call_sync('org.pipewire.Telephony', path, 'org.pipewire.Telephony.Call1', 'Hangup', None, None,
                               Gio.DBusCallFlags.NONE, 10000, None)
        return True

    def api_tones(self, keys):
        if not re.fullmatch(r'[0-9*#ABCD]{1,30}', keys or ''):
            raise ValueError('keypad: digits, * and # only')
        if FAKE:
            return True
        ag = self._ag_for_phone()
        self.session.call_sync('org.pipewire.Telephony', ag, 'org.pipewire.Telephony.AudioGateway1', 'SendTones',
                               GLib.Variant('(s)', (keys,)), None, Gio.DBusCallFlags.NONE, 5000, None)
        return True

    def api_mute(self, on):
        self.muted = bool(on)
        if not FAKE:
            if self.muted and 'out' in self.loops:
                self.loops.pop('out').terminate()
            elif not self.muted and self.loops and 'out' not in self.loops:
                _src, sink = self._bt_nodes()
                if sink:
                    self._mic(sink)
        self.changed()
        return self.muted

    def api_send(self, number, text):
        """Sends one text message. Only ever called by your own click on Send."""
        number = clean_number(number)
        text = (text or '').strip()
        if not text:
            raise ValueError('Empty message')
        if len(text) > 1600:
            raise ValueError('Message too long')
        if not FAKE:
            s = self._obex_session('map')
            tmp = Path(tempfile.mkdtemp(prefix='dotui-phone-', dir=RUN))
            try:
                f = tmp / 'out.bmsg'
                f.write_text(bmessage(number, text))
                args = {'Charset': GLib.Variant('s', 'utf8')}
                try:
                    self._obex('SetFolder', 'org.bluez.obex.MessageAccess1', s, GLib.Variant('(s)', ('/telecom/msg',)), None)
                    r = self._obex('PushMessage', 'org.bluez.obex.MessageAccess1', s,
                                   GLib.Variant('(ssa{sv})', (str(f), 'outbox', args)), '(oa{sv})')
                except GLib.Error:
                    self._obex('SetFolder', 'org.bluez.obex.MessageAccess1', s, GLib.Variant('(s)', ('/',)), None)
                    r = self._obex('PushMessage', 'org.bluez.obex.MessageAccess1', s,
                                   GLib.Variant('(ssa{sv})', (str(f), 'telecom/msg/outbox', args)), '(oa{sv})')
                if not self._wait_transfer(r.unpack()[0], 30):
                    raise RuntimeError('The phone did not take the message')
            finally:
                shutil.rmtree(tmp, ignore_errors=True)
        msgs = self._read('messages.json', [])
        m = {'id': f'local:{time.time():.3f}', 'number': number, 'name': self.name_for(number), 'text': text,
             'when': time.strftime('%Y-%m-%dT%H:%M:%S'), 'dir': 'out', 'read': True}
        msgs.append(m)
        self._write('messages.json', msgs[-3000:])
        self.emit('message', m)
        return m

    def api_sync(self):
        if self.syncing:
            return False
        p = self.phone()
        if not FAKE and not (p and p['connected']):
            raise RuntimeError('Connect your phone first')
        self.syncing = True
        self.changed()
        # each part on its own: a phone may share contacts but not messages (or the other way round)
        for part, fn in (('contacts', self._sync_contacts), ('recents', self._sync_recents), ('messages', self._sync_messages)):
            try:
                n = len(self._read(f'{part}.json', [])) if FAKE else fn()
                self.sync[part] = f'ok:{n}'
            except Exception as e:  # noqa: BLE001
                msg = e.message if isinstance(e, GLib.Error) else str(e)
                log('sync', part, msg)
                self.sync[part] = 'error:' + _friendly(part, msg)
            self.changed()
        self.sync['at'] = time.strftime('%Y-%m-%dT%H:%M:%S')
        self.syncing = False
        self.changed()
        self.emit('synced', self.sync)
        return self.sync

    def api_choose(self, address):
        self.conf['address'] = address
        self._save_conf()
        self._load_names()
        self.obex_sessions.clear()
        self._after_bluez()
        return True

    def api_connect(self, address=''):
        path = self._device_path(address or self.address())
        if not path:
            raise RuntimeError('Pair your phone in Settings › Bluetooth first')
        self.system.call('org.bluez', path, 'org.bluez.Device1', 'Connect', None, None, Gio.DBusCallFlags.NONE, 30000,
                         None, lambda c, r: self._done(c, r, 'connect'))
        return True

    def api_remove(self, address=''):
        """Unpairs a phone from this computer (BlueZ RemoveDevice), not just a disconnect: the pairing keys are deleted,
        so it reconnects only after pairing again. Whatever was synced from it is erased, and it is no longer the chosen phone."""
        a = address or self.address()
        if not a:
            raise RuntimeError('No phone to remove')
        if self.calls:
            raise RuntimeError('End the call first')
        path = self._device_path(a)
        if not path or not self.adapter:
            raise RuntimeError('That phone is not paired with this computer')
        if a == self.address():
            self.forget()                                   # temporary memory goes with it
            self.obex_sessions.clear()
        if self.conf.get('address') == a:
            self.conf.pop('address', None)
            self._save_conf()
        if FAKE:
            self.devices.pop(path, None)
        else:
            self.system.call_sync('org.bluez', self.adapter, 'org.bluez.Adapter1', 'RemoveDevice',
                                  GLib.Variant('(o)', (path,)), None, Gio.DBusCallFlags.NONE, 15000, None)
            self.devices.pop(path, None)
        self.was_connected.discard(a)
        log('phone removed (unpaired); pair again to use it')
        self.changed()
        return True

    def api_power(self, on):
        if not self.adapter:
            raise RuntimeError('No Bluetooth on this computer')
        self.system.call_sync('org.bluez', self.adapter, 'org.freedesktop.DBus.Properties', 'Set',
                              GLib.Variant('(ssv)', ('org.bluez.Adapter1', 'Powered', GLib.Variant('b', bool(on)))),
                              None, Gio.DBusCallFlags.NONE, 5000, None)
        return True

    def api_fake_incoming(self, number='+15550100'):
        if not FAKE:
            raise RuntimeError('demo only')
        return self._fake_call(number, 'incoming', incoming=True)

    # ---- demo phone (DOTUI_PHONE_FAKE=1): made-up people, no Bluetooth

    def _fake_init(self):
        self.adapter, self.powered = '/fake', True
        self.devices['/fake/phone'] = {'Address': 'FA:KE:00:00:00:01', 'Alias': 'Demo phone', 'Connected': True,
                                       'Battery': 78}
        self.ags['/fake/ag0'] = 'FA:KE:00:00:00:01'
        people = [('Asha Verma', '+15550101'), ('Ben Carter', '+15550102'), ('Chloe Martin', '+15550103'),
                  ('Daniel Okafor', '+15550104'), ('Emma Lindqvist', '+15550105'), ('Farah Khan', '+15550106'),
                  ('Gabriel Santos', '+15550107'), ('Hana Sato', '+15550108'), ('Ivan Petrov', '+15550109')]
        self._write('contacts.json', [{'name': n, 'numbers': [{'type': 'mobile', 'number': p}]} for n, p in people])
        self._load_names()
        day = time.strftime('%Y-%m-%d')
        self._write('recents.json', [
            {'number': '+15550101', 'name': 'Asha Verma', 'kind': 'received', 'when': f'{day}T18:42:00'},
            {'number': '+15550107', 'name': 'Gabriel Santos', 'kind': 'missed', 'when': f'{day}T16:05:00'},
            {'number': '+15550103', 'name': 'Chloe Martin', 'kind': 'dialed', 'when': f'{day}T11:20:00'},
            {'number': '+15550199', 'name': '+15550199', 'kind': 'missed', 'when': f'{day}T09:02:00'}])
        msgs = [('+15550101', 'Asha Verma', 'in', '17:58', 'Are we still on for dinner tonight?'),
                ('+15550101', 'Asha Verma', 'out', '18:01', 'Yes! 8 pm at the usual place.'),
                ('+15550101', 'Asha Verma', 'in', '18:03', 'Perfect, see you there'),
                ('+15550104', 'Daniel Okafor', 'in', '14:30', 'Sent you the slides, have a look when you can.'),
                ('+15550104', 'Daniel Okafor', 'out', '14:41', 'Got them, thanks. Will reply by evening.'),
                ('+15550108', 'Hana Sato', 'in', '10:12', 'Happy birthday!! 🎉')]
        self._write('messages.json', [{'id': f'demo:{i}', 'number': n, 'name': nm, 'text': t, 'dir': d,
                                       'when': f'{day}T{hh}:00', 'read': True}
                                      for i, (n, nm, d, hh, t) in enumerate(msgs)])
        self.sync = {'contacts': f'ok:{len(people)}', 'recents': 'ok:4', 'messages': f'ok:{len(msgs)}',
                     'at': time.strftime('%Y-%m-%dT%H:%M:%S')}

    def _fake_call(self, number, state, incoming):
        path = f'/fake/ag0/call{int(time.time() * 1000) % 100000}'
        self.calls[path] = {'number': number, 'name': self.name_for(number), 'state': state, 'incoming': incoming,
                            'since': time.time(), 'ag': '/fake/ag0'}
        self._call_changed(path)
        self.changed()
        if state == 'dialing':
            GLib.timeout_add(1500, lambda: (self._fake_step(path, 'active'), False)[1])
        return path

    def _fake_step(self, path, state):
        if path in self.calls:
            self.calls[path].update(state=state, since=time.time())
            self._call_changed(path)
            self.changed()


def _friendly(part, msg):
    m = msg.lower()
    if 'forbidden' in m or 'not authorized' in m or 'refused' in m or 'unauthorized' in m:
        if part == 'messages':
            return 'The phone did not allow messages. On iPhone: Settings › Bluetooth › (this computer) › Show Notifications. On Android: allow message access when asked.'
        return 'The phone did not allow contacts. On iPhone: Settings › Bluetooth › (this computer) › Sync Contacts. On Android: allow contact access when asked.'
    if 'not supported' in m or 'unknown' in m or 'not found' in m:
        return f'This phone does not share {part} over Bluetooth.'
    return msg[:160]


loop = None


def main():
    global loop
    loop = GLib.MainLoop()
    phone = Phone()
    for s in (signal.SIGINT, signal.SIGTERM):
        GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, s, loop.quit)
    log('started', 'demo' if FAKE else '')
    loop.run()
    if not FAKE:
        phone._audio(False)                  # end call audio and put the mic boost back
    return 0


if __name__ == '__main__':
    sys.exit(main())

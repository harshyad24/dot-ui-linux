#!/usr/bin/env python3
"""dot-ui Phone — the app: keypad, recent calls, contacts and messages from your phone, over Bluetooth.

A native window around an HTML page (like Studio). It holds no phone logic itself: everything goes to the
Phone service (phone_daemon.py, org.dotui.PhoneService on the session bus), which it starts if it is not running.

  JS  -> Python : webkit.messageHandlers.phone.postMessage(JSON {id, method, params})
  Python -> JS  : window.__phoneReply({id, ok, data|error}) and window.__phoneEvent(kind, data)

  phone.py                 open the app
  PHONE_DEBUG=1            web inspector + log
  DOTUI_PHONE_FAKE=1       demo phone (also starts a demo service)
"""
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

import gi
gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import Gdk, Gio, GLib, Gtk, WebKit2  # noqa: E402

HERE = Path(__file__).resolve().parent
APP_ID = 'org.dotui.Phone'
THEME = Path(os.environ.get('XDG_CONFIG_HOME', Path.home() / '.config')) / 'dot-ui' / 'theme.json'
BUS = None
BRIDGE = None


def service_call(method, params, timeout=90000):
    r = BUS.call_sync('org.dotui.PhoneService', '/org/dotui/PhoneService', 'org.dotui.PhoneService', 'Call',
                      GLib.Variant('(ss)', (method, json.dumps(params))), GLib.VariantType('(s)'),
                      Gio.DBusCallFlags.NONE, timeout, None)
    out = json.loads(r.unpack()[0])
    if not out.get('ok'):
        raise RuntimeError(out.get('error') or 'failed')
    return out.get('data')


def ensure_service():
    """Starts the Phone service if it isn't running (normally the user service already runs it)."""
    try:
        BUS.call_sync('org.dotui.PhoneService', '/org/dotui/PhoneService', 'org.dotui.PhoneService', 'GetState', None, None,
                      Gio.DBusCallFlags.NO_AUTO_START, 1500, None)
        return
    except GLib.Error:
        pass
    if not os.environ.get('DOTUI_PHONE_FAKE'):
        if subprocess.run(['systemctl', '--user', 'start', 'dot-ui-phone.service'], capture_output=True).returncode == 0:
            time.sleep(1.0)
            return
    subprocess.Popen([sys.executable, str(HERE / 'phone_daemon.py')], start_new_session=True)
    time.sleep(1.2)


def theme_colors():
    try:
        t = json.loads(THEME.read_text())
        c = t.get('colors') or {}
        return {'bright': c.get('bright'), 'fill': c.get('fill'), 'onFill': c.get('onFill')}
    except (OSError, ValueError):
        return {}


def api(method, params):
    if method == 'theme':
        return theme_colors()
    if method == 'bluetooth_settings':
        subprocess.Popen(['gnome-control-center', 'bluetooth'], start_new_session=True)
        return True
    if method == 'state':
        r = BUS.call_sync('org.dotui.PhoneService', '/org/dotui/PhoneService', 'org.dotui.PhoneService', 'GetState', None,
                          GLib.VariantType('(s)'), Gio.DBusCallFlags.NONE, 5000, None)
        return json.loads(r.unpack()[0])
    return service_call(method, params)


class Bridge:
    def __init__(self, view):
        self.view = view

    def _js(self, script):
        def run():
            self.view.evaluate_javascript(script, -1, None, None, None, None, None)
            return GLib.SOURCE_REMOVE
        GLib.idle_add(run)

    def event(self, kind, data):
        self._js(f'window.__phoneEvent && window.__phoneEvent({json.dumps(kind)}, {data})')

    def reply(self, cid, ok, payload):
        self._js(f'window.__phoneReply({json.dumps({"id": cid, "ok": ok, ("data" if ok else "error"): payload}, default=str)})')

    def on_message(self, raw):
        try:
            msg = json.loads(raw)
        except ValueError:
            return
        cid, method, params = msg.get('id'), msg.get('method'), msg.get('params') or {}

        def work():
            try:
                self.reply(cid, True, api(method, params))
            except GLib.Error as e:
                self.reply(cid, False, 'The Phone service is not running' if 'ServiceUnknown' in e.message else e.message)
            except Exception as e:  # noqa: BLE001 — shown in the page
                self.reply(cid, False, str(e))
        threading.Thread(target=work, daemon=True).start()


def build_view():
    global BRIDGE
    ucm = WebKit2.UserContentManager()
    view = WebKit2.WebView.new_with_user_content_manager(ucm)
    BRIDGE = Bridge(view)
    ucm.register_script_message_handler('phone')
    ucm.connect('script-message-received::phone', lambda _m, v: BRIDGE.on_message(v.get_js_value().to_string()))
    s = view.get_settings()
    dbg = bool(os.environ.get('PHONE_DEBUG'))
    s.set_enable_developer_extras(dbg)
    s.set_enable_write_console_messages_to_stdout(dbg)
    s.set_allow_file_access_from_file_urls(True)
    if not dbg:
        view.connect('context-menu', lambda *a: True)
    test = os.environ.get('PHONE_TEST')
    if test:                                   # tests and films drive the page
        ucm.add_script(WebKit2.UserScript.new(Path(test).read_text(), WebKit2.UserContentInjectedFrames.TOP_FRAME,
                                              WebKit2.UserScriptInjectionTime.END, None, None))
    c = Gdk.RGBA()
    c.parse('#000000')
    view.set_background_color(c)
    view.load_uri((HERE / 'ui' / 'index.html').as_uri())
    # events from the service go straight to the page
    BUS.signal_subscribe('org.dotui.PhoneService', 'org.dotui.PhoneService', 'Event', '/org/dotui/PhoneService', None,
                         Gio.DBusSignalFlags.NONE, lambda *a: BRIDGE.event(*a[5].unpack()), None)
    return view


def main():
    global BUS
    BUS = Gio.bus_get_sync(Gio.BusType.SESSION)
    ensure_service()
    app = Gtk.Application(application_id=APP_ID, flags=Gio.ApplicationFlags.DEFAULT_FLAGS)

    def activate(app):
        wins = app.get_windows()
        if wins:
            wins[0].present()
            return
        st = Gtk.Settings.get_default()
        if st:
            st.set_property('gtk-application-prefer-dark-theme', True)
        win = Gtk.ApplicationWindow(application=app, title='Phone')
        win.set_icon_name('org.dotui.Phone')
        win.set_default_size(1100, 720)
        win.add(build_view())
        win.show_all()

    app.connect('activate', activate)
    return app.run(None)


if __name__ == '__main__':
    sys.exit(main())

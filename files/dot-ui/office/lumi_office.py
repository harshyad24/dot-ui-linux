#!/usr/bin/env python3
"""Lumi for LibreOffice: the chat panel window (GTK3 + WebKit2GTK 4.1, or GTK4 + WebKit 6.0 when present).

The dot-ui shell extension starts it, places it next to the movable Lumi button over LibreOffice, and relays messages
between it and Lumi's daemon. One JSON object per line:

  stdin  (from the shell): {"type": "show", "app": "calc", "doc": "Budget", "dark": true} | {"type": "hide"}
                           {"type": "lumi", "ev": {...}}   (an office event from the daemon)
                           {"type": "state", "state": "off|loading|awake|sleeping", "secs": n}
  stdout (to the shell)  : {"type": "ready"} | {"type": "send", "msg": {...}} | {"type": "collapse"}
                           {"type": "open", "path": "..."}   (open a picture/file in its app)
The window is hidden, never closed, on collapse, so each document's chat and project stay until logout.
"""
import json
import os
import sys
import threading
from pathlib import Path

import gi

HERE = Path(__file__).resolve().parent
try:
    gi.require_version('WebKit', '6.0')
    gi.require_version('Gtk', '4.0')
    from gi.repository import Gtk, WebKit
    GTK4 = True
except (ValueError, ImportError):
    gi.require_version('WebKit2', '4.1')
    gi.require_version('Gtk', '3.0')
    from gi.repository import Gtk
    from gi.repository import WebKit2 as WebKit
    GTK4 = False
from gi.repository import GLib, Gdk  # noqa: E402

TITLE = 'Lumi for LibreOffice'
W, H = int(os.environ.get('LUMI_OFFICE_W', 420)), int(os.environ.get('LUMI_OFFICE_H', 660))


def say(obj):
    sys.stdout.write(json.dumps(obj) + '\n')
    sys.stdout.flush()


class Panel:
    def __init__(self):
        self.ready = False
        self.queue = []
        ucm = WebKit.UserContentManager()
        self.view = WebKit.WebView(user_content_manager=ucm) if GTK4 else WebKit.WebView.new_with_user_content_manager(ucm)
        ucm.register_script_message_handler('lumi', None) if GTK4 else ucm.register_script_message_handler('lumi')
        ucm.connect('script-message-received::lumi', self._from_page)
        s = self.view.get_settings()
        s.set_allow_file_access_from_file_urls(True)
        s.set_enable_developer_extras(bool(os.environ.get('DOTUI_DEBUG')))
        if not os.environ.get('DOTUI_DEBUG'):
            self.view.connect('context-menu', lambda *a: True)
        self.view.load_uri((HERE / 'ui' / 'panel.html').as_uri())

        if GTK4:
            self.win = Gtk.Window(title=TITLE)
            self.win.set_child(self.view)
            self.win.connect('close-request', self._close)
        else:
            self.win = Gtk.Window(title=TITLE)
            self.win.set_wmclass('lumi-office', 'Lumi-office')
            self.win.add(self.view)
            self.win.connect('delete-event', self._close)
            self.win.set_skip_taskbar_hint(True)
        self.win.set_default_size(W, H)
        self.win.set_decorated(False)
        # a see-through window: only the page's rounded card is drawn, so no square corners show behind it
        clear = Gdk.RGBA()
        clear.parse('rgba(0,0,0,0)')
        self.view.set_background_color(clear)
        if not GTK4:
            vis = self.win.get_screen().get_rgba_visual()
            if vis is not None:
                self.win.set_visual(vis)
            self.win.set_app_paintable(True)
            css = Gtk.CssProvider()
            css.load_from_data(b'window, .background { background-color: transparent; }')
            Gtk.StyleContext.add_provider_for_screen(self.win.get_screen(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        threading.Thread(target=self._stdin, daemon=True).start()

    def _close(self, *a):
        self.hide()
        say({'type': 'collapse'})
        return True

    def hide(self):
        self.win.hide() if not GTK4 else self.win.set_visible(False)

    def show(self):
        if GTK4:
            self.win.present()
        else:
            self.win.show_all()
            self.win.present()

    def js(self, obj):
        if not self.ready:
            self.queue.append(obj)
            return
        script = f'window.lumiIn({json.dumps(obj, default=str)})'
        if GTK4:
            self.view.evaluate_javascript(script, -1, None, None, None, None, None)
        else:
            self.view.run_javascript(script, None, None, None)

    def _from_page(self, _m, value):
        if hasattr(value, 'get_js_value'):
            value = value.get_js_value()
        try:
            msg = json.loads(value.to_string())
        except ValueError:
            return
        t = msg.get('type')
        if t == 'page-ready':
            self.ready = True
            q, self.queue = self.queue, []
            for o in q:
                self.js(o)
            say({'type': 'ready'})
        elif t == 'collapse':
            self.hide()
            say({'type': 'collapse'})
        elif t == 'scan-image':
            self._scan(msg)
        else:
            say(msg)

    def _scan(self, msg):
        """A picture from the panel (button, paste or drop): saved where only this user can read it, then Lumi reads it."""
        import base64
        import re
        rid = str(msg.get('id', ''))
        m = re.match(r'data:image/(png|jpe?g|webp|bmp|gif|tiff?);base64,(.*)', str(msg.get('data', '')), re.S)
        if not m or not re.fullmatch(r'[A-Za-z0-9]+', rid):
            self.js({'type': 'lumi', 'ev': {'id': rid, 'kind': 'done', 'text': 'That file is not a picture Lumi can read.'}})
            return
        folder = Path(os.environ.get('XDG_RUNTIME_DIR', '/tmp')) / 'lumi-scans'
        folder.mkdir(mode=0o700, exist_ok=True)
        path = folder / f'{rid}.{m.group(1).replace("jpeg", "jpg")}'
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as f:
            f.write(base64.b64decode(m.group(2)))
        say({'type': 'send', 'msg': {'cmd': 'office', 'op': 'scan', 'id': rid, 'path': str(path), 'doc': msg.get('doc', '')}})

    def _stdin(self):
        for line in sys.stdin:
            try:
                msg = json.loads(line)
            except ValueError:
                continue
            GLib.idle_add(self._handle, msg)
        os._exit(0)                 # the shell is gone (logout, crash): never linger without it

    def _handle(self, msg):
        t = msg.get('type')
        if t == 'show':
            self.js(msg)
            self.show()
        elif t == 'hide':
            self.hide()
        elif t == 'quit':
            self._quit()
        else:
            self.js(msg)
        return GLib.SOURCE_REMOVE

    def _quit(self):
        if GTK4:
            self.app.quit()
        else:
            Gtk.main_quit()
        return GLib.SOURCE_REMOVE


def main():
    GLib.set_prgname('lumi-office')
    if GTK4:
        app = Gtk.Application(application_id='org.dotui.LumiOffice')

        def act(a):
            p = Panel()
            p.app = a
            p.win.set_application(a)
            a.hold()
        app.connect('activate', act)
        app.run([])
    else:
        Panel()
        Gtk.main()


if __name__ == '__main__':
    main()

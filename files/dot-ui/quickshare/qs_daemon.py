#!/usr/bin/env python3
"""dot-ui Quick Share receiver. Started by the dot-ui shell extension while Quick Share is on.

Makes this laptop visible to Android phones on the same Wi-Fi (mDNS through Avahi) and receives
files and text into ~/Downloads after you accept on the desktop.

Talks to the extension with one JSON object per line:
  stdout  {"ev": "ready"|"ask"|"started"|"progress"|"received"|"text"|"declined"|"failed"|"error", ...}
  stdin   {"cmd": "answer", "id": n, "accept": bool}  |  {"cmd": "quit"}
"""
import json
import os
import socket
import sys
import threading
import time
from pathlib import Path

from gi.repository import Gio, GLib

sys.path.insert(0, str(Path(__file__).resolve().parent))
import qsconn as C  # noqa: E402
import qsproto as P  # noqa: E402
from qsdiscover import device_name  # noqa: E402

ASK_SECONDS = 60
out_lock = threading.Lock()


def emit(**ev):
    with out_lock:
        sys.stdout.write(json.dumps(ev) + '\n')
        sys.stdout.flush()


def downloads():
    if os.environ.get('DOTUI_QS_DIR'):          # tests
        return Path(os.environ['DOTUI_QS_DIR'])
    d = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD)
    return Path(d or Path.home() / 'Downloads')


class Avahi:
    """Publishes the Quick Share mDNS service; publishes again if Avahi restarts."""

    def __init__(self, name, port, info):
        self.name, self.port, self.info = name, port, info
        self.bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
        self.group = None
        Gio.bus_watch_name_on_connection(self.bus, 'org.freedesktop.Avahi', Gio.BusNameWatcherFlags.NONE,
                                         lambda *a: self.publish(), lambda *a: setattr(self, 'group', None))

    def _call(self, path, iface, method, args, sig):
        return self.bus.call_sync('org.freedesktop.Avahi', path, iface, method, GLib.Variant(sig, args),
                                  None, Gio.DBusCallFlags.NONE, 5000, None)

    def publish(self):
        try:
            (path,) = self._call('/', 'org.freedesktop.Avahi.Server', 'EntryGroupNew', (), '()').unpack()
            txt = [list(b'n=' + P.b64u(self.info).encode())]
            self._call(path, 'org.freedesktop.Avahi.EntryGroup', 'AddService',
                       (-1, 0, 0, self.name, P.SERVICE_TYPE, '', '', self.port, txt), '(iiussssqaay)')
            self._call(path, 'org.freedesktop.Avahi.EntryGroup', 'Commit', (), '()')
            self.group = path
            emit(ev='ready', name=device_name(), port=self.port)
        except GLib.Error as e:
            emit(ev='error', error=f'Could not announce on Wi-Fi (Avahi): {e.message}')

    def withdraw(self):
        if self.group:
            try:
                self._call(self.group, 'org.freedesktop.Avahi.EntryGroup', 'Free', (), '()')
            except GLib.Error:
                pass
            self.group = None


class Daemon:
    def __init__(self):
        self.name = device_name()
        self.pending = {}          # id -> [threading.Event, answer]
        self.next_id = 1
        self.lock = threading.Lock()
        self.srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self.srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.srv.bind(('0.0.0.0', 0))
        self.srv.listen(4)
        port = self.srv.getsockname()[1]
        self.endpoint = P.new_endpoint_id()
        self.avahi = Avahi(P.service_name(self.endpoint), port, P.endpoint_info(self.name))
        threading.Thread(target=self.accept_loop, daemon=True).start()

    def accept_loop(self):
        while True:
            try:
                s, addr = self.srv.accept()
            except OSError:
                return
            s.settimeout(60)         # phones send a keep-alive every few seconds; 60 s of silence = gone
            r = C.Receiver(s, self.name, downloads(), None, lambda ev: emit(**ev), log=lambda m: sys.stderr.write(m + '\n'))
            r.ask = lambda *a, r=r: self.ask(*a, gone=r.gone)
            threading.Thread(target=r.run, daemon=True).start()

    def ask(self, sender, pin, files, texts, gone=None):
        with self.lock:
            rid = self.next_id
            self.next_id += 1
            slot = self.pending[rid] = [threading.Event(), False]
        emit(ev='ask', id=rid, **{'from': sender}, pin=pin, files=[{'name': f['name'], 'size': f['size']} for f in files], texts=texts)
        end = time.monotonic() + ASK_SECONDS
        while not slot[0].wait(0.25):
            if (gone and gone.is_set()) or time.monotonic() > end:
                break
        with self.lock:
            self.pending.pop(rid, None)
        if not slot[0].is_set():
            emit(ev='expired', id=rid, cancelled=bool(gone and gone.is_set()))
        return slot[1]

    def command(self, line):
        try:
            c = json.loads(line)
        except ValueError:
            return
        if c.get('cmd') == 'answer':
            with self.lock:
                slot = self.pending.get(c.get('id'))
            if slot:
                slot[1] = bool(c.get('accept'))
                slot[0].set()
        elif c.get('cmd') == 'quit':
            self.quit()

    def quit(self):
        self.avahi.withdraw()
        self.srv.close()
        loop.quit()


def main():
    global loop
    loop = GLib.MainLoop()
    d = Daemon()

    def stdin_reader():
        for line in sys.stdin:
            GLib.idle_add(d.command, line)
        GLib.idle_add(d.quit)      # the shell went away: stop being visible
    threading.Thread(target=stdin_reader, daemon=True).start()
    loop.run()


if __name__ == '__main__':
    main()

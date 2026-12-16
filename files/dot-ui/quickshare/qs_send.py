#!/usr/bin/env python3
"""dot-ui Quick Share: send files from this laptop to an Android phone.

  qs_send.py [FILE...]     (no files: a file picker opens first)

Lists phones as they show up (they must be visible: on the phone, Quick Share → Everyone, or the
Quick Share screen open), then sends to the one you click. The phone asks to accept and shows a PIN.
"""
import os
import socket
import sys
import threading
from pathlib import Path

import gi

gi.require_version('Gtk', '4.0')
gi.require_version('Adw', '1')
from gi.repository import Adw, Gio, GLib, Gtk  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent))
import qsconn as C  # noqa: E402
import qsdiscover as D  # noqa: E402

ICONS = {'phone': 'phone-symbolic', 'tablet': 'tablet-symbolic', 'laptop': 'computer-symbolic'}


def local_addresses():
    addrs = {'127.0.0.1'}
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(('192.0.2.1', 9))          # no packet is sent: this only picks the outgoing address
        addrs.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    return addrs


def human(n):
    for unit in ('B', 'kB', 'MB', 'GB'):
        if n < 1000 or unit == 'GB':
            return f'{n:.0f} {unit}' if unit == 'B' else f'{n:.1f} {unit}'
        n /= 1000


class SendWindow(Adw.ApplicationWindow):
    def __init__(self, app, files):
        super().__init__(application=app, title='Quick Share', default_width=460, default_height=600)
        self.files = [Path(f) for f in files]
        self.rows = {}
        self.sender = None
        self.mine = local_addresses()

        view = Adw.ToolbarView()
        view.add_top_bar(Adw.HeaderBar())
        page = Adw.PreferencesPage()
        view.set_content(page)
        self.set_content(view)

        g1 = Adw.PreferencesGroup(title='Sending')
        self.files_row = Adw.ActionRow()
        self.files_row.add_prefix(Gtk.Image.new_from_icon_name('document-send-symbolic'))
        pick = Gtk.Button(label='Change…', valign=Gtk.Align.CENTER)
        pick.connect('clicked', lambda *_: self.pick())
        self.files_row.add_suffix(pick)
        g1.add(self.files_row)
        page.add(g1)

        self.dev_group = Adw.PreferencesGroup(title='Nearby devices',
                                              description='On the phone: open Quick Share and set it to be visible to '
                                                          'Everyone. Both must be on the same Wi-Fi.')
        self.placeholder = Adw.ActionRow(title='Looking for devices…')
        spin = Adw.Spinner() if hasattr(Adw, 'Spinner') else Gtk.Spinner(spinning=True)
        self.placeholder.add_prefix(spin)
        self.dev_group.add(self.placeholder)
        page.add(self.dev_group)

        g3 = Adw.PreferencesGroup()
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10, margin_top=6)
        self.status = Gtk.Label(wrap=True, xalign=0, css_classes=['title-4'])
        self.detail = Gtk.Label(wrap=True, xalign=0, css_classes=['dim-label'])
        # the PIN, large: the phone shows the same four digits; nothing has to be typed anywhere
        self.pin_lbl = Gtk.Label(xalign=0, visible=False, selectable=True, css_classes=['title-1', 'numeric'])
        self.bar = Gtk.ProgressBar(visible=False)
        self.cancel_btn = Gtk.Button(label='Cancel', visible=False, halign=Gtk.Align.START, css_classes=['pill'])
        self.cancel_btn.connect('clicked', lambda *_: self.cancel())
        for w in (self.status, self.pin_lbl, self.detail, self.bar, self.cancel_btn):
            box.append(w)
        g3.add(box)
        page.add(g3)

        self.update_files()
        self.browser = D.Browser(self.found, self.lost)
        self.beacon = D.Beacon()
        try:
            self.browser.start()
        except RuntimeError as e:
            self.say(str(e), '')
        try:
            self.beacon.start(on_error=lambda m: self.say('', f'Bluetooth beacon failed ({m}): phones may not show up.'))
        except (RuntimeError, GLib.Error) as e:
            self.say('', f'Turn on Bluetooth so phones nearby notice the laptop ({e}).')
        self.connect('close-request', self.on_close)
        if not self.files:
            GLib.idle_add(self.pick)

    # files
    def update_files(self):
        n = len(self.files)
        size = sum(f.stat().st_size for f in self.files if f.exists())
        self.files_row.set_title(self.files[0].name if n == 1 else f'{n} files' if n else 'No files chosen')
        self.files_row.set_subtitle(human(size) if n else 'Choose what to send')

    def pick(self):
        dlg = Gtk.FileDialog(title='Choose Files to Send')

        def done(d, res):
            try:
                lst = d.open_multiple_finish(res)
            except GLib.Error:
                if not self.files:
                    self.close()
                return
            self.files = [Path(lst.get_item(i).get_path()) for i in range(lst.get_n_items())]
            self.update_files()
        dlg.open_multiple(self, None, done)

    # devices
    def found(self, key, dev):
        if dev['host'] in self.mine and not os.environ.get('DOTUI_QS_SHOW_SELF'):
            return                           # this laptop's own receiver
        if key in self.rows:
            self.dev_group.remove(self.rows.pop(key))
        row = Adw.ActionRow(title=GLib.markup_escape_text(dev['name']), subtitle=dev['type'].capitalize(), activatable=True)
        row.add_prefix(Gtk.Image.new_from_icon_name(ICONS.get(dev['type'], 'network-wireless-symbolic')))
        row.add_suffix(Gtk.Image.new_from_icon_name('go-next-symbolic'))
        row.connect('activated', lambda *_: self.send(dev))
        self.rows[key] = row
        self.dev_group.add(row)
        self.placeholder.set_visible(False)

    def lost(self, key):
        row = self.rows.pop(key, None)
        if row:
            self.dev_group.remove(row)
        self.placeholder.set_visible(not self.rows)

    # sending
    def say(self, status, detail):
        if status is not None:
            self.status.set_text(status)
        if detail is not None:
            self.detail.set_text(detail)

    def send(self, dev):
        if self.sender or not self.files:
            return
        self.say(f'Connecting to {dev["name"]}…', '')
        self.bar.set_visible(False)
        self.cancel_btn.set_visible(True)

        def ev(e):
            GLib.idle_add(self.on_event, dev, e)

        def run():
            try:
                self.sender = C.Sender(dev['host'], dev['port'], D.device_name(), self.files, ev)
            except OSError as e:
                ev({'ev': 'failed', 'error': str(e)})
                return
            self.sender.run()
        threading.Thread(target=run, daemon=True).start()

    def on_event(self, dev, e):
        k = e['ev']
        if k != 'pin' and k != 'waiting':
            self.pin_lbl.set_visible(False)
        if k == 'pin':
            self.pin_lbl.set_text(str(e['pin']))
            self.pin_lbl.set_visible(True)
            self.say('Check the PIN', f'If {dev["name"]} shows a PIN, it is this one. Nothing needs '
                     'to be typed: just tap Accept on the phone.')
        elif k == 'waiting':
            self.say(f'Waiting for {dev["name"]} to accept…', None)
        elif k == 'progress':
            self.bar.set_visible(True)
            self.bar.set_fraction(e['done'] / max(1, e['total']))
            self.say(f'Sending to {dev["name"]}', f'{human(e["done"])} of {human(e["total"])}')
        elif k == 'sent':
            self.bar.set_fraction(1)
            self.say(f'Sent to {dev["name"]} ✓', '')
            self.finish()
        elif k == 'declined':
            self.say(f'{dev["name"]} declined', '')
            self.finish()
        elif k == 'failed':
            self.say('Could not send', e.get('error', ''))
            self.finish()
        return GLib.SOURCE_REMOVE

    def finish(self):
        self.sender = None
        self.cancel_btn.set_visible(False)

    def cancel(self):
        if self.sender:
            self.sender.cancelled = True
            self.sender.close()

    def on_close(self, *_):
        self.cancel()
        self.beacon.stop()
        self.browser.stop()
        return False


def main():
    files = [a for a in sys.argv[1:] if Path(a).is_file()]
    app = Adw.Application(application_id='org.dotui.QuickShare', flags=Gio.ApplicationFlags.NON_UNIQUE)
    app.connect('activate', lambda a: SendWindow(a, files).present())
    return app.run([sys.argv[0]])


if __name__ == '__main__':
    sys.exit(main())

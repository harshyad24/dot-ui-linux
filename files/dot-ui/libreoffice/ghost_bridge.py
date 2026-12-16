#!/usr/bin/env python3
"""LibreOffice ↔ Ghost. Reads one JSON request on stdin, calls the shell's org.dotui.Ghost over D-Bus,
prints one JSON reply. Kept outside LibreOffice so its own Python never has to load GObject.
  {"method": "Write", "job": "grammar", "text": "...", "style": "", "ask": "", "label": "Proofread"} -> {"text": ...} | {"error": ...}
  {"method": "Note", "text": "..."} -> {"ok": true}
"""
import json
import sys

from gi.repository import Gio, GLib


def main():
    req = json.load(sys.stdin)
    method = req.pop('method', 'Write')
    try:
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        if method == 'Note':
            bus.call_sync('org.dotui.Ghost', '/org/dotui/Ghost', 'org.dotui.Ghost', 'Note', GLib.Variant('(s)', (req.get('text', ''),)),
                          None, Gio.DBusCallFlags.NO_AUTO_START, 5000, None)
            print(json.dumps({'ok': True}))
            return
        r = bus.call_sync('org.dotui.Ghost', '/org/dotui/Ghost', 'org.dotui.Ghost', 'Write', GLib.Variant('(s)', (json.dumps(req),)),
                          GLib.VariantType('(s)'), Gio.DBusCallFlags.NO_AUTO_START, 330000, None)
        print(r.unpack()[0])
    except GLib.Error as e:
        gone = 'ServiceUnknown' in e.message or 'NameHasNoOwner' in e.message
        print(json.dumps({'error': 'Lumi is not running. It comes with dot-ui: log out and back in, then try again.' if gone
                          else f'Lumi did not answer ({e.message.split(":")[-1].strip()}).'}))


if __name__ == '__main__':
    main()

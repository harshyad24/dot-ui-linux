#!/usr/bin/env python3
"""Stand-in Android phone for tests: finds the laptop over mDNS and sends FILE as NAME."""
import os
import sys

sys.path.insert(0, os.path.expanduser('~/dot-ui/quickshare'))
from gi.repository import GLib  # noqa: E402

import qsconn as C  # noqa: E402
import qsdiscover as D  # noqa: E402

name, path = sys.argv[1], sys.argv[2]
found = {}
loop = GLib.MainLoop()
b = D.Browser(lambda k, v: found.setdefault(k, v), lambda k: None)
b.start()
GLib.timeout_add(3000, loop.quit)
loop.run()
b.stop()
# the test laptop is this machine: take any entry, loopback is filtered so use the LAN one
for v in found.values():
    events = []
    C.Sender(v['host'], v['port'], name, [path], lambda e: (events.append(e), print(e, flush=True))).run()
    break
else:
    print('NOTHING FOUND', flush=True)

#!/usr/bin/env python3
"""Claude Code -> dot-ui notch.

Installed (and removed) from DOT-UI › Notch › "Approvals in the notch".
  PermissionRequest: shows Allow / Deny / Ask in app on the notch and answers Claude Code.
  Notification, Stop: a short peek on the notch.
Anything unexpected (notch not running, no answer, bad input) prints nothing and exits 0,
so Claude Code just falls back to its own prompt.
"""
import json
import os
import sys

from gi.repository import Gio, GLib

BUS, PATH, IFACE = 'org.dotui.Notch', '/org/dotui/Notch', 'org.dotui.Notch'


def call(method, args, sig, timeout_ms=5000):
    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    return bus.call_sync(BUS, PATH, IFACE, method, GLib.Variant(sig, args), None,
                         Gio.DBusCallFlags.NO_AUTO_START, timeout_ms, None)


def short(text, n=420):
    text = ' '.join(str(text).split()) if '\n' not in str(text) else str(text).strip()
    return text if len(text) <= n else text[:n - 1] + '…'


def describe(tool, inp):
    if not isinstance(inp, dict):
        return short(inp)
    if tool == 'Bash' and 'command' in inp:
        return short('$ ' + inp['command'])
    for k in ('file_path', 'notebook_path', 'path', 'url', 'pattern', 'query'):
        if k in inp:
            return short(inp[k])
    return short(json.dumps(inp, ensure_ascii=False))


def project(ev):
    cwd = ev.get('cwd') or os.getcwd()
    return os.path.basename(cwd.rstrip('/')) or cwd


def permission(ev):
    tool = ev.get('tool_name', 'a tool')
    ask = {
        'id': 'claude-' + str(ev.get('session_id', ''))[:8] + '-' + str(abs(hash(json.dumps(ev.get('tool_input'), sort_keys=True, default=str))) % 10**6),
        'kind': 'claude',
        'title': f'Claude Code wants to use {tool}',
        'detail': f'{project(ev)} · ' + describe(tool, ev.get('tool_input')),
        'icon': 'utilities-terminal-symbolic',
        'buttons': [['allow', 'Allow', 'dn-red'], ['deny', 'Deny'], ['ask', 'Ask in app']],
        'timeout_key': 'ask',
        'secs': 120,
    }
    choice = call('Ask', (json.dumps(ask),), '(s)', timeout_ms=125_000).unpack()[0]
    if choice == 'allow':
        decision = {'behavior': 'allow'}
    elif choice == 'deny':
        decision = {'behavior': 'deny', 'message': 'Denied from the notch.'}
    else:
        return
    print(json.dumps({'hookSpecificOutput': {'hookEventName': 'PermissionRequest', 'decision': decision}}))


def main():
    try:
        ev = json.load(sys.stdin)
    except ValueError:
        return
    name = ev.get('hook_event_name')
    try:
        if name == 'PermissionRequest':
            permission(ev)
        elif name == 'Notification':
            call('Peek', (ev.get('title') or 'Claude Code', short(ev.get('message', ''), 160), 'utilities-terminal-symbolic'), '(sss)')
        elif name == 'Stop' and not ev.get('stop_hook_active'):
            call('Peek', ('Claude Code finished', project(ev), 'emblem-ok-symbolic'), '(sss)')
    except GLib.Error:
        pass  # notch not running: Claude Code carries on as normal


if __name__ == '__main__':
    main()

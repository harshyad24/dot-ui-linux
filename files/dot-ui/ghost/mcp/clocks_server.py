#!/usr/bin/env python3
"""MCP server: GNOME Clocks alarms, and the time in other cities.

Alarms live in the org.gnome.clocks 'alarms' setting (the same list the Clocks app shows). Clocks only reads that list
when it starts, so after a change a running Clocks is restarted in the background (it rings alarms from there).
Alarms are added, switched on/off, never deleted.
"""
import datetime as dt, os, re, subprocess, sys, time, uuid, zoneinfo
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mcplite import Server, ToolError
import gi
from gi.repository import Gio, GLib

srv = Server('ghost-clocks')
S = {'type': 'string'}
DAYN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']           # Clocks numbers them 1..7
ALIAS = {'delhi': 'Asia/Kolkata', 'new delhi': 'Asia/Kolkata', 'mumbai': 'Asia/Kolkata', 'bangalore': 'Asia/Kolkata',
         'bengaluru': 'Asia/Kolkata', 'chennai': 'Asia/Kolkata', 'hyderabad': 'Asia/Kolkata', 'pune': 'Asia/Kolkata',
         'india': 'Asia/Kolkata', 'new york': 'America/New_York', 'nyc': 'America/New_York', 'washington': 'America/New_York',
         'boston': 'America/New_York', 'miami': 'America/New_York', 'san francisco': 'America/Los_Angeles',
         'la': 'America/Los_Angeles', 'seattle': 'America/Los_Angeles', 'california': 'America/Los_Angeles',
         'texas': 'America/Chicago', 'dallas': 'America/Chicago', 'houston': 'America/Chicago', 'beijing': 'Asia/Shanghai',
         'china': 'Asia/Shanghai', 'japan': 'Asia/Tokyo', 'uk': 'Europe/London', 'england': 'Europe/London',
         'germany': 'Europe/Berlin', 'france': 'Europe/Paris', 'uae': 'Asia/Dubai', 'abu dhabi': 'Asia/Dubai',
         'australia': 'Australia/Sydney', 'melbourne': 'Australia/Melbourne', 'korea': 'Asia/Seoul', 'nepal': 'Asia/Kathmandu',
         'pakistan': 'Asia/Karachi', 'lahore': 'Asia/Karachi', 'bangladesh': 'Asia/Dhaka', 'vancouver': 'America/Vancouver',
         'toronto': 'America/Toronto', 'canada': 'America/Toronto', 'brazil': 'America/Sao_Paulo', 'russia': 'Europe/Moscow',
         'utc': 'UTC', 'gmt': 'UTC'}


def _settings():
    return Gio.Settings.new('org.gnome.clocks')


def _alarms():
    return [dict((k, v) for k, v in a.items()) for a in _settings().get_value('alarms').unpack()]


def _store(alarms):
    def V(k, v):
        if k in ('name', 'id'):
            return GLib.Variant('s', str(v))
        if k == 'days':
            return GLib.Variant('ai', [int(x) for x in v])
        if k == 'active':
            return GLib.Variant('b', bool(v))
        return GLib.Variant('i', int(v))
    s = _settings()
    s.set_value('alarms', GLib.Variant('aa{sv}', [{k: V(k, v) for k, v in a.items()} for a in alarms]))
    Gio.Settings.sync()
    _restart_clocks()


def _running():
    try:
        out = subprocess.run(['gdbus', 'call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus',
                              '--method', 'org.freedesktop.DBus.NameHasOwner', 'org.gnome.clocks'], capture_output=True, text=True, timeout=5).stdout
        return 'true' in out
    except Exception:
        return False


def _restart_clocks():
    """Clocks reads its alarm list at start: restart it in the background so it knows (and rings) the new list."""
    if _running():
        subprocess.run(['gapplication', 'action', 'org.gnome.clocks', 'quit'], capture_output=True, timeout=5)
        for _ in range(20):
            if not _running():
                break
            time.sleep(0.2)
    subprocess.Popen(['gnome-clocks', '--gapplication-service'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True)


def _days(text):
    t = (text or '').lower().strip()
    if t in ('', 'once', 'one time', 'one-time', 'tomorrow', 'today', 'none'):
        return []
    if 'weekday' in t or 'work' in t:
        return [1, 2, 3, 4, 5]
    if 'weekend' in t:
        return [6, 7]
    if 'every' in t or 'daily' in t or 'all' in t:
        return [1, 2, 3, 4, 5, 6, 7]
    out = []
    for i, d in enumerate(DAYN, 1):
        if re.search(r'\b' + d.lower(), t):
            out.append(i)
    if not out:
        raise ToolError(f'I did not understand the days "{text}". Use e.g. "weekdays", "every day", "mon, wed", or nothing for once.')
    return out


def _time(text):
    t = (text or '').lower().replace('.', ':').strip()
    m = re.search(r'(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m|p\.m)?', t)
    if not m:
        raise ToolError(f'"{text}" is not a time. Use e.g. "7:30", "6am", "18:45".')
    h, mi = int(m[1]), int(m[2] or 0)
    if m[3] and m[3].startswith('p') and h < 12:
        h += 12
    if m[3] and m[3].startswith('a') and h == 12:
        h = 0
    if not (0 <= h < 24 and 0 <= mi < 60):
        raise ToolError(f'"{text}" is not a time.')
    return h, mi


def _fmt(a):
    days = a.get('days') or []
    when = 'once' if not days else 'every day' if len(days) == 7 else 'weekdays' if days == [1, 2, 3, 4, 5] else \
        'weekends' if days == [6, 7] else ', '.join(DAYN[d - 1] for d in days if 1 <= d <= 7)
    return f'{a.get("hour", 0):02d}:{a.get("minute", 0):02d}  {a.get("name") or "Alarm"}  ({when}, {"on" if a.get("active", True) else "off"})'


@srv.tool('List the alarms in Clocks.')
def alarm_list():
    a = _alarms()
    return '\n'.join(_fmt(x) for x in a) if a else 'No alarms are set.'


@srv.tool('Set an alarm in Clocks. time like "7:30", "6am", "18:45". days: "weekdays", "weekends", "every day", '
          '"mon, wed, fri", or empty for once. name optional.', {'time': S, 'days': S, 'name': S}, ['time'])
def alarm_add(time, days='', name=''):
    h, m = _time(time)
    d = _days(days)
    alarms = _alarms()
    same = [a for a in alarms if a.get('hour') == h and a.get('minute') == m and list(a.get('days') or []) == d]
    if same:
        same[0]['active'] = True
        _store(alarms)
        return f'That alarm already exists; it is on: {_fmt(same[0])}.'
    a = {'name': name or 'Alarm', 'id': uuid.uuid4().hex, 'hour': h, 'minute': m, 'days': d, 'active': True,
         'snooze_minutes': 10, 'ring_minutes': 5}
    alarms.append(a)
    _store(alarms)
    left = ''
    if not d:
        now = dt.datetime.now()
        at = now.replace(hour=h, minute=m, second=0, microsecond=0)
        if at <= now:
            at += dt.timedelta(days=1)
        mins = int((at - now).total_seconds() // 60)
        left = f' It rings in {mins // 60} h {mins % 60} min.'
    return f'Alarm set: {_fmt(a)}.{left}'


@srv.tool('Switch an alarm on or off (find it by its time like "7:30" or its name).', {'which': S, 'on': {'type': 'boolean'}}, ['which', 'on'])
def alarm_switch(which, on):
    alarms = _alarms()
    hit = []
    try:
        h, m = _time(which)
        hit = [a for a in alarms if a.get('hour') == h and a.get('minute') == m]
    except ToolError:
        pass
    if not hit:
        hit = [a for a in alarms if which.lower() in (a.get('name') or '').lower()]
    if not hit:
        raise ToolError(f'No alarm matches "{which}".')
    for a in hit:
        a['active'] = bool(on)
    _store(alarms)
    return '\n'.join('Turned ' + ('on: ' if on else 'off: ') + _fmt(a) for a in hit)


@srv.tool('The current time in a city or country (e.g. "Tokyo", "New York", "London", "India").', {'place': S}, ['place'])
def time_in(place):
    p = place.lower().strip()
    tz = ALIAS.get(p)
    if not tz:
        key = p.replace(' ', '_')
        tz = next((z for z in sorted(zoneinfo.available_timezones()) if z.lower().split('/')[-1] == key), None)
    if not tz:
        raise ToolError(f'I do not know the time zone of "{place}".')
    now = dt.datetime.now(zoneinfo.ZoneInfo(tz))
    here = dt.datetime.now().astimezone()
    diff = (now.utcoffset() - here.utcoffset()).total_seconds() / 3600
    rel = 'same time as here' if diff == 0 else f'{abs(diff):g} h {"ahead of" if diff > 0 else "behind"} you'
    return f'{place.title()}: {now.strftime("%H:%M, %A %d %b")} ({rel}).'


if __name__ == '__main__':
    srv.run()

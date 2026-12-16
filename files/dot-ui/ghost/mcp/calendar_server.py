#!/usr/bin/env python3
"""MCP server: the user's calendars (the ones GNOME Calendar shows, through Evolution Data Server).

List what is on, find events, add events, change an event's time/title. Never deletes events.
Times are local; the model may give "2026-12-16 15:00", "tomorrow 15:00", "friday 9am", "today".
"""
import datetime as dt, os, re, sys, uuid
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mcplite import Server, ToolError
import gi
gi.require_version('ECal', '2.0'); gi.require_version('EDataServer', '1.2'); gi.require_version('ICalGLib', '3.0')
from gi.repository import ECal, EDataServer, ICalGLib

srv = Server('ghost-calendar')
S, I = {'type': 'string'}, {'type': 'integer'}
DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
_reg, _clients = None, {}


def _registry():
    global _reg
    if _reg is None:
        _reg = EDataServer.SourceRegistry.new_sync(None)
    return _reg


def _sources():
    return [s for s in _registry().list_enabled(EDataServer.SOURCE_EXTENSION_CALENDAR)]


def _client(src):
    uid = src.get_uid()
    if uid not in _clients:
        _clients[uid] = ECal.Client.connect_sync(src, ECal.ClientSourceType.EVENTS, 1, None)   # no main loop here: never wait long for "connected"
    return _clients[uid]


def _writable(name=''):
    if name:
        m = [s for s in _sources() if name.lower() in s.get_display_name().lower()]
        if not m:
            raise ToolError('No calendar called "%s". Calendars: %s' % (name, ', '.join(s.get_display_name() for s in _sources())))
        return m[0]
    return _registry().ref_default_calendar()


def _now():
    return dt.datetime.now().astimezone()


def parse_when(text, default_time=None):
    """-> (aware datetime, has_time)."""
    t = (text or '').strip().lower()
    if not t:
        raise ToolError('No date given.')
    now = _now()
    day, rest = None, t
    m = re.match(r'(\d{4})-(\d{1,2})-(\d{1,2})[ t]*(.*)$', t)
    if m:
        day = dt.date(int(m[1]), int(m[2]), int(m[3])); rest = m[4]
    else:
        for w, off in (('today', 0), ('tonight', 0), ('tomorrow', 1), ('day after tomorrow', 2)):
            if t.startswith(w):
                day = now.date() + dt.timedelta(days=off); rest = t[len(w):]
        if day is None:
            m = re.match(r'(?:next |this |on )?(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b(.*)$', t)
            if m:
                wd = [d[:3] for d in DAYS].index(m[1])
                ahead = (wd - now.weekday()) % 7 or (7 if t.startswith('next') else 0)
                if ahead == 0 and not t.startswith('this'):
                    ahead = 0
                day = now.date() + dt.timedelta(days=ahead); rest = m[2]
        if day is None:
            m = re.match(r'(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3})[a-z]*\s*(\d{4})?(.*)$', t) or None
            if m:
                mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].index(m[2]) + 1
                y = int(m[3]) if m[3] else now.year
                day = dt.date(y, mon, int(m[1]))
                if not m[3] and day < now.date():
                    day = day.replace(year=y + 1)
                rest = m[4]
    if day is None:
        day, rest = now.date(), t
    rest = rest.replace('at ', ' ').strip()
    m = re.search(r'(\d{1,2})(?::(\d{2}))?\s*(am|pm)?', rest)
    if m and (m[2] or m[3] or len(rest.strip()) <= 5):
        h, mi = int(m[1]), int(m[2] or 0)
        if m[3] == 'pm' and h < 12:
            h += 12
        if m[3] == 'am' and h == 12:
            h = 0
        if 'tonight' in t and h < 12:
            h += 12
        return dt.datetime(day.year, day.month, day.day, h, mi).astimezone(), True
    if 'noon' in rest:
        return dt.datetime(day.year, day.month, day.day, 12, 0).astimezone(), True
    if default_time:
        return dt.datetime(day.year, day.month, day.day, *default_time).astimezone(), True
    return dt.datetime(day.year, day.month, day.day).astimezone(), False


def _utc(d):
    return d.astimezone(dt.timezone.utc).strftime('%Y%m%dT%H%M%SZ')


def _ical_time_to_local(t):
    if t.is_date():
        return dt.datetime(t.get_year(), t.get_month(), t.get_day()).astimezone(), True
    tz = t.get_timezone()
    secs = t.as_timet_with_zone(tz) if tz else t.as_timet()
    return dt.datetime.fromtimestamp(secs).astimezone(), False


def _events(start, end):
    out = []
    for src in _sources():
        try:
            c = _client(src)
        except Exception:
            continue
        found = []

        def cb(comp, istart, iend, *a):
            try:
                s, allday = _ical_time_to_local(istart)
                e, _ = _ical_time_to_local(iend)
                found.append({'title': comp.get_summary() or '(no title)', 'start': s, 'end': e, 'allday': allday,
                              'where': comp.get_location() or '', 'uid': comp.get_uid(), 'cal': src.get_display_name()})
            except Exception as ex:
                print('event skipped:', ex, file=sys.stderr)
            return True
        c.generate_instances_sync(int(start.timestamp()), int(end.timestamp()), None, cb)
        out += found
    out.sort(key=lambda e: e['start'])
    return out


def _fmt(e, with_day=True):
    day = e['start'].strftime('%a %d %b') if with_day else ''
    if e['allday']:
        when = f'{day} (all day)'
    else:
        when = f'{day} {e["start"].strftime("%H:%M")}–{e["end"].strftime("%H:%M")}'
    return f'{when.strip()}  {e["title"]}' + (f' @ {e["where"]}' if e['where'] else '') + f'  [{e["cal"]}]'


@srv.tool('What is on the calendar: events from a day (e.g. "today", "tomorrow", "friday", "2026-12-20") for a number of days.',
          {'from': S, 'days': I})
def calendar_list(days=1, **kw):
    start, _ = parse_when(kw.get('from') or 'today')
    start = start.replace(hour=0, minute=0, second=0, microsecond=0)
    days = max(1, min(int(days or 1), 62))
    ev = _events(start, start + dt.timedelta(days=days))
    span = start.strftime('%a %d %b') + ('' if days == 1 else f' + {days - 1} days')
    return f'{span}: nothing on the calendar.' if not ev else f'{span}:\n' + '\n'.join(_fmt(e) for e in ev)


@srv.tool('Find calendar events whose title or place contains some text, in the next N days (default 120).',
          {'text': S, 'days': I}, ['text'])
def calendar_find(text, days=120):
    start = _now().replace(hour=0, minute=0, second=0, microsecond=0) - dt.timedelta(days=7)
    ev = [e for e in _events(start, start + dt.timedelta(days=int(days or 120) + 7))
          if text.lower() in (e['title'] + ' ' + e['where']).lower()]
    return '\n'.join(_fmt(e) for e in ev[:20]) if ev else f'No events matching "{text}".'


@srv.tool('Add an event to the calendar. start like "2026-12-16 15:00", "tomorrow 3pm", "friday 9:30"; a date alone '
          'makes an all-day event. minutes = length (default 60). calendar = name (default: Personal).',
          {'title': S, 'start': S, 'minutes': I, 'location': S, 'notes': S, 'calendar': S}, ['title', 'start'])
def calendar_add(title, start, minutes=60, location='', notes='', calendar=''):
    s, has_time = parse_when(start)
    src = _writable(calendar)
    uid = f'ghost-{uuid.uuid4()}'
    lines = ['BEGIN:VEVENT', f'UID:{uid}', f'DTSTAMP:{_utc(_now())}', f'SUMMARY:{_esc(title)}']
    if has_time:
        e = s + dt.timedelta(minutes=int(minutes or 60))
        lines += [f'DTSTART:{_utc(s)}', f'DTEND:{_utc(e)}']
    else:
        lines += [f'DTSTART;VALUE=DATE:{s.strftime("%Y%m%d")}', f'DTEND;VALUE=DATE:{(s + dt.timedelta(days=1)).strftime("%Y%m%d")}']
    if location:
        lines.append(f'LOCATION:{_esc(location)}')
    if notes:
        lines.append(f'DESCRIPTION:{_esc(notes)}')
    lines.append('END:VEVENT')
    comp = ICalGLib.Component.new_from_string('\r\n'.join(lines))
    _client(src).create_object_sync(comp, ECal.OperationFlags.NONE, None)
    when = s.strftime('%a %d %b') + (s.strftime(' %H:%M') + (s + dt.timedelta(minutes=int(minutes or 60))).strftime('–%H:%M') if has_time else ' (all day)')
    clash = [x for x in _events(s, s + dt.timedelta(minutes=int(minutes or 60) if has_time else 1440)) if x['uid'] != uid and not x['allday']]
    return f'Added "{title}" on {when} to {src.get_display_name()}.' + (f' Note: it overlaps {clash[0]["title"]}.' if clash and has_time else '')


def _esc(s):
    return str(s).replace('\\', '\\\\').replace('\n', '\\n').replace(',', '\\,').replace(';', '\\;')


@srv.tool('Move or rename an event: find it by (part of) its title in the next 120 days, then set a new start '
          '(keeps its length) and/or a new title.', {'title': S, 'new_start': S, 'new_title': S}, ['title'])
def calendar_change(title, new_start='', new_title=''):
    start = _now().replace(hour=0, minute=0, second=0, microsecond=0)
    ev = [e for e in _events(start, start + dt.timedelta(days=120)) if title.lower() in e['title'].lower()]
    if not ev:
        raise ToolError(f'No upcoming event matching "{title}".')
    if len({e['uid'] for e in ev}) > 1:
        raise ToolError('Several events match, be more exact:\n' + '\n'.join(_fmt(e) for e in ev[:6]))
    e = ev[0]
    src = next(s for s in _sources() if s.get_display_name() == e['cal'])
    c = _client(src)
    ok, comp = c.get_object_sync(e['uid'], None, None)
    if ICalGLib.Component.get_first_property(comp, ICalGLib.PropertyKind.RRULE_PROPERTY):
        raise ToolError('That is a repeating event; change it in Calendar.')
    if new_title:
        comp.set_summary(new_title)
    if new_start:
        s, has_time = parse_when(new_start, default_time=(e['start'].hour, e['start'].minute))
        length = e['end'] - e['start']
        if e['allday']:
            comp.set_dtstart(ICalGLib.Time.new_from_string(s.strftime('%Y%m%d')))
            comp.set_dtend(ICalGLib.Time.new_from_string((s + length).strftime('%Y%m%d')))
        else:
            comp.set_dtstart(ICalGLib.Time.new_from_string(_utc(s)))
            comp.set_dtend(ICalGLib.Time.new_from_string(_utc(s + length)))
    c.modify_object_sync(comp, ECal.ObjModType.THIS, ECal.OperationFlags.NONE, None)
    return f'Changed "{e["title"]}"' + (f' to {parse_when(new_start, (e["start"].hour, e["start"].minute))[0].strftime("%a %d %b %H:%M")}' if new_start else '') + \
           (f', now called "{new_title}"' if new_title else '') + '.'


@srv.tool('Which calendars there are.')
def calendar_names():
    d = _registry().ref_default_calendar()
    return '\n'.join(s.get_display_name() + (' (default)' if s.get_uid() == d.get_uid() else '') for s in _sources())


if __name__ == '__main__':
    srv.run()

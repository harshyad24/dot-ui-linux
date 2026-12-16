#!/usr/bin/env python3
"""dot-ui notch helper. The shell extension runs it for jobs that need Python libraries.

  notch_helper.py events START_UNIX DAYS        calendar events as JSON (Evolution Data Server: GNOME Calendar's calendars)
  notch_helper.py lyrics ARTIST TITLE ALBUM SECONDS   synced lyrics from LRCLIB (cached in ~/.cache/dot-ui/lyrics)
  notch_helper.py convert FILE FORMAT           converts a file next to itself; never overwrites
  notch_helper.py formats FILE                  what FILE can be converted to
  notch_helper.py dropwin                       a see-through window that catches files dropped on the notch
  notch_helper.py mirror                        camera preview window (webcam through GStreamer)

Prints one JSON object (or, for the windows, JSON lines) on stdout.
"""
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

HOME = Path.home()
CACHE = Path(os.environ.get('XDG_CACHE_HOME', HOME / '.cache')) / 'dot-ui'
LINK = re.compile(r'https://(?:[\w-]+\.)?(?:zoom\.us/(?:j|my|w)/\S+|meet\.google\.com/[\w-]+|teams\.microsoft\.com/l/meetup-join/\S+|teams\.live\.com/meet/\S+|[\w-]+\.webex\.com/\S+|meet\.jit\.si/\S+|whereby\.com/\S+|discord\.gg/\S+)')


def out(o):
    sys.stdout.write(json.dumps(o) + '\n')
    sys.stdout.flush()


# ---------------------------------------------------------------- calendar
def events(start, days):
    import gi
    gi.require_version('ECal', '2.0')
    gi.require_version('EDataServer', '1.2')
    gi.require_version('ICalGLib', '3.0')
    from gi.repository import ECal, EDataServer, ICalGLib  # noqa: F401
    start, days = int(start), max(1, min(int(days), 120))
    end = start + days * 86400
    reg = EDataServer.SourceRegistry.new_sync(None)
    found = []

    def t2unix(t):
        if t.is_date():
            import datetime as dt
            return int(dt.datetime(t.get_year(), t.get_month(), t.get_day()).timestamp()), True
        tz = t.get_timezone()
        return int(t.as_timet_with_zone(tz) if tz else t.as_timet()), False

    for src in reg.list_enabled(EDataServer.SOURCE_EXTENSION_CALENDAR):
        try:
            client = ECal.Client.connect_sync(src, ECal.ClientSourceType.EVENTS, 2, None)
        except Exception:  # noqa: BLE001
            continue
        color = ''
        try:
            color = src.get_extension(EDataServer.SOURCE_EXTENSION_CALENDAR).get_color() or ''
        except Exception:  # noqa: BLE001
            pass

        def cb(comp, istart, iend, *a, _src=src, _color=color):
            try:
                s, allday = t2unix(istart)
                e, _ = t2unix(iend)
                text = ' '.join(filter(None, [comp.get_location() or '', comp.get_url() if hasattr(comp, 'get_url') else '']))
                try:
                    for d in comp.get_descriptions() or []:
                        text += ' ' + (d.get_value() or '')
                except Exception:  # noqa: BLE001
                    pass
                m = LINK.search(text)
                found.append({'title': comp.get_summary() or '(no title)', 'start': s, 'end': e, 'allday': allday,
                              'where': comp.get_location() or '', 'link': m.group(0).rstrip('>)".,') if m else '',
                              'uid': comp.get_uid() or '', 'cal': _src.get_display_name(), 'color': _color})
            except Exception as ex:  # noqa: BLE001
                print('event skipped:', ex, file=sys.stderr)
            return True
        try:
            client.generate_instances_sync(start, end, None, cb)
        except Exception as ex:  # noqa: BLE001
            print('calendar skipped:', ex, file=sys.stderr)
    found.sort(key=lambda e: (e['start'], e['title']))
    out({'events': found})


# ---------------------------------------------------------------- lyrics
def lyrics(artist, title, album, secs):
    """LRCLIB is a free, open lyrics database. Only the song's artist/title/album/length are sent."""
    key = hashlib.sha1(f'{artist}\n{title}'.lower().encode()).hexdigest()[:20]
    cache = CACHE / 'lyrics' / f'{key}.json'
    if cache.exists():
        out(json.loads(cache.read_text()))
        return
    # YouTube titles: "Artist - Song (Official Video)" with the channel as the artist
    t = re.sub(r'\s*[\(\[][^)\]]*(official|video|audio|lyrics?|visuali[sz]er|hd|4k|mv)[^)\]]*[\)\]]', '', title, flags=re.I).strip()
    a = artist.replace(' - Topic', '').replace('VEVO', '').strip()
    if ' - ' in t and (not a or a.lower() not in t.lower().split(' - ')[1]):
        a2, t2 = t.split(' - ', 1)
        tries = [(a2.strip(), t2.strip()), (a, t)]
    else:
        tries = [(a, t)]
    res = None
    headers = {'User-Agent': 'dot-ui-notch/1.0 (local desktop app)'}
    for a_, t_ in tries:
        q = {'artist_name': a_, 'track_name': t_}
        if album:
            q['album_name'] = album
        if float(secs or 0) > 0:
            q['duration'] = str(round(float(secs)))
        for url in ('https://lrclib.net/api/get?' + urllib.parse.urlencode(q),
                    'https://lrclib.net/api/search?' + urllib.parse.urlencode({'track_name': t_, 'artist_name': a_})):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=6) as r:
                    d = json.loads(r.read())
            except Exception:  # noqa: BLE001
                continue
            if isinstance(d, list):
                d = next((x for x in d if x.get('syncedLyrics')), d[0] if d else None)
            if d and (d.get('syncedLyrics') or d.get('plainLyrics')):
                res = d
                break
        if res:
            break
    lines = []
    if res and res.get('syncedLyrics'):
        for ln in res['syncedLyrics'].splitlines():
            m = re.match(r'\[(\d+):(\d+(?:\.\d+)?)\](.*)', ln)
            if m:
                lines.append([int(m[1]) * 60 + float(m[2]), m[3].strip()])
    o = {'synced': bool(lines), 'lines': lines, 'plain': (res or {}).get('plainLyrics') or '', 'found': bool(res)}
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(o))
    out(o)


# ---------------------------------------------------------------- converter
IMG = {'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tiff', 'tif', 'ico', 'heic', 'avif'}
DOC = {'doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'html', 'htm'}
SHEET = {'xls', 'xlsx', 'ods', 'csv'}
SLIDE = {'ppt', 'pptx', 'odp'}
AUDIO = {'mp3', 'wav', 'ogg', 'oga', 'flac', 'm4a', 'aac', 'opus', 'wma'}
VIDEO = {'mp4', 'mkv', 'webm', 'mov', 'avi', 'm4v'}


def formats_for(ext):
    ext = ext.lower()
    if ext in IMG:
        return [f for f in ('png', 'jpg', 'webp', 'pdf') if f != ext and not (ext == 'jpeg' and f == 'jpg')]
    if ext in DOC:
        return [f for f in ('pdf', 'docx', 'odt', 'txt') if f != ext]
    if ext in SHEET:
        return [f for f in ('pdf', 'xlsx', 'ods', 'csv') if f != ext]
    if ext in SLIDE:
        return [f for f in ('pdf', 'pptx', 'odp') if f != ext]
    if ext == 'pdf':
        return ['png']
    if ext in AUDIO:
        return [f for f in ('mp3', 'ogg', 'flac', 'wav') if f != ext]
    if ext in VIDEO:
        return [f for f in ('mp4', 'webm', 'mp3') if f != ext]
    return []


def free_name(p: Path):
    if not p.exists():
        return p
    i = 2
    while True:
        q = p.with_name(f'{p.stem} ({i}){p.suffix}')
        if not q.exists():
            return q
        i += 1


def convert(src, fmt):
    src = Path(src)
    ext = src.suffix[1:].lower()
    fmt = fmt.lower()
    if fmt not in formats_for(ext):
        raise ValueError(f'Cannot turn .{ext} into .{fmt}')
    dst = free_name(src.with_suffix('.' + fmt))
    if ext in IMG or ext == 'pdf' and fmt == 'png':
        if ext == 'pdf':
            r = subprocess.run(['pdftoppm', '-png', '-r', '150', '-singlefile', str(src), str(dst.with_suffix(''))], capture_output=True, text=True)
            if r.returncode:
                raise RuntimeError(r.stderr.strip() or 'pdftoppm failed')
        else:
            from PIL import Image
            im = Image.open(src)
            if fmt in ('jpg', 'pdf') and im.mode in ('RGBA', 'LA', 'P'):
                bg = Image.new('RGB', im.size, (255, 255, 255))
                im = im.convert('RGBA')
                bg.paste(im, mask=im.getchannel('A'))
                im = bg
            im.save(dst, {'jpg': 'JPEG', 'png': 'PNG', 'webp': 'WEBP', 'pdf': 'PDF'}[fmt], **({'quality': 92} if fmt in ('jpg', 'webp') else {}))
    elif ext in DOC | SHEET | SLIDE:
        tmp = CACHE / 'convert'
        tmp.mkdir(parents=True, exist_ok=True)
        filt = fmt
        if fmt == 'txt':
            filt = 'txt:Text (encoded):UTF8'
        r = subprocess.run(['soffice', '--headless', '--norestore', f'-env:UserInstallation=file://{CACHE}/lo-profile',
                            '--convert-to', filt, '--outdir', str(tmp), str(src)], capture_output=True, text=True, timeout=180)
        made = tmp / (src.stem + '.' + fmt)
        if not made.exists():
            raise RuntimeError((r.stderr or r.stdout).strip()[-300:] or 'LibreOffice could not convert it')
        import shutil
        shutil.move(str(made), str(dst))
    elif ext in AUDIO | VIDEO:
        enc = {'mp3': 'audioconvert ! audioresample ! lamemp3enc target=quality quality=2 ! id3v2mux',
               'ogg': 'audioconvert ! audioresample ! vorbisenc quality=0.6 ! oggmux',
               'flac': 'audioconvert ! flacenc', 'wav': 'audioconvert ! wavenc'}
        if fmt in enc:
            pipe = f'filesrc location="{src}" ! decodebin ! {enc[fmt]} ! filesink location="{dst}"'
        elif fmt == 'webm':
            pipe = (f'filesrc location="{src}" ! decodebin name=d d. ! queue ! videoconvert ! vp8enc deadline=1 ! webmmux name=m ! filesink location="{dst}" '
                    f'd. ! queue ! audioconvert ! audioresample ! vorbisenc ! m.')
        else:   # mp4
            pipe = (f'filesrc location="{src}" ! decodebin name=d d. ! queue ! videoconvert ! x264enc speed-preset=veryfast ! mp4mux name=m ! filesink location="{dst}" '
                    f'd. ! queue ! audioconvert ! audioresample ! lamemp3enc ! m.')
        r = subprocess.run(['gst-launch-1.0', '-q', '-e'] + _split(pipe), capture_output=True, text=True, timeout=3600)
        if r.returncode or not dst.exists() or dst.stat().st_size == 0:
            dst.unlink(missing_ok=True)
            raise RuntimeError((r.stderr or 'conversion failed').strip()[-300:])
    out({'path': str(dst)})


def _split(pipe):
    import shlex
    return shlex.split(pipe)


# ---------------------------------------------------------------- windows (GTK 4)
def _gtk():
    import gi
    gi.require_version('Gtk', '4.0')
    gi.require_version('Gdk', '4.0')
    from gi.repository import Gdk, GLib, Gtk
    return Gdk, GLib, Gtk


def _stdin_quit(GLib, app):
    def on_in(src, cond):
        line = sys.stdin.readline()
        if not line or line.strip() == 'quit':
            app.quit()
            return False
        return True
    GLib.io_add_watch(sys.stdin.fileno(), GLib.IO_IN | GLib.IO_HUP, on_in)


def dropwin():
    """A see-through, undecorated window. The extension places it under the notch's drop zones while
    a drag is going on; GNOME Shell itself cannot take drops from apps, a window can."""
    Gdk, GLib, Gtk = _gtk()
    app = Gtk.Application(application_id=None)

    def activate(app):
        css = Gtk.CssProvider()
        # fully transparent windows may never draw a first frame: almost-transparent (it sits under the notch anyway)
        css.load_from_string('window, window.background { background: rgba(0,0,0,0.02); box-shadow: none; }')
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        w = Gtk.Window(application=app, title='dot-ui-notch-drop', decorated=False, resizable=True)
        w.set_default_size(int(os.environ.get('W', 600)), int(os.environ.get('H', 120)))
        area = Gtk.Box(hexpand=True, vexpand=True)
        w.set_child(area)
        tgt = Gtk.DropTarget.new(Gdk.FileList, Gdk.DragAction.COPY)
        tgt.set_gtypes([Gdk.FileList, str])

        def on_drop(t, value, x, y):
            if isinstance(value, Gdk.FileList):
                paths = [f.get_path() for f in value.get_files() if f.get_path()]
                out({'ev': 'drop', 'files': paths, 'x': x, 'y': y})
            elif isinstance(value, str):
                out({'ev': 'drop', 'text': value, 'x': x, 'y': y})
            return True

        def on_motion(t, x, y):
            out({'ev': 'over', 'x': x, 'y': y})
            return Gdk.DragAction.COPY
        tgt.connect('drop', on_drop)
        tgt.connect('motion', on_motion)
        tgt.connect('leave', lambda *a: out({'ev': 'leave'}))
        area.add_controller(tgt)
        w.present()
        out({'ev': 'ready'})
        _stdin_quit(GLib, app)
    app.connect('activate', activate)
    app.run([])


def mirror():
    """Camera preview: the first webcam, mirrored like a real mirror. Nothing is recorded."""
    Gdk, GLib, Gtk = _gtk()
    import gi
    gi.require_version('Gst', '1.0')
    from gi.repository import Gst
    Gst.init(None)
    devs = sorted(Path('/dev').glob('video*'))
    src = os.environ.get('MIRROR_SRC') or ('v4l2src device=' + str(devs[0]) if devs else '')
    if not src:
        out({'ev': 'error', 'msg': 'No camera found'})
        return
    sink = Gst.ElementFactory.make('gtk4paintablesink', None)
    if sink is None:
        out({'ev': 'error', 'msg': 'gtk4paintablesink is missing'})
        return
    pipe = Gst.parse_launch(f'{src} ! videoconvert ! videoflip method=horizontal-flip ! videoscale ! video/x-raw,width=640 ! queue ! videoconvert name=last')
    pipe.add(sink)
    pipe.get_by_name('last').link(sink)
    app = Gtk.Application(application_id=None)

    def activate(app):
        css = Gtk.CssProvider()
        css.load_from_string('window, window.background { background: transparent; } picture { border-radius: 22px; }')
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        w = Gtk.Window(application=app, title='dot-ui-notch-mirror', decorated=False)
        w.set_default_size(480, 360)
        pic = Gtk.Picture(paintable=sink.get_property('paintable'), content_fit=Gtk.ContentFit.COVER)
        pic.set_overflow(Gtk.Overflow.HIDDEN)
        w.set_child(pic)
        w.present()
        bus = pipe.get_bus()
        bus.add_signal_watch()

        def on_msg(b, m):
            if m.type == Gst.MessageType.ERROR:
                out({'ev': 'error', 'msg': m.parse_error()[0].message})
                app.quit()
        bus.connect('message', on_msg)
        pipe.set_state(Gst.State.PLAYING)
        out({'ev': 'ready'})
        _stdin_quit(GLib, app)
    app.connect('activate', activate)
    app.connect('shutdown', lambda *a: pipe.set_state(Gst.State.NULL))
    app.run([])


COVER_NAMES = ('cover', 'folder', 'front', 'album', 'albumart', 'albumartsmall')


def art(src, dest):
    """Cover for a local music file: cover.jpg (or similar) in its folder, else the picture inside the file."""
    src, dest = Path(src), Path(dest)
    pics = [p for p in src.parent.glob('*') if p.suffix.lower() in ('.jpg', '.jpeg', '.png', '.webp')]
    pics = [p for p in pics if p.stem.lower().startswith(COVER_NAMES)]
    pics.sort(key=lambda p: (p.stem.lower() not in COVER_NAMES, p.name))
    if pics:
        shutil.copyfile(pics[0], dest)
        return out({'ok': True, 'from': 'folder'})
    import gi
    gi.require_version('Gst', '1.0')
    gi.require_version('GstPbutils', '1.0')
    from gi.repository import Gst, GstPbutils
    import warnings
    warnings.filterwarnings('ignore', category=DeprecationWarning)
    Gst.init(None)
    info = GstPbutils.Discoverer.new(5 * Gst.SECOND).discover_uri(src.resolve().as_uri())
    tags = info.get_tags()
    for tag in ('image', 'preview-image'):
        ok, sample = tags.get_sample(tag) if tags else (False, None)
        if ok and sample:
            buf = sample.get_buffer()
            ok, m = buf.map(Gst.MapFlags.READ)
            if ok:
                data = bytes(m.data)
                buf.unmap(m)
                dest.write_bytes(data)
                return out({'ok': True, 'from': 'tag'})
    out({'ok': False})


def main():
    a = sys.argv[1:]
    if not a:
        print(__doc__)
        return
    try:
        if a[0] == 'events':
            events(a[1], a[2])
        elif a[0] == 'lyrics':
            lyrics(*a[1:5])
        elif a[0] == 'formats':
            out({'formats': formats_for(Path(a[1]).suffix[1:])})
        elif a[0] == 'convert':
            convert(a[1], a[2])
        elif a[0] == 'dropwin':
            dropwin()
        elif a[0] == 'art':
            art(a[1], a[2])
        elif a[0] == 'mirror':
            mirror()
        else:
            raise ValueError('unknown command ' + a[0])
    except Exception as e:  # noqa: BLE001
        out({'error': str(e)})


if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""dot-ui Studio — a photo editor (native window around an HTML/WebGL editor).

Step 1: manual editing. The picture is edited live on the GPU (WebGL2 in the page); Python opens files
(EXIF orientation, any format Pillow reads), remembers each photo's edit recipe and saves exports.
The original is never changed: an export is always a NEW file next to it (name-edit.jpg, -2, -3…).

  JS  -> Python : webkit.messageHandlers.studio.postMessage(JSON {id, method, params})
  Python -> JS  : window.__studioReply({id, ok, data|error})

  studio.py [PHOTO]          open a photo at start
  STUDIO_DEBUG=1             web inspector + log
"""
import base64
import hashlib
import io
import json
import os
import subprocess
import sys
import threading
import time
import traceback
from pathlib import Path

import gi
gi.require_version('Gtk', '3.0')
gi.require_version('Gdk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import Gdk, Gio, GLib, Gtk, WebKit2  # noqa: E402
from PIL import Image, ImageOps  # noqa: E402

HERE = Path(__file__).resolve().parent
APP_ID = 'org.dotui.Studio'
HOME = Path.home()
CACHE = Path(os.environ.get('XDG_CACHE_HOME', HOME / '.cache')) / 'dot-ui' / 'studio'
CONF = Path(os.environ.get('XDG_CONFIG_HOME', HOME / '.config')) / 'dot-ui' / 'studio'
PICS = [HOME / 'Pictures', HOME / 'Pictures' / 'Screenshots', HOME / 'Downloads', HOME / 'Desktop']
IMG_EXT = {'.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.bmp', '.gif', '.heic', '.avif'}
DIRECT = {'.jpg', '.jpeg', '.png', '.webp'}          # the page can show these as they are
WINDOW = None
CHUNKS = {}


def _key(p):
    st = Path(p).stat()
    return hashlib.sha1(f'{Path(p).resolve()}|{st.st_size}|{int(st.st_mtime)}'.encode()).hexdigest()[:20]


def _working_copy(path):
    """(url, w, h): what the page loads. Upright (EXIF orientation applied) and in a format WebKit reads."""
    p = Path(path)
    with Image.open(p) as im:
        orient = im.getexif().get(0x0112, 1)
        w, h = im.size
        alpha = im.mode in ('RGBA', 'LA', 'PA') or 'transparency' in im.info
        if p.suffix.lower() in DIRECT and orient in (1, None) and getattr(im, 'n_frames', 1) == 1:
            return p.as_uri(), w, h
        CACHE.mkdir(parents=True, exist_ok=True)
        out = CACHE / f'work-{_key(p)}.{"png" if alpha else "jpg"}'
        if not out.exists():
            im2 = ImageOps.exif_transpose(im)
            im2 = im2.convert('RGBA' if alpha else 'RGB')
            im2.save(out, **({} if alpha else {'quality': 97, 'subsampling': 0}))
        with Image.open(out) as im3:
            w, h = im3.size
        return out.as_uri() + f'?{int(out.stat().st_mtime)}', w, h


def _camera(path):
    try:
        with Image.open(path) as im:
            ex = im.getexif()
            sub = ex.get_ifd(0x8769)
        parts = []
        model = (ex.get(0x0110) or '').strip()
        if model:
            parts.append(model)
        f, t, iso = sub.get(0x829D), sub.get(0x829A), sub.get(0x8827)
        if f:
            parts.append(f'f/{float(f):.1f}')
        if t:
            t = float(t)
            parts.append(f'1/{round(1 / t)} s' if 0 < t < 1 else f'{t:g} s')
        if iso:
            parts.append(f'ISO {iso}')
        return ' · '.join(parts)
    except Exception:
        return ''


def thumb(path, size=360):
    p = Path(path)
    CACHE.mkdir(parents=True, exist_ok=True)
    out = CACHE / f'thumb-{_key(p)}.jpg'
    if not out.exists():
        with Image.open(p) as im:
            im = ImageOps.exif_transpose(im)
            im.thumbnail((size, size))
            im.convert('RGB').save(out, quality=85)
    return out.as_uri()


# ---------------------------------------------------------------- API (called from the page)
def api_open(path='', peek=False):
    if not path:
        path = choose_file()
        if not path:
            return None
    p = Path(path).expanduser()
    if not p.is_file():
        raise ValueError(f'{p} is not a file')
    url, w, h = _working_copy(p)
    if peek:                                             # a second picture (e.g. a new background): just its URL
        return {'path': str(p), 'name': p.name, 'url': url, 'w': w, 'h': h}
    rec = CONF / 'recipes' / f'{_key(p)}.json'
    recipe = None
    if rec.exists():
        try:
            recipe = json.loads(rec.read_text())
        except ValueError:
            recipe = None
    if WINDOW:
        GLib.idle_add(WINDOW.set_title, f'{p.name} — Studio')
    return {'path': str(p), 'name': p.name, 'folder': str(p.parent), 'url': url, 'w': w, 'h': h,
            'bytes': p.stat().st_size, 'camera': _camera(p), 'recipe': recipe}


def api_recent(count=14):
    seen, items = set(), []
    demo = os.environ.get('STUDIO_PHOTOS') if os.environ.get('STUDIO_SIGNAL') else ''
    for d in ([Path(demo)] if demo else PICS):             # a test / the demo film never shows the user's photos
        if not d.is_dir():
            continue
        try:
            for f in d.iterdir():
                if f.suffix.lower() in IMG_EXT and f.is_file() and f not in seen:
                    seen.add(f)
                    items.append((f.stat().st_mtime, f))
        except OSError:
            continue
    items.sort(reverse=True)
    out = []
    for _, f in items[:count]:
        try:
            out.append({'path': str(f), 'name': f.name, 'thumb': thumb(f)})
        except Exception:
            continue
    return out


def api_save_recipe(path, recipe):
    d = CONF / 'recipes'
    d.mkdir(parents=True, exist_ok=True)
    (d / f'{_key(path)}.json').write_text(json.dumps(recipe))
    return True


def api_chunk(task, i, n, data):
    CHUNKS.setdefault(task, [None] * n)[i] = data
    return True


def _free_name(folder, stem, ext):
    out = Path(folder) / f'{stem}-edit{ext}'
    k = 2
    while out.exists():
        out = Path(folder) / f'{stem}-edit-{k}{ext}'
        k += 1
    return out


def api_export(path, task, fmt='jpg', quality=92, folder=''):
    parts = CHUNKS.pop(task, None)
    if not parts or any(x is None for x in parts):
        raise ValueError('the picture did not arrive whole; try again')
    raw = base64.b64decode(''.join(parts).split(',', 1)[-1])
    im = Image.open(io.BytesIO(raw))
    im.load()
    src = Path(path)
    ext = {'jpg': '.jpg', 'png': '.png', 'webp': '.webp'}[fmt]
    folder = Path(folder) if folder else src.parent
    if not os.access(folder, os.W_OK):
        folder = HOME / 'Pictures'
    out = _free_name(folder, src.stem, ext)
    exif = None
    try:
        with Image.open(src) as o:
            ex = o.getexif()
            if ex:
                ex[0x0112] = 1                       # the pixels are already upright
                exif = ex.tobytes()
    except Exception:
        exif = None
    kw = {}
    if fmt == 'jpg':
        im = im.convert('RGB')
        kw = {'quality': int(quality), 'subsampling': 0 if quality >= 90 else 2, 'optimize': True}
    elif fmt == 'webp':
        kw = {'quality': int(quality), 'method': 5}
    if exif and fmt in ('jpg', 'webp'):
        kw['exif'] = exif
    tmp = out.with_name('.' + out.name + '.part')
    im.save(tmp, format={'jpg': 'JPEG', 'png': 'PNG', 'webp': 'WEBP'}[fmt], **kw)
    if out.exists():                                 # someone made it meanwhile: never replace
        out = _free_name(folder, src.stem, ext)
    os.replace(tmp, out)
    return {'path': str(out), 'name': out.name, 'bytes': out.stat().st_size, 'w': im.width, 'h': im.height}


def api_reveal(path):
    try:
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        bus.call_sync('org.freedesktop.FileManager1', '/org/freedesktop/FileManager1', 'org.freedesktop.FileManager1',
                      'ShowItems', GLib.Variant('(ass)', ([Path(path).as_uri()], '')), None,
                      Gio.DBusCallFlags.NONE, 3000, None)
    except Exception:
        subprocess.Popen(['xdg-open', str(Path(path).parent)])
    return True


# ---------------------------------------------------------------- the ML worker (Lumi's venv: onnxruntime, numpy)
VENV_PY = HOME / 'dot-ui' / 'ghost' / '.venv' / 'bin' / 'python'


class ML:
    def __init__(self):
        self.p, self.lock, self.n = None, threading.Lock(), 0

    def _start(self):
        if self.p and self.p.poll() is None:
            return
        py = str(VENV_PY) if VENV_PY.exists() else sys.executable
        self.p = subprocess.Popen([py, str(HERE / 'ml.py')], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=None if os.environ.get('STUDIO_DEBUG') else subprocess.DEVNULL, text=True, bufsize=1)

    def run(self, op, args, progress=None):
        with self.lock:                                  # one job at a time (each uses every core)
            self._start()
            self.n += 1
            rid = self.n
            self.p.stdin.write(json.dumps({'id': rid, 'op': op, 'args': args}) + '\n')
            self.p.stdin.flush()
            while True:
                line = self.p.stdout.readline()
                if not line:
                    raise RuntimeError('the ML helper stopped')
                msg = json.loads(line)
                if msg.get('id') != rid:
                    continue
                if 'progress' in msg:
                    if progress:
                        progress(msg['progress'], msg.get('text', ''))
                    continue
                if not msg['ok']:
                    raise RuntimeError(msg['error'])
                return msg['data']


MLW = ML()
BRIDGE = None


def _path(url):
    if not url:
        return ''
    return GLib.filename_from_uri(url.split('?')[0])[0] if url.startswith('file://') else url


def _url(p):
    return Path(p).as_uri() + f'?{int(Path(p).stat().st_mtime * 1000)}'


def api_ml(op, args, task=None):
    """ML: url fields in args become paths, paths in the result become file URLs"""
    a = {k: (_path(v) if k in ('path', 'mask') else v) for k, v in (args or {}).items()}
    prog = (lambda p, t: BRIDGE and BRIDGE.event('progress', {'task': task, 'p': p, 'text': t})) if task else None
    d = MLW.run(op, a, prog)
    for k in ('mask', 'image'):
        if k in d:
            d[k] = _url(d[k])
    return d


def api_test(event, data=None):
    """tests and the demo film only (STUDIO_SIGNAL set): the page reports what it did"""
    f = os.environ.get('STUDIO_SIGNAL')
    if event == 'env':
        return {'photos': os.environ.get('STUDIO_PHOTOS', '')} if f else {}
    if event == 'ack':                                   # how many lines the film side has acted on
        try:
            return int(Path(f + '.ack').read_text() or 0)
        except (OSError, ValueError, TypeError):
            return 0
    if f:
        with open(f, 'a') as fh:
            fh.write(json.dumps({'t': round(time.time(), 2), 'event': event, 'data': data}) + '\n')
    return True


API = {'studio.ml': api_ml, 'studio.test': api_test, 'studio.open': api_open, 'studio.recent': api_recent, 'studio.saveRecipe': api_save_recipe,
       'studio.chunk': api_chunk, 'studio.export': api_export, 'studio.reveal': api_reveal}


# ---------------------------------------------------------------- window
def choose_file():
    done, res = threading.Event(), {}

    def run():
        dlg = Gtk.FileChooserNative.new('Open a Photo', WINDOW, Gtk.FileChooserAction.OPEN, 'Open', 'Cancel')
        f = Gtk.FileFilter()
        f.set_name('Photos')
        f.add_mime_type('image/*')
        dlg.add_filter(f)
        dlg.set_current_folder(str(HOME / 'Pictures'))
        r = dlg.run()
        res['p'] = dlg.get_filename() if r == Gtk.ResponseType.ACCEPT else None
        dlg.destroy()
        done.set()
        return GLib.SOURCE_REMOVE
    GLib.idle_add(run)
    done.wait()
    return res.get('p')


class Bridge:
    def __init__(self, view):
        self.view = view

    def _js(self, script):
        def run():
            if hasattr(self.view, 'evaluate_javascript'):
                self.view.evaluate_javascript(script, -1, None, None, None, None, None)
            else:
                self.view.run_javascript(script, None, None, None)
            return GLib.SOURCE_REMOVE
        GLib.idle_add(run)

    def event(self, name, data):
        self._js(f'window.__studioEvent && window.__studioEvent({json.dumps(name)}, {json.dumps(data, default=str)})')

    def reply(self, cid, ok, payload):
        self._js(f'window.__studioReply({json.dumps({"id": cid, "ok": ok, ("data" if ok else "error"): payload}, default=str)})')

    def on_message(self, raw):
        try:
            msg = json.loads(raw)
        except ValueError:
            return
        cid, method, params = msg.get('id'), msg.get('method'), msg.get('params') or {}
        fn = API.get(method)
        if not fn:
            return self.reply(cid, False, f'unknown method {method}')

        def work():
            try:
                self.reply(cid, True, fn(**params))
            except Exception as e:  # noqa: BLE001 — shown in the page
                if os.environ.get('STUDIO_DEBUG'):
                    traceback.print_exc()
                self.reply(cid, False, str(e))
        threading.Thread(target=work, daemon=True).start()


def build_view(start):
    ucm = WebKit2.UserContentManager()
    view = WebKit2.WebView.new_with_user_content_manager(ucm)
    bridge = Bridge(view)
    global BRIDGE
    BRIDGE = bridge
    ucm.register_script_message_handler('studio')
    ucm.connect('script-message-received::studio', lambda _m, v: bridge.on_message(v.get_js_value().to_string()))
    s = view.get_settings()
    dbg = bool(os.environ.get('STUDIO_DEBUG'))
    s.set_enable_developer_extras(dbg)
    s.set_enable_write_console_messages_to_stdout(dbg)
    s.set_allow_file_access_from_file_urls(True)
    s.set_allow_universal_access_from_file_urls(True)      # photos are file:// URLs; WebGL must read them
    s.set_enable_webgl(True)
    s.set_hardware_acceleration_policy(WebKit2.HardwareAccelerationPolicy.ALWAYS)
    if not dbg:
        view.connect('context-menu', lambda *a: True)
    test = os.environ.get('STUDIO_TEST')
    if test and os.environ.get('STUDIO_SIGNAL'):            # tests / the demo film drive the page
        ucm.add_script(WebKit2.UserScript.new(Path(test).read_text(), WebKit2.UserContentInjectedFrames.TOP_FRAME,
                                              WebKit2.UserScriptInjectionTime.END, None, None))
    c = Gdk.RGBA()
    c.parse('#000000')
    view.set_background_color(c)
    q = ('?open=' + GLib.uri_escape_string(start, None, False)) if start else ''
    view.load_uri((HERE / 'ui' / 'index.html').as_uri() + q)
    return view


def main():
    start = next((a for a in sys.argv[1:] if not a.startswith('-')), '')
    if start.startswith('file://'):
        start = GLib.filename_from_uri(start)[0]
    app = Gtk.Application(application_id=APP_ID, flags=Gio.ApplicationFlags.NON_UNIQUE)

    def activate(app):
        st = Gtk.Settings.get_default()
        if st:
            st.set_property('gtk-application-prefer-dark-theme', True)
        global WINDOW
        win = Gtk.ApplicationWindow(application=app, title='Studio')
        WINDOW = win
        win.set_icon_name('applications-graphics')
        win.set_default_size(1440, 900)
        win.add(build_view(str(Path(start).expanduser().resolve()) if start else ''))
        win.show_all()

    app.connect('activate', activate)
    return app.run(None)


if __name__ == '__main__':
    sys.exit(main())

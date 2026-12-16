#!/usr/bin/env python3
"""MCP server: image editing for Lumi.

Quick tools (instant): adjust (brightness, contrast, saturation, sharpness, black & white, blur, warmth), resize,
crop to a shape, rotate/flip, convert/compress, remove background (isnet-general-use on the CPU, a few seconds).
AI edit: image_ai_edit hands the picture + an instruction to FLUX.1 Kontext (see flux_edit.py; slow, best quality).

Rules: works on pictures in the user's folders (same rules as the files server); never overwrites: every result is
a new file next to the original ("photo-edited.png", "photo-edited-2.png", …). The last result is remembered, so
"now make it black and white" works on it. Runs with Lumi's venv python (Pillow, numpy, onnxruntime).
"""
import os, re, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mcplite import Server, ToolError
import files_server as F
import numpy as np
from PIL import Image, ImageEnhance, ImageFilter, ImageOps

srv = Server('lumi-images')
S, N, B = {'type': 'string'}, {'type': 'number'}, {'type': 'boolean'}
PATH = {'type': 'string', 'description': 'The picture (name or path). Empty = the last picture edited or opened.'}
EXTS = ('.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff', '.gif', '.heic', '.avif')
REMBG = os.path.expanduser('~/models/rembg/isnet-general-use.onnx')
_last = {'path': None}
_rembg = {'sess': None}


def _pic(path):
    if not path:
        if _last['path'] and os.path.exists(_last['path']):
            return _last['path']
        raise ToolError('Which picture? Give its name, e.g. "photo.jpg" (recent_pictures lists the newest).')
    p = F._resolve(path)
    if os.path.isdir(p) or not p.lower().endswith(EXTS):
        raise ToolError(f'{F._short(p)} is not a picture.')
    return p


def _open(p):
    try:
        im = Image.open(p)
        im = ImageOps.exif_transpose(im)
        im.load()
        return im
    except Exception as e:
        raise ToolError(f'Could not open {F._short(p)}: {e}')


def _out(src, ext=None, tag='edited'):
    base, oext = os.path.splitext(src)
    base = re.sub(rf'-{tag}(-\d+)?$', '', base)            # photo-edited -> photo-edited-2, photo-ai -> photo-ai-edited
    ext = ext or oext
    cand = f'{base}-{tag}{ext}'
    n = 2
    while os.path.exists(cand):
        cand = f'{base}-{tag}-{n}{ext}'
        n += 1
    return cand


def _save(im, src, ext=None, tag='edited', quality=92):
    out = _out(src, ext, tag)
    e = os.path.splitext(out)[1].lower()
    if e in ('.jpg', '.jpeg'):
        if im.mode in ('RGBA', 'LA', 'P'):
            bg = Image.new('RGB', im.size, (255, 255, 255))
            bg.paste(im.convert('RGBA'), mask=im.convert('RGBA').getchannel('A'))
            im = bg
        im.convert('RGB').save(out, quality=quality, optimize=True)
    elif e == '.webp':
        im.save(out, quality=quality, method=6)
    elif e == '.pdf':
        im.convert('RGB').save(out)
    else:
        im.save(out, optimize=im.width * im.height < 4_000_000)
    _last['path'] = out
    return out


def _done(out, im=None, note=''):
    im = im or Image.open(out)
    kb = os.path.getsize(out) / 1024
    size = f'{kb / 1024:.1f} MB' if kb > 1024 else f'{kb:.0f} KB'
    return f'Saved {F._short(out)} ({im.width}×{im.height}, {size}).{(" " + note) if note else ""}'


@srv.tool('The newest pictures in the user\'s folders (Pictures, Screenshots, Downloads, Desktop, Documents).', {'count': {'type': 'integer'}})
def recent_pictures(count=8):
    hits = []
    for r in F.ROOTS:
        for d, dirs, files in os.walk(r):
            dirs[:] = [x for x in dirs if not x.startswith('.')]
            hits += [os.path.join(d, f) for f in files if f.lower().endswith(EXTS) and not f.startswith('.')]
    hits.sort(key=lambda h: -os.path.getmtime(h))
    if not hits:
        return 'No pictures found.'
    out = []
    for h in hits[:max(1, min(int(count or 8), 25))]:
        try:
            with Image.open(h) as im:
                wh = f'{im.width}×{im.height}'
        except Exception:
            wh = '?'
        out.append(f'{F._short(h)}  ({wh}, {time.strftime("%d %b %H:%M", time.localtime(os.path.getmtime(h)))})')
    return '\n'.join(out)


@srv.tool('Size, format and file size of a picture.', {'path': PATH})
def image_info(path=''):
    p = _pic(path)
    im = _open(p)
    _last['path'] = p
    return f'{F._short(p)}: {im.width}×{im.height}, {im.format or os.path.splitext(p)[1][1:].upper()}, {im.mode}, {os.path.getsize(p) / 1024:.0f} KB.'


@srv.tool('Adjust a picture. Amounts are percent changes (-100..100, 0 = unchanged): brightness, contrast, saturation, '
          'sharpness, warmth (+ warmer/yellow, - cooler/blue). "Vivid/colourful" = saturation +30; "a bit" = about 15, "much" = 40. black_and_white=true for greyscale, blur = radius in px '
          '(e.g. 4), vintage=true for a faded look.',
          {'path': PATH, 'brightness': N, 'contrast': N, 'saturation': N, 'sharpness': N, 'warmth': N,
           'black_and_white': B, 'blur': N, 'vintage': B})
def image_adjust(path='', brightness=0, contrast=0, saturation=0, sharpness=0, warmth=0, black_and_white=False, blur=0, vintage=False):
    p = _pic(path)
    im = _open(p)
    alpha = im.getchannel('A') if im.mode in ('RGBA', 'LA') else None
    rgb = im.convert('RGB')
    f = lambda v: max(0.0, 1 + float(v or 0) / 100)
    if brightness:
        rgb = ImageEnhance.Brightness(rgb).enhance(f(brightness))
    if contrast:
        rgb = ImageEnhance.Contrast(rgb).enhance(f(contrast))
    if saturation:
        rgb = ImageEnhance.Color(rgb).enhance(f(saturation))
    if sharpness:
        rgb = ImageEnhance.Sharpness(rgb).enhance(1 + float(sharpness) / 50)
    if warmth:
        w = float(warmth) / 100 * 0.25
        a = np.asarray(rgb).astype(np.float32)
        a[..., 0] *= 1 + w
        a[..., 2] *= 1 - w
        rgb = Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
    if vintage:
        a = np.asarray(rgb).astype(np.float32) / 255
        a = 0.08 + a * 0.84
        a[..., 0] = a[..., 0] * 1.06
        a[..., 2] = a[..., 2] * 0.9
        rgb = ImageEnhance.Color(Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))).enhance(0.75)
    if black_and_white:
        rgb = ImageOps.grayscale(rgb).convert('RGB')
    if blur:
        rgb = rgb.filter(ImageFilter.GaussianBlur(float(blur)))
    if alpha is not None:
        rgb.putalpha(alpha)
    out = _save(rgb, p)
    return _done(out, rgb)


PRESETS = {'1080p': (1920, 1080), 'full hd': (1920, 1080), 'hd': (1280, 720), '720p': (1280, 720), '4k': (3840, 2160),
           'instagram': (1080, 1080), 'square': (1080, 1080), 'story': (1080, 1920), 'wallpaper': (1920, 1080),
           'thumbnail': (320, 320), 'youtube thumbnail': (1280, 720), 'profile': (400, 400), 'a4': (2480, 3508)}


@srv.tool('Resize a picture (keeps its shape): width and/or height in px, or percent (e.g. 50), or a preset: '
          '1080p, 720p, 4k, instagram, story, thumbnail, profile, wallpaper, youtube thumbnail. Presets fit inside the size.',
          {'path': PATH, 'width': {'type': 'integer'}, 'height': {'type': 'integer'}, 'percent': N, 'preset': S})
def image_resize(path='', width=0, height=0, percent=0, preset=''):
    p = _pic(path)
    im = _open(p)
    W, H = im.size
    if preset:
        key = preset.lower().strip()
        if key not in PRESETS:
            raise ToolError('Presets: ' + ', '.join(PRESETS))
        tw, th = PRESETS[key]
        s = min(tw / W, th / H)
    elif percent:
        s = float(percent) / 100
    elif width and height:
        im2 = im.resize((int(width), int(height)), Image.LANCZOS)
        out = _save(im2, p)
        return _done(out, im2, 'Stretched to exactly that size.')
    elif width:
        s = int(width) / W
    elif height:
        s = int(height) / H
    else:
        raise ToolError('Give a width, height, percent or preset.')
    nw, nh = max(1, round(W * s)), max(1, round(H * s))
    im2 = im.resize((nw, nh), Image.LANCZOS)
    out = _save(im2, p)
    return _done(out, im2)


@srv.tool('Crop a picture. shape = 1:1, 4:3, 3:2, 16:9, 9:16, 4:5 (centred crop to that shape; focus = center, top, '
          'bottom, left or right), and/or trim edges in percent (trim_left, trim_right, trim_top, trim_bottom).',
          {'path': PATH, 'shape': S, 'focus': S, 'trim_left': N, 'trim_right': N, 'trim_top': N, 'trim_bottom': N})
def image_crop(path='', shape='', focus='center', trim_left=0, trim_right=0, trim_top=0, trim_bottom=0):
    p = _pic(path)
    im = _open(p)
    W, H = im.size
    l, t = W * float(trim_left or 0) / 100, H * float(trim_top or 0) / 100
    r, b = W - W * float(trim_right or 0) / 100, H - H * float(trim_bottom or 0) / 100
    if shape:
        m = re.match(r'\s*(\d+(?:\.\d+)?)\s*[:x/]\s*(\d+(?:\.\d+)?)\s*$', shape.replace('square', '1:1'))
        if not m:
            if shape.strip().lower() == 'square':
                m = re.match(r'(1):(1)', '1:1')
            else:
                raise ToolError('shape like 1:1, 16:9, 4:5')
        ratio = float(m.group(1)) / float(m.group(2))
        cw, ch = r - l, b - t
        if cw / ch > ratio:
            nw = ch * ratio
            fx = {'left': 0, 'right': 1}.get((focus or '').lower(), 0.5)
            l = l + (cw - nw) * fx
            r = l + nw
        else:
            nh = cw / ratio
            fy = {'top': 0, 'bottom': 1}.get((focus or '').lower(), 0.5)
            t = t + (ch - nh) * fy
            b = t + nh
    if r - l < 2 or b - t < 2:
        raise ToolError('That crop leaves nothing.')
    im2 = im.crop((round(l), round(t), round(r), round(b)))
    out = _save(im2, p)
    return _done(out, im2)


@srv.tool('Rotate (degrees clockwise, e.g. 90, 180, -90) and/or flip (horizontal = mirror, vertical) a picture.',
          {'path': PATH, 'degrees': N, 'flip': {'type': 'string', 'enum': ['none', 'horizontal', 'vertical']}})
def image_rotate(path='', degrees=0, flip='none'):
    p = _pic(path)
    im = _open(p)
    if degrees:
        im = im.rotate(-float(degrees), expand=True, resample=Image.BICUBIC,
                       fillcolor=(0, 0, 0, 0) if im.mode == 'RGBA' else None)
    if flip == 'horizontal':
        im = ImageOps.mirror(im)
    elif flip == 'vertical':
        im = ImageOps.flip(im)
    out = _save(im, p)
    return _done(out, im)


@srv.tool('Convert a picture to another format (jpg, png, webp, pdf) and/or make the file smaller: max_kb = target size.',
          {'path': PATH, 'format': {'type': 'string', 'enum': ['jpg', 'png', 'webp', 'pdf', 'same']}, 'max_kb': {'type': 'integer'}})
def image_convert(path='', format='same', max_kb=0):
    p = _pic(path)
    im = _open(p)
    ext = os.path.splitext(p)[1].lower() if format in ('', 'same', None) else '.' + format.lower().replace('jpeg', 'jpg')
    if not max_kb:
        out = _save(im, p, ext, tag='edited')
        return _done(out)
    if ext == '.png':
        ext = '.jpg' if im.mode != 'RGBA' else '.webp'
    q, scale, out = 90, 1.0, None
    for _ in range(14):
        cur = im if scale == 1.0 else im.resize((max(1, int(im.width * scale)), max(1, int(im.height * scale))), Image.LANCZOS)
        if out and os.path.exists(out):
            os.remove(out)
        out = _save(cur, p, ext, tag='small', quality=q)
        if os.path.getsize(out) / 1024 <= max_kb:
            return _done(out, cur)
        if q > 55:
            q -= 10
        else:
            scale *= 0.8
    return _done(out, None, f'Could not get under {max_kb} KB; this is the smallest I made.')


def _rembg_session():
    if _rembg['sess'] is None:
        if not os.path.exists(REMBG):
            raise ToolError('The background model is missing (~/models/rembg/isnet-general-use.onnx).')
        import onnxruntime as ort
        o = ort.SessionOptions()
        o.intra_op_num_threads = 4
        _rembg['sess'] = ort.InferenceSession(REMBG, o, providers=['CPUExecutionProvider'])
    return _rembg['sess']


@srv.tool('Remove the background of a picture (keeps the person/object, makes the rest transparent; saved as PNG). '
          'Leave background EMPTY (transparent) unless the user names a colour to put behind it, e.g. "white" or "#ff0000".',
          {'path': PATH, 'background': S})
def image_remove_background(path='', background=''):
    p = _pic(path)
    im = _open(p).convert('RGB')
    sess = _rembg_session()
    x = np.asarray(im.resize((1024, 1024), Image.LANCZOS)).astype(np.float32)
    x = x / max(float(x.max()), 1e-6)
    x = (x - np.array([0.485, 0.456, 0.406], dtype=np.float32)) / np.array([1.0, 1.0, 1.0], dtype=np.float32)
    x = x.transpose(2, 0, 1)[None].astype(np.float32)
    pred = sess.run(None, {sess.get_inputs()[0].name: x})[0][:, 0, :, :][0]
    pred = (pred - pred.min()) / max(float(pred.max() - pred.min()), 1e-6)
    mask = Image.fromarray((pred * 255).astype(np.uint8)).resize(im.size, Image.LANCZOS)
    cut = im.copy()
    cut.putalpha(mask)
    if background:
        try:
            from PIL import ImageColor
            col = ImageColor.getrgb(background.strip())
        except ValueError:
            raise ToolError(f'"{background}" is not a colour.')
        bg = Image.new('RGB', im.size, col)
        bg.paste(cut, mask=mask)
        out = _save(bg, p, '.png', tag='nobg')
        return _done(out, bg)
    out = _save(cut, p, '.png', tag='nobg')
    return _done(out, cut, 'The background is transparent.')


@srv.tool('Open a picture (the last edited one if no path) in the image viewer.', {'path': PATH})
def image_open(path=''):
    p = _pic(path)
    subprocess.Popen(['gio', 'open', p], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return f'Opened {F._short(p)}.'


@srv.tool('AI edit with FLUX Kontext: change a picture by a plain instruction ("make it night", "replace the sky with '
          'a sunset", "change the shirt to red", "remove the person on the left"). Best quality but SLOW (a few '
          'minutes); Lumi\'s chat model pauses meanwhile. Use the quick tools for simple adjustments.',
          {'path': PATH, 'instruction': S}, ['instruction'])
def image_ai_edit(instruction, path=''):
    p = _pic(path)
    flux = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'flux_edit.py')
    if not os.path.exists(flux):
        raise ToolError('AI editing (FLUX Kontext) is not installed yet.')
    out = _out(p, '.png', tag='ai')
    r = subprocess.run([sys.executable, flux, '--input', p, '--output', out, '--prompt', instruction],
                       capture_output=True, text=True, timeout=1800)
    if r.returncode != 0 or not os.path.exists(out):
        tail = (r.stderr or r.stdout).strip().splitlines()[-1:] or ['unknown error']
        raise ToolError('The AI edit failed: ' + tail[0])
    _last['path'] = out
    return _done(out, None, r.stdout.strip().splitlines()[-1] if r.stdout.strip() else '')


if __name__ == '__main__':
    srv.run()

#!/usr/bin/env python3
"""dot-ui Studio — the ML worker (runs in ~/dot-ui/ghost/.venv: numpy, Pillow, onnxruntime; CPU only, offline).

One JSON request per line on stdin, one JSON reply per line on stdout ({"id", "ok", "data"|"error"}; progress lines
{"id", "progress": 0..1, "text"}). Models (in ~/models): rembg/isnet-general-use.onnx (subject), studio/sam_*.onnx
(MobileSAM: click to select, sky), studio/lama_fp32.onnx (smart eraser), studio/esrgan_general_x4v3.onnx (upscale).

Every result is a NEW file in the cache (the caller's picture is never written).
"""
import hashlib
import json
import os
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

M = Path.home() / 'models'
MODELS = {'subject': M / 'rembg' / 'isnet-general-use.onnx', 'sam_enc': M / 'studio' / 'sam_encoder.onnx',
          'sam_dec': M / 'studio' / 'sam_decoder.onnx', 'lama': M / 'studio' / 'lama_fp32.onnx',
          'esrgan': M / 'studio' / 'esrgan_general_x4v3.onnx'}
CACHE = Path(os.environ.get('XDG_CACHE_HOME', Path.home() / '.cache')) / 'dot-ui' / 'studio' / 'ml'
SESS, EMB = {}, {}
RID = None


def progress(p, text=''):
    print(json.dumps({'id': RID, 'progress': round(float(p), 3), 'text': text}), flush=True)


def sess(name):
    if name not in SESS:
        import onnxruntime as ort
        if not MODELS[name].exists():
            raise RuntimeError(f'the model {MODELS[name].name} is missing')
        o = ort.SessionOptions()
        o.intra_op_num_threads = max(2, (os.cpu_count() or 4) - 2)
        SESS[name] = ort.InferenceSession(str(MODELS[name]), o, providers=['CPUExecutionProvider'])
    return SESS[name]


def load(path):
    im = Image.open(path)
    im.load()
    return im.convert('RGB')


def out_path(tag, ext='png'):
    CACHE.mkdir(parents=True, exist_ok=True)
    return CACHE / f'{tag}-{int(time.time() * 1000)}.{ext}'


def save_mask(m, tag):
    """m: float 0..1 (H, W) -> grey PNG; returns its path"""
    p = out_path(tag)
    Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8), 'L').save(p)
    return str(p)


def mask_size(w, h, cap=2048):
    k = min(1.0, cap / max(w, h))
    return max(1, round(w * k)), max(1, round(h * k))


# ---------------------------------------------------------------- subject (isnet)
def subject(path):
    im = load(path)
    s = sess('subject')
    progress(0.2, 'Finding the subject…')
    x = np.asarray(im.resize((1024, 1024), Image.BILINEAR)).astype(np.float32)
    x = x / max(float(x.max()), 1e-6)
    x = (x - np.array([0.485, 0.456, 0.406], np.float32)).transpose(2, 0, 1)[None]
    pred = s.run(None, {s.get_inputs()[0].name: x.astype(np.float32)})[0][0, 0]
    pred = (pred - pred.min()) / max(float(pred.max() - pred.min()), 1e-6)
    w, h = mask_size(*im.size)
    m = np.asarray(Image.fromarray((pred * 255).astype(np.uint8)).resize((w, h), Image.BILINEAR)).astype(np.float32) / 255
    return {'mask': save_mask(m, 'subject'), 'cover': float((m > 0.5).mean())}


# ---------------------------------------------------------------- MobileSAM
def _embed(path):
    key = hashlib.sha1(f'{path}|{os.path.getmtime(path)}'.encode()).hexdigest()
    if key in EMB:
        return EMB[key]
    im = load(path)
    w, h = im.size
    k = 1024 / max(w, h)
    rw, rh = round(w * k), round(h * k)
    x = np.asarray(im.resize((rw, rh), Image.BILINEAR)).astype(np.float32)
    progress(0.3, 'Looking at the photo…')
    e = sess('sam_enc').run(None, {'input_image': x})[0]
    EMB.clear()
    EMB[key] = (e, k, (w, h))
    return EMB[key]


def _sam(path, pts, labels):
    """pts in source pixels -> mask at mask_size()"""
    e, k, (w, h) = _embed(path)
    mw, mh = mask_size(w, h)
    coords = np.array([[[x * k, y * k] for x, y in pts] + [[0.0, 0.0]]], np.float32)
    labs = np.array([list(labels) + [-1]], np.float32)
    progress(0.7, 'Selecting…')
    r = sess('sam_dec').run(None, {'image_embeddings': e, 'point_coords': coords, 'point_labels': labs,
                                   'mask_input': np.zeros((1, 1, 256, 256), np.float32),
                                   'has_mask_input': np.zeros(1, np.float32),
                                   'orig_im_size': np.array([mh, mw], np.float32)})
    logits = r[0][0, 0]
    m = 1 / (1 + np.exp(-np.clip(logits, -30, 30)))
    return m, (mw, mh)


def select(path, points):
    """points: [[u, v, 1|0]] in source uv (1 = keep, 0 = leave out)"""
    im = Image.open(path)
    w, h = im.size
    m, _ = _sam(path, [(u * w, v * h) for u, v, _ in points], [int(l) for *_, l in points])
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))).astype(np.float32) / 255
    return {'mask': save_mask(m, 'select'), 'cover': float((m > 0.5).mean())}


def sky(path):
    """the sky: MobileSAM from points along the top of the photo; kept only if it really is a band along the top"""
    im = Image.open(path)
    w, h = im.size
    best = None
    for pts in ([(0.25, 0.04), (0.5, 0.04), (0.75, 0.04)], [(0.5, 0.06)], [(0.15, 0.05)], [(0.85, 0.05)]):
        m, _ = _sam(path, [(u * w, v * h) for u, v in pts], [1] * len(pts))
        top = float((m[: max(1, m.shape[0] // 40)] > 0.5).mean())
        cover = float((m > 0.5).mean())
        if top > 0.5 and 0.04 < cover < 0.85 and (best is None or top > best[0]):
            best = (top, m, cover)
        if best and best[0] > 0.9:
            break
    if not best:
        raise RuntimeError('no sky found in this photo')
    m = np.asarray(Image.fromarray((best[1] * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.5))).astype(np.float32) / 255
    return {'mask': save_mask(m, 'sky'), 'cover': best[2]}


def paint(path, strokes, cap=2048):
    """strokes: [{r: radius in source px, pts: [[u, v]], erase?}] -> a soft mask"""
    w, h = Image.open(path).size
    mw, mh = mask_size(w, h, cap)
    k = mw / w
    m = Image.new('L', (mw, mh), 0)
    d = ImageDraw.Draw(m)
    for s in strokes:
        r = max(1, s['r'] * k)
        col = 0 if s.get('erase') else 255
        pts = [(u * mw, v * mh) for u, v in s['pts']]
        for i, (x, y) in enumerate(pts):
            d.ellipse([x - r, y - r, x + r, y + r], fill=col)
            if i:
                d.line([pts[i - 1], (x, y)], fill=col, width=int(r * 2))
    return m


def mask_from(path, mask, strokes=None):
    if mask:
        return Image.open(mask).convert('L')
    return paint(path, strokes or [])


def combine(path, mask, strokes):
    """a selection mask with brush strokes added (and erase strokes taken out); no mask = only the strokes"""
    if mask:
        base = np.asarray(Image.open(mask).convert('L')).astype(np.float32) / 255
    else:
        w, h = Image.open(path).size
        mw, mh = mask_size(w, h)
        base = np.zeros((mh, mw), np.float32)
    H, W = base.shape
    cap = max(W, H)
    add = np.asarray(paint(path, [s for s in strokes if not s.get('erase')], cap).resize((W, H))).astype(np.float32) / 255
    sub = np.asarray(paint(path, [{**s, 'erase': False} for s in strokes if s.get('erase')], cap).resize((W, H))).astype(np.float32) / 255
    m = np.clip(np.maximum(base, add) - sub, 0, 1)
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(2))).astype(np.float32) / 255
    return {'mask': save_mask(m, 'brush'), 'cover': float((m > 0.5).mean())}


# ---------------------------------------------------------------- LaMa eraser
def erase(path, strokes):
    """paint over things -> they are gone (LaMa fills them from the surroundings). New full-size picture."""
    im = load(path)
    w, h = im.size
    m = paint(path, strokes, cap=max(w, h))                   # full resolution
    m = m.filter(ImageFilter.MaxFilter(5))
    a = np.asarray(m) > 127
    if not a.any():
        raise RuntimeError('paint over what should go first')
    ys, xs = np.nonzero(a)
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    # a square around the painted area with plenty of context, at least 512 px
    side = int(max(x1 - x0, y1 - y0) * 2.4) + 64
    side = max(512, min(side, max(w, h)))
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    bx0 = int(np.clip(cx - side // 2, 0, max(0, w - side)))
    by0 = int(np.clip(cy - side // 2, 0, max(0, h - side)))
    box = (bx0, by0, min(w, bx0 + side), min(h, by0 + side))
    crop, mcrop = im.crop(box), m.crop(box)
    progress(0.25, 'Filling in…')
    x = np.asarray(crop.resize((512, 512), Image.BICUBIC)).astype(np.float32).transpose(2, 0, 1)[None] / 255
    mk = (np.asarray(mcrop.resize((512, 512), Image.BILINEAR)) > 20).astype(np.float32)[None, None]
    y = sess('lama').run(None, {'image': x, 'mask': mk})[0][0].transpose(1, 2, 0)
    if y.max() <= 1.5:
        y = y * 255
    progress(0.85, 'Blending…')
    fill = Image.fromarray(np.clip(y, 0, 255).astype(np.uint8)).resize(crop.size, Image.LANCZOS)
    feather = mcrop.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(max(1.5, side / 400)))
    crop.paste(fill, (0, 0), feather)
    res = im.copy()
    res.paste(crop, box[:2])
    p = out_path('erase', 'jpg' if Path(path).suffix.lower() in ('.jpg', '.jpeg') else 'png')
    res.save(p, **({'quality': 97, 'subsampling': 0} if p.suffix == '.jpg' else {}))
    return {'image': str(p), 'w': w, 'h': h}


# ---------------------------------------------------------------- Real-ESRGAN upscale
def upscale(path, scale=2, restore=False, max_side=8192):
    """scale 2 or 4 (4x model, 2x = 4x then down); restore = same size, sharper (4x then back down)"""
    im = load(path)
    w, h = im.size
    if not restore and max(w, h) * scale > max_side:
        raise RuntimeError(f'{w}×{h} × {scale} would be bigger than {max_side} px; try 2× or crop first')
    s = sess('esrgan')
    T, P = 128, 8                                               # tile, overlap
    x = np.asarray(im).astype(np.float32) / 255
    out = np.zeros((h * 4, w * 4, 3), np.float32)
    ys = list(range(0, max(1, h - P), T - 2 * P)) if h > T else [0]
    xs = list(range(0, max(1, w - P), T - 2 * P)) if w > T else [0]
    n, i = len(ys) * len(xs), 0
    for ty in ys:
        for tx in xs:
            y0, x0 = min(ty, max(0, h - T)), min(tx, max(0, w - T))
            tile = x[y0:y0 + T, x0:x0 + T]
            th, tw = tile.shape[:2]
            if th < T or tw < T:
                tile = np.pad(tile, ((0, T - th), (0, T - tw), (0, 0)), mode='reflect')
            r = s.run(None, {'image': tile.transpose(2, 0, 1)[None]})[0][0].transpose(1, 2, 0)
            # keep the centre of each tile (edges come from the neighbour)
            iy0 = 0 if y0 == 0 else P
            ix0 = 0 if x0 == 0 else P
            iy1 = th if y0 + T >= h else th - P
            ix1 = tw if x0 + T >= w else tw - P
            out[(y0 + iy0) * 4:(y0 + iy1) * 4, (x0 + ix0) * 4:(x0 + ix1) * 4] = r[iy0 * 4:iy1 * 4, ix0 * 4:ix1 * 4]
            i += 1
            if i % 8 == 0 or i == n:
                progress(i / n * 0.95, f'Upscaling… {i}/{n}')
    big = Image.fromarray((np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8))
    tw, th = (w, h) if restore else (w * scale, h * scale)
    if big.size != (tw, th):
        big = big.resize((tw, th), Image.LANCZOS)
    p = out_path('restore' if restore else f'up{scale}x', 'png')
    big.save(p, compress_level=3)
    return {'image': str(p), 'w': tw, 'h': th}


def invert(mask):
    m = 1 - np.asarray(Image.open(mask).convert('L')).astype(np.float32) / 255
    return {'mask': save_mask(m, 'invert'), 'cover': float((m > 0.5).mean())}


OPS = {'invert': invert, 'subject': subject, 'select': select, 'sky': sky, 'combine': combine, 'erase': erase, 'upscale': upscale,
       'ping': lambda: {'models': {k: v.exists() for k, v in MODELS.items()}}}


def main():
    global RID
    for line in sys.stdin:
        try:
            req = json.loads(line)
        except ValueError:
            continue
        RID = req.get('id')
        try:
            data = OPS[req['op']](**(req.get('args') or {}))
            print(json.dumps({'id': RID, 'ok': True, 'data': data}), flush=True)
        except Exception as e:  # noqa: BLE001 — sent to the page
            import traceback
            traceback.print_exc(file=sys.stderr)
            print(json.dumps({'id': RID, 'ok': False, 'error': str(e)}), flush=True)


if __name__ == '__main__':
    main()

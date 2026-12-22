#!/usr/bin/env python3
"""Turn the tour clips into README media.
   make-media.py OUTDIR  ->  OUTDIR/<chapter>.gif (one per chapter) and OUTDIR/dot-ui-tour.mp4 (everything, in order)
   CLIP_DIRS=d-cafe-out MP4_NAME=lumi-cafe.mp4 make-media.py OUTDIR  ->  just the café film
Clips are read from tour/*-out/clip-NNN-<chapter>.mp4; chapters are ordered by their number (99-outro last)."""
import glob, os, re, sys
import gi
gi.require_version('Gst', '1.0')
from gi.repository import Gst
from PIL import Image
from PIL import ImageChops

Gst.init(None)
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1]
GIF_W, GIF_FPS = int(os.environ.get('GIF_W', 800)), int(os.environ.get('GIF_FPS', 8))
MP4_W, MP4_H, MP4_FPS = 1280, 720, 30


def frames(path, fps, w, h):
    p = Gst.parse_launch(f'filesrc location="{path}" ! decodebin ! videoconvert ! videoscale ! videorate ! '
                         f'video/x-raw,format=RGB,width={w},height={h},framerate={fps}/1 ! appsink name=s sync=false max-buffers=8')
    s = p.get_by_name('s')
    p.set_state(Gst.State.PLAYING)
    while True:
        smp = s.emit('pull-sample')
        if smp is None:
            break
        b = smp.get_buffer()
        ok, m = b.map(Gst.MapFlags.READ)
        yield Image.frombytes('RGB', (w, h), bytes(m.data))
        b.unmap(m)
    p.set_state(Gst.State.NULL)


clips = {}
for f in sorted(glob.glob(os.path.join(HERE, os.environ.get('CLIP_DIRS', '*-out'), 'clip-*.mp4'))):     # CLIP_DIRS=d-cafe-out: one film
    ch = re.match(r'clip-\d+-(.+)\.mp4', os.path.basename(f)).group(1)
    clips.setdefault(ch, []).append(f)
order = sorted(clips, key=lambda c: int(c.split('-')[0]))
os.makedirs(OUT, exist_ok=True)
only = set(sys.argv[2:])

# one GIF per chapter: a shared palette per chapter keeps it small and steady
gh = round(GIF_W * 9 / 16) // 2 * 2
for ch in order:
    if os.environ.get('MP4_ONLY') or (only and ch not in only):
        continue
    fr = [im for f in clips[ch] for im in frames(f, GIF_FPS, GIF_W, gh)]
    sample = Image.new('RGB', (GIF_W, gh * 6))
    for i in range(6):
        sample.paste(fr[len(fr) * i // 6], (0, gh * i))
    pal = sample.quantize(colors=255, method=Image.Quantize.MEDIANCUT)
    q = [Image.frombytes('L', (GIF_W, gh), im.quantize(palette=pal, dither=Image.Dither.NONE).tobytes()) for im in fr]
    # after the first frame, pixels that did not change become transparent (index 255): far smaller files
    out = []
    for i, a in enumerate(q):
        b = a.copy()
        if i:
            same = ImageChops.difference(a, q[i - 1]).point(lambda v: 255 if v == 0 else 0)
            b.paste(255, mask=same)
        im = Image.frombytes('P', (GIF_W, gh), b.tobytes())
        im.putpalette(pal.getpalette()[:765] + [0, 0, 0])
        im.info['transparency'] = 255
        out.append(im)
    path = os.path.join(OUT, f'{ch}.gif')
    out[0].save(path, save_all=True, append_images=out[1:], duration=round(1000 / GIF_FPS), loop=0, optimize=False, disposal=1, transparency=255)
    print(f'{ch}: {len(fr)} frames, {len(fr) / GIF_FPS:.0f} s, {os.path.getsize(path) / 1e6:.1f} MB')

# the whole tour as one MP4
if not only or os.environ.get('MP4_ONLY'):
    mp4 = os.path.join(OUT, os.environ.get('MP4_NAME', 'dot-ui-tour.mp4'))
    p = Gst.parse_launch(f'appsrc name=a format=time is-live=false caps=video/x-raw,format=RGB,width={MP4_W},height={MP4_H},framerate={MP4_FPS}/1 ! '
                         f'videoconvert ! video/x-raw,format=I420 ! x264enc speed-preset=slow pass=qual quantizer=30 key-int-max=150 ! '
                         f'video/x-h264,profile=high ! mp4mux faststart=true ! filesink location="{mp4}"')
    a = p.get_by_name('a')
    p.set_state(Gst.State.PLAYING)
    n = 0
    for ch in order:
        for f in clips[ch]:
            for im in frames(f, MP4_FPS, MP4_W, MP4_H):
                buf = Gst.Buffer.new_wrapped(im.tobytes())
                buf.pts = n * Gst.SECOND // MP4_FPS
                buf.duration = Gst.SECOND // MP4_FPS
                a.emit('push-buffer', buf)
                n += 1
    a.emit('end-of-stream')
    p.get_bus().timed_pop_filtered(Gst.CLOCK_TIME_NONE, Gst.MessageType.EOS | Gst.MessageType.ERROR)
    p.set_state(Gst.State.NULL)
    print(f'mp4: {n / MP4_FPS:.0f} s, {os.path.getsize(mp4) / 1e6:.1f} MB')

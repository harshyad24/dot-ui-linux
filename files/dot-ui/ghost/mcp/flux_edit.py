#!/usr/bin/env python3
"""FLUX.1 Kontext picture edit through stable-diffusion.cpp (CUDA build in ~/stable-diffusion.cpp).

  flux_edit.py --input in.png --output out.png --prompt "make it night" [--size 768] [--steps 20]
  flux_edit.py --output new.png --prompt "a solar farm at sunrise" [--aspect 16:9]      (a new picture from words)

The picture is scaled so its area is about size×size (sides a multiple of 16, shape kept), edited on the GPU,
and the result is scaled back to the original size. The GPU must be free: Lumi's daemon pauses GPT-OSS first.
Prints one line at the end: "AI edit took N s."  Model licence: FLUX.1 Kontext [dev] is non-commercial.
"""
import argparse, os, subprocess, sys, tempfile, time
from PIL import Image, ImageOps

SD = os.path.expanduser(os.environ.get('LUMI_SD_CLI', '~/stable-diffusion.cpp/build/bin/sd-cli'))
M = os.path.expanduser('~/models/flux')
FILES = {'diffusion-model': 'flux1-kontext-dev-Q4_K_S.gguf', 'vae': 'ae.safetensors', 'clip_l': 'clip_l.safetensors',
         't5xxl': 't5-v1_1-xxl-encoder-Q4_K_M.gguf'}


def picture_model():
    """The picture model chosen in dot-ui › Lumi › Models (models.py): (files {flag: path}, kind, can_edit, name).
    FLUX needs its helper files (ae/vae, clip_l, t5xxl) next to it; a Stable Diffusion checkpoint is one file."""
    try:
        sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        import models as MD
        m = MD.chosen('image')
    except Exception:
        m = None
    if not m:
        return {k: os.path.join(M, v) for k, v in FILES.items()}, 'flux', True, 'FLUX.1 Kontext'
    if m['arch'] in ('flux', 'chroma', ''):
        parts = m.get('parts') or {}
        files = {'diffusion-model': m['path'], 'vae': parts.get('vae'), 'clip_l': parts.get('clip_l'), 't5xxl': parts.get('t5xxl')}
        return files, 'flux', bool(m.get('edits')), m['name']
    files = {'model': m['path']}
    if (m.get('parts') or {}).get('vae'):
        files['vae'] = m['parts']['vae']
    return files, 'sd', False, m['name']


def main():
    a = argparse.ArgumentParser()
    a.add_argument('--input')
    a.add_argument('--aspect', default='16:9', help='new pictures only: 16:9, 4:3, 1:1, 3:4, 9:16')
    a.add_argument('--output', required=True)
    a.add_argument('--prompt', required=True)
    a.add_argument('--size', type=int, default=int(os.environ.get('LUMI_FLUX_SIZE', 768)))
    a.add_argument('--steps', type=int, default=int(os.environ.get('LUMI_FLUX_STEPS', 20)))
    a.add_argument('--seed', type=int, default=-1)
    o = a.parse_args()
    if not os.path.exists(SD):
        sys.exit('stable-diffusion.cpp is not built (~/stable-diffusion.cpp/build/bin/sd-cli).')
    files, family, can_edit, name = picture_model()
    for k, f in files.items():
        if not f or not os.path.exists(f):
            sys.exit(f'{name}: the {k} file is missing next to it (see dot-ui › Lumi › Models).')
    if o.input and not can_edit:
        sys.exit(f'{name} makes new pictures but cannot edit one. Choose an editing model (FLUX Kontext) in dot-ui › Lumi › Models.')
    if os.path.exists(o.output):
        sys.exit('The output file exists already; nothing was overwritten.')

    if o.input:
        src = ImageOps.exif_transpose(Image.open(o.input))
        W, H = src.size
    else:                                       # a new picture: the shape asked for, about size×size pixels
        src = None
        try:
            aw, ah = (float(x) for x in o.aspect.split(':'))
        except ValueError:
            aw, ah = 16, 9
        W, H = round(o.size * (aw / ah) ** 0.5 / 16) * 16, round(o.size * (ah / aw) ** 0.5 / 16) * 16
    s = (o.size * o.size / (W * H)) ** 0.5
    w, h = max(256, round(W * s / 16) * 16), max(256, round(H * s / 16) * 16)
    t0 = time.time()
    with tempfile.TemporaryDirectory(prefix='lumi-flux-') as tmp:
        ref, out = os.path.join(tmp, 'ref.png'), os.path.join(tmp, 'out.png')
        if src is not None:
            src.convert('RGB').resize((w, h), Image.LANCZOS).save(ref)
        flags = sum([[f'--{k}' if k != 'model' else '-m', v] for k, v in files.items()], [])
        if family == 'flux':
            tune = ['--cfg-scale', '1.0', '--guidance', '2.5' if src is not None else '3.5', '--sampling-method', 'euler', '--backend', 'te=cpu',
                    '--attn-type', 'off,diffusion=flash']
        else:                                   # Stable Diffusion: classic guidance
            tune = ['--cfg-scale', '6.0', '--sampling-method', 'euler_a', '-n', 'text, letters, watermark, blurry']
        cmd = [SD] + flags + (['-r', ref] if src is not None else []) + [
            '-p', o.prompt, '-W', str(w), '-H', str(h), '--steps', str(o.steps), '--seed', str(o.seed)] + tune + [
            '--offload-to-cpu', '--vae-tiling', '-o', out]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0 or not os.path.exists(out):
            err = [l for l in (r.stderr + r.stdout).splitlines() if 'error' in l.lower()] or (r.stderr + r.stdout).splitlines()[-3:]
            sys.exit('stable-diffusion.cpp failed: ' + (err[-1] if err else f'exit {r.returncode}'))
        res = Image.open(out).convert('RGB')
        if (w, h) != (W, H):
            res = res.resize((W, H), Image.LANCZOS)
        if src is not None and src.mode in ('RGBA', 'LA'):                      # keep a cut-out's transparency
            res.putalpha(src.getchannel('A'))
        res.save(o.output)
    print(f'AI {"edit" if src is not None else "picture"} took {time.time() - t0:.0f} s.')


if __name__ == '__main__':
    main()

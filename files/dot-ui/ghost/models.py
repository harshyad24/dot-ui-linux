"""Lumi's models: what is on this computer, what each one can do, and which one does which job.

Nothing is tied to one model. Lumi scans the model folders, reads each file's own header (GGUF metadata) and sorts
what it finds into kinds:

  text     a language model (chat, writing, commands)
  vision   a language model with a picture reader (an mmproj file next to it): sees pages and pictures
  image    a picture generator (FLUX, Stable Diffusion) for stable-diffusion.cpp, with its helper files
  voice    speech to text (Parakeet, Whisper)

The user picks one model per job in dot-ui › Lumi › Models; the choice lives in ~/.config/dot-ui/models.json:

  chat       the notch: voice and typed commands            text or vision
  write      LibreOffice: drafts, pen tools, theme brief    text or vision
  design     LibreOffice: looks at the real pages           vision (a text model is allowed with a warning)
  image      pictures and theme backgrounds                 image only
  voice      speech to text                                 voice only

A job left empty gets the best fit found. `python3 models.py` prints what was found.
"""
import glob, json, os, re, struct, subprocess, time

HOME = os.path.expanduser('~')
CFG = os.path.join(os.environ.get('XDG_CONFIG_HOME') or os.path.join(HOME, '.config'), 'dot-ui', 'models.json')
DIRS = [os.path.join(HOME, 'models'), os.path.join(HOME, '.cache', 'huggingface', 'hub'), os.path.join(HOME, '.cache', 'llama.cpp'),
        os.path.join(HOME, '.lmstudio', 'models'), os.path.join(HOME, 'whisper.cpp', 'models')]
JOBS = {
    'chat': ('Chat and voice commands', 'The notch: what you say or type to Lumi.', ('text', 'vision')),
    'write': ('Writing in LibreOffice', 'Drafts, the pen tools, picture plans and theme briefs.', ('text', 'vision')),
    'design': ('Design in LibreOffice', 'Looks at the real pages and slides and fixes the layout.', ('vision',)),
    'image': ('Pictures', 'New pictures, picture edits and theme backgrounds.', ('image',)),
    'voice': ('Speech to text', 'Turns what you say into words, on this computer.', ('voice',)),
}
PARTS = re.compile(r'(mmproj|vae|^ae\.|clip_l|clip-l|t5|umt5|text_encoder|tokenizer)', re.I)
IMAGE_ARCH = {'flux', 'sd1', 'sd2', 'sdxl', 'sd3', 'stable-diffusion', 'chroma', 'wan', 'qwen_image', 'hidream'}


# ------------------------------------------------------------------ GGUF header
_T = {0: 'B', 1: 'b', 2: 'H', 3: 'h', 4: 'I', 5: 'i', 6: 'f', 7: '?', 10: 'Q', 11: 'q', 12: 'd'}


def gguf_meta(path, want=None):
    """The key/value header of a GGUF file (strings and numbers; long arrays are skipped). {} when it is not GGUF."""
    out = {}
    try:
        with open(path, 'rb') as f:
            if f.read(4) != b'GGUF':
                return {}
            ver, = struct.unpack('<I', f.read(4))
            if ver < 2:
                return {}
            _, nkv = struct.unpack('<QQ', f.read(16))

            def s():
                n, = struct.unpack('<Q', f.read(8))
                return f.read(n).decode('utf-8', 'replace')

            def val(t):
                if t == 8:
                    return s()
                if t == 9:
                    at, n = struct.unpack('<IQ', f.read(12))
                    if at == 8:
                        if n > 64:                              # token lists: skip
                            for _ in range(n):
                                m, = struct.unpack('<Q', f.read(8))
                                f.seek(m, 1)
                            return None
                        return [s() for _ in range(n)]
                    size = struct.calcsize('<' + _T[at])
                    if n > 64:
                        f.seek(size * n, 1)
                        return None
                    return list(struct.unpack('<' + _T[at] * n, f.read(size * n)))
                fmt = '<' + _T[t]
                return struct.unpack(fmt, f.read(struct.calcsize(fmt)))[0]
            for _ in range(min(nkv, 4096)):
                k = s()
                t, = struct.unpack('<I', f.read(4))
                v = val(t)
                if v is not None and (want is None or k in want or k.endswith(want)):
                    out[k] = v
    except (OSError, struct.error, KeyError, UnicodeDecodeError):
        return out
    return out


# ------------------------------------------------------------------ scanning
def _gpu():
    """(VRAM MB, RAM MB)"""
    vram = 0
    try:
        r = subprocess.run(['nvidia-smi', '--query-gpu=memory.total', '--format=csv,noheader,nounits'], capture_output=True, text=True, timeout=5)
        vram = int(r.stdout.split()[0])
    except Exception:
        pass
    ram = 0
    try:
        ram = int(next(l for l in open('/proc/meminfo') if l.startswith('MemTotal')).split()[1]) // 1024
    except Exception:
        pass
    return vram, ram


def _size(path):
    m = re.match(r'(.*)-00001-of-(\d{5})\.gguf$', path)
    if m:                                                   # a model split into several files counts once
        return sum(os.path.getsize(p) for p in glob.glob(f'{m.group(1)}-*-of-{m.group(2)}.gguf'))
    return os.path.getsize(path)


def _label(meta, path):
    name = meta.get('general.name') or ''
    base = os.path.basename(path)
    if not name or name.lower() in ('models', 'model'):
        name = re.sub(r'(-\d{5}-of-\d{5})?\.gguf$', '', base)
    size = meta.get('general.size_label') or ''
    if size and size.lower() not in name.lower():
        name = f'{name} {size}'
    q = re.search(r'(Q\d_[A-Z0-9_]+|Q\d_\d|F16|BF16|MXFP4|IQ\d_[A-Z]+)', base, re.I)
    return name.replace('_', ' ').strip(), (q.group(1).upper() if q else '')


def _fit(size_mb, vram, ram, moe):
    if not vram:
        return 'cpu', 'No NVIDIA card found: runs on the processor (slow).'
    if size_mb + 900 <= vram:
        return 'gpu', 'Fits on the graphics card: fast.'
    if size_mb + 1500 <= vram + ram * 0.7:
        return 'split', ('Partly in RAM (experts on the processor): good speed.' if moe else
                         'Partly in RAM: works, slower than a model that fits the card.')
    return 'too-big', 'Bigger than this computer’s graphics card and RAM together: it will not load.'


def scan(dirs=None):
    """Every model found: [{id, kind, name, quant, path, mmproj, size_mb, arch, params, fit, why, thinks, parts}]"""
    vram, ram = _gpu()
    dirs = [d for d in (dirs or DIRS + list(load().get('folders') or [])) if os.path.isdir(d)]
    files = []
    for d in dirs:
        for p in glob.glob(os.path.join(d, '**', '*.gguf'), recursive=True) + glob.glob(os.path.join(d, '**', '*.safetensors'), recursive=True):
            rp = os.path.realpath(p)
            if rp not in [x[1] for x in files] and not re.search(r'-0000[2-9]-of-|-000[1-9]\d-of-', p):
                files.append((p, rp))
    found, mmprojs, image_parts = [], {}, {}
    for p, rp in files:
        base = os.path.basename(p)
        folder = os.path.dirname(p)
        meta = gguf_meta(rp, want=('general.architecture', 'general.name', 'general.size_label', '.context_length', '.expert_count',
                                   'tokenizer.chat_template', 'general.type', 'clip.has_vision_encoder', 'general.basename')) if p.endswith('.gguf') else {}
        arch = (meta.get('general.architecture') or '').lower()
        if arch == 'clip' or 'mmproj' in base.lower():
            mmprojs.setdefault(folder, []).append(p)
            continue
        if re.match(r'(ggml-.*\.bin)$', base):
            continue
        low = base.lower()
        is_image = arch in IMAGE_ARCH or (not arch and re.search(r'(flux|sdxl|sd3|stable.?diffusion|kontext|chroma)', low)) or \
            (p.endswith('.safetensors') and re.search(r'(flux|sdxl|sd3|stable.?diffusion|kontext)', low))
        if PARTS.search(base) and not is_image:
            image_parts.setdefault(folder, []).append(p)
            continue
        if p.endswith('.safetensors') and not is_image:
            continue
        size_mb = _size(rp) // (1024 * 1024)
        if is_image:
            found.append({'id': p, 'kind': 'image', 'name': re.sub(r'\.(gguf|safetensors)$', '', base), 'quant': '', 'path': p,
                          'size_mb': size_mb, 'arch': arch or 'flux', 'edits': 'kontext' in low})
            continue
        if not arch:
            continue
        name, quant = _label(meta, p)
        moe = bool(next((v for k, v in meta.items() if k.endswith('.expert_count') and v), 0))
        tmpl = meta.get('tokenizer.chat_template') or ''
        ctx = next((v for k, v in meta.items() if k.endswith('.context_length')), 0)
        found.append({'id': p, 'kind': 'text', 'name': name, 'quant': quant, 'path': p, 'size_mb': size_mb, 'arch': arch,
                      'moe': moe, 'ctx': ctx, 'thinks': 'reasoning_effort' if 'reasoning_effort' in tmpl else
                      ('enable_thinking' if 'enable_thinking' in tmpl else ''), 'tools': 'tool' in tmpl})
    for m in found:                                          # a picture reader in the same folder makes a vision model
        if m['kind'] == 'text':
            mm = mmprojs.get(os.path.dirname(m['path'])) or []
            if mm:
                stem = re.sub(r'[-_.](Q\d.*|F16|BF16|instruct).*$', '', os.path.basename(m['path']), flags=re.I).lower()
                pick = next((x for x in mm if any(t in os.path.basename(x).lower() for t in re.findall(r'\d+b', stem))), mm[0])
                m.update(kind='vision', mmproj=pick, size_mb=m['size_mb'] + os.path.getsize(pick) // (1024 * 1024))
        if m['kind'] == 'image':
            parts = image_parts.get(os.path.dirname(m['path'])) or []
            pick = lambda rx: next((x for x in parts if re.search(rx, os.path.basename(x), re.I)), '')   # noqa: E731
            m['parts'] = {'vae': pick(r'(^ae\.|vae)'), 'clip_l': pick(r'clip.?l'), 't5xxl': pick(r'(t5|umt5)')}
            m['complete'] = all(m['parts'].values()) if m['arch'] in ('flux', '') else bool(m['parts']['vae'] or True)
        m['fit'], m['why'] = _fit(m['size_mb'], vram, ram, m.get('moe'))
    found += _voices()
    for m in found:
        m.setdefault('fit', 'cpu')
        m.setdefault('why', '')
    return found


def _voices():
    hub = os.path.join(HOME, '.cache', 'huggingface', 'hub')
    out = []
    for v, name, why in (('v2', 'Parakeet 0.6B v2', 'English, very accurate; runs on the processor.'),
                         ('v3', 'Parakeet 0.6B v3', '25 European languages; runs on the processor.')):
        if glob.glob(os.path.join(hub, f'models--istupakov--parakeet-tdt-0.6b-{v}-onnx', 'snapshots', '*')):
            out.append({'id': f'parakeet-{v}', 'kind': 'voice', 'name': name, 'path': '', 'size_mb': 640, 'why': why, 'fit': 'cpu'})
    for f in sorted(glob.glob(os.path.join(HOME, 'whisper.cpp', 'models', 'ggml-*.bin'))):
        n = os.path.basename(f)[5:-4]
        if 'silero' in n or 'for-tests' in n:
            continue
        out.append({'id': f'whisper:{f}', 'kind': 'voice', 'name': f'Whisper {n}', 'path': f, 'size_mb': os.path.getsize(f) // 2 ** 20,
                    'why': 'English only.' if n.endswith('.en') else 'Many languages.', 'fit': 'cpu'})
    return out


# ------------------------------------------------------------------ the user's choices
def load():
    try:
        with open(CFG) as f:
            c = json.load(f)
            return c if isinstance(c, dict) else {}
    except (OSError, ValueError):
        return {}


def save(c):
    os.makedirs(os.path.dirname(CFG), exist_ok=True)
    tmp = CFG + '.tmp'
    with open(tmp, 'w') as f:
        json.dump(c, f, indent=2)
    os.replace(tmp, CFG)


def _rank(m):
    """Best first for a job: fits the card, then bigger (more parameters write better), vision a little behind for text."""
    order = {'gpu': 0, 'split': 1, 'cpu': 2, 'too-big': 9}
    return (order.get(m.get('fit'), 5), -m.get('size_mb', 0))


_cache = {'t': 0, 'models': None}


def models(fresh=False):
    if fresh or not _cache['models'] or time.time() - _cache['t'] > 30:
        _cache.update(t=time.time(), models=scan())
    return _cache['models']


def chosen(job, fresh=False):
    """The model doing a job: the user's choice if it is still there, else the best fit found (None if nothing fits)."""
    ms = models(fresh)
    want = load().get(job)
    hit = next((m for m in ms if m['id'] == want), None)
    if hit and (hit['kind'] in JOBS[job][2] or (job == 'design' and hit['kind'] == 'text')):
        return hit
    kinds = JOBS[job][2]
    cands = [m for m in ms if m['kind'] in kinds and m.get('fit') != 'too-big']
    if job in ('chat', 'write'):                              # a plain text model first: it is usually the stronger writer
        cands.sort(key=lambda m: (m['kind'] != 'text', _rank(m)))
        default = next((m for m in cands if 'gpt-oss' in m['id'].lower()), None)   # what Lumi was tuned on
        return default or (cands[0] if cands else None)
    if job == 'image':
        cands.sort(key=lambda m: (not m.get('complete'), not m.get('edits'), _rank(m)))
    elif job == 'voice':
        cands.sort(key=lambda m: (m['id'] != 'parakeet-v2', m['id'] != 'parakeet-v3', -m['size_mb']))
    else:
        cands.sort(key=_rank)
    return cands[0] if cands else None


def warnings(c=None):
    """Problems with the current choices, in words, per job."""
    c = load() if c is None else c
    ms = {m['id']: m for m in models()}
    w = {}
    for job, (title, _, kinds) in JOBS.items():
        m = ms.get(c.get(job)) if c.get(job) else chosen(job)
        if not m:
            w[job] = 'Nothing found for this job yet. See “How to add models”.'
        elif m['kind'] not in kinds:
            w[job] = ('This model cannot see pictures: design needs a vision model (one with an mmproj file next to it). '
                      'The design step will not start with it.') if job == 'design' else f'{m["name"]} cannot do this job.'
        elif m.get('fit') == 'too-big':
            w[job] = m['why']
        elif job == 'image' and not m.get('complete', True):
            w[job] = 'Helper files are missing next to it (ae/vae, clip_l and t5xxl for FLUX).'
    return w


# ------------------------------------------------------------------ starting a model with llama.cpp
def llama_args(m, port, ctx=None):
    """llama-server arguments for a text or vision model, sized to this computer."""
    vram, ram = _gpu()
    common = ['-fa', 'on', '--jinja', '-ctk', 'q8_0', '-ctv', 'q8_0', '-np', '1', '--no-webui', '-t', os.environ.get('GHOST_THREADS', '5'),
              '--host', '127.0.0.1', '--port', str(port)]
    a = ['-m', m['path']]
    if m.get('mmproj'):
        a += ['--mmproj', m['mmproj']]
    ctx = ctx or min(int(m.get('ctx') or 8192), 12288 if m.get('arch') == 'gpt-oss' else 8192 if m['kind'] == 'vision' else 12288)
    a += ['-c', str(ctx), '--no-warmup']
    if m.get('arch') == 'gpt-oss':                           # the tuning Lumi was built on (fast start, prompt cache)
        a += ['--no-repack', '--swa-full', '-cram', '1024', '--chat-template-kwargs', '{"reasoning_effort": "low"}']
    if m.get('arch') == 'gpt-oss' and vram:                 # measured on a 6 GB card: 15 of 24 layers' experts in RAM
        a += ['-ngl', '99', '--n-cpu-moe', os.environ.get('GHOST_NCMOE', '15' if vram < 10000 else '0')]
    elif not vram:
        a += ['-ngl', '0']
    else:                                                    # llama.cpp fits the rest to the card itself (--fit)
        a += ['--fit', 'on']
    return a + common


def efforts(m):
    """What Quick / Good / Accurate change for this model: 'effort' (thinking length), 'thinking' (on/off) or 'length'."""
    t = (m or {}).get('thinks')
    return 'effort' if t == 'reasoning_effort' else 'thinking' if t == 'enable_thinking' else 'length'


if __name__ == '__main__':
    for m in scan():
        print(f'{m["kind"]:7} {m.get("fit", ""):7} {m["size_mb"]:6} MB  {m["name"]} {m.get("quant", "")}  {m.get("mmproj", "") and "+mmproj"}')
    print({j: (chosen(j) or {}).get('name') for j in JOBS})
    print(warnings())

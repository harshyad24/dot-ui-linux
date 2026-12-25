"""DOT-UI · Ghost (the local AI in the notch) and Share: settings and status.

Both live in the dot-ui shell extension; this page edits the same settings files, and the extension
picks changes up straight away (it watches them).
"""
import json
import os
import socket
import subprocess
import sys
import urllib.request
from pathlib import Path

HOME = Path.home()
CFG = Path(os.environ.get('XDG_CONFIG_HOME', HOME / '.config')) / 'dot-ui'
GHOST = CFG / 'ghost.json'
QS = CFG / 'share.json'
QS_DIR = HOME / 'dot-ui/share'
GHOST_DEF = {'face': 'ball', 'input': 'voice', 'wtFloat': True, 'wtApps': ['org.gnome.TextEditor'], 'wtShortcut': '<Control><Alt>w'}
LO_OXT_DIR = HOME / 'dot-ui/libreoffice'
LO_ID = 'org.dotui.ghost.tools'


def _read(p, d):
    try:
        return {**d, **json.loads(p.read_text())}
    except (OSError, ValueError):
        return dict(d)


def _write(p, c):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(c, indent=2))


def _up(url):
    try:
        with urllib.request.urlopen(url, timeout=0.6) as r:
            return r.status == 200
    except Exception:  # noqa: BLE001
        return False


def device():
    """'laptop', 'desktop' or 'computer' (unsure), from the firmware's chassis type, then a battery."""
    try:
        t = int(open('/sys/class/dmi/id/chassis_type').read().strip())
        if t in (8, 9, 10, 11, 14, 30, 31, 32):
            return 'laptop'
        if t in (3, 4, 5, 6, 7, 13, 15, 16, 24, 35, 36):
            return 'desktop'
    except (OSError, ValueError):
        pass
    import glob
    return 'laptop' if glob.glob('/sys/class/power_supply/BAT*') else 'computer'


def ghost_state(**_):
    w = HOME / 'whisper.cpp'
    return {
        'device': device(),
        'settings': _read(GHOST, GHOST_DEF),
        'awake': _up('http://127.0.0.1:8090/health'),
        'model': (HOME / 'llama.cpp/build/bin/llama-server').exists(),
        'voice': (w / 'build/bin/whisper-server').exists() and any((w / 'models' / m).exists() for m in ('ggml-base.en.bin', 'ggml-small.en.bin')),
        'voice2': (HOME / 'dot-ui/ghost/.venv/bin/python').exists(),
        'chat': any((HOME / '.cache/huggingface/hub').glob('models--ggml-org--gpt-oss-20b-GGUF')),
        'libreoffice': _lo_installed(),
        'lo_running': subprocess.run(['pgrep', '-x', 'soffice.bin'], capture_output=True).returncode == 0,
    }


def _lo_installed():
    """Is the Lumi add-on in this user's LibreOffice? (its unpacked copy lives in the user profile)"""
    root = HOME / '.config/libreoffice/4/user/uno_packages/cache/uno_packages'
    return root.exists() and any(root.glob('*/ghost-tools.oxt'))


def ghost_lo(install, **_):
    """Add or remove the Lumi menu/toolbar in LibreOffice (user-only, no admin rights)."""
    if install:
        subprocess.run([str(LO_OXT_DIR / 'build.sh')], check=True, capture_output=True, timeout=60)
        cmd = ['unopkg', 'add', '--force', '--suppress-license', str(LO_OXT_DIR / 'ghost-tools.oxt')]
    else:
        cmd = ['unopkg', 'remove', LO_ID]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if r.returncode != 0 and (install or 'not deployed' not in (r.stderr + r.stdout)):
        raise RuntimeError((r.stderr or r.stdout).strip().splitlines()[-1] if (r.stderr or r.stdout).strip() else 'unopkg failed')
    return ghost_state()


def ghost_set(key, value, **_):
    allowed = {'face': ('ball', 'cat'), 'input': ('voice', 'typing'), 'wtFloat': (True, False),
               'wtShortcut': ('<Control><Alt>w', '<Super>w', '<Control><Alt>g', '')}
    if value not in allowed.get(key, ()):
        raise ValueError(f'bad setting {key}={value}')
    c = _read(GHOST, GHOST_DEF)
    c[key] = value
    _write(GHOST, c)
    return ghost_state()


def qs_state(**_):
    c = _read(QS, {'receive': False})
    running = subprocess.run(['pgrep', '-f', 'share/qs_daemon.py'], capture_output=True).returncode == 0
    return {'device': device(), 'receive': bool(c.get('receive')), 'running': running, 'name': socket.gethostname(),
            'downloads': str(Path(subprocess.run(['xdg-user-dir', 'DOWNLOAD'], capture_output=True, text=True).stdout.strip() or HOME / 'Downloads'))}


def qs_set(receive, **_):
    c = _read(QS, {'receive': False})
    c['receive'] = bool(receive)
    _write(QS, c)
    return qs_state()


def qs_send(**_):
    subprocess.Popen([sys.executable, str(QS_DIR / 'qs_send.py')], start_new_session=True)
    return True


def qs_downloads(**_):
    subprocess.Popen(['xdg-open', qs_state()['downloads']], start_new_session=True)
    return True


# ------------------------------------------------------------------ models: any model, one per job (ghost/models.py)
def _md():
    g = str(HOME / 'dot-ui/ghost')
    if g not in sys.path:
        sys.path.insert(0, g)
    import models
    return models


def models_state(fresh=False, **_):
    md = _md()
    ms = md.models(fresh=bool(fresh))
    c = md.load()
    warn = md.warnings(c)
    vram, ram = md._gpu()
    jobs = {}
    for job, (title, desc, kinds) in md.JOBS.items():
        cur = md.chosen(job)
        jobs[job] = {'title': title, 'desc': desc, 'kinds': list(kinds), 'chosen': c.get(job) or '', 'auto': not c.get(job),
                     'using': cur['id'] if cur else '', 'using_name': cur['name'] if cur else '', 'warning': warn.get(job, ''),
                     'effort': md.efforts(cur) if cur and cur['kind'] in ('text', 'vision') else ''}
    slim = [{k: m.get(k) for k in ('id', 'kind', 'name', 'quant', 'size_mb', 'fit', 'why', 'arch', 'moe', 'thinks', 'edits', 'complete', 'path', 'mmproj')}
            for m in ms]
    return {'models': slim, 'jobs': jobs, 'vram_mb': vram, 'ram_mb': ram, 'folders': [d for d in md.DIRS if os.path.isdir(d)] + list(c.get('folders') or []),
            'awake': _up('http://127.0.0.1:8090/health')}


def models_set(job, model='', **_):
    """Pick the model for a job ('' = let Lumi choose). Picture and voice jobs only take their own kind; design takes a
    text model only with a warning (it cannot see pages)."""
    md = _md()
    if job not in md.JOBS:
        raise ValueError(f'unknown job {job}')
    c = md.load()
    if model:
        m = next((x for x in md.models(fresh=True) if x['id'] == model), None)
        if not m:
            raise ValueError('That model is no longer on this computer.')
        kinds = md.JOBS[job][2]
        if m['kind'] not in kinds and not (job == 'design' and m['kind'] == 'text'):
            raise ValueError({'image': 'Only picture models (FLUX, Stable Diffusion) can make pictures.',
                              'voice': 'Only speech models can turn speech into text.'}.get(job, f'{m["name"]} cannot do this job.'))
        c[job] = model
    else:
        c.pop(job, None)
    md.save(c)
    return models_state()


def models_open(**_):
    d = HOME / 'models'
    d.mkdir(exist_ok=True)
    subprocess.Popen(['xdg-open', str(d)], start_new_session=True)
    return True


API = {
    'models.state': models_state, 'models.set': models_set, 'models.open': models_open,
    'ghost.state': ghost_state, 'ghost.set': ghost_set, 'ghost.lo': ghost_lo,
    'qs.state': qs_state, 'qs.set': qs_set, 'qs.send': qs_send, 'qs.downloads': qs_downloads,
}

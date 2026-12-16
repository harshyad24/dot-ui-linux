"""DOT-UI · Ghost (the local AI in the notch) and Quick Share: settings and status.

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
QS = CFG / 'quickshare.json'
QS_DIR = HOME / 'dot-ui/quickshare'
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


def ghost_state(**_):
    w = HOME / 'whisper.cpp'
    return {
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
    running = subprocess.run(['pgrep', '-f', 'quickshare/qs_daemon.py'], capture_output=True).returncode == 0
    return {'receive': bool(c.get('receive')), 'running': running, 'name': socket.gethostname(),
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


API = {
    'ghost.state': ghost_state, 'ghost.set': ghost_set, 'ghost.lo': ghost_lo,
    'qs.state': qs_state, 'qs.set': qs_set, 'qs.send': qs_send, 'qs.downloads': qs_downloads,
}

#!/usr/bin/env python3
"""Ghost's brain helper. The shell extension starts it on F5 and talks to it in JSON lines.

stdin : {"cmd": "ask", "id": n, "text": "..."} | {"cmd": "stop"} | {"cmd": "reset"} | {"cmd": "quit"}
stdout: {"ev": "loading"} {"ev": "ready", "secs": s} {"ev": "thinking", "id"} {"ev": "delta", "id", "text"}
        {"ev": "done", "id"} {"ev": "error", "msg"} {"ev": "unloaded", "vram_mb": n}

GPT-OSS 20B is loaded only while this process lives. Quitting (or the shell going away, which
closes stdin) stops llama-server, which hands all of its RAM and VRAM back.
"""
import queue, array, glob, io, json, math, os, re, signal, subprocess, sys, threading, time, urllib.request, uuid, wave
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

PORT = int(os.environ.get('GHOST_PORT', '8090'))
VOICE = os.environ.get('GHOST_VOICE', '1') == '1'
W_PORT = PORT + 1
W_URL = f'http://127.0.0.1:{W_PORT}'
WHISPER = os.path.expanduser('~/whisper.cpp')
W_BIN = os.path.join(WHISPER, 'build/bin/whisper-server')
W_MODELS = [os.path.join(WHISPER, 'models', m) for m in (os.environ.get('GHOST_STT', 'ggml-base.en.bin'), 'ggml-base.en.bin', 'ggml-small.en.bin')]
URL = f'http://127.0.0.1:{PORT}'
HERE = os.path.dirname(os.path.abspath(__file__))
VENV_PY = os.path.join(HERE, '.venv/bin/python')       # Silero VAD + Parakeet live here (ghost_voice.py)
VOICE_PY = os.path.join(HERE, 'ghost_voice.py')
LLAMA = os.path.expanduser('~/llama.cpp')
# Same tuning as the GPT-OSS launcher (CUDA 13.5 build, experts of 15 of 24 layers in RAM),
# plus: a q8 KV cache (half the memory), one chat slot, no web page,
# and low reasoning effort so quick jobs answer fast.
# Fast start (measured 2026-12-20: load 24.7 s -> 3.3 s, same 22 tok/s): no weight repacking of the RAM experts and no
# warm-up run; the prompt cache keeps the fixed part of every request (--swa-full lets GPT-OSS's sliding-window layers
# reuse it; -cram caps the cache kept in RAM at 1 GB instead of the default 8 GB).
ARGS = ['-hf', 'ggml-org/gpt-oss-20b-GGUF', '--offline', '--no-repack', '--no-warmup', '--swa-full', '-cram', '1024',
        '-ngl', '99', '--n-cpu-moe', os.environ.get('GHOST_NCMOE', '15'), '-c', os.environ.get('GHOST_CTX', '12288'), '-fa', 'on', '--jinja',
        '-ctk', 'q8_0', '-ctv', 'q8_0', '-np', '1', '--no-webui', '-t', os.environ.get('GHOST_THREADS', '5'),
        '--chat-template-kwargs', '{"reasoning_effort": "low"}',
        '--host', '127.0.0.1', '--port', str(PORT)]
# Models: whatever is on this computer (models.py scans the model folders and reads each file's header). The user picks
# one per job in dot-ui › Lumi › Models (~/.config/dot-ui/models.json); a job left empty gets the best fit. One model
# runs at a time (each one wants the whole graphics card). ARGS above stays as the fallback when nothing is found.
import models as MD

def _pick(job):
    try:
        return MD.chosen(job)
    except Exception as e:
        print(f'model scan failed: {e}', file=sys.stderr, flush=True)
        return None

def _args_for(m):
    return MD.llama_args(m, PORT) if m else ARGS

_m = _pick('chat')
CURRENT = _m['id'] if _m else 'gpt-oss'
ARGS = _args_for(_m)
OLD_KEYS = {'gpt-oss': 'chat', 'qwen3vl-8b': 'design'}          # names the panel used before models.py

def _model(k):
    if k in OLD_KEYS:
        return _pick(OLD_KEYS[k])
    return next((m for m in MD.models() if m['id'] == k), None)

def brains():
    """[id, label] of every text or vision model that can load here."""
    out = []
    for m in MD.models():
        if m['kind'] in ('text', 'vision') and m.get('fit') != 'too-big':
            out.append([m['id'], m['name'] + (' · sees pictures' if m['kind'] == 'vision' else '')])
    return out or [['gpt-oss', 'GPT-OSS 20B']]

def current_model():
    return _model(CURRENT)

def sees_pictures():
    m = current_model()
    return bool(m and m['kind'] == 'vision')

def job_model(job):
    return _pick(job)

def switch_brain(k):
    """Stop the running model and start another (an id from brains(), or a job: chat/write/design). None, or why not."""
    global ARGS, CURRENT
    m = _pick(k) if k in MD.JOBS else _model(k)
    if not m or m['kind'] not in ('text', 'vision'):
        return 'That model is not on this computer.'
    if m['id'] == CURRENT and healthy():
        return None
    old, old_args = CURRENT, ARGS
    stop_llama()
    ARGS, CURRENT = _args_for(m), m['id']
    if start_llama():
        return None
    ARGS, CURRENT = old_args, old                      # back to the one that worked
    start_llama()
    return f'{m["name"]} did not start (see ghost-llama.log); back on the previous model.'

def ensure_job(job):
    """The model for this job is the one running (switches if not). None, or why not."""
    m = _pick(job)
    if not m:
        return f'No model for {MD.JOBS[job][0].lower()} is on this computer (dot-ui › Lumi › Models).'
    if m['id'] == CURRENT and healthy():
        return None
    return switch_brain(m['id'])

# The brain: GPT-OSS 20B, text only, with the fixed desktop tools below. (The screen-reading agent was removed.)
BRAIN = 'chat'
def _hub(repo, pattern):
    hits = sorted(glob.glob(os.path.expanduser(f'~/.cache/huggingface/hub/models--{repo.replace("/", "--")}/snapshots/*/{pattern}')))
    return hits[-1] if hits else None
def _conf():
    try:
        with open(os.path.join(os.environ.get('XDG_CONFIG_HOME') or os.path.expanduser('~/.config'), 'dot-ui', 'ghost.json')) as f:
            return json.load(f)
    except Exception:
        return {}

SYSTEM = ('You are Lumi, a small helper that lives in the notch at the top of a Linux (GNOME) desktop. '
          'You can act on the desktop with your tools: use them whenever the user asks you to open, close or '
          'switch apps, open websites, search the web, change the volume or brightness, switch settings (Night Light, '
          'dark mode, Wi-Fi, Bluetooth, Do Not Disturb, airplane mode), set a timer, or read and change their to-do list. '
          'You CAN see the user\'s desktop widgets: their live contents come with each request, so answer questions about '
          'the weather, music, battery, system, screen time and the to-do list from them. After a tool runs, '
          'reply in one short sentence. Otherwise answer briefly and plainly: short paragraphs or simple bullet '
          'lists, no tables, no markdown headings.')

def fn(name, desc, props=None, req=None):
    return {'type': 'function', 'function': {'name': name, 'description': desc, 'parameters':
            {'type': 'object', 'properties': props or {}, 'required': req or []}}}
S = {'type': 'string'}
TOOLS = [
    fn('open_app', 'Open (or bring to front) an installed app by its name, e.g. Brave, Files, Text Editor, Settings, Terminal.', {'name': S}, ['name']),
    fn('close_app', 'Close a running app.', {'name': S}, ['name']),
    fn('list_open_apps', 'List the apps that are open right now.'),
    fn('open_url', 'Open a website or link in the default browser (Brave).', {'url': S}, ['url']),
    fn('web_search', 'Search the web in the browser.', {'query': S}, ['query']),
    fn('set_volume', 'Set the speaker volume in percent (0-100).', {'percent': {'type': 'integer'}}, ['percent']),
    fn('mute', 'Mute or unmute the speakers.', {'on': {'type': 'boolean'}}, ['on']),
    fn('set_timer', 'Start a countdown timer.', {'seconds': {'type': 'integer'}}, ['seconds']),
    fn('todo', "The user's to-do list (the same list as the To-do widget on the desktop). op: add (text = the item), "
               'list, done (text = the item to tick off), remove (text = the item), clear (removes ticked items).',
       {'op': {'type': 'string', 'enum': ['add', 'list', 'done', 'remove', 'clear']}, 'text': S}, ['op']),
    fn('switch', 'Turn a system setting on or off: night = Night Light, dark = dark mode, dnd = Do Not Disturb, '
                 'wifi, bluetooth, airplane = airplane mode.',
       {'what': {'type': 'string', 'enum': ['night', 'dark', 'dnd', 'wifi', 'bluetooth', 'airplane']}, 'on': {'type': 'boolean'}},
       ['what', 'on']),
    fn('brightness', 'Set the screen brightness in percent (1-100).', {'percent': {'type': 'integer'}}, ['percent']),
]
results = {}

# --- MCP: apps as tool servers (files, LibreOffice, calendar, clocks, draw.io; any standard MCP server can be added
#     in ~/.config/dot-ui/mcp.json). Each server's tools are offered only when the request is about its app, so the
#     small model sees a short tool list.
MCP_DIR = os.path.join(HERE, 'mcp')
MCP_DEFAULT = {
    'files':    {'command': ['python3', os.path.join(MCP_DIR, 'files_server.py')], 'label': 'Files',
                 'keywords': r'\b(files?|folders?|documents|downloads|desktop|pictures|photos|videos|music|rename|move|copy|recent)\b|\.\w{2,6}\b|\bdocument\b'},
    'office':   {'command': ['python3', os.path.join(MCP_DIR, 'office_server.py')], 'label': 'LibreOffice',
                 'keywords': r'libre|writer|\bcalc\b|spreadsheet|\bsheets?\b|\bcells?\b|impress|slides?\b|presentation|\.(docx?|xlsx?|odt|ods|odp|pptx?)\b|word doc|excel|powerpoint|\btable\b|\bletter\b'},
    'calendar': {'command': ['python3', os.path.join(MCP_DIR, 'calendar_server.py')], 'label': 'Calendar',
                 'keywords': r'calendar|meetings?|appointments?|agenda|schedule|\bevents?\b|\bbusy\b|\bfree (on|at|tomorrow|today)|plans? (for|on|this)|birthday|\bbook\b'},
    'clocks':   {'command': ['python3', os.path.join(MCP_DIR, 'clocks_server.py')], 'label': 'Clocks',
                 'keywords': r'alarms?|wake me|time in\b|time is it in|clocks?\b'},
    'drawio':   {'command': ['python3', os.path.join(MCP_DIR, 'drawio_server.py')], 'label': 'draw.io',
                 'keywords': r'draw\.?io|diagrams?|flow ?charts?|mind ?maps?|org(ani[sz]ation(al)?)? charts?|boxes and arrows|architecture'},
    'image':    {'command': [os.path.join(HERE, '.venv/bin/python'), os.path.join(MCP_DIR, 'image_server.py')], 'label': 'Images',
                 'keywords': r'images?|photos?|pictures?|pics?|screenshots?|selfies?|\.(png|jpe?g|webp|heic|bmp|gif)\b|crop|resize|rotate|flip|'
                             r'background|black and white|grayscale|greyscale|brighten|brightness|contrast|saturat|sharpen|blur|compress|'
                             r'warmer|cooler|vintage|instagram'},
}
mcp = {}            # name -> {'client', 'tools', 'label', 're'}
mcp_tool = {}       # tool name -> server name
mcp_recent = {}     # server name -> asks left during which its tools stay offered (follow-ups: "now add eggs")

def mcp_config():
    conf = {k: dict(v) for k, v in MCP_DEFAULT.items()}
    try:
        with open(os.path.join(os.environ.get('XDG_CONFIG_HOME') or os.path.expanduser('~/.config'), 'dot-ui', 'mcp.json')) as f:
            for k, v in (json.load(f).get('servers') or {}).items():
                if v is None or v.get('enabled') is False:
                    conf.pop(k, None)
                else:
                    conf[k] = {**conf.get(k, {}), **v}
    except FileNotFoundError:
        pass
    except Exception as e:
        print(f'mcp.json: {e}', file=sys.stderr, flush=True)
    return conf

def mcp_start():
    if MCP_DIR not in sys.path:
        sys.path.insert(0, MCP_DIR)
    import mcplite
    for name, c in mcp_config().items():
        try:
            cl = mcplite.Client(c['command'], env=c.get('env'), timeout=30)
            mcp[name] = {'client': cl, 'tools': cl.tools, 'label': c.get('label', name),
                         're': re.compile(c['keywords'], re.I) if c.get('keywords') else None}
            for t in cl.tools:
                mcp_tool.setdefault(t['name'], name)
            print(f'mcp {name}: {len(cl.tools)} tools', file=sys.stderr, flush=True)
        except Exception as e:
            print(f'mcp {name} failed: {type(e).__name__}: {e}', file=sys.stderr, flush=True)

def mcp_stop():
    for m in list(mcp.values()):
        m['client'].close()
    mcp.clear(); mcp_tool.clear()

def mcp_tools_for(text):
    """The MCP tools worth offering for this request (OpenAI tool format)."""
    use = []
    for name, m in mcp.items():
        if (m['re'] is None) or m['re'].search(text) or mcp_recent.get(name, 0) > 0:
            use.append(name)
    for k in list(mcp_recent):
        mcp_recent[k] -= 1
        if mcp_recent[k] <= 0:
            del mcp_recent[k]
    tools = []
    for name in use:
        for t in mcp[name]['tools']:
            if t['name'].startswith('design_'):        # Lumi's design step only (office_design.py), not for chat
                continue
            tools.append({'type': 'function', 'function': {'name': t['name'], 'description': t.get('description', ''),
                                                           'parameters': t.get('inputSchema') or {'type': 'object', 'properties': {}}}})
    return tools, use

def mcp_call(rid, call):
    srv = mcp_tool.get(call['name'])
    m = mcp.get(srv)
    if not m:
        return f'Unknown tool {call["name"]}.'
    try:
        args = json.loads(call['args'] or '{}')
    except ValueError:
        return 'The tool arguments were not valid JSON; try again.'
    emit(ev='mcp', id=rid, server=m['label'], name=call['name'])
    mcp_recent[srv] = 2
    try:
        out = m['client'].call(call['name'], args, timeout=120)
    except Exception as e:
        out = f'Error: {type(e).__name__}: {e}'
    print(f'mcp {call["name"]}({call["args"][:200]}) -> {out[:200]!r}', file=sys.stderr, flush=True)
    return out[:6000]

def die_with_me():
    # child processes get SIGTERM if this helper dies for any reason, so no model is left in memory
    try:
        import ctypes
        ctypes.CDLL('libc.so.6', use_errno=True).prctl(1, signal.SIGTERM)   # PR_SET_PDEATHSIG
    except Exception:
        pass

def gentle():
    # the model always gives way to the desktop: lower CPU priority, and it dies with this helper
    die_with_me()
    try:
        os.nice(10)
    except OSError:
        pass

def kill_port(port):
    # anything of ours still serving on Ghost's own port (e.g. left by a crash before this fix)
    try:
        out = subprocess.run(['pgrep', '-f', f'(llama|whisper)-server.*--port {port}'], capture_output=True, text=True).stdout.split()
        for pid in out:
            os.kill(int(pid), signal.SIGTERM)
    except Exception:
        pass

out_lock = threading.Lock()
def emit(**ev):
    with out_lock:
        sys.stdout.write(json.dumps(ev) + '\n'); sys.stdout.flush()

server = None
wserver = None
listening = threading.Event()
recorder = None
voice = None                                           # the ghost_voice.py helper, when it is used

def start_voice():
    # on the main thread: PDEATHSIG belongs to the launching thread
    global voice
    log = open(os.path.join(os.environ.get('XDG_RUNTIME_DIR', '/tmp'), 'ghost-voice.log'), 'w')
    voice = subprocess.Popen([VENV_PY, VOICE_PY], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=log,
                             text=True, bufsize=1, preexec_fn=die_with_me)

def voice_reader(box, ready):
    for line in voice.stdout:
        try:
            ev = json.loads(line)
        except ValueError:
            continue
        if not ready.is_set():
            if ev.get('ev') in ('ready', 'error'):
                box['why'] = None if ev['ev'] == 'ready' else ev.get('msg', 'the speech engine failed')
                ready.set()
            continue
        if ev.get('ev') in ('hearing', 'transcribing', 'heard', 'mic_level'):
            if listening.is_set() or ev['ev'] == 'mic_level':
                emit(**ev)
    if not ready.is_set():
        box['why'] = 'the speech engine stopped'; ready.set()

def voice_listen(on):
    try:
        if voice and voice.poll() is None:
            voice.stdin.write('on\n' if on else 'off\n'); voice.stdin.flush()
    except Exception:
        pass
history = []
cancel = threading.Event()
busy = threading.Lock()

def healthy():
    try:
        with urllib.request.urlopen(URL + '/health', timeout=1) as r:
            return b'ok' in r.read()
    except Exception:
        return False

def w_healthy():
    try:
        with urllib.request.urlopen(W_URL + '/', timeout=1) as r:
            return r.status == 200
    except Exception:
        return False

def start_whisper():
    """Launch speech-to-text on the CPU (the GPU is full with GPT-OSS). Returns why not, or None.
    Must run on the main thread: PR_SET_PDEATHSIG fires when the *launching thread* exits."""
    global wserver
    model = next((m for m in W_MODELS if os.path.exists(m)), None)
    if not os.path.exists(W_BIN) or not model:
        return 'whisper.cpp is not installed'
    log = open(os.path.join(os.environ.get('XDG_RUNTIME_DIR', '/tmp'), 'ghost-whisper.log'), 'w')
    wserver = subprocess.Popen([W_BIN, '-m', model, '-t', '6', '--host', '127.0.0.1', '--port', str(W_PORT)],
                               cwd=WHISPER, stdout=log, stderr=subprocess.STDOUT, start_new_session=True, preexec_fn=die_with_me)
    return None

def wait_whisper():
    for _ in range(200):
        if w_healthy():
            return None
        if wserver is None or wserver.poll() is not None:
            return 'the speech engine could not start'
        time.sleep(0.1)
    return 'the speech engine did not answer'

JUNK = re.compile(r'^\W*(you|thank you|thanks for watching)?\W*$', re.I)

def transcribe(pcm):
    buf = io.BytesIO()
    with wave.open(buf, 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000); w.writeframes(pcm)
    b = uuid.uuid4().hex
    body = (f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="a.wav"\r\nContent-Type: audio/wav\r\n\r\n').encode() + buf.getvalue() + \
        (f'\r\n--{b}\r\nContent-Disposition: form-data; name="response_format"\r\n\r\njson'
         f'\r\n--{b}\r\nContent-Disposition: form-data; name="temperature"\r\n\r\n0'
         f'\r\n--{b}--\r\n').encode()
    req = urllib.request.Request(W_URL + '/inference', body, {'Content-Type': f'multipart/form-data; boundary={b}'})
    with urllib.request.urlopen(req, timeout=60) as r:
        text = json.loads(r.read()).get('text', '')
    text = re.sub(r'\[[^\]]*\]|\([^)]*\)', '', text).strip()
    return '' if JUNK.match(text) else text

def mic_volume():
    try:
        out = subprocess.run(['wpctl', 'get-volume', '@DEFAULT_AUDIO_SOURCE@'], capture_output=True, text=True).stdout
        return float(out.split()[1])
    except Exception:
        return None

def listen_loop():
    """Mic → simple voice-activity detection → whisper. Only runs while Lumi is awake."""
    global recorder
    recorder = subprocess.Popen(['pw-record', '--rate', '16000', '--channels', '1', '--format', 's16', '-'],
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    FR = 480 * 2                       # 30 ms frames
    noise, pre, speech, quiet, loud = 200.0, [], [], 0, 0
    check, warned, skip, bad = [], False, 34, 0   # skip ~1 s: streams start with junk
    while True:
        chunk = recorder.stdout.read(FR)
        if not chunk or len(chunk) < FR:
            return
        a = array.array('h', chunk)
        mean = sum(a) / len(a)
        rms = math.sqrt(max(0.0, sum(x * x for x in a) / len(a) - mean * mean))   # without the DC offset
        if skip:
            skip -= 1
            continue
        check.append((sum(1 for x in a if abs(x) >= 32700) / len(a), abs(mean), rms))
        if len(check) >= 50:                  # every 1.5 s: is the mic too hot? turn it down ourselves
            clip = sum(c[0] for c in check) / len(check)
            dc = sum(c[1] for c in check) / len(check)
            med = sorted(c[2] for c in check)[len(check) // 5]   # the quiet moments, not the words
            check = []
            bad = bad + 1 if (clip > 0.02 or dc > 4000 or med > 1200) else 0
            if bad >= 2 and not warned:          # too hot for 3 s in a row, not a one-off
                bad = 0
                vol = mic_volume()
                if vol is not None and vol > 0.16:
                    nv = max(0.15, round(vol * (0.6 if clip > 0.02 else 0.8), 2))
                    subprocess.run(['wpctl', 'set-volume', '@DEFAULT_AUDIO_SOURCE@', str(nv)])
                    print(f'mic too hot (clip {clip:.0%}, dc {dc:.0f}, noise {med:.0f}) -> volume {vol} -> {nv}', file=sys.stderr, flush=True)
                    emit(ev='mic_level', vol=nv)
                    noise, pre, speech, quiet, loud = 200.0, [], [], 0, 0
                    continue
                warned = True
                emit(ev='mic_bad', clipped=round(clip * 100), offset=round(dc))
        if not listening.is_set():
            speech, quiet, loud, pre = [], 0, 0, []
            continue
        thr = max(noise * 3.0, 350)
        if not speech:
            pre = (pre + [chunk])[-10:]           # 300 ms kept from before the first word
            if rms > thr:
                loud += 1
                if loud >= 3:
                    speech = list(pre); emit(ev='hearing')
            else:
                loud = 0
                noise = 0.95 * noise + 0.05 * rms
            continue
        speech.append(chunk)
        quiet = quiet + 1 if rms < thr * 0.7 else 0
        if quiet >= 30 or len(speech) >= 667:  # 0.9 s of quiet, or 20 s at most
            pcm = b''.join(speech); speech, quiet, loud, pre = [], 0, 0, []
            if len(pcm) < 16000 * 2 * 0.5:
                emit(ev='heard', text=''); continue
            emit(ev='transcribing')
            try:
                emit(ev='heard', text=transcribe(pcm))
            except Exception as e:
                emit(ev='heard', text='', err=type(e).__name__)

_spawn_q = queue.Queue()

def _spawner():
    # PR_SET_PDEATHSIG fires when the *thread* that started a child exits, so llama-server is always started from
    # this one thread, which lives as long as the helper (a restart from a short-lived ask thread would die with it)
    while True:
        fn, box, done = _spawn_q.get()
        try:
            box['v'] = fn()
        except Exception as e:
            box['v'] = False; print(f'spawn failed: {e}', file=sys.stderr, flush=True)
        done.set()

threading.Thread(target=_spawner, daemon=True).start()

def start_llama():
    if threading.current_thread() is threading.main_thread():
        return _start_llama()
    box, done = {}, threading.Event()
    _spawn_q.put((_start_llama, box, done)); done.wait()
    return box.get('v', False)

def _start_llama():
    global server
    if healthy():
        return True
    log = open(os.path.join(os.environ.get('XDG_RUNTIME_DIR', '/tmp'), 'ghost-llama.log'), 'w')
    env = dict(os.environ, HF_HOME=os.path.expanduser('~/.cache/huggingface'))
    server = subprocess.Popen([os.path.join(LLAMA, 'build/bin/llama-server')] + ARGS, cwd=LLAMA, env=env,
                              stdout=log, stderr=subprocess.STDOUT, start_new_session=True, preexec_fn=gentle)
    while not healthy():
        if server.poll() is not None:
            return False
        time.sleep(0.4)
    return True

def stop_llama():
    global server
    if server and server.poll() is None:
        try:
            os.killpg(server.pid, signal.SIGTERM); server.wait(8)
        except Exception:
            try: os.killpg(server.pid, signal.SIGKILL)
            except Exception: pass
    server = None
    kill_port(PORT)
    time.sleep(0.5)

def ai_edit(rid, call):
    """FLUX Kontext needs the whole GPU: pause GPT-OSS, run the edit, start GPT-OSS again (its chat history stays here)."""
    srv = mcp_tool.get(call['name']); m = mcp.get(srv)
    try:                                     # a wrong or missing picture is found before the model is paused
        args = json.loads(call['args'] or '{}')
        check = m['client'].call('image_info', {'path': args.get('path', '')}, timeout=30)
    except Exception as e:
        check = f'Error: {e}'
    if check.startswith('Error'):
        return check
    emit(ev='ai_edit', id=rid, stage='start')
    stop_llama()
    try:
        emit(ev='mcp', id=rid, server=m['label'], name=call['name'])
        try:
            args = json.loads(call['args'] or '{}')
        except ValueError:
            args = None
        out = m['client'].call(call['name'], args, timeout=1800) if args is not None else 'The tool arguments were not valid JSON.'
    except Exception as e:
        out = f'Error: {type(e).__name__}: {e}'
    print(f'mcp {call["name"]}({call["args"][:200]}) -> {out[:200]!r}', file=sys.stderr, flush=True)
    emit(ev='ai_edit', id=rid, stage='reload')
    if not start_llama():
        emit(ev='error', id=rid, msg='The model could not restart after the AI edit.')
    emit(ev='ai_edit', id=rid, stage='done', text=out[:300])
    return out[:6000]

def load():
    global server
    emit(ev='loading')
    t0 = time.time()
    voice_box = {}
    vt = None
    global ARGS, CURRENT, W_MODELS
    m = _pick('chat')                                  # F5 always wakes the chat model the user chose
    if m and m['id'] != CURRENT:
        ARGS, CURRENT = _args_for(m), m['id']
    v = _pick('voice') or {}
    if v.get('id', '').startswith('parakeet-'):
        os.environ['GHOST_ASR'] = f'nemo-parakeet-tdt-0.6b-{v["id"].split("-")[1]}'
    elif v.get('id', '').startswith('whisper:'):
        W_MODELS = [v['path']] + W_MODELS
    use_new = VOICE and os.path.exists(VENV_PY) and os.environ.get('GHOST_STT') != 'whisper' and not v.get('id', '').startswith('whisper:')
    ready = threading.Event()
    if use_new:
        start_voice()
        threading.Thread(target=voice_reader, args=(voice_box, ready), daemon=True).start()
    elif VOICE:
        why = start_whisper()
        vt = threading.Thread(target=lambda: voice_box.update(why=why or wait_whisper()), daemon=True); vt.start()
    if not start_llama():
        emit(ev='error', msg='The model could not start (see ghost-llama.log).'); return False
    # the voice engine reports when it is ready; typing (and the model) do not wait for it
    def voice_ready():
        if use_new:
            ready.wait(180)
            why = voice_box.get('why', 'the speech engine did not answer')
            emit(ev='voice', ok=why is None, why=why)
        elif vt:
            vt.join()
            why = voice_box.get('why')
            emit(ev='voice', ok=why is None, why=why)
            if why is None:
                threading.Thread(target=listen_loop, daemon=True).start()
        else:
            emit(ev='voice', ok=False, why='voice is off')
    threading.Thread(target=voice_ready, daemon=True).start()
    # Ghost does not read the screen: make sure the old "screen reader listening" flag is off
    try:
        import ghost_a11y
        ghost_a11y.set_screen_reader_flag(False)
    except Exception:
        pass
    threading.Thread(target=mcp_start, daemon=True).start()
    emit(ev='ready', secs=round(time.time() - t0, 1), brain=BRAIN)
    threading.Thread(target=prime, daemon=True).start()
    return True

def prime():
    """Pre-process the fixed start of every chat (system message + tools) while the user is still typing, so the first
    answer only has to read the question. A one-token request; the prompt cache keeps the result."""
    if CURRENT != (_pick('chat') or {}).get('id', CURRENT):
        return
    try:
        t = time.time()
        body = json.dumps({'messages': [{'role': 'system', 'content': SYSTEM}, {'role': 'user', 'content': 'hi'}],
                           'tools': TOOLS, 'max_tokens': 1, 'temperature': 0}).encode()
        urllib.request.urlopen(urllib.request.Request(URL + '/v1/chat/completions', body, {'Content-Type': 'application/json'}),
                               timeout=60).read()
        print(f'primed the prompt cache in {time.time() - t:.1f} s', file=sys.stderr, flush=True)
    except Exception as e:
        print(f'prime failed: {e}', file=sys.stderr, flush=True)

def unload():
    global server, wserver, voice
    listening.clear()
    try:
        mcp_stop()
    except Exception:
        pass
    try:
        import ghost_a11y
        ghost_a11y.set_screen_reader_flag(False)
    except Exception:
        pass
    if voice and voice.poll() is None:
        try:
            voice.stdin.write('quit\n'); voice.stdin.flush(); voice.wait(3)
        except Exception:
            voice.kill()
    voice = None
    for p in (recorder,):
        if p and p.poll() is None:
            p.terminate()
    if wserver and wserver.poll() is None:
        try:
            os.killpg(wserver.pid, signal.SIGTERM); wserver.wait(5)
        except Exception:
            pass
    wserver = None
    kill_port(W_PORT)
    stop_llama()
    vram = None
    try:
        vram = int(subprocess.run(['nvidia-smi', '--query-gpu=memory.used', '--format=csv,noheader,nounits'],
                                  capture_output=True, text=True, timeout=5).stdout.split()[0])
    except Exception:
        pass
    emit(ev='unloaded', vram_mb=vram)

def window():
    # keep the last turns, but never start on a tool result cut off from its call
    h = history[-14:]
    while h and h[0]['role'] != 'user':
        h = h[1:]
    # long tool results (a whole file, a calendar week) only in full for the request being answered now
    last_user = max((i for i, m in enumerate(h) if m['role'] == 'user'), default=0)
    return [dict(m, content=m['content'][:500] + ' …(cut)') if m['role'] == 'tool' and i < last_user and len(m['content']) > 500 else m
            for i, m in enumerate(h)]

def run_tool(rid, call):
    ev = threading.Event()
    results[call['id']] = [ev, None]
    emit(ev='tool', id=rid, call=call['id'], name=call['name'], args=call['args'])
    ev.wait(30)
    return results.pop(call['id'])[1] or 'No result (timed out).'

def ask(rid, text, context=''):
    with busy:
        cancel.clear()
        mark = len(history)
        history.append({'role': 'user', 'content': text})
        said_thinking = False
        recent_users = ' '.join(m['content'] for m in history[-6:] if m['role'] == 'user')
        extra, servers = mcp_tools_for(text)
        if not extra and servers == [] and re.search(r'\b(it|that|this|there)\b', text, re.I):
            extra, servers = mcp_tools_for(recent_users)      # "add eggs to it" right after a file request
        for _step in range(8):
            # The system message never changes, so llama.cpp's prompt cache keeps it (and the tools) between requests;
            # what changes (the time, the widgets, which app tools are on) rides with the newest user message.
            note = f'Now: {time.strftime("%A %d %B %Y, %H:%M")}.'
            if servers:
                note += (' App tools for ' + ', '.join(mcp[s]['label'] for s in servers) + ' are available. Use them to do the '
                         'task for real; read a file or document before you change it, never guess its contents or line numbers; '
                         'when a tool returns an error, fix the call or tell the user. Paths may be short ("shopping.txt", '
                         '"Desktop/notes.md"). Nothing may be deleted.')
            if context:
                note += f'\nThe desktop widgets right now:\n{context}'
            msgs = window()
            last = max((i for i, m in enumerate(msgs) if m['role'] == 'user'), default=None)
            if last is not None:
                msgs[last] = dict(msgs[last], content=f'[{note}]\n\n{msgs[last]["content"]}')
            body = json.dumps({'messages': [{'role': 'system', 'content': SYSTEM}] + msgs, 'tools': TOOLS + extra,
                               'stream': True, 'temperature': 0.6, 'max_tokens': 900}).encode()
            req = urllib.request.Request(URL + '/v1/chat/completions', body, {'Content-Type': 'application/json'})
            answer, calls = '', {}
            try:
                with urllib.request.urlopen(req, timeout=300) as r:
                    for raw in r:
                        if cancel.is_set():
                            break
                        line = raw.decode('utf-8', 'replace').strip()
                        if not line.startswith('data:'):
                            continue
                        data = line[5:].strip()
                        if data == '[DONE]':
                            break
                        d = (json.loads(data).get('choices') or [{}])[0].get('delta', {})
                        if d.get('reasoning_content') and not said_thinking:
                            emit(ev='thinking', id=rid); said_thinking = True
                        if d.get('content'):
                            answer += d['content']; emit(ev='delta', id=rid, text=d['content'])
                        for tc in d.get('tool_calls') or []:
                            c = calls.setdefault(tc.get('index', 0), {'id': '', 'name': '', 'args': ''})
                            f = tc.get('function') or {}
                            c['id'] += tc.get('id') or ''; c['name'] += f.get('name') or ''; c['args'] += f.get('arguments') or ''
            except Exception as e:
                detail = ''
                try:
                    detail = f' {e.code} {e.read()[:300]!r}' if hasattr(e, 'code') else f' {e}'
                except Exception:
                    pass
                print(f'ask failed: {type(e).__name__}{detail}', file=sys.stderr, flush=True)
                emit(ev='error', id=rid, msg=f'The model stopped answering ({type(e).__name__}).')
                del history[mark:]; return
            if not calls or cancel.is_set():
                history.append({'role': 'assistant', 'content': answer})
                break
            calls = [dict(c, id=c['id'] or f'call{rid}_{i}') for i, c in sorted(calls.items())]
            history.append({'role': 'assistant', 'content': answer, 'tool_calls': [
                {'id': c['id'], 'type': 'function', 'function': {'name': c['name'], 'arguments': c['args'] or '{}'}} for c in calls]})
            for c in calls:
                if c['name'] == 'image_ai_edit' and c['name'] in mcp_tool:
                    out = ai_edit(rid, c)
                    if not healthy():                       # no model to describe the result: say it plainly
                        history.append({'role': 'tool', 'tool_call_id': c['id'], 'content': out})
                        emit(ev='delta', id=rid, text=out); emit(ev='done', id=rid, stopped=False); return
                else:
                    out = mcp_call(rid, c) if c['name'] in mcp_tool else run_tool(rid, c)
                history.append({'role': 'tool', 'tool_call_id': c['id'], 'content': out})
        emit(ev='done', id=rid, stopped=cancel.is_set())

# --- skills: plain text jobs for the same loaded model (no screenshots) -------------------------------------
GEN = {
    'grammar': 'Correct the spelling, grammar and punctuation of the text. Keep its meaning, tone, wording, language '
               'and line breaks otherwise. Reply with the corrected text only.',
    'clearer': 'Rewrite the text so it is clearer and better structured. Keep the meaning and every fact. Reply with the new text only.',
    'shorter': 'Make the text shorter and more concise. Keep every important point and the tone. Reply with the new text only.',
    'expand':  'Expand the text: develop the idea with more detail and examples, in the same voice. Keep the original meaning. '
               'Reply with the new text only.',
    'tone':    'Rewrite the text in a {style} tone. Keep the meaning, facts and language. Reply with the new text only.',
    'summary': 'Summarise the text in 3 to 5 short bullet points ("- "), plain words, no preamble.',
    'explain': 'Explain the text simply in 2 to 4 sentences.',
    'answer':  'Answer the question in one or two short sentences, using only the information below (what the '
               'user\'s desktop widgets show right now). Today is {today}. If the answer is not there, say so briefly.',
    'docask':  'Answer the question about the document directly, in one or two short sentences, using only the document. '
               'Give the answer only: do not explain your reasoning or think aloud. '
               'Lines are numbered for reference; the numbers are not part of the text.',
    'docedit': 'Apply the user\'s edit instruction to the document. Change only what the instruction asks; keep every other '
               'line exactly as it is. Reply with the complete edited document only, no notes and no code fences.',
    'improve': 'Improve the text: fix every spelling, grammar and punctuation mistake, and make awkward or unclear sentences '
               'read better. Keep the meaning, every fact, the language and the writer\'s own voice; do not add new content. '
               'Keep the line breaks. Reply with the improved text only.',
    'bullets': 'Turn the text into a bullet list. Split it into its separate items, tasks or points (a sentence that names '
               'several things becomes several bullets), one per line starting with "- ", short and parallel. Keep every '
               'point and the language. Reply with the list only.',
    'keypoints': 'List the key points of the text as 3 to 6 short bullets ("- "), in the text\'s language. Reply with the list only.',
    'table':   'Turn the text into a table. Choose sensible columns. Reply with the table only: the first row is the header, '
               'one row per line, cells separated by " | ", no Markdown separator line, no extra text.',
    'instruct': 'Apply the user\'s instruction to the text. Change only what the instruction asks for and keep the language '
                'unless told otherwise. Reply with the new text only: no notes, no quotes, no code fences.',
    'formula': 'Write one LibreOffice Calc formula for what the user asks. Use English function names and commas between '
               'arguments, and cell references like A1:A10. Reply with the formula only, starting with "=".',
    'notes':   'Write short speaker notes for this slide: what to say, in 3 to 6 plain sentences, first person, in the slide\'s '
               'language. Reply with the notes only.',
    'write':   'Write what the user asks for, ready to paste: no title unless asked, no preamble, no notes, no markdown '
               'headings. Use plain text with blank lines between paragraphs.',
}

def gen(rid, job, text, style='', ask_='', stream=False):
    """One text job for a skill -> emits {ev:'gen', id, text} or {ev:'gen', id, error}."""
    with busy:
        cancel.clear()
        sysmsg = GEN.get(job, GEN['clearer']).replace('{today}', time.strftime('%A %d %B %Y, %H:%M')).format(style=style or 'neutral', today=time.strftime('%A %d %B %Y, %H:%M'))
        if job == 'answer':
            user = f'Widgets:\n{text[:6000]}\n\nQuestion: {ask_}'
        elif job == 'docask':
            numbered = '\n'.join(f'{i}: {l}' for i, l in enumerate(text[:12000].split('\n'), 1))
            user = f'Document:\n"""\n{numbered}\n"""\n\nQuestion: {ask_}'
        elif job == 'docedit':
            user = f'<document>\n{text[:12000]}\n</document>\n\nInstruction: {ask_}'
        elif job == 'instruct':
            user = f'Text:\n"""\n{text[:12000]}\n"""\n\nInstruction: {ask_}'
        elif job == 'formula':
            user = f'What the formula should do: {ask_}' + (f'\n\nThe sheet around the cursor:\n{text[:3000]}' if text else '')
        else:
            user = ask_ if job == 'write' else f'Text:\n"""\n{text[:12000]}\n"""'
        if job == 'write' and text:
            user += f'\n\nContext (the text around the cursor):\n"""\n{text[:4000]}\n"""'
        body = json.dumps({'messages': [{'role': 'system', 'content': sysmsg}, {'role': 'user', 'content': user}],
                           'temperature': 0.7 if job == 'write' else 0.1 if job in ('docedit', 'answer', 'docask', 'grammar', 'formula') else 0.3, 'top_p': 0.9, 'repeat_penalty': 1.1 if job == 'write' else 1.0, 'stop': ['</think>', '<think>'],
                           'max_tokens': min(4000, len(text) // 2 + 600) if job in ('expand', 'clearer', 'tone', 'grammar', 'docedit', 'improve', 'instruct', 'bullets', 'table')
                                         else 300 if job == 'answer' else 120 if job == 'docask' else 900,
                           'chat_template_kwargs': {'reasoning_effort': 'low'}}).encode()
        if stream:       # Writing Tools: show the words as they come
            b = json.loads(body)
            b['stream'] = True
            body = json.dumps(b).encode()
        try:
            req = urllib.request.Request(URL + '/v1/chat/completions', body, {'Content-Type': 'application/json'})
            t0 = time.time()
            with urllib.request.urlopen(req, timeout=240) as r:
                if stream:
                    out, last = '', 0.0
                    for raw in r:
                        line = raw.decode('utf-8', 'replace').strip()
                        if not line.startswith('data:'):
                            continue
                        data = line[5:].strip()
                        if data == '[DONE]':
                            break
                        try:
                            delta = json.loads(data)['choices'][0].get('delta') or {}
                        except (ValueError, KeyError, IndexError):
                            continue
                        out += delta.get('content') or ''
                        if cancel.is_set():
                            break
                        if time.time() - last > 0.08:
                            last = time.time()
                            shown = re.sub(r'<think>.*?(?:</think>|$)', '', out, flags=re.S).lstrip()
                            if shown:
                                emit(ev='gen_part', id=rid, text=shown)
                else:
                    out = (json.loads(r.read())['choices'][0]['message'].get('content') or '')
            out = re.sub(r'<think>.*?</think>', '', out, flags=re.S).strip()
            out = out.split('</think>')[0].strip()      # with thinking off it sometimes closes a think and starts over
            out = re.sub(r'^(?:here(?:\'s| is) [^\n]*:\s*\n)', '', out, flags=re.I).strip()
            out = re.sub(r'^```\w*\n|\n```$', '', out).strip()
            if job == 'docedit':          # never paste the wrapper back into the document
                out = re.sub(r'</?document>', '', out)
                out = re.sub(r'^(?:"""|```)\w*\n|\n(?:"""|```)\s*$', '', out.strip('\n'))
            if job == 'formula':          # just the formula, even if the model explains it
                m = re.search(r'=[^\n`]+', out)
                out = m.group(0).strip() if m else ''
            if job not in ('docedit',):
                out = out.strip('"').strip()
                out = '\n'.join(l.rstrip() for l in out.split('\n'))      # no Markdown line-break spaces
            print(f'gen {job}: {len(text)} -> {len(out)} chars in {time.time() - t0:.1f}s', file=sys.stderr, flush=True)
            emit(ev='gen', id=rid, text=out) if out else emit(ev='gen', id=rid, error='The model gave nothing back.')
        except Exception as e:
            emit(ev='gen', id=rid, error=f'The model stopped answering ({type(e).__name__}).')

def main():
    if not load():
        unload(); return
    for line in sys.stdin:
        try:
            c = json.loads(line)
        except ValueError:
            continue
        if c.get('cmd') == 'ask':
            if busy.locked():
                cancel.set()                # a new request replaces the one still running
            threading.Thread(target=ask, args=(c.get('id'), c.get('text', ''), c.get('context', '')), daemon=True).start()
        elif c.get('cmd') == 'gen':
            threading.Thread(target=gen, args=(c.get('id'), c.get('job', ''), c.get('text', ''), c.get('style', ''),
                                               c.get('ask', ''), bool(c.get('stream'))), daemon=True).start()
        elif c.get('cmd') == 'office':          # the LibreOffice chat panel (office_ai.py)
            import office_ai
            office_ai.init(sys.modules[__name__])
            if c.get('op') == 'stop':
                office_ai.stop()
            else:
                threading.Thread(target=office_ai.handle, args=(c,), daemon=True).start()
        elif c.get('cmd') == 'tool_result':
            r = results.get(c.get('call'))
            if r:
                r[1] = str(c.get('result', ''))[:2000]; r[0].set()
        elif c.get('cmd') == 'listen':
            (listening.set if c.get('on') else listening.clear)()
            voice_listen(bool(c.get('on')))
        elif c.get('cmd') == 'stop':
            cancel.set()
        elif c.get('cmd') == 'reset':
            history.clear()
        elif c.get('cmd') == 'quit':
            break
    cancel.set()
    unload()

if __name__ == '__main__':
    try:
        sys.stderr = open(os.environ.get('GHOST_LOG') or os.path.join(os.environ.get('XDG_RUNTIME_DIR', '/tmp'), 'ghost-daemon.log'), 'a', buffering=1)   # kept across wakes
        print(f'=== wake {time.strftime("%Y-%m-%d %H:%M:%S")} brain={BRAIN}', file=sys.stderr, flush=True)
    except OSError:
        pass
    signal.signal(signal.SIGTERM, lambda *a: (unload(), os._exit(0)))
    main()

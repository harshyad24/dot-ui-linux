#!/usr/bin/env python3
"""Ghost's ears. Started by ghost_daemon.py (with Ghost's own .venv python), talks JSON lines.

stdin : on | off | quit                      (listen or not; the mic is open ONLY while listening)
stdout: {"ev":"ready","secs"} {"ev":"hearing"} {"ev":"transcribing"} {"ev":"heard","text"}
        {"ev":"mic_level","vol"} {"ev":"error","msg"}

Mic (pw-record, 16 kHz mono) -> Silero VAD, a small neural net that tells speech from noise,
32 ms at a time -> the utterance -> NVIDIA Parakeet TDT 0.6B v3 (int8, CPU) -> text.
Both models are open (MIT / CC-BY-4.0) and come from Hugging Face through onnx-asr.
"""
import json, os, queue, subprocess, sys, threading, time, wave
import numpy as np

os.environ.setdefault('HF_HOME', os.path.expanduser('~/.cache/huggingface'))
import onnx_asr, onnxruntime as ort
from huggingface_hub import hf_hub_download

SR, CH = 16000, 512                 # Silero v5 works on 512-sample (32 ms) chunks at 16 kHz
START_P, END_P = 0.5, 0.35          # speech starts above START_P, ends below END_P
START_N = 3                         # ~100 ms of speech to start
END_N = 22                          # ~700 ms of quiet to finish
PRE_N = 10                          # keep ~320 ms from before the first word
MAX_N = int(20 * SR / CH)           # 20 s at most
# English-only Parakeet v2 by default: v3 guesses among 25 languages and can mis-guess accented English
ASR = os.environ.get('GHOST_ASR', 'nemo-parakeet-tdt-0.6b-v2')
# the last few utterances stay on this laptop (only) so recognition can be checked against the real voice
CLIPS = os.path.expanduser('~/.cache/dot-ui/ghost-clips')
KEEP = int(os.environ.get('GHOST_KEEP_CLIPS', '20'))
TARGET = 0.1                        # software gain aims speech at about -20 dBFS before the VAD
MAX_GAIN = 16.0

out_lock = threading.Lock()
def emit(**ev):
    with out_lock:
        sys.stdout.write(json.dumps(ev) + '\n'); sys.stdout.flush()

class Vad:
    def __init__(self):
        path = hf_hub_download('istupakov/silero-vad-onnx', 'silero_vad.onnx')
        o = ort.SessionOptions(); o.intra_op_num_threads = 1; o.inter_op_num_threads = 1
        self.s = ort.InferenceSession(path, o, providers=['CPUExecutionProvider'])
        self.sr = np.array(SR, dtype=np.int64)
        self.reset()

    def reset(self):
        self.state = np.zeros((2, 1, 128), np.float32)
        self.ctx = np.zeros(64, np.float32)

    def __call__(self, x):
        inp = np.concatenate([self.ctx, x])[None, :]
        p, self.state = self.s.run(None, {'input': inp, 'state': self.state, 'sr': self.sr})
        self.ctx = x[-64:]
        return float(p[0, 0])

def mic_volume():
    try:
        return float(subprocess.run(['wpctl', 'get-volume', '@DEFAULT_AUDIO_SOURCE@'],
                                    capture_output=True, text=True).stdout.split()[1])
    except Exception:
        return None

def main():
    t0 = time.time()
    try:
        try:
            asr = onnx_asr.load_model(ASR, quantization='int8')
        except Exception:
            asr = onnx_asr.load_model('nemo-parakeet-tdt-0.6b-v3', quantization='int8')
        vad = Vad()
        asr.recognize(np.zeros(SR // 2, np.float32), sample_rate=SR)      # warm up
    except Exception as e:
        emit(ev='error', msg=f'speech models could not load ({type(e).__name__}: {e})'); return

    on = threading.Event()
    def commands():
        for line in sys.stdin:
            c = line.strip()
            if c == 'on': on.set()
            elif c == 'off': on.clear()
            elif c == 'quit': break
        os._exit(0)                                     # stdin closed: Ghost is gone, so are we
    threading.Thread(target=commands, daemon=True).start()

    jobs = queue.Queue()
    n_clip = [0]
    def keep(raw, text, level):
        if KEEP <= 0:
            return
        try:
            os.makedirs(CLIPS, mode=0o700, exist_ok=True)
            n_clip[0] = (n_clip[0] % KEEP) + 1
            path = os.path.join(CLIPS, f'clip-{n_clip[0]:02d}.wav')
            with wave.open(path, 'wb') as w:
                w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
                w.writeframes((np.clip(raw, -1, 1) * 32767).astype(np.int16).tobytes())
            with open(os.path.join(CLIPS, 'heard.log'), 'a') as f:
                f.write(json.dumps({'t': time.strftime('%Y-%m-%d %H:%M:%S'), 'clip': os.path.basename(path),
                                    'text': text, 'level': round(level, 4), 'model': ASR}) + '\n')
        except OSError:
            pass
    def worker():                                       # transcribe while the mic keeps listening
        while True:
            raw = jobs.get()
            emit(ev='transcribing')
            peak = float(np.max(np.abs(raw))) or 1e-6
            pcm = raw * min(20.0, 0.8 / peak)           # same loudness every time for the recogniser
            try:
                text = asr.recognize(pcm, sample_rate=SR).strip()
            except Exception as e:
                emit(ev='heard', text='', err=type(e).__name__); continue
            emit(ev='heard', text=text)
            keep(raw, text, float(np.sqrt(np.mean(raw ** 2))))
    threading.Thread(target=worker, daemon=True).start()

    src = os.environ.get('GHOST_VOICE_CMD')            # tests: a command printing raw 16 kHz s16 instead of the mic
    cmd = src.split() if src else ['pw-record', '--rate', str(SR), '--channels', '1', '--format', 's16', '-']
    rec = None                                          # the mic is opened on 'on' and closed on 'off': typing never uses it
    emit(ev='ready', secs=round(time.time() - t0, 1))

    pre, speech, loud, quiet = [], [], 0, 0
    dc = 0.0
    level = 0.01                                        # slow estimate of how loud speech/sound peaks are
    quiet_utts = 0
    skip = 32                                           # the first ~1 s of a stream can be junk
    clips, warned = [], False
    while True:
        if not on.is_set():
            if rec is not None:
                rec.kill(); rec.wait(); rec = None
            if pre or speech:
                pre, speech, loud, quiet = [], [], 0, 0; vad.reset()
            on.wait(0.3)
            continue
        if rec is None:
            rec = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
            skip, clips = 8, []                         # the first ~1/4 s of a new stream can be junk
        raw = rec.stdout.read(CH * 2)
        if not raw or len(raw) < CH * 2:
            if not on.is_set():
                continue                                # closed on purpose
            emit(ev='error', msg='the microphone stream ended'); return
        x = np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0
        if skip:
            skip -= 1; continue
        # too hot? (a mic at 100% on some laptops is clipped noise): turn it down, ourselves
        clips.append(float(np.mean(np.abs(x) > 0.998)))
        if len(clips) >= 94:                            # every ~3 s
            c = sum(clips) / len(clips); clips = []
            if c > 0.05 and not warned:
                v = mic_volume()
                if v and v > 0.2:
                    nv = round(max(0.2, v * 0.7), 2)
                    subprocess.run(['wpctl', 'set-volume', '@DEFAULT_AUDIO_SOURCE@', str(nv)])
                    emit(ev='mic_level', vol=nv)
                else:
                    warned = True
        dc = 0.995 * dc + 0.005 * float(x.mean())       # strip a slow DC drift before the VAD
        x = x - dc
        r = float(np.sqrt(np.mean(x * x)))
        level = max(r, level * 0.995)                   # follows peaks up at once, decays over ~6 s
        x = x * min(MAX_GAIN, max(1.0, TARGET / max(level, 1e-5)))   # quiet mic: lift it for the VAD
        if not on.is_set():
            if pre or speech:
                pre, speech, loud, quiet = [], [], 0, 0; vad.reset()
            continue
        p = vad(x)
        if not speech:
            pre = (pre + [x])[-PRE_N:]
            loud = loud + 1 if p > START_P else 0
            if loud >= START_N:
                speech = list(pre); emit(ev='hearing')
            continue
        speech.append(x)
        quiet = quiet + 1 if p < END_P else 0
        if quiet >= END_N or len(speech) >= MAX_N:
            voiced = len(speech) - quiet
            pcm = np.concatenate(speech); pre, speech, loud, quiet = [], [], 0, 0
            if voiced * CH < SR * 0.25:                 # under 1/4 s of speech: a cough or a click
                emit(ev='heard', text=''); continue
            jobs.put(pcm)
            # speech keeps arriving very faint (peaks under ~-40 dBFS)? the software gain copes, but turn the real
            # mic up a step too (never past 80 %: some built-in mics are mostly noise above that)
            quiet_utts = quiet_utts + 1 if level < 0.01 and not os.environ.get('GHOST_VOICE_CMD') else 0
            if quiet_utts >= 2:
                quiet_utts = 0
                v = mic_volume()
                if v is not None and v < 0.8:
                    nv = round(min(0.8, max(v * 1.35, v + 0.1)), 2)
                    subprocess.run(['wpctl', 'set-volume', '@DEFAULT_AUDIO_SOURCE@', str(nv)])
                    emit(ev='mic_level', vol=nv)

if __name__ == '__main__':
    main()

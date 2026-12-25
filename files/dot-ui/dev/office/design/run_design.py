#!/usr/bin/env python3
"""End-to-end test of step 4 design with the real Qwen3-VL 8B: the made-up café report (Writer) and deck (Impress)
in a private, headless LibreOffice. Writes OUTDIR/RESULTS.md, before/after pictures, the model's log and exports.

    python3 run_design.py OUTDIR [writer|impress ...] [--style auto|corporate|...] [--mode auto|approve|fix] [--passes N]
Starts its own Qwen3-VL server on port 8092 (only when the graphics card is free) and stops it at the end."""
import argparse, json, os, shutil, subprocess, sys, time, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
ap = argparse.ArgumentParser()
ap.add_argument('out')
ap.add_argument('apps', nargs='*', default=['writer', 'impress'])
ap.add_argument('--style', default='auto')
ap.add_argument('--mode', default='auto')
ap.add_argument('--passes', type=int, default=2)
ap.add_argument('--docx', default='', help='design this .docx/.pptx file instead of building one')
A = ap.parse_args()
OUT = os.path.abspath(A.out)
HOME = os.path.join(OUT, 'home')
env = {'GHOST_LO_PIPE': 'lumi_design_e2e', 'GHOST_LO_TEST_ARGS': f'--headless -env:UserInstallation=file://{HERE}/.lo-profile',
       'GHOST_FILES_HOME': HOME}
os.environ.update(env)
G = os.path.expanduser('~/dot-ui/ghost')
sys.path[:0] = [HERE, G, os.path.join(G, 'mcp')]
import mcplite, office_ai, office_design as OD
import office_server as O
import fixtures

PORT = 8092
VLDIR = os.path.expanduser('~/models/vl')


def healthy():
    try:
        return urllib.request.urlopen(f'http://127.0.0.1:{PORT}/health', timeout=2).status == 200
    except Exception:
        return False


class Stub:
    URL = f'http://127.0.0.1:{PORT}'
    CURRENT = 'qwen3vl-8b'
    events = []
    mcp = {}

    def emit(self, **kw):
        self.events.append(kw)
        if kw.get('kind') == 'status':
            print('  ·', kw.get('text'), flush=True)

    def brains(self):
        return [['gpt-oss', 'GPT-OSS 20B'], ['qwen3vl-8b', 'Qwen3-VL 8B']]

    def switch_brain(self, k):
        return None

    def _conf(self):
        return {}


def main():
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(os.path.join(HOME, 'Documents'), exist_ok=True)
    if A.docx:                                   # a copy inside the sandbox (Lumi opens files only from there)
        dst = os.path.join(HOME, 'Documents', os.path.basename(A.docx))
        shutil.copy(A.docx, dst)
        A.docx = dst
    server = None
    if not healthy():
        log = open(os.path.join(OUT, 'llama.log'), 'w')
        server = subprocess.Popen([os.path.expanduser('~/llama.cpp/build/bin/llama-server'), '-m', f'{VLDIR}/Qwen3-VL-8B-Instruct-Q6_K.gguf',
                                   '--mmproj', f'{VLDIR}/mmproj-8B-F16.gguf', '-c', '8192', '-fa', 'on', '--jinja', '-ctk', 'q8_0', '-ctv', 'q8_0',
                                   '-np', '1', '--no-webui', '-t', '5', '--host', '127.0.0.1', '--port', str(PORT)],
                                  stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        t0 = time.time()
        while not healthy():
            if server.poll() is not None:
                raise SystemExit('Qwen3-VL did not start: see llama.log')
            time.sleep(1)
        print(f'Qwen3-VL ready in {time.time() - t0:.0f} s', flush=True)
    st = Stub()
    cl = mcplite.Client([sys.executable, os.path.join(G, 'mcp', 'office_server.py')], env=env, timeout=60)
    st.mcp['office'] = {'client': cl, 'tools': cl.tools}
    office_ai.init(st)
    OD.init(st)
    pics = fixtures.pictures(os.path.join(HOME, 'Pictures', 'fixtures'))
    md = [f'# Design step test · {time.strftime("%Y-%m-%d %H:%M")}', '',
          f'Model: Qwen3-VL 8B (Q6_K) only. Style: {A.style}. Mode: {A.mode}. Passes: {A.passes}. '
          'Documents: a made-up café ("Basil & Bean Café"), public Ubuntu wallpapers as pictures.', '']
    try:
        for app in A.apps:
            print(f'== {app}', flush=True)
            if A.docx:
                r = cl.call('office_open', {'path': A.docx})
                doc = ''
            else:
                doc = fixtures.build(O, app, pics, os.path.join(HOME, 'Pictures', 'charts'))
            fp0 = json.loads(cl.call('design_fingerprint', {'doc': doc}))
            st.events.clear()
            t0 = time.time()
            OD.design('t1', app, doc, A.style, '', A.mode, A.passes)
            ev = next((e for e in st.events if e.get('kind') == 'designed'), {})
            fp1 = json.loads(cl.call('design_fingerprint', {'doc': doc}))
            d = os.path.join(OUT, app)
            os.makedirs(d, exist_ok=True)
            for sub in ('before', 'after', 'marked'):
                src = os.path.join(OD.RUN, sub)
                if os.path.isdir(src):
                    shutil.copytree(src, os.path.join(d, sub))
            shutil.copy(os.path.join(OD.RUN, 'design.log'), os.path.join(d, 'design.log'))
            st.events.clear()
            OD.export('t2', doc, f'Cafe review {app}', ['pptx' if app == 'impress' else 'docx', 'pdf'])
            ex = next((e for e in st.events if e.get('kind') == 'exported'), {})
            md += [f'## {app.title()}', '',
                   f'- Result: {"OK" if ev.get("ok") else "FAILED: " + str(ev.get("text"))} in {time.time() - t0:.0f} s',
                   f'- Style: {ev.get("theme")} {("— " + ev["why"]) if ev.get("why") else ""}',
                   f'- Average page score from the model: {ev.get("score")}',
                   f'- Content unchanged: {fp0["fingerprint"] == fp1["fingerprint"]} ({fp1["parts"]} parts: words, cells, pictures)',
                   f'- Exported: {"; ".join(ex.get("saved") or [])}', '', '**Measured before (rules):**', '']
            md += [f'- page {x["page"]}: {x["issue"]}' for x in ev.get('before_issues') or []] or ['- none']
            md += ['', '**Changes:**', ''] + [f'- {("page " + str(c["page"]) + ": ") if c.get("page") else ""}{c["text"]}' for c in ev.get('changes') or []]
            md += ['', '**What the model saw on the last look:**', ''] + [f'- page {k}: {v}' for k, v in sorted((ev.get('looks') or {}).items(), key=lambda x: int(x[0]))]
            md += ['', '**Still noted:**', ''] + ([f'- page {x["page"]}: {x["issue"]}' for x in ev.get('remaining') or []] or ['- nothing']) + ['']
            print(f'   {app}: ok={ev.get("ok")} score={ev.get("score")} changes={len(ev.get("changes") or [])} same={fp0["fingerprint"] == fp1["fingerprint"]}', flush=True)
    finally:
        open(os.path.join(OUT, 'RESULTS.md'), 'w').write('\n'.join(md) + '\n')
        cl.close()
        if server:
            os.killpg(server.pid, 15)
            server.wait(10)


main()

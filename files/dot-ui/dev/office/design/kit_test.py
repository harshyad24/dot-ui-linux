#!/usr/bin/env python3
"""Theme kits (step 2): make one with the real GPT-OSS + FLUX, then apply it in a private headless LibreOffice.

    python3 kit_test.py make OUTDIR                 GPT-OSS (own server, port 8093) writes the brief for the made-up
                                                    café deck, FLUX draws the five pages -> OUTDIR/kits/<slug>/
    python3 kit_test.py apply OUTDIR KITDIR FILE... copies of the files (.pptx/.docx/.odp/.odt) get the kit; content
                                                    check, .pptx/.docx round trip, pictures -> OUTDIR/apply/, sheet.
    python3 kit_test.py build OUTDIR KITDIR         the made-up café deck and report built by step 5 with the kit.
Only runs while the graphics card is free; stops what it started."""
import glob, json, os, re, shutil, subprocess, sys, time, urllib.request
HERE = os.path.dirname(os.path.abspath(__file__))
G = os.path.expanduser('~/dot-ui/ghost')
mode, OUT = sys.argv[1], os.path.abspath(sys.argv[2])
HOME = os.path.join(OUT, 'home')
env = {'GHOST_LO_PIPE': 'lumi_kit_test', 'GHOST_LO_TEST_ARGS': f'--headless -env:UserInstallation=file://{HERE}/.lo-profile',
       'GHOST_FILES_HOME': HOME}
os.environ.update(env)
sys.path[:0] = [HERE, G, os.path.join(G, 'mcp')]
import office_theme as OT
import page_kinds as PK

PORT = 8093
URL = f'http://127.0.0.1:{PORT}'


def healthy():
    try:
        return urllib.request.urlopen(URL + '/health', timeout=2).status == 200
    except Exception:
        return False


class Stub:
    URL = URL
    CURRENT = 'gpt-oss'
    mcp = {}
    server = None
    events = []

    def emit(self, **kw):
        self.events.append(kw)
        k = kw.get('kind')
        if k == 'status':
            print('  ·', kw.get('text'), flush=True)
        elif k == 'theme_page':
            print(f'  page {kw.get("page")}: {kw.get("state")} {kw.get("secs", "")} {kw.get("text", "")}', flush=True)

    def stop_llama(self):
        if self.server and self.server.poll() is None:
            os.killpg(self.server.pid, 15)
            self.server.wait(15)
        self.server = None
        time.sleep(1)

    def start_llama(self):
        return True

    def _conf(self):
        return {}


def make():
    import office_ai, fixtures
    os.makedirs(OUT, exist_ok=True)
    OT.KITS = os.path.join(OUT, 'kits')
    st = Stub()
    office_ai.init(st)
    OT.init(st)
    if healthy():
        raise SystemExit(f'port {PORT} is busy')
    args = ['-hf', 'ggml-org/gpt-oss-20b-GGUF', '--offline', '--no-repack', '--no-warmup', '-ngl', '99', '--n-cpu-moe', '15',
            '-c', '8192', '-fa', 'on', '--jinja', '-ctk', 'q8_0', '-ctv', 'q8_0', '-np', '1', '--no-webui', '-t', '5',
            '--host', '127.0.0.1', '--port', str(PORT)]
    log = open(os.path.join(OUT, 'llama.log'), 'w')
    st.server = subprocess.Popen([os.path.expanduser('~/llama.cpp/build/bin/llama-server')] + args, cwd=os.path.expanduser('~/llama.cpp'),
                                 stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    t0 = time.time()
    while not healthy():
        if st.server.poll() is not None:
            raise SystemExit('GPT-OSS did not start: see llama.log')
        time.sleep(1)
    print(f'GPT-OSS ready in {time.time() - t0:.0f} s', flush=True)
    draft = {'title': fixtures.TITLE, 'slides': [{'title': t, 'bullets': b} for t, b, _ in fixtures.SLIDES]}
    try:
        t0 = time.time()
        b = OT.brief('t', 'impress', draft, os.environ.get('WISH', ''))
        print(f'brief in {time.time() - t0:.0f} s:', json.dumps({k: b[k] for k in ('name', 'mood', 'motif', 'scene', 'palette', 'colors', 'fonts', 'picture_style')}, indent=1), flush=True)
        json.dump(b, open(os.path.join(OUT, 'brief.json'), 'w'), indent=1)
        t0 = time.time()
        kit = OT.make('t', b, draft['title'])
        print(f'kit in {time.time() - t0:.0f} s ->', kit and os.path.join(OT.KITS, kit['slug']), flush=True)
        if kit:
            print(json.dumps({k: {x: v[x] for x in ('text', 'tone', 'veil')} for k, v in kit['pages'].items()}, indent=1))
    finally:
        st.stop_llama()


def _office():
    import mcplite
    cl = mcplite.Client([sys.executable, os.path.join(G, 'mcp', 'office_server.py')], env=env, timeout=120)
    return cl


def J(r):
    return json.loads(r) if isinstance(r, str) else r


def sheet(pngs, path, cols=4, w=480):
    from PIL import Image
    ims = [Image.open(p).convert('RGB') for p in pngs]
    if not ims:
        return
    ims = [im.resize((w, int(im.height * w / im.width))) for im in ims]
    hmax = max(im.height for im in ims)
    rows = (len(ims) + cols - 1) // cols
    S = Image.new('RGB', (cols * (w + 8) + 8, rows * (hmax + 8) + 8), (40, 40, 40))
    for i, im in enumerate(ims):
        S.paste(im, (8 + (i % cols) * (w + 8), 8 + (i // cols) * (hmax + 8)))
    S.save(path, quality=85)


def apply(kitdir, files):
    kit = json.load(open(os.path.join(kitdir, 'theme.json')))
    OT.KITS = os.path.dirname(kitdir)
    kit['slug'] = os.path.basename(kitdir)
    th = OT.as_theme(kit)
    cl = _office()
    res = []
    docs = os.path.join(HOME, 'Documents')
    os.makedirs(docs, exist_ok=True)
    try:
        for f in files:
            name = os.path.basename(f)
            src = os.path.join(docs, name)
            shutil.copy(f, src)                       # a copy: the user's file is never opened
            base = os.path.join(OUT, 'apply', re.sub(r'\W+', '-', os.path.splitext(name)[0])[:40])
            shutil.rmtree(base, ignore_errors=True)
            r = cl.call('office_open', {'path': src})
            doc = name
            dk = {'doc': doc}
            b = J(cl.call('design_begin', {'backup_dir': os.path.join(OUT, 'backups'), **dk}))
            before = J(cl.call('design_render', {'outdir': base + '/before', 'dpi': 50, **dk}))
            t0 = time.time()
            r = J(cl.call('design_apply', {'ops': [{'op': 'theme', 'theme': th, 'group': 'kit'}], **dk}, timeout=300))[0]
            print(f'{name}: {r["ok"]} {r["text"][:200]} ({time.time() - t0:.1f} s)', flush=True)
            fp = J(cl.call('design_fingerprint', dk))
            after = J(cl.call('design_render', {'outdir': base + '/after', 'dpi': 50, **dk}))
            ext = 'pptx' if name.lower().endswith(('.pptx', '.odp')) else 'docx'
            out = os.path.join(docs, f'kit-{os.path.splitext(name)[0]}.{ext}')
            if os.path.exists(out):
                os.remove(out)
            s = cl.call('office_save', {'path': out, 'copy': True, **dk})
            rv = J(cl.call('design_revert', dk))       # revert before the export is opened (names overlap)
            fp2 = J(cl.call('design_fingerprint', dk))
            rt = None
            if os.path.exists(out):                   # the exported file, opened again: what PowerPoint / Word gets
                r2 = cl.call('office_open', {'path': out})
                d2 = os.path.basename(out)
                rt = J(cl.call('design_render', {'outdir': base + '/roundtrip', 'dpi': 50, 'doc': d2}))
                cl.call('office_close', {'doc': d2}) if 'office_close' in [t['name'] for t in cl.tools] else None
            res.append({'file': name, 'ok': r['ok'], 'text': r['text'], 'same_content': fp.get('same'), 'pages': [before['count'], after['count']],
                        'export': s[:120], 'roundtrip_pages': rt and rt['count']})
            ps = [p['png'] for p in after['pages']]
            sheet(ps, base + '-after.jpg')
            sheet([p['png'] for p in before['pages']], base + '-before.jpg')
            if rt:
                sheet([p['png'] for p in rt['pages']], base + '-roundtrip.jpg')
            res[-1]['revert_same'] = fp2.get('same')
            res[-1]['reverted'] = rv.get('reverted')
    finally:
        try:
            cl.call('office_quit', {}) if 'office_quit' in [t['name'] for t in cl.tools] else None
        except Exception:
            pass
        cl.close() if hasattr(cl, 'close') else None
    json.dump(res, open(os.path.join(OUT, 'apply.json'), 'w'), indent=1)
    for x in res:
        print(('PASS ' if x['ok'] and x['same_content'] and x['revert_same'] else 'FAIL ') + json.dumps(x)[:300])


def build(kitdir):
    """Step 5 with a kit: the café deck and report built from a draft the way the studio does, then the kit."""
    import office_ai, fixtures
    kit = json.load(open(os.path.join(kitdir, 'theme.json')))
    OT.KITS = os.path.dirname(kitdir)
    st = Stub()
    cl = _office()
    st.mcp['office'] = {'client': cl, 'tools': cl.tools}
    office_ai.init(st)
    OT.init(st)
    pics = fixtures.pictures(os.path.join(HOME, 'Pictures', 'test'))
    os.makedirs(os.path.join(HOME, 'Documents'), exist_ok=True)
    deck = {'title': fixtures.TITLE, 'subtitle': 'July to December 2026 · made-up numbers for a test',
            'slides': [{'title': 'Agenda', 'bullets': ['What sold', 'How customers order', 'Budget', 'Plan for 2027']}] +
                      [{'title': t, 'bullets': b} for t, b, _ in fixtures.SLIDES] +
                      [{'title': 'Dine-in vs delivery', 'bullets': ['Dine-in: weekends, bigger groups', 'Higher margin, no commission',
                                                                    'Delivery: weekday lunch', 'Bigger orders, 22% commission']},
                       {'title': 'Thank you', 'bullets': ['Questions and ideas welcome']}]}
    dpics = {str(i + 2): pics[p] for i, (_, _, p) in enumerate(fixtures.SLIDES) if p}
    report = {'title': fixtures.TITLE, 'sections': []}
    for s in fixtures.SECTIONS:
        sec = {'heading': s[0], 'text': s[1]}
        if 'table' in s[2:]:
            sec['table'] = fixtures.TABLE
        if 'table2' in s[2:]:
            sec['table'] = fixtures.TABLE2
        if 'chart' in s[2:]:
            sec['chart'] = fixtures.CHART
        report['sections'].append(sec)
    rpics = {'3': pics['pic'], '5': pics['pic2']}
    try:
        for app, draft, p in (('impress', deck, dpics), ('writer', report, rpics)):
            r = cl.call('office_open', {'new': app})
            doc = re.search(r'"([^"]+)"', r).group(1)
            st.events.clear()
            office_ai.assemble('b', app, doc, draft, p, 'kit:' + os.path.basename(kitdir), [])
            ev = [e for e in st.events if e.get('kind') == 'assembled']
            print(app, ev and ev[-1].get('ok'), ev and ev[-1].get('text'), flush=True)
            base = os.path.join(OUT, 'build', app)
            shutil.rmtree(base, ignore_errors=True)
            rend = J(cl.call('design_render', {'outdir': base, 'dpi': 50, 'doc': doc}))
            sheet([x['png'] for x in rend['pages']], base + '.jpg')
            ext = 'pptx' if app == 'impress' else 'docx'
            out = os.path.join(HOME, 'Documents', f'kit-build.{ext}')
            if os.path.exists(out):
                os.remove(out)
            cl.call('office_save', {'path': out, 'copy': True, 'doc': doc})
            r2 = cl.call('office_open', {'path': out})
            d2 = os.path.basename(out)
            rt = J(cl.call('design_render', {'outdir': base + '-rt', 'dpi': 50, 'doc': d2}))
            sheet([x['png'] for x in rt['pages']], base + '-roundtrip.jpg')
    finally:
        cl.close() if hasattr(cl, 'close') else None


if mode == 'make':
    make()
elif mode == 'apply':
    apply(os.path.abspath(sys.argv[3]), sys.argv[4:])
elif mode == 'build':
    build(os.path.abspath(sys.argv[3]))

# the private LibreOffice this test started (by its own pipe name; the user's LibreOffice is never touched)
subprocess.run(['pkill', '-f', 'pipe,name=' + env['GHOST_LO_PIPE']], check=False)

#!/usr/bin/env python3
"""Smoke test of the design tools (no AI): a made-up café report (Writer) and deck (Impress) in a private, headless
LibreOffice; render, layout, theme, fingerprint, revert.   python3 smoke.py OUTDIR"""
import json, os, shutil, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, 'smoke-out'))
os.environ['GHOST_LO_PIPE'] = 'lumi_design_smoke'
os.environ['GHOST_LO_TEST_ARGS'] = f'--headless -env:UserInstallation=file://{HERE}/.lo-profile'
os.environ['GHOST_FILES_HOME'] = os.path.join(OUT, 'home')
sys.path[:0] = [os.path.expanduser('~/dot-ui/ghost'), os.path.expanduser('~/dot-ui/ghost/mcp')]
import office_server as O
import fixtures

res = []


def ok(c, what):
    res.append(('PASS ' if c else 'FAIL ') + what)
    print(res[-1], flush=True)


def tool(name, **a):
    return json.loads(O.srv._tools[name][0](**a))


shutil.rmtree(OUT, ignore_errors=True)
os.makedirs(os.path.join(OUT, 'home', 'Documents'), exist_ok=True)
pics = fixtures.pictures(os.path.join(OUT, 'home', 'Pictures', 'fixtures'))
THEMES = json.load(open(os.path.expanduser('~/dot-ui/ghost/design_themes.json')))

for app in ('writer', 'impress'):
    doc = fixtures.build(O, app, pics, os.path.join(OUT, 'home', 'Pictures', 'charts'))
    r = tool('design_render', outdir=os.path.join(OUT, app, 'before'), doc=doc)
    ok(r['count'] >= 2 and all(os.path.exists(p['png']) for p in r['pages']), f'{app}: rendered {r["count"]} pages')
    ok(sum(len(p['words']) for p in r['pages']) > 50, f'{app}: word boxes read')
    lay = tool('design_layout', doc=doc)
    roles = sorted({i['role'] for i in lay['items']})
    ok(len(lay['items']) > 5, f'{app}: layout {len(lay["items"])} items {roles}')
    b = tool('design_begin', backup_dir=os.path.join(OUT, 'backups'), doc=doc)
    ok(os.path.exists(b['backup']), f'{app}: backup copy {os.path.basename(b["backup"])}')
    th = THEMES['presets']['modern']
    a = tool('design_apply', ops=[{'op': 'theme', 'theme': th, 'group': 'theme'}], doc=doc)
    ok(all(x['ok'] for x in a), f'{app}: theme applied: {a[0]["text"][:120]} ({a[0].get("changes")} changes)')
    f = tool('design_fingerprint', doc=doc)
    ok(f['same'] is True, f'{app}: content unchanged after theme ({f["parts"]} parts)')
    r2 = tool('design_render', outdir=os.path.join(OUT, app, 'after'), doc=doc)
    ok(r2['count'] >= 1, f'{app}: rendered after theme ({r2["count"]} pages)')
    v = tool('design_revert', doc=doc)
    ok(v['reverted'] > 0 and v['left'] == 0, f'{app}: reverted {v["reverted"]} changes')
    r3 = tool('design_render', outdir=os.path.join(OUT, app, 'reverted'), doc=doc)
    f2 = tool('design_fingerprint', doc=doc)
    ok(f2['same'] is True, f'{app}: content unchanged after revert')

print('\n'.join(res))
print('ALL PASS' if all(x.startswith('PASS') for x in res) else 'SOME FAILED')

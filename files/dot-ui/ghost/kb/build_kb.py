"""Builds Lumi's LibreOffice reference (kb/calc_functions.json, kb/fonts.json) from THIS computer's LibreOffice:
every Calc function with its category, description and arguments (com.sun.star.sheet.FunctionDescriptions),
and the font families installed. Run again after a LibreOffice update:  python3 kb/build_kb.py
A private headless LibreOffice is used (own profile and pipe); the user's LibreOffice is not touched."""
import json, os, shutil, subprocess, sys, tempfile, time
import uno

HERE = os.path.dirname(os.path.abspath(__file__))
CATS = {1: 'Database', 2: 'Date & time', 3: 'Financial', 4: 'Information', 5: 'Logical', 6: 'Math', 7: 'Array',
        8: 'Statistics', 9: 'Spreadsheet (lookup)', 10: 'Text', 11: 'Add-in'}


def main():
    prof = tempfile.mkdtemp(prefix='lumi-kb-')
    pipe = f'lumikb{os.getpid()}'
    lo = subprocess.Popen(['soffice', f'-env:UserInstallation=file://{prof}', '--headless', '--invisible', '--norestore',
                           '--nodefault', f'--accept=pipe,name={pipe};urp;'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        ctx = uno.getComponentContext()
        res = ctx.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', ctx)
        for _ in range(120):
            try:
                rc = res.resolve(f'uno:pipe,name={pipe};urp;StarOffice.ComponentContext'); break
            except Exception:
                time.sleep(0.5)
        else:
            sys.exit('LibreOffice did not start')
        fd = rc.ServiceManager.createInstanceWithContext('com.sun.star.sheet.FunctionDescriptions', rc)
        out = []
        for i in range(fd.getCount()):
            p = {x.Name: x.Value for x in fd.getByIndex(i)}
            args = [{'name': a.Name, 'about': a.Description, 'optional': bool(a.IsOptional)} for a in p.get('Arguments') or []]
            out.append({'name': p['Name'], 'cat': CATS.get(p.get('Category'), str(p.get('Category'))),
                        'about': p.get('Description', ''), 'args': args})
        out.sort(key=lambda f: f['name'])
        ver = subprocess.run(['soffice', '--version'], capture_output=True, text=True).stdout.strip()
        json.dump({'libreoffice': ver, 'functions': out}, open(os.path.join(HERE, 'calc_functions.json'), 'w'), indent=0, ensure_ascii=False)
        fams = subprocess.run(['fc-list', ':', 'family'], capture_output=True, text=True).stdout.splitlines()
        fams = sorted({f.split(',')[0].strip() for f in fams if f.strip() and not f.startswith('.')})
        json.dump(fams, open(os.path.join(HERE, 'fonts.json'), 'w'), indent=0, ensure_ascii=False)
        print(f'{len(out)} functions ({ver}), {len(fams)} font families')
    finally:
        try:
            rc.ServiceManager.createInstanceWithContext('com.sun.star.frame.Desktop', rc).terminate()
        except Exception:
            pass
        try:
            lo.wait(10)
        except Exception:
            lo.kill()
        shutil.rmtree(prof, ignore_errors=True)


if __name__ == '__main__':
    main()

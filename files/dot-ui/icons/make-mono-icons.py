#!/usr/bin/env python3
"""Monochrome icons that keep every icon's own design: greyscale copies of the WhiteSur-grey icon theme, plus
greyscale copies of app icons that come from elsewhere (snaps, /opt, hicolor).

Two themes: Nothing-Mono (for dark mode: a touch brighter) and Nothing-Mono-Light (light mode: a touch darker).
The nothing-widgets extension switches between them with the light/dark setting.

  make-mono-icons.py --preview OUT.png   preview sheet only (dock apps: colour, dark, light)
  make-mono-icons.py --install           build both themes (+ launcher copies for apps whose icon is a file path)
  make-mono-icons.py --uninstall         remove all of it
Run --install again after installing new apps. Written files are listed in ~/.local/share/dot-ui/mono-icons.json.
"""
import configparser, glob, json, os, re, shutil, sys
import gi
gi.require_version('GdkPixbuf', '2.0')
from gi.repository import GdkPixbuf
from PIL import Image, ImageFont, ImageDraw

HOME = os.path.expanduser('~')
ICONS = os.path.join(HOME, '.local/share/icons')
BASE = os.path.join(ICONS, 'WhiteSur-grey')
APPS_DIR = os.path.join(HOME, '.local/share/applications')
MANIFEST = os.path.join(HOME, '.local/share/dot-ui/mono-icons.json')
THEMES = {'Nothing-Mono': 0.88, 'Nothing-Mono-Light': 1.12}        # gamma on the grey: <1 brighter, >1 darker
DESKTOP_DIRS = [APPS_DIR, '/var/lib/snapd/desktop/applications', '/usr/local/share/applications', '/usr/share/applications',
                '/var/lib/flatpak/exports/share/applications', os.path.join(HOME, '.local/share/flatpak/exports/share/applications')]
LOOKUP = [BASE, os.path.join(ICONS, 'hicolor'), '/usr/local/share/icons/hicolor', '/usr/share/icons/hicolor',
          '/var/lib/flatpak/exports/share/icons/hicolor', '/usr/share/pixmaps']
NAMED = {'white': (255, 255, 255), 'black': (0, 0, 0), 'red': (255, 0, 0), 'green': (0, 128, 0), 'blue': (0, 0, 255),
         'yellow': (255, 255, 0), 'orange': (255, 165, 0), 'purple': (128, 0, 128), 'gray': (128, 128, 128),
         'grey': (128, 128, 128), 'silver': (192, 192, 192), 'navy': (0, 0, 128), 'teal': (0, 128, 128),
         'maroon': (128, 0, 0), 'lime': (0, 255, 0), 'aqua': (0, 255, 255), 'cyan': (0, 255, 255), 'magenta': (255, 0, 255),
         'fuchsia': (255, 0, 255), 'olive': (128, 128, 0), 'gold': (255, 215, 0), 'pink': (255, 192, 203)}


def grey(r, g, b, gamma):
    lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
    return round(255 * min(1.0, max(0.0, lum)) ** gamma)


HEX = re.compile(r'#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])')
RGB = re.compile(r'rgba?\(\s*(\d+(?:\.\d+)?%?)\s*,\s*(\d+(?:\.\d+)?%?)\s*,\s*(\d+(?:\.\d+)?%?)\s*(,\s*[\d.]+%?\s*)?\)')
NAMEDRE = re.compile(r'((?:fill|stroke|stop-color|flood-color|lighting-color|color)\s*[:=]\s*["\']?)(' + '|'.join(NAMED) + r')\b')


def mono_svg(text, gamma):
    def hexsub(m):
        before = m.string[max(0, m.start() - 12):m.start()].replace(' ', '')
        if before.endswith('url(') or before.endswith('href="') or before.endswith("href='"):
            return m.group(0)               # a reference to an id, not a colour
        h = m.group(1)
        if len(h) == 3:
            r, g, b, a = int(h[0] * 2, 16), int(h[1] * 2, 16), int(h[2] * 2, 16), ''
        else:
            r, g, b, a = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), h[6:8]
        v = grey(r, g, b, gamma)
        return f'#{v:02x}{v:02x}{v:02x}{a}'

    def rgbsub(m):
        vals = [float(x[:-1]) * 2.55 if x.endswith('%') else float(x) for x in m.groups()[:3]]
        v = grey(*vals, gamma)
        return f'rgba({v},{v},{v}{m.group(4)})' if m.group(4) else f'rgb({v},{v},{v})'

    def namedsub(m):
        v = grey(*NAMED[m.group(2)], gamma)
        return f'{m.group(1)}#{v:02x}{v:02x}{v:02x}'
    text = HEX.sub(hexsub, text)
    text = RGB.sub(rgbsub, text)
    return NAMEDRE.sub(namedsub, text)


def mono_image(im, gamma):
    im = im.convert('RGBA')
    a = im.getchannel('A')
    lut = [round(255 * (i / 255) ** gamma) for i in range(256)]
    L = im.convert('RGB').convert('L').point(lut)
    return Image.merge('RGBA', (L, L, L, a))


def load_any(path, size=256):
    if path.lower().endswith(('.png', '.jpg', '.jpeg')):
        return Image.open(path).convert('RGBA')
    pb = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, size, size, True)
    if not pb.get_has_alpha():
        pb = pb.add_alpha(False, 0, 0, 0)
    return Image.frombytes('RGBA', (pb.get_width(), pb.get_height()), pb.get_pixels(), 'raw', 'RGBA', pb.get_rowstride())


def apps():
    seen = {}
    for d in DESKTOP_DIRS:
        for f in sorted(glob.glob(d + '/*.desktop')):
            b = os.path.basename(f)
            if b in seen:
                continue
            c = configparser.RawConfigParser(strict=False, interpolation=None)
            c.optionxform = str
            try:
                c.read(f, encoding='utf-8')
            except Exception:
                continue
            if 'Desktop Entry' not in c:
                continue
            e = c['Desktop Entry']
            seen[b] = None
            if e.get('Type') != 'Application' or e.get('NoDisplay', '').lower() == 'true' or e.get('Hidden', '').lower() == 'true':
                continue
            if e.get('OnlyShowIn') and 'GNOME' not in e.get('OnlyShowIn'):
                continue
            seen[b] = {'id': b[:-8], 'file': f, 'name': e.get('Name', b), 'icon': e.get('Icon', '')}
    return [a for a in seen.values() if a]


def resolve(icon):
    """Where the icon an app shows today comes from: (path, in_base_theme)."""
    if not icon:
        return None, False
    if icon.startswith('/'):
        return (icon if os.path.exists(icon) else None), False
    for root in LOOKUP:
        if root.endswith('pixmaps'):
            for ext in ('.svg', '.png', '.xpm'):
                if os.path.exists(os.path.join(root, icon + ext)):
                    return os.path.join(root, icon + ext), False
            continue
        cands = glob.glob(f'{root}/**/{glob.escape(icon)}.svg', recursive=True) + glob.glob(f'{root}/**/{glob.escape(icon)}.png', recursive=True)
        cands = [c for c in cands if 'symbolic' not in c]
        if cands:
            def score(p):
                m = re.search(r'/(\d+)(?:x\d+)?(?:@2x)?/', p)
                return (p.endswith('.svg'), 'scalable' in p, int(m.group(1)) if m else 0)
            return max(cands, key=score), root == BASE
    return None, False


def preview(out):
    al = {a['id']: a for a in apps()}
    fav = ['org.gnome.Nautilus', 'snap-store_snap-store', 'steam_steam', 'net.nokyan.Resources', 'code_code', 'brave_brave',
           'org.gnome.Settings', 'org.gnome.Ptyxis', 'drawio_drawio', 'blender_blender', 'org.gnome.Calendar',
           'libreoffice-writer', 'org.gnome.TextEditor', 'thunderbird_thunderbird']
    items = [al[i] for i in fav if i in al]
    cell, pad = 96, 20
    W = len(items) * (cell + pad) + pad
    rows = [('COLOUR (today)', None, (40, 40, 40)), ('DARK MODE', THEMES['Nothing-Mono'], (0, 0, 0)),
            ('LIGHT MODE', THEMES['Nothing-Mono-Light'], (245, 245, 245))]
    H = len(rows) * (cell + 50)
    sheet = Image.new('RGB', (W, H))
    font = ImageFont.truetype(os.path.join(HOME, '.local/share/fonts/nothing/SpaceMono-Regular.ttf'), 14)
    tmp = '/tmp/claude-1000/mono-prev.svg'
    os.makedirs(os.path.dirname(tmp), exist_ok=True)
    for r, (label, gamma, bg) in enumerate(rows):
        panel = Image.new('RGB', (W, cell + 50), bg)
        d = ImageDraw.Draw(panel)
        d.text((pad, 8), label, font=font, fill=(128, 128, 128))
        for k, a in enumerate(items):
            path, _ = resolve(a['icon'])
            if not path:
                continue
            if path.endswith('.svg') and gamma is not None:
                with open(path, encoding='utf-8', errors='replace') as f:
                    t = mono_svg(f.read(), gamma)
                with open(tmp, 'w') as f:
                    f.write(t)
                im = load_any(tmp, cell)
            else:
                im = load_any(path, cell)
                if gamma is not None:
                    im = mono_image(im, gamma)
            im.thumbnail((cell, cell), Image.LANCZOS)
            panel.paste(im, (pad + k * (cell + pad) + (cell - im.width) // 2, 34 + (cell - im.height) // 2), im)
        sheet.paste(panel, (0, r * (cell + 50)))
    sheet.save(out)
    print('preview:', out)


def build_theme(name, gamma, extra):
    root = os.path.join(ICONS, name)
    shutil.rmtree(root, ignore_errors=True)
    n = 0
    for d, dirs, files in os.walk(BASE):
        rel = os.path.relpath(d, BASE)
        out = os.path.join(root, rel) if rel != '.' else root
        os.makedirs(out, exist_ok=True)
        for x in list(dirs):
            src = os.path.join(d, x)
            if os.path.islink(src):           # e.g. actions@2x -> actions
                os.symlink(os.readlink(src), os.path.join(out, x))
                dirs.remove(x)
        for x in files:
            src, dst = os.path.join(d, x), os.path.join(out, x)
            if os.path.islink(src):
                os.symlink(os.readlink(src), dst)
            elif x.endswith('.svg'):
                with open(src, encoding='utf-8', errors='replace') as f:
                    t = f.read()
                with open(dst, 'w', encoding='utf-8') as f:
                    f.write(mono_svg(t, gamma))
                n += 1
            elif x.endswith('.png'):
                mono_image(Image.open(src), gamma).save(dst)
                n += 1
            elif x not in ('index.theme', 'icon-theme.cache'):
                shutil.copy2(src, dst)
    # app icons from outside the base theme
    os.makedirs(os.path.join(root, 'extra/scalable'), exist_ok=True)
    os.makedirs(os.path.join(root, 'extra/256'), exist_ok=True)
    for nm, path in extra.items():
        try:
            if path.endswith('.svg'):
                with open(path, encoding='utf-8', errors='replace') as f:
                    t = f.read()
                with open(os.path.join(root, 'extra/scalable', nm + '.svg'), 'w', encoding='utf-8') as f:
                    f.write(mono_svg(t, gamma))
            else:
                im = load_any(path, 256)
                im.thumbnail((256, 256), Image.LANCZOS)
                mono_image(im, gamma).save(os.path.join(root, 'extra/256', nm + '.png'))
        except Exception as e:
            print('skipped', nm, e)
    with open(os.path.join(BASE, 'index.theme'), encoding='utf-8') as f:
        idx = f.read()
    idx = re.sub(r'(?m)^Name=.*$', f'Name={name}', idx)
    idx = re.sub(r'(?m)^Comment=.*$', 'Comment=Monochrome WhiteSur-grey (dot-ui)', idx)
    idx = re.sub(r'(?m)^Inherits=.*$', 'Inherits=WhiteSur-grey,hicolor', idx)
    idx = re.sub(r'(?m)^Directories=(.*)$', lambda m: 'Directories=extra/scalable,extra/256,' + m.group(1), idx)
    idx += ('\n[extra/scalable]\nSize=128\nContext=Applications\nMinSize=16\nMaxSize=512\nType=Scalable\n'
            '\n[extra/256]\nSize=256\nContext=Applications\nMinSize=16\nMaxSize=512\nType=Scalable\n')
    with open(os.path.join(root, 'index.theme'), 'w', encoding='utf-8') as f:
        f.write(idx)
    os.system(f'gtk-update-icon-cache -q -f -t "{root}" 2>/dev/null')
    return n


def install():
    al = apps()
    man = {'themes': list(THEMES), 'launchers': [], 'hicolor': []}
    extra = {}            # icon name in our themes -> source picture
    for a in al:
        path, in_base = resolve(a['icon'])
        if not path or in_base:
            continue
        if not a['icon'].startswith('/'):
            extra[a['icon']] = path
            continue
        nm = 'nothing-mono-' + re.sub(r'[^A-Za-z0-9_.-]', '-', a['id'])
        extra[nm] = path
        # the colour picture under the same name in hicolor, for any other icon theme
        hp = os.path.join(ICONS, 'hicolor/256x256/apps', nm + '.png')
        os.makedirs(os.path.dirname(hp), exist_ok=True)
        try:
            im = load_any(path, 256)
            im.thumbnail((256, 256), Image.LANCZOS)
            im.save(hp)
            man['hicolor'].append(hp)
        except Exception as e:
            print('no colour copy for', a['name'], e)
        dst = os.path.join(APPS_DIR, a['id'] + '.desktop')
        if os.path.realpath(a['file']) != os.path.realpath(dst):
            with open(a['file'], encoding='utf-8') as f:
                text = f.read()
            text = re.sub(r'(?m)^Icon=.*$', f'Icon={nm}', text)
            with open(dst, 'w', encoding='utf-8') as f:
                f.write('# dot-ui mono icons: local copy of ' + a['file'] + ' (only Icon= changed)\n' + text)
            man['launchers'].append({'file': dst, 'source': a['file']})
    for t, gamma in THEMES.items():
        n = build_theme(t, gamma, extra)
        print(f'{t}: {n} icons + {len(extra)} app icons from elsewhere')
    os.system(f'gtk-update-icon-cache -q -f -t "{os.path.join(ICONS, "hicolor")}" 2>/dev/null')
    os.system(f'update-desktop-database -q "{APPS_DIR}" 2>/dev/null')
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    with open(MANIFEST, 'w') as f:
        json.dump(man, f, indent=2)
    print(f'{len(man["launchers"])} launcher copies')


def uninstall():
    try:
        with open(MANIFEST) as f:
            man = json.load(f)
    except FileNotFoundError:
        print('nothing installed')
        return
    for l in man.get('launchers', []):
        try:
            with open(l['file'], encoding='utf-8') as f:
                if f.readline().startswith('# dot-ui mono icons'):
                    os.remove(l['file'])
        except FileNotFoundError:
            pass
    for p in man.get('hicolor', []):
        if os.path.basename(p).startswith('nothing-mono-') and os.path.exists(p):
            os.remove(p)
    for t in man.get('themes', []):
        shutil.rmtree(os.path.join(ICONS, t), ignore_errors=True)
    os.remove(MANIFEST)
    os.system(f'update-desktop-database -q "{APPS_DIR}" 2>/dev/null')
    print('removed')


if __name__ == '__main__':
    if '--preview' in sys.argv:
        preview(sys.argv[sys.argv.index('--preview') + 1])
    elif '--install' in sys.argv:
        install()
    elif '--uninstall' in sys.argv:
        uninstall()
    else:
        print(__doc__)

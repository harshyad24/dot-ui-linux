#!/usr/bin/env python3
"""Circle icons: every app keeps its own colour logo, set on a round plate.
Dark plate in dark mode (theme Nothing-Circle), light plate in light mode (Nothing-Circle-Light).
Only app icons are replaced; everything else (folders, symbols) comes from WhiteSur-grey.

  make-circle-icons.py --preview OUT.png   preview sheet only, changes nothing
  make-circle-icons.py --install           build both themes (+ launcher copies for apps whose icon is a file path)
  make-circle-icons.py --uninstall         remove all of it
Run --install again after installing new apps. Written files are listed in ~/.local/share/dot-ui/circle-icons.json.
"""
import os, re, shutil, sys, json
from PIL import Image, ImageDraw, ImageFont, ImageOps

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import importlib
mono = importlib.import_module('make-mono-icons')
apps, load_any, ICONS, APPS_DIR, BASE, LOOKUP = mono.apps, mono.load_any, mono.ICONS, mono.APPS_DIR, mono.BASE, mono.LOOKUP

HOME = os.path.expanduser('~')
MANIFEST = os.path.join(HOME, '.local/share/dot-ui/circle-icons.json')
# plate fill, ring colour
THEMES = {'Nothing-Circle': ((38, 38, 38), (64, 64, 64), 0.85), 'Nothing-Circle-Light': ((244, 244, 244), (214, 214, 214), 1.15)}
LOGO = 0.62          # logo size as a share of the circle
SIZE = 256
COLOUR = True        # False: logos in greyscale
PLATE = False        # True: logo sits on a round plate with a ring; False: the logo alone
BARE = 0.88          # logo size when there is no plate
MAC_NATIVE = True    # apps that ship with Ubuntu get the macOS-style WhiteSur icon; other apps keep their own logo
# Ubuntu's own apps that are not org.gnome.* / gnome-*: id -> WhiteSur icon name (None: use its Icon= name)
NATIVE = {'simple-scan': None, 'update-manager': None, 'usb-creator-gtk': None, 'nm-connection-editor': None,
          'org.freedesktop.IBus.Setup': None, 'info': None, 'software-properties-gtk': None, 'yelp': None,
          'snap-store_snap-store': 'Appstore', 'firmware-updater_firmware-updater': 'firmware-manager',
          'desktop-security-center_desktop-security-center': 'cs-privacy'}


def mac_icon(a):
    """WhiteSur (macOS-style) icon for an app that ships with Ubuntu, or None."""
    if not MAC_NATIVE:
        return None
    i = a['id']
    if not (i.startswith('org.gnome.') or i.startswith('gnome-') or i in NATIVE):
        return None
    name = NATIVE.get(i) or a['icon']
    if name.startswith('/'):
        return None
    saved = mono.LOOKUP
    try:
        mono.LOOKUP = [BASE]
        p, _ = mono.resolve(name)
    finally:
        mono.LOOKUP = saved
    return p


def resolve(icon, own_logo=True):
    """own_logo: the app's own icon (hicolor, pixmaps) before WhiteSur's restyle."""
    if not icon:
        return None
    if icon.startswith('/'):
        return icon if os.path.exists(icon) else None
    order = [r for r in LOOKUP if r != BASE] + [BASE] if own_logo else LOOKUP
    saved = mono.LOOKUP
    try:
        for root in order:
            mono.LOOKUP = [root]
            p, _ = mono.resolve(icon)
            if p:
                return p
    finally:
        mono.LOOKUP = saved
    return None


def trim(im):
    """Cut transparent margins so every logo fills the circle the same way."""
    bb = im.getchannel('A').point(lambda a: 255 if a > 8 else 0).getbbox()
    return im.crop(bb) if bb else im


def grey_logo(im, gamma):
    """Greyscale, stretched to full black-to-white so no logo melts into its plate."""
    im = im.convert('RGBA')
    a = im.getchannel('A')
    L = im.convert('RGB').convert('L')
    L = ImageOps.autocontrast(L, cutoff=1, mask=a.point(lambda v: 255 if v > 128 else 0))
    L = L.point([round(255 * (i / 255) ** gamma) for i in range(256)])
    return Image.merge('RGBA', (L, L, L, a))


def circle(logo, plate, ring, gamma, size=SIZE):
    S = size * 4
    out = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(out)
    if PLATE:
        m = S * 0.04
        d.ellipse((m, m, S - m, S - m), fill=plate + (255,), outline=ring + (255,), width=max(1, S // 128))
    logo = trim(logo.convert('RGBA') if COLOUR else grey_logo(logo, gamma))
    box = int(S * (LOGO if PLATE else BARE))
    logo.thumbnail((box, box), Image.LANCZOS)
    if logo.width < box and logo.height < box:          # small bitmaps: scale up
        k = box / max(logo.width, logo.height)
        logo = logo.resize((round(logo.width * k), round(logo.height * k)), Image.LANCZOS)
    out.alpha_composite(logo, ((S - logo.width) // 2, (S - logo.height) // 2))
    return out.resize((size, size), Image.LANCZOS)


FAV = ['org.gnome.Nautilus', 'snap-store_snap-store', 'steam_steam', 'net.nokyan.Resources', 'code_code', 'brave_brave',
       'org.gnome.Settings', 'org.gnome.Ptyxis', 'drawio_drawio', 'blender_blender', 'org.gnome.Calendar',
       'libreoffice-writer', 'org.gnome.TextEditor', 'thunderbird_thunderbird']


def preview(out):
    al = {a['id']: a for a in apps()}
    items = [al[i] for i in FAV if i in al]
    cell, pad = 96, 22
    W = len(items) * (cell + pad) + pad
    font = ImageFont.truetype(os.path.join(HOME, '.local/share/fonts/nothing/SpaceMono-Regular.ttf'), 14)
    rows = []
    for own, src in ((True, "app's own logo"), (False, 'WhiteSur logo')):
        for theme, bg, lab in (('Nothing-Circle', (0, 0, 0), 'DARK'), ('Nothing-Circle-Light', (250, 250, 250), 'LIGHT')):
            rows.append((f'{chr(65 + len(rows) // 2)}  ·  {src}  ·  {lab}', own, theme, bg))
    sheet = Image.new('RGB', (W, len(rows) * (cell + 50)))
    for r, (label, own, theme, bg) in enumerate(rows):
        panel = Image.new('RGBA', (W, cell + 50), bg + (255,))
        ImageDraw.Draw(panel).text((pad, 8), label, font=font, fill=(128, 128, 128))
        for k, a in enumerate(items):
            p = (mac_icon(a) or resolve(a['icon'], own)) if own else resolve(a['icon'], own)
            if not p:
                continue
            ic = circle(load_any(p, 512), *THEMES[theme], size=cell)
            panel.alpha_composite(ic, (pad + k * (cell + pad), 34))
        sheet.paste(panel.convert('RGB'), (0, r * (cell + 50)))
    sheet.save(out)
    print('preview:', out)


def install():
    man = {'themes': list(THEMES), 'launchers': [], 'hicolor': []}
    icons = {}                       # icon name -> picture of the app's own logo
    for a in apps():
        mac = mac_icon(a)
        if a['icon'].startswith('/'):
            # icon given as a file: launcher copy that names it, plus a colour copy in hicolor for other themes
            nm = 'nothing-circle-' + re.sub(r'[^A-Za-z0-9_.-]', '-', a['id'])
            if not os.path.exists(a['icon']):
                continue
            icons[nm] = mac or a['icon']
            hp = os.path.join(ICONS, 'hicolor/256x256/apps', nm + '.png')
            os.makedirs(os.path.dirname(hp), exist_ok=True)
            im = load_any(a['icon'], 256)
            im.thumbnail((256, 256), Image.LANCZOS)
            im.save(hp)
            man['hicolor'].append(hp)
            dst = os.path.join(APPS_DIR, a['id'] + '.desktop')
            if os.path.realpath(a['file']) != os.path.realpath(dst):
                with open(a['file'], encoding='utf-8') as f:
                    text = f.read()
                text = re.sub(r'(?m)^Icon=.*$', f'Icon={nm}', text)
                with open(dst, 'w', encoding='utf-8') as f:
                    f.write('# dot-ui circle icons: local copy of ' + a['file'] + ' (only Icon= changed)\n' + text)
                man['launchers'].append({'file': dst, 'source': a['file']})
            continue
        p = mac or resolve(a['icon'], True)
        if p:
            icons[a['icon']] = p
    for t, (plate, ring, gamma) in THEMES.items():
        root = os.path.join(ICONS, t)
        shutil.rmtree(root, ignore_errors=True)
        out = os.path.join(root, 'apps/256')
        os.makedirs(out)
        for nm, p in icons.items():
            try:
                circle(load_any(p, 512), plate, ring, gamma).save(os.path.join(out, nm + '.png'))
            except Exception as e:
                print('skipped', nm, e)
        with open(os.path.join(root, 'index.theme'), 'w') as f:
            f.write(f'[Icon Theme]\nName={t}\nComment=App logos on a circle (dot-ui)\n'
                    'Inherits=WhiteSur-grey,hicolor\nDirectories=apps/256\n\n'
                    '[apps/256]\nSize=256\nContext=Applications\nMinSize=16\nMaxSize=512\nType=Scalable\n')
        os.system(f'gtk-update-icon-cache -q -f -t "{root}" 2>/dev/null')
        print(f'{t}: {len(icons)} app icons')
    os.system(f'gtk-update-icon-cache -q -f -t "{os.path.join(ICONS, "hicolor")}" 2>/dev/null')
    os.system(f'update-desktop-database -q "{APPS_DIR}" 2>/dev/null')
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    with open(MANIFEST, 'w') as f:
        json.dump(man, f, indent=2)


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
                if f.readline().startswith('# dot-ui circle icons'):
                    os.remove(l['file'])
        except FileNotFoundError:
            pass
    for p in man.get('hicolor', []):
        if os.path.basename(p).startswith('nothing-circle-') and os.path.exists(p):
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

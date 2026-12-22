#!/usr/bin/env python3
"""dot-ui login screen: a copy of Ubuntu's login-screen theme (Yaru) with your lock-screen picture behind it.

Builds ~/dot-ui/login-screen/build/dotui-gdm-theme.gresource. Needs no root and changes nothing on the
system; install.sh (run with pkexec) puts it in use, undo.sh puts Ubuntu's own back.
The picture and its blur/dim come from DOT-UI › Theme › Lock screen (~/.config/dot-ui/theme.json).
"""
import json, shutil, subprocess, sys
from pathlib import Path
from PIL import Image, ImageEnhance, ImageFilter, ImageOps

HOME = Path.home()
SRC = Path('/usr/share/gnome-shell/theme/Yaru/gnome-shell-theme.gresource')
OUT = HOME / 'dot-ui/login-screen/build'
PREFIX = '/org/gnome/shell/theme/'
PIC_RES = PREFIX + 'dotui-login.jpg'
BLUR = {'off': 0, 'soft': 3, 'strong': 8}          # pixels at 1920 wide, like the lock screen
DIM = {'light': 0.82, 'medium': 0.65, 'dark': 0.45}


def compiler():
    """glib-compile-resources: the system's, or Ubuntu's package unpacked into tools/ (nothing is installed)."""
    found = shutil.which('glib-compile-resources')
    if found:
        return found
    tools = HOME / 'dot-ui/login-screen/tools'
    exe = tools / 'root/usr/bin/glib-compile-resources'
    if not exe.exists():
        deb = tools / 'deb'
        deb.mkdir(parents=True, exist_ok=True)
        print('fetching glib-compile-resources from Ubuntu (apt-get download libgio-2.0-dev-bin, not installed)')
        subprocess.run(['apt-get', 'download', 'libgio-2.0-dev-bin'], cwd=deb, check=True)
        pkg = sorted(deb.glob('libgio-2.0-dev-bin_*.deb'))[-1]
        subprocess.run(['dpkg-deb', '-x', str(pkg), str(tools / 'root')], check=True)
    return str(exe)


def desktop_picture():
    """The wallpaper GNOME shows now (dark-mode one first), as a file path."""
    for key in ('picture-uri-dark', 'picture-uri'):
        uri = subprocess.run(['gsettings', 'get', 'org.gnome.desktop.background', key],
                             capture_output=True, text=True).stdout.strip().strip("'")
        if uri.startswith('file://'):
            from urllib.parse import unquote
            path = Path(unquote(uri[7:]))
            if path.is_file():
                return str(path)
    return str(HOME / '.config/background')


def picture(cfg):
    lk = cfg.get('lock') or {}
    p = lk.get('picture') if lk.get('background') == 'picture' else ''
    if not p or not Path(p).is_file():
        p = desktop_picture()
    return Path(p), BLUR.get(lk.get('blur'), 8), DIM.get(lk.get('dim'), 0.65)


def main():
    try:
        cfg = json.loads((HOME / '.config/dot-ui/theme.json').read_text())
    except (OSError, ValueError):
        cfg = {}
    pic, blur, dim = picture(cfg)
    if OUT.exists():
        shutil.rmtree(OUT)
    tree = OUT / 'tree'
    tree.mkdir(parents=True)
    files = subprocess.run(['gresource', 'list', str(SRC)], check=True, capture_output=True, text=True).stdout.split()
    for f in files:
        data = subprocess.run(['gresource', 'extract', str(SRC), f], check=True, capture_output=True).stdout
        dst = tree / f.lstrip('/')
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_bytes(data)
    # the picture, fitted to a 16:9 screen, blurred and dimmed like the lock screen
    im = ImageOps.fit(ImageOps.exif_transpose(Image.open(pic)).convert('RGB'), (1920, 1080), Image.LANCZOS)
    if blur:
        im = im.filter(ImageFilter.GaussianBlur(blur))
    im = ImageEnhance.Brightness(im).enhance(dim)
    jpg = tree / PIC_RES.lstrip('/')
    im.save(jpg, 'JPEG', quality=90)
    rule = ('\n/* dot-ui: lock-screen picture behind the login screen */\n'
            f'#lockDialogGroup {{ background-color: #000000; background-image: url("resource://{PIC_RES}");'
            ' background-size: cover; background-position: center; }\n')
    css = [f for f in files if f.endswith('.css') and 'high-contrast' not in f and 'pad-osd' not in f]
    for f in css:
        with open(tree / f.lstrip('/'), 'a') as fh:
            fh.write(rule)
    xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<gresources>', '  <gresource prefix="/">']
    xml += [f'    <file>{f.lstrip("/")}</file>' for f in files + [PIC_RES]]
    xml += ['  </gresource>', '</gresources>']
    (tree / 'theme.gresource.xml').write_text('\n'.join(xml) + '\n')
    target = OUT / 'dotui-gdm-theme.gresource'
    subprocess.run([compiler(), '--sourcedir', str(tree), '--target', str(target),
                    str(tree / 'theme.gresource.xml')], check=True)
    # check: every original file is in the new bundle, plus the picture
    new = set(subprocess.run(['gresource', 'list', str(target)], check=True, capture_output=True, text=True).stdout.split())
    missing = set(files) - new
    if missing or PIC_RES not in new:
        sys.exit(f'bundle incomplete: {sorted(missing)}')
    shutil.copy(jpg, OUT / 'preview.jpg')
    print(f'built {target} ({len(new)} files) from {pic}, blur {blur}, dim {dim}; css patched: {", ".join(css)}')


if __name__ == '__main__':
    main()

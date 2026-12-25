#!/bin/bash
# Re-collects every customization from THIS computer into ./files (run any time you change something).
# 2026-12-25: adds the Lumi Models choices (models.json) and saved LibreOffice theme kits (design-themes): both personal, so they stay in files/data (never on GitHub). The phone's address (phone.json) is never copied.
# 2026-12-23: adds dot-ui Phone (~/dot-ui/phone: calls + texts from Android/iPhone over Bluetooth; nothing from the phone is ever saved, so there is nothing personal to copy).
# 2026-12-22: adds the Theme page (accent colours, Glass UI), the custom lock screen (dot-lock@local), the login-screen
#   picture kit (~/dot-ui/login-screen) and the power-button setting; the icon skins and WhiteSur-grey icons are gone (stock Yaru icons).
# 2026-12-19: adds Studio (photo editor, ~/dot-ui/studio; its AI models in ~/models/studio are downloaded, not copied); Share (Android file sharing) is collected with the rest of dot-ui.
# 2026-12-17: adds Lumi for LibreOffice (~/dot-ui/office). 2026-12-16 backup: adds the notch, Ghost + Writing Tools, LibreOffice add-on, Share, Devices, Nothing-Circle icons, GPT-OSS launcher; Cartouche dropped (removed).
# Read-only on the system: it only copies files and reads settings.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
F="$HERE/files"
H="$HOME"
echo "Collecting customizations from $H into $F"
rm -rf "$F.new"; mkdir -p "$F.new"
N="$F.new"

copy() {  # copy SRC (relative to $HOME) into files/ DEST
    local src="$H/$1" dst="$N/$2"
    if [ -e "$src" ]; then mkdir -p "$(dirname "$dst")"; cp -a "$src" "$dst"; echo "  + $1"
    else echo "  - (missing) $1"; fi
}

echo "[themes, icons, cursor, fonts]"
copy .themes/Nothing-macOS                        themes/Nothing-macOS
copy .themes/Nothing-macOS-Light                  themes/Nothing-macOS-Light
copy .local/share/icons/WhiteSur-cursors          icons/WhiteSur-cursors
copy .local/share/fonts/nothing                   fonts/nothing
rm -f "$N/fonts/nothing/.uuid"

echo "[GTK window buttons + colours]"
for v in 3.0 4.0; do
    copy .config/gtk-$v/gtk.css                   gtk-$v/gtk.css
    copy .config/gtk-$v/settings.ini              gtk-$v/settings.ini
done

echo "[GNOME Shell extensions]"
for e in nothing-widgets@local nothing-display@local dot-ui@local dot-lock@local quick-pages@local user-theme@gnome-shell-extensions.gcampax.github.com; do
    copy .local/share/gnome-shell/extensions/$e   extensions/$e
done
find "$N/extensions" -name '__pycache__' -prune -exec rm -rf {} +

echo "[widget / display / GPU settings, glyphs]"
copy .config/nothing-widgets/config.json          config/nothing-widgets/config.json
# the package never carries where you live: no city, no auto-location, no personal glyph choice
python3 - "$N/config/nothing-widgets/config.json" <<'PY'
import json, sys
p = sys.argv[1]
c = json.load(open(p))
c.update(city='', weatherAutoLocation=False, glyph='')
import re
c['_help'] = re.sub(r'city: e\.g\. "[^"]*"', 'city: e.g. "London"', c.get('_help', ''))
json.dump(c, open(p, 'w'), indent=2)
PY
copy .config/nothing-widgets/display.json         config/nothing-widgets/display.json
copy .config/nothing-widgets/glyphs               config/nothing-widgets/glyphs
# glyphs of copyrighted characters stay on this computer, never in the package
rm -f "$N/config/nothing-widgets/glyphs/"{deadpool,shrek,spiderman,pacman-1,discord-spinner,steam-big-pic,dr-doom}.json
for j in gpu ghost notch mouse office-ai theme; do copy .config/dot-ui/$j.json config/dot-ui/$j.json; done
# Theme: the style and colour travel; the lock screen's own picture is a personal file, so the GitHub copy goes back to the desktop picture
if [ -f "$N/config/dot-ui/theme.json" ]; then
    python3 - "$N/config/dot-ui/theme.json" "${PUBLIC:-0}" "$H" <<'PY'
import json, sys
p, public, home = sys.argv[1], sys.argv[2] == '1', sys.argv[3]
t = json.load(open(p))
lk = t.setdefault('lock', {})
if public:
    lk.update(background='desktop', picture='', note='')
elif lk.get('picture', '').startswith(home):
    lk['picture'] = '/home/USER' + lk['picture'][len(home):]
json.dump(t, open(p, 'w'), indent=2)
PY
fi

echo "[wallpapers]"
copy .local/share/backgrounds                     backgrounds

echo "[DOT-UI suite: app, notch, Ghost, Writing Tools, LibreOffice add-on, Share, Devices, Studio, Phone, boot]"
mkdir -p "$N/dot-ui"
for d in app README.md reference boot dev notch ghost office libreoffice share studio phone devices icons login-screen previews backups; do
    copy dot-ui/$d dot-ui/$d
done
find "$N/dot-ui" -name '__pycache__' -prune -exec rm -rf {} +
# rebuildable or throwaway: Ghost's Python venv (its package list is kept instead), film scratch, LibreOffice test profiles
if [ -x "$H/dot-ui/ghost/.venv/bin/pip" ]; then
    "$H/dot-ui/ghost/.venv/bin/pip" freeze > "$N/dot-ui/ghost/requirements.txt" 2>/dev/null && echo "  + ghost/requirements.txt (venv package list)"
fi
# login-screen kit: build/ holds your picture, tools/ a downloaded Ubuntu package; make.py rebuilds both
rm -rf "$N/dot-ui/login-screen/build" "$N/dot-ui/login-screen/tools"
rm -rf "$N/dot-ui/ghost/.venv" "$N/dot-ui/dev/libreoffice/film-data" "$N/dot-ui/dev/libreoffice/film-out" \
       "$N/dot-ui/dev/office/film-data" "$N/dot-ui/dev/ytdlp"
# test screenshots and films are rebuilt by the tests: only the private backup keeps them (PUBLIC=1 drops them)
if [ "${PUBLIC:-0}" = 1 ]; then
    find "$N/dot-ui/dev" -type d \( -name '*-out' -o -name 'film-data' -o -name 'preview' -o -name '.lo-profile' \) -prune -exec rm -rf {} +
    rm -rf "$N/dot-ui/backups" "$N/dot-ui/previews"
    rm -rf "$N/dot-ui/icons"          # icon makers: not used since the icon skins were removed (private backup keeps them)
fi
find "$N/dot-ui/dev" -name '*.real' -delete
copy .local/share/applications/org.dotui.Suite.desktop applications/org.dotui.Suite.desktop
copy .local/share/applications/org.dotui.Studio.desktop applications/org.dotui.Studio.desktop
copy .local/bin/dotui-notch                       bin/dotui-notch

echo "[GPT-OSS launcher (llama.cpp itself and the model weights are not copied: rebuild/download)]"
copy llama.cpp/start-gpt-oss.sh                   llm/start-gpt-oss.sh
copy .local/share/applications/gpt-oss.desktop    llm/gpt-oss.desktop
( cd "$H/llama.cpp" 2>/dev/null && git rev-parse HEAD > "$N/llm/llama.cpp-commit" 2>/dev/null ) || true
copy llama.cpp/inspect_config.py                  llm/inspect_config.py
copy llama.cpp/inspect_model.py                   llm/inspect_model.py
# Ghost's voice input: whisper.cpp (build it again; models re-download) - keep which version it was
( cd "$H/whisper.cpp" 2>/dev/null && git rev-parse HEAD > "$N/llm/whisper.cpp-commit" 2>/dev/null && echo "  + whisper.cpp version" ) || true
ls "$H/whisper.cpp/models" 2>/dev/null | grep '^ggml-.*\.bin$' > "$N/llm/whisper-models.txt" || true
# the mouse remapper's user service + udev rule are kept in dot-ui/devices (the rule goes to /etc/udev/rules.d with pkexec)
cmp -s "$H/.config/systemd/user/dot-ui-mouse.service" "$N/dot-ui/devices/dot-ui-mouse.service" || echo "  ! dot-ui-mouse.service changed: copy it into ~/dot-ui/devices"
cmp -s /etc/udev/rules.d/70-dot-ui-mouse.rules "$N/dot-ui/devices/70-dot-ui-mouse.rules" || echo "  ! 70-dot-ui-mouse.rules changed: copy it into ~/dot-ui/devices"

echo "[personal data: Wellbeing history + limits (restored only with --with-data)]"
if [ -f "$H/.local/share/dot-ui/wellbeing.db" ]; then
    mkdir -p "$N/data"
    python3 -c "import sqlite3,sys; s=sqlite3.connect(sys.argv[1]); d=sqlite3.connect(sys.argv[2]); s.backup(d)" \
        "$H/.local/share/dot-ui/wellbeing.db" "$N/data/wellbeing.db" && echo "  + wellbeing.db (consistent snapshot)"
fi
mkdir -p "$N/data"
for j in todo notes tray; do copy .local/share/dot-ui/$j.json data/$j.json; done
copy .config/dot-ui/share.json               data/share.json
copy .config/dot-ui/models.json              data/models.json
copy .local/share/dot-ui/design-themes        data/design-themes

echo "[GNOME settings (dconf)]"
mkdir -p "$N/dconf"
dump() { dconf dump "$1" > "$N/dconf/$2.ini" && echo "  + $1"; }
dump /org/gnome/desktop/interface/        desktop-interface
dump /org/gnome/desktop/wm/preferences/   wm-preferences
dump /org/gnome/mutter/                   mutter
dump /org/gnome/shell/extensions/         shell-extensions
dump /org/gnome/settings-daemon/plugins/power/ power
# only the meaningful top-level shell keys (not app-grid order, versions…)
dconf dump /org/gnome/shell/ | python3 -c '
import sys
keep = ("enabled-extensions", "favorite-apps")
out, sec = ["[/]"], None
for line in sys.stdin:
    line = line.rstrip("\n")
    if line.startswith("["):
        sec = line
        continue
    if sec == "[/]" and line.split("=", 1)[0] in keep:
        out.append(line)
print("\n".join(out))' > "$N/dconf/shell.ini"; echo "  + /org/gnome/shell/ (extensions + dock favourites)"

echo "[app tweaks]"
python3 - "$N/app-tweaks.json" <<'PY'
import json, glob, os, sys
tweaks = {}
for p in glob.glob(os.path.expanduser('~/snap/code/*/.config/Code/User/settings.json')) + [os.path.expanduser('~/.config/Code/User/settings.json')]:
    try:
        v = json.load(open(p)).get('window.titleBarStyle')
    except Exception:
        continue
    if v:
        tweaks['vscode.window.titleBarStyle'] = v
json.dump(tweaks, open(sys.argv[1], 'w'), indent=1)
print('  + VS Code:', tweaks or 'none')
PY

# replace this computer's home folder with a placeholder: the package never carries a username
for f in config/nothing-widgets/config.json config/dot-ui/theme.json applications/org.dotui.Suite.desktop applications/org.dotui.Studio.desktop llm/gpt-oss.desktop dot-ui/devices/dot-ui-mouse.service; do
    [ -f "$N/$f" ] && sed -i "s#$H#/home/USER#g" "$N/$f"
done
echo /home/USER > "$N/SOURCE_HOME"
date -Iseconds > "$N/BACKUP_DATE"
gnome-shell --version 2>/dev/null > "$N/GNOME_VERSION" || true
( cd "$N" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS )
# the GitHub copy lists only files that are published (no names of personal or local-only files)
if [ "${PUBLIC:-0}" = 1 ] && git -C "$HERE" rev-parse --git-dir >/dev/null 2>&1; then
    python3 - "$N/SHA256SUMS" "$HERE" <<'PY'
import subprocess, sys
p, repo = sys.argv[1], sys.argv[2]
lines = open(p).read().splitlines()
paths = ['files/' + l.split('  ', 1)[1][2:] for l in lines]
# -z: names with accents or spaces come back exactly as given (without it git quotes them and they slip through)
ign = set(subprocess.run(['git', '-C', repo, 'check-ignore', '--no-index', '--stdin', '-z'], input='\0'.join(paths) + '\0',
                         capture_output=True, text=True).stdout.split('\0')) - {''}
keep = [l for l, q in zip(lines, paths) if q not in ign]
open(p, 'w').write('\n'.join(keep) + '\n')
print(f'  SHA256SUMS: {len(keep)} published files ({len(lines) - len(keep)} local-only left out)')
PY
fi
rm -rf "$F"; mv "$N" "$F"
du -sh "$F" | awk '{print "Done: " $1 " in files/"}'

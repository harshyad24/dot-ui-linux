#!/bin/bash
# Dev tool: record a scripted demo in a headless GNOME Shell with your real look.
#   demo.sh BODYFILE OUTDIR [TIMEOUT_SECONDS]
# Like ../harness.sh, but copies your settings (read-only dconf dump) into a private keyfile,
# enables the dock, and gives the body longer to run. Your live settings are never touched.
BODY="$1"; OUT="$2"; TMO="${3:-120}"
UUIDS="user-theme@gnome-shell-extensions.gcampax.github.com nothing-display@local dot-ui@local quick-pages@local nothing-widgets@local ${EXTRA_UUIDS:-}"
SYS="ubuntu-dock@ubuntu.com tiling-assistant@ubuntu.com"
case "$OUT" in /*) ;; *) echo "OUTDIR must be absolute"; exit 1;; esac
rm -rf "$OUT"; T=$(mktemp -d /tmp/dotui-demo.XXXX)
mkdir -p $T/{config,data/gnome-shell/extensions/dotuitest@local,run,cache,state} "$OUT"; chmod 700 $T/run
for u in $UUIDS; do cp -a ~/.local/share/gnome-shell/extensions/$u $T/data/gnome-shell/extensions/; done
cp -a ~/.themes $T/data/themes 2>/dev/null; ln -s ~/.local/share/icons $T/data/icons
mkdir -p $T/data/dot-ui $T/config/nothing-widgets $T/config/dot-ui
cp -a ~/.local/share/dot-ui/. $T/data/dot-ui/ 2>/dev/null
cp -a ~/.config/nothing-widgets/. $T/config/nothing-widgets/ 2>/dev/null
cp -a ~/.config/dot-ui/. $T/config/dot-ui/ 2>/dev/null
# public video: the photo widget shows Ubuntu's stock wallpapers, never your own pictures
python3 -c "import json,sys;p=sys.argv[1];c=json.load(open(p));c['photo']='/usr/share/backgrounds';json.dump(c,open(p,'w'),indent=2)" $T/config/nothing-widgets/config.json
# DEMO_PREP=script: neutral data for a public film, written into this private copy only
[ -n "${DEMO_PREP:-}" ] && python3 "$DEMO_PREP" "$T"
mkdir -p $T/data/applications; cp -a ~/.local/share/applications/. $T/data/applications/ 2>/dev/null
ln -s ~/.local/share/fonts $T/data/fonts 2>/dev/null
mkdir -p $T/config/wireplumber/wireplumber.conf.d; cp ~/dot-ui/dev/demo/wireplumber/*.conf $T/config/wireplumber/wireplumber.conf.d/
echo '{"uuid":"dotuitest@local","name":"t","description":"t","shell-version":["50"]}' > $T/data/gnome-shell/extensions/dotuitest@local/metadata.json
{ cat <<'J'
import GLib from 'gi://GLib'; import Gio from 'gi://Gio'; import Shell from 'gi://Shell';
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return false; }));
async function shot(path) {
  const f = Gio.File.new_for_path(path); const st = f.replace(null, false, 0, null);
  await new Shell.Screenshot().screenshot(false, st); st.close(null);
}
function log2(m) { GLib.file_set_contents(OUTDIR + '/log.txt', (globalThis.__l = (globalThis.__l || '') + m + '\n')); }
export default class { enable() { (async () => { try { await sleep(2500); await run(); } catch (e) { log2('ERR ' + e + '\n' + e.stack); } log2('DONE'); })(); } disable() {} }
J
echo "const OUTDIR = '$OUT'; const DEMO = '$HOME/dot-ui/dev/demo'; const TASKS_FILE = '${TASKS_FILE:-}';"
cat "$BODY"; } > $T/data/gnome-shell/extensions/dotuitest@local/extension.js
mkdir -p $T/config/glib-2.0/settings
list=$(for u in $UUIDS $SYS dotuitest@local; do printf "'%s'," $u; done)
# your settings, read-only, minus the shell section we override
dconf dump / | python3 -c "
import sys,re,os
out=[];sh=False;bg=False;pub=os.environ.get('DEMO_WALLPAPER','')
for l in sys.stdin.read().splitlines():
    if l.startswith('['): sh = l.strip()=='[org/gnome/shell]'; bg = l.strip() in ('[org/gnome/desktop/background]','[org/gnome/desktop/screensaver]')
    if sh and l.split('=')[0] in ('enabled-extensions','disable-user-extensions','disabled-extensions'): continue
    if pub and bg and l.split('=')[0] in ('picture-uri','picture-uri-dark','picture-options','primary-color'): continue
    out.append(l)
print('\n'.join(out))" > $T/config/glib-2.0/settings/keyfile
printf "\n[org/gnome/shell]\nenabled-extensions=[%s]\ndisable-user-extensions=false\nwelcome-dialog-last-shown-version='99'\n[org/gnome/desktop/interface]\nenable-hot-corners=false\n" "${list%,}" >> $T/config/glib-2.0/settings/keyfile
# public film: the repo's own wallpaper, never the one on this computer (it may be a personal or copyrighted picture)
if [ -n "${DEMO_WALLPAPER:-}" ]; then
  printf "[org/gnome/desktop/background]\npicture-uri='file://%s'\npicture-uri-dark='file://%s'\npicture-options='zoom'\n[org/gnome/desktop/screensaver]\npicture-uri='file://%s'\n" "$DEMO_WALLPAPER" "$DEMO_WALLPAPER" "$DEMO_WALLPAPER" >> $T/config/glib-2.0/settings/keyfile
fi
env -i ${DOTUI_CAM_DIR:+DOTUI_CAM_DIR=$DOTUI_CAM_DIR} ${DOTUI_TERM_IDLE_S:+DOTUI_TERM_IDLE_S=$DOTUI_TERM_IDLE_S} GDK_DEBUG=no-portals GTK_USE_PORTAL=0 HOME=$HOME PATH=$PATH USER=$USER XDG_CONFIG_HOME=$T/config XDG_DATA_HOME=$T/data XDG_RUNTIME_DIR=$T/run XDG_CACHE_HOME=$T/cache XDG_STATE_HOME=$T/state \
  XDG_DATA_DIRS=/usr/share/ubuntu:/usr/share/gnome:/usr/local/share:/usr/share:/var/lib/snapd/desktop:/var/lib/flatpak/exports/share:$HOME/.local/share/flatpak/exports/share GSETTINGS_BACKEND=keyfile \
  timeout $TMO dbus-run-session -- gnome-shell --headless --wayland --no-x11 --virtual-monitor 1920x1080 > "$OUT/shell.log" 2>&1 &
pid=$!
for i in $(seq 1 $TMO); do sleep 1; grep -q DONE "$OUT/log.txt" 2>/dev/null && break; done
sleep 1; kill $pid 2>/dev/null; wait $pid 2>/dev/null; sleep 1
# helper processes the body started (it lists their pids)
[ -f "$OUT/pids" ] && kill $(cat "$OUT/pids") 2>/dev/null; rm -rf $T
cat "$OUT/log.txt" 2>/dev/null

#!/bin/bash
# Records one part of the full tour:  tour/run.sh a-desktop [TIMEOUT]  -> tour/a-desktop-out/clip-*.mp4, shot-*.png
D=$(cd "$(dirname "$0")" && pwd); P="$1"; B=$(mktemp /tmp/tour-body.XXXX.js)
{ cat "$D/lib.js"; echo "const ONLY = '${ONLY:-}';"; cat "$D/$P.js"; } > "$B"
DEMO_WALLPAPER="${DEMO_WALLPAPER:-$HOME/.local/share/backgrounds/nothing-dots.svg}" DEMO_PREP=$D/../prep-public.py "${RUNNER:-$D/../demo.sh}" "$B" "$D/$P${ONLY:+-$ONLY}-out" "${2:-900}"
rm -f "$B"
# film apps run as user services: make sure none is left
O="$D/$P${ONLY:+-$ONLY}-out"; [ -f "$O/units" ] && for u in $(cat "$O/units"); do systemctl --user stop "$u" 2>/dev/null; done
true

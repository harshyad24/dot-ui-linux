#!/bin/bash
# dot-ui login screen: put the theme built by make.py in use (run with: pkexec bash install.sh).
# Ubuntu's own theme is untouched; this only adds an alternative and selects it. undo.sh goes back.
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)/build/dotui-gdm-theme.gresource"
DST=/usr/local/share/dot-ui/gdm-theme.gresource
LINK=/usr/share/gnome-shell/gdm-theme.gresource
[ -s "$SRC" ] || { echo "build it first: python3 make.py"; exit 1; }
gresource list "$SRC" | grep -q '/org/gnome/shell/theme/gdm.css' || { echo "bundle looks wrong, not installing"; exit 1; }
install -D -m 0644 "$SRC" "$DST"
update-alternatives --install "$LINK" gdm-theme.gresource "$DST" 5
update-alternatives --set gdm-theme.gresource "$DST"
echo "installed: the login screen shows your picture from the next time it appears"

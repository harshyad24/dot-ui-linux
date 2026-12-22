#!/bin/bash
# dot-ui login screen: back to Ubuntu's own login screen (run with: pkexec bash undo.sh).
# From a text console (Ctrl+Alt+F3) the same works with sudo: sudo bash ~/dot-ui/login-screen/undo.sh
set -uo pipefail
DST=/usr/local/share/dot-ui/gdm-theme.gresource
update-alternatives --remove gdm-theme.gresource "$DST" 2>/dev/null
update-alternatives --auto gdm-theme.gresource
rm -f "$DST"
echo "Ubuntu's own login screen is back"

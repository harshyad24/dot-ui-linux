#!/bin/bash
# dot-ui Phone: install the app and the service for this user (no password needed).
set -eu
H="$(cd "$(dirname "$0")" && pwd)"
install -Dm644 "$H/51-dot-ui-phone.conf" ~/.config/wireplumber/wireplumber.conf.d/51-dot-ui-phone.conf
install -Dm644 "$H/icons/org.dotui.Phone.svg" ~/.local/share/icons/hicolor/scalable/apps/org.dotui.Phone.svg
sed "s|@DIR@|$H|" "$H/org.dotui.Phone.desktop" > ~/.local/share/applications/org.dotui.Phone.desktop
install -Dm644 "$H/dot-ui-phone.service" ~/.config/systemd/user/dot-ui-phone.service
systemctl --user daemon-reload
systemctl --user restart wireplumber
systemctl --user enable --now dot-ui-phone.service
echo "dot-ui Phone installed: open Phone from the app menu"

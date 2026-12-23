#!/bin/bash
# dot-ui Phone: remove the app and the service (nothing synced is ever stored; --forget also removes the settings).
set -u
systemctl --user disable --now dot-ui-phone.service 2>/dev/null
rm -f ~/.config/systemd/user/dot-ui-phone.service ~/.local/share/applications/org.dotui.Phone.desktop \
      ~/.local/share/icons/hicolor/scalable/apps/org.dotui.Phone.svg ~/.config/wireplumber/wireplumber.conf.d/51-dot-ui-phone.conf
systemctl --user daemon-reload
systemctl --user restart wireplumber
if [ "${1:-}" = "--forget" ]; then
  rm -f ~/.config/dot-ui/phone.json ~/.cache/dot-ui/phone.log ~/.cache/dot-ui/phone.old.log
  echo "Phone settings and log deleted"
fi
echo "dot-ui Phone removed"

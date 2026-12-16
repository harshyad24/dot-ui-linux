#!/bin/bash
# Films Lumi for LibreOffice in the sandboxed shell with the real GPT-OSS + FLUX and a private LibreOffice profile.
#   ./office_film.sh  -> film-out/film.mp4, shots, log.txt   (nothing touches the real profile, Documents or Pictures)
set -e
D=$(cd "$(dirname "$0")" && pwd); DATA=$D/film-data; P=file://$DATA/profile
rm -rf "${DATA:?}"; mkdir -p "$DATA/home/Documents" "$DATA/home/Pictures"
soffice --headless --norestore -env:UserInstallation=$P --terminate_after_init >/dev/null 2>&1 || true
python3 - "$DATA/profile/user/registrymodifications.xcu" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
items = ('<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="ShowTipOfTheDay" oor:op="fuse"><value>false</value></prop></item>'
         '<item oor:path="/org.openoffice.Setup/Product"><prop oor:name="ooSetupLastVersion" oor:op="fuse"><value>99.0</value></prop></item>'
         '<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item>'
         '<item oor:path="/org.openoffice.Office.Impress/Misc"><prop oor:name="StartWithTemplate" oor:op="fuse"><value>false</value></prop></item>')
open(p, 'w').write(s.replace('</oor:items>', items + '</oor:items>'))
PY
~/dot-ui/dev/demo/demo.sh "$D/office-film.js" "$D/film-out" ${TMO:-2400}

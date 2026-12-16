#!/bin/bash
# A fresh, private LibreOffice profile + files folder for the film (nothing touches the real ones).
DATA=~/dot-ui/dev/office/film-data; P=file://$DATA/profile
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
echo profile ready

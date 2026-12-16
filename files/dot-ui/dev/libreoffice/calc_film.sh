#!/bin/bash
# Films Ghost's Calc formulas: builds the workbook + right answers (headless), then films the real LibreOffice
# and the real GPT-OSS in the sandboxed shell.  ./calc_film.sh  -> film-data/results.json, film-out/film.mp4
set -e
D=$(cd "$(dirname "$0")" && pwd); DATA=$D/film-data; P=file://$DATA/profile
rm -rf "$DATA"; mkdir -p "$DATA"
unopkg add --force --suppress-license -env:UserInstallation=$P ~/dot-ui/libreoffice/ghost-tools.oxt
ls -d $DATA/profile/user/uno_packages/cache/uno_packages/*/ghost-tools.oxt >/dev/null
soffice --headless --norestore -env:UserInstallation=$P --accept='pipe,name=ghostprep;urp;' & OP=$!
python3 "$D/calc_film_prep.py" "$DATA"
kill $OP; wait $OP 2>/dev/null || true
# no Tip of the Day / What's New in the film
python3 - "$DATA/profile/user/registrymodifications.xcu" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
items = ('<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="ShowTipOfTheDay" oor:op="fuse"><value>false</value></prop></item>'
         '<item oor:path="/org.openoffice.Setup/Product"><prop oor:name="ooSetupLastVersion" oor:op="fuse"><value>99.0</value></prop></item>'
         '<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item>')
open(p, 'w').write(s.replace('</oor:items>', items + '</oor:items>'))
PY
~/dot-ui/dev/demo/demo.sh "$D/calc-film.js" "$D/film-out" 1800

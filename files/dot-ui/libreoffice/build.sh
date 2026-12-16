#!/bin/sh
# builds ghost-tools.oxt next to this script
cd "$(dirname "$0")/ghost-tools" && rm -f ../ghost-tools.oxt && python3 -c "
import zipfile, os
with zipfile.ZipFile('../ghost-tools.oxt', 'w', zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk('.'):
        for f in files:
            if '__pycache__' not in root:
                p = os.path.join(root, f); z.write(p, os.path.relpath(p, '.'))
" && echo built ../ghost-tools.oxt

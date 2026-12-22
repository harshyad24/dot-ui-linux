#!/bin/bash
# The café film: a fresh private LibreOffice profile (office-prep.sh) + a copy of the imaginary café workbook.
D=$(cd "$(dirname "$0")" && pwd)
"$D/office-prep.sh" && cp ~/dot-ui/dev/office/calc-cases/data/cafe.ods ~/dot-ui/dev/office/film-data/home/Documents/cafe.ods && echo cafe ready

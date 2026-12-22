#!/bin/bash
# The design film: a fresh private LibreOffice profile (office-prep.sh) + the plain made-up café report and deck.
D=$(cd "$(dirname "$0")" && pwd)
"$D/office-prep.sh" && python3 ~/dot-ui/dev/office/design/make_film_docs.py ~/dot-ui/dev/office/film-data/home

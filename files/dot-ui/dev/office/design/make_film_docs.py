#!/usr/bin/env python3
"""For the design film: the made-up café report (.odt) and deck (.odp), plain (no styling yet), saved into the
film's private Documents folder.   python3 make_film_docs.py ~/dot-ui/dev/office/film-data/home"""
import os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
HOME = os.path.abspath(sys.argv[1])
os.environ['GHOST_LO_PIPE'] = 'lumi_design_filmdocs'
os.environ['GHOST_LO_TEST_ARGS'] = f'--headless -env:UserInstallation=file://{HERE}/.lo-profile'
os.environ['GHOST_FILES_HOME'] = HOME
sys.path[:0] = [os.path.expanduser('~/dot-ui/ghost'), os.path.expanduser('~/dot-ui/ghost/mcp')]
import uno
from com.sun.star.beans import PropertyValue
import office_server as O
import fixtures

pics = fixtures.pictures(os.path.join(HOME, 'Pictures', 'fixtures'))
for app, name in (('writer', 'Basil & Bean review.odt'), ('impress', 'Basil & Bean deck.odp')):
    key = fixtures.build(O, app, pics, os.path.join(HOME, 'Pictures', 'charts'))
    d = O._doc(key)
    dst = os.path.join(HOME, 'Documents', name)
    d.storeToURL(uno.systemPathToFileUrl(dst), (PropertyValue(Name='Overwrite', Value=True),))
    d.close(True)
    print('saved', dst, os.path.getsize(dst))
try:
    O._desktop().terminate()
except Exception:
    pass

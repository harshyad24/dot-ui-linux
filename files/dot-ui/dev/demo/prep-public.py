#!/usr/bin/env python3
"""Neutral data for a public film, written into the demo's private copy ($1 = the sandbox root). Never the real files."""
import json, os, sys, glob
T = sys.argv[1]
cfg = os.path.join(T, 'config/nothing-widgets/config.json')
c = json.load(open(cfg))
c.update(city='London', weatherAutoLocation=False, glyph='', photo='/usr/share/backgrounds')
json.dump(c, open(cfg, 'w'), indent=2)
d = os.path.join(T, 'data/dot-ui')
for f in glob.glob(os.path.join(d, 'wellbeing.db*')):
    os.remove(f)                                    # Screen Time starts empty: no real app history
json.dump({'items': [
    {'id': 'd1', 'text': 'Send the slides to the team', 'done': False, 'added': 0, 'doneAt': None},
    {'id': 'd2', 'text': 'Book a dentist appointment', 'done': False, 'added': 0, 'doneAt': None},
    {'id': 'd3', 'text': 'Water the plants', 'done': True, 'added': 0, 'doneAt': None}]}, open(os.path.join(d, 'todo.json'), 'w'))
json.dump({'items': []}, open(os.path.join(d, 'todo-archive.json'), 'w'))
json.dump({'pages': [{'text': 'Ideas for the weekend:\n- try the new bakery\n- finish the book'}], 'active': 0}, open(os.path.join(d, 'notes.json'), 'w'))
json.dump({'files': []}, open(os.path.join(d, 'tray.json'), 'w'))
for f in ('office-ai.json',):
    p = os.path.join(T, 'config/dot-ui', f)
    if os.path.exists(p):
        os.remove(p)
print('public demo data ready')

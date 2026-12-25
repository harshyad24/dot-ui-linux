"""Page types for theme kits: which of the five theme pages a slide (or a document part) uses.

  title     the front page: title and subtitle only
  section   intro / agenda / overview, or a divider with little text
  content   ordinary slides: title, points, pictures
  compare   two sides: "A vs B", before/after, pros/cons, or a table
  closing   thank you, questions, contact, next steps, a short summary

Shared by office_theme.py (the studio) and office_design_tools.py (LibreOffice). Plain Python, no UNO.
"""
import re

KINDS = ('title', 'section', 'content', 'compare', 'closing')
LABELS = {'title': 'Title page', 'section': 'Intro / section', 'content': 'Content', 'compare': 'Comparison',
          'closing': 'Closing'}

INTRO = re.compile(r'\b(agenda|overview|introduction|intro|about( us)?|contents|welcome|outline|background|who we are|'
                   r'our story|at a glance)\b', re.I)
CLOSE = re.compile(r'\b(thank( you|s)?|questions|q ?& ?a|contact( us)?|next steps?|conclusions?|wrap[- ]up|closing|'
                   r'key takeaways?|takeaways|call to action|let\'s talk|get in touch)\b', re.I)
COMP = re.compile(r'\b(vs\.?|versus|compar\w*|before (and|&) after|pros (and|&) cons|pros|cons|then (and|&) now|'
                  r'old (and|&) new|benchmark\w*|side by side|h1 (vs|and|&) h2|q[1-4] (vs|and|&) q[1-4]|year over year|'
                  r'month over month|trade-?offs?)\b', re.I)


def slide_kind(title, body, n, total, table=False, pics=0, title_slide=None):
    """n counts from 0. title_slide: True/False when the caller knows (a slide with a subtitle and no body)."""
    title, body = (title or '').strip(), (body or '').strip()
    if title_slide or (title_slide is None and n == 0 and not body and not table):
        return 'title'
    if table or COMP.search(title):
        return 'compare'
    short = len(body) <= 260 and body.count('\n') <= 4
    if CLOSE.search(title) and (n >= total - 2 or re.search(r'\b(thank|questions|contact)', title, re.I)) and short and not pics:
        return 'closing'
    if not pics and (not body or (n <= 2 and INTRO.search(title) and short)):
        return 'section'
    return 'content'


def deck_kinds(slides):
    """slides: [{'title', 'body', 'table', 'pics', 'title_slide'}] in order -> one kind each. A deck keeps at least
    one closing look: a last slide called "Summary"/"Next steps" with few points becomes the closing page."""
    total = len(slides)
    ks = [slide_kind(s.get('title'), s.get('body'), i, total, s.get('table'), s.get('pics', 0), s.get('title_slide'))
          for i, s in enumerate(slides)]
    if total >= 4 and 'closing' not in ks:
        s = slides[-1]
        if ks[-1] == 'content' and not s.get('pics') and not s.get('table') and len((s.get('body') or '')) <= 320 and \
                re.search(r'\b(summary|recap|next|outlook|future|roadmap|plan|ask)\b', s.get('title') or '', re.I):
            ks[-1] = 'closing'
    return ks

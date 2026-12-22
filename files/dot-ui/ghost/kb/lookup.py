"""Lumi's LibreOffice reference: look up the functions and notes that fit a request (BM25, no model, ~1 MB RAM).

Sources (all on this computer): calc_functions.json and fonts.json, made by build_kb.py from the installed
LibreOffice, and calc_notes.md, Lumi's own notes (Excel differences, formats, colours, fonts, recipes, tools)."""
import json, math, os, re

HERE = os.path.dirname(os.path.abspath(__file__))
_K = None


def _words(t):
    return [w for w in re.findall(r'[a-z0-9]+(?:\.[a-z0-9]+)*|₹', t.lower()) if len(w) > 1 or w == '₹']


def _load():
    global _K
    if _K:
        return _K
    docs = []
    try:
        fx = json.load(open(os.path.join(HERE, 'calc_functions.json')))
    except (OSError, ValueError):
        fx = {'functions': [], 'libreoffice': ''}
    names = {}
    for f in fx['functions']:
        sig = f"{f['name']}(" + '; '.join(a['name'] + ('?' if a['optional'] else '') for a in f['args']) + ')'
        text = f"{sig} — {f['about']} [{f['cat']}]"
        args = '; '.join(f"{a['name']}: {a['about']}" for a in f['args'][:6])
        docs.append({'id': f['name'], 'kind': 'function', 'text': text + (f'\n  {args}' if args else ''),
                     'bag': _words(f"{f['name']} {f['name']} {f['name'].replace('.', ' ')} {f['about']} {f['cat']}")})
        names[f['name']] = f
    try:
        notes = open(os.path.join(HERE, 'calc_notes.md')).read()
    except OSError:
        notes = ''
    for part in re.split(r'\n(?=## )', notes):
        if not part.startswith('## '):
            continue
        title, _, body = part[3:].partition('\n')
        keys = re.search(r'^keys:(.*)$', body, re.M)
        body = re.sub(r'^keys:.*\n?', '', body, flags=re.M).strip()
        kw = keys.group(1) if keys else ''
        docs.append({'id': title.strip(), 'kind': 'note', 'text': f'{title.strip()}\n{body}',
                     'bag': _words(f'{title} {title} {kw} {kw} {body}')})
    try:
        fonts = json.load(open(os.path.join(HERE, 'fonts.json')))
    except (OSError, ValueError):
        fonts = []
    n = len(docs)
    df = {}
    for d in docs:
        for w in set(d['bag']):
            df[w] = df.get(w, 0) + 1
    avg = sum(len(d['bag']) for d in docs) / max(1, n)
    _K = {'docs': docs, 'df': df, 'n': n, 'avg': avg, 'names': names, 'fonts': fonts, 'version': fx.get('libreoffice', '')}
    return _K


def search(query, k=6, kinds=None):
    """The k entries that best fit the query. A function named in the query (SUMIFS, XLOOKUP…) always comes first."""
    K = _load()
    q = _words(query)
    named = [w.upper() for w in re.findall(r'\b([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)*)\s*\(', query) + q if w.upper() in K['names']]
    scores = []
    for d in K['docs']:
        if kinds and d['kind'] not in kinds:
            continue
        tf, L, s = {}, len(d['bag']), 0.0
        for w in d['bag']:
            tf[w] = tf.get(w, 0) + 1
        for w in set(q):
            if w in tf:
                idf = math.log(1 + (K['n'] - K['df'][w] + 0.5) / (K['df'][w] + 0.5))
                s += idf * tf[w] * 2.2 / (tf[w] + 1.2 * (0.25 + 0.75 * L / K['avg']))
        if d['kind'] == 'function' and d['id'] in named:
            s += 50
        if d['kind'] == 'note':
            s *= 1.3                     # notes carry the how-to; functions the exact syntax
        if s > 0:
            scores.append((s, d))
    scores.sort(key=lambda x: -x[0])
    return [d for _, d in scores[:k]]


def context(query, notes=3, funcs=6, limit=3800):
    """Text for the model's prompt: the best notes for this request, then the exact syntax of the functions the
    request names or those notes use (and a strong extra match, if any)."""
    K = _load()
    ns = search(query, notes, kinds={'note'})
    named = [w.upper() for w in re.findall(r'[A-Za-z][A-Za-z0-9.]*', query) if w.upper() in K['names'] and len(w) > 2
             and w.upper() == w]                                     # SUMIFS, XLOOKUP written in capitals
    cited = []
    for d in ns:
        for w in re.findall(r'\b([A-Z][A-Z0-9]*(?:\.[A-Z0-9]+)*)\(', d['text']):
            if w in K['names'] and w not in cited:
                cited.append(w)
    qw = set(_words(query))                                          # "median", "rank": a function named in plain words
    top = [d['id'] for d in search(query, 5, kinds={'function'}) if d['id'].lower() in qw][:2]
    want = list(dict.fromkeys(named + top + cited))[:funcs + len(named)]
    out, n = [], 0
    for t in [d['text'] for d in ns] + ['Exact syntax in this LibreOffice:\n' + '\n'.join(
            '• ' + next(d['text'] for d in K['docs'] if d['kind'] == 'function' and d['id'] == w) for w in want)] * bool(want):
        if n + len(t) > limit:
            t = t[:max(0, limit - n)]
        out.append(t)
        n += len(t)
    return '\n\n'.join(x for x in out if x)


def function_names():
    return set(_load()['names'])


def fonts():
    return _load()['fonts']


def version():
    return _load()['version']


if __name__ == '__main__':
    import sys
    print(context(' '.join(sys.argv[1:]) or 'budget vs actual variance'))

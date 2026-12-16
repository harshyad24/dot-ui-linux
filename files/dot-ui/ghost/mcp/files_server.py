#!/usr/bin/env python3
"""MCP server: the user's files (Documents, Desktop, Downloads, Pictures, Music, Videos, Templates).

Find, list, read, create, edit text files, make folders, copy, move/rename, open in the right app or show in Files.
Rules: nothing outside those folders; never deletes; never overwrites (create/copy/move refuse if the target exists);
every edit of an existing file keeps a backup in ~/.local/share/dot-ui/ghost-backups first.
"""
import os, shutil, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mcplite import Server, ToolError

HOME = os.environ.get('GHOST_FILES_HOME') or os.path.expanduser('~')   # tests point this at a sandbox
ROOTS = [os.path.join(HOME, d) for d in ('Documents', 'Desktop', 'Downloads', 'Pictures', 'Music', 'Videos', 'Templates')]
BACKUPS = os.path.join(HOME, '.local/share') if os.environ.get('GHOST_FILES_HOME') else (os.environ.get('XDG_DATA_HOME') or os.path.join(HOME, '.local/share'))
BACKUPS = os.path.join(BACKUPS, 'dot-ui', 'ghost-backups')
TEXT_EXT = {'.txt', '.md', '.markdown', '.csv', '.tsv', '.json', '.log', '.ini', '.conf', '.yaml', '.yml', '.html', '.htm',
            '.css', '.js', '.py', '.sh', '.xml', '.tex', '.srt', '.rst', '.org', ''}
MAX_READ = 7000
srv = Server('ghost-files')
S, I = {'type': 'string'}, {'type': 'integer'}


def _inside(p):
    p = os.path.realpath(p)
    return any(p == r or p.startswith(r + os.sep) for r in ROOTS)


def _resolve(path, must_exist=True):
    """'shopping.txt', 'Documents/shopping.txt', '~/Desktop/x' or an absolute path -> a path inside the roots."""
    if not path or not str(path).strip():
        raise ToolError('No file name given.')
    p = os.path.expanduser(str(path).strip().strip('"\''))
    cands = []
    if os.path.isabs(p):
        cands = [p]
    else:
        first = p.split('/')[0].lower()
        for r in ROOTS:
            if os.path.basename(r).lower() == first:
                cands.append(os.path.join(r, *p.split('/')[1:]))
        cands += [os.path.join(r, p) for r in ROOTS]
    for c in cands:
        if os.path.exists(c) and _inside(c):
            return os.path.realpath(c)
    if must_exist:
        hits = _search(os.path.basename(p), exact=True) or _search(os.path.basename(p))
        if len(hits) == 1:
            return hits[0]
        if hits:
            raise ToolError('Several files match, say which one:\n' + '\n'.join(_short(h) for h in hits[:8]))
        raise ToolError(f'No file called "{path}" in Documents, Desktop, Downloads, Pictures, Music or Videos.')
    # a new path: in the folder it names ("Desktop/x.txt"), else in Documents
    if os.path.isabs(p):
        c = p
    else:
        parts = p.split('/')
        root = next((r for r in ROOTS if os.path.basename(r).lower() == parts[0].lower()), None)
        c = os.path.join(root, *parts[1:]) if root and len(parts) > 1 else (root or os.path.join(ROOTS[0], p))
    if not _inside(os.path.dirname(c)) and not _inside(c):
        raise ToolError('I can only work in Documents, Desktop, Downloads, Pictures, Music, Videos and Templates.')
    return c


def _short(p):
    return p.replace(HOME, '~', 1)


def _search(q, exact=False, limit=40):
    q = q.lower()
    hits = []
    for r in ROOTS:
        for d, dirs, files in os.walk(r):
            dirs[:] = [x for x in dirs if not x.startswith('.') and x not in ('node_modules', '__pycache__')]
            for n in files + dirs:
                if n.startswith('.'):
                    continue
                if (n.lower() == q) if exact else (q in n.lower()):
                    hits.append(os.path.join(d, n))
                    if len(hits) >= limit:
                        return hits
    return hits


def _backup(p):
    os.makedirs(BACKUPS, exist_ok=True)
    b = os.path.join(BACKUPS, time.strftime('%Y%m%d-%H%M%S-') + f'{time.time_ns() % 10**6:06d}-' + os.path.basename(p))
    shutil.copy2(p, b)
    return b


def _text_file(p):
    ext = os.path.splitext(p)[1].lower()
    if ext not in TEXT_EXT:
        raise ToolError(f'{os.path.basename(p)} is not a plain text file. For Word/Writer/Calc files use the office tools.')
    if os.path.getsize(p) > 2_000_000:
        raise ToolError('That file is too big to edit here.')


def _read(p):
    with open(p, encoding='utf-8', errors='replace') as f:
        return f.read()


def _write(p, text):
    tmp = p + '.ghost-tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        f.write(text)
    os.replace(tmp, p)


def _size(n):
    for u in ('B', 'KB', 'MB', 'GB'):
        if n < 1024:
            return f'{n:.0f} {u}'
        n /= 1024
    return f'{n:.1f} TB'


@srv.tool('Find files or folders by (part of) their name in Documents, Desktop, Downloads, Pictures, Music, Videos.',
          {'name': S}, ['name'])
def find_files(name):
    hits = _search(name)
    if not hits:
        return f'Nothing called "{name}" found.'
    hits.sort(key=lambda h: -os.path.getmtime(h))
    return '\n'.join(f'{_short(h)}{"/" if os.path.isdir(h) else ""}' for h in hits[:25])


@srv.tool('List what is in a folder (e.g. "Documents", "Downloads", "Documents/Work").', {'folder': S}, ['folder'])
def list_folder(folder):
    p = _resolve(folder)
    if not os.path.isdir(p):
        raise ToolError(f'{folder} is a file, not a folder.')
    items = sorted((n for n in os.listdir(p) if not n.startswith('.')), key=lambda n: -os.path.getmtime(os.path.join(p, n)))
    if not items:
        return f'{_short(p)} is empty.'
    out = []
    for n in items[:40]:
        q = os.path.join(p, n)
        out.append(f'{n}/' if os.path.isdir(q) else f'{n}  ({_size(os.path.getsize(q))}, {time.strftime("%d %b %H:%M", time.localtime(os.path.getmtime(q)))})')
    return f'{_short(p)} (newest first):\n' + '\n'.join(out) + (f'\n… and {len(items) - 40} more' if len(items) > 40 else '')


@srv.tool('Read a text file. Lines come numbered (the numbers are not part of the file). PDF files are read as text too.',
          {'path': S}, ['path'])
def read_file(path):
    p = _resolve(path)
    if os.path.isdir(p):
        return list_folder(path)
    if p.lower().endswith('.pdf'):
        try:
            t = subprocess.run(['pdftotext', '-layout', p, '-'], capture_output=True, text=True, timeout=30).stdout
        except FileNotFoundError:
            raise ToolError('Reading PDFs needs pdftotext (poppler-utils).')
        return f'{_short(p)} (PDF text):\n' + t[:MAX_READ] + ('\n… (cut)' if len(t) > MAX_READ else '')
    _text_file(p)
    lines = _read(p).split('\n')
    if len(lines) > 1 and lines[-1] == '':
        lines = lines[:-1]          # the newline that ends the file is not a line of its own
    body = '\n'.join(f'{i}: {l}' for i, l in enumerate(lines, 1))
    return f'{_short(p)} ({len(lines)} lines):\n' + body[:MAX_READ] + ('\n… (cut)' if len(body) > MAX_READ else '')


@srv.tool('Create a NEW text file (refuses if the name is taken). Path like "Documents/notes.txt"; default folder Documents.',
          {'path': S, 'text': S}, ['path', 'text'])
def create_file(path, text):
    p = _resolve(path, must_exist=False)
    if not os.path.splitext(p)[1]:
        p += '.txt'
    if os.path.exists(p):
        raise ToolError(f'{_short(p)} already exists; I never overwrite files. Pick another name or edit it instead.')
    os.makedirs(os.path.dirname(p), exist_ok=True)
    _write(p, text.rstrip('\n') + '\n')
    return f'Created {_short(p)}.'


@srv.tool('Add text at the end of an existing text file.', {'path': S, 'text': S}, ['path', 'text'])
def append_to_file(path, text):
    p = _resolve(path); _text_file(p)
    old = _read(p)
    _backup(p)
    _write(p, old + ('' if not old or old.endswith('\n') else '\n') + text.rstrip('\n') + '\n')
    return f'Added to {_short(p)}.'


@srv.tool('Replace lines first..last (1-based, inclusive) of a text file with new text. Use an empty text to remove '
          'those lines. To insert without replacing, use insert_lines.', {'path': S, 'first': I, 'last': I, 'text': S},
          ['path', 'first', 'last', 'text'])
def replace_lines(path, first, last, text):
    p = _resolve(path); _text_file(p)
    lines = _read(p).split('\n')
    first, last = int(first), int(last)
    if not (1 <= first <= last <= len(lines)):
        raise ToolError(f'The file has {len(lines)} lines; lines {first}-{last} do not exist.')
    _backup(p)
    lines[first - 1:last] = text.split('\n') if text != '' else []
    _write(p, '\n'.join(lines))
    return f'Changed lines {first}-{last} of {_short(p)}.'


@srv.tool('Insert text after line N of a text file (N = 0 inserts at the top).', {'path': S, 'after_line': I, 'text': S},
          ['path', 'after_line', 'text'])
def insert_lines(path, after_line, text):
    p = _resolve(path); _text_file(p)
    lines = _read(p).split('\n')
    n = max(0, min(int(after_line), len(lines)))
    _backup(p)
    lines[n:n] = text.split('\n')
    _write(p, '\n'.join(lines))
    return f'Inserted after line {n} of {_short(p)}.'


@srv.tool('Replace every occurrence of some exact text in a text file.', {'path': S, 'old': S, 'new': S}, ['path', 'old', 'new'])
def replace_text(path, old, new):
    p = _resolve(path); _text_file(p)
    t = _read(p)
    n = t.count(old)
    if not old or n == 0:
        raise ToolError(f'"{old}" is not in {_short(p)}.')
    _backup(p)
    _write(p, t.replace(old, new))
    return f'Replaced {n} occurrence{"s" * (n != 1)} in {_short(p)}.'


@srv.tool('Make a new folder.', {'path': S}, ['path'])
def make_folder(path):
    p = _resolve(path, must_exist=False)
    if os.path.exists(p):
        return f'{_short(p)} already exists.'
    os.makedirs(p)
    return f'Made {_short(p)}/.'


def _target(src, dest):
    d = _resolve(dest, must_exist=False)
    if os.path.isdir(d):
        d = os.path.join(d, os.path.basename(src))
    elif '/' not in dest.strip('/') and not os.path.isabs(os.path.expanduser(dest)):
        d = os.path.join(os.path.dirname(src), dest.strip())        # a bare new name: same folder (rename)
    if os.path.exists(d):
        raise ToolError(f'{_short(d)} already exists; I never overwrite files.')
    if not _inside(os.path.dirname(d)):
        raise ToolError('I can only work in Documents, Desktop, Downloads, Pictures, Music, Videos and Templates.')
    return d


@srv.tool('Copy a file or folder. dest = a folder ("Desktop") or a new name/path.', {'source': S, 'dest': S}, ['source', 'dest'])
def copy(source, dest):
    s = _resolve(source)
    d = _target(s, dest)
    (shutil.copytree if os.path.isdir(s) else shutil.copy2)(s, d)
    return f'Copied to {_short(d)}.'


@srv.tool('Move or rename a file or folder. dest = a folder ("Documents/Old") or a new name ("report-final.txt").',
          {'source': S, 'dest': S}, ['source', 'dest'])
def move(source, dest):
    s = _resolve(source)
    if s in ROOTS:
        raise ToolError('I will not move your main folders.')
    d = _target(s, dest)
    shutil.move(s, d)
    return f'Moved to {_short(d)}.'


@srv.tool('Open a file in its app (text files in Text Editor, .odt/.docx in LibreOffice, .drawio in draw.io, images in '
          'the image viewer), or a folder in Files. show_in_files=true opens Files with the item selected.',
          {'path': S, 'show_in_files': {'type': 'boolean'}}, ['path'])
def open_file(path, show_in_files=False):
    p = _resolve(path)
    if show_in_files:
        subprocess.Popen(['nautilus', '--select', p], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        return f'Showing {_short(p)} in Files.'
    subprocess.Popen(['gio', 'open', p], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return f'Opened {_short(p)}.'


@srv.tool('The most recently changed files (to find "the file I was just working on").', {'count': I})
def recent_files(count=10):
    hits = []
    for r in ROOTS:
        for d, dirs, files in os.walk(r):
            dirs[:] = [x for x in dirs if not x.startswith('.') and x not in ('node_modules', '__pycache__')]
            hits += [os.path.join(d, f) for f in files if not f.startswith('.')]
    hits.sort(key=lambda h: -os.path.getmtime(h))
    return '\n'.join(f'{_short(h)}  ({time.strftime("%d %b %H:%M", time.localtime(os.path.getmtime(h)))})' for h in hits[:max(1, min(int(count), 30))])


if __name__ == '__main__':
    srv.run()

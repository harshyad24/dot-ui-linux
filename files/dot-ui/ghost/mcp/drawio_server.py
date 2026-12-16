#!/usr/bin/env python3
"""MCP server: draw.io diagrams (.drawio files, opened in the draw.io app).

The model says WHAT is in the diagram (boxes and arrows); this server does the layout and writes draw.io's XML, so a
small model never has to write coordinates. New files never replace old ones; changing a file keeps a backup.
"""
import html, json, os, re, subprocess, sys, uuid
import xml.etree.ElementTree as ET
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mcplite import Server, ToolError
import files_server as F

srv = Server('ghost-drawio')
S = {'type': 'string'}
NODES = {'type': 'array', 'description': 'Boxes: [{"id": "a", "label": "Start", "shape": "start"}] or just ["Start", "Login"]. '
         'shape: box (default), start, end, decision, data, database, person, note, cloud.', 'items': {}}
EDGES = {'type': 'array', 'description': 'Arrows: [{"from": "a", "to": "b", "label": "yes"}] or ["Start -> Login"]. '
         'from/to may be ids or labels.', 'items': {}}
STYLE = {
    'box': 'rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;',
    'start': 'ellipse;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;',
    'end': 'ellipse;whiteSpace=wrap;html=1;fillColor=#f8cecc;strokeColor=#b85450;',
    'decision': 'rhombus;whiteSpace=wrap;html=1;fillColor=#fff2cc;strokeColor=#d6b656;',
    'data': 'shape=parallelogram;perimeter=parallelogramPerimeter;whiteSpace=wrap;html=1;fillColor=#e1d5e7;strokeColor=#9673a6;',
    'database': 'shape=cylinder3;whiteSpace=wrap;html=1;boundedLbl=1;size=12;fillColor=#f5f5f5;strokeColor=#666666;',
    'person': 'shape=umlActor;verticalLabelPosition=bottom;verticalAlign=top;html=1;',
    'note': 'shape=note;whiteSpace=wrap;html=1;size=14;fillColor=#fff2cc;strokeColor=#d6b656;',
    'cloud': 'ellipse;shape=cloud;whiteSpace=wrap;html=1;',
}
SIZE = {'decision': (140, 90), 'person': (40, 70), 'start': (120, 60), 'end': (120, 60), 'database': (100, 80)}
EDGE = 'edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;endArrow=block;'


def _norm(nodes, edges):
    """-> ordered list of {id,label,shape}, list of {from,to,label} with ids."""
    if isinstance(nodes, str):
        try:
            nodes = json.loads(nodes)
        except ValueError:
            nodes = [n.strip() for n in re.split(r'[,\n]', nodes) if n.strip()]
    if isinstance(edges, str):
        try:
            edges = json.loads(edges)
        except ValueError:
            edges = [e.strip() for e in re.split(r'[,\n;]', edges) if e.strip()]
    out, by = [], {}

    def add(label, nid=None, shape='box'):
        key = (nid or label).strip()
        if key.lower() in by:
            return by[key.lower()]
        n = {'id': nid or f'n{len(out) + 1}', 'label': label.strip(), 'shape': shape if shape in STYLE else 'box'}
        out.append(n)
        by[key.lower()] = n
        by[n['label'].lower()] = n
        by[n['id'].lower()] = n
        return n
    for n in nodes or []:
        if isinstance(n, dict):
            add(str(n.get('label') or n.get('id') or 'Box'), str(n['id']) if n.get('id') else None, str(n.get('shape') or 'box').lower())
        else:
            add(str(n))
    es = []
    for e in edges or []:
        if isinstance(e, dict):
            a, b, lab = str(e.get('from', '')), str(e.get('to', '')), str(e.get('label') or '')
        else:
            m = re.match(r'\s*(.+?)\s*-+>\s*(?:\[(.*?)\]\s*)?(.+?)\s*$', str(e))
            if not m:
                continue
            a, lab, b = m[1], m[2] or '', m[3]
        if not a or not b:
            continue
        es.append({'from': add(a)['id'], 'to': add(b)['id'], 'label': lab})
    if not out:
        raise ToolError('The diagram needs at least one box.')
    return out, es


def _back_edges(ids, edges):
    """Arrows that loop back (to a box already on the current path): ignored for layering, drawn around the side."""
    out = {i: [e for e in edges if e['from'] == i] for i in ids}
    state, back = {}, set()
    def visit(i):
        state[i] = 1
        for e in out.get(i, []):
            t = e['to']
            if state.get(t) == 1:
                back.add(id(e))
            elif t not in state:
                visit(t)
        state[i] = 2
    targets = {e['to'] for e in edges}
    for i in [i for i in ids if i not in targets] + ids:      # roots first
        if i not in state:
            visit(i)
    return back


def _layout(nodes, edges, direction='down'):
    ids = [n['id'] for n in nodes]
    back = _back_edges(ids, edges)
    fwd = [e for e in edges if id(e) not in back and e['from'] != e['to']]
    level = {i: 0 for i in ids}
    for _ in range(len(ids)):                   # longest path over the forward arrows
        moved = False
        for e in fwd:
            if level[e['to']] < level[e['from']] + 1:
                level[e['to']] = level[e['from']] + 1
                moved = True
        if not moved:
            break
    rows = {}
    for i in ids:
        rows.setdefault(level[i], []).append(i)
    pos = {}
    gap_main, gap_cross = 130, 200
    for lv, row in rows.items():
        for k, i in enumerate(row):
            off = (k - (len(row) - 1) / 2) * gap_cross
            pos[i] = (400 + off, 40 + lv * gap_main) if direction != 'right' else (40 + lv * 220, 300 + off * 0.65)
    return pos, back


def _xml(nodes, edges, layout, name, direction='down'):
    pos, back = layout
    root = ET.Element('mxfile', host='ghost')
    diag = ET.SubElement(root, 'diagram', id=uuid.uuid4().hex[:12], name=name[:40] or 'Page-1')
    model = ET.SubElement(diag, 'mxGraphModel', dx='1200', dy='800', grid='1', gridSize='10', guides='1', tooltips='1',
                          connect='1', arrows='1', fold='1', page='1', pageScale='1', pageWidth='1100', pageHeight='850')
    r = ET.SubElement(model, 'root')
    ET.SubElement(r, 'mxCell', id='0')
    ET.SubElement(r, 'mxCell', id='1', parent='0')
    for n in nodes:
        w, h = SIZE.get(n['shape'], (140, 60))
        x, y = pos[n['id']]
        c = ET.SubElement(r, 'mxCell', id=n['id'], value=html.escape(n['label']), style=STYLE[n['shape']], vertex='1', parent='1')
        ET.SubElement(c, 'mxGeometry', x=str(int(x - w / 2)), y=str(int(y)), width=str(w), height=str(h), **{'as': 'geometry'})
    for k, e in enumerate(edges, 1):
        side = ('exitX=1;exitY=0.5;exitDx=0;exitDy=0;entryX=1;entryY=0.5;entryDx=0;entryDy=0;' if direction != 'right' else
                'exitX=0.5;exitY=1;exitDx=0;exitDy=0;entryX=0.5;entryY=1;entryDx=0;entryDy=0;') if id(e) in back else ''
        c = ET.SubElement(r, 'mxCell', id=f'e{k}_{uuid.uuid4().hex[:4]}', value=html.escape(e['label']), style=EDGE + side, edge='1',
                          parent='1', source=e['from'], target=e['to'])
        ET.SubElement(c, 'mxGeometry', relative='1', **{'as': 'geometry'})
    ET.indent(root)
    return ET.tostring(root, encoding='unicode')


def _parse(p):
    try:
        tree = ET.parse(p)
    except ET.ParseError:
        raise ToolError('That file is not a draw.io file I can read.')
    model = tree.find('.//mxGraphModel')
    if model is None:
        raise ToolError('That diagram is saved compressed. In draw.io: File > Properties > untick Compressed, save, and ask again.')
    return tree, model.find('root')


def _open(p):
    subprocess.Popen(['drawio', p], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


@srv.tool('Make a NEW draw.io diagram (flowchart, process, architecture, org chart, mind map) and open it in draw.io. '
          'Give the boxes and the arrows; layout is automatic. direction: down (default) or right.',
          {'name': S, 'nodes': NODES, 'edges': EDGES, 'direction': {'type': 'string', 'enum': ['down', 'right']}, 'open': {'type': 'boolean'}},
          ['name'])
def diagram_create(name, nodes=None, edges=None, direction='down', **kw):
    show = kw.get('open', True)
    ns, es = _norm(nodes, edges)
    path = name if name.lower().endswith('.drawio') else name + '.drawio'
    p = F._resolve(path, must_exist=False)
    if os.path.exists(p):
        raise ToolError(f'{F._short(p)} already exists; I never overwrite files. Use diagram_add to change it, or pick another name.')
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8') as f:
        f.write(_xml(ns, es, _layout(ns, es, direction), os.path.splitext(os.path.basename(p))[0], direction))
    if show:
        _open(p)
    return f'Made {F._short(p)} with {len(ns)} boxes and {len(es)} arrows' + (' and opened it in draw.io.' if show else '.')


@srv.tool('Read a draw.io diagram: its boxes and arrows.', {'path': S}, ['path'])
def diagram_read(path):
    p = F._resolve(path if path.lower().endswith('.drawio') or os.path.exists(path) else path + '.drawio')
    _, r = _parse(p)
    labels = {c.get('id'): html.unescape(re.sub('<[^>]+>', ' ', c.get('value') or '')).strip() for c in r if c.get('vertex') == '1'}
    edges = [f'{labels.get(c.get("source"), "?")} -> {labels.get(c.get("target"), "?")}' + (f' [{c.get("value")}]' if c.get('value') else '')
             for c in r if c.get('edge') == '1']
    return f'{F._short(p)}\nBoxes: ' + ', '.join(v or '(empty)' for v in labels.values()) + '\nArrows:\n' + ('\n'.join(edges) or '(none)')


@srv.tool('Add boxes and/or arrows to an existing draw.io diagram (arrows may connect to boxes already in it, by label). '
          'Also renames: rename = {"old label": "new label"}.',
          {'path': S, 'nodes': NODES, 'edges': EDGES, 'rename': {'type': 'object'}}, ['path'])
def diagram_add(path, nodes=None, edges=None, rename=None):
    p = F._resolve(path if path.lower().endswith('.drawio') else path + '.drawio')
    tree, r = _parse(p)
    F._backup(p)
    cells = {c.get('id'): c for c in r}
    verts = [c for c in r if c.get('vertex') == '1']
    by = {}
    for c in verts:
        by[html.unescape(re.sub('<[^>]+>', ' ', c.get('value') or '')).strip().lower()] = c.get('id')
        by[c.get('id').lower()] = c.get('id')
    changed = 0
    for old, new in (rename or {}).items():
        cid = by.get(str(old).lower())
        if cid:
            cells[cid].set('value', html.escape(str(new))); changed += 1
    ns, es = _norm(nodes or [], edges or []) if (nodes or edges) else ([], [])
    geo = lambda c: c.find('mxGeometry')
    maxy = max([float(geo(c).get('y', 0)) + float(geo(c).get('height', 60)) for c in verts] or [0])
    added = 0
    idmap = {}
    for n in ns:
        if n['label'].lower() in by:
            idmap[n['id']] = by[n['label'].lower()]
            continue
        nid = f'g{uuid.uuid4().hex[:6]}'
        idmap[n['id']] = nid
        # under the box it hangs from, else below everything
        parent = next((idmap.get(e['from']) or by.get(e['from'].lower()) for e in es if e['to'] == n['id']), None)
        w, h = SIZE.get(n['shape'], (140, 60))
        if parent and parent in cells and geo(cells[parent]) is not None:
            pg = geo(cells[parent])
            x = float(pg.get('x', 0)) + float(pg.get('width', 140)) / 2 - w / 2 + added * 30
            y = float(pg.get('y', 0)) + float(pg.get('height', 60)) + 70
        else:
            x, y = 330 + added * 170, maxy + 70
        c = ET.SubElement(r, 'mxCell', id=nid, value=html.escape(n['label']), style=STYLE[n['shape']], vertex='1', parent='1')
        ET.SubElement(c, 'mxGeometry', x=str(int(x)), y=str(int(y)), width=str(w), height=str(h), **{'as': 'geometry'})
        cells[nid] = c
        by[n['label'].lower()] = nid
        added += 1
    for e in es:
        a = idmap.get(e['from']) or by.get(e['from'].lower())
        b = idmap.get(e['to']) or by.get(e['to'].lower())
        if not a or not b:
            continue
        c = ET.SubElement(r, 'mxCell', id=f'e{uuid.uuid4().hex[:8]}', value=html.escape(e['label']), style=EDGE, edge='1', parent='1', source=a, target=b)
        ET.SubElement(c, 'mxGeometry', relative='1', **{'as': 'geometry'})
    ET.indent(tree.getroot())
    tree.write(p, encoding='unicode')
    return f'Updated {F._short(p)}: {added} boxes added, {len(es)} arrows added, {changed} renamed. Reopen it in draw.io to see the change.'


@srv.tool('Export a draw.io diagram to an image or PDF next to it (format png, svg or pdf).',
          {'path': S, 'format': {'type': 'string', 'enum': ['png', 'svg', 'pdf']}}, ['path'])
def diagram_export(path, format='png'):
    p = F._resolve(path if path.lower().endswith('.drawio') else path + '.drawio')
    out = os.path.splitext(p)[0] + '.' + format
    if os.path.exists(out):
        raise ToolError(f'{F._short(out)} already exists; I never overwrite files.')
    r = subprocess.run(['drawio', '-x', '-f', format, '-o', out, p], capture_output=True, text=True, timeout=120)
    if not os.path.exists(out):
        raise ToolError('draw.io could not export it: ' + (r.stderr.strip().splitlines() or ['unknown error'])[-1])
    return f'Exported {F._short(out)}.'


if __name__ == '__main__':
    srv.run()

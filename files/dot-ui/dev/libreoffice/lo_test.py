# Drives a headless LibreOffice (own profile) through the Ghost add-on, against stub_ghost.py.
import sys
import time

import uno
from com.sun.star.beans import PropertyValue

OUT = sys.argv[1]
res = []


def ok(cond, what):
    res.append(f"{'PASS' if cond else 'FAIL'} {what}")
    print(res[-1], flush=True)


def connect():
    local = uno.getComponentContext()
    resolver = local.ServiceManager.createInstanceWithContext('com.sun.star.bridge.UnoUrlResolver', local)
    for _ in range(60):
        try:
            return resolver.resolve('uno:pipe,name=ghosttest;urp;StarOffice.ComponentContext')
        except Exception:
            time.sleep(0.5)
    raise SystemExit('no office')


ctx = connect()
smgr = ctx.ServiceManager
desktop = smgr.createInstanceWithContext('com.sun.star.frame.Desktop', ctx)
dh = smgr.createInstanceWithContext('com.sun.star.frame.DispatchHelper', ctx)


def run(doc, cmd, check, secs=8):
    frame = doc.getCurrentController().getFrame()
    frame.activate()
    dh.executeDispatch(frame, f'service:org.dotui.ghost.Tools?{cmd}', '', 0, ())
    t0 = time.time()
    while time.time() - t0 < secs:
        try:
            if check():
                return True
        except Exception:
            pass
        time.sleep(0.25)
    return False


def load(kind):
    return desktop.loadComponentFromURL(f'private:factory/{kind}', '_blank', 0, ())


# ---------------- Writer
doc = load('swriter')
text = doc.getText()
text.setString('')
c = text.createTextCursor()
text.insertString(c, 'First line stays as it is.', False)
from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK  # noqa: E402
text.insertControlCharacter(c, PARAGRAPH_BREAK, False)
text.insertString(c, 'I will recieve teh parcel and jump over it.', False)
# make "parcel" bold, to see formatting survive
f = text.createEnumeration()
f.nextElement()
p2 = f.nextElement()
pc = text.createTextCursorByRange(p2.getStart())
pc.goRight(len('I will recieve teh '), False)
pc.goRight(len('parcel'), True)
pc.CharWeight = 150.0
# select the second paragraph
vc = doc.getCurrentController().getViewCursor()
sel = text.createTextCursorByRange(p2.getStart())
sel.gotoEndOfParagraph(True)
doc.getCurrentController().select(sel)
ok(run(doc, 'proofread', lambda: doc.getRedlines().getCount() > 0), 'Writer proofread applied')
paras = doc.getText().getString().split('\n')
ok(paras[0] == 'First line stays as it is.', f'other paragraph untouched: {paras[0]!r}')
ok(doc.getRedlines().getCount() >= 3, f'fixes are tracked changes (underlined): {doc.getRedlines().getCount()} redlines')
ok(not doc.RecordChanges, 'change tracking switched back off afterwards')
# is "parcel" still bold?
en = doc.getText().createEnumeration()
en.nextElement()
p2 = en.nextElement()
bold = [pp.getString() for pp in p2.createEnumeration() if pp.CharWeight > 100]
ok(any('parcel' in b for b in bold), f'formatting kept (bold: {bold})')
# accept all and undo as one step
doc.getRedlines()
um = doc.getUndoManager()
ok(um.isUndoPossible() and 'Lumi' in um.getCurrentUndoActionTitle(), f'one undo step: {um.getCurrentUndoActionTitle()!r}')

# a second tool on text with unaccepted changes is refused (it would send old and new words)
doc.getCurrentController().select(sel)
run(doc, 'rewrite', lambda: False, secs=2)
ok(not any('"clearer"' in l for l in open(OUT + '.stub').read().splitlines()), 'refuses to rewrite text with pending marked changes')
# accept them all, as you would from Edit > Track Changes
dh.executeDispatch(doc.getCurrentController().getFrame(), '.uno:AcceptAllTrackedChanges', '', 0, ())
time.sleep(0.5)
ok('I will receive the parcel and jumps over it.' in doc.getText().getString(), f'after accepting: {doc.getText().getString().split(chr(10))[1]!r}')
# describe your change (preset instruction, no dialog)
sel = doc.getText().createTextCursorByRange(p2.getStart())
sel.gotoEndOfParagraph(True)
doc.getCurrentController().select(sel)
ok(run(doc, 'describe|shout it', lambda: 'PARCEL' in doc.getText().getString()), 'Describe your change applied')

# list: cursor in a paragraph, no selection
doc2 = load('swriter')
t2 = doc2.getText()
t2.setString('We need apples, pears and plums.')
doc2.getCurrentController().getViewCursor().gotoStart(False)
ok(run(doc2, 'list', lambda: doc2.getText().getString().count('\n') >= 2), 'Make a list from the cursor paragraph')
en = doc2.getText().createEnumeration()
items = []
while en.hasMoreElements():
    p = en.nextElement()
    items.append((p.getString(), p.NumberingStyleName))
ok(len(items) == 3 and all(s and n for s, n in items) and not any(s.startswith('-') for s, _ in items), f'real bullets: {items}')

# table
doc3 = load('swriter')
doc3.getText().setString('Ann is 30 and Bob is 25.')
s3 = doc3.getText().createTextCursor()
s3.gotoEnd(True)
doc3.getCurrentController().select(s3)
ok(run(doc3, 'table', lambda: doc3.getTextTables().getCount() == 1), 'Make a table')
if doc3.getTextTables().getCount():
    tb = doc3.getTextTables().getByIndex(0)
    ok(tb.getCellByName('A1').getString() == 'Name' and tb.getCellByName('B3').getString() == '25', 'table cells filled')

# write for me (at the cursor)
doc4 = load('swriter')
doc4.getText().setString('Intro. ')
doc4.getCurrentController().getViewCursor().gotoEnd(False)
ok(run(doc4, 'write|a line', lambda: 'Written by Ghost.' in doc4.getText().getString()), 'Write for me inserts at the cursor')

# ---------------- Calc
cdoc = load('scalc')
sh = cdoc.getSheets().getByIndex(0)


def cell(n):
    return sh.getCellByPosition(ord(n[0]) - 65, int(n[1:]) - 1)


cell('A1').setString('Item')
cell('B1').setString('Price')
for i, (a, b) in enumerate([('teh apple', 1), ('pear', 2), ('plum', 3)], start=2):
    cell(f'A{i}').setString(a)
    cell(f'B{i}').setValue(b)
cdoc.getCurrentController().select(sh.getCellRangeByName('A2:B4'))
ok(run(cdoc, 'proofread', lambda: cell('A2').getString() == 'the apple'), 'Calc proofread on text cells')
ok(cell('B2').getValue() == 1, 'numbers left alone')
cdoc.getCurrentController().select(cell('B6'))
ok(run(cdoc, 'formula|total price', lambda: cell('B6').getFormula() == '=SUM(B2:B4)'), 'Formula from words')
ok(cell('B6').getValue() == 6, f'formula works: {cell("B6").getValue()}')
# several arguments: LibreOffice wants ';' (Excel-style ',' would be Err:508)
cdoc.getCurrentController().select(cell('B7'))
run(cdoc, 'formula|total for pear', lambda: cell('B7').getFormula().startswith('='))
ok(cell('B7').getError() == 0 and cell('B7').getValue() == 2, f'SUMIF with commas works: {cell("B7").getFormula()} = {cell("B7").getValue()} err {cell("B7").getError()}')
cdoc.getCurrentController().select(cell('B8'))
run(cdoc, 'formula|size word', lambda: cell('B8').getFormula().startswith('='))
ok(cell('B8').getError() == 0 and cell('B8').getString() == 'one', f'nested IF, comma inside quotes kept: {cell("B8").getFormula()} -> {cell("B8").getString()!r}')
cdoc.getCurrentController().select(cell('B9'))
run(cdoc, 'formula|array sum', lambda: cell('B9').getFormula().startswith('='))
ok(cell('B9').getError() == 0 and cell('B9').getValue() == 10, f'array constant: {cell("B9").getFormula()} = {cell("B9").getValue()}')

# ---------------- Impress
idoc = load('simpress')
page = idoc.getDrawPages().getByIndex(0)
shape = None
for i in range(page.getCount()):
    s = page.getByIndex(i)
    if s.supportsService('com.sun.star.drawing.Text'):
        s.setString('I will recieve teh fruit.' if shape is None else 'Fruit')
        shape = shape or s
idoc.getCurrentController().select(shape)
ok(run(idoc, 'proofread', lambda: 'receive the fruit' in shape.getString()), 'Impress proofread in the text box')
np = idoc.getDrawPages().getByIndex(0).getNotesPage()
ok(run(idoc, 'notes', lambda: any(hasattr(np.getByIndex(i), 'getString') and np.getByIndex(i).getString().startswith('Welcome')
                                   for i in range(np.getCount()))), 'Speaker notes written')

open(OUT, 'w').write('\n'.join(res) + '\n')
for d in desktop.getComponents():
    pass
try:
    desktop.terminate()
except Exception:
    pass

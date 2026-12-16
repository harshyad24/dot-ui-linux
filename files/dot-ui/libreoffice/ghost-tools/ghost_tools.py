# Ghost Writing Tools for LibreOffice (Writer, Calc, Impress).
#
# The Ghost menu and toolbar call trigger("<command>") on this component. It takes exactly what you selected
# (Writer: the selection, or the paragraph the cursor is in; Calc: the selected cells; Impress: the selected
# text boxes, or the slide), sends it to Ghost (GPT-OSS on this laptop, through ~/dot-ui/libreoffice/ghost_bridge.py
# and D-Bus) on a background thread, and writes the answer back on LibreOffice's own thread.
#
#   Proofread, Improve      -> tracked changes in Writer/Calc (underlined; accept or reject each one)
#   other edits             -> only the words that changed are replaced (formatting kept), one undo step
#   Summary, Key points,
#   Explain formula         -> a small window with Insert below / Copy
#   Formula from words      -> the formula in the active cell; Speaker notes -> the slide's notes
#
# Nothing leaves the laptop. Nothing is written until the model has answered.

import difflib
import json
import os
import re
import subprocess
import threading
import time
import traceback

import uno
import unohelper
from com.sun.star.awt import XCallback
from com.sun.star.datatransfer import XTransferable, DataFlavor
from com.sun.star.task import XJobExecutor

BRIDGE = os.path.expanduser('~/dot-ui/libreoffice/ghost_bridge.py')
LOG = os.path.expanduser('~/.cache/dot-ui/ghost-libreoffice.log')


def log(msg):
    try:
        os.makedirs(os.path.dirname(LOG), exist_ok=True)
        with open(LOG, 'a') as f:
            f.write(time.strftime('%F %T ') + msg + '\n')
    except OSError:
        pass
IMPL = 'org.dotui.ghost.Tools'

# command -> (daemon job, style, label, kind)   kind: review | edit | read | special
COMMANDS = {
    'proofread': ('grammar', '', 'Proofread', 'review'),
    'improve': ('improve', '', 'Improve', 'review'),
    'rewrite': ('clearer', '', 'Rewrite', 'edit'),
    'friendly': ('tone', 'friendly', 'Friendly', 'edit'),
    'professional': ('tone', 'professional', 'Professional', 'edit'),
    'concise': ('shorter', '', 'Concise', 'edit'),
    'expand': ('expand', '', 'Expand', 'edit'),
    'list': ('bullets', '', 'Make a list', 'edit'),
    'table': ('table', '', 'Make a table', 'edit'),
    'summary': ('summary', '', 'Summary', 'read'),
    'keypoints': ('keypoints', '', 'Key points', 'read'),
    'describe': ('instruct', '', 'Your change', 'edit'),
    'write': ('write', '', 'Write for me', 'special'),
    'formula': ('formula', '', 'Formula', 'special'),
    'explainformula': ('explain', '', 'Explain formula', 'read'),
    'notes': ('notes', '', 'Speaker notes', 'special'),
}
TOKEN = re.compile(r"\s+|[\w'’]+|[^\s\w]", re.U)
BUSY = threading.Lock()


def tokens(s):
    return TOKEN.findall(s)


def changes(old, new):
    """[(start, end, replacement)] in old's characters, word by word; spacing-only fixes included."""
    a, b = tokens(old), tokens(new)
    pos, acc = [], 0
    for t in a:
        pos.append(acc)
        acc += len(t)
    pos.append(acc)
    out = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op != 'equal':
            out.append((pos[i1], pos[i2], ''.join(b[j1:j2])))
    return out


class _Later(unohelper.Base, XCallback):
    def __init__(self, fn):
        self.fn = fn

    def notify(self, _data):
        self.fn()


class _Text(unohelper.Base, XTransferable):
    def __init__(self, text):
        self.text = text

    def _flavor(self):
        f = DataFlavor()
        f.MimeType = 'text/plain;charset=utf-16'
        f.HumanPresentableName = 'Unicode-Text'
        f.DataType = uno.getTypeByName('string')
        return f

    def getTransferData(self, _flavor):
        return self.text

    def getTransferDataFlavors(self):
        return (self._flavor(),)

    def isDataFlavorSupported(self, flavor):
        return flavor.MimeType.startswith('text/plain')


class Tools(unohelper.Base, XJobExecutor):
    def __init__(self, ctx):
        self.ctx = ctx
        self.smgr = ctx.ServiceManager

    # ------------------------------------------------------------------ plumbing
    def _svc(self, name):
        return self.smgr.createInstanceWithContext(name, self.ctx)

    def _on_main(self, fn):
        self._svc('com.sun.star.awt.AsyncCallback').addCallback(_Later(fn), None)

    def _ghost(self, req):
        try:
            p = subprocess.run(['/usr/bin/python3', BRIDGE], input=json.dumps(req), capture_output=True, text=True, timeout=340)
            return json.loads(p.stdout.strip().splitlines()[-1]) if p.stdout.strip() else {'error': p.stderr.strip()[-200:] or 'No answer.'}
        except Exception as e:  # noqa: BLE001
            return {'error': f'Could not reach Lumi ({e}).'}

    def _note(self, text):
        threading.Thread(target=self._ghost, args=({'method': 'Note', 'text': text},), daemon=True).start()

    def _frame(self):
        return self._svc('com.sun.star.frame.Desktop').getCurrentFrame()

    def _window(self):
        f = self._frame()
        return f.getContainerWindow() if f else None

    def _msg(self, title, text, kind='infobox'):
        win = self._window()
        if not win:
            return
        tk = self._svc('com.sun.star.awt.Toolkit')
        from com.sun.star.awt.MessageBoxType import INFOBOX, ERRORBOX
        box = tk.createMessageBox(win, ERRORBOX if kind == 'error' else INFOBOX, 1, title, text)
        box.execute()

    def _copy(self, text):
        self._svc('com.sun.star.datatransfer.clipboard.SystemClipboard').setContents(_Text(text), None)

    # ------------------------------------------------------------------ dialogs (main thread)
    def _dialog(self, title, label, text='', ask=True, buttons=(('OK', 1), ('Cancel', 0)), height=None):
        """ask=True: a text field, returns (button, typed text). ask=False: shows text read-only."""
        dm = self._svc('com.sun.star.awt.UnoControlDialogModel')
        W = 260
        H = height or (92 if ask else 170)
        dm.Width, dm.Height, dm.Title = W, H, title
        lab = dm.createInstance('com.sun.star.awt.UnoControlFixedTextModel')
        lab.PositionX, lab.PositionY, lab.Width, lab.Height, lab.Label, lab.MultiLine = 8, 6, W - 16, 18, label, True
        dm.insertByName('label', lab)
        ed = dm.createInstance('com.sun.star.awt.UnoControlEditModel')
        ed.PositionX, ed.PositionY, ed.Width = 8, 26, W - 16
        ed.Height = 34 if ask else H - 56
        ed.MultiLine, ed.Text = True, text
        ed.ReadOnly = not ask
        ed.VScroll = not ask
        dm.insertByName('edit', ed)
        x = W - 8
        for i, (cap, ret) in enumerate(reversed(buttons)):
            b = dm.createInstance('com.sun.star.awt.UnoControlButtonModel')
            b.Width, b.Height = 60, 14
            x -= 64
            b.PositionX, b.PositionY, b.Label = x + 4, H - 20, cap
            b.PushButtonType = 0 if ret not in (0, 1) else (1 if ret == 1 else 2)
            b.DefaultButton = i == 0 and ask
            dm.insertByName(f'b{ret}', b)
        dlg = self._svc('com.sun.star.awt.UnoControlDialog')
        dlg.setModel(dm)
        result = {'v': None}
        for cap, ret in buttons:
            if ret not in (0, 1):     # extra buttons end the dialog with their own number
                ctl = dlg.getControl(f'b{ret}')
                ctl.setActionCommand(str(ret))
                ctl.addActionListener(_Action(dlg, result, ret))
        dlg.createPeer(self._svc('com.sun.star.awt.Toolkit'), None)
        r = dlg.execute()
        typed = dlg.getControl('edit').getText()
        dlg.dispose()
        return (result['v'] if result['v'] is not None else r), typed

    # ------------------------------------------------------------------ entry point
    def trigger(self, arg):
        log(f'trigger {arg!r}')
        cmd, _, preset = (arg or '').partition('|')       # "describe|make it formal" skips the question (tests)
        if cmd not in COMMANDS:
            return
        if not BUSY.acquire(blocking=False):
            self._msg('Lumi', 'Lumi is still working on the last request.')
            return
        try:
            self._start(cmd, preset)
        except Exception as e:  # noqa: BLE001
            BUSY.release()
            log(f'{cmd}: {traceback.format_exc()}')
            self._msg('Lumi', f'That did not work: {e}', 'error')

    def _start(self, cmd, preset):
        doc = self._svc('com.sun.star.frame.Desktop').getCurrentComponent()
        if doc is None:
            raise RuntimeError('open a document first')
        if doc.supportsService('com.sun.star.text.TextDocument'):
            app = Writer(self, doc)
        elif doc.supportsService('com.sun.star.sheet.SpreadsheetDocument'):
            app = Calc(self, doc)
        elif doc.supportsService('com.sun.star.presentation.PresentationDocument'):
            app = Impress(self, doc)
        else:
            raise RuntimeError('this kind of document is not supported')
        job, style, label, kind = COMMANDS[cmd]
        ask = preset
        if cmd in ('describe', 'write', 'formula') and not ask:
            prompt = {'describe': 'Describe your change (e.g. “make it sound confident”, “turn it into an email to my teacher”):',
                      'write': 'What should Lumi write here?',
                      'formula': 'What should the formula do? (e.g. “average of column B where column A is Paris”)'}[cmd]
            ok, ask = self._dialog(f'Lumi · {label}', prompt)
            ask = ask.strip()
            if ok != 1 or not ask:
                BUSY.release()
                return
        work = app.collect(cmd)       # [(target, text)] on the main thread, before anything changes
        if work is None:
            BUSY.release()
            return
        threading.Thread(target=self._work, args=(app, cmd, job, style, label, kind, ask, work), daemon=True).start()

    def _work(self, app, cmd, job, style, label, kind, ask, work):
        frame = self._frame()
        ind = None
        try:
            ind = frame.createStatusIndicator()
            ind.start(f'Lumi · {label}…', max(1, len(work)))
        except Exception:  # noqa: BLE001
            pass
        results = []
        err = None
        for i, (target, text) in enumerate(work):
            r = self._ghost({'method': 'Write', 'job': job, 'style': style, 'text': text, 'ask': ask, 'label': label})
            if 'error' in r:
                err = r['error']
                break
            results.append((target, text, r.get('text', '')))
            if ind:
                ind.setValue(i + 1)

        def finish():
            try:
                if ind:
                    ind.end()
                if err and not results:
                    self._msg('Lumi', err, 'error')
                    return
                note = app.apply(cmd, kind, label, results)
                if err:
                    self._msg('Lumi', f'Stopped part way: {err}', 'error')
                elif note:
                    self._note(note)
            except Exception as e:  # noqa: BLE001
                log(f'{cmd} apply: {traceback.format_exc()}')
                self._msg('Lumi', f'Writing the answer back failed: {e}', 'error')
            finally:
                BUSY.release()
        self._on_main(finish)

    # ------------------------------------------------------------------ shared helpers for the apps
    def show_read(self, label, text, insert):
        """Summary / key points / explanation: show it; Insert below and Copy."""
        r, _ = self._dialog(f'Lumi · {label}', 'Lumi read it (your document was not changed):', text, ask=False,
                            buttons=(('Insert below', 5), ('Copy', 6), ('Close', 0)) if insert else (('Copy', 6), ('Close', 0)))
        if r == 5 and insert:
            insert()
            return 'Inserted below · Ctrl+Z undoes it'
        if r == 6:
            self._copy(text)
            return 'Copied'
        return None


class _Action(unohelper.Base):
    pass


def _action_class():
    from com.sun.star.awt import XActionListener

    class Action(unohelper.Base, XActionListener):
        def __init__(self, dlg, result, ret):
            self.dlg, self.result, self.ret = dlg, result, ret

        def actionPerformed(self, _ev):
            self.result['v'] = self.ret
            self.dlg.endExecute()

        def disposing(self, _ev):
            pass
    return Action


_Action = _action_class()  # noqa: F811


def put(text_obj, cursor, s):
    """Write s over the cursor's text; a new line in s starts a new paragraph (setString would make a line break)."""
    from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK
    parts = s.split('\n')
    cursor.setString(parts[0])
    cursor.collapseToEnd()
    for part in parts[1:]:
        text_obj.insertControlCharacter(cursor, PARAGRAPH_BREAK, False)
        if part:
            text_obj.insertString(cursor, part, False)


def apply_changes(text_obj, start_range, old, new):
    """Replace only the words that changed, from the end backwards so earlier positions stay right."""
    edits = changes(old, new)
    for s, e, rep in reversed(edits):
        c = text_obj.createTextCursorByRange(start_range)
        c.collapseToStart()
        c.goRight(s, False)
        c.goRight(e - s, True)
        put(text_obj, c, rep)
    return len(edits)


def overlaps_redline(doc, rng):
    """Does the range hold tracked changes nobody has accepted or rejected yet?"""
    try:
        reds = doc.getRedlines()
    except Exception:  # noqa: BLE001
        return False
    t = rng.getText()
    for i in range(reds.getCount()):
        r = reds.getByIndex(i)
        try:
            a, b = r.getPropertyValue('RedlineStart'), r.getPropertyValue('RedlineEnd')
            # r starts before rng ends and ends after rng starts
            if t.compareRegionStarts(a, rng.getEnd()) >= 0 and t.compareRegionEnds(b, rng.getStart()) <= 0:
                return True
        except Exception:  # noqa: BLE001
            continue
    return False


class Undo:
    def __init__(self, doc, title):
        self.um = doc.getUndoManager()
        self.title = title

    def __enter__(self):
        self.um.enterUndoContext(self.title)

    def __exit__(self, *a):
        self.um.leaveUndoContext()


class Tracked:
    """Proofread / Improve: record the edits as tracked changes (shown underlined) when the document can."""
    def __init__(self, doc, on):
        self.doc, self.on = doc, on

    def __enter__(self):
        self.was = None
        if self.on:
            try:
                self.was = self.doc.RecordChanges
                self.doc.RecordChanges = True
            except Exception:  # noqa: BLE001
                self.was = None

    def __exit__(self, *a):
        if self.was is not None:
            self.doc.RecordChanges = self.was


# ====================================================================== Writer
class Writer:
    def __init__(self, tools, doc):
        self.t, self.doc = tools, doc

    def collect(self, cmd):
        ctl = self.doc.getCurrentController()
        vc = ctl.getViewCursor()
        if cmd == 'write':
            # a little of what is around the cursor helps it fit in
            c = vc.getText().createTextCursorByRange(vc.getStart())
            c.gotoStartOfParagraph(False)
            c.gotoEndOfParagraph(True)
            self.anchor = vc.getStart()
            return [(None, c.getString()[:2000])]
        sel = ctl.getSelection()
        rng = None
        if sel is not None and sel.supportsService('com.sun.star.text.TextRanges') and sel.getCount():
            r = sel.getByIndex(0)
            if r.getString().strip():
                rng = r
        if rng is None:          # nothing selected: the paragraph the cursor is in
            c = vc.getText().createTextCursorByRange(vc.getStart())
            c.gotoStartOfParagraph(False)
            c.gotoEndOfParagraph(True)
            rng = c
        text = rng.getString()
        if not text.strip():
            self.t._msg('Lumi', 'Select some text (or put the cursor in a paragraph) first.')
            return None
        if overlaps_redline(self.doc, rng):
            self.t._msg('Lumi', 'This text still has marked changes. Accept or reject them first '
                                 '(right-click a change, or Edit ▸ Track Changes ▸ Manage), then try again.')
            return None
        if len(text) > 12000:
            self.t._msg('Lumi', 'That is a lot of text: select up to about 2,000 words at a time.')
            return None
        # keep where it is: a cursor survives the user typing elsewhere
        keep = rng.getText().createTextCursorByRange(rng)
        return [(keep, text)]

    def apply(self, cmd, kind, label, results):
        if cmd == 'write':
            _, _, out = results[0]
            with Undo(self.doc, 'Lumi: Write'):
                t = self.anchor.getText()
                put(t, t.createTextCursorByRange(self.anchor), out)
            return 'Written at the cursor · Ctrl+Z undoes it'
        rng, old, out = results[0]
        if kind == 'read':
            def insert():
                with Undo(self.doc, f'Lumi: {label}'):
                    t = rng.getText()
                    c = t.createTextCursorByRange(rng.getEnd())
                    from com.sun.star.text.ControlCharacter import PARAGRAPH_BREAK
                    t.insertControlCharacter(c, PARAGRAPH_BREAK, False)
                    put(t, c, out)
            return self.t.show_read(label, out, insert)
        if out.strip() == old.strip():
            return f'{label}: nothing to change'
        if cmd == 'table':
            return self._table(rng, out)
        with Undo(self.doc, f'Lumi: {label}'), Tracked(self.doc, kind == 'review'):
            n = apply_changes(rng.getText(), rng.getStart(), old, out)
            if cmd == 'list':
                self._bullets(rng)
        if kind == 'review':
            return f'{label}: {n} change{"s" if n != 1 else ""} marked · right-click one to accept or reject'
        return f'{label} done · Ctrl+Z undoes it'

    def _bullets(self, rng):
        """'- ' lines become a real bullet list."""
        styles = self.doc.getStyleFamilies().getByName('NumberingStyles')
        name = next((n for n in ('Bullet •', 'List 1', 'List Bullet') if styles.hasByName(n)), None)
        en = rng.createEnumeration()
        while en.hasMoreElements():
            p = en.nextElement()
            if not p.supportsService('com.sun.star.text.Paragraph'):
                continue
            s = p.getString()
            m = re.match(r'^\s*(?:[-*•]|\d+[.)])\s+', s)
            if m and name:
                c = p.getText().createTextCursorByRange(p.getStart())
                c.goRight(len(m.group(0)), True)
                c.setString('')
                p.NumberingStyleName = name

    def _table(self, rng, out):
        rows = [[c.strip() for c in line.strip().strip('|').split('|')] for line in out.strip().splitlines()
                if line.strip() and not re.match(r'^\s*\|?\s*:?-{2,}', line)]
        if not rows:
            return 'Make a table: the answer had no rows'
        cols = max(len(r) for r in rows)
        with Undo(self.doc, 'Lumi: Make a table'):
            t = self.doc.createInstance('com.sun.star.text.TextTable')
            t.initialize(len(rows), cols)
            text = rng.getText()
            text.insertTextContent(rng, t, True)
            for ri, r in enumerate(rows):
                for ci in range(cols):
                    t.getCellByPosition(ci, ri).setString(r[ci] if ci < len(r) else '')
        return f'Made a {len(rows)}×{cols} table · Ctrl+Z undoes it'


# ====================================================================== Calc
class Calc:
    MAX = 60

    def __init__(self, tools, doc):
        self.t, self.doc = tools, doc

    def _cells(self, sel):
        if sel.supportsService('com.sun.star.sheet.SheetCellRanges'):
            sel = sel.getByIndex(0)
        a = sel.getRangeAddress()
        sheet = sel.getSpreadsheet()
        for r in range(a.StartRow, min(a.EndRow, a.StartRow + 500) + 1):
            for c in range(a.StartColumn, min(a.EndColumn, a.StartColumn + 50) + 1):
                yield sheet.getCellByPosition(c, r)

    def collect(self, cmd):
        ctl = self.doc.getCurrentController()
        sel = ctl.getSelection()
        if cmd == 'formula':
            cell = self._active(ctl)
            self.target = cell
            return [(cell, self._context(ctl.getActiveSheet()))]
        if cmd == 'explainformula':
            cell = self._active(ctl)
            f = cell.getFormula()
            if not f.startswith('='):
                self.t._msg('Lumi', 'Click a cell that has a formula first.')
                return None
            return [(cell, f)]
        from com.sun.star.table.CellContentType import TEXT
        work = []
        for cell in self._cells(sel):
            if cell.getType() == TEXT and cell.getString().strip():
                work.append((cell, cell.getString()))
        if not work:
            self.t._msg('Lumi', 'Select cells with text in them first.')
            return None
        if kind_of(cmd) == 'read':        # summary of all the selected text at once
            return [(None, '\n'.join(t for _, t in work))]
        if len(work) > self.MAX:
            self.t._msg('Lumi', f'{len(work)} text cells is a lot: select up to {self.MAX} at a time.')
            return None
        return work

    def _active(self, ctl):
        sel = ctl.getSelection()
        if sel.supportsService('com.sun.star.sheet.SheetCell'):
            return sel
        if sel.supportsService('com.sun.star.sheet.SheetCellRanges'):
            sel = sel.getByIndex(0)
        a = sel.getRangeAddress()
        return ctl.getActiveSheet().getCellByPosition(a.StartColumn, a.StartRow)

    def _context(self, sheet):
        """The top of the sheet, so the formula can use the right columns."""
        cur = sheet.createCursor()
        cur.gotoEndOfUsedArea(False)
        end = cur.getRangeAddress()
        lines = []
        for r in range(0, min(end.EndRow, 11) + 1):
            row = []
            for c in range(0, min(end.EndColumn, 9) + 1):
                v = sheet.getCellByPosition(c, r).getString()
                if v:
                    row.append(f'{chr(65 + c)}{r + 1}={v[:30]}')
            if row:
                lines.append('  '.join(row))
        lines.append(f'Data goes down to row {end.EndRow + 1}.')
        return '\n'.join(lines)

    @staticmethod
    def api_formula(f):
        """Excel-style "=IF(A1>1,"a, b",0)" -> LibreOffice's API form "=IF(A1>1;"a, b";0)".
        setFormula wants ';' between arguments (commas give Err:508); inside {array constants} rows are
        split by '|' and columns by ';'. Text in quotes and 'sheet names' are left alone."""
        out, quote, brace = [], None, 0
        for ch in f:
            if quote:
                quote = None if ch == quote else quote
            elif ch in '"\'':
                quote = ch
            elif ch == '{':
                brace += 1
            elif ch == '}':
                brace = max(0, brace - 1)
            elif ch == ',':
                ch = ';'
            elif ch == ';' and brace:
                ch = '|'
            out.append(ch)
        return ''.join(out)

    def apply(self, cmd, kind, label, results):
        if cmd == 'formula':
            cell, _, out = results[0]
            if not out.startswith('='):
                return 'Formula: the answer was not a formula'
            with Undo(self.doc, 'Lumi: Formula'):
                cell.setFormula(self.api_formula(out))
            bad = cell.getError()
            return f'Formula {out}' + (' · LibreOffice reports an error in it (Ctrl+Z undoes it)' if bad else ' · Ctrl+Z undoes it')
        if kind == 'read':
            return self.t.show_read(label, results[0][2], None)
        n = 0
        with Undo(self.doc, f'Lumi: {label}'), Tracked(self.doc, kind == 'review'):
            for cell, old, out in results:
                if out.strip() and out.strip() != old.strip():
                    cell.setString(out)
                    n += 1
        if kind == 'review':
            return f'{label}: {n} cell{"s" if n != 1 else ""} changed and marked · Edit ▸ Track Changes to accept or reject'
        return f'{label}: {n} cell{"s" if n != 1 else ""} changed · Ctrl+Z undoes it'


def kind_of(cmd):
    return COMMANDS[cmd][3]


# ====================================================================== Impress
class Impress:
    def __init__(self, tools, doc):
        self.t, self.doc = tools, doc

    def _texts(self, shapes):
        out = []
        for i in range(shapes.getCount()):
            s = shapes.getByIndex(i)
            if hasattr(s, 'getString') and s.supportsService('com.sun.star.drawing.Text') and s.getString().strip():
                out.append(s)
        return out

    def collect(self, cmd):
        ctl = self.doc.getCurrentController()
        page = ctl.getCurrentPage()
        if cmd == 'notes':
            text = '\n'.join(s.getString() for s in self._texts(page))
            if not text.strip():
                self.t._msg('Lumi', 'This slide has no text to talk about.')
                return None
            self.page = page
            return [(None, text)]
        sel = ctl.getSelection()
        shapes = []
        if sel is not None and hasattr(sel, 'getCount'):
            shapes = self._texts(sel)
        elif sel is not None and hasattr(sel, 'getString') and sel.getString().strip():
            shapes = [sel]
        if not shapes:                       # nothing selected: every text box on this slide
            shapes = self._texts(page)
        if not shapes:
            self.t._msg('Lumi', 'Select a text box (or open a slide with text) first.')
            return None
        if kind_of(cmd) == 'read':
            return [(None, '\n'.join(s.getString() for s in shapes))]
        return [(s, s.getString()) for s in shapes]

    def apply(self, cmd, kind, label, results):
        if cmd == 'notes':
            out = results[0][2]
            notes = self.page.getNotesPage()
            shape = next((notes.getByIndex(i) for i in range(notes.getCount())
                          if notes.getByIndex(i).getShapeType() == 'com.sun.star.presentation.NotesShape'), None)
            if shape is None:
                return 'Speaker notes: this slide has no notes area'
            with Undo(self.doc, 'Lumi: Speaker notes'):
                t = shape.getText()
                c = t.createTextCursor()
                c.gotoStart(False)
                c.gotoEnd(True)
                put(t, c, out)
            return 'Speaker notes written · View ▸ Notes to see them'
        if kind == 'read':
            return self.t.show_read(label, results[0][2], None)
        n = 0
        with Undo(self.doc, f'Lumi: {label}'):
            for shape, old, out in results:
                if out.strip() and out.strip() != old.strip():
                    t = shape.getText()
                    n += apply_changes(t, t.getStart(), old, out)
        return f'{label}: {n} change{"s" if n != 1 else ""} · Ctrl+Z undoes it'


g_ImplementationHelper = unohelper.ImplementationHelper()
g_ImplementationHelper.addImplementation(Tools, IMPL, ('com.sun.star.task.Job',))

# A stand-in for the shell's org.dotui.Ghost with fixed answers (for the LibreOffice add-on test).
import json, sys
from gi.repository import Gio, GLib
X = '''<node><interface name="org.dotui.Ghost"><method name="Write"><arg type="s" direction="in"/><arg type="s" direction="out"/></method>
<method name="Note"><arg type="s" direction="in"/></method><method name="State"><arg type="s" direction="out"/></method></interface></node>'''
LOG = open(sys.argv[1], 'a')
def answer(r):
    t, j = r.get('text', ''), r.get('job')
    if j in ('grammar', 'improve'):
        return t.replace('teh', 'the').replace('recieve', 'receive').replace('jump ', 'jumps ')
    if j == 'tone': return t.replace('Hi', 'Dear colleague')
    if j == 'instruct': return t.upper()
    if j == 'bullets': return '- apples\n- pears\n- plums'
    if j == 'table': return 'Name | Age\nAnn | 30\nBob | 25'
    if j in ('summary', 'keypoints', 'explain'): return '- the point'
    if j == 'formula':
        a = r.get('ask', '')
        if 'pear' in a: return '=SUMIF(A2:A4,"pear",B2:B4)'                  # Excel-style commas
        if 'size' in a: return '=IF(B2>1,"big, really",IF(B2=1,"one","small"))'  # a comma inside text
        if 'array' in a: return '=SUM({1,2;3,4})'                            # array constant
        return '=SUM(B2:B4)'
    if j == 'notes': return 'Welcome everyone. This slide is about fruit.'
    if j == 'write': return 'Written by Ghost.'
    return t
def call(conn, sender, path, iface, method, params, inv):
    if method == 'Write':
        r = json.loads(params.unpack()[0]); LOG.write(json.dumps(r) + '\n'); LOG.flush()
        inv.return_value(GLib.Variant('(s)', (json.dumps({'text': answer(r)}),)))
    elif method == 'Note':
        LOG.write('NOTE ' + params.unpack()[0] + '\n'); LOG.flush(); inv.return_value(None)
    else:
        inv.return_value(GLib.Variant('(s)', ('{}',)))
bus = Gio.bus_get_sync(Gio.BusType.SESSION)
bus.register_object('/org/dotui/Ghost', Gio.DBusNodeInfo.new_for_xml(X).interfaces[0], call)
Gio.bus_own_name_on_connection(bus, 'org.dotui.Ghost', 0, None, None)
GLib.MainLoop().run()

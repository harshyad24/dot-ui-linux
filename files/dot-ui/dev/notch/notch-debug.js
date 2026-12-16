// Headless test of the dot-ui notch (run with ../demo/demo.sh). Real pointer and keyboard.
import St from 'gi://St';
import Meta from 'gi://Meta';

const kids = [];
function spawn(argv) {
  const p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
  kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' '));
  return p;
}
const now = () => GLib.get_monotonic_time();
let ptr, kb, px = 960, py = 600;
async function glide(x, y, ms = 400) {
  const x0 = px, y0 = py, n = Math.max(1, Math.round(ms / 16));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    px = x0 + (x - x0) * t; py = y0 + (y - y0) * t;
    ptr.notify_absolute_motion(now(), px, py);
    await sleep(16);
  }
}
const center = a => { const [x, y] = a.get_transformed_position(); const [w, h] = a.get_transformed_size(); return [x + w / 2, y + h / 2]; };
async function goTo(actor, ms = 300) { const [x, y] = center(actor); await glide(x, y, ms); }
async function press() { ptr.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED); }
async function release() { ptr.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED); }
async function click() { await press(); await sleep(80); await release(); await sleep(80); }
async function type(text) {
  for (const ch of text) {
    const sym = ch === '\n' ? Clutter.KEY_Return : Clutter.unicode_to_keysym(ch.codePointAt(0));
    kb.notify_keyval(now(), sym, Clutter.KeyState.PRESSED);
    kb.notify_keyval(now(), sym, Clutter.KeyState.RELEASED);
    await sleep(25);
  }
}
async function key(sym) { kb.notify_keyval(now(), sym, Clutter.KeyState.PRESSED); kb.notify_keyval(now(), sym, Clutter.KeyState.RELEASED); await sleep(60); }
let shotN = 0;
async function snap(name) { await sleep(450); await shot(`${OUTDIR}/${String(++shotN).padStart(2, '0')}-${name}.png`); }
function ok(cond, what) { log2(`${cond ? 'PASS' : 'FAIL'} ${what}`); }

async function run() {
  const n = Main.extensionManager.lookup('dot-ui@local').stateObj._notch;
  ptr = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  kb = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
  ptr.notify_absolute_motion(now(), px, py);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) {
    if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++;
    await sleep(250);
  }
  let answer = null;
  Gio.DBus.session.call('org.dotui.Notch', '/org/dotui/Notch', 'org.dotui.Notch', 'Ask',
    new GLib.Variant('(s)', [JSON.stringify({kind: 'claude', title: 'Claude Code wants to run Bash', detail: 'npm test', buttons: [['allow', 'Allow', 'dn-red'], ['deny', 'Deny']]})]),
    null, Gio.DBusCallFlags.NONE, 60000, null, (c, r) => { try { answer = c.call_finish(r).deep_unpack()[0]; } catch (e) { answer = 'ERR ' + e.message; } log2('answer cb ' + answer); });
  await sleep(900);
  const allow = n.peekBin.child?.get_last_child()?.get_first_child();
  log2('allow: ' + allow + ' label=' + allow?.label + ' pos=' + center(allow));
  allow.connect('clicked', () => log2('allow clicked'));
  await goTo(allow, 250);
  const picked = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, px, py);
  log2('picked ' + picked + ' ' + picked?.style_class);
  await click();
  await sleep(1500);
  log2('answer ' + answer + ' mode ' + n.mode);
  await glide(960, 700, 250); await sleep(800);

  const img = OUTDIR + '/sample.png';
  spawn(['python3', '-c', `from PIL import Image; Image.new('RGB',(320,200),(215,25,33)).save('${img}')`]);
  const orig = n._dropEvent.bind(n);
  n._dropEvent = e => { log2('helper: ' + JSON.stringify(e)); orig(e); };
  const src = OUTDIR + '/dragsrc.py';
  GLib.file_set_contents(src, `
import gi, sys
gi.require_version('Gtk','4.0'); gi.require_version('Gdk','4.0')
from gi.repository import Gtk, Gdk, Gio, GObject
app = Gtk.Application()
def act(a):
    w = Gtk.Window(application=a, title='dragsrc', default_width=300, default_height=200)
    lab = Gtk.Label(label='DRAG ME')
    w.set_child(lab)
    ds = Gtk.DragSource(actions=Gdk.DragAction.COPY)
    f = Gio.File.new_for_path('${img}')
    ds.connect('prepare', lambda *x: Gdk.ContentProvider.new_for_value(Gdk.FileList.new_from_list([f])))
    ds.connect('drag-begin', lambda *x: print('SRC drag-begin', flush=True))
    ds.connect('drag-end', lambda s, d, de: print('SRC drag-end', de, flush=True))
    lab.add_controller(ds)
    w.present()
app.connect('activate', act); app.run([])
`);
  const pp = Gio.Subprocess.new(['python3', GLib.get_home_dir() + '/dot-ui/notch/notch_helper.py', 'dropwin'], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE);
  kids.push(pp);
  const dd = new Gio.DataInputStream({base_stream: pp.get_stdout_pipe()});
  const rr2 = () => dd.read_line_async(0, null, (st, r) => { try { const [l] = st.read_line_finish_utf8(r); if (l !== null) { log2('plain: ' + l); rr2(); } } catch {} });
  rr2();
  await sleep(2500);
  for (const w of global.get_window_actors().map(a => a.meta_window)) { const r = w.get_frame_rect(); log2('window ' + w.get_title() + ' ' + [r.x, r.y, r.width, r.height].join(',') + ' hidden=' + w.is_hidden()); }
  n._startDropWin();
  await sleep(2500);
  { const w0 = n._drop?.win; const r0 = w0?.get_frame_rect(); log2('pre-started win=' + !!w0 + ' rect=' + (r0 ? [r0.x, r0.y, r0.width, r0.height].join(',') : null) + ' hidden=' + w0?.is_hidden?.()); }
  const p = Gio.Subprocess.new(['python3', src], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE);
  kids.push(p);
  const ds = new Gio.DataInputStream({base_stream: p.get_stdout_pipe()});
  const rd = () => ds.read_line_async(0, null, (s, r) => { try { const [l] = s.read_line_finish_utf8(r); if (l !== null) { log2('src: ' + l); rd(); } } catch {} });
  rd();
  let win = null;
  for (let i = 0; i < 40 && !win; i++) {
    await sleep(200);
    win = global.get_window_actors().map(a => a.meta_window).find(w => w.get_title() === 'dragsrc');
  }
  win.move_frame(false, 860, 500);
  await sleep(700);
  const fr = win.get_frame_rect();
  await glide(fr.x + fr.width / 2, fr.y + fr.height / 2, 300);
  await press(); await sleep(150);
  await glide(fr.x + fr.width / 2 + 40, fr.y + fr.height / 2 - 40, 200);
  await sleep(200);
  log2('dragging=' + n._dragging + ' drop=' + !!n._drop);
  await glide(960, 30, 700);
  await sleep(1200);
  const dw = n._drop?.win;
  const rr = dw?.get_frame_rect(); log2('dropOpen=' + n._dropOpen + ' win=' + !!dw + ' rect=' + (rr ? [rr.x, rr.y, rr.width, rr.height].join(',') : null) + ' body=' + JSON.stringify(n.bodyRect()) + ' above=' + dw?.is_above());
  await goTo(n.pages.page.zone, 400);
  await sleep(800);
  const pk = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, px, py);
  log2('picked over zone: ' + pk + ' ' + (pk?.get_name?.()) + ' ' + pk?.constructor?.name);
  await release();
  await sleep(1500);
  log2('tray: ' + n.tray.files.map(f => f.path).join(','));
}

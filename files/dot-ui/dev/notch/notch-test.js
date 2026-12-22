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
  const ext = Main.extensionManager.lookup('dot-ui@local');
  const n = ext.stateObj._notch;
  ok(!!n, 'notch created');
  ok(!Main.extensionManager.lookup('cartouche@dabane-ghassan.github.io'), 'no cartouche loaded');
  ptr = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  kb = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
  ptr.notify_absolute_motion(now(), px, py);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) {
    if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++;
    await sleep(250);
  }
  spawn(['pipewire']); await sleep(800); spawn(['wireplumber']);
  await sleep(1500);

  // 1. closed
  const r0 = n.bodyRect();
  ok(r0.y === 0 && r0.h === n.panelH, `closed notch flush with the top (${JSON.stringify(r0)}, panel ${n.panelH})`);
  ok(Main.panel.statusArea.dateMenu.opacity === 0, 'GNOME clock hidden behind the notch');
  ok(n.clockL.text.length > 0, `clock in notch: "${n.clockL.text}"`);
  await snap('closed');

  // 2. music: a real MPRIS player
  const M = DEMO + '/media';
  spawn(['python3', DEMO + '/demo-player.py', M + '/cover.png',
    `Gymnopédie No. 1|Michael Laucke|Gymnopédies (Satie)|${M}/laucke1.flac`,
    `Gymnopédie No. 2|Michael Laucke|Gymnopédies (Satie)|${M}/laucke2.flac`]);
  await sleep(1200);
  ok(n.mode === 'peek', `track peek shows (mode ${n.mode})`);
  await snap('peek-music');
  await sleep(3200);
  ok(n.mode === 'closed', 'peek ends by itself');
  ok(n.earL.visible && n.earR.visible, 'closed notch has music ears');
  await snap('closed-music');

  // 3. volume HUD replaces the OSD
  Main.osdWindowManager.showAll(Gio.ThemedIcon.new('audio-volume-medium-symbolic'), null, 0.62, 1);
  await sleep(150);
  ok(n.mode === 'peek' && n.live.cur?.id === 'hud', 'volume HUD in the notch');
  await snap('hud');
  await sleep(1800);

  // 4. hover opens the Nook
  await glide(960, 12, 300);
  await sleep(900);
  ok(n.mode === 'open', `hover opens (mode ${n.mode})`);
  await snap('nook');
  const ob = n.bodyRect();
  log2(`open size ${ob.w}x${ob.h}`);

  // 5. notes: click, type, bold
  const notes = n.pages.page.cards.find(c => c.constructor.name === 'NotesCard');
  if (notes) {
    await goTo(notes.view); await click(); await sleep(200);
    ok(!!n._grab, 'keyboard grabbed for typing');
    await key(Clutter.KEY_End);
    await type('\nhello notch');
    await sleep(700);
    ok(n.notes.text.includes('hello notch'), 'note typed and kept');
    await key(Clutter.KEY_Escape);
    ok(!n._grab, 'Escape lets the keyboard go');
  }
  // to-do: add a task with the keyboard
  const todo = n.pages.page.cards.find(c => c.constructor.name === 'TodoList');
  if (todo) {
    const sv = n.pages.page.actor;
    ok(n.pages.page.scrolls, 'nook scrolls sideways when the cards do not fit');
    sv.hadjustment.value = sv.hadjustment.upper;
    await sleep(400);
    await snap('nook-scrolled');
    await goTo(todo.entry); await click(); await sleep(150);
    await type('test task from notch\n');
    await sleep(300);
    ok(n.todo.items.some(i => i.text === 'test task from notch'), 'to-do added');
    await snap('nook-typed');
    const it = n.todo.items.find(i => i.text === 'test task from notch');
    n.todo.star(it.id);
    n.todo.toggle(it.id);
    ok(n.todo.archiveDone() >= 1, 'archive done');
    await key(Clutter.KEY_Escape);
  }

  // 6. every tab
  for (const k of ['tray', 'music', 'calendar', 'focus', 'prompter', 'clipboard', 'terminal']) {
    n.pages.select(k);
    await sleep(500);
    ok(n.pages.cur === k && n.mode === 'open', `tab ${k}`);
    await snap(`tab-${k}`);
  }
  // terminal runs a command
  const term = n.pages.page;
  term.run('echo notch-$((6*7))');
  await sleep(1200);
  ok(term.buf.includes('notch-42'), 'terminal command output');
  await snap('tab-terminal-run');

  // 7. tray: add a file, convert it
  const img = OUTDIR + '/sample.png';
  spawn(['python3', '-c', `from PIL import Image; Image.new('RGB',(320,200),(215,25,33)).save('${img}')`]);
  await sleep(800);
  n.tray.add([img]);
  n.pages.select('tray');
  await sleep(400);
  const tp = n.pages.page;
  tp.sel = img; tp._formats = null; tp.sync();
  await sleep(1500);
  await snap('tray-selected');
  await tp.convert(img, 'jpg');
  ok(GLib.file_test(OUTDIR + '/sample.jpg', GLib.FileTest.EXISTS), 'converted to jpg');
  await snap('tray-converted');

  // 8. close by leaving
  await glide(960, 700, 300);
  await sleep(900);
  ok(n.mode === 'closed', `leaving closes (mode ${n.mode})`);

  // 9. timer: ears, then done
  n.timers.startTimer(75);
  await sleep(600);
  await snap('closed-timer');
  n.timers.stopTimer();
  n.timers.startTimer(2);
  await sleep(2800);
  ok(n.live.cur?.id === 'timer-done', 'timer done peek');
  await snap('timer-done');
  n.live.end();
  await sleep(600);

  // 10. focus
  n.timers.startFocus('focus');
  await sleep(500);
  await snap('closed-focus');
  n.timers.stopFocus();

  // 11. an approval (like Claude Code's hook) over D-Bus
  let answer = null;
  Gio.DBus.session.call('org.dotui.Notch', '/org/dotui/Notch', 'org.dotui.Notch', 'Ask',
    new GLib.Variant('(s)', [JSON.stringify({kind: 'claude', title: 'Claude Code wants to run Bash', detail: 'npm test -- --watch=false', icon: 'utilities-terminal-symbolic',
      buttons: [['allow', 'Allow', 'dn-red'], ['deny', 'Deny'], ['ask', 'Ask in app']]})]),
    null, Gio.DBusCallFlags.NONE, 60000, null, (c, r) => { try { answer = c.call_finish(r).deep_unpack()[0]; } catch (e) { answer = 'ERR ' + e.message; } });
  await sleep(900);
  ok(n.live.cur?.sticky, 'approval card shows');
  await snap('approval');
  // hover must not open the nook while a sticky card shows
  await glide(960, 10, 250); await sleep(700);
  ok(n.mode === 'peek', 'sticky card stays while hovered');
  const allow = n.peekBin.child?.get_last_child()?.get_first_child();
  if (allow) { await goTo(allow, 250); await click(); }
  await sleep(500);
  ok(answer === 'allow', `approval answer: ${answer}`);
  await glide(960, 700, 250); await sleep(800);

  // 12. Lumi lives in the last tab (after Terminal); the old takeover of the whole notch is gone
  ok(typeof n.hostGhost === 'undefined', 'no old Lumi takeover mode left');
  n.open('nook'); await sleep(700);
  const tabsNow = n.pages._enabled().map(([k]) => k);
  ok(tabsNow[tabsNow.length - 1] === 'lumi' && tabsNow[tabsNow.length - 2] === 'terminal', `Lumi is the last tab: ${tabsNow.join(' ')}`);
  n.pages.select('lumi'); await sleep(900);
  const lp = n.pages.page;
  const words = [];
  const walk = a => { if (a.text !== undefined && a.visible) words.push(a.text); a.get_children?.().forEach(walk); };
  walk(lp.actor);
  ok(lp.constructor.name === 'LumiPage' && words.some(w => /Asleep|Ask below|Listening/.test(w)), `Lumi tab shows Lumi: ${words.filter(Boolean).slice(0, 3).join(' | ')}`);
  await snap('lumi-tab');
  n.pages.select('terminal'); await sleep(500);
  n.pages.select('lumi'); await sleep(600);
  ok(n.pages.page.actor.get_n_children() > 0, 'Lumi view comes back after switching tabs');
  n.close(); await sleep(600);

  // 13. camera mirror with a test picture
  GLib.setenv('MIRROR_SRC', 'videotestsrc pattern=ball', true);
  n.open('nook'); await sleep(700);
  const mirror = n.pages.page.cards.find(c => c.constructor.name === 'MirrorCard');
  if (mirror) {
    await goTo(mirror.btn); await click();
    await sleep(3500);
    ok(!!mirror.h?.win, 'mirror window placed under the notch');
    await snap('mirror');
    mirror.stop();
  }
  n.close(); await sleep(500);
  await glide(960, 700, 200);

  // 14. drag a file from an app onto the notch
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
    lab.add_controller(ds)
    w.present()
app.connect('activate', act); app.run([])
`);
  spawn(['python3', src]);
  let win = null;
  for (let i = 0; i < 40 && !win; i++) {
    await sleep(200);
    win = global.get_window_actors().map(a => a.meta_window).find(w => w.get_title() === 'dragsrc');
  }
  if (win) {
    win.move_frame(false, 860, 500);
    await sleep(700);
    n.tray.clear();
    const fr = win.get_frame_rect();
    await glide(fr.x + fr.width / 2, fr.y + fr.height / 2, 300);
    await press(); await sleep(120);
    await glide(fr.x + fr.width / 2 + 40, fr.y + fr.height / 2 - 40, 200);
    await glide(960, 30, 700);
    await sleep(900);
    ok(n.mode === 'open' && n.pages.cur === 'tray', `dragging over the notch opens the tray (mode ${n.mode}, tab ${n.pages.cur})`);
    const zone = n.pages.page.zone;
    await goTo(zone, 400);
    await sleep(700);
    await snap('drop-hover');
    await release();
    await sleep(1500);
    ok(n.tray.files.some(f => f.path === img), `dropped file in the tray (${n.tray.files.map(f => f.path).join(',')})`);
    await snap('drop-done');
  } else {
    ok(false, 'drag source window');
  }
  await glide(960, 800, 300);
  await sleep(1200);
  log2('mode at end ' + n.mode);
}

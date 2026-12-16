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
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  spawn(['pipewire']); await sleep(800); spawn(['wireplumber']); await sleep(1500);
  const dir = GLib.getenv('DOTUI_CAM_DIR');
  ok(dir && n.camera.dir === dir, `camera watches the test folder (${n.camera.dir})`);
  ok(n.camera.on === false, 'camera starts off (key off)');
  await glide(960, 10, 400); await sleep(1200);
  const mirror = n.pages.page.cards.find(c => c.constructor.name === 'MirrorCard');
  ok(mirror?.lbl.text === 'Camera off', `card says "${mirror?.lbl.text}"`);
  await snap('card-off');
  await goTo(mirror.btn); await click(); await sleep(300);
  ok(mirror.lbl.text === 'Press camera key', `after click: "${mirror.lbl.text}"`);
  await snap('waiting');
  // "press the key": the camera node appears (with a test picture in place of a real camera)
  GLib.setenv('MIRROR_SRC', 'videotestsrc pattern=ball', true);
  GLib.file_set_contents(dir + '/video0', '');
  await sleep(3500);
  ok(n.camera.on === true, 'camera noticed as on');
  ok(!!mirror.h?.win, `mirror started by itself (label "${mirror.lbl.text}")`);
  await snap('mirror-on');
  // key off again
  GLib.unsetenv('MIRROR_SRC');
  Gio.File.new_for_path(dir + '/video0').delete(null);
  await sleep(1500);
  ok(n.camera.on === false && !mirror.h, `mirror closed when the camera went (label "${mirror.lbl.text}")`);
  await snap('mirror-off');
  await glide(960, 800, 300); await sleep(1500);
  // peeks while closed
  GLib.file_set_contents(dir + '/video0', ''); await sleep(1300);
  ok(n.live.cur?.id === 'camera', 'camera-on peek shows'); await snap('peek-on');
  await sleep(2500);
  Gio.File.new_for_path(dir + '/video0').delete(null); await sleep(1300);
  ok(n.live.cur?.id === 'camera', 'camera-off peek shows'); await snap('peek-off');
}

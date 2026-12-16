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
  ptr.notify_absolute_motion(now(), px, py);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  const M = DEMO + '/media';
  // a player in its own mount namespace: its cover lives at /mnt/.org.chromium.Chromium.TEST, which the shell can't see directly
  const inner = `mount -t tmpfs none /mnt && cp '${M}/cover.png' /mnt/.org.chromium.Chromium.TEST && exec python3 '${DEMO}/demo-player.py' /mnt/.org.chromium.Chromium.TEST 'Sandboxed Song|Snap Artist|Album|${M}/laucke1.flac'`;
  spawn(['unshare', '--user', '--map-root-user', '--mount', 'sh', '-c', inner]);
  let s = null;
  for (let i = 0; i < 40; i++) { await sleep(250); s = n.media.state(); if (s?.art) break; }
  log2('state ' + JSON.stringify({title: s?.title, art: s?.art}));
  ok(!GLib.file_test('/mnt/.org.chromium.Chromium.TEST', GLib.FileTest.EXISTS), 'cover path is private to the player');
  ok(s?.art?.includes('/sb-') && GLib.file_test(s.art, GLib.FileTest.EXISTS), 'artwork copied out of the player\'s private space');
  await sleep(3500);
  await glide(960, 10, 400); await sleep(1500);
  await snap('music-card');
  await glide(960, 900, 300); await sleep(1200);
  await snap('closed-ear');
}

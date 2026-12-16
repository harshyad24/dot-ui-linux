// Films the Writing Tools panel (stand-in model that streams like GPT-OSS), for a preview. Run with ../demo/demo.sh.
//
import St from 'gi://St';
import Meta from 'gi://Meta';

const kids = [];
function spawnApp(argv) {
  const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
  const ctx = global.create_app_launch_context(0, -1);
  for (const kv of ctx.get_environment()) { const i = kv.indexOf('='); launcher.setenv(kv.slice(0, i), kv.slice(i + 1), true); }
  const p = launcher.spawnv(argv); kids.push(p);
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

async function hot(...syms) {
  for (const s of syms) kb.notify_keyval(now(), s, Clutter.KeyState.PRESSED);
  for (const s of [...syms].reverse()) kb.notify_keyval(now(), s, Clutter.KeyState.RELEASED);
  await sleep(120);
}
function findLabel(actor, re) {
  if (actor instanceof St.Label && re.test(actor.text)) return actor;
  for (const c of actor.get_children()) { const f = findLabel(c, re); if (f) return f; }
  return null;
}
const btn = (wt, re) => findLabel(wt.panel, re)?.get_parent();
function spawn(argv) { return spawnApp(argv); }
async function run() {
  const ext = Main.extensionManager.lookup('dot-ui@local');
  const ghost = ext.stateObj._indicator.quickSettingsItems.find(t => t.title === 'Lumi');
  const wt = ghost._wt;
  ptr = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  kb = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
  ptr.notify_absolute_motion(now(), px, py);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  // the stand-in: "asleep" until a tool is picked, a load of ~4 s, then words streaming in
  let st = 'off';
  ghost.prewarm = () => {};
  ghost.writeJob = async (req, progress, onPart) => {
    for (let s = 1; s <= 16; s++) { progress(`Loading GPT-OSS · ${Math.ceil(s / 4)} s`, s / 17); await sleep(250); }
    progress(null); await sleep(900);
    const out = req.text.replace('recieve', 'receive').replace('teh', 'the').replace('Their going', "They're going").replace('alot', 'a lot').replace('definately', 'definitely');
    const w = out.split(/(?<=\s)/);
    for (let i = 1; i <= w.length; i++) { onPart?.(w.slice(0, i).join('')); await sleep(70); }
    await sleep(300);
    return {text: out};
  };
  spawn(['pipewire']); await sleep(800); spawn(['wireplumber']); await sleep(1500);
  const file = OUTDIR + '/draft.txt';
  GLib.file_set_contents(file, 'Hi team, I will recieve teh parcel on Monday. Their going to need alot of space in the store room, so please clear the shelves. I definately want this done before the audit.\n');
  spawnApp(['gnome-text-editor', '--standalone', file]);
  let win = null;
  for (let i = 0; i < 80 && !win; i++) { await sleep(250); win = global.display.list_all_windows().find(w => /TextEditor/i.test(w.get_wm_class() ?? '')); }
  if (!win) return;
  win.move_resize_frame(false, 260, 140, 1000, 620); win.activate(global.get_current_time());
  await sleep(2500);
  const proxy = Main.screenshotUI._screencastProxy;
  await proxy.ScreencastAsync(OUTDIR + '/film', {'draw-cursor': new GLib.Variant('b', true), 'framerate': new GLib.Variant('i', 30)});
  try {
    const fr = win.get_frame_rect();
    await glide(fr.x + 500, fr.y + 260, 600);
    await hot(Clutter.KEY_Control_L, Clutter.KEY_Home);
    await hot(Clutter.KEY_Shift_L, Clutter.KEY_End);
    await sleep(1400);
    if (wt.float) { await goTo(wt.float, 500); await sleep(300); await click(); }
    await sleep(1600);
    for (const re of [/^Proofread$/, /^Improve$/, /^Rewrite$/, /^Friendly$/, /^Summary$/]) { await goTo(btn(wt, re), 260); await sleep(260); }
    await goTo(btn(wt, /^Proofread$/), 300); await sleep(300); await click();
    for (let i = 0; i < 40 && wt._view !== 'result'; i++) await sleep(250);
    await sleep(1500);
    // undo one change
    const rows = []; const walk = a => { if (a instanceof St.Button && /(^| )wt-change( |$)/.test(a.style_class ?? '')) rows.push(a); a.get_children().forEach(walk); }; walk(wt.panel);
    if (rows[2]) { await goTo(rows[2], 400); await sleep(300); await click(); await sleep(1200); await click(); await sleep(800); }
    await goTo(btn(wt, /^Replace$/), 500); await sleep(300); await click();
    await sleep(2500);
  } catch (e) { log2('ERR ' + e + '\n' + e.stack); }
  await proxy.StopScreencastAsync();
  await sleep(1500);
  kids.forEach(k => { try { k.force_exit(); } catch (e) {} });
}

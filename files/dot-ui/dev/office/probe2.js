// Lumi for LibreOffice, end to end: the movable button, the chat panel, Calc preview + Insert, and the Impress
// four steps (content -> visual plan -> FLUX pictures -> assembly). Run through office_film.sh.
import St from 'gi://St';
import Meta from 'gi://Meta';
const DATA = GLib.get_home_dir() + '/dot-ui/dev/office/film-data';
const PROFILE = `-env:UserInstallation=file://${DATA}/profile`;
const kids = [];
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
const vp = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
const now = () => GLib.get_monotonic_time();
const results = [];
function ok(c, w) { results.push(`${c ? 'PASS' : 'FAIL'} ${w}`); log2(results[results.length - 1]); }
function spawnApp(argv) {
  const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
  const ctx = global.create_app_launch_context(0, -1);
  for (const kv of ctx.get_environment()) { const i = kv.indexOf('='); launcher.setenv(kv.slice(0, i), kv.slice(i + 1), true); }
  const p = launcher.spawnv(argv); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' '));
  return p;
}
async function tap(kv) { vk.notify_keyval(now(), kv, Clutter.KeyState.PRESSED); await sleep(22); vk.notify_keyval(now(), kv, Clutter.KeyState.RELEASED); await sleep(28); }
async function type(t) { for (const ch of t) await tap(Clutter.unicode_to_keysym(ch.codePointAt(0))); }
async function move(x, y, steps = 1, from = null) {
  if (from) for (let i = 1; i <= steps; i++) { vp.notify_absolute_motion(now(), from[0] + (x - from[0]) * i / steps, from[1] + (y - from[1]) * i / steps); await sleep(16); }
  else vp.notify_absolute_motion(now(), x, y);
}
async function press() { vp.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED); await sleep(60); }
async function release() { vp.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED); await sleep(60); }
let cap = null;
async function caption(text) {
  if (!cap) {
    cap = new St.Label({style: 'font-family: "NType 82", "Ubuntu Sans"; font-size: 17px; color: white; ' +
      'background-color: rgba(10,10,10,0.9); border: 1px solid rgba(255,255,255,0.16); border-radius: 999px; padding: 10px 22px;', opacity: 0});
    Main.layoutManager.uiGroup.add_child(cap);
  }
  if (cap.opacity > 0) { cap.ease({opacity: 0, duration: 150}); await sleep(170); }
  cap.clutter_text.set_markup(`<span foreground="#D71921">●</span>  ${GLib.markup_escape_text(text, -1)}`);
  const [, w] = cap.get_preferred_width(-1);
  cap.set_position(Math.max(10, Math.round((1920 - w) / 2)), 1010);
  cap.ease({opacity: 255, duration: 220});
}
async function waitWin(re, ms = 60000) {
  for (let i = 0; i < ms / 250; i++) {
    const w = global.display.list_all_windows().find(w => re.test(w.get_title() ?? '') && /office/i.test((w.get_wm_class() ?? '') + (w.get_title() ?? '')));
    if (w) return w;
    await sleep(250);
  }
  return null;
}
const events = [];
async function waitEv(kind, since, ms) {
  for (let i = 0; i < ms / 250; i++) {
    const e = events.slice(since).find(e => e.kind === kind || (Array.isArray(kind) && kind.includes(e.kind)));
    if (e) return e;
    await sleep(250);
  }
  return null;
}


async function run() {
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  const T = Main.extensionManager.lookup('dot-ui@local').stateObj._indicator.quickSettingsItems.find(t => t.title === 'Lumi');
  const O = T._office;
  spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--calc']);
  const win = await waitWin(/Calc/);
  try { win.maximize(); } catch { win.maximize(Meta.MaximizeFlags.BOTH); }
  win.activate(global.get_current_time()); await sleep(3000);
  const cx = O.btn.x + 23, cy = O.btn.y + 23;
  await move(cx, cy, 10, [900, 500]); await sleep(300); await press(); await release(); await sleep(4000);
  const pw = O._panel?.win;
  const dump = tag => log2(tag + ': ' + global.display.list_all_windows().filter(w => /Lumi for/.test(w.get_title() ?? '')).map(w => `[${w === O._panel?.win ? 'cur' : 'other'} hidden=${w.is_hidden()} actor=${w.get_compositor_private()?.visible} rect=${JSON.stringify(w.get_frame_rect())}]`).join(' ') + ' allactors=' + global.get_window_actors().filter(a => /Lumi for/.test(a.meta_window.get_title() ?? '')).length);
  dump('open');
  log2(`panel win ${!!pw} focus-is-panel ${global.display.focus_window === pw} focus=${global.display.focus_window?.get_title()}`);
  await tap(Clutter.KEY_Escape); await sleep(1500); dump('afterEsc');
  log2(`after Esc: actorVisible=${pw?.get_compositor_private()?.visible} hidden=${pw?.is_hidden()} showing=${pw?.showing_on_its_workspace?.()} btn=${O.btn.visible} open=${O._open} focus=${global.display.focus_window?.get_title()}`);
  await move(O.btn.x + 23, O.btn.y + 23, 5, [O.btn.x, O.btn.y]); await press(); await release(); await sleep(2000);
  log2(`reopen: actorVisible=${pw?.get_compositor_private()?.visible} open=${O._open} btn=${O.btn.visible} focus=${global.display.focus_window?.get_title()}`);
  await shot(OUTDIR + '/reopen.png');
}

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
// probe5: does the Lumi button ever show when it should not? A 16 ms watcher logs every change of the button.
async function run() {
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  const T = Main.extensionManager.lookup('dot-ui@local').stateObj._indicator.quickSettingsItems.find(t => t.title === 'Lumi');
  const O = T._office;
  let last = null, t0 = now(), label = '';
  const bad = [];
  const tick = () => {
    const v = O.btn.visible && O.btn.mapped && O.btn.opacity > 0;
    const f = global.display.focus_window;
    const ws = global.workspace_manager.get_active_workspace_index();
    const st = `${v ? 'SHOWN' : 'hidden'} focus="${f?.get_title() ?? '-'}" ov=${Main.overview.visible} ws=${ws}`;
    if (st !== last) {
      log2(`  ${((now() - t0) / 1000).toFixed(0)}ms [${label}] ${st}`);
      const onDoc = f && /LibreOffice (Writer|Calc|Impress)/.test(f.get_title() ?? '') && !f.minimized &&
        f.located_on_workspace(global.workspace_manager.get_active_workspace()) && !Main.overview.visible;
      if (v && !onDoc) bad.push(`${label}: shown while focus="${f?.get_title() ?? '-'}" ov=${Main.overview.visible} ws=${ws}`);
      last = st;
    }
    return true;
  };
  GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, tick);
  const step = async (l, f, ms = 2500) => { label = l; log2(`-- ${l}`); await f(); await sleep(ms); };

  spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--writer']);
  const win = await waitWin(/Writer/);
  win.activate(global.get_current_time()); await sleep(3500);
  await step('overview in', () => Main.overview.show());
  await step('overview out', () => Main.overview.hide());
  await step('app grid in', () => Main.overview.showApps());
  await step('app grid out', () => Main.overview.hide());
  await step('open chat', () => O.open(), 4000);
  await step('overview in (chat open)', () => Main.overview.show());
  await step('overview out (chat open)', () => Main.overview.hide());
  await step('collapse chat', () => O._tell({type: 'click', sel: '#collapse'}));
  await step('overview in', () => Main.overview.show());
  await step('overview out', () => Main.overview.hide());
  // to an empty workspace and back
  const wm = global.workspace_manager;
  await step('overview in', () => Main.overview.show(), 1200);
  await step('switch to empty workspace 2', () => wm.get_workspace_by_index(1)?.activate(global.get_current_time()), 1200);
  await step('overview out on ws2', () => Main.overview.hide());
  await step('back to ws1', () => wm.get_workspace_by_index(0).activate(global.get_current_time()));
  await step('open chat again', () => O.open(), 3000);
  await step('close Writer with chat open', () => win.delete(global.get_current_time()), 4000);
  const dlg = global.display.focus_window;
  log2(`after close focus=${dlg?.get_title()} type=${dlg?.get_window_type()}`);
  await step('overview in after close', () => Main.overview.show());
  await step('overview out after close', () => Main.overview.hide());
  await step('app grid in after close', () => Main.overview.showApps());
  await step('app grid out after close', () => Main.overview.hide());
  ok(bad.length === 0, `button never shown off a document (${bad.length} times)`);
  bad.forEach(b => log2('   BAD ' + b));
}

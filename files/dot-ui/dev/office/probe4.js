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
// probe4: the new writing tools, revised draft, table + chart preview, sparkle button hidden in the overview.
// Replays REAL model output saved by the scratch test (drafts.json) into the panel: no made-up content.
async function run() {
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  vp.notify_absolute_motion(now(), 1800, 500);
  const [, raw] = GLib.file_get_contents(GLib.get_home_dir() + '/dot-ui/dev/office/probe-data.json');
  const data = JSON.parse(new TextDecoder().decode(raw));
  const T = Main.extensionManager.lookup('dot-ui@local').stateObj._indicator.quickSettingsItems.find(t => t.title === 'Lumi');
  const O = T._office;
  ok(!!O, 'office button exists');
  spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--writer']);
  const win = await waitWin(/Writer/);
  if (!win) return;
  try { win.maximize(); } catch { win.maximize(Meta.MaximizeFlags.BOTH); }
  win.activate(global.get_current_time());
  await sleep(4000);
  ok(O.btn.visible, 'sparkle button shown on Writer');
  await shot(OUTDIR + '/01-button.png');
  Main.overview.show(); await sleep(1500);
  ok(!O.btn.visible, 'button hidden in the overview');
  await shot(OUTDIR + '/02-overview.png');
  Main.overview.showApps?.(); await sleep(1500);
  ok(!O.btn.visible, 'button hidden in the app grid');
  await shot(OUTDIR + '/03-appgrid.png');
  Main.overview.hide(); await sleep(1500);
  win.activate(global.get_current_time()); await sleep(800);
  ok(O.btn.visible, 'button back on Writer');
  win.minimize(); await sleep(1200);
  ok(!O.btn.visible, 'button hidden when Writer is minimised');
  win.unminimize(); win.activate(global.get_current_time()); await sleep(1500);
  O.open();
  for (let i = 0; i < 60 && !O._panel?.win; i++) await sleep(250);
  await sleep(2500);
  ok(!!O._panel?.win, 'panel opened');
  const say = ev => O._tell({type: 'lumi', ev: {...ev, ev: 'office', id: '*'}});
  say({kind: 'draft', app: 'writer', draft: data.d1}); await sleep(1200);
  await shot(OUTDIR + '/04-draft1.png');
  say({kind: 'draft', app: 'writer', draft: data.d2}); await sleep(1200);
  O._tell({type: 'scroll', top: 0}); await sleep(600);
  await shot(OUTDIR + '/05-revised.png');
  O._tell({type: 'click', sel: '[data-a=tone-menu][data-v=part-tool]', n: 1}); await sleep(600);
  O._tell({type: 'click', sel: '.part', n: 1}); await sleep(200);
  await shot(OUTDIR + '/06-tone-menu.png');
  if (data.expand) {
    say({...data.expand, id: '*', kind: 'rewrite'}); await sleep(900);
    O._tell({type: 'click', sel: '.sugg2', n: 0}); await sleep(600);
    await shot(OUTDIR + '/07-expand-suggestion.png');
  }
  O._tell({type: 'click', sel: '.sheet', n: 0}); await sleep(700);
  await shot(OUTDIR + '/08-table.png');
  O._tell({type: 'click', sel: '.chart', n: 0}); await sleep(700);
  await shot(OUTDIR + '/08b-chart.png');
  if (data.sel) {
    say({...data.sel, id: '*', kind: 'rewrite'}); await sleep(900);
    O._tell({type: 'scroll', top: 99999}); await sleep(900);
    await shot(OUTDIR + '/09-selection-card.png');
  }
}

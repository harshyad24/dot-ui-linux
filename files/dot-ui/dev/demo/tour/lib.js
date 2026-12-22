// Shared helpers for the full-tour film (tour/run.sh glues this in front of each part).
// Real pointer and keyboard (virtual devices) drive the real extensions; the shell's own recorder films.
// Each rec()/cut() pair makes one clip, so long waits for the model are left out of the film.
import St from 'gi://St';
import Meta from 'gi://Meta';

const kids = [];
// GUI apps start as their own user services: the test shell is launched from the VS Code snap, and every child
// would carry its security label, so GNOME would file the window under "Visual Studio Code" (dock, Screen time)
const units = [];
const KEEP = ['WAYLAND_DISPLAY', 'DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME',
  'XDG_STATE_HOME', 'XDG_DATA_DIRS', 'GSETTINGS_BACKEND', 'HOME', 'PATH', 'USER', 'GDK_DEBUG', 'GTK_USE_PORTAL', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP'];
function spawnApp(argv, env = {}) {
  const gui = !/^(pipewire|wireplumber|python3)$/.test(argv[0]) || /(dot_ui|studio)\.py$/.test(argv[1] ?? '');
  const l = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
  const ctx = global.create_app_launch_context(0, -1);
  const all = {};
  for (const kv of ctx.get_environment()) { const i = kv.indexOf('='); all[kv.slice(0, i)] = kv.slice(i + 1); }
  Object.assign(all, env);
  for (const [k, v] of Object.entries(all)) l.setenv(k, v, true);
  if (gui) {
    const unit = `dotuifilm-${GLib.get_monotonic_time()}`;
    units.push(unit);
    GLib.file_set_contents(OUTDIR + '/units', units.join(' '));
    const set = Object.entries(all).filter(([k]) => KEEP.includes(k) || k in env).map(([k, v]) => `--setenv=${k}=${v}`);
    l.setenv('XDG_RUNTIME_DIR', `/run/user/${new Gio.Credentials().get_unix_user()}`, true);
    argv = ['systemd-run', '--user', '--quiet', '--collect', `--unit=${unit}`, ...set, ...argv];
  }
  const p = l.spawnv(argv); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' '));
  return p;
}
function stopUnits() {
  for (const u of units) try { GLib.spawn_command_line_sync(`env XDG_RUNTIME_DIR=/run/user/${new Gio.Credentials().get_unix_user()} systemctl --user stop ${u}`); } catch {}
}
const now = () => GLib.get_monotonic_time();
const seat = Clutter.get_default_backend().get_default_seat();
const ptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
const kb = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
let px = 1500, py = 600;
async function glide(x, y, ms = 600) {
  const x0 = px, y0 = py, n = Math.max(1, Math.round(ms / 16));
  for (let i = 1; i <= n; i++) {
    const t = i / n, e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    px = x0 + (x - x0) * e; py = y0 + (y - y0) * e;
    ptr.notify_absolute_motion(now(), px, py);
    await sleep(16);
  }
}
const center = a => { const [x, y] = a.get_transformed_position(); const [w, h] = a.get_transformed_size(); return [x + w / 2, y + h / 2]; };
async function goTo(actor, ms = 500) { const [x, y] = center(actor); await glide(x, y, ms); }
async function press() { ptr.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED); await sleep(60); }
async function release() { ptr.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED); await sleep(60); }
async function click() { await press(); await sleep(40); await release(); await sleep(60); }
async function wheel(dir) { ptr.notify_discrete_scroll(now(), dir, Clutter.ScrollSource.WHEEL); await sleep(40); }
async function tap(kv) { kb.notify_keyval(now(), kv, Clutter.KeyState.PRESSED); await sleep(22); kb.notify_keyval(now(), kv, Clutter.KeyState.RELEASED); await sleep(28); }
async function type(t, gap = 0) {
  for (const ch of t) { await tap(ch === '\n' ? Clutter.KEY_Return : Clutter.unicode_to_keysym(ch.codePointAt(0))); if (gap) await sleep(gap); }
}
async function hot(...syms) {
  for (const s of syms) kb.notify_keyval(now(), s, Clutter.KeyState.PRESSED);
  await sleep(30);
  for (const s of [...syms].reverse()) kb.notify_keyval(now(), s, Clutter.KeyState.RELEASED);
  await sleep(120);
}
async function selectBack(n) {
  kb.notify_keyval(now(), Clutter.KEY_Shift_L, Clutter.KeyState.PRESSED); await sleep(30);
  for (let i = 0; i < n; i++) await tap(Clutter.KEY_Left);
  kb.notify_keyval(now(), Clutter.KEY_Shift_L, Clutter.KeyState.RELEASED); await sleep(30);
}
const results = [];
function ok(c, w) { results.push(`${c ? 'PASS' : 'FAIL'} ${w}`); log2(results[results.length - 1]); }

// captions: a Nothing-style pill near the bottom
let cap = null;
async function caption(text, y = 952) {
  if (!cap) {
    cap = new St.Label({style: 'font-family: "NType 82", "Ubuntu Sans"; font-size: 19px; color: white; ' +
      'background-color: rgba(10,10,10,0.9); border: 1px solid rgba(255,255,255,0.18); border-radius: 999px; padding: 11px 24px;', opacity: 0});
    Main.layoutManager.uiGroup.add_child(cap);
  }
  Main.layoutManager.uiGroup.set_child_above_sibling(cap, null);
  if (cap.opacity > 0) { cap.ease({opacity: 0, duration: 150}); await sleep(170); }
  cap.clutter_text.set_markup(`<span foreground="#D71921">●</span>  ${GLib.markup_escape_text(text, -1)}`);
  const [, w] = cap.get_preferred_width(-1);
  cap.set_position(Math.max(10, Math.round((1920 - w) / 2)), y);
  cap.ease({opacity: 255, duration: 220});
}
function hideCaption() { cap?.ease({opacity: 0, duration: 150}); }

// clips: tour-NN-name-K.mp4, joined per chapter later
const proxy = () => Main.screenshotUI._screencastProxy;
let recOn = false, clipN = 0;
async function rec(chapter) {
  if (recOn) return;
  const name = `${OUTDIR}/clip-${String(++clipN).padStart(3, '0')}-${chapter}`;
  const [okk, file] = await proxy().ScreencastAsync(name, {'draw-cursor': new GLib.Variant('b', true), 'framerate': new GLib.Variant('i', 30)});
  recOn = okk; log2(`rec ${chapter} ${okk} ${file}`);
}
async function cut() { if (!recOn) return; await proxy().StopScreencastAsync(); recOn = false; await sleep(400); }
let shotN = 0;
async function snap(name) { await shot(`${OUTDIR}/shot-${String(++shotN).padStart(2, '0')}-${name}.png`); }

async function settle() {
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  ptr.notify_absolute_motion(now(), px, py);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) {
    if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++;
    await sleep(250);
  }
  spawnApp(['pipewire']); await sleep(800); spawnApp(['wireplumber']); await sleep(1500);
}
// the Wi-Fi tile shows the network's name: keep it out of a public film
function hideNetworkName() {
  const grid = Main.panel.statusArea.quickSettings.menu._grid;
  for (const t of grid.get_children())
    if (/Wi-?Fi|Network|Wired|Ethernet/i.test(`${t.title ?? ''} ${t.constructor?.name ?? ''}`)) { t.hide(); t.connect('show', a => a.hide()); }
}
const lumi = () => Main.extensionManager.lookup('dot-ui@local').stateObj._indicator.quickSettingsItems.find(t => t.title === 'Lumi');
function findLabel(actor, re) {
  if (actor instanceof St.Label && re.test(actor.text)) return actor;
  for (const c of actor.get_children()) { const f = findLabel(c, re); if (f) return f; }
  return null;
}
async function waitFor(fn, ms, step = 250) { for (let i = 0; i < ms / step; i++) { if (fn()) return true; await sleep(step); } return !!fn(); }
async function waitWin(fn, ms = 60000) {
  let w = null;
  await waitFor(() => (w = global.display.list_all_windows().find(fn)), ms);
  return w;
}
function finish() {
  stopUnits();
  log2(results.join('\n'));
  try { Gio.File.new_for_path(GLib.get_user_runtime_dir() + '/ghost-daemon.log').copy(Gio.File.new_for_path(OUTDIR + '/daemon.log'), Gio.FileCopyFlags.OVERWRITE, null, null); } catch {}
}

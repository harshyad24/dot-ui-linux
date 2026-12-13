// End to end: dot-ui > Widgets in the test shell, drag the Large Clock card out onto the desktop.
const kids = [];
function spawnEnv(argv, env) {
  const l = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
  for (const [k, v] of Object.entries(env)) l.setenv(k, v, true);
  const p = l.spawnv(argv); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' '));
  return p;
}
let ptr; let px = 960, py = 540;
const now = () => GLib.get_monotonic_time();
async function glide(x, y, ms = 600) {
  const x0 = px, y0 = py, n = Math.max(1, Math.round(ms / 16));
  for (let i = 1; i <= n; i++) {
    const t = i / n, e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    px = x0 + (x - x0) * e; py = y0 + (y - y0) * e;
    ptr.notify_absolute_motion(now(), px, py); await sleep(16);
  }
}
async function run() {
  ptr = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 20; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const mgr = Main.extensionManager.lookup('nothing-widgets@local').stateObj;
  const dx = Main.extensionManager.lookup('dot-ui@local');
  log2('dot-ui ext state ' + dx?.state + ' err ' + (dx?.error || '') + ' tiles ' + Main.panel.statusArea.quickSettings._indicators.get_children().length);
  mgr.config.widgets['clock-large'] = false; mgr._saveConfig(); mgr._build();
  spawnEnv(['pipewire'], {}); await sleep(800); spawnEnv(['wireplumber'], {}); await sleep(2500);
  spawnEnv(['python3', GLib.build_filenamev([GLib.get_home_dir(), 'dot-ui', 'app', 'dot_ui.py'])], {DOTUI_PAGE: 'widgets', WEBKIT_DISABLE_COMPOSITING_MODE: '1'});
  let win = null;
  for (let i = 0; i < 80 && !win; i++) { await sleep(250); win = global.display.list_all_windows().find(w => w.title === 'DOT-UI'); }
  if (!win) { log2('no window'); return; }
  await sleep(6000);
  const r = win.get_frame_rect();
  log2(`window ${r.x},${r.y} ${r.width}x${r.height}`);
  await shot(OUTDIR + '/1-page.png');
  const proxy = Main.screenshotUI._screencastProxy;
  await proxy.ScreencastAsync(OUTDIR + '/drag', {'draw-cursor': new GLib.Variant('b', true), 'framerate': new GLib.Variant('i', 30)});
  // first card (Large Clock): its preview stage
  const cx = r.x + (parseInt(GLib.getenv('CARD_X') || '0') || 400), cy = r.y + (parseInt(GLib.getenv('CARD_Y') || '0') || 275);
  await glide(cx, cy, 700); await sleep(400);
  ptr.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED); await sleep(150);
  await glide(cx + 40, cy + 30, 300);
  await glide(1720, 880, 1600);
  await sleep(300);
  await shot(OUTDIR + '/2-dragging.png');
  log2('ghost: ' + !!mgr._gdrag + ' src opacity ' + win.get_compositor_private().opacity);
  ptr.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
  await sleep(1800);
  await shot(OUTDIR + '/3-dropped.png');
  log2('after: on=' + mgr.config.widgets['clock-large'] + ' pos=' + JSON.stringify(mgr.config.positions['clock-large']) + ' drag=' + !!mgr._gdrag);
  await glide(1100, 700, 600); await sleep(1500);
  const [stopped] = await proxy.StopScreencastAsync();
  await shot(OUTDIR + '/4-after.png');
}

// What would a public film show? Screens of the desktop, Quick Settings, notch and every DOT-UI page.
const kids = [];
function spawnEnv(argv, env = {}) {
  const l = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
  const ctx = global.create_app_launch_context(0, -1);
  for (const kv of ctx.get_environment()) { const i = kv.indexOf('='); l.setenv(kv.slice(0, i), kv.slice(i + 1), true); }
  for (const [k, v] of Object.entries(env)) l.setenv(k, v, true);
  const p = l.spawnv(argv); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' '));
  return p;
}
const now = () => GLib.get_monotonic_time();
async function run() {
  const ptr = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  ptr.notify_absolute_motion(now(), 960, 600);
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  await sleep(6000);
  await shot(OUTDIR + '/a-desktop.png');
  const qs = Main.panel.statusArea.quickSettings;
  qs.menu.open(); await sleep(1500);
  await shot(OUTDIR + '/b-qs.png');
  qs.menu.close(); await sleep(800);
  const n = Main.extensionManager.lookup('dot-ui@local').stateObj._notch;
  ptr.notify_absolute_motion(now(), 960, 12); await sleep(1500);
  await shot(OUTDIR + '/c-notch.png');
  for (const k of ['calendar', 'clipboard', 'terminal']) { n.pages.select(k); await sleep(900); await shot(OUTDIR + `/c-notch-${k}.png`); }
  ptr.notify_absolute_motion(now(), 960, 700); await sleep(1000);
  for (const page of ['storage', 'wellbeing', 'gpu', 'widgets', 'notch', 'ghost', 'quickshare', 'devices']) {
    const p = spawnEnv(['python3', GLib.get_home_dir() + '/dot-ui/app/dot_ui.py'], {DOTUI_PAGE: page, WEBKIT_DISABLE_COMPOSITING_MODE: '1'});
    let win = null;
    for (let i = 0; i < 80 && !win; i++) { await sleep(250); win = global.display.list_all_windows().find(w => w.title === 'DOT-UI'); }
    await sleep(page === 'storage' ? 9000 : 4000);
    await shot(OUTDIR + `/d-${page}.png`);
    win?.delete(global.get_current_time()); await sleep(800); try { p.force_exit(); } catch (e) {}
    await sleep(500);
  }
  log2('probe done');
}

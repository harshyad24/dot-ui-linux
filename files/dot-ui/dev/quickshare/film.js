import St from 'gi://St';
// The island (Cartouche) takes over banners, so the Accept button is looked for anywhere on screen.
// Film Quick Share in the test shell: tile, an incoming file from a stand-in phone, accept, the send window.
const kids = [];
function spawnEnv(argv, env = {}) {
  const l = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
  for (const [k, v] of Object.entries(env)) l.setenv(k, v, true);
  const p = l.spawnv(argv); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' '));
  return p;
}
let ptr; let px = 1500, py = 600;
const now = () => GLib.get_monotonic_time();
async function glide(x, y, ms = 500) {
  const x0 = px, y0 = py, n = Math.max(1, Math.round(ms / 16));
  for (let i = 1; i <= n; i++) { const t = i / n, e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    px = x0 + (x - x0) * e; py = y0 + (y - y0) * e; ptr.notify_absolute_motion(now(), px, py); await sleep(16); }
}
const center = a => { const [x, y] = a.get_transformed_position(); const [w, h] = a.get_transformed_size(); return [x + w / 2, y + h / 2]; };
async function click() { ptr.notify_button(now(), 1, Clutter.ButtonState.PRESSED); await sleep(90); ptr.notify_button(now(), 1, Clutter.ButtonState.RELEASED); await sleep(60); }
async function clickOn(a) { const [x, y] = center(a); await glide(x, y); await sleep(250); await click(); }
function findButton(root, label) {
  if (!root) return null;
  if (root instanceof St.Button && root.mapped && (root.label === label || root.get_child?.()?.text === label)) return root;
  for (const c of root.get_children?.() ?? []) { const r = findButton(c, label); if (r) return r; }
  return null;
}
async function acceptBanner(tag) {
  let b = null;
  for (let i = 0; i < 60 && !b; i++) { await sleep(250); b = findButton(Main.uiGroup, 'Accept'); }
  await sleep(900);
  await shot(OUTDIR + `/${tag}-ask.png`);
  log2(`${tag}: accept button ${!!b}`);
  if (b) await clickOn(b);
}
async function run() {
  ptr = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 16; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const ext = Main.extensionManager.lookup('dot-ui@local');
  const tog = ext.stateObj._indicator.quickSettingsItems.find(t => t.title === 'Quick Share');
  log2('tile ' + !!tog + ' checked ' + tog?.checked);
  // receive into the test folder, never the real Downloads
  GLib.setenv('DOTUI_QS_DIR', OUTDIR + '/Downloads', true);
  tog.checked = false; await sleep(1500); tog.checked = true;
  for (let i = 0; i < 40 && tog.subtitle !== 'Visible'; i++) await sleep(250);
  log2('subtitle ' + tog.subtitle + ' / ' + tog._status.text);
  spawnEnv(['pipewire']); await sleep(800); spawnEnv(['wireplumber']); await sleep(2500);
  const proxy = Main.screenshotUI._screencastProxy;
  await proxy.ScreencastAsync(OUTDIR + '/quickshare', {'draw-cursor': new GLib.Variant('b', true), 'framerate': new GLib.Variant('i', 30)});
  try {
    const qs = Main.panel.statusArea.quickSettings;
    qs.menu.open(); await sleep(900); tog.menu.open(); await sleep(1400);
    await shot(OUTDIR + '/1-tile.png');
    qs.menu.close(); await sleep(700);
    // phone -> laptop
    spawnEnv(['python3', DEMO.replace('/demo', '/quickshare') + '/fake_phone.py', 'Pixel 9 (test)', '/usr/share/backgrounds/warty-final-ubuntu.png']);
    await acceptBanner('2');
    await sleep(3500);
    await shot(OUTDIR + '/3-received.png');
    log2('received: ' + GLib.spawn_command_line_sync('ls ' + GLib.shell_quote(OUTDIR + '/Downloads'))[1].toString().trim());
    qs.menu.open(); await sleep(900); tog.menu.open(); await sleep(1200); await shot(OUTDIR + '/3b-menu.png'); qs.menu.close(); await sleep(700);
    // laptop -> "phone" (the test laptop's own receiver stands in for the phone)
    spawnEnv(['python3', GLib.get_home_dir() + '/dot-ui/quickshare/qs_send.py', '/usr/share/backgrounds/warty-final-ubuntu.png'], {DOTUI_QS_SHOW_SELF: '1'});
    let win = null;
    for (let i = 0; i < 60 && !win; i++) { await sleep(250); win = global.display.list_all_windows().find(w => w.title === 'Quick Share'); }
    await sleep(4000);
    await shot(OUTDIR + '/4-send.png');
    log2('send window ' + !!win);
    if (win) {
      const r = win.get_frame_rect();
      log2(`send window ${r.x},${r.y} ${r.width}x${r.height}`);
      // the first device row: below the "Sending" group
      await glide(r.x + r.width / 2, r.y + Number(GLib.getenv('ROW_Y') || 294), 600); await sleep(300); await click();
      await acceptBanner('5');
      await sleep(3000);
      await shot(OUTDIR + '/6-sent.png');
    }
  } catch (e) { log2('ERR ' + e + e.stack); }
  const [stopped] = await proxy.StopScreencastAsync();
  log2('files: ' + JSON.stringify(Gio.File.new_for_path(OUTDIR + '/Downloads').query_exists(null)));
}

const kids = [];
async function openPage(page) {
  const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
  const ctx = global.create_app_launch_context(0, -1);
  for (const kv of ctx.get_environment()) { const i = kv.indexOf('='); launcher.setenv(kv.slice(0, i), kv.slice(i + 1), true); }
  launcher.setenv('DOTUI_PAGE', page, true);
  const p = launcher.spawnv(['python3', GLib.get_home_dir() + '/dot-ui/app/dot_ui.py']); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' '));
  let win = null;
  for (let i = 0; i < 60 && !win; i++) { await sleep(250); win = global.get_window_actors().map(a => a.meta_window).find(w => (w.get_title() || '').includes('DOT-UI') || (w.get_wm_class() || '').toLowerCase().includes('dotui')); }
  if (win) { win.move_resize_frame(false, 160, 60, 1600, 960); win.activate(global.get_current_time()); }
  await sleep(3500); await shot(OUTDIR + `/${page}.png`);
  log2(page + ' window ' + !!win);
  p.force_exit(); await sleep(800);
}
async function run() {
  if (globalThis.__gt) await new Promise(() => {}); globalThis.__gt = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  await sleep(1000);
  for (const p of ['devices', 'ghost', 'quickshare']) await openPage(p);
}

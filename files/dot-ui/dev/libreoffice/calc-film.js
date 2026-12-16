// Films Ghost's "Formula from words" in the real LibreOffice Calc with the real GPT-OSS (run with ../demo/demo.sh,
// after calc_film.sh has built film-data/). calc_film.py drives Calc and writes the captions; this shows them.
import St from 'gi://St';
import Meta from 'gi://Meta';

const DATA = GLib.get_home_dir() + '/dot-ui/dev/libreoffice/film-data';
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
let cap = null;
async function caption(text, mark) {
  if (!cap) {
    cap = new St.Label({style: 'font-family: "Ubuntu Sans"; font-size: 17px; font-weight: 600; color: white; ' +
      'background-color: rgba(10,10,10,0.88); border: 1px solid rgba(255,255,255,0.16); border-radius: 999px; padding: 10px 22px;',
      opacity: 0});
    Main.layoutManager.uiGroup.add_child(cap);
  }
  if (cap.opacity > 0) { cap.ease({opacity: 0, duration: 150}); await sleep(170); }
  const dot = mark === 'ok' ? '<span foreground="#4cd889">✓</span>' : mark === 'bad' ? '<span foreground="#ff6b63">✗</span>'
    : '<span foreground="#D71921">●</span>';
  cap.clutter_text.set_markup(`${dot}  ${GLib.markup_escape_text(text, -1)}`);
  const [, w] = cap.get_preferred_width(-1);
  cap.set_position(Math.max(10, Math.round((1920 - w) / 2)), 905);
  cap.ease({opacity: 255, duration: 220});
}

async function run() {
  const ptr = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  ptr.notify_absolute_motion(now(), 1700, 700);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  spawnApp(['pipewire']); await sleep(800); spawnApp(['wireplumber']); await sleep(1500);
  spawnApp(['soffice', `-env:UserInstallation=file://${DATA}/profile`, '--norestore', '--nologo',
    '--accept=pipe,name=ghostfilm;urp;', `${DATA}/tables.ods`]);
  let win = null;
  for (let i = 0; i < 160 && !win; i++) {
    await sleep(250);
    win = global.display.list_all_windows().find(w => /libreoffice|soffice/i.test(w.get_wm_class() ?? '') && /tables/i.test(w.get_title() ?? ''));
  }
  log2('window ' + (win ? win.get_wm_class() + ' ' + win.get_title() : 'NONE'));
  if (!win) return;
  try { win.maximize(); } catch { win.maximize(Meta.MaximizeFlags.BOTH); }
  win.activate(global.get_current_time());
  await sleep(5000);
  const proxy = Main.screenshotUI._screencastProxy;
  await proxy.ScreencastAsync(OUTDIR + '/film', {'draw-cursor': new GLib.Variant('b', false), 'framerate': new GLib.Variant('i', 30)});
  GLib.unlink(DATA + '/caption.txt');
  spawnApp(['python3', GLib.get_home_dir() + '/dot-ui/dev/libreoffice/calc_film.py', DATA]);
  let last = 0;
  const t0 = now();
  try {
    while (now() - t0 < 1500e6) {
      await sleep(150);
      let c;
      try { c = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(DATA + '/caption.txt')[1])); } catch { continue; }
      if (c.n === last) continue;
      last = c.n;
      if (c.text === 'END') break;
      log2(`${((now() - t0) / 1e6).toFixed(1)}s ${c.mark ?? ''} ${c.text}`);
      await caption(c.text, c.mark);
    }
  } catch (e) { log2('ERR ' + e + '\n' + e.stack); }
  await sleep(1500);
  await proxy.StopScreencastAsync();
  await sleep(1500);
  kids.forEach(k => { try { k.force_exit(); } catch (e) {} });
}

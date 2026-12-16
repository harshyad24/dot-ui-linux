// Drives the real Ghost tile (dot-ui@local) in a headless shell: F5, real GPT-OSS, previews, timer, F5 to unload.
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
async function tap(kv) { vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.PRESSED); await sleep(30); vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.RELEASED); await sleep(30); }
async function typeText(s) { for (const ch of s) await tap(Clutter.unicode_to_keysym(ch.codePointAt(0))); }
function findToggle() {
  const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); };
  walk(Main.panel.statusArea.quickSettings.menu.box); return out[0];
}
const kids = [];
function spawn(argv) { const p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' ')); }
function sh(cmd) { try { const [, o] = GLib.spawn_command_line_sync(cmd); return new TextDecoder().decode(o).trim(); } catch (e) { return String(e); } }
async function run() {
  if (globalThis.__gt) await new Promise(() => {}); globalThis.__gt = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  await sleep(1500);
  const T = findToggle(); log2('toggle ' + !!T + ' subtitle=' + T?.subtitle);
  const qs = Main.panel.statusArea.quickSettings;
  qs.menu.open(); await sleep(800); await shot(OUTDIR + '/a-tile.png');
  T.menu.open(); await sleep(800); await shot(OUTDIR + '/b-menu.png'); T.menu.close(); qs.menu.close(); await sleep(600);
  spawn(['pipewire']); await sleep(800); spawn(['wireplumber']); await sleep(2500);
  const proxy = Main.screenshotUI._screencastProxy;
  await proxy.ScreencastAsync(OUTDIR + '/ghost', {'draw-cursor': new GLib.Variant('b', false), 'framerate': new GLib.Variant('i', 30)});
  // previews while asleep, adaptive shape
  for (const k of ['thinking', 'long', 'music']) { T._tryLayout(k); await sleep(1500); await shot(OUTDIR + `/c-${k}.png`); await sleep(800); }
  await sleep(6000);
  log2('vram before ' + sh('nvidia-smi --query-gpu=memory.used --format=csv,noheader'));
  // F5 → real load
  await tap(Clutter.KEY_F5); await sleep(3000); await shot(OUTDIR + '/d-loading.png'); log2('state after F5 ' + T._state);
  for (let i = 0; i < 120 && T._state !== 'awake'; i++) await sleep(500);
  log2('awake=' + (T._state === 'awake') + ' vram ' + sh('nvidia-smi --query-gpu=memory.used --format=csv,noheader'));
  await sleep(800); await shot(OUTDIR + '/e-entry.png');
  await typeText('Give me 3 short tips to focus while studying'); await sleep(400); await shot(OUTDIR + '/f-typed.png');
  await tap(Clutter.KEY_Return);
  await sleep(1200); await shot(OUTDIR + '/g-thinking.png');
  for (let i = 0; i < 120 && !(T._v.text.text.startsWith('Done') || T._v.text.text.startsWith('No answer')); i++) { await sleep(500); if (i === 6) await shot(OUTDIR + '/h-writing.png'); }
  await sleep(600); await shot(OUTDIR + '/i-answer.png'); log2('answer: ' + T._v.body.text.slice(0, 300));
  // rule-based command: no model
  T._openEntry(); await sleep(300); await typeText('timer 5 sec'); await tap(Clutter.KEY_Return); await sleep(1500); await shot(OUTDIR + '/j-timer.png');
  await sleep(5500); await shot(OUTDIR + '/k-timesup.png');
  // cat face + forced notch
  T._conf.face = 'cat'; MAIN_SET(T); await sleep(6000); await shot(OUTDIR + '/l-cat.png');
  // F5 → unload
  await tap(Clutter.KEY_F5); await sleep(1500); await shot(OUTDIR + '/m-sleep.png');
  for (let i = 0; i < 40 && T._state !== 'off'; i++) await sleep(500);
  await sleep(1500);
  log2('state ' + T._state + ' vram after ' + sh('nvidia-smi --query-gpu=memory.used --format=csv,noheader') + ' llama left: ' + (sh('pgrep -f llama-server.*8090') || 'none'));
  await shot(OUTDIR + '/n-after.png');
  await proxy.StopScreencastAsync();
  log2('ok');
}
function MAIN_SET(T) { const item = T.menu._getMenuItems().find(i => i.label?.text === 'Cat'); item?.activate(Clutter.get_current_event()); log2('cat item ' + !!item); }

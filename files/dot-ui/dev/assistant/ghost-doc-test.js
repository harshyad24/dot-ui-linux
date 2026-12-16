// Ghost reads the desktop widgets, and reads / edits the document in Text Editor (real model).
let St;
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
async function tap(kv) { vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.PRESSED); await sleep(25); vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.RELEASED); await sleep(25); }
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
async function run() {
  St = (await import('gi://St')).default;
  if (globalThis.__gd) await new Promise(() => {}); globalThis.__gd = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const mgr = Main.extensionManager.lookup('nothing-widgets@local').stateObj;
  mgr.config.city = 'London'; mgr.config.weatherAutoLocation = false; mgr._saveConfig(); mgr._build();
  GLib.mkdir_with_parents(GLib.get_user_data_dir() + '/dot-ui', 0o700);
  GLib.file_set_contents(GLib.get_user_data_dir() + '/dot-ui/todo.json', JSON.stringify({items: [{id: 'a1', text: 'Renew passport', done: false, added: 0, doneAt: null}]}));
  await sleep(7000);
  const T = findToggle();
  T._conf.input = 'typing'; T._conf.brain = 'agent';
  GLib.file_set_contents(GLib.get_user_config_dir() + '/dot-ui/ghost.json', JSON.stringify(T._conf));
  T._skillAsk('what time is it'); await sleep(500);
  const S = T._skills;
  log2('WIDGET FACTS:\n' + await S.widgetFacts());
  const ui = {say: () => {}};
  const R = async p => { const j = S.parse(p); const t0 = GLib.get_monotonic_time(); const out = j ? await S.run(j, ui) : null;
    log2(`> ${p}  [${j ? j.kind + '/' + (j.op ?? j.quick ?? '') : 'not a skill'}] ${((GLib.get_monotonic_time() - t0) / 1e6).toFixed(1)}s -> ${out ? out.text + (out.body ? ' | ' + out.body.replace(/\n/g, ' / ') : '') : ''}`); };
  await tap(Clutter.KEY_F5);
  for (let i = 0; i < 400 && T._state !== 'awake'; i++) await sleep(250);
  log2('state ' + T._state);
  for (const p of ["what's the weather", 'will it rain tomorrow', 'do I need an umbrella this week', "how's my system doing", 'brief me']) await R(p);
  Gio.AppInfo.create_from_commandline('gnome-text-editor --new-window', null, 0).launch([], null);
  await sleep(4000);
  const act = a => new Promise(r => T._hands.act(a, r));
  await act({name: 'Click', args: {box: [0.5, 0.5]}});
  await act({name: 'Type', args: {content: 'Shopping\nMilk\nBread\nEggs\nRice\n'}});
  await sleep(400);
  for (const p of ['add milk to my list', 'fix the grammar', 'write a poem about rain', 'what time is it', 'open files', 'play music', 'make it more formal'])
    log2(`  parse with editor in front: ${JSON.stringify(p)} -> ${JSON.stringify(S.parse(p))}`);
  const doc = async () => { await act({name: 'Hotkey', args: {keys: ['ctrl', 'a']}}); await act({name: 'Hotkey', args: {keys: ['ctrl', 'c']}}); await sleep(250);
    const t = await new Promise(r => St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, x) => r(x))); await act({name: 'Hotkey', args: {keys: ['ctrl', 'End']}}); return t; };
  for (const p of ['read it', 'how many items are on the list', "what's on line 3", 'replace the third line with Butter', 'add Apples at the end',
      'delete the first line', 'change Rice to Basmati rice', 'in the text editor, sort the list alphabetically', 'make it a numbered list', 'add a title Groceries at the top']) {
    await R(p);
    log2('     doc: ' + JSON.stringify(await doc()));
  }
  await shot(OUTDIR + '/doc.png');
  await tap(Clutter.KEY_F5); for (let i = 0; i < 60 && T._state !== 'off'; i++) await sleep(250);
  try { Gio.File.new_for_path(GLib.get_user_runtime_dir() + '/ghost-daemon.log').copy(Gio.File.new_for_path(OUTDIR + '/agent.log'), Gio.FileCopyFlags.OVERWRITE, null, null); } catch (e) {}
}

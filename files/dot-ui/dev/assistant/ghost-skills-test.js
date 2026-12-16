// Ghost skills with the real model: parse table, info, and language/writing jobs in Text Editor.
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
async function tap(kv) { vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.PRESSED); await sleep(25); vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.RELEASED); await sleep(25); }
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
let St;
async function run() {
  St = (await import('gi://St')).default;
  if (globalThis.__gs) await new Promise(() => {}); globalThis.__gs = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const T = findToggle();
  T._conf.input = 'typing'; T._conf.brain = 'agent';
  GLib.file_set_contents(GLib.get_user_config_dir() + '/dot-ui/ghost.json', JSON.stringify(T._conf));
  T._skillAsk('what time is it'); await sleep(500);     // builds T._skills
  const S = T._skills;
  for (const p of ['fix the grammar', 'proofread this', 'make it more formal', 'rewrite this in a friendly tone', 'make this shorter',
      'expand on this', 'summarize this page', 'explain this', 'write a thank you note to my teacher',
      'write a short story about a fox and save it as fox story', 'write a poem in text editor', 'battery', 'how much storage is left',
      "what's my screen time today", 'cpu temperature', "what's playing", 'what day is it', 'play music', 'open files', 'turn on night light', 'add milk to my list'])
    log2(`  ${JSON.stringify(p)} -> ${JSON.stringify(S.parse(p))}`);
  const ui = {say: t => log2('     … ' + t)};
  const R = async (p) => { const t0 = GLib.get_monotonic_time(); const out = await S.run(S.parse(p), ui); log2(`${p} -> ${((GLib.get_monotonic_time() - t0) / 1e6).toFixed(1)}s ${JSON.stringify(out)}`); return out; };
  for (const p of ['battery', 'how much storage is left', 'cpu temperature', 'what day is it', "what's playing"]) await R(p);
  await tap(Clutter.KEY_F5);
  for (let i = 0; i < 240 && T._state !== 'awake'; i++) await sleep(250);
  log2('state ' + T._state);
  Gio.AppInfo.create_from_commandline('gnome-text-editor --new-window', null, 0).launch([], null);
  await sleep(4000);
  const act = a => new Promise(r => T._hands.act(a, r));
  await act({name: 'Click', args: {box: [0.5, 0.5]}});
  await act({name: 'Type', args: {content: 'i has went to the market yesterday and buyed three apple. it were very cheap but the seller dont give me a bag.'}});
  await sleep(500);
  const doc = async () => { await act({name: 'Hotkey', args: {keys: ['ctrl', 'a']}}); await act({name: 'Hotkey', args: {keys: ['ctrl', 'c']}}); await sleep(300);
    const t = await new Promise(r => St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, x) => r(x))); await act({name: 'Hotkey', args: {keys: ['End']}}); return t; };
  await act({name: 'Hotkey', args: {keys: ['ctrl', 'End']}});
  await R('fix the grammar');
  log2('   doc now: ' + JSON.stringify(await doc()));
  await shot(OUTDIR + '/1-grammar.png');
  await act({name: 'Hotkey', args: {keys: ['ctrl', 'a']}});
  await R('make it more formal');
  log2('   doc now: ' + JSON.stringify(await doc()));
  await R('summarize this');
  await act({name: 'Hotkey', args: {keys: ['ctrl', 'End']}});
  await act({name: 'Type', args: {content: '\n\n'}});
  await R('write a two line poem about rain');
  log2('   doc now: ' + JSON.stringify(await doc()));
  await shot(OUTDIR + '/2-poem.png');
  await R('write a three sentence note about tomorrow\'s team meeting at 10 and save it as ghost-skill-test');
  const f = GLib.get_home_dir() + '/Documents/ghost-skill-test.txt';
  log2('   file: ' + (GLib.file_test(f, GLib.FileTest.EXISTS) ? JSON.stringify(new TextDecoder().decode(GLib.file_get_contents(f)[1])) : 'MISSING'));
  await R('write another note and save it as ghost-skill-test');    // must refuse to overwrite
  await sleep(2500);
  await shot(OUTDIR + '/3-file.png');
  log2('windows: ' + global.get_window_actors().map(a => a.meta_window.get_title()).join(' | '));
  await tap(Clutter.KEY_F5); for (let i = 0; i < 60 && T._state !== 'off'; i++) await sleep(250);
  try { Gio.File.new_for_path(GLib.get_user_runtime_dir() + '/ghost-daemon.log').copy(Gio.File.new_for_path(OUTDIR + '/agent.log'), Gio.FileCopyFlags.OVERWRITE, null, null); } catch (e) {}
}

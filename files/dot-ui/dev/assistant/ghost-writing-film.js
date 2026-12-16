// Film: Ghost writing help on selected text, document reading/editing in Text Editor, and the timer
// (shrinks after 4 s, "stop timer", stops when Ghost sleeps). Real GPT-OSS model, typing mode.
let St;
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
async function tap(kv) { vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.PRESSED); await sleep(25); vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.RELEASED); await sleep(25); }
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
let cap; const kids = [];
function spawn(argv) { const p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' ')); }
function caption(t) {
  if (!cap) {
    cap = new St.Label({style: 'background-color: rgba(0,0,0,0.82); color: white; font-size: 17pt; font-weight: 600; padding: 12px 22px; border-radius: 16px;'});
    Main.layoutManager.uiGroup.add_child(cap);
  }
  cap.text = t; cap.visible = !!t;
  const [w, h] = cap.get_preferred_size().slice(2);
  cap.set_position(Math.round((1920 - (cap.width || w)) / 2), 960);
}
async function run() {
  St = (await import('gi://St')).default;
  if (globalThis.__gd) await new Promise(() => {}); globalThis.__gd = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const mgr = Main.extensionManager.lookup('nothing-widgets@local').stateObj;
  mgr.config.city = 'London'; mgr.config.weatherAutoLocation = false; mgr._saveConfig();
  GLib.file_set_contents(GLib.get_user_data_dir() + '/dot-ui/todo.json', JSON.stringify({items: [{id: 'a1', text: 'Renew passport', done: false, added: 0, doneAt: null}]}));
  mgr._build();
  await sleep(5000);
  const T = findToggle();
  T._conf.input = 'typing';
  const act = a => new Promise(r => T._hands.act(a, r));
  const t0 = GLib.get_monotonic_time();
  await tap(Clutter.KEY_F5);
  for (let i = 0; i < 600 && T._state !== 'awake'; i++) await sleep(250);
  log2(`awake after ${((GLib.get_monotonic_time() - t0) / 1e6).toFixed(0)} s`);
  T._afterReply(0); await sleep(600);

  Gio.AppInfo.create_from_commandline('gnome-text-editor --new-window', null, 0).launch([], null);
  await sleep(4500);
  await act({name: 'Click', args: {box: [0.5, 0.5]}});
  await act({name: 'Type', args: {content: 'i has went to the market yesterday and buyed some apple. it were realy crowded so i dont stay long'}});
  await sleep(500);

  spawn(['pipewire']); await sleep(800); spawn(['wireplumber']); await sleep(2500);
  const proxy = Main.screenshotUI._screencastProxy;
  await proxy.ScreencastAsync(OUTDIR + '/ghost', {'draw-cursor': new GLib.Variant('b', false), 'framerate': new GLib.Variant('i', 30)});
  const doc = async () => { await act({name: 'Hotkey', args: {keys: ['ctrl', 'a']}}); await act({name: 'Hotkey', args: {keys: ['ctrl', 'c']}}); await sleep(250);
    const t = await new Promise(r => St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, x) => r(x))); await act({name: 'Hotkey', args: {keys: ['ctrl', 'End']}}); return t; };
  // type the request into Ghost's box, like a person would
  const ask = async (p, {select = false, hold = 3500} = {}) => {
    if (select) { await act({name: 'Hotkey', args: {keys: ['ctrl', 'a']}}); await sleep(700); }
    const s = GLib.get_monotonic_time();
    T._openEntry(); await sleep(300);
    for (const ch of p) { T._v.entry.text += ch; await sleep(45); }
    await sleep(500);
    T._v.entry.clutter_text.emit('activate');
    await sleep(600);
    for (let i = 0; i < 240; i++) {
      const busy = T._busy || /…$/.test(T._v.text.text) || (T._skills?._wait?.size ?? 0) > 0;
      if (!busy) break;
      await sleep(250);
    }
    log2(`> ${p}  ${((GLib.get_monotonic_time() - s) / 1e6).toFixed(1)}s -> ${T._v.text.text}${T._v.scroll.visible ? ' | ' + T._v.body.text.replace(/\n/g, ' / ') : ''}`);
    await sleep(hold);
  };

  caption('1 · Writing help works on text you select');
  await sleep(2500);
  caption('Selected text → “fix the grammar”');
  await ask('fix the grammar', {select: true});
  log2('   doc: ' + JSON.stringify(await doc()));
  caption('Selected text → “make it more formal”');
  await ask('make it more formal', {select: true});
  log2('   doc: ' + JSON.stringify(await doc()));
  caption('Selected text → “make it shorter”');
  await ask('make it shorter', {select: true});
  log2('   doc: ' + JSON.stringify(await doc()));
  caption('Selected text → “summarize this” (the answer shows in the notch)');
  await ask('summarize this', {select: true, hold: 6000});

  caption('2 · Reading and editing a document in Text Editor');
  await act({name: 'Hotkey', args: {keys: ['ctrl', 'a']}});
  await act({name: 'Type', args: {content: 'Shopping\nMilk\nBread\nEggs\nRice'}});
  await sleep(2000);
  for (const p of ["what's on line 3", 'replace the third line with Butter', 'add Apples at the end', 'sort the list alphabetically', 'add a title Groceries at the top']) {
    caption(`“${p}”`);
    await ask(p);
    log2('   doc: ' + JSON.stringify(await doc()));
  }
  caption('Ghost copies the text (select all + copy). It never reads the screen.');
  await sleep(4000);

  caption('3 · Timer: big for 4 seconds, then a small line');
  await ask('set a timer for 2 minutes', {hold: 7000});
  log2('   notch after 7 s: ' + T._v.text.text + ' big visible=' + T._v.big.visible);
  caption('“stop timer”');
  await ask('stop timer', {hold: 2500});
  log2('   timer running: ' + !!T._timer);
  caption('Closing Ghost (F5) also ends a timer, so the notch is free');
  await ask('set a timer for 5 minutes', {hold: 5500});
  await tap(Clutter.KEY_F5);
  for (let i = 0; i < 80 && T._state !== 'off'; i++) await sleep(250);
  await sleep(2500);
  log2(`   after F5: state ${T._state}, timer running: ${!!T._timer}, ghost on notch: ${!!T._tick}`);
  caption('');
  await sleep(1500);
  await proxy.StopScreencastAsync();
}

// Without the agent: "open <app> and <do something>" and a chat request that uses a tool, through the real _ask path.
let St;
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
async function tap(kv) { vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.PRESSED); await sleep(25); vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.RELEASED); await sleep(25); }
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
async function run() {
  St = (await import('gi://St')).default;
  if (globalThis.__gc2) await new Promise(() => {}); globalThis.__gc2 = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const T = findToggle();
  T._conf.input = 'typing';
  GLib.file_set_contents(GLib.get_user_config_dir() + '/dot-ui/ghost.json', JSON.stringify(T._conf));
  const orig = T._onEvent.bind(T);
  T._onEvent = ev => { if (['tool', 'done', 'error'].includes(ev.ev)) log2(`   ev ${ev.ev} ${ev.name ?? ''} ${ev.args ?? ''} ${ev.msg ?? ''}`); return orig(ev); };
  await tap(Clutter.KEY_F5);
  for (let i = 0; i < 400 && T._state !== 'awake'; i++) await sleep(250);
  log2('state ' + T._state + ' · header ' + T.menu._headerTitle?.text);
  const say = () => `${T._v.text.text}${T._v.scroll.visible ? ' | ' + T._v.body.text.replace(/\n/g, ' / ').slice(0, 200) : ''}`;
  const ask = async (p, secs) => { log2('> ' + p); T._ask(p); await sleep(secs * 1000); log2('   notch: ' + say()); };
  await ask('open text editor and write a shopping list with milk, bread and eggs', 35);
  log2('   windows: ' + global.get_window_actors().map(a => a.meta_window.get_title()).join(' | '));
  const act = a => new Promise(r => T._hands.act(a, r));
  await act({name: 'Hotkey', args: {keys: ['ctrl', 'a']}}); await act({name: 'Hotkey', args: {keys: ['ctrl', 'c']}}); await sleep(300);
  log2('   doc: ' + JSON.stringify(await new Promise(r => St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, x) => r(x)))));
  await act({name: 'Hotkey', args: {keys: ['ctrl', 'End']}});
  await ask('please remember to buy a birthday gift for mom, put it on my list somewhere', 25);
  await ask('what should I wear today?', 25);
  await shot(OUTDIR + '/end.png');
  await tap(Clutter.KEY_F5); await sleep(3000);
  try { Gio.File.new_for_path(GLib.get_user_runtime_dir() + '/ghost-daemon.log').copy(Gio.File.new_for_path(OUTDIR + '/agent.log'), Gio.FileCopyFlags.OVERWRITE, null, null); } catch (e) {}
}

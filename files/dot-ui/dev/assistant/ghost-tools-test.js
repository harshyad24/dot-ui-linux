// Real test: typed commands. Rules while loading, model tool calls once ready.
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
async function tap(kv) { vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.PRESSED); await sleep(25); vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.RELEASED); await sleep(25); }
async function say(T, s) { if (!T._modal) { T._openEntry(); await sleep(300); } for (const ch of s) await tap(Clutter.unicode_to_keysym(ch.codePointAt(0))); await sleep(200); await tap(Clutter.KEY_Return); }
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
const wins = () => global.get_window_actors().map(a => a.meta_window.get_wm_class()).join(',');
async function waitDone(T) { for (let i = 0; i < 120; i++) { await sleep(500); if (MAINMOOD() !== 'thinking' && MAINMOOD() !== 'generating' && MAINMOOD() !== 'working' && !T._busyCheck()) return; } }
let MAINMOOD;
async function run() {
  if (globalThis.__gt) await new Promise(() => {}); globalThis.__gt = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  await sleep(1500);
  const T = findToggle();
  const mod = await import('file://' + GLib.get_user_data_dir() + '/gnome-shell/extensions/dot-ui@local/ghostface.js');
  MAINMOOD = () => mod.MAIN.mood; T._busyCheck = () => false;
  await tap(Clutter.KEY_F5); await sleep(1500);
  log2('state ' + T._state + ' modal ' + T._modal);
  await say(T, 'open text editor'); await sleep(2500);
  log2('rule during loading -> label "' + T._v.text.text + '" windows: ' + wins()); await shot(OUTDIR + '/1-rule.png');
  await say(T, 'what is 12 times 12'); await sleep(800); log2('pending label: ' + T._v.text.text);
  for (let i = 0; i < 120 && T._state !== 'awake'; i++) await sleep(500);
  await sleep(6000); log2('pending answered: "' + T._v.text.text + '" body: ' + (T._v.scroll.visible ? T._v.body.text.slice(0, 120) : '-'));
  await shot(OUTDIR + '/2-answer.png');
  await say(T, 'hey could you pull up the files app for me?'); await sleep(1000); await shot(OUTDIR + '/3-tool.png');
  for (let i = 0; i < 40; i++) { await sleep(500); if (T._v.text.text.length && !['Thinking…', 'Writing…'].includes(T._v.text.text) && mod.MAIN.mood === 'idle') break; }
  log2('model tool -> label "' + T._v.text.text + '" windows: ' + wins()); await shot(OUTDIR + '/4-tool-done.png');
  await say(T, 'close text editor'); await sleep(2500); log2('close -> "' + T._v.text.text + '" windows: ' + wins());
  await say(T, 'set a 3 second timer please'); for (let i = 0; i < 30 && !T._timer; i++) await sleep(500); log2('timer via model: ' + !!T._timer + ' label ' + T._v.text.text);
  await sleep(5000);
  await tap(Clutter.KEY_F5); for (let i = 0; i < 40 && T._state !== 'off'; i++) await sleep(500);
  log2('final state ' + T._state);
}

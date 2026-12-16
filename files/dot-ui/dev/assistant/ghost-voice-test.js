// Voice mode without whisper installed: sleeping face while loading, then a clear message + click-to-type fallback.
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
async function tap(kv) { vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.PRESSED); await sleep(25); vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.RELEASED); await sleep(25); }
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
async function run() {
  if (globalThis.__gt) await new Promise(() => {}); globalThis.__gt = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  await sleep(1500);
  GLib.setenv('GHOST_LOG', OUTDIR + '/daemon.log', true);
  const T = findToggle(); log2('input ' + T._conf.input);
  await tap(Clutter.KEY_F5); await sleep(1200); await shot(OUTDIR + '/1-loading.png'); log2('loading label ' + T._v.text.text + ' modal ' + !!T._modal);
  for (let i = 0; i < 120 && T._state !== 'awake'; i++) await sleep(500);
  await sleep(400); await shot(OUTDIR + '/2-waking.png');
  await sleep(2500); await shot(OUTDIR + '/3-after.png'); log2('after ready: "' + T._v.text.text + '" voiceOk ' + T._voiceOk);
  // simulate what the mic path delivers, to check the voice handling end to end in the shell
  T._listening = true; T._onEvent({ev: 'hearing'}); await sleep(500); await shot(OUTDIR + '/4-hearing.png');
  T._listening = true; T._onEvent({ev: 'heard', text: 'Hey Ghost, open Brave, please.'}); await sleep(2000); log2('spoken rule -> "' + T._v.text.text + '"');
  T._listening = true; T._onEvent({ev: 'heard', text: "Okay, I'm done."}); await sleep(500); log2('state after done phrase ' + T._state);
  for (let i = 0; i < 40 && T._state !== 'off'; i++) await sleep(500); log2('final ' + T._state);
}

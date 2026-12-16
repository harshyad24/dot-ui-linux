const seat = Clutter.get_default_backend().get_default_seat();
const vp = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
async function click(x, y) { vp.notify_absolute_motion(GLib.get_monotonic_time(), x, y); await sleep(80);
  vp.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED); await sleep(60);
  vp.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED); await sleep(200); }
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
async function run() {
  if (globalThis.__gt) await new Promise(() => {}); globalThis.__gt = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  await sleep(1500);
  const T = findToggle();
  T._show(); await sleep(500);
  T._openEntry(); await sleep(500); log2('open: modal=' + T._modal + ' actionMode=' + Main.actionMode);
  await click(T._v.box.get_transformed_position()[0] + 30, 20); log2('click inside: modal=' + T._modal);
  await click(900, 600); log2('click outside: modal=' + T._modal + ' actionMode=' + Main.actionMode + ' modalCount=' + Main.modalCount);
  T._openEntry(); await sleep(500); log2('reopened: modal=' + T._modal);
  await sleep(21000); log2('after 21 s idle: modal=' + T._modal + ' modalCount=' + Main.modalCount);
  T._hide();
}

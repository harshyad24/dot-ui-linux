// To-do: Ghost phrases -> shared list -> the To-do widget (both layouts), the "+" entry and tap-to-tick.
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
const ptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
async function key(kv) { vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.PRESSED); await sleep(20); vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.RELEASED); await sleep(30); }
async function typeText(s) { for (const ch of s) await key(Clutter.unicode_to_keysym(ch.codePointAt(0))); }
async function click(x, y) { ptr.notify_absolute_motion(GLib.get_monotonic_time(), x, y); await sleep(120); ptr.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED); await sleep(60); ptr.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED); await sleep(300); }
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
async function run() {
  if (globalThis.__td) await new Promise(() => {}); globalThis.__td = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const E = Main.extensionManager.lookup('nothing-widgets@local').stateObj;
  const mgr = E._mgr ?? E._manager ?? E;
  const T = findToggle();
  log2('mgr has _widgets: ' + !!mgr._widgets + ', todo enabled: ' + mgr.config?.widgets?.todo);
  // phrases that must NOT be to-do
  for (const p of ['play music', 'open files', "i'm done", 'done', 'remind me at 6 to call mom', 'remind me to call mom in 10 minutes', 'turn on night light'])
    log2(`  not todo? ${JSON.stringify(p)} -> ${JSON.stringify(T._rule(p))}`);
  const run1 = async p => { const r = T._rule(p); const out = r ? T._tool(r[0], r[1]) : null; log2(`${JSON.stringify(p)} -> ${JSON.stringify(r)} => ${out?.text?.replace(/\n/g, ' / ')}`); await sleep(400); };
  await shot(OUTDIR + '/0-empty.png');
  for (const p of ['add milk to my list', 'todo: call the bank about the card', 'remind me to water the plants',
      'add renew passport to my to-do list', 'put pay electricity bill on my list', "what's on my list"])
    await run1(p);
  await sleep(1200);
  const w = () => mgr._widgets.find(x => x.id === 'todo');
  const box = () => { const a = w().actor; const [x, y] = a.get_transformed_position(); const [ww, hh] = a.get_transformed_size(); return [x, y, ww, hh]; };
  log2('todo widget at ' + JSON.stringify(box()));
  await shot(OUTDIR + '/1-horizontal.png');
  await run1('i finished the milk');
  await run1('tick off call the bank');
  await sleep(1200);
  await shot(OUTDIR + '/2-ticked.png');
  // "+": type a new one into the card itself
  const [bx, by, bw] = box();
  const [px, py] = w()._addBtn.get_transformed_position(); const [pw, ph] = w()._addBtn.get_transformed_size();
  await click(px + pw / 2, py + ph / 2); await sleep(400);
  await typeText('Book dentist'); await sleep(300);
  await shot(OUTDIR + '/3-typing.png');
  await key(Clutter.KEY_Return); await sleep(800);
  log2('after +: ' + new TextDecoder().decode(GLib.file_get_contents(GLib.get_user_data_dir() + '/dot-ui/todo.json')[1]).replace(/\s+/g, ' ').slice(0, 600));
  log2('modal released: ' + (Main.modalCount === 0));
  // tap the first open row to tick it
  const row = w()._list.get_children()[0]; const [rx, ry] = row.get_transformed_position(); const [rw, rh] = row.get_transformed_size();
  await click(rx + 30, ry + rh / 2); await sleep(800);
  await run1('show my list');
  await shot(OUTDIR + '/4-after-tap.png');
  mgr._setLayout('todo', 'vertical'); await sleep(1500);
  await shot(OUTDIR + '/5-vertical.png');
  log2('vertical at ' + JSON.stringify(box()));
  await run1('clear completed');
  await run1('remove pay electricity bill from my list');
  await sleep(1200);
  await shot(OUTDIR + '/6-vertical-cleaned.png');
  mgr._setLayout('todo', 'horizontal');
}

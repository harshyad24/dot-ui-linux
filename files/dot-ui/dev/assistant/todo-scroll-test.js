// To-do widget: a long list scrolls with the wheel (both layouts).
const seat = Clutter.get_default_backend().get_default_seat();
const ptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
async function run() {
  if (globalThis.__ts) await new Promise(() => {}); globalThis.__ts = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const items = ['Milk', 'Bread', 'Eggs', 'Rice', 'Call the bank', 'Renew passport', 'Pay electricity bill', 'Book dentist',
    'Water the plants', 'Fix bike', 'Email landlord', 'Buy charger'].map((t, i) => ({id: 'i' + i, text: t, done: i === 1, added: 0, doneAt: i === 1 ? Math.floor(Date.now() / 1000) : null}));
  GLib.mkdir_with_parents(GLib.get_user_data_dir() + '/dot-ui', 0o700);
  GLib.file_set_contents(GLib.get_user_data_dir() + '/dot-ui/todo.json', JSON.stringify({items}));
  const mgr = Main.extensionManager.lookup('nothing-widgets@local').stateObj;
  for (const layout of ['horizontal', 'vertical']) {
    mgr._setLayout('todo', layout); await sleep(1500);
    const w = mgr._widgets.find(x => x.id === 'todo');
    const [x, y] = w._scroll.get_transformed_position(); const [sw, sh] = w._scroll.get_transformed_size();
    const [ax, ay] = w.actor.get_transformed_position();
    const crop = async name => { const f = Gio.File.new_for_path(OUTDIR + `/${name}.png`); const s = f.replace(null, false, 0, null);
      await new Shell.Screenshot().screenshot_area(Math.round(ax), Math.round(ay), w.width, w.height, s); s.close(null); };
    await crop(`${layout}-top`);
    ptr.notify_absolute_motion(GLib.get_monotonic_time(), x + sw / 2, y + sh / 2); await sleep(200);
    for (let i = 0; i < 6; i++) { ptr.notify_discrete_scroll(GLib.get_monotonic_time(), Clutter.ScrollDirection.DOWN, Clutter.ScrollSource.WHEEL); await sleep(120); }
    await sleep(500);
    const adj = w._scroll.vadjustment;
    log2(`${layout}: rows ${w._list.get_n_children()}, scrolled to ${adj.value.toFixed(0)} of ${(adj.upper - adj.page_size).toFixed(0)}`);
    await crop(`${layout}-scrolled`);
    // ticking an item keeps the scroll position
    const before = adj.value;
    w._toggle('i9'); await sleep(600);
    log2(`${layout}: after a tick, scroll ${before.toFixed(0)} -> ${w._scroll.vadjustment.value.toFixed(0)}`);
  }
  mgr._setLayout('todo', 'horizontal');
}

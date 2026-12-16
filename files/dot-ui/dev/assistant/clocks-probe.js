// Probe: does GNOME Clocks read an alarm written to its settings in this format? (private settings, test desktop)
async function run() {
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const s = new Gio.Settings({schema_id: 'org.gnome.clocks'});
  const a = new GLib.Variant('aa{sv}', [{
    name: new GLib.Variant('s', 'Ghost probe'), id: new GLib.Variant('s', 'ghostprobe1'),
    hour: new GLib.Variant('i', 7), minute: new GLib.Variant('i', 35),
    days: new GLib.Variant('ai', [1, 3, 5]), active: new GLib.Variant('b', true), snooze_minutes: new GLib.Variant('i', 10), ring_minutes: new GLib.Variant('i', 5)}]);
  s.set_value('alarms', a); Gio.Settings.sync();
  log2('written: ' + s.get_value('alarms').print(true));
  new Gio.Settings({schema_id: 'org.gnome.clocks.state.window'}).set_string('panel-id', 'alarm'); Gio.Settings.sync();
  Gio.AppInfo.create_from_commandline('gnome-clocks', null, 0).launch([], null);
  await sleep(6000);
  // the alarm page
  const w = global.display.focus_window; log2('focus: ' + (w ? w.title : 'none'));
  await shot(OUTDIR + '/clocks.png');
  const seat = Clutter.get_default_backend().get_default_seat();
  const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
  const key = async (kv, mod) => { if (mod) vk.notify_keyval(GLib.get_monotonic_time(), mod, Clutter.KeyState.PRESSED);
    vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.PRESSED); await sleep(30); vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.RELEASED);
    if (mod) vk.notify_keyval(GLib.get_monotonic_time(), mod, Clutter.KeyState.RELEASED); await sleep(300); };
  await key(Clutter.KEY_Page_Down, Clutter.KEY_Control_L); await sleep(1500);
  await shot(OUTDIR + '/clocks2.png');
  await key(Clutter.KEY_Page_Down, Clutter.KEY_Control_L); await sleep(1500);
  await shot(OUTDIR + '/clocks3.png');
  log2('after clocks ran: ' + s.get_value('alarms').print(true));
}

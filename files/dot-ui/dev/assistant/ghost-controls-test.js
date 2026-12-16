// Ghost's direct system controls: phrase -> rule, and the switches really flip (private keyfile settings here).
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
async function run() {
  if (globalThis.__gc) await new Promise(() => {}); globalThis.__gc = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  const T = findToggle();
  for (const p of ['turn on night light', 'night light off', 'switch off the wifi', 'enable bluetooth', 'disable bluetooth',
      'turn on dark mode', 'light mode on', 'switch to dark mode', 'turn off notifications', 'do not disturb on', 'brightness 40',
      'brightness up', 'dimmer', 'lock the screen', 'put on some lofi music', 'turn on the tv in netflix', 'volume 30',
      'calculate 125 times 8 using the calculator', 'turn on night light in settings'])
    log2(`${JSON.stringify(p)} -> ${JSON.stringify(T._rule(p))}`);
  const color = new Gio.Settings({schema_id: 'org.gnome.settings-daemon.plugins.color'});
  const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
  const notif = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
  log2('before: night ' + color.get_boolean('night-light-enabled') + ', scheme ' + iface.get_string('color-scheme') + ', banners ' + notif.get_boolean('show-banners'));
  for (const a of [{what: 'night', on: true}, {what: 'dark', on: true}, {what: 'dnd', on: true}])
    log2('switch ' + JSON.stringify(a) + ' -> ' + JSON.stringify(T._tool('switch', a)));
  log2('after: night ' + color.get_boolean('night-light-enabled') + ', scheme ' + iface.get_string('color-scheme') + ', banners ' + notif.get_boolean('show-banners'));
  log2('settings path: ' + GLib.getenv('GSETTINGS_BACKEND'));
}

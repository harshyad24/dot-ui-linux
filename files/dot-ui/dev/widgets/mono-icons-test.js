// Monochrome icons + Launchpad blur: dock, window picker and app grid, in dark and light mode (private settings).
async function run() {
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
  iface.set_string('icon-theme', 'Nothing-Mono');
  iface.set_string('color-scheme', 'prefer-dark');
  await sleep(3000);
  log2('icon theme (dark): ' + iface.get_string('icon-theme'));
  await shot(OUTDIR + '/1-desktop-dark.png');
  Main.overview.show(); await sleep(1500);
  await shot(OUTDIR + '/2-overview-dark.png');
  Main.overview.hide(); await sleep(1200);
  Main.overview.showApps(); await sleep(1800);
  await shot(OUTDIR + '/3-apps-dark.png');
  Main.overview.hide(); await sleep(1200);
  iface.set_string('color-scheme', 'default');
  await sleep(3500);
  log2('icon theme (light): ' + iface.get_string('icon-theme'));
  await shot(OUTDIR + '/4-desktop-light.png');
  Main.overview.showApps(); await sleep(1800);
  await shot(OUTDIR + '/5-apps-light.png');
  Main.overview.hide(); await sleep(1000);
  iface.set_string('color-scheme', 'prefer-dark'); await sleep(2500);
  log2('icon theme (dark again): ' + iface.get_string('icon-theme'));
}

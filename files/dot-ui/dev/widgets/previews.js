// Photograph each desktop widget alone (dark theme) for the dot-ui > Widgets gallery.
// Neutral data only: London weather, no screen-time history, Ubuntu stock wallpapers.
const VARIANTS = [
  ...['clock-large', 'clock-digital', 'clock-analog', 'date', 'battery', 'weather', 'media', 'photo', 'performance', 'glyph', 'wellbeing'].map(id => [id, null, id]),
  ...['clock-large', 'weather', 'media', 'photo', 'performance', 'wellbeing'].map(id => [id, 'vertical', id + '-v']),
  ['battery', 'compact', 'battery-c'],
];
async function run() {
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  Main.overview.hide();
  GLib.unlink(GLib.get_user_data_dir() + '/dot-ui/wellbeing.db');
  const mgr = Main.extensionManager.lookup('nothing-widgets@local').stateObj;
  const out = [];
  for (const [id, layout, file] of VARIANTS) {
    const c = mgr.config;
    c.theme = 'dark'; c.city = 'London'; c.weatherAutoLocation = false; c.stacks = []; c.positions = {};
    for (const k of Object.keys(c.widgets)) c.widgets[k] = k === id;
    c.layouts = {...c.layouts, [id]: layout ?? (id === 'battery' ? 'detailed' : 'horizontal')};
    if (id === 'performance') c.performanceLayout = c.layouts[id];
    mgr._syncScheme();
    mgr._build();
    await sleep(id === 'weather' ? 6000 : 1800);
    const w = mgr._widgets[0];
    const [x, y] = w.actor.get_transformed_position();
    const path = OUTDIR + '/' + file + '.png';
    const f = Gio.File.new_for_path(path); const s = f.replace(null, false, 0, null);
    await new Shell.Screenshot().screenshot_area(Math.round(x), Math.round(y), w.width, w.height, s);
    s.close(null);
    out.push(`${file} ${w.width}x${w.height} round=${w.actor.has_style_class_name('nw-round')}`);
  }
  log2(out.join('\n'));
}

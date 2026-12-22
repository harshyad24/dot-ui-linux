// Studio (photo editor): the page drives itself (dev/studio/<ONLY>.js injected via STUDIO_TEST) and writes what it does
// to a signal file; this side films, takes screenshots and shows captions when the page asks.
const STUDIO = GLib.get_home_dir() + '/dot-ui/studio/studio.py';
const PAGE = GLib.get_home_dir() + `/dot-ui/dev/studio/${ONLY || 'test1'}.js`;
async function run() {
  await settle();
  hideNetworkName();
  const SIG = OUTDIR + '/signal.jsonl', PH = OUTDIR + '/photos';
  GLib.mkdir_with_parents(PH, 0o755);
  for (const f of ['forest.jpg', 'leaf.jpg', 'aurora.jpg'])
    Gio.File.new_for_path(GLib.get_home_dir() + '/dot-ui/dev/studio/photos/' + f).copy(Gio.File.new_for_path(PH + '/' + f), Gio.FileCopyFlags.OVERWRITE, null, null);
  GLib.file_set_contents(SIG, '');
  spawnApp(['python3', STUDIO], {STUDIO_TEST: PAGE, STUDIO_SIGNAL: SIG, STUDIO_PHOTOS: PH, STUDIO_DEBUG: '1'});
  const win = await waitWin(w => /Studio/.test(w.get_title() ?? ''), 60000);
  if (!win) { ok(false, 'studio window'); return finish(); }
  try { win.maximize(); } catch { win.maximize(Meta.MaximizeFlags.BOTH); }
  win.activate(global.get_current_time());
  ptr.notify_absolute_motion(now(), 1919, 1079);
  let seen = 0, quiet = 0;
  // page coordinates -> screen (the page fills the window under its title bar)
  const toScreen = (p, d = p) => {
    const f = win.get_frame_rect();
    const iw = d.iw ?? p.iw ?? f.width, ih = d.ih ?? p.ih ?? f.height;
    const x = Array.isArray(p) ? p[0] : p.x, y = Array.isArray(p) ? p[1] : p.y;
    return [f.x + (f.width - iw) / 2 + x, f.y + f.height - ih + y];
  };
  const t0 = GLib.get_monotonic_time();
  for (;;) {
    await sleep(150);
    if ((GLib.get_monotonic_time() - t0) / 1e6 > 3000) { ok(false, 'page did not finish'); break; }
    const [, raw] = GLib.file_get_contents(SIG);
    const lines = new TextDecoder().decode(raw).split('\n').filter(Boolean);
    if (lines.length === seen) continue;
    let done = false;
    for (const l of lines.slice(seen)) {
      const {event, data} = JSON.parse(l);
      if (event === 'result') ok(data.ok, data.what);
      else if (event === 'shot') await snap(data);
      else if (event === 'rec') await rec(data);
      else if (event === 'cut') await cut();
      else if (event === 'caption') data ? await caption(data) : hideCaption();
      else if (event === 'pointer') { const [x, y] = toScreen(data); await glide(x, y, data.ms || 500); }
      else if (event === 'click') await click();
      else if (event === 'press') await press();
      else if (event === 'release') await release();
      else if (event === 'drag') {                     // press at the first point, move through the rest, release
        let [x, y] = toScreen(data.pts[0], data); await glide(x, y, data.ms0 || 450); await press(); await sleep(80);
        for (const p of data.pts.slice(1)) { [x, y] = toScreen(p, data); await glide(x, y, data.step || 300); }
        await sleep(60); await release();
      }
      else if (event === 'key') await tap(Clutter[`KEY_${data}`]);
      else if (event === 'log') log2('page: ' + data);
      else if (event === 'done') done = true;
    }
    seen = lines.length;
    GLib.file_set_contents(SIG + '.ack', String(seen));
    if (done) break;
  }
  await cut();
  finish();
  kids.forEach(k => { try { k.force_exit(); } catch (e) {} });
}

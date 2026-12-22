// Part F: step 04 design + step 05 export with Qwen3-VL 8B on a made-up café ("Basil & Bean Café"): a plain report in
// Writer and a plain deck in Impress get a style, fixes and a check from the model; words, numbers and pictures stay.
// Run ./design-prep.sh first (private LibreOffice profile + the two plain files).
const DATA = GLib.get_home_dir() + '/dot-ui/dev/office/film-data';
const PROFILE = `-env:UserInstallation=file://${DATA}/profile`;
const DOCS = DATA + '/home/Documents';
const events = [];
async function waitEv(kind, since, ms, pred = () => true) {
  let e = null;
  await waitFor(() => (e = events.slice(since).find(x => x.kind === kind && pred(x))), ms);
  return e;
}
// wait for an event while filming; a long wait is cut out of the film
async function waitRec(kind, since, ms, chapter, keep = 12000) {
  let e = await waitEv(kind, since, keep);
  if (!e) { await cut(); e = await waitEv(kind, since, ms); await rec(chapter); }
  return e;
}
async function officeWin(re) {
  return waitWin(w => re.test(w.get_title() ?? '') && /office/i.test((w.get_wm_class() ?? '') + (w.get_title() ?? '')), 90000);
}
function maxi(win) { try { win.maximize(); } catch { win.maximize(Meta.MaximizeFlags.BOTH); } win.activate(global.get_current_time()); }
async function openChat(O) {
  if (O._panel?.win && O._open) return;
  await goTo(O.btn, 700); await sleep(400);
  await press(); await release();
  await waitFor(() => !!O._panel?.win, 15000);
  await sleep(2500);
}
async function closeChat(O) { O._tell({type: 'click', sel: '#collapse'}); await sleep(2200); }
async function zoom(dir, n, gap = 300) {
  kb.notify_keyval(now(), Clutter.KEY_Control_L, Clutter.KeyState.PRESSED); await sleep(60);
  for (let i = 0; i < n; i++) { await wheel(dir); await sleep(gap); }
  kb.notify_keyval(now(), Clutter.KEY_Control_L, Clutter.KeyState.RELEASED); await sleep(1500);
}
// the panel's result, top to bottom
async function readPanel(O, tag, steps = 6) {
  O._tell({type: 'scroll', top: 0}); await sleep(1500);
  await snap(tag + '-0');
  for (let i = 1; i <= steps; i++) { O._tell({type: 'scroll', top: 420 * i}); await sleep(1700); if (i % 2 === 0) await snap(`${tag}-${i}`); }
}

async function designChapter(O, app, file, chapter) {
  const imp = app === 'impress';
  spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--accept=pipe,name=lumifilm;urp;', `${DOCS}/${file}`]);
  const win = await officeWin(/Basil/);
  if (!win) { ok(false, `${app} window`); return; }
  maxi(win); await sleep(5000);
  await rec(chapter);
  await caption(imp ? 'A plain café deck · made-up data, no design yet' : 'A plain café report · made-up data, no design yet');
  await glide(900, 600, 600);
  if (!imp) {
    await zoom(Clutter.ScrollDirection.DOWN, 9);
    await sleep(1500);
  } else {
    await sleep(2500);
  }
  await snap(app + '-before');
  if (!imp) await zoom(Clutter.ScrollDirection.UP, 9, 120);

  await openChat(O);
  await caption('Design this document · step 04 on its own');
  O._tell({type: 'click', sel: '[data-a=design-card]'}); await sleep(2500);
  await snap(app + '-design-card');
  await caption('Lumi picks the style · Qwen3-VL 8B looks at every ' + (imp ? 'slide' : 'page'));
  let since = events.length;
  O._tell({type: 'click', sel: '[data-a=design]'});
  await sleep(1500);
  O._tell({type: 'scroll', top: 99999});
  const r = await waitRec('designed', since, 1500000, chapter, 25000);
  ok(r?.ok, `${app} designed: ${r?.theme} · ${r?.changes?.length} changes · score ${r?.score} · ${r?.secs} s${r?.ok ? '' : ' · ' + r?.text}`);
  if (r?.ok) log2('  changes: ' + r.changes.map(c => (c.page ? `p${c.page} ` : '') + c.text).join(' | ').slice(0, 1500));
  const fin = events.slice(since).findIndex(x => x.kind === 'designed');
  await waitEv('done', since + fin + 1, 240000);            // the request ends after the switch back
  const br = events.slice(since).filter(x => x.kind === 'brains').pop();
  ok(br?.current === 'gpt-oss', `${app}: back on GPT-OSS after design (${br?.current})`);
  await sleep(2000);
  await caption('Before → after · every change listed, each one can be unticked');
  await readPanel(O, app + '-result', 7);

  // 05 export
  await caption('05 · export a copy (never replaces a file)');
  O._tell({type: 'scroll', top: 99999}); await sleep(1200);
  O._tell({type: 'click', sel: '[data-a=dexp][data-v=pdf]'}); await sleep(900);
  since = events.length;
  O._tell({type: 'click', sel: '[data-a=export]'});
  const ex = await waitRec('exported', since, 180000, chapter, 15000);
  ok(ex?.ok, `${app} exported: ${(ex?.saved || []).join(' ; ') || ex?.text}`);
  await sleep(1500);
  O._tell({type: 'scroll', top: 99999}); await sleep(1500);
  await snap(app + '-exported');

  await closeChat(O);
  await caption(imp ? 'The designed deck' : 'The designed report: the same words and numbers');
  await glide(900, 600, 600);
  if (!imp) {
    await hot(Clutter.KEY_Control_L, Clutter.KEY_Home); await sleep(800);
    await zoom(Clutter.ScrollDirection.DOWN, 9);
    await sleep(2000);
    await snap('writer-after');
    await zoom(Clutter.ScrollDirection.UP, 9, 120);
  } else {
    await sleep(2000);
    await snap('impress-after-1');
    for (let k = 2; k <= 5; k++) { await tap(Clutter.KEY_Page_Down); await sleep(2200); await snap('impress-after-' + k); }
  }
  hideCaption();
  await cut();
}

async function run() {
  await settle();
  hideNetworkName();
  const env = {GHOST_FILES_HOME: DATA + '/home', GHOST_LO_PIPE: 'lumifilm', GHOST_LO_TEST_ARGS: PROFILE};
  GLib.mkdir_with_parents(GLib.get_user_config_dir() + '/dot-ui', 0o755);
  GLib.file_set_contents(GLib.get_user_config_dir() + '/dot-ui/mcp.json', JSON.stringify({servers: {files: {env}, office: {env}, image: {env}}}));
  const T = lumi();
  const O = T._office;
  const orig = O.onDaemon.bind(O);
  O.onDaemon = ev => { events.push(ev); if (ev.kind !== 'image') log2(`  ev ${ev.kind} ${(ev.text || ev.state || ev.current || '').toString().slice(0, 100)}`); orig(ev); };
  try {
    if (ONLY !== 'impress')
      await designChapter(O, 'writer', 'Basil & Bean review.odt', '09-design-writer');
    if (ONLY !== 'writer') {
      if (ONLY !== 'impress') { await closeChat(O); await sleep(1000); }
      await designChapter(O, 'impress', 'Basil & Bean deck.odp', '10-design-impress');
    }
  } catch (e) { log2('ERR ' + e + '\n' + e.stack); await cut(); }
  T.sleep?.(); await sleep(6000);
  finish();
  kids.forEach(k => { try { k.force_exit(); } catch (e) {} });
}

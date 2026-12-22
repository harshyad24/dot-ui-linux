// Part H: one model per job in the LibreOffice panel: Pictures (FLUX alone) in Writer, Design (Qwen3-VL alone, the look typed in words) in Impress, on a made-up café ("Basil & Bean Café"): a plain report in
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


async function run() {
  await settle();
  hideNetworkName();
  const env = {GHOST_FILES_HOME: DATA + '/home', GHOST_LO_PIPE: 'lumifilm', GHOST_LO_TEST_ARGS: PROFILE};
  GLib.mkdir_with_parents(GLib.get_user_config_dir() + '/dot-ui', 0o755);
  GLib.file_set_contents(GLib.get_user_config_dir() + '/dot-ui/mcp.json', JSON.stringify({servers: {files: {env}, office: {env}, image: {env}}}));
  const T = lumi();
  T._conf.office_pictures = DATA + '/home/Pictures/Lumi';
  GLib.file_set_contents(GLib.get_user_config_dir() + '/dot-ui/ghost.json', JSON.stringify(T._conf));
  const O = T._office;
  const orig = O.onDaemon.bind(O);
  O.onDaemon = ev => { events.push(ev); if (ev.kind !== 'status') log2(`  ev ${ev.kind} ${(ev.text || ev.state || ev.current || '').toString().slice(0, 100)}`); orig(ev); };
  try {
    // ---------- Writer: Pictures, FLUX alone
    spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--accept=pipe,name=lumifilm;urp;', `${DOCS}/Basil & Bean review.odt`]);
    let win = await officeWin(/Basil/);
    if (!win) { ok(false, 'writer window'); return; }
    maxi(win); await sleep(5000);
    // the cursor after the "Customers and channels" text: Ctrl+End, then up a little
    await glide(900, 600, 400);
    await hot(Clutter.KEY_Control_L, Clutter.KEY_Home); await sleep(600);
    await rec('12-office-tasks');
    await caption('One model for one job · Pictures uses FLUX alone');
    await openChat(O);
    O._tell({type: 'click', sel: '[data-a=task][data-v=pictures]'}); await sleep(1500);
    O._tell({type: 'click', sel: '[data-a=picn][data-v="2"]'}); await sleep(700);
    await snap('writer-pictures-task');
    let since = events.length;
    await type('a cosy neighbourhood cafe counter at sunrise with pastries and a coffee machine, warm editorial photo', 10);
    await sleep(500);
    await tap(Clutter.KEY_Return);
    await caption('Your words go straight to FLUX · no planning step');
    const done = await waitRec('images_done', since, 1500000, '12-office-tasks', 15000);
    ok(done?.made === 2, `pictures made: ${done?.made} · model back: ${done?.model}`);
    await waitEv('done', since, 60000); await sleep(2000);
    O._tell({type: 'scroll', top: 99999}); await sleep(1800);
    await snap('writer-pictures-made');
    await caption('Pick one · it goes in under the paragraph with the cursor');
    since = events.length;
    O._tell({type: 'click', sel: '[data-a=picins]', n: 0});
    const ap = await waitRec('applied', since, 60000, '12-office-tasks');
    ok(ap?.ok, `inserted: ${ap?.text}`);
    await sleep(1500);
    await snap('writer-picture-inserted-panel');
    await closeChat(O);
    await glide(900, 600, 400);
    await zoom(Clutter.ScrollDirection.DOWN, 9); await sleep(1800);
    await snap('writer-picture-in-doc');
    await zoom(Clutter.ScrollDirection.UP, 9, 120);
    await cut();

    // ---------- Impress: Design, Qwen3-VL alone, the look in words
    spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--accept=pipe,name=lumifilm;urp;', `${DOCS}/Basil & Bean deck.odp`]);
    win = await officeWin(/deck/);
    if (!win) { ok(false, 'impress window'); return; }
    maxi(win); await sleep(5000);
    await rec('12-office-tasks');
    await caption('Design uses Qwen3-VL alone · just describe the look');
    await openChat(O);
    O._tell({type: 'click', sel: '[data-a=task][data-v=design]'}); await sleep(1800);
    await snap('impress-design-task');
    since = events.length;
    await type('warm cafe colours, cream background, friendly headings', 10);
    await sleep(500);
    await tap(Clutter.KEY_Return);
    const r = await waitRec('designed', since, 1500000, '12-office-tasks', 20000);
    ok(r?.ok, `designed: ${r?.theme} · ${r?.changes?.length} changes · ${r?.secs} s${r?.ok ? '' : ' · ' + r?.text}`);
    await waitEv('done', since + events.slice(since).findIndex(x => x.kind === 'designed') + 1, 240000);
    await sleep(1500);
    O._tell({type: 'scroll', top: 0}); await sleep(1500);
    await snap('impress-designed-panel');
    O._tell({type: 'scroll', top: 600}); await sleep(1500);
    await closeChat(O);
    await caption('The deck in the look that was asked for');
    await sleep(2500);
    await snap('impress-designed-1');
    await tap(Clutter.KEY_Page_Down); await sleep(2200);
    await snap('impress-designed-2');
    hideCaption();
    await cut();
  } catch (e) { log2('ERR ' + e + '\n' + e.stack); await cut(); }
  T.sleep?.(); await sleep(6000);
  finish();
  kids.forEach(k => { try { k.force_exit(); } catch (e) {} });
}

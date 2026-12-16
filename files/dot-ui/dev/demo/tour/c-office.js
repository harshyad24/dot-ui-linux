// Part C: Lumi for LibreOffice with a made-up bakery (Calc: chat -> preview -> Insert; Writer: draft with
// table + chart, Expand a section, one FLUX picture, assemble; the pen on a selection). Run office-prep.sh first.
const DATA = GLib.get_home_dir() + '/dot-ui/dev/office/film-data';
const PROFILE = `-env:UserInstallation=file://${DATA}/profile`;
const events = [];
async function waitEv(kind, since, ms) {
  let e = null;
  await waitFor(() => (e = events.slice(since).find(x => x.kind === kind)), ms);
  return e;
}
// wait for an event while filming; a long wait is cut out of the film
async function waitRec(kind, since, ms, chapter, keep = 12000) {
  let e = await waitEv(kind, since, keep);
  if (!e) { await cut(); e = await waitEv(kind, since, ms); await rec(chapter); }
  return e;
}
async function officeWin(re) {
  return waitWin(w => re.test(w.get_title() ?? '') && /office/i.test((w.get_wm_class() ?? '') + (w.get_title() ?? '')), 60000);
}
function maxi(win) { try { win.maximize(); } catch { win.maximize(Meta.MaximizeFlags.BOTH); } win.activate(global.get_current_time()); }
async function openChat(O) {
  await goTo(O.btn, 700); await sleep(400);
  await press(); await release();
  await waitFor(() => !!O._panel?.win, 15000);
  await sleep(2500);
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
  O.onDaemon = ev => { events.push(ev); if (ev.kind !== 'status' && ev.kind !== 'image') log2(`  ev ${ev.kind} ${(ev.text || ev.state || '').toString().slice(0, 90)}`); orig(ev); };
  try {
    // ---------- 07 Calc
    if (ONLY !== 'writer') {
    spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--accept=pipe,name=lumifilm;urp;', '--calc']);
    const win = await officeWin(/Calc/);
    if (!win) { ok(false, 'calc window'); return; }
    maxi(win); await sleep(4500);
    await rec('07-calc');
    await caption('LibreOffice · Lumi waits as a small button on the document');
    await glide(1500, 500, 800); await sleep(2000);
    await snap('calc-button');
    await caption('Click it · a chat opens (the model loads only now)');
    await openChat(O);
    let since = events.length;
    await caption('Ask in plain words · this shop is made up for the demo');
    await type('Make a monthly sales sheet for Maple Crumb, an imaginary bakery: product, units sold, price and revenue as a formula, for 6 products, with a bar chart of revenue.', 8);
    await sleep(600);
    await tap(Clutter.KEY_Return);
    await caption('Lumi plans the sheet: columns, formulas, chart…');
    const prop = await waitRec('proposal', since, 600000, '07-calc', 6000);
    ok(!!prop, `calc preview: ${prop?.ops?.map(o => o.tool).join(', ')}`);
    await waitEv('done', since, 30000); await sleep(1500);
    await caption('A preview first · nothing in the sheet has changed yet');
    await sleep(2500);
    await snap('calc-preview');
    O._tell({type: 'scroll', top: 99999}); await sleep(2000);
    since = events.length;
    await caption('Insert · it builds the real sheet (Ctrl+Z undoes it)');
    O._tell({type: 'click', sel: '[data-a=insert]'});
    const ap = await waitRec('applied', since, 180000, '07-calc');
    ok(ap?.ok, 'inserted: ' + (ap?.text ?? 'no answer'));
    await sleep(3000);
    await snap('calc-inserted');
    await caption('– or Esc · back to just the button');
    O._tell({type: 'click', sel: '#collapse'}); await sleep(2500);
    await snap('calc-done');
    await cut();
    }

    // ---------- 08 Writer
    if (ONLY !== 'calc') {
    spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--accept=pipe,name=lumifilm;urp;', '--writer']);
    const win = await officeWin(/Writer/);
    if (!win) { ok(false, 'writer window'); return; }
    maxi(win); await sleep(4500);
    await rec('08-writer');
    await caption('Writer · the same button, its own conversation');
    await openChat(O);
    let since = events.length;
    await type('Write a short report on the first year of Maple Crumb, an imaginary neighbourhood bakery: 3 sections, a table of sales per season and a chart.', 8);
    await sleep(600);
    await tap(Clutter.KEY_Return);
    await caption('01 · GPT-OSS writes the content first');
    const dr = await waitRec('draft', since, 600000, '08-writer', 8000);
    ok(!!dr, `draft: ${dr?.draft?.title} · ${dr?.draft?.sections?.length} sections · table ${!!dr?.draft?.sections?.some(s => s.table)} chart ${!!dr?.draft?.sections?.some(s => s.chart)}`);
    await waitEv('done', since, 60000); await sleep(1500);
    O._tell({type: 'scroll', top: 0}); await sleep(800);
    await caption('Every part is editable · a table and a chart came with it');
    await sleep(2500);
    await snap('writer-draft');
    for (let i = 1; i <= 4; i++) { O._tell({type: 'scroll', top: 450 * i}); await sleep(1300); }
    await snap('writer-draft-table');
    O._tell({type: 'scroll', top: 0}); await sleep(800);
    await caption('Section tools: Expand · Improve · Shorter · Grammar · Tone');
    since = events.length;
    O._tell({type: 'click', sel: '[data-a=part-tool][data-v=expand]', n: 0});
    const rw = await waitRec('rewrite', since, 300000, '08-writer', 8000);
    ok(rw?.ok, 'section expanded');
    await sleep(2500);
    await snap('writer-expand');
    O._tell({type: 'click', sel: '[data-a=sugg-ok]'}); await sleep(1500);
    await caption('02 · Lumi plans where a picture adds value');
    O._tell({type: 'scroll', top: 99999}); await sleep(1200);
    since = events.length;
    O._tell({type: 'click', sel: '[data-a=approve-text]'});
    const pl = await waitRec('plan', since, 300000, '08-writer', 6000);
    ok(!!pl, `plan: ${pl?.items?.length} pictures`);
    await waitEv('done', since, 30000); await sleep(1000);
    for (let k = (pl?.items?.length ?? 0) - 1; k >= 1; k--) { O._tell({type: 'click', sel: '[data-a=inc]', n: k}); await sleep(350); }
    await sleep(1500);
    await snap('writer-plan');
    await caption('03 · GPT-OSS steps aside, FLUX draws the picture on this GPU');
    O._tell({type: 'scroll', top: 99999}); await sleep(1200);
    since = events.length;
    O._tell({type: 'click', sel: '[data-a=approve-plan]'});
    await sleep(5000);
    const idone = await waitRec('images_done', since, 1200000, '08-writer', 4000);
    ok(idone && idone.made >= 1, `pictures made: ${idone?.made}, model back: ${idone?.model}`);
    await sleep(1500);
    O._tell({type: 'scroll', top: 0}); await sleep(1500);
    await caption('Keep it, redo it, or go back to an earlier version');
    await sleep(2000);
    await snap('writer-picture');
    O._tell({type: 'scroll', top: 99999}); await sleep(1200);
    O._tell({type: 'click', sel: '[data-a=confirm-pics]'}); await sleep(1500);
    await caption('04 · into this document, or a new one');
    O._tell({type: 'scroll', top: 99999}); await sleep(2000);
    since = events.length;
    O._tell({type: 'click', sel: '[data-a=assemble]'});
    const as = await waitRec('assembled', since, 300000, '08-writer', 8000);
    ok(as?.ok, `assembled: ${as?.text}`);
    await sleep(2000);
    O._tell({type: 'click', sel: '#collapse'}); await sleep(2000);
    await caption('The report is written into Writer: text, table, chart and picture');
    await glide(900, 600, 600);
    await hot(Clutter.KEY_Control_L, Clutter.KEY_Home); await sleep(800);
    for (let i = 0; i < 4; i++) await wheel(Clutter.ScrollDirection.UP);
    await sleep(2500);
    await snap('writer-doc');
    // zoom out (Ctrl + wheel) so whole pages show: title, picture, table and chart
    await caption('Zoomed out: the picture, the table and the chart are all in the document');
    kb.notify_keyval(now(), Clutter.KEY_Control_L, Clutter.KeyState.PRESSED); await sleep(60);
    for (let i = 0; i < 9; i++) { await wheel(Clutter.ScrollDirection.DOWN); await sleep(350); }
    kb.notify_keyval(now(), Clutter.KEY_Control_L, Clutter.KeyState.RELEASED); await sleep(1800);
    await snap('writer-doc-zoomed');
    for (const k of [2, 3]) {
      for (let i = 0; i < 6; i++) { await wheel(Clutter.ScrollDirection.DOWN); await sleep(300); }
      await sleep(1800);
      await snap('writer-doc-' + k);
    }
    kb.notify_keyval(now(), Clutter.KEY_Control_L, Clutter.KeyState.PRESSED); await sleep(60);
    for (let i = 0; i < 9; i++) { await wheel(Clutter.ScrollDirection.UP); await sleep(120); }
    kb.notify_keyval(now(), Clutter.KEY_Control_L, Clutter.KeyState.RELEASED); await sleep(800);
    // the pen on a selection
    await caption('Select any text · the pen offers the Writing Tools here too');
    await hot(Clutter.KEY_Control_L, Clutter.KEY_End);
    await type('\nThe bakery plans a second shop next spring.', 10);
    await sleep(400);
    await selectBack(42); await sleep(1800);
    ok(!!T._wt.float, 'pen on a Writer selection');
    if (T._wt.float) { await goTo(T._wt.float, 500); await sleep(300); await click(); await sleep(2200); }
    await snap('writer-pen');
    await tap(Clutter.KEY_Escape); await sleep(800);
    await cut();
    }
  } catch (e) { log2('ERR ' + e + '\n' + e.stack); await cut(); }
  T.sleep?.(); await sleep(6000);
  finish();
  kids.forEach(k => { try { k.force_exit(); } catch (e) {} });
}

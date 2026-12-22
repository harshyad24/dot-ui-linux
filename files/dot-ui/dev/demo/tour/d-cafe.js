// Part D: Lumi for LibreOffice Calc on an imaginary café ("Basil & Bean Café", made-up data), with BOTH models:
// GPT-OSS 20B (reports, budget vs actual, formatting, a question) and then Qwen3-VL 8B (reads a handwritten bill,
// formats it, answers from the data). Run ./cafe-prep.sh first.
const DATA = GLib.get_home_dir() + '/dot-ui/dev/office/film-data';
const PROFILE = `-env:UserInstallation=file://${DATA}/profile`;
const BILL = GLib.get_home_dir() + '/dot-ui/dev/office/calc-cases/images/cafe-bill.jpg';
const events = [];
async function waitEv(kind, since, ms, pred = () => true) {
  let e = null;
  await waitFor(() => (e = events.slice(since).find(x => x.kind === kind && pred(x))), ms);
  return e;
}
async function waitRec(kind, since, ms, chapter, keep = 12000, pred = () => true) {
  let e = await waitEv(kind, since, keep, pred);
  if (!e) { await cut(); e = await waitEv(kind, since, ms, pred); await rec(chapter); }
  return e;
}
async function officeWin(re) {
  return waitWin(w => re.test(w.get_title() ?? '') && /office/i.test((w.get_wm_class() ?? '') + (w.get_title() ?? '')), 60000);
}
function maxi(win) { try { win.maximize(); } catch { win.maximize(Meta.MaximizeFlags.BOTH); } win.activate(global.get_current_time()); }
async function openChat(O) {
  if (O._panel?.win) return;
  await goTo(O.btn, 700); await sleep(400);
  await press(); await release();
  await waitFor(() => !!O._panel?.win, 15000);
  await sleep(2500);
}
async function closeChat(O) { O._tell({type: 'click', sel: '#collapse'}); await sleep(2200); }

// one request: type it, wait for the preview, Insert, show the result
async function task(O, chapter, text, {insert = true, fresh = true, show = null, shotName = ''} = {}) {
  await openChat(O);
  if (fresh) { O._tell({type: 'click', sel: '#fresh'}); await sleep(900); }
  O._tell({type: 'click', sel: '#input'}); await sleep(300);
  let since = events.length;
  await type(text, 7);
  await sleep(500);
  await tap(Clutter.KEY_Return);
  const first = await waitRec(insert ? 'proposal' : 'done', since, 900000, chapter, 7000,
    e => e.kind !== 'done' || !!e.text);
  await waitEv('done', since, 60000); await sleep(1200);
  if (!insert) {
    ok(!!first?.text, `${chapter} answer: ${(first?.text || '').slice(0, 160)}`);
    O._tell({type: 'scroll'}); await sleep(3500);
    await snap(shotName || chapter + '-answer');
    return first;
  }
  ok(!!first, `${chapter} preview: ${first?.ops?.map(o => o.tool).join(', ')} · ${(first?.text || '').slice(0, 120)}`);
  if (!first) return null;
  await caption('The preview: what Lumi understood, how, and the real numbers');
  await sleep(3000);
  await snap((shotName || chapter) + '-preview');
  O._tell({type: 'scroll', top: 99999}); await sleep(2200);
  since = events.length;
  O._tell({type: 'click', sel: '[data-a=insert]'});
  const ap = await waitRec('applied', since, 300000, chapter, 15000);
  ok(ap?.ok, `${chapter} inserted: ${(ap?.text ?? 'no answer').slice(0, 200)}`);
  await sleep(1500);
  O._tell({type: 'scroll', top: 99999}); await sleep(2500);
  await snap((shotName || chapter) + '-checked');
  await closeChat(O);
  if (show) await show();
  await sleep(2500);
  await snap((shotName || chapter) + '-sheet');
  return ap;
}
const sheetTab = async (k) => {                           // Ctrl+PageDown / PageUp k times
  for (let i = 0; i < Math.abs(k); i++) { await hot(Clutter.KEY_Control_L, k > 0 ? Clutter.KEY_Page_Down : Clutter.KEY_Page_Up); await sleep(700); }
};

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
  O.onDaemon = ev => { events.push(ev); if (!['status', 'image'].includes(ev.kind)) log2(`  ev ${ev.kind} ${(ev.text || ev.current || '').toString().slice(0, 100)}`); orig(ev); };
  try {
    spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--accept=pipe,name=lumifilm;urp;', DATA + '/home/Documents/cafe.ods']);
    const win = await officeWin(/cafe/i);
    if (!win) { ok(false, 'calc window'); return; }
    maxi(win); await sleep(5000);

    // ---------- 09 the data
    await rec('09-cafe');
    await caption('Basil & Bean Café · an imaginary café, made-up data');
    await glide(900, 500, 800); await sleep(2500);
    await caption('12,632 order lines · July to December 2026');
    await hot(Clutter.KEY_Control_L, Clutter.KEY_End); await sleep(2200);
    await snap('cafe-orders-end');
    await hot(Clutter.KEY_Control_L, Clutter.KEY_Home); await sleep(1200);
    await caption('A menu (smoothies, nachos, pasta, pizza, drinks), add-ons and a monthly budget');
    for (const k of [1, 1, 1]) { await sheetTab(k); await sleep(1300); }
    await snap('cafe-budget');
    await sheetTab(-3);
    await caption('Lumi waits as a small button · click it');
    await openChat(O);
    await caption('Quick · Good · Accurate = how long it thinks · the menu picks the model · New starts over');
    await sleep(4500);
    await snap('cafe-panel');

    // ---------- 10 GPT-OSS
    await caption('GPT-OSS 20B · a report with live formulas and a chart');
    await task(O, '10-report', 'Make a report of total sales by category, ranked, with a chart.', {
      show: async () => { await caption('Every number is a live SUMIFS formula over all 12,632 rows'); await sleep(3500); }});
    await caption('Budget vs actual · new columns and the overspend in red');
    await task(O, '11-budget', 'In the Budget sheet add a Variance column (Actual minus Budget) and a Variance % column, and highlight the rows that are over budget in red.', {
      show: async () => { await caption('Variance = Actual − Budget on every row · rows over budget are red'); await sleep(3500); }});
    await caption('Excel habits work too: Calibri and lightgray');
    await task(O, '12-format', 'Format the header row of the Orders sheet: Calibri font, bold, lightgray background, a border, and fit the columns.', {
      show: async () => {
        await glide(174, 1043, 700); await sleep(300); await press(); await release();   // the Orders tab
        await sleep(1200);
        await caption('Calibri is not on Linux: Lumi used Lato, the closest installed font, and said so');
        await sleep(3500);
      }});
    await caption('A question · answered from every row, not guessed');
    await task(O, '13-question', 'What percent of Loaded Nachos lines have at least one add-on, and which nachos add-on is ordered most?', {insert: false});
    await sleep(2500);
    await cut();

    // ---------- 14 switch to the vision model
    await rec('14-switch');
    await caption('Switch the model · Qwen3-VL 8B also reads pictures');
    let since = events.length;
    O._tell({type: 'choose', sel: '#brain', value: 'qwen3vl-8b'});
    await sleep(3000);
    await snap('cafe-switching');
    const br = await waitRec('brains', since, 300000, '14-switch', 6000, e => e.current === 'qwen3vl-8b');
    ok(br?.current === 'qwen3vl-8b', `switched: ${br?.current}`);
    await waitEv('done', since, 60000); await sleep(2500);
    await snap('cafe-switched');

    // ---------- 15 Qwen3-VL: a handwritten bill → a sheet
    await caption('Hand it a picture: a handwritten supplier bill');
    since = events.length;
    const [, bytes] = GLib.file_get_contents(BILL);
    O._tell({type: 'picture', name: 'cafe-bill.jpg', data: 'data:image/jpeg;base64,' + GLib.base64_encode(bytes)});
    const sc = await waitRec('proposal', since, 600000, '14-switch', 8000);
    ok(!!sc, `scan preview: ${(sc?.text || '').slice(0, 160)}`);
    await waitEv('done', since, 60000); await sleep(1500);
    await caption('It copied the table and knew the subtotal, the tax and the total');
    O._tell({type: 'scroll', top: 0}); await sleep(3500);
    await snap('vl-scan-preview');
    O._tell({type: 'scroll', top: 99999}); await sleep(2000);
    since = events.length;
    O._tell({type: 'click', sel: '[data-a=insert]'});
    const sa = await waitRec('applied', since, 120000, '14-switch');
    ok(sa?.ok, `scan inserted: ${(sa?.text || '').slice(0, 200)}`);
    await sleep(2500);
    await closeChat(O);
    await caption('A real sheet: Subtotal = SUM, GST = 5% of it, Total adds up');
    await sleep(4000);
    await snap('vl-scan-sheet');
    await caption('Qwen3-VL formats it · the request that failed before');
    await task(O, '16-vl-format', 'Format this table: header bold with a lightgray background, amounts with 2 decimals, a border around the table, and fit the columns.', {
      show: async () => { await caption('lightgray works now · fonts and colours are checked before Insert'); await sleep(3500); }});
    await caption('Qwen3-VL on the café data · top 5 items');
    await task(O, '17-vl-top5', 'Go to the Orders data: what are the top 5 items by total sales? Put them in a ranked table with a bar chart.', {
      show: async () => { await caption('Same tools, same live formulas · now with the vision model'); await sleep(3500); }});
    await caption('Lumi · GPT-OSS for reports, Qwen3-VL for pictures · switch any time');
    await sleep(4000);
    await cut();
  } catch (e) { log2('ERR ' + e + '\n' + e.stack); await cut(); }
  T.sleep?.(); await sleep(8000);           // unload (the next start is GPT-OSS again)
  finish();
  kids.forEach(k => { try { k.force_exit(); } catch (e) {} });
}

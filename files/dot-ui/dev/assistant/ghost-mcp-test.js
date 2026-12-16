// Ghost + MCP app servers, real GPT-OSS model, typed requests. Private calendar/clocks/LibreOffice (test session);
// file tools point at a scratch folder in ~ (draw.io's snap can only see ~), removed by the caller.
let St;
const BOX = GLib.get_home_dir() + '/ghost-mcp-test';
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
async function tap(kv) { vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.PRESSED); await sleep(25); vk.notify_keyval(GLib.get_monotonic_time(), kv, Clutter.KeyState.RELEASED); await sleep(25); }
const PROMPTS = (typeof TEST_PROMPTS !== 'undefined') ? TEST_PROMPTS : [
  "what's on my calendar this week",
  'add a meeting with Priya tomorrow at 3pm for 30 minutes',
  'put my sister birthday on the calendar on 20 December',
  "what's on my calendar tomorrow",
  'move the meeting with Priya to 4pm',
  'set an alarm for 6:30 am on weekdays',
  'what alarms do I have',
  'what time is it in Tokyo',
  'create a file called shopping.txt in Documents with milk, bread and eggs, one per line',
  'add butter to shopping.txt',
  "what's in shopping.txt",
  'rename shopping.txt to groceries.txt',
  'what files are in my documents folder',
  'make a new spreadsheet with my monthly budget: rent 900, food 300, transport 120, and a total row with a formula',
  'save the spreadsheet as budget.xlsx in documents',
  'open libreoffice writer and write a short letter to my landlord about a broken heater',
  'make a flowchart in draw.io of making tea',
];
async function run() {
  St = (await import('gi://St')).default;
  if (globalThis.__gd) await new Promise(() => {}); globalThis.__gd = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const mgr = Main.extensionManager.lookup('nothing-widgets@local').stateObj;
  mgr.config.city = 'London'; mgr.config.weatherAutoLocation = false; mgr._saveConfig();
  GLib.file_set_contents(GLib.get_user_data_dir() + '/dot-ui/todo.json', JSON.stringify({items: [{id: 'a1', text: 'Renew passport', done: false, added: 0, doneAt: null}]}));
  mgr._build();
  for (const d of ['Documents', 'Desktop', 'Downloads', 'Pictures']) GLib.mkdir_with_parents(`${BOX}/${d}`, 0o755);
  const env = {GHOST_FILES_HOME: BOX};
  GLib.file_set_contents(GLib.get_user_config_dir() + '/dot-ui/mcp.json', JSON.stringify({servers: {files: {env}, office: {env}, drawio: {env}, image: {env}}}));
  await sleep(4000);
  const T = findToggle();
  T._conf.input = 'typing';
  if (typeof FILM !== 'undefined') await FILM.start(T);
  const t0 = GLib.get_monotonic_time();
  await tap(Clutter.KEY_F5);
  for (let i = 0; i < 600 && T._state !== 'awake'; i++) await sleep(250);
  log2(`awake after ${((GLib.get_monotonic_time() - t0) / 1e6).toFixed(0)} s`);
  await sleep(3000);         // the MCP servers start next to the model
  T._afterReply(0); await sleep(500);
  for (const p of PROMPTS) {
    if (typeof FILM !== 'undefined') await FILM.before(T, p);
    const s = GLib.get_monotonic_time();
    T._ask(p);
    await sleep(800);
    for (let i = 0; i < (typeof POLL_MAX !== "undefined" ? POLL_MAX : 720); i++) {
      const t = T._v.text.text;
      if (!T._busy && !/…$/.test(t) && !/^(Thinking|Working)/.test(t)) break;
      await sleep(250);
    }
    const secs = ((GLib.get_monotonic_time() - s) / 1e6).toFixed(1);
    log2(`> ${p}\n   ${secs}s  notch: ${T._v.text.text}${T._v.scroll.visible ? '\n   body: ' + T._v.body.text.replace(/\n/g, ' / ').slice(0, 400) : ''}`);
    if (typeof FILM !== 'undefined') await FILM.after(T, p); else await sleep(1500);
  }
  await shot(OUTDIR + '/end.png');
  if (typeof FILM !== 'undefined') await FILM.stop(T);
  await tap(Clutter.KEY_F5); for (let i = 0; i < 60 && T._state !== 'off'; i++) await sleep(250);
  try { Gio.File.new_for_path(GLib.get_user_runtime_dir() + '/ghost-daemon.log').copy(Gio.File.new_for_path(OUTDIR + '/daemon.log'), Gio.FileCopyFlags.OVERWRITE, null, null); } catch (e) { log2('no daemon log ' + e); }
}

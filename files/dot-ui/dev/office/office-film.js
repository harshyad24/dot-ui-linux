// Lumi for LibreOffice, end to end: the movable button, the chat panel, Calc preview + Insert, and the Impress
// four steps (content -> visual plan -> FLUX pictures -> assembly). Run through office_film.sh.
import St from 'gi://St';
import Meta from 'gi://Meta';
const DATA = GLib.get_home_dir() + '/dot-ui/dev/office/film-data';
const PROFILE = `-env:UserInstallation=file://${DATA}/profile`;
const kids = [];
const seat = Clutter.get_default_backend().get_default_seat();
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
const vp = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
const now = () => GLib.get_monotonic_time();
const results = [];
function ok(c, w) { results.push(`${c ? 'PASS' : 'FAIL'} ${w}`); log2(results[results.length - 1]); }
function spawnApp(argv) {
  const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
  const ctx = global.create_app_launch_context(0, -1);
  for (const kv of ctx.get_environment()) { const i = kv.indexOf('='); launcher.setenv(kv.slice(0, i), kv.slice(i + 1), true); }
  const p = launcher.spawnv(argv); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' '));
  return p;
}
async function tap(kv) { vk.notify_keyval(now(), kv, Clutter.KeyState.PRESSED); await sleep(22); vk.notify_keyval(now(), kv, Clutter.KeyState.RELEASED); await sleep(28); }
async function type(t) { for (const ch of t) await tap(Clutter.unicode_to_keysym(ch.codePointAt(0))); }
async function move(x, y, steps = 1, from = null) {
  if (from) for (let i = 1; i <= steps; i++) { vp.notify_absolute_motion(now(), from[0] + (x - from[0]) * i / steps, from[1] + (y - from[1]) * i / steps); await sleep(16); }
  else vp.notify_absolute_motion(now(), x, y);
}
async function press() { vp.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED); await sleep(60); }
async function release() { vp.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED); await sleep(60); }
let cap = null;
async function caption(text) {
  if (!cap) {
    cap = new St.Label({style: 'font-family: "NType 82", "Ubuntu Sans"; font-size: 17px; color: white; ' +
      'background-color: rgba(10,10,10,0.9); border: 1px solid rgba(255,255,255,0.16); border-radius: 999px; padding: 10px 22px;', opacity: 0});
    Main.layoutManager.uiGroup.add_child(cap);
  }
  if (cap.opacity > 0) { cap.ease({opacity: 0, duration: 150}); await sleep(170); }
  cap.clutter_text.set_markup(`<span foreground="#D71921">●</span>  ${GLib.markup_escape_text(text, -1)}`);
  const [, w] = cap.get_preferred_width(-1);
  cap.set_position(Math.max(10, Math.round((1920 - w) / 2)), 1010);
  cap.ease({opacity: 255, duration: 220});
}
async function waitWin(re, ms = 60000) {
  for (let i = 0; i < ms / 250; i++) {
    const w = global.display.list_all_windows().find(w => re.test(w.get_title() ?? '') && /office/i.test((w.get_wm_class() ?? '') + (w.get_title() ?? '')));
    if (w) return w;
    await sleep(250);
  }
  return null;
}
const events = [];
async function waitEv(kind, since, ms) {
  for (let i = 0; i < ms / 250; i++) {
    const e = events.slice(since).find(e => e.kind === kind || (Array.isArray(kind) && kind.includes(e.kind)));
    if (e) return e;
    await sleep(250);
  }
  return null;
}

async function run() {
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  vp.notify_absolute_motion(now(), 1800, 500);
  spawnApp(['pipewire']); await sleep(800); spawnApp(['wireplumber']); await sleep(1500);
  // sandbox: the office tools use this private LibreOffice + files; pictures go to the sandbox
  const env = {GHOST_FILES_HOME: DATA + '/home', GHOST_LO_PIPE: 'lumifilm', GHOST_LO_TEST_ARGS: PROFILE};
  GLib.mkdir_with_parents(GLib.get_user_config_dir() + '/dot-ui', 0o755);
  GLib.file_set_contents(GLib.get_user_config_dir() + '/dot-ui/mcp.json', JSON.stringify({servers: {files: {env}, office: {env}, image: {env}}}));
  const T = Main.extensionManager.lookup('dot-ui@local').stateObj._indicator.quickSettingsItems.find(t => t.title === 'Lumi');
  T._conf.office_pictures = DATA + '/home/Pictures/Lumi';
  GLib.file_set_contents(GLib.get_user_config_dir() + '/dot-ui/ghost.json', JSON.stringify(T._conf));
  const O = T._office;
  ok(!!O, 'office button exists');
  const orig = O.onDaemon.bind(O);
  O.onDaemon = ev => { events.push(ev); if (ev.kind !== 'status') log2(`  ev ${ev.kind} ${(ev.text || ev.state || '').toString().slice(0, 90)}`); orig(ev); };

  spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--accept=pipe,name=lumifilm;urp;', '--calc']);
  let win = await waitWin(/Calc/);
  log2('calc window ' + (win ? `${win.get_wm_class()} | ${win.get_title()}` : 'NONE'));
  if (!win) return;
  try { win.maximize(); } catch { win.maximize(Meta.MaximizeFlags.BOTH); }
  win.activate(global.get_current_time());
  await sleep(4000);
  const proxy = Main.screenshotUI._screencastProxy;
  await proxy.ScreencastAsync(OUTDIR + '/film', {'draw-cursor': new GLib.Variant('b', true), 'framerate': new GLib.Variant('i', 24)});
  try {
    await caption('Lumi sits on LibreOffice as a small + button');
    await sleep(2500);
    ok(O.btn.visible, `button shown on Calc at ${O.btn.x},${O.btn.y}`);
    await shot(OUTDIR + '/01-button.png');
    // drag it somewhere else
    await caption('Drag it anywhere on the window · it remembers the spot');
    const b0 = [O.btn.x + 23, O.btn.y + 23];
    await move(b0[0], b0[1], 20, [1800, 500]); await sleep(300);
    await press(); await move(b0[0] + 260, b0[1] - 160, 30, b0); await sleep(200); await release();
    await sleep(800);
    ok(Math.abs(O.btn.x - (b0[0] - 23 + 260)) < 8, `button dragged to ${O.btn.x},${O.btn.y}`);
    ok(GLib.file_test(GLib.get_user_config_dir() + '/dot-ui/office-ai.json', GLib.FileTest.EXISTS), 'spot saved');
    await shot(OUTDIR + '/02-dragged.png');
    // click: opens into the chat
    await caption('Click it · it opens into the chat');
    await press(); await release();
    for (let i = 0; i < 60 && !O._panel?.win; i++) await sleep(250);
    await sleep(2500);
    ok(!!O._panel?.win && !O.btn.visible, 'panel opened, button folded away');
    await shot(OUTDIR + '/03-panel.png');
    await caption('Ask for a sheet in plain words');
    await type('Create a project tracker for our Go Big campaign: task, channel, due date, owner, status and budget, 6 tasks. Status as a dropdown To do, Doing, Done with colour coding, and a bar chart of budget per task.');
    await sleep(500);
    let since = events.length;
    await tap(Clutter.KEY_Return);
    const t0 = now();
    await caption('Lumi plans the tables, dropdowns, colours and chart…');
    const prop = await waitEv('proposal', since, 420000);
    ok(!!prop, `preview came back in ${((now() - t0) / 1e6).toFixed(0)} s: ${prop?.ops?.map(o => o.tool).join(', ')}`);
    await waitEv('done', since, 30000);
    await sleep(1500);
    await caption('A preview first · nothing in the sheet has changed yet');
    await shot(OUTDIR + '/04-preview.png');
    O._tell({type: 'scroll', top: 99999}); await sleep(1500);
    await shot(OUTDIR + '/05-preview-end.png');
    since = events.length;
    await caption('Insert · it builds the real sheet (Ctrl+Z undoes it)');
    O._tell({type: 'click', sel: '[data-a=insert]'});
    const ap = await waitEv('applied', since, 120000);
    ok(ap?.ok, 'inserted: ' + (ap?.text ?? 'no answer'));
    await sleep(2500);
    await shot(OUTDIR + '/06-inserted.png');
    await caption('– (or Esc) · back to just the button');
    O._tell({type: 'click', sel: '#collapse'});
    await sleep(1500);
    ok(O.btn.visible, 'collapsed back to the button');
    await shot(OUTDIR + '/07-collapsed.png');

    // ---------------- Impress: the four steps
    spawnApp(['soffice', PROFILE, '--norestore', '--nologo', '--accept=pipe,name=lumifilm;urp;', '--impress']);
    win = await waitWin(/Impress/);
    log2('impress window ' + (win ? win.get_title() : 'NONE'));
    if (!win) return;
    for (let i = 0; i < 40; i++) {               // Impress opens "Select a Template" first: close it like a person would
      if (/Template/i.test(global.display.focus_window?.get_title() ?? '')) { await sleep(800); await tap(Clutter.KEY_Escape); break; }
      await sleep(250);
    }
    await sleep(1500);
    try { win.maximize(); } catch { win.maximize(Meta.MaximizeFlags.BOTH); }
    win.activate(global.get_current_time());
    await sleep(4000);
    await caption('Impress · the same button, its own conversation');
    ok(O.btn.visible, 'button on Impress');
    await move(O.btn.x + 23, O.btn.y + 23, 15, [900, 600]); await sleep(300);
    await press(); await release();
    await sleep(2500);
    await type('Make a 5 slide presentation about solar power for schools');
    since = events.length;
    await tap(Clutter.KEY_Return);
    await caption('01 · GPT-OSS writes the content first');
    const dr = await waitEv('draft', since, 300000);
    ok(!!dr, `draft: ${dr?.draft?.title} · ${dr?.draft?.slides?.length} slides`);
    await waitEv('done', since, 30000); await sleep(1500);
    await shot(OUTDIR + '/08-content.png');
    await caption('Edit anything · pictures wait until you approve the text');
    O._tell({type: 'scroll', top: 99999}); await sleep(1800);
    since = events.length;
    O._tell({type: 'click', sel: '[data-a=approve-text]'});
    await caption('02 · Lumi plans where pictures add value');
    const pl = await waitEv('plan', since, 200000);
    ok(!!pl, `plan: ${pl?.items?.length} pictures`);
    await waitEv('done', since, 30000); await sleep(1200);
    // keep two pictures so the film stays short
    for (let n = (pl?.items?.length ?? 0) - 1; n >= 2; n--) { O._tell({type: 'click', sel: '[data-a=inc]', n}); await sleep(400); }
    await sleep(800);
    await shot(OUTDIR + '/09-plan.png');
    await caption('Prompts are editable · unticked ones use no GPU');
    O._tell({type: 'scroll', top: 99999}); await sleep(1800);
    since = events.length;
    O._tell({type: 'click', sel: '[data-a=approve-plan]'});
    await caption('03 · GPT-OSS pauses, FLUX draws each picture');
    await sleep(20000);
    await shot(OUTDIR + '/10-drawing.png');
    const idone = await waitEv('images_done', since, 900000);
    ok(idone && idone.made >= 1 && idone.model, `pictures made: ${idone?.made}, model back: ${idone?.model}`);
    await sleep(2000);
    O._tell({type: 'scroll', top: 0}); await sleep(600);
    await shot(OUTDIR + '/11-pictures.png');
    await caption('Keep, drop or redo each picture');
    O._tell({type: 'scroll', top: 99999}); await sleep(2000);
    O._tell({type: 'click', sel: '[data-a=confirm-pics]'}); await sleep(1200);
    await caption('04 · pick a look and assemble');
    O._tell({type: 'click', sel: '[data-a=theme][data-v=dark]'}); await sleep(600);
    O._tell({type: 'click', sel: '[data-a=exp][data-v=pdf]'}); await sleep(600);
    O._tell({type: 'scroll', top: 99999}); await sleep(800);
    await shot(OUTDIR + '/12-review.png');
    since = events.length;
    O._tell({type: 'click', sel: '[data-a=assemble]'});
    const as = await waitEv('assembled', since, 300000);
    ok(as?.ok, `assembled: ${as?.text} ${(as?.saved || []).join(' ')}`);
    await sleep(2000);
    await shot(OUTDIR + '/13-assembled.png');
    O._tell({type: 'click', sel: '#collapse'}); await sleep(1500);
    await caption('The deck is built in Impress · pictures kept in Pictures › Lumi');
    await sleep(3500);
    await shot(OUTDIR + '/14-deck.png');
  } finally {
    await proxy.StopScreencastAsync();
    log2(results.join('\n'));
    try { Gio.File.new_for_path(GLib.get_user_runtime_dir() + '/ghost-daemon.log').copy(Gio.File.new_for_path(OUTDIR + '/daemon.log'), Gio.FileCopyFlags.OVERWRITE, null, null); } catch {}
    T.sleep?.(); await sleep(8000);
  }
}

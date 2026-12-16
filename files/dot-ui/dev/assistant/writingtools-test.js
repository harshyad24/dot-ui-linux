// Headless test of Ghost Writing Tools in GNOME Text Editor (run with ../demo/demo.sh). The model is a stand-in
// (fixed answers) unless REAL=1 is in OUTDIR/real, which uses GPT-OSS through the same path.
import St from 'gi://St';
import Meta from 'gi://Meta';

const kids = [];
function spawnApp(argv) {
  const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
  const ctx = global.create_app_launch_context(0, -1);
  for (const kv of ctx.get_environment()) { const i = kv.indexOf('='); launcher.setenv(kv.slice(0, i), kv.slice(i + 1), true); }
  const p = launcher.spawnv(argv); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' '));
  return p;
}
const now = () => GLib.get_monotonic_time();
let ptr, kb, px = 960, py = 600;
async function glide(x, y, ms = 400) {
  const x0 = px, y0 = py, n = Math.max(1, Math.round(ms / 16));
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    px = x0 + (x - x0) * t; py = y0 + (y - y0) * t;
    ptr.notify_absolute_motion(now(), px, py);
    await sleep(16);
  }
}
const center = a => { const [x, y] = a.get_transformed_position(); const [w, h] = a.get_transformed_size(); return [x + w / 2, y + h / 2]; };
async function goTo(actor, ms = 300) { const [x, y] = center(actor); await glide(x, y, ms); }
async function press() { ptr.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED); }
async function release() { ptr.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED); }
async function click() { await press(); await sleep(80); await release(); await sleep(80); }
async function type(text) {
  for (const ch of text) {
    const sym = ch === '\n' ? Clutter.KEY_Return : Clutter.unicode_to_keysym(ch.codePointAt(0));
    kb.notify_keyval(now(), sym, Clutter.KeyState.PRESSED);
    kb.notify_keyval(now(), sym, Clutter.KeyState.RELEASED);
    await sleep(25);
  }
}
async function key(sym) { kb.notify_keyval(now(), sym, Clutter.KeyState.PRESSED); kb.notify_keyval(now(), sym, Clutter.KeyState.RELEASED); await sleep(60); }
let shotN = 0;
async function snap(name) { await sleep(450); await shot(`${OUTDIR}/${String(++shotN).padStart(2, '0')}-${name}.png`); }
function ok(cond, what) { log2(`${cond ? 'PASS' : 'FAIL'} ${what}`); }

async function hot(...syms) {
  for (const s of syms) kb.notify_keyval(now(), s, Clutter.KeyState.PRESSED);
  for (const s of [...syms].reverse()) kb.notify_keyval(now(), s, Clutter.KeyState.RELEASED);
  await sleep(120);
}
function findLabel(actor, re) {
  if (actor instanceof St.Label && re.test(actor.text)) return actor;
  for (const c of actor.get_children()) { const f = findLabel(c, re); if (f) return f; }
  return null;
}
const btn = (wt, re) => { const l = findLabel(wt.panel, re); return l?.get_parent(); };
async function editorText(win) {
  win.activate(global.get_current_time()); await sleep(200);
  St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'x');
  await hot(Clutter.KEY_Control_L, Clutter.KEY_a); await hot(Clutter.KEY_Control_L, Clutter.KEY_c); await sleep(300);
  const t = await new Promise(r => St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, s) => r(s ?? '')));
  await hot(Clutter.KEY_Control_L, Clutter.KEY_End);
  return t;
}
async function run() {
  const ext = Main.extensionManager.lookup('dot-ui@local');
  const ghost = ext.stateObj._indicator.quickSettingsItems.find(t => t.title === 'Lumi');
  const wt = ghost._wt;
  ok(!!wt, 'writing tools exist');
  ptr = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  kb = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
  ptr.notify_absolute_motion(now(), px, py);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  const REAL = GLib.file_test(OUTDIR + '.real', GLib.FileTest.EXISTS);
  let parts = 0;
  if (REAL) {     // count the words that stream in while GPT-OSS writes
    const orig = ghost.writeJob.bind(ghost);
    ghost.writeJob = (req, progress, onPart) => orig(req, progress, onPart ? t => { parts++; onPart(t); } : null);
  }
  if (!REAL) {
    // the stand-in model
    ghost.prewarm = () => log2('prewarm asked');
    ghost.writeJob = async (req, progress, onPart) => {
      log2(`job ${req.job} ${req.style ?? ''} ask=${req.ask ?? ''} text=${JSON.stringify(req.text)} stream=${!!onPart}`);
      for (let s = 1; s <= 6; s++) { progress(`Loading GPT-OSS · ${s} s`, s / 8); await sleep(330); }
      progress(null); await sleep(500);
      const t = req.text;
      const out = req.job === 'grammar' ? t.replace('recieve', 'receive').replace('teh', 'the').replace('jump ', 'jumps ')
        : req.job === 'instruct' ? t.toUpperCase() : req.job === 'summary' ? '- a parcel is coming' : t;
      const w = out.split(/(?<=\s)/);
      for (let i = 1; i <= w.length; i++) { onPart?.(w.slice(0, i).join('')); await sleep(160); }
      return {text: out};
    };
  }
  const file = OUTDIR + '/note.txt';
  GLib.file_set_contents(file, 'I will recieve teh parcel and jump over it.\nSecond line.\n');
  spawnApp(['gnome-text-editor', '--standalone', file]);
  let win = null;
  for (let i = 0; i < 80 && !win; i++) { await sleep(250); win = global.display.list_all_windows().find(w => /TextEditor/i.test(w.get_wm_class() ?? '')); }
  ok(!!win, 'Text Editor open');
  if (!win) return;
  win.move_resize_frame(false, 300, 160, 1000, 600); win.activate(global.get_current_time());
  await sleep(2500);
  // select the first line with the mouse: click at its start, shift+End
  const fr = win.get_frame_rect();
  await glide(fr.x + 400, fr.y + 300, 300);
  await hot(Clutter.KEY_Control_L, Clutter.KEY_Home);
  await hot(Clutter.KEY_Shift_L, Clutter.KEY_End);
  await sleep(1200);
  ok(!!wt.float, 'a Writing Tools button appears next to the selection');
  await snap('float');
  if (!wt.float) return;
  await goTo(wt.float); await click(); await sleep(1500);
  ok(!!wt.panel && wt.text === 'I will recieve teh parcel and jump over it.', `panel opens with the selection: ${JSON.stringify(wt.text)}`);
  await snap('panel');
  await goTo(btn(wt, /^Proofread$/)); await click();
  await sleep(500); await snap('busy-loading');
  if (!REAL) { await sleep(2200); await snap('busy-writing'); }
  for (let i = 0; i < (REAL ? 240 : 20) && wt._view !== 'result'; i++) await sleep(500);
  ok(wt._view === 'result', 'proofread result');
  if (REAL) ok(parts > 0, `the answer streamed in (${parts} updates)`);
  ok(REAL ? wt.keep?.length >= 1 : wt.keep?.length === 2, `changes to review (${wt.keep?.length}): ${JSON.stringify(wt.out)}`);
  await snap('review');
  // undo the "jumps" change, keep the spelling fixes
  const undoBtns = [];
  const walk = a => { if (a instanceof St.Button && /(^| )wt-change( |$)/.test(a.style_class ?? '')) undoBtns.push(a); a.get_children().forEach(walk); };
  walk(wt.panel);
  if (undoBtns[1]) { await goTo(undoBtns[1]); await click(); await sleep(300); }
  ok(REAL || wt.keep?.[1] === false, 'one change undone');
  await snap('review-undone');
  await goTo(btn(wt, /^Replace$/)); await click(); await sleep(1800);
  ok(!wt.panel, 'panel closed after Replace');
  const after = await editorText(win);
  ok(REAL ? /receive the parcel/.test(after) && /Second line/.test(after) : after.startsWith('I will receive the parcel and jump over it.\nSecond line.'), `text replaced, kept change undone: ${JSON.stringify(after)}`);
  await snap('replaced');
  // shortcut, nothing selected in an editor = whole document; your own instruction
  win.activate(global.get_current_time()); await sleep(300);
  await hot(Clutter.KEY_Control_L, Clutter.KEY_Alt_L, Clutter.KEY_w); await sleep(1800);
  ok(!!wt.panel && wt.whole, `Ctrl+Alt+W opens it on the whole document (${wt.whole})`);
  await type('shout it'); await snap('instruction');
  await key(Clutter.KEY_Return);
  for (let i = 0; i < (REAL ? 240 : 20) && wt._view !== 'result'; i++) await sleep(500);
  await snap('instruction-result');
  await goTo(btn(wt, /^Replace$/)); await click(); await sleep(1800);
  const after2 = await editorText(win);
  ok(REAL ? after2 !== after : after2.startsWith('I WILL RECEIVE THE PARCEL'), `instruction applied to the whole document: ${JSON.stringify(after2.slice(0, 80))}`);
  // Escape closes without touching anything; clipboard is given back
  St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, 'my clipboard');
  await sleep(200);
  await hot(Clutter.KEY_Control_L, Clutter.KEY_Alt_L, Clutter.KEY_w); await sleep(1500);
  await key(Clutter.KEY_Escape); await sleep(600);
  const clip = await new Promise(r => St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, s) => r(s ?? '')));
  ok(!wt.panel && clip === 'my clipboard', `Esc closes and the clipboard is restored (${JSON.stringify(clip)})`);
  if (!REAL)
    return;
  // the LibreOffice path: D-Bus org.dotui.Ghost.Write with the new jobs, real model
  const call = async req => {
    const r = await Gio.DBus.session.call('org.dotui.Ghost', '/org/dotui/Ghost', 'org.dotui.Ghost', 'Write',
      new GLib.Variant('(s)', [JSON.stringify(req)]), new GLib.VariantType('(s)'), Gio.DBusCallFlags.NONE, 300000, null);
    return JSON.parse(r.deep_unpack()[0]);
  };
  const t0 = GLib.get_monotonic_time();
  const f = await call({job: 'formula', ask: 'total of the prices', text: 'A1=Item  B1=Price\nA2=apple  B2=1\nA3=pear  B3=2\nA4=plum  B4=3\nData goes down to row 4.'});
  log2(`formula -> ${JSON.stringify(f)} (${((GLib.get_monotonic_time() - t0) / 1e6).toFixed(1)} s)`);
  ok(/^=SUM\(B2:B4\)$/i.test(f.text ?? ''), 'real model: formula');
  const tb = await call({job: 'table', text: 'Ann is 30 and lives in Pune. Bob is 25 and lives in Delhi.'});
  log2(`table -> ${JSON.stringify(tb)}`);
  ok((tb.text ?? '').split('\n').length >= 3 && (tb.text ?? '').includes(' | '), 'real model: table rows');
  const li = await call({job: 'bullets', text: 'We need apples, pears and plums for the party, and someone should bring chairs.'});
  log2(`list -> ${JSON.stringify(li)}`);
  ok((li.text ?? '').split('\n').length >= 3 && (li.text ?? '').split('\n').every(l => l.startsWith('- ')), 'real model: list');
  const st = await Gio.DBus.session.call('org.dotui.Ghost', '/org/dotui/Ghost', 'org.dotui.Ghost', 'State', null, new GLib.VariantType('(s)'), Gio.DBusCallFlags.NONE, 5000, null);
  log2('state ' + st.deep_unpack()[0]);
  ok(JSON.parse(st.deep_unpack()[0]).quiet === true, 'loaded quietly (no face in the notch, no mic)');
  ok(!Main.extensionManager.lookup('dot-ui@local').stateObj._notch || Main.extensionManager.lookup('dot-ui@local').stateObj._notch.mode !== 'ghost', 'notch not taken over');
  ghost.sleep();
  await sleep(8000);
}

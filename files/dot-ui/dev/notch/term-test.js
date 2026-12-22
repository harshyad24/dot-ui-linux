// Headless test of the dot-ui notch (run with ../demo/demo.sh). Real pointer and keyboard.
import St from 'gi://St';
import Meta from 'gi://Meta';

const kids = [];
function spawn(argv) {
  const p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
  kids.push(p);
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

async function run() {
  const n = Main.extensionManager.lookup('dot-ui@local').stateObj._notch;
  ptr = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
  kb = Clutter.get_default_backend().get_default_seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
  ptr.notify_absolute_motion(now(), px, py);
  for (let i = 0, calm = 0; i < 60 && calm < 8; i++) { if (Main.overview.visible || Main.overview.animationInProgress) { calm = 0; Main.overview.hide(); } else calm++; await sleep(250); }
  await glide(960, 10, 400); await sleep(1500);
  n.pages.select('terminal'); await sleep(1000);
  const t = n.pages.page, adj = t.scroll.vadjustment;
  const atEnd = () => adj.value >= adj.upper - adj.page_size - 4;
  const lastShown = () => { const [, sy] = t.scroll.get_transformed_position(); const [, oy] = t.out.get_transformed_position(); return [sy, oy]; };
  // many short commands one after another (the reported bug: after a while new output is not shown)
  for (let i = 1; i <= 12; i++) {
    t.run(`echo command ${i}; seq 1 4`);
    await sleep(700);
  }
  await sleep(800);
  ok(t.buf.includes('command 12'), 'last command ran');
  ok(atEnd(), `view is at the newest line (value ${adj.value.toFixed(0)}, upper ${adj.upper.toFixed(0)}, page ${adj.page_size.toFixed(0)})`);
  ok(Math.round(t.scroll.height) === 320, `output box stops at its max height (${t.scroll.height})`);
  ok(t.scroll.vscrollbar_visible, 'slider shown once the output is taller than the box');
  await snap('term-after-12');
  // a long command
  t.run('seq 1 300'); await sleep(2000);
  ok(atEnd() && t.buf.trimEnd().endsWith('300'), 'long output: shows the end (300)');
  // scroll up to read: stays there
  adj.value = 0; await sleep(300);
  ok(!t._follow, 'scrolled up: stops following');
  t._append('background noise\n'); await sleep(500);
  ok(adj.value < 50, `reading position kept while scrolled up (${adj.value.toFixed(0)})`);
  await snap('term-scrolled-up');
  // a new command jumps to the bottom again
  t.run('echo fresh-one'); await sleep(1200);
  ok(atEnd(), 'new command: back to the newest line');
  await snap('term-new-command');
  // drag the slider handle with the real pointer
  const bar = (() => { let h = null; const w = a => { if (!h && a instanceof St.ScrollBar && a.visible && a.height > 50) h = a; a.get_children().forEach(w); }; w(t.scroll); return h; })();
  if (bar) {
    const [bx, by] = bar.get_transformed_position(); const [bw, bh] = bar.get_transformed_size();
    const hy = by + bh * (adj.value + adj.page_size / 2) / adj.upper;      // the handle's centre
    await glide(bx + bw / 2, hy, 300); await press(); await glide(bx + bw / 2, hy - 140, 500); await release(); await sleep(400);
    ok(!atEnd() && n.mode === 'open', `slider drag scrolls up (${adj.value.toFixed(0)}, notch ${n.mode})`);
    await snap('term-slider-dragged');
    // the wheel over the output
    t.run('echo back-down'); await sleep(1000);
    const v0 = adj.value;
    await goTo(t.scroll, 200);
    for (let i = 0; i < 4; i++) { ptr.notify_discrete_scroll(now(), Clutter.ScrollDirection.UP, Clutter.ScrollSource.WHEEL); await sleep(150); }
    await sleep(400);
    ok(adj.value < v0 && n.mode === 'open', `mouse wheel scrolls up (${v0.toFixed(0)} -> ${adj.value.toFixed(0)})`);
    // click the track above the handle
    const v1 = adj.value;
    await glide(bx + bw / 2, by + 20, 300);
    { const hit = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, bx + bw / 2, by + 20); const ch = []; for (let a = hit; a; a = a.get_parent()) ch.push(a.constructor.name + (a.name ? '#' + a.name : '') + (a.reactive ? '*' : '')); log2(`bar ${bx},${by} ${bw}x${bh} hit: ${ch.slice(0, 6).join(' < ')}`); }
    await click(); await sleep(600);
    ok(adj.value < v1, `click on the track pages up (${v1.toFixed(0)} -> ${adj.value.toFixed(0)})`);
    await snap('term-track-click');
  } else ok(false, 'scroll bar found');
  // clear
  t.entry.text = 'clear'; t.run('clear'); await sleep(600);
  ok(t.buf === '' && !t.scroll.visible, '"clear" empties it');
  // idle wipe (DOTUI_TERM_IDLE_S=4 in this test)
  t.run('echo will-be-wiped'); await sleep(800);
  t.entry.text = 'half typed';
  await sleep(5500);
  ok(t.buf === '' && t.hist.length === 0 && t.entry.text === '', `idle wipe: output, history and typed text gone (buf ${t.buf.length}, hist ${t.hist.length})`);
  // a running command is never wiped
  t.run('sleep 7; echo survived'); await sleep(9000);
  ok(t.buf.includes('survived'), 'a running command is not wiped');
  await snap('term-end');
  await glide(960, 900, 300); await sleep(800);
}

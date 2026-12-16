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
  // sample appointments: two tomorrow, one in 3 days
  const day = o => { const d = GLib.DateTime.new_now_local().add_days(o); return GLib.DateTime.new_local(d.get_year(), d.get_month(), d.get_day_of_month(), 0, 0, 0); };
  const ev = (o, h, len, title, extra = {}) => ({uid: title, title, start: day(o).to_unix() + h * 3600, end: day(o).to_unix() + (h + len) * 3600, allday: false, color: '#3584e4', where: '', link: '', ...extra});
  const fake = [ev(1, 10, 1, 'Design review', {link: 'https://meet.google.com/abc-defg-hij'}), ev(1, 15, 0.5, 'Dentist', {color: '#2ec27e'}), ev(1, 19, 1, 'Gym with Sam', {color: '#e5a50a'}), ev(3, 18, 2, 'Movie night', {color: '#c061cb'})];
  n.calendar.refresh = async () => {};
  n.calendar.events = fake; n.calendar.ok = true; n.calendar.emit('changed');

  await glide(960, 10, 400); await sleep(1500);
  ok(n.mode === 'open', 'opened by hover');
  const tabs = n.pages.header ?? null;
  const homeLbl = [];
  const walk = a => { if (a instanceof St.Label && a.text === 'Home') homeLbl.push(a); a.get_children().forEach(walk); };
  walk(n.openBox);
  ok(homeLbl.length > 0, 'header says Home');
  const sizes = {};
  sizes.nook = n.bodyRect();
  await snap('home');

  // the date wheel
  const card = n.pages.page.cards.find(c => c.constructor.name === 'DateWheelCard');
  ok(!!card, 'date wheel card');
  ok(card.monthL.text.length > 2, `month centred: "${card.monthL.text}"`);
  ok(card.list.get_children().length >= 2, 'today shows its (empty) list');
  // click tomorrow (the slot right of the centre)
  const slots = card.row.get_children();
  await goTo(slots[4], 300); await click(); await sleep(600);
  const tomorrow = day(1).format('%F');
  ok(card.sel.format('%F') === tomorrow, `tap moves the wheel to tomorrow (${card.sel.format('%F')})`);
  const titles = [];
  const walk2 = a => { if (a instanceof St.Label) titles.push(a.text); a.get_children().forEach(walk2); };
  walk2(card.list);
  ok(titles.includes('Design review') && titles.includes('Dentist'), `tomorrow's appointments: ${titles.join(' | ')}`);
  ok(n.mode === 'open', 'still open after picking a day');
  await snap('wheel-tomorrow');
  // scroll the wheel two days forward
  await goTo(card.row, 200);
  for (let i = 0; i < 2; i++) { ptr.notify_discrete_scroll(now(), Clutter.ScrollDirection.DOWN, Clutter.ScrollSource.WHEEL); await sleep(300); }
  ok(card.sel.format('%F') === day(3).format('%F'), `wheel scrolls by day (${card.sel.format('%F')})`);
  titles.length = 0; walk2(card.list);
  ok(titles.includes('Movie night'), 'Movie night on day 3');
  await snap('wheel-scrolled');
  // tap the chosen day: Calendar tab on that day
  await goTo(card.row.get_children()[3], 300); await click(); await sleep(900);
  ok(n.pages.cur === 'calendar' && n.pages.page.day.format('%F') === day(3).format('%F'), `tap again opens the Calendar tab on that day (${n.pages.cur})`);
  sizes.calendar = n.bodyRect();
  await snap('calendar-tab');

  // adaptive: every tab its own size, notch stays open under a resting pointer
  for (const k of ['terminal', 'focus', 'clipboard', 'tray', 'nook']) {
    const [hx, hy] = global.get_pointer();
    n.pages.select(k);
    await sleep(900);
    sizes[k] = n.bodyRect();
    ok(n.mode === 'open', `${k}: open (${sizes[k].w}x${sizes[k].h})`);
    await snap(`size-${k}`);
  }
  const ws = new Set(Object.values(sizes).map(r => r.w));
  ok(ws.size >= 3, `widths differ by tab: ${Object.entries(sizes).map(([k, r]) => k + ' ' + r.w + 'x' + r.h).join(', ')}`);
  // content inside a tab grows the notch
  n.pages.select('terminal'); await sleep(900);
  const before = n.bodyRect().h;
  n.pages.page.run('for i in 1 2 3 4 5 6 7 8; do echo line $i; done');
  await sleep(1500);
  const after = n.bodyRect().h;
  ok(after > before, `terminal output grows the notch (${before} -> ${after})`);
  await snap('terminal-grown');
  // a real move away still closes
  await glide(960, 900, 300); await sleep(1200);
  ok(n.mode === 'closed', `moving away closes (${n.mode})`);
}

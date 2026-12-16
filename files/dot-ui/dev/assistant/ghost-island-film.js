import St from 'gi://St';
import GObject from 'gi://GObject';
import Cairo from 'cairo';
// Ghost demo: a small black cat living INSIDE the island, working with a real app.
const TAU = Math.PI * 2;
const AMBER = [1.0, 0.72, 0.30], RED = [0.95, 0.22, 0.24];
const ease = q => 1 - (1 - Math.min(1, Math.max(0, q))) ** 3;
const back = q => { q = Math.min(1, Math.max(0, q)); const c = 1.9; return 1 + (c + 1) * (q - 1) ** 3 + c * (q - 1) ** 2; };

const MAIN = {mood: 'waking', t0: 0, gaze: [0, 0], style: 'ball'};
let G = MAIN;
const now = () => (GLib.get_monotonic_time() - G.t0) / 1e6;
function setMood(m) { MAIN.mood = m; MAIN.t0 = GLib.get_monotonic_time(); }

/* ---------- the cat (design box 64 x 44) ---------- */
function catHead(cr) {
  cr.moveTo(10, 40); cr.lineTo(10, 18);
  cr.lineTo(13, 4); cr.lineTo(23, 12);                 // left ear
  cr.curveTo(29, 10, 35, 10, 41, 12);
  cr.lineTo(51, 4); cr.lineTo(54, 18);                 // right ear
  cr.lineTo(54, 40); cr.closePath();
}
function eye(cr, x, y, side, t) {
  const m = G.mood, [gx, gy] = G.gaze;
  let open = 1;
  if (m === 'idle' || m === 'generating') { const q = t % 3.2; if (q > 2.9) open = Math.abs(q - 3.05) / 0.15; }
  if (m === 'waking') open = t < 1.0 ? 0 : (t < 1.15 ? 0.3 : (t < 1.35 ? 0.1 : ease((t - 1.35) / 0.35)));
  cr.setLineCap(1);
  if (m === 'error') {                                 // > <  eyes, pointing at each other
    cr.moveTo(x - 5 * side, y - 5); cr.lineTo(x + 4 * side, y); cr.lineTo(x - 5 * side, y + 5);
    cr.setSourceRGBA(...AMBER, 1); cr.setLineWidth(2.4); cr.stroke(); return;
  }
  const wide = m === 'surprised' ? 1.3 : 1;
  const rx = 6 * wide, ry = 5.2 * wide * Math.max(0.12, open);
  // glow
  const glow = 0.55 + 0.15 * Math.sin(t * 2.4);
  const pat = new Cairo.RadialGradient(x, y, 1, x, y, 15);
  pat.addColorStopRGBA(0, ...AMBER, 0.55 * glow * Math.max(0.2, open)); pat.addColorStopRGBA(1, ...AMBER, 0);
  cr.setSource(pat); cr.arc(x, y, 15, 0, TAU); cr.fill();
  if (open < 0.15) { cr.moveTo(x - rx, y); cr.curveTo(x - 2, y + 3, x + 2, y + 3, x + rx, y); cr.setSourceRGBA(...AMBER, 1); cr.setLineWidth(2); cr.stroke(); return; }
  cr.save(); cr.translate(x, y); cr.scale(rx, ry); cr.arc(0, 0, 1, 0, TAU); cr.restore();
  cr.setSourceRGBA(...AMBER, 1); cr.fillPreserve(); cr.save(); cr.clip();
  // slit pupil follows the gaze
  let px = x + gx * 3.2, py = y + gy * 2.2, pw = m === 'surprised' ? 3.4 : 1.6;
  if (m === 'thinking') { px = x - 2.5; py = y - 2.5; }
  if (m === 'working') px = x + Math.sin(t * 3) * 3.2;
  if (m === 'generating') { py = y + 1.8; }
  cr.save(); cr.translate(px, py); cr.scale(pw, ry * 0.95); cr.arc(0, 0, 1, 0, TAU); cr.restore();
  cr.setSourceRGBA(0.05, 0.03, 0.02, 1); cr.fill();
  cr.arc(px + 1.8, py - 2, 1.1, 0, TAU); cr.setSourceRGBA(1, 1, 1, 0.9); cr.fill();
  cr.restore();
}
function paintBall(cr, w, h) {
  const t = now(), s = h / 44, m = G.mood, [gx, gy] = G.gaze;
  cr.save(); cr.scale(s, s);
  let jy = 0, jx = 0, tilt = 0;
  if (m === 'surprised') jy = -6 * Math.exp(-t * 5) * Math.abs(Math.cos(t * 12));
  if (m === 'error') jx = (t < 0.6 ? Math.sin(t * 50) * 1.6 : 0);
  if (m === 'asking') tilt = 0.18 * ease(t / 0.3);
  if (m === 'thinking') tilt = -0.1;
  if (m === 'generating') jy = -Math.abs(Math.sin(t * 4)) * 1.5;
  const cx = 32, cy = 22, r = 18;
  // contact shadow
  cr.save(); cr.translate(cx, 42); cr.scale(13 - jy * 0.6, 2.2); cr.arc(0, 0, 1, 0, TAU); cr.restore(); cr.setSourceRGBA(1, 1, 1, 0.10); cr.fill();
  cr.translate(cx + jx, cy + jy); cr.rotate(tilt); cr.translate(-cx, -cy);
  // the glossy ball
  const g = new Cairo.RadialGradient(cx - 6, cy - 8, 1, cx, cy, r);
  g.addColorStopRGBA(0, 1, 1, 1, 1); g.addColorStopRGBA(0.5, 0.94, 0.94, 0.95, 1); g.addColorStopRGBA(0.85, 0.76, 0.76, 0.78, 1); g.addColorStopRGBA(1, 0.52, 0.52, 0.55, 1);
  cr.arc(cx, cy, r, 0, TAU); cr.setSource(g); cr.fill();
  cr.save(); cr.translate(cx - 7, cy - 10); cr.rotate(-0.5); cr.scale(5, 2.4); cr.arc(0, 0, 1, 0, TAU); cr.restore(); cr.setSourceRGBA(1, 1, 1, 0.9); cr.fill();
  const INK = () => cr.setSourceRGBA(0.07, 0.07, 0.08, 1);
  cr.setLineCap(1); cr.setLineJoin(1);
  const eyeY = cy - 2, ex = [cx - 6.5, cx + 6.5];
  let open = 1;
  if (m === 'idle' || m === 'working') { const q = t % 3.2; if (q > 2.9) open = Math.abs(q - 3.05) / 0.15; }
  if (m === 'waking') open = t < 1.0 ? 0 : ease((t - 1.0) / 0.4);
  const ovalEye = (x, y, rx, ry) => { cr.save(); cr.translate(x, y); cr.scale(rx, Math.max(0.3, ry)); cr.arc(0, 0, 1, 0, TAU); cr.restore(); INK(); cr.fill(); };
  const arcEye = (x, y, up) => { cr.moveTo(x - 3, y + (up ? 1 : -1)); cr.curveTo(x - 1, y + (up ? -2.5 : 2.5), x + 1, y + (up ? -2.5 : 2.5), x + 3, y + (up ? 1 : -1)); INK(); cr.setLineWidth(1.6); cr.stroke(); };
  const brow = (x, y, a) => { cr.moveTo(x - 3, y + a); cr.lineTo(x + 3, y - a); INK(); cr.setLineWidth(1.3); cr.stroke(); };
  switch (m) {
  case 'error':
    for (const [i, sd] of [[0, -1], [1, 1]]) { const x = ex[i]; cr.moveTo(x - 2.5 * sd, eyeY - 3); cr.lineTo(x + 2.5 * sd, eyeY); cr.lineTo(x - 2.5 * sd, eyeY + 3); INK(); cr.setLineWidth(1.7); cr.stroke(); }
    cr.moveTo(cx - 5, cy + 8); for (let i = 1; i <= 10; i++) cr.lineTo(cx - 5 + i, cy + 8 + (i % 2 ? -1 : 1)); INK(); cr.setLineWidth(1.3); cr.stroke(); break;
  case 'generating':
    ex.forEach(x => arcEye(x, eyeY, true));
    cr.moveTo(cx - 5, cy + 5); cr.curveTo(cx - 4, cy + 11, cx + 4, cy + 11, cx + 5, cy + 5); cr.closePath(); INK(); cr.fill(); break;
  case 'surprised':
    ex.forEach(x => { ovalEye(x, eyeY, 3.2, 3.6); cr.arc(x + 1, eyeY - 1.3, 1.1, 0, TAU); cr.setSourceRGBA(1, 1, 1, 1); cr.fill(); });
    ovalEye(cx, cy + 8, 2.4, 3); break;
  case 'asking':
    ovalEye(ex[0], eyeY + 0.5, 2, 2.6); ovalEye(ex[1], eyeY, 2.6, 3.4); brow(ex[1], eyeY - 6, 0.8);
    cr.arc(cx + 2, cy + 8, 1.8, 0, TAU); INK(); cr.setLineWidth(1.3); cr.stroke(); break;
  case 'thinking':
    ex.forEach(x => ovalEye(x + 1.6, eyeY - 1.4, 2.1, 2.8)); brow(ex[0], eyeY - 6, -0.6);
    cr.moveTo(cx - 1, cy + 8); cr.lineTo(cx + 5, cy + 7); INK(); cr.setLineWidth(1.4); cr.stroke(); break;
  case 'working': {
    const sx = Math.sin(t * 3) * 1.6;
    ex.forEach(x => ovalEye(x + sx, eyeY, 2.1, 2.8 * Math.max(0.12, open)));
    brow(ex[0], eyeY - 6, -0.7); brow(ex[1], eyeY - 6, 0.7);
    cr.moveTo(cx - 3.5, cy + 8); cr.lineTo(cx + 3.5, cy + 8); INK(); cr.setLineWidth(1.4); cr.stroke(); break; }
  default: // idle + waking
    if (open < 0.15) ex.forEach(x => arcEye(x, eyeY + 1, false));
    else ex.forEach(x => ovalEye(x + gx * 1.8, eyeY + gy * 1.4, 2.1, 2.8 * open));
    cr.moveTo(cx - 4, cy + 7); cr.curveTo(cx - 2, cy + 9.5, cx + 2, cy + 9.5, cx + 4, cy + 7); INK(); cr.setLineWidth(1.4); cr.stroke();
  }
  cr.restore();
}
function paintFace(cr, w, h) { if (G.style === 'ball') paintBall(cr, w, h); else paintCat(cr, w, h); }
function paintCat(cr, w, h) {
  const t = now(), s = h / 44, m = G.mood;
  cr.save(); cr.scale(s, s);
  let jy = 0, jx = 0, tilt = 0;
  if (m === 'surprised') jy = -6 * Math.exp(-t * 5) * Math.abs(Math.cos(t * 12));
  if (m === 'error') jx = (t < 0.6 ? Math.sin(t * 50) * 1.6 : 0);
  if (m === 'asking') tilt = 0.14 * ease(t / 0.3);
  if (m === 'waking') jy = 5 * (1 - ease((t - 0.9) / 0.5));
  cr.translate(32 + jx, 40 + jy); cr.rotate(tilt); cr.translate(-32, -40);
  catHead(cr); cr.setSourceRGBA(0.15, 0.15, 0.16, 1); cr.fillPreserve();
  cr.setSourceRGBA(1, 1, 1, 0.22); cr.setLineWidth(1.2); cr.stroke();
  // inner ears
  for (const [a, b, c] of [[[14.5, 8], [15, 15], [20, 12]], [[49.5, 8], [49, 15], [44, 12]]]) { cr.moveTo(...a); cr.lineTo(...b); cr.lineTo(...c); cr.closePath(); cr.setSourceRGBA(1, 1, 1, 0.08); cr.fill(); }
  eye(cr, 23, 26, -1, t); eye(cr, 41, 26, 1, t);
  // nose + whiskers
  cr.moveTo(30.5, 33); cr.lineTo(33.5, 33); cr.lineTo(32, 35); cr.closePath(); cr.setSourceRGBA(1, 1, 1, 0.35); cr.fill();
  cr.setSourceRGBA(1, 1, 1, 0.18); cr.setLineWidth(0.8);
  for (const sd of [-1, 1]) for (const dy of [-1, 2]) { cr.moveTo(32 + sd * 8, 34 + dy * 0.6); cr.lineTo(32 + sd * 20, 33 + dy * 1.6); cr.stroke(); }
  cr.restore();
}

/* ---------- effects, inside the island to the right (design 44 x 44) ---------- */
function star(cr, x, y, r) { cr.save(); cr.translate(x, y); cr.moveTo(0, -r);
  for (const [a, b, c, d] of [[r * 0.15, -r * 0.15, r, 0], [r * 0.15, r * 0.15, 0, r], [-r * 0.15, r * 0.15, -r, 0], [-r * 0.15, -r * 0.15, 0, -r]]) cr.curveTo(a, b, a, b, c, d);
  cr.closePath(); cr.restore(); }
function paintFx(cr, w, h) {
  const t = now(), s = h / 44, m = G.mood;
  cr.save(); cr.scale(s, s);
  if (m === 'thinking') for (let k = 0; k < 3; k++) { const b = Math.max(0, Math.sin(t * 6 - k * 0.8)); cr.arc(10 + k * 12, 24 - b * 5, 3, 0, TAU); cr.setSourceRGBA(1, 1, 1, 0.45 + 0.5 * b); cr.fill(); }
  if (m === 'working') { for (let k = 0; k < 10; k++) { const a = TAU * k / 10 + t * 5; cr.arc(22 + Math.cos(a) * 10, 22 + Math.sin(a) * 10, 0.6 + 2 * (k / 10), 0, TAU); cr.setSourceRGBA(...AMBER, 0.25 + 0.75 * k / 10); cr.fill(); } }
  if (m === 'generating') for (const [x, y, r, ph] of [[14, 14, 7, 0], [32, 26, 9, 1.7], [14, 34, 5, 3.3]]) {
    const v = 0.5 + 0.5 * Math.sin(t * 4 + ph); cr.save(); cr.translate(x, y); cr.rotate(t * 0.8 + ph); star(cr, 0, 0, r * (0.55 + 0.45 * v)); cr.restore();
    cr.setSourceRGBA(...(ph > 1 && ph < 2 ? AMBER : [1, 1, 1]), 0.35 + 0.65 * v); cr.fill(); }
  if (m === 'asking') { const p = back(t / 0.45); cr.save(); cr.translate(22, 24 + Math.sin(t * 3) * 1.5); cr.scale(p, p);
    cr.selectFontFace('Sans', 0, 1); cr.setFontSize(30); const e = cr.textExtents('?'); cr.moveTo(-e.width / 2 - e.xBearing, e.height / 2);
    cr.setSourceRGBA(1, 1, 1, 1); cr.showText('?'); cr.restore(); }
  if (m === 'error') { const v = back(t / 0.4) * (1 + 0.12 * Math.sin(t * 9)); cr.save(); cr.translate(22, 22); cr.scale(v, v);
    cr.setSourceRGBA(...RED, 1); cr.setLineWidth(3.2); cr.setLineCap(1);
    for (let k = 0; k < 4; k++) { cr.save(); cr.rotate(k * Math.PI / 2 + Math.PI / 4); cr.moveTo(3, -11); cr.curveTo(3, -4, 3, -4, 10, -3); cr.stroke(); cr.restore(); }
    cr.restore(); }
  if (m === 'surprised') { cr.selectFontFace('Sans', 0, 1); cr.setFontSize(28); const p = back(t / 0.35);
    cr.save(); cr.translate(16, 34); cr.scale(p, p); cr.moveTo(-4, 0); cr.setSourceRGBA(...AMBER, 1); cr.showText('!'); cr.restore();
    for (const [x, y, ph] of [[33, 12, 0], [36, 32, 2]]) { const v = 0.5 + 0.5 * Math.sin(t * 7 + ph); star(cr, x, y, 3 + 3 * v); cr.setSourceRGBA(1, 1, 1, 0.4 + 0.6 * v); cr.fill(); } }
  if (m === 'waking' && t < 1.2) { cr.selectFontFace('Sans', 0, 1); for (let k = 0; k < 2; k++) { const q = (t * 0.9 + k / 2) % 1;
    cr.setFontSize(10 + q * 6); cr.moveTo(10 + q * 14, 34 - q * 18); cr.setSourceRGBA(1, 1, 1, (1 - q) * (1 - t / 1.2)); cr.showText('z'); } }
  cr.restore();
}

const Area = GObject.registerClass(class Area extends St.DrawingArea {
  _init(w, h, fn, st = MAIN) { super._init({width: w, height: h, y_align: Clutter.ActorAlign.CENTER}); this.fn = fn; this.st = st; }
  vfunc_repaint() { G = this.st; const cr = this.get_context(); const [w, h] = this.get_surface_size(); this.fn(cr, w, h); cr.$dispose(); }
});

/* ---------- the view handed to the island ---------- */
function makeView() {
  const box = new St.BoxLayout({vertical: true, style: 'padding: 6px 14px 8px 10px; spacing: 6px;'});
  const row = new St.BoxLayout({style: 'spacing: 8px;'});
  const cat = new Area(58, 40, paintFace);
  const text = new St.Label({text: '', y_align: Clutter.ActorAlign.CENTER, style: 'color: white; font-size: 11.5pt; font-weight: 600; min-width: 250px;'});
  const fx = new Area(40, 40, paintFx);
  row.add_child(cat); row.add_child(text); row.add_child(fx); box.add_child(row);
  const body = new St.Label({style: 'color: rgba(255,255,255,0.78); font-size: 10.5pt; padding: 0 6px 0 8px;'});
  body.clutter_text.line_wrap = true; body.clutter_text.set_line_wrap_mode(2); body.style += ' max-width: 360px;'; body.width = 360;
  const chips = new St.BoxLayout({style: 'spacing: 8px; padding: 2px 8px 4px;'});
  box.add_child(body); box.add_child(chips); body.hide(); chips.hide();
  return {box, cat, fx, text, body, chips};
}
function setChips(V, names, hot = -1) {
  V.chips.destroy_all_children();
  names.forEach((n, i) => V.chips.add_child(new St.Label({text: n, style: `font-size: 10pt; font-weight: 600; padding: 5px 12px; border-radius: 14px; color: ${i === hot ? 'black' : 'white'}; background-color: ${i === hot ? 'rgb(255,184,77)' : 'rgba(255,255,255,0.14)'};`})));
  V.chips.visible = names.length > 0;
}
async function typeLabel(lbl, s, ms = 35) { for (let i = 1; i <= s.length; i++) { lbl.text = s.slice(0, i); await sleep(ms); } }

/* ---------- input helpers ---------- */
const seat = Clutter.get_default_backend().get_default_seat();
const vp = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
const vk = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
let ptr = [1500, 700];
async function moveTo(x, y, ms) { const [x0, y0] = ptr, n = Math.max(1, Math.round(ms / 16));
  for (let i = 1; i <= n; i++) { const q = ease(i / n) * 0.5 + (i / n) * 0.5; ptr = [x0 + (x - x0) * q, y0 + (y - y0) * q]; vp.notify_absolute_motion(GLib.get_monotonic_time(), ...ptr); await sleep(16); } }
function key(kv, on) { vk.notify_keyval(GLib.get_monotonic_time(), kv, on ? Clutter.KeyState.PRESSED : Clutter.KeyState.RELEASED); }
async function tap(kv) { key(kv, true); await sleep(8); key(kv, false); await sleep(8); }
async function typeText(s, ms = 12) { for (const ch of s) { await tap(ch === '\n' ? Clutter.KEY_Return : Clutter.unicode_to_keysym(ch.codePointAt(0))); await sleep(ms); } }

const kids = [];
async function run() {
  if (globalThis.__ghostRan) await new Promise(() => {});
  globalThis.__ghostRan = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const ext = Main.extensionManager.lookup('cartouche@dabane-ghassan.github.io');
  const island = ext?.stateObj?.controller?.island;
  if (!island) { log2('no island'); return; }
  const compact = island.view;
  const origRestyle = island._restyle.bind(island);
  island._restyle = function () { if (this.__notch) this.style = 'border-radius: 0 0 24px 24px; margin-top: 0px;'; else origRestyle(); };
  const shoulder = side => new Area(14, 14, cr => { cr.setSourceRGBA(0, 0, 0, 1);
    if (side < 0) { cr.moveTo(0, 0); cr.lineTo(14, 0); cr.lineTo(14, 14); cr.arcNegative(0, 14, 14, 0, -Math.PI / 2); }
    else { cr.moveTo(14, 0); cr.lineTo(0, 0); cr.lineTo(0, 14); cr.arc(14, 14, 14, Math.PI, 1.5 * Math.PI); }
    cr.closePath(); cr.fill(); });
  const shL = shoulder(-1), shR = shoulder(1); Main.uiGroup.add_child(shL); Main.uiGroup.add_child(shR); shL.hide(); shR.hide();
  const notch = on => { island.__notch = on; island._restyle(); shL.visible = shR.visible = on; };

  // sheet: every state, both styles, as notches
  const sheet = new St.Widget({style: 'background-color: #1b1b1d;', width: global.stage.width, height: global.stage.height}); Main.uiGroup.add_child(sheet);
  const MOODS = [['waking', 1.6], ['idle', 0.5], ['thinking', 0.8], ['asking', 0.8], ['generating', 0.8], ['working', 0.8], ['surprised', 0.8], ['error', 0.8]];
  const sheetAreas = [];
  ['ball', 'cat'].forEach((style, row) => MOODS.forEach(([mood, at], col) => {
    const st = {mood, style, gaze: [0, 0.3], t0: GLib.get_monotonic_time() - at * 1e6};
    const nb = new St.BoxLayout({style: 'background-color: black; border-radius: 0 0 22px 22px; padding: 8px 14px 10px 10px; spacing: 6px;'});
    const a1 = new Area(87, 60, paintFace, st), a2 = new Area(60, 60, paintFx, st); nb.add_child(a1); nb.add_child(a2); sheetAreas.push(a1, a2);
    sheet.add_child(nb); nb.set_position(30 + col * 236, 150 + row * 330);
    const l = new St.Label({text: mood.toUpperCase(), style: 'font-family: monospace; font-size: 11pt; color: rgba(255,255,255,0.7);'}); sheet.add_child(l); l.set_position(40 + col * 236, 250 + row * 330);
  }));
  for (const [txt, y] of [['3D BALL', 110], ['CAT', 440]]) { const l = new St.Label({text: txt, style: 'font-family: monospace; font-size: 14pt; font-weight: 800; color: white;'}); sheet.add_child(l); l.set_position(30, y); }
  const stick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => { sheetAreas.forEach(a => a.queue_repaint()); return GLib.SOURCE_CONTINUE; });
  await sleep(1200); await shot(OUTDIR + '/styles.png'); GLib.source_remove(stick); sheet.destroy();
  const SW = global.stage.width;

  // a real app with a messy note
  const note = OUTDIR + '/meeting-notes.txt';
  GLib.file_set_contents(note, 'teh meeting is on friday at 3pm. we will discus the new budjet and who is going to handel the launch. please bring you\'re notes and dont be late\n');
  Gio.DesktopAppInfo.new('org.gnome.TextEditor.desktop').launch([Gio.File.new_for_path(note)], global.create_app_launch_context(0, -1));
  let win = null;
  for (let i = 0; i < 60 && !win; i++) { await sleep(250); win = global.get_window_actors().map(a => a.meta_window).find(w => (w.get_wm_class() || '').includes('TextEditor')); }
  if (!win) { log2('no editor'); return; }
  await sleep(1200);
  win.move_resize_frame(false, 70, 150, 900, 520); win.activate(global.get_current_time());

  // zoomed copy of the island, on the right
  const zoomBg = new St.Widget({style: 'background-color: rgba(24,24,26,0.9); border-radius: 24px;', width: 860, height: 340}); Main.uiGroup.add_child(zoomBg); zoomBg.set_position(1020, 230);
  const zl = new St.Label({text: 'NOTCH  ×2.2', style: 'font-family: monospace; font-size: 9pt; color: rgba(255,255,255,0.4);'}); zoomBg.add_child(zl); zl.set_position(20, 14);
  const clone = new Clutter.Clone({source: island}); Main.uiGroup.add_child(clone); clone.set_scale(2.2, 2.2);
  const cap = new St.Label({style: 'font-family: monospace; font-size: 13pt; color: white; background-color: rgba(0,0,0,0.75); padding: 8px 18px; border-radius: 18px;'}); Main.uiGroup.add_child(cap);
  const caption = s => { cap.text = s; cap.set_position(Math.round(SW / 2 - cap.width / 2), 990); };
  const keycap = new St.Label({text: 'F5', style: 'font-family: monospace; font-size: 20pt; font-weight: 800; color: black; background-color: white; padding: 8px 18px; border-radius: 10px;'}); Main.uiGroup.add_child(keycap); keycap.set_position(60, 960); keycap.opacity = 0;
  const pressF5 = async () => { keycap.opacity = 255; keycap.set_scale(0.85, 0.85); keycap.set_pivot_point(0.5, 0.5); keycap.ease({scale_x: 1, scale_y: 1, duration: 200}); await sleep(700); keycap.ease({opacity: 0, duration: 400}); };

  const V = makeView();
  const tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
    const [px, py] = global.get_pointer(); const [cx, cy] = V.cat.get_transformed_position();
    const dx = px - (cx + 29), dy = py - (cy + 20), d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 260);
    G.gaze = [dx / d * k, dy / d * k];
    V.cat.queue_repaint(); V.fx.queue_repaint();
    if (island.__notch) { const [ix, iy] = island.get_transformed_position(); shL.set_position(Math.round(ix) - 14, Math.round(iy)); shR.set_position(Math.round(ix + island.width), Math.round(iy)); }
    clone.set_position(Math.round(1020 + 430 - clone.width * 1.1), 280);
    return GLib.SOURCE_CONTINUE; });

  spawn(['pipewire']); await sleep(800); spawn(['wireplumber']); await sleep(2500);
  const proxy = Main.screenshotUI._screencastProxy;
  await proxy.ScreencastAsync(OUTDIR + '/ghost', {'draw-cursor': new GLib.Variant('b', true), 'framerate': new GLib.Variant('i', 30)});
  vp.notify_absolute_motion(GLib.get_monotonic_time(), ...ptr);
  caption('Ghost is asleep: the island is the normal island'); await sleep(2200);

  // 1. F5 → wake
  pressF5(); setMood('waking'); V.text.text = 'Waking up…'; island.reactive = false; island.track_hover = false; notch(true); island.setView(V.box);
  caption('F5  ·  WAKING (2): GPT-OSS loads only now'); await sleep(1600); await shot(OUTDIR + '/s1.png'); await sleep(1000);
  // 2. idle: blink, eyes follow the mouse
  setMood('idle'); await typeLabel(V.text, 'Hi! What should I do?');
  caption('IDLE: glowing eyes blink and follow the mouse');
  await moveTo(300, 800, 900); await shot(OUTDIR + '/s2.png'); await moveTo(1700, 900, 1200); await moveTo(960, 300, 900); await moveTo(500, 450, 700); await sleep(400);
  // 3. request → thinking
  V.text.text = ''; await typeLabel(V.text, '›  fix the grammar in this note', 45); await sleep(500);
  setMood('thinking'); V.text.text = 'Reading Text Editor…'; caption('THINKING (5): reads the note from the app'); await sleep(1300); await shot(OUTDIR + '/s3.png'); await sleep(1300);
  // 4. asking
  setMood('asking'); V.text.text = 'Quick question'; V.body.text = 'Only fix the grammar, or also clean up the wording?'; V.body.show(); setChips(V, ['Grammar only', 'Clean it up']);
  caption('ASKING (10): a question pops up inside the island');
  await sleep(1300); await moveTo(SW / 2 - 70, 112, 900); setChips(V, ['Grammar only', 'Clean it up'], 0); await sleep(300); await shot(OUTDIR + '/s4.png'); await sleep(400);
  // 5. generating
  setMood('generating'); V.text.text = 'Writing…'; setChips(V, []); V.body.text = ''; caption('GENERATING: stars twinkle inside the island');
  await moveTo(600, 500, 600);
  const fixed = "The meeting is on Friday at 3 pm. We will discuss the new budget and who is going to handle the launch. Please bring your notes and don't be late.";
  for (let i = 0; i <= fixed.length; i += 4) { V.body.text = fixed.slice(0, i); await sleep(45); }
  await shot(OUTDIR + '/s5.png'); await sleep(500);
  // 6. working: types it into the app
  setMood('working'); V.text.text = 'Putting it into Text Editor…'; V.body.hide(); caption('WORKING (6): writes inside the app itself');
  key(Clutter.KEY_Control_L, true); await tap(Clutter.KEY_a); key(Clutter.KEY_Control_L, false); await sleep(150);
  await typeText(fixed.slice(0, 60), 10); await shot(OUTDIR + '/s6.png'); await typeText(fixed.slice(60), 10); await sleep(500);
  setMood('idle'); V.text.text = 'Done · fixed 6 mistakes ✓'; caption('Back to IDLE'); await sleep(800); await shot(OUTDIR + '/s7.png'); await sleep(1400);
  // 7. error
  V.text.text = ''; await typeLabel(V.text, '›  search the web for GNOME 51 news', 40); await sleep(300);
  setMood('thinking'); V.text.text = 'Searching…'; await sleep(1500);
  setMood('error'); V.text.text = "Can't reach the web · you're offline"; caption('ERROR (13): > < eyes and a red mark'); await sleep(1000); await shot(OUTDIR + '/s8.png'); await sleep(2000);
  // 8. surprised → asking (meeting)
  setMood('surprised'); V.text.text = 'Zoom meeting in 2 minutes!'; caption('SURPRISED (9): something new happened'); await sleep(500); await shot(OUTDIR + '/s9.png'); await sleep(1700);
  setMood('asking'); V.text.text = 'Record and take notes?'; V.body.text = 'I can transcribe it and give you a summary after.'; V.body.show(); setChips(V, ['Yes, record', 'No']);
  caption('ASKING (10)'); await sleep(1000); await shot(OUTDIR + '/s10.png'); await sleep(1600);
  // 9. F5 → sleep
  V.body.hide(); setChips(V, []); pressF5(); setMood('waking'); G.t0 = GLib.get_monotonic_time() + 5e6; V.text.text = 'Going to sleep · freeing RAM and VRAM';
  caption('F5  ·  model unloaded, Ghost leaves the island'); await sleep(2000);
  notch(false); island.setView(compact); GLib.source_remove(tick); await sleep(2000);
  await proxy.StopScreencastAsync();
  log2('filmed');
}
function spawn(argv) { const p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' ')); }

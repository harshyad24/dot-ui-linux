import St from 'gi://St';
import GObject from 'gi://GObject';
// Ghost as a black cat that IS the notch: hanging from the top edge, paws over the rim, tail dangling.
const TAU = Math.PI * 2;
const AMBER = [0.84, 0.66, 0.38], PINK = [0.98, 0.55, 0.6], BLUE = [0.45, 0.75, 0.95], RED = [0.9, 0.2, 0.22];
const MOODS = ['sleeping', 'waking', 'idle', 'listening', 'thinking', 'working', 'happy', 'shy', 'surprised', 'asking', 'music', 'sad', 'angry', 'petting'];
const ease = q => 1 - (1 - Math.min(1, Math.max(0, q))) ** 3;
const NW = 200, NH = 40;          // the notch in design units; the area below holds paws, tail, doodles
const AW = 300, AH = 110;         // whole drawing area in design units

function heart(cr, x, y, s) { cr.save(); cr.translate(x, y); cr.scale(s, s);
  cr.moveTo(0, 3); cr.curveTo(-6, -2, -4, -8, 0, -4); cr.curveTo(4, -8, 6, -2, 0, 3); cr.closePath(); cr.restore(); }
function sparkle(cr, x, y, s) { cr.save(); cr.translate(x, y); cr.scale(s, s);
  cr.moveTo(0, -6); cr.curveTo(1, -1, 1, -1, 6, 0); cr.curveTo(1, 1, 1, 1, 0, 6); cr.curveTo(-1, 1, -1, 1, -6, 0); cr.curveTo(-1, -1, -1, -1, 0, -6); cr.closePath(); cr.restore(); }
function note(cr, x, y, s) { cr.save(); cr.translate(x, y); cr.scale(s, s);
  cr.save(); cr.scale(4, 3.2); cr.arc(0, 0, 1, 0, TAU); cr.restore(); cr.fill(); cr.rectangle(2.8, -14, 1.8, 14); cr.fill();
  cr.moveTo(4.6, -14); cr.curveTo(9, -11, 9.5, -7, 7.5, -4); cr.curveTo(8, -8, 6.5, -10, 4.6, -10); cr.closePath(); cr.fill(); cr.restore(); }

function pose(mood, t) {
  const blink = (t % 4.2) < 0.13;
  const p = {grow: 0, jx: 0, eyes: blink ? 'blink' : 'open', eyeR: 12, gaze: [0, 1], blush: 0,
    paws: [1, 1], pawX: [0, 0], tail: Math.sin(t * 1.4) * 0.5, tailOut: 1, extras: []};
  switch (mood) {
  case 'sleeping': Object.assign(p, {eyes: 'shut', paws: [0, 0], tail: 0.1, tailOut: 0.55, extras: ['zzz']}); break;
  case 'waking': { const q = t % 3.4;
    Object.assign(p, {eyes: q < 0.8 ? 'shut' : (q > 2.5 && q < 2.62 ? 'blink' : 'open'), paws: [ease((q - 0.9) / 0.4), ease((q - 1.1) / 0.4)], tailOut: 0.55 + 0.45 * ease((q - 1) / 0.6)}); break; }
  case 'idle': break;
  case 'listening': Object.assign(p, {grow: 4, eyeR: 13.5, gaze: [0, 3]}); break;
  case 'thinking': Object.assign(p, {gaze: [-4, -3], paws: [1, 1 - 0.6 * Math.abs(Math.sin(t * 4))], extras: ['dots']}); break;
  case 'working': Object.assign(p, {gaze: [Math.sin(t * 2.6) * 4, 1], paws: [1 - 0.5 * Math.max(0, Math.sin(t * 12)), 1 - 0.5 * Math.max(0, -Math.sin(t * 12))], extras: ['spinner']}); break;
  case 'happy': Object.assign(p, {eyes: 'smile', blush: 1, pawX: [Math.sin(t * 7) * 4, -Math.sin(t * 7) * 4], tail: Math.sin(t * 5) * 0.9, extras: ['hearts']}); break;
  case 'shy': Object.assign(p, {gaze: [-5, 3], blush: 1, paws: [0.4, 0.4], tail: 0.3, extras: ['petals']}); break;
  case 'surprised': { const j = Math.exp(-((t % 2.2)) * 4); Object.assign(p, {eyes: 'wide', eyeR: 15, grow: 8 * j, pawX: [-6 * j, 6 * j], tail: 1.2 * j, extras: ['sparkle']}); break; }
  case 'asking': Object.assign(p, {gaze: [3, -2], paws: [1, 0.6], extras: ['questions']}); break;
  case 'music': { const b = Math.abs(Math.sin(t * 3.4)); Object.assign(p, {eyes: 'shut', tail: Math.sin(t * 3.4) * 1.1, paws: [1 - 0.4 * b, 0.6 + 0.4 * b], extras: ['notes']}); break; }
  case 'sad': Object.assign(p, {gaze: [0, 4], eyeR: 13, paws: [0.7, 0.7], tail: 0, tailOut: 0.8, extras: ['tears']}); break;
  case 'angry': Object.assign(p, {eyes: 'cross', jx: Math.sin(t * 34) * 1.3 * ((t % 1.5) < 0.4), tail: Math.sin(t * 9) * 0.6, extras: ['vein']}); break;
  case 'petting': { const sq = Math.abs(Math.sin(t * 5)) * Math.exp(-((t % 1.8)) * 1.5);
    Object.assign(p, {eyes: 'smile', blush: 1, grow: -3 * sq, extras: ['hearts']}); break; }
  }
  return p;
}

// silhouette pieces, each a path function
function notchPath(cr, x0, h) {
  const s = 10, r = 16, w = NW;
  cr.moveTo(x0 - s, 0);
  cr.curveTo(x0, 0, x0, 0, x0, s);                 // shoulder flaring into the screen edge
  cr.lineTo(x0, h - r);
  cr.curveTo(x0, h, x0, h, x0 + r, h);
  cr.lineTo(x0 + w - r, h);
  cr.curveTo(x0 + w, h, x0 + w, h, x0 + w, h - r);
  cr.lineTo(x0 + w, s);
  cr.curveTo(x0 + w, 0, x0 + w, 0, x0 + w + s, 0);
  cr.closePath();
}
function pawPath(cr, x, y, out) {                  // a round paw resting over the rim
  const d = 9 * out;
  cr.save(); cr.translate(x, y - 2 + d * 0.5); cr.scale(9, 4 + d * 0.55); cr.arc(0, 0, 1, 0, Math.PI); cr.restore();
  cr.lineTo(x - 9, y - 4); cr.lineTo(x + 9, y - 4); cr.closePath();
}
function tailPath(cr, x, y, swing, out) {          // dangles from the bottom-right corner
  const L = 46 * out, sw = swing * 18;
  cr.moveTo(x - 3, y - 6);
  cr.curveTo(x + 2, y + L * 0.4, x + 10 + sw, y + L * 0.6, x + 6 + sw * 1.3, y + L);
  cr.curveTo(x + 4 + sw * 1.4, y + L + 7, x + sw * 1.2 - 4, y + L + 4, x + sw * 1.1 - 2, y + L - 3);
  cr.curveTo(x + 2 + sw * 0.6, y + L * 0.6, x - 5, y + L * 0.4, x - 9, y - 6);
  cr.closePath();
}

function eye(cr, x, y, p, side) {
  const r = p.eyeR; cr.setLineCap(1);
  if (p.eyes === 'shut' || p.eyes === 'blink') {
    cr.moveTo(x - r * 0.75, y - 1); cr.curveTo(x - r * 0.3, y + 5, x + r * 0.3, y + 5, x + r * 0.75, y - 1);
    cr.setSourceRGBA(1, 1, 1, 0.9); cr.setLineWidth(2.2); cr.stroke(); return; }
  if (p.eyes === 'smile') {
    cr.moveTo(x - r * 0.7, y + 3); cr.curveTo(x - r * 0.3, y - 5, x + r * 0.3, y - 5, x + r * 0.7, y + 3);
    cr.setSourceRGBA(1, 1, 1, 0.9); cr.setLineWidth(2.4); cr.stroke(); return; }
  if (p.eyes === 'cross') {
    cr.moveTo(x - 6 * side, y - 5); cr.lineTo(x + 5 * side, y); cr.lineTo(x - 6 * side, y + 5);
    cr.setSourceRGBA(1, 1, 1, 0.9); cr.setLineWidth(2.4); cr.stroke(); return; }
  cr.arc(x, y, r, 0, TAU); cr.setSourceRGBA(0.07, 0.06, 0.05, 1); cr.fill();
  cr.arc(x, y, r - 1, 0, TAU); cr.setSourceRGBA(...AMBER, 1); cr.setLineWidth(2); cr.stroke();
  const [gx, gy] = p.gaze;
  cr.setSourceRGBA(1, 1, 1, 0.95);
  cr.arc(x + gx * 0.6 + r * 0.28, y + gy * 0.6 - r * 0.3, r * (p.eyes === 'wide' ? 0.32 : 0.25), 0, TAU); cr.fill();
  cr.arc(x + gx * 0.6 - r * 0.3, y + gy * 0.6 + r * 0.3, r * 0.1, 0, TAU); cr.fill();
}

function paint(cr, w, h, mood, t) {
  const p = pose(mood, t);
  const s = w / AW;
  cr.save(); cr.scale(s, s); cr.translate(p.jx, 0);
  const x0 = (AW - NW) / 2, nh = NH + p.grow;
  const pawY = nh, pawXs = [AW / 2 - 26 + p.pawX[0], AW / 2 + 26 + p.pawX[1]];
  const pieces = [() => notchPath(cr, x0, nh)];
  p.paws.forEach((o, i) => { if (o > 0.05) pieces.push(() => pawPath(cr, pawXs[i], pawY, o)); });
  if (p.tailOut > 0.05) pieces.push(() => tailPath(cr, x0 + NW - 18, nh, p.tail, p.tailOut));
  // a soft light rim (like a sticker border) so the black cat shows on any wallpaper
  for (const [lw, a] of [[9, 0.05], [5, 0.12], [2.2, 0.55]]) {
    for (const f of pieces) { f(); cr.setSourceRGBA(1, 1, 1, a); cr.setLineWidth(lw); cr.stroke(); }
  }
  for (const f of pieces) { f(); cr.setSourceRGBA(0, 0, 0, 1); cr.fill(); }
  // toe lines on the paws
  p.paws.forEach((o, i) => { if (o > 0.5) { cr.setSourceRGBA(1, 1, 1, 0.45); cr.setLineWidth(1);
    for (const dx of [-3, 3]) { cr.moveTo(pawXs[i] + dx, pawY + 4 * o); cr.lineTo(pawXs[i] + dx, pawY + 7 * o); cr.stroke(); } } });
  const ey = 6 + nh * 0.52;
  eye(cr, AW / 2 - 24, ey, p, -1); eye(cr, AW / 2 + 24, ey, p, 1);
  if (p.blush) for (const x of [AW / 2 - 44, AW / 2 + 44]) { cr.save(); cr.translate(x, ey + 9); cr.scale(6, 2.8); cr.arc(0, 0, 1, 0, TAU); cr.restore(); cr.setSourceRGBA(...PINK, 0.6); cr.fill(); }
  // doodles, below and beside the notch
  cr.selectFontFace('Sans', 0, 1);
  for (const x of p.extras) {
    if (x === 'zzz') for (let k = 0; k < 3; k++) { const q = (t * 0.35 + k / 3) % 1;
      cr.setSourceRGBA(1, 1, 1, 0.9 * (1 - q)); cr.setFontSize(8 + q * 6); cr.moveTo(x0 - 6 - q * 16, nh + 10 + q * 20); cr.showText('z'); }
    else if (x === 'dots') for (let k = 0; k < 3; k++) { const on = Math.floor(t * 3) % 4 > k;
      cr.arc(x0 - 26 + k * 8, nh + 6, 2.2, 0, TAU); cr.setSourceRGBA(1, 1, 1, on ? 0.95 : 0.25); cr.fill(); }
    else if (x === 'spinner') for (let k = 0; k < 8; k++) { const a = TAU * k / 8 + t * 3;
      cr.arc(x0 - 18 + Math.cos(a) * 7, nh + 4 + Math.sin(a) * 7, 0.8 + 1.1 * ((k / 8 + t * 0.5) % 1), 0, TAU); cr.setSourceRGBA(1, 1, 1, 0.85); cr.fill(); }
    else if (x === 'hearts' || x === 'petals') for (let k = 0; k < 3; k++) { const q = (t * 0.5 + k / 3) % 1, sx = [x0 - 14, x0 + NW + 14, x0 + NW + 30][k];
      if (x === 'hearts') heart(cr, sx + Math.sin(q * 6 + k) * 3, nh + 30 - q * 30, 1.1); else sparkle(cr, sx, nh + 26 - q * 26, 0.6);
      cr.setSourceRGBA(...PINK, 1 - q); cr.fill(); }
    else if (x === 'sparkle') for (const [sx, sy, k] of [[x0 - 14, nh, 0], [x0 + NW + 16, nh - 6, 1], [x0 + NW + 4, nh + 22, 2]]) {
      const v = 0.5 + 0.5 * Math.sin(t * 6 + k * 2); sparkle(cr, sx, sy, 0.6 + v * 0.5); cr.setSourceRGBA(...AMBER, 0.5 + 0.5 * v); cr.fill(); }
    else if (x === 'questions') for (const [qx, qy, k] of [[x0 - 18, nh + 2, 0], [x0 - 30, nh + 22, 1], [x0 + NW + 6, nh + 30, 2]]) {
      cr.setSourceRGBA(1, 1, 1, 0.9); cr.setFontSize(10 + (k % 2) * 3); cr.moveTo(qx, qy + Math.sin(t * 3 + k) * 2); cr.showText('?'); }
    else if (x === 'notes') for (let k = 0; k < 2; k++) { const q = (t * 0.5 + k / 2) % 1;
      cr.setSourceRGBA(...PINK, 1 - q); note(cr, k ? x0 + NW + 30 : x0 - 16, nh + 34 - q * 30, 0.8); }
    else if (x === 'tears') for (const ex of [AW / 2 - 28, AW / 2 + 28]) for (let k = 0; k < 3; k++) {
      const q = (t * 0.8 + k / 3) % 1; cr.arc(ex, ey + 8 + q * 46, 2.4 * (1 - q * 0.3), 0, TAU); cr.setSourceRGBA(...BLUE, 1 - q * 0.7); cr.fill(); }
    else if (x === 'vein') { const v = 1 + 0.15 * Math.sin(t * 8); cr.save(); cr.translate(x0 + NW + 16, nh + 4); cr.scale(v * 0.8, v * 0.8);
      cr.setSourceRGBA(...RED, 1); cr.setLineWidth(3);
      for (let k = 0; k < 4; k++) { cr.save(); cr.rotate(k * Math.PI / 2); cr.moveTo(3, -8); cr.curveTo(3, -3, 3, -3, 8, -3); cr.stroke(); cr.restore(); }
      cr.restore(); }
  }
  cr.restore();
}

const Area = GObject.registerClass(class Area extends St.DrawingArea {
  _init(w) { super._init({width: w, height: Math.round(w * AH / AW)}); this.mood = 'sleeping'; this.t0 = GLib.get_monotonic_time(); }
  setMood(m) { this.mood = m; this.t0 = GLib.get_monotonic_time(); }
  vfunc_repaint() { const cr = this.get_context(); const [w, h] = this.get_surface_size();
    paint(cr, w, h, this.mood, (GLib.get_monotonic_time() - this.t0) / 1e6); cr.$dispose(); }
});

const kids = [];
function spawn(argv) { const p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' ')); }
async function run() {
  if (globalThis.__notchCatRan) await new Promise(() => {});   // switching the island off restarts test extensions: the 2nd copy just waits
  globalThis.__notchCatRan = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  try { Main.extensionManager.disableExtension('cartouche@dabane-ghassan.github.io'); } catch (e) {}   // test session only
  await sleep(800);
  const W = global.stage.width, H = global.stage.height;
  // the real notch, at the top edge of the screen
  const real = new Area(330); Main.uiGroup.add_child(real); real.set_position(Math.round(W / 2 - 165), 0);
  // a zoomed copy so the details are easy to see
  const zoomBg = new St.Widget({style: 'background-color: rgba(30,30,32,0.92); border-radius: 28px;', width: 1000, height: 420});
  Main.uiGroup.add_child(zoomBg); zoomBg.set_position(Math.round(W / 2 - 500), 330);
  const zoom = new Area(990); Main.uiGroup.add_child(zoom); zoom.set_position(Math.round(W / 2 - 495), 330);
  const lab = new St.Label({style: 'font-family: monospace; font-size: 16pt; color: rgba(255,255,255,0.85);'}); Main.uiGroup.add_child(lab);
  const cap = new St.Label({text: 'zoomed ×3  ·  the real one is at the top of the screen', style: 'font-family: monospace; font-size: 10pt; color: rgba(255,255,255,0.45);'});
  Main.uiGroup.add_child(cap); cap.set_position(Math.round(W / 2 - 480), 712);
  const tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => { real.queue_repaint(); zoom.queue_repaint(); return GLib.SOURCE_CONTINUE; });
  spawn(['pipewire']); await sleep(800); spawn(['wireplumber']); await sleep(2500);
  const proxy = Main.screenshotUI._screencastProxy;
  log2('start rec');
  await proxy.ScreencastAsync(OUTDIR + '/notchcat', {'draw-cursor': new GLib.Variant('b', false), 'framerate': new GLib.Variant('i', 30)});
  for (const m of MOODS) {
    real.setMood(m); zoom.setMood(m); lab.text = m.toUpperCase();
    lab.set_position(Math.round(W / 2 - lab.width / 2), 780);
    log2('mood ' + m);
    await sleep(1500);
    try { await shot(OUTDIR + `/m-${m}.png`); } catch (e) { log2('shot failed ' + m + ' ' + e); }
    await sleep(1700);
  }
  await proxy.StopScreencastAsync(); GLib.source_remove(tick);
  log2('filmed');
}

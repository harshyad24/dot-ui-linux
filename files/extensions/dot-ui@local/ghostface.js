// Ghost's faces (3D ball and cat) and the little effects beside them, drawn with cairo.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';
import Cairo from 'cairo';

const TAU = Math.PI * 2;
const AMBER = [1.0, 0.72, 0.30], RED = [0.95, 0.22, 0.24];
const ease = q => 1 - (1 - Math.min(1, Math.max(0, q))) ** 3;
const back = q => { q = Math.min(1, Math.max(0, q)); const c = 1.9; return 1 + (c + 1) * (q - 1) ** 3 + c * (q - 1) ** 2; };

export const MAIN = {mood: 'waking', t0: 0, gaze: [0, 0], style: 'ball'};
let G = MAIN;
const now = () => (GLib.get_monotonic_time() - G.t0) / 1e6;
export function setMood(m) { MAIN.mood = m; MAIN.t0 = GLib.get_monotonic_time(); }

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
  if (m === 'sleep' || m === 'music') open = 0;
  else if (m === 'waking') open = t < 1.0 ? 0 : (t < 1.15 ? 0.3 : (t < 1.35 ? 0.1 : ease((t - 1.35) / 0.35)));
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
  if (m === 'sleep' || m === 'music') open = 0;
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
export function paintFace(cr, w, h) { if (G.style === 'ball') paintBall(cr, w, h); else paintCat(cr, w, h); }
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
export function paintFx(cr, w, h) {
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
  if (m === 'music') for (let k = 0; k < 2; k++) { const q = (t * 0.6 + k / 2) % 1; cr.save(); cr.translate(12 + k * 16, 34 - q * 22);
    cr.save(); cr.scale(3.4, 2.7); cr.arc(0, 0, 1, 0, TAU); cr.restore(); cr.rectangle(2.2, -11, 1.5, 11); cr.setSourceRGBA(...(k ? AMBER : [1, 1, 1]), 1 - q); cr.fill(); cr.restore(); }
  if (m === 'recording') { const v = 0.6 + 0.4 * Math.sin(t * 4); cr.arc(22, 22, 9 * v + 2, 0, TAU); cr.setSourceRGBA(...RED, 0.25); cr.fill(); cr.arc(22, 22, 7, 0, TAU); cr.setSourceRGBA(...RED, 1); cr.fill(); }
  if (m === 'listening') for (let k = 0; k < 5; k++) { const v = 0.3 + 0.7 * Math.abs(Math.sin(t * 5 + k * 1.3)); cr.rectangle(6 + k * 7, 22 - v * 12, 4, v * 24); cr.setSourceRGBA(1, 1, 1, 0.9); cr.fill(); }
  if (m === 'timer') { const p = Math.min(1, Math.max(0, G.progress ?? 0)); cr.setLineWidth(3.5); cr.arc(22, 22, 13, 0, TAU); cr.setSourceRGBA(1, 1, 1, 0.15); cr.stroke();
    cr.arc(22, 22, 13, -Math.PI / 2, -Math.PI / 2 + TAU * (1 - p)); cr.setSourceRGBA(...AMBER, 1); cr.stroke(); }
  if (m === 'sleep') { cr.selectFontFace('Sans', 0, 1); for (let k = 0; k < 3; k++) { const q = (t * 0.45 + k / 3) % 1;
    cr.setFontSize(9 + q * 9); cr.moveTo(8 + q * 16, 36 - q * 24); cr.setSourceRGBA(1, 1, 1, 0.9 * (1 - q)); cr.showText('z'); } }
  if (m === 'waking' && t < 1.2) { cr.selectFontFace('Sans', 0, 1); for (let k = 0; k < 2; k++) { const q = (t * 0.9 + k / 2) % 1;
    cr.setFontSize(10 + q * 6); cr.moveTo(10 + q * 14, 34 - q * 18); cr.setSourceRGBA(1, 1, 1, (1 - q) * (1 - t / 1.2)); cr.showText('z'); } }
  cr.restore();
}

export const Area = GObject.registerClass({GTypeName: 'DotUiGhostArea'}, class Area extends St.DrawingArea {
  _init(w, h, fn, st = MAIN) { super._init({width: w, height: h, y_align: Clutter.ActorAlign.CENTER}); this.fn = fn; this.st = st; }
  vfunc_repaint() { G = this.st; const cr = this.get_context(); const [w, h] = this.get_surface_size(); this.fn(cr, w, h); cr.$dispose(); }
});


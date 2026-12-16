import St from 'gi://St';
import GObject from 'gi://GObject';
import Cairo from 'cairo';
// Ghost as a little black loaf cat (original, in a cute sticker style): film every mood.
const TAU = Math.PI * 2;
const AMBER = [0.84, 0.66, 0.38], PINK = [0.98, 0.55, 0.6], BLUE = [0.45, 0.75, 0.95], RED = [0.9, 0.2, 0.22];
const MOODS = ['sleeping', 'waking', 'idle', 'listening', 'thinking', 'working', 'happy', 'shy', 'surprised', 'asking', 'music', 'sad', 'angry', 'petting'];
const ease = q => 1 - (1 - Math.min(1, Math.max(0, q))) ** 3;

function smooth(cr, pts) {
  const n = pts.length;
  cr.moveTo(...pts[0]);
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    cr.curveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
  }
  cr.closePath();
}
// the loaf: round body, two soft ears, a little tail curled at the side
function body(flat, earUp, tail) {
  const e = earUp * 6;
  return [
    [34, 134], [22, 108], [26, 78], [38, 56],
    [44, 44 - e * 0.4], [50, 22 - e], [58, 20 - e], [74, 36],
    [100, 33], [126, 36],
    [142, 20 - e], [150, 22 - e], [156, 44 - e * 0.4],
    [166, 60], [174, 88], [176, 114],
    [184 + tail, 112 + tail * 0.3], [194 + tail, 120], [188 + tail * 0.6, 132], [172, 136],
    [100, 139], [50, 138],
  ].map(([x, y]) => [x, 139 - (139 - y) * flat]);
}
function heart(cr, x, y, s) {
  cr.save(); cr.translate(x, y); cr.scale(s, s);
  cr.moveTo(0, 3); cr.curveTo(-6, -2, -4, -8, 0, -4); cr.curveTo(4, -8, 6, -2, 0, 3); cr.closePath();
  cr.restore();
}
function sparkle(cr, x, y, s) {
  cr.save(); cr.translate(x, y); cr.scale(s, s);
  cr.moveTo(0, -6); cr.curveTo(1, -1, 1, -1, 6, 0); cr.curveTo(1, 1, 1, 1, 0, 6); cr.curveTo(-1, 1, -1, 1, -6, 0); cr.curveTo(-1, -1, -1, -1, 0, -6);
  cr.closePath(); cr.restore();
}
function note(cr, x, y, s) {
  cr.save(); cr.translate(x, y); cr.scale(s, s);
  cr.save(); cr.scale(4, 3.2); cr.arc(0, 0, 1, 0, TAU); cr.restore(); cr.fill();
  cr.rectangle(2.8, -14, 1.8, 14); cr.fill();
  cr.moveTo(4.6, -14); cr.curveTo(9, -11, 9.5, -7, 7.5, -4); cr.curveTo(8, -8, 6.5, -10, 4.6, -10); cr.closePath(); cr.fill();
  cr.restore();
}

function pose(mood, t) {
  const blink = (t % 4.2) < 0.13;
  const p = {flat: 1 + 0.015 * Math.sin(t * 1.8), earUp: 0, tail: Math.sin(t * 1.3) * 2, dx: 0, dy: 0, tilt: 0,
    eyes: blink ? 'blink' : 'open', eyeR: 21, gaze: [0, 0], blush: 0, extras: []};
  switch (mood) {
  case 'sleeping': Object.assign(p, {flat: 0.78 + 0.02 * Math.sin(t * 1.2), eyes: 'shut', extras: ['zzz']}); break;
  case 'waking': { const q = t % 3.4;
    Object.assign(p, {flat: 0.78 + 0.24 * ease(q / 0.9) - 0.02 * Math.sin(Math.min(q, 2) * 6) * Math.exp(-q), eyes: q < 0.8 ? 'shut' : (q > 2.5 && q < 2.62 ? 'blink' : 'open'), earUp: ease((q - 0.6) / 0.5)});
    break; }
  case 'idle': break;
  case 'listening': Object.assign(p, {earUp: 1, eyeR: 23, tilt: Math.sin(t * 0.8) * 0.06}); break;
  case 'thinking': Object.assign(p, {gaze: [5, -6], tilt: -0.05, extras: ['dots']}); break;
  case 'working': Object.assign(p, {gaze: [Math.sin(t * 2.6) * 6, 2], extras: ['spinner']}); break;
  case 'happy': Object.assign(p, {eyes: 'smile', blush: 1, dy: -Math.abs(Math.sin(t * 4)) * 6, extras: ['hearts']}); break;
  case 'shy': Object.assign(p, {gaze: [-8, 4], blush: 1, flat: 0.95, dx: 4, tilt: 0.06, extras: ['petals']}); break;
  case 'surprised': { const j = Math.exp(-((t % 2.2)) * 4); Object.assign(p, {eyeR: 26, earUp: 1.4, dy: -j * 16, flat: 1 + j * 0.08, eyes: 'wide', extras: ['sparkle']}); break; }
  case 'asking': Object.assign(p, {tilt: 0.09, gaze: [3, -3], extras: ['questions']}); break;
  case 'music': Object.assign(p, {eyes: 'shut', tilt: Math.sin(t * 3.4) * 0.1, dy: -Math.abs(Math.sin(t * 3.4)) * 3, extras: ['notes']}); break;
  case 'sad': Object.assign(p, {flat: 0.92, earUp: -0.8, gaze: [0, 3], eyeR: 23, extras: ['tears']}); break;
  case 'angry': Object.assign(p, {earUp: -0.5, eyes: 'cross', dx: Math.sin(t * 30) * 1.2 * ((t % 1.5) < 0.4), extras: ['vein']}); break;
  case 'petting': { const sq = Math.abs(Math.sin(t * 5)) * Math.exp(-((t % 1.8)) * 1.5);
    Object.assign(p, {eyes: 'smile', flat: 1 - 0.12 * sq, blush: 1, extras: ['hearts']}); break; }
  }
  return p;
}

function eye(cr, x, y, p, t, side) {
  const r = p.eyeR;
  cr.setLineCap(1);
  if (p.eyes === 'shut' || p.eyes === 'blink') {             // ‿ closed
    cr.moveTo(x - r * 0.7, y - 2); cr.curveTo(x - r * 0.3, y + 7, x + r * 0.3, y + 7, x + r * 0.7, y - 2);
    cr.setSourceRGBA(1, 1, 1, 0.9); cr.setLineWidth(3); cr.stroke(); return;
  }
  if (p.eyes === 'smile') {                                   // ^ happy squint
    cr.moveTo(x - r * 0.6, y + 4); cr.curveTo(x - r * 0.3, y - 8, x + r * 0.3, y - 8, x + r * 0.6, y + 4);
    cr.setSourceRGBA(1, 1, 1, 0.9); cr.setLineWidth(3.2); cr.stroke(); return;
  }
  if (p.eyes === 'cross') {                                   // > <
    const d = side;
    cr.moveTo(x - 9 * d, y - 8); cr.lineTo(x + 7 * d, y); cr.lineTo(x - 9 * d, y + 8);
    cr.setSourceRGBA(1, 1, 1, 0.9); cr.setLineWidth(3.2); cr.stroke(); return;
  }
  // a big round eye: dark inside, amber ring, two highlights that follow the gaze
  cr.arc(x, y, r, 0, TAU); cr.setSourceRGBA(0.06, 0.05, 0.04, 1); cr.fill();
  cr.arc(x, y, r - 1.5, 0, TAU); cr.setSourceRGBA(...AMBER, 1); cr.setLineWidth(3); cr.stroke();
  const [gx, gy] = p.gaze;
  cr.setSourceRGBA(1, 1, 1, 0.95);
  cr.arc(x + gx + r * 0.28, y + gy - r * 0.32, r * (p.eyes === 'wide' ? 0.3 : 0.24), 0, TAU); cr.fill();
  cr.arc(x + gx - r * 0.3, y + gy + r * 0.3, r * 0.1, 0, TAU); cr.fill();
}

function paint(cr, w, h, mood, t) {
  const p = pose(mood, t);
  const s = Math.min(w / 200, h / 150) * 0.92;
  cr.save();
  cr.translate(w / 2, h / 2); cr.scale(s, s); cr.translate(-100 + p.dx, -78 + p.dy);
  cr.translate(100, 139); cr.rotate(p.tilt); cr.translate(-100, -139);
  const pts = body(p.flat, p.earUp, p.tail);
  // the soft white outline that keeps a black cat visible on the black island
  for (const [lw, a] of [[16, 0.05], [10, 0.1], [6, 0.25], [3.4, 0.95]]) {
    smooth(cr, pts); cr.setSourceRGBA(1, 1, 1, a); cr.setLineWidth(lw); cr.stroke();
  }
  smooth(cr, pts); cr.setSourceRGBA(0, 0, 0, 1); cr.fill();
  // whisker-tufts on the head
  cr.setSourceRGBA(1, 1, 1, 0.55); cr.setLineWidth(1.4);
  for (const x of [92, 100, 108]) { const y = 139 - (139 - 33) * p.flat; cr.moveTo(x, y + 1); cr.lineTo(x + (x - 100) * 0.25, y - 5); cr.stroke(); }
  const ey = 139 - (139 - 84) * p.flat;
  eye(cr, 76, ey, p, t, -1); eye(cr, 124, ey, p, t, 1);
  if (p.blush) {
    for (const x of [62, 138]) { cr.save(); cr.translate(x, ey + 22); cr.scale(9, 4.5); cr.arc(0, 0, 1, 0, TAU); cr.restore(); cr.setSourceRGBA(...PINK, 0.55); cr.fill(); }
  }
  // tears
  if (p.extras.includes('tears')) {
    for (const x of [68, 132]) {
      for (let k = 0; k < 3; k++) {
        const q = (t * 0.8 + k / 3) % 1;
        cr.arc(x + (x < 100 ? -2 : 2) * q * 4, ey + 20 + q * 30, 3.4 * (1 - q * 0.4), 0, TAU);
        cr.setSourceRGBA(...BLUE, 1 - q * 0.6); cr.fill();
      }
    }
  }
  cr.restore();

  // doodles around the cat (they don't tilt with it)
  cr.save();
  cr.translate(w / 2, h / 2); cr.scale(s, s); cr.translate(-100, -78);
  cr.selectFontFace('Sans', 0, 1);
  for (const x of p.extras) {
    if (x === 'zzz') {
      for (let k = 0; k < 3; k++) { const q = (t * 0.35 + k / 3) % 1;
        cr.setSourceRGBA(1, 1, 1, 0.9 * (1 - q)); cr.setFontSize(10 + q * 9); cr.moveTo(16 - q * 10, 52 - q * 34); cr.showText('z'); }
    } else if (x === 'dots') {
      for (let k = 0; k < 3; k++) { const on = Math.floor(t * 3) % 4 > k;
        cr.arc(150 + k * 11, 12, 3.2, 0, TAU); cr.setSourceRGBA(1, 1, 1, on ? 0.95 : 0.25); cr.fill(); }
    } else if (x === 'spinner') {
      for (let k = 0; k < 8; k++) { const a = TAU * k / 8 + t * 3;
        cr.arc(178 + Math.cos(a) * 11, 30 + Math.sin(a) * 11, 1.2 + 1.6 * ((k / 8 + t * 0.5) % 1), 0, TAU); cr.setSourceRGBA(1, 1, 1, 0.85); cr.fill(); }
    } else if (x === 'hearts' || x === 'petals') {
      for (let k = 0; k < 3; k++) { const q = (t * 0.45 + k / 3) % 1, sx = [20, 178, 168][k];
        if (x === 'hearts') heart(cr, sx + Math.sin(q * 6 + k) * 4, 70 - q * 60, 1.4); else sparkle(cr, sx, 64 - q * 50, 0.8);
        cr.setSourceRGBA(...PINK, 1 - q); cr.fill(); }
    } else if (x === 'sparkle') {
      for (const [sx, sy, k] of [[24, 30, 0], [176, 24, 1], [186, 70, 2]]) {
        const v = 0.5 + 0.5 * Math.sin(t * 6 + k * 2); sparkle(cr, sx, sy, 0.8 + v * 0.6); cr.setSourceRGBA(...AMBER, 0.5 + 0.5 * v); cr.fill(); }
    } else if (x === 'questions') {
      for (const [qx, qy, k] of [[22, 36, 0], [170, 18, 1], [184, 48, 2], [12, 70, 3]]) {
        const b = Math.sin(t * 3 + k) * 3; cr.setSourceRGBA(1, 1, 1, 0.9); cr.setFontSize(13 + (k % 2) * 4); cr.moveTo(qx, qy + b); cr.showText('?'); }
    } else if (x === 'notes') {
      for (let k = 0; k < 2; k++) { const q = (t * 0.5 + k / 2) % 1; cr.setSourceRGBA(...PINK, 1 - q); note(cr, k ? 182 - q * 6 : 16 + q * 6, 80 - q * 54, 1.1); }
    } else if (x === 'vein') {
      const v = 1 + 0.15 * Math.sin(t * 8); cr.save(); cr.translate(168, 30); cr.scale(v, v);
      cr.setSourceRGBA(...RED, 1); cr.setLineWidth(3);
      for (let k = 0; k < 4; k++) { cr.save(); cr.rotate(k * Math.PI / 2); cr.moveTo(3, -8); cr.curveTo(3, -3, 3, -3, 8, -3); cr.stroke(); cr.restore(); }
      cr.restore();
    }
  }
  cr.restore();
}

const Area = GObject.registerClass(class Area extends St.DrawingArea {
  _init(w, h, pill) { super._init({width: w, height: h}); this.pill = pill; this.mood = 'sleeping'; this.t0 = GLib.get_monotonic_time(); }
  setMood(m) { this.mood = m; this.t0 = GLib.get_monotonic_time(); }
  vfunc_repaint() {
    const cr = this.get_context(); const [w, h] = this.get_surface_size();
    if (this.pill) { cr.arc(h / 2, h / 2, h / 2, Math.PI / 2, 3 * Math.PI / 2); cr.arc(w - h / 2, h / 2, h / 2, -Math.PI / 2, Math.PI / 2); cr.closePath(); cr.setSourceRGBA(0, 0, 0, 1); cr.fill(); }
    const cw = this.pill ? h * 1.4 : w;
    cr.save(); cr.translate((w - cw) / 2, 0);
    paint(cr, cw, h, this.mood, (GLib.get_monotonic_time() - this.t0) / 1e6);
    cr.restore(); cr.$dispose();
  }
});

const kids = [];
function spawn(argv) { const p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE); kids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', kids.map(k => k.get_identifier()).filter(Boolean).join(' ')); }
async function run() {
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  for (let i = 0; i < 12; i++) { if (Main.overview.visible) Main.overview.hide(); await sleep(250); }
  const W = global.stage.width, H = global.stage.height;
  const bg = new St.Widget({style: 'background-color: #111;', width: W, height: H}); Main.uiGroup.add_child(bg);
  const panel = new St.Widget({style: 'background-color: #000; border-radius: 60px;', width: 620, height: 470}); bg.add_child(panel);
  panel.set_position(Math.round(W / 2 - 310), 230);
  const big = new Area(560, 400, false); bg.add_child(big); big.set_position(Math.round(W / 2 - 280), 250);
  const small = new Area(190, 40, true); bg.add_child(small); small.set_position(Math.round(W / 2 - 95), 14);
  const lab = new St.Label({style: 'font-family: monospace; font-size: 16pt; color: rgba(255,255,255,0.8);'}); bg.add_child(lab);
  const cap = new St.Label({text: 'real island size ↑', style: 'font-family: monospace; font-size: 9pt; color: rgba(255,255,255,0.35);'}); bg.add_child(cap);
  cap.set_position(Math.round(W / 2 + 110), 26);
  const tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => { big.queue_repaint(); small.queue_repaint(); return GLib.SOURCE_CONTINUE; });
  spawn(['pipewire']); await sleep(800); spawn(['wireplumber']); await sleep(2500);
  const proxy = Main.screenshotUI._screencastProxy;
  await proxy.ScreencastAsync(OUTDIR + '/cat', {'draw-cursor': new GLib.Variant('b', false), 'framerate': new GLib.Variant('i', 30)});
  for (const m of MOODS) {
    big.setMood(m); small.setMood(m); lab.text = m.toUpperCase();
    lab.set_position(Math.round(W / 2 - lab.width / 2), 730);
    await sleep(1500); await shot(OUTDIR + `/m-${m}.png`); await sleep(1700);
  }
  await proxy.StopScreencastAsync(); GLib.source_remove(tick);
  log2('filmed');
}

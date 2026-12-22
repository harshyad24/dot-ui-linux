// dot-ui Studio — the editor page: state + history, panels, crop tool, curve editor, export.
'use strict';

/* ---------------------------------------------------------------- bridge */
const pending = new Map();
let seq = 0;
window.__studioReply = m => { const p = pending.get(m.id); if (!p) return; pending.delete(m.id); m.ok ? p.res(m.data) : p.rej(new Error(m.error)); };
function call(method, params = {}) {
  return new Promise((res, rej) => {
    const id = ++seq; pending.set(id, {res, rej});
    window.webkit.messageHandlers.studio.postMessage(JSON.stringify({id, method, params}));
  });
}
const $ = s => document.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v; else if (k === 'html') e.innerHTML = v; else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};
const clone = o => JSON.parse(JSON.stringify(o));
function toast(text, link) {
  const t = $('#toast'); t.innerHTML = ''; t.append(text);
  if (link) { const a = h('a', {onclick: link.fn}, link.text); t.append(' ', a); }
  t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), link ? 7000 : 3200);
}
function busy(on, text = 'Working…') { $('#busy').classList.toggle('show', !!on); $('#busytext').textContent = text; }

/* ---------------------------------------------------------------- state */
const FRESH = () => ({
  p: {}, hsl: {}, curves: {rgb: [[0, 0], [1, 1]], r: [[0, 0], [1, 1]], g: [[0, 0], [1, 1]], b: [[0, 0], [1, 1]]},
  geo: {rot: 0, flipH: false, flipV: false, angle: 0, crop: null},
  local: {mask: null, label: '', p: {}}, bg: {mask: null, mode: 'none', color: '#ffffff', img: null}, base: null,
});
const S = {
  doc: null, st: FRESH(), hist: [], hi: -1, R: null, src: null, masks: {}, dirty: true,
  view: {fit: true, scale: 1, off: [0, 0]}, before: false, tab: 'adjust', crop: null, showMask: false,
};
window.Studio = S;

function commit(label) {
  const snap = clone(S.st);
  const top = S.hist[S.hi];
  const now = Date.now();
  if (top && top.label === label && now - top.t < 900 && S.hi === S.hist.length - 1) { top.st = snap; top.t = now; }
  else { S.hist = S.hist.slice(0, S.hi + 1); S.hist.push({label, st: snap, t: now}); S.hi = S.hist.length - 1; }
  afterChange();
}
function go(i) {
  if (i < 0 || i >= S.hist.length) return;
  S.hi = i; S.st = clone(S.hist[i].st);
  syncTextures().then(() => { refreshPanels(); afterChange(true); });
}
function afterChange(noSave) {
  $('#b-undo').disabled = S.hi <= 0; $('#b-redo').disabled = S.hi >= S.hist.length - 1;
  drawHistory(); markGroups(); redraw();
  if (!noSave && S.doc) { clearTimeout(afterChange.t); afterChange.t = setTimeout(() => call('studio.saveRecipe', {path: S.doc.path, recipe: S.st}).catch(() => {}), 800); }
}
function redraw() { S.dirty = true; }

/* ---------------------------------------------------------------- open */
async function open(path) {
  try {
    const d = await call('studio.open', {path: path || ''});
    if (!d) return;
    busy(true, 'Opening…');
    S.doc = d; S.st = FRESH(); S.masks = {};
    await syncTextures();
    S.hist = [{label: 'Opened', st: clone(S.st), t: 0}]; S.hi = 0;
    $('#empty').classList.add('hidden');
    $('#fileinfo').textContent = `${d.name} · ${d.w} × ${d.h}`;
    $('#meta').textContent = [d.camera, (d.bytes / 1e6).toFixed(1) + ' MB'].filter(Boolean).join(' · ');
    S.view.fit = true;
    refreshPanels(); afterChange(true);
    if (d.recipe && JSON.stringify(d.recipe) !== JSON.stringify(FRESH()))
      toast('You edited this photo before.', {text: 'Restore those edits', fn: () => restore(d.recipe)});
  } catch (e) { toast(e.message); } finally { busy(false); }
}
async function restore(r) {
  S.st = Object.assign(FRESH(), clone(r)); await syncTextures(); refreshPanels(); commit('Restored earlier edits');
  $('#toast').classList.remove('show');
}
/** textures for the current state: the base picture (original or an ML result) and the masks */
async function syncTextures() {
  if (!S.R || !S.doc) return;
  const want = [S.st.base || S.doc.url, S.st.local.mask, S.st.bg.mask, S.st.bg.mode === 'image' ? S.st.bg.img : null];
  const [src, local, bg, bgImg] = await Promise.all(want.map((u, i) => u ? S.R.load(u, i === 0) : null));
  S.src = src; S.masks = {local, bg, bgImg};
  S.R.forget(new Set(S.hist.flatMap(x => [x.st.base, x.st.local.mask, x.st.bg.mask, x.st.bg.img]).concat(want, [S.doc.url]).filter(Boolean)));
  redraw();
}

/* ---------------------------------------------------------------- view + render loop */
function frameSize() { const c = $('#gl'), r = devicePixelRatio || 1; return [Math.round(c.clientWidth * r), Math.round(c.clientHeight * r)]; }
function outSize(full) {
  const g = Renderer.matrix(full ? {...S.st.geo, crop: null} : S.st.geo, S.src.w, S.src.h);
  return g.out;
}
function layout() {
  const [fw, fh] = frameSize();
  const full = S.tab === 'crop';
  const [ow, oh] = outSize(full);
  const pad = 34 * (devicePixelRatio || 1);
  if (S.view.fit || full) {
    const k = Math.min((fw - pad * 2) / ow, (fh - pad * 2) / oh);
    S.view.scale = k; S.view.off = [(fw - ow * k) / 2, (fh - oh * k) / 2];
  }
  $('#zoomlbl').textContent = Math.round(S.view.scale * (S.src.w / S.src.w) * 100 / (devicePixelRatio || 1)) + '%';
  return {frame: [fw, fh], off: S.view.off, scale: S.view.scale, display: true, ow, oh};
}
function loop() {
  if (S.dirty && S.R && S.src) {
    S.dirty = false;
    const c = $('#gl'), [fw, fh] = frameSize();
    if (c.width !== fw || c.height !== fh) { c.width = fw; c.height = fh; }
    const v = layout();
    S.R.draw(S.st, S.src, S.masks, v, {before: S.before, showMask: S.showMask, full: S.tab === 'crop'});
    drawOverlay(v);
    histogram();
  }
  requestAnimationFrame(loop);
}
function zoomAt(k, cx, cy) {
  const v = S.view, r = devicePixelRatio || 1;
  const ns = Math.min(Math.max(v.scale * k, 0.02), 16);
  cx *= r; cy *= r;
  v.off = [cx - (cx - v.off[0]) * ns / v.scale, cy - (cy - v.off[1]) * ns / v.scale];
  v.scale = ns; v.fit = false; redraw();
}
function setZoom100() {
  const [fw, fh] = frameSize(), [ow, oh] = outSize(false), r = devicePixelRatio || 1;
  S.view = {...S.view, fit: false, scale: r, off: [(fw - ow * r) / 2, (fh - oh * r) / 2]}; redraw();
}

/* ---------------------------------------------------------------- histogram */
let histT = 0;
function histogram() {
  clearTimeout(histT);
  histT = setTimeout(() => {
    if (!S.src) return;
    const [ow, oh] = outSize(false), k = 220 / Math.max(ow, oh);
    const w = Math.max(1, Math.round(ow * k)), hh = Math.max(1, Math.round(oh * k));
    const px = S.R.pixels(S.st, S.src, S.masks, w, hh, {});
    const bins = [new Float32Array(64), new Float32Array(64), new Float32Array(64), new Float32Array(64)];
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      bins[0][r >> 2]++; bins[1][g >> 2]++; bins[2][b >> 2]++; bins[3][(r * 54 + g * 183 + b * 19) >> 10]++;
    }
    const c = $('#hist'), x = c.getContext('2d'), W = c.width, H = c.height;
    x.clearRect(0, 0, W, H);
    const max = Math.max(...bins.map(b => Math.max(...b.slice(1, 63)))) || 1;
    const path = (b) => { x.beginPath(); x.moveTo(0, H); for (let i = 0; i < 64; i++) x.lineTo(i / 63 * W, H - Math.min(1, b[i] / max) * (H - 4)); x.lineTo(W, H); x.closePath(); };
    x.globalCompositeOperation = 'lighter';
    [['rgba(215,25,33,.55)', 0], ['rgba(120,200,120,.35)', 1], ['rgba(90,140,255,.45)', 2]].forEach(([col, i]) => { path(bins[i]); x.fillStyle = col; x.fill(); });
    x.globalCompositeOperation = 'source-over';
    path(bins[3]); x.fillStyle = 'rgba(255,255,255,.16)'; x.fill(); x.strokeStyle = 'rgba(255,255,255,.7)'; x.lineWidth = 1; x.stroke();
    // clipping dots
    x.fillStyle = bins[3][0] > max * 0.15 ? '#fff' : '#333'; x.beginPath(); x.arc(5, 6, 2.5, 0, 7); x.fill();
    x.fillStyle = bins[3][63] > max * 0.15 ? '#D71921' : '#333'; x.beginPath(); x.arc(W - 5, 6, 2.5, 0, 7); x.fill();
  }, 140);
}

/* ---------------------------------------------------------------- sliders + groups */
const ctrls = [];     // {key, path, input, val, def, row}
function getv(path) { return path.reduce((o, k) => o?.[k], S.st) ?? 0; }
function setv(path, v) { let o = S.st; for (const k of path.slice(0, -1)) o = o[k] ??= {}; o[path.at(-1)] = v; }
function slider(name, path, {min = -100, max = 100, def = 0, grad = null, fmt = v => (v > 0 ? '+' : '') + v, label} = {}) {
  const input = h('input', {type: 'range', min, max, step: 1, value: def});
  const val = h('span', {class: 'val num'}, fmt(def));
  const row = h('div', {class: 'sl'}, h('span', {class: 'name'}, name), val, input);
  const c = {path, input, val, def, row, fmt, grad, min, max};
  const paint = () => {
    const v = +input.value, z = (def - min) / (max - min) * 100, p = (v - min) / (max - min) * 100;
    const a = Math.min(z, p), b = Math.max(z, p);
    input.style.setProperty('--track', grad ? `linear-gradient(90deg, ${grad[0]}, #2a2a2a 50%, ${grad[1]})`
      : `linear-gradient(90deg, #2a2a2a ${a}%, #fff ${a}%, #fff ${b}%, #2a2a2a ${b}%)`);
    val.textContent = fmt(v); row.classList.toggle('changed', v !== def);
  };
  c.paint = paint;
  input.addEventListener('input', () => { setv(path, +input.value); paint(); redraw(); });
  input.addEventListener('change', () => commit(label || name));
  input.addEventListener('dblclick', () => { input.value = def; setv(path, def); paint(); commit(`${label || name} reset`); });
  val.addEventListener('click', () => {
    const t = prompt(name, input.value); if (t == null || isNaN(+t)) return;
    input.value = Math.max(min, Math.min(max, +t)); setv(path, +input.value); paint(); commit(label || name);
  });
  ctrls.push(c); paint();
  return row;
}
function group(title, body, {closed = false, keys = []} = {}) {
  const g = h('div', {class: 'group' + (closed ? ' closed' : '')},
    h('div', {class: 'head', onclick: () => g.classList.toggle('closed')},
      h('span', {class: 'row'}, h('span', {class: 'label'}, title), h('i', {class: 'mod'})), h('span', {class: 'chev'}, '▼')),
    h('div', {class: 'body'}, body));
  g._keys = keys;
  return g;
}
function markGroups() {
  document.querySelectorAll('.group').forEach(g => {
    if (!g._keys) return;
    g.classList.toggle('modified', g._keys.some(k => typeof k === 'function' ? k() : (S.st.p[k] || 0) !== 0));
  });
}
function refreshPanels() {
  for (const c of ctrls) { c.input.value = getv(c.path) || c.def; c.paint(); }
  hslPaint(); curve.draw(); cropPanelSync(); aiSync?.();
}

/* ---------------------------------------------------------------- looks (one-click starting points) */
const LOOKS = {
  Natural: {p: {contrast: 8, highlights: -18, shadows: 16, vibrance: 14, clarity: 6}},
  Vivid: {p: {contrast: 18, highlights: -12, shadows: 10, vibrance: 34, saturation: 8, clarity: 12}},
  Matte: {p: {contrast: -12, fade: 40, saturation: -14, highlights: -10, temp: 6}},
  Film: {p: {contrast: 10, fade: 22, grain: 28, temp: 10, tint: 4, saturation: -8, vignette: -18},
    curves: {rgb: [[0, 0.06], [0.25, 0.22], [0.75, 0.8], [1, 0.96]]}},
  Warm: {p: {temp: 26, tint: 4, vibrance: 12}},
  Cool: {p: {temp: -24, tint: -2, contrast: 6}},
  'B & W': {p: {saturation: -100, contrast: 22, clarity: 14}},
  Noir: {p: {saturation: -100, contrast: 46, blacks: -24, vignette: -40, grain: 18}},
};
function applyLook(name) {
  const L = LOOKS[name];
  S.st.p = {...clone(L.p)};
  S.st.curves = Object.assign(FRESH().curves, clone(L.curves || {}));
  S.st.hsl = {};
  refreshPanels(); commit(`Look: ${name}`);
}

/* ---------------------------------------------------------------- colour mixer */
const BANDS = [['red', '#e5484d'], ['orange', '#f08c2e'], ['yellow', '#f5d90a'], ['green', '#46a758'], ['aqua', '#12a594'],
  ['blue', '#3e63dd'], ['purple', '#8e4ec6'], ['magenta', '#d6409f']];
let band = 'red';
const hslRows = [];
function hslPanel() {
  const dots = h('div', {class: 'hsl-dots'}, BANDS.map(([b, col]) => {
    const i = h('i', {style: `background:${col}`, title: b, onclick: () => { band = b; hslPaint(); }}); i.dataset.b = b; return i;
  }));
  const mk = (name, k) => {
    const input = h('input', {type: 'range', min: -100, max: 100, value: 0}), val = h('span', {class: 'val num'}, '0');
    const row = h('div', {class: 'sl'}, h('span', {class: 'name'}, name), val, input);
    input.addEventListener('input', () => { (S.st.hsl[band] ??= [0, 0, 0])[k] = +input.value; hslPaint(); redraw(); });
    input.addEventListener('change', () => commit(`${band[0].toUpperCase() + band.slice(1)} ${name.toLowerCase()}`));
    input.addEventListener('dblclick', () => { (S.st.hsl[band] ??= [0, 0, 0])[k] = 0; hslPaint(); commit(`${band} ${name.toLowerCase()} reset`); });
    hslRows.push({input, val, row, k});
    return row;
  };
  return [dots, mk('Hue', 0), mk('Saturation', 1), mk('Luminance', 2)];
}
function hslPaint() {
  document.querySelectorAll('.hsl-dots i').forEach(i => i.classList.toggle('on', i.dataset.b === band));
  for (const r of hslRows) {
    const v = (S.st.hsl[band] || [0, 0, 0])[r.k];
    r.input.value = v; r.val.textContent = (v > 0 ? '+' : '') + v; r.row.classList.toggle('changed', v !== 0);
  }
  redraw();
}

/* ---------------------------------------------------------------- curves */
const curve = {
  ch: 'rgb', drag: -1,
  pts() { return S.st.curves[this.ch]; },
  // monotone cubic (Fritsch–Carlson) through the points -> 256 values
  table(pts) {
    const P = [...pts].sort((a, b) => a[0] - b[0]), n = P.length, out = new Uint8Array(256);
    const dx = [], dy = [], m = [];
    for (let i = 0; i < n - 1; i++) { dx[i] = P[i + 1][0] - P[i][0] || 1e-6; dy[i] = (P[i + 1][1] - P[i][1]) / dx[i]; }
    m[0] = dy[0]; m[n - 1] = dy[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = dy[i - 1] * dy[i] <= 0 ? 0 : (dy[i - 1] + dy[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (dy[i] === 0) { m[i] = m[i + 1] = 0; continue; }
      const a = m[i] / dy[i], b = m[i + 1] / dy[i], s = a * a + b * b;
      if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * dy[i]; m[i + 1] = t * b * dy[i]; }
    }
    for (let k = 0; k < 256; k++) {
      const x = k / 255; let i = 0;
      while (i < n - 2 && x > P[i + 1][0]) i++;
      let y;
      if (x <= P[0][0]) y = P[0][1]; else if (x >= P[n - 1][0]) y = P[n - 1][1];
      else {
        const t = (x - P[i][0]) / dx[i], t2 = t * t, t3 = t2 * t;
        y = (2 * t3 - 3 * t2 + 1) * P[i][1] + (t3 - 2 * t2 + t) * dx[i] * m[i] + (-2 * t3 + 3 * t2) * P[i + 1][1] + (t3 - t2) * dx[i] * m[i + 1];
      }
      out[k] = Math.max(0, Math.min(255, Math.round(y * 255)));
    }
    return out;
  },
  upload() {
    const c = S.st.curves, t = {rgb: this.table(c.rgb), r: this.table(c.r), g: this.table(c.g), b: this.table(c.b)};
    const lut = new Uint8Array(1024);
    for (let i = 0; i < 256; i++) { lut[i * 4] = t.r[i]; lut[i * 4 + 1] = t.g[i]; lut[i * 4 + 2] = t.b[i]; lut[i * 4 + 3] = t.rgb[i]; }
    S.R?.setLut(lut); redraw();
  },
  draw() {
    const c = $('#curve'); if (!c) return;
    const r = devicePixelRatio || 1, W = c.width = c.clientWidth * r, H = c.height = c.clientHeight * r, x = c.getContext('2d');
    x.clearRect(0, 0, W, H);
    x.strokeStyle = '#1c1c1c'; x.lineWidth = 1;
    for (let i = 1; i < 4; i++) { x.beginPath(); x.moveTo(i * W / 4, 0); x.lineTo(i * W / 4, H); x.moveTo(0, i * H / 4); x.lineTo(W, i * H / 4); x.stroke(); }
    x.strokeStyle = '#2a2a2a'; x.beginPath(); x.moveTo(0, H); x.lineTo(W, 0); x.stroke();
    const col = {rgb: '#ffffff', r: '#e5484d', g: '#46a758', b: '#3e63dd'};
    for (const ch of ['r', 'g', 'b', 'rgb']) {
      const t = this.table(S.st.curves[ch]);
      if (ch !== this.ch && t.every((v, i) => v === i)) continue;
      x.strokeStyle = col[ch]; x.globalAlpha = ch === this.ch ? 1 : 0.3; x.lineWidth = (ch === this.ch ? 2 : 1) * r;
      x.beginPath(); for (let i = 0; i < 256; i++) { const px = i / 255 * W, py = H - t[i] / 255 * H; i ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke();
    }
    x.globalAlpha = 1;
    for (const [px, py] of this.pts()) { x.fillStyle = '#000'; x.strokeStyle = '#fff'; x.lineWidth = 1.5 * r; x.beginPath(); x.arc(px * W, H - py * H, 5 * r, 0, 7); x.fill(); x.stroke(); }
    this.upload();
  },
  init(c) {
    const pos = e => { const b = c.getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)), Math.max(0, Math.min(1, 1 - (e.clientY - b.top) / b.height))]; };
    c.addEventListener('mousedown', e => {
      const [px, py] = pos(e), P = this.pts();
      let i = P.findIndex(p => Math.hypot(p[0] - px, p[1] - py) < 0.05);
      if (i < 0) { P.push([px, py]); P.sort((a, b) => a[0] - b[0]); i = P.findIndex(p => p[0] === px); }
      this.drag = i; this.draw();
    });
    window.addEventListener('mousemove', e => {
      if (this.drag < 0) return;
      const P = this.pts(), [px, py] = pos(e), i = this.drag;
      const lo = i === 0 ? 0 : P[i - 1][0] + 0.01, hi = i === P.length - 1 ? 1 : P[i + 1][0] - 0.01;
      P[i] = [i === 0 && P.length > 1 && P[0][0] === 0 ? 0 : i === P.length - 1 && P[i][0] === 1 ? 1 : Math.max(lo, Math.min(hi, px)), py];
      this.draw();
    });
    window.addEventListener('mouseup', () => { if (this.drag >= 0) { this.drag = -1; commit('Curve'); } });
    c.addEventListener('dblclick', e => {
      const [px, py] = pos(e), P = this.pts(), i = P.findIndex(p => Math.hypot(p[0] - px, p[1] - py) < 0.05);
      if (i > 0 && i < P.length - 1) { P.splice(i, 1); this.draw(); commit('Curve point removed'); }
    });
  },
};

/* ---------------------------------------------------------------- crop tool */
const ASPECTS = [['Free', 0], ['Original', -1], ['1:1', 1], ['4:5', 4 / 5], ['3:2', 3 / 2], ['16:9', 16 / 9], ['9:16', 9 / 16]];
let aspect = 0;
function frameWH() { const odd = S.st.geo.rot % 2 === 1; return odd ? [S.src.h, S.src.w] : [S.src.w, S.src.h]; }
function cropRect() { const [W, H] = frameWH(); return S.st.geo.crop || {x: 0, y: 0, w: W, h: H}; }
/** is the crop inside the rotated picture? (its corners, turned back, land on the picture) */
function cropOk(c, angle = S.st.geo.angle) {
  const [W, H] = frameWH(), t = angle * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t);
  if (c.w < 16 || c.h < 16) return false;
  return [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h]].every(([x, y]) => {
    const dx = x - W / 2, dy = y - H / 2, px = cs * dx - sn * dy + W / 2, py = sn * dx + cs * dy + H / 2;
    return px >= -0.5 && py >= -0.5 && px <= W + 0.5 && py <= H + 0.5;
  });
}
/** shrink a crop about its centre until it fits the rotated picture */
function fitCrop(c, angle) {
  if (cropOk(c, angle)) return c;
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) {
    const k = (lo + hi) / 2, t = {x: c.x + c.w * (1 - k) / 2, y: c.y + c.h * (1 - k) / 2, w: c.w * k, h: c.h * k};
    cropOk(t, angle) ? lo = k : hi = k;
  }
  const k = lo; return {x: c.x + c.w * (1 - k) / 2, y: c.y + c.h * (1 - k) / 2, w: c.w * k, h: c.h * k};
}
function setAspect(a) {
  aspect = a;
  const [W, H] = frameWH(), r = a === -1 ? W / H : a;
  if (r) {
    const c = cropRect(), cx = c.x + c.w / 2, cy = c.y + c.h / 2;
    let w = c.w, hh = w / r; if (hh > c.h) { hh = c.h; w = hh * r; }
    S.st.geo.crop = fitCrop({x: cx - w / 2, y: cy - hh / 2, w, h: hh}, S.st.geo.angle);
    commit('Crop shape');
  }
  cropPanelSync(); redraw();
}
let cropUi = {};
function cropPanel() {
  const chips = h('div', {class: 'chips'}, ASPECTS.map(([n, a]) => { const c = h('span', {class: 'chip', onclick: () => setAspect(a)}, n); c.dataset.a = a; return c; }));
  const straighten = slider('Straighten', ['geo', 'angle'], {min: -45, max: 45, fmt: v => (v > 0 ? '+' : '') + v + '°', label: 'Straighten'});
  const inp = ctrls.at(-1).input;
  inp.step = 0.1;
  inp.addEventListener('input', () => {
    const a = +inp.value;
    S.st.geo.crop = fitCrop(cropRect(), a); redraw();
  });
  const turn = (k) => { const g = S.st.geo; g.rot = (g.rot + k + 4) % 4; g.crop = null; g.angle = 0; refreshPanels(); commit(k > 0 ? 'Rotate right' : 'Rotate left'); };
  cropUi.chips = chips;
  return [
    h('div', {class: 'label', style: 'margin:14px 18px 2px'}, 'Shape'), h('div', {style: 'padding:0 18px'}, chips),
    h('div', {style: 'padding:0 18px'}, straighten,
      h('div', {class: 'row', style: 'margin:10px 0 14px; flex-wrap:wrap'},
        h('button', {class: 'small', onclick: () => turn(-1)}, '⟲ Left'), h('button', {class: 'small', onclick: () => turn(1)}, 'Right ⟳'),
        h('button', {class: 'small', onclick: () => { S.st.geo.flipH = !S.st.geo.flipH; commit('Flip'); }}, 'Flip ↔'),
        h('button', {class: 'small', onclick: () => { S.st.geo.flipV = !S.st.geo.flipV; commit('Flip vertical'); }}, 'Flip ↕')),
      h('p', {class: 'tip'}, 'Drag the corners or edges, drag inside to move. The straighten slider keeps the crop inside the photo. Double-click the photo to finish.'),
      h('div', {class: 'row'}, h('button', {class: 'small ghost', onclick: () => { Object.assign(S.st.geo, {crop: null, angle: 0, rot: 0, flipH: false, flipV: false}); aspect = 0; refreshPanels(); commit('Crop reset'); }}, 'Reset'),
        h('button', {class: 'small primary', onclick: () => selectTab('adjust')}, 'Done'))),
  ];
}
function cropPanelSync() {
  cropUi.chips?.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', +c.dataset.a === aspect));
}

/* ---------------------------------------------------------------- overlay: crop handles, brush */
function drawOverlay(v) {
  const o = $('#overlay'), r = devicePixelRatio || 1;
  if (o.width !== v.frame[0] || o.height !== v.frame[1]) { o.width = v.frame[0]; o.height = v.frame[1]; }
  const x = o.getContext('2d'); x.clearRect(0, 0, o.width, o.height);
  if (S.tab === 'crop') {
    const c = cropRect(), X = v.off[0] + c.x * v.scale, Y = v.off[1] + c.y * v.scale, W = c.w * v.scale, H = c.h * v.scale;
    x.fillStyle = 'rgba(0,0,0,.62)';
    x.beginPath(); x.rect(0, 0, o.width, o.height); x.rect(X, Y, W, H); x.fill('evenodd');
    x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 1;
    for (let i = 1; i < 3; i++) { x.beginPath(); x.moveTo(X + W * i / 3, Y); x.lineTo(X + W * i / 3, Y + H); x.moveTo(X, Y + H * i / 3); x.lineTo(X + W, Y + H * i / 3); x.stroke(); }
    x.strokeStyle = '#fff'; x.lineWidth = 1.5 * r; x.strokeRect(X, Y, W, H);
    x.fillStyle = '#fff'; const L = 18 * r, T = 3 * r;
    for (const [cx, cy, sx, sy] of [[X, Y, 1, 1], [X + W, Y, -1, 1], [X, Y + H, 1, -1], [X + W, Y + H, -1, -1]]) {
      x.fillRect(cx - (sx < 0 ? T : 0), cy - (sy < 0 ? T : 0), L * sx, T * sy); x.fillRect(cx - (sx < 0 ? T : 0), cy - (sy < 0 ? T : 0), T * sx, L * sy);
    }
    x.fillStyle = '#D71921'; x.font = `${11 * r}px Ubuntu`; x.fillText(`${Math.round(c.w)} × ${Math.round(c.h)}`, X + 8 * r, Y + H - 9 * r);
  }
  overlayExtra?.(x, v);
}
let overlayExtra = null;
function stageEvents() {
  const o = $('#overlay'), g = $('#gl'), stage = $('#stage');
  let drag = null;
  const toImg = e => { const b = o.getBoundingClientRect(), r = devicePixelRatio || 1, v = S.view;
    return [((e.clientX - b.left) * r - v.off[0]) / v.scale, ((e.clientY - b.top) * r - v.off[1]) / v.scale]; };
  o.addEventListener('mousedown', e => {
    if (S.tab !== 'crop' || !S.src) return;
    const [px, py] = toImg(e), c = cropRect(), tol = 14 * (devicePixelRatio || 1) / S.view.scale;
    const near = (a, b) => Math.abs(a - b) < tol;
    const ex = {l: near(px, c.x), r: near(px, c.x + c.w), t: near(py, c.y), b: near(py, c.y + c.h)};
    const inside = px > c.x && px < c.x + c.w && py > c.y && py < c.y + c.h;
    if (!(ex.l || ex.r || ex.t || ex.b) && !inside) return;
    drag = {ex, move: !(ex.l || ex.r || ex.t || ex.b), p0: [px, py], c0: {...c}};
  });
  window.addEventListener('mousemove', e => {
    if (!drag) {
      if (S.tab === 'crop' && S.src) {
        const [px, py] = toImg(e), c = cropRect(), tol = 14 * (devicePixelRatio || 1) / S.view.scale;
        const l = Math.abs(px - c.x) < tol, r = Math.abs(px - c.x - c.w) < tol, t = Math.abs(py - c.y) < tol, b = Math.abs(py - c.y - c.h) < tol;
        o.style.cursor = (l && t) || (r && b) ? 'nwse-resize' : (r && t) || (l && b) ? 'nesw-resize' : l || r ? 'ew-resize' : t || b ? 'ns-resize'
          : px > c.x && px < c.x + c.w && py > c.y && py < c.y + c.h ? 'move' : 'default';
      }
      return;
    }
    const [px, py] = toImg(e), dx = px - drag.p0[0], dy = py - drag.p0[1], c0 = drag.c0;
    let c = {...c0};
    if (drag.move) { c.x += dx; c.y += dy; }
    else {
      if (drag.ex.l) { c.x = c0.x + dx; c.w = c0.w - dx; } if (drag.ex.r) c.w = c0.w + dx;
      if (drag.ex.t) { c.y = c0.y + dy; c.h = c0.h - dy; } if (drag.ex.b) c.h = c0.h + dy;
      const [W, H] = frameWH(), r = aspect === -1 ? W / H : aspect;
      if (r) {
        if (drag.ex.l || drag.ex.r) { const nh = c.w / r; if (drag.ex.t) c.y += c.h - nh; c.h = nh; }
        else { const nw = c.h * r; if (drag.ex.l) c.x += c.w - nw; c.w = nw; }
      }
    }
    if (c.w < 0 || c.h < 0) return;
    if (cropOk(c)) S.st.geo.crop = c;
    else if (drag.move) {                       // slide along an edge instead of stopping dead
      const cx = {...c, y: cropRect().y}, cy = {...c, x: cropRect().x};
      if (cropOk(cx)) S.st.geo.crop = cx; else if (cropOk(cy)) S.st.geo.crop = cy;
    }
    redraw();
  });
  window.addEventListener('mouseup', () => { if (drag) { drag = null; commit('Crop'); } });
  o.addEventListener('dblclick', () => { if (S.tab === 'crop') selectTab('adjust'); });
  // zoom + pan on the picture
  stage.addEventListener('wheel', e => {
    if (!S.src || S.tab === 'crop') return; e.preventDefault();
    const b = stage.getBoundingClientRect(); zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - b.left, e.clientY - b.top);
  }, {passive: false});
  let pan = null;
  g.addEventListener('mousedown', e => { if (S.src && S.tab !== 'crop' && !S.painting) pan = [e.clientX, e.clientY, ...S.view.off]; });
  window.addEventListener('mousemove', e => { if (!pan) return; const r = devicePixelRatio || 1;
    S.view.off = [pan[2] + (e.clientX - pan[0]) * r, pan[3] + (e.clientY - pan[1]) * r]; S.view.fit = false; redraw(); });
  window.addEventListener('mouseup', () => { pan = null; });
  g.addEventListener('dblclick', () => { if (!S.src) return; S.view.fit ? setZoom100() : (S.view.fit = true, redraw()); });
}

/* ---------------------------------------------------------------- tabs, history list */
function selectTab(t) {
  const was = S.tab; S.tab = t;
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('active', a.dataset.tab === t));
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x.id === 'tab-' + t));
  $('#stage').classList.toggle('cropping', t === 'crop');
  if (was === 'crop' || t === 'crop') S.view.fit = true;
  onTab?.(t, was);
  redraw();
}
let onTab = null;
function drawHistory() {
  const ol = $('#hist-list'); ol.innerHTML = '';
  S.hist.forEach((x, i) => ol.append(h('li', {class: i === S.hi ? 'cur' : i > S.hi ? 'future' : '', onclick: () => go(i)}, x.label)));
}

/* ---------------------------------------------------------------- export */
let xfmt = 'jpg', xsize = 0;
function exportDialog() {
  if (!S.src) return;
  const [ow, oh] = outSize(false);
  const note = () => {
    const k = xsize ? Math.min(1, xsize / Math.max(ow, oh)) : 1;
    $('#x-note').textContent = `${Math.round(ow * k)} × ${Math.round(oh * k)} px · saved as a new file next to the original (${S.doc.name} is never changed)` +
      (S.st.bg.mode === 'transparent' && xfmt === 'jpg' ? ' · JPEG has no transparency: choose PNG or WebP' : '');
    $('#x-qrow').style.display = xfmt === 'png' ? 'none' : '';
  };
  const seg = (id, set) => document.querySelectorAll(`#${id} a`).forEach(a => a.onclick = () => {
    document.querySelectorAll(`#${id} a`).forEach(b => b.classList.toggle('on', b === a)); set(a.dataset.v); note();
  });
  seg('x-fmt', v => xfmt = v); seg('x-size', v => xsize = +v);
  if (S.st.bg.mode === 'transparent' && xfmt === 'jpg') document.querySelector('#x-fmt a[data-v=png]').click();
  $('#x-q').oninput = () => $('#x-qv').textContent = $('#x-q').value;
  $('#x-cancel').onclick = () => $('#dialog').classList.add('hidden');
  $('#x-go').onclick = doExport;
  note();
  $('#dialog').classList.remove('hidden');
}
async function doExport() {
  $('#dialog').classList.add('hidden');
  busy(true, 'Rendering…');
  await new Promise(r => setTimeout(r, 30));
  try {
    const [ow, oh] = outSize(false), k = xsize ? Math.min(1, xsize / Math.max(ow, oh)) : 1;
    const w = Math.round(ow * k), hh = Math.round(oh * k);
    const px = S.R.pixels(S.st, S.src, S.masks, w, hh, {});
    redraw();
    const cv = document.createElement('canvas'); cv.width = w; cv.height = hh;
    cv.getContext('2d').putImageData(new ImageData(px, w, hh), 0, 0);
    busy(true, 'Saving…');
    const url = cv.toDataURL('image/png');
    const task = 'x' + Date.now(), CH = 4 << 20, n = Math.ceil(url.length / CH);
    for (let i = 0; i < n; i++) await call('studio.chunk', {task, i, n, data: url.slice(i * CH, (i + 1) * CH)});
    const r = await call('studio.export', {path: S.doc.path, task, fmt: xfmt, quality: +$('#x-q').value});
    toast(`Saved ${r.name} · ${r.w} × ${r.h} · ${(r.bytes / 1e6).toFixed(1)} MB`, {text: 'Show in Files', fn: () => call('studio.reveal', {path: r.path})});
    S.lastExport = r;
  } catch (e) { toast('Export failed: ' + e.message); } finally { busy(false); }
}

/* ---------------------------------------------------------------- build */
function buildAdjust() {
  const t = $('#tab-adjust');
  t.append(
    group('Looks', h('div', {class: 'chips'}, Object.keys(LOOKS).map(n => h('span', {class: 'chip', onclick: () => applyLook(n)}, n)))),
    group('Light', [slider('Exposure', ['p', 'exposure'], {fmt: v => (v > 0 ? '+' : '') + (v * 0.04).toFixed(2) + ' EV'}), slider('Contrast', ['p', 'contrast']),
      slider('Highlights', ['p', 'highlights']), slider('Shadows', ['p', 'shadows']), slider('Whites', ['p', 'whites']), slider('Blacks', ['p', 'blacks'])],
    {keys: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks']}),
    group('Colour', [slider('Temperature', ['p', 'temp'], {grad: ['#3e63dd', '#f5c04a']}), slider('Tint', ['p', 'tint'], {grad: ['#46a758', '#d6409f']}),
      slider('Vibrance', ['p', 'vibrance']), slider('Saturation', ['p', 'saturation'])], {keys: ['temp', 'tint', 'vibrance', 'saturation']}),
    group('Colour mixer', hslPanel(), {closed: true, keys: [() => Object.values(S.st.hsl).some(a => a.some(v => v))]}),
    group('Curve', [h('div', {class: 'seg', style: 'margin-bottom:10px'}, ['rgb', 'r', 'g', 'b'].map(ch => {
      const a = h('a', {class: ch === 'rgb' ? 'on' : '', onclick: () => { curve.ch = ch; a.parentNode.querySelectorAll('a').forEach(b => b.classList.toggle('on', b === a)); curve.draw(); }}, ch === 'rgb' ? 'RGB' : ch.toUpperCase()); return a; })),
    h('canvas', {id: 'curve'}), h('p', {class: 'tip'}, 'Click to add a point, drag to shape, double-click a point to remove it.')],
    {closed: true, keys: [() => ['rgb', 'r', 'g', 'b'].some(c => JSON.stringify(S.st.curves[c]) !== '[[0,0],[1,1]]')]}),
    group('Detail', [slider('Clarity', ['p', 'clarity']), slider('Dehaze', ['p', 'dehaze']), slider('Sharpen', ['p', 'sharpen'], {min: 0})],
      {keys: ['clarity', 'dehaze', 'sharpen']}),
    group('Effects', [slider('Vignette', ['p', 'vignette']), slider('Grain', ['p', 'grain'], {min: 0}), slider('Fade', ['p', 'fade'], {min: 0})],
      {closed: true, keys: ['vignette', 'grain', 'fade']}),
  );
  curve.init($('#curve'));
  $('#tab-crop').append(...cropPanel());
}

function keys(e) {
  if (e.target.tagName === 'INPUT' && e.target.type === 'text') return;
  const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
  if (c && k === 'z' && !e.shiftKey) { e.preventDefault(); go(S.hi - 1); }
  else if (c && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); go(S.hi + 1); }
  else if (c && k === 'o') { e.preventDefault(); open(); }
  else if (c && (k === 'e' || k === 's')) { e.preventDefault(); exportDialog(); }
  else if (!c && e.key === '\\') { S.before = true; redraw(); }
  else if (!c && k === '0') { S.view.fit = true; redraw(); }
  else if (!c && k === '1') setZoom100();
  else if (!c && k === 'c') selectTab(S.tab === 'crop' ? 'adjust' : 'crop');
  else if (k === 'escape') { if (!$('#dialog').classList.contains('hidden')) $('#dialog').classList.add('hidden'); else if (S.tab === 'crop') selectTab('adjust'); }
}

async function init() {
  try { S.R = new Renderer($('#gl')); }
  catch (e) { toast('This window cannot draw with the GPU: ' + e.message); return; }
  buildAdjust();
  document.querySelectorAll('#tabs a').forEach(a => a.onclick = () => selectTab(a.dataset.tab));
  $('#b-open').onclick = () => open(); $('#e-open').onclick = e => { e.preventDefault(); open(); };
  $('#b-undo').onclick = () => go(S.hi - 1); $('#b-redo').onclick = () => go(S.hi + 1);
  $('#b-fit').onclick = () => { S.view.fit = !S.view.fit; S.view.fit ? redraw() : setZoom100(); };
  const bb = $('#b-before');
  bb.onmousedown = () => { S.before = true; redraw(); }; bb.onmouseup = bb.onmouseleave = () => { if (S.before) { S.before = false; redraw(); } };
  $('#b-reset').onclick = () => { if (!S.doc) return; const base = S.st.base; S.st = FRESH(); S.st.base = base; aspect = 0; refreshPanels(); commit('Reset all'); };
  $('#b-export').onclick = exportDialog;
  window.addEventListener('keydown', keys);
  window.addEventListener('keyup', e => { if (e.key === '\\') { S.before = false; redraw(); } });
  window.addEventListener('resize', redraw);
  stageEvents();
  // drop a photo from Files
  const em = $('#empty');
  document.addEventListener('dragover', e => { e.preventDefault(); em.classList.add('over'); });
  document.addEventListener('dragleave', () => em.classList.remove('over'));
  document.addEventListener('drop', e => {
    e.preventDefault(); em.classList.remove('over');
    const u = (e.dataTransfer.getData('text/uri-list') || '').split('\n').find(x => x.startsWith('file://'));
    if (u) open(decodeURIComponent(u.trim().slice(7)));
  });
  afterChange(true);
  requestAnimationFrame(loop);
  window.dispatchEvent(new Event('studio-ready'));
  const q = new URLSearchParams(location.search).get('open');
  if (q) open(q);
  else call('studio.recent').then(list => {
    $('#recent-label').classList.toggle('hidden', !list.length);
    for (const it of list) $('#recent').append(h('img', {src: it.thumb, title: it.name, onclick: () => open(it.path)}));
  }).catch(() => {});
}
let aiSync = null;
window.addEventListener('DOMContentLoaded', init);

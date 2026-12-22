// dot-ui Studio — the AI tab (step 2: ML tools that run offline on this computer):
// auto enhance, select subject / sky / by clicking / by brush + local adjustments, smart eraser (LaMa),
// background remove + replace, upscale and restore detail (Real-ESRGAN).
'use strict';

window.__studioEvent = (name, d) => { if (name === 'progress' && d.task === AI.task) busy(true, `${d.text || 'Working…'} ${Math.round(d.p * 100)}%`); };
const AI = {task: null, mode: null, strokes: [], points: [], brush: 70, cursor: null, ui: {}};
window.AI = AI;

/* ---------------------------------------------------------------- helpers */
function baseUrl() { return S.st.base || S.doc.url; }
async function ml(op, args, text) {
  AI.task = 't' + Date.now();
  busy(true, text || 'Working…');
  try { return await call('studio.ml', {op, args, task: AI.task}); }
  finally { busy(false); AI.task = null; }
}
/** display position -> source uv (through the current crop / straighten / flips) */
function toSrc(clientX, clientY) {
  const b = $('#overlay').getBoundingClientRect(), r = devicePixelRatio || 1, v = S.view;
  const [ow, oh] = outSize(false);
  const u = ((clientX - b.left) * r - v.off[0]) / v.scale / ow, w = ((clientY - b.top) * r - v.off[1]) / v.scale / oh;
  const m = Renderer.matrix(S.st.geo, S.src.w, S.src.h).m;
  return [m[0] * u + m[3] * w + m[6], m[1] * u + m[4] * w + m[7]];
}
/** source uv -> display pixels (inverse of the above) */
function fromSrc(su, sv) {
  const m = Renderer.matrix(S.st.geo, S.src.w, S.src.h).m, [ow, oh] = outSize(false), v = S.view;
  const a = m[0], b = m[1], c = m[3], d = m[4], e = m[6], f = m[7], det = a * d - b * c;
  const x = su - e, y = sv - f, u = (d * x - c * y) / det, w = (-b * x + a * y) / det;
  return [v.off[0] + u * ow * v.scale, v.off[1] + w * oh * v.scale];
}
/** source pixels per display pixel (for the brush size) */
function srcPerPx() { return 1 / S.view.scale; }

/* ---------------------------------------------------------------- auto enhance */
function autoEnhance() {
  const neutral = {...FRESH(), geo: S.st.geo, base: S.st.base};
  const [ow, oh] = outSize(false), k = 256 / Math.max(ow, oh);
  const w = Math.max(8, Math.round(ow * k)), hh = Math.max(8, Math.round(oh * k));
  const saved = S.st; S.st = neutral; curve.upload();
  const px = S.R.pixels(neutral, S.src, {}, w, hh, {});
  S.st = saved; curve.upload();
  const L = [], n = px.length / 4; let r = 0, g = 0, b = 0, mid = 0, clip = 0;
  for (let i = 0; i < px.length; i += 4) {
    const l = (px[i] * 0.2126 + px[i + 1] * 0.7152 + px[i + 2] * 0.0722) / 255; L.push(l);
    if (l > 0.2 && l < 0.85) { r += px[i]; g += px[i + 1]; b += px[i + 2]; mid++; }
    if (l > 0.985) clip++;
  }
  L.sort((x, y) => x - y);
  const q = p => L[Math.min(n - 1, Math.floor(p * n))];
  const lin = x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  const p1 = q(0.01), p50 = q(0.5), p99 = q(0.99);
  // a gentle push toward a mid-grey middle: dark, moody photos get lighter, not flat
  const ev = Math.max(-1.0, Math.min(1.0, Math.log2(lin(0.38) / Math.max(lin(p50), 1e-4)) * 0.45));
  const mean = L.reduce((s, x) => s + x, 0) / n, sd = Math.sqrt(L.reduce((s, x) => s + (x - mean) ** 2, 0) / n);
  const dark = L.filter(x => x < 0.15).length / n;
  const p = {
    exposure: Math.round(ev / 0.04),
    whites: p99 < 0.92 ? Math.round(Math.min(40, (0.96 - p99) * 160)) : 0,
    blacks: p1 > 0.05 ? -Math.round(Math.min(40, (p1 - 0.015) * 220)) : 0,
    highlights: clip / n > 0.01 ? -35 : p99 > 0.95 ? -18 : 0,
    shadows: dark > 0.22 ? Math.round(Math.min(30, dark * 45)) : 6,
    contrast: sd < 0.17 ? 16 : sd > 0.3 ? -8 : 6,
    vibrance: 14, clarity: 8,
  };
  if (mid > 20) {
    r /= mid; g /= mid; b /= mid;
    // a colour cast is only corrected when the photo is mostly neutral (a red leaf is meant to be red)
    const cast = Math.max(r, g, b) - Math.min(r, g, b), k = cast < 40 ? 1 : cast < 80 ? 0.4 : 0;
    p.temp = Math.round(Math.max(-15, Math.min(15, (b - r) / 255 * 90 * k)));
    p.tint = Math.round(Math.max(-10, Math.min(10, ((r + b) / 2 - g) / 255 * 70 * k)));
  }
  S.st.p = {...S.st.p, ...p};
  refreshPanels(); commit('Auto enhance');
  toast('Auto enhance set the sliders · every one can still be moved');
}

/* ---------------------------------------------------------------- selection (local adjustment) */
async function setLocal(d, label, how) {
  S.st.local.mask = d.mask; S.st.local.label = label;
  await syncTextures(); S.showMask = true; aiSync(); commit(`Select ${label.toLowerCase()}`);
  toast(`${label}: ${Math.round(d.cover * 100)}% of the photo · ${how}`);
}
async function selSubject() { try { await setLocal(await ml('subject', {path: baseUrl()}, 'Finding the subject…'), 'Subject', 'now move the sliders below'); } catch (e) { toast(e.message); } }
async function selSky() { try { await setLocal(await ml('sky', {path: baseUrl()}, 'Finding the sky…'), 'Sky', 'now move the sliders below'); } catch (e) { toast(e.message); } }
async function selInvert() {
  if (!S.st.local.mask) return toast('Select something first');
  try { await setLocal(await ml('invert', {mask: S.st.local.mask}, 'Inverting…'), S.st.local.label.startsWith('Not ') ? S.st.local.label.slice(4) : 'Not ' + S.st.local.label.toLowerCase(), 'inverted'); } catch (e) { toast(e.message); }
}
function selClear() { S.st.local = {mask: null, label: '', p: {}}; AI.points = []; syncTextures(); refreshPanels(); commit('Selection cleared'); }
async function clickSelect(su, sv, keep) {
  AI.points.push([su, sv, keep ? 1 : 0]);
  try { await setLocal(await ml('select', {path: baseUrl(), points: AI.points}, 'Selecting…'), 'Object', 'click more to add · Shift+click to leave out'); }
  catch (e) { toast(e.message); AI.points.pop(); }
}
async function brushSelect() {
  if (!AI.strokes.length) return;
  try { await setLocal(await ml('combine', {path: baseUrl(), mask: S.st.local.mask, strokes: AI.strokes}, 'Painting…'), S.st.local.label || 'Painted area', 'brush again to add, hold Shift to take away'); }
  catch (e) { toast(e.message); }
  AI.strokes = []; redraw();
}

/* ---------------------------------------------------------------- eraser, background, upscale */
async function newBase(d, label, scale = 1) {
  S.st.base = d.image;
  if (scale !== 1 && S.st.geo.crop) { const c = S.st.geo.crop; S.st.geo.crop = {x: c.x * scale, y: c.y * scale, w: c.w * scale, h: c.h * scale}; }
  await syncTextures(); refreshPanels(); commit(label);
}
async function doErase() {
  if (!AI.strokes.length) return toast('Paint over what should go first');
  try { await newBase(await ml('erase', {path: baseUrl(), strokes: AI.strokes}, 'Erasing…'), 'Erase'); toast('Gone · Ctrl+Z brings it back'); }
  catch (e) { toast(e.message); }
  AI.strokes = []; redraw();
}
async function bgRemove() {
  try {
    const d = await ml('subject', {path: baseUrl()}, 'Cutting out the subject…');
    S.st.bg = {...S.st.bg, mask: d.mask, mode: S.st.bg.mode === 'none' ? 'blur' : S.st.bg.mode};
    await syncTextures(); aiSync(); commit('Background: ' + S.st.bg.mode);
  } catch (e) { toast(e.message); }
}
async function bgMode(mode, extra = {}) {
  if (!S.st.bg.mask) await bgRemove();
  if (!S.st.bg.mask) return;
  if (mode === 'image' && !extra.img) {
    const d = await call('studio.open', {path: '', peek: true}).catch(() => null);
    if (!d) return; extra.img = d.url;
  }
  Object.assign(S.st.bg, {mode}, extra);
  await syncTextures(); aiSync(); commit('Background: ' + mode);
}
async function doUpscale(scale, restore) {
  try {
    const d = await ml('upscale', {path: baseUrl(), scale, restore: !!restore}, restore ? 'Restoring detail…' : `Upscaling ${scale}×…`);
    await newBase(d, restore ? 'Restore detail' : `Upscale ${scale}×`, restore ? 1 : scale);
    $('#fileinfo').textContent = `${S.doc.name} · ${d.w} × ${d.h}`;
    toast(restore ? 'Sharper, same size' : `Now ${d.w} × ${d.h}`);
  } catch (e) { toast(e.message); }
}

/* ---------------------------------------------------------------- painting on the photo */
function setMode(m) {
  AI.mode = AI.mode === m ? null : m;
  AI.strokes = [];
  $('#stage').classList.toggle('painting', !!AI.mode);
  S.painting = !!AI.mode;
  aiSync(); redraw();
}
overlayExtra = (x, v) => {
  if (S.tab !== 'ai' || !S.src) return;
  const r = devicePixelRatio || 1;
  // strokes
  x.save(); x.lineCap = 'round'; x.lineJoin = 'round';
  for (const s of AI.strokes) {
    x.strokeStyle = s.erase ? 'rgba(80,140,255,.55)' : 'rgba(215,25,33,.55)'; x.fillStyle = x.strokeStyle;
    x.lineWidth = 2 * s.r * S.view.scale;
    const pts = s.pts.map(p => fromSrc(p[0], p[1]));
    x.beginPath(); pts.forEach((p, i) => i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]));
    if (pts.length === 1) { x.arc(pts[0][0], pts[0][1], s.r * S.view.scale, 0, 7); x.fill(); } else x.stroke();
  }
  x.restore();
  for (const [u, w, keep] of AI.points) { const [px, py] = fromSrc(u, w); x.fillStyle = keep ? '#fff' : '#D71921'; x.strokeStyle = '#000'; x.lineWidth = 2 * r; x.beginPath(); x.arc(px, py, 6 * r, 0, 7); x.fill(); x.stroke(); }
  if (AI.cursor && (AI.mode === 'erase' || AI.mode === 'brush')) {
    const [cx, cy] = AI.cursor; x.strokeStyle = '#fff'; x.lineWidth = 1.5 * r; x.beginPath(); x.arc(cx, cy, AI.brush * r, 0, 7); x.stroke();
    x.strokeStyle = 'rgba(0,0,0,.6)'; x.beginPath(); x.arc(cx, cy, AI.brush * r + 1.5 * r, 0, 7); x.stroke();
  }
};
function paintEvents() {
  const o = $('#overlay');
  let cur = null;
  const add = e => { const [u, w] = toSrc(e.clientX, e.clientY); cur.pts.push([u, w]); };
  o.addEventListener('mousedown', e => {
    if (S.tab !== 'ai' || !AI.mode) return;
    if (AI.mode === 'click') { const [u, w] = toSrc(e.clientX, e.clientY); clickSelect(u, w, !e.shiftKey); return; }
    const W = Math.max(S.src.w, S.src.h);
    cur = {r: AI.brush * (devicePixelRatio || 1) * srcPerPx() / W * W, pts: [], erase: AI.mode === 'brush' && e.shiftKey};
    AI.strokes.push(cur); add(e); redraw();
  });
  o.addEventListener('mousemove', e => {
    if (S.tab !== 'ai' || !AI.mode) return;
    const b = o.getBoundingClientRect(), r = devicePixelRatio || 1;
    AI.cursor = [(e.clientX - b.left) * r, (e.clientY - b.top) * r];
    if (cur) add(e);
    redraw();
  });
  o.addEventListener('mouseleave', () => { AI.cursor = null; redraw(); });
  window.addEventListener('mouseup', () => {
    if (!cur) return; cur = null;
    if (AI.mode === 'brush') brushSelect();
  });
}

/* ---------------------------------------------------------------- the panel */
function card(title, desc, ...body) { return h('div', {class: 'ai-card'}, h('div', {class: 't'}, title), h('div', {class: 'd'}, desc), ...body); }
const SWATCH = ['#ffffff', '#000000', '#f2efe9', '#d71921', '#1f3a5f', '#2f4f3a', '#e8c39e', '#8aa7c4'];
function buildAI() {
  const t = $('#tab-ai'), U = AI.ui;
  U.sel = h('span', {class: 'dim'}, 'Nothing selected');
  U.modeBtns = {};
  const modeBtn = (m, label) => (U.modeBtns[m] = h('span', {class: 'chip', onclick: () => setMode(m)}, label));
  U.local = h('div', {}, [slider('Exposure', ['local', 'p', 'exposure'], {fmt: v => (v > 0 ? '+' : '') + (v * 0.04).toFixed(2) + ' EV', label: 'Selection exposure'}),
    slider('Contrast', ['local', 'p', 'contrast'], {label: 'Selection contrast'}), slider('Highlights', ['local', 'p', 'highlights'], {label: 'Selection highlights'}),
    slider('Shadows', ['local', 'p', 'shadows'], {label: 'Selection shadows'}), slider('Temperature', ['local', 'p', 'temp'], {grad: ['#3e63dd', '#f5c04a'], label: 'Selection temperature'}),
    slider('Tint', ['local', 'p', 'tint'], {grad: ['#46a758', '#d6409f'], label: 'Selection tint'}), slider('Saturation', ['local', 'p', 'saturation'], {label: 'Selection saturation'}),
    slider('Clarity', ['local', 'p', 'clarity'], {label: 'Selection clarity'})]);
  U.show = h('span', {class: 'chip', onclick: () => { S.showMask = !S.showMask; aiSync(); redraw(); }}, 'Show mask');
  U.brush = h('input', {type: 'range', min: 6, max: 220, value: AI.brush});
  U.brush.oninput = () => { AI.brush = +U.brush.value; U.brushV.textContent = AI.brush + ' px'; redraw(); };
  U.brushV = h('span', {class: 'val num'}, AI.brush + ' px');
  U.bgChips = {};
  const bgChip = (m, label) => (U.bgChips[m] = h('span', {class: 'chip', onclick: () => bgMode(m)}, label));
  U.sw = h('div', {class: 'swatches'}, SWATCH.map(c => { const i = h('i', {style: `background:${c}`, onclick: () => bgMode('color', {color: c})}); i.dataset.c = c; return i; }));
  t.append(
    h('div', {style: 'padding: 8px 14px 0'},
      h('p', {class: 'tip', style: 'margin:6px 4px 4px'}, 'All of this runs on this computer. Nothing is uploaded; every step can be undone.'),
      card('Auto enhance', 'Light and colour set for this photo. It only moves the sliders, so you can change anything after.',
        h('button', {class: 'small primary', onclick: autoEnhance}, 'Auto enhance')),
      card('Select & adjust', 'Pick a part of the photo, then change only that part.',
        h('div', {class: 'chips'}, h('span', {class: 'chip', onclick: selSubject}, 'Subject'), h('span', {class: 'chip', onclick: selSky}, 'Sky'),
          modeBtn('click', 'Click object'), modeBtn('brush', 'Brush'), h('span', {class: 'chip', onclick: selInvert}, 'Invert'),
          h('span', {class: 'chip', onclick: selClear}, 'Clear')),
        h('div', {class: 'row', style: 'justify-content:space-between;margin-bottom:4px'}, U.sel, U.show), U.local),
      card('Smart eraser', 'Paint over a person, a sign, a wire… then Erase. The gap is filled from what is around it.',
        h('div', {class: 'row', style: 'margin-bottom:6px'}, modeBtn('erase', 'Paint'), h('button', {class: 'small', onclick: doErase}, 'Erase'),
          h('button', {class: 'small ghost', onclick: () => { AI.strokes = []; redraw(); }}, 'Clear')),
        h('div', {class: 'sl'}, h('span', {class: 'name'}, 'Brush size'), U.brushV, U.brush)),
      card('Background', 'Cut out the subject, then blur, recolour or replace what is behind it.',
        h('div', {class: 'chips'}, bgChip('blur', 'Blur'), bgChip('color', 'Colour'), bgChip('transparent', 'Transparent'), bgChip('image', 'Photo…'),
          h('span', {class: 'chip', onclick: () => { S.st.bg = {mask: null, mode: 'none', color: '#ffffff', img: null}; syncTextures(); aiSync(); commit('Background back'); }}, 'Original')),
        U.sw),
      card('Upscale & restore', 'Real-ESRGAN: a bigger photo with real detail, or the same size made sharper and cleaner.',
        h('div', {class: 'row'}, h('button', {class: 'small', onclick: () => doUpscale(2)}, '2×'), h('button', {class: 'small', onclick: () => doUpscale(4)}, '4×'),
          h('button', {class: 'small', onclick: () => doUpscale(1, true)}, 'Restore detail'))),
    ));
  paintEvents();
}
aiSync = () => {
  const U = AI.ui; if (!U.sel) return;
  const lo = S.st.local;
  U.sel.textContent = lo.mask ? `Selected: ${lo.label}` : 'Nothing selected';
  U.local.style.opacity = lo.mask ? 1 : 0.35; U.local.style.pointerEvents = lo.mask ? '' : 'none';
  U.show.classList.toggle('on', S.showMask && !!lo.mask);
  for (const [m, b] of Object.entries(U.modeBtns)) b.classList.toggle('on', AI.mode === m);
  for (const [m, b] of Object.entries(U.bgChips)) b.classList.toggle('on', !!S.st.bg.mask && S.st.bg.mode === m);
  U.sw.querySelectorAll('i').forEach(i => i.classList.toggle('on', S.st.bg.mode === 'color' && S.st.bg.color === i.dataset.c));
};
onTab = (t, was) => {
  if (t !== 'ai') { if (AI.mode) setMode(AI.mode); S.showMask = false; }
};
window.addEventListener('DOMContentLoaded', () => setTimeout(buildAI, 0));

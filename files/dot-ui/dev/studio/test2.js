// Studio test 2 (step 2, ML tools): runs inside the page.
(async () => {
  const sig = (event, data) => window.webkit.messageHandlers.studio.postMessage(JSON.stringify({id: -1, method: 'studio.test', params: {event, data}}));
  const res = (ok, what) => sig('result', {ok: !!ok, what});
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const shot = async n => { sig('shot', n); await sleep(1200); };
  const until = async (f, ms = 20000) => { for (let i = 0; i < ms / 100; i++) { if (f()) return true; await sleep(100); } return !!f(); };
  window.onerror = (m, s, l) => sig('log', `JS error: ${m} @${l}`);
  const mean = (st = Studio.st) => { const px = Studio.R.pixels(st, Studio.src, Studio.masks, 96, 54, {}); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return s / (px.length / 4 * 3); };
  try {
    await until(() => window.Studio && Studio.R && window.AI);
    const base = (await call('studio.test', {event: 'env'})).photos;
    await open(base + '/leaf.jpg'); await until(() => Studio.src);
    selectTab('ai'); await sleep(800); await shot('ai-tab');
    const m0 = mean(); autoEnhance(); await sleep(500);
    res(Studio.st.p.exposure !== undefined && Math.abs(mean() - m0) > 1, `auto enhance: exposure ${Studio.st.p.exposure}, shadows ${Studio.st.p.shadows}, temp ${Studio.st.p.temp} (mean ${m0.toFixed(0)} -> ${mean().toFixed(0)})`);
    let t = Date.now(); await selSubject(); 
    res(!!Studio.st.local.mask, `subject selected in ${((Date.now() - t) / 1000).toFixed(1)} s`);
    const c = ctrls.find(c => c.path.join() === 'local,p,exposure'); c.input.value = 30; c.input.dispatchEvent(new Event('input')); c.input.dispatchEvent(new Event('change'));
    const c2 = ctrls.find(c => c.path.join() === 'local,p,saturation'); c2.input.value = 35; c2.input.dispatchEvent(new Event('input')); c2.input.dispatchEvent(new Event('change'));
    await sleep(600); await shot('subject-brighter');
    Studio.showMask = false; redraw(); await sleep(300);
    await selInvert(); res(/Not subject/i.test(Studio.st.local.label), `invert: ${Studio.st.local.label}`);
    const ce = ctrls.find(c => c.path.join() === 'local,p,exposure'); ce.input.value = -40; ce.input.dispatchEvent(new Event('input')); ce.input.dispatchEvent(new Event('change'));
    Studio.showMask = false; aiSync(); redraw(); await sleep(600); await shot('background-darker');
    // click to select (MobileSAM) at the leaf
    selClear(); setMode('click'); t = Date.now(); await clickSelect(0.53, 0.42, true);
    res(!!Studio.st.local.mask, `click select in ${((Date.now() - t) / 1000).toFixed(1)} s`); await sleep(500); await shot('click-select');
    setMode('click'); selClear();
    // background: blur, colour, transparent
    t = Date.now(); await bgMode('blur'); res(Studio.st.bg.mask && Studio.st.bg.mode === 'blur', `background blur in ${((Date.now() - t) / 1000).toFixed(1)} s`);
    await sleep(500); await shot('bg-blur');
    await bgMode('color', {color: '#f2efe9'}); await sleep(500); await shot('bg-colour');
    await bgMode('transparent'); xfmt = 'png'; xsize = 1080; Studio.lastExport = null; await doExport(); await until(() => Studio.lastExport, 60000);
    res(/leaf-edit\.png$/.test(Studio.lastExport?.path || ''), `transparent PNG export ${Studio.lastExport?.name} ${Studio.lastExport?.w}×${Studio.lastExport?.h}`);
    sig('check-alpha', Studio.lastExport?.path);
    // eraser on the forest: paint the thin tree on the right
    await open(base + '/forest.jpg'); await until(() => Studio.src && Studio.doc.name === 'forest.jpg'); selectTab('ai'); await sleep(600);
    setMode('erase'); AI.strokes = [{r: 70, pts: [[0.785, 0.0], [0.785, 0.3], [0.79, 0.6], [0.795, 0.8]]}]; redraw(); await sleep(400); await shot('erase-painted');
    const before = Studio.st.base; t = Date.now(); await doErase(); setMode('erase');
    res(Studio.st.base && Studio.st.base !== before, `erased in ${((Date.now() - t) / 1000).toFixed(1)} s`); await sleep(700); await shot('erased');
    go(Studio.hi - 1); await sleep(800); res(!Studio.st.base, 'undo brings the tree back'); go(Studio.hi + 1); await sleep(600);
    // sky on the aurora
    await open(base + '/aurora.jpg'); await until(() => Studio.src && Studio.doc.name === 'aurora.jpg'); selectTab('ai'); await sleep(600);
    t = Date.now(); await selSky(); res(!!Studio.st.local.mask, `sky in ${((Date.now() - t) / 1000).toFixed(1)} s`);
    const cs = ctrls.find(c => c.path.join() === 'local,p,saturation'); cs.input.value = 40; cs.input.dispatchEvent(new Event('input')); cs.input.dispatchEvent(new Event('change'));
    await sleep(500); await shot('sky-mask'); Studio.showMask = false; aiSync(); redraw(); await sleep(400); await shot('sky-saturated');
    // upscale 2x
    t = Date.now(); await doUpscale(2);
    res(Studio.src.w === 7680, `upscale 2×: ${Studio.src.w}×${Studio.src.h} in ${((Date.now() - t) / 1000).toFixed(0)} s`);
    setZoom100(); await sleep(800); await shot('upscaled-100');
  } catch (e) { res(false, 'exception ' + e.message + ' ' + e.stack); }
  sig('done');
})();

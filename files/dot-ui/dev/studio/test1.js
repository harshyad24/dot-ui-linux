// Studio test 1 (step 1, manual editing): runs inside the page.
(async () => {
  const sig = (event, data) => window.webkit.messageHandlers.studio.postMessage(JSON.stringify({id: -1, method: 'studio.test', params: {event, data}}));
  const res = (ok, what) => sig('result', {ok: !!ok, what});
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (f, ms = 20000) => { for (let i = 0; i < ms / 100; i++) { if (f()) return true; await sleep(100); } return !!f(); };
  window.onerror = (m, s, l) => sig('log', `JS error: ${m} @${l}`);
  try {
    await until(() => window.Studio && Studio.R);
    res(!!Studio.R, 'WebGL2 renderer');
    await sleep(1500);
    sig('shot', 'empty');
    const base = (await call('studio.test', {event: 'env'})).photos;
    res(!!base, `photos folder ${base}`);
    await open(base + '/forest.jpg');
    await until(() => Studio.src);
    res(Studio.src && Studio.src.w === 3840, `opened forest.jpg ${Studio.src?.w}×${Studio.src?.h}`);
    await sleep(1500); sig('shot', 'opened');
    const mean = () => { const px = Studio.R.pixels(Studio.st, Studio.src, Studio.masks, 96, 54, {}); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return s / (px.length / 4 * 3); };
    const m0 = mean();
    const setSlider = async (name, v) => {
      const c = ctrls.find(c => c.row.querySelector('.name').textContent === name);
      const from = +c.input.value;
      for (let k = 1; k <= 12; k++) { c.input.value = Math.round(from + (v - from) * k / 12); c.input.dispatchEvent(new Event('input')); await sleep(30); }
      c.input.dispatchEvent(new Event('change'));
    };
    await setSlider('Exposure', 25);
    const m1 = mean();
    res(m1 > m0 + 8, `exposure brightens (${m0.toFixed(1)} -> ${m1.toFixed(1)})`);
    await setSlider('Shadows', 40); await setSlider('Highlights', -40); await setSlider('Vibrance', 30); await setSlider('Clarity', 30);
    await sleep(800); sig('shot', 'sliders');
    res(Studio.hist.length >= 6, `history has ${Studio.hist.length} steps`);
    // undo / redo
    const before = JSON.stringify(Studio.st.p);
    go(Studio.hi - 1); await sleep(300);
    res(Studio.st.p.clarity === undefined || Studio.st.p.clarity === 0, 'undo removes the last step');
    go(Studio.hi + 1); await sleep(300);
    res(JSON.stringify(Studio.st.p) === before, 'redo brings it back');
    // looks + B&W check
    applyLook('B & W'); await sleep(600);
    const px = Studio.R.pixels(Studio.st, Studio.src, Studio.masks, 64, 36, {}); let gray = true;
    for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - px[i + 1]) > 3 || Math.abs(px[i + 1] - px[i + 2]) > 3) { gray = false; break; }
    res(gray, 'B & W look is grey');
    sig('shot', 'look-bw');
    applyLook('Film'); await sleep(500);
    // colour mixer
    band = 'green'; hslPaint();
    (Studio.st.hsl.green = [-40, 30, 0]); refreshPanels(); commit('Green hue'); await sleep(400);
    // curve
    Studio.st.curves.rgb = [[0, 0], [0.25, 0.18], [0.75, 0.85], [1, 1]]; curve.draw(); commit('Curve'); await sleep(400);
    document.querySelectorAll('.group.closed').forEach(g => g.classList.remove('closed'));
    await sleep(600); sig('shot', 'panels-open');
    // crop: 1:1, straighten
    selectTab('crop'); await sleep(600);
    setAspect(1); await sleep(400);
    const st = ctrls.find(c => c.path.join() === 'geo,angle');
    st.input.value = 6; st.input.dispatchEvent(new Event('input')); st.input.dispatchEvent(new Event('change'));
    await sleep(700); sig('shot', 'crop');
    res(cropOk(cropRect()), 'crop stays inside the straightened photo');
    const c = cropRect(); res(Math.abs(c.w - c.h) < 2, `square crop ${Math.round(c.w)}×${Math.round(c.h)}`);
    selectTab('adjust'); await sleep(900); sig('shot', 'cropped');
    // export (full size jpg)
    xfmt = 'jpg'; xsize = 0;
    await doExport();
    await until(() => Studio.lastExport, 60000);
    const r = Studio.lastExport;
    res(r && /forest-edit\.jpg$/.test(r.path) && Math.abs(r.w - r.h) < 2, `exported ${r?.name} ${r?.w}×${r?.h} ${(r?.bytes / 1e6).toFixed(1)} MB`);
    Studio.lastExport = null; await doExport(); await until(() => Studio.lastExport, 60000);
    res(/forest-edit-2\.jpg$/.test(Studio.lastExport?.path || ''), `second export does not overwrite: ${Studio.lastExport?.name}`);
    await sleep(500); sig('shot', 'exported');
    // reopen: recipe offered
    await open(base + '/forest.jpg'); await sleep(800);
    res(document.querySelector('#toast').classList.contains('show') && /edited this photo/.test(document.querySelector('#toast').textContent), 'reopen offers the earlier edits');
    sig('shot', 'restore-offer');
  } catch (e) { res(false, 'exception ' + e.message + ' ' + e.stack); }
  sig('done');
})();

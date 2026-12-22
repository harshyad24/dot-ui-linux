// Studio demo film: runs inside the page; the real (virtual) pointer does the clicking and dragging through the
// film side (e-studio.js), which also records and shows the captions. Photos: Ubuntu's public wallpapers.
(async () => {
  let n = 0;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (f, ms = 30000) => { for (let i = 0; i < ms / 100; i++) { if (await f()) return true; await sleep(100); } return false; };
  const act = async (event, data) => {
    await call('studio.test', {event, data}); n++;
    await until(async () => (await call('studio.test', {event: 'ack'})) >= n, 300000);
  };
  const res = (ok, what) => act('result', {ok: !!ok, what});
  const cap = t => act('caption', t);
  const at = (el, dx = 0, dy = 0) => { const r = el.getBoundingClientRect(); return {x: r.left + r.width / 2 + dx, y: r.top + r.height / 2 + dy, iw: innerWidth, ih: innerHeight}; };
  const show = async el => { el.scrollIntoView({block: 'center', behavior: 'smooth'}); await sleep(500); };
  const press = async (el, ms = 550) => { await show(el); await act('pointer', {...at(el), ms}); await sleep(120); await act('click'); await sleep(350); };
  const chip = (root, text) => [...document.querySelectorAll(`${root} .chip, ${root} button, ${root} a`)].find(e => e.textContent.trim().toLowerCase() === text.toLowerCase());
  const thumbX = (inp, v) => { const r = inp.getBoundingClientRect(); return r.left + 6 + (v - +inp.min) / (+inp.max - +inp.min) * (r.width - 12); };
  const slide = async (path, v, step = 500) => {
    const c = ctrls.find(c => c.path.join() === path); await show(c.input);
    const r = c.input.getBoundingClientRect(), y = r.top + r.height / 2;
    const pts = [[thumbX(c.input, +c.input.value), y], [thumbX(c.input, v), y]];
    await act('drag', {pts, iw: innerWidth, ih: innerHeight, step});
    await sleep(250);
  };
  const tab = async t => press(document.querySelector(`#tabs a[data-tab=${t}]`));
  window.onerror = (m, s, l) => call('studio.test', {event: 'log', data: `JS error: ${m} @${l}`});
  try {
    await until(() => window.Studio && Studio.R && window.AI);
    const base = (await call('studio.test', {event: 'env'})).photos;
    await act('log', 'film start');
    await until(() => document.querySelectorAll('#recent img').length >= 3, 15000);
    await sleep(1500);
    await act('rec', '01-open');
    await cap('Studio · a photo editor in dot-ui · everything runs on this computer');
    await sleep(2500);
    const forest = [...document.querySelectorAll('#recent img')].find(i => /forest/.test(i.title));
    await press(forest, 800);
    await until(() => Studio.src && Studio.doc.name === 'forest.jpg'); await sleep(1500);

    // ---- manual: light + colour
    await cap('Full manual control · light, colour, detail · live on the GPU');
    await slide('p,shadows', 45); await slide('p,highlights', -35); await slide('p,exposure', 8);
    await slide('p,vibrance', 30); await slide('p,temp', 12);
    await sleep(800);
    await cap('Hold Before to compare with the original');
    const bb = $('#b-before'); await act('pointer', {...at(bb), ms: 600}); await act('press'); await sleep(1800); await act('release'); await sleep(900);
    await cap('Looks · one click starting points you can keep tuning');
    await press(chip('#tab-adjust', 'Film')); await sleep(1600); await press(chip('#tab-adjust', 'Vivid')); await sleep(1600);
    await press(chip('#tab-adjust', 'Natural')); await sleep(1200);
    // curve
    const cg = [...document.querySelectorAll('.group')].find(g => /Curve/.test(g.textContent)); cg.classList.remove('closed');
    const cv = $('#curve'); await show(cv); await cap('A tone curve · click to add points, drag to shape');
    const r = cv.getBoundingClientRect();
    await act('drag', {pts: [[r.left + r.width * 0.25, r.top + r.height * 0.75], [r.left + r.width * 0.25, r.top + r.height * 0.82]], iw: innerWidth, ih: innerHeight, step: 500});
    await act('drag', {pts: [[r.left + r.width * 0.75, r.top + r.height * 0.25], [r.left + r.width * 0.75, r.top + r.height * 0.17]], iw: innerWidth, ih: innerHeight, step: 500});
    await sleep(900);
    const mg = [...document.querySelectorAll('.group')].find(g => /Colour mixer/.test(g.textContent)); mg.classList.remove('closed');
    await cap('Colour mixer · change one colour only: the greens turn golden');
    const green = document.querySelector('.hsl-dots i[data-b=green]'); await press(green, 500);
    const hue = hslRows[0].input, sat = hslRows[1].input;
    for (const [inp, v] of [[hue, -45], [sat, 20]]) {
      await show(inp); const ir = inp.getBoundingClientRect(), y = ir.top + ir.height / 2;
      await act('drag', {pts: [[thumbX(inp, +inp.value), y], [thumbX(inp, v), y]], iw: innerWidth, ih: innerHeight, step: 600}); await sleep(300);
    }
    await sleep(1200);

    // ---- crop
    await cap('Crop and straighten · the crop always stays inside the photo');
    await tab('crop'); await sleep(900);
    await press(chip('#tab-crop', '4:5')); await sleep(900);
    await slide('geo,angle', 5, 700); await sleep(900);
    await press(chip('#tab-crop', 'Done')); await sleep(1600);
    res(Math.abs(cropRect().w / cropRect().h - 0.8) < 0.01, `crop 4:5 ${Math.round(cropRect().w)}×${Math.round(cropRect().h)}`);
    await cap('History · every step, click any to go back');
    await tab('history'); await sleep(2200);
    await tab('adjust'); await sleep(500);
    // undo the crop so the eraser works on the full frame
    Object.assign(Studio.st.geo, {crop: null, angle: 0}); refreshPanels(); commit('Crop removed'); await sleep(900);

    // ---- AI: smart eraser
    await cap('AI tab · machine learning that runs offline on this laptop');
    await tab('ai'); await sleep(1200);
    await cap('Smart eraser · paint over a tree, press Erase');
    await press(chip('#tab-ai', 'Paint'));
    const sz = AI.ui.brush; await show(sz);
    { const ir = sz.getBoundingClientRect(), y = ir.top + ir.height / 2;
      await act('drag', {pts: [[thumbX(sz, +sz.value), y], [thumbX(sz, 34), y]], iw: innerWidth, ih: innerHeight, step: 400}); }
    // the thin tree on the right: source u = 0.785 → screen
    const p1 = fromSrc(0.786, 0.0), p2 = fromSrc(0.79, 0.45), p3 = fromSrc(0.797, 0.83), dpr = devicePixelRatio || 1, gb = $('#gl').getBoundingClientRect();
    const scr = p => [gb.left + p[0] / dpr, gb.top + p[1] / dpr];
    await act('drag', {pts: [scr(p1), scr(p2), scr(p3)], iw: innerWidth, ih: innerHeight, step: 900, ms0: 700});
    await sleep(700);
    const er = [...document.querySelectorAll('#tab-ai button')].find(b => b.textContent === 'Erase');
    await show(er); await act('pointer', {...at(er), ms: 600}); await act('click');
    await until(() => Studio.st.base, 60000); await sleep(1800);
    res(!!Studio.st.base, 'erased the tree');
    await cap('Gone · the gap is filled from what is around it (LaMa)');
    const ub = $('#b-undo'); await press(ub, 600); await sleep(1500); await press($('#b-redo'), 400); await sleep(1500);
    await press(chip('#tab-ai', 'Paint')); await sleep(300);

    // ---- leaf: subject + background
    await cap('Select the subject · then edit only that part');
    await open(base + '/leaf.jpg'); await until(() => Studio.src && Studio.doc.name === 'leaf.jpg'); await sleep(1500);
    await press(chip('#tab-ai', 'Subject')); await until(() => Studio.st.local.mask, 20000); await sleep(1500);
    await slide('local,p,exposure', 22); await slide('local,p,saturation', 30);
    await press(AI.ui.show); await sleep(1500);
    await cap('Invert · now the background: darker and cooler');
    await press(chip('#tab-ai', 'Invert')); await until(() => /Not/.test(Studio.st.local.label), 20000); await sleep(800);
    if (S.showMask) await press(AI.ui.show);
    await slide('local,p,exposure', -30); await slide('local,p,temp', -25); await sleep(1500);
    await cap('Background · blur it, recolour it or replace it');
    await press(chip('#tab-ai', 'Clear')); await sleep(400);
    await show(AI.ui.bgChips.blur); await press(AI.ui.bgChips.blur); await until(() => Studio.st.bg.mask, 20000); await sleep(2000);
    await press(AI.ui.sw.querySelector('i[data-c="#f2efe9"]')); await sleep(1800);
    await press(AI.ui.sw.querySelector('i[data-c="#1f3a5f"]')); await sleep(1800);
    await press(chip('#tab-ai', 'Original')); await sleep(1000);

    // ---- aurora: auto + sky + upscale
    await cap('Auto enhance · it only sets the sliders, so you can change anything');
    await open(base + '/aurora.jpg'); await until(() => Studio.src && Studio.doc.name === 'aurora.jpg'); await sleep(1500);
    await press(chip('#tab-ai', 'Auto enhance')); await sleep(2000);
    await cap('Select the sky · make only the sky deeper');
    await press(chip('#tab-ai', 'Sky')); await until(() => Studio.st.local.mask, 20000); await sleep(1500);
    if (S.showMask) await press(AI.ui.show);
    await slide('local,p,saturation', 35); await slide('local,p,temp', -20); await slide('local,p,exposure', -10); await sleep(1500);
    await cap('Upscale 2× with Real-ESRGAN · 3840 → 7680 pixels wide');
    const up = [...document.querySelectorAll('#tab-ai button')].find(b => b.textContent === '2×');
    await show(up); await act('pointer', {...at(up), ms: 600}); await act('click'); await sleep(2500);
    await act('cut');
    await until(() => Studio.src.w === 7680, 300000);
    await sleep(800);
    await act('rec', '02-after-upscale');
    await cap('Now 7680 × 4320 · this is 100% zoom');
    setZoom100(); await sleep(1500); S.view.off = [S.view.off[0] - 900, S.view.off[1] + 300]; redraw(); await sleep(3500);
    S.view.fit = true; redraw(); await sleep(1000);

    // ---- export
    await cap('Export · always a new file, the original is never changed');
    await press($('#b-export')); await sleep(1200);
    await press(document.querySelector('#x-size a[data-v="3840"]')); await sleep(600);
    await press($('#x-go')); await until(() => Studio.lastExport, 120000); await sleep(2500);
    res(!!Studio.lastExport, `exported ${Studio.lastExport?.name} ${Studio.lastExport?.w}×${Studio.lastExport?.h}`);
    await cap('Studio · manual editing + offline ML · part of dot-ui');
    await sleep(3500);
    await act('cut');
  } catch (e) { await call('studio.test', {event: 'result', data: {ok: false, what: 'exception ' + e.message + ' ' + e.stack}}); }
  await call('studio.test', {event: 'done'});
})();

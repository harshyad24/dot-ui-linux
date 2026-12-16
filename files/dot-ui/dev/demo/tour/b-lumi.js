// Part B: Lumi in the notch (real GPT-OSS 20B), then Writing Tools in Text Editor.
async function ask(T, text, chapter, maxRec = 22000) {
  if (T._modal) { T._closeEntry(); await sleep(400); }
  T._openEntry(); await sleep(500);
  ok(T._modal && T._v.entry.visible, 'entry open for: ' + text);
  await type(text, 18); await sleep(600);
  if (T._v.entry.text !== text) { log2(`  typed text was "${T._v.entry.text}"`); T._v.entry.text = text; }
  T._v.entry.clutter_text.emit('activate');
  const t0 = now();
  let seen = false;
  // keep filming while it thinks and writes; skip a long wait
  for (let i = 0; i < 480; i++) {
    if (i > 0 && T._busy) seen = true;
    if (i > 4 && (seen || i > 12) && !T._busy) break;
    if ((now() - t0) / 1000 > maxRec && recOn) { await cut(); log2('  (cut a long wait)'); }
    await sleep(250);
  }
  if (!recOn) await rec(chapter);
  log2(`  ${text} -> ${T._v.text.text} | ${(T._v.body?.text ?? '').slice(0, 200).replace(/\n/g, ' ')}`);
}
async function run() {
  await settle();
  hideNetworkName();
  const T = lumi(); const wt = T._wt;
  T._conf.input = 'typing';
  await sleep(3000);
  try {
    // ---------- 05 Lumi
    await rec('05-lumi');
    await caption('Lumi · a local AI that lives in the notch (GPT-OSS 20B, offline)');
    await glide(1300, 560, 900); await sleep(2500);
    await caption('Press F5 · the model loads onto the GPU only when you want it');
    await tap(Clutter.KEY_F5); await sleep(3500);
    await snap('lumi-loading');
    await cut();
    ok(await waitFor(() => T._state === 'awake', 180000), `model awake (${T._state})`);
    await sleep(1000);
    await rec('05-lumi');
    await caption('Ask anything · it answers right in the notch');
    await ask(T, 'Give me 3 short tips to keep my desktop tidy', '05-lumi');
    await sleep(3500);
    await snap('lumi-answer');
    await caption('It can use your apps: add a to-do…');
    await ask(T, 'add call the bakery about the cake to my to-do list', '05-lumi');
    await sleep(2500);
    await snap('lumi-todo');
    await caption('Simple commands like timers run instantly, no model needed');
    await ask(T, 'timer 2 min', '05-lumi');
    await sleep(3200);
    await caption('The timer keeps counting right on Lumi’s line');
    await sleep(4000);
    await snap('lumi-timer');
    await glide(1250, 600, 600); await sleep(1500);
    await cut();
    try { Main.extensionManager.lookup('dot-ui@local').stateObj._notch.timers.stopTimer(); } catch {}

    // ---------- 06 Writing Tools in Text Editor (the model stays awake)
    const file = OUTDIR + '/note.txt';
    GLib.file_set_contents(file, 'Hi team, I will recieve teh parcel on Monday. Their going to need alot of space in the store room, so please clear the shelves. I definately want this done before the audit.\n');
    spawnApp(['gnome-text-editor', '--standalone', file]);
    const win = await waitWin(w => /TextEditor/i.test(w.get_wm_class() ?? ''), 30000);
    if (!win) { ok(false, 'text editor'); return; }
    win.move_resize_frame(false, 360, 150, 1000, 560); win.activate(global.get_current_time());
    await sleep(3000);
    const fr = win.get_frame_rect();
    await rec('06-writing-tools');
    await caption('Writing Tools · select text in any editor, a pen appears', 70);
    await glide(fr.x + 500, fr.y + 260, 700);
    await hot(Clutter.KEY_Control_L, Clutter.KEY_a);
    await sleep(1600);
    ok(!!wt.float, 'pen appears for the selection');
    if (wt.float) { await goTo(wt.float, 500); await sleep(300); await click(); }
    await sleep(1600);
    await snap('wt-menu');
    const btn = re => findLabel(wt.panel, re)?.get_parent();
    await caption('Proofread · Improve · Rewrite · tones · Summary · Key points…', 70);
    for (const re of [/^Proofread$/, /^Improve$/, /^Rewrite$/, /^Friendly$/, /^Summary$/]) { const b = btn(re); if (b) { await goTo(b, 280); await sleep(300); } }
    await goTo(btn(/^Proofread$/), 300); await sleep(300); await click();
    await caption('Proofread · every fix is shown, tap one to undo it', 70);
    const t0 = now();
    await waitFor(() => wt._view === 'result' && !wt._busy, 8000);
    if (wt._view !== 'result') { await cut(); await waitFor(() => wt._view === 'result', 180000); await rec('06-writing-tools'); }
    log2(`  proofread in ${((now() - t0) / 1e6).toFixed(1)} s`);
    await sleep(3500);
    await snap('wt-result');
    const r = btn(/^Replace$/);
    if (r) { await caption('Replace · the text in the editor is fixed', 70); await goTo(r, 500); await sleep(300); await click(); }
    await sleep(3000);
    await snap('wt-replaced');
    await glide(1500, 700, 600); await sleep(800);
    await cut();
    await tap(Clutter.KEY_F5); await sleep(1500);            // unload
    await waitFor(() => T._state === 'off', 30000);
    ok(T._state === 'off', `model unloaded (${T._state})`);
  } catch (e) { log2('ERR ' + e + '\n' + e.stack); await cut(); }
  finish();
  kids.forEach(k => { try { k.force_exit(); } catch (e) {} });
}

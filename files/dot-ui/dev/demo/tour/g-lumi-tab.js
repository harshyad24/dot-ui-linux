// Part G: Lumi in its own notch tab (the last one, after Terminal), the fast start, several switches in one sentence,
// brightness by number, and the conversation kept in the tab. Real GPT-OSS 20B. No Wi-Fi / Bluetooth here: those would
// switch the real radios; dark mode and Night Light only touch the film's private settings copy.
async function ask(T, text, chapter, maxRec = 25000) {
  if (T._modal) { T._closeEntry(); await sleep(300); }
  T._openEntry(); await sleep(450);
  await type(text, 16); await sleep(500);
  if (T._v.entry.text !== text) { log2(`  typed text was "${T._v.entry.text}"`); T._v.entry.text = text; }
  T._v.entry.clutter_text.emit('activate');
  const t0 = now();
  let first = null;
  for (let i = 0; i < 1200; i++) {               // 100 ms steps: first words, then the end of the answer
    const cur = T._turns[T._turns.length - 1];
    if (first === null && (T._v.body.visible || cur?.said))
      first = (now() - t0) / 1e6;
    if (first !== null && !T._busy && i > 3)
      break;
    if ((now() - t0) / 1000 > maxRec && recOn) { await cut(); log2('  (cut a long wait)'); }
    await sleep(100);
  }
  if (!recOn) await rec(chapter);
  log2(`  ${text} -> first ${first?.toFixed(1)} s | ${T._v.text.text} | ${(T._v.body?.text ?? '').slice(0, 160).replace(/\n/g, ' ')}`);
  return first;
}
async function run() {
  await settle();
  hideNetworkName();
  const T = lumi();
  T._conf.input = 'typing';
  const N = Main.extensionManager.lookup('dot-ui@local').stateObj._notch;
  await sleep(2500);
  try {
    await rec('11-lumi-tab');
    await caption('Lumi now lives in the notch · its own tab, the last one');
    await glide(960, 12, 700); await sleep(1600);
    N.pages.select('terminal'); await sleep(900);
    N.pages.select('lumi'); await sleep(1500);
    await snap('lumi-tab-asleep');
    await caption('F5 · the model loads in a few seconds now');
    const t0 = now();
    await tap(Clutter.KEY_F5);
    ok(await waitFor(() => T._state === 'awake', 120000), `awake in ${((now() - t0) / 1e6).toFixed(1)} s`);
    log2(`  load: ${T._v.text.text}`);
    await sleep(1200);
    await snap('lumi-awake');
    await caption('Brightness by number');
    await ask(T, 'make brightness 60', '11-lumi-tab');
    const said = () => T._turns[T._turns.length - 1]?.said || '';
    ok(/Brightness 60/.test(said()), `brightness rule: ${said()}`);
    await sleep(2200);
    await caption('Several switches in one sentence');
    await ask(T, 'turn on dark mode and night light', '11-lumi-tab');
    ok(/Dark mode is on.*Night Light is on/.test(said()), `two switches: ${said()}`);
    await sleep(2500);
    await snap('lumi-switches');
    await caption('Questions answer quickly · the chat stays in the tab');
    const f1 = await ask(T, 'what is 12 times 7?', '11-lumi-tab');
    await sleep(1500);
    const f2 = await ask(T, 'and divided by 3?', '11-lumi-tab');
    ok(f1 !== null && f2 !== null, `first words after ${f1?.toFixed(1)} s and ${f2?.toFixed(1)} s`);
    await sleep(2500);
    await snap('lumi-chat');
    await caption('Other tabs, then back: the conversation is still there');
    N.pages.select('music'); await sleep(1500);
    N.pages.select('lumi'); await sleep(2000);
    ok(/12 times 7/.test(T._v.hist.text) && /Brightness 60/.test(T._v.hist.text), 'conversation kept across tabs');
    log2('  history: ' + T._v.hist.text.replace(/\n/g, ' / ').slice(0, 400));
    await snap('lumi-back');
    await caption('F5 again on the Lumi tab · sleep, memory freed');
    await tap(Clutter.KEY_F5);
    await waitFor(() => T._state === 'off', 30000);
    ok(T._state === 'off', `asleep (${T._state})`);
    await sleep(1500);
    hideCaption();
    await cut();
    // put the private settings back as they were in the copy
    try {
      new Gio.Settings({schema_id: 'org.gnome.settings-daemon.plugins.color'}).set_boolean('night-light-enabled', false);
    } catch {}
  } catch (e) { log2('ERR ' + e + '\n' + e.stack); await cut(); }
  await sleep(3000);
  finish();
}

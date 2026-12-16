// Part A: desktop + widgets, the notch, Quick Settings, the DOT-UI app (with a widget dragged out), light mode.
async function tab(n, k) {
  const b = n.pages.header.get_children().find(c => c instanceof St.Button && c.accessible_name && n.pages._enabled().find(([kk, nm]) => kk === k && nm === c.accessible_name));
  if (b) { await goTo(b, 380); await sleep(250); await click(); }
  if (n.pages.cur !== k) n.pages.select(k);
  await sleep(300);
}
async function run() {
  await settle();
  const nw = Main.extensionManager.lookup('nothing-widgets@local').stateObj;
  const n = Main.extensionManager.lookup('dot-ui@local').stateObj._notch;
  const qs = Main.panel.statusArea.quickSettings;
  hideNetworkName();
  await sleep(4000);                                   // weather and widgets settle
  try {
    // ---------- 01 desktop and widgets
    await rec('01-desktop');
    await caption('dot-ui · a Nothing-style desktop for Ubuntu 26.04');
    await sleep(1500); await glide(1250, 500, 1100); await sleep(1200);
    await snap('desktop');
    await caption('Dot-matrix widgets: clock, weather, to-do, screen time…');
    const W = id => nw._widgets.find(w => w.id === id);
    for (const id of ['todo', 'wellbeing', 'media']) { const w = W(id); if (w?.actor?.mapped) { await goTo(w.actor, 700); await sleep(900); } }
    const st = nw._stacks?.[0];
    if (st) {
      await caption('Smart stack · scroll to turn it');
      await goTo(st.actor, 800); await sleep(700);
      await wheel(Clutter.ScrollDirection.DOWN); await sleep(1600);
      await wheel(Clutter.ScrollDirection.DOWN); await sleep(1500);
      const bat = W('battery');
      if (bat && st.current !== bat) { for (let i = 0; i < 4 && st.current !== bat; i++) { await wheel(Clutter.ScrollDirection.DOWN); await sleep(1000); } }
      if (bat && st.current === bat) {
        await caption('Battery · click for the last 24 hours');
        await goTo(bat.actor, 300); await sleep(400); await click(); await sleep(2600); await click(); await sleep(1400);
      }
    }
    await glide(1300, 600, 700);
    await cut();

    // ---------- 02 the notch
    await rec('02-notch');
    await caption('The notch · the clock lives here, everything else drops out of it');
    await sleep(2200);
    const M = DEMO + '/media';
    spawnApp(['python3', DEMO + '/demo-player.py', M + '/cover.png',
      `Gymnopédie No. 1|Michael Laucke|Gymnopédies (Satie)|${M}/laucke1.flac`,
      `Gymnopédie No. 2|Michael Laucke|Gymnopédies (Satie)|${M}/laucke2.flac`]);
    await caption('Music peeks out when a track starts');
    await sleep(4200);
    await caption('Hover it · the Nook: notes, to-do, camera mirror');
    await glide(960, 12, 900); await sleep(2200);
    ok(n.mode === 'open', 'notch opens on hover');
    await snap('notch-nook');
    await caption('Tabs: music · calendar · focus · prompter · clipboard · terminal · tray');
    for (const k of ['music', 'calendar', 'focus', 'clipboard']) { await tab(n, k); await sleep(1500); if (k === 'music') await snap('notch-music'); }
    await tab(n, 'terminal'); await sleep(500);
    await caption('A small terminal right in the notch');
    try { n.pages.page.run('echo "hello from the notch" && uname -sr'); } catch (e) { log2('term ' + e); }
    await sleep(2200);
    await snap('notch-terminal');
    await tab(n, 'tray'); await sleep(400);
    await caption('Tray · drop files here, convert or share them');
    await sleep(2000);
    await glide(1250, 620, 700); await sleep(1000);
    await caption('Timers and focus sessions sit in the closed notch');
    n.timers.startTimer(300);
    await sleep(2600);
    await snap('notch-timer');
    n.timers.stopTimer(); await sleep(800);
    await cut();

    // ---------- 03 quick settings + light mode
    await rec('03-quick-settings');
    await caption('Quick Settings · paged, with dot-ui tiles (Lumi, GPU, Storage, Screen time…)');
    await goTo(qs, 1000); await sleep(250); await click(); await sleep(1600);
    await snap('quick-settings');
    const grid = qs.menu._grid;
    await goTo(grid, 600); await sleep(600);
    await wheel(Clutter.ScrollDirection.DOWN); await sleep(2400);
    await snap('quick-settings-2');
    await wheel(Clutter.ScrollDirection.UP); await sleep(1400);
    const dark = grid.get_children().find(t => t.title === 'Dark Style');
    if (dark) {
      await caption('Light and dark · everything follows');
      await goTo(dark, 600); await sleep(300); await click(); await sleep(1600);
      await glide(1180, 760, 700); await click(); await sleep(2600);
      await snap('light-desktop');
      await glide(960, 12, 900); await sleep(2000);
      await snap('light-notch');
      await glide(1250, 600, 700); await sleep(900);
      await goTo(qs, 900); await sleep(200); await click(); await sleep(1100);
      await goTo(dark, 500); await sleep(300); await click(); await sleep(1300);
      await glide(1180, 760, 700); await click(); await sleep(1200);
    }
    await cut();

    // ---------- 04 the DOT-UI app
    hideCaption();
    spawnApp(['python3', GLib.get_home_dir() + '/dot-ui/app/dot_ui.py'], {DOTUI_PAGE: 'storage', WEBKIT_DISABLE_COMPOSITING_MODE: '1'});
    const win = await waitWin(w => w.title === 'DOT-UI', 30000);
    if (!win) { ok(false, 'DOT-UI window'); return; }
    await sleep(9000);
    const r = win.get_frame_rect();
    log2(`app ${r.x},${r.y} ${r.width}x${r.height}`);
    const side = i => [r.x + 95, r.y + 158 + 41 * i];
    await rec('04-dot-ui-app');
    await caption('The DOT-UI app · Storage: what fills your disk, local only');
    await glide(r.x + 700, r.y + 400, 700); await sleep(1500);
    await wheel(Clutter.ScrollDirection.DOWN); await wheel(Clutter.ScrollDirection.DOWN); await sleep(1500);
    await snap('app-storage');
    const pages = [[1, 'Wellbeing · screen time per app, all on this computer', 'wellbeing'],
      [2, 'GPU · live load, memory, and who is using it', 'gpu'],
      [3, 'Widgets · add, remove, pick a style', 'widgets']];
    for (const [i, text, name] of pages) {
      await caption(text);
      await glide(...side(i), 600); await sleep(200); await click(); await sleep(2400);
      await snap('app-' + name);
    }
    // drag the Large Clock out of the gallery onto the desktop
    await caption('…or drag a widget straight onto your desktop');
    const cx = r.x + 400, cy = r.y + 275;
    await glide(cx, cy, 700); await sleep(400);
    await press(); await sleep(150);
    await glide(cx + 40, cy + 30, 300);
    await glide(1720, 880, 1600); await sleep(400);
    await release(); await sleep(2200);
    ok(nw.config.widgets['clock-large'] === true, 'widget dragged out onto the desktop');
    await glide(...side(4), 900); await sleep(200);
    for (const [i, text, name] of [[4, 'Notch · tabs, size, what shows when closed', 'notch'],
      [5, 'Lumi · your local AI: model, voice, skills, apps it may use', 'lumi'],
      [6, 'Quick Share · send to and receive from Android phones', 'quickshare'],
      [7, 'Devices · mouse buttons and more', 'devices']]) {
      await caption(text);
      await glide(...side(i), 500); await sleep(200); await click(); await sleep(2200);
      await glide(r.x + 760, r.y + 450, 500); await wheel(Clutter.ScrollDirection.DOWN); await sleep(1400);
      await snap('app-' + name);
    }
    await cut();
    win.delete(global.get_current_time()); await sleep(1500);

    // ---------- 99 outro (put at the very end of the film)
    await rec('99-outro');
    await caption('dot-ui-linux · github.com/harshyad24/dot-ui-linux');
    await glide(1400, 600, 1200); await sleep(3500);
    await cut();
  } catch (e) { log2('ERR ' + e + '\n' + e.stack); await cut(); }
  finish();
  kids.forEach(k => { try { k.force_exit(); } catch (e) {} });
}

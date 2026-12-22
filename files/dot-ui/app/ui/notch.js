/* DOT-UI · Notch: every setting of the notch / dynamic island. Data: backend/notch.py.
   The shell extension watches ~/.config/dot-ui/notch.json, so changes apply straight away. */
const NotchPage = (() => {
  let root, st;
  async function load() { try { st = await dotui.call('notch.state'); } catch (e) { toast(e.message); return; } render(); }
  const set = (key, group = null) => value => dotui.call('notch.set', {key, value, group}).then(r => { st = r; render(); }).catch(e => toast(e.message));
  const onOff = (title, cur, fn, sub = '') => h('div', {class: 'item', style: 'grid-template-columns: 1fr auto'},
    h('div', {class: 'main'}, h('div', {class: 'title'}, title), sub ? h('div', {class: 'meta'}, sub) : null),
    h('div', {class: 'seg'}, [[true, 'On'], [false, 'Off']].map(([v, l]) => h('button', {class: 'small' + (cur === v ? ' on' : ''), onclick: () => fn(v)}, l))));
  const seg = (title, cur, opts, fn, sub = '') => h('div', {class: 'item', style: 'grid-template-columns: 1fr auto'},
    h('div', {class: 'main'}, h('div', {class: 'title'}, title), sub ? h('div', {class: 'meta'}, sub) : null),
    h('div', {class: 'seg'}, opts.map(([v, l]) => h('button', {class: 'small' + (cur === v ? ' on' : ''), onclick: () => fn(v)}, l))));
  const section = (t, s = '') => h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, t), s ? h('span', {class: 'label'}, s) : null);
  const group = (g, names) => h('div', {class: 'list'}, names.map(([k, title, sub]) => onOff(title, st.settings[g][k], set(k, g), sub)));

  function render() {
    const s = st.settings;
    root.replaceChildren(
      h('header', {class: 'page'}, h('div', {}, h('h1', {}, 'Notch'), h('div', {class: 'label sub'}, 'ONE NOTCH FOR EVERYTHING · GHOST LIVES IN IT TOO')),
        h('div', {class: 'row', style: 'gap: 10px'},
          h('button', {onclick: () => dotui.call('notch.open', {tab: 'nook'}).catch(e => toast(e.message))}, 'Open the notch'),
          h('button', {class: 'ghost', onclick: () => dotui.call('notch.reset').then(r => { st = r; render(); toast('Back to the defaults'); }).catch(e => toast(e.message))}, 'Defaults'))),
      h('p', {class: 'note'}, 'Hover the top-centre of the screen (or press the shortcut) to open it. Closed, it shows the clock with music and timers beside it; news like a new song, volume, battery or a finished download peeks out of it. Right-click it for notifications and the calendar; middle-click plays or pauses.'),

      section('LOOK & FEEL'),
      h('div', {class: 'list'},
        seg('Appearance', s.appearance, [['black', 'Black'], ['glass', 'Glass']], set('appearance'), 'Glass blurs what is behind it'),
        seg('Opens on', s.open, [['hover', 'Hover'], ['click', 'Click']], set('open')),
        seg('Hover delay', s.hoverDelay, [[100, 'Fast'], [180, 'Normal'], [300, 'Slow'], [500, 'Slower']], set('hoverDelay')),
        onOff('Clock in the notch', s.clock, set('clock')),
        seg('Keyboard shortcut', s.shortcut, [['<Control><Alt>n', 'Ctrl+Alt+N'], ['<Super>n', 'Super+N'], ['<Control><Super>space', 'Ctrl+Super+Space'], ['', 'None']], set('shortcut'))),

      section('HOME', 'THE FIRST THING YOU SEE'),
      group('nook', [['music', 'Music', 'artwork, controls, progress'], ['mirror', 'Camera mirror', st.cameras.length ? 'camera is on; shows a mirror under the notch' : 'camera is switched off by the camera key; press it and the mirror starts'],
        ['calendar', 'Calendar', 'month and a date wheel; tap a day for its appointments (GNOME Calendar, Google accounts too)'],
        ['notes', 'Notes', 'three pages, bold / italic / underline / strike'], ['timer', 'Timer & stopwatch', 'shared with Lumi: “timer 5 minutes”'],
        ['todo', 'To-do', `same list as Lumi and the To-do widget · stars, archive (${st.archived} archived)`], ['system', 'System', 'CPU graph and battery']]),

      section('TABS'),
      group('tabs', [['tray', 'File Tray', `drop files on the notch; Share, copy, convert (${st.tray} in the tray)`], ['music', 'Music', 'lyrics, sound output, per-app volume'],
        ['calendar', 'Calendar', 'month view and the day’s events'], ['focus', 'Focus', 'pomodoro with a weekly log'],
        ['prompter', 'Teleprompter', 'scrolls a note; or follows your voice (offline, Lumi’s speech model)'],
        ['clipboard', 'Clipboard & Pocket', 'history kept in memory only; starred clips are kept'], ['terminal', 'Terminal', 'run a quick command'], ['lumi', 'Lumi', 'the AI helper: chat, voice and commands (F5)']]),

      section('LIVE ACTIVITIES', 'WHAT PEEKS OUT'),
      group('live', [['music', 'New song'], ['hud', 'Volume & brightness', 'instead of GNOME’s pop-up, on the main screen'], ['battery', 'Battery', 'plugged in, full, low'],
        ['bluetooth', 'Bluetooth devices', 'connected / disconnected, with battery'], ['downloads', 'Downloads', 'browser downloads in progress and finished'],
        ['share', 'Share', 'receiving progress; received files go to the tray'], ['timer', 'Timer finished'], ['focus', 'Focus & Do Not Disturb'],
        ['calendar', 'Meeting starting', '5 minutes before, with Join'], ['camera', 'Camera key', 'camera on / off when you press the key'], ['claude', 'Claude Code', 'approvals and “finished” (needs the hook below)']]),
      h('div', {class: 'list'},
        seg('Low battery warning at', s.lowBattery, [[10, '10%'], [15, '15%'], [20, '20%'], [30, '30%']], set('lowBattery'))),

      section('MORE'),
      h('div', {class: 'list'},
        onOff('Song lyrics', s.lyrics, set('lyrics'), 'from LRCLIB (free); the song’s title and artist are sent to lrclib.net'),
        onOff('Clipboard history', s.clipboard, set('clipboard'), 'never written to disk'),
        seg('Clipboard size', s.clipboardSize, [[20, '20'], [30, '30'], [50, '50']], set('clipboardSize')),
        seg('Focus length', s.focusMin, [[15, '15'], [25, '25'], [45, '45'], [50, '50'], [90, '90']].map(([v, l]) => [v, l + ' min']), set('focusMin')),
        seg('Break length', s.breakMin, [[5, '5'], [10, '10'], [15, '15'], [20, '20']].map(([v, l]) => [v, l + ' min']), set('breakMin')),
        seg('Teleprompter speed', s.prompterSpeed, [[90, '90'], [120, '120'], [150, '150'], [180, '180']].map(([v, l]) => [v, l + ' wpm']), set('prompterSpeed'))),

      section('CLAUDE CODE', st.claude ? 'HOOK ON' : 'HOOK OFF'),
      h('div', {class: 'list'},
        onOff('Approvals in the notch', st.claude, v => dotui.call('notch.claude', {on: v}).then(r => { st = r; render(); toast(v ? 'Hook added to ~/.claude/settings.json (backup in ~/dot-ui/backups)' : 'Hook removed'); }).catch(e => toast(e.message)),
          'when Claude Code asks for permission, Allow / Deny shows in the notch; “Ask in app” or no answer in 2 minutes falls back to the normal prompt')),
      h('p', {class: 'note'}, 'Switching this on adds three hooks (PermissionRequest, Notification, Stop) to ~/.claude/settings.json that call ~/dot-ui/notch/claude_hook.py. It applies to Claude Code sessions started afterwards. Nothing else in that file is changed.'),
    );
  }
  return { mount(el) { root = el; root.replaceChildren(dotLoader(260, 'NOTCH').el); load(); } };
})();

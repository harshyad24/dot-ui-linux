/* DOT-UI · Theme: style (dot-ui or Glass UI), one accent colour for widgets + notch + Quick Settings,
   and the lock screen (picture, blur, dim, widgets you place by dragging). Data: backend/theme.py. */
const ThemePage = (() => {
  let root, st, dragging = null;
  const SLOT_NAMES = {tl: 'Top left', tr: 'Top right', bl: 'Bottom left', br: 'Bottom right', under: 'Under the clock'};
  async function load() { try { st = await dotui.call('theme.state'); } catch (e) { toast(e.message); return; } render(); }
  const set = (key, value, msg) => dotui.call('theme.set', {key, value}).then(r => { st = r; render(); if (msg) toast(msg); }).catch(e => toast(e.message));
  const section = (t, s = '') => h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, t), s ? h('span', {class: 'label'}, s) : null);
  const seg = (cur, opts, fn) => h('div', {class: 'seg'}, opts.map(([v, l]) => h('button', {class: 'small' + (cur === v ? ' on' : ''), onclick: () => fn(v)}, l)));
  const accent = () => st.palette.find(p => p.id === st.settings.accent) || null;

  /* ---------- style ---------- */
  function styleCards() {
    const cur = st.settings.style;
    const card = (id, art, title, desc, msg) => h('button', {class: 'th-style' + (cur === id ? ' on' : ''),
        onclick: () => cur !== id && set('style', id, msg)},
      art, h('div', {class: 'th-style-t'}, title, cur === id ? h('span', {class: 'th-soon'}, 'IN USE') : null),
      h('div', {class: 'th-style-d'}, desc));
    return h('div', {class: 'th-styles'},
      card('dotui', h('div', {class: 'th-style-art dotui'}, h('i'), h('i'), h('i')), 'dot-ui',
        'Black, dot matrix, Nothing-style type: solid widgets and Quick Settings.', 'dot-ui look'),
      card('glass', h('div', {class: 'th-style-art glass', style: st.desktop.thumb ? `background-image: url(${st.desktop.thumb}); background-size: cover; background-position: center` : ''}, h('i'), h('i')),
        'Glass UI', 'Frosted, see-through widgets, Quick Settings and dock, made from your wallpaper. Icons and the notch stay as they are.',
        'Glass UI: widgets, Quick Settings and dock'));
  }

  /* ---------- accent ---------- */
  function swatches() {
    const cur = st.settings.accent;
    const sw = (id, name, a, b) => h('button', {class: 'th-sw' + (cur === id ? ' on' : ''), title: name,
        onclick: () => set('accent', id, id === 'default' ? 'Back to the default colours' : `${name}: widgets, notch and Quick Settings`)},
      h('span', {class: 'th-sw-dot', style: `background: linear-gradient(135deg, ${a} 0 50%, ${b} 50% 100%)`}),
      h('span', {class: 'th-sw-n'}, name));
    return h('div', {class: 'th-sws'},
      sw('default', 'Default', '#ffffff', '#D71921'),
      st.palette.map(p => sw(p.id, p.name, p.bright, p.fill && p.fill !== p.bright ? p.fill : p.deep)));
  }

  function preview(dark) {
    const a = accent();
    // default look: white/black text, red highlights, white (dark) / black (light) active toggles
    const text = a ? (dark ? a.bright : a.deep) : (dark ? '#ffffff' : '#1a1a1a');
    // fills: two-tone colours (Crimson Gold: gold text, hot red fills) have their own fill shade
    const fill = a ? (dark ? a.fill || a.bright : a.fillDeep || a.deep) : null;
    const hi = fill || '#D71921';
    const tog = fill || (dark ? '#ffffff' : '#1a1a1a');
    const togText = a ? (dark ? a.onFill || a.on : a.onFillDeep || '#ffffff') : (dark ? '#000000' : '#ffffff');
    const bar = fill || (dark ? '#ffffff' : '#1a1a1a');
    const glass = st.settings.style === 'glass';
    const notch = a ? a.bright : '#ffffff';
    const dots = [];
    for (let i = 0; i < 49; i++) {
      const x = i % 7 - 3, y = Math.floor(i / 7) - 3, r = Math.hypot(x, y);
      dots.push(h('i', {style: `opacity: ${r < 1.5 ? 1 : r < 2.6 ? .55 : .12}; background: ${text}`}));
    }
    return h('div', {class: 'th-prev ' + (dark ? 'dark' : 'light') + (glass ? ' glass' : ''),
        style: glass && st.desktop.thumb ? `background-image: url(${st.desktop.thumb})` : ''},
      h('div', {class: 'label'}, dark ? 'DARK MODE' : 'LIGHT MODE'),
      h('div', {class: 'th-notch'}, h('span', {style: `color: ${notch}`}, '10:42'), h('span', {class: 'th-notch-song', style: `color: ${notch}`}, '♪ Night Drive')),
      h('div', {class: 'th-row'},
        h('div', {class: 'th-card', style: `color: ${text}`},
          h('div', {class: 'th-clock'}, '10', h('span', {style: `color: ${hi}`}, ':'), '42'),
          h('div', {class: 'th-small'}, h('b', {style: `color: ${hi}`}, new Date().toLocaleDateString('en-GB', {weekday: 'short'}).toUpperCase()), ' ' + new Date().toLocaleDateString('en-GB', {day: 'numeric', month: 'short'}).toUpperCase())),
        h('div', {class: 'th-card', style: `color: ${text}`},
          h('div', {class: 'th-glyph'}, dots),
          h('div', {class: 'th-small'}, 'GLYPH')),
        h('div', {class: 'th-card', style: `color: ${text}`},
          h('div', {class: 'th-wx'}, h('span', {class: 'th-sun', style: `background: ${text}`}), '24°'),
          h('div', {class: 'th-small'}, 'SUNNY'))),
      h('div', {class: 'th-qs'},
        h('div', {class: 'th-tog', style: `background: ${tog}; color: ${togText}`}, 'Wi-Fi'),
        h('div', {class: 'th-tog', style: `background: ${tog}; color: ${togText}`}, 'Bluetooth'),
        h('div', {class: 'th-tog off'}, 'Night Light'),
        h('div', {class: 'th-slider'}, h('span', {class: 'th-sl-i'}, '☀'), h('div', {class: 'th-sl'}, h('i', {style: `width: 62%; background: ${bar}`}))),
        h('div', {class: 'th-slider'}, h('span', {class: 'th-sl-i'}, '🔊'), h('div', {class: 'th-sl'}, h('i', {style: `width: 40%; background: ${bar}`})))));
  }

  /* ---------- lock screen ---------- */
  function bgThumb() {
    const l = st.settings.lock;
    if (l.background === 'picture') {
      const p = st.pictures.find(x => x.path === l.picture);
      if (p && p.thumb) return p.thumb;
    }
    return st.desktop.thumb;
  }

  function miniCard(id, slot) {
    const a = accent();
    const c = a ? a.bright : '#ffffff';
    const w = st.widgets.find(x => x.id === id);
    const body = {
      weather: () => [h('div', {class: 'lk-big'}, '24°'), h('div', {class: 'lk-sub'}, 'Sunny')],
      battery: () => [h('div', {class: 'lk-big'}, '87%'), h('div', {class: 'lk-bar'}, h('i', {style: `width: 87%; background: ${c}`}))],
      calendar: () => [h('div', {class: 'lk-cal'}, Array.from({length: 21}, (_, i) => h('i', {style: i === 15 ? `background: ${c}` : ''})))],
      music: () => [h('div', {class: 'lk-sub b'}, 'Night Drive'), h('div', {class: 'lk-sub'}, 'Public-domain band')],
      note: () => [h('div', {class: 'lk-sub b'}, st.settings.lock.note || 'Your note')],
    }[id]();
    return h('div', {class: 'lk-card', draggable: 'true', style: `color: ${c}`,
        ondragstart: e => { dragging = {id, from: slot}; e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; }},
      h('div', {class: 'lk-label'}, w.name.toUpperCase()),
      ...body,
      h('button', {class: 'lk-x', title: 'Remove', onclick: () => removeWidget(id)}, '×'));
  }

  function placed() { return st.settings.lock.widgets; }
  function saveWidgets(list) { return set('widgets', list); }
  function removeWidget(id) { const n = st.widgets.find(x => x.id === id)?.name; return saveWidgets(placed().filter(w => w.id !== id)).then(() => toast(`${n} removed from the lock screen`)); }
  function drop(slot) {
    if (!dragging) return;
    const list = placed().filter(w => w.id !== dragging.id);
    list.push({id: dragging.id, slot});
    dragging = null;
    saveWidgets(list);
  }
  function addFirstFree(id) {
    const used = new Set(placed().map(w => w.slot));
    const slot = ['under', 'tl', 'tr', 'bl', 'br'].find(s => !used.has(s)) || 'under';
    saveWidgets([...placed().filter(w => w.id !== id), {id, slot}]);
  }

  function lockEditor() {
    const l = st.settings.lock;
    const blur = {off: 0, soft: 1, strong: 2.5}[l.blur];
    const dim = {light: .82, medium: .65, dark: .45}[l.dim];
    const a = accent();
    const zone = slot => h('div', {class: 'lk-zone lk-' + slot,
        ondragover: e => { e.preventDefault(); e.currentTarget.classList.add('over'); },
        ondragleave: e => e.currentTarget.classList.remove('over'),
        ondrop: e => { e.preventDefault(); e.currentTarget.classList.remove('over'); drop(slot); }},
      h('div', {class: 'lk-zone-n'}, SLOT_NAMES[slot]),
      placed().filter(w => w.slot === slot).map(w => miniCard(w.id, slot)));
    const thumb = bgThumb();
    const screen = h('div', {class: 'lk-screen'},
      h('div', {class: 'lk-bg', style: (thumb ? `background-image: url(${thumb});` : 'background: #222;') + `filter: blur(${blur}px) brightness(${dim});`}),
      h('div', {class: 'lk-clock', style: a ? `color: ${a.bright}` : ''}, h('div', {class: 'lk-time'}, '10:42'), h('div', {class: 'lk-date'}, new Date().toLocaleDateString('en-GB', {weekday: 'long', month: 'long', day: 'numeric'}).replace(/(\w+) (\d+) (\w+)/, '$1 $3 $2')),
        zone('under')),
      ['tl', 'tr', 'bl', 'br'].map(zone));
    const unused = st.widgets.filter(w => !placed().some(p => p.id === w.id));
    const moveTo = (id, slot) => saveWidgets(placed().map(w => w.id === id ? {id, slot} : w));
    const onScreen = placed().length ? h('div', {class: 'lk-placed'},
      h('div', {class: 'lk-placed-h'}, h('span', {class: 'label'}, 'ON THE LOCK SCREEN'),
        h('button', {class: 'small ghost', onclick: () => saveWidgets([]).then(() => toast('All widgets removed from the lock screen'))}, 'Remove all')),
      placed().map(w => {
        const info = st.widgets.find(x => x.id === w.id);
        return h('div', {class: 'lk-prow'},
          h('span', {class: 'lk-pname'}, info.name),
          h('select', {class: 'sel', onchange: e => moveTo(w.id, e.target.value)},
            Object.entries(SLOT_NAMES).map(([k, n]) => h('option', {value: k, selected: k === w.slot}, n))),
          h('button', {class: 'small', onclick: () => removeWidget(w.id)}, 'Remove'));
      })) : h('div', {class: 'lk-placed'}, h('span', {class: 'label'}, 'NO WIDGETS ON THE LOCK SCREEN · ONLY THE CLOCK SHOWS'));
    return h('div', {class: 'lk-wrap'},
      screen,
      h('div', {class: 'lk-tray'},
        h('span', {class: 'label'}, unused.length ? 'DRAG ONTO THE LOCK SCREEN · OR CLICK TO ADD' : 'ALL WIDGETS PLACED · DRAG TO MOVE, × TO REMOVE'),
        h('div', {class: 'lk-chips'}, unused.map(w => h('button', {class: 'small lk-chip', draggable: 'true', title: w.sub,
            ondragstart: e => { dragging = {id: w.id, from: null}; e.dataTransfer.setData('text/plain', w.id); },
            onclick: () => addFirstFree(w.id)}, '+ ' + w.name)))),
      onScreen);
  }

  function bgPicker() {
    const l = st.settings.lock;
    const own = l.background === 'picture' && l.picture;
    const name = own ? l.picture.split('/').pop() : '';
    const tile = (thumb, on, title, fn) => h('button', {class: 'lk-pic' + (on ? ' on' : ''), title, onclick: fn},
      thumb ? h('img', {src: thumb}) : h('span', {}, title));
    const current = h('div', {class: 'lk-current'},
      h('span', {class: 'label'}, own ? 'LOCK SCREEN PICTURE' : 'LOCK SCREEN PICTURE · SAME AS DESKTOP'),
      h('span', {class: 'lk-cur-name'}, own ? name : 'Desktop picture, blurred by GNOME'),
      own ? h('button', {class: 'small', onclick: () => set('remove_picture', true, 'Picture removed: the lock screen uses the desktop picture again')}, 'Remove picture') : null);
    return h('div', {}, current, h('div', {class: 'lk-pics'},
      tile(st.desktop.thumb, l.background === 'desktop', 'Desktop picture (GNOME’s default)', () => set('background', 'desktop')),
      st.pictures.filter(p => p.thumb).map(p => tile(p.thumb, l.background === 'picture' && l.picture === p.path, p.path, () => set('picture', p.path))),
      h('button', {class: 'lk-pic choose', onclick: () => dotui.call('theme.choose_picture').then(r => { st = r; render(); }).catch(e => toast(e.message))}, h('span', {}, 'Choose…'))));
  }

  function render() {
    const l = st.settings.lock;
    const hasNote = placed().some(w => w.id === 'note');
    const hasMusic = placed().some(w => w.id === 'music');
    root.replaceChildren(
      h('header', {class: 'page'}, h('div', {}, h('h1', {}, 'Theme'), h('div', {class: 'label sub'}, 'STYLE · ACCENT COLOUR · LOCK SCREEN')),
        h('button', {class: 'ghost', onclick: () => dotui.call('theme.reset').then(r => { st = r; render(); toast('Back to the defaults'); }).catch(e => toast(e.message))}, 'Defaults')),

      section('STYLE'),
      styleCards(),

      section('ACCENT COLOUR', 'ONE COLOUR · WIDGETS, NOTCH, QUICK SETTINGS'),
      swatches(),
      h('div', {class: 'th-prevs'}, preview(true), preview(false)),
      h('p', {class: 'note'}, 'The colour lands in three places at once: widget text, the Glyph, weather icons and clock hands; the notch’s clock, titles and volume/brightness bar; and Quick Settings’ active tiles (Wi-Fi, Bluetooth …), brightness and sound sliders and switches. Each colour has a bright shade for dark mode and a deeper one for light mode. Low-battery warnings stay red. Default keeps today’s white and red.'),

      h('div', {id: 'th-lock'}, section('LOCK SCREEN', st.lockEnabled ? 'ON' : 'NEEDS ONE LOG-IN')),
      st.lockEnabled ? null : h('div', {class: 'th-warn'},
        h('span', {}, 'The lock-screen part is a small separate extension (it has to run while the screen is locked, the rest of DOT-UI does not). Turn it on once; it starts after you log out and back in.'),
        h('button', {class: 'small', onclick: () => dotui.call('theme.enable_lock').then(r => { st = r; render(); toast('Turned on: log out and back in once'); }).catch(e => toast(e.message))}, 'Turn on')),
      lockEditor(),
      h('div', {class: 'list'},
        h('div', {class: 'item', style: 'grid-template-columns: 1fr'}, h('div', {class: 'main'}, h('div', {class: 'title'}, 'Background'), h('div', {class: 'meta'}, 'GNOME blurs the desktop picture by default; pick another picture for the lock screen only')), ),
      ),
      bgPicker(),
      h('div', {class: 'list'},
        h('div', {class: 'item', style: 'grid-template-columns: 1fr auto'}, h('div', {class: 'main'}, h('div', {class: 'title'}, 'Blur')),
          seg(l.blur, [['off', 'Sharp'], ['soft', 'Soft'], ['strong', 'Strong']], v => set('blur', v))),
        h('div', {class: 'item', style: 'grid-template-columns: 1fr auto'}, h('div', {class: 'main'}, h('div', {class: 'title'}, 'Dim'), h('div', {class: 'meta'}, 'darker keeps the clock and widgets easy to read')),
          seg(l.dim, [['light', 'Light'], ['medium', 'Medium'], ['dark', 'Dark']], v => set('dim', v))),
        hasNote ? h('div', {class: 'item', style: 'grid-template-columns: 1fr 320px'}, h('div', {class: 'main'}, h('div', {class: 'title'}, 'Note'), h('div', {class: 'meta'}, 'shown on the lock screen to anyone at the computer')),
          h('input', {class: 'th-input', value: l.note, maxlength: 120, placeholder: 'e.g. If found, please call …',
            onchange: e => set('note', e.target.value, 'Note saved')})) : null),
      h('p', {class: 'note'}, 'Widgets on the lock screen only show; nothing there can be clicked, and the password box is untouched. They fade away when the password box comes up. Weather is the Weather widget’s last reading (no internet use while locked).' +
        (hasMusic ? ' Now playing shows the song and artist to anyone at the screen.' : '') + ' Changes show the next time the screen locks.'),
    );
  }
  let jumped = false;
  async function first() {
    await load();
    // #theme/lock opens the page at the lock screen
    if (!jumped && location.hash.split('/')[1] === 'lock') { jumped = true; document.getElementById('th-lock')?.scrollIntoView(); }
  }
  return { mount(el) { root = el; jumped = false; root.replaceChildren(dotLoader(260, 'THEME').el); first(); } };
})();

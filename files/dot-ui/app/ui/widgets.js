/* DOT-UI · Widgets page. Data: backend/widgets.py (edits ~/.config/nothing-widgets/config.json).
   Drag a card out of the window: the desktop (nothing-widgets@local) takes over and places it. */
const Widgets = (() => {
  let root, st = null, drag = null;

  const SIZE_NAME = ([w, h]) => w > 200 && h > 200 ? 'LARGE' : w > 200 ? 'WIDE' : h > 200 ? 'TALL' : 'SMALL';

  async function load() {
    try { st = await dotui.call('widgets.state'); } catch (e) { toast(e.message); return; }
    render();
  }
  function apply(p, okText) {
    return p.then(s => { st = s; render(); if (okText) toast(okText); }).catch(e => toast(e.message));
  }

  /* ---------------- gallery ---------------- */
  function preview(w) {
    const [pw, ph] = w.size, k = Math.min(220 / pw, 150 / ph, 1);
    const box = h('div', {class: 'wg-stage'});
    const inner = w.preview
      ? h('img', {src: w.preview, draggable: 'false', style: `width:${Math.round(pw * k)}px;height:${Math.round(ph * k)}px`})
      : h('div', {class: 'wg-ph', style: `width:${Math.round(pw * k)}px;height:${Math.round(ph * k)}px`}, w.name);
    box.append(inner);
    return box;
  }

  function card(w) {
    const layoutSeg = w.id === 'battery'
      ? [['detailed', 'Detailed'], ['compact', 'Compact']]
      : w.orientable ? [['horizontal', 'Horizontal'], ['vertical', 'Vertical']] : null;
    const c = h('div', {class: 'wg-card' + (w.on ? ' on' : ''), 'data-id': w.id, title: 'Drag onto your desktop'},
      preview(w),
      h('div', {class: 'wg-info'},
        h('div', {class: 'row'}, h('span', {class: 'wg-name'}, w.name), h('span', {class: 'spacer'}),
          h('span', {class: 'tag' + (w.on ? ' safe' : '')}, w.on ? (w.stacked ? 'IN A STACK' : 'ON DESKTOP') : SIZE_NAME(w.size))),
        h('div', {class: 'wg-text'}, w.text),
        h('div', {class: 'row wg-actions'},
          layoutSeg ? h('div', {class: 'seg'}, layoutSeg.map(([v, l]) => h('button', {class: 'small' + (w.layout === v ? ' on' : ''),
            onclick: () => apply(dotui.call('widgets.layout', {id: w.id, layout: v}))}, l))) : null,
          h('span', {class: 'spacer'}),
          w.on
            ? h('button', {class: 'small ghost', onclick: () => apply(dotui.call('widgets.toggle', {id: w.id, on: false}), `${w.name} removed from the desktop`)}, 'Remove')
            : h('button', {class: 'small primary', onclick: () => apply(dotui.call('widgets.toggle', {id: w.id, on: true}), `${w.name} added to the desktop`)}, 'Add'))));
    c.addEventListener('pointerdown', e => startPress(e, w, c));
    return c;
  }

  /* drag: after a few pixels the desktop takes over; it follows the pointer even outside this window */
  function startPress(e, w, c) {
    if (e.button !== 0 || e.target.closest('button') || drag) return;
    const sx = e.clientX, sy = e.clientY;
    c.setPointerCapture(e.pointerId);
    const d = drag = {w, c, started: null, ended: false};
    const move = ev => {
      if (d.started || Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 8) return;
      c.classList.add('dragging');
      document.body.classList.add('wg-dragging');
      d.started = dotui.call('widgets.drag_begin', {id: w.id}).catch(err => { toast(err.message); return false; });
    };
    const up = async () => {
      cleanup();
      if (!d.started) { drag = null; return; }
      const ok = await d.started;
      const r = ok ? await dotui.call('widgets.drag_end', {cancel: false}).catch(() => 'none') : 'none';
      finish(r);
    };
    const key = async ev => {
      if (ev.key !== 'Escape' || !d.started) return;
      cleanup();
      await d.started;
      finish(await dotui.call('widgets.drag_end', {cancel: true}).catch(() => 'cancelled'));
    };
    function cleanup() {
      c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up);
      c.removeEventListener('pointercancel', up); window.removeEventListener('keydown', key);
    }
    function finish(r) {
      c.classList.remove('dragging');
      document.body.classList.remove('wg-dragging');
      drag = null;
      if (r === 'placed') toast(`${w.name} is on your desktop`);
      setTimeout(load, 350);
    }
    c.addEventListener('pointermove', move); c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up); window.addEventListener('keydown', key);
  }

  /* ---------------- settings ---------------- */
  const set = (key, value, text) => apply(dotui.call('widgets.set', {key, value}), text);

  function sw(key, value) {
    const i = h('input', {type: 'checkbox', class: 'switch'});
    i.checked = !!value;
    i.addEventListener('change', () => set(key, i.checked));
    return i;
  }
  function seg(key, value, opts) {
    return h('div', {class: 'seg'}, opts.map(([v, l]) => h('button', {class: 'small' + (value === v ? ' on' : ''), onclick: () => set(key, v)}, l)));
  }
  const row = (title, text, control) => h('div', {class: 'set-row'},
    h('div', {class: 'main'}, h('div', {class: 'title'}, title), text ? h('div', {class: 'meta'}, text) : null), control);
  const section = (title, ...rows) => [h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, title)), h('div', {class: 'set-list'}, rows)];

  function settings() {
    const s = st.settings;
    const city = h('input', {class: 'field', type: 'text', placeholder: 'e.g. London', value: s.city, disabled: s.weatherAutoLocation});
    const saveCity = () => { if (city.value.trim() !== s.city) set('city', city.value.trim(), city.value.trim() ? `Weather for ${city.value.trim()}` : 'City cleared'); };
    city.addEventListener('keydown', e => { if (e.key === 'Enter') city.blur(); });
    city.addEventListener('blur', saveCity);
    const minutes = [[60, '1 min'], [300, '5 min'], [600, '10 min'], [1800, '30 min'], [3600, '1 hour']];
    return [
      section('APPEARANCE',
        row('Theme', 'Auto follows the system light/dark setting', seg('theme', s.theme, [['auto', 'Auto'], ['dark', 'Dark'], ['light', 'Light']])),
        row('Keep themes in step', 'Switch the GTK and shell themes and the dock with light/dark mode', sw('syncThemes', s.syncThemes)),
        row('Notifications top-right', 'Show notification banners in the top-right corner, like macOS', sw('notificationsTopRight', s.notificationsTopRight))),
      section('WEATHER',
        row('City', 'Used for the forecast (open-meteo.com)', city),
        row('Use my location', 'Find the city automatically instead', sw('weatherAutoLocation', s.weatherAutoLocation)),
        row('Units', null, seg('temperatureUnit', s.temperatureUnit, [['celsius', '°C'], ['fahrenheit', '°F']])),
        row('Hourly forecast', 'Show the next hours under the current weather', sw('weatherForecast', s.weatherForecast))),
      section('PHOTO FRAME',
        row('Photos', s.photo ? tilde(s.photo) : 'None chosen', h('div', {class: 'row'},
          h('button', {class: 'small', onclick: () => apply(dotui.call('widgets.choose_photo', {kind: 'folder'}))}, 'Folder…'),
          h('button', {class: 'small', onclick: () => apply(dotui.call('widgets.choose_photo', {kind: 'file'}))}, 'One Photo…'))),
        row('Change every', 'When a folder is chosen', h('div', {class: 'seg'}, minutes.map(([v, l]) =>
          h('button', {class: 'small' + (s.photoInterval === v ? ' on' : ''), onclick: () => set('photoInterval', v)}, l))))),
      section('MEDIA & GLYPH',
        row('Artwork for browser videos', 'Look up the YouTube thumbnail when a browser plays a video', sw('youtubeThumbnails', s.youtubeThumbnails)),
        row('Glyph size', null, seg('glyphSize', s.glyphSize, [['small', 'Small'], ['large', 'Large']])),
        row('Pause glyph animation', null, sw('glyphPaused', s.glyphPaused))),
      section('LAYOUT',
        row('Reset positions', 'Put every widget back in the default grid and undo stacks', h('button', {class: 'small',
          onclick: () => modal({title: 'Reset layout?', body: h('p', {class: 'note'}, 'Every widget goes back to its default spot and stacks are split up.'),
            actions: [{label: 'Cancel', class: 'ghost', onclick: c => c()}, {label: 'Reset', class: 'danger', onclick: c => { c(); apply(dotui.call('widgets.reset_layout'), 'Layout reset'); }}]})}, 'Reset…')),
        row('Config file', tilde(st.config), h('button', {class: 'small ghost', onclick: () => dotui.call('widgets.open_config').catch(e => toast(e.message))}, 'Open'))),
    ];
  }

  function render() {
    if (!root || !st) return;
    const onCount = st.widgets.filter(w => w.on).length;
    root.replaceChildren(...[
      h('header', {class: 'page fadein'},
        h('div', {}, h('h1', {}, 'WIDGETS'), h('div', {class: 'sub label'}, `${onCount} OF ${st.widgets.length} ON YOUR DESKTOP`)),
        h('div', {class: 'label wg-hint'}, h('span', {class: 'wg-hand'}, '✥'), 'DRAG A WIDGET ONTO YOUR DESKTOP')),
      st.extension === false ? h('p', {class: 'warn'}, 'Dragging needs the updated desktop widgets: log out and back in once. Add / Remove and the settings below work now.') : null,
      h('div', {class: 'wg-grid fadein'}, st.widgets.map(card)),
      h('div', {class: 'fadein'}, settings())].filter(Boolean));
  }

  return {
    mount(m) {
      root = m;
      root.replaceChildren(h('div', {class: 'empty'}, 'LOADING WIDGETS'));
      load();
    },
  };
})();

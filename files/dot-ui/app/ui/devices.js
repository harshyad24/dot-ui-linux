/* DOT-UI · Devices: what is plugged in, and the mouse in detail. Data: backend/devices.py. */
const Devices = (() => {
  let root, list = null, sel = null, m = null, learning = false;
  const KIND = {mouse: 'MOUSE', keyboard: 'KEYBOARD', gamepad: 'GAMEPAD', touchpad: 'TOUCHPAD', pointer: 'POINTER'};

  async function load() {
    try { list = (await dotui.call('devices.overview')).devices; } catch (e) { toast(e.message); list = []; }
    sel = sel && list.find(d => d.id === sel.id) || list.find(d => d.kind === 'mouse' && d.external) || list.find(d => d.kind === 'mouse');
    if (sel && sel.kind === 'mouse') { try { m = await dotui.call('devices.mouse', {id: sel.id}); } catch (e) { toast(e.message); } }
    render();
  }

  function deviceList() {
    return h('div', {class: 'list'}, list.map(d => h('div', {class: 'item dev-item' + (sel && d.id === sel.id ? ' on' : ''),
      onclick: () => { sel = d; m = null; d.kind === 'mouse' ? load() : render(); }},
      h('span', {class: 'tag ' + (d.external ? 'advanced' : '')}, KIND[d.kind] || d.kind.toUpperCase()),
      h('div', {class: 'main'}, h('div', {class: 'title'}, d.name), h('div', {class: 'meta'}, `${d.bus} · ${d.id}`)),
      h('div', {class: 'size'}, d.external ? 'EXTERNAL' : 'BUILT-IN'))));
  }

  function actionSelect(b) {
    const cur = m.map[b.code] || 'default';
    return h('select', {class: 'sel', onchange: e => dotui.call('devices.set_button', {id: m.id, code: b.code, action: e.target.value})
      .then(r => { m = r; render(); toast(e.target.value === 'default' ? `${b.label}: back to normal` : `${b.label} → ${e.target.selectedOptions[0].text}`); })
      .catch(err => toast(err.message))},
      m.actions.map(([v, l]) => { const o = h('option', {value: v}, l); if (v === cur) o.selected = true; return o; }));
  }

  let scanning = false, scanLog = [];
  async function scan() {
    if (scanning) { scanning = false; render(); return; }
    scanning = true; scanLog = []; render();
    while (scanning && root.isConnected) {
      let r;
      try { r = await dotui.call('devices.learn', {id: m.id, seconds: 6}); } catch (e) { toast(e.message); break; }
      if (!scanning) break;
      if (r.code) {
        scanLog.unshift(`${r.new ? 'NEW · ' : ''}${r.label}  (${r.code} · via ${r.via})`);
        try { m = await dotui.call('devices.mouse', {id: m.id}); } catch (e) {}
        render();
        const row = root.querySelector(`[data-code="${r.code}"]`); row?.classList.add('flash'); setTimeout(() => row?.classList.remove('flash'), 1400);
      } else { scanLog.unshift('…waiting for a press. A button that never shows up here is handled inside the mouse itself.'); render(); }
    }
    scanning = false; render();
  }

  function mousePanel() {
    if (!m) return h('div', {class: 'empty'}, 'READING THE MOUSE');
    if (!m.present) return h('div', {class: 'empty'}, 'NOT PLUGGED IN');
    const active = Object.keys(m.map).length;
    const locked = m.interfaces.filter(i => !i.readable).length;
    const perm = locked ? h('div', {class: 'dev-perm'},
      h('p', {class: 'note'}, `This mouse has ${m.interfaces.length} connections to the computer; DOT-UI can read ${m.interfaces.length - locked}. Some buttons only arrive on the others, so give permission for all of them (only this mouse, asks for your password once).`),
      h('button', {onclick: () => dotui.call('devices.setup_permission', {id: m.id}).then(r => { m = r; render(); toast(r.readable ? 'Done. Scan the buttons now.' : 'Unplug the mouse and plug it back in, then try again.'); }).catch(e => toast(e.message))}, 'Give permission')) : null;
    const row = b => h('div', {class: 'item dev-btn', 'data-code': b.code},
      h('span', {class: 'tag ' + (m.map[b.code] ? 'advanced' : '')}, m.map[b.code] ? 'CHANGED' : b.source === 'scan' ? 'FOUND' : 'NORMAL'),
      h('div', {class: 'main'}, h('div', {class: 'title'}, b.label),
        h('div', {class: 'meta'}, `${b.code}${b.source === 'scan' ? ' · found by pressing' + (b.via ? ` · via ${b.via}` : '') : ' · reported by the mouse'}${m.scanned.includes(b.code) ? ' · tested' : ''}`)),
      h('div', {class: 'row', style: 'gap: 8px'},
        b.source === 'scan' ? h('button', {class: 'small', onclick: () => { const l = prompt('Name this button', b.label); if (l) dotui.call('devices.rename', {id: m.id, code: b.code, label: l}).then(r => { m = r; render(); }); }}, 'Name') : null,
        b.source === 'scan' ? h('button', {class: 'small', onclick: () => dotui.call('devices.forget', {id: m.id, code: b.code}).then(r => { m = r; render(); })}, 'Forget') : null,
        m.partly_readable && m.uinput ? actionSelect(b) : h('span', {class: 'dim'}, 'needs permission')));
    return [
      h('div', {class: 'gpu-grid'},
        h('div', {class: 'gpu-card'}, h('div', {class: 'row'}, h('span', {class: 'label bright'}, m.name), h('span', {class: 'spacer'}), h('span', {class: 'gpu-val num'}, `${m.buttons.length}`)),
          h('div', {class: 'gpu-rows'},
            h('div', {}, h('span', {class: 'dim'}, 'Reported by the mouse'), h('span', {class: 'num'}, `${m.reported}`)),
            h('div', {}, h('span', {class: 'dim'}, 'Found by pressing'), h('span', {class: 'num'}, `${m.found}`)),
            h('div', {}, h('span', {class: 'dim'}, 'Scroll wheel'), h('span', {}, m.wheel ? (m.hi_res_wheel ? 'Yes · high resolution' : 'Yes') : 'No')),
            h('div', {}, h('span', {class: 'dim'}, 'Remapping'), h('span', {}, active ? `${active} button${active > 1 ? 's' : ''} · ${m.service === 'active' ? 'running' : m.service}` : 'Off')))),
        h('div', {class: 'gpu-card'}, h('span', {class: 'label bright'}, 'CONNECTIONS'),
          h('div', {class: 'gpu-rows'}, m.interfaces.map(i => h('div', {}, h('span', {}, `${i.pointer ? 'Pointer' : 'Keys'} · ${i.node.replace('/dev/input/', '')}`), h('span', {class: i.readable ? '' : 'dim'}, i.readable ? 'readable' : 'locked')))),
          h('p', {class: 'note'}, 'Buttons can arrive on any of these. Scanning listens to all of them.'))),
      perm,
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'BUTTONS'), h('span', {class: 'spacer'}),
        h('button', {class: 'small' + (scanning ? ' on' : ''), disabled: !m.partly_readable, onclick: scan}, scanning ? 'STOP SCANNING' : 'Scan buttons'),
        h('button', {class: 'small', disabled: !active, onclick: () => dotui.call('devices.reset', {id: m.id}).then(r => { m = r; render(); toast('All buttons back to normal'); })}, 'Reset all')),
      scanning ? h('div', {class: 'dev-scan'}, h('p', {class: 'note'}, 'Press each button on the mouse, one at a time, including the ones on the sides and behind the wheel. Every new one is added below.'),
        scanLog.slice(0, 6).map(t => h('div', {class: 'num dim'}, t))) : null,
      h('div', {class: 'list'}, m.buttons.map(row)),
      h('p', {class: 'note'}, 'Remapped buttons work everywhere, including games. DOT-UI reads the mouse and passes everything on through a virtual mouse, except the buttons you changed. “Normal” for every button (or Reset all) hands the mouse back untouched. Keep one of left/right as a click.'),
    ];
  }

  function render() {
    if (!list) return;
    root.replaceChildren(...[
      h('header', {class: 'page'}, h('div', {}, h('h1', {}, 'Devices'), h('div', {class: 'label sub'}, `${list.filter(d => d.external).length} EXTERNAL · ${list.length} IN ALL`))),
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'CONNECTED')), deviceList(),
      sel && sel.kind === 'mouse' ? [h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'MOUSE')), mousePanel()]
        : sel ? h('p', {class: 'note'}, `${sel.name}: details for ${KIND[sel.kind]?.toLowerCase() || 'this device'}s come next. Mice are first.`) : null,
    ].flat(5).filter(Boolean));
  }

  return { mount(el) { root = el; list = null; m = null; root.replaceChildren(dotLoader(260, 'LOOKING FOR DEVICES').el); load(); } };
})();

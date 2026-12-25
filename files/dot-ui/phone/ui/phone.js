// dot-ui Phone — the page: keypad, recents, contacts, messages, the call screen and the setup guide.
// All phone work happens in the Phone service; this page only shows it and asks it to act.
'use strict';

/* ---------------------------------------------------------------- bridge */
const pending = new Map();
let seq = 0;
window.__phoneReply = m => { const p = pending.get(m.id); if (!p) return; pending.delete(m.id); m.ok ? p.res(m.data) : p.rej(new Error(m.error)); };
function call(method, params = {}) {
  return new Promise((res, rej) => {
    const id = ++seq; pending.set(id, {res, rej});
    window.webkit.messageHandlers.phone.postMessage(JSON.stringify({id, method, params}));
  });
}
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v; else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};
const icon = n => h('i', {class: `ic ic-${n}`});
function toast(text) {
  const t = $('#toast'); t.textContent = text; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 3600);
}
const digits = n => (n || '').replace(/\D/g, '').slice(-10);
const initials = s => (s || '#').replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '#';
function when(iso) {
  if (!iso) return '';
  const d = new Date(iso), now = new Date();
  const same = d.toDateString() === now.toDateString();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (same) return d.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'});
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], {day: 'numeric', month: 'short'});
}

/* ---------------------------------------------------------------- state */
const S = {state: null, tab: 'keypad', contacts: [], recents: [], threads: [], thread: null, filter: 'all', muted: false, pad: false};

async function refreshState() {
  try { S.state = await call('state'); } catch (e) { S.state = null; toast(e.message); }
  renderDevice(); renderCall(); renderPhones();
}
async function load(what) {
  try {
    if (what === 'contacts') { S.contacts = await call('contacts'); renderContacts(); }
    if (what === 'recents') { S.recents = await call('recents'); renderRecents(); }
    if (what === 'threads') { S.threads = await call('conversations'); renderThreads(); if (S.thread) openThread(S.thread, true); }
  } catch (e) { toast(e.message); }
}
const loadAll = () => Promise.all(['contacts', 'recents', 'threads'].map(load));

window.__phoneEvent = (kind, data) => {
  if (kind === 'state') { S.state = data; renderDevice(); renderCall(); renderPhones(); }
  else if (kind === 'call') { refreshState(); }
  else if (kind === 'call-ended') { refreshState(); load('recents'); }
  else if (kind === 'message') { load('threads'); }
  else if (kind === 'synced') { loadAll(); }
  else if (kind === 'cleared') { S.contacts = []; S.recents = []; S.threads = []; S.thread = null; S.newTo = null;
    $('#bubbles').innerHTML = ''; renderContacts(); renderRecents(); renderThreads(); }
};

/* ---------------------------------------------------------------- rail */
function renderDevice() {
  const st = S.state, p = st?.phone;
  const name = $('#dev-name'), sub = $('#dev-sub'), dot = $('#dev-dot');
  $('#b-connect').classList.add('hidden');
  if (!st) { name.textContent = 'Phone service'; sub.textContent = 'Not running'; dot.className = 'dot'; return; }
  if (st.bluetooth !== 'on') {
    name.textContent = st.bluetooth === 'none' ? 'No Bluetooth' : 'Bluetooth is off'; sub.textContent = 'See Setup'; dot.className = 'dot';
  } else if (!p) {
    name.textContent = 'No phone'; sub.textContent = 'Pair one in Setup'; dot.className = 'dot';
  } else {
    name.textContent = p.name;
    const bits = [p.connected ? (p.calls ? 'Connected' : 'Connected · calls starting') : 'Not connected'];
    if (p.battery != null) bits.push(`${p.battery}%`);
    sub.textContent = bits.join(' · ');
    dot.className = 'dot' + (p.connected ? ' on' : '');
    if (!p.connected) $('#b-connect').classList.remove('hidden');
  }
  const sy = st.sync || {};
  $('#b-sync').disabled = !!st.syncing || !(p && p.connected);
  $('#b-sync').textContent = st.syncing ? 'Syncing…' : 'Sync';
  const errs = ['contacts', 'recents', 'messages'].filter(k => (sy[k] || '').startsWith('error:'));
  $('#sync-info').textContent = st.syncing ? 'Contacts, recent calls and messages…'
    : errs.length ? errs.map(k => sy[k].slice(6)).join(' ')
    : sy.at ? `Synced ${when(sy.at)}` : '';
  const missed = (S.recents || []).filter(r => r.kind === 'missed' && (r.when || '') > (localStorage.seenMissed || '')).length;
  $('#badge-missed').textContent = missed; $('#badge-missed').classList.toggle('hidden', !missed || S.tab === 'recents');
  const unread = (S.threads || []).reduce((a, t) => a + (t.unread || 0), 0);
  $('#badge-msg').textContent = unread; $('#badge-msg').classList.toggle('hidden', !unread);
}

function setTab(t) {
  S.tab = t;
  $$('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $$('.tab-page').forEach(p => p.classList.toggle('hidden', p.id !== `tab-${t}`));
  if (t === 'recents') { localStorage.seenMissed = new Date().toISOString().slice(0, 19); renderDevice(); }
  if (t === 'keypad') $('#dial').focus();
  if (t === 'contacts') $('#search').focus();
}

/* ---------------------------------------------------------------- calls */
async function dial(number) {
  number = (number || '').trim();
  if (!number) return;
  try { await call('dial', {number}); } catch (e) { toast(e.message); }
}

const KEYS = [['1', ''], ['2', 'ABC'], ['3', 'DEF'], ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'], ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ'], ['*', ''], ['0', '+'], ['#', '']];
function buildKeys(box, onKey) {
  box.innerHTML = '';
  for (const [k, sub] of KEYS) box.append(h('button', {class: 'key', onclick: () => onKey(k)}, h('b', {}, k), h('small', {}, sub)));
}
function dialMatch() {
  const v = digits($('#dial').value);
  let m = '';
  if (v.length >= 3) {
    for (const c of S.contacts) for (const n of c.numbers) if (digits(n.number).includes(v)) { m = c.name; break; }
  }
  $('#dial-match').textContent = m;
}

let tick = 0;
function renderCall() {
  const calls = S.state?.calls || [];
  const order = ['incoming', 'waiting', 'active', 'dialing', 'alerting', 'held'];
  const c = calls.slice().sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))[0];
  $('#call').classList.toggle('hidden', !c);
  clearInterval(tick);
  if (!c) { S.pad = false; return; }
  const ringing = c.state === 'incoming' || c.state === 'waiting';
  $('#call').classList.toggle('ringing', ringing);
  $('#c-state').textContent = {incoming: 'Incoming call', waiting: 'Call waiting', dialing: 'Calling…', alerting: 'Ringing…',
    active: 'On call', held: 'On hold'}[c.state] || c.state;
  $('#c-name').textContent = c.name || c.number || 'Unknown';
  $('#c-num').textContent = c.name && c.name !== c.number ? c.number : '';
  $('#c-incoming').classList.toggle('hidden', !ringing);
  $('#c-active').classList.toggle('hidden', ringing);
  $('#c-mute').classList.toggle('on', !!S.state.muted);
  $('#c-keys').classList.toggle('hidden', !S.pad);
  $('#call').dataset.path = c.path;
  const t = () => {
    if (c.state !== 'active') { $('#c-time').textContent = ''; return; }
    const s = Math.max(0, Math.floor(Date.now() / 1000 - c.since));
    $('#c-time').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  t(); tick = setInterval(t, 1000);
}

/* ---------------------------------------------------------------- recents */
function renderRecents() {
  const box = $('#recents'); box.innerHTML = '';
  const list = S.recents.filter(r => S.filter === 'all' || r.kind === 'missed');
  if (!list.length) { box.append(h('div', {class: 'empty'}, S.recents.length ? 'No missed calls.' : 'Recent calls appear here after the phone syncs.')); return; }
  for (const r of list) {
    const missed = r.kind === 'missed';
    box.append(h('div', {class: 'row' + (missed ? ' missed' : '')},
      h('div', {class: 'avatar'}, initials(r.name !== r.number ? r.name : '#')),
      h('div', {class: 'who'}, h('div', {class: 'nm'}, r.name || r.number || 'Unknown'),
        h('div', {class: 'sub'}, h('i', {class: `ic kind ic-${r.kind === 'dialed' ? 'out' : 'in'}`}), ' ',
          {missed: 'Missed', received: 'Incoming', dialed: 'Outgoing'}[r.kind] || 'Call', r.name !== r.number ? ` · ${r.number}` : '')),
      h('div', {class: 'acts'},
        h('button', {class: 'small', title: 'Message', onclick: () => startMessage(r.number, r.name)}, icon('messages')),
        h('button', {class: 'small', title: 'Call', onclick: () => dial(r.number)}, icon('call'))),
      h('div', {class: 'when'}, when(r.when))));
  }
}

/* ---------------------------------------------------------------- contacts */
function renderContacts() {
  const box = $('#contacts'); box.innerHTML = '';
  const q = $('#search').value.trim().toLowerCase(), qd = digits(q);
  const list = S.contacts.filter(c => !q || c.name.toLowerCase().includes(q) || (qd.length >= 3 && c.numbers.some(n => digits(n.number).includes(qd))));
  if (!list.length) { box.append(h('div', {class: 'empty'}, S.contacts.length ? 'No match.' : 'Contacts appear here after the phone syncs.\nOn iPhone, turn on Sync Contacts first (see Setup).')); return; }
  let letter = '';
  for (const c of list) {
    const L = (c.name[0] || '#').toUpperCase();
    if (L !== letter && !q) { letter = L; box.append(h('div', {class: 'letter'}, L)); }
    const n = c.numbers[0]?.number || '';
    box.append(h('div', {class: 'row'},
      h('div', {class: 'avatar'}, initials(c.name)),
      h('div', {class: 'who'}, h('div', {class: 'nm'}, c.name),
        h('div', {class: 'sub'}, c.numbers.map(x => `${x.number}${c.numbers.length > 1 ? ` (${x.type})` : ''}`).join(' · '))),
      h('div', {class: 'acts'},
        h('button', {class: 'small', title: 'Message', onclick: () => startMessage(n, c.name)}, icon('messages')),
        h('button', {class: 'small', title: 'Call', onclick: () => dial(n)}, icon('call')))));
  }
}

/* ---------------------------------------------------------------- messages */
function renderThreads() {
  const box = $('#threads'); box.innerHTML = '';
  if (!S.threads.length) { box.append(h('div', {class: 'empty'}, 'Messages appear here after the phone syncs.')); }
  for (const t of S.threads) {
    box.append(h('div', {class: 'row' + (t.unread ? ' unread' : '') + (S.thread === t.key ? ' sel' : ''), onclick: () => openThread(t.key)},
      h('div', {class: 'avatar'}, initials(t.name !== t.number ? t.name : '#')),
      h('div', {class: 'who'}, h('div', {class: 'nm'}, t.name || t.number), h('div', {class: 'sub'}, (t.dir === 'out' ? 'You: ' : '') + (t.last || ''))),
      h('div', {class: 'when'}, when(t.when))));
  }
  renderDevice();
}

async function openThread(key, quiet = false) {
  S.thread = key;
  const t = S.threads.find(x => x.key === key) || S.newTo;
  $('#to').classList.add('hidden');
  $('#t-name').textContent = t ? (t.name || t.number) : key;
  $('#t-num').textContent = t && t.name !== t.number ? t.number : '';
  $('#t-call').classList.toggle('hidden', !t);
  $('#text').disabled = $('#b-send').disabled = !t;
  if (!quiet) renderThreads();
  let msgs = [];
  try { msgs = await call('thread', {key}); } catch (e) { toast(e.message); }
  const box = $('#bubbles'); box.innerHTML = '';
  let day = '';
  for (const m of msgs) {
    const d = (m.when || '').slice(0, 10);
    if (d && d !== day) { day = d; box.append(h('div', {class: 'day label'}, new Date(m.when).toLocaleDateString([], {weekday: 'short', day: 'numeric', month: 'short'}))); }
    box.append(h('div', {class: `bubble ${m.dir}`}, m.text, h('span', {class: 't'}, (m.when || '').slice(11, 16))));
  }
  box.scrollTop = box.scrollHeight;
  if (!quiet) $('#text').focus();
}

function startMessage(number, name) {
  setTab('messages');
  const key = digits(number) || number;
  if (!S.threads.find(t => t.key === key)) S.newTo = {key, number, name: name || number};
  openThread(key);
}

function newMessage() {
  S.thread = null; S.newTo = null;
  $('#t-name').textContent = 'New message'; $('#t-num').textContent = '';
  $('#t-call').classList.add('hidden'); $('#bubbles').innerHTML = '';
  $('#to').classList.remove('hidden'); $('#to').value = ''; $('#to').focus();
  $('#text').disabled = $('#b-send').disabled = true;
  renderThreads();
}

function resolveTo(v) {
  v = v.trim();
  if (!v) return null;
  const c = S.contacts.find(x => x.name.toLowerCase() === v.toLowerCase()) || S.contacts.find(x => x.name.toLowerCase().startsWith(v.toLowerCase()));
  if (c && c.numbers[0]) return {key: digits(c.numbers[0].number), number: c.numbers[0].number, name: c.name};
  if (/^[+\d][\d\s()\-.]{2,}$/.test(v)) return {key: digits(v) || v, number: v, name: v};
  return null;
}

async function send() {
  const text = $('#text').value.trim();
  const t = S.threads.find(x => x.key === S.thread) || S.newTo;
  if (!text || !t) return;
  $('#b-send').disabled = true; $('#msg-note').textContent = 'Sending through your phone…';
  try {
    await call('send', {number: t.number, text});
    $('#text').value = ''; $('#msg-note').textContent = '';
    S.newTo = null;
    await load('threads'); openThread(digits(t.number) || t.number);
  } catch (e) { $('#msg-note').textContent = e.message; }
  $('#b-send').disabled = false;
}

/* ---------------------------------------------------------------- setup */
function renderPhones() {
  const box = $('#phones'); box.innerHTML = '';
  const st = S.state;
  $('#b-bt').classList.toggle('hidden', !st || st.bluetooth !== 'off');
  const ps = st?.phones || [];
  if (!ps.length) { box.append(h('div', {class: 'tiny dim'}, 'None yet. Pair your phone in Bluetooth settings (step 2).')); return; }
  for (const p of ps) {
    box.append(h('div', {class: 'row'},
      h('span', {class: 'dot' + (p.connected ? ' on' : '')}),
      h('div', {class: 'who'}, h('div', {class: 'nm'}, p.name || p.address), h('div', {class: 'sub'}, p.connected ? 'Connected' : 'Not connected')),
      p.chosen ? h('div', {class: 'label bright'}, 'In use')
        : h('button', {class: 'small', onclick: async () => { await call('choose', {address: p.address}); refreshState(); loadAll(); }}, 'Use this phone'),
      !p.connected ? h('button', {class: 'small ghost', onclick: () => call('connect', {address: p.address}).catch(e => toast(e.message))}, 'Connect') : null,
      h('button', {class: 'small danger-line', title: 'Unpair this phone from this computer', onclick: () => askRemove(p)}, 'Remove')));
  }
}
function askRemove(p) {                    // unpair, not just disconnect: using it again needs pairing again
  const name = p.name || p.address;
  const ov = h('div', {class: 'confirm'});
  const close = () => ov.remove();
  const go = h('button', {class: 'small danger', onclick: async () => {
    go.disabled = true; go.textContent = 'Removing…';
    try {
      await call('remove', {address: p.address});
      close(); toast(`${name} removed. To use it again, pair it again (step 2).`);
      refreshState(); loadAll();
    } catch (e) { close(); toast(e.message); }
  }}, 'Remove');
  ov.append(h('div', {class: 'confirm-card'},
    h('div', {class: 'label bright'}, 'Remove phone'),
    h('h2', {}, `Remove ${name}?`),
    h('p', {class: 'dim'}, 'This unpairs the phone from this computer, not just disconnects it. It will not reconnect by itself: to use it again, pair it again in Settings › Bluetooth.'),
    h('p', {class: 'dim'}, 'Anything synced from it (contacts, recent calls, messages) is erased now. On the phone you can also remove this computer from its Bluetooth list.'),
    h('div', {class: 'confirm-foot'}, h('button', {class: 'small ghost', onclick: close}, 'Cancel'), go)));
  ov.addEventListener('click', e => { if (e.target === ov) close(); });
  document.body.append(ov);
  go.focus();
}

/* ---------------------------------------------------------------- wiring */
async function init() {
  try {
    const c = await call('theme');
    const r = document.documentElement.style;
    if (c.bright) r.setProperty('--acc', c.bright);
    if (c.fill) r.setProperty('--fill', c.fill);
    if (c.onFill) r.setProperty('--onfill', c.onFill);
  } catch {}
  $$('.tab').forEach(b => b.addEventListener('click', () => setTab(b.dataset.tab)));
  buildKeys($('#keys'), k => { $('#dial').value += k; dialMatch(); });
  buildKeys($('#c-keys'), k => call('tones', {keys: k}).catch(e => toast(e.message)));
  $('#dial').addEventListener('input', () => { $('#dial').value = $('#dial').value.replace(/[^\d+*#]/g, ''); dialMatch(); });
  $('#dial').addEventListener('keydown', e => { if (e.key === 'Enter') dial($('#dial').value); });
  $('#b-call').addEventListener('click', () => dial($('#dial').value));
  $('#b-back').addEventListener('click', () => { $('#dial').value = $('#dial').value.slice(0, -1); dialMatch(); });
  $$('.seg button').forEach(b => b.addEventListener('click', () => {
    S.filter = b.dataset.f; $$('.seg button').forEach(x => x.classList.toggle('on', x === b)); renderRecents(); }));
  $('#search').addEventListener('input', renderContacts);
  $('#b-new').addEventListener('click', newMessage);
  $('#to').addEventListener('keydown', e => {
    if (e.key !== 'Enter') return;
    const t = resolveTo($('#to').value);
    if (!t) { toast('Type a contact name or a number'); return; }
    S.newTo = t; openThread(t.key);
  });
  $('#t-call').addEventListener('click', () => { const t = S.threads.find(x => x.key === S.thread) || S.newTo; if (t) dial(t.number); });
  $('#text').addEventListener('input', () => { const t = $('#text'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; });
  $('#text').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  $('#b-send').addEventListener('click', send);
  $('#b-sync').addEventListener('click', () => call('sync').then(loadAll).catch(e => toast(e.message)));
  $('#b-connect').addEventListener('click', () => call('connect').catch(e => toast(e.message)));
  $('#b-bt').addEventListener('click', () => call('power', {on: true}).then(refreshState).catch(e => toast(e.message)));
  $('#b-settings').addEventListener('click', () => call('bluetooth_settings'));
  $('#c-answer').addEventListener('click', () => call('answer', {path: $('#call').dataset.path}).catch(e => toast(e.message)));
  $('#c-decline').addEventListener('click', () => call('hangup', {path: $('#call').dataset.path}).catch(e => toast(e.message)));
  $('#c-end').addEventListener('click', () => call('hangup', {path: $('#call').dataset.path}).catch(e => toast(e.message)));
  $('#c-mute').addEventListener('click', () => call('mute', {on: !S.state?.muted}).catch(e => toast(e.message)));
  $('#c-pad').addEventListener('click', () => { S.pad = !S.pad; renderCall(); });
  document.addEventListener('keydown', e => {
    if (S.tab === 'keypad' && document.activeElement !== $('#dial') && /^[\d*#+]$/.test(e.key)) { $('#dial').value += e.key; dialMatch(); }
  });
  await refreshState();
  await loadAll();
  const st = S.state;
  if (st && (st.bluetooth !== 'on' || !st.phone)) setTab('setup'); else setTab('keypad');
}
init();

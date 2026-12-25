// Lumi for LibreOffice — the panel page. Talks to lumi_office.py (and through the shell to Lumi's daemon).
'use strict';
const $ = s => document.querySelector(s);
const post = o => window.webkit.messageHandlers.lumi.postMessage(JSON.stringify(o));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));

const S = {app: 'calc', doc: '', model: 'off', docs: {}, mode: localStorage.getItem('lumi.mode') || 'good',
  brain: localStorage.getItem('lumi.brain') || 'gpt-oss', brains: [['gpt-oss', 'GPT-OSS 20B']]};
let nid = 0;
const owner = {};                         // request id -> doc key
const key = () => `${S.app}:${S.doc}`;
const D = (k = key()) => (S.docs[k] ??= {app: S.app, doc: S.doc, items: [], history: [], busy: null, status: '', studio: null, task: 'chat'});
const picReq = {};                       // request id -> Pictures card
const TASKS = [['chat', 'CHAT', 'write'], ['design', 'DESIGN', 'design'], ['pictures', 'PICTURES', 'image']];
const ROLE_FALLBACK = {write: 'GPT-OSS', chat: 'GPT-OSS', design: 'Qwen3-VL', image: 'FLUX'};
function rn(job) {                        // the model doing a job, as chosen in dot-ui › Lumi › Models (short name)
  const r = (S.roles || {})[job];
  const n = r && r.name ? r.name : ROLE_FALLBACK[job] || 'the model';
  return n.replace(/[-_ ]?(Q\d\w*|MXFP4|F16|BF16)$/i, '').replace(/\s+\d+x[\d.]+B$/, '');
}
const PIC_SHAPES = [['16:9', 'WIDE'], ['4:3', '4:3'], ['1:1', 'SQUARE']];

const SUGG = {
  calc: [['Analyse this data:', 'what stands out?'], ['Make a report', 'of this data with formulas and charts'],
         ['Clean the data', 'spaces, numbers stored as text, duplicates'], ['Create a table', 'to track my budget with totals']],
  writer: [['Write a report', 'with sections and pictures'], ['Draft a letter', 'formal, one page'],
           ['Write an article', 'about a topic you name']],
  impress: [['Make a presentation', 'about a topic, with pictures'], ['Pitch deck', 'for a new product'],
            ['Lesson slides', 'for a class']],
  design: ['Design this document', 'style, sizes, pictures · vision model'],
};
const TOOLS = [['expand', 'Expand'], ['improve', 'Improve'], ['shorter', 'Shorter'], ['grammar', 'Grammar']];
const TONES = ['Formal', 'Friendly', 'Confident', 'Simple', 'Persuasive'];
const EDIT = /\b(expand|elaborate|develop|improve|rewrite|rephrase|reword|shorten|shorter|longer|grammar|spelling|tone|formal|friendly|casual|simplify|simpler|polish|proofread|fix)\b/i;
const APPNAME = {calc: 'Calc', writer: 'Writer', impress: 'Impress'};
const PALE = {green: '#C8E6C9', red: '#F8C4C4', yellow: '#FFF1B8', blue: '#C9DDF8', orange: '#FFD8B0', grey: '#E3E3E3',
  gray: '#E3E3E3', purple: '#E1D2F5', pink: '#F9D0E3', teal: '#C4ECE7', black: '#111111', white: '#FFFFFF'};
const SERIES = ['#D71921', '#9a9a9a', '#f2f2f2', '#5a5a5a', '#ffb3b6', '#3fbf6a'];

/* ---------------------------------------------------------------- messages from the shell */
window.lumiIn = m => {
  if (m.type === 'show') {
    S.app = m.app || S.app;
    S.doc = m.doc || '';
    document.body.className = m.dark === false ? 'light' : 'dark';
    $('#chip').textContent = (APPNAME[S.app] || S.app).toUpperCase();
    $('#doc').textContent = S.doc;
    $('#input').placeholder = `Ask Lumi in ${APPNAME[S.app] || 'LibreOffice'}…`;
    $('#pic').classList.toggle('hidden', S.app !== 'calc');
    render();
    askBrains();
    setTimeout(() => $('#input').focus(), 60);
  } else if (m.type === 'theme') {
    document.body.className = m.dark === false ? 'light' : 'dark';
  } else if (m.type === 'state') {
    S.model = m.state;
    const bar = $('#model');
    bar.classList.toggle('hidden', !(m.state === 'loading' || m.state === 'sleeping' || m.state === 'paused'));
    bar.querySelector('span').textContent = m.text || (m.state === 'loading' ? `Waking ${rn('write')}…` : '');
    bar.querySelector('i').style.width = `${Math.round((m.progress ?? 0) * 100)}%`;
  } else if (m.type === 'lumi') {
    onEvent(m.ev);
  } else if (m.type === 'click') {          // used by the headless tests to press a button
    const el = [...document.querySelectorAll(m.sel)][m.n ?? 0];
    el?.scrollIntoView({block: 'center'});
    el?.click();
    if (el && /^(TEXTAREA|INPUT)$/.test(el.tagName))
      el.focus();
  } else if (m.type === 'scroll') {
    $('#thread').scrollTop = m.top ?? $('#thread').scrollHeight;
  } else if (m.type === 'choose') {         // headless tests: pick an option in a menu (e.g. the model)
    const el = $(m.sel);
    if (el) {
      el.value = m.value;
      el.dispatchEvent(new Event('change'));
    }
  } else if (m.type === 'picture') {        // a picture handed over by the shell (as if pasted): {name, data: data URL}
    fetch(m.data).then(r => r.blob()).then(b => scanImage(new File([b], m.name || 'picture.png', {type: b.type})));
  }
};

/* ---------------------------------------------------------------- talking to Lumi */
function request(op, extra, label) {
  const id = `of${Date.now().toString(36)}${++nid}`;
  owner[id] = key();
  const d = D();
  d.busy = id;
  d.status = label || 'Thinking…';
  post({type: 'send', msg: {cmd: 'office', op, id, mode: S.mode, brain: S.brain, ...extra}});
  render();
  return id;
}

function ask(text) {
  text = text.trim();
  const d = D();
  if (!text || d.busy)
    return;
  if (S.app !== 'calc' && d.task === 'pictures') {            // FLUX alone: the user's words are the picture prompt
    d.items.push({t: 'user', text});
    const it = {t: 'pics', prompt: text, n: d.picN || 1, aspect: d.picAspect || (S.app === 'impress' ? '16:9' : '4:3'), pics: {}, order: []};
    d.items.push(it);
    picReq[request('pictures', {app: S.app, doc: S.doc, prompt: text, n: it.n, aspect: it.aspect, key: 'q'},
      `Making the picture with ${rn('image')}…`)] = it;
    return;
  }
  if (S.app !== 'calc' && d.task === 'design') {              // Qwen3-VL alone: the words describe the look
    d.items.push({t: 'user', text});
    const it = designItem(d);
    it.ds.style = 'custom';
    it.ds.custom = text;
    it.ds.res = null;
    dsReq[request('design', {app: S.app, doc: d.doc || S.doc, style: 'custom', custom: text, dmode: it.ds.mode, passes: it.ds.passes},
      `Designing with ${rn('design')}…`)] = it.ds;
    return;
  }
  d.items.push({t: 'user', text});
  const st = d.studio, sel = st?.lastSel;
  if (st && st.step === 1 && sel && sel.e > sel.s && EDIT.test(text)) {     // text selected in a section box: change only that
    const body = partText(st, sel.part);
    request('rewrite', {job: 'instruct', text: body.slice(sel.s, sel.e), ask: text, ref: {...sel}}, 'Rewriting the selection…');
    st.lastSel = null;
    d.history.push({role: 'user', content: text});
    return;
  }
  request('chat', {app: S.app, doc: S.doc, text, history: d.history.slice(-8),
    ...(st && S.app !== 'calc' ? {draft: st.draft} : {})});
  d.history.push({role: 'user', content: text});
}

function onEvent(ev) {
  const k = ev.id === '*' ? key() : owner[ev.id];        // '*': from the shell (e.g. the model did not start)
  if (!k)
    return;
  const d = S.docs[k] ?? D(k);
  if (ev.id === '*') {
    d.busy = null;
    d.status = '';
  }
  const st = d.studio;
  switch (ev.kind) {
  case 'status':
    d.status = ev.text;
    break;
  case 'draft':
    if (st) {                 // a follow-up: the same draft, revised (pictures and choices stay)
      const n = (ev.draft.sections || ev.draft.slides).length;
      st.draft = ev.draft;
      st.step = 1;
      st.done = null;
      st.sugg = null;
      st.rev = (st.rev || 1) + 1;
      d.items = d.items.filter(x => x.t !== 'studio');
      d.items.push({t: 'lumi', text: `Revised the draft (version ${st.rev}, ${n} ${st.app === 'impress' ? 'slides' : 'sections'}). Nothing in the document changed yet.`});
      d.items.push({t: 'studio'});
    } else {
      d.studio = {app: ev.app, step: 1, draft: ev.draft, plan: [], pics: {}, theme: '',
        exp: {pdf: false, native: false}, done: null, rev: 1};
      d.items.push({t: 'studio'});
    }
    d.history.push({role: 'assistant', content: `(Drafted "${ev.draft.title}" for review.)`});
    break;
  case 'rewrite':
    if (!ev.ok)
      d.items.push({t: 'err', text: ev.text});
    else if (ev.ref?.doc)
      d.items.push({t: 'rewrite', old: ev.old, text: ev.text, state: 'open'});
    else if (st && ev.ref)
      st.sugg = {...ev.ref, old: ev.old, text: ev.text};
    break;
  case 'newdoc':
    d.doc = ev.doc;
    break;
  case 'plan':
    if (st) {
      st.plan = ev.items.map((it, i) => ({...it, key: `p${it.part}-${i}`}));
      st.step = 2;
    }
    break;
  case 'image':
    if (picReq[ev.id]) {
      const it = picReq[ev.id];
      const p = it.pics[ev.key] ??= {};
      if (!it.order.includes(ev.key))
        it.order.push(ev.key);
      Object.assign(p, {state: ev.state, n: ev.n, total: ev.total, err: ev.text});
      if (ev.state === 'ready')
        p.path = ev.path;
      break;
    }
    if (st) {
      const p = st.pics[ev.key] ??= {};
      Object.assign(p, {state: ev.state, n: ev.n, total: ev.total});
      if (ev.state === 'making')
        p.t0 = Date.now();
      if (ev.state === 'ready') {
        p.versions ??= [];               // every picture made is kept: ‹ › goes back to an earlier one
        if (!p.versions.includes(ev.path))
          p.versions.push(ev.path);
        p.vi = p.versions.length - 1;
        p.path = ev.path;
        p.use = true;
        p.secs = ev.secs;
      }
      if (ev.state === 'failed')
        p.err = ev.text;
    }
    break;
  case 'images_done':
    if (picReq[ev.id])
      picReq[ev.id].made = true;
    else if (st)
      st.making = false;
    if (ev.model === false)
      d.items.push({t: 'err', text: `${rn('write')} did not wake again. Press F5 twice to restart it.`});
    break;
  case 'proposal':
    d.items.push({t: 'proposal', ops: ev.ops, text: ev.text, state: 'open'});
    d.history.push({role: 'assistant', content: ev.text});
    break;
  case 'applied': {
    for (const it of d.items.filter(x => x.t === 'pics'))
      for (const p of Object.values(it.pics))
        if (p.apply === ev.id) {
          p.inserted = ev.ok;
          p.err = ev.ok ? '' : ev.text;
        }
    const p = d.items.find(i => i.t === 'proposal' && i.apply === ev.id);
    if (p) {
      p.state = ev.ok ? 'inserted' : 'failed';
      p.checks = (ev.steps || []).flatMap(x => String(x).split('\n')).filter(x => x.startsWith('Checked:')).map(x => x.slice(9));
    }
    const rw = d.items.find(x => x.t === 'rewrite' && x.apply === ev.id);
    if (rw) {
      rw.state = ev.ok ? 'replaced' : 'open';
      if (ev.ok)
        break;
    }
    d.items.push({t: ev.ok ? 'lumi' : 'err', text: ev.text});
    break;
  }
  case 'assembled':
    if (st) {
      st.done = ev;
      if (ev.ok)
        st.assembled = true;
    }
    break;
  case 'theme_brief': {
    const t = thReq[ev.id];
    if (t)
      t.brief = ev.brief;
    break;
  }
  case 'theme_page': {
    const t = thReq[ev.id];
    if (t) {
      const p = t.pages[ev.page] ??= {};
      Object.assign(p, {state: ev.state, err: ev.text, stamp: Date.now()});
      if (ev.state === 'ready')
        p.path = ev.path;
    }
    break;
  }
  case 'theme_kit': {
    const t = thReq[ev.id];
    if (t) {
      t.making = false;
      if (ev.kit) {
        t.kit = ev.kit;
        t.pick = ev.kit.slug;
        t.err = '';
        if (t.saved)
          t.saved = [ev.kit, ...t.saved.filter(x => x.slug !== ev.kit.slug)];
        const ds = t.ref ? dsOf(t.ref) : null;
        if (ds) {
          ds.kit = {slug: ev.kit.slug, name: ev.kit.name};
          ds.style = 'kit:' + ev.kit.slug;
        }
      } else
        t.err = ev.stopped ? 'Stopped before a page was drawn.' : `${rn('image')} could not draw the pages. Try again.`;
    }
    break;
  }
  case 'theme_saved': {
    const t = thReq[ev.id];
    if (t)
      t.saved = ev.list;
    break;
  }
  case 'designed': {
    const ds = dsReq[ev.id];
    if (ds) {
      ds.res = ev;
      ds.ticks = {};
    }
    break;
  }
  case 'design_reverted': {
    const ds = dsReq[ev.id];
    if (ds?.res) {
      if (ev.groups === 'all')
        ds.res.undone = true;
      else {
        ds.res.changes = ds.res.changes.filter(c => !ev.groups.includes(c.group));
        ds.ticks = {};
      }
    }
    break;
  }
  case 'exported': {
    const ds = dsReq[ev.id];
    if (ds)
      ds.exported = ev;
    break;
  }
  case 'brains':
    S.brains = ev.list || S.brains;
    S.brain = ev.current || S.brain;
    S.roles = ev.roles || S.roles;
    localStorage.setItem('lumi.brain', S.brain);
    paintOpts();
    render();
    break;
  case 'error':
    d.items.push({t: 'err', text: ev.text});
    if (st)
      st.making = false;
    break;
  case 'done':
    if (d.busy === ev.id)
      d.busy = null;
    d.status = '';
    if (ev.text) {
      d.items.push({t: 'lumi', text: ev.text});
      if (!d.items.some(i => i.t === 'proposal' && i.state === 'open'))
        d.history.push({role: 'assistant', content: ev.text});
    }
    break;
  }
  if (k === key())
    render();
}

/* ---------------------------------------------------------------- rendering */
function render() {
  const d = D();
  const th = $('#thread');
  const keepScroll = th.scrollHeight - th.scrollTop - th.clientHeight < 40;
  let h = '';
  if (!d.items.length) {
    h += `<div class="hello"><h1>HELLO</h1><p>What should we make in ${APPNAME[S.app]}?</p><div class="sugg">` +
      SUGG[S.app].map(([a, b]) => `<button data-s="${esc(a + ' ' + b)}"><b>${esc(a)}</b><span>${esc(b)}</span></button>`).join('') +
      (S.app === 'calc' ? '<button data-a="scan"><b>Scan a table</b><span>from a photo or picture → a real sheet</span></button>'
        : `<button data-a="design-card"><b>${SUGG.design[0]}</b><span>${SUGG.design[1]}</span></button>`) +
      '</div></div>';
  }
  d.items.forEach((it, i) => {
    if (it.t === 'user')
      h += `<div class="msg user">${it.img ? `<img class="shot" src="${it.img}" alt="">` : ''}${esc(it.text)}</div>`;
    else if (it.t === 'lumi')
      h += `<div class="msg lumi">${esc(it.text)}</div>`;
    else if (it.t === 'err')
      h += `<div class="msg lumi err">${esc(it.text)}</div>`;
    else if (it.t === 'proposal')
      h += proposalCard(it, i);
    else if (it.t === 'rewrite')
      h += rewriteCard(it, i);
    else if (it.t === 'design')
      h += designCard(it, i, !!d.busy);
    else if (it.t === 'pics')
      h += picsCard(it, i, !!d.busy);
    else if (it.t === 'studio' && d.studio && i === d.items.findLastIndex(x => x.t === 'studio'))
      h += studioCard(d.studio, d);
  });
  if (d.busy)
    h += `<div class="status"><span class="pulse"></span>${esc(d.status || 'Working…')}</div>`;
  th.innerHTML = h;
  const bar = $('#seltools');
  bar.classList.toggle('hidden', S.app !== 'writer');
  bar.innerHTML = '<span class="k">SELECTION</span>' + toolChips('sel-tool', '', !!d.busy);
  bar.classList.toggle('hidden', S.app !== 'writer' || d.task !== 'chat');
  const tb = $('#tasks');
  tb.classList.toggle('hidden', S.app === 'calc');
  $('#ask .opts').classList.toggle('hidden', S.app !== 'calc' && d.task !== 'chat');   // answer mode + model: chat only
  if (S.app !== 'calc') {
    let th2 = '<span class="seg">' + TASKS.map(([k, n, m]) =>
      `<button class="${d.task === k ? 'on' : ''}" data-a="task" data-v="${k}" ${d.busy ? 'disabled' : ''}>${n}<small>${esc(rn(m).toUpperCase())}</small></button>`).join('') + '</span>';
    if (d.task === 'pictures')
      th2 += '<div class="sub"><span class="k">HOW MANY</span><span class="seg">' + [1, 2, 3].map(n =>
        `<button class="${(d.picN || 1) === n ? 'on' : ''}" data-a="picn" data-v="${n}">${n}</button>`).join('') + '</span>' +
        '<span class="k">SHAPE</span><span class="seg">' + PIC_SHAPES.map(([k, n]) =>
        `<button class="${(d.picAspect || (S.app === 'impress' ? '16:9' : '4:3')) === k ? 'on' : ''}" data-a="picshape" data-v="${k}">${n}</button>`).join('') + '</span></div>';
    tb.innerHTML = th2;
  }
  $('#input').placeholder = S.app === 'calc' || d.task === 'chat' ? `Ask Lumi in ${APPNAME[S.app] || 'LibreOffice'}…`
    : d.task === 'design' ? 'Describe a look (optional), e.g. warm café colours · or pick a style in the card'
    : 'Describe the picture, e.g. a cosy café counter at sunrise, editorial photo';
  $('#brainname').textContent = S.app === 'calc' || d.task === 'chat' ? rn('write')
    : d.task === 'design' ? rn('design') : rn('image');
  if (keepScroll)
    th.scrollTop = th.scrollHeight;
  const send = $('#send');
  send.classList.toggle('stop', !!d.busy);
  send.innerHTML = d.busy ? '<svg viewBox="0 0 16 16"><rect x="4.5" y="4.5" width="7" height="7" rx="1.5" fill="currentColor"/></svg>'
    : '<svg viewBox="0 0 16 16"><path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" /></svg>';
}

/* ----- Calc preview ----- */
function cellRef(r) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(String(r).trim());
  if (!m)
    return null;
  let c = 0;
  for (const ch of m[1].toUpperCase())
    c = c * 26 + ch.charCodeAt(0) - 64;
  return [c - 1, +m[2] - 1];
}
function rangeRef(r) {
  const p = String(r).replace(/\$/g, '').split(':');
  const a = cellRef(p[0]), b = cellRef(p[p.length - 1]);
  return a && b ? [a, b] : null;
}
const inRange = (rr, c, r) => rr && c >= rr[0][0] && c <= rr[1][0] && r >= rr[0][1] && r <= rr[1][1];

function proposalCard(p, i) {
  const ops = p.ops;
  const writes = ops.filter(o => o.tool === 'calc_write');
  const rules = ops.filter(o => o.tool === 'calc_color_rules').map(o => ({rr: rangeRef(o.args.range), rules: o.args.rules || []}));
  const drops = ops.filter(o => o.tool === 'calc_dropdown').map(o => rangeRef(o.args.range));
  let h = `<div class="card"><span class="tag">PREVIEW</span>` +
    `<div class="sec">UNDERSTOOD</div><h2>${esc(p.text || 'Here is the preview.')}</h2>` +
    '<div class="sec">HOW</div><ul class="how">' + ops.map(o => `<li${o.warn ? ' class="warn"' : ''}><b>${esc(o.label)}</b>` +
      (o.how ? `<code>${esc(o.how)}</code>` : '') + '</li>').join('') + '</ul><div class="sec">RESULT</div>';
  for (const w of writes.slice(0, 2)) {
    const st = cellRef(w.args.start || 'A1') || [0, 0];
    const rows = (w.args.rows || []).map(r => Array.isArray(r) ? r : [r]);
    h += '<div class="sheet"><table>';
    rows.slice(0, 9).forEach((row, y) => {
      h += '<tr>' + row.map((v, x) => {
        const c = st[0] + x, r = st[1] + y;
        const num = typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(String(v));
        let txt = esc(typeof v === 'string' && v.startsWith('=') ? v : v);
        for (const rl of rules) {
          if (!inRange(rl.rr, c, r))
            continue;
          const hit = rl.rules.find(q => String(q.value).toLowerCase() === String(v).toLowerCase());
          if (hit) {
            const col = PALE[String(hit.color).toLowerCase()] || hit.color;
            txt = `<span class="pill" style="background:${esc(col)}">${txt}</span>`;
          }
        }
        if (drops.some(dr => inRange(dr, c, r)))
          txt = `<span class="dd">${txt}</span>`;
        return y === 0 ? `<th>${txt}</th>` : `<td class="${num ? 'n' : ''}">${txt}</td>`;
      }).join('') + '</tr>';
    });
    h += '</table></div>';
    if (rows.length > 9)
      h += `<div class="more">+ ${rows.length - 9} more rows</div>`;
  }
  for (const o of ops.filter(o => o.preview))     // data tools: real numbers worked out over every row
    h += dataPreview(o.preview);
  for (const c of ops.filter(o => o.tool === 'calc_chart'))
    h += `<div class="chart"><div class="t">${esc(c.args.title || 'Chart')}</div>${chartSvg(c.args.type || 'column', c.data)}</div>`;
  if (p.state === 'open')
    h += `<div class="row"><button class="btn" data-a="close" data-i="${i}">Close</button><button class="btn main" data-a="insert" data-i="${i}">Insert</button></div>`;
  else
    h += `<div class="gate ${p.state === 'inserted' ? 'ok' : ''}"><b>${p.state === 'inserted' ? 'Inserted into the sheet' : p.state === 'closed' ? 'Closed · nothing was changed' : p.state === 'inserting' ? 'Inserting…' : 'Insert failed'}</b>${p.state === 'inserted' ? 'Ctrl+Z in Calc undoes it.' : ''}</div>` +
      (p.checks && p.checks.length ? '<div class="sec">CHECKED</div><ul class="checks">' + p.checks.map(c => `<li>${esc(c)}</li>`).join('') + '</ul>' : '');
  return h + '</div>';
}

function dataPreview(pv) {
  let h = '';
  if (pv.summary)
    h += `<div class="pv-sum">${esc(pv.summary)}</div>`;
  if (pv.kpis && pv.kpis.length)
    h += '<div class="kpis">' + pv.kpis.map(k => `<div><b>${esc(k.value)}</b><span>${esc(k.label)}</span></div>`).join('') + '</div>';
  for (const t of pv.tables || []) {
    const rows = t.rows || [];
    const marks = new Set((t.marks || []).map(([r, c]) => `${r},${c}`));
    h += `<div class="pv-t">${esc(t.title || '')}</div><div class="sheet"><table>` + rows.slice(0, 11).map((r, y) => '<tr>' + r.map((v, x) => {
      const num = /^[-+]?[^\d\s]?[\d,]*\.?\d+%?$/.test(String(v));
      const mk = marks.has(`${y},${x}`) ? ' mark' : '';
      return y === 0 ? `<th class="${mk}">${esc(v)}</th>` : `<td class="${num ? 'n' : ''}${mk}">${esc(v)}</td>`;
    }).join('') + '</tr>').join('') + '</table></div>';
    if (rows.length > 11)
      h += `<div class="more">+ ${rows.length - 11} more rows</div>`;
    else if (t.more)
      h += `<div class="more">+ ${t.more} smaller groups not listed</div>`;
  }
  for (const c of pv.charts || [])
    h += `<div class="chart"><div class="t">${esc(c.title || 'Chart')}</div>${chartSvg(c.type || 'column', c.grid)}</div>`;
  for (const n of pv.notes || [])
    h += `<div class="note">${esc(n)}</div>`;
  if (pv.formula_example)
    h += `<div class="more">Every number is a formula, e.g. <code>${esc(pv.formula_example)}</code></div>`;
  return h;
}

function tickLabel(v) {                     // 1200000 → 1.2M: axis labels stay short enough to read
  const a = Math.abs(v), r = x => String(Math.round(x * 10) / 10);
  return a >= 1e9 ? r(v / 1e9) + 'B' : a >= 1e6 ? r(v / 1e6) + 'M' : a >= 1e4 ? r(v / 1e3) + 'k' : r(v);
}

function chartSvg(type, grid) {
  if (!grid || grid.length < 2)
    return '<div class="more">The chart is drawn from formulas once inserted.</div>';
  const head = grid[0];
  const body = grid.slice(1).filter(r => r.some(v => v !== null && v !== ''));
  const labelCol = body.every(r => typeof r[0] !== 'number') ? 0 : -1;
  const cols = head.map((_, x) => x).filter(x => x !== labelCol && body.some(r => typeof r[x] === 'number'));
  if (!cols.length)
    return '<div class="more">No numbers to draw yet (they come from formulas).</div>';
  const labels = body.map((r, i) => labelCol === 0 ? String(r[0] ?? '') : String(i + 1));
  const W = 360, H = 170, L = 30, B = 22, T = 8;
  const vals = body.flatMap(r => cols.map(x => typeof r[x] === 'number' ? r[x] : 0));
  let max = Math.max(1, ...vals), min = Math.min(0, ...vals);
  const raw = (max - min) / 4, mag = 10 ** Math.floor(Math.log10(raw || 1));
  const step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(x => x >= raw) || raw;     // tidy ticks: 0, 25, 50…
  min = Math.floor(min / step) * step;
  max = Math.ceil(max / step) * step;
  const y = v => T + (H - T - B) * (1 - (v - min) / (max - min));
  let s = `<svg viewBox="0 0 ${W} ${H}">`;
  if (type === 'pie' || type === 'donut') {
    const x = cols[0];
    const tot = body.reduce((a, r) => a + Math.max(0, r[x] || 0), 0) || 1;
    let a0 = -Math.PI / 2;
    body.forEach((r, i) => {
      const a1 = a0 + 2 * Math.PI * Math.max(0, r[x] || 0) / tot;
      const R = 70, cx = 90, cy = 85;
      const big = a1 - a0 > Math.PI ? 1 : 0;
      s += `<path d="M${cx},${cy} L${cx + R * Math.cos(a0)},${cy + R * Math.sin(a0)} A${R},${R} 0 ${big} 1 ${cx + R * Math.cos(a1)},${cy + R * Math.sin(a1)} Z" fill="${SERIES[i % SERIES.length]}" stroke="var(--card)" stroke-width="1.5"/>`;
      s += `<rect x="180" y="${14 + i * 16}" width="9" height="9" rx="2" fill="${SERIES[i % SERIES.length]}"/><text x="194" y="${22 + i * 16}" font-size="10" fill="var(--text)">${esc(labels[i]).slice(0, 26)}</text>`;
      a0 = a1;
    });
    if (type === 'donut')
      s += '<circle cx="90" cy="85" r="36" fill="var(--card)"/>';
    return s + '</svg>';
  }
  if (type === 'bar' || type === 'hbar') {          // horizontal bars, first row at the bottom, as Calc draws them
    const LL = 64, n = body.length, slot = (H - B - T) / n, bh = slot * .7 / cols.length;
    const x = v => LL + (W - LL - 6) * (v - min) / (max - min);
    for (let v = min; v <= max + 1e-9; v += step)
      s += `<line x1="${x(v)}" x2="${x(v)}" y1="${T}" y2="${H - B}" stroke="var(--line)"/><text x="${x(v)}" y="${H - 7}" font-size="8.5" text-anchor="middle" fill="var(--soft)">${tickLabel(v)}</text>`;
    body.forEach((r, i) => {
      const top = H - B - slot * (i + 1);
      cols.forEach((c, k) => {
        const v = typeof r[c] === 'number' ? r[c] : 0;
        s += `<rect x="${Math.min(x(v), x(0))}" y="${top + slot * .15 + bh * k}" width="${Math.abs(x(v) - x(0))}" height="${Math.max(1, bh - 1)}" rx="2" fill="${SERIES[k]}"/>`;
      });
      if (n <= 12)
        s += `<text x="${LL - 4}" y="${top + slot / 2 + 3}" font-size="8.5" text-anchor="end" fill="var(--soft)">${esc(labels[i]).slice(0, 13)}</text>`;
    });
    return s + '</svg>';
  }
  for (let v = min; v <= max + 1e-9; v += step) {
    s += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 4}" y="${y(v) + 3}" font-size="8.5" text-anchor="end" fill="var(--soft)">${tickLabel(v)}</text>`;
  }
  const n = body.length, slot = (W - L) / n;
  if (type === 'line' || type === 'area' || type === 'scatter') {
    cols.forEach((x, k) => {
      const pts = body.map((r, i) => `${L + slot * (i + .5)},${y(typeof r[x] === 'number' ? r[x] : 0)}`);
      if (type === 'area')
        s += `<path d="M${L + slot * .5},${y(min)} L${pts.join(' L')} L${L + slot * (n - .5)},${y(min)} Z" fill="${SERIES[k]}" opacity=".35"/>`;
      if (type !== 'scatter')
        s += `<polyline points="${pts.join(' ')}" fill="none" stroke="${SERIES[k]}" stroke-width="2"/>`;
      pts.forEach(p => { const [a, b] = p.split(','); s += `<circle cx="${a}" cy="${b}" r="2.6" fill="${SERIES[k]}"/>`; });
    });
  } else {
    const bw = slot * .7 / cols.length;
    body.forEach((r, i) => cols.forEach((x, k) => {
      const v = typeof r[x] === 'number' ? r[x] : 0;
      const bx = L + slot * i + slot * .15 + bw * k;
      s += `<rect x="${bx}" y="${Math.min(y(v), y(0))}" width="${Math.max(1, bw - 1)}" height="${Math.abs(y(v) - y(0))}" rx="2" fill="${SERIES[k]}"/>`;
    }));
  }
  body.forEach((_, i) => { if (n <= 12) s += `<text x="${L + slot * (i + .5)}" y="${H - 7}" font-size="8.5" text-anchor="middle" fill="var(--soft)">${esc(labels[i]).slice(0, 10)}</text>`; });
  return s + '</svg>';
}

/* ----- writing tools ----- */
function toolChips(action, i, busy) {
  return TOOLS.map(([j, n]) => `<button class="chip2" data-a="${action}" data-i="${i}" data-v="${j}" ${busy ? 'disabled' : ''}>${n}</button>`).join('') +
    `<span class="tone"><button class="chip2" data-a="tone-menu" data-i="${i}" data-v="${action}" ${busy ? 'disabled' : ''}>Tone ▾</button>` +
    (S.toneOpen === `${action}:${i}` ? `<span class="menu">${TONES.map(t => `<button data-a="${action}" data-i="${i}" data-v="tone" data-t="${t}">${t}</button>`).join('')}</span>` : '') + '</span>';
}
function partText(st, i) {
  const p = (st.app === 'impress' ? st.draft.slides : st.draft.sections)[i];
  return st.app === 'impress' ? p.bullets.join('\n') : p.text;
}
function setPartText(st, i, t) {
  const p = (st.app === 'impress' ? st.draft.slides : st.draft.sections)[i];
  if (st.app === 'impress')
    p.bullets = t.split('\n').map(x => x.replace(/^[-•]\s*/, '').trim()).filter(Boolean);
  else
    p.text = t;
}
function rewriteCard(it, i) {
  let h = `<div class="card"><span class="tag">SELECTED TEXT · ${it.state === 'open' ? 'PREVIEW' : it.state.toUpperCase()}</span>` +
    `<div class="was">${esc(it.old.length > 220 ? it.old.slice(0, 220) + '…' : it.old)}</div><div class="txt">${esc(it.text)}</div>`;
  if (it.state === 'open')
    h += `<div class="row"><button class="btn" data-a="rw-close" data-i="${i}">Close</button><button class="btn main" data-a="rw-ok" data-i="${i}">Replace in document</button></div>`;
  else if (it.state === 'replaced')
    h += '<div class="gate ok"><b>Replaced</b>Ctrl+Z in Writer undoes it.</div>';
  return h + '</div>';
}

/* ----- Writer/Impress studio: 01 Content → 02 Visual planning → 03 Pictures → 04 Final review ----- */
const NAMES = ['Content', 'Theme', 'Visual planning', 'Pictures', 'Build & design', 'Export'];
const ORDER = [1, 1.5, 2, 3, 4, 5];                // step numbers inside: the theme step sits between text and pictures
const PAGES = [['title', 'Title page'], ['section', 'Intro / section'], ['content', 'Content'], ['compare', 'Comparison'], ['closing', 'Closing']];
const thReq = {};                                   // request id -> theme state (studio step 2 or a design card)
const newTh = () => ({mode: 'new', wish: '', making: false, pages: {}, kit: null, saved: null, pick: '', err: ''});
function studioCard(st, d) {
  const imp = st.app === 'impress';
  const parts = imp ? st.draft.slides : st.draft.sections;
  let h = '<div class="card studio"><div class="stepper">' + NAMES.map((n, i) =>
    `<div class="${ORDER[i] === st.step ? 'on' : ''} ${ORDER[i] < st.step ? 'done' : ''}"><b>0${i + 1}</b>${n}</div>`).join('') + '</div>';
  const busy = !!d.busy;
  if (st.step === 1) {
    h += `<span class="tag">01 · TEXT · ${esc(rn('write').toUpperCase())}</span><h2>Let's build your content.</h2><p class="sub">Review and edit everything before visual planning begins.</p>`;
    h += `<input class="t" data-e="title" value="${esc(st.draft.title)}">`;
    parts.forEach((p, i) => {
      h += `<div class="part"><div class="head"><span class="k">${imp ? 'SLIDE' : 'SECTION'} ${i + 1}</span><span class="sp"></span><button class="icon" style="width:24px;height:24px" data-a="rm-part" data-i="${i}" title="Remove"><svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>` +
        `<input class="t" data-e="ptitle" data-i="${i}" value="${esc(imp ? p.title : p.heading)}">` +
        `<textarea class="f" data-e="pbody" data-i="${i}" rows="${imp ? Math.max(2, p.bullets.length) : 6}">${esc(imp ? p.bullets.join('\n') : p.text)}</textarea>` +
        `<div class="tools">${toolChips('part-tool', i, busy)}</div>`;
      if (st.sugg && st.sugg.part === i)
        h += `<div class="sugg2"><span class="k">${st.sugg.e > st.sugg.s || st.sugg.whole === false ? 'NEW TEXT FOR THE SELECTION' : 'NEW TEXT FOR THIS ' + (imp ? 'SLIDE' : 'SECTION')}</span>` +
          `<div class="txt">${esc(st.sugg.text)}</div><div class="row"><button class="btn" data-a="sugg-no">Discard</button><button class="btn main" data-a="sugg-ok">Replace</button></div></div>`;
      if (p.table)
        h += `<div class="sheet"><table>${p.table.slice(0, 8).map((r, y) => '<tr>' + r.map(v => y ? `<td>${esc(v)}</td>` : `<th>${esc(v)}</th>`).join('') + '</tr>').join('')}</table></div>` +
          `<div class="head"><span>Table · ${p.table.length - 1} rows</span><span class="sp"></span><button class="lnk" data-a="rm-x" data-i="${i}" data-v="table">Remove table</button></div>`;
      if (p.chart) {
        const grid = [['', ...p.chart.series.map(x => x.name)], ...p.chart.labels.map((l, k) => [l, ...p.chart.series.map(x => x.values[k] ?? 0)])];
        h += `<div class="chart"><div class="t">${esc(p.chart.title || 'Chart')}${p.chart.illustrative ? ' <span class="state">ILLUSTRATIVE</span>' : ''}</div>${chartSvg(p.chart.type, grid)}</div>` +
          `<div class="head"><span>Chart · drawn as a picture</span><span class="sp"></span><button class="lnk" data-a="rm-x" data-i="${i}" data-v="chart">Remove chart</button></div>`;
      }
      h += '</div>';
    });
    h += `<div class="gate"><b>Approval gate${st.rev > 1 ? ` · version ${st.rev}` : ''}</b>Pictures are not planned until you approve this text. Select words in a box and use the tools, or type below to change the whole draft.</div>`;
    h += `<div class="row"><button class="btn" data-a="skip-pics" ${busy ? 'disabled' : ''}>No pictures</button><button class="btn main" data-a="approve-text" ${busy ? 'disabled' : ''}>Approve text &amp; continue →</button></div>`;
  } else if (st.step === 1.5) {
    h += themeBlock(st.th ??= newTh(), 'studio', busy, imp, true, st.noPics);
  } else if (st.step === 2) {
    const on = st.plan.filter(p => p.include);
    h += `<span class="tag">03 · VISUAL PLANNING</span><h2>Plan the visuals.</h2><p class="sub">Lumi suggests where a picture adds value. Edit any prompt.</p>`;
    h += `<div class="gate ok"><b>Content approved</b>The approved text is the source for these pictures.</div>`;
    st.plan.forEach((p, i) => {
      h += `<div class="part ${p.include ? '' : 'off'}"><div class="head"><span class="k">${esc(p.title)} · ${imp ? 'Slide' : 'Section'} ${p.part}</span><span class="sp"></span>` +
        `<span class="tick ${p.include ? 'on' : ''}" data-a="inc" data-i="${i}"><i></i>Include</span></div>` +
        `<textarea class="f" data-e="prompt" data-i="${i}" rows="3">${esc(p.prompt)}</textarea>` +
        `<div class="head"><span>Prompt editable</span><span class="sp"></span><span class="seg">` +
        ['16:9', '4:3', '1:1'].map(a => `<button class="${p.aspect === a ? 'on' : ''}" data-a="aspect" data-i="${i}" data-v="${a}">${a}</button>`).join('') + '</span></div></div>';
    });
    h += `<div class="queue"><b>${on.length}</b>approved request${on.length === 1 ? '' : 's'} · about ${Math.max(1, Math.round(on.length * 75 / 60 + .5))} min. Excluded ones use no GPU.</div>`;
    h += `<div class="row"><button class="btn" data-a="back" data-v="1">Edit content</button><button class="btn main" data-a="approve-plan" ${busy || !on.length ? 'disabled' : ''}>Approve plan →</button></div>`;
  } else if (st.step === 3) {
    const items = st.plan.filter(p => p.include);
    const ready = items.filter(p => st.pics[p.key]?.state === 'ready');
    const used = ready.filter(p => st.pics[p.key].use);
    h += `<span class="tag">04 · IMAGE ENGINE · ${esc(rn('image').toUpperCase())}</span><h2>${st.making ? 'Making your visuals…' : 'Your visuals are ready.'}</h2>` +
      `<p class="sub">${st.making ? `${esc(rn('write'))} is paused while the graphics card draws.` : 'Keep, drop or redo each picture. They are saved in Pictures › Lumi, apart from your files.'}</p>`;
    h += `<div class="kv"><span>Approved requests</span><span>${items.length}</span><span>Pictures ready</span><span>${ready.length}</span><span>Selected</span><span>${used.length}</span></div>`;
    if (st.making) {
      const cur = items.find(p => st.pics[p.key]?.state === 'making');
      const doneN = items.filter(p => ['ready', 'failed'].includes(st.pics[p.key]?.state)).length;
      h += `<div class="prog"><i style="width:${Math.round(100 * (doneN + .5) / Math.max(1, items.length))}%"></i></div>` +
        `<div class="row"><span class="more">${cur ? `Drawing “${esc(cur.title)}” · ${doneN + 1} of ${items.length}` : 'Starting…'}</span><button class="btn" data-a="stop" style="flex:0 0 auto">Stop</button></div>`;
    }
    items.forEach(p => {
      const pic = st.pics[p.key] || {};
      const stt = pic.state === 'ready' ? (pic.use ? '<span class="state sel">SELECTED</span>' : '<span class="state">NOT SELECTED</span>')
        : pic.state === 'making' ? '<span class="state">DRAWING…</span>' : pic.state === 'failed' ? '<span class="state">FAILED</span>' : '<span class="state">WAITING</span>';
      h += `<div class="pic"><div class="ttl">${esc(p.title)} ${stt}</div>`;
      const nv = (pic.versions || []).length;
      if (nv > 1)
        h += `<div class="ver"><button data-a="ver" data-v="${p.key}" data-i="-1" ${pic.vi ? '' : 'disabled'}>‹</button><span>Version ${pic.vi + 1} of ${nv} · all kept</span><button data-a="ver" data-v="${p.key}" data-i="1" ${pic.vi < nv - 1 ? '' : 'disabled'}>›</button></div>`;
      h += pic.path ? `<img src="file://${encodeURI(pic.path)}?${pic.secs || 0}" data-a="open" data-v="${esc(pic.path)}" style="aspect-ratio:${p.aspect.replace(':', '/')};object-fit:cover">`
        : `<div class="img" style="aspect-ratio:${p.aspect.replace(':', '/')}">${pic.state === 'failed' ? esc(pic.err || 'Failed') : pic.state === 'making' ? 'Drawing…' : 'Waiting'}</div>`;
      h += `<div class="bar2"><span class="tick ${pic.use ? 'on' : ''}" data-a="use" data-v="${p.key}" ${pic.path ? '' : 'style="opacity:.4;pointer-events:none"'}><i></i>Use this picture</span><span class="sp"></span>` +
        `<button data-a="regen" data-v="${p.key}" ${busy ? 'disabled' : ''}>${nv ? 'New version' : 'Regenerate'}</button></div></div>`;
    });
    h += `<div class="row"><button class="btn" data-a="back" data-v="2" ${busy ? 'disabled' : ''}>Edit plan</button><button class="btn main" data-a="confirm-pics" ${busy ? 'disabled' : ''}>Confirm selected →</button></div>`;
  } else if (st.step === 4) {
    const nPics = st.plan.filter(p => p.include && st.pics[p.key]?.use && st.pics[p.key]?.path).length;
    if (!st.done?.ok) {
      h += `<span class="tag">05 · DOCUMENT ENGINE</span><h2>Ready for assembly.</h2><p class="sub">The approved content and selected visuals go into the open ${imp ? 'presentation' : 'document'}. Then Lumi designs it.</p>`;
      h += `<div class="kv"><span>${imp ? 'Slides' : 'Sections'}</span><span>${parts.length}</span><span>Selected pictures</span><span>${nPics}</span>` +
        `<span>Into</span><span>${esc(d.doc || 'the open file')}</span></div>`;
      st.newDoc ??= !!st.assembled;
      h += `<div class="lbl">Where</div><span class="seg"><button class="${st.newDoc ? '' : 'on'}" data-a="where" data-v="0">Into ${esc(d.doc || 'the open file')}</button><button class="${st.newDoc ? 'on' : ''}" data-a="where" data-v="1">New document</button></span>`;
      if (st.assembled && !st.newDoc)
        h += `<div class="gate"><b>Already assembled once</b>Assembling into the same file adds a second copy below the first. Choose New document, or undo the first copy with Ctrl+Z.</div>`;
      if (st.done)
        h += `<div class="gate"><b>Stopped</b>${esc(st.done.text)}</div>`;
      h += `<div class="row"><button class="btn" data-a="back" data-v="${st.plan.length ? 3 : 1.5}" ${busy ? 'disabled' : ''}>Back</button>` +
        `<button class="btn main" data-a="assemble" ${busy ? 'disabled' : ''}>Assemble ${imp ? 'presentation' : 'document'}</button></div>`;
    } else {
      h += `<div class="gate ok"><b>Assembled</b>${esc(st.done.text)}</div>`;
      st.ds ??= Object.assign(newDs(st.app), st.kit ? {kit: st.kit, style: 'kit:' + st.kit.slug} : {});
      h += designBlock(st.ds, 'studio', busy, true);
    }
  } else {
    h += exportBlock(st.ds ??= newDs(st.app), 'studio', busy, imp, true);
  }
  return h + '</div>';
}

/* ----- step 2 theme: GPT-OSS writes a brief, FLUX draws five pages (title, intro, content, comparison, closing) ----- */
function swatches(c) {
  return '<span class="sw">' + ['dark', 'accent', 'accent2', 'light'].filter(k => c?.[k]).map(k => `<i style="background:${c[k]}" title="${k} ${c[k]}"></i>`).join('') + '</span>';
}
function kitPages(t, ref, busy, live) {
  const k = t.kit;
  let h = '<div class="picgrid kit">';
  for (const [key, label] of PAGES) {
    const p = t.pages[key] || {}, kp = k?.pages?.[key];
    const src = kp ? kp.preview : p.state === 'ready' ? p.path : '';
    h += '<div class="one">' + (src ? `<img src="file://${encodeURI(src)}?${p.stamp || k?.made || ''}" data-a="open" data-v="${esc(kp?.path || p.path || src)}" style="aspect-ratio:16/9;object-fit:cover">`
      : `<div class="img" style="aspect-ratio:16/9">${p.state === 'making' ? 'Drawing…' : p.state === 'failed' ? esc(p.err || 'Failed') : 'Waiting'}</div>`);
    h += `<div class="row"><span class="more">${label}${kp ? ` · text ${kp.text.replace('_', ' ')}` : ''}</span><span class="sp"></span>` +
      (k && !live ? `<button class="lnk" data-a="th-redo" data-th="${ref}" data-v="${key}" ${busy ? 'disabled' : ''}>Redraw</button>` : '') + '</div></div>';
  }
  return h + '</div>';
}
function themeBlock(t, ref, busy, imp, inStudio, noPics) {
  let h = inStudio ? `<span class="tag">02 · THEME · ${esc(rn('write').toUpperCase())} + ${esc(rn('image').toUpperCase())}</span><h2>Pick the look.</h2>` +
    `<p class="sub">${esc(rn('write'))} reads your approved text and writes a theme; ${esc(rn('image'))} draws five matching pages: title, intro, content, comparison and closing. Lumi measures where each picture is calm and puts the text there.</p>` : '';
  h += '<span class="seg">' + [['new', 'New theme'], ['saved', 'Saved theme'], ...(inStudio ? [['builtin', 'Built-in style']] : [])].map(([k, n]) =>
    `<button class="${t.mode === k ? 'on' : ''}" data-a="th-mode" data-th="${ref}" data-v="${k}" ${t.making ? 'disabled' : ''}>${n}</button>`).join('') + '</span>';
  if (t.mode === 'new') {
    if (t.making || (t.kit && t.pick === t.kit.slug)) {
      if (t.brief || t.kit)
        h += `<div class="kv"><span>Theme</span><span>${esc((t.kit || t.brief).name)}</span><span>Mood</span><span>${esc((t.kit || t.brief).mood || '')}</span>` +
          `<span>Colours</span><span>${swatches((t.kit || t.brief).colors)}</span><span>Fonts</span><span>${esc(Object.values((t.kit || t.brief).fonts || {}).join(' / '))}</span></div>`;
      if (t.making) {
        const done = PAGES.filter(([k]) => ['ready', 'failed'].includes(t.pages[k]?.state)).length;
        h += `<div class="prog"><i style="width:${Math.round(100 * (done + .5) / 5)}%"></i></div>` +
          `<div class="row"><span class="more">${t.brief ? `${esc(rn('image'))} is drawing page ${Math.min(5, done + 1)} of 5 · ${esc(rn('write'))} is paused` : `${esc(rn('write'))} is writing the theme brief…`}</span><button class="btn" data-a="stop" style="flex:0 0 auto">Stop</button></div>`;
      }
      h += kitPages(t, ref, busy, t.making);
      if (t.kit && !t.making)
        h += `<div class="gate ok"><b>Saved for later</b>“${esc(t.kit.name)}” is kept with your themes; choose it under Saved theme next time instead of drawing again.</div>`;
    } else {
      h += `<div class="lbl">What should it feel like? (optional)</div><textarea class="f" data-e="thwish" data-th="${ref}" rows="2" placeholder="e.g. warm café, earthy greens, premium · or leave empty and Lumi decides from the text">${esc(t.wish)}</textarea>`;
      h += `<div class="queue"><b>5</b>pages · about 7 min on the graphics card (${esc(rn('write'))} pauses meanwhile)</div>`;
      if (t.err)
        h += `<div class="gate"><b>No theme</b>${esc(t.err)}</div>`;
      h += `<div class="row"><span class="sp"></span><button class="btn main" data-a="th-make" data-th="${ref}" ${busy ? 'disabled' : ''}>Make theme</button></div>`;
    }
  } else if (t.mode === 'saved') {
    if (!t.saved)
      h += '<p class="sub">Loading your saved themes…</p>';
    else if (!t.saved.length)
      h += '<p class="sub">No saved themes yet. Make one under New theme; it is kept here for the next document.</p>';
    else
      h += '<div class="picgrid kits">' + t.saved.map(k => `<div class="one ${t.pick === k.slug ? 'on' : ''}" data-a="th-pick" data-th="${ref}" data-v="${k.slug}">` +
        `<img src="file://${encodeURI((k.pages.title || Object.values(k.pages)[0]).preview)}" style="aspect-ratio:16/9;object-fit:cover">` +
        `<div class="row"><span class="more">${esc(k.name)}</span><span class="sp"></span>${swatches(k.colors)}</div></div>`).join('') + '</div>';
    const k = (t.saved || []).find(x => x.slug === t.pick);
    if (k) {
      t.kit = k;
      h += kitPages(t, ref, busy, false);
    }
  } else
    h += `<p class="sub">No theme pictures: you choose one of the built-in styles (Business, Pitch, Sales, Marketing, IEEE…) in the design step.</p>`;
  if (inStudio) {
    const ok = t.mode === 'builtin' || (t.kit && t.pick === t.kit.slug);
    h += `<div class="row"><button class="btn" data-a="back" data-v="1" ${busy ? 'disabled' : ''}>Edit content</button>` +
      `<button class="btn main" data-a="th-use" ${busy || !ok ? 'disabled' : ''}>${t.mode === 'builtin' ? 'Continue' : 'Use this theme'} →</button></div>`;
  }
  return h;
}

/* ----- step 4 design (Qwen3-VL 8B) and step 5 export; also a card of their own ("Design this document") ----- */
const STYLES = [['auto', 'Lumi picks'], ['business', 'Business'], ['pitch', 'Pitch deck'], ['sales', 'Sales'], ['marketing', 'Marketing'],
  ['research', 'Research (IEEE)'], ['corporate', 'Corporate classic'], ['modern', 'Modern'], ['academic', 'Academic'], ['editorial', 'Editorial'],
  ['custom', 'Custom…']];
const DMODES = [['auto', 'Automatic'], ['approve', 'Let me approve'], ['fix', 'Only fix problems']];
const newDs = app => ({app, style: 'auto', custom: '', mode: 'auto', passes: 2, res: null, ticks: {}, exp: {native: true, pdf: false}, exported: null});
const dsReq = {};                       // request id -> design state
function dsOf(ref) {
  const d = D();
  return ref === 'studio' ? d.studio?.ds : d.items[+ref]?.ds;
}
function designBlock(ds, ref, busy, inStudio) {
  const imp = ds.app === 'impress', kind = imp ? 'slides' : 'pages';
  let h = `<span class="tag">${inStudio ? '05' : '04'} · DESIGN · QWEN3-VL 8B</span>`;
  const r = ds.res;
  if (!r || r.undone) {
    h += `<h2>Design it.</h2><p class="sub">Lumi looks at the real ${kind}, applies a style and fixes what looks wrong: sizes, spacing, pictures, crowding. Words, numbers and pictures never change.</p>`;
    if (r?.undone)
      h += `<div class="gate ok"><b>Undone</b>The ${imp ? 'presentation' : 'document'} is back as it was before design.</div>`;
    if (!inStudio) {                       // a saved theme kit (or a new one from this document) for a file Lumi did not make
      ds.th ??= {...newTh(), mode: 'saved', ref};
      if (!ds.th.saved && !ds.th.asked && !D().busy) {
        ds.th.asked = true;
        setTimeout(() => { thReq[request('theme_saved', {}, 'Loading saved themes…')] = ds.th; }, 0);
      }
      h += `<div class="lbl">Theme pictures (${esc(rn('image'))})</div>` + themeBlock(ds.th, ref, busy, imp, false);
      if (ds.th.kit && ds.th.pick === ds.th.kit.slug && ds.th.mode !== 'builtin' && !ds.th.making)
        ds.kit = {slug: ds.th.kit.slug, name: ds.th.kit.name};
    }
    const list = ds.kit ? [[`kit:${ds.kit.slug}`, `Your theme · ${ds.kit.name}`], ...STYLES] : STYLES;
    h += '<div class="lbl">Style</div><div class="chips">' + list.map(([k, n]) =>
      `<button class="${ds.style === k ? 'on' : ''}" data-a="dstyle" data-v="${k}" data-ds="${ref}">${n}</button>`).join('') + '</div>';
    if (ds.style === 'custom')
      h += `<textarea class="f" data-e="dcustom" data-ds="${ref}" rows="2" placeholder="Describe the look, e.g. warm café colours, friendly serif headings">${esc(ds.custom)}</textarea>`;
    h += '<div class="lbl">How</div><span class="seg">' + DMODES.map(([k, n]) =>
      `<button class="${ds.mode === k ? 'on' : ''}" data-a="dmode" data-v="${k}" data-ds="${ref}">${n}</button>`).join('') + '</span>';
    h += '<div class="lbl">Checking passes</div><span class="seg">' + [1, 2, 3].map(n =>
      `<button class="${ds.passes === n ? 'on' : ''}" data-a="dpass" data-v="${n}" data-ds="${ref}">${n}</button>`).join('') + '</span>';
    h += `<div class="gate"><b>One model for this step</b>Lumi switches to ${esc(rn('design'))} (about a minute), which looks at every ${imp ? 'slide (about 10 s each)' : 'page (up to a minute each)'}, and switches back to ${esc(rn('write'))} at the end. A copy from before is kept.</div>`;
    h += `<div class="row">${inStudio ? `<button class="btn" data-a="to-export" ${busy ? 'disabled' : ''}>Skip design</button>` : ''}` +
      `<button class="btn main" data-a="design" data-ds="${ref}" ${busy || (ds.style === 'custom' && !ds.custom.trim()) ? 'disabled' : ''}>Design ${imp ? 'presentation' : 'document'}</button></div>`;
    return h;
  }
  if (!r.ok) {
    h += `<h2>Design stopped.</h2><div class="gate"><b>Nothing kept</b>${esc(r.text)}</div>` +
      `<div class="row">${inStudio ? `<button class="btn" data-a="to-export">Skip design</button>` : ''}<button class="btn main" data-a="dagain" data-ds="${ref}" ${busy ? 'disabled' : ''}>Try again</button></div>`;
    return h;
  }
  const n = r.changes.length, kept = r.changes.filter(c => ds.ticks[c.group] !== false).length;
  h += `<h2>${r.mode === 'approve' ? 'Your call.' : 'Designed.'}</h2><p class="sub">${r.mode === 'approve' ? 'Every change is applied; untick what you don’t want and press Keep.' : 'Untick anything you don’t want, or undo all.'}</p>`;
  h += `<div class="kv"><span>Style</span><span>${esc(r.theme)}</span><span>Changes</span><span>${n}</span>` +
    (r.score ? `<span>Model's score</span><span>${r.score} / 10</span>` : '') + `<span>Took</span><span>${Math.round(r.secs / 60 * 10) / 10} min</span></div>`;
  if (r.why)
    h += `<p class="sub">${esc(r.why)}</p>`;
  h += '<div class="lbl">Before → after</div><div class="ba">' + r.after.map((a, i) =>
    `<div><img src="file://${encodeURI(r.before[i] || a)}?b" data-a="open" data-v="${esc(r.before[i] || a)}"><img src="file://${encodeURI(a)}?a" data-a="open" data-v="${esc(a)}"></div>`).join('') + '</div>';
  if (r.before_issues?.length)
    h += '<div class="lbl">Measured before</div><ul class="dl">' + r.before_issues.slice(0, 6).map(x => `<li><b>${imp ? 'Slide' : 'Page'} ${x.page}</b> ${esc(x.issue)}</li>`).join('') + '</ul>';
  h += '<div class="lbl">Changes</div>' + r.changes.map(c =>
    `<div class="chg"><span class="tick ${ds.ticks[c.group] !== false ? 'on' : ''}" data-a="dtick" data-v="${esc(c.group)}" data-ds="${ref}"><i></i>${c.page ? `<b>${imp ? 'Slide' : 'Page'} ${c.page}</b> ` : ''}${esc(c.text)}</span></div>`).join('');
  if (r.remaining?.length)
    h += '<div class="lbl">Still noted by the model</div><ul class="dl">' + r.remaining.slice(0, 6).map(x => `<li><b>${imp ? 'Slide' : 'Page'} ${x.page}</b> ${esc(x.issue)}</li>`).join('') + '</ul>';
  h += `<div class="gate ok"><b>Content checked</b>Words, numbers and pictures are the same as before. A copy from before design: ${esc(r.backup.split('/').pop())}</div>`;
  h += `<div class="row"><button class="btn" data-a="dundo" data-ds="${ref}" ${busy ? 'disabled' : ''}>Undo all</button>` +
    (kept < n ? `<button class="btn" data-a="dkeep" data-ds="${ref}" ${busy ? 'disabled' : ''}>Keep ticked (${kept})</button>` : '') +
    (inStudio ? `<button class="btn main" data-a="to-export" ${busy ? 'disabled' : ''}>Continue to export →</button>` : '') + '</div>';
  return h;
}
function exportBlock(ds, ref, busy, imp, inStudio) {
  let h = `<span class="tag">${inStudio ? '06' : '05'} · EXPORT</span><h2>Export.</h2><p class="sub">Copies go to Documents; a file is never replaced. The open ${imp ? 'presentation' : 'document'} stays as it is.</p>`;
  h += `<div class="lbl">Formats</div><div class="row" style="flex-wrap:wrap">` +
    `<span class="tick ${ds.exp.native ? 'on' : ''}" data-a="dexp" data-v="native" data-ds="${ref}"><i></i>${imp ? 'PowerPoint (.pptx)' : 'Word (.docx)'}</span>` +
    `<span class="tick ${ds.exp.pdf ? 'on' : ''}" data-a="dexp" data-v="pdf" data-ds="${ref}"><i></i>PDF</span></div>`;
  if (ds.exported)
    h += `<div class="gate ${ds.exported.ok ? 'ok' : ''}"><b>${ds.exported.ok ? 'Exported' : 'Not exported'}</b>${(ds.exported.saved || []).map(esc).join('<br>')}</div>`;
  h += `<div class="row">${inStudio ? `<button class="btn" data-a="back" data-v="4" ${busy ? 'disabled' : ''}>Back to design</button>` : ''}` +
    `<button class="btn main" data-a="export" data-ds="${ref}" ${busy || !(ds.exp.native || ds.exp.pdf) ? 'disabled' : ''}>Export</button></div>`;
  return h;
}
function designItem(d) {                   // the design card not used yet (moved to the end), or a new one
  let it = d.items.findLast(x => x.t === 'design' && !x.ds.res);
  if (it)
    d.items.splice(d.items.indexOf(it), 1);
  else
    it = {t: 'design', ds: newDs(S.app)};
  d.items.push(it);
  return it;
}
function picsCard(it, i, busy) {
  const imp = S.app === 'impress';
  let h = `<div class="card studio"><span class="tag">PICTURES · ${esc(rn('image').toUpperCase())}</span><p class="sub">${esc(it.prompt)}</p><div class="picgrid">`;
  const keys = it.order.length ? it.order : Array.from({length: it.n}, (_, k) => 'q' + k);
  for (const k of keys) {
    const p = it.pics[k] || {state: 'waiting'};
    const ar = it.aspect.replace(':', '/');
    h += '<div class="one">';
    h += p.path ? `<img src="file://${encodeURI(p.path)}" data-a="open" data-v="${esc(p.path)}" style="aspect-ratio:${ar};object-fit:cover">`
      : `<div class="img" style="aspect-ratio:${ar}">${p.state === 'making' ? `Drawing ${p.n || ''}${p.total ? ' of ' + p.total : ''}…`
        : p.state === 'failed' ? esc(p.err || 'Failed') : 'Waiting'}</div>`;
    if (p.path)
      h += `<div class="row">${p.inserted ? `<span class="tag">INSERTED</span>` : ''}<span class="sp"></span>` +
        `<button class="btn${p.inserted ? '' : ' main'}" data-a="picins" data-i="${i}" data-v="${k}" ${busy ? 'disabled' : ''}>` +
        `${p.inserted ? 'Insert again' : imp ? 'Add to this slide' : 'Insert at the cursor'}</button></div>`;
    if (p.err && p.path)
      h += `<p class="sub">${esc(p.err)}</p>`;
    h += '</div>';
  }
  h += '</div>';
  if (it.made)
    h += `<div class="row"><button class="btn" data-a="picmore" data-i="${i}" ${busy ? 'disabled' : ''}>Make another</button></div>`;
  return h + '</div>';
}
function designCard(it, i, busy) {
  return `<div class="card studio">${designBlock(it.ds, String(i), busy, false)}${it.ds.res?.ok ? exportBlock(it.ds, String(i), busy, it.ds.app === 'impress', false) : ''}</div>`;
}

/* ---------------------------------------------------------------- actions */
function makePictures(items) {
  const d = D(), st = d.studio;
  st.step = 3;
  st.making = true;
  for (const p of items)
    st.pics[p.key] = {...(st.pics[p.key] || {}), state: 'waiting', path: st.pics[p.key]?.path};
  request('images', {project: st.draft.title, items: items.map(p => ({key: p.key, part: p.part, prompt: p.prompt, aspect: p.aspect}))}, 'Making pictures…');
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-a],[data-s]');
  if (!b)
    return;
  if (b.dataset.s) {
    $('#input').value = b.dataset.s;
    grow();
    $('#input').focus();
    return;
  }
  const d = D(), st = d.studio, a = b.dataset.a, i = +b.dataset.i, v = b.dataset.v;
  switch (a) {
  case 'scan':
    $('#picfile').click();
    return;
  case 'insert': {
    const p = d.items[i];
    p.state = 'inserting';
    p.apply = request('apply', {ops: p.ops}, 'Inserting…');
    break;
  }
  case 'close':
    d.items[i].state = 'closed';
    break;
  case 'rm-part':
    (st.app === 'impress' ? st.draft.slides : st.draft.sections).splice(i, 1);
    st.sugg = null;
    break;
  case 'rm-x':
    delete st.draft.sections[i][v];
    break;
  case 'tone-menu':
    S.toneOpen = S.toneOpen === `${v}:${b.dataset.i}` ? null : `${v}:${b.dataset.i}`;
    break;
  case 'part-tool': {                     // the selected words in this box, or the whole box
    S.toneOpen = null;
    const ta = document.querySelector(`textarea[data-e="pbody"][data-i="${i}"]`);
    const body = partText(st, i);
    let s0 = 0, e0 = body.length;
    if (ta && ta.selectionEnd > ta.selectionStart)
      [s0, e0] = [ta.selectionStart, ta.selectionEnd];
    else if (st.lastSel?.part === i && st.lastSel.e > st.lastSel.s)
      [s0, e0] = [st.lastSel.s, st.lastSel.e];
    st.lastSel = null;
    request('rewrite', {job: v, style: b.dataset.t || '', text: body.slice(s0, e0), ref: {part: i, s: s0, e: e0, whole: s0 === 0 && e0 === body.length}},
      {expand: 'Expanding…', improve: 'Improving…', shorter: 'Shortening…', grammar: 'Fixing grammar…', tone: `Making it ${(b.dataset.t || '').toLowerCase()}…`}[v]);
    break;
  }
  case 'sel-tool':
    S.toneOpen = null;
    request('rewrite', {selection: true, doc: S.doc, job: v, style: b.dataset.t || '', ref: {doc: true}},
      {expand: 'Expanding the selection…', improve: 'Improving the selection…', shorter: 'Shortening…', grammar: 'Fixing grammar…', tone: 'Changing the tone…'}[v]);
    break;
  case 'sugg-ok': {
    const g = st.sugg, body = partText(st, g.part);
    if (body.slice(g.s, g.e) === g.old)
      setPartText(st, g.part, body.slice(0, g.s) + g.text + body.slice(g.e));
    else
      d.items.push({t: 'err', text: 'That text was edited meanwhile, so nothing was replaced.'});
    st.sugg = null;
    break;
  }
  case 'sugg-no':
    st.sugg = null;
    break;
  case 'rw-ok': {
    const it = d.items[i];
    it.state = 'replacing';
    it.apply = request('replace_sel', {doc: S.doc, text: it.text, expect: it.old}, 'Replacing…');
    break;
  }
  case 'rw-close':
    d.items[i].state = 'closed';
    break;
  case 'ver': {
    const pic = st.pics[v];
    pic.vi = Math.max(0, Math.min(pic.versions.length - 1, pic.vi + i));
    pic.path = pic.versions[pic.vi];
    break;
  }
  case 'where':
    st.newDoc = v === '1';
    break;
  case 'approve-text':
  case 'skip-pics':
    st.noPics = b.dataset.a === 'skip-pics';
    st.step = 1.5;
    st.th ??= newTh();
    if (!st.th.saved)
      thReq[request('theme_saved', {}, 'Loading saved themes…')] = st.th;
    break;
  case 'th-mode': {
    const t = b.dataset.th === 'studio' ? st.th : dsOf(b.dataset.th)?.th;
    t.mode = v;
    if (v === 'saved' && !t.saved)
      thReq[request('theme_saved', {}, 'Loading saved themes…')] = t;
    break;
  }
  case 'th-pick': {
    const t = b.dataset.th === 'studio' ? st.th : dsOf(b.dataset.th)?.th;
    t.pick = v;
    t.kit = (t.saved || []).find(x => x.slug === v) || null;
    const ds = b.dataset.th === 'studio' ? null : dsOf(b.dataset.th);
    if (ds && t.kit) {
      ds.kit = {slug: t.kit.slug, name: t.kit.name};
      ds.style = 'kit:' + t.kit.slug;
    }
    break;
  }
  case 'th-make': {
    const studio = b.dataset.th === 'studio';
    const t = studio ? st.th : dsOf(b.dataset.th)?.th;
    Object.assign(t, {making: true, pages: {}, kit: null, brief: null, err: '', pick: ''});
    thReq[request('theme_make', studio ? {app: st.app, draft: st.draft, wish: t.wish}
      : {app: dsOf(b.dataset.th).app, doc: d.doc || S.doc, wish: t.wish}, 'Making the theme…')] = t;
    break;
  }
  case 'th-redo': {
    const t = b.dataset.th === 'studio' ? st.th : dsOf(b.dataset.th)?.th;
    t.making = true;
    t.pages = {};
    thReq[request('theme_remake', {kit: t.kit.slug, page: v}, 'Redrawing one page…')] = t;
    break;
  }
  case 'th-use': {
    const t = st.th;
    st.kit = t.mode !== 'builtin' && t.kit ? {slug: t.kit.slug, name: t.kit.name} : null;
    st.ds = null;
    if (st.noPics) {
      st.plan = [];
      st.step = 4;
    } else
      request('plan', {app: st.app, draft: st.draft, kit: st.kit?.slug || ''}, 'Planning the pictures…');
    break;
  }
  case 'inc':
    st.plan[i].include = !st.plan[i].include;
    break;
  case 'aspect':
    st.plan[i].aspect = v;
    break;
  case 'back':
    st.step = +v;
    st.done = null;
    break;
  case 'approve-plan':
    makePictures(st.plan.filter(p => p.include));
    break;
  case 'regen':
    makePictures(st.plan.filter(p => p.key === v));
    break;
  case 'use':
    st.pics[v].use = !st.pics[v].use;
    break;
  case 'confirm-pics':
    st.step = 4;
    break;
  case 'design-card':
    d.items.push({t: 'design', ds: newDs(S.app)});
    break;
  case 'task':
    d.task = v;
    if (v === 'design')
      designItem(d);
    setTimeout(() => $('#input').focus(), 30);
    break;
  case 'picn':
    d.picN = +v;
    break;
  case 'picshape':
    d.picAspect = v;
    break;
  case 'picins': {
    const it = d.items[i], p = it.pics[v];
    p.apply = request('apply', {ops: [S.app === 'impress'
      ? {tool: 'impress_insert_image', args: {path: p.path, slide: -1, doc: d.doc || S.doc}, label: 'Adding the picture to this slide'}
      : {tool: 'writer_insert_image', args: {path: p.path, where: 'cursor', width_cm: 14, doc: d.doc || S.doc}, label: 'Inserting the picture'}]},
    'Inserting…');
    break;
  }
  case 'picmore': {
    const it = d.items[i];
    it.made = false;
    const k = 'm' + it.order.length;
    picReq[request('pictures', {app: S.app, doc: S.doc, prompt: it.prompt, n: 1, aspect: it.aspect, key: k},
      `Making another picture with ${rn('image')}…`)] = it;
    break;
  }
  case 'dstyle':
    dsOf(b.dataset.ds).style = v;
    break;
  case 'dmode':
    dsOf(b.dataset.ds).mode = v;
    break;
  case 'dpass':
    dsOf(b.dataset.ds).passes = +v;
    break;
  case 'dtick': {
    const ds = dsOf(b.dataset.ds);
    ds.ticks[v] = ds.ticks[v] === false;
    break;
  }
  case 'dagain':
    dsOf(b.dataset.ds).res = null;
    break;
  case 'design': {
    const ds = dsOf(b.dataset.ds);
    ds.res = null;
    dsReq[request('design', {app: ds.app, doc: d.doc || S.doc, style: ds.style, custom: ds.custom, dmode: ds.mode, passes: ds.passes},
      `Designing with ${rn('design')}…`)] = ds;
    break;
  }
  case 'dundo': {
    const ds = dsOf(b.dataset.ds);
    dsReq[request('design_revert', {doc: d.doc || S.doc}, 'Undoing the design…')] = ds;
    break;
  }
  case 'dkeep': {
    const ds = dsOf(b.dataset.ds);
    const off = ds.res.changes.filter(c => ds.ticks[c.group] === false).map(c => c.group);
    dsReq[request('design_revert', {doc: d.doc || S.doc, groups: off}, 'Undoing the unticked changes…')] = ds;
    break;
  }
  case 'to-export':
    st.step = 5;
    break;
  case 'dexp': {
    const ds = dsOf(b.dataset.ds);
    ds.exp[v] = !ds.exp[v];
    break;
  }
  case 'export': {
    const ds = dsOf(b.dataset.ds);
    const ext = ds.app === 'impress' ? 'pptx' : 'docx';
    dsReq[request('export', {doc: d.doc || S.doc, title: st?.draft?.title || S.doc, export: [...(ds.exp.native ? [ext] : []), ...(ds.exp.pdf ? ['pdf'] : [])]},
      'Exporting…')] = ds;
    break;
  }
  case 'stop':
    post({type: 'send', msg: {cmd: 'office', op: 'stop'}});
    break;
  case 'open':
    post({type: 'open', path: v});
    return;
  case 'assemble': {
    const pics = {};
    for (const p of st.plan)
      if (p.include && st.pics[p.key]?.use && st.pics[p.key]?.path)
        pics[String(p.part)] = st.pics[p.key].path;
    const ext = st.app === 'impress' ? 'pptx' : 'docx';
    st.ds = null;                          // a new assembly starts a new design
    request('assemble', {app: st.app, doc: d.doc, new_doc: !!st.newDoc, draft: st.draft, pics, theme: st.kit ? 'kit:' + st.kit.slug : '', export: []}, 'Assembling…');
    break;
  }
  }
  render();
});

document.addEventListener('input', e => {
  const el = e.target, st = D().studio;
  if (el.dataset.e === 'thwish') {
    const t = el.dataset.th === 'studio' ? st?.th : dsOf(el.dataset.th)?.th;
    if (t)
      t.wish = el.value;
    return;
  }
  if (el.dataset.e === 'dcustom') {
    const ds = dsOf(el.dataset.ds);
    if (ds)
      ds.custom = el.value;
    return;
  }
  if (!st || !el.dataset.e)
    return;
  const i = +el.dataset.i, imp = st.app === 'impress';
  const parts = imp ? st.draft.slides : st.draft.sections;
  if (el.dataset.e === 'title')
    st.draft.title = el.value;
  else if (el.dataset.e === 'ptitle')
    parts[i][imp ? 'title' : 'heading'] = el.value;
  else if (el.dataset.e === 'pbody') {
    if (imp)
      parts[i].bullets = el.value.split('\n').map(s => s.trim()).filter(Boolean);
    else
      parts[i].text = el.value;
  } else if (el.dataset.e === 'prompt')
    st.plan[i].prompt = el.value;
});

document.addEventListener('selectionchange', () => {
  const el = document.activeElement, st = D().studio;
  if (st && el?.dataset?.e === 'pbody')
    st.lastSel = el.selectionEnd > el.selectionStart ? {part: +el.dataset.i, s: el.selectionStart, e: el.selectionEnd} : null;
});

/* ----- ask box ----- */
const input = $('#input');
function grow() {
  input.style.height = 'auto';
  input.style.height = `${Math.min(140, input.scrollHeight)}px`;
}
input.addEventListener('input', grow);
input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    const t = input.value;
    if (!D().busy && t.trim()) {
      input.value = '';
      grow();
      ask(t);
    }
  }
});
$('#send').addEventListener('click', () => {
  if (D().busy) {
    post({type: 'send', msg: {cmd: 'office', op: 'stop'}});
    return;
  }
  const t = input.value;
  input.value = '';
  grow();
  ask(t);
});
$('#collapse').addEventListener('click', () => post({type: 'collapse'}));

/* ---------------------------------------------------------------- answer mode, model, new chat */
function paintOpts() {
  document.querySelectorAll('#mode [data-m]').forEach(b => b.classList.toggle('on', b.dataset.m === S.mode));
  const sel = $('#brain');
  sel.innerHTML = S.brains.map(([k, n]) => `<option value="${esc(k)}"${k === S.brain ? ' selected' : ''}>${esc(n)}</option>`).join('');
  sel.classList.toggle('hidden', S.brains.length < 2);
  $('#brainname').textContent = rn('write');
}
function askBrains() {                    // which models are on this computer, and which one is running
  const id = `br${Date.now().toString(36)}${++nid}`;
  owner[id] = key();
  post({type: 'send', msg: {cmd: 'office', op: 'brains', id}});
}
$('#mode').addEventListener('click', e => {
  const b = e.target.closest('[data-m]');
  if (!b)
    return;
  S.mode = b.dataset.m;
  localStorage.setItem('lumi.mode', S.mode);
  paintOpts();
});
$('#brain').addEventListener('change', e => {
  const want = e.target.value, d = D();
  e.target.value = S.brain;                 // stays on the old one until the new one has loaded
  if (d.busy)
    return;
  d.items = [];                             // a new model starts a new chat
  d.history = [];
  request('brain', {brain: want}, 'Switching model…');
});
$('#fresh').addEventListener('click', () => {
  const k = key(), d = D();
  if (d.busy)
    post({type: 'send', msg: {cmd: 'office', op: 'stop'}});
  S.docs[k] = {app: S.app, doc: S.doc, items: [], history: [], busy: null, status: '', studio: null};
  render();
  $('#input').focus();
});
paintOpts();

/* ---------------------------------------------------------------- scan a table from a picture (Calc) */
function scanImage(file) {
  const d = D();
  if (!file || !/^image\//.test(file.type) || d.busy || S.app !== 'calc')
    return;
  if (file.size > 25e6) {
    d.items.push({t: 'err', text: 'That picture is too big (over 25 MB).'});
    return render();
  }
  const rd = new FileReader();
  rd.onload = () => {
    const img = new Image();
    img.onload = () => {                     // a small copy for the chat bubble
      const k = Math.min(1, 520 / img.width), c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      d.items.push({t: 'user', text: 'Turn this table into a sheet.', img: c.toDataURL('image/jpeg', .8)});
      const id = `of${Date.now().toString(36)}${++nid}`;
      owner[id] = key();
      d.busy = id;
      d.status = 'Reading the picture…';
      post({type: 'scan-image', id, doc: S.doc, name: file.name || 'pasted.png', data: rd.result});
      render();
    };
    img.src = rd.result;
  };
  rd.readAsDataURL(file);
}
$('#pic').addEventListener('click', () => $('#picfile').click());
$('#picfile').addEventListener('change', e => {
  scanImage(e.target.files[0]);
  e.target.value = '';
});
document.addEventListener('paste', e => {
  const f = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'))?.getAsFile();
  if (f) {
    e.preventDefault();
    scanImage(f);
  }
});
document.addEventListener('dragover', e => {
  if (S.app === 'calc' && [...(e.dataTransfer?.items || [])].some(i => i.type.startsWith('image/'))) {
    e.preventDefault();
    document.body.classList.add('dropping');
  }
});
document.addEventListener('dragleave', e => {
  if (!e.relatedTarget)
    document.body.classList.remove('dropping');
});
document.addEventListener('drop', e => {
  document.body.classList.remove('dropping');
  const f = [...(e.dataTransfer?.files || [])].find(x => x.type.startsWith('image/'));
  if (f) {
    e.preventDefault();
    scanImage(f);
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape')
    post({type: 'collapse'});
});

render();
post({type: 'page-ready'});

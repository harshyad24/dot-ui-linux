/* DOT-UI · Ghost (local AI in the notch) and Share pages. Data: backend/assistant.py. */
function segRow(title, cur, opts, set) {
  return h('div', {class: 'item', style: 'grid-template-columns: 1fr auto'}, h('div', {class: 'main'}, h('div', {class: 'title'}, title)),
    h('div', {class: 'seg'}, opts.map(([v, l]) => h('button', {class: 'small' + (cur === v ? ' on' : ''), onclick: () => set(v)}, l))));
}

let DEVICE = 'computer';                 // laptop / desktop / computer, from backend device()
const dev = () => DEVICE;

const GhostPage = (() => {
  let root, st, ms;
  async function load() {
    try { [st, ms] = await Promise.all([dotui.call('ghost.state'), dotui.call('models.state').catch(() => null)]); } catch (e) { toast(e.message); return; }
    DEVICE = st.device || DEVICE;
    render();
  }
  const rescan = () => dotui.call('models.state', {fresh: true}).then(r => { ms = r; render(); toast(`Found ${r.models.length} models`); }).catch(e => toast(e.message));
  const KIND = {text: 'TEXT', vision: 'VISION', image: 'PICTURE', voice: 'VOICE'};
  const gb = mb => mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : mb + ' MB';
  // Advice goes by how much graphics memory (VRAM) there is, never by the card's name: a 12 GB RTX 2060 and a 12 GB 3060 get the same tips.
  // Sizes are .gguf files: Q4 ≈ 0.6 GB per billion parameters, Q6 ≈ 0.8, Q8 ≈ 1.05. Only one model is loaded at a time, so each job gets the whole card.
  const TIERS = [0, 4, 6, 8, 12, 16, 20, 24, 32];
  const tierName = t => t ? (t === 32 ? '32 GB +' : t + ' GB') : 'No card';
  const REC = {
    chat: {
      0: '3–4B at Q4 (Qwen3 4B, Gemma 3 4B) on the processor; answers take a few seconds.',
      4: '4B at Q4–Q6 fully on the card; an 8B at Q4 also runs with a little in RAM.',
      6: '8B at Q4–Q5 fully on the card (Qwen3 8B, Llama 3.1 8B). GPT-OSS 20B also runs well with its experts in RAM.',
      8: '8B at Q6–Q8 on the card, or GPT-OSS 20B / Qwen3 30B-A3B with part of the experts in RAM.',
      12: '12–14B at Q5–Q6 on the card (Gemma 3 12B, Qwen3 14B), or GPT-OSS 20B almost entirely on the card.',
      16: 'GPT-OSS 20B fully on the card, 14B at Q8, or a 24B (Mistral Small) at Q4.',
      20: '24B at Q6, Gemma 3 27B at Q4–Q5, or Qwen3 30B-A3B at Q4 on the card.',
      24: '32B at Q4–Q5 (Qwen3 32B), 27B at Q6, or Qwen3 30B-A3B at Q5–Q6.',
      32: '32B at Q6–Q8 on the card; with 64 GB RAM or more, GPT-OSS 120B with its experts in RAM.'},
    write: {
      0: 'The biggest model RAM allows: GPT-OSS 20B runs on the processor with 16 GB RAM (slow, but good writing).',
      4: 'GPT-OSS 20B with most of it in RAM writes better than any 4B; slower to answer.',
      6: 'GPT-OSS 20B (experts in RAM) or Qwen3 30B-A3B; both write like big models and run on 6 GB.',
      8: 'GPT-OSS 20B or Qwen3 30B-A3B with part in RAM, or a 12–14B at Q4.',
      12: 'GPT-OSS 20B almost all on the card, or Qwen3 14B at Q6.',
      16: 'GPT-OSS 20B fully on the card, or a 24B at Q4–Q5.',
      20: 'Gemma 3 27B at Q4–Q5, Qwen3 30B-A3B at Q4, or a 24B at Q6.',
      24: 'Qwen3 32B at Q4–Q5 or Gemma 3 27B at Q6.',
      32: '32B at Q8, or GPT-OSS 120B with experts in RAM (64 GB RAM or more).'},
    design: {
      0: 'Qwen3-VL 2B or 4B on the processor; slow (a minute or more a page).',
      4: 'Qwen3-VL 4B at Q4–Q6 on the card.',
      6: 'Qwen3-VL 8B at Q4 fully on the card, or Q6 with a little in RAM.',
      8: 'Qwen3-VL 8B at Q6–Q8 on the card.',
      12: 'Gemma 3 12B at Q4–Q6, or Qwen3-VL 8B at Q8 with room to spare.',
      16: 'Gemma 3 12B at Q8, Mistral Small 3.2 24B at Q4, or Qwen3-VL 30B-A3B at Q4 with a little in RAM.',
      20: 'Qwen3-VL 30B-A3B at Q4 or Gemma 3 27B at Q4 on the card.',
      24: 'Qwen3-VL 32B at Q4–Q5, or Gemma 3 27B at Q5–Q6.',
      32: 'Qwen3-VL 32B at Q6–Q8.'},
    image: {
      0: 'Stable Diffusion 1.5 only, on the processor (minutes per picture). FLUX is not practical.',
      4: 'Stable Diffusion 1.5 or SDXL; FLUX schnell at Q2–Q3 works but slowly.',
      6: 'FLUX at Q4 (schnell for speed, Kontext to also edit pictures), or SDXL.',
      8: 'FLUX at Q4–Q5, or SDXL with room to spare.',
      12: 'FLUX at Q8: noticeably cleaner detail than Q4.',
      16: 'FLUX at Q8 with the text encoder in better precision.',
      20: 'FLUX at Q8 or FP8, comfortably.',
      24: 'FLUX at FP8/Q8 with everything on the card; full FP16 is just too tight.',
      32: 'FLUX at full FP16, the best quality there is.'},
  };
  const tierOf = mb => { const gb = Math.round((mb || 0) / 1024); let t = 0; for (const x of TIERS) if (x && gb >= x - 0.5) t = x; return t; };
  const TIPS = {
    chat: ['Speed matters most here: you are waiting in the notch. Pick a model that fits the graphics card fully; a bigger one answers better but slower.',
      'Mixture-of-experts models (GPT-OSS 20B, Qwen3 30B-A3B) only use a few billion parameters at once, so they stay quick even when part sits in RAM.',
      'A vision model works here too; it just uses more memory.'],
    write: ['Writing quality grows with the model: use the biggest text model that still runs, even if part of it sits in RAM. Drafts, rewrites, picture plans and theme briefs all come from it.',
      'Quick · Good · Accurate in LibreOffice change how long the model thinks first, on models that can think (GPT-OSS, Qwen3). On other models they only change how long the answer may be.'],
    design: ['Design needs a vision model: Lumi shows it pictures of the real pages and slides. Vision models come with a second file, mmproj-….gguf, next to them.',
      'More parameters give a sharper eye. A text model can be chosen, but it cannot see the pages: the design step will stop and say so.'],
    image: ['Only picture models can go here: FLUX (best) or Stable Diffusion. Text models are never offered.',
      'FLUX Kontext can also edit pictures you already have; plain FLUX and Stable Diffusion only make new ones. FLUX needs ae.safetensors, clip_l.safetensors and a t5xxl file next to it.'],
    voice: ['Parakeet v2 is the most accurate for English. Parakeet v3 understands 25 European languages. Whisper models (whisper.cpp) are the fallback.',
      'Speech to text runs on the processor and needs about 2 GB of RAM, so the graphics card does not matter here. Nothing you say leaves this ' + dev() + '.'],
  };
  function tierList(j, mine) {
    return h('div', {class: 'list'}, ...TIERS.map(t => h('div', {class: 'item', style: 'grid-template-columns: 130px 1fr' + (t === mine ? '' : '; opacity:.55')},
      h('span', {class: 'tag' + (t === mine ? ' safe' : '')}, tierName(t)), h('div', {class: 'main'}, h('div', {class: 'title', style: 'white-space:normal'}, REC[j][t])))));
  }
  function tip(j) {
    const job = ms.jobs[j], mine = tierOf(ms.vram_mb);
    const body = [h('p', {class: 'note', style: 'margin:0'}, job.desc), ...TIPS[j].map(t => h('p', {style: 'margin:0'}, t))];
    if (REC[j]) body.push(
      h('div', {class: 'label bright', style: 'margin-top:6px'}, `FOR THIS ${dev().toUpperCase()} · ${ms.vram_mb ? gb(ms.vram_mb) + ' GRAPHICS MEMORY' : 'NO GRAPHICS CARD FOUND'} · ${gb(ms.ram_mb)} RAM`),
      h('p', {style: 'margin:0'}, REC[j][mine]),
      h('p', {class: 'note', style: 'margin:0'}, 'Advice goes by graphics memory (VRAM), not the card’s name: two cards with the same memory fit the same models; a newer card just runs them faster. More RAM lets a bigger model spill over, more slowly.'),
      h('div', {class: 'label', style: 'margin-top:6px'}, 'BY GRAPHICS MEMORY'), tierList(j, mine));
    modal({title: job.title, body, actions: [{label: 'Close', class: 'primary', onclick: c => c()}]});
  }
  function choose(j) {
    const job = ms.jobs[j];
    const ok = ms.models.filter(m => job.kinds.includes(m.kind));
    const meh = j === 'design' ? ms.models.filter(m => m.kind === 'text') : [];
    let dlg;
    const pick = (id, warn) => {
      const go = () => dotui.call('models.set', {job: j, model: id}).then(r => {
        ms = r; render(); dlg.close();
        const nj = r.jobs[j];
        toast(nj.warning || `${nj.title}: ${nj.using_name || 'nothing'}${nj.auto ? ' (automatic)' : ''}`);
      }).catch(e => toast(e.message));
      if (!warn) return go();
      modal({title: 'Not a vision model', body: [h('p', {style: 'margin:0'}, 'This model cannot see pictures, so it cannot look at your pages and slides. The design step will stop with a warning until you choose a vision model.')],
        actions: [{label: 'Back', class: 'ghost', onclick: c => c()}, {label: 'Use it anyway', class: 'danger', onclick: c => { c(); go(); }}]});
    };
    const row = (m, warn) => h('div', {class: 'item', style: 'grid-template-columns: 74px 1fr auto'},
      h('span', {class: 'tag' + (warn ? ' advanced' : '')}, KIND[m.kind]),
      h('div', {class: 'main'}, h('div', {class: 'title'}, m.name + (m.quant ? ' · ' + m.quant : '')),
        h('div', {class: 'meta'}, (m.size_mb ? gb(m.size_mb) + ' · ' : '') + (warn ? 'cannot see pages' : m.why || ''))),
      h('button', {class: 'small' + (!job.auto && job.chosen === m.id ? ' primary' : ''), disabled: m.fit === 'too-big', onclick: () => pick(m.id, warn)},
        m.fit === 'too-big' ? 'Too big' : !job.auto && job.chosen === m.id ? 'In use' : 'Use'));
    const autoRow = h('div', {class: 'item', style: 'grid-template-columns: 74px 1fr auto'}, h('span', {class: 'tag safe'}, 'AUTO'),
      h('div', {class: 'main'}, h('div', {class: 'title'}, 'Automatic'), h('div', {class: 'meta'}, 'Lumi picks the best one it finds' + (job.auto && job.using_name ? ' · now ' + job.using_name : ''))),
      h('button', {class: 'small' + (job.auto ? ' primary' : ''), onclick: () => pick('')}, job.auto ? 'In use' : 'Use'));
    const body = [h('p', {class: 'note', style: 'margin:0'}, job.desc), h('div', {class: 'list'}, autoRow, ...ok.map(m => row(m)))];
    if (!ok.length) body.push(h('p', {class: 'warn'}, j === 'image' ? 'No picture model found. Text models cannot make pictures, so none are offered here.' : 'No suitable model found on this ' + dev() + '.'));
    else if (j === 'image' && ok.length === 1) body.push(h('p', {class: 'note', style: 'margin:0'}, 'One picture model found: Automatic uses it.'));
    if (j === 'image' || j === 'voice') body.push(h('p', {class: 'note', style: 'margin:0'}, j === 'image' ? 'Only picture models are listed; text models cannot go here.' : 'Only speech-to-text models are listed.'));
    if (meh.length) body.push(h('div', {class: 'label', style: 'margin-top:6px'}, 'TEXT MODELS · CANNOT SEE PAGES'), h('div', {class: 'list'}, ...meh.map(m => row(m, true))));
    dlg = modal({title: job.title, body, actions: [{label: 'Tips', class: 'ghost', onclick: () => tip(j)}, {label: 'Close', onclick: c => c()}]});
  }
  function howTo() {
    const step = (t, ...cmds) => [h('p', {style: 'margin:0'}, t), ...cmds.map(c => h('div', {class: 'cmd'}, c))];
    modal({title: 'Adding models', body: [
      ...step('1 · Put each model in its own folder under ~/models. Lumi also looks in the Hugging Face cache, LM Studio’s folder and ~/whisper.cpp/models.', '~/models/<model-name>/<model>.gguf'),
      ...step('2 · Text and vision models are .gguf files (llama.cpp). Download one quantization, not the whole repository. For example:',
        'pip install -U huggingface_hub', 'hf download ggml-org/gpt-oss-20b-GGUF --local-dir ~/models/gpt-oss-20b',
        'hf download Qwen/Qwen3-VL-8B-Instruct-GGUF --include "*Q4_K_M*" "*mmproj*F16*" --local-dir ~/models/qwen3-vl-8b'),
      ...step('3 · Vision models need their mmproj-….gguf file in the same folder; without it the model counts as text only.'),
      ...step('4 · Picture models: the FLUX .gguf plus ae.safetensors, clip_l.safetensors and a t5xxl file, all in one folder. Stable Diffusion .safetensors files work on their own.',
        '~/models/flux/flux1-kontext-dev-Q4_K_S.gguf  ae.safetensors  clip_l.safetensors  t5xxl_fp16.safetensors'),
      ...step(`5 · Size to your machine: it goes by graphics memory (VRAM), not the card’s name. This ${dev()} has ${ms.vram_mb ? gb(ms.vram_mb) + ' of graphics memory' : 'no graphics card Lumi can use'} and ${gb(ms.ram_mb)} RAM. A file that fits the graphics memory runs at full speed; up to about graphics memory plus half the RAM still works, slower. Each job’s Tips button has advice for every size.`),
      h('div', {class: 'list'}, ...TIERS.map(t => h('div', {class: 'item', style: 'grid-template-columns: 130px 1fr' + (t === tierOf(ms.vram_mb) ? '' : '; opacity:.55')},
        h('span', {class: 'tag' + (t === tierOf(ms.vram_mb) ? ' safe' : '')}, tierName(t)),
        h('div', {class: 'main'}, h('div', {class: 'title', style: 'white-space:normal'}, 'Text: ' + REC.write[t].replace(/\.$/, '')),
          h('div', {class: 'meta', style: 'white-space:normal'}, 'Design: ' + REC.design[t] + ' Pictures: ' + REC.image[t]))))),
      ...step('6 · Press Rescan. New models appear in the list; Automatic keeps choosing until you pick one yourself.'),
      h('p', {class: 'note', style: 'margin:0'}, 'Only download models from sources you trust. Lumi runs them on this ' + dev() + ' and never sends your text anywhere.')],
      actions: [{label: 'Open models folder', class: 'ghost', onclick: () => dotui.call('models.open').catch(e => toast(e.message))}, {label: 'Close', class: 'primary', onclick: c => c()}]});
  }
  function modelsBlock() {
    if (!ms) return [h('p', {class: 'note'}, 'Model list unavailable.')];
    const EFF = {effort: 'Quick · Good · Accurate change thinking depth', thinking: 'Quick turns thinking off; Good and Accurate turn it on', length: 'Quick · Good · Accurate only change answer length'};
    const jobRow = j => {
      const job = ms.jobs[j];
      const meta = [job.using_name ? job.using_name + (job.auto ? ' · automatic' : ' · your choice') : 'none found'];
      if ((j === 'write' || j === 'chat') && EFF[job.effort]) meta.push(EFF[job.effort]);
      return h('div', {class: 'item', style: 'grid-template-columns: 1fr auto auto'},
        h('div', {class: 'main'}, h('div', {class: 'title'}, job.title), h('div', {class: 'meta'}, meta.join(' · ')),
          job.warning ? h('div', {class: 'warn', style: 'margin-top:4px'}, job.warning) : null),
        h('button', {class: 'small ghost', title: 'Which model is best for this', onclick: () => tip(j)}, 'Tips'),
        h('button', {class: 'small', onclick: () => choose(j)}, 'Change'));
    };
    return [
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'MODELS'), h('span', {class: 'label'}, `WHICH AI DOES WHICH JOB · ${gb(ms.vram_mb)} CARD · ${gb(ms.ram_mb)} RAM`)),
      h('div', {class: 'list'}, ...['chat', 'voice', 'write', 'design', 'image'].map(jobRow)),
      h('div', {class: 'row', style: 'gap: 10px; margin: 14px 0'},
        h('button', {class: 'small', onclick: rescan}, 'Rescan'),
        h('button', {class: 'small', onclick: () => dotui.call('models.open').catch(e => toast(e.message))}, 'Open models folder'),
        h('button', {class: 'small', onclick: howTo}, 'How to add models')),
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'FOUND ON THIS ' + dev().toUpperCase()), h('span', {class: 'label'}, `${ms.models.length} MODELS`)),
      h('div', {class: 'list'}, ...ms.models.map(m => h('div', {class: 'item', style: 'grid-template-columns: 74px 1fr auto'},
        h('span', {class: 'tag' + (m.fit === 'too-big' ? ' advanced' : '')}, KIND[m.kind] || m.kind.toUpperCase()),
        h('div', {class: 'main'}, h('div', {class: 'title'}, m.name + (m.quant ? ' · ' + m.quant : '') + (m.mmproj ? ' · sees pictures' : '') + (m.edits ? ' · edits pictures' : '')),
          h('div', {class: 'meta'}, m.why || '')),
        h('span', {class: 'size'}, m.size_mb ? gb(m.size_mb) : '')))),
      h('p', {class: 'note'}, 'Change a model here and the notch and LibreOffice use it from the next request. Only one model is loaded at a time; Lumi swaps them as needed.')];
  }
  const set = k => v => dotui.call('ghost.set', {key: k, value: v}).then(r => { st = r; render(); }).catch(e => toast(e.message));
  const CAN = [
    ['Apps', '“open Brave”, “close Files”, “open text editor and write a shopping list” (instant, no AI needed to open)'],
    ['Web', '“search for …”, “open youtube.com” (opens in Brave)'],
    ['Music', '“play lofi”, “pause”, “next”, “what’s playing?”'],
    ['Settings', '“volume 30”, “brightness 60”, “night light on”, “dark mode”, “wifi off”, “airplane mode on”, “lock”'],
    ['To-do', '“add milk to my list”, “what’s on my list?”, “I finished the milk” (same list as the To-do widget)'],
    ['Widgets', '“will it rain tomorrow?”, “how’s my system doing?”, “brief me”, “battery”'],
    ['Apps', 'works inside Calendar, Clocks, Files, LibreOffice and draw.io: “add a meeting tomorrow at 3”, “set an alarm for 6:30 on weekdays”, “add butter to shopping.txt”, “make a budget spreadsheet”, “make a flowchart of making tea”'],
    ['Writing', 'on selected text: “fix the grammar”, “make it more formal”, “make this shorter”, “summarize this”; “write a thank-you note”'],
    ['Document', 'in Text Editor: “read it”, “replace the third line with …”, “add … at the end”, “sort the list”'],
    ['Timer', '“timer 5 minutes”'],
    ['Questions', 'anything else, answered on this {dev}'],
    ['Sleep', '“I’m done”, “go to sleep”, or F5 again (frees RAM and VRAM)'],
  ];
  function render() {
    const s = st.settings;
    root.replaceChildren(
      h('header', {class: 'page'}, h('div', {}, h('h1', {}, 'Lumi'), h('div', {class: 'label sub'}, `LOCAL AI · ${st.awake ? 'AWAKE (MODEL LOADED)' : 'ASLEEP · PRESS F5'}`))),
      h('div', {class: 'gpu-grid'},
        h('div', {class: 'gpu-card'}, h('span', {class: 'label bright'}, 'BRAIN'), h('div', {class: 'gpu-rows'},
          h('div', {}, h('span', {class: 'dim'}, 'Model'), h('span', {}, ms && ms.jobs.chat.using_name ? ms.jobs.chat.using_name + ' · on this ' + dev() : st.chat ? 'GPT-OSS 20B · on this ' + dev() : 'no chat model found')),
          h('div', {}, h('span', {class: 'dim'}, 'Memory'), h('span', {}, st.awake ? 'loaded now' : 'nothing loaded')),
          h('div', {}, h('span', {class: 'dim'}, 'Unloads'), h('span', {}, 'F5, “I’m done”, or 10 min unused')))),
        h('div', {class: 'gpu-card'}, h('span', {class: 'label bright'}, 'VOICE'), h('div', {class: 'gpu-rows'},
          h('div', {}, h('span', {class: 'dim'}, 'Speech to text'), h('span', {}, ms && ms.jobs.voice.using_name ? ms.jobs.voice.using_name + ' · offline' : st.voice2 ? 'Silero VAD + Parakeet · offline' : st.voice ? 'whisper.cpp · offline' : 'not installed')),
          h('div', {}, h('span', {class: 'dim'}, 'Microphone'), h('span', {}, 'on only while Lumi is awake')),
          h('div', {}, h('span', {class: 'dim'}, 'Leaves the ' + dev()), h('span', {}, 'nothing'))))),
      ...modelsBlock(),
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'SETTINGS'), h('span', {class: 'label'}, 'APPLY STRAIGHT AWAY')),
      h('div', {class: 'list'},
        segRow('Input', s.input, [['voice', 'Voice'], ['typing', 'Typing']], set('input')),
        segRow('Face', s.face, [['ball', '3D Emoji'], ['cat', 'Cat']], set('face'))),
      h('p', {class: 'note'}, 'Lumi never sends, buys or deletes anything for you, and never overwrites a file. Writing skills paste into the app in front; Ctrl+Z undoes them.'),
      h('p', {class: 'note'}, 'Lumi lives in the notch: press F5 and the notch opens into Lumi; it shares the notch’s timer and to-do list. Notch settings are on the Notch page.'),
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'WRITING TOOLS'), h('span', {class: 'label'}, 'SELECT TEXT · USE AI ON IT')),
      h('div', {class: 'list'},
        segRow('Button next to selected text in Text Editor', s.wtFloat ? 'on' : 'off', [['on', 'On'], ['off', 'Off']], v => set('wtFloat')(v === 'on')),
        segRow('Shortcut in any app', s.wtShortcut, [['<Control><Alt>w', 'Ctrl+Alt+W'], ['<Super>w', 'Super+W'], ['<Control><Alt>g', 'Ctrl+Alt+G'], ['', 'None']], set('wtShortcut')),
        h('div', {class: 'item', style: 'grid-template-columns: 1fr auto'},
          h('div', {class: 'main'}, h('div', {class: 'title'}, 'Lumi menu in LibreOffice (Writer, Calc, Impress)'),
            h('div', {class: 'meta'}, st.libreoffice ? (st.lo_running ? 'Installed · restart LibreOffice to see it if it was open' : 'Installed · Lumi menu and toolbar') : 'Not installed')),
          h('button', {class: st.libreoffice ? 'ghost' : '', onclick: e => {
            e.target.disabled = true; e.target.textContent = st.libreoffice ? 'Removing…' : 'Installing…';
            dotui.call('ghost.lo', {install: !st.libreoffice}).then(r => { st = r; render(); toast(st.libreoffice ? 'Installed · open (or restart) LibreOffice' : 'Removed from LibreOffice'); })
              .catch(er => { toast(er.message); render(); });
          }}, st.libreoffice ? 'Remove' : 'Install'))),
      h('p', {class: 'note'}, 'Proofread and Improve show every change first: underlined in the Writing Tools panel, and as tracked changes in LibreOffice (right-click one to accept or reject). “Describe your change…” takes your own instruction. Everything else replaces the text, and Ctrl+Z undoes it. The writing model loads quietly when needed, without taking over the notch; the text never leaves this ' + dev() + '.'),
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'WHAT YOU CAN SAY')),
      h('div', {class: 'list'}, CAN.map(([k, v]) => [k, v.replace('{dev}', dev())]).map(([k, v]) => h('div', {class: 'item', style: 'grid-template-columns: 110px 1fr'}, h('span', {class: 'tag'}, k.toUpperCase()), h('div', {class: 'main'}, h('div', {class: 'title'}, v))))));
  }
  return { mount(el) { root = el; root.replaceChildren(dotLoader(260, 'WAKING THE PAGE').el); load(); } };
})();

const SharePage = (() => {
  let root, st;
  async function load() { try { st = await dotui.call('qs.state'); } catch (e) { toast(e.message); return; } DEVICE = st.device || DEVICE; render(); }
  function render() {
    root.replaceChildren(
      h('header', {class: 'page'}, h('div', {}, h('h1', {}, 'Share'), h('div', {class: 'label sub'}, st.receive ? `VISIBLE AS “${st.name}”` : 'HIDDEN FROM PHONES'))),
      h('div', {class: 'list'},
        segRow('Receive from Android phones', st.receive ? 'on' : 'off', [['on', 'On'], ['off', 'Off']],
          v => dotui.call('qs.set', {receive: v === 'on'}).then(r => { st = r; render(); toast(v === 'on' ? 'Phones on this Wi-Fi can see the ' + dev() : 'Hidden from phones'); }).catch(e => toast(e.message)))),
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'ACTIONS')),
      h('div', {class: 'row', style: 'gap: 10px'},
        h('button', {onclick: () => dotui.call('qs.send').catch(e => toast(e.message))}, 'Send files to a phone…'),
        h('button', {onclick: () => dotui.call('qs.downloads').catch(e => toast(e.message))}, 'Open Downloads')),
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'HOW IT WORKS')),
      h('p', {class: 'note'}, 'On the phone: tap Share, choose sharing with nearby devices and pick this ' + dev() + '. A window pops up here with the sender, the files and a PIN; check the same PIN shows on the phone and click Accept. Nothing is typed. Files land in ' + tilde(st.downloads) + '.'),
      h('p', {class: 'note'}, 'If the ' + dev() + ' doesn’t show up on someone else’s phone, they set nearby-sharing visibility to “Everyone” (for 10 minutes) on their phone. Both need the same Wi-Fi. Everything stays between the phone and this laptop.'));
  }
  return { mount(el) { root = el; root.replaceChildren(dotLoader(260, 'SHARE').el); load(); } };
})();

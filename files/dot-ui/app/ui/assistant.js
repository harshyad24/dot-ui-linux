/* DOT-UI · Ghost (local AI in the notch) and Share pages. Data: backend/assistant.py. */
function segRow(title, cur, opts, set) {
  return h('div', {class: 'item', style: 'grid-template-columns: 1fr auto'}, h('div', {class: 'main'}, h('div', {class: 'title'}, title)),
    h('div', {class: 'seg'}, opts.map(([v, l]) => h('button', {class: 'small' + (cur === v ? ' on' : ''), onclick: () => set(v)}, l))));
}

const GhostPage = (() => {
  let root, st;
  async function load() { try { st = await dotui.call('ghost.state'); } catch (e) { toast(e.message); return; } render(); }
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
    ['Questions', 'anything else, answered on this laptop'],
    ['Sleep', '“I’m done”, “go to sleep”, or F5 again (frees RAM and VRAM)'],
  ];
  function render() {
    const s = st.settings;
    root.replaceChildren(
      h('header', {class: 'page'}, h('div', {}, h('h1', {}, 'Lumi'), h('div', {class: 'label sub'}, `LOCAL AI · ${st.awake ? 'AWAKE (MODEL LOADED)' : 'ASLEEP · PRESS F5'}`))),
      h('div', {class: 'gpu-grid'},
        h('div', {class: 'gpu-card'}, h('span', {class: 'label bright'}, 'BRAIN'), h('div', {class: 'gpu-rows'},
          h('div', {}, h('span', {class: 'dim'}, 'Model'), h('span', {}, st.chat ? 'GPT-OSS 20B · on this laptop' : 'GPT-OSS not found')),
          h('div', {}, h('span', {class: 'dim'}, 'Memory'), h('span', {}, st.awake ? 'loaded now' : 'nothing loaded')),
          h('div', {}, h('span', {class: 'dim'}, 'Unloads'), h('span', {}, 'F5, “I’m done”, or 10 min unused')))),
        h('div', {class: 'gpu-card'}, h('span', {class: 'label bright'}, 'VOICE'), h('div', {class: 'gpu-rows'},
          h('div', {}, h('span', {class: 'dim'}, 'Speech to text'), h('span', {}, st.voice2 ? 'Silero VAD + Parakeet · offline' : st.voice ? 'whisper.cpp · offline' : 'not installed')),
          h('div', {}, h('span', {class: 'dim'}, 'Microphone'), h('span', {}, 'on only while Lumi is awake')),
          h('div', {}, h('span', {class: 'dim'}, 'Leaves the laptop'), h('span', {}, 'nothing'))))),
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
      h('p', {class: 'note'}, 'Proofread and Improve show every change first: underlined in the Writing Tools panel, and as tracked changes in LibreOffice (right-click one to accept or reject). “Describe your change…” takes your own instruction. Everything else replaces the text, and Ctrl+Z undoes it. GPT-OSS loads quietly when needed, without taking over the notch; the text never leaves this laptop.'),
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'WHAT YOU CAN SAY')),
      h('div', {class: 'list'}, CAN.map(([k, v]) => h('div', {class: 'item', style: 'grid-template-columns: 110px 1fr'}, h('span', {class: 'tag'}, k.toUpperCase()), h('div', {class: 'main'}, h('div', {class: 'title'}, v))))));
  }
  return { mount(el) { root = el; root.replaceChildren(dotLoader(260, 'WAKING THE PAGE').el); load(); } };
})();

const SharePage = (() => {
  let root, st;
  async function load() { try { st = await dotui.call('qs.state'); } catch (e) { toast(e.message); return; } render(); }
  function render() {
    root.replaceChildren(
      h('header', {class: 'page'}, h('div', {}, h('h1', {}, 'Share'), h('div', {class: 'label sub'}, st.receive ? `VISIBLE AS “${st.name}”` : 'HIDDEN FROM PHONES'))),
      h('div', {class: 'list'},
        segRow('Receive from Android phones', st.receive ? 'on' : 'off', [['on', 'On'], ['off', 'Off']],
          v => dotui.call('qs.set', {receive: v === 'on'}).then(r => { st = r; render(); toast(v === 'on' ? 'Phones on this Wi-Fi can see the laptop' : 'Hidden from phones'); }).catch(e => toast(e.message)))),
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'ACTIONS')),
      h('div', {class: 'row', style: 'gap: 10px'},
        h('button', {onclick: () => dotui.call('qs.send').catch(e => toast(e.message))}, 'Send files to a phone…'),
        h('button', {onclick: () => dotui.call('qs.downloads').catch(e => toast(e.message))}, 'Open Downloads')),
      h('div', {class: 'section-h'}, h('span', {class: 'label bright'}, 'HOW IT WORKS')),
      h('p', {class: 'note'}, 'On the phone: tap Share, choose sharing with nearby devices and pick this laptop. A window pops up here with the sender, the files and a PIN; check the same PIN shows on the phone and click Accept. Nothing is typed. Files land in ' + tilde(st.downloads) + '.'),
      h('p', {class: 'note'}, 'If the laptop doesn’t show up on someone else’s phone, they set nearby-sharing visibility to “Everyone” (for 10 minutes) on their phone. Both need the same Wi-Fi. Everything stays between the phone and this laptop.'));
  }
  return { mount(el) { root = el; root.replaceChildren(dotLoader(260, 'SHARE').el); load(); } };
})();

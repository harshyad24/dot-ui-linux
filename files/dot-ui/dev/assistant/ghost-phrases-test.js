// The user's real phrases (from the journal) -> what Ghost does with them, without the model.
function findToggle() { const out = []; const walk = a => { if (a.title === 'Lumi' && a.menu) out.push(a); for (const c of a.get_children?.() ?? []) walk(c); }; walk(Main.panel.statusArea.quickSettings.menu.box); return out[0]; }
async function run() {
  if (globalThis.__gp) await new Promise(() => {}); globalThis.__gp = true;
  for (let i = 0; i < 40 && Main.layoutManager._startingUp; i++) await sleep(250);
  const T = findToggle();
  const S = T._skillsReady();
  for (const p of ["Can you access to-do list?", "What's written in my to-do list?", "What's there in my to-do list?", "Add one thing update AI in to the list",
      "Create my to do list.", "add milk to my to-do list", "add to my list: call mom", "can you add buy eggs to my to do list", "put renew passport on the list",
      "note down pay rent in my to-do list", "how many things are on my to-do list", "Can you tell me the weather?", "Access the widget and tell me the current weather.",
      "Dark mode.", "Light mode.", "Flight mode off", "turn on airplane mode", "what's the weather tomorrow", "play music", "open files"]) {
    const t = p.trim().replace(/[.!?]+$/, '');
    const sk = S.parse(t), r = T._rule(t);
    log2(`${JSON.stringify(p)} -> ${sk ? 'skill ' + JSON.stringify(sk) : r ? 'rule ' + JSON.stringify(r) : 'MODEL'}`);
  }
  const r = T._rule("Add one thing update AI in to the list"); log2('add result: ' + T._tool(r[0], r[1]).text);
  log2('list: ' + T._tool('todo', {op: 'list'}).text.replace(/\n/g, ' / '));
}

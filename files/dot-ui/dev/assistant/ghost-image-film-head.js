// Film of Lumi editing pictures: quick tools + one FLUX Kontext AI edit (real time). Prepended to ghost-mcp-test.js.
const POLL_MAX = 2400;
const TEST_PROMPTS = [
  'remove the background from mug.png',
  'make raccoon.png black and white',
  'crop raccoon.png to a square for instagram',
  'use AI to change the orange mug in mug.png into a blue ceramic mug',
  'now make it a bit brighter',
];
const PICS = GLib.get_home_dir() + '/ghost-mcp-test/Pictures';
{
  GLib.mkdir_with_parents(PICS, 0o755);
  for (const [s, d] of [['ezspain-Ubuntu_Coffee_Mug_Light.png', 'mug.png'], ['cnusr25-Simple_Raccoon_Light.png', 'raccoon.png']])
    Gio.File.new_for_path('/usr/share/backgrounds/' + s).copy(Gio.File.new_for_path(`${PICS}/${d}`), Gio.FileCopyFlags.OVERWRITE, null, null);
}
function newestPic() {
  const e = Gio.File.new_for_path(PICS).enumerate_children('standard::name,time::modified', 0, null); let inf, best = null, bt = 0;
  while ((inf = e.next_file(null))) { const t = inf.get_attribute_uint64('time::modified'); if (t >= bt) { bt = t; best = PICS + '/' + inf.get_name(); } }
  return best;
}
let filmCap; const filmKids = [];
function filmSpawn(argv) { const p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE); filmKids.push(p);
  GLib.file_set_contents(OUTDIR + '/pids', filmKids.map(k => k.get_identifier()).filter(Boolean).join(' ')); }
function filmCaption(t) {
  if (!filmCap) {
    filmCap = new St.Label({style: 'background-color: rgba(0,0,0,0.85); color: white; font-size: 16pt; font-weight: 600; padding: 12px 22px; border-radius: 16px;'});
    Main.layoutManager.uiGroup.add_child(filmCap);
  }
  filmCap.text = t; filmCap.visible = !!t;
  GLib.idle_add(GLib.PRIORITY_DEFAULT, () => { filmCap.set_position(Math.round((global.stage.width - filmCap.width) / 2), global.stage.height - 150); return false; });
}
function filmWins(re) { return global.get_window_actors().map(a => a.meta_window).filter(w => re.test(w.get_wm_class() ?? '') || re.test(w.title ?? '')); }
async function filmShow(argv, re, secs) {
  Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE);
  for (let i = 0; i < 40 && !filmWins(re).length; i++) await sleep(250);
  await sleep(secs * 1000);
  for (const w of filmWins(re)) w.delete(global.get_current_time());
  await sleep(600);
}
const FILM = {
  async start(T) {
    filmSpawn(['pipewire']); await sleep(800); filmSpawn(['wireplumber']); await sleep(2500);
    this.proxy = Main.screenshotUI._screencastProxy;
  },
  async before(T, p) {
    if (!this.rec) {
      await this.proxy.ScreencastAsync(OUTDIR + '/lumi-images', {'draw-cursor': new GLib.Variant('b', false), 'framerate': new GLib.Variant('i', 30)});
      this.rec = true;
      filmCaption('Lumi edits pictures · quick tools (instant) and FLUX Kontext (AI)');
      await sleep(3500);
      filmCaption('The test pictures:'); await filmShow(['loupe', PICS + '/mug.png'], /loupe|mug/i, 3);
    }
    filmCaption(/use AI/.test(p) ? `You: “${p}”  ·  AI edit: Lumi pauses its chat model, FLUX uses the GPU (real time, about 3 min)` : `You: “${p}”`);
    await sleep(1500);
  },
  async after(T, p) {
    await sleep(2000);
    const pic = newestPic();
    if (pic) { filmCaption('Result: ' + pic.replace(GLib.get_home_dir() + '/ghost-mcp-test', '~')); await filmShow(['loupe', pic], /loupe|png|jpg|image/i, 4); }
  },
  async stop(T) {
    filmCaption('Every edit is a new file next to the original · nothing is overwritten');
    await sleep(3500); filmCaption('');
    await this.proxy.StopScreencastAsync();
  },
};

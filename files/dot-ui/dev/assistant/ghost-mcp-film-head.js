// Film of Ghost using apps through MCP. Prepended to ghost-mcp-test.js (which runs the prompts).
const TEST_PROMPTS = [
  'add a meeting with Priya tomorrow at 3pm for 30 minutes',
  'move the meeting with Priya to 4pm',
  'set an alarm for 6:30 am on weekdays',
  'what time is it in Tokyo',
  'create a file called shopping.txt in Documents with milk, bread and eggs, one per line',
  'add butter to shopping.txt',
  'make a new spreadsheet with my monthly budget: rent 900, food 300, transport 120, and a total row with a formula',
  'save the spreadsheet as budget.xlsx in documents',
  'open libreoffice writer and write a short letter to my landlord about a broken heater',
  'make a flowchart in draw.io of making tea',
];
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
    // a fresh LibreOffice profile: skip the first-run welcome and tip of the day (the real one has seen them)
    const lo = GLib.get_user_config_dir() + '/libreoffice/4/user';
    GLib.mkdir_with_parents(lo, 0o700);
    GLib.file_set_contents(lo + '/registrymodifications.xcu', `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<item oor:path="/org.openoffice.Setup/Office"><prop oor:name="ooSetupInstCompleted" oor:op="fuse"><value>true</value></prop></item>
<item oor:path="/org.openoffice.Setup/Product"><prop oor:name="ooSetupLastVersion" oor:op="fuse"><value>99.9</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item>
<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="ShowTipOfTheDay" oor:op="fuse"><value>false</value></prop></item>
</oor:items>`);
    this.proxy = Main.screenshotUI._screencastProxy;
  },
  async before(T, p) {
    if (!this.rec) {
      await this.proxy.ScreencastAsync(OUTDIR + '/ghost-apps', {'draw-cursor': new GLib.Variant('b', false), 'framerate': new GLib.Variant('i', 30)});
      this.rec = true;
      filmCaption('Ghost works inside apps through MCP tool servers');
      await sleep(3000);
    }
    filmCaption(`You: “${p}”`);
    await sleep(1200);
  },
  async after(T, p) {
    await sleep(2500);
    if (/move the meeting/.test(p)) { filmCaption('In GNOME Calendar:'); await filmShow(['gnome-calendar'], /calendar/i, 5); }
    if (/alarm for/.test(p)) {
      new Gio.Settings({schema_id: 'org.gnome.clocks.state.window'}).set_string('panel-id', 'alarm'); Gio.Settings.sync();
      for (let i = 0; i < 20; i++) { await sleep(250); }
      filmCaption('In Clocks:'); await filmShow(['gnome-clocks'], /clocks/i, 4);
    }
    if (/add butter/.test(p)) { filmCaption('The file:'); await filmShow(['gnome-text-editor', '--new-window', GLib.get_home_dir() + '/ghost-mcp-test/Documents/shopping.txt'], /text.?editor|shopping/i, 4); }
    if (/save the spreadsheet/.test(p)) { await sleep(1500); for (const w of filmWins(/calc|budget|soffice|libreoffice/i)) w.minimize(); await sleep(800); }
    if (/landlord/.test(p)) { await sleep(5000); for (const w of filmWins(/writer|untitled|soffice|libreoffice/i)) w.minimize(); await sleep(800); }
    if (/draw\.io/.test(p)) {
      // draw.io (a snap) can not start inside this private test session; the real draw.io renders the file outside it
      const dir = GLib.get_home_dir() + '/ghost-mcp-test/Documents';
      let png = null;
      for (let i = 0; i < 240 && !png; i++) {
        await sleep(500);
        const e = Gio.File.new_for_path(dir).enumerate_children('standard::name', 0, null); let inf;
        while ((inf = e.next_file(null))) if (inf.get_name().endsWith('.png')) png = dir + '/' + inf.get_name();
      }
      if (png) { filmCaption('The .drawio file Ghost made, as draw.io draws it:'); await filmShow(['loupe', png], /loupe|image|png/i, 7); }
    }
  },
  async stop(T) {
    filmCaption('Nothing was deleted or overwritten · every change can be undone');
    await sleep(3500); filmCaption('');
    await this.proxy.StopScreencastAsync();
  },
};

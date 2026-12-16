// Lumi AI picture edit (FLUX Kontext), real model: GPT-OSS pauses, FLUX edits, GPT-OSS comes back for the follow-up.
const POLL_MAX = 2400;
const TEST_PROMPTS = [
  'use AI to change the orange mug in mug.png into a blue ceramic mug',
  'now make it black and white',
];
{
  const box = GLib.get_home_dir() + '/ghost-mcp-test/Pictures';
  GLib.mkdir_with_parents(box, 0o755);
  Gio.File.new_for_path('/usr/share/backgrounds/ezspain-Ubuntu_Coffee_Mug_Light.png').copy(Gio.File.new_for_path(`${box}/mug.png`), Gio.FileCopyFlags.OVERWRITE, null, null);
}

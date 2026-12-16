// Lumi image editing (quick tools), real model. Prepended to ghost-mcp-test.js. Test pictures are Ubuntu wallpapers.
const TEST_PROMPTS = [
  'what pictures do I have',
  'remove the background from mug.png',
  'make mug.png black and white',
  'now make it a bit brighter',
  'crop raccoon.png to a square',
  'resize raccoon.png for instagram',
  'make raccoon.png warmer and more vivid',
  'rotate mug.png 90 degrees',
  'convert raccoon.png to jpg under 300 KB',
  'brightness up',
];
{
  const box = GLib.get_home_dir() + '/ghost-mcp-test/Pictures';
  GLib.mkdir_with_parents(box, 0o755);
  for (const [src, dst] of [['ezspain-Ubuntu_Coffee_Mug_Light.png', 'mug.png'], ['cnusr25-Simple_Raccoon_Light.png', 'raccoon.png']])
    Gio.File.new_for_path('/usr/share/backgrounds/' + src).copy(Gio.File.new_for_path(`${box}/${dst}`), Gio.FileCopyFlags.OVERWRITE, null, null);
}

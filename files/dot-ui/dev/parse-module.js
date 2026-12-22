// Dev tool: syntax-check an ES module (gjs ~/dot-ui/dev/parse-module.js FILE)
const [path] = ARGV;
const GLib = imports.gi.GLib;
const src = new TextDecoder().decode(GLib.file_get_contents(path)[1]);
try { Reflect.parse(src, {target: 'module'}); print('ok ' + path); } catch (e) { print('ERR ' + path + ': ' + e); }

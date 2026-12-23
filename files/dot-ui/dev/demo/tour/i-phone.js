// Phone: the demo phone (made-up people, DOTUI_PHONE_FAKE=1) - the app's tabs, then a call that rings in the notch
// and is answered, muted and hung up from there while the app shows the call.
const PHONE = GLib.get_home_dir() + '/dot-ui/phone';
function findClass(actor, cls) {
  if (actor.has_style_class_name?.(cls) && actor.mapped) return actor;
  for (const c of actor.get_children()) { const r = findClass(c, cls); if (r) return r; }
  return null;
}
function phoneCall(method, params = {}) {
  return new Promise(res => Gio.DBus.session.call('org.dotui.PhoneService', '/org/dotui/PhoneService', 'org.dotui.PhoneService',
    'Call', new GLib.Variant('(ss)', [method, JSON.stringify(params)]), null, Gio.DBusCallFlags.NONE, 5000, null,
    (c, r) => { try { c.call_finish(r); res(true); } catch (e) { log2('call ' + method + ' ' + e); res(false); } }));
}
async function clickClass(cls, ms = 500) {
  const a = findClass(Main.layoutManager.uiGroup, cls);
  ok(!!a, 'found ' + cls);
  if (!a) return false;
  await goTo(a, ms); await sleep(150); await click(); return true;
}
async function run() {
  await settle();
  hideNetworkName();
  spawnApp(['python3', PHONE + '/phone_daemon.py'], {DOTUI_PHONE_FAKE: '1'});
  await sleep(2500);
  spawnApp(['python3', PHONE + '/phone.py'], {DOTUI_PHONE_FAKE: '1', PHONE_TEST: GLib.get_home_dir() + '/dot-ui/dev/phone/film-page.js'});
  const win = await waitWin(w => /phone/i.test((w.get_title() ?? '') + (w.get_wm_class() ?? '')), 60000);
  ok(!!win, 'phone window');
  if (!win) return finish();
  win.move_resize_frame(false, 380, 150, 1160, 760);
  win.activate(global.get_current_time());
  ptr.notify_absolute_motion(now(), 1919, 1079);
  await rec('09-phone');
  await caption('Phone: calls and texts from your Android or iPhone, over Bluetooth. No app on the phone.');
  await sleep(4200);
  await caption('Contacts, recent calls and messages sync when the phone connects, and are erased when it leaves');
  await sleep(9000);
  await caption('Nothing is saved on the laptop: demo phone, made-up people');
  await sleep(4800);
  hideCaption();
  await sleep(800);
  await phoneCall('fake_incoming', {number: '+15550101'});
  await caption('A call rings in the notch');
  await sleep(2600);
  await snap('ringing');
  await clickClass('dn-callbtn-answer', 700);
  await caption('Answer, mute and hang up from the notch; your voice is cleaned of noise and echo');
  await sleep(3500);
  await snap('on-call');
  await clickClass('dn-callbtn-mute', 500);
  await sleep(1800);
  await clickClass('dn-callbtn-mute', 400);
  await sleep(2500);
  await clickClass('dn-callbtn-end', 500);
  hideCaption();
  await sleep(2500);
  await cut();
  finish();
  stopUnits();
  kids.forEach(k => { try { k.force_exit(); } catch (e) {} });
}

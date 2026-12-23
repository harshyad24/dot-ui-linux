// Film script for the Phone app (PHONE_TEST): walks the tabs with the demo phone. Made-up people only.
(async () => {
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const tab = t => document.querySelector(`[data-tab="${t}"]`)?.click();
  await sleep(2500);
  // dial a few digits on the keypad
  for (const k of ['5', '5', '5', '0', '1', '0', '4']) {
    [...document.querySelectorAll('#tab-keypad button')].find(b => b.textContent.trim().startsWith(k))?.click();
    await sleep(170);
  }
  await sleep(1300);
  tab('recents'); await sleep(2600);
  tab('contacts'); await sleep(2600);
  tab('messages'); await sleep(1200);
  document.querySelector('#threads .row')?.click(); await sleep(3200);
  tab('setup'); await sleep(2600);
  tab('keypad');
})();

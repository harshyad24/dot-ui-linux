# dot-ui Phone

Calls and text messages from your phone on this computer, over Bluetooth only. Nothing is installed on the
phone and no KDE Connect: it uses the standard profiles a car kit uses, so it works with Android and iPhone.

| | Bluetooth profile | Here |
|---|---|---|
| Calls (dial, answer, decline, hang up, keypad, mute, caller name) | HFP hands-free | PipeWire's call service `org.pipewire.Telephony`, switched on by `51-dot-ui-phone.conf` |
| Call audio | HFP | `pw-loopback`: phone voice → speakers, microphone → phone (only during a call). Your voice goes through WebRTC voice processing (PipeWire echo-cancel: noise removal, echo removal, level control); the built-in mic boost is lowered during the call and put back after |
| Contacts, recent calls | PBAP | BlueZ `obexd` |
| Messages (read, send) | MAP | BlueZ `obexd` |

Files: `phone_daemon.py` (service, `org.dotui.PhoneService` on the session bus, user unit `dot-ui-phone.service`),
`phone.py` + `ui/` (the app), `icons/`, `install.sh` / `uninstall.sh [--forget]`.
**Temporary memory:** contacts, recent calls and messages live only in the service's memory while the phone is
connected; nothing is written to disk and all of it is erased when the phone disconnects. Log (no names, numbers
or message text): `~/.cache/dot-ui/phone.log`.

**Remove a phone:** Setup › *Phones paired with this computer* › **Remove** unpairs it (BlueZ `RemoveDevice`), not just a
disconnect: the pairing keys are deleted, anything synced is erased, and it is no longer the chosen phone. It does
not reconnect by itself; pair it again in Settings › Bluetooth to use it. Not allowed during a call.

When the phone connects, contacts, recent calls and messages sync by themselves (messages are checked again every
minute, and new ones show a notification). An incoming call shows in the notch with Answer / Decline (a notification when the notch is off); during a call
the notch shows the timer, mute and hang up. Call audio is standard quality (wideband corrupts on the Intel 9560).
Sending a message or calling only ever happens on your click.

Limits of Bluetooth: no video calls, no WhatsApp or chat apps, no pictures in messages. iPhone shares only the
messages that arrive while it is connected, and needs *Sync Contacts* and *Show Notifications* turned on for this
computer (Settings › Bluetooth › ⓘ).

Demo (no Bluetooth): `DOTUI_PHONE_FAKE=1 python3 phone_daemon.py &` then `DOTUI_PHONE_FAKE=1 python3 phone.py`
(stop the real service first: `systemctl --user stop dot-ui-phone`).

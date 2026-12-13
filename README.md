# dot-ui-linux: a Nothing-inspired GNOME desktop with macOS touches

> **Unofficial fan project.** Inspired by the look of Nothing OS. Not affiliated with, endorsed by
> or connected to Nothing Technology Limited. No Nothing fonts, logos or apps are included.

Everything customised on this Ubuntu install (Dec 2–11 2026): the theme, icons, fonts,
desktop widgets (incl. Screen Time and weather forecast), Glyph Matrix, display switcher,
the DOT-UI Quick Settings tiles (Storage, Wellbeing, GPU), paged Quick Settings,
the Cartouche Dynamic Island, an optional macOS-style boot splash, and the GNOME settings
that tie them together.

Made on **Ubuntu 26.04, GNOME Shell 50** (MSI GF65 Thin, i7-9750H + RTX 2060).
Built and tested on Ubuntu, but nothing in it is tied to Ubuntu: it needs **GNOME Shell 48–50**,
so it should also work on Fedora, Arch, Debian and others (untested there; see *Other distros*). Other PCs are fine too; see *Hardware notes*.

---

## Preview

![Full demo: music and a timer in the Dynamic Island, a smart stack, the battery card, paged Quick Settings, light and dark](Preview/Full%20Demo.gif)

🎬 Full-quality video (1080p, 79 s): **[Preview/Full Demo.mp4](Preview/Full%20Demo.mp4)**. In order:

1. Music in the Dynamic Island: hover the top bar for the controls, next track, pause and play.
2. The built-in timer and stopwatch, started with `cartouche timer 1m` and `cartouche stopwatch`: +1:00 and laps.
3. A pop-up dropping just below the top bar.
4. A smart stack turning as you scroll (battery ↔ weather).
5. The battery card switching between its 40 dots and the last 24 hours.
6. Paged Quick Settings with the DOT-UI tiles (Storage, Wellbeing, GPU).
7. Light ↔ dark, with every widget following.

| Dark | Light |
|---|---|
| ![Dark mode](Preview/Dark%20mode.png) | ![Light mode](Preview/Light%20mode.png) |

<details>
<summary>First demo (v1)</summary>

![v1 demo: widgets, paged Quick Settings and the switch between light and dark](Preview/Main%20Menu.gif)

Video: **[Preview/Main Menu.webm](Preview/Main%20Menu.webm)**.
</details>

<sub>The full demo was recorded with the scripted run in `files/dot-ui/dev/demo`: the real extensions
in a headless GNOME Shell, driven by a virtual mouse. Music: Satie, *Gymnopédies* No. 1 and 2, played
by Michael Laucke; cover: Suzanne Valadon, *Portrait of Erik Satie*. Both are public domain, from
Wikimedia Commons.</sub>

`Preview/` is just for looking. The installer ignores it.

---

## What's new

### v2.2 · 13 Dec 2026
* **FUSION_OS is now called dot-ui**, the project's name: the folder is `~/dot-ui`, the extension
  `dot-ui@local`, the window and tiles say DOT-UI. `install.sh` moves an older FUSION_OS install
  over by itself and keeps its Wellbeing history and GPU choices.
* **Widgets page in dot-ui**: a gallery of every desktop widget with live previews. Drag a card out
  of the window and drop it anywhere on the desktop; add, remove and turn widgets (horizontal /
  vertical) there too. Every widget setting (theme, weather city and units, photo folder, glyph…)
  now has a proper control instead of editing `config.json`. Right-click a widget → Widget Settings…
  opens it.

### v2.1 · 12 Dec 2026
* New full demo in `Preview/` (GIF + 1080p MP4) covering every feature, music included.
* `files/dot-ui/dev/demo`: the recorder behind it. It runs your real setup in a headless GNOME
  Shell and films a scripted walkthrough; your live settings are never touched.

### v2 · 11 Dec 2026
**Desktop widgets**
* **Smart stacks:** drop a widget on another of exactly the same size and they become one stack. Move
  the pointer over it and scroll to turn it like a Ferris wheel (dots show which card is up).
  Right-click → *Take … Out of Stack* or *Unstack All*.
* **Battery, redesigned:** a 340×246 card (the size of the weather card) with a dot-matrix percentage,
  time left and the clock time it runs out ("until") or is full, 40 charge dots or the last 24 hours
  of charge (click to switch), the change since you plugged in or unplugged, watts, live current in mA
  and battery health. Right-click → *Compact Battery* brings back the rings (they also show
  Bluetooth device batteries).
* **Screen Time, horizontal layout:** today's total and your daily average on the left, your top 3
  apps with their share of the day on the right, the hourly dots below. The vertical layout is unchanged.
* A widget that changes size now moves to a free spot instead of covering another one.

**Display**
* With an external screen in use (Extend, Duplicate or Second screen only), closing the lid keeps the
  laptop on. Unplug HDMI or choose *PC screen only* and the lid suspends as usual.

**Quick Settings pages**
* Fixed a white line (dark in the light theme) that flashed over the battery percentage when changing page.
* The new page now slides in as intended.

**Cartouche Dynamic Island** (local changes)
* Notification, Bluetooth, charging and Do Not Disturb pop-ups float just below the top bar instead
  of touching it. Music and volume stay in the bar.
* Built-in **timer and stopwatch**: a countdown next to the clock, controls when you hover the top bar,
  presets (including GNOME Clocks' saved timers) from the new orange button, an alarm card when a timer
  ends, and terminal commands `cartouche timer 5m` and `cartouche stopwatch`.

**Boot**
* Startup sound tried with a new chime, then switched off again: it didn't match the splash. Boot stays silent.

**Backup**
* Also collects `dot-ui/dev`, the headless test setup used to check every change.

### v1.1 · 5 Dec 2026
* Boot splash: the progress bar always reaches 100%, moves smoothly in real time, finishes as the
  login screen starts and never delays the boot.

### v1 · 5 Dec 2026
* First release: theme, icons, fonts, desktop widgets, Glyph Matrix, display switcher, DOT-UI tiles,
  paged Quick Settings, Cartouche, boot splash and one-command setup.

---

## Quick start

```bash
git clone https://github.com/harshyad24/dot-ui-linux.git
cd dot-ui-linux
./install.sh
```
Then **log out and back in**. That's it.

* No `sudo`. It changes only files in your home folder.
* Before replacing anything, it saves your current state and prints an **undo** command
  (`~/.local/share/nothing-setup-backups/<date>/restore.sh`).
* You can run it as many times as you like. Run it again after installing new snap
  apps (Brave, Steam…) so they get the same window buttons too.

| Option | What it does |
|---|---|
| `./install.sh --dry-run` | Shows every step and changes nothing |
| `./install.sh --check` | Compares this computer with the backup ("40 identical, 0 different") |
| `./install.sh --with-data` | Also restores your Wellbeing screen-time history and app limits |
| `./install.sh --no-settings` | Installs the files only and leaves GNOME settings alone |

### What `install.sh` does (and doesn't)

* **Downloads nothing.** No `curl`, `wget`, `apt`, snap or flatpak. It only copies files that are in
  this repo (theme, icons, fonts, GNOME extensions, widget config, the `cartouche` command) into your
  home folder: `~/.themes`, `~/.local/share/…`, `~/.config/…`, `~/.local/bin` and `~/dot-ui`.
* **Never uses `sudo`** and refuses to run as root. It doesn't touch `/etc`, drivers, GRUB or the boot splash
  (the boot splash is a separate, optional script you run yourself).
* **Saves first:** your current files and settings go to `~/.local/share/nothing-setup-backups/<date>/`
  with a `restore.sh` that puts everything back.
* **Changes about 17 GNOME settings** (fonts, accent colour, window buttons, dock, top bar, enabled
  extensions). Skip them with `--no-settings`; see every step with `--dry-run`.
* **Doesn't install packages.** If a few optional ones are missing (`python3-gi`, `zenity`,
  `power-profiles-daemon`…), it prints the command and lets you decide.
* It's plain Bash: read it before running it, it's [one file](install.sh).

**What goes online after installing** (the extensions, not the installer):

| What | Service | When |
|---|---|---|
| Weather and forecast | [open-meteo.com](https://open-meteo.com) (city name → coordinates, then the forecast) | every 30 min while the widget is on |
| Media widget cover art | YouTube search + thumbnail, with the track title and channel | only for music playing **in a browser** that has no cover art. Turn it off with `"youtubeThumbnails": false` in `~/.config/nothing-widgets/config.json` |
| Cover art in the Dynamic Island and media widget | the web address your music player gives for the cover (e.g. Spotify's image server) | when a track has online cover art |
| "Use My Location" (weather) | GNOME Location Services | off by default |

Nothing else phones home: no analytics, no accounts, no update checks.

### Other distros

The installer only hard-requires GNOME Shell. The Ubuntu-flavoured parts are the package check
(uses `dpkg`; elsewhere it just warns) and the dock settings, which are for Ubuntu Dock: on other
distros install **Dash to Dock** instead. Reports from Fedora/Arch users are welcome.

No git? Download the ZIP from the green **Code** button on GitHub, extract it, and run `./install.sh` inside.

---

## Starting from a fresh Ubuntu install

1. Install Ubuntu. In the installer, tick **"Install third-party software for graphics
   and Wi-Fi hardware"**. That installs the NVIDIA driver, which the GPU tile and the
   performance widget need.
   *(Dual-boot: the earlier 8 GB "merge free space into Ubuntu" step was a one-off
   partition fix and needs no repeating.)*
2. Optional packages. Most are already on Ubuntu, and the installer tells you if any are missing:
   ```bash
   sudo apt install python3-gi gir1.2-gtk-3.0 gir1.2-webkit2-4.1 zenity \
                    power-profiles-daemon switcheroo-control
   ```
3. Copy this folder (or the `.tar.gz`) to the new system, then run `./install.sh`.
4. Log out and back in.
5. Check: `./install.sh --check`.
6. Optional extras that need `sudo` (the installer never uses sudo itself):
   ```bash
   sudo ~/dot-ui/boot/fast-boot.sh           # boot straight to Ubuntu, no GRUB menu (tap Esc for Windows)
   sudo ~/dot-ui/plymouth-mac/install.sh     # macOS-style boot (silent; add --with-chime for a startup sound)
   ```
   Undo: `sudo ~/dot-ui/boot/fast-boot.sh --undo`, `sudo ~/dot-ui/plymouth-mac/restore.sh`.

---

## What you get

### Look
| Item | Where it goes |
|---|---|
| **Nothing-macOS** GTK theme, dark + **Nothing-macOS-Light** (the switch follows Settings → Appearance) | `~/.themes/` |
| **WhiteSur-grey** icons, **WhiteSur-cursors** | `~/.local/share/icons/` |
| Fonts: Space Grotesk, Space Mono, Doto (included); Ndot, NType 82 (Nothing's fonts, **not included**, see below) | `~/.local/share/fonts/nothing/` |
| macOS-style window buttons and red accent for GTK 3/4 apps (`gtk.css`, `settings.ini`) | `~/.config/gtk-3.0`, `~/.config/gtk-4.0` |
| The same style inside snap apps (symlinks) | `~/snap/<app>/current/.config/gtk-*` |
| Wallpapers (Nothing dots, dark/light) | `~/.local/share/backgrounds/` |
| VS Code native title bar (`window.titleBarStyle: native`) | VS Code `settings.json` |

### GNOME settings (dconf)
* Interface: red accent, dark style, Space Grotesk 11 / Space Mono 11, theme, icons, cursor,
  weekday in the clock.
* Windows: buttons `minimize, maximize, close` with the app menu on the left (macOS order);
  bold Space Grotesk titles; GNOME edge-tiling off (tiling-assistant settings kept).
* Dock (Ubuntu Dock): at the bottom, auto-hide, 44 px icons, translucent black, red
  running-app dots.
* Desktop icons start bottom-left; dimmed tray icons; User Themes set to Nothing-macOS.
* Enabled extensions and favourite apps in the dock. Extensions you already have stay on.

### Extensions (`~/.local/share/gnome-shell/extensions/`)
| Extension | What it does |
|---|---|
| **nothing-widgets@local** | Desktop widgets: large/digital/analog clock, date, battery, weather (with 5-day forecast and optional *Use My Location*), media, photo, performance (CPU/GPU/RAM), **Screen Time**, **Glyph Matrix**. Right-click a widget for layout (vertical/horizontal), size, Add Widget and Widget Settings. Drag a widget to move it. **Smart stacks:** drop a widget on another of exactly the same size to stack them, then scroll over the stack to turn it like a Ferris wheel (right-click → *Take … Out of Stack* / *Unstack All*). **Battery** is a detailed 340×246 card by default: dot-matrix %, time left and "until", 40 charge dots or the last 24 h graph (click to switch), change since plugging in/out, watts, live mA and battery health; right-click → *Compact Battery* for the old rings (which also show Bluetooth device batteries). **Screen Time (horizontal)** shows today's total, your average and the top 3 apps. A widget that changes size moves to a free spot instead of covering others. |
| **nothing-display@local** | Display tile in Quick Settings plus **Super+P** switcher (laptop / HDMI / both). While an external screen is in use, closing the lid keeps the computer on (a logind lid-switch inhibitor); unplug or choose *PC screen only* and the lid suspends as usual. |
| **dot-ui@local** | Quick Settings tiles: **Storage** (space, cleanup), **Wellbeing** (per-app screen time, daily limits), **GPU** (Intel/RTX status, power profile, which apps use the RTX). "Details…" opens the full DOT-UI window. |
| **quick-pages@local** | Quick Settings tiles show 3 rows at a time with page dots, like Windows 11. Change page with the mouse wheel, by dragging anywhere over the tiles (left/right/up/down), or by clicking a dot. The page slide-in animates the new page (fixed: a one-frame line used to flash over the battery percentage). |
| **cartouche@dabane-ghassan.github.io** | Dynamic Island (third-party, [Cartouche](https://github.com/dabane-ghassan/cartouche), reviewed before install): the top-bar clock becomes a living pill for media, volume, notifications, charging. Hover it or press Ctrl+Alt+I. **Local changes** (an upstream Cartouche update overwrites them): pop-ups for notifications, Bluetooth, charging and Do Not Disturb float just below the top bar (music and volume stay in it), and a built-in **timer and stopwatch**: countdown in the pill, controls on hover, presets from the footer button (incl. GNOME Clocks' saved timers), an alarm card when a timer ends, and `cartouche timer 5m` / `cartouche stopwatch [lap\|pause\|reset]`. |
| **user-theme** | Applies the Nothing-macOS shell theme. |

### Data and config
| Item | Location |
|---|---|
| Widget layout, city, theme mode, current glyph | `~/.config/nothing-widgets/config.json` |
| Display switcher setup (ultrawide on HDMI-1) | `~/.config/nothing-widgets/display.json` |
| **8 imported Glyph Museum glyphs** (community designs, each file links to its post and author) | `~/.config/nothing-widgets/glyphs/` |
| GPU profile + per-app GPU choices | `~/.config/dot-ui/gpu.json` |
| DOT-UI app (Python backend + HTML UI) | `~/dot-ui/app/` |
| Hidden launcher used by "Details…" | `~/.local/share/applications/org.dotui.Suite.desktop` |
| Cartouche control command + launcher | `~/.local/bin/cartouche`, `~/.local/share/applications/io.github.dabane_ghassan.Cartouche.desktop` |
| Boot extras (need `sudo`, see step 6 above) | `~/dot-ui/boot/` (fast boot), `~/dot-ui/plymouth-mac/` (macOS-style splash) |
| Wellbeing history (only with `--with-data`) | `~/.local/share/dot-ui/wellbeing.db` |

Paths in the package use the placeholder `/home/USER`; the installer rewrites them to your
home folder.

---

## Hardware notes (when installing on a different PC)

* **Display tile / Super+P**: `display.json` describes this laptop plus an HDMI ultrawide.
  On another PC, open the tile once and pick the modes again. Or delete `display.json`
  and it gets rebuilt.
* **GPU tile**: needs an NVIDIA + Intel/AMD hybrid laptop with the NVIDIA driver.
  Without NVIDIA it shows the integrated GPU only, and nothing breaks.
  *Per-app "Run on RTX"* choices are stored as small overrides in
  `~/.local/share/applications`. They are recreated the first time you choose again.
  They aren't copied, because the app list differs per PC.
* **Performance widget**: GPU stats come from `nvidia-smi` and read only while the RTX is awake,
  so it does not wake the GPU itself.
* **Gaming (MSI GF65)**: games run well on the **external monitor**. Its HDMI port is
  wired straight to the RTX 2060, so games there always use the graphics card. The
  **laptop screen** belongs to the Intel GPU, so games there need PRIME offload. Set the game's
  Steam launch options to
  `__NV_PRIME_RENDER_OFFLOAD=1 __VK_LAYER_NV_optimus=NVIDIA_only __GLX_VENDOR_LIBRARY_NAME=nvidia %command%`
  (or set Steam itself to *RTX* in the GPU tile). Some games still fail on the laptop panel.
  If one does, play it on the external display.
* **Weather**: right-click → Widget Settings (dot-ui → Widgets) to set your city, or right-click →
  *Use My Location* to follow your position (needs Settings → Privacy → Location Services on).
  *Hide Forecast* gives the small card back. Uses open-meteo.com.
* **Boot splash**: `~/dot-ui/plymouth-mac` uses the Ubuntu logo and scales to any screen.
  `fast-boot.sh` is only useful on dual-boot PCs (it hides the GRUB menu that Windows forces on).
* **Keyboard (MSI GF65)**: single-zone red backlight on a firmware that `msi-ec` doesn't
  support. Only Fn brightness works, so nothing is installed for it. For effects, use
  the Razer mouse with OpenRazer/Polychromatic.

---

## Deliberately NOT included

| Thing | Why |
|---|---|
| NVIDIA driver, kernel | The Ubuntu installer handles them ("third-party software"). |
| GRUB fast boot, macOS-style splash | Need `sudo`, so `install.sh` only copies them. Run them yourself (Fresh install, step 6). |
| Partition changes (8 GB merge) | One-off disk operation, not a setting. |
| Old DOT-UI boot splash (Plymouth) | Replaced by the Ubuntu Mac splash. The source is kept in `~/dot-ui/plymouth/` if you ever want it back. |
| Glyph sync (music / notifications / calls) | Tried, then removed at your request. |
| Nothing's own fonts (NType 82, Ndot 55, Nothing Font 5x7) | Copyrighted by Nothing, so not redistributed here. If you have the font files, drop them into `files/fonts/nothing/` before running `./install.sh` (or into `~/.local/share/fonts/nothing/` afterwards). Without them the widgets fall back to Space Grotesk / Space Mono / Doto and still work. |
| Personal wallpaper | Not redistributable. The Nothing dot wallpapers (dark/light) are included. |
| Steam games, snap apps, browser data | Reinstall apps normally. They sync their own data. |
| Your password or any login | Never stored anywhere in this package. |
| Unused `WhiteSur-Dark-solid` theme, Steam-generated icons | Not part of the customisation. |

---

## Keeping the backup up to date

After you change something (new glyphs, widget layout, new wallpapers):
```bash
~/Downloads/Nothing-Ubuntu-Setup/update-backup.sh
```
It recollects everything into `files/`, refreshes checksums and takes a safe copy of the
Wellbeing database. Then copy the folder or make a new archive:
```bash
cd ~/Downloads && tar czf Nothing-Ubuntu-Setup.tar.gz Nothing-Ubuntu-Setup
```
Keep a copy **off this disk** (USB stick / Google Drive) so it survives a reinstall.

For extension work, `dot-ui/dev/harness.sh "<extension uuids>" <test.js> <out-dir>` starts a private headless
GNOME Shell (its own settings, config copy and state folder, so your live desktop is never touched) and runs a test
from `dot-ui/dev/tests/`, saving screenshots and a log.

To publish the update to GitHub (Nothing fonts, personal wallpaper and screen-time data stay out automatically):
```bash
cd ~/Downloads/Nothing-Ubuntu-Setup && git add -A && git commit -m "Update" && git push
```

---

## Undo / uninstall

* Undo one install: `~/.local/share/nothing-setup-backups/<date>/restore.sh`, then log out.
  This restores the files and GNOME settings exactly as they were before that run.
* Turn everything off but keep the files: open the **Extensions** app and switch off
  Nothing Widgets / Nothing Display / DOT-UI / Quick Settings Pages / Cartouche. Then, in
  Settings → Appearance, pick the default style.
* Boot extras: `sudo ~/dot-ui/boot/fast-boot.sh --undo`, `sudo ~/dot-ui/plymouth-mac/restore.sh`.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| Widgets/tiles missing after install | Log out and in (Wayland can't reload GNOME Shell otherwise). Then run `gnome-extensions list --enabled`. |
| "is marked for GNOME 48, 49, 50, you have 51" | The installer adds your version automatically. If an extension misbehaves on a newer GNOME, switch it off in the Extensions app. |
| Extension shows an error | `journalctl --user -b -g 'nothing-widgets\|dot-ui' --no-pager \| tail -30` |
| Details window doesn't open | `sudo apt install gir1.2-webkit2-4.1 python3-gi` |
| Glyph "Browse…" does nothing | `sudo apt install zenity`. Pasting JSON works without it. |
| Snap app has the old window buttons | Run `./install.sh` again after installing that snap. |
| `gsettings`/`dconf` errors inside VS Code's terminal | The VS Code snap hides system schemas. Run the installer from the normal Terminal app. |
| Checksum error at step 1 | The copy is damaged. Copy the folder/archive again. |
| Dynamic Island not showing | Hover the clock or press Ctrl+Alt+I. Settings: `cartouche` (in `~/.local/bin`) or the Extensions app. |
| Quick Settings show every row | Quick Settings Pages is off. Turn it on in the Extensions app. |
| GRUB menu still appears | It shows once after a failed boot, on purpose. Otherwise run `sudo ~/dot-ui/boot/fast-boot.sh` again after big updates. |

`AUDIT.md` lists every customisation and its exact location.

---

## Credits & licences

Full licence texts are in [`LICENSES/`](LICENSES).

| Part | Source | Licence |
|---|---|---|
| WhiteSur icons | [vinceliuice/WhiteSur-icon-theme](https://github.com/vinceliuice/WhiteSur-icon-theme) | GPL-3.0 |
| WhiteSur cursors | [vinceliuice/WhiteSur-cursors](https://github.com/vinceliuice/WhiteSur-cursors) | GPL-3.0 |
| Nothing-macOS GTK / Shell theme (recoloured and modified) | based on [vinceliuice/WhiteSur-gtk-theme](https://github.com/vinceliuice/WhiteSur-gtk-theme) | MIT |
| Cartouche (Dynamic Island, with local changes) | [dabane-ghassan/cartouche](https://github.com/dabane-ghassan/cartouche) | MIT |
| User Themes extension | [GNOME Shell Extensions](https://gitlab.gnome.org/GNOME/gnome-shell-extensions) | GPL-2.0 or later |
| Space Grotesk, Space Mono, Doto | Google Fonts ([Space Grotesk](https://github.com/floriankarsten/space-grotesk), [Space Mono](https://github.com/googlefonts/spacemono), [Doto](https://github.com/oliverlalan/Doto)) | SIL Open Font License 1.1 |
| Weather data | [open-meteo.com](https://open-meteo.com) | CC BY 4.0 |
| Sample photo in the photo widget (`assets/sample.jpeg`) | [jaxparrow07/nothing-kde-widgets](https://github.com/jaxparrow07/nothing-kde-widgets) | GPL-3.0 |
| Wallpaper in the screenshots: *Snowy Ubuntu* (not included) | moskalenko-v, Ubuntu 26.04 wallpapers | CC BY-SA 4.0 |
| Demo music and cover (not included, fetched by `fetch-media.sh`) | Michael Laucke, *Gymnopédies 1 & 2*; Suzanne Valadon, portrait of Erik Satie | Public domain |
| Nothing-widgets, nothing-display, quick-pages, DOT-UI, boot splash & chime, weather icons, dot wallpapers, built-in glyphs (Breathe, Orbit, Smile) | made for this setup | |

**Glyph Museum glyphs.** The 8 imported glyphs in `files/config/nothing-widgets/glyphs/` are community
designs from [Glyph Museum](https://glyphmuseum.com); each file links to its post. Thanks to their authors:

| Glyph | Author |
|---|---|
| [Dance Dance](https://app.glyphmuseum.com/post/10265) | that1shu |
| [LSD Zebra](https://app.glyphmuseum.com/post/16542) | jango |
| [Matrix number](https://app.glyphmuseum.com/post/18772) | sgabelli |
| [Nothing Animation](https://app.glyphmuseum.com/post/6650) (remix of [#1904](https://app.glyphmuseum.com/post/1904)) | not listed |
| [Rupee](https://app.glyphmuseum.com/post/10406) | virus07321 |
| [skeleton](https://app.glyphmuseum.com/post/5456) | zahir |
| [Skeletons](https://app.glyphmuseum.com/post/4234) | slayer |
| [Unlock/Lock Remix](https://app.glyphmuseum.com/post/20559) (remix of [#9843](https://app.glyphmuseum.com/post/9843)) | danykodkod |

If you made one of these and want it credited differently or removed, open an issue.

An unofficial, independent fan project: not affiliated with or endorsed by Nothing Technology Limited, Apple or Canonical. "Nothing", "Nothing OS", "macOS" and "Ubuntu" are trademarks of their owners and are used here only to describe the style this setup is inspired by.

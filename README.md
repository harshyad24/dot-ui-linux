# dot-ui-linux: a Nothing-inspired GNOME desktop

> **Unofficial fan project.** Inspired by the look of Nothing OS. Not affiliated with, endorsed by
> or connected to Nothing Technology Limited. No Nothing fonts, logos or apps are included.

Everything customised on this Ubuntu install (Dec 2–25 2026): the theme with accent colours and an optional
**Glass UI**, fonts, desktop widgets (incl. Screen Time and weather forecast), Glyph Matrix, display switcher,
the DOT-UI Quick Settings tiles (Storage, Wellbeing, GPU), paged Quick Settings,
the **dot-ui notch** (one island for music, timers, calendar, camera and files), **Lumi**, an AI assistant
that runs entirely on your own computer (GPT-OSS 20B, or models you choose; optional), **Writing Tools** in any app,
**Lumi for LibreOffice** (chat, charts, documents and slides with AI pictures), **Studio**, a photo editor with
offline AI tools, **Share** with Android phones, **Phone** (calls and texts from your Android or iPhone
over Bluetooth, nothing installed on the phone),
a **custom lock screen** (your picture, widgets), a mouse button remapper, and the GNOME
settings that tie them together. App icons are Ubuntu's own.

The AI parts are optional and need an NVIDIA graphics card with 6 GB or more; everything else works without them.
See the **[Setup guide](#setup-guide)**.

Made on **Ubuntu 26.04, GNOME Shell 50** (MSI GF65 Thin, i7-9750H + RTX 2060).
Built and tested on Ubuntu, but nothing in it is tied to Ubuntu: it needs **GNOME Shell 48–50**,
so it should also work on Fedora, Arch, Debian and others (untested there; see *Other distros*). Other PCs are fine too; see *Hardware notes*.

---

## Preview

### Phone (23 Dec 2026)

Calls and texts from your phone on the laptop. A call rings in the notch; answer, mute and hang up there.
Recorded in a headless test run with the demo phone (made-up people, `+1 555 01xx` numbers) and the dot wallpaper.

![Phone](Preview/Tour/09-phone.gif)

[Phone film (MP4, 36 s)](Preview/Tour/dot-ui-phone.mp4)

### Theme, Glass UI and the lock screen (22 Dec 2026)

DOT-UI › Theme: Glass UI with the two-tone **Crimson Gold** colour, dark and light, and the custom lock screen.
Recorded in a headless test run with a stock Ubuntu wallpaper and demo data: dot-ui → a colour → Glass UI →
Sapphire → Crimson Gold → Quick Settings → light mode → app grid → lock screen.

![Theme tour](Preview/Theme/theme-tour.gif)

| Glass UI · dark | Glass UI · light |
|---|---|
| ![Glass UI, dark](Preview/Theme/glass-dark.jpg) | ![Glass UI, light](Preview/Theme/glass-light.jpg) |
| **Lock screen** | **App grid on glass (icons in black and white)** |
| ![Lock screen](Preview/Theme/lock-screen.jpg) | ![App grid](Preview/Theme/app-grid.jpg) |

### Full tour (17 Dec 2026)

Every clip below is a GIF, so it plays right here. The whole tour as one video (1280×720):
**[Preview/Tour/dot-ui-tour.mp4](Preview/Tour/dot-ui-tour.mp4)**. Long waits for the AI were cut out; the
note under each clip says how long they really took.

**1 · Desktop and widgets:** dot-matrix clock, date, weather, to-do, Screen time, music, a smart stack
(scroll to turn it), the battery card (click for the last 24 hours).

![Desktop and widgets](Preview/Tour/01-desktop.gif)

**2 · The notch:** the clock lives in it, music peeks out when a track starts. Hover it for the Nook (notes,
to-do, camera mirror) and its tabs: music, calendar, focus, clipboard, a small terminal, the file tray.
Timers sit in the closed notch.

![The notch](Preview/Tour/02-notch.gif)

**3 · Quick Settings and light mode:** paged Quick Settings with the dot-ui tiles (Lumi, GPU, Storage,
Wellbeing…), then light ↔ dark with everything following.

![Quick Settings and light mode](Preview/Tour/03-quick-settings.gif)

**4 · The DOT-UI app:** Storage, Wellbeing, GPU, Widgets (drag a widget straight onto the desktop),
Notch, Lumi, Share and Devices settings.

![The DOT-UI app](Preview/Tour/04-dot-ui-app.gif)

**5 · Lumi in the notch:** F5 loads GPT-OSS 20B onto the graphics card (the wait is cut). Then it answers a
question, adds a to-do (watch the to-do widget), and starts a timer instantly without the model; the
countdown stays on Lumi's line.

![Lumi](Preview/Tour/05-lumi.gif)

**6 · Writing Tools in Text Editor:** select text, click the pen, Proofread. Every fix is shown (tap one to
undo it), then **Replace**. Proofread took about 10 s on an RTX 2060.

![Writing Tools](Preview/Tour/06-writing-tools.gif)

**7 · Lumi for LibreOffice · Calc:** the button on the sheet opens a chat. Ask for a sheet in plain words;
you get a preview (table, formulas, chart) and nothing changes until **Insert**. The bakery is made up
for the demo.

![Lumi in Calc](Preview/Tour/07-calc.gif)

**8 · Lumi for LibreOffice · Writer:** a report in four steps: the text (with a table and a chart) →
Expand one section → a picture plan → FLUX draws the picture on the same GPU (minutes, cut) → assembled
into the document. Then the pen on a selection in Writer.

![Lumi in Writer](Preview/Tour/08-writer.gif)

<details>
<summary>Screenshots</summary>

| | |
|---|---|
| ![Desktop and widgets](Preview/Tour/shots/01%20Desktop%20and%20widgets.jpg)<br><sub>Desktop and widgets</sub> | ![Notch - the Nook](Preview/Tour/shots/02%20Notch%20-%20the%20Nook.jpg)<br><sub>Notch - the Nook</sub> |
| ![Notch - terminal tab](Preview/Tour/shots/03%20Notch%20-%20terminal%20tab.jpg)<br><sub>Notch - terminal tab</sub> | ![Quick Settings](Preview/Tour/shots/04%20Quick%20Settings.jpg)<br><sub>Quick Settings</sub> |
| ![Light mode](Preview/Tour/shots/05%20Light%20mode.jpg)<br><sub>Light mode</sub> | ![DOT-UI - Widgets](Preview/Tour/shots/06%20DOT-UI%20-%20Widgets.jpg)<br><sub>DOT-UI - Widgets</sub> |
| ![DOT-UI - Lumi settings](Preview/Tour/shots/07%20DOT-UI%20-%20Lumi%20settings.jpg)<br><sub>DOT-UI - Lumi settings</sub> | ![Lumi answers in the notch](Preview/Tour/shots/08%20Lumi%20answers%20in%20the%20notch.jpg)<br><sub>Lumi answers in the notch</sub> |
| ![Writing Tools - Proofread](Preview/Tour/shots/09%20Writing%20Tools%20-%20Proofread.jpg)<br><sub>Writing Tools - Proofread</sub> | ![Lumi in Calc - preview](Preview/Tour/shots/10%20Lumi%20in%20Calc%20-%20preview.jpg)<br><sub>Lumi in Calc - preview</sub> |
| ![Lumi in Calc - inserted](Preview/Tour/shots/11%20Lumi%20in%20Calc%20-%20inserted.jpg)<br><sub>Lumi in Calc - inserted</sub> | ![Lumi in Writer - draft](Preview/Tour/shots/12%20Lumi%20in%20Writer%20-%20draft.jpg)<br><sub>Lumi in Writer - draft</sub> |
| ![Lumi in Writer - FLUX picture](Preview/Tour/shots/13%20Lumi%20in%20Writer%20-%20FLUX%20picture.jpg)<br><sub>Lumi in Writer - FLUX picture</sub> | ![Lumi in Writer - finished report](Preview/Tour/shots/14%20Lumi%20in%20Writer%20-%20finished%20report.jpg)<br><sub>Lumi in Writer - finished report</sub> |
| ![Writing Tools pen in Writer](Preview/Tour/shots/15%20Writing%20Tools%20pen%20in%20Writer.jpg)<br><sub>Writing Tools pen in Writer</sub> |  |
</details>

<details>
<summary>Lumi for LibreOffice, earlier panel (17 Dec 2026)</summary>

![Lumi for LibreOffice: dark, light, and a draft with a chart](Preview/Lumi%20for%20LibreOffice.png)
</details>

<sub>Recorded with the scripted runs in `files/dot-ui/dev/demo/tour`: the real extensions and the real
models in a headless GNOME Shell, driven by a virtual mouse and keyboard, with neutral demo data (no
personal files, names or networks). Music: Satie, *Gymnopédies* No. 1 and 2, played by Michael Laucke;
cover: Suzanne Valadon, *Portrait of Erik Satie*. Both are public domain, from Wikimedia Commons.</sub>

`Preview/` is just for looking. The installer ignores it.

---

## What's new

### v4.2 · 25 Dec 2026
**Choose your own models** (DOT-UI › Lumi › *Models*)
* Lumi no longer needs the exact models it was made with. It finds the models on the computer by itself
  (`~/models`, the Hugging Face download folder, LM Studio's folder, whisper.cpp's models) and reads each file to
  tell text models, vision models (an `mmproj` file next to them), picture models (FLUX, Stable Diffusion) and
  speech-to-text models apart.
* One choice per job: *Chat and voice commands*, *Speech to text*, *Writing in LibreOffice*, *Design in
  LibreOffice* and *Pictures*. *Automatic* picks the best one found; a bigger card can simply run a bigger model.
* Each list only offers what fits the job. Pictures lists only picture models and never a text model; with two or
  more you pick. Design wants a vision model: choosing a text model shows a warning, and the design step stops and
  says why instead of guessing.
* **Tips** for every job say which model suits it, worked out from the graphics memory (VRAM) actually found:
  no card, 4, 6, 8, 12, 16, 20, 24 or 32 GB and more, never the card's name. *How to add models* explains the
  folder layout, the extra files vision and FLUX models need, and example downloads.
* The list shows every model found with its size and whether it fits the graphics card, runs partly in RAM, or is
  too big. Only one model is loaded at a time; Lumi swaps them as needed (about 20 s).
* *Quick · Good · Accurate* change thinking depth on models that can think (GPT-OSS, Qwen3); on other models they
  only change how long an answer may be. The LibreOffice panel shows the names of the models you chose.

**Lumi for LibreOffice: styles and themes**
* New styles: **Business report**, **Pitch deck**, **Sales**, **Marketing** and **Research paper (IEEE)**, next to
  Corporate, Modern, Academic and Editorial. The Minimal, Light, Dark and Monochrome styles were removed.
* A new **Theme** step (*Text → Theme → Pictures → Build & design → Export*): the writing model reads your text and
  writes a theme, and FLUX draws five matching pages (title, intro, content, comparison, closing). Lumi measures
  where each picture is calm and puts the text there, with a veil only where the text needs it. Themes are saved
  and can be used again for other documents.
* Text keeps the theme's fonts and colours run by run, long slides shrink to fit, tables get borders, and charts
  use the theme's colours.

**Phone: remove a phone**
* Setup › *Phones paired with this computer* now has **Remove** next to each phone. It unpairs the phone from this
  computer, not just disconnects it: the Bluetooth pairing is deleted and anything synced from it is erased. The phone
  does not come back by itself; to use it again, pair it again in Settings › Bluetooth. Not allowed during a call.

**Smaller things**
* Lumi and Share say *this laptop*, *this desktop* or *this computer*, depending on what the computer is.

### v4.1 · 23 Dec 2026
**Phone** (a new app: app menu › *Phone*)
* Calls and texts from an **Android phone or iPhone** over Bluetooth, the way a car does it. Nothing is installed
  on the phone and no account is needed: it uses Bluetooth hands-free (calls), PBAP (contacts, recent calls) and
  MAP (messages), with PipeWire's own telephony service and BlueZ.
* Keypad, recent calls, contacts with search, message threads (read and send), and a Setup page that walks you
  through pairing.
* **Calls in the notch:** an incoming call shows who is calling with *Decline* and *Answer*; during a call the notch
  has a timer, mute and hang up. The app shows the same call screen.
* **Talk through the laptop:** call audio uses the laptop's speakers and microphone. Your voice is cleaned before
  it reaches the phone (WebRTC voice processing in PipeWire: background noise and echo removed, level evened out),
  and the built-in microphone's boost is turned down during a call and put back after.
* **Temporary memory:** contacts, recent calls and messages live only in memory while the phone is connected and
  are erased when it disconnects. Nothing from the phone is written to disk, and the log holds no names, numbers or
  text.
* Limits: standard (narrowband) call quality, since wideband audio fails on some Bluetooth chips (here an Intel
  9560); an iPhone shares only the messages that arrive while it is connected; WhatsApp and other apps' calls
  don't go over Bluetooth.

**Glass UI:** Quick Settings now blur what is really behind them (windows included), not only the wallpaper.

**Two new two-tone colours:** **Crimson Cobalt** (blue text with red fills) and **Citrine Cobalt** (blue text with
yellow fills and dark text on yellow).

Demo films now always use the repo's own dot wallpaper, never the one on the recording computer.

### v4 · 22 Dec 2026
**Theme** (a new DOT-UI page)
* **Style:** *dot-ui* (solid black cards, as before) or **Glass UI**: widgets, Quick Settings and the dock become
  frosted glass made from your wallpaper. The frosted picture is made once per wallpaper, so it costs nothing while
  you work, and rounded corners stay clean. Dark mode is smoky glass, light mode milky glass; Quick Settings has
  no outline and a lighter glass in dark mode. The notch stays black.
* On Glass UI, app icons in the dock and the app grid sit on glass plates and are shown in black and white.
  The icons themselves are not changed.
* **Accent colour:** *Default* or one of 15 colours (Champagne, Rose gold, Platinum, Sage, Mint, Ocean, Ice blue,
  Sapphire, Lavender, Amethyst, Peach, Sand, Forge, Crimson Gold, Verdant). One choice recolours, at once, the
  widget text and drawings (Glyph, weather icons, clock hands, rings), the notch, and Quick Settings (active tiles,
  brightness and volume bars, switches). Each colour has a bright shade for dark mode and a deep shade for light mode.
* **Crimson Gold** is two-tone: gold numbers and text, red labels, rings, weather icons, minutes and active tiles.
* Colours now reach every widget layout (the horizontal Screen Time dots, music buttons and to-do input kept
  their own colours before).

**Lock screen** (new extension `dot-lock@local`, set up in DOT-UI › Theme)
* Your own picture or the desktop picture, with blur (off / soft / strong) and dim. The blur is kept light enough
  that the picture stays recognisable.
* Widgets on the lock screen: weather, battery, calendar, now playing and a note. Drag them into a corner or under
  the clock; remove one, or all. The clock and widgets use your accent colour.

**Login screen picture** (optional, needs your password once): `~/dot-ui/login-screen` builds a copy of Ubuntu's
own login-screen theme with your lock picture behind it and installs it as an alternative, with an undo script.
See *Part 3* of the Setup guide.

**Studio** has its own app icon (a photo studio: softbox light and camera).

**Laptop lid:** on some laptops (here an MSI GF65) closing the lid also sends a short power-button press, which
opened GNOME's "Power Off in 60 seconds" window. The power button is now set to do nothing
(`power-button-action = nothing`); shut down from the system menu.

**Removed:** the app icon skins (circle and tile icons). App icons are Ubuntu's own (Yaru); the WhiteSur icon theme
is no longer shipped. The custom boot splash and its startup sound are removed too: the computer starts with
Ubuntu's own boot screen. If you installed the splash earlier, `sudo ~/dot-ui/plymouth-mac/restore.sh` brings
Ubuntu's back (updating leaves that folder in place).

### v3.2 · 20 Dec 2026
**Lumi for LibreOffice: a Design step.** Lumi can now format a document as well as write it.
* The LibreOffice panel has steps *04 Build & Design* and *05 Export*, and a task row: *Chat / Design / Pictures*.
* Design uses the Qwen3-VL 8B picture model (optional download, see the Setup guide). It looks at the page and
  changes **formatting only**: fonts, sizes, spacing, colours, headings and tables. It never rewrites your text.
* 9 design presets: corporate, minimal, modern, academic, editorial, pitch, light, dark and monochrome.

**Lumi in the notch**
* Lumi is now the last tab of the notch (the old full-screen takeover is gone).
* Faster start: GPT-OSS loads in about 3–5 s on an RTX 2060, and a fixed system prompt lets llama.cpp reuse
  its prompt cache, so the first answer comes sooner.
* The microphone is only open while Lumi is listening. Brightness changes use GNOME's own brightness control.
  One sentence can carry several switches ("turn on dark mode and Wi-Fi").

### v3.1 · 19 Dec 2026
**Studio**: a new dot-ui photo editor (app menu › *Studio*, or open a photo with it from Files)
* Manual editing: light, colour, colour mixer, curves, detail, effects and 8 looks; crop, straighten, rotate, flip;
  before/after. Edits never touch the original: they are kept per photo, and export saves a new `-edit` copy.
* AI tools that run offline on the CPU: Auto enhance (it only moves the sliders), select the subject, the sky or a
  clicked object and adjust just that, smart eraser, background blur / colour / photo / transparent, upscale 2× or 4×.
* The models download with `~/dot-ui/studio/get-models.sh` (about 250 MB, see the Setup guide).


### v3 · 17 Dec 2026
**dot-ui notch** (replaces the Cartouche Dynamic Island, which is removed, credit and licence included)
* One notch at the top of the screen for everything: music with cover art and lyrics, timers and stopwatch,
  a calendar wheel with your appointments, a camera mirror, a file tray (drop files on it, Share them).
* It sizes itself to what it shows. Settings: DOT-UI › Notch. Command: `dotui-notch`.

**Lumi**, an AI assistant on your own computer (optional, see the [Setup guide](#setup-guide))
* GPT-OSS 20B through llama.cpp. **F5** loads it, F5 again unloads it; it also unloads after 10 idle minutes,
  so it uses no memory when you aren't using it. Nothing is sent to the internet.
* Lives in the notch. Type or talk (voice with Silero VAD + Parakeet, on the CPU).
* A running timer counts down on Lumi's line while Lumi is awake (it covers the notch), and "Time's up!" shows there too.
* Instant commands without the model: open/close apps, volume, timers, Wi-Fi, Bluetooth, night light,
  dark mode, brightness, Do Not Disturb, lock.
* Knows what your widgets show (weather, battery, to-do…) and can add to the to-do list.
* App tools (its own small MCP servers): files, LibreOffice, calendar, clocks, draw.io, pictures.
* Safety rules: it never sends, buys, pays or deletes for you, never types passwords, never overwrites a file,
  and does not read your screen.

**Writing Tools**
* Select text in Text Editor, **LibreOffice Writer or Impress** and a pen button appears; Ctrl+Alt+W works in any app.
* Describe your change, Proofread and Improve (each change underlined, keep or undo one by one), Rewrite,
  Friendly/Professional/Concise/Expand, Summary, Key points, List, Table.
* The LibreOffice add-on (menu **Lumi**) does the same inside Writer, Calc formulas and Impress speaker notes.

**Lumi for LibreOffice** (new)
* A sparkle button on Writer, Calc and Impress documents. Drag it anywhere; click it and it opens into a chat,
  "–" or Esc folds it back. It only shows on a LibreOffice document (never over the overview or app grid) and
  follows light and dark.
* The model loads when you open the chat and unloads again when you fold it away (if the chat woke it).
* **Calc:** ask in plain words for tables, charts, dropdown lists, colour coding and formatting. You see a
  preview (table, chart and every step) and nothing changes until you press **Insert**. Ctrl+Z undoes it.
* **Writer and Impress:** four steps: **content** (you edit and approve the text) → **picture plan**
  (edit each prompt, choose which ones) → **pictures** (made by FLUX on your graphics card; every version is
  kept, ‹ › to go back) → **assemble** into the open file or a new one, with an optional .docx/.pptx/PDF copy.
* Writer drafts can have real tables and charts. Made-up numbers are labelled *illustrative*; Lumi is told
  never to invent statistics or cite studies.
* Calc charts show what you asked for: "a chart of revenue" charts the labels and the Revenue column only, the
  preview works out simple formulas (=B2*C2, SUM…) so it matches the real chart, and written columns are
  widened to fit.
* Follow-up messages revise the draft on screen instead of starting a new one.
* Writing tools on each section and on text selected in the document (Expand, Improve, Shorter, Grammar,
  Tone): a preview first, then **Replace**.

**Share** (Android): send and receive files with Android phones nearby, own implementation of the
protocol. Incoming files ask first, with the PIN shown.

**Devices** (DOT-UI › Devices): remap mouse buttons (e.g. a side button to Lumi or Show Apps). Needs a
one-time permission (a udev rule, see the Setup guide).

**Look**
* Circle app icons (removed again in v4).

**Removed:** Cartouche (Dynamic Island), Glyph sync, the Bluetooth 3D view, browser screen share and the
screen-reading agent.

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

**Boot**
* Startup sound tried with a new chime, then switched off again: it didn't match the splash. Boot stays silent.

**Backup**
* Also collects `dot-ui/dev`, the headless test setup used to check every change.

### v1.1 · 5 Dec 2026
* Boot splash: the progress bar always reaches 100%, moves smoothly in real time, finishes as the
  login screen starts and never delays the boot.

### v1 · 5 Dec 2026
* First release: theme, icons, fonts, desktop widgets, Glyph Matrix, display switcher, DOT-UI tiles,
  paged Quick Settings, a Dynamic Island, boot splash and one-command setup.

---

## Quick start

The desktop look, widgets, notch and tiles install with one command. For the AI parts (Lumi, Writing Tools,
Lumi for LibreOffice) follow the [Setup guide](#setup-guide) afterwards.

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
  this repo (theme, icons, fonts, GNOME extensions, widget config, the `dotui-notch` command) into your
  home folder: `~/.themes`, `~/.local/share/…`, `~/.config/…`, `~/.local/bin` and `~/dot-ui`.
* **Never uses `sudo`** and refuses to run as root. It doesn't touch `/etc`, drivers, GRUB or the boot splash
  (the boot splash is a separate, optional script you run yourself).
* **Phone:** adds a user service (`dot-ui-phone.service`) and one PipeWire setting that switches on hands-free
  calls, then restarts WirePlumber (sound pauses for a second). No password needed.
* **Saves first:** your current files and settings go to `~/.local/share/nothing-setup-backups/<date>/`
  with a `restore.sh` that puts everything back.
* **Changes about 20 GNOME settings** (fonts, accent colour, window buttons, dock, top bar, power button,
  enabled extensions). Skip them with `--no-settings`; see every step with `--dry-run`.
* **Doesn't install packages.** If a few optional ones are missing (`python3-gi`, `zenity`,
  `power-profiles-daemon`…), it prints the command and lets you decide.
* It's plain Bash: read it before running it, it's [one file](install.sh).

**What goes online after installing** (the extensions, not the installer):

| What | Service | When |
|---|---|---|
| Weather and forecast | [open-meteo.com](https://open-meteo.com) (city name → coordinates, then the forecast) | every 30 min while the widget is on |
| Media widget cover art | YouTube search + thumbnail, with the track title and channel | only for music playing **in a browser** that has no cover art. Turn it off with `"youtubeThumbnails": false` in `~/.config/nothing-widgets/config.json` |
| Cover art in the notch and media widget | the web address your music player gives for the cover (e.g. Spotify's image server) | when a track has online cover art |
| "Use My Location" (weather) | GNOME Location Services | off by default |
| Song lyrics in the notch | [lrclib.net](https://lrclib.net) (track title and artist) | while music plays with lyrics on |
| Share | your phone, directly over your Wi-Fi network (mDNS) and Bluetooth | only while Share is on |
| Phone | only your own phone, over Bluetooth (nothing goes to the internet) | while the phone is connected |
| Lumi "search the web" | opens DuckDuckGo in your browser | only when you ask |
| AI models (setup only) | Hugging Face, when you download GPT-OSS / voice / FLUX models | once, during setup |

Lumi itself runs on your computer: questions, documents and pictures never leave it.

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
   ```
   Undo: `sudo ~/dot-ui/boot/fast-boot.sh --undo`.

---

## Setup guide

Two parts: the desktop (one command) and, if you want them, the AI parts.

### Part 1: the desktop (any GNOME 48–50 PC)
1. Fresh Ubuntu? Follow *Starting from a fresh Ubuntu install* above. Otherwise:
   ```bash
   git clone https://github.com/harshyad24/dot-ui-linux.git && cd dot-ui-linux
   ./install.sh --dry-run     # see what it would do
   ./install.sh               # do it
   ```
2. Log out and back in. `./install.sh --check` confirms everything is in place.
3. Open DOT-UI › Theme to pick the style (dot-ui or Glass UI), a colour, and the lock-screen picture and widgets.
   Glass UI needs `python3-pil` (it makes the frosted picture).
4. Phone: pair your phone in Settings → Bluetooth, then open *Phone* and follow its Setup page. On an iPhone, turn
   on *Sync Contacts* and *Show Notifications* for this computer (Settings › Bluetooth › ⓘ); on Android, allow
   contacts and messages when asked, or later in the phone's Bluetooth settings for this computer.

### Part 2: the AI parts (optional)
**You need:** an NVIDIA GPU with 6 GB+ VRAM and the NVIDIA driver, 16 GB RAM (14 GB works), about 25 GB of
free disk, and the CUDA toolkit. Tested on an RTX 2060 6 GB with CUDA 13.5.

**1. Packages**
```bash
sudo apt install build-essential cmake git python3-venv python3-pil python3-uno libreoffice gir1.2-ecal-2.0
```

**2. llama.cpp + GPT-OSS 20B (Lumi's brain)**
```bash
git clone https://github.com/ggml-org/llama.cpp ~/llama.cpp && cd ~/llama.cpp
cmake -B build -DGGML_CUDA=ON -DCUDAToolkit_ROOT=/usr/local/cuda-13.5 \
      -DCMAKE_CUDA_COMPILER=/usr/local/cuda-13.5/bin/nvcc -DCMAKE_CUDA_ARCHITECTURES=75
cmake --build build -j --config Release
ldd build/bin/libggml-cuda.so | grep cudart     # must say libcudart.so.13, not .12
```
* Use your own CUDA path and your GPU's architecture (75 = RTX 20xx, 86 = RTX 30xx, 89 = RTX 40xx).
* Build against the CUDA toolkit you compile with; mixing it with Ubuntu's older CUDA 12 libraries gives
  "CUDA error: invalid argument" on the first answer.
* The tested llama.cpp version is in `files/llm/llama.cpp-commit`.
* Download the model once (`ggml-org/gpt-oss-20b-GGUF`, about 12 GB). Lumi itself always starts it offline:
  ```bash
  HF_HOME=~/.cache/huggingface ~/llama.cpp/build/bin/llama-server -hf ggml-org/gpt-oss-20b-GGUF -ngl 0 --port 8099
  ```
  When it says `server is listening`, press Ctrl+C. After that, F5 loads it in a few seconds.

**3. Lumi's Python tools and voice**
```bash
python3 -m venv ~/dot-ui/ghost/.venv
~/dot-ui/ghost/.venv/bin/pip install -r ~/dot-ui/ghost/requirements.txt
```
Voice models (Silero VAD, Parakeet) download by themselves the first time you talk. Typing works without them:
Quick Settings › Lumi › Input › Typing.

**4. FLUX pictures (for Lumi for LibreOffice; optional)**
```bash
git clone --recursive https://github.com/leejet/stable-diffusion.cpp ~/stable-diffusion.cpp && cd ~/stable-diffusion.cpp
cmake -B build -DSD_CUDA=ON -DCMAKE_CUDA_COMPILER=/usr/local/cuda-13.5/bin/nvcc -DCMAKE_CUDA_ARCHITECTURES=75
cmake --build build -j --config Release
```
Put these four files in `~/models/flux/`:

| File | From |
|---|---|
| `flux1-kontext-dev-Q4_K_S.gguf` | [QuantStack/FLUX.1-Kontext-dev-GGUF](https://huggingface.co/QuantStack/FLUX.1-Kontext-dev-GGUF) |
| `t5-v1_1-xxl-encoder-Q4_K_M.gguf` | [city96/t5-v1_1-xxl-encoder-gguf](https://huggingface.co/city96/t5-v1_1-xxl-encoder-gguf) |
| `clip_l.safetensors` | [comfyanonymous/flux_text_encoders](https://huggingface.co/comfyanonymous/flux_text_encoders) |
| `ae.safetensors` (the FLUX VAE) | [black-forest-labs/FLUX.1-schnell](https://huggingface.co/black-forest-labs/FLUX.1-schnell) |

* FLUX.1 Kontext [dev] has its own non-commercial licence: read it before downloading.
* A picture takes about 70 s on an RTX 2060. GPT-OSS pauses while it draws (6 GB can't hold both).
* Pictures are saved in `~/Pictures/Lumi/<project>/` and never replace a file.

**5. Studio's AI tools (optional; run on the CPU, no graphics card needed)**
```bash
~/dot-ui/studio/get-models.sh
```
Downloads the subject, select, eraser and upscale models (about 250 MB) into `~/models`. They use Lumi's Python
venv from step 3. The manual editing in Studio works without them.

**6. Qwen3-VL 8B, the picture model for the Design step (optional, about 8 GB)**
```bash
mkdir -p ~/models/vl && cd ~/models/vl
B=https://huggingface.co/unsloth/Qwen3-VL-8B-Instruct-GGUF/resolve/main
curl -L -C - -o Qwen3-VL-8B-Instruct-Q6_K.gguf $B/Qwen3-VL-8B-Instruct-Q6_K.gguf
curl -L -C - -o mmproj-8B-F16.gguf $B/mmproj-F16.gguf
```
It uses the same llama.cpp as step 2. Only one model is on the graphics card at a time: Lumi switches between
GPT-OSS and Qwen3-VL by itself.

**7. Other models (optional)**
Any GGUF text or vision model that llama.cpp runs can replace GPT-OSS or Qwen3-VL, and other FLUX or Stable
Diffusion files can replace FLUX Kontext. Put each model in its own folder under `~/models`, keep a vision model's
`mmproj-….gguf` next to it, then open DOT-UI › Lumi › *Models*, press *Rescan* and pick a model for each job (or
leave *Automatic*). *Tips* and *How to add models* there give sizes for your graphics memory.

**8. LibreOffice**
* The **Lumi** menu + Writing Tools toolbar: DOT-UI › Lumi › LibreOffice › Install
  (or `cd ~/dot-ui/libreoffice && ./build.sh && unopkg add --force ghost-tools.oxt`). Restart LibreOffice.
* The sparkle chat button needs nothing extra: open a Writer, Calc or Impress document.

**9. Use it**
* **F5** wakes Lumi, F5 again sends it to sleep.
* Select text → pen button → Writing Tools. In LibreOffice → sparkle button → chat.

### Part 3: things that need a password (optional)
```bash
# mouse button remapper (DOT-UI › Devices does this for you with "Give permission")
pkexec cp ~/dot-ui/devices/70-dot-ui-mouse.rules /etc/udev/rules.d/ && pkexec udevadm control --reload
systemctl --user enable --now dot-ui-mouse.service
# boot extras
sudo ~/dot-ui/boot/fast-boot.sh
# your lock picture behind the login screen (rebuild after changing the picture or after Ubuntu theme updates)
python3 ~/dot-ui/login-screen/make.py && pkexec bash ~/dot-ui/login-screen/install.sh
pkexec bash ~/dot-ui/login-screen/undo.sh          # Ubuntu's own login screen again
```
The login screen is drawn by the system before you sign in, so extensions can't change it; this kit only adds a
theme file (an `update-alternatives` choice) and never edits Ubuntu's own. If the login screen ever fails to show,
press Ctrl+Alt+F3, sign in and run `sudo bash ~/dot-ui/login-screen/undo.sh`. `make.py` needs
`glib-compile-resources`; if it isn't installed, it unpacks Ubuntu's `libgio-2.0-dev-bin` package into its own
folder (nothing is installed).

---

## What you get

### Look
| Item | Where it goes |
|---|---|
| The dot-ui GTK and Shell theme, dark + light (the switch follows Settings → Appearance; the folders keep their first names, `Nothing-macOS` and `Nothing-macOS-Light`, so earlier installs keep working) | `~/.themes/` |
| App icons: Ubuntu's own Yaru (no skins). Cursor: **WhiteSur-cursors** | `~/.local/share/icons/` |
| Studio app icon | `~/.local/share/icons/hicolor/scalable/apps/org.dotui.Studio.svg` |
| Fonts: Space Grotesk, Space Mono, Doto (included); Ndot, NType 82 (Nothing's fonts, **not included**, see below) | `~/.local/share/fonts/nothing/` |
| Window buttons and red accent for GTK 3/4 apps (`gtk.css`, `settings.ini`) | `~/.config/gtk-3.0`, `~/.config/gtk-4.0` |
| The same style inside snap apps (symlinks) | `~/snap/<app>/current/.config/gtk-*` |
| Wallpapers (Nothing dots, dark/light) | `~/.local/share/backgrounds/` |
| VS Code native title bar (`window.titleBarStyle: native`) | VS Code `settings.json` |

### GNOME settings (dconf)
* Interface: red accent, dark style, Space Grotesk 11 / Space Mono 11, theme, icons, cursor,
  weekday in the clock.
* Windows: buttons `minimize, maximize, close` with the app menu on the left;
  bold Space Grotesk titles; GNOME edge-tiling off (tiling-assistant settings kept).
* Dock (Ubuntu Dock): at the bottom, auto-hide, 44 px icons, translucent black, red
  running-app dots.
* Desktop icons start bottom-left; dimmed tray icons; User Themes set to the dot-ui shell theme.
* Power button: does nothing (stops the "Power Off" window some laptops trigger when the lid closes).
* Enabled extensions and favourite apps in the dock. Extensions you already have stay on.

### Extensions (`~/.local/share/gnome-shell/extensions/`)
| Extension | What it does |
|---|---|
| **nothing-widgets@local** | Desktop widgets: large/digital/analog clock, date, battery, weather (with 5-day forecast and optional *Use My Location*), media, photo, performance (CPU/GPU/RAM), **Screen Time**, **Glyph Matrix**. Right-click a widget for layout (vertical/horizontal), size, Add Widget and Widget Settings. Drag a widget to move it. **Smart stacks:** drop a widget on another of exactly the same size to stack them, then scroll over the stack to turn it like a Ferris wheel (right-click → *Take … Out of Stack* / *Unstack All*). **Battery** is a detailed 340×246 card by default: dot-matrix %, time left and "until", 40 charge dots or the last 24 h graph (click to switch), change since plugging in/out, watts, live mA and battery health; right-click → *Compact Battery* for the old rings (which also show Bluetooth device batteries). **Screen Time (horizontal)** shows today's total, your average and the top 3 apps. A widget that changes size moves to a free spot instead of covering others. |
| **nothing-display@local** | Display tile in Quick Settings plus **Super+P** switcher (laptop / HDMI / both). While an external screen is in use, closing the lid keeps the computer on (a logind lid-switch inhibitor); unplug or choose *PC screen only* and the lid suspends as usual. |
| **dot-ui@local** | **Theme**: accent colour for widgets, notch and Quick Settings, and **Glass UI** (frosted widgets, Quick Settings and dock from your wallpaper; icons on glass plates). Quick Settings tiles: **Storage** (space, cleanup), **Wellbeing** (per-app screen time, daily limits), **GPU** (Intel/RTX status, power profile, which apps use the RTX), **Lumi**, **Share**. The **dot-ui notch**, **Lumi** (F5), **Writing Tools** (pen button, Ctrl+Alt+W) and the **Lumi for LibreOffice** button. "Details…" opens the full DOT-UI window (Storage, Wellbeing, GPU, Theme, Widgets, Notch, Lumi, Share, Devices pages). |
| **dot-lock@local** | The custom lock screen: your picture with blur and dim, the clock in your accent colour, and widgets (weather, battery, calendar, now playing, note) in the corners or under the clock. Set up in DOT-UI › Theme. |
| **quick-pages@local** | Quick Settings tiles show 3 rows at a time with page dots, like Windows 11. Change page with the mouse wheel, by dragging anywhere over the tiles (left/right/up/down), or by clicking a dot. The page slide-in animates the new page (fixed: a one-frame line used to flash over the battery percentage). |
| **user-theme** | Applies the dot-ui shell theme. |

### Data and config
| Item | Location |
|---|---|
| Widget layout, city, theme mode, current glyph | `~/.config/nothing-widgets/config.json` |
| Display switcher setup (ultrawide on HDMI-1) | `~/.config/nothing-widgets/display.json` |
| **8 imported Glyph Museum glyphs** (community designs, each file links to its post and author) | `~/.config/nothing-widgets/glyphs/` |
| GPU profile + per-app GPU choices | `~/.config/dot-ui/gpu.json` |
| Theme: style, accent colour, lock-screen picture and widgets | `~/.config/dot-ui/theme.json` (the GitHub copy uses the desktop picture) |
| Login-screen picture kit | `~/dot-ui/login-screen/` (`make.py`, `install.sh`, `undo.sh`) |
| DOT-UI app (Python backend + HTML UI) | `~/dot-ui/app/` |
| Hidden launcher used by "Details…" | `~/.local/share/applications/org.dotui.Suite.desktop` |
| Notch command | `~/.local/bin/dotui-notch` |
| Notch, Lumi, mouse and Lumi-for-LibreOffice settings | `~/.config/dot-ui/notch.json`, `ghost.json`, `mouse.json`, `office-ai.json` |
| Which model does which job (only with `--with-data`; empty means Automatic) | `~/.config/dot-ui/models.json` |
| Saved LibreOffice themes (only with `--with-data`) | `~/.local/share/dot-ui/design-themes/` |
| Lumi (daemon, voice, app tools) | `~/dot-ui/ghost/` (Python venv made in the Setup guide) |
| Lumi for LibreOffice chat panel | `~/dot-ui/office/` |
| LibreOffice add-on (Lumi menu) | `~/dot-ui/libreoffice/` |
| Share, mouse remapper | `~/dot-ui/share/`, `~/dot-ui/devices/` |
| Phone (app, service `dot-ui-phone.service`, PipeWire setting `51-dot-ui-phone.conf`); nothing from the phone is stored | `~/dot-ui/phone/`, `~/.config/systemd/user/`, `~/.config/wireplumber/wireplumber.conf.d/`, menu entry *Phone* |
| Studio photo editor (its AI models: `~/models/studio`, `~/models/rembg`) | `~/dot-ui/studio/`, menu entry *Studio* |
| GPT-OSS launcher (chat in the browser, port 8080) | `~/llama.cpp/start-gpt-oss.sh`, menu entry *GPT-OSS Chat* |
| Boot extras (need `sudo`, see step 6 above) | `~/dot-ui/boot/` (fast boot) |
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
* **Fast boot**: `fast-boot.sh` is only useful on dual-boot PCs (it hides the GRUB menu that Windows forces on).
* **Keyboard (MSI GF65)**: single-zone red backlight on a firmware that `msi-ec` doesn't
  support. Only Fn brightness works, so nothing is installed for it. For effects, use
  the Razer mouse with OpenRazer/Polychromatic.

---

## Deliberately NOT included

| Thing | Why |
|---|---|
| NVIDIA driver, kernel | The Ubuntu installer handles them ("third-party software"). |
| GRUB fast boot, login-screen picture | Need `sudo`/your password, so `install.sh` only copies them. Run them yourself (Fresh install, step 6; Setup guide, Part 3). |
| Partition changes (8 GB merge) | One-off disk operation, not a setting. |
| Boot splash (Plymouth) | Removed in v4: the computer starts with Ubuntu's own boot screen. |
| Glyph sync (music / notifications / calls) | Tried, then removed at your request. |
| Nothing's own fonts (NType 82, Ndot 55, Nothing Font 5x7) | Copyrighted by Nothing, so not redistributed here. If you have the font files, drop them into `files/fonts/nothing/` before running `./install.sh` (or into `~/.local/share/fonts/nothing/` afterwards). Without them the widgets fall back to Space Grotesk / Space Mono / Doto and still work. |
| Personal wallpaper, lock-screen picture | Not redistributable / personal. The Nothing dot wallpapers (dark/light) are included; the Glass UI picture and the login-screen picture are made on your computer from your own wallpaper. |
| Steam games, snap apps, browser data | Reinstall apps normally. They sync their own data. |
| Your password or any login | Never stored anywhere in this package. |
| AI models and the llama.cpp / stable-diffusion.cpp builds | Too big and under their own licences: the [Setup guide](#setup-guide) builds and downloads them. |
| App icon skins, WhiteSur icons | Removed in v4: app icons are Ubuntu's own. |
| Test screenshots, films and disk scripts | Machine-specific; the tests in `dot-ui/dev` recreate their output. |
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

To publish the update to GitHub, collect with `PUBLIC=1` (leaves out test screenshots, films and file
backups); Nothing fonts, personal wallpapers and screen-time data stay out through `.gitignore`:
```bash
cd ~/Downloads/Nothing-Ubuntu-Setup && PUBLIC=1 ./update-backup.sh
git tag -a rollback-$(date +%F)-github origin/main -m "before update"   # a way back
git add -A && git commit -m "Update" && git push
```

---

## Undo / uninstall

* Undo one install: `~/.local/share/nothing-setup-backups/<date>/restore.sh`, then log out.
  This restores the files and GNOME settings exactly as they were before that run.
* Turn everything off but keep the files: open the **Extensions** app and switch off
  Nothing Widgets / Nothing Display / DOT-UI / DOT-UI lock screen / Quick Settings Pages. Then, in
  Settings → Appearance, pick the default style.
* Boot extras: `sudo ~/dot-ui/boot/fast-boot.sh --undo`.
* Login-screen picture: `pkexec bash ~/dot-ui/login-screen/undo.sh`.
* Phone: `~/dot-ui/phone/uninstall.sh` (add `--forget` to also remove its settings and log).
* Power button back to asking: `gsettings set org.gnome.settings-daemon.plugins.power power-button-action interactive`.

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
| Notch not showing | Check DOT-UI › Notch is on, or run `dotui-notch` (in `~/.local/bin`). |
| Quick Settings show every row | Quick Settings Pages is off. Turn it on in the Extensions app. |
| Lumi: "GPT-OSS could not start" | Press F5 to see the notch's message; the log is `$XDG_RUNTIME_DIR/ghost-daemon.log`. Check `~/llama.cpp/build/bin/llama-server` exists and was built with CUDA (Setup guide, step 2). |
| Design: "cannot see pages" | The model chosen for Design is a text model. Pick a vision model (one with an `mmproj` file next to it) in DOT-UI › Lumi › Models, or set it to Automatic. |
| A model I added is not listed | Put it in its own folder under `~/models` and press *Rescan* in DOT-UI › Lumi › Models. A model marked *too big* does not fit graphics memory plus half the RAM. |
| Lumi answers slowly / runs out of memory | Close games and other GPU apps; it needs about 5.5 GB of VRAM. |
| No pictures in Lumi for LibreOffice | stable-diffusion.cpp or a model file is missing: Setup guide, step 4. |
| No sparkle button on LibreOffice | Log out and in after installing; it shows only on Writer, Calc and Impress documents (not the Start Center or the template chooser). |
| LibreOffice has no Lumi menu | Install the add-on (Setup guide, step 7) and restart LibreOffice. |
| Mouse remapping does nothing | Give the one-time permission (Setup guide, Part 3), then unplug and replug the mouse. |
| Lock screen looks like GNOME's own | DOT-UI › Theme › Lock screen: turn on the lock screen extension, then log out and in. It shows when you lock (Super+L, lid, screen timeout). |
| After a restart the login screen is Ubuntu's | That screen comes before you sign in and is not the lock screen. For your picture there, see *Part 3* of the Setup guide. |
| Lock picture looks like plain fog | Set Blur to *Soft* or *Off* in DOT-UI › Theme. |
| Glass UI looks solid | Needs `python3-pil`; then switch the style off and on again in DOT-UI › Theme. |
| "Power Off in 60 seconds" after opening the lid | The laptop sends a power-button press with the lid; the installer sets the power button to do nothing. |
| Phone: no calls in the notch | The phone must be connected (not only paired) with *Phone calls* allowed. The service log is `~/.cache/dot-ui/phone.log`; `systemctl --user restart dot-ui-phone` restarts it. |
| Phone: no messages from Android | Turn on *Message access* for this computer in the phone's Bluetooth settings, then press *Sync*. |
| Phone: the caller hears noise | Use a headset, or keep the laptop's own mic; the voice cleaning needs about 3 seconds at the start of a call to learn the room. |
| GRUB menu still appears | It shows once after a failed boot, on purpose. Otherwise run `sudo ~/dot-ui/boot/fast-boot.sh` again after big updates. |

`AUDIT.md` lists every customisation and its exact location.

---

## Future scope

Planned next, not in this version:

* **Picture editing that works locally.** Edit a photo by describing the change ("remove the background",
  "make it evening", "fix the colours") with FLUX Kontext on your own graphics card, with a before/after
  preview and the original always kept. The first try was taken out because it was not reliable enough.
* **Faster, lighter AI.** Smaller models for quick jobs (proofreading, short answers) so the 20B model is only
  loaded for long writing; keeping the model warm between steps instead of reloading; fewer round trips
  for Writer and Impress drafts; smarter GPU sharing between GPT-OSS and FLUX on 6 GB cards.
* **Automatic formatting in LibreOffice:** headings, lists and tables tidied for you as Lumi writes.

---

## Credits & licences

The parts made for this setup are free software under the **GNU General Public License v3.0 or later**
([`LICENSE`](LICENSE)): you may use, change and share them, and a changed version you share must stay under the
same licence. Parts made by others keep their own licences, listed below; their full texts are in [`LICENSES/`](LICENSES).

| Part | Source | Licence |
|---|---|---|
| WhiteSur cursors | [vinceliuice/WhiteSur-cursors](https://github.com/vinceliuice/WhiteSur-cursors) | GPL-3.0 |
| dot-ui GTK / Shell theme (recoloured and modified) | based on [vinceliuice/WhiteSur-gtk-theme](https://github.com/vinceliuice/WhiteSur-gtk-theme) | MIT |
| Login-screen kit: copies Ubuntu's Yaru shell theme on your computer (not included) | [ubuntu/yaru](https://github.com/ubuntu/yaru) | GPL-3.0 / CC BY-SA 4.0 |
| User Themes extension | [GNOME Shell Extensions](https://gitlab.gnome.org/GNOME/gnome-shell-extensions) | GPL-2.0 or later |
| Space Grotesk, Space Mono, Doto | Google Fonts ([Space Grotesk](https://github.com/floriankarsten/space-grotesk), [Space Mono](https://github.com/googlefonts/spacemono), [Doto](https://github.com/oliverlalan/Doto)) | SIL Open Font License 1.1 |
| Weather data | [open-meteo.com](https://open-meteo.com) | CC BY 4.0 |
| Sample photo in the photo widget (`assets/sample.jpeg`) | [jaxparrow07/nothing-kde-widgets](https://github.com/jaxparrow07/nothing-kde-widgets) | GPL-3.0 |
| Wallpapers in the screenshots (not included): *Snowy Ubuntu* and other Ubuntu 26.04 wallpapers | Ubuntu 26.04 wallpapers (moskalenko-v and others) | CC BY-SA 4.0 |
| Demo music and cover (not included, fetched by `fetch-media.sh`) | Michael Laucke, *Gymnopédies 1 & 2*; Suzanne Valadon, portrait of Erik Satie | Public domain |
| llama.cpp (not included, built by you) | [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp) | MIT |
| GPT-OSS 20B (not included, downloaded) | [OpenAI](https://huggingface.co/openai/gpt-oss-20b), GGUF by [ggml-org](https://huggingface.co/ggml-org/gpt-oss-20b-GGUF) | Apache-2.0 |
| Qwen3-VL 8B Instruct (not included, downloaded) | [Qwen](https://huggingface.co/Qwen/Qwen3-VL-8B-Instruct), GGUF by [unsloth](https://huggingface.co/unsloth/Qwen3-VL-8B-Instruct-GGUF) | Apache-2.0 |
| stable-diffusion.cpp (not included) | [leejet/stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) | MIT |
| FLUX.1 Kontext [dev] (not included) | [Black Forest Labs](https://huggingface.co/black-forest-labs/FLUX.1-Kontext-dev) | FLUX.1 [dev] Non-Commercial License |
| Voice: onnx-asr, Silero VAD, Parakeet TDT (not included, downloaded) | [istupakov/onnx-asr](https://github.com/istupakov/onnx-asr), [snakers4/silero-vad](https://github.com/snakers4/silero-vad), [NVIDIA Parakeet](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2) | MIT, MIT, CC-BY-4.0 |
| Studio models: IS-Net (rembg), MobileSAM, LaMa, Real-ESRGAN (not included, downloaded) | [danielgatis/rembg](https://github.com/danielgatis/rembg), [Acly/MobileSAM](https://huggingface.co/Acly/MobileSAM), [Carve/LaMa-ONNX](https://huggingface.co/Carve/LaMa-ONNX), [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) | Apache-2.0, Apache-2.0, Apache-2.0, BSD-3-Clause |
| Lyrics | [lrclib.net](https://lrclib.net) | free API |
| Nothing-widgets, nothing-display, quick-pages, DOT-UI, the notch, Lumi, Writing Tools, Lumi for LibreOffice, Share (own implementation), Studio and its icon, Phone and its icon, Theme page, Glass UI, dot-lock lock screen, login-screen kit, mouse remapper, weather icons, dot wallpapers, built-in glyphs (Breathe, Orbit, Smile) | made for this setup | GPL-3.0-or-later ([`LICENSE`](LICENSE)) |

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

An unofficial, independent fan project: not affiliated with or endorsed by Nothing Technology Limited or Canonical. "Nothing", "Nothing OS" and "Ubuntu" are trademarks of their owners and are used here only to describe the style this setup is inspired by.

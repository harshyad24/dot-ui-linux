# dot-ui-linux: a Nothing-inspired GNOME desktop with macOS touches

> **Unofficial fan project.** Inspired by the look of Nothing OS. Not affiliated with, endorsed by
> or connected to Nothing Technology Limited. No Nothing fonts, logos or apps are included.

Everything customised on this Ubuntu install (Dec 2–17 2026): the theme, icons, fonts,
desktop widgets (incl. Screen Time and weather forecast), Glyph Matrix, display switcher,
the DOT-UI Quick Settings tiles (Storage, Wellbeing, GPU), paged Quick Settings,
the **dot-ui notch** (one island for music, timers, calendar, camera and files), **Lumi**, an AI assistant
that runs entirely on your own computer (GPT-OSS 20B, optional), **Writing Tools** in any app,
**Lumi for LibreOffice** (chat, charts, documents and slides with AI pictures), **Quick Share** with Android phones,
a mouse button remapper, an optional macOS-style boot splash, and the GNOME settings that tie them together.

The AI parts are optional and need an NVIDIA graphics card with 6 GB or more; everything else works without them.
See the **[Setup guide](#setup-guide)**.

Made on **Ubuntu 26.04, GNOME Shell 50** (MSI GF65 Thin, i7-9750H + RTX 2060).
Built and tested on Ubuntu, but nothing in it is tied to Ubuntu: it needs **GNOME Shell 48–50**,
so it should also work on Fedora, Arch, Debian and others (untested there; see *Other distros*). Other PCs are fine too; see *Hardware notes*.

---

## Preview

**Lumi for LibreOffice** (17 Dec 2026): the chat on a Writer document, dark and light, with a table and an
illustrative chart in the draft.

![Lumi for LibreOffice: dark, light, and a draft with a chart](Preview/Lumi%20for%20LibreOffice.png)

The full demo below was recorded on 12 Dec 2026, before the dot-ui notch replaced the old Dynamic Island
(Cartouche, now removed). Items 1–3 show the old island; the notch does the same jobs.

![Full demo: music and a timer in the Dynamic Island, a smart stack, the battery card, paged Quick Settings, light and dark](Preview/Full%20Demo.gif)

🎬 Full-quality video (1080p, 79 s): **[Preview/Full Demo.mp4](Preview/Full%20Demo.mp4)**. In order:

1. Music in the Dynamic Island: hover the top bar for the controls, next track, pause and play.
2. A timer and stopwatch: +1:00 and laps.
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

### v3 · 17 Dec 2026
**dot-ui notch** (replaces the Cartouche Dynamic Island, which is removed, credit and licence included)
* One notch at the top of the screen for everything: music with cover art and lyrics, timers and stopwatch,
  a calendar wheel with your appointments, a camera mirror, a file tray (drop files on it, Quick Share them).
* It sizes itself to what it shows. Settings: DOT-UI › Notch. Command: `dotui-notch`.

**Lumi**, an AI assistant on your own computer (optional, see the [Setup guide](#setup-guide))
* GPT-OSS 20B through llama.cpp. **F5** loads it, F5 again unloads it; it also unloads after 10 idle minutes,
  so it uses no memory when you aren't using it. Nothing is sent to the internet.
* Lives in the notch. Type or talk (voice with Silero VAD + Parakeet, on the CPU).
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
* Follow-up messages revise the draft on screen instead of starting a new one.
* Writing tools on each section and on text selected in the document (Expand, Improve, Shorter, Grammar,
  Tone): a preview first, then **Replace**.

**Quick Share** (Android): send and receive files with Android phones nearby, own implementation of the
protocol. Incoming files ask first, with the PIN shown.

**Devices** (DOT-UI › Devices): remap mouse buttons (e.g. a side button to Lumi or Show Apps). Needs a
one-time permission (a udev rule, see the Setup guide).

**Look**
* Circle app icons: every app's own logo on a round plate (Nothing-Circle, dark and light). They are
  made on your computer from the apps you have installed (`dot-ui/icons/make-circle-icons.py`), so other
  makers' logos are not shipped in this repo.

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
| Song lyrics in the notch | [lrclib.net](https://lrclib.net) (track title and artist) | while music plays with lyrics on |
| Quick Share | your phone, directly over your Wi-Fi network (mDNS) and Bluetooth | only while Quick Share is on |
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
   sudo ~/dot-ui/plymouth-mac/install.sh     # macOS-style boot (silent; add --with-chime for a startup sound)
   ```
   Undo: `sudo ~/dot-ui/boot/fast-boot.sh --undo`, `sudo ~/dot-ui/plymouth-mac/restore.sh`.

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
3. Circle app icons are made from your installed apps during the install (needs `python3-pil`).
   Install new apps later? Run `python3 ~/dot-ui/icons/make-circle-icons.py --install` again.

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
  When it says `server is listening`, press Ctrl+C. Later loads take about 20 s.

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

**5. LibreOffice**
* The **Lumi** menu + Writing Tools toolbar: DOT-UI › Lumi › LibreOffice › Install
  (or `cd ~/dot-ui/libreoffice && ./build.sh && unopkg add --force ghost-tools.oxt`). Restart LibreOffice.
* The sparkle chat button needs nothing extra: open a Writer, Calc or Impress document.

**6. Use it**
* **F5** wakes Lumi, F5 again sends it to sleep.
* Select text → pen button → Writing Tools. In LibreOffice → sparkle button → chat.

### Part 3: things that need a password (optional)
```bash
# mouse button remapper (DOT-UI › Devices does this for you with "Give permission")
pkexec cp ~/dot-ui/devices/70-dot-ui-mouse.rules /etc/udev/rules.d/ && pkexec udevadm control --reload
systemctl --user enable --now dot-ui-mouse.service
# boot extras
sudo ~/dot-ui/boot/fast-boot.sh
sudo ~/dot-ui/plymouth-mac/install.sh
```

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
| **dot-ui@local** | Quick Settings tiles: **Storage** (space, cleanup), **Wellbeing** (per-app screen time, daily limits), **GPU** (Intel/RTX status, power profile, which apps use the RTX), **Lumi**, **Quick Share**. The **dot-ui notch**, **Lumi** (F5), **Writing Tools** (pen button, Ctrl+Alt+W) and the **Lumi for LibreOffice** button. "Details…" opens the full DOT-UI window (Storage, Wellbeing, GPU, Widgets, Notch, Lumi, Quick Share, Devices pages). |
| **quick-pages@local** | Quick Settings tiles show 3 rows at a time with page dots, like Windows 11. Change page with the mouse wheel, by dragging anywhere over the tiles (left/right/up/down), or by clicking a dot. The page slide-in animates the new page (fixed: a one-frame line used to flash over the battery percentage). |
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
| Notch command | `~/.local/bin/dotui-notch` |
| Notch, Lumi, mouse and Lumi-for-LibreOffice settings | `~/.config/dot-ui/notch.json`, `ghost.json`, `mouse.json`, `office-ai.json` |
| Lumi (daemon, voice, app tools) | `~/dot-ui/ghost/` (Python venv made in the Setup guide) |
| Lumi for LibreOffice chat panel | `~/dot-ui/office/` |
| LibreOffice add-on (Lumi menu) | `~/dot-ui/libreoffice/` |
| Quick Share, mouse remapper, circle-icon maker | `~/dot-ui/quickshare/`, `~/dot-ui/devices/`, `~/dot-ui/icons/` |
| GPT-OSS launcher (chat in the browser, port 8080) | `~/llama.cpp/start-gpt-oss.sh`, menu entry *GPT-OSS Chat* |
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
| AI models and the llama.cpp / stable-diffusion.cpp builds | Too big and under their own licences: the [Setup guide](#setup-guide) builds and downloads them. |
| Circle app icons | Made from your own installed apps during install; other makers' logos are not shipped. |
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
backups); Nothing fonts, personal wallpapers, circle icons and screen-time data stay out through `.gitignore`:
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
  Nothing Widgets / Nothing Display / DOT-UI / Quick Settings Pages. Then, in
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
| Notch not showing | Check DOT-UI › Notch is on, or run `dotui-notch` (in `~/.local/bin`). |
| Quick Settings show every row | Quick Settings Pages is off. Turn it on in the Extensions app. |
| Lumi: "GPT-OSS could not start" | Press F5 to see the notch's message; the log is `$XDG_RUNTIME_DIR/ghost-daemon.log`. Check `~/llama.cpp/build/bin/llama-server` exists and was built with CUDA (Setup guide, step 2). |
| Lumi answers slowly / runs out of memory | Close games and other GPU apps; it needs about 5.5 GB of VRAM. |
| No pictures in Lumi for LibreOffice | stable-diffusion.cpp or a model file is missing: Setup guide, step 4. |
| No sparkle button on LibreOffice | Log out and in after installing; it shows only on Writer, Calc and Impress documents (not the Start Center or the template chooser). |
| LibreOffice has no Lumi menu | Install the add-on (Setup guide, step 5) and restart LibreOffice. |
| Mouse remapping does nothing | Give the one-time permission (Setup guide, Part 3), then unplug and replug the mouse. |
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
| User Themes extension | [GNOME Shell Extensions](https://gitlab.gnome.org/GNOME/gnome-shell-extensions) | GPL-2.0 or later |
| Space Grotesk, Space Mono, Doto | Google Fonts ([Space Grotesk](https://github.com/floriankarsten/space-grotesk), [Space Mono](https://github.com/googlefonts/spacemono), [Doto](https://github.com/oliverlalan/Doto)) | SIL Open Font License 1.1 |
| Weather data | [open-meteo.com](https://open-meteo.com) | CC BY 4.0 |
| Sample photo in the photo widget (`assets/sample.jpeg`) | [jaxparrow07/nothing-kde-widgets](https://github.com/jaxparrow07/nothing-kde-widgets) | GPL-3.0 |
| Wallpaper in the screenshots: *Snowy Ubuntu* (not included) | moskalenko-v, Ubuntu 26.04 wallpapers | CC BY-SA 4.0 |
| Demo music and cover (not included, fetched by `fetch-media.sh`) | Michael Laucke, *Gymnopédies 1 & 2*; Suzanne Valadon, portrait of Erik Satie | Public domain |
| llama.cpp (not included, built by you) | [ggml-org/llama.cpp](https://github.com/ggml-org/llama.cpp) | MIT |
| GPT-OSS 20B (not included, downloaded) | [OpenAI](https://huggingface.co/openai/gpt-oss-20b), GGUF by [ggml-org](https://huggingface.co/ggml-org/gpt-oss-20b-GGUF) | Apache-2.0 |
| stable-diffusion.cpp (not included) | [leejet/stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) | MIT |
| FLUX.1 Kontext [dev] (not included) | [Black Forest Labs](https://huggingface.co/black-forest-labs/FLUX.1-Kontext-dev) | FLUX.1 [dev] Non-Commercial License |
| Voice: onnx-asr, Silero VAD, Parakeet TDT (not included, downloaded) | [istupakov/onnx-asr](https://github.com/istupakov/onnx-asr), [snakers4/silero-vad](https://github.com/snakers4/silero-vad), [NVIDIA Parakeet](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2) | MIT, MIT, CC-BY-4.0 |
| Lyrics | [lrclib.net](https://lrclib.net) | free API |
| Nothing-widgets, nothing-display, quick-pages, DOT-UI, the notch, Lumi, Writing Tools, Lumi for LibreOffice, Quick Share (own implementation), mouse remapper, boot splash & chime, weather icons, dot wallpapers, built-in glyphs (Breathe, Orbit, Smile) | made for this setup | |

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

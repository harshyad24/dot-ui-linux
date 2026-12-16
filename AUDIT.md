# Customisation audit (updated 17 Dec 2026)

Every change made to this Ubuntu 26.04 / GNOME 50 install since setup (2 Dec 2026),
whether it is in the backup, and where it lives.
✔ = in this package · ✖ = intentionally not included · ↺ = recreated automatically

## Per-user files (home folder)
| ✔ | Path | Notes |
|---|---|---|
| ✔ | `~/.themes/Nothing-macOS`, `~/.themes/Nothing-macOS-Light` | GTK 3/4 + GNOME Shell theme |
| ✖ | `~/.themes/WhiteSur-Dark-solid` | downloaded during setup, not used |
| ✔ | `~/.local/share/icons/WhiteSur-grey`, `WhiteSur-cursors` | |
| ↺ | `~/.local/share/icons/Nothing-Circle`, `Nothing-Circle-Light` | circle app icons, made on install from your own apps (`make-circle-icons.py`) |
| ✖ | `~/.local/share/icons/hicolor/*steam*` | made by Steam |
| ✔ | `~/.local/share/fonts/nothing/` | Space Grotesk, Space Mono, Doto (Ndot, NType 82 are Nothing's: local backup only) |
| ✔ | `~/.config/gtk-3.0/{gtk.css,settings.ini}`, `~/.config/gtk-4.0/{gtk.css,settings.ini}` | window buttons, accent |
| ↺ | `~/snap/*/current/.config/gtk-{3,4}.0/*` | symlinks to the files above; installer recreates them |
| ✔ | `~/.local/share/gnome-shell/extensions/nothing-widgets@local` | widgets (incl. Screen Time, weather forecast) + Glyph Matrix (`glyph.js`, built-in glyphs in `assets/glyphs`). Glyph sync was removed. |
| ✔ | `~/.local/share/gnome-shell/extensions/nothing-display@local` | Display tile, Super+P |
| ✔ | `~/.local/share/gnome-shell/extensions/dot-ui@local` | Storage / Wellbeing / GPU / Lumi / Quick Share tiles, the notch, Lumi, Writing Tools, Lumi for LibreOffice button |
| ✔ | `~/.local/share/gnome-shell/extensions/quick-pages@local` | Quick Settings: 3 rows per page |
| ✔ | `~/.local/share/gnome-shell/extensions/user-theme@…` | |
| ✔ | `~/.config/nothing-widgets/config.json`, `display.json`, `glyphs/` (14) | |
| ✔ | `~/.config/dot-ui/gpu.json` | profile: performance |
| ✔ | `~/.config/dot-ui/notch.json`, `ghost.json`, `mouse.json`, `office-ai.json` | notch, Lumi, mouse remapper, sparkle button position |
| ✔ (opt.) | `~/.config/dot-ui/quickshare.json`, `~/.local/share/dot-ui/{todo,notes,tray,circle-icons}.json` | personal: `--with-data`, never on GitHub |
| ✔ | `~/dot-ui/notch/`, `~/.local/bin/dotui-notch` | notch helper (calendar, lyrics, camera) + command |
| ✔ | `~/dot-ui/ghost/` | Lumi daemon, voice, MCP app tools, Lumi-for-LibreOffice brain (`office_ai.py`) |
| ↺ | `~/dot-ui/ghost/.venv` | rebuilt from `requirements.txt` (Setup guide) |
| ✔ | `~/dot-ui/office/` | Lumi for LibreOffice chat panel (GTK + WebKit) |
| ✔ | `~/dot-ui/libreoffice/` | LibreOffice add-on (Lumi menu, Writing Tools toolbar) |
| ✔ | `~/dot-ui/quickshare/`, `~/dot-ui/devices/`, `~/dot-ui/icons/` | Quick Share, mouse remapper (+ user service), circle-icon maker |
| ✔ | `~/llama.cpp/start-gpt-oss.sh`, `~/.local/share/applications/gpt-oss.desktop` | GPT-OSS chat launcher |
| ✖ | `~/llama.cpp`, `~/stable-diffusion.cpp`, `~/whisper.cpp` builds, `~/models/`, `~/.cache/huggingface` | built / downloaded by the Setup guide |
| ✖ | `~/Pictures/Lumi/` | pictures Lumi made: yours, never packaged |
| ✔ | `~/dot-ui/app`, `README.md`, `reference/`, `plymouth/` | DOT-UI backend + UI, old boot-splash source |
| ✔ | `~/dot-ui/plymouth-mac/` | Ubuntu Mac splash: theme, assets, `install.sh`/`restore.sh` |
| ✔ | `~/dot-ui/boot/fast-boot.sh` | GRUB fast boot (`--undo` to remove) |
| ✔ | `~/dot-ui/dev/` | headless tests and film scripts (their screenshots, films and disk scripts are not in the GitHub copy) |
| ✔ | `~/.local/share/applications/org.dotui.Suite.desktop` | hidden launcher |
| ↺ | `~/.local/share/applications/*` with `X-DotUI-GPU=managed` | per-app GPU choices, recreated from the GPU tile |
| ✔ (opt.) | `~/.local/share/dot-ui/wellbeing.db` | `--with-data` |
| ✔ | `~/.local/share/backgrounds/` | |
| ✔ | VS Code `window.titleBarStyle: native` | `app-tweaks.json` |

## GNOME settings (dconf) ✔
* `/org/gnome/desktop/interface/`: accent red, prefer-dark, fonts, themes, cursor, weekday clock, hot corners
* `/org/gnome/desktop/wm/preferences/`: `appmenu:minimize,maximize,close`, title font
* `/org/gnome/mutter/`: edge-tiling off, tiled-left/right keys cleared
* `/org/gnome/shell/extensions/`: dash-to-dock, appindicator, ding, tiling-assistant, user-theme
* `/org/gnome/shell/`: `enabled-extensions` (merged, never removed), `favorite-apps`

## System-level (outside home) ✖
| Change | Status |
|---|---|
| NVIDIA 620 open driver, HWE kernel, restricted addons | from the Ubuntu installer |
| `systemd-container` package (3 Dec) | installed for headless testing, not needed by the desktop |
| DOT-UI Plymouth splash | installed then removed at your request; source kept |
| `/etc/grub.d/99_fast_boot` (5 Dec) | hides the GRUB menu (Esc shows it); from `~/dot-ui/boot/fast-boot.sh` |
| `/usr/share/plymouth/themes/ubuntu-mac` + default-theme alternative | Ubuntu Mac splash; old settings in `/var/backups/ubuntu-mac-splash` |
| `/etc/systemd/system/ubuntu-mac-chime.service`, `/usr/local/lib/ubuntu-mac/` (`chime.sh`, `finish.sh`), `/usr/share/sounds/ubuntu-mac/` | moves the boot bar in real time (never delays boot) |
| `/etc/systemd/system/gdm.service.d/ubuntu-mac-finish.conf` | gdm glides the bar to 100 % right before the login screen |
| `/etc/ubuntu-mac/no-chime` | boot sound off (your request) |
| `/etc/udev/rules.d/70-dot-ui-mouse.rules` | only if you give the mouse remapper permission (pkexec) |
| CUDA 13.5 toolkit in `/usr/local/cuda-13.5` | for building llama.cpp / stable-diffusion.cpp |
| `ec_sys` keyboard test | module unloaded, EC value restored; nothing persists |
| Snap user services (`snap.*`) | Ubuntu defaults, not customisation |

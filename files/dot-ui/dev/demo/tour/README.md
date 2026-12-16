# Full-tour film

Records the README's tour clips in a headless GNOME Shell with the real extensions and, for parts B and C, the real
models (GPT-OSS 20B, FLUX). Neutral demo data only (`../prep-public.py`): London weather, a sample to-do list and note,
no photos, no Wi-Fi name (the tile is hidden). LibreOffice uses a private profile and a made-up bakery.

```
./run.sh a-desktop                 # desktop, notch, Quick Settings, DOT-UI app (no model)          ~3 min
./run.sh b-lumi 1500               # Lumi in the notch + Writing Tools in Text Editor (GPT-OSS)    ~6 min
./office-prep.sh && ./run.sh c-office 3000              # Calc + Writer (GPT-OSS + FLUX)         ~15 min
#   ONLY=calc / ONLY=writer records one half (run office-prep.sh before each)
python3 make-media.py <dir>        # one GIF per chapter + dot-ui-tour.mp4 from every *-out/clip-*.mp4
```

Each chapter is filmed in clips; waits for the model are left out between clips. `lib.js` has the shared helpers
(virtual mouse and keyboard, captions, `rec()`/`cut()`). Filmed apps start as their own user services so GNOME
does not file their windows under the app that launched the test shell.

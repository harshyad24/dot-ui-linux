// dot-ui notch: the things the notch shows and controls. No UI here.
// Media (MPRIS), timers + focus + stopwatch, to-do, notes, file tray, clipboard, battery, Bluetooth,
// downloads, calendar, audio outputs/apps, CPU. Each is an EventEmitter that says 'changed'.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Signals from 'resource:///org/gnome/shell/misc/signals.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {dataFile, readJSON, writeJSON, nowS, helper, clearSource, run} from './util.js';

const MPRIS = 'org.mpris.MediaPlayer2.';
const PLAYER = 'org.mpris.MediaPlayer2.Player';
const ART_DIR = GLib.build_filenamev([GLib.get_user_cache_dir(), 'dot-ui', 'art']);

const unpack = v => (v instanceof GLib.Variant ? v.recursiveUnpack() : v);

/* ======================= music: whatever MPRIS player is playing ======================= */
export class Media extends Signals.EventEmitter {
    constructor() {
        super();
        this._players = new Map();      // bus name -> {proxy, last}
        this.active = null;              // the player shown
        this._bus = Gio.DBus.session;
        this._watch = this._bus.signal_subscribe('org.freedesktop.DBus', 'org.freedesktop.DBus', 'NameOwnerChanged',
            '/org/freedesktop/DBus', null, Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _sig, params) => {
                const [name, , owner] = params.deep_unpack();
                if (!name.startsWith(MPRIS))
                    return;
                if (owner)
                    this._add(name);
                else
                    this._remove(name);
            });
        this._bus.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames', null,
            null, Gio.DBusCallFlags.NONE, -1, null, (c, r) => {
                try {
                    const [names] = c.call_finish(r).deep_unpack();
                    names.filter(n => n.startsWith(MPRIS)).forEach(n => this._add(n));
                } catch {}
            });
        this._lastTitle = '';
    }

    _add(name) {
        if (this._players.has(name))
            return;
        const entry = {proxy: null, last: GLib.get_monotonic_time(), name};
        this._players.set(name, entry);
        Gio.DBusProxy.new(this._bus, Gio.DBusProxyFlags.GET_INVALIDATED_PROPERTIES, null, name,
            '/org/mpris/MediaPlayer2', PLAYER, null, (_o, res) => {
                try {
                    entry.proxy = Gio.DBusProxy.new_finish(res);
                } catch {
                    this._players.delete(name);
                    return;
                }
                entry.sig = entry.proxy.connect('g-properties-changed', () => {
                    entry.last = GLib.get_monotonic_time();
                    this._pick();
                });
                entry.seek = entry.proxy.connect('g-signal', (_p, _s, sig) => {
                    if (sig === 'Seeked')
                        this.emit('seeked');
                });
                this._pick();
            });
        // its process: a snap or flatpak player (Brave, Spotify…) keeps artwork in its own private /tmp
        this._bus.call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'GetConnectionUnixProcessID',
            new GLib.Variant('(s)', [name]), null, Gio.DBusCallFlags.NONE, 1000, null, (c, r) => {
                try {
                    entry.pid = c.call_finish(r).deep_unpack()[0];
                } catch {}
            });
        // a friendly name for the app (Brave, Rhythmbox…)
        this._bus.call(name, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2', 'Identity']), null, Gio.DBusCallFlags.NONE, 1000, null,
            (c, r) => {
                try {
                    entry.identity = c.call_finish(r).deep_unpack()[0].unpack();
                } catch {}
            });
    }

    _remove(name) {
        const e = this._players.get(name);
        if (!e)
            return;
        if (e.proxy) {
            e.proxy.disconnect(e.sig);
            e.proxy.disconnect(e.seek);
        }
        this._players.delete(name);
        this._pick();
    }

    _prop(e, k) {
        return unpack(e?.proxy?.get_cached_property(k));
    }

    _pick() {
        const list = [...this._players.values()].filter(e => e.proxy && this._prop(e, 'Metadata')?.['xesam:title']);
        const playing = list.filter(e => this._prop(e, 'PlaybackStatus') === 'Playing');
        const pool = playing.length ? playing : list;
        pool.sort((a, b) => b.last - a.last);
        this.active = pool[0] ?? null;
        const s = this.state();
        const key = s ? `${s.title}\u0001${s.artist}` : '';
        if (key && key !== this._lastTitle && s.playing) {
            this._lastTitle = key;
            this.emit('track', s);
        } else if (!key) {
            this._lastTitle = '';
        }
        this._fetchArt(s);
        this.emit('changed');
    }

    /** {title, artist, album, art (local path or ''), playing, length (s), canNext, canPrev, shuffle, app} or null */
    state() {
        const e = this.active;
        if (!e)
            return null;
        const md = this._prop(e, 'Metadata') ?? {};
        const artist = md['xesam:artist'];
        const art = this._art(e, md);
        return {
            title: md['xesam:title'] ?? '',
            artist: Array.isArray(artist) ? artist.join(', ') : artist ?? '',
            album: md['xesam:album'] ?? '',
            trackId: md['mpris:trackid'] ?? '/org/mpris/MediaPlayer2/TrackList/NoTrack',
            url: md['xesam:url'] ?? '',
            art,
            playing: this._prop(e, 'PlaybackStatus') === 'Playing',
            length: (md['mpris:length'] ?? 0) / 1e6,
            canNext: this._prop(e, 'CanGoNext') !== false,
            canPrev: this._prop(e, 'CanGoPrevious') !== false,
            canSeek: !!this._prop(e, 'CanSeek'),
            shuffle: this._prop(e, 'Shuffle'),
            app: e.identity ?? e.name.slice(MPRIS.length).split('.')[0],
            bus: e.name,
        };
    }

    /** a local picture for the track: the player's own artwork (also from a snap's private /tmp),
     *  a downloaded cover, the cover of a local music file, or the YouTube thumbnail */
    _art(e, md) {
        const url = md['mpris:artUrl'] ?? '';
        let art = '';
        if (url.startsWith('file://')) {
            const p = Gio.File.new_for_uri(url).get_path() ?? '';
            if (p && GLib.file_test(p, GLib.FileTest.EXISTS))
                art = p;
            else if (p && e.pid)
                art = this._fromSandbox(e.pid, p);
        } else if (url.startsWith('http')) {
            art = this._artCache(url) ?? '';
        } else if (url.startsWith('data:image/')) {
            art = this._fromData(url);
        }
        if (!art)
            art = this._fileArt(md) ?? '';
        if (!art)
            art = this._ytArt(md) ?? '';
        return art;
    }

    /** copy a picture out of a sandboxed player's private /tmp (seen through /proc/PID/root) */
    _fromSandbox(pid, path) {
        let mtime = 0;
        try {
            mtime = Gio.File.new_for_path(`/proc/${pid}/root${path}`).query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null)
                .get_attribute_uint64('time::modified');
        } catch {
            return '';
        }
        const key = `${pid}:${path}:${mtime}`;     // a player may rewrite the same file for the next song
        this._sandboxArt ??= new Map();
        if (this._sandboxArt.has(key))
            return this._sandboxArt.get(key);
        let out = '';
        try {
            const src = Gio.File.new_for_path(`/proc/${pid}/root${path}`);
            GLib.mkdir_with_parents(ART_DIR, 0o700);
            out = GLib.build_filenamev([ART_DIR, `sb-${this._hash(key)}.img`]);
            src.copy(Gio.File.new_for_path(out), Gio.FileCopyFlags.OVERWRITE, null, null);
        } catch {
            out = '';
        }
        if (this._sandboxArt.size > 40)
            this._sandboxArt.clear();
        this._sandboxArt.set(key, out);
        return out;
    }

    _fromData(url) {
        const out = GLib.build_filenamev([ART_DIR, `data-${this._hash(url)}.img`]);
        if (GLib.file_test(out, GLib.FileTest.EXISTS))
            return out;
        try {
            const b64 = url.slice(url.indexOf(',') + 1);
            GLib.mkdir_with_parents(ART_DIR, 0o700);
            GLib.file_set_contents(out, GLib.base64_decode(b64));
            return out;
        } catch {
            return '';
        }
    }

    /** local music with no artwork from the player: cover.jpg next to it, or the picture inside the file */
    _fileArt(md) {
        const u = md['xesam:url'] ?? '';
        if (!u.startsWith('file://'))
            return null;
        const out = GLib.build_filenamev([ART_DIR, `file-${this._hash(u)}.img`]);
        if (GLib.file_test(out, GLib.FileTest.EXISTS))
            return out;
        this._fileTried ??= new Set();
        if (!this._fileTried.has(u)) {
            this._fileTried.add(u);
            const p = Gio.File.new_for_uri(u).get_path();
            if (p) {
                GLib.mkdir_with_parents(ART_DIR, 0o700);
                helper('art', p, out).then(r => {
                    if (r.ok)
                        this.emit('changed');
                }).catch(() => {});
            }
        }
        return null;
    }

    _hash(s) {
        return GLib.compute_checksum_for_string(GLib.ChecksumType.SHA1, s, -1).slice(0, 16);
    }

    _artCache(url) {
        const p = GLib.build_filenamev([ART_DIR, `${this._hash(url)}.img`]);
        return GLib.file_test(p, GLib.FileTest.EXISTS) ? p : null;
    }

    _ytArt(md) {
        const m = (md['xesam:url'] ?? '').match(/(?:v=|youtu\.be\/)([\w-]{11})/);
        if (!m)
            return null;
        return this._artCache(`https://i.ytimg.com/vi/${m[1]}/hqdefault.jpg`);
    }

    _fetchArt(s) {
        if (!s)
            return;
        const md = this._prop(this.active, 'Metadata') ?? {};
        let url = md['mpris:artUrl'] ?? '';
        const yt = (md['xesam:url'] ?? '').match(/(?:v=|youtu\.be\/)([\w-]{11})/);
        if (!url.startsWith('http') && !(url.startsWith('file://') && GLib.file_test(Gio.File.new_for_uri(url).get_path() ?? '', GLib.FileTest.EXISTS)) && yt)
            url = `https://i.ytimg.com/vi/${yt[1]}/hqdefault.jpg`;
        if (!url.startsWith('http') || this._artCache(url) || this._fetching === url)
            return;
        this._fetching = url;
        GLib.mkdir_with_parents(ART_DIR, 0o700);
        const dest = GLib.build_filenamev([ART_DIR, `${this._hash(url)}.img`]);
        run(['curl', '-sfL', '--max-time', '8', '-o', `${dest}.part`, url]).then(() => {
            GLib.rename(`${dest}.part`, dest);
            this._fetching = null;
            this.emit('changed');
        }).catch(() => {
            this._fetching = null;
        });
    }

    _call(method, params = null) {
        const e = this.active;
        if (!e)
            return;
        this._bus.call(e.name, '/org/mpris/MediaPlayer2', PLAYER, method, params, null, Gio.DBusCallFlags.NONE, 2000, null, null);
    }

    playPause() {
        this._call('PlayPause');
    }

    next() {
        this._call('Next');
    }

    previous() {
        this._call('Previous');
    }

    seekTo(sec) {
        const s = this.state();
        if (s)
            this._call('SetPosition', new GLib.Variant('(ox)', [s.trackId.startsWith('/') ? s.trackId : '/org/mpris/MediaPlayer2/TrackList/NoTrack', Math.round(sec * 1e6)]));
    }

    toggleShuffle() {
        const e = this.active;
        if (!e)
            return;
        const cur = !!this._prop(e, 'Shuffle');
        this._bus.call(e.name, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Set',
            new GLib.Variant('(ssv)', [PLAYER, 'Shuffle', new GLib.Variant('b', !cur)]), null, Gio.DBusCallFlags.NONE, 1000, null, null);
    }

    raise() {
        const e = this.active;
        if (e)
            this._bus.call(e.name, '/org/mpris/MediaPlayer2', 'org.mpris.MediaPlayer2', 'Raise', null, null, Gio.DBusCallFlags.NONE, 1000, null, null);
    }

    /** Position in seconds (asks the player; cached value is not kept up to date by players). */
    position() {
        const e = this.active;
        if (!e)
            return Promise.resolve(0);
        return new Promise(resolve => this._bus.call(e.name, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', [PLAYER, 'Position']), null, Gio.DBusCallFlags.NONE, 800, null, (c, r) => {
                try {
                    resolve(Number(c.call_finish(r).deep_unpack()[0].unpack()) / 1e6);
                } catch {
                    resolve(0);
                }
            }));
    }

    destroy() {
        this._bus.signal_unsubscribe(this._watch);
        for (const n of [...this._players.keys()])
            this._remove(n);
    }
}

/* ======================= timer, stopwatch, focus (pomodoro) ======================= */
// One clock for everything: the notch, Ghost ("timer 5 minutes") and the D-Bus interface use it.
const FOCUS_LOG = dataFile('focus-log.json');

export class Timers extends Signals.EventEmitter {
    constructor(conf) {
        super();
        this._conf = conf;
        this.timer = null;      // {end, total, paused: left|null}
        this.watch = null;      // {start, acc, running, laps: []}
        this.focus = null;      // {phase: 'focus'|'break', end, total, paused, round}
        this._tick = 0;
    }

    _mono() {
        return GLib.get_monotonic_time() / 1e6;
    }

    _ensureTick() {
        if (this._tick)
            return;
        this._tick = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            const t = this._mono();
            if (this.timer && this.timer.paused === null && t >= this.timer.end) {
                const total = this.timer.total;
                this.timer = null;
                this.emit('done', {kind: 'timer', total});
            }
            if (this.focus && this.focus.paused === null && t >= this.focus.end) {
                const was = this.focus.phase;
                if (was === 'focus')
                    this._log(this.focus.total / 60);
                const next = was === 'focus' ? 'break' : 'focus';
                const round = this.focus.round + (was === 'break' ? 1 : 0);
                this._startFocus(next, round);
                this.emit('done', {kind: was});
            }
            this.emit('tick');
            if (!this.timer && !this.focus && !this.watch?.running) {
                this._tick = 0;
                this.emit('changed');
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    /* timer */
    startTimer(secs) {
        secs = Math.max(1, Math.round(secs));
        this.timer = {end: this._mono() + secs, total: secs, paused: null};
        this._ensureTick();
        this.emit('changed');
        this.emit('started', {kind: 'timer', secs});
    }

    timerLeft() {
        if (!this.timer)
            return 0;
        return this.timer.paused ?? Math.max(0, this.timer.end - this._mono());
    }

    pauseTimer() {
        if (!this.timer)
            return;
        if (this.timer.paused === null) {
            this.timer.paused = this.timerLeft();
        } else {
            this.timer.end = this._mono() + this.timer.paused;
            this.timer.paused = null;
            this._ensureTick();
        }
        this.emit('changed');
    }

    addTimer(secs) {
        if (!this.timer)
            return this.startTimer(secs);
        if (this.timer.paused !== null)
            this.timer.paused += secs;
        else
            this.timer.end += secs;
        this.timer.total += secs;
        this.emit('changed');
        return undefined;
    }

    stopTimer() {
        const had = !!this.timer;
        this.timer = null;
        this.emit('changed');
        return had;
    }

    /* stopwatch */
    watchTime() {
        if (!this.watch)
            return 0;
        return this.watch.acc + (this.watch.running ? this._mono() - this.watch.start : 0);
    }

    watchToggle() {
        if (!this.watch) {
            this.watch = {start: this._mono(), acc: 0, running: true, laps: []};
        } else if (this.watch.running) {
            this.watch.acc = this.watchTime();
            this.watch.running = false;
        } else {
            this.watch.start = this._mono();
            this.watch.running = true;
        }
        this._ensureTick();
        this.emit('changed');
    }

    watchLap() {
        if (this.watch?.running) {
            this.watch.laps.unshift(this.watchTime());
            this.watch.laps.length = Math.min(this.watch.laps.length, 20);
            this.emit('changed');
        }
    }

    watchReset() {
        this.watch = null;
        this.emit('changed');
    }

    /* focus */
    _startFocus(phase, round) {
        const min = phase === 'focus' ? this._conf.c.focusMin : this._conf.c.breakMin;
        const total = Math.max(1, min) * 60;
        this.focus = {phase, end: this._mono() + total, total, paused: null, round};
        this._ensureTick();
        this.emit('changed');
    }

    startFocus(phase = 'focus') {
        this._startFocus(phase, this.focus?.round ?? 1);
    }

    focusLeft() {
        if (!this.focus)
            return 0;
        return this.focus.paused ?? Math.max(0, this.focus.end - this._mono());
    }

    pauseFocus() {
        if (!this.focus)
            return;
        if (this.focus.paused === null) {
            this.focus.paused = this.focusLeft();
        } else {
            this.focus.end = this._mono() + this.focus.paused;
            this.focus.paused = null;
            this._ensureTick();
        }
        this.emit('changed');
    }

    skipFocus() {
        if (!this.focus)
            return;
        if (this.focus.phase === 'focus')
            this._log((this.focus.total - this.focusLeft()) / 60);
        this._startFocus(this.focus.phase === 'focus' ? 'break' : 'focus', this.focus.round + (this.focus.phase === 'break' ? 1 : 0));
    }

    stopFocus() {
        if (this.focus?.phase === 'focus')
            this._log((this.focus.total - this.focusLeft()) / 60);
        this.focus = null;
        this.emit('changed');
    }

    _log(min) {
        if (min < 1)
            return;
        const d = readJSON(FOCUS_LOG, {days: {}});
        const day = GLib.DateTime.new_now_local().format('%F');
        d.days[day] = Math.round((d.days[day] ?? 0) + min);
        writeJSON(FOCUS_LOG, d);
    }

    /** minutes focused per day for the last 7 days, oldest first: [[label, minutes]] */
    focusWeek() {
        const d = readJSON(FOCUS_LOG, {days: {}});
        const out = [];
        let t = GLib.DateTime.new_now_local();
        for (let i = 0; i < 7; i++) {
            out.unshift([t.format('%a')[0], d.days[t.format('%F')] ?? 0]);
            t = t.add_days(-1);
        }
        return out;
    }

    destroy() {
        this._tick = clearSource(this._tick);
    }
}

/* ======================= to-do (shared with Ghost and the To-do widget) ======================= */
const TODO = dataFile('todo.json');
const TODO_ARCHIVE = dataFile('todo-archive.json');

export class Todo extends Signals.EventEmitter {
    constructor() {
        super();
        this.items = [];
        this.load();
        this._mon = Gio.File.new_for_path(TODO).monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._mon.connect('changed', (_m, _f, _o, ev) => {
            if (ev === Gio.FileMonitorEvent.CHANGES_DONE_HINT || ev === Gio.FileMonitorEvent.CREATED) {
                if (this._selfWrite && GLib.get_monotonic_time() - this._selfWrite < 600000)
                    return;
                this.load();
                this.emit('changed');
            }
        });
        // done items from earlier days go to the archive (the widget would drop them otherwise)
        const today = GLib.DateTime.new_now_local().format('%F');
        const old = this.items.filter(it => it.done && it.doneAt && GLib.DateTime.new_from_unix_local(it.doneAt).format('%F') !== today);
        if (old.length)
            this._archive(old);
    }

    load() {
        this.items = (readJSON(TODO, {items: []}).items ?? []).filter(it => it && typeof it.text === 'string');
    }

    _save() {
        this._selfWrite = GLib.get_monotonic_time();
        writeJSON(TODO, {items: this.items});
        this.emit('changed');
    }

    sorted() {
        return [...this.items].sort((a, b) => (a.done - b.done) || ((b.star ? 1 : 0) - (a.star ? 1 : 0)) || (a.added - b.added));
    }

    add(text) {
        text = text.trim();
        if (!text)
            return;
        this.items.push({id: GLib.uuid_string_random().slice(0, 8), text, done: false, added: nowS(), doneAt: null, star: false});
        this._save();
    }

    toggle(id) {
        const it = this.items.find(i => i.id === id);
        if (!it)
            return;
        it.done = !it.done;
        it.doneAt = it.done ? nowS() : null;
        this._save();
    }

    star(id) {
        const it = this.items.find(i => i.id === id);
        if (it) {
            it.star = !it.star;
            this._save();
        }
    }

    remove(id) {
        this.items = this.items.filter(i => i.id !== id);
        this._save();
    }

    _archive(list) {
        const a = readJSON(TODO_ARCHIVE, {items: []});
        a.items = [...list, ...(a.items ?? [])].slice(0, 500);
        writeJSON(TODO_ARCHIVE, a);
        const ids = new Set(list.map(i => i.id));
        this.items = this.items.filter(i => !ids.has(i.id));
        this._save();
    }

    archiveDone() {
        const done = this.items.filter(i => i.done);
        if (done.length)
            this._archive(done);
        return done.length;
    }

    archived() {
        return readJSON(TODO_ARCHIVE, {items: []}).items ?? [];
    }

    restore(id) {
        const a = readJSON(TODO_ARCHIVE, {items: []});
        const it = (a.items ?? []).find(i => i.id === id);
        if (!it)
            return;
        a.items = a.items.filter(i => i.id !== id);
        writeJSON(TODO_ARCHIVE, a);
        it.done = false;
        it.doneAt = null;
        this.items.push(it);
        this._save();
    }

    destroy() {
        this._mon?.cancel();
    }
}

/* ======================= notes (three pages) ======================= */
const NOTES = dataFile('notes.json');

export class Notes extends Signals.EventEmitter {
    constructor() {
        super();
        const d = readJSON(NOTES, null);
        this.pages = d?.pages ?? [{text: 'Welcome\nYour notes live here. Select words and press B, I or U.'}, {text: ''}, {text: ''}];
        while (this.pages.length < 3)
            this.pages.push({text: ''});
        this.active = Math.min(2, d?.active ?? 0);
    }

    get text() {
        return this.pages[this.active].text;
    }

    set(text) {
        this.pages[this.active].text = text;
        this._saveSoon();
    }

    select(i) {
        this.active = i;
        this._saveSoon();
        this.emit('changed');
    }

    _saveSoon() {
        clearSource(this._t);
        this._t = GLib.timeout_add(GLib.PRIORITY_LOW, 600, () => {
            this._t = 0;
            writeJSON(NOTES, {pages: this.pages, active: this.active});
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._t) {
            this._t = clearSource(this._t);
            writeJSON(NOTES, {pages: this.pages, active: this.active});
        }
    }
}

/* ======================= file tray (references to files, never copies) ======================= */
const TRAY = dataFile('tray.json');

export class Tray extends Signals.EventEmitter {
    constructor() {
        super();
        this.files = (readJSON(TRAY, {files: []}).files ?? []).filter(f => GLib.file_test(f.path, GLib.FileTest.EXISTS));
    }

    add(paths) {
        let n = 0;
        for (const p of paths) {
            if (!p || this.files.some(f => f.path === p) || !GLib.file_test(p, GLib.FileTest.EXISTS))
                continue;
            this.files.unshift({path: p, added: nowS()});
            n++;
        }
        this.files.length = Math.min(this.files.length, 60);
        this._save();
        return n;
    }

    remove(path) {
        this.files = this.files.filter(f => f.path !== path);
        this._save();
    }

    clear() {
        this.files = [];
        this._save();
    }

    prune() {
        const before = this.files.length;
        this.files = this.files.filter(f => GLib.file_test(f.path, GLib.FileTest.EXISTS));
        if (before !== this.files.length)
            this._save();
    }

    _save() {
        writeJSON(TRAY, {files: this.files});
        this.emit('changed');
    }
}

/* ======================= clipboard history (memory only) + pocket (pinned, kept) ======================= */
const POCKET = dataFile('pocket.json');

export class Clip extends Signals.EventEmitter {
    constructor(conf) {
        super();
        this._conf = conf;
        this.history = [];          // [{text, t}] newest first; never written to disk
        this.pocket = readJSON(POCKET, {items: []}).items ?? [];
        this._sel = global.display.get_selection();
        this._id = this._sel.connect('owner-changed', (_s, type) => {
            if (type === Meta.SelectionType.SELECTION_CLIPBOARD && this._conf.c.clipboard)
                this._read();
        });
    }

    _read() {
        St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, text) => {
            if (!text || !text.trim() || text.length > 20000)
                return;
            this.history = [{text, t: nowS()}, ...this.history.filter(h => h.text !== text)].slice(0, this._conf.c.clipboardSize);
            this.emit('changed');
        });
    }

    copy(text) {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
    }

    pin(text) {
        if (!this.pocket.some(p => p.text === text)) {
            this.pocket.unshift({text, t: nowS()});
            writeJSON(POCKET, {items: this.pocket});
            this.emit('changed');
        }
    }

    unpin(text) {
        this.pocket = this.pocket.filter(p => p.text !== text);
        writeJSON(POCKET, {items: this.pocket});
        this.emit('changed');
    }

    clear() {
        this.history = [];
        this.emit('changed');
    }

    destroy() {
        this._sel.disconnect(this._id);
    }
}

/* ======================= battery (UPower) ======================= */
export class Battery extends Signals.EventEmitter {
    constructor() {
        super();
        this.pct = null;
        this.state = 0;
        Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE, null, 'org.freedesktop.UPower',
            '/org/freedesktop/UPower/devices/DisplayDevice', 'org.freedesktop.UPower.Device', null, (_o, res) => {
                try {
                    this._p = Gio.DBusProxy.new_for_bus_finish(res);
                } catch {
                    return;
                }
                this._sync(true);
                this._sig = this._p.connect('g-properties-changed', () => this._sync(false));
            });
    }

    _sync(first) {
        if (!this._p)
            return;
        const present = unpack(this._p.get_cached_property('IsPresent'));
        if (!present)
            return;
        const pct = Math.round(unpack(this._p.get_cached_property('Percentage')) ?? 0);
        const st = unpack(this._p.get_cached_property('State')) ?? 0;
        const was = this.state, wasPct = this.pct;
        this.pct = pct;
        this.state = st;
        this.emit('changed');
        if (first)
            return;
        const charging = s => s === 1 || s === 4 || s === 6;
        if (charging(st) !== charging(was))
            this.emit('plug', charging(st));
        if (st === 4 && was !== 4)
            this.emit('full');
        if (wasPct !== null && pct < wasPct)
            this.emit('drop', pct);
    }

    get charging() {
        return this.state === 1 || this.state === 4 || this.state === 6;
    }

    destroy() {
        if (this._p && this._sig)
            this._p.disconnect(this._sig);
    }
}

/* ======================= Camera (comes and goes with the laptop's camera key) ======================= */
// The camera key cuts the webcam off the USB bus, so /dev/video* only exists while it is on.
export class Camera extends Signals.EventEmitter {
    constructor() {
        super();
        this.dir = GLib.getenv('DOTUI_CAM_DIR') || '/dev';
        this.on = this._scan();
        try {
            this._mon = Gio.File.new_for_path(this.dir).monitor_directory(Gio.FileMonitorFlags.NONE, null);
            this._mid = this._mon.connect('changed', (_m, f) => {
                if (!f.get_basename().startsWith('video'))
                    return;
                // udev creates several nodes per camera; settle before deciding
                clearSource(this._t);
                this._t = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 700, () => {
                    this._t = 0;
                    this.recheck();
                    return GLib.SOURCE_REMOVE;
                });
            });
        } catch (e) {
            logError(e);
        }
    }

    /** look again now (a tap on the mirror card), in case a change was missed */
    recheck() {
        const on = this._scan();
        if (on !== this.on) {
            this.on = on;
            this.emit('changed', on);
        }
        return on;
    }

    _scan() {
        if (GLib.getenv('MIRROR_SRC'))
            return true;
        try {
            const en = Gio.File.new_for_path(this.dir).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            let i, on = false;
            while ((i = en.next_file(null)))
                if (/^video\d+$/.test(i.get_name()))
                    on = true;
            en.close(null);
            return on;
        } catch {
            return false;
        }
    }

    destroy() {
        clearSource(this._t);
        if (this._mid)
            this._mon.disconnect(this._mid);
        this._mon?.cancel();
    }
}

/* ======================= Bluetooth (BlueZ) ======================= */
export class Bluetooth extends Signals.EventEmitter {
    constructor() {
        super();
        Gio.DBusObjectManagerClient.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusObjectManagerClientFlags.NONE, 'org.bluez', '/',
            null, null, (_o, res) => {
                try {
                    this._om = Gio.DBusObjectManagerClient.new_for_bus_finish(res);
                } catch {
                    return;
                }
                this._sig = this._om.connect('interface-proxy-properties-changed', (_m, obj, iface, changed) => {
                    if (iface.get_interface_name() !== 'org.bluez.Device1')
                        return;
                    const c = changed.recursiveUnpack();
                    if (!('Connected' in c))
                        return;
                    const get = k => unpack(iface.get_cached_property(k));
                    // the battery level shows up a moment after connecting
                    later(c.Connected ? 1500 : 0, () => {
                        const bat = obj.get_interface('org.bluez.Battery1');
                        this.emit('device', {
                            connected: c.Connected,
                            name: get('Alias') ?? get('Name') ?? 'Bluetooth device',
                            icon: get('Icon') ?? 'bluetooth',
                            battery: bat ? unpack(bat.get_cached_property('Percentage')) : null,
                        });
                    });
                });
            });
    }

    destroy() {
        if (this._om && this._sig)
            this._om.disconnect(this._sig);
    }
}

function later(ms, fn) {
    if (!ms) {
        fn();
        return;
    }
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        fn();
        return GLib.SOURCE_REMOVE;
    });
}

/* ======================= downloads (browser partial files in Downloads) ======================= */
const PARTIAL = /\.(crdownload|part|download|partial)$/i;

export class Downloads extends Signals.EventEmitter {
    constructor() {
        super();
        this.active = new Map();    // partial path -> {name, size, t}
        const dir = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) ?? GLib.build_filenamev([GLib.get_home_dir(), 'Downloads']);
        this.dir = dir;
        try {
            this._mon = Gio.File.new_for_path(dir).monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this._mon.set_rate_limit(500);
            this._mon.connect('changed', (_m, file, other, ev) => this._ev(file, other, ev));
        } catch {}
        this._poll = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 2, () => {
            if (this.active.size)
                this._sizes();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _clean(name) {
        return name.replace(PARTIAL, '').replace(/^Unconfirmed \d+$/, 'Download');
    }

    _ev(file, other, ev) {
        const p = file.get_path();
        const name = file.get_basename();
        const E = Gio.FileMonitorEvent;
        if ((ev === E.CREATED || ev === E.MOVED_IN) && PARTIAL.test(name)) {
            this.active.set(p, {name: this._clean(name), size: 0, t: nowS()});
            this.emit('changed');
        } else if (ev === E.RENAMED && this.active.has(p)) {
            const np = other.get_path();
            const nn = other.get_basename();
            this.active.delete(p);
            if (PARTIAL.test(nn)) {         // Unconfirmed 123.crdownload -> name.crdownload
                this.active.set(np, {name: this._clean(nn), size: 0, t: nowS()});
            } else {
                this.emit('done', {path: np, name: nn});
            }
            this.emit('changed');
        } else if ((ev === E.DELETED || ev === E.MOVED_OUT) && this.active.has(p)) {
            const it = this.active.get(p);
            this.active.delete(p);
            // Firefox removes the .part after writing the real file next to it
            const real = p.replace(PARTIAL, '');
            if (GLib.file_test(real, GLib.FileTest.EXISTS))
                this.emit('done', {path: real, name: GLib.path_get_basename(real)});
            else
                this.emit('cancelled', it);
            this.emit('changed');
        }
    }

    _sizes() {
        for (const [p, it] of this.active) {
            try {
                it.size = Gio.File.new_for_path(p).query_info('standard::size', 0, null).get_size();
            } catch {}
        }
        this.emit('changed');
    }

    destroy() {
        this._mon?.cancel();
        clearSource(this._poll);
    }
}

/* ======================= calendar (Evolution Data Server, through the helper) ======================= */
export class Calendar extends Signals.EventEmitter {
    constructor() {
        super();
        this.events = [];
        this.ok = false;
        this._reminded = new Set();
        this.refresh();
        this._t = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 600, () => {
            this.refresh();
            return GLib.SOURCE_CONTINUE;
        });
        this._remind = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 30, () => {
            this._checkSoon();
            return GLib.SOURCE_CONTINUE;
        });
        // GNOME's own calendar list says when something changed
        const src = Main.panel.statusArea.dateMenu?._eventSource;
        if (src) {
            this._src = src;
            this._srcId = src.connect('changed', () => {
                clearSource(this._soon);
                this._soon = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 3, () => {
                    this._soon = 0;
                    this.refresh();
                    return GLib.SOURCE_REMOVE;
                });
            });
        }
    }

    async refresh() {
        if (this._busy)
            return;
        this._busy = true;
        try {
            const d = GLib.DateTime.new_now_local();
            // from the start of last month's last week to about four months ahead (the date wheel goes 90 days out)
            const start = GLib.DateTime.new_local(d.get_year(), d.get_month(), 1, 0, 0, 0).add_days(-7);
            const r = await helper('events', String(start.to_unix()), '135');
            this.events = r.events ?? [];
            this.ok = true;
        } catch (e) {
            this.ok = false;
            this.error = e.message;
        }
        this._busy = false;
        this.emit('changed');
    }

    /** events touching the local day of `dt` (GLib.DateTime) */
    on(dt) {
        const a = GLib.DateTime.new_local(dt.get_year(), dt.get_month(), dt.get_day_of_month(), 0, 0, 0).to_unix();
        const b = a + 86400;
        return this.events.filter(e => e.start < b && (e.end > a || (e.end === e.start && e.start >= a)));
    }

    upcoming(n = 3) {
        const now = nowS();
        return this.events.filter(e => e.end > now).slice(0, n);
    }

    _checkSoon() {
        const now = nowS();
        for (const e of this.events) {
            if (e.allday || this._reminded.has(e.uid + e.start))
                continue;
            if (e.start - now <= 300 && e.start - now > -60) {
                this._reminded.add(e.uid + e.start);
                this.emit('soon', e);
            }
        }
    }

    destroy() {
        clearSource(this._t);
        clearSource(this._remind);
        clearSource(this._soon);
        if (this._src)
            this._src.disconnect(this._srcId);
    }
}

/* ======================= CPU load ======================= */
export class Cpu extends Signals.EventEmitter {
    constructor() {
        super();
        this.hist = [];
        this._prev = null;
        this._t = 0;
    }

    start() {
        if (this._t)
            return;
        this._sample();
        this._t = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 2, () => {
            this._sample();
            return GLib.SOURCE_CONTINUE;
        });
    }

    stop() {
        this._t = clearSource(this._t);
    }

    _sample() {
        try {
            const line = new TextDecoder().decode(GLib.file_get_contents('/proc/stat')[1]).split('\n')[0];
            const n = line.trim().split(/\s+/).slice(1).map(Number);
            const idle = n[3] + n[4], total = n.reduce((a, b) => a + b, 0);
            if (this._prev) {
                const dt = total - this._prev[1], di = idle - this._prev[0];
                this.hist.push(dt > 0 ? Math.round(100 * (1 - di / dt)) : 0);
                this.hist = this.hist.slice(-30);
                this.emit('changed');
            }
            this._prev = [idle, total];
        } catch {}
    }

    destroy() {
        this.stop();
    }
}

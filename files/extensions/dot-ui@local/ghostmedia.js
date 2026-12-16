// Ghost's media: deterministic, like a remote control. No model, no clicking.
//  "play X" (any phrasing: "play music using youtube on brave", "put on some lofi") -> finds the first
//  real YouTube video for X, opens it in the default browser, then checks over MPRIS that it is playing
//  (and presses play itself if the browser held autoplay back).
//  "pause", "resume", "next", "previous" -> MPRIS, for whatever is playing (Brave, Rhythmbox, VLC...).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const WHERE = /\b(?:on|using|in|via|from|with|through|at)\s+(?:the\s+|my\s+)?(?:youtube|you tube|yt|brave(?:\s+browser)?|browser|web)\b/g;
const GENERIC = new Set(['', 'music', 'song', 'songs', 'a song', 'some songs', 'something', 'anything', 'some music',
    'a video', 'video', 'videos', 'it']);

/** "play music using youtube on brave" -> "music"; null when it is not a play request. */
export function playQuery(text) {
    let t = text.toLowerCase().replace(/[.!?]+$/, '').trim()
        .replace(/^(?:(?:can|could|would) you\s+|please\s+|just\s+)+/, '');
    const m = t.match(/^(?:play|put on|start playing|listen to|i want to (?:listen to|hear|watch)|let'?s (?:listen to|watch)|watch)\s+(.*)$/);
    if (!m)
        return null;
    let q = m[1];
    for (let i = 0; i < 3; i++)
        q = q.replace(WHERE, ' ');
    q = q.replace(/\b(?:for me|please|now|right now)\b/g, ' ')
        .replace(/^(?:me\s+)?(?:some|a|an|the)\s+/, '')
        .replace(/\s+/g, ' ').trim();
    if (/^(?:music|song|songs)$/.test(q) || GENERIC.has(q))
        return {query: q === 'video' || q === 'a video' || q === 'videos' ? 'trending' : 'music', generic: true};
    return {query: q, generic: false};
}

/** Remote-control words: pause / resume / next / previous, or null. */
export function controlWord(text) {
    const t = text.toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:please\s+)/, '').trim();
    const tail = '(?:\\s+(?:the\\s+)?(?:music|song|track|video|it|playback|player))?(?:\\s+please)?$';
    if (new RegExp(`^(?:pause|stop|hold)${tail}`).test(t))
        return 'Pause';
    if (new RegExp(`^(?:resume|continue|unpause|play)${tail}`).test(t))
        return 'Play';
    if (new RegExp(`^(?:next|skip)(?:\\s+(?:song|track|video|one|this))?(?:\\s+please)?$`).test(t))
        return 'Next';
    if (new RegExp(`^(?:previous|go back|last|back)(?:\\s+(?:song|track|video|one))?(?:\\s+please)?$`).test(t))
        return 'Previous';
    return null;
}

function bus() {
    return Gio.DBus.session;
}

function callP(name, path, iface, method, params = null, type = null) {
    return new Promise((res, rej) => bus().call(name, path, iface, method, params, type,
        Gio.DBusCallFlags.NONE, 2000, null, (c, r) => {
            try {
                res(c.call_finish(r));
            } catch (e) {
                rej(e);
            }
        }));
}

/** [{name, status, identity}] for every MPRIS player on the session bus */
export async function players() {
    const [names] = (await callP('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames',
        null, new GLib.VariantType('(as)'))).deepUnpack();
    const out = [];
    for (const name of names.filter(n => n.startsWith('org.mpris.MediaPlayer2.'))) {
        let status = 'Stopped';
        try {
            const [v] = (await callP(name, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Get',
                new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'PlaybackStatus']))).deepUnpack();
            status = v.deepUnpack();
        } catch {}
        out.push({name, status});
    }
    return out;
}

/** {title, artist, status} of the player that matters (playing, else paused), or null */
export async function nowPlaying() {
    const ps = await players();
    const p = ps.find(x => x.status === 'Playing') ?? ps.find(x => x.status === 'Paused');
    if (!p)
        return null;
    try {
        const [v] = (await callP(p.name, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', ['org.mpris.MediaPlayer2.Player', 'Metadata']))).deepUnpack();
        const md = v.deepUnpack();
        const s = k => md[k]?.deepUnpack?.() ?? md[k];
        const artist = s('xesam:artist');
        const title = s('xesam:title');
        if (!title)
            return null;
        return {title, artist: Array.isArray(artist) ? artist.join(', ') : artist ?? '', status: p.status};
    } catch (e) {
        return null;
    }
}

/** Pause / Play / Next / Previous on the player that matters: playing first, then paused, then any. */
export async function control(method) {
    const ps = await players();
    const rank = p => ({Playing: 0, Paused: 1}[p.status] ?? 2);
    ps.sort((a, b) => rank(a) - rank(b));
    const p = method === 'Play' ? ps.find(x => x.status === 'Paused') ?? ps[0] : ps[0];
    if (!p)
        return {ok: false, text: 'Nothing is playing'};
    await callP(p.name, '/org/mpris/MediaPlayer2', 'org.mpris.MediaPlayer2.Player', method);
    const label = {Pause: 'Paused', Play: 'Playing', Next: 'Next track', Previous: 'Previous track'}[method];
    return {ok: true, text: label};
}

function curl(url) {
    return new Promise((res, rej) => {
        try {
            const p = Gio.Subprocess.new(['curl', '-sL', '--max-time', '8', '--compressed', '-A', UA,
                '-H', 'Accept-Language: en-US,en;q=0.9', url], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            p.communicate_utf8_async(null, null, (pp, r) => {
                try {
                    const [, out] = pp.communicate_utf8_finish(r);
                    res(out ?? '');
                } catch (e) {
                    rej(e);
                }
            });
        } catch (e) {
            rej(e);
        }
    });
}

/** First real (non-ad) video for a search: {id, title} or null */
export async function firstVideo(query) {
    const html = await curl(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`);
    const m = html.match(/"videoRenderer":\{"videoId":"([\w-]{11})"[\s\S]{0,1500}?"title":\{"runs":\[\{"text":"((?:[^"\\]|\\.)*)"/);
    if (!m)
        return null;
    let title = m[2];
    try {
        title = JSON.parse(`"${title}"`);
    } catch {}
    return {id: m[1], title};
}

/** Is a browser player playing right now? */
async function browserPlaying() {
    const ps = await players();
    return ps.some(p => p.status === 'Playing' && /brave|chrom|firefox|vivaldi|opera|edge/i.test(p.name));
}

/**
 * Play a YouTube search's first video. `say(text)` reports progress, `pressPlay()` focuses the browser and
 * presses k (YouTube's play key) if autoplay was held back. Resolves {ok, text}.
 */
export async function playYouTube(query, say, pressPlay) {
    say(`Finding “${query}” on YouTube…`);
    let v = null;
    try {
        v = await firstVideo(query);
    } catch {}
    const url = v ? `https://www.youtube.com/watch?v=${v.id}` : `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    Gio.AppInfo.launch_default_for_uri(url, null);
    if (!v)
        return {ok: false, text: `Opened YouTube results for “${query}” (couldn't pick a video)`};
    say(`Opening “${v.title.slice(0, 60)}”`);
    for (let i = 0; i < 16; i++) {          // up to ~8 s for the page to start playing
        await new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => r() ?? GLib.SOURCE_REMOVE));
        if (await browserPlaying().catch(() => false))
            return {ok: true, text: `Playing “${v.title}”`, title: v.title};
    }
    await pressPlay();                       // autoplay held back: a real key press counts as the user's
    for (let i = 0; i < 6; i++) {
        await new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => r() ?? GLib.SOURCE_REMOVE));
        if (await browserPlaying().catch(() => false))
            return {ok: true, text: `Playing “${v.title}”`, title: v.title};
    }
    return {ok: false, text: `Opened “${v.title}” but it isn't playing yet: click play`, title: v.title};
}

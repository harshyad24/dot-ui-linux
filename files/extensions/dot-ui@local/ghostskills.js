// Ghost's skills: whole jobs done directly and checked, instead of clicking through them step by step.
//
//   language  fix grammar · rewrite in a tone · shorter · clearer · expand · summarise · explain
//             on the text selected in the app in front (or the whole document / page when asked)
//   writing   "write …" drafts straight into the app in front; "write … and save it as x.txt" makes the file
//             and opens it
//   info      battery · storage · screen time · temperatures · now playing · time and date
//
// Text jobs go to the model that is already loaded (the daemon's 'gen' command, no screenshots).
// parse(text) -> a job or null; run(job, ui) -> Promise<{ok, text, body?}>.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import * as Media from './ghostmedia.js';

const THIS = String.raw`(?:(?:this|that)\s+(?:page|document|doc|text|email|mail|article|file|paragraph|message|note|sentence)|this|it|that|these|the\s+(?:text|selection|selected\s+text|paragraph|sentence|email|mail|message|note|draft|reply|answer|whole\s+(?:document|page|thing|text|file)|document|page|file)|everything|all(?:\s+of\s+it)?|my\s+(?:text|writing|email|message|note|draft))`;
const TONES = 'formal|casual|friendly|professional|polite|confident|warm|simple|simpler|persuasive|neutral|funny|serious|enthusiastic|apologetic';
const EDITORS = /text-?editor|gedit|kate|mousepad|xed|pluma|libreoffice|soffice|code|obsidian|notes|writer|thunderbird|geary|evolution/i;
const BROWSERS = /brave|chrom|firefox|epiphany|vivaldi|opera|edge/i;

export class Skills {
    /** host: {send(obj), act(action) -> Promise, say(text)} */
    constructor(host) {
        this._host = host;
        this._wait = new Map();
        this._parts = new Map();     // id -> callback for streamed text (Writing Tools)
        this._n = 0;
    }

    /** Daemon events for us ('gen'). true = handled. */
    onEvent(ev) {
        if (ev.ev === 'gen_part') {
            try {
                this._parts.get(ev.id)?.(ev.text ?? '');
            } catch (e) {
                logError(e, 'ghost: gen part');
            }
            return true;
        }
        const w = this._wait.get(ev.id);
        if (!w || (ev.ev !== 'gen'))
            return false;
        this._wait.delete(ev.id);
        this._parts.delete(ev.id);
        w(ev);
        return true;
    }

    _ask(cmd, extra, timeoutS = 240, onPart = null) {
        const id = `sk${++this._n}`;
        if (onPart)
            this._parts.set(id, onPart);
        return new Promise(resolve => {
            const t = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutS, () => {
                this._parts.delete(id);
                if (this._wait.delete(id))
                    resolve({error: 'The model took too long.'});
                return GLib.SOURCE_REMOVE;
            });
            this._wait.set(id, ev => {
                GLib.source_remove(t);
                resolve(ev);
            });
            this._host.send({cmd, id, ...extra});
        });
    }

    cancelAll() {
        for (const w of this._wait.values())
            w({error: 'Stopped.'});
        this._wait.clear();
        this._parts.clear();
    }

    /* ------------------------------------------------------------ parse */

    parse(raw) {
        let t = raw.trim().replace(/[.!?]+$/, '');
        let m;
        // the document in front: "in the text editor, replace line 2 with …", "read it", "what's on line 3"
        const docPrefix = /^(?:in|on|inside)\s+(?:the\s+|this\s+|my\s+)?(?:text\s+editor|editor|document|doc|file|note|notes|text)\s*,?\s+/i;
        const explicit = docPrefix.test(t);
        if (explicit)
            t = t.replace(docPrefix, '');
        const doc = this._docJob(t, explicit);
        if (doc)
            return doc;
        // what the desktop widgets know: weather, music, system, screen time, to-do, calendar
        if (/^(?:what(?:'s| is) the |how(?:'s| is) the )?weather(?: (?:like|today|now|outside|tomorrow|this week|forecast))*$|^(?:weather )?forecast$/i.test(t))
            return {kind: 'widgets', ask: t, quick: /tomorrow|week|forecast/i.test(t) ? null : 'weather'};
        if (!/^(?:search|google|look\s+up|open|find|write|draft|compose|play|put\s+on|listen)\b/i.test(t) &&
            (/\b(?:weather|forecast|umbrella)\b/i.test(t) ||
             /\b(?:rain(?:ing|y)?|sunny|snow(?:ing)?|cold|hot outside|warm outside|jacket|temperature outside)\b/i.test(t) &&
             /^(?:will|is|does|do|should|what|how|when|can|am|are|tell|check|any)\b/i.test(t)))
            return {kind: 'widgets', ask: t};
        if (/^(?:what(?:'s| is) on my widgets|(?:give me |what(?:'s| is) )?(?:a |my )?(?:summary|overview|rundown|briefing) of (?:my )?(?:day|desktop|widgets|system)|brief me|how(?:'s| is) my (?:day|system|laptop|computer) (?:doing|looking)|how am i doing(?: today)?)$/i.test(t))
            return {kind: 'widgets', ask: t};
        if (/^(?:how much|what(?:'s| is)|is)\b.*\b(?:cpu|gpu|ram|memory) (?:usage|load|used|use|busy)\b|^how busy is (?:my |the )?(?:laptop|computer|cpu|gpu)$/i.test(t))
            return {kind: 'widgets', ask: t};
        // info
        if (/^(?:how much |what(?:'s| is) (?:my |the )?)?(?:battery|charge)(?: level| left| percentage)?$|^how(?:'s| is) (?:my |the )?battery$/i.test(t))
            return {kind: 'info', what: 'battery'};
        if (/^(?:how much )?(?:free |disk |storage )?(?:space|storage)(?: (?:left|is left|do i have|free))?$|^(?:how much|what(?:'s| is)(?: my)?) (?:free )?(?:disk|storage|space)(?: (?:left|space|free|do i have))*$/i.test(t))
            return {kind: 'info', what: 'storage'};
        if (/^(?:what(?:'s| is) )?(?:my )?screen ?time(?: today)?$|^how long (?:have i|was i) (?:been )?(?:on|using) (?:the |my )?(?:computer|laptop|pc)(?: today)?$/i.test(t))
            return {kind: 'info', what: 'screentime'};
        if (/^(?:what(?:'s| is) (?:the |my )?)?(?:cpu |gpu |laptop |system )?temp(?:erature)?s?(?: of (?:the )?(?:cpu|gpu|laptop))?$|^how hot is (?:my |the )?(?:laptop|cpu|gpu|computer)$/i.test(t))
            return {kind: 'info', what: 'temps'};
        if (/^(?:what(?:'s| is) (?:playing|this song|the song|this track)|what song is (?:this|playing)|now playing|who(?:'s| is) (?:singing|this artist))$/i.test(t))
            return {kind: 'info', what: 'playing'};
        if (/^what(?:'s| is) the time$|^what time is it$/i.test(t))
            return {kind: 'info', what: 'time'};
        if (/^what(?:'s| is) (?:the )?(?:date|day)(?: today)?$|^what day is (?:it|today)$/i.test(t))
            return {kind: 'info', what: 'date'};
        // language, on the selection (or the whole thing when said)
        const whole = /\b(?:whole|entire|everything|all|document|page|file)\b/i.test(t);
        if ((m = t.match(new RegExp(String.raw`^(?:fix|correct|check|clean up)\s+(?:the\s+)?(?:grammar|spelling|typos?|mistakes|punctuation)(?:\s+(?:and\s+)?(?:spelling|grammar|punctuation))?(?:\s+(?:in|of|on)\s+${THIS})?$|^(?:proofread|fix|correct|check)\s+${THIS}$`, 'i'))))
            return {kind: 'edit', job: 'grammar', whole};
        if ((m = t.match(new RegExp(String.raw`^(?:rewrite|rephrase|make|turn)\s+(?:${THIS}\s+)?(?:sound\s+|to\s+be\s+|in(?:to)?\s+an?\s+|a\s+bit\s+|much\s+)?(?:more\s+|less\s+)?(${TONES})(?:\s+tone|\s+version)?$|^(?:rewrite|rephrase)\s+${THIS}\s+(?:in|with)\s+an?\s+(${TONES})\s+tone$`, 'i')))) {
            const style = (m[1] || m[2]).toLowerCase();
            return {kind: 'edit', job: style === 'simple' || style === 'simpler' ? 'clearer' : 'tone', style, whole};
        }
        if (new RegExp(String.raw`^(?:make|keep)\s+${THIS}\s+(?:shorter|concise|more\s+concise|brief|briefer|tighter)$|^(?:shorten|trim|tighten)\s+${THIS}$`, 'i').test(t))
            return {kind: 'edit', job: 'shorter', whole};
        if (new RegExp(String.raw`^(?:make|keep)\s+${THIS}\s+(?:clearer|more\s+clear|easier\s+to\s+read|better)$|^(?:improve|polish|clarify|rewrite|rephrase|restructure)\s+${THIS}$`, 'i').test(t))
            return {kind: 'edit', job: 'clearer', whole};
        if (new RegExp(String.raw`^(?:expand|elaborate|develop|flesh\s+out|make\s+${THIS}\s+longer|lengthen)(?:\s+(?:on\s+)?${THIS})?$`, 'i').test(t))
            return {kind: 'edit', job: 'expand', whole};
        if (new RegExp(String.raw`^(?:summari[sz]e|sum\s+up|tl;?dr|give\s+me\s+(?:a\s+)?summary\s+of|what(?:'s| is)\s+the\s+gist\s+of)(?:\s+${THIS})?$|^(?:summary|tldr)$`, 'i').test(t))
            return {kind: 'read', job: 'summary'};
        if (new RegExp(String.raw`^(?:explain|what\s+does\s+${THIS}\s+mean|what\s+is\s+${THIS}\s+(?:about|saying))(?:\s+${THIS})?(?:\s+(?:to\s+me|simply))?$`, 'i').test(t))
            return {kind: 'read', job: 'explain'};
        // writing: "write …" drafts; "write … and save it as notes.txt [in documents]"
        if ((m = t.match(/^(?:please\s+)?(?:write|draft|compose)\s+(?:me\s+)?(.+?)(?:\s*,?\s+(?:and\s+)?save\s+(?:it|this)?\s*(?:as\s+|to\s+|in(?:to)?\s+(?:a\s+file\s+(?:called|named)\s+)?)?(?:(?:a\s+)?file\s+(?:called|named)\s+)?["“]?([\w][\w .-]{0,60}?)["”]?(?:\s+(?:in|on|to)\s+(?:my\s+|the\s+)?(documents|desktop|downloads|home))?)?$/i))) {
            const what = m[1];
            if (/\s(?:in|using|with|on)\s+(?:the\s+|my\s+)?[\w .-]{2,30}?(?:\s+app)?$/i.test(what) && !m[2])
                return null;    // "write a poem in text editor": the app shortcut opens that app first
            if (m[2]) {
                let name = m[2].trim().replace(/\s+/g, '-');
                if (!/\.[a-z0-9]{1,5}$/i.test(name))
                    name += '.txt';
                return {kind: 'file', ask: what, name, dir: (m[3] || 'documents').toLowerCase()};
            }
            return {kind: 'write', ask: what};
        }
        return null;
    }

    /** Document reading / editing phrases (only for the editor in front, or when the document is named). */
    _docJob(t, explicit) {
        const f = this._front();
        const inEditor = f && EDITORS.test(f.wm) && !BROWSERS.test(f.wm);
        if (!explicit && !inEditor)
            return null;
        if (/\b(?:to-?do|todo|to do)\b|\bmy\s+list\b/i.test(t))
            return null;                          // the to-do list, not the document
        if (/^(?:read|show)\s+(?:me\s+)?(?:it|this|everything|all of it|the\s+(?:whole\s+)?(?:document|doc|text|file|note|page))(?:\s+(?:to\s+me|out|aloud))?$|^what\s+does\s+(?:it|this|the\s+(?:document|doc|file|note|text))\s+say$|^what(?:'s| is)\s+(?:written\s+)?(?:in|on)\s+(?:it|this|the\s+(?:document|doc|file|note|page))$/i.test(t))
            return {kind: 'doc', op: 'read'};
        if (/^(?:what|how many|how much|does|do|is|are|which|who|when|where|why|count)\b/i.test(t) &&
            (explicit || /\b(?:line|lines|document|doc|file|note|text|paragraph|list|items?|words?|written|says?|mentions?)\b/i.test(t)))
            return {kind: 'doc', op: 'ask', ask: t};
        const verbs = /^(?:replace|change|swap|rename|add|append|insert|put|write|type|delete|remove|erase|clear|sort|order|alphabeti[sz]e|number|capitali[sz]e|uppercase|lowercase|move|indent|turn|make|convert|bullet|join|merge|split|reverse|duplicate|copy|fix)\b/i;
        if (!verbs.test(t))
            return null;
        // "write a two line poem" is a new draft, not an edit: only with a place in the document
        if (/^(?:write|type|draft|compose)\b/i.test(t) && !/\b(?:at the (?:end|top|start|beginning|bottom)|after|before|below|above|on line|line \d+)\b/i.test(t))
            return null;
        // in the editor without naming it, only clearly-about-the-text edits (the rest stays with skills / the agent)
        if (!explicit && !/\b(?:line|lines|paragraph|word|words|title|heading|list|items?|at the (?:end|top|start|beginning|bottom)|after|before|below|above|into|in(?:to)? (?:a|an) (?:list|table|bullets?)|alphabetical|numbered|bullets?|everything|all)\b|^(?:replace|change|swap)\s.+\s(?:with|to)\s/i.test(t))
            return null;
        return {kind: 'doc', op: 'edit', ask: t};
    }

    /* -------------------------------------------------------------- run */

    async run(job, ui) {
        switch (job.kind) {
        case 'info':
            return this._info(job.what);
        case 'widgets':
            return this._widgets(job, ui);
        case 'doc':
            return this._doc(job, ui);
        case 'edit':
        case 'read':
            return this._onText(job, ui);
        case 'write':
            return this._write(job, ui);
        case 'file':
            return this._file(job, ui);
        }
        return {ok: false, text: 'I don’t know that skill.'};
    }

    _front() {
        const w = global.display.focus_window;
        return w ? {w, pid: w.get_pid(), title: w.get_title() ?? '', wm: `${w.get_wm_class() ?? ''} ${w.get_gtk_application_id?.() ?? ''}`} : null;
    }

    _clip() {
        return new Promise(r => St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD, (_c, t) => r(t ?? '')));
    }

    _setClip(t) {
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, t);
    }

    _keys(...keys) {
        return this._host.act({name: 'Hotkey', args: {keys}});
    }

    async _sleep(ms) {
        await new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return GLib.SOURCE_REMOVE; }));
    }

    /** The selected text of the app in front ('' if nothing is selected). selectAll first when asked. */
    async _selection(selectAll) {
        const before = await this._clip();
        const mark = `⁣ghost-${GLib.get_monotonic_time()}`;
        this._setClip(mark);
        await this._sleep(60);
        if (selectAll)
            await this._keys('ctrl', 'a');
        await this._keys('ctrl', 'c');
        let got = mark;
        for (let i = 0; i < 8 && got === mark; i++) {
            await this._sleep(80);
            got = await this._clip();
        }
        return {text: got === mark ? '' : got, before};
    }

    async _onText(job, ui) {
        const f = this._front();
        if (!f)
            return {ok: false, text: 'Open the text first, then ask me.'};
        const isEditor = EDITORS.test(f.wm), isBrowser = BROWSERS.test(f.wm);
        ui.say(job.kind === 'read' ? 'Reading…' : 'Copying the text…');
        // what to work on: the selection; else the whole document (editors, or when said). Ghost never reads the screen.
        let {text, before} = await this._selection(false);
        let selectedAll = false;
        if (!text.trim() && (job.whole || isEditor) && !isBrowser) {     // a document: all of it
            ({text} = await this._selection(true));
            selectedAll = true;
        }
        if (!text.trim()) {
            this._setClip(before);
            return {ok: false, text: job.kind === 'edit' ? 'Select the text first, then ask again.' : 'Select the text first (or ask in a text editor), then ask again.'};
        }
        ui.say({grammar: 'Fixing the grammar…', tone: `Making it ${job.style}…`, shorter: 'Shortening…', clearer: 'Rewriting…',
            expand: 'Expanding…', summary: 'Summarising…', explain: 'Reading…'}[job.job] ?? 'Working…');
        const ev = await this._ask('gen', {job: job.job, style: job.style ?? '', text});
        if (ev.error) {
            this._setClip(before);
            return {ok: false, text: ev.error};
        }
        if (job.kind === 'read') {
            this._setClip(before);
            return {ok: true, text: job.job === 'summary' ? 'Summary' : 'In short', body: ev.text};
        }
        if (ev.text.trim() === text.trim()) {
            this._setClip(before);
            return {ok: true, text: job.job === 'grammar' ? 'No mistakes found.' : 'It already reads well.'};
        }
        // put it back where it was: the selection is still there, so paste replaces it
        const now = this._front();
        if (!now || now.w !== f.w)
            f.w.activate(global.get_current_time());
        this._setClip(ev.text);
        await this._sleep(80);
        await this._keys('ctrl', 'v');
        await this._sleep(400);
        this._setClip(before);
        const what = {grammar: 'Fixed the grammar', tone: `Rewrote it ${job.style}`, shorter: 'Shortened it', clearer: 'Rewrote it',
            expand: 'Expanded it'}[job.job] ?? 'Done';
        return {ok: true, text: `${what}${selectedAll ? ' (whole document)' : ''} · Ctrl+Z undoes it`};
    }

    async _write(job, ui) {
        const f = this._front();
        ui.say('Writing…');
        const ev = await this._ask('gen', {job: 'write', ask: `Write ${job.ask}.`, text: ''});
        if (ev.error)
            return {ok: false, text: ev.error};
        if (!f) {
            this._setClip(ev.text);
            return {ok: true, text: 'Copied · paste it anywhere', body: ev.text};
        }
        const before = await this._clip();
        this._setClip(ev.text);
        await this._sleep(80);
        await this._keys('ctrl', 'v');
        await this._sleep(400);
        this._setClip(before);
        return {ok: true, text: `Wrote it into ${f.w.get_title()?.split(' - ').pop() || 'the app'} · nothing was sent`};
    }

    async _file(job, ui) {
        const dirs = {documents: GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOCUMENTS),
            desktop: GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP),
            downloads: GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD), home: GLib.get_home_dir()};
        const dir = dirs[job.dir] ?? GLib.build_filenamev([GLib.get_home_dir(), job.dir === 'home' ? '' :
            job.dir[0].toUpperCase() + job.dir.slice(1)]);
        const name = job.name.replace(/[/\\]/g, '-');
        const path = GLib.build_filenamev([dir, name]);
        if (GLib.file_test(path, GLib.FileTest.EXISTS))
            return {ok: false, text: `${name} already exists there. I won’t overwrite it: give me another name.`};
        ui.say('Writing…');
        const ev = await this._ask('gen', {job: 'write', ask: `Write ${job.ask}.`, text: ''});
        if (ev.error)
            return {ok: false, text: ev.error};
        GLib.mkdir_with_parents(dir, 0o755);
        GLib.file_set_contents(path, ev.text.endsWith('\n') ? ev.text : ev.text + '\n');
        // check it really landed, then show it
        const [ok, bytes] = GLib.file_get_contents(path);
        if (!ok || new TextDecoder().decode(bytes).trim() !== ev.text.trim())
            return {ok: false, text: `Saving ${name} failed.`};
        try {
            Gio.AppInfo.launch_default_for_uri(Gio.File.new_for_path(path).get_uri(), null);
        } catch (e) {}
        return {ok: true, text: `Saved ${name} in ${GLib.path_get_basename(dir)} and opened it`};
    }

    /* ---------------------------------------------------------- widgets */

    /** What every desktop widget shows right now (nothing-widgets@local), plus what Ghost knows itself. */
    async widgetFacts() {
        const lines = [];
        try {
            const mgr = Main.extensionManager.lookup('nothing-widgets@local')?.stateObj;
            for (const w of mgr?.describe?.() ?? [])
                lines.push(`${w.name}: ${w.text}`);
        } catch (e) {}
        const have = lines.join('\n').toLowerCase();
        // the basics even when that widget is off
        if (!/^battery:/m.test(have))
            lines.push(`Battery: ${(await this._info('battery')).text}`);
        if (!/^media player:/m.test(have))
            lines.push(`Media: ${(await this._info('playing')).text}`);
        if (!/^to-do:/m.test(have))
            lines.push(`To-do: ${this._todoLine()}`);
        lines.push(`Storage: ${(await this._info('storage')).text}`);
        lines.push(`Now: ${GLib.DateTime.new_now_local().format('%A %-d %B %Y, %H:%M')}`);
        return lines.join('\n');
    }

    _todoLine() {
        try {
            const items = JSON.parse(this._read(GLib.build_filenamev([GLib.get_user_data_dir(), 'dot-ui', 'todo.json']))).items ?? [];
            const open = items.filter(i => !i.done);
            return `${open.length} left${open.length ? ': ' + open.map(i => i.text).join('; ') : ''}`;
        } catch (e) {
            return 'empty';
        }
    }

    async _widgets(job, ui) {
        const facts = await this.widgetFacts();
        if (job.quick === 'weather') {
            const w = facts.split('\n').find(l => l.startsWith('Weather:'));
            if (w) {
                const m = w.match(/^Weather: ([^:]+): now ([^;]+);/);
                return {ok: true, text: m ? `${m[1]}: ${m[2]}` : w.slice(9, 120)};
            }
            return {ok: false, text: 'Turn on the Weather widget (dot-ui → Widgets) and I can tell you.'};
        }
        ui.say('Checking…');
        const ev = await this._ask('gen', {job: 'answer', text: facts, ask: job.ask}, 60);
        if (ev.error)
            return {ok: false, text: ev.error};
        const short = ev.text.length <= 90 && !ev.text.includes('\n');
        return {ok: true, text: short ? ev.text : 'Here’s what I see', body: short ? undefined : ev.text};
    }

    /* --------------------------------------------------------- document */

    /** Edits that need no model: replace words, a numbered line, add at the end / top, delete a line. -> new text or null */
    _plainEdit(doc, t) {
        const ORD = {first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10};
        const lines = doc.split('\n');
        const nth = w => {
            w = w.toLowerCase().trim();
            if (/^last$/.test(w))
                return lines.length - (lines[lines.length - 1].trim() === '' && lines.length > 1 ? 1 : 0);
            if (/^(?:second|2nd) last$/.test(w))
                return nth('last') - 1;
            return ORD[w] ?? (parseInt(w.replace(/\D/g, '')) || null);
        };
        const q = x => x.trim().replace(/^["“'‘]|["”'’]$/g, '');
        let m;
        const lineRef = String.raw`(?:the\s+)?(?:(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|second last|\d+(?:st|nd|rd|th))\s+line|line\s+(?:number\s+)?(\d+))`;
        if ((m = t.match(new RegExp(String.raw`^(?:replace|change)\s+${lineRef}\s+(?:with|to|into)\s+(.+)$`, 'i')))) {
            const n = nth(m[1] ?? m[2]);
            if (!n || n > lines.length)
                return {error: `There is no line ${m[1] ?? m[2]}.`};
            lines[n - 1] = q(m[3]);
            return lines.join('\n');
        }
        if ((m = t.match(new RegExp(String.raw`^(?:delete|remove|erase)\s+${lineRef}$`, 'i')))) {
            const n = nth(m[1] ?? m[2]);
            if (!n || n > lines.length)
                return {error: `There is no line ${m[1] ?? m[2]}.`};
            lines.splice(n - 1, 1);
            return lines.join('\n');
        }
        if ((m = t.match(/^(?:add|append|write|put|type)\s+(.+?)\s+(?:at|to)\s+the\s+(end|bottom)(?:\s+of\s+(?:it|the\s+\w+))?$/i))) {
            const body = doc.replace(/\n+$/, '');
            return `${body}${body ? '\n' : ''}${q(m[1])}\n`;
        }
        if ((m = t.match(/^(?:add|insert|write|put|type)\s+(.+?)\s+(?:at|to)\s+the\s+(top|start|beginning)(?:\s+of\s+(?:it|the\s+\w+))?$/i)))
            return `${q(m[1]).replace(/^(?:a\s+|the\s+)?(?:title|heading|header|line)\s*(?:called|saying|:)?\s*/i, '')}\n${doc}`;
        if ((m = t.match(/^(?:replace|change|swap)\s+(?:the\s+word\s+|every\s+|all\s+)?(["“'‘].+?["”'’]|\S+(?:\s+\S+){0,5}?)\s+(?:with|to|into|for)\s+(.+)$/i)) &&
            !/\bline\b/i.test(m[1])) {
            const from = q(m[1]), to = q(m[2]);
            if (doc.includes(from))
                return doc.split(from).join(to);
            const re = new RegExp(from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
            if (re.test(doc))
                return doc.replace(re, to);
            return {error: `I can’t find “${from}” in the document.`};
        }
        return null;
    }

    async _doc(job, ui) {
        const f = this._front();
        if (!f || BROWSERS.test(f.wm))
            return {ok: false, text: 'Open the document in Text Editor first.'};
        ui.say(job.op === 'edit' ? 'Reading the document…' : 'Reading…');
        const {text: doc, before} = await this._selection(true);
        await this._keys('ctrl', 'End');                 // drop the selection; the caret goes to the end
        const done = r => {
            this._setClip(before);
            return r;
        };
        if (job.op === 'read') {
            if (!doc.trim())
                return done({ok: true, text: 'The document is empty.'});
            const n = doc.replace(/\n+$/, '').split('\n').length;
            return done({ok: true, text: `${n} line${n > 1 ? 's' : ''}, ${doc.trim().split(/\s+/).length} words`, body: doc.slice(0, 4000)});
        }
        if (job.op === 'ask') {
            if (!doc.trim())
                return done({ok: true, text: 'The document is empty.'});
            ui.say('Reading…');
            const ev = await this._ask('gen', {job: 'docask', text: doc, ask: job.ask}, 90);
            if (ev.error)
                return done({ok: false, text: ev.error});
            const short = ev.text.length <= 90 && !ev.text.includes('\n');
            return done({ok: true, text: short ? ev.text : 'About the document', body: short ? undefined : ev.text});
        }
        // edit: plain edits in code; the rest by the model; then check the document really changed that way
        let want = this._plainEdit(doc, job.ask);
        if (want?.error)
            return done({ok: false, text: want.error});
        let how = 'direct';
        if (want === null) {
            if (doc.length > 12000)
                return done({ok: false, text: 'This document is too long to rewrite safely. Select the part to change and ask again.'});
            ui.say('Editing…');
            const ev = await this._ask('gen', {job: 'docedit', text: doc, ask: job.ask});
            if (ev.error)
                return done({ok: false, text: ev.error});
            want = ev.text.replace(/\s+$/, '') + (doc.endsWith('\n') ? '\n' : '');
            how = 'model';
            if (!want.trim() && doc.trim() && !/\b(?:clear|delete|remove|erase)\b.*\b(?:all|everything)\b/i.test(job.ask))
                return done({ok: false, text: 'The edit came back empty, so I left the document alone.'});
            // a model edit must keep most of the document unless removing or rewriting was asked for
            const words = x => new Set(x.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
            const wOld = words(doc), wNew = words(want);
            const kept = wOld.size ? [...wOld].filter(w => wNew.has(w)).length / wOld.size : 1;
            if (kept < 0.5 && !/\b(?:delete|remove|erase|clear|replace|rewrite|rephrase|translate|shorten|summari[sz]e|condense|cut)\b/i.test(job.ask))
                return done({ok: false, text: 'That edit would have replaced most of the document, so I left it alone.'});
        }
        if (want === doc)
            return done({ok: true, text: 'Nothing needed changing.'});
        // replace the whole document with the edited one
        await this._keys('ctrl', 'a');
        this._setClip(want);
        await this._sleep(80);
        await this._keys('ctrl', 'v');
        await this._sleep(350);
        const {text: now} = await this._selection(true);
        await this._keys('ctrl', 'End');
        this._setClip(before);
        const norm = x => x.replace(/\s+$/, '');
        if (norm(now) !== norm(want))
            return {ok: false, text: 'The edit didn’t land as expected. Check the document (Ctrl+Z undoes it).'};
        const diff = this._diffLine(doc, want);
        return {ok: true, text: `Done · ${diff} · Ctrl+Z undoes it`, how};
    }

    /** "line 3 changed", "1 line added", … */
    _diffLine(a, b) {
        const A = a.replace(/\n+$/, '').split('\n'), B = b.replace(/\n+$/, '').split('\n');
        if (B.length > A.length)
            return `${B.length - A.length} line${B.length - A.length > 1 ? 's' : ''} added`;
        if (B.length < A.length)
            return `${A.length - B.length} line${A.length - B.length > 1 ? 's' : ''} removed`;
        const ch = A.map((l, i) => l !== B[i] ? i + 1 : 0).filter(Boolean);
        return ch.length === 1 ? `line ${ch[0]} changed` : `${ch.length} lines changed`;
    }

    /* ------------------------------------------------------------- info */

    async _run(argv) {
        return new Promise(res => {
            try {
                const p = Gio.Subprocess.new(argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
                p.communicate_utf8_async(null, null, (pp, r) => {
                    try {
                        res(pp.communicate_utf8_finish(r)[1] ?? '');
                    } catch (e) {
                        res('');
                    }
                });
            } catch (e) {
                res('');
            }
        });
    }

    _read(path) {
        try {
            return new TextDecoder().decode(GLib.file_get_contents(path)[1]).trim();
        } catch (e) {
            return '';
        }
    }

    async _info(what) {
        const hm = s => { s = Math.round(s / 60); return s >= 60 ? `${Math.floor(s / 60)} h ${s % 60} min` : `${s} min`; };
        switch (what) {
        case 'battery': {
            const bat = Gio.File.new_for_path('/sys/class/power_supply').enumerate_children('standard::name', 0, null);
            let info;
            while ((info = bat.next_file(null))) {
                const n = info.get_name();
                if (!n.startsWith('BAT'))
                    continue;
                const cap = this._read(`/sys/class/power_supply/${n}/capacity`), st = this._read(`/sys/class/power_supply/${n}/status`);
                return {ok: true, text: `Battery ${cap}% · ${st === 'Charging' ? 'charging' : st === 'Full' ? 'full' : st === 'Discharging' ? 'on battery' : 'plugged in'}`};
            }
            return {ok: true, text: 'No battery found.'};
        }
        case 'storage': {
            const fi = Gio.File.new_for_path(GLib.get_home_dir()).query_filesystem_info('filesystem::free,filesystem::size', null);
            const free = fi.get_attribute_uint64('filesystem::free'), size = fi.get_attribute_uint64('filesystem::size');
            return {ok: true, text: `${Math.round(free / 1e9)} GB free of ${Math.round(size / 1e9)} GB`};
        }
        case 'screentime': {
            const cli = GLib.build_filenamev([GLib.get_home_dir(), 'dot-ui', 'app', 'dot_ui_cli.py']);
            try {
                const d = JSON.parse(await this._run(['python3', cli, 'wellbeing-widget']));
                if (!d.total)
                    return {ok: true, text: 'No screen time recorded today yet.'};
                const top = (d.apps ?? [])[0];
                return {ok: true, text: `${hm(d.total)} today${top ? ` · most on ${(top.name ?? top.app_id).replace(/ Web Browser$/, '')} (${hm(top.seconds)})` : ''}`};
            } catch (e) {
                return {ok: false, text: 'Screen time isn’t available.'};
            }
        }
        case 'temps': {
            let cpu = '';
            try {
                const it = Gio.File.new_for_path('/sys/class/hwmon').enumerate_children('standard::name', 0, null);
                let info;
                while ((info = it.next_file(null))) {
                    const d = `/sys/class/hwmon/${info.get_name()}`;
                    if (['coretemp', 'k10temp', 'zenpower'].includes(this._read(`${d}/name`))) {
                        cpu = `${Math.round(parseInt(this._read(`${d}/temp1_input`)) / 1000)}°C`;
                        break;
                    }
                }
            } catch (e) {}
            // the RTX may be asleep (PRIME): only ask it when it is awake, never wake it for this
            let gpu = '';
            const pm = this._read('/sys/bus/pci/devices/0000:01:00.0/power/runtime_status');
            if (pm === 'active') {
                const g = (await this._run(['nvidia-smi', '--query-gpu=temperature.gpu', '--format=csv,noheader,nounits'])).trim();
                if (/^\d+$/.test(g))
                    gpu = `${g}°C`;
            } else if (pm) {
                gpu = 'asleep';
            }
            return {ok: true, text: [cpu && `CPU ${cpu}`, gpu && `GPU ${gpu}`].filter(Boolean).join(' · ') || 'No temperature sensors found.'};
        }
        case 'playing': {
            const np = await Media.nowPlaying();
            return np ? {ok: true, text: `${np.title}${np.artist ? ` · ${np.artist}` : ''}${np.status === 'Paused' ? ' (paused)' : ''}`}
                : {ok: true, text: 'Nothing is playing.'};
        }
        case 'time':
            return {ok: true, text: GLib.DateTime.new_now_local().format('It’s %H:%M')};
        case 'date':
            return {ok: true, text: GLib.DateTime.new_now_local().format('%A, %-d %B %Y')};
        }
        return {ok: false, text: 'I don’t know that.'};
    }
}

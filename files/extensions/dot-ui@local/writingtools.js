// Ghost Writing Tools: a small panel that works on the text you selected, in any app.
//
//   · select text in Text Editor (or an app listed in ghost.json "wtApps") and a small button appears next to it;
//     Ctrl+Alt+W ("wtShortcut") opens the same panel in any app
//   · "Describe your change…" (your own instruction), Proofread and Improve (shown as underlined changes you can
//     keep or undo one by one), Rewrite, Friendly, Professional, Concise, Expand, Summary, Key points, List, Table
//   · Replace pastes the result over the selection (Ctrl+Z undoes it); Copy; Insert after for summaries
//
// The text is taken only when you open the panel (a copy of your selection, or the whole document in an editor
// with nothing selected), and goes only to GPT-OSS on this laptop. Ghost loads quietly if it is asleep: no face
// in the notch, no microphone.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const HERE = GLib.path_get_dirname(GLib.filename_from_uri(import.meta.url)[0]);
const W = 340;      // panel width (narrowest; the proposed design: 340 × 485)
const W_MAX = 620;  // the panel widens to this while you type a long instruction, then the box grows in height
const JOBS = {
    instruct: {job: 'instruct', label: 'Your change', verb: 'Working on it', icon: 'wt-sparkle'},
    proofread: {job: 'grammar', label: 'Proofread', verb: 'Proofreading', review: true, icon: 'wt-check'},
    improve: {job: 'improve', label: 'Improve', verb: 'Improving', review: true, icon: 'wt-sparkle'},
    rewrite: {job: 'clearer', label: 'Rewrite', verb: 'Rewriting', icon: 'view-refresh'},
    friendly: {job: 'tone', style: 'friendly', label: 'Friendly', verb: 'Making it friendly', icon: 'face-smile'},
    professional: {job: 'tone', style: 'professional', label: 'Professional', verb: 'Making it professional', icon: 'wt-briefcase'},
    concise: {job: 'shorter', label: 'Concise', verb: 'Making it concise', icon: 'zoom-out'},
    expand: {job: 'expand', label: 'Expand', verb: 'Expanding', icon: 'zoom-in'},
    summary: {job: 'summary', label: 'Summary', verb: 'Summarising', read: true, icon: 'format-justify-left'},
    keypoints: {job: 'keypoints', label: 'Key points', verb: 'Finding the key points', read: true, icon: 'starred'},
    list: {job: 'bullets', label: 'List', verb: 'Making a list', icon: 'view-list-bullet'},
    table: {job: 'table', label: 'Table', verb: 'Making a table', icon: 'x-office-spreadsheet'},
};
const EDITORS = /text-?editor|gedit|kate|mousepad|xed|pluma|code|obsidian/i;

/* ------------------------------------------------------------ word diff (also used by the tests) */
export function tokens(s) {
    return s.match(/\s+|[\p{L}\p{N}_'’]+|[^\s]/gu) ?? [];
}

/** -> [{eq: true, a: 'text'} | {eq: false, a: 'old', b: 'new'}]; null when the texts are too long to compare word by word */
export function diff(oldText, newText) {
    const a = tokens(oldText), b = tokens(newText);
    const n = a.length, m = b.length;
    if ((n + 1) * (m + 1) > 4e6)
        return null;
    const W = m + 1;
    const L = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--)
            L[i * W + j] = a[i] === b[j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
    }
    const raw = [];
    let i = 0, j = 0;
    const push = (eq, x, y) => {
        const last = raw[raw.length - 1];
        if (last && last.eq === eq) {
            last.a += x;
            last.b += y;
        } else {
            raw.push({eq, a: x, b: y});
        }
    };
    while (i < n || j < m) {
        if (i < n && j < m && a[i] === b[j]) {
            push(true, a[i], b[j]);
            i++;
            j++;
        } else if (j >= m || (i < n && L[(i + 1) * W + j] >= L[i * W + j + 1])) {
            push(false, a[i], '');
            i++;
        } else {
            push(false, '', b[j]);
            j++;
        }
    }
    // one change per spot: "teh  quick" + "the quick" joined across a lone space
    const ops = [];
    for (const o of raw) {
        const p = ops[ops.length - 1], pp = ops[ops.length - 2];
        if (!o.eq && p?.eq && /^\s+$/.test(p.a) && pp && !pp.eq) {
            ops.pop();
            pp.a += p.a + o.a;
            pp.b += p.b + o.b;
        } else {
            ops.push(o.eq ? {eq: true, a: o.a, b: o.b} : {eq: false, a: o.a, b: o.b});
        }
    }
    // spacing-only fixes (a double space) are just taken, not listed as changes
    return ops.map(o => (!o.eq && !o.a.trim() && !o.b.trim() ? {eq: true, a: o.b} : o));
}

export function applyOps(ops, keep) {
    let k = 0;
    return ops.map(o => (o.eq ? o.a : keep[k++] !== false ? o.b : o.a)).join('');
}

const esc = t => GLib.markup_escape_text(t, -1);

/* ------------------------------------------------------------ the panel */
/** the system's light/dark style: the panel follows it (dark = the proposed design, light = its mirror image) */
function isLight() {
    try {
        return new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).get_string('color-scheme') !== 'prefer-dark';
    } catch {
        return false;
    }
}
const ink = (dark, light) => (isLight() ? light : dark);

export class WritingTools {
    constructor(ghost) {
        this.g = ghost;
        this.panel = null;
        this.float = null;
        this._sel = global.display.get_selection();
        this._selId = this._sel.connect('owner-changed', (_s, type, src) => this._selectionChanged(type, src));
        this._focusId = global.display.connect('notify::focus-window', () => this._hideFloat());
        this._accelId = global.display.connect('accelerator-activated', (_d, action) => {
            if (action === this._action)
                this.open();
        });
        this.sync();
    }

    get conf() {
        return this.g._conf;
    }

    /** settings changed (DOT-UI › Ghost): grab the shortcut again */
    sync() {
        const want = this.conf.wtShortcut ?? '<Control><Alt>w';
        if (want === this._grabbed)
            return;
        this._ungrab();
        if (!want)
            return;
        this._action = global.display.grab_accelerator(want, Meta.KeyBindingFlags.NONE);
        if (this._action === Meta.KeyBindingAction.NONE) {
            log(`DOT-UI writing tools: ${want} is taken`);
            this._action = 0;
            return;
        }
        this._grabbed = want;
        this._bind = Meta.external_binding_name_for_action(this._action);
        Main.wm.allowKeybinding(this._bind, Shell.ActionMode.NORMAL);
    }

    _ungrab() {
        if (this._action) {
            global.display.ungrab_accelerator(this._action);
            Main.wm.allowKeybinding(this._bind, Shell.ActionMode.NONE);
        }
        this._action = 0;
        this._grabbed = null;
    }

    _appOf(w) {
        return `${w?.get_wm_class() ?? ''} ${w?.get_gtk_application_id?.() ?? ''}`;
    }

    _wanted(w) {
        const id = this._appOf(w);
        // LibreOffice Writer and Impress always get the pen too (Calc selects cells, not words)
        if (/libreoffice-(writer|impress)/i.test(id) || /[-—–]\s+LibreOffice\s+(Writer|Impress)\s*$/i.test(w?.get_title() ?? ''))
            return true;
        return (this.conf.wtApps ?? []).some(a => a && id.includes(a));
    }

    /* ----- the small button next to a selection ----- */
    _selectionChanged(type, src) {
        if (type !== Meta.SelectionType.SELECTION_PRIMARY || this.panel || this._working)
            return;
        clearTimeout_(this, '_floatT');
        if (!src) {
            this._hideFloat();
            return;
        }
        const w = global.display.focus_window;
        if (!this.conf.wtFloat || !w || !this._wanted(w))
            return;
        // wait until the mouse is let go (dragging a selection changes it many times)
        this._floatT = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
            this._floatT = 0;
            const [, , mods] = global.get_pointer();
            if (mods & Clutter.ModifierType.BUTTON1_MASK)
                return GLib.SOURCE_CONTINUE;
            this._showFloat(w);
            return GLib.SOURCE_REMOVE;
        });
    }

    _showFloat(w) {
        this._hideFloat();
        const [px, py] = global.get_pointer();
        const b = new St.Button({style_class: isLight() ? 'wt-float wt-light' : 'wt-float', reactive: true, can_focus: false,
            child: new St.Icon({icon_name: 'document-edit-symbolic', icon_size: 15})});
        b.connect('clicked', () => {
            this._hideFloat();
            this.open(w);
        });
        topChrome(b);
        const m = Main.layoutManager.primaryMonitor;
        b.set_position(Math.min(px + 14, m.x + m.width - 40), Math.min(py + 16, m.y + m.height - 40));
        b.opacity = 0;
        b.ease({opacity: 255, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        this.float = b;
        this._floatAt = [px, py];
        // it goes when you move away, start typing elsewhere, or after a while
        this._floatWatch = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            const [x, y] = global.get_pointer();
            if (!this.float)
                return GLib.SOURCE_REMOVE;
            if (Math.hypot(x - this._floatAt[0], y - this._floatAt[1]) > 260 || GLib.get_monotonic_time() - this._floatT0 > 8e6) {
                this._floatWatch = 0;
                this._hideFloat();
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
        this._floatT0 = GLib.get_monotonic_time();
    }

    _hideFloat() {
        clearTimeout_(this, '_floatWatch');
        if (this.float) {
            Main.layoutManager.removeChrome(this.float);
            this.float.destroy();
            this.float = null;
        }
    }

    /* ----- open: take the text, show the tools ----- */
    async open(win = null) {
        if (this.panel || this._opening)
            return;
        const w = win ?? global.display.focus_window;
        if (!w)
            return;
        this._opening = true;
        this._hideFloat();
        this.win = w;
        const sk = this.g._skillsReady();
        if (global.display.focus_window !== w) {
            w.activate(global.get_current_time());
            await sk._sleep(150);
        }
        // a copy of what is selected; nothing selected in a text editor = the whole document
        let {text, before} = await sk._selection(false);
        this.whole = false;
        if (!text.trim() && EDITORS.test(this._appOf(w))) {
            ({text} = await sk._selection(true));
            this.whole = !!text.trim();
        }
        this._before = before;
        this.text = text;
        this._opening = false;
        if (text.trim())
            this.g.prewarm?.();      // start loading now: by the time you pick a tool it is (nearly) ready
        this._build();
        if (!text.trim())
            this._message('Select some text first', 'Then open Writing Tools again (Ctrl+Alt+W).');
        else
            this._menu();
    }

    _build() {
        const [px, py] = global.get_pointer();
        this.panel = new St.BoxLayout({style_class: isLight() ? 'wt-panel wt-light' : 'wt-panel', orientation: Clutter.Orientation.VERTICAL, reactive: true, width: W});
        topChrome(this.panel);
        this._grab = Main.pushModal(this.panel, {actionMode: Shell.ActionMode.POPUP});
        this.panel.connect('captured-event', (_a, ev) => this._captured(ev));
        this._place(px, py);
        this.panel.opacity = 0;
        this.panel.scale_x = this.panel.scale_y = 0.96;
        this.panel.set_pivot_point(0.2, 0);
        this.panel.ease({opacity: 255, scale_x: 1, scale_y: 1, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        // the model state at the bottom of the panel stays current while it is open
        this._stateT = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
            this._syncState();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _place(px, py) {
        const m = Main.layoutManager.primaryMonitor;
        this._anchor = [px ?? this._anchor[0], py ?? this._anchor[1]];
        const [ax, ay] = this._anchor;
        const pw = this.panel.width || W;
        const [, h] = this.panel.get_preferred_height(pw);
        const x = Math.max(m.x + 12, Math.min(ax - 40, m.x + m.width - pw - 12));
        let y = ay + 18;
        if (y + h > m.y + m.height - 12)
            y = Math.max(m.y + 40, ay - h - 18);
        this.panel.set_position(Math.round(x), Math.round(y));
    }

    _captured(ev) {
        const t = ev.type();
        if (t === Clutter.EventType.KEY_PRESS && ev.get_key_symbol() === Clutter.KEY_Escape) {
            if (this._view === 'result' || this._view === 'busy')
                this._menu();
            else
                this.close();
            return Clutter.EVENT_STOP;
        }
        if (t === Clutter.EventType.BUTTON_PRESS) {
            const [x, y] = ev.get_coords();
            const [px, py] = this.panel.get_transformed_position();
            const [pw, ph] = this.panel.get_transformed_size();
            if (x < px || y < py || x > px + pw || y > py + ph) {
                this.close();
                return Clutter.EVENT_STOP;
            }
        }
        return Clutter.EVENT_PROPAGATE;
    }

    close(restoreClip = true) {
        this._token = null;
        this._working = false;
        clearTimeout_(this, '_stateT');
        if (!this.panel)
            return;
        if (this._grab)
            Main.popModal(this._grab);
        this._grab = null;
        Main.layoutManager.removeChrome(this.panel);
        this.panel.destroy();
        this.panel = null;
        this._stateDot = this._stateLbl = null;
        if (restoreClip && this._before !== undefined)
            this.g._skillsReady()._setClip(this._before);
        this._before = undefined;
        this.win?.activate(global.get_current_time());
    }

    /** empty the panel for the next view (and forget the old footer, so the state timer leaves it alone) */
    _clear() {
        this._stateDot = this._stateLbl = null;
        this.panel.destroy_all_children();
    }

    /* ----- pieces ----- */
    _icon(name, size = 16, cls = '') {
        const gicon = name.startsWith('wt-') ? Gio.FileIcon.new(Gio.File.new_for_path(`${HERE}/icons/${name}-symbolic.svg`)) : null;
        return gicon ? new St.Icon({gicon, icon_size: size, style_class: cls}) : new St.Icon({icon_name: `${name}-symbolic`, icon_size: size, style_class: cls});
    }

    _head(title, icon = 'wt-sparkle', {pulse = false, back = false} = {}) {
        const head = new St.BoxLayout({style_class: 'wt-head'});
        if (back) {
            const b = new St.Button({style_class: 'wt-round', can_focus: true, child: this._icon('go-previous', 14)});
            b.connect('clicked', () => this._menu());
            head.add_child(b);
        }
        const ic = this._icon(icon, 15, 'wt-head-ic');
        ic.y_align = Clutter.ActorAlign.CENTER;
        head.add_child(ic);
        if (pulse)
            breathe(ic);
        head.add_child(new St.Label({text: title, style_class: 'wt-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        const x = new St.Button({style_class: 'wt-round', child: this._icon('window-close', 13)});
        x.connect('clicked', () => this.close());
        head.add_child(x);
        return head;
    }

    _btn(text, cls, fn, icon = null) {
        const box = new St.BoxLayout({style: 'spacing: 6px;', x_align: Clutter.ActorAlign.CENTER});
        if (icon)
            box.add_child(this._icon(icon, 13));
        box.add_child(new St.Label({text, y_align: Clutter.ActorAlign.CENTER}));
        const b = new St.Button({style_class: `wt-btn ${cls ?? ''}`, can_focus: true, child: box});
        b._label = box.get_last_child();
        b.connect('clicked', fn);
        return b;
    }

    /** a big tile (Proofread / Improve / Rewrite) */
    _tile(key) {
        // a tile: icon above a bold label (proposed design: 99 × 78)
        const col = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style: 'spacing: 9px;', x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER});
        const ic = this._icon(JOBS[key].icon, 18, 'wt-tile-ic');
        ic.x_align = Clutter.ActorAlign.CENTER;
        col.add_child(ic);
        col.add_child(new St.Label({text: JOBS[key].label, x_align: Clutter.ActorAlign.CENTER}));
        const b = new St.Button({style_class: 'wt-tile', can_focus: true, x_expand: true, child: col});
        b.connect('clicked', () => this._run(key));
        return b;
    }

    /** a row in a TONE / ORGANIZE group */
    _item(key) {
        const box = new St.BoxLayout({style: 'spacing: 9px;', x_expand: true});
        box.add_child(this._icon(JOBS[key].icon, 14, 'wt-item-ic'));
        box.add_child(new St.Label({text: JOBS[key].label, y_align: Clutter.ActorAlign.CENTER}));
        const b = new St.Button({style_class: 'wt-item', can_focus: true, x_expand: true, child: box});
        b.connect('clicked', () => this._run(key));
        return b;
    }

    _group(title, keys) {
        const g = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'wt-group'});
        g.add_child(new St.Label({text: title, style_class: 'wt-caps'}));
        for (let i = 0; i < keys.length; i += 2) {
            const row = new St.BoxLayout({style_class: 'wt-grid-row', x_expand: true});
            row.layout_manager.homogeneous = true;     // two equal columns at any panel width
            row.add_child(this._item(keys[i]));
            if (keys[i + 1])
                row.add_child(this._item(keys[i + 1]));
            g.add_child(row);
        }
        return g;
    }

    _what() {
        const words = (this.text.match(/\S+/g) ?? []).length;
        return this.whole ? `Whole document · ${words} words` : `${words} ${words === 1 ? 'word' : 'words'}`;
    }

    /** bottom line: is the model ready, and what you are working on */
    _foot() {
        const f = new St.BoxLayout({style_class: 'wt-foot'});
        this._stateDot = new St.Widget({style_class: 'wt-dot', y_align: Clutter.ActorAlign.CENTER});
        this._stateLbl = new St.Label({style_class: 'wt-foot-lbl', y_align: Clutter.ActorAlign.CENTER});
        f.connect('destroy', () => {
            this._stateDot = this._stateLbl = null;
        });
        f.add_child(this._stateDot);
        f.add_child(this._stateLbl);
        f.add_child(new St.Widget({x_expand: true}));
        f.add_child(new St.Label({text: this._what(), style_class: 'wt-foot-lbl', y_align: Clutter.ActorAlign.CENTER}));
        this._syncState();
        return f;
    }

    _syncState() {
        if (!this._stateLbl?.get_stage())
            return;
        const s = this.g._state;
        const [cls, text] = s === 'awake' ? ['ready', 'GPT-OSS · ready'] :
            s === 'loading' ? ['warm', `GPT-OSS · warming up ${Math.round((GLib.get_monotonic_time() - (this.g._loadStart ?? GLib.get_monotonic_time())) / 1e6)} s`] :
            s === 'sleeping' ? ['warm', 'GPT-OSS · going to sleep'] : ['off', 'GPT-OSS · asleep'];
        this._stateDot.style_class = `wt-dot wt-dot-${cls}`;
        this._stateLbl.text = this._view === 'menu' ? 'GPT-OSS' : `${text} · on this laptop`;
    }

    /** widen the panel to fit the typed instruction (one line), up to W_MAX; past that the text wraps and the box grows down */
    _fitAsk(entry) {
        if (!this.panel || !entry.get_stage())
            return;
        // natural (unwrapped) width of the typed text; the panel adds its padding, the sparkle and the send icon
        const [, nat] = entry.clutter_text.get_preferred_width(-1);
        const want = Math.max(W, Math.min(W_MAX, Math.ceil(nat + 24 + 25 + 24 + 30 + 10)));
        if (Math.abs(want - this.panel.width) >= 4)
            this.panel.width = want;
        this._place();
    }

    _menu() {
        this._view = 'menu';
        if (this.panel)
            this.panel.width = W;
        this._token = null;
        this._working = false;
        this._clear();
        // your own instruction, like "make it sound confident"
        const entry = new St.Entry({style_class: 'wt-ask', hint_text: 'Describe your changes…', can_focus: true, x_expand: true});
        const askRow = new St.BoxLayout({style_class: 'wt-askrow', x_expand: true});
        const spark = this._icon('wt-sparkle', 15, 'wt-ask-ic');
        spark.y_align = Clutter.ActorAlign.CENTER;
        askRow.add_child(spark);
        askRow.add_child(entry);
        const send = () => {
            const t = entry.get_text().trim();
            if (t)
                this._run('instruct', t);
        };
        // the box grows with what you type: first wider (up to W_MAX), then taller (wrapped lines)
        const ct = entry.clutter_text;
        ct.single_line_mode = false;
        ct.line_wrap = true;
        ct.line_wrap_mode = 2;                     // Pango WORD_CHAR
        ct.activatable = false;
        ct.connect('key-press-event', (_a, ev) => {
            const k = ev.get_key_symbol();
            if ((k === Clutter.KEY_Return || k === Clutter.KEY_KP_Enter) && !(ev.get_state() & Clutter.ModifierType.SHIFT_MASK)) {
                send();
                return Clutter.EVENT_STOP;          // Enter sends, Shift+Enter makes a new line
            }
            return Clutter.EVENT_PROPAGATE;
        });
        ct.connect('text-changed', () => {
            entry.set_secondary_icon(entry.get_text().trim() ? this._icon('go-up', 13, 'wt-send') : null);
            this._fitAsk(entry);
        });
        entry.connect('secondary-icon-clicked', send);
        this.panel.add_child(askRow);

        const tiles = new St.BoxLayout({style_class: 'wt-tiles', x_expand: true});
        tiles.layout_manager.homogeneous = true;
        for (const k of ['proofread', 'improve', 'rewrite'])
            tiles.add_child(this._tile(k));
        this.panel.add_child(tiles);
        const sep = () => new St.Widget({style_class: 'wt-sep', x_expand: true});
        this.panel.add_child(sep());
        this.panel.add_child(this._group('TONE', ['friendly', 'professional', 'concise', 'expand']));
        this.panel.add_child(sep());
        this.panel.add_child(this._group('ORGANIZE', ['summary', 'keypoints', 'list', 'table']));
        this.panel.add_child(sep());
        this.panel.add_child(this._foot());
        this._place();
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            if (this.panel)
                entry.grab_key_focus();
            return GLib.SOURCE_REMOVE;
        });
    }

    _message(title, body) {
        this._view = 'message';
        this._clear();
        this.panel.add_child(this._head(title, 'dialog-information'));
        const l = new St.Label({style_class: 'wt-text wt-msg', text: body});
        l.clutter_text.line_wrap = true;
        this.panel.add_child(l);
        this._place();
    }

    /** the text card: your words under a moving light while the model works, then its words as they come */
    _card() {
        const card = new St.Widget({style_class: 'wt-card wt-card-busy', layout_manager: new Clutter.BinLayout(), clip_to_allocation: true, x_expand: true});
        const lbl = new St.Label({style_class: 'wt-text wt-dim wt-card-text', x_expand: true});
        lbl.clutter_text.line_wrap = true;
        lbl.clutter_text.line_wrap_mode = 2;
        lbl.text = clip(this.text.trim(), false);
        card.add_child(lbl);
        // the light: a soft band sweeping left to right, again and again
        const band = new St.BoxLayout({width: 170, y_expand: true, x_align: Clutter.ActorAlign.START, y_align: Clutter.ActorAlign.FILL});
        band.add_child(new St.Widget({style_class: 'wt-shine-a', x_expand: true}));
        band.add_child(new St.Widget({style_class: 'wt-shine-b', x_expand: true}));
        card.add_child(band);
        band.translation_x = -180;
        band.ease({translation_x: W, duration: 1500, repeatCount: -1, mode: Clutter.AnimationMode.EASE_IN_OUT_SINE});
        return {card, lbl, band};
    }

    async _run(key, ask = '') {
        const J = JOBS[key];
        const token = {};
        this._token = token;
        this._last = [key, ask];
        this._view = 'busy';
        this._working = true;
        this._clear();
        this.panel.add_child(this._head(ask ? `“${ask.length > 34 ? ask.slice(0, 33) + '…' : ask}”` : `${J.verb}…`, J.icon, {pulse: true}));
        const {card, lbl, band} = this._card();
        this.panel.add_child(card);
        // loading the model: a thin bar that fills in about as long as the last loads took
        const bar = new St.BoxLayout({style_class: 'wt-bar', x_expand: true, visible: false});
        const fill = new St.Widget({style_class: 'wt-bar-fill', y_expand: true, width: 0});
        bar.add_child(fill);
        this.panel.add_child(bar);
        const row = new St.BoxLayout({style_class: 'wt-actions'});
        const status = new St.Label({style_class: 'wt-status', text: 'Reading your text…', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        row.add_child(status);
        row.add_child(this._btn('Cancel', 'wt-ghost', () => this._menu()));
        this.panel.add_child(row);
        this._place();
        let streaming = false;
        const live = () => this._token === token && lbl.get_stage();
        const ev = await this.g.writeJob({job: J.job, style: J.style ?? '', text: this.text, ask}, (t, frac) => {
            if (!live())
                return;
            if (t) {
                bar.show();
                status.text = t.replace('Loading', 'Warming up');
                if (frac != null)
                    fill.ease({width: Math.round(((this.panel?.width || W) - 32) * frac), duration: 260, mode: Clutter.AnimationMode.LINEAR});
            } else {
                fill.ease({width: (this.panel?.width || W) - 32, duration: 200, onComplete: () => bar.get_stage() && bar.ease({opacity: 0, duration: 200, onComplete: () => bar.hide()})});
                status.text = 'Reading your text…';
            }
        }, part => {
            if (!live())
                return;
            if (!streaming) {       // its first words: the card now shows what it writes
                streaming = true;
                lbl.remove_style_class_name('wt-dim');
                band.opacity = 110;
                status.text = 'Writing…';
            }
            lbl.text = clip(part.trim(), true);      // a long answer: its newest lines
        });
        if (this._token !== token || !this.panel)
            return;     // cancelled or closed meanwhile
        this._working = false;
        if (ev.error) {
            this._message('That didn’t work', ev.error);
            return;
        }
        this._result(key, ev.text);
    }

    _result(key, out) {
        const J = JOBS[key];
        this._view = 'result';
        this.out = out;
        this._clear();
        const same = out.trim() === this.text.trim();
        const ops = J.read || same ? null : diff(this.text, out);
        const changes = ops ? ops.filter(o => !o.eq) : [];
        this.keep = changes.map(() => true);
        this.panel.add_child(this._head(key === 'instruct' ? `“${this._last[1].length > 34 ? this._last[1].slice(0, 33) + '…' : this._last[1]}”` : J.label, J.icon, {back: true}));

        const preview = new St.Label({style_class: 'wt-text'});
        preview.clutter_text.line_wrap = true;
        preview.clutter_text.line_wrap_mode = 2;
        const scroll = new St.ScrollView({style_class: 'wt-card wt-scroll', hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC});
        const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL});
        box.add_child(preview);
        scroll.set_child(box);
        this.panel.add_child(scroll);
        const render = () => {
            if (!ops) {
                preview.clutter_text.set_markup(esc(out));
                return;
            }
            let k = 0;
            preview.clutter_text.set_markup(ops.map(o => {
                if (o.eq)
                    return esc(o.a);
                const on = this.keep[k++];
                if (!on)       // undone: the original, marked so you can still find it
                    return `<span underline="error" underline_color="#8a8a8a">${esc(o.a)}</span>`;
                return (o.a.trim() ? `<span strikethrough="true" strikethrough_color="#ff6b63" foreground="#8f8f8f">${esc(o.a)}</span>${o.b ? ' ' : ''}` : '') +
                    (o.b ? `<span underline="single" underline_color="#4cd889" ${ink('foreground="#ffffff"', 'foreground="#111111"')}>${esc(o.b)}</span>` : '');
            }).join(''));
        };
        render();
        // a soft fade-in, so the change from "busy" to the answer is not a jump
        preview.opacity = 0;
        preview.ease({opacity: 255, duration: 220, mode: Clutter.AnimationMode.EASE_OUT_QUAD});

        const note = J.read ? 'Your text is not changed' : same ? 'Nothing to change · it reads well' :
            ops ? `${changes.length} ${changes.length === 1 ? 'change' : 'changes'}${J.review && changes.length <= 40 ? ' · tap one to undo it' : ''}` : 'Rewritten';
        // proofread / improve: every change can be kept or undone before replacing
        if (J.review && changes.length && changes.length <= 40) {
            this.panel.add_child(new St.Label({text: note.toUpperCase(), style_class: 'wt-caps'}));
            const list = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'wt-changes'});
            changes.forEach((c, i) => {
                const lbl = new St.Label({style_class: 'wt-change-text', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
                const old = c.a.trim() || '(nothing)', neu = c.b.trim() || '(removed)';
                const ic = this._icon('object-select', 12, 'wt-change-ic');
                const markup = on => (on ? `<span foreground="#8f8f8f" strikethrough="true">${esc(old.slice(0, 36))}</span>   <span ${ink('foreground="#ffffff"', 'foreground="#111111"')}>${esc(neu.slice(0, 36))}</span>`
                    : `<span ${ink('foreground="#cfcfcf"', 'foreground="#3a3a3a"')}>${esc(old.slice(0, 36))}</span>   <span foreground="#6f6f6f" strikethrough="true">${esc(neu.slice(0, 36))}</span>`);
                lbl.clutter_text.set_markup(markup(true));
                const rowBox = new St.BoxLayout({style: 'spacing: 10px;', x_expand: true});
                rowBox.add_child(lbl);
                rowBox.add_child(ic);
                const row = new St.Button({style_class: 'wt-change', can_focus: true, x_expand: true, child: rowBox});
                row.connect('clicked', () => {
                    this.keep[i] = !this.keep[i];
                    lbl.clutter_text.set_markup(markup(this.keep[i]));
                    ic.icon_name = this.keep[i] ? 'object-select-symbolic' : 'edit-undo-symbolic';
                    row[this.keep[i] ? 'remove_style_class_name' : 'add_style_class_name']('wt-change-off');
                    render();
                });
                list.add_child(row);
            });
            const ls = new St.ScrollView({style_class: 'wt-changes-scroll', hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC});
            ls.set_child(list);
            this.panel.add_child(ls);
        } else {
            this.panel.add_child(new St.Label({text: note, style_class: 'wt-status'}));
        }

        const act = new St.BoxLayout({style_class: 'wt-actions'});
        const again = new St.Button({style_class: 'wt-round wt-round-lg', can_focus: true, child: this._icon('view-refresh', 14)});
        again.connect('clicked', () => this._run(...this._last));
        act.add_child(again);
        act.add_child(new St.Widget({x_expand: true}));
        const final = () => (ops ? applyOps(ops, this.keep) : out);
        act.add_child(this._btn('Copy', 'wt-ghost', () => {
            this._before = final();      // closing "restores" the clipboard to this
            this.close();
            this.g._notch()?.live.note('Writing Tools', 'Copied · paste it anywhere', 'edit-copy-symbolic', 2500);
        }, 'edit-copy'));
        if (J.read)
            act.add_child(this._btn('Insert after', 'wt-primary', () => this._paste(`\n\n${out}\n`, true), 'insert-text'));
        else if (!same)
            act.add_child(this._btn('Replace', 'wt-primary', () => this._paste(final(), false)));
        this.panel.add_child(act);
        this._place();
    }

    /** put the text back into the app: over the selection (Replace) or after it (Insert after) */
    async _paste(text, after) {
        const before = this._before;
        this._before = undefined;
        this.close(false);
        const sk = this.g._skillsReady();
        await sk._sleep(160);
        if (global.display.focus_window !== this.win) {
            this.win.activate(global.get_current_time());
            await sk._sleep(150);
        }
        if (after)
            await sk._keys(...(this.whole ? ['ctrl', 'End'] : ['Right']));
        sk._setClip(text);
        await sk._sleep(80);
        await sk._keys('ctrl', 'v');
        await sk._sleep(450);
        sk._setClip(before ?? '');
        this.g._notch()?.live.note('Writing Tools', after ? 'Added after your text · Ctrl+Z undoes it' : 'Replaced · Ctrl+Z undoes it',
            'document-edit-symbolic', 3000);
    }

    destroy() {
        this.close();
        this._hideFloat();
        clearTimeout_(this, '_floatT');
        this._ungrab();
        this._sel.disconnect(this._selId);
        global.display.disconnect(this._focusId);
        global.display.disconnect(this._accelId);
    }
}

function topChrome(a) {
    if (Main.layoutManager.addTopChrome)
        Main.layoutManager.addTopChrome(a);
    else
        Main.layoutManager.addChrome(a);
}

/** at most ~9 lines in the busy card: the start of your text, or the end of what is being written */
function clip(t, tail) {
    const N = 460;
    if (t.length <= N)
        return t;
    return tail ? `…${t.slice(-N)}` : `${t.slice(0, N)}…`;
}

/** a slow fade in and out, for "working on it" */
function breathe(a) {
    a.opacity = 255;
    a.ease({opacity: 90, duration: 750, repeatCount: -1, autoReverse: true, mode: Clutter.AnimationMode.EASE_IN_OUT_SINE});
}

function clearTimeout_(o, k) {
    if (o[k])
        GLib.source_remove(o[k]);
    o[k] = 0;
}

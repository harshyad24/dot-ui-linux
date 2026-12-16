// Launchpad-style blur: when the app grid is open, the wallpaper behind it is blurred (macOS Launchpad look).
// A blurred copy of the wallpaper sits just above the overview's own background and fades in with the app grid
// (the window picker keeps the normal overview look). Darker in dark mode, lighter in light mode.
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';

const RADIUS = 48;

export class LaunchpadBlur {
    constructor() {
        this._managers = [];
        this._signals = [];
        this._dark = true;
        this._group = new Clutter.Actor({reactive: false, opacity: 0});
        this._tint = null;
        const og = Main.layoutManager.overviewGroup;
        const bg = Main.overview._backgroundGroup;
        if (bg && bg.get_parent() === og)
            og.insert_child_above(this._group, bg);
        else
            og.insert_child_at_index(this._group, 0);
        this._build();
        this._on(Main.layoutManager, 'monitors-changed', () => this._build());
        const adj = Main.overview._overview?._controls?._stateAdjustment;
        if (adj)
            this._on(adj, 'notify::value', () => this._follow(adj.value));
        this._on(Main.overview, 'hidden', () => (this._group.opacity = 0));
    }

    _on(obj, sig, fn) {
        this._signals.push([obj, obj.connect(sig, fn)]);
    }

    _follow(v) {
        // 0 hidden, 1 window picker, 2 app grid
        const t = Math.max(0, Math.min(1, v - 1));
        this._group.opacity = Math.round(255 * t);
        this._group.visible = t > 0;
    }

    _build() {
        this._managers.forEach(m => m.destroy());
        this._managers = [];
        this._group.destroy_all_children();
        for (const m of Main.layoutManager.monitors) {
            const holder = new Clutter.Actor({x: m.x, y: m.y, width: m.width, height: m.height, clip_to_allocation: true});
            this._group.add_child(holder);
            const mgr = new Background.BackgroundManager({container: holder, monitorIndex: m.index, vignette: false});
            this._managers.push(mgr);
            this._dress(mgr.backgroundActor);
            mgr.connect('changed', () => this._dress(mgr.backgroundActor));
        }
        this._tint = new St.Widget({x: 0, y: 0, width: global.stage.width, height: global.stage.height});
        this._group.add_child(this._tint);
        this.setDark(this._dark);
    }

    _dress(actor) {
        if (!actor || actor.get_effect('nw-blur'))
            return;
        actor.set_position(0, 0);
        this._blur = new Shell.BlurEffect({radius: RADIUS, brightness: 1.0, mode: Shell.BlurMode.ACTOR});
        actor.add_effect_with_name('nw-blur', this._blur);
        this._applyBrightness();
    }

    _applyBrightness() {
        for (const m of this._managers) {
            const e = m.backgroundActor?.get_effect('nw-blur');
            if (e)
                e.brightness = this._dark ? 0.62 : 0.95;
        }
    }

    setDark(dark) {
        this._dark = dark;
        this._applyBrightness();
        if (this._tint)
            this._tint.style = dark ? 'background-color: rgba(0,0,0,0.18);' : 'background-color: rgba(255,255,255,0.28);';
    }

    destroy() {
        this._signals.forEach(([o, id]) => o.disconnect(id));
        this._signals = [];
        this._managers.forEach(m => m.destroy());
        this._managers = [];
        this._group.destroy();
        this._group = null;
    }
}

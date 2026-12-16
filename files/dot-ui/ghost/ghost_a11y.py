"""Ghost does not read the screen. This only makes sure the accessibility "screen reader listening" flag,
which older Ghost versions switched on while awake, stays off."""


def set_screen_reader_flag(on):
    """Tell Chromium/Electron/Firefox apps an assistive tool is present, so they publish their full tree.
    (The org.a11y.Status flag only; it does not start a screen reader.)"""
    try:
        from gi.repository import Gio, GLib
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
        bus.call_sync('org.a11y.Bus', '/org/a11y/bus', 'org.freedesktop.DBus.Properties', 'Set',
                      GLib.Variant('(ssv)', ('org.a11y.Status', 'ScreenReaderEnabled', GLib.Variant('b', on))),
                      None, Gio.DBusCallFlags.NONE, 2000, None)
        return True
    except Exception:
        return False

"""dot-ui Share: finding phones to send to.

Android only shows itself (mDNS on the Wi-Fi) after it hears a Bluetooth LE "someone nearby is
sharing" beacon, so while the send window is open we send that beacon through BlueZ and browse
mDNS through Avahi. Needs a GLib main loop.
"""
from gi.repository import Gio, GLib

import qsproto as P

AVAHI = 'org.freedesktop.Avahi'
ADV_PATH = '/org/dotui/share/adv0'
ADV_XML = '''<node><interface name="org.bluez.LEAdvertisement1">
  <method name="Release"/>
  <property name="Type" type="s" access="read"/>
  <property name="ServiceData" type="a{sv}" access="read"/>
</interface></node>'''


class Browser:
    """on_found(key, {'name', 'type', 'host', 'port'}) / on_lost(key)."""

    def __init__(self, on_found, on_lost, ignore_names=()):
        self.on_found, self.on_lost = on_found, on_lost
        self.ignore = set(ignore_names)
        self.bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
        self.subs = []
        self.browser = None

    def start(self):
        try:
            (path,) = self.bus.call_sync(AVAHI, '/', 'org.freedesktop.Avahi.Server2', 'ServiceBrowserPrepare',
                                         GLib.Variant('(iissu)', (-1, 0, P.SERVICE_TYPE, '', 0)), None,
                                         Gio.DBusCallFlags.NONE, 5000, None).unpack()
        except GLib.Error as e:
            raise RuntimeError(f'Wi-Fi discovery (Avahi) is not available: {e.message}') from e
        self.browser = path
        for sig, fn in (('ItemNew', self._new), ('ItemRemove', self._remove)):
            self.subs.append(self.bus.signal_subscribe(AVAHI, 'org.freedesktop.Avahi.ServiceBrowser', sig, path, None,
                                                       Gio.DBusSignalFlags.NONE, fn))
        self.bus.call_sync(AVAHI, path, 'org.freedesktop.Avahi.ServiceBrowser', 'Start', None, None,
                           Gio.DBusCallFlags.NONE, 5000, None)

    def _new(self, _c, _s, _p, _i, _sig, params):
        iface, proto, name, stype, domain, _flags = params.unpack()
        if name in self.ignore:
            return

        def resolved(bus, res):
            try:
                r = bus.call_finish(res).unpack()
            except GLib.Error:
                return
            host, port, txt = r[7], r[8], r[9]
            info = None
            for t in txt:
                t = bytes(t)
                if t.startswith(b'n='):
                    try:
                        info = P.unb64u(t[2:].decode())
                    except ValueError:
                        pass
            dname, dtype = P.parse_endpoint_info(info or b'')
            if not dname:
                return               # hidden (contacts-only): Linux cannot see who it is
            if host.startswith('127.') or host == '::1':
                return               # this laptop itself, seen on loopback
            self.on_found(name, {'name': dname, 'type': P.DEVICE_TYPES.get(dtype, 'device'), 'host': host, 'port': port})
        self.bus.call(AVAHI, '/', 'org.freedesktop.Avahi.Server', 'ResolveService',
                      GLib.Variant('(iisssiu)', (iface, proto, name, stype, domain, 0, 0)), None,
                      Gio.DBusCallFlags.NONE, 8000, None, resolved)

    def _remove(self, _c, _s, _p, _i, _sig, params):
        self.on_lost(params.unpack()[2])

    def stop(self):
        for s in self.subs:
            self.bus.signal_unsubscribe(s)
        self.subs = []
        if self.browser:
            try:
                self.bus.call_sync(AVAHI, self.browser, 'org.freedesktop.Avahi.ServiceBrowser', 'Free', None, None,
                                   Gio.DBusCallFlags.NONE, 2000, None)
            except GLib.Error:
                pass
            self.browser = None


class Beacon:
    """The BLE 'nearby sharing' advertisement (service data on 0xFE2C)."""

    def __init__(self):
        self.bus = Gio.bus_get_sync(Gio.BusType.SYSTEM, None)
        self.reg = None
        self.adapter = None
        self.data = P.ble_service_data()

    def start(self, on_error=None):
        self.active, self.error = False, None
        om = self.bus.call_sync('org.bluez', '/', 'org.freedesktop.DBus.ObjectManager', 'GetManagedObjects', None,
                                None, Gio.DBusCallFlags.NONE, 3000, None).unpack()[0]
        self.adapter = next((p for p, ifs in om.items() if 'org.bluez.LEAdvertisingManager1' in ifs
                             and ifs.get('org.bluez.Adapter1', {}).get('Powered')), None)
        if not self.adapter:
            raise RuntimeError('Bluetooth is off')
        node = Gio.DBusNodeInfo.new_for_xml(ADV_XML)
        props = {'Type': GLib.Variant('s', 'broadcast'),
                 'ServiceData': GLib.Variant('a{sv}', {P.BLE_UUID: GLib.Variant('ay', self.data)})}
        self.reg = self.bus.register_object(ADV_PATH, node.interfaces[0],
                                            lambda *a: a[-1].return_value(None),
                                            lambda _c, _s, _p, _i, prop: props.get(prop), None)
        # async: BlueZ reads our properties back while registering, so we must not block the loop
        def done(bus, res):
            try:
                bus.call_finish(res)
                self.active = True
            except GLib.Error as e:
                self.error = e.message
                if on_error:
                    on_error(e.message)
        self.bus.call('org.bluez', self.adapter, 'org.bluez.LEAdvertisingManager1', 'RegisterAdvertisement',
                      GLib.Variant('(oa{sv})', (ADV_PATH, {})), None, Gio.DBusCallFlags.NONE, 8000, None, done)

    def stop(self):
        if self.adapter:
            try:
                self.bus.call_sync('org.bluez', self.adapter, 'org.bluez.LEAdvertisingManager1', 'UnregisterAdvertisement',
                                   GLib.Variant('(o)', (ADV_PATH,)), None, Gio.DBusCallFlags.NONE, 3000, None)
            except GLib.Error:
                pass
            self.adapter = None
        if self.reg:
            self.bus.unregister_object(self.reg)
            self.reg = None


def device_kind():
    """'laptop', 'desktop' or 'computer' (unsure): the firmware's chassis type, then a battery."""
    try:
        t = int(open('/sys/class/dmi/id/chassis_type').read().strip())
        if t in (8, 9, 10, 11, 14, 30, 31, 32):
            return 'laptop'
        if t in (3, 4, 5, 6, 7, 13, 15, 16, 24, 35, 36):
            return 'desktop'
    except (OSError, ValueError):
        pass
    import glob
    return 'laptop' if glob.glob('/sys/class/power_supply/BAT*') else 'computer'


def device_name():
    """What phones see: "<first name>'s laptop" (or desktop / computer), or the host name."""
    real = GLib.get_real_name()
    if real and real != 'Unknown':
        return f"{real.split()[0]}'s {device_kind()}"
    return GLib.get_host_name()

"""dot-ui Share: the wire protocol, written for dot-ui.

Talks Android's built-in nearby file-sharing protocol over Wi-Fi LAN so Android phones can send to and receive
from this laptop with nothing installed on the phone. Layout of the messages follows the public
Chromium protocol definitions; the protocol flow was documented by the NearDrop project.

Layers (all big-endian length-prefixed on TCP):
  OfflineFrame (Nearby Connections)  ->  UKEY2 handshake (P-256)  ->  SecureMessage (AES-256-CBC + HMAC)
  -> PayloadTransfer chunks  ->  Sharing Frame (introduction, response, ...)
"""
import base64
import hashlib
import hmac
import os
import secrets
import string

from cryptography.hazmat.primitives import hashes, padding
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

SERVICE_TYPE = '_FC9F5ED42C8A._tcp'
SERVICE_ID = bytes.fromhex('fc9f5e')          # SHA256("NearbySharing")[:3]
BLE_UUID = '0000fe2c-0000-1000-8000-00805f9b34fb'
BLE_PREFIX = bytes.fromhex('fc128e0142000000000000000000')


class ProtocolError(Exception):
    pass


# ------------------------------------------------------------------ protobuf, by hand

def _uvarint(n):
    if n < 0:
        n += 1 << 64
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _read_varint(data, i):
    shift = n = 0
    while True:
        if i >= len(data):
            raise ProtocolError('truncated varint')
        b = data[i]
        i += 1
        n |= (b & 0x7F) << shift
        if not b & 0x80:
            return n, i
        shift += 7
        if shift > 63:
            raise ProtocolError('varint too long')


def enc(*fields):
    """enc((field_number, value), ...): int/bool -> varint, bytes/str -> length-delimited,
    list -> repeated, None -> skipped."""
    out = bytearray()
    for num, v in fields:
        if v is None:
            continue
        for x in (v if isinstance(v, list) else [v]):
            if isinstance(x, bool):
                x = int(x)
            if isinstance(x, int):
                out += _uvarint(num << 3) + _uvarint(x)
            else:
                if isinstance(x, str):
                    x = x.encode()
                out += _uvarint(num << 3 | 2) + _uvarint(len(x)) + bytes(x)
    return bytes(out)


class Msg:
    """A decoded message: field number -> list of raw values (ints or bytes)."""

    def __init__(self, data):
        self.f = {}
        i = 0
        data = bytes(data)
        while i < len(data):
            key, i = _read_varint(data, i)
            num, wt = key >> 3, key & 7
            if wt == 0:
                v, i = _read_varint(data, i)
            elif wt == 2:
                ln, i = _read_varint(data, i)
                if i + ln > len(data):
                    raise ProtocolError('truncated field')
                v, i = data[i:i + ln], i + ln
            elif wt == 1:
                v, i = int.from_bytes(data[i:i + 8], 'little'), i + 8
            elif wt == 5:
                v, i = int.from_bytes(data[i:i + 4], 'little'), i + 4
            else:
                raise ProtocolError(f'wire type {wt}')
            self.f.setdefault(num, []).append(v)

    def int(self, n, default=0):
        v = self.f.get(n)
        if not v or not isinstance(v[-1], int):
            return default
        x = v[-1]
        return x - (1 << 64) if x >= 1 << 63 else x

    def bytes(self, n, default=b''):
        v = self.f.get(n)
        return v[-1] if v and isinstance(v[-1], bytes) else default

    def str(self, n, default=''):
        return self.bytes(n).decode('utf-8', 'replace') if n in self.f else default

    def msg(self, n):
        return Msg(self.bytes(n))

    def msgs(self, n):
        return [Msg(x) for x in self.f.get(n, []) if isinstance(x, bytes)]

    def has(self, n):
        return n in self.f


# ------------------------------------------------------------------ discovery records

def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b'=').decode()


def unb64u(s):
    return base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))


def new_endpoint_id():
    return ''.join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(4))


def service_name(endpoint_id):
    return b64u(b'\x23' + endpoint_id.encode() + SERVICE_ID + b'\0\0')


DEVICE_TYPES = {0: 'device', 1: 'phone', 2: 'tablet', 3: 'laptop', 4: 'car', 5: 'phone', 6: 'headset'}


def endpoint_info(name, device_type=3):
    raw = name.encode()[:120]
    return bytes([(device_type & 7) << 1]) + os.urandom(16) + bytes([len(raw)]) + raw


def parse_endpoint_info(b):
    """-> (name or None if hidden, device type)."""
    if len(b) < 17:
        return None, 0
    dtype = (b[0] >> 1) & 7
    hidden = (b[0] >> 4) & 1
    if hidden or len(b) < 18:
        return None, dtype
    ln = b[17]
    return b[18:18 + ln].decode('utf-8', 'replace'), dtype


def ble_service_data():
    return BLE_PREFIX + os.urandom(10)


# ------------------------------------------------------------------ crypto helpers

def hkdf(ikm, salt, info, length=32):
    return HKDF(algorithm=hashes.SHA256(), length=length, salt=salt, info=info).derive(ikm)


def _pub_proto(priv):
    nums = priv.public_key().public_numbers()

    def be(v):   # Java BigInteger style: a leading zero when the top bit is set
        b = v.to_bytes(32, 'big')
        return b'\0' + b if b[0] & 0x80 else b
    return enc((1, 1), (2, enc((1, be(nums.x)), (2, be(nums.y)))))   # GenericPublicKey{EC_P256, {x, y}}


def _pub_from_proto(b):
    g = Msg(b)
    if g.int(1) != 1:
        raise ProtocolError('not a P-256 key')
    k = g.msg(2)
    x = int.from_bytes(k.bytes(1), 'big')
    y = int.from_bytes(k.bytes(2), 'big')
    try:
        return ec.EllipticCurvePublicNumbers(x, y, ec.SECP256R1()).public_key()
    except ValueError as e:
        raise ProtocolError('bad public key') from e


def pin_code(auth):
    """4-digit code both screens show (Chromium's ToFourDigitString)."""
    h, mult = 0, 1
    for b in auth:
        sb = b - 256 if b > 127 else b
        h = (h + sb * mult) % 9973
        mult = (mult * 31) % 9973
    return f'{abs(h):04d}'


NEXT_PROTOCOL = 'AES_256_CBC-HMAC_SHA256'
P256_SHA512 = 100


class Ukey2:
    """UKEY2 handshake. Server: client_init() -> server_init bytes, client_finish(). Client: start(),
    server_init() -> client_finish bytes. Afterwards .auth (for the PIN) and .next_secret."""

    def __init__(self):
        self.priv = ec.generate_private_key(ec.SECP256R1())
        self.auth = self.next_secret = None

    def _derive(self, peer_pub, m1, m2):
        dhs = hashlib.sha256(self.priv.exchange(ec.ECDH(), peer_pub)).digest()
        self.auth = hkdf(dhs, b'UKEY2 v1 auth', m1 + m2)
        self.next_secret = hkdf(dhs, b'UKEY2 v1 next', m1 + m2)

    # server side
    def on_client_init(self, raw):
        m = Msg(raw)
        if m.int(1) != 2:
            raise ProtocolError('expected UKEY2 client init')
        ci = m.msg(2)
        if ci.int(1) != 1:
            raise ProtocolError('UKEY2 version')
        self._commitment = None
        for c in ci.msgs(3):
            if c.int(1) == P256_SHA512:
                self._commitment = c.bytes(2)
        if not self._commitment:
            raise ProtocolError('no P-256 commitment')
        if ci.str(4) != NEXT_PROTOCOL:
            raise ProtocolError(f'next protocol {ci.str(4)!r}')
        self._m1 = bytes(raw)
        si = enc((1, 1), (2, os.urandom(32)), (3, P256_SHA512), (4, _pub_proto(self.priv)))
        self._m2 = enc((1, 3), (2, si))
        return self._m2

    def on_client_finish(self, raw):
        if not hmac.compare_digest(hashlib.sha512(bytes(raw)).digest(), self._commitment):
            raise ProtocolError('UKEY2 commitment mismatch')
        m = Msg(raw)
        if m.int(1) != 4:
            raise ProtocolError('expected UKEY2 client finish')
        self._derive(_pub_from_proto(m.msg(2).bytes(1)), self._m1, self._m2)

    # client side
    def start(self):
        self._finish = enc((1, 4), (2, enc((1, _pub_proto(self.priv)))))
        commit = enc((1, P256_SHA512), (2, hashlib.sha512(self._finish).digest()))
        ci = enc((1, 1), (2, os.urandom(32)), (3, commit), (4, NEXT_PROTOCOL))
        self._m1 = enc((1, 2), (2, ci))
        return self._m1

    def on_server_init(self, raw):
        m = Msg(raw)
        if m.int(1) != 3:
            raise ProtocolError('expected UKEY2 server init')
        si = m.msg(2)
        if si.int(3) != P256_SHA512:
            raise ProtocolError('server chose another cipher')
        self._derive(_pub_from_proto(si.bytes(4)), self._m1, bytes(raw))
        return self._finish


D2D_SALT = hashlib.sha256(b'D2D').digest()
SM_SALT = hashlib.sha256(b'SecureMessage').digest()


class SecureChannel:
    """Encrypts/decrypts OfflineFrames after the handshake (SecureMessage + DeviceToDeviceMessage)."""

    def __init__(self, next_secret, server):
        client = hkdf(next_secret, D2D_SALT, b'client')
        srv = hkdf(next_secret, D2D_SALT, b'server')
        mine, theirs = (srv, client) if server else (client, srv)
        self.enc_key = hkdf(mine, SM_SALT, b'ENC:2')
        self.send_mac = hkdf(mine, SM_SALT, b'SIG:1')
        self.dec_key = hkdf(theirs, SM_SALT, b'ENC:2')
        self.recv_mac = hkdf(theirs, SM_SALT, b'SIG:1')
        self.send_seq = self.recv_seq = 0

    def seal(self, frame):
        self.send_seq += 1
        d2d = enc((1, frame), (2, self.send_seq))
        iv = os.urandom(16)
        p = padding.PKCS7(128).padder()
        e = Cipher(algorithms.AES(self.enc_key), modes.CBC(iv)).encryptor()
        body = e.update(p.update(d2d) + p.finalize()) + e.finalize()
        meta = enc((1, 13), (2, 1))                      # GcmMetadata{DEVICE_TO_DEVICE_MESSAGE, v1}
        header = enc((1, 1), (2, 2), (5, iv), (6, meta))  # HMAC_SHA256, AES_256_CBC
        hab = enc((1, header), (2, body))
        return enc((1, hab), (2, hmac.new(self.send_mac, hab, hashlib.sha256).digest()))

    def open(self, raw):
        sm = Msg(raw)
        hab = sm.bytes(1)
        if not hmac.compare_digest(hmac.new(self.recv_mac, hab, hashlib.sha256).digest(), sm.bytes(2)):
            raise ProtocolError('bad signature')
        m = Msg(hab)
        iv = m.msg(1).bytes(5)
        d = Cipher(algorithms.AES(self.dec_key), modes.CBC(iv)).decryptor()
        u = padding.PKCS7(128).unpadder()
        try:
            d2d = Msg(u.update(d.update(m.bytes(2)) + d.finalize()) + u.finalize())
        except ValueError as e:
            raise ProtocolError('could not decrypt') from e
        self.recv_seq += 1
        if d2d.int(2) != self.recv_seq:
            raise ProtocolError('out-of-order message')
        return d2d.bytes(1)


# ------------------------------------------------------------------ frames

# OfflineFrame V1 types
CONNECTION_REQUEST, CONNECTION_RESPONSE, PAYLOAD_TRANSFER, KEEP_ALIVE, DISCONNECTION = 1, 2, 3, 5, 6
# payload types / flags
BYTES, FILE = 1, 2
LAST_CHUNK = 1
# Sharing frame types
INTRODUCTION, RESPONSE, PAIRED_KEY_ENCRYPTION, PAIRED_KEY_RESULT, CANCEL = 1, 2, 3, 4, 6
ACCEPT, REJECT, NOT_ENOUGH_SPACE, UNSUPPORTED, TIMED_OUT = 1, 2, 3, 4, 5
WIFI_LAN = 5
OS_LINUX = 100


def offline(v1):
    return enc((1, 1), (2, v1))


def offline_v1(raw):
    """-> (type, V1Frame Msg)."""
    v1 = Msg(raw).msg(2)
    return v1.int(1), v1


def connection_request(endpoint_id, name, info):
    req = enc((1, endpoint_id), (2, name), (4, secrets.randbits(31)), (5, [WIFI_LAN]), (6, info),
              (8, 5000), (9, 30000))
    return offline(enc((1, CONNECTION_REQUEST), (2, req)))


def connection_response(accept=True):
    resp = enc((1, 0 if accept else 1), (3, 1 if accept else 2), (4, enc((1, OS_LINUX))))
    return offline(enc((1, CONNECTION_RESPONSE), (3, resp)))


def keep_alive(ack=False):
    return offline(enc((1, KEEP_ALIVE), (6, enc((1, ack)))))


def disconnection():
    return offline(enc((1, DISCONNECTION), (7, b'')))


def payload_chunk(pid, ptype, total, offset, body, last):
    header = enc((1, pid), (2, ptype), (3, total))
    chunk = enc((1, LAST_CHUNK if last else 0), (2, offset), (3, body))
    return offline(enc((1, PAYLOAD_TRANSFER), (4, enc((1, 1), (2, header), (3, chunk)))))


def sharing(v1):
    return enc((1, 1), (2, v1))


def paired_key_encryption():
    return sharing(enc((1, PAIRED_KEY_ENCRYPTION), (4, enc((1, os.urandom(72)), (2, os.urandom(6))))))


def paired_key_result():
    return sharing(enc((1, PAIRED_KEY_RESULT), (5, enc((1, 3)))))   # UNABLE


def response(status):
    return sharing(enc((1, RESPONSE), (3, enc((1, status)))))


def cancel():
    return sharing(enc((1, CANCEL)))


FILE_TYPES = {'image': 1, 'video': 2, 'audio': 4, 'application/vnd.android.package-archive': 3}


def introduction(files=(), texts=()):
    """files: [(payload_id, name, size, mime)], texts: [(payload_id, title, kind, size)]."""
    fm = [enc((1, n), (2, FILE_TYPES.get(m, FILE_TYPES.get(m.split('/')[0], 5))), (3, pid), (4, size), (5, m),
              (6, secrets.randbits(62))) for pid, n, size, m in files]
    tm = [enc((2, title), (3, kind), (4, pid), (5, size), (6, secrets.randbits(62))) for pid, title, kind, size in texts]
    return sharing(enc((1, INTRODUCTION), (2, enc((1, fm), (2, tm)))))


def parse_sharing(raw):
    """-> (type, V1 Msg) of a Sharing frame."""
    v1 = Msg(raw).msg(2)
    return v1.int(1), v1

"""dot-ui Quick Share: one TCP connection, as receiver (server) or sender (client)."""
import mimetypes
import os
import secrets
import shutil
import socket
import struct
import queue
import threading
import time
from pathlib import Path

import qsproto as P

CHUNK = 512 * 1024
MAX_FRAME = 8 * 1024 * 1024
KEEPALIVE_S = 10


def safe_name(name):
    name = os.path.basename(name.replace('\\', '/')).strip().lstrip('.') or 'file'
    return ''.join(c for c in name if c >= ' ' and c not in '/\0')[:200] or 'file'


def unique_path(folder, name):
    p = Path(folder) / name
    stem, suf, i = p.stem, p.suffix, 1
    while p.exists():
        p = Path(folder) / f'{stem} ({i}){suf}'
        i += 1
    return p


class Session:
    """Common part: framing, encryption, payload assembly, keep-alive."""

    def __init__(self, sock, log=print):
        self.sock = sock
        self.log = log
        self.chan = None
        self.lock = threading.Lock()
        self.closed = False
        self.bytes_payloads = {}         # id -> bytearray
        self.pin = None
        self.peer_name = None
        self.peer_type = 0

    # raw framing
    def _recv_exact(self, n):
        buf = bytearray()
        while len(buf) < n:
            part = self.sock.recv(n - len(buf))
            if not part:
                raise ConnectionError('connection closed')
            buf += part
        return bytes(buf)

    def read(self):
        (n,) = struct.unpack('>I', self._recv_exact(4))
        if n > MAX_FRAME:
            raise P.ProtocolError('frame too large')
        return self._recv_exact(n)

    def write(self, data):
        with self.lock:
            self.sock.sendall(struct.pack('>I', len(data)) + data)

    # encrypted offline frames
    def send_frame(self, frame):
        with self.lock:
            data = self.chan.seal(frame)
            self.sock.sendall(struct.pack('>I', len(data)) + data)

    def recv_frame(self):
        return P.offline_v1(self.chan.open(self.read()))

    def send_sharing(self, frame):
        pid = secrets.randbits(62)
        self.send_frame(P.payload_chunk(pid, P.BYTES, len(frame), 0, frame, False))
        self.send_frame(P.payload_chunk(pid, P.BYTES, len(frame), len(frame), b'', True))

    def _keepalive(self):
        while not self.closed:
            time.sleep(KEEPALIVE_S)
            if self.closed:
                break
            try:
                self.send_frame(P.keep_alive())
            except OSError:
                break

    def start_keepalive(self):
        threading.Thread(target=self._keepalive, daemon=True).start()

    def close(self, say_bye=True):
        if self.closed:
            return
        self.closed = True
        if say_bye and self.chan:
            try:
                self.send_frame(P.disconnection())
            except OSError:
                pass
        try:
            self.sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        self.sock.close()

    def next_event(self):
        """Reads frames until something for the sharing layer arrives.
        -> ('sharing', raw) | ('bytes', id, data) | ('file', header Msg, chunk Msg) | ('bye',)"""
        while True:
            t, v1 = self.recv_frame()
            if t == P.KEEP_ALIVE:
                if not v1.msg(6).int(1):
                    self.send_frame(P.keep_alive(ack=True))
                continue
            if t == P.DISCONNECTION:
                return ('bye',)
            if t != P.PAYLOAD_TRANSFER:
                continue
            pt = v1.msg(4)
            if pt.int(1) != 1:                     # only DATA packets carry payload
                continue
            h, c = pt.msg(2), pt.msg(3)
            pid = h.int(1)
            if h.int(2) == P.FILE:
                return ('file', h, c)
            buf = self.bytes_payloads.setdefault(pid, bytearray())
            body = c.bytes(3)
            if len(buf) + len(body) > MAX_FRAME:
                raise P.ProtocolError('bytes payload too large')
            buf += body
            if c.int(1) & P.LAST_CHUNK:
                data = bytes(self.bytes_payloads.pop(pid))
                return ('bytes', pid, data)


class Receiver(Session):
    """Server side. ask(sender, pin, files, texts) -> True/False decides; events go to on_event(dict)."""

    def __init__(self, sock, my_name, folder, ask, on_event, log=print):
        super().__init__(sock, log)
        self.my_name = my_name
        self.folder = Path(folder)
        self.ask = ask
        self.on_event = on_event
        self.gone = threading.Event()    # set when the phone hangs up or cancels
        self.events = queue.Queue()

    def run(self):
        try:
            self._run()
        except (OSError, ConnectionError, P.ProtocolError) as e:
            if not self.closed:
                self.log(f'receive ended: {e}')
                self.on_event({'ev': 'failed', 'from': self.peer_name, 'error': str(e)})
        finally:
            self._cleanup_partial()
            self.close()

    def _pump(self):
        """Reads the phone all the time, also while the person decides: keep-alives get their answer at
        once (a phone that hears nothing back hangs up), and a cancel or hang-up is noticed right away."""
        while True:
            try:
                ev = self.next_event()
            except Exception as e:      # noqa: BLE001 - handed to the main loop
                self.gone.set()
                self.events.put(('error', e))
                return
            if ev[0] == 'bye':
                self.gone.set()
            elif ev[0] == 'bytes':
                try:
                    if P.parse_sharing(ev[2])[0] == P.CANCEL:
                        self.gone.set()
                except Exception:       # noqa: BLE001 - text payloads are not sharing frames
                    pass
            self.events.put(ev)
            if ev[0] == 'bye':
                return

    def _next(self):
        ev = self.events.get()
        if ev[0] == 'error':
            raise ev[1]
        return ev

    def _run(self):
        self.files = {}
        t, v1 = P.offline_v1(self.read())
        if t != P.CONNECTION_REQUEST:
            raise P.ProtocolError('expected connection request')
        self.peer_name, self.peer_type = P.parse_endpoint_info(v1.msg(2).bytes(6))
        self.peer_name = self.peer_name or v1.msg(2).str(2) or 'Android device'
        uk = P.Ukey2()
        self.write(uk.on_client_init(self.read()))
        uk.on_client_finish(self.read())
        self.pin = P.pin_code(uk.auth)
        self.chan = P.SecureChannel(uk.next_secret, server=True)
        self.write(P.connection_response(True))   # the receiver answers first, then reads the sender's
        t, _ = P.offline_v1(self.read())
        if t != P.CONNECTION_RESPONSE:
            raise P.ProtocolError('expected connection response')
        self.start_keepalive()
        threading.Thread(target=self._pump, daemon=True).start()
        self.send_sharing(P.paired_key_encryption())
        texts = {}
        done = 0
        while True:
            ev = self._next()
            if ev[0] == 'bye':
                if self.files and done < len(self.files):
                    raise P.ProtocolError('sender stopped before the files arrived')
                return
            if ev[0] == 'bytes':
                _, pid, data = ev
                if pid in texts:
                    title, kind = texts.pop(pid)
                    self.on_event({'ev': 'text', 'from': self.peer_name, 'text': data.decode('utf-8', 'replace'),
                                   'kind': 'url' if kind == 2 else 'text'})
                    if not texts and not self.files:
                        self.close()
                        return
                    continue
                st, sv = P.parse_sharing(data)
                if st == P.PAIRED_KEY_ENCRYPTION:
                    self.send_sharing(P.paired_key_result())
                elif st == P.INTRODUCTION:
                    intro = sv.msg(2)
                    for f in intro.msgs(1):
                        self.files[f.int(3)] = {'name': safe_name(f.str(1)), 'size': max(0, f.int(4)),
                                                'mime': f.str(5, 'application/octet-stream')}
                    for t_ in intro.msgs(2):
                        texts[t_.int(4)] = (t_.str(2), t_.int(3))
                    if not self.files and not texts:
                        self.send_sharing(P.response(P.UNSUPPORTED))
                        raise P.ProtocolError('nothing this laptop can receive (Wi-Fi details or apps)')
                    total = sum(f['size'] for f in self.files.values())
                    self.folder.mkdir(parents=True, exist_ok=True)
                    if total and shutil.disk_usage(self.folder).free < total + 100 * 2 ** 20:
                        self.send_sharing(P.response(P.NOT_ENOUGH_SPACE))
                        raise P.ProtocolError('not enough free space')
                    ok = self.ask(self.peer_name, self.pin, [dict(f) for f in self.files.values()],
                                  [t[0] for t in texts.values()])
                    if self.gone.is_set():
                        raise P.ProtocolError('the phone cancelled')
                    self.send_sharing(P.response(P.ACCEPT if ok else P.REJECT))
                    if not ok:
                        self.on_event({'ev': 'declined', 'from': self.peer_name})
                        return
                    for pid, f in self.files.items():
                        f['path'] = unique_path(self.folder, f['name'])
                        f['tmp'] = f['path'].with_name('.' + f['path'].name + '.part')
                        f['fh'] = open(f['tmp'], 'wb')
                        f['got'] = 0
                    self.on_event({'ev': 'started', 'from': self.peer_name, 'files': len(self.files), 'bytes': total})
                    self._total, self._got = total, 0
                elif st == P.CANCEL:
                    raise P.ProtocolError('the sender cancelled')
            elif ev[0] == 'file':
                _, h, c = ev
                f = self.files.get(h.int(1))
                if not f or 'fh' not in f:
                    raise P.ProtocolError('unexpected file data')
                body = c.bytes(3)
                if c.int(2) != f['got'] or f['got'] + len(body) > max(f['size'], h.int(3)):
                    raise P.ProtocolError('file data out of order')
                f['fh'].write(body)
                f['got'] += len(body)
                self._got += len(body)
                self.on_event({'ev': 'progress', 'done': self._got, 'total': self._total})
                if c.int(1) & P.LAST_CHUNK:
                    f['fh'].close()
                    del f['fh']
                    os.replace(f['tmp'], f['path'])
                    done += 1
                    if done == len(self.files):
                        self.on_event({'ev': 'received', 'from': self.peer_name,
                                       'paths': [str(x['path']) for x in self.files.values()]})
                        if not texts:
                            self.close()
                            return

    def _cleanup_partial(self):
        for f in getattr(self, 'files', {}).values():
            if 'fh' in f:
                f['fh'].close()
                try:
                    os.unlink(f['tmp'])
                except OSError:
                    pass


class Sender(Session):
    """Client side: sends files to a phone that is visible. on_event(dict) for pin/progress/result."""

    def __init__(self, host, port, my_name, paths, on_event, log=print):
        super().__init__(socket.create_connection((host, port), timeout=15), log)
        self.sock.settimeout(120)
        self.my_name = my_name
        self.paths = [Path(p) for p in paths]
        self.on_event = on_event
        self.cancelled = False

    def run(self):
        try:
            self._run()
        except (OSError, ConnectionError, P.ProtocolError) as e:
            if not self.closed:
                self.on_event({'ev': 'failed', 'error': str(e)})
        finally:
            self.close()

    def _run(self):
        self.write(P.connection_request(P.new_endpoint_id(), self.my_name, P.endpoint_info(self.my_name)))
        uk = P.Ukey2()
        self.write(uk.start())
        self.write(uk.on_server_init(self.read()))
        self.pin = P.pin_code(uk.auth)
        self.on_event({'ev': 'pin', 'pin': self.pin})
        self.chan = P.SecureChannel(uk.next_secret, server=False)
        self.write(P.connection_response(True))
        t, v1 = P.offline_v1(self.read())
        if t != P.CONNECTION_RESPONSE or v1.msg(3).int(3, 1) != 1:
            raise P.ProtocolError('the phone refused the connection')
        self.start_keepalive()
        self.send_sharing(P.paired_key_encryption())
        files = []
        for p in self.paths:
            mime = mimetypes.guess_type(p.name)[0] or 'application/octet-stream'
            files.append((secrets.randbits(62), p.name, p.stat().st_size, mime, p))
        sent_intro = False
        while True:
            ev = self.next_event()
            if ev[0] == 'bye':
                raise P.ProtocolError('the phone disconnected')
            if ev[0] != 'bytes':
                continue
            st, sv = P.parse_sharing(ev[2])
            if st == P.PAIRED_KEY_ENCRYPTION:
                self.send_sharing(P.paired_key_result())
            elif st == P.PAIRED_KEY_RESULT and not sent_intro:
                sent_intro = True
                self.send_sharing(P.introduction([f[:4] for f in files]))
                self.on_event({'ev': 'waiting'})
            elif st == P.RESPONSE:
                status = sv.msg(3).int(1)
                if status != P.ACCEPT:
                    self.on_event({'ev': 'declined', 'status': status})
                    return
                self._send_files(files)
                self.on_event({'ev': 'sent', 'files': len(files)})
                return
            elif st == P.CANCEL:
                raise P.ProtocolError('the phone cancelled')

    def _send_files(self, files):
        total = sum(f[2] for f in files) or 1
        done = 0
        for pid, _name, size, _mime, path in files:
            with open(path, 'rb') as fh:
                off = 0
                while True:
                    if self.cancelled:
                        self.send_sharing(P.cancel())
                        raise P.ProtocolError('cancelled')
                    body = fh.read(CHUNK)
                    last = not body or off + len(body) >= size
                    if body:
                        self.send_frame(P.payload_chunk(pid, P.FILE, size, off, body, False))
                        off += len(body)
                        done += len(body)
                        self.on_event({'ev': 'progress', 'done': done, 'total': total})
                    if last:
                        self.send_frame(P.payload_chunk(pid, P.FILE, size, off, b'', True))
                        break
        # give the phone time to write the last chunk before we hang up
        time.sleep(1)

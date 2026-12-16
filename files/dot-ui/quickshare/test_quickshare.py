"""Loopback tests: dot-ui's sender talks to dot-ui's receiver over real TCP sockets."""
import os
import socket
import tempfile
import threading
import unittest
from pathlib import Path

import qsconn as C
import qsproto as P


def serve(folder, answer, events):
    srv = socket.socket()
    srv.bind(('127.0.0.1', 0))
    srv.listen(1)
    asked = {}

    def ask(name, pin, files, texts):
        asked.update(name=name, pin=pin, files=files, texts=texts)
        return answer

    def run():
        s, _ = srv.accept()
        C.Receiver(s, 'Test laptop', folder, ask, events.append, log=lambda m: None).run()
        srv.close()
    t = threading.Thread(target=run, daemon=True)
    t.start()
    return srv.getsockname()[1], t, asked


class Proto(unittest.TestCase):
    def test_varint_roundtrip_negative(self):
        m = P.Msg(P.enc((1, -5), (2, 2 ** 62), (3, 'héllo'), (4, [1, 2])))
        self.assertEqual(m.int(1), -5)
        self.assertEqual(m.int(2), 2 ** 62)
        self.assertEqual(m.str(3), 'héllo')
        self.assertEqual(m.f[4], [1, 2])

    def test_endpoint_info(self):
        info = P.endpoint_info("Someone's laptop")
        self.assertEqual(P.parse_endpoint_info(info), ("Someone's laptop", 3))
        self.assertEqual(len(P.unb64u(P.service_name('AB12'))), 10)
        self.assertEqual(len(P.ble_service_data()), 24)

    def test_ukey2_both_sides_agree(self):
        s, c = P.Ukey2(), P.Ukey2()
        fin = c.on_server_init(s.on_client_init(c.start()))
        s.on_client_finish(fin)
        self.assertEqual(s.auth, c.auth)
        self.assertEqual(s.next_secret, c.next_secret)
        self.assertRegex(P.pin_code(s.auth), r'^\d{4}$')

    def test_tampered_finish_rejected(self):
        s, c = P.Ukey2(), P.Ukey2()
        s.on_client_init(c.start())
        other = P.Ukey2()
        other.start()
        with self.assertRaises(P.ProtocolError):
            s.on_client_finish(other._finish)

    def test_secure_channel_and_tamper(self):
        secret = os.urandom(32)
        a, b = P.SecureChannel(secret, server=True), P.SecureChannel(secret, server=False)
        self.assertEqual(b.open(a.seal(b'hello')), b'hello')
        self.assertEqual(a.open(b.seal(b'back')), b'back')
        bad = bytearray(a.seal(b'x'))
        bad[-1] ^= 1
        with self.assertRaises(P.ProtocolError):
            b.open(bytes(bad))


class Transfer(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.src = Path(self.tmp.name) / 'src'
        self.dst = Path(self.tmp.name) / 'Downloads'
        self.src.mkdir()
        (self.src / 'photo.jpg').write_bytes(os.urandom(1_300_000))
        (self.src / 'notes.txt').write_text('hello from the laptop\n')
        (self.dst).mkdir()
        (self.dst / 'notes.txt').write_text('already here')

    def tearDown(self):
        self.tmp.cleanup()

    def send(self, answer):
        events, sevents = [], []
        port, t, asked = serve(self.dst, answer, events)
        s = C.Sender('127.0.0.1', port, 'Pixel (test)', [self.src / 'photo.jpg', self.src / 'notes.txt'], sevents.append)
        s.run()
        t.join(10)
        return events, sevents, asked, s

    def test_files_arrive_intact(self):
        events, sevents, asked, s = self.send(True)
        self.assertEqual(asked['name'], 'Pixel (test)')
        self.assertEqual(asked['pin'], s.pin)
        self.assertEqual(sorted(f['name'] for f in asked['files']), ['notes.txt', 'photo.jpg'])
        self.assertEqual((self.dst / 'photo.jpg').read_bytes(), (self.src / 'photo.jpg').read_bytes())
        self.assertEqual((self.dst / 'notes (1).txt').read_text(), 'hello from the laptop\n')   # never overwrites
        self.assertEqual((self.dst / 'notes.txt').read_text(), 'already here')
        self.assertIn('received', [e['ev'] for e in events])
        self.assertIn('sent', [e['ev'] for e in sevents])
        self.assertFalse(list(self.dst.glob('.*.part')))

    def test_decline(self):
        events, sevents, asked, _ = self.send(False)
        self.assertIn('declined', [e['ev'] for e in sevents])
        self.assertIn('declined', [e['ev'] for e in events])
        self.assertFalse((self.dst / 'photo.jpg').exists())

    def test_safe_names(self):
        self.assertEqual(C.safe_name('../../etc/passwd'), 'passwd')
        self.assertEqual(C.safe_name('.bashrc'), 'bashrc')
        self.assertEqual(C.safe_name(''), 'file')


if __name__ == '__main__':
    unittest.main(verbosity=2)

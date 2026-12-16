"""A small Model Context Protocol (MCP) implementation: JSON-RPC 2.0 over stdio, tools only.

Server side:  srv = Server('name'); @srv.tool('desc', {'arg': {'type': 'string'}}, ['arg']) def fn(arg): ...; srv.run()
Client side:  c = Client(['python3', 'server.py']); c.tools -> list; c.call('fn', {...}) -> text; c.close()

Speaks the standard protocol, so Ghost can also use MCP servers written by others (configured in
~/.config/dot-ui/mcp.json), and these servers work with other MCP clients.
"""
import json, os, subprocess, sys, threading, traceback

PROTOCOL = '2025-06-18'


class ToolError(Exception):
    """Raise inside a tool for a clean, user-facing error message."""


class Server:
    def __init__(self, name, version='1.0'):
        self.name, self.version, self._tools = name, version, {}

    def tool(self, desc, props=None, req=None, name=None):
        def deco(f):
            self._tools[name or f.__name__] = (f, {'name': name or f.__name__, 'description': desc, 'inputSchema':
                                                   {'type': 'object', 'properties': props or {}, 'required': req or []}})
            return f
        return deco

    def _send(self, msg):
        sys.stdout.write(json.dumps(msg, ensure_ascii=False) + '\n')
        sys.stdout.flush()

    def _handle(self, m):
        meth, mid, p = m.get('method'), m.get('id'), m.get('params') or {}
        if meth == 'initialize':
            return {'protocolVersion': p.get('protocolVersion') or PROTOCOL, 'capabilities': {'tools': {}},
                    'serverInfo': {'name': self.name, 'version': self.version}}
        if meth == 'tools/list':
            return {'tools': [t for _, t in self._tools.values()]}
        if meth == 'tools/call':
            f = self._tools.get(p.get('name'))
            if not f:
                return {'content': [{'type': 'text', 'text': f'Unknown tool {p.get("name")}'}], 'isError': True}
            try:
                out = f[0](**(p.get('arguments') or {}))
                return {'content': [{'type': 'text', 'text': str(out)}], 'isError': False}
            except ToolError as e:
                return {'content': [{'type': 'text', 'text': str(e)}], 'isError': True}
            except TypeError as e:
                return {'content': [{'type': 'text', 'text': f'Bad arguments: {e}'}], 'isError': True}
            except Exception as e:
                traceback.print_exc(file=sys.stderr)
                return {'content': [{'type': 'text', 'text': f'Failed: {type(e).__name__}: {e}'}], 'isError': True}
        if meth == 'ping':
            return {}
        raise LookupError(meth)

    def run(self):
        for line in sys.stdin:
            try:
                m = json.loads(line)
            except ValueError:
                continue
            if 'id' not in m:          # notifications (initialized, cancelled): nothing to answer
                continue
            try:
                self._send({'jsonrpc': '2.0', 'id': m['id'], 'result': self._handle(m)})
            except LookupError as e:
                self._send({'jsonrpc': '2.0', 'id': m['id'], 'error': {'code': -32601, 'message': f'Method not found: {e}'}})


class Client:
    """One MCP server process. Thread-safe calls; replies matched by id."""

    def __init__(self, argv, env=None, timeout=20):
        self.argv, self._id, self._wait, self._lock = argv, 0, {}, threading.Lock()
        self.proc = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=sys.stderr,
                                     text=True, bufsize=1, env={**os.environ, **(env or {})}, start_new_session=True)
        threading.Thread(target=self._reader, daemon=True).start()
        self.info = self.request('initialize', {'protocolVersion': PROTOCOL, 'capabilities': {},
                                                'clientInfo': {'name': 'ghost', 'version': '1.0'}}, timeout)
        self._notify('notifications/initialized')
        self.tools = self.request('tools/list', {}, timeout).get('tools', [])

    def _reader(self):
        for line in self.proc.stdout:
            try:
                m = json.loads(line)
            except ValueError:
                continue
            w = self._wait.get(m.get('id'))
            if w:
                w[1] = m
                w[0].set()

    def _write(self, msg):
        with self._lock:
            self.proc.stdin.write(json.dumps(msg) + '\n')
            self.proc.stdin.flush()

    def _notify(self, method, params=None):
        self._write({'jsonrpc': '2.0', 'method': method, **({'params': params} if params else {})})

    def request(self, method, params, timeout=60):
        with self._lock:
            self._id += 1
            rid = self._id
        ev = threading.Event()
        self._wait[rid] = [ev, None]
        self._write({'jsonrpc': '2.0', 'id': rid, 'method': method, 'params': params})
        if not ev.wait(timeout):
            self._wait.pop(rid, None)
            raise TimeoutError(f'{method} took over {timeout} s')
        m = self._wait.pop(rid)[1]
        if 'error' in m:
            raise RuntimeError(m['error'].get('message', 'error'))
        return m.get('result') or {}

    def call(self, name, args, timeout=60):
        r = self.request('tools/call', {'name': name, 'arguments': args}, timeout)
        text = '\n'.join(c.get('text', '') for c in r.get('content', []) if c.get('type') == 'text')
        return ('Error: ' if r.get('isError') else '') + (text or 'Done.')

    def close(self):
        try:
            self.proc.stdin.close()
            self.proc.wait(3)
        except Exception:
            try:
                self.proc.kill()
            except Exception:
                pass

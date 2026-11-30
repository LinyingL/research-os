"""Opt-in personal phone access, separate from the loopback-only desktop API.

The Android client pins this gateway's certificate and exchanges a short-lived
single-use pairing secret for a revocable device token. Only the small route
allowlist below is forwarded; the desktop session never leaves this process.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import http.client
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from collections import OrderedDict
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from researchos import __version__, paths, phone_network

DEFAULT_PORT = 7358
PROTOCOL_VERSION = 2
PAIR_SECONDS = 600
BODY_LIMIT = 256 * 1024
RESPONSE_LIMIT = 8 * 1024 * 1024
#: How long one socket operation of a connection may wait: the TLS handshake, one read of the request, one write of the answer. It is per
#: operation, not for the connection: a client that sends a byte every few seconds never trips it, which is what REQUEST_SECONDS is for.
STALL_SECONDS = 5
#: The wall-clock time one connection has for its TLS handshake and for reading the whole of its request (a body is at most BODY_LIMIT, and a phone can
#: be on a poor mobile link). When it has passed the connection is shut down, so its thread ends and its slot comes back. The clock stops once the
#: request has been read: the engine call that follows has its own 30 s (`Controller.forward`).
REQUEST_SECONDS = 30
#: How many of the gateway's sixteen slots one client address may hold at once, so that a stranger can never take all of them and a phone at another
#: address still gets in. The installed client (0.1.0) has at most two requests in flight, the two threads of the executor in ResearchOSPlugin.java
#: that every request goes through, and the gateway speaks one request per connection: eight cannot refuse it.
SLOTS_PER_ADDRESS = 8
_TOKEN = re.compile(r'[A-Za-z0-9_-]{32,128}\Z')
_ID = re.compile(r'[a-f0-9]{32}\Z')
_HASH = re.compile(r'[a-f0-9]{64}\Z')
GET_ROUTES = frozenset({
    '/api/projects', '/api/summary', '/api/workspace', '/api/workspace/document',
    '/api/workspace/research-record', '/api/workspace/research-records',
    '/api/workspace/exists', '/api/workspace/asset', '/api/agents', '/api/agents/models',
    '/api/agents/runs', '/api/results', '/api/citations', '/api/variables', '/api/variables/card', '/api/file',
    '/api/attempts', '/api/node', '/api/workspace/now', '/api/workspace/handback',
    '/api/workspace/handbacks', '/api/mobile/compat',
})
POST_ROUTES = frozenset({'/api/projects/switch', '/api/workspace/tasks', '/api/workspace/document',
                         '/api/workspace/research-record', '/api/agents/runs',
                         '/api/workspace/handback/opened', '/api/workspace/handback/confirm',
                         '/api/workspace/run/aside', '/api/attempts/initialize',
                         '/api/attempts/preview', '/api/attempts/write'})


def project_read(path: str) -> bool:
    return allowed('GET', path) and path not in {'/api/projects', '/api/agents', '/api/agents/models', '/api/mobile/compat'}


class MobileError(Exception):
    def __init__(self, message: str, status: int = 409):
        super().__init__(message)
        self.status = status


def _stamp() -> str:
    return datetime.now(timezone.utc).isoformat()


def allowed(method: str, target: str) -> bool:
    # Only ASCII goes on the wire (the client percent-encodes); a request line with other characters would not be sent on by http.client.
    if len(target) > 8192 or not target.isascii() or any(ord(c) < 32 for c in target):
        return False
    url = urlsplit(target)
    if url.scheme or url.netloc or url.fragment or not url.path.startswith('/api/'):
        return False
    if method == 'GET':
        return url.path in GET_ROUTES or bool(re.fullmatch(r'/api/agents/runs/r-[A-Za-z0-9-]+', url.path))
    return method == 'POST' and (url.path in POST_ROUTES or bool(
        re.fullmatch(r'/api/agents/runs/r-[A-Za-z0-9-]+/(reply|stop)', url.path)))


class DeviceStore:
    def __init__(self, directory: Path | None = None):
        self.directory = directory or paths.researchos_home() / 'mobile'

    def _path(self, name: str) -> Path:
        path = self.directory / name
        if self.directory.is_symlink() or path.is_symlink():
            raise MobileError('The mobile settings must not be symbolic links')
        return path

    def load(self) -> dict[str, Any]:
        try:
            raw = self._path('devices.json').read_bytes()
            if len(raw) > 64 * 1024:
                raise ValueError('too large')
            value = json.loads(raw)
            if not isinstance(value, dict) or value.get('version') != 1 or not isinstance(value.get('devices'), list):
                raise ValueError('unknown format')
            if len(value['devices']) > 16:
                raise ValueError('too many devices')
            for device in value['devices']:
                if (not isinstance(device, dict) or not isinstance(device.get('id'), str)
                        or not _ID.fullmatch(device['id']) or not isinstance(device.get('hash'), str)
                        or not _HASH.fullmatch(device['hash']) or not isinstance(device.get('name'), str)):
                    raise ValueError('invalid device')
            return value
        except FileNotFoundError:
            return {'version': 1, 'enabled': False, 'listen': '0.0.0.0', 'port': DEFAULT_PORT, 'devices': []}
        except (OSError, ValueError, UnicodeError) as exc:
            raise MobileError('Cannot read the phone settings; existing devices were left unchanged') from exc

    def save(self, value: dict[str, Any]) -> None:
        target = self._path('devices.json')
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.directory.chmod(0o700)
        fd, name = tempfile.mkstemp(dir=self.directory, prefix='.devices-')
        try:
            with os.fdopen(fd, 'wb') as output:
                output.write((json.dumps(value, ensure_ascii=False, indent=2) + '\n').encode())
                output.flush()
                os.fsync(output.fileno())
            os.replace(name, target)
        finally:
            if os.path.exists(name):
                os.unlink(name)

    def certificate(self) -> tuple[Path, Path, str]:
        cert, key = self._path('certificate.pem'), self._path('private-key.pem')
        if not cert.exists() and not key.exists():
            executable = shutil.which('openssl')
            if not executable:
                raise MobileError('OpenSSL is required to create the encrypted phone connection')
            self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
            self.directory.chmod(0o700)
            with tempfile.TemporaryDirectory(dir=self.directory) as temporary:
                staged = Path(temporary)
                result = subprocess.run([executable, 'req', '-x509', '-newkey', 'rsa:3072', '-sha256',
                    '-nodes', '-days', '3650', '-subj', '/CN=Research OS Mobile',
                    '-keyout', str(staged / 'key'), '-out', str(staged / 'cert')],
                    capture_output=True, timeout=30, check=False)
                if result.returncode:
                    raise MobileError('Cannot create the encrypted phone connection')
                for source, destination in ((staged / 'key', key), (staged / 'cert', cert)):
                    source.chmod(0o600)
                    os.replace(source, destination)
        if not cert.is_file() or not key.is_file():
            raise MobileError('The phone certificate or private key is missing')
        cert.chmod(0o600)
        key.chmod(0o600)
        der = ssl.PEM_cert_to_DER_cert(cert.read_text('ascii'))
        return cert, key, hashlib.sha256(der).hexdigest()


class Controller:
    def __init__(self, engine_port: int, session: str | None, directory: Path | None = None):
        self.engine_port, self.session = engine_port, session
        self.store = DeviceStore(directory)
        self.lock = threading.RLock()
        self.httpd: Gateway | None = None
        self.thread: threading.Thread | None = None
        self.fingerprint: str | None = None
        self.challenge: tuple[str, float] | None = None
        self.failures: OrderedDict[str, list[float]] = OrderedDict()
        self.error: str | None = None
        self.addresses = ['127.0.0.1']

    def status(self) -> dict[str, Any]:
        remote = phone_network.status()
        with self.lock:
            state = self.store.load()
            devices = [{key: device.get(key) for key in ('id', 'name', 'created')} for device in state['devices']]
            return {'running': self.httpd is not None, 'port': self.httpd.server_address[1] if self.httpd else state.get('port', DEFAULT_PORT),
                    'listen': state.get('listen'), 'devices': devices, 'error': self.error, 'addresses': self.addresses,
                    'remote': remote}

    def start(self, listen: str = '0.0.0.0', port: int = DEFAULT_PORT) -> dict[str, Any]:
        try:
            address = ipaddress.ip_address(listen)
            if address.version != 4 or (not address.is_private and not address.is_unspecified
                    and address not in ipaddress.ip_network('100.64.0.0/10')):
                raise ValueError()
            if type(port) is not int or not 0 <= port <= 65535:
                raise ValueError()
        except (ValueError, TypeError) as exc:
            raise MobileError('Choose a local or private IPv4 address and a valid port', 400) from exc
        with self.lock:
            if self.httpd is not None:
                return self.status()
            cert, key, fingerprint = self.store.certificate()
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.minimum_version = ssl.TLSVersion.TLSv1_2
            context.load_cert_chain(cert, key)
            httpd = Gateway((listen, port), self, context)
            state = self.store.load()
            state.update(enabled=True, listen=listen, port=port)
            try:
                self.store.save(state)
            except BaseException:
                httpd.server_close()
                raise
            self.httpd, self.fingerprint, self.error = httpd, fingerprint, None
            try:
                with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
                    route.connect(('192.0.2.1', 9))  # Resolve a route locally; no application data is sent.
                    local = route.getsockname()[0]
                self.addresses = [local, '127.0.0.1'] if local != '127.0.0.1' else [local]
            except OSError:
                self.addresses = ['127.0.0.1']
            self.thread = threading.Thread(target=httpd.serve_forever, name='researchos-mobile', daemon=True)
            self.thread.start()
            return self.status()

    def resume(self) -> None:
        try:
            state = self.store.load()
            if state.get('enabled'):
                self.start(state.get('listen', '0.0.0.0'), state.get('port', DEFAULT_PORT))
        except (MobileError, OSError, ssl.SSLError) as exc:
            self.error = str(exc)

    def stop(self, *, disable: bool = True) -> dict[str, Any]:
        with self.lock:
            if disable:
                state = self.store.load()
                state['enabled'] = False
                self.store.save(state)
            httpd, thread = self.httpd, self.thread
            self.httpd = self.thread = self.challenge = None
        if httpd:
            httpd.shutdown()
            httpd.server_close()
        if thread:
            thread.join(timeout=5)
        return self.status()

    def pairing(self, host: str) -> dict[str, Any]:
        # An advertised host only forms a connection code; it never controls the
        # forwarding destination, which is always this engine's loopback port.
        if (not isinstance(host, str) or len(host) > 253 or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.-]*', host)
                or '..' in host or host.endswith('.')):
            raise MobileError('Enter the Mac address without a scheme, port or path', 400)
        with self.lock:
            if self.httpd is None:
                raise MobileError('Enable phone access first')
            secret = secrets.token_urlsafe(24)
            self.challenge = hashlib.sha256(secret.encode()).hexdigest(), time.monotonic() + PAIR_SECONDS
            value = {'v': 1, 'server': f'https://{host}:{self.httpd.server_address[1]}',
                     'fingerprint': self.fingerprint, 'code': secret}
            encoded = base64.urlsafe_b64encode(json.dumps(value, separators=(',', ':')).encode()).decode().rstrip('=')
            return {'connection_code': 'researchos://pair/' + encoded, 'expires_in': PAIR_SECONDS, 'server': value['server']}

    def pair(self, value: Any, peer: str) -> dict[str, Any]:
        with self.lock:
            now = time.monotonic()
            for key in list(self.failures):
                self.failures[key] = [stamp for stamp in self.failures[key] if stamp > now - 60]
                if not self.failures[key]:
                    del self.failures[key]
            attempts = self.failures.setdefault(peer, [])
            if len(attempts) >= 5 or sum(map(len, self.failures.values())) >= 30:
                raise MobileError('Too many pairing attempts; wait a minute', 429)
            if len(self.failures) > 128:
                self.failures.popitem(last=False)
            attempts.append(now)
            code = value.get('code') if isinstance(value, dict) else None
            name = value.get('name') if isinstance(value, dict) else None
            if (not isinstance(code, str) or not _TOKEN.fullmatch(code) or not isinstance(name, str)
                    or not name.strip() or len(name) > 80 or any(ord(c) < 32 for c in name)
                    or self.challenge is None or self.challenge[1] < now
                    or not hmac.compare_digest(hashlib.sha256(code.encode()).hexdigest(), self.challenge[0])):
                raise MobileError('The connection code is invalid or expired', 401)
            state = self.store.load()
            if len(state['devices']) >= 16:
                raise MobileError('Remove an old phone before pairing another')
            token, device_id = secrets.token_urlsafe(32), secrets.token_hex(16)
            state['devices'].append({'id': device_id, 'name': name.strip(), 'created': _stamp(),
                                     'hash': hashlib.sha256(token.encode()).hexdigest()})
            self.store.save(state)
            self.challenge = None
            return {'device_id': device_id, 'token': token, 'name': socket.gethostname(), 'version': 1}

    def authenticated(self, header: str | None) -> bool:
        if not header or not header.startswith('Bearer ') or not _TOKEN.fullmatch(header[7:]):
            return False
        digest = hashlib.sha256(header[7:].encode()).hexdigest()
        with self.lock:
            return any(hmac.compare_digest(digest, device['hash']) for device in self.store.load()['devices'])

    def revoke(self, device_id: str) -> dict[str, Any]:
        if not isinstance(device_id, str) or not _ID.fullmatch(device_id):
            raise MobileError('Choose an existing phone', 400)
        with self.lock:
            state = self.store.load()
            state['devices'] = [device for device in state['devices'] if device['id'] != device_id]
            self.store.save(state)
        return self.status()

    def forward(self, method: str, target: str, body: bytes, language: str) -> tuple[int, str, bytes]:
        if method == 'GET' and urlsplit(target).path == '/api/mobile/compat':
            value = {'protocol': PROTOCOL_VERSION, 'engine_version': __version__,
                     'features': ['attempts', 'handbacks', 'now', 'task_links']}
            return 200, 'application/json; charset=utf-8', json.dumps(value).encode()
        headers = {'Host': f'127.0.0.1:{self.engine_port}', 'Content-Type': 'application/json',
                   'X-ResearchOS-Lang': 'en' if language == 'en' else 'zh'}
        if self.session:
            headers['X-ResearchOS-Session'] = self.session
        connection = http.client.HTTPConnection('127.0.0.1', self.engine_port, timeout=30)
        try:
            connection.request(method, target, body=body if method == 'POST' else None, headers=headers)
            response = connection.getresponse()
            raw = response.read(RESPONSE_LIMIT + 1)
            if len(raw) > RESPONSE_LIMIT:
                raise MobileError('This file is too large to preview on the phone', 413)
            content_type = response.getheader('Content-Type', 'application/json')
            if not (content_type.startswith('application/json') or content_type.startswith('image/')):
                raise MobileError('This response cannot be opened on the phone', 415)
            return response.status, content_type, raw
        except (OSError, http.client.HTTPException) as exc:
            raise MobileError('The Research OS engine is unavailable', 503) from exc
        finally:
            connection.close()


class _Deadline:
    """The clock of REQUEST_SECONDS on one connection. When it runs out the connection is shut down, so whatever its thread waits on ends. After `cancel`
    it never touches the socket again (a closed socket's number may be another connection's by then); a shutdown that has begun finishes first."""

    def __init__(self, request):
        self.request, self.lock, self.live = request, threading.Lock(), True
        self.timer = threading.Timer(REQUEST_SECONDS, self._expire)
        self.timer.daemon = True
        self.timer.start()

    def _expire(self):
        with self.lock:
            if self.live:
                try:
                    socket.socket.shutdown(self.request, socket.SHUT_RDWR)   # the plain socket's: the SSL socket's own also drops its SSL state, under the reader
                except OSError:
                    pass

    def cancel(self):
        with self.lock:
            self.live = False
        self.timer.cancel()


class Gateway(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address: tuple[str, int], controller: Controller, context: ssl.SSLContext):
        self.controller, self.context = controller, context
        self.slots = threading.BoundedSemaphore(16)
        self.held: dict[str, int] = {}   # the slots each client address holds now; `books` makes the count and the take one step
        self.books = threading.Lock()
        self.deadlines: dict[Any, _Deadline] = {}   # the clock of each connection that is being read, by its socket
        super().__init__(address, Handler)

    def get_request(self):
        raw, peer = super().get_request()
        raw.settimeout(STALL_SECONDS)
        try:
            # No handshake here: this thread accepts every connection, and a client that stalls in the handshake (a scanner, a phone whose
            # radio dropped) would hold all the later ones for as long as it likes. `process_request_thread` does it, in the client's own.
            return self.context.wrap_socket(raw, server_side=True, do_handshake_on_connect=False), peer
        except BaseException:
            raw.close()
            raise

    def _take(self, address: str) -> bool:
        with self.books:
            if self.held.get(address, 0) >= SLOTS_PER_ADDRESS or not self.slots.acquire(blocking=False):
                return False
            self.held[address] = self.held.get(address, 0) + 1
            return True

    def _give(self, address: str) -> None:
        with self.books:
            if self.held.get(address, 0) > 1:
                self.held[address] -= 1
            else:
                self.held.pop(address, None)
            self.slots.release()

    def process_request(self, request, client_address):
        address = client_address[0]
        if not self._take(address):   # all sixteen are in use, or this address already holds its eight: closed at once, the others are not touched
            request.close()
            return
        try:
            self.deadlines[request] = _Deadline(request)
            super().process_request(request, client_address)
        except BaseException:   # no clock or no thread to serve it: the caller shuts the socket down (and with it the clock)
            self._give(address)
            raise

    def process_request_thread(self, request, client_address):
        try:
            try:
                # Each wait of the handshake is under the socket's timeout (get_request), STALL_SECONDS; the whole of it, and of the request that
                # follows, is under the connection's clock, REQUEST_SECONDS: a client that sends a byte every few seconds is let go when it runs out.
                request.do_handshake()
            except Exception:   # it did not begin TLS, or stopped, or is not what it says: nothing to answer, nothing to log
                self.shutdown_request(request)
                return
            super().process_request_thread(request, client_address)
        finally:
            self._give(client_address[0])

    def stop_clock(self, request):
        """Called when the request is all in (the engine call that follows has its own time) and from `shutdown_request`; twice is harmless."""
        deadline = self.deadlines.pop(request, None)
        if deadline:
            deadline.cancel()

    def shutdown_request(self, request):
        self.stop_clock(request)   # the clock goes before the socket does, whichever way the connection ends
        super().shutdown_request(request)

    def handle_error(self, request, client_address):
        # A peer that went away (reset, closed, timed out, sent what is not TLS) is its own doing, and a stranger could fill the log with it as fast as
        # it can connect. Any other exception is ours and is printed as before; a traceback names code, not the headers of the request, so no secret.
        if isinstance(sys.exc_info()[1], (OSError, ssl.SSLError)):
            return
        super().handle_error(request, client_address)


class Handler(BaseHTTPRequestHandler):
    server: Gateway
    server_version = 'ResearchOS-Mobile/1'

    def log_message(self, *_args):
        pass  # Pairing credentials and authorization headers never enter logs.

    def _send(self, status: int, content_type: str, body: bytes):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(body)

    def _json(self, status: int, value: Any):
        self._send(status, 'application/json; charset=utf-8', json.dumps(value, ensure_ascii=False).encode())

    def _request(self, method: str):
        try:
            if self.headers.get('Origin') is not None or len(self.path) > 8192:
                raise MobileError('Use the paired Research OS app', 403)
            pairing = method == 'POST' and self.path == '/pair'
            controller = self.server.controller
            if not pairing and not controller.authenticated(self.headers.get('Authorization')):
                raise MobileError('Pair this phone again; its access is unavailable', 401)
            if not pairing and not allowed(method, self.path):
                raise MobileError('This action is not available on the phone', 403)
            body = b''
            if method == 'POST':
                length = self.headers.get('Content-Length', '')
                # `isdigit` is true of a superscript two and `int` refuses it (also of thousands of digits): ASCII digits, and no more than nine
                if (not (length.isascii() and length.isdigit()) or len(length) > 9 or int(length) > (4096 if pairing else BODY_LIMIT)
                        or self.headers.get('Transfer-Encoding')):
                    raise MobileError('The request body is invalid or too large', 413)
                body = self.rfile.read(int(length))
                if len(body) != int(length):
                    raise MobileError('The request body is incomplete', 400)
                try:
                    value = json.loads(body)
                    if not isinstance(value, dict):
                        raise ValueError()
                except (ValueError, UnicodeError, RecursionError) as exc:
                    raise MobileError('The request must be a JSON object', 400) from exc
            self.server.stop_clock(self.request)   # the whole request is in; the engine call that follows has its own 30 s
            if pairing:
                self._json(200, controller.pair(value, self.client_address[0]))
            else:
                status, media, raw = controller.forward(method, self.path, body, self.headers.get('X-ResearchOS-Lang', 'zh'))
                self._send(status, media, raw)
        except MobileError as exc:
            self._fail(exc.status, str(exc))
        except ValueError:   # a request the checks above did not foresee (UnicodeError is one): it is not the phone's to crash the thread
            self._fail(400, 'The request could not be read')
        except (OSError, ssl.SSLError):
            self.close_connection = True

    def _fail(self, status: int, message: str):
        try:
            self._json(status, {'message': message, 'state': 'mobile_access'})
        except (OSError, ssl.SSLError):   # the peer is gone before it is told
            self.close_connection = True

    def do_GET(self):  # noqa: N802
        self._request('GET')

    def do_POST(self):  # noqa: N802
        self._request('POST')

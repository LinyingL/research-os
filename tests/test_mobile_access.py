"""A phone uses a pinned TLS gateway and a revocable token, never the desktop session."""
import base64
import hashlib
import http.client
import json
import re
import shutil
import socket
import socketserver
import ssl
import stat
import struct
import threading
import time
from pathlib import Path

import pytest

from researchos import mobile, project, workspace
from attempt_seed import seed_attempt
from researchos.webapp import registry, server


@pytest.fixture(autouse=True)
def isolated_tailscale(monkeypatch):
    monkeypatch.setattr(mobile.phone_network, 'status', lambda **kwargs: {
        'installed': False, 'connected': False, 'state': 'not_installed', 'address': None})


@pytest.fixture
def phone(tmp_path):
    if not shutil.which('openssl'):
        pytest.skip('OpenSSL is required for the real TLS listener')
    root = tmp_path / 'project'
    root.mkdir()
    project.init_project(root)
    seed_attempt(root)
    registry.register(root)
    engine = server.build_server(root, 0, session='desktop-session-never-forwarded-to-phone')
    thread = threading.Thread(target=engine.serve_forever, daemon=True)
    thread.start()
    controller = engine.mobile
    controller.start('127.0.0.1', 0)
    yield root, engine, controller
    engine.shutdown()
    engine.server_close()
    thread.join(timeout=5)


def _code(controller):
    code = controller.pairing('127.0.0.1')['connection_code'].split('/')[-1]
    return json.loads(base64.urlsafe_b64decode(code + '=' * (-len(code) % 4)))


def _call(controller, method, path, value=None, token=None, origin=None):
    # The fixture accepts the self-signed certificate only after checking its exact pin.
    connection = http.client.HTTPSConnection('127.0.0.1', controller.status()['port'],
        context=ssl._create_unverified_context(), timeout=10)
    connection.connect()
    assert hashlib.sha256(connection.sock.getpeercert(binary_form=True)).hexdigest() == controller.fingerprint
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if origin:
        headers['Origin'] = origin
    connection.request(method, path, json.dumps(value).encode() if value is not None else None, headers)
    response = connection.getresponse()
    body = response.read()
    connection.close()
    return response.status, json.loads(body)


def _pair(controller):
    code = _code(controller)
    status, answer = _call(controller, 'POST', '/pair', {'code': code['code'], 'name': 'Test Android'})
    assert status == 200
    return code, answer


@pytest.mark.parametrize('connected', [True, False])
def test_remote_pairing_uses_live_tailnet_address_without_lan_fallback(phone, monkeypatch, connected):
    _, engine, controller = phone
    monkeypatch.setattr(mobile.phone_network, 'status', lambda **kwargs: {
        'installed': True, 'connected': connected, 'state': 'connected' if connected else 'stopped',
        'address': '100.80.90.10' if connected else None})
    connection = http.client.HTTPConnection('127.0.0.1', engine.server_address[1], timeout=5)
    try:
        connection.request('POST', '/api/mobile/pair', json.dumps({'mode': 'remote', 'host': '192.168.1.2'}),
            {'Content-Type': 'application/json', 'X-ResearchOS-Session': 'desktop-session-never-forwarded-to-phone'})
        response = connection.getresponse()
        data = json.loads(response.read())
        if connected:
            assert response.status == 200
            encoded = data['connection_code'].rsplit('/', 1)[1]
            config = json.loads(base64.urlsafe_b64decode(encoded + '=' * (-len(encoded) % 4)))
            assert config['server'] == f'https://100.80.90.10:{controller.status()["port"]}'
        else:
            assert response.status == 409
            assert controller.challenge is None
    finally:
        connection.close()


def test_project_list_does_not_wait_for_a_stalled_folder(tmp_path, monkeypatch):
    import time
    entry = {'id': None, 'path': str(tmp_path / 'waiting'), 'label': 'Waiting folder'}
    release, finished = threading.Event(), threading.Event()
    calls = []
    def probe(value):
        calls.append(value)
        release.wait(5)
        finished.set()
        return {'available': True, 'initialized': True, 'missing': False}
    monkeypatch.setattr(server.project_registry, 'load', lambda: [entry])
    monkeypatch.setattr(server, 'entry_state', probe)
    try:
        started = time.monotonic()
        payload = server.projects_payload(tmp_path)
        assert time.monotonic() - started < 1
        assert payload['projects'][0]['checking'] is True
        assert payload['projects'][0]['missing'] is False
        release.set()
        assert finished.wait(1)
        assert server.projects_payload(tmp_path)['projects'][0]['available'] is True
        assert len(calls) == 1
    finally:
        release.set()


def test_concurrent_project_polls_share_the_pending_folder_check(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    entry = {'id': None, 'path': str(tmp_path / 'pending'), 'label': 'Pending folder'}
    release = threading.Event()
    calls = []
    def probe(value):
        calls.append(value)
        release.wait(5)
        return {'available': True, 'initialized': True, 'missing': False}
    monkeypatch.setattr(server.project_registry, 'load', lambda: [entry])
    monkeypatch.setattr(server, 'entry_state', probe)
    try:
        with ThreadPoolExecutor(max_workers=12) as readers:
            payloads = list(readers.map(lambda _: server.projects_payload(tmp_path), range(12)))
        assert all(payload['projects'][0]['checking'] for payload in payloads)
        assert len(calls) == 1
    finally:
        release.set()


def test_status_read_does_not_initialize_phone_access(tmp_path):
    controller = mobile.Controller(7357, 'local-session', tmp_path / 'mobile')
    assert controller.status()['running'] is False
    assert controller.status()['devices'] == []
    assert not (tmp_path / 'mobile').exists()


def test_real_tls_pairing_authentication_and_revoke(phone):
    root, engine, controller = phone
    assert _call(controller, 'GET', '/api/workspace')[0] == 401
    code, paired = _pair(controller)
    status, data = _call(controller, 'GET', '/api/workspace', token=paired['token'])
    assert status == 200 and data['project'] == str(root)
    # A connection code can be redeemed only once, even with the same phone name.
    assert _call(controller, 'POST', '/pair', {'code': code['code'], 'name': 'Test Android'})[0] == 401
    raw = controller.store._path('devices.json').read_text()
    assert paired['token'] not in raw and code['code'] not in raw and engine.session not in raw
    assert 'hash' not in json.dumps(controller.status())
    assert stat.S_IMODE(controller.store._path('devices.json').stat().st_mode) == 0o600
    controller.revoke(paired['device_id'])
    assert _call(controller, 'GET', '/api/workspace', token=paired['token'])[0] == 401


def test_pairing_expiry_replacement_and_attempt_limit(tmp_path, monkeypatch):
    controller = mobile.Controller(7357, 'local', tmp_path / 'mobile')
    # Pairing validation itself needs no listening socket or certificate.
    now = [100.0]
    monkeypatch.setattr(mobile.time, 'monotonic', lambda: now[0])
    secret = 'a' * 32
    controller.challenge = hashlib.sha256(secret.encode()).hexdigest(), 110
    now[0] = 111
    with pytest.raises(mobile.MobileError, match='expired'):
        controller.pair({'code': secret, 'name': 'Phone'}, 'peer')
    for _ in range(4):
        with pytest.raises(mobile.MobileError):
            controller.pair({'code': 'invalid', 'name': 'Phone'}, 'peer')
    with pytest.raises(mobile.MobileError) as refusal:
        controller.pair({'code': secret, 'name': 'Phone'}, 'peer')
    assert refusal.value.status == 429
    now[0] += 61
    controller.challenge = hashlib.sha256(secret.encode()).hexdigest(), now[0] + 100
    assert controller.pair({'code': secret, 'name': 'Phone'}, 'peer')['token']


@pytest.mark.parametrize('method,path', [
    ('POST', '/api/shutdown'), ('POST', '/api/open'), ('POST', '/api/settings/agents'),
    ('POST', '/api/mobile/start'), ('POST', '/api/projects/create'), ('GET', '/api/settings/llm'),
    ('GET', 'http://example.com/api/workspace'), ('GET', '//example.com/api/workspace'),
    ('GET', '/api/agents/runs/r-id/revert-plan'), ('POST', '/api/agents/runs/r-id/revert'),
])
def test_remote_route_scope_is_explicit(method, path):
    assert not mobile.allowed(method, path)


def test_phone_saves_real_task_and_stale_revision_keeps_existing_task(phone):
    root, engine, controller = phone
    _, paired = _pair(controller)
    body = {'project': str(root), 'revision': None, 'tasks': [
        {'id': 'phone-task', 'text': 'Compare observations', 'owner': 'agent:codex:gpt-6.1-sol', 'attempt': 'attempt:research/attempts.md#1'}]}
    status, saved = _call(controller, 'POST', '/api/workspace/tasks', body, paired['token'])
    assert status == 200
    assert saved['tasks'][0]['text'] == 'Compare observations'
    body['tasks'][0]['text'] = 'A stale edit'
    assert _call(controller, 'POST', '/api/workspace/tasks', body, paired['token'])[0] == 409
    assert workspace.read_tasks(root)[0][0]['text'] == 'Compare observations'
    assert _call(controller, 'GET', '/api/workspace', token=paired['token'], origin='https://example.com')[0] == 403
    assert _call(controller, 'POST', '/api/shutdown', {}, paired['token'])[0] == 403
    assert _call(controller, 'GET', '/api/workspace/document?path=../outside.md', token=paired['token'])[0] in (400, 409)


def test_wrong_project_start_and_effort_forwarding(phone, monkeypatch):
    root, engine, controller = phone
    _, paired = _pair(controller)
    seen = []
    monkeypatch.setattr(engine.agents, 'start', lambda *args, **kwargs: seen.append((args, kwargs)) or {'id': 'r-test', 'state': 'preparing'})
    assert _call(controller, 'POST', '/api/agents/runs', {'project': '/another', 'task': 'x'}, paired['token'])[0] == 409
    assert seen == []
    status, started = _call(controller, 'POST', '/api/agents/runs', {
        'project': str(root), 'task': 'x', 'reasoning_effort': 'high'}, paired['token'])
    assert status == 200 and started['id'] == 'r-test'
    assert seen[0][1]['reasoning_effort'] == 'high'


def test_device_store_fails_closed_without_overwriting_damage(tmp_path):
    store = mobile.DeviceStore(tmp_path / 'mobile')
    store.directory.mkdir()
    store._path('devices.json').write_text('{broken')
    controller = mobile.Controller(7357, 'local', store.directory)
    with pytest.raises(mobile.MobileError):
        controller.authenticated('Bearer ' + 'a' * 43)
    assert store._path('devices.json').read_text() == '{broken'


def test_local_phone_control_still_requires_session_and_origin(phone):
    _, engine, controller = phone
    connection = http.client.HTTPConnection('127.0.0.1', engine.server_address[1], timeout=10)
    for headers in ({'Content-Type': 'application/json'},
                    {'Content-Type': 'application/json', 'X-ResearchOS-Session': engine.session, 'Origin': 'https://example.com'}):
        connection.request('POST', '/api/mobile/stop', b'{}', headers)
        answer = connection.getresponse()
        assert answer.status == 403
        answer.read()
    assert controller.status()['running'] is True
    connection.close()


def test_stop_and_resume_preserve_device_and_certificate(phone):
    _, _, controller = phone
    _, paired = _pair(controller)
    fingerprint = controller.fingerprint
    controller.stop(disable=False)
    controller.resume()
    assert controller.fingerprint == fingerprint
    assert _call(controller, 'GET', '/api/projects', token=paired['token'])[0] == 200


def test_phone_read_keeps_one_project_snapshot_and_rejects_old_selection(phone, tmp_path, monkeypatch):
    root, engine, controller = phone
    (root / 'shared.txt').write_text('The selected project')
    other = tmp_path / 'other'
    other.mkdir()
    project.init_project(other)
    (other / 'shared.txt').write_text('A different project')
    _, paired = _pair(controller)
    original = server.RceRequestHandler._project_root
    def switch_after_selection(handler):
        engine.set_served(server.served_for(other))
        return original(handler)
    monkeypatch.setattr(server.RceRequestHandler, '_project_root', switch_after_selection)
    from urllib.parse import urlencode
    target = '/api/file?' + urlencode({'path': 'shared.txt', 'project': str(root)})
    status, value = _call(controller, 'GET', target, token=paired['token'])
    assert status == 200 and value['content'] == 'The selected project'
    status, value = _call(controller, 'GET', target, token=paired['token'])
    assert status == 409 and value['state'] == 'workspace_project_changed'


def test_workflow_compatibility_requires_pairing_and_reports_engine_features(phone):
    from researchos import __version__

    root, engine, controller = phone
    assert _call(controller, 'GET', '/api/mobile/compat')[0] == 401
    _, paired = _pair(controller)
    status, value = _call(controller, 'GET', '/api/mobile/compat', token=paired['token'])
    assert status == 200
    assert value['protocol'] == 2 and value['engine_version'] == __version__
    assert {'attempts', 'handbacks', 'task_links'} <= set(value['features'])
    assert engine.session not in json.dumps(value)


@pytest.mark.parametrize('route', ['/api/attempts/initialize', '/api/attempts/preview',
                                   '/api/attempts/write', '/api/workspace/handback/confirm'])
def test_phone_attempt_and_assessment_writes_reject_an_old_project(phone, route):
    root, engine, controller = phone
    _, paired = _pair(controller)
    before = {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file()}
    body = {'project': '/different-project', 'op': 'append', 'number': '2',
            'fields': {'description': 'Must not be written'}}
    status, value = _call(controller, 'POST', route, body, paired['token'])
    assert status == 409
    assert value['state'] == 'workspace_project_changed'
    assert {str(p.relative_to(root)): p.read_bytes() for p in root.rglob('*') if p.is_file()} == before


@pytest.mark.parametrize('route', ['/api/share/publish', '/api/proposals/approve',
                                   '/api/workspace/handback/confirm/extra'])
def test_workflow_routes_do_not_enable_team_publishing_or_extra_actions(route):
    assert not mobile.allowed('POST', route)


def _raw(controller, data, timeout=10):
    """The bytes of an answer to `data` sent as it is over TLS (what the client library would refuse to send), read until the connection closes."""
    sock = socket.create_connection(('127.0.0.1', controller.status()['port']), timeout=timeout)
    tls = ssl._create_unverified_context().wrap_socket(sock, server_hostname='127.0.0.1')
    try:
        tls.sendall(data)
        answer = b''
        while True:
            chunk = tls.recv(65536)
            if not chunk:
                return answer
            answer += chunk
    except (OSError, ssl.SSLError):
        return answer
    finally:
        tls.close()


def _status_of(answer):
    return int(answer.split(b' ', 2)[1]) if answer.startswith(b'HTTP/') else None


def test_connections_that_say_nothing_do_not_keep_the_phone_waiting(phone):
    """Scenario: four plain TCP connections to the gateway's port that never start TLS (a port scanner, a phone whose radio dropped in the
    middle of connecting). The handshake is the connection's own thread's, under its five seconds, so a paired phone that connects after them
    is answered at once; when the accept loop did it, each of them held every later connection for five seconds."""
    _, engine, controller = phone
    _, paired = _pair(controller)
    port = controller.status()['port']
    assert _call(controller, 'GET', '/api/workspace', token=paired['token'])[0] == 200   # the engine's first read is slower than the rest
    idle = [socket.create_connection(('127.0.0.1', port), timeout=30) for _ in range(4)]
    try:
        started = time.monotonic()
        connection = http.client.HTTPSConnection('127.0.0.1', port, context=ssl._create_unverified_context(), timeout=3)
        try:
            connection.request('GET', '/api/workspace', headers={'Authorization': 'Bearer ' + paired['token']})
            assert connection.getresponse().status == 200
        finally:
            connection.close()
        assert time.monotonic() - started < 3
    finally:
        for sock in idle:
            sock.close()


def _free_slots(gateway):
    taken = 0
    while gateway.slots.acquire(blocking=False):
        taken += 1
    for _ in range(taken):
        gateway.slots.release()
    return taken


def _slots_back(gateway, wait=5):
    """Whether all sixteen slots are free (the connection threads may still be finishing, so it waits)."""
    end = time.monotonic() + wait
    while time.monotonic() < end:
        if _free_slots(gateway) == 16:
            return True
        time.sleep(0.02)
    return False


def test_a_connection_that_stalls_in_the_handshake_is_let_go_and_gives_its_slot_back(phone, monkeypatch):
    """Scenario: twenty clients each send the start of a TLS hello and stop (the gateway has sixteen slots). Each is closed from our side
    after the handshake's time, none of them blocks another, and every slot is free again afterwards for the paired phone."""
    _, engine, controller = phone
    _, paired = _pair(controller)
    gateway = controller.httpd
    port = controller.status()['port']
    monkeypatch.setattr(mobile, 'STALL_SECONDS', 0.3)
    stalled = []
    for _ in range(20):
        sock = socket.create_connection(('127.0.0.1', port), timeout=30)
        sock.sendall(b'\x16\x03\x01')
        sock.settimeout(5)
        stalled.append(sock)
    try:
        for sock in stalled:
            try:
                assert sock.recv(1) == b''
            except ConnectionResetError:
                pass
        assert _slots_back(gateway)
        assert _call(controller, 'GET', '/api/workspace', token=paired['token'])[0] == 200
    finally:
        for sock in stalled:
            sock.close()


@pytest.mark.parametrize('header', [b'\xb2', b'2' + b'9' * 5000, b'-1', b'1 2', b''], ids=['superscript', 'five-thousand-digits', 'minus', 'two-numbers', 'empty'])
def test_a_length_that_is_not_a_number_is_answered_before_anyone_is_known(phone, capfd, header):
    """Scenario: `POST /pair` with a Content-Length that `str.isdigit()` accepts and `int()` refuses (a superscript two, five thousand
    digits) or that is no number at all. The gateway answers 413 and says nothing in the engine's log; before, the handler thread died
    with a traceback and the peer got no answer, as often as it cared to ask."""
    _, engine, controller = phone
    answer = _raw(controller, b'POST /pair HTTP/1.1\r\nHost: x\r\nContent-Length: ' + header + b'\r\nConnection: close\r\n\r\n{}')
    time.sleep(0.2)
    assert _status_of(answer) == 413, answer[:200]
    assert json.loads(answer.partition(b'\r\n\r\n')[2])['state'] == 'mobile_access'
    assert 'Traceback' not in capfd.readouterr().err


def test_a_target_that_is_not_ascii_is_refused_as_any_target_outside_the_list(phone, capfd):
    """Scenario: a paired phone sends `GET /api/workspace?project=\\xe9` as it is (the real client percent-encodes). It is outside the list,
    so 403 with the gateway's sentence; before, `http.client` raised on the encoding in the forwarding thread and the phone got nothing."""
    _, engine, controller = phone
    _, paired = _pair(controller)
    head = b'GET /api/workspace?project=\xe9 HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ' + paired['token'].encode() + b'\r\nConnection: close\r\n\r\n'
    answer = _raw(controller, head)
    time.sleep(0.2)
    assert _status_of(answer) == 403, answer[:200]
    assert json.loads(answer.partition(b'\r\n\r\n')[2])['message'] == 'This action is not available on the phone'
    assert 'Traceback' not in capfd.readouterr().err
    assert not mobile.allowed('GET', '/api/workspace?project=\xe9') and mobile.allowed('GET', '/api/workspace?project=%C3%A9')


def _tls(controller, timeout=10):
    """A connection to the gateway that has finished its TLS handshake and has sent nothing yet."""
    sock = socket.create_connection(('127.0.0.1', controller.status()['port']), timeout=timeout)
    try:
        return ssl._create_unverified_context().wrap_socket(sock, server_hostname='127.0.0.1')
    except BaseException:
        sock.close()
        raise


def _reset(tls):
    """Closes with a TCP reset, as a client does whose radio dropped."""
    tls.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack('ii', 1, 0))
    tls.close()


def _drip(tls, gap, patience):
    """Sends one more byte of a request line every `gap` seconds. The seconds until the gateway let go of it (a send failed, or the read found the
    connection closed), or None if it was still being served after `patience`."""
    started = time.monotonic()
    tls.settimeout(gap)
    while time.monotonic() - started < patience:
        try:
            tls.sendall(b'G')
            if tls.recv(1) == b'':
                return time.monotonic() - started
        except TimeoutError:
            continue   # nothing said back: it is being served
        except (OSError, ssl.SSLError):
            return time.monotonic() - started
    return None


def _settled(gateway, wait=5):
    """Whether the slots, every address's count and every clock are back."""
    end = time.monotonic() + wait
    while time.monotonic() < end:
        if _free_slots(gateway) == 16 and gateway.held == {} and gateway.deadlines == {}:
            return True
        time.sleep(0.02)
    return False


def test_one_address_cannot_hold_every_slot_and_a_phone_at_another_is_still_let_in(phone, monkeypatch):
    """Scenario: a stranger on the network opens connections and sends a byte of a request now and then, as many as the gateway will take (it has
    sixteen slots, and no wait of theirs reaches STALL_SECONDS). One address holds eight; its ninth is closed at once, before its handshake is over; a
    paired phone at another address (told to the gateway as 127.0.0.2: this Mac has no second address to connect from) is answered while the eight
    are held; and when the time for their requests is up the eight are shut down and every slot and count is back. Before, all sixteen could be held."""
    _, engine, controller = phone
    _, paired = _pair(controller)
    gateway = controller.httpd
    monkeypatch.setattr(mobile, 'STALL_SECONDS', 1.0)
    monkeypatch.setattr(mobile, 'REQUEST_SECONDS', 2.0)
    peer = ['127.0.0.1']
    accept = gateway.get_request

    def get_request():
        sock, (_, port) = accept()
        return sock, (peer[0], port)
    monkeypatch.setattr(gateway, 'get_request', get_request)
    stop = threading.Event()

    def drip(tls):
        while not stop.is_set():
            try:
                tls.sendall(b'G')
            except OSError:
                return
            stop.wait(0.3)
    held = [_tls(controller) for _ in range(mobile.SLOTS_PER_ADDRESS)]
    drippers = [threading.Thread(target=drip, args=(tls,), daemon=True) for tls in held]
    for dripper in drippers:
        dripper.start()
    try:
        started = time.monotonic()
        with pytest.raises(OSError):
            _tls(controller)
        assert time.monotonic() - started < 1
        peer[0] = '127.0.0.2'
        assert _call(controller, 'GET', '/api/workspace', token=paired['token'])[0] == 200
        for dripper in drippers:
            dripper.join(timeout=5)
        assert not any(dripper.is_alive() for dripper in drippers)
        assert _settled(gateway)
        peer[0] = '127.0.0.1'
        assert _call(controller, 'GET', '/api/workspace', token=paired['token'])[0] == 200
    finally:
        stop.set()
        for tls in held:
            tls.close()


def test_a_connection_that_drips_its_request_is_shut_down_when_the_time_for_it_is_up(phone, monkeypatch, capfd):
    """Scenario: a client finishes TLS and sends one byte of a request line every 0.2 s, so no single wait reaches STALL_SECONDS (0.6 s here, 5 in
    life). Before, it kept its slot as long as it liked. The handshake and the whole request have REQUEST_SECONDS (1 s here, 30 in life); when they
    pass the connection is shut down, its thread ends, the slot is back, and the engine's log has nothing about it."""
    _, engine, controller = phone
    gateway = controller.httpd
    monkeypatch.setattr(mobile, 'STALL_SECONDS', 0.6)
    monkeypatch.setattr(mobile, 'REQUEST_SECONDS', 1.0)
    tls = _tls(controller)
    try:
        closed_after = _drip(tls, 0.2, patience=3)
    finally:
        tls.close()
    assert closed_after is not None and 0.5 <= closed_after < 2.5
    assert _settled(gateway)
    assert 'Traceback' not in capfd.readouterr().err


def test_a_slow_but_honest_request_is_served_inside_the_limit(phone, monkeypatch):
    """Scenario: a phone on a poor link sends a task in pieces, 0.3 s between them and 1.5 s in all, which is more than STALL_SECONDS (1 s here) in
    total and less than REQUEST_SECONDS: it is saved and answered 200. The time for a request is a limit on the whole, not on each wait."""
    root, engine, controller = phone
    _, paired = _pair(controller)
    monkeypatch.setattr(mobile, 'STALL_SECONDS', 1.0)
    monkeypatch.setattr(mobile, 'REQUEST_SECONDS', 8.0)
    body = json.dumps({'project': str(root), 'revision': None, 'tasks': [
        {'id': 'slow-task', 'text': 'Sent over a poor link', 'owner': 'agent:codex:gpt-6.1-sol',
         'attempt': 'attempt:research/attempts.md#1'}]}).encode()
    head = (b'POST /api/workspace/tasks HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nAuthorization: Bearer '
            + paired['token'].encode() + b'\r\nContent-Length: ' + str(len(body)).encode() + b'\r\n\r\n')
    step = len(body) // 4 + 1
    tls = _tls(controller)
    try:
        started = time.monotonic()
        for piece in [head] + [body[i:i + step] for i in range(0, len(body), step)]:
            tls.sendall(piece)
            time.sleep(0.3)
        assert time.monotonic() - started > 1.0
        answer = b''
        while chunk := tls.recv(65536):
            answer += chunk
    finally:
        tls.close()
    assert _status_of(answer) == 200, answer[:200]
    assert workspace.read_tasks(root)[0][0]['text'] == 'Sent over a poor link'


def test_the_clock_stops_when_the_request_has_been_read(phone, monkeypatch):
    """Scenario: the engine takes 1.2 s over a read, with REQUEST_SECONDS at 0.4. The request was all in long before; the engine call has its own
    thirty seconds (`Controller.forward`), so the phone is answered, not cut off by the clock of the reading."""
    _, engine, controller = phone
    _, paired = _pair(controller)
    monkeypatch.setattr(mobile, 'REQUEST_SECONDS', 0.4)

    def slow(*args):
        time.sleep(1.2)
        return 200, 'application/json', b'{"slow": true}'
    monkeypatch.setattr(controller, 'forward', slow)
    assert _call(controller, 'GET', '/api/workspace', token=paired['token']) == (200, {'slow': True})


def test_every_way_a_connection_can_end_gives_its_slot_and_its_addresss_count_back(phone, monkeypatch, capfd):
    """Scenario: connections end by being answered, refused, never beginning TLS, beginning it and stopping, being reset after the handshake or in the
    middle of a request, by a handler that raises, by a thread that could not start, and by the clock running out. After nine of each (one address
    may hold eight) all sixteen slots, the address's count and the clocks are back, and a paired phone at the same address is still answered: a
    count that leaked by one per ending would lock it out for good."""
    _, engine, controller = phone
    _, paired = _pair(controller)
    gateway = controller.httpd
    port = controller.status()['port']
    monkeypatch.setattr(mobile, 'STALL_SECONDS', 0.3)
    monkeypatch.setattr(mobile, 'REQUEST_SECONDS', 0.4)
    asked = b'GET /api/workspace HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ' + paired['token'].encode() + b'\r\n\r\n'

    def refuse(*args, **kwargs):
        raise RuntimeError("can't start new thread")

    def answered():
        assert _status_of(_raw(controller, asked)) == 200

    def refused():
        assert _status_of(_raw(controller, b'GET /api/workspace HTTP/1.1\r\nHost: x\r\n\r\n')) == 401

    def not_tls():
        with socket.create_connection(('127.0.0.1', port), timeout=5) as sock:
            sock.sendall(b'hello\r\n')

    def tls_begun_and_stopped():
        with socket.create_connection(('127.0.0.1', port), timeout=5) as sock:
            sock.sendall(b'\x16\x03\x01')

    def reset_after_the_handshake():
        _reset(_tls(controller))

    def reset_in_the_middle_of_a_request():
        tls = _tls(controller)
        tls.sendall(b'POST /pair HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\n{"code')
        _reset(tls)

    def handler_raises():
        with monkeypatch.context() as patch:
            patch.setattr(controller, 'forward', refuse)
            assert _raw(controller, asked) == b''

    def thread_could_not_start():
        with monkeypatch.context() as patch:
            patch.setattr(socketserver.ThreadingMixIn, 'process_request', refuse)
            with pytest.raises(OSError):
                _tls(controller)

    def clock_ran_out():
        tls = _tls(controller)
        try:
            assert _drip(tls, 0.1, patience=3) is not None
        finally:
            tls.close()
    endings = [answered, refused, not_tls, tls_begun_and_stopped, reset_after_the_handshake, reset_in_the_middle_of_a_request,
               handler_raises, thread_could_not_start, clock_ran_out]
    for end in endings:
        for _ in range(mobile.SLOTS_PER_ADDRESS + 1):
            end()
        assert _settled(gateway), end.__name__
        assert _status_of(_raw(controller, asked)) == 200, end.__name__
    capfd.readouterr()


def test_a_client_that_goes_away_leaves_nothing_in_the_engines_log(phone, capfd, monkeypatch):
    """Scenario: a stranger finishes TLS and goes away: a reset at once, a reset in the middle of a request line, a record that is not TLS (ten of
    each). `socketserver.handle_error` printed about thirty lines of traceback for every one, so the log grew as fast as they could connect; now a peer
    that went away (OSError, which includes ssl.SSLError, reset and timeout) is silent. An exception that is not one is still printed as before,
    and the log has no secret in it."""
    _, engine, controller = phone
    _, paired = _pair(controller)
    gateway = controller.httpd
    capfd.readouterr()
    for _ in range(10):
        _reset(_tls(controller))
        tls = _tls(controller)
        tls.sendall(b'GET /api/pro')
        _reset(tls)
        tls = _tls(controller)
        socket.socket.send(tls, b'\x17\x03\x03\x00\x20' + b'X' * 32)   # below the SSL layer: a record whose MAC is wrong
        tls.close()
    assert _slots_back(gateway)
    printed = capfd.readouterr().err
    assert 'Traceback' not in printed and 'Exception occurred' not in printed, printed[:600]

    def boom(*args):
        raise RuntimeError('boom')
    monkeypatch.setattr(controller, 'forward', boom)
    _raw(controller, b'GET /api/workspace HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ' + paired['token'].encode() + b'\r\n\r\n')
    assert _slots_back(gateway)
    printed = capfd.readouterr().err
    assert 'Traceback' in printed and 'RuntimeError: boom' in printed
    assert paired['token'] not in printed and engine.session not in printed


def test_the_per_address_cap_leaves_room_for_every_connection_the_installed_client_can_have_open():
    """The installed client (0.1.0) sends every request, pairing included, through one native executor (ResearchOSPlugin.java), and the gateway
    speaks one request per connection: at most that many connections from a phone at once, whatever app.js asks for in parallel. A cap that could
    refuse that would be the gateway refusing its own phone."""
    source = (Path(__file__).resolve().parents[1] / 'mobile' / 'android' / 'app' / 'src' / 'main' / 'java' / 'dev' / 'researchos' / 'mobile'
              / 'ResearchOSPlugin.java').read_text()
    assert re.findall(r'newFixedThreadPool\((\d+)\)', source) == ['2']
    assert 2 < mobile.SLOTS_PER_ADDRESS < 16

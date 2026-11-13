"""A phone uses a pinned TLS gateway and a revocable token, never the desktop session."""
import base64
import hashlib
import http.client
import json
import shutil
import ssl
import stat
import threading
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

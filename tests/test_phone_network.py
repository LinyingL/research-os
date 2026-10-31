import json
import subprocess
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from researchos import phone_network


@pytest.fixture(autouse=True)
def isolated_probe(monkeypatch):
    monkeypatch.setattr(phone_network, '_cache', None)
    monkeypatch.setattr(phone_network, '_command', lambda: '/test/tailscale')


def test_connected_address_is_the_tailnet_ip_not_lan_or_ipv6(monkeypatch):
    data = {'BackendState': 'Running', 'Self': {'Online': True},
            'TailscaleIPs': ['192.168.1.2', 'fd7a:115c:a1e0::1', '100.80.90.10']}
    run = Mock(return_value=SimpleNamespace(stdout=json.dumps(data).encode()))
    monkeypatch.setattr(phone_network.subprocess, 'run', run)
    assert phone_network.status()['address'] == '100.80.90.10'
    assert phone_network.status()['connected'] is True
    assert run.call_count == 1
    assert run.call_args.args[0] == ['/test/tailscale', 'status', '--json']
    phone_network.status(refresh=True)
    assert run.call_count == 2


@pytest.mark.parametrize('backend,online', [('Stopped', True), ('NeedsLogin', True), ('Running', False)])
def test_stale_ip_cannot_be_used_for_remote_pairing(monkeypatch, backend, online):
    data = {'BackendState': backend, 'Self': {'Online': online}, 'TailscaleIPs': ['100.80.90.10']}
    monkeypatch.setattr(phone_network.subprocess, 'run', lambda *args, **kwargs: SimpleNamespace(stdout=json.dumps(data).encode()))
    result = phone_network.status()
    assert result['connected'] is False and result['address'] is None


def test_missing_client_does_not_run_or_install_anything(monkeypatch):
    monkeypatch.setattr(phone_network, '_command', lambda: None)
    run = Mock(side_effect=AssertionError('must not run a program'))
    monkeypatch.setattr(phone_network.subprocess, 'run', run)
    assert phone_network.status()['state'] == 'not_installed'
    run.assert_not_called()


def test_hung_client_is_bounded_and_does_not_expose_output(monkeypatch):
    run = Mock(side_effect=subprocess.TimeoutExpired('tailscale', 2))
    monkeypatch.setattr(phone_network.subprocess, 'run', run)
    assert phone_network.status()['connected'] is False
    assert run.call_args.kwargs['timeout'] == 2

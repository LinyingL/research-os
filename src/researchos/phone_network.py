"""Read the local Tailscale connection; account setup stays in its official app."""
from __future__ import annotations

import ipaddress
import json
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Any

_lock = threading.Lock()
_cache: tuple[float, dict[str, Any]] | None = None


def _command() -> str | None:
    found = shutil.which('tailscale')
    if found:
        return found
    for app in (Path('/Applications/Tailscale.app'), Path.home() / 'Applications/Tailscale.app'):
        command = app / 'Contents/MacOS/Tailscale'
        if command.is_file():
            return str(command)
    return None


def _probe() -> dict[str, Any]:
    command = _command()
    result: dict[str, Any] = {'installed': bool(command), 'connected': False,
                              'state': 'not_installed' if not command else 'not_running', 'address': None}
    if command is None:
        return result
    try:
        answer = subprocess.run([command, 'status', '--json'], capture_output=True, timeout=2, check=False)
        if len(answer.stdout) > 2 * 1024 * 1024:
            return result
        data = json.loads(answer.stdout)
        if not isinstance(data, dict):
            return result
        state = data.get('BackendState')
        result['state'] = {'NeedsLogin': 'login', 'NeedsMachineAuth': 'approval',
                           'Stopped': 'stopped', 'Starting': 'starting'}.get(state, 'not_running')
        own = data.get('Self') or {}
        if state != 'Running' or own.get('Online') is False:
            return result
        for value in data.get('TailscaleIPs') or own.get('TailscaleIPs') or []:
            address = ipaddress.ip_address(value)
            if address.version == 4 and address in ipaddress.ip_network('100.64.0.0/10'):
                result.update(connected=True, state='connected', address=str(address))
                break
    except (OSError, subprocess.TimeoutExpired, ValueError, TypeError, AttributeError):
        pass
    return result


def status(*, refresh: bool = False) -> dict[str, Any]:
    global _cache
    with _lock:
        if refresh or _cache is None or time.monotonic() - _cache[0] > 2:
            _cache = (time.monotonic(), _probe())
        return dict(_cache[1])

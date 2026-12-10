"""Disposable model-menu snapshots. Execution always uses model_channels validation."""
import copy
import hashlib
import json
import os
import threading
import time
from concurrent.futures import Future

from runteams_core.agents.environment import cli_discovery
from runteams_core.agents.models import model_channels

_LOCK = threading.RLock()
_ENTRIES = {}
_RECHECK_SECONDS = 30
_MAX_AGE_SECONDS = 300
_DISK_MAX_AGE_SECONDS = 86400


def _snapshot_path():
    try:
        from runteams_core.storage import local_database
        return os.path.join(local_database.data_dir(), 'model-catalog-snapshot.json')
    except Exception:
        return ''


def _disk_key(channel):
    return f"{channel.get('provider') or ''}:{_profile(channel)}"


def _read_disk_snapshot():
    path = _snapshot_path()
    if not path:
        return {}
    try:
        with open(path, 'r', encoding='utf-8') as fh:
            data = json.load(fh)
        if isinstance(data, dict) and data.get('version') == 1 and isinstance(data.get('channels'), dict):
            return data['channels']
    except (OSError, ValueError):
        pass
    return {}


def _write_disk_snapshot(entries):
    path = _snapshot_path()
    if not path:
        return
    try:
        directory = os.path.dirname(path)
        os.makedirs(directory, exist_ok=True)
        tmp = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
        with open(tmp, 'w', encoding='utf-8') as fh:
            json.dump({'version': 1, 'channels': entries}, fh, ensure_ascii=False)
        os.replace(tmp, path)
    except OSError:
        pass


def _save_disk_rows(channels, rows):
    now = time.time()
    stored = _read_disk_snapshot()
    changed = False
    for row in rows:
        channel = next((item for item in channels if item.get('id') == row.get('channel_id')), None)
        if not channel or not channel.get('enabled', 1):
            continue
        key = _disk_key(channel)
        if row.get('status') == 'ready' and row.get('models'):
            record = copy.deepcopy(row)
            record.pop('channel_id', None)
            stored[key] = {'saved_at': now, 'result': record}
            changed = True
        elif key in stored and row.get('status') in ('disabled', 'missing', 'login_required', 'not_connected', 'incompatible'):
            stored.pop(key, None)
            changed = True
    if changed:
        _write_disk_snapshot(stored)


def _seed_from_disk(channels):
    stored = _read_disk_snapshot()
    if not stored:
        return None
    now = time.time()
    rows = []
    has_ready = False
    for channel in channels:
        if not channel.get('enabled', 1):
            rows.append({'channel_id': channel.get('id'), 'provider': channel.get('provider'),
                         'source': 'unavailable', 'status': 'disabled', 'models': [], 'error': '渠道未连接'})
            continue
        item = stored.get(_disk_key(channel))
        if not isinstance(item, dict) or now - float(item.get('saved_at') or 0) > _DISK_MAX_AGE_SECONDS:
            return None
        row = copy.deepcopy(item.get('result') or {})
        if row.get('status') != 'ready' or not row.get('models'):
            return None
        row['channel_id'] = channel.get('id')
        rows.append(row)
        has_ready = True
    return {'channels': rows} if has_ready else None


def _stamp(path):
    return cli_discovery.executable_stamp(os.path.expanduser(path))


def _minimax_config_stamp(path):
    # MCode rewrites its config on startup even during read-only ACP discovery.
    # Match the configuration bytes, so the CLI's own write does not retire its probe.
    try:
        with open(path, 'rb') as config:
            return hashlib.file_digest(config, 'sha256').digest()
    except OSError:
        return None


def _profile(channel):
    return model_channels.config_directory(channel)


def _identity(channels, scope):
    files = []
    for channel in channels:
        root = _profile(channel)
        provider = channel.get('provider')
        names = {
            'codex': ('auth.json', 'config.toml'),
            'claude-code': ('.credentials.json', 'settings.json', 'settings.local.json'),
            'minimax-code': ('auth/prod/cn/mcode-public/auth.json',),
            'kimi-code': ('credentials/kimi-code.json', 'config.toml'),
        }.get(provider, ())
        files.extend((root + '/' + name, _stamp(root + '/' + name)) for name in names)
        if provider == 'antigravity':
            files.extend((name, _stamp(name)) for name in (root + '/antigravity-cli/settings.json',
                         root + '/config/config.json', '~/Library/Keychains/login.keychain-db'))
        if provider == 'minimax-code':
            path = root + '/config.yaml'
            files.append((path, _minimax_config_stamp(path)))
        if channel.get('provider') == 'claude-code':
            # Claude may use the macOS login keychain instead of a credentials file.
            files.extend((name, _stamp(name)) for name in ('~/.claude.json', '~/Library/Keychains/login.keychain-db'))
    environment = tuple((name, os.environ.get(name, '')) for name in
                        ('HOME', 'PATH', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'CODEX_BIN', 'CLAUDE_BIN',
                         'MINIMAX_DATA_DIR', 'MAVIS_DATA_DIR', 'MCODE_BIN', 'KIMI_CODE_HOME', 'KIMI_BIN',
                          'AGY_BIN', 'GEMINI_DIR'))
    return (scope, json.dumps(channels, sort_keys=True, separators=(',', ':')), environment, tuple(files))


def invalidate(channel):
    """A confirmed failure in a real probe immediately retires display successes."""
    with _LOCK:
        for entry in _ENTRIES.values():
            if any(item.get('provider') == channel.get('provider') and _profile(item) == _profile(channel)
                   for item in entry['channels']):
                entry['result'] = None
                profile = (channel.get('provider'), _profile(channel))
                entry['invalidations'][profile] = entry['invalidations'].get(profile, 0) + 1
        stored = _read_disk_snapshot()
        key = _disk_key(channel)
        if key in stored:
            stored.pop(key, None)
            _write_disk_snapshot(stored)


def catalog(channels, scope, *, refresh=False, wait=False):
    channels = copy.deepcopy(channels)
    key = _identity(channels, scope)
    now = time.monotonic()
    with _LOCK:
        entry = _ENTRIES.get(key)
        if entry and any(_stamp(path) != stamp for path, stamp in entry['binaries']):
            entry = None
            _ENTRIES.pop(key, None)
        age = now - entry['checked'] if entry else float('inf')
        if entry and entry['result'] is not None and age < _RECHECK_SECONDS and not refresh and not wait:
            return copy.deepcopy(dict(entry['result'], cached=True, revalidating=False))
        if not entry:
            # Old identities cannot be looked up again; bound their retention.
            for old in list(_ENTRIES):
                if (old[0] == scope and _ENTRIES[old]['future'].done()
                        and {row.get('id') for row in _ENTRIES[old]['channels']} == {row.get('id') for row in channels}):
                    _ENTRIES.pop(old)
            if len(_ENTRIES) >= 32:
                for old in list(_ENTRIES):
                    if _ENTRIES[old]['future'].done():
                        _ENTRIES.pop(old)
                        break
                if len(_ENTRIES) >= 32:
                    raise RuntimeError('模型目录正在更新，请稍后重试。')
            seeded = None if (refresh or wait) else _seed_from_disk(channels)
            entry = {'channels': channels, 'result': seeded, 'checked': 0, 'binaries': [], 'future': Future(), 'invalidations': {}}
            _ENTRIES[key] = entry
            start = True
        else:
            start = entry['future'].done() and (refresh or entry['result'] is None or age >= _RECHECK_SECONDS)
            if start:
                entry['future'] = Future()
        future = entry['future']
        if start:
            expected_binaries = tuple(entry['binaries'])
            expected_invalidations = dict(entry['invalidations'])
            def load():
                try:
                    result = model_channels.global_catalog(channels, refresh=True)
                    binaries = []
                    for channel in channels:
                        if channel.get('enabled', 1):
                            path = cli_discovery.cached_display_executable(channel.get('provider'), channel.get('executable') or '')
                            if path:
                                binaries.append((path, _stamp(path)))
                    if any(_stamp(path) != stamp for path, stamp in expected_binaries):
                        raise RuntimeError('模型渠道配置已改变，请重新读取。')
                    new_key = _identity(channels, scope)
                    with _LOCK:
                        for row in result['channels']:
                            channel = next((item for item in channels if item.get('id') == row.get('channel_id')), None)
                            if channel and row.get('status') == 'ready':
                                profile = (channel.get('provider'), _profile(channel))
                                if entry['invalidations'].get(profile, 0) != expected_invalidations.get(profile, 0):
                                    raise RuntimeError('模型渠道状态已改变，请重新读取。')
                        entry.update(result=result, checked=time.monotonic(), binaries=binaries)
                        if new_key != key:
                            _ENTRIES.pop(key, None)
                            _ENTRIES[new_key] = entry
                        _save_disk_rows(channels, result['channels'])
                    future.set_result(result)
                except Exception as error:
                    with _LOCK:
                        entry['result'] = None
                    future.set_exception(error)
            threading.Thread(target=load, name='model-menu-refresh', daemon=True).start()
        if not refresh and not wait and entry['result'] is not None and (entry['checked'] == 0 or age < _MAX_AGE_SECONDS):
            return copy.deepcopy(dict(entry['result'], cached=True, revalidating=not future.done()))
    # First read, changed credentials/binary, explicit refresh, or an old snapshot
    # needs an actual result. Concurrent reads join the same native query.
    return copy.deepcopy(dict(future.result(timeout=30), cached=False, revalidating=False))

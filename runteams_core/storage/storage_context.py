"""Storage composition, with a local library as the account-free default."""
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
import threading
import time
import uuid


@dataclass(frozen=True)
class StorageBinding:
    root: Path
    library_id: str
    scope: dict


_default = None
_lock = threading.RLock()
_override = ContextVar('runteams_storage_provider', default=None)
_reads = ContextVar('runteams_storage_reads', default=None)
_READ_SECONDS = 1


@contextmanager
def one_read():
    """Let one request reuse what it has just read about the library on disk.

    A single page read resolves its library dozens of times. Providers still
    check the account and workspace on every resolve, and a long request reads
    the files again after a moment.
    """
    token = _reads.set({})
    try:
        yield
    finally:
        _reads.reset(token)


def remember(key, read):
    """Return read(), reusing its recent result inside one_read()."""
    reads = _reads.get()
    if reads is None:
        return read()
    found = reads.get(key)
    if found is None or time.monotonic() - found[0] >= _READ_SECONDS:
        found = reads[key] = time.monotonic(), read()
    return found[1]


def set_default_provider(provider):
    """Application composition only; selecting an account is not this operation."""
    if provider is not None and not callable(getattr(provider, 'resolve', None)):
        raise TypeError('Storage provider must resolve a library binding')
    global _default
    with _lock:
        previous, _default = _default, provider
    return previous


@contextmanager
def using(provider):
    if not callable(getattr(provider, 'resolve', None)):
        raise TypeError('Storage provider must resolve a library binding')
    token = _override.set(provider)
    try:
        yield
    finally:
        _override.reset(token)


def current_provider():
    """The explicitly selected edition provider; no account or cloud imports."""
    provider = _override.get()
    if provider is None:
        with _lock:
            provider = _default
        if provider is None:
            from runteams_core.storage.local_library import LocalLibrary
            provider = LocalLibrary()
    return provider


def resolve(base):
    value = current_provider().resolve(Path(base))
    # The entry keeps the binding alive, so its id cannot be reused meanwhile.
    return remember(('contained', str(base), id(value)), lambda: _contained(value, base))


def _contained(value, base):
    if not isinstance(value, StorageBinding) or str(uuid.UUID(value.library_id)) != value.library_id:
        raise ValueError('Invalid library binding')
    root, parent = value.root.resolve(), Path(base).resolve()
    if not root.is_relative_to(parent) or root == parent:
        raise ValueError('Library must remain within its own data root')
    return value


def notify_saved(scope):
    """Optional host maintenance; local persistence does not start cloud work."""
    provider = _override.get()
    if provider is None:
        with _lock:
            provider = _default
    hook = getattr(provider, 'after_commit', None)
    if hook is not None:
        hook(scope)

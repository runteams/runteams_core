"""Small, disposable image previews for a task's existing file readers."""
import base64
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from hashlib import sha256
import io
import os
from pathlib import Path
import stat
from struct import Struct
from threading import BoundedSemaphore, Lock
from weakref import WeakValueDictionary

from PIL import Image, ImageOps

from runteams_core.documents.document_export import MAX_EXPORT_BYTES
from runteams_core.documents import rich_document_assets as assets
from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.regular_files import open_beneath, open_readonly, storage_path
from runteams_core.storage import local_database


SIZE = (132, 102)
CACHE_VERSION = 1
FORMATS = ('JPEG', 'PNG', 'WEBP', 'GIF', 'AVIF')
SUFFIXES = frozenset(('.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'))
MAX_PIXELS = 48_000_000
MAX_THUMBNAIL_BYTES = 64 * 1024
DIMENSIONS = Struct('!II')
_locks = WeakValueDictionary()
_lock_guard = Lock()
_generating = BoundedSemaphore(3)
_warm_slots = BoundedSemaphore(128)
_warmer = ThreadPoolExecutor(max_workers=1, thread_name_prefix='delivery-thumbnail')


def _stamp(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def _cache_path(core, identity, stamp):
    scope = getattr(core.repository.storage, 'scope', {})
    library = sha256(repr((str(core.root), scope.get('cache_scope'))).encode()).hexdigest()
    key = sha256(repr((CACHE_VERSION, SIZE, identity, stamp)).encode()).hexdigest()
    return storage_path(local_database.DB_PATH).parent / 'cache' / 'delivery-thumbnails' / library / key


def _cached(path):
    if path.parent.is_symlink() or path.parent.parent.is_symlink() or path.parent.parent.parent.is_symlink():
        return None
    try:
        with os.fdopen(open_readonly(path), 'rb') as saved:
            data = saved.read(DIMENSIONS.size + MAX_THUMBNAIL_BYTES + 1)
    except OSError:
        return None
    if (DIMENSIONS.size + 12 <= len(data) <= DIMENSIONS.size + MAX_THUMBNAIL_BYTES
            and data[DIMENSIONS.size:DIMENSIONS.size + 4] == b'RIFF'
            and data[DIMENSIONS.size + 8:DIMENSIONS.size + 12] == b'WEBP'):
        return data
    return None


def _render(source):
    with Image.open(source, formats=FORMATS) as original:
        if original.width * original.height > MAX_PIXELS:
            return None
        image = ImageOps.exif_transpose(original)
        width, height = image.size
        image = image.convert('RGBA' if image.has_transparency_data else 'RGB')
        thumbnail = ImageOps.fit(image, SIZE, Image.Resampling.LANCZOS)
        result = io.BytesIO()
        thumbnail.save(result, 'WEBP', quality=80)
    raw = result.getvalue()
    return DIMENSIONS.pack(width, height) + raw if len(raw) <= MAX_THUMBNAIL_BYTES else None


def _load(core, source, identity, original, limit):
    info = os.fstat(source.fileno())
    if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= limit:
        return {}
    stamp = _stamp(info)
    path = _cache_path(core, identity, stamp)
    result = _cached(path)
    if result is None:
        with _lock_guard:
            lock = _locks.get(path)
            if lock is None:
                lock = Lock()
                _locks[path] = lock
        with lock:
            result = _cached(path)
            if result is None:
                with _generating:
                    result = _render(original())
                if result is None or _stamp(os.fstat(source.fileno())) != stamp:
                    return {}
                try:
                    from runteams_core.storage.local_library import private_directory
                    for directory in (path.parent.parent.parent, path.parent.parent, path.parent):
                        private_directory(directory)
                    assets._atomic(path, result)
                except (OSError, ValueError):
                    # The preview still works when the disposable cache is unwritable.
                    pass
    core._actor()
    width, height = DIMENSIONS.unpack_from(result)
    encoded = base64.b64encode(result[DIMENSIONS.size:]).decode('ascii')
    return {'width': width, 'height': height, 'thumbnail': 'data:image/webp;base64,' + encoded}


def attachment(core, document_id, identifier):
    root = assets._document(core, document_id)
    try:
        with assets.open_attachment(core, identifier) as source:
            def original():
                return io.BytesIO(assets._file_parts(assets.checked_attachment(source, root, identifier))[2])

            return _load(core, source, ('attachment', root, identifier), original, assets.MAX_ENCODED)
    except (ContractError, PermissionError):
        raise
    except (OSError, ValueError, Image.DecompressionBombError):
        return {}


def artifact(core, identifier):
    core._actor()
    with core.repository.read_snapshot():
        item = core.artifact(identifier)
    if not item or item.get('trashed_at') or not item.get('ref'):
        return {}
    try:
        root = (Path(core.root) / 'artifacts').resolve()
        path = Path(item['ref']).resolve(strict=True)
        with os.fdopen(open_beneath(root, path.relative_to(root).parts), 'rb') as source:
            return _load(core, source, ('artifact', identifier), lambda: source, MAX_EXPORT_BYTES)
    except PermissionError:
        raise
    except (OSError, ValueError, Image.DecompressionBombError):
        return {}


def warm(read, *args):
    if not _warm_slots.acquire(blocking=False):
        return

    def generate():
        try:
            read(*args)
        except (ContractError, OSError, ValueError):
            # An unavailable attachment remains eligible for a later read.
            pass
        finally:
            _warm_slots.release()

    try:
        _warmer.submit(copy_context().run, generate)
    except RuntimeError:
        _warm_slots.release()

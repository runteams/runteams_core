"""Materialize only pinned executables in a private, device-local cache."""
import gzip
import hashlib
import io
import os
import shutil
import stat
import tempfile
from pathlib import Path

from runteams_core.assets.native_tools import PAYLOADS, checked_payload
from runteams_core.foundation import file_locks, regular_files
from runteams_core.storage import device_data
from runteams_core.storage.local_library import private_directory
from .agent_environment import platform_key


def _verified(target, size, digest):
    try:
        info = target.lstat()
    except FileNotFoundError:
        return False
    if (regular_files.is_link(info) or not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
            or info.st_size != size or not os.access(target, os.X_OK)):
        return False
    with os.fdopen(regular_files.open_readonly(target), 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest() == digest


def _install(pin, platform, files):
    if platform not in PAYLOADS.get(pin, {}):
        raise ValueError(f'当前平台 {platform} 不支持资产工具 {pin}。')
    size, digest = PAYLOADS[pin][platform][1]
    root = private_directory(device_data.root() / 'native-tools')
    with file_locks.held(root / (digest + '.lock')):
        directory = private_directory(root / digest)
        target = directory / (pin.split('@')[0] + ('.exe' if platform.startswith('win32-') else ''))
        # No other file may become discoverable through the new PATH entry.
        if any(child != target for child in directory.iterdir()):
            raise ValueError('资产工具目录包含未验证的文件。')
        if not _verified(target, size, digest):
            payload = checked_payload(pin, platform, files())
            fd, tmp = tempfile.mkstemp(dir=root)
            try:
                with os.fdopen(fd, 'wb') as output, gzip.GzipFile(fileobj=io.BytesIO(payload)) as stream:
                    shutil.copyfileobj(stream, output)
                os.chmod(tmp, 0o700)
                if not _verified(Path(tmp), size, digest):
                    raise ValueError(f'{pin} 解压校验失败。')
                os.replace(tmp, target)
            finally:
                Path(tmp).unlink(missing_ok=True)
        return str(target)


def resolve(sources):
    platform = platform_key()
    result = {}
    for pins, loader in sources:
        files = None

        def load():
            nonlocal files
            if files is None:
                files = loader()
            return files

        for pin in pins:
            name = pin.split('@')[0]
            if name not in result:
                result[name] = _install(pin, platform, load)
    return result

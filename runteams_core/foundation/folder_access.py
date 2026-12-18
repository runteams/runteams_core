"""Make a folder read-only for this user's own processes, and writable again.

POSIX uses mode bits. Windows ignores them for folders, so a deny entry for
write rights is added to the folder's access list instead; reading stays open.
This prevents mistakes between cooperating processes. The owner can undo it,
and an elevated Windows process with restore privilege can still delete files.
"""
import logging
import os
from pathlib import Path
import subprocess

_log = logging.getLogger(__name__)
_EVERYONE = '*S-1-1-0'
# Add files, add folders, write attributes (both kinds), delete, delete children.
_WRITES = '(WD,AD,WEA,WA,DE,DC)'


def set_writable(path, writable, *, tree):
    """Apply to the folder itself, or with `tree` to everything in it. Returns success."""
    path = Path(path)
    try:
        if os.name == 'nt':
            _windows(path, writable, tree)
        else:
            _posix(path, writable, tree)
        return True
    except (OSError, subprocess.SubprocessError) as error:
        _log.warning('Folder access could not be changed for %s: %s', path, error)
        return False


def _windows(path, writable, tree):
    if writable:
        change = ['/remove:d', _EVERYONE]
    else:
        change = ['/deny', '{}:{}{}'.format(_EVERYONE, '(OI)(CI)' if tree else '', _WRITES)]
    executable = Path(os.environ.get('SystemRoot', r'C:\Windows')) / 'System32' / 'icacls.exe'
    done = subprocess.run([str(executable), str(path), *change, '/Q'], capture_output=True, timeout=60,
                          stdin=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
    if done.returncode:
        raise OSError('icacls exited with {}'.format(done.returncode))


def _posix(path, writable, tree):
    folder_mode, file_mode = (0o700, 0o600) if writable else (0o500, 0o400)
    if writable:
        os.chmod(path, folder_mode)
    if tree:
        # Unlock a folder before entering it; lock it after its content.
        for current, folders, files in os.walk(path, topdown=writable):
            for name in files:
                item = Path(current) / name
                if not item.is_symlink():
                    os.chmod(item, file_mode)
            for name in folders:
                item = Path(current) / name
                if not item.is_symlink():
                    os.chmod(item, folder_mode)
    if not writable:
        os.chmod(path, folder_mode)

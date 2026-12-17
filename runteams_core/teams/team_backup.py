"""Local library and official device backup hooks for lead-and-members teams."""
from contextlib import closing
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3

from runteams_core.foundation.regular_files import sqlite_file_uri, storage_path
from runteams_core.storage.backups import backup_files as disk
from runteams_core.teams.team_store import DATABASE, DIRECTORY, VERSION, TeamStore

TEAM_WORKSPACE_PREFIX = 'library://teams/workspace/'
_GOAL_REL = re.compile(r'^goals/[1-9][0-9]*(?:/tasks/[1-9][0-9]*)?$')


def portable_folder(selected: Path, root: Path) -> str | None:
    team_ws = root / DIRECTORY / 'workspace'
    try:
        rel = selected.relative_to(team_ws).as_posix()
    except ValueError:
        return None
    return TEAM_WORKSPACE_PREFIX + rel if _GOAL_REL.fullmatch(rel) else None


def resolve_portable_folder(portable: str) -> Path | None:
    if not isinstance(portable, str) or not portable.startswith(TEAM_WORKSPACE_PREFIX):
        return None
    rel = portable[len(TEAM_WORKSPACE_PREFIX):]
    return (Path(DIRECTORY) / 'workspace' / rel) if _GOAL_REL.fullmatch(rel) else None


def _copy_workspace(src: Path, dst: Path, check):
    dst.mkdir(mode=0o700, parents=True, exist_ok=True)
    for root, dirs, files in os.walk(src, followlinks=False):
        cur = Path(root)
        if cur.is_symlink():
            raise ValueError('团队工作区备份不能包含符号链接。')
        rel = cur.relative_to(src)
        target_dir = dst / rel
        target_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
        for d in dirs:
            if (cur / d).is_symlink():
                raise ValueError('团队工作区备份不能包含符号链接。')
        for name in files:
            item = cur / name
            if item.is_symlink():
                raise ValueError('团队工作区备份不能包含符号链接。')
            out = target_dir / name
            shutil.copyfile(item, out)
            out.chmod(0o600)
        check()


def snapshot(source, destination, scope, check):
    root = storage_path(source) / DIRECTORY
    if not root.exists() and not root.is_symlink():
        return
    if root.is_symlink() or not root.is_dir():
        raise ValueError('团队数据目录无效。')
    allowed = {DATABASE, DATABASE + '-wal', DATABASE + '-shm', 'workspace'}
    if any(p.is_symlink() or p.name not in allowed for p in root.iterdir()):
        raise ValueError('团队目录包含未接通的文件。')
    check()
    target = storage_path(destination) / DIRECTORY
    target.mkdir(mode=0o700, parents=True, exist_ok=True)
    db_path = root / DATABASE
    if db_path.exists():
        store = TeamStore.for_library(source, scope)
        with store._lock:
            disk.snapshot_database(db_path, target / DATABASE)
    ws_path = root / 'workspace'
    if ws_path.exists():
        _copy_workspace(ws_path, target / 'workspace', check)
    check()


def verify(directory, scope):
    root = storage_path(directory) / DIRECTORY
    if not root.exists() and not root.is_symlink():
        return
    if root.is_symlink() or not root.is_dir():
        raise ValueError('备份团队目录无效。')
    if any(p.is_symlink() for p in root.rglob('*')):
        raise ValueError('备份团队目录不能包含符号链接。')
    if any(p.name not in {DATABASE, 'workspace'} for p in root.iterdir()):
        raise ValueError('备份团队目录包含不支持的文件。')
    db_path = root / DATABASE
    if db_path.exists():
        with closing(disk.readonly_database(db_path)) as conn:
            if conn.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or conn.execute('PRAGMA foreign_key_check').fetchall():
                raise ValueError('备份团队数据库损坏。')
            version = conn.execute('PRAGMA user_version').fetchone()[0]
            if version not in (1, 2, VERSION):
                raise ValueError('备份团队数据版本不受支持。')
            row = conn.execute('SELECT scope FROM binding').fetchone()
            if row is None:
                raise ValueError('备份团队数据缺少资料库绑定。')
            saved_scope = json.loads(row[0])
            # Official manifest compares shared identity keys when scope is a manifest dict.
            if all(k in saved_scope for k in ('account_id', 'storage_namespace')) and 'files' in scope:
                if any(saved_scope.get(k) != scope.get(k) for k in ('account_id', 'deployment_id', 'storage_namespace') if k in scope):
                    raise ValueError('备份团队数据与账户身份不一致。')
            elif saved_scope != scope:
                raise ValueError('备份团队数据与资料库身份不一致。')


def quarantine_restored(directory):
    """Pause restored team automations so restoring a backup never triggers silent runs."""
    db_path = storage_path(directory) / DIRECTORY / DATABASE
    if not db_path.is_file():
        return False
    with closing(sqlite3.connect(sqlite_file_uri(db_path), uri=True)) as conn, conn:
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'automations' not in tables:
            return False
        changed = conn.execute('UPDATE automations SET enabled=0, next_run=NULL WHERE enabled!=0').rowcount
    return bool(changed)

"""Reusable report bytes and disposable files owned by a pipeline task."""
import hashlib
import json
import logging
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
import sys
import tempfile

from runteams_core.foundation import regular_files
from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.durable_files import move


TEMPORARY = 'workflow.temporary_directory_allocated'
CLEANED = 'workflow.temporary_directory_cleaned'
DIRECTORY_NAME = re.compile(r'runteams-tmp-[0-9]+-[0-9]+-[0-9]+', re.I)
_MEDIA_PROJECT_ROOTS = ('JianyingPro', 'CapCut')
_PROJECT_METADATA = {'.json', '.tmp', '.bak', '.xml', '.fcpxml', '.txt', '.plist', '.draft'}
_log = logging.getLogger(__name__)


def _directory(parent, name, *, create=True):
    path = regular_files.storage_path(parent / name)
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    info = path.lstat()
    if regular_files.is_link(info) or not stat.S_ISDIR(info.st_mode):
        raise ContractError('流水线临时文件目录不可用。')
    return path


def _clone(source, target):
    import ctypes

    clonefile = ctypes.CDLL(None).clonefile
    clonefile.argtypes = (ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint32)
    clonefile.restype = ctypes.c_int
    return clonefile(os.fsencode(source), os.fsencode(target), 0) == 0


def _report_file(path, raw, checksum, source=None):
    if not path.exists() and not path.is_symlink():
        # Keep ordinary private files as the fallback on filesystems without
        # copy-on-write support. A writer in one job cannot change another job's report.
        with tempfile.TemporaryDirectory(dir=path.parent) as staging:
            staged = Path(staging) / 'report.json'
            if source is None or not _clone(source, staged):
                with staged.open('xb') as stream:
                    stream.write(raw)
            staged.chmod(0o400)
            try:
                if os.name == 'nt':
                    move(staged, path)
                else:
                    os.link(staged, path)
            except FileExistsError:
                pass
    with os.fdopen(regular_files.open_readonly(path), 'rb') as stream:
        if hashlib.file_digest(stream, 'sha256').hexdigest() != checksum:
            raise ContractError('已有工作汇报副本已变化。')


def _report_cache(core, workflow, *, create):
    cache = _directory(Path(core.repository.path).parent, '.pipeline-report-cache', create=create)
    return _directory(cache, str(workflow), create=create)


def export_report(core, workflow, chat, document):
    from runteams_core.documents.document_export import export_document
    from runteams_core.employees.employee_workspaces import workspace

    raw, _, _ = export_document(core, document)
    checksum = hashlib.sha256(raw).hexdigest()
    name = f"{document['id']}-{checksum}.json"
    job = _directory(regular_files.storage_path(workspace(chat)), '.runteams')
    path = _directory(job, 'handoff-reports') / name
    source = None
    if sys.platform == 'darwin' and not path.exists():
        source = _report_cache(core, workflow, create=True) / name
        _report_file(source, raw, checksum)
    _report_file(path, raw, checksum, source)
    return {'path': str(path), 'sha256': checksum, 'access': 'read-copy'}


def _temporary_location(workflow, chat, visit):
    from runteams_core.employees.employee_workspaces import workspace

    return regular_files.storage_path(workspace(chat)) / '.runteams' / f'runteams-tmp-{workflow}-{chat}-{visit}'


def _temporary_path(workflow, chat, visit, *, create):
    path = _temporary_location(workflow, chat, visit)
    job = _directory(path.parent.parent, path.parent.name, create=create)
    return _directory(job, path.name, create=create)


def temporary_directory(core, connection, row, frozen):
    workflow, chat = row['id'], frozen['work_chat_id']
    if frozen.get('pipeline_submission'):
        raise ContractError('岗位已经提交结果。')
    visit = frozen['pipeline_visit']
    path = _temporary_path(workflow, chat, visit, create=True)
    if (chat, visit) not in _pending(connection, workflow):
        core.repository.event(f'workflow_run:{workflow}', TEMPORARY, {'chat': chat, 'visit': visit}, connection=connection)
    return {'path': str(path), 'remove_after': 'confirmed_delivery'}


def _mentions(text, name):
    return name in (text or '').casefold()


def _card_uses(core, connection, row, name):
    workflow = row['id']
    if any(_mentions(text, name) for text in (row['snapshot_json'], row['payload_json'])):
        return True
    for run in connection.execute('SELECT input_json,output_json FROM employee_runs WHERE workflow_run_id=?', (workflow,)):
        if any(_mentions(text, name) for text in run):
            return True
    if connection.execute("SELECT 1 FROM events WHERE type='workflow.external_delivery_linked' AND instr(lower(data_json),?)>0 LIMIT 1", (name,)).fetchone():
        return True
    for artifact in _artifact_refs(connection, workflow):
        if _mentions(artifact['ref'], name) or _mentions(artifact['meta_json'], name):
            return True
        document = core.historical_document_detail(artifact['id'])
        if document and _mentions(document.get('content'), name):
            return True
    return False


def _artifact_refs(connection, workflow):
    return connection.execute(
        "SELECT id,ref,meta_json,trashed_at FROM artifacts WHERE employee_run_id IN "
        "(SELECT id FROM employee_runs WHERE workflow_run_id=?) OR json_extract(meta_json,'$.workflow_id')=? "
        "OR json_extract(meta_json,'$.work_report.workflow_id')=?", (workflow, workflow, workflow),
    )


def _projects_using(names):
    def fail(error):
        raise error

    remaining = {name: tuple(name.encode(codec) for codec in ('utf-8', 'utf-16-le', 'utf-16-be'))
                 for name in names}
    if not remaining:
        return set()
    overlap = max(len(marker) for markers in remaining.values() for marker in markers) - 1
    for product in _MEDIA_PROJECT_ROOTS:
        root = Path.home() / 'Movies' / product / 'User Data' / 'Projects'
        if not root.exists():
            continue
        for directory, subdirs, files in os.walk(root, onerror=fail):
            if any((Path(directory) / child).is_symlink() for child in subdirs):
                return names
            for file in files:
                path = Path(directory) / file
                if path.suffix.lower() not in _PROJECT_METADATA:
                    continue
                with os.fdopen(regular_files.open_readonly(path), 'rb') as stream:
                    tail = b''
                    while block := stream.read(1024 * 1024):
                        content = tail + block.lower()
                        found = [name for name, markers in remaining.items() if any(marker in content for marker in markers)]
                        for name in found:
                            del remaining[name]
                        if not remaining:
                            return names
                        tail = content[-overlap:]
    return names - remaining.keys()


def _pending(connection, workflow):
    events = connection.execute('SELECT type,data_json FROM events WHERE stream=? AND type IN (?,?) ORDER BY id',
                                (f'workflow_run:{workflow}', TEMPORARY, CLEANED))
    result = set()
    for entry in events:
        registration = json.loads(entry['data_json'])
        job = registration['chat'], registration['visit']
        if entry['type'] == TEMPORARY:
            result.add(job)
        else:
            result.discard(job)
    return result


def _cleanup_row(connection, workflow):
    row = connection.execute(
        "SELECT w.*,t.payload_json FROM workflow_runs w JOIN tasks t ON t.id=w.task_id "
        "WHERE w.id=? AND w.state='completed' AND t.trashed_at IS NULL AND NOT EXISTS "
        "(SELECT 1 FROM device_work_restore_barriers b WHERE b.workflow_run_id=w.id)", (workflow,),
    ).fetchone()
    if row is None:
        return None
    frozen = json.loads(row['snapshot_json'])
    if (not frozen.get('pipeline_work') or (frozen.get('pipeline_execution') or {}).get('active')
            or frozen.get('pipeline_delivery_pending')):
        return None
    return row


def _cleanup_guard(connection, row):
    workflow = row['id']
    runs = connection.execute('SELECT input_json,output_json FROM employee_runs WHERE workflow_run_id=? ORDER BY id',
                              (workflow,)).fetchall()
    links = connection.execute(
        "SELECT id FROM events WHERE type='workflow.external_delivery_linked' AND instr(lower(data_json),?)>0 ORDER BY id",
        (f'runteams-tmp-{workflow}-',)).fetchall()
    return (row['snapshot_json'], row['payload_json'], set(_pending(connection, workflow)),
            sorted(tuple(item) for item in _artifact_refs(connection, workflow)),
            [tuple(item) for item in runs], [item[0] for item in links])


def _reclaim_root(core, *, create):
    return _directory(Path(core.repository.path).parent, '.pipeline-reclaim', create=create)


def _reclaim(path, destination, moved):
    if path.is_dir() and not path.is_symlink():
        if destination.exists() or destination.is_symlink():
            raise ContractError('临时目录正在清理。')
        path.rename(destination)
        moved.append((path, destination))


def _remove_reclaimed(path):
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)


def cleanup_confirmed(core, workflow):
    """Recheck the cleanup plan under a short write, then remove files unlocked."""
    from runteams_core.pipelines import external_deliveries

    try:
        with core.repository.storage.confirmation_lock(('pipeline-cleanup', workflow)):
            cache = Path(core.repository.path).parent / '.pipeline-report-cache' / str(workflow)
            reclaim_root = Path(core.repository.path).parent / '.pipeline-reclaim'
            if reclaim_root.exists() or reclaim_root.is_symlink():
                reclaim_root = _reclaim_root(core, create=False)
            cache_reclaim = reclaim_root / f'cache-{workflow}'
            with core.repository.read_snapshot() as connection:
                pending = sorted(_pending(connection, workflow))
                pending_names = {f'runteams-tmp-{workflow}-{chat}-{visit}' for chat, visit in pending}
                stale = (list(reclaim_root.glob(f'runteams-tmp-{workflow}-*-*')) if reclaim_root.is_dir() else [])
                row = _cleanup_row(connection, workflow)
                candidates = []
                guard = None
                if row is not None and (pending or cache.is_dir()):
                    if not external_deliveries.status(connection, workflow, json.loads(row['snapshot_json']))[1]:
                        guard = _cleanup_guard(connection, row)
                        for chat, visit in pending:
                            try:
                                path = _temporary_path(workflow, chat, visit, create=False)
                            except FileNotFoundError:
                                path = _temporary_location(workflow, chat, visit)
                            referenced = _card_uses(core, connection, row, path.name)
                            candidates.append((chat, visit, path, referenced))

            # Already committed reclaim entries can be removed even after the card restarts.
            _remove_reclaimed(cache_reclaim)
            for path in stale:
                if DIRECTORY_NAME.fullmatch(path.name) and path.name not in pending_names:
                    _remove_reclaimed(path)
            if guard is None:
                return

            external_refs = _projects_using({path.name for _, _, path, referenced in candidates if not referenced})
            jobs = [(chat, visit, path, referenced or path.name in external_refs)
                    for chat, visit, path, referenced in candidates]
            if not cache.is_dir() and not any(not kept or (reclaim_root / path.name).exists()
                                                for _, _, path, kept in jobs):
                return
            reclaim_root = _reclaim_root(core, create=True)
            moved = []
            discarded = []
            try:
                with core.repository.connect() as connection:
                    latest = _cleanup_row(connection, workflow)
                    if latest is None or _cleanup_guard(connection, latest) != guard:
                        return
                    if cache.is_dir():
                        _reclaim(_report_cache(core, workflow, create=False), cache_reclaim, moved)
                        discarded.append(cache_reclaim)
                    for chat, visit, path, keep in jobs:
                        reclaim = reclaim_root / path.name
                        if keep:
                            if reclaim.is_dir() and not reclaim.is_symlink() and not path.exists():
                                # Recover an interrupted move before a newly discovered reference uses it.
                                _directory(path.parent.parent, path.parent.name, create=False)
                                reclaim.rename(path)
                                moved.append((reclaim, path))
                            continue
                        if path.exists():
                            _reclaim(_temporary_path(workflow, chat, visit, create=False), reclaim, moved)
                        core.repository.event(f'workflow_run:{workflow}', CLEANED,
                                              {'chat': chat, 'visit': visit}, connection=connection)
                        discarded.append(reclaim)
            except BaseException:
                for original, destination in reversed(moved):
                    destination.rename(original)
                raise
            for path in discarded:
                _remove_reclaimed(path)
    except (ContractError, OSError, ValueError, sqlite3.Error):
        _log.warning('Could not reclaim temporary files for workflow %s', workflow, exc_info=True)


def recover_cleanup(core):
    with core.repository.read_snapshot() as connection:
        workflows = [row[0] for row in connection.execute(
            "SELECT w.id FROM workflow_runs w WHERE w.state='completed' AND EXISTS "
            "(SELECT 1 FROM events e WHERE e.stream='workflow_run:' || w.id AND e.type=? "
            "AND NOT EXISTS (SELECT 1 FROM events c WHERE c.stream=e.stream AND c.type=? AND c.id>e.id "
            "AND json_extract(c.data_json,'$.chat')=json_extract(e.data_json,'$.chat') "
            "AND json_extract(c.data_json,'$.visit')=json_extract(e.data_json,'$.visit')))", (TEMPORARY, CLEANED),
        )]
    cache = Path(core.repository.path).parent / '.pipeline-report-cache'
    cached = {int(path.name) for path in cache.iterdir() if path.name.isascii() and path.name.isdecimal()} if cache.is_dir() else set()
    reclaim = Path(core.repository.path).parent / '.pipeline-reclaim'
    reclaimed = set()
    if reclaim.exists() or reclaim.is_symlink():
        for path in _reclaim_root(core, create=False).iterdir():
            match = re.fullmatch(r'(?:cache-([0-9]+)|runteams-tmp-([0-9]+)-[0-9]+-[0-9]+)', path.name)
            if match:
                reclaimed.add(int(match[1] or match[2]))
    for workflow in sorted(set(workflows) | cached | reclaimed):
        cleanup_confirmed(core, workflow)

"""Scoped task deliverables and the desktop side of on-demand file transfers."""
from contextlib import contextmanager
from contextvars import copy_context
from base64 import b64decode
import hashlib
from io import BytesIO
import json
import mimetypes
import os
from pathlib import PurePosixPath
import re
import stat
import threading
import time
from uuid import UUID

from cryptography.exceptions import InvalidTag

from runteams_core.documents import rich_document_assets, rich_documents
from runteams_core.documents.document_export import export_document
from runteams_core.documents.document_service import Documents
from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.regular_files import open_beneath, storage_path
from runteams_core.foundation.transport.mobile_relay import RelayError, open_envelope, seal, seal_bytes


SNAPSHOT_FILES = 12
PAGE_FILES = 50
PART_BYTES = 1024 * 1024
READABLE = {'rich-document', 'markdown', 'plain-text', 'text', 'table', 'json', 'code'}
MISSING = '交付物已移除或暂时无法下载。'
CHANGED = '交付物已更新，请重新下载。'

# Saved workflow reports can be registered without an employee run.
_WORKFLOW = """coalesce(e.workflow_run_id,
    CASE WHEN json_extract(a.meta_json,'$.source')='pipeline_task_report'
         THEN json_extract(a.meta_json,'$.pipeline_task_report.workflow_id')
         ELSE coalesce(json_extract(a.meta_json,'$.work_report.workflow_id'),
                       json_extract(a.meta_json,'$.workflow_id'),
                       json_extract(a.meta_json,'$.workflow_run_id')) END)"""
_VISIBLE_FILES = f"""
    FROM artifacts a LEFT JOIN employee_runs e ON e.id=a.employee_run_id
    JOIN workflow_runs w ON w.id={_WORKFLOW}
    JOIN tasks t ON t.id=w.task_id
    WHERE a.trashed_at IS NULL AND t.trashed_at IS NULL
"""
_active = set()
_lock = threading.Lock()


def _document_item(workflow, target, name, *, kind='file', readable=False, downloadable=True,
                   path=None, size=0, position='', revision=1, created_at=None, revised_by_human=False):
    suffix = PurePosixPath(str(path or name).replace('\\', '/')).suffix.lower()
    return {'id': f'{workflow}/{target}', 'name': name[:240], 'kind': kind,
            'readable': readable, 'downloadable': downloadable, 'file_extension': suffix.removeprefix('.')[:16],
            'size': size, 'position_name': position, 'employee_name': '', 'revision': revision,
            'created_at': created_at, 'revised_by_human': revised_by_human}


def _saved_item(workflow, row, meta, position=''):
    kind = meta.get('content_model') or Documents.document_model_for_path(meta.get('path') or row['name'])
    deliverable = not meta.get('data_view') and bool(row['ref'])
    return _document_item(workflow, row['id'], row['name'], kind=kind, downloadable=deliverable,
        readable=deliverable and Documents.is_document_artifact(meta, row['name']) and kind in READABLE,
        path=meta.get('path'), size=int(meta.get('size') or 0), position=position,
        revision=meta.get('revision') or 1, created_at=row['created_at'], revised_by_human=meta.get('author') == 'human')


def _pipeline_items(core, connection, workflows):
    from runteams_core.employees.employee_chat_work import document_reader, work_artifacts
    from runteams_core.pipelines.pipeline_task_delivery import task_deliveries

    read_documents = document_reader(core, list(workflows))
    attempts = {}
    for row in connection.execute('SELECT workflow_run_id, input_json FROM employee_runs '
                                  'WHERE workflow_run_id IN (SELECT value FROM json_each(?)) ORDER BY id DESC',
                                  (json.dumps(list(workflows)),)):
        attempts.setdefault(row['workflow_run_id'], []).append(row)
    items = {}
    for identifier, (row, frozen) in workflows.items():
        artifacts, _ = work_artifacts(frozen, attempts.get(identifier, ()), identifier, read_documents)
        delivery = task_deliveries(core, connection, identifier, frozen, row['state'], row['cursor_key'], artifacts)
        items[identifier] = [
            _document_item(identifier, item['id'], item['name'], size=item['size'], downloadable=item['available'])
            if item.get('external') else _document_item(identifier, item['id'], item['name']) if 'asset_id' in item
            else _saved_item(identifier, item, item['meta_json']) for item in delivery['files']
        ]
        if delivery['show_report']:
            items[identifier].append(_document_item(identifier, 'report', delivery.get('report_name') or row['title'],
                                                     kind='rich-document', readable=True))
    return items


def documents(core, connection, workflows):
    pipelines, independent = {}, []
    for row in connection.execute('SELECT w.id,w.state,w.cursor_key,w.snapshot_json,t.title '
                                  'FROM workflow_runs w JOIN tasks t ON t.id=w.task_id WHERE t.trashed_at IS NULL '
                                  'AND w.id IN (SELECT value FROM json_each(?))', (json.dumps(workflows),)):
        frozen = json.loads(row['snapshot_json'])
        if (frozen.get('pipeline_work') or {}).get('reference'):
            pipelines[row['id']] = (row, frozen)
        else:
            independent.append(row['id'])
    results = _pipeline_items(core, connection, pipelines) if core is not None and pipelines else {}
    if not independent:
        return results

    rows = connection.execute(f"""
        SELECT a.id,a.name,a.ref,a.created_at,a.meta_json,e.position_key,w.id AS workflow
        {_VISIBLE_FILES} AND w.id IN (SELECT value FROM json_each(?))
        ORDER BY a.id DESC
    """, (json.dumps(independent),))
    roots = set()
    for row in rows:
        meta = json.loads(row['meta_json'])
        workflow = row['workflow']
        root = workflow, meta.get('revision_of') or row['id']
        if root in roots:
            continue
        roots.add(root)
        results.setdefault(workflow, []).append(_saved_item(workflow, row, meta, row['position_key'] or ''))
    return results


def _report_detail(core, workflow, reference):
    from runteams_core.pipelines.pipeline_task_report import open_report
    saved = open_report(core, reference, workflow)
    return core.document_detail(saved['document_id'], refresh_task_report=False)


def _report_reference(connection, workflow):
    row = connection.execute('SELECT snapshot_json FROM workflow_runs WHERE id=?', (workflow,)).fetchone()
    return json.loads(row['snapshot_json'])['pipeline_work']['reference']


def read_document(core, workflow, target, offset):
    with core.repository.read_snapshot() as connection:
        entry = next((item for item in documents(core, connection, [workflow]).get(workflow, ())
                      if item['id'] == target and item['readable']), None)
        if not entry:
            raise ContractError('交付物已更新、移除或需要在电脑上打开。')
        key = target.split('/', 1)[1]
        reference = _report_reference(connection, workflow) if key == 'report' else None
    detail = _report_detail(core, workflow, reference) if reference else core.historical_document_detail(key)
    if not detail:
        raise ContractError('交付物已移除。')
    body = detail['content']
    if entry['kind'] == rich_documents.MODEL:
        body = rich_documents.narrative(json.loads(body))
    if type(offset) is not int or not 0 <= offset <= len(body):
        raise ContractError('文档分页位置已失效，请重新打开文档。')
    # Leave room for escaping and encryption in the relay receipt.
    clipped = body[offset:offset + 6000]
    next_offset = offset + len(clipped)
    return {'ok': True, 'document': {'name': entry['name'], 'content': clipped, 'truncated': next_offset < len(body),
            'message': '', 'nextOffset': next_offset if next_offset < len(body) else None}}


def _file_row(core, workflow, artifact):
    with core.repository.read_snapshot() as connection:
        row = connection.execute(
            f"SELECT a.id,a.ref,a.name,a.meta_json {_VISIBLE_FILES} AND w.id=? AND a.id=?", (workflow, artifact)
        ).fetchone()
    if not row or not row['ref'] or json.loads(row['meta_json']).get('data_view'):
        raise ContractError(MISSING)
    return row


def _file_identity(info):
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


@contextmanager
def _source(core, row):
    meta = json.loads(row['meta_json'])
    if meta.get('content_model') == rich_documents.MODEL:
        detail = core.historical_document_detail(row['id'])
        if detail is None:
            raise ContractError(MISSING)
        raw, name, mime = export_document(core, detail)
        yield BytesIO(raw), name, mime, len(raw), hashlib.sha256(raw).hexdigest(), None
        return

    directory = storage_path(core.root / 'artifacts').absolute()
    root = directory.resolve()
    try:
        path = storage_path(row['ref']).absolute()
        parts = path.relative_to(directory if path.is_relative_to(directory) else root).parts
        descriptor = open_beneath(root, parts)
    except (OSError, ValueError) as exc:
        raise ContractError(MISSING) from exc
    with os.fdopen(descriptor, 'rb') as file:
        info = os.fstat(file.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise ContractError(MISSING)
        identity = _file_identity(info)
        stored_name = PurePosixPath(str(meta.get('path') or parts[-1]).replace('\\', '/'))
        name = PurePosixPath(row['name'].replace('\\', '/')).name or stored_name.name
        if stored_name.suffix and not name.casefold().endswith(stored_name.suffix.casefold()):
            name += stored_name.suffix
        mime = mimetypes.guess_type(name)[0] or 'application/octet-stream'
        version = hashlib.sha256(repr((row['id'], identity)).encode()).hexdigest()
        yield file, name, mime, info.st_size, version, identity


@contextmanager
def _transfer_source(core, workflow, target):
    with core.repository.read_snapshot() as connection:
        items = documents(core, connection, [workflow]).get(workflow, ())
        if not any(item['id'] == target and item['downloadable'] for item in items):
            raise ContractError(MISSING)
        key = target.split('/', 1)[1]
        if key.startswith('external:'):
            from runteams_core.pipelines.external_deliveries import open_registered

            row = connection.execute('SELECT snapshot_json FROM workflow_runs WHERE id=?', (workflow,)).fetchone()
            frozen = json.loads(row['snapshot_json'])
            with open_registered(connection, workflow, frozen, key.removeprefix('external:')) as (file, record):
                identity = _file_identity(os.fstat(file.fileno()))
                yield (file, record['name'], record['mime'], record['identity'][2], record['sha256'], identity), None
            return
        reference = _report_reference(connection, workflow) if key == 'report' else None
    if reference:
        detail = _report_detail(core, workflow, reference)
        if not detail:
            raise ContractError(MISSING)
        raw, name, mime = export_document(core, detail)
        yield (BytesIO(raw), name, mime, len(raw), hashlib.sha256(raw).hexdigest(), None), None
    elif key.startswith('attachment:'):
        _, document, asset = key.split(':', 2)
        value = rich_document_assets.read(core, document, asset)
        raw = b64decode(value['data'].partition(',')[2], validate=True)
        yield (BytesIO(raw), value['name'], value['type'], len(raw), asset, None), None
    else:
        row = _file_row(core, workflow, int(key))
        with _source(core, row) as source:
            yield source, row


def _send_info(relay, state, transfer, value):
    relay.request('PUT', state, f'/files/{transfer}/info', {
        'envelope': seal(state, 'file-info', transfer, value), 'failed': not value['ok'],
    })


def _upload_part(relay, state, transfer, part, body, check_scope):
    deadline = time.monotonic() + 65
    path = f'/files/{transfer}/parts/{part}'
    payload = seal_bytes(state, 'file-part', f'{transfer}:{part}', body)
    while True:
        check_scope()
        try:
            relay.put_file_part(state, path, payload)
            return
        except RelayError as exc:
            if exc.status not in (425, 502, 503, 504) or time.monotonic() >= deadline:
                raise
            time.sleep(.25)


def _send_file(relay, state, transfer, access, check_scope, request, workflow):
    target, offset, expected = request['target'], request['offset'], request['version']
    if not isinstance(target, str) or not target.startswith(f'{workflow}/'):
        raise ContractError(MISSING)
    if type(offset) is not int or offset < 0 or not isinstance(expected, str):
        raise ContractError('下载位置无效，请重新下载。')
    with access() as core, _transfer_source(core, workflow, target) as (source, row):
        file, name, mime, size, version, identity = source
        # A partial belongs to a specific saved version. Start at zero if it changed.
        start = offset if expected == version and offset <= size and (offset % PART_BYTES == 0 or offset == size) else 0
        _send_info(relay, state, transfer, {
            'ok': True, 'name': name, 'mime': mime, 'size': size, 'version': version, 'offset': start,
        })
        file.seek(start)
        for part, position in enumerate(range(start, size, PART_BYTES)):
            check_scope()
            if row:
                current = _file_row(core, workflow, row['id'])
                if current['ref'] != row['ref']:
                    raise ContractError(MISSING)
            length = min(PART_BYTES, size - position)
            body = file.read(length)
            if len(body) != length or identity and _file_identity(os.fstat(file.fileno())) != identity:
                raise ContractError(CHANGED)
            _upload_part(relay, state, transfer, part, body, check_scope)


def _run(relay, state, transfer, envelope, access, check_scope):
    try:
        request = open_envelope(state, 'file-request', transfer, envelope)
        workflow = request['workflow']
        if not isinstance(workflow, str) or not re.fullmatch(r'[1-9][0-9]{0,15}', workflow):
            raise ContractError('任务编号无效。')
        workflow = int(workflow)
        if request['kind'] == 'list' and set(request) - {'before'} == {'kind', 'workflow'}:
            before = request.get('before')
            if before is not None and (not isinstance(before, str) or not before.startswith(f'{workflow}/')):
                raise ContractError('交付物列表已更新，请刷新。')
            with access() as core, core.repository.read_snapshot() as connection:
                rows = documents(core, connection, [workflow]).get(workflow, [])
                if before:
                    cursor = next((index for index, row in enumerate(rows) if row['id'] == before), None)
                    if cursor is None:
                        raise ContractError('交付物列表已更新，请刷新。')
                    rows = rows[cursor + 1:]
                page = rows[:PAGE_FILES]
            check_scope()
            _send_info(relay, state, transfer, {'ok': True, 'items': page, 'has_more': len(rows) > len(page)})
        elif request['kind'] == 'download' and set(request) == {'kind', 'workflow', 'target', 'offset', 'version'}:
            _send_file(relay, state, transfer, access, check_scope, request, workflow)
        else:
            raise ContractError('下载请求无效。')
    except (RelayError, ContractError, InvalidTag, OSError, PermissionError, KeyError, ValueError, TypeError) as exc:
        if isinstance(exc, RelayError) and exc.status in (404, 410):
            return
        try:
            _send_info(relay, state, transfer, {
                'ok': False, 'error': str(exc) if isinstance(exc, ContractError) else '下载已中断，请重试。',
            })
        except RelayError:
            pass
    finally:
        with _lock:
            _active.discard(state['link'])


def poll(relay, state, access, check_scope):
    """Discover a request on the usual sync cycle, then stream away from that loop."""
    try:
        item = relay.request('GET', state, '/files')
    except RelayError as exc:
        # Existing v1 services still carry snapshots and operations.
        if exc.status == 404:
            return
        raise
    if not item:
        return
    transfer = str(UUID(item['id']))
    with _lock:
        if state['link'] in _active or len(_active) >= 8:
            return
        _active.add(state['link'])
    context = copy_context()
    threading.Thread(target=context.run,
                     args=(_run, relay, dict(state), transfer, item['envelope'], access, check_scope),
                     name='mobile-file-transfer', daemon=True).start()

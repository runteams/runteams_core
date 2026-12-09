"""References to original files owned by a particular pipeline delivery."""
from contextlib import contextmanager
import hashlib
import json
import mimetypes
import os
from pathlib import Path, PurePosixPath
import re
import stat

from runteams_core.foundation import regular_files
from runteams_core.foundation.contracts import ContractError


KEY = re.compile(r'[a-z][a-z0-9_-]{0,79}')
LINKED = 'workflow.external_delivery_linked'
REMOVED = 'workflow.external_delivery_removed'
LEGACY_VIDEO = {'bilibili': 'B 站正式成片', 'douyin': '抖音正式成片'}
PREVIEW_SUFFIXES = {'.html', '.htm', '.csv', '.tsv'}
PREVIEW_LIMIT = 2 * 1024 * 1024


class ExternalDeliveryRelocationRequired(ContractError):
    """The registered file can no longer be read from its original location."""


def requirements(frozen):
    graph = (frozen.get('pipeline_work') or {}).get('asset', {}).get('pipeline', {})
    policy = graph.get('delivery')
    if not policy:
        return {}
    parameter = policy['parameter']
    default = next((field.get('default') for field in graph.get('parameters', []) if field['key'] == parameter), None)
    goal = frozen.get('pipeline_input', {}).get('parameters', {}).get(parameter) or default
    fields = {field['key']: field for field in graph.get('parameters', [])}
    result = {}
    for section_key in policy['goals'].get(goal, []):
        section = policy['sections'][section_key]
        output = section['output']
        field = fields.get(output.split('.')[0], {})
        files = section.get('required_files', {})
        # Earlier published video teams use this portable output field.
        legacy = output == 'export_package.report' and not files
        for key, title in (LEGACY_VIDEO if legacy else files).items():
            result[key] = {'title': title, 'writers': field.get('writers', []), 'mp4': legacy}
    return result


def _stream_id(workflow):
    return f'workflow_run:{workflow}'


def _identity(info):
    return [info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns]


@contextmanager
def _file(root, parts):
    root = Path(root)
    try:
        if not root.is_absolute() or root.resolve(strict=True) != root:
            raise OSError('Invalid directory')
        stream = os.fdopen(regular_files.open_beneath(root, parts), 'rb')
    except (OSError, RuntimeError, ValueError) as error:
        raise ContractError('原文件不可用，请重新定位。') from error
    with stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or not info.st_size:
            raise ContractError('请选择非空的普通文件。')
        yield stream, info


def _record(root, parts, *, video=False):
    from runteams_core.pipelines.pipeline_intermediates import DIRECTORY_NAME

    if any(DIRECTORY_NAME.fullmatch(part) for part in Path(root).parts + tuple(parts)):
        raise ContractError('请先把正式交付文件保存到持久位置。')
    name = parts[-1]
    mime = mimetypes.guess_type(name)[0] or 'application/octet-stream'
    with _file(root, parts) as (stream, info):
        if video:
            if Path(name).suffix.lower() != '.mp4' or stream.read(12)[4:8] != b'ftyp':
                raise ContractError('请登记导出的正式 MP4 文件。')
            stream.seek(0)
        sha = hashlib.file_digest(stream, 'sha256').hexdigest()
        if _identity(os.fstat(stream.fileno())) != _identity(info):
            raise ContractError('文件仍在写入，请等导出结束后再登记。')
    return {'root': str(root), 'parts': list(parts), 'name': name, 'mime': mime,
            'identity': _identity(info), 'sha256': sha}


def _previewable(record):
    return Path(record['name']).suffix.lower() in PREVIEW_SUFFIXES


def _matches(record, stream, info):
    if record['identity'] == _identity(info):
        return True
    # A metadata-only change does not invalidate a small, byte-identical document.
    if not _previewable(record) or info.st_size != record['identity'][2] or info.st_size > PREVIEW_LIMIT:
        return False
    value = stream.read(PREVIEW_LIMIT + 1)
    stream.seek(0)
    return _identity(os.fstat(stream.fileno())) == _identity(info) and hashlib.sha256(value).hexdigest() == record['sha256']


def _available(record):
    try:
        with _file(record['root'], record['parts']) as (stream, info):
            return _matches(record, stream, info)
    except ContractError:
        return False


def _links(connection, workflow, accepted):
    if not accepted:
        return {}
    latest = {}
    for row in connection.execute('SELECT type,data_json FROM events WHERE stream=? AND type IN (?,?) ORDER BY id',
                                  (_stream_id(workflow), LINKED, REMOVED)):
        event = json.loads(row['data_json'])
        if event['run'] not in accepted:
            continue
        if row['type'] == LINKED:
            latest[event['key']] = event
        else:
            latest.pop(event['key'], None)
    return latest


def _accepted(frozen):
    return set(frozen.get('pipeline_lineage') or [])


def _visible_links(connection, workflow, frozen):
    links = _links(connection, workflow, _accepted(frozen))
    required = requirements(frozen)
    if not links or not required:
        return links
    positions = dict(connection.execute('SELECT id,position_key FROM employee_runs WHERE workflow_run_id=?', (workflow,)))
    return {key: item for key, item in links.items()
            if key not in required or positions.get(item['run']) in required[key]['writers']}


def status(connection, workflow, frozen):
    required = requirements(frozen)
    links = _visible_links(connection, workflow, frozen)
    if not required and not links:
        return [], []
    files = [{'id': 'external:' + key, 'external': True, 'key': key, 'name': item['name'],
              'mime': item['mime'], 'size': item['identity'][2], 'available': _available(item)}
             for key, item in links.items()]
    available = {file['key'] for file in files if file['available']}
    missing = [{'key': key, 'title': spec['title'], 'linked': key in links}
               for key, spec in required.items() if key not in available]
    return files, missing


@contextmanager
def open_registered(connection, workflow, frozen, key):
    record = _visible_links(connection, workflow, frozen).get(key)
    if not record:
        raise ContractError('交付文件未登记。')
    with _file(record['root'], record['parts']) as (stream, info):
        if not _matches(record, stream, info):
            raise ContractError('原文件已移动或变化，请重新定位。')
        yield stream, record


def _save_link(core, connection, workflow, run, key, record):
    core.repository.event(_stream_id(workflow), LINKED, {'run': run, 'key': key, **record}, connection=connection)


def register(core, connection, row, frozen, arguments):
    from runteams_core.employees.employee_context import current as employee_context

    key, field, name = (arguments[k] for k in ('delivery_key', 'directory_field', 'path'))
    if (not isinstance(key, str) or not KEY.fullmatch(key) or not isinstance(field, str)
            or not isinstance(name, str) or len(name) > 2000):
        raise ContractError('交付文件参数无效。')
    spec = requirements(frozen).get(key)
    if spec and frozen['pipeline_work']['position_key'] not in spec['writers']:
        raise PermissionError('这项正式交付由原定的产出岗位登记。')
    if frozen.get('pipeline_submission'):
        raise ContractError('岗位结果已提交，本次交付文件已固定。')
    relative = PurePosixPath(name)
    if not relative.parts or relative.is_absolute() or '..' in relative.parts or '\\' in name:
        raise ContractError('请使用相对于已配置导出目录的文件路径。')
    if field == 'work_output':
        from runteams_core.conversations.conversation_folders import runtime
        from runteams_core.employees.employee_workspaces import workspace

        chat = frozen['work_chat_id']
        root = Path(runtime(chat, workspace(chat))) / 'output'
    else:
        definition = employee_context().package_asset(frozen['package'])['employee'].get('configuration') or {}
        config = frozen.get('configuration') or {}
        allowed = any(item['key'] == field and item['type'] == 'directory_path'
                      for group in definition.get('groups', []) for item in group['fields'])
        if not allowed or config.get('states', {}).get(field) != 'configured':
            raise PermissionError('请选择当前岗位已配置的导出目录。')
        root = config['values'][field]
    try:
        directory = Path(root).resolve(strict=True)
    except OSError as error:
        raise ContractError('当前岗位配置的导出目录不可用。') from error
    record = _record(directory, relative.parts, video=bool(spec and spec['mp4']))
    run = frozen['employee_run_id']
    current = _links(connection, row['id'], {run}).get(key)
    if not current or any(current.get(k) != v for k, v in record.items()):
        _save_link(core, connection, row['id'], run, key, record)
    return {'id': 'external:' + key, 'name': record['name'], 'sha256': record['sha256']}


def _producer(connection, workflow, frozen, spec):
    for run in reversed(frozen.get('pipeline_lineage') or []):
        accepted = connection.execute('SELECT position_key FROM employee_runs WHERE id=? AND workflow_run_id=? AND state=\'completed\'',
                                      (run, workflow)).fetchone()
        if accepted and accepted['position_key'] in spec['writers']:
            return run
    raise ContractError('原岗位交付结果尚未验收。')


def _read_work(connection, workflow, reference):
    from runteams_core.pipelines.source_pipeline_flow import _row
    row = _row(connection, workflow)
    frozen = json.loads(row['snapshot_json'])
    if (frozen.get('pipeline_work') or {}).get('reference') != reference:
        raise PermissionError('交付文件不属于当前智能体团队。')
    return row, frozen


def command(core, data):
    from runteams_core.conversations.chat_attachments import choose_location
    from runteams_core.foundation import file_manager
    from runteams_core.pipelines import pipeline_references, source_pipeline_flow as flow

    if set(data) != {'reference', 'workflow_id', 'delivery_key', 'action'}:
        raise ContractError('交付文件操作无效。')
    reference = pipeline_references.checked_reference(data['reference'])
    workflow, key, action = (data[k] for k in ('workflow_id', 'delivery_key', 'action'))
    if (type(workflow) is not int or not 0 < workflow < 2**53 or not isinstance(key, str) or not KEY.fullmatch(key)
            or action not in ('preview', 'open', 'download', 'reveal', 'locate', 'trash')):
        raise ContractError('交付文件操作无效。')
    with core.repository.read_snapshot() as connection:
        row, frozen = _read_work(connection, workflow, reference)
        current = _visible_links(connection, workflow, frozen).get(key)
        spec = requirements(frozen).get(key)
        if not current and not (action == 'locate' and spec and row['state'] in ('completed', 'blocked', 'paused')):
            raise ContractError('交付文件未登记。')

    if action == 'preview':
        if not _previewable(current):
            raise ContractError('此格式暂不支持预览。')
        try:
            with _file(current['root'], current['parts']) as (stream, info):
                if info.st_size != current['identity'][2]:
                    raise ContractError('交付文件大小已变化。')
                if info.st_size > PREVIEW_LIMIT:
                    return {'ok': True, 'too_large': True}
                value = stream.read(PREVIEW_LIMIT + 1)
                if hashlib.sha256(value).hexdigest() != current['sha256']:
                    raise ContractError('交付文件内容已变化。')
        except ContractError as error:
            raise ExternalDeliveryRelocationRequired('原文件已移动或变化，请重新定位。') from error
        return {'ok': True, 'text': value.decode('utf-8-sig', errors='replace')}

    if action in ('open', 'download', 'reveal'):
        directory = choose_location('folder', '选择保存交付文件的位置') if action == 'download' else None
        if action == 'download' and not directory:
            return {'cancelled': True}
        with core.repository.read_snapshot() as connection:
            _, frozen = _read_work(connection, workflow, reference)
            if _visible_links(connection, workflow, frozen).get(key) != current:
                raise ContractError('交付文件已更新，请重新打开任务卡。')
            with _file(current['root'], current['parts']) as (stream, info):
                if not _matches(current, stream, info):
                    raise ContractError('原文件已移动或变化，请重新定位。')
                path = str(Path(current['root']).joinpath(*current['parts']))
                if action == 'download':
                    from runteams_core.conversations.asset_sources import _write_original
                    _write_original(stream, current['name'], info.st_size, current['sha256'], directory)
                elif action == 'open' and Path(path).suffix.lower() in (
                        '.mp4', '.mov', '.m4v', '.webm', '.mp3', '.m4a', '.wav', '.flac', '.pdf',
                        '.png', '.jpg', '.jpeg', '.gif', '.webp', '.txt', '.md', '.csv', '.xlsx', '.docx', '.pptx'):
                    file_manager.open_path(path)
                else:
                    file_manager.reveal(path)
        return {'ok': True}

    if action == 'locate':
        selected = choose_location('file', '定位原交付文件' if current else '选择正式交付文件')
        if not selected:
            return {'cancelled': True}
        path = Path(selected)
        record = _record(path.parent.resolve(strict=True), (path.name,), video=bool(spec and spec['mp4']))
        if current and record['sha256'] != current['sha256']:
            raise ContractError('所选文件与原交付版本不一致。请选择原文件。')
    with core.repository.connect() as connection:
        connection.execute('BEGIN IMMEDIATE')
        row, frozen = _read_work(connection, workflow, reference)
        if _visible_links(connection, workflow, frozen).get(key) != current:
            raise ContractError('交付文件已更新，请重新打开任务卡。')
        if action == 'trash':
            if spec and row['state'] in ('blocked', 'paused') and frozen.get('pipeline_delivery_pending'):
                raise ContractError('这份文件是结单所需的正式交付。')
            core.repository.event(_stream_id(workflow), REMOVED, {'run': current['run'], 'key': key}, connection=connection)
        else:
            if (frozen.get('pipeline_execution') or {}).get('active') and frozen.get('pipeline_delivery_pending'):
                raise ContractError('等待原岗位收尾后再登记文件。')
            fresh_spec = requirements(frozen).get(key)
            if not current and not fresh_spec:
                raise ContractError('正式交付目标已变更，请重新打开任务卡。')
            run = current['run'] if current else _producer(connection, workflow, frozen, fresh_spec)
            _save_link(core, connection, workflow, run, key, record)
            if (pending := frozen.get('pipeline_delivery_pending')) and not status(connection, workflow, frozen)[1]:
                if flow._save(core, connection, row, frozen, 'completed', pending['cursor']) == 'completed':
                    core.repository.event(_stream_id(workflow), 'workflow.completed',
                                          {'position_key': pending['cursor']}, connection=connection)
    if action == 'locate':
        from runteams_core.pipelines.pipeline_intermediates import cleanup_confirmed
        cleanup_confirmed(core, workflow)
    return {'ok': True}

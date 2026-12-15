"""Account-local working folders. Asset materialization stays in managed storage."""
from contextlib import contextmanager, nullcontext
import hashlib
import json
import os
from pathlib import Path
import subprocess
import threading
import uuid

from runteams_core.foundation import file_locks
from runteams_core.foundation.durable_files import publish_json
from runteams_core.storage import device_data

_lock = threading.RLock()


def _source_employee(item):
    return (item and item.get('kind') == 'employee_design'
            and (item.get('context') or {}).get('creator_employee_source'))


def session(chat_id=None):
    from runteams_core.storage import product_store as store
    if not device_data.personal():
        raise PermissionError('请在个人工作区选择工作文件夹。')
    if chat_id in (None, '', 'new'):
        return None
    if not str(chat_id).isdigit() or not device_data.contains(int(chat_id)):
        raise PermissionError('本机对话不存在。')
    # Folder checks only need to know whether the conversation has started.
    item = store.get_chat(int(chat_id), message_limit=1)
    if not item or item.get('scope_pipeline_id') or item.get('scope_run_id'):
        raise PermissionError('此对话不支持更换工作文件夹。')
    if _source_employee(item):
        from runteams_core.authoring.creator_local_authoring import source
        source(item)
    elif item['kind'] != 'general':
        raise PermissionError('此对话不支持更换工作文件夹。')
    return item


def context_key(item):
    context = (item or {}).get('context') or {}
    if _source_employee(item):
        from runteams_core.employees.employee_context import current as employee_context
        value = {'employee': employee_context().verify_authoring(item)}
    elif (item or {}).get('subject_type') == 'employee':
        reference = context.get('employee_binding') or context.get('employee_reference') or (context.get('local_employee_package') or {}).get('reference')
        if not reference:
            raise ValueError('\u5458\u5de5\u5b8c\u6574\u8eab\u4efd\u672a\u80fd\u786e\u8ba4\uff0c\u8bf7\u4ece\u5458\u5de5\u76ee\u5f55\u91cd\u65b0\u6253\u5f00\u3002')
        value = {'employee': reference}
    else:
        value = {'general': True}
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


@contextmanager
def records(expected=None):
    scope = device_data.identity()
    if expected is not None:
        device_data.check(expected)
    root = device_data.root() / 'conversation-folders'
    root.mkdir(mode=0o700, exist_ok=True)
    if root.is_symlink():
        raise ValueError('工作文件夹记录目录无效。')
    with _lock, file_locks.held(root / '.lock'):
        path = root / 'folders.json'
        if path.is_symlink():
            raise ValueError('工作文件夹记录无效。')
        value = json.loads(path.read_text(encoding='utf-8')) if path.exists() else {'defaults': {}, 'chats': {}}
        if not isinstance(value, dict) or set(value) != {'defaults', 'chats'} or any(not isinstance(value[k], dict) for k in value):
            raise ValueError('工作文件夹记录无效，请检查本机数据。')
        before = json.dumps(value, sort_keys=True)
        yield value
        device_data.check(scope)
        if json.dumps(value, sort_keys=True) != before:
            publish_json(path, value, replace=True)


def original(item):
    from runteams_core.storage import product_store as store
    if item and item.get('subject_type') == 'employee' and not _source_employee(item):
        from runteams_core.employees.employee_context import current as employee_context
        return str(employee_context().workspace(item['id']))
    return store.assistant_workspace()


def _chat_key(item):
    return device_data.epoch(item['id']) if item else None


def _chosen(data, item):
    key = _chat_key(item)
    if key and key in data['chats']:
        return data['chats'][key]
    # A previously started chat has its original directory, irrespective of later defaults.
    if not item or not item.get('messages'):
        selected = data['defaults'].get(context_key(item))
        if selected:
            return selected
    return {'id': 'managed', 'path': original(item), 'custom': False}


def present(choice, item):
    path = Path(choice['path'])
    exists = path.is_dir() and os.access(path, os.R_OK | os.W_OK | os.X_OK)
    home = str(Path.home())
    display = '~' + str(path)[len(home):] if str(path) == home or str(path).startswith(home + os.sep) else str(path)
    return {**choice, 'display_path': display, 'name': path.name or str(path),
            'available': exists, 'started': bool((item or {}).get('messages') or choice.get('sealed'))}


def read(chat_id=None, *, expected=None):
    scope = expected or device_data.identity()
    item = session(chat_id)
    with records(scope) as data:
        return present(_chosen(data, item), item)


def bind(chat_id, selection_id, *, expected=None):
    scope = expected or device_data.identity()
    from runteams_core.storage import product_store as store
    if not str(chat_id).isdigit():
        raise ValueError('对话编号无效。')
    with store.chat_lock(int(chat_id)):
        item = session(chat_id)
        if not item:
            raise ValueError('请先创建对话。')
        with records(scope) as data:
            choice = _chosen(data, item)
            if choice['id'] != selection_id:
                raise ValueError('工作文件夹已变化，请重新选择后发送。')
            state = present(choice, item)
            if not state['available']:
                raise ValueError('工作文件夹不可用，请重新选择。')
            data['chats'][_chat_key(item)] = {**choice, 'sealed': True}
            return state


class InvalidWorkDirectory(ValueError):
    pass


def checked_directory(value):
    try:
        path = Path(value)
        if str(value).startswith('~/'):
            path = path.expanduser()
        if path.is_absolute():
            path = path.resolve(strict=True)
            if path.is_dir() and os.access(path, os.R_OK | os.W_OK | os.X_OK):
                return str(path)
    except (OSError, RuntimeError, ValueError):
        pass
    raise InvalidWorkDirectory('请输入当前可读写的绝对目录。')


def prepared_task_directory(chat_id, directory, operation_id):
    return {'origin': device_data.epoch(chat_id),
            'choice': {'id': operation_id, 'path': checked_directory(directory), 'custom': True, 'sealed': True}}


def bind_prepared_task_directory(chat_id, directory, workflow_id, task_id, operation_id):
    from runteams_core.storage import product_store as store

    with store.chat_lock(chat_id):
        item = session(chat_id)
        if (not item or item.get('messages')
                or item.get('context', {}).get('employee_work') != {'workflow_id': workflow_id, 'task_id': task_id}):
            raise PermissionError('原工作对话已开始或归属已变化，请重新查看任务。')
        selection = prepared_task_directory(chat_id, directory, operation_id)
        # Only this prepared conversation gets the explicit selection.
        with records() as data:
            data['chats'][selection['origin']] = selection['choice']
        return selection


def bind_team_task_directory(chat_id, directory, task_id):
    """Seal a new team task conversation to its goal workspace before its first turn."""
    from runteams_core.storage import product_store as store

    with store.chat_lock(chat_id):
        item = session(chat_id)
        if (not item or item.get('messages')
                or (item.get('context') or {}).get('team_task', {}).get('task_id') != task_id):
            raise PermissionError('团队任务对话已开始或归属已变化。')
        selection = prepared_task_directory(chat_id, directory, 'team-task-{}'.format(task_id))
        with records() as data:
            data['chats'][selection['origin']] = selection['choice']
        return selection


def _change(chat_id, scope, *, selected=None, selection_id=None):
    """Change only the idle conversation. A queued assignment keeps its exact grant."""
    from runteams_core.storage import device_runtime_links
    device_data.check(scope)
    item = session(chat_id)
    with records(scope) as data:
        previous = _chosen(data, item)
        default = context_key(item)
        if selected is None:
            if previous['id'] != selection_id:
                raise ValueError('工作文件夹已变化，请重新读取。')
            if data['defaults'].get(default, {}).get('id') == selection_id:
                data['defaults'].pop(default)
            selected = {'id': 'managed', 'path': original(item), 'custom': False}
        else:
            data['defaults'][default] = selected

        if item:
            key = _chat_key(item)
            started = bool(item.get('messages') or previous.get('sealed'))
            if started:
                if previous.get('custom') and previous.get('sealed'):
                    data['chats'][key + ':' + previous['id']] = previous
                selected = {**selected, 'sealed': True}
                if previous['path'] != selected['path'] or previous['custom'] != selected['custom']:
                    # A native thread and its Python binding cannot move to another CWD.
                    # Retire the handle before publishing the new directory. Keep the transcript.
                    with device_data.connect() as connection:
                        device_runtime_links.reset(connection, item['id'])
                    selected['environment_id'] = uuid.uuid4().hex
                elif 'environment_id' in previous:
                    selected['environment_id'] = previous['environment_id']
            data['chats'][key] = selected
        return {'folder': present(selected, item), 'new_conversation': False}


def pick(chat_id=None, *, expected=None, cancel_event=None, change_guard=nullcontext):
    from runteams_core.conversations import chat_attachments
    scope = expected or device_data.identity()
    device_data.check(scope)
    with change_guard():
        session(chat_id)
    paths = chat_attachments.pick_native_paths('folder', work_folder=True, cancel_event=cancel_event)
    device_data.check(scope)
    if not paths:
        return {'cancelled': True}
    if len(paths) != 1:
        raise ValueError('请选择一个工作文件夹。')
    try:
        path = checked_directory(paths[0])
    except InvalidWorkDirectory as error:
        raise ValueError('工作文件夹不可用，请重新选择。') from error
    choice = {'id': uuid.uuid4().hex, 'path': path, 'custom': True}
    # The native panel may stay open while another window starts a reply.
    with change_guard():
        return _change(chat_id, scope, selected=choice)


def clear(chat_id=None, selection_id=None, *, expected=None):
    """Restore the conversation's managed directory without touching project files."""
    return _change(chat_id, expected or device_data.identity(), selection_id=selection_id)


def open_folder(chat_id, selection_id, *, expected=None):
    scope = expected or device_data.identity()
    item = session(chat_id)
    with records(scope) as data:
        choice = _chosen(data, item)
        if choice['id'] != selection_id or not present(choice, item)['available']:
            raise ValueError('工作文件夹已变化或不可用，请重新读取。')
        path = choice['path']
    device_data.check(scope)
    from runteams_core.foundation import file_manager
    try:
        file_manager.open_path(path)
    except (OSError, subprocess.SubprocessError) as exc:
        raise ValueError('工作文件夹未能打开，请重试。') from exc
    return {'opened': True}


def runtime(chat_id, fallback):
    """Freeze only this chat's CWD; never rematerialize assets into a selected folder."""
    scope = device_data.identity()
    item = session(chat_id)
    with records(scope) as data:
        choice = data['chats'].get(_chat_key(item))
        if choice is None:
            # Existing/other callers retain the actual runtime's original directory.
            choice = {'id': 'managed', 'path': str(fallback), 'custom': False, 'sealed': True}
            data['chats'][_chat_key(item)] = choice
        if not present(choice, item)['available']:
            raise ValueError('工作文件夹不可用，请重新选择。')
        return choice['path']


def authoring_workspace(item):
    """Return the explicitly bound work folder for a source employee turn."""
    if not _source_employee(item):
        return None
    with records() as data:
        choice = data['chats'].get(_chat_key(item))
        if not choice or not choice.get('custom'):
            return None
        if not present(choice, item)['available']:
            raise ValueError('工作文件夹不可用，请重新选择。')
        return choice['path']


def snapshot(source, destination, scope, check):
    # Only directory references are backed up; external files are never traversed.
    import shutil
    root = Path(source) / 'conversation-folders'
    with _lock:
        if root.exists():
            if root.is_symlink() or any(p.is_symlink() for p in root.rglob('*')):
                raise ValueError('工作文件夹记录不能包含符号链接。')
            check()
            with file_locks.held(root / '.lock'):
                shutil.copytree(root, Path(destination) / 'conversation-folders',
                                ignore=shutil.ignore_patterns('.lock'))
            from runteams_core.storage.backups.library_backup import folders
            folders(Path(destination),source_root=Path(source))
            check()


def frozen_reference(chat_id):
    scope = device_data.identity()
    from runteams_core.storage import product_store as store
    item = store.get_chat(chat_id, include_messages=False)
    if item and item.get('kind') == 'employee_design':
        from runteams_core.employees.employee_context import current as employee_context
        if not device_data.personal() or not device_data.contains(chat_id):
            raise PermissionError('本机对话不存在。')
        employee_context().verify_authoring(item)
        # Creation may have changed the original general conversation's kind.
        # Read its already frozen folder by epoch; do not select or move it.
    else:
        item = session(chat_id)
    with records(scope) as data:
        origin = _chat_key(item)
        choice = data['chats'].get(origin)
        return {'origin': origin, 'choice': dict(choice)} if choice and choice.get('custom') else None


def _inherited_choice(data, item, reference):
    key = reference.get('origin')
    origin = data['chats'].get(key)
    choice = reference.get('choice')
    if origin != choice and isinstance(key, str) and isinstance(choice, dict):
        # Match the full saved grant, never a path supplied by the task alone.
        choice_id = choice.get('id')
        origin = data['chats'].get(f'{key}:{choice_id}')
    if not origin or origin != choice:
        raise ValueError('原工作文件夹记录未能确认。')
    key = _chat_key(item)
    if key in data['chats'] and data['chats'][key] != origin:
        raise ValueError('工作已绑定其他文件夹。')
    return origin


def pipeline_directory(chat_id, reference=None, *, bind=False):
    """Use an explicit task or employee folder before admitting the first send."""
    from runteams_core.employees.employee_work_contracts import WorkPreparationRequired

    scope = device_data.identity()
    item = session(chat_id)
    if item.get('messages'):
        return
    key = _chat_key(item)
    with records(scope) as data:
        choice = _inherited_choice(data, item, reference) if reference else data['chats'].get(key)
        if choice is None and not item.get('messages') and data['defaults']:
            choice = data['defaults'].get(context_key(item))
        if not choice or not choice.get('custom'):
            return
        if not present(choice, item)['available']:
            raise WorkPreparationRequired('原工作区目录无法访问。请填写可读写的目录。',
                                          reason='workspace_required')
        if bind:
            data['chats'][key] = dict(choice) if reference else {**choice, 'sealed': True}


def inherit(chat_id, reference):
    """A trusted assignment carries the source chat's exact selected directory."""
    scope = device_data.identity()
    item = session(chat_id)
    with records(scope) as data:
        origin = _inherited_choice(data, item, reference)
        if not present(origin, item)['available']:
            raise ValueError('工作文件夹不可用，请恢复原目录。')
        data['chats'][_chat_key(item)] = dict(origin)
        return origin['path']

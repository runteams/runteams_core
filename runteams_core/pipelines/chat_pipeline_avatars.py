"""One revision for the current team's icon and its embedded employees' portraits."""
import base64
import os
import uuid

from runteams_core.assets import asset_profiles, chat_profiles
from runteams_core.authoring.creator_contracts import canonical, digest, strict_json
from runteams_core.employees import employee_avatars
from runteams_core.foundation import regular_files
from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.identity.work_identity import principal
from runteams_core.pipelines import chat_pipeline_control as control, pipeline_avatars, pipeline_references
from runteams_core.pipelines import pipeline_work_access as access, source_pipeline_settings as settings

TOOL = 'runteams_pipeline_avatars'
DESCRIPTION = (
    'Inspect the current employee or team and its employee avatar targets, then save one atomic batch. '
    'Use exact target IDs and source_revision from inspect. Each change needs exactly one current image '
    'attachment_id, relative output/ path in the current working directory, or compatible preset. '
    'Use PNG, JPEG or WebP up to 5 MB each. Images are center-cropped to 512px. '
    'Quote the explicit current user instruction in intent. Use receipt to check an uncertain save.'
)
UNAVAILABLE = (
    '\n\nThis conversation cannot edit the team or employee avatars. Explain this limitation if asked. '
    'Do not use browser automation or other workarounds to change them.'
)
GUIDANCE = (
    '\n\nFor team/pipeline icons and employee avatars, use runteams_pipeline_avatars. Inspect before '
    'generating images. In an employee chat use target employee. Match requested targets by name and position, and clarify ambiguous assignments. '
    'Use current image attachment IDs directly. For newly generated team icons and employee portraits, '
    'use available image tools. Unless the user specifies a background, request a square PNG with a '
    'transparent background (real alpha channel) and enable transparency in the image tool when supported. '
    'Leave the area around the subject transparent. Avoid solid or gradient backdrops, enclosing badges '
    'and simulated checkerboard transparency. Center the subject at about 80–90% of the canvas, keeping '
    'key details inside the circular crop and legible at 20 px on light and dark interfaces. '
    'Copy generated images into output/ in the current working directory. Save all requested editable targets '
    'together in one call. Employee portraits follow the employee wherever shared. Report confirmed changes '
    'and disclose read-only members. If unavailable or blocked, explain the limitation. Never operate the '
    'browser, call internal HTTP endpoints or modify application data directly to change avatars. '
    'If a save returns unknown, check receipt before reporting any change.'
)
_CHANGE = {'type': 'object', 'additionalProperties': False, 'required': ['target'], 'properties': {
    'target': {'type': 'string', 'minLength': 1, 'maxLength': 200},
    'path': {'type': 'string', 'minLength': 1, 'maxLength': 240},
    'attachment_id': {'type': 'string', 'minLength': 1, 'maxLength': 40},
    'preset': {'type': 'string', 'pattern': '^preset:(pipeline|colleague):[a-zA-Z0-9_-]+$'},
}, 'oneOf': [{'required': [key]} for key in ('path', 'attachment_id', 'preset')]}
INPUT_SCHEMA = {'type': 'object', 'additionalProperties': False, 'required': ['operation'], 'properties': {
    'operation': {'type': 'string', 'enum': ['inspect', 'save', 'receipt']},
    'source_revision': {'type': 'string', 'pattern': '^(r-)?[a-f0-9]{64}$'},
    'intent': {'type': 'string', 'minLength': 2, 'maxLength': 4000},
    'changes': {'type': 'array', 'minItems': 1, 'maxItems': 65, 'items': _CHANGE},
}}


def _runtime(context):
    edit = context.get(chat_profiles.TOOL)
    if isinstance(edit, chat_profiles._Edit) and edit.turn.kind == 'employee':
        return edit
    return context.get('pipeline_runtime_turn')


def available(context):
    runtime = _runtime(context)
    if isinstance(runtime, chat_profiles._Edit):
        return True
    return (isinstance(runtime, control._RuntimeTurn)
            and runtime.turn.reference.get('schema') == pipeline_references.REFERENCE)


def _targets(files, ref):
    asset = settings._asset(files, ref)
    targets, readonly = asset_profiles.team_targets(asset, files, ref)
    rows = [{'target': 'pipeline', 'name': asset['pipeline']['name'], 'editable': True}]
    external = {row['target']: row for row in readonly}
    for member in asset['employees']:
        key = member['ref']
        target = 'employee:' + key
        roles = [p['name'] for p in asset['pipeline']['positions'] if p.get('employee_ref') == key]
        row = external.get(target) or {'target': target, 'editable': True,
                                       'name': strict_json(files[targets[target]])['name']}
        rows.append({**row, 'positions': roles})
    for row in rows:
        if row['target'] in targets:
            row['avatar'] = strict_json(files[targets[row['target']]]).get('avatar', '')
    return targets, rows


def _picture(change, turn, message, cwd):
    from runteams_core.conversations import chat_attachments
    from runteams_core.work.work_reports import _output_bytes

    if 'preset' in change:
        return change['preset']
    limit = 5 * 1024 * 1024
    if 'path' in change:
        if not cwd:
            raise ContractError('本轮对话没有工作目录。')
        _, raw = _output_bytes(cwd, change['path'], limit)
    else:
        item = next((item for item in message.get('attachments', [])
                     if item.get('kind') == 'image' and item.get('id') == change['attachment_id']), None)
        if not item:
            raise ContractError('请选择本轮用户消息中的图片附件。')
        path = chat_attachments.path_for(turn.chat_id, item)
        with os.fdopen(regular_files.open_readonly(path), 'rb') as stream:
            raw = stream.read(limit + 1)
        if len(raw) > limit:
            raise ContractError('头像图片不能超过 5 MB。')
    return {'content_base64': base64.b64encode(raw).decode('ascii')}


def _execute(runtime, arguments, cwd):
    turn = runtime.turn
    employee = isinstance(runtime, chat_profiles._Edit)
    def current_message():
        if employee:
            return {'text': chat_profiles._instruction(turn)}
        return control._draft_message(turn)

    def targets(files):
        if not employee:
            return _targets(files, ref)
        paths, _ = chat_profiles._targets(turn, files)
        source = strict_json(files[paths['employee']])
        return paths, [{'target': 'employee', 'name': source['name'], 'avatar': source['avatar'], 'editable': True}]

    message = current_message()
    operation = arguments['operation']
    required = {'operation'}
    if operation == 'save':
        required.update(('intent', 'source_revision', 'changes'))
    if set(arguments) != required:
        raise ContractError('请检查头像操作参数，保存时需提供用户原话、修订号和头像列表。')
    ref = turn.reference
    if employee:
        from runteams_core.employees.source_employee_runtime import source
        _, revisions = source(ref)
    else:
        ref, revisions = settings._source(ref)
    if operation == 'receipt':
        if not runtime.avatar_operation_key:
            return {'status': 'unknown'}
        receipt = revisions.receipt(runtime.avatar_operation_key)
        if receipt['state'] != 'confirmed':
            return {'status': 'unknown'}
        return {'status': 'saved', 'source_revision': receipt['result']['revision']}

    if operation == 'inspect':
        with revisions.current_snapshot() as (revision, files):
            _, rows = targets(files)
        runtime.avatar_revision = revision
        return {'source_revision': revision, 'targets': rows,
                'pipeline_preset': pipeline_avatars.DEFAULT_PRESET,
                'employee_presets': [employee_avatars.preset_reference(k) for k in employee_avatars.preset_catalog()['featured']]}

    def check_intent(current):
        intent = arguments['intent'].strip()
        if len(intent) < 2 or intent not in current['text']:
            raise PermissionError('更换头像需要本轮用户的明确指令。')

    check_intent(message)
    base = arguments['source_revision']
    if base != runtime.avatar_revision:
        raise ContractError('请先检查当前头像，再按所见修订保存。')
    files = revisions.files_at(base)
    paths, _ = targets(files)
    changed = []
    seen = set()
    for change in arguments['changes']:
        target = change['target']
        path = paths.get(target)
        if not path:
            raise PermissionError('只能修改当前员工或团队内可编辑的头像。')
        if path in seen:
            raise ContractError('同一头像不能重复指定。')
        seen.add(path)
        prepare = pipeline_avatars.prepare_picture if target == 'pipeline' else employee_avatars.prepare_picture
        try:
            avatar, body = prepare(_picture(change, turn, message, cwd))
        except ValueError as exc:
            raise ContractError(f'{target} 的头像未通过检查。{exc}') from exc
        if avatar in files and files[avatar] != body:
            raise ContractError('头像文件与已有资源冲突。')
        files[avatar] = body
        files[path] = canonical({**strict_json(files[path]), 'avatar': avatar})
        changed.append({'target': target, 'avatar': avatar})

    check_intent(current_message())
    if employee:
        operation = uuid.uuid5(uuid.NAMESPACE_URL, f'employee-avatar:{turn.epoch}:{turn.message_id}:{base}')
        key = 'employee-avatar-' + digest(ref)[:32] + '-' + str(operation)
    else:
        key = 'pipeline-avatars-' + digest(ref)[:32] + '-' + turn.operation_id(0, 'save_avatars:' + base)
    runtime.avatar_operation_key = key
    try:
        saved = revisions.commit(files, base, key)
    except OSError:
        return {'status': 'unknown'}
    return {'status': 'saved', 'source_revision': saved['revision'], 'items': changed}


def call(arguments, context):
    from runteams_core.agents.tools.agent_tool_registry import AgentToolError, AgentToolResult
    from runteams_core.work.device_work_services import current

    runtime = _runtime(context)
    if (not available(context) or context.get('chat_id') != runtime.turn.chat_id
            or context.get('actor_id') != principal(runtime.turn.scope)):
        raise AgentToolError('请在可编辑的团队或员工对话中更换头像。')
    try:
        access._validate(INPUT_SCHEMA, arguments)
        with runtime.lock if isinstance(runtime, chat_profiles._Edit) else runtime.turn.lock:
            if isinstance(runtime, control._RuntimeTurn):
                current()._actor()
            result = _execute(runtime, arguments, (context.get('runtime') or {}).get('cwd'))
    except (PermissionError, ValueError) as error:
        raise AgentToolError(str(error)) from error
    except OSError as error:
        raise AgentToolError('无法读取头像图片或团队版本，请检查文件后重试。') from error
    return AgentToolResult('pipeline_avatars', '团队和员工头像', result)

"""Recipient-side readiness and configuration in an asset's interactive chat."""
from contextlib import nullcontext
from dataclasses import dataclass, field
from pathlib import Path
import sqlite3
from urllib.parse import urlencode
import uuid

from runteams_core.configuration import asset_onboarding, configuration_schema
from runteams_core.configuration import employee_configuration as configuration
from runteams_core.foundation.identity.work_identity import principal
from runteams_core.storage import device_data, product_store

TOOL = 'runteams_configure_work'
DESCRIPTION = (
    'Inspect or edit device settings for this employee, team or position. Inspect first. Save ordinary values '
    'and directories, manage an individual credential, or list, connect and disconnect employee apps. '
    'Use only current user instructions. Never include secret values in arguments.'
)
GUIDANCE = (
    '\n\nUse runteams_configure_work in the main chat. Inspect first. Use the exact target, position when '
    'applicable, revision and definition_sha256 for save and credential operations. For all operations except '
    'inspect and list_apps quote the current user instruction in intent '
    'without including secrets. Use save with values for ordinary fields and existing absolute directory_path '
    'folders (empty string clears an optional folder). Keep unrelated settings. '
    'For secret fields use the field key. To save a user-provided credential use save_credential with either '
    'message_line (1-based line of the current user message, optionally after the literal line_prefix), '
    'attachment_id from this message, or use_saved=true for the existing same-name local key. '
    'Replacing a key affects all bindings to that key on this device. Warn the user before replacement. '
    'clear_credential only unbinds that field. Never solicit secrets in chat. Offer settings_link for secure input. '
    'Use read_credential only when the user explicitly requests the individual plaintext value. This requires '
    'native confirmation. Never echo the value or put it in other tool arguments or logs. '
    'Use list_apps, connect_app or disconnect_app on an employee or position for its shared employee app '
    'bindings. Supply application from list or composio:<slug>, account if selected, and binding_revision '
    'from list_apps for disconnect_app. To switch accounts on explicit request, unlink the current binding first. '
    'Let the user finish provider sign-in. Never request OAuth tokens. '
    'Recheck after changes. Do not use shell, '
    'browser or direct API calls to bypass the settings tools. Configuration does not start work.'
)
_CREDENTIALS = ('read_credential', 'save_credential', 'clear_credential')
_APPS = ('list_apps', 'connect_app', 'disconnect_app')
INPUT_SCHEMA = {
    'type': 'object', 'additionalProperties': False, 'required': ['operation'],
    'properties': {
        'operation': {'type': 'string', 'enum': ['inspect', 'save', *_CREDENTIALS, *_APPS]},
        'target': {'type': 'string', 'enum': ['employee', 'pipeline', 'position']},
        'position': {'type': 'string', 'pattern': '^[a-z][a-z0-9-]{0,79}$'},
        'revision': {'type': 'integer', 'minimum': 0},
        'definition_sha256': {'type': 'string', 'pattern': '^[a-f0-9]{64}$'},
        'field': {'type': 'string', 'minLength': 1, 'maxLength': 160},
        'message_line': {'type': 'integer', 'minimum': 1},
        'line_prefix': {'type': 'string', 'maxLength': 256},
        'attachment_id': {'type': 'string', 'minLength': 1, 'maxLength': 128},
        'use_saved': {'type': 'boolean', 'const': True},
        'application': {'type': 'string', 'minLength': 1, 'maxLength': 169},
        'account': {'type': 'string', 'minLength': 1, 'maxLength': 160},
        'binding_revision': {'type': 'string', 'pattern': '^[a-f0-9]{64}$'},
        'values': {'type': 'object', 'minProperties': 1, 'maxProperties': 128},
        'intent': {'type': 'string', 'minLength': 2, 'maxLength': 4000},
    },
}
_NATIVE_FIELDS = configuration_schema.PRIVATE - {'secret'}
TURN_CONTEXT = 'asset_setup_turn'


@dataclass(frozen=True)
class SetupTurn:
    chat_id: int
    message_id: int
    epoch: str
    scope: dict
    kind: str
    reference: dict
    cancel: object
    activity: object = None
    apps: dict = field(default_factory=dict, compare=False)


def _eligible(session):
    context = (session or {}).get('context') or {}
    return bool(session and session.get('kind') == 'general'
                and not any(context.get(key) for key in ('employee_work', 'pipeline_work',
                                                        'employee_schedule_operation', 'employee_configuration_snapshot')))


def admission_pending(session, error, *, background=False):
    """An unpinned interactive chat can guide setup when work admission fails."""
    return (not background and isinstance(error, configuration.ConfigurationInvalid)
            and _eligible(session) and session.get('subject_type') == 'employee')


def _binding(chat_id):
    if not chat_id or not device_data.personal() or not product_store.device_chat(chat_id):
        return None
    session = product_store.get_chat(chat_id, include_messages=False)
    if not session or (session.get('context') or {}).get('employee_configuration_snapshot'):
        return None
    from runteams_core.automation.chat_automation_tool import _binding as asset_chat
    return asset_chat(chat_id)


def bind_turn(context, message_id, cancel, *, activity=None):
    if (type(message_id) is not int or message_id < 1 or
            getattr(cancel, 'background_employee_work', False) or getattr(cancel, 'background_chat_turn', False)):
        return False
    chat_id = context.get('chat_id')
    try:
        scope = device_data.identity()
        binding = _binding(chat_id) if context.get('actor_id') == principal(scope) else None
        if binding is None:
            return False
        kind, reference = binding
        epoch = device_data.epoch(chat_id)
    except (ValueError, OSError, PermissionError, sqlite3.Error):
        return False
    context[TURN_CONTEXT] = SetupTurn(chat_id, message_id, epoch, scope, kind, reference, cancel, activity)
    return True


def current_user_message(turn):
    if turn.cancel is not None and turn.cancel.is_set():
        raise PermissionError('本轮对话已结束。')
    device_data.check(turn.scope)
    if _binding(turn.chat_id) != (turn.kind, turn.reference) or device_data.epoch(turn.chat_id) != turn.epoch:
        raise PermissionError('对话的配置范围已变化，请重新打开。')
    message = product_store.get_chat_message(turn.chat_id, turn.message_id)
    if not message or message['role'] != 'user':
        raise PermissionError('本轮用户消息已变化，请重新发送。')
    return message


def _current_message(turn):
    return current_user_message(turn)['text']


def _targets(turn):
    if turn.kind == 'employee':
        return [{'target': 'employee'}]
    from runteams_core.pipelines.pipeline_context import current
    from runteams_core.pipelines.pipeline_dependency_contracts import selector
    _, asset = current().definition(turn.reference)
    members = {member['ref']: selector(member) for member in asset['employees']}
    return [{'target': 'pipeline'}, *(
        {'target': 'position', 'position': row['key'], 'label': row['name'],
         'employee_source': members[row['employee_ref']]}
        for row in asset['pipeline']['positions'] if row['kind'] == 'employee'
    )]


def _store(turn, target):
    if target['target'] == 'employee':
        session = product_store.get_chat(turn.chat_id, include_messages=False)
        if session.get('kind') == 'employee_design':
            return configuration.for_source(turn.reference)
        return nullcontext(configuration.for_chat(turn.chat_id))
    from runteams_core.pipelines.pipeline_context import current
    context = current()
    if target['target'] == 'pipeline':
        return context.own_configuration_store(turn.reference)
    return context.configuration_store(turn.reference, target['employee_source'])


def _view(chat_id, target, stored):
    definition, states = stored['definition'], stored['states']
    settings_link = f'runteams://configuration/{chat_id}'
    if target.get('position'):
        settings_link += '?' + urlencode({'position': target['position']})
    fields = []
    ready = stored['ready']
    for field in configuration_schema.fields(definition):
        key, kind = field['key'], field['type']
        row = {name: field[name] for name in ('key', 'label', 'type', 'required', 'description', 'options', 'constraints')
               if name in field}
        state = states[key]
        if state == 'configured' and kind == 'directory_path':
            path = Path(stored['values'][key])
            try:
                available = path.is_dir()
            except OSError:
                available = False
            if not available:
                state = 'unavailable'
                ready = ready and not field.get('required')
        row.update(state=state, input='settings' if kind in _NATIVE_FIELDS else 'chat')
        if kind == 'secret':
            details = stored.get('credential_fields', {}).get(key, {})
            row.update(selected=key in stored.get('bindings', {}), available=details.get('available', False),
                       filename=details.get('filename', ''), file_input=field.get('file_input'))
        elif kind not in _NATIVE_FIELDS and key in stored['values']:
            row['value'] = stored['values'][key]
        fields.append(row)
    target_info = {key: target[key] for key in ('target', 'position', 'label') if key in target}
    if stored.get('employee', {}).get('name'):
        target_info['employee_name'] = stored['employee']['name']
    return {**target_info, 'ready': ready, 'revision': stored['revision'],
            'definition_sha256': stored['definition_sha256'], 'settings_link': settings_link,
            'fields': fields, 'application_requirements': definition.get('application_requirements', []),
            'guide': asset_onboarding.remaining_steps(definition, states)}


def _credential_input(turn, args, declaration):
    import base64
    import os
    from runteams_core.conversations import chat_attachments
    from runteams_core.foundation import regular_files

    if args.get('use_saved'):
        return None
    message = current_user_message(turn)
    if 'attachment_id' in args:
        item = next((item for item in message.get('attachments', []) if item.get('id') == args['attachment_id']
                     and item.get('kind') != 'folder' and item.get('stored_name')), None)
        if not item:
            raise ValueError('请选择本轮消息中的密钥附件。')
        path = chat_attachments.path_for(turn.chat_id, item)
        with os.fdopen(regular_files.open_readonly(path), 'rb') as stream:
            raw = stream.read(8193)
        if len(raw) > 8192:
            raise ValueError('密钥文件不能超过 8 KB。')
        if declaration.get('file_input'):
            return {'filename': item['name'], 'content_base64': base64.b64encode(raw).decode('ascii')}
        try:
            value = raw.decode('utf-8-sig').strip()
        except UnicodeError:
            raise ValueError('请选择文本格式的密钥文件。') from None
    else:
        lines = message['text'].splitlines()
        line = args['message_line']
        prefix = args.get('line_prefix', '')
        if line > len(lines) or not lines[line-1].startswith(prefix):
            raise ValueError('请检查本轮消息中的密钥位置。')
        value = lines[line-1][len(prefix):].strip()
    if not value:
        raise ValueError('密钥不能为空。如需解除绑定，请单独操作。')
    return value


def _credential(turn, target, args, english):
    from runteams_core.configuration.credentials import configuration_credentials as credentials

    action, key = args['operation'], args['field']
    with _store(turn, target) as store:
        data = store.read()
        declaration = next((f for f in configuration_schema.fields(data['definition'])
                            if f['key'] == key and credentials.supports(f)), None)
        if not declaration:
            raise ValueError('请选择当前配置中的密钥。')
        if args['revision'] != data['revision'] or args['definition_sha256'] != data['definition_sha256']:
            raise configuration.ConfigurationConflict('配置已更新，请重新检查。')
        owner = store.reference
        binding = data['bindings'].get(key)
        if action == 'read_credential' and not binding:
            raise ValueError('这项密钥尚未绑定。')

    # Never hold an asset lock while the user decides or an attachment is restored.
    if action == 'read_credential':
        confirm = getattr(turn.activity, 'request_user_input', None)
        if not callable(confirm):
            raise PermissionError('此对话暂时无法确认密钥读取。')
        name = data.get('employee', {}).get('name') or target.get('label') or target['target']
        subject = f"{name[:48]} · {declaration['label'][:48]} ({declaration['binding']['key']})"
        question = (f'Allow AI to read {subject}? The plaintext will enter the model context and may be retained by the provider.'
                    if english else f'允许 AI 读取「{subject}」吗？明文会进入模型上下文，模型服务商可能留存。')
        allow, cancel = ('Allow once', 'Cancel') if english else ('允许本次读取', '取消')
        answer = confirm([{'id': 'read-credential', 'header': 'Read secret' if english else '读取密钥',
                           'question': question, 'options': [{'label': cancel}, {'label': allow}]}])
        if (answer or {}).get('answers', {}).get('read-credential', {}).get('answers') != [allow]:
            return {'status': 'cancelled'}
    else:
        value = '' if action == 'clear_credential' else _credential_input(turn, args, declaration)

    current_user_message(turn)
    with _store(turn, target) as store:
        if store.reference != owner or store.definition_sha256 != args['definition_sha256']:
            raise configuration.ConfigurationConflict('配置对象已变化，请重新检查。')
        if action == 'read_credential':
            latest = store.read()
            if latest['revision'] != args['revision'] or binding != latest['bindings'].get(key):
                raise configuration.ConfigurationConflict('配置已更新，请重新检查。')
            value = credentials.read_selected(declaration, binding, store.scope)
            return {'status': 'read', 'field': key, 'value': value}
        saved = store.credential(field=key, definition_sha256=args['definition_sha256'],
                                 expected_revision=args['revision'], value=value)
        return {'status': 'saved', 'targets': [_view(turn.chat_id, target, saved)], 'ready': saved['ready']}


def _apps(turn, target, args):
    from runteams_core.employees.mcp import employee_applications as apps

    if target['target'] == 'pipeline':
        raise ValueError('应用连接属于员工，请指定岗位。')

    def reference():
        current_user_message(turn)
        if target not in _targets(turn):
            raise PermissionError('岗位绑定已变化，请重新检查。')
        with _store(turn, target) as store:
            return store.reference

    key = apps.storage_key(reference())
    scope = (target.get('position'), key)
    if scope not in turn.apps:
        app = apps.ApplicationTurn(key, turn.scope, turn.activity, turn.cancel, binding_reference=reference)
        app.source_message = (turn.chat_id, turn.epoch, turn.message_id)
        turn.apps[scope] = app
    app = turn.apps[scope]
    if args['operation'] == 'list_apps':
        return app.list()
    if args['operation'] == 'connect_app':
        if not callable(getattr(turn.activity, 'on_event', None)):
            raise PermissionError('当前对话无法显示应用授权。')
        return app.connect(args['application'], account_id=args.get('account'))
    return app.disconnect(args['application'], {'operation': 'disconnect', 'application': args['application'],
                          'intent': args['intent'], 'binding_revision': args['binding_revision']})


def _execute(turn, arguments, message, *, english=False):
    from jsonschema import Draft202012Validator
    from runteams_core.authoring.creator_contracts import canonical
    if (not isinstance(arguments, dict) or len(canonical(arguments)) > 96 * 1024
            or not Draft202012Validator(INPUT_SCHEMA).is_valid(arguments)):
        raise ValueError('开工配置操作无效。')
    action = arguments['operation']
    target, position = arguments.get('target'), arguments.get('position')
    fields = {'operation'} | ({'target'} if target is not None else set()) | ({'position'} if position is not None else set())
    if (target == 'position') != (position is not None):
        raise ValueError('请选择要配置的岗位。')
    if action != 'inspect':
        expected = fields.copy()
        if target is None:
            raise ValueError('请指定配置范围。')
        if action != 'list_apps':
            intent = (arguments.get('intent') or '').strip()
            if len(intent) < 2 or intent not in message:
                raise ValueError('请引用本轮用户的明确要求。')
            expected.add('intent')
        if action not in _APPS:
            expected.update(('revision', 'definition_sha256'))
        if action == 'save':
            expected.add('values')
        if action in _CREDENTIALS:
            expected.add('field')
        if action == 'save_credential':
            sources = arguments.keys() & {'message_line', 'attachment_id', 'use_saved'}
            if len(sources) != 1:
                raise ValueError('请指定一个密钥来源。')
            expected.update(sources)
            if 'message_line' in sources and 'line_prefix' in arguments:
                expected.add('line_prefix')
        if action in ('connect_app', 'disconnect_app'):
            expected.add('application')
            if action == 'disconnect_app':
                expected.add('binding_revision')
            elif 'account' in arguments:
                expected.add('account')
        if set(arguments) != expected:
            raise ValueError('请检查本次配置操作的参数。')
    elif set(arguments) != fields:
        raise ValueError('检查配置只接受配置范围。')
    targets = [row for row in _targets(turn)
               if target is None or (row['target'] == target and row.get('position') == position)]
    if not targets:
        raise PermissionError('配置范围不属于当前员工或智能体团队。')

    if action in _CREDENTIALS:
        return _credential(turn, targets[0], arguments, english)
    if action in _APPS:
        return _apps(turn, targets[0], arguments)

    results = []
    for row in targets:
        with _store(turn, row) as store:
            if action == 'save':
                for field in configuration_schema.fields(store.definition):
                    if field['type'] == 'directory_path' and field['key'] in arguments['values']:
                        folder = arguments['values'][field['key']]
                        if folder != '' and (not isinstance(folder, str) or not Path(folder).is_absolute()
                                             or not Path(folder).is_dir()):
                            raise ValueError('请选择本机已有的文件夹。')
                key = row.get('employee_source') or row['target']
                operation_id = str(uuid.uuid5(uuid.NAMESPACE_URL,
                                              f'runteams-chat-setup:{turn.epoch}:{turn.message_id}:{key}:{arguments["revision"]}'))
                saved = store.save(operation_id=operation_id, expected_revision=arguments['revision'],
                                   definition_sha256=arguments['definition_sha256'],
                                   values=arguments['values'], patch_values=True, allow_directory=True)
            else:
                saved = store.read()
            results.append(_view(turn.chat_id, row, saved))
    return {'status': 'saved' if action == 'save' else 'checked',
            'ready': all(row['ready'] for row in results), 'targets': results}


def call(arguments, context):
    from runteams_core.agents.tools.agent_tool_registry import AgentToolError, AgentToolResult
    turn = context.get(TURN_CONTEXT)
    if (not isinstance(turn, SetupTurn) or context.get('chat_id') != turn.chat_id
            or context.get('actor_id') != principal(turn.scope)):
        raise AgentToolError('请在当前员工或团队的直属对话中检查配置。')
    try:
        result = _execute(turn, arguments, _current_message(turn),
                          english=(context.get('language_policy') or {}).get('communication_language') == 'en')
    except configuration.ConfigurationInvalid as exc:
        return AgentToolResult('work_configuration', str(exc), {'status': 'invalid', 'errors': exc.errors})
    except (ValueError, PermissionError) as exc:
        raise AgentToolError(str(exc)) from exc
    except (OSError, sqlite3.Error) as exc:
        raise AgentToolError('暂时无法读取或保存配置，请检查原配置后重试。') from exc
    return AgentToolResult('work_configuration', '已返回工作配置状态。', result)

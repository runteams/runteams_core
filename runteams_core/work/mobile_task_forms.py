"""Expose the existing workflow commands as a single mobile task form."""
import json

from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import pipeline_task_configuration, source_pipeline_control, source_pipeline_flow, source_pipeline_work
from runteams_core.work.device_work import DeviceWorkStorage


def _field(field, values, required=()):
    return {key: field[key] for key in ('key', 'type', 'label', 'note', 'options') if key in field} | {
        'value': values.get(field['key']), 'required': field['key'] in required or field.get('required', False),
    }


def _repair_fields(pipeline, contract):
    props = contract['input_schema']['properties']
    supported = {'string', 'number', 'integer', 'boolean', 'array'}
    fields = []
    for declaration in pipeline['asset']['pipeline'].get('parameters', []):
        key, kind = declaration['key'], declaration['type']
        shape = props.get(key, {})
        if shape.get('type') not in supported or kind == 'secret':
            continue
        field = {**declaration, 'required': key in contract['input_schema']['required']}
        if isinstance(shape.get('enum'), list) and all(isinstance(value, str) for value in shape['enum']):
            field.update(type='select', options=shape['enum'])
        fields.append(_field(field, contract['values']))
    return fields


def project(connection, row, frozen, control=None):
    pipeline = frozen.get('pipeline_work') or {}
    if not pipeline.get('reference') or DeviceWorkStorage.restore_blocks_execution(connection, row['id']):
        return None
    saved = source_pipeline_control.read(None, pipeline['reference'], connection)
    if (saved['status'] != 'running' or frozen.get('pipeline_recovery_pending')
            or (frozen.get('pipeline_execution') or {}).get('active')):
        return None
    waiting = frozen.get('pipeline_waiting') or {}
    state, mode = row['state'], waiting.get('kind')
    question, context, options, topics, fields, required, disabled, revision = {}, '', [], [], [], [], None, ''
    previous_execution = None
    application_labels = []
    if state == 'needs_approval' and mode == 'approval':
        kind = 'decide'
        question = waiting.get('approval_request') or {}
        options = question.get('options')
        if options is None:
            graph = pipeline['asset']['pipeline']
            position = next((p for p in graph['positions'] if p['key'] == row['cursor_key']), {})
            question = {'question': position.get('prompt') or '请选择审批结果。'}
            options = [{'label': {'approved': '通过', 'rejected': '退回'}.get(value, value), 'decision': value}
                       for value in source_pipeline_flow.approval_decisions(graph, row['cursor_key'])]
            if waiting.get('source_run_id'):
                previous_execution = str(waiting['source_run_id'])
        if not options:
            return None
        topics = source_pipeline_work.approval_note_choices(connection, row['id'], state, row['cursor_key'], frozen)
    elif state in ('blocked', 'needs_human', 'interrupted', 'failed'):
        setup = (frozen.get('pipeline_setup_required') or {}).get('reason')
        if source_pipeline_flow.signing_setup(frozen):
            from runteams_core.pipelines.pipeline_context import current as pipeline_context

            kind = 'resume_setup'
            question = {'question': 'iPhone 真机签名'}
            context = '填写项目所属的 Apple Team ID，并在执行用的 Mac 上准备开发证书和描述文件。'
            values = {}
            try:
                store = pipeline_context().member_configuration(pipeline['reference'], frozen['package'])
                values = store.read()['values']
            except (ValueError, PermissionError, OSError, ContractError):
                # A Team ID can still be supplied and validated on submission.
                pass
            fields = [_field({'key': 'apple_team_id', 'type': 'text', 'label': 'Apple Team ID'}, values, ['apple_team_id'])]
        elif setup and state in ('blocked', 'needs_human') and not frozen.get('send_admitted'):
            if setup == 'workspace_required':
                kind = 'workspace'
                question = {'question': '请填写这一步使用的工作区目录。'}
                fields = [_field({'key': 'directory', 'type': 'text', 'label': '工作区目录',
                                  'note': '例如 ~/Projects/RunTeams'}, {}, ['directory'])]
            elif setup == 'connection_required':
                from runteams_core.employees.mcp.employee_applications import task_requirements

                kind = 'connection'
                question = {'question': '请连接这一步需要的服务账号。'}
                try:
                    application_labels = [{'name': label, 'toolkits': sorted(kits)}
                                          for label, kits in task_requirements(frozen['package']) if kits]
                except (ValueError, PermissionError, OSError, ContractError):
                    pass
                if not application_labels:
                    disabled = '暂时无法读取这一步所需的应用。'
            else:
                kind = 'recover'
                question = {'question': '请继续检查这项任务的运行条件。'}
        elif state in ('blocked', 'needs_human') and source_pipeline_flow.task_response_available(frozen):
            kind = 'respond'
            question = source_pipeline_flow.feedback_request(frozen) or {}
            context = waiting.get('prompt') or (waiting.get('result') or {}).get('summary') or ''
            options = question.get('options', [])
            required = waiting.get('configuration_fields') or []
            keys = set(required)
            for option in options:
                keys.update(option.get('configuration_fields') or ())
            if keys:
                config = pipeline_task_configuration.project(row, frozen)
                fields = [_field(field, config['values'], required) for field in config['fields']
                          if field['key'] in keys and field['type'] != 'secret'] if config else []
                revision = config['revision'] if config else ''
                if keys - {field['key'] for field in fields} or (config and not config['editable']):
                    disabled = '这些选项需要在电脑上填写任务字段。'
        else:
            from runteams_core.pipelines.pipeline_input_contracts import task_input_contract

            contract = task_input_contract(frozen, row['cursor_key']) if state == 'blocked' else None
            if contract:
                kind = 'input'
                question = {'question': '修改任务信息后，系统会重新检查。'}
                fields = _repair_fields(pipeline, contract)
                if not set(contract['input_schema']['required']) <= {field['key'] for field in fields}:
                    disabled = '这些字段需要在电脑上填写。'
            elif (control or {}).get('recheck'):
                kind = 'recheck'
            else:
                return None
    else:
        return None
    return {
        'kind': kind,
        'token': f'{frozen["pipeline_visit"]}:{kind}:{revision}:{row["updated_at"]}',
        'question': question.get('question', ''),
        'context': context,
        'options': options,
        'topics': [{'decision': topic['id'], 'label': topic['label'], 'recommended': topic['recommended']}
                   for topic in topics],
        'fields': fields,
        'required_fields': required,
        'disabled_reason': disabled,
        'previous_execution': previous_execution,
        'applications': application_labels,
    }


def row_and_snapshot(connection, identifier):
    row = connection.execute(
        'SELECT w.*, t.title FROM workflow_runs w JOIN tasks t ON t.id=w.task_id '
        'WHERE w.id=? AND t.trashed_at IS NULL', (identifier,),
    ).fetchone()
    if not row:
        raise ContractError('任务已移除。')
    return row, json.loads(row['snapshot_json'])


def project_configuration(connection, row, frozen, active_ids=()):
    if (not frozen.get('pipeline_work') or not pipeline_task_configuration.fields(frozen)
            or pipeline_task_configuration.readonly_reason(row, frozen, active_ids)
            or DeviceWorkStorage.restore_blocks_execution(connection, row['id'])):
        return None
    config = pipeline_task_configuration.project(row, frozen, active_ids)
    fields = pipeline_task_configuration.editable_task_fields(row, frozen, config['fields'])
    if not fields:
        return None
    return {
        'kind': 'configuration', 'token': f'{frozen["pipeline_visit"]}:configuration:{config["revision"]}:',
        'question': '', 'context': '', 'options': [], 'topics': [], 'required_fields': [],
        'fields': [_field(field, config['values']) for field in fields],
    }


def token_parts(answer):
    token = answer.get('token')
    if not isinstance(token, str):
        raise ContractError('提交格式无效。')
    visit, kind, _, _ = token.split(':', 3)
    if not visit.isascii() or not visit.isdecimal() or len(visit) > 16:
        raise ContractError('提交格式无效。')
    return int(visit), kind


def submit(core, operation, identifier, answer, active_ids):
    from runteams_core.work.mobile_task_control import projection

    if set(answer) != {'workflow', 'token', 'choice', 'response', 'fields'}:
        raise ContractError('提交格式无效。')
    visit, kind = token_parts(answer)
    choice, response, fields = answer['choice'], answer['response'], answer['fields']
    if not isinstance(choice, str) or not isinstance(response, str) or not isinstance(fields, dict):
        raise ContractError('提交格式无效。')
    with core.repository.read_snapshot() as connection:
        _, frozen = row_and_snapshot(connection, identifier)
    reference = (frozen.get('pipeline_work') or {}).get('reference')
    if not reference:
        raise ContractError('当前任务没有待提交的表单。')
    if kind == 'configuration':
        if choice or response:
            raise ContractError('任务配置请求无效。')
        revision = answer['token'].split(':', 3)[2]
        request = {'workflow_id': identifier, 'operation_id': operation, 'reference': reference,
                   'action': 'save', 'expected_revision': revision, 'values': fields}
        try:
            result = pipeline_task_configuration.request(core, request, active_ids, edit_visible_fields=True)
        except pipeline_task_configuration.ConfigurationInvalid as error:
            return {'ok': False, 'error': str(error), 'field_errors': error.fields}
        if isinstance(result, tuple):
            return {'ok': False, 'error': result[0]['error']}
        return {'ok': True, 'configuration_saved': True}
    request = {'workflow_id': identifier, 'operation_id': operation, 'reference': reference,
               'expected_visit': visit, 'action': kind}
    if kind == 'decide':
        request.update(decision=choice, note=response)
    elif kind == 'respond':
        request.update(response=response)
        if choice:
            request['choice'] = choice
        if fields:
            request['configuration'] = fields
    elif kind == 'input':
        request['parameters'] = fields
    elif kind in ('workspace', 'connection', 'recover'):
        request['action'] = 'recover'
        if kind == 'workspace':
            request['workspace_directory'] = fields.get('directory')
    elif kind == 'resume_setup':
        request['apple_team_id'] = fields.get('apple_team_id')
    elif kind == 'recheck':
        request.update(action='retry', verified=False, response=response)
    else:
        raise ContractError('提交格式无效。')

    def guard(row, current):
        with core.repository.read_snapshot() as connection:
            form = project(connection, row, current, projection(connection, row, current))
        if not form or form['token'] != answer['token'] or form['disabled_reason']:
            raise ContractError('任务或配置已变化，请核对最新内容后继续。')
        selected = next((option for option in form['options']
                         if (option.get('decision') or option['label']) == choice), None)
        if (choice or form['options']) and not selected:
            raise ContractError('该选项已失效。')
        if kind == 'decide' and choice == 'approved' and form['topics'] and response not in {
                topic['decision'] for topic in form['topics']}:
            raise ContractError('请选择通过审批的说明。')
        allowed = {field['key'] for field in form['fields']}
        if kind == 'respond':
            allowed &= set(form['required_fields']) | set((selected or {}).get('configuration_fields') or ())
        if fields.keys() - allowed:
            raise ContractError('只能修改当前表单要求的字段。')

    from runteams_core.conversations.conversation_folders import InvalidWorkDirectory

    try:
        source_pipeline_flow.command(core, request, active_ids, guard=guard)
    except InvalidWorkDirectory as error:
        raise ContractError(str(error)) from error
    return {'ok': True}

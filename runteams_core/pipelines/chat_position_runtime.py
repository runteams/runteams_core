"""Inspect or change future model selection for a role of the bound pipeline."""
import sqlite3

from runteams_core.configuration import chat_setup
from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.identity.work_identity import principal

TOOL = 'runteams_pipeline_position_models'
DESCRIPTION = (
    'Inspect or set the model channel, model and reasoning effort shared by an employee and their team '
    'positions. In an employee chat omit position_key. In a team inspect all positions or provide one '
    'position_key to see selectable channels or change that employee. For set or reset use source_revision '
    'and expected_selection from inspect and quote the user instruction in intent.'
)
GUIDANCE = (
    '\n\nUse runteams_pipeline_position_models for employee models. Inspect first. In an employee chat '
    'omit position_key. In a team inspect the specific position_key before set or reset. State that all '
    'positions using this employee share the choice. Use exact channel_id, model and effort from channels. '
    'Clarify ambiguous choices. Reset only on explicit request. Changes affect future turns and new work, '
    'never accepted work or device defaults. Verify the returned effective model.'
)

_SELECTION = {
    'type': 'object', 'additionalProperties': False,
    'required': ['channel_id', 'model', 'effort'],
    'properties': {
        'channel_id': {'type': 'integer', 'minimum': 1},
        'model': {'type': 'string', 'minLength': 1, 'maxLength': 160},
        'effort': {'type': 'string', 'maxLength': 80},
    },
}
INPUT_SCHEMA = {'type': 'object', 'additionalProperties': False, 'required': ['operation'], 'properties': {
    'operation': {'type': 'string', 'enum': ['inspect', 'set', 'reset']},
    'position_key': {'type': 'string', 'pattern': '^[a-z][a-z0-9-]{0,79}$'},
    'source_revision': {'type': 'string', 'pattern': '^(?:r-)?[a-f0-9]{64}$'},
    'expected_selection': {'anyOf': [_SELECTION, {'type': 'null'}]},
    'selection': _SELECTION,
    'intent': {'type': 'string', 'minLength': 2, 'maxLength': 4000},
}}
_CONTEXT_KEY = 'pipeline_position_model_turn'


def bind_turn(context, message_id, cancel):
    from runteams_core.automation.chat_automation_tool import _binding as asset_chat

    from runteams_core.employees import employee_references
    profile = context.get(chat_setup.TURN_CONTEXT)
    if (isinstance(profile, chat_setup.SetupTurn) and profile.kind == 'employee'
            and profile.reference.get('schema') == employee_references.SOURCE_SCHEMA
            and profile.message_id == message_id and not context.get('background_chat_turn')
            and not getattr(cancel, 'background_employee_work', False)
            and not getattr(cancel, 'background_chat_turn', False)):
        context[_CONTEXT_KEY] = profile
        return True
    if (type(message_id) is not int or message_id < 1
            or getattr(cancel, 'background_employee_work', False)
            or getattr(cancel, 'background_chat_turn', False)):
        return False
    from runteams_core.storage import device_data

    chat_id = context.get('chat_id')
    try:
        scope = device_data.identity()
        binding = asset_chat(chat_id) if context.get('actor_id') == principal(scope) else None
        if not binding or binding[0] != 'pipeline':
            return False
        epoch = device_data.epoch(chat_id)
    except (ValueError, OSError, PermissionError, sqlite3.Error):
        return False
    context[_CONTEXT_KEY] = chat_setup.SetupTurn(chat_id, message_id, epoch, scope, binding[0], binding[1], cancel)
    return True


def _execute(core, pipeline_context, turn, arguments, message):
    from jsonschema import Draft202012Validator

    if not Draft202012Validator(INPUT_SCHEMA).is_valid(arguments):
        raise ContractError('员工模型请求无效。')
    operation, key = arguments['operation'], arguments.get('position_key')
    employee = turn.kind == 'employee'
    if employee and key is not None:
        raise ContractError('员工对话只能修改当前员工的模型。')
    change = None
    if operation == 'inspect':
        if arguments.keys() - {'operation', 'position_key'}:
            raise ContractError('检查只接受岗位。')
    else:
        required = {'operation', 'source_revision', 'expected_selection', 'intent'}
        if not employee:
            required.add('position_key')
        if operation == 'set':
            required.add('selection')
        intent = (arguments.get('intent') or '').strip()
        if set(arguments) != required or len(intent) < 2 or intent not in message:
            raise ContractError('请根据本轮用户的明确要求提交原话和岗位选择。')
        change = {name: arguments[name] for name in ('source_revision', 'expected_selection')}
        change['selection'] = arguments.get('selection')
    status = {'inspect': 'checked', 'set': 'saved', 'reset': 'reset'}[operation]
    if employee:
        from runteams_core.pipelines.pipeline_position_runtime import employee_configuration
        return {'status': status, 'applies_to': 'employee_and_positions', **employee_configuration(turn.reference, change)}
    _, asset = pipeline_context.definition(turn.reference)
    positions = [position for position in asset['pipeline']['positions']
                 if position['kind'] == 'employee' and (key is None or position['key'] == key)]
    if key is not None and not positions:
        raise ContractError('当前团队没有这个员工岗位。')
    result = []
    for position in positions:
        configuration = pipeline_context.position_runtime(core, turn.reference, position['key'], change)
        if key is None:
            configuration = {name: value for name, value in configuration.items() if name != 'channels'}
        result.append({'position_key': position['key'], 'position_name': position['name'], **configuration})
    return {'status': status, 'shared_by_employee': True,
            'applies_to': 'new_work_only', 'positions': result}


def call(arguments, context):
    from runteams_core.agents.tools.agent_tool_registry import AgentToolError, AgentToolResult
    from runteams_core.pipelines.pipeline_context import current as pipeline_context
    from runteams_core.work.device_work_services import current as work_core

    turn = context.get(_CONTEXT_KEY)
    if (not isinstance(turn, chat_setup.SetupTurn) or turn.kind not in ('employee','pipeline') or context.get('chat_id') != turn.chat_id
            or context.get('actor_id') != principal(turn.scope)):
        raise AgentToolError('请在当前员工或团队的直属对话中检查员工模型。')
    try:
        message = chat_setup._current_message(turn)
        if turn.kind == 'employee':
            result = _execute(None, None, turn, arguments, message)
        else:
            result = _execute(work_core(), pipeline_context(), turn, arguments, message)
    except (ValueError, PermissionError) as exc:
        raise AgentToolError(str(exc)) from exc
    except (OSError, sqlite3.Error) as exc:
        raise AgentToolError('暂时无法读取或保存员工模型，请重新检查原设置。') from exc
    return AgentToolResult('pipeline_position_models', '已返回员工模型设置。', result)

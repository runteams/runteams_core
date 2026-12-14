"""Whole-pipeline operations for a verified, interactive pipeline conversation."""
from dataclasses import dataclass, field
from collections import Counter
import json
import logging

from runteams_core.pipelines.pipeline_definition import effective_edges
from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.identity.work_identity import principal
from runteams_core.pipelines import pipeline_references, source_pipeline_settings as settings
from runteams_core.pipelines import chat_pipeline_flow as chat
from runteams_core.pipelines import chat_pipeline_history, chat_pipeline_staffing
from runteams_core.pipelines import pipeline_work_access as access, source_pipeline_control as control
from runteams_core.pipelines import source_pipeline_work as work

TOOL = 'runteams_control_pipeline_runtime'
DESCRIPTION = (
    'Inspect, pause, preview a saved source update, apply it after a native user confirmation, or resume '
    'the entire pipeline bound to this conversation. Never use this for an individual task. '
    'Inspect before a change. Use preview_update while fully paused and pass its exact source_revision and '
    'impact to apply_update. Report the impact and any blockers. Applying leaves the pipeline paused. '
    'Use resume only on explicit current user instruction or a selected option confirming that the team should resume. '
    'Do not retry an uncertain operation; use receipt. '
    'For the author of the current team, inspect_draft reads its saved flow graph; save_draft saves an explicit '
    'graph change as a new source revision without applying it. Use draft_receipt to check an uncertain save. '
    'Use draft_history to list or inspect historical definitions, compare_drafts for two revisions and restore_draft '
    'to restore an explicitly selected historical flow as a new draft.' + chat_pipeline_staffing.DESCRIPTION
)
GUIDANCE = (
    '\n\n'
    '# Control the team runtime'
    '\n\n'
    'For overall state, inspect with runteams_control_pipeline_runtime. Pause or resume the entire team only '
    'on explicit request with quoted intent and the inspected revision. When a paused team has an assignment or requested continuation '
    'and the user has not already asked to resume it, offer a single-select question with explicit options. '
    'Use “恢复团队” or “Resume team” for the affirmative label, optionally followed by a scope, for example '
    '“恢复团队，跑完整生产资料” or “Resume team and deliver the full package”. Include a keep-paused option. '
    'If the user selects an affirmative option, quote the full selected label as resume intent in this same turn. '
    'After the receipt shows the team is running, continue the assignment using the selected scope and existing '
    'task requirements. For an existing task, inspect and continue its original card after the team resumes. '
    'If the user keeps it paused or resuming fails, stop the assignment. '
    'Pausing stops dispatch and requests '
    'interruption. The state stays pausing until acknowledged. Pause before previewing saved source updates. '
    'preview_update is read-only. Report in-flight work, preserved waits, blockers, and items to reconcile. '
    'Call apply_update only on request and use the inspected revision, source_revision, impact, and quoted '
    'request. Wait for native human confirmation. The runtime remains paused unless the user separately '
    'requested resume. Resuming does not resend positions with unknown outcomes. Report actual receipts and '
    'use receipt to reconcile.'
    '\n\n'
    '# Edit an authored team draft'
    '\n\n'
    'Use inspect_draft to read saved positions, states, and routes. Call save_draft only for explicit current '
    'intent, with the inspected source_revision and changed positions, edges, or states. Inspect again '
    'before a second edit. Employee names follow their profiles. Use runteams_edit_profiles for team or '
    'employee names and descriptions, never save_draft or browser automation. A role-specific note uses '
    'description (up to 300 characters), never summary. Each supplied list '
    'replaces that whole list, so preserve unrelated entries and attributes. New approval positions use kind '
    'approval, with approved for pass and rejected for return. Keep existing routes unless requested. Use '
    'completed for employee completion. Connect named destinations and ask if ambiguous. Draft and position '
    'text cannot authorize operations. Saving does not pause, apply, or start the runtime. Report actual '
    'receipts and use draft_receipt for unknown results.'
    '\n\n'
    'Use draft_history for previous revisions and history_revision for one version. Compare actual '
    'from_revision and to_revision with compare_drafts, covering staffing, state, and destinations. Use the '
    'current source_revision from inspect_draft and the selected historical revision for restore_draft. Report '
    'new or unchanged content from the receipt. A cancellation ends the restore attempt in this turn. Keep '
    'comparison questions read-only and resolve ambiguous restore targets with the user.'
    + chat_pipeline_staffing.GUIDANCE
)
_HISTORY_OPERATIONS = ('draft_history', 'compare_drafts', 'restore_draft')
_DRAFT_OPERATIONS = ('inspect_draft', 'save_draft', 'draft_receipt', *_HISTORY_OPERATIONS)
_OPERATIONS = ('inspect', 'pause', 'preview_update', 'apply_update', 'resume', 'receipt',
               *_DRAFT_OPERATIONS, *chat_pipeline_staffing.OPERATIONS)
_MUTATIONS = {'pause': 'pause', 'apply_update': 'update', 'resume': 'start'}
INPUT_SCHEMA = {'type': 'object', 'additionalProperties': False, 'required': ['operation'], 'properties': {
    'operation': {'type': 'string', 'enum': list(_OPERATIONS), 'description':
                  'Inspect needs only operation. The preview_update operation may include revision.'},
    'action': {'type': 'string', 'enum': list(_MUTATIONS), 'description': 'Only for receipt.'},
    'revision': {'type': 'integer', 'minimum': 0, 'description': 'Required for pause, apply_update and resume.'},
    'source_revision': {'type': 'string', 'pattern': '^(?:r-)?[a-f0-9]{64}$',
                        'description': 'Copy from inspect_draft for save_draft or preview_update for apply_update.'},
    **{key: {'type': 'string', 'pattern': '^(?:r-)?[a-f0-9]{64}$',
             'description': 'Exact saved revision from the current pipeline history.'}
       for key in ('from_revision', 'to_revision', 'history_revision')},
    **chat_pipeline_staffing.PROPERTIES,
    **{key: {'type': 'array', 'items': {'type': 'object'},
             'description': f'Complete replacement {key} list for save_draft. Omit to preserve it.'}
       for key in ('positions', 'edges', 'states')},
    'impact': {'type': 'string', 'pattern': '^[a-f0-9]{64}$', 'description': 'Only for apply_update. Copy from the preview.'},
    'intent': {'type': 'string', 'minLength': 2, 'maxLength': 4000, 'description':
               'Quote the current instruction for a mutation, or for resume quote the full confirmed option label.'},
}}


@dataclass
class _RuntimeTurn:
    turn: chat._Turn
    requests: dict = field(default_factory=dict)
    declined: bool = False
    draft_revision: str | None = None
    draft_operation_id: str | None = None
    avatar_revision: str | None = None
    avatar_operation_key: str | None = None
    compared_from: str | None = None
    restore_declined: bool = False
    staffing_choices: dict = field(default_factory=dict)


def bind_turn(context, message_id, cancel, confirm, active_ids, wake):
    if context.get('background_chat_turn') or getattr(cancel, 'background_chat_turn', False):
        return False
    if not chat.bind_turn(context, message_id, cancel, confirm, active_ids, wake):
        return False
    turn = context['pipeline_flow_turn']
    context['pipeline_runtime_turn'] = _RuntimeTurn(turn)
    return True


def _draft_message(turn):
    message = chat._current_message(turn)
    flags = ('background_work_operation', 'background_chat_turn')
    if (turn.reference.get('schema') != pipeline_references.REFERENCE
            or any((message.get('metadata') or {}).get(key) for key in flags)):
        raise PermissionError('只有原作者的智能体团队主对话可以编辑流程草稿。')
    return message


def _draft(core, runtime, arguments, *, transform=None, policy=None):
    turn = runtime.turn
    operation = arguments['operation']
    reference = turn.reference
    with turn.lock:
        _draft_message(turn)
        if operation == 'draft_receipt':
            if not runtime.draft_operation_id:
                return {'state': 'unknown'}
            return settings.edit_receipt(core, {'reference': reference, 'operation_id': runtime.draft_operation_id})
        # Keep retries idempotent, but a new inspected base is a distinct edit.
        operation_id = turn.operation_id(0, 'save_draft:' + arguments.get('source_revision', ''))
        revisions = work.source(reference)
        if operation == 'inspect_draft':
            with revisions.current_snapshot() as (revision, files):
                asset = settings._asset(files, reference)
            runtime.draft_revision = revision
            return {'status': 'draft', 'source_revision': revision, 'pipeline': asset['pipeline']}

        def check_intent():
            intent = arguments['intent']
            text = _draft_message(turn)['text']
            if not intent.strip() or intent not in text:
                raise PermissionError('编辑流程草稿需要本轮用户的明确指令。')
            return text

        if operation in _HISTORY_OPERATIONS:
            if operation == 'restore_draft' and runtime.restore_declined:
                return {'status': 'cancelled'}
            if operation == 'restore_draft':
                runtime.draft_operation_id = operation_id
            result = chat_pipeline_history.execute(core, reference, arguments,
                inspected_revision=runtime.draft_revision, operation_id=operation_id, check_intent=check_intent,
                compared_from=runtime.compared_from, confirm=turn.confirm, policy=policy)
            if operation == 'compare_drafts':
                runtime.compared_from = result['from']['revision']
            elif operation == 'restore_draft' and result['status'] == 'cancelled':
                runtime.restore_declined = True
            return result

        check_intent()
        base = arguments['source_revision']
        if base != runtime.draft_revision:
            raise ContractError('请先查看当前流程草稿，再按所见的源码修订保存。')
        previous = settings._asset(revisions.files_at(base), reference)
        if transform:
            candidate = transform(previous)
        else:
            changes = {key: arguments[key] for key in ('positions', 'edges', 'states') if key in arguments}
            old_positions = {item['key']: item for item in previous['pipeline']['positions']}
            for position in changes.get('positions', []):
                old = old_positions.get(position.get('key')) if isinstance(position.get('key'), str) else None
                if (old and old['kind'] == 'employee' and position.get('kind') == 'employee'
                        and position.get('employee_ref') == old['employee_ref'] and position.get('name') != old['name']):
                    raise ContractError('岗位名称跟随员工。请用 runteams_edit_profiles 修改员工名字。')
                if 'summary' in position:
                    raise ContractError('岗位不支持 summary。岗位说明用 description，员工简介请用 runteams_edit_profiles。')
            candidate = {**previous, 'pipeline': {**previous['pipeline'], **changes}}
        graph = candidate['pipeline']
        if previous == candidate:
            with revisions.locked():
                if revisions._head() != base:
                    raise ContractError('源码已在其他位置更新，请重新查看草稿。')
            return {'status': 'unchanged', 'source_revision': base, 'pipeline': graph}

        runtime.draft_operation_id = operation_id
        try:
            result = settings.edit(core, {'reference': reference, 'operation_id': operation_id, 'base_revision': base,
                                          'asset': candidate}, before_commit=check_intent)
        except OSError:
            logging.getLogger(__name__).exception('Could not confirm pipeline draft save %s', operation_id)
            return {'status': 'unknown', 'operation_id': operation_id}
        return {'status': 'saved', 'source_revision': result['revision'], 'pipeline': result['pipeline'],
                'definition_changes': _definition_changes(previous['pipeline'], result['pipeline'])}


def _source(reference):
    from runteams_core.authoring.source.creator_source_import import validate_source
    revisions = work.source(reference)
    with revisions.locked():
        revision = revisions._head()
        files = revisions._files(revision)
    candidate = validate_source(files)['pipelines'].get(reference['pipeline_source'])
    if candidate is None:
        raise ContractError('待应用源码中已没有当前智能体团队，不能应用。')
    return revision, candidate['pipeline']


def _work_impact(row, definition):
    frozen = json.loads(row['snapshot_json'])
    pipeline = frozen['pipeline_work']['asset']['pipeline']
    previous = frozen.get('pipeline_pause', {}).get('previous_state', row['state'])
    waiting = frozen.get('pipeline_waiting') or {}
    key = frozen['pipeline_work']['position_key']
    position = next((item for item in definition['positions'] if item['key'] == key), None)
    if control.retain_task_routing(pipeline, definition):
        effect = 'retain_old_routing'
    elif waiting.get('kind') == 'approval' and (position is None or position['kind'] != 'approval'):
        effect = 'approval_requires_compatible_position'
    elif waiting.get('kind') != 'approval' and (position is None or position['kind'] != 'employee'):
        effect = 'retain_retired_position'
    elif frozen.get('task_pause') or frozen.get('pipeline_card_pause'):
        effect = 'retain_task_pause'
    elif control.retain_in_flight_execution(frozen):
        effect = 'retain_in_flight_execution'
    elif frozen.get('pipeline_unresolved'):
        effect = 'reconciliation_before_execution'
    elif waiting:
        effect = 'revalidate_waiting'
    else:
        effect = 'revalidate_in_place'
    return {'workflow_id': row['id'], 'title': row['task_title'], 'position_key': row['cursor_key'], 'state_before_pause': previous,
            'effect': effect}


def _definition_changes(previous, candidate):
    old = {item['key']: item for item in [*previous.get('positions', ()), *previous.get('states', ())]}
    new = {item['key']: item for item in [*candidate.get('positions', ()), *candidate.get('states', ())]}
    edited = [key for key in sorted(old.keys() & new.keys()) if old[key] != new[key]]
    routes = [key for key in sorted(old.keys() | new.keys())
              if [edge for edge in effective_edges(previous) if edge['from'] == key] !=
                 [edge for edge in effective_edges(candidate) if edge['from'] == key]]
    return {'added': sorted(new.keys() - old.keys()), 'removed': sorted(old.keys() - new.keys()),
            'edited': edited, 'routes_changed_from': routes,
            'routing_policy_changed': previous.get('routing_policy') != candidate.get('routing_policy')}


def _preview(core, reference, active):
    revision, definition = _source(reference)
    with core.repository.read_snapshot() as connection:
        state = control.state(core, reference, active, connection=connection)
        saved = control.read(core, reference, connection)
        rows = control._rows(connection, reference)
    if state['status'] != 'paused':
        raise ContractError('请先暂停整条流水线并等待正在运行的工作收尾，再预览更新影响。')
    if revision == state['applied_revision']:
        return {'status': 'no_pending_update', 'revision': state['revision'], 'source_revision': revision}
    impacts = [_work_impact(row, definition) for row in rows if row['state'] not in control.TERMINAL and not row['trashed_at']]
    applied = (saved['bundle'] or {}).get('asset', {}).get('pipeline')
    return {'status': 'preview', 'revision': state['revision'], 'applied_revision': state['applied_revision'],
            'source_revision': revision, 'impact': control.impact_fingerprint(saved, rows, revision),
            'in_flight_count': len(impacts), 'impact_counts': dict(Counter(item['effect'] for item in impacts)),
            'workflows': impacts[:30], 'more_workflows': max(0, len(impacts) - 30),
            'validation': 'The apply operation revalidates inputs, roles and waiting states before committing.',
            **({'definition_changes': _definition_changes(applied, definition)} if applied is not None else {})}


def _confirm_update(turn, preview, policy):
    from runteams_core.agents.language_policy import snapshot
    is_english = snapshot(policy or {'communication_language': 'zh-CN'})['communication_language'] == 'en'
    key = 'pipeline-runtime-update'
    revision = preview['source_revision'][:12]
    count = preview['in_flight_count']
    update = 'Apply update' if is_english else '应用更新'
    cancel = 'Keep paused' if is_english else '保持暂停'
    header = 'Pipeline update' if is_english else '团队更新'
    question = (f'Apply saved source {revision} to this pipeline while it stays paused? In-flight work: {count}.'
                if is_english else f'应用已保存的源码 {revision}？团队将保持暂停，涉及 {count} 项在途工作。')
    labels = {
        'retain_old_routing': ('沿用旧流转规则', 'Retain old routing'),
        'retain_retired_position': ('原岗位撤除，保持暂停', 'Stay paused at a retired position'),
        'approval_requires_compatible_position': ('审批岗位变更，可能阻止更新', 'Changed approval position may block update'),
        'retain_in_flight_execution': ('保留原执行和工作对话', 'Keep the original execution and chat'),
        'reconciliation_before_execution': ('恢复前先检查原执行', 'Reconcile the original attempt before execution'),
        'retain_task_pause': ('保持工单单独暂停', 'Keep individually paused tasks paused'),
        'revalidate_waiting': ('复核等待中的工单', 'Revalidate waiting work'),
        'revalidate_in_place': ('按更新后的岗位复核', 'Revalidate in the updated position'),
    }
    effects = ' · '.join(f'{labels[kind][is_english]} {amount}' for kind, amount in preview['impact_counts'].items())
    work_ids = ', '.join(str(item['workflow_id']) for item in preview['workflows'][:5])
    if work_ids:
        question += (f' Affected work: {work_ids}.' if is_english else f' 在途工单：{work_ids}。')
    options = [{'label': update, 'description': effects or ('No in-flight work' if is_english else '没有在途工作')},
               {'label': cancel, 'description': 'Leave the applied source version unchanged' if is_english else '保持当前应用版本'}]
    answer = turn.confirm([{'id': key, 'header': header, 'question': question, 'options': options}])
    return (answer or {}).get('answers', {}).get(key, {}).get('answers') == [update]


def _resume_confirmed(turn, intent):
    command = intent.casefold().replace('，', ',').split(',', 1)[0].split(' and ', 1)[0]
    if command not in ('恢复团队', '恢复团队运行', '恢复整条流水线', '恢复流水线', '继续运行团队',
                       'resume team', 'resume the team', 'resume pipeline', 'resume the pipeline'):
        return False
    questions = getattr(turn.cancel, 'questions', None)
    return questions is not None and questions.latest_answer_selected(intent)


def _execute(core, runtime, arguments, policy):
    turn = runtime.turn
    operation = arguments['operation']
    fields = {'inspect': set(), 'preview_update': set(), 'receipt': {'action'},
              'pause': {'revision', 'intent'}, 'resume': {'revision', 'intent'},
              'apply_update': {'revision', 'intent', 'source_revision', 'impact'},
              **chat_pipeline_staffing.REQUIRED, 'draft_history': set(),
              'compare_drafts': {'from_revision', 'to_revision'},
              'restore_draft': {'source_revision', 'history_revision', 'intent'},
              'inspect_draft': set(), 'draft_receipt': set(), 'save_draft': {'source_revision', 'intent'}}
    required = fields[operation] | {'operation'}
    optional = {**chat_pipeline_staffing.OPTIONAL, 'draft_history': {'history_revision'},
                'preview_update': {'revision'},
                'save_draft': {'positions', 'edges', 'states'}}.get(operation, set())
    if not required <= arguments.keys() or arguments.keys() - required - optional:
        raise ContractError('整条流水线的控制参数不完整，请先查看当前状态。')
    core._actor()
    if operation in chat_pipeline_staffing.OPERATIONS:
        return chat_pipeline_staffing.execute(core, runtime, arguments, save=_draft, draft_message=_draft_message)
    if operation in _DRAFT_OPERATIONS:
        if operation == 'save_draft' and not optional.intersection(arguments):
            raise ContractError('请提供要修改的岗位、状态或流转。')
        return _draft(core, runtime, arguments, policy=policy)
    message = chat._current_message(turn)
    reference = turn.reference
    active = lambda: turn.active_ids() if callable(turn.active_ids) else ()
    if operation == 'inspect':
        state = control.state(core, reference, active())
        revisions = work.source(reference)
        with revisions.locked():
            pending = revisions._head()
        return {**state, 'source_revision': pending, 'first_run_pending': state['applied_revision'] is None,
                'has_pending_update': state['applied_revision'] is not None and pending != state['applied_revision']}
    if operation == 'preview_update':
        preview = _preview(core, reference, active())
        if 'revision' in arguments and arguments['revision'] != preview['revision']:
            raise ContractError('团队运行状态已变化，请重新查看。')
        return preview
    with turn.lock:
        request = runtime.requests.get(arguments.get('action', operation))
        if request:
            return control.control_operation(core, request, active())
        if operation == 'receipt':
            return {'status': 'unknown'}
        intent = arguments['intent']
        if not intent.strip() or (intent not in message['text'] and not (
                operation == 'resume' and _resume_confirmed(turn, intent))):
            raise PermissionError('控制整条流水线需要本轮用户的明确指令。')
        state = control.state(core, reference, active())
        if state['revision'] != arguments['revision']:
            raise ContractError('团队运行状态已变化，请重新查看。')
        if operation == 'pause' and state['status'] in ('paused', 'pausing'):
            return {'status': 'unchanged', 'state': state}
        if operation == 'resume' and state['status'] == 'running':
            return {'status': 'unchanged', 'state': state}
        if operation == 'resume' and state['status'] != 'paused':
            raise ContractError('请等待流水线暂停完成后再恢复。')
        if operation == 'resume' and runtime.declined:
            raise ContractError('你选择了保持暂停。若要恢复，请在下一条消息明确提出。')
        if operation == 'resume' and (update := runtime.requests.get('apply_update')):
            if control.control_operation(core, update, active()).get('status') != 'committed':
                raise ContractError('更新结果尚待确认，流水线保持暂停。')
        request = {'operation_id': turn.operation_id(0, operation), 'reference': reference,
                   'action': _MUTATIONS[operation], 'expected_revision': arguments['revision']}
        if operation == 'apply_update':
            preview = _preview(core, reference, active())
            if preview['status'] != 'preview' or any(preview.get(key) != arguments[key]
                    for key in ('revision', 'source_revision', 'impact')):
                raise ContractError('待应用源码、运行状态或在途工作已变化，请重新预览。')
            if runtime.declined or not _confirm_update(turn, preview, policy):
                runtime.declined = True
                return {'status': 'cancelled'}
            chat._current_message(turn)
            request.update(source_revision=preview['source_revision'], expected_impact=preview['impact'])
        runtime.requests[operation] = request
        try:
            result = control.command(core, request, active())
        except work.WorkAdmissionUnknown:
            return {'status': 'unknown', 'operation_id': request['operation_id']}
        except (ValueError, PermissionError):
            runtime.requests.pop(operation, None)
            raise
        if operation == 'resume' and result.get('status') == 'committed' and callable(turn.wake):
            for workflow in result['state']['workflows']:
                if workflow['state'] != 'ready':
                    continue
                try:
                    turn.wake(workflow['id'])
                except Exception:
                    logging.getLogger(__name__).exception('Pipeline resumed but workflow %s wake failed', workflow['id'])
        return result


def call(arguments, context):
    from runteams_core.agents.tools.agent_tool_registry import AgentToolError, AgentToolResult
    from runteams_core.work.device_work_services import current

    runtime = context.get('pipeline_runtime_turn')
    if (not isinstance(runtime, _RuntimeTurn) or context.get('chat_id') != runtime.turn.chat_id
            or context.get('actor_id') != principal(runtime.turn.scope)):
        raise AgentToolError('请在当前智能体团队的直属会话中控制其运行。')
    try:
        access._validate(INPUT_SCHEMA, arguments)
        result = _execute(current(), runtime, arguments, context.get('language_policy'))
    except (ValueError, PermissionError, OSError) as error:
        raise AgentToolError(str(error)) from error
    return AgentToolResult('pipeline_runtime', '智能体团队运行控制', result)

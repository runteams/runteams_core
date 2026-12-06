"""Phone projection and receipts for the desktop's single-task control."""
import json
from uuid import UUID, uuid5

from runteams_core.authoring.creator_contracts import digest
from runteams_core.employees import task_pause
from runteams_core.employees.employee_work_contracts import SCHEMA
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import source_pipeline_control, source_pipeline_flow, source_pipeline_trash
from runteams_core.work.device_work import DeviceWorkStorage

_RETRY_MODES = ('launch', 'retry')


def projection(connection, row, frozen):
    state = row['state']
    if frozen.get('schema') != SCHEMA or state not in ('running', 'paused', 'ready', *source_pipeline_flow.CONTINUABLE_STATES):
        return None
    if frozen.get('pipeline_recovery_pending') or DeviceWorkStorage.restore_blocks_execution(connection, row['id']):
        return None
    pause = frozen.get('task_pause') or {}
    if state == 'paused' and pause.get('settling'):
        return {'phase': 'pausing'}
    pipeline = frozen.get('pipeline_work')
    if pipeline and state in ('ready', 'running', 'paused'):
        saved = source_pipeline_control.read(None, pipeline['reference'], connection)
        if saved['status'] == 'pausing':
            return {'phase': 'pausing'}
        if (state == 'paused' and saved['status'] == 'paused'
                and not pause and not frozen.get('pipeline_card_pause') and frozen.get('pipeline_pause')):
            return {'action': 'resume', 'token': f"team:{saved['revision']}"}
    if state == 'ready':
        return {'phase': 'resuming'} if frozen.get('task_resume_pending') else None
    if state in source_pipeline_flow.CONTINUABLE_STATES:
        if not pipeline or (frozen.get('pipeline_execution') or {}).get('active'):
            return None
        saved = source_pipeline_control.read(None, pipeline['reference'], connection)
        roles = (saved.get('bundle') or {}).get('roles', {})
        if saved['status'] != 'running':
            return None
        retry = source_pipeline_flow.retry_mode(state, row['cursor_key'], frozen, roles,
                                                launch_error=source_pipeline_flow.launch_failure(connection, row, frozen))
        if retry == 'recheck':
            return {'recheck': True}
        if retry in _RETRY_MODES:
            return {'action': 'continue', 'token': _continuation_token(row, frozen, retry)}
        if not source_pipeline_flow.can_continue_execution(state, row['cursor_key'], frozen, roles):
            return None
        return {'action': 'continue', 'token': _continuation_token(row, frozen)}
    action = task_pause.projected_action(None, connection, state, frozen)
    if not action:
        return None
    return {'action': action, 'token': digest([row['id'], action, row['updated_at'], task_pause.identity(frozen)])}


def _continuation_token(row, frozen, mode='continue'):
    stamp = digest([row['id'], mode, row['updated_at'], task_pause.identity(frozen)])
    visit = frozen['pipeline_visit']
    return f'{visit}:{stamp}' if mode == 'continue' else f'{visit}:{mode}:{stamp}'


def continue_execution(core, operation, identifier, target, active_ids):
    if not isinstance(target, str):
        raise ContractError('任务状态已变化，请刷新后重试。')
    visit, delimiter, payload = target.partition(':')
    if not delimiter or not visit.isascii() or not visit.isdecimal() or len(visit) > 16:
        raise ContractError('任务状态已变化，请刷新后重试。')
    mode, typed, _ = payload.partition(':')
    if not typed:
        mode = 'continue'
    elif mode not in _RETRY_MODES:
        raise ContractError('任务状态已变化，请刷新后重试。')
    with core.repository.read_snapshot() as connection:
        row = connection.execute('SELECT snapshot_json FROM workflow_runs WHERE id=?', (identifier,)).fetchone()
    frozen = json.loads(row['snapshot_json']) if row else {}
    reference = (frozen.get('pipeline_work') or {}).get('reference')
    if not reference:
        raise ContractError('任务状态已变化，请刷新后重试。')
    source_pipeline_trash.check_available(core, reference)

    def guard(row, current):
        if (current.get('pipeline_recovery_pending') or current.get('schema') != SCHEMA
                or _continuation_token(row, current, mode) != target):
            raise ContractError('任务状态已变化，请刷新后重试。')

    request = {
        'operation_id': str(uuid5(UUID(operation), f'continue:{identifier}:{target}')),
        'reference': reference, 'workflow_id': identifier, 'expected_visit': int(visit),
        'action': 'continue' if mode == 'continue' else 'retry',
    }
    if mode != 'continue':
        request['verified'] = False
    return source_pipeline_flow.command(core, request, active_ids, guard=guard)


def resume_team(core, operation, identifier, target, active_ids):
    prefix, _, revision = target.partition(':')
    if prefix != 'team' or not revision.isascii() or not revision.isdecimal() or len(revision) > 16:
        raise ContractError('任务状态已变化，请刷新后重试。')
    with core.repository.read_snapshot() as connection:
        row = connection.execute(
            'SELECT w.* FROM workflow_runs w JOIN tasks t ON t.id=w.task_id WHERE w.id=? AND t.trashed_at IS NULL',
            (identifier,),
        ).fetchone()
        frozen = json.loads(row['snapshot_json']) if row else {}
        reference = (frozen.get('pipeline_work') or {}).get('reference')
        if not reference:
            raise ContractError('当前任务不属于智能体团队。')
        request = {'operation_id': str(uuid5(UUID(operation), f'team:{identifier}')),
                   'reference': reference, 'action': 'start', 'expected_revision': int(revision)}
        if source_pipeline_control.control_operation(core, request, active_ids)['status'] == 'committed':
            return
        offer = projection(connection, row, frozen)
        if offer != {'action': 'resume', 'token': target}:
            raise ContractError('任务状态已变化，请刷新后重试。')
    source_pipeline_control.command(core, request, active_ids)


def perform(core, operation, identifier, action, target):
    """Validate the offered action and commit its receipt with the state change."""
    core._actor()
    stream = 'mobile-task-control:' + operation
    fingerprint = digest([identifier, action, target])
    with core.repository.connect() as connection:
        connection.execute('BEGIN IMMEDIATE')
        prior = connection.execute(
            "SELECT data_json FROM events WHERE stream=? AND type='mobile.task_controlled'", (stream,),
        ).fetchone()
        if prior:
            receipt = json.loads(prior[0])
            if receipt['digest'] != fingerprint:
                raise ContractError('该操作编号已用于其他任务。')
            return receipt['result']
        row = connection.execute(
            'SELECT w.* FROM workflow_runs w JOIN tasks t ON t.id=w.task_id WHERE w.id=? AND t.trashed_at IS NULL',
            (identifier,),
        ).fetchone()
        frozen = json.loads(row['snapshot_json']) if row else {}
        available = projection(connection, row, frozen) if row else None
        if (not isinstance(target, str) or not available or available.get('action') != action
                or available.get('token') != target):
            raise ContractError('任务状态已变化，请刷新后重试。')
        result = {'ok': True, **task_pause.command(core, identifier, action, task_pause.identity(frozen))}
        core.repository.event(stream, 'mobile.task_controlled', {'digest': fingerprint, 'result': result},
                              connection=connection)
    return result

"""Phone projection and receipts for the desktop's single-task control."""
import json
from uuid import UUID, uuid5

from runteams_core.authoring.creator_contracts import digest
from runteams_core.employees import task_pause
from runteams_core.employees.employee_work_contracts import SCHEMA
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import source_pipeline_control, source_pipeline_flow, source_pipeline_trash
from runteams_core.work.device_work import DeviceWorkStorage


def _identity(frozen):
    return {
        'reference': (frozen.get('pipeline_work') or {}).get('reference') or frozen.get('employee_reference'),
        'visit': frozen.get('pipeline_visit'),
        'attempt': frozen.get('employee_run_id'),
        'revision': frozen.get('task_control_revision'),
    }


def projection(connection, row, frozen):
    state = row['state']
    if frozen.get('schema') != SCHEMA or state not in ('running', 'paused', 'ready', *source_pipeline_flow.CONTINUABLE_STATES):
        return None
    if frozen.get('pipeline_recovery_pending') or DeviceWorkStorage.restore_blocks_execution(connection, row['id']):
        return None
    pause = frozen.get('task_pause') or {}
    if state == 'paused' and pause.get('settling'):
        return {'phase': 'pausing'}
    if state == 'ready':
        return {'phase': 'resuming'} if frozen.get('task_resume_pending') else None
    if state == 'paused' and (not pause or (frozen.get('pipeline_execution') or {}).get('active')):
        return None
    pipeline = frozen.get('pipeline_work')
    if state in source_pipeline_flow.CONTINUABLE_STATES:
        if not pipeline or (frozen.get('pipeline_execution') or {}).get('active'):
            return None
        saved = source_pipeline_control.read(None, pipeline['reference'], connection)
        roles = (saved.get('bundle') or {}).get('roles', {})
        if saved['status'] != 'running' or not source_pipeline_flow.can_continue_execution(
                state, row['cursor_key'], frozen, roles):
            return None
        return {'action': 'continue', 'token': _continuation_token(row, frozen)}
    if pipeline and source_pipeline_control.read(None, pipeline['reference'], connection)['status'] != 'running':
        return None
    action = 'pause' if state == 'running' else 'resume'
    return {'action': action, 'token': digest([row['id'], action, row['updated_at'], _identity(frozen)])}


def _continuation_token(row, frozen):
    stamp = digest([row['id'], 'continue', row['updated_at'], _identity(frozen)])
    return f'{frozen["pipeline_visit"]}:{stamp}'


def snapshot_fields(connection, row, frozen):
    control = projection(connection, row, frozen)
    if control and control.get('action') == 'continue':
        # Keep the new action out of the enum decoded by older apps.
        return {'task_control': None, 'task_continuation': control['token']}
    return {'task_control': control, 'task_continuation': None}


def continue_execution(core, operation, identifier, target, active_ids):
    if not isinstance(target, str):
        raise ContractError('任务状态已变化，请刷新后重试。')
    visit, delimiter, _ = target.partition(':')
    if not delimiter or not visit.isascii() or not visit.isdecimal() or len(visit) > 16:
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
                or _continuation_token(row, current) != target):
            raise ContractError('任务状态已变化，请刷新后重试。')

    return source_pipeline_flow.command(core, {
        'operation_id': str(uuid5(UUID(operation), f'continue:{identifier}:{target}')),
        'reference': reference, 'workflow_id': identifier, 'expected_visit': int(visit), 'action': 'continue',
    }, active_ids, guard=guard)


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
        result = {'ok': True, **task_pause.command(core, identifier, action, _identity(frozen))}
        core.repository.event(stream, 'mobile.task_controlled', {'digest': fingerprint, 'result': result},
                              connection=connection)
    return result

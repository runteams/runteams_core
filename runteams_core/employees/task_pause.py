"""User-initiated suspension of a single SDK task, fenced by its execution identity."""
import json
import uuid

from runteams_core.employees.employee_work_contracts import SCHEMA, verify_prepared_session
from runteams_core.foundation.contracts import ContractError
from runteams_core.storage.repository import utc_now


def _row(connection, identifier):
    return connection.execute(
        'SELECT w.* FROM workflow_runs w JOIN tasks t ON t.id=w.task_id '
        'WHERE w.id=? AND t.trashed_at IS NULL', (identifier,)).fetchone()


def _save(connection, row, frozen, state):
    now = utc_now()
    encoded = json.dumps(frozen, ensure_ascii=False)
    connection.execute('UPDATE workflow_runs SET state=?,snapshot_json=?,updated_at=?,available_at=? WHERE id=?',
                       (state, encoded, now, now if state == 'ready' else None, row['id']))
    connection.execute('UPDATE tasks SET state=?,pipeline_snapshot_json=?,updated_at=? WHERE id=?',
                       (state, encoded, now, row['task_id']))


def identity(frozen):
    return {'reference': (frozen.get('pipeline_work') or {}).get('reference') or frozen.get('employee_reference'),
            'visit': frozen.get('pipeline_visit'), 'attempt': frozen.get('employee_run_id'),
            'revision': frozen.get('task_control_revision')}


def available_action(state, frozen):
    if frozen.get('schema') != SCHEMA or frozen.get('pipeline_recovery_pending'):
        return None
    if state == 'running':
        return 'pause'
    marker = frozen.get('task_pause')
    if (state == 'paused' and marker and not marker.get('settling')
            and not (frozen.get('pipeline_execution') or {}).get('active')):
        return 'resume'
    return None


def _team_running(core, connection, frozen):
    pipeline = frozen.get('pipeline_work')
    if not pipeline:
        return True
    from runteams_core.pipelines import source_pipeline_control
    return source_pipeline_control.read(core, pipeline['reference'], connection)['status'] == 'running'


def projected_action(core, connection, state, frozen):
    action = available_action(state, frozen)
    return action if action and _team_running(core, connection, frozen) else None


def settle(core, identifier):
    """The executor has exited. A pending program reconciliation still owns the task."""
    with core.repository.connect() as connection:
        row = _row(connection, identifier)
        frozen = json.loads(row['snapshot_json']) if row else {}
        marker = frozen.get('task_pause') or {}
        if (row and row['state'] == 'paused' and marker.get('settling')
                and not frozen.get('pipeline_recovery_pending') and not (frozen.get('pipeline_execution') or {}).get('active')):
            marker['settling'] = False
            _save(connection, row, frozen, 'paused')


def command(core, identifier, action, data):
    core._actor()
    with core.repository.connect() as connection:
        connection.execute('BEGIN IMMEDIATE')
        core.repository.storage.assert_executable(identifier)
        row = _row(connection, identifier)
        frozen = json.loads(row['snapshot_json']) if row else {}
        pipeline = frozen.get('pipeline_work') or {}
        marker = frozen.get('task_pause') or {}
        if frozen.get('schema') != SCHEMA or data != identity(frozen) or action not in ('pause', 'resume'):
            raise ContractError('任务已变化，请刷新后重试。')
        if not _team_running(core, connection, frozen):
            raise ContractError('请先让团队继续运行。')
        operation = str(uuid.uuid4())
        if available_action(row['state'], frozen) != action:
            if action == 'pause':
                raise ContractError('任务已结束或状态已变化。')
            if row['state'] == 'paused' and not marker:
                raise ContractError('请先核对原任务的执行记录，再继续。')
            raise ContractError('请等待原任务暂停后再继续。')
        if action == 'pause':
            frozen['task_pause'] = {'settling': True, 'previous_state': 'interrupted' if frozen.get('send_admitted') else 'ready'}
            state = 'paused'
        else:
            state = marker['previous_state']
            if state == 'interrupted' and frozen.get('send_admitted'):
                from runteams_core.storage import product_store
                verify_prepared_session(frozen, product_store.get_chat(frozen['work_chat_id'], include_messages=False),
                                        identifier, row['task_id'])
                if pipeline:
                    from runteams_core.pipelines import source_pipeline_control, source_pipeline_flow as flow
                    bundle = source_pipeline_control.bundle_for_work(core, connection, frozen)
                    if not flow.can_continue_execution(state, row['cursor_key'], frozen, bundle['roles']):
                        raise ContractError('请先核对原岗位的执行结果。')
                    flow.prepare_continuation(frozen, operation)
                else:
                    frozen.pop('employee_run_id')
                    frozen.pop('send_admitted')
                    frozen['employee_followup'] = {'operation_id': operation, 'action': 'continue_work',
                                                   'response': '', 'attachments': []}
                state = 'ready'
            if state == 'ready':
                frozen['task_resume_pending'] = True
            frozen.pop('task_pause', None)
            frozen.pop('pipeline_pause', None)
        frozen['task_control_revision'] = operation
        _save(connection, row, frozen, state)
        core.repository.event('workflow_run:' + str(identifier), 'workflow.task_' + action,
                              {'operation_id': operation}, connection=connection)
        if action == 'pause':
            # Claims reset this event under the same writer fence.
            core._cancel_event(identifier).set()
    return {'state': state, 'revision': operation}

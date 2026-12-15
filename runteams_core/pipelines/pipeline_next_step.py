"""The single answer to what the user can do with a pipeline task now.

The task panel, the task lists and the phone all read this projection. Commands
still validate their own preconditions when the user acts.
"""


def next_step(connection, row, frozen, *, active=False, check_restore_barrier=True):
    """Return the kind of action the task is waiting for, or None."""
    from runteams_core.pipelines import source_pipeline_control as control
    from runteams_core.pipelines import source_pipeline_flow as flow
    from runteams_core.pipelines.pipeline_card_actions import visit_limit_stop
    from runteams_core.pipelines.pipeline_input_contracts import task_input_contract
    from runteams_core.work.device_work import DeviceWorkStorage

    state, cursor = row['state'], row['cursor_key']
    context = frozen.get('pipeline_work') or {}
    reference = context.get('reference')
    if (not reference or state in ('ready', 'running', 'completed', 'canceled') or active
            or frozen.get('pipeline_recovery_pending') or (frozen.get('pipeline_execution') or {}).get('active')
            or check_restore_barrier and DeviceWorkStorage.restore_blocks_execution(connection, row['id'])):
        return None
    runtime = control.read(None, reference, connection)
    roles = (runtime.get('bundle') or {}).get('roles', {})
    if state == 'paused':
        held_by_team = (runtime['status'] == 'paused' and frozen.get('pipeline_pause')
                        and not frozen.get('task_pause') and not frozen.get('pipeline_card_pause'))
        retired = context.get('position_key') not in roles and (frozen.get('pipeline_waiting') or {}).get('kind') != 'approval'
        return 'resume_team' if held_by_team and not retired else None
    if runtime['status'] != 'running':
        return None
    if state == 'needs_approval':
        return 'approve' if _has_decisions(frozen, cursor) else None

    stopped_for_input = state in ('blocked', 'needs_human')
    frozen = flow.with_review_request(row, frozen)
    launch_error = flow.launch_failure(connection, row, frozen)
    retry = flow.retry_mode(state, cursor, frozen, roles, launch_error=launch_error)
    if retry == 'launch':
        return 'restart'
    if stopped_for_input:
        if flow.signing_setup(frozen):
            return 'signing'
        if preparation := _preparation(frozen):
            return preparation
        if flow.task_response_available(frozen):
            return 'answer'
        if state == 'blocked' and task_input_contract(frozen, cursor):
            return 'repair_input'
    if retry == 'recheck':
        return 'recheck'
    if retry == 'retry':
        return 'retry'
    if flow.can_continue_execution(state, cursor, frozen, roles):
        return 'continue'
    if retry == 'verify':
        # The last attempt may have changed something outside the task. Only the user can accept a rerun.
        return 'confirm_retry'
    return 'resume_limit' if visit_limit_stop(connection, row, frozen) else None


def _has_decisions(frozen, cursor):
    from runteams_core.pipelines.pipeline_definition import effective_edges

    waiting = frozen.get('pipeline_waiting') or {}
    if waiting.get('kind') != 'approval' or waiting.get('position_key') != cursor:
        return False
    request = waiting.get('approval_request') or {}
    if 'options' in request:
        return bool(request['options'])
    definition = ((frozen.get('pipeline_work') or {}).get('asset') or {}).get('pipeline') or {}
    return any(edge['from'] == cursor for edge in effective_edges(definition))


def _preparation(frozen):
    setup = frozen.get('pipeline_setup_required') or {}
    chat = setup.get('chat_id')
    if (type(chat) is not int or chat <= 0 or chat != frozen.get('work_chat_id')
            or frozen.get('send_admitted') or frozen.get('employee_run_id')):
        return None
    return {'workspace_required': 'workspace', 'connection_required': 'connection'}.get(setup.get('reason'), 'preflight')


def task_indicator_state(connection, row, frozen, *, active=False, check_restore_barrier=True):
    """Project the task status for the board, the page header and both sidebars."""
    state = row['state']
    if state in ('ready', 'running'):
        return state
    if state not in ('needs_approval', 'needs_human', 'blocked', 'failed', 'interrupted'):
        return None
    if not frozen.get('pipeline_work'):
        chat = frozen.get('work_chat_id') or (frozen.get('source') or {}).get('chat_id')
        return 'attention' if state == 'needs_human' and type(chat) is int and chat > 0 else 'blocked'
    step = next_step(connection, row, frozen, active=active, check_restore_barrier=check_restore_barrier)
    if step == 'recheck' and not frozen.get('pipeline_unanswered'):
        return 'blocked'
    return 'attention' if step else 'blocked'

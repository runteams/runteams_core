"""Project the task's current stop from its workflow ledger and execution receipts."""

STOPPED = frozenset(('blocked', 'needs_human', 'failed', 'interrupted', 'paused', 'canceled'))
NEW_EXECUTION = frozenset(('workflow.created', 'workflow.claimed', 'workflow.routed',
                           'workflow.retry_scheduled', 'workflow.launch_retried', 'workflow.stage_retried', 'workflow.stage_continued',
                           'workflow.human_responded', 'workflow.resumed_after_visit_limit'))


def current_stop_event(state, cursor, visit, events):
    for event in events:
        kind, data = event['type'], event['data_json']
        if kind in NEW_EXECUTION:
            return None
        if data.get('position_key', cursor) != cursor or data.get('visit', visit) != visit:
            continue
        if kind == 'workflow.' + state or (state == 'blocked' and kind == 'workflow.loop_guarded'):
            return event
    return None


def _reason(*values):
    return next((text.strip() for text in values if isinstance(text, str) and text.strip() not in (
        '', '请查看原工作对话。', '原工作结果需要核对，不会自动重发。')), '')


def _run_reason(run):
    output = run.get('output_json') or {}
    return _reason(run.get('failure_reason'), (output.get('output') or {}).get('reason'),
                   output.get('reason'), *(output.get('issues') or []), output.get('summary'))


def _rejected_resume(run):
    order, result = run.get('input_json') or {}, run.get('output_json') or {}
    return ((order.get('followup') or {}).get('action') == 'continue_work'
            and result.get('transport_status') == 'blocked'
            and '请从智能体团队交办或处理工作，岗位内部对话不能单独启动。' in (result.get('issues') or ()))


def _team_interruption(events, visit, run_id):
    stopped = None
    for event in reversed(events):
        kind, data = event['type'], event['data_json']
        if kind in NEW_EXECUTION:
            break
        if kind != 'workflow.paused':
            continue
        if data.get('visit') == visit and data.get('employee_run_id') == run_id:
            stopped = event
        if stopped and data.get('previous_state') == 'running':
            return {'kind': 'interrupted_by_team_pause', 'created_at': stopped['created_at']}
    return None


def project(work):
    state, cursor = work['state'], work['cursor_key']
    if state not in STOPPED:
        return None
    frozen = work['snapshot_json']
    if work.get('execution_blocked_by_restore'):
        return None  # The drawer already explains the restore barrier.
    stage = frozen['pipeline_work']
    waiting = frozen.get('pipeline_waiting') or {}
    event = current_stop_event(state, cursor, frozen.get('pipeline_visit'), reversed(work.get('events', ())))
    data = event['data_json'] if event else {}
    timestamp = {'created_at': event['created_at']} if event else {}

    if state == 'paused':
        if frozen.get('task_pause'):
            return None if frozen['task_pause'].get('settling') else {'kind': 'card_paused'}
        card_pause = frozen.get('pipeline_card_pause') or {}
        if card_pause.get('reason') in ('user_paused', 'restored_from_trash'):
            return {'kind': card_pause['reason']}
        if frozen.get('pipeline_pause'):
            return {'kind': 'team_paused', **timestamp}
        if card_pause and not work['task'].get('trashed_at'):
            return {'kind': 'card_paused'}
        return None
    if event and event['type'] == 'workflow.loop_guarded' and type(data.get('limit')) is int:
        return {'kind': 'visit_limit', 'limit': data['limit'], **timestamp}
    if state == 'canceled' and frozen.get('pipeline_card_stop'):
        return {'kind': 'stopped_by_request', **timestamp}

    column = next((item for item in stage['asset']['pipeline'].get('states', ()) if item['key'] == cursor), None)
    parked = state == 'blocked' and column and column['kind'] == 'pool'
    run_id = waiting.get('source_run_id') or frozen.get('employee_run_id')
    run = next((item for item in work.get('employee_runs', ()) if item['id'] == run_id
                and item['position_key'] == (stage['position_key'] if parked else cursor)), None)
    if work.get('can_continue_execution') and run and _rejected_resume(run):
        return {'kind': 'resume_launch_rejected', 'run_id': run_id, **timestamp}
    if (state == 'interrupted' and run
            and (run.get('output_json') or {}).get('transport_status') in ('canceled', 'cancelled')):
        if detail := _team_interruption(work.get('events', ()), frozen['pipeline_visit'], run_id):
            return detail
    if run and run['state'] == 'failed' and _reason(run.get('failure_reason')):
        return {'kind': 'recorded', 'text': _reason(run['failure_reason']), 'run_id': run_id, **timestamp}
    if text := _reason(data.get('reason')):
        return {'kind': 'recorded', 'text': text, **timestamp}
    if data.get('result_missing_on_recovery'):
        return {'kind': 'result_missing_on_recovery', **timestamp}
    if run and run['state'] in ('blocked', 'needs_human', 'failed', 'interrupted') and not waiting:
        if text := _run_reason(run):
            return {'kind': 'recorded', 'text': text, 'run_id': run_id, **timestamp}
    if parked:
        return {'kind': 'waiting_in_column', 'name': column['name']}
    if state == 'canceled' and column and column['kind'] == 'dropped':
        return {'kind': 'dropped_in_column', 'name': column['name']}
    if state == 'canceled' and event:
        return {'kind': 'canceled', **timestamp}
    return None

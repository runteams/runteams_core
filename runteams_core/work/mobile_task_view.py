"""Task presentation and on-demand execution history for paired phones."""
import json
import re

from runteams_core.documents import rich_documents
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import source_pipeline_control, source_pipeline_flow, source_pipeline_work
from runteams_core.pipelines.pipeline_task_delivery import _verified_document
from runteams_core.pipelines.pipeline_next_step import task_indicator_state
from runteams_core.pipelines.source_pipeline_workspace import _definition

HISTORY_PAGE = 12
STOP_TEXT = {
    'visit_limit': '已达到 {limit} 次执行上限，任务停在当前岗位。',
    'waiting_in_column': '任务在「{name}」等待处理。',
    'dropped_in_column': '任务在「{name}」结束。',
    'user_paused': '暂停前，这项任务还在排队。',
    'interrupted_by_team_pause': '暂停团队时，当前步骤已停止。',
    'resume_launch_rejected': '系统未能启动上次的继续请求。',
    'restored_from_trash': '任务已从垃圾箱恢复，暂未继续执行。',
    'result_missing_on_recovery': '恢复任务时，系统未能确认上次执行的结果。',
}


def card_fields(connection, row, frozen, active_ids=()):
    if not (frozen.get('pipeline_work') or {}).get('reference'):
        return {'task_panel_available': True}
    error = source_pipeline_flow.launch_failure(connection, row, frozen)
    state = row['state']
    return {'list_state': task_indicator_state(connection, row, frozen, active=row['id'] in active_ids) or (
                state if state in ('paused', 'completed') else None),
            'launch_failed': bool(error),
            'board_cursor_key': row['cursor_key'], 'task_panel_available': True}


def _text(*values):
    return next((value.strip() for value in values if isinstance(value, str) and
                 value.strip() not in ('', '请查看原工作对话。')), '')


def _summary(run, *, missing_failure_reason='未记录具体失败原因。'):
    result = run['output_json']
    if run.get('failure_reason'):
        return _text(run['failure_reason'])
    if run['state'] == 'failed' or (not result.get('schema') and run['state'] == 'interrupted'):
        output = result.get('output')
        reason = output.get('reason') if isinstance(output, dict) else None
        return _text(reason, *(result.get('issues') or ()),
                     result.get('summary')) or (missing_failure_reason if run['state'] == 'failed' else '')
    return _text(result.get('summary'))


def _redundant_work_name(work_name, role):
    name = str(work_name or '').strip()
    owner = str(role or '').strip()
    if not name:
        return True
    if not owner:
        return False
    low_name, low_owner = name.lower(), owner.lower()
    if low_name == low_owner or low_owner in low_name:
        return True
    shared = 0
    for left, right in zip(low_name, low_owner):
        if left != right:
            break
        shared += 1
    return shared >= 3


def _title(run, position, shown=''):
    result = run['output_json']
    if run['state'] == 'canceled':
        return '执行已取消', 'workRecords.executionCanceled'
    if run['state'] == 'failed' and re.match(r'^(?:Codex )?执行达到 \d+ 分钟上限', _summary(run)):
        return '执行超时中断', 'workRecords.executionTimedOut'
    title = _text(result.get('title'))
    if title and title != shown:
        return title, None
    if not shown and result.get('schema') == 'runteams.work-result/v1':
        blocked = run['state'] in ('blocked', 'needs_human', 'failed')
        candidates = result.get('issues') if blocked else (
            [result.get('summary'), *(result.get('work_done') or ())] if run['state'] == 'completed' else ())
        for value in candidates or ():
            if isinstance(value, str):
                sentence = re.split(r'[。！？；;\n]|[.!?](?:\s|$)', value, maxsplit=1)[0]
                phrase = re.split(r'[，：]' if blocked else '：', sentence, maxsplit=1)[0].strip()
                if 8 <= len(phrase) <= 48 and not re.search(r'[<>\x60\[\]]|://', phrase):
                    return phrase, None
    owner = position or run.get('employee_name')
    name = '' if _redundant_work_name(run.get('work_name'), owner) else run.get('work_name')
    if name:
        return name, None
    attempt = run.get('attempt')
    if isinstance(attempt, int) and attempt > 1:
        return f'第 {attempt} 次', None
    return '执行详情', 'workRecords.executionDetail'


def _stage(run):
    order = run.get('input_json') or {}
    context = (order.get('payload') or {}).get('context') or {}
    return context.get('pipeline_stage') or {}


def _position(work, run, names):
    origin = (run['input_json'].get('pipeline_work') or {}).get('asset', {}).get('pipeline', {})
    key = run['position_key']
    return (names.get(key) or next((p['name'] for p in origin.get('positions', ()) if p['key'] == key), None)
            or _stage(run).get('position_name') or work['position_names'].get(key))


def _state(work, run, names):
    state = run['state']
    identifier = run['id']
    frozen = work['snapshot_json']
    wait = frozen.get('pipeline_waiting') or {}
    if wait.get('kind') == 'result' and wait.get('state') == 'needs_human' and wait.get('source_run_id') == identifier:
        return 'needs_human', None
    events = work['events']
    requested = state == 'needs_human' or any(
        event['type'] == 'workflow.needs_human' and event['data_json'].get('employee_run_id') == identifier
        for event in events)
    if requested or state == 'blocked':
        next_visit = next((item for item in reversed(work['employee_runs']) if item['id'] > identifier
                           and item['position_key'] == run['position_key']
                           and (_stage(item).get('feedback') or {}).get('employee_run_id') == identifier), None)
        queued = (not next_visit and (frozen.get('pipeline_feedback') or {}).get('employee_run_id') == identifier
                  and work['cursor_key'] == run['position_key'])
        until = (next_visit or {}).get('created_at') or (work['updated_at'] if queued else '')
        for event in events:
            data = event['data_json']
            if event['type'] != 'workflow.human_responded' or data.get('position_key') != run['position_key']:
                continue
            source = data.get('source_run_id')
            if source == identifier or (source is None and (_stage(next_visit or {}).get('human_response')
                    or queued and frozen.get('pipeline_response')) and run['updated_at'] <= event['created_at'] <= until):
                return 'human_handled', None
        if requested:
            return 'human_requested', None
    if state == 'completed':
        route = next((event['data_json'] for event in events if event['type'] == 'workflow.routed'
                      and event['data_json'].get('employee_run_id') == identifier
                      and event['data_json'].get('from') == run['position_key']), {})
        destination = names.get(route.get('to')) or work['position_names'].get(route.get('to'))
        if destination:
            return ('returned', destination) if route.get('when') in ('outcome:revise', 'revise') else ('handed_off', None)
    return state, None


def _feedback(work, run):
    frozen = work['snapshot_json']
    snapshots = [*(entry['snapshot'] for entry in frozen.get('pipeline_history', ())), frozen]
    return next((feedback for snapshot in reversed(snapshots)
                 if (feedback := snapshot.get('pipeline_feedback')) and feedback.get('employee_run_id') == run['id']), {})


def _report_file(work, run):
    return max((item for item in run.get('artifacts', ()) if
                (binding := item['meta_json'].get('work_report') or {}).get('schema') == 'runteams.work-report/v1'
                and binding.get('workflow_id') == work['id'] and binding.get('employee_run_id') == run['id']),
               key=lambda item: (item['created_at'], item['id']), default=None)


def _execution_row(work, run, names, shown=''):
    position = _position(work, run, names)
    title, title_key = _title(run, position, shown)
    state, destination = _state(work, run, names)
    summary, summary_key = _execution_summary(run)
    summary = summary or _text(_feedback(work, run).get('summary'))
    if not summary:
        report = _report_file(work, run)
        if report:
            summary = _text(report.get('name'), report.get('filename'))
            if not summary:
                summary, summary_key = '执行汇报', 'workRecordDetail.executionReport'
        else:
            summary, summary_key = '这项工作还没有汇报。', 'workRecordDetail.noReport'
    elif summary in (shown, title):
        summary, summary_key = '', None
    elif summary.startswith(title) and summary[len(title):len(title) + 1] in '：:。.!！':
        summary, summary_key = summary[len(title) + 1:].strip(), None
    return {'id': str(run['id']), 'title': title[:320], 'state': state, 'return_to': destination,
            'position_name': position, 'summary': summary[:640] or None,
            'title_key': title_key, 'summary_key': summary_key,
            'updated_at': run['updated_at'] or run['created_at']}


_SYSTEM_EXECUTION_SUMMARIES = {
    'Codex 连接暂时中断，请稍后重试。':
        ('Codex 连接暂时中断，请稍后重试。', 'pipelineWork.codexConnectionInterrupted'),
    '智能体团队已暂停或岗位版本已更新，原工作现场不能继续执行。':
        ('智能体团队已暂停，或岗位版本已更新。原执行无法恢复。', 'pipelineWork.interruptedRoleVersionChanged'),
}
_EXPIRED_APPROVAL_MESSAGES = {
    '本次确认已失效。', 'This approval request has expired.',
    'Codex 运行失败：本次确认已失效。', 'Codex run failed: This approval request has expired.',
}


def _execution_summary(run):
    result = run['output_json']
    summary = _summary(run, missing_failure_reason='')
    reason = _text(run.get('failure_reason'))
    if not reason and not result.get('schema') and run['state'] in ('failed', 'interrupted'):
        reason = summary
    if 'approval_expired' in (run.get('failure_code'), result.get('code')) or reason in _EXPIRED_APPROVAL_MESSAGES:
        return 'Codex 运行失败。本次确认已失效。', 'pipelineWork.codexApprovalExpired'
    if reason in _SYSTEM_EXECUTION_SUMMARIES:
        return _SYSTEM_EXECUTION_SUMMARIES[reason]
    if not summary and run['state'] == 'failed':
        return '未记录具体失败原因。', 'pipelineWork.failureUnrecorded'
    return summary, None


def _context(work, graph, runtime):
    frozen = work['snapshot_json']
    waiting = frozen.get('pipeline_waiting') or {}
    result = waiting.get('result') or {}
    stop = work.get('stop_detail') or {}
    state = work['state']
    by_id = {run['id']: run for run in work['employee_runs']}
    cursor = work['cursor_key']
    result_wait = state in ('needs_human', 'blocked') and waiting.get('kind') == 'result'
    summary = _text(stop.get('text')) if stop.get('kind') == 'recorded' else ''
    selected = by_id.get(stop.get('run_id')) if summary else None
    current = by_id.get(waiting.get('source_run_id') or frozen.get('employee_run_id'))
    use_current = bool(current and current['position_key'] == cursor and (
        state == 'running' and current['state'] == 'running' or
        result_wait and waiting.get('source_run_id') == current['id'] and current['state'] in (state, 'completed')))
    if state == 'completed' and not summary:
        selected = next((run for run in work['employee_runs'] if run['state'] == 'completed' and _summary(run)), None)
        if selected:
            summary = _summary(selected)
    if state in ('blocked', 'failed', 'interrupted', 'needs_human') and not summary and not frozen.get('pipeline_work'):
        selected = next(iter(work['employee_runs']), None)
        if selected:
            summary = _text(selected.get('failure_reason'), _summary(selected, missing_failure_reason=''))
    if result_wait and not summary:
        summary = _text(waiting.get('prompt'), result.get('summary'),
                        '\n'.join(text for text in result.get('issues', ()) if _text(text)))
    if use_current and not summary:
        summary = _summary(current) or _text(*(current.get('live_activity') or {}).get('notes', ()))
    if use_current and summary and not selected:
        selected = current
    if state == 'blocked' and not summary and not waiting and not frozen.get('pipeline_handoff') and \
            frozen.get('pipeline_applied_result') and any(
                col['key'] == cursor and col['kind'] == 'pool' for col in graph.get('states', ())):
        if current and current['state'] == 'completed' and current['position_key'] == frozen['pipeline_work']['position_key']:
            summary = _summary(current) or _text(*(current['output_json'].get('issues') or ()), current['output_json'].get('title'))
            if summary:
                selected = current
    kind = stop.get('kind')
    notice = STOP_TEXT.get(kind, '').format(limit=stop.get('limit'), name=stop.get('name'))
    if state == 'paused' and (not kind or kind in ('team_paused', 'card_paused')):
        notice = '这项任务已暂停。'
    if summary and state != 'paused':
        notice = ''
    if kind == 'team_paused' and runtime == 'pausing':
        notice = '团队正在暂停，暂时不会开始新任务。'
    if work.get('launch_error'):
        summary, selected = '员工还没开始处理这一步。\n\n' + work['launch_error'], None
    if work.get('execution_blocked_by_restore'):
        notice = '任务已从备份恢复。可查看恢复前的执行记录和结果。'
    return summary, notice, selected, use_current and bool(summary) and selected is current


def _read(core, workflow):
    with core.repository.read_snapshot() as connection:
        row = connection.execute('SELECT w.snapshot_json FROM workflow_runs w JOIN tasks t ON t.id=w.task_id '
                                 'WHERE w.id=? AND t.trashed_at IS NULL', (workflow,)).fetchone()
    if not row:
        raise ContractError('任务已移除或暂时不可用。')
    frozen = json.loads(row['snapshot_json'])
    reference = (frozen.get('pipeline_work') or {}).get('reference')
    if not reference:
        from runteams_core.employees.employee_context import current as employee_context

        detail = employee_context().work_detail(core, workflow)
        if detail['task'].get('trashed_at'):
            raise ContractError('任务已移除或暂时不可用。')
        detail['position_names'] = {}
        return detail, {}, {}, 'running'
    detail = source_pipeline_work.work(core, reference, workflow)['workflow']
    if detail['task'].get('trashed_at'):
        raise ContractError('任务已移除或暂时不可用。')
    frozen_graph = detail['snapshot_json']['pipeline_work']['asset']['pipeline']
    detail['position_names'] = {p['key']: p['name'] for p in frozen_graph['positions']}
    try:
        graph = _definition(reference)[1]['pipeline']
    except (OSError, ContractError):
        graph = frozen_graph
    names = {p['key']: p['name'] for p in graph['positions']}
    runtime = source_pipeline_control.read(core, reference)['status']
    return detail, graph, names, runtime


def task_panel(core, workflow, before):
    work, graph, names, runtime = _read(core, workflow)
    summary, notice, selected, promoted = _context(work, graph, runtime)
    runs = [run for run in work['employee_runs'] if not promoted or run is not selected]
    if before:
        cursor = next((index for index, run in enumerate(runs) if str(run['id']) == before), None)
        if cursor is None:
            raise ContractError('执行记录已更新，请重新打开任务。')
        runs = runs[cursor + 1:]
    history = [_execution_row(work, run, names, summary if run is selected else '')
               for run in runs[:HISTORY_PAGE]]
    panel = {'history': history, 'has_more': len(runs) > len(history)}
    if not before:
        panel.update(current_result=summary[:16000] or None, stop_reason=notice or None,
                     hide_passive_status=work['state'] in ('blocked', 'needs_human') and
                        (work['snapshot_json'].get('pipeline_waiting') or {}).get('kind') == 'result',
                     current_execution=_execution_row(work, selected, names) if selected else None)
    return {'ok': True, 'task_panel': panel}


def execution(core, workflow, target, offset):
    work, graph, names, _ = _read(core, workflow)
    run = next((run for run in work['employee_runs'] if str(run['id']) == target), None)
    if run is None:
        raise ContractError('当前任务没有这条执行记录。')
    row = _execution_row(work, run, names)
    output = run['output_json']
    lines = [value for value in (row['position_name'], _summary(run)) if value]
    if row['return_to']:
        lines.append('退回至 ' + row['return_to'])
    for title, items in (('已完成', output.get('work_done')), ('问题', output.get('issues'))):
        items = [item for item in (items or ()) if _text(item) and item not in lines]
        if items:
            lines.append('## ' + title + '\n\n' + '\n'.join('- ' + item for item in items))
    if text := _text(_feedback(work, run).get('summary')):
        lines.append('## 人工反馈\n\n' + text)
    original = (run['input_json'].get('pipeline_work') or {}).get('asset', {}).get('pipeline', {})
    frozen = (work['snapshot_json'].get('pipeline_work') or {}).get('asset', {}).get('pipeline', {})
    definitions = [*graph.get('parameters', ()), *frozen.get('parameters', ()), *original.get('parameters', ())]
    parameters = {p['key']: p for p in definitions}
    secrets = {p['key'] for p in definitions if p.get('type') == 'secret'}
    values = output.get('output')
    if isinstance(values, dict):
        fields = [f"- {parameters.get(key, {}).get('label', key)}　{json.dumps(value, ensure_ascii=False) if not isinstance(value, str) else value}"
                  for key, value in values.items() if key not in secrets]
        if fields:
            lines.append('## 交接结果\n\n' + '\n'.join(fields))
    with core.repository.read_snapshot() as connection:
        for reference in output.get('report_references') or ():
            try:
                report = _verified_document(core, connection, workflow, run['id'], reference)
            except (ContractError, OSError, KeyError):
                continue
            body = rich_documents.narrative(report)
            if body and body not in lines:
                lines.append('## 执行汇报\n\n' + body)
    body = '\n\n'.join(lines) or ('等待员工发出首条工作进展。' if row['state'] == 'running' else '这项工作还没有汇报。')
    if type(offset) is not int or not 0 <= offset <= len(body):
        raise ContractError('执行记录分页位置已失效，请重新打开。')
    clip = body[offset:offset + 6000]
    tail = offset + len(clip)
    return {'ok': True, 'document': {'name': row['title'], 'content': clip, 'message': '',
                                     'truncated': tail < len(body), 'next_offset': tail if tail < len(body) else None}}


def read_request(core, workflow, request):
    kind, target = request['kind'], request.get('target')
    required = {'kind', 'workflow', 'target'}
    allowed = required | ({'offset'} if kind == 'execution' else set())
    if not required <= request.keys() <= allowed or not isinstance(target, str) or (
            target and not re.fullmatch(r'[1-9][0-9]{0,15}', target)):
        raise ContractError('执行记录请求无效。')
    if kind == 'task_panel':
        return task_panel(core, workflow, target)
    return execution(core, workflow, target, request.get('offset', 0))

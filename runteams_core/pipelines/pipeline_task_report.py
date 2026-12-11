"""One system-owned report per task, projected from accepted work facts."""
import json
import logging
import re
import sqlite3

from runteams_core.documents import rich_document_assets, rich_documents
from runteams_core.foundation.contracts import ContractError, digest
from runteams_core.pipelines import pipeline_references
from runteams_core.work.work_titles import distinct_report_title


FINAL_DELIVERY_EVENT = 'workflow.delivery_pinned'
DELIVERY_PENDING_EVENT = 'workflow.delivery_projection_pending'
_log = logging.getLogger(__name__)
DELIVERY_TEXT_EVENT = 'workflow.delivery_text_revised'
REPORT_DELETED_EVENT = 'workflow.delivery_report_deleted'

STATES = {
    'ready': '等待开始', 'running': '正在工作',
    'needs_approval': '等待审批', 'needs_human': '需要处理', 'blocked': '暂时无法继续',
    'paused': '已暂停', 'interrupted': '执行中断', 'failed': '运行失败',
    'completed': '已完成',
}
ENGLISH = {
    '等待开始': 'Ready', '正在工作': 'Working',
    '等待审批': 'Awaiting approval', '需要处理': 'Needs attention', '暂时无法继续': 'Blocked',
    '已暂停': 'Paused', '执行中断': 'Interrupted', '运行失败': 'Failed',
    '已完成': 'Completed',
    '当前状态': 'Current status', '任务': 'Task', '创建任务': 'Task created',
    '状态待确认': 'Status needs review', '当前环节': 'Current stage', '任务目标': 'Task objective',
    '待确认': 'Needs review', '过程记录': 'Process record',
}


def _label(frozen, text):
    # Localize only host-owned labels, never user text, asset names or accepted results.
    if (frozen.get('language_policy') or {}).get('communication_language') == 'en':
        return ENGLISH[text]
    return text


def _text(value, limit=500):
    plain = ' '.join(str(value or '').split())[:limit]
    return re.sub(r'([\\`*_{}\[\]<>])', r'\\\1', plain)


def _workflow(connection, identifier):
    return connection.execute(
        'SELECT w.id,w.task_id,w.state,w.cursor_key,w.snapshot_json,t.title,t.created_at,t.trashed_at '
        'FROM workflow_runs w JOIN tasks t ON t.id=w.task_id WHERE w.id=?', (identifier,)).fetchone()


def _root(connection, task_id):
    return connection.execute(
        "SELECT id,trashed_at FROM artifacts WHERE json_extract(meta_json,'$.source')='pipeline_task_report' "
        "AND json_extract(meta_json,'$.revision_of')=id "
        "AND json_extract(meta_json,'$.pipeline_task_report.task_id')=?", (task_id,)).fetchone()


def delivery_title(connection, identifier, fallback, frozen):
    """Resolve the completed deliverable document's title from the accepted final position."""
    from runteams_core.pipelines import pipeline_task_delivery

    base = str(fallback or _label(frozen, '任务'))[:200]
    accepted = frozen.get('pipeline_lineage')
    if not accepted or pipeline_task_delivery.policy_for(frozen):
        return base
    outputs = pipeline_task_delivery._accepted_outputs(connection, identifier, frozen)
    if not outputs:
        return base
    pipeline = ((frozen.get('pipeline_work') or {}).get('asset') or {}).get('pipeline') or {}
    pipeline_name = str(pipeline.get('name') or '').strip()
    position_names = tuple(
        str(stage.get('name') or '').strip()
        for stage in (pipeline.get('positions') or []) + (pipeline.get('states') or [])
        if str(stage.get('name') or '').strip()
    )
    _, last_output = next(reversed(outputs.items()))
    for ref in reversed(last_output.get('report_references') or ()):
        artifact_id = ref.get('artifact_id')
        raw_name = ref.get('name')
        if type(artifact_id) is int:
            artifact = connection.execute(
                'SELECT name,trashed_at FROM artifacts WHERE id=?', (artifact_id,)).fetchone()
            if not artifact or artifact['trashed_at']:
                continue
            raw_name = raw_name or artifact['name']
        chosen = distinct_report_title(
            raw_name,
            position_names=position_names,
            task_title=base,
            pipeline_name=pipeline_name,
        )
        if chosen:
            return chosen
    chosen = distinct_report_title(
        last_output.get('title'),
        position_names=position_names,
        task_title=base,
        pipeline_name=pipeline_name,
    )
    return chosen or base


def final_delivery_reference(core, work):
    """Read the canonical document link without composing a document during list rendering."""
    fallback = (work.get('task') or {}).get('title')
    with core.repository.read_snapshot() as connection:
        root = _root(connection, work['task_id'])
        if not root or root['trashed_at']:
            return None
        identifier = work.get('id')
        frozen = work.get('snapshot_json')
        state = work.get('state')
        if not isinstance(frozen, dict) or identifier is None or state is None:
            row = connection.execute(
                'SELECT id,state,snapshot_json FROM workflow_runs WHERE task_id=? ORDER BY id DESC LIMIT 1',
                (work['task_id'],),
            ).fetchone()
            if row:
                identifier = row['id']
                state = row['state']
                frozen = json.loads(row['snapshot_json']) if row['snapshot_json'] else {}
        title = (delivery_title(connection, identifier, fallback, frozen or {})
                 if state == 'completed' and identifier is not None
                 else str(fallback or _label(frozen or {}, '任务'))[:200])
    return {'id': root['id'], 'name': title}


def _report_hidden(connection, identifier, root):
    if root is not None:
        return bool(root['trashed_at'])
    return connection.execute('SELECT 1 FROM events WHERE stream=? AND type=? LIMIT 1',
                              ('workflow_run:' + str(identifier), REPORT_DELETED_EVENT)).fetchone() is not None


def visible(connection, identifier):
    row = connection.execute('SELECT task_id FROM workflow_runs WHERE id=?', (identifier,)).fetchone()
    return bool(row and not _report_hidden(connection, identifier, _root(connection, row['task_id'])))


def _body(row, frozen):
    label_text = lambda text: _label(frozen, text)
    pipeline = frozen['pipeline_work']['asset']['pipeline']
    names = {stage['key']: _text(stage['name'], 100) for stage in pipeline['positions'] + pipeline.get('states', [])}
    objective = _text((frozen.get('pipeline_input') or {}).get('objective'), 2000)
    lines = []
    if row['state'] != 'canceled':
        lines.append(f"**{label_text('当前状态')}**　{label_text(STATES.get(row['state'], '状态待确认'))}")
    if row['state'] != 'completed':
        # A finished task has no current stage; repeating the terminal column name adds no information.
        lines.append(f"**{label_text('当前环节')}**　{names.get(row['cursor_key'], '—')}")
    document = rich_documents.from_markdown('\n'.join(lines))
    document['blocks'][0]['id'] = 'task-report-body'
    if objective:
        title = label_text('任务目标')
        if frozen.get('pipeline_lineage'):
            document['blocks'].append({'id': 'task-objective', 'type': 'toggleListItem',
                'content': [{'type': 'text', 'text': title, 'styles': {}}],
                'children': [{'id': 'task-objective-body', 'type': 'markdown', 'props': {'text': objective}, 'children': []}]})
        else:
            document['blocks'][0]['props']['text'] += '\n\n## ' + title + '\n' + objective
    return document


def add_followup(document, update, frozen):
    if update:
        english = (frozen.get('language_policy') or {}).get('communication_language')=='en'
        heading = 'Latest follow-up' if english else '最近跟进'
        text = [f"## {heading}", update['observed_at'], _text(update['content'],4000)]
        text.extend(f"- {_text(k)} · {_text(str(v)) if v is not None else '—'}" for k,v in update['metrics'].items())
        text.append(_text(update['source_url'],2048))
        document['blocks'].append({'id':'task-latest-followup','type':'markdown','props':{'text':'\n\n'.join(text)},'children':[]})
    return document


def _plan(core, connection, identifier, *, reference=None, expected_root=None):
    row = _workflow(connection, identifier)
    frozen = json.loads(row['snapshot_json']) if row else {}
    stored = (frozen.get('pipeline_work') or {}).get('reference')
    if not stored or reference is not None and stored != pipeline_references.checked_reference(reference):
        raise PermissionError('任务汇报不属于这个智能体团队。')
    root = _root(connection, row['task_id'])
    if _report_hidden(connection, identifier, root):
        return None
    root_id = int(root['id']) if root else None
    if expected_root is not None and root_id != expected_root:
        raise PermissionError('任务汇报文档归属未能确认。')
    current = core.document_detail(root_id, include_content=False) if root_id else None
    if root_id and not current:
        raise PermissionError('原任务汇报无法读取。')
    marker = {'task_id': row['task_id'], 'workflow_id': identifier, 'state': row['state']}
    if current and row['trashed_at']:
        return {'current': current, 'trashed': True}
    from runteams_core.pipelines.scheduled_followup import latest
    update = latest(connection, identifier)
    from runteams_core.pipelines import pipeline_task_delivery
    accepted = frozen.get('pipeline_lineage')
    waiting = frozen.get('pipeline_waiting') or {}
    review_run = None
    if (row['state'] in ('needs_human', 'blocked') and waiting.get('kind') == 'result'
            and waiting.get('position_key') == row['cursor_key']):
        review_run = waiting.get('source_run_id')
    policy = None
    if row['state'] == 'completed' and accepted:
        policy = pipeline_task_delivery.policy_for(frozen)
    title = (delivery_title(connection, identifier, row['title'], frozen)
             if row['state'] == 'completed' and accepted and not policy
             else str(row['title'] or _label(frozen, '任务')))
    # A returned stage can shorten the accepted lineage. Its old material then leaves this document.
    rewrite = None
    if row['state'] == 'completed' and accepted:
        event = connection.execute(
            'SELECT data_json FROM events WHERE stream=? AND type=? ORDER BY id DESC LIMIT 1',
            ('workflow_run:' + str(identifier), DELIVERY_TEXT_EVENT)).fetchone()
        if event:
            saved = json.loads(event[0])
            if saved['lineage'] == digest(accepted):
                rewrite = saved['text']
    if accepted is not None or review_run is not None:
        # Layout 3: finished tasks lead with the deliverable and fold the process records.
        marker['delivery_lineage'] = digest({'layout': 3, **({'edited_text': rewrite} if rewrite else {}),
            **({'review_run': review_run} if review_run is not None else {}),
            'accepted': accepted, 'policy': policy,
            'state': row['state'], 'position': row['cursor_key'], 'followup': (update or {}).get('revision')})
    unchanged = False
    if current and 'delivery_lineage' in marker:
        meta = connection.execute('SELECT meta_json FROM artifacts WHERE id=?', (current['id'],)).fetchone()
        unchanged = json.loads(meta[0])['pipeline_task_report'] == marker and current['name'] == title[:200]
    pending = row['state'] == 'completed' and delivery_pending(connection, identifier)
    return {'row': row, 'frozen': frozen, 'title': title[:200], 'marker': marker, 'root': root_id,
            'current': current, 'update': update, 'policy': policy, 'review_run': review_run,
            'rewrite': rewrite, 'unchanged': unchanged, 'pending': pending}


def _source_guard(connection, identifier, plan):
    from runteams_core.pipelines import pipeline_task_delivery as delivery

    outputs = delivery._accepted_outputs(connection, identifier, plan['frozen'])
    reviewed = delivery._review_output(connection, identifier, plan['review_run'])
    ids = {ref[key] for _, ref in delivery._report_refs(outputs) + delivery._report_refs(reviewed)
           for key in ('artifact_id', 'id')}
    artifacts = connection.execute(
        "SELECT id,ref,meta_json,trashed_at FROM artifacts WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id",
        (json.dumps(sorted(ids)),)).fetchall()
    current = plan['current']
    row = plan['row']
    return digest([row['id'], row['snapshot_json'], row['cursor_key'], row['trashed_at'], plan['title'],
                   plan['marker'], current['id'] if current else None, plan['pending'], plan['rewrite'],
                   outputs, reviewed, [list(artifact) for artifact in artifacts]])


def _compose(core, connection, identifier, plan, rewrite):
    from runteams_core.pipelines import pipeline_task_delivery

    row, frozen, policy = plan['row'], plan['frozen'], plan['policy']
    if policy:
        document, attachments = pipeline_task_delivery.compose(core, connection, identifier, frozen, policy)
    else:
        document = _body(row, frozen)
        document, attachments = pipeline_task_delivery.compose_current(
            core, connection, identifier, frozen, document, review_run=plan['review_run'],
            review_label=_label(frozen, '待确认'), finished=row['state'] == 'completed',
            process_label=_label(frozen, '过程记录'))
    if rewrite is not None:
        # The user replaces the narrative; attachment identities still come from accepted work.
        def media(blocks):
            for block in blocks:
                if block['type'] in {'file', 'image', 'video'}:
                    yield {**block, 'children': []}
                yield from media(block.get('children', []))
        document = {'schema': rich_documents.SCHEMA, 'sources': {}, 'blocks': [
            {'id': 'delivery-text', 'type': 'markdown', 'props': {'text': rewrite}, 'children': []},
            *media(document['blocks'])]}
    add_followup(document, plan['update'], frozen)
    return document, attachments


def _write(core, connection, plan, document, *, marker=None, prepared_attachments=None):
    current = plan['current']
    return rich_documents.write(core, name=plan['title'], document=document,
        document_id=plan['root'], document_key=f"pipeline-task-report-{plan['row']['task_id']}",
        base_revision=current['revision'] if current else 0, author='system',
        task_report=marker if marker is not None else plan['marker'], connection=connection,
        prepared_attachments=prepared_attachments)


def create_initial_report(core, connection, identifier):
    """Create the task's stable document before any employee output exists."""
    plan = _plan(core, connection, identifier)
    if plan and not plan['current']:
        _write(core, connection, plan, _body(plan['row'], plan['frozen']))


def open_report(core, reference, identifier):
    report = _read_or_sync(core, identifier, reference=reference)
    if report is None:
        raise ContractError('任务报告已移除。')
    return {'document_id': report['document_root_id'], 'revision': report['revision']}


def revise_text(core, reference, identifier, base_revision, text):
    """Record an intentional task-level edit without modifying accepted employee reports."""
    if type(base_revision) is not int or base_revision < 1 or not isinstance(text, str) or not 1 <= len(text.strip()) <= 20000:
        raise ContractError('请提供当前交付文档版本和有效的成果正文。')
    text = text.strip()
    report = _read_or_sync(core, identifier, reference=reference, edit=(base_revision, text))
    if report is None:
        raise ContractError('任务报告已移除。')
    return {'document_id': report['document_root_id'], 'revision': report['revision']}


def _pin(core, connection, identifier, report):
    row = connection.execute('SELECT meta_json FROM artifacts WHERE id=?', (report['id'],)).fetchone()
    meta = json.loads(row[0])
    pin = {'id': report['document_root_id'], 'artifact_id': report['id'], 'revision': report['revision'],
           'name': report['name'], 'sha256': meta['sha256']}
    core.repository.event('workflow_run:' + str(identifier), FINAL_DELIVERY_EVENT, pin, connection=connection)


def save_completion(core, connection, identifier):
    # Make the receipt durable before deriving or copying any report content.
    core.repository.event('workflow_run:' + str(identifier), DELIVERY_PENDING_EVENT,
                          {'workflow_id': identifier}, connection=connection)
    connection.after_commit(('pipeline-task-report', identifier), lambda: complete_pending(core, identifier))


def delivery_pending(connection, identifier):
    last = connection.execute('SELECT type FROM events WHERE stream=? AND type IN (?,?) ORDER BY id DESC LIMIT 1',
                              ('workflow_run:' + str(identifier), DELIVERY_PENDING_EVENT, FINAL_DELIVERY_EVENT)).fetchone()
    return last is not None and last[0] == DELIVERY_PENDING_EVENT


def complete_pending(core, identifier):
    try:
        with core.repository.read_snapshot() as connection:
            row = _workflow(connection, identifier)
            if row is None or row['state'] != 'completed' or row['trashed_at'] or not delivery_pending(connection, identifier):
                return
        _read_or_sync(core, identifier)
    except (ContractError, OSError, sqlite3.Error, PermissionError):
        # The accepted result is already committed. Opening the report can resume projection.
        _log.warning('Could not project the completed task report for workflow %s', identifier, exc_info=True)


def refresh_document(core, marker, root):
    return _read_or_sync(core, marker['workflow_id'], expected_root=root)


def _edit_change(connection, identifier, plan, edit):
    if edit is None:
        return None
    if plan['row']['state'] != 'completed' or plan.get('trashed') or not plan['frozen'].get('pipeline_lineage'):
        raise ContractError('只能修订已完成并已验收的任务交付正文。')
    base_revision, text = edit
    change = {'lineage': digest(plan['frozen']['pipeline_lineage']), 'text': text, 'base_revision': base_revision}
    stream = 'workflow_run:' + str(identifier)
    latest = connection.execute('SELECT data_json FROM events WHERE stream=? AND type=? ORDER BY id DESC LIMIT 1',
                                (stream, DELIVERY_TEXT_EVENT)).fetchone()
    if latest and json.loads(latest[0]) == change:
        return None
    if plan['current'] is None or base_revision != plan['current']['revision']:
        raise ContractError('交付文档已更新，请重新读取后再保存。')
    return change


def _read_or_sync(core, identifier, *, edit=None, **options):
    # Serialize projections for this report only. Other work can commit while
    # this report reads, validates, copies and syncs its attachment files.
    with core.repository.storage.confirmation_lock(('pipeline-task-report', identifier)):
        for _ in range(4):
            with core.repository.read_snapshot() as connection:
                if options.get('expected_root') is not None and not _workflow(connection, identifier):
                    return None
                plan = _plan(core, connection, identifier, **options)
                if plan is None:
                    return None
                if plan.get('trashed'):
                    if edit is not None:
                        raise ContractError('只能修订已完成并已验收的任务交付正文。')
                    return plan['current']
                change = _edit_change(connection, identifier, plan, edit)
                if plan['unchanged'] and not plan['pending'] and change is None:
                    return plan['current']
                guard = _source_guard(connection, identifier, plan)
                project = not plan['unchanged'] or change is not None
                if project:
                    document, attachments = _compose(core, connection, identifier, plan,
                                                     change['text'] if change else plan['rewrite'])
            reserve_root = project and attachments and not plan['root']
            prepared = (rich_document_assets.prepare_task_attachments(core, plan['root'], document, attachments)
                        if project and attachments and not reserve_root else None)
            with core.repository.definition_lock(), core.repository.connect() as connection:
                current = _plan(core, connection, identifier, **options)
                if not current or current.get('trashed') or _source_guard(connection, identifier, current) != guard:
                    continue
                if reserve_root:
                    marker = {key: value for key, value in plan['marker'].items() if key != 'delivery_lineage'}
                    _write(core, connection, plan, _body(plan['row'], plan['frozen']), marker=marker)
                    continue
                marker = plan['marker']
                if change:
                    core.repository.event('workflow_run:' + str(identifier), DELIVERY_TEXT_EVENT, change, connection=connection)
                    marker = _plan(core, connection, identifier, **options)['marker']
                report = (_write(core, connection, plan, document, marker=marker, prepared_attachments=prepared)
                          if project else plan['current'])
                if plan['pending'] or change:
                    _pin(core, connection, identifier, report)
                return report
    raise ContractError('任务报告已变化，请重新打开。')

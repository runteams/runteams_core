"""One system-owned report per task, projected from accepted work facts."""
import json
import re

from runteams_core.documents import rich_documents
from runteams_core.foundation.contracts import ContractError, digest
from runteams_core.pipelines import pipeline_references


FINAL_DELIVERY_EVENT = 'workflow.delivery_pinned'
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
    '状态待核对': 'Status needs review', '当前环节': 'Current stage', '任务目标': 'Task objective',
    '待核对': 'Needs review',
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


def final_delivery_reference(core, work):
    """Read the canonical document link without composing a document during list rendering."""
    with core.repository.read_snapshot() as connection:
        root = _root(connection, work['task_id'])
    if root and not root['trashed_at']:
        return {'id': root['id'], 'name': work['task']['title']}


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
        lines.append(f"**{label_text('当前状态')}**　{label_text(STATES.get(row['state'], '状态待核对'))}")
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


def sync(core, connection, identifier, *, reference=None, expected_root=None, check_only=False):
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
    title = str(row['title'] or _label(frozen, '任务'))
    marker = {'task_id': row['task_id'], 'workflow_id': identifier, 'state': row['state']}
    if current and row['trashed_at']:
        return current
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
        marker['delivery_lineage'] = digest({'layout': 2, **({'edited_text': rewrite} if rewrite else {}),
            **({'review_run': review_run} if review_run is not None else {}),
            'accepted': accepted, 'policy': policy,
            'state': row['state'], 'position': row['cursor_key'], 'followup': (update or {}).get('revision')})
    if current and 'delivery_lineage' in marker:
        meta = connection.execute('SELECT meta_json FROM artifacts WHERE id=?', (current['id'],)).fetchone()
        if json.loads(meta[0])['pipeline_task_report'] == marker and current['name'] == title[:200]:
            return current
    if check_only:
        return None
    if policy:
        document, attachments = pipeline_task_delivery.compose(core, connection, identifier, frozen, policy)
    else:
        document = _body(row, frozen)
        document, attachments = pipeline_task_delivery.compose_current(
            core, connection, identifier, frozen, document, review_run=review_run,
            review_label=_label(frozen, '待核对'))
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
    add_followup(document, update, frozen)
    return rich_documents.write(core, name=title[:200], document=document, attachments=attachments,
        document_id=root_id, document_key=f"pipeline-task-report-{row['task_id']}",
        base_revision=current['revision'] if current else 0, author='system', task_report=marker, connection=connection)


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
    with core.repository.definition_lock(), core.repository.connect() as connection:
        row = _workflow(connection, identifier)
        frozen = json.loads(row['snapshot_json']) if row else {}
        if (frozen.get('pipeline_work') or {}).get('reference') != pipeline_references.checked_reference(reference):
            raise PermissionError('交付文档不属于这个团队。')
        if row['state'] != 'completed' or row['trashed_at'] or not frozen.get('pipeline_lineage'):
            raise ContractError('只能修订已完成并已验收的任务交付正文。')
        report = sync(core, connection, identifier, reference=reference)
        if report is None:
            raise ContractError('任务报告已移除。')
        root = report['document_root_id']
        change = {'lineage': digest(frozen['pipeline_lineage']), 'text': text, 'base_revision': base_revision}
        stream = 'workflow_run:' + str(identifier)
        latest = connection.execute('SELECT data_json FROM events WHERE stream=? AND type=? ORDER BY id DESC LIMIT 1',
                                    (stream, DELIVERY_TEXT_EVENT)).fetchone()
        if latest and json.loads(latest[0]) == change:
            return {'document_id': root, 'revision': report['revision']}
        if base_revision != report['revision']:
            raise ContractError('交付文档已更新，请重新读取后再保存。')
        core.repository.event(stream, DELIVERY_TEXT_EVENT, change, connection=connection)
        report = sync(core, connection, identifier, reference=reference)
        _pin(core, connection, identifier, report)
        return {'document_id': root, 'revision': report['revision']}


def _pin(core, connection, identifier, report):
    row = connection.execute('SELECT meta_json FROM artifacts WHERE id=?', (report['id'],)).fetchone()
    meta = json.loads(row[0])
    pin = {'id': report['document_root_id'], 'artifact_id': report['id'], 'revision': report['revision'],
           'name': report['name'], 'sha256': meta['sha256']}
    core.repository.event('workflow_run:' + str(identifier), FINAL_DELIVERY_EVENT, pin, connection=connection)


def save_completion(core, connection, identifier):
    # A missing delivery file must not discard a successfully accepted result.
    connection.execute('SAVEPOINT final_task_report')
    try:
        report = sync(core, connection, identifier)
        if report is not None:
            _pin(core, connection, identifier, report)
    except (ContractError, OSError):
        connection.execute('ROLLBACK TO final_task_report')
        core.repository.event('workflow_run:' + str(identifier), 'workflow.report_unavailable',
                              {'workflow_id': identifier}, connection=connection)
    finally:
        connection.execute('RELEASE final_task_report')


def refresh_document(core, marker, root):
    return _read_or_sync(core, marker['workflow_id'], expected_root=root)


def _read_or_sync(core, identifier, **options):
    with core.repository.read_snapshot() as connection:
        if options.get('expected_root') is not None and not _workflow(connection, identifier):
            return None
        report = sync(core, connection, identifier, check_only=True, **options)
        if report is not None:
            return report
    # A concurrent worker can change the report after the read. Recompute under the lock.
    with core.repository.definition_lock(), core.repository.connect() as connection:
        if options.get('expected_root') is not None and not _workflow(connection, identifier):
            return None
        return sync(core, connection, identifier, **options)

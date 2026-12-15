"""Compose a native document from the completed task's accepted run lineage."""
import copy
from functools import lru_cache
import hashlib
import json
import re

from jsonschema import Draft202012Validator

from runteams_core.documents import rich_document_assets, rich_documents
from runteams_core.foundation.contracts import ContractError


@lru_cache(maxsize=1)
def _validator():
    from runteams_core.pipelines.portable_pipeline import pipeline_schema
    return Draft202012Validator(pipeline_schema()['$defs']['task_delivery'])


def validate(policy, parameters):
    if not _validator().is_valid(policy):
        raise ContractError('交付物配置无效。')
    fields = {field['key']: field for field in parameters}
    field = fields.get(policy['parameter'], {})
    if (field.get('source') != 'user' or field.get('type') != 'select'
            or set(field.get('options', [])) != set(policy['goals'])):
        raise ContractError('所有期望交付选项都必须配置交付物。')
    sections = policy['sections']
    for keys in policy['goals'].values():
        if set(keys) - sections.keys() or all(sections[key].get('optional') for key in keys):
            raise ContractError('每项期望交付都必须包含至少一个必需成果。')
        slots = [slot for key in keys for slot in sections[key].get('required_files', {})]
        if len(slots) != len(set(slots)):
            raise ContractError('同一交付目标的正式文件标识必须唯一。')
    for section in sections.values():
        field = fields.get(section['output'].split('.')[0], {})
        if field.get('source') != 'employee' or field.get('type') == 'secret':
            raise ContractError('交付物只能引用员工的公开交接结果。')
        if section.get('required_files') and (section.get('optional') or not field.get('writers')):
            raise ContractError('需要登记正式文件的交付项必须为必需项，并声明负责产出的岗位。')
    return policy


def _report(section, runs):
    key, *path = section['output'].split('.')
    for run_id, output in reversed(runs):
        value = output.get('output', {})
        if key not in value:
            continue
        references = output.get('report_references', [])
        value = value[key]
        for part in path:
            value = value.get(part) if isinstance(value, dict) else None
        if isinstance(value, dict) and 'report_id' in value:
            # Pass-through fields retain the exact pin even when another role forwards them.
            for producer, result in reversed(runs):
                for ref in result.get('report_references', []):
                    if (ref.get('id') == value['report_id']
                            and all(ref.get(k) == value.get(k) for k in ('artifact_id', 'revision', 'sha256'))):
                        return producer, ref
            return None
        return (run_id, references[0]) if not path and len(references) == 1 else None
    return None


def _verified_document(core, connection, identifier, run_id, ref, *, direct_chat=None):
    file = connection.execute(
        'SELECT * FROM artifacts WHERE id=? AND trashed_at IS NULL',
        (ref['artifact_id'],)).fetchone()
    meta = json.loads(file['meta_json']) if file else {}
    binding = meta.get('work_report') or {}
    producer = binding.get('employee_run_id')
    owned = producer == run_id or (producer is None and direct_chat and binding.get('chat_id') == direct_chat)
    if (meta.get('content_model') != rich_documents.MODEL or binding.get('workflow_id') != identifier
            or not owned or meta.get('revision_of') != ref['id']
            or meta.get('revision', 1) != ref['revision'] or meta.get('sha256') != ref['sha256']):
        raise ContractError('成果文件与当次验收的版本不一致。')
    content = core._read_document_body(file)
    if hashlib.sha256(content.encode()).hexdigest() != ref['sha256']:
        raise ContractError('成果文件内容与当次验收的版本不一致。')
    document = json.loads(content)
    for block in document['blocks']:
        if block['type'] == 'markdown':
            block['props']['text'] = delivery_markdown(block['props']['text'])
    return document


def delivery_markdown(text):
    """Only an explicit top-level handoff appendix is private to the stage report."""
    headings = {'岗位交接记录', 'Internal handoff notes'}
    if not any(heading in text for heading in headings):
        return text
    markers = {'## ' + heading for heading in headings}
    fence = ''
    offset = 0
    for line in text.splitlines(keepends=True):
        marker = re.match(r'^ {0,3}(`{3,}|~{3,})(.*)$', line.rstrip('\r\n'))
        if marker:
            run, rest = marker.groups()
            if not fence:
                fence = run
            elif run.startswith(fence) and not rest.strip():
                fence = ''
        if not fence and line.rstrip() in markers:
            return text[:offset].rstrip()
        offset += len(line)
    return text


def _blocks(core, document, root, section, key, attachments, sources):
    def walk(blocks):
        for block in blocks:
            yield block
            yield from walk(block.get('children', []))

    def at_heading(text, title):
        return re.search(r'^#{1,6}[ \t]+' + re.escape(title) + r'[ \t]*$', text, re.M)

    parts = []
    for index, block in enumerate(walk(document['blocks'])):
        props = copy.deepcopy(block.get('props', {}))
        block_id = f'delivery-{key}-{index}'
        if block['type'] == 'image' and props.get('assetId'):
            image = rich_document_assets.read_for_projection(core, root, props['assetId'])
            if image['type'] not in {'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'}:
                raise ContractError('成果文件中的图片格式无法打开。')
            attachments[image['id']] = {field: image[field] for field in ('name', 'type', 'data')}
            parts.append({'id': block_id, 'type': 'image', 'props': props, 'children': []})
        elif section.get('images_only'):
            continue
        elif block['type'] == 'file' and props.get('mime') == 'audio/mpeg' and props.get('assetId'):
            file = rich_document_assets.read_for_projection(core, root, props['assetId'])
            if file['type'] != 'audio/mpeg':
                raise ContractError('交付物中的配音附件格式不一致。')
            attachments[file['id']] = {field: file[field] for field in ('name', 'type', 'data')}
            parts.append({'id': block_id, 'type': 'file', 'props': props, 'children': []})
        elif block['type'] == 'video' and props.get('mime') == 'video/mp4' and props.get('assetId'):
            file = rich_document_assets.read_for_projection(core, root, props['assetId'])
            if file['type'] != 'video/mp4':
                raise ContractError('交付物中的视频附件格式不一致。')
            attachments[file['id']] = {field: file[field] for field in ('name', 'type', 'data')}
            parts.append({'id': block_id, 'type': 'video', 'props': props, 'children': []})
        elif block['type'] in {'dataTable', 'barChart', 'jsonData'}:
            # Data blocks keep their snapshot so the delivery stays sortable and chartable.
            if props.get('source'):
                sources[block_id] = document['sources'][props['source']]
                props['source'] = block_id
            parts.append({'id': block_id, 'type': block['type'], 'props': props, 'children': []})
        elif block['type'] == 'metric':
            parts.append({'id': block_id, 'type': 'metric', 'props': props, 'children': []})
        elif block['type'] not in {'columns', 'column'}:
            text = rich_documents.narrative({**document, 'blocks': [{**block, 'children': []}]})
            if section.get('start_heading') and (start := at_heading(text, section['start_heading'])):
                heading = re.match(r'^# [^\n]+', text)
                text = (heading[0] + '\n\n' if heading else '') + text[start.start():]
            stop = at_heading(text, section['stop_heading']) if section.get('stop_heading') else None
            if stop:
                text = text[:stop.start()]
            if text.strip():
                text = re.sub(r'\[([^\]\n]*)\]\(runteams://document/[^\s)]+\)', r'\1', text)
                parts.append({'id': block_id, 'type': 'markdown', 'props': {'text': text}, 'children': []})
            if stop:
                break
    return parts


def _accepted_outputs(connection, identifier, frozen):
    lineage = frozen.get('pipeline_lineage')
    rows = connection.execute(
        "SELECT id,output_json FROM employee_runs WHERE workflow_run_id=? AND state='completed' ORDER BY id",
        (identifier,)).fetchall()
    outputs = {row['id']: json.loads(row['output_json']) for row in rows}
    return {run: outputs[run] for run in (lineage if lineage is not None else outputs) if run in outputs}


def _report_refs(outputs):
    return [(run, ref) for run, output in outputs.items() for ref in output.get('report_references', [])]


def _review_output(connection, identifier, review_run):
    if not review_run:
        return {}
    row = connection.execute(
        "SELECT output_json FROM employee_runs WHERE workflow_run_id=? AND id=? "
        "AND state IN ('completed','needs_human','blocked')", (identifier, review_run)).fetchone()
    return {review_run: json.loads(row['output_json'])} if row else {}


def _files(blocks):
    for block in blocks:
        if block['type'] in {'image', 'video', 'file'}:
            yield {**block, 'children': []}
        yield from _files(block.get('children', []))


def compose_current(core, connection, identifier, frozen, document, *, review_run=None, review_label='',
                    finished=False):
    """Show the reports needed for the current decision and the accepted stage results.

    A finished task is its last accepted report. The host status line, the objective and earlier
    stage reports stay in the work records; only files delivered by earlier stages come along.
    """
    outputs = _accepted_outputs(connection, identifier, frozen)
    accepted = _report_refs(outputs)
    pending = _report_refs(_review_output(connection, identifier, review_run))
    if pending:
        accepted = [(run, ref) for run, ref in accepted if run != review_run]
    deliver = finished and not pending
    head, lead, tail, merged = document['blocks'], None, [], dict(document['sources'])
    leading = deliver

    def arranged(lead_blocks, tail_blocks):
        if lead_blocks is None:
            return head + tail_blocks
        return lead_blocks + [block for block in head
                              if block['id'] not in {'task-report-body', 'task-objective'}] + tail_blocks

    attachments = {}
    for index, (run, ref) in enumerate(reversed(accepted + pending)):
        artifact = connection.execute('SELECT trashed_at FROM artifacts WHERE id=?', (ref['artifact_id'],)).fetchone()
        if not artifact or artifact['trashed_at']:
            continue
        source = _verified_document(core, connection, identifier, run, ref)
        prefix = f"stage-{ref['artifact_id']}-"
        sources = {prefix + key: value for key, value in source['sources'].items()}
        media = set()
        def bind(blocks):
            for block in blocks:
                block['id'] = prefix + 'block-' + block['id']
                props = block.get('props', {})
                if props.get('source') in source['sources']:
                    props['source'] = prefix + props['source']
                if block['type'] in {'image', 'video', 'file'} and props.get('assetId'):
                    media.add(props['assetId'])
                bind(block.get('children', []))
        bind(source['blocks'])
        name = ref.get('name') or str(ref['id'])
        under_review = run == review_run
        if under_review:
            name = f'{review_label} · {name}'
        if leading:
            # The document title already names the task, so the deliverable needs no extra stage heading.
            next_lead, next_tail = source['blocks'], tail
        elif deliver:
            files = list(_files(source['blocks']))
            if not files:
                continue
            next_lead, next_tail, sources = lead, tail + files, {}
        else:
            expanded = index == 0 or under_review
            title = {'id': prefix + 'title-section', 'type': 'heading' if expanded else 'toggleListItem',
                     'props': {'level': 2} if expanded else {},
                     'content': [{'type': 'text', 'text': name, 'styles': {}}], 'children': []}
            if expanded:
                parts = [title, *source['blocks']]
            else:
                title['children'] = source['blocks']
                parts = [title]
            next_lead, next_tail = lead, tail + parts
        leading = False
        candidate = {**document, 'blocks': arranged(next_lead, next_tail), 'sources': {**merged, **sources}}
        try:
            rich_documents.validate(candidate)
        except ContractError:
            # An individually valid report may exceed the combined reader's size or nesting limit.
            link = f"[{name}](runteams://document/{ref['artifact_id']})"
            if deliver:
                tail = tail + [{'id': prefix + 'link', 'type': 'markdown', 'props': {'text': link}, 'children': []}]
            else:
                previous = head[0]
                previous['props']['text'] += '\n\n' + link
            continue
        for asset_id in media:
            file = rich_document_assets.read_for_projection(core, ref['id'], asset_id)
            attachments[asset_id] = {key: file[key] for key in ('name', 'type', 'data')}
        lead, tail, merged = next_lead, next_tail, candidate['sources']
    document = {**document, 'blocks': arranged(lead, tail), 'sources': merged}
    if not accepted and not pending:
        last = next((output for output in reversed(outputs.values()) if output.get('summary')), None)
        if last:
            document['blocks'].append({'id': 'task-result', 'type': 'markdown',
                                       'props': {'text': last['summary']}, 'children': []})
    return document, attachments


def policy_for(frozen):
    return frozen['pipeline_work']['asset']['pipeline'].get('delivery')


def _published_pins(value):
    if isinstance(value, dict):
        if {'report_id', 'artifact_id', 'revision', 'sha256'} <= value.keys():
            yield tuple(value[key] for key in ('report_id', 'artifact_id', 'revision', 'sha256'))
        else:
            for child in value.values():
                yield from _published_pins(child)
    elif isinstance(value, list):
        for child in value:
            yield from _published_pins(child)


def _file_rows(core, connection, identifier, reports, *, images_only=False, direct_chat=None, include_reports=False):
    def blocks(document):
        for block in document:
            yield block
            yield from blocks(block.get('children', []))

    for run, ref in reports:
        try:
            document = _verified_document(core, connection, identifier, run, ref, direct_chat=direct_chat)
        except (OSError, ContractError):
            continue
        for block in blocks(document['blocks']):
            props = block.get('props', {})
            asset = props.get('assetId')
            if not asset or block['type'] not in ({'image'} if images_only else {'file', 'image', 'video'}):
                continue
            name, mime = props.get('name'), props.get('mime')
            if not name or not mime:
                try:
                    file = rich_document_assets.read(core, ref['id'], asset)
                except (OSError, ContractError):
                    continue
                name, mime = file['name'], file['type']
            yield {'id': f"attachment:{ref['id']}:{asset}", 'document_id': ref['id'],
                   'asset_id': asset, 'name': name, 'mime': mime}
        if include_reports:
            yield {'id': ref['artifact_id'], 'purpose': 'document', 'name': ref.get('name'),
                   'storage_scope': 'device', 'review_revision': ref['revision']}


def review_materials(core, connection, work, frozen):
    """Expose the pending decision's source files without publishing them as final deliveries."""
    waiting = frozen.get('pipeline_waiting') or {}
    state, cursor = work['state'], work['cursor_key']
    source = cursor
    if state == 'needs_approval' and waiting.get('kind') == 'approval' and waiting.get('position_key') == cursor:
        run_id = waiting.get('source_run_id')
        source = None  # The producer is upstream of the approval position.
    elif state in ('blocked', 'needs_human'):
        if waiting:
            # A human wait can park in a pool while retaining the submitting position.
            context = frozen.get('pipeline_work') or {}
            graph = (context.get('asset') or {}).get('pipeline') or {}
            if state == 'needs_human' and any(node['key'] == cursor and node['kind'] == 'pool'
                                              for node in graph.get('states', [])):
                source = context.get('position_key')
            if not source or waiting.get('kind') != 'result' or waiting.get('position_key') != source:
                return []
            run_id = waiting.get('source_run_id')
        else:
            run_id = (work.get('turn_feedback') or {}).get('run_id')
    else:
        return []
    if not run_id:
        return []
    run = next((r for r in work['employee_runs'] if r['id'] == run_id), None)
    if not run or (source and run['position_key'] != source):
        return []
    outputs = _review_output(connection, work['id'], run_id)
    if not outputs:
        return []
    # A change proposal may reuse the preceding checkpoint without publishing a new report.
    reports = _report_refs(outputs)
    if waiting.get('review_run_id') and waiting['review_run_id'] == frozen.get('employee_run_id'):
        # Keep the follow-up findings beside the candidate the original request referenced.
        reports.extend(_report_refs(_review_output(connection, work['id'], waiting['review_run_id'])))
    if not reports and (frozen.get('pipeline_submission') or {}).get('proposed_change'):
        pins = list(_published_pins(outputs[run_id].get('output', {})))
        for entry in reversed(frozen.get('pipeline_history', [])):
            prior = entry['snapshot']
            if (prior['pipeline_work']['position_key'] != source
                    or prior.get('employee_reference') != frozen.get('employee_reference')):
                break
            if not prior.get('pipeline_applied_result'):
                continue
            checkpoint = _review_output(connection, work['id'], prior.get('employee_run_id'))
            reports = [(producer, ref) for producer, ref in _report_refs(checkpoint)
                       if tuple(ref.get(k) for k in ('id', 'artifact_id', 'revision', 'sha256')) in pins]
            break
    from runteams_core.work.delivery_trash import hidden_attachments
    hidden = hidden_attachments(connection, work['id'])
    rows = _file_rows(core, connection, work['id'], reports, include_reports=True)
    items = {file['id']: file for file in rows if file['id'] not in hidden}
    # A run's history may include prior attempts at this position. Only use directly owned files.
    for file in work.get('artifacts', ()):
        meta = file.get('meta_json') or {}
        if (file.get('employee_run_id') == run_id and not file.get('trashed_at')
                and (file.get('purpose') or meta.get('purpose')) != 'document'):
            items.setdefault(file['id'], file)
    return sorted(items.values(), key=lambda file: file.get('purpose') == 'document')


def task_deliveries(core, connection, identifier, frozen, state, cursor, artifacts):
    """Project the task's published or currently reviewable items for both clients."""
    from runteams_core.pipelines import external_deliveries
    originals, missing = external_deliveries.status(connection, identifier, frozen)
    files = originals + files_for_task(core, connection, identifier, frozen, state, cursor)
    waiting = frozen.get('pipeline_waiting') or {}
    lineage = frozen.get('pipeline_lineage')
    accepted = set(lineage) if isinstance(lineage, list) else None
    if (accepted is not None and state in ('blocked', 'needs_human') and waiting.get('kind') == 'result'
            and waiting.get('position_key') == cursor):
        accepted.add(waiting.get('source_run_id'))

    seen = set()
    for item in sorted(artifacts, key=lambda item: (item['created_at'], item['id']), reverse=True):
        meta = item['meta_json']
        root = meta.get('revision_of') or item['id']
        if root in seen:
            continue
        seen.add(root)
        binding = meta.get('work_report') or {}
        if meta.get('source') == 'pipeline_task_report' or (
                binding.get('schema') == 'runteams.work-report/v1' and binding.get('workflow_id') != identifier):
            continue
        if (item.get('purpose') or meta.get('purpose')) in ('document', 'evidence'):
            continue
        producer = item.get('employee_run_id') or binding.get('employee_run_id')
        if accepted is None or not producer or producer in accepted:
            files.append(item)

    has_stage_report = any((item.get('purpose') or item['meta_json'].get('purpose')) == 'document'
                           for item in artifacts)
    from runteams_core.pipelines.pipeline_task_report import delivery_title, visible
    show_report = (state != 'completed' or not files or has_stage_report) and visible(connection, identifier)
    extra = {}
    if show_report and state == 'completed':
        task_row = connection.execute(
            'SELECT t.title FROM workflow_runs w JOIN tasks t ON t.id=w.task_id WHERE w.id=?',
            (identifier,),
        ).fetchone()
        extra['report_name'] = delivery_title(connection, identifier, task_row[0] if task_row else '', frozen)
    return {'files': files, 'missing_external': missing if state == 'completed' or frozen.get('pipeline_delivery_pending') else [],
            'show_report': show_report, **extra}


def files_for_task(core, connection, identifier, frozen, state, cursor):
    """Expose published report attachments and files requested for the current review."""
    files = _delivery_files(core, connection, identifier, frozen, state, cursor)
    if not files:
        return files
    from runteams_core.work.delivery_trash import hidden_attachments
    hidden = hidden_attachments(connection, identifier)
    return [file for file in files if file['id'] not in hidden]


def _delivery_files(core, connection, identifier, frozen, state, cursor):
    waiting = frozen.get('pipeline_waiting') or {}
    if (state in ('needs_human', 'blocked') and waiting.get('kind') == 'result'
            and waiting.get('position_key') == cursor):
        output = _review_output(connection, identifier, waiting.get('source_run_id'))
        return list({file['id']: file for file in
                     _file_rows(core, connection, identifier, _report_refs(output))}.values())
    if state != 'completed':
        return []
    outputs = _accepted_outputs(connection, identifier, frozen)
    if not outputs:
        return []
    policy = policy_for(frozen) if frozen.get('pipeline_work') else None
    if policy:
        try:
            return list({file['id']: file for _, section, run, ref in
                         _delivery_sections(frozen, policy, list(outputs.items()))
                         if not section.get('required_files')
                         for file in _file_rows(core, connection, identifier, [(run, ref)],
                                                images_only=section.get('images_only', False))}.values())
        except ContractError:
            return []
    reports = list(reversed(_report_refs(outputs)))
    last_run, last_output = next(reversed(outputs.items()))
    pins = list(_published_pins(last_output.get('output', {})))
    reviewed = [(run, ref) for run, ref in reports if run != last_run and
                tuple(ref.get(key) for key in ('id', 'artifact_id', 'revision', 'sha256')) in pins]
    for run, ref in reviewed + [entry for entry in reports if entry not in reviewed]:
        direct_chat = None if frozen.get('pipeline_work') else outputs[run].get('report_work_chat_id')
        files = list({file['id']: file for file in _file_rows(
            core, connection, identifier, [(run, ref)], direct_chat=direct_chat)}.values())
        if files:
            return files
    return []


def _delivery_sections(frozen, policy, runs):
    original = frozen['pipeline_work']['asset']['pipeline']
    field = next((field for field in original.get('parameters', []) if field['key'] == policy['parameter']), {})
    inputs = frozen['pipeline_input'].get('parameters', {})
    goal = inputs.get(policy['parameter']) or field.get('default')
    keys = policy['goals'].get(goal, [])
    if not keys:
        raise ContractError('这项期望交付没有配置交付物。')
    for key in keys:
        section = policy['sections'][key]
        source = _report(section, runs)
        if source is None and not any(section['output'].split('.')[0] in run.get('output', {}) for _, run in runs):
            if section.get('optional'):
                continue
            raise ContractError('原任务没有这项交付：' + section['title'])
        if source is None:
            raise ContractError('无法读取交付版本：' + section['title'])
        run_id, reference = source
        yield key, section, run_id, reference


def compose(core, connection, identifier, frozen, policy):
    runs = _accepted_outputs(connection, identifier, frozen)
    if list(runs) != frozen.get('pipeline_lineage', []):
        raise ContractError('交付文件关联的执行记录无法读取。')
    blocks, attachments, sources = [], {}, {}
    for key, section, run_id, reference in _delivery_sections(frozen, policy, list(runs.items())):
        document = _verified_document(core, connection, identifier, run_id, reference)
        parts = _blocks(core, document, reference['id'], section, key, attachments, sources)
        if not parts:
            raise ContractError('交付物缺少内容：' + section['title'])
        blocks.append({'id': f'delivery-section-{key}', 'type': 'heading', 'props': {'level': 2},
                       'content': [{'type': 'text', 'text': section['title'], 'styles': {}}], 'children': []})
        blocks.extend(parts)
    return {'schema': rich_documents.SCHEMA, 'blocks': blocks, 'sources': sources}, attachments

"""Mobile projections and operations for a local RunTeams library."""
import hashlib
import json
import logging
import os
import socket
import threading
import time
from uuid import UUID, uuid5

from cryptography.exceptions import InvalidTag

from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.transport.mobile_relay import (
    Relay, RelayError, open_envelope, pairing_image, save_state, seal,
)
from runteams_core.pipelines import (
    pipeline_card_actions, pipeline_task_configuration, source_pipeline_flow, source_pipeline_work,
)
from runteams_core.pipelines.source_pipeline_operations import dispatch
from runteams_core.work.device_work import DeviceWorkStorage, database_path
from runteams_core.work.work_ledger import work_alerts

LOG = logging.getLogger(__name__)
EVENTS = {
    'workflow.created': ('已创建任务', 'neutral'),
    'workflow.claimed': ('执行器已领取任务', 'running'),
    'workflow.needs_human': ('等待补充信息', 'warning'),
    'workflow.approval_requested': ('等待审批', 'warning'),
    'workflow.routed': ('已切换执行阶段', 'running'),
    'workflow.completed': ('任务已完成', 'success'),
    'workflow.failed': ('任务执行失败', 'failure'),
    'workflow.canceled': ('任务已终止', 'neutral'),
    'workflow.paused': ('任务已暂停', 'warning'),
}


def _documents(core, connection, identifier):
    rows = connection.execute(
        "SELECT a.id, a.name, a.meta_json, a.created_at FROM artifacts a JOIN employee_runs e ON a.employee_run_id=e.id "
        "WHERE e.workflow_run_id=? AND a.trashed_at IS NULL ORDER BY a.id DESC LIMIT 24", (identifier,),
    )
    docs = []
    for row in rows:
        meta = json.loads(row['meta_json'])
        if not core.is_document_artifact(meta, row['name']):
            continue
        kind = meta.get('content_model') or core.document_model_for_path(row['name'])
        docs.append({
            'id': f'{identifier}/{row["id"]}', 'name': row['name'], 'kind': kind,
            'readable': kind in ('rich-document', 'markdown', 'text', 'plain-text'),
            'size': int(meta.get('size') or 0), 'position_name': '', 'employee_name': '',
            'revision': meta.get('revision'), 'created_at': row['created_at'],
        })
    return docs


def _decision(connection, row, frozen):
    waiting = frozen.get('pipeline_waiting') or {}
    mode = waiting.get('kind')
    is_approval = row['state'] == 'needs_approval' and mode == 'approval'
    if not is_approval and (mode != 'result' or row['state'] not in ('blocked', 'needs_human')):
        return None
    question = waiting.get('approval_request') if is_approval else source_pipeline_flow.feedback_request(frozen)
    if is_approval and not question:
        graph = frozen['pipeline_work']['asset']['pipeline']
        position = next((p for p in graph['positions'] if p['key'] == row['cursor_key']), {})
        decisions = source_pipeline_flow.approval_decisions(graph, row['cursor_key'])
        question = {'question': position.get('prompt') or '请选择审批结果。', 'options': [
            {'label': {'approved': '通过', 'rejected': '退回'}.get(value, value), 'decision': value}
            for value in decisions
        ]}
    if not question:
        return None
    choices = question.get('options', [])
    topics = source_pipeline_work.approval_note_choices(
        connection, row['id'], row['state'], row['cursor_key'], frozen,
    ) if is_approval else []
    kind = 'decide' if is_approval else 'respond'
    required = waiting.get('configuration_fields') or []
    field_keys = set(required)
    for choice in choices:
        field_keys.update(choice.get('configuration_fields') or ())
    config = pipeline_task_configuration.project(row, frozen) if field_keys else None
    fields = [{key: field[key] for key in ('key', 'type', 'label', 'note', 'options') if key in field}
              | {'value': config['values'].get(field['key'])}
              for field in config['fields'] if field['key'] in field_keys and field['type'] != 'secret'] if config else []
    revision = config['revision'] if config else ''
    disabled = None
    if field_keys - {field['key'] for field in fields} or (config and not config['editable']):
        disabled = '这些选项需要在电脑上填写任务字段。'
    return {
        'kind': kind,
        'token': f'{frozen["pipeline_visit"]}:{kind}:{revision}:{row["updated_at"]}',
        'question': question['question'], 'context': question.get('context', ''),
        'options': choices, 'topics': [dict(topic, decision=topic['id']) for topic in topics],
        'fields': fields, 'required_fields': required, 'disabled_reason': disabled,
    }


def _projection(core, storage):
    with storage.connect(readonly=True) as connection:
        rows = connection.execute(
            "SELECT w.*, t.title, t.trashed_at FROM workflow_runs w JOIN tasks t ON t.id=w.task_id "
            "WHERE t.trashed_at IS NULL ORDER BY (w.state IN ('needs_approval','needs_human','blocked')) DESC, "
            "w.updated_at DESC, w.id DESC LIMIT 100",
        ).fetchall()
        runs = []
        for row in rows:
            frozen = json.loads(row['snapshot_json'])
            pipeline = frozen.get('pipeline_work') or {}
            graph = (pipeline.get('asset') or {}).get('pipeline') or frozen.get('definition') or {}
            position = next((p for p in graph.get('positions', []) if p['key'] == row['cursor_key']), {})
            docs = _documents(core, connection, row['id'])
            stream = f'workflow_run:{row["id"]}'
            events = connection.execute(
                "SELECT id,type,created_at FROM events WHERE stream=? AND type IN (" +
                ','.join('?' for _ in EVENTS) + ') ORDER BY id DESC LIMIT 12', (stream, *EVENTS),
            )
            runs.append({
                'id': str(row['id']), 'title': row['title'], 'state': row['state'],
                'pipeline': graph.get('name') or '', 'employee': (frozen.get('employee') or {}).get('name') or '',
                'cursor_key': row['cursor_key'] or '', 'position_name': position.get('name'),
                'created_at': row['created_at'], 'updated_at': row['updated_at'],
                'decision': _decision(connection, row, frozen) if pipeline else None,
                'stop_token': str(frozen['pipeline_visit']) if pipeline and frozen.get('pipeline_visit') and
                pipeline_card_actions.capabilities(row, frozen, connection=connection)['stop'] else None,
                'documents': docs, 'artifact_count': len(docs),
                'pipeline_key': hashlib.sha256(json.dumps(pipeline['reference'], sort_keys=True).encode()).hexdigest()
                if pipeline.get('reference') else None,
                'events': [{'id': str(event['id']), 'title': EVENTS[event['type']][0],
                            'kind': EVENTS[event['type']][1], 'timestamp': event['created_at'], 'detail': ''}
                           for event in events],
            })
    return runs


def _document(core, connection, identifier, answer):
    eligible = {doc['id']: doc for doc in _documents(core, connection, identifier)}
    doc = eligible.get(answer['target'])
    offset = answer.get('offset', 0)
    if not doc or not doc['readable'] or type(offset) is not int or offset < 0:
        raise ContractError('当前任务没有这份可阅读的交付物。')
    reference = doc['id'].split('/')[1]
    detail = core.historical_document_detail(reference)
    if not detail:
        raise ContractError('交付物已移除。')
    content = detail['content']
    if doc['kind'] == 'rich-document':
        from runteams_core.documents.rich_documents import narrative
        content = narrative(json.loads(content))
    piece = content[offset:offset + 12000]
    next_offset = offset + len(piece)
    return {'ok': True, 'document': {'name': doc['name'], 'content': piece,
            'truncated': next_offset < len(content), 'next_offset': next_offset if next_offset < len(content) else None,
            'message': ''}}


def _apply(runtime, core, operation_id, answer, can_control):
    if not isinstance(answer, dict):
        raise ContractError('提交格式无效。')
    identifier = int(answer['workflow'])
    with core.repository.connect() as connection:
        connection.execute('BEGIN IMMEDIATE')
        row = connection.execute(
            'SELECT w.*, t.trashed_at FROM workflow_runs w JOIN tasks t ON t.id=w.task_id WHERE w.id=?',
            (identifier,),
        ).fetchone()
        if not row or row['trashed_at']:
            raise ContractError('任务已移除。')
        if answer.get('kind') == 'document':
            return _document(core, connection, identifier, answer)
        if not can_control:
            raise ContractError('这台手机只可查看任务。')
        frozen = json.loads(row['snapshot_json'])
        pipeline = frozen.get('pipeline_work') or {}
        if not pipeline.get('reference'):
            raise ContractError('请在电脑上处理这项任务。')
        request = {'workflow_id': identifier, 'operation_id': operation_id, 'reference': pipeline['reference']}
        if answer.get('kind') == 'stop':
            request.update(action='stop', expected_visit=int(answer['target']))
            route = 'card'
        else:
            visit, kind, revision, _ = answer['token'].split(':', 3)
            request['expected_visit'] = int(visit)
            route = 'flow'
            if kind == 'decide':
                request.update(action='decide', decision=answer['choice'], note=answer['response'])
            else:
                request.update(action='respond', response=answer['response'])
                if answer['choice']:
                    request['choice'] = answer['choice']
            receipt, status = dispatch(core, 'flow-operation', request, tuple(runtime.employee_jobs))
            if status == 200 and receipt.get('status') == 'committed':
                return {'ok': True}
            form = _decision(connection, row, frozen)
            if not form or form['token'] != answer['token'] or form['disabled_reason']:
                raise ContractError('待办已变化或需要在电脑上填写。')
            selected = next((option for option in form['options']
                             if (option.get('decision') or option['label']) == answer['choice']), None)
            if not selected and (kind == 'decide' or answer['choice']):
                raise ContractError('该选项已失效。')
            allowed = set(form['required_fields']) | set((selected or {}).get('configuration_fields') or ())
            fields = answer['fields']
            if not isinstance(fields, dict) or fields.keys() - allowed:
                raise ContractError('只能修改当前选项要求的字段。')
            if fields:
                config = pipeline_task_configuration.project(row, frozen)
                saved = pipeline_task_configuration.request(core, {
                    'reference': request['reference'], 'workflow_id': identifier, 'action': 'save',
                    'operation_id': str(uuid5(UUID(operation_id), 'configuration')),
                    'expected_revision': revision, 'values': {**config['values'], **fields},
                }, tuple(runtime.employee_jobs))
                if isinstance(saved, tuple) or saved.get('status') != 'committed':
                    raise ContractError('任务配置已更新，请重新核对。')
        value, status = dispatch(core, route, request, tuple(runtime.employee_jobs))
        if status != 200:
            raise ContractError(value.get('error') or '电脑未接受这次提交。')
    if route == 'flow':
        runtime.activate_employee_host()
    return {'ok': True}


class MobileDevice:
    def __init__(self, app):
        self.app = app
        self.lock = threading.RLock()

    @property
    def path(self):
        scope = f'{self.app.binding.library_id}:{self.app.backups.generation}'
        filename = hashlib.sha256(scope.encode()).hexdigest() + '.json'
        return self.app.data_directory / 'host-credentials' / 'mobile-relay' / filename

    @staticmethod
    def _disconnect(path, state):
        state['disabled'] = True
        save_state(path, state)
        try:
            Relay(state['origin']).request('DELETE', state)
        except RelayError as error:
            if error.status != 404:
                raise
        path.unlink()

    def configure(self, action, data):
        with self.lock:
            path = self.path
            state = json.loads(path.read_text()) if path.is_file() else None
            try:
                if action == 'disconnect' and not data:
                    if state:
                        self._disconnect(path, state)
                    return {'ok': True}
                if action != 'connect' or set(data) != {'can_control'} or type(data['can_control']) is not bool:
                    raise ContractError('手机配对请求无效。')
                origin = os.environ.get('RUNTEAMS_RELAY_URL')
                if not origin:
                    raise ContractError('移动中转地址尚未配置。')
                if state:
                    self._disconnect(path, state)
                state, code = Relay(origin).create()
                save_state(path, {**state, 'can_control': data['can_control']})
                return {'code': code, 'qr': pairing_image(code)}
            except RelayError as error:
                raise ContractError('暂时无法连接移动中转。') from error

    def sync(self):
        with self.lock, self.app.request():
            path = self.path
            if not path.is_file():
                return
            state = json.loads(path.read_text())
            if state.get('disabled'):
                self._disconnect(path, state)
                return
            relay = Relay(state['origin'])
            runtime = self.app.runtime
            with runtime.scope():
                core = runtime.work_core() if database_path().is_file() else None
                try:
                    inbox = relay.request('GET', state, '/operations')
                    for item in inbox['items']:
                        result = self._run_item(state, item, core, runtime)
                        receipt = seal(state, 'receipt', item['id'], result)
                        relay.request('PUT', state, f'/operations/{item["id"]}/receipt', {'envelope': receipt})
                    body = {'host': socket.gethostname()[:128], 'can_control': state['can_control'],
                            'runs': _projection(core, DeviceWorkStorage()) if core else []}
                    version = max(time.time_ns() // 1000, state.get('version', 0) + 1)
                    digest = hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
                    cursor = state.get('cursor')
                    alerts = work_alerts(core.repository, str(cursor) if cursor is not None else None) if core else None
                    if (digest != state.get('digest') or version - state.get('version', 0) >= 45_000_000
                            or alerts and alerts['items']):
                        relay.request('PUT', state, '/snapshot', {
                            'revision': version, 'envelope': seal(state, 'snapshot', version, body),
                        })
                        state.update(version=version, digest=digest)
                        if alerts:
                            state['cursor'] = alerts['cursor']
                            if alerts['items'] and self.app.settings.read()['settings'].get('notification_timing') != 'never':
                                event_id = str(alerts['items'][-1]['event_id'])
                                state['notice'] = str(uuid5(UUID(state['link']), event_id))
                        save_state(path, state)
                    if notice := state.get('notice'):
                        try:
                            relay.request('PUT', state, '/notice/' + notice)
                        except RelayError as error:
                            if error.status != 503:
                                raise
                        else:
                            del state['notice']
                            save_state(path, state)
                except RelayError as error:
                    if error.status != 404:
                        raise
                    path.unlink()

    @staticmethod
    def _run_item(state, item, core, runtime):
        try:
            value = open_envelope(state, 'operation', item['id'], item['envelope'])
            sent = value['sent']
            if type(sent) not in (int, float) or not -30 <= time.time() - sent <= 600:
                raise ContractError('提交已过期，请刷新待办后重试。')
            if not core:
                raise ContractError('电脑上暂无这项任务。')
            return _apply(runtime, core, item['id'], value['answer'], state['can_control'])
        except (ContractError, PermissionError, ValueError, TypeError, KeyError, InvalidTag) as error:
            return {'ok': False, 'error': str(error) if isinstance(error, ContractError) else '电脑无法核实这次提交。'}

    def run(self, stopping):
        delay = 2
        while not stopping.wait(delay):
            try:
                if self.path.is_file():
                    self.sync()
                delay = 4
            except Exception as error:
                LOG.warning('Mobile relay sync paused (%s)', type(error).__name__)
                delay = min(60, delay * 2)

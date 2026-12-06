"""Mobile projections and operations for a local RunTeams library."""
from contextlib import contextmanager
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
    Relay, RelayError, open_submission, pairing_image, publish_receipt, save_state, seal, seal_receipt,
)
from runteams_core.work import mobile_catalog, mobile_files, mobile_task_gateway
from runteams_core.work.device_work import DeviceWorkStorage, database_path
from runteams_core.work.mobile_avatars import MobileAvatars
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


def _projection(core, storage, active_ids=()):
    avatars = MobileAvatars()
    with storage.connect(readonly=True) as connection:
        rows = connection.execute(
            "SELECT w.*, t.title, t.trashed_at, "
            "CASE json_type(t.payload_json, '$.context.project_name') "
            "WHEN 'text' THEN json_extract(t.payload_json, '$.context.project_name') END AS project_name, "
            "CASE json_type(t.payload_json, '$.objective') "
            "WHEN 'text' THEN substr(trim(json_extract(t.payload_json, '$.objective')), 1, 641) END AS objective "
            "FROM workflow_runs w JOIN tasks t ON t.id=w.task_id "
            "WHERE t.trashed_at IS NULL ORDER BY (w.state IN ('needs_approval','needs_human','blocked')) DESC, "
            "w.updated_at DESC, w.id DESC LIMIT 100",
        ).fetchall()
        documents = mobile_files.documents(core, connection, [row['id'] for row in rows])
        runs = []
        runtimes = {}
        for row in rows:
            frozen = json.loads(row['snapshot_json'])
            pipeline = frozen.get('pipeline_work') or {}
            graph = (pipeline.get('asset') or {}).get('pipeline') or frozen.get('definition') or {}
            positions = {position['key']: position for position in graph.get('positions', [])}
            objective = (row['objective'] or '').strip()
            executions = []
            for execution in connection.execute("""
                SELECT id, position_key, state, updated_at,
                       CASE json_type(output_json, '$.summary') WHEN 'text'
                            THEN substr(trim(json_extract(output_json, '$.summary')), 1, 241) END AS summary
                FROM employee_runs WHERE workflow_run_id=? ORDER BY id DESC LIMIT 3
            """, (row['id'],)):
                name = positions.get(execution['position_key'], {}).get('name') or ''
                summary = (execution['summary'] or '').strip()
                executions.append({
                    'id': str(execution['id']), 'state': execution['state'], 'updated_at': execution['updated_at'],
                    'position_name': name[:100] or None,
                    'summary': summary[:240].rstrip() + '…' if len(summary) > 240 else summary or None,
                })
            docs = documents.get(row['id'], [])
            stream = f'workflow_run:{row["id"]}'
            events = connection.execute(
                "SELECT id,type,created_at FROM events WHERE stream=? AND type IN (" +
                ','.join('?' for _ in EVENTS) + ') ORDER BY id DESC LIMIT 12', (stream, *EVENTS),
            )
            runs.append({
                'id': str(row['id']), 'title': row['title'], 'state': row['state'],
                'pipeline': graph.get('name') or '', 'employee': (frozen.get('employee') or {}).get('name') or '',
                'project_name': row['project_name'].strip()[:120] if isinstance(row['project_name'], str) else None,
                'objective': (objective[:640].rstrip() + '…' if len(objective) > 640 else objective or None)
                if objective != row['title'] else None,
                'executions': executions,
                'cursor_key': row['cursor_key'] or '', 'position_name': positions.get(row['cursor_key'], {}).get('name'),
                **avatars.references(frozen, row['cursor_key']),
                'created_at': row['created_at'], 'updated_at': row['updated_at'],
                **mobile_task_gateway.project(connection, row, frozen, runtimes, active_ids),
                'documents': docs[:mobile_files.SNAPSHOT_FILES], 'artifact_count': len(docs),
                'pipeline_key': mobile_catalog.pipeline_key(pipeline['reference'])
                if pipeline.get('reference') else None,
                'events': [{'id': str(event['id']), 'title': EVENTS[event['type']][0],
                            'kind': EVENTS[event['type']][1], 'timestamp': event['created_at'], 'detail': ''}
                           for event in events],
            })
    return runs


def _apply(runtime, core, operation_id, answer, can_control):
    return mobile_task_gateway.handle(core, operation_id, answer, can_control=can_control,
                                      active_ids=tuple(runtime.employee_jobs), wake=runtime.activate_employee_host,
                                      runtime=runtime, schedule=lambda identifier:
                                      runtime.schedule_employee_work([{'workflow_id': identifier}]))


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
                        publish_receipt(relay, state, item, seal_receipt(state, item, result))
                    if core and inbox['paired']:
                        self._poll_files(relay, state, runtime)
                    body = {'host': socket.gethostname()[:128], 'can_control': state['can_control'],
                            'runs': _projection(core, DeviceWorkStorage(), tuple(runtime.employee_jobs)) if core else [],
                            'pipelines': mobile_catalog.projection(include_columns=True)}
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

    def _poll_files(self, relay, state, runtime):
        expected = self.app.binding.library_id, self.app.backups.generation

        def check_scope():
            self.app.check_request_scope(expected)
            self.app.check()

        @contextmanager
        def access():
            with self.app.request(expected), runtime.scope():
                yield runtime.work_core()

        mobile_files.poll(relay, state, access, check_scope)

    @staticmethod
    def _run_item(state, item, core, runtime):
        try:
            answer = open_submission(state, item)
            if not core:
                raise ContractError('电脑上暂无这项任务。')
            return _apply(runtime, core, item['id'], answer, state['can_control'])
        except (ContractError, PermissionError, ValueError, TypeError, KeyError, InvalidTag) as error:
            return {'ok': False, 'error': str(error) if isinstance(error, (ContractError, PermissionError)) else '电脑无法核实这次提交。'}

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

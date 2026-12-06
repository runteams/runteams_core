"""Use the configured third-party provider for a task's missing account."""
import json
import time

from runteams_core.employees.mcp.composio_connections import authorization_url
from runteams_core.employees.mcp.employee_applications import ApplicationTurn, storage_key
from runteams_core.foundation.contracts import ContractError
from runteams_core.storage import device_data
from runteams_core.work import mobile_task_forms


def _task(core, identifier, token):
    with core.repository.read_snapshot() as connection:
        row, frozen = mobile_task_forms.row_and_snapshot(connection, identifier)
        form = mobile_task_forms.project(connection, row, frozen)
    if not form or form['kind'] != 'connection' or form['token'] != token or form['disabled_reason']:
        raise ContractError('任务需要的应用已变化，请重新打开表单。')
    turn = ApplicationTurn(storage_key(frozen['package']['reference']), device_data.identity(), None, None)
    return form['applications'], turn, frozen['pipeline_visit']


def read(core, identifier, token):
    groups, turn, _ = _task(core, identifier, token)
    bindings = turn.bindings()
    applications = []
    for group in groups:
        ready, selection, inventory = turn.task_account_inventory(group['toolkits'], bindings, include_choices=True)
        if not inventory:
            raise ContractError('请先在电脑的技能与工具中配置 Composio。')
        services = []
        for app, previous, active in inventory:
            account = (previous or {}).get('account', {}).get('id')
            services.append({'id': app['id'], 'name': app['name'], 'connected': account in active,
                             'accounts': [{'id': item['id'], 'name': item['name']} for item in active.values()]})
        if selection:
            row, _, account = selection
            bindings['composio:' + row['id']] = {**row, 'account': account}
        applications.append({'name': group['name'], 'ready': ready, 'services': services})
    return {'ok': True, 'applications': applications}


def connect(core, identifier, token, toolkit, account):
    groups, turn, visit = _task(core, identifier, token)
    group = next((group for group in groups if toolkit in group['toolkits']), None)
    if not group:
        raise ContractError('这项任务不需要这个应用。')
    previous = turn.bindings().get('composio:' + toolkit)
    row = previous or turn.catalog_application(toolkit)
    active = turn.active(row)
    if account is not None:
        if not isinstance(account, str) or account not in active:
            raise ContractError('所选账号不可用，请重新读取应用。')
        turn.save_connection(row, previous, active[account])
        return {'ok': True}
    existing = (previous or {}).get('account', {}).get('id')
    if existing in active:
        return {'ok': True}
    if len(active) == 1:
        turn.save_connection(row, previous, next(iter(active.values())))
        return {'ok': True}
    if active:
        raise ContractError('请选择要用于这项任务的账号。')
    key = f'mobile-task-authorization:{identifier}:{visit}:{toolkit}'
    with device_data.connect(readonly=True) as connection:
        saved = connection.execute('SELECT value FROM device_settings WHERE key=?', (key,)).fetchone()
    pending = json.loads(saved['value']) if saved else {}
    if pending and pending['expires'] > time.time():
        return {'ok': True, 'authorization_url': authorization_url(pending['url'])}
    provided = turn.composio('connect', toolkit=toolkit)
    url = authorization_url(provided['redirect_url'])
    with device_data.connect() as connection:
        turn.check()
        connection.execute('INSERT INTO device_settings(key,value) VALUES(?,?) '
                           'ON CONFLICT(key) DO UPDATE SET value=excluded.value',
                           (key, json.dumps({'url': url, 'expires': time.time() + 600})))
    return {'ok': True, 'authorization_url': url}

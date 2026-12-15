"""Teams of the library: create, edit and remove team definitions.

A team stays editable while it has goals. Removing a member or the team is
refused while that member, or any goal of the team, still has open work, so
no running task loses the definition it executes under.
"""
import uuid

from runteams_core.foundation.contracts import ContractError
from runteams_core.storage.repository import utc_now
from runteams_core.teams import team_definition
from runteams_core.teams.team_store import OPEN_STATES, dumps, event, loads


class TeamCatalog:
    def __init__(self, store, employee_check=lambda ref: ref):
        self.store = store
        # Normalizes an employee reference or raises; injected so the domain stays testable.
        self.employee_check = employee_check

    def get(self, team_key):
        with self.store.read() as connection:
            row = connection.execute('SELECT * FROM teams WHERE key=?', (team_key,)).fetchone()
        if row is None:
            raise ContractError('团队不存在：{}'.format(team_key))
        return loads(row['definition_json'])

    def list(self):
        with self.store.read() as connection:
            rows = connection.execute('SELECT * FROM teams ORDER BY created_at, key').fetchall()
            items = []
            for row in rows:
                definition = loads(row['definition_json'])
                open_goals = connection.execute(
                    'SELECT COUNT(*) FROM tasks WHERE team_key=? AND parent_id IS NULL AND status IN (?,?,?)',
                    (row['key'], *OPEN_STATES)).fetchone()[0]
                items.append({'definition': definition, 'revision': row['revision'],
                              'open_goals': open_goals, 'updated_at': row['updated_at']})
            return items

    def _checked(self, value):
        definition = team_definition.validate(value)
        for item in definition['members']:
            if item['employee'] is None and not item['instructions']:
                raise ContractError('成员「{}」需要选择一名员工。'.format(item['name']))
            if item['employee'] is not None:
                item['employee'] = self.employee_check(item['employee'])
        if definition['lead']['employee'] is not None:
            raise ContractError('负责人暂不支持绑定员工。')
        return definition

    def create(self, value, *, operation_id):
        try:
            operation_id = str(uuid.UUID(operation_id))
        except (TypeError, ValueError, AttributeError):
            raise ContractError('操作编号无效。') from None
        value = dict(value or {})
        value.setdefault('key', 'team-' + uuid.uuid4().hex[:12])
        definition = self._checked(value)
        with self.store.write() as connection:
            previous = connection.execute('SELECT result_json, request_json FROM operations WHERE id=?',
                                          (operation_id,)).fetchone()
            if previous is not None:
                return loads(previous['result_json'])
            if connection.execute('SELECT 1 FROM teams WHERE key=?', (definition['key'],)).fetchone():
                raise ContractError('团队 key 已存在：{}'.format(definition['key']))
            now = utc_now()
            connection.execute('INSERT INTO teams(key,definition_json,revision,created_at,updated_at) '
                               'VALUES(?,?,1,?,?)', (definition['key'], dumps(definition), now, now))
            event(connection, None, 'team.created', {'team': definition['key']})
            result = {'team': definition['key'], 'revision': 1}
            connection.execute('INSERT INTO operations VALUES(?,?,?)',
                               (operation_id, dumps({'create_team': definition['key']}), dumps(result)))
            return result

    def update(self, team_key, value, *, revision):
        if type(revision) is not int:
            raise ContractError('团队版本无效。')
        definition = self._checked({**(value or {}), 'key': team_key})
        with self.store.write() as connection:
            row = connection.execute('SELECT * FROM teams WHERE key=?', (team_key,)).fetchone()
            if row is None:
                raise ContractError('团队不存在：{}'.format(team_key))
            if row['revision'] != revision:
                raise ContractError('团队已被修改，请刷新后再保存。')
            kept = {item['key'] for item in definition['members']}
            busy = connection.execute(
                "SELECT DISTINCT owner_key FROM tasks WHERE team_key=? AND owner_kind='member' "
                'AND status IN (?,?,?)', (team_key, *OPEN_STATES)).fetchall()
            removed = sorted(row_['owner_key'] for row_ in busy if row_['owner_key'] not in kept)
            if removed:
                raise ContractError('这些成员还有未完成的任务，不能移出团队：{}'.format('、'.join(removed)))
            connection.execute('UPDATE teams SET definition_json=?, revision=revision+1, updated_at=? WHERE key=?',
                               (dumps(definition), utc_now(), team_key))
            event(connection, None, 'team.updated', {'team': team_key})
            return {'team': team_key, 'revision': revision + 1}

    def delete(self, team_key):
        with self.store.write() as connection:
            if connection.execute('SELECT 1 FROM teams WHERE key=?', (team_key,)).fetchone() is None:
                raise ContractError('团队不存在：{}'.format(team_key))
            if connection.execute('SELECT 1 FROM tasks WHERE team_key=? AND status IN (?,?,?) LIMIT 1',
                                  (team_key, *OPEN_STATES)).fetchone():
                raise ContractError('团队还有进行中的目标，请先完成或取消。')
            connection.execute('DELETE FROM teams WHERE key=?', (team_key,))
            event(connection, None, 'team.deleted', {'team': team_key})
            return {'team': team_key}

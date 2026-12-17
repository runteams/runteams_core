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



def _checked_market(value):
    """`{'listing_id', 'version', 'author_id', 'expires_at'}`; expires_at is an ISO time or None for no limit."""
    import re
    if (not isinstance(value, dict) or set(value) != {'listing_id', 'version', 'author_id', 'expires_at'}
            or not isinstance(value['listing_id'], str) or not re.fullmatch('[a-z][a-z0-9-]{0,79}', value['listing_id'])
            or not isinstance(value['version'], str) or not isinstance(value['author_id'], str)
            or value['expires_at'] is not None and not isinstance(value['expires_at'], str)):
        raise ContractError('市场安装信息无效。')
    return dict(value)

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
        from runteams_core.teams import team_source_sync
        with self.store.read() as connection:
            rows = connection.execute('SELECT * FROM teams ORDER BY created_at, key').fetchall()
            items = []
            for row in rows:
                definition = loads(row['definition_json'])
                open_goals = connection.execute(
                    'SELECT COUNT(*) FROM tasks WHERE team_key=? AND parent_id IS NULL AND status IN (?,?,?)',
                    (row['key'], *OPEN_STATES)).fetchone()[0]
                avatar, avatar_src, usage_guide, quick_questions = team_source_sync.source_extras(definition)
                entry = {'definition': definition, 'revision': row['revision'],
                         'open_goals': open_goals, 'updated_at': row['updated_at']}
                if avatar_src:
                    entry['avatar'] = avatar
                    entry['avatar_src'] = avatar_src
                if usage_guide:
                    entry['usage_guide'] = usage_guide
                if quick_questions:
                    entry['quick_questions'] = quick_questions
                items.append(entry)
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
        if value.get('source') is not None:
            from runteams_core.teams import team_references
            definition['source'] = team_references.checked_reference(value['source'])
        if value.get('market') is not None:
            definition['market'] = _checked_market(value['market'])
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

    @staticmethod
    def _release_busy_members(connection, team_key, kept):
        """A member with open work cannot leave the team: its task keeps executing under that definition."""
        busy = connection.execute(
            "SELECT DISTINCT owner_key FROM tasks WHERE team_key=? AND owner_kind='member' "
            'AND status IN (?,?,?)', (team_key, *OPEN_STATES)).fetchall()
        removed = sorted(row['owner_key'] for row in busy if row['owner_key'] not in kept)
        if removed:
            raise ContractError('这些成员还有未完成的任务，不能移出团队：{}'.format('、'.join(removed)))

    def update(self, team_key, value, *, revision, source=None):
        """Save an edited definition. `source`, when given, is the saved source the definition was read back from."""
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
            self._release_busy_members(connection, team_key, kept)
            stored = loads(row['definition_json'])
            if stored.get('market') is not None:
                raise ContractError('从市场安装的团队不能直接修改。')
            overrides = self.role_models(connection, team_key)
            for key in overrides.keys() - kept - {'lead'}:
                connection.execute('DELETE FROM role_models WHERE team_key=? AND role=?', (team_key, key))
            previous = stored.get('source') if source is None else source
            if previous is not None:
                from runteams_core.teams import team_references
                definition['source'] = team_references.checked_reference(previous)  # the base of the next source
            connection.execute('UPDATE teams SET definition_json=?, revision=revision+1, updated_at=? WHERE key=?',
                               (dumps(definition), utc_now(), team_key))
            event(connection, None, 'team.updated', {'team': team_key})
            return {'team': team_key, 'revision': revision + 1}

    @staticmethod
    def role_models(connection, team_key):
        # Optional device-local preferences. Never serialize these into a team definition or export.
        if not connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='role_models'").fetchone():
            return {}
        return {row['role']: loads(row['choice']) for row in connection.execute(
            'SELECT role,choice FROM role_models WHERE team_key=?', (team_key,))}

    def models(self, team_key):
        with self.store.read() as connection:
            row = connection.execute('SELECT revision FROM teams WHERE key=?', (team_key,)).fetchone()
            if not row:
                raise ContractError('团队不存在。')
            return {'revision': row['revision'], 'models': self.role_models(connection, team_key)}

    def save_model(self, team_key, role, selection, *, revision, expected):
        with self.store.write() as connection:
            row = connection.execute('SELECT * FROM teams WHERE key=?', (team_key,)).fetchone()
            if not row or type(revision) is not int or revision != row['revision']:
                raise ContractError('团队已被修改，请刷新后再保存。')
            if role != 'lead':
                team_definition.member(loads(row['definition_json']), role)
            if self.role_models(connection, team_key).get(role) != expected:
                raise ContractError('模型已被修改，请刷新后再保存。')
            connection.execute(
                'CREATE TABLE IF NOT EXISTS role_models('
                'team_key TEXT NOT NULL REFERENCES teams(key) ON DELETE CASCADE, role TEXT NOT NULL, '
                'choice TEXT NOT NULL CHECK(json_valid(choice)), PRIMARY KEY(team_key,role))')
            if selection is None:
                connection.execute('DELETE FROM role_models WHERE team_key=? AND role=?', (team_key, role))
            else:
                connection.execute('INSERT OR REPLACE INTO role_models VALUES(?,?,?)',
                                   (team_key, role, dumps(selection)))
            return {'revision': revision, 'selection': selection}

    def attach_market(self, team_key, origin):
        """Record which market listing a team was installed from and how long the rental lasts."""
        origin = _checked_market(origin)
        with self.store.write() as connection:
            row = connection.execute('SELECT * FROM teams WHERE key=?', (team_key,)).fetchone()
            if row is None:
                raise ContractError('团队不存在：{}'.format(team_key))
            definition = loads(row['definition_json'])
            if definition.get('market') != origin:
                definition['market'] = origin
                connection.execute('UPDATE teams SET definition_json=? WHERE key=?', (dumps(definition), team_key))
            return origin

    def replace_market(self, team_key, value, *, source, market):
        """Swap an installed market team for its newer release, keeping the team itself.

        The team keeps its key, its goals, its plans and its device-local model choices. A member that still has
        open work cannot leave, and while any goal is open nothing is replaced, so no running task changes the
        definition it executes under.
        """
        origin = _checked_market(market)
        definition = self._checked({**(value or {}), 'key': team_key})
        from runteams_core.teams import team_references
        definition['source'] = team_references.checked_reference(source)
        definition['market'] = origin
        with self.store.write() as connection:
            row = connection.execute('SELECT * FROM teams WHERE key=?', (team_key,)).fetchone()
            if row is None:
                raise ContractError('团队不存在：{}'.format(team_key))
            stored = loads(row['definition_json'])
            if (stored.get('market') or {}).get('listing_id') != origin['listing_id']:
                raise ContractError('这个团队不是从该市场条目安装的。')
            if connection.execute('SELECT 1 FROM tasks WHERE team_key=? AND parent_id IS NULL AND status IN (?,?,?) LIMIT 1',
                                  (team_key, *OPEN_STATES)).fetchone():
                raise ContractError('团队还有进行中的目标，请先完成或取消后再更新。')
            kept = {item['key'] for item in definition['members']}
            self._release_busy_members(connection, team_key, kept)
            for role in self.role_models(connection, team_key).keys() - kept - {'lead'}:
                connection.execute('DELETE FROM role_models WHERE team_key=? AND role=?', (team_key, role))
            connection.execute('UPDATE teams SET definition_json=?, revision=revision+1, updated_at=? WHERE key=?',
                               (dumps(definition), utc_now(), team_key))
            event(connection, None, 'team.updated', {'team': team_key})
            return {'team': team_key, 'revision': row['revision'] + 1}

    def attach_source(self, team_key, reference):
        """Remember which saved source currently carries this team; the definition itself is unchanged."""
        with self.store.write() as connection:
            row = connection.execute('SELECT * FROM teams WHERE key=?', (team_key,)).fetchone()
            if row is None:
                raise ContractError('团队不存在：{}'.format(team_key))
            definition = loads(row['definition_json'])
            if definition.get('source') != reference:
                definition['source'] = reference
                connection.execute('UPDATE teams SET definition_json=? WHERE key=?', (dumps(definition), team_key))
            return reference

    def footprint(self, team_key):
        """What removing the team takes with it, in counts a person can weigh before confirming."""
        with self.store.read() as connection:
            if connection.execute('SELECT 1 FROM teams WHERE key=?', (team_key,)).fetchone() is None:
                raise ContractError('团队不存在：{}'.format(team_key))
            goals, open_goals = connection.execute(
                'SELECT COUNT(*), COALESCE(SUM(status IN (?,?,?)), 0) FROM tasks WHERE team_key=? AND parent_id IS NULL',
                (*OPEN_STATES, team_key)).fetchone()
            plans, active = connection.execute(
                'SELECT COUNT(*), COALESCE(SUM(enabled), 0) FROM automations WHERE team_key=?', (team_key,)).fetchone()
            return {'goals': goals, 'open_goals': open_goals, 'automations': plans, 'enabled_automations': active}

    def delete(self, team_key):
        with self.store.write() as connection:
            if connection.execute('SELECT 1 FROM teams WHERE key=?', (team_key,)).fetchone() is None:
                raise ContractError('团队不存在：{}'.format(team_key))
            if connection.execute('SELECT 1 FROM tasks WHERE team_key=? AND status IN (?,?,?) LIMIT 1',
                                  (team_key, *OPEN_STATES)).fetchone():
                raise ContractError('团队还有进行中的目标，请先完成或取消。')
            connection.execute('DELETE FROM automations WHERE team_key=?', (team_key,))
            connection.execute('DELETE FROM teams WHERE key=?', (team_key,))
            event(connection, None, 'team.deleted', {'team': team_key})
            return {'team': team_key}

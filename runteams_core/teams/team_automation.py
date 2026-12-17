"""Scheduled goals: a plan that gives a team the same goal on a calendar.

Each firing creates one ordinary goal for the lead. The goal's operation id is derived
from the plan and the due time, so a crash between firing and bookkeeping never
creates the same goal twice. A plan whose previous goal is still open skips the
firing instead of piling up work.
"""
import json
import uuid
from datetime import datetime, timezone

from runteams_core.automation.automation_time import checked_device_schedule
from runteams_core.automation.device_employee_schedules import next_run
from runteams_core.foundation.contracts import ContractError
from runteams_core.storage.repository import utc_now
from runteams_core.teams.team_store import OPEN_STATES, dumps, event, loads

_NAMESPACE = uuid.UUID('6f1f0c0e-5c61-4c3b-9d0e-7a0d4b5f2a11')
SKIPPED = '上一个目标还没完成，本次未创建。'


def _view(row):
    return {'id': row['id'], 'team': row['team_key'], 'name': row['name'], 'goal': row['goal'],
            'schedule_kind': row['kind'], 'interval_sec': row['interval_sec'], 'schedule': loads(row['schedule_json']),
            'enabled': bool(row['enabled']), 'next_run': row['next_run'], 'last_run': row['last_run'],
            'last_goal_id': row['last_goal_id'], 'last_result': row['last_result'], 'revision': row['revision'],
            'template_id': row['template_id']}


def _text(value, label, limit):
    if not isinstance(value, str) or not value.strip() or len(value.strip()) > limit:
        raise ContractError('{}需要 1 至 {} 字。'.format(label, limit))
    return value.strip()


class TeamAutomations:
    def __init__(self, store, work, catalog_get):
        self.store = store
        self.work = work
        self.catalog_get = catalog_get

    def list(self, team_key):
        with self.store.read() as connection:
            rows = connection.execute('SELECT * FROM automations WHERE team_key=? ORDER BY id DESC', (team_key,)).fetchall()
        return [_view(row) for row in rows]

    def save(self, team_key, value, *, expected_revision=None, automation_id=None):
        self.catalog_get(team_key)
        value = value or {}
        name = _text(value.get('name'), '自动化名称', 120)
        goal = _text(value.get('goal'), '目标内容', 20000)
        try:
            kind, interval, schedule = checked_device_schedule(value)
        except ValueError as error:
            raise ContractError(str(error)) from None
        enabled = 1 if value.get('enabled', True) else 0
        due = next_run(kind, interval, schedule) if enabled else None
        now = utc_now()
        with self.store.write() as connection:
            if automation_id is None:
                created = connection.execute(
                    'INSERT INTO automations(team_key,name,goal,kind,interval_sec,schedule_json,enabled,next_run,created_at,updated_at) '
                    'VALUES(?,?,?,?,?,?,?,?,?,?)',
                    (team_key, name, goal, kind, interval, dumps(schedule), enabled, due, now, now)).lastrowid
                event(connection, None, 'automation.created', {'team': team_key, 'automation': created})
                automation_id = created
            else:
                row = connection.execute('SELECT * FROM automations WHERE id=? AND team_key=?', (automation_id, team_key)).fetchone()
                if row is None:
                    raise ContractError('自动化不存在。')
                if row['revision'] != expected_revision:
                    raise ContractError('自动化已变化，请重新读取。')
                connection.execute(
                    'UPDATE automations SET name=?,goal=?,kind=?,interval_sec=?,schedule_json=?,enabled=?,next_run=?,'
                    'revision=revision+1,updated_at=? WHERE id=?',
                    (name, goal, kind, interval, dumps(schedule), enabled, due, now, automation_id))
                event(connection, None, 'automation.updated', {'team': team_key, 'automation': automation_id})
            return _view(connection.execute('SELECT * FROM automations WHERE id=?', (automation_id,)).fetchone())

    def templates(self, team_key):
        """The automation templates carried by the team's saved source, and which are already added."""
        definition = self.catalog_get(team_key)
        if not definition.get('source'):
            return [], []
        from runteams_core.teams import team_source_sync
        templates = team_source_sync.templates(definition)
        with self.store.read() as connection:
            rows = connection.execute('SELECT template_id FROM automations WHERE team_key=? AND template_id IS NOT NULL',
                                      (team_key,)).fetchall()
        return templates, [row['template_id'] for row in rows]

    def rebind_templates(self, team_key, old_templates, new_templates):
        """Keep plans made from a template tied to the same template in a newer release.

        A release names its templates afresh, so a plan added from a template of the previous release would
        otherwise look as if its template had never been added. Templates are matched by what they say.
        """
        content = lambda row: tuple(json.dumps(row[key], sort_keys=True) for key in ('name', 'objective', 'schedule_kind', 'interval_sec', 'schedule'))
        newer = {content(row): row['id'] for row in new_templates}
        with self.store.write() as connection:
            for row in old_templates:
                target = newer.get(content(row))
                if target is not None and target != row['id']:
                    connection.execute('UPDATE automations SET template_id=? WHERE team_key=? AND template_id=?',
                                       (target, team_key, row['id']))

    def import_template(self, team_key, template_id):
        """Add one template as a paused plan; the user reviews it before turning it on."""
        templates, added = self.templates(team_key)
        template = next((row for row in templates if row['id'] == template_id), None)
        if template is None:
            raise ContractError('自动化模板不存在。')
        if template_id in added:
            raise ContractError('这个模板已经添加。')
        plan = self.save(team_key, {'name': template['name'], 'goal': template['objective'], 'enabled': False,
                                    'schedule_kind': template['schedule_kind'], 'interval_sec': template['interval_sec'],
                                    'schedule': template['schedule']})
        with self.store.write() as connection:
            connection.execute('UPDATE automations SET template_id=? WHERE id=?', (template_id, plan['id']))
        return {'results': [{'template_id': template_id, 'id': plan['id']}]}

    def delete(self, team_key, automation_id):
        with self.store.write() as connection:
            if connection.execute('DELETE FROM automations WHERE id=? AND team_key=?', (automation_id, team_key)).rowcount != 1:
                raise ContractError('自动化不存在。')
            event(connection, None, 'automation.deleted', {'team': team_key, 'automation': automation_id})
        return {'id': automation_id}

    def delete_team(self, connection, team_key):
        connection.execute('DELETE FROM automations WHERE team_key=?', (team_key,))

    def _goal_open(self, connection, goal_id):
        row = connection.execute('SELECT status FROM tasks WHERE id=?', (goal_id,)).fetchone()
        return row is not None and row['status'] in OPEN_STATES

    def run_now(self, team_key, automation_id):
        """Create this plan's goal right away, without moving its next scheduled time."""
        self.catalog_get(team_key)
        with self.store.read() as connection:
            row = connection.execute('SELECT * FROM automations WHERE id=? AND team_key=?', (automation_id, team_key)).fetchone()
            if row is None:
                raise ContractError('自动化不存在。')
            if row['last_goal_id'] is not None and self._goal_open(connection, row['last_goal_id']):
                raise ContractError(SKIPPED)
        now = datetime.now(timezone.utc).isoformat(timespec='seconds')
        title = '{} · {}'.format(row['name'], now[:16].replace('T', ' '))[:80]
        goal_id = self.work.create_goal(team_key, row['goal'], title=title, operation_id=str(uuid.uuid4()))['goal_id']
        with self.store.write() as connection:
            connection.execute('UPDATE automations SET last_run=?, last_goal_id=?, last_result=\'\' WHERE id=?', (now, goal_id, row['id']))
            event(connection, goal_id, 'automation.fired', {'automation': row['id'], 'goal': goal_id, 'result': ''})
        return {'goal_id': goal_id}

    def fire_due(self, *, limit=10, now=None):
        """Create the goals that are due; returns the ids of the goals created."""
        now = now or datetime.now(timezone.utc).isoformat(timespec='seconds')
        with self.store.read() as connection:
            rows = connection.execute('SELECT * FROM automations WHERE enabled=1 AND next_run IS NOT NULL AND next_run<=? '
                                      'ORDER BY next_run LIMIT ?', (now, limit)).fetchall()
        created = []
        for row in rows:
            created.extend(self._fire(row, now))
        return created

    def _fire(self, row, now):
        schedule = loads(row['schedule_json'])
        following = next_run(row['kind'], row['interval_sec'], schedule)
        with self.store.read() as connection:
            busy = row['last_goal_id'] is not None and self._goal_open(connection, row['last_goal_id'])
        goal_id, result = None, ''
        if busy:
            result = SKIPPED
        else:
            try:
                title = '{} · {}'.format(row['name'], row['next_run'][:16].replace('T', ' '))[:80]
                reply = self.work.create_goal(row['team_key'], row['goal'], title=title,
                                              operation_id=str(uuid.uuid5(_NAMESPACE, '{}:{}'.format(row['id'], row['next_run']))))
                goal_id = reply['goal_id']
            except (ContractError, PermissionError) as error:
                result = str(error)[:300]
        with self.store.write() as connection:
            current = connection.execute('SELECT revision, next_run FROM automations WHERE id=?', (row['id'],)).fetchone()
            if current is None or current['next_run'] != row['next_run']:
                return [goal_id] if goal_id else []
            connection.execute('UPDATE automations SET next_run=?, last_run=?, last_goal_id=COALESCE(?,last_goal_id), '
                               'last_result=? WHERE id=?', (following, now, goal_id, result, row['id']))
            event(connection, goal_id, 'automation.fired', {'automation': row['id'], 'goal': goal_id, 'result': result})
        return [goal_id] if goal_id else []

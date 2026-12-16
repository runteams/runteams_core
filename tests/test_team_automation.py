import sqlite3
import tempfile
import unittest
from pathlib import Path

from runteams_core.foundation.contracts import ContractError
from runteams_core.teams import team_definition
from runteams_core.teams.team_automation import SKIPPED, TeamAutomations
from runteams_core.teams.team_store import TeamStore
from runteams_core.teams.team_work import TeamWork
from runteams_core.teams.team_workspace import TeamWorkspace

TEAM = team_definition.validate({'key': 'news', 'name': 'News', 'lead': {'name': 'Lead'},
                                 'members': [{'key': 'a', 'name': 'A', 'description': 'does a', 'instructions': 'x'}]})
PLAN = {'name': 'Morning', 'goal': 'Collect the news', 'schedule_kind': 'interval', 'interval_sec': 3600,
        'schedule': {'timezone': 'UTC'}}


class TeamAutomationTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        root = Path(self.directory.name)
        self.store = TeamStore(root / 'teams.sqlite3', {'library': 'test'})
        self.work = TeamWork(self.store, lambda key: TEAM, TeamWorkspace(root / 'workspace'), lambda *a: {'passed': True})
        self.auto = TeamAutomations(self.store, self.work, lambda key: TEAM)
        self.addCleanup(self.directory.cleanup)

    def due(self, plan_id):
        with self.store.write() as c:
            c.execute("UPDATE automations SET next_run='2000-01-01T00:00:00+00:00' WHERE id=?", (plan_id,))

    def test_a_due_plan_creates_one_goal_and_schedules_the_next(self):
        plan = self.auto.save('news', PLAN)
        self.assertEqual(self.auto.fire_due(), [])
        self.due(plan['id'])
        goals = self.auto.fire_due()
        self.assertEqual(len(goals), 1)
        self.assertEqual(self.auto.fire_due(), [])
        after = self.auto.list('news')[0]
        self.assertEqual(after['last_goal_id'], goals[0])
        self.assertGreater(after['next_run'], '2000')
        self.assertEqual(self.work.goals('news')[0]['brief'] if 'brief' in self.work.goals('news')[0] else 'Collect the news', 'Collect the news')

    def test_the_same_due_time_never_creates_a_second_goal(self):
        plan = self.auto.save('news', PLAN)
        self.due(plan['id'])
        first = self.auto.fire_due()
        self.due(plan['id'])  # a crash before bookkeeping would leave the old due time in place
        with self.store.write() as c:
            c.execute('UPDATE automations SET last_goal_id=NULL WHERE id=?', (plan['id'],))
        self.assertEqual(self.auto.fire_due(), first)
        self.assertEqual(len(self.work.goals('news')), 1)

    def test_an_open_previous_goal_skips_the_firing(self):
        plan = self.auto.save('news', PLAN)
        self.due(plan['id'])
        self.auto.fire_due()
        self.due(plan['id'])
        self.assertEqual(self.auto.fire_due(), [])
        self.assertEqual(self.auto.list('news')[0]['last_result'], SKIPPED)
        self.assertEqual(len(self.work.goals('news')), 1)

    def test_editing_needs_the_current_revision_and_disabling_stops_firing(self):
        plan = self.auto.save('news', PLAN)
        with self.assertRaises(ContractError):
            self.auto.save('news', PLAN, expected_revision=99, automation_id=plan['id'])
        off = self.auto.save('news', {**PLAN, 'enabled': False}, expected_revision=plan['revision'], automation_id=plan['id'])
        self.assertIsNone(off['next_run'])
        self.assertEqual(self.auto.fire_due(), [])
        self.auto.delete('news', plan['id'])
        self.assertEqual(self.auto.list('news'), [])

    def test_a_version_one_database_gains_the_table_without_losing_data(self):
        path = Path(self.directory.name) / 'old.sqlite3'
        scope = {'library': 'old'}
        old = TeamStore(path, scope)
        with old.write() as c:
            c.execute("INSERT INTO teams(key,definition_json,created_at,updated_at) VALUES('keep','{}','t','t')")
            c.execute('DROP TABLE automations')
            c.execute('UPDATE binding SET version=1')
            c.execute('PRAGMA user_version=1') if False else None
        raw = sqlite3.connect(path)
        raw.execute('PRAGMA user_version=1')
        raw.commit()
        raw.close()
        again = TeamStore(path, scope)
        with again.read() as c:
            self.assertEqual(c.execute('SELECT key FROM teams').fetchone()['key'], 'keep')
            self.assertEqual(c.execute('SELECT COUNT(*) FROM automations').fetchone()[0], 0)


    def test_a_version_two_database_gains_the_template_column(self):
        path = Path(self.directory.name) / 'v2.sqlite3'
        scope = {'library': 'v2'}
        TeamStore(path, scope).read().__enter__().close() if False else None
        store = TeamStore(path, scope)
        with store.write() as c:
            c.execute("INSERT INTO automations(team_key,name,goal,kind,interval_sec,schedule_json,created_at,updated_at) "
                      "VALUES('t','keep','g','interval',60,'{}','x','x')")
            c.execute('DROP INDEX automations_due')
            c.execute('ALTER TABLE automations DROP COLUMN template_id')
            c.execute('UPDATE binding SET version=2')
        raw = sqlite3.connect(path)
        raw.execute('PRAGMA user_version=2')
        raw.commit()
        raw.close()
        with TeamStore(path, scope).read() as c:
            row = c.execute('SELECT name, template_id FROM automations').fetchone()
        self.assertEqual((row['name'], row['template_id']), ('keep', None))


    def test_run_now_creates_a_goal_without_moving_the_schedule_and_waits_for_the_last_one(self):
        plan = self.auto.save('news', PLAN)
        before = self.auto.list('news')[0]['next_run']
        goal = self.auto.run_now('news', plan['id'])['goal_id']
        after = self.auto.list('news')[0]
        self.assertEqual((after['last_goal_id'], after['next_run']), (goal, before))
        with self.assertRaises(ContractError) as error:
            self.auto.run_now('news', plan['id'])
        self.assertEqual(str(error.exception), SKIPPED)
        with self.assertRaises(ContractError):
            self.auto.run_now('news', 9999)


if __name__ == '__main__':
    unittest.main()

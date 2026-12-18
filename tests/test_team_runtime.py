import contextlib
import json
import sqlite3
import sys
import tempfile
import threading
import unittest
import uuid
from pathlib import Path
from unittest import mock

from runteams_core.teams import team_definition, team_dispatch, team_runtime, team_tools
from runteams_core.teams.team_store import TeamStore
from runteams_core.teams.team_work import TeamWork
from runteams_core.teams.team_workspace import TeamWorkspace

CHECK = ('import json,sys;d=json.load(open(sys.argv[1]));'
         'sys.exit(0 if "health_score" in d else print("missing health_score") or 1)')

TEAM = team_definition.validate({
    'key': 'seo', 'name': 'SEO',
    'lead': {'name': 'Lead', 'instructions': 'Delegate.'},
    'members': [{'key': key, 'name': key, 'description': key, 'instructions': key + ' method'}
                for key in ('technical', 'content')],
    'playbooks': [{'key': 'audit', 'name': 'Audit', 'text': 'Fan out.',
                   'checks': [{'key': 'deliverable', 'argv': [sys.executable, '-c', CHECK,
                                                              '{goal_dir}/deliverable/audit-data.json']}]}],
})


class TeamExecutorTest(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        root = Path(self.directory.name)
        self.work = TeamWork(TeamStore(root / 'teams.sqlite3', {'library': 'test'}), lambda key: TEAM,
                             TeamWorkspace(root / 'workspace'), team_runtime.run_check)
        self.chats = {}
        self.turns = []
        self.done = threading.Event()
        self.messages = sqlite3.connect(':memory:', isolation_level=None, check_same_thread=False)
        self.messages.execute('CREATE TABLE chat_messages(id INTEGER PRIMARY KEY, chat_id, role, metadata)')
        connect = mock.patch.object(team_runtime.device_data, 'connect',
                                    lambda **_: contextlib.nullcontext(self.messages))
        connect.start()
        self.addCleanup(self.messages.close)
        self.addCleanup(connect.stop)

    def tearDown(self):
        self.directory.cleanup()

    def ensure_chat(self, work, task):
        return self.chats.setdefault(task['id'], 1000 + task['id'])

    def run_turn(self, chat_id, prompt, cancel, operation):
        task_id = chat_id - 1000
        run = self.work.store.read
        with run() as connection:
            row = connection.execute("SELECT r.id, t.owner_kind, t.owner_key, t.goal_id FROM runs r JOIN tasks t "
                                     "ON t.id=r.task_id WHERE r.task_id=? AND r.state='running'", (task_id,)).fetchone()
        self.turns.append((task_id, row['owner_kind'], prompt.splitlines()[0]))
        goal_dir = self.work.workspace.goal(row['goal_id'])
        if row['owner_kind'] == 'member':
            folder = goal_dir / 'tasks' / str(task_id)
            (folder / 'findings.md').write_text('ok')
            team_tools.member(self.work, row['id'], {'operation': 'submit', 'outcome': 'complete',
                                                    'summary': row['owner_key'] + ' done',
                                                    'outputs': ['tasks/{}/findings.md'.format(task_id)]})
            return 'completed', ''
        overview = self.work.overview(task_id)
        if not overview['children']:
            team_tools.lead(self.work, row['id'], {'operation': 'plan', 'acceptance': ['scored'], 'playbook': 'audit'})
            team_tools.lead(self.work, row['id'], {'operation': 'delegate', 'operation_id': str(uuid.uuid4()), 'tasks': [
                {'ref': key, 'member': key, 'title': key, 'brief': 'audit'} for key in ('technical', 'content')]})
            return 'completed', ''
        deliverable = goal_dir / 'deliverable' / 'audit-data.json'
        first_attempt = not deliverable.exists()
        deliverable.write_text(json.dumps({} if first_attempt else {'health_score': 71}))
        try:
            team_tools.lead(self.work, row['id'], {'operation': 'complete', 'outcome': 'complete',
                                                  'summary': 'scored', 'outputs': ['deliverable/audit-data.json']})
        except Exception as error:
            self.assertIn('missing health_score', str(error))
            deliverable.write_text(json.dumps({'health_score': 71}))
            team_tools.lead(self.work, row['id'], {'operation': 'complete', 'outcome': 'complete',
                                                  'summary': 'scored', 'outputs': ['deliverable/audit-data.json']})
        self.done.set()
        return 'completed', ''

    def test_executor_drives_a_goal_through_real_threads_and_a_real_check_command(self):
        goal = self.work.create_goal('seo', 'audit example.com', operation_id=str(uuid.uuid4()))['goal_id']
        executor = team_runtime.TeamExecutor(self.run_turn, service_factory=lambda: self.work)
        with mock.patch.object(team_runtime, 'ensure_chat', self.ensure_chat):
            executor.start()
            try:
                self.assertTrue(self.done.wait(30), self.turns)
                for _ in range(100):
                    if self.work.overview(goal)['task']['status'] == 'done':
                        break
                    threading.Event().wait(0.05)
            finally:
                executor.stop()
        self.assertEqual(self.work.overview(goal)['task']['status'], 'done')
        self.assertEqual([kind for _, kind, _ in self.turns], ['lead', 'member', 'member', 'lead'])
        self.assertEqual(self.work.report(goal)[-1]['outcome'], 'complete')

    def test_tokens_of_each_run_are_recorded(self):
        goal = self.work.create_goal('seo', 'audit', operation_id=str(uuid.uuid4()))['goal_id']

        def failing(chat_id, prompt, cancel, operation):
            self.messages.execute('INSERT INTO chat_messages(chat_id,role,metadata) VALUES(?,?,?)', (chat_id, 'bot', json.dumps(
                {'usage': {'input_tokens': 1000, 'cached_input_tokens': 900, 'output_tokens': 20}})))
            self.done.set()
            return 'failed', 'stopped'

        # An earlier run of the same conversation is not counted twice.
        self.messages.execute('INSERT INTO chat_messages(chat_id,role,metadata) VALUES(?,?,?)',
                              (1000 + goal, 'bot', json.dumps({'usage': {'output_tokens': 5000}})))
        executor = team_runtime.TeamExecutor(failing, service_factory=lambda: self.work)
        claimed = team_dispatch.claim(self.work)[0]
        with mock.patch.object(team_runtime, 'ensure_chat', self.ensure_chat):
            executor._run(self.work, claimed, threading.Event())
        overview = self.work.overview(goal)
        self.assertEqual((overview['task']['tokens'], overview['tokens']), (120, 120))

    def test_executor_reports_a_failed_turn_as_a_retry(self):
        goal = self.work.create_goal('seo', 'audit', operation_id=str(uuid.uuid4()))['goal_id']
        calls = []

        def failing(chat_id, prompt, cancel, operation):
            calls.append(operation)
            if len(calls) == 2:
                self.done.set()
            return 'failed', 'channel offline'

        executor = team_runtime.TeamExecutor(failing, service_factory=lambda: self.work)
        with mock.patch.object(team_runtime, 'ensure_chat', self.ensure_chat):
            executor.start()
            try:
                self.assertTrue(self.done.wait(30))
            finally:
                executor.stop()
        self.assertEqual(len(set(calls)), 2, 'each retry is its own run and operation')

    def test_member_instructions_carry_the_working_method(self):
        text = team_runtime.team_prompts.member_instructions(TEAM, team_definition.member(TEAM, 'technical'))
        self.assertIn('technical method', text)

    def test_tool_name_follows_the_bound_role(self):
        self.assertEqual(team_runtime.tool_name({'team_task': {'task_id': 3, 'role': 'lead'}}), 'runteams_team_lead')
        self.assertEqual(team_runtime.tool_name({'team_task': {'task_id': 3, 'role': 'member'}}), 'runteams_team_task')
        self.assertIsNone(team_runtime.tool_name({'team_task': {'task_id': '3', 'role': 'member'}}))
        self.assertIsNone(team_runtime.tool_name({}))


if __name__ == '__main__':
    unittest.main()


class TeamCatalogTest(unittest.TestCase):
    def setUp(self):
        from runteams_core.teams.team_catalog import TeamCatalog
        self.directory = tempfile.TemporaryDirectory()
        store = TeamStore(Path(self.directory.name) / 'teams.sqlite3', {'library': 'test'})
        self.checked = []

        def employee_check(ref):
            if ref.get('source_id') == 'missing':
                raise team_runtime.ContractError('员工不存在。')
            self.checked.append(ref)
            return {**ref, 'checked': True}

        self.catalog = TeamCatalog(store, employee_check)
        self.work = TeamWork(store, self.catalog.get, TeamWorkspace(Path(self.directory.name) / 'w'))

    def tearDown(self):
        self.directory.cleanup()

    def team(self, *members):
        return {'name': '增长团队', 'lead': {'instructions': '按目标拆分。'},
                'members': [{'key': key, 'name': key, 'description': key, 'employee': {'source_id': key}}
                            for key in members]}

    def test_model_choices_are_scoped_to_a_team_and_reset_when_a_role_is_removed(self):
        team = self.catalog.create(self.team('writer', 'analyst'), operation_id=str(uuid.uuid4()))['team']
        other = self.catalog.create(self.team('writer'), operation_id=str(uuid.uuid4()))['team']
        choice = {'channel_id': 3, 'model': 'test', 'effort': ''}
        self.catalog.save_model(team, 'writer', choice, revision=1, expected=None)
        self.catalog.save_model(team, 'lead', choice, revision=1, expected=None)
        self.assertEqual(self.catalog.models(team)['models'], {'writer': choice, 'lead': choice})
        self.assertFalse(self.catalog.models(other)['models'])
        self.assertNotIn('model', json.dumps(self.catalog.get(team)))
        with self.assertRaises(team_runtime.ContractError):
            self.catalog.save_model(team, 'writer', None, revision=1, expected=None)
        with self.assertRaises(team_runtime.ContractError):
            self.catalog.save_model(team, 'unknown', choice, revision=1, expected=None)
        self.catalog.update(team, self.team('analyst'), revision=1)
        self.assertEqual(self.catalog.models(team)['models'], {'lead': choice})
        self.catalog.save_model(team, 'lead', None, revision=2, expected=choice)
        self.assertFalse(self.catalog.models(team)['models'])

    def test_team_model_override_is_used_only_on_chat_creation(self):
        team = self.catalog.create(self.team('writer'), operation_id=str(uuid.uuid4()))['team']
        goal = self.work.create_goal(team, 'Write', operation_id=str(uuid.uuid4()))['goal_id']
        choice = {'channel_id': 2, 'model': 'example', 'effort': 'high'}
        self.catalog.save_model(team, 'lead', choice, revision=1, expected=None)
        with mock.patch.object(team_runtime, 'model_choice', return_value=choice), \
                mock.patch('runteams_core.storage.product_store.create_chat', return_value=321) as create, \
                mock.patch('runteams_core.storage.product_store.set_chat_channel_title'), \
                mock.patch('runteams_core.conversations.conversation_folders.bind_team_task_directory'):
            self.assertEqual(team_runtime.ensure_chat(self.work, self.work.overview(goal)['task']), 321)
            self.assertEqual(create.call_args.kwargs['model'], 'example')
            self.assertEqual(create.call_args.kwargs['reasoning_effort'], 'high')
            self.catalog.save_model(team, 'lead', None, revision=1, expected=choice)
            self.assertEqual(team_runtime.ensure_chat(self.work, self.work.overview(goal)['task']), 321)
            create.assert_called_once()

    def test_create_replays_and_checks_employees(self):
        operation = str(uuid.uuid4())
        created = self.catalog.create(self.team('writer', 'analyst'), operation_id=operation)
        self.assertEqual(self.catalog.create(self.team('other'), operation_id=operation), created)
        definition = self.catalog.get(created['team'])
        self.assertTrue(all(item['employee']['checked'] for item in definition['members']))
        with self.assertRaisesRegex(team_runtime.ContractError, '员工不存在'):
            self.catalog.create(self.team('missing'), operation_id=str(uuid.uuid4()))
        with self.assertRaisesRegex(team_runtime.ContractError, '需要选择一名员工'):
            self.catalog.create({'name': 'x', 'members': [{'key': 'a', 'name': 'a', 'description': 'a'}]},
                                operation_id=str(uuid.uuid4()))

    def test_update_guards_revision_and_busy_members(self):
        key = self.catalog.create(self.team('writer', 'analyst'), operation_id=str(uuid.uuid4()))['team']
        goal = self.work.create_goal(key, '写一份分析', operation_id=str(uuid.uuid4()))['goal_id']
        run = team_dispatch.claim(self.work)[0]['run_id']
        team_tools.lead(self.work, run, {'operation': 'delegate', 'operation_id': str(uuid.uuid4()),
                                         'tasks': [{'ref': 'a', 'member': 'analyst', 'title': 't', 'brief': 'b'}]})
        with self.assertRaisesRegex(team_runtime.ContractError, '未完成的任务'):
            self.catalog.update(key, self.team('writer'), revision=1)
        self.assertEqual(self.catalog.update(key, self.team('writer', 'analyst', 'editor'), revision=1)['revision'], 2)
        with self.assertRaisesRegex(team_runtime.ContractError, '已被修改'):
            self.catalog.update(key, self.team('writer', 'analyst'), revision=1)
        with self.assertRaisesRegex(team_runtime.ContractError, '进行中的目标'):
            self.catalog.delete(key)
        self.work.cancel(goal, '不做了')
        self.catalog.delete(key)
        self.assertEqual(self.catalog.list(), [])


class TeamWorkspaceReadTest(unittest.TestCase):
    def test_reads_goal_files_only(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = TeamWorkspace(Path(directory) / 'w')
            base = workspace.prepare(7)
            (base / 'deliverable' / '清单.md').write_text('# 清单', encoding='utf-8')
            (base / 'deliverable' / 'image.bin').write_bytes(b'\xff\xfe\x00')
            (Path(directory) / 'secret.txt').write_text('no')
            self.assertEqual(workspace.read(7, 'deliverable/清单.md')['text'], '# 清单')
            self.assertTrue(workspace.read(7, 'deliverable/image.bin')['binary'])
            for bad in ('../../secret.txt', str(Path(directory) / 'secret.txt'), 'deliverable/missing.md'):
                with self.assertRaises(team_runtime.ContractError):
                    workspace.read(7, bad)

    def test_member_run_is_sealed_to_its_own_task_folder(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = TeamWorkspace(Path(directory) / 'w')
            base = workspace.prepare(7, 11)
            workspace.prepare(7, 12)
            (base / 'shared' / 'corpus.txt').write_text('shared facts', encoding='utf-8')
            (workspace.task(7, 12) / 'peer.txt').write_text('peer note', encoding='utf-8')
            member_task = {'id': 11, 'goal_id': 7, 'owner_kind': 'member'}
            with workspace.guard_run(member_task):
                # Readable across the goal workspace:
                self.assertEqual((base / 'shared' / 'corpus.txt').read_text(encoding='utf-8'), 'shared facts')
                self.assertEqual((workspace.task(7, 12) / 'peer.txt').read_text(encoding='utf-8'), 'peer note')
                # Writable inside its own task folder:
                (workspace.task(7, 11) / 'findings.md').write_text('mine', encoding='utf-8')
                self.assertEqual(workspace.check_output(member_task, 'findings.md'), 'tasks/11/findings.md')
                # OS kernel blocks writes to goal root, shared/, deliverable/, and sibling task folders:
                for forbidden in (base / 'stray.txt', base / 'shared' / 'tamper.txt',
                                  base / 'deliverable' / 'final.md', workspace.task(7, 12) / 'tamper.txt'):
                    with self.assertRaises(PermissionError):
                        forbidden.write_text('nope', encoding='utf-8')
            # Restored after the turn so the lead and cleanup can write freely:
            (base / 'deliverable' / 'final.md').write_text('done', encoding='utf-8')

    def test_lead_turn_leaves_finished_member_folders_read_only(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = TeamWorkspace(Path(directory) / 'w')
            base = workspace.prepare(7, 7)
            for task_id in (11, 12):
                workspace.prepare(7, task_id)
            report = workspace.task(7, 12) / 'report.md'
            report.write_text('verified', encoding='utf-8')
            with workspace.guard_run({'id': 7, 'goal_id': 7, 'owner_kind': 'lead'}):
                with workspace.guard_run({'id': 11, 'goal_id': 7, 'owner_kind': 'member'}):
                    (base / 'shared' / 'corpus.txt').write_text('x', encoding='utf-8')
                    (workspace.task(7, 11) / 'work.md').write_text('x', encoding='utf-8')
                    with self.assertRaises(PermissionError):
                        report.write_text('tampered', encoding='utf-8')
                # A task delegated during the run still gets its folder.
                workspace.prepare(7, 13)
                (base / 'deliverable' / 'final.md').write_text('x', encoding='utf-8')
            self.assertTrue(workspace.task(7, 13).is_dir())
            report.write_text('reopened', encoding='utf-8')

    def test_folders_locked_by_a_stopped_process_are_writable_again(self):
        with tempfile.TemporaryDirectory() as directory:
            stopped = TeamWorkspace(Path(directory) / 'w')
            base = stopped.prepare(7, 11)
            stopped._active[7] = {11: False}
            stopped._sync_permissions(7)
            with self.assertRaises(PermissionError):
                (base / 'shared' / 'a.txt').write_text('x')
            TeamWorkspace(Path(directory) / 'w').prepare(7, 12)
            (base / 'shared' / 'a.txt').write_text('x')

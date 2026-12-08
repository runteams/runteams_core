"""The title-only board command reaches the selected position's execution boundary."""
import copy
import json
import threading
import uuid
from contextlib import ExitStack, nullcontext
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

from runteams_core.application.http.local_pipeline_http import dispatch
from runteams_core.application.local_runtime import LocalRuntime
from runteams_core.application.local_work_core import LocalWorkCore
from runteams_core.employees import employee_context
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines.pipeline_definition import normalize_pipeline_definition, repair_pipeline_definition
from runteams_core.pipelines import pipeline_position_runtime, pipeline_task_report, source_pipeline_control as control
from runteams_core.pipelines import source_pipeline_flow as flow, source_pipeline_work as work
from runteams_core.storage import device_data
from runteams_core.storage.repository import Repository
from runteams_core.work.device_work import DeviceWorkStorage
from runteams_core.work.work_ledger import WorkLedger


class CardDispatchTests(TestCase):
    def setUp(self):
        stack = ExitStack(); self.addCleanup(stack.close)
        root = Path(stack.enter_context(TemporaryDirectory()))
        identity = {'storage_kind': 'local', 'library_id': 'card-dispatch-test', 'storage_namespace': 'card-dispatch-test'}
        for key, value in [('root', root), ('identity', identity), ('personal', True), ('check', None)]:
            stack.enter_context(patch.object(device_data, key, return_value=value))
        from runteams_core.storage.storage_context import StorageBinding
        binding = StorageBinding(root / 'device', identity['library_id'], identity)
        stack.enter_context(patch.object(device_data, '_binding', return_value=binding))
        storage = DeviceWorkStorage(); storage.initialize()
        repository = Repository(storage.path, storage=storage)
        self.reference = {'schema': 'runteams.local-pipeline-reference/1', 'storage_kind': 'local', 'library_id': 'card-dispatch-test', 'source_id': 'a'*64, 'pipeline_source': 'pipelines/example.json'}
        asset = {'employees': [{'ref': 'first-worker'}, {'ref': 'second-worker'}], 'pipeline': {
            'name': 'Isolated pipeline', 'positions': [
                {'key': 'first', 'kind': 'employee', 'name': 'First', 'employee_ref': 'first-worker', 'skill_key': 'work'},
                {'key': 'second', 'kind': 'employee', 'name': 'Second', 'employee_ref': 'second-worker', 'skill_key': 'work'}],
            'edges': [], 'states': []}}
        roles = {key: {'package': {'reference': {}, 'runtime': {}}, 'configuration': None,
                      'context': {'reference': self.reference, 'asset': asset, 'position_key': key}}
                 for key in ('first', 'second')}
        candidate = {'asset': asset, 'roles': roles, 'revision': 'fixed', 'generation': 1}
        self.state = {'status': 'running', 'bundle': candidate}
        self.executed = []; self.done = threading.Event()
        test = self

        class Core(WorkLedger):
            _workflow_claim_filter = LocalWorkCore._workflow_claim_filter
            def _actor(self): pass
            def runtime(self): return 'isolated-execution-boundary'
            def execute_claimed_workflow(self, identifier, runtime):
                # Stop at the executor boundary; this test never invokes a model.
                with self.repository.connect() as connection:
                    row = connection.execute('SELECT * FROM workflow_runs WHERE id=?', (identifier,)).fetchone()
                    test.executed.append((identifier, row['state'], row['cursor_key'],
                                          json.loads(row['snapshot_json'])['pipeline_work']['position_key'], runtime))
                    connection.execute("UPDATE workflow_runs SET state='completed' WHERE id=?", (identifier,))
                    connection.execute("UPDATE tasks SET state='completed' WHERE id=?", (row['task_id'],))
                test.done.set()

        self.core = Core(); self.core.repository = repository
        self.core._cancel_lock = threading.Lock(); self.core._cancel_events = {}
        runtime = SimpleNamespace(lock=threading.RLock(), employee_jobs={}, _pending_work_wakes=set(), closing=False,
            app=SimpleNamespace(request=nullcontext, binding=SimpleNamespace(library_id='card-dispatch-test')),
            scope=nullcontext, work_core=lambda: self.core, schedule_host=lambda: SimpleNamespace(activate_existing=lambda: None))
        runtime.activate_employee_host = lambda: LocalRuntime.activate_employee_host(runtime)
        runtime.schedule_employee_work = lambda cards: LocalRuntime.schedule_employee_work(runtime, cards)
        self.runtime = runtime
        self.addCleanup(lambda: [thread.join(2) for thread in list(runtime.employee_jobs.values())])
        with repository.connect() as connection:
            repository.event('source-pipeline-runtime:' + self.reference['source_id'] + ':' + self.reference['pipeline_source'],
                             'pipeline.runtime_state', {'status': 'running'}, connection=connection)
        revisions = SimpleNamespace(locked=nullcontext, _head=lambda: 'fixed')
        for target, name, replacement in [
            (work, 'source', lambda _: revisions), (work, 'verify_context', lambda *_args, **_kwargs: None),
            (work.rented_references, 'is_rented', lambda _: False),
            (employee_context, 'current', lambda: SimpleNamespace(validate_package=lambda _: None)),
            (control, 'read', lambda *_args, **_kwargs: self.state),
            (pipeline_position_runtime, 'refresh_bundle', lambda _ref, bundle: bundle),
            (pipeline_task_report, 'create_initial_report', lambda *_args, **_kwargs: None),
            (pipeline_task_report, 'save_completion', lambda *_args, **_kwargs: None),
            (work, 'stage_snapshot', lambda package, context, configuration: {
                'schema': 'runteams.employee-chat-work/v1', 'package': package,
                'employee_reference': {}, 'definition': {'positions': [], 'edges': []}, 'pipeline_work': context}),
            (flow, 'declared', lambda package, skill: {}),
            (flow, 'payload_for', lambda _core, _connection, frozen, _role: copy.deepcopy(frozen['pipeline_input']))]:
            stack.enter_context(patch.object(target, name, side_effect=replacement))
        stack.enter_context(patch('runteams_core.pipelines.pipeline_task_configuration.fields', return_value=[]))
        from runteams_core.agents import language_policy
        language_policy.save({'communication_language': 'en'})
        def project(core, request, identifier, key):
            with repository.connect() as connection:
                row = connection.execute('SELECT id,state,cursor_key FROM workflow_runs WHERE id=?', (identifier,)).fetchone()
                return {'workflow': dict(row)}
        stack.enter_context(patch.object(work, '_project', side_effect=project))
        self.command = {'operation_id': str(uuid.uuid4()), 'reference': self.reference,
            'start_column_key': 'second', 'title': 'Title-only fixture', 'payload': {
                'schema': 'runteams.task-input/v2', 'objective': 'Title-only fixture', 'parameters': {},
                'context': {}, 'inputs': [], 'module_bindings': {}, 'asset_bindings': {}}}

    def test_admission_starts_selected_position_once_and_receipt_replay_does_not_start_again(self):
        policy = {'communication_language': 'zh-CN'}
        command = {**self.command, 'language_policy': policy}
        result = dispatch(self.runtime, 'POST', '/api/device/work/source-pipelines/dispatch', command)
        self.assertTrue(self.done.wait(2), 'admitted work did not reach the execution boundary')
        for thread in list(self.runtime.employee_jobs.values()): thread.join(2)
        self.assertEqual(self.executed, [(result['workflow']['id'], 'running', 'second', 'second', 'isolated-execution-boundary')])
        with patch.object(work, 'work', return_value=result) as read:
            receipt = dispatch(self.runtime, 'POST', '/api/device/work/source-pipelines/operation', command)
        self.assertEqual(receipt['status'], 'committed')
        read.assert_called_once_with(self.core, self.reference, result['workflow']['id'])
        dispatch(self.runtime, 'POST', '/api/device/work/source-pipelines/dispatch',
                 {**command, 'language_policy': {'communication_language': 'en'}})
        for thread in list(self.runtime.employee_jobs.values()): thread.join(2)
        self.assertEqual(len(self.executed), 1)
        with self.core.repository.connect() as connection:
            self.assertEqual(connection.execute('SELECT COUNT(*) FROM tasks').fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM events WHERE type='workflow.claimed'").fetchone()[0], 1)
            row = connection.execute('SELECT snapshot_json FROM workflow_runs').fetchone()
            self.assertEqual(json.loads(row['snapshot_json'])['language_policy'], policy)

    def test_paused_pipeline_refuses_admission_and_does_not_wake_executor(self):
        self.state['status'] = 'paused'
        from runteams_core.foundation.contracts import ContractError
        wake = Mock(); self.runtime.activate_employee_host = wake
        with self.assertRaisesRegex(ContractError, '已暂停'):
            dispatch(self.runtime, 'POST', '/api/device/work/source-pipelines/dispatch', self.command)
        wake.assert_not_called(); self.assertEqual(self.executed, [])

    def test_catalog_counts_live_tasks_by_pipeline_without_counting_trashed_work(self):
        from runteams_core.pipelines import source_pipeline_workspace as workspace

        for state, trashed in [('running', False), ('needs_human', False), ('running', True), ('completed', False)]:
            command = {**self.command, 'operation_id': str(uuid.uuid4())}
            identifier = work.create(self.core, command)['workflow']['id']
            with self.core.repository.connect() as connection:
                row = flow._row(connection, identifier)
                flow._save(self.core, connection, row, json.loads(row['snapshot_json']), state)
                if trashed:
                    connection.execute('UPDATE tasks SET trashed_at=? WHERE id=?', ('2026-01-01', row['task_id']))

        other = {**self.reference, 'pipeline_source': 'pipelines/other.json'}
        entries = [{'reference': ref, 'name': 'Team'} for ref in (self.reference, other)]
        store = SimpleNamespace(reading_project=nullcontext, check_scope=lambda: None)
        scope = {**device_data.identity(), 'cache_scope': 'card-dispatch-test'}
        with patch.object(device_data, 'identity', return_value=scope), \
                patch.object(workspace, 'current_store', return_value=store), \
                patch.object(workspace, '_source_catalog', return_value=(entries, [])), \
                patch.object(workspace, 'current', return_value=SimpleNamespace(additional_pipelines=list)):
            first, second = workspace.catalog(self.core)['items']
        self.assertEqual(first['work_states'], {'running': 1, 'blocked': 1})
        self.assertEqual(second['work_states'], {})

    def team_pause_request(self):
        self.state.update(reference=self.reference, revision=1, quiesced_revision=None)
        bundle = self.state['bundle']
        bundle['asset']['pipeline']['edges'] = [{'from': 'first', 'to': 'second', 'when': 'completed'}]
        for role in bundle['roles'].values():
            role['package']['revision'] = 'fixed'
        return {'operation_id': str(uuid.uuid4()), 'reference': self.reference,
                'action': 'pause', 'expected_revision': 1}

    def test_team_pause_interrupts_active_work_and_parks_the_queue_before_it_finishes(self):
        request = self.team_pause_request()
        running = work.create(self.core, self.command)['workflow']['id']
        queued = work.create(self.core, {**self.command, 'operation_id': str(uuid.uuid4())})['workflow']['id']
        unmarked = work.create(self.core, {**self.command, 'operation_id': str(uuid.uuid4())})['workflow']['id']
        self.assertEqual(self.core.claim_workflow(running), running)
        with self.core.repository.connect() as connection:
            unmarked_row = flow._row(connection, unmarked)
            flow._save(self.core, connection, unmarked_row, json.loads(unmarked_row['snapshot_json']), 'paused')
            row = flow._row(connection, running)
            frozen = json.loads(row['snapshot_json'])
            frozen.update(send_admitted=True, pipeline_execution={'active': True, 'token': 'turn'})
            flow._save(self.core, connection, row, frozen, 'running')
        with patch.object(control, 'own_program_chats', return_value=[]), \
                patch.object(control, 'check_bundle_upstream'):
            paused = dispatch(self.runtime, 'POST', '/api/device/work/source-pipelines/control', request)
            self.assertEqual(paused['state']['status'], 'pausing')
            self.assertTrue(self.core._cancel_event(running).is_set())
            self.assertFalse(self.core._cancel_event(queued).is_set())
            self.assertEqual({item['id']: item['state'] for item in paused['state']['workflows']},
                             {running: 'paused', queued: 'paused', unmarked: 'paused'})
            self.assertIsNone(self.core.claim_workflow(queued))
            self.assertEqual(flow.finish_turn(self.core, running, 'cancelled'), 'paused')
            control.end_execution(self.core, running, 'turn')
            self.assertEqual(control.state(self.core, self.reference)['status'], 'paused')
            resumed = control.command(self.core, {**request, 'operation_id': str(uuid.uuid4()),
                                                 'action': 'start', 'expected_revision': 2})
            self.assertEqual({item['id']: item['state'] for item in resumed['state']['workflows']},
                             {running: 'interrupted', queued: 'ready', unmarked: 'paused'})
            self.assertIsNone(self.core.claim_workflow(running), 'an admitted turn must not repeat on team start')
            self.core._cancel_event(running, reset=True)
            control.command(self.core, request)
            self.assertFalse(self.core._cancel_event(running).is_set(), 'replaying an old pause must not signal again')

    def test_team_pause_before_send_leaves_the_same_visit_ready_on_resume(self):
        request = self.team_pause_request()
        running = work.create(self.core, self.command)['workflow']['id']
        self.assertEqual(self.core.claim_workflow(running), running)
        with self.core.repository.connect() as connection:
            row = flow._row(connection, running)
            frozen = json.loads(row['snapshot_json'])
            frozen['pipeline_execution'] = {'active': True, 'token': 'turn'}
            flow._save(self.core, connection, row, frozen, 'running')
        with patch.object(control, 'own_program_chats', return_value=[]), \
                patch.object(control, 'check_bundle_upstream'):
            control.command(self.core, request)
            self.assertEqual(flow.finish_turn(self.core, running, 'cancelled'), 'paused')
            control.end_execution(self.core, running, 'turn')
            resumed = control.command(self.core, {**request, 'operation_id': str(uuid.uuid4()),
                                                 'action': 'start', 'expected_revision': 2})
        self.assertEqual(resumed['state']['workflows'][0]['state'], 'ready')
        with self.core.repository.connect() as connection:
            row = flow._row(connection, running)
            self.assertEqual(json.loads(row['snapshot_json'])['pipeline_visit'], frozen['pipeline_visit'])

    def test_phone_resumes_the_team_using_the_task_resume_action(self):
        from runteams_core.work import mobile_task_control

        request = self.team_pause_request()
        identifier = work.create(self.core, self.command)['workflow']['id']
        with patch.object(control, 'own_program_chats', return_value=[]), \
                patch.object(control, 'check_bundle_upstream'):
            control.command(self.core, request)
            with self.core.repository.read_snapshot() as connection:
                row = flow._row(connection, identifier)
                frozen = json.loads(row['snapshot_json'])
                offer = mobile_task_control.projection(connection, row, frozen)
                self.assertEqual(offer, {'action': 'resume', 'token': 'team:2'})
                manual_pause = {**frozen, 'task_pause': {'settling': False}}
                self.assertIsNone(mobile_task_control.projection(connection, row, manual_pause))
            operation = str(uuid.uuid4())
            with self.assertRaises(ContractError):
                mobile_task_control.resume_team(self.core, operation, identifier, 'team:1', ())
            mobile_task_control.resume_team(self.core, operation, identifier, offer['token'], ())
            mobile_task_control.resume_team(self.core, operation, identifier, offer['token'], ())
        with self.core.repository.read_snapshot() as connection:
            row = flow._row(connection, identifier)
            self.assertEqual(row['state'], 'ready')

    def test_team_pause_still_settles_an_already_submitted_result_once(self):
        request = self.team_pause_request()
        identifier = work.create(self.core, self.command)['workflow']['id']
        self.assertEqual(self.core.claim_workflow(identifier), identifier)
        with self.core.repository.connect() as connection:
            row = flow._row(connection, identifier)
            frozen = json.loads(row['snapshot_json'])
            graph = frozen['pipeline_work']['asset']['pipeline']
            graph['routing_policy'] = 'status-first'
            graph['edges'].append({'from': 'second', 'to': 'complete-here', 'when': 'completed'})
            result = {'status': 'completed', 'summary': 'Delivery saved', 'output': {}, 'issues': []}
            run_id = connection.execute(
                "INSERT INTO employee_runs(workflow_run_id,position_key,employee_release_id,attempt,state,"
                "input_json,output_json,created_at,updated_at) "
                "VALUES(?,?,NULL,1,'running','{}','{}',datetime('now'),datetime('now'))",
                (identifier, 'second')).lastrowid
            frozen.update(employee_run_id=run_id, send_admitted=True,
                          pipeline_execution={'active': True, 'token': 'turn'},
                          pipeline_submission={'result': result, 'reports': [41]})
            flow._save(self.core, connection, row, frozen, 'running')
        with patch.object(control, 'own_program_chats', return_value=[]), patch.object(flow, '_result'):
            control.command(self.core, request)
            self.assertEqual(flow.finish_turn(self.core, identifier, 'cancelled'), 'completed')
            self.assertEqual(flow.finish_turn(self.core, identifier, 'cancelled'), 'completed')
            control.end_execution(self.core, identifier, 'turn')
        with self.core.repository.connect() as connection:
            row = flow._row(connection, identifier)
            saved = json.loads(row['snapshot_json'])
            self.assertTrue(saved['pipeline_applied_result'])
            self.assertEqual(saved['pipeline_submission']['reports'], [41])
            attempt = connection.execute('SELECT state,output_json FROM employee_runs WHERE id=?', (run_id,)).fetchone()
            self.assertEqual(attempt['state'], 'completed')
            self.assertEqual(json.loads(attempt['output_json'])['report_references'], [41])
        events = self.core.repository.events('workflow_run:' + str(identifier))
        self.assertEqual([event['type'] for event in events].count('workflow.completed'), 1)

    def test_completed_result_finishes_at_its_position_without_another_visit(self):
        identifier = work.create(self.core, self.command)['workflow']['id']
        with self.core.repository.connect() as connection:
            row = flow._row(connection, identifier)
            frozen = json.loads(row['snapshot_json'])
            graph = frozen['pipeline_work']['asset']['pipeline']
            graph.update(routing_policy='status-first', edges=[
                {'from': 'first', 'to': 'second'},
                {'from': 'second', 'to': 'complete-here', 'when': 'outcome:delivered'},
            ])
            for i, position in enumerate(graph['positions'], start=1):
                position['employee_id'] = i
            self.assertEqual(repair_pipeline_definition(graph)['edges'], graph['edges'])
            frozen['employee_run_id'] = None
            frozen['pipeline_submission'] = {'result': {'status': 'completed', 'summary': 'Candidate delivered',
                'output': {'route': 'delivered'}, 'issues': []}}
            flow._save(self.core, connection, row, frozen, 'running')

        with patch.object(flow, '_result'):
            self.assertEqual(flow.finish_turn(self.core, identifier, 'completed'), 'completed')
            self.assertEqual(flow.finish_turn(self.core, identifier, 'completed'), 'completed')

        with self.core.repository.connect() as connection:
            row = flow._row(connection, identifier)
            self.assertEqual((row['state'], row['cursor_key']), ('completed', 'second'))
            self.assertEqual(json.loads(row['snapshot_json'])['pipeline_visit'], frozen['pipeline_visit'])
        events = self.core.repository.events('workflow_run:' + str(identifier))
        self.assertEqual([event['type'] for event in events].count('workflow.completed'), 1)
        self.assertNotIn('workflow.routed', [event['type'] for event in events])

    def test_complete_here_cannot_turn_an_employee_failure_or_rejection_into_success(self):
        graph = copy.deepcopy(self.state['bundle']['asset']['pipeline'])
        graph.update(routing_policy='status-first', edges=[{'from': 'first', 'to': 'second'}])
        for i, position in enumerate(graph['positions'], start=1):
            position['employee_id'] = i
        for kind, condition in [('employee', 'failed'), ('employee', 'needs_human'), ('approval', 'rejected')]:
            with self.subTest(kind=kind, condition=condition):
                graph['positions'][1]['kind'] = kind
                graph['edges'][1:] = [{'from': 'second', 'to': 'complete-here', 'when': condition}]
                with self.assertRaisesRegex(ContractError, '仅适用于完成结果或审批通过'):
                    normalize_pipeline_definition(graph)

    def card(self, action, identifier=None, **fields):
        from runteams_core.pipelines.pipeline_card_actions import command
        if identifier is None:
            identifier = work.create(self.core, self.command)['workflow']['id']
        with self.core.repository.connect() as connection:
            frozen = json.loads(connection.execute('SELECT snapshot_json FROM workflow_runs WHERE id=?', (identifier,)).fetchone()[0])
        data = {'operation_id': str(uuid.uuid4()), 'reference': self.reference, 'workflow_id': identifier,
                'expected_visit': frozen['pipeline_visit'], 'action': action, **fields}
        return command(self.core, data), data

    def test_pause_prevents_claim_and_receipt_replay_does_not_pause_again(self):
        from runteams_core.pipelines.pipeline_card_actions import command
        out, data = self.card('pause'); identifier = out['workflow']['id']
        self.assertEqual(out['workflow']['state'], 'paused')
        self.assertIsNone(self.core.claim_workflow(identifier))
        self.card('resume', identifier)
        replay = command(self.core, data)
        self.assertEqual(replay['workflow']['state'], 'ready')
        self.assertEqual(replay['receipt']['action'], 'pause')

    def test_resume_rejects_a_pause_without_a_task_pause_record(self):
        from runteams_core.application.http import local_employee_http
        from runteams_core.employees.employee_chat_work import detail

        for pipeline in (True, False):
            with self.subTest(pipeline=pipeline):
                identifier = work.create(self.core, {**self.command, 'operation_id':str(uuid.uuid4())})['workflow']['id']
                with self.core.repository.connect() as connection:
                    row = connection.execute('SELECT * FROM workflow_runs WHERE id=?', (identifier,)).fetchone()
                    frozen = json.loads(row['snapshot_json'])
                    if not pipeline:
                        frozen.pop('pipeline_work')
                        frozen.pop('pipeline_visit')
                    connection.execute("UPDATE workflow_runs SET state='paused',snapshot_json=? WHERE id=?",
                                       (json.dumps(frozen), identifier))
                    connection.execute("UPDATE tasks SET state='paused' WHERE id=?", (row['task_id'],))
                identity = {'reference': self.reference if pipeline else frozen['employee_reference'],
                            'visit': frozen.get('pipeline_visit'), 'attempt': None, 'revision': None}
                route = f'/api/device/work/workflows/{identifier}/resume'
                self.assertIsNone(detail(self.core, identifier, read_documents=lambda *_: [])['task_control_action'])
                with patch.object(self.runtime, 'schedule_employee_work') as schedule:
                    with self.assertRaisesRegex(ContractError, '请先核对原任务的执行记录'):
                        local_employee_http.dispatch(self.runtime, 'POST', route, identity)
                    schedule.assert_not_called()
                self.assertIsNone(self.core.claim_workflow(identifier))
                frozen['task_pause'] = {'settling': False, 'previous_state': 'ready'}
                with self.core.repository.connect() as connection:
                    connection.execute('UPDATE workflow_runs SET snapshot_json=? WHERE id=?', (json.dumps(frozen), identifier))
                self.assertEqual(detail(self.core, identifier, read_documents=lambda *_: [])['task_control_action'], 'resume')
                with patch.object(self.runtime, 'schedule_employee_work') as schedule:
                    result = local_employee_http.dispatch(self.runtime, 'POST', route, identity)
                    self.assertEqual(result['state'], 'ready')
                    schedule.assert_called_once_with([{'workflow_id': identifier}])

    def test_editor_preserves_manual_pause_and_queued_edit_gets_five_seconds(self):
        out, _ = self.card('pause'); identifier = out['workflow']['id']
        self.card('edit', identifier, title='Changed', expected_title='Title-only fixture', resume_after_edit=False)
        self.assertIsNone(self.core.claim_workflow(identifier))
        out, _ = self.card('edit', identifier, title='Changed again', expected_title='Changed', resume_after_edit=True)
        self.assertEqual(out['workflow']['state'], 'ready')
        self.assertIsNone(self.core.claim_workflow(identifier), 'editing must not start work before the grace period')
        with self.core.repository.connect() as connection:
            row = connection.execute('SELECT title,payload_json FROM tasks').fetchone()
            self.assertEqual(row['title'], 'Changed again')
            self.assertEqual(json.loads(row['payload_json'])['objective'], 'Changed again')

    def test_edit_rejects_claim_races_and_stale_titles_without_losing_saved_title(self):
        from runteams_core.foundation.contracts import ContractError
        identifier = work.create(self.core, self.command)['workflow']['id']
        with self.assertRaisesRegex(ContractError, '已被修改'):
            self.card('edit', identifier, title='Stale overwrite', expected_title='Old', resume_after_edit=False)
        self.assertEqual(self.core.claim_workflow(identifier), identifier)
        with self.assertRaisesRegex(ContractError, '已经开始'):
            self.card('edit', identifier, title='Too late', expected_title='Title-only fixture', resume_after_edit=False)

    def test_trash_retains_rows_and_restore_never_claims_automatically(self):
        from runteams_core.pipelines.pipeline_card_actions import trash_catalog
        out, _ = self.card('trash'); identifier = out['workflow']['id']
        self.assertTrue(out['workflow']['trashed_at'])
        items = trash_catalog(self.core)
        self.assertEqual(items[0]['id'], identifier)
        self.assertFalse(items[0]['can_delete'])
        out, _ = self.card('restore', identifier)
        self.assertEqual(out['workflow']['state'], 'paused')
        self.assertIsNone(out['workflow']['trashed_at'])
        self.assertEqual(trash_catalog(self.core), [])
        self.assertIsNone(self.core.claim_workflow(identifier))
        self.card('resume', identifier)
        self.assertEqual(self.core.claim_workflow(identifier), identifier)

    def test_restore_completed_stays_completed_and_sent_work_requires_review(self):
        out, _ = self.card('trash'); identifier = out['workflow']['id']
        with self.core.repository.connect() as connection:
            connection.execute("UPDATE workflow_runs SET state='completed' WHERE id=?", (identifier,))
        out, _ = self.card('restore', identifier)
        self.assertEqual(out['workflow']['state'], 'completed')
        self.card('trash', identifier)
        with self.core.repository.connect() as connection:
            row = connection.execute('SELECT snapshot_json FROM workflow_runs WHERE id=?', (identifier,)).fetchone()
            frozen = json.loads(row[0]); frozen['send_admitted'] = True
            connection.execute("UPDATE workflow_runs SET state='paused',snapshot_json=? WHERE id=?", (json.dumps(frozen), identifier))
        self.card('restore', identifier)
        out, _ = self.card('resume', identifier)
        self.assertEqual(out['workflow']['state'], 'interrupted')
        self.assertIsNone(self.core.claim_workflow(identifier))

    def test_discarded_task_stays_in_its_terminal_column_after_trash_restore(self):
        from runteams_core.pipelines.source_pipeline_workspace import task_list_state

        self.state['bundle']['asset']['pipeline']['states'].append({'key': 'drop', 'kind': 'dropped', 'name': '丢弃'})
        result = work.create(self.core, {**self.command, 'start_column_key': 'drop'})
        identifier = result['workflow']['id']
        self.assertEqual(result['workflow']['state'], 'canceled')
        self.card('trash', identifier)
        restored, _ = self.card('restore', identifier)
        self.assertEqual(restored['workflow']['state'], 'canceled')
        self.assertFalse(restored['workflow']['card_actions']['resume'])
        self.assertIsNone(self.core.claim_workflow(identifier))
        with self.core.repository.connect() as connection:
            row = flow._row(connection, identifier)
            self.assertEqual(row['cursor_key'], 'drop')
            self.assertIsNone(task_list_state(row, json.loads(row['snapshot_json']), 'running', {'second'}, False, None))

    def test_card_operations_validate_ownership_replay_and_global_pause(self):
        from runteams_core.foundation.contracts import ContractError
        from runteams_core.pipelines.pipeline_card_actions import command
        out, data = self.card('pause'); identifier = out['workflow']['id']
        self.state['status'] = 'paused'
        with self.assertRaisesRegex(ContractError, '启动智能体团队'):
            self.card('resume', identifier)
        with self.assertRaises(PermissionError):
            command(self.core, {**data, 'reference': {**self.reference, 'source_id': 'b'*64}})
        with self.assertRaisesRegex(ContractError, '其他内容'):
            command(self.core, {**data, 'action': 'resume'})
        missing = command(self.core, {**data, 'operation_id': str(uuid.uuid4()), 'action': 'resume'}, read_only=True)
        self.assertEqual(missing['status'], 'unknown')
        self.assertEqual(self.executed, [])

    def test_pipeline_stop_cannot_be_submitted_via_card_generic_api_or_mobile(self):
        from runteams_core.application.http.local_employee_http import dispatch as employee_dispatch
        from runteams_core.work.mobile_device import _apply

        identifier = work.create(self.core, self.command)['workflow']['id']
        self.assertEqual(self.core.claim_workflow(identifier), identifier)
        with self.assertRaisesRegex(ContractError, '请选择有效的任务操作'):
            self.card('stop', identifier)
        with self.core.repository.connect() as connection:
            frozen = json.loads(flow._row(connection, identifier)['snapshot_json'])
        from runteams_core.pipelines.pipeline_card_actions import command
        with self.assertRaisesRegex(ContractError, '请选择有效的任务操作'):
            command(self.core, {'action': 'stop', 'operation_id': str(uuid.uuid4()), 'reference': self.reference,
                                'workflow_id': identifier, 'expected_visit': frozen['pipeline_visit']}, read_only=True)
        with self.assertRaisesRegex(ContractError, '已移除停止操作'):
            employee_dispatch(self.runtime, 'POST', f'/api/device/work/workflows/{identifier}/cancel', {})
        with self.assertRaisesRegex(ContractError, '提交格式无效'):
            _apply(self.runtime, self.core, str(uuid.uuid4()), {'kind': 'stop', 'workflow': str(identifier), 'target': '1'}, True)
        self.assertFalse(self.core._cancel_event(identifier).is_set())
        with self.core.repository.connect() as connection:
            self.assertEqual(flow._row(connection, identifier)['state'], 'running')

    def test_continuing_a_guarded_task_keeps_its_history_and_a_new_bounded_segment(self):
        from runteams_core.pipelines.pipeline_card_actions import capabilities, command
        identifier = work.create(self.core, self.command)['workflow']['id']
        stream = 'workflow_run:' + str(identifier)

        def record_visit():
            self.core.repository.event(stream, 'workflow.approval_decided', {'decision': 'approved'})

        with patch.object(control.workflow_policy, 'MAX_VISITS', 2), \
                patch.object(control, 'bundle_for_work', return_value=self.state['bundle']):
            record_visit()
            record_visit()
            self.assertEqual(self.core.claim_workflow(identifier), identifier)
            self.assertIsNone(control.begin_execution(self.core, identifier))
            with self.core.repository.connect() as connection:
                row = flow._row(connection, identifier)
                original = json.loads(row['snapshot_json'])
                self.assertEqual(row['state'], 'blocked')
                self.assertTrue(capabilities(row, original, connection=connection)['resume'])
                self.assertFalse(capabilities(row, original, [identifier], connection=connection)['resume'])
            wake = Mock()
            self.runtime.activate_employee_host = wake
            request = {'operation_id': str(uuid.uuid4()), 'reference': self.reference,
                       'workflow_id': identifier, 'expected_visit': original['pipeline_visit'], 'action': 'resume'}
            out = dispatch(self.runtime, 'POST', '/api/device/work/source-pipelines/card', request)
            self.assertEqual(out['workflow']['state'], 'ready')
            wake.assert_called_once()
            self.assertEqual(command(self.core, request)['receipt'], out['receipt'])
            with self.assertRaises(ContractError):
                command(self.core, {**request, 'operation_id': str(uuid.uuid4())})
            with self.core.repository.connect() as connection:
                row = flow._row(connection, identifier)
                self.assertEqual(json.loads(row['snapshot_json']), original)
                self.assertEqual(row['cursor_key'], original['pipeline_work']['position_key'])
                self.assertEqual(connection.execute('SELECT COUNT(*) FROM tasks').fetchone()[0], 1)
            for _ in range(2):
                self.assertEqual(self.core.claim_workflow(identifier), identifier)
                token = control.begin_execution(self.core, identifier)
                self.assertIsNotNone(token)
                record_visit()
                control.end_execution(self.core, identifier, token)
                with self.core.repository.connect() as connection:
                    row = flow._row(connection, identifier)
                    flow._save(self.core, connection, row, json.loads(row['snapshot_json']), 'ready')
            self.assertEqual(self.core.claim_workflow(identifier), identifier)
            self.assertIsNone(control.begin_execution(self.core, identifier))
            self.assertEqual(self.core._workflow_visit_count(identifier), 4)
            kinds = [event['type'] for event in self.core.repository.events(stream)]
            self.assertEqual(kinds.count('workflow.resumed_after_visit_limit'), 1)
            self.assertEqual(kinds.count('workflow.loop_guarded'), 2)

    def test_a_previous_guard_does_not_make_current_unrelated_blockage_resumable(self):
        from runteams_core.pipelines.pipeline_card_actions import capabilities
        identifier = work.create(self.core, self.command)['workflow']['id']
        stream = 'workflow_run:' + str(identifier)
        with self.core.repository.connect() as connection:
            row = flow._row(connection, identifier)
            frozen = json.loads(row['snapshot_json'])
            flow._save(self.core, connection, row, frozen, 'blocked')
            self.core.repository.event(stream, 'workflow.loop_guarded', {'limit': 50}, connection=connection)
            row = flow._row(connection, identifier)
            self.assertTrue(capabilities(row, frozen, connection=connection)['resume'])
            self.core.repository.event(stream, 'workflow.claimed', {}, connection=connection)
            self.core.repository.event(stream, 'workflow.blocked', {'reason': 'Missing input'}, connection=connection)
            self.assertFalse(capabilities(row, frozen, connection=connection)['resume'])

    def test_worker_waits_for_grace_period_and_then_claims_once(self):
        from datetime import datetime, timedelta, timezone
        identifier = work.create(self.core, self.command)['workflow']['id']
        before = datetime(2026, 1, 1, tzinfo=timezone.utc)
        due = before + timedelta(seconds=2)
        with self.core.repository.connect() as connection:
            connection.execute('UPDATE workflow_runs SET available_at=? WHERE id=?', (due.isoformat(), identifier))
        clock = Mock(wraps=datetime)
        clock.now.return_value = before
        def reach_deadline(delay):
            self.assertEqual(delay, 2)
            clock.now.return_value = due
        event = Mock()
        event.wait.side_effect = reach_deadline
        with patch('runteams_core.work.work_ledger.datetime', clock), \
             patch('runteams_core.application.local_runtime.datetime', clock), \
             patch.object(self.core, '_cancel_event', return_value=event):
            self.assertIsNone(self.core.claim_workflow(identifier))
            self.runtime.activate_employee_host()
            self.assertTrue(self.done.wait(10))
            for thread in list(self.runtime.employee_jobs.values()): thread.join(10)
        event.wait.assert_called_once_with(2)
        self.assertEqual(len(self.executed), 1)

    def test_deadline_passes_between_failed_claim_and_worker_read(self):
        from datetime import datetime, timedelta, timezone
        identifier = work.create(self.core, self.command)['workflow']['id']
        def set_due(value):
            with self.core.repository.connect() as connection:
                connection.execute('UPDATE workflow_runs SET available_at=? WHERE id=?',
                                   (value.isoformat(), identifier))
        set_due(datetime.now(timezone.utc) + timedelta(minutes=1))
        claim = self.core.claim_workflow
        attempts = []
        def cross_deadline(value):
            result = claim(value)
            attempts.append(result)
            if len(attempts) == 1:
                set_due(datetime.now(timezone.utc) - timedelta(seconds=1))
            return result
        with patch.object(self.core, 'claim_workflow', side_effect=cross_deadline):
            self.runtime.activate_employee_host()
            self.assertTrue(self.done.wait(5))
            for thread in list(self.runtime.employee_jobs.values()):
                thread.join(5)
        self.assertIsNone(attempts[0])
        self.assertEqual(len(self.executed), 1)

    def test_card_recovery_breadcrumb_is_registered_with_owned_work_ui_state(self):
        from runteams_core.work import work_ui_state
        operation = str(uuid.uuid4()); key = 'pipeline-card:fixture:7'
        with patch.object(work_ui_state, 'owner', return_value={'fixture': 'owner'}):
            reply = work_ui_state.save({'key': key, 'value': json.dumps({'pending': self.command}),
                                        'operation_id': operation, 'expected_revision': 0})
            self.assertEqual(reply['revision'], 1)
            row = work_ui_state.read()['items'][key]
            self.assertEqual(json.loads(row['value'])['pending']['operation_id'], self.command['operation_id'])

"""Task feedback follows the options or free-text input requested for the visit."""
from contextlib import ExitStack
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
import uuid

from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import source_pipeline_flow as flow
from runteams_core.storage import device_data
from runteams_core.storage.repository import Repository, utc_now
from runteams_core.work.device_work import DeviceWorkStorage
from runteams_core.work.work_parameters import WorkParameters


DECISIONS = {'question': '怎么继续验收？', 'options': [
    {'label': '已解锁，继续验收', 'description': '在已连接设备上重试。', 'recommended': True, 'input_mode': 'none'},
    {'label': '汇总现有结果', 'input_mode': 'none'},
]}
UNTYPED_QUESTION = {'question': '怎么继续验收？', 'options': [
    {'label': '已解锁，继续验收', 'description': '在已连接设备上重试。', 'recommended': True},
    {'label': '汇总现有结果'},
]}


class PipelineReturnHandoffTests(TestCase):
    def test_rejoining_review_keeps_revised_scope_and_future_rollbacks_still_trim(self):
        definition = {'parameters': [
            {'key': 'scope', 'source': 'employee', 'display': 'handoff',
             'writers': ['plan'], 'visible_to': ['check', 'review']},
            {'key': 'results', 'source': 'employee', 'display': 'handoff',
             'writers': ['check'], 'visible_to': ['review']},
            {'key': 'feedback', 'source': 'employee', 'display': 'handoff',
             'writers': ['review'], 'visible_to': ['plan', 'check']},
        ]}
        visits = [
            ('plan', 'check', {'scope': {'V001': 'original'}}),
            ('check', 'review', {'results': {'V001': 'original'}}),
            ('review', 'plan', {'feedback': 'Replan'}),
            ('plan', 'check', {'scope': {'V001': 'revised', 'V002': 'new'}}),
            ('check', 'review', {'results': {'V001': 'revised', 'V002': 'new'}}),
            ('review', 'publish', {'feedback': 'Review complete'}),
            ('publish', 'check', {}),
        ]
        connection = sqlite3.connect(':memory:')
        self.addCleanup(connection.close)
        connection.row_factory = sqlite3.Row
        connection.execute('CREATE TABLE employee_runs (id, position_key, state, output_json)')
        history, lineage = [], []
        for identifier, (position, target, output) in enumerate(visits, 1):
            result = {'status': 'completed', 'output': output}
            connection.execute('INSERT INTO employee_runs VALUES (?,?,?,?)',
                               (identifier, position, result['status'], json.dumps(result)))
            visit = {'employee_run_id': identifier, 'pipeline_lineage': lineage, 'pipeline_history': history,
                     'pipeline_work': {'position_key': position, 'asset': {'pipeline': definition}}}
            flow._lineage(connection, visit, target, identifier, result)
            history, lineage = flow.archive(visit), visit['pipeline_lineage']
            values = WorkParameters._collect_team_parameter_values(definition, {}, flow._runs(connection, visit))
            if identifier == 3:
                self.assertEqual(lineage, [3])
                self.assertEqual(values, {'feedback': 'Replan'})
            if identifier == 5:
                self.assertEqual(lineage, [4, 5])
                self.assertEqual(values, {'scope': visits[3][2]['scope'], 'results': output['results']})
            if identifier == 7:
                self.assertEqual(lineage, [4])
                self.assertEqual(values, {'scope': visits[3][2]['scope']})


class PipelineFeedbackTests(TestCase):
    def test_prepared_work_directory_belongs_only_to_the_unstarted_task(self):
        from contextlib import contextmanager, nullcontext

        from runteams_core.conversations import conversation_folders as folders
        from runteams_core.storage import product_store

        with TemporaryDirectory() as root:
            path = Path(root) / '工作区'
            path.mkdir()
            item = {'id': 7, 'kind': 'general', 'messages': [],
                    'context': {'employee_work': {'workflow_id': 9, 'task_id': 12}}}
            records = {'chats': {}, 'defaults': {'existing': {'path': root}}}

            @contextmanager
            def stored(_scope=None):
                yield records

            with (patch.object(product_store, 'chat_lock', return_value=nullcontext()),
                  patch.object(folders, 'session', return_value=item),
                  patch.object(folders, 'records', stored),
                  patch.object(device_data, 'epoch', return_value='prepared-chat'),
                  patch.object(device_data, 'identity', return_value='test-device')):
                for value in ('relative', str(path / 'missing')):
                    with self.subTest(value=value), self.assertRaises(folders.InvalidWorkDirectory):
                        folders.bind_prepared_task_directory(7, value, 9, 12, 'original-operation')
                with self.assertRaises(PermissionError):
                    folders.bind_prepared_task_directory(7, str(path), 10, 12, 'original-operation')
                self.assertEqual(records['chats'], {})
                choice = folders.bind_prepared_task_directory(7, str(path), 9, 12, 'original-operation')
                self.assertEqual(choice, folders.prepared_task_directory(7, str(path), 'original-operation'))
                self.assertEqual(choice, folders.bind_prepared_task_directory(7, str(path), 9, 12, 'original-operation'))
                self.assertEqual(folders.inherit(7, choice), str(path.resolve()))
                self.assertEqual(folders.runtime(7, root), str(path.resolve()))
                item['messages'] = [{'role': 'user'}]
                with self.assertRaises(PermissionError):
                    folders.bind_prepared_task_directory(7, root, 9, 12, 'different-operation')
                self.assertEqual(records, {'chats': {'prepared-chat': choice['choice']},
                                           'defaults': {'existing': {'path': root}}})

    def test_missing_selected_directory_blocks_and_accepts_replacement_before_account_check(self):
        from contextlib import contextmanager, nullcontext

        from runteams_core.agents import language_policy
        from runteams_core.conversations import conversation_folders as folders
        from runteams_core.employees import employee_chat_work, employee_work_contracts, source_employee_runtime
        from runteams_core.storage import product_store

        with TemporaryDirectory() as root:
            folder = Path(root) / 'original'
            folder.mkdir()
            replacement = Path(root) / 'replacement'
            replacement.mkdir()
            old = {'id': 'selected', 'path': str(folder), 'custom': True, 'sealed': False}
            records = {'chats': {}, 'defaults': {'employee': old}}
            package = {'reference': {}}
            snapshot = {**self.snapshot, 'package': package, 'configuration': None}
            snapshot.pop('pipeline_waiting')

            @contextmanager
            def stored(_scope=None):
                yield records

            with self.repo.connect() as connection:
                row = flow._row(connection, self.identifier)
                flow._save(self.core, connection, row, snapshot, 'running')
            item = {'id': 7, 'kind': 'general', 'messages': [],
                    'context': {'employee_work': {'workflow_id': self.identifier, 'task_id': row['task_id']},
                                'local_employee_package': package, 'pipeline_work': snapshot['pipeline_work']}}
            self.core.chat_executor = lambda *_: self.fail('prepare must stop before sending')
            with (patch.object(folders, 'session', return_value=item),
                  patch.object(folders, 'records', stored),
                  patch.object(folders, 'context_key', return_value='employee'),
                  patch.object(device_data, 'epoch', return_value='prepared-chat'),
                  patch.object(product_store, 'chat_lock', return_value=nullcontext()),
                  patch.object(product_store, 'get_chat', return_value=item),
                  patch.object(employee_work_contracts, 'verify_frozen'),
                  patch.object(source_employee_runtime, 'validate'),
                  patch.object(employee_chat_work, '_prepare_chat', return_value=7),
                  patch.object(language_policy, 'snapshot', return_value={})):
                folders.pipeline_directory(7, bind=True)
                self.assertEqual(folders.runtime(7, root), str(folder))
                folder.rmdir()
                with self.assertRaises(employee_work_contracts.WorkPreparationRequired) as error:
                    employee_chat_work._execute(self.core, self.identifier, snapshot)
                self.assertEqual(error.exception.reason, 'workspace_required')
                blocked = self.read()['snapshot']
                self.assertEqual(blocked['pipeline_setup_required']['reason'], 'workspace_required')
                with self.repo.connect() as connection:
                    row = flow._row(connection, self.identifier)
                    flow._save(self.core, connection, row, blocked, 'blocked')
                command = self.request('recover', workspace_directory=str(replacement))
                receipt = flow.command(self.core, command)
                self.assertEqual(flow.command(self.core, command), receipt)
                ready = self.read()
                self.assertEqual(ready['state'], 'ready')
                self.assertNotIn('pipeline_setup_required', ready['snapshot'])
                self.assertEqual(folders.inherit(7, ready['snapshot']['work_folder']), str(replacement.resolve()))
                self.assertEqual(records['defaults']['employee'], old)

    def test_next_step_names_the_action_and_drives_the_list_status(self):
        from runteams_core.pipelines.pipeline_next_step import next_step, task_indicator_state

        stage = {'reference': {'source_id': 'a', 'pipeline_source': 'b'}, 'position_key': 'review'}
        waiting = {'pipeline_work': stage,
                   'pipeline_waiting': {'kind': 'result', 'result': {'status': 'needs_human'}}}
        recovery = {'pipeline_work': stage, 'send_admitted': True, 'work_chat_id': 1,
                    'employee_run_id': 2, 'pipeline_visit': 1}
        unresolved = {**recovery, 'work_chat_id': None, 'pipeline_unresolved': True}
        held = {'pipeline_work': stage, 'pipeline_pause': {'previous_state': 'ready'}}
        cases = (
            ('ready', waiting, 'running', None, 'ready'),
            ('running', waiting, 'running', None, 'running'),
            ('needs_human', waiting, 'running', 'answer', 'attention'),
            ('blocked', waiting, 'paused', None, 'blocked'),
            ('interrupted', recovery, 'running', 'continue', 'attention'),
            ('needs_human', recovery, 'running', 'continue', 'attention'),
            ('failed', unresolved, 'running', 'confirm_retry', 'attention'),
            ('blocked', {'pipeline_work': stage, 'pipeline_visit': 1}, 'running', None, 'blocked'),
            ('paused', held, 'paused', 'resume_team', None),
            ('completed', recovery, 'running', None, None),
            ('canceled', recovery, 'running', None, None),
        )
        for state, frozen, status, step, indicator in cases:
            runtime = {'status': status, 'bundle': {'roles': {'review': {}}}}
            row = {'id': 1, 'state': state, 'cursor_key': 'review'}
            with (self.subTest(state=state, step=step), patch.object(flow.control, 'read', return_value=runtime),
                  patch.object(flow, 'launch_failure', return_value=None)):
                self.assertEqual(next_step(None, row, frozen, check_restore_barrier=False), step)
                self.assertEqual(task_indicator_state(None, row, frozen, check_restore_barrier=False), indicator)

    def setUp(self):
        stack = ExitStack()
        self.addCleanup(stack.close)
        root = Path(stack.enter_context(TemporaryDirectory()))
        scope = {'storage_kind': 'local', 'library_id': 'feedback-test', 'storage_namespace': 'feedback-test'}
        for name, value in [('root', root), ('identity', scope), ('personal', True), ('check', None)]:
            stack.enter_context(patch.object(device_data, name, return_value=value))
        storage = DeviceWorkStorage()
        storage.initialize()
        self.repo = Repository(storage.path, storage=storage)
        self.core = SimpleNamespace(repository=self.repo, _actor=lambda: None)
        self.ref = {'pipeline': 'example'}
        self.snapshot = {'pipeline_work': {'reference': self.ref, 'position_key': 'test'}, 'employee_reference': {},
                         'pipeline_visit': 4, 'pipeline_waiting': {'kind': 'result', 'position_key': 'test',
                         'source_run_id': 5, 'result': {'status': 'blocked', 'output': {}}}}
        with self.repo.connect() as connection:
            now = utc_now()
            task = connection.execute("INSERT INTO tasks(employee_reference,title,payload_json,state,created_at,updated_at)"
                                      " VALUES('{}','验收','{}','blocked',?,?)", (now, now)).lastrowid
            self.identifier = connection.execute("INSERT INTO workflow_runs(task_id,state,cursor_key,snapshot_json,created_at,updated_at)"
                                                 " VALUES(?,'blocked','test',?,?,?)",
                                                 (task, json.dumps(self.snapshot), now, now)).lastrowid
        stack.enter_context(patch.object(flow.pipeline_references, 'checked_reference', side_effect=lambda value: value))
        stack.enter_context(patch.object(flow.control, 'read', return_value={'status': 'running'}))
        stack.enter_context(patch.object(flow.control, 'settle_pause'))
        stack.enter_context(patch.object(flow.work, 'work', side_effect=lambda *_: self.read()))
        stack.enter_context(patch.object(flow, '_move', side_effect=self.move))

    @staticmethod
    def move(core, connection, row, frozen, position, result, run_id, *, task_update=None):
        if task_update:
            frozen.update(task_update)
        frozen['pipeline_visit'] += 1
        flow._save(core, connection, row, frozen, 'ready', position)

    def read(self):
        with self.repo.read_snapshot() as connection:
            row = flow._row(connection, self.identifier)
            return {'state': row['state'], 'snapshot': json.loads(row['snapshot_json'])}

    def request(self, action, **fields):
        return {'workflow_id': self.identifier, 'operation_id': str(uuid.uuid4()), 'reference': self.ref,
                'expected_visit': 4, 'action': action, **fields}

    def test_add_choices_to_original_wait_without_resuming(self):
        command = self.request('suggest_responses', human_request=DECISIONS)
        result = flow.command(self.core, command)
        self.assertEqual(result, flow.command(self.core, command))
        state = self.read()
        self.assertEqual(state['state'], 'blocked')
        wait = state['snapshot']['pipeline_waiting']
        self.assertEqual(flow.human_request(wait), DECISIONS)
        self.assertEqual(wait['result'], self.snapshot['pipeline_waiting']['result'])
        with self.assertRaises(ContractError):
            flow.command(self.core, self.request('suggest_responses', human_request=DECISIONS))

    def test_select_and_continue_only_accepts_a_current_offered_choice(self):
        from runteams_core.pipelines.source_pipeline_operations import dispatch

        flow.command(self.core, self.request('suggest_responses', human_request=DECISIONS))
        stale = self.request('respond', response='', choice='其他选项')
        response, status = dispatch(self.core, 'flow', stale)
        self.assertEqual((status, response['code']), (409, 'workflow_feedback_option_stale'))
        self.assertEqual(self.read()['snapshot']['pipeline_visit'], 4)
        operation, status = dispatch(self.core, 'flow-operation', stale)
        self.assertEqual((status, operation['status']), (200, 'unknown'))
        command = self.request('respond', response='', choice='已解锁，继续验收')
        self.assertEqual(flow.command(self.core, command), flow.command(self.core, command))
        self.assertEqual(self.read()['snapshot']['pipeline_response'], '选择：已解锁，继续验收')
        self.assertEqual(self.read()['snapshot']['pipeline_visit'], 5)

    def test_stale_visit_reports_conflict_and_keeps_the_original_receipt(self):
        from runteams_core.pipelines.source_pipeline_operations import dispatch

        original = self.request('respond', response='已经补齐。')
        receipt = flow.command(self.core, original)
        stale = self.request('respond', response='再次补齐。')
        response, status = dispatch(self.core, 'flow', stale)
        self.assertEqual(status, 409)
        self.assertEqual(response['code'], 'workflow_visit_changed')
        self.assertEqual(self.read()['snapshot']['pipeline_visit'], 5)
        saved, status = dispatch(self.core, 'flow-operation', original)
        self.assertEqual(status, 200)
        self.assertEqual(saved, receipt)

    def test_stale_approval_on_a_closed_task_reports_a_conflict_even_in_the_same_visit(self):
        from runteams_core.pipelines.source_pipeline_operations import dispatch

        for state in ('completed', 'canceled'):
            with self.subTest(state=state):
                with self.repo.connect() as connection:
                    connection.execute('UPDATE workflow_runs SET state=? WHERE id=?', (state, self.identifier))
                stale = self.request('decide', decision='rejected', note='')
                response, status = dispatch(self.core, 'flow', stale)
                self.assertEqual((status, response['code']), (409, 'workflow_visit_changed'))
                self.assertEqual(self.read()['state'], state)
                receipt, status = dispatch(self.core, 'flow-operation', stale)
                self.assertEqual((status, receipt['status']), (200, 'unknown'))

    def test_custom_reply_keeps_the_existing_contract(self):
        with self.assertRaises(ContractError):
            flow.command(self.core, self.request('respond', response='   '))
        flow.command(self.core, self.request('respond', response='等下一台测试设备。'))
        self.assertEqual(self.read()['snapshot']['pipeline_response'], '等下一台测试设备。')

    def launch_failure(self, **overrides):
        snapshot = {key: value for key, value in self.snapshot.items() if key != 'pipeline_waiting'}
        snapshot.update(overrides)
        with self.repo.connect() as connection:
            connection.execute("UPDATE workflow_runs SET state='needs_human',snapshot_json=? WHERE id=?",
                               (json.dumps(snapshot), self.identifier))
            stream = 'workflow_run:' + str(self.identifier)
            self.repo.event(stream, 'workflow.claimed', {'from_state': 'ready'}, connection=connection)
            self.repo.event(stream, 'workflow.needs_human', {'position_key': 'test', 'reason': '启动检查未通过'},
                            connection=connection)

    def test_launch_retry_requeues_the_same_visit_once(self):
        self.launch_failure()
        command = self.request('retry', verified=False)
        with patch.object(flow.control, 'read', return_value={'status': 'running', 'bundle': {'roles': {'test': {}}}}):
            first = flow.command(self.core, command)
            self.assertEqual(first, flow.command(self.core, command))
            with self.assertRaises(ContractError):
                flow.command(self.core, self.request('retry', verified=False))
        self.assertEqual(self.read()['state'], 'ready')
        self.assertEqual(self.read()['snapshot']['pipeline_visit'], 4)
        self.assertEqual(sum(event['type'] == 'workflow.launch_retried'
                             for event in self.repo.events('workflow_run:' + str(self.identifier))), 1)

    def test_launch_retry_does_not_admit_a_sent_execution(self):
        self.launch_failure(send_admitted=True)
        with patch.object(flow.control, 'read', return_value={'status': 'running', 'bundle': {'roles': {'test': {}}}}):
            with self.assertRaises(ContractError):
                flow.command(self.core, self.request('retry', verified=False))
        self.assertEqual(self.read()['state'], 'needs_human')

    def test_phone_launch_failure_stays_an_exception_and_can_retry(self):
        from runteams_core.employees.employee_work_contracts import SCHEMA
        from runteams_core.work import mobile_task_control, mobile_task_view

        self.launch_failure(schema=SCHEMA)
        operation = str(uuid.uuid4())
        runtime = {'status': 'running', 'bundle': {'roles': {'test': {}}}}
        with (patch.object(flow.control, 'read', return_value=runtime),
              patch.object(mobile_task_control.source_pipeline_trash, 'check_available')):
            with self.repo.read_snapshot() as connection:
                row = flow._row(connection, self.identifier)
                frozen = json.loads(row['snapshot_json'])
                fields = mobile_task_view.card_fields(connection, row, frozen)
                controls = mobile_task_control.projection(connection, row, frozen)
            self.assertEqual(fields['list_state'], 'attention')
            self.assertTrue(fields['launch_failed'])
            token = controls['token']
            self.assertTrue(token.startswith('4:launch:'))
            self.assertNotIn('recheck', controls)
            resume = mobile_task_control.continue_execution
            with self.assertRaises(ContractError):
                resume(self.core, operation, self.identifier, token.replace(':launch:', ':recheck:'), ())
            with self.assertRaises(ContractError):
                resume(self.core, operation, self.identifier, token, (self.identifier,))
            receipt = resume(self.core, operation, self.identifier, token, ())
            self.assertEqual(receipt, resume(self.core, operation, self.identifier, token, ()))
            with self.assertRaises(ContractError):
                resume(self.core, str(uuid.uuid4()), self.identifier, token, ())
        self.assertEqual(self.read()['state'], 'ready')

    def test_rechecking_a_resolved_blocker_preserves_the_report_and_original_chat(self):
        self.check_blocker_recheck()

    def test_rechecking_with_new_instructions_keeps_the_updated_scope_after_handoff(self):
        self.check_blocker_recheck('跳过真机扫码，继续用模拟器完成其余工作。')

    def test_confirm_without_instructions_resumes_only_the_saved_shortfall(self):
        self.check_blocker_recheck(quota=True)

    def check_blocker_recheck(self, instruction='', *, quota=False):
        from runteams_core.employees import employee_work_contracts
        from runteams_core.storage import product_store
        from runteams_core.work import mobile_task_control

        report = {'id': 8, 'revision': 3}
        blocker = {'status': 'blocked', 'summary': '没有可用真机。', 'issues': ['相机权限尚未验证。']}
        submission = {'result': blocker, 'reports': [report], 'receipt': {'visit': 4, 'employee_run_id': 12}}
        frozen = {k: v for k, v in self.snapshot.items() if k != 'pipeline_waiting'}
        frozen.update(schema=employee_work_contracts.SCHEMA, work_chat_id=17, employee_run_id=12, send_admitted=True, pipeline_applied_result=True,
                      pipeline_submission=submission, pipeline_blocker_review={'summary': '上一次核对结果'})
        if quota:
            frozen['pipeline_quota_remaining'] = {'b':2}
            blocker['output'] = {'items':[{'channel':'a','url':'https://example.org/one'}]}
        roles = {'test': {}}
        self.assertEqual(flow.retry_mode('blocked', 'test', frozen, roles), 'recheck')
        self.assertIsNone(flow.retry_mode('blocked', 'test', frozen, roles, active=True))
        self.assertIsNone(flow.retry_mode('blocked', 'other', frozen, roles))
        for key in ('pipeline_waiting', 'pipeline_handoff', 'pipeline_setup_required', 'pipeline_unresolved',
                    'pipeline_recovery_pending'):
            with self.subTest(key=key):
                self.assertIsNone(flow.retry_mode('blocked', 'test', {**frozen, key: {'active': True}}, roles))
        wrong_visit = {**frozen, 'pipeline_submission': {**submission, 'receipt': {'visit': 3, 'employee_run_id': 12}}}
        self.assertIsNone(flow.retry_mode('blocked', 'test', wrong_visit, roles))

        with self.repo.connect() as connection:
            connection.execute('UPDATE workflow_runs SET snapshot_json=? WHERE id=?',
                               (json.dumps(frozen), self.identifier))
        request = self.request('retry', verified=False, **({'response': instruction} if instruction else {}))
        with patch.object(flow.control, 'read', return_value={'status': 'paused', 'bundle': {'roles': roles}}):
            with self.assertRaises(ContractError):
                flow.command(self.core, request)
        self.assertEqual(self.read()['snapshot']['pipeline_visit'], 4)
        with (patch.object(flow.control, 'read', return_value={'status': 'running', 'bundle': {'roles': roles}}),
              patch.object(product_store, 'get_chat', return_value={'id': 17}),
              patch.object(employee_work_contracts, 'verify_prepared_session') as verify,
              patch.object(flow, '_review_execution') as review):
            with self.repo.read_snapshot() as connection:
                row = flow._row(connection, self.identifier)
                controls = mobile_task_control.projection(connection, row, frozen)
                self.assertTrue(controls['recheck'])
                self.assertNotIn('token', controls)
                from runteams_core.work import mobile_task_forms

                form = mobile_task_forms.project(connection, row, frozen)
                self.assertEqual(form['kind'], 'recheck')
                self.assertFalse(form['options'])
            with self.assertRaises(ContractError):
                flow.command(self.core, request, active_ids=(self.identifier,))
            receipt = flow.command(self.core, request)
            self.assertEqual(flow.command(self.core, request), receipt)
            self.assertEqual(flow.command(self.core, request, read_only=True), receipt)
            with self.assertRaises(flow.WorkflowVisitChanged):
                flow.command(self.core, self.request('retry', verified=False))
        verify.assert_called_once()
        review.assert_not_called()
        current = self.read()
        saved = current['snapshot']
        self.assertEqual(current['state'], 'ready')
        self.assertEqual((saved['work_chat_id'], saved['pipeline_visit']), (17, 5))
        self.assertNotIn('pipeline_submission', saved)
        self.assertNotIn('pipeline_applied_result', saved)
        self.assertNotIn('employee_run_id', saved)
        self.assertEqual(saved['pipeline_history'][-1]['snapshot']['pipeline_submission'], submission)
        self.assertEqual(flow._own_report_runs(saved), {12})
        if quota:
            self.assertNotIn('pipeline_blocker_review', saved)
            self.assertEqual(saved['pipeline_quota_remaining'], {'b':2})
            self.assertEqual(flow._quota_checkpoint(saved), blocker['output'])
            self.assertEqual(saved['employee_followup']['response'], '')
        else:
            self.assertEqual(saved['pipeline_blocker_review']['summary'], blocker['summary'])
        if instruction:
            self.assertEqual(saved['employee_followup']['response'], instruction)
            self.assertEqual(saved['pipeline_user_instruction'], instruction)
            graph = {'pipeline': {'positions': [
                {'key': 'test', 'kind': 'employee', 'name': 'Test', 'employee_ref': 'tester'},
                {'key': 'qa', 'kind': 'employee', 'name': 'QA', 'employee_ref': 'tester'}]},
                     'employees': [{'ref': 'tester'}]}
            downstream = {**saved, 'pipeline_work': {'position_key': 'qa', 'asset': graph},
                          'pipeline_history': flow.archive(saved), 'pipeline_input': {'objective': '原委托'}}
            downstream.pop('pipeline_user_instruction')
            self.assertIn(instruction, flow.stage_prompt(flow.stage_assignment(downstream)))
        elif not quota:
            self.assertIn('Verify whether the prerequisite', saved['employee_followup']['response'])
        self.assertEqual(saved['employee_followup']['operation_id'], request['operation_id'])
        self.assertEqual([e['type'] for e in self.repo.events('workflow_run:' + str(self.identifier))],
                         ['workflow.stage_continued'])

    def test_continue_after_transport_block_checks_once_and_queues_the_original_chat(self):
        from runteams_core.employees import employee_work_contracts
        from runteams_core.storage import product_store

        self.launch_failure(send_admitted=True, pipeline_unresolved=True, work_chat_id=17,
                            employee_run_id=12, pipeline_lineage=[5])
        request = self.request('continue')
        with (patch.object(flow.control, 'read', return_value={'status': 'running', 'bundle': {'roles': {'test': {}}}}),
              patch.object(flow, '_review_execution') as review,
              patch.object(product_store, 'get_chat', return_value={'id': 17}),
              patch.object(employee_work_contracts, 'verify_prepared_session')):
            receipt = flow.command(self.core, request)
            self.assertEqual(receipt, flow.command(self.core, request))
            self.assertEqual(receipt, flow.command(self.core, request, read_only=True))
            with self.assertRaises(flow.WorkflowVisitChanged):
                flow.command(self.core, self.request('continue'))
        review.assert_called_once_with(self.core, self.identifier, 4, record_unknown=False)
        current = self.read()
        self.assertEqual(current['state'], 'ready')
        frozen = current['snapshot']
        self.assertEqual((frozen['work_chat_id'], frozen['pipeline_visit'], frozen['pipeline_lineage']), (17, 5, [5]))
        self.assertEqual(frozen['employee_followup']['operation_id'], request['operation_id'])
        self.assertEqual(frozen['pipeline_history'][-1]['snapshot']['employee_run_id'], 12)
        self.assertNotIn('send_admitted', frozen)
        self.assertNotIn('employee_run_id', frozen)

    def test_phone_continuation_uses_current_task_and_reuses_the_desktop_receipt(self):
        from runteams_core.employees import employee_work_contracts
        from runteams_core.storage import product_store
        from runteams_core.work import mobile_task_control

        self.launch_failure(schema=employee_work_contracts.SCHEMA, send_admitted=True,
                            pipeline_unresolved=True, work_chat_id=17, employee_run_id=12)
        operation = str(uuid.uuid4())
        with (patch.object(flow.control, 'read', return_value={'status': 'running', 'bundle': {'roles': {'test': {}}}}),
              patch.object(flow, '_review_execution') as review,
              patch.object(product_store, 'get_chat', return_value={'id': 17}),
              patch.object(employee_work_contracts, 'verify_prepared_session'),
              patch.object(mobile_task_control.source_pipeline_trash, 'check_available')):
            with self.repo.read_snapshot() as connection:
                row = flow._row(connection, self.identifier)
                offer = mobile_task_control.projection(connection, row, json.loads(row['snapshot_json']))
            self.assertEqual(offer['action'], 'continue')
            token = offer['token']
            resume = mobile_task_control.continue_execution
            with self.assertRaises(ContractError):
                resume(self.core, operation, self.identifier, token + 'old', ())
            with self.assertRaises(ContractError):
                resume(self.core, operation, self.identifier, token, (self.identifier,))
            receipt = resume(self.core, operation, self.identifier, token, ())
            self.assertEqual(receipt, resume(self.core, operation, self.identifier, token, ()))
            with self.assertRaises(ContractError):
                resume(self.core, str(uuid.uuid4()), self.identifier, token, ())
        review.assert_called_once_with(self.core, self.identifier, 4, record_unknown=False)
        self.assertEqual(self.read()['state'], 'ready')

    def test_pipeline_followup_sends_under_the_original_work_authorization(self):
        from contextlib import closing, nullcontext
        from runteams_core.conversations import conversation_folders
        from runteams_core.employees import employee_chat_work, employee_context, employee_workspaces, source_employee_runtime
        from runteams_core.pipelines import pipeline_execution_activity
        from runteams_core.storage import product_store
        from runteams_core.work import task_inputs

        operation = str(uuid.uuid4())
        self.launch_failure(package={}, configuration=None, work_chat_id=17, pipeline_generation=1,
                            employee_followup={'operation_id': operation, 'action': 'continue_work', 'response': ''})
        with self.repo.connect() as connection:
            task_id = flow._row(connection, self.identifier)['task_id']
            connection.execute("UPDATE workflow_runs SET state='running' WHERE id=?", (self.identifier,))
            payload = {'objective': '完成只读复核', 'context': {'pipeline_stage': {}}}
            connection.execute('UPDATE tasks SET payload_json=? WHERE id=?', (json.dumps(payload), task_id))
        frozen = self.read()['snapshot']
        session = {'id': 17, 'context': {'local_employee_package': {},
            'employee_work': {'workflow_id': self.identifier, 'task_id': task_id},
            'pipeline_work': frozen['pipeline_work'], 'pipeline_generation': 1}}
        self.core.root = Path(self.repo.path).parent
        self.core._cancel_event = lambda _: None

        def executor(chat_id, prompt, _cancel, correlation_id):
            self.assertEqual(chat_id, 17)
            self.assertEqual(correlation_id, f'employee-work:{self.identifier}')
            self.assertIn('复核原任务', prompt)
            return 'completed', ''

        self.core.chat_executor = executor
        with ExitStack() as stack:
            chats = stack.enter_context(closing(sqlite3.connect(':memory:')))
            chats.execute('CREATE TABLE chats (id INTEGER PRIMARY KEY, context_json TEXT)')
            chats.execute("INSERT INTO chats VALUES (17,'{}')")
            for module, name, value in (
                (source_employee_runtime, 'validate', None), (device_data, 'connect', nullcontext(chats)),
                (product_store, 'get_chat', session), (employee_context, 'current', SimpleNamespace(prepare_work=lambda *_: None)),
                (employee_workspaces, 'workspace', self.core.root), (conversation_folders, 'runtime', self.core.root),
                (task_inputs, 'materialize', []), (flow, 'stage_assignment', {'assignment': '复核原任务'}),
                (flow, 'add_approval_history', None), (pipeline_execution_activity, 'capture', nullcontext()),
                (employee_chat_work, 'finish', 'completed'),
            ):
                stack.enter_context(patch.object(module, name, return_value=value))
            self.assertEqual(employee_chat_work._execute(self.core, self.identifier, frozen), 'completed')
        with self.repo.connect() as connection:
            run_id = self.read()['snapshot']['employee_run_id']
            order = json.loads(connection.execute('SELECT input_json FROM employee_runs WHERE id=?', (run_id,)).fetchone()[0])
        self.assertEqual(order['followup']['operation_id'], operation)

    def test_continue_does_not_send_again_when_the_check_recovers_a_result(self):
        self.launch_failure(send_admitted=True, pipeline_unresolved=True, work_chat_id=17, employee_run_id=12)
        with self.repo.connect() as connection:
            connection.execute("UPDATE workflow_runs SET state='interrupted' WHERE id=?", (self.identifier,))

        def settle(*args, **kwargs):
            with self.repo.connect() as connection:
                connection.execute("UPDATE workflow_runs SET state='completed' WHERE id=?", (self.identifier,))

        with (patch.object(flow.control, 'read', return_value={'status': 'running', 'bundle': {'roles': {'test': {}}}}),
              patch.object(flow, '_review_execution', side_effect=settle)):
            flow.command(self.core, self.request('continue'))
        self.assertEqual(self.read()['state'], 'completed')
        self.assertNotIn('employee_followup', self.read()['snapshot'])

    def test_check_failed_execution_preserves_the_visit_when_no_result_is_found(self):
        from runteams_core.pipelines import pipeline_context

        self.launch_failure(send_admitted=True, pipeline_unresolved=True)
        with self.repo.connect() as connection:
            connection.execute("UPDATE workflow_runs SET state='failed' WHERE id=?", (self.identifier,))
        provider = SimpleNamespace(reconcile_result=lambda _core, _identifier, **_: False)
        command = self.request('recover')
        with (patch.object(pipeline_context, 'current', return_value=provider),
              patch.object(flow, '_rejected_completed_submission', return_value=None)):
            receipt = flow.command(self.core, command)
            self.assertEqual(receipt, flow.command(self.core, command))
            self.assertEqual(receipt, flow.command(self.core, command, read_only=True))
        current = self.read()
        self.assertEqual(current['state'], 'failed')
        self.assertEqual(current['snapshot']['pipeline_visit'], 4)
        checked = [event for event in self.repo.events('workflow_run:' + str(self.identifier))
                   if event['type'] == 'workflow.result_checked']
        self.assertEqual([event['data_json']['visit'] for event in checked], [4])

    def test_handoff_correction_uses_original_chat_and_is_admitted_once(self):
        proof = {'message_id': 8, 'submission_id': str(uuid.uuid4()), 'error': '缺交接材料',
                 'handoff': {'to': 'review', 'fields': ['brief']}}
        self.launch_failure(send_admitted=True, work_chat_id=17, employee_run_id=12,
                            package={}, pipeline_result_correction={**proof, 'admitted': False})
        with self.repo.connect() as connection:
            connection.execute("UPDATE workflow_runs SET state='running' WHERE id=?", (self.identifier,))
        self.core._cancel_event = lambda _: None
        calls = []

        def executor(chat_id, prompt, _cancel, _owner):
            calls.append((chat_id, prompt))
            return 'completed', ''

        with (patch.object(flow, '_rejected_completed_submission', return_value=proof),
              patch.object(flow, 'result_schema', return_value={}),
              patch.object(flow, 'finish_turn', return_value='completed')):
            self.assertEqual(flow.correct_rejected_result(self.core, self.identifier, executor), 'completed')
            with self.assertRaises(ContractError):
                flow.correct_rejected_result(self.core, self.identifier, executor)
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][0], 17)
        self.assertIn(proof['submission_id'], calls[0][1])
        self.assertIn('Do not redo the work or repeat uploads, publications, or other external effects', calls[0][1])

    def test_material_wait_stays_on_the_original_position_and_accepts_saved_configuration(self):
        snapshot = {**self.snapshot, 'pipeline_input': {'parameters': {}}}
        wait = flow.wait_for_input(snapshot, 'test', {'status': 'completed', 'summary': '缺网址', 'output': {}}, 5)
        snapshot['pipeline_waiting'] = wait
        self.assertEqual((wait['state'], wait['position_key'], wait['source_run_id']), ('needs_human', 'test', 5))
        with self.repo.connect() as connection:
            connection.execute("UPDATE workflow_runs SET state='needs_human',snapshot_json=? WHERE id=?",
                               (json.dumps(snapshot), self.identifier))
        with self.assertRaises(ContractError):
            flow.command(self.core, self.request('respond', response=''))
        snapshot['pipeline_input']['parameters']['support_url'] = 'https://example.com/support'
        with self.repo.connect() as connection:
            connection.execute('UPDATE workflow_runs SET snapshot_json=? WHERE id=?',
                               (json.dumps(snapshot), self.identifier))
        command = self.request('respond', response='')
        result = flow.command(self.core, command)
        self.assertEqual(result, flow.command(self.core, command))
        self.assertEqual(self.read()['state'], 'ready')
        self.assertEqual(self.read()['snapshot']['pipeline_visit'], 5)

    def test_configuration_only_wait_rejects_text_as_a_substitute_for_required_fields(self):
        snapshot = {**self.snapshot, 'pipeline_input': {'parameters': {'support_url': 'https://example.com/support'}}}
        snapshot['pipeline_waiting'] = flow.wait_for_input(
            snapshot, 'test', {'status': 'completed', 'output': {}}, 5, ['support_url', 'privacy_url'])
        with self.repo.connect() as connection:
            connection.execute("UPDATE workflow_runs SET state='needs_human',snapshot_json=? WHERE id=?",
                               (json.dumps(snapshot), self.identifier))
        with self.assertRaisesRegex(ContractError, '本次必需的配置'):
            flow.command(self.core, self.request('respond', response='都准备好了'))
        snapshot['pipeline_input']['parameters']['privacy_url'] = 'https://example.com/privacy'
        with self.repo.connect() as connection:
            connection.execute('UPDATE workflow_runs SET snapshot_json=? WHERE id=?',
                               (json.dumps(snapshot), self.identifier))
        flow.command(self.core, self.request('respond', response=''))
        self.assertEqual(self.read()['state'], 'ready')
        self.assertIn('已确认本次必需', self.read()['snapshot']['pipeline_response'])

    def test_choice_configuration_and_note_are_validated_and_delivered_together(self):
        snapshot = {**self.snapshot, 'pipeline_input': {'parameters': {'support_url': 'https://example.com/support'}}}
        graph = {'parameters': [
            {'key': key, 'source': 'user', 'display': 'setup', 'type': 'text', 'visible_to': ['test']}
            for key in ('support_url', 'privacy_url')],
            'edges': [{'from': 'test', 'to': flow.PIPELINE_WAIT_FOR_INPUT, 'when': 'outcome:needs_material',
                       'configuration_fields': ['support_url', 'privacy_url']}]}
        snapshot['pipeline_work'] = {**snapshot['pipeline_work'], 'asset': {'pipeline': graph}}
        snapshot['pipeline_waiting']['result']['output']['route'] = 'needs_material'
        snapshot['pipeline_waiting']['human_request'] = {**DECISIONS, 'options': [
            DECISIONS['options'][0], {**DECISIONS['options'][1], 'input_mode': 'fields_and_text',
                                     'response_prompt': '说明新政策',
                                     'configuration_fields': ['support_url', 'privacy_url']}]}
        with self.repo.connect() as connection:
            connection.execute('UPDATE workflow_runs SET snapshot_json=? WHERE id=?',
                               (json.dumps(snapshot), self.identifier))
        request = flow.feedback_request(snapshot)
        self.assertNotIn('configuration_fields', request['options'][0])
        self.assertEqual(request['options'][1]['configuration_fields'], ['support_url', 'privacy_url'])
        command = self.request('respond', choice='汇总现有结果', response='新政策已发布')
        with self.assertRaisesRegex(ContractError, '本次必需的配置'):
            flow.command(self.core, command)
        snapshot['pipeline_input']['parameters']['privacy_url'] = 'https://example.com/privacy'
        with self.repo.connect() as connection:
            connection.execute('UPDATE workflow_runs SET snapshot_json=? WHERE id=?',
                               (json.dumps(snapshot), self.identifier))
        flow.command(self.core, command)
        response = self.read()['snapshot']['pipeline_response']
        self.assertIn('选择：汇总现有结果', response)
        self.assertIn('补充：新政策已发布', response)
        self.assertIn('已确认本次必需', response)

    def test_route_configuration_does_not_leak_into_unrelated_choices(self):
        snapshot = {**self.snapshot, 'pipeline_work': {**self.snapshot['pipeline_work'], 'asset': {'pipeline': {
            'edges': [{'from': 'test', 'to': flow.PIPELINE_WAIT_FOR_INPUT, 'when': 'outcome:needs_material',
                       'configuration_fields': ['support_url']}]}}}}
        snapshot['pipeline_waiting'] = {**snapshot['pipeline_waiting'], 'human_request': DECISIONS}
        self.assertEqual(flow.feedback_request(snapshot), DECISIONS)

    def test_feedback_exposes_only_declared_visible_nonsecret_setup_fields(self):
        fields = [
            {'key': 'support_url', 'label': '支持页面', 'source': 'user', 'display': 'setup', 'type': 'text'},
            {'key': 'token', 'source': 'user', 'display': 'setup', 'type': 'secret'},
            {'key': 'other', 'source': 'user', 'display': 'setup', 'type': 'text', 'visible_to': ['other']},
            {'key': 'reply', 'source': 'user', 'display': 'input', 'type': 'text'},
            {'key': 'generated', 'source': 'employee', 'display': 'setup', 'type': 'text'}]
        context = {'position_key': 'test', 'asset': {'pipeline': {'parameters': fields}}}
        self.assertEqual(flow._feedback_configuration_fields(context), [
            {'key': 'support_url', 'label': '支持页面', 'type': 'text'}])
        with self.assertRaisesRegex(ContractError, '本岗位可用'):
            flow._feedback_fields(context, ['other'])

    def test_selected_option_can_include_a_note(self):
        self.snapshot['pipeline_waiting']['human_request'] = {**DECISIONS, 'options': [
            DECISIONS['options'][0], {**DECISIONS['options'][1], 'input_mode': 'text',
                                     'response_prompt': '说明还要保留哪些记录'}]}
        with self.repo.connect() as connection:
            connection.execute('UPDATE workflow_runs SET snapshot_json=? WHERE id=?',
                               (json.dumps(self.snapshot), self.identifier))
        flow.command(self.core, self.request('respond', choice='汇总现有结果', response='保留未测记录'))
        self.assertEqual(self.read()['snapshot']['pipeline_response'], '选择：汇总现有结果\n补充：保留未测记录')

    def test_implicit_feedback_choices_do_not_create_a_choice_form(self):
        operation = str(uuid.uuid4())
        frozen = {'package': {}, 'pipeline_work': {}, 'pipeline_visit': 4, 'employee_run_id': 5}
        row = {'id': self.identifier}
        with self.repo.connect() as connection:
            with self.assertRaisesRegex(ContractError, 'input_mode'):
                flow._submission(self.core, connection, row, frozen, operation,
                                 {'status': 'blocked', 'human_request': UNTYPED_QUESTION})
        for result in ({'output': UNTYPED_QUESTION}, {'human_request': UNTYPED_QUESTION}):
            waiting = {'kind': 'result', 'result': {'status': 'needs_human', **result}}
            self.assertIsNone(flow.human_request(waiting))
            self.assertTrue(flow.task_response_available({'pipeline_waiting': waiting}))

    def test_signing_setup_uses_the_explicit_requirement(self):
        result = {'status': 'needs_human', 'issues': ['项目未配置 Apple 开发团队，缺少开发证书和描述文件。']}
        waiting = {'kind': 'result', 'position_key': 'test', 'result': result}
        frozen = {'pipeline_waiting': waiting, 'pipeline_work': {'position_key': 'test', 'asset': {
            'employees': [{'ref': 'employee'}], 'pipeline': {'positions': [
                {'key': 'test', 'kind': 'employee', 'employee_ref': 'employee'}]},
        }}}
        self.assertIsNone(flow.signing_setup(frozen))
        self.assertTrue(flow.task_response_available(frozen))
        result['setup_required'] = flow.APPLE_DEVICE_SIGNING
        self.assertEqual(flow.signing_setup(frozen), {'employee_source': 'employee'})

    def test_new_human_wait_requires_a_concrete_dependency_before_saving(self):
        operation = str(uuid.uuid4())
        row = {'id': self.identifier}
        frozen = {'package': {}, 'pipeline_work': {'position_key': 'test', 'asset': {'pipeline': {'positions': []}}},
                  'pipeline_visit': 4, 'employee_run_id': 5}
        from runteams_core.work.work_ledger import WorkLedger
        self.core._matching_edge = WorkLedger._matching_edge
        with self.repo.connect() as connection, patch('runteams_core.work.work_reports.catalog', return_value=[]):
            with self.assertRaisesRegex(ContractError, '只有确实需要人工'):
                flow._submission(self.core, connection, row, frozen, operation, {'status': 'needs_human'})
            with self.assertRaisesRegex(ContractError, 'human_request.blocker'):
                flow._submission(self.core, connection, row, frozen, operation,
                                 {'status': 'needs_human', 'human_request': DECISIONS})
            blocker = {'kind': 'information', 'user_action': '提供本次测试设备编号',
                       'reason': '已核对任务资料和设备清单，没有本次测试指定的设备。'}
            with self.assertRaisesRegex(ContractError, '补充所需信息'):
                flow._submission(self.core, connection, row, frozen, operation,
                                 {'status': 'needs_human', 'human_request': {**DECISIONS, 'blocker': blocker}})
            self.assertNotIn('pipeline_submission', frozen)
            request = {'question': '本次用哪台设备？', 'blocker': blocker,
                       'options': [{'label': '提供设备编号', 'input_mode': 'text', 'response_prompt': '填写设备编号'}]}
            result = {'status': 'needs_human', 'human_request': request}
            receipt = flow._submission(self.core, connection, row, frozen, operation, result)
            self.assertEqual(flow._submission(self.core, connection, row, frozen, operation, result), receipt)
        self.assertEqual(frozen['pipeline_submission']['result']['human_request'], request)

    def test_declared_employee_handoff_is_not_a_human_wait(self):
        graph = {'routing_policy': flow.PIPELINE_STATUS_FIRST,
                 'positions': [{'key': 'review', 'kind': 'employee'}, {'key': 'repair', 'kind': 'employee'}],
                 'edges': [{'from': 'review', 'to': 'repair', 'when': 'needs_human'}]}
        context = {'position_key': 'review', 'asset': {'pipeline': graph}}
        result = {'status': 'needs_human', 'output': {}}
        with self.assertRaisesRegex(ContractError, '已有员工接续路线'):
            flow._check_human_dependency(context, {**result, 'human_request': DECISIONS})
        flow._check_human_dependency(context, result)

    def test_unanswered_prompt_and_all_issues_survive_the_end_of_a_blocked_turn(self):
        import threading
        from runteams_core.agents.agent_interaction import TurnQuestions
        from runteams_core.employees import employee_context, employee_chat_work
        from runteams_core.pipelines import pipeline_execution_activity as activity, pipeline_turn_feedback
        from runteams_core.pipelines.pipeline_next_step import task_indicator_state
        self.core._matching_edge = lambda *_: None
        frozen = {k: v for k, v in self.snapshot.items() if k != 'pipeline_waiting'}
        result = {'status':'blocked', 'summary':'素材待复核', 'output':{},
                  'issues':['转写不一致', '配乐授权未确认', '补充报告写入失败']}
        frozen.update(schema=employee_chat_work.employee_work_contracts.SCHEMA,
                      package={}, work_chat_id=17, send_admitted=True, employee_run_id=12,
                      pipeline_submission={'result':result, 'receipt':{
                          'visit':4,'employee_run_id':12,'operation_id':str(uuid.uuid4())}})
        frozen['pipeline_work']['asset'] = {'pipeline': {'parameters':[]}}
        with self.repo.connect() as connection:
            connection.execute("UPDATE workflow_runs SET state='running',snapshot_json=? WHERE id=?",
                               (json.dumps(frozen),self.identifier))
            connection.execute("INSERT INTO employee_runs(id,workflow_run_id,position_key,attempt,state,input_json,"
                               "output_json,created_at,updated_at) VALUES(12,?,'test',1,'running','{}','{}',?,?)",
                               (self.identifier,utc_now(),utc_now()))
        runtime = {'status':'running', 'bundle':{'roles':{'test':{}}}}
        employee = SimpleNamespace(package_asset=lambda _: {'skill_bundles': []})
        reply = '原话第一段。\n\n实际发音尚未核实。' + '完整内容' * 500
        with (activity.capture(self.core,self.identifier,frozen),
              patch.object(employee_context,'current',return_value=employee),
              patch.object(flow.control,'read',return_value=runtime)):
            emit = activity.current_turn(17).record
            questions = TurnQuestions(threading.Event(),'owner')
            questions.ask_async([{'question':'是否授权？','options':['允许','自行提供']}],emit)
            questions.ask_async([{'question':'保密','isSecret':True}],emit)
            removed = questions.ask_async([{'question':'已撤回'}],emit)
            questions.expire(removed)
            answered = questions.ask_async([{'question':'已答','id':'a'}],emit)
            questions.answer(answered,{'a':{'answers':['ok']}},'owner')
            questions.close()
            self.assertEqual(employee_chat_work.finish(self.core,self.identifier,'completed',summary=reply,visit=4),'blocked')
            frozen = self.read()['snapshot']
            with self.repo.read_snapshot() as connection:
                row = flow._row(connection,self.identifier)
                self.assertEqual(task_indicator_state(connection,row,frozen,check_restore_barrier=False),'attention')
                saved = json.loads(connection.execute('SELECT output_json FROM employee_runs WHERE id=12').fetchone()[0])
        view = pipeline_turn_feedback.project({'state':'blocked','cursor_key':'test','employee_runs':[
            {'id':12,'position_key':'test','state':'blocked','output_json':saved}]}, frozen)
        self.assertEqual(view['reply'],reply)
        self.assertEqual(view['issues'],result['issues'])
        self.assertEqual([q['question'] for q in view['questions']],['是否授权？'])
        self.assertEqual([o['label'] for o in view['questions'][0]['options']],['允许','自行提供'])
        self.assertNotIn('pipeline_waiting',frozen)
        with patch.object(flow.control, 'read', return_value=runtime), self.assertRaisesRegex(ContractError, '先回复员工'):
            flow.command(self.core, self.request('retry', verified=False))
        flow.prepare_continuation(frozen,'resume',response='自行提供')
        self.assertNotIn('pipeline_unanswered',frozen)

    def test_saved_turn_matches_only_the_original_stage_and_visit(self):
        from runteams_core.pipelines.pipeline_turn_feedback import project
        from runteams_core.storage import product_store
        frozen = dict(self.snapshot, work_chat_id=17, employee_run_id=12, pipeline_applied_result=True)
        run = {'state':'blocked', 'id':12, 'position_key':'test',
               'input_json':{'chat_id':17,'pipeline_visit':4},
               'output_json':{'transport_status':'completed','issues':['A','B','C']},
               'created_at':'2026-12-15T06:38:41+00:00', 'updated_at':'2026-12-15T06:47:45+00:00'}
        work = {'state':'blocked','cursor_key':'test','id':self.identifier,'employee_runs':[run]}
        trace = {'complete':True,'truncated':True,'events':[
            {'event':{'kind':'user_input','request':{'id':'q','isBlocking':False,
                'questions':[{'question':'要使用哪个文件？','options':[]}]}}},
            {'event':{'kind':'user_input_expired','id':'q'}}]}
        message = {'role':'bot','ts':run['updated_at'],'text':'第一段。\n\n最后一段。','metadata':{'trace':trace}}
        context = {'employee_work':{'workflow_id':self.identifier},'pipeline_work':frozen['pipeline_work']}
        with patch.object(product_store,'get_chat',return_value={'context':context,'messages':[message]}):
            view = project(work,frozen)
            self.assertEqual(view['reply'],message['text'])
            self.assertEqual(view['issues'],['A','B','C'])
            self.assertEqual(view['questions'][0]['question'],'要使用哪个文件？')
            trace['events'].append({'event':{'kind':'user_input_resolved','id':'q'}})
            self.assertFalse(project(work,frozen)['questions'])
            message['ts']='2026-12-15T06:37:06+00:00'
            self.assertFalse(project(work,frozen)['reply'])
            message['ts']=run['updated_at']
            context['employee_work']['workflow_id']+=1
            self.assertFalse(project(work,frozen)['reply'])

    def test_cut_off_turn_resumes_in_the_same_chat_at_most_twice(self):
        self.core._matching_edge = lambda *_: None
        from runteams_core.employees import employee_context
        employee = SimpleNamespace(package_asset=lambda _: {'skill_bundles': []})

        def cut_off(frozen):
            snapshot = {**frozen, 'package': {}, 'work_chat_id': 17, 'send_admitted': True, 'employee_run_id': 12}
            snapshot['pipeline_work'] = {**snapshot['pipeline_work'], 'asset': {'pipeline': {}}}
            with self.repo.connect() as connection:
                connection.execute("UPDATE workflow_runs SET state='running',snapshot_json=? WHERE id=?",
                                   (json.dumps(snapshot), self.identifier))
            return flow.finish_turn(self.core, self.identifier, 'interrupted', '连接中断',
                                    expected_visit=snapshot['pipeline_visit'])

        with patch.object(employee_context, 'current', return_value=employee), \
                patch.object(flow, '_verify_continuation_session'), \
                patch.object(flow, '_queue_result_correction', return_value=False):
            current = {k: v for k, v in self.snapshot.items() if k != 'pipeline_waiting'}
            for attempt in (1, 2):
                self.assertEqual(cut_off(current), 'ready')
                current = self.read()['snapshot']
                self.assertEqual(current['employee_followup']['action'], 'continue_work')
                self.assertEqual(current['pipeline_auto_continue'], {'position_key': 'test', 'count': attempt})
                self.assertNotIn('pipeline_unresolved', current)
            self.assertEqual(cut_off(current), 'interrupted')
        events = [e['type'] for e in self.repo.events('workflow_run:' + str(self.identifier))]
        self.assertEqual(events.count('workflow.auto_continued'), 2)

    def test_user_pause_is_never_auto_continued(self):
        frozen = {'pipeline_work': {'position_key': 'test', 'reference': self.ref}, 'send_admitted': True,
                  'work_chat_id': 17, 'employee_run_id': 12, 'pipeline_visit': 4, 'task_pause': {'settling': True}}
        self.assertFalse(flow._queue_auto_continue(self.core, None, {'state': 'running', 'id': 1}, frozen, ''))

    def test_ad_hoc_blocker_is_reviewed_once_in_the_original_chat(self):
        self.core._matching_edge = lambda *_: None
        request = {'question': '是否追加实施？',
                   'blocker': {'kind': 'authorization', 'reason': '原委托为只读，后续岗位要求实施',
                               'user_action': '追加写入授权'},
                   'options': [{'label': '追加授权', 'input_mode': 'fields', 'configuration_fields': ['brief']}]}
        first = {'status': 'needs_human', 'summary': '样本失效', 'human_request': request,
                 'output': {}, 'issues': ['缺少测试记录']}
        second = {'status': 'blocked', 'summary': '测试环境异常', 'output': {}, 'issues': []}
        from runteams_core.employees import employee_context
        employee = SimpleNamespace(package_asset=lambda _: {'skill_bundles': []})

        def settle(frozen, result):
            snapshot = {**frozen, 'package': {}, 'work_chat_id': 17, 'send_admitted': True,
                        'employee_run_id': 12, 'pipeline_submission': {'result': result,
                        'receipt': {'operation_id': str(uuid.uuid4())}}}
            graph = {'parameters': [
                {'key': 'brief', 'type': 'textarea', 'source': 'user', 'display': 'setup'}]}
            snapshot['pipeline_work'] = {**snapshot['pipeline_work'], 'asset': {'pipeline': graph}}
            with self.repo.connect() as connection:
                connection.execute("UPDATE workflow_runs SET state='running',snapshot_json=? WHERE id=?",
                                   (json.dumps(snapshot), self.identifier))
            return flow.finish_turn(self.core, self.identifier, 'completed', expected_visit=snapshot['pipeline_visit'])

        with patch.object(employee_context, 'current', return_value=employee):
            initial = {k: v for k, v in self.snapshot.items() if k != 'pipeline_waiting'}
            self.assertEqual(settle(initial, first), 'ready')
            review = self.read()['snapshot']
            self.assertEqual(review['pipeline_visit'], 5)
            self.assertEqual(review['work_chat_id'], 17)
            self.assertEqual(review['employee_followup']['action'], 'continue_work')
            self.assertEqual(review['pipeline_blocker_review']['dependency'], request['blocker'])
            self.assertEqual(review['pipeline_history'][-1]['snapshot']['pipeline_submission']['result'], first)
            self.assertNotIn('pipeline_submission', review)
            self.assertNotIn('pipeline_waiting', review)
            self.assertEqual(settle(review, second), 'blocked')
            self.assertNotIn('pipeline_waiting', self.read()['snapshot'])
            self.assertEqual([e['type'] for e in self.repo.events('workflow_run:' + str(self.identifier))],
                             ['workflow.blocker_review_queued', 'workflow.blocked'])

    def test_blocker_review_preserves_explicit_routes_signing_and_user_decisions(self):
        result = {'status': 'needs_human', 'human_request': {'blocker': {'kind': 'decision'}}}
        frozen = {'work_chat_id': 17, 'send_admitted': True, 'employee_run_id': 12}
        for candidate, edge in (
            (result, {'to': flow.PIPELINE_WAIT_FOR_INPUT}),
            ({'status': 'blocked', 'setup_required': flow.APPLE_DEVICE_SIGNING}, None),
            ({'status': 'blocked'}, {'to': 'repair'}),
            ({'status': 'completed'}, {'to': flow.PIPELINE_WAIT_FOR_INPUT}),
            ({'status': 'needs_human', 'human_request': DECISIONS}, None),
        ):
            with self.subTest(candidate=candidate, edge=edge):
                self.assertFalse(flow._queue_blocker_review(self.core, None, {'state': 'running'},
                                                           frozen, candidate, {}, edge))

    def test_wait_for_input_requires_a_question_or_configured_fields(self):
        edge = {'from': 'review', 'to': flow.PIPELINE_WAIT_FOR_INPUT, 'when': 'always'}
        graph = {'routing_policy': flow.PIPELINE_STATUS_FIRST, 'positions': [], 'edges': [edge]}
        context = {'position_key': 'review', 'asset': {'pipeline': graph}}
        result = {'status': 'completed', 'output': {}}
        with self.assertRaisesRegex(ContractError, '只有确实需要人工'):
            flow._check_human_dependency(context, result)
        edge['configuration_fields'] = ['device_name']
        flow._check_human_dependency(context, result)

    def test_typed_wait_requires_the_selected_text_and_preserves_route_fields(self):
        request = {**DECISIONS, 'options': [
            {**DECISIONS['options'][0], 'input_mode': 'fields_and_text', 'configuration_fields': ['privacy_url'],
             'response_prompt': '说明核验结果'},
            DECISIONS['options'][1],
        ]}
        snapshot = {**self.snapshot, 'pipeline_input': {'parameters': {'privacy_url': 'https://example.org/privacy'}}}
        graph = {'parameters': [
            {'key': key, 'source': 'user', 'display': 'setup', 'type': 'text'}
            for key in ('privacy_url', 'support_url')]}
        snapshot['pipeline_work'] = {**snapshot['pipeline_work'], 'asset': {'pipeline': graph}}
        snapshot['pipeline_waiting'] = flow.wait_for_input(
            snapshot, 'test', {'status': 'completed', 'human_request': request}, 5, ['support_url'])
        def save():
            with self.repo.connect() as connection:
                connection.execute("UPDATE workflow_runs SET state='needs_human',snapshot_json=? WHERE id=?",
                                   (json.dumps(snapshot), self.identifier))
        save()
        with self.assertRaisesRegex(ContractError, '请选择一项'):
            flow.command(self.core, self.request('respond', response=''))
        # The user's own words are an answer too, but never skip the required configuration.
        with self.assertRaisesRegex(ContractError, '本次必需的配置'):
            flow.command(self.core, self.request('respond', response='换一种做法'))
        with self.assertRaisesRegex(ContractError, '说明核验结果'):
            flow.command(self.core, self.request('respond', choice=DECISIONS['options'][0]['label'], response='  '))
        with self.assertRaisesRegex(ContractError, '本次必需的配置'):
            flow.command(self.core, self.request('respond', choice=DECISIONS['options'][1]['label'], response=''))
        snapshot['pipeline_input']['parameters']['support_url'] = 'https://example.org/support'
        save()
        flow.command(self.core, self.request('respond', choice=DECISIONS['options'][0]['label'], response='已核验'))
        self.assertIn('补充：已核验', self.read()['snapshot']['pipeline_response'])

    def test_typed_option_rejects_inconsistent_fields_and_text(self):
        for option in [
            {'label': '给资料', 'input_mode': 'fields'},
            {'label': '给资料', 'input_mode': 'text', 'response_prompt': ' '},
            {'label': '决定', 'input_mode': 'none', 'configuration_fields': ['support_url']},
        ]:
            with self.subTest(option=option), self.assertRaises(ContractError):
                flow._human_request({'question': '怎么继续？', 'options': [option]})

    def test_completed_business_wait_accepts_agent_authored_feedback(self):
        context = {'position_key': 'test', 'asset': {'employees': [{'ref': 'employee'}], 'pipeline': {
            'positions': [{'key': 'test', 'kind': 'employee', 'employee_ref': 'employee', 'skill_key': 'test'}],
            'routing_policy': flow.PIPELINE_STATUS_FIRST,
            'edges': [{'from': 'test', 'to': flow.PIPELINE_WAIT_FOR_INPUT, 'when': 'outcome:needs_material'}]}}}
        result = {'status': 'completed', 'summary': '等待负责人决定',
                  'output': {'route': 'needs_material'}, 'human_request': DECISIONS}
        with patch.object(flow, 'declared', return_value=None):
            accepted = flow._result({}, context, result)
        wait = flow.wait_for_input({}, 'test', accepted, 5, ['support_url'])
        self.assertEqual(flow.human_request(wait), DECISIONS)
        self.assertEqual(wait['configuration_fields'], ['support_url'])
        result['output'] = {'route': 'ready'}
        with self.assertRaisesRegex(ContractError, '只有等待人工回答'):
            flow._result({}, context, result)

    def test_typed_agent_requests(self):
        result = flow._result({}, {}, {'status': 'blocked', 'human_request': DECISIONS})
        self.assertEqual(flow.human_request({'result': result}), DECISIONS)
        with self.assertRaises(ContractError):
            flow._result({}, {}, {'status': 'failed', 'human_request': DECISIONS})
        with self.assertRaises(ContractError):
            flow._result({}, {}, {'status': 'blocked', 'human_request': {
                **DECISIONS, 'options': [{'label': '重复', 'input_mode': 'none'},
                                         {'label': '重复 ', 'input_mode': 'none'}]}})

    def test_approval_copy_is_saved_without_deciding_and_cannot_invent_routes(self):
        graph = {'edges': [
            {'from': 'approval', 'to': 'done', 'when': 'approved'},
            {'from': 'approval', 'to': 'test', 'when': 'rejected'},
        ]}
        snapshot = {**self.snapshot,
                    'pipeline_work': {**self.snapshot['pipeline_work'], 'asset': {'pipeline': graph}},
                    'pipeline_waiting': {'kind': 'approval', 'position_key': 'approval', 'source_run_id': 5}}
        with self.repo.connect() as connection:
            connection.execute("UPDATE workflow_runs SET state='needs_approval',cursor_key='approval',snapshot_json=? WHERE id=?",
                               (json.dumps(snapshot), self.identifier))
        request = {'question': '发布草稿准备好了，怎么处理？', 'options': [
            {'decision': 'approved', 'label': '确认这次发布草稿'},
            {'decision': 'rejected', 'label': '退回修正截图'},
        ]}
        invented = {**request, 'options': [{**request['options'][0], 'decision': 'publish_now'}, request['options'][1]]}
        with self.assertRaisesRegex(ContractError, '一一对应'):
            flow.command(self.core, self.request('suggest_approval', approval_request=invented))
        command = self.request('suggest_approval', approval_request=request)
        self.assertEqual(flow.command(self.core, command), flow.command(self.core, command))
        state = self.read()
        self.assertEqual(state['state'], 'needs_approval')
        self.assertEqual(state['snapshot']['pipeline_visit'], 4)
        self.assertEqual(state['snapshot']['pipeline_waiting']['approval_request'], request)

    def test_employee_handoff_to_approval_requires_contextual_options(self):
        from runteams_core.work.work_ledger import WorkLedger
        graph = {'routing_policy': flow.PIPELINE_STATUS_FIRST,
                 'positions': [{'key': 'test', 'kind': 'employee', 'employee_ref': 'employee', 'skill_key': 'test'},
                               {'key': 'approval', 'kind': 'approval'}],
                 'edges': [{'from': 'test', 'to': 'approval', 'when': 'completed'},
                           {'from': 'approval', 'to': 'done', 'when': 'approved'}]}
        frozen = {**self.snapshot, 'package': {}, 'employee_run_id': 5,
                  'pipeline_work': {**self.snapshot['pipeline_work'],
                                    'asset': {'pipeline': graph, 'employees': [{'ref': 'employee'}]}}}
        self.core._matching_edge = WorkLedger._matching_edge
        result = {'status': 'completed', 'summary': '截图已备齐', 'output': {}}
        options = {'question': '要确认这批截图吗？',
                   'options': [{'decision': 'approved', 'label': '确认这批截图'}]}
        operation_id = str(uuid.uuid4())
        with self.repo.connect() as connection, patch.object(flow, 'declared', return_value=None), \
                patch('runteams_core.work.work_reports.catalog', return_value=[]):
            row = flow._row(connection, self.identifier)
            with self.assertRaisesRegex(ContractError, 'approval_request'):
                flow._submission(self.core, connection, row, frozen, operation_id, result)
            flow._submission(self.core, connection, row, frozen, operation_id,
                             {**result, 'approval_request': options})
        self.assertEqual(frozen['pipeline_submission']['result']['approval_request'], options)


class PipelineHandoffRecoveryTests(TestCase):
    def test_missing_approval_brief_uses_the_same_validation_for_submission_and_recovery(self):
        from runteams_core.pipelines.source_pipeline_recovery import inspect_terminal

        graph = {'routing_policy': flow.PIPELINE_STATUS_FIRST, 'positions': [{'key': 'accept', 'kind': 'approval'}],
                 'edges': [{'from': 'accept', 'to': 'done', 'when': 'approved'}]}
        frozen = {'package': {}, 'pipeline_work': {'asset': {'pipeline': graph}, 'position_key': 'review'}}
        core = SimpleNamespace(_matching_edge=lambda *_: {'to': 'accept'})
        result = {'status': 'completed', 'output': {}}
        item = {'type': 'dynamicToolCall', 'tool': 'runteams_pipeline_work', 'success': False,
                'status': 'failed', 'arguments': {'operation': 'submit', 'operation_id': str(uuid.uuid4()),
                                                 'result': result}}
        native = {'thread': {'id': 'thread', 'turns': [
            {'id': 'turn', 'status': 'completed', 'itemsView': 'full', 'items': [item]}]}}
        with patch.object(flow, '_result', return_value=result):
            with self.assertRaises(flow.ApprovalBriefMissing) as rejected:
                flow._check_downstream(core, object(), frozen, result)
            item['contentItems'] = [{'type': 'inputText', 'text': str(rejected.exception)}]
            proof = inspect_terminal(core, frozen, native, object())
            self.assertEqual(proof['approval'], {'position': 'accept', 'decisions': ['approved']})
            self.assertEqual(proof['submission_id'], item['arguments']['operation_id'])
            result['approval_request'] = {'question': '提交已核对的版本吗？'}
            self.assertIsNone(inspect_terminal(core, frozen, native, object()))

    def test_native_handoff_rejection_requires_the_recorded_validator_result(self):
        from runteams_core.pipelines.source_pipeline_recovery import inspect_terminal

        definition = {'positions': [
            {'key': 'writer', 'name': '编写资料', 'kind': 'employee'},
            {'key': 'reviewer', 'name': '检查资料', 'kind': 'employee'},
        ], 'parameters': [{'key': 'brief', 'source': 'employee', 'writers': ['writer']}]}
        frozen = {'package': {}, 'pipeline_work': {'asset': {'pipeline': definition}, 'position_key': 'writer'},
                  'pipeline_lineage': [12], 'employee_run_id': 12}
        core = SimpleNamespace(_matching_edge=lambda *_: {'to': 'reviewer'})
        result = {'status': 'completed', 'output': {}}
        recorded = '下游尚不能接收，请由编写资料补齐后再提交：缺少交接材料'
        item = {'type': 'dynamicToolCall', 'tool': 'runteams_pipeline_work', 'success': False,
                'status': 'failed', 'arguments': {'operation': 'submit', 'operation_id': str(uuid.uuid4()),
                                                 'result': result},
                'contentItems': [{'type': 'inputText', 'text': recorded}]}
        native = {'thread': {'id': 'thread', 'turns': [
            {'id': 'turn', 'status': 'completed', 'itemsView': 'full', 'items': [item]}]}}
        connection = object()
        with (patch.object(flow, '_result', return_value=result),
              patch.object(flow, '_lineage'),
              patch.object(flow.control, 'bundle_for_work', return_value={'roles': {'reviewer': {}}}),
              patch.object(flow, 'payload_for',
                           side_effect=flow.work.StageInputError('缺少交接材料', fields=['brief'])) as validate):
            proof = inspect_terminal(core, frozen, native, connection)
            self.assertEqual(proof['submission_id'], item['arguments']['operation_id'])
            self.assertEqual(proof['handoff']['fields'], ['brief'])
            self.assertEqual(proof['handoff']['to'], 'reviewer')
            self.assertEqual(proof['handoff']['responsible_positions'], ['writer'])
            self.assertFalse(proof['handoff']['requires_user_input_or_authorization'])

            item['contentItems'][0]['text'] = '其他原因'
            self.assertIsNone(inspect_terminal(core, frozen, native, connection))
            item['contentItems'][0]['text'] = recorded
            validate.side_effect = ContractError(recorded)
            self.assertIsNone(inspect_terminal(core, frozen, native, connection))

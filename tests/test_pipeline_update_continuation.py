"""A pipeline update must retain work that can continue in its original chat."""
import copy
from contextlib import nullcontext
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from runteams_core.employees import employee_context, employee_work_contracts
from runteams_core.pipelines import pipeline_references, source_pipeline_control as control, source_pipeline_flow as flow
from runteams_core.storage import device_data, product_store
from runteams_core.storage.repository import Repository, utc_now
from runteams_core.work.device_work import DeviceWorkStorage


class PipelineUpdateContinuationTests(TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        scope = {'storage_kind': 'local', 'library_id': 'update-test', 'storage_namespace': 'update-test'}
        for name, value in [('root', root), ('identity', scope), ('personal', True), ('check', None)]:
            self.enterContext(patch.object(device_data, name, return_value=value))
        storage = DeviceWorkStorage()
        storage.initialize()
        self.repo = Repository(storage.path, storage=storage)
        self.core = SimpleNamespace(repository=self.repo, _actor=lambda: None, _cancel_event=lambda _: Event())
        self.ref = {'source_id': 'a' * 64, 'pipeline_source': 'pipelines/example.json'}
        self.old = self.bundle('old', 1)
        self.candidate = self.bundle('updated', 0)
        self.enterContext(patch.object(pipeline_references, 'checked_reference', side_effect=lambda value: value))
        self.enterContext(patch.object(control, 'prepare_bundle', side_effect=lambda *_: copy.deepcopy(self.candidate)))
        self.enterContext(patch.object(control, 'check_bundle_upstream'))
        self.enterContext(patch.object(control, 'own_program_chats', return_value=[]))
        source = SimpleNamespace(locked=nullcontext, _head=lambda: self.candidate['revision'])
        self.enterContext(patch.object(control.work, 'source', return_value=source))
        self.enterContext(patch.object(control.work, 'verify_context'))
        self.enterContext(patch.object(control.work, '_selection'))
        self.enterContext(patch.object(control.work, 'stage_snapshot', side_effect=self.stage))
        self.enterContext(patch.object(flow, 'payload_for', return_value={}))
        self.enterContext(patch.object(employee_context, 'current', return_value=SimpleNamespace(
            validate_package=Mock(), package_asset=lambda _: {'skill_bundles': []})))
        self.enterContext(patch.object(product_store, 'get_chat', side_effect=lambda identifier, **_: {'id': identifier}))
        self.verify_chat = self.enterContext(patch.object(employee_work_contracts, 'verify_prepared_session'))
        self.review = self.enterContext(patch.object(flow, '_review_execution'))
        with self.repo.connect() as connection:
            control._write(self.core, connection, {'reference': self.ref, 'revision': 1, 'status': 'running',
                                                  'bundle': self.old, 'quiesced_revision': None})

    def bundle(self, version, generation):
        asset = {'pipeline': {'name': version, 'positions': [{'key': 'test', 'kind': 'employee', 'name': 'Test'}]}}
        context = {'asset': asset, 'reference': self.ref, 'position_key': 'test'}
        return {'revision': version, 'generation': generation, 'asset': asset,
                'roles': {'test': {'context': context, 'package': {'revision': version, 'reference': {'source': version}}, 'configuration': None}}}

    @staticmethod
    def stage(package, context, configuration):
        return {'package': package, 'pipeline_work': context, 'employee_reference': {}, 'configuration': configuration}

    def seed(self, state, **execution):
        role = self.old['roles']['test']
        frozen = {**self.stage(role['package'], role['context'], role['configuration']),
                  'source': {}, 'pipeline_generation': 1, 'pipeline_visit': 1, 'pipeline_history': [], **execution}
        now = utc_now()
        with self.repo.connect() as connection:
            task = connection.execute(
                "INSERT INTO tasks(employee_reference,title,payload_json,state,created_at,updated_at)"
                " VALUES('{}','Test','{}',?,?,?)", (state, now, now)).lastrowid
            return connection.execute(
                "INSERT INTO workflow_runs(task_id,state,cursor_key,snapshot_json,created_at,updated_at)"
                " VALUES(?,?,'test',?,?,?)", (task, state, json.dumps(frozen), now, now)).lastrowid

    def snapshot(self, identifier):
        with self.repo.read_snapshot() as connection:
            row = flow._row(connection, identifier)
            return row['state'], json.loads(row['snapshot_json'])

    def command(self, action):
        request = {'operation_id': str(uuid4()), 'reference': self.ref, 'action': action,
                   'expected_revision': control.read(self.core, self.ref)['revision']}
        if action == 'update':
            request['source_revision'] = self.candidate['revision']
        return control.command(self.core, request)

    def test_pause_update_start_reuses_the_original_chat_and_migrates_unstarted_work(self):
        active = self.seed('running', send_admitted=True, work_chat_id=17, employee_run_id=12)
        unstarted = self.seed('ready')

        self.command('pause')
        flow.finish_turn(self.core, active, 'interrupted')
        original = self.snapshot(active)
        update = self.command('update')
        self.assertEqual(update['state']['applied_revision'], 'updated')
        self.assertEqual(self.snapshot(active), original)
        self.assertEqual(self.snapshot(unstarted)[1]['pipeline_generation'], 2)

        self.command('start')
        state, resumed = self.snapshot(active)
        self.assertEqual(state, 'ready')
        self.assertEqual((resumed['work_chat_id'], resumed['pipeline_visit'], resumed['pipeline_generation']), (17, 2, 1))
        self.assertEqual(resumed['employee_followup']['action'], 'continue_work')
        self.assertEqual(resumed['pipeline_history'][-1]['snapshot']['employee_run_id'], 12)
        with self.repo.read_snapshot() as connection:
            self.assertEqual(control.bundle_for_work(self.core, connection, resumed)['revision'], 'old')
        self.assertEqual(self.snapshot(unstarted)[0], 'ready')
        self.review.assert_called_once_with(self.core, active, 1, record_unknown=False)
        self.verify_chat.assert_called_once()
        self.assertEqual([e['type'] for e in self.repo.events('workflow_run:' + str(active))].count(
            'workflow.stage_continued'), 1)

        # An update while the continuation is queued must keep it linked to the original chat.
        self.candidate = self.bundle('newer', 0)
        self.command('pause')
        self.command('update')
        self.command('start')
        self.assertEqual(self.snapshot(active)[1]['employee_followup'], resumed['employee_followup'])
        self.assertEqual(self.snapshot(active)[1]['work_chat_id'], 17)
        self.assertEqual(self.snapshot(unstarted)[1]['pipeline_generation'], 3)

    def test_update_preserves_an_earlier_interruption_without_automatically_retrying_it(self):
        interrupted = self.seed('interrupted', send_admitted=True, pipeline_unresolved=True,
                                work_chat_id=17, employee_run_id=12)

        self.command('pause')
        self.command('update')
        self.command('start')
        state, frozen = self.snapshot(interrupted)
        self.assertEqual(state, 'interrupted')
        self.assertTrue(flow.can_continue_execution(state, 'test', frozen, self.candidate['roles']))
        self.assertNotIn('employee_followup', frozen)
        self.review.assert_not_called()

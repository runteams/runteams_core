import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch

from runteams_core.conversations import chat_attachments
from runteams_core.employees import employee_context
from runteams_core.foundation import file_manager
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import external_deliveries, pipeline_intermediates, pipeline_task_delivery, pipeline_task_report, source_pipeline_flow as flow
from runteams_core.storage import device_data
from runteams_core.storage.repository import Repository, utc_now
from runteams_core.work import device_work


class ExternalDeliveryTests(TestCase):
    def setUp(self):
        workspace = self.enterContext(TemporaryDirectory())
        self.root = Path(workspace).resolve()
        self.outside = self.root / 'exports'
        self.outside.mkdir()
        self.scope = {'storage_kind': 'local', 'library_id': 'external-test', 'storage_namespace': 'external-test'}
        self.enterContext(patch.object(device_data, 'root', return_value=self.root))
        self.enterContext(patch.object(device_data, 'identity', return_value=self.scope))
        self.enterContext(patch.object(device_data, 'personal', return_value=True))
        self.enterContext(patch.object(flow.control, 'read', return_value={'status': 'running'}))
        self.enterContext(patch.object(pipeline_task_report, 'save_completion'))
        storage = device_work.DeviceWorkStorage()
        self.core = SimpleNamespace(root=self.root / 'work', repository=Repository(storage.path, storage=storage), _actor=lambda: None)
        self.ref = {'schema': 'runteams.local-pipeline-reference/1', 'storage_kind': 'local',
                    'library_id': 'external-test', 'source_id': 'a'*64, 'pipeline_source': 'pipeline.json'}
        graph = {'parameters': [{'key': 'export_package', 'source': 'employee', 'writers': ['edit']}],
                 'delivery': {'parameter': 'goal', 'goals': {'final': ['videos']},
                              'sections': {'videos': {'output': 'export_package.report', 'title': '正式视频'}}}}
        self.snapshot = {'pipeline_work': {'reference': self.ref, 'position_key': 'edit', 'asset': {'pipeline': graph}},
                         'employee_reference': {}, 'package': {}, 'pipeline_input': {'parameters': {'goal': 'final'}},
                         'configuration': {'states': {'export': 'configured'}, 'values': {'export': str(self.outside)}}}
        now = utc_now()
        with self.core.repository.connect() as db:
            task = db.execute("INSERT INTO tasks(employee_reference,title,payload_json,state,created_at,updated_at) VALUES('{}','视频','{}','running',?,?)",
                              (now, now)).lastrowid
            self.workflow = db.execute("INSERT INTO workflow_runs(task_id,state,cursor_key,snapshot_json,created_at,updated_at) "
                                       "VALUES(?,'running','edit','{}',?,?)", (task, now, now)).lastrowid
            attempt = db.execute("INSERT INTO employee_runs(workflow_run_id,position_key,attempt,state,input_json,output_json,created_at,updated_at) "
                                 "VALUES(?,'edit',1,'completed','{}','{}',?,?)", (self.workflow, now, now)).lastrowid
            self.snapshot.update(pipeline_lineage=[attempt], employee_run_id=attempt)
            db.execute('UPDATE workflow_runs SET snapshot_json=? WHERE id=?', (json.dumps(self.snapshot), self.workflow))
        definition = {'employee': {'configuration': {'groups': [{'fields': [{'key': 'export', 'type': 'directory_path'}]}]}}}
        self.enterContext(patch.object(employee_context, 'current', return_value=SimpleNamespace(package_asset=lambda _: definition)))

    def command(self, action, key='douyin'):
        return external_deliveries.command(self.core, {'reference': self.ref, 'workflow_id': self.workflow,
                                                       'delivery_key': key, 'action': action})

    def original(self, name):
        result = self.outside / name
        result.write_bytes(b'\0\0\0\x18ftypmp42' + name.encode() + b'finished export')
        return result

    def test_requires_both_registered_originals_and_relates_moved_files_by_content(self):
        bilibili = self.original('bilibili-final.mp4')
        douyin = self.original('douyin-final.mp4')
        with self.core.repository.connect() as db:
            row = flow._row(db, self.workflow)
            external_deliveries.register(self.core, db, row, self.snapshot,
                                         {'delivery_key': 'bilibili', 'directory_field': 'export', 'path': bilibili.name})
            self.assertEqual(flow._save(self.core, db, row, self.snapshot, 'completed'), 'blocked')
            delivery = pipeline_task_delivery.task_deliveries(self.core, db, self.workflow, self.snapshot, 'blocked', 'edit', [])
            self.assertEqual([item['key'] for item in delivery['missing_external']], ['douyin'])
        with patch.object(chat_attachments, 'choose_location', return_value=str(douyin)):
            self.assertEqual(self.command('locate'), {'ok': True})
        with self.core.repository.read_snapshot() as db:
            self.assertEqual(flow._row(db, self.workflow)['state'], 'completed')
        self.assertEqual(list((self.root / 'work').rglob('*.mp4')), [])

        moved = douyin.with_name('relocated.mp4')
        douyin.rename(moved)
        with self.assertRaisesRegex(ContractError, '重新定位'):
            self.command('open')
        with (patch.object(chat_attachments, 'choose_location', return_value=str(bilibili)),
              self.assertRaisesRegex(ContractError, '版本不一致')):
            self.command('locate')
        with patch.object(chat_attachments, 'choose_location', return_value=str(moved)):
            self.command('locate')
        with patch.object(file_manager, 'open_path') as open_file, patch.object(file_manager, 'reveal') as reveal:
            self.command('open')
            self.command('reveal')
        open_file.assert_called_once_with(str(moved))
        reveal.assert_called_once_with(str(moved))
        destination = self.root / 'saved'
        destination.mkdir()
        with patch.object(chat_attachments, 'choose_location', return_value=str(destination)):
            self.command('download')
        self.assertEqual((destination / moved.name).read_bytes(), moved.read_bytes())
        self.command('trash')
        self.assertTrue(moved.is_file())

    def test_worker_cannot_register_an_arbitrary_absolute_path_or_link(self):
        source = self.original('source.mp4')
        shortcut = self.outside / 'shortcut.mp4'
        shortcut.symlink_to(source)
        with self.core.repository.connect() as db:
            for path in (str(source), '../source.mp4', shortcut.name):
                with self.subTest(path=path), self.assertRaises(ContractError):
                    external_deliveries.register(self.core, db, flow._row(db, self.workflow), self.snapshot,
                                                 {'delivery_key': 'bilibili', 'directory_field': 'export', 'path': path})

    def test_team_goal_is_advertised_and_applies_without_an_explicit_choice(self):
        asset = self.snapshot['pipeline_work']['asset']
        graph = asset['pipeline']
        graph['parameters'].append({'key': 'goal', 'default': 'final', 'note': '交付正式视频后结单。'})
        graph['delivery']['goals']['materials'] = []
        self.snapshot['pipeline_input']['parameters'].clear()
        draft_contract = {'input_schema': {'properties': {'goal': {
            'type': 'string', 'enum': ['materials', 'final'], 'default': 'materials', 'description': '交付资料。',
        }}}}
        contract = flow.control._delivery_contract(asset, draft_contract)
        self.assertEqual(contract['delivery_goal'], {'parameter': 'goal', 'default': 'final'})
        self.assertEqual(contract['input_schema']['properties']['goal'], {
            'type': 'string', 'enum': ['materials', 'final'], 'default': 'final', 'description': '交付正式视频后结单。',
        })
        self.assertEqual(set(external_deliveries.requirements(self.snapshot)), {'bilibili', 'douyin'})
        with self.core.repository.connect() as db:
            self.assertEqual(flow._save(self.core, db, flow._row(db, self.workflow), self.snapshot, 'completed'), 'blocked')
        self.snapshot['pipeline_input']['parameters']['goal'] = 'materials'
        self.assertEqual(external_deliveries.requirements(self.snapshot), {})

    def test_confirmed_delivery_reclaims_only_disposable_files(self):
        workspace = self.root / 'workspace'
        workspace.mkdir()
        draft = self.root / 'Movies/JianyingPro/User Data/Projects/com.lveditor.draft/active/draft_info.json'
        draft.parent.mkdir(parents=True)
        with patch('runteams_core.employees.employee_workspaces.workspace', return_value=workspace), \
                patch.object(Path, 'home', return_value=self.root):
            with self.core.repository.connect() as db:
                row = flow._row(db, self.workflow)
                directories = [Path(pipeline_intermediates.temporary_directory(self.core, db, row,
                              {**self.snapshot, 'work_chat_id': 23, 'pipeline_visit': visit})['path'])
                               for visit in (1, 2, 3)]
                for directory in directories:
                    (directory / 'candidate.mp4').write_bytes(b'disposable')
                with self.assertRaisesRegex(ContractError, '持久位置'):
                    external_deliveries._record(directories[0], ('candidate.mp4',))
                self.assertEqual(flow._save(self.core, db, row, self.snapshot, 'completed'), 'blocked')
            pipeline_intermediates.cleanup_confirmed(self.core, self.workflow)
            self.assertTrue(all(path.is_dir() for path in directories))

            draft.write_text(json.dumps({'source': str(directories[1] / 'candidate.mp4')}), encoding='utf-8')
            first, last = [self.original(f'{key}-final.mp4') for key in ('bilibili', 'douyin')]
            with self.core.repository.connect() as db:
                row = flow._row(db, self.workflow)
                db.execute('UPDATE tasks SET payload_json=? WHERE id=?',
                           (json.dumps({'source': str(directories[2] / 'candidate.mp4')}), row['task_id']))
                external_deliveries.register(self.core, db, row, self.snapshot,
                                             {'delivery_key': 'bilibili', 'directory_field': 'export', 'path': first.name})
            with patch.object(chat_attachments, 'choose_location', return_value=str(last)):
                self.command('locate')
            self.assertFalse(directories[0].exists())
            self.assertTrue(all(path.is_dir() for path in directories[1:]))
            self.assertTrue(first.is_file() and last.is_file())

            pipeline_intermediates.recover_cleanup(self.core)
            with self.core.repository.read_snapshot() as db:
                self.assertEqual(pipeline_intermediates._pending(db, self.workflow), {(23, 2), (23, 3)})

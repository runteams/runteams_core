from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from runteams_core.foundation.contracts import ContractError
from runteams_core.work.work_reports import _operate, _output_bytes


class WorkHandoffTests(unittest.TestCase):
    def test_work_readers_and_writers_use_the_same_sqlite_filename(self):
        from runteams_core.storage import device_data
        from runteams_core.work.device_work import DeviceWorkStorage
        scope = {'storage_kind':'local','library_id':'test','storage_namespace':'test'}
        with TemporaryDirectory(prefix='work #% ') as folder, patch.object(device_data,'root',return_value=Path(folder)), \
                patch.object(device_data,'identity',return_value=scope), patch.object(device_data,'personal',return_value=True):
            storage = DeviceWorkStorage()
            with storage.connect() as writer:
                filename = writer.execute('PRAGMA database_list').fetchone()[2]
            with storage.connect(readonly=True) as reader:
                self.assertEqual(reader.execute('PRAGMA database_list').fetchone()[2], filename)

    def test_report_and_document_reads_finish_while_another_worker_holds_the_writer(self):
        import sqlite3
        from runteams_core.documents.document_service import Documents
        from runteams_core.storage import device_data
        from runteams_core.storage.repository import Repository
        from runteams_core.work.device_work import DeviceWorkStorage
        from runteams_core.work.work_reports import catalog

        scope = {'storage_kind': 'local', 'library_id': 'test', 'storage_namespace': 'test'}
        with TemporaryDirectory() as folder, patch.object(device_data, 'root', return_value=Path(folder)), \
                patch.object(device_data, 'identity', return_value=scope), patch.object(device_data, 'personal', return_value=True):
            storage = DeviceWorkStorage()
            core = Documents()
            core.repository = Repository(storage.path, storage=storage)
            core.root = Path(folder) / 'work'
            binding = {'schema': 'runteams.work-report/v1', 'workflow_id': 7}
            report = _operate(core, {'operation': 'write', 'title': 'Handoff',
                                     'content': 'Approved', 'base_revision': 0}, binding)
            writer = sqlite3.connect(storage.path)
            try:
                writer.execute('BEGIN IMMEDIATE')
                with patch.object(storage, 'definition_lock', side_effect=AssertionError('reader requested writer lock')):
                    self.assertEqual(catalog(core, workflow_id=7)[0]['id'], report['report_id'])
                    self.assertTrue(_operate(core, {'operation': 'read'}, binding)['exists'])
                    self.assertEqual(core.document_detail(report['report_id'])['name'], 'Handoff')
            finally:
                writer.close()
            updated = _operate(core, {'operation': 'write', 'title': 'Handoff',
                                      'content': 'Accepted', 'base_revision': 1}, binding)
            self.assertEqual(updated['document']['revision'], 2)

    def test_author_workspace_routes_only_bound_delivery_to_current_work(self):
        from runteams_core.documents.native_document_tools import dispatch
        from runteams_core.agents.tools.agent_tool_registry import AgentToolError
        session = {'kind':'employee_design', 'context':{'creator_employee_source':'employees/one.json'}}
        context = {'chat_id':123}
        values = {'operation':'create', 'name':'任务清单', 'content':'- [ ] 修正链接'}
        with patch('runteams_core.storage.device_data.enabled',return_value=True), \
                patch('runteams_core.storage.device_data.personal',return_value=True), \
                patch('runteams_core.storage.product_store.device_chat',return_value=True), \
                patch('runteams_core.storage.product_store.get_chat',return_value=session), \
                patch('runteams_core.agents.tools.agent_tool_registry._work_report') as save:
            dispatch('runteams_propose_document',values,context)
            save.assert_called_once_with({'operation':'write','base_revision':0,'title':'任务清单','content':values['content']},context)
            with self.assertRaises(AgentToolError):
                dispatch('runteams_propose_document',{**values,'document_id':9},context)
            session['context'].clear()
            with self.assertRaises(AgentToolError):
                dispatch('runteams_propose_document',values,context)
            self.assertEqual(save.call_count,1)

    def test_import_is_readable_and_retries_keep_the_original_document(self):
        from runteams_core.documents.document_service import Documents
        from runteams_core.storage import device_data
        from runteams_core.storage.repository import Repository
        from runteams_core.work.device_work import DeviceWorkStorage
        scope = {'storage_kind':'local','library_id':'test','storage_namespace':'test'}
        with TemporaryDirectory() as directory, patch.object(device_data,'root',return_value=Path(directory)), \
                patch.object(device_data,'identity',return_value=scope), patch.object(device_data,'personal',return_value=True):
            storage = DeviceWorkStorage()
            core = Documents()
            core.root = Path(directory)/'work'
            core.repository = Repository(storage.path,storage=storage)
            root = Path(directory)
            (root/'output').mkdir()
            (root/'output/check.md').write_bytes('# 执行清单\n\n完整内容'.encode('utf-8'))
            binding = {'schema':'runteams.work-report/v1','workflow_id':7}
            args = {'operation':'write','path':'output/check.md','base_revision':0,'title':'交接'}
            first = _operate(core,args,binding,output_directory=root)
            repeat = _operate(core,args,binding,output_directory=root)
            self.assertEqual(first['report_id'],repeat['report_id'])
            read = _operate(core,{'operation':'read','report_id':first['report_id']},binding)
            self.assertEqual(read['document']['content'],'# 执行清单\n\n完整内容')
            self.assertEqual(read['document']['revision'],1)

    def test_import_checks_work_folder_scope_and_input(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root/'output').mkdir()
            (root/'output/check.md').write_text('result')
            (root/'outside.md').write_text('other')
            (root/'output/link.md').symlink_to(root/'outside.md')
            (root/'output/sub').symlink_to(root,target_is_directory=True)
            self.assertEqual(_output_bytes(root, 'output/check.md', 6)[1], b'result')
            for path in ('output/../outside.md', 'outside.md', 'output/link.md', 'output/sub/outside.md'):
                with self.subTest(path=path), self.assertRaises(ContractError):
                    _output_bytes(root, path, 100)
            with self.assertRaises(ContractError):
                _output_bytes(root, 'output/check.md', 5)
            args = {'operation':'write','path':'output/check.md','title':'检查','base_revision':0}
            with self.assertRaises(ContractError):
                _operate(None,args,{})
            with self.assertRaises(ContractError):
                _operate(None,{**args,'content':'different'},{},output_directory=root)

    def test_attachment_accepts_a_title_and_uses_the_report_revision(self):
        from PIL import Image
        from runteams_core.documents import rich_documents
        from runteams_core.documents.document_service import Documents
        from runteams_core.storage import device_data
        from runteams_core.storage.repository import Repository
        from runteams_core.work.device_work import DeviceWorkStorage

        scope = {'storage_kind':'local','library_id':'test','storage_namespace':'test'}
        with TemporaryDirectory() as directory, patch.object(device_data,'root',return_value=Path(directory)), \
                patch.object(device_data,'identity',return_value=scope), patch.object(device_data,'personal',return_value=True):
            root = Path(directory)
            storage = DeviceWorkStorage()
            core = Documents()
            core.root = root / 'work'
            core.repository = Repository(storage.path, storage=storage)
            binding = {'schema':'runteams.work-report/v1','workflow_id':7}
            first = _operate(core, {'operation':'write','title':'检查汇报',
                                   'content':'已核对界面。','base_revision':0}, binding)
            (root / 'output').mkdir()
            Image.new('RGB', (8, 6)).save(root / 'output/V001.png')
            Image.new('RGB', (6, 8)).save(root / 'output/V002.png')
            attach = {'operation':'attach_image','report_id':first['report_id'],
                      'base_revision':1,'path':'output/V001.png','title':'V001 中文界面'}

            with self.assertRaisesRegex(ContractError, 'base_revision'):
                _operate(core, {**attach, 'revision':1}, binding, output_directory=root)
            saved = _operate(core, attach, binding, output_directory=root)
            repeat = _operate(core, attach, binding, output_directory=root)
            self.assertEqual(saved['document']['revision'], 2)
            self.assertEqual(repeat['document']['revision'], 2)
            self.assertEqual(saved['document']['name'], '检查汇报')
            detail = core.document_detail(first['report_id'])
            media = rich_documents.validate(detail['content'])['blocks'][-1]
            self.assertEqual(media['props']['name'], 'V001 中文界面')
            self.assertEqual(media['props']['assetId'], saved['image']['asset_id'])

            stale = _operate(core, {**attach, 'path':'output/V002.png'}, binding, output_directory=root)
            self.assertTrue(stale['conflict'])
            self.assertEqual(stale['current_revision'], 2)

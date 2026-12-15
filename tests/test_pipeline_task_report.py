"""Task reports have one durable identity and preserve stage report history."""
from base64 import b64decode
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory, gettempdir
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from runteams_core.application.http.local_document_http import dispatch as document_http
from runteams_core.application.local_work_core import LocalWorkCore
from runteams_core.pipelines.source_pipeline_operations import dispatch
from runteams_core.documents import rich_document_assets, rich_documents
from runteams_core.documents.document_export import export_document
from runteams_core.documents.document_service import Documents
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import pipeline_task_delivery, pipeline_task_report, source_pipeline_flow
from runteams_core.storage import device_data
from runteams_core.storage.repository import Repository
from runteams_core.work import device_work, mobile_files


class PipelineTaskReportTests(unittest.TestCase):
    def test_failed_completion_projection_keeps_accepted_work(self):
        reference = {'local_test': 'pipeline'}
        scope = {'storage_kind': 'local', 'library_id': 'retry', 'storage_namespace': 'retry'}
        with TemporaryDirectory() as directory, \
                patch.object(device_data, 'root', return_value=Path(directory)), \
                patch.object(device_data, 'identity', return_value=scope), \
                patch.object(device_data, 'personal', return_value=True), \
                patch.object(pipeline_task_report.pipeline_references, 'checked_reference', side_effect=lambda value: value):
            storage = device_work.DeviceWorkStorage()
            core = Documents()
            core.root = Path(directory) / 'work'
            core.repository = Repository(storage.path, storage=storage)
            frozen = {'employee_reference': {}, 'pipeline_work': {'reference': reference, 'asset': {
                'pipeline': {'positions': [{'key': 'design', 'name': 'Design'}]}}}, 'pipeline_lineage': []}
            with patch.object(pipeline_task_report, '_compose', side_effect=ContractError('Delivery unavailable')), \
                    self.assertLogs(pipeline_task_report.__name__, level='WARNING'):
                with core.repository.connect() as connection:
                    task = connection.execute("INSERT INTO tasks(employee_reference,title,payload_json,state,created_at,updated_at)"
                                              " VALUES('{}','Delivery','{}','ready','','')").lastrowid
                    workflow = connection.execute("INSERT INTO workflow_runs(task_id,state,cursor_key,snapshot_json,created_at,updated_at)"
                                                  " VALUES(?,'ready','design',?,'','')", (task, json.dumps(frozen))).lastrowid
                    source_pipeline_flow._save(core, connection, source_pipeline_flow._row(connection, workflow), frozen, 'completed')
            with core.repository.read_snapshot() as connection:
                self.assertEqual(source_pipeline_flow._row(connection, workflow)['state'], 'completed')
                self.assertTrue(pipeline_task_report.delivery_pending(connection, workflow))
            receipt = pipeline_task_report.open_report(core, reference, workflow)
            self.assertGreater(receipt['document_id'], 0)
            with core.repository.read_snapshot() as connection:
                self.assertFalse(pipeline_task_report.delivery_pending(connection, workflow))

    def test_followup_distinguishes_zero_from_a_missing_metric(self):
        update = {'observed_at': '2026-11-20T15:00:00Z', 'source_url': 'https://example.com/post',
                  'content': 'Public observation', 'metrics': {'comments': 0, 'views': None}}
        document = pipeline_task_report.add_followup({'blocks': []}, update, {})
        text = document['blocks'][0]['props']['text']
        self.assertIn('comments · 0', text)
        self.assertIn('views · —', text)

    def test_forwarding_a_report_keeps_the_original_producers_exact_version(self):
        from runteams_core.pipelines.pipeline_task_delivery import _report
        pin = {'report_id': 20, 'artifact_id': 21, 'revision': 2, 'sha256': 'expected'}
        published = {**pin, 'id': 20}
        other = {**published, 'id': 31, 'artifact_id': 31}
        runs = [(10, {'output': {'receipt': pin}, 'report_references': [published]}),
                (11, {'output': {'receipt': pin}, 'report_references': [other]})]
        self.assertEqual(_report({'output': 'receipt'}, runs), (10, published))
        runs[-1][1]['output']['receipt'] = {**pin, 'sha256': 'changed'}
        self.assertIsNone(_report({'output': 'receipt'}, runs))

    def test_completed_delivery_uses_one_document_with_exact_accepted_content(self):
        png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jkf8AAAAASUVORK5CYII='
        reference = {'local_test': 'pipeline'}
        scope = {'storage_kind': 'local', 'library_id': 'test', 'storage_namespace': 'test'}
        policy = {'parameter': 'goal', 'goals': {'package': ['cover']},
                  'sections': {'cover': {'title': '头图', 'output': 'cover.report'}}}
        for existing in (False, True):
            with self.subTest(existing=existing), TemporaryDirectory(dir=Path(gettempdir()).resolve()) as directory, \
                    patch.object(device_data, 'root', return_value=Path(directory)), \
                    patch.object(device_data, 'identity', return_value=scope), \
                    patch.object(device_data, 'personal', return_value=True), \
                    patch.object(pipeline_task_report.pipeline_references, 'checked_reference', side_effect=lambda value: value):
                storage = device_work.DeviceWorkStorage()
                core = Documents()
                core.root = Path(directory) / 'work'
                core.repository = Repository(storage.path, storage=storage)
                frozen = {'schema': 'runteams.employee-chat-work/v1', 'employee_reference': {}, 'package': {}, 'pipeline_work': {'reference': reference, 'asset': {'pipeline': {
                    'positions': [{'key': 'design', 'name': '设计'}], 'delivery': policy}}},
                    'pipeline_input': {'parameters': {'goal': 'package'}}}
                timestamp = '2026-11-06T06:00:00+00:00'
                with core.repository.connect() as connection:
                    task = connection.execute('INSERT INTO tasks(employee_reference,title,payload_json,state,created_at,updated_at) '
                        "VALUES('{}','最终交付','{}','ready',?,?)", (timestamp, timestamp)).lastrowid
                    workflow = connection.execute('INSERT INTO workflow_runs(task_id,state,cursor_key,snapshot_json,created_at,updated_at) '
                        "VALUES(?,'ready','design',?,?,?)", (task, json.dumps(frozen), timestamp, timestamp)).lastrowid
                original = pipeline_task_report.open_report(core, reference, workflow) if existing else None
                stage = core.create_agent_document('阶段汇报', '验收稿')
                attachment = {'name': 'cover.png', 'type': 'image/png', 'data': png}
                png_id = rich_document_assets.upload(core, stage['id'], attachment)['id']
                doc = rich_documents.from_markdown('验收稿。 [退修单](runteams://document/123)\n\n## 岗位交接记录\n逐帧复核')
                doc['blocks'].append({'id': 'image', 'type': 'image', 'props': {'assetId': png_id}, 'children': []})
                accepted = rich_documents.write(core, name=stage['name'], document=doc,
                    document_id=stage['id'], base_revision=stage['revision'], author='agent')
                prepare = rich_document_assets.prepare_task_attachments

                def unrelated_write():
                    with core.repository.connect() as connection:
                        core.repository.event('other-workflow', 'test.write_during_report', {}, connection=connection)

                def prepare_while_other_work_can_commit(*args, **kwargs):
                    with core.repository.read_snapshot() as reader:
                        self.assertEqual(source_pipeline_flow._row(reader, workflow)['state'], 'completed')
                        self.assertTrue(pipeline_task_report.delivery_pending(reader, workflow))
                    with ThreadPoolExecutor(max_workers=1) as pool:
                        pool.submit(unrelated_write).result(timeout=3)
                    return prepare(*args, **kwargs)

                with patch.object(rich_document_assets, 'prepare_task_attachments', side_effect=prepare_while_other_work_can_commit), \
                        core.repository.definition_lock(), core.repository.connect() as connection:
                    for attempt in (1, 2):
                        run = connection.execute('INSERT INTO employee_runs(workflow_run_id,position_key,attempt,state,input_json,'
                            "output_json,created_at,updated_at) VALUES(?,'design',?,'completed','{}','{}',?,?)",
                            (workflow, attempt, timestamp, timestamp)).lastrowid
                    meta = json.loads(connection.execute('SELECT meta_json FROM artifacts WHERE id=?', (accepted['id'],)).fetchone()[0])
                    meta['work_report'] = {'workflow_id': workflow, 'employee_run_id': run}
                    connection.execute('UPDATE artifacts SET meta_json=? WHERE id=?', (json.dumps(meta), accepted['id']))
                    ref = {'report_id': stage['id'], 'artifact_id': accepted['id'],
                           'revision': accepted['revision'], 'sha256': meta['sha256']}
                    output = {'output': {'cover': {'report': ref}}, 'report_references': [{**ref, 'id': stage['id']}]}
                    connection.execute('UPDATE employee_runs SET output_json=? WHERE id=?', (json.dumps(output), run))
                    frozen['pipeline_lineage'] = [run]
                    row = source_pipeline_flow._row(connection, workflow)
                    source_pipeline_flow._save(core, connection, row, frozen, 'completed')
                persisted = pipeline_task_report.final_delivery_reference(core, {'task_id': task, 'task': {'title': '最终交付'}})
                self.assertIsNotNone(persisted)
                materialized = core.document_detail(persisted['id'], refresh_task_report=False)
                self.assertIn('验收稿', materialized['content'])
                receipt = pipeline_task_report.open_report(core, reference, workflow)
                self.assertEqual(receipt['revision'], materialized['revision'])
                self.assertEqual(pipeline_task_report.open_report(core, reference, workflow), receipt)
                self.assertEqual(pipeline_task_report.final_delivery_reference(core, {'task_id': task, 'task': {'title': '最终交付'}}),
                                 {'id': receipt['document_id'], 'name': '最终交付'})
                if original:
                    self.assertEqual(receipt['document_id'], original['document_id'])
                final = core.document_detail(receipt['document_id'])
                self.assertFalse(final['editable'])
                data, name, _ = export_document(core, final)
                exported = json.loads(data)
                self.assertEqual(name, '最终交付.json')
                self.assertIn('验收稿', data.decode())
                self.assertNotIn('runteams://document/123', data.decode())
                self.assertEqual(list(exported['assets'].values()), [attachment])
                self.assertNotIn(png_id, exported['assets'])

                # The mobile catalog uses the same accepted attachment and canonical task report.
                stage_artifact = {'id': accepted['id'], 'created_at': timestamp,
                                  'meta_json': {'purpose': 'document', 'revision_of': stage['id']}}
                with patch('runteams_core.employees.employee_chat_work.work_artifacts', return_value=([stage_artifact], {})):
                    with core.repository.read_snapshot() as connection:
                        published = pipeline_task_delivery.task_deliveries(
                            core, connection, workflow, frozen, 'completed', 'design', [stage_artifact])
                        mobile = mobile_files.documents(core, connection, [workflow])[workflow]
                    self.assertEqual([row['id'] for row in mobile],
                                     [f'{workflow}/{row["id"]}' for row in published['files']] + [f'{workflow}/report'])
                    self.assertEqual([row['name'] for row in mobile], ['cover.png', '最终交付'])
                    with mobile_files._transfer_source(core, workflow, mobile[0]['id']) as (source, _):
                        self.assertEqual(source[0].read(), b64decode(png.split(',', 1)[1]))
                    with self.assertRaises(ContractError):
                        mobile_files.read_document(core, workflow, f'{workflow}/{accepted["id"]}', 0)
                    self.assertIn('验收稿', mobile_files.read_document(core, workflow, f'{workflow}/report', 0)['document']['content'])

                # A team without a declared delivery layout uses the same root and pinned file.
                del frozen['pipeline_work']['asset']['pipeline']['delivery']
                with core.repository.connect() as connection:
                    connection.execute('UPDATE workflow_runs SET snapshot_json=? WHERE id=?', (json.dumps(frozen), workflow))
                merged = pipeline_task_report.open_report(core, reference, workflow)
                self.assertEqual(merged['document_id'], receipt['document_id'])
                self.assertGreater(merged['revision'], receipt['revision'])
                structured = core.document_detail(merged['document_id'])
                data, _, _ = export_document(core, structured)
                self.assertIn('验收稿', data.decode())
                self.assertEqual(list(json.loads(data)['assets'].values()), [attachment])
                self.assertEqual(merged, pipeline_task_report.open_report(core, reference, workflow))

                self.assertNotIn('逐帧复核', data.decode())
                edited = pipeline_task_report.revise_text(core, reference, workflow, merged['revision'], '可用头图')
                self.assertEqual(edited['document_id'], merged['document_id'])
                self.assertEqual(edited, pipeline_task_report.open_report(core, reference, workflow))
                self.assertEqual(edited, pipeline_task_report.revise_text(core, reference, workflow, merged['revision'], '可用头图'))
                with self.assertRaises(ContractError):
                    pipeline_task_report.revise_text(core, reference, workflow, merged['revision'], '过时的修改')
                data, _, _ = export_document(core, core.document_detail(edited['document_id']))
                self.assertIn('可用头图', data.decode())
                self.assertNotIn('验收稿', data.decode())
                self.assertEqual(list(json.loads(data)['assets'].values()), [attachment])
                self.assertIn('逐帧复核', core.document_detail(accepted['id'])['content'])

                from runteams_core.storage.device_work_retention import delete_document

                key = f"attachment:{stage['id']}:{png_id}"
                asset_path = core.root / 'artifacts' / 'rich-assets' / (png_id + '.json')
                route = f'/api/device/work/workflows/{workflow}/delivery-attachments/trash'
                self.assertTrue(document_http(core, 'POST', route, {'key': key}).payload['ok'])
                first = next(item for item in core.document_trash_catalog() if item['title'] == 'cover.png')
                with core.repository.read_snapshot() as connection:
                    self.assertEqual(pipeline_task_delivery.files_for_task(core, connection, workflow, frozen, 'completed', 'design'), [])
                core.restore_document(first['id'])
                with core.repository.read_snapshot() as connection:
                    self.assertEqual([item['id'] for item in pipeline_task_delivery.files_for_task(
                        core, connection, workflow, frozen, 'completed', 'design')], [key])
                self.assertTrue(document_http(core, 'POST', route, {'key': key}).payload['ok'])
                removed = next(item for item in core.document_trash_catalog() if item['title'] == 'cover.png')
                delete_document(core, removed['id'])
                self.assertTrue(asset_path.is_file())
                with core.repository.read_snapshot() as connection:
                    self.assertEqual(pipeline_task_delivery.files_for_task(core, connection, workflow, frozen, 'completed', 'design'), [])

                report_id = edited['document_id']
                report_paths = {Path(core.artifact(item['id'])['ref']) for item in core.document_revisions(report_id)}
                report_assets = {core.repository.storage.file_path(ref) for item in core.document_revisions(report_id)
                                 for ref in core.artifact(item['id'])['meta_json'].get('rich_asset_refs', [])}
                self.assertTrue(report_assets)
                core.trash_document(report_id)
                self.assertTrue(all(path.is_file() for path in report_paths))
                with core.repository.read_snapshot() as connection:
                    self.assertFalse(pipeline_task_delivery.task_deliveries(
                        core, connection, workflow, frozen, 'completed', 'design', [stage_artifact])['show_report'])
                with self.assertRaises(ContractError):
                    pipeline_task_report.open_report(core, reference, workflow)
                core.restore_document(report_id)
                self.assertEqual(pipeline_task_report.open_report(core, reference, workflow)['document_id'], report_id)
                with core.repository.read_snapshot() as connection:
                    self.assertTrue(pipeline_task_delivery.task_deliveries(
                        core, connection, workflow, frozen, 'completed', 'design', [stage_artifact])['show_report'])
                core.trash_document(report_id)
                delete_document(core, report_id)
                self.assertFalse(any(path.exists() for path in report_paths | set(map(Path, report_assets))))
                with self.assertRaises(ContractError):
                    pipeline_task_report.open_report(core, reference, workflow)
                core.trash_document(stage['id'])
                delete_document(core, stage['id'])
                self.assertFalse(asset_path.exists())

    def test_literal_handoff_heading_in_example_is_preserved(self):
        from runteams_core.pipelines.pipeline_task_delivery import delivery_markdown
        text = '交付示例\n\n```md\n## 岗位交接记录\n```\n\n> ## 岗位交接记录'
        self.assertEqual(delivery_markdown(text + '\n\n## Internal handoff notes\nprivate'), text)

    def test_finished_task_leads_with_the_last_report_and_folds_the_process(self):
        reference = {'local_test': 'pipeline'}
        scope = {'storage_kind': 'local', 'library_id': 'test', 'storage_namespace': 'test'}
        with TemporaryDirectory(dir=Path(gettempdir()).resolve()) as directory, \
                patch.object(device_data, 'root', return_value=Path(directory)), \
                patch.object(device_data, 'identity', return_value=scope), \
                patch.object(device_data, 'personal', return_value=True), \
                patch.object(pipeline_task_report.pipeline_references, 'checked_reference', side_effect=lambda value: value):
            core = LocalWorkCore()
            core.root = Path(directory) / 'work'
            positions = [{'key': 'collect', 'name': '检索'}, {'key': 'curate', 'name': '归档'}]
            frozen = {'pipeline_work': {'reference': reference, 'asset': {'pipeline': {
                'positions': positions, 'states': [{'key': 'done', 'kind': 'done', 'name': '已完成'}]}}},
                'pipeline_input': {'objective': '采集热门条目'}, 'pipeline_lineage': []}
            timestamp = '2026-12-09T00:00:00+00:00'
            with core.repository.connect() as connection:
                task = connection.execute("INSERT INTO tasks(employee_reference,title,payload_json,state,created_at,updated_at) "
                                          "VALUES('{}','热门条目','{}','ready',?,?)", (timestamp, timestamp)).lastrowid
                workflow = connection.execute("INSERT INTO workflow_runs(task_id,state,cursor_key,snapshot_json,created_at,updated_at) "
                                              "VALUES(?,'running','collect',?,?,?)", (task, json.dumps(frozen), timestamp, timestamp)).lastrowid
            stages = []
            for key, title, document in (
                    ('collect', '检索记录', rich_documents.from_markdown('抓到 6 条。\n\n## 岗位交接记录\n后端 BAD_INPUT')),
                    ('curate', '采集报告', {'schema': rich_documents.SCHEMA, 'sources': {
                        'github': {'label': 'GitHub', 'data': [{'项目': 'a/b', 'Star': 3}]}}, 'blocks': [
                        {'id': 'lead', 'type': 'markdown', 'props': {'text': '**结论**：编码智能体最热。'}, 'children': []},
                        {'id': 'count', 'type': 'metric', 'props': {'label': '有效条目', 'value': '6'}, 'children': []},
                        {'id': 'table', 'type': 'dataTable', 'props': {'source': 'github', 'title': 'GitHub'}, 'children': []},
                        {'id': 'notes', 'type': 'markdown', 'props': {'text': '## 数据口径\n快照\n\n## 岗位交接记录\n412'}, 'children': []}]})):
                stage = core.create_agent_document(title, '草稿')
                saved = rich_documents.write(core, name=title, document=document, document_id=stage['id'],
                                             base_revision=stage['revision'], author='agent')
                with core.repository.connect() as connection:
                    run = connection.execute("INSERT INTO employee_runs(workflow_run_id,position_key,attempt,state,input_json,"
                                             "output_json,created_at,updated_at) VALUES(?,?,1,'completed','{}','{}',?,?)",
                                             (workflow, key, timestamp, timestamp)).lastrowid
                    meta = json.loads(connection.execute('SELECT meta_json FROM artifacts WHERE id=?', (saved['id'],)).fetchone()[0])
                    meta['work_report'] = {'workflow_id': workflow, 'employee_run_id': run}
                    connection.execute('UPDATE artifacts SET meta_json=? WHERE id=?', (json.dumps(meta), saved['id']))
                    ref = {'id': stage['id'], 'artifact_id': saved['id'], 'revision': saved['revision'],
                           'sha256': meta['sha256'], 'name': title}
                    connection.execute('UPDATE employee_runs SET output_json=? WHERE id=?',
                                       (json.dumps({'output': {}, 'report_references': [ref]}), run))
                stages.append(run)
            frozen['pipeline_lineage'] = stages
            with core.repository.connect() as connection:
                connection.execute("UPDATE workflow_runs SET state='completed',cursor_key='done',snapshot_json=? WHERE id=?",
                                   (json.dumps(frozen), workflow))
            receipt = pipeline_task_report.open_report(core, reference, workflow)
            document = json.loads(core.document_detail(receipt['document_id'])['content'])
            blocks = document['blocks']
            self.assertEqual(blocks[0]['props']['text'], '**结论**：编码智能体最热。')
            self.assertEqual([block['type'] for block in blocks[:3]], ['markdown', 'metric', 'dataTable'])
            self.assertEqual(document['sources'][blocks[2]['props']['source']]['data'], [{'项目': 'a/b', 'Star': 3}])
            self.assertNotIn('heading', [block['type'] for block in blocks])
            self.assertFalse(any(block['id'] == 'task-report-body' for block in blocks))
            self.assertEqual([block['type'] for block in blocks], ['markdown', 'metric', 'dataTable', 'markdown'])
            self.assertNotIn('抓到 6 条', json.dumps(document, ensure_ascii=False))
            self.assertNotIn('采集热门条目', json.dumps(document, ensure_ascii=False))
            text = json.dumps(document, ensure_ascii=False)
            self.assertNotIn('412', text)
            self.assertNotIn('BAD_INPUT', text)
            self.assertNotIn('当前环节', text)
            self.assertEqual(text.count('编码智能体最热'), 1)

    def test_delivery_sections_keep_metrics_and_charts(self):
        document = {'schema': rich_documents.SCHEMA, 'sources': {'rows': {'label': 'rows', 'data': [{'name': 'a', 'value': 1}]}},
                    'blocks': [{'id': 'm', 'type': 'metric', 'props': {'label': '条目', 'value': '1'}, 'children': []},
                               {'id': 'c', 'type': 'barChart', 'props': {'source': 'rows', 'x': 'name', 'y': 'value'}, 'children': []},
                               {'id': 'j', 'type': 'jsonData', 'props': {'source': 'rows'}, 'children': []}]}
        sources = {}
        parts = pipeline_task_delivery._blocks(None, document, 1, {'title': '结果', 'output': 'x'}, 'k', {}, sources)
        self.assertEqual([part['type'] for part in parts], ['metric', 'barChart', 'jsonData'])
        self.assertEqual(set(sources), {parts[1]['id'], parts[2]['id']})
        rich_documents.validate({'schema': rich_documents.SCHEMA, 'blocks': parts, 'sources': sources})

    def test_current_human_review_opens_video_and_audio_in_the_original_task_report(self):
        reference = {'local_test': 'pipeline'}
        scope = {'storage_kind': 'local', 'library_id': 'test', 'storage_namespace': 'test'}
        with TemporaryDirectory() as directory, \
                patch.object(device_data, 'root', return_value=Path(directory)), \
                patch.object(device_data, 'identity', return_value=scope), \
                patch.object(device_data, 'personal', return_value=True), \
                patch.object(pipeline_task_report.pipeline_references, 'checked_reference', side_effect=lambda value: value):
            core = LocalWorkCore()
            core.root = Path(directory) / 'work'
            frozen = {'pipeline_work': {'reference': reference, 'asset': {'pipeline': {
                'positions': [{'key': 'edit', 'name': '剪辑'}]}}}, 'pipeline_lineage': []}
            timestamp = '2026-11-30T00:00:00+00:00'
            with core.repository.connect() as connection:
                task = connection.execute(
                    "INSERT INTO tasks(employee_reference,title,payload_json,state,created_at,updated_at) "
                    "VALUES('{}','配音试跑','{}','ready',?,?)", (timestamp, timestamp)).lastrowid
                workflow = connection.execute(
                    "INSERT INTO workflow_runs(task_id,state,cursor_key,snapshot_json,created_at,updated_at) "
                    "VALUES(?,'ready','edit',?,?,?)", (task, json.dumps(frozen), timestamp, timestamp)).lastrowid
                run = connection.execute(
                    "INSERT INTO employee_runs(workflow_run_id,position_key,attempt,state,input_json,"
                    "output_json,created_at,updated_at) VALUES(?,'edit',1,'needs_human','{}','{}',?,?)",
                    (workflow, timestamp, timestamp)).lastrowid
            initial = pipeline_task_report.open_report(core, reference, workflow)
            stage = core.create_agent_document('候选成片', '请听旁白')
            files = [
                {'name': 'candidate.mp4', 'type': 'video/mp4', 'data': 'data:video/mp4;base64,AQID'},
                {'name': 'review.mp3', 'type': 'audio/mpeg', 'data': 'data:audio/mpeg;base64,BAUG'},
            ]
            document = rich_documents.from_markdown('请听旁白')
            for index, (block_type, file) in enumerate(zip(('video', 'file'), files)):
                asset = rich_document_assets.upload(core, stage['id'], file)
                document['blocks'].append({'id': f'review-{index}', 'type': block_type,
                    'props': {'assetId': asset['id'], 'name': file['name'], 'mime': file['type']}, 'children': []})
            saved = rich_documents.write(core, name=stage['name'], document=document,
                document_id=stage['id'], base_revision=stage['revision'], author='agent')
            with core.repository.connect() as connection:
                meta = json.loads(connection.execute('SELECT meta_json FROM artifacts WHERE id=?', (saved['id'],)).fetchone()[0])
                meta['work_report'] = {'workflow_id': workflow, 'employee_run_id': run}
                connection.execute('UPDATE artifacts SET meta_json=? WHERE id=?', (json.dumps(meta), saved['id']))
                report = {'id': stage['id'], 'artifact_id': saved['id'], 'revision': saved['revision'],
                          'sha256': meta['sha256'], 'name': stage['name']}
                connection.execute('UPDATE employee_runs SET output_json=? WHERE id=?',
                                   (json.dumps({'report_references': [report]}), run))
                frozen['pipeline_waiting'] = {'kind': 'result', 'position_key': 'edit', 'source_run_id': run}
                connection.execute("UPDATE workflow_runs SET state='needs_human',snapshot_json=? WHERE id=?",
                                   (json.dumps(frozen), workflow))

            pending = pipeline_task_report.open_report(core, reference, workflow)
            with core.repository.connect() as connection:
                rows = pipeline_task_delivery.files_for_task(core, connection, workflow, frozen, 'needs_human', 'edit')
                self.assertEqual([(item['name'], item['mime']) for item in rows],
                                 [(file['name'], file['type']) for file in files])
                self.assertTrue(all(item['document_id'] == stage['id'] for item in rows))
                self.assertEqual(pipeline_task_delivery.files_for_task(
                    core, connection, workflow, frozen, 'needs_human', 'another-stage'), [])
                work = {'id': workflow, 'state': 'needs_human', 'cursor_key': 'edit',
                        'employee_runs': [{'id': run, 'position_key': 'edit'}],
                        'artifacts': [{'id': 71, 'employee_run_id': run, 'purpose': 'evidence'},
                                      {'id': 72, 'employee_run_id': run+1},
                                      {'id': 73, 'employee_run_id': run, 'trashed_at': timestamp}]}
                def materials(snapshot, **changes):
                    return pipeline_task_delivery.review_materials(core, connection, {**work, **changes}, snapshot)
                items = materials(frozen)
                self.assertEqual(items[:2], rows)
                self.assertEqual([item['id'] for item in items[2:]], [71, saved['id']])
                self.assertEqual(items[-1]['review_revision'], saved['revision'])
                self.assertEqual(materials(frozen, cursor_key='another-stage'), [])
                pool = {**frozen, 'pipeline_work': {'position_key': 'edit', 'asset': {
                    'pipeline': {'states': [{'key': 'pending', 'kind': 'pool'}]}}}}
                self.assertEqual(materials(pool, cursor_key='pending'), items)
                self.assertEqual(materials(frozen, state='running'), [])
                approval = {'pipeline_waiting': {'kind': 'approval', 'position_key': 'review', 'source_run_id': run}}
                self.assertEqual(materials(approval, state='needs_approval', cursor_key='review'), items)
                feedback = {'run_id': run}
                self.assertEqual(materials({}, state='blocked', turn_feedback=feedback), items)
                self.assertEqual(materials({}, state='blocked'), [])
                self.assertEqual(materials({}, state='blocked', turn_feedback=feedback, id=workflow+1), [])
                with patch('runteams_core.work.delivery_trash.hidden_attachments', return_value={rows[0]['id']}):
                    self.assertEqual(materials({}, state='blocked', turn_feedback=feedback), items[1:])
                with patch.object(core, '_read_document_body', return_value='changed'):
                    self.assertEqual(materials(frozen), [work['artifacts'][0]])
                # A pending change may refer back to this exact checkpoint without resaving the files.
                pin = {'report_id': report['id'], **{k:report[k] for k in ('artifact_id','revision','sha256')}}
                proposal_run = connection.execute(
                    "INSERT INTO employee_runs(workflow_run_id,position_key,attempt,state,input_json,"
                    "output_json,created_at,updated_at) VALUES(?,'edit',2,'blocked','{}',?,?,?)",
                    (workflow, json.dumps({'output':{'draft':pin}}), timestamp, timestamp)).lastrowid
                proposal = {'pipeline_submission':{'proposed_change':{'label':'调整顺序'}},
                            'pipeline_waiting':{'kind':'result','position_key':'edit','source_run_id':proposal_run},
                            'pipeline_history':[{'snapshot':{'pipeline_work':{'position_key':'edit'},
                                'employee_run_id':run,'pipeline_applied_result':True}}]}
                def proposed_materials():
                    return materials(proposal, state='blocked', artifacts=[],
                                     employee_runs=[{'id':proposal_run,'position_key':'edit'}])
                self.assertEqual(proposed_materials(), [*rows, items[-1]])
                connection.execute("UPDATE employee_runs SET output_json=json_set(output_json,'$.output.draft.revision',999) "
                                   "WHERE id=?", (proposal_run,))
                self.assertEqual(proposed_materials(), [])
            self.assertEqual(pending['document_id'], initial['document_id'])
            self.assertEqual(pipeline_task_report.open_report(core, reference, workflow), pending)
            review = core.document_detail(pending['document_id'])
            blocks = json.loads(review['content'])['blocks']
            heading = next(block for block in blocks if block['type'] == 'heading')
            self.assertEqual(heading['content'][0]['text'], '待确认 · 候选成片')
            for block, file in zip((b for b in blocks if b['type'] in ('video', 'file')), files):
                download = rich_document_assets.read(core, pending['document_id'], block['props']['assetId'])
                self.assertEqual({key: download[key] for key in file}, file)
            self.assertEqual([b['type'] for b in blocks if b['type'] in ('video', 'file')], ['video', 'file'])
            self.assertEqual(frozen['pipeline_lineage'], [])

            del frozen['pipeline_waiting']
            with core.repository.connect() as connection:
                connection.execute("UPDATE workflow_runs SET state='running',snapshot_json=? WHERE id=?",
                                   (json.dumps(frozen), workflow))
            resumed = pipeline_task_report.open_report(core, reference, workflow)
            self.assertGreater(resumed['revision'], pending['revision'])
            self.assertNotIn('review.mp3', core.document_detail(resumed['document_id'])['content'])

    def test_repeat_open_revision_and_cleanup(self):
        self.check_report_language(False)

    def test_english_report_preserves_asset_names_and_original_objective(self):
        self.check_report_language(True)

    def check_report_language(self, english):
        with TemporaryDirectory() as directory:
            scope = {'storage_kind': 'local', 'library_id': 'test', 'storage_namespace': 'test'}
            root = Path(directory)
            with patch.object(device_data, 'root', return_value=root), \
                    patch.object(device_data, 'identity', return_value=scope), \
                    patch.object(device_data, 'personal', return_value=True):
                self.verify_report(root, english)

    def verify_report(self, root, english):
        core = LocalWorkCore()
        core.root = root / 'work'
        reference = {'local_test': 'pipeline'}
        frozen = {'pipeline_work': {'reference': reference, 'asset': {'pipeline': {
            'positions': [{'key': 'reviewer', 'name': '审查员'}]}}},
            'pipeline_input': {'objective': '审查交付物'}}
        if english:
            frozen['language_policy'] = {'communication_language': 'en'}
        timestamp = '2026-11-06T06:00:00+00:00'
        with core.repository.connect() as connection:
            task = connection.execute('INSERT INTO tasks(employee_id,title,payload_json,state,created_at,updated_at) '
                "VALUES(1,'验证任务','{}','ready',?,?)", (timestamp, timestamp)).lastrowid
            workflow = connection.execute('INSERT INTO workflow_runs(task_id,state,cursor_key,snapshot_json,created_at,updated_at) '
                "VALUES(?,'ready','reviewer',?,?,?)", (task, json.dumps(frozen), timestamp, timestamp)).lastrowid
            stage = connection.execute('INSERT INTO artifacts(name,ref,meta_json,created_at) VALUES(?,?,?,?)',
                ('审查记录', 'fixture.md', json.dumps({'work_report': {'schema': 'runteams.work-report/v1',
                 'workflow_id': workflow}, 'purpose': 'document'}), timestamp)).lastrowid

        with patch.object(pipeline_task_report.pipeline_references, 'checked_reference', side_effect=lambda value: value):
            with ThreadPoolExecutor(max_workers=3) as pool:
                receipts = list(pool.map(lambda _: pipeline_task_report.open_report(core, reference, workflow), range(3)))
            report_id = receipts[0]['document_id']
            self.assertTrue(all(receipt == {'document_id': report_id, 'revision': 1} for receipt in receipts))
            result, status = dispatch(core, 'task-report', {'reference': reference, 'workflow_id': workflow})
            self.assertEqual(status, 200)
            self.assertEqual(result['document_id'], report_id)
            links = result['device_page_ids']
            self.assertEqual({(link['resource'], link['id']) for link in links},
                             {('documents', str(report_id)), ('artifacts', str(report_id))})
            self.assertEqual({link['public_id'] for link in links},
                             {core.repository.storage.public_id('artifacts', report_id)})
            with self.assertRaises(PermissionError):
                pipeline_task_report.open_report(core, {'different': True}, workflow)

        report = core.document_detail(report_id)
        self.assertFalse(report['editable'])
        self.assertEqual(report['source'], rich_documents.TASK_REPORT_SOURCE)
        body = json.loads(report['content'])['blocks'][0]['props']['text']
        self.assertIn('Ready' if english else '等待开始', body)
        self.assertIn('审查交付物', body)
        self.assertIn('审查员', body)
        self.assertEqual(report['name'], '验证任务')
        self.assertNotIn(f'runteams://document/{stage}', body)
        with self.assertRaises(ContractError):
            rich_documents.write(core, name='覆盖', document=rich_documents.from_markdown('覆盖'),
                                 document_id=report_id, base_revision=1)
        core.trash_document(report_id)
        self.assertIsNone(core.document_detail(report_id))
        core.restore_document(report_id)

        with core.repository.connect() as connection:
            marker = {'task_id': task, 'workflow_id': workflow}
            with self.assertRaises(sqlite3.IntegrityError):
                connection.execute('INSERT INTO artifacts(id,name,ref,meta_json,created_at) VALUES(?,?,?,?,?)',
                    (report_id + 1, '重复汇报', 'duplicate.json', json.dumps({'source': rich_documents.TASK_REPORT_SOURCE,
                      'pipeline_task_report': marker, 'revision_of': report_id + 1}), timestamp))
            connection.execute("UPDATE workflow_runs SET state='completed' WHERE id=?", (workflow,))
        revised = core.document_detail(report_id)
        self.assertEqual((revised['document_root_id'], revised['revision']), (report_id, 2))
        self.assertIn('Completed' if english else '已完成', revised['content'])
        self.assertEqual(core.document_detail(report_id)['revision'], 2)
        self.assertIn('Ready' if english else '等待开始', core.historical_document_detail(report_id)['content'])
        with core.repository.connect() as connection:
            self.assertEqual(connection.execute('PRAGMA user_version').fetchone()[0], device_work.VERSION)
            connection.execute('DELETE FROM workflow_runs WHERE id=?', (workflow,))
            connection.execute('DELETE FROM tasks WHERE id=?', (task,))
            self.assertFalse(connection.execute('SELECT 1 FROM artifacts WHERE id IN (?,?)',
                                                (report_id, revised['id'])).fetchone())
            self.assertTrue(connection.execute('SELECT 1 FROM artifacts WHERE id=?', (stage,)).fetchone())


if __name__ == '__main__':
    unittest.main()

"""Semantic title decoupling and anti-prefix normalization across tasks, reports, and runs."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory, gettempdir
import unittest
from unittest.mock import patch

from runteams_core.application.local_work_core import LocalWorkCore
from runteams_core.documents import rich_documents
from runteams_core.pipelines import (
    pipeline_task_delivery,
    pipeline_task_report,
    source_pipeline_settings,
    source_pipeline_workspace,
)
from runteams_core.storage import device_data
from runteams_core.work import mobile_files
from runteams_core.work.work_titles import (
    clean_agent_title,
    distinct_report_title,
    execution_outcome_title,
    scheduled_run_title,
)


class WorkTitlesTests(unittest.TestCase):
    def test_clean_agent_title_strips_redundant_owner_and_stem_prefixes(self):
        self.assertEqual(
            clean_agent_title('全网数据采集流水线 | GitHub 与 B 站各 3 条', '全网数据采集流水线'),
            'GitHub 与 B 站各 3 条',
        )
        self.assertEqual(
            clean_agent_title('全网数据采集：GitHub 与 B 站各 3 条（深挖 2 条）', '全网数据采集流水线'),
            'GitHub 与 B 站各 3 条（深挖 2 条）',
        )
        self.assertEqual(
            clean_agent_title('去重清洗与归档员 - openclaw 39 万 Star 领跑', '去重清洗与归档员'),
            'openclaw 39 万 Star 领跑',
        )
        self.assertEqual(
            clean_agent_title(
                '全网数据采集流水线 | 去重清洗与归档 | openclaw 39 万 Star 领跑',
                '全网数据采集流水线',
                '去重清洗与归档',
            ),
            'openclaw 39 万 Star 领跑',
        )
        self.assertEqual(clean_agent_title('GitHub 与 B 站各 3 条', '全网数据采集流水线'), 'GitHub 与 B 站各 3 条')

    def test_clean_agent_title_inverts_or_strips_compound_topic_boilerplate_prefixes(self):
        self.assertEqual(
            clean_agent_title('AI Agent 高热条目采集 | GitHub 与 B 站', '全网数据采集流水线'),
            'GitHub 与 B 站 · AI Agent',
        )
        self.assertEqual(
            clean_agent_title('AI Agent 高热条目采集 | GitHub 与 B 站各 3 条（深挖 2 条）', '全网数据采集流水线'),
            'GitHub 与 B 站各 3 条（深挖 2 条） · AI Agent',
        )
        self.assertEqual(
            clean_agent_title('AI Agent 高热条目采集 | GitHub 与 B 站 AI Agent 榜单', '全网数据采集流水线'),
            'GitHub 与 B 站 AI Agent 榜单',
        )
        self.assertEqual(
            clean_agent_title('高热条目采集：GitHub 与 B 站各 3 条', '全网数据采集流水线'),
            'GitHub 与 B 站各 3 条',
        )
        self.assertEqual(
            clean_agent_title('AI Agent Collection Report - GitHub & Bilibili Top 3', 'Data Pipeline'),
            'GitHub & Bilibili Top 3 · AI Agent',
        )
        self.assertEqual(
            clean_agent_title('Fix crash: null pointer in login', 'Engineering Team'),
            'Fix crash: null pointer in login',
        )
        self.assertEqual(
            clean_agent_title(
                'Auth module: migrate token refresh',
                'Engineering Team',
                shared_prefixes=('auth module',),
            ),
            'migrate token refresh · Auth module',
        )

    def test_distinct_report_title_rejects_generic_placeholders_and_strips_task_prefix(self):
        positions = ('通道规划与检索', '深挖与正文提取', '去重清洗与归档')
        for placeholder in ('阶段汇报', '工作汇报', '任务报告', '去重清洗与归档', '去重清洗与归档报告', 'Stage Report'):
            self.assertEqual(distinct_report_title(placeholder, position_names=positions), '')
        self.assertEqual(
            distinct_report_title(
                'GitHub 与 B 站各 3 条｜openclaw 39 万 Star 领跑，B 站实操破百万播放',
                position_names=positions,
                task_title='GitHub 与 B 站各 3 条',
                pipeline_name='全网数据采集流水线',
            ),
            'openclaw 39 万 Star 领跑，B 站实操破百万播放',
        )

    def test_execution_outcome_title_prefers_explicit_title_or_concise_v1_clause(self):
        positions = ('去重清洗与归档',)
        self.assertEqual(
            execution_outcome_title(
                {'title': '去重清洗与归档：归档 6 条 GitHub 与 B 站条目'},
                position_names=positions,
                task_title='GitHub 与 B 站各 3 条',
                pipeline_name='全网数据采集流水线',
            ),
            '归档 6 条 GitHub 与 B 站条目',
        )
        self.assertEqual(
            execution_outcome_title(
                {
                    'schema': 'runteams.work-result/v1',
                    'summary': '已归档 GitHub 与 B 站共 6 条热门条目：剔除 4 条噪声。',
                },
                position_names=positions,
                state='completed',
            ),
            '已归档 GitHub 与 B 站共 6 条热门条目',
        )
        self.assertEqual(
            execution_outcome_title({'title': '阶段汇报'}, position_names=positions),
            '',
        )

    def test_scheduled_run_title_leads_with_compact_batch_timestamp(self):
        daily = scheduled_run_title(
            '竞品定价巡检',
            '2026-12-10T01:00:00+00:00',
            schedule_kind='daily',
            schedule_config={'timezone': 'Asia/Shanghai', 'time': '09:00'},
        )
        self.assertEqual(daily, '12-10 · 竞品定价巡检')
        self.assertEqual(
            scheduled_run_title(
                daily,
                '2026-12-10T01:00:00+00:00',
                schedule_kind='daily',
                schedule_config={'timezone': 'Asia/Shanghai'},
            ),
            daily,
        )
        interval = scheduled_run_title(
            '高频通道巡检',
            '2026-12-10T06:30:00+00:00',
            schedule_kind='interval',
            schedule_config={'timezone': 'Asia/Shanghai'},
        )
        self.assertEqual(interval, '12-10 14:30 · 高频通道巡检')

    def test_completed_pipeline_projects_distinct_card_deliverable_and_run_titles(self):
        reference = {'local_test': 'collect-pipeline'}
        scope = {'storage_kind': 'local', 'library_id': 'test', 'storage_namespace': 'test'}
        with TemporaryDirectory(dir=Path(gettempdir()).resolve()) as directory, \
                patch.object(device_data, 'root', return_value=Path(directory)), \
                patch.object(device_data, 'identity', return_value=scope), \
                patch.object(device_data, 'personal', return_value=True), \
                patch.object(pipeline_task_report.pipeline_references, 'checked_reference', side_effect=lambda v: v):
            core = LocalWorkCore()
            core.root = Path(directory) / 'work'
            positions = [
                {'key': 'collect', 'name': '通道规划与检索'},
                {'key': 'curate', 'name': '去重清洗与归档'},
            ]
            frozen = {
                'pipeline_work': {
                    'reference': reference,
                    'position_key': 'curate',
                    'asset': {
                        'pipeline': {
                            'name': '全网数据采集流水线',
                            'positions': positions,
                            'states': [{'key': 'done', 'kind': 'done', 'name': '已完成'}],
                        }
                    },
                },
                'pipeline_input': {'objective': '抓取 GitHub 与 B 站各 3 条 AI Agent 热门条目'},
                'pipeline_lineage': [],
            }
            ts = '2026-12-10T07:00:00+00:00'
            card_title = 'GitHub 与 B 站各 3 条（深挖 2 条）'
            report_title = 'openclaw 39 万 Star 领跑，B 站实操教程破百万播放'
            run_title = '去重归档 6 条 GitHub 与 B 站条目（含 2 条深挖）'

            with core.repository.connect() as connection:
                task_id = connection.execute(
                    "INSERT INTO tasks(employee_reference,title,payload_json,state,created_at,updated_at) "
                    "VALUES('{}',?,'{}','ready',?,?)",
                    (card_title, ts, ts),
                ).lastrowid
                workflow_id = connection.execute(
                    "INSERT INTO workflow_runs(task_id,state,cursor_key,snapshot_json,created_at,updated_at) "
                    "VALUES(?,'running','collect',?,?,?)",
                    (task_id, json.dumps(frozen), ts, ts),
                ).lastrowid

            pipeline_task_report.open_report(core, reference, workflow_id)

            stage_doc = core.create_agent_document(report_title, '结论正文')
            saved_doc = rich_documents.write(
                core,
                name=report_title,
                document=rich_documents.from_markdown('GitHub 前三均为 14 万 Star 以上框架。'),
                document_id=stage_doc['id'],
                base_revision=stage_doc['revision'],
                author='agent',
            )
            with core.repository.connect() as connection:
                run_id = connection.execute(
                    "INSERT INTO employee_runs(workflow_run_id,position_key,attempt,state,input_json,output_json,created_at,updated_at) "
                    "VALUES(?,'curate',1,'completed',?,?,?,?)",
                    (workflow_id, json.dumps({'pipeline_work': frozen['pipeline_work']}), '{}', ts, ts),
                ).lastrowid
                meta = json.loads(
                    connection.execute('SELECT meta_json FROM artifacts WHERE id=?', (saved_doc['id'],)).fetchone()[0]
                )
                meta['work_report'] = {'workflow_id': workflow_id, 'employee_run_id': run_id}
                connection.execute('UPDATE artifacts SET meta_json=? WHERE id=?', (json.dumps(meta), saved_doc['id']))
                ref = {
                    'id': stage_doc['id'],
                    'artifact_id': saved_doc['id'],
                    'revision': saved_doc['revision'],
                    'sha256': meta['sha256'],
                    'name': report_title,
                }
                output = {
                    'title': run_title,
                    'summary': 'GitHub 前三均为 14 万 Star 以上框架。',
                    'output': {},
                    'report_references': [ref],
                }
                connection.execute('UPDATE employee_runs SET output_json=? WHERE id=?', (json.dumps(output), run_id))
                frozen['pipeline_lineage'] = [run_id]
                frozen['pipeline_submission'] = {'result': output, 'reports': [ref]}
                connection.execute(
                    "UPDATE workflow_runs SET state='completed',cursor_key='done',snapshot_json=? WHERE id=?",
                    (json.dumps(frozen), workflow_id),
                )

            receipt = pipeline_task_report.open_report(core, reference, workflow_id)
            doc_detail = core.document_detail(receipt['document_id'])
            self.assertEqual(doc_detail['name'], report_title)

            delivery_ref = pipeline_task_report.final_delivery_reference(
                core, {'task_id': task_id, 'task': {'title': card_title}}
            )
            self.assertEqual(delivery_ref, {'id': receipt['document_id'], 'name': report_title})

            with core.repository.read_snapshot() as connection:
                deliveries = pipeline_task_delivery.task_deliveries(
                    core, connection, workflow_id, frozen, 'completed', 'done', []
                )
                self.assertEqual(deliveries['report_name'], report_title)

                overview = source_pipeline_settings._overview_record(
                    core,
                    connection,
                    {
                        'id': workflow_id,
                        'state': 'completed',
                        'title': card_title,
                        'created_at': ts,
                        'updated_at': ts,
                        'project_name': '',
                    },
                    task_id,
                    frozen,
                    [],
                )
                self.assertEqual(overview['delivery_document']['name'], report_title)
                self.assertEqual(overview['execution_title'], run_title)

                with patch('runteams_core.employees.employee_chat_work.work_artifacts', return_value=([], {})):
                    mobile = mobile_files.documents(core, connection, [workflow_id])[workflow_id]
                self.assertEqual([item['name'] for item in mobile], [report_title])


if __name__ == '__main__':
    unittest.main()

from contextlib import nullcontext
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from runteams_core.foundation.contracts import ContractError
from runteams_core.work import mobile_task_view


def task_fixture():
    date = '2026-12-04T08:00:00Z'
    graph = {'positions': [{'key': 'review', 'name': '复核结果', 'kind': 'employee'}],
             'parameters': [{'key': 'access', 'label': '授权', 'type': 'secret'}]}
    current_result = {'status': 'needs_human', 'schema': 'runteams.work-result/v1',
                      'title': '复核页面文案', 'summary': '请确认文案使用哪份术语表。',
                      'output': {'access': 'private-value', 'public': '已完成首轮检查'}}
    attempts = [{
        'id': index, 'state': 'needs_human' if index == 15 else 'interrupted',
        'position_key': 'review', 'work_name': '逐屏检查', 'input_json': {},
        'employee_name': '翻译复核员', 'output_json': current_result if index == 15 else {},
        'created_at': date, 'updated_at': date,
    } for index in range(15, 0, -1)]
    work = {'id': 73, 'state': 'needs_human', 'cursor_key': 'review', 'events': [],
            'position_names': {'review': '原岗位名'}, 'employee_runs': attempts, 'updated_at': date,
            'snapshot_json': {'pipeline_waiting': {'kind': 'result', 'state': 'needs_human',
                                                   'source_run_id': 15, 'result': current_result},
                              'pipeline_work': {'asset': {'pipeline': graph}}}}
    return work, graph, {'review': '复核结果'}, 'running'


class MobileTaskViewTests(unittest.TestCase):
    def setUp(self):
        snapshot = task_fixture()
        self.task = snapshot[0]
        self.enterContext(patch.object(mobile_task_view, '_read', return_value=snapshot))

    def test_current_result_and_paginated_history(self):
        first = mobile_task_view.task_panel(None, 73, '')['task_panel']
        self.assertEqual(first['current_result'], '请确认文案使用哪份术语表。')
        self.assertEqual(first['current_execution']['id'], '15')
        self.assertEqual(first['current_execution']['title'], '复核页面文案')
        self.assertTrue(first['hide_passive_status'])
        self.assertTrue(first['has_more'])
        self.assertEqual([row['id'] for row in first['history']], [str(index) for index in range(14, 2, -1)])
        self.assertEqual(first['history'][0]['title'], '逐屏检查')
        self.assertEqual(first['history'][0]['position_name'], '复核结果')

        next_page = mobile_task_view.task_panel(None, 73, '3')['task_panel']
        self.assertFalse(next_page['has_more'])
        self.assertEqual([row['id'] for row in next_page['history']], ['2', '1'])
        with self.assertRaises(ContractError):
            mobile_task_view.task_panel(None, 73, '99')

    def test_interrupted_task_has_own_stop_reason(self):
        self.task['state'] = 'blocked'
        self.task['stop_detail'] = {'kind': 'interrupted_by_team_pause'}
        self.task['snapshot_json'].pop('pipeline_waiting')
        panel = mobile_task_view.task_panel(None, 73, '')['task_panel']
        self.assertEqual(panel['stop_reason'], '暂停团队时，当前步骤已停止。')
        self.assertFalse(panel['hide_passive_status'])

    def test_task_and_team_pause_have_the_same_notice(self):
        self.task['state'] = 'paused'
        self.task['snapshot_json'].pop('pipeline_waiting')
        panels = []
        for kind in ('card_paused', 'team_paused'):
            self.task['stop_detail'] = {'kind': kind}
            panels.append(mobile_task_view.task_panel(None, 73, '')['task_panel'])
        self.assertEqual(panels[0], panels[1])
        self.assertEqual(panels[0]['stop_reason'], '这项任务已暂停。')

    def test_generated_execution_copy_uses_desktop_localization_keys(self):
        attempts = self.task['employee_runs']
        attempts[1].update(state='canceled', output_json={})
        attempts[2].update(state='failed', output_json={})
        attempts[3].update(state='failed', failure_reason='执行达到 5 分钟上限', output_json={})
        attempts[4].update(work_name='', position_key='unknown', output_json={'title': '执行详情'})
        attempts[5].update(work_name='', position_key='unknown', output_json={})
        attempts[6].update(state='failed', output_json={'code': 'approval_expired'})
        history = mobile_task_view.task_panel(None, 73, '')['task_panel']['history']
        canceled, failed, timed_out, authored, unnamed, expired = history[:6]
        self.assertEqual((canceled['title'], canceled['title_key']), ('执行已取消', 'workRecords.executionCanceled'))
        self.assertEqual((canceled['summary'], canceled['summary_key']),
                         ('这项工作还没有汇报。', 'workRecordDetail.noReport'))
        self.assertEqual(failed['summary_key'], 'pipelineWork.failureUnrecorded')
        self.assertEqual(timed_out['title_key'], 'workRecords.executionTimedOut')
        self.assertIsNone(timed_out['summary_key'])
        self.assertEqual(authored['title'], unnamed['title'])
        self.assertIsNone(authored['title_key'])
        self.assertEqual(unnamed['title_key'], 'workRecords.executionDetail')
        self.assertEqual(expired['summary_key'], 'pipelineWork.codexApprovalExpired')

    def test_independent_execution_uses_the_same_read_only_document_format(self):
        core = SimpleNamespace(repository=SimpleNamespace(read_snapshot=nullcontext))
        self.task['snapshot_json'].pop('pipeline_work')
        self.task['employee_runs'][0]['output_json']['output'].clear()
        document = mobile_task_view.execution(core, 73, '15', 0)['document']
        self.assertIn('请确认文案使用哪份术语表。', document['content'])
        with self.assertRaises(ContractError):
            mobile_task_view.execution(core, 73, '99', 0)

    def test_execution_document_is_limited_to_this_tasks_runs_and_filters_secrets(self):
        core = SimpleNamespace(repository=SimpleNamespace(read_snapshot=nullcontext))
        document = mobile_task_view.execution(core, 73, '15', 0)['document']
        self.assertEqual(document['name'], '复核页面文案')
        self.assertIn('请确认文案使用哪份术语表。', document['content'])
        self.assertIn('已完成首轮检查', document['content'])
        self.assertNotIn('private-value', document['content'])
        with self.assertRaises(ContractError):
            mobile_task_view.execution(core, 73, '99', 0)

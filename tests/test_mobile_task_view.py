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

    def test_execution_document_is_limited_to_this_tasks_runs_and_filters_secrets(self):
        core = SimpleNamespace(repository=SimpleNamespace(read_snapshot=nullcontext))
        document = mobile_task_view.execution(core, 73, '15', 0)['document']
        self.assertEqual(document['name'], '复核页面文案')
        self.assertIn('请确认文案使用哪份术语表。', document['content'])
        self.assertIn('已完成首轮检查', document['content'])
        self.assertNotIn('private-value', document['content'])
        with self.assertRaises(ContractError):
            mobile_task_view.execution(core, 73, '99', 0)

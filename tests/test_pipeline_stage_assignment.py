"""The initial request is retained as context, with an independent downstream assignment."""
import json
import sqlite3
from unittest import TestCase
from unittest.mock import patch

from runteams_core.employees import source_employee_runtime
from runteams_core.pipelines.source_pipeline_flow import add_approval_history, stage_assignment, stage_prompt


class PipelineStageAssignmentTests(TestCase):
    def setUp(self):
        asset = {'employees': [{'ref': 'pm'}, {'ref': 'tester'}], 'pipeline': {'positions': [
            {'key': 'plan', 'kind': 'employee', 'name': '产品经理', 'employee_ref': 'pm'},
            {'key': 'approve', 'kind': 'approval', 'name': '人工立项批准'},
            {'key': 'test', 'kind': 'employee', 'name': '功能测试员', 'employee_ref': 'tester',
             'description': '操作已交接构建，按验收标准记录结果。'},
        ]}}
        self.start = {'asset': asset, 'position_key': 'plan'}
        self.tester = {'asset': asset, 'position_key': 'test'}
        self.objective = '从产品经理岗启动立项，核对市场证据，提交立项单。'
        self.frozen = {'pipeline_work': self.start, 'pipeline_input': {'objective': self.objective}}

    def test_entry_and_return_to_entry_keep_the_user_assignment(self):
        first = stage_assignment(self.frozen)
        self.assertEqual(first['assignment'], self.objective)
        self.assertTrue(stage_prompt(first).startswith(self.objective + '\n\n'))
        self.assertIn('its work fits the user’s authorized scope', stage_prompt(first))
        self.frozen['pipeline_history'] = [{'snapshot': {'pipeline_work': self.start}}]
        self.assertEqual(stage_assignment(self.frozen), first)

    def test_downstream_and_prospective_handoff_use_the_bound_role(self):
        planned = stage_assignment(self.frozen, self.tester)
        self.frozen.update(pipeline_work=self.tester,
                           pipeline_history=[{'snapshot': {'pipeline_work': self.start}}])
        actual = stage_assignment(self.frozen)
        self.assertEqual(actual, planned)
        self.assertEqual(actual['project_background'], self.objective)
        prompt = stage_prompt(actual)
        self.assertIn('在「功能测试员」岗位', prompt)
        self.assertIn('操作已交接构建', prompt)
        self.assertNotIn(self.objective, prompt)
        self.assertEqual(self.frozen['pipeline_input']['objective'], self.objective)

    def test_stage_prompt_carries_team_rules_and_later_user_instructions(self):
        standard = '正式成片以文件引用交付，工程保留原有项目。'
        instruction = '本期另外保留压制前的母版。'
        stage = {**stage_assignment(self.frozen, self.tester), 'team_standard': standard,
                 'user_continuation_instructions': [instruction]}
        prompt = stage_prompt(stage)
        self.assertLess(prompt.index(stage['assignment']), prompt.index(standard))
        self.assertLess(prompt.index(standard), prompt.index(instruction))

    def test_cached_retry_drops_stale_edit_request_without_global_permission(self):
        from runteams_core.pipelines import pipeline_task_changes as changes
        from runteams_core.pipelines.source_pipeline_flow import refresh_stage_assignment
        stage = {'change_request': '修改原要求', 'result_submission': 'propose_change',
                 'user_continuation_instructions': ['旧指示']}
        self.frozen.update(pipeline_user_instruction='可以接受，继续', pipeline_change_request='可以接受，继续',
                           pipeline_history=[{'snapshot': {'pipeline_work': self.start,
                               'pipeline_user_instruction': '没关系，继续'}} for _ in range(2)])
        refresh_stage_assignment(stage, self.frozen)
        self.assertIsNone(changes.pending_request(self.frozen))
        self.assertTrue(stage['continue_current_work'])
        self.assertNotIn('change_request', stage)
        self.assertNotIn('user_continuation_instructions', stage)
        self.assertNotIn('propose_change', stage['result_submission'])
        self.assertNotIn('continue_current_work', stage_assignment(self.frozen, self.tester))
        for reply in ('继续，但只要 3 份', '继续，先取消发布', '不要继续', '继续？',
                      'Continue without the final checks', '先做候选稿，取消质检'):
            self.assertEqual(changes.pending_request({'pipeline_change_request': reply}), reply)

    def test_only_active_visible_handoffs_supply_review_items(self):
        self.start['asset']['pipeline']['parameters'] = [
            {'key':'draft','source':'employee','writers':['plan'],'type':'text',
             'display':'handoff','visible_to':['test']}]
        result = {'status':'completed', 'issues':['候选稿仍需复核节奏'], 'output':{'draft':'v3'}}
        prior = {'pipeline_work':self.start,'pipeline_applied_result':True,
                 'pipeline_submission':{'result':result},
                 'pipeline_answered_decision':{'question':'继续制作哪版？','choice':'第三版'}}
        self.frozen.update(pipeline_lineage=[10], pipeline_history=[
            {'snapshot':dict(prior,employee_run_id=run)} for run in (9,10)])
        stage = stage_assignment(self.frozen, self.tester)
        self.assertEqual(stage['handoff_checks'], [
            {'position_key':'plan','employee_run_id':10,'issues':result['issues']}])
        self.assertNotIn('answered_decisions',stage)
        owner = stage_assignment(self.frozen)
        self.assertEqual(owner['answered_decisions'],{'继续制作哪版？':'第三版'})
        self.assertNotIn('handoff_checks', owner)
        self.frozen['pipeline_lineage'] = []
        self.assertNotIn('handoff_checks',stage_assignment(self.frozen,self.tester))

    def test_approval_history_uses_only_the_current_tasks_latest_decisions(self):
        db = sqlite3.connect(':memory:')
        self.addCleanup(db.close)
        db.execute('CREATE TABLE events(id INTEGER PRIMARY KEY,stream TEXT,type TEXT,data_json TEXT)')
        for stream, gate, decision, note in [
            ('workflow_run:1', 'approve', 'revise', '补充范围'),
            ('workflow_run:1', 'approve', 'approved', '已批准立项，提审另行确认'),
            ('workflow_run:2', 'approve', 'rejected', '别的任务'),
            ('workflow_run:1', 'removed-gate', 'approved', '已移除关卡'),
        ]:
            db.execute('INSERT INTO events(stream,type,data_json) VALUES(?,?,?)', (
                stream, 'workflow.approval_decided',
                json.dumps({'position_key': gate, 'decision': decision, 'note': note})))
        stage = stage_assignment(self.frozen, self.tester)
        add_approval_history(db, 1, self.tester, stage)
        self.assertEqual(stage['approval_history'], [{
            'position_name': '人工立项批准', 'decision': 'approved', 'note': '已批准立项，提审另行确认',
        }])

    def test_pipeline_dialog_accepts_only_its_pinned_plain_skill(self):
        self.tester['asset']['pipeline']['positions'][-1]['skill_key'] = 'plain'
        context = {'pipeline_work': self.tester, 'preferred_skill_key': 'plain'}
        asset = {'skill_bundles': [{'package_key': 'plain'}, {'package_key': 'other'}]}
        with patch.object(source_employee_runtime, 'for_chat', return_value={'local_package': {}}), \
                patch.object(source_employee_runtime, 'package_asset', return_value=asset), \
                patch.object(source_employee_runtime, 'units', return_value=[]):
            session = {'id': 1, 'context': context}
            self.assertEqual(source_employee_runtime.work_config_context(session, None), context)
            with self.assertRaises(ValueError):
                source_employee_runtime.work_config_context(session, {**context, 'preferred_skill_key': 'other'})
            with self.assertRaises(ValueError):
                source_employee_runtime.work_config_context(
                    {'id': 2, 'context': {'preferred_skill_key': 'plain'}}, None)

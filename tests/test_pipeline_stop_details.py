import unittest

from runteams_core.pipelines.pipeline_stop_details import project


def event(kind, **data):
    return {'type': 'workflow.' + kind, 'data_json': data, 'created_at': '2026-10-01T09:00:00Z'}


def task(state='blocked', cursor='review', events=(), **frozen):
    return {
        'state': state, 'cursor_key': cursor, 'task': {}, 'events': events, 'employee_runs': [],
        'snapshot_json': {'pipeline_visit': 3, 'pipeline_work': {'position_key': 'review',
            'asset': {'pipeline': {'states': [{'kind': 'pool', 'key': 'hold', 'name': '待定'}]}}}, **frozen},
    }


class PipelineStopDetailsTest(unittest.TestCase):
    def test_uses_legacy_guard_receipt_and_scopes_it_to_the_current_execution(self):
        limit = event('loop_guarded', limit=50)
        claimed = event('claimed', position_key='review')
        work = task(events=[claimed, limit])
        self.assertEqual(project(work), {'kind': 'visit_limit', 'limit': 50, 'created_at': limit['created_at']})
        work['events'].append(claimed)
        self.assertIsNone(project(work))
        work['events'].append(event('blocked', visit=3, position_key='review', reason='复核资料不可读'))
        self.assertEqual(project(work)['text'], '复核资料不可读')
        self.assertIsNone(project(task(events=[claimed, event('loop_guarded', limit=50, visit=2)])))

    def test_parked_tasks_show_the_exact_source_reason_or_the_current_column(self):
        work = task(cursor='hold', events=[event('routed', to='hold')], employee_run_id=7)
        work['employee_runs'] = [
            {'id': 8, 'state': 'failed', 'position_key': 'other', 'output_json': {'issues': ['旧错误']}},
            {'id': 7, 'state': 'blocked', 'position_key': 'review', 'output_json': {'issues': ['缺少审核范围']}},
        ]
        self.assertEqual(project(work), {'kind': 'recorded', 'text': '缺少审核范围', 'run_id': 7})
        self.assertEqual(project(task(cursor='hold')), {'kind': 'waiting_in_column', 'name': '待定'})

    def test_reports_recorded_failure_even_when_a_result_was_not_admitted(self):
        failure = event('failed', reason='请查看原工作对话。', visit=3)
        work = task('failed', events=[failure], employee_run_id=2)
        work['employee_runs'] = [{'id': 2, 'state': 'failed', 'position_key': 'review',
                                  'failure_reason': '运行服务返回超时'}]
        self.assertEqual(project(work)['text'], '运行服务返回超时')
        work['employee_runs'].clear()
        self.assertIsNone(project(work))

    def test_distinguishes_manual_pause_cancel_and_recovery_without_a_result(self):
        work = task('paused', pipeline_card_pause={'reason': 'user_paused'})
        self.assertEqual(project(work), {'kind': 'user_paused'})
        self.assertEqual(project(task('canceled', pipeline_card_stop={'previous_state': 'running'})),
                         {'kind': 'stopped_by_request'})
        work = task('interrupted', events=[event('interrupted', result_missing_on_recovery=True)])
        self.assertEqual(project(work)['kind'], 'result_missing_on_recovery')

    def test_attributes_a_cancelled_turn_to_the_team_pause_for_that_visit(self):
        stopped = event('paused', visit=3, employee_run_id=12, reason='回复已停止。')
        work = task('interrupted', events=[event('claimed'), event('paused', previous_state='running'),
                    stopped, event('result_checked', visit=3)], employee_run_id=12)
        work['employee_runs'] = [{'id': 12, 'position_key': 'review', 'state': 'interrupted',
                                  'output_json': {'transport_status': 'cancelled', 'issues': ['回复已停止。']}}]
        self.assertEqual(project(work), {'kind': 'interrupted_by_team_pause', 'created_at': stopped['created_at']})
        work['events'][1] = event('paused', previous_state='ready')
        self.assertEqual(project(work)['kind'], 'recorded')

    def test_identifies_a_rejected_resume_from_the_original_transport_record(self):
        reason = '请从智能体团队交办或处理工作，岗位内部对话不能单独启动。'
        work = task('needs_human', events=[event('needs_human', visit=3, reason=reason)], employee_run_id=12)
        work['can_continue_execution'] = True
        work['employee_runs'] = [{'id': 12, 'position_key': 'review', 'state': 'needs_human',
                                  'input_json': {'followup': {'action': 'continue_work'}},
                                  'output_json': {'transport_status': 'blocked', 'issues': [reason]}}]
        self.assertEqual(project(work)['kind'], 'resume_launch_rejected')
        work['employee_runs'][0]['input_json'].clear()
        self.assertEqual(project(work)['text'], reason)

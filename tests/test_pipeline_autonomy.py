import unittest
import uuid
from types import SimpleNamespace
from unittest.mock import Mock, patch

from runteams_core.agents import agent_interaction, codex_threads
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import source_pipeline_flow as flow
from runteams_core.pipelines.pipeline_result_checks import check


RULE = {'groups': 'groups', 'targets': 'targets', 'items': 'rows', 'group': 'group', 'identity': 'key'}
INPUTS = {'groups': ['a', 'b'], 'targets': {'a': 1, 'b': 2}}
PARTIAL = {'rows': [{'group': 'a', 'key': 'one'}, {'group': 'b', 'key': 'two'}]}


class ShortfallDeliveryTests(unittest.TestCase):
    def test_quota_gap_is_accepted_only_when_declared_and_something_is_verified(self):
        with self.assertRaisesRegex(ContractError, 'shortfall_reason'):
            check({'group_quota': RULE}, INPUTS, PARTIAL)
        self.assertEqual(check({'group_quota': RULE}, INPUTS, PARTIAL, accept_shortfall=True), {'b': 1})
        with self.assertRaisesRegex(ContractError, '没有已核实条目'):
            check({'group_quota': RULE}, INPUTS, {'rows': []}, accept_shortfall=True)
        full = {'rows': [*PARTIAL['rows'], {'group': 'b', 'key': 'three'}]}
        self.assertEqual(check({'group_quota': RULE}, INPUTS, full, accept_shortfall=True), {})

    def test_declared_shortfall_hands_off_with_the_gap_recorded(self):
        unit = {'output_schema': {'x-runteams-handoff-checks': {'group_quota': RULE}}}
        context = {'asset': {'pipeline': {'positions': [{'key': 'first', 'kind': 'employee', 'skill_key': 'find'}]}},
                   'position_key': 'first'}
        frozen = {'pipeline_work': context, 'pipeline_visit': 1, 'package': {}, 'employee_run_id': 7}
        core = Mock()
        core._matching_edge.return_value = None
        result = {'status': 'completed', 'output': PARTIAL, 'issues': [],
                  'shortfall_reason': '其余来源均被风控拦截'}
        with patch.object(flow, 'declared', return_value=unit), patch.object(flow, 'parameters', return_value=INPUTS):
            flow._check_downstream(core, None, frozen, result)
        self.assertEqual(len(result['issues']), 1)
        self.assertIn('b 缺 1 条', result['issues'][0])
        self.assertIn('风控', result['issues'][0])

    def test_shortfall_reason_belongs_to_completed_results(self):
        context = {'asset': {'pipeline': {'positions': [{'key': 'first', 'kind': 'employee', 'skill_key': 'find'}]}},
                   'position_key': 'first'}
        with self.assertRaisesRegex(ContractError, 'shortfall_reason'):
            flow._result({}, context, {'status': 'blocked', 'output': {}, 'shortfall_reason': '缺'})
        with patch.object(flow, 'declared', return_value=None), \
                patch.object(flow.work, '_position', return_value=({'skill_key': 'find'}, None)):
            value = flow._result({}, context, {'status': 'completed', 'summary': '部分完成', 'output': {},
                                               'shortfall_reason': ' 来源不足 '})
        self.assertEqual(value['shortfall_reason'], '来源不足')


class StopPolicyTests(unittest.TestCase):
    def test_every_stage_prompt_carries_one_autonomy_policy(self):
        prompt = flow.stage_prompt({'assignment': '采集'})
        self.assertIn(flow.STAGE_AUTONOMY, prompt)
        guidance = flow._submission_guidance({})
        self.assertIn('STAGE_AUTONOMY', guidance)
        self.assertIn('blocked without human_request', guidance)

    def test_decision_requests_get_one_review_even_with_saved_reports(self):
        request = {'blocker': {'kind': 'decision', 'user_action': '选择', 'reason': '已检查'},
                   'question': '怎么继续？',
                   'options': [{'label': '交付已有候选', 'input_mode': 'none', 'recommended': True},
                               {'label': '稍后重试', 'input_mode': 'none'}]}
        result = {'status': 'needs_human', 'summary': '播放量取不到', 'output': {}, 'issues': [],
                  'human_request': request}
        frozen = {'work_chat_id': 17, 'send_admitted': True, 'employee_run_id': 12, 'pipeline_visit': 1,
                  'pipeline_work': {'reference': {}}, 'pipeline_submission': {'result': result}}
        submitted = {'receipt': {'operation_id': str(uuid.uuid4())}, 'reports': [{'id': 1}]}
        core = Mock()
        with patch.object(flow.control, 'read', return_value={'status': 'running'}), \
                patch.object(flow, '_save'):
            self.assertTrue(flow._queue_blocker_review(core, None, {'state': 'running', 'id': 1, 'cursor_key': 'a'},
                                                       frozen, result, submitted, None))
        review = frozen['pipeline_blocker_review']
        self.assertEqual(review['question'], '怎么继续？')
        self.assertEqual(review['options'][0], {'label': '交付已有候选', 'recommended': True})

    def test_information_only_the_user_holds_skips_the_review(self):
        result = {'status': 'needs_human', 'human_request': {
            'blocker': {'kind': 'information', 'user_action': '提供', 'reason': '无'}, 'question': 'q', 'options': []}}
        frozen = {'work_chat_id': 17, 'send_admitted': True, 'employee_run_id': 12}
        self.assertFalse(flow._queue_blocker_review(Mock(), None, {'state': 'running'}, frozen, result,
                                                    {'receipt': {'operation_id': str(uuid.uuid4())}}, None))


class MissingSubmissionTests(unittest.TestCase):
    def proof(self, events):
        context = {'pipeline_work': {'k': 1}, 'pipeline_generation': 2}
        session = {'context': context, 'messages': [{'id': 9, 'role': 'bot', 'metadata': {
            'trace': {'complete': True, 'events': events}}}]}
        frozen = {'work_chat_id': 3, **context}
        with patch('runteams_core.storage.product_store.get_chat', return_value=session):
            return flow._rejected_completed_submission(Mock(), Mock(), frozen)

    def test_clean_turn_without_submit_gets_one_submission_turn(self):
        proof = self.proof([{'event': {'kind': 'step', 'status': 'completed', 'meta': {'tool': 'Bash'}}}])
        self.assertTrue(proof['missing_submission'])
        self.assertEqual(proof['message_id'], 9)

    def test_attempted_submission_is_not_treated_as_missing(self):
        event = {'event': {'kind': 'step', 'status': 'completed', 'meta': {
            'tool': 'mcp__runteams__runteams_pipeline_work', 'arguments': {'operation': 'submit'}}}}
        self.assertIsNone(self.proof([event]))

    def test_missing_submission_prompt_asks_for_a_fresh_submit_without_redoing_work(self):
        calls = []
        proof = {'message_id': 9, 'trace_sha256': 'x', 'missing_submission': True}
        frozen = {'send_admitted': True, 'pipeline_result_correction': {**proof, 'admitted': False},
                  'work_chat_id': 17, 'employee_run_id': 12, 'pipeline_visit': 2, 'package': {},
                  'pipeline_work': {}}
        row = {'state': 'running', 'snapshot_json': __import__('json').dumps(frozen)}
        connection = Mock()
        connection.__enter__ = Mock(return_value=connection)
        connection.__exit__ = Mock(return_value=False)
        core = SimpleNamespace(repository=Mock(), _cancel_event=lambda _: None)
        core.repository.connect.return_value = connection
        with patch.object(flow, '_row', return_value=row), \
                patch.object(flow, '_rejected_completed_submission', return_value=proof), \
                patch.object(flow, 'result_schema', return_value={}), \
                patch.object(flow, 'finish_turn', return_value='completed'), \
                patch('runteams_core.pipelines.pipeline_execution_activity.capture'):
            flow.correct_rejected_result(core, 1, lambda *a: calls.append(a[1]) or ('completed', ''))
        self.assertIn('ended without submitting', calls[0])
        self.assertIn('Do not redo collection', calls[0])
        self.assertNotIn('Reuse the rejected operation_id', calls[0])


class LiveQuestionTests(unittest.TestCase):
    def test_team_positions_have_no_live_question_channel(self):
        class Activity:
            def request_user_input(self, questions):
                return {}

        activity = agent_interaction.without_live_questions(Activity())
        for name in agent_interaction.LIVE_QUESTION_METHODS:
            self.assertFalse(callable(getattr(activity, name, None)))

    def test_unanswerable_question_tells_the_agent_to_decide(self):
        self.assertIn('Decide yourself', codex_threads.UNANSWERABLE_QUESTION)


if __name__ == '__main__':
    unittest.main()

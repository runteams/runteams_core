import json
import unittest
from threading import Thread
from types import SimpleNamespace

from runteams_core.agents.adapters.adapter_codex import CodexAdapter
from runteams_core.pipelines import pipeline_execution_activity as activity


class PipelineExecutionActivityTests(unittest.TestCase):
    def setUp(self):
        self.core = SimpleNamespace(repository=SimpleNamespace(path='/fixture/library'))
        self.frozen = {'pipeline_work': {'position_key': 'review'}, 'employee_run_id': 2, 'work_chat_id': 3}

    def test_observations_are_bounded_scoped_and_cleared_at_turn_end(self):
        with activity.capture(self.core, 1, self.frozen):
            turn = activity.current_turn(3)
            self.assertIsNone(activity.current_turn(4))
            turn.record({'kind': 'work_delta', 'id': 'note', 'delta': 'Checked '})
            turn.record({'kind': 'work_delta', 'id': 'note', 'delta': 'the requirements.'})
            turn.record({'kind': 'reasoning_delta', 'delta': 'private reasoning'})
            turn.record({'kind': 'step', 'id': 's', 'step_kind': 'command', 'status': 'running',
                         'label': 'secret command', 'output': 'private output'})
            turn.record({'kind': 'step', 'id': 's', 'step_kind': 'command', 'status': 'completed'})
            value = activity.read(self.core, 1, 2, 3)
            self.assertEqual(value['notes'], ['Checked the requirements.'])
            self.assertEqual(value['steps'], [{'kind': 'command', 'status': 'completed'}])
            self.assertIsNone(activity.read(self.core, 1, 4, 3))
            other = SimpleNamespace(repository=SimpleNamespace(path='/fixture/other-library'))
            self.assertIsNone(activity.read(other, 1, 2, 3))
            for i in range(12):
                turn.record({'kind': 'work_delta', 'id': str(i), 'delta': 'x' * 700})
            self.assertEqual(activity.read(self.core, 1, 2, 3)['notes'], ['x' * 600] * 8)
        self.assertIsNone(activity.current_turn(3))
        self.assertIsNone(activity.read(self.core, 1, 2, 3))

    def test_observer_updates_during_the_same_message_and_ends_with_the_run(self):
        received = []
        with activity.capture(self.core, 1, self.frozen):
            turn = activity.current_turn(3)
            events = activity.observe(self.core, 1, 2, 3).events()
            self.assertEqual(next(events), {'type': 'work_activity', 'activity': None})
            turn.record({'kind': 'work_delta', 'id': 'note', 'delta': 'Checked '})
            self.assertEqual(next(events)['activity']['notes'], ['Checked'])
            self.assertEqual(list(activity.observe(self.core, 1, 4, 3).events()), [])
            other = SimpleNamespace(repository=SimpleNamespace(path='/fixture/other-library'))
            self.assertEqual(list(activity.observe(other, 1, 2, 3).events()), [])

            reader = Thread(target=lambda: received.append(next(events, None)), daemon=True)
            reader.start()
            turn.record({'kind': 'work_delta', 'id': 'note', 'delta': 'the requirements.'})
            reader.join(1)
            self.assertFalse(reader.is_alive())
            self.assertEqual(received[0]['activity']['notes'], ['Checked the requirements.'])
        self.assertEqual(list(events), [])

    def test_codex_browser_control_never_reaches_live_work_activity(self):
        marker = '::browser-complete{title="已核对 \\"预览\\" 导航入口"}'
        ordinary = '已核对预览中的设置入口。'
        quoted = '`' + marker + '`'
        emitted = []

        def agent_item(event, key, **fields):
            return json.dumps({'type': event, 'item': {'id': key, 'type': 'agent_message', **fields}})

        def delta(key, text):
            return json.dumps({'type': 'item.agent_message.delta', 'item_id': key, 'delta': text})

        with activity.capture(self.core, 1, self.frozen):
            turn = activity.current_turn(3)

            def record(event):
                emitted.append(event)
                turn.record(event)

            events = [agent_item('item.started', 'control', phase='commentary')]
            events.extend(delta('control', char) for char in marker)
            events.extend([
                agent_item('item.completed', 'control', text=marker),
                agent_item('item.completed', 'whole', phase='commentary', text=marker),
                agent_item('item.started', 'note', phase='commentary'),
                delta('note', ordinary[:4]),
                agent_item('item.completed', 'note', text=ordinary),
                agent_item('item.completed', 'quoted', phase='commentary', text=quoted),
                agent_item('item.completed', 'final', phase='final_answer', text=marker),
            ])
            final, _, _ = CodexAdapter().consume(events, SimpleNamespace(on_event=record))
            self.assertEqual([event['id'] for event in emitted if event['kind'] == 'work_delta'],
                             ['note', 'note', 'quoted'])
            self.assertEqual(turn.snapshot()['notes'], [ordinary, quoted])
            self.assertEqual(final, marker)

    def test_answers_and_approvals_clear_without_exposing_answer_or_parameters(self):
        pending = True
        with activity.capture(self.core, 1, self.frozen):
            turn = activity.current_turn(3)
            turn.record({'kind': 'user_input', 'request': {'id': 'request', 'questions': [
                {'question': 'Private prompt', 'isSecret': True}]}})
            turn.record({'kind': 'employee_mcp_approval', 'params': {'secret': 'private'}}, lambda: pending)
            self.assertEqual(activity.read(self.core, 1, 2, 3),
                             {'notes': [], 'steps': [], 'questions': [''], 'approval_pending': True})
            turn.record({'kind': 'user_input_resolved', 'id': 'request', 'answers': 'private'})
            pending = False
            self.assertIsNone(activity.read(self.core, 1, 2, 3))

    def test_acp_reply_delta_populates_live_notes_segmented_by_steps(self):
        with activity.capture(self.core, 1, self.frozen):
            turn = activity.current_turn(3)
            turn.record({'kind': 'reply_delta', 'delta': '正在检索 '})
            turn.record({'kind': 'reply_delta', 'delta': 'GitHub。'})
            turn.record({'kind': 'step', 'id': 't1', 'step_kind': 'command', 'status': 'running'})
            turn.record({'kind': 'reply_delta', 'delta': '开始深挖榜首。'})
            self.assertEqual(activity.read(self.core, 1, 2, 3)['notes'], ['正在检索 GitHub。', '开始深挖榜首。'])

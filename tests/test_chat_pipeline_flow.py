from contextlib import ExitStack
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch

import test_pipeline_feedback
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import chat_pipeline_flow as chat
from runteams_core.pipelines import source_pipeline_flow as flow
from runteams_core.storage.repository import utc_now


move_original_stage = flow._move


class ChatPipelineFlowTests(TestCase):
    def setUp(self):
        test_pipeline_feedback.PipelineFeedbackTests.setUp(self)
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.core.root = Path(self.stack.enter_context(TemporaryDirectory()))
        self.snapshot['package'] = {}
        self.snapshot['pipeline_generation'] = 1
        self.snapshot['pipeline_input'] = {'objective': '验收'}
        self.snapshot['pipeline_work']['asset'] = {'pipeline': {
            'positions': [{'key': 'test', 'kind': 'employee', 'name': '验收岗'},
                          {'key': 'approval', 'kind': 'approval', 'name': '审批岗'}],
            'states': [{'key': 'done', 'kind': 'done', 'name': '完成'}],
            'edges': [{'from': 'approval', 'to': 'done', 'when': 'approved'},
                      {'from': 'approval', 'to': 'test', 'when': 'returned'}],
        }}
        self.state()
        self.stack.enter_context(patch.object(chat.access.work, 'verify_context'))
        self.stack.enter_context(patch.object(chat.access, 'bound', return_value=self.ref))
        self.stack.enter_context(patch.object(chat.device_data, 'epoch', return_value='epoch-1'))
        self.message = {'role': 'user', 'text': '请退回验收，也请用本次附件补充第二项验收。', 'attachments': []}
        self.stack.enter_context(patch.object(chat.product_store, 'get_chat_message', return_value=self.message))
        self.confirm = Mock(side_effect=lambda questions: {
            'answers': {questions[0]['id']: {'answers': [questions[0]['options'][0]['label']]}}})
        self.wake = Mock()
        self.context = {'chat_id': 99, 'actor_id': 'feedback-test'}
        self.assertTrue(chat.bind_turn(self.context, 7, Event(), self.confirm, lambda: (), self.wake))
        self.turn = self.context['pipeline_flow_turn']

    move = staticmethod(test_pipeline_feedback.PipelineFeedbackTests.move)
    read = test_pipeline_feedback.PipelineFeedbackTests.read

    def state(self, state='blocked', cursor='test'):
        with self.repo.connect() as connection:
            connection.execute('UPDATE workflow_runs SET state=?,cursor_key=?,snapshot_json=? WHERE id=?',
                               (state, cursor, json.dumps(self.snapshot), self.identifier))

    def inspect(self):
        return chat._execute(self.core, self.turn, {'operation': 'inspect', 'workflow_id': self.identifier})

    def args(self, operation, **fields):
        return {'operation': operation, 'workflow_id': self.identifier, 'revision': self.inspect()['revision'],
                'intent': self.message['text'], **fields}

    def test_changed_user_input_requires_native_confirmation_and_exact_diff(self):
        self.snapshot['pipeline_work']['asset']['pipeline']['parameters'] = [
            {'key':'copies','label':'份数','source':'user','type':'number'},
            {'key':'secret','source':'user','type':'secret'}]
        self.snapshot['pipeline_input']['parameters'] = {'copies':5}
        self.state()
        self.message['text'] = '只需要三份。'
        self.assertEqual(self.inspect()['editable_task']['parameters'], {'copies':5})
        args = self.args('respond', response=self.message['text'], change={'parameters':{'copies':3}})
        with self.assertRaisesRegex(ContractError, 'review'):
            chat._execute(self.core, self.turn, args)
        args['review'] = {'question':'接下来只做三份吗？',
                          'apply':{'label':'改为三份','description':'少做两份，其他要求不变。'},
                          'cancel':{'label':'暂不调整','description':'保留五份的要求。'}}
        with self.assertRaises(ContractError):
            chat._execute(self.core, self.turn, dict(args, change={'parameters':{'secret':'bad'}}))
        self.confirm.assert_not_called()
        self.confirm.side_effect = lambda _: {}
        self.assertEqual(chat._execute(self.core, self.turn, args)['status'], 'cancelled')
        shown = self.confirm.call_args.args[0][0]
        self.assertIn('份数  5 → 3', shown['question'])
        self.assertIn(args['review']['question'], shown['question'])
        self.assertEqual(shown['options'], [args['review']['apply'], args['review']['cancel']])
        self.assertEqual(self.read()['state'], 'blocked')
        self.wake.assert_not_called()

    def test_confirmed_revision_on_current_message_applies_once(self):
        self.snapshot['pipeline_work']['asset']['pipeline']['parameters'] = [
            {'key':'languages','label':'语言','source':'user','type':'multiselect','options':['中文','英文']}]
        self.snapshot['pipeline_input']['parameters'] = {'languages':['中文','英文']}
        self.snapshot['pipeline_applied_result'] = True
        self.snapshot['pipeline_submission'] = {'result': self.snapshot['pipeline_waiting']['result']}
        self.state()
        self.message['text'] = '只交中文，取消英文版。'
        args = self.args('respond', change={'parameters':{'languages':['中文']}},
                         review={'question':'取消英文版吗？',
                                 'apply':{'label':'只交中文','description':'继续完成中文版。'},
                                 'cancel':{'label':'保留双语','description':'暂不继续。'}})
        reply = chat._execute(self.core, self.turn, args)
        self.assertEqual(reply['status'], 'committed')
        self.assertEqual(self.read()['snapshot']['pipeline_input']['parameters'], {'languages':['中文']})
        self.assertEqual(reply['receipt']['change']['diff'][0]['before'], ['中文','英文'])
        self.assertEqual(reply, chat._execute(self.core, self.turn, args))
        self.confirm.assert_called_once()

    def approval(self):
        self.snapshot['pipeline_waiting'] = {
            'kind': 'approval', 'position_key': 'approval', 'source_run_id': 5,
            'approval_request': {'options': [{'decision': 'approved', 'label': '通过验收'},
                                              {'decision': 'returned', 'label': '退回验收'}]},
        }
        self.state('needs_approval', 'approval')
        self.core._matching_edge = lambda graph, cursor, result: next(
            (edge for edge in graph['edges'] if edge['from'] == cursor and edge['when'] == result['status']), None)
        self.core._route_workflow = Mock()

    def queued(self):
        self.snapshot.pop('pipeline_waiting', None)
        self.snapshot['pipeline_visit'] = 1
        self.snapshot['pipeline_input']['parameters'] = {'region': '华东', 'setup': 'old'}
        self.snapshot['pipeline_work']['asset']['pipeline']['parameters'] = [
            {'key': 'region', 'type': 'select', 'source': 'user', 'options': ['华东', '华南']},
            {'key': 'setup', 'type': 'text', 'source': 'user', 'display': 'setup'},
            {'key': 'derived', 'type': 'text', 'source': 'employee'},
            {'key': 'password', 'type': 'secret', 'source': 'user'},
        ]
        self.state('ready')
        self.message['text'] = '暂缓原工作，目标改为核查第二批，地区改为华南，再继续。'

    def completed_delivery(self, *, approval_first=False):
        graph = self.snapshot['pipeline_work']['asset']['pipeline']
        graph.update(routing_policy='status-first', parameters=[
            {'key': 'goal', 'source': 'user', 'type': 'select', 'options': ['生产资料', '正式视频']},
            {'key': 'draft', 'source': 'employee', 'writers': ['test']},
            {'key': 'video', 'source': 'employee', 'writers': ['export']},
        ], delivery={'parameter': 'goal', 'goals': {'生产资料': ['draft'], '正式视频': ['draft', 'video']}, 'sections': {
            'draft': {'title': '已验收文稿', 'output': 'draft.report'},
            'video': {'title': '正式成片', 'output': 'video.report'},
        }})
        graph['positions'].extend([
            {'key': 'voice', 'kind': 'employee', 'name': '配音岗'},
            {'key': 'export', 'kind': 'employee', 'name': '剪映导出岗'},
        ])
        graph['edges'] = [
            {'from': 'test', 'to': 'done', 'when': 'completed'},
            {'from': 'test', 'to': 'approval' if approval_first else 'voice', 'when': 'outcome:to-voice'},
            {'from': 'approval', 'to': 'voice', 'when': 'approved'},
            {'from': 'voice', 'to': 'export', 'when': 'completed'},
            {'from': 'export', 'to': 'done', 'when': 'completed'},
        ]
        result = {'status': 'completed', 'summary': '文稿已经验收', 'issues': [], 'output': {}}
        now = utc_now()
        with self.repo.connect() as connection:
            run = connection.execute("INSERT INTO employee_runs(workflow_run_id,position_key,attempt,state,input_json,"
                                     "output_json,created_at,updated_at) VALUES(?,'test',1,'completed','{}','{}',?,?)",
                                     (self.identifier, now, now)).lastrowid
            meta = {'work_report': {'workflow_id': self.identifier, 'employee_run_id': run}, 'revision': 2, 'sha256': 'verified'}
            artifact = connection.execute("INSERT INTO artifacts(employee_run_id,name,ref,meta_json,created_at) "
                                          "VALUES(?,'原文稿','draft','{}',?)", (run, now)).lastrowid
            meta['revision_of'] = artifact
            self.accepted_report = {'id': artifact, 'artifact_id': artifact, 'revision': 2, 'sha256': 'verified'}
            connection.execute('UPDATE artifacts SET meta_json=? WHERE id=?', (json.dumps(meta), artifact))
            result['output']['draft'] = {'report': {**self.accepted_report, 'report_id': artifact}}
            connection.execute('UPDATE employee_runs SET output_json=? WHERE id=?',
                               (json.dumps({**result, 'report_references': [self.accepted_report]}), run))
        self.snapshot.pop('pipeline_waiting')
        self.snapshot.update(employee_run_id=run, pipeline_lineage=[run], pipeline_applied_result=True,
                             pipeline_submission={'result': result}, pipeline_input={
                                 'objective': '验收', 'parameters': {'goal': '生产资料'}, 'inputs': [{'name': '原资料'}],
                             })
        self.state('completed', 'done')
        self.message['text'] = '继续原任务，最终用剪映导出正式视频。'
        self.stack.enter_context(patch.object(flow, '_move', wraps=move_original_stage))
        role = {'context': {**self.snapshot['pipeline_work'], 'position_key': 'voice'}, 'package': {}, 'configuration': {}}
        self.stack.enter_context(patch.object(flow.control, 'bundle_for_work', return_value={'roles': {'voice': role}}))
        self.stack.enter_context(patch.object(flow.work, 'stage_snapshot', side_effect=lambda p, c, _: {
            'pipeline_work': c, 'package': p, 'employee_reference': {},
        }))

    def test_completed_delivery_resumes_same_work_with_accepted_report_version_and_new_goal(self):
        self.completed_delivery()
        inspected = self.inspect()
        plan = next(goal for goal in inspected['continuation']['goals'] if goal['goal'] == '正式视频')
        self.assertEqual([start['key'] for start in plan['starts']], ['voice'])
        args = self.args('continue_completed', delivery_goal='正式视频')

        def payload(core, connection, frozen, role):
            return {**frozen['pipeline_input'], 'reports': flow._reports(core, connection, frozen)}

        with patch.object(flow, 'payload_for', side_effect=payload):
            result = chat._execute(self.core, self.turn, args)
            self.assertEqual(chat._execute(self.core, self.turn, args), result)
        self.assertEqual((result['work']['workflow_id'], result['work']['task_id']), (self.identifier, inspected['task_id']))
        self.assertEqual((result['work']['state'], result['work']['position']['key'], result['work']['visit']), ('ready', 'voice', 5))
        self.confirm.assert_not_called()
        saved = self.read()['snapshot']
        self.assertEqual(saved['pipeline_input']['parameters']['goal'], '正式视频')
        self.assertEqual(saved['pipeline_user_instruction'], self.message['text'])
        self.assertEqual(saved['pipeline_history'][0]['snapshot']['pipeline_input']['parameters']['goal'], '生产资料')
        self.assertEqual(saved['pipeline_lineage'], self.snapshot['pipeline_lineage'])
        with self.repo.read_snapshot() as connection:
            row = flow._row(connection, self.identifier)
            self.assertEqual(json.loads(row['payload_json'])['reports'], [self.accepted_report])
            self.assertEqual(connection.execute('SELECT count(*) FROM workflow_runs').fetchone()[0], 1)
            self.assertEqual(connection.execute('SELECT count(*) FROM employee_runs').fetchone()[0], 1)

    def test_continuation_preserves_approval_on_original_card(self):
        self.completed_delivery(approval_first=True)
        result = chat._execute(self.core, self.turn, self.args('continue_completed', delivery_goal='正式视频'))
        self.assertEqual((result['work']['state'], result['work']['position']['key'], result['work']['visit']),
                         ('needs_approval', 'approval', 5))
        self.assertEqual(self.read()['snapshot']['pipeline_lineage'], self.snapshot['pipeline_lineage'])
        self.confirm.assert_not_called()

    def test_new_goal_already_delivered_uses_original_report_without_another_visit_by_an_employee(self):
        from runteams_core.pipelines import pipeline_task_delivery as delivery, pipeline_task_report

        self.completed_delivery()
        self.snapshot['pipeline_work']['asset']['pipeline']['delivery']['goals']['已验收文稿'] = ['draft']
        self.state('completed', 'done')
        self.message['text'] = '把原任务的交付目标改成已验收文稿。'
        args = self.args('continue_completed', delivery_goal='已验收文稿')
        with (patch.object(delivery, '_verified_document') as verify,
              patch.object(pipeline_task_report, 'save_completion') as save,
              patch.object(flow, 'payload_for') as schedule):
            result = chat._execute(self.core, self.turn, args)
        self.assertEqual(result['work']['state'], 'completed')
        self.assertEqual(result['receipt']['delivery_goal'], '已验收文稿')
        self.assertEqual(verify.call_args.args[-1], self.accepted_report)
        self.assertEqual(save.call_args.args[-1], self.identifier)
        schedule.assert_not_called()

    def test_cannot_bypass_next_stage_or_replace_the_original_with_unconfirmed_new_work(self):
        from runteams_core.agents.tools import agent_tool_registry as registry

        self.completed_delivery()
        original = self.read()
        with self.assertRaisesRegex(ContractError, '选择起点'):
            chat._execute(self.core, self.turn, self.args('continue_completed', delivery_goal='正式视频', start_position='export'))
        args = self.args('continue_completed', delivery_goal='正式视频')
        proposal = {'summary': '新工单', 'actions': [{'op': 'create_pipeline_work', 'title': '新成片',
                                                     'payload': {'parameters': {'goal': '正式视频'}}}]}
        with (patch('runteams_core.work.device_work_services.current', return_value=self.core),
              patch.object(chat.access, 'conversation_proposal', return_value=proposal),
              patch.object(flow.control, 'dispatch_contract', return_value={'position_name': '选题岗'})):
            with self.assertRaisesRegex(registry.AgentToolError, '请先使用 continue_completed'):
                registry._propose_pipeline_work({}, self.context)
            self.confirm.assert_not_called()
            with (patch.object(flow, 'payload_for', side_effect=ContractError('缺少原始文稿')),
                  self.assertRaisesRegex(ContractError, '缺少原始文稿')):
                chat._execute(self.core, self.turn, args)
            self.confirm.return_value = {'answers': {'pipeline-action': {'answers': ['取消']}}}
            self.confirm.side_effect = None
            for _ in range(2):
                result = registry._propose_pipeline_work({}, self.context)
                self.assertEqual((result.kind, result.data), ('pipeline_flow', {'status': 'cancelled'}))
            self.confirm.assert_called_once()
        self.assertEqual(self.read(), original)

    def test_explicit_fallback_confirmation_uses_current_turn_and_does_not_emit_duplicate_proposal(self):
        self.context['language_policy'] = {'communication_language': 'zh-CN'}
        self.message['text'] = '继续原任务，做完剩下的工作。'
        action = {'op': 'create_pipeline_work', 'title': '再交办', 'payload': {'parameters': {}}}
        with patch.object(flow.control, 'dispatch_contract', return_value={'position_name': '选题岗'}):
            self.assertEqual(chat.authorize_new_work(self.core, self.context, {'actions': [action]}), 'authorized')
            self.assertEqual(chat.authorize_new_work(self.core, self.context, {'actions': [action]}), 'already_confirmed')
        question = self.confirm.call_args.args[0][0]
        self.assertTrue('另建' in question['question'] or 'Create separate work' in question['question'])
        self.assertIn('选题岗', question['options'][0]['description'])
        self.confirm.assert_called_once()

    def test_pause_edit_and_resume_keep_original_work_and_previous_inputs(self):
        self.queued()
        self.turn.active_ids = lambda: (self.identifier,)
        task_id = self.inspect()['task_id']
        self.assertIn('pause', self.inspect()['actions'])
        pause_args = self.args('pause')
        held = chat._execute(self.core, self.turn, pause_args)
        self.assertEqual(held['work']['state'], 'paused')
        self.assertEqual(chat._execute(self.core, self.turn, pause_args), held)
        self.assertEqual(self.inspect()['editable_input']['parameters'], {'region': '华东'})
        with patch.object(flow, 'payload_for', side_effect=lambda core, c, snapshot, role: snapshot['pipeline_input']):
            for updates in ({'derived': 'x'}, {'password':'x'}, {'setup':'x'}, {'region':'未知'}):
                with self.subTest(updates=updates), self.assertRaises(ContractError):
                    chat._execute(self.core, self.turn, self.args('edit_queued', parameters=updates))
            args = self.args('edit_queued', objective='核查第二批', parameters={'region': '华南'})
            edited = chat._execute(self.core, self.turn, args)
            self.assertEqual(chat._execute(self.core, self.turn, args), edited)
            with self.assertRaisesRegex(ContractError, '查看结果'):
                chat._execute(self.core, self.turn, {**args, 'parameters': {'region': '华东'}})
        self.assertEqual(edited['work']['state'], 'paused')
        self.assertEqual(self.read()['snapshot']['initial_pipeline_input']['parameters']['region'], '华东')
        self.assertEqual(self.read()['snapshot']['pipeline_input']['parameters'], {'region':'华南', 'setup':'old'})
        self.wake.assert_not_called()
        with patch.dict('os.environ', {'RUNTEAMS_AUTOMATION_DISPATCH': '0'}):
            resumed = chat._execute(self.core, self.turn, self.args('resume'))
        self.wake.assert_called_once_with(self.identifier)
        self.assertEqual((resumed['work']['task_id'], resumed['work']['workflow_id'],
                          resumed['work']['visit'], resumed['work']['state']),
                         (task_id, self.identifier, held['work']['visit'], 'ready'))
        with self.repo.read_snapshot() as connection:
            events = connection.execute("SELECT data_json FROM events WHERE type='workflow.queued_input_edited'").fetchall()
            self.assertEqual(len(events), 1)
            self.assertEqual(json.loads(events[0][0])['parameters_before'], {'region': '华东'})

    def test_replace_only_selected_attachment_and_keep_original_snapshot(self):
        self.queued()
        task = self.inspect()['task_id']
        previous = {'kind': 'file', 'id': 'a'*24, 'name': 'old.txt',
                    'ref': f"device-input://{task}/{'a'*24}/{'b'*64}"}
        retained = {'kind': 'file', 'id': 'c'*24, 'name': 'keep.txt',
                    'ref': f"device-input://{task}/{'c'*24}/{'d'*64}"}
        granted = {'name': 'authorized folder', 'asset_grant_id': '27'}
        self.snapshot['pipeline_input']['inputs'] = [previous, retained, granted]
        self.state('ready')
        self.message['text'] = '暂缓后，把旧附件换成本轮新附件。'
        uploaded = {'kind':'file', 'id':'e'*24, 'name':'new.txt'}
        self.message['attachments'] = [uploaded]
        chat._execute(self.core, self.turn, self.args('pause'))
        editable = self.inspect()['editable_input']['attachments']
        self.assertEqual([item['id'] for item in editable], [previous['id'], retained['id']])
        self.assertTrue(all('ref' not in item for item in editable))
        new = {'kind':'file', 'id':'f'*24, 'name':'new.txt',
               'ref':f"device-input://{task}/{'f'*24}/{'e'*64}"}
        pair = {'input_id':previous['id'], 'attachment_id':uploaded['id']}
        with patch.object(flow, 'payload_for', side_effect=lambda core, c, snap, role: snap['pipeline_input']), \
                patch('runteams_core.work.task_inputs.copy_chat_attachment', return_value=new) as copy:
            for pairs, expected in (
                ([{**pair, 'attachment_id':'old-upload'}], PermissionError),
                ([{**pair, 'input_id':'foreign-input'}], ContractError),
                ([pair, {**pair, 'input_id':retained['id']}], ContractError),
            ):
                with self.subTest(pairs=pairs), self.assertRaises(expected):
                    chat._execute(self.core, self.turn, self.args('edit_queued', replace_attachments=pairs))
            stale = self.args('edit_queued', replace_attachments=[pair])
            late = {'kind':'file', 'id':'1'*24, 'name':'appended.txt',
                    'ref':f"device-input://{task}/{'1'*24}/{'2'*64}"}
            with self.repo.connect() as connection:
                connection.execute('UPDATE tasks SET payload_json=? WHERE id=?',
                                   (json.dumps({'inputs':[previous, retained, granted, late]}), task))
            with self.assertRaises(ContractError):
                chat._execute(self.core, self.turn, stale)
            copy.assert_not_called()
            args = self.args('edit_queued', replace_attachments=[pair])
            edited = chat._execute(self.core, self.turn, args)
            self.assertEqual(chat._execute(self.core, self.turn, args), edited)
            with self.assertRaisesRegex(ContractError, '查看结果'):
                chat._execute(self.core, self.turn,
                              {**args, 'replace_attachments':[{**pair, 'input_id':retained['id']}]})
            copy.assert_called_once_with(self.core.root, task, self.turn.chat_id, uploaded,
                                         operation_id=self.turn.operation_id(self.identifier, 'edit_queued'))
        self.assertEqual(edited['work']['state'], 'paused')
        frozen = self.read()['snapshot']
        self.assertEqual(frozen['initial_pipeline_input']['inputs'], [previous, retained, granted])
        self.assertEqual(frozen['pipeline_input']['inputs'], [new, retained, granted, late])
        self.assertEqual(frozen['queued_pipeline_input']['inputs'], [new, retained, granted, late])
        with self.repo.read_snapshot() as connection:
            events = connection.execute(
                "SELECT data_json FROM events WHERE type='workflow.queued_input_edited'").fetchall()
            self.assertEqual(len(events), 1)
            self.assertEqual(json.loads(events[0][0])['attachment_replacements'], [{'before':previous, 'after':new}])
        resumed = chat._execute(self.core, self.turn, self.args('resume'))
        self.assertEqual((resumed['work']['workflow_id'], resumed['work']['task_id']), (self.identifier,task))

    def test_previously_delivered_work_can_hold_but_cannot_edit_the_original_inputs(self):
        self.queued()
        self.snapshot['pipeline_visit'] = 2
        self.state('ready')
        held = chat._execute(self.core, self.turn, self.args('pause'))
        self.assertEqual(held['work']['state'], 'paused')
        self.assertNotIn('edit_queued', self.inspect()['actions'])
        with self.assertRaises(ContractError):
            chat._execute(self.core, self.turn, self.args('edit_queued', parameters={'region': '华南'}))

    def test_previous_attempt_in_same_visit_prevents_an_edit(self):
        self.queued()
        chat._execute(self.core, self.turn, self.args('pause'))
        with self.repo.connect() as connection:
            connection.execute(
                "INSERT INTO employee_runs(workflow_run_id,position_key,employee_release_id,attempt,state,"
                "input_json,output_json,created_at,updated_at) VALUES (?,'test',NULL,1,'completed','{}','{}','','')",
                (self.identifier,))
        self.assertNotIn('edit_queued', self.inspect()['actions'])

    def test_claim_between_inspect_and_pause_cannot_change_running_work(self):
        self.queued()
        command = chat.cards.command

        def worker_claims(*args, **kwargs):
            self.state('running')
            return command(*args, **kwargs)

        args = self.args('pause')
        with patch.object(chat.cards, 'command', side_effect=worker_claims):
            with self.assertRaises(flow.WorkflowVisitChanged):
                chat._execute(self.core, self.turn, args)
        self.assertEqual(self.read()['state'], 'running')
        self.assertNotIn('pause', self.inspect()['actions'])
        self.assertNotIn('edit_queued', self.inspect()['actions'])

    def test_decision_waits_for_native_choice_then_commits_once(self):
        self.approval()
        args = self.args('decide', decision='returned')
        result = chat._execute(self.core, self.turn, args)
        self.assertEqual(result['receipt']['action'], 'decide')
        self.assertEqual(result['work']['position']['key'], 'test')
        prompt = self.confirm.call_args.args[0][0]
        self.assertIn('退回验收', prompt['question'])
        self.assertIn('验收岗', prompt['options'][0]['description'])
        self.assertEqual(chat._execute(self.core, self.turn, args), result)
        self.confirm.assert_called_once()
        self.core._route_workflow.assert_called_once()
        with self.assertRaisesRegex(ContractError, '查看结果'):
            chat._execute(self.core, self.turn, {**args, 'decision': 'approved'})
        lookup = {'operation': 'receipt', 'workflow_id': self.identifier, 'action': 'decide'}
        self.assertEqual(chat._execute(self.core, self.turn, lookup), result)
        self.assertEqual(chat._execute(self.core, self.turn, {**lookup, 'action': 'retry'})['status'], 'unknown')
        self.assertEqual(chat._execute(self.core, self.turn, {**lookup, 'workflow_id': self.identifier + 1})['status'], 'unknown')

    def test_decline_or_wrong_action_does_not_move(self):
        self.approval()
        with self.assertRaises(ContractError):
            chat._execute(self.core, self.turn, self.args('decide', decision='invented'))
        self.confirm.assert_not_called()
        self.confirm.side_effect = None
        self.confirm.return_value = {'answers': {'pipeline-action': {'answers': ['取消']}}}
        result = chat._execute(self.core, self.turn, self.args('decide', decision='returned'))
        self.assertEqual(result['status'], 'cancelled')
        self.assertEqual(self.read()['state'], 'needs_approval')
        self.wake.assert_not_called()

    def test_stale_native_confirmation_cannot_decide_new_visit(self):
        self.approval()
        args = self.args('decide', decision='returned')
        normal_answer = self.confirm.side_effect

        def changed(questions):
            self.snapshot['pipeline_visit'] = 5
            self.state('needs_approval', 'approval')
            return normal_answer(questions)

        self.confirm.side_effect = changed
        with self.assertRaises(flow.WorkflowVisitChanged):
            chat._execute(self.core, self.turn, args)
        self.core._route_workflow.assert_not_called()

    def test_attachment_scope_and_task_snapshot(self):
        from runteams_core.conversations import chat_attachments
        from runteams_core.work import task_inputs

        identifier = 'a' * 24
        item = {'id': identifier, 'name': 'evidence.txt', 'kind': 'file',
                'stored_name': f'{identifier}/original.txt'}
        self.message['attachments'] = [item]
        chat_dir = self.core.root / 'chat'
        source = chat_dir / item['stored_name']
        source.parent.mkdir(parents=True)
        source.write_bytes(b'raw accepted evidence')
        with patch.object(chat_attachments, '_chat_dir', return_value=chat_dir), \
                patch.object(chat_attachments, '_storage'), \
                patch.object(task_inputs, '_device_storage', return_value=self.repo.storage):
            with self.assertRaises(PermissionError):
                chat._execute(self.core, self.turn, self.args('respond', attachment_ids=['wrong-id']))
            result = chat._execute(self.core, self.turn, self.args('respond', attachment_ids=[identifier]))
            self.assertEqual(result['work']['visit'], 5)
            inputs = self.read()['snapshot']['pipeline_input']['inputs']
            source.unlink()
            resolved = task_inputs.source_for_item(self.core.root, result['work']['task_id'], inputs[0])
            self.assertEqual(resolved.read_bytes(), b'raw accepted evidence')
            self.assertNotEqual(resolved, source)
        self.confirm.assert_not_called()

    def test_upload_tree_refuses_links_and_mismatched_replay(self):
        from runteams_core.conversations import chat_attachments
        from runteams_core.work import task_inputs

        identifier = 'b' * 24
        item = {'id': identifier, 'name': 'evidence.txt', 'kind': 'file',
                'stored_name': f'{identifier}/original.txt'}
        chat_dir = self.core.root / 'chat'
        source = chat_dir / item['stored_name']
        source.parent.mkdir(parents=True)
        source.write_bytes(b'evidence')
        forbidden = self.core.root / 'outside'
        forbidden.write_bytes(b'external secret')
        link = source.parent / 'attack.txt'
        link.symlink_to(forbidden)
        task_id = self.inspect()['task_id']
        operation = self.turn.operation_id(self.identifier, 'respond')
        with patch.object(chat_attachments, '_chat_dir', return_value=chat_dir), \
                patch.object(chat_attachments, '_storage'), \
                patch.object(task_inputs, '_device_storage', return_value=self.repo.storage):
            with self.assertRaisesRegex(ContractError, '符号链接'):
                task_inputs.copy_chat_attachment(self.core.root, task_id, 99, item, operation_id=operation)
            link.unlink()
            first = task_inputs.copy_chat_attachment(self.core.root, task_id, 99, item, operation_id=operation)
            self.assertEqual(task_inputs.copy_chat_attachment(self.core.root, task_id, 99, item,
                                                              operation_id=operation), first)
            source.write_bytes(b'changed')
            with self.assertRaisesRegex(ContractError, '内容校验失败'):
                task_inputs.copy_chat_attachment(self.core.root, task_id, 99, item, operation_id=operation)

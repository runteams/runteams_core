"""A pipeline update must retain work that can continue in its original chat."""
import copy
from contextlib import nullcontext
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
from uuid import uuid4

from runteams_core.employees import employee_context, employee_work_contracts
from runteams_core.pipelines import pipeline_references, source_pipeline_control as control, source_pipeline_flow as flow
from runteams_core.storage import device_data, product_store
from runteams_core.storage.repository import Repository, utc_now
from runteams_core.work.device_work import DeviceWorkStorage


class PipelineUpdateContinuationTests(TestCase):
    def setUp(self):
        root = Path(self.enterContext(TemporaryDirectory()))
        scope = {'storage_kind': 'local', 'library_id': 'update-test', 'storage_namespace': 'update-test'}
        for name, value in [('root', root), ('identity', scope), ('personal', True), ('check', None)]:
            self.enterContext(patch.object(device_data, name, return_value=value))
        storage = DeviceWorkStorage()
        storage.initialize()
        self.repo = Repository(storage.path, storage=storage)
        self.core = SimpleNamespace(repository=self.repo, _actor=lambda: None, _cancel_event=lambda _: Event())
        self.ref = {'source_id': 'a' * 64, 'pipeline_source': 'pipelines/example.json'}
        self.old = self.bundle('old', 1)
        self.candidate = self.bundle('updated', 0)
        self.enterContext(patch.object(pipeline_references, 'checked_reference', side_effect=lambda value: value))
        self.enterContext(patch.object(control, 'prepare_bundle', side_effect=lambda *_: copy.deepcopy(self.candidate)))
        self.enterContext(patch.object(control, 'check_bundle_upstream'))
        self.enterContext(patch.object(control, 'own_program_chats', return_value=[]))
        source = SimpleNamespace(locked=nullcontext, _head=lambda: self.candidate['revision'])
        self.enterContext(patch.object(control.work, 'source', return_value=source))
        self.enterContext(patch.object(control.work, 'verify_context'))
        self.enterContext(patch.object(control.work, '_selection'))
        self.enterContext(patch.object(control.work, 'stage_snapshot', side_effect=self.stage))
        self.enterContext(patch.object(flow, 'payload_for', return_value={}))
        self.enterContext(patch.object(employee_context, 'current', return_value=SimpleNamespace(
            validate_package=Mock(), package_asset=lambda _: {'skill_bundles': []})))
        self.enterContext(patch.object(product_store, 'get_chat', side_effect=lambda identifier, **_: {'id': identifier}))
        self.verify_chat = self.enterContext(patch.object(employee_work_contracts, 'verify_prepared_session'))
        self.review = self.enterContext(patch.object(flow, '_review_execution'))
        with self.repo.connect() as connection:
            control._write(self.core, connection, {'reference': self.ref, 'revision': 1, 'status': 'running',
                                                  'bundle': self.old, 'quiesced_revision': None})

    def bundle(self, version, generation):
        asset = {'pipeline': {'name': version, 'positions': [{'key': 'test', 'kind': 'employee', 'name': 'Test'}]}}
        context = {'asset': asset, 'reference': self.ref, 'position_key': 'test'}
        return {'revision': version, 'generation': generation, 'asset': asset,
                'roles': {'test': {'context': context, 'package': {'revision': version, 'reference': {'source': version}}, 'configuration': None}}}

    @staticmethod
    def stage(package, context, configuration):
        return {'package': package, 'pipeline_work': context, 'employee_reference': {}, 'configuration': configuration}

    def seed(self, state, **execution):
        role = self.old['roles']['test']
        frozen = {**self.stage(role['package'], role['context'], role['configuration']),
                  'source': {}, 'pipeline_generation': 1, 'pipeline_visit': 1, 'pipeline_history': [], **execution}
        now = utc_now()
        with self.repo.connect() as connection:
            task = connection.execute(
                "INSERT INTO tasks(employee_reference,title,payload_json,state,created_at,updated_at)"
                " VALUES('{}','Test','{}',?,?,?)", (state, now, now)).lastrowid
            return connection.execute(
                "INSERT INTO workflow_runs(task_id,state,cursor_key,snapshot_json,created_at,updated_at)"
                " VALUES(?,?,'test',?,?,?)", (task, state, json.dumps(frozen), now, now)).lastrowid

    def snapshot(self, identifier):
        with self.repo.read_snapshot() as connection:
            row = flow._row(connection, identifier)
            return row['state'], json.loads(row['snapshot_json'])

    def command(self, action):
        request = {'operation_id': str(uuid4()), 'reference': self.ref, 'action': action,
                   'expected_revision': control.read(self.core, self.ref)['revision']}
        if action == 'update':
            request['source_revision'] = self.candidate['revision']
        return control.command(self.core, request)

    def quota_card(self, action):
        graph = self.old['asset']['pipeline']
        graph['positions'][0].update(employee_ref='one', skill_key='find')
        self.old['asset']['employees'] = [{'ref':'one'}]
        self.enterContext(patch.object(control, 'bundle_for_work', return_value=self.old))
        self.enterContext(patch.object(flow.work, 'work', return_value={}))
        rule = {'groups':'sources','targets':'counts','items':'rows','group':'source','identity':'id'}
        unit = {'output_schema':{'x-runteams-handoff-checks':{'group_quota':rule}}}
        self.enterContext(patch.object(flow, 'declared', return_value=unit))
        self.enterContext(patch.object(flow, 'parameters', side_effect=lambda c, db, f, *_: f['pipeline_input']['parameters']))
        self.core._matching_edge = Mock(return_value=None)
        params = {'sources':['a','b','c','d'],'counts':{'a':1,'b':2,'c':1,'d':1},'note':'keep'}
        saved = {'rows':[{'source':'a','id':'1'},{'source':'b','id':'2'}]}
        result = {'status':'blocked','summary':'missing','issues':[],'output':saved}
        waiting = {'kind':'result','result':result,'position_key':'test','source_run_id':12}
        identifier = self.seed('blocked', pipeline_input={'objective':'all','parameters':params},
            pipeline_quota_remaining={'b':1,'c':1,'d':1}, pipeline_lineage=[], work_chat_id=17,
            employee_run_id=12, send_admitted=True, pipeline_applied_result=True,
            pipeline_submission={'result':result,'receipt':{'visit':1,'employee_run_id':12}},
            **({'pipeline_waiting':waiting} if action=='respond' else {}))
        command = {'action':action,'workflow_id':identifier,'operation_id':str(uuid4()),
                   'reference':self.ref,'expected_visit':1,'response':'跳过 b、c',
                   **({'verified':False} if action=='retry' else {})}
        return command, saved, params

    def test_scope_change_keeps_partial_items_and_enforces_remaining_targets(self):
        from runteams_core.foundation.contracts import ContractError
        for action in ('respond','retry'):
            with self.subTest(action=action):
                request, saved, params = self.quota_card(action)
                request['change'] = {'parameters':{'counts':{'b':0,'c':0}}}
                receipt = flow.command(self.core, request)
                self.assertEqual(receipt, flow.command(self.core, request))
                state, current = self.snapshot(request['workflow_id'])
                self.assertEqual(state, 'ready')
                self.assertEqual(current['initial_pipeline_input']['parameters'], params)
                self.assertEqual(current['pipeline_history'][-1]['snapshot']['pipeline_input']['parameters'], params)
                self.assertEqual(current['pipeline_input']['parameters'],
                    {'sources':['a','b','d'],'counts':{'a':1,'b':1,'d':1},'note':'keep'})
                self.assertEqual(flow._quota_checkpoint(current), saved)
                stage = flow.stage_assignment(current)
                self.assertEqual(stage['remaining_by_group'], {'d':1})
                self.assertEqual([(d['group'],d['after']) for d in stage['task_changes']], [('b',1),('c',0)])
                self.assertIn('excluded items', flow.stage_prompt(stage))
                def submit(rows):
                    return flow._check_downstream(self.core, None, current, {'status':'completed','output':{'rows':rows}})
                with self.assertRaisesRegex(ContractError, 'd 缺'):
                    submit(saved['rows'])
                complete = saved['rows'] + [{'source':'d','id':'3'}]
                self.assertIsNone(submit(complete))
                for invalid in (complete[1:], complete+[{'source':'c','id':'4'}], complete+[{'source':'b','id':'5'}]):
                    with self.assertRaises(ContractError):
                        submit(invalid)
                with self.assertRaises(ContractError):
                    flow.command(self.core, dict(request, change={'parameters':{'counts':{'d':0}}}))
                with self.assertRaises(flow.WorkflowVisitChanged):
                    flow.command(self.core, dict(request, operation_id=str(uuid4())))

    def test_skip_all_gaps_hands_off_saved_rows_without_another_search(self):
        request, saved, _ = self.quota_card('respond')
        flow.command(self.core, dict(request, response='', change={'parameters':{'counts':dict.fromkeys('bcd',0)}}))
        _, current = self.snapshot(request['workflow_id'])
        stage = flow.stage_assignment(current)
        self.assertEqual(stage['remaining_by_group'], {})
        self.assertIn('without collecting again', flow.stage_prompt(stage))
        self.assertIsNone(flow._check_downstream(self.core, None, current, {'status':'completed','output':saved}))

    def test_free_text_does_not_silently_cancel_a_target(self):
        from runteams_core.foundation.contracts import ContractError
        request, _, params = self.quota_card('respond')
        for invalid in ({'a':0}, {'b':-1}, {'b':3}, {'unknown':0}, {}, 'b', {'b':True}):
            with self.assertRaises(ContractError):
                flow.command(self.core, dict(request, change={'parameters':{'counts':invalid}}))
        request['response'] = '除了 c 其他都登录了'
        flow.command(self.core, request)
        _, current = self.snapshot(request['workflow_id'])
        self.assertEqual(current['pipeline_input']['parameters'], params)
        self.assertEqual(current['pipeline_response'], request['response'])
        self.assertIn('propose_change', flow.stage_prompt(flow.stage_assignment(current)))
        self.assertEqual(current['pipeline_quota_remaining'], {'b':1,'c':1,'d':1})

    def test_worker_cannot_turn_a_plain_continue_into_a_new_approval(self):
        from runteams_core.work import device_work_services
        from runteams_core.foundation.identity.work_identity import principal
        from runteams_core.foundation.contracts import ContractError

        request, _, params = self.quota_card('retry')
        flow.command(self.core, dict(request, response='可以接受，继续'))
        wid = request['workflow_id']
        _, current = self.snapshot(wid)
        # Simulate a task queued by a build which marked every reply as a change request.
        current.update(work_chat_id=17, employee_run_id=18, send_admitted=True,
                       pipeline_execution={'active':True}, pipeline_change_request='可以接受，继续')
        with self.repo.connect() as connection:
            flow._save(self.core, connection, flow._row(connection,wid), current, 'running')
        self.enterContext(patch.object(device_work_services, 'current', return_value=self.core))
        self.enterContext(patch.object(control, 'check_chat_operation'))
        self.enterContext(patch.object(product_store, 'get_chat', return_value={'context':{
            'pipeline_work':current['pipeline_work'],'employee_work':{'workflow_id':wid}}}))
        context = {'chat_id':17, 'actor_id':principal(device_data.identity())}
        with self.assertRaisesRegex(ContractError, '没有可供调整'):
            flow.employee_call({'operation':'propose_change', 'operation_id':str(uuid4()),
                                'change':{'objective':'取消验收'}, 'review':{}}, context)
        state, saved = self.snapshot(wid)
        self.assertEqual(state,'running')
        self.assertNotIn('pipeline_waiting', saved)
        self.assertNotIn('pipeline_submission', saved)
        self.assertEqual(saved['pipeline_input']['parameters'],params)

    def test_worker_proposal_waits_for_confirmation_on_original_card(self):
        self._answer_proposal(revise=False)

    def test_review_preserves_information_request_and_recovers_old_automatic_followup(self):
        from runteams_core.foundation.contracts import ContractError
        from runteams_core.pipelines.pipeline_next_step import next_step, task_indicator_state
        from runteams_core.work import mobile_task_forms

        self.core._matching_edge = lambda *_: None
        self.enterContext(patch.object(control, 'bundle_for_work', return_value=self.old))
        self.enterContext(patch.object(flow.work, 'work', return_value={}))
        wid = self.seed('running', work_chat_id=17, employee_run_id=18, send_admitted=True,
                        pipeline_lineage=[], pipeline_input={'objective':'交候选片供复核'})
        question = {'question':'请填写第 2 版的实际试听结果。',
                    'blocker':{'kind':'information','user_action':'试听候选片','reason':'自动转写不能证明读音错误'},
                    'options':[{'label':'填写试听结果','input_mode':'text','response_prompt':'记录时间码和听感。'}]}
        first = {'status':'needs_human','summary':'候选片待听辨','issues':['E2 仍待核验'],
                 'output':{}, 'human_request':question}
        second = {'status':'blocked','summary':'未确认缺陷','issues':['E2 缺少实际听辨'],'output':{}}
        operation = str(uuid4())
        _, original = self.snapshot(wid)
        original['pipeline_submission'] = {'result':first, 'reports':[{'id':101}],
            'receipt':{'workflow_id':wid,'employee_run_id':18,'visit':1,'operation_id':operation}}
        with self.repo.connect() as db:
            flow._save(self.core, db, flow._row(db,wid), original, 'running')
        self.assertEqual(flow.finish_turn(self.core, wid, 'completed'), 'needs_human')
        _, current = self.snapshot(wid)
        self.assertEqual(current['pipeline_visit'],1)
        self.assertEqual(flow.feedback_request(current),question)
        self.assertNotIn('employee_followup',current)

        # Replay the exact old transition. No historical migration or new AI turn is needed.
        original['pipeline_applied_result'] = True
        flow._prepare_blocker_review(original,flow._review_operation(operation),first)
        original.update(employee_run_id=19,send_admitted=True,pipeline_applied_result=True,
                        pipeline_submission={'result':second, 'reports':[{'id':102}],
                            'receipt':{'workflow_id':wid,'employee_run_id':19,'visit':2,'operation_id':str(uuid4())}})
        with self.repo.connect() as db:
            flow._save(self.core,db,flow._row(db,wid),original,'blocked')
            row = flow._row(db,wid)
            restored = flow.with_review_request(row,original)
            self.assertEqual(flow.feedback_request(restored),question)
            self.assertEqual(restored['pipeline_waiting']['source_run_id'],18)
            self.assertEqual(next_step(db,row,original),'answer')
            self.assertEqual(task_indicator_state(db,row,original),'attention')
            self.assertEqual(mobile_task_forms.project(db,row,original)['question'],question['question'])
            self.assertNotIn('pipeline_waiting',original)
            for override in ({'pipeline_visit':3},{'work_chat_id':88},{'pipeline_generation':2},
                             {'pipeline_unanswered':True},{'pipeline_input':{'objective':'另一次检查'}},
                             {'employee_followup':dict(original['employee_followup'],response='用户已回答')},
                             {'employee_followup':dict(original['employee_followup'],operation_id=str(uuid4()))}):
                altered = {**original,**override}
                self.assertIs(flow.with_review_request(row,altered),altered)
        command = {'workflow_id':wid,'reference':self.ref,'expected_visit':2,
                   'action':'respond','operation_id':str(uuid4()),'choice':'填写试听结果','response':''}
        with self.assertRaises(ContractError):
            flow.command(self.core,command)
        stale = {k:v for k,v in command.items() if k not in ('choice','response')}
        with self.assertRaisesRegex(flow.WorkflowVisitChanged,'已恢复待回复'):
            flow.command(self.core,dict(stale,action='retry',verified=False))
        command['response'] = '第 2 版 00:03 读音待调整'
        receipt = flow.command(self.core,command)
        self.assertEqual(flow.command(self.core,command),receipt)
        state, resumed = self.snapshot(wid)
        self.assertEqual((state,resumed['pipeline_visit']),('ready',3))
        self.assertIn(command['response'],resumed['pipeline_response'])
        self.assertNotIn('pipeline_change_request',resumed)
        self.assertNotIn('pipeline_waiting',resumed)
        self.assertEqual(resumed['pipeline_lineage'],[])

    def test_continue_replies_do_not_reopen_changes_or_clear_unmet_targets(self):
        for action, reply in [('retry', '没关系，继续'), ('respond', '可以接受，继续'),
                              ('retry', 'OK, please continue.')]:
            with self.subTest(action=action, reply=reply):
                request, _, params = self.quota_card(action)
                request['response'] = reply
                receipt = flow.command(self.core, request)
                self.assertEqual(flow.command(self.core, request), receipt)
                state, saved = self.snapshot(request['workflow_id'])
                self.assertEqual(state, 'ready')
                self.assertNotIn('pipeline_change_request', saved)
                self.assertNotIn('pipeline_change', saved)
                self.assertEqual(saved['pipeline_input']['parameters'], params)
                self.assertEqual(saved['pipeline_quota_remaining'], {'b':1,'c':1,'d':1})
                stage = flow.stage_assignment(saved)
                self.assertTrue(stage['continue_current_work'])
                self.assertNotIn('propose_change', flow.stage_prompt(stage))
                self.assertNotIn('propose_change', flow._submission_guidance(stage))

    def test_worker_revision_instructions_preserve_original_targets(self):
        self._answer_proposal(revise=True)

    def _answer_proposal(self, revise):
        from runteams_core.work import work_reports, device_work_services
        from runteams_core.foundation.identity.work_identity import principal
        from runteams_core.foundation.contracts import ContractError

        request, rows, params = self.quota_card('respond')
        wid = request['workflow_id']
        request['response'] = 'b 保留已完成的，跳过 c，其他都登录了'
        flow.command(self.core, request)
        _, current = self.snapshot(wid)
        current.update(work_chat_id=17, employee_run_id=18, send_admitted=True, pipeline_execution={'active':True})
        with self.repo.connect() as connection:
            flow._save(self.core, connection, flow._row(connection,wid), current, 'running')
        self.enterContext(patch.object(device_work_services, 'current', return_value=self.core))
        self.enterContext(patch.object(control, 'check_chat_operation'))
        self.enterContext(patch.object(product_store, 'get_chat', return_value={'context':{
            'pipeline_work':current['pipeline_work'],'employee_work':{'workflow_id':wid}}}))
        self.enterContext(patch.object(work_reports, 'catalog', return_value=[]))
        context = {'chat_id':17, 'actor_id':principal(device_data.identity())}
        args = {'operation':'propose_change','operation_id':str(uuid4()),
                'change':{'parameters':{'counts':{'c':0,'b':0}}}}
        with self.assertRaisesRegex(ContractError, 'review'):
            flow.employee_call(args, context)
        args['review'] = {
            'question':'跳过 c，保留 b 已收集的内容吗？',
            'apply':{'label':'只补齐 d', 'description':'保留 b 的一条记录，不再采集 c。'},
            'revise':{'label':'重新指定范围', 'description':'暂不采用这次调整。', 'response_prompt':'还要调整哪些分组？'}}
        receipt = flow.employee_call(args, context)
        self.assertEqual(flow.employee_call(args, context), receipt)
        with self.assertRaises(ContractError):
            flow.employee_call(dict(args, change={'parameters':{'counts':{'d':0}}}), context)
        with self.repo.connect() as connection:
            connection.execute("UPDATE workflow_runs SET snapshot_json=json_remove(snapshot_json,'$.pipeline_execution') WHERE id=?", (wid,))
        self.assertEqual(flow.finish_turn(self.core, wid, 'completed'), 'blocked')
        _, pending = self.snapshot(wid)
        self.assertEqual(pending['pipeline_input']['parameters'], params)
        question = flow.feedback_request(pending)
        self.assertEqual(question['question'], args['review']['question'])
        self.assertEqual(question['options'], [dict(args['review']['apply'], input_mode='none'),
                                               dict(args['review']['revise'], input_mode='text')])
        self.assertEqual(pending['pipeline_waiting']['result']['summary'], question['question'])
        self.assertEqual(pending['pipeline_submission']['proposed_change']['diff'][0]['after'], 1)
        answer = dict(request, operation_id=str(uuid4()), expected_visit=pending['pipeline_visit'],
                      choice=question['options'][0]['label'], response='')
        if revise:
            answer.update(choice=question['options'][1]['label'])
            with self.assertRaises(ContractError):
                flow.command(self.core, answer)
            answer.update(response='保留 c，只补齐 b')
            flow.command(self.core, answer)
            _, current = self.snapshot(wid)
            self.assertEqual(current['pipeline_change_request'], answer['response'])
            self.assertEqual(current['pipeline_input']['parameters'], params)
            self.assertNotIn('pipeline_change', current)
            return
        self.assertEqual(flow.command(self.core, answer), flow.command(self.core, answer))
        state, changed = self.snapshot(wid)
        self.assertEqual(state, 'ready')
        self.assertEqual(changed['pipeline_quota_remaining'], {'d':1})
        self.assertEqual(flow._quota_checkpoint(changed), rows)
        self.assertNotIn('pipeline_change_request', changed)
        self.assertIn(request['response'], changed['pipeline_response'])
        self.assertIn(answer['choice'], changed['pipeline_response'])
        self.assertEqual(flow.stage_assignment(changed)['answered_decisions'],
                         {question['question']: answer['choice']})
        self.assertEqual(len(flow.stage_assignment(changed)['task_changes']), 2)

    def test_shortfall_update_keeps_legacy_work_stopped_until_explicit_confirmation(self):
        from runteams_core.work.work_ledger import WorkLedger
        from runteams_core.foundation.contracts import ContractError
        graph = self.old['asset']['pipeline']
        graph.update(routing_policy='flow-order', edges=[], states=[])
        graph['positions'].insert(0, {'key':'first','kind':'employee','name':'First',
                                      'employee_ref':'one','skill_key':'sample'})
        self.candidate['asset']['pipeline'] = copy.deepcopy(graph)
        self.candidate['asset']['employees'] = [{'ref':'one'}]
        first = {'position_key':'first','reference':self.ref,'asset':self.candidate['asset']}
        self.candidate['roles']['first'] = {'package':{'reference':{},'revision':'updated'}, 'context':first, 'configuration':None}
        self.core._route_workflow = WorkLedger._route_workflow.__get__(self.core)
        prior = {'items':[{'channel':'a','url':'https://example.org/a'}]}
        first_visit = {'employee_run_id':11,'employee_reference':{},'pipeline_work':first,
                       'pipeline_visit':1,'pipeline_applied_result':True,
                       'pipeline_submission':{'result':{'status':'completed','output':prior},'reports':[{'id':7}]}}
        identifier = self.seed('blocked', pipeline_visit=2, pipeline_history=[{'snapshot':first_visit}],
            pipeline_input={'parameters':{'channels':['A','b']}},pipeline_lineage=[11],
            send_admitted=True, work_chat_id=17, employee_run_id=12, pipeline_applied_result=True,
            pipeline_submission={'result':{'status':'blocked'},'receipt':{'visit':2,'employee_run_id':12}})
        self.command('pause')
        update = {'action':'update','reference':self.ref,'operation_id':str(uuid4()),
                  'expected_revision':control.read(self.core,self.ref)['revision'],'source_revision':'updated',
                  'quota_repair':{'workflow_id':identifier,'expected_visit':2,'targets':{'a':1,'b':2}}}
        rule = {'groups':'channels','targets':'targets','items':'items','group':'channel','identity':'url'}
        unit = {'output_schema':{'x-runteams-handoff-checks':{'group_quota':rule},
                                 'x-runteams-group-aliases':{'A':'a'}}}
        with patch.object(flow,'declared',return_value=unit), patch.object(flow,'verify_links'):
            with self.assertRaises(ContractError):
                control.command(self.core,dict(update,quota_repair=dict(update['quota_repair'],expected_visit=1)))
            control.command(self.core,update)
        self.command('start')
        state, frozen = self.snapshot(identifier)
        self.assertEqual((state, frozen['pipeline_work']['position_key']), ('blocked','first'))
        self.assertEqual(frozen['pipeline_quota_remaining'], {'b':2})
        self.assertEqual(flow._quota_checkpoint(frozen), prior)
        self.assertEqual(frozen['pipeline_lineage'], [])
        self.assertEqual(flow.retry_mode(state,'first',frozen,self.candidate['roles']),'recheck')
        command = {'reference':self.ref,'action':'retry','operation_id':str(uuid4()),'verified':False,
                   'workflow_id':identifier,'expected_visit':3}
        with patch.object(flow.work,'work',return_value={}):
            self.assertEqual(flow.command(self.core,command),flow.command(self.core,command))
        state, frozen = self.snapshot(identifier)
        self.assertEqual(state,'ready')
        self.assertEqual(flow._quota_checkpoint(frozen),prior)

    def test_pause_update_start_reuses_the_original_chat_and_migrates_unstarted_work(self):
        active = self.seed('running', send_admitted=True, work_chat_id=17, employee_run_id=12)
        unstarted = self.seed('ready')

        self.command('pause')
        flow.finish_turn(self.core, active, 'interrupted')
        original = self.snapshot(active)
        update = self.command('update')
        self.assertEqual(update['state']['applied_revision'], 'updated')
        self.assertEqual(self.snapshot(active), original)
        self.assertEqual(self.snapshot(unstarted)[1]['pipeline_generation'], 2)

        self.command('start')
        state, resumed = self.snapshot(active)
        self.assertEqual(state, 'ready')
        self.assertEqual((resumed['work_chat_id'], resumed['pipeline_visit'], resumed['pipeline_generation']), (17, 2, 1))
        self.assertEqual(resumed['employee_followup']['action'], 'continue_work')
        self.assertEqual(resumed['pipeline_history'][-1]['snapshot']['employee_run_id'], 12)
        with self.repo.read_snapshot() as connection:
            self.assertEqual(control.bundle_for_work(self.core, connection, resumed)['revision'], 'old')
        self.assertEqual(self.snapshot(unstarted)[0], 'ready')
        self.review.assert_called_once_with(self.core, active, 1, record_unknown=False)
        self.verify_chat.assert_called_once()
        self.assertEqual([e['type'] for e in self.repo.events('workflow_run:' + str(active))].count(
            'workflow.stage_continued'), 1)

        # An update while the continuation is queued must keep it linked to the original chat.
        self.candidate = self.bundle('newer', 0)
        self.command('pause')
        self.command('update')
        self.command('start')
        self.assertEqual(self.snapshot(active)[1]['employee_followup'], resumed['employee_followup'])
        self.assertEqual(self.snapshot(active)[1]['work_chat_id'], 17)
        self.assertEqual(self.snapshot(unstarted)[1]['pipeline_generation'], 3)

    def test_update_preserves_an_earlier_interruption_without_automatically_retrying_it(self):
        interrupted = self.seed('interrupted', send_admitted=True, pipeline_unresolved=True,
                                work_chat_id=17, employee_run_id=12)

        self.command('pause')
        self.command('update')
        self.command('start')
        state, frozen = self.snapshot(interrupted)
        self.assertEqual(state, 'interrupted')
        self.assertTrue(flow.can_continue_execution(state, 'test', frozen, self.candidate['roles']))
        self.assertNotIn('employee_followup', frozen)
        self.review.assert_not_called()

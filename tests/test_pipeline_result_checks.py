import unittest

from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines.pipeline_result_checks import check, group_progress


class PipelineResultChecksTests(unittest.TestCase):
    def test_group_quota_rejects_empty_duplicates_and_uneven_totals(self):
        rule = {'groups':'channels', 'targets':'targets', 'items':'items', 'group':'channel', 'identity':'url'}
        inputs = {'channels':['a','b'], 'targets':{'a':1,'b':2}}
        rows = [{'channel':g,'url':f'https://example.org/{i}'} for i,g in enumerate('abb')]
        for items in ([], rows[:2], [rows[0],rows[1],rows[1]], [rows[0],rows[1],dict(rows[2],channel='a')],
                      [*rows,dict(rows[1], channel='c')], [*rows[:2],dict(rows[2],url=' ')]):
            with self.subTest(items=items), self.assertRaises(ContractError):
                check({'group_quota':rule}, inputs, {'items':items,'passed':3})
        for invalid in ({'a':1}, {'a':1,'b':0}, {'a':True,'b':2}):
            with self.assertRaises(ContractError):
                group_progress(rule, dict(inputs,targets=invalid), {'items':rows})

    def test_only_missing_groups_can_grow_and_previous_links_must_survive(self):
        rule = {'groups':'groups','targets':'targets','items':'rows','group':'group','identity':'key'}
        inputs = {'groups':['a','b'],'targets':{'a':1,'b':2}}
        prior = {'rows':[{'group':'a','key':'1'},{'group':'b','key':'2'}]}
        self.assertEqual(group_progress(rule,inputs,prior), {'b':1})
        full = {'rows':prior['rows']+[{'group':'b','key':'3'}]}
        check({'group_quota':rule},inputs,full,prior=prior)
        for rows in (full['rows'][1:], full['rows']+[{'group':'a','key':'4'}],
                     full['rows']+[{'group':'b','key':'5'}]):
            with self.assertRaises(ContractError):
                check({'group_quota':rule},inputs,{'rows':rows},prior=prior)

    def test_audit_cannot_route_to_implementation(self):
        rules = {'route': {'parameter': 'purpose', 'values': {'audit': 'audit', 'implementation': 'implementation'}}}
        check(rules, {'purpose': 'audit'}, {'route': 'audit'})
        with self.assertRaisesRegex(ContractError, '工单用途'):
            check(rules, {'purpose': 'audit'}, {'route': 'implementation'})

    def test_pinned_scope_rejects_omitted_or_substituted_ids(self):
        rules = {'coverage': {'scope': 'plan', 'result': 'observations', 'when': 'review'}}
        inputs = {'plan': {'V001': {}, 'V002': {}}}
        check(rules, inputs, {'route': 'review', 'observations': {'V001': {}, 'V002': {}}})
        check(rules, inputs, {'route': 'scope-gap'})
        for ids in (['V001'], ['V001', 'V003']):
            with self.subTest(ids=ids), self.assertRaisesRegex(ContractError, '已固定'):
                check(rules, inputs, {'route': 'review', 'observations': dict.fromkeys(ids, {})})

    def test_review_cannot_pass_an_untested_handoff(self):
        rules = {'coverage': {'scope': 'plan', 'result': 'review', 'when': 'passed', 'all_tested': 'observations'}}
        inputs = {'plan': {'V001': {}}, 'observations': {'V001': {'status': 'blocked'}}}
        check(rules, inputs, {'route': 'recheck'})
        with self.assertRaisesRegex(ContractError, '仍有未实测'):
            check(rules, inputs, {'route': 'passed', 'review': {'V001': {'status': 'tested'}}})

    def test_limited_closeout_preserves_coverage_without_claiming_full_validation(self):
        rules = {'coverage': [
            {'scope': 'plan', 'result': 'review', 'when': 'passed', 'all_tested': 'observations'},
            {'scope': 'plan', 'result': 'review', 'when': 'completed-with-limits'},
        ]}
        inputs = {'plan': {'V001': {}, 'V002': {}},
                  'observations': {'V001': {'status': 'tested'}, 'V002': {'status': 'source_only'}}}
        review = {'V001': {'status': 'tested'}, 'V002': {'status': 'blocked'}}
        check(rules, inputs, {'route': 'completed-with-limits', 'review': review})
        with self.assertRaisesRegex(ContractError, '已固定'):
            check(rules, inputs, {'route': 'completed-with-limits', 'review': {'V001': review['V001']}})
        with self.assertRaisesRegex(ContractError, '仍有未实测'):
            check(rules, inputs, {'route': 'passed', 'review': dict.fromkeys(review, {'status': 'tested'})})

    def test_recheck_requires_known_ids_and_cannot_retry_the_same_evidence_again(self):
        rules = {'recheck': {'when': 'recheck', 'scope': 'plan', 'observations': 'observations', 'items': 'retry'}}
        plan = {'V001': {'path': '/original'}, 'V002': {'path': '/other'}}
        observations = dict.fromkeys(plan, {'status': 'source_only'})
        inputs = {'plan': plan, 'observations': observations}
        first = {'route': 'recheck', 'retry': {'V001': {'action': 'Try the available login'}}}
        check(rules, inputs, first)
        previous = [(inputs, first)]
        check(rules, inputs, {'route': 'recheck', 'retry': {'V002': {}}}, previous=previous)
        with self.assertRaisesRegex(ContractError, '具体编号'):
            check(rules, inputs, {'route': 'recheck', 'retry': {'V003': {}}}, previous=previous)
        with self.assertRaisesRegex(ContractError, 'V001.*退回过'):
            check(rules, inputs, {'route': 'recheck', 'retry': {'V001': {'action': 'Reword the request'}}},
                  previous=previous)
        revised = {**inputs, 'plan': {**plan, 'V001': {'path': '/corrected'}}}
        check(rules, revised, first, previous=previous)
        improved = {**inputs, 'observations': {**observations, 'V001': {'status': 'partial'}}}
        check(rules, improved, first, previous=previous)

    def test_qa_rejects_partial_totals_when_passed(self):
        rules = {'counts': ['tally', 'screen_review']}
        output = {'route': 'passed', 'tally': {'total': 12, 'passed': 12},
                  'screen_review': {'total': 24, 'passed': 24, 'screenshots': 24}}
        check(rules, {}, output)
        for field in ('passed', 'screenshots'):
            with self.subTest(field=field), self.assertRaisesRegex(ContractError, '必须一致'):
                check(rules, {}, {**output, 'screen_review': {**output['screen_review'], field: 1}})


class GroupQuotaHandoffTests(unittest.TestCase):
    def test_shortfall_blocks_the_edge_and_keeps_the_original_submission_for_retry(self):
        from unittest.mock import Mock, patch
        from runteams_core.pipelines import source_pipeline_flow as flow
        rule = {'groups':'groups','targets':'targets','items':'rows','group':'group','identity':'key'}
        unit = {'output_schema':{'x-runteams-handoff-checks':{'group_quota':rule}}}
        inputs = {'groups':['a','b'],'targets':{'a':1,'b':2}}
        position = {'key':'first','skill_key':'find'}
        context = {'asset':{'pipeline':{'positions':[position]}},'position_key':'first'}
        frozen = {'pipeline_work':context,'pipeline_visit':1,'package':{},'employee_run_id':7,
                  'send_admitted':True,'work_chat_id':23}
        core = Mock()
        core._matching_edge.return_value = None
        partial = {'rows':[{'group':'a','key':'one'},{'group':'b','key':'two'}]}
        with patch.object(flow,'declared',return_value=unit), patch.object(flow,'parameters',return_value=inputs):
            with self.assertRaisesRegex(ContractError,'b 缺 1'):
                flow._check_downstream(core,None,frozen,{'status':'completed','output':partial})
            core._matching_edge.assert_not_called()
            blocked = {'status':'blocked','output':partial}
            missing = flow._check_downstream(core,None,frozen,blocked)
            self.assertEqual(missing,{'b':1})
            frozen.update(pipeline_submission={'result':blocked},pipeline_applied_result=True,
                          pipeline_quota_remaining=missing)
            self.assertFalse(flow._queue_blocker_review(core,None,{'state':'running'},frozen,blocked,{},None))
            flow.prepare_continuation(frozen,'test')
            self.assertEqual(flow._quota_checkpoint(frozen),partial)
            context['asset']['employees'] = [{'ref':'one'}]
            position.update(kind='employee',employee_ref='one')
            frozen['pipeline_input'] = {'objective':'收集资料'}
            stage = flow.stage_assignment(frozen)
            self.assertEqual(stage['remaining_by_group'],{'b':1})
            self.assertIn('"b": 1', flow.stage_prompt(stage))
            with self.assertRaisesRegex(ContractError,'遗漏'):
                flow._check_downstream(core,None,frozen,{'status':'blocked','output':{'rows':[]}})
            complete = {'rows':partial['rows']+[{'group':'b','key':'three'}]}
            self.assertIsNone(flow._check_downstream(core,None,frozen,{'status':'completed','output':complete}))

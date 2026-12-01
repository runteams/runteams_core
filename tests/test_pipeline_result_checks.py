import unittest

from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines.pipeline_result_checks import check


class PipelineResultChecksTests(unittest.TestCase):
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

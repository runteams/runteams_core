"""Task changes are bounded by the existing input and handoff contracts."""
import copy
from unittest import TestCase
from unittest.mock import patch

from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import external_deliveries, pipeline_task_changes as changes
from runteams_core.pipelines import source_pipeline_flow as flow
from runteams_core.pipelines.pipeline_result_checks import check


class TaskChangesTests(TestCase):
    def setUp(self):
        fields = [
            dict(key='languages', source='user', type='multiselect', options=['zh','en'], required=True),
            dict(key='quantity', source='user', type='number', constraints={'min':1,'max':10,'step':1}),
            dict(key='goal', source='user', type='select', options=['text','full']),
            dict(key='device', source='user', type='select', options=['real','simulator']),
            dict(key='password', source='user', type='secret'),
            dict(key='folder', source='user', type='text', display='setup'),
            dict(key='private', source='user', type='text', visible_to=['later']),
            dict(key='evidence', source='employee', type='text', writers=['write'])]
        self.graph = {'parameters': fields, 'delivery':{
            'parameter':'goal', 'goals':{'text':['story'],'full':['story','media']},
            'sections':{'story':{'output':'evidence'},'media':{
                'output':'evidence','required_files':{'movie':'Movie'}}}},
            'positions':[dict(kind='employee',key='write',employee_ref='a',skill_key='task'),
                         dict(kind='employee',key='later',employee_ref='a',name='Check')]}
        self.frozen = {'pipeline_visit':2,'pipeline_work':{'position_key':'write',
            'asset':{'pipeline':self.graph,'employees':[{'ref':'a'}]}},
            'pipeline_input':{'objective':'Write and illustrate','parameters':{
                'quantity':5,'goal':'full','languages':['zh','en'],'device':'real','private':'internal'}}}

    def test_review_requires_distinct_model_written_choices_and_a_specific_prompt(self):
        review = {'question':'Deliver only the text?',
                  'apply':{'label':'Deliver text', 'description':'Skip the movie.'},
                  'revise':{'label':'Change format', 'description':'Keep the current plan for now.',
                            'response_prompt':'Which files do you want?'}}
        self.assertEqual(changes.review_copy(review), tuple(review.values()))
        for patch in ({'question':'  '}, {'apply':dict(review['apply'], label=' Change Format ')},
                      {'revise':dict(review['revise'], response_prompt=' ')},
                      {'revise':dict(review['revise'], action='apply')}, {'apply':{}}):
            with self.subTest(patch=patch), self.assertRaises(ContractError):
                changes.review_copy({**review, **patch})

    def test_current_brief_delivery_and_subsequent_stage_agree(self):
        original = copy.deepcopy(self.frozen)
        update = changes.plan(self.frozen, {'objective':'Write a short text',
            'parameters':{'languages':['zh'],'goal':'text','quantity':3,'device':'simulator'}})
        self.assertEqual(self.frozen, original)
        self.assertEqual(update['initial_pipeline_input'], original['pipeline_input'])
        revised = {**self.frozen,**update}
        self.assertEqual(set(external_deliveries.requirements(original)), {'movie'})
        self.assertEqual(external_deliveries.requirements(revised), {})
        self.assertEqual(flow.stage_assignment(revised)['assignment'], 'Write a short text')
        later = flow.stage_assignment(revised, dict(revised['pipeline_work'], position_key='later'))
        self.assertEqual(later['project_background'], 'Write a short text')
        self.assertEqual(len(later['task_changes']),5)
        self.assertIn('simulator', flow.stage_prompt(later))
        self.assertNotIn('internal', flow.stage_prompt(later))
        self.assertEqual(revised['pipeline_input']['parameters']['languages'],['zh'])
        self.assertEqual(revised['pipeline_input']['parameters']['quantity'],3)
        with self.assertRaises(ContractError):
            check({'coverage':{'scope':'plan','result':'observations'}},
                  {'plan':{'mandatory':{}}}, {'observations':{}})

    def test_no_authority_over_approvals_hidden_inputs_credentials_or_evidence(self):
        fields = changes.editable(self.frozen)['parameters']
        self.assertEqual(set(fields), {'quantity','goal','languages','device'})
        for field,value in [('private','x'),('password','x'),('folder','x'),('evidence','x'),
                            ('goal','unlisted'),('quantity',0),('quantity',2.5),('languages',[])]:
            with self.subTest(field=field), self.assertRaises(ContractError):
                changes.plan(self.frozen, {'parameters':{field:value}})
        for invalid in ({'approval':'approved'},{'route':'done'},{'checks':{}},{'objective':'  '},{}):
            with self.assertRaises(ContractError):
                changes.plan(self.frozen, invalid)

    def test_changing_a_number_uses_saved_progress_and_preserves_unaffected_groups(self):
        rule = dict(groups='areas', targets='counts', items='rows', group='area', identity='id')
        unit = {'output_schema':{'x-runteams-handoff-checks':{'group_quota':rule}}}
        self.graph.pop('parameters')
        self.frozen.update(package={}, pipeline_quota_remaining={'west':4,'east':5})
        params = {'areas':['west','east'],'counts':{'west':5,'east':5}}
        self.frozen['pipeline_input']['parameters'] = params
        prior = {'rows':[{'area':'west','id':'one'}]}
        with patch.object(flow,'declared',return_value=unit):
            update = changes.plan(self.frozen, {'parameters':{'counts':{'west':3}}}, prior)
            self.assertEqual(update['pipeline_quota_remaining'], {'west':2,'east':5})
            self.assertEqual(update['pipeline_input']['parameters']['counts'], {'west':3,'east':5})
            with self.assertRaises(ContractError):
                changes.plan(self.frozen, {'parameters':{'counts':{'west':3}}}, {'rows':[]})

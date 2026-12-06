import json
import sqlite3
import unittest

from runteams_core.pipelines.source_pipeline_work import approval_note_choices


class ApprovalNoteChoicesTests(unittest.TestCase):
    def test_choices_belong_to_the_waiting_run_and_have_text_titles(self):
        with sqlite3.connect(':memory:') as db:
            db.execute('CREATE TABLE employee_runs(id,workflow_run_id,position_key,output_json)')
            def save(run, workflow, title):
                brief = {'recommended_id': 'A', 'candidates': [{'id': 'A', 'title': title}]}
                db.execute('INSERT INTO employee_runs VALUES(?,?,?,?)',
                           (run, workflow, 'topic', json.dumps({'output': {'topic_brief': brief}})))
            save(10, 7, 'Current')
            save(11, 7, 123)
            save(12, 9, 'Other')
            def project(source_run, declared=True):
                position = {'key': 'choose-topic'}
                if declared:
                    position['note_choices'] = {'source_position': 'topic', 'output_key': 'topic_brief'}
                frozen = {'pipeline_work': {'asset': {'key': 'production', 'pipeline': {'positions': [position]}}},
                          'pipeline_waiting': {'kind': 'approval', 'position_key': 'choose-topic', 'source_run_id': source_run}}
                return approval_note_choices(db, 7, 'needs_approval', 'choose-topic', frozen)
            self.assertEqual(project(10), [{'id': 'A', 'label': 'A · Current', 'recommended': True}])
            self.assertEqual(project(11), [])
            self.assertEqual(project(12), [])
            self.assertEqual(project(10, declared=False), [])

    def test_declared_choices_follow_the_upstream_position_and_the_current_visit(self):
        from runteams_core.foundation.contracts import ContractError
        from runteams_core.pipelines.pipeline_definition import normalize_pipeline_definition
        declaration = {'source_position': 'estimate', 'output_key': 'plans'}
        graph = {'edges': [{'from': 'estimate', 'to': 'review'}], 'positions': [{'key': 'estimate', 'kind': 'employee', 'employee_id': 1},
                               {'key': 'review', 'kind': 'approval', 'note_choices': declaration}]}
        self.assertEqual(normalize_pipeline_definition(graph)['positions'][1]['note_choices'], declaration)
        frozen = {'pipeline_work': {'asset': {'key': 'budget', 'pipeline': graph}},
                  'pipeline_waiting': {'kind': 'approval', 'position_key': 'review', 'source_run_id': 4}}
        with sqlite3.connect(':memory:') as db:
            db.execute('CREATE TABLE employee_runs(id,workflow_run_id,position_key,output_json)')
            brief = {'recommended_id': 'compact', 'candidates': [{'id': 'compact', 'title': 'Compact plan'}]}
            db.execute('INSERT INTO employee_runs VALUES(4,8,?,?)',
                       ('estimate', json.dumps({'output': {'plans': brief}})))
            def choices():
                return approval_note_choices(db, 8, 'needs_approval', 'review', frozen)
            self.assertEqual(choices(), [{'id': 'compact', 'label': 'compact · Compact plan', 'recommended': True}])
            frozen['pipeline_waiting']['position_key'] = 'another'
            self.assertEqual(choices(), [])
            frozen['pipeline_waiting']['position_key'] = 'review'
            db.execute("UPDATE employee_runs SET position_key='other'")
            self.assertEqual(choices(), [])
        declaration['source_position'] = 'missing'
        with self.assertRaises(ContractError):
            normalize_pipeline_definition(graph)

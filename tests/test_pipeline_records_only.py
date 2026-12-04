"""Record-only endings retain completion semantics across source/local contracts."""
from copy import deepcopy
import json
import sqlite3
import unittest
from contextlib import closing

from jsonschema import Draft202012Validator
from runteams_core.authoring.creator_definitions import author_schema
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines.pipeline_definition import normalize_pipeline_definition
from runteams_core.pipelines.portable_pipeline import pipeline_schema, portable_definition
from runteams_core.pipelines.source_pipeline_settings import _overview_record


class RecordsOnlyTests(unittest.TestCase):
    def setUp(self):
        self.definition = {
            'positions': [{'key': 'scout', 'kind': 'employee', 'name': 'Scout',
                           'employee_id': 1, 'skill_key': 'scan'}],
            'edges': [{'from': 'scout', 'to': 'empty', 'when': 'no_changes'}],
            'states': [{'key': 'empty', 'kind': 'done', 'name': 'No candidates', 'records_only': True}],
        }

    def test_round_trip_retains_completion_and_record_policy(self):
        normalized = normalize_pipeline_definition(self.definition)
        self.assertEqual(normalized['states'], self.definition['states'])
        exported = portable_definition(normalized, {1: 'scout'})
        self.assertEqual(exported['states'], self.definition['states'])
        self.assertEqual(exported['edges'], normalized['edges'])
        Draft202012Validator(pipeline_schema()['$defs']['state']).validate(exported['states'][0])

    def test_board_order_is_portable_without_changing_routing(self):
        self.definition['board_order'] = ['empty', 'scout']
        normalized = normalize_pipeline_definition(self.definition)
        graph = portable_definition(normalized, {1: 'scout'})
        self.assertEqual(graph['board_order'], ['empty', 'scout'])
        self.assertEqual(normalized['edges'], self.definition['edges'])
        for order in (['missing'], ['scout', 'scout'], 'scout'):
            with self.subTest(order=order), self.assertRaises(ContractError):
                normalize_pipeline_definition({**self.definition, 'board_order': order})

    def test_only_completed_endings_may_hide_cards(self):
        for kind, policy in [('pool', True), ('dropped', True), ('done', 'true'), ('done', 1)]:
            value = deepcopy(self.definition)
            value['states'][0].update(kind=kind, records_only=policy)
            with self.subTest(kind=kind, policy=policy):
                with self.assertRaises(ContractError):
                    normalize_pipeline_definition(value)
                self.assertFalse(Draft202012Validator(pipeline_schema()['$defs']['state']).is_valid(value['states'][0]))

    def test_source_authoring_uses_the_same_record_only_contract(self):
        definition = portable_definition(normalize_pipeline_definition(self.definition), {1: 'scout'})
        source = {'schema': 'runteams.pipeline-source/3', 'key': 'scan',
                  'employees': [{'ref': 'scout', 'source': 'employees/scout.json'}],
                  'pipeline': {'name': 'Scout', **definition}}
        Draft202012Validator(author_schema('pipeline')).validate(source)

    def test_empty_draft_can_keep_declared_employees_and_existing_states(self):
        graph = {'name': 'Scout', 'positions': [], 'edges': [], 'states': self.definition['states']}
        source = {'schema': 'runteams.pipeline-source/3', 'pipeline': graph,
                  'employees': [{'ref': 'scout', 'source': 'employees/scout.json'}]}
        Draft202012Validator(author_schema('pipeline')).validate(source)
        with self.assertRaises(ContractError):
            normalize_pipeline_definition(graph)

    def test_existing_states_and_explicit_false_keep_default_visibility(self):
        for policy in [None, False]:
            value = deepcopy(self.definition)
            if policy is None:
                value['states'][0].pop('records_only')
            else:
                value['states'][0]['records_only'] = policy
            self.assertEqual(normalize_pipeline_definition(value)['states'], value['states'])

    def test_overview_reports_workflow_time_and_the_latest_recorded_execution_position(self):
        row = {'id': 10, 'state': 'paused', 'created_at': '2026-12-01T10:00:00Z',
               'updated_at': '2026-12-01T11:00:00Z', 'project_name': 'Travel'}
        with closing(sqlite3.connect(':memory:')) as connection:
            connection.row_factory = sqlite3.Row
            connection.execute('CREATE TABLE employee_runs(id, workflow_run_id, position_key, input_json, output_json)')
            without_run = _overview_record(None, connection, row, 9, {}, [])
            self.assertNotIn('execution_position', without_run)
            order = {'pipeline_work': {'asset': {'pipeline': {'positions': [{'key': 'review', 'name': 'Review'}]}}},
                     'payload': {'context': {'pipeline_stage': {'position_name': 'Old review'}}}}
            connection.executemany('INSERT INTO employee_runs VALUES (?, ?, ?, ?, ?)', [
                (1, 10, 'scout', '{}', '{"summary":"Earlier result"}'),
                (2, 10, 'review', json.dumps(order), '{"summary":"Latest result"}'),
                (3, 11, 'unrelated', '{}', '{}'),
            ])
            result = _overview_record(None, connection, row, 9, {}, [])
            self.assertEqual(result['execution_position'], {'key': 'review', 'name': 'Review'})
            self.assertEqual(result['created_at'], row['created_at'])
            self.assertEqual(result['updated_at'], row['updated_at'])
            self.assertEqual(result['summary'], 'Latest result')
            self.assertEqual(result['project_name'], 'Travel')
            self.assertEqual(_overview_record(None, connection, row, 9, {}, [{'summary': 'Published report'}])['summary'],
                             'Published report')

import copy
import unittest

from jsonschema import Draft202012Validator

from runteams_core.foundation.contracts import ContractError
from runteams_core.teams import team_source


def source():
    return {'schema': 'runteams.team-source/3', 'description': 'Research team', 'avatar': 'preset:colleague:colleague-001',
            'team': {'name': 'Research', 'lead': {'name': 'Lead', 'instructions': 'Split the work.'},
                     'standard': 'Cite sources.',
                     'members': [{'key': 'search', 'name': 'Searcher', 'description': 'Finds pages', 'employee_ref': 'searcher'},
                                 {'key': 'write', 'name': 'Writer', 'description': 'Writes', 'instructions': 'Write clearly.'}],
                     'playbooks': [{'key': 'compare', 'name': 'Compare', 'text': 'Compare two things.'}],
                     'limits': {'max_parallel': 3}},
            'employees': [{'ref': 'searcher', 'source': 'employees/searcher.json'}]}


class TeamSourceTest(unittest.TestCase):
    def errors(self, value):
        return list(Draft202012Validator(team_source.author_schema()).iter_errors(value))

    def test_a_team_source_has_the_pipeline_shape_with_a_team_graph(self):
        self.assertEqual(self.errors(source()), [])
        properties = team_source.author_schema()['properties']
        self.assertNotIn('pipeline', properties)
        self.assertIn('configuration', properties)
        self.assertIn('programs', properties)

    def test_schema_rejects_a_pipeline_graph_and_unknown_fields(self):
        value = source()
        value['pipeline'] = {'positions': []}
        self.assertTrue(self.errors(value))
        value = source()
        value['team']['members'][0]['surprise'] = 1
        self.assertTrue(self.errors(value))

    def test_members_must_use_bundled_employees_once(self):
        value = source()
        value['team']['members'][0]['employee_ref'] = 'missing'
        with self.assertRaises(ContractError):
            team_source.check(value)
        value = source()
        value['team']['members'][1].pop('instructions')
        with self.assertRaises(ContractError):
            team_source.check(value)
        value = source()
        value['employees'].append({'ref': 'extra', 'source': 'employees/extra.json'})
        with self.assertRaises(ContractError):
            team_source.check(value)

    def test_definition_round_trips_through_the_source(self):
        definition = team_source.to_definition(source(), 'research', resolve=lambda ref: {'ref': ref})
        self.assertEqual(definition['members'][0]['employee'], {'ref': 'searcher'})
        self.assertEqual(definition['limits']['max_parallel'], 3)
        part = team_source.from_definition(definition, lambda employee: employee['ref'])
        self.assertEqual(part['members'][0]['employee_ref'], 'searcher')
        self.assertEqual(part['members'][1]['instructions'], 'Write clearly.')
        again = team_source.to_definition({**source(), **team_source.shared_fields(definition), 'team': part}, 'research', resolve=lambda ref: {'ref': ref})
        self.assertEqual(again, definition)


if __name__ == '__main__':
    unittest.main()

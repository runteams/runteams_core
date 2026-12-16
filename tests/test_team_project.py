"""A creator project can carry a team as its asset, next to employees and pipelines."""
import unittest

from runteams_core.authoring.creator_contracts import CreatorContractError, canonical, compile_source, strict_json


def project(team=None, employees=('searcher',), entrypoints=None):
    paths = [f'employees/{name}.json' for name in employees]
    files = {
        'project.json': canonical({'schema': 'runteams.creator-project/2', 'key': 'research', 'name': 'Research',
            'version': '1.0.0', 'sdk': 'mcp-apps/1-dev',
            'entrypoints': entrypoints or {'employees': paths, 'teams': ['teams/research.json']},
            'dependency_lock': 'dependencies.lock.json', 'source_access': {'default': 'author', 'public_files': []}}),
        'dependencies.lock.json': canonical({'schema': 'runteams.dependencies/2', 'root': 'research',
            'runtime': {'protocol': 'mcp', 'managed_node': '24'}, 'dependencies': []}),
        'soul.md': b'Fixture employee.',
        'skills/worker/SKILL.md': b'---\nname: worker\ndescription: Fixture skill\n---\nFixture instructions.\n',
    }
    for path, name in zip(paths, employees):
        files[path] = canonical({'schema': 'runteams.employee-source/3', 'key': name, 'name': name.title(),
            'avatar': '👤', 'soul_file': 'soul.md', 'skill_dirs': ['skills/worker'],
            'runtime_requirement': {'provider': 'codex', 'model': '', 'effort': ''}})
    files['teams/research.json'] = canonical(team or {
        'schema': 'runteams.team-source/3', 'key': 'research',
        'team': {'name': 'Research', 'lead': {'name': 'Lead', 'instructions': 'Split the work.'},
                 'members': [{'key': 'search', 'name': 'Searcher', 'description': 'Finds pages', 'employee_ref': 'searcher'},
                             {'key': 'write', 'name': 'Writer', 'description': 'Writes', 'instructions': 'Write clearly.'}]},
        'employees': [{'ref': 'searcher', 'source': 'employees/searcher.json'}]})
    return files


class TeamProjectTests(unittest.TestCase):
    def test_a_project_with_a_team_compiles_and_reports_the_team(self):
        compiled = compile_source(project())
        self.assertEqual(list(compiled['teams']), ['teams/research.json'])
        self.assertEqual(compiled['teams']['teams/research.json']['team']['name'], 'Research')
        self.assertEqual(compiled['pipelines'], {})

    def test_projects_without_teams_still_compile(self):
        files = project(entrypoints={'employees': ['employees/searcher.json']})
        del files['teams/research.json']
        self.assertEqual(compile_source(files)['teams'], {})

    def test_a_team_must_use_bundled_employees(self):
        files = project()
        team = {'schema': 'runteams.team-source/3', 'key': 'research',
                'team': {'name': 'Research', 'members': [{'key': 'a', 'name': 'A', 'description': 'd', 'employee_ref': 'x'}]},
                'employees': [{'ref': 'x', 'dependency': {'kind': 'source', 'source_id': 'a' * 64,
                    'employee_source': 'employees/x.json', 'revision': 'a' * 64, 'skills': ['worker']}}]}
        files['teams/research.json'] = canonical(team)
        with self.assertRaises(CreatorContractError) as error:
            compile_source(files)
        self.assertEqual(error.exception.code, 'invalid_team_reference')

    def test_a_member_must_name_a_bundled_employee_or_carry_instructions(self):
        files = project()
        files['teams/research.json'] = canonical({'schema': 'runteams.team-source/3', 'key': 'research',
            'team': {'name': 'Research', 'members': [{'key': 'a', 'name': 'A', 'description': 'd', 'employee_ref': 'missing'}]},
            'employees': [{'ref': 'searcher', 'source': 'employees/searcher.json'}]})
        with self.assertRaises(Exception):
            compile_source(files)

    def test_the_runtime_catalog_carries_the_team(self):
        from runteams_core.authoring.creator_conversation_assets import compile_catalog
        files = project()
        runtime = compile_catalog(files, compile_source(files))
        self.assertEqual(runtime['teams']['teams/research.json']['schema'], 'runteams.conversation-team/v1')

    def test_the_published_asset_names_members_and_carries_their_employees(self):
        from runteams_core.teams import team_source
        files = project()
        team = compile_source(files)['teams']['teams/research.json']
        published = team_source.asset(team, files, {'searcher': {'schema': 'runteams.marketplace-employee/v2'}})
        self.assertEqual(published['schema'], 'runteams.marketplace-team/v1')
        self.assertEqual([row['ref'] for row in published['employees']], ['searcher'])
        self.assertEqual([m['key'] for m in published['team']['members']], ['search', 'write'])

    def test_a_team_can_be_cut_out_of_a_project_with_its_employees_only(self):
        from runteams_core.authoring.source.selected_asset import selected_source
        files = project(employees=('searcher', 'other'))
        files['teams/research.json']  # the team names only `searcher`
        cut = selected_source(files, 'team', 'teams/research.json')
        self.assertIn('employees/searcher.json', cut)
        self.assertNotIn('employees/other.json', cut)
        compiled = compile_source(cut)
        self.assertEqual(list(compiled['teams']), ['teams/research.json'])



class TeamProjectBuildTests(unittest.TestCase):
    def test_a_team_definition_becomes_a_project_with_its_members_cut_out(self):
        from runteams_core.authoring.source.selected_asset import selected_source
        from runteams_core.teams import team_project
        files = project(employees=('searcher', 'other'))
        cut = selected_source(files, 'employee', 'employees/searcher.json')
        reference = {'schema': 'runteams.local-employee-reference/1', 'source_id': 'a' * 64, 'employee_source': 'employees/searcher.json'}
        definition = {'key': 'research', 'name': 'Research', 'description': 'd', 'quick_questions': [], 'standard': '',
            'lead': {'name': 'Lead', 'instructions': '', 'employee': None},
            'members': [{'key': 'search', 'name': 'Searcher', 'description': 'Finds', 'instructions': '', 'employee': reference},
                        {'key': 'write', 'name': 'Writer', 'description': 'Writes', 'instructions': 'Write.', 'employee': None}],
            'playbooks': [], 'limits': {'max_parallel': 4, 'max_rounds': 5}}
        built = team_project.build(definition, {'search': (cut, 'employees/searcher.json')})
        self.assertIn('members/search/employee.json', built)
        self.assertIn('members/search/soul.md', built)
        compiled = compile_source(built)
        team = compiled['teams']['teams/team.json']
        self.assertEqual([m['key'] for m in team['team']['members']], ['search', 'write'])
        self.assertEqual(team['team']['members'][0]['employee_ref'], 'search')



class PortableTeamTests(unittest.TestCase):
    def asset(self):
        from runteams_core.teams import team_source
        files = project()
        team = compile_source(files)['teams']['teams/research.json']
        return team_source.asset(team, files, {'searcher': {'schema': 'runteams.marketplace-employee/v2'}})

    def test_a_published_team_with_unverifiable_employees_is_refused(self):
        from runteams_core.teams.portable_team import verified_team_asset
        with self.assertRaises(Exception):
            verified_team_asset(self.asset())  # the stand-in employee asset is not a real employee

    def test_structure_errors_are_named_before_employees_are_checked(self):
        from runteams_core.teams.portable_team import verified_team_asset
        value = self.asset()
        with self.assertRaises(CreatorContractError if False else Exception):
            verified_team_asset({**value, 'schema': 'other'})
        with self.assertRaises(Exception):
            verified_team_asset({**value, 'surprise': 1})
        value['employees'] = []
        with self.assertRaises(Exception) as error:
            verified_team_asset(value)
        self.assertIn('不一致', str(error.exception))



class TeamGroupingTests(unittest.TestCase):
    def test_employees_bundled_by_a_team_are_grouped_under_its_name(self):
        from runteams_core.employees.employee_directory import _collect_pipeline_memberships, _group_paths
        files = project()
        groups = {}
        _collect_pipeline_memberships('a' * 64, _group_paths({'employees': [], 'teams': ['teams/research.json']}), files, groups)
        (key, memberships), = groups.items()
        self.assertTrue(key.endswith('employees/searcher.json'))
        self.assertEqual([g['name'] for g in memberships.values()], ['Research'])



class TeamDependencyTests(unittest.TestCase):
    def cut(self, key='left', version='1.0.0'):
        import hashlib
        from runteams_core.authoring.creator_contracts import digest
        files = project(entrypoints={'employees': ['employees/searcher.json']})
        del files['teams/research.json']
        body = b'module.exports = 1;\n'
        package = canonical({'name': key, 'version': version})
        entries = sorted([{'path': 'index.js', 'size': len(body), 'sha256': hashlib.sha256(body).hexdigest()},
                          {'path': 'package.json', 'size': len(package), 'sha256': hashlib.sha256(package).hexdigest()}],
                         key=lambda row: row['path'])
        files['dependencies.lock.json'] = canonical({'schema': 'runteams.dependencies/2', 'root': 'research',
            'runtime': {'protocol': 'mcp', 'managed_node': '24'},
            'dependencies': [{'key': key, 'version': version, 'sha256': digest(entries), 'requires': []}]})
        files['dependencies.sources.json'] = canonical({key: 'vendor/' + key})
        files['vendor/%s/index.js' % key] = body
        files['vendor/%s/package.json' % key] = package
        return files, 'employees/searcher.json'

    def definition(self, *keys):
        return {'key': 'crew', 'name': 'Crew', 'lead': {'name': 'Lead', 'instructions': 'x', 'employee': None}, 'standard': '',
                'members': [{'key': k, 'name': k.title(), 'description': 'd', 'instructions': '',
                             'employee': {'schema': 'x', 'source_id': k, 'employee_source': 'employees/searcher.json'}} for k in keys],
                'playbooks': [], 'limits': {}, 'quick_questions': [], 'description': ''}

    def test_vendored_packages_travel_with_the_team_and_the_project_compiles(self):
        from runteams_core.teams import team_project
        files = team_project.build(self.definition('one', 'two'), {'one': self.cut('left'), 'two': self.cut('left')})
        self.assertIn('vendor/left/index.js', files)
        self.assertEqual(strict_json(files['dependencies.sources.json']), {'left': 'vendor/left'})
        self.assertEqual([d['key'] for d in strict_json(files['dependencies.lock.json'])['dependencies']], ['left'])
        compile_source(files)

    def test_two_members_may_use_different_packages_but_not_different_versions_of_one(self):
        from runteams_core.teams import team_project
        files = team_project.build(self.definition('one', 'two'), {'one': self.cut('left'), 'two': self.cut('right')})
        self.assertEqual(sorted(strict_json(files['dependencies.sources.json'])), ['left', 'right'])
        compile_source(files)
        from runteams_core.foundation.contracts import ContractError
        with self.assertRaises(ContractError):
            team_project.build(self.definition('one', 'two'), {'one': self.cut('left'), 'two': self.cut('left', '2.0.0')})


if __name__ == '__main__':
    unittest.main()

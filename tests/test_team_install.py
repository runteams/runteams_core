"""A published team installs as an editable local project and publishes again unchanged."""
import unittest

from runteams_core.authoring.creator_contracts import canonical, compile_source, strict_json
from runteams_core.authoring.creator_definitions import compile_definitions
from runteams_core.teams import team_install
from runteams_core.teams.portable_team import verified_team_asset

STARTERS = [
    {'title': '整理项目进度', 'prompt': '请整理本周的项目进度。', 'icon': 'doc',
     'translations': {'en': {'title': 'Summarize progress', 'prompt': 'Summarize project progress this week.'}}},
    {'title': 'Flag blockers', 'prompt': 'Flag open blockers in the project.'},
]


def source():
    return {
        'project.json': canonical({'schema': 'runteams.creator-project/2', 'key': 'crew', 'name': 'Crew',
            'version': '1.0.0', 'sdk': 'mcp-apps/1-dev',
            'entrypoints': {'employees': ['employees/e.json'], 'teams': ['teams/crew.json']},
            'dependency_lock': 'dependencies.lock.json', 'source_access': {'default': 'author', 'public_files': []}}),
        'dependencies.lock.json': canonical({'schema': 'runteams.dependencies/2', 'root': 'crew',
            'runtime': {'protocol': 'mcp', 'managed_node': '24'}, 'dependencies': []}),
        'employees/e.json': canonical({'schema': 'runteams.employee-source/3', 'key': 'worker', 'name': 'Worker',
            'avatar': '👤', 'soul_file': 'soul.md', 'skill_dirs': ['skills/project']}),
        'soul.md': b'Summarize project progress.',
        'skills/project/SKILL.md': b'---\nname: project\ndescription: Summarize project progress\n---\n',
        'skills/project/runteams.json': canonical({'schema': 'runteams.package-extension/v3',
            'display_name': 'Project reporting', 'tools': [], 'execution': {},
            'work': {'name': 'Project reporting', 'summary': 'Summarize project progress.',
                'objective': 'Produce a status report.', 'input_schema': {'type': 'object'},
                'output_schema': {'type': 'object'}, 'steps': [{'id': 'read', 'instruction': 'Read the project notes.'}],
                'acceptance': [{'id': 'summary', 'label': 'Summary', 'criterion': 'Summarize the current status.'}],
                'deliverables': [], 'assets': [], 'result_actions': [], 'examples': STARTERS}}),
        'teams/crew.json': canonical({'schema': 'runteams.team-source/3', 'key': 'crew',
            'description': 'Reports on projects', 'quick_questions': STARTERS,
            'team': {'name': 'Crew', 'lead': {'name': 'Lead', 'instructions': 'Split the work.'},
                'members': [{'key': 'report', 'name': 'Reporter', 'description': 'Writes status', 'employee_ref': 'worker'},
                            {'key': 'check', 'name': 'Checker', 'description': 'Checks it', 'instructions': 'Check carefully.'}]},
            'employees': [{'ref': 'worker', 'source': 'employees/e.json'}]}),
    }


class TeamInstallTests(unittest.TestCase):
    def published(self, files):
        return compile_definitions(files, compile_source(files))['teams']['teams/crew.json']

    def test_the_published_team_verifies(self):
        verified_team_asset(self.published(source()))

    def test_an_installed_team_is_editable_source_that_publishes_the_same_team(self):
        asset = self.published(source())
        files = team_install.project_files(asset, 'crew-copy')
        compiled = compile_source(files)
        self.assertEqual(list(compiled['teams']), ['teams/team.json'])
        again = compile_definitions(files, compiled)['teams']['teams/team.json']
        self.assertEqual(again['team'], asset['team'])
        self.assertEqual(again['employees'], asset['employees'])
        self.assertEqual(strict_json(files['members/report/employee.json'])['soul_file'], 'members/report/soul.md')

    def test_description_and_quick_questions_survive_publication(self):
        asset = self.published(source())
        self.assertEqual(asset['team']['description'], 'Reports on projects')
        self.assertEqual(len(asset['team']['quick_questions']), 2)

    def test_a_tampered_asset_does_not_install(self):
        asset = self.published(source())
        asset['team']['members'][0]['employee_ref'] = 'ghost'
        with self.assertRaises(Exception):
            team_install.project_files(asset, 'crew-copy')



def png(color):
    import io
    from PIL import Image
    out = io.BytesIO()
    Image.new('RGB', (32, 32), color).save(out, 'PNG')
    return out.getvalue()


class TeamAssetFieldsTests(unittest.TestCase):
    def files(self):
        from runteams_core.automation.automation_template_contract import put
        files = source()
        team = strict_json(files['teams/crew.json'])
        team.update({'avatar': 'crew.png', 'workspace_background': 'crew-bg.png',
                     'configuration': {'schema': 'runteams.employee-configuration/1', 'groups': [{'key': 'main', 'label': 'Main', 'fields': [{'key': 'topic', 'label': 'Topic', 'type': 'text'}]}]}})
        files['teams/crew.json'] = canonical(team)
        files['crew.png'] = png('red')
        files['crew-bg.png'] = png('blue')
        return put(files, 'teams/crew.json', [{'id': '6f1f0c0e-5c61-4c3b-9d0e-7a0d4b5f2a11', 'name': 'Daily', 'objective': 'Report', 'schedule_kind': 'daily',
                                              'interval_sec': 3600, 'schedule': {'timezone': 'UTC', 'time': '09:00'}}])

    def test_avatar_background_configuration_and_templates_survive_publish_install_publish(self):
        files = self.files()
        asset = compile_definitions(files, compile_source(files))['teams']['teams/crew.json']
        verified_team_asset(asset)
        self.assertEqual(asset['avatar'], 'crew.png')
        self.assertIn('avatar_file', asset)
        installed = team_install.project_files(asset, 'crew-copy')
        self.assertEqual(installed['crew.png'], files['crew.png'])
        self.assertEqual(installed['crew-bg.png'], files['crew-bg.png'])
        again = compile_definitions(installed, compile_source(installed))['teams']['teams/team.json']
        for field in ('avatar', 'avatar_file', 'workspace_background', 'configuration', 'automation_templates'):
            self.assertEqual(again[field], asset[field], field)

    def test_assets_with_local_tools_or_programs_are_refused_clearly(self):
        asset = compile_definitions(source(), compile_source(source()))['teams']['teams/crew.json']
        for field, value in (('native_tools', ['a' * 64]), ('program_bundles', [])):
            with self.assertRaises(Exception) as error:
                team_install.project_files({**asset, field: value}, 'crew-copy')
            self.assertIn('暂不能安装', str(error.exception)) if field else None


class TeamDistributionBlockerTests(unittest.TestCase):
    """The author side refuses what the install side cannot take, and says why."""

    def test_a_plain_team_has_no_blocker(self):
        files = source()
        asset = compile_definitions(files, compile_source(files))['teams']['teams/crew.json']
        self.assertIsNone(team_install.distribution_blocker(asset, files))
        self.assertIsNone(team_install.distribution_blocker(asset))

    def test_local_tools_and_programs_block_publication(self):
        files = source()
        asset = compile_definitions(files, compile_source(files))['teams']['teams/crew.json']
        for field, text in (('native_tools', '本机工具'), ('program_bundles', '程序')):
            self.assertIn(text, team_install.distribution_blocker({**asset, field: []}))

    def test_third_party_packages_block_publication(self):
        files = source()
        files['dependencies.lock.json'] = canonical({'schema': 'runteams.dependencies/2', 'root': 'crew',
            'runtime': {'protocol': 'mcp', 'managed_node': '24'}, 'dependencies': [{'name': 'x'}]})
        asset = compile_definitions(source(), compile_source(source()))['teams']['teams/crew.json']
        self.assertIn('第三方程序包', team_install.distribution_blocker(asset, files))


if __name__ == '__main__':
    unittest.main()

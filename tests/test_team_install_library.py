"""Installing a team asset into a real library makes a usable team whose members resolve."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
import sys
import unittest

from runteams_core.application.local_application import LocalApplication
from runteams_core.authoring.creator_contracts import compile_source
from runteams_core.authoring.creator_definitions import compile_definitions
from runteams_core.teams import team_install
from tests.test_team_install import source


class TeamInstallLibraryTests(unittest.TestCase):
    def test_installing_creates_the_team_once_with_resolvable_members(self):
        with TemporaryDirectory() as directory:
            subprocess.run([sys.executable, '-B', '-c',
                'import runpy, sys; runpy.run_path(sys.argv[1])["check_directory"](sys.argv[2])',
                __file__, directory], check=True, timeout=90,
                env={**os.environ, 'RUNTEAMS_DATA': directory, 'RUNTEAMS_AUTOMATION_DISPATCH': '0',
                     'PYTHONPATH': os.pathsep.join(sys.path)})


def check_directory(directory):
    import uuid
    check = unittest.TestCase()
    app = LocalApplication(Path(directory))
    with app.runtime.scope():
        from runteams_core.teams import team_runtime
        files = source()
        asset = compile_definitions(files, compile_source(files))['teams']['teams/crew.json']
        catalog = team_runtime.services().catalog
        first = team_install.install(asset, catalog, operation_id=str(uuid.uuid4()))
        second = team_install.install(asset, catalog, operation_id=str(uuid.uuid4()))
        check.assertEqual(first, second)
        definition = catalog.get(first['team'])
        check.assertEqual([m['key'] for m in definition['members']], ['report', 'check'])
        check.assertEqual(definition['members'][0]['employee']['employee_source'], 'members/report/employee.json')
        check.assertIsNone(definition['members'][1]['employee'])
        check.assertEqual(definition['source'], first['source'])
        exported, reference = team_install.export(catalog.get(first['team']))
        # Export normalizes defaults (limits, empty lists); what the author wrote must be unchanged.
        for field in ('name', 'description', 'quick_questions'):
            check.assertEqual(exported['team'][field], asset['team'][field])
        check.assertEqual(exported['team']['lead']['instructions'], asset['team']['lead']['instructions'])
        check.assertEqual([(m['key'], m['description'], m.get('instructions', '')) for m in exported['team']['members']],
                          [(m['key'], m['description'], m.get('instructions', '')) for m in asset['team']['members']])
        # A packaged team names each bundled employee after the member it serves.
        check.assertEqual([r['ref'] for r in exported['employees']], ['report'])
        check.assertEqual(exported['employees'][0]['asset']['employee']['soul'], asset['employees'][0]['asset']['employee']['soul'])
        _knowledge_reaches_team_chats(check, catalog, first['team'])
        _templates_become_paused_plans(check, catalog)
        _deleting_a_team_removes_its_source(check, catalog)
        check.assertEqual(len([t for t in catalog.list() if t['definition']['key'] == first['team']]), 1)


def _knowledge_reaches_team_chats(check, catalog, team):
    import base64
    from runteams_core.conversations import asset_memory, asset_sources
    from runteams_core.storage import product_store
    work = __import__('runteams_core.teams.team_runtime', fromlist=['x']).service()
    asset_sources.drawer({'team': team, 'name': 'codes.md', 'replace': False,
                          'data': base64.b64encode('验收口令是：橙子-7421。'.encode()).decode()})
    goal = work.create_goal(team, 'find the code', operation_id=__import__('uuid').uuid4().__str__())['goal_id']
    from runteams_core.teams import team_runtime
    chat = product_store.create_chat(channel_id=1, context={'team_task': {'task_id': goal, 'role': 'lead'}})
    binding = asset_memory._binding(chat)
    check.assertIsNotNone(binding)
    check.assertFalse(binding['writable'])
    check.assertEqual(binding['reference'], {'schema': 'runteams.team-knowledge-owner/1', 'team': team})
    guidance = asset_memory.turn({'chat_id': chat, 'actor_id': None, 'runtime': {}})
    check.assertIn('codes.md', guidance)
    check.assertIn('runteams_asset_memory', guidance)


def _templates_become_paused_plans(check, catalog):
    import uuid
    from runteams_core.teams import team_runtime
    from tests.test_team_install import TeamAssetFieldsTests
    files = TeamAssetFieldsTests().files()
    asset = compile_definitions(files, compile_source(files))['teams']['teams/crew.json']
    installed = team_install.install(asset, catalog, operation_id=str(uuid.uuid4()))
    automations = team_runtime.services().automations
    templates, added = automations.templates(installed['team'])
    check.assertEqual([t['name'] for t in templates], ['Daily'])
    check.assertEqual(added, [])
    result = automations.import_template(installed['team'], templates[0]['id'])
    plan, = automations.list(installed['team'])
    check.assertEqual((plan['id'], plan['enabled'], plan['next_run'], plan['goal']), (result['results'][0]['id'], False, None, 'Report'))
    check.assertEqual(automations.templates(installed['team'])[1], [templates[0]['id']])
    try:
        automations.import_template(installed['team'], templates[0]['id'])
    except Exception as error:
        check.assertIn('已经添加', str(error))
    else:
        check.fail('a template can only be added once')


def _deleting_a_team_removes_its_source(check, catalog):
    import uuid
    from runteams_core.authoring.source.creator_local_source import current_store
    from runteams_core.storage import device_data
    from runteams_core.teams import team_source_sync
    from tests.test_team_install import TeamAssetFieldsTests
    files = TeamAssetFieldsTests().files()
    asset = compile_definitions(files, compile_source(files))['teams']['teams/crew.json']
    asset['team']['name'] = 'Disposable'
    installed = team_install.install(asset, catalog, operation_id=str(uuid.uuid4()))
    store = current_store(device_data.identity()['cache_scope'])
    reference = catalog.get(installed['team'])['source']
    check.assertIn(reference['source_id'], store.identities())
    catalog.delete(installed['team'])
    team_source_sync.discard(installed['team'])
    check.assertNotIn(reference['source_id'], store.identities())


if __name__ == '__main__':
    unittest.main()

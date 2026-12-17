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
        _a_market_team_updates_in_place(check, catalog)
        _a_team_follows_its_source_edited_elsewhere(check, catalog)
        _the_host_decides_whether_the_rental_holds(check, catalog)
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


def _release(name, templates, knowledge=()):
    """A published release of the `TeamAssetFieldsTests` team with its own name, plans and reference files."""
    import base64
    import hashlib
    from runteams_core.authoring.creator_contracts import canonical, strict_json
    from runteams_core.automation.automation_template_contract import put
    from tests.test_team_install import TeamAssetFieldsTests
    files = put(TeamAssetFieldsTests().files(), 'teams/crew.json', templates)
    team = strict_json(files['teams/crew.json'])
    team['team']['name'] = name
    files['teams/crew.json'] = canonical(team)
    asset = compile_definitions(files, compile_source(files))['teams']['teams/crew.json']
    if knowledge:
        asset['knowledge'] = [{'name': n, 'sha256': hashlib.sha256(b).hexdigest(), 'size': len(b),
                               'data_base64': base64.b64encode(b).decode('ascii')} for n, b in knowledge]
    return asset


def _template(identifier, name):
    return {'id': identifier, 'name': name, 'objective': 'Report', 'schedule_kind': 'daily',
            'interval_sec': 3600, 'schedule': {'timezone': 'UTC', 'time': '09:00'}}


def _knowledge(team):
    from runteams_core.conversations.asset_memory import bank_for
    from runteams_core.storage import device_data
    from runteams_core.teams.team_references import knowledge_owner
    with device_data.connect(readonly=True) as connection:
        return {row[0]: bytes(row[1]) for row in connection.execute(
            'SELECT name, original FROM asset_sources WHERE bank=?', (bank_for(knowledge_owner(team)),))}


def _a_market_team_updates_in_place(check, catalog):
    import base64
    import uuid
    from runteams_core.authoring.source.creator_local_source import current_store
    from runteams_core.conversations import asset_sources
    from runteams_core.storage import device_data
    from runteams_core.teams import team_runtime
    daily = _template('6f1f0c0e-5c61-4c3b-9d0e-7a0d4b5f2a11', 'Daily')
    weekly = _template('7a2b1d1f-6d72-4d4c-8e1f-8b1e5c6a3b22', 'Weekly')
    market = {'listing_id': 'update-crew', 'version': '1.0.0', 'author_id': 'author', 'expires_at': None}
    first = _release('Update Crew', [daily], [('guide.md', b'version one')])
    installed = team_install.install(first, catalog, operation_id=str(uuid.uuid4()))
    key = installed['team']
    catalog.attach_market(key, market)
    store = current_store(device_data.identity()['cache_scope'])
    old_source = catalog.get(key)['source']['source_id']
    automations = team_runtime.services().automations
    automations.import_template(key, automations.templates(key)[0][0]['id'])
    plan, = automations.list(key)
    # The user adds a file to the team's knowledge that the release does not know about.
    asset_sources.drawer({'team': key, 'name': 'own.md', 'replace': False, 'data': base64.b64encode(b'mine').decode()})

    # A release names its templates afresh: the same plan comes back under a new id.
    daily_again = _template('9c3d2e4f-7e83-4e5d-9f20-9c2f6d7b4c33', 'Daily')
    second = _release('Update Crew 2', [daily_again, weekly], [('guide.md', b'version two')])
    second['team']['members'][1]['description'] = 'Checks everything twice'
    newer = {**market, 'version': '1.1.0'}

    # A copy of some other listing is never replaced by this release.
    with check_raises(check, '不是从该市场条目安装'):
        team_install.update(second, key, catalog, market={**newer, 'listing_id': 'someone-else'})
    # An open goal holds the update back; once it is cancelled the update goes through.
    work = team_runtime.service()
    goal = work.create_goal(key, 'busy', operation_id=str(uuid.uuid4()))['goal_id']
    with check_raises(check, '进行中的目标'):
        team_install.update(second, key, catalog, market=newer)
    check.assertEqual(catalog.get(key)['name'], 'Update Crew')
    # Removing the team would take its plan and files with it, and is held back by the same open goal.
    check.assertEqual(team_install.removal_impact(catalog, key), {
        'goals': 1, 'open_goals': 1, 'automations': 1, 'enabled_automations': 0, 'knowledge_files': 2, 'blocked': True})
    work.cancel(goal)
    check.assertEqual(team_install.removal_impact(catalog, key)['blocked'], False)
    revision = [i for i in catalog.list() if i['definition']['key'] == key][0]['revision']
    result = team_install.update(second, key, catalog, market=newer)
    definition = catalog.get(key)
    check.assertEqual(definition['key'], key)
    check.assertEqual(definition['name'], 'Update Crew 2')
    check.assertEqual(definition['market'], newer)
    check.assertEqual(definition['members'][1]['description'], 'Checks everything twice')
    check.assertEqual(definition['source'], result['source'])
    check.assertNotEqual(result['source']['source_id'], old_source)
    check.assertNotIn(old_source, store.identities())
    check.assertIn(result['source']['source_id'], store.identities())
    check.assertGreater(result['revision'], revision)
    # Files the release ships are replaced, the user's own stay.
    check.assertEqual(_knowledge(key), {'guide.md': b'version two', 'own.md': b'mine'})
    # The plan made from the earlier template is untouched; the release's new template is offered.
    automations = team_runtime.services().automations
    check.assertEqual([p['id'] for p in automations.list(key)], [plan['id']])
    templates, added = automations.templates(key)
    check.assertEqual(sorted(t['name'] for t in templates), ['Daily', 'Weekly'])
    # The plan made from the earlier release's template stays tied to the template of this release.
    check.assertEqual(added, [daily_again['id']])
    # The finished goal is still the team's goal.
    check.assertEqual([g['id'] for g in work.goals(key)], [goal])
    # Updating again with the same release changes nothing.
    again = team_install.update(second, key, catalog, market=newer)
    check.assertEqual(again['source'], result['source'])


class check_raises:
    """`with check_raises(check, text)`: the block must raise a ContractError whose message holds `text`."""
    def __init__(self, check, text):
        self.check, self.text = check, text

    def __enter__(self):
        return self

    def __exit__(self, kind, error, traceback):
        from runteams_core.foundation.contracts import ContractError
        self.check.assertIsNotNone(kind, 'expected a ContractError')
        self.check.assertTrue(issubclass(kind, ContractError), repr(error))
        self.check.assertIn(self.text, str(error))
        return True


def _the_host_decides_whether_the_rental_holds(check, catalog):
    import uuid
    from runteams_core.storage import storage_context
    from runteams_core.teams import team_runtime
    daily = _template('6f1f0c0e-5c61-4c3b-9d0e-7a0d4b5f2a11', 'Daily')
    asset = _release('Lease Crew', [daily])
    key = team_install.install(asset, catalog, operation_id=str(uuid.uuid4()))['team']
    market = {'listing_id': 'lease-crew', 'version': '1.0.0', 'author_id': 'a', 'expires_at': '2020-01-01T00:00:00+00:00'}
    catalog.attach_market(key, market)
    work = team_runtime.service()

    def goal():
        return work.create_goal(key, 'work', operation_id=str(uuid.uuid4()))['goal_id']

    class Host:
        """The provider of the library plus a host that knows the account's current rental."""
        def __init__(self, inner, verdict):
            self.inner, self.check_team_market_access = inner, verdict

        def __getattr__(self, name):
            return getattr(self.inner, name)

    # Without a host that knows the account, the end date frozen at installation holds.
    with check_raises(check, '租用已到期'):
        goal()
    seen = []

    def renewed(origin):
        seen.append(origin['listing_id'])

    def cancelled(origin):
        raise PermissionError('这个团队的租用已到期，请先在市场续租。')

    inner = storage_context.current_provider()
    # The host's receipt supersedes the frozen date: a renewal works at once.
    with storage_context.using(Host(inner, renewed)):
        goal()
    check.assertEqual(seen, ['lease-crew'])
    # ...and a cancellation stops a team whose frozen date has not passed.
    catalog.attach_market(key, {**market, 'expires_at': None})
    with storage_context.using(Host(inner, cancelled)):
        with check.assertRaises(PermissionError):
            goal()
    goal()  # no host again: no end date, no limit


def _a_team_follows_its_source_edited_elsewhere(check, catalog):
    import uuid
    from runteams_core.authoring.creator_contracts import canonical, strict_json, tree
    from runteams_core.authoring.source.creator_local_source import current_store
    from runteams_core.authoring.source.creator_source_archive import pack
    from runteams_core.authoring.source.creator_source_import import inspect_source
    from runteams_core.storage import device_data
    from runteams_core.teams import team_source_sync
    first = _release('Edited Crew', [_template('6f1f0c0e-5c61-4c3b-9d0e-7a0d4b5f2a11', 'Daily')])
    first['team']['name'] = 'Edited Crew'
    key = team_install.install(first, catalog, operation_id=str(uuid.uuid4()))['team']
    # The team is the author's own: forget where it came from.
    from runteams_core.teams import team_runtime
    with team_runtime.services().catalog.store.write() as connection:
        from runteams_core.teams.team_store import dumps, loads
        row = connection.execute('SELECT definition_json FROM teams WHERE key=?', (key,)).fetchone()
        value = loads(row['definition_json'])
        value.pop('market', None)
        connection.execute('UPDATE teams SET definition_json=? WHERE key=?', (dumps(value), key))
    store = current_store(device_data.identity()['cache_scope'])
    reference = catalog.get(key)['source']
    files = dict(store.files(reference['source_id']))
    body = strict_json(files['teams/team.json'])
    body['team']['name'] = 'Renamed outside'
    body['team']['members'][1]['description'] = 'Checks it outside'
    files['teams/team.json'] = canonical(body)
    digest = tree(files)['sha256']
    store.save(pack(files), digest, inspect_source)
    edited = {**reference, 'source_id': digest}
    revision = [i for i in catalog.list() if i['definition']['key'] == key][0]['revision']
    from runteams_core.teams import team_http
    stale, status = team_http.post('/api/teams/t/' + key + '/read-source', {'source': edited, 'revision': revision + 5})
    check.assertEqual(status, 400)
    check.assertIn('已被修改', stale['error'])
    check.assertEqual(catalog.get(key)['name'], 'Edited Crew')
    check.assertEqual(team_http.post('/api/teams/t/' + key + '/read-source', {'source': edited})[1], 400)
    result, status = team_http.post('/api/teams/t/' + key + '/read-source', {'source': edited, 'revision': revision})
    check.assertEqual((status, result['revision']), (200, revision + 1))
    definition = catalog.get(key)
    check.assertEqual((definition['name'], definition['members'][1]['description']), ('Renamed outside', 'Checks it outside'))
    check.assertEqual(definition['source'], edited)
    check.assertEqual(definition['members'][0]['employee']['source_id'], digest)
    # A copy installed from the market is not edited by reading a source back into it.
    catalog.attach_market(key, {'listing_id': 'edited-crew', 'version': '1.0.0', 'author_id': 'a', 'expires_at': None})
    revision = [i for i in catalog.list() if i['definition']['key'] == key][0]['revision']
    refused, status = team_http.post('/api/teams/t/' + key + '/read-source', {'source': edited, 'revision': revision})
    check.assertEqual(status, 400)
    check.assertIn('不能直接修改', refused['error'])
    # A reference to a source that is not saved, or to a file that is no team, is refused.
    with check_raises(check, '团队源码不存在'):
        team_source_sync.definition_from_source({**reference, 'source_id': 'f' * 64}, key)
    with check_raises(check, '没有这个团队'):
        team_source_sync.definition_from_source({**edited, 'team_source': 'teams/other.json'}, key)


if __name__ == '__main__':
    unittest.main()

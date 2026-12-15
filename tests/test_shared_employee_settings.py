"""Exercise both direct chats and two teams against an isolated personal library."""
import os
from pathlib import Path
import subprocess
import sys
from threading import Event
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from library_fixture import temporary_library
from test_employee_pipeline_groups import member, save_project
from runteams_core.agents.models import model_channels
from runteams_core.agents.tools import agent_tool_registry as registry
from runteams_core.application.local_application import LocalApplication
from runteams_core.authoring.creator_contracts import canonical
from runteams_core.authoring.creator_local_authoring import session_for
from runteams_core.authoring.source.creator_local_source import current_store
from runteams_core.conversations import local_conversation_tools
from runteams_core.employees import employee_models, employee_references
from runteams_core.pipelines import chat_pipeline_avatars as portraits, chat_position_runtime as models
from runteams_core.pipelines import pipeline_position_runtime as choices, pipeline_references, source_pipeline_workspace
from runteams_core.storage import device_data, product_store


class SharedSettingsTest(unittest.TestCase):
    def test_same_employee_in_two_teams(self):
        with temporary_library() as root:
            subprocess.run([sys.executable, '-B', __file__, root], check=True, timeout=45,
                env={**os.environ, 'PYTHONPATH': str(Path(__file__).resolve().parents[1]),
                     'RUNTEAMS_DATA': root, 'RUNTEAMS_AUTOMATION_DISPATCH': '0'})


def exercise(app, root):
    check = unittest.TestCase()
    scope = device_data.identity()['cache_scope']
    store = current_store(scope)
    source = save_project(store, 'common', [('a', 'A', '🙂'), ('b', 'B', '🙂')],
                          [('first', 'First', [member('a'), member('b')]), ('second', 'Second', [member('a')])])
    ref = employee_references.source_reference(source, 'employees/a.json')
    other = employee_references.source_reference(source, 'employees/b.json')
    teams = [pipeline_references.reference(source, f'pipelines/{name}.json') for name in ('first','second')]
    core = app.runtime.work_core()
    before = {'channel_id': 2, 'model': 'old', 'effort': 'high'}
    after = {'channel_id': 2, 'model': 'new', 'effort': 'low'}
    with device_data.connect() as db:
        db.execute('INSERT INTO device_settings VALUES(?,?)',
                   (employee_models.legacy_key(teams[0], 'role-0', ref), canonical(before).decode()))
    check.assertEqual(employee_models.selection(ref), before)
    chat = session_for(store, source, scope, {}, employee_source=ref['employee_source'])
    check.assertEqual(chat['model'], 'old')
    team_chat = source_pipeline_workspace.conversation(core, teams[0], {}, discussion_id=str(uuid4()))['session']
    intent = '修改员工头像、模型和推理强度'

    def tools(session):
        mid = product_store.add_chat_message(session['id'], 'user', intent)
        with patch('runteams_core.agents.codex_threads.run_turn', return_value={'text': 'Ready'}) as native:
            local_conversation_tools.run({'provider':'codex'}, product_store.get_chat(session['id']),
                intent, [], root, Mock(), Event(), app.runtime.store, app.binding.library_id, user_message_id=mid)
        for tool in (models, portraits):
            check.assertIn(tool.TOOL, native.call_args.kwargs['tool_names'])
        instructions = native.call_args.args[3]
        check.assertIn(portraits.GUIDANCE, instructions)
        check.assertIn('transparent background (real alpha channel)', instructions)
        check.assertIn('Unless the user specifies a background', instructions)
        def invoke(tool, operation, **args):
            return registry.dispatch(tool.TOOL, {'operation':operation, **args}, native.call_args.kwargs['tool_context']).data
        return invoke

    employee, team = tools(chat), tools(team_chat)
    view = employee(portraits, 'inspect')
    check.assertEqual([v['target'] for v in view['targets']], ['employee'])
    with check.assertRaises(registry.AgentToolError):
        employee(portraits, 'save', intent=intent, source_revision=view['source_revision'],
                 changes=[{'target':'employee:b','preset':'preset:colleague:colleague-001'}])
    saved = employee(portraits, 'save', intent=intent, source_revision=view['source_revision'],
                     changes=[{'target':'employee','preset':'preset:colleague:colleague-001'}])
    check.assertEqual(employee(portraits, 'receipt')['source_revision'], saved['source_revision'])
    team_view = team(portraits, 'inspect')
    check.assertEqual(team_view['targets'][1]['avatar'], saved['items'][0]['avatar'])
    changed = team(portraits, 'save', intent=intent, source_revision=team_view['source_revision'],
                   changes=[{'target':'employee:a','preset':'preset:colleague:colleague-002'}])
    check.assertEqual(employee(portraits, 'inspect')['targets'][0]['avatar'], changed['items'][0]['avatar'])

    view = employee(models, 'inspect')
    check.assertEqual(view['selection'], before)
    revision = view['source_revision']
    employee(models, 'set', intent=intent, source_revision=revision, expected_selection=before, selection=after)
    for pipeline in teams:
        check.assertEqual(choices.configuration(core, pipeline, 'role-0')['selection'], after)
    check.assertIsNone(employee_models.selection(other))
    frozen = {'roles': {key: {'package': {'reference': ref, 'runtime': before.copy()}}
                        for key in ('role-0', 'role-1')}}
    with patch('runteams_core.employees.source_employee_runtime.package_asset',
               return_value={'employee': {'runtime_requirement': {}}}):
        fresh = choices.refresh_bundle(teams[0], frozen)
    for key in frozen['roles']:
        check.assertEqual(frozen['roles'][key]['package']['runtime'], before)
        runtime = fresh['roles'][key]['package']['runtime']
        check.assertEqual((runtime['model'], runtime['effort']), ('new', 'low'))
    with check.assertRaises(registry.AgentToolError):
        team(models, 'set', position_key='role-0', intent=intent, source_revision=revision,
             expected_selection=before, selection={**before,'effort':'low'})
    team(models, 'set', position_key='role-0', intent=intent, source_revision=revision,
         expected_selection=after, selection=before)
    check.assertEqual(product_store.get_chat(chat['id'])['reasoning_effort'], 'high')
    check.assertEqual(employee(models, 'inspect')['selection'], before)
    product_store.update_chat_config(chat['id'], 2, 'new', 'low')
    check.assertEqual(team(models, 'inspect', position_key='role-0')['positions'][0]['selection'], after)
    second = session_for(store, source, scope, {}, employee_source=ref['employee_source'], operation_id=str(uuid4()))
    check.assertEqual(second['model'], 'new')
    employee(models, 'reset', intent=intent, source_revision=revision, expected_selection=after)
    check.assertIsNone(employee_models.selection(ref))
    default = choices.configuration(core, teams[1], 'role-0')
    check.assertIsNone(default['selection'])
    reopened = session_for(store, source, scope, {'channel_id':2, 'model':'unrelated'},
                           employee_source=ref['employee_source'], operation_id=str(uuid4()))
    check.assertEqual(reopened['model'], default['effective']['model'])
    check.assertEqual(reopened['reasoning_effort'], default['effective']['effort'])


if __name__ == '__main__':
    root = Path(sys.argv[1])
    app = LocalApplication(root)
    channel = {'id':2,'name':'Fixture','provider':'codex','enabled':1,'is_default':1}
    catalog = {'channels':[{'channel_id':2,'status':'ready','source':'cli','models':[
        {'value':name,'efforts':['low','high'],'default_effort':'high'} for name in ('old','new')]}]}
    try:
        with (app.runtime.scope(), patch.object(product_store, 'list_channels', return_value=[channel]),
              patch.object(product_store, 'get_channel', return_value=channel),
              patch.object(model_channels, 'global_catalog', return_value=catalog),
              patch.object(model_channels, 'channel_catalog', return_value=catalog['channels'][0]),
              patch('runteams_core.agents.models.model_catalog_display._seed_from_disk', return_value=catalog)):
            exercise(app, root)
    finally:
        app.close()

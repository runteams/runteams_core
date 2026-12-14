"""Exercise real chat bindings and source edits in an isolated local library."""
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
from runteams_core.agents.tools import agent_tool_registry as registry
from runteams_core.application.local_application import LocalApplication
from runteams_core.assets import chat_profiles
from runteams_core.authoring.creator_contracts import strict_json
from runteams_core.authoring.source.creator_local_source import current_store
from runteams_core.authoring.source.creator_source_import import validate_source
from runteams_core.conversations import local_conversation_tools
from runteams_core.authoring.creator_local_authoring import session_for
from runteams_core.employees import employee_avatars
from runteams_core.pipelines import pipeline_references, source_pipeline_settings as settings
from runteams_core.pipelines import source_pipeline_workspace as workspace, source_pipeline_work
from runteams_core.storage import device_data, product_store


class ProfileToolTests(unittest.TestCase):
    def test_profile_edits(self):
        with temporary_library() as root:
            subprocess.run([sys.executable, '-B', __file__, root], check=True, timeout=45,
                env={**os.environ, 'PYTHONPATH': str(Path(__file__).resolve().parents[1]),
                     'RUNTEAMS_DATA': root, 'RUNTEAMS_AUTOMATION_DISPATCH': '0'})

    def test_one_employee_with_multiple_positions(self):
        from runteams_core.assets.asset_profiles import apply_names
        positions = [{'kind':'employee', 'name':'First', 'employee_ref':'a'},
                     {'kind':'employee', 'name':'Second', 'employee_ref':'a'},
                     {'kind':'approval', 'name':'First'},
                     {'kind':'employee', 'name':'First', 'employee_ref':'b'}]
        asset = {'pipeline':{'positions':positions}}
        self.assertTrue(apply_names(asset, {'a':{'name':'Updated'}}))
        self.assertEqual([p['name'] for p in positions], ['Updated','Updated','First','First'])
        self.assertFalse(apply_names(asset, {'a':{'name':'Updated'}}))

    def test_unbound(self):
        for definitions in (registry.mcp_definitions, registry.codex_dynamic_definitions):
            tool, = definitions([chat_profiles.TOOL])
            self.assertEqual(tool['inputSchema'], chat_profiles.INPUT_SCHEMA)
        with self.assertRaises(registry.AgentToolError):
            registry.dispatch(chat_profiles.TOOL, {'operation': 'inspect'}, {})


def check_edits(app, root):
    check = unittest.TestCase()
    store = current_store(device_data.identity()['cache_scope'])
    other = save_project(store, 'outside', [('other', 'External', '🙂')])
    from test_employee_starter_limits import source as example_files, project
    from runteams_core.authoring.source.creator_source_revisions import Revisions
    external = Revisions(store, other)
    external_files = external.files()
    external_files['skills/worker/runteams.json'] = project([])['skills/project/runteams.json']
    pin = external.commit(external_files, other, str(uuid4()))['revision']
    source = save_project(store, 'profiles', [('a', 'Alpha', '🙂'), ('hidden', 'Hidden', '🙂')], [
        ('team', 'Team', [member('a'), {'ref': 'pin', 'dependency': {'kind': 'source', 'source_id': other,
            'employee_source': 'employees/other.json', 'revision': pin, 'skills': ['worker']}}]),
        ('shared', 'Shared', [member('a')])])
    core = app.runtime.work_core()
    ref = pipeline_references.reference(source, 'pipelines/team.json')
    revisions = source_pipeline_work.source(ref)
    original = revisions.files()
    chat_id = workspace.conversation(core, ref, {}, discussion_id=str(uuid4()))['session']['id']
    intent = '修改团队和员工名字和简介'
    cancel = Event()

    def start(chat_id):
        message_id = product_store.add_chat_message(chat_id, 'user', intent)
        with patch('runteams_core.agents.codex_threads.run_turn', return_value={'text': 'Ready'}) as native:
            local_conversation_tools.run({'provider': 'codex'}, product_store.get_chat(chat_id),
                intent, [], root, Mock(), cancel, app.runtime.store, app.binding.library_id,
                user_message_id=message_id)
        check.assertIn(chat_profiles.TOOL, native.call_args.kwargs['tool_names'])
        check.assertIn(chat_profiles.GUIDANCE, native.call_args.args[3])
        context = native.call_args.kwargs['tool_context']
        check.assertFalse(chat_profiles.bind_turn({**context, 'background_chat_turn': True}))

        def call(operation, **kwargs):
            return registry.dispatch(chat_profiles.TOOL, {'operation': operation, **kwargs}, context).data
        return call

    call = start(chat_id)
    args = {'source_revision': source, 'intent': intent, 'changes': [
        {'target': 'pipeline', 'name': '新团队', 'description': '团队介绍'},
        {'target': 'employee:a', 'name': '新员工', 'description': '员工介绍'}]}
    with check.assertRaises(registry.AgentToolError):
        call('save', **args)
    check.assertEqual(call('receipt'), {'status': 'unknown'})
    check.assertEqual([row['target'] for row in call('inspect')['targets'] if row['editable']],
                      ['pipeline', 'employee:a'])
    for change in ({'target':'employee:pin', 'name':'Foreign'}, {'target':'employee:hidden', 'name':'Hidden'},
                   {'target':'pipeline', 'description':'Duplicate'}, {'target':'employee:a', 'summary':'Test'}):
        with check.assertRaises(registry.AgentToolError):
            call('save', **{**args, 'changes': [*args['changes'], change]})
    with check.assertRaises(registry.AgentToolError):
        call('save', **{**args, 'intent': 'other'})
    check.assertEqual(revisions.current()['revision'], source)
    saved = call('save', **args)
    check.assertEqual(saved, call('save', **args))
    check.assertEqual(call('receipt')['source_revision'], saved['source_revision'])
    files = revisions.files()
    validate_source(files)
    for path in ('soul.md', 'skills/worker/SKILL.md', 'employees/hidden.json'):
        check.assertEqual(files[path], original[path])
    board = workspace.workspace(core, ref)
    check.assertEqual(board['name'], '新团队')
    check.assertEqual(board['linked_employees']['pin']['source_id'], other)
    check.assertEqual(board['linked_employees']['pin']['employee_source'], 'employees/other.json')
    check.assertEqual(settings.read(core, ref)['employees'][0]['description'], '员工介绍')
    check.assertEqual(call('inspect')['targets'][0]['description'], '团队介绍')
    saved = call('save', source_revision=saved['source_revision'], intent=intent,
                 changes=[{'target':'employee:a', 'name':'第二次'}])
    check.assertEqual(call('receipt')['source_revision'], saved['source_revision'])

    def names(expected):
        files = revisions.files()
        for path in ('pipelines/team.json', 'pipelines/shared.json'):
            graph = strict_json(files[path])['pipeline']
            check.assertEqual(graph['positions'][0]['name'], expected)
            check.assertEqual(graph['edges'], strict_json(original[path])['pipeline']['edges'])
        check.assertEqual(workspace.workspace(core, ref)['pipeline']['positions'][0]['name'], expected)

    names('第二次')
    stale = call('inspect')['source_revision']
    employee_avatars.edit(store, source, {'name':'手动修改', 'employee_source':'employees/a.json', 'avatar':'🙂',
                          'base_revision':stale, 'operation_key':str(uuid4())})
    names('手动修改')
    with check.assertRaises(registry.AgentToolError):
        call('save', intent=intent, source_revision=stale, changes=args['changes'])
    employee = session_for(store, source, device_data.identity()['cache_scope'], {}, employee_source='employees/a.json')
    direct = start(employee['id'])
    view = direct('inspect')
    check.assertEqual(view['targets'], [{'target':'employee', 'name':'手动修改',
                                        'description':'员工介绍', 'editable':True}])
    direct('save', intent=intent, source_revision=view['source_revision'],
           changes=[{'target':'employee', 'name':'员工页改名', 'description':''}])
    names('员工页改名')
    check.assertEqual(direct('inspect')['targets'][0]['description'], '')
    # Both drawer entry points edit a single profile. Concurrent edits to distinct
    # profiles in a project must not replace each other or modify position notes.
    from runteams_core.authoring.source.local_creator_sources import dispatch
    from runteams_core.authoring.source.creator_source_revisions import SourceRevisionChanged
    path = '/api/creator-source/drafts/' + source + '/identity'
    base = revisions.current()['revision']
    before = revisions.files()

    def describe(kind, entry, value, revision=base):
        return dispatch(app.runtime, 'POST', path, {'kind': kind, 'entry': entry, 'description': value,
                        'base_revision': revision, 'operation_key': str(uuid4())})['revision']

    pipeline, person = 'pipelines/team.json', 'employees/a.json'
    describe('pipeline', pipeline, 'New team')
    saved = describe('employee', person, 'First\nSecond')
    check.assertEqual(describe('employee', person, 'First\nSecond'), saved)
    check.assertEqual(settings.read(core, ref)['employees'][0]['description'], 'First\nSecond')
    check.assertEqual(workspace.workspace(core, ref)['description'], 'New team')
    check.assertEqual(direct('inspect')['targets'][0]['description'], 'First\nSecond')
    for name, raw in revisions.files().items():
        if name in (person, pipeline):
            check.assertEqual({**strict_json(before[name]), 'description': strict_json(raw)['description']}, strict_json(raw))
        else:
            check.assertEqual(before[name], raw)
    with check.assertRaises(SourceRevisionChanged):
        describe('employee', person, 'Stale')
    for kind, entry in [('pipeline', person), ('employee', 'employees/other.json'), ('employee', 'soul.md')]:
        with check.assertRaises(ValueError):
            describe(kind, entry, 'Wrong', saved)
    check.assertEqual(revisions.current()['revision'], saved)
    describe('employee', person, '', saved)
    check.assertEqual(settings.read(core, ref)['employees'][0]['description'], '')
    # The same tool is advertised through a real team and employee conversation.
    intent = '更新团队规范、快捷提问和使用指南，检查后清空规范和指南。'
    edit = start(chat_id)

    def inspect(key, target='pipeline', invoke=edit):
        return invoke('inspect_section', section=key, target=target)

    def change(view, invoke=edit, **content):
        args = {key: view[key] for key in ('section', 'target', 'source_revision')}
        result = invoke('save_section', **args, intent=intent, **content)
        check.assertEqual(result['status'], 'saved')
        check.assertEqual(invoke('receipt')['source_revision'], result['source_revision'])
        return result

    for bad in ['employee:pin', 'employee:hidden', 'employee:a']:
        with check.assertRaises(registry.AgentToolError):
            inspect('team_standard', bad)
    with check.assertRaises(registry.AgentToolError):
        inspect('usage_guide', 'employee:pin')
    base = inspect('team_standard')
    inspect('quick_questions')
    standard_text = '## 交付\n- 附原始来源'
    with check.assertRaises(registry.AgentToolError):
        edit('save_section', section='team_standard', target='pipeline', source_revision=base['source_revision'],
             team_standard=standard_text, intent='不在本轮的要求')
    change(base, team_standard=standard_text)
    check.assertEqual(settings.read(core, ref)['asset']['pipeline']['team_standard'], standard_text)
    check.assertEqual(inspect('team_standard')['team_standard'], standard_text)
    with check.assertRaises(registry.AgentToolError):
        change(base, team_standard='stale')
    questions = strict_json(example_files(3)['0/runteams.json'])['work']['examples']
    change(inspect('quick_questions'), quick_questions=questions)
    change(inspect('quick_questions'), quick_questions=questions[1:][::-1])
    check.assertEqual(inspect('quick_questions')['quick_questions'], questions[1:][::-1])
    with check.assertRaises(registry.AgentToolError):
        change(inspect('quick_questions'), quick_questions=[questions[0], questions[0]])
    with check.assertRaises(registry.AgentToolError):
        change(inspect('quick_questions', 'employee:a'), quick_questions=questions)
    guide = {'enabled': True, 'title': '欢迎', 'description': '', 'hint': '', 'finish': '完成',
             'steps': [{'title': '开始', 'description': '查看资料', 'questions': []}], 'tasks': ['检查结果']}
    view = inspect('usage_guide')
    with check.assertRaises(registry.AgentToolError):
        change(view, usage_guide={**guide, 'steps': [{**guide['steps'][0], 'member': 'missing'}]})
    change(view, usage_guide=guide)
    check.assertEqual(inspect('usage_guide')['usage_guide'], guide)
    change(inspect('usage_guide'), clear=True)
    check.assertIsNone(inspect('usage_guide')['usage_guide'])
    change(inspect('team_standard'), team_standard='')
    check.assertNotIn('team_standard', settings.read(core, ref)['asset']['pipeline'])
    change(inspect('usage_guide', 'employee:a'), usage_guide=guide)
    check.assertEqual(inspect('usage_guide', 'employee', direct)['usage_guide'], guide)

    from runteams_core.authoring.source.creator_source_archive import pack
    from runteams_core.authoring.source.creator_source_import import inspect_source
    raw = pack(project(questions[:2]))
    single = inspect_source(raw)['source']['sha256']
    store.save(raw, single, inspect_source)
    chat = session_for(store, single, device_data.identity()['cache_scope'], {}, employee_source='employee.json')
    employee_tool = start(chat['id'])
    view = inspect('quick_questions', 'employee', employee_tool)
    check.assertEqual(view['quick_questions'], questions[:2])
    change(view, employee_tool, quick_questions=questions[::-1])
    check.assertEqual(inspect('quick_questions', 'employee', employee_tool)['quick_questions'], questions[::-1])
    cancel.set()
    with check.assertRaises(registry.AgentToolError):
        direct('inspect')


if __name__ == '__main__':
    root = Path(sys.argv[1])
    app = LocalApplication(root)
    try:
        with app.runtime.scope():
            check_edits(app, root)
    finally:
        app.close()

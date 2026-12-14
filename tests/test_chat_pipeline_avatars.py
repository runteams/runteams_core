"""Exercise the tool against a disposable library with real snapshots and receipts."""
import base64
from io import BytesIO
import json
import os
from pathlib import Path
import subprocess
import sys
from threading import Event
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from PIL import Image

from library_fixture import temporary_library
from test_employee_pipeline_groups import member, save_project
from runteams_core.agents.tools import agent_tool_registry as registry
from runteams_core.application.local_application import LocalApplication
from runteams_core.authoring.source.creator_local_source import current_store
from runteams_core.conversations import chat_attachments
from runteams_core.pipelines import chat_pipeline_avatars as avatars, chat_pipeline_control as control
from runteams_core.pipelines import source_pipeline_workspace as workspace, source_pipeline_work
from runteams_core.storage import device_data, product_store


class AvatarToolTests(unittest.TestCase):
    def test_pipeline_batch(self):
        with temporary_library() as root:
            subprocess.run([sys.executable, '-B', __file__, root], check=True, timeout=45,
                env={**os.environ, 'PYTHONPATH': str(Path(__file__).resolve().parents[1]),
                     'RUNTEAMS_DATA': root, 'RUNTEAMS_AUTOMATION_DISPATCH': '0'})

    def test_registry_and_unbound_access(self):
        for definitions in (registry.mcp_definitions, registry.codex_dynamic_definitions):
            tool, = definitions([avatars.TOOL])
            self.assertEqual(tool['inputSchema'], avatars.INPUT_SCHEMA)
        with self.assertRaises(registry.AgentToolError):
            registry.dispatch(avatars.TOOL, {'operation': 'inspect'}, {})


def check_batch(app, root):
    check = unittest.TestCase()
    store = current_store(device_data.identity()['cache_scope'])
    other = save_project(store, 'outside', [('other', 'Other', '🙂')])
    source = save_project(store, 'avatars', [(key, key.title(), '🙂') for key in ('a', 'b', 'c', 'hidden')],
        [('team', 'Team', [member('a'), member('b'), member('c'), {'ref': 'pin', 'dependency': {
            'kind': 'source', 'source_id': other, 'employee_source': 'employees/other.json',
            'revision': other, 'skills': ['worker']}}])])
    core = app.runtime.work_core()
    ref = workspace.catalog(core)['items'][0]['reference']
    revisions = source_pipeline_work.source(ref)
    original = revisions.files()
    chat_id = workspace.conversation(core, ref, {}, discussion_id=str(uuid4()))['session']['id']
    folder = root / 'output'
    folder.mkdir()
    Image.new('RGB', (67, 91), 'blue').save(folder / 'a.png')
    Image.new('RGB', (133, 56), 'red').save(folder / 'b.jpg')
    (folder / 'invalid.png').write_bytes(b'bad')
    if os.name != 'nt':
        (folder / 'link.png').symlink_to(folder / 'a.png')
    stream = BytesIO()
    Image.new('RGB', (70, 90), 'green').save(stream, 'PNG')
    attachment, = chat_attachments.save(chat_id, [{'name': 'team.png', 'data': base64.b64encode(stream.getvalue()).decode()}])
    intent = '给流水线头像和员工头像生成合适的图片换上去'
    message_id = product_store.add_chat_message(chat_id, 'user', intent, attachments=[attachment])
    from runteams_core.conversations import local_conversation_tools
    cancel = Event()
    with patch('runteams_core.agents.codex_threads.run_turn', return_value={'text': 'Ready'}) as native:
        local_conversation_tools.run({'provider': 'codex'}, product_store.get_chat(chat_id),
            intent, [attachment], root, Mock(), cancel, app.runtime.store, app.binding.library_id,
            user_message_id=message_id)
    check.assertIn(avatars.TOOL, native.call_args.kwargs['tool_names'])
    check.assertIn(avatars.GUIDANCE, native.call_args.args[3])
    context = native.call_args.kwargs['tool_context']

    def call(operation, **args):
        return registry.dispatch(avatars.TOOL, {'operation': operation, **args}, context).data

    preset = {'target': 'employee:c', 'preset': 'preset:colleague:colleague-001'}
    args = {'source_revision': source, 'intent': intent, 'changes': [preset]}
    with check.assertRaises(registry.AgentToolError):
        call('save', **args)
    view = call('inspect')
    check.assertEqual(view['source_revision'], source)
    check.assertEqual([row['target'] for row in view['targets'] if row['editable']],
                      ['pipeline', 'employee:a', 'employee:b', 'employee:c'])
    check.assertEqual(view['targets'][-1]['reason'], 'external_dependency')
    check.assertEqual(call('receipt'), {'status': 'unknown'})
    for bad in [preset, {**preset, 'target': 'employee:hidden'}, {**preset, 'target': 'employee:pin'},
                {**preset, 'target': 'invalid'}, {'target': 'pipeline', 'attachment_id': 'stale'},
                {'target': 'pipeline', 'path': 'output/a.png', 'attachment_id': attachment['id']},
                *[{'target': 'pipeline', 'path': p} for p in (
                    'output/invalid.png', 'output/link.png', 'output/../outside', str(folder / 'a.png'))]]:
        with check.assertRaises(registry.AgentToolError):
            call('save', **{**args, 'changes': [preset, bad]})
    for overrides in ({'intent': '修改其他项目'}, {'source_revision': 'b' * 64}, {'changes': []}):
        with check.assertRaises(registry.AgentToolError):
            call('save', **{**args, **overrides})
    check.assertEqual(revisions.current()['revision'], source)
    args['changes'] = [{'target': 'pipeline', 'attachment_id': attachment['id']},
                       {'target': 'employee:a', 'path': 'output/a.png'},
                       {'target': 'employee:b', 'path': 'output/b.jpg'}, preset]
    result = call('save', **args)
    check.assertEqual(result['status'], 'saved')
    check.assertEqual(call('save', **args), result)
    check.assertEqual(call('receipt'), {'status': 'saved', 'source_revision': result['source_revision']})
    check.assertEqual(len(revisions.history()['items']), 1)
    files = revisions.files()
    for path, item in zip(['pipelines/team.json', 'employees/a.json', 'employees/b.json', 'employees/c.json'],
                          result['items'], strict=True):
        check.assertEqual(json.loads(files[path]), {**json.loads(original[path]), 'avatar': item['avatar']})
        if path != 'employees/c.json':
            with Image.open(BytesIO(files[item['avatar']])) as image:
                check.assertEqual((image.format, image.size), ('WEBP', (512, 512)))
    check.assertEqual(original['employees/hidden.json'], files['employees/hidden.json'])
    check.assertTrue(workspace.catalog(core)['items'][0]['avatar_src'].startswith('data:image/webp;base64,'))
    with check.assertRaises(registry.AgentToolError):
        call('save', **{**args, 'changes': [preset]})
    next_args = {**args, 'source_revision': call('inspect')['source_revision'],
                 'changes': [{**preset, 'target':'employee:b'}]}
    next_result = call('save', **next_args)
    check.assertNotEqual(result['source_revision'], next_result['source_revision'])
    check.assertEqual(call('receipt')['source_revision'], next_result['source_revision'])
    check.assertEqual(call('save', **next_args), next_result)
    files = revisions.files()
    # A separate author editing after inspect must win over this stale batch.
    second = product_store.add_chat_message(chat_id, 'user', intent)
    check.assertTrue(control.bind_turn(context, second, cancel, lambda _: None, None, None))
    inspected = call('inspect')['source_revision']
    files['soul.md'] = b'An independent edit.'
    concurrent = revisions.commit(files, inspected, 'another-editor')
    with check.assertRaises(registry.AgentToolError):
        call('save', source_revision=inspected, intent=intent, changes=[preset])
    check.assertEqual(revisions.current()['revision'], concurrent['revision'])
    inspected = call('inspect')['source_revision']
    prepare = avatars.employee_avatars.prepare_picture

    def interrupted(value):
        cancel.set()
        return prepare(value)

    with patch.object(avatars.employee_avatars, 'prepare_picture', side_effect=interrupted):
        with check.assertRaises(registry.AgentToolError):
            call('save', source_revision=inspected, intent=intent, changes=[preset])
    check.assertEqual(revisions.current()['revision'], concurrent['revision'])
    with check.assertRaises(registry.AgentToolError):
        call('inspect')


if __name__ == '__main__':
    root = Path(sys.argv[1])
    app = LocalApplication(root)
    try:
        with app.runtime.scope():
            check_batch(app, root)
    finally:
        app.close()

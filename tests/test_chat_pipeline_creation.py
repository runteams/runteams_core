import base64
import os
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import uuid
from unittest.mock import patch

from runteams_core.agents.tools import agent_tool_registry
from runteams_core.application.local_application import LocalApplication
from runteams_core.authoring.creator_contracts import canonical, strict_json
from runteams_core.pipelines import source_pipeline_workspace, source_pipeline_settings
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines.pipeline_definition import normalize_pipeline_definition
from runteams_core.pipelines.pipeline_avatars import image_src, preset_items, prepare_picture
from runteams_core.pipelines.portable_pipeline import _validator as portable_validator, portable_definition
from runteams_core.storage import device_data, product_store
from tests.pipeline_source_fixture import team_files


class ChatPipelineCreationTests(unittest.TestCase):
    def test_empty_team_is_visible_and_retry_keeps_the_same_discussion(self):
        with TemporaryDirectory() as directory:
            subprocess.run([sys.executable, '-B', '-c',
                'import runpy,sys;sys.path.insert(0,".");runpy.run_path(sys.argv[1])["check_creation"](sys.argv[2])',
                __file__, directory], check=True, timeout=40,
                env={**os.environ, 'RUNTEAMS_DATA': directory, 'RUNTEAMS_AUTOMATION_DISPATCH': '0'})


def check_creation(directory):
    self = unittest.TestCase()
    app = LocalApplication(Path(directory))
    try:
        with app.runtime.scope():
            chat_id = product_store.create_chat()
            library = device_data.identity()['library_id']
            context = {'chat_id': chat_id, 'actor_id': library, 'library_id': library}
            questions = [
                {'title': '规划团队目标', 'prompt': '帮我把团队目标和交付标准整理成一份清单。', 'icon': 'clipboard-check',
                 'materials': [{'name': 'brief', 'label': '需求文档', 'type': 'file', 'required': False}],
                 'translations': {'en': {'title': 'Plan team goals', 'prompt': 'Turn the team goals and acceptance criteria into a checklist.'}}},
                {'title': '配置首个工作入口', 'prompt': '根据我提供的业务需求，规划团队应该从哪项工作开始。',
                 'translations': {'en': {'title': 'Set up the first work entry', 'prompt': 'Use my requirements to plan where the team should start.'}}},
            ]
            request = {'action': 'create_team', 'name': '新团队', 'quick_questions': questions, 'members': [
                {'key': 'writer', 'name': '写手', 'description': '写稿', 'instructions': '写稿'}]}
            def source(name, quick_questions=questions):
                return {'action': 'submit', 'files': {path: base64.b64encode(body).decode() for path, body in
                    team_files(chat_id, name, quick_questions=quick_questions).items()}}
            def create(payload):
                return agent_tool_registry.dispatch('runteams_creator_source', payload, context).data
            with self.assertRaises(ValueError):
                create({'action': 'create_pipeline', 'name': '项目组', 'quick_questions': questions})
            with self.assertRaisesRegex(ValueError, '不能重复'):
                create({**request, 'quick_questions': [questions[0]] * 2})
            with self.assertRaisesRegex(ValueError, '译文'):
                create({**request, 'quick_questions': [questions[0], {**questions[1], 'translations': {}}]})
            made = create(request)
            self.assertEqual((made['state'], made['name']), ('saved', '新团队'))
            from runteams_core.teams import team_runtime
            definition = team_runtime.services().catalog.get(made['team'])
            self.assertEqual((definition['name'], [m['key'] for m in definition['members']], len(definition['quick_questions'])), ('新团队', ['writer'], 2))
            with self.assertRaisesRegex(ValueError, '快捷问题'):
                create({'action': 'create_team', 'name': '新团队'})
            self.assertIn('properties', create({'action': 'schema', 'kind': 'team'})['schema'])
            receipt = create(source('项目组'))
            self.assertEqual(create(source('项目组')), receipt)
            with self.assertRaises(ValueError):
                create(source('其他团队'))
            reference = receipt['reference']
            core = app.runtime.work_core()
            self.assertEqual([item['reference'] for item in source_pipeline_workspace.catalog(core)['items']], [reference])
            workspace = source_pipeline_workspace.workspace(core, reference)
            self.assertEqual(workspace['name'], '项目组')
            self.assertEqual(workspace['pipeline']['positions'], [])
            self.assertEqual(workspace['pipeline']['quick_questions'], questions)
            with self.assertRaises(ContractError):
                source_pipeline_workspace.preferences(reference, {'reference': reference,
                    'expected_revision': workspace['ui']['revision'], 'quick_questions': questions})
            settings = source_pipeline_settings.read(core, reference)
            asset = settings['asset']
            graph = asset['pipeline']
            graph['states'] = [{'key': 'queued', 'name': '待定', 'kind': 'pool'}]
            def edit(revision):
                return source_pipeline_settings.edit(core, {'reference': reference,
                    'base_revision': revision, 'operation_id': str(uuid.uuid4()), 'asset': asset})
            updated = edit(settings['source_revision'])
            self.assertEqual(source_pipeline_workspace.workspace(core, reference)['pipeline']['states'], graph['states'])
            with self.assertRaises(ContractError):
                normalize_pipeline_definition(graph)
            graph['states'].append(dict(graph['states'][0]))
            with self.assertRaises(ContractError):
                edit(updated['revision'])
            graph['states'].pop()
            graph['positions'] = [{'key': 'review', 'kind': 'approval', 'name': '人工审批', 'prompt': '核对结果'}]
            graph['edges'] = [{'from': 'review', 'to': 'queued', 'when': 'approved'}]
            last = edit(updated['revision'])
            self.assertEqual(last['pipeline']['positions'], graph['positions'])
            self.assertEqual(last['pipeline']['quick_questions'], questions)
            graph_schema = portable_validator().evolve(schema={'$ref': 'urn:runteams:marketplace-pipeline:v2#/$defs/pipeline'})
            graph_schema.validate(graph)
            self.assertEqual(portable_definition(normalize_pipeline_definition(graph), {})['quick_questions'], questions)
            self.assertEqual(normalize_pipeline_definition(graph)['quick_questions'], questions)
            graph_without_questions = {key: value for key, value in graph.items() if key != 'quick_questions'}
            graph_schema.validate(graph_without_questions)
            presets = preset_items()
            self.assertEqual([item['id'] for item in presets], ['default'])
            self.assertEqual(image_src({'avatar': 'preset:pipeline:branch'}), '/worker-avatars/pipeline/branch.svg')
            default = presets[0]
            icon = source_pipeline_settings.edit(core, {'reference': reference, 'base_revision': last['revision'],
                'operation_id': str(uuid.uuid4()), 'avatar': default['avatar']})
            self.assertEqual(icon['avatar'], default['asset_avatar'])
            self.assertEqual(icon['avatar_src'], source_pipeline_workspace.workspace(core, reference)['avatar_src'])
            self.assertTrue(icon['avatar_src'].startswith('data:image/svg+xml;base64,'))
            with self.assertRaises(ValueError):
                prepare_picture('preset:pipeline:unknown')
            session = product_store.get_chat(chat_id)
            self.assertEqual(session['context']['source_pipeline_workspace'], reference)

            # Exercise a real pipeline turn up to model execution, using local identity grants.
            from runteams_core.assets import local_references
            from runteams_core.conversations import chat_attachments, local_conversation_inputs
            with TemporaryDirectory() as source:
                path = Path(source).resolve() / 'brief.txt'
                path.write_text('Project notes')
                with patch.dict(os.environ, RUNTEAMS_ATTACHMENT_PICKER='fixture'), patch.object(
                        chat_attachments, 'pick_native_paths', return_value=[str(path)]) as picker:
                    picked = app.dispatch('POST', '/api/local-references/pick', {'kind': 'file'})
                    self.assertEqual(picker.call_args.args, ('file',))
                refs = app.dispatch('POST', '/api/local-references/confirm',
                                    {'tokens': [item['token'] for item in picked['pending']]})['references']
                grant = refs[0]['grant_id']
                turn = {'operation_id': str(uuid.uuid4()), 'message': questions[0]['prompt'],
                        'local_asset_ids': [grant], 'local_asset_bindings': {'brief': grant}}
                with self.assertRaises(ValueError):
                    local_references.with_input_bindings([], turn['local_asset_bindings'])
                class Prepared(Exception):
                    pass

                prepare = local_conversation_inputs.prepare

                def capture(*args, **kwargs):
                    _, items = prepare(*args, **kwargs)
                    self.assertEqual(items[0]['input_names'], ['brief'])
                    self.assertIn('brief', chat_attachments.prompt_context(chat_id, items)[0])
                    raise Prepared()

                with (patch.object(app.runtime, 'config', return_value=({}, 'fixture', '', {})),
                      patch.object(local_conversation_inputs, 'prepare', side_effect=capture),
                      self.assertRaises(Prepared)):
                    app.runtime.start(chat_id, turn)

            submit_chat = product_store.create_chat()
            files = team_files(submit_chat, '审批团队')
            path = 'pipelines/team.json'
            submission = strict_json(files[path])
            submission['pipeline'] = {**graph_without_questions, 'name': '审批团队'}

            def submit():
                files[path] = canonical(submission)
                encoded = {name: base64.b64encode(body).decode() for name, body in files.items()}
                return agent_tool_registry.dispatch('runteams_creator_source', {'action': 'submit', 'files': encoded},
                    {**context, 'chat_id': submit_chat}).data

            with self.assertRaisesRegex(ValueError, 'missing_pipeline_quick_questions'):
                submit()
            self.assertEqual([item['reference'] for item in source_pipeline_workspace.catalog(core)['items']], [reference])
            submission['pipeline']['quick_questions'] = questions
            authored = source_pipeline_workspace.workspace(core, submit()['reference'])
            self.assertEqual(authored['pipeline']['quick_questions'], questions)
    finally:
        app.close()

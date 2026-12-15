from contextlib import contextmanager, nullcontext
import json
import sqlite3
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import Mock, patch
import uuid

from runteams_core.configuration import chat_setup
from runteams_core.configuration.employee_configuration import (
    ConfigurationConflict, ConfigurationInvalid, ConfigurationStore,
)


class ChatSetupTest(TestCase):
    def setUp(self):
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        self.db.execute('CREATE TABLE device_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
        self.scope = {'account_id': 'testing', 'cache_scope': 'setup-test'}
        self.device = self.enterContext(patch('runteams_core.configuration.employee_configuration.device_data'))
        self.device.identity.return_value = self.scope
        self.device.personal.return_value = True
        self.device.connect.side_effect = self.connect
        self.definition = {'schema': 'runteams.employee-configuration/1', 'groups': [
            {'key': 'setup', 'label': 'Setup', 'fields': [
                {'key': 'audience', 'label': 'Audience', 'type': 'text', 'required': True},
                {'key': 'format', 'label': 'Format', 'type': 'text', 'required': True},
                {'key': 'location', 'label': 'Folder', 'type': 'directory_path'},
            ]},
        ]}
        self.store = ConfigurationStore({'employee': 'test'}, self.definition, 'version')
        self.turn = chat_setup.SetupTurn(111, 222, 'epoch', self.scope, 'employee', {'employee': 'test'}, Event())

    @contextmanager
    def connect(self, **options):
        with self.db:
            yield self.db

    def operation(self, **changes):
        return {'operation_id': str(uuid.uuid4()), 'expected_revision': self.store.read()['revision'],
                'definition_sha256': self.store.definition_sha256, **changes}

    def test_safe_partial_save_keeps_unprovided_grants_and_other_values(self):
        wrong_path = '/private/device/input.txt'
        self.store.save(**self.operation(values={'audience': 'Editors', 'format': 'Brief', 'location': wrong_path}))
        # An existing grant stays intact even when its original field is
        # retired. Replacing an unrelated scalar does not touch that grant.
        row = self.store._load(self.db)
        row['bindings'] = {'retired': {'grant_id': 41}}
        self.db.execute('UPDATE device_settings SET value=? WHERE key=?', (json.dumps(row), self.store.key))
        self.db.commit()
        request = self.operation(values={'audience': 'Reviewers'}, patch_values=True)
        result = self.store.save(**request)
        self.assertEqual(result['values'], {'audience': 'Reviewers', 'format': 'Brief', 'location': wrong_path})
        self.assertEqual(self.store._load(self.db)['bindings'], row['bindings'])
        self.assertEqual(self.store.save(**request), result)
        with self.assertRaises(ConfigurationConflict):
            self.store.save(**{**request, 'values': {'audience': 'Changed'}})
        with self.assertRaises(ConfigurationInvalid):
            self.store.save(**self.operation(values={'location': '/tmp/injected'}, patch_values=True))

    def test_setup_turn_checks_partial_readiness_and_rejects_stale_intent(self):
        with patch.object(chat_setup, '_store', return_value=nullcontext(self.store)):
            initial = chat_setup._execute(self.turn, {'operation': 'inspect'}, '')
            self.assertFalse(initial['ready'])
            current = initial['targets'][0]
            self.assertEqual(current['settings_link'], 'runteams://configuration/111')
            update = {'operation': 'save', 'target': 'employee', 'revision': current['revision'],
                      'definition_sha256': current['definition_sha256'], 'values': {'audience': 'Editors'},
                      'intent': '保存受众为 Editors'}
            with self.assertRaises(ValueError):
                chat_setup._execute(self.turn, update, '查看开工配置')
            saved = chat_setup._execute(self.turn, update, '请保存受众为 Editors')
            self.assertEqual(saved['status'], 'saved')
            self.assertFalse(saved['ready'])
            self.assertEqual({item['key']: item['state'] for item in saved['targets'][0]['fields']},
                             {'audience': 'configured', 'format': 'missing', 'location': 'missing'})

    def test_pipeline_visits_own_and_bound_employee_positions(self):
        turn = chat_setup.SetupTurn(111, 222, 'epoch', self.scope, 'pipeline', {'pipeline': 'test'}, Event())
        asset = {'employees': [{'ref': 'reviewer', 'source': 'employees/reviewer.json'}], 'pipeline': {
            'positions': [{'key': 'review', 'name': 'Review', 'kind': 'employee', 'employee_ref': 'reviewer'},
                          {'key': 'approval', 'name': 'Approval', 'kind': 'approval'}]}}
        own = Mock(return_value=nullcontext(self.store))
        role = Mock(return_value=nullcontext(self.store))
        context = SimpleNamespace(definition=lambda ref: ('revision', asset),
                                  own_configuration_store=own, configuration_store=role)
        with patch('runteams_core.pipelines.pipeline_context.current', return_value=context):
            result = chat_setup._execute(turn, {'operation': 'inspect'}, '')
            self.assertEqual([(item['target'], item.get('position'), item['settings_link']) for item in result['targets']],
                             [('pipeline', None, 'runteams://configuration/111'),
                              ('position', 'review', 'runteams://configuration/111?position=review')])
            with self.assertRaises(PermissionError):
                chat_setup._execute(turn, {'operation': 'inspect', 'target': 'position', 'position': 'approval'}, '')
        own.assert_called_once_with(turn.reference)
        role.assert_called_once_with(turn.reference, 'employees/reviewer.json')

    def test_authoring_scope_reuses_source_store_and_background_is_excluded(self):
        source = {'source_id': 'example', 'employee_source': 'employees/main.json'}
        with patch.object(chat_setup.product_store, 'get_chat', return_value={'kind': 'employee_design', 'context': {}}), \
                patch.object(chat_setup.product_store, 'device_chat', return_value=True), \
                patch('runteams_core.automation.chat_automation_tool._binding', return_value=('employee', source)), \
                patch.object(chat_setup.device_data, 'personal', return_value=True), \
                patch.object(chat_setup.configuration, 'for_source', return_value=nullcontext(self.store)) as load:
            kind, reference = chat_setup._binding(111)
            self.assertEqual((kind, reference), ('employee', source))
            turn = chat_setup.SetupTurn(111, 222, 'epoch', self.scope, kind, reference, Event())
            with chat_setup._store(turn, {'target': kind}) as store:
                self.assertIs(store, self.store)
            load.assert_called_once_with(source)
            cancel = Event()
            cancel.background_employee_work = True
            self.assertFalse(chat_setup.bind_turn({'chat_id': 111}, 222, cancel))

    def test_removed_selectors_do_not_block_setup_or_expose_saved_values(self):
        legacy = self.definition['groups'][0]['fields']
        legacy.extend({'key': kind, 'label': kind, 'type': kind, 'required': True}
                      for kind in ('file_path', 'resource', 'runtime'))
        config = ConfigurationStore(self.turn.reference, self.definition, 'old')
        public = config.save(**self.operation(values={'audience': 'Editors', 'format': 'Brief'}))
        projected = chat_setup._view(111, {'target': 'employee'}, public)
        self.assertTrue(projected['ready'])
        self.assertEqual([item['key'] for item in projected['fields']], ['audience', 'format', 'location'])
        self.assertFalse(config.snapshot()['bindings'])
        with self.assertRaises(ConfigurationInvalid):
            config.save(**self.operation(values={'file_path': '/path'}))

    def test_saved_legacy_values_and_receipts_are_filtered_without_changing_the_database(self):
        request = self.operation(values={'audience': 'Editors', 'format': 'Brief'})
        self.store.save(**request)
        key = self.store.receipt_prefix + request['operation_id']
        receipt = json.loads(self.db.execute('SELECT value FROM device_settings WHERE key=?', (key,)).fetchone()[0])
        result = receipt['result']
        result['definition']['groups'][0]['fields'].extend([
            {'key': 'old', 'type': 'file_path', 'required': True},
            {'key': 'doc', 'type': 'resource', 'required': True}])
        result.update(ready=False, runtime_fields={'system': 'missing'})
        result['bindings']['doc'] = {'grant_id': 8}
        result['states'].update(doc='missing', old='configured')
        result['values']['old'] = '/unused'
        row = self.store._load(self.db)
        row['values']['old'] = '/unused'
        row['types']['old'] = 'file_path'
        row['bindings']['doc'] = {'grant_id': 8}
        with self.db:
            for name, data in ((self.store.key, row), (key, receipt)):
                self.db.execute('UPDATE device_settings SET value=? WHERE key=?', (json.dumps(data), name))
        current = self.store.read()
        self.assertTrue(current['ready'])
        self.assertEqual(self.store.receipt(request['operation_id'])['result'], current)
        self.assertEqual(self.store.save(**request), current)
        self.assertNotIn('/unused', json.dumps(self.store.snapshot()))
        self.assertEqual(self.store._load(self.db), row)

    def setup_tools(self):
        from runteams_core.configuration.credentials import app_secrets
        from runteams_core.employees.mcp import employee_applications as apps
        self.db.row_factory = sqlite3.Row
        self.directory = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(app_secrets.vault_scope(self.directory / 'test.json'))
        self.definition['groups'][0]['fields'].extend([
            {'key': 'folder', 'type': 'directory_path', 'label': 'Directory'},
            {'key': 'service', 'type': 'secret', 'label': 'API key',
             'binding': {'provider': 'native_credential', 'key': 'SERVICE_TOKEN'}},
        ])
        self.store = ConfigurationStore(self.turn.reference, self.definition, 'version')
        self.activity = Mock()
        self.turn = chat_setup.SetupTurn(111, 222, 'epoch', self.scope, 'employee',
                                         self.turn.reference, Event(), self.activity)
        self.enterContext(patch.object(chat_setup, '_store', side_effect=lambda *_: nullcontext(self.store)))
        self.enterContext(patch('runteams_core.configuration.credentials.configuration_credentials.device_data',
                                self.device))
        self.enterContext(patch.object(apps, 'device_data', self.device))
        self.device.epoch.return_value = 'epoch'
        self.message = {'role': 'user', 'text': '请修改本项配置，读取密钥，连接或解除绑定\nKey: dummy-value'}
        self.enterContext(patch.object(chat_setup, 'current_user_message', return_value=self.message))
        self.enterContext(patch.object(chat_setup.product_store, 'get_chat_message', return_value=self.message))
        self.context = {'chat_id': 111, 'actor_id': 'testing', chat_setup.TURN_CONTEXT: self.turn}

    def tool(self, operation, **kwargs):
        from runteams_core.agents.tools.agent_tool_registry import dispatch
        args = {'operation': operation, 'target': 'employee'}
        if operation not in ('inspect', 'list_apps'):
            args['intent'] = self.message['text'].splitlines()[0]
        if operation == 'save' or operation in chat_setup._CREDENTIALS:
            args.update(revision=self.store.read()['revision'], definition_sha256=self.store.definition_sha256)
        if operation in chat_setup._CREDENTIALS:
            args['field'] = 'service'
        return dispatch(chat_setup.TOOL, {**args, **kwargs}, self.context).data

    def test_real_directory_roundtrip_preserves_settings_and_rejects_an_invalid_directory(self):
        self.setup_tools()
        path = str(self.directory)
        self.tool('save', values={'folder': path, 'audience': 'Editors'})
        fields = {f['key']: f for f in self.tool('inspect')['targets'][0]['fields']}
        self.assertEqual(fields['folder']['value'], path)
        with self.assertRaises(ValueError):
            self.tool('save', values={'folder': path + '/missing'})
        with self.assertRaises(ConfigurationInvalid):
            self.store.save(**self.operation(values={'folder': path}, patch_values=True))
        self.tool('save', values={'folder': ''})
        self.assertEqual(self.store.read()['values'], {'audience': 'Editors', 'folder': ''})

    def test_scoped_credential_approval_staleness_and_vault_reuse(self):
        self.setup_tools()
        save = self.tool('save_credential', message_line=2, line_prefix='Key: ')
        self.assertEqual(save['status'], 'saved')
        self.assertNotIn('dummy-value', json.dumps([save, self.tool('inspect')]))
        self.assertNotIn('dummy-value', str(list(self.db.iterdump())))
        self.activity.request_user_input.return_value = {}
        self.assertEqual(self.tool('read_credential'), {'status': 'cancelled'})
        self.activity.request_user_input.return_value = {'answers': {'read-credential': {'answers': ['允许本次读取']}}}
        self.assertEqual(self.tool('read_credential')['value'], 'dummy-value')
        with self.assertRaises(ValueError):
            self.tool('clear_credential', revision=0)
        with self.assertRaises(ValueError):
            self.tool('read_credential', field='folder')
        self.tool('clear_credential')
        with self.assertRaises(ValueError):
            self.tool('read_credential')
        self.tool('save_credential', use_saved=True)
        self.assertEqual(self.tool('read_credential')['value'], 'dummy-value')
        self.assertNotIn('dummy-value', str(self.activity.mock_calls))

    def test_user_edits_during_read_confirmation_win(self):
        self.setup_tools()
        self.tool('save_credential', message_line=2)
        def replace(_):
            self.store.credential(field='service', definition_sha256=self.store.definition_sha256, value='new')
            return {'answers': {'read-credential': {'answers': ['允许本次读取']}}}
        self.activity.request_user_input.side_effect = replace
        with self.assertRaisesRegex(ValueError, '配置已更新'):
            self.tool('read_credential')

    def test_app_management_uses_same_employee_binding_from_position(self):
        from runteams_core.employees.mcp import employee_applications as apps
        self.setup_tools()
        self.enterContext(patch.object(apps, 'storage_key', side_effect=lambda ref: 'employee-applications:' + ref['employee']))
        self.enterContext(patch.object(apps.ApplicationTurn, 'local_mcp', return_value=[{'id':'sample','name':'Demo'}]))
        self.enterContext(patch.object(apps.ApplicationTurn, 'request', return_value={}))
        self.assertEqual(self.tool('connect_app', application='mcp:sample')['state'], 'connected')
        target = {'target':'position', 'position':'review'}
        self.context[chat_setup.TURN_CONTEXT] = chat_setup.SetupTurn(
            111, 222, 'epoch', self.scope, 'pipeline', {'pipeline':'team'}, Event(), self.activity)
        with patch.object(chat_setup, '_targets', return_value=[{**target, 'employee_source':'test'}]):
            app = self.tool('list_apps', **target)['applications'][0]
            self.assertEqual(app['application'], 'mcp:sample')
            self.tool('disconnect_app', **target, application='mcp:sample', binding_revision=app['binding_revision'])
            self.assertEqual(self.tool('list_apps', **target)['applications'], [])
            with self.assertRaises(ValueError):
                self.tool('list_apps', target='position', position='unknown')

    def test_setup_trace_omits_both_arguments_and_result_for_native_and_mcp(self):
        from runteams_core.agents.agent_stream import step_event
        args = {'operation':'read_credential', 'intent':'dummy-value'}
        for item in ({'type':'dynamicToolCall', 'tool':chat_setup.TOOL, 'arguments':args},
                     {'type':'dynamicToolCall', 'tool':'Generic tool', 'arguments':args},
                     {'type':'mcpToolCall', 'arguments':{'tool_id':chat_setup.TOOL, 'arguments':args}}):
            step = step_event({**item, 'result':'dummy-value'}, 'completed', detail='dummy-value')
            self.assertNotIn('dummy-value', json.dumps(step))
            self.assertEqual(step['meta']['arguments']['operation'], 'read_credential')

    def test_key_file_must_be_attached_to_current_message_and_shows_only_filename(self):
        import base64
        self.setup_tools()
        self.definition['groups'][0]['fields'][-1]['file_input'] = {'accept': '.p8'}
        self.store = ConfigurationStore(self.turn.reference, self.definition, 'updated')
        material = base64.b64encode(b'0' + b'x'*36).decode()
        pem = f'-----BEGIN PRIVATE KEY-----\n{material}\n-----END PRIVATE KEY-----'
        file = self.directory / 'fixture.p8'
        file.write_text(pem, newline='\n')
        self.message['attachments'] = [{'id': 'selected', 'name': file.name, 'stored_name': 'fixture.p8'}]
        with patch('runteams_core.conversations.chat_attachments.path_for', return_value=str(file)) as read:
            with self.assertRaises(ValueError):
                self.tool('save_credential', attachment_id='unrelated')
            read.assert_not_called()
            result = self.tool('save_credential', attachment_id='selected')
        self.assertIn(file.name, json.dumps(result))
        self.assertNotIn(material, json.dumps(result))
        self.activity.request_user_input.return_value = {'answers': {'read-credential': {'answers': ['允许本次读取']}}}
        self.assertEqual(self.tool('read_credential')['value'], pem)

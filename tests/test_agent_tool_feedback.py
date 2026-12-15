"""RunTeams tools must arrive with their schema and explain rejected arguments."""
import unittest
from unittest.mock import patch

from runteams_core.agents.tools import agent_tool_registry as registry, agent_tools_mcp
from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.errors import Cancelled
from runteams_core.pipelines import pipeline_work_access
from runteams_core.work import work_reports


class AgentToolFeedbackTests(unittest.TestCase):
    def test_mcp_handler_and_encoding_errors_are_isolated_without_replay(self):
        request = {'method': 'tools/call', 'id': 1, 'params': {'name': 'runteams_get_context'}}
        valid = registry.AgentToolResult('context', 'ok', {})
        for failure in (TypeError('private host details'), None,
                        registry.AgentToolResult('context', 'private host details', {'bad': object()}),
                        registry.AgentToolResult('context', 'private host details', {'bad': '\ud800'}),
                        registry.AgentToolResult('context', 'private host details', {'bad': float('nan')})):
            with (self.subTest(failure=failure),
                  patch.object(registry, 'dispatch', side_effect=[failure, valid]) as dispatch):
                with self.assertLogs(registry.__name__, 'ERROR'):
                    failed = agent_tools_mcp.dispatch_rpc(request, {})['result']
                self.assertTrue(failed['isError'])
                self.assertNotIn('private host details', str(failed))
                self.assertIn('未确认', failed['content'][0]['text'])
                self.assertNotIn('structuredContent', failed)
                dispatch.assert_called_once()
                next_call = agent_tools_mcp.dispatch_rpc({**request, 'id': 2}, {})['result']
                self.assertFalse(next_call['isError'])
                self.assertEqual(next_call['structuredContent'], valid.envelope())

    def test_mcp_cancellation_still_stops_the_turn(self):
        with patch.object(registry, 'dispatch', side_effect=Cancelled()), self.assertRaises(Cancelled):
            registry.mcp_call_result('runteams_get_context')

    def test_mcp_tools_load_their_schema_up_front_without_changing_codex(self):
        self.assertTrue(all(item['_meta'] == {'anthropic/alwaysLoad': True}
                            for item in registry.mcp_definitions()))
        self.assertTrue(all('_meta' not in item for item in registry.codex_dynamic_definitions()))

    def test_pipeline_tool_exposes_the_compact_payload_and_server_defaults(self):
        for definitions in (registry.mcp_definitions, registry.codex_dynamic_definitions):
            tool, = definitions([pipeline_work_access.PROPOSE_TOOL])
            payload = tool['inputSchema']['oneOf'][0]['properties']['payload']
            self.assertEqual(payload['required'], ['objective'])
            self.assertEqual(payload['properties']['schema']['default'], 'runteams.task-input/v2')
            self.assertEqual(payload['properties']['inputs']['default'], [])
            self.assertIn('parameters', payload['properties'])

    def test_report_read_tracks_the_resolved_work_for_followup(self):
        from runteams_core.storage import device_data
        from runteams_core.work import device_work_services
        context = {'actor_id': 'library', 'chat_id': 7}
        request = {'operation': 'read_report', 'report_id': 31, 'revision': 2}
        with (patch.object(device_data, 'identity', return_value={'storage_kind': 'local', 'library_id': 'library'}),
              patch.object(device_work_services, 'current'),
              patch.object(pipeline_work_access, 'read', return_value={'workflow_id': 13}),
              patch.object(registry.chat_pipeline_flow, 'note_original_work') as note):
            registry._pipeline_workspace(request, context)
        note.assert_called_once_with(context, 13, '')

    def test_rejected_arguments_name_the_problem(self):
        schema = {'type': 'object', 'properties': {'operation': {'type': 'string'}},
                  'required': ['operation'], 'additionalProperties': False}
        with self.assertRaisesRegex(ContractError, 'intent'):
            pipeline_work_access._validate(schema, {'operation': 'list', 'intent': 'inspect'})
        with self.assertRaisesRegex(ContractError, 'operation 应为 read、write'):
            work_reports._arguments({'action': 'list'})
        with self.assertRaisesRegex(ContractError, '不支持的字段 workflow'):
            work_reports._arguments({'operation': 'read', 'workflow': 1})


if __name__ == '__main__':
    unittest.main()

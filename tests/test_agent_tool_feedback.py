"""RunTeams tools must arrive with their schema and explain rejected arguments."""
import unittest

from runteams_core.agents.tools import agent_tool_registry as registry
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import pipeline_work_access
from runteams_core.work import work_reports


class AgentToolFeedbackTests(unittest.TestCase):
    def test_mcp_tools_load_their_schema_up_front_without_changing_codex(self):
        self.assertTrue(all(item['_meta'] == {'anthropic/alwaysLoad': True}
                            for item in registry.mcp_definitions()))
        self.assertTrue(all('_meta' not in item for item in registry.codex_dynamic_definitions()))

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

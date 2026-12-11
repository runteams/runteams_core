import io
import os
import unittest
from unittest import mock

from runteams_core.agents.adapters.adapter_base import EXECUTION_USER_AGENT
from runteams_core.agents.adapters.adapter_claude import ClaudeCodeAdapter
from runteams_core.agents.adapters.adapter_codex import CodexAdapter


@unittest.skipUnless(os.name == 'nt', 'Windows command line limit')
class PromptTransportTests(unittest.TestCase):
    def test_long_prompt_goes_to_stdin_not_the_command_line(self):
        prompt = '长提示词' * 20000
        for kind in (ClaudeCodeAdapter, CodexAdapter):
            with self.subTest(kind.__name__):
                adapter = kind()
                adapter.executable = 'cli'
                argv, run = adapter.prepare_invocation(prompt, cwd=None, execution_profile=EXECUTION_USER_AGENT,
                    mode='judge', model='', extra_args=['--image', 'a.png'] if kind is CodexAdapter else None)
                self.assertNotIn(prompt, argv)
                if kind is CodexAdapter:
                    self.assertEqual(argv[-3:], ['-', '--image', 'a.png'])
                else:
                    self.assertEqual(argv[-1], '-p')
                sent = io.BytesIO()
                stdin = mock.Mock(buffer=sent)
                with mock.patch.object(adapter, 'consume', return_value='done'):
                    self.assertEqual(run(stdin, [], None), 'done')
                self.assertEqual(sent.getvalue().decode('utf-8'), prompt)
                stdin.close.assert_called_once()


if __name__ == '__main__':
    unittest.main()

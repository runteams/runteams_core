import sys
import time
import unittest
from unittest.mock import patch

from runteams_core.agents.adapters.adapter_base import EXECUTION_INTERNAL_ANALYSIS
from runteams_core.agents.adapters.adapter_claude import ClaudeCodeAdapter
from runteams_core.agents.runner import run_agent

def result(is_error=False):
    return ('{"type":"result","result":"done","is_error":%s,'
            '"usage":{"input_tokens":1,"output_tokens":1},"total_cost_usd":0}' % str(is_error).lower())


class FakeClaude(ClaudeCodeAdapter):
    """Prints a final result, then lingers like a CLI waiting on its helper processes."""

    def __init__(self, lingering_seconds, is_error=False):
        self.script = ('import sys,time;print(%r,flush=True);time.sleep(%s)'
                       % (result(is_error), lingering_seconds))

    def build_argv(self, prompt, **options):
        return [sys.executable, '-c', self.script]

    prepare_invocation = None

    def env(self, base_env):
        return dict(base_env)

    def classify_error(self, blob, is_error, returncode):
        pass


class FinalResultTest(unittest.TestCase):
    def run_fake(self, adapter):
        with patch('runteams_core.agents.runner.cli_compatibility.check', return_value={'compatible': True}):
            started = time.monotonic()
            result = run_agent(adapter, 'hello', execution_profile=EXECUTION_INTERNAL_ANALYSIS,
                               model='test', environment_context={})
            return result, time.monotonic() - started

    def test_a_cli_that_lingers_after_its_result_does_not_delay_the_reply(self):
        result, seconds = self.run_fake(FakeClaude(lingering_seconds=20))
        self.assertEqual(result.text, 'done')
        self.assertLess(seconds, 4)

    def test_a_clean_exit_is_not_cut_short(self):
        result, seconds = self.run_fake(FakeClaude(lingering_seconds=0))
        self.assertEqual(result.text, 'done')
        self.assertLess(seconds, 8)

    def test_a_reported_error_still_fails(self):
        with self.assertRaises(RuntimeError):
            self.run_fake(FakeClaude(lingering_seconds=0, is_error=True))


if __name__ == '__main__':
    unittest.main()

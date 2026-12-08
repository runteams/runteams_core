"""Exercise Kimi Code's native catalog and turn without calling a model."""
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

from runteams_core.agents.adapters import adapter_kimi
from runteams_core.agents.adapters.adapter_base import EXECUTION_USER_AGENT


MODEL = "kimi-code/k3"
MODEL_OPTION = {"id": "model", "currentValue": MODEL,
                "options": [{"value": MODEL, "name": "K3"}, {"value": "custom", "name": "Custom"}]}


def response(request_id, **result):
    return {"jsonrpc": "2.0", "id": request_id, "result": result}


class KimiCodeTest(unittest.TestCase):
    def test_catalog_keeps_managed_models_and_deletes_its_empty_probe_session(self):
        cli = Mock()
        cli.new_session.return_value = {"sessionId": "probe", "configOptions": [MODEL_OPTION]}
        with tempfile.TemporaryDirectory() as folder, patch.object(adapter_kimi, "probe_client") as open_probe, patch.object(
                adapter_kimi, "_managed_models", return_value={MODEL: {
                    "provider": adapter_kimi.MANAGED_PROVIDER, "model": "k3", "maxContextSize": 1048576,
                    "capabilities": ["thinking", "always_thinking"], "supportEfforts": ["low", "high", "max"],
                    "defaultEffort": "high",
                }}):
            open_probe.return_value.__enter__.return_value = cli, folder
            models = adapter_kimi.model_catalog("/opt/test/kimi", {})
        self.assertEqual([(m["value"], m["efforts"], m["default_effort"]) for m in models],
                         [(MODEL, ["low", "high", "max"], "high")])
        cli.request.assert_any_call("authenticate", {"methodId": "login"})
        cli.request.assert_called_with("session/delete", {"sessionId": "probe"})

    def test_turn_sends_official_effort_and_never_calls_model_for_other_provider(self):
        adapter = adapter_kimi.KimiCodeAdapter(executable="/opt/test/kimi")
        with tempfile.TemporaryDirectory() as folder, patch.object(adapter_kimi, "_managed_models", return_value={MODEL: {}}):
            for selected in (MODEL, "custom"):
                stdin = StringIO()
                events = [
                    response(1, protocolVersion=1, agentInfo={"name": "Kimi Code CLI"}),
                    response(2),
                    response(3, sessionId="run", configOptions=[MODEL_OPTION]),
                    response(4),
                    {"jsonrpc": "2.0", "method": "session/update", "params": {"update": {
                        "sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "done"},
                    }}},
                    response(5, stopReason="end_turn"),
                ]
                argv, consume = adapter.prepare_invocation("test", cwd=Path(folder),
                    execution_profile=EXECUTION_USER_AGENT, mode="build", model=selected, reasoning_effort="high")
                output, failed, _ = consume(stdin, map(json.dumps, events), None)
                requests = [json.loads(line) for line in stdin.getvalue().splitlines()]
                self.assertEqual(argv, ["/opt/test/kimi", "acp"])
                if selected == MODEL:
                    self.assertEqual((failed, output), (False, "done"))
                    self.assertEqual(requests[3]["params"], {"sessionId": "run", "configId": "thinking", "value": "high"})
                    self.assertEqual(requests[4]["method"], "session/prompt")
                else:
                    self.assertTrue(failed)
                    self.assertEqual([item["method"] for item in requests], ["initialize", "authenticate", "session/new"])

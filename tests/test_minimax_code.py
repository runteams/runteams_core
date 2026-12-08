"""Exercise MiniMax ACP without accounts, network access, or model usage."""
from io import StringIO
import json
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

from runteams_core.agents.adapters.adapter_base import EXECUTION_USER_AGENT
from runteams_core.agents.adapters.adapter_minimax import MiniMaxCodeAdapter
from runteams_core.agents.adapters.minimax_acp import _status_identity
from runteams_core.agents.models import minimax_credits, model_catalog_display, model_channels


def response(request_id, **result):
    return {"jsonrpc": "2.0", "id": request_id, "result": result}


def update(text):
    return {"jsonrpc": "2.0", "method": "session/update", "params": {"update": {
        "sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": text},
    }}}


class MiniMaxCodeTest(unittest.TestCase):
    def test_credit_read_uses_current_cn_login_and_keeps_a_real_zero(self):
        with tempfile.TemporaryDirectory() as profile, patch.object(minimax_credits, "HTTPSConnection") as connect:
            auth = Path(profile) / "auth/prod/cn/mcode-public"
            auth.mkdir(parents=True)
            state = {"status": "authenticated", "region": "cn", "buildEnv": "prod", "storeKind": "file",
                     "clientId": "client", "audience": "audience", "generation": 3,
                     "expiresAtMs": int(time.time() * 1000) + 60000}
            state_file = auth / "auth-state.json"
            state_file.write_text(json.dumps(state))
            current = {**state, "accessToken": "current-token"}
            old = {**current, "accessToken": "old-token", "generation": 2}
            (auth / "auth.json").write_text(json.dumps({"records": {"old": old, "active": current}}))
            connection = connect.return_value
            response = connection.getresponse.return_value
            response.status = 200
            response.read.return_value = json.dumps({"base_resp": {"status_code": 0}, "data": {
                "op_credit_summary": {"total_remaining_amount": "0"}
            }}).encode()
            self.assertEqual(minimax_credits.available_credits(profile, 5), "0")
            connect.assert_called_once_with("agent.minimax.cn", timeout=5)
            method, endpoint, body, headers = connection.request.call_args.args
            self.assertEqual((method, endpoint, body), ("POST", "/matrix/api/v1/commerce/get_membership_info", b"{}"))
            self.assertEqual(headers["Authorization"], "Bearer current-token")
            def rotate(_size):
                state_file.write_text(json.dumps({**state, "generation": 4}))
                return response.read.return_value
            response.read.side_effect = rotate
            self.assertIsNone(minimax_credits.available_credits(profile, 5))

    def test_tui_identity_uses_the_completed_status_panel(self):
        screen = (
            "  │ ▌ MCode status · v0.8.4 ○ Loading account… │\r\r\n"
            "  │ Account: Loading… │\r\r\n"
            "  │ Current configuration · /usage for details │\r\r\n"
            "  │ ▌ MCode status · v0.8.4 ● Ready │\r\r\n"
            "  │ Account: Test · Display Name │\r\r\n"
            "  │ Quota: No Token Plan subscription │\r\r\n"
        )
        self.assertEqual(_status_identity(screen), {})
        self.assertEqual(_status_identity(screen + "  │ Current configuration · /usage for details │"),
                         {"name": "Test · Display Name", "plan": "", "no_plan": True})

    def test_tui_identity_masks_contact_details(self):
        def panel(account):
            return (
                f"  │ ▌ MCode status · v0.8.4 ● Ready │\n  │ Account: {account} │\n"
                "  │ Plan: Plus │\n  │ Current configuration · /usage for details │"
            )

        self.assertEqual(_status_identity(panel("example@example.test")),
                         {"name": "e***@example.test", "plan": "Plus", "no_plan": False})
        self.assertEqual(_status_identity(panel("+86 138 0013 8000"))["name"], "***8000")

    def test_cli_config_rewrite_does_not_expire_its_own_catalog(self):
        with tempfile.TemporaryDirectory() as folder:
            channel = {"id": 3, "provider": "minimax-code", "config_dir": folder}
            config = Path(folder) / 'config.yaml'
            config.write_text('model: flash\n')
            initial = model_catalog_display._identity([channel], None)
            replacement = config.with_suffix('.tmp')
            replacement.write_bytes(config.read_bytes())
            replacement.replace(config)
            self.assertEqual(model_catalog_display._identity([channel], None), initial)
            config.write_text('model: other\n')
            self.assertNotEqual(model_catalog_display._identity([channel], None), initial)

    def test_stream_with_managed_login_model_effort_and_mcp(self):
        input_stream = StringIO()
        messages = [
            response(1, protocolVersion=1, agentInfo={"name": "minimax-code"}),
            response(2, sessionId="session", models={"currentModelId": "minimax/flash"}),
            update("Account status: ready\nAuthentication: managed-login\nManaged token: present"),
            response(3, stopReason="end_turn"),
            response(4),
            response(5),
            update("done"),
            response(6, stopReason="end_turn", usage={"inputTokens": 10, "outputTokens": 2}),
        ]
        config = {"mcpServers": {"runteams": {"command": "bridge", "args": ["run"], "env": {"test": "value"}}}}
        with tempfile.TemporaryDirectory() as cwd:
            adapter = MiniMaxCodeAdapter(executable="/opt/test/mcode")
            argv, consume = adapter.prepare_invocation("test", cwd=cwd,
                execution_profile=EXECUTION_USER_AGENT, mode="build", model="minimax/m4",
                reasoning_effort="default", extra_args=["--mcp-config", json.dumps(config)])
            output, failed, meta = consume(input_stream, map(json.dumps, messages), None)
        self.assertEqual(argv, ["/opt/test/mcode", "acp"])
        self.assertEqual((output, failed, meta["model"], meta["input_tokens"]), ("done", False, "minimax/m4", 10))
        requests = [json.loads(line) for line in input_stream.getvalue().splitlines()]
        self.assertEqual([req["method"] for req in requests], [
            "initialize", "session/new", "session/prompt", "session/set_config_option",
            "session/set_config_option", "session/prompt",
        ])
        self.assertEqual(requests[1]["params"]["mcpServers"], [
            {"name": "runteams", "command": "bridge", "args": ["run"], "env": [{"name": "test", "value": "value"}]},
        ])

    def test_free_account_models_come_from_official_roster_and_filter_byok(self):
        channel = {"id": 3, "provider": "minimax-code"}
        native = {"currentModelId": "minimax/flash", "availableModels": [
            {"modelId": "minimax/flash", "name": "Flash"},
            {"modelId": "byok/flash", "name": "API key Flash"},
        ]}
        with patch.object(model_channels, "resolve_channel_executable", return_value="/opt/test/mcode"), patch.object(
                model_channels.minimax_acp, "observe", return_value=(True, native)):
            self.assertTrue(model_channels._probe_minimax_auth("/opt/test/mcode", {})["authenticated"])
            self.assertEqual([row["value"] for row in model_channels._minimax_models(channel)], ["minimax/flash"])

    def test_rejects_api_key_account_before_prompting(self):
        input_stream = StringIO()
        messages = [
            response(1, protocolVersion=1, agentInfo={"name": "minimax-code"}),
            response(2, sessionId="session", models={"currentModelId": "minimax/flash"}),
            update("Account status: ready\nAuthentication: api-key\nManaged token: missing"),
            response(3, stopReason="end_turn"),
        ]
        adapter = MiniMaxCodeAdapter(executable="/opt/test/mcode")
        _, consume = adapter.prepare_invocation("test", cwd=None,
            execution_profile=EXECUTION_USER_AGENT, mode="build", model="minimax/flash")
        output, failed, meta = consume(input_stream, map(json.dumps, messages), None)
        self.assertTrue(failed)
        self.assertIn("国内账号", output)
        self.assertEqual(len(input_stream.getvalue().splitlines()), 3)
        self.assertEqual(meta, {})

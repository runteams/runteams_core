"""MiniMax Code's local ACP transport, using Mainland China account authorization."""
import base64
import json
import mimetypes
from pathlib import Path

from runteams_core.agents import agent_stream
from runteams_core.agents.adapters.adapter_base import EXECUTION_INTERNAL_ANALYSIS, WorkerAdapter, validate_execution_profile
from runteams_core.agents.adapters.minimax_acp import MiniMaxACP, MiniMaxRPCError, uses_managed_account
from runteams_core.agents.environment import cli_discovery
from runteams_core.agents.tools import agent_tool_registry
from runteams_core.foundation.errors import RateLimited, Transient


def resolve_minimax():
    return cli_discovery.resolve("minimax-code")


def account_env(env):
    env = dict(env, MAVIS_REGION="cn")
    for key in ("MINIMAX_API_KEY", "MAVIS_API_KEY", "MCODE_PROVIDER_API_KEY", "MCODE_MINIMAX_API_KEY"):
        env.pop(key, None)
    return env


class MiniMaxCodeAdapter(WorkerAdapter):
    name = "minimax-code"

    def __init__(self, executable="", config_dir=""):
        self.executable = executable
        self.config_dir = config_dir
        self.requirements = {}

    def configure_requirements(self, requirements):
        self.requirements = requirements

    def env(self, base_env):
        env = super().env(cli_discovery.execution_env(self.name, self.executable, base_env))
        if self.config_dir:
            env["MINIMAX_DATA_DIR"] = self.config_dir
        return account_env(env)

    def build_argv(self, prompt, *, execution_profile, mode, model, reasoning_effort=None, extra_args=None):
        return [self.executable or resolve_minimax(), "acp"]

    def prepare_invocation(self, prompt, *, cwd, execution_profile, mode, model,
                           reasoning_effort=None, extra_args=None):
        execution_profile = validate_execution_profile(execution_profile)
        blocks = [{"type": "text", "text": prompt}]
        servers = []
        args = list(extra_args or ())
        if len(args) % 2:
            raise ValueError("MiniMax Code CLI 参数不完整。")
        for flag, value in zip(args[::2], args[1::2]):
            if flag == "--mcp-config":
                for name, server in json.loads(value)["mcpServers"].items():
                    servers.append({
                        "name": name, "command": server["command"], "args": server.get("args", []),
                        "env": [{"name": key, "value": value} for key, value in server.get("env", {}).items()],
                    })
            elif flag == "--image":
                path = Path(value)
                blocks.append({"type": "image", "mimeType": mimetypes.guess_type(path)[0] or "image/png",
                               "data": base64.b64encode(path.read_bytes()).decode("ascii")})
            else:
                raise ValueError(f"MiniMax Code CLI 不支持此运行参数：{flag}")

        def consume(stdin, lines, on_activity):
            cli = MiniMaxACP(stdin, iter(lines))
            try:
                session = cli.open(Path(cwd or Path.cwd()).resolve(), servers)
                session_id = session["sessionId"]
                if not uses_managed_account(cli, session_id):
                    raise MiniMaxRPCError("请使用 MiniMax Code 国内账号授权重新连接。")
                selected = session.get("models") or {}
                model_id = model or selected.get("currentModelId") or ""
                if not model_id.startswith("minimax/"):
                    raise MiniMaxRPCError("MiniMax Code 渠道仅支持国内账号可用的官方模型。")
                if model_id != selected.get("currentModelId"):
                    cli.request("session/set_config_option", {
                        "sessionId": session_id, "configId": "model", "value": model_id,
                    })
                if reasoning_effort:
                    cli.request("session/set_config_option", {
                        "sessionId": session_id, "configId": "thinkingEffort", "value": reasoning_effort,
                    })
                if execution_profile == EXECUTION_INTERNAL_ANALYSIS:
                    cli.request("session/set_mode", {"sessionId": session_id, "modeId": "plan"})
                return self._turn(cli, session_id, blocks, model_id, on_activity)
            except (MiniMaxRPCError, BrokenPipeError) as error:
                return str(error), True, {}

        return self.build_argv(prompt, execution_profile=execution_profile, mode=mode, model=model), consume

    @staticmethod
    def _turn(cli, session_id, blocks, model_id, activity):
        tools, tool_results = {}, []
        reply = agent_stream.ReplyDeltaStream(activity)

        def update(event):
            kind = event.get("sessionUpdate")
            if kind == "agent_message_chunk":
                content = event.get("content") or {}
                if content.get("type") == "text":
                    reply.feed(content["text"])
            elif kind in ("tool_call", "tool_call_update"):
                tool_id = event["toolCallId"]
                tool = tools.setdefault(tool_id, {})
                tool.update(event)
                status = tool.get("status") or "running"
                state = status if status in ("completed", "failed") else "running"
                output = tool.get("rawOutput", tool.get("content"))
                if state == "completed":
                    _collect_tool_envelopes(output, tool_results)
                agent_stream.emit(activity, agent_stream.step_event({
                    "id": tool_id, "type": "dynamicToolCall",
                    "tool": tool.get("title") or tool.get("kind") or "工具调用",
                    "arguments": tool.get("rawInput") or {},
                }, state, output=output))

        result = cli.prompt(session_id, blocks, update)
        if result.get("stopReason") != "end_turn":
            return f"MiniMax Code 提前结束：{result.get('stopReason', 'unknown')}", True, {}
        text = reply.raw
        usage = result.get("usage") or {}
        meta = {"model": model_id, "native_tool_results": tool_results}
        for key, native in (("input_tokens", "inputTokens"), ("output_tokens", "outputTokens"),
                            ("cached_input_tokens", "cacheReadTokens")):
            if isinstance(usage.get(native), int):
                meta[key] = usage[native]
        return text, False, meta

    def consume(self, stdout_lines, on_activity):
        raise RuntimeError("MiniMax Code ACP needs a bidirectional subprocess.")

    def classify_error(self, blob, is_error, returncode):
        if not (is_error or returncode):
            return
        lower = blob.lower()
        if any(term in lower for term in ("429", "rate limit", "quota exceeded", "insufficient credits", "积分不足")):
            raise RateLimited("MiniMax Code 额度不足或请求过于频繁。", provider_detail=blob)
        if any(term in lower for term in ("econnreset", "etimedout", "connection closed", "fetch failed")):
            raise Transient("MiniMax Code 连接暂时中断。")


def _collect_tool_envelopes(value, results):
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except (ValueError, RecursionError):
            return
    if isinstance(value, list):
        for item in value:
            _collect_tool_envelopes(item, results)
    elif isinstance(value, dict):
        if value.get("protocol") == agent_tool_registry.PROTOCOL:
            if value.get("kind") in ("choice", "change_proposal", "creator_source") and value not in results:
                results.append(value)
        else:
            for key in ("content", "text", "structuredContent", "result"):
                if key in value:
                    _collect_tool_envelopes(value[key], results)

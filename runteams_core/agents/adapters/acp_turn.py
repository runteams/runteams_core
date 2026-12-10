"""Share native ACP turn input and event rendering across CLI providers."""
import base64
import json
import mimetypes
from pathlib import Path

from runteams_core.agents import agent_stream
from runteams_core.agents.tools import agent_tool_registry


def prompt_inputs(prompt, extra_args, label):
    blocks = [{"type": "text", "text": prompt}]
    servers = []
    args = list(extra_args or ())
    if len(args) % 2:
        raise ValueError(f"{label} CLI 参数不完整。")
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
            raise ValueError(f"{label} CLI 不支持此运行参数：{flag}")
    return blocks, servers


def consume_turn(cli, session_id, blocks, model_id, activity, label):
    tools, tool_results = {}, []
    reply = agent_stream.ReplyDeltaStream(activity)
    last_plan, plan_seq = "", 0

    def update(event):
        nonlocal last_plan, plan_seq
        kind = event.get("sessionUpdate")
        if kind == "agent_message_chunk":
            content = event.get("content") or {}
            if content.get("type") == "text":
                reply.feed(content["text"])
        elif kind == "plan":
            entries = event.get("entries") or []
            active = next((e for e in entries if isinstance(e, dict) and e.get("status") == "in_progress" and e.get("content")), None)
            if active:
                text = str(active["content"]).strip()[:300]
                if text and text != last_plan:
                    last_plan = text
                    plan_seq += 1
                    agent_stream.emit(activity, {
                        "kind": "work_delta",
                        "id": f"acp-plan:{plan_seq}",
                        "delta": text,
                    })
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
        return f"{label} 提前结束：{result.get('stopReason', 'unknown')}", True, {}
    text = reply.raw
    usage = result.get("usage") or {}
    meta = {"model": model_id, "native_tool_results": tool_results}
    for key, native in (("input_tokens", "inputTokens"), ("output_tokens", "outputTokens"),
                        ("cached_input_tokens", "cacheReadTokens")):
        if isinstance(usage.get(native), int):
            meta[key] = usage[native]
    return text, False, meta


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

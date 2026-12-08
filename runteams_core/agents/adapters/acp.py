"""Agent Client Protocol JSON-RPC over local stdio."""
from contextlib import contextmanager
import json
import queue
import subprocess
import tempfile
import threading
import time

from runteams_core.foundation import process_tree


class ACPError(RuntimeError):
    def __init__(self, message, code=None):
        super().__init__(message)
        self.code = code


class ACPClient:
    def __init__(self, stdin, lines, *, agent_name, label):
        self.stdin = stdin
        self.lines = lines
        self.sequence = 0
        self.agent_name = agent_name
        self.label = label

    def send(self, message):
        self.stdin.write(json.dumps({"jsonrpc": "2.0", **message}, ensure_ascii=False) + "\n")
        self.stdin.flush()

    def request(self, method, params, on_update=None):
        self.sequence += 1
        request_id = self.sequence
        self.send({"id": request_id, "method": method, "params": params})
        for line in self.lines:
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if not isinstance(message, dict):
                continue
            if message.get("method") == "session/update" and "id" not in message:
                if on_update:
                    on_update(message["params"]["update"])
            elif "method" in message and "id" in message:
                if message["method"] == "session/request_permission":
                    self.send({"id": message["id"], "result": {
                        "outcome": self.permission_outcome(message.get("params") or {}),
                    }})
                else:
                    self.send({"id": message["id"], "error": {"code": -32601, "message": "Unsupported client method"}})
            elif message.get("id") == request_id:
                if "error" in message:
                    error = message["error"]
                    raise ACPError(str(error.get("message") or f"{self.label} ACP 请求失败"), error.get("code"))
                return message.get("result") or {}
        raise ACPError(f"{self.label} CLI 未返回完整响应。")

    def permission_outcome(self, params):
        return {"outcome": "cancelled"}

    def initialize(self):
        peer = self.request("initialize", {"protocolVersion": 1, "clientCapabilities": {}})
        if peer.get("protocolVersion") != 1 or (peer.get("agentInfo") or {}).get("name") != self.agent_name:
            raise ACPError(f"{self.label} CLI 未提供兼容的 ACP 协议。")

    def new_session(self, cwd, servers=()):
        session = self.request("session/new", {"cwd": str(cwd), "mcpServers": list(servers)})
        if not session.get("sessionId"):
            raise ACPError(f"{self.label} CLI 未返回会话。")
        return session

    def prompt(self, session_id, blocks, on_update):
        return self.request("session/prompt", {"sessionId": session_id, "prompt": blocks}, on_update)

    def command(self, session_id, command):
        chunks = []

        def collect(update):
            content = update.get("content") or {}
            if update.get("sessionUpdate") == "agent_message_chunk" and content.get("type") == "text":
                chunks.append(content["text"])

        self.prompt(session_id, [{"type": "text", "text": command}], collect)
        return "".join(chunks)


@contextmanager
def probe_client(executable, env, *, agent_name, label, timeout=10):
    """Open a bounded ACP subprocess for a read-only observation."""
    with tempfile.TemporaryDirectory(prefix="runteams-acp-probe-") as folder:
        process = process_tree.start([executable, "acp"], cwd=folder, env=env, text=True,
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        incoming = queue.Queue()
        deadline = time.monotonic() + timeout

        def read():
            try:
                for line in process.stdout:
                    incoming.put(line)
            finally:
                incoming.put(None)

        threading.Thread(target=read, daemon=True).start()

        def lines():
            while True:
                try:
                    line = incoming.get(timeout=max(0, deadline - time.monotonic()))
                except queue.Empty:
                    raise subprocess.TimeoutExpired(process.args, timeout) from None
                if line is None:
                    return
                yield line

        try:
            cli = ACPClient(process.stdin, lines(), agent_name=agent_name, label=label)
            cli.initialize()
            yield cli, folder
        finally:
            process.stdin.close()
            process_tree.stop(process, grace=0)
            process.stdout.close()

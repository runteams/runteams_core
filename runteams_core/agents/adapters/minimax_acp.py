"""Client for the MiniMax Code CLI's Agent Client Protocol over stdio."""
import json
import os
import queue
import re
import select
import subprocess
import tempfile
import threading
import time

from runteams_core.foundation import process_tree


class MiniMaxRPCError(RuntimeError):
    pass


class MiniMaxACP:
    def __init__(self, stdin, lines):
        self.stdin = stdin
        self.lines = lines
        self.sequence = 0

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
                    self.send({"id": message["id"], "result": {"outcome": {"outcome": "cancelled"}}})
                else:
                    self.send({"id": message["id"], "error": {"code": -32601, "message": "Unsupported client method"}})
            elif message.get("id") == request_id:
                if "error" in message:
                    raise MiniMaxRPCError(str(message["error"].get("message") or "MiniMax Code ACP 请求失败"))
                return message.get("result") or {}
        raise MiniMaxRPCError("MiniMax Code CLI 未返回完整响应。")

    def open(self, cwd, servers=()):
        peer = self.request("initialize", {"protocolVersion": 1, "clientCapabilities": {}})
        if peer.get("protocolVersion") != 1 or (peer.get("agentInfo") or {}).get("name") != "minimax-code":
            raise MiniMaxRPCError("MiniMax Code CLI 未提供兼容的 ACP 协议。")
        session = self.request("session/new", {"cwd": str(cwd), "mcpServers": list(servers)})
        if not session.get("sessionId"):
            raise MiniMaxRPCError("MiniMax Code CLI 未返回会话。")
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


def uses_managed_account(cli, session_id):
    fields = dict(line.split(": ", 1) for line in cli.command(session_id, "/status").splitlines() if ": " in line)
    return (fields.get("Account status") == "ready"
            and fields.get("Authentication") == "managed-login"
            and fields.get("Managed token") == "present")


def observe(executable, env, timeout=10):
    """Read the local CLI's account status and native catalog without a model call."""
    with tempfile.TemporaryDirectory(prefix="runteams-mcode-probe-") as folder:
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
            cli = MiniMaxACP(process.stdin, lines())
            session = cli.open(folder)
            return uses_managed_account(cli, session["sessionId"]), session.get("models") or {}
        finally:
            process.stdin.close()
            process_tree.stop(process, grace=0)
            process.stdout.close()


_TERMINAL_ESCAPE = re.compile(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]")
_STATUS_FOOTER = "Current configuration · /usage for details"


def _status_identity(screen):
    panel = screen.rsplit("MCode status · v", 1)[-1]
    if _STATUS_FOOTER not in panel:
        return {}
    fields = dict(re.findall(r"(?m)^[ \t]*│[ \t]*(Account|Plan|Quota):[ \t]*([^\r\n│]+)", panel))
    name = fields.get("Account", "").strip()
    if not name or name in {"Loading…", "Sign in with /login", "Not signed in"}:
        return {}
    if name in {"Connected with MiniMax", "Connected with warnings", "MiniMax account unavailable"}:
        name = ""
    email = re.fullmatch(r"([^@\s]+)@([^@\s]+)", name)
    if email:
        name = f"{email[1][0]}***@{email[2]}"
    elif re.fullmatch(r"[+\d().\s-]+", name):
        digits = re.sub(r"\D", "", name)
        if len(digits) >= 7:
            name = f"***{digits[-4:]}"
    return {"name": name[:100], "plan": fields.get("Plan", "").strip()[:80],
            "no_plan": fields.get("Quota", "").strip() == "No Token Plan subscription"}


def read_account_identity(executable, env, timeout=8):
    """Read the official TUI's /status. ACP's /status omits display identity."""
    if os.name != "posix":
        return {}
    import fcntl
    import pty
    import struct
    import termios

    with tempfile.TemporaryDirectory(prefix="runteams-mcode-account-") as folder:
        master, slave = pty.openpty()
        process = None
        try:
            fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 36, 140, 0, 0))
            process = process_tree.start([executable, "--tui-mode", "regular"], cwd=folder,
                                         env={**env, "TERM": "xterm-256color"},
                                         stdin=slave, stdout=slave, stderr=subprocess.DEVNULL)
            os.close(slave)
            slave = None
            deadline = time.monotonic() + timeout
            output = bytearray()
            typed = submitted = False
            while (remaining := deadline - time.monotonic()) > 0 and len(output) < 256 * 1024:
                if not select.select([master], [], [], remaining)[0]:
                    break
                chunk = os.read(master, 16384)
                if not chunk:
                    break
                output.extend(chunk)
                screen = _TERMINAL_ESCAPE.sub("", output.decode("utf-8", "replace"))
                if not typed and "Start · @ file or Plugin · / autocomplete" in screen:
                    os.write(master, b"/status")
                    typed = True
                elif typed and not submitted and "Show account and model status" in screen:
                    # Wait for CLI command completion so Enter invokes /status.
                    os.write(master, b"\r")
                    submitted = True
                if submitted and (identity := _status_identity(screen)):
                    return identity
        finally:
            os.close(master)
            if slave is not None:
                os.close(slave)
            if process is not None:
                process_tree.stop(process, grace=.3)
    return {}

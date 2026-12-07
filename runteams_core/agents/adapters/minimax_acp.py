"""MiniMax Code account and catalog observations through the official CLI."""
import os
import re
import select
import subprocess
import tempfile
import time

from runteams_core.agents.adapters.acp import probe_client
from runteams_core.foundation import process_tree


def uses_managed_account(cli, session_id):
    fields = dict(line.split(": ", 1) for line in cli.command(session_id, "/status").splitlines() if ": " in line)
    return (fields.get("Account status") == "ready"
            and fields.get("Authentication") == "managed-login"
            and fields.get("Managed token") == "present")


def observe(executable, env, timeout=10):
    """Read the local CLI's account status and native catalog without a model call."""
    with probe_client(executable, env, agent_name="minimax-code", label="MiniMax Code", timeout=timeout) as (cli, folder):
        session = cli.new_session(folder)
        return uses_managed_account(cli, session["sessionId"]), session.get("models") or {}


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

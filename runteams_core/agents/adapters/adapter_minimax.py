"""MiniMax Code's local ACP transport, using Mainland China account authorization."""
from pathlib import Path

from runteams_core.agents.adapters.adapter_base import EXECUTION_INTERNAL_ANALYSIS, WorkerAdapter, validate_execution_profile
from runteams_core.agents.adapters.acp import ACPClient, ACPError
from runteams_core.agents.adapters.acp_turn import consume_turn, prompt_inputs
from runteams_core.agents.adapters.minimax_acp import uses_managed_account
from runteams_core.agents.environment import cli_discovery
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
        blocks, servers = prompt_inputs(prompt, extra_args, "MiniMax Code")

        def consume(stdin, lines, on_activity):
            cli = ACPClient(stdin, iter(lines), agent_name="minimax-code", label="MiniMax Code")
            try:
                cli.initialize()
                session = cli.new_session(Path(cwd or Path.cwd()).resolve(), servers)
                session_id = session["sessionId"]
                if not uses_managed_account(cli, session_id):
                    raise ACPError("请使用 MiniMax Code 国内账号授权重新连接。")
                selected = session.get("models") or {}
                model_id = model or selected.get("currentModelId") or ""
                if not model_id.startswith("minimax/"):
                    raise ACPError("MiniMax Code 渠道仅支持国内账号可用的官方模型。")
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
                return consume_turn(cli, session_id, blocks, model_id, on_activity, "MiniMax Code")
            except (ACPError, BrokenPipeError) as error:
                return str(error), True, {}

        return self.build_argv(prompt, execution_profile=execution_profile, mode=mode, model=model), consume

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

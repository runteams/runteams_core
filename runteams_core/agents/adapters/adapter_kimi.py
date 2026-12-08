"""Use Kimi Code's official CLI and Mainland account authorization."""
import json
import os
from pathlib import Path
import subprocess

from runteams_core.agents.adapters.acp import ACPClient, ACPError, probe_client
from runteams_core.agents.adapters.acp_turn import consume_turn, prompt_inputs
from runteams_core.agents.adapters.adapter_base import EXECUTION_INTERNAL_ANALYSIS, WorkerAdapter, validate_execution_profile
from runteams_core.agents.environment import cli_discovery
from runteams_core.foundation import process_tree
from runteams_core.foundation.errors import RateLimited, Transient


LABEL = "Kimi Code"
AGENT_NAME = "Kimi Code CLI"
MANAGED_PROVIDER = "managed:kimi-code"
LOGIN_REQUIRED = "请使用官方 CLI 登录 Kimi 国内账号。"


def resolve_kimi():
    return cli_discovery.resolve("kimi-code")


def account_env(env):
    env = dict(env)
    for key in ("KIMI_CODE_BASE_URL", "KIMI_CODE_OAUTH_HOST", "KIMI_OAUTH_HOST", "KIMI_BASE_URL", "KIMI_API_KEY"):
        env.pop(key, None)
    return env


def _managed_models(executable, env, cwd=None):
    result = process_tree.run([executable, "provider", "list", "--json"], env=env, text=True,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=8, cwd=cwd)
    if result.returncode:
        raise ACPError("Kimi Code 无法读取官方模型配置。")
    try:
        config = json.loads(result.stdout)
        provider = config["providers"].get(MANAGED_PROVIDER) or {}
        oauth = provider.get("oauth") or {}
        base_url = str(provider.get("baseUrl") or "").rstrip("/")
        auth_host = str(oauth.get("oauthHost") or "https://auth.kimi.com").rstrip("/")
        if base_url != "https://api.kimi.com/coding/v1" or auth_host != "https://auth.kimi.com" or not oauth.get("key") or provider.get("apiKey") or provider.get("apiKeyEnv"):
            raise ACPError(LOGIN_REQUIRED, -32000)
        return {alias: row for alias, row in config["models"].items() if row.get("provider") == MANAGED_PROVIDER}
    except (AttributeError, KeyError, TypeError, ValueError):
        raise ACPError("Kimi Code 无法读取官方模型配置。") from None


def authenticate(executable, env):
    with probe_client(executable, env, agent_name=AGENT_NAME, label=LABEL) as (cli, _):
        cli.request("authenticate", {"methodId": "login"})
        _managed_models(executable, env)


def _model_option(config_options, option_id):
    return next((option for option in config_options if option.get("id") == option_id), {})


def model_catalog(executable, env):
    with probe_client(executable, env, agent_name=AGENT_NAME, label=LABEL) as (cli, folder):
        cli.request("authenticate", {"methodId": "login"})
        session = cli.new_session(folder)
        try:
            managed = _managed_models(executable, env, folder)
            option = _model_option(session.get("configOptions") or [], "model")
            models = []
            for candidate in option.get("options", []):
                alias = candidate.get("value")
                if alias not in managed:
                    continue
                model = managed[alias]
                capabilities = model.get("capabilities") or []
                efforts = []
                if "thinking" in capabilities or "always_thinking" in capabilities:
                    efforts = list(model.get("supportEfforts") or ["on"])
                    if "always_thinking" not in capabilities:
                        efforts.insert(0, "off")
                models.append({"value": alias, "display_name": candidate.get("name") or alias,
                               "model_id": model.get("model") or alias, "context_window": model.get("maxContextSize"),
                               "efforts": efforts, "default_effort": model.get("defaultEffort") or (efforts[-1] if efforts else ""),
                               "is_default": alias == option.get("currentValue")})
            return models
        finally:
            # This temporary discovery session has no messages or user data.
            cli.request("session/delete", {"sessionId": session["sessionId"]})


class KimiCodeAdapter(WorkerAdapter):
    name = "kimi-code"

    def __init__(self, executable="", config_dir=""):
        self.executable = executable
        self.config_dir = config_dir
        self.requirements = {}

    def configure_requirements(self, requirements):
        self.requirements = dict(requirements or {})

    def env(self, base_env):
        env = super().env(cli_discovery.execution_env(self.name, self.executable, base_env))
        if self.config_dir:
            env["KIMI_CODE_HOME"] = self.config_dir
        return account_env(env)

    def build_argv(self, prompt, *, execution_profile, mode, model, reasoning_effort=None, extra_args=None):
        return [self.executable or resolve_kimi(), "acp"]

    def prepare_invocation(self, prompt, *, cwd, execution_profile, mode, model, reasoning_effort=None, extra_args=None):
        execution_profile = validate_execution_profile(execution_profile)
        blocks, servers = prompt_inputs(prompt, extra_args, LABEL)
        argv = self.build_argv(prompt, execution_profile=execution_profile, mode=mode, model=model)
        workspace = Path(cwd or Path.cwd()).resolve()

        def consume(stdin, lines, on_activity):
            cli = ACPClient(stdin, iter(lines), agent_name=AGENT_NAME, label=LABEL)
            try:
                cli.initialize()
                cli.request("authenticate", {"methodId": "login"})
                session = cli.new_session(workspace, servers)
                session_id = session["sessionId"]
                config = _model_option(session.get("configOptions") or [], "model")
                selected = model or config.get("currentValue") or ""
                if selected not in _managed_models(argv[0], self.env(os.environ), workspace) or selected not in {
                        option["value"] for option in config.get("options", [])}:
                    raise ACPError("该模型不在当前 Kimi 国内账号的官方目录中。")
                if selected != config.get("currentValue"):
                    cli.request("session/set_config_option", {"sessionId": session_id, "configId": "model", "value": selected})
                if reasoning_effort:
                    cli.request("session/set_config_option", {
                        "sessionId": session_id, "configId": "thinking", "value": reasoning_effort,
                    })
                if execution_profile == EXECUTION_INTERNAL_ANALYSIS:
                    cli.request("session/set_mode", {"sessionId": session_id, "modeId": "plan"})
                return consume_turn(cli, session_id, blocks, selected, on_activity, LABEL)
            except (ACPError, BrokenPipeError, subprocess.TimeoutExpired) as error:
                return (LOGIN_REQUIRED if getattr(error, "code", None) == -32000 else str(error)), True, {}

        return argv, consume

    def consume(self, stdout_lines, on_activity):
        raise RuntimeError("Kimi Code ACP needs a bidirectional subprocess.")

    def classify_error(self, blob, is_error, returncode):
        if not (is_error or returncode):
            return
        lower = blob.lower()
        if any(term in lower for term in ("429", "rate limit", "quota exceeded", "额度不足", "usage limit")):
            raise RateLimited("Kimi Code 额度不足或请求过于频繁。", provider_detail=blob)
        if any(term in lower for term in ("econnreset", "etimedout", "connection closed", "fetch failed")):
            raise Transient("Kimi Code 连接暂时中断。")

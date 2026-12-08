"""Run the official Antigravity CLI through the shared ACP transport."""
from pathlib import Path

from runteams_core.agents.adapters.acp import ACPClient, ACPError, probe_client
from runteams_core.agents.adapters.acp_turn import consume_turn, prompt_inputs
from runteams_core.agents.adapters.adapter_base import (
    AGENT_AUTHORITY_PROFILES, WorkerAdapter, validate_execution_profile,
)
from runteams_core.agents.environment import cli_discovery
from runteams_core.foundation.errors import RateLimited, Transient


AGENT_NAME = 'Antigravity ACP Server'
LABEL = 'Antigravity CLI'


def resolve_antigravity():
    return cli_discovery.resolve('antigravity')


def auth_env(env):
    env = dict(env)
    for key in ('GEMINI_API_KEY', 'GOOGLE_API_KEY', 'AGY_ADC_AUTH'):
        env.pop(key, None)
    return env


class _AntigravityClient(ACPClient):
    def __init__(self, stdin, lines, servers):
        super().__init__(stdin, lines, agent_name=AGENT_NAME, label=LABEL)
        self.server_names = [server['name'] for server in servers]

    def permission_outcome(self, params):
        title = str(params.get('toolCall', {}).get('title') or '')
        # The per-turn MCP server still enforces this conversation's tool scope.
        if any(title.startswith(f'mcp__{name}__') for name in self.server_names):
            option = next((row for row in params.get('options', ()) if row.get('kind') == 'allow_once'), None)
            if option:
                return {'outcome': 'selected', 'optionId': option['optionId']}
        return super().permission_outcome(params)


def _option(session, key):
    return next((item for item in session.get('configOptions', []) if item.get('id') == key), {})


def available_models(executable, env, timeout=10):
    # These IDs come from the same account and protocol as actual execution.
    with probe_client(executable, env, agent_name=AGENT_NAME, label=LABEL, timeout=timeout) as (cli, cwd):
        session = cli.new_session(cwd)
        model = _option(session, 'model')
        default_model = model.get('currentValue')
        rows = []
        for option in model.get('options', []):
            value = option.get('value')
            if not value:
                continue
            # The protocol reports effort choices for the selected model only.
            selected = session if value == default_model else cli.request('session/set_config_option', {
                'sessionId': session['sessionId'], 'configId': 'model', 'value': value,
            })
            thought = _option(selected, 'thought_level')
            efforts = [level['value'] for level in thought.get('options', []) if level.get('value')]
            row = {'value': value, 'display_name': option.get('name') or value,
                   'efforts': efforts, 'is_default': value == default_model}
            if thought.get('currentValue') in efforts:
                row['default_effort'] = thought['currentValue']
            rows.append(row)
        return rows


class AntigravityAdapter(WorkerAdapter):
    name = 'antigravity'

    def __init__(self, executable=None, config_dir=None):
        self.executable = executable
        self.config_dir = config_dir

    def env(self, base_env):
        env = super().env(cli_discovery.execution_env(self.name, self.executable, base_env))
        if self.config_dir:
            env['GEMINI_DIR'] = self.config_dir
        return auth_env(env)

    def build_argv(self, prompt, *, execution_profile, mode, model,
                   reasoning_effort=None, extra_args=None):
        executable = self.resolve_executable() if getattr(self, 'resolve_executable', None) else self.executable
        self.executable = executable or resolve_antigravity()
        profile = validate_execution_profile(execution_profile)
        permissions = '--dangerously-skip-permissions' if profile in AGENT_AUTHORITY_PROFILES else '--sandbox'
        return [self.executable, 'acp', '--stdio', permissions]

    def prepare_invocation(self, prompt, *, cwd, execution_profile, mode, model,
                           reasoning_effort=None, extra_args=None):
        profile = validate_execution_profile(execution_profile)
        blocks, servers = prompt_inputs(prompt, extra_args, LABEL)

        def consume(stdin, lines, activity):
            cli = _AntigravityClient(stdin, iter(lines), servers)
            try:
                cli.initialize()
                session = cli.new_session(Path(cwd or Path.cwd()).resolve(), servers)
                session_id = session['sessionId']
                settings = {'model': model, 'thought_level': reasoning_effort}
                if profile not in AGENT_AUTHORITY_PROFILES:
                    settings['mode'] = 'plan'
                for key, value in settings.items():
                    if value and value != _option(session, key).get('currentValue'):
                        updated = cli.request('session/set_config_option', {
                            'sessionId': session_id, 'configId': key, 'value': value,
                        })
                        if updated.get('configOptions'):
                            session = updated
                return consume_turn(cli, session_id, blocks, model, activity, LABEL)
            except (ACPError, BrokenPipeError) as error:
                return str(error), True, {}

        return self.build_argv(prompt, execution_profile=profile, mode=mode, model=model), consume

    def consume(self, stdout_lines, on_activity):
        raise RuntimeError('Antigravity ACP needs a bidirectional subprocess.')

    def classify_error(self, blob, is_error, returncode):
        if not is_error and returncode == 0:
            return
        lowered = blob.lower()
        if any(hint in lowered for hint in ('rate limit', 'quota', 'resource_exhausted', '429')):
            raise RateLimited('Antigravity 当前额度不足，请稍后再试。', provider_detail=blob)
        if any(hint in lowered for hint in ('connection reset', 'connection closed', 'timed out', 'network error')):
            raise Transient('Antigravity CLI 连接中断，请重试。')

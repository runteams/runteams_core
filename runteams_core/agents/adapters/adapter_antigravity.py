"""Runner and model catalog for the official Antigravity ACP server."""
import base64
import json
import mimetypes
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import threading

from runteams_core.agents import agent_stream
from runteams_core.agents.adapters.adapter_base import (
    AGENT_AUTHORITY_PROFILES, WorkerAdapter, validate_execution_profile,
)
from runteams_core.agents.environment import cli_discovery
from runteams_core.foundation import process_tree
from runteams_core.foundation.errors import RateLimited, Transient


def resolve_antigravity():
    return cli_discovery.resolve('antigravity')


def auth_env(env):
    env = dict(env)
    for key in ('GEMINI_API_KEY', 'GOOGLE_API_KEY', 'AGY_ADC_AUTH'):
        env.pop(key, None)
    return env


class _Session:
    def __init__(self, stdin, stdout, on_activity=None):
        self.stdin, self.stdout = stdin, stdout
        self.reply = agent_stream.ReplyDeltaStream(on_activity)
        self.on_activity = on_activity
        self.request_id = 0
        self.tool_titles = {}
        self.servers = []

    def _write(self, message):
        self.stdin.write(json.dumps({'jsonrpc': '2.0', **message}, ensure_ascii=False) + '\n')
        self.stdin.flush()

    def call(self, method, params):
        self.request_id += 1
        self._write({'id': self.request_id, 'method': method, 'params': params})
        for line in self.stdout:
            message = json.loads(line)
            if message.get('method') == 'session/update':
                self._update(message['params']['update'])
            elif 'method' in message and 'id' in message:
                self._request(message)
            elif message.get('id') == self.request_id:
                if 'error' in message:
                    error = message['error']
                    raise RuntimeError(str(error.get('message') or 'Antigravity ACP 请求失败'))
                return message['result']
        raise RuntimeError('Antigravity CLI 在返回结果前退出')

    def _request(self, message):
        request_id = message['id']
        if message['method'] != 'session/request_permission':
            self._write({'id': request_id, 'error': {'code': -32601, 'message': 'Method not supported'}})
            return
        params = message['params']
        title = str(params['toolCall'].get('title') or '')
        # Only the per-turn RunTeams MCP server may receive permission here.
        # Its dispatcher separately enforces the tool scope for this turn.
        bound = any(title.startswith(f'mcp__{server["name"]}__') for server in self.servers)
        option = next((row for row in params['options'] if bound and row.get('kind') == 'allow_once'), None)
        outcome = {'outcome': 'selected', 'optionId': option['optionId']} if option else {'outcome': 'cancelled'}
        self._write({'id': request_id, 'result': {'outcome': outcome}})

    def _update(self, update):
        kind = update.get('sessionUpdate')
        if kind == 'agent_message_chunk':
            content = update.get('content') or {}
            if content.get('type') == 'text':
                self.reply.feed(content.get('text', ''))
        elif kind in ('tool_call', 'tool_call_update'):
            tool_id = update['toolCallId']
            if update.get('title'):
                self.tool_titles[tool_id] = update['title']
            status = {'completed': 'completed', 'failed': 'failed'}.get(update.get('status'), 'running')
            agent_stream.emit(self.on_activity, agent_stream.step_event({
                'id': tool_id, 'type': 'dynamicToolCall',
                'tool': self.tool_titles.get(tool_id, 'Antigravity CLI'),
            }, status))

    def open(self, cwd, servers=()):
        self.servers = servers
        init = self.call('initialize', {'protocolVersion': 1, 'clientCapabilities': {}})
        if init.get('protocolVersion') != 1:
            raise RuntimeError('Antigravity CLI 未提供 ACP v1 协议')
        self.capabilities = init.get('agentCapabilities') or {}
        return self.call('session/new', {'cwd': os.path.abspath(cwd or os.getcwd()), 'mcpServers': list(servers)})


def _option(session, key):
    return next((item for item in session.get('configOptions', []) if item.get('id') == key), {})


def available_models(executable, env, timeout=10):
    # Use the same account-visible model IDs as the execution protocol.
    with TemporaryDirectory(prefix='runteams-agy-models-') as cwd:
        proc = process_tree.start([executable, 'acp', '--stdio'], cwd=cwd, env=env, text=True,
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        timer = threading.Timer(timeout, process_tree.stop, args=(proc,), kwargs={'grace': 0})
        timer.daemon = True
        timer.start()
        try:
            session = _Session(proc.stdin, proc.stdout).open(cwd)
            model = _option(session, 'model')
            return [{'value': item['value'], 'display_name': item.get('name') or item['value'],
                     'efforts': [], 'is_default': item['value'] == model.get('currentValue')}
                    for item in model.get('options', []) if item.get('value')]
        finally:
            timer.cancel()
            try:
                process_tree.stop(proc, grace=0)
            finally:
                proc.stdin.close()
                proc.stdout.close()


class AntigravityAdapter(WorkerAdapter):
    name = 'antigravity'
    uses_session_protocol = True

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

    def consume(self, stdout_lines, on_activity, *, stdin, prompt, model, reasoning_effort,
                cwd, execution_profile, native_context):
        acp = _Session(stdin, stdout_lines, on_activity)
        try:
            session = acp.open(cwd, native_context.get('mcp_servers', ()))
            session_id = session['sessionId']
            settings = {'model': model, 'thought_level': reasoning_effort}
            if execution_profile not in AGENT_AUTHORITY_PROFILES:
                settings['mode'] = 'plan'
            for key, value in settings.items():
                if value and value != _option(session, key).get('currentValue'):
                    updated = acp.call('session/set_config_option', {
                        'sessionId': session_id, 'configId': key, 'value': value,
                    })
                    if updated.get('configOptions'):
                        session = updated
            blocks = [{'type': 'text', 'text': prompt}]
            for path in native_context.get('images', ()):
                mime = mimetypes.guess_type(str(path))[0]
                if mime and mime.startswith('image/') and (acp.capabilities.get('promptCapabilities') or {}).get('image'):
                    blocks.append({'type': 'image', 'mimeType': mime,
                                   'data': base64.b64encode(Path(path).read_bytes()).decode('ascii')})
            result = acp.call('session/prompt', {'sessionId': session_id, 'prompt': blocks})
            reason = result.get('stopReason')
            if reason != 'end_turn':
                raise RuntimeError(f'Antigravity CLI 未完成回复 ({reason})')
            return acp.reply.raw.strip() or None, False, {'model': model}
        except (OSError, ValueError, RuntimeError, KeyError) as error:
            return str(error), True, {}

    def classify_error(self, blob, is_error, returncode):
        if not is_error and returncode == 0:
            return
        lowered = blob.lower()
        if any(hint in lowered for hint in ('rate limit', 'quota', 'resource_exhausted', '429')):
            raise RateLimited('Antigravity 当前额度不足，请稍后再试。', provider_detail=blob)
        if any(hint in lowered for hint in ('connection reset', 'connection closed', 'timed out', 'network error')):
            raise Transient('Antigravity CLI 连接中断，请重试。')

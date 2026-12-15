from contextlib import nullcontext
import os
from pathlib import Path
from subprocess import CompletedProcess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from runteams_core.agents.adapters import adapter_antigravity
from runteams_core.agents.environment import cli_compatibility, cli_discovery
from runteams_core.agents.models import model_channels
from runteams_core.storage import local_database, product_store


class ModelChannelCompatibilityTests(unittest.TestCase):
    def test_codex_launch_does_not_reuse_the_parent_turn_browser_bridge(self):
        from runteams_core.agents.adapters.adapter_codex import CodexAdapter
        bridge = {'CODEX_APP_TOOLS_PIPE_PATH': '/parent', 'BROWSER_USE_ACCESS_PIPE_PATH': '/parent',
                  'BROWSER_USE_ACCESS_EXECUTOR_ID': 'executor', 'BROWSER_USE_ACCESS_VERIFYING_IDENTITY': 'identity'}
        parent = {**bridge, 'CODEX_THREAD_ID': 'outer', 'CODEX_HOME': '/profile'}
        with patch.dict(os.environ, parent):
            server = model_channels._probe_env({'provider': 'codex'})
        for env in (server, CodexAdapter().env(parent)):
            self.assertTrue(bridge.keys().isdisjoint(env))
            self.assertEqual(env['CODEX_HOME'], '/profile')
        self.assertEqual(parent['BROWSER_USE_ACCESS_PIPE_PATH'], '/parent')
        independent = {**parent, 'BROWSER_USE_ACCESS_PIPE_PATH': '/independent'}
        for provider, original in [('claude-code', parent), ('codex', independent), ('codex', bridge)]:
            env = cli_discovery.execution_env(provider, None, original)
            self.assertEqual({k: env[k] for k in bridge}, {k: original[k] for k in bridge})

    def test_unknown_channel_is_preserved_without_hiding_supported_channels(self):
        with TemporaryDirectory() as folder, patch.object(local_database, 'DB_PATH', str(Path(folder) / 'host.db')):
            product_store.init_host_db()
            with local_database.host_conn() as connection:
                connection.execute('UPDATE model_channels SET is_default = 0')
                connection.execute(
                    "INSERT INTO model_channels (name, provider, is_default, created_at, updated_at) "
                    "VALUES ('Other channel', 'newer-version-provider', 1, '', '')")
            channels = {item['provider']: item['id'] for item in product_store.list_channels()}
            self.assertEqual(channels, {'claude-code': 1, 'codex': 2, 'minimax-code': 3, 'kimi-code': 4, 'antigravity': 5})
            self.assertEqual(product_store.get_default_channel()['provider'], 'claude-code')
            self.assertIsNone(product_store.get_default_channel('newer-version-provider'))
            with local_database.host_conn() as connection:
                self.assertEqual(connection.execute(
                    "SELECT is_default FROM model_channels WHERE provider = 'newer-version-provider'"
                ).fetchone()[0], 1)

    def test_antigravity_automatic_model_uses_cli_default(self):
        channel = {'provider': 'antigravity', 'enabled': True}
        catalog = {'source': 'cli', 'status': 'ready', 'models': [
            {'value': 'gemini-4-neon', 'is_default': True}, {'value': 'claude-opus-5-5'},
        ]}
        self.assertEqual(model_channels.normalize_selection(channel, '', '', catalog=catalog),
                         ('gemini-4-neon', ''))
        self.assertEqual(model_channels.resolve_published_selection(channel, '', '', catalog=catalog),
                         ('gemini-4-neon', ''))

    def test_antigravity_lists_each_models_native_thinking_levels(self):
        cli = Mock()
        cli.new_session.return_value = {'sessionId': 'session', 'configOptions': [
            {'id': 'model', 'currentValue': 'gemini-4-neon',
             'options': [{'value': model} for model in ('gemini-4-neon', 'gemini-pro-orchestrator', 'claude-opus-5-5')]},
            {'id': 'thought_level', 'currentValue': 'high',
             'options': [{'value': level} for level in ('low', 'medium', 'high', 'xhigh')]},
        ]}
        cli.request.side_effect = [
            {'configOptions': []},
            {'configOptions': [{'id': 'thought_level', 'currentValue': 'medium',
                                'options': [{'value': level} for level in ('low', 'medium', 'high')]}]},
        ]
        with patch.object(adapter_antigravity, 'probe_client', return_value=nullcontext((cli, '/probe'))):
            rows = adapter_antigravity.available_models('agy', {})
        self.assertEqual([row['efforts'] for row in rows],
                         [['low', 'medium', 'high', 'xhigh'], [], ['low', 'medium', 'high']])
        self.assertEqual([row.get('default_effort') for row in rows], ['high', None, 'medium'])
        self.assertEqual([call.args[1]['value'] for call in cli.request.call_args_list],
                         ['gemini-pro-orchestrator', 'claude-opus-5-5'])

        channel = {'provider': 'antigravity', 'enabled': True}
        catalog = {'source': 'cli', 'status': 'ready', 'models': rows}
        self.assertEqual(model_channels.normalize_selection(channel, 'claude-opus-5-5', '', catalog=catalog),
                         ('claude-opus-5-5', 'medium'))
        self.assertEqual(model_channels.normalize_selection(channel, 'gemini-4-neon', 'xhigh', catalog=catalog),
                         ('gemini-4-neon', 'xhigh'))

    def test_channel_probe_reuses_verified_version_and_protocol(self):
        provider = 'antigravity'
        with TemporaryDirectory() as folder:
            binary = Path(folder) / 'agy'
            binary.touch(mode=0o700)
            def command(argv, env, timeout):
                output = ('1.5.25' if argv[-1] == '--version'
                          else ' '.join(cli_compatibility.required_options(provider)))
                return CompletedProcess(argv, 0, output, '')

            with patch.dict(os.environ, {'AGY_BIN': str(binary)}), \
                 patch.object(cli_discovery, '_command', side_effect=command) as run, \
                 patch.object(model_channels, '_probe_antigravity_auth', return_value={
                     'status': 'ready', 'authenticated': True, 'connection_verified': True}), \
                 patch.object(model_channels, '_run', side_effect=AssertionError('duplicate version or help')):
                result = model_channels.probe({'provider': provider})
            self.assertEqual(result['status'], 'ready')
            self.assertEqual(result['version'], '1.5.25')
            self.assertEqual(run.call_count, 2)


class ClaudeConnectionVerificationTests(unittest.TestCase):
    """Only an explicit login rejection disconnects the Claude channel."""

    def _auth(self, usage):
        logged_in = CompletedProcess(['claude'], 0, '{"loggedIn": true, "email": "a@b.c"}', '')
        with patch.object(model_channels, '_run', return_value=logged_in), \
             patch.object(model_channels, '_claude_channel_usage', **usage):
            return model_channels._probe_claude_auth('claude', {})

    def _connected(self, auth):
        return model_channels.is_connected({'provider': 'claude-code', 'enabled': 1},
                                           {**auth, 'installed': True, 'compatible': True})

    def test_slow_quota_read_leaves_the_channel_usable(self):
        for usage in ({'side_effect': __import__('subprocess').TimeoutExpired('claude', 5)},
                      {'return_value': {'status': 'error', 'code': 'timeout'}}):
            auth = self._auth(usage)
            self.assertEqual(auth['status'], 'ready')
            self.assertIsNone(auth['connection_verified'])
            self.assertTrue(self._connected(auth))

    def test_answer_without_quota_windows_still_verifies_the_login(self):
        auth = self._auth({'return_value': {'status': 'unavailable', 'code': 'plan_unavailable'}})
        self.assertIs(auth['connection_verified'], True)
        self.assertTrue(self._connected(auth))

    def test_rejected_login_disconnects(self):
        auth = self._auth({'return_value': {'status': 'error', 'code': 'authentication_failed'}})
        self.assertEqual(auth['status'], 'login_required')
        self.assertFalse(self._connected(auth))

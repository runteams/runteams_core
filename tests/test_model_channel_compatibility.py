import os
from pathlib import Path
from subprocess import CompletedProcess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from runteams_core.agents.environment import cli_compatibility, cli_discovery
from runteams_core.agents.models import model_channels
from runteams_core.storage import local_database, product_store


class ModelChannelCompatibilityTests(unittest.TestCase):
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

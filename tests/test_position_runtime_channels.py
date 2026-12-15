import json
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from runteams_core.employees import source_employee_runtime
from runteams_core.pipelines import pipeline_position_runtime
from runteams_creator_dev import mcp_template


class PositionRuntimeChannelsTest(TestCase):
    def test_mcp_template_does_not_lock_provider(self):
        with TemporaryDirectory() as tmp:
            for name in ('server.cjs', 'app.js', 'theme.css', 'components.css',
                         'THIRD_PARTY_NOTICES.txt', 'creator-server.cjs.LEGAL.txt',
                         'creator-app.js.LEGAL.txt'):
                with open(f'{tmp}/{name}', 'wb') as fh:
                    fh.write(b'ok')
            files = mcp_template.make('demo', 'Demo', tmp)
            employee = json.loads(files['employees/main.json'])
            self.assertNotIn('provider', employee['runtime_requirement'])
            self.assertEqual(employee['runtime_requirement'], {})

    def test_resolve_runtime_allows_cross_provider_position_override_and_fallback(self):
        channels = [
            {'id': 1, 'name': 'Claude 订阅', 'provider': 'claude-code', 'enabled': 1, 'is_default': 1},
            {'id': 2, 'name': 'Codex 订阅', 'provider': 'codex', 'enabled': 1, 'is_default': 0},
            {'id': 3, 'name': 'MiniMax Code', 'provider': 'minimax-code', 'enabled': 1, 'is_default': 0},
            {'id': 5, 'name': 'Antigravity CLI', 'provider': 'antigravity', 'enabled': 1, 'is_default': 0},
        ]
        catalogs = {
            2: {'models': [{'value': 'gpt-6-luna', 'efforts': ['low', 'high'], 'default_effort': 'high'}]},
            3: {'models': [{'value': 'minimax/m2.5', 'efforts': ['high'], 'default_effort': 'high'}]},
            5: {'models': [{'value': 'gemini-4-neon', 'efforts': ['low', 'high'], 'default_effort': 'high'}]},
        }
        requirement = {'provider': 'codex', 'model': '', 'effort': ''}
        with patch('runteams_core.storage.product_store.list_channels', return_value=channels), \
                patch('runteams_core.storage.device_data.settings', return_value={'default_model': '5::gemini-4-neon', 'default_effort': 'high'}), \
                patch('runteams_core.agents.models.model_channels.normalize_selection', side_effect=lambda _c, m, e, catalog=None: (m, e or 'high')):
            # Explicit position_override to MiniMax succeeds even when requirement says provider=codex
            chosen = source_employee_runtime.resolve_runtime(
                requirement,
                selection={'channel_id': 3, 'model': 'minimax/m2.5', 'effort': 'high'},
                catalogs=catalogs,
            )
            self.assertEqual(chosen['provider'], 'minimax-code')
            self.assertEqual(chosen['channel_id'], 3)
            self.assertEqual(chosen['selection_source'], 'position_override')
            self.assertTrue(source_employee_runtime.runtime_matches_requirement(chosen, requirement))

            # Without selection and with empty model, respects user's default_model (Antigravity)
            defaulted = source_employee_runtime.resolve_runtime(requirement, catalogs=catalogs)
            self.assertEqual(defaulted['provider'], 'antigravity')
            self.assertEqual(defaulted['model'], 'gemini-4-neon')
            self.assertTrue(source_employee_runtime.runtime_matches_requirement(defaulted, requirement))

    def test_author_model_missing_on_this_device_falls_back_to_a_connected_channel(self):
        channels = [
            {'id': 1, 'name': 'Claude 订阅', 'provider': 'claude-code', 'enabled': 1, 'is_default': 1},
            {'id': 2, 'name': 'Codex 订阅', 'provider': 'codex', 'enabled': 1, 'is_default': 0},
        ]
        catalogs = {1: {'models': [{'value': 'opus', 'efforts': ['medium', 'high'], 'default_effort': 'high'}]},
                    2: None}
        requirement = {'provider': 'codex', 'model': 'gpt-6.2-sol', 'effort': 'medium'}
        with patch('runteams_core.storage.product_store.list_channels', return_value=channels), \
                patch('runteams_core.storage.device_data.settings', return_value={}), \
                patch('runteams_core.agents.models.model_channels.automatic_model', return_value='opus'), \
                patch('runteams_core.agents.models.model_channels.normalize_selection', side_effect=lambda _c, m, e, catalog=None: (m, e)):
            chosen = source_employee_runtime.resolve_runtime(requirement, catalogs=catalogs)
            self.assertEqual((chosen['provider'], chosen['model'], chosen['effort']), ('claude-code', 'opus', 'medium'))
            self.assertEqual(chosen['selection_source'], 'buyer_default')
            self.assertTrue(source_employee_runtime.runtime_matches_requirement(chosen, requirement))
            # Once the author's channel works again the requirement is honoured exactly.
            catalogs[2] = {'models': [{'value': 'gpt-6.2-sol', 'efforts': ['medium'], 'default_effort': 'medium'}]}
            exact = source_employee_runtime.resolve_runtime(requirement, catalogs=catalogs)
            self.assertEqual((exact['provider'], exact['model']), ('codex', 'gpt-6.2-sol'))
            self.assertNotIn('selection_source', exact)
            # A caller that demands the exact provider still gets a clear refusal.
            catalogs[2] = None
            with self.assertRaises(source_employee_runtime.ContractError):
                source_employee_runtime.resolve_runtime(requirement, catalogs=catalogs, strict_provider=True)

    def test_missing_author_channel_is_named_when_nothing_else_works(self):
        channels = [{'id': 1, 'name': 'Claude 订阅', 'provider': 'claude-code', 'enabled': 1, 'is_default': 1}]
        with patch('runteams_core.storage.product_store.list_channels', return_value=channels), \
                patch('runteams_core.storage.device_data.settings', return_value={}):
            with self.assertRaisesRegex(source_employee_runtime.ContractError, 'codex'):
                source_employee_runtime.resolve_runtime({'provider': 'codex', 'model': 'gpt-6.2-sol'}, catalogs={1: None})

    def test_position_configuration_lists_all_enabled_ready_channels(self):
        channels = [
            {'id': 2, 'name': 'Codex 订阅', 'provider': 'codex', 'enabled': 1, 'is_default': 0},
            {'id': 3, 'name': 'MiniMax Code', 'provider': 'minimax-code', 'enabled': 1, 'is_default': 0},
            {'id': 4, 'name': 'Kimi Code', 'provider': 'kimi-code', 'enabled': 0, 'is_default': 0},
            {'id': 5, 'name': 'Antigravity CLI', 'provider': 'antigravity', 'enabled': 1, 'is_default': 0},
        ]
        observed = {'channels': [
            {'channel_id': 2, 'status': 'ready', 'models': [{'value': 'gpt-6-luna', 'display_name': 'GPT-6-Luna', 'efforts': ['high'], 'default_effort': 'high'}]},
            {'channel_id': 3, 'status': 'ready', 'models': [{'value': 'minimax/m2.5', 'display_name': 'MiniMax M2.5', 'efforts': ['high'], 'default_effort': 'high'}]},
            {'channel_id': 5, 'status': 'ready', 'models': [{'value': 'gemini-4-neon', 'display_name': 'Gemini 4 Neon', 'efforts': ['high'], 'default_effort': 'high'}]},
        ]}
        class FakeRevisions:
            def locked(self): return self
            def __enter__(self): return self
            def __exit__(self, *args): return False
            def _head(self): return 'rev-1'
            def _files(self, _rev): return {}
        class FakeConn:
            def __enter__(self): return self
            def __exit__(self, *args): return False
            def execute(self, *_args): return self
            def fetchone(self): return None
        core = type('Core', (), {'_actor': lambda self: 'actor'})()
        description = {
            'reference': {'employee_source': 'employees/collector.json'},
            'asset': {'employee': {'runtime_requirement': {'provider': 'codex', 'model': '', 'effort': ''}}},
        }
        observed_by_id = {row['channel_id']: {'channels': [row]} for row in observed['channels']}
        fake_seed_from_disk = lambda chs: observed_by_id.get(chs[0]['id'])
        with patch('runteams_core.pipelines.source_pipeline_settings._source', return_value=({'source_id': 's1'}, FakeRevisions())), \
                patch('runteams_core.pipelines.source_pipeline_settings._asset', return_value={}), \
                patch('runteams_core.assets.rented_references.is_rented', return_value=False), \
                patch('runteams_core.pipelines.source_pipeline_work._position', return_value=(None, {})), \
                patch('runteams_core.pipelines.pipeline_employee_dependencies.describe', return_value=description), \
                patch('runteams_core.storage.device_data.connect', return_value=FakeConn()), \
                patch('runteams_core.storage.device_data.identity', return_value={'cache_scope': 'test'}), \
                patch('runteams_core.storage.device_data.settings', return_value={'default_model': '', 'default_effort': 'high'}), \
                patch('runteams_core.storage.product_store.list_channels', return_value=channels), \
                patch('runteams_core.agents.models.model_catalog_display._seed_from_disk', side_effect=fake_seed_from_disk), \
                patch('runteams_core.agents.models.model_channels.require_catalog', side_effect=lambda _c, catalog=None: catalog), \
                patch('runteams_core.agents.models.model_channels.normalize_selection', side_effect=lambda _c, m, e, catalog=None: (m, e or 'high')), \
                patch('runteams_core.pipelines.source_pipeline_control.read', return_value={'bundle': None}):
            result = pipeline_position_runtime.configuration(core, {'source_id': 's1'}, 'collect')
            self.assertEqual([c['id'] for c in result['channels']], [2, 3, 5])

        # Stale unavailable applied runtime in bundle should fall back to an available model when not manually overridden
        stale_bundle = {
            'revision': 'rev-1',
            'roles': {'collect': {'package': {'runtime': {'channel_id': 2, 'provider': 'codex', 'model': 'gpt-6.2-sol', 'effort': 'high'}}}},
        }
        with patch('runteams_core.pipelines.source_pipeline_settings._source', return_value=({'source_id': 's1'}, FakeRevisions())), \
                patch('runteams_core.pipelines.source_pipeline_settings._asset', return_value={}), \
                patch('runteams_core.assets.rented_references.is_rented', return_value=False), \
                patch('runteams_core.pipelines.source_pipeline_work._position', return_value=(None, {})), \
                patch('runteams_core.pipelines.pipeline_employee_dependencies.describe', return_value=description), \
                patch('runteams_core.storage.device_data.connect', return_value=FakeConn()), \
                patch('runteams_core.storage.device_data.identity', return_value={'cache_scope': 'test'}), \
                patch('runteams_core.storage.device_data.settings', return_value={'default_model': '5::gemini-4-neon', 'default_effort': 'high'}), \
                patch('runteams_core.storage.product_store.list_channels', return_value=channels), \
                patch('runteams_core.agents.models.model_catalog_display._seed_from_disk', side_effect=fake_seed_from_disk), \
                patch('runteams_core.agents.models.model_channels.require_catalog', side_effect=lambda _c, catalog=None: catalog), \
                patch('runteams_core.agents.models.model_channels.normalize_selection', side_effect=lambda _c, m, e, catalog=None: (m, e or 'high')), \
                patch('runteams_core.pipelines.source_pipeline_control.read', return_value={'bundle': stale_bundle}):
            result = pipeline_position_runtime.configuration(core, {'source_id': 's1'}, 'collect')
            self.assertEqual(result['effective']['model'], 'gemini-4-neon')
            self.assertEqual(result['effective']['channel_id'], 5)

    def test_channel_catalog_caches_all_statuses_deduplicates_inflight_and_invalidates(self):
        import threading
        from runteams_core.agents.models import model_channels

        channel = {'id': 2, 'name': 'Codex', 'provider': 'codex', 'enabled': 1}
        model_channels.invalidate_channel()
        calls = {'probe': 0, 'loader': 0}
        gate = threading.Event()
        entered = threading.Event()

        def fake_probe(_c, account_summary=False):
            calls['probe'] += 1
            entered.set()
            gate.wait(timeout=2)
            return {'status': 'ready', 'installed': True, 'authenticated': True, 'compatible': True}

        def fake_loader(_c):
            calls['loader'] += 1
            return [{'value': 'gpt-6-luna', 'display_name': 'GPT-6-Luna', 'efforts': ['high'], 'default_effort': 'high'}]

        with patch.object(model_channels, 'resolve_channel_executable', return_value='/bin/codex'), \
                patch.object(model_channels, 'probe', side_effect=fake_probe), \
                patch.object(model_channels, '_codex_models', side_effect=fake_loader):
            results = []
            t1 = threading.Thread(target=lambda: results.append(model_channels.channel_catalog(channel)))
            t2 = threading.Thread(target=lambda: results.append(model_channels.channel_catalog(channel)))
            t1.start()
            entered.wait(timeout=2)
            t2.start()
            gate.set()
            t1.join(timeout=2)
            t2.join(timeout=2)
            self.assertEqual(len(results), 2)
            self.assertEqual(calls['probe'], 1)
            self.assertEqual(calls['loader'], 1)

            # Subsequent read hits cache without re-probing
            cached = model_channels.channel_catalog(channel)
            self.assertEqual(cached['status'], 'ready')
            self.assertEqual(calls['probe'], 1)

            # Invalidation forces a fresh probe
            model_channels.invalidate_channel(channel)
            fresh = model_channels.channel_catalog(channel)
            self.assertEqual(fresh['status'], 'ready')
            self.assertEqual(calls['probe'], 2)

        # Non-ready (missing) status is also short-cached so repeated reads don't re-probe
        missing_channel = {'id': 1, 'name': 'Claude', 'provider': 'claude-code', 'enabled': 1}
        missing_calls = {'probe': 0}
        def fake_missing(_c, account_summary=False):
            missing_calls['probe'] += 1
            return {'status': 'missing', 'installed': False, 'authenticated': False}
        model_channels.invalidate_channel(missing_channel)
        with patch.object(model_channels, 'resolve_channel_executable', return_value=''), \
                patch.object(model_channels, 'probe', side_effect=fake_missing):
            r1 = model_channels.channel_catalog(missing_channel)
            r2 = model_channels.channel_catalog(missing_channel)
            self.assertEqual(r1['status'], 'missing')
            self.assertEqual(r2['status'], 'missing')
            self.assertEqual(missing_calls['probe'], 1)
        model_channels.invalidate_channel()

    def test_model_catalog_display_persists_and_hydrates_disk_snapshot(self):
        from runteams_core.agents.models import model_catalog_display
        channel = {'id': 2, 'name': 'Codex', 'provider': 'codex', 'enabled': 1}
        with TemporaryDirectory() as tmp:
            snapshot_file = f'{tmp}/model-catalog-snapshot.json'
            fresh_result = {'channels': [{'channel_id': 2, 'provider': 'codex', 'source': 'cli',
                                          'status': 'ready', 'models': [{'value': 'gpt-6-luna', 'display_name': 'GPT-6-Luna'}],
                                          'automatic_model': 'gpt-6-luna', 'error': ''}]}
            with patch.object(model_catalog_display, '_snapshot_path', return_value=snapshot_file), \
                    patch.object(model_catalog_display.model_channels, 'global_catalog', return_value=fresh_result):
                model_catalog_display._ENTRIES.clear()
                first = model_catalog_display.catalog([channel], 'scope-1', wait=True)
                self.assertEqual(first['channels'][0]['status'], 'ready')
                # Simulate cold restart: clear in-memory _ENTRIES
                model_catalog_display._ENTRIES.clear()
                second = model_catalog_display.catalog([channel], 'scope-1', refresh=False, wait=False)
                self.assertTrue(second['cached'])
                self.assertEqual(second['channels'][0]['models'][0]['value'], 'gpt-6-luna')
                # Invalidation clears disk snapshot too
                model_catalog_display.invalidate(channel)
                self.assertIsNone(model_catalog_display._seed_from_disk([channel]))

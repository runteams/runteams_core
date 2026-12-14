"""Exercise source inspection and the real library index without running a model or skill."""
import json
import os
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch
from uuid import uuid4

from library_fixture import temporary_library
from runteams_core.assets import asset_discovery as scan, asset_need_index as index
from runteams_core.assets.asset_interfaces import complete_needs


class DiscoveryTests(unittest.TestCase):
    def test_negative_example_and_fallback(self):
        text = ('使用浏览器查看 GitHub。禁止使用电脑控制。示例文案提到了 ffmpeg。\n'
                'Never use Figma. If needed, use Notion.\n'
                '有浏览器读取的数据时，说明数据来源。')
        found = {row['ref']: row for row in scan.instructions(text)}
        self.assertEqual(set(found), {'service:github','tool:browser','service:notion'})
        self.assertTrue(found['service:notion']['optional'])

    def test_tools_aggregated_across_access_paths(self):
        rows = complete_needs([{'ref':'service:web', 'access':'read', 'via':'tool:browser'},
                               {'ref':'service:web', 'access':'write', 'via':'tool:shell'},
                               {'ref':'service:web', 'optional':True}])
        self.assertEqual(rows, [{'ref':'service:web','access':'write'}, {'ref':'tool:browser'}, {'ref':'tool:shell'}])

    def test_code_and_integrations(self):
        rows = list(scan.script('# https://reddit.com\nfrom playwright import sync_api\n'
                                'requests.get("https://api.github.com/orgs")\nsubprocess.run(["ffmpeg", "-i", path])'))
        rows.extend(scan.configured({'configuration':{'application_requirements':[{'toolkit':'google_drive'}]}},
                                    {'tools':[{'id':'convert_pdf'}]}))
        self.assertEqual({r['ref'] for r in rows}, {'service:github','tool:browser','tool:shell',
            'tool:playwright','tool:ffmpeg','service:google-drive','tool:convert-pdf'})

    def test_runtime_uses_successful_public_signals_only(self):
        def call(status, operation, app):
            return {'kind':'step','status':status,'step_kind':'tool','meta':{'tool':'runteams_employee_apps',
                    'arguments':{'application':app,'operation':operation,'account':'private'}}}
        events = [call('completed','list','composio:github'),call('failed','call','composio:figma'),
                  call('completed','call','composio:gmail'),call('completed','call','mcp:private-name'),
                  {'kind':'step','step_kind':'command','status':'completed','meta':{'exitCode':1,'command':'ffmpeg'}}]
        self.assertEqual(list(scan.observed(events)), ['service:gmail'])

    def test_index_reused_before_publication(self):
        with temporary_library() as root:
            subprocess.run([sys.executable, '-B', __file__, root], check=True, timeout=45,
                env={**os.environ, 'PYTHONPATH': str(Path(__file__).resolve().parents[1]),
                     'RUNTEAMS_DATA': root, 'RUNTEAMS_AUTOMATION_DISPATCH': '0'})


def exercise():
    from runteams_core.authoring.source.creator_local_source import current_store
    from runteams_core.authoring.source.creator_source_revisions import Revisions
    from runteams_core.authoring.source.creator_source_import import validated_catalog
    from runteams_core.storage import device_data
    from runteams_core.employees import employee_directory, employee_references
    from test_employee_pipeline_groups import save_project
    store = current_store(device_data.identity()['cache_scope'])
    check = unittest.TestCase()
    sid = save_project(store,'team',[('one','One','🙂')])
    path = 'employees/one.json'
    revisions = Revisions(store,sid)
    files = revisions.files()
    script = 'skills/worker/scripts/report.py'
    files[script] = b'import os\nos.system("ffmpeg -version")'
    first = revisions.commit(files, sid, str(uuid4()))['revision']
    check.assertEqual(index._index(sid).previous.get('revision:'+path), first)
    def summary():
        _, catalog = validated_catalog(files)
        asset = catalog['employees'][path]
        index._HINTS.clear()
        with patch.object(index, '_hints', side_effect=AssertionError('Publish performed a cold scan')):
            needs = index.bundle_needs(asset['skill_bundles'][0], asset['employee'], source_id=sid)
        row = next(entry for entry in employee_directory.local_entries() if entry['source']['id']==sid)
        check.assertEqual(needs, row['source']['needs'])
        return asset, {r['ref'] for r in needs}
    asset, refs = summary()
    check.assertEqual(refs, {'tool:ffmpeg','tool:shell'})
    ctx = {'local_employee_package':{'reference':employee_references.source_reference(sid,path)},
           'preferred_skill_key':'worker'}
    events = [{'event':{'kind':'step','status':'completed','step_kind':'command',
                         'meta':{'command':'ffprobe private-account-data','exitCode':0}}}]
    with patch('runteams_core.employees.source_employee_runtime.package_asset',return_value=asset):
        index.record_usage(ctx, events)
    check.assertIn('tool:ffprobe', summary()[1])
    check.assertNotIn('private-account-data', json.dumps(index._index(sid).previous))
    del files[script]
    files['soul.md'] = '使用浏览器读取小红书。'.encode()
    revisions.commit(files, first, str(uuid4()))
    check.assertEqual(summary()[1], {'service:xiaohongshu','tool:browser'})


if __name__ == '__main__':
    from runteams_core.application.local_application import LocalApplication
    app = LocalApplication(sys.argv[1])
    try:
        with app.runtime.scope():
            exercise()
    finally:
        app.close()

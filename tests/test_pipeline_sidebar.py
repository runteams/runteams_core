"""Sidebar edits use the actual device HTTP contract in a disposable library."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from uuid import uuid4

from library_fixture import temporary_library
from test_employee_pipeline_groups import member, save_project
from runteams_core.application.local_application import LocalApplication
from runteams_core.assets import knowledge_archive
from runteams_core.assets.rented_references import PIPELINE
from runteams_core.authoring.creator_contracts import canonical
from runteams_core.authoring.source import knowledge_packages, publication_exclusions
from runteams_core.authoring.source.selected_asset import selected_publication_source
from runteams_core.authoring.source.creator_local_source import current_store
from runteams_core.authoring.source.creator_source_revisions import Revisions, SourceRevisionChanged
from runteams_core.automation import automation_template_contract as templates
from runteams_core.foundation.contracts import ContractError
from runteams_core.storage import device_data


class SidebarTests(unittest.TestCase):
    def test_rename_and_reject_duplicate(self):
        with temporary_library() as directory:
            subprocess.run([sys.executable, '-B', str(Path(__file__).resolve()), directory],
                check=True, timeout=45, env={**os.environ, 'RUNTEAMS_DATA': directory,
                    'RUNTEAMS_AUTOMATION_DISPATCH': '0'})


def exercise(directory):
    check = unittest.TestCase()
    app = LocalApplication(Path(directory))

    def request(action, **body):
        return app.dispatch('POST', '/api/device/work/source-pipelines/' + action, body)

    try:
        with app.runtime.scope():
            store = current_store(device_data.identity()['cache_scope'])
            sid = save_project(store, 'sidebar', [('worker', 'Worker', '👤')],
                               [('example', 'Original', [member('worker')])])
            rev = Revisions(store, sid)
            files = rev.files()
            owner = 'pipelines/example.json'
            template = dict(id=str(uuid4()), name='Check updates', objective='Review updates',
                            schedule_kind='interval', interval_sec=3600, schedule={'timezone': 'UTC'},
                            start_column_key='role-0')
            files = templates.put(files, owner, [template])
            raw = b'Team guide'
            sha = hashlib.sha256(raw).hexdigest()
            files[knowledge_archive.INDEX] = canonical({owner: [{'path': 'guide.md', 'size': len(raw), 'sha256': sha}]})
            files = publication_exclusions.edit(files, owner, remove_automations=[template['id']],
                                                remove_sources=[{'owner': owner, 'path': 'guide.md'}])
            with TemporaryDirectory(dir=store.root) as temp:
                stage = Path(temp) / 'objects'
                stage.mkdir()
                (stage / sha).write_bytes(raw)
                rev.commit(files, sid, 'fixture-knowledge', knowledge_stage=stage)
            original_files = rev.files()

        row, = request('catalog')['items']
        ref = row['reference']
        original = request('settings', reference=ref)
        command = dict(reference=ref, operation_id=str(uuid4()), base_revision=row['revision'])
        with check.assertRaises(ContractError):
            request('edit', **command, duplicate_name='Copy')
        check.assertEqual(request('catalog')['items'], [row])
        for name in [' ', 'x' * 81]:
            with check.assertRaises(ContractError):
                request('edit', **command, name=name)
        for bad in [dict(ref, schema=PIPELINE), dict(ref, library_id=str(uuid4()))]:
            with check.assertRaises(PermissionError):
                request('edit', **{**command, 'reference': bad}, name='Renamed')

        result = request('edit', **command, name='Renamed')
        check.assertEqual(result['reference'], ref)
        check.assertEqual(request('edit', **command, name='Renamed'), result)
        check.assertEqual(request('edit-operation', reference=ref, operation_id=command['operation_id'])['state'], 'confirmed')
        with check.assertRaises(SourceRevisionChanged):
            request('edit', **{**command, 'operation_id': str(uuid4())}, name='Stale')
        renamed, = request('catalog')['items']
        check.assertEqual(renamed['reference'], ref)
        check.assertEqual(renamed['name'], 'Renamed')
        check.assertEqual(request('workspace', reference=ref)['name'], 'Renamed')
        updated = request('settings', reference=ref)
        employee, = original['employees']
        check.assertEqual(updated['employees'], [{**employee, 'revision': result['revision']}])
        check.assertEqual(original['asset']['key'], updated['asset']['key'])
        check.assertEqual(dict(original['asset']['pipeline'], name='Renamed'), updated['asset']['pipeline'])
        with app.runtime.scope():
            after = rev.files()
            check.assertEqual(after, {**original_files, owner: after[owner]})
            check.assertEqual(templates.read(after, owner), [template])
            exported = selected_publication_source(after, 'pipeline', owner)
            check.assertFalse(templates.index(exported))
            check.assertFalse(knowledge_archive.index(exported))
            target = knowledge_packages.location(rev.root, knowledge_archive.index(after)) / sha
            check.assertEqual(target.read_bytes(), raw)
    finally:
        app.close()


if __name__ == '__main__':
    exercise(sys.argv[1])

"""A team definition is saved as a source whose id depends only on its content."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
import sys
import unittest

from runteams_core.application.local_application import LocalApplication
from runteams_core.authoring.source.creator_local_source import current_store
from runteams_core.storage import device_data
from runteams_core.teams import team_references, team_source_sync
from tests.test_employee_pipeline_groups import save_project


class TeamSourceSyncTests(unittest.TestCase):
    def test_saving_a_team_source_is_idempotent_and_follows_its_content(self):
        with TemporaryDirectory() as directory:
            subprocess.run([sys.executable, '-B', '-c',
                'import runpy, sys; runpy.run_path(sys.argv[1])["check_directory"](sys.argv[2])',
                __file__, directory], check=True, timeout=60,
                env={**os.environ, 'RUNTEAMS_DATA': directory, 'RUNTEAMS_AUTOMATION_DISPATCH': '0',
                     'PYTHONPATH': os.pathsep.join(sys.path)})


def check_directory(directory):
    check = unittest.TestCase()
    app = LocalApplication(Path(directory))
    try:
        with app.runtime.scope():
            store = current_store(device_data.identity()['cache_scope'])
            employees = save_project(store, 'people', [('one', 'One', '👤')])
            reference = {'schema': 'runteams.local-employee-reference/1', 'source_id': employees,
                         'employee_source': 'employees/one.json'}
            from runteams_core.employees import employee_references
            reference = employee_references.source_reference(employees, 'employees/one.json')
            definition = {'key': 'research', 'name': 'Research', 'description': '', 'quick_questions': [], 'standard': '',
                'lead': {'name': 'Lead', 'instructions': '', 'employee': None},
                'members': [{'key': 'one', 'name': 'One', 'description': 'Does it', 'instructions': '', 'employee': reference}],
                'playbooks': [], 'limits': {'max_parallel': 4, 'max_rounds': 5}}
            first = team_source_sync.ensure(definition)
            check.assertEqual(team_source_sync.ensure(definition), first)
            check.assertEqual(team_references.checked_reference(first), first)
            check.assertIn('teams/team.json', store.files(first['source_id']))
            changed = team_source_sync.ensure({**definition, 'name': 'Renamed'})
            check.assertNotEqual(changed['source_id'], first['source_id'])
            # Something added to the saved source survives a later definition change.
            from runteams_core.authoring.source.creator_source_archive import pack
            from runteams_core.authoring.source.creator_source_import import inspect_source
            from runteams_core.authoring.creator_contracts import canonical, strict_json, tree
            files = dict(store.files(first['source_id']))
            team = strict_json(files['teams/team.json'])
            files['knowledge/note.md'] = b'kept'
            digest = tree(files)['sha256']
            store.save(pack(files), digest, inspect_source)
            base = {**first, 'source_id': digest}
            again = team_source_sync.ensure({**definition, 'name': 'Third', 'source': base})
            kept = store.files(again['source_id'])
            check.assertEqual(kept['knowledge/note.md'], b'kept')
            check.assertEqual(strict_json(kept['teams/team.json'])['team']['name'], 'Third')
    finally:
        app.close() if hasattr(app, 'close') else None


if __name__ == '__main__':
    unittest.main()

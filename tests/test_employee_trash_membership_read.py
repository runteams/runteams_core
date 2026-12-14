import unittest
from unittest.mock import Mock, patch

from runteams_core.employees import employee_directory as directory
from runteams_core.pipelines import source_pipeline_trash


class EmployeeTrashMembershipReadTests(unittest.TestCase):
    def test_unavailable_employee_history_respects_employee_and_team_trash(self):
        from runteams_core.employees import employee_references
        ref = {'schema': employee_references.SOURCE_SCHEMA, 'source_id': 'project', 'employee_source': 'entry'}
        session = {'kind': 'general', 'subject_type': 'employee', 'storage_scope': 'device',
                   'employee_error': True, 'owner_path': '/history',
                   'context': {'source_employee': ref, 'local_employee_package': {'reference': ref}}}
        entry = {'key': 'source:project:entry', 'source': {'reference': ref}, 'record': {'name': 'Alex'}}
        with (patch.object(employee_references, 'checked_reference', return_value=ref),
              patch.object(directory.device_data, 'identity', return_value={'cache_scope': 'device'}),
              patch.object(directory, 'current_store') as store,
              patch.object(directory, '_source_employee_trash_kind', side_effect=['employee', 'pipeline', None]),
              patch.object(directory, 'source_entries', return_value=[entry]) as read):
            self.assertIsNone(directory.history_display(session))
            self.assertIsNone(directory.history_display(session))
            read.assert_not_called()
            self.assertEqual(directory.history_display(session)['name'], 'Alex')
            read.assert_called_once_with(store.return_value, 'project', display_only=True)

    def test_scan_full_roster_only_for_possible_hidden_member(self):
        store = Mock()
        key = 'source:employee:entry'
        hidden = [{'source_id':'project','pipeline_source':'hidden.json'}]
        visible = 'source:project:live.json'
        removed = 'source:project:hidden.json'
        for group, other_active, expected in [(visible, False, None), (removed, True, None), (removed, False, 'pipeline')]:
            with self.subTest(group=group, other_active=other_active):
                def membership(store, source_id, hidden_paths):
                    self.assertEqual(hidden_paths, {'hidden.json'})
                    return {key: {group: {}}} if group == removed else {}
                with patch.object(directory, '_hidden_members_snapshot', None), \
                     patch.object(directory.Revisions, 'display_fingerprint', return_value='v1'), \
                     patch.object(directory.source_employee_trash, 'hidden_keys', return_value=set()), \
                     patch.object(source_pipeline_trash, 'hidden_source_references', return_value=hidden), \
                     patch.object(directory, '_hidden_team_members', side_effect=membership), \
                     patch.object(directory, 'local_entries', return_value=[{'key': key, 'trashed': not other_active}]) as scan:
                    self.assertEqual(directory._source_employee_trash_kind(store, key), expected)
                    self.assertEqual(scan.call_count, int(group == removed))

    def test_membership_snapshot_tracks_source_files_selected_teams_and_scope(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from runteams_core.authoring.source.creator_local_source import LocalSources
        from tests.test_employee_pipeline_groups import member, save_project

        with TemporaryDirectory() as temp:
            check = Mock()
            store = LocalSources(Path(temp).resolve() / 'sources', check)
            source = save_project(store, 'example', [('first', 'First', '👤'), ('second', 'Second', '👤')],
                                  [('one', 'One', [member('first')]), ('two', 'Two', [member('second')])])
            one = {source: {'pipelines/one.json'}}
            two = {source: {'pipelines/two.json'}}
            key = lambda employee: f'source:{source}:employees/{employee}.json'
            with patch.object(directory, '_hidden_members_snapshot', None), \
                 patch.object(directory, '_hidden_team_members', wraps=directory._hidden_team_members) as scan:
                self.assertEqual(directory._hidden_team_member_keys(store, one), {key('first')})
                self.assertEqual(directory._hidden_team_member_keys(store, one), {key('first')})
                self.assertEqual(scan.call_count, 1)
                self.assertEqual(directory._hidden_team_member_keys(store, two), {key('second')})
                self.assertEqual(scan.call_count, 2)
                check.side_effect = PermissionError('library changed')
                with self.assertRaises(PermissionError):
                    directory._hidden_team_member_keys(store, two)
                check.side_effect = None
                # A restored or corrupted archive at the same head must be read again.
                (store.root / source / 'source.zip').write_bytes(b'invalid')
                with self.assertRaises(ValueError):
                    directory._hidden_team_member_keys(store, two)
                self.assertEqual(scan.call_count, 3)

    def test_history_display_follows_the_employee_trash_state(self):
        from runteams_core.employees.employee_references import source_reference

        source, path = 'a' * 64, 'employees/main.json'
        scope = {'storage_kind': 'local', 'library_id': 'library', 'cache_scope': 'local'}
        identity = patch.object(directory.device_data, 'identity', return_value=scope)
        identity.start()
        self.addCleanup(identity.stop)
        reference = source_reference(source, path)
        key = directory.source_links.source_key(source, path)
        session = {'kind': 'general', 'subject_type': 'employee', 'storage_scope': 'device', 'owner_path': '/employees/x',
                   'employee_error': 'unavailable',
                   'context': {'source_employee': reference, 'local_employee_package': {'reference': reference}}}
        entry = {'key': key, 'source': {'reference': reference}, 'record': {'name': 'Editor', 'avatar': '👤'}}
        for kind in (None, 'employee', 'pipeline'):
            with self.subTest(trash=kind), \
                 patch.object(directory, 'current_store'), \
                 patch.object(directory, 'source_entries', return_value=[entry]), \
                 patch.object(directory, '_source_employee_trash_kind', return_value=kind):
                display = directory.history_display(session)
            if kind:
                self.assertIsNone(display)
            else:
                self.assertEqual(display, {'reference': reference, 'owner_path': '/employees/x',
                                           'name': 'Editor', 'avatar': '👤'})

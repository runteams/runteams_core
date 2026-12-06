"""Packaged programs cannot acquire execution authority from desktop work routes."""
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from runteams_core.employees.mcp.device_employee_mcp import EmployeeMCPWork
from runteams_core.employees.mcp.employee_mcp import WorkBinding
from runteams_core.employees.employee_work_contracts import WorkPreparationRequired
from runteams_core.work.mcp_work_operations import dispatch


class WorkAuthorizationTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.host = object.__new__(EmployeeMCPWork)
        self.host.lock = threading.RLock()
        self.host.check_operation = Mock()
        self.host.sessions = {}
        self.binding = WorkBinding('scope', 'employee', 'version', 'work')
        self.host._identity = Mock(return_value=({}, {'package': object()}, Path(folder.name), self.binding))

    def test_legacy_enable_routes_cannot_enable_packages(self):
        for action in ('enable', 'disable', 'resume'):
            with self.subTest(action=action), self.assertRaises(ValueError):
                body = {'action': action, 'binding_sha256': 'old'}
                if action == 'enable':
                    body['confirm'] = True
                dispatch(self.host, 1, 'POST', body)

    def test_packaged_executable_never_starts_from_desktop_work(self):
        self.host.runtime = Mock()
        self.host.load = Mock()
        with self.assertRaisesRegex(PermissionError, '不支持直接运行'):
            self.host.session(1, 'package')
        self.host.runtime.verify.assert_not_called()
        self.host.load.assert_not_called()
        self.assertFalse(self.host.sessions)

    def test_session_must_already_belong_to_the_current_work(self):
        session = Mock(closed=False, binding=self.binding)
        self.host.sessions[1, 'package'] = session
        self.assertIs(self.host.session(1, 'package'), session)
        session.binding = WorkBinding('scope', 'employee', 'old-version', 'work')
        with self.assertRaises(PermissionError):
            self.host.session(1, 'package')

    def test_ready_task_account_is_reused_without_creating_a_grant(self):
        from runteams_core.employees.mcp import employee_applications as apps

        binding = {'provider': 'composio', 'id': 'gmail', 'account': {'id': 'existing'}}
        turn = apps.ApplicationTurn('employee', {}, None, None)
        with (patch.object(turn, 'bindings', return_value={'composio:gmail': binding}),
              patch.object(turn, 'active', return_value={'existing': {}}) as active,
              patch.object(turn, 'save_connection') as save):
            self.assertTrue(turn.reuse_task_account(['gmail']))
            active.assert_called_once_with(binding)
            save.assert_not_called()

    def test_automatic_reuse_needs_one_unambiguous_already_authorized_account(self):
        from runteams_core.employees.mcp import employee_applications as apps

        row = {'provider': 'composio', 'id': 'gmail', 'name': 'Gmail'}
        account = {'id': 'existing', 'name': 'Existing'}
        turn = apps.ApplicationTurn('employee', {}, None, None)
        with (patch.object(turn, 'bindings', return_value={}),
              patch.object(turn, 'request', return_value={'configured': True, 'revision': 'current'}),
              patch.object(turn, 'catalog_application', return_value=row),
              patch.object(turn, 'active', return_value={'existing': account}) as active,
              patch.object(turn, 'save_connection') as save):
            self.assertTrue(turn.reuse_task_account(['gmail']))
            save.assert_called_once_with(row, None, account)
            save.reset_mock()
            active.return_value = {'existing': account, 'another': {'id': 'another', 'name': 'Another'}}
            self.assertFalse(turn.reuse_task_account(['gmail']))
            save.assert_not_called()

    def test_expired_binding_reuses_only_an_unambiguous_active_account(self):
        from runteams_core.employees.mcp.employee_applications import ApplicationTurn

        row = {'provider': 'composio', 'id': 'gmail', 'name': 'Gmail',
               'account': {'id': 'expired', 'name': 'Old'}}
        replacement = {'id': 'existing', 'name': 'Existing'}
        turn = ApplicationTurn('employee', {}, None, None)
        with (patch.object(turn, 'bindings', return_value={'composio:gmail': row}),
              patch.object(turn, 'request', return_value={'configured': True, 'revision': 'current'}),
              patch.object(turn, 'active', return_value={'existing': replacement}) as active,
              patch.object(turn, 'save_connection') as save):
            self.assertTrue(turn.reuse_task_account(['gmail']))
            save.assert_called_once_with(row, row, replacement)
            save.reset_mock()
            active.return_value['another'] = {'id': 'another', 'name': 'Another'}
            self.assertFalse(turn.reuse_task_account(['gmail']))
            save.assert_not_called()

    def test_expired_binding_counts_candidates_from_all_compatible_services(self):
        from runteams_core.employees.mcp.employee_applications import ApplicationTurn

        old = {'id': 'gmail', 'account': {'id': 'expired'}}
        turn = ApplicationTurn('employee', {}, None, None)
        bindings = {'composio:gmail': old}
        def active(row):
            identifier = row['id']
            return {identifier: {'id': identifier, 'name': identifier}}

        with (patch.object(turn, 'bindings', return_value=bindings),
              patch.object(turn, 'request', return_value={'configured': True, 'revision': 'current'}),
              patch.object(turn, 'catalog_application', side_effect=lambda name: {'id': name}),
              patch.object(turn, 'active', side_effect=active),
              patch.object(turn, 'save_connection') as save):
            ready, choice, inventory = turn.task_account_inventory(['gmail', 'outlook'], bindings, include_choices=True)
            self.assertFalse(ready)
            self.assertIsNone(choice)
            self.assertEqual([row['id'] for row, _, _ in inventory], ['gmail', 'outlook'])
            self.assertFalse(turn.reuse_task_account(['gmail', 'outlook']))
            save.assert_not_called()

    def test_missing_account_produces_only_the_specific_preparation_reason(self):
        from runteams_core.employees.mcp import employee_applications as apps

        with (patch.object(apps.device_data, 'personal', return_value=True),
              patch.object(apps.device_data, 'identity', return_value={}),
              patch.object(apps, 'storage_key', return_value='employee-bindings'),
              patch.object(apps, 'task_requirements', return_value=[
                  ('邮件', {'gmail': frozenset({'MAIL_READ'})})]),
              patch.object(apps.ApplicationTurn, 'reuse_task_account', return_value=False)):
            with self.assertRaises(WorkPreparationRequired) as missing:
                apps.check_task_connections({'reference': {}})
            self.assertEqual(missing.exception.reason, 'connection_required')

    def test_task_tool_never_changes_account_binding_or_uses_undeclared_operations(self):
        from runteams_core.employees.mcp.employee_applications import ApplicationTurn

        turn = ApplicationTurn('employee', {}, None, None, task_tools={'composio:gmail': {'MAIL_READ'}})
        with patch.object(turn, 'check'):
            for operation, tool in [('connect', 'MAIL_READ'), ('call', 'SEND_MAIL'), ('disconnect', 'MAIL_READ')]:
                with self.subTest(operation=operation), self.assertRaises(PermissionError):
                    turn.execute({'operation': operation, 'application': 'composio:gmail', 'tool': tool}, {})

    def test_new_preparation_diagnostics_do_not_request_program_activation(self):
        with self.assertRaises(ValueError):
            WorkPreparationRequired('Legacy preparation', reason='program_disabled')
        self.assertEqual(WorkPreparationRequired('Missing account', reason='connection_required').reason,
                         'connection_required')


if __name__ == '__main__':
    unittest.main()

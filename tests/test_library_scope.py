"""Every consumer of the open library scope works against the real application."""
from http.client import HTTPConnection
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from runteams_core.application.http.local_http import LocalServer
from runteams_core.application.local_application import LocalApplication
from runteams_core.storage import local_database


class LibraryScopeTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        library = Path(directory.name) / 'library'
        database = patch.object(local_database, 'DB_PATH', str(library / 'runteams.db'))
        database.start()
        self.addCleanup(database.stop)
        self.app = LocalApplication(library)
        self.addCleanup(self.app.close)

    def test_signed_in_window_reads_its_library(self):
        server = LocalServer(self.app, 0)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        connection = HTTPConnection('127.0.0.1', server.server_port, timeout=30)
        cookie = {'Cookie': server.cookie_name + '=' + server.browser_token}

        def get(path, headers):
            connection.request('GET', path, headers=headers)
            response = connection.getresponse()
            return response.status, json.loads(response.read())
        try:
            status, library = get('/api/library', cookie)
            self.assertEqual(status, 200, library)
            scope = {**cookie, 'X-RunTeams-Library': library['library_id'],
                     'X-RunTeams-Library-Generation': library['generation']}
            for path in ('/api/settings', '/api/chats?device=1'):
                status, value = get(path, scope)
                self.assertEqual(status, 200, (path, value))
            status, value = get('/api/settings', {**scope, 'X-RunTeams-Library-Generation': 'stale'})
            self.assertEqual((status, value), (403, {'error': 'library_scope_changed'}))
        finally:
            connection.close()
            server.shutdown()
            thread.join(5)
            server.server_close()

    def test_work_view_registers_in_the_open_library(self):
        reply = self.app.runtime.browser_work({'action': 'register'}, 'http://127.0.0.1:8000')
        self.assertTrue(reply['client'])

    def test_phone_connection_belongs_to_the_open_library(self):
        self.assertFalse(self.app.mobile_device.path.exists())
        with patch('runteams_core.work.mobile_device.mobile_files.poll') as poll:
            self.app.mobile_device._poll_files(None, {}, self.app.runtime)
        access, check_scope = poll.call_args.args[2:]
        check_scope()
        with access() as core:
            self.assertIsNotNone(core)

    def test_source_build_keeps_the_library_open_until_it_finishes(self):
        from runteams_core.authoring.compilation import creator_local_build
        from runteams_core.authoring.source.local_creator_sources import retain_build

        finished = threading.Event()

        def lock(_builds):
            if not finished.is_set():
                raise BlockingIOError
            import os
            return os.open(os.devnull, os.O_RDONLY)
        runtime = self.app.runtime
        with patch.object(creator_local_build, 'LocalBuilds', return_value=SimpleNamespace(lock=lambda: lock(None))):
            retain_build(runtime, None, 'source', 'operation')
            thread = runtime.source_builds['source', 'operation']['thread']
            try:
                self.assertEqual(self.app._requests, 1)
            finally:
                finished.set()
                thread.join(5)
        self.assertEqual(self.app._requests, 0)
        self.assertFalse(runtime.source_builds)


if __name__ == '__main__':
    unittest.main()

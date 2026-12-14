"""A current device database passes the check that every backup ends with."""
import sqlite3
import unittest

from runteams_core.storage import device_data
from runteams_core.storage.backups.device_runtime_backup import verify


class DeviceBackupVerificationTests(unittest.TestCase):
    def database(self, version):
        connection = sqlite3.connect(':memory:')
        self.addCleanup(connection.close)
        connection.executescript(device_data.schema())
        connection.execute('PRAGMA user_version=' + str(version))
        return connection

    def test_current_database_is_accepted(self):
        verify(self.database(device_data.SCHEMA_VERSION))

    def test_other_versions_are_refused(self):
        with self.assertRaisesRegex(ValueError, '版本不受支持'):
            verify(self.database(device_data.SCHEMA_VERSION - 1))


if __name__ == '__main__':
    unittest.main()

"""Windows volume and file IDs exceed SQLite's signed integers."""
import sqlite3
from types import SimpleNamespace
import unittest

from runteams_core.storage.product_store import local_file_identity


class LocalFileIdentityTests(unittest.TestCase):
    def test_ordinary_values_are_unchanged(self):
        self.assertEqual(local_file_identity(SimpleNamespace(st_dev=7, st_ino=2**63 - 1)), (7, 2**63 - 1))

    def test_large_values_are_stable_distinct_and_storable(self):
        values = [local_file_identity(SimpleNamespace(st_dev=2**64 - 1, st_ino=inode))
                  for inode in (2**63, 2**63 + 1, 2**100)]
        self.assertEqual(len(set(values)), 3)
        self.assertEqual(values[0], local_file_identity(SimpleNamespace(st_dev=2**64 - 1, st_ino=2**63)))
        connection = sqlite3.connect(':memory:')
        self.addCleanup(connection.close)
        for value in values:
            self.assertEqual(connection.execute('SELECT ?,?', value).fetchone(), value)


if __name__ == '__main__':
    unittest.main()

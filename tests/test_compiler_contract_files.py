"""Exported compiler sources must travel with every contract file they read."""
from pathlib import Path
import re
import unittest

from runteams_core.devtools.prepare_creator_semantics import platform_sources
from runteams_core.devtools.python_sources import COMPILER_CONTRACTS, developer_sources

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = re.compile(r"""['"]contracts['"]?\s*/\s*['"]?([\w.-]+\.json)['"]""")

# Read only when the application verifies its own bundled Python, never by author commands.
APPLICATION_ONLY = {'agent-python.lock.json'}


def contracts_read_by(sources):
    return {name for body in sources for name in CONTRACT.findall(body)} - APPLICATION_ONLY


class CompilerContractFileTests(unittest.TestCase):
    def test_validation_bundle_contains_the_contracts_its_sources_read(self):
        files = platform_sources()
        read = contracts_read_by(body.decode() for name, body in files.items() if name.endswith('.py'))
        self.assertIn('asset-interfaces.json', read)
        self.assertEqual({name for name in read if 'contracts/' + name not in files}, set())

    def test_developer_kit_lists_the_contracts_its_sources_read(self):
        read = contracts_read_by((ROOT / name).read_text(encoding='utf-8') for name in developer_sources(ROOT))
        self.assertIn('asset-interfaces.json', read)
        self.assertEqual(read - set(COMPILER_CONTRACTS), set())


if __name__ == '__main__':
    unittest.main()

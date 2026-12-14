"""The macOS installer copies only the packages its contract names."""
import json
from pathlib import Path
import unittest

from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

ROOT = Path(__file__).resolve().parents[1]


class DesktopDependencyTests(unittest.TestCase):
    def test_installer_contains_every_macos_runtime_requirement(self):
        contract = json.loads((ROOT / 'contracts/community-build.json').read_text(encoding='utf-8'))
        packaged = {canonicalize_name(distribution) for distribution, _ in contract['python_packages']}
        lines = (ROOT / 'requirements/runtime.txt').read_text(encoding='utf-8').splitlines()
        required = [Requirement(line) for line in lines if line.strip() and not line.startswith('#')]
        needed = {canonicalize_name(item.name) for item in required
                  if item.marker is None or item.marker.evaluate({'sys_platform': 'darwin'})}
        self.assertEqual(needed - packaged, set())


if __name__ == '__main__':
    unittest.main()

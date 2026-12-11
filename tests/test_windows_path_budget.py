import ntpath
import tempfile
import unittest
from pathlib import Path

from runteams_core.agents.environment.agent_python import environment_parent
from runteams_core.employees.employee_workspaces import WORKSPACES, skill_root
from runteams_core.foundation.regular_files import storage_path

# A default Windows install with a 20 character user name, community edition included.
LIBRARY = ntpath.join('C:\\Users', 'u' * 20, 'AppData\\Roaming\\RunTeams.ai\\community\\device-data', 'a' * 64)
MAX_PATH = 260


class WindowsPathBudgetTests(unittest.TestCase):
    def installed_length(self, library, path, inside):
        relative = Path(path).relative_to(storage_path(library))
        return len(ntpath.join(LIBRARY, *relative.parts, inside))

    def test_packaged_skill_scripts_fit(self):
        with tempfile.TemporaryDirectory() as directory:
            library = Path(directory)
            workspace = library / WORKSPACES / '9377ec27-020b-4a82-8ef2-b2b6b22a3695'
            root = skill_root(workspace, 'd' * 64)
            self.assertTrue(root.is_dir())
            self.assertLess(self.installed_length(library, root, 'reach-collect\\scripts\\agent_reach_bundle.zip'), MAX_PATH)
            self.assertEqual(root, skill_root(workspace, 'd' * 64))
            self.assertNotEqual(root, skill_root(workspace, 'e' * 64))

    def test_task_environment_leaves_room_for_packages(self):
        with tempfile.TemporaryDirectory() as directory:
            library = Path(directory)
            parent = storage_path(environment_parent(library / 'work-environments', 'f' * 64))
            inside = ntpath.join('c' * 12, 'Lib\\site-packages', 'p' * 60)
            self.assertLess(self.installed_length(library, parent, inside), MAX_PATH)


if __name__ == '__main__':
    unittest.main()

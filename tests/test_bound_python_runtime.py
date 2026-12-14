"""A bound interpreter must be tied to the runtime library it actually loads."""
import sys
import unittest

from runteams_core.agents.environment.agent_python import _inspect, _runtime_files


class BoundPythonRuntimeTests(unittest.TestCase):
    @unittest.skipUnless(sys.platform == 'win32', 'sysconfig names the library on other systems')
    def test_windows_runtime_library_is_recorded(self):
        info = _inspect(sys.executable, sys.base_prefix, {'executable': sys.executable}, [])
        self.assertEqual([item['origin'].rsplit('\\', 1)[-1] for item in _runtime_files(info)],
                         ['python%d%d.dll' % sys.version_info[:2]])


if __name__ == '__main__':
    unittest.main()

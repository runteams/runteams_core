import io
import zipfile

import unittest

from runteams_core.authoring.compilation.creator_portability import check_portability
from runteams_core.authoring.creator_contracts import CreatorContractError

EMPLOYEES = {'e.json': {'soul_file': 'soul.md', 'skill_dirs': ['skills/a']}}


def _files(skill, extra=None):
    base = {'soul.md': b'ok', 'skills/a/SKILL.md': skill.encode()}
    if extra:
        base.update(extra)
    return base


def _zip_bytes(entries):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return buf.getvalue()


class CreatorPortabilityTests(unittest.TestCase):
    def test_host_bound_skill_is_rejected(self):
        for text in (
            '运行 /Users/mac/x/.venv/bin/agent-reach read',
            '使用本机已安装的 agent-reach CLI',
            '先 pip install agent-reach',
            '用 `which ffmpeg` 定位',
            '/opt/homebrew/bin/ffmpeg',
        ):
            with self.subTest(text=text), self.assertRaises(CreatorContractError) as error:
                check_portability(_files(text), EMPLOYEES)
            self.assertEqual(error.exception.code, 'non_portable_asset')


    def test_self_contained_skill_passes(self):
        check_portability(_files('调用内置脚本 scripts/reach.py 检索。'), EMPLOYEES)


    def test_native_binary_in_skill_or_zip_is_rejected(self):
        with self.assertRaises(CreatorContractError) as error:
            check_portability(_files('ok', {'skills/a/scripts/_brotli.cpython-312-darwin.so': b'\x7fELF'}), EMPLOYEES)
        self.assertEqual(error.exception.code, 'non_portable_asset')
        self.assertIn('platform_native_binary', str(error.exception))

        bundle = _zip_bytes({'yaml/_yaml.cpython-312-darwin.so': b'\x00'})
        with self.assertRaises(CreatorContractError) as error:
            check_portability(_files('ok', {'skills/a/scripts/bundle.zip': bundle}), EMPLOYEES)
        self.assertEqual(error.exception.code, 'non_portable_asset')
        self.assertIn('platform_native_binary', str(error.exception))


    def test_missing_windows_conditional_dependency_in_bundle_is_rejected(self):
        code = b'import sys\nif sys.platform == "win32":\n    import win32_setctime\n'
        bad_bundle = _zip_bytes({'loguru/_ctime.py': code})
        with self.assertRaises(CreatorContractError) as error:
            check_portability(_files('ok', {'skills/a/scripts/bundle.zip': bad_bundle}), EMPLOYEES)
        self.assertEqual(error.exception.code, 'non_portable_asset')
        self.assertIn('missing_platform_dependency', str(error.exception))
        self.assertIn('win32_setctime', str(error.exception))

        good_bundle = _zip_bytes({
            'loguru/_ctime.py': code,
            'win32_setctime/__init__.py': b'def setctime(*a): pass\n',
        })
        check_portability(_files('ok', {'skills/a/scripts/bundle.zip': good_bundle}), EMPLOYEES)

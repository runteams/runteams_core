"""Fast offline checks. No network, system media tools or executable fixtures."""
import gzip
from hashlib import sha256
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from runteams_core.agents.environment import agent_environment, native_tools
from runteams_core.assets import native_tools as catalog


def identity(data):
    return len(data), sha256(data).hexdigest()


class NativeToolsTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root = Path(root.name)
        self.pin = 'ffmpeg@b6.1.1'
        self.body = b'fixture bytes, never executed'
        self.raw = gzip.compress(self.body, mtime=0)
        self.key = catalog.path(self.pin, 'darwin-arm64')
        self.files = {self.key: self.raw}
        self.enterContext(patch.object(native_tools.device_data, 'root', return_value=self.root))
        self.enterContext(patch.object(native_tools, 'platform_key', return_value='darwin-arm64'))
        self.enterContext(patch.dict(catalog.PAYLOADS, {
            self.pin: {'darwin-arm64': (identity(self.raw), identity(self.body))}}))

    def resolve(self):
        return native_tools.resolve([([self.pin], lambda: self.files)])

    def test_cache_repair_scope_and_verified_reuse(self):
        paths = self.resolve()
        target = Path(paths['ffmpeg'])
        self.assertEqual(target.read_bytes(), self.body)
        self.assertEqual(native_tools.resolve([([self.pin], lambda: self.fail('cache miss'))]), paths)
        target.write_bytes(b'x' * len(self.body))
        self.assertEqual(self.resolve(), paths)
        self.assertEqual(target.read_bytes(), self.body)
        env = {'PATH': '/system'}
        snapshot = {'python': {}, 'native_tools': paths}
        bound = agent_environment.execution_env(env, self.root, snapshot)
        self.assertEqual(bound['PATH'].split(os.pathsep)[0], str(target.parent))
        self.assertEqual(bound['FFMPEG_PATH'], str(target))
        self.assertEqual(agent_environment.execution_env(env, self.root, {'python': {}}), env)
        (target.parent / 'unexpected').write_bytes(b'')
        with self.assertRaises(ValueError):
            self.resolve()

    def test_invalid_or_missing_payload_and_platform(self):
        for data in ({}, {self.key: self.raw[:-1] + b'x'}):
            self.files = data
            with self.assertRaises(ValueError):
                catalog.validate_bundle({'native_tools': [self.pin]}, data)
            with self.assertRaises(ValueError):
                self.resolve()
        with patch.object(native_tools, 'platform_key', return_value='unsupported'):
            with self.assertRaises(ValueError):
                self.resolve()
        self.assertFalse(any(self.root.rglob('ffmpeg')))

    def test_bad_installed_digest_never_published(self):
        catalog.PAYLOADS[self.pin]['darwin-arm64'] = identity(self.raw), identity(b'x' * len(self.body))
        with self.assertRaises(ValueError):
            self.resolve()
        self.assertFalse(any(self.root.rglob('ffmpeg')))

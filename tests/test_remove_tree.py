"""Application-owned trees stay removable when files are sealed or deeply nested."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from runteams_core.assets import local_assets
from runteams_core.foundation.regular_files import remove_tree, storage_path


class RemoveTreeTests(unittest.TestCase):
    def test_sealed_and_long_paths_are_removed(self):
        with TemporaryDirectory() as directory:
            root = Path(directory) / 'tree'
            nested = storage_path(root).joinpath(*['segment-' + 'x' * 60] * 5)
            nested.mkdir(parents=True)
            sealed = nested / 'sealed.json'
            sealed.write_text('{}')
            sealed.chmod(0o400)
            remove_tree(root)
            self.assertFalse(root.exists())

    def test_missing_tree_is_reported_unless_cleanup_is_best_effort(self):
        with TemporaryDirectory() as directory:
            missing = Path(directory) / 'missing'
            with self.assertRaises(FileNotFoundError):
                remove_tree(missing)
            remove_tree(missing, ignore_errors=True)

    def test_excluded_content_that_cannot_be_removed_blocks_the_mount(self):
        with TemporaryDirectory() as directory:
            (Path(directory) / '.env').write_text('SECRET=1')
            with patch.object(Path, 'unlink', side_effect=PermissionError('busy')):
                with self.assertRaises(local_assets.AssetError):
                    local_assets._prune_excludes(directory, ['.env'])


if __name__ == '__main__':
    unittest.main()

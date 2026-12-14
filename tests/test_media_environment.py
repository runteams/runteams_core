"""Old skill metadata must not trigger desktop environment checks."""
import unittest
from runteams_core.assets.skills.skill_metadata import frontmatter
from runteams_core.assets.asset_interfaces import skill_needs


class MediaMetadataTests(unittest.TestCase):
    def test_legacy_skill_metadata_is_inert(self):
        markdown = '---\nname: media\ndescription: Media\nmetadata:\n  runteams-environment: ffmpeg ffprobe\n---\n'
        self.assertEqual(frontmatter(markdown)['name'], 'media')
        self.assertFalse(skill_needs({}))

import base64
import hashlib
import io
import json
import sqlite3
import tempfile
import unittest
from contextlib import contextmanager
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from runteams_core.authoring.creator_contracts import tree
from runteams_core.authoring.source.creator_source_archive import display_files, pack
from runteams_core.employees import employee_avatars
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import pipeline_references
from runteams_core.work.mobile_avatars import MobileAvatars, THUMBNAIL_LIMIT, thumbnail


class MobileAvatarTests(unittest.TestCase):
    def test_presets_use_ids_and_custom_images_are_scoped_to_the_task(self):
        svg = b'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="blue"/></svg>'
        sha = hashlib.sha256(svg).hexdigest()
        frozen = {
            'employee': {'avatar': 'preset:colleague:colleague-001'},
            'pipeline_work': {'position_key': 'work', 'asset': {
                'avatar': 'assets/team.svg',
                'avatar_file': {'sha256': sha, 'content_base64': base64.b64encode(svg).decode('ascii')},
            }},
        }
        with sqlite3.connect(':memory:') as db:
            db.row_factory = sqlite3.Row
            db.executescript('CREATE TABLE tasks(id, trashed_at); CREATE TABLE workflow_runs(id, task_id, snapshot_json, cursor_key);')
            db.execute('INSERT INTO tasks VALUES (1, NULL), (2, ?)', ('deleted',))
            for workflow, task in ((41, 1), (42, 2)):
                db.execute('INSERT INTO workflow_runs VALUES (?, ?, ?, ?)', (workflow, task, json.dumps(frozen), 'work'))
            avatars = MobileAvatars()
            self.assertEqual(avatars.references(frozen, 'work'), {
                'pipeline_avatar': {'digest': sha},
                'employee_avatar': {'preset': 'colleague:colleague-001'},
            })
            self.assertNotIn('employee_avatar', avatars.references(frozen, 'review'))
            result = avatars.read(db, 41, sha)['avatar']
            body = base64.b64decode(result['image'], validate=True)
            self.assertEqual(result['digest'], sha)
            self.assertLessEqual(len(body), THUMBNAIL_LIMIT)
            with Image.open(io.BytesIO(body)) as image:
                self.assertEqual(image.format, 'WEBP')
                self.assertEqual(max(image.size), 128)
                self.assertGreater(image.getpixel((40, 40))[2], 220)
            for workflow, digest in ((41, '0' * 64), (42, sha), (777, sha), (41, '../avatar.svg')):
                with self.assertRaises(ContractError):
                    avatars.read(db, workflow, digest)

    def test_compiled_presets_remain_package_ids(self):
        path, svg = employee_avatars.prepare_picture('preset:colleague:colleague-001')
        frozen = {'pipeline_work': {'asset': {'avatar': path,
                  'avatar_file': employee_avatars.attachment(path, {path: svg})}}}
        self.assertEqual(MobileAvatars().references(frozen, None), {
            'pipeline_avatar': {'preset': 'colleague:colleague-001'},
        })

    def test_raster_thumbnail_is_bounded(self):
        image = Image.effect_noise((900, 450), 85).convert('RGB')
        file = io.BytesIO()
        image.save(file, 'JPEG')
        data = thumbnail(file.getvalue(), 'image/jpeg')
        self.assertLessEqual(len(data), THUMBNAIL_LIMIT)
        with Image.open(io.BytesIO(data)) as reduced:
            self.assertEqual(reduced.size, (128, 64))

    def test_latest_pipeline_avatar_replaces_frozen_avatar_without_a_new_task(self):
        path = 'pipelines/team.json'
        files = {'project.json': json.dumps({'entrypoints': {'pipelines': [path]}}).encode(),
                 path: b'{"avatar":"preset:pipeline:default"}'}
        directory = self.enterContext(tempfile.TemporaryDirectory())
        archive = Path(directory) / 'source.zip'

        class Revisions:
            @contextmanager
            def current_snapshot(self, *, display_only):
                assert display_only
                archive.write_bytes(pack(files))
                with display_files(archive, tree(files)) as reader:
                    yield 'latest', reader

        frozen = {'pipeline_work': {
            'reference': {'schema': pipeline_references.REFERENCE, 'pipeline_source': path},
            'asset': {'avatar': 'preset:pipeline:flow'},
        }}
        with patch('runteams_core.pipelines.source_pipeline_work.source', return_value=Revisions()):
            self.assertEqual(MobileAvatars().references(frozen, None)['pipeline_avatar'],
                             {'preset': 'pipeline:default'})
            image = io.BytesIO()
            Image.new('RGB', (48, 48), 'green').save(image, 'JPEG')
            files['assets/team.jpg'] = image.getvalue()
            files[path] = b'{"avatar":"assets/team.jpg"}'
            self.assertEqual(MobileAvatars().references(frozen, None)['pipeline_avatar'],
                             {'digest': hashlib.sha256(image.getvalue()).hexdigest()})

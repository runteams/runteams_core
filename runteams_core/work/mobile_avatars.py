"""Read avatar references and thumbnails for the paired task feed."""
import base64
import hashlib
import io
import json
import re
from functools import lru_cache

from runteams_core.authoring.creator_contracts import strict_json
from runteams_core.employees import employee_avatars, employee_references
from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.resources import root as resource_root
from runteams_core.pipelines import pipeline_avatars, pipeline_references


THUMBNAIL_SIZE = 128
THUMBNAIL_LIMIT = 32 * 1024
UPLOAD_LIMIT = 5 * 1024 * 1024
SHA256 = re.compile(r'[0-9a-f]{64}')
UPLOAD = re.compile(r'upload:([0-9a-f]{64})\.webp')
UNAVAILABLE = (ValueError, KeyError, TypeError, OSError)


def thumbnail(body, media):
    from PIL import Image, ImageOps

    if media == 'image/svg+xml':
        import pyvips
        try:
            source = pyvips.Image.svgload_buffer(body, access='sequential', fail_on='warning')
            scale = THUMBNAIL_SIZE / max(source.width, source.height)
            body = pyvips.Image.svgload_buffer(body, scale=scale, access='sequential', fail_on='warning').pngsave_buffer()
        except pyvips.Error as error:
            raise ContractError('这张头像无法生成手机缩略图。') from error
    with Image.open(io.BytesIO(body)) as source:
        picture = ImageOps.exif_transpose(source).convert('RGBA')
        picture.thumbnail((THUMBNAIL_SIZE, THUMBNAIL_SIZE), Image.Resampling.LANCZOS)
        output = io.BytesIO()
        picture.save(output, 'WEBP', quality=82, method=4)
    data = output.getvalue()
    if len(data) > THUMBNAIL_LIMIT:
        raise ContractError('这张头像无法生成手机缩略图。')
    return data


@lru_cache(maxsize=1)
def _preset_digests():
    images = resource_root() / 'web' / 'worker-avatars'
    catalogs = (('colleague', employee_avatars.PRESETS), ('pipeline', pipeline_avatars.PRESET_IDS))
    return {hashlib.sha256((images / group / (key + '.svg')).read_bytes()).hexdigest(): f'{group}:{key}'
            for group, keys in catalogs for key in keys}


def _descriptor(picture):
    if not picture:
        return None
    reference, attachment = picture
    if not isinstance(reference, str):
        return None
    preset = employee_avatars.canonical_preset(reference)
    if preset:
        return {'preset': preset.removeprefix('preset:')}
    if pipeline_avatars.preset_src(reference):
        return {'preset': reference.removeprefix('preset:')}
    upload = UPLOAD.fullmatch(reference)
    digest = upload[1] if upload else attachment.get('sha256') if isinstance(attachment, dict) else None
    if not isinstance(digest, str) or not SHA256.fullmatch(digest):
        return None
    if preset := _preset_digests().get(digest):
        return {'preset': preset}
    return {'digest': digest}


class MobileAvatars:
    """Resolve displayed identities once per snapshot; private bytes stay on the host."""

    def __init__(self, read_upload=None):
        self.read_upload = read_upload
        self.sources = {}
        self.packages = {}

    def _current_source(self, reference, kind):
        if not isinstance(reference, dict):
            return None
        schema = pipeline_references.REFERENCE if kind == 'pipeline' else employee_references.SOURCE_SCHEMA
        if reference.get('schema') != schema:
            return None
        cache_key = json.dumps(reference, sort_keys=True)
        if cache_key not in self.sources:
            self.sources[cache_key] = None
            try:
                if kind == 'pipeline':
                    from runteams_core.pipelines.source_pipeline_work import source
                    revisions = source(reference)
                else:
                    from runteams_core.employees.source_employee_runtime import source
                    _, revisions = source(reference)
                with revisions.current_snapshot(display_only=True) as (_, files):
                    project = strict_json(files.get('project.json', b'{}'))
                    entry = reference[f'{kind}_source']
                    entries = project['entrypoints']['pipelines' if kind == 'pipeline' else 'employees']
                    definition = files.get(entry) if entry in entries else None
                    if definition is not None:
                        identity = strict_json(definition)
                        if kind == 'pipeline':
                            fields = pipeline_avatars.source_fields(identity, files)
                            self.sources[cache_key] = (fields.get('avatar', pipeline_avatars.DEFAULT_PRESET), fields.get('avatar_file'))
                        else:
                            avatar = identity['avatar']
                            self.sources[cache_key] = avatar, employee_avatars.attachment(avatar, files)
            except UNAVAILABLE:
                pass
        return self.sources[cache_key]

    def _employee(self, frozen, flow, position):
        if flow and flow.get('position_key') != position:
            return None
        if current := self._current_source(frozen.get('employee_reference'), 'employee'):
            return current
        employee = frozen.get('employee') or {}
        avatar = employee.get('avatar')
        if not isinstance(avatar, str) or not avatar:
            return None
        if not employee_avatars.bundled(avatar):
            return avatar, None
        package = frozen.get('package')
        if not isinstance(package, dict):
            return None
        key = json.dumps(package, sort_keys=True)
        if key not in self.packages:
            from runteams_core.employees.employee_context import current
            self.packages[key] = None
            try:
                asset = current().package_asset(package)
                if asset['employee']['avatar'] == avatar:
                    self.packages[key] = (avatar, asset.get('avatar_file'))
            except UNAVAILABLE:
                pass
        return self.packages[key]

    def pictures(self, frozen, position):
        flow = frozen.get('pipeline_work') or {}
        pipeline = None
        if flow:
            asset = flow.get('asset') or {}
            pipeline = self._current_source(flow.get('reference'), 'pipeline') or (
                asset.get('avatar') or pipeline_avatars.DEFAULT_PRESET, asset.get('avatar_file'))
        return {'pipeline_avatar': pipeline, 'employee_avatar': self._employee(frozen, flow, position)}

    def references(self, frozen, position):
        return {key: ref for key, picture in self.pictures(frozen, position).items()
                if (ref := _descriptor(picture)) and (self.read_upload or not UPLOAD.fullmatch(picture[0]))}

    def read(self, connection, workflow, digest):
        if not isinstance(digest, str) or not SHA256.fullmatch(digest):
            raise ContractError('头像引用无效。')
        row = connection.execute(
            'SELECT w.snapshot_json, w.cursor_key FROM workflow_runs w JOIN tasks t ON t.id=w.task_id '
            'WHERE w.id=? AND t.trashed_at IS NULL', (workflow,),
        ).fetchone()
        if row:
            frozen = json.loads(row['snapshot_json'])
            for picture in self.pictures(frozen, row['cursor_key']).values():
                if _descriptor(picture) == {'digest': digest}:
                    reference, attachment = picture
                    try:
                        if UPLOAD.fullmatch(reference) and self.read_upload:
                            body = self.read_upload(reference)
                            media = employee_avatars.validate_image('avatar.webp', body, max_bytes=UPLOAD_LIMIT)
                        else:
                            url = employee_avatars.verify_attachment(reference, attachment)
                            header, encoded = url.split(',', 1)
                            media, body = header[5:].removesuffix(';base64'), base64.b64decode(encoded)
                        if hashlib.sha256(body).hexdigest() == digest:
                            data = thumbnail(body, media)
                            return {'ok': True, 'avatar': {'digest': digest, 'image': base64.b64encode(data).decode('ascii')}}
                    except UNAVAILABLE as error:
                        raise ContractError('暂时无法读取这张头像。') from error
        raise ContractError('头像已更新或不属于当前任务。')

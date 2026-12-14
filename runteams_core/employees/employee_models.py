"""One device model preference per employee, shared by conversations and team roles."""
from functools import lru_cache
import json

from runteams_core.authoring.creator_contracts import canonical, digest, strict_json
from runteams_core.employees import employee_references
from runteams_core.storage import device_data


def _key(reference):
    return 'employee-model-choice:' + digest(reference)


def legacy_key(pipeline, position, reference):
    return 'source-pipeline-runtime-choice:' + digest([pipeline, position, reference])


def chat_reference(kind, context):
    if kind != 'employee_design' or not context.get('creator_employee_source'):
        return None
    from runteams_core.authoring.creator_local_authoring import valid_context
    if (valid_context(context) and context.get('creator_authoring') is True
            and context.get('creator_local_scope') == device_data.identity().get('cache_scope')):
        return employee_references.source_reference(context['creator_local_source_id'], context['creator_employee_source'])
    return None


@lru_cache(maxsize=128)
def _legacy_keys(scope, source_id, fingerprint):
    """Resolve old hashed keys once per immutable source, in project/position order."""
    from runteams_core.authoring.source.creator_local_source import current_store
    from runteams_core.authoring.source.creator_source_revisions import Revisions

    revisions = Revisions(current_store(scope), source_id, display_only=True)
    with revisions.current_snapshot(display_only=True) as (_, files):
        return _index_positions(source_id, files)


def _index_positions(source_id, files):
    from runteams_core.pipelines import pipeline_references

    keys = {}
    for path in strict_json(files.get('project.json'))['entrypoints'].get('pipelines', []):
        pipeline = pipeline_references.reference(source_id, path)
        team = strict_json(files.get(path))
        members = {m['ref']: m['source'] for m in team['employees'] if 'source' in m}
        for position in team['pipeline']['positions']:
            employee = members.get(position.get('employee_ref'))
            if employee:
                ref = employee_references.source_reference(source_id, employee)
                keys.setdefault(employee, []).append(legacy_key(pipeline, position['key'], ref))
    return keys


def _old_choices(connection, reference):
    if not connection.execute("SELECT 1 FROM device_settings WHERE key GLOB 'source-pipeline-runtime-choice:*' LIMIT 1").fetchone():
        return ()
    from runteams_core.authoring.source.creator_local_source import current_store
    from runteams_core.authoring.source.creator_source_revisions import Revisions
    scope, source_id, employee = _owner(reference)
    try:
        fingerprint = Revisions.display_fingerprint(current_store(scope), source_id)
        return _legacy_keys(scope, source_id, fingerprint).get(employee, ())
    except (OSError, ValueError, KeyError):
        # A deleted or unavailable project must not prevent opening chat history.
        return ()


_CHAT_MATCH = """kind='employee_design' AND json_extract(context_json,'$.creator_local_scope')=?
                 AND json_extract(context_json,'$.creator_local_source_id')=?
                 AND json_extract(context_json,'$.creator_employee_source')=?"""


def _owner(reference):
    return device_data.identity()['cache_scope'], reference['source_id'], reference['employee_source']


def read(connection, reference, *, legacy_keys=()):
    row = connection.execute('SELECT value FROM device_settings WHERE key=?', (_key(reference),)).fetchone()
    if row:  # Explicit null means reset. Never revive old position choices.
        return json.loads(row[0])
    source = reference.get('schema') == employee_references.SOURCE_SCHEMA
    for old in _old_choices(connection, reference) if source else legacy_keys:
        row = connection.execute('SELECT value FROM device_settings WHERE key=?', (old,)).fetchone()
        if row:
            return json.loads(row[0])
    if not source:
        return None
    row = connection.execute('SELECT channel_id,model,reasoning_effort FROM chats WHERE ' + _CHAT_MATCH +
                             " AND channel_id IS NOT NULL AND model!='' ORDER BY updated_at DESC,id DESC LIMIT 1",
                             _owner(reference)).fetchone()
    if row:
        return {'channel_id': row[0], 'model': row[1], 'effort': row[2] or ''}
    return None


def selection(reference):
    with device_data.connect(readonly=True) as connection:
        return read(connection, reference)


def save(connection, reference, selection, *, default=None):
    connection.execute('INSERT INTO device_settings(key,value) VALUES(?,?) '
                       'ON CONFLICT(key) DO UPDATE SET value=excluded.value',
                       (_key(reference), canonical(selection).decode()))
    choice = selection or default
    if choice and reference.get('schema') == employee_references.SOURCE_SCHEMA:
        # Mirror into chat rows for the session list and the native turn runner.
        # Work packages and accepted runs keep their immutable runtime snapshot.
        connection.execute('UPDATE chats SET channel_id=?,model=?,reasoning_effort=? WHERE ' + _CHAT_MATCH,
                           (choice['channel_id'], choice['model'], choice['effort'], *_owner(reference)))

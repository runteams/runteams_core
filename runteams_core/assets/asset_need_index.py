"""Dependency projections for source drawers, publication previews and signed releases."""
import base64
from collections import OrderedDict
import hashlib
import json
import logging
from pathlib import PurePosixPath
import threading

from runteams_core.assets import asset_discovery as scan
from runteams_core.assets.asset_interfaces import complete_needs, skill_needs
from runteams_core.authoring.creator_contracts import digest

_VERSION = 'needs/2/'
_LOCK = threading.RLock()
# Never cache source text, tool arguments, or users' account bindings.
_HINTS = OrderedDict()
_SCRIPT = {'.py', '.sh', '.ps1', '.js', '.cjs', '.mjs', '.ts', '.rb', '.bash'}


def _index(source_id):
    if not source_id:
        return None
    from runteams_core.storage import device_data
    from runteams_core.pipelines.pipeline_choice_index import ChoiceIndex
    try:
        scope = device_data.identity()
        index = ChoiceIndex(device_data.root() / "creator-sources", scope, _VERSION + source_id)
        index.updated = dict(index.previous)
        return index
    except (OSError, ValueError, RuntimeError):
        return None  # Offline validation has no library.


def _hash(body):
    return hashlib.sha256(body).hexdigest()


def _fingerprint(employee, key, manifest):
    return digest([key, employee.get('name'), employee.get('soul'), employee.get('configuration'),
                   sorted((path, sha) for path, (sha, size) in manifest.items())])


def _analyze(kind, sha, read):
    key = kind, sha
    with _LOCK:
        if key in _HINTS:
            _HINTS.move_to_end(key)
            return _HINTS[key]
    body = read()
    if _hash(body) != sha:
        raise ValueError('技能内容与文件摘要不一致。')
    text = body[:256 * 1024].decode('utf-8', errors='ignore')
    analyzer = scan.script if kind == 'script' else scan.instructions
    rows = complete_needs(analyzer(text))
    with _LOCK:
        _HINTS[key] = rows
        if len(_HINTS) > 1024:
            _HINTS.popitem(last=False)
    return rows


def _hints(employee, manifest, read):
    soul = (employee.get('soul') or '').encode()
    rows = list(_analyze('text', _hash(soul), lambda: soul))
    budget = 2 * 1024 * 1024
    for path, (sha, size) in sorted(manifest.items()):
        if path == 'SKILL.md':
            kind = 'text'
        elif path == 'mcp/manifest.json':
            rows.append({'ref': 'tool:mcp'})
            continue
        elif (path.startswith(('scripts/', 'mcp/')) and
              not {'node_modules', 'tests', 'test', 'fixtures', 'examples'}.intersection(PurePosixPath(path).parts)
              and PurePosixPath(path).suffix.lower() in _SCRIPT):
            kind = 'script'
        else:
            continue
        if size > budget:
            continue
        budget -= size
        try:
            rows.extend(_analyze(kind, sha, lambda: read(path)))
        except OSError:
            # Retry transient archive I/O once. Do not cache a partial scan.
            rows.extend(_analyze(kind, sha, lambda: read(path)))
    return complete_needs(rows)


def _project(employee, key, manifest, read, extension, index):
    declared = skill_needs(extension)
    stamp = _fingerprint(employee, key, manifest)
    cached = index.updated.get(stamp) if index else None
    if cached is None:
        try:
            cached = _hints(employee, manifest, read)
        except (ValueError, OSError, TypeError, RecursionError):
            # Keep the verified rows. A subsequent read retries this version.
            logging.getLogger(__name__).warning('Could not inspect skill dependencies', exc_info=True)
            cached = []
        else:
            if index:
                index.updated[stamp] = cached
    explicit = {r['ref'] for r in declared}
    rows = declared + [r for r in scan.configured(employee, extension) if r['ref'] not in explicit]
    explicit.update(r['ref'] for r in rows)
    rows.extend(r for r in cached if r['ref'] not in explicit)
    if index:
        known = {r['ref'] for r in rows}
        rows.extend({'ref': ref, 'optional': True} for ref in index.updated.get('used:'+stamp, [])
                    if scan.public_ref(ref) and ref not in known)
    return complete_needs(rows)


def _manifest(bundle):
    return {row['path']: (row['sha256'], row['size']) for row in bundle['files']}


def bundle_needs(bundle, employee, *, source_id=None):
    from runteams_core.authoring.creator_conversation_assets import extension
    ext = extension(bundle)
    manifest = _manifest(bundle)
    lookup = {row['path']: row for row in bundle['files']}
    def read(path):
        return base64.b64decode(lookup[path]['content_base64'], validate=True)
    return _project(employee, bundle['package_key'], manifest, read, ext, _index(source_id))


def source_needs(files, source_id, revision, path, employee):
    """Populate the same index on save and on first catalog read of older projects."""
    if not hasattr(files, 'manifest'):
        prefixes = tuple(directory + '/' for directory in employee.get('skill_dirs') or [])
        manifest = {p: (_hash(body), len(body)) for p, body in files.items() if p.startswith(prefixes)}
    else:
        manifest = files.manifest
    with _LOCK:
        index = _index(source_id)
        rows = []
        soul = files.get(employee.get('soul_file') or '', b'').decode('utf-8', errors='ignore')
        definition = {**employee, 'soul': soul}
        for directory in employee.get('skill_dirs') or []:
            prefix = directory + '/'
            local = {name[len(prefix):]: meta for name, meta in manifest.items() if name.startswith(prefix)}
            ext = json.loads(files.get(prefix+'runteams.json', b'{}'))
            rows.extend(_project(definition, directory.split('/')[-1], local,
                                 lambda name: files.get(prefix+name), ext, index))
        if not employee.get('skill_dirs'):
            rows.extend(scan.configured(definition, {}))
            rows.extend(scan.instructions(soul))
        if index:
            index.updated['revision:'+path] = revision
            # Bound disposable projections for projects with frequent edits.
            if len(index.updated) > 1024:
                index.updated = dict(list(index.updated.items())[-768:])
            index.save()
    return complete_needs(rows)


def record_usage(context, events):
    """Supplement only the exact frozen skill used by a successful local employee turn."""
    package = context.get('local_employee_package') if isinstance(context, dict) else None
    if not isinstance(package, dict):
        return
    ref = package.get('reference') or {}
    from runteams_core.employees.employee_references import SOURCE_SCHEMA
    if not isinstance(ref, dict) or ref.get('schema') != SOURCE_SCHEMA:
        return
    try:
        used = set(scan.observed(events))
        if not used:
            return
        from runteams_core.employees import employee_directory, source_employee_runtime
        asset = source_employee_runtime.package_asset(package)
        bundles = asset['skill_bundles']
        key = context.get('preferred_skill_key')
        if not key and len(bundles) == 1:
            key = bundles[0]['package_key']
        bundle = next((row for row in bundles if row['package_key'] == key), None)
        if not bundle:
            return
        stamp = 'used:' + _fingerprint(asset['employee'], key, _manifest(bundle))
        with _LOCK:
            index = _index(ref['source_id'])
            if index:
                index.updated[stamp] = sorted(used.union(index.previous.get(stamp, [])))
                index.save()
                employee_directory.invalidate_needs()
    except Exception:
        # Optional display evidence must never change a work receipt.
        logging.getLogger(__name__).warning('Skipping tool usage projection', exc_info=True)


def prepare_project(store, source_id):
    """Precompute a saved revision without building, dispatching work or editing the source."""
    from runteams_core.authoring.source.creator_source_revisions import Revisions
    drafts = Revisions(store, source_id, display_only=True)
    with drafts.current_snapshot(display_only=True) as (revision, files):
        entries = json.loads(files.get('project.json', b'{}')).get('entrypoints', {})
        for path in entries.get('employees', []):
            try:
                employee = json.loads(files.get(path, b'{}'))
                source_needs(files, source_id, revision, path, employee)
            except (ValueError, OSError, TypeError, KeyError, AttributeError):
                # An incomplete draft can still be repaired from the employee directory.
                continue


_warming = set()
_warmed = OrderedDict()
_warm_lock = threading.Lock()


def warm_library(scope):
    """One low-priority pass over pre-existing projects when the team catalog opens."""
    from runteams_core.storage import storage_context
    key = scope.get('cache_scope')
    if not key or scope.get('organization_id'):
        return
    with _warm_lock:
        if key in _warming or key in _warmed:
            return
        _warming.add(key)
    provider = storage_context.current_provider()

    def run():
        from runteams_core.authoring.source.creator_local_source import current_store
        from runteams_core.storage import device_data
        try:
            with storage_context.using(provider):
                device_data.check(scope)
                store = current_store(key)
                for source_id in store.identities():
                    store.check_scope()
                    try:
                        prepare_project(store, source_id)
                    except (ValueError, OSError, TypeError, AttributeError):
                        continue
                store.check_scope()
                with _warm_lock:
                    _warmed[key] = True
                    if len(_warmed) > 16:
                        _warmed.popitem(last=False)
        except (OSError, ValueError, RuntimeError):
            pass  # Scope changes cancel the pass. The next catalog can retry.
        finally:
            with _warm_lock:
                _warming.discard(key)

    threading.Thread(target=run, name='asset-needs', daemon=True).start()

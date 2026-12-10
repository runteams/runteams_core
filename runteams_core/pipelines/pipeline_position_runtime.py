"""Local, role-scoped model choices for future pipeline work."""
import copy
import json

from runteams_core.authoring.creator_contracts import canonical, digest
from runteams_core.foundation.contracts import ContractError
from runteams_core.storage import device_data


def _key(ref, position_key, employee_reference):
    return 'source-pipeline-runtime-choice:' + digest([ref, position_key, employee_reference])


def _read(connection, key):
    row = connection.execute('SELECT value FROM device_settings WHERE key=?', (key,)).fetchone()
    return json.loads(row[0]) if row else None


def selections(ref, employees):
    with device_data.connect(readonly=True) as connection:
        return {position: _read(connection, _key(ref, position, reference))
                for position, reference in employees.items()}


def saved_choices(core, ref, revision, employees):
    """Read the choices for the settings header without probing CLI channels."""
    from runteams_core.pipelines import source_pipeline_control

    from runteams_core.agents.models import model_catalog_display, model_channels
    from runteams_core.storage import product_store

    if not employees:
        return {}
    configured = selections(ref, employees)
    bundle = source_pipeline_control.read(core, ref)['bundle']
    roles = bundle['roles'] if bundle and bundle['revision'] == revision else {}
    enabled_channels = [c for c in product_store.list_channels() if c.get('enabled')]
    cached_catalogs = {}
    with model_channels._MODEL_CACHE_LOCK:
        cache_snapshot = list(model_channels._MODEL_CACHE.items())
    for ch in enabled_channels:
        for cache_key, (_exp, cached_row) in cache_snapshot:
            if cache_key[0] == ch.get('provider') and cached_row.get('status') == 'ready' and cached_row.get('models'):
                cached_catalogs[ch['id']] = cached_row
                break
        if ch['id'] not in cached_catalogs:
            disk = model_catalog_display._seed_from_disk([ch])
            if disk and disk.get('channels') and disk['channels'][0].get('status') == 'ready':
                cached_catalogs[ch['id']] = disk['channels'][0]
    choices = {}
    for key, reference in employees.items():
        selection = configured[key]
        if selection is not None:
            choices[key] = {**selection, 'selection_source': 'position_override'}
            continue
        package = roles.get(key, {}).get('package')
        if package and package['reference'] == reference:
            runtime = package['runtime']
            if runtime.get('selection_source') != 'position_override':
                cached_cat = cached_catalogs.get(runtime.get('channel_id'))
                if cached_cat is None or any(m.get('value') == runtime.get('model') for m in cached_cat.get('models', [])):
                    choices[key] = runtime
    return choices


def refresh_bundle(ref, bundle):
    from runteams_core.employees.source_employee_runtime import package_asset, resolve_runtime
    configured = selections(ref, {key: role['package']['reference'] for key, role in bundle['roles'].items()})
    updated = None
    for key, role in bundle['roles'].items():
        package, selection = role['package'], configured[key]
        if selection is None and package['runtime'].get('selection_source') != 'position_override':
            continue
        requirement = package_asset(package)['employee']['runtime_requirement']
        runtime = resolve_runtime(requirement, selection=selection)
        if runtime != package['runtime']:
            if updated is None:
                updated = copy.deepcopy(bundle)
            updated['roles'][key]['package']['runtime'] = runtime
    return updated if updated is not None else bundle


def configuration(core, ref, position_key, change=None):
    from runteams_core.agents.models import model_catalog_display, model_channels
    from runteams_core.assets import rented_references
    from runteams_core.employees.source_employee_runtime import resolve_runtime
    from runteams_core.pipelines import source_pipeline_control as control, source_pipeline_settings as settings, source_pipeline_work as work
    from runteams_core.pipelines.pipeline_employee_dependencies import describe
    from runteams_core.storage import product_store

    core._actor()
    ref, revisions = settings._source(ref)
    if rented_references.is_rented(ref):
        raise ContractError('请使用租用岗位的模型配置。')
    with revisions.locked():
        revision = revisions._head()
        asset = settings._asset(revisions._files(revision), ref)
    _, member = work._position(asset, position_key)
    description = describe(ref, member, revision)
    requirement = description['asset']['employee']['runtime_requirement']
    key = _key(ref, position_key, description['reference'])
    with device_data.connect(readonly=True) as connection:
        selection = _read(connection, key)
    eligible = [channel for channel in product_store.list_channels() if channel.get('enabled')]
    catalogs = {}
    channels = []
    scope = (device_data.identity() or {}).get('cache_scope') or 'local'
    if change is None:
        observed = []
        missing_channels = []
        for channel in eligible:
            seeded = None
            with model_channels._MODEL_CACHE_LOCK:
                for ck, (_exp, crow) in model_channels._MODEL_CACHE.items():
                    if ck[0] == channel.get('provider') and crow.get('status') == 'ready' and crow.get('models'):
                        seeded = {**crow, 'channel_id': channel['id']}
                        break
            if seeded is None:
                disk = model_catalog_display._seed_from_disk([channel])
                if disk and disk.get('channels'):
                    seeded = disk['channels'][0]
            if seeded is not None:
                observed.append((channel, seeded))
            else:
                missing_channels.append(channel)
        need_probe = not observed or (selection is not None and not any(c['id'] == selection.get('channel_id') for c, _ in observed))
        if need_probe and missing_channels:
            targets = [c for c in missing_channels if selection is None or c['id'] == selection.get('channel_id')] or missing_channels
            for ch, row in zip(targets, model_channels.global_catalog(targets)['channels'], strict=True):
                observed.append((ch, row))
        for channel, row in observed:
            try:
                catalog = model_channels.require_catalog(channel, catalog=row)
            except ValueError:
                continue
            catalogs[channel['id']] = catalog
            channels.append(model_channels.selector_channel(channel, catalog))
    else:
        for channel, row in zip(eligible, model_channels.global_catalog(eligible)['channels'], strict=True):
            try:
                catalog = model_channels.require_catalog(channel, catalog=row)
            except ValueError:
                continue
            catalogs[channel['id']] = catalog
            channels.append(model_channels.selector_channel(channel, catalog))
    if change is not None:
        new = change['selection']
        if change['source_revision'] != revision:
            raise ContractError('岗位版本已变化，请重新打开岗位详情。')
        if new is not None:
            if (not isinstance(new, dict) or set(new) != {'channel_id', 'model', 'effort'}
                    or type(new['channel_id']) is not int or not isinstance(new['model'], str)
                    or not new['model'] or not isinstance(new['effort'], str)):
                raise ContractError('模型选择格式无效。')
            resolve_runtime(requirement, selection=new, catalogs=catalogs)
        with revisions.locked(), device_data.connect() as connection:
            if revisions._head() != revision:
                raise ContractError('岗位版本已变化，请重新打开岗位详情。')
            current = _read(connection, key)
            if current != new and current != change['expected_selection']:
                raise ContractError('模型选择已变化，请重新读取后再试。')
            if new is None:
                connection.execute('DELETE FROM device_settings WHERE key=?', (key,))
            else:
                connection.execute('INSERT INTO device_settings(key,value) VALUES(?,?) '
                                   'ON CONFLICT(key) DO UPDATE SET value=excluded.value', (key, canonical(new).decode()))
        selection = new
    bundle = control.read(core, ref)['bundle']
    role = bundle['roles'].get(position_key) if bundle and bundle['revision'] == revision else None
    applied = role['package']['runtime'] if role else None
    applied_available = (
        applied is not None
        and applied.get('channel_id') in catalogs
        and any(item['value'] == applied.get('model') for item in catalogs[applied['channel_id']]['models'])
    )
    try:
        if selection is None and applied_available and applied.get('selection_source') != 'position_override':
            effective = applied
        else:
            effective = resolve_runtime(requirement, selection=selection, catalogs=catalogs)
        error = ''
    except (ContractError, ValueError) as exc:
        effective, error = None, str(exc)
    return {'source_revision': revision, 'selection': selection, 'effective': effective,
            'error': error, 'channels': channels}

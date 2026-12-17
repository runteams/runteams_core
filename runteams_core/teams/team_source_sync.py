"""The saved source of a team: derived from its definition, never stored beside it.

The source id is the content hash of the project built from the definition and
its member employees, so the same definition always yields the same reference.
Assets that hang off a team (automation, samples, knowledge, publication) bind to it.
"""
from runteams_core.authoring.creator_contracts import canonical, strict_json, tree
from runteams_core.authoring.source.creator_local_source import current_store
from runteams_core.authoring.source.creator_source_archive import pack
from runteams_core.authoring.source.creator_source_import import inspect_source
from runteams_core.authoring.source.selected_asset import selected_source
from runteams_core.storage import device_data
from runteams_core.teams import team_project, team_references


def _cuts(store, definition):
    cuts = {}
    for member in definition['members']:
        employee = member.get('employee')
        if employee is None:
            continue
        cuts[member['key']] = (selected_source(store.files(employee['source_id']), 'employee',
                                               employee['employee_source'], keep_project_key=True),
                               employee['employee_source'])
    return cuts


def _carried(store, base, files):
    """Keep what was added to the saved source (knowledge, samples, guide, automation) when the definition changes."""
    if not base:
        return files
    old = store.files(base['source_id'])
    old_team = strict_json(old[team_project.TEAM_PATH])
    generated = set(files)
    vendored = tuple(prefix + '/' for prefix in strict_json(old.get('dependencies.sources.json') or b'{}').values())
    kept = {path: body for path, body in old.items()
            if path not in generated and not path.startswith(('members/',) + vendored)
            and path not in ('project.json', 'dependencies.lock.json', 'dependencies.sources.json')}
    team = strict_json(files[team_project.TEAM_PATH])
    extras = {k: v for k, v in old_team.items() if k not in team and k not in ('schema',)}
    files = {**kept, **files}
    if extras:
        files[team_project.TEAM_PATH] = canonical({**team, **extras})
    return files


def discard(team_key):
    """Remove the saved source revisions a deleted team owned, so its bundled employees leave the directory."""
    import shutil
    store = current_store(device_data.identity()['cache_scope'])
    for identity in store.identities():
        try:
            owned = store.describe(identity, verify=False)['project']['key'] == team_key
        except (ValueError, OSError):
            continue
        if owned and strict_json(store.files(identity).get('project.json', b'null')).get('entrypoints', {}).get('teams'):
            shutil.rmtree(store._directory(identity))


def discard_revision(source_id):
    """Remove one saved source revision of a team that has moved on to a newer one."""
    import shutil
    store = current_store(device_data.identity()['cache_scope'])
    if store._directory(source_id).exists():
        shutil.rmtree(store._directory(source_id))


def definition_from_source(reference, key):
    """The runtime definition a saved team source describes: the source edited elsewhere, read back."""
    from runteams_core.employees import employee_references
    from runteams_core.foundation.contracts import ContractError
    from runteams_core.teams import team_source
    reference = team_references.checked_reference(reference)
    store = current_store(device_data.identity()['cache_scope'])
    if not store._directory(reference['source_id']).exists():
        raise ContractError('团队源码不存在。')
    files = store.files(reference['source_id'])
    if reference['team_source'] not in (strict_json(files['project.json']).get('entrypoints') or {}).get('teams', []):
        raise ContractError('团队源码里没有这个团队。')
    source = strict_json(files[reference['team_source']])
    paths = {}
    for row in source['employees']:
        if 'source' not in row:
            raise ContractError('团队依赖第三方员工包，暂不能读回团队定义。')
        paths[row['ref']] = row['source']
    return team_source.to_definition(
        source, key, lambda ref: employee_references.source_reference(reference['source_id'], paths[ref]))


def adopt(catalog, team_key, reference, *, revision):
    """Make a team follow its saved source after the source was changed outside the app.

    The definition is read back from the source and saved through the catalog, so every rule of editing a team
    (open work, market copies, member checks) applies. Plans, knowledge and model choices belong to the team and stay.
    """
    definition = definition_from_source(reference, team_key)
    return catalog.update(team_key, definition, revision=revision, source=reference)


def templates(definition):
    """Automation templates saved in the team's source (empty when it has none)."""
    from runteams_core.automation import automation_template_contract
    base = definition.get('source')
    store = current_store(device_data.identity()['cache_scope'])
    if not base or not store._directory(base['source_id']).exists():
        return []
    return automation_template_contract.read(store.files(base['source_id']), base['team_source'])


def ensure(definition):
    """Save (once) and return the source reference for this definition.

    The previous source, when there is one, is the base: only what the definition owns is rewritten.
    """
    store = current_store(device_data.identity()['cache_scope'])
    base = definition.get('source')
    definition = {k: v for k, v in definition.items() if k != 'source'}
    files = _carried(store, base if base and store._directory(base['source_id']).exists() else None,
                     team_project.build(definition, _cuts(store, definition)))
    source_id = tree(files)['sha256']
    if not store._directory(source_id).exists():
        saved = store.save(pack(files), source_id, inspect_source)
        if saved['id'] != source_id:
            raise ValueError('团队源码回执不匹配。')
    return team_references.reference(source_id, team_project.TEAM_PATH)

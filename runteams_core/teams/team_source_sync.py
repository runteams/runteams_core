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

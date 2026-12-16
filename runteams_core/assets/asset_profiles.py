"""Edit authored profiles and resolve employee display names by source identity."""
from runteams_core.authoring.creator_contracts import canonical, strict_json
from runteams_core.foundation.contracts import ContractError


def save_description(store, identity, body):
    """Edit the entrypoint only. A position uses its embedded employee's source."""
    from runteams_core.authoring.creator_definitions import validate_author
    from runteams_core.authoring.source.creator_source_revisions import Revisions, SourceRevisionChanged

    if set(body) != {'kind', 'entry', 'description', 'base_revision', 'operation_key'}:
        raise ValueError('员工资料保存参数无效。')
    kind, entry, value = body['kind'], body['entry'], body['description']
    if kind not in ('pipeline', 'employee') or not isinstance(value, str) or len(value) > 12000:
        raise ValueError('请重新打开资产。')

    def profile(files):
        if entry not in strict_json(files['project.json'])['entrypoints'].get(kind + 's', []):
            raise ValueError('请重新打开资产。')
        return strict_json(files[entry])

    revisions = Revisions(store, identity)
    with revisions.current_snapshot() as (revision, files):
        source = profile(files)
    current = source.get('description', '')
    if revision != body['base_revision']:
        # A different profile in the same project may have saved first.
        previous = profile(revisions.files_at(body['base_revision']))
        if current != previous.get('description', '') and current != value:
            raise SourceRevisionChanged('源码已在其他位置更新。当前编辑已保留，请先检查最新源码。')
    if current != value:
        source['description'] = value
        validate_author(kind, source)
        files[entry] = canonical(source) + b'\n'
        revision = revisions.commit(files, revision, body['operation_key'])['revision']
    store.check_scope()
    return {'revision': revision}


def team_targets(asset, files, ref):
    """Profiles and portraits have the same source ownership boundary."""
    entries = strict_json(files['project.json'])['entrypoints']['employees']
    paths = {'pipeline': ref['pipeline_source']}
    readonly = []
    for member in asset['employees']:
        target = 'employee:' + member['ref']
        if 'dependency' in member:
            readonly.append({'target': target, 'editable': False, 'reason': 'external_dependency'})
        elif member['source'] in entries:
            paths[target] = member['source']
        else:
            raise ContractError('团队成员不属于当前工程。')
    return paths, readonly


def embedded_profiles(asset, files):
    paths = strict_json(files['project.json'])['entrypoints']['employees']
    return {member['ref']: strict_json(files[member['source']]) for member in asset['employees']
            if 'source' in member and member['source'] in paths}


def apply_names(asset, profiles):
    """Materialize required graph labels without changing position IDs or routing."""
    changed = False
    if 'pipeline' not in asset:  # a team names its members itself
        return changed
    for position in asset['pipeline']['positions']:
        if position['kind'] != 'employee':
            continue
        profile = profiles.get(position['employee_ref'])
        if profile and profile.get('name') and position.get('name') != profile['name']:
            position['name'] = profile['name']
            changed = True
    return changed


def sync_names(files, names):
    """An embedded employee can serve multiple positions and several teams."""
    if not names:
        return
    for path in strict_json(files['project.json'])['entrypoints'].get('pipelines', []) + strict_json(files['project.json'])['entrypoints'].get('teams', []):
        asset = strict_json(files[path])
        changed = {member['ref']: {'name': names[member['source']]} for member in asset['employees']
                   if member.get('source') in names}
        if changed and apply_names(asset, changed):
            files[path] = canonical(asset)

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


def latest_files(store, source_id):
    """Read the head revision of `source_id` so edits saved via `Revisions` are never lost."""
    from runteams_core.authoring.source.creator_source_revisions import Revisions
    with Revisions(store, source_id).current_snapshot() as (_, files):
        return dict(files)


def _carried(store, base, files):
    """Keep what was added to the saved source (knowledge, samples, guide, automation) when the definition changes."""
    if not base:
        return files
    old = latest_files(store, base['source_id'])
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
    files = latest_files(store, reference['source_id'])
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
    return automation_template_contract.read(latest_files(store, base['source_id']), base['team_source'])


def source_extras(definition):
    """Return `(avatar, avatar_src, usage_guide, quick_questions)` from the team's saved source."""
    from runteams_core.pipelines import pipeline_avatars
    base = definition.get('source')
    if not base:
        return '', '', None, None
    try:
        store = current_store(device_data.identity()['cache_scope'])
        if not store._directory(base['source_id']).exists():
            return '', '', None, None
        files = latest_files(store, base['source_id'])
        source = strict_json(files.get(base['team_source'], b'{}'))
        guide = (source.get('configuration') or {}).get('usage_guide')
        questions = source.get('quick_questions') or None
        if 'avatar' not in source:
            return '', '', guide, questions
        fields = pipeline_avatars.source_fields(source, files)
        return source['avatar'], pipeline_avatars.image_src(fields), guide, questions
    except Exception:
        return '', '', None, None


def avatar_info(definition):
    """Return `(avatar, avatar_src)` from the team's saved source, or `('', '')` when unset."""
    avatar, src, _, _ = source_extras(definition)
    return avatar, src


def set_avatar(definition, avatar_choice, *, operation_key=None):
    """Save a chosen preset or uploaded picture into the team's saved source."""
    import uuid
    from runteams_core.authoring.source.creator_source_revisions import Revisions
    from runteams_core.foundation.contracts import ContractError
    from runteams_core.pipelines import pipeline_avatars
    if definition.get('market') is not None:
        raise ContractError('从市场安装的团队不能直接修改。')
    reference = ensure(definition)
    store = current_store(device_data.identity()['cache_scope'])
    revisions = Revisions(store, reference['source_id'])
    with revisions.current_snapshot() as (base_rev, files):
        files = dict(files)
        source = strict_json(files[reference['team_source']])
        if isinstance(avatar_choice, str) and avatar_choice.startswith(pipeline_avatars.PREFIX):
            if not pipeline_avatars.preset_src(avatar_choice):
                raise ContractError('预设图标不存在。')
            next_source = {**source, 'avatar': avatar_choice}
        else:
            path, picture = pipeline_avatars.prepare_picture(avatar_choice)
            files[path] = picture
            next_source = {**source, 'avatar': path}
        files[reference['team_source']] = canonical(next_source)
    revisions.commit(files, base_rev, operation_key or ('avatar-' + uuid.uuid4().hex))
    _, src = avatar_info({**definition, 'source': reference})
    return reference, src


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

"""Turn a verified portable team into an editable local project, and a local team into its definition.

The local copy is ordinary source: each member employee lives in `members/<key>/`,
exactly where `team_project.build` puts a team it packages itself, so an installed
team can be edited, saved again and exported like one made here.
"""
import base64
import re
from pathlib import PurePosixPath

from runteams_core.authoring.creator_contracts import canonical
from runteams_core.employees import employee_avatars
from runteams_core.foundation.contracts import ContractError
from runteams_core.teams import portable_team, team_project

_KEY = re.compile('^[a-z][a-z0-9-]{0,79}$')


def _employee_files(member_key, ref, asset):
    prefix = 'members/' + member_key + '/'
    employee = asset['employee']
    files, directories = {}, []
    files[prefix + 'soul.md'] = employee['soul'].encode('utf-8')
    for bundle in asset['skill_bundles']:
        directory = prefix + 'skills/' + bundle['package_key']
        directories.append(directory)
        for item in bundle['files']:
            files[directory + '/' + item['path']] = base64.b64decode(item['content_base64'])
    avatar = employee['avatar']
    if employee_avatars.bundled(avatar) and 'avatar_file' in asset:
        avatar_path = prefix + 'avatar' + PurePosixPath(avatar).suffix.lower()
        files[avatar_path] = base64.b64decode(asset['avatar_file']['content_base64'])
        avatar = avatar_path
    elif avatar.startswith('upload:'):
        avatar = '👤'  # an uploaded picture lives in the author's account, not in the asset
    source = {'schema': 'runteams.employee-source/3', 'key': member_key, 'name': employee['name'],
              'avatar': avatar,
              'soul_file': prefix + 'soul.md', 'skill_dirs': directories,
              'runtime_requirement': employee.get('runtime_requirement', {})}
    if 'configuration' in employee:
        source['configuration'] = employee['configuration']
    files[prefix + 'employee.json'] = canonical(source)
    return prefix + 'employee.json', files


_UNSUPPORTED = (('native_tools', '随团队发布的本机工具'), ('program_bundles', '随团队发布的程序'))


def distribution_blocker(asset=None, files=None):
    """Why this team cannot travel through the market yet, in words for its author; None when it can.

    A team installs without third-party packages, native tools or program attachments, so the author side
    refuses exactly what the install side would refuse. `files` is the team's saved source, when known.
    """
    from runteams_core.authoring.creator_contracts import strict_json
    if files is not None:
        project = strict_json(files['project.json'])
        if strict_json(files[project['dependency_lock']])['dependencies']:
            return '团队里的成员依赖第三方程序包，本机可以使用，但暂不能发布到市场。'
        entries = [*(project.get('entrypoints', {}).get('teams') or ()),
                   *(project.get('entrypoints', {}).get('employees') or ())]
        tools = []
        has_programs = False
        for entry in entries:
            if entry not in files:
                continue
            doc = strict_json(files[entry])
            for pin in doc.get('native_tools') or ():
                name = str(pin).split('@', 1)[0].strip()
                if name and name not in tools:
                    tools.append(name)
            if doc.get('programs'):
                has_programs = True
        if tools:
            return '团队含随团队发布的本机工具（{}），暂不能发布到市场。'.format('、'.join(tools))
        if has_programs:
            return '团队含随团队发布的程序，暂不能发布到市场。'
    if asset is not None:
        for field, label in _UNSUPPORTED:
            if field in asset:
                return '团队含{}，暂不能发布到市场。'.format(label)
        member_tools = []
        for row in asset.get('employees') or ():
            emp = (row.get('asset') or {}).get('employee') or {}
            for pin in emp.get('native_tools') or ():
                name = str(pin).split('@', 1)[0].strip()
                if name and name not in member_tools:
                    member_tools.append(name)
            if (row.get('asset') or {}).get('program_bundles'):
                return '团队含随团队发布的程序，暂不能发布到市场。'
        if member_tools:
            return '团队含随团队发布的本机工具（{}），暂不能发布到市场。'.format('、'.join(member_tools))
    return None


def project_files(asset, key):
    """The local project for a verified team asset; `key` is the new project and team key."""
    asset = portable_team.verified_team_asset(asset)
    if not _KEY.fullmatch(key):
        raise ContractError('团队 key 无效。')
    for unsupported, label in _UNSUPPORTED:
        if unsupported in asset:
            raise ContractError('暂不能安装含{}的团队。'.format(label))
    team = asset['team']
    by_ref = {row['ref']: row['asset'] for row in asset['employees']}
    refs, files = {}, {}
    for member in team['members']:
        ref = member.get('employee_ref')
        if ref is None:
            continue
        path, moved = _employee_files(member['key'], ref, by_ref[ref])
        files.update(moved)
        refs[ref] = path
    source = {'schema': 'runteams.team-source/3', 'key': key,
              'team': {**{k: v for k, v in team.items() if k not in ('description', 'quick_questions')},
                       'members': [dict(m) for m in team['members']]},
              'employees': [{'ref': ref, 'source': path} for ref, path in sorted(refs.items())]}
    for field in ('description', 'quick_questions'):
        if field in team:
            source[field] = team[field]
    if 'configuration' in asset:
        source['configuration'] = asset['configuration']
    if 'avatar' in asset:
        source['avatar'] = asset['avatar']
        if 'avatar_file' in asset:
            files[asset['avatar']] = base64.b64decode(asset['avatar_file']['content_base64'])
    if 'workspace_background' in asset:
        background = asset['workspace_background']
        files[background['path']] = base64.b64decode(background['content_base64'])
        source['workspace_background'] = background['path']
    files.update({
        'project.json': canonical({'schema': 'runteams.creator-project/2', 'key': key, 'name': team['name'],
            'version': '1.0.0', 'sdk': 'mcp-apps/1-dev',
            'entrypoints': {'employees': sorted(refs.values()), 'teams': [team_project.TEAM_PATH]},
            'dependency_lock': 'dependencies.lock.json', 'source_access': {'default': 'author', 'public_files': []}}),
        'dependencies.lock.json': canonical({'schema': 'runteams.dependencies/2', 'root': key,
            'runtime': {'protocol': 'mcp', 'managed_node': '24'}, 'dependencies': []}),
        team_project.TEAM_PATH: canonical(source)})
    from runteams_core.automation.automation_template_contract import FIELD, put
    return put(files, team_project.TEAM_PATH, asset[FIELD]) if FIELD in asset else files


def install(asset, catalog, *, operation_id):
    """Install a verified team asset into this library: save its source, add the team.

    The team's key comes from the asset's content, so installing the same asset twice
    resolves to the same team instead of creating a duplicate.
    """
    from runteams_core.authoring.creator_contracts import tree
    from runteams_core.authoring.source.creator_local_source import current_store
    from runteams_core.authoring.source.creator_source_archive import pack
    from runteams_core.authoring.source.creator_source_import import inspect_source
    from runteams_core.employees import employee_references
    from runteams_core.storage import device_data
    from runteams_core.teams import team_references, team_source

    asset = portable_team.verified_team_asset(asset)
    stamp = tree({'asset.json': canonical(asset)})['sha256'][:12]
    key = 'team-' + stamp
    files = project_files(asset, key)
    source_id = tree(files)['sha256']
    store = current_store(device_data.identity()['cache_scope'])
    if not store._directory(source_id).exists():
        store.save(pack(files), source_id, inspect_source)
    source = __import__('json').loads(files[team_project.TEAM_PATH])
    paths = {row['ref']: row['source'] for row in source['employees']}
    definition = team_source.to_definition(
        source, key, lambda ref: employee_references.source_reference(source_id, paths[ref]))
    definition['source'] = team_references.reference(source_id, team_project.TEAM_PATH)
    try:
        catalog.get(key)
    except ContractError:
        catalog.create(definition, operation_id=operation_id)
    _restore_knowledge(asset, key)
    return {'team': key, 'source': definition['source']}


def update(asset, team_key, catalog, *, market):
    """Replace an installed market team with its newer release, in place.

    The team keeps its key, goals, plans and model choices. What the release carries changes as follows:
    the definition and bundled employees follow the release; a shipped knowledge file replaces the file of the same
    name (files the user added stay); automation templates arrive with the new source, so templates the release
    adds show up as new, and plans already made from earlier templates stay as they are.
    A team with an open goal is not updated.
    """
    from runteams_core.authoring.creator_contracts import strict_json, tree
    from runteams_core.authoring.source.creator_local_source import current_store
    from runteams_core.authoring.source.creator_source_archive import pack
    from runteams_core.authoring.source.creator_source_import import inspect_source
    from runteams_core.employees import employee_references
    from runteams_core.storage import device_data
    from runteams_core.teams import team_references, team_runtime, team_source, team_source_sync

    asset = portable_team.verified_team_asset(asset)
    previous = catalog.get(team_key)
    if (previous.get('market') or {}).get('listing_id') != market['listing_id']:
        raise ContractError('这个团队不是从该市场条目安装的。')
    previous_templates = team_source_sync.templates(previous)
    files = project_files(asset, team_key)
    source_id = tree(files)['sha256']
    store = current_store(device_data.identity()['cache_scope'])
    if not store._directory(source_id).exists():
        store.save(pack(files), source_id, inspect_source)
    source = strict_json(files[team_project.TEAM_PATH])
    paths = {row['ref']: row['source'] for row in source['employees']}
    definition = team_source.to_definition(
        source, team_key, lambda ref: employee_references.source_reference(source_id, paths[ref]))
    reference = team_references.reference(source_id, team_project.TEAM_PATH)
    result = catalog.replace_market(team_key, definition, source=reference, market=market)
    # Templates are named afresh in each release; plans made from the old ones stay tied to their successors.
    team_runtime.services().automations.rebind_templates(
        team_key, previous_templates, team_source_sync.templates(catalog.get(team_key)))
    old = previous.get('source')
    if old and old['source_id'] != source_id:
        team_source_sync.discard_revision(old['source_id'])
    _restore_knowledge(asset, team_key)
    return {'team': team_key, 'source': reference, 'revision': result['revision']}


def removal_impact(catalog, team_key):
    """What uninstalling or deleting a team affects: goals, plans and the team's own knowledge files."""
    from runteams_core.conversations.asset_memory import bank_for
    from runteams_core.storage import device_data
    from runteams_core.teams.team_references import knowledge_owner
    impact = catalog.footprint(team_key)
    with device_data.connect(readonly=True) as connection:
        impact['knowledge_files'] = connection.execute(
            'SELECT COUNT(*) FROM asset_sources WHERE bank=?', (bank_for(knowledge_owner(team_key)),)).fetchone()[0]
    impact['blocked'] = impact['open_goals'] > 0
    return impact


def _restore_knowledge(asset, key):
    """Files the author shipped go into the team's own knowledge, where its chats read them."""
    from runteams_core.conversations import asset_sources
    for row in asset.get('knowledge', []):
        asset_sources.drawer({'team': key, 'name': row['name'], 'replace': True, 'data': row['data_base64']})


def export(definition):
    """The portable asset of a local team, built from its saved source, ready to publish or move."""
    from runteams_core.authoring.creator_contracts import compile_source
    from runteams_core.authoring.creator_definitions import compile_definitions
    from runteams_core.authoring.source.creator_local_source import current_store
    from runteams_core.storage import device_data
    from runteams_core.teams import team_source_sync

    if definition.get('market') is not None:
        raise ContractError('从市场安装的团队不能再导出或发布。')
    if not any(member.get('employee') for member in definition['members']):
        raise ContractError('团队里至少要有一名完整的员工（员工源和技能的工作声明）才能上架。')
    reference = team_source_sync.ensure(definition)
    files = team_source_sync.latest_files(current_store(device_data.identity()['cache_scope']), reference['source_id'])
    try:
        asset = compile_definitions(files, compile_source(files), require=True)['teams'][reference['team_source']]
    except KeyError:
        raise ContractError('团队源码里没有可发布的团队。') from None
    asset = portable_team.verified_team_asset(asset)
    blocker = distribution_blocker(asset, files)
    if blocker:
        raise ContractError(blocker)
    return asset, reference

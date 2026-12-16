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


def project_files(asset, key):
    """The local project for a verified team asset; `key` is the new project and team key."""
    asset = portable_team.verified_team_asset(asset)
    if not _KEY.fullmatch(key):
        raise ContractError('团队 key 无效。')
    for unsupported, label in (('native_tools', '随团队发布的本机工具'), ('program_bundles', '随团队发布的程序')):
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
    files = current_store(device_data.identity()['cache_scope']).files(reference['source_id'])
    from runteams_core.authoring.creator_contracts import strict_json
    if strict_json(files[strict_json(files['project.json'])['dependency_lock']])['dependencies']:
        raise ContractError('团队里的成员依赖第三方程序包，本机可以使用，但暂不能导出为可分发资产。')
    try:
        asset = compile_definitions(files, compile_source(files), require=True)['teams'][reference['team_source']]
    except KeyError:
        raise ContractError('团队源码里没有可发布的团队。') from None
    return portable_team.verified_team_asset(asset), reference

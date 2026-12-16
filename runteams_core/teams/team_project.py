"""Build the creator project that carries one team: its source plus every member employee.

Each member employee is cut out of the project it lives in and placed under
`members/<member key>/`, so employees from different projects never collide.
"""
from runteams_core.authoring.creator_contracts import canonical, strict_json
from runteams_core.employees.employee_avatars import bundled
from runteams_core.foundation.contracts import ContractError
from runteams_core.teams import team_source

TEAM_PATH = 'teams/team.json'


def _moved(cut, employee_path, prefix):
    """The employee's own files, relocated under `prefix`; shared native-tool pins keep their path."""
    employee = strict_json(cut[employee_path])
    own = {employee_path, employee['soul_file'], *(p for p in (employee.get('workspace_background'),) if p)}
    if bundled(employee['avatar']):
        own.add(employee['avatar'])
    directories = [d + '/' for d in employee['skill_dirs']]
    files = {}
    for path, body in cut.items():
        if path in own or path.startswith(tuple(directories)):
            files[prefix + path] = body
        elif path.startswith('native-tools/'):
            files[path] = body
    employee['soul_file'] = prefix + employee['soul_file']
    employee['skill_dirs'] = [prefix + d for d in employee['skill_dirs']]
    if bundled(employee['avatar']):
        employee['avatar'] = prefix + employee['avatar']
    if employee.get('workspace_background'):
        employee['workspace_background'] = prefix + employee['workspace_background']
    target = prefix + 'employee.json'
    files[target] = canonical(employee)
    return target, files


def _dependencies(cut, name, dependencies, sources, files):
    """Fold one employee's vendored third-party packages into the team project; identical packages are shared."""
    project = strict_json(cut['project.json'])
    own = strict_json(cut[project['dependency_lock']])['dependencies']
    if not own:
        return
    own_sources = strict_json(cut['dependencies.sources.json'])
    for dependency in own:
        key, prefix = dependency['key'], own_sources[dependency['key']]
        if key in dependencies and (dependencies[key] != dependency or sources[key] != prefix):
            raise ContractError('员工「{}」和其他成员依赖了不同版本的「{}」，暂不能放进同一个团队。'.format(name, key))
        dependencies[key], sources[key] = dependency, prefix
        files.update({path: body for path, body in cut.items() if path.startswith(prefix + '/')})


def build(definition, employee_cuts):
    """`employee_cuts`: member key -> (cut files, employee path) for each member bound to an employee."""
    files = {}
    refs = {}
    dependencies, sources = {}, {}
    for member in definition['members']:
        key = member['key']
        if member.get('employee') is None:
            continue
        cut, path = employee_cuts[key]
        _dependencies(cut, member['name'], dependencies, sources, files)
        target, moved = _moved(cut, path, 'members/' + key + '/')
        files.update(moved)
        refs[key] = {'ref': key, 'source': target}
    by_employee = {canonical(m['employee']): m['key'] for m in definition['members'] if m.get('employee') is not None}
    source = {'schema': 'runteams.team-source/3', 'key': definition['key'],
              'team': team_source.from_definition(definition, lambda employee: by_employee[canonical(employee)]),
              'employees': [refs[m['key']] for m in definition['members'] if m['key'] in refs],
              **team_source.shared_fields(definition)}
    employees = sorted(row['source'] for row in source['employees'])
    files.update({
        'project.json': canonical({'schema': 'runteams.creator-project/2', 'key': definition['key'], 'name': definition['name'],
            'version': '1.0.0', 'sdk': 'mcp-apps/1-dev', 'entrypoints': {'employees': employees, 'teams': [TEAM_PATH]},
            'dependency_lock': 'dependencies.lock.json', 'source_access': {'default': 'author', 'public_files': []}}),
        'dependencies.lock.json': canonical({'schema': 'runteams.dependencies/2', 'root': definition['key'],
            'runtime': {'protocol': 'mcp', 'managed_node': '24'},
            'dependencies': [dependencies[key] for key in sorted(dependencies)]}),
        TEAM_PATH: canonical(source)})
    if sources:
        files['dependencies.sources.json'] = canonical({key: sources[key] for key in sorted(sources)})
    return files

"""Team author source: the asset form of a team (`runteams.team-source/3`).

It has the shape of a pipeline source so the parts that do not care what the
asset is (usage guide, configuration, programs, quick questions, bundled
employees and dependencies, avatar, native tools) are the same schema:

    {schema, key, name?, description, avatar, native_tools, workspace_background,
     configuration, programs, quick_questions,
     team: {name, lead, standard, members, playbooks, limits},
     employees: [{ref, source | dependency}]}

A member names its employee by `employee_ref`, one of the `employees` entries;
the library resolves a ref to an employee reference when the team is opened.
`to_definition` / `from_definition` convert between this and the validated
team definition the runtime executes.
"""
import copy

from runteams_core.foundation.contracts import ContractError
from runteams_core.teams import team_definition

SCHEMA = 'runteams.team-source/'
_REF = {'type': 'string', 'pattern': '^[a-z][a-z0-9-]{0,79}$'}


def _team_schema():
    text = lambda limit, minimum=0: {'type': 'string', 'minLength': minimum, 'maxLength': limit}
    check = {'type': 'object', 'additionalProperties': False, 'required': ['key', 'argv'], 'properties': {
        'key': _REF, 'description': text(500),
        'argv': {'type': 'array', 'minItems': 1, 'maxItems': 32, 'items': text(1000, 1)},
        'timeout_seconds': {'type': 'integer', 'minimum': 1, 'maximum': 1800}}}
    return {'type': 'object', 'additionalProperties': False, 'required': ['name', 'members'], 'properties': {
        'name': text(160, 1),
        'lead': {'type': 'object', 'additionalProperties': False, 'properties': {
            'name': text(160, 1), 'instructions': text(20000)}},
        'standard': text(12000),
        'members': {'type': 'array', 'minItems': 1, 'maxItems': 64, 'items': {
            'type': 'object', 'additionalProperties': False, 'required': ['key', 'name', 'description'],
            'properties': {'key': _REF, 'name': text(160, 1), 'description': text(2000, 1),
                           'instructions': text(40000), 'employee_ref': _REF}}},
        'playbooks': {'type': 'array', 'maxItems': 64, 'items': {
            'type': 'object', 'additionalProperties': False, 'required': ['key', 'name', 'text'],
            'properties': {'key': _REF, 'name': text(160, 1), 'text': text(60000, 1),
                           'checks': {'type': 'array', 'maxItems': 32, 'items': check}}}},
        'limits': {'type': 'object', 'additionalProperties': False, 'properties': {
            name: {'type': 'integer', 'minimum': low, 'maximum': high}
            for name, (low, high) in team_definition._LIMIT_RANGES.items()}}}}


def author_schema(version='3'):
    """The pipeline source schema with its `pipeline` graph replaced by `team`."""
    from runteams_core.authoring.creator_definitions import author_schema as base
    schema = copy.deepcopy(base('pipeline', version=version))
    properties = schema['properties']
    properties['schema'] = {'const': SCHEMA + version}
    del properties['pipeline']
    properties['team'] = _team_schema()
    properties.setdefault('quick_questions', copy.deepcopy(base('pipeline', version=version)
                                                           ['properties']['pipeline']['properties'].get('quick_questions', {})))
    schema['required'] = ['schema', 'team', 'employees']
    return schema


def check(source):
    """Source-level rules a schema cannot say: members use bundled employees, once."""
    team = source['team']
    refs = {item['ref'] for item in source.get('employees', [])}
    used = []
    for member in team['members']:
        ref = member.get('employee_ref')
        if ref is None:
            if not member.get('instructions'):
                raise ContractError('成员「{}」需要绑定员工或写工作说明。'.format(member['name']))
            continue
        if ref not in refs:
            raise ContractError('成员「{}」引用了不存在的员工：{}'.format(member['name'], ref))
        used.append(ref)
    if len(set(used)) != len(used):
        raise ContractError('同一名员工不能占两个成员位置。')
    unused = refs - set(used)
    if unused:
        raise ContractError('这些员工没有成员使用：{}'.format('、'.join(sorted(unused))))
    return source


def to_definition(source, key, resolve=lambda ref: ref):
    """The runtime definition of a team source. `resolve` turns an employee ref into a library reference."""
    check(source)
    team = source['team']
    members = []
    for item in team['members']:
        ref = item.get('employee_ref')
        members.append({'key': item['key'], 'name': item['name'], 'description': item['description'],
                        'instructions': item.get('instructions', ''),
                        'employee': resolve(ref) if ref else None})
    lead = team.get('lead') or {}
    return team_definition.validate({'key': key, 'name': team['name'], 'description': source.get('description', ''),
        'quick_questions': source.get('quick_questions', []),
        'lead': {'name': lead.get('name') or '负责人', 'instructions': lead.get('instructions', '')},
        'standard': team.get('standard', ''), 'members': members,
        'playbooks': team.get('playbooks', []), 'limits': team.get('limits', {})})


def shared_fields(definition):
    """The top-level source fields a definition owns besides `team`."""
    return {**({'description': definition['description']} if definition.get('description') else {}),
            **({'quick_questions': copy.deepcopy(definition['quick_questions'])} if definition.get('quick_questions') else {})}


def from_definition(definition, ref_for):
    """Source `team` part for a definition; `ref_for(employee_reference)` names its bundled `employees` ref."""
    members = []
    for item in definition['members']:
        entry = {'key': item['key'], 'name': item['name'], 'description': item['description']}
        if item['instructions']:
            entry['instructions'] = item['instructions']
        if item['employee'] is not None:
            entry['employee_ref'] = ref_for(item['employee'])
        members.append(entry)
    return {'name': definition['name'],
            'lead': {'name': definition['lead']['name'], 'instructions': definition['lead']['instructions']},
            'standard': definition['standard'], 'members': members,
            'playbooks': copy.deepcopy(definition['playbooks']), 'limits': dict(definition['limits'])}


ASSET_SCHEMA = 'runteams.marketplace-team/v1'


def asset(team, files, employees, templates=None, programs=None):
    """The portable, publishable team: its definition plus the complete employee assets it names.

    `employees` maps each source `ref` to that employee's verified marketplace asset.
    """
    from runteams_core.assets import workspace_background
    from runteams_core.automation.automation_template_contract import FIELD
    from runteams_core.pipelines.pipeline_avatars import source_fields
    check(team)
    body = team['team']
    members = []
    for item in body['members']:
        entry = {key: item[key] for key in ('key', 'name', 'description') }
        if item.get('instructions'):
            entry['instructions'] = item['instructions']
        if item.get('employee_ref'):
            entry['employee_ref'] = item['employee_ref']
        members.append(entry)
    value = {'schema': ASSET_SCHEMA,
             'team': {**{k: copy.deepcopy(body[k]) for k in ('name', 'standard', 'playbooks', 'limits', 'lead') if k in body},
                      **shared_fields(team), 'members': members},
             'employees': [{'ref': row['ref'], 'asset': {k: v for k, v in employees[row['ref']].items() if k != FIELD}}
                           for row in team['employees']],
             **source_fields(team, files),
             **({'native_tools': team['native_tools']} if 'native_tools' in team else {}),
             **workspace_background.source_fields(team, files),
             **({FIELD: templates} if templates else {}),
             **({'configuration': copy.deepcopy(team['configuration'])} if 'configuration' in team else {}),
             **({'program_bundles': programs} if programs else {})}
    # The definition must still be valid on its own once the employees are bound.
    to_definition({'team': body, 'employees': team['employees']}, 'verify')
    return value

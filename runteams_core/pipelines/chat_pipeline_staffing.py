"""Staff draft roles with the same employee and skill choices as the editor."""
from copy import deepcopy
import uuid

from runteams_core.authoring.creator_contracts import digest
from runteams_core.employees.employee_references import SOURCE_SCHEMA
from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import source_pipeline_workspace as workspace

OPERATIONS = ('staffing_choices', 'save_staffing', 'add_member')
REQUIRED = {'staffing_choices': set(), 'add_member': {'source_revision', 'intent', 'choice_id'},
            'save_staffing': {'source_revision', 'intent', 'choice_id', 'position_key'}}
OPTIONAL = {'staffing_choices': {'query'}, 'save_staffing': {'position_name', 'edges'}}
PROPERTIES = {
    'query': {'type': 'string', 'minLength': 1, 'maxLength': 160,
              'description': 'Optional name, project, version or skill filter for staffing_choices only.'},
    'choice_id': {'type': 'string', 'pattern': '^[a-f0-9]{64}$',
                  'description': 'Exact employee and skill choice returned by staffing_choices in this turn.'},
    'position_key': {'type': 'string', 'pattern': '^[a-z][a-z0-9-]{0,79}$',
                     'description': 'Copy the existing employee role key. For a new role, use a unique key with lowercase letters, digits and hyphens.'},
    'position_name': {'type': 'string', 'minLength': 1, 'maxLength': 160,
                      'description': 'Name of the new employee role. Omit when changing an existing assignment.'},
}
DESCRIPTION = (
    ' For author drafts, staffing_choices finds available employee versions to recruit. Use add_member to add a member without creating a board role. '
    'Use save_staffing to replace an employee assignment or add a staffed role; flow-order drafts only need edges for explicit overrides; '
    'copy the choice_id and inspected source_revision. This saves a draft only.'
)
GUIDANCE = (
    '\n\n'
    '# Staff an authored team draft'
    '\n\n'
    'Use inspect_draft to verify the position, then staffing_choices to find employees and skills. When asked '
    'to add a member only, use add_member and retain current positions and routes. Filter by employee, skill, '
    'project, or version. When ambiguous, show the returned names, projects, or versions. Use the exact '
    'choice_id. On explicit save intent, pass the position key, verified source_revision, and exact intent to '
    'save_staffing. Keep the position name and unrelated settings on reassignment. For new positions, use an '
    'unused lowercase letter, digit, and hyphen position_key and provide position_name. flow-order teams use '
    'shared ordering for handoff. Send complete edges preserving other routes only when a destination is '
    'specified. Other teams require complete edges. Ask when a needed destination is ambiguous. Never use '
    'save_draft to fabricate a reference. Report real save receipts and reconcile unknown results with '
    'draft_receipt.'

)


def _pin_identity(pin):
    return {**pin, 'skills': sorted(pin['skills'])}


def _choices(core, runtime, query):
    directory = workspace.creation_choices(core)
    candidates = {}
    for choice in directory['items']:
        if query and not any(query in choice[key].casefold() for key in (
                'employee_name', 'skill_name', 'skill_key', 'project_name', 'version', 'origin')):
            continue
        pin = _pin_identity(choice['dependency'])
        choice_id = digest({'pin': pin, 'skill_key': choice['skill_key']})
        candidates[choice_id] = choice
    shown = dict(list(candidates.items())[:40])
    runtime.staffing_choices.update(shown)
    fields = ('employee_name', 'skill_key', 'skill_name', 'project_name', 'version', 'origin', 'revision', 'skill')
    return {'status': 'staffing_choices',
            'items': [{'choice_id': key, **{field: choice[field] for field in fields}}
                      for key, choice in shown.items()],
            'remaining': len(candidates) - len(shown), 'unavailable_employees': len(directory['errors'])}


def _member(asset, reference, choice, operation_id, key):
    selected = choice['reference']
    embedded = selected['schema'] == SOURCE_SCHEMA and selected['source_id'] == reference['source_id']
    pin = choice['dependency']
    for member in asset['employees']:
        if 'dependency' in member:
            if _pin_identity(member['dependency']) == _pin_identity(pin):
                break
        elif embedded and member['source'] == selected['employee_source']:
            break
    else:
        member_id = uuid.uuid5(uuid.UUID(operation_id), key).hex
        member = {'ref': 'e-' + member_id[:12],
                  **({'source': selected['employee_source']} if embedded else {'dependency': deepcopy(pin)})}
        asset['employees'].append(member)
    return member


def _staff(previous, reference, choice, arguments, operation_id):
    asset = deepcopy(previous)
    graph = asset['pipeline']
    key = arguments['position_key']
    position = next((item for item in graph['positions'] if item['key'] == key), None)
    if position is None:
        if any(state['key'] == key for state in graph.get('states', [])):
            raise ContractError('这个编号已用于结束或等待状态，请选择新的岗位编号。')
        name = arguments.get('position_name', '').strip()
        if not name or (graph.get('routing_policy') != 'flow-order' and not any(
                key in (edge.get('from'), edge.get('to')) for edge in arguments.get('edges', []))):
            raise ContractError('添加岗位需要名称，并在流转中连到该岗位。')
        position = {'key': key, 'kind': 'employee', 'name': name}
        graph['positions'].append(position)
    elif position['kind'] != 'employee' or 'position_name' in arguments:
        raise ContractError('只能更换现有员工岗位的负责人，或用新编号添加岗位。')

    member = _member(asset, reference, choice, operation_id, key)
    position.update(employee_ref=member['ref'], skill_key=choice['skill_key'])
    if 'edges' in arguments:
        graph['edges'] = arguments['edges']
    return asset


def execute(core, runtime, arguments, *, save, draft_message):
    turn = runtime.turn
    if arguments['operation'] == 'staffing_choices':
        with turn.lock:
            draft_message(turn)
            return _choices(core, runtime, arguments.get('query', '').strip().casefold())

    selection = {}

    def transform(previous):
        choice = runtime.staffing_choices.get(arguments['choice_id'])
        if choice is None:
            raise ContractError('请先从本轮实际显示的可用员工和技能中选择。')
        reference = choice['reference']
        if reference['schema'] == SOURCE_SCHEMA and not any(
                entry['source']['reference'] == reference for entry in workspace.source_staffing_entries(errors={})):
            raise ContractError('所选员工已不在可用目录中，请重新选择。')
        operation_id = turn.operation_id(0, 'save_draft')
        selection.update(employee_name=choice['employee_name'], skill_name=choice['skill_name'], version=choice['version'])
        if arguments['operation'] == 'add_member':
            asset = deepcopy(previous)
            member = _member(asset, turn.reference, choice, operation_id, arguments['choice_id'])
            selection['member_ref'] = member['ref']
            return asset
        selection['position_key'] = arguments['position_key']
        return _staff(previous, turn.reference, choice, arguments, operation_id)

    result = save(core, runtime, arguments, transform=transform)
    if selection and result.get('status') in ('unchanged', 'saved'):
        result = {**result, ('member' if arguments['operation'] == 'add_member' else 'assignment'): selection}
    return result

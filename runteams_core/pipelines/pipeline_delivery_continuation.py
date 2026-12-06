"""Find where a settled task can extend its delivery on the original card."""
from runteams_core.pipelines import pipeline_task_delivery as delivery
from runteams_core.pipelines.pipeline_definition import (
    PIPELINE_OUTCOME_PREFIX, STATUS_ROUTING_POLICIES, effective_edges,
)


def _forward(graph, positions, completed):
    successors = {key: [] for key in positions}
    for edge in effective_edges(graph):
        source, target = edge['from'], edge['to']
        if target not in positions or target in completed:
            continue
        condition = edge.get('when') or 'completed'
        if positions[source]['kind'] == 'approval':
            allowed = condition == 'approved'
        elif graph.get('routing_policy') in STATUS_ROUTING_POLICIES:
            allowed = condition in ('completed', 'always') or condition.startswith(PIPELINE_OUTCOME_PREFIX)
        else:
            allowed = condition not in ('failed', 'blocked', 'exception', 'needs_human', 'canceled', 'rejected', 'returned')
        if allowed and target not in successors[source]:
            successors[source].append(target)
    return successors


def _can_reach_deliveries(successors, start, writers):
    pending, visited = [(start, frozenset(range(len(writers))))], set()
    while pending:
        position, remaining = pending.pop()
        outstanding = frozenset(index for index in remaining if position not in writers[index])
        if not outstanding:
            return True
        step = (position, outstanding)
        if step not in visited:
            visited.add(step)
            pending.extend((target, outstanding) for target in successors[position])
    return False


def options(connection, row, frozen):
    if (row['state'] != 'completed' or not frozen.get('pipeline_applied_result')
            or frozen.get('pipeline_unresolved') or frozen.get('pipeline_recovery_pending')):
        return None
    graph = frozen['pipeline_work']['asset']['pipeline']
    policy = graph.get('delivery')
    if not policy or not frozen.get('pipeline_lineage'):
        return None
    outputs = delivery._accepted_outputs(connection, row['id'], frozen)
    if not outputs or set(outputs) != set(frozen['pipeline_lineage']):
        return None
    accepted = connection.execute(
        "SELECT id,position_key FROM employee_runs WHERE workflow_run_id=? AND state='completed'", (row['id'],))
    completed = {run['position_key'] for run in accepted if run['id'] in outputs}
    positions = {position['key']: position for position in graph['positions']}
    source = row['cursor_key'] if row['cursor_key'] in positions else frozen['pipeline_work']['position_key']
    successors = _forward(graph, positions, completed | {source})
    fields = {field['key']: field for field in graph.get('parameters', [])}
    previous = frozen['pipeline_input'].get('parameters', {}).get(policy['parameter']) or fields[policy['parameter']].get('default')
    goals = []
    runs = list(outputs.items())
    for goal, sections in policy['goals'].items():
        required = [policy['sections'][key] for key in sections if not policy['sections'][key].get('optional')]
        missing = [section for section in required if not delivery._report(section, runs)]
        writers = [set(fields[section['output'].split('.')[0]].get('writers', [])) for section in missing]
        starts = [{'key': start, 'name': positions[start]['name'], 'kind': positions[start]['kind']}
                  for start in successors[source] if writers and _can_reach_deliveries(successors, start, writers)]
        goals.append({'goal': goal, 'starts': starts, 'can_reuse_delivery': not missing and goal != previous,
                      'missing_deliveries': [section['title'] for section in missing]})
    return {'goal_parameter': policy['parameter'], 'current_goal': previous, 'goals': goals}

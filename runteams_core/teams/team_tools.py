"""Tool contracts for leads and members. The run binding comes from the host, never from arguments."""
from runteams_core.foundation.contracts import ContractError
from runteams_core.teams import team_definition
from runteams_core.teams.team_prompts import LEAD_TOOL, MEMBER_TOOL

_OPERATION_ID = {'type': 'string', 'description': 'A new UUID per distinct request; reuse it only to retry.'}
_OUTPUTS = {'type': 'array', 'items': {'type': 'string'}, 'maxItems': 200,
            'description': 'Files you produced, as paths relative to the goal workspace.'}

LEAD_SCHEMA = {
    'type': 'object',
    'properties': {
        'operation': {'enum': ['plan', 'read_playbook', 'delegate', 'overview', 'read_report', 'reopen', 'cancel',
                               'ask_user', 'complete']},
        'acceptance': {'type': 'array', 'items': {'type': 'string'}, 'maxItems': 30},
        'playbook': {'type': 'string'},
        'tasks': {'type': 'array', 'maxItems': 30, 'items': {'type': 'object', 'properties': {
            'ref': {'type': 'string', 'description': 'Local name, used by depends_on within this call.'},
            'member': {'type': 'string'}, 'title': {'type': 'string'},
            'brief': {'type': 'string', 'description': 'Self-contained instructions; the member sees nothing else.'},
            'depends_on': {'type': 'array', 'items': {'type': ['string', 'integer']}},
            'check': {'type': 'string', 'description': 'Key of a delivery check from the selected playbook.'}},
            'required': ['member', 'title', 'brief']}},
        'task_id': {'type': 'integer'},
        'feedback': {'type': 'string'},
        'questions': {'type': 'array', 'maxItems': 8, 'items': {'type': 'object', 'properties': {
            'id': {'type': 'string'}, 'prompt': {'type': 'string'},
            'options': {'type': 'array', 'items': {'type': 'string'}}, 'recommended': {'type': 'string'}},
            'required': ['prompt']}},
        'outcome': {'enum': ['complete', 'partial', 'failed']},
        'summary': {'type': 'string', 'description': 'For plan or delegate, provide one short user-facing '
                    'board update about the whole goal: verified progress and current work. For complete, the final report.'},
        'outputs': _OUTPUTS,
        'operation_id': _OPERATION_ID,
    },
    'required': ['operation'],
    'additionalProperties': False,
}

MEMBER_SCHEMA = {
    'type': 'object',
    'properties': {
        'operation': {'enum': ['read', 'submit']},
        'outcome': {'enum': ['complete', 'partial', 'failed']},
        'summary': {'type': 'string', 'description': 'Conclusion first; what you did and what it means.'},
        'outputs': _OUTPUTS,
        'findings': {'type': 'string', 'description': 'Facts the lead should know, gaps, suggested next steps.'},
        'assumptions': {'type': 'string', 'description': 'Decisions you made without asking.'},
    },
    'required': ['operation'],
    'additionalProperties': False,
}

LEAD_DESCRIPTION = (
    'Manage the current team goal as its lead. plan sets acceptance criteria and the playbook; read_playbook '
    'returns a playbook text; delegate creates member tasks that start in parallel unless depends_on says '
    'otherwise; overview lists tasks, statuses, latest reports, open questions and workspace files; read_report '
    'returns all reports of one task; reopen sends a task back with feedback; cancel stops a task; ask_user saves '
    'questions for the user (include task_id only when a specific member task needs the answer); complete finishes the goal with a summary and the '
    'deliverable files. End your turn after delegating; you are woken when reports arrive.')
MEMBER_DESCRIPTION = (
    'Your current team task. read returns the brief, goal context, prerequisite reports, your earlier reports and '
    'workspace files. submit records your one report and finishes the task; a delivery check may reject it with '
    'the reason, then fix and submit again.')


def _require(arguments, *names):
    missing = [name for name in names if arguments.get(name) in (None, '', [])]
    if missing:
        raise ContractError('缺少参数：{}'.format(', '.join(missing)))


def lead(work, run_id, arguments):
    operation = arguments.get('operation')
    if operation == 'plan':
        return work.plan(run_id, acceptance=arguments.get('acceptance'), playbook=arguments.get('playbook'),
                         summary=arguments.get('summary'))
    if operation == 'read_playbook':
        _require(arguments, 'playbook')
        task = _run_task(work, run_id)
        item = team_definition.playbook(work.definitions(task['team_key']), arguments['playbook'])
        return {'key': item['key'], 'name': item['name'], 'text': item['text'],
                'checks': [{'key': check['key'], 'description': check['description']} for check in item['checks']]}
    if operation == 'delegate':
        _require(arguments, 'tasks')
        return work.delegate(run_id, arguments['tasks'], operation_id=arguments.get('operation_id'),
                             summary=arguments.get('summary'))
    if operation == 'overview':
        return work.overview(_run_task(work, run_id)['id'])
    if operation == 'read_report':
        _require(arguments, 'task_id')
        _own_child(work, run_id, arguments['task_id'])
        return {'reports': work.report(arguments['task_id'])}
    if operation == 'reopen':
        _require(arguments, 'task_id', 'feedback')
        return work.reopen(run_id, arguments['task_id'], arguments['feedback'])
    if operation == 'cancel':
        _require(arguments, 'task_id', 'feedback')
        return work.cancel_child(run_id, arguments['task_id'], arguments['feedback'])
    if operation == 'ask_user':
        _require(arguments, 'questions')
        return work.ask_user(run_id, arguments['questions'], task_id=arguments.get('task_id'))
    if operation == 'complete':
        _require(arguments, 'summary')
        return work.complete_goal(run_id, arguments['summary'], arguments.get('outputs') or [],
                                  arguments.get('outcome') or 'complete')
    raise ContractError('不支持的操作：{}'.format(operation))


def member(work, run_id, arguments):
    operation = arguments.get('operation')
    if operation == 'read':
        return read_task(work, run_id)
    if operation == 'submit':
        _require(arguments, 'outcome', 'summary')
        return work.submit(run_id, arguments['outcome'], arguments['summary'], arguments.get('outputs') or [],
                           arguments.get('findings') or '', arguments.get('assumptions') or '')
    raise ContractError('不支持的操作：{}'.format(operation))


def _run_task(work, run_id):
    from runteams_core.teams.team_store import task_row, task_view
    with work.store.read() as connection:
        run = connection.execute('SELECT task_id,state FROM runs WHERE id=?', (run_id,)).fetchone()
        if run is None or run['state'] != 'running':
            raise ContractError('这次执行已经结束。')
        return task_view(task_row(connection, run['task_id']))


def _own_child(work, run_id, task_id):
    from runteams_core.teams.team_store import task_row
    lead_task = _run_task(work, run_id)
    with work.store.read() as connection:
        if task_row(connection, task_id)['parent_id'] != lead_task['id']:
            raise ContractError('只能读取自己派出的任务。')


def read_task(work, run_id):
    from runteams_core.teams.team_store import loads, report_view, task_row, task_view
    task = _run_task(work, run_id)
    with work.store.read() as connection:
        goal = task_row(connection, task['goal_id'])
        prerequisites = []
        for dependency in task['depends_on']:
            row = task_row(connection, dependency)
            report = connection.execute('SELECT * FROM reports WHERE task_id=? ORDER BY id DESC LIMIT 1',
                                        (dependency,)).fetchone()
            prerequisites.append({'task_id': dependency, 'title': row['title'], 'owner': row['owner_key'],
                                  'report': None if report is None else report_view(report)})
        mine = [report_view(row) for row in connection.execute(
            'SELECT * FROM reports WHERE task_id=? ORDER BY id', (task['id'],))]
        goal_data = loads(goal['goal_json'])
    return {'task': {'id': task['id'], 'title': task['title'], 'brief': task['brief'],
                     'check': None if not task['check'] else {'key': task['check']['key'],
                                                              'description': task['check']['description']}},
            'goal': {'title': goal['title'], 'request': goal_data['request'], 'acceptance': goal_data['acceptance']},
            'workspace': {'root': str(work.workspace.goal(task['goal_id'])),
                          'write_to': str(work.workspace.task(task['goal_id'], task['id'])),
                          'files': work.workspace.index(task['goal_id'])},
            'prerequisites': prerequisites, 'my_reports': mine}


TOOLS = {LEAD_TOOL: (LEAD_DESCRIPTION, LEAD_SCHEMA, lead), MEMBER_TOOL: (MEMBER_DESCRIPTION, MEMBER_SCHEMA, member)}

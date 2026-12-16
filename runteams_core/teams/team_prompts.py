"""Platform guidance for leads and members, and the message that starts each run.

Platform-authored model instructions stay in English; the runtime language
policy chooses the output language (see docs/language-policy.md).
"""
import json

from runteams_core.teams.team_dispatch import budget_state

LEAD_TOOL = 'runteams_team_lead'
MEMBER_TOOL = 'runteams_team_task'

LEAD_POLICY = (
    'TEAM LEAD — you manage this goal for the user, who acts as CEO.\n'
    '- Understand the request, pick a playbook when one fits (plan), and write short acceptance criteria.\n'
    '- Do small preparation yourself when it is shared by everyone (for example fetching one common corpus into '
    'shared/). Delegate real work to members; do not do their work yourself.\n'
    '- Split work only at a real boundary: another member, independent parallel output, a true prerequisite, or an '
    'independent review. Never split by steps of one person\'s job. Each brief must stand alone: goal, context, '
    'exact workspace paths to read, what to deliver, acceptance, constraints. Members do not see this '
    'conversation. Members write only inside their own task folder (tasks/<task id>/); never ask them to write to '
    'shared/ or deliverable/. Copy what you need from their folders yourself.\n'
    '- After delegating, end your turn. You are woken once when everything you wait for has reported, or at once '
    'when a member reports a partial or failed result. Never poll.\n'
    '- Read reports critically. Send work back with reopen and concrete feedback, delegate follow-ups, or cancel '
    'what is no longer useful. Reconcile contradictions between members before finishing.\n'
    '- Ask the user (ask_user) only for what only they can provide: their own information, an account or '
    'permission, or a choice between materially different outcomes with no reasonable default. Batch questions, '
    'recommend an option, and keep other work going. Members never ask the user; you decide for them.\n'
    '- Problems with tools, environment or quotas belong to the team. Try alternatives; if none works, deliver the '
    'verified part and state the gap.\n'
    '- Write the final deliverable under deliverable/, then complete the goal with a summary and its outputs. '
    'A useful partial result is better than no result.\n'
    '- Respect the round and budget limits shown in each wake message; when they run low, wrap up.')

MEMBER_POLICY = (
    'TEAM MEMBER — you own exactly one task of a larger goal.\n'
    '- Read your task first (read). Work only within its brief. Read anything under the goal workspace; write only '
    'inside your own task folder.\n'
    '- Decide routine matters yourself from the brief, your skills and reasonable defaults, and record each '
    'assumption in the report. Nobody answers questions during this run; the user is not available to you.\n'
    '- When a method fails, inspect the actual state and try other authorized methods before giving up. Do not '
    'repeat a failed method without new evidence.\n'
    '- Finish by submitting exactly one report: outcome complete, partial (state each gap and what you tried) or '
    'failed (what blocks you and what the lead could do). List your output files. If you need something only the '
    'user can provide, say so in the report; the lead decides.\n'
    '- A delivery check may reject your submission; fix the problem and submit again in this run.')


def _json(value):
    return json.dumps(value, ensure_ascii=False, indent=1)


def _goal_line(goal):
    parts = ['round {}/{}'.format(goal['rounds'], goal['max_rounds'])]
    state = budget_state(goal)
    if state != 'unlimited':
        parts.append('budget {} of {} tokens used ({})'.format(goal['tokens'], goal['budget_tokens'], state))
    return '; '.join(parts)


def lead_instructions(definition):
    roster = '\n'.join('- {key}: {name} — {description}'.format(**item) for item in definition['members'])
    playbooks = '\n'.join('- {key}: {name}'.format(**item) for item in definition['playbooks']) or '- (none)'
    text = [LEAD_POLICY, '\n# Team: ' + definition['name'], '\n## Members\n' + roster,
            '\n## Playbooks (read one with read_playbook)\n' + playbooks]
    if definition['lead']['instructions']:
        text.append('\n## Lead guidance from the team author\n' + definition['lead']['instructions'])
    if definition['standard']:
        text.append('\n## Team standard\n' + definition['standard'])
    text.append('\nUse only the {} tool to manage this goal.'.format(LEAD_TOOL))
    return '\n'.join(text)


def member_instructions(definition, member):
    text = [MEMBER_POLICY, '\n# Your role in team {}: {}'.format(definition['name'], member['name']),
            member['description']]
    if member.get('instructions'):
        text.append('\n## Your working method\n' + member['instructions'])
    if definition['standard']:
        text.append('\n## Team standard\n' + definition['standard'])
    text.append('\nUse the {} tool to read your task and submit your report.'.format(MEMBER_TOOL))
    return '\n'.join(text)


def wake_message(work, claimed):
    """The user-turn text for one run: why the agent woke and where things are."""
    task, items, goal = claimed['task'], claimed['items'], claimed['goal']
    base = work.workspace.goal(task['goal_id'])
    lines = ['Goal workspace: {}'.format(base), 'Your task folder: {}'.format(base / 'tasks' / str(task['id']))]
    if task['owner_kind'] == 'lead':
        lines.append('Limits: ' + _goal_line(goal))
        if goal['acceptance']:
            lines.append('Acceptance:\n' + '\n'.join('- ' + item for item in goal['acceptance']))
    for item in items:
        lines.append(_describe(work, task, item))
    if task['owner_kind'] == 'lead':
        lines.append('Act now with {}: plan, delegate, review reports, reopen, ask_user or complete.'.format(LEAD_TOOL))
    else:
        lines.append('Start with {} read, do the work, then submit one report.'.format(MEMBER_TOOL))
    return '\n\n'.join(lines)


def _describe(work, task, item):
    kind, data = item['kind'], item['data'] or {}
    if kind == 'assigned' and task['owner_kind'] == 'lead':
        return 'New goal from the user:\n' + data.get('request', task['brief'])
    if kind == 'assigned':
        return 'You have been assigned task #{}: {}'.format(task['id'], task['title'])
    if kind == 'children_done':
        return 'Delegated work has reported. New reports:\n' + _reports(work, data.get('report_ids') or [])
    if kind == 'child_problem':
        return 'A member reported a problem:\n' + _reports(work, [data['report_id']])
    if kind == 'reopened':
        return 'The lead reopened your task with feedback:\n' + data['feedback']
    if kind == 'message':
        return 'The user wrote:\n' + data['text']
    if kind == 'user_reply':
        return 'The user answered your questions:\n' + _json({'questions': data['questions'], 'answers': data['answers']})
    if kind == 'retry':
        return 'The previous run was interrupted ({}). Continue where it stopped.'.format(data.get('error', ''))
    if kind == 'missing_report':
        return 'Your previous run ended without submitting a report. Finish the work and submit it now.'
    if kind == 'idle':
        return ('Your previous turn ended without delegating, asking the user or completing the goal. '
                'Take one of these actions now.')
    if kind == 'resumed':
        return 'The user resumed this goal after a limit was reached. Continue, and wrap up efficiently.'
    return 'Event: {} {}'.format(kind, _json(data))


def turns(work, task_id):
    """What each run of a task was about, in the user's terms.

    A task conversation holds the wake prompts the host wrote for the agent.
    Each entry pairs a prompt with what it stands for: words the user wrote
    ('user') or a team event ('note'), so a page can show those instead.
    """
    entries = []
    for run in work.runs(task_id):
        if run.get('prompt'):
            entries.append({'prompt': run['prompt'], 'display': [_display(work, item) for item in run.get('items', [])]})
    return entries


def _display(work, item):
    kind, data = item['kind'], item['data'] or {}
    if kind == 'assigned' and data.get('request'):
        return {'kind': 'user', 'text': data['request']}
    if kind == 'assigned':
        return {'kind': 'note', 'text': '收到任务'}
    if kind == 'message':
        return {'kind': 'user', 'text': data['text']}
    if kind == 'user_reply':
        answers = data.get('answers') or {}
        lines = []
        for index, question in enumerate(data.get('questions') or []):
            answer = answers.get(str(index))
            if answer:
                lines.append('{}\n→ {}'.format(question.get('prompt', ''), answer))
        return {'kind': 'user', 'text': '\n\n'.join(lines) or '已回答问题'}
    if kind in ('children_done', 'child_problem'):
        ids = data.get('report_ids') or ([data['report_id']] if data.get('report_id') else [])
        titles = []
        if ids:
            with work.store.read() as connection:
                titles = [row['title'] for row in connection.execute(
                    'SELECT t.title FROM reports r JOIN tasks t ON t.id=r.task_id WHERE r.id IN ({}) ORDER BY r.id'.format(
                        ','.join('?' * len(ids))), ids)]
        label = '成员已汇报' if kind == 'children_done' else '成员汇报了问题'
        return {'kind': 'note', 'text': '{}：{}'.format(label, '、'.join(titles)) if titles else label}
    if kind == 'reopened':
        return {'kind': 'note', 'text': '负责人要求返工：' + data.get('feedback', '')}
    if kind == 'resumed':
        return {'kind': 'note', 'text': '你让目标继续'}
    return {'kind': 'note', 'text': '提醒继续工作'}


def _reports(work, report_ids):
    if not report_ids:
        return '(none)'
    with work.store.read() as connection:
        rows = connection.execute(
            'SELECT r.*, t.title, t.owner_key FROM reports r JOIN tasks t ON t.id=r.task_id WHERE r.id IN ({}) '
            'ORDER BY r.id'.format(','.join('?' * len(report_ids))), report_ids).fetchall()
    blocks = []
    for row in rows:
        block = '## Task #{} {} ({}) — {}\n{}'.format(row['task_id'], row['title'], row['owner_key'], row['outcome'],
                                                       row['summary'])
        outputs = json.loads(row['outputs_json'])
        if outputs:
            block += '\nOutputs: ' + ', '.join(outputs)
        if row['findings']:
            block += '\nFindings: ' + row['findings']
        if row['assumptions']:
            block += '\nAssumptions: ' + row['assumptions']
        blocks.append(block)
    return '\n\n'.join(blocks)

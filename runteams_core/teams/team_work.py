"""Goals, delegation, reports and wakes for lead-managed teams.

The lead decides what happens next; this module only keeps the facts
consistent: one owner and at most one run per task, reports as the only way
to finish delegated work, and event-driven wakes instead of polling.
"""
import json
import uuid

from runteams_core.foundation.contracts import ContractError
from runteams_core.storage.repository import utc_now
from runteams_core.teams import team_definition
from runteams_core.teams.team_store import (OPEN_STATES, OUTCOMES, dumps, event, loads, report_view,
                                            task_row, task_view)

RUN_RETRY_LIMIT = 2
CHECK_ATTEMPTS = 2
_TEXT_LIMITS = {'title': 200, 'brief': 20000, 'summary': 20000, 'findings': 20000, 'assumptions': 8000,
                'feedback': 20000, 'request': 20000}



def _require_market_access(definition):
    """A team rented from the market works only while its rental lasts.

    A host that knows the account's current rental decides (its receipt supersedes the end date frozen at
    installation, so a renewal works at once and a cancellation stops work); otherwise the frozen end date holds.
    """
    market = definition.get('market')
    if not market:
        return
    from runteams_core.storage.storage_context import current_provider
    host_check = getattr(current_provider(), 'check_team_market_access', None)
    if host_check is not None:
        host_check(market)
        return
    expiry = market.get('expires_at')
    if not expiry:
        return
    from datetime import datetime, timezone
    try:
        end = datetime.fromisoformat(expiry.replace('Z', '+00:00'))
        current = end.tzinfo is not None and end > datetime.now(timezone.utc)
    except ValueError:
        current = False
    if not current:
        raise ContractError('这个团队的租用已到期，请先在市场续租。')

class StaleRun(ContractError):
    """The run that called a tool is no longer the active run of its task."""


def _text(value, name, required=True):
    limit = _TEXT_LIMITS[name]
    if value is None and not required:
        return ''
    if not isinstance(value, str) or (required and not value.strip()) or len(value) > limit:
        raise ContractError('{} 无效或过长（上限 {} 字符）。'.format(name, limit))
    return value.strip()


def _operation(value):
    if value is None:
        return None
    if not isinstance(value, str) or str(uuid.UUID(value)) != value:
        raise ContractError('operation_id 必须是 UUID。')
    return value


class TeamWork:
    """Domain service. `definitions(team_key)` returns a validated team definition."""

    def __init__(self, store, definitions, workspace, checker=None):
        self.store = store
        self.definitions = definitions
        self.workspace = workspace
        self.checker = checker

    # -- idempotency -------------------------------------------------------
    def _replay(self, connection, operation_id, request):
        if operation_id is None:
            return None
        row = connection.execute('SELECT request_json,result_json FROM operations WHERE id=?',
                                 (operation_id,)).fetchone()
        if row is None:
            return None
        if json.loads(row['request_json']) != request:
            raise ContractError('同一个 operation_id 用于了不同的请求。')
        return json.loads(row['result_json'])

    def _remember(self, connection, operation_id, request, result):
        if operation_id is not None:
            connection.execute('INSERT INTO operations VALUES(?,?,?)', (operation_id, dumps(request), dumps(result)))
        return result

    # -- shared mechanics --------------------------------------------------
    def _wake(self, connection, task_id, kind, data=None):
        row = task_row(connection, task_id)
        if row['status'] in ('done', 'canceled'):
            return False
        connection.execute('INSERT INTO inbox(task_id,kind,data_json,created_at) VALUES(?,?,?,?)',
                           (task_id, kind, dumps(data or {}), utc_now()))
        if row['status'] == 'waiting':
            self._set(connection, task_id, status='pending', waiting=None)
        event(connection, task_id, 'task.woken', {'kind': kind})
        return True

    def _set(self, connection, task_id, **values):
        columns, parameters = [], []
        for name, value in values.items():
            column = {'waiting': 'waiting_json', 'goal': 'goal_json'}.get(name, name)
            if name in ('waiting', 'goal'):
                value = None if value is None else dumps(value)
            columns.append(column + '=?')
            parameters.append(value)
        columns += ['revision=revision+1', 'updated_at=?']
        parameters += [utc_now(), task_id]
        connection.execute('UPDATE tasks SET {} WHERE id=?'.format(','.join(columns)), parameters)

    def _goal(self, connection, task):
        goal_id = task['goal_id'] or task['id']
        return goal_id, loads(task_row(connection, goal_id)['goal_json'])

    def _active_run(self, connection, run_id, *, owner_kind=None):
        run = connection.execute('SELECT * FROM runs WHERE id=?', (run_id,)).fetchone()
        if run is None or run['state'] != 'running':
            raise StaleRun('这次执行已经结束，不能再修改任务。')
        task = task_row(connection, run['task_id'])
        if owner_kind == 'lead' and task['owner_kind'] != 'lead':
            raise ContractError('只有负责人可以使用这项操作。')
        if owner_kind == 'member' and task['owner_kind'] != 'member':
            raise ContractError('这项操作只用于成员任务。')
        return run, task

    def _children(self, connection, task_id):
        return connection.execute('SELECT * FROM tasks WHERE parent_id=? ORDER BY id', (task_id,)).fetchall()

    def _latest_report(self, connection, task_id):
        return connection.execute('SELECT * FROM reports WHERE task_id=? ORDER BY id DESC LIMIT 1',
                                  (task_id,)).fetchone()

    # -- user: goals -------------------------------------------------------
    def create_goal(self, team_key, request, *, title=None, operation_id=None):
        definition = self.definitions(team_key)
        _require_market_access(definition)
        request_text = _text(request, 'request')
        title = _text(title or request_text.splitlines()[0][:80], 'title')
        operation_id = _operation(operation_id)
        key = {'op': 'create_goal', 'team': team_key, 'request': request_text, 'title': title}
        with self.store.write() as connection:
            previous = self._replay(connection, operation_id, key)
            if previous is not None:
                return previous
            limits = definition['limits']
            goal = {'request': request_text, 'acceptance': [], 'playbook': None, 'rounds': 0,
                    'max_rounds': limits['max_rounds'],
                    'max_parallel': limits['max_parallel'], 'paused': None, 'corrections': {}}
            now = utc_now()
            task_id = connection.execute(
                'INSERT INTO tasks(team_key,owner_kind,owner_key,title,brief,status,goal_json,created_at,updated_at) '
                'VALUES(?,?,?,?,?,?,?,?,?)',
                (definition['key'], 'lead', 'lead', title, request_text, 'pending', dumps(goal), now, now)).lastrowid
            connection.execute('UPDATE tasks SET goal_id=id WHERE id=?', (task_id,))
            self._wake(connection, task_id, 'assigned', {'request': request_text})
            event(connection, task_id, 'goal.created', {'team_key': definition['key'], 'title': title})
            self.workspace.prepare(task_id, task_id)
            return self._remember(connection, operation_id, key, {'goal_id': task_id})

    def message(self, task_id, text, *, operation_id=None):
        """The user writes to a task. A finished goal reopens; a finished member task is reopened."""
        text = _text(text, 'feedback')
        operation_id = _operation(operation_id)
        key = {'op': 'message', 'task_id': task_id, 'text': text}
        with self.store.write() as connection:
            previous = self._replay(connection, operation_id, key)
            if previous is not None:
                return previous
            row = task_row(connection, task_id)
            if row['status'] == 'canceled':
                raise ContractError('任务已取消。')
            goal_id, goal = self._goal(connection, row)
            goal_row = task_row(connection, goal_id)
            if row['owner_kind'] == 'member' and goal_row['status'] in ('done', 'canceled'):
                raise ContractError('目标已经结束，请把新的要求发给负责人。')
            if row['status'] == 'done':
                self._set(connection, task_id, status='pending', finished_at=None)
                if row['owner_kind'] == 'member' and row['parent_id']:
                    self._add_waiting(connection, row['parent_id'], task_id)
            if row['owner_kind'] == 'lead' and (goal.get('paused') or goal.get('progress_summary')):
                goal.pop('progress_summary', None)
                goal['paused'] = None
                self._set(connection, goal_id, goal=goal)
            self._wake(connection, task_id, 'message', {'text': text, 'from': 'user'})
            event(connection, task_id, 'task.user_message', {})
            return self._remember(connection, operation_id, key, {'task_id': task_id})

    def answer(self, question_id, answers, *, operation_id=None):
        if not isinstance(answers, dict) or not answers:
            raise ContractError('回答无效。')
        operation_id = _operation(operation_id)
        key = {'op': 'answer', 'question_id': question_id, 'answers': answers}
        with self.store.write() as connection:
            previous = self._replay(connection, operation_id, key)
            if previous is not None:
                return previous
            row = connection.execute('SELECT * FROM questions WHERE id=?', (question_id,)).fetchone()
            if row is None or row['answer_json'] is not None:
                raise ContractError('这个问题不存在或已经回答。')
            connection.execute('UPDATE questions SET answer_json=?,answered_at=? WHERE id=?',
                               (dumps(answers), utc_now(), question_id))
            self._wake(connection, row['task_id'], 'user_reply',
                       {'question_id': question_id, 'questions': loads(row['questions_json']), 'answers': answers})
            return self._remember(connection, operation_id, key, {'question_id': question_id})

    def resume_goal(self, goal_id, *, extra_rounds=0):
        with self.store.write() as connection:
            row = task_row(connection, goal_id)
            goal = loads(row['goal_json'])
            if goal is None:
                raise ContractError('只有目标可以继续。')
            goal['max_rounds'] += max(0, int(extra_rounds))
            goal['paused'] = None
            self._set(connection, goal_id, goal=goal)
            self._wake(connection, goal_id, 'resumed', {})
            event(connection, goal_id, 'goal.resumed', {'extra_rounds': extra_rounds})

    def pause_goal(self, goal_id):
        """The user stops the goal: no new runs start until it is resumed."""
        with self.store.write() as connection:
            row = task_row(connection, goal_id)
            goal = loads(row['goal_json'])
            if goal is None:
                raise ContractError('只有目标可以暂停。')
            if row['status'] in ('done', 'canceled') or goal.get('paused'):
                return
            goal['paused'] = 'user'
            self._set(connection, goal_id, goal=goal)
            event(connection, goal_id, 'goal.paused', {'reason': 'user'})

    def goal_paused(self, goal_id):
        with self.store.read() as connection:
            return bool(loads(task_row(connection, goal_id)['goal_json']).get('paused'))

    def cancel(self, task_id, reason=''):
        with self.store.write() as connection:
            self._cancel(connection, task_id, reason)

    def _cancel(self, connection, task_id, reason):
        row = task_row(connection, task_id)
        if row['status'] in ('done', 'canceled'):
            return
        for child in self._children(connection, task_id):
            self._cancel(connection, child['id'], reason)
        self._set(connection, task_id, status='canceled', waiting=None, finished_at=utc_now())
        connection.execute('DELETE FROM inbox WHERE task_id=? AND run_id IS NULL', (task_id,))
        event(connection, task_id, 'task.canceled', {'reason': reason})
        if row['parent_id']:
            self._after_child_settled(connection, task_row(connection, row['parent_id']), row)

    # -- lead operations ---------------------------------------------------
    def plan(self, run_id, *, acceptance=None, playbook=None, summary=None):
        with self.store.write() as connection:
            _, task = self._active_run(connection, run_id, owner_kind='lead')
            goal = loads(task['goal_json'])
            if summary is not None:
                goal['progress_summary'] = ' '.join(_text(summary, 'summary').split())[:200]
            if acceptance is not None:
                if (not isinstance(acceptance, list) or len(acceptance) > 30
                        or not all(isinstance(item, str) and 0 < len(item.strip()) <= 500 for item in acceptance)):
                    raise ContractError('验收标准必须是 1–30 条短句。')
                goal['acceptance'] = [item.strip() for item in acceptance]
            if playbook is not None:
                team_definition.playbook(self.definitions(task['team_key']), playbook)
                goal['playbook'] = playbook
            self._set(connection, task['id'], goal=goal)
            event(connection, task['id'], 'goal.planned', {'acceptance': goal['acceptance'], 'playbook': goal['playbook']})
            return {'acceptance': goal['acceptance'], 'playbook': goal['playbook']}

    def delegate(self, run_id, tasks, *, operation_id=None, summary=None):
        if not isinstance(tasks, list) or not 1 <= len(tasks) <= 30:
            raise ContractError('一次派出 1–30 个任务。')
        operation_id = _operation(operation_id)
        key = {'op': 'delegate', 'run_id': run_id, 'tasks': tasks}
        if summary is not None:
            key['summary'] = ' '.join(_text(summary, 'summary').split())[:200]
        with self.store.write() as connection:
            previous = self._replay(connection, operation_id, key)
            if previous is not None:
                return previous
            _, lead = self._active_run(connection, run_id, owner_kind='lead')
            definition = self.definitions(lead['team_key'])
            existing = {row['id']: row for row in self._children(connection, lead['id'])}
            refs, created = {}, []
            for index, item in enumerate(tasks):
                if not isinstance(item, dict):
                    raise ContractError('第 {} 个任务无效。'.format(index + 1))
                ref = item.get('ref') or 'task-{}'.format(index + 1)
                if not isinstance(ref, str) or ref in refs:
                    raise ContractError('任务 ref 重复或无效：{}'.format(ref))
                member = team_definition.member(definition, item.get('member'))
                depends = []
                for dependency in item.get('depends_on') or []:
                    if isinstance(dependency, str) and dependency in refs:
                        depends.append(refs[dependency])
                    elif type(dependency) is int and dependency in existing:
                        depends.append(dependency)
                    else:
                        raise ContractError('前置任务必须是本次更早的 ref 或这个目标已有的任务：{}'.format(dependency))
                check = None
                if item.get('check') is not None:
                    playbook = loads(lead['goal_json']).get('playbook')
                    if not playbook:
                        raise ContractError('交付检查来自剧本，请先用 plan 选择剧本。')
                    checks = {entry['key']: entry for entry in team_definition.playbook(definition, playbook)['checks']}
                    if item['check'] not in checks:
                        raise ContractError('剧本里没有这个交付检查：{}'.format(item['check']))
                    check = checks[item['check']]
                now = utc_now()
                task_id = connection.execute(
                    'INSERT INTO tasks(team_key,goal_id,parent_id,owner_kind,owner_key,title,brief,status,'
                    'depends_on_json,check_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                    (lead['team_key'], lead['goal_id'], lead['id'], 'member', member['key'],
                     _text(item.get('title'), 'title'), _text(item.get('brief'), 'brief'), 'pending',
                     dumps(sorted(set(depends))), None if check is None else dumps(check), now, now)).lastrowid
                refs[ref] = task_id
                created.append({'ref': ref, 'task_id': task_id, 'member': member['key']})
                self.workspace.prepare(lead['goal_id'], task_id)
                event(connection, task_id, 'task.delegated', {'member': member['key'], 'parent_id': lead['id']})
                if self._dependencies_done(connection, depends):
                    self._wake(connection, task_id, 'assigned', {})
            if summary is not None:
                goal = loads(lead['goal_json'])
                goal['progress_summary'] = key['summary']
                self._set(connection, lead['id'], goal=goal)
            return self._remember(connection, operation_id, key, {'tasks': created})

    def _dependencies_done(self, connection, depends):
        if not depends:
            return True
        rows = connection.execute('SELECT status FROM tasks WHERE id IN ({})'.format(','.join('?' * len(depends))),
                                  depends).fetchall()
        return all(row['status'] in ('done', 'canceled') for row in rows)

    def reopen(self, run_id, task_id, feedback):
        feedback = _text(feedback, 'feedback')
        with self.store.write() as connection:
            _, lead = self._active_run(connection, run_id, owner_kind='lead')
            row = task_row(connection, task_id)
            if row['parent_id'] != lead['id']:
                raise ContractError('只能重新打开自己派出的任务。')
            if row['status'] == 'canceled':
                raise ContractError('任务已取消，请重新派一个任务。')
            if row['status'] == 'done':
                self._set(connection, task_id, status='pending', finished_at=None)
            self._wake(connection, task_id, 'reopened', {'feedback': feedback})
            event(connection, task_id, 'task.reopened', {'by': 'lead'})
            return {'task_id': task_id}

    def cancel_child(self, run_id, task_id, reason):
        with self.store.write() as connection:
            _, lead = self._active_run(connection, run_id, owner_kind='lead')
            if task_row(connection, task_id)['parent_id'] != lead['id']:
                raise ContractError('只能取消自己派出的任务。')
            self._cancel(connection, task_id, _text(reason, 'feedback'))
            return {'task_id': task_id}

    def ask_user(self, run_id, questions, *, task_id=None):
        if (not isinstance(questions, list) or not 1 <= len(questions) <= 8
                or not all(isinstance(item, dict) and isinstance(item.get('prompt'), str) and item['prompt'].strip()
                           for item in questions)):
            raise ContractError('一次提出 1–8 个问题，每个问题都要有 prompt。')
        with self.store.write() as connection:
            _, lead = self._active_run(connection, run_id, owner_kind='lead')
            if task_id is not None:
                if type(task_id) is not int or task_row(connection, task_id)['parent_id'] != lead['id']:
                    raise ContractError('问题只能关联当前目标下的成员任务。')
            questions = [{k: v for k, v in q.items() if k != 'member_task_id'} for q in questions]
            if task_id is not None:
                for question in questions:
                    question['member_task_id'] = task_id
            question_id = connection.execute(
                'INSERT INTO questions(task_id,questions_json,created_at) VALUES(?,?,?)',
                (lead['id'], dumps(questions), utc_now())).lastrowid
            event(connection, lead['id'], 'goal.question', {'question_id': question_id})
            return {'question_id': question_id}

    def complete_goal(self, run_id, summary, outputs=(), outcome='complete'):
        with self.store.write() as connection:
            run, lead = self._active_run(connection, run_id, owner_kind='lead')
            open_children = [row['id'] for row in self._children(connection, lead['id']) if row['status'] in OPEN_STATES]
            if open_children:
                raise ContractError('还有未完成的任务 {}，先等待、取消或重新安排它们。'.format(open_children))
            return self._accept_report(connection, run, task_view(lead), outcome, summary, outputs, '', '')

    def overview(self, task_id):
        with self.store.read() as connection:
            row = task_row(connection, task_id)
            goal_id, goal = self._goal(connection, row)
            spent = dict(connection.execute(
                'SELECT r.task_id, SUM(r.tokens) FROM runs r JOIN tasks t ON t.id=r.task_id WHERE t.goal_id=? '
                'GROUP BY r.task_id', (goal_id,)).fetchall())
            children = []
            for child in self._children(connection, row['id']):
                report = self._latest_report(connection, child['id'])
                children.append({**task_view(child), 'tokens': spent.get(child['id'], 0), 'report': None if report is None else report_view(report)})
            questions = [
                {'id': item['id'], 'questions': loads(item['questions_json']), 'answers': loads(item['answer_json'])}
                for item in connection.execute('SELECT * FROM questions WHERE task_id=? ORDER BY id', (goal_id,))]
            report = self._latest_report(connection, row['id'])
            return {'task': {**task_view(row), 'tokens': spent.get(row['id'], 0)}, 'goal': goal,
                    'tokens': sum(spent.values()), 'children': children, 'questions': questions,
                    'report': None if report is None else report_view(report),
                    'workspace': self.workspace.index(goal_id)}

    def member_tokens(self, team_key):
        """Tokens each member of a team, and its lead, has spent on all of the team's tasks."""
        with self.store.read() as connection:
            return dict(connection.execute(
                'SELECT t.owner_key, SUM(r.tokens) FROM runs r JOIN tasks t ON t.id=r.task_id WHERE t.team_key=? '
                'GROUP BY t.owner_key', (team_key,)).fetchall())

    def goals(self, team_key=None, limit=100, *, board=False):
        """Goal rows for the team page: progress, what it waits for and open questions."""
        with self.store.read() as connection:
            rows = connection.execute(
                'SELECT * FROM tasks WHERE parent_id IS NULL AND (? IS NULL OR team_key=?) ORDER BY id DESC LIMIT ?',
                (team_key, team_key, -1 if board and team_key else int(limit))).fetchall()
            # Three reads per refresh, independent of the number of visible goals.
            ids = dumps([row['id'] for row in rows])
            children, reports, questions = {}, {}, {}
            for item in connection.execute(
                    'SELECT t.id,t.parent_id,t.owner_kind,t.owner_key,t.title,t.status,t.chat_id,t.updated_at, '
                    't.depends_on_json,t.waiting_json,r.outcome,substr(r.summary,1,200) AS summary, '
                    'CASE WHEN t.parent_id IS NULL THEN r.outputs_json END AS outputs_json '
                    'FROM tasks t LEFT JOIN reports r ON r.id=('
                    "SELECT max(id) FROM reports WHERE task_id=t.id AND t.status='done') "
                    'WHERE t.goal_id IN (SELECT value FROM json_each(?)) ORDER BY t.id', (ids,)):
                if item['parent_id'] is None:
                    if item['outcome']:
                        reports[item['id']] = item
                    continue
                child = {key: item[key] for key in ('id', 'owner_kind', 'owner_key', 'title', 'status',
                                                     'outcome', 'chat_id', 'updated_at')}
                child.update(depends_on=loads(item['depends_on_json'], []), waiting=loads(item['waiting_json']),
                             summary=item['summary'] or '')
                children.setdefault(item['parent_id'], []).append(child)
            for item in connection.execute(
                    'SELECT task_id, questions_json FROM questions WHERE answer_json IS NULL '
                    'AND task_id IN (SELECT value FROM json_each(?)) ORDER BY id', (ids,)):
                questions.setdefault(item['task_id'], []).append(loads(item['questions_json'])[0])
            items = []
            for row in rows:
                goal_id = row['id']
                tasks = children.get(goal_id, [])
                counts = dict.fromkeys(('pending', 'working', 'waiting', 'done', 'canceled'), 0)
                for child in tasks:
                    counts[child['status']] += 1
                goal = loads(row['goal_json'])
                pending = questions.get(goal_id, [])
                report = reports.get(goal_id)
                outputs = loads(report['outputs_json'], []) if report else []
                result = task_view(row)
                if board:
                    # The drawer fetches the brief and the full goal only when opened.
                    for field in ('brief', 'goal', 'check', 'depends_on'):
                        result.pop(field)
                items.append({**result, 'progress': counts, 'children': tasks, 'open_questions': len(pending),
                              'question': pending[0]['prompt'][:200] if pending else '',
                              'question_task_ids': [q['member_task_id'] for q in pending if q.get('member_task_id')],
                              'progress_summary': report['summary'] if report else goal.get('progress_summary', ''),
                              'delivery': outputs[0] if outputs else '',
                              'paused': goal.get('paused'), 'rounds': goal['rounds'], 'max_rounds': goal['max_rounds']})
            return items

    def record_prompt(self, run_id, prompt):
        """Keep the turn text a run sent, so the task conversation can show it in user terms."""
        with self.store.write() as connection:
            connection.execute("UPDATE runs SET wake_json=json_set(wake_json,'$.prompt',?) WHERE id=?",
                               (str(prompt), run_id))

    def runs(self, task_id):
        """Runs of one task, oldest first, with the wake items and prompt each one started from."""
        with self.store.read() as connection:
            rows = connection.execute('SELECT id, wake_json FROM runs WHERE task_id=? ORDER BY id', (task_id,))
            return [{'id': row['id'], **loads(row['wake_json'])} for row in rows]

    def report(self, task_id):
        with self.store.read() as connection:
            rows = connection.execute('SELECT * FROM reports WHERE task_id=? ORDER BY id', (task_id,)).fetchall()
            return [report_view(row) for row in rows]

    # -- member operations -------------------------------------------------
    def submit(self, run_id, outcome, summary, outputs=(), findings='', assumptions=''):
        with self.store.write() as connection:
            run, task = self._active_run(connection, run_id, owner_kind='member')
            return self._accept_report(connection, run, task_view(task), outcome, summary, outputs, findings,
                                       assumptions)

    def _accept_report(self, connection, run, task, outcome, summary, outputs, findings, assumptions):
        if outcome not in OUTCOMES:
            raise ContractError('outcome 只能是 complete、partial 或 failed。')
        summary = _text(summary, 'summary')
        findings = _text(findings or None, 'findings', required=False)
        assumptions = _text(assumptions or None, 'assumptions', required=False)
        if not isinstance(outputs, (list, tuple)) or len(outputs) > 200:
            raise ContractError('outputs 必须是产出路径列表。')
        outputs = [self.workspace.check_output(task, item) for item in outputs]
        check = self._check(connection, run, task, outcome)
        if check is not None and not check['passed']:
            if check['attempt'] < CHECK_ATTEMPTS:
                # The tool call fails; the agent fixes the problem in this same run.
                raise ContractError('交付检查没有通过（第 {} 次），请修正后重新提交：\n{}'.format(
                    check['attempt'], check['output']))
            if outcome == 'complete':
                outcome = 'partial'
            findings = (findings + '\n\n' if findings else '') + '交付检查仍未通过：' + check['output'][:4000]
        report_id = connection.execute(
            'INSERT INTO reports(task_id,run_id,outcome,summary,outputs_json,findings,assumptions,check_json,created_at) '
            'VALUES(?,?,?,?,?,?,?,?,?)',
            (task['id'], run['id'], outcome, summary, dumps(outputs), findings, assumptions,
             None if check is None else dumps(check), utc_now())).lastrowid
        connection.execute('UPDATE runs SET submitted=1 WHERE id=?', (run['id'],))
        self._finish_task(connection, task['id'], report_id, outcome)
        return {'report_id': report_id, 'outcome': outcome}

    def _check(self, connection, run, task, outcome):
        spec = task['check']
        if task['owner_kind'] == 'lead':
            # The goal itself runs the playbook check named "deliverable", if any.
            playbook = (task['goal'] or {}).get('playbook')
            if playbook:
                checks = team_definition.playbook(self.definitions(task['team_key']), playbook)['checks']
                spec = next((item for item in checks if item['key'] == 'deliverable'), None)
        if spec is None or outcome == 'failed' or self.checker is None:
            return None
        wake = loads(run['wake_json'], {})
        attempt = wake.get('check_attempts', 0) + 1
        wake['check_attempts'] = attempt
        connection.execute('UPDATE runs SET wake_json=? WHERE id=?', (dumps(wake), run['id']))
        result = self.checker(spec, task, self.workspace.goal(task['goal_id']))
        event(connection, task['id'], 'task.checked', {'key': spec['key'], 'passed': bool(result['passed'])})
        # The failed attempt count must survive the rejected tool call.
        connection.execute('COMMIT')
        connection.execute('BEGIN IMMEDIATE')
        return {'key': spec['key'], 'passed': bool(result['passed']), 'output': str(result.get('output', ''))[:20000],
                'attempt': attempt}

    def _finish_task(self, connection, task_id, report_id, outcome):
        self._set(connection, task_id, status='done', waiting=None, finished_at=utc_now())
        connection.execute('DELETE FROM inbox WHERE task_id=? AND run_id IS NULL', (task_id,))
        row = task_row(connection, task_id)
        event(connection, task_id, 'task.reported', {'report_id': report_id, 'outcome': outcome})
        if row['parent_id'] is None:
            return
        # Dependents in the same goal start once all their prerequisites settled.
        for other in connection.execute(
                "SELECT * FROM tasks WHERE goal_id=? AND status='pending' AND id!=?", (row['goal_id'], task_id)):
            depends = loads(other['depends_on_json'], [])
            if task_id in depends and self._dependencies_done(connection, depends):
                self._wake(connection, other['id'], 'assigned', {'after': depends})
        parent = task_row(connection, row['parent_id'])
        if outcome != 'complete':
            self._wake(connection, parent['id'], 'child_problem', {'task_id': task_id, 'report_id': report_id})
            connection.execute('UPDATE reports SET delivered_to_parent=1 WHERE id=?', (report_id,))
        self._after_child_settled(connection, parent, row)

    def _add_waiting(self, connection, parent_id, child_id):
        parent = task_row(connection, parent_id)
        waiting = loads(parent['waiting_json'])
        if waiting and waiting.get('kind') == 'children' and child_id not in waiting['task_ids']:
            waiting['task_ids'].append(child_id)
            self._set(connection, parent_id, waiting=waiting)

    def _after_child_settled(self, connection, parent, child):
        """Wake the lead once when everything it waits for has settled."""
        if parent['status'] in ('done', 'canceled'):
            return
        waiting = loads(parent['waiting_json'])
        if waiting and waiting.get('kind') == 'children':
            if child['id'] not in waiting['task_ids']:
                return
            ids = waiting['task_ids']
        elif parent['status'] == 'pending':
            # Already woken (for example by a problem report) but not yet running:
            # deliver the rest of the group in that same wake.
            ids = [row['id'] for row in self._children(connection, parent['id'])]
        else:
            return
        rows = connection.execute('SELECT id,status FROM tasks WHERE id IN ({})'.format(','.join('?' * len(ids))),
                                  ids).fetchall()
        if any(row['status'] in OPEN_STATES for row in rows):
            return
        reports = [row['id'] for row in connection.execute(
            'SELECT r.id FROM reports r JOIN tasks t ON t.id=r.task_id WHERE t.parent_id=? '
            'AND r.delivered_to_parent=0 ORDER BY r.id', (parent['id'],))]
        if not reports and parent['status'] == 'pending':
            return
        connection.execute('UPDATE reports SET delivered_to_parent=1 WHERE id IN ({})'.format(','.join('?' * len(reports))),
                           reports)
        self._wake(connection, parent['id'], 'children_done', {'task_ids': ids, 'report_ids': reports})

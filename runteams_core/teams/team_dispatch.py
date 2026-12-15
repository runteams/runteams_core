"""Choose runnable tasks, open their runs and settle them afterwards.

A task runs when it has unread wake items, no active run, and its goal is
neither paused nor over its concurrency share. The executor that drives the
model turn lives outside this module.
"""
from runteams_core.storage.repository import utc_now
from runteams_core.teams.team_store import OPEN_STATES, dumps, event, loads, task_row, task_view
from runteams_core.teams.team_work import BUDGET_WARNING, RUN_RETRY_LIMIT

DEFAULT_PARALLEL = 4


def claim(work, limit=DEFAULT_PARALLEL):
    """Open up to `limit` concurrent runs in total; returns the new run descriptors."""
    claimed = []
    with work.store.write() as connection:
        running = connection.execute("SELECT COUNT(*) FROM runs WHERE state='running'").fetchone()[0]
        candidates = connection.execute(
            "SELECT t.*, MIN(i.id) AS first_wake FROM tasks t JOIN inbox i ON i.task_id=t.id AND i.run_id IS NULL "
            "WHERE t.status IN ('pending','waiting') "
            "AND NOT EXISTS(SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.state='running') "
            "GROUP BY t.id ORDER BY first_wake").fetchall()
        per_goal = {}
        for row in connection.execute(
                "SELECT t.goal_id, COUNT(*) AS n FROM runs r JOIN tasks t ON t.id=r.task_id "
                "WHERE r.state='running' GROUP BY t.goal_id"):
            per_goal[row['goal_id']] = row['n']
        for row in candidates:
            if running >= limit:
                break
            goal_row = task_row(connection, row['goal_id'])
            goal = loads(goal_row['goal_json'])
            if goal_row['status'] == 'canceled' or goal.get('paused'):
                continue
            if per_goal.get(row['goal_id'], 0) >= goal['max_parallel']:
                continue
            if row['owner_kind'] == 'lead':
                if goal['rounds'] >= goal['max_rounds']:
                    _pause(work, connection, row['goal_id'], goal, 'rounds')
                    continue
                goal['rounds'] += 1
                work._set(connection, row['goal_id'], goal=goal)
            items = [{'id': item['id'], 'kind': item['kind'], 'data': loads(item['data_json'])}
                     for item in connection.execute(
                         'SELECT * FROM inbox WHERE task_id=? AND run_id IS NULL ORDER BY id', (row['id'],))]
            run_id = connection.execute(
                "INSERT INTO runs(task_id,state,wake_json,started_at) VALUES(?,?,?,?)",
                (row['id'], 'running', dumps({'items': items}), utc_now())).lastrowid
            connection.execute('UPDATE inbox SET run_id=? WHERE task_id=? AND run_id IS NULL', (run_id, row['id']))
            work._set(connection, row['id'], status='working', waiting=None)
            event(connection, row['id'], 'run.started', {'run_id': run_id, 'wakes': [item['kind'] for item in items]})
            running += 1
            per_goal[row['goal_id']] = per_goal.get(row['goal_id'], 0) + 1
            fresh = task_view(task_row(connection, row['id']))
            claimed.append({'run_id': run_id, 'task': fresh, 'items': items,
                            'goal': loads(task_row(connection, row['goal_id'])['goal_json'])})
    return claimed


def _pause(work, connection, goal_id, goal, reason):
    goal['paused'] = reason
    work._set(connection, goal_id, goal=goal)
    event(connection, goal_id, 'goal.paused', {'reason': reason})


def finish(work, run_id, *, error=None, tokens=0):
    """Close a run and settle what its task waits for next."""
    with work.store.write() as connection:
        run = connection.execute('SELECT * FROM runs WHERE id=?', (run_id,)).fetchone()
        if run is None or run['state'] != 'running':
            return
        connection.execute('UPDATE runs SET state=?,error=?,tokens=?,finished_at=? WHERE id=?',
                           ('failed' if error else 'finished', str(error or '')[:4000], int(tokens or 0),
                            utc_now(), run_id))
        task = task_row(connection, run['task_id'])
        goal_row = task_row(connection, task['goal_id'])
        goal = loads(goal_row['goal_json'])
        goal['tokens'] += int(tokens or 0)
        if goal['budget_tokens'] and goal['tokens'] >= goal['budget_tokens'] and not goal.get('paused'):
            work._set(connection, goal_row['id'], goal=goal)
            _pause(work, connection, goal_row['id'], goal, 'budget')
        else:
            work._set(connection, goal_row['id'], goal=goal)
        event(connection, task['id'], 'run.finished', {'run_id': run_id, 'error': bool(error), 'tokens': tokens})
        task = task_row(connection, task['id'])
        if task['status'] not in OPEN_STATES:
            return
        if task['status'] == 'working':
            # Settlement below decides what it waits for; until then it is runnable again.
            work._set(connection, task['id'], status='pending')
            task = task_row(connection, task['id'])
        corrections = goal.setdefault('corrections', {})
        if error and not run['submitted']:
            key = 'retry:{}'.format(task['id'])
            if corrections.get(key, 0) < RUN_RETRY_LIMIT:
                corrections[key] = corrections.get(key, 0) + 1
                work._set(connection, goal_row['id'], goal=goal)
                work._wake(connection, task['id'], 'retry', {'error': str(error)[:2000]})
                return
        if task['owner_kind'] == 'member':
            _settle_member(work, connection, task, goal_row['id'], goal, run, error)
        else:
            _settle_lead(work, connection, task, goal, error)


def _settle_member(work, connection, task, goal_id, goal, run, error):
    if _has_wakes(connection, task['id']):
        work._set(connection, task['id'], status='pending')
        return
    key = 'report:{}'.format(task['id'])
    if not goal['corrections'].get(key):
        goal['corrections'][key] = 1
        work._set(connection, goal_id, goal=goal)
        work._wake(connection, task['id'], 'missing_report', {})
        return
    # Second silent ending: record it truthfully so the lead can decide.
    summary = '执行结束但没有提交汇报。' + ('最后的错误：' + str(error)[:2000] if error else '')
    report_id = connection.execute(
        'INSERT INTO reports(task_id,run_id,outcome,summary,outputs_json,created_at) VALUES(?,?,?,?,?,?)',
        (task['id'], run['id'], 'failed', summary, '[]', utc_now())).lastrowid
    work._finish_task(connection, task['id'], report_id, 'failed')


def _settle_lead(work, connection, task, goal, error):
    if _has_wakes(connection, task['id']):
        work._set(connection, task['id'], status='pending')
        return
    question = connection.execute(
        'SELECT id FROM questions WHERE task_id=? AND answer_json IS NULL ORDER BY id DESC LIMIT 1',
        (task['id'],)).fetchone()
    if question is not None:
        work._set(connection, task['id'], status='waiting', waiting={'kind': 'user', 'question_id': question['id']})
        return
    children = connection.execute('SELECT id,status FROM tasks WHERE parent_id=?', (task['id'],)).fetchall()
    open_ids = [row['id'] for row in children if row['status'] in OPEN_STATES]
    if open_ids:
        work._set(connection, task['id'], status='waiting', waiting={'kind': 'children', 'task_ids': open_ids})
        return
    undelivered = connection.execute(
        'SELECT r.id FROM reports r JOIN tasks t ON t.id=r.task_id WHERE t.parent_id=? AND r.delivered_to_parent=0',
        (task['id'],)).fetchall()
    if undelivered:
        ids = [row['id'] for row in undelivered]
        connection.execute('UPDATE reports SET delivered_to_parent=1 WHERE id IN ({})'.format(','.join('?' * len(ids))), ids)
        work._wake(connection, task['id'], 'children_done', {'task_ids': [], 'report_ids': ids})
        return
    key = 'idle:{}'.format(task['id'])
    if not goal['corrections'].get(key):
        goal['corrections'][key] = 1
        work._set(connection, task['id'], goal=goal)
        work._wake(connection, task['id'], 'idle', {})
        return
    work._set(connection, task['id'], status='waiting', waiting={'kind': 'stalled'})
    event(connection, task['id'], 'goal.stalled', {})


def _has_wakes(connection, task_id):
    return connection.execute('SELECT 1 FROM inbox WHERE task_id=? AND run_id IS NULL LIMIT 1',
                              (task_id,)).fetchone() is not None


def recover(work):
    """Runs left open by a stopped process end as interrupted and get one retry."""
    with work.store.read() as connection:
        ids = [row['id'] for row in connection.execute("SELECT id FROM runs WHERE state='running'")]
    for run_id in ids:
        finish(work, run_id, error='应用退出时执行中断')


def budget_state(goal):
    if not goal.get('budget_tokens'):
        return 'unlimited'
    used = goal['tokens'] / goal['budget_tokens']
    return 'exhausted' if used >= 1 else 'warning' if used >= BUDGET_WARNING else 'ok'

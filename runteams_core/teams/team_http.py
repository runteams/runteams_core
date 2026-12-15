"""Framework-neutral HTTP handlers for team goals. Hosts map them onto their router.

Each handler returns (payload, status) or None when the path is not a team route.
"""
import re

from runteams_core.foundation.contracts import ContractError
from runteams_core.teams import team_runtime

_TASK = re.compile(r'^/api/teams/tasks/([1-9][0-9]*)(?:/(message|cancel))?$')
_QUESTION = re.compile(r'^/api/teams/questions/([1-9][0-9]*)/answer$')
_RESUME = re.compile(r'^/api/teams/goals/([1-9][0-9]*)/resume$')
_FILE = re.compile(r'^/api/teams/goals/([1-9][0-9]*)/file$')
_TEAM = re.compile(r'^/api/teams/t/([a-z][a-z0-9-]{0,79})(?:/(delete))?$')


def handles(path):
    return path == '/api/teams' or path.startswith('/api/teams/')


def get(path, query, *, wake=lambda: None):
    if not handles(path):
        return None
    try:
        if path == '/api/teams':
            return {'teams': team_runtime.services().catalog.list()}, 200
        match = _TEAM.fullmatch(path)
        if match and not match.group(2):
            items = [item for item in team_runtime.services().catalog.list()
                     if item['definition']['key'] == match.group(1)]
            if not items:
                return {'error': '团队不存在。'}, 404
            return items[0], 200
        work = team_runtime.service()
        match = _FILE.fullmatch(path)
        if match:
            goal_id = int(match.group(1))
            work.overview(goal_id)
            return work.workspace.read(goal_id, (query.get('path') or [''])[0]), 200
        if path == '/api/teams/goals':
            team = (query.get('team') or [None])[0]
            return {'goals': work.goals(team)}, 200
        match = _TASK.fullmatch(path)
        if match and not match.group(2):
            task_id = int(match.group(1))
            overview = work.overview(task_id)
            overview['reports'] = work.report(task_id)
            return overview, 200
    except PermissionError as error:
        return {'error': str(error)}, 403
    except ContractError as error:
        return {'error': str(error)}, 404
    return {'error': '团队接口不存在。'}, 404


def post(path, body, *, wake=lambda: None):
    if not handles(path):
        return None
    body = body if isinstance(body, dict) else {}
    try:
        catalog = team_runtime.services().catalog
        if path == '/api/teams':
            return catalog.create(body.get('definition'), operation_id=body.get('operation_id')), 200
        match = _TEAM.fullmatch(path)
        if match and match.group(2) == 'delete':
            return catalog.delete(match.group(1)), 200
        if match:
            return catalog.update(match.group(1), body.get('definition'), revision=body.get('revision')), 200
        work = team_runtime.service()
        if path == '/api/teams/goals':
            result = work.create_goal(body.get('team'), body.get('request'), title=body.get('title'),
                                      operation_id=body.get('operation_id'))
            wake()
            return result, 200
        match = _TASK.fullmatch(path)
        if match and match.group(2) == 'message':
            result = work.message(int(match.group(1)), body.get('text'), operation_id=body.get('operation_id'))
            wake()
            return result, 200
        if match and match.group(2) == 'cancel':
            work.cancel(int(match.group(1)), str(body.get('reason') or '用户取消'))
            wake()
            return {'task_id': int(match.group(1))}, 200
        match = _QUESTION.fullmatch(path)
        if match:
            result = work.answer(int(match.group(1)), body.get('answers'), operation_id=body.get('operation_id'))
            wake()
            return result, 200
        match = _RESUME.fullmatch(path)
        if match:
            work.resume_goal(int(match.group(1)), extra_rounds=int(body.get('extra_rounds') or 0),
                             extra_tokens=int(body.get('extra_tokens') or 0))
            wake()
            return {'goal_id': int(match.group(1))}, 200
    except PermissionError as error:
        return {'error': str(error)}, 403
    except (ContractError, ValueError, TypeError) as error:
        return {'error': str(error)}, 400
    return {'error': '团队接口不存在。'}, 404


def dispatch(method, path, data, *, wake=lambda: None):
    """Hosts whose router signals failures by raising (the community app)."""
    data = data if isinstance(data, dict) else {}
    if method == 'GET':
        result = get(path, {key: [value] for key, value in data.items()}, wake=wake)
    elif method == 'POST':
        result = post(path, data, wake=wake)
    else:
        result = ({'error': '团队接口不支持这个方法。'}, 405)
    payload, status = result
    if status == 403:
        raise PermissionError(payload['error'])
    if status >= 400:
        raise ContractError(payload['error'])
    return payload

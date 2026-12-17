"""Framework-neutral HTTP handlers for team goals. Hosts map them onto their router.

Each handler returns (payload, status) or None when the path is not a team route.
"""
import re

from runteams_core.foundation.contracts import ContractError
from runteams_core.teams import team_prompts, team_runtime

_TASK = re.compile(r'^/api/teams/tasks/([1-9][0-9]*)(?:/(message|cancel))?$')
_QUESTION = re.compile(r'^/api/teams/questions/([1-9][0-9]*)/answer$')
_RESUME = re.compile(r'^/api/teams/goals/([1-9][0-9]*)/resume$')
_PAUSE = re.compile(r'^/api/teams/goals/([1-9][0-9]*)/pause$')
_FILE = re.compile(r'^/api/teams/goals/([1-9][0-9]*)/file$')
_TEAM = re.compile(r'^/api/teams/t/([a-z][a-z0-9-]{0,79})(?:/(delete|source|read-source|avatar|automations|export|models))?$')


def handles(path):
    return path == '/api/teams' or path.startswith('/api/teams/')


def get(path, query, *, wake=lambda: None):
    if not handles(path):
        return None
    try:
        if path == '/api/teams':
            return {'teams': team_runtime.services().catalog.list()}, 200
        match = _TEAM.fullmatch(path)
        if match and match.group(2) == 'models':
            return team_runtime.services().catalog.models(match.group(1)), 200
        if match and match.group(2) == 'automations':
            automations = team_runtime.services().automations
            templates, added = automations.templates(match.group(1))
            return {'items': automations.list(match.group(1)), 'templates': templates, 'imported_ids': added}, 200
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
            return {'goals': work.goals(team, board=bool(team))}, 200
        match = _TASK.fullmatch(path)
        if match and not match.group(2):
            task_id = int(match.group(1))
            overview = work.overview(task_id)
            overview['reports'] = work.report(task_id)
            overview['turns'] = team_prompts.turns(work, task_id)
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
        if path == '/api/teams/install':
            from runteams_core.teams import team_install
            return team_install.install(body.get('asset'), catalog, operation_id=body.get('operation_id')), 200
        if path == '/api/teams':
            return catalog.create(body.get('definition'), operation_id=body.get('operation_id')), 200
        match = _TEAM.fullmatch(path)
        if match and match.group(2) == 'models':
            if not {'role', 'revision', 'selection', 'expected'} <= body.keys():
                raise ContractError('请先读取岗位模型设置。')
            selection = team_runtime.model_choice(body['selection'])
            return catalog.save_model(match.group(1), body['role'], selection, revision=body['revision'],
                                      expected=body['expected']), 200
        if match and match.group(2) == 'delete':
            result = catalog.delete(match.group(1))
            from runteams_core.teams import team_source_sync
            team_source_sync.discard(match.group(1))
            return result, 200
        if match and match.group(2) == 'automations':
            automations = team_runtime.services().automations
            action = body.get('action')
            if action == 'delete':
                return automations.delete(match.group(1), body.get('id')), 200
            if action == 'run':
                return automations.run_now(match.group(1), body.get('id')), 200
            if action == 'import-template':
                return automations.import_template(match.group(1), body.get('template_id')), 200
            if action == 'save':
                return automations.save(match.group(1), body, expected_revision=body.get('expected_revision'),
                                        automation_id=body.get('id')), 200
            return {'error': '自动化操作无效。'}, 400
        if match and match.group(2) == 'export':
            from runteams_core.teams import team_install
            asset, reference = team_install.export(catalog.get(match.group(1)))
            catalog.attach_source(match.group(1), reference)
            return {'asset': asset, 'reference': reference}, 200
        if match and match.group(2) == 'read-source':
            from runteams_core.teams import team_source_sync
            if not {'source', 'revision'} <= body.keys():
                raise ContractError('请指明要读回的团队源码和团队版本。')
            return team_source_sync.adopt(catalog, match.group(1), body['source'], revision=body['revision']), 200
        if match and match.group(2) == 'avatar':
            from runteams_core.teams import team_source_sync
            if 'avatar' not in body:
                raise ContractError('请选择要保存的团队图标。')
            definition = catalog.get(match.group(1))
            reference, avatar_src = team_source_sync.set_avatar(
                definition, body['avatar'], operation_key=body.get('operation_id'))
            catalog.attach_source(match.group(1), reference)
            return {'reference': reference, 'avatar_src': avatar_src}, 200
        if match and match.group(2) == 'source':
            from runteams_core.teams import team_source_sync
            definition = catalog.get(match.group(1))
            return {'reference': catalog.attach_source(match.group(1), team_source_sync.ensure(definition))}, 200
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
        match = _PAUSE.fullmatch(path)
        if match:
            work.pause_goal(int(match.group(1)))
            wake()
            return {'goal_id': int(match.group(1))}, 200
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

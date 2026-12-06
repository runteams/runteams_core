"""Shared task dispatch for both paired desktop editions."""
from runteams_core.foundation.contracts import ContractError
from runteams_core.work import mobile_files, mobile_task_applications, mobile_task_assistance, mobile_task_control, mobile_task_forms, mobile_task_view
from runteams_core.work.mobile_avatars import MobileAvatars


PRIVATE_READ_KINDS = frozenset({'task_applications', 'assistance_read', 'work_conversation_read'})


def project(connection, row, frozen, runtimes, active_ids=()):
    control = mobile_task_control.projection(connection, row, frozen)
    return {
        **mobile_task_view.card_fields(connection, row, frozen, runtimes, active_ids),
        'decision': mobile_task_forms.project(connection, row, frozen, control),
        'task_configuration': mobile_task_forms.project_configuration(connection, row, frozen, active_ids),
        'task_control': control if not (control or {}).get('recheck') else None,
        'repair_available': mobile_task_assistance.available(connection, row),
        'work_conversation_available': mobile_task_assistance.work_conversation_available(connection, row, frozen),
    }


def handle(core, operation_id, answer, *, can_control, active_ids, wake, runtime=None, read_avatar=None, schedule=None):
    workflow = answer.get('workflow')
    if not isinstance(workflow, str) or not workflow.isascii() or not workflow.isdecimal() or len(workflow) > 16:
        raise ContractError('无效的任务编号。')
    identifier = int(workflow)
    if answer.get('kind') == 'document':
        if set(answer) - {'offset'} != {'kind', 'workflow', 'target'}:
            raise ContractError('文档请求格式无效。')
        return mobile_files.read_document(core, identifier, answer['target'], answer.get('offset', 0))
    if answer.get('kind') in ('task_panel', 'execution'):
        return mobile_task_view.read_request(core, identifier, answer)
    if answer.get('kind') == 'avatar':
        if set(answer) != {'kind', 'workflow', 'target'}:
            raise ContractError('头像请求格式无效。')
        with core.repository.read_snapshot() as connection:
            return MobileAvatars(read_avatar).read(connection, identifier, answer['target'])
    if answer.get('kind') in ('task_applications', 'task_application'):
        if not can_control:
            raise ContractError('这台手机只可查看任务。')
        if answer['kind'] == 'task_applications' and set(answer) == {'kind', 'workflow', 'target'}:
            return mobile_task_applications.read(core, identifier, answer['target'])
        keys = {'kind', 'workflow', 'target', 'application'}
        if answer['kind'] == 'task_application' and set(answer) in (keys, keys | {'account'}):
            return mobile_task_applications.connect(core, identifier, answer['target'], answer['application'],
                                                     answer.get('account'))
        raise ContractError('应用连接请求无效。')
    if answer.get('kind') in ('assistance_read', 'assistance_send', 'work_conversation_read', 'work_conversation_send'):
        if not can_control:
            raise ContractError('这台手机只可查看任务。')
        if set(answer) != {'kind', 'workflow', 'target'}:
            raise ContractError('协助请求无效。')
        if runtime is None:
            raise ContractError('电脑的对话暂时不可用，请稍后重试。')
        original = answer['kind'].startswith('work_conversation')
        if answer['kind'].endswith('_read'):
            return mobile_task_assistance.read(runtime, core, identifier, original=original)
        return mobile_task_assistance.send(runtime, core, operation_id, identifier, answer['target'], original=original)
    if answer.get('kind') in ('pause', 'resume', 'continue'):
        if not can_control:
            raise ContractError('这台手机只可查看任务。')
        if set(answer) != {'kind', 'workflow', 'target'}:
            raise ContractError('任务操作格式无效。')
        if (answer['kind'] == 'resume' and isinstance(answer['target'], str)
                and answer['target'].startswith('team:')):
            mobile_task_control.resume_team(core, operation_id, identifier, answer['target'],
                                            active_ids)
            wake()
            return {'ok': True}
        if answer['kind'] == 'continue':
            mobile_task_control.continue_execution(core, operation_id, identifier, answer['target'],
                                                   active_ids)
            wake()
            return {'ok': True}
        result = mobile_task_control.perform(core, operation_id, identifier, answer['kind'], answer['target'])
        if result['state'] == 'ready':
            if schedule is None:
                wake()
            else:
                schedule(identifier)
        return result
    if not can_control:
        raise ContractError('这台手机只可查看任务。')
    result = mobile_task_forms.submit(core, operation_id, identifier, answer, active_ids)
    if result['ok'] and not result.get('configuration_saved'):
        wake()
    return result

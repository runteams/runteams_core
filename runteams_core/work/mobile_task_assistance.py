"""Task-scoped access to the desktop's existing assistant conversations."""
from uuid import NAMESPACE_URL, uuid5

from runteams_core.foundation.contracts import ContractError
from runteams_core.storage import device_data, product_store
from runteams_core.work import mobile_task_forms
from runteams_core.work.device_work import DeviceWorkStorage


def available(connection, row):
    return (row['state'] in ('blocked', 'needs_human', 'interrupted', 'failed')
            or DeviceWorkStorage.restore_blocks_execution(connection, row['id']))


def work_conversation_available(connection, row, frozen):
    return (not frozen.get('pipeline_work') and type(frozen.get('work_chat_id')) is int
            and frozen['work_chat_id'] > 0 and row['state'] in ('needs_human', 'blocked', 'failed', 'interrupted')
            and not DeviceWorkStorage.restore_blocks_execution(connection, row['id']))


def _work_conversation(connection, row, frozen):
    from runteams_core.employees.employee_work_contracts import verify_prepared_session

    if not work_conversation_available(connection, row, frozen):
        raise ContractError('当前任务没有可继续的工作对话。')
    chat = frozen['work_chat_id']
    verify_prepared_session(frozen, product_store.get_chat(chat, include_messages=False), row['id'], row['task_id'])
    return chat


def _conversation(core, row, frozen, *, create):
    reference = (frozen.get('pipeline_work') or {}).get('reference')
    discussion = str(uuid5(NAMESPACE_URL, f'runteams/mobile/assistance/{row["id"]}'))
    field = 'source_pipeline_discussion' if reference else 'mobile_task_assistance'
    with device_data.connect(readonly=True) as connection:
        chat = connection.execute(
            'SELECT id FROM chats WHERE kind=\'general\' AND json_extract(context_json,?)=? ORDER BY id DESC LIMIT 1',
            ('$.' + field, discussion),
        ).fetchone()
    if chat:
        return chat['id']
    if not create:
        return None
    if reference:
        from runteams_core.pipelines import source_pipeline_workspace

        return source_pipeline_workspace.conversation(core, reference, {}, discussion_id=discussion)['session']['id']
    return product_store.create_chat(context={'context_type': 'general', 'intent': 'general',
                                              'ambient_disabled': True, field: discussion})


def read(runtime, core, identifier, *, original=False):
    with core.repository.read_snapshot() as connection:
        row, frozen = mobile_task_forms.row_and_snapshot(connection, identifier)
        chat = _work_conversation(connection, row, frozen) if original else None
    if not original:
        chat = _conversation(core, row, frozen, create=False)
    if chat is None:
        return {'ok': True, 'assistance': {'messages': [], 'active': False}}
    session = runtime.chat(chat, {'messages_limit': 20}, include_live=False)
    messages = []
    for item in session['messages']:
        if item['role'] not in ('user', 'bot'):
            continue
        text, _ = product_store.project_local_turn_text(item['text'], item.get('metadata') or {})
        if text:
            messages.append({'id': str(item['id']), 'role': item['role'], 'text': text[:12000]})
    return {'ok': True, 'assistance': {'messages': messages, 'active': chat in runtime.active}}


def send(runtime, core, operation, identifier, message, *, original=False):
    if not isinstance(message, str) or not 1 <= len(message.strip()) <= 4000:
        raise ContractError('请输入需要协助的问题。')
    from runteams_core.pipelines import source_pipeline_flow

    with core.repository.read_snapshot() as connection:
        row, frozen = mobile_task_forms.row_and_snapshot(connection, identifier)
        if not available(connection, row):
            raise ContractError('任务已变化，请确认当前进度。')
        chat = _work_conversation(connection, row, frozen) if original else None
    if original:
        runtime.start(chat, {'operation_id': operation, 'message': message.strip()})
        return {'ok': True}
    chat = _conversation(core, row, frozen, create=True)
    existing = product_store.get_chat(chat, include_messages=False)
    reference = (existing.get('context') or {}).get('source_pipeline_workspace')
    if reference and source_pipeline_flow.signing_setup(frozen):
        from runteams_core.pipelines.pipeline_signing_assistance import bind

        bind(core, chat, reference, identifier)
    # Keep the same text on a retry, even if a desktop user renamed the task.
    session = runtime.chat(chat, include_live=False)
    prior = next((item['text'] for item in session['messages'] if item['role'] == 'user'
                  and operation in ((item.get('metadata') or {}).get('local_turn_id'),
                                    (item.get('metadata') or {}).get('background_work_operation'))), None)
    prompt = prior or f'请协助排查任务「{row["title"]}」（{identifier}）。\n\n{message.strip()}'
    runtime.start(chat, {'operation_id': operation, 'message': prompt})
    return {'ok': True}

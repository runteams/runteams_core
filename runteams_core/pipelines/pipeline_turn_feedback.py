"""Keep the employee's own reply separate from routing and authorization."""
from datetime import datetime
import sqlite3


def public_questions(request):
    """Only display non-secret, nonblocking prompts. Never reuse a live request ID."""
    if request.get('isBlocking') is not False:
        return []
    return [{'question': q['question'], 'options': q.get('options') or [],
             'multiSelect': bool(q.get('multiSelect'))}
            for q in request.get('questions', ()) if isinstance(q, dict)
            and not q.get('isSecret') and isinstance(q.get('question'), str) and q['question'].strip()]


def _legacy_questions(trace):
    pending = {}
    expired = {}
    for item in trace.get('events') or ():
        event = item.get('event') or {}
        kind = event.get('kind')
        if kind == 'user_input':
            request = event.get('request') or {}
            if request.get('id'):
                pending[request['id']] = public_questions(request)
        elif kind == 'user_input_resolved':
            pending.pop(event.get('id'), None)
            expired.pop(event.get('id'), None)
        elif kind == 'user_input_expired' and event.get('turn_ended', True):
            expired[event.get('id')] = pending.pop(event.get('id'), [])
    return [q for group in expired.values() for q in group]


def _original_turn(work, frozen, run):
    """Older runs kept the final reply only on the position's private work chat."""
    from runteams_core.storage import product_store
    order = run.get('input_json') or {}
    chat = frozen.get('work_chat_id')
    if not chat or order.get('chat_id') != chat or order.get('pipeline_visit') != frozen.get('pipeline_visit'):
        return {}
    try:
        session = product_store.get_chat(chat, message_limit=1) or {}
        context = session.get('context') or {}
        messages = session.get('messages') or []
        if (not messages or context.get('pipeline_work') != frozen['pipeline_work']
                or context.get('pipeline_generation') != frozen.get('pipeline_generation')
                or (context.get('employee_work') or {}).get('workflow_id') != work['id']):
            return {}
        message = messages[-1]
        meta = message.get('metadata') or {}
        trace = meta.get('trace') or {}
        # A continuation reuses both the chat and the workflow ID.
        if (message.get('role') != 'bot' or meta.get('incomplete') or meta.get('pending')
                or not trace.get('complete') or trace.get('failed') or trace.get('cancelled')
                or not datetime.fromisoformat(run['created_at']) <= datetime.fromisoformat(message['ts'])
                <= datetime.fromisoformat(run['updated_at'])):
            return {}
        return {'reply': message.get('text', ''), 'questions': _legacy_questions(trace)}
    except (KeyError, ValueError, TypeError, OSError, sqlite3.Error):
        # Missing or retired chat history must not hide the submitted result.
        return {}


def project(work, frozen):
    if work['state'] not in ('blocked', 'needs_human') or not frozen.get('pipeline_applied_result'):
        return None
    run_id = frozen.get('employee_run_id')
    run = next((r for r in work['employee_runs'] if r['id'] == run_id
                and r['position_key'] == work['cursor_key']), None)
    if not run or run['state'] not in ('blocked', 'needs_human'):
        return None
    output = run.get('output_json') or {}
    if output.get('transport_status') != 'completed':
        return None
    turn = output.get('turn_feedback')
    if turn is None:
        turn = _original_turn(work, frozen, run)
    return {'run_id': run_id, 'reply': turn.get('reply') or '', 'summary': output.get('summary') or '',
            'issues': output.get('issues') or [],
            'questions': [] if output.get('human_request') else turn.get('questions') or []}

from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
import unittest
from unittest.mock import patch
from uuid import uuid4

from runteams_core.application.local_application import LocalApplication
from runteams_core.conversations import local_conversation_tools
from runteams_core.foundation.errors import Cancelled
from runteams_core.storage import local_database


class ChatWithdrawalTests(unittest.TestCase):
    def test_stop_withdraws_only_the_exact_unanswered_turn_and_can_resend_its_attachment(self):
        with TemporaryDirectory() as temporary, patch.object(local_database, 'DB_PATH', str(Path(temporary)/'runteams.db')):
            app = LocalApplication(Path(temporary))
            try:
                runtime = app.runtime
                state = {'replies': [], 'calls': 0, 'ready': Event()}

                def reply(channel, chat, message, attachments, workspace, activity, cancel, *args, **kwargs):
                    state['calls'] += 1
                    activity.on_event({'kind': 'reasoning_delta', 'delta': 'thinking'})
                    if state['replies']:
                        activity.on_event({'kind': 'reply_delta', 'delta': state['replies'][0]})
                    state['ready'].set()
                    if cancel.wait(4):
                        raise Cancelled('stopped')
                    return 'completed', False, None

                configuration = ({'id': 1, 'provider': 'codex'}, 'fixture', '', {})
                with patch.object(runtime, 'config', return_value=configuration), \
                     patch.object(local_conversation_tools, 'run', side_effect=reply):
                    chat_id = app.dispatch('POST', '/api/conversations', {})['session']['id']
                    path = f'/api/chat/{chat_id}'
                    request = {'message': 'Please read this file', 'operation_id': str(uuid4()),
                               'attachments': [{'name': 'notes.txt', 'data': 'bm90ZXM='}]}
                    mid, op = runtime.start(chat_id, request)
                    self.assertTrue(state['ready'].wait(3))
                    self.assertEqual(app.dispatch('GET', path+'/interaction', {})['message_id'], mid)
                    app.dispatch('POST', path+'/cancel', {'message_id': mid+1, 'withdraw': True})
                    self.assertFalse(runtime.active[chat_id]['cancel'].is_set())
                    app.dispatch('POST', path+'/cancel', {'message_id': mid, 'withdraw': True})
                    result = list(runtime.observe(chat_id, op))[-1]
                    saved = app.dispatch('GET', path, {'withdrawal_operation_id': op})
                    self.assertEqual(saved['messages'], [])
                    self.assertEqual(saved['title_source'], 'pending')
                    self.assertEqual(saved['turn_withdrawal'], result)
                    self.assertEqual(runtime.start(chat_id, request), (mid, op))
                    self.assertEqual(state['calls'], 1)
                    self.assertEqual(runtime.accepted(chat_id, mid)['attachments'], result['withdrawn']['attachments'])
                    attachment = result['withdrawn']['attachments'][0]
                    self.assertEqual(attachment['name'], 'notes.txt')

                    state['replies'] = ['Here is the start']
                    state['ready'].clear()
                    mid, op = runtime.start(chat_id, {'message': 'Edited', 'operation_id': str(uuid4()),
                                                     'reuse_attachment_ids': [attachment['id']]})
                    self.assertTrue(state['ready'].wait(3))
                    app.dispatch('POST', path+'/cancel', {'message_id': mid, 'withdraw': True})
                    result = list(runtime.observe(chat_id, op))[-1]
                    self.assertNotIn('withdrawn', result)
                    self.assertEqual(result['reply'], 'Here is the start')
                    self.assertEqual(result['system_notice']['kind'], 'stopped')
                    messages = app.dispatch('GET', path, {})['messages']
                    self.assertEqual([m['text'] for m in messages], ['Edited', 'Here is the start'])
                    self.assertEqual(messages[0]['attachments'], [attachment])
            finally:
                app.close()

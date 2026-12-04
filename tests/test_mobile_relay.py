import secrets
import time
import unittest
from uuid import uuid4

from cryptography.exceptions import InvalidTag

from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.transport.mobile_relay import open_envelope, open_submission, seal, seal_receipt


class MobileRelayTests(unittest.TestCase):
    def setUp(self):
        self.state = {'key': secrets.token_urlsafe(32), 'link': str(uuid4())}
        self.operation = str(uuid4())

    def item(self, purpose, answer, *, read=False, age=0):
        envelope = seal(self.state, purpose, self.operation, {'sent': time.time() - age, 'answer': answer})
        return {'id': self.operation, 'envelope': envelope, 'read': read}

    def test_read_requests_and_replies_bind_to_the_read_queue(self):
        answer = {'kind': 'task_panel', 'workflow': '42', 'target': ''}
        item = self.item('read', answer, read=True)
        self.assertEqual(open_submission(self.state, item), answer)
        receipt = seal_receipt(self.state, item, {'ok': True})
        self.assertEqual(open_envelope(self.state, 'read-receipt', self.operation, receipt), {'ok': True})
        with self.assertRaises(InvalidTag):
            open_envelope(self.state, 'receipt', self.operation, receipt)
        with self.assertRaises(InvalidTag):
            open_submission(self.state, {**item, 'read': False})

    def test_read_queue_cannot_execute_writes_or_expired_reads(self):
        for answer, age in [({'choice': 'approved'}, 0), ({'kind': 'pause'}, 0), ({'kind': 'document'}, 61)]:
            with self.subTest(answer=answer, age=age), self.assertRaises(ContractError):
                open_submission(self.state, self.item('read', answer, read=True, age=age))

    def test_operation_queue_accepts_writes_and_rejects_reads(self):
        item = self.item('operation', {'choice': 'approved'}, age=61)
        self.assertEqual(open_submission(self.state, item), {'choice': 'approved'})
        receipt = seal_receipt(self.state, item, {'ok': True})
        self.assertEqual(open_envelope(self.state, 'receipt', self.operation, receipt), {'ok': True})
        with self.assertRaises(ContractError):
            open_submission(self.state, self.item('operation', {'kind': 'document'}))

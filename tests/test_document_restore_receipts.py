from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from uuid import uuid4

from runteams_core.application.http.local_document_http import dispatch
from runteams_core.documents import rich_documents
from runteams_core.documents.local_documents import LocalDocuments
from runteams_core.foundation.contracts import ContractError
from runteams_core.storage import device_data


class DocumentRestoreReceiptTests(unittest.TestCase):
    def test_restore_receipt_is_atomic_and_replays_only_its_original_version(self):
        directory = self.enterContext(TemporaryDirectory())
        scope = {'storage_kind': 'local', 'library_id': 'test', 'storage_namespace': 'test'}
        self.enterContext(patch.object(device_data, 'root', return_value=Path(directory)))
        self.enterContext(patch.object(device_data, 'identity', return_value=scope))
        self.enterContext(patch.object(device_data, 'personal', return_value=True))
        core = LocalDocuments()
        original = rich_documents.write(core, name='Notes', document=rich_documents.from_markdown('First'))['id']
        latest = rich_documents.write(core, name='Notes', document_id=original, base_revision=1,
                                      document=rich_documents.from_markdown('Second'))['id']
        token = core.document_revisions(original)[-1]['current_token']
        operation = str(uuid4())
        path = f'/api/device/work/artifacts/{original}/revert'
        request = {'operation_id': operation}

        self.assertEqual(dispatch(core, 'GET', path, request).payload, {'state': 'unknown'})
        with patch.object(core.repository, 'event', side_effect=RuntimeError('write rolled back')):
            with self.assertRaisesRegex(RuntimeError, 'write rolled back'):
                core.revert_document(original, expected_current_token=token, operation_id=operation)
        self.assertEqual(dispatch(core, 'GET', path, request).payload, {'state': 'unknown'})

        restored = core.revert_document(original, expected_current_token=token, operation_id=operation)
        core = LocalDocuments()
        self.assertEqual(dispatch(core, 'GET', path, request).payload, {'state': 'confirmed', 'id': restored})
        self.assertEqual(core.historical_document_detail(restored)['content'],
                         core.historical_document_detail(original)['content'])

        newest = rich_documents.write(core, name='Notes', document_id=restored, base_revision=3,
                                      document=rich_documents.from_markdown('Newer edit'))['id']
        self.assertEqual(core.revert_document(original, expected_current_token=token, operation_id=operation), restored)
        self.assertEqual([row['id'] for row in core.document_revisions(original)], [original, latest, restored, newest])
        with self.assertRaises(ContractError):
            core.revert_document(latest, operation_id=operation)

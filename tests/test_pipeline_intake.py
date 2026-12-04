import copy
import unittest
import uuid
from unittest.mock import MagicMock, Mock, patch

from runteams_core.foundation.contracts import ContractError
from runteams_core.pipelines import pipeline_work_access as intake


class PipelineIntakeTests(unittest.TestCase):
    def setUp(self):
        self.ref = {'source_id': 'team'}
        self.asset = {'pipeline': {'name': 'Localization', 'intake_guidance': 'Inspect the product.'}}
        self.request = {
            'operation_id': str(uuid.uuid4()),
            'cards': [
                {'title': 'Packing list', 'write_keys': ['locales/fr.json::common.save'],
                 'objective': 'Translate packing.', 'parameters': {'brief': 'Translate packing.'}},
                {'title': 'Expenses', 'write_keys': ['locales/fr.json::expense.title'],
                 'objective': 'Translate expenses.', 'parameters': {'brief': 'Translate expenses.'}},
            ],
        }

    def test_shared_file_accepts_distinct_keys_and_freezes_each_owner(self):
        self.request['cards'][0]['project_name'] = 'Travel'
        cards = intake._intake_requests(self.request)
        self.assertEqual(intake._intake_requests(self.request), cards)
        self.assertNotEqual(cards[0]['operation_id'], cards[1]['operation_id'])
        self.assertEqual(cards[0]['payload']['context']['intake_write_keys'], ['locales/fr.json::common.save'])
        self.assertEqual(cards[1]['payload']['context']['intake_write_keys'], ['locales/fr.json::expense.title'])
        self.assertEqual(cards[0]['payload']['parameters'], {'brief': 'Translate packing.'})
        self.assertEqual(cards[0]['payload']['schema'], 'runteams.task-input/v2')
        self.assertEqual(cards[0]['payload']['context']['project_name'], 'Travel')
        self.assertNotIn('project_name', cards[1]['payload']['context'])

    def test_duplicate_key_and_path_alias_fail_before_proposal(self):
        for key, message in (('locales/fr.json::common.save', '只能由一张卡'),
                             ('./locales/fr.json::common.save', '规范相对路径')):
            with self.subTest(key=key):
                request = copy.deepcopy(self.request)
                request['cards'][1]['write_keys'] = [key]
                with patch.object(intake, 'bound', return_value=self.ref), \
                     patch.object(intake, '_asset', return_value=({'bundle': {'generation': 1}}, self.asset, 'r1')), \
                     patch.object(intake, 'proposal') as propose:
                    with self.assertRaisesRegex(ContractError, message):
                        intake.conversation_proposal(Mock(), 17, request)
                    propose.assert_not_called()

    def test_first_card_can_install_the_generation_used_by_following_cards(self):
        core = MagicMock()
        connection = core.repository.connect.return_value.__enter__.return_value
        connection.execute.return_value.fetchone.return_value = None
        action = {'op': 'create_pipeline_work', 'reference': self.ref, 'source_revision': 'r1',
                  'generation': 0, **self.request}
        receipts = [{'workflow_id': 1}, {'workflow_id': 2}]
        with patch.object(intake, 'bound', return_value=self.ref), \
             patch.object(intake, '_authorization'), patch.object(intake.device_data, 'epoch', return_value='chat'), \
             patch.object(intake, '_asset', return_value=({'bundle': None}, self.asset, 'r1')), \
             patch.object(intake.control, 'read', return_value={'bundle': {'generation': 1}}), \
             patch.object(intake, '_apply_card', side_effect=[('', {'run_card': card}) for card in receipts]) as apply:
            source = {'chat_id': 17, 'language_policy': {'communication_language': 'zh-CN'}}
            _, effect = intake.apply_action(core, action, source)
        self.assertEqual(effect['run_cards'], receipts)
        self.assertEqual([call.args[1]['generation'] for call in apply.call_args_list], [0, 1])
        self.assertEqual([call.args[2]['language_policy'] for call in apply.call_args_list],
                         [source['language_policy'], source['language_policy']])
        core.repository.event.assert_called_once()

    def test_card_created_from_a_chat_uses_the_initiating_language(self):
        core = MagicMock()
        source = {'chat_id': 17, 'language_policy': {'communication_language': 'zh-CN'}}
        card = intake._intake_requests(self.request)[0]
        action = {'op': 'create_pipeline_work', 'reference': self.ref, 'source_revision': 'r1',
                  'generation': 1, **card}
        with patch.object(intake, 'bound', return_value=self.ref), \
             patch.object(intake, '_authorization', return_value={}), \
             patch.object(intake.device_data, 'epoch', return_value='chat'), \
             patch.object(intake, '_asset', return_value=({'bundle': {'generation': 1}}, self.asset, 'r1')), \
             patch.object(intake, 'proposal'), \
             patch.object(intake.work, '_request', return_value=('receipt-key', {})), \
             patch.object(intake.work, '_receipt', return_value=None), \
             patch.object(intake.work, 'create', return_value={
                 'workflow': {'id': 1, 'task_id': 2, 'state': 'ready'}}) as create:
            intake.apply_action(core, action, source)
        self.assertEqual(create.call_args.kwargs['language_policy'], source['language_policy'])
        self.assertEqual(create.call_args.args[1]['payload']['objective'], card['payload']['objective'])

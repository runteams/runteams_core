import json
from pathlib import Path
import unittest

from runteams_core.assets import asset_interfaces as interfaces
from runteams_core.foundation.contracts import ContractError

ROOT = Path(__file__).resolve().parents[1]


class AssetInterfaceTests(unittest.TestCase):
    def test_renderer_carries_the_same_catalog(self):
        script = (ROOT / 'web/ui/asset-interfaces.js').read_text(encoding='utf-8')
        copied = script.split('/*catalog*/', 1)[1].split('/*end*/', 1)[0]
        self.assertEqual(json.loads(copied), interfaces.CATALOG)

    def test_only_catalogued_and_well_formed_needs_are_accepted(self):
        for rows in ([{'ref': 'service:unknown', 'access': 'read'}], [{'ref': 'service:github'}],
                     [{'ref': 'tool:browser', 'access': 'read'}], [{'ref': 'model:codex'}],
                     [{'ref': 'tool:shell'}, {'ref': 'tool:shell'}]):
            with self.assertRaises(ContractError):
                interfaces.checked_needs(rows)

    def test_access_path_implies_an_optional_tool_and_merging_keeps_the_widest_use(self):
        needs = interfaces.complete_needs([
            {'ref': 'service:x', 'access': 'read', 'via': 'tool:browser', 'optional': True},
            {'ref': 'service:x', 'access': 'send', 'via': 'tool:browser', 'optional': True},
        ], ['claude-code'])
        self.assertEqual(needs, [
            {'ref': 'service:x', 'access': 'send', 'via': 'tool:browser', 'optional': True},
            {'ref': 'tool:browser', 'optional': True}, {'ref': 'model:claude-code'}])


if __name__ == '__main__':
    unittest.main()

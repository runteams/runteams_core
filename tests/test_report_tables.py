"""A report table shows the chosen fields and keeps the rest of each record."""
from unittest import TestCase, main

from runteams_core.documents import rich_documents
from runteams_core.foundation.contracts import ContractError


def document(columns, fields=11):
    source = {'label': 'search', 'data': [{f'field{index}': index for index in range(fields)}]}
    source['columns'] = columns
    return {'schema': rich_documents.SCHEMA, 'sources': {'rows': source},
            'blocks': [{'id': 'table', 'type': 'dataTable', 'props': {'source': 'rows'}, 'children': []}]}


class ReportTableTests(TestCase):
    def test_chosen_columns_keep_every_field(self):
        saved = rich_documents.validate(document(['field1', 'field0']))
        self.assertEqual(saved['sources']['rows']['columns'], ['field1', 'field0'])
        self.assertEqual(len(saved['sources']['rows']['data'][0]), 11)

    def test_columns_are_distinct_names(self):
        for columns in ([], ['field0', 'field0'], 'field0', [1]):
            with self.assertRaises(ContractError):
                rich_documents.validate(document(columns))


if __name__ == '__main__':
    main()

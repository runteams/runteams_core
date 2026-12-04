from unittest.mock import patch

from runteams_core.work import mobile_catalog


def test_mobile_catalog_keeps_empty_entries_and_combines_visible_installed_copies():
    source = {'source_id': 'source'}
    installed = {'source_id': 'installed'}
    unavailable = {'source_id': 'unavailable'}
    empty = {'source_id': 'empty'}
    rows = [
        {'reference': empty, 'name': '空流水线', 'revision': '1'},
        {'reference': source, 'name': '当前名称', 'revision': '2'},
        {'reference': installed, 'name': '安装版本', 'revision': '1', 'creator_reference': source},
        {'reference': unavailable, 'name': '已到期', 'revision': '1'},
    ]
    with patch('runteams_core.pipelines.source_pipeline_workspace.catalog_entries', return_value=(rows, [])):
        result = mobile_catalog.projection(visible=lambda entry: entry['reference'] != unavailable)
    assert result == [
        {'id': mobile_catalog.pipeline_key(empty), 'name': '空流水线', 'revision': '1'},
        {'id': mobile_catalog.pipeline_key(source), 'name': '当前名称', 'revision': '2',
         'aliases': [mobile_catalog.pipeline_key(installed)]},
    ]


def test_mobile_board_uses_current_column_order_and_records_only_setting():
    graph = {
        'positions': [{'key': 'review', 'name': '复核结果', 'kind': 'employee', 'employee_ref': 'qa'},
                      {'key': 'check', 'name': '查翻译问题', 'kind': 'employee', 'employee_ref': 'qa'}],
        'states': [{'key': 'archive', 'name': '已完成', 'kind': 'done', 'records_only': True}],
        'board_order': ['check', 'review', 'archive'],
    }

    assert mobile_catalog.board_columns(graph) == [
        {'key': 'check', 'name': '查翻译问题', 'kind': 'employee', 'employee_key': 'qa'},
        {'key': 'review', 'name': '复核结果', 'kind': 'employee', 'employee_key': 'qa'},
        {'key': 'archive', 'name': '已完成', 'kind': 'done', 'records_only': True},
    ]

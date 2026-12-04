"""Phone menu entries from the current device pipeline catalog."""
from collections import defaultdict
from functools import lru_cache
from hashlib import sha256
import json


def pipeline_key(reference):
    identity = json.dumps(reference, sort_keys=True, separators=(',', ':'))
    return sha256(identity.encode()).hexdigest()


def board_columns(graph):
    columns = [*graph.get('positions', ()), *graph.get('states', ())]
    order = {key: index for index, key in enumerate(graph.get('board_order', ()))}
    columns.sort(key=lambda row: order.get(row['key'], len(order)))
    return [{'key': row['key'], 'name': row['name'], 'kind': row['kind'],
             **({'employee_key': row['employee_ref']} if row['kind'] == 'employee' and row.get('employee_ref') else {}),
             **({'records_only': True} if row['kind'] == 'done' and row.get('records_only') else {})}
            for row in columns]


@lru_cache(maxsize=128)
def _columns(identity, revision):
    from runteams_core.pipelines.source_pipeline_workspace import _definition

    saved_revision, asset, _ = _definition(json.loads(identity))
    if saved_revision != revision:
        raise ValueError('团队定义已更新。')
    return board_columns(asset['pipeline'])


def projection(*, visible=None, include_columns=False):
    from runteams_core.foundation.contracts import ContractError
    from runteams_core.pipelines.source_pipeline_workspace import catalog_entries

    rows, _ = catalog_entries()
    by_id = {pipeline_key(row['reference']): row for row in rows if visible is None or visible(row)}
    aliases = defaultdict(list)
    for identifier, row in by_id.items():
        creator = row.get('creator_reference')
        if creator:
            owner = pipeline_key(creator)
            if owner != identifier and owner in by_id:
                aliases[owner].append(identifier)
    hidden = {key for keys in aliases.values() for key in keys}
    result = []
    for identifier, row in by_id.items():
        if identifier in hidden:
            continue
        entry = {'id': identifier, 'name': row['name'][:160], 'revision': row['revision']}
        if identifier in aliases:
            entry['aliases'] = aliases[identifier]
        if include_columns:
            try:
                entry['columns'] = _columns(json.dumps(row['reference'], sort_keys=True), row['revision'])
            except (OSError, ValueError, ContractError):
                pass
        result.append(entry)
    return result

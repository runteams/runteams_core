"""Trash a delivery link independently of its source report and other attachments."""
import json
import re

from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.regular_files import storage_path
from runteams_core.storage.repository import utc_now


ATTACHMENT_DELETED_EVENT = 'workflow.delivery_attachment_deleted'


def hidden_attachments(connection, workflow_id):
    return {row[0] for row in connection.execute(
        "SELECT json_extract(meta_json,'$.delivery_attachment.key') FROM artifacts "
        "WHERE trashed_at IS NOT NULL AND json_extract(meta_json,'$.source')='pipeline_delivery_attachment' "
        "AND json_extract(meta_json,'$.delivery_attachment.workflow_id')=? "
        "UNION SELECT json_extract(data_json,'$.key') FROM events WHERE stream=? AND type=?",
        (workflow_id, 'workflow_run:' + str(workflow_id), ATTACHMENT_DELETED_EVENT))}


def trash_attachment(core, workflow_id, key):
    from runteams_core.employees.employee_work_contracts import SCHEMA
    from runteams_core.pipelines.pipeline_task_delivery import files_for_task

    if not isinstance(key, str) or not re.fullmatch(r'attachment:[1-9][0-9]{0,15}:[a-f0-9]{64}', key):
        raise ContractError('交付附件标识无效。')
    core._actor()
    with core.repository.connect() as connection:
        row = connection.execute('SELECT w.state,w.cursor_key,w.snapshot_json FROM workflow_runs w '
            'JOIN tasks t ON t.id=w.task_id WHERE w.id=? AND t.trashed_at IS NULL', (workflow_id,)).fetchone()
        if row is None:
            raise ContractError('任务不可用。')
        frozen = json.loads(row['snapshot_json'])
        if frozen.get('schema') != SCHEMA:
            raise ContractError('任务不可用。')
        if key in hidden_attachments(connection, workflow_id):
            return {'ok': True}
        file = next((item for item in files_for_task(core, connection, workflow_id, frozen,
                     row['state'], row['cursor_key']) if item['id'] == key), None)
        if file is None:
            raise ContractError('交付附件已更新，请重新打开任务。')
        path = storage_path(core.root) / 'artifacts' / 'rich-assets' / (file['asset_id'] + '.json')
        meta = {'source': 'pipeline_delivery_attachment', 'delivery_attachment': {'workflow_id': workflow_id, 'key': key}}
        now = utc_now()
        connection.execute('INSERT INTO artifacts(name,ref,meta_json,created_at,trashed_at) VALUES(?,?,?,?,?)',
                           (file['name'], str(path), json.dumps(meta), now, now))
        return {'ok': True}

"""Confirmed personal-work trash policy and retryable managed-file cleanup."""
import datetime
import json
import re
import shutil
from pathlib import Path

from runteams_core.foundation.contracts import ContractError
from runteams_core.foundation.regular_files import storage_path
from runteams_core.storage import device_data

RETENTION_DAYS=30
REQUESTED='device_work.cleanup_requested'
COMPLETED='device_work.cleanup_completed'


class CleanupIncomplete(ContractError):
    def __init__(self):
        super().__init__('本机文件清理尚未完成，请重试。')


def stream(identifier):return 'device-work-cleanup:'+str(int(identifier))


def job_stream(value):
    return ('device-document-cleanup:'+str(int(value['document_id']))
        if value.get('kind')=='document' else stream(value['workflow_id']))


def _stored_path(root, ref):
    from runteams_core.assets.file_trees import safe_relative
    from runteams_core.work.device_work import FILE_PREFIX

    return (storage_path(root) / safe_relative(ref.removeprefix(FILE_PREFIX)) if ref.startswith(FILE_PREFIX)
            else storage_path(ref))


def _work_chats():
    with device_data.connect(readonly=True) as connection:
        return connection.execute(
            "SELECT c.id,i.identity,"
            "json_extract(c.context_json,'$.employee_work.workflow_id') AS workflow_id,"
            "json_extract(c.context_json,'$.employee_work.task_id') AS task_id "
            "FROM chats c JOIN device_chat_index i ON i.chat_id=c.id "
            "WHERE json_type(c.context_json,'$.employee_work')='object'").fetchall()


def _workspace_id(value):
    return isinstance(value, str) and re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', value)


def _path_in_use(path, protected):
    resolved = path.resolve()
    return any(p.is_relative_to(resolved) or resolved.is_relative_to(p) for p in protected)


def _remove_chat_workspaces(core, job, protected):
    identities = set(job.get('chat_workspaces', ()))
    if not identities:
        return
    from runteams_core.conversations.conversation_folders import records
    from runteams_core.employees.employee_workspaces import SKILL_COPIES, WORKSPACES, skill_copy_name

    root = device_data.root()
    chats = _work_chats()
    protected = set(protected)
    with core.repository.connect() as connection, records() as folders:
        held = {chat_id for row in connection.execute(
            "SELECT json_extract(snapshot_json,'$.work_chat_id'),json_extract(snapshot_json,'$.source.chat_id') "
            "FROM workflow_runs WHERE id!=?", (job['workflow_id'],)) for chat_id in row if chat_id is not None}
        protected.update(storage_path(choice['path']).resolve()
                         for group in folders.values() for choice in group.values() if choice.get('custom'))
        protected_parents = {parent for selected in protected for parent in selected.parents}
        for chat in chats:
            identity = chat['identity']
            if (chat['workflow_id'] != job['workflow_id'] or chat['task_id'] != job['task_id']
                    or identity not in identities or chat['id'] in held or not _workspace_id(identity)):
                continue
            path = storage_path(root / WORKSPACES / identity).resolve()
            if path not in protected_parents and not (set((path, *path.parents)) & protected):
                remove_owned(core, WORKSPACES, identity, directory=True, root=root)
                remove_owned(core, SKILL_COPIES, skill_copy_name(identity), directory=True, root=root)


def attachment_files(core,rows,*,strict=True):
    rich_root = storage_path(core.root) / 'artifacts' / 'rich-assets'
    references = set()
    for row in rows:
        meta=json.loads(row['meta_json'] or '{}')
        for ref in meta.get('rich_asset_refs',[]):
            if isinstance(ref, str):
                references.add(ref)
            elif strict:
                raise ContractError('文档附件路径无效。')
    refs = set()
    for ref in references:
        try:
            path = _stored_path(core.root, ref)
        except ValueError:
            if strict:
                raise ContractError('文档附件路径无效。') from None
            continue
        if rich_root in path.parents and '..' not in path.parts:
            storage = core.repository.storage
            refs.add(storage.file_path(storage.canonical_data(str(path))) if strict else str(path))
        elif strict:
            raise ContractError('文档附件路径无效。')
    return refs


def referenced_files(core):
    with core.repository.connect() as connection:
        rows=connection.execute('SELECT ref AS file_reference,meta_json FROM artifacts').fetchall()
    return {str(_stored_path(core.root, row['file_reference'])) for row in rows if row['file_reference']} | attachment_files(core,rows,strict=False)


def attachment_cleanup(core,connection,rows):
    return {'attachment_refs':sorted(attachment_files(core,rows))}


def request(core,connection,workflow_ids):
    workflow_ids = list(workflow_ids)
    chats = _work_chats() if workflow_ids else ()
    jobs=[]
    for identifier in workflow_ids:
        row=connection.execute('SELECT task_id FROM workflow_runs WHERE id=?',(int(identifier),)).fetchone()
        if not row:continue
        runs=[int(r[0]) for r in connection.execute('SELECT id FROM employee_runs WHERE workflow_run_id=?',(int(identifier),))]
        rows=connection.execute('SELECT a.* FROM artifacts a LEFT JOIN employee_runs r ON r.id=a.employee_run_id '
            'WHERE r.workflow_run_id=? OR ('
            "json_extract(a.meta_json,'$.source')='pipeline_task_report' "
            "AND json_extract(a.meta_json,'$.pipeline_task_report.task_id')=?)",
            (int(identifier), row['task_id'])).fetchall()
        refs=[r['ref'] for r in rows]
        workspaces = sorted({chat['identity'] for chat in chats if chat['workflow_id'] == int(identifier)
                             and chat['task_id'] == row['task_id'] and _workspace_id(chat['identity'])})
        jobs.append({'workflow_id':int(identifier),'task_id':int(row['task_id']),
            'run_ids':runs,'artifact_refs':refs,'chat_workspaces':workspaces,**attachment_cleanup(core,connection,rows)})
    return jobs


def job(core,identifier):
    with core.repository.connect() as connection:
        row=connection.execute('SELECT data_json FROM events WHERE stream=? AND type=? ORDER BY id DESC LIMIT 1',
            (stream(identifier),REQUESTED)).fetchone()
    return json.loads(row[0]) if row else None


def remove_owned(core,group,name,*,directory,root=None):
    """Never follow a managed parent or leaf link into the user's files."""
    core.repository.storage.check_scope()
    from runteams_core.foundation.regular_files import is_link
    base=storage_path(root if root is not None else core.root)
    parent=base/group;target=parent/name
    if any(p.exists() and is_link(p.lstat()) or p.is_symlink() for p in (base,parent)):
        raise CleanupIncomplete()
    if target.is_symlink():target.unlink()
    elif target.exists():
        if directory:shutil.rmtree(target)
        else:target.unlink()


def remove_inputs(core,task_ids):
    for identifier in task_ids or []:
        remove_owned(core,'task-inputs','task-'+str(int(identifier)),directory=True)


def finish(core,value):
    key='trash-document-delete' if value.get('kind')=='document' else 'trash-delete:'+str(int(value['workflow_id']))
    with core.repository.storage.confirmation_lock(key):
        return _finish(core,value)


def _finish(core,value):
    target=job_stream(value)
    with core.repository.connect() as connection:
        if connection.execute('SELECT 1 FROM events WHERE stream=? AND type=? LIMIT 1',
                (target,COMPLETED)).fetchone():return
    try:
        with core.repository.connect():
            protected=referenced_files(core)
            storage = core.repository.storage
            refs=[storage.file_path(storage.canonical_data(ref)) for ref in value['artifact_refs']+value.get('attachment_refs',[])]
            refs=[ref for ref in refs if ref and str(storage_path(ref)) not in protected]
            if refs:
                core._delete_artifact_files(refs)
            artifact_root=(storage_path(core.root)/'artifacts').resolve()
            for ref in refs:
                path=storage_path(ref).resolve()
                if artifact_root in path.parents and path.is_file():raise CleanupIncomplete()
        if value.get('kind')!='document':
            protected = {storage_path(ref).resolve() for ref in protected}
            input_name = f"task-{int(value['task_id'])}"
            workspace_name = f"workflow-{int(value['workflow_id'])}"
            if not _path_in_use(storage_path(core.root)/'task-inputs'/input_name, protected):
                remove_inputs(core,[int(value['task_id'])])
            if not _path_in_use(storage_path(core.root)/'workspaces'/workspace_name, protected):
                remove_owned(core,'workspaces',workspace_name,directory=True)
            for run_id in value['run_ids']:
                name = f'quality-review-{int(run_id)}.jsonl'
                if not _path_in_use(storage_path(core.root)/'reviews'/name, protected):
                    remove_owned(core,'reviews',name,directory=False)
            _remove_chat_workspaces(core, value, protected)
    except (OSError,ContractError,ValueError):
        raise CleanupIncomplete() from None
    core.repository.event(target,COMPLETED,{'document_id':value['document_id']} if value.get('kind')=='document'
        else {'workflow_id':value['workflow_id']})


def resume(core):
    with core.repository.connect() as connection:
        rows=connection.execute('SELECT e.data_json FROM events e WHERE e.type=? AND NOT EXISTS '
            '(SELECT 1 FROM events done WHERE done.stream=e.stream AND done.type=?) ORDER BY e.id',
            (REQUESTED,COMPLETED)).fetchall()
    for row in rows:finish(core,json.loads(row[0]))


def purge_tasks(core,*,now=None):
    """Fixed 30-day policy; no client-selected age or cloud fallback."""
    core._actor();resume(core)
    now=now or datetime.datetime.now(datetime.timezone.utc)
    if now.tzinfo is None:raise ValueError('清理时间需要包含时区。')
    cutoff=(now-datetime.timedelta(days=RETENTION_DAYS)).isoformat()
    with core.repository.connect() as connection:
        ids=[int(row[0]) for row in connection.execute('SELECT w.id FROM workflow_runs w JOIN tasks t ON t.id=w.task_id '
            'WHERE t.trashed_at IS NOT NULL AND julianday(t.trashed_at)<=julianday(?) '
            "AND w.state!='running' AND coalesce(json_extract(w.snapshot_json,'$.pipeline_execution.active'),0)=0 "
            'AND NOT EXISTS(SELECT 1 FROM artifacts a JOIN employee_runs r ON r.id=a.employee_run_id WHERE r.workflow_run_id=w.id)',(cutoff,))]
    count=0
    for identifier in ids:
        try:core.delete_trashed_workflow(identifier,acknowledged_documents=0);count+=1
        except CleanupIncomplete:raise
        except ContractError:continue  # restored or changed after the read
    return count


def delete_document(core,identifier,*,cutoff=None):
    """Reuse the saved full revision lineage; atomically journal byte cleanup."""
    core._actor();identifier=int(identifier)
    with core.repository.storage.confirmation_lock('trash-document-delete'):
        with core.repository.connect() as connection:
            previous=connection.execute('SELECT data_json FROM events e WHERE type=? AND '
                "json_extract(data_json,'$.kind')='document' AND EXISTS "
                "(SELECT 1 FROM json_each(e.data_json,'$.artifact_ids') WHERE value=?) ORDER BY id DESC LIMIT 1",
                (REQUESTED,identifier)).fetchone()
            if previous:
                value=json.loads(previous[0])
            else:
                value=None
        if value is None:
            value=request_document(core,identifier,cutoff=cutoff)
            finish(core,value)
            return True
        finish(core,value)
    return True


def request_document(core,identifier,*,cutoff=None):
    with core.repository.connect() as connection:
        row=connection.execute('SELECT * FROM artifacts WHERE id=? AND trashed_at IS NOT NULL',(identifier,)).fetchone()
        if not row:raise ContractError('垃圾箱中没有这份文档')
        root=core._document_root_id(row)
        rows=[candidate for candidate in core._document_rows(connection,include_trashed=True)
            if core._document_root_id(candidate)==root]
        if any(candidate['trashed_at'] is None for candidate in rows):raise ContractError('请先将整份文档移入垃圾箱')
        if cutoff and any(not connection.execute('SELECT julianday(?)<=julianday(?)',
                (candidate['trashed_at'],cutoff)).fetchone()[0] for candidate in rows):raise ContractError('文档还在保留期内')
        meta = core._decode_meta(rows[-1]['meta_json'])
        attachments = attachment_files(core, rows)
        if meta.get('content_model') == 'rich-document':
            from runteams_core.documents.rich_document_assets import unpublished_uploads
            attachments.update(unpublished_uploads(core, root, referenced_files(core)))
        value={'kind':'document','document_id':int(root),'artifact_ids':[int(row['id']) for row in rows],
            'artifact_refs':[row['ref'] for row in rows], 'attachment_refs': sorted(attachments)}
        if meta.get('source') == 'pipeline_task_report':
            from runteams_core.pipelines.pipeline_task_report import REPORT_DELETED_EVENT
            core.repository.event('workflow_run:' + str(meta['pipeline_task_report']['workflow_id']),
                REPORT_DELETED_EVENT, {'document_id': root}, connection=connection)
        elif meta.get('source') == 'pipeline_delivery_attachment':
            from runteams_core.work.delivery_trash import ATTACHMENT_DELETED_EVENT
            delivery = meta['delivery_attachment']
            core.repository.event('workflow_run:' + str(delivery['workflow_id']), ATTACHMENT_DELETED_EVENT,
                {'key': delivery['key']}, connection=connection)
        for candidate in rows:connection.execute('DELETE FROM artifacts WHERE id=?',(candidate['id'],))
        core.repository.event(job_stream(value),REQUESTED,value,connection=connection)
    return value


def purge_documents(core,*,now=None):
    core._actor();resume(core)
    now=now or datetime.datetime.now(datetime.timezone.utc)
    if now.tzinfo is None:raise ValueError('清理时间需要包含时区。')
    cutoff=(now-datetime.timedelta(days=RETENTION_DAYS)).isoformat()
    with core.repository.connect() as connection:
        ids=[int(row[0]) for row in connection.execute('SELECT min(id) FROM artifacts '
            "GROUP BY coalesce(nullif(json_extract(meta_json,'$.revision_of'),0),id) "
            'HAVING sum(CASE WHEN trashed_at IS NULL OR julianday(trashed_at) IS NULL '
            'OR julianday(trashed_at)>julianday(?) THEN 1 ELSE 0 END)=0',(cutoff,))]
    count=0
    for identifier in ids:
        try:core.delete_trashed_document(identifier,_cutoff=cutoff);count+=1
        except CleanupIncomplete:raise
        except ContractError:continue
    return count


def expire(core):
    # Documents have their own 30-day lifetime. Only afterwards can an old
    # work item without any remaining delivery become eligible for expiry.
    return {'purged_documents':core.purge_expired_documents(),'purged_tasks':core.purge_expired_tasks()}

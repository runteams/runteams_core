"""Trusted pipeline workspace projections and original work admission adapter.

Never exposes employee snapshots/directories or a writable workflow cursor.
Conversation and Apps share this adapter; professional handoffs stay in R05.
"""
import copy
import hashlib
import json
from pathlib import PurePosixPath
import uuid

from runteams_core.storage import device_data
from runteams_core.pipelines import source_pipeline_work as work, source_pipeline_control as control
from runteams_core.authoring.creator_contracts import canonical, digest
from runteams_core.authoring.definition_contracts import definition_schema
from runteams_core.foundation.contracts import ContractError, PipelineIntakeContractChanged

READ_TOOL = 'runteams_pipeline_workspace'
PROPOSE_TOOL = 'runteams_propose_pipeline_work'
PROJECT_GUIDANCE_REVISION = 5
PROJECT_GUIDANCE = (
    f'For work involving a project, read contract using {READ_TOOL} first. '
    'Use intake_guidance when present to determine scope. When the team offers a read-only audit order, a request to review the project authorizes submitting that order. '
    'Deliver verified findings for read-only reviews. Implementation requires an explicit assignment. '
    'When assigning work, pass supplied URLs and authorization limits to the team. Open a URL before assignment '
    'only if the user or intake contract requires it or essential input is missing. '
    f'Use {PROPOSE_TOOL} for assignment. RunTeams applies a change_proposal after your reply ends. '
    'Once proposed, end the turn with a brief statement that the work is pending. '
    'Do not poll for its receipt or submit it again in the same turn. '
    'Report task creation or progress only from a confirmed receipt or workspace record.'
)
READ_SCHEMA = {'type':'object','properties':{
    'operation':{'type':'string','enum':['list','read','read_report','contract','receipt'],
        'description':'list accepts limit and cursor. read requires workflow_id. read_report requires report_id and revision from read. contract accepts start_column_key. receipt requires operation_id.'},
    'workflow_id':{'type':'integer','minimum':1,'description':'Required for read. Optional for read_report and must match the original work if supplied.'},
    'report_id':{'type':'integer','minimum':1,'description':'Use reports[].id from read.'},
    'revision':{'type':'integer','minimum':1,'description':'Use the fixed revision from the same report entry.'},
    'limit':{'type':'integer','minimum':1,'maximum':100},
    'cursor':{'type':'string'},'operation_id':{'type':'string'},'start_column_key':{'type':'string'}},
    'required':['operation'],'additionalProperties':False}
_TASK_INPUT = definition_schema('task_payload')['$defs']['task_payload']
_CHAT_DEFAULTS = {'schema': _TASK_INPUT['properties']['schema']['const'], 'parameters': {},
                  'context': {}, 'inputs': [], 'module_bindings': {}, 'asset_bindings': {}}
PROPOSE_SCHEMA = {'type':'object','properties':{
    'operation_id':{'type':'string','pattern':'^[0-9a-f-]{36}$'},
    'title':{'type':'string','minLength':1,'maxLength':200,
             'description':'Short, distinctive task title (aim <= 20 chars). Lead directly with the concrete scope, batch, or variation of this run; never prepend the team name, generic team verbs, or a repeated "<topic> | " prefix shared with existing cards.'},
    'payload':{**_TASK_INPUT,
               'description':'Task payload. Keep payload.objective to a concise 1-2 sentence scope for this run (aim <= 80 chars) stating only task-specific targets, counts, and special constraints; never copy numbered stage workflows, field checklists, deduplication rules, or reporting rules already in team skills.'},
    'start_column_key':{'type':'string'}},
    'required':['operation_id','title','payload'],'additionalProperties':False}
INTAKE_SCHEMA = {'type': 'object', 'properties': {
    'operation_id': PROPOSE_SCHEMA['properties']['operation_id'],
    'start_column_key': PROPOSE_SCHEMA['properties']['start_column_key'],
    'cards': {'type': 'array', 'minItems': 1, 'maxItems': 32, 'items': {
        'type': 'object', 'properties': {
            'title': PROPOSE_SCHEMA['properties']['title'],
            'project_name': {'type': 'string', 'minLength': 1, 'maxLength': 120,
                             'description': 'Optional project name. Use the title for the work itself.'},
            'objective': {'type': 'string', 'minLength': 1, 'maxLength': 8000,
                          'description': 'Concise 1-2 sentence scope for this run (aim <= 80 chars). State only task-specific targets, counts, and special constraints. Do not repeat standard pipeline stages, fields, deduplication, or reporting rules already in team skills.'},
            'parameters': {'type': 'object', 'description': 'Only the user input fields in the dispatch contract.'},
            'inputs': {'type': 'array', 'items': {'type': 'object'}},
            'asset_bindings': {'type': 'object', 'additionalProperties': {'type': 'string'}},
            'write_keys': {'type': 'array', 'uniqueItems': True, 'maxItems': 512, 'items': {
                'type': 'string', 'maxLength': 400, 'pattern': r'^\S(?:[^\r\n]*\S)?::\S(?:[^\r\n]*\S)?$'}},
        }, 'required': ['title', 'objective', 'parameters', 'write_keys'], 'additionalProperties': False}},
}, 'required': ['operation_id', 'cards'], 'additionalProperties': False}


def _conversation_schema():
    single = copy.deepcopy(PROPOSE_SCHEMA)
    payload = single['properties']['payload']
    payload['required'] = [key for key in payload['required'] if key not in _CHAT_DEFAULTS]
    for key, default in _CHAT_DEFAULTS.items():
        payload['properties'][key]['default'] = copy.deepcopy(default)
    payload['properties']['parameters']['description'] = 'User inputs declared by the selected position in the workspace contract.'
    return {'type': 'object', 'oneOf': [single, INTAKE_SCHEMA]}


CONVERSATION_PROPOSE_SCHEMA = _conversation_schema()


def bound(chat_id, actor_id=None):
    from runteams_core.pipelines.pipeline_context import current as pipeline_context
    scope=device_data.identity()
    from runteams_core.foundation.identity.work_identity import principal
    if actor_id is not None and actor_id!=principal(scope):
        raise PermissionError('账户已变化，请重新打开智能体团队。')
    return pipeline_context().binding(chat_id)


def _validate(schema, arguments):
    from jsonschema import Draft202012Validator
    from jsonschema.exceptions import best_match
    if not isinstance(arguments,dict):raise ContractError('智能体团队工作请求无效：参数应为对象。')
    if len(canonical(arguments))>96*1024:raise ContractError('智能体团队工作请求无效：内容超过 96 KB。')
    error=best_match(Draft202012Validator(schema).iter_errors(arguments))
    if error:
        where='.'.join(map(str,error.absolute_path)) or '参数'
        raise ContractError(f'智能体团队工作请求无效：{where}：{error.message[:300]}')


def _asset(core, ref):
    saved=control.read(core,ref)
    from runteams_core.pipelines.pipeline_context import current as pipeline_context
    revision,asset=pipeline_context().definition(ref)
    return saved,asset,revision


def _row(connection, ref, identifier):
    if type(identifier) is not int or not 0<identifier<2**53:raise ContractError('工作引用无效。')
    row=connection.execute('SELECT w.*,t.title,t.trashed_at,t.payload_json FROM workflow_runs w JOIN tasks t ON t.id=w.task_id WHERE w.id=?',
        (identifier,)).fetchone()
    if not row or row['trashed_at']:raise PermissionError('这项工作不存在或已移入垃圾箱。')
    frozen=json.loads(row['snapshot_json'])
    if (frozen.get('pipeline_work') or {}).get('reference')!=ref:
        raise PermissionError('这项工作不属于当前智能体团队。')
    work.verify_context(frozen['pipeline_work'],frozen['package'])
    return row,frozen


def _report_workflow_id(connection, report_id):
    """Resolve the report root as a lookup hint. _row and the submitted revision still authorize access."""
    from runteams_core.work.work_reports import SCHEMA
    if type(report_id) is not int or not 0 < report_id < 2**53:
        raise ContractError('汇报引用无效。')
    row = connection.execute(
        "SELECT json_extract(meta_json,'$.work_report.workflow_id') FROM artifacts "
        "WHERE id=? AND trashed_at IS NULL AND json_extract(meta_json,'$.revision_of')=id "
        "AND json_extract(meta_json,'$.work_report.schema')=?", (report_id, SCHEMA)).fetchone()
    if not row or type(row[0]) is not int:
        raise PermissionError('无法确认汇报所属工作，请从当前智能体团队的工作记录读取正式汇报。')
    return row[0]


def _report_references(connection, identifier, frozen):
    references=[]
    for run in connection.execute('SELECT id,output_json FROM employee_runs WHERE workflow_run_id=? ORDER BY id', (identifier,)):
        references.extend((run['id'],ref) for ref in json.loads(run['output_json']).get('report_references',[]))
    references.extend((frozen.get('employee_run_id'),ref) for ref in (frozen.get('pipeline_submission') or {}).get('reports',[]))
    result={}
    for run_id,ref in references:
        artifact=connection.execute('SELECT meta_json,trashed_at FROM artifacts WHERE id=?',(ref.get('artifact_id'),)).fetchone()
        if not artifact or artifact['trashed_at']:
            result[(ref['id'],ref['revision'])]={**copy.deepcopy(ref),'employee_run_id':run_id,'available':False}
            continue
        meta=json.loads(artifact['meta_json']);binding=meta.get('work_report') or {}
        if (binding.get('workflow_id')!=identifier or binding.get('employee_run_id')!=run_id or
                meta.get('revision_of')!=ref.get('id') or meta.get('revision',1)!=ref.get('revision') or
                meta.get('sha256')!=ref.get('sha256')):
            raise ContractError('正式汇报与原工作或固定版本不一致。')
        result[(ref['id'],ref['revision'])]={**copy.deepcopy(ref),'employee_run_id':run_id,'available':True}
    return list(result.values())


def _summary(row, frozen):
    from runteams_core.pipelines.source_pipeline_flow import with_review_request
    frozen = with_review_request(row, frozen)
    definition=frozen['pipeline_work']['asset']['pipeline']
    position=next((p for p in definition['positions'] if p['key']==row['cursor_key']),None)
    if position is None:
        state=next(p for p in definition.get('states',[]) if p['key']==row['cursor_key'])
        position={**state,'kind':'state'}
    submission=frozen.get('pipeline_submission') or {}
    return {'workflow_id':row['id'],'task_id':row['task_id'],'title':row['title'],'state':row['state'],
        'position':{key:position[key] for key in ('key','name','kind','prompt') if key in position},
        'visit':frozen['pipeline_visit'],'generation':frozen['pipeline_generation'],
        'updated_at':row['updated_at'],'summary':submission.get('result',{}).get('summary') or (frozen.get('pipeline_feedback') or {}).get('summary',''),
        'summary_position_key':frozen['pipeline_work']['position_key'] if submission else (frozen.get('pipeline_feedback') or {}).get('from'),
        'waiting':copy.deepcopy(frozen.get('pipeline_waiting')),
        'handoff_issue':copy.deepcopy(frozen.get('pipeline_handoff')),
        'needs_reconciliation':bool(frozen.get('pipeline_unresolved') or frozen.get('send_admitted') and row['state'] in ('interrupted','needs_human','failed')),
        'settlement_pending':bool(frozen.get('pipeline_recovery_pending')),
        'error':frozen.get('pipeline_program_error','')}


def read(core, chat_id, arguments, *, actor_id=None):
    scope=device_data.identity();ref=bound(chat_id,actor_id);core._actor();_validate(READ_SCHEMA,arguments)
    operation=arguments['operation']
    required = {'read': {'workflow_id'}, 'read_report': {'report_id', 'revision'},
                'receipt': {'operation_id'}}.get(operation, set())
    optional = {'list': {'limit', 'cursor'}, 'read_report': {'workflow_id'},
                'contract': {'start_column_key'}}.get(operation, set())
    fields = required | optional
    if set(arguments)-{'operation'}-fields or not required<=set(arguments):
        expected = '需要 ' + '、'.join(sorted(required)) if required else ''
        if optional:
            expected += ('，可选 ' if required else '仅可带 ') + '、'.join(sorted(optional))
        raise ContractError(f'工作读取参数不完整或包含多余字段：{operation} 除 operation 外{expected}。')
    if operation=='contract':
        saved,asset,revision=_asset(core,ref)
        contract=control.dispatch_contract(core,ref,arguments.get('start_column_key'))
        result={**contract,'generation':(saved['bundle'] or {}).get('generation',0),'source_revision':revision,
            'status':saved['status'],'positions':[{k:p[k] for k in ('key','name','kind')} for p in asset['pipeline']['positions']]}
        if intake_guidance := asset['pipeline'].get('intake_guidance'):
            result['intake_guidance'] = intake_guidance
    elif operation=='receipt':
        operation_id=_admission_id(chat_id,arguments['operation_id'])
        with core.repository.connect() as connection:
            batch = connection.execute("SELECT data_json FROM events WHERE stream=? AND type='pipeline.workspace_batch_admitted'",
                ('source-pipeline-workspace-operation:' + operation_id,)).fetchone()
            row=connection.execute("SELECT data_json FROM events WHERE stream=? AND type='pipeline.work_admitted' ORDER BY id DESC LIMIT 1",
                ('source-pipeline-operation:'+operation_id,)).fetchone()
            if batch:
                items = [_summary(*_row(connection, ref, card['workflow_id'])) for card in json.loads(batch[0])['run_cards']]
                result = {'status': 'committed', 'operation_id': arguments['operation_id'], 'works': items}
            elif row:
                identifier=json.loads(row[0])['workflow_id'];current,frozen=_row(connection,ref,identifier)
                result={'status':'committed','operation_id':arguments['operation_id'],'work':_summary(current,frozen)}
            else:result={'status':'unknown','operation_id':arguments['operation_id']}
    else:
        with core.repository.connect() as connection:
            if operation=='list':
                saved,asset,revision=_asset(core,ref)
                cursor=arguments.get('cursor','')
                if cursor and (not cursor.isdecimal() or len(cursor)>16):raise ContractError('工作分页位置无效。')
                limit=arguments.get('limit',50)
                rows=connection.execute("SELECT w.id FROM workflow_runs w JOIN tasks t ON t.id=w.task_id "
                    "WHERE t.trashed_at IS NULL AND json_extract(w.snapshot_json,'$.pipeline_work.reference.source_id')=? "
                    "AND json_extract(w.snapshot_json,'$.pipeline_work.reference.pipeline_source')=? AND json_extract(w.snapshot_json,'$.pipeline_work.reference.schema')=? AND w.id<? ORDER BY w.id DESC LIMIT ?",
                    (ref['source_id'],ref['pipeline_source'],ref['schema'],int(cursor) if cursor else 2**53,limit+1)).fetchall()
                items=[];size=0
                for entry in rows[:limit]:
                    item=_summary(*_row(connection,ref,entry['id']));count=len(canonical(item))
                    if items and size+count>256*1024:break
                    items.append(item);size+=count
                counts={r['state']:r['n'] for r in connection.execute(
                    "SELECT w.state,count(*) AS n FROM workflow_runs w JOIN tasks t ON t.id=w.task_id "
                    "WHERE t.trashed_at IS NULL AND json_extract(w.snapshot_json,'$.pipeline_work.reference.source_id')=? "
                    "AND json_extract(w.snapshot_json,'$.pipeline_work.reference.pipeline_source')=? "
                    "AND json_extract(w.snapshot_json,'$.pipeline_work.reference.schema')=? GROUP BY w.state",
                    (ref['source_id'],ref['pipeline_source'],ref['schema']))}
                operations=[json.loads(r[0]) for r in connection.execute(
                    "SELECT data_json FROM events WHERE type='pipeline.workspace_admitted' "
                    "AND json_extract(data_json,'$.chat_identity')=? ORDER BY id DESC LIMIT 50",(device_data.epoch(chat_id),))]
                runtime=control.state(core,ref)
                result={'name':asset['pipeline']['name'],'pipeline':copy.deepcopy(asset['pipeline']),'counts':counts,'total':sum(counts.values()),
                    'runtime':{'status':runtime['status'],'revision':saved['revision'],
                    'source_revision':revision,'generation':(saved['bundle'] or {}).get('generation',0),'pause_error':saved.get('pause_error','')},
                    'items':items,'recent_operations':[{'operation_id':r['operation_id'],'workflow_id':r['workflow_id']} for r in operations],'next_cursor':str(rows[len(items)-1]['id']) if len(rows)>len(items) else None}
            else:
                identifier = arguments.get('workflow_id')
                if operation == 'read_report' and identifier is None:
                    identifier = _report_workflow_id(connection, arguments['report_id'])
                row,frozen=_row(connection,ref,identifier)
                reports=_report_references(connection,row['id'],frozen)
                if operation=='read':
                    attempts=[];seen=set()
                    for visit in [*(item['snapshot'] for item in frozen.get('pipeline_history',[])),frozen]:
                        run_id=visit.get('employee_run_id')
                        if not run_id or run_id in seen:continue
                        seen.add(run_id)
                        attempt=connection.execute('SELECT state FROM employee_runs WHERE id=? AND workflow_run_id=?',(run_id,row['id'])).fetchone()
                        if not attempt:raise ContractError('岗位访问记录无法读取。')
                        attempts.append({'visit':visit['pipeline_visit'],'position_key':visit['pipeline_work']['position_key'],
                            'state':attempt['state'],'employee_run_id':run_id})
                    result={**_summary(row,frozen),'attempts':attempts,'reports':reports,
                        'result':copy.deepcopy((frozen.get('pipeline_submission') or {}).get('result'))}
                else:
                    selected=next((r for r in reports if r['id']==arguments['report_id'] and r['revision']==arguments['revision']),None)
                    if selected is None:raise PermissionError('这份汇报版本不属于当前智能体团队工作的正式交付。')
                    if not selected['available']:raise ContractError('原正式汇报已删除或暂不可用，请查看原工作记录。')
                    from runteams_core.work.work_reports import _agent_document
                    document=core.historical_document_detail(selected['artifact_id'])
                    if not document or document['revision']!=selected['revision'] or hashlib.sha256(document['content'].encode()).hexdigest()!=selected['sha256']:
                        raise ContractError('原正式汇报的固定内容无法读取。')
                    result={'workflow_id':row['id'],'reference':selected,'document':_agent_document(document)}
    device_data.check(scope)
    return {**result,'read_only':True,'storage_scope':'device'}


def _admission_id(chat_id, operation_id):
    try:
        if str(uuid.UUID(operation_id))!=operation_id:raise ValueError()
    except (ValueError,TypeError,AttributeError):raise ContractError('请保留原工作操作编号。') from None
    return str(uuid.uuid5(uuid.UUID(operation_id),'pipeline-work:'+device_data.epoch(chat_id)))


def proposal(core, chat_id, arguments, *, actor_id=None, composer=True):
    from runteams_core.work.work_titles import clean_agent_title
    ref=bound(chat_id,actor_id);_validate(PROPOSE_SCHEMA,arguments)
    _admission_id(chat_id,arguments['operation_id'])
    saved,asset,revision=_asset(core,ref)
    if saved['status']!='running':raise ContractError('智能体团队已暂停，不能交办新工作。')
    title = (clean_agent_title(arguments['title'], asset['pipeline']['name'])
             if composer else arguments['title'].strip()) or arguments['title'].strip()
    payload=copy.deepcopy(arguments['payload'])
    work._request({'operation_id':arguments['operation_id'],'reference':ref,'title':title,'payload':payload})
    if payload.get('module_bindings'):
        raise PermissionError('共享业务授权必须沿原资料入口检查。')
    contract=control.dispatch_contract(core,ref,arguments.get('start_column_key'))
    if composer:
        from runteams_core.storage import product_store
        from runteams_core.assets import local_references
        messages=product_store.get_chat(chat_id).get('messages') or []
        index=next((i for i in range(len(messages)-1,-1,-1) if messages[i]['role']=='user'),None)
        source=local_references.conversation_source(messages[index].get('attachments') or [],messages[:index]) if index is not None else {}
        available={r['grant_id'] for r in source.get('available_local_references',[])}
        mapping={}
        for key,value in payload.get('asset_bindings',{}).items():
            if not isinstance(value,str) or not value.isdecimal() or int(value) not in available:
                raise PermissionError('只能交办本次对话中用户实际提供的资料。')
            mapping[key]=int(value)
        for item in payload.get('inputs',[]):
            grant=item.get('asset_grant_id')
            if grant is not None:
                if not isinstance(grant,str) or not grant.isdecimal() or int(grant) not in available:
                    raise PermissionError('任务资料不能携带未经确认的本机授权。')
                local_references.reference(int(grant))
        if mapping or source.get('local_references'):
            bindings,extra=local_references.bind_task({'asset_bindings':mapping},contract['assets'],source)
            payload['asset_bindings']={key:str(value) for key,value in bindings.items()}
            existing={item.get('asset_grant_id') for item in payload.get('inputs',[])}
            payload.setdefault('inputs',[]).extend({'name':item['name'],'asset_grant_id':str(item['grant_id'])}
                for item in extra if str(item['grant_id']) not in existing)
    elif payload.get('asset_bindings') or any(item.get('asset_grant_id') for item in payload.get('inputs',[])):
        raise PermissionError('作者页面不能借用用户会话的本机资料授权。')
    if set(payload.get('context',{})) & {'pipeline_stage','employee_work','pipeline_work','dispatch_authorization_event_id'}:
        raise PermissionError('任务内容不能声明岗位身份或交接授权。')
    data={'operation_id':arguments['operation_id'],'reference':ref,'title':title,'payload':payload,
        **({'start_column_key':arguments['start_column_key']} if 'start_column_key' in arguments else {})}
    work._request(data)
    parameters=asset['pipeline'].get('parameters',[])
    if parameters and set(payload.get('parameters',{}))-{p['key'] for p in parameters if p.get('source')=='user' and p['type']!='secret'}:
        raise ContractError('不能由任务创建者代填员工产出。')
    if contract['kind']=='employee':
        from runteams_core.authoring.compilation.creator_validation import validate_data
        validate_data(contract['input_schema'],payload.get('parameters',{}))
    data['payload']=payload
    action={'op':'create_pipeline_work',**data,'source_revision':revision,'generation':(saved['bundle'] or {}).get('generation',0)}
    summary = '交给「'+asset['pipeline']['name']+'」处理「'+title+'」'
    if goal := contract.get('delivery_goal'):
        selected = payload.get('parameters', {}).get(goal['parameter'], goal['default'])
        if isinstance(selected, str) and selected:
            summary += ' · 交付目标「' + selected + '」'
    return {'summary':summary,'actions':[action],'count':1}


def _intake_requests(arguments, pipeline_name=''):
    from collections import Counter
    from runteams_core.work.work_titles import _COMPOUND_DELIMITER, clean_agent_title
    _validate(INTAKE_SCHEMA, arguments)
    try:
        batch_id = uuid.UUID(arguments['operation_id'])
        if str(batch_id) != arguments['operation_id']:
            raise ValueError
    except ValueError:
        raise ContractError('请保留原工作操作编号。') from None
    prefix_counts = Counter()
    for card in arguments['cards']:
        raw_title = ' '.join(str(card.get('title') or '').split()).strip()
        match = _COMPOUND_DELIMITER.search(raw_title)
        if match and 1 <= match.start() <= 32:
            prefix_counts[raw_title[:match.start()].strip().lower()] += 1
    shared_prefixes = tuple(prefix for prefix, count in prefix_counts.items() if count >= 2)
    titles, owners = set(), {}
    requests = []
    for index, card in enumerate(arguments['cards']):
        title = clean_agent_title(card['title'], pipeline_name, shared_prefixes=shared_prefixes) or card['title'].strip()
        if title in titles:
            raise ContractError('接单计划里的任务卡名称必须不同。')
        titles.add(title)
        for key in card['write_keys']:
            path, _, _ = key.partition('::')
            resource = PurePosixPath(path)
            if (resource.is_absolute() or resource.as_posix() != path or resource == PurePosixPath('.')
                    or '..' in resource.parts or '\\' in path or ':' in path):
                raise ContractError(f'资源键「{key}」须使用项目内的规范相对路径。')
            if key in owners:
                raise ContractError(f'资源键「{key}」只能由一张卡负责，已分给「{owners[key]}」。')
            owners[key] = title
        payload = {**copy.deepcopy(_CHAT_DEFAULTS), 'objective': card['objective'],
            'parameters': copy.deepcopy(card['parameters']), 'context': {'intake_write_keys': card['write_keys'].copy()},
            **{key: copy.deepcopy(card[key]) for key in ('inputs', 'asset_bindings') if key in card}}
        if 'project_name' in card:
            payload['context']['project_name'] = card['project_name']
        requests.append({'operation_id': str(uuid.uuid5(batch_id, str(index))), 'title': title, 'payload': payload,
            **({'start_column_key': arguments['start_column_key']} if 'start_column_key' in arguments else {})})
    return requests


def conversation_proposal(core, chat_id, arguments, *, actor_id=None):
    _validate(CONVERSATION_PROPOSE_SCHEMA, arguments)
    ref = bound(chat_id, actor_id)
    saved, asset, revision = _asset(core, ref)
    guidance = asset['pipeline'].get('intake_guidance')
    if not guidance and 'cards' not in arguments:
        if 'intake_write_keys' in (arguments['payload'].get('context') or {}):
            raise ContractError('请通过任务卡的 write_keys 提供资源键写入归属。')
        # Complete only omitted envelope fields at the conversation boundary.
        # Explicit values still pass through the same contract and grant checks.
        payload = {**copy.deepcopy(_CHAT_DEFAULTS), **arguments['payload']}
        return proposal(core, chat_id, {**arguments, 'payload': payload}, actor_id=actor_id)
    if not guidance or 'cards' not in arguments:
        raise ContractError('请先读取团队接单合同，按合同一次提交同一委托的全部任务卡。')
    requests = _intake_requests(arguments, asset['pipeline']['name'])
    for request in requests:
        proposal(core, chat_id, request, actor_id=actor_id)
    action = {'op': 'create_pipeline_work', 'reference': ref, 'source_revision': revision,
        'generation': (saved['bundle'] or {}).get('generation', 0), **copy.deepcopy(arguments)}
    return {'summary': f'交给「{asset["pipeline"]["name"]}」处理 {len(requests)} 张任务卡',
        'actions': [action], 'count': len(requests)}


def committed(core, chat_id, arguments):
    """Recover the original admission even while paused; never starts work."""
    from runteams_core.work.work_titles import clean_agent_title
    ref=bound(chat_id);_validate(PROPOSE_SCHEMA,arguments)
    _,asset,_=_asset(core,ref)
    title=clean_agent_title(arguments['title'],asset['pipeline']['name']) or arguments['title'].strip()
    request={**copy.deepcopy(arguments),'title':title,'reference':ref,'operation_id':_admission_id(chat_id,arguments['operation_id'])}
    key,normalized=work._request(request)
    identifier=work._receipt(core,key,normalized)
    if identifier is None:return None
    return read(core,chat_id,{'operation':'receipt','operation_id':arguments['operation_id']})


def dispatch_app(core, chat_id, action, guard, notify=None):
    """Only the host's completed native approval may enter this transaction."""
    core._actor();bound(chat_id)
    with core.repository.connect() as connection:
        guard()
        authorization=core.repository.event('chat:'+str(chat_id),'task.dispatch_authorized',
            {'chat_id':chat_id,'device_chat_identity':device_data.epoch(chat_id),'surface':'pipeline-app'},
            source='native_app',connection=connection)
        apply_action(core,action,{'chat_id':chat_id,'dispatch_authorization_event_id':authorization})
    if notify is not None:
        try:notify()
        except Exception:__import__('logging').getLogger(__name__).exception('Pipeline work admitted; worker wake needs recovery')
    return read(core,chat_id,{'operation':'receipt','operation_id':action['operation_id']})


def _authorization(connection, chat_id, source):
    event = connection.execute('SELECT type,data_json FROM events WHERE id=?',
        (source.get('dispatch_authorization_event_id'),)).fetchone()
    grant = json.loads(event['data_json']) if event else {}
    if (not event or event['type'] != 'task.dispatch_authorized' or grant.get('chat_id') != chat_id
            or grant.get('device_chat_identity') != device_data.epoch(chat_id)):
        raise PermissionError('请通过原用户交办或确认入口受理。')
    return grant


def _apply_card(core, action, source):
    chat_id=(source or {}).get('chat_id');ref=bound(chat_id)
    allowed={'op','operation_id','reference','title','payload','source_revision','generation','start_column_key'}
    if (not isinstance(action,dict) or set(action)-allowed or not (allowed-{'start_column_key'})<=set(action)
            or action.get('reference')!=ref):
        raise PermissionError('交办事项不属于当前智能体团队。')
    request={key:copy.deepcopy(action[key]) for key in ('operation_id','reference','title','payload','start_column_key') if key in action}
    request['operation_id']=_admission_id(chat_id,action['operation_id'])
    key,normalized=work._request(request)
    with core.repository.connect() as connection:
        grant = _authorization(connection, chat_id, source)
        previous=work._receipt(core,key,normalized,connection)
        if previous is None:
            saved,_,revision=_asset(core,ref)
            if action.get('source_revision')!=revision or action.get('generation')!=(saved['bundle'] or {}).get('generation',0):
                raise ContractError('智能体团队已更新，请按当前岗位和输入重新检查交办事项。')
            # Revalidate the same submitted fields; this does not supply a
            # professional conclusion, bypass pause, or approve an edge.
            proposal(core,chat_id,{k:action[k] for k in ('operation_id','title','payload','start_column_key') if k in action},
                composer=grant.get('surface')!='pipeline-app')
        result=work.create(core,request,expected_revision=action['source_revision'],
                           language_policy=source.get('language_policy'))
        stream='source-pipeline-workspace-operation:'+key
        if not connection.execute("SELECT 1 FROM events WHERE stream=? AND type='pipeline.workspace_admitted'",(stream,)).fetchone():
            core.repository.event(stream,'pipeline.workspace_admitted',{'chat_identity':device_data.epoch(chat_id),
                'operation_id':action['operation_id'],'workflow_id':result['workflow']['id']},connection=connection)
    workflow=result['workflow']
    return '已受理「'+action['title']+'」',{'run_card':{'workflow_id':workflow['id'],'task_id':workflow['task_id'],
        'title':action['title'],'state':workflow['state'],'pipeline_reference':ref,'storage_scope':'device'}}


def apply_action(core, action, source):
    """Apply a single card or a complete intake under the original authorization."""
    if 'cards' not in action:
        return _apply_card(core, action, source)
    chat_id = source.get('chat_id')
    ref = bound(chat_id)
    request = {key: action[key] for key in INTAKE_SCHEMA['properties'] if key in action}
    fields = {'op', 'reference', 'source_revision', 'generation'}
    if set(action) != fields | request.keys() or action['reference'] != ref:
        raise PermissionError('交办事项不属于当前智能体团队。')
    _intake_requests(request)
    stream = 'source-pipeline-workspace-operation:' + _admission_id(chat_id, request['operation_id'])
    with core.repository.connect() as connection:
        _authorization(connection, chat_id, source)
        row = connection.execute("SELECT data_json FROM events WHERE stream=? AND type='pipeline.workspace_batch_admitted'",
            (stream,)).fetchone()
        if row:
            saved_receipt = json.loads(row[0])
            if saved_receipt['request_sha256'] != digest(request):
                raise ContractError('原操作编号已用于其他接单内容。')
            receipts = saved_receipt['run_cards']
            return f'已受理 {len(receipts)} 张任务卡', {'run_cards': receipts}
        saved, asset, revision = _asset(core, ref)
        requests = _intake_requests(request, asset['pipeline']['name'])
        generation = (saved['bundle'] or {}).get('generation', 0)
        if (not asset['pipeline'].get('intake_guidance') or action['source_revision'] != revision
                or action['generation'] != generation):
            raise PipelineIntakeContractChanged('智能体团队已更新，请按当前接单合同重新检查。')
        receipts = []
        for card in requests:
            _, effect = _apply_card(core, {**card, 'op': action['op'], 'reference': ref,
                'source_revision': revision, 'generation': generation}, source)
            receipts.append(effect['run_card'])
            # Admitting the first card can install this source revision. The
            # other cards must use the newly installed generation in this transaction.
            generation = (control.read(core, ref, connection)['bundle'] or {}).get('generation', 0)
        core.repository.event(stream, 'pipeline.workspace_batch_admitted',
            {'request_sha256': digest(request), 'run_cards': receipts}, connection=connection)
    return f'已受理 {len(receipts)} 张任务卡', {'run_cards': receipts}

/* Results, delivered files and work items shown beside tasks and documents. */
let _contextResultsSequence=0;
function contextResultsRoute(scope,item=''){
  if(scope.source_pipeline_reference){const path=RunTeamsSourcePipelines.pageRoute(scope.source_pipeline_reference);if(path)return path+'?results=1';}
  const url=appRouteLocation();
  url.searchParams.set('results','1');
  url.searchParams.delete('result');url.searchParams.delete('item');url.searchParams.delete('workflow');url.searchParams.delete('delivery');
  if(scope.workflow_id)url.searchParams.set('workflow',scope.workflow_id);
  if(item)url.searchParams.set('item',item);
  return url.pathname+url.search+url.hash;
}
async function openContextResults(scope,options={}){
  const employeeReference=scope.employee_reference||null,employeeId=Number(scope.employee_id)||0,workflowId=Number(scope.workflow_id)||0,pipelineId=Number(scope.pipeline_id)||0;
  if(!employeeReference&&!employeeId&&!workflowId&&!pipelineId)return;
  if(requestDetailWorkspaceLeave(()=>openContextResults(scope,options)))return;
  const previous=S.sel?.type==='core-results'?S.sel.returnTo:S.sel;
  const returnTo=workflowId&&previous?.type==='core-workflow'&&Number(previous.id)===workflowId?previous:null;
  const selection={type:'core-results',id:employeeReference?RunTeamsEmployeeDirectory.referenceKey(employeeReference):employeeId||workflowId||pipelineId,scope:{employee_reference:employeeReference,employee_id:employeeId,workflow_id:workflowId,pipeline_id:pipelineId},returnTo,workbenchReturn:options.workbenchReturn,resultKey:options.delivery||'',status:'loading',data:null};
  selectDetailWorkspace(selection);
  S.workItemSelected=options.item||'';S.workItems=[];S.workItemsError='';S.workItemsLoading=false;
  const route=new URL(contextResultsRoute(S.sel.scope,S.workItemSelected),location.href);
  if(S.sel.resultKey)route.searchParams.set('delivery',S.sel.resultKey);
  setAppUrl(route.pathname+route.search+route.hash,true);
  render();await refreshContextResults();
}
function toggleContextResults(employeeId){
  if(S.sel?.type==='core-results')return closeContextResults();
  return openContextResults({employee_id:Number(employeeId)});
}

function closeContextResults(){
  if(S.sel?.type!=='core-results')return;
  selectDetailWorkspace(S.sel.overviewReturn||null);render();
}
function returnToContextResultTask(){
  const task=S.sel?.type==='core-results'?S.sel.returnTo:null;
  if(task?.type!=='core-workflow')return;
  selectDetailWorkspace(task);render();
}
async function refreshContextResults(preserveExisting=false){
  if(S.sel?.attemptContext)return RunTeamsWorkRecords.refreshOpenAttempt(S.sel);
  if(S.sel?.type!=='core-results')return;
  const selection=S.sel,sequence=++_contextResultsSequence,scopeToken=workspaceAccountCacheToken(),current=()=>S.sel===selection&&sequence===_contextResultsSequence&&scopeToken===workspaceAccountCacheToken();
  if(!preserveExisting){selection.status='loading';selection.error='';render();}
  try{
    const scope=selection.scope,query=scope.employee_reference?'employee_reference='+encodeURIComponent(JSON.stringify(scope.employee_reference)):scope.employee_id?`employee_id=${scope.employee_id}`:scope.workflow_id?`workflow_id=${scope.workflow_id}`:`pipeline_id=${scope.pipeline_id}`;
    const data=RunTeamsWorkRecords.readResults(await api(`${scope.employee_reference?'/api/device/work/results':'/api/core/results'}?${query}`));
    if(!current())return;
    selection.data=data;
    const results=data.results;
    if(S.workItemSelected){
      const owner=results.find(r=>r.references?.some(ref=>ref.key===S.workItemSelected));
      if(owner)selection.resultKey=owner.key;
      else S.workItemSelected='';
    }
    if(!results.some(r=>r.key===selection.resultKey))selection.resultKey='';
    const selectedRef=results.find(r=>r.key===selection.resultKey)?.references?.find(r=>r.key===S.workItemSelected);
    if(selectedRef&&resultReferenceAdapter(selectedRef).load){
      await resultReferenceAdapter(selectedRef).load(selectedRef);if(!current())return;
    }
    selection.status='ready';scheduleResultActionProgress(selection);
    const url=appRouteLocation();url.searchParams.delete('delivery');url.searchParams.delete('item');
    if(selection.resultKey)url.searchParams.set('delivery',selection.resultKey);
    if(S.workItemSelected)url.searchParams.set('item',S.workItemSelected);
    setAppUrl(url.pathname+url.search+url.hash,true);
    if(RunTeamsWorkRecords.employeeTaskRecord(results.find(row=>row.key===selection.resultKey),selection))
      return RunTeamsWorkRecords.openEmployeeTask(selection.resultKey);
  }catch(error){if(current()){selection.status='error';selection.error=error.message;}}
  if(current()){render();if(S.workItemSelected)revealContextResultReference();void globalThis.RunTeamsWorkRecords?.loadReport?.(selection);}
}
function revealContextResultReference(){
  document.querySelector('#rgDrawer .result-reference-summary[aria-expanded="true"]')?.scrollIntoView({block:'start'});
}
function contextResultNoteMarkup(value,error=false){
  const text=String(value||'');if(!text)return '';
  if(error)return `<p class="field-error rt-error-detail">${esc(text)}</p>`;
  return `<p>${esc(text.length>180?text.slice(0,180)+'…':text)}</p>${text.length>180?`<details><summary data-app-i18n="workRecordDetail.fullConclusion">完整结论</summary><p>${esc(text)}</p></details>`:''}`;
}
function resultValueMarkup(value,schema={},depth=0){
  if(value===null||value===undefined)return '<span class="context-result-meta" data-app-i18n="workRecordDetail.notProvided">未提供</span>';
  if(typeof value==='boolean')return value?'<span data-app-i18n="workRecordDetail.yes">是</span>':'<span data-app-i18n="workRecordDetail.no">否</span>';
  if(typeof value!=='object')return `<span>${esc(String(value))}</span>`;
  if(depth>4)return `<details><summary data-app-i18n="workRecordDetail.expandContent">展开内容</summary>${coreJsonViewerMarkup(value,'',{label:'显示方式'})}</details>`;
  if(Array.isArray(value)){
    if(!value.length)return '<span class="context-result-meta" data-app-i18n="workRecordDetail.noItems">无</span>';
    return `<ol class="result-value-list">${value.map(v=>`<li>${resultValueMarkup(v,schema.items||{},depth+1)}</li>`).join('')}</ol>`;
  }
  const properties=schema.properties||{};
  return `<dl class="result-fields">${Object.entries(value).map(([key,v])=>`<div><dt>${esc(properties[key]?.title||key)}</dt><dd>${resultValueMarkup(v,properties[key]||{},depth+1)}</dd></div>`).join('')}</dl>`;
}
function resultFieldsMarkup(fields){
  return `<dl class="result-fields">${(fields||[]).map(field=>`<div><dt>${esc(field.label||field.key)}</dt><dd>${resultValueMarkup(field.value,field.schema||{})}</dd></div>`).join('')}</dl>`;
}
function resultLead(text,state){
  const value=String(text||'').trim();
  if(!['blocked','failed'].includes(state))return value;
  const first=value.match(/^.+?[。！？\n]/)?.[0]?.trim()||'';
  if(first&&first.length<=160)return first;
  return value.length<=160?value:`${value.slice(0,160).trimEnd()}…`;
}
function resultSummaryLead(value){
  const summary=String(value||'').trim();
  const first=summary.match(/^.+?[。！？\n]/)?.[0]?.trim()||'';
  return first&&first.length<=140?first:summary.length<=160?summary:`${summary.slice(0,160).trimEnd()}…`;
}
function resultActionMarkup(action){
  const execution=action.execution,feedback=S.sel?.actionFeedback?.[`${action.source_run_id}:${action.id}`]||{};
  const state=execution?(execution.trashed?{key:'workRecordDetail.trashed',label:'已移入垃圾箱'}:workRecordStateCopy(execution.state)):null;
  const required=new Set(action.input_schema?.required||[]);
  const fields=Object.entries(action.input_schema?.properties||{}).map(([key,schema])=>{
    const attrs=`data-result-action-input="${esc(key)}" data-value-type="${esc(schema.type)}" ${required.has(key)?'required':''}`;
    const label=esc(schema.title||key)+(required.has(key)?' <small data-app-i18n="workRecordDetail.required">必填</small>':'');
    const control=schema.enum?`<select class="inp" ${attrs}><option value="" data-app-i18n="workRecordDetail.choose">请选择</option>${schema.enum.map(v=>`<option value="${esc(String(v))}" ${v===schema.default?'selected':''}>${esc(String(v))}</option>`).join('')}</select>`:schema.type==='boolean'?`<select class="inp" ${attrs}><option value="" data-app-i18n="workRecordDetail.choose">请选择</option><option value="true" ${schema.default===true?'selected':''} data-app-i18n="workRecordDetail.yes">是</option><option value="false" ${schema.default===false?'selected':''} data-app-i18n="workRecordDetail.no">否</option></select>`:`<input class="inp" type="${['number','integer'].includes(schema.type)?'number':'text'}" ${schema.type==='integer'?'step="1"':''} ${attrs} value="${esc(String(schema.default??''))}">`;
    return `<label class="field"><span>${label}</span>${control}${schema.description?`<small>${esc(schema.description)}</small>`:''}</label>`;
  }).join('');
  const controls=execution?`<div class="result-action-controls"><button class="btn sm" type="button" onclick="workItemOpenTask(${Number(execution.workflow_id)})" data-app-i18n="workRecordDetail.viewTask">查看任务</button><button class="btn sm ghost" type="button" onclick="refreshResultAction(this)" data-app-i18n="workRecordDetail.refreshStatus">更新状态</button></div>`:action.enabled?`<form onsubmit="event.preventDefault();performResultAction(this)">${fields}<button class="btn pri sm" type="submit" data-app-i18n="workRecordDetail.startAction" data-app-i18n-vars="${esc(JSON.stringify({name:action.label}))}">开始${esc(action.label)}</button></form>`:`<p class="field-error"${action.reason?'':' data-app-i18n="workRecordDetail.actionUnavailable"'}>${esc(action.reason||'此操作暂不可用。')}</p><button class="btn sm" type="button" onclick="refreshResultAction(this)" data-app-i18n="workRecordDetail.checkAgain">重新检查</button>`;
  const count=Number(action.artifact_count)||0;
  const attachments=count>0?`<p class="context-result-meta" data-app-i18n="workRecordDetail.reusedAttachments" data-app-i18n-vars="${esc(JSON.stringify({count}))}">沿用交付附件：${count} 份</p>`:'';
  const grants=action.asset_names?.length?`<p class="context-result-meta"><span data-app-i18n="workRecordDetail.existingAccess">使用已有授权：</span> <span>${esc(action.asset_names.join(' · '))}</span></p>`:'';
  const assignee=action.target_label?`<p class="context-result-meta" data-app-i18n="workRecordDetail.assignedTo" data-app-i18n-vars="${esc(JSON.stringify({name:action.target_label}))}">交给 ${esc(action.target_label)}</p>`:'';
  const acceptance=action.acceptance?.length?`<ul class="result-action-acceptance">${action.acceptance.map(value=>`<li>${esc(String(value))}</li>`).join('')}</ul>`:'';
  return `<section class="result-action result-action-flat" data-result-action="${esc(action.id)}" data-source-run="${Number(action.source_run_id)}"><div class="result-action-head"><b>${esc(action.label)}</b>${state?`<small data-app-i18n="${state.key}">${esc(state.label)}</small>`:''}</div>${action.description?`<p>${esc(action.description)}</p>`:''}${assignee}${attachments}${grants}${acceptance}${controls}<p class="field-error result-action-error" role="alert"${feedback.errorKey?` data-app-i18n="${esc(feedback.errorKey)}"`:''}>${feedback.errorKey?esc(RunTeamsLocale.t(feedback.errorKey)): ''}</p></section>`;
}
async function readResultActionProgress(selection,runId){
  selection.actionRequestSequences||={};const sequence=(selection.actionRequestSequences[runId]||0)+1;selection.actionRequestSequences[runId]=sequence;
  let data;try{data=await api(`/api/core/results/actions?source_run_id=${Number(runId)}`);}catch(error){data={error:error.message};}
  if(S.sel!==selection||selection.actionRequestSequences[runId]!==sequence)return null;
  return data;
}
function scheduleResultActionProgress(selection){
  if(S.sel!==selection||selection.actionPoll)return;
  const active=(selection.data?.results||[]).flatMap(r=>r.contributions||[]).filter(r=>(r.actions||[]).some(a=>['ready','running'].includes(a.execution?.state)));
  if(!active.length)return;
  selection.actionPoll=setTimeout(async()=>{
    selection.actionPoll=null;if(S.sel!==selection)return;
    await Promise.all(active.map(async run=>{
      const data=await readResultActionProgress(selection,run.id);
      if(!data)return;
      if(data.error){
        const errorKey='workRecordDetail.actionStatusFailed';
        selection.actionFeedback||={};
        for(const host of document.querySelectorAll('#rgDrawer [data-result-action]')){
          if(Number(host.dataset.sourceRun)!==Number(run.id))continue;
          selection.actionFeedback[`${run.id}:${host.dataset.resultAction}`]={open:host.open,errorKey};
          setResultActionError(host,errorKey);
        }
        return;
      }
      run.actions=data.actions||[];
      for(const host of document.querySelectorAll('#rgDrawer [data-result-action]')){
        if(Number(host.dataset.sourceRun)!==Number(run.id))continue;
        const action=run.actions.find(a=>a.id===host.dataset.resultAction);if(!action?.execution)continue;
        selection.actionFeedback||={};selection.actionFeedback[`${run.id}:${action.id}`]={open:host.open};host.outerHTML=resultActionMarkup(action);
      }
    }));
    scheduleResultActionProgress(selection);
  },3000);
}
function findResultAction(selection,runId,id){
  return (selection?.data?.results||[]).flatMap(r=>r.contributions||[]).find(r=>Number(r.id)===runId)?.actions?.find(a=>a.id===id);
}
async function performResultAction(form){
  const host=form.closest('[data-result-action]'),selection=S.sel,runId=Number(host.dataset.sourceRun),action=findResultAction(selection,runId,host.dataset.resultAction);
  if(!action||selection?.type!=='core-results')return;
  const key=`${runId}:${action.id}`;selection.actionFeedback||={};
  if(selection.actionFeedback[key]?.busy)return;
  const inputs=Object.create(null);for(const field of form.querySelectorAll('[data-result-action-input]')){
    const value=field.value;if(value==='')continue;
    inputs[field.dataset.resultActionInput]=field.dataset.valueType==='boolean'?value==='true':['number','integer'].includes(field.dataset.valueType)?Number(value):value;
  }
  const button=form.querySelector('[type="submit"]');button.disabled=true;button.dataset.appI18n='workRecordDetail.startingAction';button.textContent='正在开始';RunTeamsLocale.apply(button);setResultActionError(host);selection.actionFeedback[key]={busy:true};
  try{
    const result=await api('/api/core/results/action','POST',{source_run_id:runId,action_id:action.id,token:action.token,inputs});
    if(result.error)throw new Error(result.error);
    action.execution={task_id:result.task_id,workflow_id:result.workflow_id,state:result.state};
    selection.actionFeedback[key]={open:true};if(S.sel===selection){render();scheduleResultActionProgress(selection);}
  }catch(error){
    const errorKey='workRecordDetail.actionStartUnconfirmed';
    selection.actionFeedback[key]={errorKey};
    if(S.sel===selection&&host.isConnected){
      setResultActionError(host,errorKey);button.disabled=false;
      button.dataset.appI18n='workRecordDetail.startAction';RunTeamsLocale.apply(button);
    }
  }
}
function setResultActionError(host,key){
  const notice=host.querySelector('.result-action-error');
  if(key){notice.dataset.appI18n=key;notice.textContent=RunTeamsLocale.t(key);}
  else{notice.removeAttribute('data-app-i18n');notice.textContent='';}
}
async function refreshResultAction(button){
  const host=button.closest('[data-result-action]'),selection=S.sel,runId=Number(host.dataset.sourceRun),id=host.dataset.resultAction;
  button.disabled=true;
  const result=await readResultActionProgress(selection,runId);
  if(S.sel!==selection||!host.isConnected)return;
  button.disabled=false;
  if(!result)return;
  if(result.error){
    const errorKey='workRecordDetail.actionStatusFailed';
    selection.actionFeedback||={};selection.actionFeedback[`${runId}:${id}`]={errorKey};
    setResultActionError(host,errorKey);return;
  }
  const run=(selection.data?.results||[]).flatMap(r=>r.contributions||[]).find(r=>Number(r.id)===runId);
  if(!run)return;run.actions=result.actions||[];selection.actionFeedback||={};selection.actionFeedback[`${runId}:${id}`]={open:host.open};
  const action=findResultAction(selection,runId,id);
  if(action&&host.isConnected){host.outerHTML=resultActionMarkup(action);}
  else if(host.isConnected){host.innerHTML='<p class="field-error" data-app-i18n="workRecordDetail.sourceChanged">原交付内容已更新。请刷新工作记录。</p>';}
}
function resultReferenceAdapter(ref){
  // Only platform-owned adapters can load specialized facts or provide actions.
  // Schemas describe content; they never grant executable UI or capabilities.
  const adapters={opportunity:{state:r=>opportunityDecisionLabel(r.state),detail:r=>resultFieldsMarkup(r.fields||[])},work_item:{
    stateMarkup:r=>workItemStateMarkup(S.workItemDetails[r.key]||r.detail||r),
    load:r=>fetchWorkItemDetail(r.key),
    detail:r=>S.workItemDetails[r.key]?`<div class="work-item-detail">${workItemDetailMarkup(S.workItemDetails[r.key])}</div>`:'<div class="work-item-detail-loading" role="status"><span class="skeleton-block"></span><span class="skeleton-block"></span></div>'
  }};
  return Object.prototype.hasOwnProperty.call(adapters,ref.kind)?adapters[ref.kind]:{
    state:r=>r.state_label||r.state||'',detail:r=>resultFieldsMarkup(r.fields||[])
  };
}
function resultReferenceDetailMarkup(ref){return resultReferenceAdapter(ref).detail(ref);}
function resultReferenceMarkup(ref,compact=false){
  const selected=S.workItemSelected===ref.key;
  const adapter=resultReferenceAdapter(ref),state=adapter.stateMarkup?adapter.stateMarkup(ref):esc(adapter.state(ref));
  return `<div class="result-reference"><button class="result-reference-summary" type="button" aria-expanded="${selected}" data-result-reference="${esc(ref.key)}" onclick="toggleResultReference(this.dataset.resultReference)"><span><small>${ref.type_label?esc(ref.type_label):'<span data-app-i18n="workRecordDetail.relatedResult">关联结果</span>'}${ref.identity_label?' '+esc(ref.identity_label):''}</small><b>${esc(ref.title)}</b>${!compact&&ref.summary?`<span>${esc(ref.summary)}</span>`:''}</span><span class="result-reference-state">${state}</span>${ICON('chev')}</button>${selected?`${S.workItemsError?RunTeamsLoadFailure.markup({variant:'local',title:'无法读取关联结果',titleKey:'workRecordDetail.relatedResultFailed',labelKey:'employeeHistory.retry',busyLabelKey:'workRecordDetail.relatedResultLoading',error:S.workItemsError,retry:`toggleResultReference(${JSON.stringify(ref.key)},true)`}):resultReferenceDetailMarkup(ref)}`:''}</div>`;
}
function workRecordStateCopy(value){
  const state=Object.hasOwn(CORE_WORKFLOW_STATES,value)||value==='recorded'?value:'unknown';
  return {key:'workRecords.state.'+state,label:state==='unknown'?'状态未知':coreWorkflowStateLabel(state)};
}
function contextResultDeliveryMarkup(result){return RunTeamsWorkRecords.taskRowMarkup(result);}

function openResultDelivery(key){
  if(S.sel?.type!=='core-results')return;
  const result=(S.sel.data?.results||[]).find(result=>result.key===key);
  if(!result)return;
  if(RunTeamsWorkRecords.employeeTaskRecord(result,S.sel))return RunTeamsWorkRecords.openEmployeeTask(key);
  RunTeamsWorkRecords.position(S.sel);S.sel.resultKey=key;S.workItemSelected='';S.workItemsError='';
  const url=appRouteLocation();url.searchParams.delete('item');url.searchParams.delete('delivery');
  url.searchParams.set('delivery',key);
  setAppUrl(url.pathname+url.search+url.hash,true);render();RunTeamsWorkRecords.restore(S.sel);void RunTeamsWorkRecords.loadReport?.(S.sel);
}
function returnToResultList(){
  if(S.sel?.type!=='core-results')return;
  const focusKey=S.sel.resultKey;
  RunTeamsWorkRecords.position(S.sel);S.sel.workflowSequence=(Number(S.sel.workflowSequence)||0)+1;S.sel.resultKey='';S.sel.workflow=null;S.sel.workflowStatus='';S.workItemSelected='';S.workItemsError='';
  const url=appRouteLocation();url.searchParams.delete('item');url.searchParams.delete('delivery');
  setAppUrl(url.pathname+url.search+url.hash,true);render();RunTeamsWorkRecords.restore(S.sel,focusKey);
}
function contextResultDocumentMarkup(item){
  const path=`/api/core/artifacts/${Number(item.id)}/revisions`;
  if(deviceWorkPath(path)!==path)return `<button type="button" class="result-detail-file" onclick="previewCoreArtifact(${esc(JSON.stringify({...item,purpose:'document'}))})">${ICON('file')}<span>${esc(item.name)}</span>${ICON('chev')}</button>`;
  const id=Number(item.id),content=`${ICON('file')}<span>${esc(item.name)}</span>${ICON('chev')}`;
  try{
    return `<a class="result-detail-file" href="${documentInternalLinkHref(id)}" onclick="event.preventDefault();openDocumentReaderById(${id})">${content}</a>`;
  }catch(error){
    if(!['page_ids_missing','page_route_unavailable'].includes(error.code))throw error;
    return `<button type="button" class="result-detail-file" onclick="openMarkdownLink('runteams://document/${id}')">${content}</button>`;
  }
}
function contextResultDetailMarkup(result,selection){
  const contributions=result.contributions||[],references=result.references||[],summary=String(result.summary||'').trim();
  const md=value=>renderMarkdown(String(value??''));
  const feedback=String(result.feedback||'').trim();
  const pipelineAttempt=!!selection.attemptContext;
  const lead=pipelineAttempt?(result.state==='failed'||result.state==='completed'?summary||feedback:feedback||summary):'';
  const includesText=(text,value)=>text.replace(/\s+/g,' ').includes(value.replace(/\s+/g,' '));
  const bodySummary=feedback===summary||lead&&includesText(lead,summary)?'':summary;
  const outputs=(result.outputs||[]).map(output=>{
    const run=contributions.find(item=>Number(item.id)===Number(output.run_id));
    const item=output.kind==='reference'?references.find(ref=>ref.key===output.key):output.kind==='document'?(run?.artifacts||[]).find(a=>Number(a.id)===Number(output.id)&&a.purpose==='document'):(run?.fields||[]).find(f=>f.key===output.key);
    return item?{...output,item}:null;
  }).filter(Boolean);
  const documents=new Map();
  if(!pipelineAttempt)for(const run of contributions)for(const a of run.artifacts||[])if(a.purpose==='document')documents.set(Number(a.id),a);
  const fields=outputs.filter(o=>!pipelineAttempt&&o.kind==='field'&&!['question','context','options','scope','reason','recovery'].includes(o.item.key));
  const textFields=fields.filter(o=>typeof o.item.value==='string'&&o.item.value.trim()&&!summary.includes(o.item.value.trim()));
  const primaryText=[summary,feedback,...textFields.map(o=>o.item.value)].join('\n');
  const facts=[...new Set(contributions.flatMap(run=>run.work_done||[]).map(String).filter(value=>value.trim()&&!primaryText.includes(value.trim())))];
  const limits=[...new Set(contributions.flatMap(run=>(run.fields||[]).filter(f=>f.key==='scope').flatMap(f=>f.value?.not_covered||[])).filter(value=>typeof value==='string'&&value.trim()&&!primaryText.includes(value.trim())))];
  const reasons=contributions.filter(run=>['blocked','failed','needs_human'].includes(run.state)).flatMap(run=>[run.output?.reason||run.issues?.[0]||'',run.output?.recovery||'']).filter(value=>value&&!primaryText.includes(value));
  const outputText=textFields.map(o=>`<section class="work-record-field"><h4>${esc(o.item.label||o.item.key)}</h4>${md(o.item.value)}</section>`).join('');
  const referenceOutputs=outputs.filter(o=>o.kind==='reference').map(o=>resultReferenceMarkup(o.item,true)).join('');
  const structured=fields.filter(o=>typeof o.item.value!=='string').map(o=>`<section class="work-record-field"><h4>${esc(o.item.label||o.item.key)}</h4>${resultValueMarkup(o.item.value,o.item.schema||{})}</section>`).join('');
  const legacyReport=`${bodySummary?md(bodySummary):''}${[...new Set(reasons)].map(md).join('')}${outputText}${facts.length?`<ul>${facts.map(f=>`<li>${esc(f)}</li>`).join('')}</ul>`:''}${limits.length?`<blockquote><p><strong data-app-i18n="workRecordDetail.limits">未覆盖</strong></p>${limits.map(md).join('')}</blockquote>`:''}${structured}${referenceOutputs}${[...documents.values()].map(contextResultDocumentMarkup).join('')}`;
  const report=result.report_document?
    RunTeamsWorkRecords.reportMarkup(pipelineAttempt||feedback===summary?{...result,summary:''}:result,selection):legacyReport;
  const isPipeline=!!selection.scope?.source_pipeline_reference;
  const employeeChatRecord=!isPipeline&&result.origin?.kind==='employee_chat';
  const pending=!pipelineAttempt&&!employeeChatRecord&&(result.state==='needs_human'||isPipeline&&['needs_approval','blocked'].includes(result.state));
  const question=pending?result.human_request?.question:'';
  const attention=result.state==='needs_approval'?['approvalRequired','请打开任务，查看结果并作出决定。']:
    isPipeline&&result.state==='blocked'?['pipelineBlocked','请打开任务，查看当前状态和可用操作。']:['attentionDescription','这项工作需要处理。'];
  const openingOrigin=pending&&RunTeamsWorkRecords.originTaskPending(selection,result.key);
  const action=openingOrigin?['openingTask','正在打开原任务']:isPipeline?['openPipelineTask','打开任务']:
    ['openTask','前往原任务'];
  const pendingCopy=question||attention[1];
  const pendingMarkup=pending?`<section class="work-record-pending" aria-label="需要处理" data-app-i18n-aria-label="workRecordDetail.attention">
    <p${question?'':` data-app-i18n="workRecordDetail.${attention[0]}"`}>${esc(pendingCopy)}</p>
    <button class="btn sm" type="button" data-record-origin="${esc(result.key)}"${openingOrigin?' aria-disabled="true" aria-busy="true"':''} onclick="RunTeamsWorkRecords.openOrigin(this.dataset.recordOrigin)" data-app-i18n="workRecordDetail.${action[0]}">${action[1]}</button></section>`:'';
  const feedbackHeading=pipelineAttempt?'h4':'h3';
  const feedbackMarkup=feedback&&(!lead||!includesText(lead,feedback))?`<section class="work-record-feedback doc-reader-prose work-record-report"><${feedbackHeading} data-app-i18n="workRecordDetail.handoffFeedback">交接反馈</${feedbackHeading}>${md(feedback)}</section>`:'';
  const actions=contributions.flatMap(run=>run.actions||[]);
  const actionMarkup=actions.length?`<section class="work-record-actions">${actions.map(resultActionMarkup).join('')}</section>`:'';
  const handoff=result.handoff;
  const destination=handoff?.target?`<span data-app-i18n="workRecordDetail.routedTo">流转至</span> ${esc(handoff.target)}`:'';
  const handoffFields=handoff?.fields?.length?resultFieldsMarkup(handoff.fields):'';
  const noReport='<p class="context-results-message" data-app-i18n="workRecordDetail.noReport">这项工作还没有汇报。</p>';
  if(pipelineAttempt){
    const [leadKey,leadTitle]=result.state==='failed'?['pipelineWork.failureReason','失败原因']:['workRecordDetail.reportSummary','工作摘要'];
    const label=['blocked','needs_human','needs_approval'].includes(result.state)?'':`<h4 class="work-record-section-label" data-app-i18n="${leadKey}">${leadTitle}</h4>`;
    const conclusion=lead?`<div>${label}<div class="doc-reader-prose work-record-lead">${result.state==='failed'?RunTeamsWorkRecords.failureReasonMarkup(lead):md(lead)}</div></div>`:'';
    const route=destination?`<p class="work-record-route">${destination}</p>`:'';
    const multipleHandoffFields=handoff?.fields?.length>1;
    const section=(key,label,title,body,headerActions)=>RunTeamsWorkRecords.attemptSection(selection,key,`<span data-app-i18n="workRecordDetail.${label}">${title}</span>`,body,headerActions);
    const overview=section('overview','executionOverview','执行概况',conclusion+route+feedbackMarkup+(multipleHandoffFields?'':handoffFields));
    const activity=section('activity','liveActivity','执行进展',result.liveActivity?`<div class="doc-reader-prose work-record-report" data-pipeline-activity="${Number(selection.attemptContext.runId)}">${result.liveActivity}</div>`:'');
    const reportSection=section('report',result.reportDraft?'reportDraft':'executionReport',result.reportDraft?'汇报草稿':'执行汇报',
      report?`<article class="doc-reader-prose work-record-report">${report}</article>`:'',RunTeamsWorkRecords.reportSectionStatus(result,selection));
    const filesSection=section('files','deliverables','成果',RunTeamsWorkRecords.attemptFilesMarkup(result));
    const handoffSection=section('handoff','handoffContent','交接内容',multipleHandoffFields?handoffFields:'');
    return `<div class="work-record-page work-record-execution-page settings-section-stack">${activity+overview+reportSection+filesSection+handoffSection+actionMarkup||noReport}</div>`;
  }
  const handoffMarkup=destination?`<section class="work-record-handoff"><h4>${destination}</h4>${handoffFields}</section>`:'';
  return `<div class="work-record-page">${pendingMarkup}${feedbackMarkup}${report||!feedback?`<article class="doc-reader-prose work-record-report">${report||noReport}</article>`:''}${handoffMarkup}${actionMarkup}</div>`;
}
function resultEvidenceFiles(){
  if(S.sel?.type==='source-pipeline'&&S.sel.id==='work'&&S.sel.workflow)
    return RunTeamsWorkRecords.taskDeliveries(S.sel.workflow).files.filter(item=>item.purpose!=='document');
  const selected=(S.sel?.data?.results||[]).find(result=>result.key===S.sel?.resultKey);
  return (selected?.attempts||selected?.contributions||[]).flatMap(run=>(run.artifacts||[]).filter(item=>item.purpose!=='document'&&Number(item.id)>0));
}
function resultEvidencePreviewKind(item){
  if((item?.purpose||item?.meta_json?.purpose)==='document')return 'document';
  const name=String(item?.filename||item?.meta_json?.path||item?.name||'').toLowerCase();
  const mime=String(item?.mime||'').toLowerCase();
  if(mime.startsWith('image/')||/\.(png|jpe?g|gif|webp|svg|avif)$/.test(name))return 'image';
  if(mime.startsWith('audio/')||/\.(mp3|m4a|aac|wav|flac|ogg|opus)$/.test(name))return 'audio';
  if(mime.startsWith('video/')||/\.(mp4|m4v|mov|webm|ogv)$/.test(name))return 'video';
  if(/\.pdf$/.test(name))return 'pdf';
  if(/\.zip$/.test(name))return 'archive';
  if(/\.(csv|tsv)$/.test(name)||mime==='text/csv'||mime==='text/tab-separated-values')return 'table';
  if(/\.html?$/.test(name)||mime==='text/html')return 'html';
  if(/\.(txt|md|markdown|json|srt|vtt|log|yaml|yml|toml|xml|css|js|jsx|ts|tsx|py|pyw|sh|bash|zsh)$/.test(name))return 'text';
  return 'unsupported';
}
function resultEvidenceCodePath(item){
  const path=String(item?.filename||item?.meta_json?.path||item?.name||'');
  return /\.(json|yaml|yml|toml|xml|css|js|jsx|ts|tsx|py|pyw|sh|bash|zsh)$/i.test(path)?path:'';
}
function resultEvidenceStaticHtml(value){
  const page=window.DOMPurify.sanitize(value,{WHOLE_DOCUMENT:true,RETURN_DOM:true,USE_PROFILES:{html:true},
    FORBID_TAGS:['base','meta','link','iframe','frame','frameset','object','embed','form','input','select','textarea','button','template'],
    FORBID_ATTR:['srcset','ping','download','background','action','formaction','usemap']});
  const body=page.querySelector('body');
  if(!body||!body.childElementCount&&!body.textContent.trim())return '';
  for(const link of page.querySelectorAll('a[href],area[href]')){
    const href=link.getAttribute('href').trim();
    if(href.startsWith('#')){link.removeAttribute('target');continue;}
    if(!/^https?:\/\//i.test(href)){link.removeAttribute('href');continue;}
    const url=URL.canParse(href)?new URL(href):null;
    if(!url||url.username||url.password){link.removeAttribute('href');continue;}
    link.setAttribute('href',url.href);
    link.setAttribute('target','_blank');
    link.setAttribute('rel','noopener noreferrer');
  }
  const policy="default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
  const head=page.querySelector('head');
  head.insertAdjacentHTML('afterbegin',`<meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="referrer" content="no-referrer">`);
  return '<!doctype html>'+page.outerHTML;
}
function renderResultEvidenceText(host,kind,item,value){
  const path=item.filename||item.meta_json?.path||item.name||'';
  host.classList.add('is-'+kind);
  if(kind==='table'){
    host.innerHTML=documentTableMarkup(value,/\.tsv$/i.test(path)||item.mime==='text/tab-separated-values'?'\t':',');
  }else if(kind==='html'){
    const html=resultEvidenceStaticHtml(value);
    if(html){
      const frame=document.createElement('iframe');
      frame.title=item.name||RunTeamsLocale.t('documentReader.webPreview');
      frame.setAttribute('sandbox','allow-popups allow-popups-to-escape-sandbox');
      frame.srcdoc=html;
      host.append(frame);
    }else{
      host.classList.replace('is-html','is-empty');
      const empty=resultEvidenceCopyNode('span','emptyFile','文件没有内容');
      empty.setAttribute('role','status');
      host.append(empty);
    }
  }else showResultEvidenceText(host,path,value);
  window.RunTeamsLocale?.apply(host);
}
function unmountResultEvidenceCode(host){
  if(!window.RunTeamsResourceViewer||!host)return;
  host.querySelectorAll('[data-extension-resource-viewer]').forEach(viewer=>window.RunTeamsResourceViewer.unmount(viewer));
}
function showResultEvidenceText(host,path,value){
  const codePath=resultEvidenceCodePath({filename:path});
  if(value&&codePath&&value.length<=256*1024&&window.RunTeamsResourceViewer?.mountCode){
    const viewer=document.createElement('div');viewer.className='result-evidence-code-viewer';viewer.dataset.extensionResourceViewer='';
    host.classList.add('is-code');host.replaceChildren(viewer);
    try{window.RunTeamsResourceViewer.mountCode(viewer,{path:codePath,code:value});return;}catch(error){viewer.remove();host.classList.remove('is-code');}
  }
  const pre=value?document.createElement('pre'):resultEvidenceCopyNode('pre','emptyFile','文件没有内容');if(value)pre.textContent=value;host.append(pre);
}
function resultEvidenceIcon(item){
  const name=String(item?.filename||item?.meta_json?.path||item?.name||'').toLowerCase();
  const kind=resultEvidencePreviewKind(item);
  if(kind==='archive'||/\.(7z|tar|gz|rar)$/.test(name))return 'package';
  if(kind==='audio'||kind==='video')return kind;
  if(kind==='image'||/\.(avif|bmp|heic|tiff?)$/.test(name))return 'image';
  if(/\.(mp3|m4a|aac|wav|flac|ogg|opus|aiff?)$/.test(name))return 'audio';
  if(/\.(mp4|mov|m4v|webm|mkv|avi|wmv)$/.test(name))return 'video';
  if(kind==='pdf')return 'file-pdf';
  if(kind==='table'||/\.(xlsx?|ods)$/.test(name))return 'file-table';
  if(kind==='html'||/\.(json|ya?ml|toml|xml|css|jsx?|tsx?|pyw?|sh|bash|zsh)$/.test(name))return 'file-code';
  if(kind==='text'||kind==='document')return 'doc';
  return 'file';
}
function resultEvidenceBrowserMarkup(files,activeId){
  const single=files.length===1;
  const explorer=single?'':`<nav class="result-evidence-explorer" aria-label="依据资料" data-app-i18n-aria-label="workRecordDetail.evidence">${files.map(item=>`<button type="button" class="result-evidence-explorer-item${String(item.id)===String(activeId)?' active':''}" data-evidence-id="${esc(item.id)}" data-kind="${resultEvidencePreviewKind(item)}" aria-current="${String(item.id)===String(activeId)?'true':'false'}" onclick="selectResultEvidenceFile(this.dataset.evidenceId)">${ICON(resultEvidenceIcon(item))}<span${item.name?'':' data-app-i18n="workRecordDetail.untitledFile"'}>${esc(item.name||'未命名文件')}</span></button>`).join('')}</nav>`;
  return `<div class="result-evidence-browser${single?' is-single':''}">${explorer}<section class="result-evidence-preview" aria-label="资料内容" data-app-i18n-aria-label="workRecordDetail.preview"><div class="result-evidence-preview-head" hidden><div class="result-evidence-preview-title"><button id="result_evidence_back" class="result-evidence-preview-back" type="button" aria-label="返回压缩包" title="返回压缩包" data-app-i18n-title="workRecordDetail.backToArchive" data-app-i18n-aria-label="workRecordDetail.backToArchive" hidden>${ICON('back')}</button><span id="result_evidence_name"></span></div><span id="result_evidence_size"></span></div><div id="result_evidence_content" class="result-evidence-preview-content"></div></section></div>`;
}
let _resultEvidenceLoadSequence=0;
function resultEvidenceScope(){return JSON.stringify([_workspaceBusinessGeneration,workspaceAccountCacheToken()]);}
function closeResultEvidenceOnEscape(event){
  if(event.key!=='Escape'||event.isComposing||event.defaultPrevented)return;
  event.preventDefault();event.stopPropagation();closeChildDialog();
}
function openResultEvidenceFile(id,files=resultEvidenceFiles(),{trigger,isCurrent=()=>true}={}){
  const item=files.find(value=>String(value.id)===String(id));
  if(!item)return;
  const single=files.length===1,evidence=files.every(value=>value.purpose==='evidence');
  const title=single?(item.name||'未命名文件'):(evidence?'依据资料':'相关资料');
  const titleKey=single?(item.name?'':'workRecordDetail.untitledFile'):(evidence?'workRecordDetail.evidence':'workRecordDetail.relatedFiles');
  const translatedLabel=titleKey?` data-app-i18n-aria-label="${titleKey}"`:'';
  const resultKey=trigger?.dataset.resultKey;
  trigger?.focus({preventScroll:true});
  const modal=openChildDialog({
    className:'core-package-resources-modal result-evidence-modal'+(single?' is-single':''),
    title,titleKey,closeLabelKey:'workRecordDetail.closePreview',
    headerActions:`<button type="button" class="doc-reader-download" id="result_evidence_download" aria-label="下载" data-app-i18n-aria-label="documentReader.download" hidden>${ICON('download')}</button>`,
    body:resultEvidenceBrowserMarkup(files,id),bodyClass:'mb core-package-resources-modal-body',
    manageFocus:true,returnFocus:resultKey?()=>isCurrent()?document.querySelector(`:is(.unified-task-detail-drawer,.work-record-execution-drawer) [data-result-key="${CSS.escape(resultKey)}"]`):null:undefined,
    attrs:`role="dialog" aria-modal="true" aria-label="${esc(title)}"${translatedLabel}`
  });
  if(single&&item.name)modal.querySelector('.mh .tt').title=item.name;
  modal._resultEvidence={files,scope:resultEvidenceScope(),isCurrent};
  modal.addEventListener('keydown',closeResultEvidenceOnEscape);
  window.RunTeamsLocale?.apply(modal);
  selectResultEvidenceFile(id);
}
function resultEvidenceCopyNode(tag,key,fallback,parameters={}){
  const node=document.createElement(tag);
  node.dataset.appI18n='workRecordDetail.'+key;
  if(Object.keys(parameters).length)node.dataset.appI18nVars=JSON.stringify(parameters);
  node.textContent=window.RunTeamsLocale?.t(node.dataset.appI18n,parameters,fallback)??fallback;
  return node;
}
function resultEvidenceDownload(item,current,archive=false){
  const link=resultEvidenceCopyNode('a',archive?'downloadArchive':'download','下载');
  link.dataset.transferDownload='';
  link.href=deviceWorkPath(`/api/core/artifacts/${Number(item.id)}/content?download=1`);
  link.setAttribute('download','');
  link.onclick=event=>{event.preventDefault();void downloadResultEvidenceFile(item,current);};
  return link;
}
async function readResultEvidenceAttachment(item){
  const documentId=Number(item.document_id),assetId=String(item.asset_id||'');
  if(!Number.isSafeInteger(documentId)||documentId<=0||!/^[a-f0-9]{64}$/.test(assetId))throw Error('Invalid attachment');
  const file=await api('/api/device/work/documents/'+documentId+'/assets/'+assetId,'GET',undefined,{errorStatus:true});
  if(file?.error)throw Object.assign(Error(file.error),{status:file.status});
  if(typeof file?.data!=='string'||!file.data.startsWith('data:'))throw Error('Attachment unavailable');
  return file;
}
async function downloadResultEvidenceFile(item,isCurrent=()=>true){
  const scope=resultEvidenceScope();
  const current=()=>scope===resultEvidenceScope()&&isCurrent();
  if(!current())return;
  try{
    if(item.downloadExternal){
      const result=await item.downloadExternal();
      if(!result?.ok&&!result?.cancelled)throw Error('Download unavailable');
      return;
    }
    if(!item.asset_id){
      return RunTeamsRichDocuments.downloadSaved(deviceWorkPath(`/api/core/artifacts/${Number(item.id)}/content?download=1`),{
        fallbackName:item.filename||item.name||'download',isCurrent:current,
      });
    }
    const file=await readResultEvidenceAttachment(item);
    if(!current())return;
    const link=document.createElement('a');
    link.href=file.data;
    link.download=String(file.name||item.name).replace(/[\\/]/g,'_');
    document.body.append(link);
    link.click();
    link.remove();
  }catch{
    if(current())toast('下载失败，请重试。','err','workRecordDetail.downloadFailed');
  }
}
async function showResultEvidenceDocument(content,item,current){
  const id=Number(item.resolveDocumentId?await item.resolveDocumentId():item.id);
  if(!current())return;
  if(!Number.isSafeInteger(id)||id<=0)throw Error('Invalid document');
  const path=item.storage_scope==='device'?`/api/device/work/documents/${id}`:deviceWorkPath(`/api/core/documents/${id}`);
  const doc=await api(path);
  if(!current())return;
  if(doc?.error||typeof doc?.content!=='string')throw Error('Document unavailable');
  content.className='result-evidence-preview-content is-document';
  if(RunTeamsRichDocuments.supported(doc)){
    // A single file's dialog is already titled with its name.
    const single=!!content.closest?.('.result-evidence-browser.is-single');
    content.innerHTML=RunTeamsRichDocuments.reportMarkup(single?{...doc,title_in_host:true}:doc,id);
    const frame=content.querySelector('iframe');
    frame.tabIndex=0;
    frame.addEventListener('load',()=>frame.contentDocument?.addEventListener('keydown',closeResultEvidenceOnEscape));
  }else if(docKind(doc)==='table'){
    content.innerHTML=documentTableMarkup(doc.content,docSuffix(doc)==='.tsv'?'\t':',');
  }else{
    content.innerHTML=`<div class="doc-reader-prose">${renderMarkdown(doc.content,{imageUrls:doc.native?.image_urls})}</div>`;
  }
  window.RunTeamsLocale?.apply(content);
}
// Each loading shape follows the layout of the content that replaces it.
function resultEvidenceSkeletonMarkup(kind){
  // The same shell and skeleton the embedded report reader shows while it mounts.
  if(kind==='document')return `<div class="rich-frame-shell"><div class="rich-frame-loading">${documentReaderSkeletonMarkup(true,false,'workRecordDetail.reportLoading')}</div></div>`;
  const shape=kind==='table'||kind==='archive'?kind:kind==='audio'?'audio':['image','video','pdf','html'].includes(kind)?'block':'lines';
  const blocks=count=>'<span class="skeleton-block"></span>'.repeat(count);
  const body=shape==='table'?`<div class="result-evidence-skeleton-row">${blocks(4)}</div>`.repeat(7):
    shape==='archive'?`<div class="result-evidence-skeleton-row">${blocks(2)}</div>`.repeat(5):
    blocks(shape==='lines'?12:1);
  return `<div class="result-evidence-skeleton is-${shape}" role="status" aria-label="${esc(window.RunTeamsLocale?.t('workRecordDetail.loading',{},'正在读取文件')??'正在读取文件')}" data-app-i18n-aria-label="workRecordDetail.loading" aria-busy="true">${body}</div>`;
}
async function selectResultEvidenceFile(id){
  const host=document.querySelector('.result-evidence-modal');
  const session=host?.closest('#childModalHost')?._resultEvidence;
  if(!session||session.scope!==resultEvidenceScope()||!session.isCurrent())return;
  const files=session.files,item=files.find(value=>String(value.id)===String(id));
  if(!item)return;
  const sequence=++_resultEvidenceLoadSequence,content=host.querySelector('#result_evidence_content');
  host.querySelectorAll('.result-evidence-explorer-item').forEach(button=>{
    const active=button.dataset.evidenceId===String(id);
    button.classList.toggle('active',active);button.setAttribute('aria-current',active?'true':'false');
  });
  const previewHead=host.querySelector('.result-evidence-preview-head');
  previewHead.hidden=true;
  host.querySelector('#result_evidence_name').textContent='';
  host.querySelector('#result_evidence_back').hidden=true;
  unmountResultEvidenceCode(content);content.querySelector('video,audio')?.pause();content.replaceChildren();
  const kind=resultEvidencePreviewKind(item);
  content.className='result-evidence-preview-content '+(kind==='document'?'is-document':'is-loading');
  content.innerHTML=resultEvidenceSkeletonMarkup(kind);
  const current=()=>sequence===_resultEvidenceLoadSequence&&host.isConnected&&session.scope===resultEvidenceScope()&&session.isCurrent();
  const download=host.querySelector('#result_evidence_download');
  if(download){
    download.hidden=!['audio','video','image','text','table','html'].includes(kind);
    download.onclick=()=>downloadResultEvidenceFile(item,current);
  }
  const showError=(reason)=>{
    if(!current())return;
    content.className='result-evidence-preview-content is-empty';
    content.replaceChildren();
    if(!reason){
      const [title,titleKey]=kind==='document'?['无法打开文档','documentReader.openFailed']:kind==='archive'?['无法读取压缩包目录','fileBrowser.archiveFailed']:['无法读取文件','workRecordDetail.fileFailed'];
      content.innerHTML=RunTeamsLoadFailure.markup({variant:'modal',title,titleKey,labelKey:'workRecords.reload',busyLabelKey:'workRecordDetail.loading',retry:`selectResultEvidenceFile(${JSON.stringify(String(id))})`});
    }else if(reason==='tooLarge'){
      const limit=resultEvidenceCopyNode('b','tooLarge','文件过大，无法预览。');
      limit.setAttribute('role','status');
      content.append(limit);
    }else content.append(resultEvidenceCopyNode('b','unavailable','无法预览文件'),resultEvidenceCopyNode('span',reason,'下载文件后，可用其他应用打开。'));
    if(kind==='document'){window.RunTeamsLocale?.apply(content);return;}
    if(item.asset_id||item.downloadExternal){
      const download=resultEvidenceCopyNode('button','download','下载');
      download.dataset.transferDownload='';
      download.type='button';download.className='btn sm';
      download.onclick=()=>downloadResultEvidenceFile(item,current);
      content.append(download);
    }else content.append(resultEvidenceDownload(item,current,kind==='archive'));
  };
  const showMissingFile=()=>{
    if(!current())return;
    if(download)download.hidden=true;
    content.className='result-evidence-preview-content is-empty';
    content.innerHTML=RunTeamsEmptyStates.markup('missingAsset',{title:'文件已不可用。',titleKey:'serviceError.fileGone'});
    window.RunTeamsLocale?.apply(content);
  };
  if(kind==='document'){
    try{await showResultEvidenceDocument(content,item,current);}catch{showError();}
    return;
  }
  if(item.readExternalPreview){
    try{
      const result=await item.readExternalPreview();
      if(!current())return;
      if(result.too_large)return showError('tooLarge');
      if(typeof result.text!=='string')throw Error('File unavailable');
      content.className='result-evidence-preview-content';content.replaceChildren();
      renderResultEvidenceText(content,kind,item,result.text);
    }catch(error){
      if(error.status===413){showError('tooLarge');return;}
      if(error.code!=='external_delivery_relocation_required'||!item.locateExternal){showError();return;}
      showMissingFile();
      if(!current())return;
      const locate=document.createElement('button');
      locate.type='button';locate.className='btn sm';locate.dataset.appI18n='pipelineWork.deliveryRelocate';
      locate.textContent='重新定位';
      locate.onclick=async()=>{
        if(!current()||locate.disabled)return;
        locate.disabled=true;
        try{
          if(await item.locateExternal()&&current())void selectResultEvidenceFile(id);
        }catch(error){
          if(current())toast(error.message||RunTeamsLocale.t('pipelineWork.deliveryActionFailed'),'err');
        }finally{locate.disabled=false;}
      };
      content.querySelector('.rt-empty-state-copy').append(locate);
      window.RunTeamsLocale?.apply(locate);
    }
    return;
  }
  if(kind==='unsupported'||item.asset_id&&kind==='archive'){showError('unsupported');return;}
  let url;
  try{
    url=item.asset_id?(await readResultEvidenceAttachment(item)).data:deviceWorkPath(`/api/core/artifacts/${Number(id)}/content`);
  }catch(error){
    if(error.status===404&&['image','table','pdf'].includes(kind))showMissingFile();
    else showError(error.status===413?'tooLarge':undefined);
    return;
  }
  if(!current())return;
  if(kind==='archive'){
    try{
      const response=await fetch(deviceWorkPath(`/api/core/artifacts/${Number(id)}/archive`));
      const data=await response.json();
      if(!response.ok||data.error)throw new Error(data.error||'压缩包读取失败');
      if(!Array.isArray(data.files)||data.files.some(file=>!file||typeof file.path!=='string'))throw new Error('文件包目录暂时无法读取');
      if(!current())return;
      const count=data.files.length;
      const countLabel=resultEvidenceCopyNode('span',count===1?'archiveOneFile':'archiveFileCount',`${count} 个文件`,{count});
      host.querySelector('#result_evidence_size').replaceChildren(countLabel);
      previewHead.hidden=files.length===1;
      content.className='result-evidence-preview-content is-archive';
      content.innerHTML=data.files.length?`<div class="result-evidence-archive-list">${data.files.map(file=>`<button type="button" class="result-evidence-archive-item" data-path="${esc(file.path)}" data-kind="${resultEvidencePreviewKind({filename:file.path})}" onclick="openResultEvidenceArchiveEntry(${Number(id)},this.dataset.path,${Number(file.size)||0})">${ICON(resultEvidenceIcon({filename:file.path}))}<span>${esc(file.path)}</span><small>${formatFileSize(file.size)}</small>${ICON('chev')}</button>`).join('')}</div>`:RunTeamsEmptyStates.markup('archive',{titleKey:'workRecordDetail.emptyArchive'});
    }catch{showError();}
    return;
  }
  if(kind==='audio'||kind==='video'){
    const player=document.createElement(kind);
    player.preload='metadata';player.playsInline=true;player.tabIndex=0;
    player.setAttribute('aria-label',item.name||kind);
    player.setAttribute('controlslist','nodownload');
    player.onerror=()=>showError();
    const showPlayer=()=>{
      if(!current())return;
      content.className='result-evidence-preview-content is-media';
      content.querySelector('.result-evidence-skeleton')?.remove();
      player.hidden=false;player.controls=true;
    };
    player.hidden=kind==='audio';
    content.append(player);
    if(kind==='audio')player.addEventListener('loadedmetadata',showPlayer,{once:true});
    else showPlayer();
    player.src=url;
    return;
  }
  if(kind==='image'){
    const image=document.createElement('img');image.alt=item.name||'图片预览';if(!item.name)image.dataset.appI18nAlt='workRecordDetail.imagePreview';
    image.onload=()=>{
      if(!current())return;
      content.className='result-evidence-preview-content is-image';
      content.replaceChildren(image);
    };
    image.onerror=async()=>{
      if(!current())return;
      if(!item.asset_id){
        try{
          const response=await fetch(url);
          void response.body?.cancel().catch(()=>{});
          if(response.status===404){showMissingFile();return;}
          if(response.status===413){showError('tooLarge');return;}
        }catch{/* The file may become readable on retry. */}
      }
      showError();
    };
    image.src=url;
    return;
  }
  if(kind==='pdf'){
    content.className='result-evidence-preview-content is-pdf';
    content.innerHTML=pdfPreviewMarkup(url,item.name);
    mountPdfPreview(content.querySelector('[data-pdf-preview]'),current,1,undefined,showMissingFile);
    content.prepend(resultEvidenceDownload(item,current));
    return;
  }
  try{
    const response=await fetch(url);
    if(kind==='table'&&response.status===404){showMissingFile();return;}
    if(response.status===413)return showError('tooLarge');
    if(!response.ok)throw new Error('文件读取失败');
    const limit=2*1024*1024,size=Number(response.headers.get('Content-Length'))||Number(item.size||item.meta_json?.size)||0;
    if(size>limit)return showError('tooLarge');
    const reader=response.body?.getReader(),parts=[];let total=0;
    if(reader){
      while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>limit){await reader.cancel();return showError('tooLarge');}parts.push(value);}
    }
    let text='';
    if(reader){const bytes=new Uint8Array(total);let offset=0;for(const part of parts){bytes.set(part,offset);offset+=part.length;}text=new TextDecoder().decode(bytes);}
    else text=await response.text();
    if(!current())return;
    content.className='result-evidence-preview-content';content.replaceChildren();
    renderResultEvidenceText(content,kind,item,text);
  }catch{showError();}
}
async function openResultEvidenceArchiveEntry(archiveId,path,size){
  const host=document.querySelector('.result-evidence-modal'),content=host?.querySelector('#result_evidence_content');
  const session=host?.closest('#childModalHost')?._resultEvidence;
  const archive=session?.files.find(item=>String(item.id)===String(archiveId));
  if(!content||!archive||session.scope!==resultEvidenceScope()||!session.isCurrent())return;
  const sequence=++_resultEvidenceLoadSequence,kind=resultEvidencePreviewKind({filename:path}),url=deviceWorkPath(`/api/core/artifacts/${Number(archiveId)}/archive/content?path=${encodeURIComponent(path)}`);
  host.querySelector('#result_evidence_name').textContent=path;
  host.querySelector('#result_evidence_size').textContent=formatFileSize(size);
  const back=host.querySelector('#result_evidence_back');
  const fromEntry=content.contains(document.activeElement);
  back.closest('.result-evidence-preview-head').hidden=false;
  back.hidden=false;
  back.onclick=async()=>{
    const focused=document.activeElement===back;
    const reading=selectResultEvidenceFile(Number(archiveId)),returnSequence=_resultEvidenceLoadSequence;
    await reading;
    if(!focused||returnSequence!==_resultEvidenceLoadSequence||!host.isConnected||
      ![document.body,back].includes(document.activeElement))return;
    const row=[...content.querySelectorAll('.result-evidence-archive-item')].find(button=>button.dataset.path===path);
    (row||content.querySelector('[data-read-retry]'))?.focus({preventScroll:true});
  };
  unmountResultEvidenceCode(content);content.className='result-evidence-preview-content is-archive-entry';
  content.innerHTML='<div class="result-evidence-archive-body" id="result_evidence_archive_body"></div>';
  if(fromEntry)back.focus({preventScroll:true});
  const body=content.querySelector('#result_evidence_archive_body'),current=()=>sequence===_resultEvidenceLoadSequence&&host.isConnected&&session.scope===resultEvidenceScope()&&session.isCurrent();
  const showError=reason=>{
    if(!current())return;
    body.className='result-evidence-archive-body is-empty';
    if(reason){
      body.replaceChildren(resultEvidenceCopyNode('b','unavailable','无法预览文件'),
        reason==='tooLarge'?resultEvidenceCopyNode('span','archiveTooLarge','文件过大，无法预览。下载压缩包即可查看完整文件。'):
        resultEvidenceCopyNode('span','archiveUnsupported','下载压缩包后，可在其他应用中打开此文件。'));
    }else{
      body.innerHTML=RunTeamsLoadFailure.markup({variant:'modal',title:'无法读取文件',titleKey:'workRecordDetail.fileFailed',labelKey:'workRecords.reload',busyLabelKey:'workRecordDetail.loading',retry:`openResultEvidenceArchiveEntry(${Number(archiveId)},${JSON.stringify(path)},${Number(size)||0})`});
    }
    body.append(resultEvidenceDownload(archive,current,true));
  };
  if(kind==='unsupported'||kind==='archive'){showError('unsupported');return;}
  if((kind==='image'||kind==='pdf')&&size>1024*1024){showError('tooLarge');return;}
  if(kind==='pdf'){
    body.className='result-evidence-archive-body is-pdf';
    body.innerHTML=pdfPreviewMarkup(url,path);
    mountPdfPreview(body.querySelector('[data-pdf-preview]'),current);
    body.prepend(resultEvidenceDownload(archive,current,true));
    return;
  }
  if(kind==='image'){
    const image=document.createElement('img');
    image.src=url;
    image.alt=path;
    image.onerror=()=>showError();
    body.className='result-evidence-archive-body is-image';body.replaceChildren(image);return;
  }
  try{
    body.className='result-evidence-archive-body is-loading';
    const loading=resultEvidenceCopyNode('span','loading','正在读取文件');loading.setAttribute('role','status');
    body.replaceChildren(loading);
    const response=await fetch(url);
    if(response.status===413)return showError('tooLarge');
    if(!response.ok)throw new Error('文件读取失败');
    const value=await response.text();
    if(!current())return;
    body.className='result-evidence-archive-body';
    body.replaceChildren();
    renderResultEvidenceText(body,kind,{name:path},value);
    if(size>1024*1024){
      const note=document.createElement('div');
      note.className='result-evidence-truncated';
      note.append(resultEvidenceCopyNode('span','truncated','仅显示文件的前 1 MB。'), ' ', resultEvidenceDownload(archive,current,true));
      body.prepend(note);
    }
  }catch{showError();}
}
async function toggleResultReference(key,retry=false){
  if(S.sel?.type!=='core-results')return;
  const selection=S.sel,ref=(selection.data?.results||[]).find(r=>r.key===selection.resultKey)?.references?.find(r=>r.key===key);
  if(!ref)return;
  S.workItemSelected=!retry&&S.workItemSelected===key?'':key;S.workItemsError='';
  const url=appRouteLocation();url.searchParams.delete('item');if(S.workItemSelected)url.searchParams.set('item',key);setAppUrl(url.pathname+url.search+url.hash,true);render();
  const adapter=resultReferenceAdapter(ref);
  if(S.workItemSelected&&adapter.load){
    try{await adapter.load(ref);}catch(error){if(S.sel===selection&&S.workItemSelected===key)S.workItemsError=error.message;}
    if(S.sel===selection&&S.workItemSelected===key)render();
  }
}
function contextResultsDrawer(){
  const selection=S.sel,results=selection.data?.results||[],selected=selection.resultKey?results.find(item=>item.key===selection.resultKey):null;
  const execution=!!selection.attemptContext;
  const listTitle='工作记录';
  const listTitleKey='workRecords.title';
  const pending=selection.status==='loading'&&!selection.data;
  const failed=selection.status==='error',stale=failed&&!!selection.data,staleEmpty=stale&&!results.length;
  const empty=!!selection.data&&!failed&&!selected&&!results.length;
  const attemptId=selection.attemptContext?.runId;
  const focusFallback=execution?`#rgDrawer button[data-attempt-focus="back-${Number(attemptId)}"]`:'.context-results-drawer .run-back, .asset-overview-trigger';
  const failure=failed?RunTeamsLoadFailure.markup({variant:stale?'local':'modal',title:stale?'刷新工作记录失败':'无法读取工作记录',titleKey:stale?'workRecords.refreshFailed':'workRecords.readFailed',note:staleEmpty?'上次无记录':stale?'显示上次记录':'',noteKey:staleEmpty?'workRecords.cachedEmpty':stale?'workRecords.cachedNote':undefined,label:'重试',labelKey:'employeeHistory.retry',busyLabelKey:stale?'workRecords.refreshing':'workRecords.loading',key:execution?'execution-read-'+attemptId:undefined,retry:execution?'RunTeamsWorkRecords.retryAttempt()':'refreshContextResults(true)',focusFallback,error:selection.error}):'';
  const content=selected?contextResultDetailMarkup(selected,selection):results.length?`<div class="work-record-list" role="list" aria-label="${listTitle}" data-app-i18n-aria-label="${listTitleKey}">${results.map(contextResultDeliveryMarkup).join('')}</div>`:RunTeamsEmptyStates.markup('records',{titleKey:'workRecords.empty'});
  const refreshing=selection.status==='loading'&&!!selection.data?`<p class="${selected?'sr-only':'work-record-report-loading'}" role="status" data-app-i18n="workRecords.refreshing">正在更新工作记录</p>`:'';
  const body=pending?RunTeamsSkeletons.region(execution?'detail':'work-records',undefined,'workRecords.loading'):refreshing+failure+(failed&&!results.length?'':content);
  const back=execution?'<button class="run-back" type="button" data-attempt-focus="back-'+Number(selection.attemptContext.runId)+'" title="返回运行记录" aria-label="返回运行记录" data-app-i18n-title="workRecords.backToExecutions" data-app-i18n-aria-label="workRecords.backToExecutions" onclick="RunTeamsWorkRecords.returnFromAttempt()">'+ICON('back')+'</button>':selection.overviewReturn?.overviewOrigin?.key?RunTeamsAssetOverview.backMarkup(selection):selected?'<button class="run-back" type="button" title="返回工作记录" aria-label="返回工作记录" data-app-i18n-title="workRecords.backToList" data-app-i18n-aria-label="workRecords.backToList" onclick="returnToResultList()">'+ICON('back')+'</button>':RunTeamsWorkRecords.workbenchReturn(selection)?'<button class="run-back" type="button" title="返回工作台" aria-label="返回工作台" data-app-i18n-title="workRecords.backToWorkbench" data-app-i18n-aria-label="workRecords.backToWorkbench" onclick="RunTeamsWorkRecords.returnToWorkbench()">'+ICON('back')+'</button>':selection.returnTo?.type==='core-workflow'?'<button class="run-back" type="button" title="返回任务" aria-label="返回任务" data-app-i18n-title="workRecords.backToTask" data-app-i18n-aria-label="workRecords.backToTask" onclick="returnToContextResultTask()">'+ICON('back')+'</button>':'';
  const time=RunTeamsWorkRecords.timeMarkup(selected?.updated_at||selected?.created_at,true);
  const state=selected?RunTeamsWorkRecords.stateMarkup(selected.state,selected.returnTo):'';
  const role=execution&&selected?.executionRole?`<span class="work-record-execution-role">${esc(selected.executionRole)}</span>`:'';
  const metadata=selected?`<div class="work-record-meta">${execution?state+role+time:time+state}</div>`:'';
  const title=selected?selected.title||'未命名工作':execution?'执行详情':listTitle;
  const labelKey=selected?(execution&&selected.titleKey||(!selected.title?'workRecords.untitled':'')):execution?'workRecords.executionDetail':listTitleKey;
  const runtime=execution?RunTeamsWorkRecords.runtimeMarkup(selected?.contributions?.[0]):'';
  const actions=runtime+(selected?RunTeamsWorkRecords.reportActionMarkup(selected,selection):'');
  const heading=pending?RunTeamsSkeletons.drawerHeading(execution?{meta:3}:{}):
    detailDrawerHeading(title,'',metadata,'',{titleKey:labelKey});
  const header=detailDrawerHeader(heading,'',actions,back||RunTeamsAssetOverview.backMarkup(selection));
  return detailDrawerShell({className:'card-detail-drawer context-results-drawer'+(execution?' work-record-execution-drawer':''),header,body,bodyClass:'context-results-body'+(empty?' rt-empty-region':''),introClass:'detail-drawer-summary',attrs:`aria-label="${esc(title)}"${labelKey?` data-app-i18n-aria-label="${labelKey}"` : ''}`});
}
async function openRelatedResult(workflowId){
  const route=location.href;
  const origin=await api(`/api/core/results/origin?workflow_id=${Number(workflowId)||''}`);
  if(location.href!==route)return;
  if(origin.error){toast(origin.error,'err');setAppUrl('/docs',true);return applyAppRoute();}
  if(origin.employee_id){
    const target=botRoute(origin.employee_id,origin.chat_id||'new');
    setAppUrl(target,true);
    await applyAppRoute();
    if(location.href!==new URL(target,location.origin).href)return;
    return openContextResults(origin.workflow_id?{workflow_id:Number(origin.workflow_id)}:{employee_id:Number(origin.employee_id)});
  }
  throw Error("工作来源暂不可用，请从工作记录重试。");
}

async function refreshWorkItems(){
  if(S.sel?.type==="core-results")return refreshContextResults();
  S.workItemsLoading=true;S.workItemsError="";
  try{
    const view=S.docReader?.doc?.data_view,repository=view?.kind==="work_items"?view.repository_key:"",q=S.docReader?"":S.docsQuery;
    const result=await api(`/api/core/work-items?repository_key=${encodeURIComponent(repository)}&q=${encodeURIComponent(q||"")}`);
    if(result.error)throw new Error(result.error);
    S.workItems=result.items||[];
    if(view?.kind==="work_items")S.docReader.doc.data={...S.docReader.doc.data,work_items:S.workItems};
    if(S.workItemSelected)await fetchWorkItemDetail(S.workItemSelected);
  }catch(error){S.workItemsError=error.message;throw error;}finally{S.workItemsLoading=false;}
}
function workItemState(item){
  const execution=item.execution||{},assignment=item.assignment||{};
  if(assignment.active&&execution.workflow_state)return {running:"处理中",failed:"任务失败",blocked:"被阻塞",needs_human:"等你回复",paused:"已暂停",canceled:"已停止",ready:"待开始"}[execution.workflow_state]||item.state_label||item.state;
  return item.state_label||({needs_confirmation:"待确认",open:"待修复",in_progress:"修复中",verification:"待复验",acceptance:"待接受",resolved:"已解决",false_positive:"误报",wontfix:"暂不处理"}[item.state]||item.state);
}
function workItemListMarkup(doc=null){
  const data=doc?doc.data?.work_items:S.workItems,items=Array.isArray(data)?data:[],closed=i=>["resolved","false_positive","wontfix"].includes(i.state);
  const active=items.filter(i=>!closed(i)),visible=S.workItemsShowClosed?items:active,scope=doc?'doc_work_items':'docs_list';
  const rows=visible.map(item=>{
    const selected=S.workItemSelected===item.key,detail=S.workItemDetails[item.key];
    return `<div class="work-item-row ${selected?"is-open":""}"><button type="button" class="work-item-summary" aria-expanded="${selected}" onclick="toggleWorkItem('${esc(item.key)}')"><span class="work-item-id">${esc(item.issue_id)}</span><span class="work-item-title"><b>${esc(item.title)}</b><span>${esc(item.impact)}</span></span><span class="work-item-priority ${item.severity==='P0'||item.severity==='P1'?'is-high':''}">${esc(item.severity)}</span><span class="work-item-status">${workItemStateMarkup(item)}</span><span class="work-item-chevron">${ICON('chev')}</span></button>${selected?`<div class="work-item-detail">${detail?workItemDetailMarkup(detail):'<div class="work-item-detail-loading" role="status"><span class="skeleton-block"></span><span class="skeleton-block"></span></div>'}</div>`:""}</div>`;
  }).join("");
  const loading=doc?!Array.isArray(data):S.workItemsLoading;
  return `<section id="${scope}" class="work-item-list ${doc?'is-document':''}" aria-label="问题列表" data-app-i18n-aria-label="workItem.listLabel"><header class="work-item-list-head"><div><h2>${doc?.name?esc(doc.name):doc?workItemCopy('documentLabel','Bug 列表'):workItemCopy('listLabel','问题列表')}</h2><p>${workItemCopy('openCount',active.length+' 项待处理',{count:active.length})}${items.length-active.length?` ${workItemCopy('closedCount',items.length-active.length+' 项已关闭',{count:items.length-active.length})}`:''}</p></div><div><label class="work-item-closed"><input type="checkbox" ${S.workItemsShowClosed?'checked':''} onchange="S.workItemsShowClosed=this.checked;workItemRenderList()">${workItemCopy('showClosed','显示已关闭')}</label><button class="btn sm" onclick="workItemRefresh(this)" data-app-i18n="workItem.refresh">刷新</button></div></header>${loading?`<div class="work-item-list-skeleton" role="status" aria-label="正在读取问题" data-app-i18n-aria-label="workItem.loading">${Array.from({length:3},()=>'<span class="skeleton-block"></span>').join('')}</div>`:S.workItemsError?RunTeamsLoadFailure.markup({variant:rows?'local':'section',
    title:'无法读取问题列表',titleKey:'workItem.readFailed',retry:'workItemRefresh(this)'})+rows:rows||'<div class="docs-empty"><b data-app-i18n="workItem.empty">暂无待处理问题</b><span data-app-i18n="workItem.emptyHint">巡检员确认的问题会出现在这里。</span></div>'}<p class="work-item-legend" data-app-i18n="workItem.legend">P0 紧急 P1 严重 P2 一般 P3 轻微</p></section>`;
}
function workItemCopy(key, fallback, vars){
  return `<span data-app-i18n="workItem.${key}"${vars?` data-app-i18n-vars="${esc(JSON.stringify(vars))}"`:''}>${esc(fallback)}</span>`;
}
function workItemStateMarkup(item){
  const workflowState=item.assignment?.active&&item.execution?.workflow_state;
  if(workflowState&&Object.hasOwn(CORE_WORKFLOW_STATES,workflowState))return workflowDetailState(workflowState);
  const states={needs_confirmation:'待确认',open:'待修复',in_progress:'修复中',verification:'待复验',
    acceptance:'待接受',resolved:'已解决',false_positive:'误报',wontfix:'暂不处理'};
  return Object.hasOwn(states,item.state)?workItemCopy('state.'+item.state,states[item.state]):esc(workItemState(item));
}
function workItemDetailMarkup(item){
  const repro=item.reproduction||{},fix=item.fix||{},files=new Set([repro.artifact_id,...item.evidence||[]].filter(Boolean));
  const list=values=>`<ol>${(values||[]).map(value=>`<li>${esc(value)}</li>`).join('')}</ol>`;
  const file=(id,label)=>`<a class="doc-reader-download" href="/api/core/artifacts/${Number(id)}/content?download=1" download>${ICON('download')}${label}</a>`;
  const stage={open:'fix',verification:'verify',resolved:'revert'}[item.state];
  const assignments=(item.handlers||[]).filter(handler=>(handler.stages||[]).includes(stage));
  const live=item.assignment?.active&&!['completed','canceled'].includes(item.execution?.task_state);
  const actions={fix:'修复此问题',verify:'验证修复',revert:'撤销修复'};
  let primary='';
  if(item.state==='acceptance'){
    const mode=item.verification?.mode;
    const validation=mode==='self'?workItemCopy('selfVerified','修复自验已通过。'):
      mode==='independent'?workItemCopy('independentVerified','独立复验已通过。'):workItemCopy('verified','复验已通过。');
    primary=`<p class="work-item-action-note">${validation} ${workItemCopy('acceptHint','接受后，后续工作会使用此版本。')}</p>
      <button type="button" class="btn pri" onclick="performWorkItemAction(this,'accept')">${fix.kind==='revert'?workItemCopy('acceptRevert','接受撤销版本'):workItemCopy('acceptFix','接受修复版本')}</button>`;
  }else if(stage&&!live){
    const guidance={fix:'还没有已发布的修复工作。',verify:'还没有已发布的复验工作。',revert:'还没有已发布的撤销工作。'};
    primary=assignments.length?`<label class="work-item-handler-label">${workItemCopy('assign','接手工作')}<select class="inp" data-work-item-handler aria-label="选择接手员工与工作" data-app-i18n-aria-label="workItem.assignLabel">${assignments.map(handler=>`<option value="${esc(JSON.stringify({employee_id:handler.employee_id,skill_key:handler.skill_key}))}">${esc(handler.employee_name)} ${esc(handler.skill_name)}</option>`).join('')}</select></label>
      <button type="button" class="btn ${stage==='revert'?'':'pri'}" onclick="performWorkItemAction(this,'assign_${stage}')">${workItemCopy(stage,actions[stage])}</button>`:
      `<p class="work-item-action-note">${workItemCopy('noWork.'+stage,guidance[stage])} ${workItemCopy('publishWork','可在现有员工对话中添加并发布工作。')}</p>`;
  }else if(item.state==='needs_confirmation'){
    primary=`<p class="work-item-question"><b>${workItemCopy('decisionRequired','需要你决定')}</b>${esc(item.question)}</p>`;
  }
  const activeTask=item.execution?.workflow_id?`<button type="button" class="btn" onclick="workItemOpenTask(${Number(item.execution.workflow_id)})">${item.assignment?.stage==='verify'?workItemCopy('openVerification','查看复验任务'):workItemCopy('openFix','查看修复任务')}</button>`:'';
  const decisions=item.state==='needs_confirmation'?[['confirm','confirm','确认预期行为'],['false_positive','closeExpected','符合预期，关闭']]:
    ['resolved','false_positive','wontfix'].includes(item.state)?[['reopen','reopen','重新打开']]:
    [['false_positive','falsePositive','标记误报'],['wontfix','wontfix','暂不处理'],...(['in_progress','verification','acceptance'].includes(item.state)?[['discard','discard','放弃此方案']]:[])];
  const note=item.state==='needs_confirmation'?workItemCopy('expectedNote','说明预期行为'):workItemCopy('decisionNote','决定依据');
  const fact=(key,label,value)=>`<div><dt>${workItemCopy(key,label)}</dt><dd>${value}</dd></div>`;
  return `<div data-work-item-key="${esc(item.key)}"><section class="work-item-reproduction"><h3 data-app-i18n="workItem.reproduction">复现步骤</h3>
    ${repro.preconditions?.length?`<p class="work-item-precondition">${repro.preconditions.map(esc).join('；')}</p>`:''}
    ${list(repro.steps)}<dl class="work-item-outcomes">${fact('actual','实际结果',esc(repro.actual))}${fact('expected','预期结果',esc(repro.expected))}</dl></section>
    <section class="work-item-acceptance"><h3 data-app-i18n="workItem.acceptance">修复验收标准</h3>${list(item.acceptance)}</section>
    <div class="work-item-files">${[...files].map((id,index)=>file(id,id===repro.artifact_id?workItemCopy('reproFile','复现用例'):workItemCopy('evidenceFile',`证据 ${index+1}`,{number:index+1}))).join('')}${fix.project_artifact_id?file(fix.project_artifact_id,workItemCopy('projectFile','交付项目（含 Git）')):''}</div>
    <div class="work-item-action">${primary}${activeTask}</div><div class="work-item-action-error field-error" role="alert"></div>
    <details class="work-item-decision"><summary data-app-i18n="workItem.decision">处理决定</summary><label class="field">${note}<textarea class="ta" data-work-item-note placeholder="简要说明原因" data-app-i18n-placeholder="workItem.notePlaceholder"></textarea></label>
    <div>${decisions.map(([action,key,label])=>`<button type="button" class="btn" onclick="performWorkItemAction(this,'${action}')">${workItemCopy(key,label)}</button>`).join('')}</div></details>
    <details class="work-item-context"><summary data-app-i18n="workItem.context">定位、版本和处理记录</summary><dl class="work-item-outcomes">
    ${fact('location','定位',esc(item.location))}${fact('basis','依据',esc(item.basis))}${fact('foundVersion','发现版本',`<code>${esc(item.version)}</code>`)}
    ${fix.version?fact('fixVersion','交付版本',`<code>${esc(fix.version)}</code>`):''}</dl>
    <ol>${(item.history||[]).map(history=>`<li>${history.note?esc(history.note):workItemCopy('updated','问题已更新')} ${RunTeamsWorkRecords.timeMarkup(history.item?.updated_at)}</li>`).join('')}</ol></details></div>`;
}
function workItemRenderList(){
  if(S.sel?.type==='core-results'){render();return;}
  const doc=S.docReader?.doc,host=document.getElementById(doc?.data_view?.kind==='work_items'?'doc_work_items':'docs_list');
  if(host)host.outerHTML=workItemListMarkup(doc?.data_view?.kind==='work_items'?doc:null);
}
async function fetchWorkItemDetail(key){
  const result=await api(`/api/core/work-item?key=${encodeURIComponent(key)}`);
  if(result.error)throw new Error(result.error);
  S.workItemDetails[key]=result;
  if(["resolved","false_positive","wontfix"].includes(result.state))S.workItemsShowClosed=true;
}
async function toggleWorkItem(key){
  S.workItemSelected=S.workItemSelected===key?'':key;
  const url=appRouteLocation();url.searchParams.delete('item');if(S.workItemSelected)url.searchParams.set('item',S.workItemSelected);setAppUrl(url.pathname+url.search+url.hash,true);
  workItemRenderList();
  if(!S.workItemSelected)return;
  const selected=S.workItemSelected;
  try{await fetchWorkItemDetail(selected);if(S.workItemSelected===selected)workItemRenderList();}catch(error){S.workItemsError=error.message;workItemRenderList();}
}
async function workItemRestoreSelection(){
  const key=new URLSearchParams(location.search).get('item')||S.workItemSelected;
  if(!key)return;
  S.workItemSelected=key;
  const data=S.docReader?.doc?.data?.work_items||S.workItems;
  if(data?.some(i=>i.key===key&&['resolved','false_positive','wontfix'].includes(i.state)))S.workItemsShowClosed=true;
  try{await fetchWorkItemDetail(key);workItemRenderList();}catch(error){S.workItemsError=error.message;workItemRenderList();}
}
async function workItemRefresh(button){
  if(button)button.disabled=true;
  try{await refreshWorkItems();}catch(error){}workItemRenderList();
}
async function performWorkItemAction(button,action){
  const host=button.closest('[data-work-item-key]'),key=host?.dataset.workItemKey,item=S.workItemDetails[key];
  if(!host||!item||host.querySelector('[aria-busy=true]'))return;
  const errorHost=host.querySelector('.work-item-action-error'),field=host.querySelector('[data-work-item-note]');
  const note=field?.value.trim()||'',choice=host.querySelector('[data-work-item-handler]')?.value;
  const report=(key,text)=>{errorHost.dataset.appI18n='workItem.'+key;errorHost.textContent=text;RunTeamsLocale.apply(errorHost);};
  if(['confirm','false_positive','wontfix','reopen','discard'].includes(action)&&!note){
    report('noteRequired','请简要说明决定依据。');field?.focus();return;
  }
  delete errorHost.dataset.appI18n;errorHost.textContent='';
  button.setAttribute('aria-busy','true');button.setAttribute('aria-disabled','true');
  try{
    const response=await api('/api/core/work-item/action','POST',{key,revision:item.revision,action,note,...(action.startsWith('assign_')&&choice?JSON.parse(choice):{})});
    if(!host.isConnected)return;
    if(response?.code==='mutation_outcome_unknown')return report('resultUnknown','暂时无法确认操作结果。请先刷新工作记录。');
    if(response?.error)return report('actionFailed','无法完成操作。你的说明仍在，可以重试。');
    await refreshWorkItems();if(host.isConnected)workItemRenderList();
  }catch{
    if(host.isConnected)report('resultUnknown','暂时无法确认操作结果。请先刷新工作记录。');
  }finally{
    button.removeAttribute('aria-busy');button.removeAttribute('aria-disabled');
  }
}
async function workItemOpenTask(id,options={}){
  const source=location.href,result=await api(options.storageScope==='device'?`/api/device/work/workflows/${id}`:`/api/core/workflows/${id}`);
  if(location.href!==source)return;
  if(result.error||!result?.id)return toast(result.error||'任务不存在','err');
  const url=appRouteLocation();url.searchParams.delete('results');url.searchParams.delete('item');url.searchParams.delete('delivery');url.searchParams.set('workflow',id);
  setAppUrl(url.pathname+url.search+url.hash,true);
  replaceCoreWorkflowLocal(result);await openCoreWorkflow(id,options);
}
function opportunityDecisionLabel(value){
  const key=String(value||"").toLowerCase();
  return {continue:"继续",go:"继续",observe:"观察",reject:"暂不做",no_go:"暂不做","no-go":"暂不做"}[key]||String(value||"待分析");
}

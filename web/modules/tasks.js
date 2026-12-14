/* Tasks: board cards, editing, inputs, the task drawer, replies and actions. */
const CORE_WORKFLOW_STATES=Object.freeze({ready:"等待开始",running:"进行中",paused:"已暂停",needs_approval:"等待审批",completed:"已完成",blocked:"暂时无法继续",needs_human:"待处理",failed:"运行失败",canceled:"已停止",interrupted:"已中断",superseded:"历史结果"});
function coreWorkflowStateLabel(state){if(state==='recorded')return '已汇报';return CORE_WORKFLOW_STATES[state]||String(state||"待处理");}
function coreWorkflowStateClass(state){if(state==="completed")return "done";if(["running","ready"].includes(state))return "active";if(["blocked","needs_human","needs_approval"].includes(state))return "attention";if(state==="failed")return "error";return "neutral";}

function corePositionEmployee(position){return RunTeamsEmployeeDirectory.assets().find(item=>Number(item.id)===Number(position.employee_id));}

function coreWorkflowCurrentRuns(workflow){let floor=0;(workflow.events||[]).forEach(event=>{if(event.type!=="workflow.task_recompiled")return;floor=Math.max(floor,Number(event.data_json?.after_employee_run_id)||0);});return (workflow.employee_runs||[]).filter(run=>Number(run.id)>floor);}

function coreWorkflowCardStatus(listState,phase,id,workflowState){
  const labels={ready:['workRecords.state.ready','等待开始','ready'],running:['workRecords.state.running','进行中','running'],
    attention:['sidebarAttention.title','待处理','needs_human'],blocked:['pipelineBoard.cardException','暂时无法继续','blocked'],
    paused:['workRecords.state.paused','已暂停'],completed:['pipelineBoard.cardCompleted','已完成']};
  if(!Object.hasOwn(labels,listState))return '';
  const resuming=phase==='resuming';
  const state=resuming?'running':listState;
  const namedStatus=workflowState==='failed'||workflowState==='interrupted'||workflowState==='needs_approval';
  const [key,label,icon]=resuming?['workflowDetail.resumingTask','正在恢复工作','running']:
    namedStatus?['workRecords.state.'+workflowState,coreWorkflowStateLabel(workflowState),labels[state][2]]:labels[state];
  const mark=state==='paused'?'<span class="pipeline-card-paused-dot" aria-hidden="true"></span>':
    state==='completed'?ICON('check'):window.RunTeamsWorkStatus.icon(icon,{animated:state==='running',key:id?`board:${id}`:''});
  const status=esc(RunTeamsLocale.t(key,{},label));
  return `<span class="pipeline-card-status" role="img" data-task-list-state="${state}" title="${status}" aria-label="${status}" data-app-i18n-title="${key}" data-app-i18n-aria-label="${key}">${mark}</span>`;
}
function coreWorkflowCard(workflow,phase){
 const frozenTask=workflow.snapshot_json?.task||{},liveTask=workflow.task||{};
 const payload=liveTask.payload_json||frozenTask.payload||{};
 const authoredTitle=liveTask.title||frozenTask.title,title=authoredTitle||`任务 #${workflow.task_id}`;
 const objective=String(payload.objective||"").trim(),resultSummary=workflow.state==="completed"?String(workflow.summary||"").trim():"";
 const rawFact=resultSummary||objective,fact=rawFact===title?"":rawFact;
 const summary=fact?`<div class="ex">${esc(fact)}</div>`:"";
 const titleOnly=!summary,running=workflow.state==="running",attention=["blocked","needs_human","needs_approval","failed"].includes(workflow.state),selected=(S.sel?.type==="core-workflow"&&Number(S.sel.id)===Number(workflow.id))||(S.sel?.type==="core-employee-run"&&Number(S.sel.workflowId)===Number(workflow.id))||(S.sel?.type==="source-pipeline"&&S.sel.id==="work"&&!!RunTeamsSourcePipelines.current()&&Number(S.sel.workflowId)===Number(workflow.id)),seenKey=`core-workflow-${Number(workflow.id)}`,isnew=!_seenCards.has(seenKey);_seenCards.add(seenKey);const status=coreWorkflowCardStatus(workflow.list_state,phase,workflow.id,workflow.state);return `<div class="card core-workflow-card ${titleOnly?'title-only':''} ${isnew?'isnew':''} ${running?'run':''} ${attention?'attention':''} ${selected?'sel':''}" role="button" tabindex="0" data-workflow-id="${Number(workflow.id)}" onclick="coreWorkflowCardClick(event,${Number(workflow.id)})" oncontextmenu="if(RunTeamsSourcePipelines.current())RunTeamsSourcePipelines.cardMenu(event,${Number(workflow.id)})" onkeydown="RunTeamsSourcePipelines.cardKeydown(event,${Number(workflow.id)});if(event.target===this&&(event.key==='Enter'||event.key===' ')){event.preventDefault();this.click()}"><div class="card-head">${cardTitleHtml(title,!authoredTitle&&workflow.pipeline_reference?{key:"pipelineBoard.taskNumber",vars:{id:String(workflow.task_id)}}:undefined,status)}</div>${summary}${RunTeamsSourcePipelines.cardFeedback(workflow)}</div>`;
}
function coreWorkflowCardClick(event,id){if(RunTeamsSourcePipelines.current())return RunTeamsSourcePipelines.openWork(id);if(Date.now()<_suppressCoreWorkflowClickUntil){event.preventDefault();event.stopPropagation();return;}openCoreWorkflow(id);}

function replaceCoreWorkflowLocal(workflow){if(workflow.storage_scope==='device'&&S.deviceWorkScope&&!RunTeamsHost.session.workspace(S)&&S.deviceWorkScope===`${workspaceAccountCacheToken()}:${_workspaceBusinessGeneration}`){const known=(S.deviceWorkflows||[]).findIndex(row=>Number(row.id)===Number(workflow.id));if(known>=0)S.deviceWorkflows.splice(known,1,workflow);else S.deviceWorkflows=[workflow,...S.deviceWorkflows||[]];}const index=(S.coreWorkflows||[]).findIndex(item=>Number(item.id)===Number(workflow.id));if(index>=0)S.coreWorkflows.splice(index,1,workflow);else S.coreWorkflows=[workflow,...S.coreWorkflows||[]];if(S.sel?.type==="core-workflow"&&Number(S.sel.id)===Number(workflow.id))updateDetailWorkspace({...S.sel,workflow});else if(S.sel?.type==="core-employee-run"&&Number(S.sel.workflowId)===Number(workflow.id))updateDetailWorkspace({...S.sel,workflow,run:workflow.employee_runs?.find(item=>Number(item.id)===Number(S.sel.id))||S.sel.run});}

function coreWorkflowMenu(event,id){
  event.preventDefault();
  if(RunTeamsSourcePipelines.current())return;
  event.stopPropagation();
  if(accountWorkspaceReadOnly())return;
  const workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(id));
  if(!workflow)return;
  const anchor=event.currentTarget,contextMenu=event.type==='contextmenu';
  const chatWork=workflow.snapshot_json?.schema==='runteams.employee-chat-work/v1';
  const retryable=['blocked','failed','canceled'].includes(workflow.state);
  const items=[];
  if(chatWork){
    const chat=Number(workflow.snapshot_json.work_chat_id||workflow.snapshot_json.source?.chat_id);
    items.push({label:'查看对话',labelKey:'workflowDetail.openConversation',icon:'message-circle-more',fn:()=>openRailConversationSession(chat,{forceWorkspace:true,device:true})});
  }else items.push({label:'编辑任务',labelKey:'workflowDetail.editTask',icon:'edit',fn:()=>openCoreWorkflowTaskEditor(id)});
  if(contextMenu&&!chatWork&&retryable)items.push({label:'重新运行',labelKey:'workflowDetail.retry',icon:'refresh',fn:()=>retryCoreWorkflow(id)});
  items.push({label:'移到垃圾箱',labelKey:'workflowDetail.trashTask',icon:'trash',fn:()=>trashCoreWorkflow(id)});
  openMenu(anchor,items,{variant:'cardContext',keyboardReturn:()=>anchor,...(contextMenu?{at:{x:event.clientX,y:event.clientY}}:{})});
}
function coreTaskInputSize(item){const size=Number(item?.size);return size>0?size:new Blob([String(item?.content||"")]).size;}
function coreWorkflowTaskEditorInputs(workflow){
  const payload=workflow?.task?.payload_json||workflow?.snapshot_json?.task?.payload||{},items=payload.inputs||[];
  const removable=['blocked','failed','canceled'].includes(workflow?.state),id=Number(workflow?.id);
  const rows=items.map(item=>{
    const name=item.name||'',count=Number(item.file_count)||0;
    const size=item.kind==='folder'?`<small data-app-i18n="workRecordDetail.${count===1?'archiveOneFile':'archiveFileCount'}" data-app-i18n-vars="${esc(JSON.stringify({count}))}">${count} 个文件</small>`:
      `<small>${esc(formatFileSize(coreTaskInputSize(item)))}</small>`;
    return `<div class="task-edit-input-row"><span>${ICON(item.kind==='folder'?'folder':item.kind==='image'?'image':'doc')}</span>
      <span class="task-edit-input-copy"><b${name?` title="${esc(name)}"`:' data-app-i18n="fileBrowser.attachment"'}>${esc(name||'附件')}</b>${size}</span>
      ${removable?`<button type="button" title="移除" data-app-i18n-title="fileBrowser.remove" aria-label="移除 ${esc(name||'附件')}" data-app-i18n-aria-label="fileBrowser.${name?'removeNamed':'removeAttachment'}" data-app-i18n-vars="${esc(JSON.stringify({name}))}" data-input-id="${esc(item.id)}" onclick="removeCoreWorkflowTaskInput(event,${id},this.dataset.inputId)">${ICON('x')}</button>`:''}</div>`;
  }).join('');
  return `<section class="task-edit-inputs" id="core_task_edit_inputs" data-workflow-id="${id}"><div class="task-edit-input-head"><span data-app-i18n="fileBrowser.attachments">附件</span>
    <button type="button" data-task-edit-add onclick="addCoreWorkflowTaskInputs(event,${id})">${ICON('paperclip')}<span data-app-i18n="fileBrowser.addAttachment">添加附件</span></button></div>
    ${rows?`<div class="task-edit-input-list">${rows}</div>`:`<div class="task-edit-input-empty">${ICON('folder')}<span data-app-i18n="taskEdit.noAttachments">还没有附件</span></div>`}
    <p class="core-task-edit-note" data-app-i18n="taskEdit.attachmentNote">添加或移除附件会立即生效。</p></section>`;
}
function refreshCoreWorkflowTaskEditorInputs(workflow,trigger){
  const current=document.getElementById('core_task_edit_inputs');
  if(!current||Number(current.dataset.workflowId)!==Number(workflow.id))return;
  const restore=current.contains(trigger)&&(document.activeElement===trigger||document.activeElement===document.body);
  current.outerHTML=coreWorkflowTaskEditorInputs(workflow);
  const next=document.getElementById('core_task_edit_inputs');
  RunTeamsLocale.apply(next);
  if(restore)next.querySelector('[data-task-edit-add]')?.focus({preventScroll:true});
}
const _TASK_SCHEMA_ENVELOPE_LABELS={objective:"工作目标",context:"工作上下文",inputs:"参考资料"};

const _TASK_SCHEMA_COMMON_LABELS={messages:"消息记录",document_refs:"文档引用",limitations:"未完成与限制",artifact_name:"产出文件名",format:"格式",required_sections:"必要章节",product_name:"产品名称",platform:"运行平台",known_constraints:"已知约束",target_release:"目标版本",terminology:"术语",decision:"审查结论",review_path:"审查报告",blocker_count:"blocker 数",major_count:"major 数",minor_count:"minor 数",categories:"分类结果",scope_summary:"范围摘要",rule_summary:"规则摘要",acceptance_summary:"验收摘要",platform_check:"平台约束检查",assumptions:"假设",source_refs:"来源",brief:"工作资料",missing_inputs:"缺失输入",qa_report:"验证报告",blocking_issues:"阻塞原因",..._TASK_SCHEMA_ENVELOPE_LABELS};

const _TASK_SCHEMA_SENTENCE_HINT=/必须|应该|需要|请|将|包含|不得|用于|以便|可选|及其|[、；]/;

function taskSchemaFieldLabel(key,schema,fallback){schema=schema&&typeof schema==="object"?schema:{};const title=String(schema.title||"").trim();if(title)return title;if(fallback)return fallback;if(Object.hasOwn(_TASK_SCHEMA_COMMON_LABELS,key))return _TASK_SCHEMA_COMMON_LABELS[key];const named=String(schema.description||"").trim().split("。")[0].split(".")[0].trim();if(named&&named.length<=16&&!_TASK_SCHEMA_SENTENCE_HINT.test(named))return named;return String(key).replace(/[_-]/g," ");}

function taskSchemaPrimaryType(schema){const expected=schema?.type;if(Array.isArray(expected))return expected.find(item=>item&&item!=="null")||expected[0]||"";return expected;}

function coreWorkflowFrozenParameters(contract){
  const schema=contract.input_schema||{},required=new Set(schema.required||[]);
  return Object.entries(schema.properties||{}).map(([key,field])=>{
    const type=taskSchemaPrimaryType(field),options=field.enum||field.items?.enum||[];
    const control=type==="boolean"?"checkbox":["integer","number"].includes(type)?"number":
      type==="array"&&field.items?.enum?.every(value=>typeof value==="string")?"multiselect":field.enum?"select":
      ["object","array"].includes(type)||!type?"json":field.maxLength==null||Number(field.maxLength)>240?"textarea":"text";
    return {key,type:control,label:taskSchemaFieldLabel(key,field),
      labelKey:!String(field.title||"").trim()&&Object.hasOwn(_TASK_SCHEMA_COMMON_LABELS,key)?`taskEdit.field.${key}`:null,required:required.has(key),options,
      showRequirement:true,note:field.description||""};
  });
}
async function loadCoreWorkflowTaskInputs(id,root=document.getElementById('core_task_edit_parameters')){
  if(!root||Number(root.dataset.workflowId)!==Number(id))return;
  const sequence=root._contractSequence=(root._contractSequence||0)+1;
  const isCurrent=()=>root.isConnected&&sequence===root._contractSequence;
  root.setAttribute('aria-busy','true');
  root.innerHTML='<p role="status" data-app-i18n="taskEdit.loadingInputs">正在加载任务输入</p>'+RunTeamsSkeletons.region('parameters');
  RunTeamsLocale.apply(root);
  try{
    const workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(id)),position=workflow?.snapshot_json?.definition?.positions?.[0];
    const result=await api(`/api/core/workflows/${Number(id)}/dispatch-contract`);
    if(!isCurrent())return;
    if(result?.error||result?.schema!=='runteams.dispatch-contract/v2'||Number(result.employee_release_id)!==Number(position?.employee_release_id)||result.skill_key!==position?.skill_key)
      throw Error('Task input contract unavailable');
    const values=workflow.task?.payload_json?.parameters||workflow.snapshot_json?.task?.payload?.parameters||{};
    root.innerHTML=coreTaskParameterFields(coreWorkflowFrozenParameters(result),values,'core_task_edit',{className:'task-edit-parameters'})||
      '<p class="core-task-edit-note" data-app-i18n="taskEdit.noInputs">这项任务没有额外输入。</p>';
  }catch{
    if(!isCurrent())return;
    root.innerHTML=RunTeamsLoadFailure.markup({variant:'local',key:'core-task-inputs-'+id,
      title:'无法加载任务输入',titleKey:'taskEdit.inputsFailed',note:'已保存的输入会保留。',noteKey:'taskEdit.inputsKept',
      labelKey:'employeeHistory.retry',busyLabelKey:'taskEdit.loadingInputs',
      focusFallback:'#core_task_edit_parameters :is(input,textarea,select), #core_task_edit_title',retry:`loadCoreWorkflowTaskInputs(${Number(id)})`});
  }finally{
    if(isCurrent()){root.removeAttribute('aria-busy');RunTeamsLocale.apply(root);}
  }
}
function openCoreWorkflowTaskEditor(id){
  const workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(id));
  if(!workflow)return;
  const snapshot=workflow.snapshot_json||{},frozenTask=snapshot.task||{},liveTask=workflow.task||{};
  const payload=liveTask.payload_json||frozenTask.payload||{},definition=snapshot.definition||{};
  const direct=!!snapshot.employee_id,parameters=coreTaskParameterDeclarations(definition,'user'),title=liveTask.title||frozenTask.title||'';
  const context=direct?definition.positions?.[0]?.name:snapshot.pipeline_name;
  const trigger=document.activeElement;
  const host=openDialog({className:'task-draft-modal core-task-edit-modal',title:'编辑任务',titleKey:'workflowDetail.editTask',
    subtitle:context||(direct?'员工任务':'团队任务'),subtitleKey:context?null:(direct?'taskEdit.employeeTask':'taskEdit.pipelineTask'),
    closeLabelKey:'employeeSettings.closeDialog',attrs:'role="dialog" aria-modal="true" aria-label="编辑任务" data-app-i18n-aria-label="workflowDetail.editTask"',
    bodyClass:'mb draft-modal-body',body:`<section class="task-compose-fields">
      <label class="field"><span data-app-i18n="taskEdit.name">任务名称</span>
      <input class="inp task-title-input" id="core_task_edit_title" value="${esc(title)}" placeholder="给任务起个简短的名字" data-app-i18n-placeholder="taskEdit.nameHint" aria-describedby="core_task_edit_error" autocomplete="off"></label>
      <label class="field"><span data-app-i18n="taskEdit.description">任务说明</span>
      <textarea class="ta task-description-input" id="core_task_edit_objective" placeholder="说明工作目标和完成标准" data-app-i18n-placeholder="taskEdit.descriptionHint">${esc(payload.objective||'')}</textarea></label></section>
      ${direct?`<div id="core_task_edit_parameters" data-workflow-id="${Number(id)}"></div>`:coreTaskParameterFields(parameters,payload.parameters||{},'core_task_edit',{className:'task-edit-parameters'})}
      ${coreWorkflowTaskEditorInputs(workflow)}
      <p class="core-task-edit-note" data-app-i18n="taskEdit.runNote">下次运行会使用更新后的任务信息。当前运行和已有记录会保留原样。</p>
      <p class="field-error" id="core_task_edit_error" role="alert" hidden></p>`,
    footer:`<div class="grow"></div><button type="button" class="btn" data-task-edit-cancel data-app-i18n="employeeSettings.cancel">取消</button>
      <button type="button" class="btn pri" id="core_task_edit_save" data-app-i18n="taskEdit.save" onclick="saveCoreWorkflowTask(${Number(id)},this)">保存</button>`});
  host.querySelector('.core-task-edit-modal')._taskEditTrigger=trigger;
  const dismiss=()=>{closeModal();if(trigger?.isConnected)trigger.focus({preventScroll:true});};
  for(const button of host.querySelectorAll('[data-task-edit-cancel],.modal-x'))button.onclick=dismiss;
  host.addEventListener('click',event=>{if(event.target===host.firstElementChild)dismiss();});
  RunTeamsLocale.apply(host);
  host.querySelector('#core_task_edit_title').focus({preventScroll:true});
  if(direct)loadCoreWorkflowTaskInputs(id);
}
function taskEditorSavedChanges(result,id,draft){
  if(Number(result?.id)!==Number(id)||result.task?.title!==draft.title)return false;
  const payload=result.task.payload_json;
  if(payload?.objective!==draft.objective)return false;
  if(!Object.hasOwn(draft,'parameters'))return true;
  const canonical=value=>JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)?
    Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
  return canonical(payload.parameters)===canonical(draft.parameters);
}
async function saveCoreWorkflowTask(id,button){
  const editor=button?.closest('.core-task-edit-modal');
  if(!editor||button.getAttribute('aria-busy')==='true')return;
  const titleInput=editor.querySelector('#core_task_edit_title'),objectiveInput=editor.querySelector('#core_task_edit_objective');
  const error=editor.querySelector('#core_task_edit_error'),body=editor.querySelector('.draft-modal-body');
  const message=(key,fallback,vars)=>{
    const target=editor._taskEditPending?editor.querySelector('.mf'):body;
    if(error.parentElement!==target){
      if(target===body)target.append(error);
      else target.prepend(error);
    }
    error.dataset.appI18n=key;
    if(vars)error.dataset.appI18nVars=JSON.stringify(vars);
    else delete error.dataset.appI18nVars;
    error.textContent=fallback;error.hidden=false;error.style.display='block';RunTeamsLocale.apply(error);
  };
  const pending=editor._taskEditPending;
  const draft=pending||{title:titleInput.value.trim(),objective:objectiveInput.value.trim()};
  if(!pending){
    if(editor.querySelector('#core_task_edit_inputs [aria-busy=true]'))return message('taskEdit.waitForAttachment','请等附件处理完成后再保存。');
    if(!draft.title){
      titleInput.setAttribute('aria-invalid','true');titleInput.classList.add('invalid');
      message('taskEdit.nameRequired','请输入任务名称。');titleInput.focus();return;
    }
    const fields=editor.querySelector('.task-edit-parameters');
    if(fields){
      try{
        const workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(id));
        const original=workflow?.task?.payload_json?.parameters||workflow?.snapshot_json?.task?.payload?.parameters||{};
        draft.parameters={...original,...readCoreTaskParameters(fields)};
      }catch(problem){
        return message(problem.detailKey||'taskEdit.invalidInput',problem.message,problem.detailVars);
      }
    }
  }
  titleInput.removeAttribute('aria-invalid');titleInput.classList.remove('invalid');
  error.hidden=true;error.style.display='none';
  const scope=workspaceAccountCacheToken(),generation=_workspaceBusinessGeneration;
  const isCurrent=()=>scope===workspaceAccountCacheToken()&&generation===_workspaceBusinessGeneration;
  button.setAttribute('aria-busy','true');button.setAttribute('aria-disabled','true');
  button.dataset.appI18n=pending?'taskEdit.checking':'taskEdit.saving';RunTeamsLocale.apply(button);
  const setInputLock=locked=>{for(const region of body.children)if(region!==error)region.inert=locked;};
  setInputLock(true);
  try{
    const path=`/api/core/workflows/${Number(id)}`;
    const result=await (pending?api(path):api(path+'/update','POST',draft));
    if(!isCurrent()||!editor.isConnected)return;
    if(pending){
      if(result?.error||Number(result?.id)!==Number(id))throw Error('Save status unavailable');
      if(!taskEditorSavedChanges(result,id,draft)){
        editor._taskEditPending=null;
        replaceCoreWorkflowLocal(result);
        refreshCoreWorkflowTaskEditorInputs(result);
        return message('taskEdit.saveMismatch','当前任务和这份草稿不同。请检查后再保存。');
      }
    }else if(result?.error&&result.code!=='mutation_outcome_unknown'){
      return message('taskEdit.saveFailed','无法保存。草稿仍在，可以重试。');
    }else if(result?.code==='mutation_outcome_unknown'||Number(result?.id)!==Number(id)){
      throw Error('Save receipt unavailable');
    }
    replaceCoreWorkflowLocal(result);
    closeModal();render();
    const trigger=editor._taskEditTrigger;
    if(trigger?.isConnected)trigger.focus({preventScroll:true});
    else if(S.sel?.type==='core-workflow'&&Number(S.sel.id)===Number(id))document.querySelector('.core-workflow-drawer .detail-head-more')?.focus({preventScroll:true});
    toast('任务已保存','ok','taskEdit.saved');
  }catch{
    if(!isCurrent()||!editor.isConnected)return;
    editor._taskEditPending=draft;
    message(pending?'taskEdit.checkFailed':'taskEdit.saveUnknown',pending?'无法读取保存状态，草稿仍在。':'保存待确认，草稿仍在。');
  }finally{
    if(editor.isConnected){
      setInputLock(!!editor._taskEditPending);
      button.removeAttribute('aria-busy');button.removeAttribute('aria-disabled');
      button.dataset.appI18n=editor._taskEditPending?'taskEdit.checkSave':'taskEdit.save';RunTeamsLocale.apply(button);
    }
  }
  if(!pending&&editor.isConnected&&editor._taskEditPending)return saveCoreWorkflowTask(id,button);
}

let _coreTaskComposer=null;
function coreTaskParameterDeclarations(definition,source="user"){return (definition?.parameters||[]).filter(item=>item.type!=="secret"&&(!source||item.source===source));}
function coreTaskParameterDefaults(definition){const values={};for(const item of coreTaskParameterDeclarations(definition,"user")){if(Object.prototype.hasOwnProperty.call(item,"default"))values[item.key]=JSON.parse(JSON.stringify(item.default));else if(item.type==="checkbox")values[item.key]=false;else if(["multiselect","checklist"].includes(item.type))values[item.key]=[];else values[item.key]="";}return values;}
function coreTaskParameterField(parameter,value,prefix,inDetail=false,{inputAttributes=""}={}){
 const key=String(parameter.key||""),type=String(parameter.type||"text"),id=`${prefix}_${key}`,label=parameter.label||key;
 const name=`<span data-task-parameter-name${parameter.labelKey?` data-app-i18n="${esc(parameter.labelKey)}"`:''}>${esc(label)}</span>`;
 const titleRequired=inDetail&&parameter.showRequirement&&parameter.required;
 const labelMarkup=inDetail?`<span class="source-work-feedback-prompt">${name}${titleRequired?' '+requiredTaskInputMark():''}</span>`:name;
 const required=titleRequired?' required':'';
 const requirement=parameter.showRequirement&&!titleRequired?(parameter.required?'<span data-app-i18n="taskFields.required">必填</span>':'<span data-app-i18n="taskFields.optional">选填</span>'):"";
 const noteText=parameter.noteKey?`<span data-app-i18n="${esc(parameter.noteKey)}">${esc(parameter.note||"")}</span>`:esc(parameter.note||"");
 const note=requirement||noteText?`<small>${requirement}${requirement&&noteText?" ":""}${noteText}</small>`:"";
 const options=parameter.options||[],selected=new Set(Array.isArray(value)?value.map(String):[]);
 let control;
 if(type==="textarea"||type==="json"){
  control=`<textarea id="${esc(id)}" rows="${type==="json"?3:2}"${required}>${esc(type==="json"?(value===undefined?"":JSON.stringify(value,null,2)):(value==null?"":value))}</textarea>`;
 }else if(type==="select"){
  control=`<select id="${esc(id)}"${required}><option value="" data-app-i18n="taskFields.choose">请选择</option>${options.map(option=>`<option value="${esc(option)}" ${String(value??"")===String(option)?"selected":""}>${esc(option)}</option>`).join("")}</select>`;
 }else if(["multiselect","checklist"].includes(type)){
  control=`<div class="core-task-parameter-options">${options.map(option=>`<label><input type="checkbox" value="${esc(option)}" ${selected.has(String(option))?"checked":""}><span>${esc(option)}</span></label>`).join("")||'<span class="core-task-parameter-empty" data-app-i18n="taskFields.noOptions">没有可选项</span>'}</div>`;
 }else if(type==="checkbox"){
  control=`<label class="core-task-parameter-check"><input id="${esc(id)}" type="checkbox" ${value?"checked":""}>${labelMarkup}</label>`;
 }else{
  control=`<input id="${esc(id)}" type="${type==="number"?"number":type==="date"?"date":"text"}"${required} value="${esc(value==null?"":value)}"${inputAttributes?` ${inputAttributes}`:""}>`;
 }
 return `<label class="core-task-parameter-field type-${esc(type)}" data-task-parameter data-key="${esc(key)}" data-type="${esc(type)}" data-required="${parameter.required===false?"false":"true"}">${type==="checkbox"?"":labelMarkup}${control}${note}</label>`;
}
function coreTaskParameterFields(parameters,values,prefix,{className="",inDetail=false}={}){
 if(!parameters.length)return "";
 return `<section class="core-task-parameters ${className}"><div class="core-task-parameters-title" data-app-i18n="taskFields.title">任务信息</div>${parameters.map(item=>coreTaskParameterField(item,values?.[item.key],prefix,inDetail)).join("")}</section>`;
}
function readCoreTaskParameters(root){const values=Object.create(null);root?.querySelectorAll("[data-task-parameter]").forEach(field=>{const key=field.dataset.key,type=field.dataset.type;if(!key)return;if(["multiselect","checklist"].includes(type))values[key]=[...field.querySelectorAll('input[type="checkbox"]:checked')].map(input=>input.value);else if(type==="checkbox")values[key]=!!field.querySelector('input[type="checkbox"]')?.checked;else{const control=field.querySelector("input,textarea,select"),raw=control?.value??"";if(type==="json"){if(!raw.trim()&&field.dataset.required==="false")values[key]=undefined;else{try{values[key]=JSON.parse(raw);}catch(error){control?.focus();const vars={field:field.querySelector("[data-task-parameter-name]")?.textContent||key};throw Object.assign(new Error(RunTeamsLocale.t("taskFields.invalidFormat",vars,`${vars.field}的格式无效，请检查后重试。`)),{detailKey:"taskFields.invalidFormat",detailVars:vars});}}}else values[key]=type==="number"&&raw!==""?Number(raw):raw;}});return values;}
function coreTaskParameterValue(value){if(value===true)return "是";if(value===false)return "否";if(Array.isArray(value))return value.length?value.join("、"):"未填写";if(value==null||value==="")return "未填写";return String(value);}
function coreWorkflowTeamParameters(workflow,definition){const declarations=coreTaskParameterDeclarations(definition,""),values=workflow.team_parameters||{};if(!declarations.length)return "";const rows=declarations.map(item=>`<div><dt>${esc(item.label||item.key)}</dt><dd class="${Object.prototype.hasOwnProperty.call(values,item.key)?"":"is-empty"}">${esc(coreTaskParameterValue(values[item.key]))}</dd></div>`).join("");return `<section class="core-workflow-section core-workflow-fact core-workflow-parameters"><div class="lbl" data-app-i18n="taskFields.title">任务信息</div><dl>${rows}</dl></section>`;}

function focusCoreInlineTaskComposer(){requestAnimationFrame(()=>{const input=document.getElementById("core_task_title");if(!input)return;input.focus();const end=input.value.length;input.setSelectionRange?.(end,end);});}

async function openCoreWorkflow(id,options={}){closeTransientMenus();if(requestDetailWorkspaceLeave(()=>openCoreWorkflow(id,options)))return;const sequence=_detailOpenSequence,selection=S.sel;let workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(id));if(!workflow)return toast("运行记录不存在","err","workflowDetail.runMissing");if(workflow.summary_only||(workflow.attribution===undefined&&workflow.storage_scope!=='device')){const result=await api(`/api/core/workflows/${Number(id)}`);if(result.error)return toast(result.error,"err");workflow=result;replaceCoreWorkflowLocal(workflow);}if(sequence!==_detailOpenSequence||S.sel!==selection)return;if(S.surface!=='source-pipeline'&&S.conversationPanel&&workflow.snapshot_json?.pipeline_work?.reference)return RunTeamsSourcePipelines.openEmployeeTask(workflow.snapshot_json.pipeline_work.reference,Number(id),{title:workflow.task?.title});const returnTo=options.returnTo||("");_coreContextView="friendly";selectDetailWorkspace({type:"core-workflow",id:Number(id),workflow,...(returnTo?{returnTo}:{})});render();}
function coreWorkflowHumanRequestKind(workflow,runs){
  const latest=runs[runs.length-1]||{},output=latest.output_json?.output||{};
  if(output.asset_preflight)return "asset_preflight";
  return "question";
}
function workflowDetailCopy(key,fallback,vars){
  return `<span data-app-i18n="workflowDetail.${key}"${vars?` data-app-i18n-vars="${esc(JSON.stringify(vars))}"`:''}>${esc(fallback)}</span>`;
}
function requiredTaskInputMark(){
  const key='pipelineWork.feedbackRequiredMark',fallback='（必填）';
  return `<span data-app-i18n="${key}">${esc(window.RunTeamsLocale?.t(key,{},fallback)??fallback)}</span>`;
}
function workflowDetailState(state){
  const key=Object.hasOwn(CORE_WORKFLOW_STATES,state)||state==='recorded'?state:'unknown';
  return `<span data-app-i18n="workRecords.state.${key}">${esc(coreWorkflowStateLabel(state))}</span>`;
}
function workflowHumanOptions(request){
  return Array.isArray(request?.options)?request.options.filter(item=>typeof item?.label==='string'&&item.label.trim()):[];
}
function workflowHumanChoicesMarkup(options,name,selected='',onchange='',questionId='',disabled=false){
  if(!options.length)return '';
  const groupName=questionId?` aria-labelledby="${esc(questionId)}"`:'';
  const legend=questionId?'':'<legend data-app-i18n="workflowDetail.choose">选择一项</legend>';
  const choices=options.map(item=>{
    const description=String(item.description||'').trim();
    const value=item.value??item.label;
    return `<label class="core-human-option${description?' has-description':''}"><input type="radio" name="${esc(name)}" value="${esc(value)}" ${value===selected?'checked':''}${onchange?` onchange="${esc(onchange)}"`:''}><span class="core-human-option-copy"><b>${esc(item.label)}${item.recommended?'<small data-app-i18n="workflowDetail.recommended">推荐</small>':''}</b>${description?`<span>${esc(description)}</span>`:''}</span></label>`;
  }).join('');
  return `<fieldset class="core-human-choices"${groupName}${disabled?' disabled':''}>${legend}${choices}</fieldset>`;
}
function workflowHumanChoiceMarkup(workflowId,request,actions){
  const id=Number(workflowId),context=request?.context,options=workflowHumanOptions(request),fieldId=`core_human_response_${id}_task`;
  const question=request?.question?esc(request.question):workflowDetailCopy('question','回复后，员工会继续这项任务。');
  const choices=workflowHumanChoicesMarkup(options,`core_human_choice_${id}_task`);
  return `<section class="core-workflow-section core-human-request" data-human-workflow="${id}" data-human-surface="task">
    <div class="lbl" data-app-i18n="workflowDetail.decision">需要你决定</div><div class="core-human-question">${question}</div>
    ${context?`<div class="core-human-context">${typeof context==='string'?esc(context):coreJsonViewerMarkup(context,`human-context-${id}-task`)}</div>`:''}
    ${choices}<label class="core-human-note-label" for="${fieldId}" data-app-i18n="pipelineWork.response">回复</label>
    <textarea class="ta compact" id="${fieldId}" data-app-i18n-placeholder="workflowDetail.${options.length?'choicePlaceholder':'responsePlaceholder'}" placeholder="${options.length?'补充说明，或直接写下你的决定':'写下你的回复'}"></textarea>
    ${actions}
  </section>`;
}
function coreWorkflowHumanRequest(workflow,runs,actions){
  if(workflow.state!=="needs_human")return "";
  const latest=runs[runs.length-1]||{},request=latest.output_json?.output||{},kind=coreWorkflowHumanRequestKind(workflow,runs);
  if(kind==="asset_preflight"){
    const slots=coreWorkflowPositionAssets(workflow,latest.position_key);
    return `<section class="core-workflow-section core-human-request core-asset-preflight"><div class="lbl" data-app-i18n="assetGrant.preflight">需要本地文件夹授权</div><div class="core-human-question">${localAssetCopy('preflightHint','授权此任务所需的文件夹后，再重新运行。')}</div>${typeof request.context==='string'&&request.context?`<details><summary>${localAssetCopy('details','详细信息')}</summary><p>${esc(request.context)}</p></details>`:''}${slots.length?coreWorkflowAssetBindSection(workflow,slots):`<div class="core-human-context" data-app-i18n="assetGrant.noSlots">请打开任务来源，检查所需的本地资产。</div>`}${actions}</section>`;
  }
  return workflowHumanChoiceMarkup(workflow.id,request,actions);
}
function coreWorkflowAttentionSummary(workflow,runs,positions,actions){
  if(!['needs_human','blocked','failed'].includes(workflow.state))return '';
  const nameFor=run=>{
    const key=run?.position_key||'';
    return key?positionDisplayName(positions.find(row=>row.key===key),key):'';
  };
  const attempts=runs.map(run=>{
    const name=nameFor(run),count=Number(run.attempt)||1;
    const label=workflowDetailCopy(name?'namedAttempt':'attempt',name?`${name} · 第 ${count} 次`:`第 ${count} 次`,{name,count});
    return `<li>${label} · ${workflowDetailState(run.state)}</li>`;
  }).join('');
  const name=nameFor(runs.at(-1));
  const reply=workflow.state==='needs_human'&&coreWorkflowHumanRequestKind(workflow,runs)!=='asset_preflight';
  const key=reply?(name?'resumeReplyNamed':'resumeReply'):(name?'resumeRetryNamed':'resumeRetry');
  return `<section class="core-workflow-section core-attention-summary">
    ${attempts?`<div class="lbl" data-app-i18n="workflowDetail.attempts">运行记录</div><ol>${attempts}</ol>`:''}
    <div class="lbl" data-app-i18n="workflowDetail.resume">恢复位置</div>
    <div class="core-human-context">${workflowDetailCopy(key,reply?'回复后从当前岗位继续。':'重新运行时从当前岗位继续。',{name})} ${workflowDetailCopy('keepCompleted','已完成的岗位会保留原结果。')}</div>
    ${actions}
  </section>`;
}

function coreWorkflowDisplayPositionName(workflow,positions){const runs=coreWorkflowCurrentRuns(workflow),active=[...runs].reverse().find(item=>item.state==="running"),latest=active||runs[runs.length-1],cursorStates=new Set(["ready","running","paused","needs_approval"]),key=cursorStates.has(workflow.state)&&workflow.cursor_key?workflow.cursor_key:(latest?.position_key||workflow.snapshot_json?.task?.start_column_key||""),position=positions.find(item=>item.key===key),name=String(position?.employee?.name||position?.name||"").trim();return /^第\s*\d+\s*岗$/.test(name)?"":name;}
function coreInputCanPreview(item){const hint=String(item?.name||item?.mime_type||"").toLowerCase();return [".txt",".md",".markdown",".json",".csv",".tsv",".log",".yaml",".yml",".xml",".html",".htm",".pdf",".png",".jpg",".jpeg",".gif",".webp",".svg"].some(extension=>hint.endsWith(extension))||/^text\//.test(String(item?.mime_type||""));}
function coreInputUrl(workflowId,item,download=false){if(!item?.id)return "";return deviceWorkPath(`/api/core/workflows/${Number(workflowId)}/inputs/${encodeURIComponent(String(item.id))}/content${download?"?download=1":""}`);}
function downloadCoreTaskInput(workflowId,item){if(!item)return;if(item.id)return RunTeamsRichDocuments.downloadSaved(coreInputUrl(workflowId,item,true),{fallbackName:item.name||"download"});const blob=new Blob([String(item.content||"")],{type:item.mime_type||"application/octet-stream"}),url=URL.createObjectURL(blob),link=document.createElement("a");link.href=url;link.download=item.name||RunTeamsLocale.t("fileBrowser.attachment");document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),0);}
function coreInputPreviewText(item,value){const name=String(item?.name||"").toLowerCase();if(name.endsWith(".json")){try{return JSON.stringify(JSON.parse(value),null,2);}catch(_){}}return String(value||"");}
async function previewCoreTaskInput(workflowId,item,index=0){if(!item)return;const originUrl=location.pathname+location.search+location.hash;const doc={id:-1,name:item.name||"",path:item.name||"",size:coreTaskInputSize(item),task_input:true,task_input_item:item,task_input_return_url:deviceWorkPath(`/api/core/workflows/${Number(workflowId)}`)!==`/api/core/workflows/${Number(workflowId)}`?originUrl:"",task_input_url:coreInputUrl(workflowId,item),inline_content:item.id==null?String(item.content||""):null,workflow_id:Number(workflowId)||0,task_title:S.docReaderOrigin?.workflowId?((S.coreWorkflows||[]).find(row=>Number(row.id)===Number(S.docReaderOrigin.workflowId))?.task?.title||""):""};await openDocumentReader(doc,{route:false,preserveStack:true});}
function coreWorkflowInputById(workflowId,inputId,index){const workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(workflowId))||S.sel?.workflow,items=workflow?.task?.payload_json?.inputs||workflow?.snapshot_json?.task?.payload?.inputs||workflow?.payload_json?.inputs||[];return items.find(item=>String(item?.id||"")===String(inputId||""))||items[Number(index)]||null;}
function coreWorkflowTaskInputPanel(workflow,payload){const items=payload.inputs||[];const removable=["blocked","failed","canceled"].includes(workflow.state),action=items.length?`<button class="card-facts-mode" type="button" onclick="addCoreWorkflowTaskInputs(event,${Number(workflow.id)})"><span data-app-i18n="fileBrowser.addAttachment">添加附件</span></button>`:"",rows=items.map((item,index)=>{const previewable=coreInputCanPreview(item),itemId=String(item.id||""),ref=`coreWorkflowInputById(${Number(workflow.id)},'${esc(itemId)}',${index})`;return `<div class="card-input-item core-artifact core-file-row" data-removable="${removable?"true":"false"}"><button class="card-input-main core-artifact-main" type="button" onclick="${previewable?`previewCoreTaskInput(${Number(workflow.id)},${ref},${index})`:`downloadCoreTaskInput(${Number(workflow.id)},${ref})`}" aria-label="${previewable?"预览":"下载"} ${esc(item.name||"附件")}" data-app-i18n-aria-label="fileBrowser.${item.name?(previewable?"previewNamed":"downloadNamed"):(previewable?"previewAttachment":"downloadAttachment")}" data-app-i18n-vars="${esc(JSON.stringify({name:item.name||""}))}">${ICON(item.kind==="folder"?"package":item.kind==="image"?"image":"doc")}<span class="card-input-copy"><b title="${esc(item.name||'附件')}"${item.name?"":' data-app-i18n="fileBrowser.attachment" data-app-i18n-title="fileBrowser.attachment"'}>${esc(item.name||"附件")}</b><small${item.kind==="folder"?` data-app-i18n="workRecordDetail.${Number(item.file_count)===1?"archiveOneFile":"archiveFileCount"}" data-app-i18n-vars="${esc(JSON.stringify({count:Number(item.file_count)||0}))}"`:""}>${item.kind==="folder"?`${Number(item.file_count)||0} 个文件`:formatFileSize(coreTaskInputSize(item))}</small></span></button><div class="card-input-actions core-artifact-actions"><button type="button" aria-label="${esc(item.name?`下载附件：${item.name}`:"下载附件")}" data-app-i18n-aria-label="documentReader.downloadAttachment${item.name?"Named":""}" data-app-i18n-vars="${esc(JSON.stringify({name:item.name||""}))}" onclick="downloadCoreTaskInput(${Number(workflow.id)},${ref})">${ICON("download")}<span data-app-i18n="documentReader.download">下载</span></button></div>${removable?`<button class="iconbtn" type="button" title="移除" aria-label="移除 ${esc(item.name||'附件')}" data-app-i18n-title="fileBrowser.remove" data-app-i18n-aria-label="fileBrowser.${item.name?"removeNamed":"removeAttachment"}" data-app-i18n-vars="${esc(JSON.stringify({name:item.name||""}))}" onclick="removeCoreWorkflowTaskInput(event,${Number(workflow.id)},'${esc(item.id)}')">${ICON("x")}</button>`:""}</div>`;}).join(""),empty=`<button class="card-input-empty" type="button" onclick="addCoreWorkflowTaskInputs(event,${Number(workflow.id)})">${ICON("paperclip")}<span><b data-app-i18n="fileBrowser.addAttachment">添加附件</b><small data-app-i18n="fileBrowser.attachmentHint">文件会复制到任务中，原文件不受影响。</small></span></button>`;return `<section class="card-detail-section card-input-section${items.length?"":" is-empty"}"><div class="card-detail-label"><span data-app-i18n="fileBrowser.attachments">附件</span>${action}</div>${rows?`<div class="card-input-list">${rows}</div>`:empty}</section>`;}
function coreWorkflowDeliverables(workflow){
  const items=workflow.artifacts||[];
  if(!items.length)return "";
  const countKey=items.length===1?"archiveOneFile":"archiveFileCount";
  return `<section class="card-detail-section core-workflow-deliverables"><div class="card-detail-label"><span data-app-i18n="fileBrowser.deliverables">交付文件</span><small data-app-i18n="workRecordDetail.${countKey}" data-app-i18n-vars='${JSON.stringify({count:items.length})}'>${items.length} 个文件</small></div><div class="core-artifacts">${items.map(coreArtifactRow).join("")}</div></section>`;
}
async function addCoreWorkflowTaskInputs(event,workflowId){
  event?.preventDefault();event?.stopPropagation();
  const button=event?.currentTarget,section=button?.closest('#core_task_edit_inputs'),original=button?.innerHTML;
  if(button?.getAttribute('aria-busy')==='true'||section?.querySelector('[aria-busy=true]'))return;
  const scope=workspaceAccountCacheToken(),generation=_workspaceBusinessGeneration;
  const isCurrent=()=>scope===workspaceAccountCacheToken()&&generation===_workspaceBusinessGeneration;
  if(button){
    button.setAttribute('aria-disabled','true');button.setAttribute('aria-busy','true');
    button.classList.add('busy');
    button.innerHTML='<i class="env-spinner" aria-hidden="true"></i><span data-app-i18n="fileBrowser.picking">正在选择文件</span>';
    RunTeamsLocale.apply(button);
  }
  try{
    const path=`/api/core/workflows/${Number(workflowId)}`;
    const local=deviceWorkPath(path)!==path;
    const picked=await api(local?'/api/device/work/attachments/pick':'/api/attachments/pick','POST',{});
    if(!isCurrent()||section&&!section.isConnected)return;
    if(picked.error)throw Error('Attachment picker unavailable');
    const tokens=(picked.items||[]).map(item=>item.token).filter(Boolean);
    if(!tokens.length)return;
    const result=await api(path+'/inputs','POST',{input_tokens:tokens});
    if(!isCurrent())return;
    if(result?.code==='mutation_outcome_unknown')return toast('无法确认是否已添加。请先检查附件。','err','taskEdit.addUnknown');
    if(result?.error||Number(result?.id)!==Number(workflowId))throw Error('Attachment update unavailable');
    replaceCoreWorkflowLocal(result);render();refreshCoreWorkflowTaskEditorInputs(result,button);
  }catch{
    if(isCurrent())toast('无法添加附件。请重试。','err','fileBrowser.addFailed');
  }finally{
    if(button?.isConnected){
      button.removeAttribute('aria-disabled');button.removeAttribute('aria-busy');button.classList.remove('busy');
      button.innerHTML=original;RunTeamsLocale.apply(button);
    }
  }
}
async function removeCoreWorkflowTaskInput(event,workflowId,inputId){
  event?.preventDefault();event?.stopPropagation();
  const button=event?.currentTarget,section=button?.closest('#core_task_edit_inputs');
  if(button?.getAttribute('aria-busy')==='true'||section?.querySelector('[aria-busy=true]'))return;
  const scope=workspaceAccountCacheToken(),generation=_workspaceBusinessGeneration;
  const isCurrent=()=>scope===workspaceAccountCacheToken()&&generation===_workspaceBusinessGeneration;
  if(button){button.setAttribute('aria-disabled','true');button.setAttribute('aria-busy','true');}
  try{
    const result=await api(`/api/core/workflows/${Number(workflowId)}/inputs/${encodeURIComponent(inputId)}/remove`,'POST',{});
    if(!isCurrent())return;
    if(result?.code==='mutation_outcome_unknown')return toast('无法确认是否已移除。请先检查附件。','err','taskEdit.removeUnknown');
    if(result?.error||Number(result?.id)!==Number(workflowId))throw Error('Attachment update unavailable');
    replaceCoreWorkflowLocal(result);render();refreshCoreWorkflowTaskEditorInputs(result,button);
  }catch{
    if(isCurrent())toast('无法移除附件。请重试。','err','fileBrowser.removeFailed');
  }finally{
    if(button?.isConnected){button.removeAttribute('aria-disabled');button.removeAttribute('aria-busy');}
  }
}
function coreWorkflowReturnButton(){
  const destination=S.sel?.returnTo;
  if(destination?.type==='core-results')return `<button class="run-back" type="button" title="返回工作记录" aria-label="返回工作记录" data-app-i18n-title="workRecords.backToList" data-app-i18n-aria-label="workRecords.backToList" onclick="RunTeamsWorkRecords.returnFromOrigin()">${ICON('back')}</button>`;
  return "";
}
function executionAttributionMarkup(attribution,storageScope='cloud'){
  if(!attribution)return storageScope==='device'?'':`<div class="run-detail-meta"><span>${workflowDetailCopy('attributionMissing','此记录缺少发起人或执行电脑信息。')}</span></div>`;
  const pairs=[
    ['initiator','发起人',attribution.initiator_label,'initiatorMissing','未记录账号'],
    ['host','执行电脑',attribution.host_label,'hostPending','尚未开始运行']
  ];
  return `<div class="run-detail-meta execution-attribution" aria-label="发起人与执行电脑" data-app-i18n-aria-label="workflowDetail.attribution">${pairs.map(([key,label,value,fallbackKey,fallback])=>`<span><small>${workflowDetailCopy(key,label)}</small><b${value?` title="${esc(value)}"`:''}>${value?esc(value):workflowDetailCopy(fallbackKey,fallback)}</b></span>`).join("")}</div>`;
}
function coreWorkflowDrawer(){
  const selection=S.sel,workflow=selection?.type==="core-workflow"?selection.workflow:null;
  if(selection?.type==='core-workflow'&&(selection.employeeTask||workflow?.snapshot_json?.schema==='runteams.employee-chat-work/v1'&&!workflow.snapshot_json.pipeline_work))return RunTeamsWorkRecords.taskDetail(selection);
  if(!workflow)return "";const snapshot=workflow.snapshot_json||{},frozenTask=snapshot.task||{},liveTask=workflow.task||{},title=liveTask.title||frozenTask.title,payload=liveTask.payload_json||frozenTask.payload||{},positions=snapshot.definition?.positions||[],runs=workflow.employee_runs||[],positionName=coreWorkflowDisplayPositionName(workflow,positions),state=coreWorkflowStateClass(workflow.state),taskMore=`<button class="btn sm" aria-label="结果" data-app-i18n-aria-label="workflowDetail.results" onclick="openContextResults({workflow_id:${Number(workflow.id)}},{delivery:'workflow-${Number(workflow.id)}'})">${workflowDetailCopy('results','结果')}</button><button aria-expanded="false" aria-haspopup="menu" data-menu-trigger="quiet" class="detail-head-more" type="button" title="更多操作" aria-label="任务的更多操作" data-app-i18n-title="workflowDetail.more" data-app-i18n-aria-label="workflowDetail.more" onclick="coreWorkflowMenu(event,${Number(workflow.id)})">${ICON("more")}</button>`,header=detailDrawerHeader(`<div class="card-detail-heading"><div class="card-detail-title">${title?esc(title):workflowDetailCopy('untitledTask',`任务 #${workflow.task_id}`,{id:workflow.task_id})}</div><div class="sub">${positionName?`<span class="card-detail-position">${esc(positionName)}</span>`:""}<span class="core-workflow-state ${state}">${workflowDetailState(workflow.state)}</span></div></div>`,"card-detail-head",taskMore,coreWorkflowReturnButton());
  const publicContext=Object.fromEntries(Object.entries(payload.context||{}).filter(([key])=>key!=='result_action'));
  const sourceWorkflow=Number(payload.context?.result_action?.source_workflow_id)||0;
  const sourceDelivery=sourceWorkflow?`<section class="core-workflow-section core-workflow-fact"><div class="lbl" data-app-i18n="workflowDetail.sourceDelivery">来源交付</div><button class="btn sm" onclick="openContextResults({workflow_id:${sourceWorkflow}},{delivery:'workflow-${sourceWorkflow}'})">${workflowDetailCopy('openSourceDelivery','查看原交付')}</button></section>`:'';
  const taskFacts=`${executionAttributionMarkup(workflow.attribution,workflow.storage_scope)}${sourceDelivery}<section class="core-workflow-section core-workflow-fact"><div class="lbl" data-app-i18n="workflowDetail.objective">工作目标</div>${coreValueMarkup(payload.objective)}</section>${coreWorkflowTeamParameters(workflow,snapshot.definition||{})}${Object.keys(publicContext).length?`<section class="core-workflow-section core-workflow-fact core-context-fact"><div class="core-context-section-head"><div class="lbl" data-app-i18n="workflowDetail.context">背景信息</div>${csel("core_context_view",coreContextViewItems(),_coreContextView,setCoreContextView,{menuVariant:"compactSelect",menuAlign:"right"})}</div><div class="core-context-render">${coreContextMarkup(publicContext)}</div></section>`:""}${(payload.acceptance||[]).length?`<section class="core-workflow-section core-workflow-fact"><div class="lbl" data-app-i18n="workflowDetail.acceptance">验收标准</div><ol>${payload.acceptance.map(item=>`<li>${esc(item)}</li>`).join("")}</ol></section>`:""}`;
  const history=`<section class="core-workflow-section core-workflow-history card-run-section card-history-section"><div class="lbl" data-app-i18n="workRecords.title">工作记录</div>${runs.length?`<div class="card-run-groups">${coreEmployeeRunHistory(runs,positions,workflow.id)}</div>`:workflow.state==="completed"?`<div class="core-awaiting">${ICON("check")}${workflowDetailCopy('completedDirectly','这项任务直接添加到了完成列。')}</div>`:`<div class="core-awaiting">${ICON("clock")}${['ready','running'].includes(workflow.state)?workflowDetailCopy('waiting','等待员工开始工作。'):workflowDetailCopy('noAttempts','还没有运行记录。')}</div>`}</section>`;
  const retryable=["blocked","failed","canceled"].includes(workflow.state);
  const humanRequestKind=workflow.state==="needs_human"?coreWorkflowHumanRequestKind(workflow,runs):"";
  const hasHumanChoices=workflowHumanOptions(runs.at(-1)?.output_json?.output).length>0;
  const id=Number(workflow.id);
  const taskButton=RunTeamsWorkRecords.taskButton;
  let actions='';
  if(workflow.state==='needs_human'&&humanRequestKind!=='asset_preflight'){
    actions=RunTeamsWorkRecords.taskConfirmButton(`respondCoreWorkflow(${id},'task',this)`);
  }else if(workflow.state==='needs_approval'){
    actions=taskButton(`decideCoreWorkflow(${id},false,this)`,{copy:['workflowDetail.sendBack','退回'],icon:'undo',primary:false})+
      taskButton(`decideCoreWorkflow(${id},true,this)`,{copy:['workflowDetail.approve','通过并继续'],icon:'check'});
  }else if(retryable){
    actions=taskButton(`retryCoreWorkflow(${id},this)`,{copy:['workflowDetail.retry','重新运行'],icon:'refresh'});
  }
  if(RunTeamsWorkRecords.taskNeedsRecovery(workflow.state)&&!pendingCoreWorkflowActions.has(id)){
    const choices=workflow.state==='needs_approval'||workflow.state==='needs_human'&&humanRequestKind!=='asset_preflight'&&hasHumanChoices;
    actions=RunTeamsWorkRecords.taskRecoveryActions(actions,{choices});
  }
  const inlineActions=detailDrawerActions(actions);
  const approval=workflow.state==="needs_approval"?`<section class="core-workflow-section core-approval-request"><div class="lbl" data-app-i18n="workRecords.state.needs_approval">等待审批</div><div class="core-run-result-summary attention"><span>${ICON("check")}</span><div><b>${workflow.approval?.name?esc(workflow.approval.name):workflowDetailCopy('approval','需要审批')}</b><p>${workflow.approval?.prompt?esc(workflow.approval.prompt):workflowDetailCopy('approvalPrompt','查看结果，选择通过或退回。')}</p></div></div>${inlineActions}</section>`:"";
  const topActions=['canceled','interrupted'].includes(workflow.state)?inlineActions:'';
  const human=coreWorkflowHumanRequest(workflow,runs,inlineActions);
  const attention=coreWorkflowAttentionSummary(workflow,runs,positions,retryable?inlineActions:'');
  return detailDrawerShell({className:"card-detail-drawer core-workflow-drawer",header,body:topActions+approval+human+taskFacts+coreWorkflowTaskInputPanel(workflow,payload)+attention+coreWorkflowDeliverables(workflow)+history});
}
const pendingCoreWorkflowActions=new Set();
const coreWorkflowActionCopy={
  retry:['retryFailed','无法重新运行。请重试。','retried','已请求重新运行'],
  respond:['replyFailed','无法发送回复。请重试。','replied','回复已发送'],
  approve:['approvalFailed','无法通过审批。请重试。','approved','已通过审批'],
  reject:['sendBackFailed','无法退回任务。请重试。','sentBack','任务已退回']
};
async function submitCoreWorkflowAction(id,action,body,button){
  if(pendingCoreWorkflowActions.has(id))return;
  pendingCoreWorkflowActions.add(id);
  const scope=workspaceAccountCacheToken(),generation=_workspaceBusinessGeneration;
  const isCurrent=()=>scope===workspaceAccountCacheToken()&&generation===_workspaceBusinessGeneration;
  const [failureKey,failure,successKey,success]=coreWorkflowActionCopy[action];
  const buttons=button?.closest('.detail-drawer-inline-actions')?.querySelectorAll('button')||[];
  for(const control of buttons)control.setAttribute('aria-disabled','true');
  button?.setAttribute('aria-busy','true');
  try{
    const result=await api(`/api/core/workflows/${Number(id)}/${action}`,'POST',body);
    if(!isCurrent())return;
    if(result?.error&&result.code!=='mutation_outcome_unknown')return toast(failure,'err','workflowDetail.'+failureKey);
    if(result?.code==='mutation_outcome_unknown'||Number(result?.id)!==id)throw Error('Workflow receipt unavailable');
    if(result.storage_scope==='device')replaceCoreWorkflowLocal(result);
    const refreshes=result.storage_scope==='device'?[]:[refreshCoreTeam(),refreshInterventions({render:false})];
    if(result.storage_scope==='device'||action==='respond')refreshes.push(syncConversationWork(true));
    if(action==='respond')refreshes.push(refreshContextResults(),refreshCoreEmployeeWorkResults(id));
    await Promise.allSettled(refreshes);
    if(isCurrent()){render();toast(success,'ok','workflowDetail.'+successKey);}
  }catch{
    if(isCurrent())toast('无法确认操作结果。请先刷新工作记录。','err','workflowDetail.resultUnknown');
  }finally{
    pendingCoreWorkflowActions.delete(id);
    for(const control of buttons)control.removeAttribute('aria-disabled');
    button?.removeAttribute('aria-busy');
  }
}
function retryCoreWorkflow(id,button){return submitCoreWorkflowAction(id,'retry',{},button);}
function trashCoreWorkflow(id){
  const workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(id));
  if(!workflow)return;
  const title=workflow.task?.title||workflow.snapshot_json?.task?.title;
  const scope=workspaceAccountCacheToken(),generation=_workspaceBusinessGeneration;
  const isCurrent=()=>scope===workspaceAccountCacheToken()&&generation===_workspaceBusinessGeneration;
  confirmModal(title?`将「${title}」移到垃圾箱？`:'将任务移到垃圾箱？','正在运行的任务会停止。你可以在垃圾箱中恢复任务。',async()=>{
    if(!isCurrent()||pendingCoreWorkflowActions.has(id))return;
    pendingCoreWorkflowActions.add(id);
    try{
      const result=await api(`/api/core/workflows/${Number(id)}/trash`,'POST',{});
      if(!isCurrent())return;
      if(result?.code==='mutation_outcome_unknown')throw Error('Trash receipt unavailable');
      if(result?.error)return toast('无法将任务移到垃圾箱。请重试。','err','workflowDetail.trashFailed');
      if(Number(result?.id)!==Number(id))throw Error('Trash receipt unavailable');
      if((S.sel?.type==='core-workflow'&&Number(S.sel.id)===Number(id))||(S.sel?.type==='core-employee-run'&&Number(S.sel.workflowId)===Number(id)))resetDetailWorkspace();
      await Promise.allSettled([refreshCoreTeam(),refreshInterventions({render:false})]);
      if(isCurrent()){render();toast('已移到垃圾箱','ok','workflowDetail.trashed');}
    }catch{
      if(isCurrent())toast('无法确认任务是否已移到垃圾箱。请先检查垃圾箱。','err','workflowDetail.trashUnknown');
    }finally{pendingCoreWorkflowActions.delete(id);}
  },true,{
    titleKey:title?'workflowDetail.trashNamedTitle':'workflowDetail.trashTitle',titleVars:title?{title}:null,
    messageKey:'workflowDetail.trashMessage',action:'移到垃圾箱',actionKey:'workflowDetail.trashTask',
    cancelKey:'employeeSettings.cancel',closeKey:'employeeSettings.closeDialog',focusCancel:true
  });
}
async function respondCoreWorkflow(id,surface='task',button){
  if(pendingCoreWorkflowActions.has(id))return;
  const root=[...document.querySelectorAll('[data-human-workflow]')].find(item=>Number(item.dataset.humanWorkflow)===Number(id)&&item.dataset.humanSurface===surface);
  if(!root)return toast('这项请求已更新。请重新打开任务。','err','workflowDetail.responseChanged');
  const input=root.querySelector('textarea'),response=(input?.value||'').trim(),choice=root.querySelector('input[type="radio"]:checked')?.value||'';
  if(!response&&!choice){
    input?.focus();
    return root.querySelector('input[type=radio]')
      ?toast('选择一项或写下你的回复。','err','workflowDetail.responseRequired')
      :toast('请写下你的回复。','err','workflowDetail.responseTextRequired');
  }
  return submitCoreWorkflowAction(id,'respond',{response,choice},button);
}
function decideCoreWorkflow(id,approved,button){return submitCoreWorkflowAction(id,approved?'approve':'reject',{},button);}

/* Employee runs inside a task: progress, context data and produced files. */
function coreValueMarkup(value){if(value==null||value==="")return `<span class="core-empty-value" data-app-i18n="workflowDetail.emptyValue">未填写</span>`;if(typeof value==="string")return `<span>${esc(value)}</span>`;return `<pre>${esc(JSON.stringify(value,null,2))}</pre>`;}
let _coreJsonViewSequence=0,_coreJsonViews={};
function coreJsonViewItems(){return [{value:"friendly",label:"概览",labelKey:"workflowDetail.overview"},{value:"raw",label:"原始 JSON",labelKey:"workflowDetail.rawJson"}];}
function coreJsonRawText(value,rawText){return rawText!=null?String(rawText):JSON.stringify(value,null,2);}
function coreJsonRawMarkup(value,id,rawText){const text=coreJsonRawText(value,rawText);return `<div class="core-json-raw"><button type="button" class="core-json-copy" onclick="copyCoreJsonViewer('${id}')" aria-label="复制原始 JSON" title="复制原始 JSON" data-app-i18n-aria-label="workflowDetail.copyJson" data-app-i18n-title="workflowDetail.copyJson">${ICON("copy")}${workflowDetailCopy("copyJson","复制原始 JSON")}</button><pre>${esc(text)}</pre></div>`;}
function coreJsonViewerMarkup(value,key,options={}){const id=`core-json-view-${++_coreJsonViewSequence}`,rawText=Object.prototype.hasOwnProperty.call(options,"rawText")?String(options.rawText??""):null,mode=options.defaultMode==="raw"?"raw":"friendly";_coreJsonViews[id]={value,rawText,mode};const selector=csel(`core_json_mode_${id}`,coreJsonViewItems(),mode,next=>setCoreJsonViewerMode(id,next),{menuVariant:"compactSelect",menuAlign:"right"}),label=options.label?`<span class="core-json-viewer-label">${esc(options.label)}</span>`:"",render=mode==="raw"?coreJsonRawMarkup(value,id,rawText):coreContextOverviewMarkup(value);return `<div class="core-json-viewer ${esc(options.className||"")}" data-core-json-viewer="${id}"><div class="core-json-viewer-head">${label}${selector}</div><div class="core-json-render">${render}</div></div>`;}
function setCoreJsonViewerMode(id,value){const state=_coreJsonViews[id];if(!state)return;state.mode=value==="raw"?"raw":"friendly";const host=document.querySelector(`[data-core-json-viewer="${id}"]`),render=host?.querySelector(".core-json-render");if(render){render.innerHTML=state.mode==="raw"?coreJsonRawMarkup(state.value,id,state.rawText):coreContextOverviewMarkup(state.value);RunTeamsLocale.apply(render);}}
async function copyCoreJsonViewer(id){const state=_coreJsonViews[id];if(!state)return;try{await navigator.clipboard.writeText(coreJsonRawText(state.value,state.rawText));toast("原始 JSON 已复制","ok","workflowDetail.copiedJson");}catch(_){toast("无法复制。请手动选择文本。","err","workflowDetail.copyJsonFailed");}}
function coreContextKeyLabel(key){return String(key??"").trim()||"未命名字段";}
function coreContextOverviewValue(value){if(value==null||value==="")return `<span class="core-context-empty" data-app-i18n="workflowDetail.emptyValue">未填写</span>`;if(typeof value==="string"||typeof value==="number"||typeof value==="boolean")return `<span>${esc(String(value))}</span>`;return `<span class="core-context-empty" data-app-i18n="workflowDetail.noValue">暂无内容</span>`;}
function coreContextOverviewPath(path,key){const label=coreContextKeyLabel(key);return path?`${path}.${label}`:label;}
function coreContextOverviewRow(path,value){return `<tr class="core-context-table-row"><th scope="row">${path?esc(path):workflowDetailCopy("unnamedField","未命名字段")}</th><td>${coreContextOverviewValue(value)}</td></tr>`;}
function coreContextOverviewRows(value,path=""){if(value==null||value===""||typeof value!=="object")return coreContextOverviewRow(path,value);if(Array.isArray(value)){if(!value.length)return coreContextOverviewRow(path,value);return value.map((item,index)=>coreContextOverviewRows(item,`${path||""}[${index+1}]`)).join("");}const entries=Object.entries(value);if(!entries.length)return coreContextOverviewRow(path,value);return entries.map(([key,item])=>coreContextOverviewRows(item,coreContextOverviewPath(path,key))).join("");}
function coreContextOverviewMarkup(value){if(value==null||value==="")return `<span class="core-context-empty" data-app-i18n="workflowDetail.noContext">没有背景信息。</span>`;if(typeof value!=="object")return coreContextOverviewValue(value);return `<div class="core-context-table-wrap"><table class="core-context-table"><thead><tr><th scope="col" data-app-i18n="workflowDetail.field">字段</th><th scope="col" data-app-i18n="workflowDetail.value">值</th></tr></thead><tbody>${coreContextOverviewRows(value)}</tbody></table></div>`;}
function coreContextViewItems(){return [{value:"friendly",label:"概览",labelKey:"workflowDetail.overview"},{value:"raw",label:"原始 JSON",labelKey:"workflowDetail.rawJson"}];}
function coreContextMarkup(value){if(_coreContextView==="raw")return `<div class="core-context-raw"><button type="button" class="core-context-copy" onclick="copyCoreContextJson()" aria-label="复制原始 JSON" title="复制原始 JSON" data-app-i18n-aria-label="workflowDetail.copyJson" data-app-i18n-title="workflowDetail.copyJson">${ICON("copy")}${workflowDetailCopy("copyJson","复制原始 JSON")}</button><pre>${esc(JSON.stringify(value,null,2))}</pre></div>`;return coreContextOverviewMarkup(value);}
async function copyCoreContextJson(){const workflow=S.sel?.type==="core-workflow"?S.sel.workflow:null,payload=workflow?.task?.payload_json||workflow?.snapshot_json?.task?.payload||{},text=JSON.stringify(payload.context||{},null,2);try{await navigator.clipboard.writeText(text);toast("原始 JSON 已复制","ok","workflowDetail.copiedJson");}catch(_){toast("无法复制。请手动选择文本。","err","workflowDetail.copyJsonFailed");}}
function setCoreContextView(value){_coreContextView=["friendly","raw"].includes(String(value))?String(value):"friendly";const workflow=S.sel?.type==="core-workflow"?S.sel.workflow:null,payload=workflow?.task?.payload_json||workflow?.snapshot_json?.task?.payload||{},host=document.querySelector(".core-workflow-drawer .core-context-render");if(host){host.innerHTML=coreContextMarkup(Object.fromEntries(Object.entries(payload.context||{}).filter(([key])=>key!=='result_action')));RunTeamsLocale.apply(host);}}
function coreArtifactById(id){const direct=(S.sel?.workflow?.artifacts||[]).find(row=>Number(row.id)===Number(id));if(direct)return direct;for(const run of (S.sel?.workflow?.employee_runs||[])){const artifact=(run.artifacts||[]).find(item=>Number(item.id)===Number(id));if(artifact)return artifact;}return null;}
function coreArtifactContext(id){
  const workflow=S.sel?.workflow;if(!workflow)return {};
  const snapshot=workflow.snapshot_json||{},positions=snapshot.definition?.positions||[];
  for(const run of (workflow.employee_runs||[])){
    if(!(run.artifacts||[]).some(item=>Number(item.id)===Number(id)))continue;
    const position=positions.find(item=>item.key===run.position_key)||{};
    return {task_title:snapshot.task?.title||"",pipeline_name:snapshot.pipeline_name||"",
      position_name:positionDisplayName(position,run.position_key),employee_name:position.employee?.name||"",
      pipeline_id:Number(snapshot.pipeline_id)||0,workflow_id:Number(workflow.id)||0};
  }
  return {};
}
function coreArtifactCanPreview(artifact){const hint=String(artifact?.meta_json?.path||artifact?.name||"").toLowerCase();return [".txt",".md",".markdown",".json",".csv",".tsv",".log",".yaml",".yml",".xml",".html",".htm",".pdf",".png",".jpg",".jpeg",".gif",".webp",".svg"].some(extension=>hint.endsWith(extension));}
// Legacy desktop actions remain callable for old deep links; the visible UI
// intentionally exposes only the in-product preview and deterministic download.
async function exportCoreArtifact(artifact){
  if(!artifact)return;
  try{
    const result=await api(`/api/core/artifacts/${Number(artifact.id)}/export`,"POST",{language:RunTeamsLocale.language});
    if(result.error)throw Error(result.error);
    if(!result.cancelled)toast("文件已导出。","ok","fileBrowser.exported");
  }catch{toast("无法导出文件。请重试。","err","fileBrowser.exportFailed");}
}
function downloadCoreArtifact(artifact){if(artifact)return RunTeamsRichDocuments.downloadSaved(deviceWorkPath(`/api/core/artifacts/${Number(artifact.id)}/content?download=1`),{fallbackName:artifact.filename||artifact.name||"download"});}
async function previewCoreArtifact(artifact){
  if(!artifact)return;
  S.docVersionsOpen=false;
  const doc=docFromArtifact(artifact,coreArtifactContext(artifact.id));
  if(deviceWorkPath(`/api/core/artifacts/${Number(artifact.id)}/revisions`)!==`/api/core/artifacts/${Number(artifact.id)}/revisions`){
    const employeeId=Number(S.sel?.scope?.employee_id||S.conversationPanel?.context?.target_employee_id)||0;
    const origin={...(employeeId?{work_return_employee_id:employeeId,work_return_employee_scope:`${workspaceAccountCacheToken()}:${_workspaceBusinessGeneration}`}:{ }),
      work_return_url:location.pathname+location.search+location.hash};

    const purpose=artifact.meta_json?.purpose||artifact.purpose;
    if(purpose==='document'){
      const sequence=++_documentResolveSequence,scope=`${workspaceAccountCacheToken()}:${_workspaceBusinessGeneration}`;
      const detail=await api(`/api/core/documents/${Number(artifact.id)}`);
      if(sequence!==_documentResolveSequence||scope!==`${workspaceAccountCacheToken()}:${_workspaceBusinessGeneration}`||origin.work_return_url!==location.pathname+location.search+location.hash)return;
      if(detail.error)return toast("无法打开预览。请重试。","err","fileBrowser.previewFailed");
      return openDocumentReader({...detail,...origin},{route:false,preserveStack:true,detail});
    }
    return openDocumentReader({...doc,editable:false,work_artifact:true,...origin},{route:false,preserveStack:true});
  }
  return openDocumentReader(doc);
}
function coreArtifactRow(artifact){
  const id=Number(artifact.id),previewable=coreArtifactCanPreview(artifact);
  const action=`${previewable?"previewCoreArtifact":"downloadCoreArtifact"}(coreArtifactById(${id}))`;
  const name=String(artifact.name||""),path=artifact.meta_json?.path;
  const detail=path||formatFileSize(artifact.meta_json?.size);
  const labelKey="fileBrowser."+(previewable?"preview":"download")+(name?"Named":"File");
  return `<div class="core-artifact"><button type="button" class="core-artifact-main" onclick="${action}" aria-label="${previewable?"预览":"下载"} ${esc(name||"文件")}" data-app-i18n-aria-label="${labelKey}" data-app-i18n-vars="${esc(JSON.stringify({name}))}">${ICON("file")}<span><b${name?"":' data-app-i18n="fileBrowser.file"'}>${esc(name||"文件")}</b><small>${esc(detail)}</small></span></button><div class="core-artifact-actions"><button type="button" aria-label="${esc(name?`下载交付文件：${name}`:"下载交付文件")}" data-app-i18n-aria-label="documentReader.downloadDelivery${name?"Named":""}" data-app-i18n-vars="${esc(JSON.stringify({name}))}" onclick="downloadCoreArtifact(coreArtifactById(${id}))">${ICON("download")}<span data-app-i18n="documentReader.download">下载</span></button></div></div>`;
}
function coreWorkflowRunRow(run,positions){const position=positions.find(item=>item.key===run.position_key),employee=position?.employee||{},positionName=employee.name||positionDisplayName(position,run.position_key)||"岗位",result=run.output_json||{},artifacts=run.artifacts||[],state=coreWorkflowStateClass(run.state);return `<section class="core-attempt"><div class="core-attempt-head"><b>${esc(positionName)}</b><span class="core-workflow-state ${state}">${esc(coreWorkflowStateLabel(run.state))}</span><time>${esc(formatSettingsTime(run.updated_at))}</time></div>${result.summary?`<p>${esc(result.summary)}</p>`:""}${(result.issues||[]).length?`<div class="core-issue-list">${result.issues.map(issue=>`<span>${esc(typeof issue==="string"?issue:issue.message||JSON.stringify(issue))}</span>`).join("")}</div>`:""}${artifacts.length?`<div class="core-artifacts">${artifacts.map(coreArtifactRow).join("")}</div>`:""}<details class="core-run-raw"><summary data-app-i18n="workflowDetail.viewStructuredResult">查看结构化交付</summary>${coreJsonViewerMarkup(result,`trial-run-${Number(run.id)}`,{label:"显示方式"})}</details></section>`;}
function coreEmployeeRunPositionName(run,positions){const position=positions.find(item=>item.key===run.position_key),employee=position?.employee||{};return employee.name||(position||run.position_key?positionDisplayName(position,run.position_key):"");}
function coreEmployeeRunStateIcon(state){if(state==="completed")return ICON("check");if(["failed","blocked"].includes(state))return ICON("x");if(state==="needs_human")return ICON("info");if(["running","ready"].includes(state))return '<i class="run-progress-ring" aria-hidden="true"></i>';return ICON("pause");}
function coreEmployeeRunClock(value){if(!value)return "";const raw=String(value).trim(),normalized=/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)?raw:(raw.includes("T")?raw+"Z":raw.replace(" ","T")+"Z"),date=new Date(normalized);return Number.isNaN(date.getTime())?"":date.toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"});}
function coreEmployeeRunDay(value){if(!value)return "较早";const raw=String(value).trim(),normalized=/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)?raw:(raw.includes("T")?raw+"Z":raw.replace(" ","T")+"Z"),date=new Date(normalized);if(Number.isNaN(date.getTime()))return "较早";const today=new Date(),day=new Date(date.getFullYear(),date.getMonth(),date.getDate()),now=new Date(today.getFullYear(),today.getMonth(),today.getDate()),diff=Math.round((now-day)/86400000);if(diff===0)return "今天";if(diff===1)return "昨天";return date.toLocaleDateString([],{month:"long",day:"numeric"});}
function coreEmployeeRunOverview(run,positions,workflowId){const name=coreEmployeeRunPositionName(run,positions),summary=String(run.output_json?.summary||"").trim(),tone=coreWorkflowStateClass(run.state),time=coreEmployeeRunClock(run.updated_at||run.created_at);return `<button class="row run-history clickable core-run-overview" type="button" onclick="openCoreEmployeeRun(${Number(workflowId)},${Number(run.id)},this)"><span class="cont"><span class="m run-copy"><span class="run-copy-heading"><span class="run-state-icon ${tone}">${coreEmployeeRunStateIcon(run.state)}</span><b class="run-copy-title">${workflowDetailState(run.state)}</b><span class="run-position-tag" title="${esc(name)}">${name?esc(name):workflowDetailCopy('role','岗位')}</span>${time?`<span class="run-row-time">${RunTeamsWorkRecords.timeMarkup(run.updated_at||run.created_at)}</span>`:""}</span><span class="run-copy-detail">${summary?esc(summary):run.state==="running"?workflowDetailCopy('runInProgress','员工正在处理这项工作'):workflowDetailCopy('openRun','查看本次运行记录')}</span></span></span></button>`;}
function coreEmployeeRunTimestamp(value){if(!value)return 0;const raw=String(value).trim(),normalized=/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)?raw:(raw.includes("T")?raw+"Z":raw.replace(" ","T")+"Z"),time=Date.parse(normalized);return Number.isFinite(time)?time:0;}
function coreEmployeeRunHistory(runs,positions,workflowId){const ordered=[...(runs||[])].sort((a,b)=>{const timeDiff=coreEmployeeRunTimestamp(b.updated_at||b.created_at)-coreEmployeeRunTimestamp(a.updated_at||a.created_at);return timeDiff||((Number(b.id)||0)-(Number(a.id)||0));}),groups=[];ordered.forEach(run=>{const label=coreEmployeeRunDay(run.updated_at||run.created_at),last=groups[groups.length-1];if(last&&last.label===label)last.items.push(run);else groups.push({label,items:[run]});});return groups.map(group=>`<section class="card-run-date-group"><h3>${group.label==="今天"?workflowDetailCopy("today",group.label):group.label==="昨天"?workflowDetailCopy("yesterday",group.label):group.label==="较早"?workflowDetailCopy("earlier",group.label):esc(group.label)}</h3><div>${group.items.map(run=>coreEmployeeRunOverview(run,positions,workflowId)).join("")}</div></section>`).join("");}
function coreEmployeeEventOutput(data){try{const value=typeof data.output==="string"?JSON.parse(data.output):data.output;return value?.structured_content||value||{};}catch(_){return {};}}
function coreEmployeeEventFailure(data){
  const output=coreEmployeeEventOutput(data),message=String(output.message||output.error||data.detail||'').trim();
  if(message)return esc(message);
  const line=String(data.output||'').split('\n').map(value=>value.trim()).find(value=>value&&!/[{}\[\]"]/.test(value));
  return line?esc(line):workflowDetailCopy('stepFailed','这一步没有完成。');
}
function coreEmployeeEventText(value,limit=360){const text=String(value??"").replace(/\s+/g," ").trim();return text.length>limit?text.slice(0,limit-1)+"…":text;}
function coreEmployeeFileName(value){return String(value||"").replace(/["'`;,)]+$/g,"").split("/").filter(Boolean).pop()||"";}
function coreEmployeeCommandFiles(data){const command=String(data.label||""),matches=command.match(/(?:\.{0,2}\/|\/)?(?:[\w.-]+\/)*[\w.-]+\.[A-Za-z0-9]{1,12}/g)||[];return [...new Set(matches.map(coreEmployeeFileName).filter(Boolean))];}
function coreEmployeeCommandDetail(data){
  const command=String(data.label||'').toLowerCase(),lines=String(data.output||'').split('\n').map(value=>value.trim()).filter(Boolean);
  const files=coreEmployeeCommandFiles(data);
  if(/(?:rg --files|\bfind\b)/.test(command)){
    const found=lines.filter(value=>!/[\s:{}\[\]]/.test(value)&&/[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,12}$/.test(value));
    const names=[...new Set(found.map(coreEmployeeFileName).filter(Boolean))];
    if(names.length){
      const list=names.slice(0,3).join(', '),count=names.length;
      return workflowDetailCopy(count>3?'foundManyFiles':'foundFiles','找到 '+list,{list,count});
    }
  }
  if(/(?:\bsed\b|\bcat\b|\bhead\b|\btail\b|\bls\b)/.test(command)&&files.length){
    const list=files.slice(0,4).join(', '),count=files.length;
    return workflowDetailCopy(count>4?'readManyFiles':'readFiles','读取 '+list,{list,count});
  }
  const line=lines.find(value=>!/[{}\[\]]/.test(value));
  return line?workflowDetailCopy('commandOutput','返回内容',{text:coreEmployeeEventText(line,240)}):workflowDetailCopy('noCommandOutput','这一步没有保存返回内容。');
}
function coreEmployeeEventDetail(data,tool,status){
  const output=coreEmployeeEventOutput(data),args=data.meta?.arguments||{};
  const textOr=(value,key,fallback)=>{
    const text=coreEmployeeEventText(value);
    return text?esc(text):workflowDetailCopy(key,fallback);
  };
  if(status==='failed')return coreEmployeeEventFailure(data);
  if(tool==='get_task'){
    const objective=coreEmployeeEventText(output.work_order?.objective||args.objective);
    return objective?workflowDetailCopy('objectiveValue','工作目标',{objective}):workflowDetailCopy('noObjective','未记录工作目标。');
  }
  if(tool==='run_capability'){
    const result=output.result||{},evaluation=result.evaluation||{};
    return textOr([result.tool_id||args.capability_ref,evaluation.summary||result.summary,evaluation.status].filter(Boolean).join(' '),'noCapabilityResult','未记录工具返回的结果。');
  }
  if(tool==='publish_artifact'){
    const artifact=output.artifact||{};
    return textOr([artifact.name,artifact.path].filter(Boolean).join(' '),'noPublishedFile','未记录发布的文件。');
  }
  if(tool==='advance_step'){
    if(args.summary)return esc(coreEmployeeEventText(args.summary));
    if(output.total!=null)return workflowDetailCopy('stepCount','已完成工作步骤',{completed:Number(output.completed)||0,total:Number(output.total)||0});
    return workflowDetailCopy('noStepResult','未记录这一步完成了什么。');
  }
  if(tool==='complete')return textOr(output.result?.summary||args.summary,'noResultSummary','未记录结果摘要。');
  if(tool==='request_human')return textOr(args.question,'noRecordedQuestion','未记录员工的问题。');
  if(tool==='report_blocked')return textOr(args.reason,'noBlockedReason','未记录受阻原因。');
  if(data.step_kind==='file'){
    const changes=Array.isArray(data.meta?.changes)?data.meta.changes:[];
    const kinds={add:'fileAdded',added:'fileAdded',update:'fileUpdated',updated:'fileUpdated',delete:'fileDeleted',deleted:'fileDeleted'};
    const details=changes.map(change=>{
      const kind=String(change?.kind||''),name=coreEmployeeFileName(change?.path);
      if(!name)return '';
      const key=Object.hasOwn(kinds,kind.toLowerCase())?kinds[kind.toLowerCase()]:'fileChanged';
      return workflowDetailCopy(key,name,{name});
    }).filter(Boolean);
    return details.length?details.join(' · '):workflowDetailCopy('noFileChange','未记录变更的文件。');
  }
  if(data.step_kind==='command')return coreEmployeeCommandDetail(data);
  return textOr(data.detail,'noStepDetail','未记录这一步的详情。');
}
const CORE_EMPLOYEE_EVENT_LABELS=Object.freeze({
  get_task:['readTask','读取任务'],
  run_capability:['verifyWork','验证工作结果'],
  advance_step:['completeStep','完成工作步骤'],
  publish_artifact:['publishFile','发布交付文件'],
  complete:['submitResult','提交工作结果'],
  request_human:['requestInput','请求补充信息'],
  report_blocked:['reportBlocked','报告受阻'],
  report_failed:['reportFailed','报告失败'],
  'task.read':['readTask','读取任务'],
  'artifact.published':['publishFile','发布交付文件'],
  'step.advanced':['completeStep','完成工作步骤'],
  'workflow.completed':['completeWork','完成任务'],
  'human.requested':['requestInput','请求补充信息']
});
function coreEmployeeEventView(event){
  const data=event.data_json||{},status=String(data.status||'completed'),tool=String(data.meta?.tool||data.label||'');
  const tone=status==='failed'?'error':status==='running'?'active':status==='completed'?'done':'neutral';
  const labelKey=event.type==='agent.event'?tool:event.type;
  let label=Object.hasOwn(CORE_EMPLOYEE_EVENT_LABELS,labelKey)?CORE_EMPLOYEE_EVENT_LABELS[labelKey]:null;
  if(event.type==='agent.event'&&data.step_kind==='command'){
    const command=String(data.label||'').toLowerCase();
    label=status==='failed'?['checkFilesFailed','资料检查未完成']:
      /(?:rg --files|\bfind\b|\bpwd\b)/.test(command)?['locateFiles','查找工作资料']:
      /(?:\bsed\b|\bcat\b|\bhead\b|\btail\b|\bls\b)/.test(command)?['readWorkFiles','读取工作资料']:['workOperation','执行工作操作'];
  }
  const title=label?workflowDetailCopy(...label):event.type==='agent.event'&&data.label?esc(data.label):
    data.step_kind==='file'?workflowDetailCopy('updateFiles','更新工作文件'):workflowDetailCopy('logProgress','记录工作进展');
  return {title,detail:coreEmployeeEventDetail(data,tool,status),tone,status};
}
const CORE_EMPLOYEE_PROGRESS_TOOLS=new Set(["run_capability","advance_step","publish_artifact","complete","request_human","report_blocked","report_failed"]);
function coreEmployeeEventShowsInProgress(event,runState){const data=event.data_json||{},status=String(data.status||"completed"),tool=String(data.meta?.tool||data.label||"");if(status==="running")return ["running","ready"].includes(runState);if(status==="failed")return runState!=="completed";if(data.step_kind==="file")return true;return CORE_EMPLOYEE_PROGRESS_TOOLS.has(tool);}
function coreEmployeeRunProgress(run){const events=run?.events||[],steps=[],stepIndexes=new Map();events.forEach(event=>{const data=event.data_json||{};if(event.type!=="agent.event"||data.kind!=="step")return;const key=String(data.id||event.id);if(stepIndexes.has(key))steps[stepIndexes.get(key)]=event;else{stepIndexes.set(key,steps.length);steps.push(event);}});const visible=steps.filter(event=>coreEmployeeEventShowsInProgress(event,run?.state));if(!visible.length)return `<div class="empty run-empty" data-app-i18n="workflowDetail.noProgress">这次运行没有保存进展摘要。可以查看原始记录。</div>`;return `<div class="run-progress-list">${visible.map(event=>{const view=coreEmployeeEventView(event),time=coreEmployeeRunClock(event.created_at);return `<div class="run-progress-row ${view.tone}"><span class="run-progress-main has-detail"><span class="run-progress-heading"><span class="run-progress-icon">${view.tone==="error"?ICON("x"):view.tone==="active"?'<i class="run-progress-ring" aria-hidden="true"></i>':ICON("check")}</span><b class="run-progress-title">${view.title}</b>${time?`<span class="run-row-time">${RunTeamsWorkRecords.timeMarkup(event.created_at)}</span>`:""}</span><span class="run-progress-detail">${view.detail}</span></span></div>`;}).join("")}</div>`;}
function coreEmployeeRunRaw(run){
  const rows=(run.events||[]).map((event,index)=>{
    const data=event.data_json||{},view=coreEmployeeEventView(event);
    const label=data.label||data.kind;
    const status=['running','completed','failed'].includes(view.status)?workflowDetailState(view.status):esc(view.status);
    return `<div class="run-raw-row ${view.tone}"><span class="run-raw-index">#${index+1}</span><span class="run-raw-copy"><span class="run-raw-title">
      <b>${event.type?esc(event.type):workflowDetailCopy('event','事件')}</b><span>${status}</span></span>
      <span class="run-raw-detail">${label?esc(label):view.title}</span><details class="run-raw-details"><summary data-app-i18n="workflowDetail.fullData">完整数据</summary>
      <div><pre>${esc(JSON.stringify(data,null,2))}</pre></div></details></span>${RunTeamsWorkRecords.timeMarkup(event.created_at)}</div>`;
  }).join('');
  return `<section class="core-run-raw-section"><div class="lbl" data-app-i18n="workflowDetail.runInputs">工作输入</div>${coreJsonViewerMarkup(run.input_json||{},`run-input-${Number(run.id)}`)}</section>
    <section class="core-run-raw-section"><div class="lbl" data-app-i18n="workflowDetail.structuredResult">结构化结果</div>${coreJsonViewerMarkup(run.output_json||{},`run-output-${Number(run.id)}`)}</section>
    <section class="core-run-raw-section"><div class="lbl" data-app-i18n="workflowDetail.rawEvents">原始事件</div><div class="run-raw-list">${rows||'<div class="empty run-empty" data-app-i18n="workflowDetail.noRawEvents">没有保存原始事件。</div>'}</div></section>`;
}
function employeeTaskConversationActive(){return conversationContextType(S.conversationPanel)==="worker"&&["chat","work"].includes(conversationIntent(S.conversationPanel));}
function setCoreEmployeeRunDetailTab(tab){_runDetailTab=tab==="raw"?"raw":"progress";document.querySelectorAll(".core-run-detail-drawer .run-view-tabs button").forEach(button=>{const on=button.dataset.runView===_runDetailTab;button.classList.toggle("on",on);button.setAttribute("aria-selected",String(on));});document.querySelectorAll(".core-run-detail-drawer .run-event-panel").forEach(panel=>panel.hidden=panel.dataset.runView!==_runDetailTab);}
async function openCoreEmployeeRun(workflowId,runId,button){
  if(button?.getAttribute('aria-busy')==='true')return;
  const sequence=_detailOpenSequence,selection=S.sel;
  const isCurrent=()=>sequence===_detailOpenSequence&&S.sel===selection;
  let workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(workflowId));
  if(!workflow||workflow.summary_only||(workflow.attribution===undefined&&workflow.storage_scope!=='device')){
    button?.setAttribute('aria-busy','true');
    try{
      const result=await api(`/api/core/workflows/${Number(workflowId)}`);
      if(!isCurrent())return;
      if(result?.error||Number(result?.id)!==Number(workflowId))throw Error('Run record unavailable');
      workflow=result;
    }catch{
      if(isCurrent())toast('无法读取工作记录。请重试。','err','workflowDetail.runReadFailed');
      return;
    }finally{
      button?.removeAttribute('aria-busy');
    }
  }
  if(!isCurrent())return;
  const run=(workflow.employee_runs||[]).find(item=>Number(item.id)===Number(runId));
  if(!run)return toast('找不到这条工作记录。','err','workflowDetail.runMissing');
  const returnTo=selection?.returnTo;
  _runDetailTab='progress';
  if(!(S.coreWorkflows||[]).includes(workflow))replaceCoreWorkflowLocal(workflow);
  selectDetailWorkspace({type:'core-employee-run',id:Number(runId),workflowId:Number(workflowId),workflow,run,...(returnTo?{returnTo}:{})});
  render();
}
function returnToCoreWorkflow(workflowId){const workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(workflowId))||S.sel?.workflow;if(!workflow)return closeDetailWorkspace();const returnTo=S.sel?.returnTo||"";selectDetailWorkspace({type:"core-workflow",id:Number(workflowId),workflow,...(returnTo?{returnTo}:{})});render();}

function coreEmployeeRunDrawer(){
  const selection=S.sel?.type==='core-employee-run'?S.sel:null,workflow=selection?.workflow,run=selection?.run;
  if(!workflow||!run)return '';
  const snapshot=workflow.snapshot_json||{},positions=snapshot.definition?.positions||[];
  const position=positions.find(item=>item.key===run.position_key),model=position?.employee?.runtime?.model;
  const name=coreEmployeeRunPositionName(run,positions),title=workflow.task?.title||snapshot.task?.title;
  const result=run.output_json||{},state=coreWorkflowStateClass(run.state),count=Number(run.attempt)||1;
  const time=RunTeamsWorkRecords.timeMarkup(run.updated_at||run.created_at);
  const header=detailDrawerHeader(`<div class="run-detail-heading"><div class="tt run-title">
    <span class="run-work-name">${name?esc(name):workflowDetailCopy('role','岗位')}</span><span class="run-title-status ${state}">${workflowDetailState(run.state)}</span></div>
    <div class="run-card-context" title="${esc(title||'')}">${title?esc(title):workflowDetailCopy('currentTask','当前任务')}</div>
    <div class="run-detail-meta"><span><small data-app-i18n="workflowDetail.attemptLabel">尝试</small><b>${count}</b></span>
    ${model?`<span><small data-app-i18n="workflowDetail.model">模型</small><b>${esc(model)}</b></span>`:''}
    ${time?`<span><small data-app-i18n="workflowDetail.time">时间</small><b>${time}</b></span>`:''}</div>
    ${executionAttributionMarkup(workflow.attribution,workflow.storage_scope)}</div>`,'run-detail-head','',
    `<button class="run-back" type="button" title="返回任务概览" aria-label="返回任务概览" data-app-i18n-title="workflowDetail.backToTask" data-app-i18n-aria-label="workflowDetail.backToTask" onclick="returnToCoreWorkflow(${Number(workflow.id)})">${ICON('back')}</button>`);
  const summary=result.summary?`<section class="core-run-result-summary ${state}"><span>${coreEmployeeRunStateIcon(run.state)}</span><div><b>${workflowDetailState(run.state)}</b><p>${esc(result.summary)}</p></div></section>`:'';
  const issues=result.issues||[],artifacts=run.artifacts||[];
  const issueMarkup=issues.length?`<section class="core-run-detail-section"><div class="lbl" data-app-i18n="workflowDetail.issues">需要注意</div><ul>${issues.map(issue=>`<li>${esc(typeof issue==='string'?issue:issue?.message||JSON.stringify(issue))}</li>`).join('')}</ul></section>`:'';
  const artifactMarkup=artifacts.length?`<section class="core-run-detail-section"><div class="lbl" data-app-i18n="fileBrowser.deliverables">交付文件</div><div class="core-artifacts">${artifacts.map(coreArtifactRow).join('')}</div></section>`:'';
  const tab=(key,label)=>`<button type="button" role="tab" data-run-view="${key}" data-app-i18n="workflowDetail.${key}" aria-selected="${_runDetailTab===key}" class="${_runDetailTab===key?'on':''}" onclick="setCoreEmployeeRunDetailTab('${key}')">${label}</button>`;
  const tabs=`<div class="run-view-tabs" role="tablist" aria-label="工作记录视图" data-app-i18n-aria-label="workflowDetail.runViews">${tab('progress','进度')}${tab('raw','原始记录')}</div>`;
  const progress=`<div class="run-event-panel" data-run-view="progress" ${_runDetailTab==='progress'?'':'hidden'}>${summary}${issueMarkup}${artifactMarkup}
    <section class="core-run-detail-section core-run-progress-section"><div class="lbl" data-app-i18n="workflowDetail.activity">工作过程</div>${coreEmployeeRunProgress(run)}</section></div>`;
  const raw=`<div class="run-event-panel" data-run-view="raw" ${_runDetailTab==='raw'?'':'hidden'}>${coreEmployeeRunRaw(run)}</div>`;
  return detailDrawerShell({className:'run-detail-drawer core-run-detail-drawer',header,body:tabs+progress+raw,bodyClass:'run-detail-scroll',introClass:'run-detail-fixed-head'});
}

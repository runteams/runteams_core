/* Platform navigation for the employee's records. No author code or business writes. */
(()=>{
 'use strict';
 const saved=new Map(),openingOrigins=new WeakMap(),deliveryMediaCache=new WeakMap();
 let deliveryMediaObserver,deliveryMediaQueue=Promise.resolve();
 const imageReads=[];
 let activeImageReads=0;
 function readResults(data){
  if(data?.error)throw Error(data.error);
  if(!Array.isArray(data?.results)||data.results.some(row=>typeof row?.key!=='string'||!row.key))throw Error('Invalid work history response');
  return data;
 }
 function listTime(value){
  const date=docParseTime(value);
  if(!date)return '';
  const locale=window.RunTeamsLocale;
  if(!locale)return docsTime(value);
  const english=locale.language==='en';
  const days=docDayDistance(value);
  if(days===0||days===1){
   const time=locale.formatDate(date,english?{hour:'numeric',minute:'2-digit'}:{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
   return locale.t(days===0?'workRecords.todayTime':'workRecords.yesterdayTime',{time});
  }
  if(!english)return docsTime(value);
  return locale.formatDate(date,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
 }
 function groupedTime(value,previous){
  const date=docParseTime(value);
  if(!date)return '';
  const locale=window.RunTeamsLocale;
  const clock=locale.language==='en'?{hour:'numeric',minute:'2-digit'}:{hour:'2-digit',minute:'2-digit',hourCycle:'h23'};
  const day=docDayDistance(value);
  if(day===0||day===docDayDistance(previous))return locale.formatDate(date,clock);
  const year=date.getFullYear()!==new Date().getFullYear()?{year:'numeric'}:{};
  return locale.formatDate(date,{...year,month:'short',day:'numeric',...clock});
 }
 function timeLabel(value,updated,previous){
  const time=previous===undefined?listTime(value):groupedTime(value,previous);
  if(!time||!updated)return time;
  return window.RunTeamsLocale?.t('workRecordDetail.updatedTime',{time})??time+'更新';
 }
 function timeMarkup(value,updated=false,previous){
  if(!value)return '';
  const label=timeLabel(value,updated,previous);
  if(!label)return '';
  return `<time data-work-record-time="${esc(value)}"${updated?' data-work-record-updated':''}${previous===undefined?'':` data-work-record-previous-time="${esc(previous||'')}"`}>${esc(label)}</time>`;
 }
 const text=(key,fallback,vars={})=>window.RunTeamsLocale?.t('workRecords.'+key,vars,fallback)??fallback;
 const sectionLabels={
  deliveries:['workRecordDetail.deliverables','成果'],
  executions:['workRecords.executions','运行记录'],
  earlierExecutions:['workRecords.earlierExecutions','较早的运行'],
 };
 function sectionCopy(kind){
  const [key,fallback]=sectionLabels[kind];
  const label=esc(window.RunTeamsLocale?.t(key,{},fallback)??fallback);
  return {title:`<span data-app-i18n="${key}">${label}</span>`,
   listAttrs:`aria-label="${label}" data-app-i18n-aria-label="${key}"`};
 }
 function stateMarkup(state,returnTo,{showActivity=false,copyOverride,motionKey}={}){
  const labels={human_handled:'已人工处理',human_requested:'曾请求人工处理',handed_off:'已交接',returned:'已退回{name}'};
  const custom=Object.hasOwn(labels,state);
  const key='state.'+state,vars=state==='returned'?{name:returnTo}:{};
  const copy=copyOverride||(custom?{key:'workRecords.'+key,label:text(key,labels[state].replace('{name}',returnTo||''),vars)}:workRecordStateCopy(state));
  const tone=custom?'neutral':coreWorkflowStateClass(state);
  const attrs=`class="work-record-state ${esc(tone)}" data-work-state="${esc(state)}"`;
  const i18n=`data-app-i18n="${copy.key}"${state==='returned'?` data-app-i18n-vars="${esc(JSON.stringify(vars))}"`:''}`;
  return badgeMarkup(attrs,i18n,copy.label,showActivity,motionKey);
 }
 function badgeMarkup(attrs,i18n,label,showActivity,motionKey){
  const indicator=showActivity?window.RunTeamsWorkStatus.icon('running',{animated:true,key:motionKey}):'';
  return indicator?`<span ${attrs}><span ${i18n}>${esc(label)}</span>${indicator}</span>`:
   `<span ${attrs} ${i18n}>${esc(label)}</span>`;
 }
 function prose(value){return `<div class="doc-reader-prose work-record-report">${renderMarkdown(String(value||''))}</div>`;}
 function failureReasonMarkup(reason){return `<p class="work-record-failure-reason">${esc(reason)}</p>`;}
 function taskSection(selection,key,title,body,defaultOpen=true){
  const id=Number(selection.workflow.id),expanded=selection.workSections?.[key]??defaultOpen;
  return RunTeamsEmployeeDrawerHeader.section({id:`source-work-${id}-${key}`,stateKey:key,title,body,
   collapsedSections:new Set(expanded?[]:[key]),action:'RunTeamsWorkRecords.toggleTaskSection',className:'source-work-group'})
   .replace('<section ',`<section data-source-work-section="${esc(key)}" data-work-id="${id}" `);
 }
 function toggleTaskSection(button){
  const selection=S.sel,id=String(selection?.workflow?.id),drawer=button.closest?.('.unified-task-detail-drawer');
  if(!button.isConnected||drawer?.dataset.sourceWorkflowId!==id)return;
  const section=button.closest('.source-work-group');
  if(section?.dataset.workId!==id)return;
  RunTeamsEmployeeDrawerHeader.toggleSection(button,selection.workCollapsed||=new Set());
  (selection.workSections??={})[button.dataset.settingsSectionKey]=button.getAttribute('aria-expanded')==='true';
 }
 function objectiveLocaleEn(){
  if(typeof RunTeamsLocale==='undefined')return false;
  const lang=typeof RunTeamsLocale.language==='function'?RunTeamsLocale.language():RunTeamsLocale.language;
  return String(lang||'').toLowerCase().startsWith('en');
 }
 function toggleObjective(button){
  const box=button?.closest?.('.source-work-objective');if(!box)return;
  const clamped=box.classList.toggle('is-clamped');
  const en=objectiveLocaleEn();
  button.setAttribute('aria-expanded',clamped?'false':'true');
  button.textContent=clamped?(en?'Show more':'展开全部'):(en?'Show less':'收起');
 }
 function taskDescriptionMarkup(work,title){
  const objective=work?.task?.payload_json?.objective;
  if(typeof objective!=='string'||!objective.trim()||[title,work.task.title].includes(objective.trim()))return '';
  const long=objective.trim().length>90||objective.includes('\n');
  const en=objectiveLocaleEn();
  const toggle=long?`<button type="button" class="source-work-objective-toggle" aria-expanded="false" onclick="RunTeamsWorkRecords.toggleObjective(this)">${en?'Show more':'展开全部'}</button>`:'';
  return `<div class="detail-drawer-identity-details source-work-objective${long?' is-clamped':''}">${prose(objective)}${toggle}</div>`;
 }
 function taskProgressMarkup(work,{content='',project=work.task?.payload_json?.context?.project_name,actions='',status=''}){
  const projectMarkup=project?`<span class="source-work-project" title="${esc(project)}"><span aria-hidden="true">${ICON('folder')}</span><span>${esc(project)}</span></span>`:'';
  const controls=actions+status;
  const footer=projectMarkup||controls?`<div class="source-work-execution-footer">
  ${projectMarkup}
  ${controls?`<div class="source-work-execution-actions">${controls}</div>`:''}
 </div>`:'';
  const terminal=['completed','canceled'].includes(taskDetailState(work));
  return content||footer?`<div class="source-work-context source-work-execution${terminal?'':' is-current'}">${content}${footer}</div>`:'';
 }
 const taskWaitingForHelp=state=>['needs_human','needs_approval','blocked','failed','interrupted'].includes(state);
 function taskDetailState(work){
  const state=work?.state;
  if(work?.launch_error||taskWaitingForHelp(state))return 'paused';
  if(state==='cancelled')return 'canceled';
  return ['ready','running','paused','completed','canceled'].includes(state)?state:null;
 }
 function taskStatus(work,phase){
  const state=taskDetailState(work);
  const motionKey=work?.id?`task-detail:${work.id}:${phase||state}`:'';
  if(phase&&state&&state!=='canceled'&&state!=='completed'&&!work.execution_blocked_by_restore)return transitionBadge(phase,motionKey);
  if(!state||state==='paused')return '';
  const copy=state==='running'?{key:'workRecords.state.running',label:'进行中'}:
   state==='canceled'?{key:'pipelineWork.ended',label:'已结束'}:undefined;
  return stateMarkup(state,undefined,{copyOverride:copy,showActivity:state==='running'||state==='ready',motionKey});
 }
 function taskPhase(selection,work){
  if(work?.execution_blocked_by_restore||['completed','canceled'].includes(taskDetailState(work)))return '';
  if(selection?.taskControlPending)return selection.taskControlPending;
  if(work?.state==='paused'&&work.snapshot_json?.task_pause?.settling)return 'pausing';
  if(work?.state==='ready'&&(work.snapshot_json?.task_resume_pending||work.snapshot_json?.employee_followup?.action==='continue_work'))return 'resuming';
  return '';
 }
 function taskProgressText(label,run,focus,{key=''}={}){
  const id=Number(run?.id),locale=key?` data-app-i18n="${key}"`:'';
  if(!Number.isSafeInteger(id)||id<=0)return `<p${locale}>${esc(label)}</p>`;
  return `<p><button type="button" class="source-work-progress-link" data-attempt-focus="${focus}-${id}" onclick="RunTeamsWorkRecords.openAttempt(${id})"${locale}>${esc(label)}</button></p>`;
 }
 function taskNotice(work,{phase='',contextualPause=false,noNextStep=false}={}){
  const state=taskDetailState(work);
  const copy=work.execution_blocked_by_restore?['pipelineWork.restoredWork','任务已从备份恢复。可查看恢复前的执行记录和结果。']:
   !state?['pipelineWork.statusUnavailableDetail','暂时无法确认任务状态。']:
   state==='paused'&&!phase&&!contextualPause?['workflowDetail.taskPaused','这项任务已暂停。']:null;
  if(!copy)return '';
  const [key,fallback]=copy;
  const label=window.RunTeamsLocale?.t(key,{},fallback)??fallback;
  const runId=Number(work.snapshot_json?.employee_run_id);
  const run=key==='workflowDetail.taskPaused'&&runId>0?work.employee_runs?.find(
   run=>Number(run.id)===runId&&run.position_key===work.cursor_key):null;
  const nextStepKey='pipelineWork.continueUnavailable',nextStep='这项任务当前无法继续。';
  return taskProgressText(label,run,'notice',{key})+
   (key==='workflowDetail.taskPaused'&&noNextStep?`<p data-app-i18n="${nextStepKey}">${esc(window.RunTeamsLocale?.t(nextStepKey,{},nextStep)??nextStep)}</p>`:'');
 }
 function transitionBadge(phase,motionKey){
  const resuming=phase==='resuming',key=resuming?'resumingTask':'pausingTask';
  return badgeMarkup('class="work-record-state neutral" role="status"',`data-app-i18n="workflowDetail.${key}"`,
   resuming?'正在恢复工作':'正在暂停',true,motionKey);
 }
 const taskStateUnknown=state=>typeof state==='string'&&state!=='cancelled'&&workRecordStateCopy(state).key==='workRecords.state.unknown';
 function taskNeedsRecovery(state){return taskWaitingForHelp(state)||taskStateUnknown(state);}
 function taskRepairNeeded(work,problem=false){
  if(!work)return false;
  const state=taskDetailState(work);
  return !['completed','canceled'].includes(state)&&
   (problem||!!work.execution_blocked_by_restore||!!work.launch_error||!state||taskWaitingForHelp(work.state));
 }
 function taskButton(command,{copy:[key,label],icon,primary=true,disabled=false,attributes='',hint}){
  const caption=window.RunTeamsLocale?.t(key,{},label)??label;
  const title=hint?` title="${esc(hint.label)}" data-app-i18n-title="${hint.key}"`:'';
  return `<button type="button" class="btn task-action${primary?' pri':''}" onclick="${command}"${disabled?' disabled':''}${attributes?' '+attributes:''}${title}><span class="task-action-icon" aria-hidden="true">${ICON(icon)}</span><span data-app-i18n="${key}">${esc(caption)}</span></button>`;
 }
 function taskConfirmButton(command,{disabled=false,attributes='',copy=['workflowDetail.confirm','确认并继续']}={}){
  return taskButton(command,{copy,icon:'check',disabled,attributes});
 }
 function taskRecoveryActions(primary='',{disabled=false}={}){
  const repair=taskButton('RunTeamsWorkRecords.openTaskRepair()',{
   copy:['workflowDetail.repairWithAI','AI协助'],icon:'message-circle-more',primary:!primary,disabled,
  });
  return `<div class="task-recovery-actions">${repair}${primary}</div>`;
 }
 async function openTaskRepair(){
  const selection=S.sel,work=selection?.workflow;
  const id=Number(work?.id);
  if(!Number.isSafeInteger(id)||id<=0||selection.loading||selection.error||taskPhase(selection,work))return;
  const pipeline=selection.type==='source-pipeline'&&selection.id==='work';
  const workspace=pipeline?RunTeamsSourcePipelines.taskWorkspace():null;
  if((pipeline?!workspace:selection.type!=='core-workflow')||
     selection.employeeTask&&!independentTaskCurrent(selection))return;
  const status=workRecordStateCopy(work.state);
  if(!taskRepairNeeded(work)&&!(pipeline&&(workspace.recovering||workspace.errorKey||
       RunTeamsSourcePipelinePanels.pausedTaskProblem(selection))))return;
  const signing=pipeline&&selection.signingSetup;
  const runs=work.employee_runs||[],currentRunId=work.snapshot_json?.employee_run_id;
  const last=pipeline?runs.find(run=>Number(run.id)===Number(currentRunId)):
   runs.reduce((latest,run)=>!latest||Number(latest.id)<Number(run.id)?run:latest,null);
  const waiting=work.snapshot_json?.pipeline_waiting;
  const summary=[work.stop_detail?.text,waiting?.result?.summary,waiting?.approval_request?.question,failureReason(last)].find(hasFailureReason);
  const title=work.task?.title||work.snapshot_json?.task?.title||selection.recordTitle||text('untitled','未命名工作');
  const draft=(signing?RunTeamsLocale.t('pipelineWork.signingChatDraft',{id}):RunTeamsLocale.t('workflowDetail.repairChatDraft',{
    id,title,state:RunTeamsLocale.t(status.key,{},status.label),
   },'请协助排查任务「{title}」（{id}，{state}），确认遇到的问题并给出可以执行的下一步。'))+
   (summary?`\n\n${RunTeamsLocale.t('workflowDetail.repairSummary',{},'任务详情中的说明')}\n${summary.slice(0,1600)}`:'');
  const open=async()=>{
   if(S.sel!==selection||selection.workflow!==work)return;
   if(workspace&&RunTeamsSourcePipelines.current()===workspace&&!workspace.recovering&&!workspace.errorKey){
    if(await RunTeamsSourcePipelines.conversation(false,{draft,signingWorkflowId:signing?id:null}))return;
    if(S.sel!==selection||selection.workflow!==work||RunTeamsSourcePipelines.taskWorkspace()!==workspace)return;
   }
   return newRailChat({draft});
  };
  if(!requestDetailWorkspaceLeave(open))return open();
 }
 function taskAction(selection){
  const work=selection?.workflow,frozen=work?.snapshot_json;
  if(!['pause','resume'].includes(work?.task_control_action)||work.execution_blocked_by_restore||
     taskPhase(selection,work)||selection.loading||selection.error)return '';
  if(frozen?.pipeline_work){
   const workspace=RunTeamsSourcePipelines.taskWorkspace();
   if(workspace?.data?.runtime?.status!=='running'||workspace.controlPending||workspace.controlBusy||workspace.recovering||workspace.errorKey)return '';
  }
  return work.task_control_action;
 }
 async function controlTask(action){
  const selection=S.sel,work=selection?.workflow;
  if(!work||taskAction(selection)!==action)return;
  const frozen=work.snapshot_json,workspace=frozen.pipeline_work?RunTeamsSourcePipelines.taskWorkspace():null;
  const current=()=>S.sel===selection&&(workspace?RunTeamsSourcePipelines.taskWorkspace()===workspace:independentTaskCurrent(selection));
  if(!current())return;
  selection.taskControlPending=action==='pause'?'pausing':'resuming';render();
  try{
   const result=await api(`/api/device/work/workflows/${Number(work.id)}/${action}`,'POST',{
    reference:frozen.pipeline_work?.reference||frozen.employee_reference,visit:frozen.pipeline_visit??null,
    attempt:frozen.employee_run_id??null,revision:frozen.task_control_revision??null});
   if(!result||result.error)throw Error(result?.error||RunTeamsLocale.t('workflowDetail.controlFailed'));
  }catch(error){if(current())toast(error.message,'err');}
  finally{
   if(current()){
    if(workspace)await RunTeamsSourcePipelines.refreshOpenWork(workspace,selection,{force:true});
    else await refreshEmployeeTask(selection);
   }
   delete selection.taskControlPending;
   if(current())render();
  }
 }
 function taskControlMarkup(selection,titleAction,{shortLabel=false}={}){
  const action=titleAction===undefined?taskAction(selection):titleAction?.action,resume=action==='resume';
  if(!action)return '';
  const command=titleAction?.command||`RunTeamsWorkRecords.controlTask('${action}')`;
  const actionCopy={key:resume?'workflowDetail.resumeAction':'workflowDetail.pause',label:resume?'继续':'暂停'};
  const detail=titleAction?.copy,copy=shortLabel?actionCopy:detail||actionCopy;
  return taskButton(command,{copy:[copy.key,copy.label],icon:resume?'play':'pause',primary:resume,
   attributes:titleAction?.attributes,disabled:titleAction?.disabled,hint:shortLabel?detail:undefined});
 }
 function taskDetail(selection){
  const view=selection.type==='source-pipeline'?RunTeamsSourcePipelinePanels.taskView(selection):employeeTaskView(selection);
  const {title,titleKey,actions='',sections,inputId='',retry}=view;
  const loading=selection.loading;
  const description=loading?'':taskDescriptionMarkup(selection.workflow,title);
  const placeholder=loading?`<div class="detail-drawer-identity-details route-sk-task-description" aria-hidden="true">${RunTeamsSkeletons.shapes.line('copy').repeat(2)}${RunTeamsSkeletons.shapes.line('short')}</div>`:'';
  const heading=RunTeamsEmployeeDrawerHeader.identity({title,titleKey,avatar:'',
   namePlaceholder:loading?RunTeamsSkeletons.shapes.line('name'):'',
   descriptionDetails:description+placeholder});
  const failure=!loading&&selection.error?RunTeamsLoadFailure.markup({variant:selection.workflow?'local':'section',
   ...(selection.accessDenied?{title:'当前工作区无法查看此任务',titleKey:'pipelineWork.accessDenied',
    label:'返回',labelKey:'documentReader.backToSource',retry:'closeDetailWorkspace()',directRetry:true,buttonIcon:ICON('back')}:
    {title:'无法读取任务',titleKey:'pipelineWork.failed',labelKey:'employeeHistory.retry',busyLabelKey:'pipelineWork.loading',retry})}):'';
  const body=loading?RunTeamsSkeletons.region('task-detail',undefined,'pipelineWork.loading'):
   failure+(sections?taskDetailContent(selection,sections):'');
  const previous=inputId&&document.getElementById(inputId),focused=previous&&document.activeElement===previous;
  const caret=focused?[previous.selectionStart,previous.selectionEnd]:null;
  requestAnimationFrame(()=>{
   if(S.sel!==selection)return;
   const node=document.querySelector('.unified-task-detail-drawer > .right-detail-body');
   if(node&&selection.workScroll!=null)node.scrollTop=selection.workScroll;
   observeTaskFileMedia(node,selection);
   const input=inputId&&document.getElementById(inputId);
   if(focused&&input&&!input.disabled){input.focus({preventScroll:true});if(caret)input.setSelectionRange(...caret);}
  });
  return taskFrame({heading,actions,back:RunTeamsAssetOverview.backMarkup(selection)||taskBackMarkup(selection),body,
   workflowId:Number(selection.workflow?.id||selection.workflowId||selection.id)});
 }
 // The drawer every task detail shares: pipeline tasks, employee tasks and team tasks.
 function taskFrame({heading,actions='',back='',body,workflowId}){
  return detailDrawerShell({className:'source-pipeline-drawer node-detail-drawer source-pipeline-work-drawer unified-task-detail-drawer',
   header:detailDrawerHeader(heading,'node-detail-head',actions,back),body,bodyClass:'employee-configuration-body source-pipeline-work-body',
   attrs:`aria-label="任务详情" data-app-i18n-aria-label="pipelineWork.details" data-source-workflow-id="${Number(workflowId)}"`});
 }
 function taskDetailContent(selection,{progress,history=null,shownOutcome,settings=''}){
  const executions=history?executionSectionMarkup(selection.workflow,history,shownOutcome):'';
  const order=history?.length?executions+settings:settings+executions;
  return `<div class="source-work-content settings-section-stack">${taskProgressMarkup(selection.workflow,progress)}${taskDeliveriesMarkup(selection,true)}${order}</div>`;
 }
 function rowMarkup({key,title,summary,state,stateCopy,updated_at,created_at,report_document,icon,role,executionRole,returnTo,previousTime},action,attributes=''){
  const value=String(summary||'');
  const literal=state==='failed'||report_document||role!==undefined;
  let plain=(literal||!value?value:renderMarkdown(value,{plainText:true})).replace(/\s+/g,' ').trim();
  const name=title||text('untitled','未命名工作');
  if(plain===name)plain='';
  else if(name&&plain.startsWith(name)&&/^[：:。.!！]/u.test(plain.slice(name.length)))plain=plain.slice(name.length+1).trim();
  const badge=role===undefined?stateMarkup(state,returnTo,{copyOverride:stateCopy}):'';
  const description=plain?`<span class="result-delivery-conclusion"${icon||role!==undefined||executionRole!==undefined?` title="${esc(plain)}"`:''}>${esc(plain)}</span>`:'';
  const titleMarkup=`<b title="${esc(name)}">${esc(name)}</b>`;
  const headingRole=executionRole??role;
  if(headingRole){
   const roleMarkup=`<span class="work-record-state work-record-role" title="${esc(headingRole)}">${esc(headingRole)}</span>`;
   const line=icon||description?`<span class="result-delivery-line">${icon?ICON(icon):''}${description}</span>`:'';
   const meta=`<span class="work-record-meta-line">${roleMarkup}${badge}</span>`;
   return `<div class="result-delivery" role="listitem"><button class="result-delivery-summary" type="button" data-result-key="${esc(key)}" ${attributes} onclick="${action}"><span class="result-delivery-title">${titleMarkup}${timeMarkup(updated_at||created_at,false,previousTime)}</span>${line}${meta}</button></div>`;
  }
  return `<div class="result-delivery" role="listitem"><button class="result-delivery-summary" type="button" data-result-key="${esc(key)}" ${attributes} onclick="${action}"><span class="result-delivery-title">${titleMarkup}${timeMarkup(updated_at||created_at,false,previousTime)}</span><span class="result-delivery-line">${icon?ICON(icon):''}${description}${badge}</span></button></div>`;
 }
 function taskFileRows(work){
  if(work.task_delivery)return work.task_delivery.files;
  const frozen=work.snapshot_json||{},wait=frozen.pipeline_waiting;
  const accepted=Array.isArray(frozen.pipeline_lineage)?new Set(frozen.pipeline_lineage.map(Number)):null;
  if(accepted&&['needs_human','blocked'].includes(work.state)&&wait?.kind==='result'&&wait.position_key===work.cursor_key)
   accepted.add(Number(wait.source_run_id));
  const files=taskDeliveries(work).files.filter(file=>{
   const purpose=file.purpose||file.meta_json?.purpose;
   const producer=Number(file.employee_run_id||file.meta_json?.work_report?.employee_run_id);
   return purpose!=='document'&&purpose!=='evidence'&&Number(file.id)>0&&(!accepted||!producer||accepted.has(producer));
  });
  return [...(work.delivery_files||[]),...files];
 }
 function isTaskDocument(file){return (file.purpose||file.meta_json?.purpose)==='document';}
 function taskDeliveryItems(selection){
  const work=selection.workflow,files=[...taskFileRows(work)];
  if(selection.type==='source-pipeline'){
   const report=RunTeamsSourcePipelinePanels.taskReportDelivery(selection,files.length>0);
   if(report)files.push(report);
  }else files.push(...taskDeliveries(work).files.filter(isTaskDocument));
  const fallback=window.RunTeamsLocale?.t('pipelineWork.deliveryUntitled',{},'未命名交付物')||'未命名交付物';
  return files.map(file=>({...file,name:file.name||file.filename||fallback}));
 }
 function reviewFiles(work){
  if(!['blocked','needs_human','needs_approval'].includes(work.state))return [];
  const fallback=window.RunTeamsLocale?.t('workRecordDetail.untitledFile',{},'未命名文件')||'未命名文件';
  return (work.review_materials||[]).map(file=>({...file,name:file.name||file.filename||fallback}));
 }
 function reviewMaterialsMarkup(work){
  const files=reviewFiles(work);
  if(!files.length)return '';
  const row=file=>{
   const doc=isTaskDocument(file),kind=resultEvidencePreviewKind(file);
   const type=doc?'pipelineWork.deliveryReport':'fileBrowser.kind.'+(kind==='unsupported'?'binary':kind);
   const label=window.RunTeamsLocale?.t(type,{},doc?'任务报告':'文件')||(doc?'任务报告':'文件');
   return deliveryFileRowMarkup({name:file.name,key:'review-'+file.id,icon:resultEvidenceIcon(file),style:doc?'document':'media',
    attributes:`data-review-file="${esc(file.id)}" aria-haspopup="dialog"`,action:'RunTeamsWorkRecords.openTaskFile(this)',
    metadata:`<small data-app-i18n="${type}">${esc(label)}</small>`});
  };
  const more=files.length>4?`<details><summary data-app-i18n="pipelineWork.moreMaterials" data-app-i18n-vars="${esc(JSON.stringify({count:files.length-3}))}">其余 ${files.length-3} 项材料</summary><div class="work-deliverable-list" role="list">${files.slice(3).map(row).join('')}</div></details>`:'';
  return `<section class="work-review-materials" aria-labelledby="review_materials_title">
   <strong id="review_materials_title" data-app-i18n="pipelineWork.reviewMaterials">相关材料</strong>
   <div class="work-deliverable-list" role="list">${(more?files.slice(0,3):files).map(row).join('')}</div>${more}</section>`;
 }
 function taskDeliveriesMarkup(selection,expanded){
  const missing=selection.workflow.task_delivery?.missing_external||[];
  const reviewIds=new Set(reviewFiles(selection.workflow).map(file=>file.id));
  const rows=taskDeliveryItems(selection).filter(file=>!reviewIds.has(file.id)).map(file=>isTaskDocument(file)?taskDocumentRowMarkup(file):taskFileRowMarkup(file)).join('')+
   missing.filter(file=>!file.linked).map(file=>deliveryFileRowMarkup({name:file.title,key:'delivery-missing-'+file.key,icon:'file',
    attributes:`data-external-key="${esc(file.key)}"`,action:"RunTeamsWorkRecords.externalTaskAction(this,'locate')",
    metadata:'<small data-app-i18n="pipelineWork.deliveryAttach">登记正式文件</small>'})).join('');
  const notice=missing.length?'<p class="work-delivery-file-notice" data-app-i18n="pipelineWork.deliveryIncomplete">正式文件尚未齐全或无法打开。</p>':'';
  const {title,listAttrs}=sectionCopy('deliveries');
  return rows?taskSection(selection,'deliveries',title,`${notice}<div class="work-deliverable-list" role="list" ${listAttrs}>${rows}</div>`,expanded||missing.length>0):'';
 }
 function taskFileDuration(duration){
  if(!Number.isFinite(duration)||duration<=0)return '';
  const rounded=Math.round(duration*10)/10;
  if(rounded<60){
   const locale=window.RunTeamsLocale;
   const seconds=locale?.formatNumber(rounded,{maximumFractionDigits:1})??String(rounded);
   return locale?.t('pipelineWork.deliveryDuration',{seconds},seconds+' 秒')??seconds+' 秒';
  }
  const seconds=Math.round(duration),minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60);
  const pad=value=>String(value).padStart(2,'0');
  return (hours?hours+':'+pad(minutes%60):minutes)+':'+pad(seconds%60);
 }
 function taskFileMetadata(file,{duration,width,height}={}){
  const extension=/\.([a-z0-9]{1,10})$/i.exec(file.filename||file.name||'')?.[1]?.toUpperCase();
  const size=Number(file.size||file.meta_json?.size);
  return [extension,taskFileDuration(duration),width>0&&height>0?`${width} × ${height}`:'',size>0?formatFileSize(size):''].filter(Boolean);
 }
 function taskFileMetadataMarkup(values){
  return values.map(value=>`<span>${esc(value)}</span>`).join(' ');
 }
 function deliveryFileRowMarkup({name,key,icon,style='',action,attributes='',metadata='',more='',thumbnail=false}){
  const documentOnly=style==='document'&&!more;
  return `<div class="work-delivery-file-row${style?' is-'+style:''}" role="listitem">
    <button type="button" class="work-deliverable work-delivery-file${documentOnly?' work-delivery-document':''}" data-result-key="${esc(key)}" ${attributes} onclick="${action}">
      <span class="work-delivery-file-icon" aria-hidden="true">${ICON(icon)}${thumbnail?'<img alt="" hidden>':''}</span>
      <span class="work-delivery-file-copy"><b class="work-deliverable-title" title="${esc(name)}">${esc(name)}</b>${metadata}</span>
    </button>${more}
  </div>`;
 }
 function deliveryMoreMarkup(key,name,action){
  return `<button type="button" class="work-delivery-more" data-menu-trigger="quiet" aria-haspopup="menu" aria-expanded="false" aria-label="${esc('更多操作：'+name)}" data-app-i18n-aria-label="pipelineWork.deliveryMore" data-app-i18n-vars="${esc(JSON.stringify({name}))}" data-delivery-file="${esc(key)}" onclick="${action}">${ICON('more')}</button>`;
 }
 function taskDocumentRowMarkup(file,overviewKey){
  const {id,name}=file,report=file.taskReport||file.meta_json?.work_report?.schema==='runteams.work-report/v1';
  const labelKey=report?'pipelineWork.deliveryReport':'fileBrowser.kind.rich';
  const label=window.RunTeamsLocale?.t(labelKey,{},report?'任务报告':'文档')??(report?'任务报告':'文档');
  const metadata=`<small data-app-i18n="${labelKey}">${esc(label)}</small>`;
  return deliveryFileRowMarkup({name,key:overviewKey||'delivery-'+id,icon:'doc',style:'document',metadata,
   attributes:overviewKey?'aria-haspopup="dialog"':`data-delivery-file="${esc(id)}" aria-haspopup="dialog"`,
   action:overviewKey?'RunTeamsAssetOverview.openDelivery(this.dataset.resultKey,this)':'RunTeamsWorkRecords.openTaskFile(this)',
   more:overviewKey?deliveryMoreMarkup(overviewKey,name,'RunTeamsAssetOverview.deliveryMenu(this)'):
    deliveryMoreMarkup(id,name,'RunTeamsWorkRecords.taskFileMenu(this)')});
 }
 function fileDeliveryRowMarkup(file,{task=false,key,action,more}){
  const {name}=file;
  const icon=resultEvidenceIcon(file),media=['audio','video','image'].includes(icon);
  const preview=task?resultEvidencePreviewKind(file):'',thumbnail=preview==='video'||preview==='image';
  const readMedia=thumbnail||preview==='audio',metadata=taskFileMetadata(file);
  return deliveryFileRowMarkup({name,key,icon,style:media?'media':'',thumbnail,action,more,
   attributes:`aria-haspopup="dialog"${task?` data-delivery-file="${esc(file.id)}"`:''}${readMedia?` data-delivery-media="${preview}"`:''}`,
   metadata:metadata.length||readMedia?`<small title="${esc(metadata.join(' '))}"${metadata.length?'':' hidden'}>${taskFileMetadataMarkup(metadata)}</small>`:'',
  });
 }
 function taskFileRowMarkup(file){
  if(file.external){
   const key=esc(file.key),id=esc(file.id),metadata=file.available?`<small>${taskFileMetadataMarkup(taskFileMetadata(file))}</small>`:
    '<small data-app-i18n="pipelineWork.deliveryMissing">文件不可用，重新定位</small>';
   const preview=canPreviewExternalDelivery(file);
   const download=file.available?`<button type="button" class="work-delivery-more" data-external-key="${key}" aria-label="下载" data-app-i18n-aria-label="documentReader.download" onclick="RunTeamsWorkRecords.externalTaskAction(this,'download')">${ICON('download')}</button>`:'';
   const more=deliveryMoreMarkup(file.id,file.name,'RunTeamsWorkRecords.taskFileMenu(this)');
   return deliveryFileRowMarkup({name:file.name,key:'delivery-'+id,icon:resultEvidenceIcon(file),style:'external',metadata,
    attributes:preview?`data-delivery-file="${id}" aria-haspopup="dialog"`:`data-external-key="${key}"`,
    action:preview?'RunTeamsWorkRecords.openTaskFile(this)':`RunTeamsWorkRecords.externalTaskAction(this,'${file.available?'open':'locate'}')`,
    more:`<div class="work-delivery-actions">${download}${more}</div>`});
  }
  return fileDeliveryRowMarkup(file,{task:true,key:'delivery-'+file.id,action:'RunTeamsWorkRecords.openTaskFile(this)',
   more:deliveryMoreMarkup(file.id,file.name,'RunTeamsWorkRecords.taskFileMenu(this)')});
 }
 function overviewDeliveryRowMarkup(file,key){
  if(isTaskDocument(file))return taskDocumentRowMarkup(file,key);
  if(file.external)return deliveryFileRowMarkup({name:file.name,key,icon:resultEvidenceIcon(file),style:'external',
   attributes:canPreviewExternalDelivery(file)?'aria-haspopup="dialog"':'',
   action:'RunTeamsAssetOverview.openDelivery(this.dataset.resultKey,this)',
   metadata:file.available?`<small>${taskFileMetadataMarkup(taskFileMetadata(file))}</small>`:
    '<small data-app-i18n="pipelineWork.deliveryMissing">文件不可用，重新定位</small>',
   more:deliveryMoreMarkup(key,file.name,'RunTeamsAssetOverview.deliveryMenu(this)')});
  return fileDeliveryRowMarkup(file,{key,action:'RunTeamsAssetOverview.openDelivery(this.dataset.resultKey,this)',
   more:deliveryMoreMarkup(key,file.name,'RunTeamsAssetOverview.deliveryMenu(this)')});
 }
 function drawTaskFileThumbnail(media,width,height){
  const canvas=document.createElement('canvas');
  canvas.width=132;canvas.height=102;
  const context=canvas.getContext('2d');
  if(!context||!width||!height)return '';
  const scale=Math.max(canvas.width/width,canvas.height/height);
  const cropWidth=canvas.width/scale,cropHeight=canvas.height/scale;
  try{
   context.drawImage(media,(width-cropWidth)/2,(height-cropHeight)/2,cropWidth,cropHeight,0,0,canvas.width,canvas.height);
   return canvas.toDataURL('image/webp',0.8);
  }catch{return '';}
 }
 async function readTaskFileMedia(file,kind){
  if(kind==='image'){
   const path=file.asset_id?`/api/device/work/documents/${Number(file.document_id)}/assets/${encodeURIComponent(file.asset_id)}/thumbnail`:
    deviceWorkPath(`/api/core/artifacts/${Number(file.id)}/thumbnail`);
   const details=await api(path,'GET');
   return /^data:image\/webp;base64,[A-Za-z0-9+/=]+$/.test(details?.thumbnail)?details:null;
  }
  const url=file.asset_id?(await readResultEvidenceAttachment(file)).data:
   deviceWorkPath(`/api/core/artifacts/${Number(file.id)}/content`);
  const media=document.createElement(kind);
  let timeout;
  try{
   await new Promise(resolve=>{
    timeout=setTimeout(resolve,8000);
    media[kind==='video'?'onloadeddata':'onloadedmetadata']=resolve;
    media.onerror=resolve;
    media.preload=kind==='video'?'auto':'metadata';media.muted=true;media.src=url;
   });
   const {duration,videoWidth:width,videoHeight:height}=media;
   return {duration,width,height,thumbnail:kind==='video'&&media.readyState>=2?drawTaskFileThumbnail(media,width,height):''};
  }finally{
   clearTimeout(timeout);
   media.onloadeddata=media.onloadedmetadata=media.onerror=null;
   media.removeAttribute('src');
   media.load();
  }
 }
 function pumpImageReads(){
  while(activeImageReads<3&&imageReads.length){
   const next=imageReads.shift();
   activeImageReads++;
   void next().finally(()=>{activeImageReads--;pumpImageReads();});
  }
 }
 function queueTaskFileMedia(kind,read){
  if(kind==='image')return new Promise(resolve=>{
   imageReads.push(async()=>resolve(await read().catch(()=>null)));
   pumpImageReads();
  });
  const load=deliveryMediaQueue.then(read).catch(()=>null);
  deliveryMediaQueue=load;
  return load;
 }
 function observeTaskFileMedia(drawer,selection){
  deliveryMediaObserver?.disconnect();
  const rows=drawer?.querySelectorAll('[data-delivery-media]');
  if(!rows?.length||!selection.workflow||!window.IntersectionObserver)return;
  const scope=resultEvidenceScope(),current=()=>S.sel===selection&&resultEvidenceScope()===scope;
  let cache=deliveryMediaCache.get(selection);
  if(cache?.scope!==scope){cache={scope,files:new Map()};deliveryMediaCache.set(selection,cache);}
  const files=new Map(taskFileRows(selection.workflow).map(file=>[String(file.id),file]));
  deliveryMediaObserver=new IntersectionObserver((entries,observer)=>{
   for(const {target,isIntersecting} of entries){
    if(!target.isConnected){observer.unobserve(target);continue;}
    if(!isIntersecting||!current())continue;
    observer.unobserve(target);
    const key=target.dataset.deliveryFile,file=files.get(key);
    if(!file)continue;
    if(!cache.files.has(key)){
     const kind=target.dataset.deliveryMedia;
     const read=async()=>current()?readTaskFileMedia(file,kind):null;
     const load=queueTaskFileMedia(kind,read).then(details=>{
      if(!details)cache.files.delete(key);
      return details;
     });
     cache.files.set(key,load);
    }
    cache.files.get(key).then(details=>{
     if(!details||!target.isConnected||!current()||target.dataset.deliveryFile!==key)return;
     const copy=target.querySelector('small'),metadata=taskFileMetadata(file,details);
     if(copy&&metadata.length){copy.title=metadata.join(' ');copy.innerHTML=taskFileMetadataMarkup(metadata);copy.hidden=false;}
     const thumbnail=target.querySelector('img');
     if(!thumbnail||!details.thumbnail)return;
     thumbnail.src=details.thumbnail;thumbnail.hidden=false;
     thumbnail.parentElement.classList.add('has-thumbnail');
    });
   }
  },{root:drawer});
  rows.forEach(row=>deliveryMediaObserver.observe(row));
 }
 function taskFileSelection(button){
  const selection=S.sel,work=selection?.workflow;
  const isCurrent=()=>S.sel===selection&&(selection.employeeTask&&independentTaskCurrent(selection)||selection.type==='source-pipeline'&&selection.id==='work');
  if(!work||!button.isConnected||!isCurrent())return null;
  const review=button.dataset.reviewFile;
  const files=review?reviewFiles(work):taskDeliveryItems(selection);
  const file=files.find(item=>String(item.id)===(review||button.dataset.deliveryFile));
  return file?{isCurrent,files,file}:null;
 }
 function openTaskFile(button){
  const entry=taskFileSelection(button);
  if(!entry)return;
  const workspace=entry.files.some(file=>file.external)?RunTeamsSourcePipelines.taskWorkspace():null;
  const files=entry.files.filter(file=>!file.external||workspace&&canPreviewExternalDelivery(file)).map(file=>file.external?
   externalDeliveryPreview(file,workspace.reference,Number(S.sel.workflow.id)):file);
  openResultEvidenceFile(entry.file.id,files,{trigger:button,isCurrent:entry.isCurrent});
 }
 function canPreviewExternalDelivery(file){
  return file.available&&['table','html'].includes(resultEvidencePreviewKind(file));
 }
 function externalDeliveryPreview(file,reference,workflowId){
  const selection=S.sel;
  const request=action=>RunTeamsSourcePipelines.request('external-delivery',{
   reference,workflow_id:workflowId,delivery_key:file.key,action,
  },{retryOnDisconnect:false});
  return {...file,readExternalPreview:()=>request('preview'),downloadExternal:()=>request('download'),
   async locateExternal(){
    const result=await request('locate');
    if(result?.cancelled)return false;
    if(!result?.ok)throw Error(result?.error);
    if(S.sel===selection){
     window.RunTeamsAssetOverview?.invalidateDeliveries();
     if(selection?.type==='source-pipeline'&&selection.id==='work')void refreshTaskDeliveries(selection);
     else render();
    }
    return true;
   }};
 }
 function taskFileMenu(button){
  const entry=taskFileSelection(button);
  if(!entry)return;
  const selection=S.sel;
  if(entry.file.external){
   const key=entry.file.key;
   deliveryMenu(button,entry.file.available?()=>externalTaskAction(button,'reveal',key):null,'.unified-task-detail-drawer > .right-detail-body',
    null,!entry.file.available?()=>externalTaskAction(button,'locate',key):null,
    ()=>externalTaskAction(button,'trash',key));
   return;
  }
  deliveryMenu(button,()=>revealDelivery(entry.file,entry.isCurrent),'.unified-task-detail-drawer > .right-detail-body',
   ()=>trashDelivery(entry.file,entry.isCurrent,()=>refreshTaskDeliveries(selection),Number(selection.workflow.id)));
 }
 async function externalTaskAction(button,action,key=button.dataset.externalKey){
  const selection=S.sel,workspace=RunTeamsSourcePipelines.taskWorkspace();
  if(!workspace||selection?.id!=='work'||!selection.workflow||!key||button.disabled)return;
  button.disabled=true;
  try{
   const result=await RunTeamsSourcePipelines.request('external-delivery',{
    reference:workspace.reference,workflow_id:Number(selection.workflow.id),delivery_key:key,action,
   },{retryOnDisconnect:false});
   if(S.sel!==selection||result?.cancelled)return;
   if(!result?.ok)throw Error(result?.error);
   if(action==='locate'||action==='trash'){window.RunTeamsAssetOverview?.invalidateDeliveries();await refreshTaskDeliveries(selection);}
  }catch(error){
   if(S.sel===selection){
    toast(error.message||RunTeamsLocale.t('pipelineWork.deliveryActionFailed'),'err');
    await refreshTaskDeliveries(selection);
   }
  }finally{if(button.isConnected)button.disabled=false;}
 }
 async function revealDelivery(file,isCurrent){
  if(!isCurrent())return;
  try{
   const id=file.asset_id?Number(file.document_id):file.resolveDocumentId?await file.resolveDocumentId():Number(file.id);
   if(!isCurrent()||!Number.isSafeInteger(id)||id<=0)return;
   const resource=file.asset_id?`documents/${id}/assets/${encodeURIComponent(file.asset_id)}`:`artifacts/${id}`;
   const response=await api(`/api/device/work/${resource}/reveal`,'POST',{});
   if(!response?.ok)throw Error(response?.error);
  }catch(error){if(isCurrent())toast(error.message||RunTeamsLocale.t('pipelineWork.deliveryActionFailed'),'err');}
 }
 function refreshTaskDeliveries(selection){
  if(selection?.employeeTask)return refreshEmployeeTask(selection,{force:true});
  if(selection?.type!=='source-pipeline'||selection.id!=='work')return;
  const workspace=RunTeamsSourcePipelines.taskWorkspace();
  if(workspace)return RunTeamsSourcePipelines.refreshOpenWork(workspace,selection,{force:true});
 }
 function deliveryMenu(button,reveal,dismissOnScroll,trash,locate,unlink){
  openMenu(button,[...(reveal?[{label:'在 Finder 中显示',labelKey:'pipelineWork.deliveryReveal',fn:reveal}]:[]),
   ...(locate?[{label:'重新定位',labelKey:'pipelineWork.deliveryRelocate',fn:locate}]:[]),
   ...(unlink?[{label:'移除引用',labelKey:'pipelineWork.deliveryUnlink',fn:unlink}]:[]),
   ...(trash?[{label:'移到垃圾箱',labelKey:'documentList.trash',fn:trash}]:[])],
   {variant:'deliveryAction',align:'right',keyboardReturn:()=>button,dismissOnScroll});
 }
 async function trashDelivery(file,isCurrent,refresh,workflowId){
  if(!isCurrent())return;
  try{
   let result;
   if(file.asset_id){
    result=await api(`/api/device/work/workflows/${workflowId}/delivery-attachments/trash`,'POST',{key:file.id});
   }else{
    const id=file.resolveDocumentId?await file.resolveDocumentId():Number(file.id);
    if(!isCurrent())return;
    if(!Number.isSafeInteger(id)||id<=0)throw Error();
    result=await api(`/api/device/work/artifacts/${id}/trash`,'POST',{});
   }
   if(!result?.ok)throw Error(result?.error);
   window.RunTeamsAssetOverview?.invalidateDeliveries();
   if(!isCurrent())return;
   toast('已移到垃圾箱。30 天内可以恢复。','ok','documentList.trashed');
   await refresh();
  }catch(error){
   if(isCurrent())toast(error.message||RunTeamsLocale.t('documentList.trashFailed'),'err');
  }
 }
 function taskRowMarkup(result){
  const output=result.outputs?.[0],run=result.contributions?.find(item=>Number(item.id)===Number(output?.run_id));
  const ref=output?.kind==='reference'?result.references?.find(item=>item.key===output.key):null;
  const document=output?.kind==='document'?run?.artifacts?.find(item=>Number(item.id)===Number(output.id)):null;
  const title=result.execution_title||result.title;
  const summary=result.summary||ref?.summary||document?.name||'';
  return rowMarkup({...result,title,summary},'openResultDelivery(this.dataset.resultKey)');
 }
 const selectedResult=selection=>(selection?.data?.results||[]).find(row=>row.key===selection.resultKey);
 const workflowId=selection=>Number(selection?.workflow?.id||selectedResult(selection)?.workflow_id)||0;
 const referenceKey=reference=>reference?RunTeamsSourcePipelines.referenceKey(reference):'';
 const pipelineCurrent=reference=>!!referenceKey(reference)&&referenceKey(reference)===referenceKey(RunTeamsSourcePipelines.taskWorkspace()?.reference);
 function employeeTaskRecord(result,selection){
  return selection?.type==='core-results'&&!selection.attemptContext&&
   !!(selection.scope?.employee_reference||selection.scope?.employee_id)&&
   !!(referenceKey(result?.pipeline_reference)||result?.task_kind==='employee')&&Number.isSafeInteger(Number(result.workflow_id))&&Number(result.workflow_id)>0&&
   (['ready','running','needs_human','needs_approval','blocked','failed','interrupted','paused','completed','canceled','cancelled'].includes(result.state)||
    result.state!=='recorded'&&taskStateUnknown(result.state));
 }
 function openEmployeeTask(key){
  const owner=S.sel,result=selectedResult({...owner,resultKey:key});
  if(!employeeTaskRecord(result,owner))return;
  position(owner);capture();
  const url=new URL(contextResultsRoute(owner.scope),location.href);
  const back={selection:owner,reference:result.pipeline_reference,employeeRecords:true,
   account:workspaceAccountCacheToken(),url:url.pathname+url.search+url.hash};
  owner.resultKey='';
  url.searchParams.set('delivery',key);
  const opening=result.pipeline_reference?
   RunTeamsSourcePipelines.openEmployeeTask(result.pipeline_reference,Number(result.workflow_id),{title:result.title,returnToRecords:back}):
   openIndependentTask(Number(result.workflow_id),{title:result.title,returnTo:owner,summary:result.summary});
  setAppUrl(url.pathname+url.search+url.hash,true);
  return opening;
 }
 const independentTaskScope=()=>JSON.stringify([workspaceAccountCacheToken(),_workspaceBusinessGeneration,workspaceDeviceStorageScope()]);
 const independentTaskCurrent=selection=>S.sel===selection&&selection.taskScope===independentTaskScope();
 function openIndependentTask(id,{title,returnTo,summary}={}){
  const selection={type:'core-workflow',id,employeeTask:true,loading:true,recordTitle:title,recordSummary:summary,
   taskScope:independentTaskScope(),...(returnTo?{returnTo}:{})};
  selectDetailWorkspace(selection);render();
  return refreshEmployeeTask(selection,{silent:false});
 }
 async function refreshEmployeeTask(selection=S.sel,{silent=true,force=false}={}){
  if(!selection?.employeeTask||!independentTaskCurrent(selection))return;
  if(selection.readingTask){
   if(!force)return selection.readingTask;
   await selection.readingTask;
   return refreshEmployeeTask(selection,{silent,force});
  }
  if(!silent||!selection.workflow){selection.loading=true;selection.error='';render();}
  const read=selection.readingTask=readEmployeeTask(selection);
  try{await read;}finally{if(selection.readingTask===read)delete selection.readingTask;}
 }
 async function readEmployeeTask(selection){
  try{
   const work=await api(`/api/core/workflows/${Number(selection.id)}`);
   if(!independentTaskCurrent(selection))return;
   if(work?.error)throw Error(work.error);
   if(Number(work?.id)!==Number(selection.id)||work.snapshot_json?.schema!=='runteams.employee-chat-work/v1'||work.snapshot_json.pipeline_work)
    throw Error(text('executionUnavailable','执行记录归属未能确认。'));
   const changed=JSON.stringify(selection.workflow)!==JSON.stringify(work)||!!selection.error||selection.loading;
   selection.workflow=work;selection.loading=false;selection.error='';
   if(changed)render();
  }catch(error){if(independentTaskCurrent(selection)){selection.loading=false;selection.error=error.message;render();}}
 }
 function continueEmployeeTask(){
  const selection=S.sel,work=selection?.workflow;
  if(!selection?.employeeTask||!independentTaskCurrent(selection)||selection.error||!taskWaitingForHelp(work?.state)||
     work.execution_blocked_by_restore||taskPhase(selection,work))return;
  const chat=Number(work.snapshot_json.work_chat_id||work.snapshot_json.source?.chat_id);
  if(!Number.isSafeInteger(chat)||chat<=0)return;
  closeDetailWorkspace();
  return openRailConversationSession(chat,{forceWorkspace:true,replace:true,device:true});
 }
 function taskExecutionDescription(work,summary,run){
  if(!summary)return '';
  const label=run&&(run.failure_reason||(!run.output_json?.schema&&['failed','interrupted','needs_human'].includes(run.state)))?
   systemFailureText(summary,run.failure_code||run.output_json?.code):summary;
  const content=work.state==='failed'?failureReasonMarkup(label):prose(label);
  const id=Number(run?.id);
  if(!Number.isSafeInteger(id)||id<=0)return content;
  return `<div class="source-work-execution-description" onclick="RunTeamsWorkRecords.openAttemptFromDescription(event)">
  <button type="button" class="sr-only" data-attempt-focus="current-${id}" onclick="RunTeamsWorkRecords.openAttempt(${id})"><span data-app-i18n="pipelineWork.viewExecution">查看执行</span></button>${content}</div>`;
 }
 function taskHistory(runs,currentExecution){
  if(!currentExecution)return runs;
  const history=runs.filter(run=>run!==currentExecution);
  return history.length?history:null;
 }
 function taskExecutionOutcome(work){
  if(work.state!=='completed')return null;
  return work.employee_runs?.find(run=>run.state==='completed'&&executionSummary(run))||null;
 }
 function employeeTaskView(selection){
  selection.employeeTask=true;selection.taskScope??=independentTaskScope();
  const work=selection.workflow,title=work?.task?.title||selection.recordTitle||(selection.loading?'':text('untitled','未命名工作'));
  const view={title,retry:'RunTeamsWorkRecords.refreshEmployeeTask()'};
  if(selection.loading||!work)return view;
  const runs=(work.employee_runs||[]).slice().sort((a,b)=>Number(b.id)-Number(a.id)),latest=runs[0];
  const needsRecovery=taskRepairNeeded(work);
  const active=work.state==='running'?currentExecutionOutsideHistory(work):null;
  const outcome=taskExecutionOutcome({...work,employee_runs:runs});
  const summary=active?executionSummary(active):outcome?executionSummary(outcome):
   taskWaitingForHelp(work.state)?failureReason(latest)||selection.recordSummary||'':'';
  const summaryRun=active||outcome||(summary?latest:null);
  const phase=taskPhase(selection,work);
  const canAct=!selection.error&&!work.execution_blocked_by_restore&&!phase;
  const chat=Number(work.snapshot_json.work_chat_id||work.snapshot_json.source?.chat_id);
  const workConversation={key:'workflowDetail.openWorkConversation',label:'打开工作对话'};
  const chatAction=taskWaitingForHelp(work.state)&&Number.isSafeInteger(chat)&&chat>0?taskButton('RunTeamsWorkRecords.continueEmployeeTask()',{
   copy:[workConversation.key,workConversation.label],icon:'chat',
  }):'';
  const actions=!selection.error&&!phase?
   (needsRecovery?(canAct&&chatAction||taskRecoveryActions()):taskControlMarkup(selection)):'';
  const notice=taskNotice(work,{phase,noNextStep:!summary&&!actions});
  const content=notice+taskExecutionDescription(work,summary,summaryRun)+(active?taskActivityMarkup(active):'');
  const progress={content,actions,status:taskStatus(work,phase)};
  const history=taskHistory(runs,summary?active:null);
  const shownOutcome=summaryRun&&summaryRun!==active?{runId:summaryRun.id,text:summary}:null;
  return {...view,sections:{progress,history,shownOutcome}};
 }
 function taskResults(workflows,reference){
  if(!Array.isArray(workflows))throw Error(text('tasksUnavailable','任务列表尚未载入，请重试。'));
  return {results:workflows.slice().reverse().map(work=>{
   if(!Number.isSafeInteger(Number(work.id))||work.pipeline_reference&&referenceKey(work.pipeline_reference)!==referenceKey(reference))throw Error(text('executionUnavailable','执行记录归属未能确认。'));
   return {key:'workflow-'+work.id,workflow_id:Number(work.id),title:work.title,execution_title:work.execution_title||'',state:work.state,objective:work.objective,summary:work.summary||'',updated_at:work.updated_at,created_at:work.created_at};
  })};
 }
 function pipelineExecutionPreview(work){
  const runs=(work.employee_runs||[]).slice().sort((a,b)=>Number(b.id)-Number(a.id));
  if(work.state==='failed'){
   const id=Number(work.snapshot_json?.employee_run_id);
   const run=id?runs.find(item=>Number(item.id)===id):runs[0];
   return run?.state==='failed'?failureReason(run):'';
  }
  return runs.filter(run=>!['failed','canceled','cancelled'].includes(run.state))
   .map(executionSummary).find(hasFailureReason)||'';
 }
 async function readPipelineRecordPreviews(selection,workspace,previews){
  if(selection.readingPipelineRecordPreviews)return;
  selection.readingPipelineRecordPreviews=true;
  const current=()=>S.sel===selection&&RunTeamsSourcePipelines.taskWorkspace()===workspace;
  const queue=previews.entries();
  async function readNext(){
   for(const [id,entry] of queue){
    if(!current())break;
    if(entry.summary!==undefined)continue;
    try{
     const {workflow,pipeline_reference:reference}=await RunTeamsSourcePipelines.request('work',{
      reference:workspace.reference,workflow_id:id,
     });
     const matches=Number(workflow?.id)===id&&workflow.state===entry.state&&referenceKey(reference)===referenceKey(workspace.reference);
     entry.summary=matches?pipelineExecutionPreview(workflow):'';
    }catch{entry.summary='';}
   }
  }
  try{
   // Read a few details in parallel without publishing partially filled rows.
   await Promise.all(Array.from({length:Math.min(4,previews.size)},readNext));
  }finally{selection.readingPipelineRecordPreviews=false;}
  if(current())render();
 }
 function activityPreviews(selection,workspace,rows){
  const previews=selection.pipelineRecordPreviews??=new Map(),eligible=new Set();
  for(const row of rows){
   if(row.state!=='failed'&&!(row.state==='paused'&&!String(row.summary||'').trim()))continue;
   const id=row.workflow_id,previous=previews.get(id);
   eligible.add(id);
   if(previous?.state===row.state&&previous.updatedAt===row.updated_at){
    if(previous.summary)row.summary=previous.summary;
   }
   else previews.set(id,{state:row.state,updatedAt:row.updated_at});
  }
  for(const id of previews.keys())if(!eligible.has(id))previews.delete(id);
  if([...previews.values()].some(entry=>entry.summary===undefined)){
   void readPipelineRecordPreviews(selection,workspace,previews);
  }
  for(const row of rows){
   if(row.state==='paused'&&String(row.summary||'').trim()){
    row.summary=text('previousProgress',`上次进展：${row.summary}`,{summary:row.summary});
   }
  }
 }
 function reportReference(report){return {id:Number(report.meta_json.revision_of||report.id),revision:Number(report.meta_json.revision||1),document_key:report.meta_json.document_key||'',name:report.name};}
 const artifactRoot=item=>Number(item.meta_json?.revision_of||item.id);
 function uniqueArtifacts(artifacts){
  const seen=new Set();
  return artifacts.slice().sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))||Number(b.id)-Number(a.id)).filter(item=>{
   const id=artifactRoot(item);
   if(!Number.isSafeInteger(id)||id<=0||seen.has(id))return false;
   seen.add(id);return true;
  });
 }
 function executionFields(run){
  const delivered=run.output_json?.output??run.output??{};
  return run.fields||(delivered&&typeof delivered==='object'&&!Array.isArray(delivered)?Object.entries(delivered).map(([key,value])=>({key,label:key,value,schema:{}})):[{key:'output',label:text('output','交付内容'),value:delivered,schema:{}}]);
 }
 function taskDeliveries(work){
  const runs=work.employee_runs||[];
  const byId=new Map(runs.map(run=>[Number(run.id),run]));
  const artifacts=uniqueArtifacts(work.artifacts||runs.flatMap(run=>run.artifacts||[]));
  const files=artifacts.flatMap(item=>{
   if(item.meta_json?.source==='pipeline_task_report')return [];
   const binding=item.meta_json?.work_report;
   if(binding?.schema==='runteams.work-report/v1'&&Number(binding.workflow_id)!==Number(work.id))return [];
   return [{...item,role:executionRole(work,byId.get(Number(binding?.employee_run_id||item.employee_run_id)))}];
  });
  return {files};
 }
 const hasFailureReason=value=>typeof value==='string'&&value.trim()&&value.trim()!=='请查看原工作对话。';
 function failureReason(run){
  const output=run?.output_json||{},issues=output.issues??run?.issues;
  return [run?.failure_reason,output.output?.reason??run?.output?.reason,...(Array.isArray(issues)?issues:[]),output.summary??run?.summary].find(hasFailureReason)||'';
 }
 const missingFailureReason=()=>window.RunTeamsLocale?.t('pipelineWork.failureUnrecorded',{},'未记录具体失败原因。')??'未记录具体失败原因。';
 // Match only known system reasons. Leave persisted data and free-form results intact.
 const systemReasons=new Map([
  ['Codex 连接暂时中断，请稍后重试。',['codexConnectionInterrupted','Codex 连接暂时中断，请稍后重试。']],
  ['智能体团队已暂停或岗位版本已更新，原工作现场不能继续执行。',['interruptedRoleVersionChanged','智能体团队已暂停，或岗位版本已更新。原执行无法恢复。']],
 ]);
 const approvalExpired=['codexApprovalExpired','Codex 运行失败。本次确认已失效。'];
 function systemFailureText(reason,code){
  const original=typeof reason==='string'?reason.trim():'';
  const expired=code==='approval_expired'||['本次确认已失效。','This approval request has expired.',
   'Codex 运行失败：本次确认已失效。','Codex run failed: This approval request has expired.'].includes(original);
  const message=expired?approvalExpired:systemReasons.get(original);
  const locale=globalThis.RunTeamsLocale;
  if(message)return locale?.t('pipelineWork.'+message[0],{},message[1])??message[1];
  const key=locale?.errorKey?.(original);
  return key?locale.t(key,{},reason):reason;
 }
 function executionSummary(run){
  const result=run.output_json;
  const systemReason=run.failure_reason||(!result?.schema&&['failed','interrupted'].includes(run.state)?failureReason(run):'');
  if(systemReason||result?.code==='approval_expired'||run.failure_code==='approval_expired')
   return systemFailureText(systemReason,run.failure_code||result?.code);
  return run.state==='failed'?failureReason(run)||missingFailureReason():result?.summary??run.summary??'';
 }
 function currentExecutionOutsideHistory(work){
  const running=work.state==='running';
  if(!running&&!['blocked','needs_human','needs_approval'].includes(work.state))return null;
  const frozen=work.snapshot_json||{},wait=frozen.pipeline_waiting,runs=work.employee_runs||[];
  if(['blocked','needs_human'].includes(work.state)&&wait?.kind==='result'&&
   wait.state===work.state&&wait.position_key===work.cursor_key&&Number(wait.source_run_id)>0){
   // The task drawer can present this result and link to the full execution from its description.
   const source=runs.find(item=>Number(item.id)===Number(wait.source_run_id)&&item.position_key===work.cursor_key);
   if(source&&[work.state,'completed'].includes(source.state))return source;
  }
  const id=Number((running?frozen.employee_run_id:wait?.source_run_id??frozen.employee_run_id)||0);
  const run=id?runs.find(item=>Number(item.id)===id):runs[0];
  if(!run||run.state!==work.state||run.position_key!==(running?work.cursor_key:wait?.position_key||work.cursor_key))return null;
  if(running)return run;
  const waitingResult=Number(wait?.source_run_id)===Number(run.id)?wait.result:null;
  const results=[run.output_json,waitingResult].filter(Boolean);
  const hasResult=results.some(result=>
   [result.summary,result.reason,result.recovery,result.output?.reason,result.output?.recovery].some(hasFailureReason)||
   [result.issues,result.work_done].some(items=>Array.isArray(items)&&items.some(hasFailureReason))||
   result.report_references?.length||result.artifacts?.length||Object.keys(result.output||{}).length);
  return hasResult||failureReason(run)||executionFields(run).length||executionArtifacts(work,run).length||
   hasFailureReason(executionFeedback(work,run)?.summary)?null:run;
 }
 function executionState(work,run){
  const id=Number(run.id),events=work.events||[],frozen=work.snapshot_json||{};
  const wait=frozen.pipeline_waiting;
  const isWaiting=wait?.kind==='result'&&wait.state==='needs_human'&&Number(wait.source_run_id)===id;
  if(isWaiting)return {state:'needs_human'};
  const requested=run.state==='needs_human'||events.some(event=>event.type==='workflow.needs_human'&&Number(event.data_json?.employee_run_id)===id);
  if(requested||run.state==='blocked'){
   // Older response receipts have no run ID. Bind them through the next visit's exact feedback and time window.
   const next=(work.employee_runs||[]).findLast(candidate=>{
    const stage=candidate.input_json?.payload?.context?.pipeline_stage;
    return Number(candidate.id)>id&&candidate.position_key===run.position_key&&Number(stage?.feedback?.employee_run_id)===id;
   });
   const stage=next?.input_json?.payload?.context?.pipeline_stage;
   const queued=!next&&Number(frozen.pipeline_feedback?.employee_run_id)===id&&work.cursor_key===run.position_key;
   const until=Date.parse(next?.created_at||(queued?work.updated_at:null));
   const since=Date.parse(run.updated_at);
   const answered=events.some(event=>{
    const data=event.data_json||{};
    if(event.type!=='workflow.human_responded'||data.position_key!==run.position_key)return false;
    if(data.source_run_id!=null)return Number(data.source_run_id)===id;
    const at=Date.parse(event.created_at);
    return !!(stage?.human_response||queued&&frozen.pipeline_response)&&since<=at&&at<=until;
   });
   if(answered)return {state:'human_handled'};
   if(requested)return {state:'human_requested'};
  }
  if(run.state==='completed'){
   const positions=run.input_json?.pipeline_work?.asset?.pipeline?.positions||frozen.pipeline_work?.asset?.pipeline?.positions||[];
   const route=events.find(event=>event.type==='workflow.routed'&&Number(event.data_json?.employee_run_id)===id&&
    event.data_json.from===run.position_key)?.data_json;
   const destination=positions.find(position=>position.key===route?.to);
   if(destination){
    if(route.when==='outcome:revise'||route.when==='revise')return {state:'returned',
     returnTo:currentPipelinePosition(work,route.to,run.input_json?.pipeline_work)||destination.name};
    return {state:'handed_off'};
   }
  }
  return {state:run.state};
 }
 function currentPipelinePosition(work,key,recorded){
  const reference=work?.snapshot_json?.pipeline_work?.reference||work?.pipeline_reference||recorded?.reference;
  const pipelines=window.RunTeamsSourcePipelines;
  const workspace=reference&&pipelines?.taskWorkspace();
  const identity=workspace&&pipelines.referenceKey(reference);
  return identity&&identity===pipelines.referenceKey(workspace.reference)
   ?workspace.data?.pipeline?.positions?.find(position=>position.key===key)?.name:'';
 }
 function executionPosition(run,work){
  const order=run.input_json,original=order?.pipeline_work;
  const recorded=original?.asset?.pipeline?.positions||[];
  const frozen=work?.snapshot_json?.pipeline_work?.asset?.pipeline?.positions||[];
  return currentPipelinePosition(work,run.position_key,original)||
   recorded.find(position=>position.key===run.position_key)?.name||
   order?.payload?.context?.pipeline_stage?.position_name||
   frozen.find(position=>position.key===run.position_key)?.name||'';
 }
 function executionRole(work,run){
  if(!run)return '';
  const pipeline=work.pipeline_reference||work.snapshot_json?.pipeline_work||run.input_json?.pipeline_work||
   run.input_json?.payload?.context?.pipeline_stage;
  return executionPosition(run,work)||(!pipeline&&run.employee_name)||'';
 }
 function overviewExecutionRole(record,reference){
  const owner={pipeline_reference:reference||record.pipeline_reference},position=record.execution_position;
  if(position?.key)return currentPipelinePosition(owner,position.key)||position.name||'';
  return executionRole(owner,record.contributions?.[0]);
 }
 function historicalOutcomeTitle(run){
  const result=run.output_json;
  if(result?.schema!=='runteams.work-result/v1')return '';
  const blocked=['blocked','needs_human','failed'].includes(run.state);
  const candidates=blocked?result.issues:
   run.state==='completed'?[result.summary,...(result.work_done||[])]:[];
  for(const value of candidates||[]){
   if(typeof value!=='string')continue;
   const sentence=value.split(/[。！？；;\n]|[.!?](?:\s|$)/u,1)[0];
   const phrase=sentence.split(blocked?/[，：]/u:/：/u,1)[0].trim();
   if(phrase.length>=8&&phrase.length<=48&&!/[<>`\[\]]|:\/\//u.test(phrase))return phrase;
  }
  return '';
 }
 function redundantWorkName(workName,role){
  const name=String(workName||'').trim(),owner=String(role||'').trim();
  if(!name)return true;
  if(!owner)return false;
  const lowName=name.toLowerCase(),lowOwner=owner.toLowerCase();
  if(lowName===lowOwner||lowName.includes(lowOwner))return true;
  const diff=[...lowOwner].findIndex((ch,i)=>lowName[i]!==ch);
  return (diff===-1?lowOwner.length:diff)>=3;
 }
 function executionTitle(run,shownOutcome='',role=''){
  const result=run.output_json;
  const systemFailure=run.failure_reason||(result?.transport_status==='failed'&&!result.schema?failureReason(run):'');
  if(run.state==='failed'&&/^(?:Codex )?执行达到 \d+ 分钟上限/u.test(systemFailure||''))return {title:'执行超时中断',titleKey:'workRecords.executionTimedOut'};
  if(run.state==='canceled')return {title:'执行已取消',titleKey:'workRecords.executionCanceled'};
  const title=result?.title,position=executionPosition(run),owner=role||position||run.employee_name;
  const workName=redundantWorkName(run.work_name,owner)?'':run.work_name;
  const recordedTitle=(title&&String(title).trim()!==shownOutcome&&title)||(!shownOutcome&&historicalOutcomeTitle(run))||
   workName||(!role&&!shownOutcome&&position);
  if(recordedTitle)return {title:recordedTitle};
  const attempt=Number(run.attempt);
  if(Number.isSafeInteger(attempt)&&attempt>1){
   const fallback=`第 ${attempt} 次`;
   return {title:window.RunTeamsLocale?.t('pipelineWork.attemptIndex',{number:attempt},fallback)??fallback};
  }
  return {title:'运行详情',titleKey:'workRecords.executionDetail'};
 }
 function attemptsMarkup(work,attempts,start=0,end=attempts.length,kind='executions',shownOutcome=null){
  const rows=attempts.slice(start,end).map((run,index)=>{
   const previous=attempts[start+index-1];
   const shown=shownOutcome?.runId===run.id?shownOutcome.text:'';
   const role=executionRole(work,run);
   const {title:recordedTitle,titleKey}=executionTitle(run,shown,role);
   const title=titleKey?(window.RunTeamsLocale?.t(titleKey,{},recordedTitle)??recordedTitle):recordedTitle;
   let summary=String(executionSummary(run)||'').trim();
   if(!summary)summary=String(executionFeedback(work,run)?.summary||'').trim();
   const report=summary?null:executionReport(work,run)||executionArtifacts(work,run).find(item=>item.purpose==='document');
   if(!summary){
    const [key,fallback]=report?['workRecordDetail.executionReport','执行汇报']:['workRecordDetail.noReport','这项工作还没有汇报。'];
    summary=report?.name||report?.filename||(window.RunTeamsLocale?.t(key,{},fallback)??fallback);
   }else if(summary===shown||summary===title)summary='';
   else if(summary.startsWith(title)&&/^[：:。.!！]/u.test(summary.slice(title.length)))summary=summary.slice(title.length+1).trim();
   return rowMarkup({key:'attempt-'+run.id,title,
    summary,report_document:report,
    executionRole:role,...executionState(work,run),updated_at:run.updated_at,created_at:run.created_at,previousTime:previous?.updated_at||previous?.created_at||null},
    'RunTeamsWorkRecords.openAttempt(Number(this.dataset.attemptId))',`data-attempt-id="${Number(run.id)}" data-attempt-focus="record-${Number(run.id)}"`);
  }).join('');
  return rows?`<div class="work-record-list work-execution-list" role="list" ${sectionCopy(kind).listAttrs}>${rows}</div>`:
   RunTeamsEmptyStates.markup('records',{title:text('noExecutions','尚无运行记录。'),titleKey:'workRecords.noExecutions'});
 }
 function earlierExecutionsMarkup(selection,id,work,attempts,limit,shownOutcome){
  const expanded=!!selection.showAllExecutions,region='work-executions-earlier-'+id;
  const body=`<div id="${region}" class="work-execution-earlier"${expanded?'':' hidden'}>${attemptsMarkup(work,attempts,limit,attempts.length,'earlierExecutions',shownOutcome)}</div>`;
  const footer=RunTeamsEmployeeDrawerHeader.listToggle({expanded,controls:region,attributes:'data-execution-toggle',
   action:'RunTeamsWorkRecords.toggleEarlierExecutions(this)'});
  return {body,footer};
 }
 function executionSectionMarkup(work,attempts,shownOutcome=null){
  const selection=S.sel,id=workflowId(selection),expanded=selection?.workSections?.history??selection?.executionExpanded??true;
  const limit=selection?.type==='source-pipeline'||selection?.employeeTask?3:attempts.length;
  const earlier=attempts.length>limit?earlierExecutionsMarkup(selection,id,work,attempts,limit,shownOutcome):null;
  return RunTeamsEmployeeDrawerHeader.section({id:'work-executions-'+id,stateKey:'executions',
   title:sectionCopy('executions').title,
   body:attemptsMarkup(work,attempts,0,limit,'executions',shownOutcome)+(earlier?.body||''),headerActions:earlier?.footer||'',collapsedSections:new Set(expanded?[]:['executions']),
   action:'RunTeamsWorkRecords.toggleExecutionSection',className:'work-execution-section'});
 }
 function toggleEarlierExecutions(button){
  const selection=S.sel,region='work-executions-earlier-'+workflowId(selection);
  if(!(selection?.type==='source-pipeline'&&selection.id==='work'||selection?.employeeTask)||!button.isConnected||button.getAttribute('aria-controls')!==region)return;
  const earlier=document.getElementById(region);
  if(!earlier)return;
  const expanded=selection.showAllExecutions=earlier.hidden;
  earlier.hidden=!expanded;
  RunTeamsEmployeeDrawerHeader.updateListToggle(button,expanded);
 }
 function toggleExecutionSection(button){
  if(!button.isConnected||button.getAttribute('aria-controls')!=='work-executions-'+workflowId(S.sel))return;
  RunTeamsEmployeeDrawerHeader.toggleSection(button,S.sel.collapsedRecordSections||=new Set());
  const expanded=button.getAttribute('aria-expanded')==='true';
  if(S.sel.type==='source-pipeline')(S.sel.workSections??={}).history=expanded;else S.sel.executionExpanded=expanded;
 }
 function runtimeMarkup(run){
  const runtime=run?.input_json?.package?.runtime;
  if(!runtime?.model)return '';
  const {model,effort}=runtime;
  const label=text('runtimeModel','岗位模型')+' '+model;
  const levelKey=effort&&Object.hasOwn(EFFORT_LABELS,effort)?'runtimeSelector.level.'+effort:'';
  const depth=effort?` <span class="work-record-runtime-effort" title="思考强度" data-app-i18n-title="runtimeSelector.effort"${levelKey?` data-app-i18n="${levelKey}"`:''}>${esc(levelKey?EFFORT_LABELS[effort]:effort)}</span>`:'';
  return `<span class="work-record-runtime"><span class="work-record-runtime-model" title="${esc(label)}">${esc(model)}</span>${depth}</span>`;
 }
 function executionHandoff(work,run,fields){
  const route=(work.events||[]).find(event=>event.type==='workflow.routed'&&Number(event.data_json?.employee_run_id)===Number(run.id))?.data_json;
  if(!route)return null;
  const pipeline=run.input_json?.pipeline_work?.asset?.pipeline||work.snapshot_json?.pipeline_work?.asset?.pipeline;
  const next=work.employee_runs.findLast(candidate=>Number(candidate.id)>Number(run.id)&&candidate.position_key===route.to);
  const received=next?.input_json?.payload?.context?.pipeline_stage?.previous_handoffs||[];
  const matches=fields.filter(field=>received.some(entry=>entry.position_key===run.position_key&&Object.hasOwn(entry.values||{},field.key)&&
    JSON.stringify(entry.values[field.key])===JSON.stringify(field.value)));
  const target=[...(pipeline?.positions||[]),...(pipeline?.states||[])].find(stage=>stage.key===route.to);
  return {target:currentPipelinePosition(work,route.to,run.input_json?.pipeline_work)||target?.name||'',fields:matches};
 }
 function executionArtifacts(work,run){
  const id=Number(run.id),workId=Number(work.id);
  return (run.artifacts||[]).filter(item=>{
   const binding=item.meta_json?.work_report;
   return binding?Number(binding.workflow_id)===workId&&Number(binding.employee_run_id)===id:Number(item.employee_run_id)===id;
  });
 }
 function executionReport(work,run){
  return uniqueArtifacts(executionArtifacts(work,run).filter(item=>item.meta_json?.work_report?.schema==='runteams.work-report/v1'))[0];
 }
 function isDraftReport(work,run){
  const output=run.output_json||{},submission=work.snapshot_json?.pipeline_submission;
  return (run.state==='running'||Array.isArray(output.report_references))&&
   !output.report_references?.length&&Number(submission?.receipt?.employee_run_id)!==Number(run.id);
 }
 function liveActivityMarkup(run,compact=false){
  const activity=run.live_activity||{};
  const lines=[];
  const questions=(activity.questions||[]).slice(compact?-1:-8);
  // The employee writes questions and notes in Markdown; status lines are plain interface copy.
  for(const question of questions)lines.push(question?{markdown:question}:text('liveQuestion','等待你回复'));
  if(activity.approval_pending)lines.push(text('liveApproval','工具操作等待确认'));
  const notes=(activity.notes||[]).filter(note=>agentWorkTextVisible(note,run.state==='running')).slice(compact?-1:-8).reverse();
  lines.push(...notes.map(note=>({markdown:note})));
  const stepLabels={command:['liveCommand','命令'],file:['liveFile','文件操作'],search:['liveSearch','搜索'],tool:['liveTool','工具操作']};
  const stepStates={running:['liveRunning','{step}进行中'],completed:['liveCompleted','{step}已完成'],failed:['liveFailed','{step}失败']};
  if(!compact){
   for(const step of (activity.steps||[]).slice(-8).reverse()){
    if(!Object.hasOwn(stepLabels,step.kind)||!Object.hasOwn(stepStates,step.status))continue;
    lines.push(text(...stepStates[step.status],{step:text(...stepLabels[step.kind])}));
   }
   if(!lines.length&&run.state==='running')return `<p class="source-work-muted" data-app-i18n="workRecords.liveAwaitingProgress">${esc(text('liveAwaitingProgress','等待员工发出首条工作进展。'))}</p>`;
  }else if(!lines.length&&run.state==='running'){
   // Models that call tools silently without prose commentary (e.g. Gemini/ACP) still emit steps;
   // surface the latest step so the running progress area is never blank.
   for(const step of (activity.steps||[]).slice(-8).reverse()){
    if(!Object.hasOwn(stepLabels,step.kind)||!Object.hasOwn(stepStates,step.status))continue;
    lines.push(text(...stepStates[step.status],{step:text(...stepLabels[step.kind])}));
    break;
   }
  }
  return lines.map((line,index)=>(line.markdown?taskProgressProse:taskProgressText)(
   line.markdown||line,compact?run:null,`activity-${index}`)).join('');
 }
 // Markdown can hold blocks and links, so the whole description opens the run instead of a text button.
 function taskProgressProse(value,run,focus){
  const content=renderMarkdown(String(value)),id=Number(run?.id);
  if(!Number.isSafeInteger(id)||id<=0)return content;
  return `<div class="source-work-execution-description" onclick="RunTeamsWorkRecords.openAttemptFromDescription(event)">
  <button type="button" class="sr-only" data-attempt-focus="${focus}-${id}" onclick="RunTeamsWorkRecords.openAttempt(${id})"><span data-app-i18n="pipelineWork.viewExecution">查看执行</span></button>${content}</div>`;
 }
 function taskActivityMarkup(run,{pipelineId}={}){
  const content=liveActivityMarkup(run,true);
  if(!content&&!pipelineId)return '';
  const attributes=pipelineId?` data-pipeline-activity="${pipelineId}"${content?'':' hidden'}`:'';
  return `<div class="doc-reader-prose work-record-report"${attributes}>${content}</div>`;
 }
 function executionFeedback(work,run){
  const frozen=work.snapshot_json||{};
  const snapshots=[...(frozen.pipeline_history||[]).map(entry=>entry.snapshot),frozen];
  return snapshots.findLast(snapshot=>Number(snapshot?.pipeline_feedback?.employee_run_id)===Number(run.id))?.pipeline_feedback;
 }
 function attemptResult(work,run){
  const output=run.output_json||{},id=Number(run.id),workId=Number(work.id),artifacts=executionArtifacts(work,run);
  const report=executionReport(work,run);
  const pipeline=run.input_json?.pipeline_work?.asset?.pipeline||work.snapshot_json?.pipeline_work?.asset?.pipeline;
  const secret=new Set((pipeline?.parameters||[]).filter(field=>field.type==='secret').map(field=>field.key));
  const fields=executionFields(run).filter(field=>!secret.has(field.key));
  const issues=output.issues||run.issues||[];
  const contribution={...run,summary:executionSummary(run),output:output.output||run.output||{},issues:run.state==='failed'&&Array.isArray(issues)?issues.filter(hasFailureReason):issues,work_done:output.work_done||run.work_done||[],fields,artifacts,actions:[]};
  const feedback=executionFeedback(work,run),role=executionRole(work,run);
  return {key:'attempt-'+id,workflow_id:workId,
   ...executionTitle(run,'',role),executionRole:role,
   ...executionState(work,run),summary:contribution.summary,created_at:run.created_at,updated_at:run.updated_at,
   attempts:[contribution],contributions:[contribution],outputs:fields.map(field=>({kind:'field',key:field.key,run_id:id})),references:[],
   handoff:executionHandoff(work,run,fields),feedback:feedback?.summary||'',
   liveActivity:liveActivityMarkup(run),
   ...(report?{report_document:reportReference(report),reportDraft:isDraftReport(work,run)}:{})};
 }
 function attemptCurrent(selection){return S.sel===selection&&workspaceAccountCacheToken()===selection.attemptContext.account&&
  (selection.attemptContext.independent?selection.attemptContext.taskScope===independentTaskScope():pipelineCurrent(selection.scope.source_pipeline_reference));}
 async function readAttempt(selection,{silent=false}={}){
  if(!attemptCurrent(selection)||selection.readingAttempt)return;
  selection.readingAttempt=true;
  if(!silent){selection.status='loading';selection.error='';render();}
  try{
   const context=selection.attemptContext;
   const work=context.independent?await api(`/api/core/workflows/${context.workflowId}`):
    (await RunTeamsSourcePipelines.request('work',{reference:selection.scope.source_pipeline_reference,workflow_id:context.workflowId})).workflow;
   if(!attemptCurrent(selection))return;
   if(Number(work?.id)!==context.workflowId||(context.independent?
    work.snapshot_json?.schema!=='runteams.employee-chat-work/v1'||!!work.snapshot_json.pipeline_work:
    referenceKey(work?.snapshot_json?.pipeline_work?.reference)!==referenceKey(selection.scope.source_pipeline_reference)))throw Error(text('executionUnavailable','执行记录归属未能确认。'));
   const run=work.employee_runs?.find(row=>Number(row.id)===context.runId);
   if(!run)throw Error(text('executionUnavailable','执行记录归属未能确认。'));
   if(!context.independent)RunTeamsSourcePipelines.retainActivity(selection,run);
   const result=attemptResult(work,run);
   if(silent&&JSON.stringify(result)===JSON.stringify(selectedResult(selection)))return;
   selection.data={results:[result]};selection.resultKey=result.key;selection.status='ready';
   position(selection);render();restore(selection);
   if(result.report_document)void loadReport(selection);
  }catch(error){
   if(!silent&&attemptCurrent(selection)){selection.status='error';selection.error=error.message;render();}
  }finally{selection.readingAttempt=false;}
 }
 function refreshOpenAttempt(selection=S.sel){
  if(!selection?.attemptContext||selection.status!=='ready')return;
  if(['running','needs_human','blocked'].includes(selectedResult(selection)?.state))return readAttempt(selection,{silent:true});
 }
 function focusAttemptControl(key){
  if(!key||document.activeElement!==document.body)return;
  const control=document.querySelector('#rgDrawer button[data-attempt-focus="'+CSS.escape(key)+'"]');
  if(control?.getClientRects().length){control.focus({preventScroll:true});return;}
  if(!S.sel?.workflow||key.startsWith('back-'))return;
  // The current execution can become a history row while its detail is open.
  const runId=key.slice(key.lastIndexOf('-')+1);
  const row=document.querySelector('#rgDrawer button[data-attempt-id="'+CSS.escape(runId)+'"]');
  const section=row?.closest('.work-execution-section');
  const target=[row,section?.querySelector('[data-execution-toggle]'),section?.querySelector('.settings-section-toggle')]
   .find(button=>button?.getClientRects().length);
  target?.focus();
 }
 function openAttempt(runId){
  const previous=S.sel,work=previous?.type==='source-pipeline'&&previous.id==='work'||previous?.employeeTask?previous.workflow:null;
  const independent=!!previous?.employeeTask;
  const record=previous?.type==='core-results'&&!previous.attemptContext?selectedResult(previous):null;
  const reference=work?.snapshot_json?.pipeline_work?.reference||previous?.scope?.source_pipeline_reference;
  const runs=work?.employee_runs||record?.attempts||record?.contributions||[];
  if(!Number.isSafeInteger(runId)||!runs.some(run=>Number(run.id)===runId)||!(independent?independentTaskCurrent(previous):pipelineCurrent(reference)))return;
  const selection={type:'core-results',id:'execution-detail',scope:{...(reference?{source_pipeline_reference:reference}:{}),workflow_id:Number(work?.id||record.workflow_id)},status:'loading',data:null,
   returnTo:previous,attemptContext:{runId,returnFocus:document.activeElement?.dataset?.attemptFocus,workflowId:Number(work?.id||record.workflow_id),account:workspaceAccountCacheToken(),url:location.pathname+location.search+location.hash,
    ...(independent?{independent:true,taskScope:independentTaskScope()}:{} )}};
  selectDetailWorkspace(selection);
  const read=readAttempt(selection);
  if(selection.attemptContext.returnFocus)focusAttemptControl('back-'+runId);
  return read;
 }
 function openAttemptFromDescription(event){
  if(event.defaultPrevented||event.target.closest('a,button,input,select,textarea,label,summary,[role="button"],[role="link"],[contenteditable]'))return;
  if(window.getSelection()?.toString())return;
  const control=event.currentTarget.querySelector('button[data-attempt-focus]');
  control.focus({preventScroll:true});
  control.click();
 }
 function retryAttempt(){if(S.sel?.attemptContext)return readAttempt(S.sel);}
 function attemptSection(selection,key,title,body,headerActions=''){
  if(!body&&!headerActions)return '';
  return RunTeamsEmployeeDrawerHeader.section({id:'work-attempt-'+selection.attemptContext.runId+'-'+key,stateKey:key,title,body,headerActions,
   collapsedSections:selection.collapsedAttemptSections,action:'RunTeamsWorkRecords.toggleAttemptSection',className:'source-work-group work-record-detail-section'});
 }
 function attemptFiles(result){
  const artifacts=result?.attempts?.[0]?.artifacts||[];
  return uniqueArtifacts(artifacts).filter(item=>Number(item.id)>0&&
   (!isTaskDocument(item)||Number(item.meta_json?.revision_of||item.id)!==result.report_document?.id))
   .map(item=>({...item,name:item.name||item.filename||window.RunTeamsLocale?.t('pipelineWork.deliveryUntitled',{},'未命名交付物')||'未命名交付物'}));
 }
 function attemptFilesMarkup(result){
  const files=attemptFiles(result);
  if(!files.length)return '';
  const {listAttrs}=sectionCopy('deliveries');
  const rows=files.map(file=>fileDeliveryRowMarkup(file,{key:'execution-file-'+file.id,
   action:'RunTeamsWorkRecords.openAttemptFile(this)'})).join('');
  return `<div class="work-deliverable-list" role="list" ${listAttrs}>${rows}</div>`;
 }
 function openAttemptFile(button){
  const selection=S.sel;
  if(!selection?.attemptContext||!attemptCurrent(selection)||!button.isConnected)return;
  const key=selection.resultKey,files=attemptFiles(selectedResult(selection));
  const file=files.find(item=>'execution-file-'+item.id===button.dataset.resultKey);
  if(file)openResultEvidenceFile(file.id,files,{trigger:button,isCurrent:()=>attemptCurrent(selection)&&selection.resultKey===key});
 }
 function toggleAttemptSection(button){
  const selection=S.sel;
  if(!selection?.attemptContext||!button.isConnected||!button.closest('.work-record-execution-drawer .work-record-detail-section')||
   button.getAttribute('aria-controls')!=='work-attempt-'+selection.attemptContext.runId+'-'+button.dataset.settingsSectionKey)return;
  RunTeamsEmployeeDrawerHeader.toggleSection(button,selection.collapsedAttemptSections||=new Set());
 }
 function settingsOwner(selection){
  const previous=selection.returnTo,owner=previous?.type==='source-pipeline'?previous:previous?.returnTo;
  return owner?.type==='source-pipeline'&&owner.id==='work'&&Number(owner.workflow?.id)===selection.attemptContext?.workflowId?owner:null;
 }
 function returnFromAttempt(){
  const selection=S.sel;if(!selection?.attemptContext||!attemptCurrent(selection))return;
  const parent=selection.returnTo,s=RunTeamsSourcePipelines.taskWorkspace();
  selectDetailWorkspace(parent);setAppUrl(selection.attemptContext.url,true);render();restore(parent);
  focusAttemptControl(selection.attemptContext.returnFocus);
  if(parent.type==='source-pipeline'&&parent.id==='work')void RunTeamsSourcePipelines.refreshOpenWork(s,parent,{force:true});
  else if(parent.employeeTask)void refreshEmployeeTask(parent);
 }
 function taskBackMarkup(selection){
  if(selection.type!=='source-pipeline')return selection.returnTo?.type==='core-results'?
   `<button type="button" class="run-back" aria-label="${esc(text('backToList','返回工作记录'))}" onclick="RunTeamsWorkRecords.returnFromOrigin()">${ICON('back')}</button>`:'';
  const back=selection.returnToRecords;
  if(!back||back.account!==workspaceAccountCacheToken()||!pipelineCurrent(back.reference))return '';
  if(back.selection?.overviewReturn?.overviewOrigin?.key)return RunTeamsAssetOverview.backMarkup(selection);
  const label=back.employeeRecords?text('backToList','返回工作记录'):text('backToTasks','返回任务列表');
  return `<button type="button" class="run-back" aria-label="${esc(label)}" title="${esc(label)}" onclick="RunTeamsWorkRecords.returnToTasks()">${ICON('back')}</button>`;
 }
 function returnToTasks(){
  const back=S.sel?.returnToRecords;if(!back||back.account!==workspaceAccountCacheToken()||!pipelineCurrent(back.reference))return;
  selectDetailWorkspace(back.selection);setAppUrl(back.url,true);render();restore(back.selection);
  if(back.employeeRecords)void refreshContextResults(true);
 }
 function openCurrentTask(){
  const owner=S.sel,reference=owner?.scope?.source_pipeline_reference,id=Number(owner?.scope?.workflow_id||selectedResult(owner)?.workflow_id);
  if(owner?.type!=='core-results'||!id||!pipelineCurrent(reference)||owner.attemptContext&&!attemptCurrent(owner))return;
  const path=RunTeamsSourcePipelines.pageRoute(reference);
  if(path&&!RunTeamsSourcePipelines.taskWorkspace()?.embeddedTask)setAppUrl(path,true);
  return RunTeamsSourcePipelines.openWork(id,{returnToRecords:settingsOwner(owner)?.returnToRecords||owner.returnTo?.returnToRecords});
 }
 function scopeForPanel(panel=S.conversationPanel){
  const directory=RunTeamsEmployeeDirectory;
  if(!panel||panel.loading||panel.error||panel.debug_preview)return null;
  const entry=directory.forPanel(panel);
  // A verified authoring receipt can resolve records before the directory loads.
  const authoring=panel.kind==='employee_design'?(panel.authoringEmployeeReference||entry?.source?.reference):null;
  if(!authoring&&!directory.employeePanel(panel))return null;
  const reference=directory.panelReference(panel)||authoring;
  if(reference)return directory.referenceKey(reference)?{employee_reference:reference}:null;
  return entry?.record?.id?{employee_id:Number(entry.record.id)}:null;
 }
 function target(panel=S.conversationPanel){
  const scope=scopeForPanel(panel);if(!scope)return null;
  const identity=scope.employee_reference?RunTeamsEmployeeDirectory.referenceKey(scope.employee_reference):scope.employee_id;
  return {scope,key:JSON.stringify([workspaceAccountCacheToken(),Number(panel.id),identity])};
 }
 function matches(selection,t){
  if(selection?.type!=='core-results'||!t)return false;
  return t.scope.employee_reference?RunTeamsEmployeeDirectory.referenceKey(selection.scope?.employee_reference)===RunTeamsEmployeeDirectory.referenceKey(t.scope.employee_reference):Number(selection.scope?.employee_id)===t.scope.employee_id;
 }
 function capture(){
  const t=target(),selection=S.sel;if(!matches(selection,t)||!selection.data)return;
  const node=document.querySelector('#rgDrawer .context-results-drawer > .right-detail-scroll');
  selection.recordScrollTop=node?.scrollTop||0;
  saved.delete(t.key);saved.set(t.key,selection);
  while(saved.size>30)saved.delete(saved.keys().next().value);
 }
 function activeForPanel(panel=S.conversationPanel){
  const t=target(panel);
  return matches(S.sel,t)||matches(S.sel?.returnToRecords?.selection,t)||!!S.sel?.employeeTask&&matches(S.sel.returnTo,t);
 }
 function workbenchReturn(selection=S.sel){
  const records=selection?.returnToRecords?.selection||(selection?.employeeTask?selection.returnTo:selection);
  const t=target();
  return matches(records,t)&&records.workbenchReturn?.key===t.key?records.workbenchReturn:null;
 }
 function openFromWorkbench(){
  const t=target();
  if(!t||!RunTeamsCreatorWork.current())return;
  const position=captureRightWorkspacePosition();
  return openContextResults(t.scope,{workbenchReturn:{key:t.key,top:position?.top||0,left:position?.left||0}});
 }
 function returnToWorkbench(){
  const position=workbenchReturn();
  if(!position)return;
  RunTeamsCreatorWork.reveal();
  requestAnimationFrame(()=>{
   if(!RunTeamsCreatorWork.current())return;
   restoreRightWorkspacePosition({...position,key:rightWorkspacePositionKey()});
   document.getElementById('employee_work_records')?.focus({preventScroll:true});
  });
 }
 function refreshForPanel(panel){
  if(S.conversationPanel!==panel||!matches(S.sel,target(panel)))return;
  return refreshContextResults(true);
 }
 async function toggle(){
  const t=target();if(!t)return;
  if(S.sel?.employeeTask&&matches(S.sel.returnTo,t))return returnFromOrigin();
  if(S.sel?.returnToRecords?.employeeRecords&&matches(S.sel.returnToRecords.selection,t))return returnToTasks();
  if(matches(S.sel,t)){capture();closeContextResults();return;}
  const previous=saved.get(t.key);
  if(previous){
   delete previous.workbenchReturn;
   selectDetailWorkspace(previous);
   const url=new URL(contextResultsRoute(previous.scope),location.href);
   if(previous.resultKey)url.searchParams.set('delivery',previous.resultKey);
   setAppUrl(url.pathname+url.search+url.hash,true);render();
   requestAnimationFrame(()=>{if(S.sel===previous){const node=document.querySelector('#rgDrawer .context-results-drawer > .right-detail-scroll');if(node)node.scrollTop=previous.recordScrollTop||0;}});
   return refreshContextResults(true);
  }
  return openContextResults(t.scope);
 }
 function position(selection){
  const node=document.querySelector('#rgDrawer .context-results-drawer > .right-detail-scroll');
  if(!node)return;
  const key=selection.resultKey||'list';selection.recordPositions||={};selection.recordPositions[key]=node.scrollTop;
 }
 function restore(selection,focusKey=''){
  requestAnimationFrame(()=>{
   if(S.sel!==selection)return;
   const node=document.querySelector('#rgDrawer .context-results-drawer > .right-detail-scroll');
   if(!node)return;
   node.scrollTop=selection.recordPositions?.[selection.resultKey||'list']||0;
   if(focusKey&&!selection.resultKey&&document.activeElement===document.body){
    const card=Array.from(node.querySelectorAll('button[data-result-key]')).find(button=>button.dataset.resultKey===focusKey);
    card?.focus({preventScroll:true});
   }
  });
 }
 function reportState(selection,ref){
  const state=selection.reportDocuments?.[ref.id];
  return state?.documentKey===(ref.document_key||'')?state:null;
 }
 async function loadReport(selection=S.sel,force=false){
  const result=selection?.data?.results?.find(item=>item.key===selection.resultKey),ref=result?.report_document;
  if(S.sel!==selection||selection?.type!=='core-results'||!ref)return;
  const account=workspaceAccountCacheToken(),reportId=ref.id;selection.reportDocuments||={};
  const saved=reportState(selection,ref);
  if(saved?.status==='loading'&&saved.refRevision===ref.revision||!force&&saved?.status==='ready'&&saved.doc?.revision>=ref.revision)return;
  const state={status:'loading',documentKey:ref.document_key||'',refRevision:ref.revision,doc:saved?.doc||null,error:''};selection.reportDocuments[reportId]=state;
  const current=()=>{
   if(S.sel!==selection||selection.resultKey!==result.key||workspaceAccountCacheToken()!==account||selection.reportDocuments[reportId]!==state)return false;
   const latest=selection.data?.results?.find(item=>item.key===result.key)?.report_document;
   return latest?.id===reportId&&(latest.document_key||'')===state.documentKey&&latest.revision===state.refRevision;
  };
  const paint=()=>{
   if(selection.attemptContext)position(selection);
   render();
   if(selection.attemptContext)restore(selection);
  };
  paint();
  try{
   const doc=await api('/api/core/documents/'+Number(reportId));
   if(!current()){if(selection.reportDocuments[reportId]===state)state.status='idle';return;}
   if(doc?.error)throw Error(doc.error);
   if(!doc||typeof doc.content!=='string'||state.documentKey&&doc.document_key!==state.documentKey)throw Error('汇报文档归属未能确认');
   const minimumRevision=Math.max(Number(state.refRevision)||0,Number(state.doc?.revision)||0);
   if(minimumRevision&&(!Number.isSafeInteger(doc.revision)||doc.revision<minimumRevision))throw Error('最新汇报版本尚不可用');
   state.doc=doc;state.status='ready';
  }catch(error){if(current()){state.status='error';state.error=error.message||'汇报暂时无法读取';}else if(selection.reportDocuments[reportId]===state)state.status='idle';}
  if(current())paint();
 }
 function reportSectionStatus(result,selection){
  const ref=result.report_document;
  if(!ref)return '';
  const state=reportState(selection,ref);
  const loadingKey=state?.doc?'workRecordDetail.reportRefreshing':'workRecordDetail.reportLoading';
  const loadingLabel=state?.doc?'正在更新汇报':'正在读取汇报';
  const loading=state?.refRevision!==ref.revision||state.status==='idle'||state.status==='loading';
  const status=loading?RunTeamsLoadFailure.sectionStatus({loading,loadingKey,loadingLabel}):
   state.status==='error'?RunTeamsLoadFailure.sectionStatus({
    title:state.doc?'无法读取最新汇报':'无法读取汇报',
    titleKey:state.doc?'workRecordDetail.reportRefreshFailed':'workRecordDetail.reportFailed',
    loadingKey,key:'execution-report-'+selection.attemptContext.runId,
    retry:'RunTeamsWorkRecords.loadReport(S.sel,true)',
    focusFallback:'.work-record-execution-drawer [data-settings-section-key="report"]',
   }):'';
  return `<span class="work-record-report-status">${status}</span>`;
 }
 function reportMarkup(result,selection){
  const state=reportState(selection,result.report_document);
  if(!selection.attemptContext&&!state?.doc&&state?.status!=='error')return documentReaderSkeletonMarkup(true,false,'workRecordDetail.reportLoading');
  const body=state?.doc?(typeof RunTeamsRichDocuments!=='undefined'&&RunTeamsRichDocuments.supported(state.doc)?RunTeamsRichDocuments.reportMarkup(state.doc,result.report_document.id):renderMarkdown(state.doc.content,{imageUrls:state.doc.native?.image_urls})):result.summary?`<section><h3 data-app-i18n="workRecordDetail.reportSummary">工作摘要</h3><p>${esc(result.summary)}</p></section>`:'';
  if(selection.attemptContext)return body;
  const retry='RunTeamsWorkRecords.loadReport(S.sel,true)';
  const [busyLabelKey,busyLabel]=state?.doc?
   ['workRecordDetail.reportRefreshing','正在更新汇报']:['workRecordDetail.reportLoading','正在读取汇报'];
  let notice='';
  if(state?.status==='error'){
   const title=state.doc?'无法读取最新汇报':'无法读取汇报';
   const titleKey=state.doc?'workRecordDetail.reportRefreshFailed':'workRecordDetail.reportFailed';
   notice=RunTeamsLoadFailure.markup({variant:state.doc?'local':'section',title,titleKey,note:state.doc?'这里显示的是上次载入的汇报。':'',noteKey:state.doc?'workRecordDetail.cachedReport':undefined,labelKey:'employeeHistory.retry',busyLabelKey,retry,focusFallback:'.context-results-drawer .work-record-report-open'});
  }else if(state.status==='loading'){
   notice=`<span class="sr-only" role="status" data-app-i18n="${busyLabelKey}">${busyLabel}</span>`;
  }
  return notice+body;
 }
 function reportActionMarkup(result,selection){
  const ref=result?.report_document;
  if(!ref||!reportState(selection,ref)?.doc)return '';
  return `<button type="button" class="work-record-report-open" data-record-report="${esc(result.key)}" onclick="RunTeamsWorkRecords.openReport(this.dataset.recordReport)" data-app-i18n="workRecordDetail.openReport">在文档中打开</button>`;
 }
 async function openReport(key){
  const owner=S.sel,result=owner?.data?.results?.find(item=>item.key===key),ref=result?.report_document;
  if(owner?.type!=='core-results'||owner.resultKey!==key||!ref||!reportState(owner,ref)?.doc)return;
  capture();
  return openDocumentReaderById(Number(ref.id));
 }
 function originTaskPending(selection,key){return openingOrigins.get(selection)?.has(key)===true;}
 function showOriginTaskProgress(button,pending){
  button.dataset.appI18n=pending?'workRecordDetail.openingTask':'workRecordDetail.openTask';
  button.textContent=pending?'正在打开原任务':'前往原任务';
  button.setAttribute('aria-disabled',String(pending));
  button.setAttribute('aria-busy',String(pending));
  window.RunTeamsLocale?.apply(button);
 }
 async function openOrigin(key){
  const owner=S.sel,scope=workspaceAccountCacheToken(),result=owner?.data?.results?.find(r=>r.key===key);
  if(owner?.type!=='core-results'||!result||originTaskPending(owner,key))return;
  capture();
  if(owner.scope?.source_pipeline_reference)return openCurrentTask();
  if(result.origin?.kind==='employee_chat'&&Number(result.origin.chat_id)>0)return openConversationSession(Number(result.origin.chat_id),'general');
  const recordKey=owner.resultKey;
  const current=()=>S.sel===owner&&owner.resultKey===recordKey&&workspaceAccountCacheToken()===scope;
  const buttons=()=>[...document.querySelectorAll('[data-record-origin]')].filter(button=>button.dataset.recordOrigin===key);
  const notify=(key,fallback)=>toast(fallback,'err','workRecordDetail.'+key);
  const pending=openingOrigins.get(owner)||new Set();
  openingOrigins.set(owner,pending);pending.add(key);
  buttons().forEach(button=>showOriginTaskProgress(button,true));
  let workflow;
  try{workflow=await api(`/api/core/workflows/${Number(result.workflow_id)}`);}
  catch{if(current())notify('originalTaskFailed','无法打开原任务。请稍后重试。');return;}
  finally{pending.delete(key);if(current())buttons().forEach(button=>showOriginTaskProgress(button,false));}
  if(!current())return;
  if(!workflow||workflow.error)return notify('originalTaskFailed','无法打开原任务。请稍后重试。');
  if(Number(workflow.id)!==Number(result.workflow_id))return notify('originalTaskUnverified','无法确认原任务。请刷新工作记录后重试。');
  selectDetailWorkspace({type:'core-workflow',id:Number(result.workflow_id),workflow,returnTo:owner});render();
 }
 function returnFromOrigin(){
  const selection=S.sel?.returnTo;if(selection?.type!=='core-results')return;
  selectDetailWorkspace(selection);
  const url=new URL(contextResultsRoute(selection.scope),location.href);
  if(selection.resultKey)url.searchParams.set('delivery',selection.resultKey);
  setAppUrl(url.pathname+url.search+url.hash,true);render();restore(selection);
 }
 function refreshVisibleTask(force=false){
  if(typeof S==='undefined'||S.booting||document.hidden)return;
  const selection=S.sel;
  if(selection?.employeeTask){
   if(!force&&Date.now()<(selection.nextTaskReadAt||0))return;
   selection.nextTaskReadAt=Date.now()+((taskPhase(selection,selection.workflow)||['ready','running'].includes(selection.workflow?.state))?2000:8000);
   void refreshEmployeeTask(selection);
  }else if(selection?.attemptContext?.independent){
   void refreshOpenAttempt(selection);
  }
 }
 if(typeof document!=='undefined')document.addEventListener?.('scroll',event=>{
  if(typeof S!=='undefined'&&event.target.matches?.('.unified-task-detail-drawer > .right-detail-body')&&S.sel?.workflow)S.sel.workScroll=event.target.scrollTop;
 },true);
 window.setInterval?.(()=>refreshVisibleTask(),2000);
 window.addEventListener('focus',()=>refreshVisibleTask(true));
 window.RunTeamsWorkRecords=Object.freeze({taskFrame,taskDescriptionMarkup,taskProgressMarkup,controlTask,taskPhase,taskDetailState,taskNotice,taskStatus,taskNeedsRecovery,taskRepairNeeded,taskExecutionDescription,taskExecutionOutcome,taskHistory,taskButton,taskConfirmButton,taskRecoveryActions,openTaskRepair,sectionCopy,taskSection,toggleTaskSection,toggleObjective,taskControlMarkup,taskDetail,taskActivityMarkup,refreshEmployeeTask,continueEmployeeTask,employeeTaskRecord,openEmployeeTask,readResults,listTime,timeMarkup,stateMarkup,prose,failureReasonMarkup,systemFailureText,rowMarkup,deliveryFileRowMarkup,deliveryMoreMarkup,taskFileMetadata,taskFileMetadataMarkup,overviewDeliveryRowMarkup,deliveryMenu,revealDelivery,canPreviewExternalDelivery,externalDeliveryPreview,externalTaskAction,trashDelivery,refreshTaskDeliveries,taskRowMarkup,taskResults,activityPreviews,taskDeliveries,taskDeliveriesMarkup,reviewMaterialsMarkup,openTaskFile,taskFileMenu,attemptsMarkup,executionPosition,overviewExecutionRole,executionSummary,currentExecutionOutsideHistory,hasFailureReason,missingFailureReason,executionSectionMarkup,toggleExecutionSection,toggleEarlierExecutions,runtimeMarkup,focusAttemptControl,openAttempt,openAttemptFromDescription,retryAttempt,refreshOpenAttempt,attemptSection,attemptFilesMarkup,openAttemptFile,toggleAttemptSection,returnFromAttempt,returnToTasks,openCurrentTask,scopeForPanel,activeForPanel,workbenchReturn,openFromWorkbench,returnToWorkbench,toggle,refreshForPanel,capture,position,restore,loadReport,reportSectionStatus,reportMarkup,reportActionMarkup,openReport,openOrigin,originTaskPending,returnFromOrigin,liveActivityMarkup});
 window.addEventListener('runteams:business-scope-will-change',()=>saved.clear());
 window.addEventListener('runteams:languagechange',()=>{
  for(const time of document.querySelectorAll('time[data-work-record-time]')){
   time.textContent=timeLabel(time.dataset.workRecordTime,time.hasAttribute('data-work-record-updated'),time.dataset.workRecordPreviousTime);
  }
 });
 window.addEventListener('pagehide',()=>saved.clear());
})();

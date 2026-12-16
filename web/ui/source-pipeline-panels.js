/* Trusted pipeline panels: configuration, task details and work records. */
(()=>{
'use strict';
const host=()=>RunTeamsSourcePipelines,current=()=>host().taskWorkspace();
const STATUS_FIRST_ROUTING='status-first',OUTCOME_PREFIX='outcome:',WAIT_FOR_INPUT='wait-for-input',COMPLETE_HERE='complete-here';
const owned=s=>current()===s;
const state=s=>s.panels||(s.panels={loading:false,error:'',data:null,draft:null,pending:null});
const storageKey=s=>'runteams.pipeline-settings:'+s.storageScope+':'+JSON.stringify(s.reference);
function persist(s){const p=state(s);if(!p.draft&&!p.pending){RunTeamsWorkState.removeItem(storageKey(s));return;}RunTeamsWorkState.setItem(storageKey(s),JSON.stringify({data:p.data,draft:p.draft,pending:p.pending,unknown:p.unknown}));}
function select(kind){host().select(kind);}
async function settings({activityExpanded=false}={}){const s=current();if(!s||s.recovering||s.errorKey)return;host().select('settings',{activityExpanded});return loadSettingsData(s);}
async function read(s=current()){
 if(!owned(s))return false;
 const p=state(s);
 const selection=S.sel,overview=selection?.type==='source-pipeline'&&selection.id==='settings';
 if(p.loading){
  if(!overview||p.loading.selection===selection)return p.loading.result;
  await p.loading.result;
  return owned(s)&&S.sel===selection&&read(s);
 }
 const result=Promise.resolve().then(async()=>{
  if(S.sel?.type==='source-pipeline'&&S.sel.id==='position'&&p.removalDrawer!==S.sel&&p.data){
   void readPositionRuntime(s,S.sel.positionKey);
  }
  try{const {configuration_states,...value}=await host().request('settings',{reference:s.reference,...(overview?{include_configuration:true}:{})});if(!owned(s))return false;
   if(overview&&selection===S.sel)selection.configurationSnapshot=configuration_states;
   if(p.draft&&p.data?.source_revision!==value.source_revision)p.conflict=!p.pending;
   else{p.data=value;p.conflict=false;}
   if(!(p.draft&&['pipelineEditor.saveRejected','pipelineEditor.unsaved'].includes(p.error)))p.error='';
   if(S.sel?.type==='source-pipeline'&&S.sel.id==='position'&&p.removalDrawer!==S.sel){
    void readPositionRuntime(s,S.sel.positionKey);
    openPositionConfiguration(s);
   }
   return true;
  }catch(error){if(owned(s))p.error=error.message;return false;}
  finally{p.loading=false;if(owned(s))render();}
 });
 p.loading={selection:overview?selection:null,result};
 render();
 return result;
}
function draft(){const s=current(),p=s&&state(s);if(!p?.data||p.pending||p.saving||p.commitRefresh||s.data.ui.mode!=='creator')return null;p.draft||=structuredClone(p.data.asset);return p.draft;}
function confirmEdit(p,result){
 // Keep the visible settings until the complete snapshot (including employee configuration) arrives.
 if(p.data&&p.pending?.asset&&result.pipeline){
  p.data={...p.data,source_revision:result.revision,position_runtime_choices:{},asset:{...p.pending.asset,pipeline:result.pipeline}};
 }
 p.commitRefresh=p.pending?.restore_revision?'restore':'save';
 p.pending=null;p.draft=null;p.unknown=false;p.retry=false;
}
async function refreshCommitted(s){
 const p=state(s);
 void refreshCoreTeam({localFirst:true,readPriority:'background'}).catch(()=>{});
 const board=await host().refresh({afterEdit:true});
 if(!owned(s))return;
 const settings=await read(s);
 if(!owned(s)||!board||!settings)return;
 p.commitRefresh=null;
}
function focusAfterSettingsAction(s,focused){
 if(!focused||!owned(s)||document.activeElement!==document.body)return;
 const recovery=document.querySelector('.source-pipeline-settings-drawer [data-read-retry="RunTeamsSourcePipelinePanels.retryCommittedRefresh()"]:not(:disabled), .source-pipeline-settings-drawer [data-pipeline-recovery]:not(:disabled)');
 if(recovery){recovery.focus({preventScroll:true});return;}
 requestAnimationFrame(()=>{
  if(!owned(s)||document.activeElement!==document.body)return;
  document.querySelector('.asset-overview-trigger')?.focus({preventScroll:true});
 });
}
async function retryCommittedRefresh(){
 const s=current(),p=s&&state(s);if(!p?.commitRefresh||p.saving)return;
 const focused=document.activeElement?.matches?.('[data-pipeline-recovery]');
 p.saving='refresh';p.error='';render();
 try{await refreshCommitted(s);}
 finally{p.saving=false;if(owned(s)){render();focusAfterSettingsAction(s,focused);}}
}
function queueSave(s){
 const p=state(s);
 clearTimeout(p.saveTimer);
 try{persist(s);}catch{
  p.error='pipelineEditor.saveStorageFailed';render();return;
 }
 scheduleDraftSave(s,p);
}
function activeTextField(s){
 if(!s||!owned(s)||S.sel?.id!=='settings')return null;
 const active=document.activeElement;
 if(!active?.matches?.('#rgDrawer .configuration-surface :is(input,textarea):not([readonly])')||active.selectionStart===null||active.closest('.pipeline-configuration-session'))return null;
 const owner=active.closest('[data-pipeline-editor-owner]')?.dataset.pipelineEditorOwner;
 return owner===host().key(s.reference)?active:null;
}
function holdDrawer(){
 const s=current(),selection=S.sel;
 if(selection&&s?.panels?.removalDrawer===selection)return true;
 if(s&&selection?.id==='work'&&selection.workflow){
  const state=taskConfigurationState(s,selection.workflow?.id),input=document.activeElement;
  if(!state.saving&&!state.pending&&input?.closest?.('#source_task_configuration'))
   return RunTeamsConfigurationForm.holdInput(input,()=>owned(s)&&S.sel===selection,()=>render());
 }
 if(s?.panels?.settingsEdit&&selection?.id==='settings'&&document.activeElement?.id==='source_pipeline_setting_standard')return true;
 const field=activeTextField(s);
 return field?RunTeamsConfigurationForm.holdInput(field,()=>owned(s),()=>render()):false;
}
function scheduleDraftSave(s,p){
 p.saveTimer=setTimeout(()=>{
  if(!p.draft||p.pending||p.conflict)return;
  if(activeTextField(s)){
   scheduleDraftSave(s,p);
   return;
  }
  void save(false,s);
 },240);
}
function changed(path,value){
 const s=current(),p=s&&state(s),asset=p&&(p.draft||p.data?.asset);
 if(!asset||path.reduce((node,key)=>node[key],asset)===value)return;
 const editable=draft();if(!editable)return;
 const target=path.slice(0,-1).reduce((node,key)=>node[key],editable);
 target[path.at(-1)]=value;
 queueSave(s);
}
async function save(retry=false,s=current(),onConfirmed){
 if(!s||!owned(s)&&!host().sameScope(s))return;
 const p=state(s);clearTimeout(p.saveTimer);if(p.saving||p.pending&&!retry||p.conflict)return;
 const previous=p.pending;
 if(!p.pending){if(!p.draft)return;p.pending={operation_id:crypto.randomUUID(),reference:s.reference,base_revision:p.data.source_revision,asset:structuredClone(p.draft)};}
 const restoring=!!p.pending.restore_revision;
 try{persist(s);}catch{
  p.error=restoring?'pipelineSettings.restoreStorageFailed':previous?'pipelineEditor.draftStorageFailed':'pipelineEditor.saveStorageFailed';
  if(restoring)p.retry=true;
  p.pending=previous;if(owned(s))render();return;
 }
 p.saving=restoring?'restore':'save';p.error='';p.validationError='';if(owned(s))render();
 try{
  if(RunTeamsWorkState.pending)await RunTeamsWorkState.flush(storageKey(s));
  if(!owned(s)&&!host().sameScope(s))return;
  const result=await host().request('edit',p.pending);
  if(typeof result?.revision!=='string'||!result.revision||!result.pipeline)throw Error('Unconfirmed pipeline edit');
  if(!owned(s)){
   if(host().sameScope(s)){
    const saved=JSON.parse(RunTeamsWorkState.getItem(storageKey(s))||'null');
    if(saved?.pending?.operation_id===p.pending.operation_id){
     RunTeamsWorkState.removeItem(storageKey(s));
     p.pending=null;p.draft=null;
    }
   }
   return;
  }
  if(result.pipeline){
   s.data={...s.data,source_revision:result.revision,pipeline:result.pipeline,name:result.pipeline.name};
   render();
  }
  confirmEdit(p,result);
  persist(s);onConfirmed?.();await refreshCommitted(s);}
 catch(error){
  if(owned(s)){
   if(!p.pending)p.error=restoring?'pipelineSettings.restoredRefreshFailed':'pipelineEditor.savedRefreshFailed';
   else if(error.confirmedReply&&error.code!=='operation_unknown'){
    p.pending=null;p.unknown=false;p.retry=false;p.error=restoring?'pipelineSettings.restoreRejected':'pipelineEditor.saveRejected';p.validationError=error.message;
    if(error.message.includes('更新'))p.conflict=true;
   }else{p.unknown=true;p.retry=false;p.error=restoring?'employeeHistory.restoreUnconfirmed':'pipelineEditor.saveUnconfirmed';}
   persist(s);
  }
 }
 finally{p.saving=false;if(p.pending&&!owned(s))p.unknown=true;if(owned(s))render();}
 // A lost reply is looked up at once.
 if(p.pending&&p.unknown&&!p.retry&&owned(s)&&current()===s)await receipt();
}
async function rename(name,original){
 const s=current(),p=s&&state(s);
 const guardDraft=()=>{
  if(!p||p.saving||p.draft||p.pending||RunTeamsWorkState.getItem(storageKey(s)))
   throw Object.assign(Error('请先在团队设置中处理未保存的修改。'),{pipelineRenameKey:'renameDraft'});
 };
 guardDraft();
 const loaded=await read(s);
 if(!owned(s))return;
 if(!loaded)throw Error(p.error||'无法读取团队设置。');
 guardDraft();
 if(p.data.asset.pipeline.name!==original)throw Object.assign(Error('团队名称已在其他窗口更新，请重新编辑。'),{pipelineRenameKey:'renameConflict'});
 const asset=draft();if(!asset)throw Object.assign(Error('当前团队名称不可编辑。'),{pipelineRenameKey:'renameUnavailable'});
 asset.pipeline.name=name;
 await save();
 if(owned(s)&&p.draft){
  const [pipelineRenameKey,copy]=p.pending?
   ['renamePending','请在团队设置中检查名称。']:['renameRejected','无法更改团队名称。可在团队设置中继续编辑。'];
  throw Object.assign(Error(copy),{pipelineRenameKey});
 }
}
async function receipt(){const s=current(),p=s&&state(s);if(!p?.pending||p.saving)return;const focused=document.activeElement?.matches?.('[data-pipeline-recovery]');
 if(p.retry){p.unknown=false;await save(true);focusAfterSettingsAction(s,focused);return;}
 const restoring=!!p.pending.restore_revision;p.saving=restoring?'checkRestore':'check';p.error='';render();
 try{const r=await host().request('edit-operation',{reference:s.reference,operation_id:p.pending.operation_id});if(!owned(s))return;
  if(r?.state==='confirmed'&&typeof r.result?.revision==='string'&&r.result.revision){
   confirmEdit(p,r.result);persist(s);await refreshCommitted(s);
  }else if(r?.state==='unknown'){p.retry=true;p.error=restoring?'pipelineSettings.restoreReceiptMissing':'pipelineEditor.receiptMissing';}
  else p.error=restoring?'pipelineSettings.restoreReceiptFailed':'pipelineEditor.receiptFailed';}
 catch{if(owned(s))p.error=p.pending?(restoring?'pipelineSettings.restoreReceiptFailed':'pipelineEditor.receiptFailed'):(restoring?'pipelineSettings.restoredRefreshFailed':'pipelineEditor.savedRefreshFailed');}finally{p.saving=false;if(p.pending&&!owned(s))p.unknown=true;if(owned(s)){render();focusAfterSettingsAction(s,focused);}}
}
function cancel(){const s=current();if(!s||state(s).pending)return;const p=state(s);clearTimeout(p.saveTimer);p.draft=null;p.conflict=false;p.error='';p.validationError='';persist(s);void read(s);}
// Only edit the rendered Markdown when converting it back reproduces the source.
// Other syntax (tables, links, nested lists, etc.) keeps its original Markdown.
function standardMarkdown(root){
 function inline(node){
  if(node.nodeType===Node.TEXT_NODE)return node.data;
  const text=Array.from(node.childNodes,inline).join('');
  switch(node.tagName){
   case 'STRONG':return text?'**'+text+'**':'';
   case 'EM':return text?'*'+text+'*':'';
   case 'CODE':return text?'`'+text+'`':'';
   case 'BR':return '\n';
   case 'DIV':return '\n'+text;
   default:return text;
  }
 }
 const blocks=[];
 for(const node of root.childNodes){
  if(node.nodeType===Node.TEXT_NODE&&node.data==='\n')continue;
  if(node.matches?.('ol,ul')){
   blocks.push(Array.from(node.children,(li,index)=>{
    const text=inline(li),marker=node.tagName==='OL'?(node.start+index)+'. ':'- ';
    return text.trim()?marker+text:text;
   }).join('\n'));
  }else{
   const prefix=/^H[1-6]$/.test(node.tagName)?'#'.repeat(Number(node.tagName[1]))+' ':'';
   const text=inline(node);
   blocks.push(text.trim()?prefix+text:text);
  }
 }
 return blocks.join('\n\n');
}
function fitStandard(input){
 if(input.tagName!=='TEXTAREA'||CSS.supports('field-sizing:content'))return;
 input.style.height='auto';
 input.style.height=input.scrollHeight+'px';
}
function editStandard(event){
 if(event.type==='keydown'&&!['Enter',' '].includes(event.key)||event.target.closest('a,input,button,textarea'))return;
 const s=current(),p=s&&state(s);
 if(S.sel?.id!=='settings'||!p?.data||s.data.ui.mode!=='creator'||p.settingsEdit||p.draft||p.pending||p.saving||p.commitRefresh||p.conflict)return;
 event.preventDefault();
 const value=p.data.asset.pipeline.team_standard||'',view=event.currentTarget;
 const formatted=!!value&&!view.querySelector(':not(p,h1,h2,h3,h4,h5,h6,ul,ol,li,strong,em,code,br),li :is(ul,ol)')&&
  standardMarkdown(view)===value;
 p.settingsEdit={base:p.data,value,formatted};
 render();
 const input=document.getElementById('source_pipeline_setting_standard');
 if(!input)return;
 fitStandard(input);
 input.focus({preventScroll:true});
 if(!formatted||!event.detail)return;
 const {clientX:x,clientY:y}=event;
 const caret=document.caretPositionFromPoint?.(x,y);
 const range=!caret&&document.caretRangeFromPoint?.(x,y);
 const node=caret?.offsetNode??range?.startContainer;
 if(node&&input.contains(node))window.getSelection().collapse(node,caret?.offset??range.startOffset);
}
function updateStandard(input){
 const s=current(),edit=s&&state(s).settingsEdit;
 if(!edit||S.sel?.id!=='settings')return;
 edit.value=edit.formatted?standardMarkdown(input):input.value;
 fitStandard(input);
}
async function finishStandard(submit){
 const s=current(),p=s&&state(s),edit=p?.settingsEdit,selection=S.sel;
 if(selection?.id!=='settings'||!edit)return;
 const value=edit.value.trim(),original=edit.base.asset.pipeline.team_standard||'';
 if(submit&&(s.data.ui.mode!=='creator'||p.draft&&!edit.rejected||p.pending||p.saving||p.commitRefresh||!p.data))return;
 p.settingsEdit=null;
 if(submit&&value!==original.trim()){
  const asset=structuredClone(edit.base.asset);
  if(value)asset.pipeline.team_standard=value;
  else delete asset.pipeline.team_standard;
  p.draft=asset;
  if(p.data.source_revision===edit.base.source_revision){
   await save();
   if(p.draft===asset&&!p.pending&&!p.conflict&&p.error==='pipelineEditor.saveRejected'){
    p.settingsEdit={...edit,rejected:true,formatted:false};
    if(owned(s)&&S.sel===selection)render();
   }
  }else{
   p.data=edit.base;p.conflict=true;
   try{persist(s);}catch{p.error='pipelineEditor.saveStorageFailed';}
   render();
  }
 }else if(edit.rejected)cancel();else render();
 if(!submit&&owned(s)&&S.sel===selection)document.getElementById('source_pipeline_edit_standard')?.focus({preventScroll:true});
}
function standardEditor(p){
 const edit=p.settingsEdit;
 const id='source_pipeline_setting_standard';
 const error=edit.rejected?(p.validationError?RunTeamsLocale.errorText(p.validationError):RunTeamsLocale.t('pipelineEditor.saveRejected')):'';
 const attrs=`id="${id}" aria-label="编辑团队规范" data-app-i18n-aria-label="assetOverview.editStandard"
  ${error?`aria-invalid="true" aria-describedby="${id}_error"`:''}
  oninput="RunTeamsSourcePipelinePanels.updateStandard(this)"
  onblur="RunTeamsSourcePipelinePanels.finishStandard(true)"
  onkeydown="if(event.key==='Escape'&&!event.isComposing){event.preventDefault();event.stopPropagation();RunTeamsSourcePipelinePanels.finishStandard(false)}"`;
 // Marked separates block tags with newlines. Plaintext editing would show them as extra rows.
 const input=edit.formatted?
  `<div ${attrs} class="overview-standard markdown-compact overview-standard-input" contenteditable="plaintext-only" role="textbox" aria-multiline="true">${renderMarkdown(edit.value).replace(/>\n(?=<|$)/g,'>')}</div>`:
  `<textarea ${attrs} class="overview-standard overview-standard-input" rows="1" placeholder="尚未填写团队规范。" data-app-i18n-placeholder="pipelineSettings.empty">\n${esc(edit.value)}</textarea>`;
 return input+(error?`<p id="${id}_error" class="field-error" role="alert">${esc(error)}</p>`:'');
}
function settingsContent(s,p,asset){
 const employees=p.data.employees;
 const configuration=RunTeamsEmployeeConfiguration,selection=S.sel;
 const own=asset.configuration?.groups?.some(group=>group.fields.length)?ownConfigurationEntry(s):null;
 const memberEntries=employees.filter(employee=>employee.positions.length&&employee.field_count&&!employee.error).map(employee=>memberConfigurationEntry(s,employee));
 const entries=[...(own?[own]:[]),...memberEntries];
 requestAnimationFrame(()=>{
  if(owned(s)&&S.sel===selection)configuration.mountGroup(entries,selection,selection.configurationSnapshot,p.loading);
 });
 const ownFields=own?configuration.groupParts(own.key,{name:'团队自身',labelKey:'pipelineSettings.own'}):'';
 const memberFields=memberEntries.map(entry=>configuration.groupParts(entry.key,{...entry.record,qualifyGroups:entries.length>1})).join('');
 const fields=ownFields+memberFields;
 return fields?`<div class="settings-section-stack">${fields}</div>`:'';
}
function drawer(){const s=current();if(!s)return '';const p=state(s),positionKey=S.sel?.id==='position'?S.sel.positionKey:null,asset=p.draft||p.data?.asset,locked=s.data.ui.mode!=='creator'||!!p.pending||p.saving||p.commitRefresh;
 const settingsLoading=(p.loading||!positionKey)&&!p.data&&!asset&&!p.error;
 const editingRejectedStandard=!positionKey&&p.settingsEdit?.rejected;
 let body=settingsLoading?RunTeamsSkeletons.region(positionKey?'position-settings':'overview-configuration',undefined,'pipelineSettings.loading'):'';
 if(asset){
  if(positionKey)body+=positionMarkup(asset,positionKey,locked||p.conflict);
  else body+=settingsContent(s,p,asset);
 }
 if(p.conflict)body+='<div class="configuration-conflict" role="alert" data-app-i18n="pipelineEditor.conflict">源码已在其他位置更新，你的输入已保留。取消本次修改后可读取最新定义。</div>';
 if(p.commitRefresh&&!p.saving){
  const key=p.commitRefresh==='restore'?'pipelineSettings.restoredRefreshFailed':'pipelineEditor.savedRefreshFailed';
  body+=RunTeamsLoadFailure.markup({variant:asset?'local':'section',title:RunTeamsLocale.t(key),titleKey:key,
   retry:'RunTeamsSourcePipelinePanels.retryCommittedRefresh()',label:'重新加载团队',labelKey:'pipelineSettings.retryRefresh'});
 }
 else if(!editingRejectedStandard){
  if(/^(pipelineEditor|pipelineSettings|employeeHistory)\./.test(p.error))body+=`<p class="field-error" role="alert" data-app-i18n="${esc(p.error)}">${esc(RunTeamsLocale.t(p.error))}</p>`;
  else if(p.error)body+=RunTeamsLoadFailure.markup({variant:asset?'local':'section',title:'无法读取团队设置',titleKey:'pipelineSettings.failed',labelKey:'employeeHistory.retry',busyLabelKey:'pipelineSettings.loading',error:p.error,retry:'RunTeamsSourcePipelinePanels.read()'});
 }
 if(!editingRejectedStandard){
  if(p.validationError)body+=`<p class="field-error" role="alert">${esc(globalThis.RunTeamsLocale?.errorText?.(p.validationError)??p.validationError)}</p>`;
  body+=settingsActions(p);
 }
 if(!positionKey){
  const overview=RunTeamsAssetOverview,sel=S.sel,pipeline=asset?.pipeline||s.data.pipeline||{};
  const standard=pipeline.team_standard||'',creator=s.data.ui.mode==='creator';
  const editingStandard=creator&&!!p.settingsEdit;
  const editable=creator&&asset&&!locked&&!p.conflict&&!p.settingsEdit&&!p.draft;
  const description=asset?asset.description||'':s.data.description||'';
  const descriptionSource=editable&&s.reference?.schema==='runteams.local-pipeline-reference/1'?
   {kind:'pipeline',id:s.reference.source_id,entry:s.reference.pipeline_source,revision:p.data.source_revision}:null;
  let standardSection='';
  if(standard||creator){
   const id='overview-team-standard',collapsedSections=sel.standardSections??=new Set([id]);
   if(editingStandard)collapsedSections.delete(id);
   const editAttrs=editable?'id="source_pipeline_edit_standard" role="button" tabindex="0" aria-label="编辑团队规范" data-app-i18n-aria-label="assetOverview.editStandard" onclick="RunTeamsSourcePipelinePanels.editStandard(event)" onkeydown="RunTeamsSourcePipelinePanels.editStandard(event)"':'';
   const body=editingStandard?standardEditor(p):
    `<div class="overview-standard markdown-compact" ${editAttrs}>${standard?renderMarkdown(standard):'<span data-app-i18n="pipelineSettings.empty">尚未填写团队规范。</span>'}</div>`;
   standardSection=RunTeamsEmployeeDrawerHeader.section({
    id,collapsedSections,body,title:'<span data-app-i18n="pipelineSettings.standards">团队规范</span>',
    className:'overview-section overview-team-standard',action:'RunTeamsSourcePipelinePanels.toggleStandard',disabled:editingStandard
   });
  }
  const version=creator?p.data?.version:s.data.installed_version||p.data?.version;
  const publication=window.RunTeamsHost?.pipeline?.overviewAction?.(s);
  const extras=s.data.programs_available?RunTeamsCreatorWork.controls(host().workContext()):'';
  // A team installed from the market is not the user's to publish.
  const sample=creator&&s.reference?.schema==='runteams.local-pipeline-reference/1'?window.RunTeamsWorkSample?.markup({kind:'pipeline',sourceId:s.reference.source_id,entry:s.reference.pipeline_source})||'':'';
  const guide=creator&&!window.RunTeamsMarketPublish&&window.RunTeamsGuideEditor?.section('pipeline',s.reference?.source_id,s.reference?.pipeline_source);
  return overview.shell({sample:sample+(guide||''),title:pipeline.name||s.data.name,description:description||(!descriptionSource&&creator?stageCopy('pipelineSettings.descriptionEmpty','尚未填写说明。'):''),
   descriptionId:description||descriptionSource?'pipeline-overview-description':'',descriptionSource,
   standardSection,avatar:host().pipelineIcon(s,false),
   examples:(creator&&s.reference?.schema==='runteams.local-pipeline-reference/1'&&
    RunTeamsAssetQuestions.markup('pipeline',s.reference.source_id,s.reference.pipeline_source,s.data.source_revision,s.data.pipeline?.quick_questions||[]))||host().quickQuestionChips(s),
   interfaces:RunTeamsAssetOverview.pipelineInterfaces(p.data),configuration:body,records:RunTeamsWorkRecords.taskResults(s.data.workflows||[],s.reference).results,
   version,versionLoading:settingsLoading,
   publication:publication&&{...publication,id:publication.platformId,action:'RunTeamsSourcePipelinePanels.overviewVersion()'},extras:extras+(window.RunTeamsHost?.pipeline?.overviewPopover?.(s)||'')});
 }
 return detailDrawerShell({className:'employee-configuration-drawer source-pipeline-settings-drawer node-detail-drawer core-position-detail-drawer',
  header:positionHeader(s,asset,positionKey),body,bodyClass:'employee-configuration-body',
  attrs:`data-pipeline-editor-owner="${esc(host().key(s.reference))}" aria-label="岗位详情" data-app-i18n-aria-label="pipelineSettings.position"`});
}
const settingsBusyCopy={
 restore:['employeeHistory.restoring','正在恢复版本'],
 checkRestore:['employeeHistory.checkingRestore','正在读取恢复结果'],
 refresh:['pipelineSettings.refreshing','正在刷新团队']
};
function settingsActions(p){
 if(p.saving){
  if(p.saving==='save'||p.saving==='check')return '';
  const [key,label]=settingsBusyCopy[p.saving];
  return `<div class="configuration-save configuration-save-inline"><span role="status" data-app-i18n="${key}">${label}</span></div>`;
 }
 if(p.pending){
  const restoring=!!p.pending.restore_revision;
  const [statusKey,status]=restoring?['pipelineSettings.restorePending','恢复结果待确认']:['pipelineEditor.savePending','保存结果待确认'];
  const [actionKey,action]=restoring?(p.retry?['employeeHistory.retryRestore','重试恢复']:['employeeHistory.checkRestore','重试']):
   p.retry?['pipelineEditor.retrySave','重试原保存']:['pipelineEditor.checkSave','重试'];
  return `<div class="configuration-save configuration-save-inline">${restoring&&p.retry?'':`<span data-app-i18n="${statusKey}">${status}</span>`}<button class="btn" type="button" data-pipeline-recovery onclick="RunTeamsSourcePipelinePanels.receipt()" data-app-i18n="${actionKey}" aria-label="${action}" data-app-i18n-aria-label="${actionKey}">${action}</button></div>`;
 }
 if(p.commitRefresh)return '';
 return p.draft&&(p.error||p.conflict)?`<div class="configuration-save configuration-save-inline"><button class="btn" type="button" onclick="RunTeamsSourcePipelinePanels.cancel()" data-app-i18n="employeeSettings.cancel">取消</button>${p.conflict?'':'<button class="btn" type="button" onclick="RunTeamsSourcePipelinePanels.save()" data-app-i18n="employeeHistory.retry">重试</button>'}</div>`:'';
}
function memberConfigurationEntry(s,e){
 return {key:'pipeline-config:'+JSON.stringify(s.reference)+':'+e.source,record:{name:e.name},source:{id:s.reference.source_id,path:e.source,reference:e.reference},pipeline_reference:s.reference,pipeline_name:s.data.name,configurationRevision:e.revision};
}
function positionConfigurationEntry(s,position){
 if(position?.kind!=='employee')return null;
 const member=memberFor(state(s),position);
 return member&&(member.field_count||member.error||member.reference)?memberConfigurationEntry(s,member):null;
}
function openPositionConfiguration(s){
 const selection=S.sel,p=state(s);
 if(selection?.type!=='source-pipeline'||selection.id!=='position')return;
 const position=p.data?.asset.pipeline.positions.find(row=>row.key===selection.positionKey);
 const entry=positionConfigurationEntry(s,position);
 if(entry)void RunTeamsEmployeeConfiguration.mountInline(entry,selection);
}
function ownConfigurationEntry(s){
 return {key:'pipeline-own-config:'+JSON.stringify(s.reference),record:{name:s.data.name},pipeline_reference:s.reference,pipeline_name:s.data.name,pipeline_own:true,configurationRevision:state(s).data?.source_revision};
}
async function configurationRequest(session,method,body,receipt){const ref=session.entry.pipeline_reference;
 const command={reference:ref,...(session.entry.pipeline_own?{}:{employee_source:session.entry.source.path}),action:receipt?'receipt':method==='POST'?'save':'read',...(receipt?{operation_id:session.pending.operation_id}:body?Object.fromEntries(Object.entries(body).filter(([k])=>k!=='employee_source')):{})};
 return host().request(session.entry.pipeline_own?'configuration':'employee-configuration',command);
}
async function loadSettingsData(s){
 const p=state(s);
 if(!p.data){try{const saved=JSON.parse(RunTeamsWorkState.getItem(storageKey(s))||'null');if(saved){Object.assign(p,saved);if(p.pending)p.unknown=true;else if(p.draft)p.error='pipelineEditor.unsaved';}}catch(error){p.error='上次输入暂时无法读取。';}}
 return read(s);
}
function teamRoleChoices(employees){
 return employees.flatMap(member=>(member.skills||[]).map(skill=>({memberRef:member.member_ref,
  employeeName:member.name,reference:member.reference,skill})));
}
const stagePresets=[['pool','待定','pipelineBoard.stagePending'],['done','完成','pipelineEditor.stateDone'],['dropped','放弃','pipelineBoard.stageAbandoned']];
const stageTrigger=()=>document.querySelector('.source-pipeline-add-stage');
const stageCopy=(key,fallback)=>RunTeamsLocale.t(key,{},fallback);
function dismissMenuOnPageScroll(menu,close){
 // Menu lists and their submenus scroll independently of the page.
 const scroll=event=>{
  if(menu.contains(event.target)||menu._nestedTarget?.(event.target))return;
  cleanup();
  close();
 };
 const observer=new MutationObserver(()=>{if(!menu.isConnected)cleanup();});
 function cleanup(){
  cancelAnimationFrame(frame);
  window.removeEventListener('scroll',scroll,true);
  observer.disconnect();
 }
 // Let any scrolling that revealed the trigger finish before listening.
 const frame=requestAnimationFrame(()=>{
  if(menu.isConnected)window.addEventListener('scroll',scroll,{capture:true,passive:true});
 });
 observer.observe(menu.parentNode,{childList:true});
}
function routeConditionCaption(pipeline,when='completed'){
 const labels={
  completed:['pipelineEditor.routeAfterCompletion','完成后'],approved:['pipelineEditor.routeApproved','通过'],rejected:['pipelineEditor.routeRejected','退回'],
  failed:['pipelineEditor.routeFailed','失败'],blocked:['pipelineEditor.routeBlocked','阻塞'],exception:['pipelineEditor.routeException','异常'],
  needs_human:['pipelineEditor.routeNeedsHuman','需要人工'],always:['pipelineEditor.routeAlways','兜底'],
 };
 if(when==='always'&&[STATUS_FIRST_ROUTING,'flow-order'].includes(pipeline.routing_policy))return stageCopy('pipelineEditor.completionFallbackWhen','未匹配时');
 return Object.hasOwn(labels,when)?stageCopy(...labels[when]):when.replace(/^outcome:/,'');
}
function stageConnections(pipeline){
 const {positions,edges}=pipeline,names=new Map([...positions,...(pipeline.states||[])].map(node=>[node.key,node.name]));
 const existing=edges.map((edge,index)=>({index,from:edge.from,when:edge.when||'completed',to:edge.to}));
 const free=positions.flatMap(position=>{
  const when=position.kind==='approval'?'approved':'completed';
  return existing.some(edge=>edge.from===position.key&&edge.when===when)?[]:[{from:position.key,when}];
 });
 return [...existing.filter(edge=>edge.to!==WAIT_FOR_INPUT),...free].map(edge=>{
  const from=names.get(edge.from),to=names.get(edge.to);
  const between=edge.to&&edge.to!==COMPLETE_HERE;
  const condition=routeConditionCaption(pipeline,edge.when);
  const handoff=edge.when==='completed'?RunTeamsLocale.t('pipelineBoard.onRoleDone',{from}):
   RunTeamsLocale.t('pipelineBoard.onRoleResult',{from,condition});
  return {...edge,placement:RunTeamsLocale.t(between?'pipelineBoard.insertBetween':'pipelineBoard.insertAfter',{from,to}),
   condition:edge.to===COMPLETE_HERE?RunTeamsLocale.t('pipelineBoard.endAtNewRole',{handoff}):handoff};
 });
}
function connectStage(pipeline,key,kind,connection){
 if(connection.index===undefined){
  pipeline.edges.push({from:connection.from,to:key,when:connection.when});
  return;
 }
 const edge=pipeline.edges[connection.index];
 const next={from:key,to:edge.to,when:kind==='approval'?'approved':'completed'};
 edge.to=key;
 pipeline.edges.push(next);
}
async function addStageMenu(trigger){
 const s=current();
 if(!owned(s)||!s?.data||s.error||s.view==='conversation'||s.data.ui.mode!=='creator')return;
 const existing=document.getElementById('sourcePipelineAddStage');
 if(existing){existing.querySelector('[data-stage-close]').click();return;}
 const p=state(s);
 if(p.draft||p.pending||p.saving||p.commitRefresh)return settings();
 closeTransientMenus();
 let nodes=false,ready=false,failed=false,observer,anchor=trigger,connections=[],routing=null;
 let scrollList,submittedKey,actionButton,choices=[],revision;
 function updateListFade(){
  if(!scrollList)return;
  const {scrollTop,scrollHeight,clientHeight}=scrollList;
  scrollList.toggleAttribute('data-fade-top',scrollTop>1);
  scrollList.toggleAttribute('data-fade-bottom',scrollHeight-clientHeight-scrollTop>1);
 }
 const listResize=new ResizeObserver(updateListFade);
 const positionAnchor={
  getBoundingClientRect:()=>anchor.getBoundingClientRect(),
  contains:target=>anchor.contains(target),
 };
 const {menu,close}=openNestedMenu(trigger,[],{id:'sourcePipelineAddStage',placement:'below-start',positionAnchor,onClose:()=>{
  observer.disconnect();listResize.disconnect();
  anchor.classList.remove('menu-trigger-active');
  anchor.setAttribute('aria-haspopup','dialog');
  anchor.setAttribute('aria-expanded','false');
  if(document.activeElement===document.body)anchor.focus({preventScroll:true});
 }});
 dismissMenuOnPageScroll(menu,close);
 const updateAnchor=()=>{
  const button=stageTrigger();
  if(!owned(s)||!button||s.view==='conversation'||s.error||s.data.ui.mode!=='creator'){close();return;}
  anchor=button;
  anchor.setAttribute('aria-haspopup','dialog');
  anchor.setAttribute('aria-expanded','true');
 };
 trigger.setAttribute('aria-haspopup','dialog');
 menu.className='draft-column-popover source-pipeline-add-picker opening';
 menu.setAttribute('role','dialog');
 menu.setAttribute('aria-label',stageCopy('pipelineBoard.addStage','添加环节'));
 menu.addEventListener('scroll',event=>{if(event.target===scrollList)updateListFade();},{capture:true,passive:true});
 observer=new MutationObserver(updateAnchor);
 observer.observe(document.getElementById('rgBody'),{childList:true,subtree:true});
 const active=()=>menu.isConnected&&owned(s)&&!s.error&&s.data.ui.mode==='creator'&&s.view!=='conversation';
 const title='<header><b data-app-i18n="pipelineBoard.addStage">添加环节</b><button type="button" data-stage-close aria-label="关闭弹窗" data-app-i18n-aria-label="employeeSettings.closeDialog">'+ICON('x')+'</button></header>';
 const createButton=(type,attrs='')=>`<button class="draft-picker-create-worker" type="${type}" ${attrs}>${ICON('plus')}<span data-app-i18n="pipelineBoard.stageCreate">创建</span></button>`;
 const marker=added=>added?'<em data-app-i18n="pipelineBoard.stageAdded">已添加</em>':ICON('chev');
 function rolesMarkup(){
  const loading=!ready;
  const directory=RunTeamsEmployeeDirectory,asset=p.data?.asset;
  const records=new Map();
  for(const entry of directory.current()){
   for(const ref of directory.references(entry))records.set(directory.referenceKey(ref),entry.record);
  }
  const rows=loading?'':choices.map((choice,index)=>{
   const record=records.get(directory.referenceKey(choice.reference));
   const added=asset.pipeline.positions.some(position=>position.skill_key===choice.skill.key&&position.employee_ref===choice.memberRef);
   const filter=[choice.employeeName,choice.skill.name].join(' ').toLocaleLowerCase();
   return `<button class="draft-picker-row${added?' added':''}" type="button" data-stage-choice="${index}" data-stage-filter="${esc(filter)}">${workerAvatarMarkup(record)}<span class="draft-picker-copy"><b>${esc(choice.employeeName)}</b><small>${esc(choice.skill.name)}</small></span>${marker(added)}</button>`;
  }).join('');
  const noMatches=rows?`<div data-stage-no-results hidden>${RunTeamsEmptyStates.markup('employeeChoices',{title:'没有匹配的员工',titleKey:'pipelineBoard.noStageMatches'})}</div>`:'';
  const errors=(p.data?.employees||[]).filter(member=>member.error);
  const status=errors.length?RunTeamsLoadFailure.markup({variant:'local',titleKey:'pipelineEditor.choicesFailed',title:'无法载入员工和技能',labelKey:'employeeHistory.retry',error:errors.map(member=>member.name+'：'+member.error).join('\n'),retry:'RunTeamsSourcePipelinePanels.read()'}):
   !choices.length?RunTeamsEmptyStates.markup('employeeChoices',{titleKey:'pipelineBoard.noStageEmployees'}):'';
  const list=loading?RunTeamsSkeletons.region('pipeline-stage-employees',3,'pipelineEditor.choicesLoading'):rows+noMatches+status;
  return `<div class="draft-picker-search-row"><label class="draft-picker-search rt-search-field rt-search-field--compact">${ICON('search')}<input type="search" data-stage-search ${loading?'disabled':''} placeholder="搜索员工" aria-label="搜索员工" autocomplete="off" data-app-i18n-placeholder="pipelineBoard.searchStages" data-app-i18n-aria-label="pipelineBoard.searchStages"></label><button type="button" class="draft-picker-create-worker" data-stage-team-member>${ICON('plus')}<span data-app-i18n="pipelineBoard.addTeamMember">添加成员</span></button></div><div class="draft-picker-list">${list}</div>`;
 }
 function nodesMarkup(){
  const existing=new Set((p.data.asset.pipeline.states||[]).map(state=>state.kind));
  const rows=stagePresets.map(([kind,label,key])=>{
   const added=existing.has(kind);
   return `<button class="draft-picker-row state-row k-${kind}${added?' added':''}" type="button" data-stage-kind="${kind}"><i class="draft-state-dot"></i><span class="draft-picker-copy"><b data-app-i18n="${key}">${label}</b></span>${marker(added)}</button>`;
  }).join('');
  return `<form class="draft-picker-search-row"><label class="draft-picker-search rt-search-field rt-search-field--compact">${ICON('search')}<input type="search" name="stageName" required maxlength="160" aria-label="状态名称" data-app-i18n-aria-label="pipelineBoard.customStage" placeholder="状态名称" data-app-i18n-placeholder="pipelineBoard.customStage" autocomplete="off"></label>${createButton('submit')}</form><div class="draft-picker-list state-list"><button class="draft-picker-row state-row approval-row" type="button" data-stage-kind="approval"><i class="draft-state-dot approval"></i><span class="draft-picker-copy"><b data-app-i18n="pipelineBoard.stageApproval">审批</b></span>${ICON('chev')}</button>${rows}</div>`;
 }
 function placementForm(){
  const rows=connections.map((edge,index)=>`<label class="stage-placement-option"><input type="radio" name="connection" value="${index}" required data-stage-connection><span><b>${esc(edge.placement)}</b><small>${esc(edge.condition)}</small></span></label>`).join('');
  const question=RunTeamsLocale.t('pipelineBoard.placeStage',{name:routing.name});
  const choices=rows?`<fieldset><legend>${esc(question)}</legend><div class="stage-placement-list">${rows}</div></fieldset>`:
   '<p role="status" data-app-i18n="pipelineBoard.noPlacement">没有可放置的位置。请先在岗位详情中调整任务去向。</p>';
  return `<form class="source-pipeline-stage-route">${choices}<div class="source-pipeline-stage-route-actions"><button class="btn sm" type="button" data-stage-back data-app-i18n="shell.settingsBack">返回</button>${rows?'<button class="btn pri sm" type="submit" disabled data-app-i18n="pipelineBoard.add">添加</button>':''}</div></form>`;
 }
 function paint(){
  if(!active()||submittedKey)return;
  const tabs=`<div class="draft-picker-tabs" role="tablist" aria-label="环节类型" data-app-i18n-aria-label="pipelineBoard.stageTypes"><button type="button" role="tab" data-stage-tab="roles" aria-selected="${!nodes}" class="${nodes?'':'on'}" data-app-i18n="pipelineEditor.roles">岗位</button><button type="button" role="tab" data-stage-tab="nodes" aria-selected="${nodes}" class="${nodes?'on':''}" data-app-i18n="pipelineBoard.stageNodes">审批与状态</button></div>`;
  let content;
  if(routing){
   content=placementForm();
  }else if(!ready&&failed){
   content=RunTeamsLoadFailure.markup({variant:'section',title:'无法读取团队',titleKey:'pipelineBoard.readFailed',
    key:'pipeline-add-stage',retry:'void 0',busyLabelKey:'pipelineSettings.loading'});
  }else content=nodes?(ready?nodesMarkup():RunTeamsSkeletons.region('history',3,'pipelineBoard.loading')):rolesMarkup();
  menu.innerHTML=title+(routing?'':tabs)+`<div class="draft-picker-panel">${content}</div>`;
  const retry=menu.querySelector('[data-read-retry]');
  if(retry)retry.onclick=event=>RunTeamsLoadFailure.retry(retry,event,load);
  RunTeamsLocale.apply(menu);
  listResize.disconnect();
  scrollList=menu.querySelector('.draft-picker-list');
  if(scrollList){listResize.observe(scrollList);updateListFade();}
 }
 async function load(){
  ready=false;failed=false;routing=null;paint();
  await loadSettingsData(s);
  if(!active())return;
  if(p.draft||p.pending||p.saving||p.commitRefresh){close();return settings();}
  if(p.error||!p.data){failed=true;paint();return;}
  connections=stageConnections(p.data.asset.pipeline);
  choices=teamRoleChoices(p.data.employees);
  revision=p.data.source_revision;
  ready=true;paint();
  if(!submittedKey&&!nodes&&document.activeElement===document.body)menu.querySelector('[data-stage-search], [data-stage-tab="roles"]')?.focus({preventScroll:true});
 }
 function chooseStage(kind,options={}){
  if(!active()||!ready)return;
  if(p.data.asset.pipeline.routing_policy==='flow-order'||!p.data.asset.pipeline.positions.length)return commit(kind,options);
  if(connections.length===1)return commit(kind,options,connections[0]);
  routing={kind,options,name:options.name||options.choice.employeeName};paint();menu.querySelector('[data-stage-connection], [data-stage-back]')?.focus({preventScroll:true});
 }
 async function commit(kind,options,route=null){
  if(!active()||!ready||p.draft||p.pending||p.saving||p.commitRefresh||kind!=='states'&&!route&&p.data.asset.pipeline.routing_policy!=='flow-order'&&p.data.asset.pipeline.positions.length)return;
  if(revision!==p.data.source_revision)return load();
  const key=add(kind,options);
  if(key&&route)connectStage(p.draft.pipeline,key,kind,route);
  if(!key)return;
  submittedKey=key;
  await saveStage();
 }
 async function saveStage(){
  const selection=S.sel,sequence=_detailOpenSequence;
  menu.setAttribute('aria-busy','true');
  for(const control of menu.querySelectorAll('button:not([data-stage-close]),input'))control.disabled=true;
  const spinner=document.createElement('span');
  spinner.className='pipeline-run-spinner stage-save-spinner';spinner.setAttribute('aria-hidden','true');
  actionButton?.classList.add('stage-save-active');actionButton?.append(spinner);
  await save(false,s,()=>{
   if(!active())return;
   close();
   if(S.sel!==selection||_detailOpenSequence!==sequence)return;
   if(document.activeElement===document.body||document.activeElement===anchor){
    (document.querySelector(`.column-worker-title[data-position="${CSS.escape(submittedKey)}"]`)||stageTrigger())?.focus();
   }
  });
  if(!active())return;
  if(p.draft||p.pending||p.commitRefresh){
   menu.removeAttribute('aria-busy');
   spinner.remove();actionButton?.classList.remove('stage-save-active');
   menu.querySelector('.stage-save-feedback')?.remove();
   const reason=p.validationError?esc(globalThis.RunTeamsLocale?.errorText?.(p.validationError)??p.validationError):
    esc(stageCopy(p.error||'pipelineEditor.saveRejected','修改未生效。请检查后重试。'));
   const retry=p.draft&&!p.pending&&!p.conflict?'<button class="btn sm" type="button" data-stage-save-retry data-app-i18n="employeeHistory.retry">重试</button>':'';
   menu.insertAdjacentHTML('beforeend',`<div class="stage-save-feedback"><p role="alert">${reason}</p>${retry}<button class="btn sm" type="button" data-stage-settings data-app-i18n="pipelineSettings.title">团队设置</button></div>`);
   RunTeamsLocale.apply(menu.lastElementChild);
   menu.querySelector('[data-stage-save-retry],[data-stage-settings]')?.focus({preventScroll:true});return;
  }
 }
 menu.onclick=event=>{
  const button=event.target.closest('button');if(!button)return;
  if(button.matches('[data-stage-close]')){anchor.focus({preventScroll:true});close();return;}
  if(menu.getAttribute('aria-busy')==='true')return;
  actionButton=button;
  if(button.matches('[data-stage-save-retry]')&&active()&&!p.saving)return saveStage();
  if(button.matches('[data-stage-settings]')){close();return settings();}
  if(button.matches('[data-stage-team-member]')){close();return host().conversation(false,{draft:stageCopy('pipelineBoard.addTeamMemberDraft','我想给这个团队添加一名成员。')});}
  if(button.matches('[data-stage-back]')){routing=null;paint();menu.querySelector(nodes?'[name="stageName"]':'[data-stage-search]')?.focus({preventScroll:true});return;}
  if(button.dataset.stageTab){
   nodes=button.dataset.stageTab==='nodes';paint();
   (menu.querySelector(nodes?'[name="stageName"]':'[data-stage-search]')||menu.querySelector(`[data-stage-tab="${button.dataset.stageTab}"]`))?.focus({preventScroll:true});return;
  }
  if(button.dataset.stageChoice!==undefined)return chooseStage('positions',{choice:choices[Number(button.dataset.stageChoice)]});
  const kind=button.dataset.stageKind,preset=stagePresets.find(([value])=>value===kind);
  if(kind==='approval')return chooseStage('approval',{name:stageCopy('pipelineBoard.stageApproval','审批')});
  if(preset){
   const existing=p.data.asset.pipeline.states?.find(state=>state.kind===kind);
   if(!existing)return commit('states',{stateKind:kind,name:stageCopy(preset[2],preset[1])});
   close();document.querySelector(`.column-worker-title[data-position="${CSS.escape(existing.key)}"]`)?.focus();
  }
 };
 menu.oninput=event=>{
  if(event.target.matches('[data-stage-connection]')){
   event.target.form.querySelector('[type="submit"]').disabled=false;return;
  }
  if(!event.target.matches('[data-stage-search]'))return;
  const term=event.target.value.trim().toLocaleLowerCase();
  const rows=[...menu.querySelectorAll('[data-stage-filter]')];
  for(const row of rows)row.hidden=!row.dataset.stageFilter.includes(term);
  const noMatches=menu.querySelector('[data-stage-no-results]');
  if(noMatches)noMatches.hidden=rows.some(row=>!row.hidden);
  updateListFade();
 };
 menu.onsubmit=event=>{
  event.preventDefault();
  if(submittedKey)return;
  actionButton=event.submitter||event.target.querySelector('[type="submit"]');
  if(routing){const route=connections[event.target.querySelector('[data-stage-connection]:checked')?.value];if(route)void commit(routing.kind,routing.options,route);return;}
  const input=event.target.elements.stageName,name=input.value.trim();
  if(name)void commit('states',{stateKind:'pool',name});
 };
 menu.onkeydown=event=>{if(event.key!=='Escape')event.stopPropagation();};
 paint();menu.querySelector('[data-stage-tab="roles"]')?.focus({preventScroll:true});
 await load();
}
const defaultTone=kind=>({done:'green',dropped:'red',pool:'gray'})[kind]||'default';
// Record-only completion remains available through the original records view.
// Never hide an unfinished or failed run even if its cursor is on that state.
const boardColumns=s=>[...s.data.pipeline.positions,...(s.data.pipeline.states||[])].filter(column=>
 column.kind!=='done'||column.records_only!==true||s.data.workflows.some(row=>row.cursor_key===column.key&&row.state!=='completed'));
const boardKey=s=>'runteams.pipeline-board:'+s.storageScope+':'+JSON.stringify(s.reference);
function boardPreferences(s){
 if(!s.boardPreferences){
  try{
   const key=boardKey(s),storage=RunTeamsHost.workspace.boardStorage(),native=storage?.getItem(key);
   const raw=native??workspaceBusinessStorage.getItem(key);
   s.boardPreferences=JSON.parse(raw||'{}')||{};
   if(storage&&native==null&&raw)storage.setItem(key,raw).catch(()=>boardSaveError(s));
  }
  catch(error){s.boardPreferences={};}
 }
 return s.boardPreferences;
}
function boardSaveError(s){if(owned(s))toast('无法保存看板显示设置。请重试。','err','pipelineBoard.displaySaveFailed');}
function saveBoard(s,patch){
 if(!owned(s))return;
 const next={...boardPreferences(s),...patch};
 try{
  const key=boardKey(s),value=JSON.stringify(next);
  const storage=RunTeamsHost.workspace.boardStorage()||workspaceBusinessStorage;
  const saved=storage.setItem(key,value);
  if(!saved&&storage.getItem(key)!==value)throw Error('显示设置写入未确认');
  s.boardPreferences=next;
  saved?.catch?.(()=>{
   if(s.boardPreferences!==next)return;
   s.boardPreferences=null;
   if(owned(s)){render();boardSaveError(s);}
  });
 }
 catch(error){boardSaveError(s);}
 render();
}
function columnName(s,column){
 if(column?.kind!=='employee'||!s.data.linked_employees?.[column.employee_ref])return column?.name;
 return columnEmployee(s,column)?.record?.name||column.name;
}
function columns(s,includeHidden=false,sharedOnly=false){
 const prefs=boardPreferences(s),hidden=prefs.hidden||[];
 const sharedOrder=s.panels?.draft?.pipeline?.board_order??s.data.pipeline.board_order??[];
 const sort=sharedOnly?'default':prefs.sort;
 const order=sort==='manual'&&prefs.order?.length?prefs.order:sharedOrder;
 const rows=boardColumns(s).map(row=>{const color=prefs.colors?.[row.key]||'';return {...row,name:columnName(s,row),color,tone:color||defaultTone(row.kind)};});
 if(sort==='name'||sort==='name-desc')rows.sort((a,b)=>a.name.localeCompare(b.name,'zh')*(sort==='name-desc'?-1:1));
 else if(order.length){
  const rank=new Map(order.map((key,index)=>[key,index]));
  rows.sort((a,b)=>(rank.get(a.key)??Infinity)-(rank.get(b.key)??Infinity));
 }
 return includeHidden?rows:rows.filter(row=>!hidden.includes(row.key)&&(!prefs.hideEmpty||s.data.workflows.some(work=>work.cursor_key===row.key)));
}
async function saveGroupOrder(s,order){
 if(!owned(s)||s.data.ui.mode!=='creator')return false;
 const p=state(s);
 if(!p.data&&!(await loadSettingsData(s))){
  if(owned(s))boardSaveError(s);
  return false;
 }
 if(!owned(s)||s.data.ui.mode!=='creator')return false;
 if(p.conflict||p.data?.source_revision!==s.data.source_revision||p.pending||p.saving||p.commitRefresh){
  toast('请先处理团队设置中待保存的修改。','info','pipelineGroup.pendingEdit');
  return false;
 }
 const asset=draft();if(!asset)return false;
 const graph=asset.pipeline;
 // Keep the slots of records-only columns omitted from the grouping menu.
 const keys=[...graph.positions,...(graph.states||[])].map(row=>row.key);
 const visible=new Set(order);
 const existing=[...new Set([...(graph.board_order||[]),...keys])].filter(key=>keys.includes(key));
 let index=0;
 graph.board_order=existing.map(key=>visible.has(key)?order[index++]:key);
 queueSave(s);
 return true;
}
function groupMenu(s,anchor,{focus=false}={}){
 const parent=anchor.closest('#popmenu');
 if(!parent||!owned(s))return;
 const existing=document.getElementById('sourcePipelineGroups');
 if(existing){if(focus)existing.querySelector('[data-sort]')?.focus({preventScroll:true});return;}
 let sortMenu=null;
 const {menu,close}=openNestedMenu(anchor,[],{id:'sourcePipelineGroups',variant:'columnAction',placement:'right',edgeAnchor:parent,dismissOutside:false,onClose:()=>{owner.disconnect();sortMenu?.close();delete parent._nestedTarget;parent.removeEventListener('pointerover',sibling);}});
 menu.classList.add('column-group-editor');
 parent._nestedTarget=target=>menu.contains(target)||!!sortMenu?.menu.contains(target);
 const owner=new MutationObserver(()=>{if(!parent.isConnected){owner.disconnect();close();}});
 owner.observe(parent.parentNode,{childList:true});
 const sibling=event=>{const item=event.target.closest('a[data-i]');if(item&&item!==anchor)close();};
 parent.addEventListener('pointerover',sibling);
 menu.dataset.appI18nAriaLabel='pipelineEditor.editGroup';
 menu.setAttribute('aria-label','编辑分组');
 const creator=s.data.ui.mode==='creator';
 const sharedFlow=creator&&s.data.pipeline.routing_policy==='flow-order';
 const sortOptions=[['default','团队默认顺序'],...(!creator||boardPreferences(s).sort==='manual'?[['manual','手动']]:[]),['name','按名称升序'],['name-desc','按名称降序']];
 let rows=[],hidden=[];
 function paint(){
  const prefs=boardPreferences(s);rows=columns(s,true,sharedFlow);hidden=prefs.hidden||[];
  menu.innerHTML=`<header><b data-app-i18n="pipelineGroup.groups">分组</b><button type="button" data-close data-app-i18n-aria-label="employeeSettings.closeDialog" aria-label="关闭弹窗">${ICON('x')}</button></header><section class="column-group-controls"><button type="button" class="column-group-sort" data-sort aria-haspopup="menu" aria-expanded="false"><span data-app-i18n="pipelineGroup.sort">排序方式</span><b data-app-i18n="pipelineGroup.${prefs.sort||'default'}">${sortOptions.find(([key])=>key===(prefs.sort||'default'))?.[1]||'团队默认顺序'}</b>${ICON('chev')}</button><label class="column-group-switch"><span data-app-i18n="pipelineGroup.hideEmpty">隐藏空分组</span><input type="checkbox" data-empty ${prefs.hideEmpty?'checked':''}><i><em></em></i></label></section><div class="column-group-list-head"><b data-app-i18n="pipelineGroup.${sharedFlow?'dragFlow':creator?'dragDefault':'visibility'}">${sharedFlow?'拖动调整流程顺序':creator?'拖动设置团队默认顺序':'显示'}</b><button type="button" data-all ${rows.length?'':'disabled'} data-app-i18n="pipelineGroup.${rows.every(row=>hidden.includes(row.key))?'showAll':'hideAll'}">${rows.every(row=>hidden.includes(row.key))?'全部显示':'全部隐藏'}</button></div><div class="column-group-list">${rows.map((row,i)=>`<div class="column-group-row${hidden.includes(row.key)?' is-hidden':''}" draggable="true" data-row="${i}"><span class="column-group-grip" aria-hidden="true">${ICON('grip')}</span><b class="column-group-name column-swatch-${esc(row.tone)}" title="${esc(row.name)}">${esc(row.name)}</b><button type="button" class="column-group-visibility" data-visible="${i}" data-group-key="${esc(row.key)}" data-app-i18n-aria-label="pipelineGroup.${hidden.includes(row.key)?'show':'hide'}" data-app-i18n-vars="${esc(JSON.stringify({name:row.name}))}" aria-label="${hidden.includes(row.key)?'显示':'隐藏'}${esc(row.name)}">${ICON(hidden.includes(row.key)?'eye-off':'eye')}</button></div>`).join('')}</div>`;
 }
 paint();
 function focusControl(selector){menu.querySelector(selector)?.focus({preventScroll:true});}
 if(focus)focusControl('[data-sort]');
 function dismiss(){close();if(anchor.isConnected)anchor.focus({preventScroll:true});}
 function apply(patch,selector){
  saveBoard(s,patch);
  if(menu.isConnected){paint();if(selector)focusControl(selector);}
 }
 async function reorder(from,to,selector){
  if(from===to||!rows[from]||!rows[to])return;
  const order=rows.map(row=>row.key);
  order.splice(to,0,order.splice(from,1)[0]);
  if(!creator)return apply({sort:'manual',order},selector);
  if(await saveGroupOrder(s,order))apply({sort:'default',order:[]},selector);
 }
 menu.onchange=event=>{if(event.target.matches('[data-empty]'))apply({hideEmpty:event.target.checked},'[data-empty]');};
 menu.onclick=event=>{event.stopPropagation();const button=event.target.closest('button');if(!button)return;
  if(button.hasAttribute('data-close'))return dismiss();
  if(button.hasAttribute('data-sort')){
   if(document.getElementById('sourcePipelineGroupSort'))return;
   const sort=boardPreferences(s).sort;
   const active=sort||'default';
   sortMenu=openNestedMenu(button,sortOptions.map(([sort,label])=>({label,labelKey:"pipelineGroup."+sort,selected:sort===active,fn:async()=>{
    if(creator&&!sharedFlow&&(sort==='name'||sort==='name-desc')){
     const direction=sort==='name'?1:-1;
     const order=rows.slice().sort((a,b)=>direction*a.name.localeCompare(b.name,'zh')).map(row=>row.key);
     if(await saveGroupOrder(s,order))apply({sort:'default',order:[]},'[data-sort]');
    }else apply({sort},'[data-sort]');
   }})),{
    id:'sourcePipelineGroupSort',variant:'columnGroupSort',placement:'below-start',
    onClose:()=>{if(sortMenu?.menu.contains(document.activeElement)||document.activeElement===document.body)focusControl('[data-sort]');}
   });
   const options=[...sortMenu.menu.querySelectorAll('a[data-i]')];
   sortMenu.menu.dataset.appI18nAriaLabel='pipelineGroup.sort';
   sortMenu.menu.setAttribute('aria-label','排序方式');
   for(const option of options){
    option.tabIndex=-1;
    option.setAttribute('role','menuitemradio');
    option.setAttribute('aria-checked',String(option.classList.contains('selected')));
   }
   sortMenu.menu.onkeydown=event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();sortMenu.close();return;}
    if(!['ArrowDown','ArrowUp'].includes(event.key))return;
    const index=options.indexOf(event.target);
    if(index<0)return;
    event.preventDefault();event.stopPropagation();
    options[(index+(event.key==='ArrowDown'?1:-1)+options.length)%options.length].focus({preventScroll:true});
   };
   (options.find(option=>option.classList.contains('selected'))||options[0])?.focus({preventScroll:true});
   return;
  }
  if(button.hasAttribute('data-all'))return apply({hidden:rows.every(row=>hidden.includes(row.key))?[]:rows.map(row=>row.key)},'[data-all]');
  const row=rows[button.dataset.visible];if(row)apply({hidden:hidden.includes(row.key)?hidden.filter(key=>key!==row.key):[...hidden,row.key]},`[data-group-key="${CSS.escape(row.key)}"]`);
 };
 menu.onkeydown=event=>{
  event.stopPropagation();
  if(event.key==='Escape'){event.preventDefault();dismiss();return;}
  if(!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key))return;
  const row=event.target.closest('[data-row]');if(!row)return;
  event.preventDefault();
  const index=Number(row.dataset.row),next=index+(event.key==='ArrowUp'?-1:1);
  reorder(index,next,`[data-group-key="${CSS.escape(rows[index].key)}"]`);
 };
 let moving=null;
 menu.ondragstart=event=>{moving=event.target.closest('[data-row]')?.dataset.row??null;if(moving!==null)event.dataTransfer.setData('text/plain',moving);};
 menu.ondragover=event=>{if(moving!==null&&event.target.closest('[data-row]'))event.preventDefault();};
 menu.ondrop=event=>{event.preventDefault();const target=event.target.closest('[data-row]');if(moving!==null&&target)reorder(Number(moving),Number(target.dataset.row));moving=null;};
}
function memberFor(p,position){return p.data?.employees.find(row=>row.member_ref===position.employee_ref);}
async function position(key){
 const s=current();if(!s||s.recovering||s.errorKey||!boardColumns(s).some(row=>row.key===key))return;
 if(S.sel?.positionKey!==key)state(s).expandedRoutePosition=null;
 host().select('position',{positionKey:key});
 openPositionConfiguration(s);
 if(state(s).data)void readPositionRuntime(s,key);
 await loadSettingsData(s);
}
function positionEmployeeEntry(s,key){
 const p=state(s),position=p.data?.asset.pipeline.positions.find(row=>row.key===key);
 const reference=position&&memberFor(p,position)?.reference;
 return reference?RunTeamsEmployeeDirectory.entryFor(reference):null;
}
async function openEmployee(s,key){
 const selection=S.sel;
 if(!state(s).data)await loadSettingsData(s);
 if(!owned(s)||S.sel!==selection)return;
 const entry=positionEmployeeEntry(s,key);
 if(!entry)return toast('员工暂不可用。请查看员工目录。','info','pipelineSettings.employeeMissing');
 try{await RunTeamsEmployeeDirectory.open(entry.key);}
 catch(error){if(owned(s)&&S.sel===selection)toast(error.message,'err');}
}
function columnClick(event,key){
 if(!event.target.closest('.card,button,a,input,textarea,select'))void position(key);
}
function columnEmployee(s,column){
 const directory=window.RunTeamsEmployeeDirectory;
 const reference=s?.data?.linked_employees?.[column.employee_ref]||s&&memberFor(state(s),column)?.reference;
 const ref=reference&&directory?.referenceKey(reference);
 return ref&&directory.current().find(item=>directory.references(item).some(value=>directory.referenceKey(value)===ref));
}
function columnAvatar(column,{wrap=true}={}){
 if(column.kind!=='employee')return '';
 const entry=columnEmployee(current(),column);
 const avatar=typeof workerAvatarMarkup==='function'?workerAvatarMarkup(entry?.record):ICON('user');
 return wrap?`<span class="column-worker-avatar">${avatar}</span>`:avatar;
}
async function columnMenu(event,key){
 event.preventDefault();event.stopPropagation();
 const s=current(),column=s&&columns(s,true).find(row=>row.key===key);
 if(!s||s.recovering||s.errorKey||key&&!column)return;
 let anchor=event.currentTarget;
 const detail=!!anchor.closest('.node-detail-drawer');
 const options={variant:'columnAction',...(event.type==='contextmenu'?{at:{x:event.clientX,y:event.clientY},align:'left'}:{})};
 const creator=s.data.ui.mode==='creator',selection=S.sel;
 if(creator&&column?.kind==='employee'&&!state(s).data){
  await loadSettingsData(s);
  if(!owned(s)||S.sel!==selection||s.data.ui.mode!=='creator')return;
  if(!anchor.isConnected)anchor=document.querySelector(`#rgMid ${options.at?'.chd':'.column-more'}[data-position="${CSS.escape(key)}"]`);
  if(!anchor)return;
 }
 const items=[{label:'编辑分组',labelKey:'pipelineEditor.editGroup',icon:'board',submenu:true,keepOpen:true,hoverFn:anchor=>groupMenu(s,anchor),fn:anchor=>groupMenu(s,anchor,{focus:true})}];
 const showMenu=options=>{
  openMenu(anchor,items,options);
  const menu=document.getElementById('popmenu');
  if(menu)dismissMenuOnPageScroll(menu,closePop);
 };
 if(!column)return showMenu({variant:'columnAction'});
 const canCreateTask=()=>owned(s)&&!s.recovering&&!s.errorKey&&!s.pending&&!s.sending&&s.data.runtime.status==='running';
 if(!detail&&canCreateTask()){
  items.unshift({label:'新建任务',labelKey:'pipelineBoard.newTask',icon:'plus',
   fn:()=>{if(canCreateTask())void RunTeamsSourcePipelines.compose(key);}});
 }
 if(column.kind==='employee'){
  items.push({label:'打开员工',labelKey:'pipelineEditor.openEmployee',icon:'users',fn:()=>openEmployee(s,key)});
 }
 if(!creator&&!detail)items.push({label:['employee','approval'].includes(column.kind)?'查看岗位详情':'查看环节详情',labelKey:['employee','approval'].includes(column.kind)?'pipelineEditor.viewRole':'pipelineEditor.viewStep',icon:'board',fn:()=>position(key)});
 if(creator)items.push({label:'移除环节',labelKey:'pipelineEditor.removeStep',icon:'trash',danger:true,fn:()=>removePosition(s,key)});
 if(!detail)items.push({divider:true},{head:true,label:'颜色',labelKey:'pipelineGroup.color'},...COLUMN_COLOR_OPTIONS.map(({value,label})=>({label,labelKey:'pipelineGroup.color.'+(value||'default'),swatch:value||'default',selected:value===column.color,fn:()=>saveBoard(s,{colors:{...boardPreferences(s).colors,[key]:value}})})));
 showMenu(options);
}
async function removePosition(s,key){
 if(!owned(s)||s.data.ui.mode!=='creator')return;
 const selection=S.sel,p=state(s);
 if(!p.data||!p.draft&&p.data.source_revision!==s.data.source_revision){
  if(!await loadSettingsData(s)){
   if(owned(s)&&S.sel===selection)toast(stageCopy('pipelineBoard.readFailed','无法读取团队。'),'err');
   return;
  }
 }
 if(!owned(s)||S.sel!==selection)return;
 const pipeline=(p.draft||p.data?.asset)?.pipeline;
 if(!pipeline||p.pending||p.saving||p.conflict)return;
 const kind=pipeline.positions.some(row=>row.key===key)?'positions':'states',index=pipeline[kind]?.findIndex(row=>row.key===key)??-1;
 if(index<0)return;
 const blocked=removalBlock(pipeline,kind,index);
 if(blocked)return toast(RunTeamsLocale.t(blocked.key,blocked.vars),'info',blocked.key,blocked.vars);
 const stillSelected=()=>owned(s)&&S.sel===selection&&s.data.ui.mode==='creator'&&
  (p.draft||p.data?.asset)?.pipeline[kind]?.[index]?.key===key&&!p.pending&&!p.saving&&!p.commitRefresh&&!p.conflict;
 const apply=async()=>{
  if(!stillSelected()||!remove(kind,index))return;
  if(selection?.type==='source-pipeline'&&['settings','position'].includes(selection.id))p.removalDrawer=selection;
  try{
   await save(false,s,()=>{
    if(S.sel===selection&&selection?.type==='source-pipeline'&&selection.id==='position'&&selection.positionKey===key){
     select('settings');
     p.removalDrawer=S.sel;
    }
   });
  }finally{
   delete p.removalDrawer;
   if(owned(s)){
    render();
    if((p.draft||p.pending||p.commitRefresh)&&!['settings','position'].includes(S.sel?.id))
     toast(stageCopy('pipelineEditor.checkRemoval','请到团队概览中检查移除结果。'),'info','pipelineEditor.checkRemoval');
   }
  }
 };
 let taskCount;
 // A task may have arrived since this board last polled.
 try{
  const latest=await host().request('workspace',{reference:s.reference,background_revision:s.data.source_revision});
  if(Array.isArray(latest.workflows))taskCount=latest.workflows.filter(work=>work.cursor_key===key).length;
 }catch{/* Keep confirmation available when the task count is unknown. */}
 if(!stillSelected())return;
 if(taskCount===0)return apply();
 const messageKey=taskCount?'pipelineEditor.removeOccupiedStep':'pipelineEditor.removeStepMessage';
 const messageVars={name:pipeline[kind][index].name,count:taskCount};
 confirmModal('从团队移除环节？',RunTeamsLocale.t(messageKey,messageVars),apply,true,{
  titleKey:'pipelineEditor.removeStepTitle',messageKey,messageVars,action:'移除环节',actionKey:'pipelineEditor.removeStep',
  cancelKey:'employeeSettings.cancel',closeKey:'employeeSettings.closeDialog'});
}
function flowEdges(graph){
 if(graph.routing_policy!=='flow-order')return graph.edges;
 const keys=graph.positions.map(row=>row.key);
 const order=[...new Set([...(graph.board_order||[]),...keys])].filter(key=>keys.includes(key));
 const done=(graph.states||[]).filter(row=>row.kind==='done');
 const end=done.length===1?done[0].key:COMPLETE_HERE;
 const edges=[...graph.edges];
 order.forEach((key,index)=>{
  const when=graph.positions.find(row=>row.key===key).kind==='approval'?'approved':'completed';
  if(!graph.edges.some(e=>e.from===key&&[when,'always'].includes(e.when||'completed')))
   edges.push({from:key,to:order[index+1]||end,when});
 });
 return edges;
}
function flowDestination(graph,position,when){
 const outgoing=flowEdges(graph).filter(e=>e.from===position.key);
 const conditions=when.startsWith(OUTCOME_PREFIX)?[when,'completed','always']:
  ['completed','always'].includes(when)?['completed','always']:['failed','blocked'].includes(when)?[when,'exception']:[when];
 for(const condition of conditions){
  const edge=outgoing.find(e=>(e.when||'completed')===condition);
  if(edge)return edge;
 }
}
function flowCaption(graph,position,when){
 const edge=flowDestination(graph,position,when);
 if(!edge)return stageCopy('pipelineEditor.holdHere','停在当前岗位');
 const destination=[...graph.positions,...(graph.states||[])].find(row=>row.key===edge.to)?.name||
  (edge.to===COMPLETE_HERE?stageCopy('pipelineEditor.completeHere','留在当前岗位并完成'):
   edge.to===WAIT_FOR_INPUT?stageCopy('pipelineEditor.waitHere','留在当前岗位，待人工处理'):'');
 if(!destination)return stageCopy('pipelineEditor.missingTarget','目标已删除，请重新选择');
 const explicit=graph.edges.includes(edge);
 return RunTeamsLocale.t(explicit?'pipelineEditor.explicitDestination':'pipelineEditor.orderedDestination',{name:destination});
}
function routeRows(asset,position,locked,{flat=false}={}){
 const p=state(current()),pipeline=asset.pipeline,skill=memberFor(p,position)?.skills?.find(skill=>skill.key===position.skill_key),key=position.key;
 const statusFirst=[STATUS_FIRST_ROUTING,'flow-order'].includes(pipeline.routing_policy);
 const completion=['completed','完成后','pipelineEditor.routeAfterCompletion'];
 const decisions=[['approved','通过','pipelineEditor.routeApproved'],['rejected','退回','pipelineEditor.routeRejected']];
 const exceptions=[['failed','失败','pipelineEditor.routeFailed'],['blocked','阻塞','pipelineEditor.routeBlocked'],['exception','异常','pipelineEditor.routeException'],['needs_human','需要人工','pipelineEditor.routeNeedsHuman']];
 const fallback=statusFirst?['always','未匹配时','pipelineEditor.completionFallbackWhen']:['always','兜底','pipelineEditor.routeAlways'];
 if(!statusFirst)exceptions.push(fallback);
 const declared=[...new Set(skill?.routes||[])];
 const existing=pipeline.edges.filter(edge=>edge.from===key);
 const configured=value=>existing.some(edge=>(edge.when||'completed')===value);
 const approval=position.kind==='approval';
 const builtInKeys=new Set([completion,...decisions,...exceptions].map(([value])=>value));
 const declaredOutcomes=declared.map(value=>value.trim()).filter(value=>value&&[...value].length<=120);
 const outcomes=statusFirst&&!approval?[...new Set([
  ...declaredOutcomes,
  ...existing.map(edge=>edge.when||'').filter(value=>value.startsWith(OUTCOME_PREFIX)).map(value=>value.slice(OUTCOME_PREFIX.length)),
 ])]:[];
 const named=statusFirst?outcomes.map(value=>[OUTCOME_PREFIX+value,value]):declared.filter(value=>!builtInKeys.has(value)).map(value=>[value,value]);
 const results=approval?[...decisions,...named]:[...named,completion];
 const availableExceptions=statusFirst?(approval?[]:exceptions):exceptions.filter(([value])=>approval
  ?configured(value)||declared.includes(value)
  :flat||value!=='needs_human'||configured(value)||declared.includes(value));
 const known=new Set([...results,...availableExceptions,...(statusFirst&&!approval?[fallback]:[])].map(([value])=>value));
 const legacy=[...new Set(existing.map(edge=>edge.when||'completed'))].filter(value=>!known.has(value)).map(value=>[value,value]);
 const targets=[...pipeline.positions,...(pipeline.states||[])];
 const rows=entries=>entries.map(([value,label,labelKey])=>{
  const target=existing.find(edge=>(edge.when||'completed')===value)?.to||'';
  const selected=targets.find(row=>row.key===target);
  const tone=boardPreferences(current()).colors?.[target]||defaultTone(selected?.kind);
  const [captionKey,defaultCaption]=target===WAIT_FOR_INPUT?['waitHere','留在当前岗位，待人工处理']:
   statusFirst&&target===COMPLETE_HERE?['completeHere','留在当前岗位并完成']:
   target?['routeMissing','原目标（请确认）']:['routeUnset','未指定'];
  const ordered=pipeline.routing_policy==='flow-order';
  const caption=ordered?flowCaption(pipeline,position,value):selected?.name||defaultCaption;
  return `<div class="bout node-route-row"><span class="bo-label" title="${esc(label)}"${labelKey?` data-app-i18n="${labelKey}" data-app-i18n-title="${labelKey}"`:''}>${esc(label)}</span><button type="button" data-menu-trigger="field" class="csel" aria-haspopup="menu" aria-expanded="false" data-app-i18n-aria-label="${labelKey?labelKey+'For':'pipelineEditor.routeFor'}" data-app-i18n-vars="${esc(JSON.stringify({name:position.name,route:label}))}" aria-label="${esc(position.name+' '+label+'的下游')}" data-position="${esc(key)}" data-route="${esc(value)}" data-value="${esc(target)}" onclick="RunTeamsSourcePipelinePanels.routeMenu(event)" ${locked?'disabled':''}><span class="cv"><span class="${selected?`column-group-name column-swatch-${esc(tone)}`:'node-route-empty'}"${selected||ordered?'':` data-app-i18n="pipelineEditor.${captionKey}"`}>${esc(caption)}</span></span>${ICON('chev')}</button></div>`;
 }).join('');
 const configuredExceptions=availableExceptions.filter(([value])=>configured(value));
 const optionalExceptions=availableExceptions.filter(([value])=>!configured(value));
 const grouped=entries=>`<div class="node-route-list">${rows(entries)}</div>`;
 const fallbackHint=availableExceptions.some(([value])=>value==='always')
  ?'<p class="help" data-app-i18n="pipelineEditor.legacyFallbackHint">兜底也适用于其他条件都未匹配的完成结果。</p>':'';
 const exceptionMarkup=availableExceptions.length?`<section class="node-route-list">
  <div class="node-section-head"><b data-app-i18n="pipelineEditor.exceptionHandling">异常处理</b></div>
  ${grouped([...configuredExceptions,...optionalExceptions])}${fallbackHint}
 </section>`:'';
 const completionFallback=statusFirst&&!approval?`<section class="node-route-list">
  <div class="node-section-head"><b data-app-i18n="pipelineEditor.completionFallback">完成兜底</b></div>
  ${grouped([fallback])}
 </section>`:'';
 const legacyMarkup=legacy.length?`<section class="node-route-list"><div class="node-section-head"><b data-app-i18n="pipelineEditor.existingConditions">已有条件（请确认）</b></div>${grouped(legacy)}</section>`:'';
 const skillHint=position.kind==='employee'&&!skill?'<p class="help" data-app-i18n="pipelineEditor.skillRoutesUnavailable">技能出口暂不可读取。</p>':'';
 if(flat){
  const hasDeclaredResults=statusFirst?declaredOutcomes.length>0:named.length>0;
  const manual=[...results.filter(([value])=>value!=='completed'||!hasDeclaredResults),
   ...availableExceptions.filter(([value])=>value!=='always'&&configured(value))];
  const manualKeys=new Set(manual.map(([value])=>value));
  const optional=[...results,...(statusFirst&&!approval?[fallback]:[]),...availableExceptions,...legacy]
   .filter(([value])=>!manualKeys.has(value));
  const expanded=p.expandedRoutePosition===key;
  const sectionId='position_route_conditions_'+key;
  const label=expanded?'pipelineEditor.hideRouteConditions':'pipelineEditor.moreRouteConditions';
  const more=optional.length?`<button type="button" class="settings-section-action settings-section-footer-action" aria-expanded="${expanded}" aria-controls="${esc(sectionId)}" data-position="${esc(key)}" data-app-i18n="${label}" onclick="RunTeamsSourcePipelinePanels.toggleRouteConditions(event)">${expanded?'收起额外条件':'更多流转条件'}</button>`:'';
  const body=`<div class="node-route-list">
   ${grouped(manual)}${skillHint}
   ${optional.length?`<div id="${esc(sectionId)}"${expanded?'':' hidden'}>${grouped(optional)}${fallbackHint}</div>`:''}
   </div>`;
  return positionSection(key,'routes','<span data-app-i18n="pipelineEditor.routeHeading">工作下游</span>',body,'node-route-section',more);
 }
 const body=`<div class="node-route-list">
  <div class="node-section-head"><b data-app-i18n="pipelineEditor.workResults">工作结果</b></div>
  ${grouped(results)}${skillHint}${completionFallback}${exceptionMarkup}${legacyMarkup}
 </div>`;
 return `<section class="node-route-section">${body}</section>`;
}
function toggleRouteConditions(event){
 const s=current(),button=event.currentTarget;
 const list=document.getElementById(button.getAttribute('aria-controls'));
 if(!s||!list)return;
 const expanded=list.hidden;
 state(s).expandedRoutePosition=expanded?button.dataset.position:null;
 list.hidden=!expanded;
 button.setAttribute('aria-expanded',String(expanded));
 button.dataset.appI18n=expanded?'pipelineEditor.hideRouteConditions':'pipelineEditor.moreRouteConditions';
 button.textContent=RunTeamsLocale.t(button.dataset.appI18n,{},expanded?'收起额外条件':'更多流转条件');
}
function canCompleteHere(graph,position,when){
 if(![STATUS_FIRST_ROUTING,'flow-order'].includes(graph.routing_policy)||!position)return false;
 return position.kind==='approval'?when==='approved':
  ['completed','always'].includes(when)||when.startsWith(OUTCOME_PREFIX);
}
function routeMenu(event){
 const anchor=event.currentTarget,{position,route,value}=anchor.dataset,s=current(),p=s&&state(s);
 const graph=(p?.draft||p?.data?.asset)?.pipeline;
 if(!graph||anchor.disabled)return;
 const selection=S.sel,revision=p.data.source_revision;
 const colors=boardPreferences(s).colors||{};
 const sender=graph.positions.find(row=>row.key===position);
 const choices=[graph.routing_policy==='flow-order'?{key:'',name:'使用默认规则',labelKey:'pipelineEditor.useDefault'}:{key:'',name:'未指定',labelKey:'pipelineEditor.routeUnset'}];
 if([STATUS_FIRST_ROUTING,'flow-order'].includes(graph.routing_policy)&&sender?.kind==='employee')choices.push({key:WAIT_FOR_INPUT,name:'留在当前岗位，待人工处理',labelKey:'pipelineEditor.waitHere'});
 if(canCompleteHere(graph,sender,route))choices.push({key:COMPLETE_HERE,name:'留在当前岗位并完成',labelKey:'pipelineEditor.completeHere'});
 choices.push(...[...graph.positions,...(graph.states||[])].filter(row=>row.key!==position));
 openMenu(anchor,choices.map(row=>({label:row.name,labelKey:row.labelKey,labelClass:row.kind?`column-group-name column-swatch-${colors[row.key]||defaultTone(row.kind)}`:'',selected:row.key===value,fn:()=>{if(owned(s)&&S.sel===selection&&state(s).data?.source_revision===revision)setRoute(position,route,row.key);}})),{variant:'routeSelect'});
}
function setRoute(key,when,target){
 const s=current(),p=s&&state(s),asset=p&&(p.draft||p.data?.asset);
 if(!asset||p.conflict)return;
 const graph=asset.pipeline,position=graph.positions.find(row=>row.key===key);
 const waitHere=target===WAIT_FOR_INPUT&&[STATUS_FIRST_ROUTING,'flow-order'].includes(graph.routing_policy)&&position?.kind==='employee';
 const completeHere=target===COMPLETE_HERE&&canCompleteHere(graph,position,when);
 if(!position||target&&!waitHere&&!completeHere&&!([...graph.positions,...(graph.states||[])].some(row=>row.key===target&&row.key!==key)))return;
 const prior=graph.edges.find(edge=>edge.from===key&&(edge.when||'completed')===when);
 if((prior?.to||'')===target)return;
 const edges=graph.edges.filter(edge=>edge!==prior);
 if(target)edges.push({from:key,to:target,when});
 changed(['pipeline','edges'],edges);
 render();
}
function positionRuntimeState(s,key){
 const positions=s.positionRuntimes||=(new Map());
 if(!positions.has(key))positions.set(key,{loading:false,saving:false,data:null,error:''});
 return positions.get(key);
}
const positionRuntimeSelected=(s,key)=>owned(s)&&S.sel?.type==='source-pipeline'&&S.sel.id==='position'&&S.sel.positionKey===key;
const positionRuntimeText=key=>RunTeamsLocale.t('pipelineRuntime.'+key);
function positionRuntimeRequest(s,key,change={}){
 const body={reference:s.reference,position_key:key,...change};
 return RunTeamsHost.pipeline.positionRuntime(host().request,body);
}
function modelOwner(s,column){
 const reference=s.data?.linked_employees?.[column.employee_ref];
 return reference&&window.RunTeamsEmployeeDirectory?.referenceKey?.(reference)||column.employee_ref||column.key;
}
function syncSavedPositionRuntimeChoice(s,key,data){
 const settings=state(s).data;
 if(!data)return;
 const positions=s.data?.pipeline?.positions||settings?.asset?.pipeline?.positions||[];
 const source=positions.find(row=>row.key===key);
 if(!source)return;
 const next=data.effective||data.selection;
 for(const row of positions){
  if(row.kind!=='employee'||modelOwner(s,row)!==modelOwner(s,source))continue;
  if(row.key!==key){
   const peer=positionRuntimeState(s,row.key);
   if(!peer.loading&&!peer.saving){peer.data=data;peer.error='';}
  }
  if(settings?.source_revision===data.source_revision){
   if(next?.model)(settings.position_runtime_choices??={})[row.key]=next;
   else delete settings.position_runtime_choices?.[row.key];
  }
 }
}
async function readPositionRuntime(s,key){
 if(!owned(s)||!s.panels?.data?.asset?.pipeline?.positions?.some(p=>p.key===key&&p.kind==='employee'))return;
 const p=positionRuntimeState(s,key);if(p.loading||p.saving)return p.promise;
 const hadFresh=p.data?.source_revision&&p.data.source_revision===state(s).data?.source_revision;
 p.loading=true;p.error='';if(!hadFresh&&positionRuntimeSelected(s,key))render();
 p.promise=(async()=>{
  try{p.data=await positionRuntimeRequest(s,key);syncSavedPositionRuntimeChoice(s,key,p.data);}
  catch(error){p.error=error.message;}
  finally{p.loading=false;p.promise=null;if(positionRuntimeSelected(s,key))render();}
 })();
 return p.promise;
}
function writePositionRuntime(s,key,original,selection){
 return positionRuntimeRequest(s,key,{selection,source_revision:original.source_revision,expected_selection:original.selection});
}
async function savePositionRuntime(s,key,selection){
 const p=positionRuntimeState(s,key);
 if(!positionRuntimeSelected(s,key)||p.saving)return;
 if(p.loading&&p.promise)await p.promise;
 if(!positionRuntimeSelected(s,key)||!p.data||p.saving||p.loading)return;
 p.saving=true;p.error='';
 try{p.data=await writePositionRuntime(s,key,p.data,selection);
     syncSavedPositionRuntimeChoice(s,key,p.data);}
 catch(error){p.error=error.message;throw error;}
 finally{
  p.saving=false;
  if(positionRuntimeSelected(s,key)){
   const trigger=document.getElementById('pipeline_position_runtime');
   const wrapper=trigger?.closest('.node-position-runtime');
   if(document.querySelector('.runtime-popover')){
    if(wrapper)wrapper.title=positionRuntimeTitle(p);
   }else if(wrapper){
    const focused=document.activeElement===trigger;
    wrapper.outerHTML=positionRuntimeHeader(s,key);
    const updated=document.getElementById('pipeline_position_runtime');
    if(updated)RunTeamsLocale.apply(updated);
    if(focused)updated?.focus({preventScroll:true});
   }else render();
  }
 }
}
function retryPositionRuntime(key){
 const s=current();if(s)return readPositionRuntime(s,key);
}
function positionRuntimeHeader(s,key){
 const p=positionRuntimeState(s,key),settings=state(s).data;
 const saved=settings?.position_runtime_choices?.[key];
 const data=p.data?.source_revision===settings?.source_revision?p.data:null;
 const retry=!p.loading&&(p.error||data)&&!data?.channels.length;
 const retryButton=retry?RunTeamsLoadFailure.button({variant:'local',compact:true,label:'重新读取模型',
  labelKey:'pipelineRuntime.retry',buttonClassName:'node-position-runtime-status',
  retry:'RunTeamsSourcePipelinePanels.retryPositionRuntime('+JSON.stringify(key)+')'}):'';
 if(retry&&!saved?.model&&!data?.effective?.model)return retryButton;
 const picker=runtimeCsel('pipeline_position_runtime',{
  getState:()=>{
   const currentSettings=state(s).data;
   const latest=p.data?.source_revision===currentSettings?.source_revision?p.data:null;
   const choice=currentSettings?.position_runtime_choices?.[key];
   const selected=latest?.effective||latest?.selection||choice||{};
   const globalChannels=RunTeamsModelChannels.selectableChannels(S);
   const channels=globalChannels.length?globalChannels:(latest?.channels||[]);
   const channel=channels.find(c=>c.id===selected.channel_id);
   const entry=channel?.models.find(m=>m.value===selected.model);
   const cached=selected.model?RunTeamsModelChannels.composer(S,{
    channel_id:selected.channel_id,model:selected.model,reasoning_effort:selected.effort
   }):null;
   const record=entry||cached?.model,effort=selected.effort||record?.default_effort||'';
   const levels=entry?(record?.efforts||[]):[];
   const models=runtimeModelListItems(channels);
   const fallbackStatus=cached?.status&&cached.status!=='ready'?cached.status:(p.loading&&!channels.length?'pending':'removed');
   if(!latest&&!p.loading&&!p.error&&currentSettings)queueMicrotask(()=>readPositionRuntime(s,key));
   const waitingInitial=!selected.model&&(p.loading||(!latest&&!p.error&&(!!currentSettings||!!state(s).loading)));
   return {models,value:selected.model?`${selected.channel_id}::${selected.model}`:'',
    modelLabel:entry?.label||cached?.label||selected.model,
    modelLabelKey:selected.model?'':'runtimeSelector.chooseModel',
    status:entry?'ready':selected.model?fallbackStatus:'empty',preview:true,loading:waitingInitial,
    efforts:runtimeEffortListItems(levels),effort,
    defaultEffort:record?.default_effort,disabled:!!p.error||(p.loading&&!models.length),saving:p.saving};
  },
  onModel:value=>{
   const [id,...parts]=value.split('::'),model=parts.join('::');
   return savePositionRuntime(s,key,{channel_id:Number(id),model,effort:''});
  },
  onEffort:effort=>{
   const selected=p.data.effective;
   if(selected)return savePositionRuntime(s,key,{channel_id:selected.channel_id,model:selected.model,effort});
  }
 });
 return `<span class="node-position-runtime" title="${esc(positionRuntimeTitle(p))}">${picker}${retryButton}</span>`;
}
function roleModels(team=null){
 const s=team?null:current();
 if(!team&&(!s?.data||s.recovering||s.errorKey))return;
 const revision=s?.data.source_revision;
 const owners=new Set();
 const rows=(team?.columns||columns(s,true).filter(column=>{
  if(column.kind!=='employee')return false;
  const owner=modelOwner(s,column);
  if(owners.has(owner))return false;
  owners.add(owner);return true;
 })).map((column,index)=>({column,index,loading:true}));
 if(!rows.length)return;
 const dialog=openDialog({className:'pipeline-models',scrimClass:'pipeline-models-overlay',
  attrs:'role="dialog" tabindex="-1" aria-modal="true" aria-label="员工模型" data-app-i18n-aria-label="pipelineRuntime.roles"',
  body:'',footer:'',closeOnScrim:false});
 const panel=dialog.querySelector('.pipeline-models'),body=dialog.querySelector('.mb'),footer=dialog.querySelector('.mf');
 const active=()=>dialog.isConnected&&(team?team.active():owned(s));
 const stale=()=>!active()||(team?team.stale():s.data?.source_revision!==revision||s.recovering||s.errorKey);
 const pickerId=row=>'pipeline_role_model_'+(row?.index??'all');
 const selected=()=>rows.filter(row=>row.checked);
 // A null draft clears an override. An absent draft leaves the saved choice alone.
 const changed=row=>Object.hasOwn(row,'draft');
 const value=row=>changed(row)?row.draft:row.data?.effective||row.data?.selection;
 const text=(key,vars)=>esc(RunTeamsLocale.t('pipelineRuntime.'+key,vars));
 let saving=false;
 const overlay=dialog.firstElementChild;
 const trigger=()=>document.querySelector('.pipeline-models-trigger');
 function positionPanel(){
  if(!active())return;
  const button=trigger();
  if(!button)return;
  const rect=button.getBoundingClientRect();
  overlay.style.setProperty('--button-bottom',rect.bottom+'px');
  overlay.style.setProperty('--button-right',rect.right+'px');
  button.setAttribute('aria-expanded','true');
  button.setAttribute('aria-pressed','true');
 }
 const resize=new ResizeObserver(positionPanel);
 resize.observe(overlay);
 positionPanel();
 function dismiss(){
  if(saving)return;
  resize.disconnect();
  closeModal();
  for(const row of [null,...rows])_runtimeCselConfigs.delete(pickerId(row));
  const button=trigger();
  button?.setAttribute('aria-expanded','false');
  button?.setAttribute('aria-pressed','false');
  button?.focus({preventScroll:true});
 }
 overlay.onclick=event=>{
  if(event.target!==overlay)return;
  if(saving)panel.focus({preventScroll:true});
  else dismiss();
 };
 dialog.addEventListener('keydown',event=>{
  if(event.defaultPrevented||event.isComposing)return;
  if(event.key==='Escape'){
   event.preventDefault();event.stopPropagation();dismiss();return;
  }
  if(event.key!=='Tab')return;
  const items=dialog.querySelectorAll('button:enabled,input:enabled');
  if(!items.length){event.preventDefault();return;}
  const first=items[0],last=items[items.length-1];
  if(event.shiftKey&&(document.activeElement===first||document.activeElement===panel)){event.preventDefault();last.focus();}
  else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
 });
 function stage(targets,next){
  for(const row of targets){
   const old=row.data.selection;
   const unchanged=next===old||next&&old&&old.channel_id===next.channel_id&&old.model===next.model&&old.effort===next.effort;
   if(unchanged)delete row.draft;
   else row.draft=next;
  }
  paint();
 }
 function picker(row){
  const targets=row?[row]:selected();
  const local=targets[0]?.data.channels||[];
  const channels=()=>{
   const available=RunTeamsModelChannels.selectableChannels(S);
   return available.length?available:local;
  };
  const common=()=>{
   const first=targets.length?value(targets[0]):null;
   return first&&targets.every(r=>value(r)?.channel_id===first.channel_id&&value(r)?.model===first.model)?first:null;
  };
  return runtimeCsel(pickerId(row),{
   getState:()=>{
    const available=channels();
    const choice=common();
    const entry=available.find(c=>c.id===choice?.channel_id)?.models.find(m=>m.value===choice.model);
    const same=choice&&targets.every(r=>value(r)?.effort===choice.effort);
    return {models:runtimeModelListItems(available),preview:true,disabled:!targets.length||saving,
     value:choice?choice.channel_id+'::'+choice.model:'',modelLabel:choice?.model,
     modelLabelKey:choice?'':!row?'pipelineRuntime.bulk':team||row.draft===null?'pipelineRuntime.default':'runtimeSelector.chooseModel',
     status:entry?'ready':choice?'removed':'empty',efforts:same?runtimeEffortListItems(entry?.efforts):[],
     effort:same?choice.effort:'',defaultEffort:entry?.default_effort};
   },
   onModel:id=>{
    const [channel,...parts]=id.split('::'),model=parts.join('::');
    const entry=channels().find(c=>c.id===Number(channel))?.models.find(m=>m.value===model);
    stage(targets,{channel_id:Number(channel),model,effort:entry?.default_effort||''});
   },
   onEffort:effort=>{
    const choice=common();
    if(choice)stage(targets,{channel_id:choice.channel_id,model:choice.model,effort});
   }
  });
 }
 function rowMarkup(row){
  const {column,index,loading,error,checked}=row;
  const issue=!loading&&(error||(!changed(row)&&row.data?.error));
  const control=loading?RunTeamsStaticPages.runtimePending():error?
   `<button type="button" class="btn ghost" data-retry="${index}" data-app-i18n="pipelineRuntime.retry">重试读取</button>`:picker(row);
  return `<div class="pipeline-model-row"${changed(row)?' data-edited':''}>
   <label><input type="checkbox" id="role_check_${index}" data-row="${index}" ${checked?'checked':''} ${loading||error||saving?'disabled':''}>
    ${team?team.avatar(column):columnAvatar(column)}<span title="${esc(column.name)}">${esc(column.name)}</span></label>
   <div class="pipeline-model-choice">${control}</div>
   ${issue?`<span class="pipeline-model-error" role="alert">${esc(RunTeamsLocale.errorText(issue))}</span>`:''}
  </div>`;
 }
 function paint(){
  if(!active())return;
  const focus=dialog.contains(document.activeElement)?document.activeElement.id:'';
  const count=selected().length,loading=rows.some(row=>row.loading),dirty=rows.some(changed);
  const ready=rows.filter(row=>row.data&&!row.error);
  const failed=rows.filter(row=>row.unconfirmed).length;
  const scroll=body.querySelector('.pipeline-model-list')?.scrollTop||0;
  body.innerHTML=`<div class="pipeline-model-tools">
   <label><input type="checkbox" id="role_check_all" ${!ready.length||loading||saving?'disabled':''}>
    <span data-app-i18n="pipelineRuntime.all">全选</span></label>
   ${count?`<span class="pipeline-model-count">${text('count',{count})}</span>`:''}
   <div class="pipeline-model-choice">${picker()}</div>
   <button type="button" id="role_reset" class="btn ghost" ${saving||!count?'disabled':''} data-app-i18n="pipelineRuntime.reset">重置</button>
  </div><div class="pipeline-model-list">${rows.map(rowMarkup).join('')}</div>`;
  const all=body.querySelector('#role_check_all');
  all.checked=count>0&&count===ready.length;
  all.indeterminate=count>0&&!all.checked;
  footer.innerHTML=`<span role="status">${stale()?text('changed'):saving?text('saving'):failed?text('unconfirmed',{count:failed}):team?esc(team.hint):text('future')}</span>
   <button type="button" class="btn pri" id="role_save" ${saving||loading||!dirty||stale()?'disabled':''}>${text('save')}</button>`;
  RunTeamsLocale.apply(dialog);
  body.querySelector('.pipeline-model-list').scrollTop=scroll;
  if(focus){
   const control=document.getElementById(focus);
   (control&&!control.disabled?control:panel).focus({preventScroll:true});
  }
 }
 async function load(row){
  try{
   if(team){
    row.data=await team.load(row.column.key);
    row.error='';row.unconfirmed=false;
    return;
   }
   const p=positionRuntimeState(s,row.column.key);
   if(p.loading)await p.promise;
   if(!active())return;
   if(p.saving)throw Error(positionRuntimeText('saving'));
   const data=await positionRuntimeRequest(s,row.column.key);
   if(!active())return;
   if(data.source_revision!==revision)throw Error(positionRuntimeText('changed'));
   row.data=data;row.error='';row.unconfirmed=false;
   sync(row);
  }catch(error){row.error=error.message||positionRuntimeText('retry');}
  finally{row.loading=false;}
 }
 function sync(row){
  const key=row.column.key,p=positionRuntimeState(s,key);
  p.data=row.data;p.error='';
  syncSavedPositionRuntimeChoice(s,key,p.data);
  if(positionRuntimeSelected(s,key))render();
 }
 async function save(){
  if(saving||stale()||rows.some(row=>row.loading))return paint();
  saving=true;paint();
  // Each write checks the original selection. Never retry an unconfirmed write blindly.
  for(const row of rows.filter(changed)){
   if(stale())break;
   try{
    if(team)row.data=await team.save(row.column.key,row.data,row.draft);
    else{
     row.data=await writePositionRuntime(s,row.column.key,row.data,row.draft);
     sync(row);
    }
   }catch(error){
    row.error=error.message||positionRuntimeText('retry');row.unconfirmed=true;row.checked=false;
   }
   delete row.draft;
  }
  saving=false;
  if(!active())return;
  if(stale()||rows.some(row=>row.error||row.data?.error)){
   paint();(body.querySelector('[data-retry]')||panel).focus();
  }
  else dismiss();
 }
 body.onchange=event=>{
  const input=event.target;
  if(input.id==='role_check_all'){
   for(const row of rows)row.checked=input.checked&&!!row.data&&!row.error;
  }else if(input.dataset.row!==undefined)rows[Number(input.dataset.row)].checked=input.checked;
  else return;
  paint();
 };
 body.onclick=async event=>{
  const button=event.target.closest('button');
  if(button?.id==='role_reset')return stage(selected(),null);
  if(button?.dataset.retry!==undefined){
   const row=rows[Number(button.dataset.retry)];
   row.loading=true;paint();await load(row);paint();
   body.querySelector('#role_check_'+row.index)?.focus();
  }
 };
 footer.onclick=event=>{if(event.target.closest('#role_save'))void save();};
 paint();panel.focus({preventScroll:true});
 // The shared runtime request pool limits simultaneous catalog reads.
 void Promise.all(rows.map(load)).then(paint);
}
function positionRuntimeTitle(p){
 const data=p.data,source={author:'author',buyer_override:'override',buyer_default:'fallback',position_override:'positionOverride'}[data?.effective?.selection_source];
 const issue=p.error||data?.error;
 return issue?(globalThis.RunTeamsLocale?.errorText?.(issue)??issue):positionRuntimeText(source||'title');
}
function positionHeader(s,asset,key){
 const node=(asset&&[...asset.pipeline.positions,...(asset.pipeline.states||[])].find(row=>row.key===key))||boardColumns(s).find(row=>row.key===key);
 const title=columnName(s,node);
 const stateHints={done:['stateDoneHint','任务进入这里后标记为已完成。','check'],
  dropped:['stateDroppedHint','任务进入这里后停止执行。','stop'],pool:['statePoolHint','任务在这里等待后续处理。','clock']};
 const hint=stateHints[node?.kind];
 const p=state(s),member=node?.kind==='employee'?memberFor(p,node):null;
 const bio=node?.kind==='employee'?(member?.description??columnEmployee(s,node)?.source?.description):null;
 const description=hint?stageCopy('pipelineSettings.'+hint[0],hint[1]):node?.kind==='employee'?(bio??node.description):node?.prompt;
 const ref=member?.reference;
 const descriptionSource=s.data?.ui?.mode==='creator'&&ref?.schema==='runteams.local-employee-reference/1'&&
  ref.source_id===s.reference.source_id&&asset?.employees?.some(row=>row.ref===node.employee_ref&&row.source===ref.employee_source)&&
  !member.error&&!p.draft&&!p.pending&&!p.saving&&!p.commitRefresh&&!p.conflict&&!p.settingsEdit?
  {kind:'employee',id:ref.source_id,entry:ref.employee_source,revision:member.revision}:null;
 const avatar=node?.kind==='employee'?columnAvatar(node,{wrap:false}):`<span class="av">${ICON(hint?.[2]||(node?.kind==='approval'?'check':'flow'))}</span>`;
 const more=`<button type="button" class="detail-head-more" data-menu-trigger="quiet" aria-haspopup="menu" aria-expanded="false" aria-label="更多操作" data-app-i18n-aria-label="automationList.more" data-position="${esc(key)}" onclick="RunTeamsSourcePipelinePanels.columnMenu(event,this.dataset.position)">${ICON('more')}</button>`;
 const identity=RunTeamsEmployeeDrawerHeader.identity({title:title||'岗位详情',titleKey:title?undefined:'pipelineSettings.position',avatar,
  descriptionId:(description||descriptionSource)&&!hint?'position-description-'+key:'',descriptionSource,
  description:description||(descriptionSource?'':stageCopy('pipelineSettings.descriptionEmpty','尚未填写说明。'))});
 const actions=(node?.kind==='employee'?positionRuntimeHeader(s,key):'')+more;
 return detailDrawerHeader(identity,'node-detail-head',actions);
}
const positionSectionsKey=s=>'runteams.position-sections:'+JSON.stringify([s.storageScope,host().key(s.reference)]);
function collapsedPositionSections(s){
 const p=state(s);
 if(!p.collapsedPositionSections){
  let values=[];
  try{const saved=JSON.parse(localStorage.getItem(positionSectionsKey(s))||'[]');if(Array.isArray(saved))values=saved;}catch{}
  p.collapsedPositionSections=new Set(values);
 }
 return p.collapsedPositionSections;
}
function positionSection(key,kind,title,body,className,footer){
 return RunTeamsEmployeeDrawerHeader.section({id:'position-section-'+kind,title,body,className,footer,
  collapsedSections:collapsedPositionSections(current()),stateKey:key+':'+kind,
  action:'RunTeamsSourcePipelinePanels.togglePositionSection'});
}
function togglePositionSection(button){
 const s=current(),selection=S.sel;
 if(!s||selection?.type!=='source-pipeline'||selection.id!=='position'||!button.isConnected||
  !button.dataset.settingsSectionKey.startsWith(selection.positionKey+':'))return;
 const values=collapsedPositionSections(s);
 RunTeamsEmployeeDrawerHeader.toggleSection(button,values);
 try{localStorage.setItem(positionSectionsKey(s),JSON.stringify([...values]));}catch{}
}
function statePanelMarkup(pipeline,node){
 const conditions=new Map();
 for(const edge of flowEdges(pipeline)){
  if(edge.to!==node.key)continue;
  if(!conditions.has(edge.from))conditions.set(edge.from,new Set());
  conditions.get(edge.from).add(routeConditionCaption(pipeline,edge.when||'completed'));
 }
 const roleRows=pipeline.positions.filter(role=>conditions.has(role.key)).map(role=>
  `<button type="button" class="rt-list-row state-panel-row" data-position="${esc(role.key)}" onclick="RunTeamsSourcePipelinePanels.position(this.dataset.position)"><span><b>${esc(role.name)}</b><small>${esc([...conditions.get(role.key)].join(RunTeamsLocale.language==='en'?', ':'、'))}</small></span></button>`);
 const title='<span data-app-i18n="pipelineSettings.incomingRoles">流入岗位</span>';
 const empty='<p class="state-panel-empty" data-app-i18n="pipelineSettings.noIncomingRoles">尚未配置流入此状态的岗位。</p>';
 return positionSection(node.key,'incoming',title,roleRows.join('')||empty);
}
function positionMarkup(asset,key,locked){
 const p=state(current()),position=asset.pipeline.positions.find(row=>row.key===key),node=position||asset.pipeline.states?.find(row=>row.key===key);
 if(!node)return '<p data-app-i18n="pipelineEditor.stepRemoved">已移除环节。</p>';
 if(!position)return statePanelMarkup(asset.pipeline,node);
 const member=memberFor(p,position);
 const facts=position.kind==='employee'&&!member?'<p class="help" data-app-i18n="pipelineEditor.assigneeUnavailable">负责员工暂不可用</p>':'';
 const entry=positionConfigurationEntry(current(),position);
 const config=entry?RunTeamsEmployeeConfiguration.inlineParts(entry.key):null;
 return `<div class="settings-section-stack">${facts}${config?'<div class="position-configuration settings-section-stack">'+config.body+'</div>':''}${routeRows(asset,position,locked,{flat:true})}</div>`;
}
function options(items,value){return items.map(([key,label,labelKey,vars])=>`<option value="${esc(key)}" ${key===value?'selected':''}${labelKey?` data-app-i18n="${esc(labelKey)}"`:''}${vars?` data-app-i18n-vars="${esc(JSON.stringify(vars))}"`:''}>${esc(label)}</option>`).join('');}
function add(kind,{choice,name,stateKind='done'}={}){
 const s=current();if(!s)return;
 const panel=state(s);
 if(panel.conflict||kind==='positions'&&!choice)return;
 const asset=draft();if(!asset)return;
 const key='n-'+crypto.randomUUID().replace(/-/g,'').slice(0,12),p=asset.pipeline;
 const copy=(key,fallback)=>globalThis.RunTeamsLocale?.t(key,{},fallback)??fallback;
 if(kind==='states')(p.states||=[]).push({key,name:name||copy('pipelineEditor.defaultEnd','已完成'),kind:stateKind});
 else if(kind==='approval')p.positions.push({key,name:name||copy('pipelineEditor.defaultDecision','人工决定'),kind:'approval',prompt:copy('pipelineWork.review','请查看结果并决定下一步。')});
 else if(choice){
  p.positions.push({key,name:choice.employeeName,kind:'employee',employee_ref:choice.memberRef,skill_key:choice.skill.key});
 }
 return key;
}
function removalBlock(pipeline,kind,index){
 if(kind!=='positions')return '';
 const position=pipeline.positions[index];
 if(!position)return '';
 const field=(pipeline.parameters||[]).find(field=>['writers','visible_to','producers'].some(name=>field[name]?.includes(position.key)));
 if(field)return {key:'pipelineEditor.fieldUsesRole',vars:{name:field.label||field.key}};
 return '';
}
function remove(kind,index){
 const s=current(),p=s&&state(s),source=p&&(p.draft||p.data?.asset);
 if(!source?.pipeline[kind]?.[index]||p.conflict)return;
 const blocked=removalBlock(source.pipeline,kind,index);
 if(blocked){toast(RunTeamsLocale.t(blocked.key,blocked.vars),'info',blocked.key,blocked.vars);return false;}
 const asset=draft();
 if(!asset)return;
 const graph=asset.pipeline,[removed]=graph[kind].splice(index,1);
 if(graph.board_order&&(kind==='positions'||kind==='states'))graph.board_order=graph.board_order.filter(key=>key!==removed.key);
 if(kind==='positions'||kind==='states')graph.edges=graph.edges.filter(edge=>edge.from!==removed.key&&(graph.routing_policy==='flow-order'||edge.to!==removed.key));
 return true;
}
const flowKey=(s,id)=>'runteams.pipeline-flow:'+s.storageScope+':'+JSON.stringify(s.reference)+':'+id;
function flowState(s,id){s.flowStates||={};if(!s.flowStates[id]){try{s.flowStates[id]=JSON.parse(RunTeamsWorkState.getItem(flowKey(s,id))||'null')||{};s.flowStates[id].busy=false;if(s.flowStates[id].pending)s.flowStates[id].unknown=true;}catch(error){s.flowStates[id]={error:{key:'flowReadFailed'}};}}return s.flowStates[id];}
function taskFlowError(flow,work){
 const error=flow?.error;
 if(error?.state!==undefined&&(error.state!==work.state||error.visit!==work.snapshot_json?.pipeline_visit))return null;
 if(['completed','canceled','cancelled'].includes(work.state)&&['controlFailed','flowInputInvalid'].includes(error?.key))return null;
 return error;
}
function flowPhase(s,id){
 const flow=s.flowStates?.[id];
 return !s.recovering&&!s.errorKey&&flow?.busy==='submitting'&&flow.pending?.action==='continue'?'resuming':'';
}
function pendingSubmission(draft,visit,action){
 const command=draft.pending;
 return action&&command?.action===action&&command.expected_visit===visit?command:null;
}
function feedbackOptions(selection){
 return selection?.humanRequest?.options||[];
}
const optionValue=option=>option.value??option.label;
function feedbackChoice(draft,visit){
 const pending=pendingSubmission(draft,visit,'respond');
 return pending?pending.choice:draft.feedbackVisit===visit?draft.choice:undefined;
}
function feedbackOption(selection){
 const w=selection?.workflow,s=current();
 if(!s||!w)return null;
 const choice=feedbackChoice(flowState(s,w.id),w.snapshot_json.pipeline_visit);
 return feedbackOptions(selection).find(option=>optionValue(option)===choice)||null;
}
function feedbackConfigurationFields(selection){
 const waiting=selection?.workflow?.snapshot_json?.pipeline_waiting?.configuration_fields||[];
 const option=feedbackOption(selection);
 return [...new Set([...waiting,...(option?.configuration_fields||[])])];
}
function feedbackRequiresText(option){
 return ['text','fields_and_text'].includes(option?.input_mode);
}
function feedbackDraftText(draft,visit){
 return draft.feedbackVisit===visit?draft.response||'':'';
}
const approvalCopy=Object.freeze({approved:'通过',rejected:'退回',revise:'退回补齐',completed:'确认',always:'继续'});
function approvalChoices(workflow,definition){
 const request=workflow.snapshot_json.pipeline_waiting?.approval_request;
 const options=request?.options??flowEdges(definition).filter(edge=>edge.from===workflow.cursor_key)
  .map(edge=>({decision:edge.when||'completed'}));
 const topics=workflow.approval_note_choices||[];
 return options.flatMap(option=>{
  const decision=option.decision;
  const label=option.label||workText('decision.'+decision,approvalCopy[decision]??decision);
  if(decision==='approved'&&topics.length){
   return topics.map(topic=>({...topic,label:label+' · '+topic.label,value:'topic:'+topic.id,decision,note:topic.id}));
  }
  return [{...option,value:'decision:'+decision,label}];
 });
}
async function flow(action,decision=''){const s=current(),selection=S.sel,w=selection?.workflow;if(!s||selection.id!=='work'||!w||w.execution_blocked_by_restore)return;const f=flowState(s,w.id);const errorKey=taskFlowError(f,w)?.key;if(f.busy||f.preparing||errorKey==='flowReadFailed'||action==='respond'&&errorKey==='flowOptionStale')return;const previous=f.pending;
 try{ if(!f.pending){
  let response=document.getElementById('source_pipeline_response')?.value||'';
  if(action==='decide'){
   const definition=w.snapshot_json.pipeline_work?.asset?.pipeline||s.data.pipeline;
   const selected=document.querySelector('input[name="source_pipeline_choice"]:checked')?.value;
   const option=approvalChoices(w,definition).find(choice=>choice.value===selected);
   if(!option){
    const key='pipelineWork.chooseFeedback';
    throw Object.assign(Error(workText('chooseFeedback','请先选择一项。')),{detailKey:key});
   }
   decision=option.decision;
   response=option.note??response;
  }
  const choice=action==='respond'?document.querySelector('input[name="source_pipeline_choice"]:checked')?.value:'';
  const options=action==='respond'?feedbackOptions(selection):[];
  const option=options.find(item=>optionValue(item)===choice);
  const responseField=document.getElementById('source_pipeline_response');
  const materialWait=action==='respond'&&(w.snapshot_json.pipeline_waiting?.configuration_before||feedbackConfigurationFields(selection).length);
  const configuration=materialWait&&activeTaskConfiguration();
  const form=configuration&&document.getElementById('source_task_configuration');
  if(configuration&&configuration.state.needsRefresh){
   f.preparing=true;
   try{await saveTaskConfiguration(configuration);}finally{delete f.preparing;render();}
   return;
  }
  if(form)taskConfigurationDraft(form);
  const invalidConfiguration=form&&validateTaskConfiguration(configuration,form);
  const replyRequired=action==='retry'&&w.next_step?.kind==='recheck'&&w.turn_feedback?.questions?.length;
  const responseKey=replyRequired&&!response.trim()?'workflowDetail.responseTextRequired':options.length&&!option?'pipelineWork.chooseFeedback':
   !response.trim()&&(feedbackRequiresText(option)||!options.length&&action==='respond'&&(!materialWait||responseField))?
    'workflowDetail.responseTextRequired':'';
  if(invalidConfiguration||responseKey){
   f.responseError=responseKey;
   f.error='';
   render();
   if(invalidConfiguration)document.querySelector('#source_task_configuration [data-key][aria-invalid="true"]:not(:disabled)')?.focus();
   else if(responseKey)
    (document.getElementById('source_pipeline_response')||document.querySelector('input[name="source_pipeline_choice"]'))?.focus();
   return;
  }
  delete f.responseError;
  if(configuration){
   const {state}=configuration;
   if(!state.saving&&state.draft&&!state.pending){
    f.preparing=true;
    let needsReview;
    try{needsReview=await saveTaskConfiguration(configuration);}finally{delete f.preparing;}
    if(!owned(s)||S.sel!==selection||selection.workflow!==w)return;
    if(needsReview){render();return;}
   }
   if(state.saving||state.draft||state.pending||state.credentialBusy){
    const key='pipelineWork.finishSavingBeforeContinue';
    throw Object.assign(Error(RunTeamsLocale.t(key,{},'请等待配置保存后再继续。')),{detailKey:key});
   }
   delete state.notice;
  }
  const instruction=action==='retry'&&w.next_step?.kind==='recheck'?response.trim():'';
  const needsDirectory=action==='recover'&&preparationReasonFor(s,w)==='workspace_required';
  const directory=needsDirectory&&document.getElementById('source_pipeline_workspace_directory');
  if(needsDirectory&&!directory?.value.trim()){directory?.focus();return;}
  f.pending={operation_id:crypto.randomUUID(),reference:s.reference,workflow_id:w.id,expected_visit:w.snapshot_json.pipeline_visit,action,...(needsDirectory?{workspace_directory:directory.value.trim()}:action==='input'?{parameters:readCoreTaskParameters(document.getElementById('source_pipeline_input_repair'))}:action==='decide'?{decision,note:response}:action==='respond'?{response,...(choice?{choice}:{})}:action==='retry'?{verified:decision===true,...(instruction?{response:instruction}:{})}:{})};
 }}catch(error){if(action==='input')inputDraft(document.getElementById('source_pipeline_input_repair'));f.error={key:'flowInputInvalid',state:w.state,visit:w.snapshot_json.pipeline_visit,detail:error.message,detailKey:error.detailKey,detailVars:error.detailVars};render();return;}
 try{RunTeamsWorkState.setItem(flowKey(s,w.id),JSON.stringify(f));}catch(error){f.pending=previous;f.error={key:'controlNotSent',detail:error.message};render();return;}
 const command=f.pending,checking=!!f.unknown;
 const restoreStageAction=!checking&&(command.action==='continue'||command.action==='retry'&&w.next_step?.kind==='recheck');
 f.busy=checking||command.action==='recover'&&!command.workspace_directory?'checking':'submitting';render();
 try{
  if(RunTeamsWorkState.pending){
   try{await RunTeamsWorkState.flush(flowKey(s,w.id));}catch{
    if(!owned(s))return;
    if(!checking)f.pending=previous;
    if(!checking)f.error={key:'controlNotSent'};
    return;
   }
  }
  if(!owned(s))return;
  let receipt;
  try{receipt=await host().request(checking?'flow-operation':'flow',command);}
  catch(error){
   if(checking||error.confirmedReply&&error.code!=='operation_unknown')throw error;
   if(!owned(s))return;
   f.unknown=true;f.busy='checking';render();
   receipt=await host().request('flow-operation',command);
  }
  if(!owned(s))return;
  if(receipt.status==='unknown'){
   if(S.sel!==selection){f.unknown=true;return;}
   f.unknown=false;
   receipt=await host().request('flow',command);
  }
  if(!owned(s))return;
  if(receipt.status!=='committed'||Number(receipt.result?.workflow?.id)!==Number(w.id))throw Error('任务回执无效。');
  if(S.sel===selection)host().applyWorkReply(selection,receipt.result);
  Object.assign(f,{pending:null,unknown:false,error:'',inputValues:null,rawInputs:null,response:''});
  delete f.choice;delete f.feedbackVisit;delete f.preparation;delete f.workspaceDraft;
  void host().refresh({silent:true});
  host().workCommitted(s,w.id);
 }catch(error){
  if(!owned(s))return;
  if(error.code==='workflow_visit_changed'){
   Object.assign(f,{pending:null,unknown:false,error:{key:'flowMovedRefresh'},inputValues:null,rawInputs:null,response:''});
   delete f.choice;delete f.feedbackVisit;delete f.workspaceDraft;delete f.preparation;
   try{
    const current=await host().request('work',{reference:s.reference,workflow_id:w.id});
    if(owned(s)&&S.sel===selection&&(selection.workflow!==w||host().applyWorkReply(selection,current)))f.error={key:'flowMoved'};
   }catch{/* The operation was rejected. Keep the confirmed status even if the read fails. */}
   if(owned(s))void host().refresh({silent:true});
  }else if(error.code==='work_directory_invalid'&&error.confirmedReply){
   Object.assign(f,{pending:null,unknown:false,error:'',workspaceDraft:{visit:command.expected_visit,value:command.workspace_directory,invalid:true}});
  }else if(error.code==='work_preparation_required'&&error.confirmedReply){
   Object.assign(f,{pending:null,unknown:false,error:'',
    preparation:{visit:command.expected_visit,reason:error.reason}});
   if(command.workspace_directory)f.workspaceDraft={visit:command.expected_visit,value:command.workspace_directory};
   if(error.reason==='connection_required'&&S.sel===selection)
    RunTeamsEmployeeConfiguration.recheckTaskApplications(selection);
  }else if(error.code==='workflow_feedback_option_stale'&&error.confirmedReply){
   Object.assign(f,{pending:null,unknown:false,error:{key:'flowOptionStale',state:w.state,visit:command.expected_visit}});
  }else if(f.unknown||!error.confirmedReply||error.code==='operation_unknown'){
   f.unknown=true;f.error='';
  }else{
   f.pending=null;f.error={key:'controlFailed',state:w.state,visit:command.expected_visit};
  }
 }finally{
  f.busy=false;
  if(!owned(s)){if(f.pending)f.unknown=true;}
  else{
   if(f.pending||f.workspaceDraft||f.preparation||f.error&&!['flowMoved','flowMovedRefresh'].includes(f.error.key))RunTeamsWorkState.setItem(flowKey(s,w.id),JSON.stringify(f));
   else RunTeamsWorkState.removeItem(flowKey(s,w.id));
   render();
   if(restoreStageAction&&f.error?.key==='controlFailed'&&S.sel===selection&&document.activeElement===document.body)
    document.querySelector('.source-pipeline-work-drawer [data-stage-recovery]:not(:disabled)')?.focus({preventScroll:true});
  }
 }}
async function refreshTaskFeedback(){
 const s=current(),selection=S.sel,w=selection?.workflow;
 if(!s||s.recovering||s.errorKey||selection?.id!=='work'||!w)return;
 const f=flowState(s,w.id),error=taskFlowError(f,w);
 if(f.busy||error?.key!=='flowOptionStale')return;
 const currentSelection=()=>owned(s)&&S.sel===selection&&selection.workflow===w;
 f.busy='refreshing';
 render();
 try{
  const reply=await host().request('work',{reference:s.reference,workflow_id:w.id});
  if(currentSelection()&&host().applyWorkReply(selection,reply)){
   const options=feedbackOptions(selection);
   if(f.feedbackVisit===selection.workflow.snapshot_json?.pipeline_visit&&f.choice&&
      !options.some(option=>optionValue(option)===f.choice)){
    delete f.choice;
    if(options.length&&f.response)f.unassignedResponse=f.response;
   }
   delete f.error;
   const {busy,...draft}=f;
   RunTeamsWorkState.setItem(flowKey(s,w.id),JSON.stringify(draft));
  }
 }catch{
  if(currentSelection())error.refreshFailed=true;
 }finally{
  f.busy=false;
  if(owned(s)&&S.sel===selection)render();
 }
}
async function recoverPendingTaskActions(selection){
 const s=current(),w=selection?.workflow;
 if(!s||s.recovering||s.errorKey||S.sel!==selection||!w||w.execution_blocked_by_restore)return;
 const configuration=activeTaskConfiguration();
 if(configuration?.state.pending)await saveTaskConfiguration(configuration);
 if(!owned(s)||S.sel!==selection||selection.workflow!==w)return;
 const f=flowState(s,w.id);
 if(!f.pending||f.busy||f.preparing)return;
 try{await flow(f.pending.action);}catch{/* A persisted operation can be recovered on the next read. */}
}
function inputDraft(form){const s=current(),w=S.sel?.workflow;if(!s||!w||!form)return;const f=flowState(s,w.id);if(f.pending||f.error?.key==='flowReadFailed')return;f.rawInputs={};
 for(const field of form.querySelectorAll('[data-task-parameter]')){const {key,type}=field.dataset;if(!key)continue;f.rawInputs[key]=['multiselect','checklist'].includes(type)?[...field.querySelectorAll('input:checked')].map(n=>n.value):type==='checkbox'?!!field.querySelector('input')?.checked:field.querySelector('input,textarea,select')?.value||'';}
 try{f.inputValues=readCoreTaskParameters(form);}catch(error){/* Keep partial structured text without treating typing as submission. */}
 try{RunTeamsWorkState.setItem(flowKey(s,w.id),JSON.stringify({inputValues:f.inputValues,rawInputs:f.rawInputs,pending:f.pending,unknown:f.unknown}));}catch(error){f.error={key:'flowDraftFailed',detail:error.message};}}
function restoreInputDraft(s,selection,f){requestAnimationFrame(()=>{if(!owned(s)||S.sel!==selection||f.pending)return;const form=document.getElementById('source_pipeline_input_repair');for(const field of form?.querySelectorAll('[data-task-parameter]')||[]){const value=f.rawInputs?.[field.dataset.key];if(value===undefined)continue;if(['multiselect','checklist'].includes(field.dataset.type)){for(const n of field.querySelectorAll('input'))n.checked=value.includes(n.value);}else{const n=field.querySelector('input,textarea,select');if(n){if(field.dataset.type==='checkbox')n.checked=value;else n.value=value;}}}});}

function answer(value,choice){const s=current(),w=S.sel?.workflow;if(!s||!w)return;const f=flowState(s,w.id);if(f.pending||f.preparing||['flowReadFailed','flowOptionStale'].includes(taskFlowError(f,w)?.key))return;
 value??=feedbackDraftText(f,w.snapshot_json.pipeline_visit);
 if(f.feedbackVisit!==w.snapshot_json.pipeline_visit){delete f.choice;delete f.optionResponses;delete f.unassignedResponse;}
 const previous=f.choice;
 if(choice!==undefined){
  const options=feedbackOptions(S.sel);
  if(options.length&&previous!==choice){
   const previousOption=options.find(option=>optionValue(option)===previous);
   if(feedbackRequiresText(previousOption)){
    f.optionResponses={...f.optionResponses,[previous]:value};
   }
   if(Object.hasOwn(f.optionResponses||{},choice))value=f.optionResponses[choice];
   else if(f.unassignedResponse&&feedbackRequiresText(options.find(option=>optionValue(option)===choice))){
    value=f.unassignedResponse;delete f.unassignedResponse;
   }else value='';
  }
  f.choice=choice;
 }
 f.response=value;f.feedbackVisit=w.snapshot_json.pipeline_visit;
 const changedChoice=choice!==undefined&&previous!==choice;
 if(f.responseError&&value.trim()&&w.next_step?.kind==='recheck'){
  delete f.responseError;
  document.getElementById('source_recheck_error')?.remove();
 }
 const detailKey=f.error?.key==='flowInputInvalid'?f.error.detailKey:'';
 const cleared=detailKey==='pipelineWork.chooseFeedback'&&changedChoice||
  detailKey==='pipelineWork.fillFeedback'&&(changedChoice||!!value.trim());
 if(cleared)delete f.error;
 RunTeamsWorkState.setItem(flowKey(s,w.id),JSON.stringify({response:value,choice:f.choice,optionResponses:f.optionResponses,unassignedResponse:f.unassignedResponse,feedbackVisit:f.feedbackVisit,pending:f.pending,unknown:f.unknown}));
 if(changedChoice||cleared){
  const selection=S.sel;
  render();
  if(changedChoice)requestAnimationFrame(()=>{if(owned(s)&&S.sel===selection)document.querySelector('input[name="source_pipeline_choice"]:checked')?.focus({preventScroll:true});});
 }
}
function handoffMarkup(issue,definition,contract,names,sourceRunId){
 if(!issue.message&&!issue.reason)return '';
 const labels=[...new Set((issue.fields||[]).map(key=>
  definition.parameters?.find(p=>p.key===key)?.label||contract?.input_schema?.properties?.[key]?.title
 ).filter(Boolean))];
 const missingAssets=!!issue.assets?.length;
 const responsible=issue.responsible_positions||[];
 const needsUser=issue.requires_user_input_or_authorization;
 const owner=responsible.map(key=>names.get(key)).filter(Boolean).join('、')||names.get(issue.from);
 const destination=names.get(issue.to);
 return `<section class="source-work-handoff doc-reader-prose work-record-report">
  <p>${destination?workLabel('handoffWaitingFor','{name}暂时无法继续。',{name:destination}):
   workLabel('handoffWaiting','下一岗位暂时无法继续。')}</p>
  ${labels.length?'<p>'+workLabel('handoffMissingInformation','还缺少 {name}。',{name:labels.join('、')})+'</p>':''}
  ${missingAssets?'<p>'+workLabel('handoffMissingMaterials','接收岗位缺少工作所需的资料。')+'</p>':''}
  <p>${needsUser?workLabel('handoffUserAccess','请补充所需资料，或确认接收岗位可以读取。'):
   owner?workLabel('handoffEmployeeOwns','由{name}处理，暂时无需补充。',{name:owner}):
    workLabel('handoffNoUserAction','员工会先整理交接内容，暂时无需补充。')}</p>
  ${sourceRunId?attemptLink(sourceRunId,'viewHandoffExecution','查看上一步的运行记录'):''}</section>`;
}
function programWork(selection,runId,detached=false){
 const s=current(),w=selection?.workflow;if(!s||!selection||!detached&&selection!==S.sel||selection.id!=='work'||!w)return null;
 if(runId==null){
  const original=w.snapshot_json,preparation=original?.pipeline_setup_required;
  if(!preparation||original.send_admitted||original.employee_run_id||!Number.isSafeInteger(preparation.chat_id)||preparation.chat_id!==original.work_chat_id)return null;
  if(host().referenceKey(original.pipeline_work?.reference)!==host().referenceKey(s.reference)||!host().referenceKey(s.reference))return null;
  return {run:null,snapshot:original,id:preparation.chat_id};
 }
 const run=w.employee_runs?.find(row=>row.id===runId),order=run?.input_json;if(!order||!Number.isSafeInteger(order.chat_id))return null;
 const original=[w.snapshot_json,...(w.snapshot_json?.pipeline_history||[]).map(item=>item.snapshot)].find(snapshot=>
  snapshot?.employee_run_id===run.id&&snapshot.work_chat_id===order.chat_id&&snapshot.pipeline_visit===order.pipeline_visit&&snapshot.pipeline_generation===order.pipeline_generation);
 if(!original||host().referenceKey(original.pipeline_work?.reference)!==host().referenceKey(s.reference)||!host().referenceKey(s.reference))return null;
 return {run,snapshot:original,id:order.chat_id};
}
let programSelection=null,privateProgramContext=null;
function programContext(){
 const selection=programSelection,context=privateProgramContext,original=context&&programWork(selection,context.run?.id??null,true);
 return original&&context.owner===current()&&context.workflow===selection.workflow&&original.run===context.run&&original.snapshot===context.snapshot&&original.id===context.id?context:null;
}
function workAuthorizationContext(runId){
 const selection=S.sel,original=programWork(selection,runId);if(!original)return null;
 if(programSelection===selection&&privateProgramContext?.id===original.id&&privateProgramContext.snapshot===original.snapshot)return privateProgramContext;
 programSelection=selection;privateProgramContext=Object.assign(original,{owner:current(),workflow:selection.workflow});
 return privateProgramContext;
}
function preparationReasonFor(s,work){
 const local=s.flowStates?.[work.id]?.preparation;
 return local&&local.visit===work.snapshot_json.pipeline_visit?local.reason:work.snapshot_json.pipeline_setup_required?.reason;
}
function workspaceDirectory(input){
 const s=current(),w=S.sel?.workflow;
 if(!s||!w)return;
 const f=flowState(s,w.id);
 if(f.pending)return;
 f.workspaceDraft={visit:w.snapshot_json.pipeline_visit,value:input.value};
 input.removeAttribute('aria-invalid');input.removeAttribute('aria-describedby');
 document.getElementById('source_pipeline_workspace_error')?.remove();
 const button=document.querySelector('[data-confirm-workspace-directory]');
 if(button)button.disabled=!input.value.trim();
}
async function retryTaskApplications(){
 const s=current(),selection=S.sel;
 if(!s||!selection?.workflow||selection.applicationDirectory==='loading')return;
 selection.applicationDirectory='loading';
 render();
 try{await RunTeamsEmployeeDirectory.refresh({localFirst:true});}catch{}
 if(!owned(s)||S.sel!==selection)return;
 selection.applicationDirectory='loaded';
 render();
}
function taskApplicationSettings(selection,reference,locked){
 const entry=RunTeamsEmployeeDirectory.entryFor(reference);
 if(!entry&&selection.applicationDirectory==='loaded')return {body:RunTeamsLoadFailure.markup({
  variant:'section',compact:true,title:'暂时无法读取列表',titleKey:'employeeSettings.appsReadFailed',
  retry:'RunTeamsSourcePipelinePanels.retryTaskApplications()',
 }),ready:false};
 if(!entry&&!selection.applicationDirectory)queueMicrotask(()=>{
  if(S.sel===selection)void retryTaskApplications();
 });
 return RunTeamsEmployeeConfiguration.taskApplications(entry,selection,locked);
}
async function configureChat(panel,key,isCurrent){
 const reference=panel.context?.source_pipeline_workspace;
 const stillHere=()=>isCurrent()&&S.conversationPanel===panel;
 if(!reference||!stillHere())return false;
 const data=await host().request('settings',{reference});
 if(!stillHere())return false;
 const pipeline=data.asset.pipeline;
 const s={reference,data:{name:pipeline.name},panels:{data}};
 const position=key&&pipeline.positions.find(item=>item.key===key&&item.kind==='employee');
 const member=position&&memberFor(state(s),position);
 const entry=key?(member&&memberConfigurationEntry(s,member)):ownConfigurationEntry(s);
 if(!entry)return false;
 await RunTeamsEmployeeConfiguration.open(entry,{returnToChat:true});
 return true;
}
async function configureOwn(authorizationContext){
 const s=current();if(!s)return;
 return RunTeamsEmployeeConfiguration.open({...ownConfigurationEntry(s),authorizationContext});
}
function workText(key,fallback,vars={}){const locale=window.RunTeamsLocale||(typeof RunTeamsLocale==='undefined'?null:RunTeamsLocale);return locale?.t?.('pipelineWork.'+key,vars,fallback)??fallback;}
function workLabel(key,fallback,vars={}){
 const full='pipelineWork.'+key,attributes=Object.keys(vars).length?` data-app-i18n-vars="${esc(JSON.stringify(vars))}"`:'';
 return `<span data-app-i18n="${full}"${attributes}>${esc(workText(key,fallback,vars))}</span>`;
}
const taskConfigurationKey=(s,id)=>'runteams.pipeline-flow:'+s.storageScope+':'+JSON.stringify(s.reference)+':'+id+':configuration';
const taskConfigurationFields=()=>RunTeamsConfigurationFields.create({icon:ICON,singleSelect:csel,idPrefix:'source_task_configuration_',requiredLabel:()=>requiredTaskInputMark()});
function taskConfigurationState(s,id){
 s.taskConfigurationStates||={};
 if(!s.taskConfigurationStates[id]){
  const key=taskConfigurationKey(s,id);
  let saved;
  try{
   saved=JSON.parse(RunTeamsWorkState.getItem(key)||'null')||{};
   if(!saved||typeof saved!=='object'||Array.isArray(saved))throw Error('Invalid task configuration draft');
  }catch{saved={loadFailed:true};}
  if(saved.loadFailed){
   saved={};
   try{RunTeamsWorkState.removeItem(key);}catch{/* The next edit can persist a fresh draft. */}
  }else if(saved.conflict){
   if(saved.draft||saved.values)saved.needsRefresh=true;
   delete saved.conflict;
  }
  delete saved.busy;
  saved.saving=false;
  if(saved.values&&!saved.draft)saved.draft=saved.values;
  delete saved.values;
  if(saved.pending)saved.unknown=true;
  s.taskConfigurationStates[id]=saved;
 }
 return s.taskConfigurationStates[id];
}
const configurationMessage=(key,fallback)=>({namespace:'pipelineWork',key,fallback});
const taskConfigurationUpdated=()=>configurationMessage('configurationUpdated','配置已更新，请检查后继续。');
const draftTransportFailed=()=>configurationMessage('configurationDraftTransportFailed','暂时无法保存配置草稿。请保留此页并重试。');
function persistTaskConfiguration(s,id,state){
 const key=taskConfigurationKey(s,id);
 if(state.pending||state.draft||state.needsRefresh||state.previousEdits){
  const {credentialBusy,credentialError,notice,...saved}=state;
  RunTeamsWorkState.setItem(key,JSON.stringify(saved));
 }else if(RunTeamsWorkState.getItem(key)!=null)RunTeamsWorkState.removeItem(key);
}
function requiredConfigurationReady(fields,values){
 return fields.every(key=>{
  const value=values?.[key];
  return value!=null&&(typeof value!=='string'||!!value.trim())&&(!Array.isArray(value)||value.length>0);
 });
}
function validateTaskConfiguration({c,state,selection},form){
 if(!form)return false;
 const required=new Set(feedbackConfigurationFields(selection));
 const visible=new Set([...form.querySelectorAll('[data-key]')].map(node=>node.dataset.key));
 const fields=c.fields.filter(field=>required.has(field.key)||field.required&&visible.has(field.key));
 const missing=fields.filter(field=>!requiredConfigurationReady([field.key],state.draft||c.values));
 state.errors={};
 for(const field of missing)state.errors[field.key]={key:'fieldError.required',fallback:'此项为必填项。'};
 for(const group of taskConfigurationGroups(c.fields,current()?.data?.pipeline))
  if(group.fields.some(field=>state.errors[field.key]))(selection.workSections??={})[group.key]=true;
 return missing.length>0;
}
function combinedTaskConfiguration(selection){
 return !!selection?.humanRequest&&(!!selection.workflow?.snapshot_json?.pipeline_waiting?.configuration_before||
  feedbackConfigurationFields(selection).length>0);
}
function taskConfigurationDraft(form,commit=false,target=null){
 const s=current(),selection=S.sel,w=selection?.workflow,c=selection?.taskConfiguration;
 if(!s||selection?.id!=='work'||!w||!c?.editable||target?.closest('.credential-field'))return;
 const flow=flowState(s,w.id);if(flow.pending||flow.preparing)return;
 const state=taskConfigurationState(s,w.id);if(state.saving||state.pending||state.credentialBusy)return;
 RunTeamsConfigurationForm.cancelSave(state);
 state.revision??=c.revision;
 if(!state.draft)state.baseValues=structuredClone(c.values);
 state.draft=RunTeamsConfigurationForm.draft(c.fields,taskConfigurationFields().collect(c.fields,form,state.draft||c.values),state.baseValues||c.values);
 if(!state.draft){state.revision=null;delete state.baseValues;delete state.reviewFields;}
 state.notice='';
 for(const node of form.querySelectorAll?.('.credential-field input,.credential-field button:not(.credential-info-trigger)')||[]){
  const key=node.closest('.credential-field')?.dataset.field;
  node.disabled=!!state.draft||!!state.credentialBusy||!c.credential_fields?.[key]?.ready;
 }
 try{
  persistTaskConfiguration(s,w.id,state);
  if(state.error?.key==='configurationDraftTransportFailed')state.error='';
 }catch{state.error=draftTransportFailed();}
 const confirmation=form.closest?.('.source-pipeline-work-drawer')?.querySelector('[data-confirm-task-configuration]');
 if(confirmation)confirmation.disabled=!state.needsRefresh&&!requiredConfigurationReady(w.snapshot_json.pipeline_waiting.configuration_fields,state.draft||c.values);
 const status=form.querySelector('[data-task-configuration-status]');
 if(status){
  status.className='configuration-error';
  status.innerHTML=state.error?RunTeamsConfigurationFields.errorMarkup(state.error):'';
 }
 // Combined wait forms save only after the response and required settings pass validation.
 if(commit&&(state.draft||state.needsRefresh)&&!state.reviewFields?.length&&!combinedTaskConfiguration(selection))
  RunTeamsConfigurationForm.scheduleSave(state,()=>saveTaskConfiguration({s,selection,w,c,state}));
}
function confirmTaskConfiguration(form){
 const owner=activeTaskConfiguration();
 if(!owner||combinedTaskConfiguration(owner.selection))return;
 taskConfigurationDraft(form);
 return saveTaskConfiguration(owner);
}
function leaveTaskConfiguration(){
 const s=current(),w=S.sel?.workflow,form=document.getElementById('source_task_configuration');
 if(s&&w&&form&&!taskConfigurationState(s,w.id).error)taskConfigurationDraft(form,true);
}
async function saveTaskCredential(owner,key,value,input){
 const {s,selection,w,c,state}=owner;
 if(state.credentialBusy||state.saving||state.pending||state.draft||!c.editable)return;
 const inputId=input?.id,focused=input?.closest?.('.credential-field')?.contains(document.activeElement);
 state.credentialBusy=key;state.credentialError='';
 if(focused)document.activeElement.blur();
 render();
 try{
  const result=await host().request('work-configuration',{reference:s.reference,workflow_id:w.id,action:'credential',expected_revision:c.revision,field:key,value});
  if(!owned(s)||S.sel!==selection)return;
  selection.taskConfiguration=result.configuration;
 }catch(error){
  if(owned(s)&&S.sel===selection){
   if(error.code==='task_configuration_conflict'){
    await refreshTaskConfiguration(owner);
    if(host().sameScope(s)){
     try{persistTaskConfiguration(s,w.id,state);}catch{state.error=draftTransportFailed();}
    }
   }else state.credentialError=error.message;
  }
 }finally{
  state.credentialBusy=null;
  if(owned(s)&&S.sel===selection){
   render();
   const next=inputId&&document.getElementById(inputId);
   const restoreFocus=focused&&document.activeElement===document.body;
   if(next&&state.credentialError&&typeof value==='string'&&value)RunTeamsConfigurationFields.restoreCredentialInput(next,value,restoreFocus);
   else if(next&&restoreFocus)RunTeamsConfigurationFields.focusCredentialAction(next);
  }
  value=null;
 }
}
function taskCredentialOwner(target){
 const s=current(),selection=S.sel,w=selection?.workflow,c=selection?.taskConfiguration;
 if(!s||selection.id!=='work'||!w||!c||!target.closest?.('#source_task_configuration'))return null;
 return {s,selection,w,c,state:taskConfigurationState(s,w.id)};
}
function mergeTaskConfiguration(state,previous,latest){
 if(!state.draft)return {draft:null,reviewFields:[],previousEdits:state.previousEdits};
 const base=state.baseValues||(state.revision===previous.revision?previous.values:null);
 const same=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
 const values={...latest?.values},reviewFields=[];
 const previousEdits={...state.previousEdits};
 const currentFields=new Set((latest?.fields||[]).filter(field=>field.type!=='secret').map(field=>field.key));
 for(const {key,type} of previous.fields){
  if(type==='secret'||(base&&same(base[key],state.draft[key])))continue;
  if(!base||!currentFields.has(key)){
   if(Object.hasOwn(state.draft,key))previousEdits[key]=state.draft[key];
   continue;
  }
  const local=state.draft[key];
  if(same(local,values[key]))continue;
  if(!same(base[key],values[key]))reviewFields.push(key);
  if(local===undefined)delete values[key];else values[key]=local;
 }
 return {
  draft:latest?RunTeamsConfigurationForm.draft(latest.fields,values,latest.values):null,
  reviewFields,previousEdits:Object.keys(previousEdits).length?previousEdits:null,
 };
}
async function refreshTaskConfiguration({s,selection,w,c,state}){

 state.needsRefresh=true;
 try{
  const {configuration}=await host().request('work-configuration',{reference:s.reference,workflow_id:w.id,action:'read'});
  if(!host().sameScope(s))return;
  if(configuration!==null&&(!Array.isArray(configuration?.fields)||!configuration.values||typeof configuration.revision!=='string'))
   throw Error('Invalid configuration read');
  if(selection.workflow?.snapshot_json.pipeline_visit===w.snapshot_json.pipeline_visit)
   selection.taskConfiguration=configuration;
  const merged=mergeTaskConfiguration(state,c,configuration);
  Object.assign(state,merged,{revision:merged.draft?configuration.revision:null,errors:{},error:'',notice:taskConfigurationUpdated()});
  if(merged.draft)state.baseValues=structuredClone(configuration.values);else delete state.baseValues;
  delete state.needsRefresh;
 }catch{
  state.error=configurationMessage('configurationRefreshFailed','暂时无法更新配置，请稍后再试。');
 }
}
function activeTaskConfiguration(){
 const s=current(),selection=S.sel,w=selection?.workflow,c=selection?.taskConfiguration;
 return s&&selection?.id==='work'&&w&&c?{s,selection,w,c,state:taskConfigurationState(s,w.id)}:null;
}
async function saveTaskConfiguration(owner=activeTaskConfiguration()){
 if(!owner)return;
 const {s,selection,w,c,state}=owner;
 const inScope=()=>host().sameScope(s);
 if(!inScope()||state!==taskConfigurationState(s,w.id)||state.saving||state.credentialBusy||
  !state.pending&&!state.needsRefresh&&(!c.editable||!state.draft))return;
 const visible=()=>owned(s)&&S.sel?.type===selection.type&&S.sel?.id==='work'&&S.sel.workflow?.id===w.id;
 if(state.needsRefresh&&!state.pending){
  state.saving=true;
  if(visible())render();
  try{
   await refreshTaskConfiguration(owner);
   if(inScope())persistTaskConfiguration(s,w.id,state);
  }catch{state.error=draftTransportFailed();}
  finally{state.saving=false;if(visible())render();}
  return true;
 }
 let needsReview=false;
 await RunTeamsConfigurationForm.transact(state,{
  prepare:()=>{
   const values=Object.fromEntries(Object.entries(state.draft).filter(([,value])=>value!==''&&value!==undefined&&value!==null));
   return {reference:s.reference,workflow_id:w.id,action:'save',expected_revision:state.revision||c.revision,values};
  },
  owned:inScope,paint:()=>{if(visible())render();},form:()=>visible()?document.getElementById('source_task_configuration'):null,
  persist:async()=>{
   try{persistTaskConfiguration(s,w.id,state);if(RunTeamsWorkState.pending)await RunTeamsWorkState.flush(taskConfigurationKey(s,w.id));}
   catch(error){throw Object.assign(error,{uiMessage:state.unknown?state.error:draftTransportFailed()});}
  },
  send:async(pending,checking)=>{
   const result=await host().request('work-configuration',{...pending,action:checking?'receipt':'save'});
   if(result?.status==='committed')return {status:'committed',value:result.configuration};
   if(result?.status==='unknown'&&checking)return {status:'not_found'};
   throw Error('Unconfirmed configuration receipt');
  },
  accept:configuration=>{
   if(!configuration||!Array.isArray(configuration.fields)||!configuration.values||typeof configuration.revision!=='string')throw Error('Invalid configuration receipt');
   if(visible())S.sel.taskConfiguration=configuration;
  },
  confirmedError:error=>!!error.confirmedReply,
  accepted:()=>{state.revision=null;delete state.baseValues;delete state.reviewFields;},
  rejected:async error=>{
   if(!state.pending&&error.code==='task_configuration_conflict'){
    needsReview=true;
    await refreshTaskConfiguration(owner);
    return;
   }
   const drawer=visible()?S.sel:selection;
   for(const group of taskConfigurationGroups(c.fields,s.data?.pipeline)){
    if(group.fields.some(field=>state.errors?.[field.key]))(drawer.workSections??={})[group.key]=true;
   }
  }
 },{receipt:!!state.pending&&!state.retry});
 return needsReview;
}
function taskConfigurationGroups(fields,pipeline){
 const definitions=new Map((pipeline?.parameters||[]).filter(p=>p.source==='user'&&p.display==='setup').map(p=>[p.key,p]));
 const groups=new Map();
 for(const field of fields){
  const current=definitions.get(field.key);
  // Existing work retains its fields and values; only an absent presentation group
  // can come from the matching current declaration.
  const group=field.group||(current?.type===field.type?current.group:'')||'';
  const key=group?'configuration-group-'+encodeURIComponent(group):'configuration-field-'+encodeURIComponent(field.key);
  if(!groups.has(key))groups.set(key,{key,label:group||field.label||field.key,fields:[]});
  groups.get(key).fields.push(field);
 }
 return [...groups.values()];
}
function taskConfigurationInputs(selection,position,submissionLocked=false){
 const s=current(),w=selection.workflow,c=selection.taskConfiguration;if(!c?.fields?.length)return null;
 const state=taskConfigurationState(s,w.id);
 // Scope the display to the active position while keeping the complete save payload.
 const feedbackFields=feedbackConfigurationFields(selection);
 const required=feedbackFields.length?feedbackFields:null;
 const fields=c.editable&&position?.kind==='employee'
  ?c.fields.filter(field=>(!required||required.includes(field.key))&&(!field.visible_to?.length||field.visible_to.includes(position.key)))
  :[];
 const locked=submissionLocked||state.saving||!!state.pending||!!state.credentialBusy;
 const disabled=field=>{
  const credential=c.credential_fields?.[field.key];
  return locked||!!credential&&(!credential.ready||!!state.draft);
 };
 return {fields,state,required,locked,disabled};
}
function taskConfigurationPreviousEdits(state,c){
 if(!state.previousEdits)return '';
 return `<details class="source-work-muted"><summary>${workLabel('configurationPreviousEdits','上次未保存的输入')}</summary><dl>${
  Object.entries(state.previousEdits).map(([key,value])=>`<dt>${esc(c?.fields.find(field=>field.key===key)?.label||key)}</dt><dd>${esc(typeof value==='string'?value:JSON.stringify(value))}</dd>`).join('')
 }</dl></details>`;
}
function taskConfigurationMarkup(selection,position,needed,submissionLocked=false){
 const s=current(),c=selection.taskConfiguration,inputs=taskConfigurationInputs(selection,position,submissionLocked);
 if(!inputs?.fields.length)return taskConfigurationPreviousEdits(taskConfigurationState(s,selection.workflow.id),c);
 const {fields,state,required,disabled}=inputs;
 const value=state.draft||c.values;
 const editor=taskConfigurationFields();
 const renderField=(field,labelInSection)=>{
  const credential=c.credential_fields?.[field.key];
  return editor.field({...field,label:field.label||field.key,required:!!required||field.required,
   ...(labelInSection?{labelInSection:true,helpTooltip:false,showRequiredHint:false}:{}),
   disabled:disabled(field),
   ...(credential?{localCredential:credential}:{}),
   options:(field.options||[]).map(option=>[option,option])},value?.[field.key],state.errors?.[field.key])+
   (state.reviewFields?.includes(field.key)?`<p class="source-work-muted">${workLabel('configurationSavedValue','最新保存值：{value}',{
    value:typeof c.values[field.key]==='string'?c.values[field.key]:JSON.stringify(c.values[field.key]??''),
   })}</p>`:'');
 };
 const status=state.credentialError||(!state.pending&&state.error);
 const open=!!(needed||required||state.pending||state.draft||status);
 const controls=taskConfigurationGroups(fields,s.data?.pipeline).map(group=>{
  const first=group.fields[0],singleTitle=group.fields.length===1&&group.label===(first.label||first.key);
  const mark=singleTitle?editor.requiredMark({...first,required:!!required||first.required}):'';
  const title=mark?`<span>${esc(group.label)}${mark}</span>`:esc(group.label);
  const body=group.fields.map(field=>renderField(field,singleTitle)).join('');
  return RunTeamsWorkRecords.taskSection(selection,group.key,title,body,open);
 }).join('');
 const publishingHint=selection.signingSetup&&fields.some(field=>['support_url','privacy_url','terms_url'].includes(field.key))?
  `<p class="source-work-muted">${workLabel('signingPublishingHint','Bundle ID 用于构建签名。支持页面、隐私政策和条款可在发布前补齐。')}</p>`:'';
 const feedback=`<p class="${state.notice&&!status?'source-work-muted':'configuration-error'}" role="status" data-task-configuration-status>${status?RunTeamsConfigurationFields.errorMarkup(status):state.notice?workLabel(state.notice.key,state.notice.fallback):''}</p>`;
 const explicitSave=state.draft&&!needed?
  `<button type="submit" class="btn"${inputs.locked?' disabled':''}>${workLabel('configurationSave','保存配置')}</button>`:'';
 return RunTeamsConfigurationForm.markup({id:'source_task_configuration',
  attrs:'onsubmit="event.preventDefault();RunTeamsSourcePipelinePanels.confirmTaskConfiguration(this)" oninput="RunTeamsSourcePipelinePanels.taskConfigurationDraft(this,false,event.target)" onchange="RunTeamsSourcePipelinePanels.taskConfigurationDraft(this,true,event.target)"',
  body:publishingHint+controls+feedback+taskConfigurationPreviousEdits(state,c)+explicitSave});
}
function attemptLink(runId,key,label){
 return `<button type="button" class="settings-section-action" data-attempt-focus="${key}-${Number(runId)}" onclick="RunTeamsWorkRecords.openAttempt(${Number(runId)})">${workLabel(key,label)}</button>`;
}
function taskReportDelivery(selection,hasFiles){
 const s=current(),work=selection.workflow;
 const hasStageReport=(work.artifacts||[]).some(file=>(file.purpose||file.meta_json?.purpose)==='document');
 if(!s||!(work.task_delivery?.show_report??(!hasFiles||hasStageReport||work.state!=='completed')))return null;
 const id='task-report-'+work.id;
 const name=work.task_delivery?.report_name||work.task?.title||selection.recordTitle||workText('title','任务');
 const resolveDocumentId=async()=>{
  if(!owned(s)||S.sel!==selection)return null;
  const report=await host().request('task-report',{reference:s.reference,workflow_id:Number(work.id)});
  return report.document_id;
 };
 return {id,name,purpose:'document',taskReport:true,storage_scope:'device',resolveDocumentId};
}
function signingEntry(selection){
 const s=current(),w=selection?.workflow,source=selection?.signingSetup?.employee_source;
 if(!s||!w||!source)return null;
 return memberConfigurationEntry(s,{name:w.employee_runs?.[0]?.employee_name,source,reference:w.snapshot_json.employee_reference});
}
function mountSigningConfiguration(selection){
 const entry=signingEntry(selection);
 if(entry)void RunTeamsEmployeeConfiguration.mountInline(entry,selection);
}
function savedSigningTeam(selection){
 const config=RunTeamsEmployeeConfiguration.current();
 return !!config&&config.entry.key===signingEntry(selection)?.key&&!config.draft&&!config.pending&&!config.saving&&
  !config.loading&&!config.error&&!config.conflict&&!!String(config.data?.values?.apple_team_id||'').trim();
}
function resumeSigning(){
 const selection=S.sel,s=current(),w=selection?.workflow;
 if(!s||!w||!selection.signingSetup)return;
 if(!pendingSubmission(flowState(s,w.id),w.snapshot_json.pipeline_visit,'resume_setup')&&!savedSigningTeam(selection)){
  toast(workText('signingSaveTeam','填写 Apple Team ID，保存后继续。'),'info');return;
 }
 return flow('resume_setup');
}
function signingConfigurationMarkup(selection,submissionLocked){
 const entry=signingEntry(selection);
 if(!entry)return '';
 const config=RunTeamsEmployeeConfiguration.inlineParts(entry.key);
 return RunTeamsWorkRecords.taskSection(selection,'signing',workLabel('signingTitle','iPhone 真机签名'),
  `<div class="source-work-signing" data-signing-configuration>
   <p>${workLabel('signingTeamHelp','填写项目的 Apple Team ID，离开输入框即保存。')}</p>
   <p>${workLabel('signingMacHelp','在执行 Mac 上准备 Apple Development 证书和私钥，以及匹配 Bundle ID 和 iPhone 的描述文件。Xcode 自动签名会管理描述文件。')}</p>
   ${submissionLocked?`<fieldset disabled>${config?.body||''}</fieldset>`:config?.body||''}
  </div>`,true);
}
function parkedExecution(w,definition){
 const frozen=w.snapshot_json||{};
 if(w.state!=='blocked'||!frozen.pipeline_applied_result||!frozen.employee_run_id||
  frozen.pipeline_waiting||frozen.pipeline_handoff||frozen.pipeline_unresolved||frozen.pipeline_recovery_pending||
  !definition.states?.some(state=>state.key===w.cursor_key&&state.kind==='pool'))return null;
 const run=w.employee_runs?.find(run=>run.id===frozen.employee_run_id&&run.state==='completed'&&
  run.position_key===frozen.pipeline_work?.position_key);
 return run?.output_json?run:null;
}
function feedbackBlocker(wait){
 return wait.prompt?.trim()||wait.result?.summary?.trim()||
  (wait.kind==='result'&&wait.result?.issues?.filter(RunTeamsWorkRecords.hasFailureReason).join('\n'))||'';
}
function stopDescription(detail){
 const messages={
  visit_limit:['stopVisitLimit','已达 {limit} 次上限，任务停在当前岗位。',{limit:detail?.limit}],
  waiting_in_column:['stopWaitingInColumn','任务在「{name}」等待处理。',{name:detail?.name}],
  dropped_in_column:['stopDroppedInColumn','任务在「{name}」结束。',{name:detail?.name}],
  user_paused:['stopUserPaused','暂停前，这项任务还在排队。'],
  interrupted_by_team_pause:['stopInterruptedByTeamPause','暂停团队时，当前步骤已停止。'],
  resume_launch_rejected:['stopResumeLaunchRejected','系统未能启动上次的继续请求。'],
  restored_from_trash:['stopRestoredFromTrash','任务已从垃圾箱恢复，暂未继续执行。'],
  result_missing_on_recovery:['stopMissingOnRecovery','恢复任务时，系统未能确认上次执行的结果。'],
 };
 const message=detail&&Object.hasOwn(messages,detail.kind)&&messages[detail.kind];
 return message?`<p>${workLabel(...message)}</p>`:'';
}
function retiredTeamPause(work,runtime){
 const role=work?.snapshot_json?.pipeline_work?.position_key;
 return work?.stop_detail?.kind==='team_paused'&&role&&runtime?.applied_revision&&
  work.snapshot_json.pipeline_waiting?.kind!=='approval'&&!runtime.positions.some(p=>p.kind==='employee'&&p.key===role);
}
function pausedTaskProblem(selection){
 const s=current(),work=selection?.workflow;
 if(!s||work?.state!=='paused')return false;
 const card=host().taskCardControl(work);
 return !!(retiredTeamPause(work,s.data?.runtime)||work.stop_detail?.kind==='resume_launch_rejected'||
  work.stop_detail?.kind==='team_paused'&&s.controlError||taskFlowError(s.flowStates?.[work.id],work)||card.feedback||card.pending);
}
function canResumePausedTeam(selection,s){
 const work=selection?.workflow,frozen=work?.snapshot_json,runtime=s?.data?.runtime;
 return selection?.type==='source-pipeline'&&selection.id==='work'&&!selection.error&&!selection.loading&&
  work?.state==='paused'&&runtime?.status==='paused'&&!s.recovering&&!s.errorKey&&!s.controlPending&&!s.controlBusy&&
  !work.execution_blocked_by_restore&&!frozen?.task_pause&&!frozen?.pipeline_card_pause&&
  !retiredTeamPause(work,runtime)&&(work.stop_detail?.kind==='team_paused'||!!frozen?.pipeline_pause);
}
function resumePausedTeam(){
 const s=current(),selection=S.sel;
 if(canResumePausedTeam(selection,s)&&!host().taskCardControl(selection.workflow).locked)return host().control('start');
}
function pipelineTaskSections(selection,w,definition,names,interaction,currentExecution,parkedRun,preparationReason,labelChoicesWithSummary=false,topicApproval=false,readOnly=false,teamStatus,retiredPause=false,{project,status='',footerAction='',actionPending=false,canProceed=!!footerAction,phase='',submissionLocked=false,awaitingInput=false}={}){
 const frozen=w.snapshot_json||{},wait=frozen.pipeline_waiting||{},handoff=frozen.pipeline_handoff||{},feedback=frozen.pipeline_feedback||{};
 const runs=w.employee_runs||[],latest=runs[0];
 const approval=wait.kind==='approval'&&w.state==='needs_approval',position=definition.positions.find(p=>p.key===w.cursor_key);
 const stop=w.stop_detail;
 const stoppedRun=runs.find(run=>Number(run.id)===Number(stop?.run_id));
 const reason=stop?.kind==='recorded'?RunTeamsWorkRecords.systemFailureText(stop.text,stop.code||stoppedRun?.failure_code||stoppedRun?.output_json?.code):'';
 const parkedResult=parkedRun?.output_json;
 const parkedReason=parkedResult?.summary?.trim()||parkedResult?.issues?.filter(Boolean).join('\n')||parkedResult?.title||'';
 const configuredApproval=approval&&!topicApproval&&!wait.approval_request?.question;
 const approvalQuestion=wait.approval_request?.question||position?.prompt||(topicApproval?workText('chooseFeedback','请先选择一项。'):'');
 const attention=approval?approvalQuestion:feedbackBlocker(wait)||parkedReason;
 const normalize=text=>String(text||'').trim().replace(/\s+/g,' ');
 const latestSummary=normalize(latest&&RunTeamsWorkRecords.executionSummary(latest));
 const verified=frozen.pipeline_signing_verification;
 const signingVerified=verified&&verified.position_key===w.cursor_key&&!selection.signingSetup&&
  verified.bundle_id===frozen.pipeline_input?.parameters?.bundle_id&&
  ['ready','running','paused'].includes(w.state);
 const context=reason||attention||(signingVerified?workText('signingVerified','iPhone 真机签名、安装和启动已验证。'):'');
 const completedRun=RunTeamsWorkRecords.taskExecutionOutcome(w);
 const turnFeedback=w.turn_feedback;
 const feedbackRun=turnFeedback&&runs.find(run=>run.id===turnFeedback.run_id&&run.position_key===w.cursor_key);
 const employeeReply=feedbackRun&&(turnFeedback.reply?.trim()||turnFeedback.summary?.trim());
 const primary=employeeReply|| (currentExecution?context||RunTeamsWorkRecords.executionSummary(currentExecution):
  completedRun?RunTeamsWorkRecords.executionSummary(completedRun):
  reason||parkedReason||wait.configuration_before||normalize(context)!==latestSummary||interaction?context:'');
 const systemHint=(key,fallback)=>`<p class="source-work-muted">${workLabel('systemNotice','系统提示')} · ${workLabel(key,fallback)}</p>`;
 const sourceLabel=configuredApproval?workLabel('configuredApproval','流程审批'):
  primary&&signingVerified&&!attention?workLabel('systemNotice','系统提示'):'';
 const currentId=Number(currentExecution?.id);
 const outcomeRun=employeeReply?feedbackRun:primary===reason&&reason?stoppedRun:primary===parkedReason&&parkedReason?parkedRun:completedRun;
 const descriptionRun=outcomeRun||currentExecution;
 const description=RunTeamsWorkRecords.taskExecutionDescription(w,primary,descriptionRun);
 let currentBody=(sourceLabel?`<p class="source-work-muted">${sourceLabel}</p>`:'')+
  (labelChoicesWithSummary?`<div id="source_pipeline_question">${description}</div>`:description);
 if(feedbackRun){
  const issues=[...new Set((turnFeedback.issues||[]).filter(issue=>issue?.trim()&&!normalize(primary).includes(normalize(issue))))];
  if(issues.length)currentBody+='<div class="doc-reader-prose work-record-report"><p><strong>'+
   workLabel('openIssues','待解决的问题')+'</strong></p><ul>'+issues.map(issue=>'<li>'+esc(issue)+'</li>').join('')+'</ul></div>';
  if(employeeReply&&attention&&wait.kind&&!normalize(primary).includes(normalize(attention)))
   currentBody+='<div class="doc-reader-prose work-record-report">'+renderMarkdown(attention)+'</div>';
 }
 if(!primary&&!handoff.to&&!wait.kind)currentBody+=stopDescription(stop);
 const diagnostic=detail=>detail?`<p class="source-work-muted">${esc(globalThis.RunTeamsLocale?.errorText?.(detail)??detail)}</p>`:'';
 if(configuredApproval){
  if(!attention)currentBody=`<p>${workLabel('configuredApproval','流程审批')}</p><p>${workLabel('approvalNoBrief','没有审批说明。请先查看上一步的成果。')}</p>`;
  if(wait.source_run_id)currentBody+=attemptLink(wait.source_run_id,'viewHandoffExecution','查看上一步的运行记录');
 }
 let replacement='';
 if(w.launch_error){
  replacement=`<p>${workLabel('launchFailedDetail','员工还没开始处理这一步。')}</p>`+diagnostic(w.launch_error);
 }else if(frozen.pipeline_setup_required){
  const setupMessage={
   workspace_required:['setupWorkspaceDirectory','请填写这一步使用的工作文件夹路径。'],
   connection_required:['setupAuthorizeService','请连接这一步需要的服务账号。'],
   service_unavailable:['setupServiceUnavailable','暂时无法检查所需服务，请稍后重试。'],
  };
  const message=Object.hasOwn(setupMessage,preparationReason)?setupMessage[preparationReason]:
   ['setupRecheck','请继续检查这项任务的运行条件。'];
  replacement=`<p class="source-work-setup-notice">${workLabel(...message)}</p>`+
   (Object.hasOwn(setupMessage,preparationReason)&&preparationReason===frozen.pipeline_setup_required.reason&&preparationReason!=='workspace_required'?diagnostic(frozen.pipeline_setup_required.message):'');
 }else if(frozen.pipeline_result_correction?.approval&&['ready','running'].includes(w.state)){
  replacement=`<p>${workLabel(w.state==='running'?'writingApprovalBrief':'queuedApprovalBrief',
   w.state==='running'?'员工正在补充审批说明。':'等待员工补充审批说明。')}</p>`;
 }else if(frozen.pipeline_result_correction?.handoff&&['ready','running'].includes(w.state)){
  replacement=workLabel(w.state==='running'?'checkingHandoff':'queuedHandoff',
   w.state==='running'?'员工正在补充交接材料。':'等待员工补充交接材料。');
 }else if(frozen.pipeline_result_correction?.handoff&&!primary&&!wait.kind&&['blocked','interrupted','needs_human'].includes(w.state)){
  replacement=systemHint('handoffStillUnconfirmed','交接材料还没补齐。可查看原运行记录。');
 }else if(frozen.pipeline_recovery_pending){
  replacement=diagnostic(frozen.pipeline_program_error);
 }
 if(replacement)currentBody=replacement;
 if(retiredPause){
  currentBody=`<p>${workLabel('retiredPositionPaused','原岗位已移除，任务停留在这里。')}</p>`+currentBody;
 }
 const heldByTeam=!status&&!readOnly&&!w.execution_blocked_by_restore&&teamStatus==='paused'&&!['paused','completed','canceled'].includes(w.state);
 if(heldByTeam){
  currentBody+=`<p>${workLabel('attentionTeamPaused','团队已暂停，这项任务暂时无法处理。')}</p>`;
 }
 currentBody=RunTeamsWorkRecords.taskNotice(w,{phase,contextualPause:heldByTeam||awaitingInput,
  noNextStep:!currentBody&&!status&&!interaction&&!canProceed&&!actionPending})+currentBody;
 if(w.state==='blocked'&&handoff.to===w.cursor_key&&!frozen.send_admitted){
  const source=handoff.from===feedback.from&&runs.find(run=>Number(run.id)===Number(feedback.employee_run_id));
  currentBody+=handoffMarkup(handoff,definition,selection.inputContract,names,source?.id);
 }
 const materialWait=!!wait.configuration_before;
 const configurationNeeded=materialWait||!!frozen.pipeline_setup_required||
  (handoff.fields||[]).some(key=>selection.taskConfiguration?.fields?.some(field=>field.key===key));
 const inlineConfiguration=!!selection.humanRequest;
 const canEdit=!readOnly&&!w.execution_blocked_by_restore;
 const configuration=canEdit&&!inlineConfiguration?taskConfigurationMarkup(selection,position,configurationNeeded,submissionLocked):'';
 const signing=canEdit&&selection.signingSetup?signingConfigurationMarkup(selection,submissionLocked):'';
 const requiredSetup=signing+(configurationNeeded?configuration:'');
 if(w.review_materials?.length)currentBody+=RunTeamsWorkRecords.reviewMaterialsMarkup(w);
 if(requiredSetup)currentBody+=`<div class="source-work-inline-setup settings-section-stack">${requiredSetup}</div>`;
 if(interaction)currentBody+=`<div class="doc-reader-prose work-record-report source-work-response">${interaction}</div>`;
 if(currentExecution?.state==='running'&&currentId>0)
  currentBody+=RunTeamsWorkRecords.taskActivityMarkup(currentExecution,{pipelineId:currentId});
 const progress={content:currentBody,project,actions:footerAction,status};
 const shownOutcome=outcomeRun&&!replacement?{runId:outcomeRun.id,text:primary}:null;
 const history=RunTeamsWorkRecords.taskHistory(runs,primary&&!replacement&&descriptionRun===currentExecution?currentExecution:null);
 return {progress,history,shownOutcome,settings:configurationNeeded?'':configuration};
}
function stoppedWithTeam(work,retired){
 return !retired&&work?.state==='paused'&&!work.snapshot_json?.task_pause&&!work.snapshot_json?.pipeline_card_pause;
}
function taskControlPhase(s,selection){
 const w=selection.workflow;
 const runtime=s.data?.runtime,retiredPause=retiredTeamPause(w,runtime);
 const teamStopped=stoppedWithTeam(w,retiredPause);
 const activeOrTeamStopped=teamStopped||['running','ready'].includes(w?.state);
 const teamPausing=activeOrTeamStopped&&(s.data?.runtime?.status==='pausing'||s.controlBusy==='submitting'&&s.controlPending?.action==='pause');
 const resumedState=teamStopped&&runtime?.status==='running'
  ?runtime.workflows?.find(row=>Number(row.id)===Number(w.id))?.state:undefined;
 const teamStarting=teamStopped&&(s.controlBusy&&s.controlPending?.action==='start'||['ready','running'].includes(resumedState));
 return RunTeamsWorkRecords.taskPhase(selection,w)||(teamPausing?'pausing':teamStarting?'resuming':'');
}
// The server names the next step (next_step.kind). A step is either a form in this panel or a single control.
const taskForms={
 approve:{action:'decide',render:approvalForm},
 signing:{action:'resume_setup',render:signingForm},
 answer:{action:'respond',render:answerForm},
 workspace:{action:'recover',render:workspaceForm},
 connection:{action:'recover',render:connectionForm},
 repair_input:{action:'input',render:repairInputForm},
 recheck:{action:'retry',render:recheckForm},
};
const taskControls={
 restart:{command:"RunTeamsSourcePipelinePanels.flow('retry',false)",copy:{key:'pipelineWork.retryLaunch',label:'重新启动这一步'}},
 retry:{command:"RunTeamsSourcePipelinePanels.flow('retry',false)",copy:{key:'pipelineWork.retryStage',label:'重试当前步骤'}},
 confirm_retry:{command:"RunTeamsSourcePipelinePanels.flow('retry',true)",copy:{key:'pipelineWork.rerunStage',label:'重新执行'},
  notice:['rerunWarning','上次执行中断，部分操作可能已经完成。重新执行可能会重复这些操作。']},
 continue:{command:"RunTeamsSourcePipelinePanels.flow('continue')"},
 preflight:{command:"RunTeamsSourcePipelinePanels.flow('recover')"},
};
function taskStep(selection){
 const w=selection.workflow,kind=w.next_step?.kind||'';
 if(!['workspace','connection','preflight'].includes(kind))return kind;
 // A rejected submission can name a different missing prerequisite than the last read.
 const reason=preparationReasonFor(current(),w);
 return reason==='workspace_required'?'workspace':reason==='connection_required'?'connection':'preflight';
}
function approvalForm({selection,w,f,frozen,wait,definition,position,pending,locked,confirm}){
 const choices=approvalChoices(w,definition),topics=w.approval_note_choices||[];
 if(!choices.length)return {body:`<p>${workLabel('approvalOptionsUnavailable','当前没有可选的审批操作。')}</p>`};
 const selected=pending?choices.find(option=>option.decision===pending.decision&&(!option.note||option.note===pending.note)):
  choices.find(option=>f.feedbackVisit===frozen.pipeline_visit&&f.choice===option.value);
 const labelled=!!(wait.approval_request?.question||position?.prompt||topics.length);
 let body=workflowHumanChoicesMarkup(choices,'source_pipeline_choice',selected?.value,
  'RunTeamsSourcePipelinePanels.answer(document.getElementById(\'source_pipeline_response\')?.value??undefined,this.value)',
  labelled?'source_pipeline_question':'',locked);
 if(selected&&!selected.note){
  const noteLabel=topics.length?workLabel('topicReturnNote','退回说明（选填）'):workLabel('note','决定说明（选填）');
  body+=`<label class="lbl" for="source_pipeline_response">${noteLabel}</label><textarea class="input source-work-custom-answer" id="source_pipeline_response"${locked?' disabled':''} oninput="RunTeamsSourcePipelinePanels.answer(this.value)">${esc(pending?.note??feedbackDraftText(f,frozen.pipeline_visit))}</textarea>`;
 }
 const copy=selected?.decision==='approved'?['workflowDetail.approve','通过并继续']:
  selected?.decision==='rejected'?['workflowDetail.sendBack','退回']:undefined;
 return {body,labelled,action:confirm("RunTeamsSourcePipelinePanels.flow('decide')",!selected,'',copy)};
}
function signingForm({selection,confirm}){
 return {action:confirm('RunTeamsSourcePipelinePanels.resumeSigning()',!savedSigningTeam(selection))};
}
function answerForm({s,selection,w,f,frozen,wait,position,pending,locked,confirm}){
 const request=selection.humanRequest;
 if(w.state==='needs_human'&&wait.configuration_fields?.length&&!request){
  const inputs=taskConfigurationInputs(selection,position,locked);
  if(!inputs?.fields.length)return {body:`<p>${workLabel('configurationFieldsUnavailable','当前无法在这里填写所需配置。')}</p>`};
  const ready=!inputs.locked&&(inputs.state.needsRefresh||requiredConfigurationReady(wait.configuration_fields,inputs.state.draft||selection.taskConfiguration.values));
  return {action:confirm("RunTeamsSourcePipelinePanels.flow('respond')",!ready,'data-confirm-task-configuration')};
 }
 const options=feedbackOptions(selection),choice=feedbackChoice(f,frozen.pipeline_visit);
 const selected=feedbackOption(selection),requiresText=feedbackRequiresText(selected);
 const blocker=feedbackBlocker(wait);
 const labelled=!!(options.length&&blocker&&(!request?.question||request.question.trim()===blocker));
 const questionId=labelled||request?.question?'source_pipeline_question':'';
 let body='';
 if(request?.question&&!labelled)body+=`<div id="source_pipeline_question">${renderMarkdown(request.question)}</div>`;
 if(options.length)body+=workflowHumanChoicesMarkup(options,'source_pipeline_choice',choice,'RunTeamsSourcePipelinePanels.answer(document.getElementById(\'source_pipeline_response\')?.value||\'\',this.value)',questionId,locked);
 else body+=`<label class="lbl" for="source_pipeline_response">${workLabel('supplementInformation','补充信息')} ${requiredTaskInputMark()}</label>`;
 const fields=selected?feedbackConfigurationFields(selection):[];
 if(fields.length)body+=taskConfigurationMarkup(selection,position,true,locked);
 if(!options.length||requiresText){
  const input=`<textarea class="input${requiresText?' source-work-custom-answer':''}" id="source_pipeline_response"${locked?' disabled':''}${f.responseError?' aria-invalid="true" aria-describedby="source_pipeline_response_error"':''} required maxlength="4000" oninput="RunTeamsSourcePipelinePanels.answer(this.value)">${esc(pending?.response??feedbackDraftText(f,frozen.pipeline_visit))}</textarea>`;
  body+=requiresText?`<div class="source-work-feedback-text"><label class="source-work-feedback-prompt" for="source_pipeline_response">${esc(selected.response_prompt)} ${requiredTaskInputMark()}</label>${input}</div>`:input;
 }
 if(f.responseError)body+=`<p id="source_pipeline_response_error" class="configuration-error" role="alert" data-app-i18n="${esc(f.responseError)}">${esc(RunTeamsLocale.t(f.responseError))}</p>`;
 if(fields.length||requiresText)body=`<div class="settings-section-stack">${body}</div>`;
 const configuration=selection.taskConfiguration&&taskConfigurationState(s,w.id);
 const saving=!!(configuration&&(configuration.pending||configuration.saving));
 return {body,labelled,action:confirm("RunTeamsSourcePipelinePanels.flow('respond')",options.length>0&&!selected||saving)};
}
function workspaceForm({f,frozen,pending,locked,confirm}){
 const draft=f.workspaceDraft?.visit===frozen.pipeline_visit?f.workspaceDraft:null;
 const value=pending?.workspace_directory??draft?.value??'';
 const invalid=draft?.invalid&&!pending;
 const field=coreTaskParameterField({
  key:'directory',type:'text',label:workText('workspaceDirectory','工作区目录'),
  labelKey:'pipelineWork.workspaceDirectory',required:true,showRequirement:true,
 },value,'source_pipeline_workspace',true,{inputAttributes:
  `spellcheck="false" autocapitalize="off" autocomplete="off" maxlength="4000"
   data-app-i18n-placeholder="pipelineWork.workspaceDirectoryExample"
   placeholder="${esc(workText('workspaceDirectoryExample','例如 ~/Projects/RunTeams'))}"${locked?' disabled':''}
   ${invalid?'aria-invalid="true" aria-describedby="source_pipeline_workspace_error"':''}
   oninput="RunTeamsSourcePipelinePanels.workspaceDirectory(this)"`,
 });
 const body=`<div class="source-work-feedback-text">${field}
  ${invalid?`<p class="configuration-error" id="source_pipeline_workspace_error" role="alert">${workLabel('workspaceDirectoryInvalid','请填写可读写的绝对路径，也可以用 ~/ 开头。')}</p>`:''}
 </div>`;
 return {body,inputId:'source_pipeline_workspace_directory',
  action:confirm("RunTeamsSourcePipelinePanels.flow('recover')",!value.trim()||invalid,'data-confirm-workspace-directory')};
}
function connectionForm({selection,frozen,locked,confirm}){
 const applications=taskApplicationSettings(selection,frozen.package?.reference,locked);
 return {body:`<div data-task-applications>${applications.body}</div>`,
  action:confirm("RunTeamsSourcePipelinePanels.flow('recover')",!applications.ready)};
}
function repairInputForm({s,selection,f,pending,locked,confirm}){
 if(!selection.inputContract)return {};
 const values=pending?.parameters??f.inputValues??selection.inputContract.values;
 const fields=coreTaskParameterFields(coreWorkflowFrozenParameters(selection.inputContract),values,'source_pipeline_repair',{inDetail:true});
 restoreInputDraft(s,selection,f);
 return {body:`<p>${workLabel('systemNotice','系统提示')} · ${workLabel('repairHint','修改任务信息后，系统会重新检查。')}</p><form id="source_pipeline_input_repair" oninput="RunTeamsSourcePipelinePanels.inputDraft(this)">${locked?`<fieldset disabled>${fields}</fieldset>`:fields}</form>`,
  action:confirm("RunTeamsSourcePipelinePanels.flow('input')")};
}
function recheckForm({w,f,frozen,pending,locked,confirm}){
 const questions=w.turn_feedback?.questions||[],asking=questions.length>0;
 const value=pending?pending.response??'':feedbackDraftText(f,frozen.pipeline_visit);
 let body='';
 if(asking){
  body=questions.map((q,i)=>{
   const options=q.options||[],id='source_recheck_question_'+i;
   const choices=questions.length===1&&!q.multiSelect?
    workflowHumanChoicesMarkup(options,'source_recheck_choice',value,
     'RunTeamsSourcePipelinePanels.chooseReply(this.value)',id,locked):
    options.length?'<ul>'+options.map(o=>'<li>'+esc(o.label)+(o.description?' · '+esc(o.description):'')+'</li>').join('')+'</ul>':'';
   return '<p id="'+id+'"><strong>'+esc(q.question)+'</strong></p>'+choices;
  }).join('');
 }
 const label=asking?workLabel('response','回复'):workLabel('blockerInstruction','给员工的指示（选填）');
 const placeholder=asking?'':` data-app-i18n-placeholder="pipelineWork.blockerInstructionPlaceholder" placeholder="${esc(workText('blockerInstructionPlaceholder','例如：已补齐素材，请重新检查。'))}"`;
 body+=`<label class="lbl" for="source_pipeline_response">${label}</label><textarea class="input source-work-custom-answer" id="source_pipeline_response" maxlength="4000"${locked?' disabled':''}${placeholder} oninput="RunTeamsSourcePipelinePanels.editReply(this.value)">${esc(value)}</textarea>`;
 if(asking&&f.responseError&&!value.trim())body+=`<p id="source_recheck_error" class="configuration-error" role="alert">${workLabel('replyRequired','请先选择一项或填写回复。')}</p>`;
 const copy=asking?['pipelineWork.replyContinue','回复并继续']:['pipelineWork.recheck','重新检查'];
 return {body,action:confirm("RunTeamsSourcePipelinePanels.flow('retry',false)",false,'data-stage-recovery',copy)};
}
function chooseReply(value){
 const field=document.getElementById('source_pipeline_response');
 if(!field||field.disabled)return;
 field.value=value;
 answer(value);
}
function editReply(value){
 const selected=document.querySelector('input[name="source_recheck_choice"]:checked');
 if(selected&&selected.value!==value)selected.checked=false;
 answer(value);
}
function taskView(selection){const s=current(),w=selection.workflow,readOnly=!!(s.recovering||s.errorKey);let sections,inputId='source_pipeline_response';
 const runtime=s.data?.runtime,retiredPause=retiredTeamPause(w,runtime),teamStopped=stoppedWithTeam(w,retiredPause);
 let phase=taskControlPhase(s,selection);
 const row=s.data?.workflows?.find(row=>Number(row.id)===Number(selection.workflowId));
 const title=w?.task?.title||row?.title||selection.recordTitle;
 const project=w?.task?.payload_json?.context?.project_name??row?.project_name;
 const currentExecution=w&&RunTeamsWorkRecords.currentExecutionOutsideHistory(w);
 if(!selection.loading&&!selection.error&&w){
  if(!readOnly)workAuthorizationContext(w.snapshot_json?.employee_run_id??null);
  const frozen=w.snapshot_json||{},wait=frozen.pipeline_waiting||{},definition=frozen.pipeline_work?.asset?.pipeline||s.data.pipeline,names=new Map([...definition.positions,...definition.states].map(p=>[p.key,p.name])),f=readOnly?{}:flowState(s,w.id);
  const state=RunTeamsWorkRecords.taskDetailState(w),paused=state==='paused';
  const position=definition.positions.find(row=>row.key===w.cursor_key);
  const card=readOnly||w.execution_blocked_by_restore?{}:host().taskCardControl(w);
  let interaction=card.feedback||'',footerAction='',awaitingInput=false,labelChoicesWithSummary=false,titleAction=card.titleAction;
  if(!phase)phase=card.phase||'';
  const flowError=taskFlowError(f,w);
  const staleOption=flowError?.key==='flowOptionStale';
  if(staleOption)interaction+=`<p role="alert">${flowError.refreshFailed?
   workLabel('feedbackRefreshFailed','暂时无法读取最新选项。'):workLabel('feedbackOptionStale','所选选项已失效，请重新读取问题。')}</p>`;
  else if(flowError&&!f.pending)interaction+=host().operationError(typeof flowError==='string'||flowError.key==='controlFailed'?{key:'controlFailed'}:flowError,{inline:true});
  const submissionPhase=flowPhase(s,w.id);
  const step=readOnly?'':taskStep(selection),form=taskForms[step];
  const pending=pendingSubmission(f,frozen.pipeline_visit,form?.action);
  const submissionLocked=!!(pending||staleOption||form?.action==='respond'&&f.preparing);
  const submissionBusy=submissionLocked&&!!(f.busy||f.preparing);
  const unconfirmed=!!pending&&!submissionBusy&&!staleOption;
  const controlsLocked=card.locked||s.controlPending||s.controlBusy||f.error?.key==='flowReadFailed';
  const actionsLocked=f.pending||f.preparing||controlsLocked;
  const confirm=(command,disabled=false,attributes='',copy)=>{
   awaitingInput=true;
   return RunTeamsWorkRecords.taskConfirmButton(command,{
    disabled:submissionBusy||(!pending&&disabled),
    // A reply that never arrived is a failure the user can retry. The same operation is never applied twice.
    copy:unconfirmed?['workflowDetail.retry','重试']:copy,
    attributes:[attributes,submissionBusy?'aria-busy="true"':unconfirmed?'aria-describedby="source_form_submission_status"':''].filter(Boolean).join(' '),
   });
  };
  if(teamStopped&&s.controlError&&!s.controlBusy)interaction+=host().operationError(s.controlError,{inline:true});
  if(readOnly){
   interaction=`<p class="source-work-muted">${workLabel('recoveryReadOnly','当前只能查看任务和成果。')}</p>`;
  }else if(w.execution_blocked_by_restore||submissionPhase||phase||controlsLocked||actionsLocked&&!submissionLocked||runtime.status!=='running'){
   phase=submissionPhase||phase;
  }else if(form){
   const view=form.render({s,selection,w,f,frozen,wait,definition,position,pending,locked:submissionLocked,confirm});
   interaction+=view.body||'';footerAction=view.action||'';
   labelChoicesWithSummary=!!view.labelled;inputId=view.inputId||inputId;
  }else if(taskControls[step]){
   const control=taskControls[step];
   if(control.notice)interaction+=`<p>${workLabel(...control.notice)}</p>`;
   titleAction={action:'resume',command:control.command,copy:control.copy,attributes:'data-stage-recovery'};
  }
  const status=RunTeamsWorkRecords.taskStatus(w,phase);
  const resumeTeam=!phase&&!actionsLocked&&canResumePausedTeam(selection,s);
  if(resumeTeam){
   footerAction=RunTeamsWorkRecords.taskControlMarkup(selection,{action:'resume',command:'RunTeamsSourcePipelinePanels.resumePausedTeam()',
    copy:{key:'pipelineBoard.startPipeline',label:'继续运行团队'}},{shortLabel:true});
  }else if(!phase&&teamStopped&&runtime.status==='paused'&&s.controlPending&&!s.controlBusy&&!readOnly&&!w.execution_blocked_by_restore){
   footerAction=RunTeamsWorkRecords.taskButton('RunTeamsSourcePipelines.retryControl()',{copy:['workflowDetail.retry','重试'],icon:'refresh'});
  }else if(!phase&&!readOnly&&!actionsLocked&&runtime.status==='running'&&!['ready','canceled','completed'].includes(state)){
   footerAction||=RunTeamsWorkRecords.taskControlMarkup(selection,state==='running'?undefined:titleAction,{shortLabel:paused});
  }
  if(staleOption)footerAction=RunTeamsWorkRecords.taskButton('RunTeamsSourcePipelinePanels.refreshTaskFeedback()',{
   copy:f.busy?['pipelineWork.loading','正在读取任务']:['pipelineWork.refreshFeedback','重新读取问题'],icon:'refresh',disabled:!!f.busy,
  });
  const canProceed=!!footerAction;
  const needsRecovery=RunTeamsWorkRecords.taskRepairNeeded(w,readOnly||pausedTaskProblem(selection));
  if(unconfirmed&&footerAction){
   interaction+=`<p class="source-work-muted" id="source_form_submission_status" role="status">${workLabel('feedbackUnconfirmed','没有收到提交结果，请重试。')}</p>`;
  }
  if(needsRecovery&&!resumeTeam&&!phase&&(submissionLocked&&canProceed||!f.busy&&!f.preparing)){
   footerAction=RunTeamsWorkRecords.taskRecoveryActions(footerAction,{disabled:submissionBusy});
  }
  const topicApproval=(w.approval_note_choices||[]).length>0&&runtime.status==='running';
  sections=pipelineTaskSections(selection,w,definition,names,interaction,currentExecution,parkedExecution(w,definition),preparationReasonFor(s,w),labelChoicesWithSummary,topicApproval,readOnly,runtime.status,retiredPause,{project,status,footerAction,canProceed,phase,submissionLocked,awaitingInput,actionPending:!!(f.pending||card.pending)});
 }
 return {title:title||(selection.loading?'':workText('title','任务')),
  titleKey:title||selection.loading?undefined:'pipelineWork.title',
  sections,inputId,retry:'RunTeamsSourcePipelines.retryWork()'};
}

window.addEventListener('beforeunload',event=>{
 const p=current()?.panels,edit=p?.settingsEdit;
 if(p?.draft||p?.pending||edit&&edit.value!==(edit.base.asset.pipeline.team_standard||'')){
  event.preventDefault();event.returnValue='';
 }
});
async function revealTaskCredential({s,selection,w,c,state},field){
 if(state.credentialBusy||state.saving||state.pending||state.draft||!c.editable)return null;
 const reply=await host().request('work-configuration',{reference:s.reference,workflow_id:w.id,action:'reveal-credential',expected_revision:c.revision,field});
 return owned(s)&&S.sel===selection&&selection.taskConfiguration===c?reply.value:null;
}
RunTeamsConfigurationFields.bindCredentialEditor(taskCredentialOwner,saveTaskCredential,revealTaskCredential);
function toggleStandard(button){
 if(RunTeamsAssetOverview.pipeline()&&button.isConnected&&!button.disabled)RunTeamsEmployeeDrawerHeader.toggleSection(button,S.sel.standardSections);
}
function overviewVersion(){const s=current();if(!s||!RunTeamsAssetOverview.pipeline())return;const action=window.RunTeamsHost?.pipeline?.overviewAction?.(s);if(action&&!action.disabled&&!action.passive)action.onPress();}
function refreshModels(){
 const s=current();
 if(!s)return;
 s.positionRuntimes?.clear();
 const p=state(s);
 if(p.data)p.data.position_runtime_choices={};
 if(S.sel?.type==='source-pipeline'&&S.sel.id==='position')void readPositionRuntime(s,S.sel.positionKey);
}
window.RunTeamsSourcePipelinePanels={refreshModels,memberConfigurationEntry,ownConfigurationEntry,loadSettingsData,editStandard,toggleStandard,overviewVersion,taskReportDelivery,mountSigningConfiguration,resumeSigning,taskConfigurationDraft,confirmTaskConfiguration,leaveTaskConfiguration,saveTaskConfiguration,addStageMenu,columns,columnClick,columnAvatar,columnMenu,position,roleModels,retryPositionRuntime,setRoute,routeMenu,togglePositionSection,toggleRouteConditions,programContext,workspaceDirectory,retryTaskApplications,configureOwn,configureChat,settings,updateStandard,finishStandard,rename,read,drawer,changed,save,receipt,retryCommittedRefresh,cancel,configurationRequest,holdDrawer,taskView,taskControlPhase,resumePausedTeam,pausedTaskProblem,flow,flowPhase,recoverPendingTaskActions,refreshTaskFeedback,answer,chooseReply,editReply,inputDraft};
})();

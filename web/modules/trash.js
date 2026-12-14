/* Trash: sources, refresh, restore and permanent deletion. */
function trashBinding(){return `${workspaceAccountCacheToken()}:${_workspaceBusinessGeneration}`;}
function trashSources(){
  const binding=trashBinding(),local=documentsLocalAvailable();
  if(S.trashSources?.binding!==binding||!!S.trashSources.device!==!!local)S.trashSources={binding,...(local?{device:{items:[],loaded:false,error:'',pending:false}}:{})};
  return S.trashSources;
}
function trashItemsSignature(items){return (items||[]).map(item=>[item.storage_scope,item.kind||item.type,item.id,item.title,item.location,item.location_key,item.count,item.document_count,item.trashed_at,item.expires_at,item.can_delete,item.stale].join(":")).join("|");}
function pruneProcessedTrash(source,batch){
  if(!source||!batch?.processedTrash?.size)return;
  const keep=item=>{
    const key=trashSelectionKey(batch.scope,'device',item.kind||item.type||'automation',item.id);
    return !batch.processedTrash.has(key)||batch.processedTrash.get(key)!==item.trashed_at;
  };
  for(const key of ['items','workItems','pipelineItems'])if(source[key])source[key]=source[key].filter(keep);
}
async function refreshTrash(options={}){
  const sources=trashSources(),source=sources.device;
  ++_trashRefreshSequence;
  if(!source){
    S.trashItems=[];S.trashLoaded=false;S.trashLoading=false;S.trashError='';
    return S.trashItems;
  }
  const sequence=source.sequence=(source.sequence||0)+1;
  const current=()=>sequence===source.sequence&&sources.binding===trashBinding()&&S.trashSources===sources;
  function publish(){
    if(!current())return;
    const previousItems=trashItemsSignature(S.trashItems),previousError=S.trashError,previousLoading=S.trashLoading,previousLoaded=S.trashLoaded;
    S.trashItems=source.items;
    S.trashLoaded=source.loaded;
    S.trashLoading=source.pending&&(!options.silent||!source.loaded);
    S.trashError=source.error||source.incomplete||'';
    _trashNextAt=Date.now()+(S.trashError?30000:TRASH_SYNC_INTERVAL_MS);
    if(S.surface==='trash'&&!S.pageTransition&&(previousItems!==trashItemsSignature(S.trashItems)||previousError!==S.trashError||previousLoading!==S.trashLoading||previousLoaded!==S.trashLoaded)){
      if(previousItems!==trashItemsSignature(S.trashItems))closePop();render();
    }
  }
  source.pending=true;
  if(!options.silent)source.error='';
  publish();
  try{
    const [device,pipelines]=await Promise.allSettled([
      api('/api/device/work/trash',undefined,undefined,{readCurrent:true}),
      RunTeamsSourcePipelines.request('trash-catalog')
    ]);
    if(!current())return;
    const result=device.value, pipelineItems=pipelines.value?.items;
    const deviceLoaded=Array.isArray(result?.items)&&!result.error;
    const pipelinesLoaded=Array.isArray(pipelineItems);
    const issues=[];
    if(deviceLoaded){
      source.workItems=result.items;
      deviceChatRemember(result);
      if(result.complete===false)issues.push(result.notice||'本机工作垃圾箱暂时无法完整读取');
    }else issues.push(device.reason?.message||result?.error||'本机工作垃圾箱暂时无法读取');
    if(pipelinesLoaded)source.pipelineItems=pipelineItems;
    else issues.push(pipelines.reason?.message||'本机团队垃圾箱暂时无法读取');
    const scopedItems=(items,loaded)=>(items||[]).map(item=>({...item,storage_scope:'device',stale:!loaded}));
    source.items=[...scopedItems(source.workItems,deviceLoaded),...scopedItems(source.pipelineItems,pipelinesLoaded)]
      .sort((a,b)=>String(b.trashed_at).localeCompare(String(a.trashed_at)));
    if(listBatch?.scope===sources.binding)pruneProcessedTrash(source,listBatch);
    source.loaded=source.loaded||deviceLoaded||pipelinesLoaded;
    source.error=deviceLoaded||pipelinesLoaded?'':issues.join('；');
    source.incomplete=source.error?'':issues.join('；');
  }catch(error){
    if(current()){
      source.error=error.message||'垃圾箱暂时无法读取';
      source.items=source.items.map(item=>({...item,stale:true}));
    }
  }finally{
    if(current()){source.pending=false;publish();}
  }
  return S.trashItems;
}
function trashExpiry(value){
  const timestamp=String(value||'');
  const date=new Date(timestamp.replace(' ','T')+(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp)?'':'Z'));
  const remaining=date.getTime()-Date.now();
  if(!timestamp||Number.isNaN(remaining))return {key:'retained',label:'30 天'};
  if(remaining<=0)return {key:'expiresSoon',label:'即将删除',urgent:true};
  if(remaining>=86400000){
    const days=Math.ceil(remaining/86400000);
    return {key:days===1?'expiresOne':'expiresMany',vars:{days},label:`${days} 天后删除`};
  }
  if(remaining>=3600000){
    const hours=Math.floor(remaining/3600000);
    return {key:hours===1?'expiresHourOne':'expiresHourMany',vars:{hours},label:`${hours} 小时后删除`,urgent:true};
  }
  const minutes=Math.max(1,Math.floor(remaining/60000));
  return {key:minutes===1?'expiresMinuteOne':'expiresMinuteMany',vars:{minutes},label:`${minutes} 分钟后删除`,urgent:true};
}
const trashExpiryDateOptions={dateStyle:'medium'};
function trashExpiryHint(expiry){
  return RunTeamsLocale.t('trash.'+expiry.key,expiry.vars||{},expiry.label);
}
function updateTrashDeadline(deadline){
  const expiry=trashExpiry(deadline.dateTime);
  deadline.title=trashExpiryHint(expiry);
  deadline.classList.toggle('urgent',!!expiry.urgent);
}
function trashSelectionKey(binding,scope,kind,id){return JSON.stringify([binding,scope,kind,Number(id)]);}
function trashMain(){
  const items=S.trashItems||[],binding=trashBinding();
  const attrs=(key,vars)=>` data-app-i18n="trash.${key}"${vars?` data-app-i18n-vars="${esc(JSON.stringify(vars))}"`:''}`;
  const types={
    pipeline:['flow','团队'],position:['board','岗位'],employee:['users','员工'],
    task:['clipboard-check','团队任务'],document:['file','文档'],knowledge:['file','知识库资料'],automation:['clock','自动化']
  };
  const rows=items.map(item=>{
    const kind=item.kind||item.type||'automation',scope=item.storage_scope==='device'?'device':'platform';
    const key=trashSelectionKey(binding,scope,kind,item.id);
    const typeKey=Object.hasOwn(types,kind)?kind:'automation';
    const [icon,typeLabel]=types[typeKey];
    const title=item.title||'未命名项目',documents=Number(item.document_count)||0;
    const fixedStatus=scope==='device'&&['pipeline','employee'].includes(kind)&&item.can_delete===false
      ?{key:'retainedUntilRestore',label:'保留至恢复'}
      :item.pipeline_reference?{key:'taskRetained',label:'保留任务与记录'}
      :scope==='platform'&&!item.expires_at
        ?(item.can_delete===false?{key:'cloudRetained',label:'保留在云端'}:{key:'manualRemoval',label:'仅手动删除'})
      :documents>0?{key:'documentProtected',label:'含文档，保留'}:null;
    const expiry=fixedStatus||trashExpiry(item.expires_at);
    const expiryDate=fixedStatus?null:docParseTime(item.expires_at);
    const status=expiryDate
      ?`<time class="trash-expiry${expiry.urgent?' urgent':''}" datetime="${expiryDate.toISOString()}" title="${esc(trashExpiryHint(expiry))}">${esc(RunTeamsLocale.formatDate(expiryDate,trashExpiryDateOptions))}</time>`
      :`<span class="trash-expiry"${attrs(expiry.key,expiry.vars)}>${esc(expiry.label)}</span>`;
    return `<div class="docs-row trash-row" role="row" onclick="toggleListRowSelection(event)">
      ${listPickMarkup(key,title)}
      <div class="docs-cell docs-cell-editor trash-type-cell" role="cell"><span class="trash-type-icon" aria-hidden="true">${ICON(icon)}</span><span class="trash-list-type"${attrs(typeKey)} title="${typeLabel}" data-app-i18n-title="trash.${typeKey}">${typeLabel}</span></div>
      <div class="docs-cell docs-cell-title" role="cell"><span class="docs-title-text" title="${esc(title)}"${item.title?'':' data-app-i18n="trash.untitled" data-app-i18n-title="trash.untitled"'}>${esc(title)}</span></div>
      <div class="docs-cell trash-status-cell" role="cell">${status}</div>
    </div>`;
  }).join('');
  const partial=items.length>0||S.trashLoaded;
  const table=`<section class="docs-body"><div class="docs-table trash-table docs-table--selectable" role="table" aria-label="垃圾箱" data-app-i18n-aria-label="trash.title">
    <div class="docs-thead trash-thead" role="row">
      ${listPickMarkup()}
      <span class="docs-cell docs-cell-title trash-type-heading" role="columnheader"${attrs('columnType')}>类型</span>
      <span class="docs-cell docs-cell-title" role="columnheader"${attrs('columnName')}>名称</span>
      <span class="docs-cell" role="columnheader"${attrs('columnStatus')}>自动删除</span>
    </div>${rows}</div></section>`;
  const source=trashSources().device;
  const readAction={key:'trash:'+binding,retry:'openTrash({route:false})',focusFallback:'.trash-head h1'};
  const headerStatus=source&&items.length?RunTeamsLoadFailure.sectionStatus({
    ...readAction,loading:S.trashLoading,loadingLabel:'正在读取垃圾箱',loadingKey:'trash.loading',
    title:S.trashError?'部分项目暂时无法加载':'',titleKey:'trash.partial',
  }):'';
  const failure=source&&!items.length&&S.trashError?RunTeamsLoadFailure.markup({
    ...readAction,variant:'page',title:partial?'部分项目暂时无法加载':'垃圾箱暂时无法加载',
    titleKey:partial?'trash.partial':'trash.failed',labelKey:'trash.retry',busyLabelKey:'trash.loading',
  }):'';
  const body=!source?`<p data-app-i18n="trash.deviceUnavailable">请切换到本机工作区查看垃圾箱。</p>`:items.length?table:failure||
    (S.trashLoading||!S.trashLoaded||source.pending?RunTeamsSkeletons.region('trash',undefined,'trash.loading'):`<section class="trash-empty-state">${RunTeamsEmptyStates.markup('trash',{titleKey:'trash.empty'})}</section>`);
  return RunTeamsStaticPages.trashFrame(body,{headerStatus,footer:listSelectionToolbar()});
}
function trashActionPath(kind,id,action,scope='device'){
  if(scope!=='device'||!trashSources().device||!['task','document'].includes(kind))throw Error('请重新选择本机垃圾箱中的项目。');
  return `/api/device/work/${kind==='task'?'workflows':'artifacts'}/${id}/${action}`;
}
async function refreshTrashAfterMutation({documentsOnly=false,employeesChanged=false,pipelinesChanged=false}={}){
  const binding=trashBinding();
  await refreshTrash();
  if(binding!==trashBinding())return;
  if(employeesChanged)await RunTeamsEmployeeDirectory.refreshAfterMutation();
  if(documentsOnly)await refreshDocuments();
  else{
    // Directory reads have their own recovery state.
    await Promise.allSettled([S.localLibrary?refreshDeviceDirectory({identityOnly:true}):refreshDeviceWorkDirectory(),RunTeamsSourcePipelines.refreshCatalog(),
      S.localLibrary&&pipelinesChanged&&refreshChatDirectory({afterMutation:true})]);
  }
  if(binding===trashBinding())render();
}
function requestTrashRestore(item,kind,scope){
  if(scope==='device'&&kind==='knowledge')return RunTeamsSourcePipelines.request('knowledge-trash',{id:item.id,action:'restore'});
  if(scope==='device'&&kind==='task'&&item.pipeline_reference)return RunTeamsSourcePipelines.restoreCard(item);
  if(scope==='device'&&kind==='employee'&&item.reference)return api('/api/device/work/source-employees/restore','POST',{reference:item.reference,id:Number(item.id)});
  return scope==='device'&&kind==='pipeline'&&item.reference
    ?RunTeamsSourcePipelines.request('restore',{reference:item.reference,id:Number(item.id)})
    :api(trashActionPath(kind,item.id,'restore',scope),'POST');
}
function confirmTrashAction(title,message,onConfirm,titleKey,messageKey,vars,returnFocus){
  confirmModal(title,message,onConfirm,true,{
    titleKey:'trash.'+titleKey,titleVars:vars,messageKey:'trash.'+messageKey,messageVars:vars,
    cancelKey:'trash.cancel',closeKey:'trash.closeDialog',focusCancel:true,returnFocus,action:'永久删除',actionKey:'trash.delete'
  });
}

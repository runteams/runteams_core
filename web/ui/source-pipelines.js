/* Source workspaces reuse the employee conversation and the existing board.
 * References, applied graphs and work states are always returned by the host. */
(()=>{
 'use strict';
 let rows=[],catalogScope='',catalogError='',catalogErrorScope='',catalogSequence=0,sequence=0;
 const scope=()=>JSON.stringify([_workspaceBusinessGeneration,workspaceAccountCacheToken(),workspaceDeviceStorageScope()]);
 const durableScope=()=>workspaceDeviceStorageScope();
 const referenceKey=ref=>{
  const fields=RunTeamsHost.pipeline.referenceFields(ref);
  if(!fields)return '';
  return fields.every(field=>typeof ref[field]==='string'&&ref[field])?JSON.stringify(fields.map(field=>ref[field])):'';
 };
 function catalogEntry(ref){
  const identity=referenceKey(ref);
  if(!identity)return null;
  if(catalogScope===scope())return rows.find(item=>referenceKey(item.reference)===identity);
  const entry=current()?.routeEntry;
  return entry&&referenceKey(entry.reference)===identity?entry:null;
 }
 const pageRoute=ref=>{const row=catalogEntry(ref);return row?'/pipelines/'+row.page_id:null;};
 const key=ref=>{const row=catalogEntry(ref);return row?'pipeline:'+row.page_id:null;};
 async function openReference(ref){
  const ticket=navigationTicket();
  if(!catalogEntry(ref))await readCatalog();
  if(!ticket())return;
  const path=pageRoute(ref);
  if(!path)throw Object.assign(Error(RunTeamsLocale.t('pipelineBoard.missingPipeline',{},'找不到这个团队')),
   {detailKey:'pipelineBoard.missingPipeline'});
  await openFromLink(path);
 }
 const sameScope=s=>s?.scope===scope();
 const current=()=>S.surface==='source-pipeline'&&sameScope(S.sourcePipelineWorkspace)?S.sourcePipelineWorkspace:null;
 const matches=(s)=>!!s&&current()===s;
 const recoveryBlocked=s=>!!(s?.recovering||s?.errorKey);
 const recoveryReads=new Set(['workspace','work','records','settings']);
 function taskWorkspace(){
  const board=current();if(board)return board;
  const seen=new Set();let selection=S.sel;
  while(selection&&!seen.has(selection)){
   seen.add(selection);
   const workspace=selection.employeeTaskWorkspace;
   if(workspace&&sameScope(workspace)&&String(workspace.employeePanelId)===String(S.conversationPanel?.id))return workspace;
   selection=selection.returnTo;
  }
  return null;
 }
 const ownsTask=s=>!!s&&taskWorkspace()===s;
 function navigationTicket(){const owner=scope(),key=workspaceCurrentKey(),route=_routeSequence,switching=_workspaceSwitchSequence;return ()=>owner===scope()&&key===workspaceCurrentKey()&&route===_routeSequence&&switching===_workspaceSwitchSequence;}
 function leaveForBoard(){captureConversationPanelDraft();if(S.conversationPanel?.loading)++_conversationPanelLoadSequence;S.railMode='navigation';S._pendingRailMode='';saveRailLayout();}
 const creationRefused=error=>error.status===400||error.status===422||error.status===409&&error.code==='source_revision_conflict';
 async function request(action,data={},options={}){
  const board=current(),path='/api/device/work/source-pipelines/'+action;
  const canReadDuringRecovery=recoveryReads.has(action)||
   ['asset-knowledge','external-delivery'].includes(action)&&RunTeamsRequests.isRead(path,'POST',data);
  if(board?.data&&recoveryBlocked(board)&&!canReadDuringRecovery&&referenceKey(data.reference)===referenceKey(board.reference))
   throw Error('请先检查上次的操作记录。');
  const token=scope(),configuration=action==='configuration'||action==='employee-configuration'||action==='work-configuration';
  const control=action==='control'||action==='control-operation',edit=action==='edit'||action==='edit-operation',flow=['flow','flow-operation','card','card-operation'].includes(action);let reply;
  const work=action==='work';
  const externalDelivery=action==='external-delivery';
  const workScopeChanged=error=>work&&(error.status===403||error.code==='library_scope_changed'||error.message==='library_scope_changed'||error.error==='library_scope_changed');
  try{reply=await api(path,'POST',data,{readPriority:options.readPriority,retryOnDisconnect:options.retryOnDisconnect,readCurrent:action==='records'||action==='catalog'||action==='trash-catalog'||action==='workspace'||action==='settings'||work||action==='asset-knowledge'&&!data.action,errorStatus:configuration||control||edit||flow||work||externalDelivery});}
  catch(error){
   if(token!==scope())throw Error('工作区已改变，请重新打开团队。');
   if(workScopeChanged(error))throw Object.assign(Error('library_scope_changed'),{code:'library_scope_changed'});
   if(action==='create'&&creationRefused(error)){
    error.confirmedReply=true;throw error;
   }
   if((configuration||control||edit||flow)&&error.status>=400&&error.status<500)error.confirmedReply=true;
   if(error.code||(configuration||control||edit||flow||externalDelivery)&&error.status)throw error;
   throw Object.assign(Error((['dispatch','control','create','edit','flow'].includes(action)||action==='employee-configuration'&&data.action==='save')?'尚未收到服务回执，请刷新后查看结果。':'本机团队暂时无法读取，请重试。'),{cause:error});
  }
  if(token!==scope())throw Error('工作区已改变，请重新打开团队。');
  // A role can have a saved choice that is no longer available. Keep its alternatives editable.
  if(action==='position-runtime'&&reply?.source_revision&&Array.isArray(reply.channels))return reply;
  if(reply?.error&&workScopeChanged(reply))throw Object.assign(Error('library_scope_changed'),{code:'library_scope_changed'});
  if(reply?.error)throw Object.assign(Error(reply.error),{code:reply.code,fields:reply.fields,reason:reply.reason,status:reply.status??(reply.code==='employee_configuration_invalid'?422:409),
   confirmedReply:action==='create'&&reply.status!=null?creationRefused(reply):!(control||edit||flow)||reply.status>=400&&reply.status<500});
  if(action==='catalog'&&(!Array.isArray(reply.items)||!Array.isArray(reply.errors)||reply.items.some(row=>!/^[0-9][a-z][a-z0-9]{6}$/.test(row.page_id)||!referenceKey(row.reference)||typeof row.name!=='string'||S.localLibrary&&(row.reference.schema!=='runteams.local-pipeline-reference/1'||row.reference.storage_kind!=='local'||row.reference.library_id!==S.localLibrary.library_id))))throw Error('团队目录回执无效。');
  return reply;
 }
 async function readCatalog({readPriority}={}){
  const token=scope();
  if(readCatalog.pending?.token===token)return readCatalog.pending;
  const own=++catalogSequence,active=()=>own===catalogSequence&&token===scope();
  const pending=(async()=>{
   try{
    const reply=await request('catalog',{},{readPriority,retryOnDisconnect:catalogScope===token&&readPriority==='background'});
    if(active()){
     rows=reply.items;catalogScope=token;
     catalogError=reply.errors.length?'incomplete':'';catalogErrorScope=token;
    }
    return reply.items;
   }catch(error){
    if(active()){catalogError='unavailable';catalogErrorScope=token;}
    throw error;
   }
  })();
  pending.token=token;readCatalog.pending=pending;
  window.dispatchEvent(new Event('runteams:pipeline-catalog-changed'));
  try{return await pending;}finally{
   if(readCatalog.pending===pending){
    readCatalog.pending=null;
    window.dispatchEvent(new Event('runteams:pipeline-catalog-changed'));
   }
  }
 }
 function catalogState(){
  const token=scope();
  return {ready:catalogScope===token,loading:readCatalog.pending?.token===token,failed:catalogErrorScope===token&&!!catalogError};
 }
 async function refreshCatalog(options={}){
  if((!S.localLibrary&&!RunTeamsHost.session.ready(S))||RunTeamsHost.session.workspace(S)){++catalogSequence;rows=[];catalogScope='';catalogError='';catalogErrorScope='';return;}
  try{await readCatalog(options);}catch{/* The current catalog error is shown in the sidebar. */}
  if(!S.booting)render();
 }
 const sidebarPinsKey=()=>`runteams_sidebar_source_pipeline_pins_v1:${durableScope()}`;
 function sidebarPins(){
  try{
   const value=JSON.parse(localStorage.getItem(sidebarPinsKey())||'[]');
   return Array.isArray(value)?value:[];
  }catch{return [];}
 }
 function toggleSidebarPin(id){
  const pins=sidebarPins();
  const next=pins.includes(id)?pins.filter(pin=>pin!==id):[...pins,id];
  try{localStorage.setItem(sidebarPinsKey(),JSON.stringify(next));}
  catch(error){toast(error.message,'err');return;}
  render();
  document.querySelector(`[data-pipeline-row="${CSS.escape(id)}"]>a`)?.focus({preventScroll:true});
 }
 function trashFromSidebar(row,paired){
  const token=scope(),windowKey=key(row.reference);
  confirmModal('将团队移到垃圾箱？','可从垃圾箱恢复团队及其任务、对话和文档。',async()=>{
   if(token!==scope())return;
   try{
    const result=await request('trash',{reference:row.reference});
    if(result.trashed!==true)throw Error('未能确认垃圾箱状态。');
    await Promise.all([refreshCatalog(),RunTeamsEmployeeDirectory.refreshAfterMutation(),
     S.localLibrary&&refreshChatDirectory({afterMutation:true}).catch(()=>{})]);
    if(token!==scope())return;
    if(S.activeWorkspaceKey===windowKey&&S.workspaceWindows?.length===1)await openTrash();
    else closeWorkspaceWindow(windowKey);
    if(S.surface==='trash')await refreshTrash({source:'device'});
    toast('已移到垃圾箱','ok','pipelineBoard.trashed');
   }catch(error){if(token===scope())toast(error.message,'err');}
  },true,{titleKey:paired?'assetActions.trashOriginalTitle':'pipelineBoard.trashTitle',titleVars:{name:row.name},messageKey:paired?'assetActions.trashOriginalDetails':'pipelineBoard.trashDetails',action:'移到垃圾箱',actionKey:'pipelineBoard.trash',focusCancel:true});
 }
 const sidebarEdits=new Set();
 const sidebarElement=id=>document.querySelector(`[data-pipeline-row="${CSS.escape(id)}"]`);
 function duplicateName(name){
  const used=new Set(rows.map(row=>row.name));
  for(let n=1;;n++){
   const suffix=' '+RunTeamsLocale.t('pipelineBoard.copySuffix',{},'副本')+(n===1?'':' '+n);
   const candidate=Array.from(name).slice(0,80-suffix.length).join('').trimEnd()+suffix;
   if(!used.has(candidate))return candidate;
  }
 }
 async function saveSidebarEdit(row,change){
  const token=scope(),reference=row.reference,id=referenceKey(reference),copying=!!change.duplicate_name;
  const pending=token+id;
  if(sidebarEdits.has(pending))return;
  sidebarEdits.add(pending);
  const operation_id=crypto.randomUUID(),ticket=navigationTicket();
  const button=sidebarElement(id)?.querySelector('.rail-source-pipeline-more');
  button?.setAttribute('aria-busy','true');
  try{
   await RunTeamsWorkState.connect();
   if(token!==scope())return;
   const board=taskWorkspace(),panels=board&&referenceKey(board.reference)===id?board.panels:null;
   if(panels?.draft||panels?.pending||panels?.saving||panels?.settingsEdit||
      RunTeamsWorkState.getItem('runteams.pipeline-settings:'+durableScope()+':'+JSON.stringify(reference))){
    toast('请先在团队设置中处理未保存的修改。','err','pipelineCreate.renameDraft');return;
   }
   const command={reference,base_revision:row.revision,operation_id,...change};
   let result;
   try{result=await request('edit',command);}
   catch(error){
    if(token!==scope()||error.confirmedReply)throw error;
    const receipt=await request('edit-operation',{reference,operation_id}).catch(()=>null);
    if(receipt?.state!=='confirmed')throw error;
    // Replaying a confirmed operation returns its original target, even after a lost response.
    result=await request('edit',command);
   }
   if(!result?.revision||!referenceKey(result.reference))throw Error();
   if(token!==scope())return;
   if(!copying){
    const saved=_workspaceStateByKey.get(key(reference))?.sourcePipelineWorkspace;
    for(const s of [saved,current()]){
     if(!s?.data||referenceKey(s.reference)!==id)continue;
     s.name=s.data.name=s.data.pipeline.name=change.name;
    }
   }
   await readCatalog.pending?.catch(()=>{});
   if(token!==scope())return;
   const active=taskWorkspace();
   if(active?.reference?.source_id===reference.source_id)void refresh({afterEdit:true});
   else void RunTeamsEmployeeDirectory.refreshAfterMutation().catch(()=>{});
   await refreshCatalog();
   if(token!==scope())return;
   const target=sidebarElement(referenceKey(result.reference))?.querySelector('a.pl');
   if(!target){toast('已保存，请刷新团队列表。','info','pipelineBoard.refreshList');return;}
   if(copying&&ticket()){
    target.scrollIntoView({block:'nearest'});
    target.focus({preventScroll:true});
   }
  }catch(error){
   if(token!==scope())return;
   void refreshCatalog();
   if(!error.confirmedReply)toast('请刷新团队列表，确认修改是否已保存。','err','pipelineBoard.checkEdit');
   else if(copying)toast('未能复制团队，请刷新后重试。','err','pipelineBoard.copyFailed');
   else toast('无法保存团队名称。请稍后重试。','err','pipelineCreate.renameFailed');
  }finally{sidebarEdits.delete(pending);button?.removeAttribute('aria-busy');}
 }
 function renameSidebar(row){
  const id=referenceKey(row.reference),token=scope(),element=sidebarElement(id);
  if(!element||sidebarEdits.has(token+id))return;
  const input=document.createElement('input');
  input.className='rail-pipeline-rename';input.value=row.name;input.maxLength=80;
  input.setAttribute('aria-label',RunTeamsLocale.t('pipelineCreate.name',{},'团队名称'));
  let cancelled=false,keyboard=false;
  input.onkeydown=event=>{
   event.stopPropagation();
   if(event.isComposing||event.keyCode===229||!['Enter','Escape'].includes(event.key))return;
   event.preventDefault();keyboard=true;cancelled=event.key==='Escape';input.blur();
  };
  input.onblur=()=>{
   const name=input.value.trim();
   input.remove();
   if(token!==scope())return;
   if(keyboard)sidebarElement(id)?.querySelector('a.pl')?.focus({preventScroll:true});
   if(!cancelled&&name&&name!==row.name)void saveSidebarEdit(row,{name});
  };
  element.append(input);input.focus({preventScroll:true});input.select();
 }
 function sidebarMenu(event){
  if(event.target?.classList?.contains('rail-pipeline-rename'))return;
  if(event.type==='keydown'&&event.key!=='ContextMenu'&&!(event.key==='F10'&&event.shiftKey))return;
  event.preventDefault();event.stopPropagation();
  const element=event.currentTarget.closest('[data-pipeline-row]'),id=element.dataset.pipelineRow;
  const token=scope(),row=catalogScope===token&&rows.find(item=>referenceKey(item.reference)===id);
  if(!row)return;
  const own=fn=>()=>{if(token===scope()&&catalogScope===token&&rows.some(item=>referenceKey(item.reference)===id))return fn();};
  const pinned=sidebarPins().includes(id);
  const items=[{label:pinned?'取消置顶':'置顶',labelKey:pinned?'conversationDetail.unpin':'conversationDetail.pin',icon:pinned?'pin-off':'pin',fn:own(()=>toggleSidebarPin(id))}];
  const original=row.reference.schema==='runteams.local-pipeline-reference/1'&&row.allowed_modes?.includes('creator');
  const installation=original?null:row;
  const extra=installation&&RunTeamsHost.assets.uninstallAction?.('pipeline',installation,false);
  if(original){
   const disabled=sidebarEdits.has(token+id);
   items.unshift({label:'重命名',labelKey:'listSelection.rename',icon:'edit',disabled,fn:own(()=>renameSidebar(row))});
   items.push({label:'复制',labelKey:'pipelineBoard.duplicate',icon:'copy',disabled,fn:own(()=>saveSidebarEdit(row,{duplicate_name:duplicateName(row.name)}))});
   items.push({divider:true},{label:'移到垃圾箱',labelKey:'pipelineBoard.trash',icon:'trash',fn:own(()=>trashFromSidebar(row,false))});
  }
  if(extra)items.push({divider:true},{...extra,fn:own(extra.fn)});
  const options=event.type==='contextmenu'?{at:{x:event.clientX,y:event.clientY}}:{align:'right'};
  const button=element.querySelector('.rail-source-pipeline-more');
  const fromLink=event.type==='keydown'&&event.target!==button;
  const currentRow=()=>token===scope()?sidebarElement(id):null;
  const currentAnchor=()=>currentRow()?.querySelector('.rail-source-pipeline-more');
  const keyboardReturn=()=>token===scope()?((fromLink?currentRow()?.querySelector('a'):currentAnchor())||document.querySelector('.rail-pipelines')):null;
  openMenu(button,items,{variant:'railItem',keyboardReturn,currentAnchor,dismissOnScroll:'#rgRail .railmid',...options});
 }
 function catalogFailure(token,count){
  const error=catalogErrorScope===token?catalogError:'';
  if(!error)return null;
  const key=!count?'catalogUnavailable':error==='incomplete'?'catalogIncomplete':'catalogRefreshFailed';
  const copy=!count?'无法读取团队。':error==='incomplete'?'部分团队无法读取。':'无法更新团队列表。';
  return {title:copy,titleKey:'pipelineBoard.'+key};
 }
 function sidebarAvatar(value){
  value=pipelineAvatarSrc(value);
  const src=typeof value==='string'&&/^(?:https:\/\/|\/worker-avatars\/|data:image\/(?:png|jpeg|webp|svg\+xml);base64,)/i.test(value)?value:'';
  const image=src?`<img src="${esc(src)}" alt="" decoding="async" onerror="this.remove()">`:'';
  return `<span class="rail-pipeline-avatar" aria-hidden="true">${image}${ICON('flow')}</span>`;
 }
 // Saving the default preset embeds its SVG in the portable team. Only that exact
 // image should use the theme mask; uploaded artwork keeps its own colors.
 function pipelineAvatarSrc(src){
  const prefix='data:image/svg+xml;base64,';
  if(typeof src!=='string'||src.length>1024||!src.startsWith(prefix))return src;
  const preset=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 26 26" width="256" height="256" role="img" aria-label="Workflow" fill="#250e18" stroke="#250e18" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
  <title>Workflow</title>
  <rect x="3" y="3" width="8" height="8" rx="2"/>
  <path d="M7 11v4a2 2 0 0 0 2 2h4" fill="none"/>
  <rect x="13" y="13" width="8" height="8" rx="2"/>
</svg>`;
  try{
   if(atob(src.slice(prefix.length)).replace(/\r\n/g,'\n').trim()===preset)return '/worker-avatars/pipeline/default.svg';
  }catch{} // Let the normal image error fallback handle invalid data.
  return src;
 }
 function sidebarStatus(id,counts={}){
  const {sidebarSlides,taskStatus}=window.RunTeamsWorkStatus,groups=new Map();
  for(const [rawState,count] of Object.entries(counts)){
   const status=taskStatus(rawState);
   if(!status||!count)continue;
   const previous=groups.get(status.state)?.count||0;
   groups.set(status.state,{...status,count:previous+count});
  }
  const ordered=[...groups.values()].sort((a,b)=>a.priority-b.priority);
  const locale=window.RunTeamsLocale;
  const label=ordered.map(({state,count,countLabel})=>
   locale.t('pipelineBoard.sidebarStatus.'+state,{count:locale.formatNumber(count)},countLabel)).join(' · ');
  return `<span class="rail-pipeline-status" id="${esc(id)}"${ordered.length?` data-rail-status-owner="${esc(id)}" title="${esc(label)}"`:' hidden'}>${
   ordered.length?sidebarSlides(id,ordered.map(({state})=>({id:state,state})))+`<span class="sr-only">${esc(label)}</span>`:''}</span>`;
 }
 function sidebar({active}){
  const token=scope();
  const workspace=active?current():null;
  const catalog=catalogScope===token?rows:[];
  const target=workspace?.reference||(workspace?.pageId?catalog.find(row=>row.page_id===workspace.pageId)?.reference:null);
  const activeKey=referenceKey(target);
  let selected=false;
  const byId=new Map(catalog.filter(row=>!RunTeamsHost.assets?.placeholderPipeline?.(row)).map(row=>[referenceKey(row.reference),row]));
  const pins=new Set(sidebarPins());
  const ordered=[...pins].filter(id=>byId.has(id)).concat([...byId.keys()].filter(id=>!pins.has(id)));
  const menuAnchor=document.getElementById('popmenu')?._currentAnchor?.();
  const marketLabel=esc(window.RunTeamsLocale?.t?.('assetOrigin.marketplace',{},'来自市场')||'来自市场');
  const html=ordered.map(id=>{
   const row=byId.get(id),isCurrent=activeKey===id,menuOpen=menuAnchor?.closest('[data-pipeline-row]')?.dataset.pipelineRow===id;
   const linkReference=isCurrent?target:row.reference;
   const isMarket=row.reference.schema==='runteams.rented-pipeline-reference/1';
   const marketIcon=isMarket?`<span class="rail-market-icon" role="img" title="${marketLabel}" aria-label="${marketLabel}" data-app-i18n-title="assetOrigin.marketplace" data-app-i18n-aria-label="assetOrigin.marketplace">${ICON('store')}</span>`:'';
   const statusId='rail-pipeline-status-'+row.page_id;
   const replyId=statusId+'-reply';
   selected||=isCurrent;
   return `<div class="rl rail-source-pipeline-row" data-pipeline-row="${esc(id)}" oncontextmenu="RunTeamsSourcePipelines.sidebarMenu(event)" onkeydown="RunTeamsSourcePipelines.sidebarMenu(event)" onmouseenter="railMarqueeStart(this)" onmouseleave="railMarqueeStop(this)"><a class="pl${isCurrent?' on':''}${pins.has(id)?' pinned':''}" aria-current="${isCurrent?'page':'false'}" aria-label="${esc(row.name)}" aria-describedby="${esc(statusId)} ${esc(replyId)}" href="${esc(pageRoute(linkReference))}" onclick="event.preventDefault();RunTeamsSourcePipelines.openFromLink(this.href)"><span class="rail-pipeline-main">${sidebarAvatar(row.avatar_src)}<span class="nm rail-marquee"><span class="rail-marquee-text">${esc(row.name)}</span></span>${marketIcon}</span>${sidebarStatus(statusId,row.work_states)}<span class="rail-pipeline-reply" id="${esc(replyId)}"></span></a><button type="button" class="rail-source-pipeline-more rail-item-more${menuOpen?' menu-trigger-active':''}" data-menu-trigger="quiet" aria-haspopup="menu" aria-expanded="${menuOpen}" aria-label="${esc(row.name)}的更多操作" data-app-i18n-aria-label="pipelineBoard.rowActionsFor" data-app-i18n-vars="${esc(JSON.stringify({name:row.name}))}" onclick="RunTeamsSourcePipelines.sidebarMenu(event)">${ICON('more')}</button></div>`;
  }).join('');
  return {selected,markup:html+(RunTeamsHost.assets?.marketRows?.('pipeline')||''),failure:catalogFailure(token,ordered.length)};
 }
 function syncSidebarReplyActivity(panels){
  const slots=document.querySelectorAll('#rgRail .rail-pipeline-reply');
  if(!slots.length)return;
  const activity=window.RunTeamsChatActivity;
  const chats=new Map((window.RunTeamsEmployeeDirectory?.pipelineChats?.()||[]).map(row=>[String(row.id),row]));
  for(const panel of panels){
   if(!panel.id||panel.storage_scope!=='device'||panel.kind!=='general'||!panel.context?.source_pipeline_workspace||panel.context.pipeline_work)continue;
   const id=String(panel.id);
   if(!chats.has(id))chats.set(id,{id:panel.id,context:panel.context});
  }
  const states=new Map();
  const mark=(id,kind)=>{if(id&&kind&&states.get(id)!=='waiting')states.set(id,kind);};
  for(const row of chats.values()){
   const id=referenceKey(row.context?.source_pipeline_workspace);
   if(id)mark(id,activity.replyStatus(S,row));
  }
  for(const slot of slots){
   const kind=states.get(slot.closest('[data-pipeline-row]').dataset.pipelineRow);
   if(kind?slot.firstElementChild?.classList.contains(kind):!slot.firstElementChild)continue;
   slot.innerHTML=kind==='waiting'?activity.waitingMarkup():kind==='running'?activity.runningMarkup():'';
   if(kind)window.RunTeamsLocale?.apply(slot);
  }
 }
 const sidebarMotion=new Map();
 let sidebarSlides=new Map(),sidebarTimer=null;
 function updateSidebarSlides(rail,advance){
  if(!rail)return false;
  const current=new Map();
  let rotating=false;
  for(const slot of rail.querySelectorAll('[data-rail-status-owner]')){
   const row=slot.closest('.bot-list-row,.rail-source-pipeline-row');
   const group=row?.closest('.bot-list-group')?.querySelector('[data-employee-group-key]')?.dataset.employeeGroupKey;
   const key=JSON.stringify([group,slot.dataset.railStatusOwner]);
   const slides=[...slot.querySelectorAll(':scope > [data-rail-status-id]')];
   if(!slides.length)continue;
   const previous=Math.max(0,slides.findIndex(slide=>slide.dataset.railStatusId===sidebarSlides.get(key)));
   let index=previous;
   if(slides.length>1&&slot.getClientRects().length){
    rotating=true;
    if(advance&&!row?.matches(':hover,:focus-within'))index=(index+1)%slides.length;
   }
   const slide=slides[index];
   if(index!==previous&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
    slides[previous].classList.remove('is-entering');
    slides[previous].classList.add('is-leaving');
    slide.classList.add('is-entering');
   }
   current.set(key,slide.dataset.railStatusId);
   for(const item of slides){
    item.hidden=item!==slide&&!item.classList.contains('is-leaving');
    if(item===slide&&item.hasAttribute('role'))item.removeAttribute('aria-hidden');
    else item.setAttribute('aria-hidden','true');
   }
   const text=slide.dataset.railStatusText,description=row?.querySelector('.bot-list-now');
   if(description&&text!==undefined&&description.textContent!==text){
    description.textContent=text;
    description.title=text;
   }
  }
  sidebarSlides=current;
  return rotating;
 }
 function syncSidebarMotion(hidden=document.hidden,advance=false){
  const rail=hidden?null:document.getElementById('rgRail');
  const visibleRail=rail&&getComputedStyle(rail).visibility==='visible'?rail:null;
  if(updateSidebarSlides(visibleRail,advance)){
   sidebarTimer??=setInterval(()=>syncSidebarMotion(document.hidden,true),6000);
  }else if(sidebarTimer!==null){clearInterval(sidebarTimer);sidebarTimer=null;}
  const visible=new Set([...visibleRail?.querySelectorAll(':is(.rail-pipeline-status,.bot-list-task-status) .work-status-icon')||[]].filter(icon=>icon.getClientRects().length));
  for(const [icon,stop] of sidebarMotion){
   if(visible.has(icon))continue;
   stop?.();
   sidebarMotion.delete(icon);
  }
  for(const icon of visible){
   if(!sidebarMotion.has(icon))sidebarMotion.set(icon,window.RunTeamsWorkStatus.mountMotion(icon));
  }
 }
 function finishSidebarSlide(event){
  const slide=event.target;
  if(!slide.classList?.contains('rail-task-slide'))return;
  if(event.animationName==='header-status-in')slide.classList.remove('is-entering');
  if(event.animationName==='header-status-out'&&slide.classList.contains('is-leaving')){
   slide.hidden=true;
   slide.classList.remove('is-leaving');
   syncSidebarMotion();
  }
 }
 const cardMotion=new Map();
 let cardMotionObserver;
 function syncCardMotion(hidden=document.hidden){
  const board=hidden?null:document.getElementById('rgMid');
  const icons=new Set(board?.querySelectorAll('.pipeline-card-status .work-status-icon:is([data-work-status-icon="needs_human"],[data-work-status-icon="ready"])'));
  for(const [icon,stop] of cardMotion){
   if(icons.has(icon))continue;
   stop?.();
   cardMotionObserver.unobserve(icon);
   cardMotion.delete(icon);
  }
  if(!icons.size)return;
  cardMotionObserver??=new IntersectionObserver(entries=>{
   for(const {target,isIntersecting} of entries){
    if(!cardMotion.has(target))continue;
    const stop=cardMotion.get(target);
    if(isIntersecting){
     if(!stop)cardMotion.set(target,window.RunTeamsWorkStatus.mountMotion(target));
    }else{
     stop?.();
     cardMotion.set(target,null);
    }
   }
  });
  for(const icon of icons){
   if(cardMotion.has(icon))continue;
   cardMotion.set(icon,null);
   cardMotionObserver.observe(icon);
  }
 }
 async function openFromLink(url){await setAppUrl(url);await applyAppRoute();}
 async function openVersion(s,reference,creationMode){
  if(!matches(s)||!referenceKey(reference)||referenceKey(s.reference)===referenceKey(reference))return false;
  const from=key(s.reference),active=navigationTicket();
  const cached=catalogScope===scope()?rows:[];
  const known=cached.some(row=>referenceKey(row.reference)===referenceKey(reference));
  const [catalog,workspace]=await Promise.all([known?cached:readCatalog(),request('workspace',{reference})]);
  if(!active()||!matches(s)||!catalog.some(row=>referenceKey(row.reference)===referenceKey(reference))||
     referenceKey(workspace.reference)!==referenceKey(reference))return false;
  if(!await setAppUrl(pageRoute(reference),true)||!matches(s))return false;
  await applyAppRoute({pipelineVersion:{catalog,workspace,creationMode}});
  if(key(current()?.reference||{})!==key(reference)||!current()?.data)return false;
  closeWorkspaceWindow(from);
  return true;
 }
 // Keep only the last route reference in this tab. A fresh workspace receipt
 // must confirm its public URL before any board or conversation is displayed.
 function routeHintKey(){return 'runteams_pipeline_route_v1:'+JSON.stringify([workspaceAccountCacheToken(),durableScope()]);}
 async function loadRoute(pageId,version){
  let items=version?.catalog||(catalogScope===scope()?rows:null);
  if(!items){
   let hint;
   try{hint=JSON.parse(sessionStorage.getItem(routeHintKey()));}catch{}
   if(hint?.page_id===pageId&&referenceKey(hint.reference)){
    try{
     const data=await request('workspace',{reference:hint.reference});
     if(data.page_id===pageId&&referenceKey(data.reference)===referenceKey(hint.reference))
      return {entry:{page_id:pageId,reference:data.reference,name:data.name},data};
    }catch{/* Resolve a removed, switched or unavailable workspace through the catalog. */}
   }
  }
  if(!items?.some(row=>row.page_id===pageId)&&!version?.catalog)items=await readCatalog();
  const entry=items?.find(row=>row.page_id===pageId);
  if(!entry&&catalogState().failed)throw Error('团队目录未能完整载入。');
  if(!entry)return {};
  const data=referenceKey(version?.workspace?.reference)===referenceKey(entry.reference)?version.workspace:await request('workspace',{reference:entry.reference});
  return {entry,data};
 }
 async function openRoute(value,version){
  const own=++sequence,token=scope(),panelQuery=new URLSearchParams(typeof location==='object'?location.search:'');
  workspaceCaptureCurrent({beforeRoute:true});leaveForBoard();cancelPageTransition();resetDetailWorkspace();
  S.surface='source-pipeline';S.corePipeline=null;S.chatId=null;S.chatMode='';
  const s={scope:token,storageScope:durableScope(),pageId:value.pageId,reference:value.session?.context?.source_pipeline_workspace||null,data:null,error:'',loading:true,view:'board',messagesCollapsed:!value.session,pending:null,composer:null};S.sourcePipelineWorkspace=s;render();
  const recovery=RunTeamsWorkState.ready?null:readRecovery();
  try{
   const {entry,data}=await loadRoute(value.pageId,version);
   if(sequence!==own||!matches(s))return;
   if(!entry){s.loading=false;s.error='找不到这个团队';s.errorKey='pipelineBoard.missingPipeline';render();return;}
   s.routeEntry=entry;s.reference=entry.reference;s.name=data.name;s.requestedChat=value.session;
   const path='/pipelines/'+entry.page_id+(s.requestedChat?'/chats/'+s.requestedChat.id:'');
   await setAppUrl(path+(typeof location==='object'?location.search+location.hash:''),true);if(sequence!==own||!matches(s))return;
   s.data=data;
   try{sessionStorage.setItem(routeHintKey(),JSON.stringify({page_id:entry.page_id,reference:entry.reference}));}catch{}
   s.loading=false;s.recovering=!!recovery;
   if(!recovery)finishRecovery(s,true);
   render();
   let taskDetail;
   const openResults=matches(s)&&panelQuery.get('results')==='1'&&window.RunTeamsSourcePipelinePanels;
   if(openResults){
    const workflowId=Number(panelQuery.get('delivery')?.match(/^workflow-([0-9]+)$/)?.[1]);
    if(Number.isSafeInteger(workflowId)&&workflowId>0)taskDetail=openWork(workflowId,{showDeliveries:true});
    else s.openResults=true;
   }
   if(recovery){
    const ready=await recovery;if(!matches(s))return;
    finishRecovery(s,ready);
   }
   if(taskDetail)await taskDetail;
   if(matches(s)&&s.openResults&&!recoveryBlocked(s))await openOverviewResults(s);
  }catch(error){if(matches(s)){s.loading=false;s.error=error.message;}}
  if(matches(s)){
   render();
   if(!s.error&&!s.loading&&!s.recovering&&s.data?.ui?.mode!=='creator')
    void window.RunTeamsUsageGuide?.load(s,!value.session&&!s.data?.workflows?.length);
  }
 }
 async function readRecovery(reload=false){
  try{await RunTeamsWorkState.connect(reload);return true;}catch{return false;}
 }
 function finishRecovery(s,ready){
  s.recovering=false;
  if(ready){
   if(s.errorKey){s.error='';delete s.errorKey;}
   restorePendingCommands(s);
   void reconcilePendingCommands(s);
  }else{
   s.error='无法读取上次的操作记录';s.errorKey='pipelineBoard.recoveryReadFailed';
  }
  if(!recoveryBlocked(s))void prepareDock(s);
 }
 async function openOverviewResults(s){
  delete s.openResults;
  if(!S.sel)await RunTeamsSourcePipelinePanels.settings({activityExpanded:true});
 }
 function restorePendingCommands(s){
  s.pending=loadPending(s);
  if(s.pending){s.composer={position:s.pending.start_column_key,title:s.pending.title||'',parameters:s.pending.payload?.parameters||{},loading:false};s.pendingComposer=s.composer;}
  s.controlPending=loadControl(s);
 }
 // After a restart only read what happened. Work never starts without the user asking again.
 async function reconcilePendingCommands(s){
  const control=s.controlPending,admission=s.pending;
  if(control)try{
   const receipt=await request('control-operation',control);
   if(matches(s)&&s.controlPending===control&&!s.controlBusy){
    RunTeamsWorkState.removeItem(controlKey(s));s.controlPending=null;
    s.controlError=receipt.status==='unknown'?{key:'controlNotApplied'}:'';
    render();
   }
  }catch{/* The retry button settles it once the service answers. */}
  if(admission)try{
   const receipt=await request('operation',admission);
   if(!matches(s)||s.pending!==admission||s.sending)return;
   if(receipt.status==='unknown')s.submitError={key:'taskUnconfirmed'};
   else{
    RunTeamsWorkState.removeItem(pendingKey(s));
    if(s.composer===s.pendingComposer)s.composer=null;
    s.pending=null;s.pendingComposer=null;s.submitError='';
    await refresh({afterEdit:true});
   }
   render();
  }catch{/* The retry button settles it once the service answers. */}
 }
 // Send once. A lost reply is settled by the operation's own receipt, so nothing is ever applied twice.
 async function deliver(send,lookup,command,retrying){
  if(!retrying)try{return await request(send,command);}
  catch(error){if(error.confirmedReply&&error.code!=='operation_unknown')throw error;}
  const receipt=await request(lookup,command);
  return receipt.status==='unknown'?request(send,command):receipt;
 }
 async function retryRecovery(){
  const s=current();if(!s?.data||!s.errorKey||s.retryingRecovery)return;
  const focused=document.activeElement?.matches('.source-pipeline-recovery-trigger');
  s.retryingRecovery=true;
  render();
  const ready=await readRecovery(true);if(!matches(s))return;
  s.retryingRecovery=false;
  if(ready){
   finishRecovery(s,true);
   if(!recoveryBlocked(s)&&S.sel?.id==='work')RunTeamsSourcePipelinePanels.mountSigningConfiguration(S.sel);
  }
  render();
  if(focused&&document.activeElement===document.body){
   const next=document.querySelector('#rgPipelineHead .conversation-panel-controls .source-pipeline-recovery-trigger, #rgPipelineHead .source-pipeline-runtime-action:not(:disabled)');
   next?.focus({preventScroll:true});
  }
  if(!recoveryBlocked(s)&&s.openResults)await openOverviewResults(s);
 }
 function paintBoardRefresh(){
  const control='#rgPipelineHead .source-pipeline-refresh .source-pipeline-recovery-trigger';
  const focused=document.activeElement?.matches(control);
  render();
  if(focused&&document.activeElement===document.body){
   const target=document.querySelector(control)||
    document.querySelector('#rgPipelineHead button.header-status-slide.is-current, #rgPipelineHead .source-pipeline-runtime-action:not(:disabled)');
   target?.focus({preventScroll:true});
  }
 }
 async function refresh({afterEdit=false,silent=false}={}){
  const s=taskWorkspace();if(!s?.reference||s.refreshReading&&!afterEdit)return false;
  const requestId=s.refreshSequence=(s.refreshSequence||0)+1;
  const active=()=>ownsTask(s)&&s.refreshSequence===requestId;
  s.refreshReading=true;let repaint=!silent;
  if(matches(s)&&s.error&&!recoveryBlocked(s)){
   repaint=true;
   paintBoardRefresh();
  }
  try{
   // A post-change read needs a full snapshot, including the background. It
   // must not join a conditional read that began before the change committed.
   const backgroundRevision=afterEdit||!s.data?.upstream_issues?undefined:s.data.source_revision;
   const data=await request('workspace',{reference:s.reference,...(backgroundRevision?{background_revision:backgroundRevision}:{})});if(!active())return false;
   if(backgroundRevision&&data.source_revision===backgroundRevision&&!Object.hasOwn(data,'upstream_issues'))data.upstream_issues=s.data.upstream_issues;
   if(data.source_revision===backgroundRevision && s.data?.workspace_background_src && !Object.hasOwn(data,'workspace_background_src')){
    data.workspace_background_src=s.data.workspace_background_src;
    data.workspace_background_color=s.data.workspace_background_color;
   }
   if(data.runtime.status!=='pausing'&&s.controlBusy!=='submitting')delete s.controlLabelKey;
   // The conversation list belongs to this visit. Background board reads can
   // finish after a conversation has been created in the dock.
   data.discussions=s.data?.discussions||data.discussions;
   // A chat save can replace multiple profiles in one source revision. Board
   // columns read the employee directory, while the rail uses the team catalog.
   if(s.data?.source_revision&&data.source_revision!==s.data.source_revision){
    const directory=RunTeamsEmployeeDirectory.refresh({readPriority:'background'});
    const p=s.panels;
    const settings=p?.data&&!p.draft&&!p.pending&&!p.saving&&!p.commitRefresh&&!p.settingsEdit
      ?window.RunTeamsSourcePipelinePanels?.read(s):null;
    void Promise.allSettled([directory,settings,refreshCatalog({readPriority:'background'})]).then(()=>{
     if(ownsTask(s))render();
    });
   }
   repaint||=JSON.stringify(s.data)!==JSON.stringify(data)||!!s.error&&!s.errorKey;
   s.data=data;s.name=data.name;if(!s.errorKey)s.error='';return true;
  }
  catch(error){
   if(active()&&!s.errorKey&&(!silent||matches(s))){
    const message=error.message||'无法更新进度';
    repaint||=s.error!==message;
    s.error=message;
   }
  }
  finally{if(s.refreshSequence===requestId)s.refreshReading=false;if(active()&&repaint)paintBoardRefresh();}
 }

 // The board uses the same immutable workspace chat without navigating or sending.
 const workContext=()=>{const s=current();return s?.data&&!s.loading&&!s.error?s.workPanel||null:null;};
 async function ensureWorkContext(){
  const s=current();if(!s?.data?.programs_available||s.loading||s.error||s.recovering)return null;
  if(s.workPanel)return s.workPanel;
  if(s.dockRequest){await s.dockRequest;return matches(s)?s.workPanel:null;}
  if(s.workReading)return s.workReading;
  const config=defaultChatConfig(null,'pipeline:'+referenceKey(s.reference));
  s.workReading=(async()=>{
   try{const reply=await request('conversation',{reference:s.reference,runtime:{channel_id:config.channel_id,model:config.model,reasoning_effort:config.reasoning_effort}});
    if(!matches(s))return null;
    const {messages,...panel}=reply.session;s.workPanel=panel;return panel;
   }finally{s.workReading=null;}
  })();return s.workReading;
 }

 function runtimeLabelKey(data){
  return data.runtime.status==='paused'?'paused':'runtimeRunning';
 }
 function runtimeAction(s,disabled){
  const runtime=s.data?.runtime;
  if(!runtime)return '';
  const submitting=s.controlBusy==='submitting'&&s.controlPending;
  const starting=submitting?.action==='start',requestingPause=submitting?.action==='pause';
  const retryPause=!requestingPause&&runtime.status==='pausing'&&!!runtime.pause_error&&!runtime.active_workflow_ids?.length;
  const pausing=requestingPause||runtime.status==='pausing'&&!retryPause;
  const loading=!!submitting||pausing;
  const labelKey=starting?'starting':retryPause?'retryPause':pausing?'pausing':loading&&s.controlLabelKey||runtimeLabelKey(s.data);
  const running=!starting&&labelKey!=='paused',action=running?'pause':'start';
  const label=starting?'正在启动':retryPause?'重试暂停':pausing?'正在暂停':running?'运行中':'已暂停';
  const accessible=starting||retryPause||pausing?labelKey:running?'pausePipeline':'startPipeline';
  const actionLabel=starting||retryPause||pausing?label:running?'暂停团队':'继续运行团队';
  return `<button type="button" class="source-pipeline-runtime-action" ${disabled||s.controlPending||s.controlBusy||loading?'disabled':''} ${loading?'aria-busy="true"':''} onclick="RunTeamsSourcePipelines.control('${action}')"
   aria-label="${actionLabel}" title="${actionLabel}" data-app-i18n-aria-label="pipelineBoard.${accessible}" data-app-i18n-title="pipelineBoard.${accessible}">
   ${loading?'<span class="pipeline-run-spinner" aria-hidden="true"></span>':ICON(running?'pause':'play')}<span data-app-i18n="pipelineBoard.${labelKey}">${label}</span>
  </button>`;
 }
 function boardStatusRows(s){
  const rows=s.data.workflows,owner=S.sel;
  const work=owner?.type==='source-pipeline'&&owner.id==='work'&&!owner.loading&&!owner.error&&!recoveryBlocked(s)
   ?owner.workflow:null;
  if(!work||Number(work.id)!==Number(owner.workflowId))return rows;
  const phase=RunTeamsSourcePipelinePanels.flowPhase(s,work.id)||RunTeamsSourcePipelinePanels.taskControlPhase(s,owner)||
   (!work.execution_blocked_by_restore&&taskCardControl(work).phase)||'';
  // The detail read can finish between board polls. Use its confirmed state
  // for presentation while retaining the board's action capabilities.
  const listState=['ready','running','paused','completed'].includes(work.state)?work.state:
   ['canceled','cancelled'].includes(work.state)?null:undefined;
  return rows.map(row=>Number(row.id)!==Number(work.id)?row:{...row,phase,
   ...(listState!==undefined?{state:work.state,list_state:listState,task_indicator_state:listState,
    cursor_key:work.cursor_key??row.cursor_key}:{})});
 }
 function boardWorkflows(s,rows=s.data.workflows){
  const columns=RunTeamsSourcePipelinePanels.columns(s,true),columnKeys=new Set(columns.map(column=>column.key));
  const recordsOnly=new Set((s.data.pipeline.states||[]).filter(column=>column.kind==='done'&&column.records_only===true).map(column=>column.key));
  return rows.filter(row=>columnKeys.has(row.cursor_key)&&!(row.state==='completed'&&recordsOnly.has(row.cursor_key)));
 }
 function statusMarkup(s){
  if(!s.data?.runtime||s.errorKey)return '';
  const {taskStatus,rotatingTasks}=window.RunTeamsWorkStatus;
  const items=rotatingTasks(boardStatusRows(s)).map(row=>{
   const {state,label}=taskStatus(row.task_indicator_state??row.state);
   const specificState=state==='blocked'&&['failed','interrupted','needs_approval'].includes(row.state)?row.state:state;
   const labelKey='pipelineBoard.taskStatus.'+specificState;
   const caption=window.RunTeamsLocale?.t(labelKey,{name:row.title},`${label}：${row.title}`)??`${label}：${row.title}`;
   return {id:row.id,state,text:row.title,label:caption,labelKey,action:'RunTeamsSourcePipelines.openWork(this.dataset.statusId)'};
  });
  return RunTeamsHeaderStatus.markup('pipeline:'+referenceKey(s.reference),items);
 }
 function editName(event){
  if(event.type==='keydown'&&(event.isComposing||!['Enter',' '].includes(event.key)))return;
  event.preventDefault();
  startNameEdit(event.currentTarget);
 }
 function startNameEdit(heading){
  const s=current();
  if(!s?.data||s.data.ui.mode!=='creator'||s.reference?.schema!=='runteams.local-pipeline-reference/1'||s.nameEdit||s.renaming)return;
  const input=document.createElement('input'),original=s.data.name;
  input.type='text';input.id=heading.id;input.className='conversation-panel-name pipeline-title pipeline-title-input';input.value=original;
  sizeInlineHeaderName(input,heading);
  input.maxLength=80;input.setAttribute('aria-label','团队名称');input.dataset.appI18nAriaLabel='pipelineCreate.name';s.nameEdit=input;
  let cancelled=false;
  input.onkeydown=key=>{
   if(key.isComposing||key.keyCode===229||!['Enter','Escape'].includes(key.key))return;
   key.preventDefault();cancelled=key.key==='Escape';input.blur();
  };
  input.onblur=async()=>{
   s.nameEdit=null;
   const name=input.value.trim();
   if(input.isConnected)input.replaceWith(heading);
   if(!matches(s))return;
   if(cancelled){heading.focus({preventScroll:true});render();return;}
   if(!name||name===original){render();return;}
   s.renaming=true;
   try{await RunTeamsSourcePipelinePanels.rename(name,original);await refreshCatalog();}
   catch(error){
    if(matches(s)){
     const key=error.pipelineRenameKey||'renameFailed',fallback=error.pipelineRenameKey?error.message:'无法保存团队名称。请稍后重试。';
     toast(fallback,'err','pipelineCreate.'+key);
    }
   }
   finally{s.renaming=false;if(matches(s))render();}
  };
  heading.replaceWith(input);window.RunTeamsLocale?.apply(input);input.focus({preventScroll:true});input.setSelectionRange(input.value.length,input.value.length);
 }
 const canEditIcon=s=>s?.data?.ui?.mode==='creator'&&s.reference.schema==='runteams.local-pipeline-reference/1'&&!s.loading&&!recoveryBlocked(s);
 function editIcon(event){
  const s=current();if(!canEditIcon(s))return;
  return openWorkerAvatarPicker(event,{
   kind:'pipeline',
   current:()=>matches(s)&&canEditIcon(s),
   identity:()=>s.data,
   async save(avatar){
    const operation_id=crypto.randomUUID(),reference=s.reference;
    try{await request('edit',{reference,operation_id,base_revision:s.data.source_revision,avatar});}
    catch(error){
     if(error.confirmedReply){if(matches(s))await refresh({afterEdit:true});throw error;}
     const receipt=await request('edit-operation',{reference,operation_id}).catch(()=>null);
     if(receipt?.state!=='confirmed')throw error;
    }
    if(matches(s))await Promise.all([refresh({afterEdit:true}),refreshCatalog()]);
   },
  });
 }
 function pipelineIcon(s,allowEdit=true){
  const src=pipelineAvatarSrc(s.data?.avatar_src),editable=allowEdit&&canEditIcon(s),tag=editable?'button':'span';
  const attrs=editable?` type="button" onclick="RunTeamsSourcePipelines.editIcon(event)" aria-label="更换团队图标" title="更换团队图标" data-app-i18n-aria-label="pipelineBoard.iconChange" data-app-i18n-title="pipelineBoard.iconChange" aria-haspopup="dialog" aria-expanded="false"`:' aria-hidden="true"';
  return `<${tag} ${allowEdit?'id="pipeline_avatar"':''} class="av pipeline-avatar ${src?'has-image':'is-default'}${editable?' worker-avatar-button':''}"${attrs}>${src?`<img src="${esc(src)}" alt="" onerror="workerAvatarLoadFailed(this)">`:ICON('flow')}</${tag}>`;
 }
 // A new discussion has only its starter questions and the input box; it is drawn from an empty draft until the saved one replaces it.
 function newDiscussionMarkup(s){
  const original=S.conversationPanel,draft=newRailConversationPanel();
  draft.context={...draft.context,source_pipeline_workspace:s.reference};
  Object.assign(draft,defaultChatConfig(null,chatRuntimeScopeOf(draft)));
  S.conversationPanel=draft;
  try{return railConversation({includeHeader:false,pipelineDock:s});}finally{S.conversationPanel=original;}
 }
 async function newDiscussion(){
  const s=current();
  if(!s?.data||recoveryBlocked(s)||s.creatingDiscussion||s.dockSwitching)return;
  const currentVisit=navigationTicket(),config=defaultChatConfig(null,'pipeline:'+referenceKey(s.reference));
  s.discussionId??=crypto.randomUUID();
  s.creatingDiscussion=true;render();
  try{
   const {session}=await request('conversation',{reference:s.reference,discussion_id:s.discussionId,
    runtime:{channel_id:config.channel_id,model:config.model,reasoning_effort:config.reasoning_effort}});
   if(!matches(s)||!currentVisit())return;
   if(!session?.public_id||session.storage_scope!=='device'||session.context?.source_pipeline_discussion!==s.discussionId||
      referenceKey(session.context.source_pipeline_workspace)!==referenceKey(s.reference)||session.owner_path!=='/pipelines/'+s.routeEntry.page_id)throw Error();
   const {messages,...summary}=session;
   s.data.discussions=[summary,...(s.data.discussions||[]).filter(row=>row.id!==session.id)].slice(0,19);
   delete s.discussionId;
   // The placeholder ends here; the switch paints the new conversation itself.
   s.creatingDiscussion=false;
   return await switchDockConversation(s,summary,{session,reveal:true});
  }catch(error){
   if(matches(s)&&currentVisit())toast(error.message||'无法打开团队讨论，请重试。','err',error.message?undefined:'pipelineBoard.discussionFailed');
  }finally{
   s.creatingDiscussion=false;if(matches(s))render();
  }
 }
 function sessionMenu(event){
  event.stopPropagation();
  const s=current(),panel=dockPanel(s);
  if(!panel||recoveryBlocked(s))return;
  const ownerPath='/pipelines/'+s.routeEntry.page_id,identity=referenceKey(s.reference);
  const belongs=row=>row.storage_scope==='device'&&row.kind==='general'&&
   (!row.owner_path||row.owner_path===ownerPath)&&referenceKey(row.context?.source_pipeline_workspace)===identity;
  const listed=S.chats.filter(belongs),byId=new Map(listed.map(row=>[String(row.id),row]));
  const discussions=new Map((s.data.discussions||[]).map(row=>[String(row.id),{...row,...byId.get(String(row.id))}]));
  for(const row of listed)if(row.context.source_pipeline_discussion)discussions.set(String(row.id),row);
  const board=byId.get(String(s.workPanel.id))||s.workPanel;
  const isCurrent=()=>matches(s)&&dockPanel(s)===panel&&!recoveryBlocked(s);
  openConversationSessionMenu(event.currentTarget,{
   rows:[board,...discussions.values()],selectedId:panel.id,isCurrent,
   titleFor:row=>RunTeamsEmployeeDirectory.sessionTitle(row,panel,row===board&&row.title_source==='system'?row.title:s.data.name),
   select:(row,selected)=>{
    if(s.creatingDiscussion||s.dockSwitching)return;
    if(selected)setMessagesCollapsed(s,false);
    else void switchDockConversation(s,row,{reveal:true});
   },
   create:()=>void newDiscussion(),creating:s.creatingDiscussion||s.dockSwitching
  });
 }
 function header(){
  const s=current();if(!s)return '';
  if(s.loading)return RunTeamsSkeletons.workspaceHeader({pipeline:true});
  const name=s.data?.name||s.name||'团队',disabled=s.loading||recoveryBlocked(s)||!s.data;
  const canRename=!disabled&&s.data.ui.mode==='creator'&&s.reference.schema==='runteams.local-pipeline-reference/1';
  const titleAttributes=`${s.data?.name||s.name?'':' data-app-i18n="pipelineBoard.pipeline"'}${canRename?` role="button" tabindex="0" data-pipeline-rename data-app-i18n-aria-label="pipelineBoard.rename" data-app-i18n-vars="${esc(JSON.stringify({name}))}"`+' aria-label="'+esc(name)+'，编辑团队名称" onclick="RunTeamsSourcePipelines.editName(event)" onkeydown="RunTeamsSourcePipelines.editName(event)"':''}`;
  const icon=`<span class="conversation-panel-context-icon bot">${pipelineIcon(s)}</span>`;
  const sessions=disabled?'':conversationEmployeeSessionControl(dockPanel(s));
  const heading=RunTeamsShell.workspaceHeading(name,titleAttributes,sessions+statusMarkup(s)+boardRefreshStatus(s),canRename);
  const models=s.data?.pipeline?.positions.some(row=>row.kind==='employee')?RunTeamsShell.headerAction({
   label:'员工模型',labelKey:'pipelineRuntime.roles',icon:ICON('sliders'),action:'RunTeamsSourcePipelinePanels.roleModels()',
   className:'pipeline-models-trigger',disabled
  }):'';
  const controls=`<div class="conversation-panel-controls">${recoveryStatus(s)}${window.RunTeamsUsageGuide?.trigger(s)||''}${models}${runtimeAction(s,disabled)}${RunTeamsAssetOverview.trigger(disabled)}</div>`;
  return RunTeamsShell.pageHeader(icon+heading,controls,true);
 }
 function headerWarning({busy,description,title,titleKey,label,labelKey,detail='',action,className=''}){
  return `<span class="source-pipeline-recovery${className?' '+className:''}" onpointerleave="delete this.dataset.dismissed">
   <button type="button" class="source-pipeline-recovery-trigger" aria-label="${esc(label)}" data-app-i18n-aria-label="${labelKey}" aria-describedby="${description}" ${busy?'aria-busy="true" aria-disabled="true"':''}
    onkeydown="if(event.key==='Escape')this.parentElement.dataset.dismissed='true'" onblur="delete this.parentElement.dataset.dismissed" onclick="${action}">${busy?'<span class="pipeline-run-spinner" aria-hidden="true"></span>':ICON('alert')}</button>
   <span id="${description}" class="source-pipeline-recovery-tooltip" role="tooltip">
    <strong data-app-i18n="${titleKey}">${esc(title)}</strong>${detail}
   </span>
  </span>`;
 }
 function recoveryStatus(s){
  if(!s.data||!recoveryBlocked(s))return '';
  const busy=s.recovering||s.retryingRecovery;
  return headerWarning({busy,description:'pipeline-recovery-description',
   title:busy?'正在读取操作记录':s.error,titleKey:busy?'pipelineBoard.recoveryReading':s.errorKey,
   label:busy?'正在读取操作记录':'重试',labelKey:busy?'pipelineBoard.recoveryReading':'pipelineBoard.retryRecovery',
   detail:'<span data-app-i18n="pipelineBoard.recoveryReadHint">仍可查看任务和成果。</span>'+
    (busy?'':'<span data-app-i18n="pipelineBoard.recoveryRetryHint">点击图标重试。</span>'),
   action:'RunTeamsSourcePipelines.retryRecovery()'});
 }
 function boardRefreshStatus(s){
  if(!s.data||!s.error||recoveryBlocked(s))return '';
  const busy=s.refreshReading;
  return headerWarning({busy,description:'pipeline-refresh-description',className:'source-pipeline-refresh',
   title:busy?'正在读取团队':'无法更新进度',titleKey:busy?'pipelineBoard.loading':'pipelineBoard.refreshFailed',
   label:busy?'正在读取团队':'重试看板刷新',labelKey:busy?'pipelineBoard.loading':'pipelineBoard.retryProgress',
   action:'RunTeamsSourcePipelines.retryBoard()'});
 }
 async function retryBoard(){
  const s=current();
  if(!s?.error||recoveryBlocked(s)||s.refreshReading)return;
  return refresh();
 }
 function workspaceFeedback(s){
  if(!s?.data)return '';
  let runtime='';
  if(!s.controlBusy&&(s.controlPending||s.controlError)){
   runtime=`<div class="source-pipeline-runtime-message">${operationError(s.controlError||{key:'controlUnconfirmed'})}</div>`;
   if(s.controlPending)runtime+=`<button type="button" class="btn" data-pipeline-runtime-recovery ${s.errorKey?'disabled':''} onclick="RunTeamsSourcePipelines.retryControl()" data-app-i18n="pipelineBoard.retryControl">重试</button>`;
  }
  return runtime?`<div class="source-pipeline-workspace-feedback"><div class="source-pipeline-runtime-feedback">${runtime}</div></div>`:'';
 }
 function board(){
  const s=current();if(!s)return '';
  if(s.loading)return RunTeamsSkeletons.pipelineBoard();
  if(!s.data&&s.errorKey==='pipelineBoard.missingPipeline')return `<main class="home-workspace">${RunTeamsEmptyStates.markup('missingAsset',{title:s.error,titleKey:s.errorKey})}</main>`;
  if(!s.data)return `<main class="home-workspace">${RunTeamsLoadFailure.markup({variant:'page',title:s.errorKey?s.error:"无法读取团队",titleKey:s.errorKey||'pipelineBoard.readFailed',labelKey:'employeeHistory.retry',busyLabelKey:'pipelineBoard.loading',error:s.error,retry:'applyAppRoute()'})}</main>`;
  captureComposer(s);
  const columns=RunTeamsSourcePipelinePanels.columns(s);
  const allColumns=RunTeamsSourcePipelinePanels.columns(s,true);
  const locked=recoveryBlocked(s);
  const checkColumn=!locked&&s.pending&&(columns.find(column=>column.key===s.pending.start_column_key)||columns[0]);
  const cards=boardWorkflows(s,boardStatusRows(s)).map(row=>({...row,task:{title:row.title,payload_json:{objective:row.objective}},pipeline_reference:s.reference}));
  const html=columns.map(column=>{
   const items=cards.filter(row=>row.cursor_key===column.key);
   const accepts=['employee','approval'].includes(column.kind),canCheck=column===checkColumn;
   const selected=S.sel?.type==='source-pipeline'&&S.sel.id==='position'&&S.sel.positionKey===column.key,deferred=s.composerDrafts?.[column.key];
   const key=esc(column.key),name=esc(column.name);
   const missingTarget=Object.hasOwn(s.data.missing_route_targets||{},column.key);
   const warning=missingTarget?
    `<span class="pipeline-upstream-warning" role="img" aria-label="下游目标已删除" title="请在工作下游中重新选择目标。" data-app-i18n-aria-label="pipelineBoard.missingTarget" data-app-i18n-title="pipelineBoard.missingTargetHint">${ICON('alert')}</span>`:
    s.data.upstream_issues&&Object.hasOwn(s.data.upstream_issues,column.key)
    ? `<span class="pipeline-upstream-warning" role="img" aria-label="缺少上游岗位" title="请在上游岗位的「工作下游」中选中此岗位。" data-app-i18n-aria-label="pipelineBoard.upstreamMissing" data-app-i18n-title="pipelineBoard.upstreamHint">${ICON('alert')}</span>` : '';
   const more=locked?'':`<button type="button" class="column-more" data-menu-trigger="quiet" aria-haspopup="menu" aria-expanded="false" title="更多列操作" aria-label="${name}的更多操作" data-app-i18n-title="pipelineBoard.columnActions" data-app-i18n-aria-label="pipelineBoard.columnActionsFor" data-app-i18n-vars="${esc(JSON.stringify({name:column.name}))}" data-position="${key}" onclick="RunTeamsSourcePipelinePanels.columnMenu(event,this.dataset.position)">${ICON('more')}</button>`;
   const check=canCheck?`<button type="button" class="addcard core-add-task" data-position="${key}" onclick="RunTeamsSourcePipelines.compose(this.dataset.position)">${ICON('check')}<span data-app-i18n="pipelineBoard.unsentTask">有任务未提交成功</span></button>`:'';
   const draft=!locked&&s.composer?.position===column.key?composeCard(s,column):
    !locked&&deferred&&(deferred.autoStartAt||deferred.submitError||deferred.error)?queuedComposeCard(s,column,deferred):check;
   const emptyRole=accepts&&!items.length&&!draft?
    `<p class="source-pipeline-column-empty" data-app-i18n="pipelineBoard.emptyRole">暂无任务</p>`:'';
   return `<div class="col ${accepts?'column-job':'column-status core-state-column'} column-color-${esc(column.tone)} core-pipeline-column${selected?' sel':''}"><div class="col-surface" data-position="${key}" onclick="RunTeamsSourcePipelinePanels.columnClick(event,this.dataset.position)"><div class="chd k-${esc(column.kind)}" data-position="${key}" oncontextmenu="RunTeamsSourcePipelinePanels.columnMenu(event,this.dataset.position)"><button type="button" class="column-worker-title" data-position="${key}" onclick="RunTeamsSourcePipelinePanels.position(this.dataset.position)" ${locked?'disabled':''}>${RunTeamsSourcePipelinePanels.columnAvatar(column)}<span class="t">${name}</span>${warning}</button><div class="column-actions">${more}</div></div><div class="lane" data-node-id="${key}">${items.map(row=>coreWorkflowCard(row,row.phase||RunTeamsSourcePipelinePanels.flowPhase(s,row.id))).join('')}${draft}${emptyRole}</div></div></div>`;
  }).join('');
  const addStage=!locked&&s.data.ui.mode==='creator'?'<div class="col"><button type="button" class="draft-column-trigger source-pipeline-add-stage" aria-haspopup="dialog" aria-expanded="false" onclick="RunTeamsSourcePipelinePanels.addStageMenu(this)" '+(s.error?'disabled':'')+'>'+ICON('plus')+'<span class="t" data-app-i18n="pipelineBoard.newStage">添加环节</span></button></div>':'';
  const visibleColumns=new Set(columns.map(column=>column.key));
  const showGroups=!locked&&columns.length<allColumns.length&&
   (!columns.length||!s.error&&!s.pending&&!cards.some(card=>visibleColumns.has(card.cursor_key)));
  const groups=showGroups?'<div class="source-pipeline-group-tools"><button type="button" class="btn ghost source-pipeline-add-role" onclick="RunTeamsSourcePipelinePanels.columnMenu(event)" data-app-i18n="pipelineEditor.editGroup">编辑分组</button></div>':'';
  return `<main class="home-workspace source-pipeline-workspace" aria-label="团队工作区" data-app-i18n-aria-label="pipelineBoard.workspace">${groups}<section class="board core-pipeline-board" aria-label="任务看板" data-app-i18n-aria-label="pipelineBoard.taskBoard"><div class="cols">${html}${addStage}</div></section></main>`;
 }
 function dockPanel(s=current()){
  const panel=S.conversationPanel;
  return s?.workPanel&&panel&&!panel.loading&&!panel.error&&String(s.dockChatId||s.workPanel.id)===String(panel.id)?panel:null;
 }
 function quickQuestionChips(s){
  const panel=dockPanel(s);
  return RunTeamsAssetOverview.exampleChips(s.data.pipeline?.quick_questions||[],{
   action:'RunTeamsSourcePipelines.insertQuickQuestion(this)',disabled:!panel||panel.busy||panel.stopping||recoveryBlocked(s)
  });
 }
 function insertQuickQuestion(button){
  const s=current(),panel=dockPanel(s);
  if(!panel||panel.busy||panel.stopping||recoveryBlocked(s))return;
  const {title,prompt}=JSON.parse(button.dataset.workExample);
  const question=s.data.pipeline?.quick_questions?.find(item=>item.title===title&&item.prompt===prompt);
  if(question)conversationPanelStarter(conversationWorkExampleText(question).prompt);
 }
 function dockSessionKey(s){return 'runteams.pipeline-dock-chat.v1:'+s.storageScope+':'+referenceKey(s.reference);}
 async function switchDockConversation(s,row,{session,focus=true,repaint=true,reveal=false}={}){
  if(!matches(s)||s.dockSwitching||recoveryBlocked(s))return null;
  const currentVisit=navigationTicket();
  s.dockSwitching=true;
  try{
   const detail=session||await readConversationSession(row.id);
   if(!matches(s)||!currentVisit())return null;
   if(String(detail?.id)!==String(row.id)||detail.error||detail.kind!=='general'||detail.storage_scope!=='device'||detail.owner_path!=='/pipelines/'+s.routeEntry.page_id||
      referenceKey(detail.context?.source_pipeline_workspace)!==referenceKey(s.reference))throw Error();
   deviceChatRemember(detail);
   captureConversationReadingPosition();
   const panel=await loadConversationPanelSession(detail.id,{embedded:s,session:detail,railHosted:true,focus:false,expand:false,render:false,restoreWorkspace:false,refresh:!!cachedConversationPanel(detail.id)?.error});
   if(!matches(s)||!currentVisit()||!panel||panel.error)return null;
   s.dockChatId=detail.context.source_pipeline_discussion?detail.id:null;
   try{
    if(s.dockChatId)sessionStorage.setItem(dockSessionKey(s),String(s.dockChatId));
    else sessionStorage.removeItem(dockSessionKey(s));
   }catch{}
   if(reveal)s.messagesCollapsed=false;
   if(repaint){
    if(s.dockChatId)leaveDockChatRoute(s);
    render();
    if(!s.messagesCollapsed)restoreConversationReadingPosition(panel);
   }
   if(focus)document.getElementById('conversation_box')?.focus({preventScroll:true});
   return panel;
  }catch{
   if(repaint&&matches(s)&&currentVisit())toast('无法打开团队对话。请重试。','err','pipelineBoard.conversationFailed');
   return null;
  }finally{s.dockSwitching=false;}
 }
 async function prepareDock(s){
  if(recoveryBlocked(s))return null;
  if(dockPanel(s))return dockPanel(s);
  if(s.dockRequest)return s.dockRequest;
  s.dockError=false;
  s.dockRequest=(async()=>{
   try{
    const config=defaultChatConfig(null,'pipeline:'+referenceKey(s.reference));
    let detail=s.requestedChat;
    if(!detail&&s.data.board_chat){
     const known=s.data.board_chat;
     // A later retry can reopen the workspace chat if it was removed since the board read.
     delete s.data.board_chat;
     deviceChatRemember(known);
     detail=await readConversationSession(known.id);
     if(!matches(s))return null;
     if(detail?.id!==known.id||detail.storage_scope!=='device'||referenceKey(detail.context?.source_pipeline_workspace)!==referenceKey(s.reference)||detail.context.source_pipeline_discussion)throw Error();
    }
    const session=detail||(await request('conversation',{reference:s.reference,runtime:{channel_id:config.channel_id,model:config.model,reasoning_effort:config.reasoning_effort}})).session;
    if(!matches(s))return null;
    deviceChatRemember(session);
    const {messages,...summary}=session;
    s.workPanel=summary;
    S.chats=[summary,...S.chats.filter(chat=>String(chat.id)!==String(session.id))];
    // Load through the shared chat reader so paging and active turns work in the dock.
    const panel=await loadConversationPanelSession(session.id,{embedded:s,session:detail,railHosted:true,focus:false,expand:false,render:false,restoreWorkspace:false,refresh:!!cachedConversationPanel(session.id)?.error});
    if(!matches(s))return null;
    if(!panel||panel.error)throw Error();
    const linked=!!s.requestedChat;
    delete s.requestedChat;
    if(linked)return panel;
    let saved;
    try{saved=sessionStorage.getItem(dockSessionKey(s));}catch{}
    const discussion=(s.data.discussions||[]).find(row=>String(row.id)===saved);
    return discussion&&await switchDockConversation(s,discussion,{focus:false,repaint:false})||panel;
   }catch{
    if(matches(s))s.dockError=true;
    return null;
   }finally{
    delete s.dockRequest;
    if(matches(s)){
     render();
     const panel=dockPanel(s);
     if(panel&&!s.messagesCollapsed)restoreConversationReadingPosition(panel);
    }
   }
  })();
  return s.dockRequest;
 }
 function animateComposer(s){
  if(!s?.data)return;
  const duration=220,now=performance.now();
  if(s.composerEnteredAt!=null&&now-s.composerEnteredAt>=duration)return;
  const input=document.querySelector('.pipeline-chat-dock .rail-assistant-input');
  if(!input||input.dataset.entered)return;
  s.composerEnteredAt??=now;
  input.dataset.entered='true';
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  // Hydration can replace the loading frame. Continue from the first paint.
  input.animate([{opacity:0,transform:'translateY(6px)'},{opacity:1,transform:'none'}],
   {duration,delay:s.composerEnteredAt-now,easing:'cubic-bezier(.2,.75,.25,1)'});
 }
 function messageToggleCopy(expanded){
  return expanded?['pipelineBoard.collapseMessages','收起消息']:['pipelineBoard.expandMessages','展开消息'];
 }
 function messageToggle(s){
  const expanded=!s.messagesCollapsed;
  const [key,label]=messageToggleCopy(expanded);
  return `<button type="button" class="pipeline-messages-toggle" aria-expanded="${expanded}" aria-controls="conversation_scroll" aria-label="${label}" title="${label}" data-app-i18n-aria-label="${key}" data-app-i18n-title="${key}" onclick="RunTeamsSourcePipelines.toggleMessages()">${ICON('chev')}</button>`;
 }
 function leaveDockChatRoute(s){
  const route=parseAppRoute(),path='/pipelines/'+s.routeEntry.page_id;
  if(route.kind==='chat'&&route.ownerPath===path)setAppUrl(path+location.search+location.hash,true);
 }
 function setMessagesCollapsed(s,collapsed){
  const panel=dockPanel(s);
  if(!panel||s.messagesCollapsed===collapsed)return;
  if(collapsed)captureConversationReadingPosition();
  s.messagesCollapsed=collapsed;
  const dock=document.querySelector('.pipeline-chat-dock'),button=dock?.querySelector('.pipeline-messages-toggle');
  if(button){
   const [key]=messageToggleCopy(!collapsed);
   button.setAttribute('aria-expanded',String(!collapsed));
   button.dataset.appI18nAriaLabel=key;
   button.dataset.appI18nTitle=key;
   RunTeamsLocale.apply(button);
   dock.querySelector('.conversation-scroll-shell').inert=collapsed;
  }
  if(collapsed)leaveDockChatRoute(s);
  else restoreConversationReadingPosition(panel);
  refreshRailChatActivity();
 }
 function toggleMessages(){
  const s=current();
  if(s)setMessagesCollapsed(s,!s.messagesCollapsed);
 }
 function revealOnSend(panel){
  const s=current();
  if(panel&&s&&dockPanel(s)===panel)setMessagesCollapsed(s,false);
 }
 function workspace(){
  const s=current();
  const panel=dockPanel(s);
  let dock='';
  if(s?.data&&!s.loading&&(panel||s.dockError||s.creatingDiscussion)){
   // A new discussion appears the moment it is asked for; the saved record follows.
   const input=s.creatingDiscussion?newDiscussionMarkup(s):panel?railConversation({includeHeader:false,pipelineDock:s}):`<section class="rail-assistant conversation-main"><div class="rail-assistant-input">${RunTeamsLoadFailure.markup({variant:'section',title:'无法打开团队对话。请重试。',titleKey:'pipelineBoard.conversationFailed',labelKey:'employeeHistory.retry',retry:'RunTeamsSourcePipelines.conversation()'})}</div></section>`;
   dock=`<div class="pipeline-chat-dock" data-session="${esc(String(s.creatingDiscussion?'':panel?.id||''))}">${input}</div>`;
  }
  return `${workspaceFeedback(s)}<div class="source-pipeline-layers"><div class="source-pipeline-board-layer">${board()}</div>${dock}</div>`;
 }
 async function conversation(_fromBoard=false,{draft='',signingWorkflowId=null}={}){
  const s=current(),selection=S.sel;
  if(!s?.data)return;
  let panel=await prepareDock(s);
  if(!matches(s)||!panel||draft&&selection!==S.sel)return;
  if(draft){
   if(s.dockChatId){
    panel=await switchDockConversation(s,s.workPanel,{focus:false});
    if(!matches(s)||!panel||selection!==S.sel)return;
   }
  }
  if(signingWorkflowId){
   try{await request('conversation',{reference:s.reference,runtime:{channel_id:panel.channel_id,model:panel.model,reasoning_effort:panel.reasoning_effort},signing_workflow_id:signingWorkflowId});}
   catch{if(matches(s))toast('无法打开团队对话。请重试。','err','pipelineBoard.conversationFailed');return;}
   if(!matches(s)||selection!==S.sel)return;
  }
  if(draft)setMessagesCollapsed(s,false);
  if(draft&&!String(panel.input||'').includes(draft)){
   setConversationDraftValue('panel',[String(panel.input||'').trimEnd(),draft].filter(Boolean).join('\n\n'));render();
  }
  document.getElementById('conversation_box')?.focus({preventScroll:true});
  return true;
 }
 async function boot(accountRead,measurement){
  try{
   await accountRead;if(S.accountSessionError||!RunTeamsHost.session.ready(S))throw Error(S.accountSessionError||'请先登录。');
   S.deviceSessionActor=String(RunTeamsHost.session.actor(S));S.workspaceWindows=loadWorkspaceWindows();S.conversationPanelDrafts=loadConversationPanelDrafts();
   S.booting=false;S.bootError=null;S.workspaceStartup=null;restoreModelCatalogDisplay();
   if(RunTeamsRoutes.preview(location.href).kind==='source-pipeline'){
    const target=new URL(location.href),underlying=accountSettingsBaseUrl();
    for(const name of underlying.searchParams.keys())if(!['results','delivery'].includes(name))target.searchParams.delete(name);
    await setAppUrl(target.pathname+target.search+target.hash,true);
   }
   const kind=RunTeamsRoutes.preview(location.href).kind,board=kind==='source-pipeline',token=scope();
   const visibleEmployees=board&&!S.railCollapsed&&S.railNavTab==='bots';
   const routeRead=applyAppRoute({initial:true});
   if(visibleEmployees)void refreshCoreTeam({localFirst:true}).catch(()=>{});
   const syncPipelineRuntime=()=>{
    if(token!==scope()||S.booting)return;
    if(!initializeNewConversationModel(S.conversationPanel)&&normalizeConversationModelConfig(S.conversationPanel)&&S.conversationPanel?.id&&!S.conversationPanel.runtimeSaving&&!S.conversationPanel.runtimeUnconfirmed)void persistConversationPanelConfig().catch(()=>{});
    if(S.modelCatalogReady&&!S._modelCatalogPendingIds?.size&&S.settingsPreferencesState==='ready')saveModelCatalogSnapshot(S.modelCatalog);
    render();
   };
   const runtimeReads=Promise.allSettled([accountSettingsReadPreferences().then(syncPipelineRuntime),modelChannelData().configuration(true,{progressive:true,onCatalog:syncPipelineRuntime})]);
   await routeRead;
   if(token!==scope())return;
   void runtimeReads.then(results=>{
    if(token!==scope())return;const reply=results[1].status==='fulfilled'?results[1].value:null;
    if(reply&&!reply.error){S.channels=reply.channels||[];S.providerCatalog=reply.providers||[];if(reply.catalog?.channels){S.modelCatalog=reply.catalog.channels;S.modelCatalogReady=true;}}
    syncPipelineRuntime();
   });
   void refreshDeviceDirectory({readPriority:'background'}).catch(()=>{});
   // The device directory owns chats. A direct board read still needs sidebar rows.
   void refreshWorkspaceNavigation({chats:false,employees:!visibleEmployees&&(kind!=='employee-work'||!S.coreTeamLoaded),pipelines:!board||!catalogState().ready,readPriority:'background'}).catch(()=>{});
   RunTeamsRequests.finishPage(measurement,'settled');
  }catch(error){S.booting=true;S.bootError=error;renderBootShell(S.bootRoute,error);}
 }
 function select(kind,extra={}){selectDetailWorkspace({type:'source-pipeline',id:kind,...extra});render();}
 function warnRoutingIssues(data){
  const missing=Object.values(data.missing_route_targets||{}).join('、');
  if(missing){
   toast('请重新设置这些岗位的工作下游：'+missing+'。','err','pipelineBoard.resetDownstream',{names:missing});
   return true;
  }
  const names=Object.values(data.upstream_issues||{}).join('、');
  if(!names)return false;
  toast('请先给这些岗位连接上游：'+names+'。','err','pipelineBoard.connectBeforeRun',{names});
  return true;
 }
 async function control(action){
  const s=taskWorkspace();if(!s?.data||recoveryBlocked(s)||s.controlBusy)return;
  const active=()=>ownsTask(s);
  if(s.embeddedTask&&!s.controlPending){
   s.controlPending=loadControl(s);
   if(recoveryBlocked(s)||s.controlPending&&s.controlPending.action!==action){render();return;}
  }
  if(action!=='pause'&&!s.controlPending&&warnRoutingIssues(s.data))return;
  // Preserve the exact command until its receipt is known. Update never starts.
  const previous=s.controlPending,focus=document.activeElement?.matches?.('.source-pipeline-runtime-action,[data-pipeline-runtime-recovery]');
  s.controlPending||={operation_id:crypto.randomUUID(),reference:s.reference,action,expected_revision:s.data.runtime.revision,...(action==='update'?{source_revision:s.data.source_revision}:{})};
  const command=s.controlPending;try{RunTeamsWorkState.setItem(controlKey(s),JSON.stringify(command));}catch(error){s.controlError={key:'controlNotSent',detail:error.message};s.controlPending=previous;render();return;}
  const retrying=!!previous;
  if(!retrying)s.controlLabelKey=runtimeLabelKey(s.data);
  s.controlBusy='submitting';render();
  try{
   if(RunTeamsWorkState.pending)await RunTeamsWorkState.flush(controlKey(s));
   const result=await deliver('control','control-operation',command,retrying);
   if(!active())return;
   if(result?.operation_id!==command.operation_id)throw Error('Invalid pipeline action receipt');
   if(result.status!=='committed'||result.receipt?.action!==command.action)throw Error('Unconfirmed pipeline action');
   RunTeamsWorkState.removeItem(controlKey(s));s.controlPending=null;s.controlError='';
   if(['start','pause'].includes(command.action)&&result.state){
    s.data.runtime=result.state;delete s.controlLabelKey;render();
   }
   if(command.action==='start'&&S.sel?.type==='source-pipeline'&&S.sel.id==='work'&&ownsTask(s)){
    void refreshOpenWork(s,S.sel,{force:true});
   }
   await refresh({afterEdit:true});
  }catch(error){
   if(active()){
    const lost=error.code==='operation_unknown'||!error.confirmedReply;
    if(!lost){RunTeamsWorkState.removeItem(controlKey(s));s.controlPending=null;await refresh();}
    s.controlError={key:lost?'controlUnconfirmed':'controlFailed',detail:lost&&(error.cause||!error.confirmedReply&&!error.code)?'':error.message};
   }
  }
  finally{
   s.controlBusy=false;
   if(s.data.runtime.status!=='pausing')delete s.controlLabelKey;
   if(active()){
    render();
    if(focus&&document.activeElement===document.body){
     const target=document.querySelector('[data-pipeline-runtime-recovery]:not(:disabled),.source-pipeline-runtime-action:not(:disabled)');
     target?.focus({preventScroll:true});
    }
   }
  }
 }
 async function retryControl(){const s=taskWorkspace();if(!s?.controlPending||s.controlBusy)return;return control(s.controlPending.action);}
 const controlKey=s=>'runteams.pipeline-control:'+s.storageScope+':'+referenceKey(s.reference);
 const pendingKey=s=>'runteams.pipeline-admission:'+s.storageScope+':'+referenceKey(s.reference);
 function readPendingCommand(s,key,valid,errorKey,fallback){
  try{
   const raw=RunTeamsWorkState.getItem(key);
   if(raw===null)return null;
   const command=JSON.parse(raw);
   if(typeof command?.operation_id==='string'&&command.operation_id&&referenceKey(command.reference)===referenceKey(s.reference)&&valid(command))return command;
  }catch{}
  s.error=fallback;s.errorKey=errorKey;
  return null;
 }
 function loadControl(s){
  return readPendingCommand(s,controlKey(s),command=>['start','pause','update'].includes(command.action),'pipelineBoard.controlRecoveryFailed','无法读取上次的团队操作。');
 }
 function loadPending(s){
  return readPendingCommand(s,pendingKey(s),command=>typeof command.start_column_key==='string'&&!!command.start_column_key&&command.payload?.schema==='runteams.task-input/v2','pipelineBoard.taskRecoveryFailed','无法读取上次提交的任务。');
 }
 function composeDraft(form){
  const s=current(),c=s?.composer;if(!c||s.pendingComposer===c||form?.dataset.position!==c.position)return;
  c.title=form.querySelector('[name="title"]')?.value||'';
  c.controls=[...form.querySelectorAll('input,textarea,select')].map(node=>({id:node.id,value:node.value,checked:node.checked}));
 }
 function cardState(s,id){
  const key='runteams.pipeline-card:'+s.storageScope+':'+referenceKey(s.reference)+':'+id;
  s.cardStates??={};if(!s.cardStates[id]){try{s.cardStates[id]={...JSON.parse(RunTeamsWorkState.getItem(key)||'{}'),key,busy:false,unknown:true};}catch{s.cardStates[id]={key,readFailed:true,error:'任务操作记录暂时无法读取。'};}}
  return s.cardStates[id];
 }
 function cardErrorText({error,errorKey,errorVars}){
  return errorKey?RunTeamsLocale.t(errorKey,errorVars,error):error;
 }
 function cardFeedback(row){
  const s=current();if(!s||recoveryBlocked(s)||referenceKey(row.pipeline_reference)!==referenceKey(s.reference))return '';
  const f=cardState(s,row.id);
  if(f.readFailed)return RunTeamsLoadFailure.markup({variant:'section',compact:true,className:'task-card-feedback',
   title:'任务操作记录暂时无法读取。',titleKey:'pipelineBoard.cardReadFailed'});
  return f.error&&!f.pending?`<div class="task-card-feedback" role="status">${esc(cardErrorText(f))}</div>`:'';
 }
 function taskCardControl(work){
  const s=taskWorkspace(),id=Number(work.id);
  const row=s?.data?.workflows?.find(item=>Number(item.id)===id);
  if(!row)return {};
  const f=cardState(s,id);
  const feedback=f.error?`<p class="source-work-muted" role="status">${esc(cardErrorText(f))}</p>`:'';
  if(f.pending){
   const action=f.pending.action;
   if(f.busy&&!f.unknown&&['pause','resume'].includes(action)){
    return {locked:true,phase:action==='pause'?'pausing':'resuming'};
   }
   return {locked:true,pending:true};
  }
  if(f.readFailed||f.busy)return {locked:true,feedback};
  const caps=row.card_actions;
  if(s.data.runtime.status!=='running'||s.controlPending||s.controlBusy||row.state!==work.state||
     !caps||caps.visit!==work.snapshot_json?.pipeline_visit)return {feedback};
  const action=caps.resume?'resume':caps.pause?'pause':'';
  const titleAction=action?{action,command:`RunTeamsSourcePipelines.cardCommand(${id},'${action}')`}:undefined;
  return {feedback,titleAction};
 }
 function cardKeydown(event,id){
  if(event.target!==event.currentTarget||event.isComposing)return;
  if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)cardMenu(event,id);
 }
 function openCardMenu(anchor,items,options){
  const onClose=options.onClose;
  const dismiss=event=>{const menu=document.getElementById('popmenu');if(!menu?.contains(event.target))closePop();};
  openMenu(anchor,items,{...options,onClose:()=>{document.removeEventListener('scroll',dismiss,true);window.removeEventListener('resize',dismiss);onClose?.();}});
  if(!document.getElementById('popmenu'))return;
  document.addEventListener('scroll',dismiss,true);window.addEventListener('resize',dismiss);
 }
 function cardMenuItems(s,row,f){
  const id=Number(row.id),caps=row.card_actions||{},pending=!!(f.pending||f.busy),running=s.data.runtime.status==='running';
  const action=(label,labelKey,icon,enabled,reason,fn)=>({label,labelKey,icon,disabled:pending||!enabled,
   disabledReason:RunTeamsLocale.t('pipelineCard.'+(pending?'pendingAction':reason),{},pending?'上次操作仍在处理。':{
    editUnavailable:'此时无法编辑任务。',startUnavailable:'请打开任务详情，查看可以进行的操作。',
    autoStart:'任务已排队，会自动开始。',alreadyRunning:'任务正在执行。',
    pipelinePaused:'请先让团队继续运行。',trashUnavailable:'任务仍在执行或收尾。'}[reason]),
   fn:()=>{if(!pending&&enabled&&matches(s))fn();}});
  return [
   {label:'查看详情',labelKey:'pipelineCard.details',icon:'doc',fn:()=>openWork(id)},
   action('编辑任务','workflowDetail.editTask','edit',!!caps.edit,'editUnavailable',()=>editCard(null,id)),
   action(caps.resume?'继续任务':'开始任务',caps.resume?'pipelineWork.continueTask':'pipelineCard.start','play',!!caps.resume&&running,!running?'pipelinePaused':row.state==='ready'?'autoStart':row.state==='running'?'alreadyRunning':'startUnavailable',()=>cardCommand(id,'resume')),
   action('移到垃圾箱','workflowDetail.trashTask','trash',!!caps.trash,'trashUnavailable',()=>cardCommand(id,'trash'))
  ];
 }
 function cardMenu(event,id){
  event.preventDefault();event.stopPropagation();const s=current(),row=s?.data?.workflows.find(row=>Number(row.id)===Number(id));if(!row||recoveryBlocked(s))return;
  const anchor=event.currentTarget,card=anchor.closest('.card'),items=cardMenuItems(s,row,cardState(s,id));
  openCardMenu(anchor,items,{variant:'cardContext',align:'right',positionAnchor:card,keyboardReturn:()=>document.querySelector(`.source-pipeline-workspace [data-workflow-id="${Number(id)}"]`),...(event.type==='contextmenu'?{at:{x:event.clientX,y:event.clientY}}:{})});
 }
 const boardCardSelector='.core-workflow-card[data-workflow-id]';
 const movingCards=new Map();
 const overlaps=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
 function captureCardMoves(board){
  const s=current();
  if(!s?.data||!board?.matches('.source-pipeline-workspace .core-pipeline-board'))return;
  const positions=new Map(boardStatusRows(s).map(row=>[String(row.id),row.cursor_key]));
  const reduceMotion=document.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches;
  const viewport=reduceMotion?null:board.getBoundingClientRect();
  const changes=[];
  for(const card of board.querySelectorAll(boardCardSelector)){
   const id=card.dataset.workflowId,lane=card.parentElement,position=lane.dataset.nodeId;
   const destination=positions.get(id),moving=movingCards.get(id);
   if(!destination||destination===position&&!moving)continue;
   const focused=card.contains(document.activeElement);
   if(reduceMotion&&!focused)continue;
   // Another render can replace the destination before the movement finishes.
   const from=viewport&&(moving?.copy||card).getBoundingClientRect(),laneBox=viewport&&lane.getBoundingClientRect();
   changes.push({card,id,position,focused,from,laneTop:laneBox?.top,
    visible:from&&overlaps(from,viewport)&&overlaps(from,moving?viewport:laneBox),moving,
    remaining:destination===position&&moving?moving.duration-(moving.animation.currentTime||0):null});
  }
  if(!changes.length)return;
  return nextBoard=>{
   if(!matches(s)||!nextBoard?.isConnected)return;
   const nextViewport=viewport&&nextBoard.getBoundingClientRect();
   for(const change of changes){
    const {card,id,position,focused,from,moving,remaining}=change;
    const target=nextBoard.querySelector(`${boardCardSelector}[data-workflow-id="${Number(id)}"]`);
    if(target===card)continue;
    moving?.stop();
    if(!target)continue;
    if(focused&&document.activeElement===document.body)target.focus({preventScroll:true});
    if(!from||!target.animate||target.parentElement.dataset.nodeId===position&&!moving)continue;
    const to=target.getBoundingClientRect(),lane=target.parentElement.getBoundingClientRect();
    if(!change.visible&&!(overlaps(to,nextViewport)&&overlaps(to,lane)))continue;
    const distance=Math.hypot(from.left-to.left,from.top-to.top);
    if(distance<1||remaining!==null&&remaining<24)continue;
    moveCard(nextBoard,target,from,to,nextViewport,Math.min(change.laneTop,lane.top),remaining??Math.min(420,260+distance*.15));
   }
  };
 }
 function moveCard(board,target,from,to,viewport,laneTop,duration){
  const host=board.closest('.source-pipeline-board-layer');
  if(!host||!to.width||!to.height)return;
  const bounds=host.getBoundingClientRect(),top=Math.max(viewport.top,laneTop);
  if(top>=viewport.bottom)return;
  // Each lane clips its own contents, so the visual copy moves over the board.
  const layer=document.createElement('div'),copy=target.cloneNode(true);
  layer.className='source-pipeline-card-flight';
  layer.inert=true;layer.setAttribute('aria-hidden','true');
  Object.assign(layer.style,{left:`${viewport.left-bounds.left}px`,top:`${top-bounds.top}px`,width:`${viewport.width}px`,height:`${viewport.bottom-top}px`});
  copy.classList.remove('isnew');
  copy.removeAttribute('data-workflow-id');copy.removeAttribute('tabindex');
  copy.querySelectorAll('[id],[data-work-status-icon]').forEach(node=>{node.removeAttribute('id');node.removeAttribute('data-work-status-icon');});
  const style=getComputedStyle(target);
  Object.assign(copy.style,{left:`${to.left-viewport.left}px`,top:`${to.top-top}px`,width:`${to.width}px`,height:`${to.height}px`,
   backgroundColor:style.backgroundColor,borderColor:style.borderColor,boxShadow:style.boxShadow});
  layer.append(copy);host.append(layer);
  const animation=copy.animate([{transform:`translate(${from.left-to.left}px,${from.top-to.top}px)`},{transform:'none'}],
   {duration,easing:'cubic-bezier(.22,.8,.3,1)',fill:'both'});
  const id=target.dataset.workflowId,lane=target.parentElement;
  const scrollLeft=board.scrollLeft,scrollTop=board.scrollTop,laneScroll=lane.scrollTop;
  const onScroll=()=>{
   if(board.scrollLeft!==scrollLeft||board.scrollTop!==scrollTop||lane.scrollTop!==laneScroll)motion.stop();
  };
  const motion={copy,animation,duration,stop(){
   if(movingCards.get(id)!==motion)return;
   movingCards.delete(id);board.removeEventListener('scroll',onScroll,true);
   target.classList.remove('source-pipeline-card-arriving');layer.remove();animation.cancel();
  }};
  movingCards.set(id,motion);target.classList.add('source-pipeline-card-arriving');
  board.addEventListener('scroll',onScroll,true);
  void animation.finished.then(motion.stop,motion.stop);
 }
 const trashMotionDuration=220;
 // Shared edges tile the original card before the pieces drift apart.
 const cardFragments=[
  ['0 0,23% 0,25% 19%,21% 43%,0 51%','11% 23%',-19,13,-9],
  ['23% 0,47% 0,45% 23%,49% 56%,21% 43%,25% 19%','35% 23%',-13,24,7],
  ['47% 0,73% 0,69% 21%,75% 45%,49% 56%,45% 23%','59% 25%',7,12,-7],
  ['73% 0,100% 0,100% 53%,75% 45%,69% 21%','86% 25%',21,17,9],
  ['0 51%,21% 43%,23% 73%,26% 100%,0 100%','11% 74%',-20,30,-12],
  ['21% 43%,49% 56%,55% 76%,52% 100%,26% 100%,23% 73%','37% 76%',-4,35,-5],
  ['49% 56%,75% 45%,70% 71%,72% 100%,52% 100%,55% 76%','61% 75%',12,33,9],
  ['75% 45%,100% 53%,100% 100%,72% 100%,70% 71%','86% 75%',22,29,12]
 ];
 function trashCardFragments(card,lane){
  const {left,top,width,height,right,bottom}=card.getBoundingClientRect();
  const visible=lane.getBoundingClientRect();
  const board=lane.closest('.core-pipeline-board').getBoundingClientRect();
  if(!width||!height||top<visible.top-1||bottom>visible.bottom+1||right<=board.left||left>=board.right)return null;
  const column=lane.closest('.core-pipeline-column').getBoundingClientRect();
  const snapshot=card.cloneNode(true);
  snapshot.classList.remove('isnew');
  snapshot.removeAttribute('data-workflow-id');
  snapshot.removeAttribute('tabindex');
  snapshot.querySelectorAll('[data-work-status-icon]').forEach(icon=>icon.removeAttribute('data-work-status-icon'));
  const style=getComputedStyle(card);
  snapshot.style.backgroundColor=style.backgroundColor;
  snapshot.style.borderColor=style.borderColor;
  const layer=document.createElement('div');
  layer.className='source-pipeline-card-fragments';
  layer.inert=true;
  layer.setAttribute('aria-hidden','true');
  Object.assign(layer.style,{left:`${left-column.left}px`,top:`${top-column.top}px`,width:`${width}px`,height:`${height}px`});
  return column=>{
   column.append(layer);
   const animations=cardFragments.map(([shape,origin,x,y,rotation])=>{
    const piece=document.createElement('div');
    piece.className='source-pipeline-card-fragment';
    piece.style.clipPath=`polygon(${shape})`;
    piece.style.transformOrigin=origin;
    piece.append(snapshot.cloneNode(true));
    layer.append(piece);
    return piece.animate([
     {transform:'none',opacity:1,easing:'cubic-bezier(.18,.63,.34,1)'},
     {transform:`translate(${x*.72}px,-3px) rotate(${rotation*.55}deg)`,opacity:.96,offset:.36,easing:'ease-in'},
     {transform:`translate(${x}px,${y}px) rotate(${rotation}deg)`,opacity:0}
    ],{duration:trashMotionDuration,fill:'both'}).finished;
   });
   void Promise.allSettled(animations).then(()=>layer.remove());
  };
 }
 function boardCard(id){
  return document.querySelector(`.source-pipeline-workspace ${boardCardSelector}[data-workflow-id="${Number(id)}"]`);
 }
 function removeTrashedCard(s,id,returnFocus){
  const card=matches(s)?boardCard(id):null;
  const lane=card?.parentElement;
  const previous=lane?[...lane.querySelectorAll(boardCardSelector)]:[];
  const index=previous.indexOf(card);
  const animate=lane&&!document.hidden&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const previousHeight=animate?lane.getBoundingClientRect().height:0;
  const originalTops=animate?new Map(previous.slice(index+1).map(node=>[node.dataset.workflowId,node.getBoundingClientRect().top])):null;
  const playFragments=animate?trashCardFragments(card,lane):null;
  s.data.workflows=s.data.workflows.filter(row=>Number(row.id)!==Number(id));
  if(Number(S.sel?.workflowId)===Number(id))resetDetailWorkspace();
  if(!matches(s))return;
  render();
  if(!lane)return;
  const column=document.querySelector(`.source-pipeline-workspace .col-surface[data-position="${CSS.escape(lane.dataset.nodeId)}"]`)?.parentElement;
  if(!column)return;
  const remaining=[...column.querySelectorAll(boardCardSelector)];
  if(returnFocus&&document.activeElement===document.body){
   (remaining[index]||remaining[index-1]||column.querySelector('.column-worker-title'))?.focus({preventScroll:true});
  }
  if(!animate)return;
  const shifts=remaining.filter(node=>originalTops.has(node.dataset.workflowId))
   .map(node=>[node,originalTops.get(node.dataset.workflowId)-node.getBoundingClientRect().top]);
  const nextLane=column.querySelector('.lane');
  const height=nextLane.getBoundingClientRect().height;
  // Keep the sliding cards inside the scroll area while the column contracts.
  if(previousHeight-height>.5){
   const start=`${previousHeight}px`;
   nextLane.animate([{height:start},{height:start,offset:.3,easing:'cubic-bezier(.2,.75,.25,1)'},{height:`${height}px`}],
    {duration:trashMotionDuration});
  }
  for(const [node,distance] of shifts){
   if(Math.abs(distance)<=.5)continue;
   const initial=`translateY(${distance}px)`;
   node.animate([{transform:initial},{transform:initial,offset:.3,easing:'cubic-bezier(.2,.75,.25,1)'},{transform:'none'}],
    {duration:trashMotionDuration});
  }
  column.querySelector('.source-pipeline-column-empty')?.animate([{opacity:0},{opacity:0,offset:.45},{opacity:1}],{duration:trashMotionDuration});
  playFragments?.(column);
 }
 async function cardCommand(id,action,extra={}){
  const s=taskWorkspace(),row=s?.data?.workflows.find(row=>Number(row.id)===Number(id));if(!row||recoveryBlocked(s))return null;
  const f=cardState(s,id);if(f.busy)return null;
  const previous=f.pending;
  if(!f.pending){if(!action||!row.card_actions?.visit)return null;f.pending={operation_id:crypto.randomUUID(),reference:s.reference,workflow_id:Number(id),expected_visit:row.card_actions.visit,action,...extra};f.unknown=false;}
  const command=f.pending;
  const returnFocus=command.action==='trash'&&matches(s)&&boardCard(id)?.contains(document.activeElement);
  try{RunTeamsWorkState.setItem(f.key,JSON.stringify({pending:command,unknown:true}));}catch{f.pending=previous;f.error='无法保存操作记录，请重试。';f.errorKey='pipelineBoard.cardSaveFailed';render();return null;}
  f.busy=true;f.error='';f.errorKey='';render();
  try{
   if(RunTeamsWorkState.pending)await RunTeamsWorkState.flush(f.key);
   const result=await deliver('card','card-operation',command,f.unknown);
   if(!sameScope(s))return null;
   if(result.operation_id!==command.operation_id||result.status!=='committed'||Number(result.workflow?.id)!==Number(id))throw Error('任务回执尚未确认。');
   RunTeamsWorkState.removeItem(f.key);f.pending=null;f.unknown=false;
   const trashed=command.action==='trash'&&!!result.workflow.trashed_at;
   if(trashed&&ownsTask(s))removeTrashedCard(s,id,returnFocus);
   workCommitted(s,id);
   if(ownsTask(s)){
    await refresh({silent:true,afterEdit:trashed});
    if(ownsTask(s)){
     if(S.sel?.id==='work'&&Number(S.sel.workflowId)===Number(id))await refreshOpenWork(s,S.sel,{force:true});
     else if(command.action==='resume'&&['interrupted','needs_human','blocked','needs_approval'].includes(result.workflow.state))await openWork(id);
    }
   }
   return result;
  }catch(error){if(sameScope(s)){if(error.confirmedReply){RunTeamsWorkState.removeItem(f.key);f.pending=null;f.error=error.message;}else f.unknown=true;}return null;}
  finally{f.busy=false;if(ownsTask(s))render();}
 }
 async function recoverPendingCards(s){
  for(const [id,state] of Object.entries(s.cardStates||{})){
   if(!ownsTask(s)||recoveryBlocked(s))return;
   if(state.pending&&!state.busy&&!(state.pending.action==='edit'&&document.getElementById('pipeline_card_title'))){
    await cardCommand(id);
   }
  }
 }
 async function editCard(event,id){
  event?.preventDefault();event?.stopPropagation();const s=current();let row=s?.data?.workflows.find(row=>Number(row.id)===Number(id));if(!row?.card_actions?.edit)return;
  let resume=row.card_actions.pause;
  const visit=row.card_actions.visit;
  if(resume){if(!await cardCommand(id,'pause'))return;if(!matches(s))return;row=s.data.workflows.find(row=>Number(row.id)===Number(id));}
  if(!row?.card_actions?.edit||row.card_actions.visit!==visit)return;
  const title=row.title,host=openDialog({className:'modal-input modal-rename',title:'编辑任务',titleKey:'workflowDetail.editTask',closeOnScrim:false,closeLabelKey:'employeeSettings.closeDialog',body:`<label class="field"><span data-app-i18n="taskEdit.name">任务名称</span><input class="inp" id="pipeline_card_title" maxlength="200" value="${esc(title)}" autocomplete="off"></label><p class="field-error" role="alert" hidden></p>`,footer:'<div class="grow"></div><button type="button" class="btn" data-card-cancel data-app-i18n="employeeSettings.cancel">取消</button><button type="button" class="btn pri" data-card-save data-app-i18n="taskEdit.save">保存</button>'});
  const input=host.querySelector('input'),error=host.querySelector('[role="alert"]'),save=host.querySelector('[data-card-save]');
  let saving=false,expectedTitle=title,canDismiss=!resume;
  const dismiss=()=>{closeModal();document.querySelector(`.source-pipeline-workspace [data-workflow-id="${Number(id)}"]`)?.focus({preventScroll:true});};
  const finish=async cancel=>{
   if(saving||!matches(s)||!cancel&&save.disabled)return;
   if(cancel&&(canDismiss||cardState(s,id).pending)){dismiss();return;}
   const value=cancel?expectedTitle:input.value.trim();if(!value){input.focus();return;}
   saving=true;save.disabled=true;
   const result=await cardCommand(id,'edit',{title:value,expected_title:expectedTitle,expected_visit:visit,resume_after_edit:resume});
   if(result&&host.isConnected)dismiss();
   else if(host.isConnected){
    const f=cardState(s,id);let message=f,editable=true;
    if(!f.pending){
     canDismiss=true;
     if(await refresh({afterEdit:true,silent:true})){
      const latest=s.data.workflows.find(work=>Number(work.id)===Number(id));
      editable=!!latest?.card_actions?.edit&&latest.card_actions.visit===visit;
      if(editable&&latest.title!==expectedTitle){
       expectedTitle=latest.title;
       resume=resume&&latest.state==='paused'&&latest.card_actions.resume;
       message={errorKey:'taskEdit.titleChanged',errorVars:{title:expectedTitle}};
      }
     }
     if(!host.isConnected||!matches(s))return;
     if(cancel){dismiss();toast(cardErrorText(message),'err');return;}
    }
    error.textContent=cardErrorText(message)||'';error.hidden=!error.textContent;input.disabled=!!f.pending;
    if(message.errorKey){
     error.dataset.appI18n=message.errorKey;
     error.dataset.appI18nVars=JSON.stringify(message.errorVars||{});
    }else{
     delete error.dataset.appI18n;
     delete error.dataset.appI18nVars;
     error.removeAttribute('lang');
    }
    RunTeamsLocale.apply(host);
    save.disabled=!editable;saving=false;
   }
  };
  host.querySelector('[data-card-cancel]').onclick=()=>finish(true);host.querySelector('.modal-x').onclick=()=>finish(true);save.onclick=()=>finish(false);
  input.onkeydown=event=>{if(event.key==='Enter'&&!event.isComposing){event.preventDefault();void finish(false);}};
  RunTeamsLocale.apply(host);input.focus();input.select();
 }
 async function restoreCard(item){
  const command=item.restoreCommand??={operation_id:crypto.randomUUID(),reference:item.pipeline_reference,workflow_id:Number(item.id),expected_visit:item.pipeline_visit,action:'restore'};
  const result=await request('card',command);
  if(result.status!=='committed'||result.operation_id!==command.operation_id||Number(result.workflow?.id)!==command.workflow_id)throw Error('任务恢复回执尚未确认。');
  workCommitted({reference:item.pipeline_reference},item.id);return result;
 }
 function draftMenu(event,position){
  event.preventDefault();event.stopPropagation();const s=current(),c=s?.composer?.position===position?s.composer:s?.composerDrafts?.[position];if(!c||s.pendingComposer===c||s.sending)return;
  if(s.composer===c)composeDraft(document.getElementById('source_pipeline_task'));stopComposerTimer(c);c.editing=false;c.menuOpen=true;
  const anchor=event.currentTarget,card=anchor.closest('.card');
  const items=[{label:'编辑标题',labelKey:'pipelineCard.editTitle',icon:'edit',fn:()=>{c.editing=true;void compose(position);}},{label:'取消创建',labelKey:'pipelineCard.cancelCreation',icon:'x',fn:()=>{c.discarded=true;stopComposerTimer(c);if(s.composer===c)cancelCompose();else{delete s.composerDrafts[position];render();}}}];
  openCardMenu(anchor,items,{variant:'cardContext',align:'right',positionAnchor:card,keyboardReturn:()=>document.querySelector(`#source_pipeline_task[data-position="${position}"],.source-pipeline-workspace .card[data-position="${position}"]`),onClose:()=>{c.menuOpen=false;queueMicrotask(()=>{if(!c.discarded&&!c.editing&&sameScope(s))deferComposer(s,c);});},...(event.type==='contextmenu'?{at:{x:event.clientX,y:event.clientY}}:{})});
 }
 function focusComposer(s,c,{initial=false}={}){
  requestAnimationFrame(()=>{
   if(!matches(s)||s.composer!==c)return;
   const form=document.getElementById('source_pipeline_task');if(!form||form.dataset.position!==c.position)return;
   if(s.pendingComposer!==c&&c.controls){
    const nodes=[...form.querySelectorAll('input,textarea,select')];
    c.controls.forEach((value,index)=>{const node=nodes[index];if(node&&node.id===value.id){node.value=value.value;if(node.type==='checkbox')node.checked=value.checked;}});
   }
   const saved=c.focus;delete c.focus;
   if(!initial&&!saved)return;
   if(!initial&&document.activeElement!==document.body&&document.activeElement?.isConnected)return;
   const target=initial?form.querySelector(s.pendingComposer===c?'[data-task-submit]':'[name="title"]'):form.querySelectorAll('input,textarea,select,button')[saved.index];
   if(target&&!target.disabled){target.focus({preventScroll:true});if(saved?.start!=null&&target.setSelectionRange)try{target.setSelectionRange(saved.start,saved.end);}catch{}if(initial)target.scrollIntoView({block:'nearest',inline:'nearest'});}
  });
 }
 function captureComposer(s){
  const c=s.composer,active=document.activeElement,form=active?.closest?.('#source_pipeline_task');
  if(!c)return;
  if(form?.dataset.position===c.position){composeDraft(form);c.focus={index:[...form.querySelectorAll('input,textarea,select,button')].indexOf(active),start:active.selectionStart,end:active.selectionEnd};}
  focusComposer(s,c);
 }
 function cancelCompose(){
  const s=current();if(!s?.composer||s.sending)return;
  const c=s.composer;stopComposerTimer(c);composeDraft(document.getElementById('source_pipeline_task'));
  if(!s.pending&&s.composerDrafts)delete s.composerDrafts[c.position];
  delete c.focus;s.composer=null;if(!s.pending)s.submitError='';render();
  requestAnimationFrame(()=>{
   if(!matches(s)||s.composer)return;
   const position=CSS.escape(c.position);
   const target=document.querySelector(`.core-pipeline-board .core-add-task[data-position="${position}"]`)||
    document.querySelector(`.core-pipeline-board .column-more[data-position="${position}"]`);
   target?.focus({preventScroll:true});
  });
 }
 const taskStartDelay=5000;
 function stopComposerTimer(c){if(!c)return;clearTimeout(c.startTimer);delete c.startTimer;delete c.autoStartAt;}
 function composerFocusin(event){
  const s=current(),c=s?.composer;if(!c||s.pendingComposer===c)return;
  if(event?.target&&!event.target.matches('input,textarea,select'))return;
  stopComposerTimer(c);c.editing=true;
  const status=document.querySelector('#source_pipeline_task [data-start-pending]');status?.remove();
 }
 function deferComposer(s,c){
  if(!sameScope(s)||!String(c.title||'').trim()||s.pendingComposer===c)return;
  stopComposerTimer(c);c.editing=false;c.autoStartAt=Date.now()+taskStartDelay;
  const fire=()=>{
   delete c.startTimer;
   if(!sameScope(s)||c.editing||!c.autoStartAt||!String(c.title||'').trim())return;
   if(c.error){stopComposerTimer(c);return;}
   if(c.loading||s.sending||s.pending&&s.pendingComposer!==c){c.startTimer=setTimeout(fire,200);return;}
   stopComposerTimer(c);void submit(s,c);
  };
  c.startTimer=setTimeout(fire,taskStartDelay);
 }
 function composerFocusout(event){
  const s=current(),c=s?.composer,root=event.currentTarget;
  if(!c||s.pendingComposer===c||root.contains(event.relatedTarget))return;
  composeDraft(root);
  queueMicrotask(()=>{
   if(!sameScope(s)||s.composer!==c||c.menuOpen||matches(s)&&document.getElementById('source_pipeline_task')!==root||root.contains(document.activeElement))return;
   if(!String(c.title||'').trim()){cancelCompose();return;}
   if(c.needsInput)try{c.parameters=readCoreTaskParameters(root);}catch(error){c.submitError={key:'taskNotSent',detail:error.message};render();return;}
   deferComposer(s,c);if(matches(s))render();
  });
 }
 function composerKeydown(event){
  if(event.isComposing)return;
  if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey){draftMenu(event,event.currentTarget.dataset.position);return;}
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancelCompose();return;}
  if(event.target?.tagName==='TEXTAREA')return;
  if(event.key==='Enter'&&event.target?.tagName==='INPUT'){
   event.preventDefault();const s=current(),c=s?.composer;if(!c)return;
   composeDraft(document.getElementById('source_pipeline_task'));
   if(!String(c.title||'').trim()){cancelCompose();return;}
   if(c.needsInput)try{c.parameters=readCoreTaskParameters(document.getElementById('source_pipeline_task'));}catch(error){c.submitError={key:'taskNotSent',detail:error.message};render();return;}
   event.target.blur?.();deferComposer(s,c);render();
  }
 }
 function composeStatus(column,failed=false){
  const state=['done','dropped','pool'].includes(column.kind);
  const key=state?(failed?'createBlocked':'createPending'):(failed?'startBlocked':'startPending');
  const fallback=state?(failed?'未能创建，点击标题检查并修改':'5 秒后创建，点击标题继续修改'):(failed?'未能开始，点击标题检查并修改':'5 秒后开始，点击标题继续修改');
  return {key:'pipelineBoard.'+key,label:RunTeamsLocale.t('pipelineBoard.'+key,{},fallback)};
 }
 function queuedComposeCard(s,column,c){
  const {label}=composeStatus(column,!!(c.submitError||c.error));
  return `<div class="card title-only" oncontextmenu="RunTeamsSourcePipelines.draftMenu(event,this.dataset.position)" role="button" tabindex="0" data-position="${esc(c.position)}" onclick="RunTeamsSourcePipelines.compose(this.dataset.position)" onkeydown="if(event.target===this){if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey)RunTeamsSourcePipelines.draftMenu(event,this.dataset.position);else if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click()}}"><div class="card-head"><div class="tt">${esc(c.title)}</div><span class="card-status ${c.submitError||c.error?'blocked':'queue'}" title="${esc(label)}" aria-label="${esc(label)}"><i class="d"></i></span></div></div>`;
 }
 async function compose(position,retry=false){
  const s=current();if(!s?.data||recoveryBlocked(s))return;
  if(!s.pending&&warnRoutingIssues(s.data))return;
  if(requestDetailWorkspaceLeave(()=>compose(position,retry)))return;
  if(!RunTeamsSourcePipelinePanels.columns(s).some(column=>column.key===position))return;
  const old=s.composer;if(s.sending)return;if(old&&old.position!==position){composeDraft(document.getElementById('source_pipeline_task'));if(!s.pending){(s.composerDrafts??={})[old.position]=old;if(String(old.title||'').trim()&&!old.autoStartAt)deferComposer(s,old);}}
  resetDetailWorkspace();
  if(s.pending){s.composer=s.pendingComposer||s.composer||{title:s.pending.title,parameters:s.pending.payload?.parameters||{}};s.composer.position=position;s.pendingComposer=s.composer;render();focusComposer(s,s.composer,{initial:true});return;}
  const previous=old?.position===position?old:s.composerDrafts?.[position];
  if(previous&&(previous.contract||previous.loading)){stopComposerTimer(previous);previous.editing=true;s.composer=previous;render();focusComposer(s,previous,{initial:true});return;}
  const c={...previous,loading:true,position,error:'',title:previous?.title||'',parameters:previous?.parameters||{}};
  s.composer=c;s.submitError='';render();
  try{c.contract=await request('contract',{reference:s.reference,start_column_key:position});for(const [key,field] of Object.entries(c.contract.input_schema?.properties||{}))if(field.default!==undefined&&!Object.hasOwn(c.parameters,key))c.parameters[key]=structuredClone(field.default);}
  catch(error){c.error=error.message;}
  finally{c.loading=false;if(matches(s)&&s.composer===c){render();if(!c.autoStartAt)focusComposer(s,c,{initial:true});}}
 }
 function composeCard(s,column){
  const c=s.composer;if(!c||c.position!==column.key)return '';
  const pending=s.pendingComposer===c?s.pending:null,busy=!!(s.sending&&pending);
  const parameters=c.needsInput&&c.contract?coreWorkflowFrozenParameters(c.contract):[],disabled=!!(busy||pending);
  let body=c.needsInput?coreTaskParameterFields(parameters,c.parameters,'source_pipeline'):'';
  if(c.error)body=RunTeamsLoadFailure.markup({variant:'section',title:'无法读取任务输入',titleKey:'pipelineBoard.inputFailed',labelKey:'employeeHistory.retry',busyLabelKey:'pipelineBoard.inputLoading',error:c.error,retry:`RunTeamsSourcePipelines.compose(${JSON.stringify(c.position)},true)`});
  if(pending)body=`<p data-app-i18n="pipelineBoard.pendingHint">输入已保存。任务创建成功后会出现在看板上。</p>`;
  const action=c.needsInput||pending?`<button class="btn sm" type="button" data-task-submit onclick="RunTeamsSourcePipelines.submit()" ${busy||c.loading||c.error||!pending&&s.data.runtime.status!=='running'?'disabled':''} data-app-i18n="pipelineBoard.${busy?'submitting':pending?'retryAdmission':'createTask'}">${busy?'正在提交':pending?'重试提交':'交给团队'}</button>`:'';
  const status=operationError(c.submitError||s.pendingComposer===c&&s.submitError),compact=!body&&!status&&!busy,queueStatus=composeStatus(column);
  const loading=c.loading?'<span class="skeleton-block source-pipeline-input-loading" role="status" aria-label="正在读取任务输入" data-app-i18n-aria-label="pipelineBoard.inputLoading" title="正在读取任务输入" data-app-i18n-title="pipelineBoard.inputLoading"></span>':'';
  const queued=c.autoStartAt?`<span class="card-status queue" data-start-pending title="${esc(queueStatus.label)}" aria-label="${esc(queueStatus.label)}" data-app-i18n-title="${queueStatus.key}" data-app-i18n-aria-label="${queueStatus.key}"><i class="d"></i></span>`:'';
  return `<section id="source_pipeline_task" tabindex="-1" class="card ${compact?'title-only':''} source-pipeline-inline-task" data-position="${esc(c.position)}" aria-label="新建任务" data-app-i18n-aria-label="pipelineBoard.newTask" aria-busy="${!!(busy||c.loading)}" onpointerdown="event.stopPropagation()" onclick="event.stopPropagation()" oninput="RunTeamsSourcePipelines.composeDraft(this)" oncontextmenu="RunTeamsSourcePipelines.draftMenu(event,this.dataset.position)" onfocusin="RunTeamsSourcePipelines.composerFocusin(event)" onfocusout="RunTeamsSourcePipelines.composerFocusout(event)" onkeydown="RunTeamsSourcePipelines.composerKeydown(event)"><div class="card-head"><input id="source_pipeline_title" name="title" class="tt" aria-label="任务名称" data-app-i18n-aria-label="pipelineBoard.taskName" placeholder="新任务" data-app-i18n-placeholder="pipelineBoard.newTaskPlaceholder" value="${esc(pending?.title||c.title||'')}" autocomplete="off" maxlength="200" ${disabled?'disabled':''}>${loading||queued}</div>${body}${action}${status}</section>`;
 }
 async function submit(s=current(),composer=s?.composer){
  if(!s||!sameScope(s)||recoveryBlocked(s)||s.sending||s.pending&&s.pendingComposer&&s.pendingComposer!==composer)return;
  const form=matches(s)&&s.composer===composer?document.getElementById('source_pipeline_task'):null;
  const selection=S.sel,focused=form&&document.activeElement?.closest?.('.source-pipeline-inline-task');
  const retrying=!!s.pending;
  if(!retrying){
   const c=composer;if(!c||c.loading||c.error||!c.contract)return;
   if(form)composeDraft(form);stopComposerTimer(c);const title=String(c.title||'').trim();
   if(!title){cancelCompose();return;}
   try{
   const parameters={...c.parameters,...(c.needsInput&&form?readCoreTaskParameters(form):{})};
   c.parameters=parameters;
   for(const key of c.contract.input_schema?.required||[]){const value=parameters[key];if(value==null||value===''||Array.isArray(value)&&!value.length){c.needsInput=true;throw Error(RunTeamsLocale.t('pipelineBoard.requiredInput',{field:taskSchemaFieldLabel(key,c.contract.input_schema.properties?.[key])},`请填写${taskSchemaFieldLabel(key,c.contract.input_schema.properties?.[key])}`));}}
   const language=globalThis.RunTeamsLocale?.language;
   const command={operation_id:crypto.randomUUID(),reference:s.reference,start_column_key:c.position,title,
    ...(language?{language_policy:{communication_language:language}}:{}),
    payload:{schema:'runteams.task-input/v2',objective:title,context:{},parameters,inputs:[],module_bindings:{},asset_bindings:{}}};
   RunTeamsWorkState.setItem(pendingKey(s),JSON.stringify(command));s.pending=command;s.pendingComposer=composer;
   }catch(error){s.submitError={key:'taskNotSent',detail:error.message,detailKey:error.detailKey,detailVars:error.detailVars};composer.submitError=s.submitError;if(matches(s))render();return;}
  }
  s.sending=true;s.submitError='';composer.submitError='';if(matches(s))render();
  let completedTask;
  try{
   if(RunTeamsWorkState.pending)await RunTeamsWorkState.flush(pendingKey(s));const reply=await deliver('dispatch','operation',s.pending,retrying);if(!sameScope(s))return;
   RunTeamsWorkState.removeItem(pendingKey(s));s.pending=null;s.pendingComposer=null;if(s.composer===composer)s.composer=null;
   if(s.composerDrafts&&composer)delete s.composerDrafts[composer.position];
   completedTask=(reply.result||reply).workflow?.id;
   if(matches(s))await refresh({afterEdit:true});
  }catch(error){if(sameScope(s)){const lost=error.code==='operation_unknown'||!error.confirmedReply;if(!lost){RunTeamsWorkState.removeItem(pendingKey(s));s.pending=null;s.pendingComposer=null;}s.submitError={key:lost?'taskUnconfirmed':'taskFailed',detail:error.message};composer.submitError=s.submitError;}}
  finally{
   s.sending=false;
   if(matches(s)){
    render();
    if(focused&&document.activeElement===document.body){
     if(completedTask&&S.sel===selection)document.querySelector(`.source-pipeline-workspace [data-workflow-id="${Number(completedTask)}"]`)?.focus();
     else if(S.sel===selection)document.querySelector('.source-pipeline-inline-task [data-task-submit]:not(:disabled)')?.focus({preventScroll:true});
    }
   }
  }
 }
 const workUpdateOwner=()=>JSON.stringify([workspaceAccountCacheToken(),workspaceDeviceStorageScope()]);
 const workUpdates=typeof BroadcastChannel==='function'?new BroadcastChannel('runteams.pipeline-work'):null;
 function workCommitted(workspace,workflowId){
  const notice={owner:workUpdateOwner(),reference:workspace.reference,workflowId:Number(workflowId)};
  try{workUpdates?.postMessage(notice);}catch{/* Polling still reads the confirmed ledger. */}
  void refreshCatalog({readPriority:'background'}).catch(()=>{});
  void window.RunTeamsEmployeeDirectory?.refresh({localFirst:true,readPriority:'background'}).catch(()=>{});
 }
 async function receiveWorkUpdate(notice){
  if(!notice||notice.owner!==workUpdateOwner()||!referenceKey(notice.reference)||
   !Number.isSafeInteger(notice.workflowId)||notice.workflowId<=0||document.hidden)return;
  void refreshCatalog({readPriority:'background'}).catch(()=>{});
  const workspace=taskWorkspace(),owner=S.sel;
  if(workspace&&referenceKey(workspace.reference)===referenceKey(notice.reference)){
   await refresh({silent:true});
   if(ownsTask(workspace)&&S.sel===owner&&owner?.type==='source-pipeline'&&owner.id==='work'&&
    Number(owner.workflowId)===notice.workflowId)await refreshOpenWork(workspace,owner,{force:true});
  }else if(owner?.type==='core-results'&&owner.data?.results?.some(row=>
   Number(row.workflow_id)===notice.workflowId&&referenceKey(row.pipeline_reference)===referenceKey(notice.reference))){
   await refreshContextResults(true);
  }
  void window.RunTeamsEmployeeDirectory?.refresh({localFirst:true,readPriority:'background'}).catch(()=>{});
 }
 if(workUpdates)workUpdates.onmessage=event=>{void receiveWorkUpdate(event.data).catch(()=>{});};
 let activityConnection;
 function activityTarget(){
  const workspace=taskWorkspace(),selection=S.sel;
  if(!workspace||!selection||document.hidden)return;
  if(selection.type==='source-pipeline'&&selection.id==='work'&&selection.workflow?.state==='running'){
   const run=RunTeamsWorkRecords.currentExecutionOutsideHistory(selection.workflow);
   if(run)return {workspace,selection,run,workflowId:Number(selection.workflow.id)};
  }
  const context=selection.attemptContext;
  if(context&&selection.status==='ready'&&context.account===workspaceAccountCacheToken()&&
     referenceKey(selection.scope.source_pipeline_reference)===referenceKey(workspace.reference)){
   const result=selection.data?.results?.find(item=>item.key===selection.resultKey);
   const run=result?.attempts?.[0];
   if(result?.state==='running'&&Number(run?.id)===context.runId)
    return {workspace,selection,run,workflowId:context.workflowId,result};
  }
 }
 function ownsActivity(connection,target){
  return connection&&target&&connection.workspace===target.workspace&&connection.selection===target.selection&&
   connection.workflowId===target.workflowId&&connection.runId===Number(target.run.id);
 }
 function stopActivity(){
  const previous=activityConnection;activityConnection=null;
  previous?.controller.abort();
 }
 function retainActivity(selection,run){
  const connection=activityConnection;
  if(run?.state==='running'&&connection?.received&&!connection.retryAt&&
     connection.selection===selection&&connection.runId===Number(run.id))run.live_activity=connection.snapshot;
 }
 function syncActivity(){
  const target=activityTarget();
  if(ownsActivity(activityConnection,target)&&(!activityConnection.retryAt||Date.now()<activityConnection.retryAt))return;
  stopActivity();
  if(!target)return;
  const {workspace,selection,workflowId,run}=target,runId=Number(run.id);
  if(!Number.isSafeInteger(runId)||runId<=0)return;
  const controller=new AbortController(),connection={workspace,selection,workflowId,runId,controller};
  activityConnection=connection;
  RunTeamsHost.lifecycle.stream('/api/device/work/source-pipelines/work-activity',
   {reference:workspace.reference,workflow_id:workflowId,run_id:runId},event=>{
    if(event.type!=='work_activity'||activityConnection!==connection||!ownsActivity(connection,activityTarget()))return;
    connection.received=true;connection.snapshot=event.activity;
    if(connection.frame)return;
    connection.frame=requestAnimationFrame(()=>{
     connection.frame=null;
     const latest=activityTarget();
     if(activityConnection!==connection||!ownsActivity(connection,latest))return;
     latest.run.live_activity=connection.snapshot;
     const markup=RunTeamsWorkRecords.liveActivityMarkup(latest.run,!latest.result);
     if(latest.result)latest.result.liveActivity=markup;
     const region=document.querySelector(`#rgDrawer [data-pipeline-activity="${runId}"]`);
     if(region&&(markup||!latest.result)){
      if(region.innerHTML!==markup||region.hidden!==!markup){
       const focused=region.contains(document.activeElement);
       region.innerHTML=markup;
       region.hidden=!markup;
       region.closest('#rgDrawer').dataset.activityPatched='';
       if(focused)region.querySelector('button')?.focus({preventScroll:true});
      }
     }else if(region||markup){
      if(latest.result)RunTeamsWorkRecords.position(selection);
      render();
      if(latest.result)RunTeamsWorkRecords.restore(selection);
     }
    });
   },{observe:true,signal:controller.signal}).catch(()=>{/* The normal work read continues to refresh the panel. */})
   .finally(()=>{connection.retryAt=Date.now()+1500;});
 }
 function applyWorkReply(owner,reply){
  if(!taskWorkspace()||S.sel!==owner)return false;
  if(!reply?.workflow||Number(reply.workflow.id)!==Number(owner.workflowId))throw Error('任务回执无效。');
  retainActivity(owner,RunTeamsWorkRecords.currentExecutionOutsideHistory(reply.workflow));
  Object.assign(owner,{workflow:reply.workflow,inputContract:reply.input_contract,taskConfiguration:reply.task_configuration,
   signingSetup:reply.signing_setup,humanRequest:reply.human_request,taskApplicationRequirements:reply.task_application_requirements,loading:false,error:''});
  const s=taskWorkspace();
  if(!s.recovering&&!s.errorKey)RunTeamsSourcePipelinePanels.mountSigningConfiguration(owner);
  return true;
 }
 async function refreshOpenWork(s,owner,{force=false}={}){
  const previous=owner.workflow;
  const card=s.data?.workflows?.find(row=>Number(row.id)===Number(previous?.id));
  const changed=card&&(card.state!==previous?.state||card.cursor_key!==previous?.cursor_key);
  const observesExternalFiles=previous?.task_delivery?.files?.some(item=>item.external);
  if(!previous||owner.refreshingWork&&!force)return;
  if(!force&&!changed&&!observesExternalFiles&&!previous.snapshot_json?.task_pause&&!['ready','running'].includes(previous.state))return;
  const readWork=async()=>ownsTask(s)&&S.sel===owner?request('work',{reference:s.reference,workflow_id:previous.id}):null;
  // Wait out a pre-command poll so the transport cannot coalesce the fresh read with it.
  const read=owner.refreshingWork?owner.refreshingWork.then(readWork,readWork):readWork();
  owner.refreshingWork=read;
  try{
   const reply=await read;
   if(!reply||owner.refreshingWork!==read||!ownsTask(s)||S.sel!==owner||owner.workflow!==previous)return;
   const latest=reply.workflow;
   if(latest)retainActivity(owner,RunTeamsWorkRecords.currentExecutionOutsideHistory(latest));
   const businessChanged=latest?.snapshot_json?.task_pause?.settling!==previous.snapshot_json?.task_pause?.settling||latest?.state!==previous.state||latest?.updated_at!==previous.updated_at||latest?.cursor_key!==previous.cursor_key;
   if(!businessChanged){
    const activityKey=work=>{
     const runId=work.snapshot_json?.employee_run_id;
     const run=work.employee_runs?.find(item=>Number(item.id)===Number(runId));
     return JSON.stringify([runId,run?.live_activity,work.snapshot_json?.pipeline_submission?.receipt,
      work.artifacts?.map(item=>[item.id,item.meta_json?.revision]),
      work.task_delivery?.files?.map(item=>item.external?[item.id,item.name,item.size,item.available]:item.id),
      work.task_delivery?.missing_external,work.task_delivery?.show_report]);
    };
    if(activityKey(latest)===activityKey(previous))return;
   }
   if(applyWorkReply(owner,reply)){render();if(businessChanged)void refresh({silent:true});}
  }catch{/* The task is already open. Keep its last confirmed details and try again on the next poll. */}
  finally{if(owner.refreshingWork===read)delete owner.refreshingWork;}
 }
 async function openWork(id,options={}){
  const s=options.workspace||taskWorkspace();if(!s)return;
  const previous=S.sel,back=options.returnToRecords||(s.embeddedTask&&Number(previous?.workflowId)===Number(id)?previous.returnToRecords:null);
  select('work',{workflowId:Number(id),loading:true,recordTitle:options.title||(Number(previous?.workflowId)===Number(id)?previous.recordTitle:undefined),
   ...(s.embeddedTask?{employeeTaskWorkspace:s}:{}),...(back?{returnToRecords:back}:{}),
   ...(options.overviewReturn?{overviewReturn:options.overviewReturn}:{}),
   ...(options.showDeliveries?{workSections:{deliveries:true}}:{})});const owner=S.sel;
  try{
   const [reply,data]=await Promise.all([request('work',{reference:s.reference,workflow_id:Number(id)}),
    s.data?Promise.resolve(s.data):request('workspace',{reference:s.reference})]);
   if(!ownsTask(s)||S.sel!==owner)return;
   s.data??=data;s.loading=false;
   if(applyWorkReply(owner,reply)){
    render();
    const card=s.data.workflows?.find(row=>Number(row.id)===Number(id));
    if(card&&(card.state!==owner.workflow.state||card.cursor_key!==owner.workflow.cursor_key))void refresh({silent:true});
    await RunTeamsSourcePipelinePanels.recoverPendingTaskActions(owner);
    await recoverPendingCards(s);
   }
  }catch(error){if(ownsTask(s)&&S.sel===owner){owner.loading=false;owner.error=error.message;owner.accessDenied=error.code==='library_scope_changed';render();}}
 }
 function retryWork(){
  const selection=S.sel;
  if(selection?.type!=='source-pipeline'||selection.id!=='work'||!selection.error)return;
  const {workflowId,overviewReturn,returnToRecords}=selection;
  return openWork(workflowId,{overviewReturn,returnToRecords});
 }
 function openEmployeeTask(reference,id,options={}){
  if(!referenceKey(reference)||!Number.isSafeInteger(Number(id))||Number(id)<=0||!S.conversationPanel?.id)return;
  const workspace={scope:scope(),storageScope:durableScope(),reference,embeddedTask:true,
   employeePanelId:S.conversationPanel.id,view:'task',data:null,loading:true};
  return openWork(Number(id),{...options,workspace});
 }
 const operationErrorFallback={
   "controlNotSent": "无法在这台电脑上保存操作。请重试。",
   "controlNotApplied": "上次的操作没有生效",
   "flowReadFailed": "无法读取上次的任务操作。",
   "flowMoved": "任务已更新，已显示最新进度。",
   "flowMovedRefresh": "任务已更新。请重新打开任务查看最新进度。",
   "flowInputInvalid": "请检查输入后重试。",
   "flowDraftFailed": "无法在本机保存输入。请保留此页并重试。",
   "controlUnconfirmed": "没有收到结果，请重试",
   "controlFailed": "无法完成操作。请查看当前状态后重试。",
   "taskNotSent": "无法准备任务。草稿仍在，请检查输入后重试。",
   "taskUnconfirmed": "任务没有提交成功。重试不会重复创建任务。",
   "taskFailed": "无法创建任务。请查看详情后重试。",
   "taskNameRequired": "请输入任务名称。",
   "taskObjectiveRequired": "请描述任务要完成什么。"
 };
 function operationError(error,{inline=false}={}){
  if(!error)return '';
  const detailKey=error.detailKey||RunTeamsLocale.errorKey?.(error.detail);
  const detailVars=error.detailVars||{};
  const translated=detailKey?RunTeamsLocale.t(detailKey,detailVars,error.detail):error.detail;
  const marker=detailKey?` data-app-i18n="${esc(detailKey)}" data-app-i18n-vars="${esc(JSON.stringify(detailVars))}"`:'';
  if(inline&&translated)return `<p role="alert"${marker}>${esc(translated)}</p>`;
  const details=translated?`<p class="help"${marker}>${esc(translated)}</p>`:'';
  return `<p role="alert" data-app-i18n="pipelineBoard.${error.key}">${operationErrorFallback[error.key]}</p>${details}`;
 }
 function drawer(){
  const s=taskWorkspace(),selection=S.sel;if(!s||selection?.type!=='source-pipeline')return '';
  if(['settings','position'].includes(selection.id)&&window.RunTeamsSourcePipelinePanels)return RunTeamsSourcePipelinePanels.drawer();
  if(selection.id==='work')return RunTeamsWorkRecords.taskDetail(selection);
  return '';
 }
 function newPipeline(){
  const prompt=window.RunTeamsLocale?.t('newConversation.pipelinePrompt',{},'创建一个团队，处理以下工作：')??'创建一个团队，处理以下工作：';
  return newRailChat({draft:prompt});
 }
 function reset(){stopActivity();sidebarSlides.clear();syncSidebarMotion(true);syncCardMotion(true);for(const motion of movingCards.values())motion.stop();catalogSequence++;sequence++;rows=[];catalogScope='';catalogError='';catalogErrorScope='';}
 window.addEventListener('runteams:business-scope-will-change',reset);
 window.addEventListener('runteams:languagechange',()=>{if(!S.booting&&(taskWorkspace()||rows.length&&catalogScope===scope()))render();});
 setInterval(()=>{
  const s=current();
  if(!document.hidden&&s?.data?.runtime?.status==='pausing'&&!s.sending)void refresh();
 },1000);
 async function pollWorkspace({detailOnly=false}={}){
  syncActivity();
  const s=taskWorkspace();
  if(document.hidden||!s?.data||s.sending||s.pollingWorkspace)return;
  if(detailOnly&&!(S.sel?.workflow?.state==='running'||RunTeamsWorkRecords.taskPhase(S.sel,S.sel?.workflow)==='resuming'||S.sel?.attemptContext&&
   S.sel.data?.results?.some(result=>result.key===S.sel.resultKey&&result.state==='running')))return;
  s.pollingWorkspace=true;
  try{
   if(!detailOnly&&(s.view==='board'||s.embeddedTask)&&s.data.runtime.status!=='pausing')await refresh({silent:true});
   if(!ownsTask(s))return;
   if(S.sel?.type==='source-pipeline'&&S.sel.id==='work'){
    const owner=S.sel;
    await refreshOpenWork(s,owner,{force:!!s.embeddedTask&&!detailOnly});
    if(!detailOnly)await RunTeamsSourcePipelinePanels.recoverPendingTaskActions(owner);
   }
   else await RunTeamsWorkRecords.refreshOpenAttempt();
   if(!detailOnly)await recoverPendingCards(s);
  }finally{s.pollingWorkspace=false;}
 }
 setInterval(()=>void pollWorkspace(),8000);
 setInterval(()=>void pollWorkspace({detailOnly:true}),2000);
 window.addEventListener('focus',()=>void pollWorkspace());
 document.addEventListener('visibilitychange',()=>{syncSidebarMotion();syncCardMotion();if(document.hidden)stopActivity();else void pollWorkspace();});
 document.addEventListener('animationend',finishSidebarSlide);
 document.addEventListener('animationcancel',finishSidebarSlide);
 window.RunTeamsSourcePipelines={newDiscussion,sessionMenu,pipelineIcon,cardFeedback,cardKeydown,cardMenu,cardCommand,taskCardControl,editCard,draftMenu,restoreCard,taskWorkspace,openEmployeeTask,workCommitted,workContext,ensureWorkContext,request,select,operationError,current,sameScope,refreshCatalog,readCatalog,pageRoute,catalogState,items:()=>catalogScope===scope()?rows.slice():[],sidebar,sidebarAvatar,sidebarMenu,syncSidebarMotion,syncCardMotion,captureCardMoves,syncSidebarReplyActivity,openRoute,openFromLink,openVersion,refresh,retryRecovery,openReference,key,referenceKey,boot,header,editName,editIcon,board,workspace,conversation,dockPanel,quickQuestionChips,insertQuickQuestion,messageToggle,toggleMessages,revealOnSend,animateComposer,retryBoard,control,compose,composeDraft,cancelCompose,composerKeydown,composerFocusin,composerFocusout,submit,openWork,retryWork,refreshOpenWork,applyWorkReply,syncActivity,retainActivity,drawer,reset,newPipeline,retryControl};
})();

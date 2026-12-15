/* Requests to the host and the background refresh of chats, employees, tasks and the trash. */
async function refreshDeviceDirectory(options={}){
 const generation=_workspaceBusinessGeneration,token=workspaceAccountCacheToken(),actor=S.localLibrary?.library_id||String(RunTeamsHost.session.actor(S)||'');
 const current=()=>(!options.isCurrent||options.isCurrent())&&generation===_workspaceBusinessGeneration&&token===workspaceAccountCacheToken()&&!RunTeamsHost.session.workspace(S);
 async function readIndex(){
  const query=new URLSearchParams();
  if(options.publicChat)query.set('chat',options.publicChat);
  if(options.sessionOwner!==undefined){query.set('view','conversation');query.set('owner',options.sessionOwner);}
  const value=await api('/api/device/page-ids'+(query.size?'?'+query:''));if(!current())return;
  if(value.error||(S.localLibrary?value.library_id:value.account_id)!==actor)throw Error(value.error||'本机资料库身份不匹配。');
  if(options.sessionOwner!==undefined&&(!value.session?.id||value.session.public_id!==options.publicChat||
     value.session.storage_scope!=='device'||(value.session.owner_path||'')!==options.sessionOwner||
     !value.items?.some(row=>row.resource==='chats'&&row.public_id===options.publicChat&&String(row.id)===String(value.session.id)&&row.owner_path===options.sessionOwner))){
    throw Error('对话链接与当前资料库不匹配。');
  }
  S.deviceSessionActor=actor;RunTeamsRoutes.installDevice(value.items,token);deviceChatRemember(value);
  deviceChatKnown(0);for(const row of value.items){if(row.resource==='chats')deviceChatKnown.ids.add(Number(row.id));else deviceChatKnown.workIds.add(row.resource+':'+row.id);}
  return value;
 }
 if(!current())return;
 const directoryIndex=options.identityReady?null:readIndex();
 if(options.sessionOwner!==undefined||options.identityOnly){
  const value=await directoryIndex;
  return options.sessionOwner!==undefined?value?.session:value;
 }
 // The summary read needs no short IDs. Publish its rows only after the
 // active library's links are installed; keep index errors with their caller.
 const indexReady=directoryIndex?.then(value=>Boolean(value)&&current(),()=>false);
 await Promise.all([directoryIndex,refreshChatDirectory(options,indexReady)]);
 if(!current())return;
 if(!S.localLibrary)void refreshDeviceWorkDirectory().catch(error=>{if(current())S.deviceWorkError=error.message;});
}

function mergeDeviceWorkflows(workflows){
 if(RunTeamsHost.session.workspace(S)||S.deviceWorkScope!==`${workspaceAccountCacheToken()}:${_workspaceBusinessGeneration}`)return workflows;
 const details=new Map((S.coreWorkflows||[]).filter(row=>row.storage_scope==='device'&&!row.summary_only).map(row=>[Number(row.id),row]));
 const local=(S.deviceWorkflows||[]).map(row=>{const detail=details.get(Number(row.id));return detail&&String(detail.updated_at||'')===String(row.updated_at||'')?detail:row;});
 const ids=new Set(local.map(row=>Number(row.id)));
 return [...workflows.filter(row=>!ids.has(Number(row.id))),...local];
}
async function refreshDeviceWorkDirectory(options={}){
 if(RunTeamsHost.session.workspace(S))return;
 const scope=`${workspaceAccountCacheToken()}:${_workspaceBusinessGeneration}`;
 const result=await api(options.board?'/api/device/work/board':'/api/device/work/workflows');
 if(RunTeamsHost.session.workspace(S)||scope!==`${workspaceAccountCacheToken()}:${_workspaceBusinessGeneration}`)return;
 if(result.error||result.storage_scope!=='device'||!Array.isArray(result.workflows))throw new Error(result.error||'本机工作暂时无法读取。');
 if(options.board)S.coreExecutor=result.executor;
 S.deviceWorkError='';S.deviceWorkScope=scope;S.deviceWorkflows=result.workflows.map(row=>({...row,storage_scope:'device'}));
 S.coreWorkflows=mergeDeviceWorkflows((S.coreWorkflows||[]).filter(row=>row.storage_scope!=='device'));
 return result;
}

function deviceWorkDetailActive(){
 return !RunTeamsHost.session.workspace(S)&&['core-workflow','core-employee-run'].includes(S.sel?.type)&&S.sel.workflow?.storage_scope==='device';
}

function workspaceBusinessRequest(path){
  return /^\/api\/(?:core\/|workspace\/|chat(?:s|\/)|bots(?:\/|\?|$)|conversations(?:\/|\?|$)|interventions(?:\/|\?|$)|work-items(?:\/|\?|$)|documents(?:\/|\?|$)|automation(?:s|-attention|-run|\/)|trash(?:\/|\?|$)|attachments(?:\/|\?|$)|local-asset-grants(?:\/|\?|$)|local-references(?:\/|\?|$))/.test(path)&&
    !['/api/core/profile','/api/core/contracts'].includes(path);
}

// Device content still uses current account/workspace isolation. It never
// authorizes a cloud mutation or replaces a failed business profile read.
function deviceChatKnown(id){
 const scope=`${_workspaceBusinessGeneration}:${workspaceAccountCacheToken()}`;
 if(deviceChatKnown.scope!==scope){deviceChatKnown.scope=scope;deviceChatKnown.ids=new Set();deviceChatKnown.workIds=new Set();}
 return !RunTeamsHost.session.workspace(S)&&(deviceChatKnown.ids.has(Number(id))||
  (S.chats||[]).some(row=>Number(row.id)===Number(id)&&row.storage_scope==='device')||
  Number(S.conversationPanel?.id)===Number(id)&&S.conversationPanel?.storage_scope==='device');
}
function deviceChatRemember(value){
 RunTeamsStaticPages.rememberConversationLayouts(value);
 deviceChatKnown(0);
 for(const row of [value,value?.session,...(value?.chats||[])])if(row?.storage_scope==='device'&&row.public_id){RunTeamsStaticPages.rememberPipelineChatView(row);deviceChatKnown.ids.add(Number(row.id));if(row.public_id)RunTeamsRoutes.installDevice([{resource:'chats',id:String(row.id),public_id:row.public_id,...(row.owner_path!==undefined?{owner_path:row.owner_path}:{})}]);}
 if(Array.isArray(value?.device_page_ids)){RunTeamsRoutes.installDevice(value.device_page_ids);for(const row of value.device_page_ids)deviceChatKnown.workIds.add(row.resource+':'+row.id);}
}
function deviceWorkPath(path){
 deviceChatKnown(0);if(RunTeamsHost.session.workspace(S))return path;
 const match=path.match(/^\/api\/core\/(workflows|artifacts|documents)\/(\d+)(.*)$/);
 if(match&&match[1]==='artifacts'&&/^\/(open|export)$/.test(match[3]))return path;
 if(match&&deviceChatKnown.workIds.has((match[1]==='documents'?'artifacts':match[1])+':'+match[2]))return '/api/device/work/'+match[1]+'/'+match[2]+match[3];
 const result=path.match(/^\/api\/core\/results\?workflow_id=(\d+)$/);
 if(result&&deviceChatKnown.workIds.has('workflows:'+result[1]))return path.replace('/api/core/','/api/device/work/');
 const employee=path.match(/^\/api\/core\/results\?employee_id=(\d+)$/);
 if(employee&&deviceEmployeeWorkRead(Number(employee[1])))return path.replace('/api/core/','/api/device/work/');
 return path;
}
function employeeWorkIdentity(employeeId){
 const id=Number(employeeId),current=RunTeamsEmployeeDirectory.assetIdentity(id);
 if(current)return current;
 const acquired=typeof downloadedEmployeeSummary==='function'?downloadedEmployeeSummary(id):null;if(acquired)return acquired;
 const panel=S.conversationPanel,identity=panel?.work_employee;
 return deviceEmployeeWorkRead(id)&&identity?.history_only===true&&identity.storage_scope==='device'&&Number(identity.id)===id?identity:null;
}
function conversationEmployeeAssetMissing(panel=S.conversationPanel){
 return RunTeamsEmployeeDirectory.employeePanel(panel)&&!RunTeamsEmployeeDirectory.forPanel(panel)&&!panel?.employee_binding&&panel?.work_employee?.history_only===true;
}
function deviceEmployeeWorkRead(employeeId){
 const id=Number(employeeId),panel=S.conversationPanel;
 return id>0&&!RunTeamsHost.session.workspace(S)&&RunTeamsHost.session.ready(S)&&true&&
  S.deviceSessionActor===String(RunTeamsHost.session.actor(S)||'')&&(RunTeamsEmployeeDirectory.downloaded().some(row=>Number(row.id)===id)||
   panel?.work_storage_scope==='device'&&Number(panel.employee_id||panel.context?.target_employee_id)===id);
}
async function conversationChatDirectory(chatId=null){
 const id=chatId||S.conversationPanel?.id||S.chatId;
 if(!deviceChatKnown(id))return api('/api/chats');
 const result=await api('/api/chats?device=1');if(result.error)return result;
 const ids=new Set((result.chats||[]).map(row=>Number(row.id)));
 return {...result,chats:[...(result.chats||[]),...(S.chats||[]).filter(row=>row.storage_scope!=='device'&&!ids.has(Number(row.id)))].sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||''))||b.id-a.id)};
}
async function api(path, method, body, options={}){
  const provider=RunTeamsHost.lifecycle;
  return provider.request(path,method,body,options);
}
async function streamApi(path,body,onEvent){
  const generation=typeof _workspaceBusinessGeneration==='undefined'?null:_workspaceBusinessGeneration,owner=typeof workspaceAccountCacheToken==='function'?workspaceAccountCacheToken():null;
  const current=()=>owner!==null&&owner===workspaceAccountCacheToken()&&generation===(typeof _workspaceBusinessGeneration==='undefined'?null:_workspaceBusinessGeneration);
  let accepted=false,operation;
  const deliver=event=>{
    if(event.type==='accepted'){accepted=true;operation=event.operation_id;}
    if(event.type==='result'&&Array.isArray(event.device_page_ids)&&current())deviceChatRemember(event);
    onEvent(event);
  };
  try{
    const provider=RunTeamsHost.lifecycle;
    return await provider.stream(path,body,deliver);
  }catch(error){
    const chat=path.match(/^\/api\/chat\/([1-9][0-9]*)\/stream$/)?.[1];
    if(current()&&chat&&operation&&!error.localTurnId){
      try{
        const saved=await api(`/api/chat/${chat}?withdrawal_operation_id=${encodeURIComponent(operation)}`,'GET',undefined,{readCurrent:true});
        if(current()&&saved.turn_withdrawal?.withdrawn){deliver(saved.turn_withdrawal);return;}
      }catch{}
    }
    if(current()&&chat&&!accepted&&error.status===422&&error.message_persisted!==true&&error.agent_started!==true&&['employee_configuration_required','employee_configuration_invalid'].includes(error.code)&&error.fields&&typeof error.fields==='object'&&!Array.isArray(error.fields))
      try{error.configurationRequired=(await globalThis.RunTeamsEmployeeConfiguration?.required(error,chat))===true;}catch{}
    throw error;
  }
}
function updateWorkspaceNavigationError(){S.navigationError=S.chatDirectoryError||'';}
async function refreshChatDirectory(options={},indexReady){
  RunTeamsHost.lifecycle.resumeFeedback?.();
 const generation=_workspaceBusinessGeneration,token=workspaceAccountCacheToken(),scope=`${generation}:${token}`;
 const current=()=>(!options.isCurrent||options.isCurrent())&&generation===_workspaceBusinessGeneration&&token===workspaceAccountCacheToken();
 if(refreshChatDirectory.pending?.scope===scope){
  if(!options.afterMutation)return refreshChatDirectory.pending;
  await refreshChatDirectory.pending.catch(()=>{});
  if(current())return refreshChatDirectory({...options,afterMutation:false});
  return;
 }
 const pending=(async()=>{try{
  if(RunTeamsHost.session.workspace(S))throw new Error('当前工作区暂时无法加载会话，请稍后重试。');
  const read=api('/api/chats?device=1',undefined,undefined,{readCurrent:true,readPriority:options.readPriority,
   retryOnDisconnect:S.chatDirectoryLoaded&&options.readPriority==='background'});
  const [result,verified]=await Promise.all([read,indexReady]);
  if(!current()||verified===false)return;
  if(result.error||!Array.isArray(result.chats))throw Object.assign(new Error(result.error||'本机对话列表没有载入'),{code:result.code||''});
  S.chats=result.chats;S.chatDirectoryLoaded=true;S.chatDirectoryError='';S.chatDirectoryErrorCode='';
  if(typeof syncRailQuestionActivity==='function')void syncRailQuestionActivity();
 }catch(error){if(indexReady&&!await indexReady)return;if(current()){S.chatDirectoryError=error.message||'本机对话列表没有载入';S.chatDirectoryErrorCode=error.code||'';}throw error;}
 })();
 pending.scope=scope;refreshChatDirectory.pending=pending;
 if(!S.booting)render();
 try{return await pending;}finally{
  if(refreshChatDirectory.pending===pending)refreshChatDirectory.pending=null;
  if(current()){updateWorkspaceNavigationError();if(!S.booting)render();if(S.railSearchOpen)railSearchRenderResults(false);}
 }
}
async function refreshPipelineAssets(options={}){return RunTeamsSourcePipelines.refreshCatalog(options);}
async function refreshWorkspaceNavigation(options={}){
 const generation=_workspaceBusinessGeneration,token=workspaceAccountCacheToken();
 const domains=['employees','chats','pipelines'].filter(name=>options[name]!==false);
 if(_navigationRefreshPromise?.scope===`${generation}:${token}`&&domains.every(name=>_navigationRefreshPromise.domains.includes(name)))return _navigationRefreshPromise;
 S.navigationLoading=true;
 const current=()=>generation===_workspaceBusinessGeneration&&token===workspaceAccountCacheToken();
 const employees=options.employees===false?Promise.resolve():refreshCoreTeam({...options,localFirst:true});
 // Its independent error/loading state remains visible, but another module
 // must not delay the employee directory or local conversations at startup.
 if(options.pipelines!==false)void refreshPipelineAssets(options).catch(()=>{});
 const chats=options.chats===false?Promise.resolve():refreshChatDirectory(options);
 const pending=(async()=>{const results=await Promise.allSettled([employees,chats]);
  if(current()){S.navigationLoading=false;updateWorkspaceNavigationError();_chatDirectoryNextAt=Date.now()+(S.navigationError?30000:15000);if(!S.booting)render();}
  // The employee directory is required here. Deferred pipeline failures remain
  // visible in their own domain without blocking unrelated employee pages.
  if(options.strict&&results[0].status==='rejected')throw results[0].reason;
 })();
 pending.scope=`${generation}:${token}`;pending.domains=domains;_navigationRefreshPromise=pending;try{return await pending;}finally{if(_navigationRefreshPromise===pending)_navigationRefreshPromise=null;}
}

async function refreshInterventions(options={}){
 const generation=_workspaceBusinessGeneration,token=workspaceAccountCacheToken();
 if(_interventionsRefreshPromise?.scope===`${generation}:${token}`)return _interventionsRefreshPromise;
 const pending=(async()=>{try{
  if(RunTeamsHost.session.workspace(S))throw new Error('当前工作区暂时无法加载待处理事项，请稍后重试。');
  const value=await api('/api/device/work/interventions?view=sidebar');
  if(generation!==_workspaceBusinessGeneration||token!==workspaceAccountCacheToken())return;
  if(value.error||value.storage_scope!=='device'||!Array.isArray(value.items))throw new Error(value.error||'本机待处理事项暂时无法读取。');
  S.interventions=value.items;S.interventionsError='';
 }catch(error){if(generation===_workspaceBusinessGeneration&&token===workspaceAccountCacheToken())S.interventionsError=error.message||'本机待处理事项暂时无法读取。';}
 finally{if(!S.booting&&options.render!==false)render();}})();
 pending.scope=`${generation}:${token}`;_interventionsRefreshPromise=pending;try{return await pending;}finally{if(_interventionsRefreshPromise===pending)_interventionsRefreshPromise=null;}
}

function syncRailChatActivity(){
 if(typeof RunTeamsChatActivity==='undefined')return;
 const panel=S.conversationPanel,dock=RunTeamsSourcePipelines.dockPanel(),collapsed=dock&&RunTeamsSourcePipelines.current().messagesCollapsed;
 const focused=!document.hidden&&document.hasFocus()&&!document.getElementById('settingsWorkspace')&&!document.getElementById('modalHost')&&!document.getElementById('childModalHost');
 const visible=focused&&(dock?!collapsed:activeRailMode()==='assistant')&&panel&&!panel.loading&&!panel.error&&railConversationIsVisible(panel)?panel:focused&&S.surface==='chat'?{id:S.chatId,messages:S.chatMsgs}:null;
 const panels=[panel,...Object.values(S.conversationPanelsByChat||{}),...Object.values(S.conversationPanelsByWorkspace||{}),{id:S.chatId,busy:S.chatBusy,stopping:S.chatStopping,stopRequested:S.chatStopRequested,messages:S.chatMsgs}].filter(Boolean);
 RunTeamsChatActivity.sync(S,S.chats||[],panels,visible);
 RunTeamsSourcePipelines.syncSidebarReplyActivity(panels);
 const badge=document.getElementById('pipeline_session_unread');
 if(badge&&dock){
  const row=(S.chats||[]).find(chat=>String(chat.id)===String(dock.id))||dock;
  const unread=!!collapsed&&RunTeamsChatActivity.status(S,row)==='unread';
  badge.hidden=!unread;
  if(unread)badge.parentElement.setAttribute('aria-describedby',badge.id);
  else badge.parentElement.removeAttribute('aria-describedby');
 }
}
function refreshRailChatActivity(){
 if(typeof RunTeamsChatActivity==='undefined')return;
 syncRailChatActivity();
 for(const button of document.querySelectorAll('.rail-recent-link[data-chat-id]')){
  const chat=(S.chats||[]).find(item=>Number(item.id)===Number(button.dataset.chatId)),slot=button.querySelector('.rail-recent-status');
  if(!chat||!slot)continue;
  const markup=RunTeamsChatActivity.markup(S,chat);if(slot._activityMarkup===markup)continue;
  slot._activityMarkup=markup;if(slot.innerHTML!==markup){slot.innerHTML=markup;window.RunTeamsLocale?.apply(slot);}
 }
}
function railChatStatus(ch){
  const panelCurrent=String(S.conversationPanel?.id||"")===String(ch?.id||""),pageCurrent=String(S.chatId||"")===String(ch?.id||"");
  const stopping=(panelCurrent&&S.conversationPanel?.stopRequested)||(pageCurrent&&S.chatStopRequested);
  if(!stopping&&(ch?.awaiting_reply||(panelCurrent&&S.conversationPanel?.busy)||(pageCurrent&&S.chatBusy)))return `<span class="rail-chat-status running" role="img" aria-label="正在等待 AI 回复" title="正在等待 AI 回复" data-app-i18n-aria-label="shell.chatStatus.waiting" data-app-i18n-title="shell.chatStatus.waiting"></span>`;
  if(panelCurrent&&S.conversationPanel?.error)return `<span class="rail-chat-status error" role="img" aria-label="对话加载失败" title="对话加载失败" data-app-i18n-aria-label="shell.chatStatus.failed" data-app-i18n-title="shell.chatStatus.failed"></span>`;
  if(ch?.kind!=="general"&&ch?.status==="ready")return `<span class="rail-chat-status attention" role="img" aria-label="改动待确认" title="改动待确认" data-app-i18n-aria-label="shell.chatStatus.ready" data-app-i18n-title="shell.chatStatus.ready"></span>`;
  return "";
}

function scheduleAutoRefresh(){
  RunTeamsEmployeeDirectory.paintStatus?.();
  RunTeamsSidebar.sync();
  if(S.workspaceStartup?.pending)return;
  ensureConversationEmployeeGuidance();
  const panel=S.conversationPanel;if(panel?.kind==="general"&&(panel.id||conversationContextType(panel)==="worker")&&!panel.workRequested){panel.workRequested=true;queueMicrotask(()=>syncConversationWork(true));}
  RunTeamsHost.lifecycle.startMonitor();
  if(!_chatSync)_chatSync=setInterval(syncChats,2000);
  if(!_attentionSync)_attentionSync=setInterval(syncInterventions,10000);
  if(S.surface==="trash"){if(!_trashSync)_trashSync=setInterval(syncTrash,TRASH_SYNC_INTERVAL_MS);}
  else if(_trashSync){clearInterval(_trashSync);_trashSync=null;}
}
async function syncRailQuestionActivity(){
 if(typeof RunTeamsChatActivity==='undefined'||RunTeamsHost.session.workspace(S))return;
 const generation=_workspaceBusinessGeneration,token=workspaceAccountCacheToken();
 const changed=await RunTeamsChatActivity.refreshWaiting(S,path=>api(path,undefined,undefined,{readCurrent:true,readPriority:'background'}));
 if(changed&&generation===_workspaceBusinessGeneration&&token===workspaceAccountCacheToken()&&!S.booting)refreshRailChatActivity();
}
async function syncChats(){
  if(document.hidden||RunTeamsSourcePipelines.current()?.loading)return;
  if(typeof syncRailQuestionActivity==='function')void syncRailQuestionActivity();
  // Live work must keep refreshing while the independent chat directory waits.
  const workSync=syncConversationWork();if(_chatSyncBusy||S.navigationLoading||Date.now()<_chatDirectoryNextAt){await workSync;return;}_chatSyncBusy=true;
  try{
    await refreshWorkspaceNavigation({readPriority:'background'});
  }catch(error){}finally{_chatSyncBusy=false;}await workSync;
}

async function syncInterventions(){if(_attentionSyncBusy||document.hidden)return;_attentionSyncBusy=true;const before=JSON.stringify(S.interventions||[]);try{await refreshInterventions({render:false});if(before!==JSON.stringify(S.interventions||[]))render();}catch(error){}finally{_attentionSyncBusy=false;}}
async function syncTrash(){
  if(_trashSyncBusy||S.booting||S.pageTransition||S.trashLoading||S.surface!=="trash"||!documentsLocalAvailable()||document.hidden||Date.now()<_trashNextAt)return;
  for(const deadline of document.querySelectorAll('.trash-status-cell time'))updateTrashDeadline(deadline);
  _trashSyncBusy=true;try{await refreshTrash({silent:true,renderIfChanged:true});}catch(error){}finally{_trashSyncBusy=false;}
}
async function refreshCoreBoard(options={}){
 const generation=_workspaceBusinessGeneration,token=workspaceAccountCacheToken();
 if(_coreBoardRefreshPromise?.scope===`${generation}:${token}`)return _coreBoardRefreshPromise;
 const pending=(async()=>{
  void refreshWorkspaceNavigation().catch(error=>{if(generation===_workspaceBusinessGeneration&&token===workspaceAccountCacheToken()){S.coreTeamError=error.message||'员工列表没有载入';if(!S.booting)render();}});
  if(RunTeamsHost.session.workspace(S))throw new Error('当前工作区暂时无法加载工作记录，请稍后重试。');
  try{await refreshDeviceWorkDirectory({board:true});}
  catch(error){if(generation===_workspaceBusinessGeneration&&token===workspaceAccountCacheToken())S.deviceWorkError=error.message||'本机工作暂时无法读取。';throw error;}
  if(generation!==_workspaceBusinessGeneration||token!==workspaceAccountCacheToken())return;
  // Only actual device work belongs to the personal board. A cloud catalog
  // failure cannot replace it or infer success/emptiness in the asset domain.
  S.coreWorkflows=mergeDeviceWorkflows([]);
  const selectedId=S.sel?.type==='core-workflow'?Number(S.sel.id):S.sel?.type==='core-employee-run'?Number(S.sel.workflowId):0;
  const summary=(S.coreWorkflows||[]).find(item=>Number(item.id)===selectedId);
  if(summary?.summary_only){
   const detail=await api(`/api/core/workflows/${selectedId}`);
   if(detail.error)throw new Error(detail.error);
   if(generation!==_workspaceBusinessGeneration||token!==workspaceAccountCacheToken())return;
   S.coreWorkflows=S.coreWorkflows.map(row=>Number(row.id)===selectedId?detail:row);
   if(S.sel?.type==='core-workflow')updateDetailWorkspace({...S.sel,workflow:detail});
   else if(S.sel?.type==='core-employee-run'){const run=detail.employee_runs?.find(row=>Number(row.id)===Number(S.sel.id));if(run)updateDetailWorkspace({...S.sel,workflow:detail,run});}
  }
  return {employees:RunTeamsEmployeeDirectory.assets(),workflows:S.coreWorkflows,executor:S.coreExecutor};
 })();
 pending.scope=`${generation}:${token}`;_coreBoardRefreshPromise=pending;try{return await pending;}finally{if(_coreBoardRefreshPromise===pending){_coreBoardRefreshPromise=null;if(generation===_workspaceBusinessGeneration&&token===workspaceAccountCacheToken()&&!S.booting)render();}}
}
async function refreshCoreTeam(options={}){
 const generation=_workspaceBusinessGeneration,token=workspaceAccountCacheToken();
 const pending=RunTeamsEmployeeDirectory.refresh(options);
 S.coreTeamLoading=RunTeamsEmployeeDirectory.isLoading();
 if(!S.booting)refreshBotList();
 try{return await pending;}
 catch(error){if(generation===_workspaceBusinessGeneration&&token===workspaceAccountCacheToken())S.coreTeamError=error.message||'员工目录没有载入';throw error;}
 finally{if(generation===_workspaceBusinessGeneration&&token===workspaceAccountCacheToken()){
  S.coreTeamLoading=RunTeamsEmployeeDirectory.isLoading();
  if(!S.booting)refreshBotList();
 }}
}

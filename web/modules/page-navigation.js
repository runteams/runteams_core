/* Page addresses: reading, writing and applying routes, and the first page shown. */
async function restoreDeviceChatRoute(){
  if(RunTeamsHost.session.workspace(S)||!/^[0-9][a-z][a-z0-9]{6}$/.test(new URL(location.href).searchParams.get('chat')||''))return;
  const scope=workspaceAccountCacheToken(),generation=_workspaceBusinessGeneration;
  const value=await api('/api/device/page-ids');
  const navText=(key,fallback)=>globalThis.RunTeamsLocale?.t?.('pageNavigation.'+key,{},fallback)||fallback;
  if(scope!==workspaceAccountCacheToken()||generation!==_workspaceBusinessGeneration||RunTeamsHost.session.workspace(S))throw Object.assign(new Error(navText('accountChanged','账户已切换，请重新打开链接。')),{code:'workspace_account_changed'});
  if(value.error||!RunTeamsHost.session.acceptsReceipt(S,value))throw new Error(value.error||navText('localIdentityMismatch','本地数据身份不匹配，请重新加载。'));
  RunTeamsRoutes.installDevice(value.items,scope);deviceChatRemember(value);
}
function appRouteLocation(){return RunTeamsRoutes.toInternal(location.href);}
function appRouteInput(value){try{return RunTeamsRoutes.toInternal(value);}catch(error){return new URL(value,location.origin);}}
function publicAppRoute(value){return RunTeamsRoutes.toPublic(value);}
function parseRailRoute(query){
  // 左侧导航状态由当前应用状态管理，不再写入团队路由查询参数。
  let value=String(query.get("chat")||"").trim();
  let resolved=null;try{if(RunTeamsRoutes.ready)resolved=appRouteLocation();}catch(error){}
  if(resolved&&/^(?:[a-z][a-z0-9]{7}|[0-9][a-z][a-z0-9]{6})$/.test(value))value=resolved.searchParams.get("chat")||"";
  const navTab=S.railNavTab==="bots"?"bots":"team";
  if(value==="new")return {mode:"assistant",chat:"new",navTab};
  if(/^\d+$/.test(value))return {mode:"assistant",chat:Number(value),navTab};
  if(/^[a-z][a-z0-9]{7}$/.test(value))return {mode:"assistant",chat:value,navTab};
  return {mode:"navigation",chat:null,navTab};
}

function parseAppRoute(){
  try{return RunTeamsRoutes.resolve(location.href);}
  catch(error){return {kind:"invalid",error:error.message};}
}

function bootSkeletonKind(route){return RunTeamsBoot.normalizeKind(route);}
function bootRailSkeleton(navTab){return RunTeamsBoot.railSkeleton(navTab||parseRailRoute(new URLSearchParams(location.search)).navTab);}

function renderBootShell(route,error){
 if(RunTeamsHost.lifecycle.renderBootShell)return RunTeamsHost.lifecycle.renderBootShell(route,error);
 const app=document.getElementById('app'),rail=parseRailRoute(new URLSearchParams(location.search)),width=S.railCollapsed?0:RAIL_DEFAULT_WIDTH;
 const composer=RunTeamsStaticPages.captureComposer(app);delete app._sig;
 app.innerHTML=`<div class="body product-shell boot-body ${S.railCollapsed?'rail-collapsed ':''}" data-workspace-tabs-empty="false" style="grid-template-columns:${width}px 1fr 0">${bootRailSkeleton(rail.navTab)}${RunTeamsBoot.tabsSkeleton({scope:S.localLibrary?.library_id,verified:true})}<div class="mid" id="rgMid">${RunTeamsBoot.pagePending(route,{error,boot:true})}</div><div id="rgDrawer"></div></div>`;
 RunTeamsStaticPages.restoreComposer(composer,app);
}
async function boot(options={}){const result=await RunTeamsHost.lifecycle.boot(options,{state:S,render,newConversation:newRailConversationPanel,restoreAppearance:accountRestoreDesktopAppearance,restoreWorkspace:(savedWindows,savedDrafts)=>{S.workspaceWindows=loadWorkspaceWindows(savedWindows);S.conversationPanelDrafts=loadConversationPanelDrafts(savedDrafts);},restoreDraft:restoreConversationPanelDraft,restoreSettings:accountSettingsRestoreRoute,captureDraft:captureConversationPanelDraft,loadModels:()=>modelChannelData().configuration(true,{progressive:true,onCatalog:()=>{if(!S.booting){if(!initializeNewConversationModel(S.conversationPanel))normalizeConversationModelConfig(S.conversationPanel);if(S.modelCatalogReady&&!S._modelCatalogPendingIds?.size&&(S.settingsPreferencesState==='ready'||S.localLibrary))saveModelCatalogSnapshot(S.modelCatalog);render();}}}),loadChats:refreshDeviceDirectory,loadEmployees:refreshCoreTeam,loadPipelines:refreshPipelineAssets,remember:deviceChatRemember,normalize:()=>normalizeConversationModelConfig(S.conversationPanel),route:()=>RunTeamsRoutes.preview(location.href),openDocuments:()=>openDocs({route:false,folder:new URLSearchParams(location.search).get('folder')||''}),openTrash:()=>openTrash({route:false}),openRoute:()=>applyAppRoute({initial:true})});return result;}

function currentRailRouteValue(){if(activeRailMode()!=="assistant")return null;const panel=S.conversationPanel;return panel&&panel.id!=null?String(panel.id):"new";}
function currentRailIntent(){const panel=S.conversationPanel;if(!panel||panel.id!=null)return "";return conversationIs(panel,"pipeline","create")?"pipeline-create":"";}
function routeWithRailNavTab(url){const target=appRouteInput(url),botMatch=target.pathname.match(/^\/bots\/(\d+)$/);if(botMatch)return botRoute(Number(botMatch[1]),target.searchParams.get("chat")||"new");target.searchParams.delete("view");const query=target.searchParams.toString();return publicAppRoute(target.pathname+(query?`?${query}`:"")+target.hash);}
function botRoute(employeeId,chat="new"){if(chat&&chat!=="new")return publicAppRoute("/chat/"+chat);const target=new URL(`/bots/${encodeURIComponent(Number(employeeId)||0)}`,location.origin);if(chat!=null&&chat!=="")target.searchParams.set("chat",String(chat));return publicAppRoute(target.pathname+(target.searchParams.toString()?`?${target.searchParams}`:""));}
function routeWithRailState(url,chat){
  const target=appRouteInput(url),botMatch=target.pathname.match(/^\/bots\/(\d+)$/);
  const thread=target.pathname.match(/^\/(?:employees|pipelines)\/[0-9][a-z][a-z0-9]{6}\/chats\/([1-9][0-9]*)$/);
  if(thread){
    if(chat!=null&&String(chat)!==thread[1])target.pathname=chat==='new'?'/chat/new':'/chat/'+Number(chat);
    target.searchParams.delete('chat');
    return publicAppRoute(target.pathname+target.search+target.hash);
  }
  if(/^\/(?:employees|pipelines)\/[0-9][a-z][a-z0-9]{6}$/.test(target.pathname)){
    if(target.pathname.startsWith('/pipelines/')&&chat&&chat!=='new')target.pathname='/chat/'+Number(chat);
    target.searchParams.delete('chat');
    return publicAppRoute(target.pathname+target.search+target.hash);
  }
  if(botMatch){const value=arguments.length>1?chat:currentRailRouteValue();return botRoute(Number(botMatch[1]),value==null?"new":value);}
  const value=arguments.length>1?chat:currentRailRouteValue(),intent=value==="new"?currentRailIntent():"",standalone=/^\/chat\/(?:new|\d+)\/?$/.test(target.pathname);
  target.searchParams.delete("chat");target.searchParams.delete("intent");target.searchParams.delete("view");
  if(standalone){
    if(value!=null&&value!=="")target.pathname=value==="new"?"/chat/new":`/chat/${encodeURIComponent(String(value))}`;
    if(target.pathname.replace(/\/$/,"")!=="/chat/new")target.searchParams.delete("purpose");
  }else if(value!=null&&value!=="")target.searchParams.set("chat",String(value));
  if(intent)target.searchParams.set("intent",intent);
  const query=target.searchParams.toString();return publicAppRoute(target.pathname+(query?`?${query}`:"")+target.hash);
}
function syncRailRoute(chat,replace=true){
  const current=parseAppRoute();
  if(current.ownerPath&&String(current.id)===String(chat))return;
  const standalone=/^\/chat\/(?:new|\d+)\/?$/.test(appRouteLocation().pathname);setAppUrl(standalone&&chat!=null?chat==="new"?conversationNewRoute(S.conversationPanel?.context?.purpose):`/chat/${Number(chat)}`:routeWithRailState(location.pathname+location.search,chat),replace);}

function setAppUrl(url,replace,options={}){
  const settingsOpen=typeof document!=='undefined'&&document.getElementById?.('settingsWorkspace')?.classList?.contains('account-settings-page');
  if(settingsOpen){const target=accountSettingsApplyRoute(new URL(url,location.origin),S.settingsTab);url=target.pathname+target.search+target.hash;}
  const sequence=++_pageUrlSequence,generation=_workspaceBusinessGeneration;
  const stillCurrent=()=>sequence===_pageUrlSequence&&generation===_workspaceBusinessGeneration&&(!options.switchToken||options.switchToken===_workspaceSwitchSequence);
  const commit=()=>{
    if(!stillCurrent())return false;
    const target=appRouteInput(url),bot=target.pathname.match(/^\/bots\/(\d+)\/?$/);
    const detail=bot?new URL(botRoute(Number(bot[1]),target.searchParams.get("chat")||"new"),location.origin):null;
    if(detail&&target.searchParams.get('results')==='1')for(const key of ['results','workflow','item','delivery'])if(target.searchParams.has(key))detail.searchParams.set(key,target.searchParams.get(key));
    if(detail&&settingsOpen)accountSettingsApplyRoute(detail,S.settingsTab);
    const canonical=publicAppRoute(detail?detail.pathname+detail.search:url),current=location.pathname+location.search+location.hash;
    if(current!==canonical){history[replace?"replaceState":"pushState"]({runteams:true},"",canonical);RunTeamsShell.recordNavigation(replace);}
    return true;
  };
  try{return commit();}catch(error){
    // A freshly saved object may not yet be present in the disposable index.
    // Personal local links must reload the verified device index, not the
    // cloud asset index, which cannot supply local chats or documents.
    const target=appRouteInput(url),localTarget=!RunTeamsHost.session.workspace(S)&&(/(?:^\/chat|^\/(?:employees|pipelines)\/[0-9][a-z][a-z0-9]{6}\/chats)\/[1-9][0-9]*\/?$/.test(target.pathname)||/\/chats\/[0-9][a-z][a-z0-9]{6}\/?$/.test(target.pathname)||/\/documents\/local-[a-f0-9]{32}\/?$/.test(target.pathname)||/^[0-9][a-z][a-z0-9]{6}$/.test(target.searchParams.get('chat')||''));
    const read=localTarget?refreshDeviceDirectory({identityOnly:true}):RunTeamsHost.routes.readIndex?.({force:true});
    return Promise.resolve(read).then(()=>commit()).catch(problem=>{
      if(stillCurrent()){if(options.onError)options.onError(problem);else toast(problem.message||'页面链接暂时无法更新，请重试。','err');}
      return false;
    });
  }
}

async function applyRailRouteState(rail,options={}){
  const switchToken=Number(options.workspaceSwitchToken)||0,switchCurrent=()=>!switchToken||switchToken===_workspaceSwitchSequence;
  const routeCurrent=options.routeCurrent||(()=>true);
  if(!switchCurrent()||!routeCurrent())return;
  const state=rail&&rail.mode==="assistant"?rail:{mode:"navigation",chat:null};
  syncRailWidthForMode(state.mode);S.railMode=state.mode;saveRailLayout();
  if(state.mode!=="assistant"){S.railRouteHydrating=false;render();if(switchToken&&switchCurrent()&&_workspaceSwitchTarget===workspaceCurrentKey())_workspaceSwitchTarget="";return;}
  if(state.chat==="new"){
    if(S.conversationPanel?.loading)++_conversationPanelLoadSequence;
    captureConversationPanelDraft();const intent=new URLSearchParams(location.search).get("intent")||"",creatingPipeline=intent==="pipeline-create",pid=creatingPipeline?null:(null);S.conversationPanel=newRailConversationPanel(creatingPipeline?null:RunTeamsRoutes.preview(location.href).purpose);if(creatingPipeline)S.conversationPanel.context={context_type:"pipeline",intent:"create"};restoreConversationPanelDraft();hostConversationInRail(S.conversationPanel,{save:false});S.railRouteHydrating=false;render();if(switchToken&&switchCurrent()&&_workspaceSwitchTarget===workspaceCurrentKey())_workspaceSwitchTarget="";return;
  }
  const deferInitialRender=options.initial===true;
  // 工作区切换期间由这里统一提交最后一次 render，避免旧对话请求完成时抢先重绘。
  await loadConversationPanelSession(state.chat,{railHosted:true,focus:options.focus!==false,render:switchToken?false:!deferInitialRender});
  if(!switchCurrent())return;
  if(deferInitialRender){S.railRouteHydrating=false;render();}
  else if(switchToken){render();}
  if(switchToken&&switchCurrent()&&_workspaceSwitchTarget===workspaceCurrentKey())_workspaceSwitchTarget="";
}
async function applyAppRoute(options={}){
  if(typeof accountSettingsRestoreRoute==='function'&&accountSettingsRestoreRoute()){
    if(!options.initial)return;
    options={...options,focus:false};
  }
  const taskReturn=options.taskReturn||S.docReader?.taskReturn;
  const measurement=RunTeamsRequests.startPage(parseAppRoute());
  const sequence=++_routeSequence,switchToken=Number(options.workspaceSwitchToken)||0,routeCurrent=()=>sequence===_routeSequence&&(!switchToken||switchToken===_workspaceSwitchSequence);
  if(!switchToken&&S.workspaceSwitchPending){++_workspaceSwitchSequence;_workspaceSwitchTarget="";workspaceFinishSwitchPending();}
  try{
  if(S.surface==='team-goals'&&!String(RunTeamsRoutes.preview(location.href).kind).startsWith('team'))RunTeamsTeams.leave();
  try{if(!(['source-pipeline','employee-work','team','team-new','team-edit','team-goal'].includes(RunTeamsRoutes.preview(location.href).kind)||RunTeamsHost.routes.independent(location.href)||RunTeamsRoutes.ready&&(RunTeamsRoutes.isDeviceRoute?.(location.href)||!RunTeamsHost.session.workspace(S)&&(RunTeamsRoutes.preview(location.href).kind==='chat-new'||RunTeamsRoutes.preview(location.href).kind==='docs'&&!RunTeamsRoutes.preview(location.href).documentId))))await RunTeamsHost.routes.readIndex?.({loadedIndexScope:options.loadedIndexScope});if(!routeCurrent())return;await restoreDeviceChatRoute();if(!routeCurrent())return;appRouteLocation();}catch(error){if(!routeCurrent())return;if(S.workspaceSwitchPending){Object.assign(S.workspaceSwitchPending,{cold:true,painted:false,error});workspacePaintSwitch(S.workspaceSwitchPending);return;}const token=++_routeSequence;captureConversationPanelDraft();leaveConversationModeForPage();S.pageTransition={token,error:error.message};S.railRouteHydrating=false;render();return;}
  if(S.workspaceSwitchPending)workspaceFinishSwitchPending();
  const route=parseAppRoute(),query=appRouteLocation().searchParams,rail=parseRailRoute(query);if(!routeCurrent())return;if(route.assistant&&rail.mode!=="assistant"){rail.mode="assistant";rail.chat="new";}const initialRailHydration=options.initial===true&&rail.mode==="assistant";S.railRouteHydrating=initialRailHydration;
  const targetWorkspaceKey=workspaceKeyFromRoute(route);
  const folderMatches=targetWorkspaceKey!=='docs:list'||(query.get('folder')||'')===(_workspaceStateByKey.get(targetWorkspaceKey)?.docsFolder||'');
  if(!options.initial&&!options.pipelineVersion&&route.kind!=="chat"&&!query.has("results")&&targetWorkspaceKey&&targetWorkspaceKey!==S.activeWorkspaceKey&&folderMatches&&_workspaceStateByKey.has(targetWorkspaceKey)){
    workspaceCaptureCurrent({beforeRoute:true});workspaceRestoreSnapshot(targetWorkspaceKey,{switchToken,taskReturn});if(!routeCurrent())return;
    await RunTeamsHost.routes.restored(route,routeCurrent);if(!routeCurrent())return;
    if(route.kind==='source-pipeline')return;
    await applyRailRouteState(rail,{focus:false,initial:initialRailHydration,workspaceSwitchToken:switchToken,routeCurrent});if(!routeCurrent())return;return;
  }
  if(query.has("view")){const clean=appRouteLocation();clean.searchParams.delete("view");setAppUrl(clean.pathname+(clean.searchParams.toString()?`?${clean.searchParams}`:""),true);}
  closePop();
  if(route.kind!=="design-system")applyAccountTheme(S.account.theme);
  if(route.kind==="home"){setAppUrl(routeWithRailState("/chat/new",null),true);return applyAppRoute(options);}
  if(route.kind==="design-system"){
    cancelPageTransition();
    clearConversationAttachments("chat");clearConversationCapabilities("chat");S.surface="design-system";S.chatId=null;S.chatMode="";resetDetailWorkspace();applyAccountTheme(route.theme);
    render();await applyRailRouteState(rail,{focus:false,initial:initialRailHydration,workspaceSwitchToken:switchToken,routeCurrent});if(!routeCurrent())return;return;
  }
  if(route.kind==="employee-work"){
    try{await RunTeamsEmployeeDirectory.openPage(route.pageId,routeCurrent);}
    catch(error){
      if(!routeCurrent())return;
      leaveConversationModeForPage();resetDetailWorkspace();S.surface='team';
      S.pageTransition={token:_routeSequence,error:error.message,missingEmployee:error.code==='employee_page_missing'};
      S.railRouteHydrating=false;render();
    }
    return;
  }
  if(route.kind==="source-pipeline"){
    await RunTeamsSourcePipelines.openRoute(route,options.pipelineVersion);return;
  }

  if(route.kind==="source-pipeline-new"){
    await RunTeamsSourcePipelines.newPipeline();return;
  }
  if(["team","team-new","team-edit","team-goal"].includes(route.kind)){
    await RunTeamsTeams.openRoute(route);
    await applyRailRouteState(rail,{focus:false,initial:initialRailHydration,workspaceSwitchToken:switchToken,routeCurrent});return;
  }
  if(await RunTeamsHost.routes.apply(route,{rail,routeCurrent,initialRailHydration,switchToken}))return;
  if(route.kind==="docs"){
    S.docsMode="documents";
    if(route.documentId){
      const detail=!route.revisionId&&options.localDocument?.id===route.documentId?options.localDocument.detail:null;
      await openDocumentReaderById(route.documentId,{route:false,preserveStack:false,anchor:route.anchor||"",revisionId:route.revisionId,isCurrent:routeCurrent,detail});
    }else{
      await openDocs({route:false,folder:query.get('folder')||''});
    }
    if(routeCurrent())await applyRailRouteState(rail,{focus:false,initial:initialRailHydration,workspaceSwitchToken:switchToken,routeCurrent});if(!routeCurrent())return;return;
  }
  if(route.kind==="trash"){
    await openTrash({route:false});if(routeCurrent())await applyRailRouteState(rail,{focus:false,initial:initialRailHydration,workspaceSwitchToken:switchToken,routeCurrent});if(!routeCurrent())return;return;
  }
  if(route.kind==="chat"){
    const session=options.deviceSession?.id===route.id?options.deviceSession:await readConversationSession(route.id);
    if(!routeCurrent())return;
    const navText=(key,fallback)=>globalThis.RunTeamsLocale?.t?.('pageNavigation.'+key,{},fallback)||fallback;
    if(!session?.id||session.error)throw Error(session?.error||navText('chatMissing','这段对话已不存在'));
    const owner=session.owner_path||'';
    if(route.ownerPath!==owner)throw Error(navText('chatOwnerMismatch','这段对话不属于链接中的员工或团队。'));
    RunTeamsStaticPages.rememberPipelineChatView(session);
    if(owner&&session.context?.source_pipeline_workspace&&!session.context.source_pipeline_discussion){
      await RunTeamsSourcePipelines.openRoute({pageId:owner.split('/').pop(),session});return;
    }
    if(options.initial){
      await window.RunTeamsReplyContent?.prepareHistory?.(session.messages);
      if(!routeCurrent())return;
    }
    await openRailConversationSession(route.id,{session,ownerPath:owner,forceWorkspace:true,replace:true,focus:options.focus!==false});
    if(routeCurrent()&&Number(query.get('workflow'))){
      if(query.get('results')==='1')await openContextResults({workflow_id:Number(query.get('workflow'))},{item:query.get('item')||'',delivery:query.get('delivery')||''});
      else await workItemOpenTask(Number(query.get('workflow')));
    }else if(routeCurrent()&&query.get('results')==='1'){
      const scope=RunTeamsWorkRecords.scopeForPanel();
      if(scope&&!query.get('item')&&!query.get('delivery'))RunTeamsAssetOverview.openEmployeeActivity();
      else if(scope)await openContextResults(scope,{item:query.get('item')||'',delivery:query.get('delivery')||''});
    }
  }
  else await newRailChat({forceWorkspace:true,replace:true,restoreDraft:true,context:route.purpose==='create-employee'?{context_type:'general',intent:'general',purpose:route.purpose}:undefined,focus:options.focus!==false});
  if(!routeCurrent())return;
  if(switchToken&&_workspaceSwitchTarget&&routeCurrent())_workspaceSwitchTarget="";
  S.railRouteHydrating=false;
  render();
  }catch(error){
    if(!routeCurrent())return;
    if(options.initial)throw error;
    if(switchToken){workspaceFinishSwitchPending();_workspaceSwitchTarget='';}
    S.pageTransition={token:sequence,error:error.message};S.railRouteHydrating=false;render();
  }finally{RunTeamsRequests.finishPage(measurement,S.pageTransition?.error?'error':'settled');}
}

function deviceConversationBootKind(value){
  const target=new URL(RunTeamsRoutes.unmount(value),location.origin),query=target.searchParams;
  if(/^(?:\/(?:employees|pipelines)\/[0-9][a-z][a-z0-9]{6})?\/chats\/[0-9][a-z][a-z0-9]{6}$/.test(target.pathname))return 'existing';
  if(!/^\/chats\/new\/?$/.test(target.pathname)||![...query].every(([key,value])=>key==='settings'||key==='chat'||key==='purpose'&&value==='create-employee'))return '';
  const chat=query.get('chat');
  return !chat||chat==='new'?'new':'';
}
function deviceDocumentBootKind(value){
  const target=new URL(RunTeamsRoutes.unmount(value),location.origin);
  return target.pathname==='/documents'?'list':/^\/documents\/local-[a-f0-9]{32}$/.test(target.pathname)?'existing':'';
}

function leaveConversationModeForPage(){
  if(activeRailMode()!=="assistant")return;
  captureConversationPanelDraft();S.railMode="navigation";S._pendingRailMode="";S.railCollapsed=false;saveRailLayout();
}
async function openDefaultWorkspace(options={}){if(options.route!==false)workspaceCaptureCurrent();return newRailChat({forceWorkspace:true,replace:options.replace!==false});}
function openRailSettings(event){const anchor=(_accountMenuAnchor?.isConnected===false?null:_accountMenuAnchor)||document.querySelector("#rgRail .railfoot")||event?.currentTarget;openSettingsPage('general',{returnFocus:anchor});}
async function openTrash(options={}){

  if(options.route!==false)workspaceCaptureCurrent();
  leaveConversationModeForPage();RunTeamsHost.settings.closeMenu();clearConversationAttachments("chat");clearConversationCapabilities("chat");S.surface="trash";S.chatId=null;S.chatMode="";resetDetailWorkspace();
  if(options.route!==false)setAppUrl(routeWithRailState("/trash"),!!options.replace);
  cancelPageTransition();const generation=_workspaceBusinessGeneration,pending=refreshTrash(),sequence=_trashRefreshSequence;render();
  try{
    await pending;
  }catch(error){}finally{if(generation===_workspaceBusinessGeneration&&sequence===_trashRefreshSequence&&S.surface==='trash')render();}
}

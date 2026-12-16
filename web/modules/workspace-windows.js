/* Workspace tabs: window identity, snapshots, switching, dragging and closing. */
function workspaceOverlayNodes(){return {modal:document.getElementById("modalHost"),child:document.getElementById("childModalHost")};}
function workspaceCaptureOverlays(key){if(!key)return;_workspaceOverlayByKey.set(key,workspaceOverlayNodes());}
function workspaceRestoreOverlays(key){
  document.getElementById("modalHost")?.remove();
  document.getElementById("childModalHost")?.remove();
  const overlays=_workspaceOverlayByKey.get(key);if(!overlays)return;
  [overlays.modal,overlays.child].forEach(node=>{if(node)document.body.appendChild(node);});
}
function workspaceRouteFromLocation(){
  const url=appRouteLocation();
  const botMatch=url.pathname.match(/^\/bots\/(\d+)$/);
  if(botMatch)return publicAppRoute(botRoute(Number(botMatch[1]),url.searchParams.get("chat")||"new"));
  // 助手窗口的 chat/intent/view 是窗口身份的一部分。删除它们会让不同员工
  // 对话在冷启动或快照缺失时都退回同一个团队，恢复时就会串到别的窗口。
  const preserveAssistantRoute=S.railMode==="assistant"||url.searchParams.has("chat");
  if(!preserveAssistantRoute)["chat","intent","view"].forEach(key=>url.searchParams.delete(key));
  const route=parseAppRoute(),allowed=route.kind==="docs"?["document","item","folder","revision"]:route.kind==="design-system"?["theme"]:RunTeamsHost.shell.routeQuery(route);
  if(route.kind==="chat-new")allowed.push("purpose");
  if(preserveAssistantRoute)allowed.push("chat","intent","view");
  [...url.searchParams.keys()].forEach(key=>{if(!allowed.includes(key))url.searchParams.delete(key);});
  return publicAppRoute(url.pathname+(url.searchParams.toString()?`?${url.searchParams}`:"")+url.hash);
}
function workspaceKeyFromRoute(route){
  const value=route||parseAppRoute(),kind=value.kind;
  if(kind==="home")return "home";
  if(kind==="chat-new")return conversationNewWindowKey(value.purpose);
  if(kind==="chat")return `chat:${value.id}`;

  if(kind==="source-pipeline")return 'pipeline:'+value.pageId;
  if(kind==="source-pipeline-new")return "pipeline:draft";
  if(kind==="team"||kind==="team-goal")return 'team:'+value.teamKey;

  if(kind==="docs")return value.documentId?documentWindowKey(value.documentId,value.revisionId):"docs:list";
  const contributed=RunTeamsHost.shell.windowKey(value);if(contributed!==undefined)return contributed;
  if(["trash","design-system"].includes(kind))return kind;
  return null;
}
function documentWindowKey(id,revisionId){return `document:${RunTeamsRoutes.documentRootId(id)}${revisionId?`-${revisionId}`:""}`;}
function workspaceCurrentKey(){
 if(S.surface==='source-pipeline')return RunTeamsSourcePipelines.key(S.sourcePipelineWorkspace?.reference)||workspaceKeyFromRoute();
 if(activeRailMode()==='assistant'&&S.conversationPanel)return S.conversationPanel.id!=null?`chat:${S.conversationPanel.id}`:conversationNewWindowKey(S.conversationPanel.context?.purpose);
 const key=workspaceKeyFromRoute();if(key==='home')return null;
 if(S.surface==='docs'&&S.docReader?.doc?.id)return documentWindowKey(S.docReader.workspaceDocumentId||S.docReader.doc.id,S.docReader.revisionId);
 return key||(String(S.surface||'workspace'));
}
function workspaceEmployeeWindowIdentity(key){
 const match=String(key||'').match(/^chat:([1-9][0-9]*)$/);if(!match)return null;
 const id=match[1],directory=typeof RunTeamsEmployeeDirectory==='undefined'?null:RunTeamsEmployeeDirectory;
 const panels=[S.conversationPanel,S.conversationPanelsByChat?.[id],_workspaceStateByKey.get(key)?.conversationPanel,(S.chats||[]).find(row=>String(row.id)===id)];
 for(const panel of panels){
  if(!panel||String(panel.id)!==id)continue;
  const identity=RunTeamsEmployeeWindows.identity(panel,S,directory?.forPanel?.(panel)?.record);
  if(identity)return identity;
  if(panel===S.conversationPanel&&!panel.loading&&!panel.error&&panel.kind)return null;
 }
 const saved=(S.workspaceWindows||[]).find(row=>row.key===key);
 if(!saved?.employeeReference)return null;
 const panel={kind:'general',employee_binding:{reference:saved.employeeReference,name:saved.employeeName}};
 return RunTeamsEmployeeWindows.identity(panel,S,directory?.forPanel?.(panel)?.record);
}
function workspaceUpsertWindow(descriptor){
 const panel=S.conversationPanel;
 if(descriptor.key==='chat:'+panel?.id&&panel.kind&&!panel.loading&&!panel.error&&!workspaceEmployeeWindowIdentity(descriptor.key)){
  const {employeeReference,employeeName,...plain}=descriptor;descriptor=plain;
 }
 const rows=S.workspaceWindows||[],index=rows.findIndex(row=>row.key===descriptor.key);
 const next=index<0?[...rows,descriptor]:rows.map((row,i)=>i===index?descriptor:row);
 S.workspaceWindows=RunTeamsEmployeeWindows.coalesce(next,descriptor.key,row=>workspaceEmployeeWindowIdentity(row.key));
}
function workspaceFallbackWindowTitle(key,existing){const contributed=RunTeamsHost.shell.windowDisplay(key);if(contributed)return {title:contributed.title,titleKey:contributed.titleKey||''};
  const text=String(key||""),title=value=>typeof value==='string'&&value.trim()?value:'',saved=title(existing?.title);
  if(text==="chat:new:create-employee")return {title:"创建员工",titleKey:"shell.createEmployee"};
  if(text.startsWith("team:")){
    const name=globalThis.RunTeamsTeams?.teamName(text.slice(5))||(existing?.titleKey?'':saved);
    return name?{title:name,titleKey:''}:{title:'团队',titleKey:'pipelineBoard.pipeline'};
  }
  if(text.startsWith("chat:new")){const panel=S.conversationPanel;const resolved=panel?.id==null&&!panel?.loading&&!panel?.error?title(panel?.title)||saved||"新对话":saved||"新对话";return {title:resolved,titleKey:resolved==="新对话"?"shell.tabNewChat":""};}
  if(/^chat:\d+$/.test(text)){
    const employee=workspaceEmployeeWindowIdentity(text);if(employee)return {title:employee.name||'员工',titleKey:''};
    const id=text.slice(5),row=(S.chats||[]).find(item=>String(item.id)===id),current=String(S.conversationPanel?.id)===id?S.conversationPanel:null;
    const panels=[current,S.conversationPanelsByChat?.[id],_workspaceStateByKey.get(text)?.conversationPanel].filter(panel=>panel&&String(panel.id)===id&&!panel.loading&&!panel.error);
    const confirmed=title(row?.title)||panels.map(panel=>title(panel.title)).find(Boolean)||'';
    // Loading/error panels carry presentation labels, not new window names.
    // Do not persist them over the last confirmed title during a switch.
    const windowTitle=current&&(current.loading||current.error)?saved||confirmed||"对话":confirmed||saved||"对话";
    const placeholder=row?isDefaultChatTitle(row):!confirmed&&existing?.titleKey==="shell.newChat";
    return {title:windowTitle,titleKey:placeholder&&windowTitle==="新对话"?"shell.newChat":windowTitle==="对话"?"shell.tabChat":""};
  }

  return ({"docs:list":{title:"文档",titleKey:"documentList.title"},"trash":{title:"垃圾箱",titleKey:"trash.title"},"design-system":{title:"设计系统",titleKey:"shell.designSystem"}}[text]||{title:"工作区",titleKey:"shell.mode.team"});
}
function workspaceWindowTitle(key,existing){
  if(/^pipeline:(?!draft$)/.test(key)){
    const id=key.slice(9),workspace=S.sourcePipelineWorkspace;
    const name=(workspace?.routeEntry?.page_id===id?workspace.data?.name:'')||
      RunTeamsSourcePipelines.items().find(row=>row.page_id===id)?.name||
      (existing?.titleKey?'':existing?.title);
    return name?{title:name,titleKey:''}:{title:'团队',titleKey:'pipelineBoard.pipeline'};
  }
  if(!key.startsWith("document:"))return workspaceFallbackWindowTitle(key,existing);
  const id=key.slice(9),reader=S.docReader;
  const doc=reader&&documentWindowKey(reader.workspaceDocumentId||reader.doc?.id,reader.revisionId)===key?reader.doc:null;
  if(doc?.task_input||doc?.work_artifact)return documentDisplayTitle(doc);
  const row=docsById(id);
  const title=[row?.title,row?.name,doc?.title,doc?.name].find(value=>typeof value==='string'&&value.trim());
  if(title)return {title,titleKey:''};
  if(existing?.title&&(!existing.titleKey||(!doc&&!row)))return {title:existing.title,titleKey:existing.titleKey||''};
  return {title:'文档',titleKey:'documentReader.tabFallback'};
}
function synchronizeWorkspaceWindowIdentities(){
 if(!Array.isArray(S.workspaceWindows))return false;
 // Older Local tabs used the artifact ID of whichever revision opened the editor.
 const canonical=S.workspaceWindows.map(row=>{
  const match=/^document:(\d+)(?:-(\d+))?$/.exec(row.key);
  if(!match)return row;
  const key=documentWindowKey(match[1],match[2]);
  return key===row.key?row:{...row,key};
 });
 const rows=RunTeamsEmployeeWindows.coalesce(canonical,S.activeWorkspaceKey,row=>workspaceEmployeeWindowIdentity(row.key));
 if(JSON.stringify(rows)===JSON.stringify(S.workspaceWindows))return false;
 S.workspaceWindows=rows;saveWorkspaceWindows();return true;
}
function workspaceIconForKey(key){const contributed=RunTeamsHost.shell.windowDisplay(key);if(contributed)return contributed.icon;
  const text=String(key||"");

  if(text.startsWith("pipeline:")||text.startsWith("team:"))return "flow";
  if(text.startsWith("document:")||text==="docs:list")return "doc";
  return ({trash:"trash","design-system":"spark"}[text]||"square-pen");
}
function workspaceWindowEmployee(key){
 const match=String(key||'').match(/^chat:(\d+)$/);if(!match)return null;
 // Summaries need not carry employee identity. Retain the exact chat's full
 // panel when another window becomes active, without fetching inactive chats.
 const panels=[S.conversationPanel,S.conversationPanelsByChat?.[match[1]],_workspaceStateByKey.get(key)?.conversationPanel,(S.chats||[]).find(row=>String(row.id)===match[1])].filter(panel=>panel&&String(panel.id)===match[1]);
 for(const panel of panels){const employee=RunTeamsEmployeeDirectory.forPanel(panel)?.record;if(employee)return employee;}
 // A frozen binding can supply display identity while the catalog is unreadable;
 // it does not make that employee available for any action.
 for(const panel of panels){
  const binding=panel.employee_binding,ref=binding?.reference;
  if(binding?.schema!=='runteams.bound-employee/v1'||!binding.name||!RunTeamsEmployeeDirectory.referenceKey(ref))continue;
  if(RunTeamsEmployeeWindows.identity(panel,S,binding))return binding;
 }
 return null;
}
function workspaceWindowIconImage(key,employee=workspaceWindowEmployee(key)){
 if(!/^chat:\d+$/.test(String(key||'')))return '';
 const image=employee?workerAvatarSrc(employee.avatar||DEFAULT_EMPLOYEE_AVATAR,employee):(S.workspaceWindows||[]).find(row=>row.key===key)?.iconImage;
 // Only existing local avatar assets may be restored from display snapshots.
 return typeof image==='string'&&/^\/(?:worker-avatars\/colleague\/[a-z0-9-]+\.svg|ui\/avatars\/[a-z0-9-]+\.svg|api\/worker-avatar\/upload\/[a-f0-9]{64}\.webp)$/.test(image)?image:'';
}
function workspaceIconMarkupForKey(key){
 const employee=workspaceWindowEmployee(key);if(employee)return workerAvatarMarkup(employee);
 const image=workspaceWindowIconImage(key,employee);
 return image?`<span class="av has-image"><img src="${esc(image)}" alt="" onerror="workerAvatarLoadFailed(this)"></span>`:ICON(workspaceIconForKey(key));
}
function workspaceSnapshot(){return {surface:S.surface,sourcePipelineWorkspace:S.sourcePipelineWorkspace,...RunTeamsHost.shell.snapshot(),sel:S.sel,opportunityDetail:S.opportunityDetail,docReader:S.docReader,docReaderStack:S.docReaderStack,docReaderOrigin:S.docReaderOrigin,docsMode:S.docsMode,docsFolder:S.docsFolder,docsQuery:S.docsQuery,docsSort:S.docsSort,docsSortDesc:S.docsSortDesc,chatId:S.chatId,chatMode:S.chatMode,conversationPanel:S.conversationPanel,railMode:S.railMode,route:workspaceRouteFromLocation()};}
function workspaceCaptureSnapshot(key){
  captureConversationReadingPosition();
  detailWorkspaceController().capture();
  // An unfinished route must re-enter its loader on return. Its previous
  // transition was canceled when switching away and is not a ready snapshot.
  const pipelinePending=S.surface==="source-pipeline"&&(S.sourcePipelineWorkspace?.loading||S.sourcePipelineWorkspace?.dockRequest);
  if(S.pageTransition||S.railRouteHydrating||pipelinePending||S.railMode==="assistant"&&S.conversationPanel?.loading){_workspaceStateByKey.delete(key);return;}
  const chatKey=String(key).match(/^chat:([1-9][0-9]*)$/);
  if(chatKey&&String(S.conversationPanel?.id)!==chatKey[1]){_workspaceStateByKey.delete(key);return;}
  // A document route is not a directory snapshot. Re-enter unresolved readers
  // through the route so their canceled reads/iframes can start again. Modern
  // readers keep their current content surface on return.
  const reader=S.docReader;
  if(String(key).startsWith("document:")&&(S.surface!=="docs"||!reader||reader.status==="loading")){
    _workspaceStateByKey.delete(key);return;
  }
  const snapshot=workspaceSnapshot(),position=captureRightWorkspacePosition();if(position)snapshot.detailPosition=position;
  _workspaceStateByKey.set(key,snapshot);
}
function workspaceCaptureCurrent(options={}){
  if(S.booting||S.workspaceSwitchPending||document.getElementById("rgBody")?.hasAttribute("data-workspace-pane-held")||S.workspaceStartup?.pending&&!S.workspaceStartup.chromeReady&&!S.workspaceStartup.navigationDetached)return null;
  // A popstate has already changed the URL while the previous pane is still
  // visible. Capture it under its active window, never under the destination.
  const key=options.beforeRoute?S.activeWorkspaceKey:workspaceCurrentKey();if(!key)return null;
  // A window switch may happen before the debounced input save. Persist the
  // visible composer now, before another panel becomes the active save target.
  if(S.conversationPanel&&activeRailMode()==='assistant')captureConversationPanelDraft();
  const now=Date.now(),existing=(S.workspaceWindows||[]).find(item=>item.key===key),route=options.beforeRoute&&existing?.route||workspaceRouteFromLocation();
  if(!S.workspaceWindows)S.workspaceWindows=[];
  const descriptor={...(existing||{}),key,route,...workspaceWindowTitle(key,existing),lastActiveAt:now};
  workspaceUpsertWindow(descriptor);
  workspaceCaptureSnapshot(key);const snapshot=_workspaceStateByKey.get(key);if(snapshot)snapshot.route=route;
  workspaceCaptureOverlays(key);S.activeWorkspaceKey=key;saveWorkspaceWindows();return key;
}
function workspaceEnsureCurrent(){
  if(S.booting||S.workspaceSwitchPending)return false;
  // Render the account/channel placeholder without replacing saved windows.
  if(S.workspaceStartup?.pending&&!S.workspaceStartup.chromeReady&&!S.workspaceStartup.navigationDetached)return true;
  if(parseAppRoute().kind==="invalid")return true;
  synchronizeWorkspaceWindowIdentities();
  const key=workspaceCurrentKey(),existing=(S.workspaceWindows||[]).find(item=>item.key===key),route=workspaceRouteFromLocation();
  if(!key)return workspaceKeyFromRoute()==="home";
  // 切换中的旧异步 render 可能仍带着旧 surface；保留最后一次点击选中的窗口，
  // 等它自己的恢复流程提交，避免 header 和内容被后台结果写回旧窗口。
  if(_workspaceSwitchTarget&&key!==_workspaceSwitchTarget&&S.activeWorkspaceKey===_workspaceSwitchTarget)return false;
  const descriptor={...(existing||{}),key,route:route||existing?.route||"/",...workspaceWindowTitle(key,existing),lastActiveAt:existing?.lastActiveAt||Date.now()};
  workspaceUpsertWindow(descriptor);
  workspaceCaptureSnapshot(key);workspaceCaptureOverlays(key);S.activeWorkspaceKey=key;saveWorkspaceWindows();
  if(_workspaceSwitchTarget===key)_workspaceSwitchTarget="";
  return true;
}
function workspaceTabsMarkup(){
  const chrome=RunTeamsHost.shell.tabsState?.()||{},navigationReady=!!chrome.navigationReady;if(chrome.markup!==undefined)return chrome.markup;
  const rows=S.workspaceWindows||[];if(!rows.length)return "";
  const tabs=rows.map(row=>{
    const employee=workspaceEmployeeWindowIdentity(row.key),display=RunTeamsHost.shell.windowDisplay(row.key);
    if(/^(?:pipeline:(?!draft$)|document:)/.test(row.key)&&!display)return {...row,...workspaceWindowTitle(row.key,row),icon:workspaceIconForKey(row.key)};
    if(/^chat:\d+$/.test(row.key)&&!employee&&!display?.titleKey)return {...row,...workspaceWindowTitle(row.key,row),icon:workspaceIconForKey(row.key)};
    const title=employee?.name||(display?.titleKey?display.title:row.title)||workspaceWindowTitle(row.key,row).title;
    return {...row,displayKey:employee?'employee:'+employee.key:row.key,title,titleKey:display?.titleKey||row.titleKey,icon:workspaceIconForKey(row.key)};
  });
  return RunTeamsShell.windowTabs(tabs,S.activeWorkspaceKey,ICON,row=>workspaceIconMarkupForKey(row.key),{pending:!!(navigationReady&&S.workspaceStartup?.deferChrome&&!S.workspaceStartup.chromeReady&&!S.workspaceStartup.navigationDetached),navigationReady:!!navigationReady});
}
function workspaceTabContextMenu(event,key){
  event.preventDefault();event.stopPropagation();
  if(_workspaceTabDrag)workspaceTabPointerCancel();
  const target=String(key||"");if(!target||(S.workspaceWindows||[]).length<2)return;
  const tabButton=()=>document.querySelector(`#rgWorkspaceTabs .workspace-tab-main[data-workspace-key="${CSS.escape(target)}"]`);
  const anchor=tabButton();if(!anchor)return;
  openMenu(anchor,[
    {label:"关闭标签页",labelKey:"shell.closeTab",fn:()=>closeWorkspaceWindow(target)},
    {label:"关闭其他标签页",labelKey:"shell.closeOtherTabs",fn:()=>closeOtherWorkspaceWindows(target)},
    {label:"关闭右侧标签页",labelKey:"shell.closeTabsToRight",fn:()=>closeRightWorkspaceWindows(target)},
  ],{variant:"workspaceTabContext",at:{x:event.clientX,y:event.clientY},keyboardReturn:tabButton,currentAnchor:tabButton});
}
let _workspaceTabDrag=null;
let _workspaceTabSuppressClick=false;
function workspaceTabClickSuppressed(event){
  if(!_workspaceTabSuppressClick)return false;
  event.preventDefault();event.stopPropagation();_workspaceTabSuppressClick=false;return true;
}
function workspaceTabPointerDown(event,key){
  if((event.button!=null&&event.button!==0)||event.target.closest(".workspace-tab-close"))return;
  const tab=event.currentTarget,list=tab?.parentElement;if(!tab||!list||!key)return;
  if(_workspaceTabDrag)workspaceTabPointerCancel();
  _workspaceTabDrag={key:String(key),tab,list,startX:event.clientX,startY:event.clientY,pointerId:event.pointerId,originalOrder:[...list.querySelectorAll(":scope > .workspace-tab")].map(item=>String(item.dataset.workspaceKey)),active:false,committed:false};
  document.addEventListener("pointermove",workspaceTabPointerMove,{passive:false});
  document.addEventListener("pointerup",workspaceTabPointerUp,{once:true});
  document.addEventListener("pointercancel",workspaceTabPointerCancel,{once:true});
}
function workspaceTabRefreshDragMetrics(drag){
  RunTeamsShell.syncTabOpening(drag.list.parentElement);
  drag.currentTabs=[...drag.list.querySelectorAll(":scope > .workspace-tab")];
  drag.tabMetrics=drag.currentTabs.filter(item=>item!==drag.tab).map(item=>{const rect=item.getBoundingClientRect();return {tab:item,left:rect.left,right:rect.right,center:rect.left+rect.width/2};});
}
function workspaceTabPointerMove(event){
  const drag=_workspaceTabDrag;if(!drag||event.pointerId!==drag.pointerId)return;
  const distance=Math.abs(event.clientX-drag.startX)+Math.abs(event.clientY-drag.startY);
  if(!drag.active){
    if(distance<5)return;
    drag.active=true;event.preventDefault();document.body.classList.add("workspace-tabs-dragging");drag.tab.classList.add("dragging");drag.tab.setAttribute("aria-grabbed","true");drag.tab.setPointerCapture?.(drag.pointerId);
    const rect=drag.tab.getBoundingClientRect(),ghost=drag.tab.cloneNode(true);
    ghost.classList.add("workspace-tab-drag-ghost");ghost.setAttribute("aria-hidden","true");ghost.removeAttribute("onpointerdown");ghost.style.width=`${Math.round(rect.width)}px`;ghost.style.height=`${Math.round(rect.height)}px`;ghost.style.left="0px";ghost.style.top="0px";ghost.style.transform=`translate3d(${Math.round(rect.left)}px,${Math.round(rect.top)}px,0) scale(1.015)`;document.body.appendChild(ghost);
    drag.ghost=ghost;drag.grabOffsetX=event.clientX-rect.left;drag.grabOffsetY=event.clientY-rect.top;
    workspaceTabRefreshDragMetrics(drag);
  }
  event.preventDefault();
  drag.pendingX=event.clientX;drag.pendingY=event.clientY;
  if(!drag.frame)drag.frame=requestAnimationFrame(workspaceTabDragFrame);
}
function workspaceTabDragFrame(){
  const drag=_workspaceTabDrag;if(!drag||!drag.active)return;
  drag.frame=0;
  if(drag.ghost)drag.ghost.style.transform=`translate3d(${Math.round(drag.pendingX-drag.grabOffsetX)}px,${Math.round(drag.pendingY-drag.grabOffsetY)}px,0) scale(1.015)`;
  const metrics=drag.tabMetrics||[];if(!metrics.length)return;
  let target=metrics[0].tab,targetMetric=metrics[0],targetDistance=Math.abs(drag.pendingX-metrics[0].center);
  metrics.forEach(metric=>{const d=Math.abs(drag.pendingX-metric.center);if(d<targetDistance){target=metric.tab;targetMetric=metric;targetDistance=d;}});
  const before=drag.pendingX<targetMetric.center,all=drag.currentTabs||[],sourceIndex=all.indexOf(drag.tab),targetIndex=all.indexOf(target),alreadyInPlace=before?sourceIndex===targetIndex-1:sourceIndex===targetIndex+1;
  if(!alreadyInPlace){const reference=before?target:target.nextElementSibling;drag.list.insertBefore(drag.tab,reference||drag.list.querySelector(":scope > .workspace-new"));workspaceTabRefreshDragMetrics(drag);}
}
function workspaceTabPointerUp(event){
  const drag=_workspaceTabDrag;if(!drag||event.pointerId!==drag.pointerId)return;
  if(!drag.active){workspaceTabPointerCleanup();return;}
  if(drag.frame){cancelAnimationFrame(drag.frame);drag.frame=0;workspaceTabDragFrame();}
  _workspaceTabSuppressClick=true;setTimeout(()=>{_workspaceTabSuppressClick=false;},250);
  const rows=S.workspaceWindows||[],byKey=new Map(rows.map(item=>[String(item.key),item])),order=[...drag.list.querySelectorAll(":scope > .workspace-tab")].map(item=>String(item.dataset.workspaceKey)),nextRows=order.map(item=>byKey.get(item)).filter(Boolean);
  if(nextRows.length===rows.length){S.workspaceWindows=nextRows;saveWorkspaceWindows();drag.committed=true;workspaceTabPointerCleanup();render();return;}
  workspaceTabPointerCancel();
}
function workspaceTabPointerCancel(){
  const drag=_workspaceTabDrag;if(!drag)return;
  if(drag.frame)cancelAnimationFrame(drag.frame);
  if(!drag.committed&&drag.originalOrder){const list=drag.list,byKey=new Map([...list.querySelectorAll(":scope > .workspace-tab")].map(item=>[String(item.dataset.workspaceKey),item])),newButton=list.querySelector(":scope > .workspace-new");drag.originalOrder.forEach(key=>{const tab=byKey.get(key);if(tab)list.insertBefore(tab,newButton||null);});}
  workspaceTabPointerCleanup();
}
function workspaceTabPointerCleanup(){
  const drag=_workspaceTabDrag;
  try{if(drag?.tab?.hasPointerCapture?.(drag.pointerId))drag.tab.releasePointerCapture(drag.pointerId);}catch(e){}
  if(drag?.list)RunTeamsShell.syncTabOpening(drag.list.parentElement);
  drag?.ghost?.remove();
  if(drag?.frame)cancelAnimationFrame(drag.frame);
  document.removeEventListener("pointermove",workspaceTabPointerMove);document.removeEventListener("pointerup",workspaceTabPointerUp);document.removeEventListener("pointercancel",workspaceTabPointerCancel);document.body.classList.remove("workspace-tabs-dragging");
  document.querySelectorAll(".workspace-tab.dragging").forEach(item=>{item.classList.remove("dragging");item.removeAttribute("aria-grabbed");});_workspaceTabDrag=null;
}
function workspaceRestoreSnapshot(key,options={}){
  const switchToken=Number(options.switchToken)||0;
  const switchCurrent=()=>!switchToken||switchToken===_workspaceSwitchSequence;
  const descriptor=(S.workspaceWindows||[]).find(item=>item.key===key);if(!descriptor)return false;
  if(!switchCurrent())return false;
  const descriptorRoute=appRouteInput(descriptor.route||"/");
  const chatKey=String(key).match(/^chat:([1-9][0-9]*)$/);
  const savedChat=descriptorRoute.pathname.match(/^\/(?:employees|pipelines)\/[0-9][a-z][a-z0-9]{6}\/chats\/([1-9][0-9]*)$/);
  const employeeHome=chatKey&&/^\/employees\/[0-9][a-z][a-z0-9]{6}$/.test(descriptorRoute.pathname);
  const chatRoute=chatKey?(employeeHome||savedChat?.[1]===chatKey[1]?descriptor.route:`/chat/${chatKey[1]}`):null;
  const newChatRoute=key==='chat:new:create-employee'?conversationNewRoute('create-employee'):key==='chat:new'?conversationNewRoute():null;
  const pipelineKey=String(key).match(/^pipeline:([0-9][a-z][a-z0-9]{6})$/),boardRoute=pipelineKey?'/pipelines/'+pipelineKey[1]:null;
  let snap=_workspaceStateByKey.get(key);
  if(newChatRoute&&snap&&(snap.conversationPanel?.id!=null||conversationNewWindowKey(snap.conversationPanel?.context?.purpose)!==key)){_workspaceStateByKey.delete(key);snap=null;}
  if(pipelineKey&&snap&&(snap.surface!=="source-pipeline"||snap.sourcePipelineWorkspace?.loading||RunTeamsSourcePipelines.key(snap.sourcePipelineWorkspace?.reference||{})!==key)){_workspaceStateByKey.delete(key);snap=null;}
  // A cached pane or secondary chat query cannot select another creator's source.
  // Recover mismatched snapshots through the window's own conversation loader.
  if(chatKey&&snap&&String(snap.conversationPanel?.id)!==chatKey[1]){_workspaceStateByKey.delete(key);snap=null;}
  // A general new conversation cannot reuse a pipeline viewport left by an
  // interrupted transition. Reload its own route instead of reviving the board.
  if(String(key).startsWith("chat:new")&&snap?.surface==="source-pipeline"){_workspaceStateByKey.delete(key);snap=null;}
  let reloadDocument=null;
  workspaceRestoreOverlays(key);
  if(snap){if(S.workspaceSwitchPending)workspaceFinishSwitchPending();cancelPageTransition();const preservedRailNavTab=S.railNavTab;if(S.docReader&&key!==workspaceCurrentKey())teardownDocumentReader();const {sel:drawerSelection,...pane}=snap;Object.assign(S,{...pane,coreWorkflows:S.coreWorkflows});S.railNavTab=preservedRailNavTab;// Task selection belongs to the visible drawer, not a saved workspace tab.
    const taskDrawer=drawerSelection?.type==="source-pipeline"&&drawerSelection.id==="work";
    const taskReturn=options.taskReturn;
    const returningToTask=taskReturn?.workspaceKey===key&&Number(drawerSelection?.workflowId)===taskReturn.workflowId;
    detailWorkspaceController().restore(taskDrawer&&!returningToTask?null:drawerSelection);
    void RunTeamsWorkRecords.refreshTaskDeliveries(S.sel);

    if(!switchCurrent())return false;

    if(String(key).startsWith("document:")&&S.docReader){
      const row=docsById(String(key).slice(9));
      if(row)S.docReader={...S.docReader,doc:{...S.docReader.doc,...row}};
      const reader=S.docReader,doc=reader.doc;
      if(reader.status==="loading"||
         (reader.status==="ready"&&docKind(doc)==="image"&&documentReaderUsesDevice(Number(doc.id),doc)&&!reader.imageUrl)){
        reader.status="loading";reloadDocument=doc;
      }
    }
    if(S.sel?.type==="core-workflow"){const workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(S.sel.id));if(workflow)updateDetailWorkspace({...S.sel,workflow});}
    if(S.sel?.type==="core-employee-run"){const workflow=(S.coreWorkflows||[]).find(item=>Number(item.id)===Number(S.sel.workflowId));const run=workflow?.employee_runs?.find(item=>Number(item.id)===Number(S.sel.id));if(workflow&&run)updateDetailWorkspace({...S.sel,workflow,run});}
    reconcileConversationWorkState(S.conversationPanel);if(S.conversationPanel)S.conversationPanel.workRequested=false;
    if(key==='docs:list'&&documentsReadKey()!==S.documentSources?.key)void refreshDocuments();
    S.activeWorkspaceKey=key;const restoreRoute=(pipelineKey?(snap.route||descriptor.route):chatRoute||newChatRoute||(snap.railMode==="assistant"?routeWithRailState(snap.route||descriptor.route,snap.conversationPanel?.id??"new"):(snap.route||descriptor.route||"/")));setAppUrl(restoreRoute,false);_workspaceSwitchRender=true;render();_workspaceSwitchRender=false;if(reloadDocument)loadDocumentReader(reloadDocument,++_documentOpenSequence);if(switchCurrent())_workspaceSwitchTarget="";return true;}
  // 冷启动后没有内存快照时，员工窗口不能退回通用 /chat/new；按窗口身份
  // 重新建立该员工的对话上下文，否则会复用当前页面上另一个员工的对话。
  if(String(key).startsWith("worker:")&&String(key).endsWith(":chat")&&!/\/chat\/\d+|[?&]chat=\d+/.test(String(descriptorRoute.pathname+descriptorRoute.search))&&
     !/^\/bots\/\d+\/(?:work|settings)(?:\/|[?#]|$)/.test(String(descriptorRoute.pathname+descriptorRoute.search))){
    const employeeId=Number(String(key).slice(7,-5));
    if(S.workspaceSwitchPending)workspaceFinishSwitchPending();
    S.activeWorkspaceKey=key;
    // There is no snapshot to restore, so do not carry the currently visible
    // employee's drawer into this newly hydrated Bot workspace.
    resetDetailWorkspace();
    _workspaceSwitchRender=true;openBotConversation(employeeId,{workspaceSwitchToken:switchToken}).catch(()=>{}).finally(()=>{_workspaceSwitchRender=false;});
    return true;
  }
  setAppUrl(boardRoute?(descriptorRoute.pathname===boardRoute||descriptorRoute.pathname.startsWith(boardRoute+'/chats/')?descriptor.route:boardRoute):chatRoute||newChatRoute||routeWithRailNavTab(descriptor.route||"/"),false);applyAppRoute({workspaceSwitchToken:switchToken}).catch(()=>{});return true;
}
function workspaceHoldPane(){
  const shell=document.getElementById("rgBody");
  if(!shell||shell.hasAttribute("data-workspace-pane-held"))return;
  shell.setAttribute("data-workspace-pane-held","");
  for(const id of ["rgMid","rgPipelineHead","rgDrawer"]){const node=document.getElementById(id);if(node)node.inert=true;}
}
function workspacePaintSwitch(pending){
  const app=document.getElementById("app"),tabs=document.getElementById("rgWorkspaceTabs");
  if(!app||!tabs)return;
  // Keep the last committed tab, content and wallpaper together while loading its replacement.
  if(pending.key&&!pending.error){workspaceHoldPane();return;}
  const markup=workspaceTabsMarkup(),shell=`<div id="rgWorkspaceTabs">${markup}</div>`;
  if(app._sig?.workspaceTabs!==shell)RunTeamsShell.patchWindowTabs(tabs,markup);
  if(app._sig)app._sig.workspaceTabs=shell;
  const employeeList=document.querySelector("#rgRail .bot-list");
  if(employeeList)botListSyncSelection(employeeList);
  if(pending.painted)return;
  pending.painted=true;
  const navigationClass=pending.key==="docs:list"||pending.key.startsWith("document:")?"rail-docs":(RunTeamsHost.shell.windowDisplay(pending.key)?.navigationClass||(pending.key.startsWith("pipeline:")?"rail-pipelines":pending.key==="trash"?"rail-trash":""));
  for(const button of document.querySelectorAll('#rgRail .rail-primary-action[aria-current]')){
    const selected=!!navigationClass&&button.classList.contains(navigationClass),current=selected?"page":"false";
    if(button.getAttribute("aria-current")===current)continue;
    button.classList.toggle("on",selected);button.setAttribute("aria-current",current);
    if(app._sig)app._sig.rail="";
  }
  const showSkeleton=pending.cold||pending.waitingForChatRoute;
  for(const id of ["rgMid","rgPipelineHead","rgDrawer"]){const node=document.getElementById(id);if(node)node.inert=!showSkeleton;}
  if(!showSkeleton)return;
  const body=document.getElementById("rgBody"),mid=document.getElementById("rgMid");
  if(!body||!mid)return;
  if(pending.error){
    body.removeAttribute("data-workspace-pane-held");
    RunTeamsWorkspaceTheme.sync(body,pending.key,false);
  }
  const input=RunTeamsStaticPages.capture();
  body.classList.remove("pipeline-layout","conversation-drawer-under-header","conversation-focus","employee-module-focused","employee-extension-detail-focused");
  body.classList.add("workspace-switching");body.dataset.detailOpen="false";
  body.style.gridTemplateColumns=`${S.railCollapsed?0:activeRailWidth()}px minmax(0,1fr) 0px`;
  const target=pending.route||location.href,chatId=pending.key.match(/^chat:([1-9][0-9]*)$/)?.[1];
  const pageKind=pending.employeeOpen?"conversation":RunTeamsRoutes.preview(target);
  const layout=pending.employeeOpen?pending.employeeOpen.layout:chatId?localConversationLayout(chatId)||undefined:undefined;
  mid.innerHTML=`<div id="rgWorkspaceContent">${RunTeamsBoot.pagePending(pageKind,{error:pending.error,route:target,conversationLayout:layout})}</div>`;
  if(pending.error)for(const button of mid.querySelectorAll('.page-transition-state button,button[data-read-retry="applyAppRoute()"]'))button.onclick=()=>activateWorkspaceWindow(pending.key);
  for(const id of ["rgPipelineHead","rgDrawer"]){const node=document.getElementById(id);if(node)node.innerHTML="";}
  if(app._sig)Object.assign(app._sig,{mid:"",pipelineHead:"",drawer:"",cols:""});
  RunTeamsStaticPages.restore(input);
}
function workspaceFinishSwitchPending(){
  S.workspaceSwitchPending=null;
  if(document.getElementById("rgBody")?.hasAttribute("data-workspace-pane-held"))return;
  for(const id of ["rgMid","rgPipelineHead","rgDrawer"]){const node=document.getElementById(id);if(node)node.inert=false;}
}
function workspaceBeginEmployeeOpen(employeeKey,layout,employeeRoute,{fromPage=false}={}){
  workspaceCaptureCurrent({beforeRoute:true});
  const token=++_workspaceSwitchSequence;
  if(!fromPage)++_routeSequence;
  ++_pageUrlSequence;++_conversationPanelLoadSequence;
  _workspaceSwitchTarget="";
  cancelPageTransition();closePop();
  const pending={key:"",token,route:employeeRoute||conversationNewRoute(),cold:true,employeeOpen:{employeeKey,layout,panel:S.conversationPanel,surface:S.surface,routeSequence:_routeSequence}};
  S.workspaceSwitchPending=pending;
  workspacePaintSwitch(pending);
  return pending;
}
function activateWorkspaceWindow(key){


  if(!key||!(S.workspaceWindows||[]).some(item=>item.key===key))return;
  if(S.workspaceSwitchPending?.key===key&&!S.workspaceSwitchPending.error)return;
  if(key===S.activeWorkspaceKey&&workspaceCurrentKey()===key&&!_workspaceSwitchTarget&&!S.workspaceSwitchPending?.employeeOpen&&!botListClickCurrent())return;
  // Capture the window that is actually on screen before advertising the
  // destination.  Setting _workspaceSwitchTarget first lets a stale route
  // render observe the destination while workspaceCaptureCurrent() is still
  // deriving the source key, which can overwrite/drop a window during a
  // quick A -> B -> A switch.
  // Closing a window has already captured and removed its viewport. Do not
  // capture it again under the empty selection and resurrect the closed tab.
  if(S.activeWorkspaceKey){
    workspaceCaptureCurrent();
    if(S.docReader&&_documentNavigationReplay==="discard"&&key!==S.activeWorkspaceKey){
      // Reload this window from its saved revision if the user later returns.
      _workspaceStateByKey.delete(S.activeWorkspaceKey);
      teardownDocumentReader(true);
    }
  }
  // Verified window identities can navigate while startup content is pending.
  // Keep shared model reads alive; only the old viewport loses its commit right.
  if(S.workspaceStartup?.identityReady&&RunTeamsHost.session.ready(S)&&!S.accountSessionError&&RunTeamsHost.session.deviceScope(S)&&!RunTeamsHost.session.workspace(S)){
    S.workspaceStartup.navigationDetached=true;
    S.workspaceStartup.onNavigationDetached?.();
    S.booting=false;
  }
  const token=++_workspaceSwitchSequence;
  _workspaceSwitchTarget=key;
  // 让所有通过地址路由启动的旧异步流程失效，并取消旧页面的过渡动画。
  ++_routeSequence;++_conversationPanelLoadSequence;cancelPageTransition();
  const descriptor=S.workspaceWindows.find(item=>item.key===key);
  S.activeWorkspaceKey=key;
  S.workspaceSwitchPending={key,token,route:descriptor.route||"/",cold:!_workspaceStateByKey.has(key)};
  const failed=error=>{if(token!==_workspaceSwitchSequence)return;S.workspaceSwitchPending={key,token,route:descriptor.route||"/",cold:true,painted:false,error};workspacePaintSwitch(S.workspaceSwitchPending);};
  // A saved local tab can outlive its in-memory URL index. Do not let its
  // loader consume the source URL while the destination link is being read.
  closePop();
  const routeReady=setAppUrl(descriptor.route||"/",false,{onError:failed,savedWindow:descriptor,switchToken:token});
  const waitingForRoute=typeof routeReady?.then==="function";
  if(waitingForRoute&&key.startsWith("chat:"))S.workspaceSwitchPending.waitingForChatRoute=true;
  const restore=()=>{
    if(token!==_workspaceSwitchSequence||!S.workspaceWindows.some(item=>item.key===key))return;
    try{workspaceRestoreSnapshot(key,{switchToken:token});}
    catch(error){failed(error);}
  };
  if(routeReady===true&&key.startsWith("chat:")&&!S.workspaceSwitchPending.cold){restore();return;}
  workspacePaintSwitch(S.workspaceSwitchPending);
  // Keep the current surface visible while cold routes resolve.
  if(waitingForRoute)routeReady.then(ready=>{if(ready!==false)setTimeout(restore,0);});
  else if(routeReady!==false)setTimeout(restore,0);
}
function focusActiveWorkspaceTab(){
  document.querySelector('#rgWorkspaceTabs .workspace-tab-main[aria-selected="true"]:not(:disabled)')?.focus({preventScroll:true});
}
function closeWorkspaceWindow(key){
  key=String(key||"");if(!(S.workspaceWindows||[]).some(item=>item.key===key))return;
  const remaining=S.workspaceWindows.filter(item=>item.key!==key);if(!remaining.length)return;

  const active=key===S.activeWorkspaceKey,restoreFocus=active||document.activeElement?.closest('#rgWorkspaceTabs');
  if(active&&documentNavigationNeedsSave())return saveBeforeDocumentNavigation(()=>closeWorkspaceWindow(key));
  if(active)workspaceCaptureCurrent();
  globalThis.RunTeamsCreatorWork?.closeWindow(key);_workspaceStateByKey.delete(key);_workspaceOverlayByKey.delete(key);S.workspaceWindows=remaining;saveWorkspaceWindows();
  if(active){activateAfterWorkspaceClose(remaining[0].key);}else render();
  if(restoreFocus)focusActiveWorkspaceTab();
}
function closeWorkspaceWindowSet(keepKeys,preferredKey=""){
  const keep=new Set([...keepKeys].map(value=>String(value)));

  const rows=S.workspaceWindows||[],remaining=rows.filter(item=>keep.has(String(item.key)));
  if(!remaining.length)return;
  const activeRemoved=!keep.has(String(S.activeWorkspaceKey)),restoreFocus=activeRemoved||document.activeElement?.closest('#rgWorkspaceTabs');
  const removed=rows.filter(item=>!keep.has(String(item.key)));
  if(activeRemoved&&documentNavigationNeedsSave()){
    const closing=new Set(removed.map(item=>item.key));
    return saveBeforeDocumentNavigation(()=>closeWorkspaceWindowSet(S.workspaceWindows.filter(item=>!closing.has(item.key)).map(item=>item.key),preferredKey));
  }
  workspaceCaptureCurrent();
  removed.forEach(item=>{globalThis.RunTeamsCreatorWork?.closeWindow(String(item.key));_workspaceStateByKey.delete(String(item.key));_workspaceOverlayByKey.delete(String(item.key));});
  S.workspaceWindows=remaining;saveWorkspaceWindows();
  if(activeRemoved){const preferred=String(preferredKey||""),next=remaining.find(item=>String(item.key)===preferred)||remaining[0];activateAfterWorkspaceClose(next.key);}else render();
  if(restoreFocus)focusActiveWorkspaceTab();
}
function activateAfterWorkspaceClose(key){
  // A cold destination loads through the router and would try to save the closed reader again.
  // The close guard has already flushed it or received permission to discard it.
  teardownDocumentReader(true);
  S.activeWorkspaceKey="";
  activateWorkspaceWindow(key);
}
function closeOtherWorkspaceWindows(key){
  key=String(key||"");if(!(S.workspaceWindows||[]).some(item=>item.key===key))return;
  closeWorkspaceWindowSet([key],key);
}
function closeRightWorkspaceWindows(key){
  key=String(key||"");const rows=S.workspaceWindows||[],index=rows.findIndex(item=>String(item.key)===key);
  if(index<0)return;
  closeWorkspaceWindowSet(rows.slice(0,index+1).map(item=>item.key),key);
}
function mainViewIdentity(){if(S.surface==="source-pipeline")return RunTeamsSourcePipelines.key(S.sourcePipelineWorkspace?.reference||{});return `${S.surface||"team"}`;}
function captureMainWorkspacePosition(){
  const scroll=document.querySelector("#rgWorkspaceContent>.environment-page,#rgMid>.environment-page");
  return scroll?{key:mainViewIdentity(),top:scroll.scrollTop,left:scroll.scrollLeft}:null;
}
function restoreMainWorkspacePosition(position){
  if(!position||position.key!==mainViewIdentity())return;
  const scroll=document.querySelector("#rgWorkspaceContent>.environment-page,#rgMid>.environment-page");if(!scroll)return;
  scroll.scrollTop=Number(position.top)||0;scroll.scrollLeft=Number(position.left)||0;
}

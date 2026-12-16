/* Draws the page: navigation, main view, drawer and transitions between them. */
function beginPageTransition(label,options={}){const token=++_pageTransitionSequence;S.pageTransition={token,label:label||(globalThis.RunTeamsLocale?.t?.('shell.openingPage',{},'正在打开页面')||'正在打开页面'),error:""};render();return token;}
function pageTransitionCurrent(token){return !!(S.pageTransition&&S.pageTransition.token===token);}
function cancelPageTransition(){_pageTransitionSequence+=1;S.pageTransition=null;}
function failPageTransition(token,error){if(!pageTransitionCurrent(token))return false;S.pageTransition.error=(error&&error.message)||String(error||(globalThis.RunTeamsLocale?.t?.('shell.openPageFailed',{},'暂时无法打开此页面')||'暂时无法打开此页面'));render();return true;}
function conversationViewIdentity(){const panel=S.conversationPanel;if(!panel)return "";return `${panel.kind||"general"}:${String(panel.id??panel.newDraftKey??"new")}:${S.conversationDebugType||""}`;}
function playSwitchAnimation(element,kind){
  if(!element||matchMedia("(prefers-reduced-motion: reduce)").matches)return;
  if(element._switchAnimation)element._switchAnimation.cancel();
  const distance=kind==="conversation"?6:9,duration=kind==="conversation"?155:190;
  const animation=element.animate([{opacity:.58},{opacity:1}],{duration,easing:"cubic-bezier(.22,.8,.3,1)"});
  element._switchAnimation=animation;
  const release=()=>{if(element._switchAnimation===animation)element._switchAnimation=null;};
  animation.addEventListener("finish",release,{once:true});
  animation.addEventListener("cancel",release,{once:true});
}
function pageSkeleton(target){
  const kind=target||bootSkeletonKind(parseAppRoute());
  return RunTeamsBoot.pagePending(kind);
}
function pageTransitionMain(){
  const state=S.pageTransition||{},route=parseAppRoute();
  if(state.missingEmployee)return `<main class="home-workspace">${RunTeamsEmptyStates.markup('missingAsset',{title:state.error,titleKey:'employeeSettings.missingPage'})}</main>`;
  Object.assign(RunTeamsStaticPages.values,{docs:S.docsQuery||''});
  const retryKey=route.kind==='docs'?(route.documentId?'applyAppRoute()':'openDocs()'):'';
  const pending=retryKey&&RunTeamsLoadFailure.pending(retryKey);
  return RunTeamsBoot.pagePending(route,{error:state.error,retryMarkup:pending});
}

// 分区增量渲染:把界面分成 顶栏/侧栏/主区/抽屉 四个持久区域,每次只重写「内容变了」的区域,
// 不再整页 teardown。好处:未变区域保留滚动、焦点和看板位置，
// 也为实时刷新打底——后台轮询只会重绘变化的看板/动态流,代价极低。
function render(){
  if(RunTeamsHost.lifecycle.blocked(S))return;
  // Detaching an editor, even if it is reinserted in this render, ends native IME composition.
  if(conversationComposerDeferRender())return;
  detailWorkspaceController().reconcile();
  window.RunTeamsSourcePipelines?.syncActivity?.();
  if(typeof RunTeamsCreatorWork!=='undefined')RunTeamsCreatorWork.beforeRender();
  const heldPane=document.querySelector("#rgBody[data-workspace-pane-held]");
  const workspaceSwitching=!!(_workspaceSwitchRender||_workspaceSwitchTarget||heldPane);
  const botListPosition=botListCaptureScroll();
  const staticInput=RunTeamsStaticPages.capture(),composerFrame=RunTeamsStaticPages.captureComposer();
  const restoreDraftPreview=conversationDraftPreviewTarget(document.activeElement);
  const hostRenderState=RunTeamsHost.lifecycle.captureRender?.();
  const editorOwner=S.conversationPanel;
  const dockEditor=document.activeElement?.closest('.pipeline-chat-dock[data-session] #conversation_box');
  const editingDock=!!dockEditor&&String(editorOwner?.id)===dockEditor.closest('.pipeline-chat-dock').dataset.session;
  const startupCandidate=editingDock?dockEditor:S.workspaceStartup?.panel===editorOwner?document.getElementById('conversation_box'):null;
  const startupEditor=startupCandidate&&startupCandidate.isContentEditable&&startupCandidate.getAttribute('data-placeholder')===conversationPanelPlaceholder(S.conversationPanel)&&conversationInputValue(startupCandidate)===String(S.conversationPanel?.input||'')?startupCandidate:null;
  const startupFocused=!!startupEditor&&document.activeElement===startupEditor;
  const startupSelection=startupFocused?conversationSelectionOffsets(startupEditor):null;
  if(RunTeamsHost.lifecycle.beforeRender())return;
  const employeeOpen=S.workspaceSwitchPending?.employeeOpen;
  if(employeeOpen&&(employeeOpen.panel!==S.conversationPanel||employeeOpen.surface!==S.surface||employeeOpen.routeSequence!==_routeSequence))workspaceFinishSwitchPending();
  if(S.workspaceSwitchPending){workspacePaintSwitch(S.workspaceSwitchPending);return;}
  // An uncached pipeline gets a short grace period before its skeleton appears.
  // Ignore unrelated background refreshes during that window so they cannot
  // replace the still-valid current page with an empty target workspace.
  if(S.surface==='team'&&!S.pageTransition&&S.workspaceStartup?.pending&&!S.workspaceStartup.navigationDetached&&
     !S.conversationPanel?.id&&!S.conversationPanel?.error&&['board','pending'].includes(RunTeamsStaticPages.pipelineChatView())){
    renderBootShell(RunTeamsRoutes.preview(location.href),S.bootError);return;
  }
  if(S.booting){renderBootShell(S.bootRoute||parseAppRoute(),S.bootError);return;}
  // Other startup reads can render between resolving a saved URL and mounting
  // its session. Keep the visible boot frame until there is a real panel.
  const startup=S.workspaceStartup;
  if(startup?.existing&&!startup.navigationDetached&&!S.pageTransition&&
    (S.conversationPanel===startup.panel||S.conversationPanel?.loading)&&document.querySelector("#app > .boot-body"))return;
  const sourcePipeline=RunTeamsSourcePipelines.current();
  const employeeConversation=activeRailMode()==="assistant"&&conversationContextType(S.conversationPanel)==="worker";
  const pipelineWorkspace=!S.pageTransition&&S.surface==="source-pipeline";
  const workspaceAppearance=pipelineWorkspace?sourcePipeline?.data:employeeConversation?S.conversationPanel?.identity:undefined;
  const loadingSwitch=workspaceSwitching&&!S.pageTransition&&(pipelineWorkspace?
    sourcePipeline?.loading:
    activeRailMode()==="assistant"&&S.conversationPanel?.loading);
  if(loadingSwitch||RunTeamsWorkspaceTheme.preparePhoto(workspaceAppearance?.workspace_background_src,render)===false){
    if(workspaceSwitching&&!S.pageTransition)workspaceHoldPane();
    return;
  }
  if(!workspaceEnsureCurrent())return;
  if(heldPane){
    heldPane.removeAttribute("data-workspace-pane-held");
    workspaceFinishSwitchPending();
  }
  RunTeamsHost.lifecycle.notificationsReady?.();
  const app=document.getElementById("app");
  const inTrash = S.surface==="trash";
  const inDocs = S.surface==="docs";
  const inDesignSystem = S.surface==="design-system";
  const inTeams = S.surface==="team-goals"&&!S.pageTransition;
  const sourcePipelineLayout=S.surface==="source-pipeline";
  const corePipelineLayout=sourcePipelineLayout&&!S.pageTransition;
  const openingEmployeePage=S.surface==="team"&&!S.pageTransition&&!S.conversationPanel&&RunTeamsRoutes.preview(location.href).kind==="employee-work";
  const conversationMainActive=activeRailMode()==="assistant"||openingEmployeePage;
  const workspacePipelineLayout=corePipelineLayout||inTeams;
  // Team pages use the board shell the pipeline workspace introduced.
  const boardShellLayout=sourcePipelineLayout||inTeams;
  const focusConversation=conversationFocusActive();
  // Visibility and content come from the same selected drawer.
  const conversationDrawerUnderHeader=conversationMainActive&&!focusConversation&&!workspacePipelineLayout;
  const overviewPending=RunTeamsAssetOverview.prepare(corePipelineLayout,!S.pageTransition&&conversationDrawerUnderHeader);
  const detailView=detailWorkspaceController().resolve()||overviewPending,showDrawer=!!detailView;
  const overviewVisible=!!(overviewPending||RunTeamsAssetOverview.active()||app.querySelector("#rgDrawer > .asset-overview"));
  const staticRight=!RunTeamsAssetOverview.takeManualMotion()&&overviewVisible;
  const panelMotion=RunTeamsPanelMotion.capture(app,{rail:!S.railCollapsed,right:!!showDrawer,resources:false,staticRight});
  const previousMainViewKey=S._mainViewKey,nextMainViewKey=mainViewIdentity(),mainViewChanged=!!previousMainViewKey&&previousMainViewKey!==nextMainViewKey,animateMainSwitch=!workspaceSwitching&&mainViewChanged;
  S._mainViewKey=nextMainViewKey;
  const nextRailMode=activeRailMode(),railModeChanged=!!S._renderedRailMode&&S._renderedRailMode!==nextRailMode,nextConversationViewKey=conversationViewIdentity(),animateConversationSwitch=!workspaceSwitching&&nextRailMode==="assistant"&&!railModeChanged&&!!S._conversationViewKey&&S._conversationViewKey!==nextConversationViewKey;
  S._renderedRailMode=nextRailMode;S._conversationViewKey=nextConversationViewKey;
  const pendingRailMode=S._pendingRailMode;S._pendingRailMode="";
  const selKey = detailView?.key||'';
  const anim = showDrawer && !S._selKey&&!workspaceSwitching&&!staticRight;   // 只在详情栏首次打开时滑入；切换对象保持外壳稳定
  S._selKey = selKey;
  // 从文档页切去别的页面时先收掉阅读器：不收的话下面的重绘守卫会一直冻住主区，点什么都换不了页
  if(S.docReader&&!inDocs)teardownDocumentReader();
  const content = sourcePipelineLayout?RunTeamsSourcePipelines.workspace():conversationMainActive?conversationWorkspaceMain({includeHeader:!conversationDrawerUnderHeader}):S.pageTransition?pageTransitionMain():inDesignSystem?designSystemMain():inTeams?RunTeamsTeams.workspace():(RunTeamsHost.lifecycle.content?.()??(inDocs?(S.docReader?documentReaderMain():docsMain()):inTrash?trashMain():conversationWorkspaceMain()));
  const drawerContent = detailView?.content()||'';
  const drawerInner = showDrawer ? (anim ? drawerContent.replace('class="drawer"','class="drawer din"') : drawerContent) : "";
  const railH   = rail().replace('class="rail"','class="rail" id="rgRail"');
  const workspacePipelineHeadH=`<div id="rgPipelineHead">${inTeams?RunTeamsTeams.header():sourcePipelineLayout?RunTeamsSourcePipelines.header():conversationDrawerUnderHeader?conversationPageHeader():corePipelineLayout&&!conversationMainActive?RunTeamsSourcePipelines.header():""}</div>`;
  // Keep an editor's cursor/draft only while that exact editor is still selected.
  // A restored reader may already be B while the DOM still contains A's iframe.
  const editingInPlace=!!(!conversationMainActive&&inDocs&&S.docReader?.richToken&&document.getElementById("rich_document_frame")?.dataset.richToken===S.docReader.richToken);
  const currentPdf=document.querySelector('#doc_reader_content [data-pdf-preview]');
  const readingPdf=!!(!conversationMainActive&&inDocs&&S.docReader&&currentPdf?._pdfReader===S.docReader);
  const workspaceTabsH=workspaceTabsMarkup();
  const workspaceTabsShell=`<div id="rgWorkspaceTabs">${workspaceTabsH}</div>`;
  // A restored chat owns a tab even while its window identity is being read.
  const openingSavedChat=S.workspaceStartup?.existing&&!S.workspaceStartup.navigationDetached;
  const workspaceTabsVisible=!!workspaceTabsH||!!(S.workspaceStartup?.deferChrome&&!S.workspaceStartup.chromeReady&&!S.workspaceStartup.navigationDetached);
  let renderedContent=!conversationMainActive?(RunTeamsHost.lifecycle.decorateContent?.(content)??content):content;
  const midH    = (editingInPlace||readingPdf)&&app._sig?.mid ? app._sig.mid : `<div class="mid" id="rgMid"><div id="rgWorkspaceContent">${renderedContent}</div></div>`;
  const detailHandleH=showDrawer?detailResizeHandle():"";
  const drawerH = `<div id="rgDrawer" data-conversation-chat="${conversationMainActive?esc(String(S.conversationPanel?.id??S.conversationPanel?.newDraftKey??'')):''}">${detailHandleH}${drawerInner}</div>`;
  const railHandleH=focusConversation?"":`<div class="rail-resize-handle ${S.railCollapsed?"is-collapsed":""}" id="rgRailHandle" role="separator" aria-label="调整侧边栏宽度" data-app-i18n-aria-label="shell.sidebarResize" aria-orientation="vertical" aria-valuemin="0" aria-valuemax="${RAIL_COMFORTABLE_WIDTH}" aria-valuenow="${S.railCollapsed?0:activeRailWidth()}" aria-valuetext="${S.railCollapsed?"已折叠":activeRailMode()==="assistant"?"对话宽度":"工作区宽度"}" data-app-i18n-aria-valuetext="shell.${S.railCollapsed?"sidebarCollapsed":activeRailMode()==="assistant"?"sidebarConversationWidth":"sidebarWorkspaceWidth"}" tabindex="0" onpointerdown="railResizeStart(event)" onkeydown="railResizeKeydown(event)"></div>`;
  const railControlsH=`<div id="rgRailControls">${railHandleH}${S.railCollapsed?RunTeamsShell.collapsedActions(ICON):""}</div>`;
  const railWidth=S.railCollapsed?0:activeRailWidth();
  const drawerWidth=showDrawer?`${activeRightDetailWidth()}px`:"0px";
  const visibleDrawerWidth=focusConversation?"0px":drawerWidth;
  const cols    = focusConversation?"minmax(0,1fr) 0 0":`${railWidth}px minmax(0,1fr) ${visibleDrawerWidth}`;
  const railEdge=focusConversation?"100%":`${railWidth}px`;
  let midNew=false,playCardMoves,conversationNeedsInitialScroll=!app._sig||animateConversationSwitch,conversationDebugActive=!!conversationDebugDescriptor();
  const g=(id)=>document.getElementById(id);
  const documentFocus=app._documentReader&&app._documentReader===S.docReader
    ?captureDocumentReaderFocus(g('rgMid')):null;
  app._documentReader=S.docReader;
  const restoreWorkStatus=app._workStatusGeneration===_workspaceBusinessGeneration?RunTeamsWorkStatus.capture(app):null;
  if(!app._sig){
    const shellClasses=[S.workspaceStartup?.deferChrome&&!S.workspaceStartup.chromeReady&&!S.workspaceStartup.navigationDetached?"conversation-chrome-pending":"",S.railCollapsed?"rail-collapsed":"",workspacePipelineLayout?"pipeline-layout":"",boardShellLayout?"source-pipeline-layout":"",focusConversation?"conversation-focus":"",conversationDrawerUnderHeader?"conversation-drawer-under-header":"",workspaceSwitching?"workspace-switching":"",workspaceTabsVisible?"":"workspace-tabs-empty"].filter(Boolean).join(" ");
    app.innerHTML=RunTeamsShell.frame({classes:shellClasses,columns:cols,railEdge,drawerWidth:visibleDrawerWidth,detailOpen:showDrawer,rail:railH,tabs:workspaceTabsShell,head:workspacePipelineHeadH,content:midH,drawer:drawerH,controls:railControlsH});
    app._sig={rail:railH,workspaceTabs:workspaceTabsShell,pipelineHead:workspacePipelineHeadH,mid:midH,drawer:drawerH,drawerKey:selKey,railControls:railControlsH,cols,railEdge}; midNew=true;window.RunTeamsReplyContent?.mountReady?.(g("rgMid"));
  } else {
    const s=app._sig;
    g("rgBody").classList.toggle("rail-collapsed",S.railCollapsed);g("rgBody").classList.toggle("pipeline-layout",workspacePipelineLayout);g("rgBody").classList.toggle("source-pipeline-layout",boardShellLayout);g("rgBody").classList.toggle("conversation-focus",focusConversation);g("rgBody").classList.toggle("conversation-drawer-under-header",conversationDrawerUnderHeader);g("rgBody").classList.toggle("workspace-switching",workspaceSwitching);if(workspaceSwitching)g("rgBody").style.transition="none";g("rgBody").dataset.drawerWidth=visibleDrawerWidth;g("rgBody").dataset.detailOpen=String(showDrawer);
    g("rgBody").classList.toggle("workspace-tabs-empty",!workspaceTabsVisible);
    g("rgBody").classList.toggle("conversation-chrome-pending",!!S.workspaceStartup?.deferChrome&&!S.workspaceStartup.chromeReady&&!S.workspaceStartup.navigationDetached);
    if(s.cols!==cols){ g("rgBody").style.gridTemplateColumns=cols; s.cols=cols; }
    if(s.railEdge!==railEdge){ g("rgBody").style.setProperty("--rail-edge-x",railEdge);s.railEdge=railEdge; }
    if(s.rail!==railH){
      const o=g("rgRail"),om=o?.querySelector(".railmid"),os=document.getElementById("conversation_scroll");
      const st=om?om.scrollTop:S.railNavScrollTop,ast=os?os.scrollTop:0,followLatest=conversationScrollNearBottom(os);
      const active=document.activeElement,recentFocus=o?.contains(active)?active.dataset.recentFocus:null;
      S.railNavScrollTop=st;
      if(!RunTeamsShell.patchSections(o,s.rail,railH,[['.rail-pending-list'],['.rail-favorites'],['.rail-pipeline-status'],['.pipeline-sec'],['.rail-recent']]))o.outerHTML=railH;
      s.rail=railH;
      const n=g("rgRail"),nm=n?.querySelector(".railmid"),ns=document.getElementById("conversation_scroll");
      if(nm)nm.scrollTop=st;
      if(ns&&ns!==os){if(followLatest)ns.scrollTop=ns.scrollHeight;else ns.scrollTop=ast;syncConversationScrollState(ns);}
      if(recentFocus&&document.activeElement===document.body){
        const section=n?.querySelector('[data-rail-section="recent"]');
        const target=section&&[...section.querySelectorAll('[data-recent-focus]')].find(node=>node.dataset.recentFocus===recentFocus);
        (target?.getClientRects().length?target:section?.querySelector('summary'))?.focus({preventScroll:true});
      }
    }
    if(s.workspaceTabs!==workspaceTabsShell){RunTeamsShell.patchWindowTabs(g("rgWorkspaceTabs"),workspaceTabsH);s.workspaceTabs=workspaceTabsShell;}
    if(s.pipelineHead!==workspacePipelineHeadH&&!RunTeamsSourcePipelines.current()?.nameEdit?.isConnected&&!RunTeamsTeams.nameEditing()){g("rgPipelineHead").outerHTML=workspacePipelineHeadH;s.pipelineHead=workspacePipelineHeadH;}
    if(s.mid!==midH){ const o=g("rgMid"),oc=o&&o.querySelector(".board"),oldConversationScroll=document.getElementById("conversation_scroll"),conversationScrollTop=oldConversationScroll?.scrollTop||0,conversationFollow=conversationScrollNearBottom(oldConversationScroll),sameMainView=!mainViewChanged,mainPosition=sameMainView?captureMainWorkspacePosition():null,processState=sameMainView&&!animateConversationSwitch?conversationCaptureProcessState(o):null,sx=sameMainView&&oc?oc.scrollLeft:0,laneScrolls=sameMainView&&oc?[...oc.querySelectorAll(".lane[data-node-id]")].map(lane=>[lane.dataset.nodeId,lane.scrollTop]):[];
      if(sameMainView&&!workspaceSwitching&&pipelineWorkspace&&app._workStatusGeneration===_workspaceBusinessGeneration)playCardMoves=RunTeamsSourcePipelines.captureCardMoves(oc);
      const stableTranscript=sameMainView&&!animateConversationSwitch&&conversationMainActive&&!S.conversationPanel?.busy&&oldConversationScroll?.querySelector('.conversation-messages:not(.is-empty)')&&
        !document.activeElement?.closest('.agent-question-dock')&&RunTeamsShell.patchSections(o,s.mid,midH,[['.rail-assistant-input'],['.conversation-messages a.doc-internal-link','href']]);
      const stableBoard=sameMainView&&pipelineWorkspace&&o.querySelector('.source-pipeline-layers .pipeline-chat-dock')&&
        !document.activeElement?.closest('.agent-question-dock')&&RunTeamsShell.patchSections(o,s.mid,midH,[['.pipeline-chat-dock']]);
      if(!stableBoard&&!stableTranscript&&(!sameMainView||!conversationPatchQuestionFocus(o,midH)))o.outerHTML=midH;
      s.mid=midH;midNew=true;if(!stableTranscript)window.RunTeamsReplyContent?.mountReady?.(g("rgMid"));restoreMainWorkspacePosition(mainPosition);if(!stableTranscript)conversationRestoreProcessState(g("rgMid"),processState);const nc=g("rgMid").querySelector(".board");if(nc&&sx)nc.scrollLeft=sx;if(nc){const nextLanes=[...nc.querySelectorAll(".lane[data-node-id]")];laneScrolls.forEach(([nodeId,scrollTop])=>{const lane=nextLanes.find(item=>item.dataset.nodeId===nodeId);if(lane&&scrollTop)lane.scrollTop=scrollTop;});}const nextConversationScroll=document.getElementById("conversation_scroll");if(nextConversationScroll&&nextConversationScroll!==oldConversationScroll){nextConversationScroll.scrollTop=conversationFollow?nextConversationScroll.scrollHeight:conversationScrollTop;syncConversationScrollState(nextConversationScroll);}}
    const drawer=g("rgDrawer"),activityPatched=drawer.hasAttribute("data-activity-patched");
    if((s.drawer!==drawerH||activityPatched)&&(s.drawerKey!==selKey||!(window.RunTeamsEmployeeDrawerHeader?.holdDescription()||window.RunTeamsEmployeeConfiguration?.holdInlineInput()||window.RunTeamsSourcePipelinePanels?.holdDrawer()))){
      const sameDrawer=s.drawerKey===selKey,position=sameDrawer?captureRightWorkspacePosition():null;
      const attemptFocus=sameDrawer&&!workspaceSwitching&&!mainViewChanged&&drawer.contains(document.activeElement)?document.activeElement.dataset?.attemptFocus:null;
      const workbenchRetryFocus=sameDrawer&&!mainViewChanged&&!workspaceSwitching&&window.RunTeamsCreatorWork?.hasRetryFocus(drawer);
      if(!sameDrawer||mainViewChanged||workspaceSwitching||activityPatched||!RunTeamsAssetOverview.patchDrawer(drawer,s.drawer,drawerH))drawer.outerHTML=drawerH;
      s.drawer=drawerH;s.drawerKey=selKey;if(position)restoreRightWorkspacePosition(position);
      if(attemptFocus)RunTeamsWorkRecords.focusAttemptControl(attemptFocus);
      if(workbenchRetryFocus)RunTeamsCreatorWork.restoreRetryFocus(g("rgDrawer"));
    }
    else s.drawerKey=selKey;
    if(s.railControls!==railControlsH){g("rgRailControls").outerHTML=railControlsH;s.railControls=railControlsH;}
  }
  app._workStatusGeneration=_workspaceBusinessGeneration;
  restoreWorkStatus?.();
  RunTeamsWorkspaceTheme.sync(g("rgBody"),S.activeWorkspaceKey,pipelineWorkspace||employeeConversation,
    workspaceAppearance?.workspace_background_src,workspaceAppearance?.workspace_background_color);
  playCardMoves?.(g('rgMid')?.querySelector('.core-pipeline-board'));
  RunTeamsHeaderStatus.sync();
  RunTeamsSourcePipelines.syncSidebarMotion();
  RunTeamsSourcePipelines.syncCardMotion();
  RunTeamsStaticPages.restoreComposer(composerFrame);
  if(pipelineWorkspace)RunTeamsSourcePipelines.animateComposer(sourcePipeline);
  if(workspaceSwitching)requestAnimationFrame(()=>requestAnimationFrame(()=>{const body=document.getElementById("rgBody");body?.classList.remove("workspace-switching");body?.style.removeProperty("transition");}));
  if(pipelineWorkspace){
    if(workspaceSwitching&&RunTeamsSourcePipelines.dockPanel()&&!sourcePipeline.messagesCollapsed)restoreConversationReadingPosition(S.conversationPanel);
  }
  syncRailChatActivity();
  if(activeRailMode()==="assistant"&&railConversationIsVisible(S.conversationPanel)){if(conversationDebugActive&&conversationNeedsInitialScroll)setTimeout(()=>{const scroll=document.getElementById("conversation_scroll");if(scroll){scroll.scrollTop=0;syncConversationScrollState(scroll);}},0);else if(conversationNeedsInitialScroll){const owner=S.conversationPanel;if(openingSavedChat||owner?.readingPosition)restoreConversationReadingPosition(owner);else setTimeout(()=>restoreConversationReadingPosition(owner),0);}else requestAnimationFrame(()=>syncConversationScrollState(document.getElementById("conversation_scroll")));}
  if(activeRailMode()==="assistant"&&!S.railRouteHydrating&&!railConversationIsVisible(S.conversationPanel))setTimeout(()=>ensureRailConversation({focus:false}),0);
  if(animateMainSwitch&&!openingSavedChat)requestAnimationFrame(()=>playSwitchAnimation(g("rgMid"),"main"));
  if(animateConversationSwitch&&!openingSavedChat)requestAnimationFrame(()=>playSwitchAnimation(g("rgMid")?.querySelector(".conversation-main"),"conversation"));
  if(pendingRailMode&&pendingRailMode!==activeRailMode())requestAnimationFrame(()=>setRailMode(pendingRailMode));
  requestAnimationFrame(()=>{syncRailScrollState(g("rgRail")?.querySelector(".railmid"));syncRailMarquees(g("rgRail"));});
  decorateCoreEmployeeSettings();
  locateRailActiveItem();
  if(startupEditor&&editorOwner===S.conversationPanel&&(editingDock||S.workspaceStartup?.panel===editorOwner)){
    const replacement=document.getElementById('conversation_box');
    if(replacement&&replacement!==startupEditor&&replacement.isContentEditable)replacement.replaceWith(startupEditor);
    if(startupFocused){startupEditor.focus({preventScroll:true});if(startupSelection)restoreConversationSelection('panel',startupSelection.start,startupSelection.end);}
  }
  RunTeamsHost.lifecycle.restoreRender?.(hostRenderState);
  RunTeamsStaticPages.restore(staticInput);
  if(documentFocus&&document.activeElement===document.body)restoreDocumentReaderFocus(g('rgMid'),documentFocus);
  syncListSelection();
  docsObserveNextPage();
  botListSyncScroll(botListPosition);
  RunTeamsShell.syncHistoryControls();
  RunTeamsPanelMotion.finish(panelMotion,app);
  mountDocumentPdf();
  RunTeamsAssetOverview.observeKnowledgeImages(g('rgDrawer'));
  RunTeamsHost.lifecycle.afterRender();
  if(typeof RunTeamsEmployeeDrawerHeader!=='undefined')RunTeamsEmployeeDrawerHeader.decorate();
  if(typeof RunTeamsCreatorWork!=='undefined')RunTeamsCreatorWork.sync();
  if(typeof RunTeamsEmployeeAvatarLive!=='undefined')RunTeamsEmployeeAvatarLive.sync();
  if(document.activeElement===document.body)restoreDraftPreview?.()?.focus({preventScroll:true});
  scheduleAutoRefresh();
}

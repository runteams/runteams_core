/* Right detail workspace: selection, drawer shell, header and reading position. */
function scrollDrawerHorizontalTarget(event,drawerElement,delta){
  let node=event.target instanceof Element?event.target:null;
  while(node&&node!==drawerElement){const style=getComputedStyle(node),max=Math.max(0,node.scrollWidth-node.clientWidth);if(max>1&&/(auto|scroll)/.test(style.overflowX||"")){const next=Math.max(0,Math.min(max,node.scrollLeft+delta));if(next!==node.scrollLeft){node.scrollLeft=next;return true;}}node=node.parentElement;}
  return false;
}
function isolateDrawerHorizontalWheel(event,drawerElement){
  const delta=boardWheelDelta(event);if(delta==null)return false;
  event.preventDefault();event.stopPropagation();scrollDrawerHorizontalTarget(event,drawerElement,delta);return true;
}

// One right-hand workspace; switching replaces its content without stacking drawers.
function detailWorkspaceContext(){
  const panel=S.conversationPanel,assistant=activeRailMode()==='assistant';
  return JSON.stringify([workspaceAccountCacheToken(),RunTeamsHost.session.workspace(S)||'',RunTeamsHost.session.deviceScope(S),_workspaceBusinessGeneration,
    assistant?'conversation':S.surface,S.surface==='source-pipeline'?RunTeamsSourcePipelines.key(S.sourcePipelineWorkspace?.reference||{}):'',assistant?[panel?.kind,panel?.id??panel?.newDraftKey??null,
      RunTeamsEmployeeDirectory.referenceKey(RunTeamsEmployeeDirectory.panelReference(panel)),
      panel?.context?.creator_local_source_id,panel?.context?.creator_employee_source]:null]);
}
function detailWorkspaceView(selection){
  if(selection.type==='employee-overview'&&S.conversationPanel?.id===selection.id)return {key:'employee-overview:'+selection.id,content:RunTeamsAssetOverview.employeeDrawer};
  const contributed=RunTeamsHost.resources.detail(selection);if(contributed)return contributed;
  if(['team-goal','team-task','team-overview'].includes(selection.type))return RunTeamsTeams.drawerView(selection);
  if(selection.type==='source-pipeline'&&RunTeamsSourcePipelines.taskWorkspace())return {key:selection.type+':'+selection.id,content:()=>RunTeamsSourcePipelines.drawer()};
  const adapters={
    'creator-work':globalThis.RunTeamsCreatorWork,
    'creator-assets':globalThis.RunTeamsCreatorAuthor,
    'employee-configuration':globalThis.RunTeamsEmployeeConfiguration
  };
  if(Object.hasOwn(adapters,selection.type)){
    const adapter=adapters[selection.type],current=adapter?.current();
    return current?{key:selection.type+':'+(current.id||selection.id||''),content:()=>adapter.drawer()}:null;
  }
  const task=['core-workflow','core-employee-run'].includes(selection.type)&&
    (deviceWorkDetailActive()||conversationContextType(S.conversationPanel)==='worker'&&['chat','work'].includes(conversationIntent(S.conversationPanel)));
  if(!['core-results','core-employee-editor'].includes(selection.type)&&!task)return null;
  return {key:selection.type+':'+(selection.id||''),content:()=>selection.type==='core-employee-editor'?coreEmployeeEditorDrawer():selection.type==='core-employee-run'?coreEmployeeRunDrawer():selection.type==='core-results'?contextResultsDrawer():coreWorkflowDrawer()};
}
function detailWorkspaceDomCurrent(){
 const owner=document.getElementById('rgDrawer')?.dataset?.conversationChat;
 if(owner==null)return true;
 return activeRailMode()==='assistant'?owner===String(S.conversationPanel?.id??S.conversationPanel?.newDraftKey??''):!owner;
}
function detailWorkspaceController(){
  return detailWorkspaceController.instance||(detailWorkspaceController.instance=RunTeamsDetailWorkspace.create({
    read:()=>S.sel,write:value=>{S.sel=value;},context:detailWorkspaceContext,resolve:detailWorkspaceView,
    guard:()=>false,
    capture:selection=>{
      if(!['core-results','creator-assets','employee-configuration','employee-overview'].includes(selection?.type)||!detailWorkspaceDomCurrent())return;
      if(selection?.type==='core-results')globalThis.RunTeamsWorkRecords?.capture();
      if(selection?.type==='creator-assets')globalThis.RunTeamsCreatorAuthor?.capture();
      if(['employee-configuration','employee-overview'].includes(selection?.type))globalThis.RunTeamsEmployeeConfiguration?.capture();
    },
    returnTo:selection=>selection?.overviewReturn||(selection?.type==='core-employee-editor'?_coreEmployeeEditorReturn:null),
    changed:()=>{++_detailOpenSequence;},
    leave:(previous,next,reason)=>{
      if(reason==='close'&&!next)RunTeamsAssetOverview.closed();
      closeTransientMenus();
      if((previous?.employeeTaskWorkspace||previous?.employeeTask)&&!next&&reason!=='context'){
        const url=appRouteLocation();['results','item','delivery'].forEach(key=>url.searchParams.delete(key));
        setAppUrl(url.pathname+url.search+url.hash,true);
      }
      if(previous?.type==='core-results'){
        ++_contextResultsSequence;
        if(reason!=='restore'&&reason!=='context'){
          const url=appRouteLocation();['results','item','delivery'].forEach(key=>url.searchParams.delete(key));
          if(next?.type==='core-workflow')url.searchParams.set('workflow',next.id);else url.searchParams.delete('workflow');
          setAppUrl(url.pathname+url.search+url.hash,true);
        }
      }
      if(reason!=='context'&&detailWorkspaceDomCurrent()){
        if(['employee-configuration','employee-overview'].includes(previous?.type)||previous?.type==='source-pipeline'&&['position','settings','work'].includes(previous.id))globalThis.RunTeamsEmployeeConfiguration?.leave?.();
        if(previous?.type==='source-pipeline'&&previous.id==='work')globalThis.RunTeamsSourcePipelinePanels?.leaveTaskConfiguration();
      }
      if(previous?.type==='creator-assets')globalThis.RunTeamsCreatorAuthor?.leave?.();
      if(['team-goal','team-task','team-overview'].includes(previous?.type))globalThis.RunTeamsTeams?.drawerLeft(previous,next,reason);
      if(previous?.type==='creator-work'&&next?.type!=='creator-work')globalThis.RunTeamsCreatorWork?.suspend();
      if(previous?.type==='core-employee-editor'&&next?.type!=='core-employee-editor')leaveCoreEmployeeEditor();


    }
  }));
}
function selectDetailWorkspace(selection){
  const previous=S.sel;
  if(selection&&previous&&RunTeamsAssetOverview.active()&&
     ['core-results','employee-configuration','creator-work','creator-assets'].includes(selection.type)){
    selection.overviewReturn=previous;
  }
  return detailWorkspaceController().select(selection);
}
function updateDetailWorkspace(selection,expected=S.sel){return detailWorkspaceController().update(selection,expected);}
function resetDetailWorkspace(){return detailWorkspaceController().select(null,'context');}
function requestDetailWorkspaceLeave(action){return detailWorkspaceController().guard(action);}
function detailDrawerEmployeeIdentity(item={}, {actions="",status=""}={}){
  const name=item.name||"员工",description=item.description||(item.skills||[]).map(skill=>skill.summary).filter(Boolean).join(" ");
  return `<div class="detail-employee-identity"><div class="detail-employee-title-row core-employee-editor-name-line"><div class="tt" title="${esc(name)}">${esc(name)}</div>${actions?`<div class="detail-employee-action-slot">${actions}</div>`:""}</div><div class="sub" title="${esc(description)}">${esc(description)}</div>${status}</div>`;
}
// One heading template for drawer titles, descriptions and platform metadata.
const detailDrawerGraphemes=typeof Intl.Segmenter==="function"?new Intl.Segmenter():null;
function detailDrawerTextWithAction(text,action,textKey){
  if(textKey)return `<span class="detail-drawer-inline-tail"><span data-app-i18n="${esc(textKey)}">${esc(text)}</span>${action}</span>`;
  const graphemes=detailDrawerGraphemes?.segment(text);
  const previousGrapheme=end=>graphemes?.containing(end-1)?.index??
    end-(text.slice(0,end).match(/.\p{Mark}*$/u)?.[0].length||0);
  const lastWord=text.match(/\b[a-z0-9]{1,10}[.!?,:;]?$/i)?.[0];
  let end=lastWord?text.length-lastWord.length:previousGrapheme(text.length);
  if(end>0&&/^[。！？；，、：]$/.test(text.slice(end))){
    end=previousGrapheme(end);
  }
  return `${esc(text.slice(0,end))}<span class="detail-drawer-inline-tail">${esc(text.slice(end))}${action}</span>`;
}
function detailDrawerHeading(title,description="",metadata="",afterDescription="",{titleKey,descriptionKey,descriptionMarkdown=false,titleAction="",descriptionAction="",afterTitle="",titleLeading=""}={}){
  const titleAttrs=titleAction?` aria-label="${esc(title)}"${titleKey?` data-app-i18n-aria-label="${esc(titleKey)}"`:""}`:
    titleKey?` data-app-i18n="${esc(titleKey)}"`:"";
  const titleMarkup=`<h2 class="detail-drawer-title"${titleAttrs}>${titleAction?detailDrawerTextWithAction(title,titleAction,titleKey):esc(title)}</h2>`;
  const descriptionMarkup=metadata?`<div class="detail-drawer-description">${metadata}</div>`:description&&descriptionMarkdown&&!descriptionKey?
    `<div class="detail-drawer-description markdown-compact">${renderMarkdown(description)}</div>${descriptionAction}`:
    description?`<p class="detail-drawer-description"${descriptionKey&&!descriptionAction?` data-app-i18n="${esc(descriptionKey)}"`:""}>${descriptionAction?detailDrawerTextWithAction(description,descriptionAction,descriptionKey):esc(description)}</p>`:"";
  const withAction=(markup,action,kind)=>action?`<div class="detail-drawer-heading-row detail-drawer-heading-row--${kind}">${markup}</div>`:markup;
  const heading=withAction(titleMarkup,titleAction,"title");
  return `<div class="detail-drawer-heading">${titleLeading?`<div class="detail-drawer-heading-row detail-drawer-heading-row--identity">${titleLeading}${heading}</div>`:heading}${afterTitle}${withAction(descriptionMarkup,descriptionAction,"description")}${afterDescription}</div>`;
}
function detailDrawerHeader(content,className="",actions="",back=""){
  return {
    toolbar:back||actions?`<div class="detail-drawer-header-stack"><div class="detail-drawer-tools">${back}<span class="detail-drawer-tool-spacer"></span>${actions?`<div class="detail-drawer-actions">${actions}</div>`:""}</div></div>`:"",
    intro:`<section class="workspace-detail-head detail-drawer-intro ${className}">${content}</section>`,
  };
}

function detailDrawerActions(actions){
  return actions?`<div class="detail-drawer-inline-actions">${actions}</div>`:"";
}
function detailDrawerShell({className="",header="",body="",bodyClass="",attrs="",introClass=""}={}){
  const toolbar=typeof header==="object"&&header?header.toolbar||"":header;
  const intro=typeof header==="object"&&header?header.intro||"":"";
  const summary=introClass&&intro?`<div class="${introClass}">${intro}</div>`:"";
  const content=`<div class="db right-detail-body ${bodyClass}">${summary?"":intro}${body}</div>`;
  const scroll=summary?`<div class="right-detail-scroll">${summary}${content}</div>`:content;
  return `<aside class="drawer right-detail-drawer ${className}"${attrs?` ${attrs}`:""}>${toolbar}${scroll}</aside>`;
}

function closeDetailWorkspace(){if(detailWorkspaceController().close())render();}
function rightWorkspacePositionKey(){return S.sel?`${S.sel.type}:${String(S.sel.id||"")}`:"";}
function captureRightWorkspacePosition(){
  if(!detailWorkspaceDomCurrent())return null;
  const scroll=document.querySelector("#rgDrawer .drawer > :is(.right-detail-scroll, .db)");
  return scroll?{key:rightWorkspacePositionKey(),top:scroll.scrollTop,left:scroll.scrollLeft}:null;
}
function restoreRightWorkspacePosition(position){
  if(!position||position.key!==rightWorkspacePositionKey())return;
  const scroll=document.querySelector("#rgDrawer .drawer > :is(.right-detail-scroll, .db)");if(!scroll)return;
  scroll.scrollTop=Number(position.top)||0;scroll.scrollLeft=Number(position.left)||0;
}

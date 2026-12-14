/* Sidebar: sections, search, width, employee list and recent conversations. */
function toggleRailSection(key,open){
  if(!(key in S.railSections))return;
  S.railSections[key]=typeof open==="boolean"?open:!S.railSections[key];
  try{ localStorage.setItem(RAIL_SECTIONS_KEY,JSON.stringify(S.railSections)); }catch(e){}
  document.querySelectorAll(`details[data-rail-section="${key}"]`).forEach(details=>details.open=S.railSections[key]);
  const head=document.querySelector(`.rail-section-head[data-section="${key}"]`);
  const body=document.getElementById("rail-section-"+key);
  if(head){
    head.setAttribute("aria-expanded",String(S.railSections[key]));
    head.classList.toggle("is-open",S.railSections[key]);
    head.classList.toggle("is-collapsed",!S.railSections[key]);
  }
  if(body){body.classList.toggle("collapsed",!S.railSections[key]);body.setAttribute("aria-hidden",String(!S.railSections[key]));}
  requestAnimationFrame(()=>syncRailScrollState(document.querySelector(".railmid")));
}
function toggleRailSectionDetails(event,key){
  event.preventDefault();toggleRailSection(key);
  event.currentTarget.closest('details').open=S.railSections[key];
}
function expandRailSection(key){
  if(!(key in S.railSections)||S.railSections[key])return;
  S.railSections[key]=true;
  try{localStorage.setItem(RAIL_SECTIONS_KEY,JSON.stringify(S.railSections));}catch(e){}
}

function saveRailPinnedChats(){try{workspaceBusinessStorage.setItem(RAIL_PINNED_CHATS_KEY,JSON.stringify(S.railPinnedChats));}catch(e){}}
function railChatPinned(cid){return S.railPinnedChats.includes(Number(cid));}
function railOrderedChats(){const visible=S.chats.filter(item=>item.kind!=="automation"),byId=new Map(visible.map(item=>[Number(item.id),item])),pinned=S.railPinnedChats.map(id=>byId.get(Number(id))).filter(Boolean),pinnedIds=new Set(pinned.map(item=>Number(item.id)));return pinned.concat(visible.filter(item=>!pinnedIds.has(Number(item.id))));}
function togglePinnedChat(cid){cid=Number(cid);if(railChatPinned(cid))S.railPinnedChats=S.railPinnedChats.filter(id=>Number(id)!==cid);else S.railPinnedChats=[...S.railPinnedChats,cid];saveRailPinnedChats();render();const pinned=railChatPinned(cid);toast(pinned?"已置顶对话":"已取消置顶","ok",pinned?"conversationDetail.pinned":"conversationDetail.unpinned");}

function railOtherChats(){return railOrderedChats();}
function railSearchMatches(item,query){return !query||String(item.name||item.title||"").normalize("NFKC").toLowerCase().includes(query);}
function isDefaultChatTitle(item){return item.title_source==="pending"&&item.title==="新对话";}
function railSearchText(key,label){return `<span data-app-i18n="${key}">${esc(label)}</span>`;}
function railSearchEmptyHtml(query){
  if(!query)return `<div class="rail-command-empty">${ICON("search")}<b data-app-i18n="globalSearch.prompt">输入关键词开始搜索</b></div>`;
  return `<div class="rail-command-empty">${RunTeamsEmptyStates.markup('globalSearch',{titleKey:'globalSearch.noResults'})}</div>`;
}

function railSearchSectionStatus(id,loading,failed,loadingKey,loadingLabel,failureKey,failureLabel,retry){
  return RunTeamsLoadFailure.sectionStatus({
    key:'rail-search-'+id,loading,loadingKey,loadingLabel,
    title:failed?failureLabel:'',titleKey:failureKey,retry,focusFallback:'#rail_search_input'
  });
}

let _railDocumentSearchSequence=0,_railDocumentSearchTimer=null;
function searchRailDocuments(immediate=false){
  clearTimeout(_railDocumentSearchTimer);
  const query=String(S.railQuery||'').trim(),sequence=++_railDocumentSearchSequence,binding=documentsBinding();
  const unavailable=!!query&&!documentsLocalAvailable();
  const previous=S.railDocumentSearch,queryChanged=query!==previous?.query;
  const state={query,rows:queryChanged?[]:previous.rows,loading:!!query&&!unavailable,error:false,
    has_more:!queryChanged&&previous.has_more,unavailable,removed:queryChanged?new Set():previous.removed};
  S.railDocumentSearch=state;
  railSearchRenderResults(queryChanged);if(!query||unavailable)return Promise.resolve();
  const read=async()=>{
    try{
      const result=await api('/api/device/work/documents?paged=1&limit=8&q='+encodeURIComponent(query),undefined,undefined,{readGroup:'global-documents',readSequence:sequence});
      if(sequence!==_railDocumentSearchSequence||binding!==documentsBinding()||!S.railSearchOpen)return;
      if(result.error||!Array.isArray(result.documents)||typeof result.has_more!=='boolean')throw Error('Document search failed');
      deviceChatRemember(result);state.rows=result.documents.filter(row=>!state.removed.has(Number(row.id)))
        .map(row=>({...row,storage_scope:'device'}));state.has_more=result.has_more;
    }catch{
      if(sequence===_railDocumentSearchSequence&&binding===documentsBinding())state.error=true;
    }finally{
      if(sequence===_railDocumentSearchSequence&&binding===documentsBinding()){state.loading=false;if(S.railSearchOpen)railSearchRenderResults(false);}
    }
  };
  if(immediate)return read();_railDocumentSearchTimer=setTimeout(read,320);
}
function railSearchOpenDocuments(){S.docsQuery=S.railQuery;closeRailSearch();return openDocs();}

function railSearchTitle(title,query){
  const normalized=title.normalize('NFKC').toLowerCase(),start=query?normalized.indexOf(query):-1;
  if(start<0)return esc(title);
  const end=start+query.length;
  const glyphs=railSearchGraphemes(title);
  let offset=0,first=-1,last=glyphs.length;
  for(let i=0;i<glyphs.length;i++){
    offset+=glyphs[i].normalize('NFKC').toLowerCase().length;
    if(first<0&&offset>start)first=i;
    if(offset>=end){last=i+1;break;}
  }
  if(first<0)return esc(title);
  const prefix=esc(glyphs.slice(0,first).join('')),match=esc(glyphs.slice(first,last).join(''));
  return `<span class="rail-command-match-before" data-full-prefix="${prefix}">${prefix}</span><mark>${match}</mark>${esc(glyphs.slice(last).join(''))}`;
}

const railSearchSegmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
function railSearchGraphemes(value){return Array.from(railSearchSegmenter.segment(value),({segment})=>segment);}
function railSearchFitTitles(){
  for(const prefix of document.querySelectorAll('#rail_search_results [data-full-prefix]')){
    prefix.textContent=prefix.dataset.fullPrefix;
    const title=prefix.parentElement,mark=title.querySelector('mark');
    if(!title.clientWidth||mark.getBoundingClientRect().right<=title.getBoundingClientRect().right)continue;
    const glyphs=railSearchGraphemes(prefix.dataset.fullPrefix);
    for(let count=Math.min(8,glyphs.length);count>=0;count--){
      prefix.textContent='…'+(count?glyphs.slice(-count).join(''):'');
      if(mark.getBoundingClientRect().right<=title.getBoundingClientRect().right)break;
    }
  }
}

function railSearchResultsHtml(){
  const query=S.railQuery.trim().normalize('NFKC').toLowerCase(),state=S.railDocumentSearch;
  const workspace=RunTeamsHost.session.workspace(S),pipelineState=RunTeamsSourcePipelines.catalogState();
  const row=(icon,name,action,typeKey,type,pin=false)=>{
    const kind=RunTeamsLocale.t(typeKey,{},type);
    return `<button class="rail-command-item" type="button" role="option" tabindex="-1" data-command-item onclick="${action}" title="${esc(name)}" aria-label="${esc(name+', '+kind)}"><span class="rail-command-icon">${ICON(icon)}</span><span class="rail-command-copy"><b>${railSearchTitle(name,query)}</b></span>${pin?`<span class="rail-command-pin" title="已置顶" data-app-i18n-title="globalSearch.pinned">${ICON('pin')}</span>`:''}<em data-app-i18n="${typeKey}">${type}</em></button>`;
  };
  const limit=(id,items,count,renderRow)=>{
    const capped=query&&!S.railSearchExpanded?.[id]&&items.length>count;
    const shown=capped||!query?items.slice(0,count):items;
    const label=capped?RunTeamsLocale.t('globalSearch.allSourceResults',{count:items.length},`查看全部 ${items.length} 条`):'';
    return shown.map(renderRow).join('')+(label?`<button class="rail-command-item rail-command-more" type="button" role="option" tabindex="-1" data-command-item data-rail-search-expand="${id}" onclick="railSearchExpand('${id}')">${esc(label)}</button>`:'');
  };
  const heading=(id,key,title,status='')=>`<div class="rail-command-heading"><h3 id="rail_search_${id}" data-app-i18n="${key}">${title}</h3>${status}</div>`;
  const group=(id,key,title,rows,status='')=>rows?`<section class="rail-command-section" role="group" aria-labelledby="rail_search_${id}">${status?'':heading(id,key,title)}${rows}</section>`:'';
  const defaultTitle=RunTeamsLocale.t('shell.newChat',{},'新对话');
  const chatTitle=item=>isDefaultChatTitle(item)?defaultTitle:item.title||RunTeamsLocale.t('globalSearch.untitledChat',{},'未命名对话');
  const chats=railOrderedChats().filter(item=>railSearchMatches(item,query)||
    (isDefaultChatTitle(item)&&railSearchMatches({title:defaultTitle},query)));
  const teams=RunTeamsSourcePipelines.items().filter(item=>railSearchMatches(item,query));
  const docs=state?.rows||[];
  const teamStatus=query&&!workspace?railSearchSectionStatus('pipelines',pipelineState.loading,pipelineState.failed,
    'globalSearch.pipelinesLoading','正在读取团队目录','globalSearch.pipelinesFailed','团队目录读取失败','RunTeamsSourcePipelines.refreshCatalog()'):'';
  const chatStatus=query&&!workspace&&documentsLocalAvailable()?railSearchSectionStatus('chats',!!refreshChatDirectory.pending||!S.chatDirectoryLoaded&&!S.chatDirectoryError,
    !!S.chatDirectoryError,'globalSearch.chatsLoading','正在读取对话','globalSearch.chatsFailed','对话读取失败','railSearchRefreshChats()'):'';
  const docStatus=query&&!workspace?railSearchSectionStatus('documents',state?.loading||!!state?.opening,state?.error,
    'globalSearch.loading','正在读取文档','globalSearch.failed','文档搜索失败','searchRailDocuments(true)'):'';
  const docNotice=state?.notice==='removed'?railSearchText('globalSearch.documentRemoved','文档已移除'):
    state?.unavailable?railSearchText('globalSearch.personal','登录后搜索文档'):'';
  const stableHeaders=[
    ['pipelines','shell.pipelines','团队',teamStatus],['chats','globalSearch.chats','对话',chatStatus],
    ['documents','shell.documents','文档',docStatus,docNotice]
  ].filter(([, , ,status,notice])=>status||notice);
  const headers=stableHeaders.map(([id,key,title,status,notice])=>heading(id,key,title,
    `${notice?`<span class="rail-search-notice" role="status">${notice}</span>`:''}${status}`)).join('');

  const chatsHtml=limit('chats',chats,query?14:8,item=>row('chat',chatTitle(item),
    `railSearchChoose('chat',${Number(item.id)})`,'globalSearch.chat','对话',railChatPinned(item.id)));
  const teamsHtml=limit('pipelines',teams,query?10:6,item=>row('flow',item.name,
    `closeRailSearch();RunTeamsSourcePipelines.openFromLink('${esc(RunTeamsSourcePipelines.pageRoute(item.reference))}')`,'globalSearch.pipeline','团队'));
  const docsHtml=docs.map(item=>{
    const id=Number(item.id),name=item.name||RunTeamsLocale.t('globalSearch.untitledDocument',{},'未命名文档');
    const result=row('file',name,`railSearchChoose('document',${id})`,'globalSearch.document','文档');
    if(state?.openError!==id)return result;
    const retry=railSearchSectionStatus('open-document-'+id,false,true,'globalSearch.openingDocument','正在打开文档',
      'globalSearch.openFailed','无法打开文档',`railSearchChoose('document',${id})`);
    return `<div class="rail-command-item-recovery">${result}${retry}</div>`;
  }).join('');
  const groups=group('pipelines','shell.pipelines','团队',teamsHtml,teamStatus)+group('chats','globalSearch.chats','对话',chatsHtml,chatStatus)
    +group('documents','shell.documents','文档',docsHtml,docStatus||docNotice);
  const status=workspace
    ?'<div class="rail-search-notice" role="status" data-app-i18n="globalSearch.workspace">切换到个人工作区搜索</div>'
    :!groups&&!headers?railSearchEmptyHtml(query):'';
  return `${headers?`<div class="rail-search-source-status">${headers}</div>`:''}
    <div id="rail_search_list" class="rail-command-list" ${!groups&&!status&&!state?.has_more?'hidden':''}>
    <div id="rail_search_options" role="listbox" aria-label="搜索结果" data-app-i18n-aria-label="globalSearch.results"${groups?'':' hidden'}>${groups}</div>
    ${status}${state?.has_more?'<button class="btn rail-command-doc-more" onclick="railSearchOpenDocuments()" data-app-i18n="globalSearch.allDocuments">查看所有匹配文档</button>':''}</div>`;
}

function railSearchExpand(id){
  const options=[...document.querySelectorAll('#rail_search_results [data-command-item]')];
  const index=options.findIndex(option=>option.dataset.railSearchExpand===id);
  if(index<0)return;
  S.railSearchIndex=index;railSearchSyncActive(false);
  S.railSearchExpanded={...S.railSearchExpanded,[id]:true};
  document.getElementById('rail_search_input')?.focus({preventScroll:true});
  railSearchRenderResults(false);railSearchSyncActive();
}
async function railSearchRefreshChats(){
  const read=refreshChatDirectory();
  railSearchRenderResults(false);
  try{await read;}catch{/* The section reflects the read error. */}
}

function railSearchSyncActive(scroll=true){
  const input=document.getElementById("rail_search_input"),items=[...document.querySelectorAll("#rail_search_results [data-command-item]")];
  const host=document.getElementById('railSearchHost'),fullTitle=host?.querySelector('.rail-command-full-title');
  input?.setAttribute('aria-expanded',String(!!items.length));
  if(!items.length){
    if(fullTitle)fullTitle.hidden=true;
    S.railSearchIndex=0;input?.removeAttribute('aria-activedescendant');return;
  }
  S.railSearchIndex=Math.max(0,Math.min(S.railSearchIndex,items.length-1));
  items.forEach((item,index)=>{
    const active=index===S.railSearchIndex;item.id=`rail_search_option_${index}`;item.classList.toggle("active",active);item.setAttribute("aria-selected",String(active));
  });
  const active=items[S.railSearchIndex];input?.setAttribute('aria-activedescendant',active.id);
  if(fullTitle){
    const title=active.querySelector('.rail-command-copy b');
    const reveal=host.dataset.keyboard==='true'&&title&&active.title&&
      (title.scrollWidth>title.clientWidth||title.textContent!==active.title);
    fullTitle.hidden=!reveal;
    if(reveal&&fullTitle.textContent!==active.title){
      fullTitle.textContent=active.title;fullTitle.title=active.title;
      fullTitle.scrollLeft=title.textContent===active.title?0:fullTitle.scrollWidth;
    }
  }
  if(scroll)active.scrollIntoView({block:"nearest"});
}
function railSearchRenderResults(reset=true){
  const results=document.getElementById("rail_search_results");if(!results)return;
  const focused=results.contains(document.activeElement),action=focused?document.activeElement.getAttribute('onclick'):'';
  const previous=reset?null:results.querySelector('[data-command-item].active');
  const selection=previous?.getAttribute('onclick');
  const previousList=document.getElementById('rail_search_list');
  const scrollTop=reset?0:previousList?.scrollTop;
  const bounds=previous?.getBoundingClientRect(),viewport=previousList?.getBoundingClientRect();
  const keepVisible=!!bounds&&!!viewport&&bounds.top>=viewport.top-1&&bounds.bottom<=viewport.bottom+1;
  if(reset)S.railSearchIndex=0;
  results.innerHTML=railSearchResultsHtml();RunTeamsLocale.apply(results);
  const list=document.getElementById('rail_search_list');if(list)list.scrollTop=scrollTop||0;
  railSearchFitTitles();
  const options=[...results.querySelectorAll('[data-command-item]')];
  if(selection){
    const retained=options.findIndex(option=>option.getAttribute('onclick')===selection);
    if(retained>=0)S.railSearchIndex=retained;
  }
  const hint=document.querySelector("#railSearchHost footer small");if(hint)hint.hidden=!options.length;
  railSearchSyncActive(keepVisible&&document.activeElement===document.getElementById("rail_search_input"));
  if(focused){
    const target=action&&[...results.querySelectorAll('button:not(:disabled)')].find(button=>button.getAttribute('onclick')===action);
    (target||document.getElementById("rail_search_input"))?.focus({preventScroll:true});
  }
}
function bindSearchInput(input,update){
  if(!input||input._searchInputBound)return;
  input._searchInputBound=true;
  input.addEventListener('compositionstart',()=>{input.dataset.composing='true';});
  input.addEventListener('compositionend',()=>{delete input.dataset.composing;update(input);});
  input.addEventListener('input',event=>{
    if(!event.isComposing&&input.dataset.composing!=='true')update(input);
  });
}
function searchKeyComposing(event){
  return event.isComposing||event.keyCode===229||event.target?.dataset?.composing==='true';
}
function openRailSearch(trigger){
  const newChatShortcut=RunTeamsShell.commandShortcut('N');
  const existing=document.getElementById("railSearchHost");if(existing){existing.querySelector("#rail_search_input")?.focus();return;}
  S.railSearchOpen=true;S.railQuery="";S.railSearchIndex=0;S.railSearchExpanded={};
  const host=document.createElement("div");host.id="railSearchHost";host._returnFocus=trigger||(document.activeElement===document.body?document.querySelector(".rail-top-search"):document.activeElement);
  RunTeamsWorkspaceTheme.themeOverlay(host,host._returnFocus||undefined);
  host.innerHTML=`<div class="rail-command-scrim" onclick="if(event.target===this)closeRailSearch(true)"><section class="rail-command" role="dialog" aria-modal="true" aria-label="搜索对话、团队和文档" data-app-i18n-aria-label="shell.searchLabel"><div class="rail-command-search"><label class="rt-search-field rt-search-field--command">${ICON("search")}<input id="rail_search_input" role="combobox" aria-controls="rail_search_options" aria-autocomplete="list" aria-expanded="false" autocomplete="off" spellcheck="false" placeholder="搜索关键词" data-app-i18n-placeholder="shell.searchPlaceholder" aria-label="搜索对话、团队和文档" data-app-i18n-aria-label="shell.searchLabel" onkeydown="railSearchKeydown(event)"></label><kbd>Esc</kbd></div><div class="rail-command-results" id="rail_search_results"></div><footer><button type="button" aria-keyshortcuts="${newChatShortcut.aria}" onclick="railSearchNewChat()">${ICON("square-pen")}<span data-app-i18n="shell.newChat">新对话</span><kbd>${newChatShortcut.label}</kbd></button><small data-app-i18n="globalSearch.keyboard">↑↓ 选择 ↵ 打开</small><span class="rail-command-full-title" tabindex="0" hidden></span></footer></section></div>`;
  host.addEventListener('pointerdown',()=>{
    if(host.dataset.keyboard!=='true')return;
    delete host.dataset.keyboard;railSearchSyncActive(false);
  });
  host.addEventListener('keydown',event=>{
    if(searchKeyComposing(event))return;
    if(event.key==='Escape'){event.preventDefault();closeRailSearch(true);return;}
    if(event.key!=='Tab')return;
    const controls=[...host.querySelectorAll('input,button:not(:disabled)')].filter(node=>node.tabIndex>=0&&node.getClientRects().length);
    const first=controls[0],last=controls.at(-1);
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
  });
  document.body.appendChild(host);document.body.classList.add("rail-command-open");S.railDocumentSearch=null;railSearchRenderResults();
  const input=host.querySelector("#rail_search_input");
  bindSearchInput(input,railSearchInput);RunTeamsLocale.apply(host);input.focus();
  document.fonts?.ready.then(railSearchFitTitles);
}
function closeRailSearch(restoreFocus=false){
  const host=document.getElementById("railSearchHost"),returnFocus=host?._returnFocus;
  host?.remove();document.body.classList.remove("rail-command-open");S.railSearchOpen=false;S.railQuery="";S.railDocumentSearch=null;++_railDocumentSearchSequence;clearTimeout(_railDocumentSearchTimer);
  if(restoreFocus)(returnFocus?.isConnected?returnFocus:document.querySelector(".rail-top-search:not(:disabled), .rail-reopen"))?.focus({preventScroll:true});
}
function railSearchInput(input){
  if(S.railQuery===input.value)return;
  S.railQuery=input.value;S.railSearchExpanded={};searchRailDocuments();
}
function railSearchKeydown(event){
  if(searchKeyComposing(event))return;
  const items=[...document.querySelectorAll("#rail_search_results [data-command-item]")];if(!items.length)return;
  if(event.key==="ArrowDown"||event.key==="ArrowUp"){
    event.preventDefault();
    document.getElementById('railSearchHost').dataset.keyboard='true';
    const step=event.key==="ArrowDown"?1:-1;
    S.railSearchIndex=(S.railSearchIndex+step+items.length)%items.length;railSearchSyncActive();
  }
  else if(event.key==="Enter"){event.preventDefault();items[S.railSearchIndex].click();}
}
async function railSearchChoose(kind,id){
  if(kind!=='document'){
    closeRailSearch();const chat=S.chats.find(item=>Number(item.id)===Number(id));
    return openConversationSession(id,chat?.kind||'general',{readCurrent:true});
  }
  const state=S.railDocumentSearch,doc=state?.rows.find(item=>Number(item.id)===id);
  if(!doc||state.opening===id)return;
  const binding=documentsBinding(),route=location.href;
  const current=()=>S.railSearchOpen&&state===S.railDocumentSearch&&state.opening===id&&binding===documentsBinding();
  const errorFocus=document.getElementById('rail_search_results')?.contains(document.activeElement);
  state.opening=id;state.openError=null;state.notice='';railSearchRenderResults(false);
  try{
    const detail=await readDocumentReaderDetail(id,{doc});
    if(!current()||route!==location.href)return;
    const detailId=Number(detail.id);
    if(!Number.isSafeInteger(detailId)||detailId<=0||
       RunTeamsRoutes.documentRootId(detailId)!==RunTeamsRoutes.documentRootId(id))throw Error('Document identity changed');
    documentInternalLinkHref(id);
    const opened=await openDocumentReaderById(id,{detail,isCurrent:current});
    if(current()){
      if(opened)closeRailSearch();
      else state.openError=id;
    }
  }catch(error){if(current()&&route===location.href){
    if(error.status===404){
      state.removed.add(id);state.rows=state.rows.filter(item=>Number(item.id)!==id);state.notice='removed';
    }else state.openError=id;
  }}finally{if(current()){
    state.opening=null;railSearchRenderResults(false);
    if(errorFocus&&document.activeElement===document.body)document.getElementById('rail_search_input')?.focus({preventScroll:true});
  }}
}
function railSearchNewChat(){closeRailSearch();newRailChat();}

function activeRailMode(){return S.railMode==="assistant"?"assistant":"navigation";}
function conversationFocusActive(){return false;}
function toggleConversationFocus(){if(activeRailMode()!=="assistant")return;S.conversationFocus=!S.conversationFocus;closePop();closeRailSearch();render();requestAnimationFrame(()=>{scrollConversationPanel();document.getElementById("conversation_box")?.focus();});}
// Conversations now live in the main workspace. The left rail is navigation
// only, so its width is stable when switching between Team and Bots.
function railWidthForMode(mode){return RAIL_DEFAULT_WIDTH;}
function activeRailWidth(){return railWidthForMode(activeRailMode());}
function saveRailLayout(){try{localStorage.setItem(RAIL_LAYOUT_KEY,JSON.stringify({version:6,collapsed:S.railCollapsed,navTab:S.railNavTab==="bots"?"bots":"team"}));}catch(e){}}
function syncRailWidthForMode(mode){return activeRailWidth()!==railWidthForMode(mode);}
function railSnapState(width){return width<RAIL_COLLAPSE_SNAP?"collapsed":"navigation";}
function railSnapWidth(state){return state==="collapsed"?0:railWidthForMode(state);}
function setRailSnapState(state){
  if(state==="collapsed"){if(S.railCollapsed)return;S.railCollapsed=true;closeRailSearch();saveRailLayout();render();return;}
  S.railCollapsed=false;S._railLocatedKey="";
  // Resizing controls only collapse/expand the fixed navigation rail; it must
  // never switch the main workspace between navigation and conversation.
  if(state===activeRailMode()||(state==="navigation"&&activeRailMode()==="assistant")){saveRailLayout();render();return;}
  setRailMode(state);
}
function railResizeStart(event){if(event.button!==0)return;event.preventDefault();const startX=event.clientX,startWidth=S.railCollapsed?0:activeRailWidth();let raw=startWidth,state=railSnapState(raw);document.body.classList.add("rail-resizing");const preview=()=>{const next=railSnapWidth(state),collapsed=state==="collapsed",body=document.getElementById("rgBody"),handle=document.getElementById("rgRailHandle");if(!body)return;body.classList.toggle("rail-collapsed",collapsed);body.style.gridTemplateColumns=`${next}px minmax(0,1fr) ${body.dataset.drawerWidth||"0px"}`;body.style.setProperty("--rail-edge-x",`${next}px`);handle?.classList.toggle("is-collapsed",collapsed);handle?.setAttribute("aria-valuenow",String(next));};const move=e=>{raw=Math.max(0,Math.round(startWidth+e.clientX-startX));const nextState=railSnapState(raw);if(nextState!==state){state=nextState;preview();}};const end=()=>{document.removeEventListener("pointermove",move);document.removeEventListener("pointerup",end);document.removeEventListener("pointercancel",end);document.body.classList.remove("rail-resizing");setRailSnapState(state);};document.addEventListener("pointermove",move);document.addEventListener("pointerup",end,{once:true});document.addEventListener("pointercancel",end,{once:true});}
function railResizeKeydown(event){if(!["ArrowLeft","ArrowRight","Home"].includes(event.key))return;event.preventDefault();const states=["collapsed","navigation"],current=S.railCollapsed?0:1,next=event.key==="Home"?1:Math.max(0,Math.min(1,current+(event.key==="ArrowLeft"?-1:1)));setRailSnapState(states[next]);}
function expandRail(){if(!S.railCollapsed)return;S.railCollapsed=false;S._railLocatedKey="";saveRailLayout();render();requestAnimationFrame(()=>document.querySelector(".rail-collapse")?.focus());}
function collapseRail(){if(S.railCollapsed)return;S.conversationFocus=false;S.railCollapsed=true;closeRailSearch();saveRailLayout();render();requestAnimationFrame(()=>document.querySelector(".rail-reopen")?.focus());}
function rightDetailMaxWidth(){const railWidth=S.railCollapsed?0:activeRailWidth();return Math.max(RIGHT_DETAIL_MIN_WIDTH,Math.min(RIGHT_DETAIL_MAX_WIDTH,window.innerWidth-railWidth-RIGHT_DETAIL_MAIN_MIN));}
function activeRightDetailWidth(){const stored=Number(_rightDetailWidth)||RIGHT_DETAIL_WIDTH;return Math.round(Math.max(RIGHT_DETAIL_MIN_WIDTH,Math.min(rightDetailMaxWidth(),stored)));}
function saveRightDetailWidth(){try{localStorage.setItem(RIGHT_DETAIL_LAYOUT_KEY,JSON.stringify({version:2,width:_rightDetailWidth}));}catch(e){}}
function detailResizeHandle(){const width=activeRightDetailWidth();return `<div class="detail-resize-handle" id="rgDetailHandle" role="separator" aria-label="调整详情栏宽度" data-app-i18n-aria-label="shell.detailResize" aria-orientation="vertical" aria-valuemin="${RIGHT_DETAIL_MIN_WIDTH}" aria-valuemax="${rightDetailMaxWidth()}" aria-valuenow="${width}" tabindex="0" onpointerdown="detailResizeStart(event)" onkeydown="detailResizeKeydown(event)"></div>`;}
function previewRightDetailWidth(width){const body=document.getElementById("rgBody"),handle=document.getElementById("rgDetailHandle");if(!body)return;const railWidth=S.railCollapsed?0:activeRailWidth(),drawerWidth=Math.max(0,Math.round(width)),drawerValue=`${drawerWidth}px`;body.style.gridTemplateColumns=`${railWidth}px minmax(0,1fr) ${drawerValue}`;body.dataset.drawerWidth=drawerValue;handle?.setAttribute("aria-valuenow",String(drawerWidth));}
function renderActiveDetailWorkspace(){render();}
function detailResizeStart(event){if(event.button!==0||!S.sel)return;event.preventDefault();const startX=event.clientX,startWidth=activeRightDetailWidth();let raw=startWidth,collapsed=false;document.body.classList.add("detail-resizing");const move=e=>{raw=Math.max(0,startWidth+startX-e.clientX);collapsed=raw<RIGHT_DETAIL_COLLAPSE_SNAP;previewRightDetailWidth(collapsed?0:Math.max(RIGHT_DETAIL_MIN_WIDTH,Math.min(rightDetailMaxWidth(),raw)));};const end=()=>{document.removeEventListener("pointermove",move);document.removeEventListener("pointerup",end);document.removeEventListener("pointercancel",end);document.body.classList.remove("detail-resizing");if(collapsed){closeDetailWorkspace();return;}_rightDetailWidth=Math.round(Math.max(RIGHT_DETAIL_MIN_WIDTH,Math.min(rightDetailMaxWidth(),raw)));saveRightDetailWidth();renderActiveDetailWorkspace();};document.addEventListener("pointermove",move);document.addEventListener("pointerup",end,{once:true});document.addEventListener("pointercancel",end,{once:true});}
function detailResizeKeydown(event){if(!["ArrowLeft","ArrowRight","Home","End","Escape"].includes(event.key))return;event.preventDefault();if(event.key==="End"||event.key==="Escape"){closeDetailWorkspace();return;}const delta=event.key==="Home"?0:(event.key==="ArrowLeft"?24:-24);_rightDetailWidth=event.key==="Home"?RIGHT_DETAIL_WIDTH:Math.max(RIGHT_DETAIL_MIN_WIDTH,Math.min(rightDetailMaxWidth(),activeRightDetailWidth()+delta));saveRightDetailWidth();renderActiveDetailWorkspace();}
async function setRailMode(mode,options={}){
  if(!["navigation","assistant"].includes(mode))return;
  if(mode==="navigation")S.conversationFocus=false;
  if(mode===activeRailMode()){if(S.railCollapsed){S.railCollapsed=false;S._railLocatedKey="";saveRailLayout();render();}return;}
  if(activeRailMode()==="navigation")S.railNavScrollTop=document.querySelector("#rgRail .railmid")?.scrollTop||0;else captureConversationPanelDraft();
  syncRailWidthForMode(mode);
  S.railMode=mode;S.railCollapsed=false;closeRailSearch();saveRailLayout();
  const rail=document.getElementById("rgRail"),body=document.getElementById("rgBody"),synced=!!(rail&&body);
  if(synced){
    rail.dataset.mode=mode;body.classList.remove("rail-collapsed");body.style.gridTemplateColumns=`${activeRailWidth()}px minmax(0,1fr) ${body.dataset.drawerWidth||"0px"}`;body.style.setProperty("--rail-edge-x",`${activeRailWidth()}px`);
    rail.querySelectorAll("[data-rail-tab]").forEach(tab=>{const selected=tab.dataset.railTab===(S.railNavTab||"team");tab.classList.toggle("on",selected);tab.setAttribute("aria-selected",String(selected));});
  }else render();
  if(synced)render();
  if(mode==="assistant"){const genericNewRoute=new URL(RunTeamsRoutes.unmount(location.href),location.origin).pathname==="/chats/new"&&currentRailRouteValue()==="new";if(options.route!==false&&!genericNewRoute)syncRailRoute(currentRailRouteValue(),options.replace!==false);await new Promise(resolve=>setTimeout(resolve,220));await ensureRailConversation({focus:false});if(options.route!==false&&!genericNewRoute)syncRailRoute(currentRailRouteValue(),true);setTimeout(()=>document.getElementById("conversation_box")?.focus(),30);}
  else{if(options.route!==false)syncRailRoute(null,options.replace!==false);requestAnimationFrame(()=>{const mid=document.querySelector("#rgRail .railmid");if(mid)mid.scrollTop=S.railNavScrollTop||0;});}
}
function requestRailReveal(kind,id){if(kind==='pipelines')expandRailSection('pipelines');S._railLocatedKey='';}
function revealRailItemWithinList(row){
  const mid=row&&row.closest(".railmid");if(!mid)return;
  const viewport=mid.getBoundingClientRect(),item=row.getBoundingClientRect(),edge=4;let next=mid.scrollTop;
  if(item.top<viewport.top+edge)next-=viewport.top+edge-item.top;
  else if(item.bottom>viewport.bottom-edge)next+=item.bottom-(viewport.bottom-edge);
  if(Math.abs(next-mid.scrollTop)>1){mid.scrollTop=Math.max(0,next);S.railNavScrollTop=mid.scrollTop;}
}
function locateRailActiveItem(){if(S.railCollapsed||S.railSearchOpen||activeRailMode()==="assistant")return;const id=S.chatId!=null&&S.chatId!=="new"?S.chatId:S.conversationPanel?.id,key=id?`chat:${id}`:"";if(!key||key===S._railLocatedKey)return;S._railLocatedKey=key;requestAnimationFrame(()=>revealRailItemWithinList(document.querySelector(`#rgRail [data-chat-id="${CSS.escape(String(id))}"]`)));}

function syncRailScrollState(mid){
  if(!mid)return;
  S.railNavScrollTop=mid.scrollTop;
  const actions=mid.closest(".rail-navigation-pane")?.querySelector(":scope > .rail-actions");
  if(!actions)return;
  const overflow=mid.scrollHeight>mid.clientHeight+1;
  actions.classList.toggle("is-scrolled",overflow&&mid.scrollTop>0);
}
function botListTime(value){
  const date=docParseTime(value);if(!date)return "";
  const now=new Date(),clock=`${date.getHours()}:${String(date.getMinutes()).padStart(2,"0")}`;
  if(date.toDateString()===now.toDateString())return clock;
  const yesterday=new Date(now);yesterday.setDate(now.getDate()-1);
  if(date.toDateString()===yesterday.toDateString())return "昨天";
  return date.getFullYear()===now.getFullYear()?`${date.getMonth()+1}月${date.getDate()}日`:`${date.getFullYear()}/${date.getMonth()+1}/${date.getDate()}`;
}
function botListConversation(employeeId){
 const item=employeeWorkIdentity(employeeId),native=item?.schema==='runteams.native-employee-summary/v1',local=item?.storage_scope==='device'?Number(item.id):0;
 if(native||local){
   const chat=(S.chats||[]).filter(row=>row.storage_scope==='device'&&Number(row.employee_id||row.context?.target_employee_id)===local).sort((a,b)=>String(b.updated_at||'').localeCompare(String(a.updated_at||'')))[0];
   return chat?{...chat,conversation_id:chat.id,has_conversation:true,last_message_at:chat.last_message_at||chat.updated_at}:null;
 }
 return null;
}
function botListPreview(chat){const text=String(chat?.last_message||"").replace(/\s+/g," ").trim();return text||"还没有消息";}
// Keep the search above the initial viewport, using native wheel/touch scrolling.
function botListSearchOffset(search){
  return search.offsetHeight+parseFloat(getComputedStyle(search).marginBottom||0);
}
function botListCaptureScroll(){
  const scroll=document.querySelector('.bot-list-scroll'),search=scroll?.querySelector('.bot-list-search');
  if(!search)return null;
  const focusedGroup=scroll.contains(document.activeElement)?document.activeElement.dataset.employeeGroupKey:undefined;
  const position={scope:scroll.dataset.employeeScrollScope,top:scroll.scrollTop,focusedGroup};
  if(position.top<=botListSearchOffset(search)+1)return position;
  // The directory can insert rows above the viewport when startup finishes.
  const viewport=scroll.getBoundingClientRect();
  for(const row of scroll.querySelectorAll('.bot-list-row:is([data-employee-key],[data-employee-group-key])')){
    const box=row.getBoundingClientRect();
    if(!box.height||box.bottom<=viewport.top||box.top>=viewport.bottom)continue;
    // These attributes identify the exact row even for employees in multiple groups.
    const attribute=row.hasAttribute('data-employee-group-key')?'aria-controls':'aria-labelledby';
    position.anchor={selector:`[${attribute}="${CSS.escape(row.getAttribute(attribute))}"]`,offset:box.top-viewport.top};
    break;
  }
  return position;
}
function botListRestoredTop(scroll,search,position){
  if(!position||position.scope!==scroll.dataset.employeeScrollScope)return botListSearchQuery()?0:botListSearchOffset(search);
  const anchor=position.anchor&&scroll.querySelector(position.anchor.selector);
  if(!anchor?.getClientRects().length)return position.top;
  return scroll.scrollTop+anchor.getBoundingClientRect().top-scroll.getBoundingClientRect().top-position.anchor.offset;
}
let _botListClick=null;
const _botListExpandedGroups=new Set();
function botListClickCurrent(){
  const click=_botListClick;
  return click&&click.routeSequence===_routeSequence&&click.switchSequence===_workspaceSwitchSequence&&click.urlSequence===_pageUrlSequence?click:null;
}
function botListSyncSelection(list){
  const pending=S.workspaceSwitchPending;
  const target=pending&&!pending.error?(pending.employeeOpen?.employeeKey||
    RunTeamsEmployeeDirectory.entryFor(workspaceEmployeeWindowIdentity(pending.key)?.reference)?.key):undefined;
  const panel=S.conversationPanel,selected=botListClickCurrent()?.employeeKey||target||panel?.employeeListKey||RunTeamsEmployeeDirectory.forPanel(panel)?.key;
  for(const row of list.querySelectorAll('[data-employee-key]'))row.classList.toggle('on',row.dataset.employeeKey===selected);
}
function botListOpen(button){
  const employeeKey=button.dataset.employeeKey,queued=botListClickCurrent();
  if(queued?.employeeKey===employeeKey)return;
  if(botListSearchQuery()){
    const groups=RunTeamsEmployeeDirectory.entryFor(employeeKey)?.pipeline_groups;
    if(groups?.length&&!groups.some(group=>_botListExpandedGroups.has(group.key)))_botListExpandedGroups.add(groups[0].key);
  }
  const restoreSelection=()=>{const list=document.querySelector("#rgRail .bot-list");if(list)botListSyncSelection(list);};
  const open=()=>RunTeamsEmployeeDirectory.open(employeeKey).catch(error=>{restoreSelection();toast(error.message,'err');});
  if(!queued&&button.classList.contains('on')){void open();return;}
  ++_conversationPanelLoadSequence;
  const click={employeeKey,routeSequence:++_routeSequence,switchSequence:++_workspaceSwitchSequence,urlSequence:++_pageUrlSequence};
  _botListClick=click;
  botListSyncSelection(button.closest('.bot-list'));
  const continueOpen=()=>{
    if(_botListClick!==click)return;
    const current=botListClickCurrent();
    _botListClick=null;
    if(current)void open();
    else restoreSelection();
  };
  // Let the selected row paint before restoring a potentially large conversation.
  requestAnimationFrame(()=>setTimeout(continueOpen,0));
  setTimeout(continueOpen,80);
}
function botListUpdateFade(scroll){
  scroll.toggleAttribute('data-fade-top',scroll.scrollTop>1);
}
function botListSyncScroll(position){
  const scroll=document.querySelector('.bot-list-scroll');
  if(!scroll)return;
  botListSyncSelection(scroll);
  bindSearchInput(scroll.querySelector('#bot_list_search'),botListSearchInput);
  scroll.dataset.employeeScrollScope=workspaceAccountCacheToken();
  const search=scroll.querySelector('.bot-list-search');
  if(search){
    const top=botListRestoredTop(scroll,search,position);
    if(scroll.scrollTop!==top)scroll.scrollTop=top;
  }
  botListUpdateFade(scroll);
  if(position?.scope===workspaceAccountCacheToken()&&position.focusedGroup&&document.activeElement===document.body){
    scroll.querySelector(`[data-employee-group-key="${CSS.escape(position.focusedGroup)}"]`)?.focus({preventScroll:true});
  }
}
function botListSearchQuery(){return String(_botListQuery||"").trim();}
function botListVisibleEmployees(pinned){
 const query=botListSearchQuery().toLowerCase();
 return RunTeamsEmployeeDirectory.current().filter(entry=>!entry.membershipPending&&!RunTeamsHost.assets?.placeholderEmployee?.(entry)&&(query?entry.record.name.toLowerCase().includes(query):
   pinned.has(entry.key)||entry.pipeline_groups?.length||entry.source||entry.open.action!=='work'||entry.record.history_only||employeeDirectAssignment(entry.record)||employeeHasConversation(entry.record)));
}
function botListSearchInput(input){
  if(_botListQuery===input.value)return;
  _botListQuery=input.value;
  const list=document.querySelector(".bot-list");
  if(list){list.innerHTML=botListRowsMarkup();botListSyncSelection(list);RunTeamsSourcePipelines.syncSidebarMotion();}
  else refreshBotList();
}
function botListSearchKeydown(event){
  if(searchKeyComposing(event))return;
  if(event.key==="Escape"){
    event.preventDefault();
    event.currentTarget.value="";
    botListSearchInput(event.currentTarget);
    return;
  }
  if(event.key==="Enter"){
    event.preventDefault();
    const first=document.querySelector(".bot-list [data-employee-key]:not([hidden] *)");
    if(first)first.click();
  }
}

function botListActivityCopy(items,ownerKey){
 const {rotatingTasks,sidebarSlides,taskStatus}=RunTeamsWorkStatus;
 const tasks=rotatingTasks(items.filter(item=>'workflowId' in item));
 const chats=items.filter(item=>'chatId' in item);
 const icons=[];
 const slides=tasks.map((task,index)=>({
  id:task.statusId??task.workflowId??index,state:taskStatus(task.task_indicator_state??task.state).state,
  text:task.taskTitle||RunTeamsLocale.t(task.textKey,task.textVars,task.text),
  label:task.text,labelKey:task.textKey,labelVars:task.textVars,
 }));
 if(slides.length){
  const owner='employee-list:'+ownerKey;
  icons.push(`<span class="bot-list-task-status" data-rail-status-owner="${esc(owner)}">${sidebarSlides(owner,slides)}</span>`);
 }
 if(chats.some(item=>item.kind==='talking'))icons.push(RunTeamsChatActivity.runningMarkup());
 if(chats.some(item=>item.kind==='waiting'))icons.push(RunTeamsChatActivity.waitingMarkup());
 const text=slides[0]?.text??RunTeamsEmployeeDirectory.recentText(ownerKey);
 return {icons:icons.join(''),text};
}
function botListRowCopy(heading,{icons,text}){
 return `<span class="bot-list-copy"><span class="bot-list-head">${heading}<span class="bot-list-status-icons">${icons}</span></span><small class="bot-list-now" title="${esc(text)}">${esc(text)}</small></span>`;
}
function botListMarketIcon(){
 const label=esc(RunTeamsLocale.t('assetOrigin.marketplace',{},'来自市场'));
 return `<span class="rail-market-icon" role="img" title="${label}" aria-label="${label}" data-app-i18n-title="assetOrigin.marketplace" data-app-i18n-aria-label="assetOrigin.marketplace">${ICON('store')}</span>`;
}
function botListDeskRow(entry,items=RunTeamsEmployeeDirectory.statuses(entry)){
 const item=entry.record,name=item.name;
 const key=encodeURIComponent(entry.key).replace(/'/g,'%27'),argument=`decodeURIComponent('${key}')`;
 const origin=entry.work?.origin||entry.asset?.origin||item.origin;
 const marketIcon=!entry.source&&!entry.pipeline_groups?.length&&origin?.kind==='marketplace'?botListMarketIcon():'';
 const heading=`<b>${esc(name)}</b>${marketIcon}`;
 return `<button type="button" class="bot-list-row rt-list-row is-${items[0].kind}" data-employee-key="${esc(entry.key)}" onclick="botListOpen(this)" oncontextmenu="RunTeamsEmployeeDirectory.rowMenu(event,${argument})" onkeydown="if(event.key==='ContextMenu'||(event.key==='F10'&&event.shiftKey))RunTeamsEmployeeDirectory.rowMenu(event,${argument})">${workerAvatarMarkup(item)}${botListRowCopy(heading,botListActivityCopy(items,entry.key))}</button>`;
}

function botListToggleGroup(button){
 const key=button.dataset.employeeGroupKey,expanded=button.getAttribute('aria-expanded')!=='true';
 if(!botListSearchQuery()){if(expanded)_botListExpandedGroups.add(key);else _botListExpandedGroups.delete(key);}
 button.setAttribute('aria-expanded',String(expanded));
 button.nextElementSibling.hidden=!expanded;
 RunTeamsSourcePipelines.syncSidebarMotion();
}
function botListGroupCopy(key,states){
 return botListActivityCopy(RunTeamsEmployeeDirectory.groupStatuses(key,states.flat()),key);
}
function botListPaintActivity(panel){
 const list=document.querySelector('.bot-list');
 if(!list||!panel)return;
 const directory=RunTeamsEmployeeDirectory,entry=directory.forPanel(panel);
 const updated=new Set(),team=directory.groupKey(panel.context?.source_pipeline_workspace);
 if(team)updated.add(team);
 let changed=false;
 function patch(row,{icons,text}){
  const status=row.querySelector('.bot-list-status-icons'),description=row.querySelector('small');
  const sameIcons=status._statusMarkup===icons;
  if((!sameIcons||!status.querySelector('[data-rail-status-owner]'))&&description.textContent!==text){
   description.textContent=text;
   description.title=text;
  }
  if(sameIcons)return;
  status._statusMarkup=icons;
  const restoreMotion=RunTeamsWorkStatus.capture(status);
  status.innerHTML=icons;
  restoreMotion();
  RunTeamsLocale.apply(status);
  changed=true;
 }
 if(entry){
  const items=directory.statuses(entry);
  for(const row of list.querySelectorAll(`[data-employee-key="${CSS.escape(entry.key)}"]`)){
   patch(row,botListActivityCopy(items,entry.key));
  }
  for(const group of entry.pipeline_groups||[])updated.add(group.key);
 }
 for(const key of updated){
  const group=list.querySelector(`[data-employee-group-key="${CSS.escape(key)}"]`);
  if(!group)continue;
  const states=Array.from(group.nextElementSibling.querySelectorAll('[data-employee-key]'),row=>directory.statuses(directory.entryFor(row.dataset.employeeKey)));
  patch(group,botListGroupCopy(key,states));
 }
 if(changed)RunTeamsSourcePipelines.syncSidebarMotion();
}
function botListGroupMarkup({key,name,employees}){
 employees.sort((a,b)=>a.order-b.order);
 const first=employees[0].entry.record,count=employees.length,expanded=!!botListSearchQuery()||_botListExpandedGroups.has(key);
 const id='employee-group-'+encodeURIComponent(key);
 const states=employees.map(({entry})=>RunTeamsEmployeeDirectory.statuses(entry));
 const marketIcon=employees.some(({entry})=>!!entry.team?.listing_id)?botListMarketIcon():'';
 const heading=`<b>${esc(name)}</b>${marketIcon}<span class="bot-list-group-chevron" aria-hidden="true">${ICON('chev')}</span>`;
 const avatars=count===1?workerAvatarMarkup(first):
  `<span class="bot-list-group-avatars" aria-hidden="true">${employees.slice(0,3).map(({entry})=>`<span class="bot-list-group-avatar">${workerAvatarMarkup(entry.record)}</span>`).join('')}</span>`;
 return `<div class="bot-list-group">
  <button class="bot-list-row rt-list-row bot-list-group-toggle" type="button" data-employee-group-key="${esc(key)}" aria-expanded="${expanded}" aria-controls="${esc(id)}" onclick="botListToggleGroup(this)">
   ${avatars}${botListRowCopy(heading,botListGroupCopy(key,states))}
  </button>
  <div class="bot-list-group-members" id="${esc(id)}"${expanded?'':' hidden'}>${employees.map(({entry},i)=>botListDeskRow(entry,states[i])).join('')}</div>
 </div>`;
}
function botListEmployeeRows(employees,pinned){
 const byKey=new Map(employees.map(entry=>[entry.key,entry]));
 const rows=[...pinned].map(key=>byKey.get(key)).filter(entry=>entry&&!entry.pipeline_groups?.length).map(entry=>botListDeskRow(entry));
 const groups=new Map();
 for(const entry of employees){
  if(!entry.pipeline_groups?.length){if(!pinned.has(entry.key))rows.push(botListDeskRow(entry));continue;}
  for(const {key,name,order} of entry.pipeline_groups){
   if(!groups.has(key))groups.set(key,{key,name,employees:[]});
   groups.get(key).employees.push({entry,order});
  }
 }
 return rows.join('')+[...groups.values()].map(botListGroupMarkup).join('');
}

function botListStartupError(){
  const startup=S.workspaceStartup;
  return startup?.pending&&["account","profile"].includes(startup.errorStage)?startup.error:"";
}
async function retryBotList(){if(botListStartupError())return boot();const pending=refreshCoreTeam();refreshBotList();try{await pending;}catch(error){}finally{refreshBotList();}}
function botListReadState(hasEmployees){
  const startupError=botListStartupError(),error=startupError||S.coreTeamError;
  const loading=!startupError&&(RunTeamsEmployeeDirectory.isLoading()||(!S.coreTeamLoaded&&!error));
  return {loading,loadingLabel:'正在读取员工列表',loadingKey:'shell.employeesLoading',key:'rail-employees',
    title:error?(hasEmployees?'无法刷新员工列表':'无法读取员工列表'):'',
    titleKey:hasEmployees?'shell.employeesStale':'shell.employeesFailed',
    retry:'retryBotList()',focusFallback:'[data-rail-tab="bots"]'};
}
function botListRowsMarkup(){
  const pinned=RunTeamsEmployeeDirectory.pinnedKeys();
  const employees=botListVisibleEmployees(pinned);
  const rows=botListEmployeeRows(employees,pinned)+(RunTeamsHost.assets?.marketRows?.('employee',botListSearchQuery().toLowerCase())||'');
  if(rows)return rows;
  const query=botListSearchQuery(),all=RunTeamsEmployeeDirectory.current().length;
  if(!all){
    const {loadingKey,loadingLabel,title}=botListReadState(false);
    if(title)return '';
    if(!S.coreTeamLoaded)return RunTeamsLoadFailure.sectionPlaceholder({widths:[52,44,60,48,56,40],employee:true,loadingKey,loadingLabel});
  }
  if(!query&&!all)return RunTeamsEmptyStates.markup("railEmployees",{titleKey:"shell.employeesEmpty"});
  const empty=query?`<span data-app-i18n="shell.employeesNoMatches">没有匹配的员工</span>`:`<span data-app-i18n="shell.employeesNoChats">还没有对话</span>`;
  return `<div class="bot-list-empty">${empty}</div>`;
}
function botListMarkup(){
  const query=esc(_botListQuery||"");
  const hasEmployees=RunTeamsEmployeeDirectory.current().length>0||!!RunTeamsHost.assets?.marketRows?.('employee');
  const search=hasEmployees?`<label class="bot-list-search rt-search-field rt-search-field--compact">${ICON("search")}<input type="search" id="bot_list_search" onfocus="this.closest('.bot-list-scroll').scrollTop=0" value="${query}" placeholder="搜索员工" autocomplete="off" spellcheck="false" aria-label="搜索全部员工" data-app-i18n-aria-label="shell.employeeSearchLabel" data-app-i18n-placeholder="shell.employeeSearch" onkeydown="botListSearchKeydown(event)"></label>`:"";
  return `<div class="bot-list-shell"><div class="bot-list-scroll" onscroll="botListUpdateFade(this)">${search}<div class="bot-list-content"><div class="bot-list">${botListRowsMarkup()}</div></div></div></div>`;
}

function railPipelineReadStatus(failure){
  return RunTeamsLoadFailure.sectionStatus({...failure,
    loadingLabel:'正在读取团队目录',loadingKey:'globalSearch.pipelinesLoading',key:'rail-pipelines',
    retry:'refreshPipelineAssets({force:true})',focusFallback:'.rail-pipelines'});
}

function railRecentReadStatus(cached){
  const storageFull=S.chatDirectoryErrorCode==='local_storage_full';
  return RunTeamsLoadFailure.sectionStatus({loadingLabel:'正在读取最近对话',loadingKey:'shell.recentLoading',key:'rail-recent',
    title:S.chatDirectoryError?(cached?'最近对话暂未更新':'无法读取最近对话'):'',
    titleKey:cached?'shell.recentRefreshFailed':'shell.recentReadFailed',
    note:storageFull?(cached?'本机磁盘空间不足，请释放空间后重试。仍显示上次读取的对话。':'本机磁盘空间不足，请释放空间后重试。'):(cached?'仍显示上次读取的对话。':''),
    noteKey:storageFull?(cached?'shell.recentStorageFullCached':'shell.recentStorageFull'):(cached?'shell.recentCached':undefined),
    retry:'refreshChatDirectory().catch(()=>{})',focusFallback:'[data-rail-section="recent"] > summary'});
}

function railRecentChats(){
  // Recency is independent of the pinned ordering used by other entry points.
  return (S.chats||[]).filter(chat=>chat.kind!=="automation"&&Number.isSafeInteger(chat.id)&&chat.id>0)
    .slice().sort((a,b)=>(Date.parse(b.updated_at||b.created_at)||0)-(Date.parse(a.updated_at||a.created_at)||0)||b.id-a.id);
}
function toggleRailRecent(){
  S.railRecentExpanded=!S.railRecentExpanded;render();
  requestAnimationFrame(()=>document.querySelector('[data-recent-toggle]')?.focus({preventScroll:true}));
}
function toggleRailRecentSection(event){
  toggleRailSectionDetails(event,'recent');
}
function railRecentMarkup(){
  if(!S.localLibrary&&!RunTeamsHost.session.ready(S))return '';
  if(typeof syncRailChatActivity==='function')syncRailChatActivity();
  const chats=railRecentChats(),expanded=!!S.railRecentExpanded,shown=expanded?chats:chats.slice(0,RAIL_INITIAL_SIZE);
  const activeId=activeRailMode()==="assistant"&&railConversationIsVisible(S.conversationPanel)?Number(S.conversationPanel.id):S.surface==="chat"?Number(S.chatId):0;
  const rows=shown.map(chat=>{const selected=activeId===chat.id,title=chat.title||'未命名对话',titleKey=isDefaultChatTitle(chat)?'shell.newChat':chat.title?'':'globalSearch.untitledChat';return `<div class="rail-view-row rail-recent-row" onmouseenter="railMarqueeStart(this)" onmouseleave="railMarqueeStop(this)"><button class="rail-primary-action rail-recent-link${selected?' on':''}" type="button" data-chat-id="${chat.id}" data-recent-focus="chat-${chat.id}" aria-keyshortcuts="Shift+F10" title="${esc(title)}"${titleKey?` data-app-i18n-title="${titleKey}"`:''} aria-current="${selected?'page':'false'}" onclick="openConversationSession(${chat.id},'${esc(chat.kind||'general')}')" oncontextmenu="event.preventDefault();event.stopPropagation();chatMenu(event,${chat.id})" onkeydown="if(event.key==='ContextMenu'||(event.key==='F10'&&event.shiftKey)){event.preventDefault();event.stopPropagation();chatMenu(event,${chat.id})}"><span class="rail-recent-title rail-marquee"><span class="rail-marquee-text"${titleKey?` data-app-i18n="${titleKey}"`:''}>${esc(title)}</span></span>${typeof RunTeamsChatActivity!=='undefined'?`<span class="rail-recent-status">${RunTeamsChatActivity.markup(S,chat)}</span>`:''}</button></div>`;}).join('');
  const status=railRecentReadStatus(chats.length>0);
  const firstRead=!S.chatDirectoryLoaded&&!S.chatDirectoryError;
  const content=rows||(firstRead?RunTeamsLoadFailure.sectionPlaceholder({widths:[72,54,64],loadingKey:'shell.recentLoading',loadingLabel:'正在读取最近对话'})
    :!status&&S.chatDirectoryLoaded?'<p class="rail-section-hint rail-section-empty" data-app-i18n="shell.recentEmpty">暂无最近对话</p>':'');
  return `<section class="rail-recent" aria-label="最近对话" data-app-i18n-aria-label="shell.recentConversations"><details class="rail-recent-section" data-rail-section="recent" ${S.railSections?.recent===true?'open':''}><summary class="rail-section-toggle" data-recent-focus="section" tabindex="0" onclick="toggleRailRecentSection(event)"><span data-app-i18n="shell.recent">最近</span><span class="rail-section-chevron" aria-hidden="true">${ICON('chev')}</span></summary><div id="rail-recent-list">${content}</div>${chats.length>RAIL_INITIAL_SIZE?`<button class="rail-section-more" data-recent-toggle data-recent-focus="toggle" type="button" aria-expanded="${expanded}" aria-controls="rail-recent-list" onclick="toggleRailRecent()" data-app-i18n="shell.${expanded?'recentShowLess':'showMore'}">${expanded?'显示更少':'显示更多'}</button>`:''}</details>${status}</section>`;
}
function rail(){
  const chatRow=(ch)=>`<a class="pl ${railChatPinned(ch.id)?"pinned":""}" tabindex="0" data-chat-id="${ch.id}" aria-haspopup="menu" onclick="openConversationSession(${ch.id},'${esc(ch.kind||"general")}')" oncontextmenu="event.preventDefault();event.stopPropagation();chatMenu(event,${ch.id})" onmouseenter="railMarqueeStart(this)" onmouseleave="railMarqueeStop(this)"><span class="rail-chat-main"><span class="nm rail-marquee"><span class="rail-marquee-text">${esc(ch.title)}</span></span>${railChatStatus(ch)}</span><button data-menu-trigger="quiet" class="rail-item-more" type="button" title="更多操作" aria-label="${esc(ch.title)}的更多操作" aria-haspopup="menu" aria-expanded="false" onpointerdown="event.stopPropagation()" onclick="event.preventDefault();event.stopPropagation();chatMenu(event,${ch.id})">${ICON("more")}</button></a>`;
  const railSelectedSurface=activeRailMode()==="assistant"&&S.surface!=="source-pipeline"?"":S.surface;
  const pipelinesExpanded=S.railSections.pipelines;
  const pipelineActive=railSelectedSurface==="source-pipeline";
  const pipelineTree=RunTeamsSourcePipelines.sidebar({active:pipelineActive&&pipelinesExpanded});
  const pipelineStatus=railPipelineReadStatus(pipelineTree.failure);
  const catalog=RunTeamsSourcePipelines.catalogState();
  const pipelineContent=pipelineTree.markup||(!catalog.ready&&catalog.loading&&!catalog.failed
    ?RunTeamsLoadFailure.sectionPlaceholder({widths:[62,48],icon:true,loadingKey:'globalSearch.pipelinesLoading',loadingLabel:'正在读取团队目录'})
    :!pipelineStatus&&catalog.ready?'<p class="rail-section-hint rail-section-empty" data-app-i18n="shell.pipelinesEmpty">暂无团队</p>':'');
  const pipelineSectionSelected=pipelineActive&&!pipelineTree.selected&&(!pipelinesExpanded||!RunTeamsSourcePipelines.current()?.loading);
  const mode=activeRailMode(),navTab=S.railNavTab||"team",modeSwitch=RunTeamsShell.modeTabs(navTab,ICON),botCreateAction=navTab==="bots"?`<button type="button" class="rail-bot-create" title="创建员工" aria-label="创建员工" data-app-i18n-title="shell.createEmployee" data-app-i18n-aria-label="shell.createEmployee" onclick="newEmployeeConversation()">${ICON("plus")}</button>`:"";

  const employeeStatus=navTab==='bots'?RunTeamsLoadFailure.sectionStatus({...botListReadState(RunTeamsEmployeeDirectory.current().length>0),loading:false}):'';
  const primaryNavigation=`<div class="rail-nav-primary">${[
    ["文档",ICON(workspaceIconForKey("docs:list")),"openDocs()","docs","rail-docs"],
    ...RunTeamsHost.shell.navigation(railSelectedSurface).map(item=>[item.label,item.markup,item.action,item.surface,item.className,item.selected,item.labelKey,item.disclosure])
  ].map(([label,icon,action,surface,className,selected,labelKey,disclosure])=>RunTeamsShell.navigationItem({label,labelKey:labelKey??(surface==="docs"?"shell.documents":undefined),icon,action,selected:selected??railSelectedSurface===surface,className,disclosure})).join("")}${RunTeamsHost.shell.secondaryNavigation?.(railSelectedSurface)||""}${RunTeamsShell.trashEntry({surface:railSelectedSurface,icon:ICON})}<div class="rail-pipelines-navigation${pipelineActive?" is-active":""}">${RunTeamsShell.navigationItem({label:"团队",labelKey:"shell.pipelines",icon:ICON("flow"),action:"toggleRailPipelines()",selected:pipelineSectionSelected,className:"rail-pipelines",disclosure:{expanded:pipelinesExpanded,controls:"rail-section-pipelines"}})}<button class="rail-pipeline-add" type="button" title="新建团队" aria-label="新建团队" data-app-i18n-aria-label="shell.newPipeline" data-app-i18n-title="shell.newPipeline" onclick="RunTeamsSourcePipelines.newPipeline()">${ICON("plus")}</button>${pipelineStatus}</div></div>`;
  const navigationBody=`<div class="railmid-shell"><div class="railmid" onscroll="syncRailScrollState(this)">
      ${primaryNavigation}
      <section class="rail-section pipeline-sec" aria-label="团队" data-app-i18n-aria-label="shell.pipelines"><div id="rail-section-pipelines" class="rail-pipeline-tree"${pipelinesExpanded?"":" hidden"}>${pipelineContent}</div></section>
      <div class="rail-personal-sections">${RunTeamsHost.shell.shortcuts()}${RunTeamsSidebar.markup()}${railRecentMarkup()}</div>
    </div></div>`;
  const accountFooter=RunTeamsShell.accountEntry({icon:ICON});
  const windowActions=RunTeamsShell.topActions(ICON,botCreateAction);
  const newConversationActive=mode==="assistant"&&S.conversationPanel?.kind==="general"&&conversationContextType(S.conversationPanel)==="general"&&!S.conversationPanel.id;
  const railActions=navTab==="team"?`<div class="rail-actions"><button class="rail-primary-action rail-new-chat ${newConversationActive?"on":""}" aria-current="${newConversationActive?"page":"false"}" onclick="newRailChat()">${ICON("message-circle-plus")}<span data-app-i18n="shell.newChat">新对话</span></button></div>`:"";
  const navigationPane=`<div class="rail-mode-pane rail-navigation-pane" data-rail-pane="navigation" aria-hidden="false">${railActions}${navTab==="bots"?botListMarkup():navigationBody}${RunTeamsShell.footer({account:accountFooter})}</div>`;
  return `<aside class="rail" data-mode="${mode}"${S.railCollapsed?' inert aria-hidden="true"':""}>
    ${windowActions}
    <div class="rail-fixed">
      <div class="railtop rail-mode-top ${modeSwitch?"":"rail-mode-empty"}">${modeSwitch}${employeeStatus}</div>
    </div>
    <div class="rail-content-viewport"><div class="rail-content-track">${navigationPane}</div></div>
  </aside>`;
}
// 全局动态流:一条 = 某员工在某团队的某工位对某卡的一次运行结果。点一条跳到那张卡。
function syncRailMarquee(label){
  if(!label)return 0;const track=label.querySelector(".rail-marquee-text")||label;
  const available=Math.floor(label.clientWidth);if(available<=0){label.classList.remove("has-overflow","is-overflowing");return 0;}
  const content=Math.ceil(track.scrollWidth),overflow=content-available,hasOverflow=overflow>2,distance=Math.ceil(content-Math.max(0,available-18));
  label.classList.toggle("has-overflow",hasOverflow);
  if(hasOverflow){label.style.setProperty("--rail-marquee-distance",distance+"px");label.style.setProperty("--rail-marquee-duration",Math.min(8,Math.max(3.2,2.4+distance/34))+"s");}
  label.classList.toggle("is-overflowing",hasOverflow&&label.dataset.marqueeHovered==='true');return hasOverflow?distance:0;
}
let _railMarqueeObserver=typeof ResizeObserver==="function"?new ResizeObserver(entries=>entries.forEach(entry=>syncRailMarquee(entry.target))):null,_railFontsObserved=false;
function syncRailMarquees(root=document){
  const labels=root?[...root.querySelectorAll(".rail-marquee,.rail-recent-title,.rail-pipeline-name")]:[];labels.forEach(syncRailMarquee);
  if(_railMarqueeObserver){_railMarqueeObserver.disconnect();labels.forEach(label=>_railMarqueeObserver.observe(label));}
  if(!_railFontsObserved&&document.fonts?.ready){_railFontsObserved=true;document.fonts.ready.then(()=>syncRailMarquees(document.getElementById("rgRail")));}
}
function railMarqueeStart(row){
  const label=row&&row.querySelector(".rail-marquee");if(!label)return;label.dataset.marqueeHovered='true';syncRailMarquee(label);
}
function railMarqueeStop(row){const label=row&&row.querySelector(".rail-marquee");if(label){delete label.dataset.marqueeHovered;label.classList.remove("is-overflowing");}}
function setRailNavTab(tab){
  tab=tab==="bots"?"bots":"team";
  if(tab==="bots"&&!S.coreTeamLoaded&&!RunTeamsEmployeeDirectory.isLoading()&&RunTeamsHost.session.sourceReady(S))void refreshCoreTeam({localFirst:true}).catch(()=>{});
  if(S.railNavTab===tab){if(S.railCollapsed){expandRail();return;}return;}
  if(tab==="team"){
    _botListClick=null;
    if(S.workspaceSwitchPending?.employeeOpen)workspaceFinishSwitchPending();
  }
  S.railNavTab=tab;saveRailLayout();S._railLocatedKey="";closeRailSearch();
  render();
}

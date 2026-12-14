/* Document list, folders, moving and the list selection shared with the trash. */
/* 文档：团队和对话产出的产物只在这里被阅读。归属仍在不可变的运行链上，
   团队和员工只作为筛选切面出现。 */
const DOC_IMAGE_SUFFIXES=[".png",".jpg",".jpeg",".gif",".webp"];
const DOC_MARKDOWN_SUFFIXES=[".md",".markdown"];
const DOC_TABLE_SUFFIXES=[".csv",".tsv"];
const DOC_TEXT_SUFFIXES=[".txt",".log",".yaml",".yml",".xml",".svg",".py",".js",".ts",".tsx",".jsx",".sh",".sql",".toml",".ini",".css",".swift",".rb",".go",".rs",".java",".kt"];
function docSuffix(doc){const hint=String(doc?.path||doc?.name||"").toLowerCase(),dot=hint.lastIndexOf(".");return dot>=0?hint.slice(dot):"";}
function docKind(doc){
  if(doc?.content_model==="rich-document")return "rich";
  const suffix=docSuffix(doc);
  if(DOC_MARKDOWN_SUFFIXES.includes(suffix))return "markdown";
  if(suffix===".json")return "json";
  if(DOC_TABLE_SUFFIXES.includes(suffix))return "table";
  if(DOC_IMAGE_SUFFIXES.includes(suffix))return "image";
  if(suffix===".pdf")return "pdf";
  if(suffix===".html"||suffix===".htm")return "html";
  if(DOC_TEXT_SUFFIXES.includes(suffix))return "text";
  return "binary";
}
function docKindLabel(doc){if(docSuffix(doc)===".svg")return "矢量图源码";return {rich:"文档",markdown:"文档",json:"结构化数据",table:"表格",image:"图片",pdf:"PDF",html:"网页",text:"文本"}[docKind(doc)]||"文件";}
function docContentUrl(doc){return doc?.task_input_url||deviceWorkPath(`/api/core/artifacts/${Number(doc.id)}/content`);}

let _documentsLoadSequence=0;
function documentsBinding(){return `${workspaceAccountCacheToken()}:${_workspaceBusinessGeneration}:${RunTeamsHost.session.workspace(S)||''}`;}
function documentsLocalAvailable(){return !RunTeamsHost.session.workspace(S)&&(!!S.localLibrary||RunTeamsHost.session.ready(S)&&(S.accountSessionReady===true||S.deviceSessionActor===String(RunTeamsHost.session.actor(S)||'')));}
function documentsReadKey(){return JSON.stringify([documentsBinding(),!!documentsLocalAvailable(),S.docsFolder||'',String(S.docsQuery||'').trim(),S.docsSort||'created_at',!!S.docsSortDesc]);}
function documentsCompare(a,b){
  const key=S.docsSort||'created_at',dir=S.docsSortDesc?-1:1;
  // Match SQLite's default BINARY collation and ASCII lower(), including ID
  // ties. Each source cursor then remains a sorted prefix of the same order.
  const normalize=value=>key==='name'?String(value||'').replace(/[A-Z]/g,ch=>ch.toLowerCase()):String(value||'');
  const left=normalize(a[key]),right=normalize(b[key]);
  const binary=(x,y)=>{const l=Array.from(x),r=Array.from(y);for(let i=0;i<Math.min(l.length,r.length);i++){const d=l[i].codePointAt(0)-r[i].codePointAt(0);if(d)return d;}return l.length-r.length;};
  return (binary(left,right)||Number(a.id)-Number(b.id))*dir;
}
async function readDocumentsPage(folder,{query='',cursor,request,sort=S.docsSort,descending=S.docsSortDesc}={}){
  const params=new URLSearchParams({paged:'1',limit:'40',sort:sort||'created_at',direction:descending?'desc':'asc',folder:folder||'root'});
  if(query)params.set('q',query);
  if(cursor)params.set('cursor',cursor);
  const result=await api('/api/device/work/documents?'+params,undefined,undefined,request);
  if(result.error)throw Object.assign(new Error(result.error),{code:result.code});
  if(!Array.isArray(result.documents)||typeof result.has_more!=='boolean'||result.has_more!==!!result.next_cursor||cursor&&result.next_cursor===cursor||result.has_more&&!result.documents.length)throw new Error('文档分页数据无效');
  return result;
}
async function refreshDocuments(options={}){
  const sequence=++_documentsLoadSequence,binding=documentsBinding(),local=documentsLocalAvailable(),folder=S.docsFolder||'root',query=String(S.docsQuery||'').trim();
  const key=documentsReadKey();
  const previous=S.documentSources?.key===key?S.documentSources:null,append=options.append===true&&!!previous;
  if(append&&!S.documentsPage?.has_more)return S.documents||[];
  const knownFolders=S.documentSources?.binding===binding?S.documentSources.device?.folders:[];
  const target=append?(previous.appendFailed?previous.target:previous.target+40):40,sources={key,target,binding,...(local?{device:{items:[],folders:knownFolders,loaded:false,more:true,cursor:null}}:{})};
  for(const name of ['device'])if(sources[name]&&previous?.[name]){
    sources[name]={...previous[name],items:[...previous[name].items],error:'',pending:false};
    if(!append)Object.assign(sources[name],{restart:true});
  }
  S.documentSources=sources;
  const current=()=>sequence===_documentsLoadSequence&&binding===documentsBinding()&&S.documentSources===sources;
  const entries=Object.entries(sources).filter(([name])=>name==='device');
  const publish=()=>{
    if(!current())return;
    const all=entries.flatMap(([,value])=>value.items).sort(documentsCompare);
    S.documents=all.slice(0,target);
    S.documentsLoading=!append&&entries.some(([,v])=>v.pending);S.documentsAppendLoading=append&&entries.some(([,v])=>v.pending);
    const error=sources.device?.error||'';
    sources.appendFailed=append&&!!error;
    S.documentsError=local?(append?'':error):'请在个人工作区登录后查看本机文档。';
    S.documentsAppendError=append?error:'';
    S.documentsAppendReset=false;
    const more=all.length>target||entries.some(([,v])=>v.more&&(v.loaded||v.pending));
    S.documentsPage={has_more:more,next_cursor:more?String(target):null};
    if(S.surface==='docs'&&!S.docReader&&!S.pageTransition)docsRenderList();
  };
  entries.forEach(([,value])=>value.pending=true);publish();
  await Promise.all(entries.map(async([name,source])=>{
    try{
      while(current()&&(source.restart||!source.loaded||source.more&&source.items.length<target)){
        const cursor=source.restart?null:source.cursor;
        const result=await readDocumentsPage(folder,{query,cursor,request:{readGroup:'documents:'+name,readSequence:sequence}});
        if(!current())return;
        deviceChatRemember(result);
        const trashed=listBatch?.documentBinding===binding?listBatch.trashed:null;
        const items=result.documents.filter(item=>!trashed?.has(Number(item.id))).map(item=>({...item,storage_scope:name==='device'?'device':'platform'}));
        source.items=cursor?[...source.items,...items.filter(item=>!source.items.some(old=>Number(old.id)===Number(item.id)))]:items;
        Object.assign(source,{loaded:true,restart:false,cursor:result.next_cursor,more:result.has_more,error:'',
          folders:Array.isArray(result.folders)?result.folders:[],folderMissing:result.folder_missing===true});
        publish();
      }
    }catch(error){if(current()){source.error=error.message||'文档未能载入';if(error.code==='invalid_cursor')source.restart=true;}}
    finally{source.pending=false;publish();}
  }));
  return S.documents;
}
async function loadMoreDocuments(){
  if(S.documentsLoading||S.documentsError||S.documentsAppendLoading)return;const pending=refreshDocuments({append:!S.documentsAppendReset});docsRenderList();
  try{await pending;}catch(error){}finally{if(S.surface==='docs')docsRenderList();}
}
async function retryDocumentList(){
  if(S.surface!=="docs"||S.docReader)return;
  const key=documentsReadKey();
  await refreshDocuments();
  requestAnimationFrame(()=>{
    if(S.surface==="docs"&&!S.docReader&&key===documentsReadKey())docsRenderList();
  });
}

async function openDocs(options={}){

  if(options.route!==false)workspaceCaptureCurrent();
  if(Object.hasOwn(options,'folder')||options.route!==false){
    S.docsFolder=options.folder||'';
  }
  if(!options.keepReader){S.docReaderOrigin=null;S.docReaderStack=[];if(S.docReader)teardownDocumentReader();}
  leaveConversationModeForPage();clearConversationAttachments("chat");clearConversationCapabilities("chat");
  S.docsMode="documents";S.surface="docs";S.chatId=null;S.chatMode="";resetDetailWorkspace();S.opportunityDetail=null;
  if(options.route!==false)setAppUrl(routeWithRailState(docsFolderRoute()),!!options.replace);
  if(options.loadList===false)return;
  cancelPageTransition();const generation=_workspaceBusinessGeneration,pending=refreshDocuments();render();
  try{await pending;}catch(error){}finally{if(generation===_workspaceBusinessGeneration&&S.surface==='docs'&&!S.docReader)render();}
}
function docsFolderRoute(){return S.docsFolder?'/docs?'+new URLSearchParams({folder:S.docsFolder}):'/docs';}
function docsFolders(){return S.documentSources?.device?.folders||[];}
function docsFolderPath(id,folders=new Map(docsFolders().map(folder=>[folder.id,folder]))){
  const path=[],seen=new Set();
  while(id&&folders.has(id)&&!seen.has(id)){
    const folder=folders.get(id);
    path.unshift(folder);seen.add(id);id=folder.parent_id;
  }
  return path;
}
function docsOpenFolder(folder=''){
  S.docsQuery='';
  void openDocs({folder}).then(()=>document.querySelector('.docs-breadcrumb [aria-current], #docs_search')?.focus({preventScroll:true}));
}
function docsBreadcrumbMarkup(folderId=S.docsFolder,move){
  if(!folderId)return '';
  const path=docsFolderPath(folderId);
  const navigate=move?'docsBrowseMoveFolder':'docsOpenFolder',disabled=move?.busy?' disabled':'';
  return `<nav class="docs-breadcrumb" aria-label="文件夹路径" data-app-i18n-aria-label="documentList.folderPath">
    <button type="button" class="btn ghost" onclick="${navigate}()"${disabled} data-app-i18n="documentList.title">文档</button>
    ${path.map(folder=>`${ICON('chev')}${folder.id===folderId
      ?`<span aria-current="page" tabindex="-1" title="${esc(folder.name)}">${esc(folder.name)}</span>`
      :`<button type="button" class="btn ghost" data-folder-id="${esc(folder.id)}" onclick="${navigate}(this.dataset.folderId)"${disabled} title="${esc(folder.name)}">${esc(folder.name)}</button>`}`).join('')}
  </nav>`;
}
function docsFolderRowMarkup(folder,move){
  const browse=move?'docsBrowseMoveFolder':'docsOpenFolder';
  const rowAction=move?`onclick="${browse}(this.dataset.folderId)" oncontextmenu="docsFolderMenu(event,this.dataset.folderId)"`:
    'onclick="toggleListRowSelection(event)" oncontextmenu="docsFolderMenu(event,this.dataset.folderId)"';
  return `<div class="docs-row docs-folder-row" role="row" data-folder-id="${esc(folder.id)}" ${rowAction}>
    ${listPickMarkup("folder:"+folder.id,folder.name,!!move?.busy)}
    <div class="docs-cell docs-cell-title" role="cell">${ICON('folder')}<button type="button" class="docs-title-text docs-title-open" title="${esc(folder.name)}"${move?.busy?' disabled':''} onclick="event.stopPropagation();${browse}(this.closest('[data-folder-id]').dataset.folderId)">${esc(folder.name)}</button></div>
    <div class="docs-cell docs-cell-editor" role="cell"></div><div class="docs-cell docs-cell-time" role="cell"></div>
  </div>`;
}
function docsFolderMenu(event,id){
  event.preventDefault();event.stopPropagation();
  if(listBatch?.scope===listSelectionScope('docs')||activeDocsMove()?.busy)return;
  const folder=docsFolders().find(item=>item.id===id);
  if(!folder)return;
  openMenu(event.currentTarget,[
    {label:'重命名',labelKey:'documentList.renameFolder',icon:'pencil',fn:()=>docsFolderName(folder)},
    {label:'删除文件夹',labelKey:'documentList.deleteFolder',icon:'trash',fn:()=>docsDeleteFolder(folder)},
  ],{variant:'compactSelect',align:'right',...(event.type==='contextmenu'?{at:{x:event.clientX,y:event.clientY},align:'left'}:{})});
}
function docsFolderDialog({key,title,label,control,action,copy,payload,saveMutation=docsFolderMutation}){
  const binding=documentsBinding(),trigger=document.activeElement;
  const dialog=openDialog({
    className:'modal-input',title,titleKey:'documentList.'+key,closeOnScrim:false,
    attrs:`role="dialog" aria-modal="true" aria-label="${esc(title)}" data-app-i18n-aria-label="documentList.${key}"`,
    body:`<div class="field"><label for="docs_folder_value" data-app-i18n="documentList.${label[0]}">${label[1]}</label>${control}</div><p class="docs-folder-error" role="alert" hidden></p>`,
    footer:`<div class="grow"></div><button type="button" class="btn" data-folder-cancel data-app-i18n="documentList.cancelFolder">取消</button><button type="button" class="btn pri" data-folder-submit data-app-i18n="documentList.${action}">${copy}</button>`,
  });
  RunTeamsLocale.apply(dialog);
  const field=dialog.querySelector('#docs_folder_value'),submit=dialog.querySelector('[data-folder-submit]');
  const close=dialog.querySelector('.modal-x'),cancel=dialog.querySelector('[data-folder-cancel]');
  const error=dialog.querySelector('.docs-folder-error');
  const dismiss=()=>{closeModal();if(trigger?.isConnected)trigger.focus({preventScroll:true});};
  close.onclick=cancel.onclick=dismiss;
  field.focus();field.select?.();
  const save=async()=>{
    if(submit.disabled||binding!==documentsBinding())return;
    if(!field.reportValidity())return;
    const data=payload(field.value.trim());
    const focused=document.activeElement;
    for(const element of [submit,close,cancel,field])element.disabled=true;
    error.hidden=true;
    try{
      await saveMutation(data);
      if(dialog.isConnected&&binding===documentsBinding())dismiss();
    }catch(failure){
      if(dialog.isConnected){
        error.dataset.appI18n=docsFolderErrorKey(failure);
        RunTeamsLocale.apply(error);
        error.hidden=false;
      }
    }finally{
      for(const element of [submit,close,cancel,field])element.disabled=false;
      if(dialog.contains(focused)&&document.activeElement===document.body)focused.focus({preventScroll:true});
    }
  };
  submit.onclick=save;
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Enter'&&event.target===field&&!event.isComposing){event.preventDefault();void save();}
    if(event.key==='Tab'&&!submit.disabled){
      if(event.shiftKey&&document.activeElement===close){event.preventDefault();submit.focus();}
      else if(!event.shiftKey&&document.activeElement===submit){event.preventDefault();close.focus();}
    }
  });
}
function docsFolderErrorKey(error){
  switch(error?.code){
    case 'folder_duplicate':return 'documentList.folderDuplicate';
    case 'folder_not_empty':return 'documentList.folderNotEmpty';
    case 'folder_invalid_name':return 'documentList.folderInvalidName';
    case 'folder_documents_missing':return 'documentList.folderDocumentsMissing';
    case 'folder_missing':return 'documentList.folderMissing';
    default:return 'documentList.folderFailed';
  }
}
async function docsFolderMutation(data){
  const binding=documentsBinding(),result=await api('/api/device/work/document-folders','POST',data);
  if(result?.ok!==true)throw Object.assign(new Error(result?.error),{code:result?.code});
  if(binding===documentsBinding()&&S.surface==='docs'&&!S.docReader)await refreshDocuments();
}
function docsFolderName(folder){
  if(!documentsLocalAvailable())return;
  const parent=activeDocsMove()?.folder??(S.docsFolder||''),id=folder?.id||crypto.randomUUID();
  docsFolderDialog({
    key:folder?'renameFolder':'newFolder',title:folder?'重命名文件夹':'新建文件夹',label:['folderName','文件夹名称'],
    control:`<input class="inp" id="docs_folder_value" required maxlength="100" value="${esc(folder?.name||'')}">`,
    action:folder?'saveFolder':'createFolder',copy:folder?'保存':'创建',
    payload:name=>folder?{action:'rename',folder:id,name}:{action:'create',folder:id,parent,name},
  });
}
function docsMoveDocument(id){
  const doc=docsById(id);
  if(doc)docsMoveDocuments([doc]);
}
function docsMoveSubmission(){
  let request;
  return (documents,folder)=>{
    if(request?.folder!==folder)request={action:'move_documents',documents,folder,operation_id:crypto.randomUUID()};
    return request;
  };
}
function docsMoveDocuments(docs){
  const folders=new Map(docsFolders().map(folder=>[folder.id,folder])),current=docs[0].folder_id||'';
  const submission=docsMoveSubmission(),ids=docs.map(doc=>Number(doc.id));
  const options=[{id:'',name:RunTeamsLocale.t('documentList.folderRoot',{},'文档根目录')},
    ...[...folders.values()].map(folder=>({id:folder.id,name:docsFolderPath(folder.id,folders).map(item=>item.name).join(' / ')}))
      .sort((a,b)=>a.name.localeCompare(b.name))];
  docsFolderDialog({
    key:'moveFolderTitle',title:'移到文件夹',label:['moveDestination','目标文件夹'],
    control:`<select class="inp" id="docs_folder_value">${options.map(option=>`<option value="${esc(option.id)}"${option.id===current?' selected':''}>${esc(option.name)}</option>`).join('')}</select>`,
    action:'moveFolderConfirm',copy:'移动',
    payload:folder=>submission(ids,folder),
  });
}
let docsMove=null;
function activeDocsMove(){
  return docsMove&&S.surface==='docs'&&!S.docReader&&docsMove.scope===documentsReadKey()?docsMove:null;
}
function docsStartMove(entries,scope){
  const source=S.docsFolder||'';
  const documents=entries.map(({item})=>({id:Number(item.id),folder:item.folder_id||''}));
  docsMove={scope,documents,source,submission:docsMoveSubmission(),folder:source,query:S.docsQuery||'',sort:S.docsSort,descending:S.docsSortDesc,busy:false,error:'',destination:null,
    scrollTop:document.querySelector('.docs-page .list-page-scroll')?.scrollTop||0};
  render();
  document.querySelector('.docs-move-toolbar button')?.focus({preventScroll:true});
}
function docsFocusMovePath(){
  const scroll=document.querySelector('[data-docs-moving] .list-page-scroll');
  if(!scroll)return;
  scroll.scrollTop=0;
  (scroll.querySelector('.docs-breadcrumb [aria-current]')||document.getElementById('docs_search'))?.focus({preventScroll:true});
}
function docsBrowseMoveFolder(folder=''){
  const move=activeDocsMove();
  if(!move||move.busy||folder&&!docsFolders().some(item=>item.id===folder))return;
  if(move.folder===folder)return;
  move.folder=folder;move.query='';move.error='';
  docsRefreshMoveList(move);
  render();
  docsFocusMovePath();
}
function docsRefreshMoveList(move,delay=0){
  const sourceView=move.folder===move.source&&move.query.trim()===String(S.docsQuery||'').trim()&&
    move.sort===S.docsSort&&move.descending===S.docsSortDesc;
  const destination=sourceView?null:{items:[],page:null,pending:true,error:'',missing:false};
  move.destination=destination;
  docsRenderList();
  if(destination){
    setTimeout(()=>{
      if(activeDocsMove()===move&&move.destination===destination)void docsLoadMovePage();
    },delay);
  }
}
async function docsLoadMovePage(){
  const move=activeDocsMove(),destination=move?.destination;
  if(!destination||destination.loading)return;
  destination.loading=true;
  const current=()=>activeDocsMove()===move&&move.destination===destination;
  destination.pending=true;destination.error='';
  docsRenderList();
  try{
    const cursor=destination.restart?undefined:destination.page?.next_cursor;
    const result=await readDocumentsPage(move.folder,{query:move.query.trim(),cursor,sort:move.sort,descending:move.descending});
    if(!current())return;
    destination.items=cursor?[...destination.items,...result.documents]:result.documents;
    destination.restart=false;
    destination.page={has_more:result.has_more,next_cursor:result.next_cursor};
    destination.missing=result.folder_missing===true;
  }catch(error){
    if(current()){destination.error=error.message;if(error.code==='invalid_cursor')destination.restart=true;}
  }finally{
    if(current()){
      destination.pending=false;destination.loading=false;
      if(destination.missing)render();
      else docsRenderList();
    }
  }
}
function docsFinishMove(move,completed){
  if(activeDocsMove()!==move)return;
  docsMove=null;
  if(completed){listSelection.keys.clear();listSelection.anchor='';}
  render();
  const view=listSelectionView(),scroll=view?.querySelector('.list-page-scroll');
  if(scroll)scroll.scrollTop=move.scrollTop;
  (view?.querySelector('[data-list-action="move"]')||view?.querySelector('#docs_search'))?.focus({preventScroll:true});
}
function docsCancelMove(){
  const move=activeDocsMove();
  if(move&&!move.busy)docsFinishMove(move,false);
}
function docsMoveTargets(move){
  return move.documents.filter(doc=>doc.folder!==move.folder).map(doc=>doc.id);
}
function docsCanConfirmMove(move){
  const destination=move.destination;
  return !move.busy&&(!destination||destination.page&&!destination.missing)&&
    docsMoveTargets(move).length>0&&(!move.folder||docsFolders().some(folder=>folder.id===move.folder));
}
async function docsConfirmMove(){
  const move=activeDocsMove();
  if(!move||!docsCanConfirmMove(move))return;
  move.busy=true;move.error='';
  render();
  try{
    await docsFolderMutation(move.submission(docsMoveTargets(move),move.folder));
    if(activeDocsMove()===move){
      docsFinishMove(move,true);
      toast('文档已移动','ok','documentList.moveSuccess');
    }
  }catch(error){
    if(activeDocsMove()!==move)return;
    move.busy=false;
    if(error.code==='folder_missing'&&move.destination){
      move.destination.missing=true;
      render();
      docsFocusMovePath();
      return;
    }
    move.error=docsFolderErrorKey(error);
    render();
    document.querySelector('.docs-move-error')?.focus({preventScroll:true});
  }
}
function docsMoveListMarkup(move){
  const destination=move.destination;
  const body=html=>`<div class="docs-body" id="docs_list">${docsBreadcrumbMarkup(move.folder,move)}${html}</div>`;
  if(destination?.missing)return body(RunTeamsEmptyStates.markup('documents',{titleKey:'documentList.folderMissing'}));
  const query=move.query.trim(),folders=docsListedFolders(move.folder,query);
  const items=destination?destination.items:docsSortedVisible();
  const hasRows=!!(items.length||folders.length);
  const pendingFirst=destination?.pending&&!destination.page;
  const failedFirst=destination?.error&&!destination.page;
  const failureKey='docs-move-folder:'+move.folder;
  const readFailure=failedFirst?RunTeamsLoadFailure.markup({
    variant:hasRows?'local':'page',title:'无法读取目标文件夹',titleKey:'documentList.moveReadFailed',
    labelKey:'employeeHistory.retry',busyLabelKey:'documentList.loading',retry:'docsLoadMovePage()',key:failureKey,focusFallback:'#docs_search',
  }):'';
  const titleKey=query?'documentList.noMatches':move.folder?'documentList.folderEmpty':'documentList.empty';
  const content=hasRows?docsTableMarkup(folders,items,move):
    pendingFirst||readFailure?'':RunTeamsEmptyStates.markup(query?'documentsSearch':'documents',{titleKey});
  const tail=readFailure?'':pendingFirst?RunTeamsStaticPages.documentSkeleton({header:!hasRows}):
    destination?docsPaginationMarkup(destination.page,destination.pending,destination.error,'docsLoadMovePage()','destination'):
    S.documentsError||S.documentsLoading?'':docsPaginationMarkup(S.documentsPage,S.documentsAppendLoading,S.documentsAppendError,'loadMoreDocuments()');
  return body(readFailure+content+tail);
}
function docsMoveToolbar(move){
  const disabled=move.busy?' disabled':'';
  return `<div class="list-selection-toolbar docs-move-toolbar"${move.busy?' aria-busy="true"':''}>
    <div role="status"><span data-app-i18n="listSelection.count" data-app-i18n-vars="${esc(JSON.stringify({count:move.documents.length}))}">已选择 ${move.documents.length} 项</span>
      ${move.error?`<small class="docs-move-error" role="alert" tabindex="-1" data-app-i18n="${move.error}">${esc(RunTeamsLocale.t(move.error))}</small>`:''}</div>
    <div class="list-selection-actions">
      <button type="button" class="btn"${disabled} onclick="docsCancelMove()" data-app-i18n="documentList.cancelFolder">取消</button>
      <button type="button" class="btn pri" data-docs-confirm-move${docsCanConfirmMove(move)?'':' disabled'} onclick="docsConfirmMove()" data-app-i18n="documentList.${move.busy?'movePending':'moveHere'}">${move.busy?'正在移动':'移到此处'}</button>
    </div>
  </div>`;
}
async function docsDeleteFolder(folder){
  try{await docsFolderMutation({action:'delete',folder:folder.id});}
  catch(error){toast('', 'err', docsFolderErrorKey(error));}
}
function docsById(id){return (S.documents||[]).find(item=>Number(item.id)===Number(id))||null;}
function docsVisible(){return S.documents||[];}
let _docsSearchTimer=null;
function docsSearchInput(el){
  const move=activeDocsMove();
  if(move){
    if(!move.busy){move.query=el.value;docsRefreshMoveList(move,320);}
    return;
  }
  S.docsQuery=el.value;
  ++_documentsLoadSequence;S.documentsLoading=true;S.documentsError="";docsRenderList();
  clearTimeout(_docsSearchTimer);
  _docsSearchTimer=setTimeout(()=>{
    if(S.surface==="docs"&&!S.docReader)void refreshDocuments();
  },320);
}
function docsRenderList(){
  const status=document.getElementById('docs_read_status');
  if(status){const markup=docsReadStatusMarkup();if(status.innerHTML!==markup)status.innerHTML=markup;}
  const move=activeDocsMove(),confirm=document.querySelector('[data-docs-confirm-move]');
  if(move&&confirm)confirm.disabled=!docsCanConfirmMove(move);
  const list=document.getElementById("docs_list");
  if(list){
    const html=docsListMarkup(),active=document.activeElement;
    if(list.outerHTML===html)return;
    const sort=list.contains(active)?active?.dataset.docSort:'';
    const pick=list.contains(active)?active?.dataset.listPick:null;
    const title=active?.matches('.docs-title-open')&&list.contains(active)?active.closest('.docs-row').querySelector('[data-list-pick]')?.dataset.listPick:null;
    const scroll=list.closest('.list-page-scroll'),top=scroll?.scrollTop;
    list.outerHTML=html;
    if(scroll)scroll.scrollTop=top;
    syncListSelection();
    docsObserveNextPage();
    if(title)[...document.querySelectorAll('#docs_list [data-list-pick]')].find(input=>input.dataset.listPick===title)?.closest('.docs-row')?.querySelector('.docs-title-open')?.focus({preventScroll:true});
    if(pick!=null)[...document.querySelectorAll('#docs_list [data-list-pick]')].find(input=>input.dataset.listPick===pick)?.focus({preventScroll:true});
    if(sort)document.getElementById("docs_list")?.querySelector(`[data-doc-sort="${CSS.escape(sort)}"]`)?.focus({preventScroll:true});
  }
}
/* 文档时间：今天/昨天给日标签 + 时刻，更早给月日 + 时刻，便于逐行比较先后。 */
/* 后端给的时间戳可能带不带时区两种写法，统一按 UTC 解析 */
function docParseTime(value){
  if(!value)return null;
  const raw=String(value).trim();
  const normalized=/(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)?raw:(raw.includes("T")?raw+"Z":raw.replace(" ","T")+"Z");
  const date=new Date(normalized);
  return Number.isNaN(date.getTime())?null:date;
}
function docsTime(value){
  const days=docDayDistance(value);
  const time=docVersionStamp(value,days===0?"today":days===1?"yesterday":"earlier");
  if(days===0||days===1)return RunTeamsLocale.t(days===0?"documentReader.todayTime":"documentReader.yesterdayTime",{time});
  return time;
}
function docsEmployeeAvatar(doc){
  const employee=RunTeamsEmployeeDirectory.assets().find(item=>Number(item.id)===Number(doc.employee_id));
  return workerAvatarMarkup(employee||{});
}
function docsSortedVisible(){
  if(S.documentsPage)return [...docsVisible()];
  const items=[...docsVisible()],key=S.docsSort||"created_at",dir=S.docsSortDesc?-1:1;
  items.sort((a,b)=>{
    if(key==="name")return String(a.name||"").localeCompare(String(b.name||""),"zh-Hans-CN")*dir;
    return (String(a.created_at||"")<String(b.created_at||"")?-1:1)*dir;
  });
  return items;
}
function docsSortBy(key){
  const move=activeDocsMove();
  if(move){
    if(!move.busy){
      move.descending=docsSortDirection(key,move)==='ascending'||move.sort!==key&&key!=='name';
      move.sort=key;
      docsRefreshMoveList(move);
    }
    return;
  }
  if(S.docsSort===key)S.docsSortDesc=!S.docsSortDesc;
  else{S.docsSort=key;S.docsSortDesc=key!=="name";}
  if(S.documentsPage){const pending=refreshDocuments();docsRenderList();pending.catch(()=>{}).finally(docsRenderList);}else docsRenderList();
}
function docsSortDirection(key,move){
  const field=move?move.sort:S.docsSort,descending=move?move.descending:S.docsSortDesc;
  return field===key?(descending?'descending':'ascending'):'none';
}
function docsSortMark(direction){
  return direction==='none'?'':`<i class="docs-sort ${direction==='descending'?'desc':'asc'}" aria-hidden="true">${ICON("chev")}</i>`;
}
function documentAuthorCopy(doc){
  if(doc.employee_name_kind==='name'&&doc.employee_name)return [doc.employee_name,''];
  if(doc.source==='agent_chat'||doc.employee_name_kind==='agent_chat')return ['智能体对话','documentList.agentChat'];
  if(doc.employee_name_kind==='deleted_employee')return ['已删除的员工','documentReader.deletedEmployee'];
  if(doc.employee_name_kind==='employee'||!doc.employee_name)return ['员工','documentReader.employee'];
  return [doc.employee_name,''];
}
function docsLastEditor(doc){
  if(String(doc.last_editor_kind||"")==="human"){
    const name=RunTeamsHost.session.displayName(S);
    const initial=accountInitial();
    return `<span class="me docs-user-avatar" aria-hidden="true">${initial?esc(initial):ICON("user")}</span><span title="${esc(name||'你')}"${name?'':' data-app-i18n="documentList.you" data-app-i18n-title="documentList.you"'}>${esc(name||'你')}</span>`;
  }
  const [name,key]=documentAuthorCopy(doc);
  const number=key==='documentList.agentChat'?0:Number(doc.run_sequence);
  const hint=number?`${name} · 第 ${number} 次运行更新`:name;
  const titleKey=number?(key==='documentReader.deletedEmployee'?'documentList.deletedEmployeeRun':key==='documentReader.employee'?'documentList.employeeRun':'documentList.runEditor'):key;
  const vars=number?` data-app-i18n-vars="${esc(JSON.stringify({name,number}))}"`:'';
  return `${docsEmployeeAvatar(doc)}<span title="${esc(hint)}"${key?` data-app-i18n="${key}"`:''}${titleKey?` data-app-i18n-title="${titleKey}"`:''}${vars}>${esc(name)}</span>`;
}
function docsRowMarkup(doc,move){
  const id=Number(doc.id),revision=Number(doc.revision)||1;
  const tags=[revision>1&&doc.source!=="pipeline_task_report"?`<em class="environment-use-tag" data-app-i18n="documentList.edited">已编辑</em>`:"",doc.data_view?`<em class="environment-use-tag" data-app-i18n="documentList.linked">关联结果</em>`:""].filter(Boolean).join("");
  const key="document:"+id;
  const rowAction=move?` aria-disabled="true"${listSelection.keys.has(key)?' data-list-selected':''}`:
    ` oncontextmenu="docsRowMenu(event,${id})" onclick="toggleListRowSelection(event)"`;
  const titleAction=move?' disabled':` onclick="event.stopPropagation();openDocumentReaderById(${id})"`;
  return `<div class="docs-row" role="row"${rowAction}>${listPickMarkup(key,doc.name,!!move)}<div class="docs-cell docs-cell-title" role="cell"><button type="button" class="docs-title-text docs-title-open" title="${esc(doc.name)}"${titleAction}>${esc(doc.name)}</button>${tags}</div><div class="docs-cell docs-cell-editor" role="cell">${docsLastEditor(doc)}</div><div class="docs-cell docs-cell-time" role="cell" data-document-date="${esc(doc.created_at||"")}">${esc(docsTime(doc.created_at))}</div></div>`;
}
function docsRowMenu(event,id){
  event.preventDefault();event.stopPropagation();
  if(!docsById(id)||listBatch?.scope===listSelectionScope('docs'))return;
  openMenu(event.currentTarget,[
    {label:"打开",labelKey:"documentList.open",icon:"eye",fn:()=>openDocumentReaderById(id)},
    {label:"移到文件夹",labelKey:"documentList.moveToFolder",icon:"folder",fn:()=>docsMoveDocument(id)},
    {label:"导出",labelKey:"documentList.export",icon:"download",fn:()=>S.localLibrary?RunTeamsRichDocuments.exportSaved(id):exportCoreArtifact(docsById(id))},
    ...(docsById(id).source==="pipeline_task_report"?[]:[{label:"移到垃圾箱",labelKey:"documentList.trash",icon:"trash",fn:()=>trashDocument(id)}]),
  ],{variant:"compactSelect",align:"right",...(event.type==="contextmenu"?{at:{x:event.clientX,y:event.clientY},align:"left"}:{})});
}
async function requestDocumentTrash(id){
  try{
    const result=await api(`/api/core/artifacts/${Number(id)}/trash`,"POST",{});
    return result?.error?'failed':result?.ok===true?'confirmed':'unconfirmed';
  }catch{return 'unconfirmed';}
}
function removeTrashedDocument(id){
  const keep=item=>Number(item.id)!==Number(id);
  S.documents=(S.documents||[]).filter(keep);
  const device=S.documentSources?.device;
  if(device)device.items=device.items.filter(keep);
}
function documentTrashError(status){
  const unconfirmed=status==='unconfirmed';
  toast(unconfirmed?"无法确认文档是否已移到垃圾箱。请先查看垃圾箱。":"无法将文档移到垃圾箱。请重试。","err",unconfirmed?"documentList.trashUnconfirmed":"documentList.trashFailed");
}
let listSelection={scope:'',keys:new Set(),anchor:''};
let listBatch=null;
function listSelectionView(){
  return document.querySelector('#rgMid [data-list-selection]');
}
function listSelectionScope(kind){
  if(S.surface!==kind||kind==='docs'&&S.docReader)return '';
  return kind==='docs'?documentsReadKey():trashBinding();
}
function listPickMarkup(key='',name='',disabled=false){
  const labelKey=key?'listSelection.pick':'listSelection.all';
  const vars=key?` data-app-i18n-vars="${esc(JSON.stringify({name}))}"`:'';
  return `<div class="list-pick-cell" role="${key?'cell':'columnheader'}"><label onclick="event.stopPropagation()"><input type="checkbox" ${key?`data-list-pick="${esc(key)}"`:'data-list-all'} aria-label="${esc(RunTeamsLocale.t(labelKey,{name}))}" data-app-i18n-aria-label="${labelKey}"${vars}${disabled?` disabled${listSelection.keys.has(key)?' checked':''}`:' onclick="toggleListSelection(event)"'}></label></div>`;
}
function listSelectionToolbar(){
  return '<div class="list-selection-toolbar" hidden><div role="status" aria-live="polite"><span></span><small id="list-selection-restriction" hidden></small></div><div class="list-selection-actions"></div></div>';
}
function trashSelectionEntries(){
  return (S.trashItems||[]).map(item=>{
    const kind=item.kind||item.type||'automation',scope=item.storage_scope==='device'?'device':'platform';
    return {kind,scope,item,key:trashSelectionKey(trashBinding(),scope,kind,item.id)};
  });
}
function selectedListEntries(kind){
  const entries=kind==='trash'?trashSelectionEntries():[
    ...docsVisible().map(item=>({kind:'document',item,key:'document:'+item.id})),
    ...docsFolders().map(item=>({kind:'folder',item,key:'folder:'+item.id})),
  ];
  return entries.filter(entry=>listSelection.keys.has(entry.key));
}
function canRestoreTrashSelection(entry){
  return entry.scope==='device'&&(['task','document','knowledge'].includes(entry.kind)||['pipeline','employee'].includes(entry.kind)&&!!entry.item.reference);
}
function canDeleteTrashSelection(entry){
  return entry.scope==='device'&&['task','document','knowledge'].includes(entry.kind)&&
    entry.item.can_delete!==false&&!entry.item.pipeline_reference;
}
function listSelectionActions(kind,entries){
  if(kind==='trash'){
    const stale=entries.some(entry=>entry.item.stale);
    return [
      ['restore','恢复','undo',stale||!entries.every(canRestoreTrashSelection)],
      ['delete','永久删除','trash',stale||!entries.every(canDeleteTrashSelection)]
    ];
  }
  if(entries.length===1&&entries[0].kind==='folder')return [['rename','重命名','pencil',false]];
  const documents=entries.every(entry=>entry.kind==='document');
  return [['move','移动','folder',!documents],['export','导出','download',!documents],
    ['trash','移到垃圾箱','trash',!documents||entries.some(entry=>entry.item.source==='pipeline_task_report')]];
}
function syncListSelection(){
  const view=listSelectionView(),kind=view?.dataset.listSelection,scope=kind?listSelectionScope(kind):'';
  if(!kind||listSelection.scope!==scope)listSelection={scope,keys:new Set(),anchor:''};
  if(activeDocsMove()&&kind==='docs'){
    const all=view.querySelector('[data-list-all]');
    if(all){
      const picks=[...view.querySelectorAll('[data-list-pick]')];
      const checked=picks.filter(input=>input.checked).length;
      all.checked=checked>0&&checked===picks.length;
      all.indeterminate=checked>0&&!all.checked;
    }
    return;
  }
  docsMove=null;
  if(!kind)return;
  const inputs=[...view.querySelectorAll('[data-list-pick]')];
  const visible=new Set(inputs.map(input=>input.dataset.listPick));
  for(const key of listSelection.keys)if(!visible.has(key))listSelection.keys.delete(key);
  const total=listSelection.keys.size,active=total>0,busy=listBatch?.scope===scope;
  view.toggleAttribute('data-list-selecting',active);
  for(const input of inputs){
    input.checked=listSelection.keys.has(input.dataset.listPick);
    input.disabled=busy;
    input.closest('.docs-row').toggleAttribute('data-list-selected',input.checked);
  }
  const all=view.querySelector('[data-list-all]');
  if(all){all.checked=active&&total===inputs.length;all.indeterminate=active&&!all.checked;all.disabled=busy;}
  const toolbar=view.querySelector('.list-selection-toolbar');
  if(!toolbar)return;
  toolbar.hidden=!active;
  if(!active)return;
  const entries=selectedListEntries(kind);
  const restricted=kind==='trash'?entries.filter(entry=>!canDeleteTrashSelection(entry)).length:0;
  const stale=kind==='trash'&&entries.some(entry=>entry.item.stale);
  const [count,restriction]=toolbar.firstElementChild.children;
  count.textContent=RunTeamsLocale.t('listSelection.count',{count:total},`已选择 ${total} 项`);
  restriction.textContent=stale?RunTeamsLocale.t('trash.retrySelection'):restricted?RunTeamsLocale.t('listSelection.deleteRestricted',{count:restricted}):'';
  restriction.hidden=!stale&&!restricted;
  const actions=[...listSelectionActions(kind,entries),['clear','取消选择','',false]];
  const markup=actions.map(([action,label,icon,disabled])=>{
    const description=disabled&&(stale||action==='delete'&&restricted)?' aria-describedby="list-selection-restriction"':
      disabled?' data-app-i18n-title="listSelection.unavailable"':'';
    const trashDelete=kind==='trash'&&action==='delete';
    const labelKey=trashDelete?'trash.deleteAction':kind==='trash'&&action==='clear'?'trash.deselectAll':`listSelection.${action}`;
    const accessibleLabel=trashDelete?' aria-label="永久删除" data-app-i18n-aria-label="listSelection.delete"':'';
    return `<button type="button" class="btn${['delete','trash'].includes(action)?' list-selection-danger':''}" data-list-action="${action}" ${busy?'disabled':''}${disabled?' aria-disabled="true"':''}${description}${accessibleLabel} onclick="applyListSelection(this.dataset.listAction)">${icon?ICON(icon):''}<span data-app-i18n="${labelKey}">${esc(label)}</span></button>`;
  }).join('');
  const buttons=toolbar.lastElementChild;
  if(buttons._listMarkup!==markup){buttons.innerHTML=markup;buttons._listMarkup=markup;RunTeamsLocale.apply(buttons);}
}
function toggleListSelection(event){
  event.stopPropagation();
  const input=event.currentTarget;
  if(activeDocsMove()){
    const folder=input.closest('[data-folder-id]');
    if(folder)docsBrowseMoveFolder(folder.dataset.folderId);
    return;
  }
  updateListSelection(input,input.checked,event.shiftKey);
}
function toggleListRowSelection(event){
  const input=event.currentTarget.querySelector('[data-list-pick]');
  if(input)updateListSelection(input,!input.checked,event.shiftKey);
}
function updateListSelection(input,checked,extend){
  const view=listSelectionView();
  if(!view?.contains(input)||input.disabled)return;
  const ordered=[...view.querySelectorAll('[data-list-pick]')].map(node=>node.dataset.listPick);
  if(input.hasAttribute('data-list-all')){
    listSelection.keys=new Set(listSelection.keys.size===ordered.length?[]:ordered);
    listSelection.anchor='';
  }else{
    const key=input.dataset.listPick,previous=ordered.indexOf(listSelection.anchor),next=ordered.indexOf(key);
    const keys=extend&&previous>=0?ordered.slice(Math.min(previous,next),Math.max(previous,next)+1):[key];
    for(const key of keys){if(checked)listSelection.keys.add(key);else listSelection.keys.delete(key);}
    listSelection.anchor=key;
  }
  syncListSelection();
  if(input.hasAttribute('data-list-all')&&!listSelection.keys.size)view.querySelector('[data-list-pick]')?.focus({preventScroll:true});
}
function clearListSelection(){
  listSelection.keys.clear();listSelection.anchor='';syncListSelection();
  listSelectionView()?.querySelector('[data-list-pick]')?.focus({preventScroll:true});
}

function applyListSelection(action){
  const kind=listSelectionView()?.dataset.listSelection,scope=listSelection.scope;
  if(!kind||scope!==listSelectionScope(kind)||listBatch||activeDocsMove())return;
  const entries=selectedListEntries(kind);
  if(!entries.length)return;
  if(action==='clear'){clearListSelection();return;}
  const option=listSelectionActions(kind,entries).find(([key])=>key===action);
  if(!option||option[3])return;
  if(action==='rename'){docsFolderName(entries[0].item);return;}
  if(action==='export'){void RunTeamsRichDocuments.exportSelection(entries.map(({item})=>item.id));return;}
  if(action==='move'){docsStartMove(entries,scope);return;}
  if(action==='delete'){
    const signature=trashItemsSignature(entries.map(({item})=>item)),count=entries.length;
    let titleKey='deleteSelectedTitle',messageKey='deleteSelectedMessage',vars={count};
    if(count===1){
      const entry=entries[0];
      if(entry.kind==='document'){
        titleKey='deleteDocumentTitle';messageKey='deleteDocumentBody';
      }else if(entry.kind==='knowledge'){
        titleKey='deleteKnowledgeTitle';messageKey='deleteKnowledgeBody';
      }else{
        const documents=Number(entry.item.document_count)||0;
        titleKey='deleteTaskTitle';
        messageKey=documents===1?'deleteRelatedOne':documents>1?'deleteRelatedMany':'deleteRelated';
        vars={count:documents};
      }
    }
    confirmTrashAction(RunTeamsLocale.t('trash.'+titleKey,vars),RunTeamsLocale.t('trash.'+messageKey,vars),()=>{
        const current=selectedListEntries(kind);
        if(scope!==listSelectionScope(kind)||!current.every(canDeleteTrashSelection)||
            signature!==trashItemsSignature(current.map(({item})=>item))){
          toast('列表已变化，请重新选择。','err','trash.listChanged');return;
        }
        void runListBatch(kind,action,current,scope);
      },titleKey,messageKey,vars,
      ()=>listSelectionView()?.querySelector('[data-list-action="delete"]'));
    return;
  }
  void runListBatch(kind,action,entries,scope);
}
async function runListBatch(kind,action,entries,scope){
  const binding=kind==='trash'?trashBinding():documentsBinding();
  const current=()=>binding===(kind==='trash'?trashBinding():documentsBinding());
  if(listBatch||!current())return;
  const batch={scope,...(kind==='trash'?{processedTrash:new Map()}:{documentBinding:binding,trashed:new Set()})};
  listBatch=batch;syncListSelection();
  const items=action==='delete'?[...entries].sort((a,b)=>Number(b.kind==='document')-Number(a.kind==='document')):entries;
  const documentsOnly=kind==='trash'&&action==='restore'&&items.every(item=>item.kind==='document');
  let completed=0,failed=false,refreshFailed=false,operationError='';
  try{
    for(const {key,item,kind:itemKind,scope:itemScope} of items){
      if(!current())return;
      if(action==='trash'){
        if(await requestDocumentTrash(item.id)!=='confirmed')throw Error('document_trash_unconfirmed');
        if(!current())return;
        batch.trashed.add(Number(item.id));
        removeTrashedDocument(item.id);
      }else{
        const out=action==='restore'?await requestTrashRestore(item,itemKind,itemScope):itemKind==='knowledge'?
          await RunTeamsSourcePipelines.request('knowledge-trash',{id:item.id,action:'delete'}):
          await api(trashActionPath(itemKind,item.id,'delete',itemScope),'POST',
            item.document_count?{acknowledged_documents:Number(item.document_count)}:{});
        if(out?.error)throw Error(out.error);
        const confirmed=out?.ok===true||action==='restore'&&(out?.trashed===false||out?.status==='committed');
        if(!confirmed||out.requires_confirmation)throw Error('trash_action_unconfirmed');
        if(!current())return;
        batch.processedTrash.set(key,item.trashed_at);
        const source=trashSources().device;
        if(source){
          pruneProcessedTrash(source,batch);
          S.trashItems=source.items;
        }
        if(action==='restore'&&itemKind==='document')RunTeamsAssetOverview.invalidateDeliveries();
      }
      completed++;
      if(listSelection.scope===scope)listSelection.keys.delete(key);
      if(action==='trash'&&S.surface==='docs'&&!S.docReader)docsRenderList();
      if(kind==='trash'&&S.surface==='trash')render();
    }
  }catch(error){
    failed=true;
    if(kind==='trash'&&(RunTeamsLocale.errorKey(error.message)||items.length===1&&items[0].kind==='knowledge'))operationError=error.message;
  }
  finally{
    try{
      if(current()){
        if(kind==='trash'){
          await refreshTrashAfterMutation({documentsOnly,employeesChanged:action==='restore'&&items.some(entry=>['employee','pipeline'].includes(entry.kind)),
            pipelinesChanged:action==='restore'&&items.some(entry=>entry.kind==='pipeline')});
        }
        else if(S.surface==='docs'&&!S.docReader){await refreshDocuments();refreshFailed=!!S.documentsError;}
      }
    }catch{refreshFailed=true;}
    if(listBatch===batch)listBatch=null;
    syncListSelection();
    if(current()&&(failed||kind==='docs'&&refreshFailed)){
      if(operationError)toast(operationError,'err');
      else toast(`已处理 ${completed} 项。请查看列表中的剩余项目。`,'err','listSelection.partial',{count:completed});
    }else if(current()&&kind==='trash'){
      const key=action==='restore'?(completed===1?'trash.restoredOne':'trash.restoredMany'):
        (completed===1?'trash.deletedOne':'trash.deletedMany');
      const message=action==='restore'?`已恢复 ${completed} 项。`:`已永久删除 ${completed} 项。`;
      toast(message,'ok',key,{count:completed});
    }else if(current()){
      toast(`已处理 ${completed} 项。`,'ok','listSelection.completed',{count:completed});
    }
  }
}
async function trashDocument(id){
  const doc=docsById(id);
  if(!doc||listBatch?.scope===listSelectionScope('docs'))return;
  const binding=documentsBinding();
  const status=await requestDocumentTrash(id);
  if(binding!==documentsBinding())return;
  if(status!=='confirmed')return documentTrashError(status);
  removeTrashedDocument(id);
  toast("已移到垃圾箱。30 天内可以恢复。","ok","documentList.trashed");
  await refreshDocuments();
}

let docsNextPageObserver=null,docsNextPageTarget=null;
function docsObserveNextPage(){
  const target=document.querySelector('.docs-page #docs_list [data-docs-next-page]');
  if(target===docsNextPageTarget)return;
  docsNextPageObserver?.disconnect();
  docsNextPageTarget=target;
  const scroll=target?.closest('.list-page-scroll');
  if(!scroll)return;
  docsNextPageObserver=new IntersectionObserver(entries=>{
    if(target!==docsNextPageTarget||!target.isConnected||!entries.some(entry=>entry.isIntersecting))return;
    docsNextPageObserver.disconnect();
    if(target.dataset.docsNextPage==='destination')void docsLoadMovePage();
    else void loadMoreDocuments();
  },{root:scroll});
  docsNextPageObserver.observe(target);
}
function docsPaginationMarkup(page,loading,error,retry,source='source'){
  if(loading)return RunTeamsStaticPages.documentSkeleton({header:false,count:2,labelKey:'documentList.loadingMore'});
  if(error)return `<div class="read-list-more">${RunTeamsLoadFailure.markup({variant:'local',title:'无法加载更多文档',titleKey:'documentList.moreFailed',labelKey:'employeeHistory.retry',busyLabelKey:'documentList.loadingMore',error,retry,key:'more-documents'})}</div>`;
  return page?.has_more?`<div class="docs-next-page" data-docs-next-page="${source}" aria-hidden="true"></div>`:'';
}
function docsTableMarkup(folders,items,move){
  const sortHeader=(field,key,copy,cell)=>{
    const direction=docsSortDirection(field,move);
    return `<button type="button" class="docs-cell docs-cell-${cell} docs-sort-btn" role="columnheader" aria-sort="${direction}" data-doc-sort="${field}" ${move?.busy?'disabled':`onclick="docsSortBy('${field}')"`}>
      <span data-app-i18n="documentList.${key}">${copy}</span>${docsSortMark(direction)}</button>`;
  };
  return `<div class="docs-table docs-table--selectable" role="table" aria-label="文档" data-app-i18n-aria-label="documentList.title">
    <div class="docs-thead" role="row">
      ${listPickMarkup('','',!!move)}
      ${sortHeader('name','name','标题','title')}
      <span class="docs-cell docs-cell-editor" role="columnheader" data-app-i18n="documentList.editor">最后编辑者</span>
      ${sortHeader('created_at','created','创建时间','time')}
    </div>${folders.map(folder=>docsFolderRowMarkup(folder,move)).join('')}${items.map(doc=>docsRowMarkup(doc,move)).join('')}</div>`;
}
function docsListedFolders(parent,query){
  const lower=query.toLowerCase();
  return docsFolders().filter(folder=>(folder.parent_id||'')===parent&&(!lower||folder.name.toLowerCase().includes(lower)));
}
function docsListMarkup(){
  const move=activeDocsMove();
  if(move)return docsMoveListMarkup(move);
  const readKey=documentsReadKey(),recoveryKey="documents:"+readKey;
  const sameRead=!S.documentSources||S.documentSources.key===readKey,confirmed=sameRead&&S.documentSources?.device?.loaded===true;
  const items=sameRead?docsSortedVisible():[],query=String(S.docsQuery||"").trim();
  const folderRows=docsListedFolders(S.docsFolder||'',query);
  const body=html=>`<div class="docs-body" id="docs_list">${docsBreadcrumbMarkup()}${html}</div>`;
  if(sameRead&&S.documentSources&&!documentsLocalAvailable()){
    return body(RunTeamsEmptyStates.markup('documents',{title:'本机文档暂不可用',titleKey:'documentList.localUnavailable'}));
  }
  const recovery=!confirmed&&(RunTeamsLoadFailure.pending(recoveryKey)||(S.documentsError?RunTeamsLoadFailure.markup({
    variant:'page',title:query?'无法搜索文档':'无法加载文档',
    titleKey:query?'documentList.searchFailed':'documentList.failure',
    labelKey:'employeeHistory.retry',busyLabelKey:'documentList.loading',
    error:S.documentsError,retry:'retryDocumentList()',key:recoveryKey,focusFallback:'#docs_search'
  }):''));
  if(S.documentsLoading&&!items.length&&!confirmed)return body(recovery||RunTeamsStaticPages.documentSkeleton());
  if(sameRead&&S.documentSources?.device?.folderMissing)
    return body(RunTeamsEmptyStates.markup('documents',{titleKey:'documentList.folderMissing'}));
  if(!items.length&&!folderRows.length){
    if(recovery)return body(recovery);
    const titleKey=query?'documentList.noMatches':S.docsFolder?'documentList.folderEmpty':'documentList.empty';
    return body(RunTeamsEmptyStates.markup(query?'documentsSearch':'documents',{titleKey}));
  }
  const pagination=S.documentsError||S.documentsLoading?'':docsPaginationMarkup(S.documentsPage,S.documentsAppendLoading,S.documentsAppendError,'loadMoreDocuments()');
  return body(docsTableMarkup(folderRows,items)+(recovery||'')+pagination);
}
function docsReadStatusMarkup(){
  const key=documentsReadKey();
  if(activeDocsMove()?.destination||S.documentSources?.key!==key||S.documentSources?.device?.loaded!==true)return '';
  return RunTeamsLoadFailure.sectionStatus({
    loading:S.documentsLoading,loadingKey:'documentList.updating',loadingLabel:'正在更新文档列表',
    title:S.documentsError?'无法更新文档列表':'',titleKey:'documentList.refreshFailed',
    key:'documents:'+key,retry:'retryDocumentList()',focusFallback:'#docs_search',
  });
}
function docsCreateActions(){
  const actions=[];
  if(!RunTeamsHost.session.workspace(S))actions.push(RunTeamsRichDocuments.createMenuItem(activeDocsMove()?.folder));
  if(documentsLocalAvailable())actions.push({label:'新建文件夹',labelKey:'documentList.newFolder',icon:'folder',fn:()=>docsFolderName()});
  return actions;
}
function docsOpenMoreMenu(event){
  const button=event.currentTarget;
  openMenu(button,docsCreateActions(),{variant:'compactSelect',keyboardReturn:()=>button});
}
function docsMain(){
  const move=activeDocsMove(),actions=docsCreateActions();
  const header=RunTeamsStaticPages.documentHeader(move?move.query:S.docsQuery||'',{more:!!actions.length,disabled:!!move?.busy,readStatus:docsReadStatusMarkup()});
  return `<main class="environment-page docs-page list-page list-page--fixed-header" data-list-selection="docs"${move?' data-docs-moving':''}><div class="environment-content docs-content list-page-content">${header}<div class="list-page-scroll">${docsListMarkup()}</div>${move?docsMoveToolbar(move):listSelectionToolbar()}</div></main>`;
}
async function docsOpenRun(workflowId){return openCoreWorkflow(Number(workflowId));}

/* 阅读器：全屏读一份文档。文档名、血缘面包屑、目录和正文，外加导出兜底。 */

/* Document reader: opening, preview, saving, leaving and the outline. Tables and revisions have their own files. */
function docFromArtifact(artifact,context={}){
  const meta=artifact?.meta_json||{};
  const path=String(meta.path||artifact?.name||""),suffix=path.toLowerCase().slice(path.lastIndexOf("."));
  const contentModel=String(meta.content_model||
    (DOC_MARKDOWN_SUFFIXES.includes(suffix)?"markdown":DOC_TABLE_SUFFIXES.includes(suffix)?"table":""));
  return {id:Number(artifact?.id),name:String(artifact?.name||""),path,
    size:Number(meta.size)||0,created_at:artifact?.created_at||"",
    content_model:contentModel,editable:["markdown","table","rich-document"].includes(contentModel),
    task_title:context.task_title||"",pipeline_name:context.pipeline_name||"",
    position_name:context.position_name||"",employee_name:context.employee_name||"",
    pipeline_id:Number(context.pipeline_id)||0,workflow_id:Number(context.workflow_id)||0,
    source:String(meta.source||context.source||"employee"),
    document_key:String(meta.document_key||context.document_key||""),
    data_view:meta.data_view||context.data_view||null};
}
function documentReaderUsesDevice(id,doc){
  if(S.localLibrary||doc?.storage_scope==='device')return true;
  const path='/api/core/documents/'+id;
  return deviceWorkPath(path)!==path;
}
async function readDocumentReaderDetail(id,{historical=false,doc}={}){
  const device=documentReaderUsesDevice(id,doc);
  const path=`/api/${device?'device/work':'core'}/documents/${id}${historical?'?historical=1':''}`;
  let detail;
  if(device)detail=await api(path,undefined,undefined,{readCurrent:true,errorStatus:true});
  else{
    const response=await fetch(path,{cache:'no-store'});
    if(!response.ok)throw Object.assign(Error('文档内容没有取到'),{status:response.status});
    detail=await response.json();
  }
  if(!detail||detail.error)throw Object.assign(Error(detail?.error||'文档内容没有取到'),{status:detail?.status});
  return detail;
}
async function openDocumentReaderById(id,options={}){
  const numericId=RunTeamsRoutes.documentRootId(id);
  if(!Number.isInteger(numericId)||numericId<=0)return false;
  const revisionId=options.revisionId||0;
  const taskReturn=options.returnToPipelineTask&&S.sel?.type==="source-pipeline"&&S.sel.id==="work"?
    {workspaceKey:workspaceCurrentKey(),workflowId:Number(S.sel.workflowId),url:location.pathname+location.search+location.hash}:null;
  const sequence=++_documentResolveSequence,sourceRoute=location.href;
  const requestCurrent=()=>sequence===_documentResolveSequence&&(!options.isCurrent||options.isCurrent());
  if(S.docReader&&!await flushDocument())return false;
  if(!requestCurrent()||location.href!==sourceRoute)return false;
  if(options.route!==false)workspaceCaptureCurrent();

  teardownDocumentReader();
  leaveConversationModeForPage();
  if(options.route!==false)setAppUrl(routeWithRailState(documentInternalLinkHref(numericId,options.anchor||"",revisionId),currentRailRouteValue()),options.replace===true);
  openDocs({route:false,keepReader:true,loadList:false});
  // Resolve metadata behind the document skeleton. Background renders must never
  // observe the directory with an empty list during a document deep link.
  const token=beginPageTransition("正在打开文档");
  const current=()=>requestCurrent()&&pageTransitionCurrent(token);
  try{
    let detail=options.detail||null;
    let doc=detail||(revisionId?null:docsById(numericId));
    if(!doc){
      detail=await readDocumentReaderDetail(revisionId||numericId,{historical:!!revisionId});
      if(revisionId&&(Number(detail.id)!==revisionId||Number(detail.document_root_id)!==numericId))throw new Error("文档版本不存在或已移到垃圾箱");
      if(revisionId)detail={...detail,editable:false,viewing_revision:detail.revision};
      doc=detail;
    }
    if(!current())return false;
    if(!revisionId&&Number(doc.id)!==numericId&&doc.storage_scope!=='device')setAppUrl(routeWithRailState(documentInternalLinkHref(doc.id,options.anchor||""),currentRailRouteValue()),true);
    S.docVersionsOpen=false;
    const target=taskReturn?{...doc,work_return_url:taskReturn.url}:doc;
    return await openDocumentReader(target,{preserveStack:options.preserveStack===true,route:false,anchor:options.anchor||"",workspaceDocumentId:numericId,revisionId,detail,flushed:true,isCurrent:current,taskReturn});
  }catch(error){
    if(current())failPageTransition(token,error);
    return false;
  }
}   // 从列表进来的是"换一份文档"，历史版本回到收起
async function openDocumentReader(doc,options={}){
  if(!doc)return false;
  if(!options.flushed&&!await flushDocument())return false;
  if(options.isCurrent&&!options.isCurrent())return false;
  const openSequence=++_documentOpenSequence;
  if(options.route!==false)workspaceCaptureCurrent();

  leaveConversationModeForPage();
  if(!options.preserveStack)S.docReaderStack=[];
  // 先把页面切到文档区再挂阅读器：render() 见到「不在文档页却有阅读器」会主动收尾
  // loadList:false enters the surface synchronously; do not yield between the
  // surface change and installing its reader state.
  if(S.surface!=="docs")openDocs({route:false,folder:'',keepReader:true,loadList:false});
  if(options.route!==false)setAppUrl(routeWithRailState(documentInternalLinkHref(doc.id,options.anchor||""),currentRailRouteValue()),options.replace===true);
  // 切换文档前先卸载编辑器，避免增量渲染误把旧的原生编辑器 iframe 复用给新文档。
  if(S.docReader&&Number(S.docReader.doc?.id)!==Number(doc.id))teardownDocumentReader();
  releaseDocumentImage(S.docReader);
  S.pageTransition=null;
  S.docReader={doc,workspaceDocumentId:Number(options.workspaceDocumentId)||Number(doc.document_root_id)||Number(doc.id),revisionId:options.revisionId||0,text:"",revisions:options.revisions||[],revisionsLoaded:!!options.revisionsLoaded,editing:doc.task_input?false:docEditable(doc)&&doc.is_current_revision!==false,status:"loading",saveStatus:"saved",saveError:"",anchor:String(options.anchor||""),taskReturn:options.taskReturn};
  render();
  S.docReader.readPending=loadDocumentReader(doc,openSequence,options.detail);
  return true;
}
function documentPreviewFilename(doc){
  return doc.name||String(doc.path||"").split(/[/\\]/).pop()||"";
}
function documentTitleParts(){
  const state=S.docReader;
  const fallback={...documentDisplayTitle(state?.doc),body:state?.text||""};
  if(!state||state.status!=="ready")return fallback;
  // 只有 Markdown 自身拥有标题语义；其它格式保留原始内容并按自己的模型预览。
  if(docKind(state.doc)!=="markdown")return fallback;
  const markdown=String(state.text||"");
  const match=markdown.match(/^\s*#\s+(.+?)\s*(?:\n|$)/);
  if(!match)return {...fallback,body:markdown};
  return {title:match[1],body:markdown.slice(match[0].length)};
}
function pdfPreviewMarkup(url,name){
  return `<section class="pdf-preview" data-pdf-preview data-pdf-url="${esc(url)}" role="group" aria-label="${esc(name||'PDF 预览')}"${name?'':' data-app-i18n-aria-label="workRecordDetail.pdfPreview"'}>
    <div class="pdf-preview-controls" hidden>
      <button type="button" class="btn" data-pdf-step="-1" data-app-i18n="pdfPreview.previous">上一页</button>
      <span class="pdf-preview-page" role="status" tabindex="-1"></span>
      <button type="button" class="btn" data-pdf-step="1" data-app-i18n="pdfPreview.next">下一页</button>
    </div>
    <p data-pdf-status role="status" data-app-i18n="pdfPreview.loading">正在读取 PDF</p>
    <button type="button" class="btn" data-pdf-retry hidden data-app-i18n="employeeHistory.retry">重试</button>
    <img data-pdf-page hidden alt="">
  </section>`;
}
function mountPdfPreview(host,current=()=>host.isConnected,startPage=1,didLoad,onMissing){
  if(!host||host.dataset.pdfMounted)return;
  host.dataset.pdfMounted='true';
  const controls=host.querySelector('.pdf-preview-controls'),label=host.querySelector('.pdf-preview-page');
  const status=host.querySelector('[data-pdf-status]'),retry=host.querySelector('[data-pdf-retry]');
  const image=host.querySelector('[data-pdf-page]'),steps=[...host.querySelectorAll('[data-pdf-step]')];
  let page=1,count=0,busy=false,requested=1;
  function show(key,role){
    status.dataset.appI18n='pdfPreview.'+key;
    status.setAttribute('role',role);
    status.hidden=false;
    RunTeamsLocale.apply(status);
  }
  async function load(number){
    if(busy)return;
    requested=number;
    const retryFocused=document.activeElement===retry;
    busy=true;
    host.setAttribute('aria-busy','true');
    if(!retryFocused)retry.hidden=true;
    retry.setAttribute('aria-disabled','true');
    steps.forEach(button=>button.setAttribute('aria-disabled','true'));
    show(count?'pageLoading':'loading','status');
    try{
      const url=new URL(host.dataset.pdfUrl,location.origin);
      if(url.origin!==location.origin)throw Error('unavailable');
      url.searchParams.set('pdf_page',String(number));
      const value=await api(url.pathname+url.search,'GET',undefined,{errorStatus:true});
      if(!current())return;
      if(value?.error)throw Object.assign(Error(value.error),{status:value.status});
      if(value?.page!==number||!Number.isSafeInteger(value.count)||value.count<number||
         typeof value.png!=='string'||!value.png.startsWith('iVBORw0KGgo')||typeof value.text!=='string')throw Error('unavailable');
      page=number;count=value.count;didLoad?.(page);
      image.src='data:image/png;base64,'+value.png;
      if(value.text){
        image.alt=value.text;
        image.removeAttribute('data-app-i18n-alt');
      }else{
        image.dataset.appI18nAlt='pdfPreview.page';
        image.dataset.appI18nVars=JSON.stringify({page,count});
      }
      image.hidden=false;
      label.dataset.appI18n='pdfPreview.page';
      label.dataset.appI18nVars=JSON.stringify({page,count});
      controls.hidden=false;
      status.hidden=true;
      if(retryFocused&&document.activeElement===retry)label.focus({preventScroll:true});
      retry.hidden=true;
      RunTeamsLocale.apply(host);
    }catch(error){
      if(!current())return;
      if(onMissing&&error.status===404){onMissing();return;}
      const reason=error.status===413?'tooLarge':error.message;
      const known=['password','tooLarge'].includes(reason);
      show(known?reason:'failed','alert');
      retry.hidden=known;
    }finally{
      busy=false;
      if(current()){
        host.setAttribute('aria-busy','false');
        retry.removeAttribute('aria-disabled');
        steps[0].setAttribute('aria-disabled',String(page<=1));
        steps[1].setAttribute('aria-disabled',String(page>=count));
      }
    }
  }
  steps.forEach(button=>button.addEventListener('click',()=>{
    if(button.getAttribute('aria-disabled')!=='true')void load(page+Number(button.dataset.pdfStep));
  }));
  retry.addEventListener('click',()=>void load(requested));
  void load(startPage);
}
function mountDocumentPdf(){
  const state=S.docReader,host=document.querySelector('#doc_reader_content [data-pdf-preview]');
  if(!host||docKind(state?.doc)!=='pdf')return;
  host._pdfReader=state;
  mountPdfPreview(host,()=>host.isConnected&&S.docReader===state,state.pdfPage||1,page=>{state.pdfPage=page;});
}
function releaseDocumentImage(state){
  if(state?.imageUrl){URL.revokeObjectURL(state.imageUrl);state.imageUrl='';}
}
function documentMediaReadFailed(id){
  const state=S.docReader;
  if(Number(state?.doc?.id)!==Number(id))return;
  releaseDocumentImage(state);
  state.status='error';render();
}
function documentReaderContentMarkup(){
  const state=S.docReader;
  if(!state)return "";
  const doc=state.doc,kind=docKind(doc),url=docContentUrl(doc);
  const isFile=!!(doc.task_input||doc.work_artifact);
  if(state.status==="error")return RunTeamsLoadFailure.markup({variant:'modal',title:isFile?'无法读取文件':'无法打开文档',titleKey:isFile?'workRecordDetail.fileFailed':'documentReader.openFailed',label:'重试',labelKey:'employeeHistory.retry',busyLabelKey:isFile?'workRecordDetail.loading':'documentReader.opening',focusFallback:isFile?'.doc-reader-back':'',retry:'retryOpenDocument()'});
  if((kind==="image"||kind==="html")&&state.status!=="ready")return documentReaderSkeletonMarkup(false,isFile);
  if(kind==="image")return `<div class="doc-reader-media ${S.docImageActual?"actual":"fit"}" id="doc_reader_media"><div class="doc-reader-media-bar" role="group" aria-label="图像缩放" data-app-i18n-aria-label="documentReader.imageScale"><button type="button" class="${S.docImageActual?"":"on"}" data-image-scale="fit" aria-pressed="${!S.docImageActual}" onclick="setDocumentImageScale(false)" data-app-i18n="documentReader.fit">适应窗口</button><button type="button" class="${S.docImageActual?"on":""}" data-image-scale="actual" aria-pressed="${!!S.docImageActual}" onclick="setDocumentImageScale(true)" data-app-i18n="documentReader.actual">原始大小</button></div><div class="doc-reader-media-stage"><img src="${esc(state.imageUrl||url)}" alt="${esc(doc.name||'图片预览')}"${doc.name?'':' data-app-i18n-alt="workRecordDetail.imagePreview"'} onerror="documentMediaReadFailed(${Number(doc.id)})"></div></div>`;
  if(kind==="pdf")return pdfPreviewMarkup(url,documentPreviewFilename(doc));
  if(kind==="html")return `<div class="doc-reader-frame"><iframe ${state.htmlPreview===undefined?`src="${esc(url)}"`:`srcdoc="${esc(state.htmlPreview)}"`} title="${esc(doc.name||'网页预览')}"${doc.name?'':` data-app-i18n-title="documentReader.webPreview"`} onerror="documentMediaReadFailed(${Number(doc.id)})" sandbox></iframe></div>`;
  if(kind==="binary")return `<div class="doc-reader-empty">${ICON("info")}<b data-app-i18n="documentReader.unsupported">此格式暂不支持预览</b>${isFile?'<span data-app-i18n="documentReader.downloadToOpen">下载后，用其他应用打开这个文件。</span>':'<span data-app-i18n="documentReader.unsupportedHint">从「文档设置」导出文件，再用其他应用打开。</span>'}</div>`;

  if(state.status!=="ready")return RunTeamsLoadFailure.pending('retryOpenDocument()')||documentReaderSkeletonMarkup(!isFile&&kind==="markdown",isFile);
  const liveView=documentDataViewMarkup(doc);
  if(kind==="json")return `${documentJsonMarkup(state.text,`document-${Number(doc.id)||"input"}`)}${liveView}`;
  if(kind==="table")return `${state.editing?documentTableEditorMarkup(state):documentTableMarkup(state.text,docSuffix(doc)===".tsv"?"\t":",")}${liveView}`;
  if(kind==="text")return state.text?`<pre class="doc-reader-code">${esc(state.text)}</pre>${liveView}`:`<p class="doc-reader-empty" data-app-i18n="workRecordDetail.emptyFile">文件没有内容。</p>${liveView}`;
  // Current prose uses the shared rich editor; attachments and history use read-only previews.
  if(state.editing&&!doc.task_input&&kind==="markdown")return RunTeamsLoadFailure.markup({variant:'modal',title:'无法打开编辑器。已保存的内容仍在。',titleKey:'documentReader.editorLoadFailed',labelKey:'employeeHistory.retry',busyLabelKey:'documentReader.opening',retry:'retryOpenDocument()'});
  return `<div class="doc-reader-prose">${renderMarkdown(documentTitleParts().body)}</div>${liveView}`;
}
function documentDataViewMarkup(doc){
  const view=doc?.data_view;
  if(!view)return "";
  return `<section class="doc-data-view"><div class="doc-data-view-head"><div><b data-app-i18n="workRecordDetail.relatedResult">关联结果</b><span data-app-i18n="documentReader.relatedResultDescription">查看工作状态和可执行的后续操作。</span></div><button type="button" class="btn" data-app-i18n="documentReader.viewResult" onclick="openRelatedResult(${Number(doc.workflow_id)||0})">查看结果</button></div></section>`;
}
function documentReaderAssignStaticAnchors(){
  const prose=document.querySelector(".doc-reader-content .doc-reader-prose");
  if(!prose)return;
  [...prose.children].forEach((node,index)=>{
    node.dataset.runteamsAnchor=`block-${index}`;
    [...node.querySelectorAll?.(":scope > ol > li, :scope > ul > li")||[]].forEach((item,itemIndex)=>{
      const target=item.querySelector?.(":scope > p, :scope > h1, :scope > h2, :scope > h3, :scope > pre")||item;
      target.dataset.runteamsAnchor=`block-${index}-${itemIndex}`;
    });
  });
}
async function refreshDocumentReaderSource(state){
  if(state?.doc?.storage_scope==='device'){
    return;
  }
  return refreshDocuments();
}
function captureDocumentReaderFocus(root){
  const field=document.activeElement;
  if(!root?.contains(field))return null;
  if(field.matches('.doc-table-cell')){
    const {row,col}=field.dataset;
    return {selector:`.doc-table-cell[data-row="${row}"][data-col="${col}"]`,
      selection:[field.selectionStart,field.selectionEnd,field.selectionDirection]};
  }
  return field.matches('.doc-reader-more')?{selector:'.doc-reader-more'}:null;
}
function restoreDocumentReaderFocus(root,{selector,selection}){
  const field=root?.querySelector(selector);
  if(!field)return;
  field.focus({preventScroll:true});
  if(selection)field.setSelectionRange(...selection);
}
function documentReaderSyncSaveUI(){
  const host=document.getElementById("doc_reader_actions");
  // Autosave does not change the visible header; keep an open gear menu anchored.
  if(host&&S.docReader&&!host.querySelector(".doc-reader-more"))
    host.innerHTML=documentReaderActionsMarkup(S.docReader.doc);
  const status=document.querySelector("[data-table-save-status]");
  if(!status)return;
  const [key,copy]=documentTableSaveCopy(S.docReader);
  status.dataset.appI18n=key;status.textContent=copy;RunTeamsLocale.apply(status);
}
function retryDocumentTableSave(){
  if(!S.docReader?.editing)return;
  saveDocumentTableEdit();
}
/* 阅读器占满主内容区：顶栏只放导航与动作，文档标题在正文区顶部，像一份正经文档。 */
function documentReaderMain(){
  const state=S.docReader;
  if(!state)return docsMain();
  if(state.status==='ready'&&RunTeamsRichDocuments.supported(state.doc))return RunTeamsRichDocuments.main(state);
  const doc=state.doc,parts=documentTitleParts();
  const outlineClass=S.docOutlineCollapsed?" is-outline-collapsed":"";
  return `<main class="environment-page doc-reader-page"><header class="doc-reader-bar"${state.doc.task_input?"":' oncontextmenu="documentReaderMoreMenu(event)"'}>${documentReaderBackMarkup(doc)}<div class="doc-reader-bar-copy"><span class="doc-reader-bar-title" id="doc_bar_title"${documentReaderTitleAttributes(parts)}>${esc(parts.title)}</span></div><div class="doc-reader-actions" id="doc_reader_actions">${documentReaderActionsMarkup(doc)}</div></header><div class="doc-reader-layout${outlineClass}"><div class="doc-reader-column"><div class="doc-paper"><div id="doc_reader_stale">${documentReaderStaleMarkup()}</div><div class="doc-paper-head" id="doc_paper_head">${documentPaperHeadMarkup()}</div><article class="doc-reader-content" id="doc_reader_content">${documentReaderContentMarkup()}</article></div></div><div class="doc-reader-versions-slot ${S.docVersionsOpen?"":"is-hidden"}" id="doc_reader_versions_slot"><nav class="doc-reader-versions" id="doc_reader_versions" aria-label="历史版本" data-app-i18n-aria-label="employeeHistory.title">${documentReaderVersionsMarkup()}</nav></div></div></main>`;
}
async function toggleRichDocumentVersions(){
  setDocumentVersionsOpen(!S.docVersionsOpen);
  if(S.docVersionsOpen&&S.docReader)await loadDocumentRevisions(S.docReader.doc);
  else documentReaderSyncRevisionUI();
}
async function retryOpenDocument(){
  const state=S.docReader,doc=state?.doc;if(!doc)return;
  const preview=doc.task_input||doc.work_artifact;
  const focused=preview&&document.activeElement?.matches?.('[data-read-retry]');
  const next={...doc};
  if(!await openDocumentReader(next,preview?{route:false,preserveStack:true,workspaceDocumentId:state.workspaceDocumentId,anchor:state.anchor}:{}))return;
  const reader=S.docReader;
  if(!reader||(preview?reader.doc!==next:Number(reader.doc.id)!==Number(doc.id)))return;
  await reader.readPending;
  if(focused&&S.docReader===reader&&reader.status==='ready'&&document.activeElement===document.body){
    document.querySelector('.doc-reader-back')?.focus({preventScroll:true});
  }
}
let _documentNavigationReplay="",_documentNavigationPending=null;
async function flushDocument(options={}){
  const state=S.docReader;
  if(state?.richToken)return RunTeamsRichDocuments.flush(state);
  if(state?.doc?.storage_scope==='device'&&state.editing&&docKind(state.doc)==='table'){
    clearTimeout(_documentTableAutosaveTimer);_documentTableAutosaveTimer=null;
    await saveDocumentTableEdit();
    while(_documentTableSaveInFlight)await _documentTableSaveInFlight;
    return S.docReader===state&&state.saveStatus!=="error";
  }
  return true;
}
function documentLeaveDialog(saving,onKeep,onLeave){
  const editor=document.activeElement?.closest('.doc-table-editor');
  const field=editor?.contains(document.activeElement)?document.activeElement:null;
  const [titleKey,title,bodyKey,body]=saving?
    ["documentReader.leavingSaving","正在保存文档","documentReader.leavingSavingBody","保存成功后将自动继续。现在离开可能会丢失未保存的更改。"]:
    ["documentReader.leavingUnconfirmed","未能确认保存","documentReader.leavingUnconfirmedBody","现在离开可能会丢失未保存的更改。"];
  const dialog=openDialog({className:"modal-confirm",title,titleKey,showClose:false,closeOnScrim:false,
    attrs:`role="dialog" aria-modal="true" aria-label="${title}" data-app-i18n-aria-label="${titleKey}"`,
    body:`<div class="modal-copy" data-app-i18n="${bodyKey}">${body}</div>`,
    footer:'<div class="grow"></div><button type="button" class="btn" data-document-keep data-app-i18n="documentReader.keepEditing">继续编辑</button><button type="button" class="btn danger" data-document-leave data-app-i18n="documentReader.leaveAnyway">仍然离开</button>'});
  const keep=dialog.querySelector("[data-document-keep]"),leave=dialog.querySelector("[data-document-leave]");
  keep.onclick=()=>{
    onKeep();
    (field?.isConnected?field:(document.querySelector("#rich_document_frame, .doc-table-cell")||document.querySelector(".doc-reader-back")))?.focus({preventScroll:true});
  };
  leave.onclick=onLeave;
  dialog.addEventListener("keydown",event=>{
    if(event.isComposing)return;
    if(event.key==="Escape"){
      event.preventDefault();event.stopPropagation();keep.click();
    }else if(event.key==="Tab"&&(event.shiftKey?document.activeElement===keep:document.activeElement===leave)){
      event.preventDefault();(event.shiftKey?leave:keep).focus();
    }
  });
  keep.focus({preventScroll:true});
  return dialog;
}
function documentNavigationNeedsSave(){
  const reader=S.docReader;
  return !_documentNavigationReplay&&(reader?.tableDirty||reader?.richDirty&&["saving","error"].includes(reader.saveStatus));
}
async function saveBeforeDocumentNavigation(navigate,available=()=>true){
  if(_documentNavigationPending===S.docReader)return;
  const state=S.docReader;_documentNavigationPending=state;
  let canceled=false,discarded=false,waitingDialog=null;
  const current=()=>S.docReader===state&&available();
  const proceed=decision=>{
    if(!current())return;
    _documentNavigationReplay=decision;
    try{navigate();}finally{_documentNavigationReplay="";}
  };
  const notice=state.saveStatus==="saving"?setTimeout(()=>{
    if(!current())return;
    waitingDialog=documentLeaveDialog(true,()=>{canceled=true;closeModal();},()=>{
      discarded=true;closeModal();proceed("discard");
    });
  },300):null;
  try{
    const saved=await flushDocument({quiet:true});
    if(canceled||discarded||S.docReader!==state)return;
    if(waitingDialog&&document.getElementById("modalHost")===waitingDialog)closeModal();
    if(saved)proceed("saved");
    else if(current())documentLeaveDialog(false,closeModal,()=>{closeModal();proceed("discard");});
  }finally{clearTimeout(notice);if(_documentNavigationPending===state)_documentNavigationPending=null;}
}
function saveBeforeHistoryNavigation(navigate,available){
  return saveBeforeDocumentNavigation(()=>{
    if(_documentNavigationReplay==="discard"){
      _workspaceStateByKey.delete(S.activeWorkspaceKey);
      teardownDocumentReader(true);
    }
    navigate();
  },available);
}
function downloadCurrentTaskInput(){const doc=S.docReader?.doc;if(doc?.task_input)downloadCoreTaskInput(Number(doc.workflow_id)||0,doc.task_input_item||{});}
function documentReaderActionsMarkup(doc){
  if(doc?.task_input||doc?.work_artifact){
    const key=doc.task_input?'downloadAttachment':'downloadDelivery';
    const action=doc.task_input?'downloadCurrentTaskInput()':'downloadCoreArtifact(S.docReader.doc)';
    const fallback=doc.task_input?'下载附件':'下载交付文件';
    const name=documentPreviewFilename(doc);
    const filename=name?` data-app-i18n-vars="${esc(JSON.stringify({name}))}"`:'';
    return `<button type="button" data-transfer-download class="doc-reader-download" title="${fallback}" aria-label="${fallback}" data-app-i18n-aria-label="documentReader.${key}${filename?'Named':''}" data-app-i18n-title="documentReader.${key}${filename?'Named':''}"${filename} onclick="${action}">${ICON("download")}<span data-app-i18n="documentReader.download">下载</span></button>`;
  }
  return `<button data-menu-trigger="quiet" type="button" class="doc-reader-more" title="文档设置" aria-label="文档设置" data-app-i18n-title="documentReader.settings" data-app-i18n-aria-label="documentReader.settings" aria-haspopup="menu" aria-expanded="false" onclick="documentReaderMoreMenu(event)">${ICON("settings")}</button>`;
}

async function trashDocumentFromReader(){
  const state=S.docReader;
  if(!state||!await flushDocument()||S.docReader!==state)return;
  const doc=state.doc;
  const binding=documentsBinding(),status=await requestDocumentTrash(doc.id);
  if(S.docReader!==state||binding!==documentsBinding())return;
  if(status!=='confirmed')return documentTrashError(status);
  S.docReaderStack=[];
  if(doc.storage_scope==='device'){
    await refreshDocumentReaderSource(state);
    await closeDocumentReader();
  }else{
    closeDocumentReader();
    await refreshDocuments();
    if(S.surface==="docs")docsRenderList();
  }
  toast("已移到垃圾箱。30 天内可以恢复。","ok","documentList.trashed");
}
async function closeDocumentReader(){
  const state=S.docReader;
  if(!state||state.returningToList)return;
  state.returningToList=true;
  try{
    const saved=await flushDocument();
    if(S.docReader!==state)return;
    if(!saved){
      documentLeaveDialog(false,closeModal,()=>{
        closeModal();
        if(S.docReader===state)return leaveReader(true);
      });
      return;
    }
    await leaveReader(false);
  }finally{
    state.returningToList=false;
  }
  async function leaveReader(discard){
    ++_documentResolveSequence;++_documentOpenSequence;
    S.docReaderOrigin=null;
    S.docReaderStack=[];
    if(state.doc.work_return_url||state.doc.task_input_return_url){
      const origin=state.doc.work_return_url||state.doc.task_input_return_url;teardownDocumentReader(discard);
      setAppUrl(origin,true);await applyAppRoute({taskReturn:state.taskReturn});
      if(Number(state.doc.work_return_employee_id)>0&&state.doc.work_return_employee_scope===`${workspaceAccountCacheToken()}:${_workspaceBusinessGeneration}`)
        await openContextResults({employee_id:Number(state.doc.work_return_employee_id)});
      return;
    }
    setAppUrl(routeWithRailState(docsFolderRoute(),currentRailRouteValue()),true);
    teardownDocumentReader(discard);
    await openDocs({route:false});
  }
}
/* 只做收尾、不重绘：render() 自己发现已经切走了页面时也要调它 */
function teardownDocumentReader(discard=false){
  if(!S.docReader)return;
  if(discard){
    clearTimeout(_documentTableAutosaveTimer);
    _documentTableAutosaveTimer=null;
  }else flushDocumentTableAutosave();
  if(S.docReader.imageUrl)releaseDocumentImage(S.docReader);
  S.docReader=null;
}
async function documentReaderOpenRun(){
  const doc=S.docReader?.doc;if(!doc)return;
  await closeDocumentReader();
  if(S.docReader)return;
  if(doc.storage_scope==='device')return workItemOpenTask(Number(doc.workflow_id));
  await docsOpenRun(doc.workflow_id);
}
async function loadDocumentFilePreview(state,openSequence,kind,media){
  const doc=state.doc;
  const scoped=documentReaderUsesDevice(Number(doc.id),doc);
  const contentUrl=docContentUrl(doc);
  const scope=documentsBinding();
  const current=()=>S.docReader===state&&openSequence===_documentOpenSequence&&scope===documentsBinding();
  const readContent=()=>{
    if(!scoped)return fetch(contentUrl,{cache:"no-store"});
    const url=new URL(contentUrl,location.origin);
    if(url.origin!==location.origin)throw Error("Invalid document content origin");
    return fetch(url,{headers:RunTeamsHost.session.headers(S),cache:"no-store",redirect:"error"});
  };
  if(media){
    try{
      const response=await readContent();
      if(!response.ok)throw Error("Document content unavailable");
      const content=await (kind==="image"?response.blob():response.text());
      if(!current())return;
      if(kind==="image")state.imageUrl=URL.createObjectURL(content);
      else{
        // A srcdoc does not inherit the download response's restrictive CSP.
        state.htmlPreview=`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'">`+content;
      }
      state.status="ready";
    }catch{if(!current())return;state.status="error";}
    documentReaderRenderContent();
    return;
  }
  try{
    const response=doc.inline_content!=null?null:await readContent();
    if(response&&!response.ok)throw new Error("附件内容没有取到");
    const detail=response?await response.text():String(doc.inline_content||"");
    if(!current())return;
    S.docReader.text=detail;S.docReader.status="ready";S.docReader.error="";
  }catch(error){if(!current())return;state.status="error";state.error=error.message||"附件内容没有取到";}
  documentReaderRenderContent();
}
async function loadDocumentReader(doc,openSequence=_documentOpenSequence,preloaded=null){
  const state=S.docReader;
  if(!state||openSequence!==_documentOpenSequence)return;
  const kind=docKind(doc),media=kind==="image"||kind==="html";
  if(media&&documentReaderUsesDevice(Number(doc.id),doc))return loadDocumentFilePreview(state,openSequence,kind,true);
  if(media||kind==="pdf"||kind==="binary"){
    state.status="ready";documentReaderRenderContent();return;
  }
  if(doc.task_input||doc.work_artifact)return loadDocumentFilePreview(state,openSequence,kind,false);
  try{
    const detail=preloaded||await readDocumentReaderDetail(Number(doc.id),{doc,historical:!!state.revisionId||doc.is_current_revision===false});
    if(!S.docReader||openSequence!==_documentOpenSequence||Number(S.docReader.doc.id)!==Number(doc.id))return;
    S.docReader.doc={...S.docReader.doc,...detail};
    if(detail.storage_scope==='device')S.docReader.editing=docEditable(S.docReader.doc)&&S.docReader.doc.is_current_revision!==false;
    else if(detail.editable===false)S.docReader.editing=false;
    S.docReader.text=String(detail.content||"");S.docReader.status="ready";S.docReader.error="";
  }catch(error){
    if(!S.docReader||openSequence!==_documentOpenSequence||Number(S.docReader.doc.id)!==Number(doc.id))return;
    S.docReader.status="error";S.docReader.error=error.message||"请稍后重试";
  }
  // The rich reader fetches history when its drawer opens. Historical views also
  // need the latest revision to offer the return-to-current action.
  const rich=typeof RunTeamsRichDocuments!=="undefined"&&RunTeamsRichDocuments.supported(state.doc);
  if(state.status==="ready"&&(!rich||S.docVersionsOpen||state.revisionId||state.doc.is_current_revision===false))
    loadDocumentRevisions(state.doc,openSequence);
  // Metadata can select a read-only Markdown preview or an error instead of
  // the content surface. Mount it before updating its content.
  if(docKind(doc)==="markdown"||rich)render();
  documentReaderRenderContent();
}
/* 附件及历史预览只重画正文区，避免打断阅读位置。 */
function documentReaderRenderContent(){
  const head=document.getElementById("doc_paper_head");
  if(head)head.innerHTML=documentPaperHeadMarkup();   // 标题要等正文到位才能从首行解析出来
  const barTitle=document.getElementById("doc_bar_title");
  if(barTitle){
    const parts=documentTitleParts();
    barTitle.textContent=parts.title;
    if(parts.titleKey)barTitle.dataset.appI18n=parts.titleKey;
    else barTitle.removeAttribute("data-app-i18n");
    RunTeamsLocale.apply(barTitle);
  }
  const target=document.getElementById("doc_reader_content");
  if(target){
    const pdf=target.querySelector('[data-pdf-preview]');
    if(docKind(S.docReader?.doc)!=='pdf'||pdf?._pdfReader!==S.docReader)target.innerHTML=documentReaderContentMarkup();
    mountDocumentPdf();
  }
  const stale=document.getElementById("doc_reader_stale");
  if(stale)stale.innerHTML=documentReaderStaleMarkup();
  documentReaderOutline();
  documentReaderSyncRevisionUI();
  documentReaderAssignStaticAnchors();
  const anchor=S.docReader?.anchor;
  if(anchor)requestAnimationFrame(()=>documentReaderJumpAnchor(anchor));
}
function documentReaderOutline(){
  const outline=document.getElementById("doc_reader_outline"),content=document.getElementById("doc_reader_content");
  if(!outline||!content)return;
  const layout=document.querySelector(".doc-reader-layout");
  const headings=[...content.querySelectorAll("h1,h2,h3")].filter(item=>String(item.textContent||"").trim());   // 空标题在目录里只是一条空行，没有导航价值
  if(headings.length<2){outline.innerHTML="";outline.classList.remove("open");layout?.classList.toggle("is-outline-collapsed",!!S.docOutlineCollapsed);return;}
  outline.classList.add("open");
  const links=headings.map((heading,index)=>{
    if(!heading.id)heading.id=`doc-heading-${index}`;
    return `<button type="button" class="doc-outline-link level-${heading.tagName.toLowerCase()}" data-target="${heading.id}" onclick="documentReaderJump('${heading.id}')">${esc(heading.textContent||"")}</button>`;
  }).join("");
  const title=documentTitleParts().title,collapsed=!!S.docOutlineCollapsed;
  layout?.classList.toggle("is-outline-collapsed",collapsed);
  outline.classList.toggle("is-collapsed",collapsed);
  const label=collapsed?"展开目录":"收起目录";
  const toggle=`<div class="doc-outline-top"><button type="button" class="detail-panel-collapse" title="${label}" aria-label="${label}" aria-expanded="${!collapsed}" onclick="toggleDocumentOutline()">${ICON(collapsed?"panel-left-open":"panel-left-close")}</button></div>`;
  outline.innerHTML=`${toggle}<button type="button" class="doc-side-head" title="${esc(title)}" onclick="documentReaderJumpTop()">${esc(title)}</button>${links}`;
  bindDocumentOutlineSpy(headings);
}
/* 目录跟随阅读位置高亮：滚动时把当前章节标出来。 */
function bindDocumentOutlineSpy(headings){
  const page=documentReaderScroller();
  if(!page)return;
  const sync=()=>{
    const frame=page.getBoundingClientRect(),top=frame.top+72;
    // 还没滚到第一个小标题时 active 为空，亮的是文档标题那一行
    let active=null;
    headings.forEach(heading=>{if(heading.getBoundingClientRect().top<=top)active=heading;});
    if(page.scrollTop+page.clientHeight>=page.scrollHeight-4){
      // 已经滚到底：最后一节永远够不着顶栏那条线，改认屏幕里最靠下的那一节
      headings.forEach(heading=>{if(heading.getBoundingClientRect().top<frame.bottom)active=heading;});
    }
    document.querySelectorAll(".doc-outline-link").forEach(link=>
      link.classList.toggle("on",!!active&&link.dataset.target===active.id));
    document.querySelector(".doc-reader-outline .doc-side-head")?.classList.toggle("on",!active);
  };
  if(page._docOutlineSpy)page.removeEventListener("scroll",page._docOutlineSpy);
  page._docOutlineSpy=sync;
  page.addEventListener("scroll",sync,{passive:true});
  sync();
}
function setDocumentVersionsOpen(open){
  const slot=document.getElementById("doc_reader_versions_slot");
  const returnFocus=!open&&slot?.contains(document.activeElement);
  S.docVersionsOpen=open;
  try{localStorage.setItem(DOC_VERSIONS_KEY,open?"1":"0");}catch(error){}
  slot?.classList.toggle("is-hidden",!open);
  if(returnFocus)document.querySelector(".doc-reader-more")?.focus({preventScroll:true});
}
function toggleDocumentVersions(){
  setDocumentVersionsOpen(!S.docVersionsOpen);
  const reader=S.docReader;
  if(S.docVersionsOpen&&reader?.status==='ready'&&!reader.revisionsLoaded&&!reader.revisionsLoading&&!reader.revisionsError)void loadDocumentRevisions(reader.doc);
  else documentReaderSyncRevisionUI();
}
function toggleDocumentOutline(){
  S.docOutlineCollapsed=!S.docOutlineCollapsed;
  try{localStorage.setItem(DOC_OUTLINE_KEY,S.docOutlineCollapsed?"1":"0");}catch(error){}
  documentReaderOutline();
}
function setDocumentImageScale(actual){
  S.docImageActual=!!actual;
  try{localStorage.setItem(DOC_IMAGE_SCALE_KEY,actual?"actual":"fit");}catch(error){}
  const media=document.getElementById("doc_reader_media");
  if(!media)return;
  media.classList.toggle('actual',!!actual);media.classList.toggle('fit',!actual);
  for(const button of media.querySelectorAll('[data-image-scale]')){
    const selected=(button.dataset.imageScale==='actual')===!!actual;
    button.classList.toggle('on',selected);button.setAttribute('aria-pressed',String(selected));
  }
}
function documentReaderScroller(){return document.querySelector(".doc-reader-page");}
function documentReaderScrollTo(target,offset=12){
  const container=documentReaderScroller();
  if(!target||!container)return;
  const delta=target.getBoundingClientRect().top-container.getBoundingClientRect().top;
  const next=container.scrollTop+delta-offset;
  container.scrollTop=next<40?0:next;   // 不用 smooth：打包环境里它可能被忽略，跳转会失效
}
function documentReaderJumpTop(){
  const page=documentReaderScroller();
  if(!page)return;
  page.scrollTop=0;
  page._docOutlineSpy?.();
}
function documentReaderJump(id){
  documentReaderScrollTo(document.getElementById(id));
  documentReaderScroller()?._docOutlineSpy?.();   // 跳转是直接改 scrollTop，不一定触发 scroll 事件，高亮自己补一次
}
function documentReaderJumpAnchor(anchor){
  const value=String(anchor||"").replace(/^#/ ,"");
  if(!value)return;
  const escaped=window.CSS?.escape?CSS.escape(value):value.replace(/[^a-zA-Z0-9_-]/g,"\\$&");
  const target=document.querySelector(`[data-runteams-anchor="${escaped}"]`)||document.getElementById(value);
  if(target)documentReaderScrollTo(target,24);
}
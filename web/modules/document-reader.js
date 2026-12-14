/* Document reader: preview, table editing, saving, outline and revisions. */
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
/* CSV/TSV 表格编辑：停手 1.2 秒后写回。正文编辑与保存由原生内核负责。 */
let _documentTableAutosaveTimer=null;
function scheduleDocumentTableAutosave(){
  clearTimeout(_documentTableAutosaveTimer);
  _documentTableAutosaveTimer=setTimeout(()=>{_documentTableAutosaveTimer=null;saveDocumentTableEdit();},1200);
}
/* 离开表格前提交仍在防抖中的单元格修改。 */
function flushDocumentTableAutosave(){
  if(!_documentTableAutosaveTimer)return;
  clearTimeout(_documentTableAutosaveTimer);
  _documentTableAutosaveTimer=null;
  saveDocumentTableEdit();
}
async function saveDocumentTableEdit(){
  const state=S.docReader;
  if(!state?.tableDirty||!state.editing||docKind(state.doc)!=="table")return;
  if(_documentTableSaveInFlight){state.saveQueued=true;return;}
  const draft=documentTableDraft(state);
  const baseline=String(state.text||"");
  if(draft===baseline&&state.saveStatus!=="error"){
    state.tableDirty=false;
    state.saveStatus="saved";
    documentReaderSyncSaveUI();
    return;
  }
  state.saveStatus="saving";state.saveError="";documentReaderSyncSaveUI();
  const docId=Number(state.doc.id);
  const request=(async()=>{
    try{
      const result=await api(`/api/core/artifacts/${docId}/content`,"POST",{content:draft},{errorStatus:true});
      if(result?.error||!Number.isSafeInteger(result?.id)||result.id<=0)throw Object.assign(new Error(result?.error),{status:result?.status});
      if(S.docReader!==state)return;
      const currentDraft=documentTableDraft(S.docReader);
      S.docReader.text=draft;
      S.docReader.saveStatus=currentDraft===draft?"saved":"saving";
      S.docReader.saveError="";
      S.docReader.tableDirty=currentDraft!==draft;
      S.docReader.tableSource=draft;
      S.docReader.doc={...S.docReader.doc,id:Number(result.id)||S.docReader.doc.id,path:result.path||S.docReader.doc.path};
      S.docReader.revisions=result.revisions||S.docReader.revisions;
      documentReaderSyncSaveUI();
      documentReaderSyncRevisionUI();
      documentReaderOutline();
      await refreshDocumentReaderSource(state);
    }catch(error){
      if(S.docReader===state){
        state.saveStatus="error";state.tableSaveRejected=error.status>=400&&error.status<500;
        state.saveError=error.message||"保存失败";documentReaderSyncSaveUI();
      }
    }finally{
      _documentTableSaveInFlight=null;
      if(S.docReader?.saveQueued){
        S.docReader.saveQueued=false;
        const latest=documentTableDraft(S.docReader);
        if(latest!==String(S.docReader.text||""))saveDocumentTableEdit();
      }
    }
  })();
  _documentTableSaveInFlight=request;
  await request;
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

async function navigateDocumentInternal(id){
  const targetId=Number(id),current=S.docReader;
  if(!current||!Number.isInteger(targetId)||targetId<=0)return;
  if(Number(current.doc?.id)===targetId)return;
  // 先把当前编辑内容落盘，再把来源压入阅读器栈；返回时只需重新读取这一版。
  flushDocumentTableAutosave();
  const previousUrl=location.pathname+location.search;
  S.docReaderStack.push({doc:{...current.doc},url:previousUrl});
  setAppUrl(routeWithRailState(documentInternalLinkHref(targetId),currentRailRouteValue()),false);
  const opened=await openDocumentReaderById(targetId,{preserveStack:true});
  if(!opened){
    S.docReaderStack.pop();
    setAppUrl(previousUrl,true);
  }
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
function parseDelimitedText(text,separator){
  const source=String(text??""),rows=[],row=[],sep=String(separator||",");let cell="",quoted=false;
  for(let index=0;index<source.length;index++){
    const char=source[index];
    if(quoted){
      if(char==='"'&&source[index+1]==='"'){cell+='"';index++;}
      else if(char==='"')quoted=false;
      else cell+=char;
      continue;
    }
    if(char==='"'&&cell===""){quoted=true;continue;}
    if(source.startsWith(sep,index)){row.push(cell);cell="";index+=sep.length-1;continue;}
    if(char==='\n'||char==='\r'){
      if(char==='\r'&&source[index+1]==='\n')index++;
      row.push(cell);rows.push(row.splice(0));cell="";continue;
    }
    cell+=char;
  }
  if(cell!==""||row.length) {row.push(cell);rows.push(row.splice(0));}
  return rows;
}
function tableRowsForState(state){
  const separator=docSuffix(state?.doc)===".tsv"?"\t":",";
  const source=String(state?.text||"");
  if(!state.tableDirty&&(state.tableSource!==source||!Array.isArray(state.tableRows))){
    state.tableRows=parseDelimitedText(source,separator).map(row=>row.slice());
    state.tableSource=source;
  }
  return state.tableRows;
}
function serializeDelimitedRows(rows,separator){
  const sep=String(separator||",");
  const quote=value=>{const text=String(value??"");return /[\"\r\n]/.test(text)||text.includes(sep)||/^\s|\s$/.test(text)?`"${text.replace(/"/g,'""')}"`:text;};
  return (rows||[]).map(row=>(row||[]).map(quote).join(sep)).join("\n")+(rows?.length?"\n":"");
}
function documentTableDraft(state){
  const separator=docSuffix(state?.doc)===".tsv"?"\t":",";
  return serializeDelimitedRows(tableRowsForState(state),separator);
}
function documentTableCellInput(event){
  const state=S.docReader,cell=event.currentTarget;if(!state||!cell)return;
  const row=Number(cell.dataset.row),column=Number(cell.dataset.col),rows=tableRowsForState(state);
  while(rows.length<=row)rows.push([]);
  while(rows[row].length<=column)rows[row].push("");
  rows[row][column]=cell.value;state.tableDirty=true;
  scheduleDocumentTableAutosave();
}
function documentTableAddRow(){
  const state=S.docReader;if(!state)return;const rows=tableRowsForState(state),width=Math.max(1,...rows.map(row=>row.length));
  rows.push(Array.from({length:width},()=>""));state.tableDirty=true;documentReaderRenderContent();scheduleDocumentTableAutosave();
  requestAnimationFrame(()=>document.querySelector(".doc-table-cell[data-row='"+(rows.length-1)+"']")?.focus());
}
function documentTableAddColumn(){
  const state=S.docReader;if(!state)return;const rows=tableRowsForState(state);if(!rows.length)rows.push([""]);rows.forEach(row=>row.push(""));state.tableDirty=true;documentReaderRenderContent();scheduleDocumentTableAutosave();
}
function documentTableSaveCopy(state){
  if(state?.saveStatus==="error"&&state.tableSaveRejected)return ["documentReader.tableSaveRejected","无法保存表格。更改仍在表格中，可在文档设置中重试。"];
  if(state?.saveStatus==="error")return ["documentReader.tableSaveUnconfirmed","未能确认保存。更改仍在表格中，可在文档设置中重试。"];
  if(state?.saveStatus==="saving")return ["documentReader.tableSaving","正在保存"];
  return ["documentReader.tableAutosave",`更改会自动保存为 ${docSuffix(state?.doc)===".tsv"?"TSV":"CSV"}。`];
}
function documentTableEditorMarkup(state){
  const rows=tableRowsForState(state),width=Math.max(1,...rows.map(row=>row.length)),filled=rows.length?rows:Array.from({length:1},()=>Array.from({length:width},()=>""));
  const format=docSuffix(state.doc)===".tsv"?"TSV":"CSV";
  const [statusKey,statusCopy]=documentTableSaveCopy(state);
  const cell=(value,row,column,header)=>{
    const position={row:row+1,column:column+1};
    return `<${header?"th":"td"}><textarea class="doc-table-cell" rows="1" data-row="${row}" data-col="${column}" aria-label="第 ${position.row} 行第 ${position.column} 列" data-app-i18n-aria-label="documentReader.tableCell" data-app-i18n-vars="${esc(JSON.stringify(position))}" oninput="documentTableCellInput(event)">${esc(value||"")}</textarea></${header?"th":"td"}>`;
  };
  const body=filled.map((row,rowIndex)=>{const values=Array.from({length:width},(_,column)=>row[column]??"");return `<tr>${values.map((value,column)=>cell(value,rowIndex,column,rowIndex===0)).join("")}<td class="doc-table-row-number" aria-hidden="true">${rowIndex+1}</td></tr>`;}).join("");
  return `<section class="doc-table-editor"><header class="doc-table-editor-head"><div><b data-app-i18n="documentReader.editTable">编辑表格</b><span role="status" data-table-save-status data-app-i18n="${statusKey}" data-app-i18n-vars="${esc(JSON.stringify({format}))}">${statusCopy}</span></div><div class="doc-table-editor-actions"><button type="button" onclick="documentTableAddColumn()" data-app-i18n="documentReader.addColumn">添加列</button><button type="button" onclick="documentTableAddRow()" data-app-i18n="documentReader.addRow">添加行</button></div></header><div class="doc-table-editor-wrap"><table class="doc-table-editor-grid"><tbody>${body}</tbody></table></div></section>`;
}
function documentTableMarkup(text,separator){
  const rows=parseDelimitedText(text,separator);
  if(!rows.length)return `<p class="doc-reader-empty" data-app-i18n="documentReader.emptyTable">这份表格是空的。</p>`;
  const visible=rows.slice(0,5000),columns=Math.max(1,...visible.map(row=>row.length));
  const width=Math.min(250,columns),rowLimit=Math.min(5000,Math.floor(100000/width));
  const head=visible[0],body=visible.slice(1,rowLimit);
  const note=rows.length>rowLimit||columns>width?`<p class="doc-reader-table-note" data-app-i18n="documentReader.tablePreviewLimit">仅显示部分行列，下载文件可查看完整表格。</p>`:'';
  const values=row=>Array.from({length:width},(_,index)=>esc(row[index]??"")).map(cell=>`<td>${cell}</td>`).join("");
  return `${note}<div class="doc-reader-table-wrap" tabindex="0"><table class="doc-reader-table"><thead><tr>${Array.from({length:width},(_,index)=>`<th scope="col">${esc(head[index]??"")}</th>`).join("")}</tr></thead><tbody>${body.map(row=>`<tr>${values(row)}</tr>`).join("")}</tbody></table></div>`;
}
function documentJsonMarkup(text,key){
  try{return coreJsonViewerMarkup(JSON.parse(text),key,{rawText:String(text||""),className:"doc-json-viewer"});}
  catch(error){return `<pre class="doc-reader-code">${esc(text)}</pre>`;}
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
/* 修订：保存产生新版本，绝不就地改写。已经跑过的运行仍指向它当时用的那一版。 */
const DOC_EDITABLE_KINDS=["markdown","table","rich"];
function docEditable(doc){return doc?.editable===true&&DOC_EDITABLE_KINDS.includes(docKind(doc));}
function documentReaderRevisions(){return S.docReader?.revisions||[];}
async function loadDocumentRevisions(doc,openSequence=_documentOpenSequence){
  if(doc?.task_input)return;
  const reader=S.docReader,id=Number(doc?.id),request={};
  if(!reader)return;
  const current=()=>S.docReader===reader&&openSequence===_documentOpenSequence&&reader.revisionsLoading===request&&Number(reader.doc.id)===id;
  reader.revisionsLoading=request;reader.revisionsError="";
  if(S.docVersionsOpen)documentReaderSyncRevisionUI();
  try{
    const result=await api(`/api/core/artifacts/${id}/revisions`,undefined,undefined,{readCurrent:true});
    if(result.error||!Array.isArray(result.revisions))throw Error('文档版本未能读取');
    if(!current())return;
    if(result.device_page_ids)deviceChatRemember({device_page_ids:result.device_page_ids});
    reader.revisions=result.revisions;reader.revisionsLoaded=true;
    return true;
  }catch(error){
    if(current())reader.revisionsError=true;
    return false;
  }finally{
    if(S.docReader===reader&&reader.revisionsLoading===request){reader.revisionsLoading=false;documentReaderSyncRevisionUI();}
  }
}
function documentReaderSyncRevisionUI(){
  const stale=document.getElementById("doc_reader_stale");
  if(stale)stale.innerHTML=documentReaderStaleMarkup();
  const host=document.getElementById("doc_reader_versions");
  if(host){
    const active=document.activeElement,focus=host.contains(active)&&active.dataset.docRevisionId;
    host.innerHTML=documentReaderVersionsMarkup();
    if(focus)host.querySelector(`[data-doc-revision-id="${CSS.escape(focus)}"]`)?.focus({preventScroll:true});
  }
}
function documentRevisionSwitchStatus(state){
  const request=state?.revisionSelection;
  if(!request)return '';
  return RunTeamsLoadFailure.sectionStatus({loading:!request.failed,loadingKey:'documentReader.opening',loadingLabel:'正在打开文档',
    title:request.failed?'无法打开所选版本':'',titleKey:'documentReader.revisionOpenFailed',key:'document-revision:'+state.workspaceDocumentId,
    retry:'retryDocumentRevision()',focusFallback:S.docVersionsOpen?'#doc_reader_versions .doc-version-link[aria-current=true]':'.doc-reader-more'});
}
/* 右栏的历史版本：只有一版时不占位置，"历史"要有两版才谈得上 */
function documentReaderVersionsMarkup(){
  const revisions=documentReaderRevisions(),reader=S.docReader;
  const toggle=`<div class="doc-outline-top doc-versions-top"><button type="button" class="detail-panel-collapse" title="收起历史版本" aria-label="收起历史版本" data-app-i18n-aria-label="documentReader.closeHistory" data-app-i18n-title="documentReader.closeHistory" onclick="toggleDocumentVersions()">${ICON("panel-right-open")}</button></div>`;
  const status=documentRevisionSwitchStatus(reader)||RunTeamsLoadFailure.sectionStatus({
    loading:!!reader?.revisionsLoading||!reader?.revisionsLoaded&&!reader?.revisionsError&&reader?.status!=='error',
    loadingKey:'documentReader.historyLoading',loadingLabel:'正在加载历史版本',
    title:reader?.revisionsError?'无法加载历史版本':'',titleKey:'documentReader.historyFailed',key:'document-history:'+reader?.workspaceDocumentId,
    retry:'loadDocumentRevisions(S.docReader.doc)',focusFallback:'#doc_reader_versions .detail-panel-collapse'});
  const header=`${toggle}<div class="doc-history-header"><div class="doc-side-head" data-app-i18n="employeeHistory.title">历史版本</div>${status}</div>`;
  if(!revisions.length)return header+(reader?.revisionsLoaded?'<div class="doc-history-notice" data-app-i18n="documentReader.historyEmpty">暂无历史版本</div>':'');
  const doc=S.docReader?.doc||{},viewing=Number(doc.id);
  const record=RunTeamsEmployeeDirectory.assets().find(item=>Number(item.id)===Number(doc.employee_id));
  // 有真头像才显示，没有就只留名字——摆个默认占位图标反而是噪声
  const avatar=record&&workerAvatarSrc(record.avatar)?workerAvatarMarkup(record):"";
  let group="";
  const rows=[...revisions].reverse().map(item=>{
    const bucket=docTimeBucket(item.created_at),head=bucket===group?"":`<div class="doc-version-group" data-app-i18n="documentReader.${bucket}">${esc(RunTeamsLocale.t("documentReader."+bucket))}</div>`;
    group=bucket;
    const human=item.author==="human";
    return `${head}<button type="button" class="doc-version-link ${Number(item.id)===viewing?"on":""}" data-doc-revision-id="${Number(item.id)}" ${Number(item.id)===viewing?'aria-current="true"':""} onclick="openDocumentRevision(${Number(item.id)})"><b class="doc-version-time" data-document-date="${esc(item.created_at||"")}" data-document-date-bucket="${bucket}">${esc(docVersionStamp(item.created_at,bucket))}</b><span class="doc-version-who">${human?"":avatar}${documentVersionAuthor(human,doc)}</span></button>`;
  }).join("");
  return `${header}${rows}`;
}
/* 版本按天分堆，堆头写"今天/昨天/本周…"，行里就不必再重复那一天 */
function docDayDistance(value){
  const date=docParseTime(value);
  if(!date)return null;
  const startOfDay=input=>{const d=new Date(input);d.setHours(0,0,0,0);return d.getTime();};
  return Math.round((startOfDay(new Date())-startOfDay(date))/86400000);
}
function docTimeBucket(value){
  const days=docDayDistance(value);
  if(days===null)return "earlier";
  if(days<=0)return "today";
  if(days===1)return "yesterday";
  if(days<7)return "thisWeek";
  if(days<30)return "thisMonth";
  return "earlier";
}
function docVersionStamp(value,bucket){
  const date=docParseTime(value);
  if(!date)return "";
  const clock={hour:"2-digit",minute:"2-digit",hourCycle:"h23"};
  return RunTeamsLocale.formatDate(date,bucket==="today"||bucket==="yesterday"?clock:{month:"short",day:"numeric",...clock});
}
/* 恢复＝把旧版内容写成新的一版，老版本一条都不动——版本链只增不改 */
function documentVersionAuthor(human,doc){
  if(human)return '<span data-app-i18n="documentList.you">你</span>';
  const [name,key]=documentAuthorCopy(doc);
  return key?`<span data-app-i18n="${key}">${esc(name)}</span>`:esc(name);
}
function documentReaderRoot(state){return Number(state.doc.document_root_id)||state.workspaceDocumentId;}
function documentRevisionMatches(state,detail,expected){
  const id=Number(detail.id);
  return Number.isSafeInteger(id)&&id>0&&typeof detail.content==='string'&&(!expected||expected===id)&&
    (!detail.document_root_id||Number(detail.document_root_id)===documentReaderRoot(state));
}
function documentRestoreKey(state){
  return 'runteams.document-restore:'+JSON.stringify([workspaceAccountCacheToken(),documentReaderRoot(state)]);
}
function documentRestoreAttempt(state){
  if(!state)return null;
  if(state.restoreAttempt)return state.restoreAttempt;
  try{
    const attempt=JSON.parse(sessionStorage.getItem(documentRestoreKey(state))||'null');
    return attempt&&Number.isSafeInteger(attempt.source)&&attempt.source>0&&/^[a-f0-9-]{36}$/.test(attempt.operation)?attempt:null;
  }catch{return null;}
}
function retainDocumentRestore(state,attempt){
  state.restoreAttempt=attempt;
  try{
    if(attempt)sessionStorage.setItem(documentRestoreKey(state),JSON.stringify(attempt));
    else sessionStorage.removeItem(documentRestoreKey(state));
  }catch{}
}
function updateDocumentRestoreDialog(dialog,label,notice='',{busy=false,retry=false}={}){
  const primary=dialog.querySelector('[data-doc-restore-primary]');
  const message=dialog.querySelector('[data-doc-restore-status]');
  primary.dataset.appI18n=label;primary.disabled=busy;
  primary.setAttribute('aria-busy',String(busy));
  if(notice)message.dataset.appI18n=notice;
  else delete message.dataset.appI18n;
  message.hidden=!notice;
  dialog.querySelector('.doc-restore-copy:not([data-doc-restore-status])').hidden=busy||!!notice;
  dialog.querySelector('[data-doc-restore-retry]').hidden=!retry;
  RunTeamsLocale.apply(dialog);
  if(!busy&&document.activeElement===document.body)primary.focus({preventScroll:true});
}
function confirmRestoreDocumentRevision(){
  const state=S.docReader,attempt=documentRestoreAttempt(state),current=documentReaderRevisions().find(item=>item.is_current);
  if(!state||(!attempt&&(!current||state.doc.is_current_revision!==false)))return;
  const source=attempt?.source||Number(state.doc.id);
  const item=documentReaderRevisions().find(row=>Number(row.id)===source);
  const date=item?.created_at||(source===Number(state.doc.id)?state.doc.created_at:'');
  const dialog=openDialog({className:'doc-restore-modal',title:attempt?'继续恢复':'恢复此版本？',
    titleKey:attempt?'documentReader.restoreCheck':'documentReader.restoreTitle',
    subtitle:date?'版本信息':undefined,closeLabelKey:'employeeSettings.closeDialog',
    body:`<p class="doc-restore-copy" data-app-i18n="documentReader.restoreBody"${attempt?' hidden':''}>此版本将成为新的当前版本。原有版本仍保留在历史记录中。</p>
      <p class="doc-restore-copy" data-doc-restore-status role="status" hidden></p>`,
    footer:`<div class="grow"></div><button class="btn" onclick="closeModal()" data-app-i18n="employeeSettings.cancel">取消</button>
      <button class="btn" data-doc-restore-retry type="button" onclick="restoreDocumentRevision(this,true)" data-app-i18n="documentReader.restoreRetry" hidden>重试原恢复</button>
      <button class="btn pri" data-doc-restore-primary type="button" onclick="restoreDocumentRevision(this)" data-app-i18n="documentReader.restoreNew">恢复为新版本</button>`});
  const subtitle=dialog.querySelector('.doc-restore-modal .mh .s');
  const primary=dialog.querySelector('[data-doc-restore-primary]');
  primary.dataset.documentId=String(source);
  if(current?.current_token)primary.dataset.currentToken=current.current_token;
  if(subtitle)subtitle.innerHTML=`<span data-document-date="${esc(date)}">${esc(docsTime(date))}</span> ${documentVersionAuthor(item?.author==='human',state.doc)}`;
  if(attempt)updateDocumentRestoreDialog(dialog,attempt.resultId?'documentReader.current':'documentReader.restoreCheck',
    attempt.resultId?'documentReader.restoreCurrentReadFailed':'documentReader.restoreUnconfirmed',{retry:attempt.checked&&!attempt.resultId});
  else RunTeamsLocale.apply(dialog);
  primary.focus({preventScroll:true});
}
async function restoreDocumentRevision(button,retry=false){
  const state=S.docReader,dialog=button?.closest('.doc-restore-modal');
  if(!state||!dialog||state.restoring||button.disabled)return;
  let attempt=documentRestoreAttempt(state);
  const submit=!attempt||retry&&attempt.checked&&!attempt.resultId;
  if(!attempt){
    const primary=dialog.querySelector('[data-doc-restore-primary]');
    if(primary.dataset.documentId!==String(state.doc.id)||state.doc.is_current_revision!==false)return;
    attempt={source:Number(state.doc.id),token:primary.dataset.currentToken,operation:crypto.randomUUID()};
    retainDocumentRestore(state,attempt);
  }
  const binding=documentsBinding(),path='/api/core/artifacts/'+attempt.source+'/revert';
  const sameBinding=()=>binding===documentsBinding();
  const visible=()=>sameBinding()&&S.docReader===state&&dialog.isConnected;
  let changed=false,rejected=false;
  state.restoring=true;
  updateDocumentRestoreDialog(dialog,submit?'documentReader.restoring':'documentReader.restoreChecking','',{busy:true});
  try{
    if(submit){
      attempt.checked=false;
      retainDocumentRestore(state,attempt);
      try{
        const result=await api(path,'POST',{operation_id:attempt.operation,...(attempt.token?{expected_current_token:attempt.token}:{})},{errorStatus:true});
        if(result?.error)throw Object.assign(Error(result.error),{status:result.status,code:result.code});
        if(Number.isSafeInteger(result?.id)&&result.id>0)attempt.resultId=result.id;
      }catch(error){
        changed=error.status===409;
        rejected=!changed&&error.status>=400&&error.status<500&&error.status!==408&&error.code!=='mutation_outcome_unknown';
      }
    }
    if(!sameBinding())return;
    if(changed||rejected){
      retainDocumentRestore(state,null);
      if(!visible())return;
      if(changed){
        closeModal();
        await loadDocumentRevisions(state.doc);
        if(S.docReader===state)toast('当前版本已变化，请检查后再恢复。','info','documentReader.restoreChanged');
      }else updateDocumentRestoreDialog(dialog,'documentReader.restoreNew','documentReader.restoreFailed');
      return;
    }

    if(!attempt.resultId){
      if(visible())updateDocumentRestoreDialog(dialog,'documentReader.restoreChecking','documentReader.restoreUnconfirmed',{busy:true});
      try{
        const receipt=await api(path+'?operation_id='+encodeURIComponent(attempt.operation),undefined,undefined,{readCurrent:true,errorStatus:true});
        if(receipt?.state==='confirmed'&&Number.isSafeInteger(receipt.id)&&receipt.id>0)attempt.resultId=receipt.id;
        else attempt.checked=receipt?.state==='unknown';
      }catch{attempt.checked=false;}
    }
    if(!sameBinding())return;
    retainDocumentRestore(state,attempt);
    if(!visible())return;
    if(!attempt.resultId){
      updateDocumentRestoreDialog(dialog,'documentReader.restoreCheck','documentReader.restoreUnconfirmed',{retry:attempt.checked});
      return;
    }
    try{
      const current=await readDocumentReaderDetail(documentReaderRoot(state),{doc:state.doc});
      if(!visible())return;
      if(!documentRevisionMatches(state,current))throw Error('当前版本未能读取');
      await refreshDocumentReaderSource(state);
      if(!visible())return;
      retainDocumentRestore(state,null);
      closeModal();
      await openVerifiedDocumentRevision(state,current);
      const latest=Number(current.id)===attempt.resultId;
      toast(latest?'已恢复为当前版本。':'已恢复为新版本。','ok',latest?'documentReader.restored':'documentReader.restoreCompleted');
    }catch(error){
      if(visible())updateDocumentRestoreDialog(dialog,'documentReader.current','documentReader.restoreCurrentReadFailed');
    }
  }finally{
    state.restoring=false;
  }
}
function openVerifiedDocumentRevision(state,detail,{historical=false,isCurrent}={}){
  if(detail.device_page_ids)deviceChatRemember(detail);
  const doc={...state.doc,...detail};
  if(historical)Object.assign(doc,{editable:false,is_current_revision:false,viewing_revision:detail.revision});
  else Object.assign(doc,{is_current_revision:true,viewing_revision:null});
  const versionRoute=state.revisionId?historical?Number(detail.id):0:0;
  if(state.revisionId)setAppUrl(routeWithRailState(documentInternalLinkHref(state.workspaceDocumentId,'',versionRoute),currentRailRouteValue()));
  return openDocumentReader(doc,{workspaceDocumentId:state.workspaceDocumentId,revisionId:versionRoute,
    route:!state.revisionId&&state.doc.storage_scope!=='device',preserveStack:state.doc.storage_scope==='device',
    taskReturn:state.taskReturn,detail:doc,flushed:true,isCurrent,
    revisions:state.revisions,revisionsLoaded:state.revisionsLoaded});
}
function retryDocumentRevision(){
  const state=S.docReader,request=state?.revisionSelection;
  if(request?.failed)return openDocumentRevision(request.id,request.target);
}
async function openDocumentRevision(id,savedTarget){
  const state=S.docReader;
  if(!state)return;
  const target=savedTarget||documentReaderRevisions().find(item=>Number(item.id)===Number(id));
  if(!target)return;
  closeChildDialog();
  const sequence=++_documentResolveSequence,route=location.href,binding=documentsBinding();
  if(Number(state.doc.id)===Number(id)&&state.status==='ready'&&!(target.is_current&&state.doc.is_current_revision===false)){
    state.revisionSelection=null;documentReaderSyncRevisionUI();
    return;
  }
  const request={id,target},historical=!target.is_current;
  state.revisionSelection=request;
  const current=()=>S.docReader===state&&sequence===_documentResolveSequence&&location.href===route&&binding===documentsBinding();
  documentReaderSyncRevisionUI();
  try{
    const root=documentReaderRoot(state);
    const detail=await readDocumentReaderDetail(historical?Number(id):root,{historical,doc:state.doc});
    if(!current())return;
    if(!documentRevisionMatches(state,detail,historical?Number(id):0))throw Error('文档版本没有取到');
    if(!await flushDocument()||!current())return;
    await openVerifiedDocumentRevision(state,detail,{historical,isCurrent:()=>S.docReader===state&&binding===documentsBinding()});
  }catch(error){if(current())request.failed=true;}
  finally{
    if(S.docReader===state&&state.revisionSelection===request){
      if(!current()||!request.failed)state.revisionSelection=null;
      documentReaderSyncRevisionUI();
    }
  }
}
function documentReaderStaleMarkup(){
  const doc=S.docReader?.doc;
  if(!doc||doc.is_current_revision!==false)return "";
  const current=documentReaderRevisions().find(item=>item.is_current);
  if(!current||Number(current.id)===Number(doc.id))return "";   // 版本链还没取回来，先不显示半截信息
  return `<div class="doc-reader-stale">${ICON("info")}<span data-app-i18n="documentReader.older" data-document-viewing-date="${esc(doc.created_at||"")}" data-document-current-date="${esc(current.created_at||"")}" data-app-i18n-vars="${esc(JSON.stringify({viewing:docsTime(doc.created_at),current:docsTime(current.created_at)}))}">你在看的是 ${esc(docsTime(doc.created_at))} 的旧版本，最新的是 ${esc(docsTime(current.created_at))}。</span><button type="button" onclick="openDocumentRevision(${Number(current.id)})" data-app-i18n="documentReader.current">查看当前版本</button><button type="button" onclick="confirmRestoreDocumentRevision()" data-app-i18n="employeeHistory.restore">恢复此版本</button>${S.docVersionsOpen?'':documentRevisionSwitchStatus(S.docReader)}</div>`;
}

/* Document revisions: the version list, switching versions and restoring one. */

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

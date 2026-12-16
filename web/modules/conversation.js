/* RunTeams conversation module. Own business UI here; shared shell and routes stay in index.html.
 * Classic script: functions retain their existing names and access the host's S/helpers at call time.
 * Do not run initialization here; do not redeclare S, api, ICON, esc, render or shared controls. */

function conversationPanelWorkExample(button){
  const example=JSON.parse(button.dataset.workExample);
  conversationPanelStarter(conversationWorkExampleText(example).prompt,example.general?null:{skill_key:example.skill_key,requirements:example.requirements||[],bindings:{}});
}

// Only the model choice crosses into authoring. Never pass the session, messages or credentials.
function conversationAuthoringSelection(kind,id,entry){
  const panel=S.conversationPanel;
  if(!panel||panel.loading||panel.error||panel.runtimeSaving||panel.runtimeUnconfirmed)return null;
  const context=panel.context||{};
  const ref=kind==='pipeline'?context.source_pipeline_workspace:
    (panel.employee_binding?.reference||context.source_employee||context.employee_reference||panel.work_employee?.reference);
  const source=ref?.source_id??context.creator_local_source_id;
  const path=kind==='pipeline'?ref?.pipeline_source??context.creator_pipeline_source:
    ref?.employee_source??context.creator_employee_source;
  const channel_id=Number(panel.channel_id);
  if(source!==id||!path||entry&&path!==entry||!Number.isSafeInteger(channel_id)||channel_id<=0||
     typeof panel.model!=='string'||!panel.model.trim())return null;
  return {channel_id,model:panel.model,effort:panel.reasoning_effort||''};
}

function conversationWorkExampleText(example){
  const locale=globalThis.RunTeamsLocale;
  if(example.copyKey){
    const prompt=locale?.t(example.copyKey,{},example.prompt)??example.prompt;
    return {title:prompt,prompt};
  }
  const copy=example.translations?.[locale?.language];
  if(typeof copy?.title==='string'&&typeof copy?.prompt==='string'&&copy.title.trim()&&copy.prompt.trim()){
    return {title:copy.title.trim(),prompt:copy.prompt.trim()};
  }
  return {title:example.title,prompt:example.prompt};
}

function conversationWorkExampleAttribute(example){
  return ` data-work-example="${esc(JSON.stringify(example))}"`;
}

globalThis.RunTeamsLocale?.onChange(({language,previousLanguage})=>{
  if(language===previousLanguage)return;
  const materials=conversationInputElement('panel')?.closest?.('.ccomposer')?.querySelector('.conversation-materials');
  if(materials)materials.innerHTML=conversationMaterialChips();
  for(const button of document.querySelectorAll('button[data-work-example]')){
    const {title,prompt}=conversationWorkExampleText(JSON.parse(button.dataset.workExample));
    const label=button.querySelector('[data-work-example-label]')||button;
    label.textContent=title;
    const preview=button.querySelector('.conversation-new-action-description');
    if(preview)preview.textContent=workExamplePreview(prompt);
  }
});

function conversationExampleMaterialRows(panel=S.conversationPanel){
  const example=panel?.example_materials;if(!example)return [];
  const refs=(panel.attachments||[]).filter(item=>item.kind==='local_asset'),requirements=example.requirements||[];
  if(!example.bindings||Object.getPrototypeOf(example.bindings))example.bindings=Object.assign(Object.create(null),example.bindings);
  const bindings=example.bindings;
  const rows=requirements.map((item,index)=>({
    ...item,index,name:item.name||item.label,label:item.labels?.[globalThis.RunTeamsLocale?.language]||item.label||item.name,
    selected:refs.find(ref=>ref.grant_id===Number(bindings[item.name||item.label])&&ref.local_kind===item.type)
  }));
  for(const type of ['file','folder']){
    const missing=rows.filter(row=>row.type===type&&!row.selected),used=new Set(rows.filter(row=>row.selected).map(row=>row.selected.grant_id)),available=refs.filter(ref=>ref.local_kind===type&&!used.has(ref.grant_id));
    if(missing.length===1&&available.length===1){missing[0].selected=available[0];bindings[missing[0].name]=available[0].grant_id;}
  }
  const assigned=new Set(rows.map(row=>row.selected?.grant_id));
  for(const row of rows)row.candidates=refs.filter(ref=>ref.local_kind===row.type&&!assigned.has(ref.grant_id));
  return rows;
}

function conversationMaterialChips(panel=S.conversationPanel){
  const t=(key,vars)=>RunTeamsLocale.t('employeeMaterial.'+key,vars);
  return conversationExampleMaterialRows(panel).map(row=>{
    const {selected,index,label,required}=row;
    const missing=!selected&&required&&panel.example_materials.showMissing;
    const state=selected?'is-selected':required?'is-required':'is-optional';
    const text=selected?.name||t(missing?'missing':required?'chooseNamed':'optionalNamed',{names:label});
    const title=selected?t('replaceNamed',{label,name:selected.name}):[text,conversationMaterialHint(row)].filter(Boolean).join(' · ');
    const pick=`<button type="button" class="material-pick" title="${esc(title)}" aria-label="${esc(title)}" ${missing?'aria-invalid="true"':''} onclick="pickConversationExampleMaterial(${index})">${ICON(row.type==='folder'?'folder':'doc')}<span>${esc(text)}</span></button>`;
    const remove=selected?`<button type="button" class="material-remove" aria-label="${esc(RunTeamsLocale.t('localReference.removeNamed',{name:selected.name}))}" onclick="removeConversationExampleMaterial(${index})">${ICON('x')}</button>`:'';
    return `<span class="conversation-material ${state}${missing?' is-missing':''}">${pick}${remove}</span>`;
  }).join('');
}

function conversationMaterialHint(item){
  return String(item.hint||'').trim().replace(/^请(?:先)?选择/u,'选择').replace(/项目根目录/gu,'项目文件夹').replace(/也可(?!以)/gu,'也可以');
}

function conversationExampleMaterialMenuItems(panel){
  const items=[];
  for(const row of conversationExampleMaterialRows(panel)){
    const folder=row.type==='folder',label=row.label||row.name;
    const optional=globalThis.RunTeamsLocale?.t('employeeMaterial.optional',{},'可选')||'可选';
    items.push({head:true,label:row.required?label:`${label} · ${optional}`});
    const choose=folder?'chooseFolder':'chooseFile';
    items.push({
      label:row.selected?'更换':folder?'选择文件夹':'选择文件',
      labelKey:'employeeMaterial.'+(row.selected?'replace':choose),
      icon:folder?'folder':'paperclip',disabled:panel.busy||panel.example_materials_picking,
      description:row.selected?.name||conversationMaterialHint(row),
      fn:()=>pickConversationExampleMaterial(row.index)
    });
    if(!row.selected)for(const ref of row.candidates){
      items.push({label:ref.name,description:'使用已添加的资料',descriptionKey:'employeeMaterial.useExisting',
        icon:folder?'folder':'paperclip',disabled:panel.busy,fn:()=>assignConversationExampleMaterial(row.index,ref.grant_id)});
    }
  }
  if(items.length){
    items.push({label:'转为普通消息',labelKey:'employeeMaterial.cancel',icon:'x',disabled:panel.busy,fn:clearConversationExampleMaterials});
    const folder=conversationInputElement('panel')?.closest?.('.ccomposer')?.querySelector('.conversation-folder-control:not(:has(.conversation-folder-clear)) [data-work-folder]');
    if(folder)items.push({label:'工作文件夹',labelKey:'workFolder.title',icon:'folder',disabled:folder.disabled,fn:()=>folder.click()});
  }
  return items;
}

function conversationExampleBindings(panel=S.conversationPanel){return Object.fromEntries(conversationExampleMaterialRows(panel).filter(row=>row.selected).map(row=>[row.name,row.selected.grant_id]));}

function conversationEmployeeGuidance(panel){
 if(!RunTeamsEmployeeDirectory.employeePanel(panel)||panel.kind!=='general')return null;
 const entry=RunTeamsEmployeeDirectory.forPanel(panel),employee=panel.employee_binding||entry?.record;
 if(panel.guidanceError||panel.guidanceReading)return {loading:true,error:panel.guidanceError,unconfirmed:true};
 if(!employee)return null;
 return {employee,unconfirmed:false};
}

function conversationEmployeeExamples(panel,guidance=conversationEmployeeGuidance(panel)){
 const entry=RunTeamsEmployeeDirectory.forPanel(panel);
 const works=guidance?.employee?.skills??entry?.source?.capabilities??panel.authoringCapabilities??[];
 if(guidance?.loading)return [];
 const items=[];
 const add=item=>{
   const title=item.title.trim(),prompt=item.prompt.trim();
   if(title&&prompt&&!items.some(other=>other.title===title||other.prompt===prompt))items.push({...item,title,prompt});
 };
 for(const item of workExampleItems(works)){
   add(item);
   if(items.length===3)break;
 }
 for(const [key,text,icon] of [['canHelp','你能帮我做什么？','briefcase'],['whatToSend','我需要先准备哪些资料？','doc'],['firstStep','我该从哪一步开始？','message-circle-more']]){
   if(items.length>=2)break;
   add({title:text,prompt:text,icon,general:true,copyKey:'employeeChat.'+key});
 }
 return items;
}

function conversationExampleIcon(icon){
  // Keep the stored question keys independent of document attachment artwork.
  if(icon==='file-table')return 'question-table';
  if(icon==='file-code')return 'question-code';
  if(typeof icon==='string'&&/^[a-z][a-z0-9-]{0,47}$/.test(icon)&&document.getElementById('i-'+icon)?.localName==='symbol')return icon;
  return 'spark';
}

function conversationNewAction(label,action,icon,description,id,copy={}){
  const tooltipId=description?`conversation_starter_${id}`:'';
  const heading=`<span class="conversation-new-action-heading"><span class="conversation-new-action-icon" aria-hidden="true">${ICON(icon)}</span><b${copy.workExample?' data-work-example-label':''}${copy.title?` data-app-i18n="${esc(copy.title)}"`:''}>${esc(label)}</b></span>`;
  const tooltip=description?`<span class="conversation-new-action-description" id="${tooltipId}" role="tooltip"${copy.detail?` data-app-i18n="${esc(copy.detail)}"`:''}>${esc(description)}</span>`:'';
  return `<button type="button" class="conversation-new-action" onclick="${esc(action)}"${copy.workExample?conversationWorkExampleAttribute(copy.workExample):''}${tooltipId?` aria-describedby="${tooltipId}"`:''}>${heading}${tooltip}</button>`;
}

function conversationNewEmpty({actions='',notice='',noticeKey='',extra='',composer='',title='你想完成什么？',titleKey=''}={}){
  const options=actions?`<div class="conversation-new-actions" aria-label="建议操作" data-app-i18n-aria-label="employeeCreate.suggestions">${actions}</div>`:'';
  return `<div class="conversation-empty-state conversation-employee-guidance conversation-new-state" role="region" aria-labelledby="conversation_empty_title"><strong id="conversation_empty_title"${titleKey?` data-app-i18n="${esc(titleKey)}"`:''}>${esc(title)}</strong>${notice?`<p class="conversation-new-notice"${noticeKey?` data-app-i18n="${esc(noticeKey)}"`:''}>${esc(notice)}</p>`:''}${options}${extra}${composer?`<div class="rail-assistant-input conversation-home-composer">${composer}</div>`:''}</div>`;
}

function conversationEmployeeEmpty(panel,guidance,composer){
  if(guidance?.loading){
    const retry='ensureConversationEmployeeGuidance(true)';
    const feedback=RunTeamsLoadFailure.pending(retry)||(guidance.error?RunTeamsLoadFailure.markup({
      variant:'local',compact:true,title:'无法读取员工信息',titleKey:'employeeChat.guidanceFailed',
      label:'重试',labelKey:'conversationDetail.retry',busyLabelKey:'employeeChat.guidanceLoading',error:guidance.error,retry
    }):'');
    const extra=feedback?`<div class="conversation-new-actions">${feedback}</div>`:RunTeamsStaticPages.conversationWelcomeOptions('employee');
    return conversationNewEmpty({title:'想交办什么工作？',titleKey:'employeeChat.emptyTitle',extra,composer});
  }
  if(panel.kind==='employee_design'&&panel.context?.creator_local_source_id&&!panel.authoringCapabilities&&
     !RunTeamsEmployeeDirectory.forPanel(panel)&&RunTeamsEmployeeDirectory.isLoading()){
    return conversationNewEmpty({title:'想交办什么工作？',titleKey:'employeeChat.emptyTitle',extra:RunTeamsStaticPages.conversationWelcomeOptions('employee'),composer});
  }
  const examples=conversationEmployeeExamples(panel,guidance);
  const row=(example,index)=>{
    const {title,prompt}=conversationWorkExampleText(example);
    return conversationNewAction(title,'conversationPanelWorkExample(this)',conversationExampleIcon(example.icon),workExamplePreview(prompt),index,{workExample:example});
  };
  return conversationNewEmpty({title:'想交办什么工作？',titleKey:'employeeChat.emptyTitle',actions:examples.map(row).join(''),composer});
}

function conversationDisplayMessages(panel){
  const source=panel.messageView?panel.messageView(panel.messages||[]):panel.messages||[],messages=[];
  const time=value=>{const date=docParseTime(value);return date?date.getTime():Infinity;};
  for(const [index,message] of source.entries()){
    const item={...message,originalIndex:index},events=message.metadata?.trace?.events||[];let start=0;
    if(message.metadata?.question_segment&&source[index-1]?.role==='user'){
      // Client send times retain milliseconds; persisted segment times may
      // only have seconds. The response still follows its originating input.
      const origin=messages.find(row=>row.originalIndex===index-1&&!row.transientQuestionSegment),sent=time(source[index-1].ts),segment=time(message.ts);
      if(Number.isFinite(sent)&&(!Number.isFinite(segment)||segment<sent))item.timelineTime=sent;
      else if(origin&&!Number.isFinite(sent)&&Number.isFinite(segment))origin.timelineTime=segment;
    }
    // Old receipts saved the whole assistant turn after its answers. Project
    // the recorded pre-answer process before each answer without rewriting it.
    if(!message.streaming&&!message.metadata?.question_segment){
      for(let position=0;position<events.length;position++){
        const event=events[position]?.event;if(event?.kind!=='user_input_resolved'||!event.id||!event.message?.id)continue;
        const answerIndex=source.findIndex(row=>row.role==='user'&&String(row.id)===String(event.message.id)&&row.metadata?.question_request_id===event.id&&!row.metadata?.question_prefix_id);
        if(answerIndex<0)continue;
        const trace=restoredAgentTrace({trace:{events:events.slice(start,position),complete:false}});
        if(trace)messages.push({role:'bot',text:'',ts:source[answerIndex].ts,trace,originalIndex:index,timelinePosition:answerIndex-.5,transientQuestionSegment:true});
        start=position+1;
      }
      if(start)item.trace=restoredAgentTrace({trace:{...message.metadata.trace,events:events.slice(start),duration_sec:undefined}});
    }
    messages.push(item);
  }
  for(const work of panel.work||[]){
    if(!work.trashed_at&&Number(work.workflow_id)>0)messages.push({role:'bot',text:work.state==='completed'?String(work.summary||''):'',ts:work.updated_at||work.created_at,
      workReference:Number(work.workflow_id),workTitle:work.title||'查看工作'});
  }
  return messages.sort((a,b)=>(a.timelineTime??time(a.ts))-(b.timelineTime??time(b.ts))||(a.timelinePosition??a.originalIndex??Infinity)-(b.timelinePosition??b.originalIndex??Infinity));
}

function newLiveAgentMessage(prefix="live"){return {role:"bot",text:"",ts:new Date().toISOString(),streaming:true,localId:prefix+Date.now()+Math.random().toString(16).slice(2),trace:newAgentTrace(),applied:[]};}

function storedConversationMessage(message){const m=message||{},metadata=m.metadata||{},systemNotice=metadata.system_notice||null;return {id:m.id,role:m.role,text:m.text,ts:m.ts||m.created_at||"",applied:m.applied||[],attachments:m.attachments||[],capabilities:m.capabilities||[],metadata,systemNotice,runCards:metadata.run_cards||[],contextRefs:Array.isArray(metadata.context_refs)?metadata.context_refs:[],trace:restoredAgentTrace(metadata)||(systemNotice?.kind==='stopped'?{complete:true,cancelled:true,steps:[]}:null),stopped:!!metadata.stopped||systemNotice?.kind==='stopped',ephemeral:!!metadata.failed};}

async function sendChat(options={}){
  const queued=options.queued,queueOwner=conversationQueueOwner("chat"),box=document.getElementById("cbox");if(!box||S.chatId==null)return;const rawDraft=queued?queued.text:conversationInputValue(box),hasUserText=!!rawDraft.replace(CAPABILITY_MARKER_RE,"").trim();
  if((!hasUserText&&!(queued?queued.folders?.length:S.chatAttachments.length))||S.chatBusy){rerenderChatKeepingDraft();return;}
  if(!conversationRuntimeReady("chat")){conversationSyncSendState("chat");return;}
  const folderRefs=[];
  const pending=queued?(queued.folders||[]):S.chatAttachments.slice(),files=pending.filter(x=>x.kind!=="folder_path"),pendingCapabilities=queued?[]:conversationCapabilitiesForSend("chat",rawDraft),annotatedMessage=conversationMessageFromDraft(rawDraft,pendingCapabilities,folderRefs,conversationFolderAttachments(pending)),firstPipelineRequest=S.chatMode==="pipeline-create"&&S.chatId==="new"&&hasUserText,msg=firstPipelineRequest&&!/^\s*(?:请)?(?:帮我)?创(?:建|造)(?:一个|一支)?团队/.test(annotatedMessage)?`新建团队：${annotatedMessage}`:annotatedMessage,attachmentTokens=files.filter(x=>x.pickToken).map(x=>x.pickToken),startedAsNew=S.chatId==="new",activityContextAtSend=typeof RunTeamsChatActivity==='undefined'?'':RunTeamsChatActivity.context(S);let accepted=false,out=null,createdSession=false,attempted=false,completed=false,configurationRequired=false;
  const sent={role:"user",ts:new Date().toISOString(),text:annotatedMessage,metadata:conversationFolderSendFields(folderRefs),state:"sending",localId:"m"+Date.now()+Math.random().toString(16).slice(2),capabilities:pendingCapabilities,attachments:files.map(x=>({id:x.localId,name:x.name,size:x.size,mime_type:x.mime_type,kind:x.kind,file_count:x.file_count,local_kind:x.local_kind,grant_id:x.grant_id,preview:x.preview}))},live=newLiveAgentMessage("chat-live-");
  S.chatMsgs.push(sent,live);if(!queued){S.chatAttachments=[];S.chatCapabilities=[];S.chatDraft="";}S.chatBusy=true;S.chatCanSteer=false;S.chatStopping=false;S.chatStopRequested=false;S.chatTurn=null;S.chatActivity="";render();requestAnimationFrame(scrollChat);let cancelled=false;
  const ownsChat=()=>S.chatMsgs.includes(sent);
  const current=()=>ownsChat()&&!S.chatStopRequested&&conversationRuntimeReady('chat');
  try{
    const prepared=await prepareConversationTurn('chat',S.chatId,files,current);
    if(prepared&&current()){
      const {folder:folderAtSend,uploads}=prepared;
      if(S.chatId==="new"){ const r=await api("/api/conversations","POST",{kind:"general",...S.chatCfg}); if(r.error)throw new Error(r.error); if(!ownsChat())return {accepted,attempted,completed:false}; S.chatId=r.session.id;if(queueOwner.id!==S.chatId){const oldQueueKey=String(queueOwner.id);delete S.chatMessageQueues[oldQueueKey];queueOwner.id=S.chatId;S.chatMessageQueues[String(S.chatId)]=queueOwner;if(queueOwner.messageQueue?.items.length){const saved=S.conversationPanelDrafts[`chat:${oldQueueKey}`];if(saved?.queue)delete saved.queue;conversationQueueSave("chat",queueOwner);}}createdSession=true; }
      else if((typeof RunTeamsCreatorWork==='undefined'||!RunTeamsCreatorWork.hasPending(S.chatId))){const configResult=await api("/api/chat/"+S.chatId+"/config","POST",S.chatCfg);if(configResult.error)throw new Error(configResult.error);}
      if(folderAtSend&&current())await RunTeamsWorkFolders.bind(S.chatId,folderAtSend);
      if(current()){
        const rewind=queued?null:S.chatRewind,reuseAttachmentIds=files.filter(x=>x.reuseId).map(x=>x.reuseId);
        attempted=true;await (typeof RunTeamsCreatorWork==='undefined'?streamApi:RunTeamsCreatorWork.send)("/api/chat/"+S.chatId+"/stream",{message:msg,...conversationFolderSendFields(folderRefs,msg.length-annotatedMessage.length),attachments:uploads,attachment_tokens:attachmentTokens,local_asset_ids:files.filter(x=>x.kind==="local_asset"&&!x.reuseId).map(x=>x.grant_id),capabilities:pendingCapabilities,rewind_message_id:rewind&&rewind.messageId,reuse_attachment_ids:reuseAttachmentIds},event=>{
          if(event.type==="accepted"){accepted=true;S.chatTurn=event;if(typeof RunTeamsChatActivity!=='undefined')RunTeamsChatActivity.started(S,queueOwner.id,activityContextAtSend);if(queued)conversationQueueAccepted("chat",queueOwner,queued.id);if(!queued)S.chatRewind=null;sent.id=event.message_id;sent.state="sent";sent.attachments=(event.attachments||[]).map(x=>({...x}));sent.capabilities=event.capabilities||pendingCapabilities;pending.forEach(x=>{if(x.preview)URL.revokeObjectURL(x.preview);});if(startedAsNew)activateCreatedChat();else if(String(S.chatId)===String(queueOwner.id))refreshSentConversationMessage(sent,S.chatMsgs.indexOf(sent),"chat",S.chatId);if(S.chatStopRequested)requestConversationStop(queueOwner.id,event).catch(()=>{});}
          else if(event.type==="steer_accepted"){conversationSteerAccepted("chat",event);}else if(event.type==="agent_event"){if(S.chatStopRequested)return;if(event.event?.kind==="turn_control"){S.chatCanSteer=!!event.event.can_steer;conversationSyncSendState("chat");return;}applyAgentStreamEvent(live,event.event);if(event.event?.message)conversationQuestionAnswerMessage("chat",event.event.message,null,event.event.prefix_message);refreshLiveAgentMessage(live,"chat");}
          else if(event.type==="result")out=event;
          else if(event.type==="cancelled")cancelled=true;
          else if(event.type==="error")throw event.message?new Error(event.message):Object.assign(new Error("模型没有响应。确认模型渠道已连接后再试"),{messageKey:"conversationDetail.modelNoResponse"});
        });
      }
    }
    if(!ownsChat())return {accepted,attempted,completed:false};
    if(!attempted||out?.withdrawn){
      const withdrawn=S.chatStopRequested||!!out?.withdrawn;
      if(queued&&!accepted&&withdrawn)conversationQueueAccepted("chat",queueOwner,queued.id);
      S.chatMsgs=S.chatMsgs.filter(message=>message!==sent&&message!==live);
      if(!queued||withdrawn)restoreConversationSendDraft("chat",null,out?.withdrawn||{},{text:rawDraft,attachments:pending,capabilities:pendingCapabilities});
    }else if(cancelled){delete sent.state;finalizeStoppedAgentMessage(live,S.chatStopRequested);refreshLiveAgentMessage(live,"chat");}
    else{
    if(!out)throw Object.assign(new Error("模型没有返回最终回复"),{messageKey:"conversationDetail.modelNoFinal"});
    if(location.pathname==="/chats/new"&&S.chatId!=="new")setAppUrl(routeWithRailState(`/chat/${encodeURIComponent(S.chatId)}`,S.chatId),true);
    delete sent.state;
    live.id=out.message_id||live.id;live.text=conversationResultText(live,out);live.systemNotice=out.system_notice||null;live.streaming=false;live.stopped=live.systemNotice?.kind==="stopped";live.trace.cancelled=live.stopped;live.trace.complete=true;live.trace.failed=!live.stopped&&!!(out.failed||out.incomplete);live.trace.finishedAt=Date.now();
    live.applied=out.applied||[];live.runCards=out.run_cards||[];refreshLiveAgentMessage(live,"chat");
    completed=!out.failed&&!out.incomplete&&!S.chatStopRequested;
    // The reply is on screen; the list refreshes land behind it.
    void (async()=>{try{const cl=await conversationChatDirectory();if(!cl.error){S.chats=cl.chats;expandRailSection("recent");}await refreshCoreTeam();}catch(ignore){}
      if(ownsChat()&&!S.chatBusy)render();})();
    }
  }catch(e){
    if(!ownsChat())return {accepted,attempted,completed:false};
    const errorText=(e&&e.message)||String(e);
    configurationRequired=e?.configurationRequired===true;const guided=configurationRequired||handleAgentChannelError(errorText,{channelId:S.chatCfg.channel_id,model:S.chatCfg.model,continuation:accepted||queued?null:()=>sendChat()});
    const interrupted=accepted&&finalizeInterruptedAgentReply(live);
    if(interrupted)refreshLiveAgentMessage(live,"chat");
    if(accepted&&S.chatId!=="new"){
      try{
        const saved=await api("/api/chat/"+S.chatId,"GET",undefined,{readCurrent:true});
        if(!ownsChat())return {accepted,attempted,completed:false};
        S.chatMsgs=conversationReadAfterTurnFailure(saved,S.chatMsgs,sent,live);
      }catch(ignore){}
    }else{
      if(createdSession&&S.chatId!=="new"){try{await api(`/api/chat/${S.chatId}/delete`,"POST");}catch(ignore){}S.chatId="new";if(location.pathname.startsWith("/chats/"))setAppUrl(routeWithRailState("/chat/new","new"),true);}
      S.chatMsgs=S.chatMsgs.filter(m=>m!==sent&&m!==live);if(!queued)restoreConversationSendDraft("chat",null,{},{text:rawDraft,attachments:pending,capabilities:pendingCapabilities});
    }
    if(!interrupted&&!guided&&!e.creatorPending&&!conversationConfirmedReply(S.chatMsgs,sent)&&!S.chatMsgs.some(message=>message.ephemeral&&message.text===errorText))S.chatMsgs.push({role:"bot",text:errorText,applied:[],ephemeral:true,errorLocaleKey:e?.messageKey,retryAccepted:accepted,...(!accepted?{retryDraft:{text:rawDraft,capabilities:pendingCapabilities,attachments:pending}}:{})});
    try{const cl=await conversationChatDirectory();S.chats=cl.chats;if(accepted)expandRailSection("recent");}catch(ignore){}
  }
  completed=completed&&!cancelled&&!S.chatStopRequested;conversationQueueFinished("chat",queueOwner,completed);S.chatBusy=false;S.chatCanSteer=false;S.chatStopping=false;S.chatStopRequested=false;S.chatTurn=null;S.chatActivity="";render();if(completed)queueMicrotask(()=>void conversationQueueDrain("chat",queueOwner));requestAnimationFrame(()=>{scrollChat();if(configurationRequired){document.querySelector('#employee_configuration_form [aria-invalid="true"]')?.focus();}else if(!accepted&&!queued){const draft=document.getElementById("cbox");if(draft){setConversationInputValue(draft,rawDraft,S.chatCapabilities);syncChatEmptyState(draft);draft.focus();restoreConversationSelection("chat",rawDraft.length);}}});return {accepted,attempted,completed};
}

function conversationContext(panel=S.conversationPanel){return normalizedConversationContext(panel||{});}

function conversationContextType(panel=S.conversationPanel){return conversationContext(panel).context_type;}

function conversationIntent(panel=S.conversationPanel){return conversationContext(panel).intent;}

function conversationIs(panel,type,intent=""){return conversationContextType(panel)===type&&(!intent||conversationIntent(panel)===intent);}

function conversationMessageGallery(){
  const label=text=>({role:"debug",text}),now=Date.now();
  return [
    label("用户消息 普通文本"),
    {id:"mock-user",role:"user",text:"帮我检查这个团队为什么停在验收岗位，并给出可以直接执行的修复建议。"},
    label("用户消息 附件与技能"),
    {id:"mock-user-context",role:"user",text:"结合附件里的需求说明检查实现。",attachments:[{id:"mock-file",name:"产品需求说明.md",size:18432,mime_type:"text/markdown",kind:"file"},{id:"mock-folder",name:"design-assets",size:2468000,kind:"folder",file_count:18}],capabilities:[{kind:"plugin",id:"github",label:"GitHub"}]},
    label("用户消息 正在发送"),
    {role:"user",state:"sending",localId:`mock-sending-${now}`,text:"重新运行失败的步骤，保留上一轮工作区。"},
    label("助手 等待响应"),
    {role:"bot",streaming:true,localId:`mock-thinking-${now}`,text:"",trace:{structured:false,steps:[],reasoning:"",plan:"",current:"正在思考",startedAt:now-21000,complete:false},applied:[]},
    label("助手 正在执行"),
    {role:"bot",streaming:true,localId:`mock-running-${now}`,text:"",trace:{structured:true,steps:[{id:"mock-step-1",stepKind:"tool",label:"读取团队配置",status:"completed",detail:"已检查 8 个岗位",output:""},{id:"mock-step-2",stepKind:"tool",label:"检查失败的验收条件",status:"running",detail:"正在比对任务材料和岗位要求",output:"checking card #1083\nloading validation rules"}],activity:[{type:"text",id:"mock-work-1",text:"我先确认失败发生在哪一层，再决定是否需要修改任务或岗位。"},{type:"step",id:"mock-step-1"},{type:"text",id:"mock-work-2",text:"团队配置没有异常，接下来比对任务材料与验收要求。"},{type:"step",id:"mock-step-2"}],reasoning:"",plan:"",current:"检查失败的验收条件",complete:false},applied:[]},
    label("助手 流式回复"),
    {role:"bot",streaming:true,localId:`mock-stream-${now}`,text:"问题已经定位到验收字段缺失。我正在整理不会破坏现有流程的修复步骤",trace:{structured:false,steps:[],reasoning:"",plan:"",current:"正在生成回复",complete:false},applied:[]},
    label("助手 完成回复（点击耗时展开过程）"),
    {id:"mock-answer",role:"bot",text:"问题来自 `bundleId` 没有随任务交接到验收岗位。现有工作区可以保留，只需补齐任务字段映射，然后从当前岗位重新运行。",trace:{structured:true,complete:true,durationSec:151,steps:[{id:"mock-done-1",stepKind:"tool",label:"读取团队配置",status:"completed",detail:"已检查 8 个岗位",output:""},{id:"mock-done-2",stepKind:"tool",label:"检查任务字段",status:"completed",detail:"发现 1 个缺失字段",output:"bundleId: missing"},{id:"mock-done-3",stepKind:"file",label:"生成修复建议",status:"completed",detail:"未修改现有配置",output:""}],activity:[{type:"text",id:"mock-done-work-1",text:"我先确认失败发生在哪一层，再决定是否需要修改任务或岗位。"},{type:"step",id:"mock-done-1"},{type:"text",id:"mock-done-work-2",text:"团队配置没有异常，接下来比对任务材料与验收要求。"},{type:"step",id:"mock-done-2"},{type:"text",id:"mock-done-work-3",text:"已经定位到字段交接缺失，正在整理最小修复。"},{type:"step",id:"mock-done-3"}],reasoning:"",plan:"",current:"已完成"},applied:[]},
    label("助手 已停止"),
    {id:"mock-stopped",role:"bot",text:"已保留当前工作区和已经完成的检查结果。",stopped:true,trace:{structured:true,complete:true,cancelled:true,steps:[{id:"mock-stop-1",label:"读取任务材料",status:"completed",detail:"已完成",output:""},{id:"mock-stop-2",label:"重新运行验收",status:"cancelled",detail:"由你停止",output:""}],reasoning:"",plan:"",current:"已停止"},applied:[]},
    label("助手 执行失败"),
    {role:"bot",ephemeral:true,text:"本地服务没有返回结果，请确认服务仍在运行。"},
    label("助手 需要选择"),
    {id:"mock-options",role:"bot",text:"你希望怎样处理这个阻塞？",options:[{label:"只补齐当前任务",description:"不修改团队配置"},{label:"修复字段映射",description:"之后的新任务也会自动带上该字段"},{label:"先查看差异",description:"暂不应用任何修改"}]},
  ];
}

function conversationMessageGalleryGroups(){
  const groups=[
    {key:"messages",label:"基础消息",description:"文本、附件与发送状态",messages:[]},
    {key:"execution",label:"执行过程",description:"等待、运行与完成状态",messages:[]},
    {key:"decision",label:"必要提问",description:"需要补充的信息与选择",messages:[]},
  ];
  const byLabel=text=>{
    const value=String(text||"");
    if(value.startsWith("用户"))return groups[0];
    if(/等待响应|正在执行|流式回复|完成回复|已停止|执行失败/.test(value))return groups[1];
    if(/需要选择/.test(value))return groups[2];
    return groups[0];
  };
  let current=groups[0],sampleLabel="";
  conversationMessageGallery().forEach(item=>{
    if(item.role==="debug"){
      current=byLabel(item.text);sampleLabel=String(item.text||"").replace(/^(用户|助手)[\s·\u2002]*/,"");
      return;
    }
    current.messages.push({...item,debugLabel:sampleLabel});
  });
  return groups.filter(group=>group.messages.length);
}

function conversationMessageGalleryMarkup(groups){
  return `<div class="conversation-gallery-groups">${(groups||[]).map(group=>`<section class="conversation-gallery-group" aria-labelledby="conversation-gallery-${group.key}"><div class="conversation-gallery-group-head" id="conversation-gallery-${group.key}"><strong>${esc(group.label)}</strong><span>${esc(group.description)}</span><small>${group.messages.length} 个样例</small></div><div class="conversation-gallery-group-body">${group.messages.map(item=>`<div class="conversation-gallery-sample"><div class="conversation-gallery-sample-label">${esc(item.debugLabel||"")}</div>${conversationMessages([item],{chatId:"mock-gallery",surface:"mock",showActions:false})}</div>`).join("")}</div></section>`).join("")}</div>`;
}

function conversationDebugDescriptor(){return CONVERSATION_DEBUG_PREVIEWS.find(item=>item.key===S.conversationDebugType)||null;}

function conversationDebugPanel(panel=S.conversationPanel){
  const preview=conversationDebugDescriptor();if(!preview)return panel;
  const source=panel||newRailConversationPanel();
  const galleryGroups=preview.gallery?conversationMessageGalleryGroups():null;
  return {...source,id:null,kind:"general",title:preview.label,status:"active",loading:false,error:null,busy:false,messages:galleryGroups?galleryGroups.flatMap(group=>group.messages):[],attachments:[],capabilities:[],context:{context_type:preview.type,intent:preview.intent},debug_preview:true,debug_gallery_groups:galleryGroups};
}

function conversationPanelFromSession(session,options={}){
  const channel=S.channels.find(c=>String(c.id)===String(session.channel_id)),model=session.model||session.context?.local_employee_package?.runtime?.model||"";
  const internalDraftMessages=new Set(["确认应用这份成员草稿","确认应用这份任务草稿","确认创建","确认修改","确认保存","取消当前草稿，不要继续修改。只回复已取消，不要返回草稿。"]),messages=(session.messages||[]).filter(m=>(session.kind||"general")==="general"||m.role!=="user"||!internalDraftMessages.has(String(m.text||"").trim())).map(storedConversationMessage);
  const context=normalizedConversationContext(session);
  const panel={id:session.id||null,owner_path:session.owner_path,subject_type:session.subject_type||'workspace',employee_binding:session.employee_binding||null,work_storage_scope:session.work_storage_scope||"",work_employee:session.work_employee||null,storage_scope:session.storage_scope||"cloud",kind:session.kind||"general",title:session.title||"新对话",status:session.status||"active",context,identity:session.identity||null,channel_id:session.channel_id,model,reasoning_effort:!catalogModel(channel,model)?session.reasoning_effort||"":normalizedEffort(channel,model,session.reasoning_effort||""),input:options.input||"",messages,historyPage:session.messages_page||null,historyLoading:false,historyError:'',attachments:[],capabilities:[],editRewind:null,busy:false,newDraftKey:options.newDraftKey||"default",rail_hosted:!!options.railHosted};
  if(session.history_employee_display)RunTeamsEmployeeDirectory.rememberHistoryDisplay(panel,session.history_employee_display);
  if(panel.kind==='employee_design'&&panel.storage_scope==='device'){
    const source=session.employee?.source;
    if(source?.id&&source.id===context.creator_local_source_id&&
       (!context.creator_employee_source||source.path===context.creator_employee_source)){
      RunTeamsEmployeeDirectory.rememberSessionEntry(panel,session.employee);
      panel.authoringEmployeeReference=source.reference;
      panel.authoringCapabilities=source.capabilities;
    }
  }
  if(session.active_turn?.active){panel.sentTurn=session.active_turn;const live=newLiveAgentMessage('restored-live-');panel.messages.push(live);for(const receipt of session.active_turn.answers||[])conversationQuestionAnswerMessage('panel',receipt.message,panel,receipt.prefix_message);conversationRestoreLiveInteraction(live,session.active_turn);panel.busy=true;panel.interactionDetached=true;setTimeout(()=>conversationWatchDetachedInteraction(panel,live),0);}
  if(!panel.busy&&S.modelCatalogReady&&S.settingsPreferencesState==='ready'&&normalizeConversationModelConfig(panel)&&panel.id&&!panel.runtimeSaving&&!panel.runtimeUnconfirmed)void persistConversationPanelConfig().catch(()=>{});
  return panel;
}

function conversationHistoryControls(panel){
  if(!panel.id||!panel.historyPage?.has_more&&!panel.historyError)return '';
  if(panel.historyError)return `<div class="read-list-more conversation-history-more">${RunTeamsLoadFailure.markup({
    variant:'local',
    title:'无法载入较早的消息',
    titleKey:'conversationDetail.historyFailed',
    error:panel.historyError,retry:'loadOlderConversationMessages()',busy:panel.historyLoading,
    label:panel.historyReset?'重新载入对话':'重试',labelKey:panel.historyReset?'conversationDetail.reload':'conversationDetail.retry',
    busyLabelKey:panel.historyReset?'conversationDetail.loading':'conversationDetail.olderLoading'
  })}</div>`;
  return `<div class="read-list-more conversation-history-more" aria-busy="${!!panel.historyLoading}"><button class="btn ghost" type="button" onclick="loadOlderConversationMessages()" ${panel.historyLoading?'disabled':''} data-app-i18n="conversationDetail.${panel.historyLoading?'olderLoading':'older'}">${panel.historyLoading?'正在载入较早的消息':'载入较早的消息'}</button></div>`;
}

async function loadOlderConversationMessages(){
  const panel=S.conversationPanel;
  if(!panel?.id||panel.historyLoading)return;
  const reset=panel.historyReset,cursor=panel.historyPage?.next_cursor,messagesAtRead=panel.messages;
  if(!reset&&!cursor)return;
  panel.historyLoading=true;render();
  try{
    const result=reset?await readConversationSession(panel.id,true):
      await api(`/api/chat/${panel.id}?messages_limit=30&cursor=${encodeURIComponent(cursor)}`);
    if(S.conversationPanel!==panel||panel.messages!==messagesAtRead)return;
    if(result.error)throw Object.assign(new Error(result.error),{code:result.code});
    const page=result.messages_page;
    if(!Array.isArray(result.messages)||typeof page?.has_more!=='boolean'||page.has_more!==!!page.next_cursor||
      (!reset&&page.next_cursor===cursor)||(reset&&String(result.id)!==String(panel.id)))throw new Error('较早的消息没有载入');
    const ids=new Set(panel.messages.map(item=>Number(item.id)));
    const editId=panel.editRewind?.messageId;
    const fresh=result.messages.filter(item=>!ids.has(Number(item.id))&&(!editId||Number(item.id)<editId)).map(storedConversationMessage);
    if(reset){
      // The new cursor starts at the latest page. Keep older pages and draft
      // ownership in place, and merge any newly read messages by their saved IDs.
      const merged=panel.messages.slice();
      for(const message of fresh){
        const next=merged.findIndex(item=>item.id!=null&&Number(item.id)>Number(message.id));
        merged.splice(next<0?merged.length:next,0,message);
      }
      panel.messages=merged;
    }else{
      panel.messages=[...fresh,...panel.messages];
    }
    panel.historyPage=page;panel.historyError='';panel.historyReset=false;
  }catch(error){
    if(S.conversationPanel===panel){
      panel.historyError=error.message||'较早的消息没有载入';
      panel.historyReset=!!reset||error.code==='invalid_cursor';
    }
  }finally{
    panel.historyLoading=false;
    if(S.conversationPanel===panel)render();
  }
}

function conversationPanelWorkspaceKey(panel=S.conversationPanel){if(panel?.id!=null)return `chat:${panel.id}`;const entry=RunTeamsEmployeeDirectory.forPanel(panel);return entry?`employee:${entry.key}`:panel?.context?.purpose==='create-employee'?'global:create-employee':'global';}

function conversationPanelIsVisibleHere(panel=S.conversationPanel){return !!panel;}

function conversationPanelDraftKey(panel=S.conversationPanel){if(!panel)return "";if(panel.id!=null)return `chat:${panel.id}`;const context=panel.context||{},type=context.context_type||panel.kind||"general",intent=context.intent||"general",target=RunTeamsEmployeeDirectory.referenceKey(RunTeamsEmployeeDirectory.panelReference(panel))||RunTeamsEmployeeDirectory.forPanel(panel)?.key||context.workflow_id||(context.purpose==='create-employee'?'create-employee':'default');return `new:global:${type}:${intent}:${target}`;}

function conversationModeTitle(panel=S.conversationPanel){const type=conversationContextType(panel),intent=conversationIntent(panel);if(type==="pipeline")return intent==="create"?"新建团队":"调整团队";if(type==="worker")return intent==="chat"||intent==="work"?`与 ${panel?.context?.worker_name||panel?.context?.label||"员工"} 对话`:intent==="repair"?"修复员工":intent==="create"?"创建员工":"调整员工";if(type==="standard")return intent==="create"?"创建工作规范":"调整工作规范";if(type==="card")return intent==="repair"?"继续任务":"调整任务";return "新对话";}

function conversationPanelTitle(panel=S.conversationPanel){if(!panel)return "新对话";const fixed=conversationFixedContext(panel);if(fixed?.kind==="员工"&&["chat","work"].includes(conversationIntent(panel)))return fixed.label||"员工";if(panel.kind!=="general")return conversationModeTitle(panel);const chat=S.chats.find(item=>String(item.id)===String(panel.id)),title=chat&&chat.title||panel.title||"";return !(panel.messages||[]).length||!title||title==="新对话"?conversationModeTitle(panel):title;}

function conversationHeaderTitle(panel=S.conversationPanel){
  if(!panel)return "新对话";
  const fixed=conversationFixedContext(panel);
  if(fixed?.kind==="员工"&&["chat","work"].includes(conversationIntent(panel)))return fixed.label||"员工";
  if(fixed?.label&&conversationContextType(panel)!=="general"){
    const operation=conversationModeTitle(panel);
    if(fixed.kind==="团队"&&conversationIntent(panel)==="manage")return fixed.label;
    if(operation&&operation!==fixed.label)return `${operation} ${fixed.label}`;
  }
  if(panel.kind!=="general")return conversationPanelTitle(panel);
  const chat=S.chats.find(item=>String(item.id)===String(panel.id)),title=chat&&chat.title||panel.title||"";
  return !(panel.messages||[]).length||!title||title==="新对话"?(conversationContextType(panel)==="worker"&&["chat","work"].includes(conversationIntent(panel))?conversationModeTitle(panel):"新对话"):title;
}

function conversationSessionTitle(panel=S.conversationPanel){
  if(!panel)return "新对话";
  if(panel.kind==='employee_design'&&panel.context?.creator_local_source_id)return panel.identity?.name||'员工';
  const chat=panel.id!=null?(S.chats||[]).find(item=>String(item.id)===String(panel.id)):null;
  const title=String(chat?.title||panel.title||"").trim();
  return !title||title==="新对话"||title==="正在准备"?"新对话":title;
}

function conversationSessionMenu(event){event.stopPropagation();return RunTeamsEmployeeDirectory.sessionMenu(event);}

function conversationCreateAlternatives(event){
  event.preventDefault();event.stopPropagation();
  openMenu(event.currentTarget,[
    {head:true,label:"其他创建方式",labelKey:"conversationStarter.otherOptions"},
    {label:"从空白开始",labelKey:"conversationStarter.blankTeam",description:"直接进入团队搭建",descriptionKey:"conversationStarter.blankTeamHint",icon:"plus",fn:()=>beginCorePipelineDraft()},
    {divider:true},
    {empty:true,label:"模板与配置导入即将提供",labelKey:"conversationStarter.importAvailability"},
  ],{variant:"pipelineCreate"});
}

function conversationPanelStarterItems(panel=S.conversationPanel){
  if(conversationEmployeeCreation(panel))return conversationHomeItems(panel).map(([,label,prompt,description,icon])=>[label,prompt,description,icon]);
  const type=conversationContextType(panel),intent=conversationIntent(panel);
  if(type==="card"&&intent==="repair")return [
    ["查看阻塞","告诉我这项任务卡在哪里","查看任务卡住的原因","search","inspectTaskBlock"],
    ["尝试修复","尝试修复问题并从已有进度继续","保留已有进度并继续","shield","repairTask"],
    ["调整任务","调整任务要求，让它可以继续推进","修改要求后继续推进","edit","adjustTask"],
  ];
  if(type==="card")return [
    ["查看进展","总结这项任务目前的进展","查看已有成果和剩余工作","search","taskProgress"],
    ["补充要求","帮我补充这项任务的要求","补充目标、约束或交付","edit","addTaskRequirements"],
    ["解决阻塞","检查这项任务为什么没有继续推进","找出任务没有推进的原因","shield","unblockTask"],
  ];
  if(type==="worker"&&intent==="repair")return [
    ["查找原因","检查这个员工为什么无法完成工作","找出员工无法工作的原因","search","inspectEmployee"],
    ["修复问题","修复这个员工当前的问题","只修复出问题的部分","shield","repairEmployee"],
    ["重新验证","用失败的任务重新验证","确认员工已经恢复工作","play","retestEmployee"],
  ];
  if(type==="worker")return [
    ["调整职责","调整这个员工的职责","改变员工负责的工作","user","adjustResponsibilities"],
    ["增加技能","给这个员工增加一项工作","增加一项可独立交办的技能","spark","addSkill"],
    ["优化流程","优化这个员工的工作流程","调整输入、步骤或交付","flow","improveEmployee"],
    ["验证改动","验证这次调整是否有效","用真实任务检查改动","play","verifyEmployeeChange"],
  ];
  if(type==="standard"&&intent==="create")return [
    ["整理共同规则","帮我把团队共同遵守的规则整理成规范","明确规则与例外","doc","draftRules"],
    ["限定适用员工","创建一条只适用于部分员工的专业规范","选择规范影响的员工","user","chooseEmployees"],
    ["从现有做法提炼","把我描述的工作习惯提炼成工作规范","减少重复说明","spark","deriveStandard"],
  ];
  if(type==="standard")return [
    ["优化规范内容","把这条规范改得更清晰可执行","调整规则和例外","edit","improveStandard"],
    ["调整适用范围","帮我判断应该应用到哪些员工","更新影响范围","user","changeStandardScope"],
    ["检查冲突","检查这条规范是否过度约束或互相冲突","识别执行风险","search","checkStandardConflicts"],
  ];
  if(type==="pipeline"&&intent==="create")return [
    ["从零搭建","从目标开始帮我搭建这个团队","从目标设计流程","spark","buildTeam"],
    ["迁移现有流程","把我现有的工作流程迁移到这里","把已有工作变成团队","import","moveWorkflow"],
    ["先做简单版本","先帮我搭建一个可以运行的简单版本","先搭建最小可用流程","flow","simpleTeam"],
  ];
  if(type==="general")return [
    ["创建员工","帮我创建一名员工","定义一名能独立工作的员工","user","createEmployee"],
    ["组建团队","帮我组建一个团队","把持续工作变成流程","flow","createTeam"],
    ["开始一项工作","我想开始一项工作","直接研究、分析、创作或执行","spark","newWork"],
    ["优化现有团队","检查并优化现有团队","调整员工分工和流转","edit","improveTeam"],
  ];
  
  return [
    ["检查问题","检查这个团队为什么没有顺利推进","找出流程中的问题","search","checkTeamIssue"],
    ["调整流程","帮我调整这个团队的工作流程","优化员工和流转","flow","adjustTeamWorkflow"],
    ["创建任务","在这个团队里创建一项任务","把新工作放进团队","plus","addTeamTask"],
  ];
}

function conversationPanelStarter(prompt,example=null,promptKey=""){
  if(S.conversationDebugType)return toast("这是调试预览，不会修改当前对话","info","preview.debugOnly");
  const panel=S.conversationPanel;if(!panel||panel.busy)return;
  const value=String((promptKey?globalThis.RunTeamsLocale?.t(promptKey,{},prompt)??prompt:prompt)||"");
  panel.example_materials=example;
  setConversationDraftValue("panel",value);
  setConversationInputValue(conversationInputElement("panel"),value,panel.capabilities||[]);
  render();
  const box=conversationInputElement("panel");
  if(S.conversationPanel===panel&&box?.isContentEditable){
    conversationSyncSendState("panel");
    box.focus({preventScroll:true});
    autoSizeChatInput(box);
    restoreConversationSelection("panel",value.length);
  }
}

function conversationPanelEmptyPresentation(){return {icon:'user-guide',title:'今天想完成什么？',detail:''};}

function conversationPanelEmpty(panel=S.conversationPanel,composer=''){
  const guide=window.RunTeamsUsageGuide?.home(panel,composer);
  if(guide)return guide;
  if(panel?.context?.source_pipeline_workspace)return conversationNewEmpty({title:'与团队对话',titleKey:'pipelineBoard.chatWelcome',notice:'告诉团队你想完成什么，也可以询问任务进展。',noticeKey:'pipelineBoard.chatHint',composer});
  const guidance=conversationEmployeeGuidance(panel),type=conversationContextType(panel),employeeCreation=conversationEmployeeCreation(panel);
  if(!employeeCreation&&(guidance||RunTeamsAssetOverview.employeeEligible(panel)||(type==='worker'&&['chat','work'].includes(conversationIntent(panel)))))return conversationEmployeeEmpty(panel,guidance,composer);
  if(type==='general'||employeeCreation){
    const actions=conversationHomeItems(panel).map(([key,label,,description,icon],index)=>{
      const prefix=employeeCreation?'employeeCreate':'newConversation';
      return conversationNewAction(label,`conversationHomeInsertChoice('${key}')`,icon,description,index,{title:`${prefix}.${key}Title`,detail:`${prefix}.${key}Detail`});
    }).join('');
    return conversationNewEmpty({title:employeeCreation?'这名员工要负责什么？':'今天想完成什么？',titleKey:employeeCreation?'employeeCreate.title':'newConversation.title',actions,composer});
  }
  const items=conversationPanelStarterItems(panel);
  const actions=items.map(([label,prompt,description,icon,key],index)=>{
    const encoded=encodeURIComponent(prompt).replace(/'/g,'%27');
    const copy=key?{title:`conversationStarter.${key}Title`,detail:`conversationStarter.${key}Detail`}:{};
    const args=key?`,null,'conversationStarter.${key}Prompt'`:'';
    return conversationNewAction(label,`conversationPanelStarter(decodeURIComponent('${encoded}')${args})`,icon,description,index,copy);
  }).join('');
  const extra=conversationIs(panel,'pipeline','create')?`<button type="button" class="conversation-create-alternatives" aria-haspopup="menu" onclick="conversationCreateAlternatives(event)"><span data-app-i18n="conversationStarter.otherOptions">其他创建方式</span>${ICON('chev')}</button>`:'';
  return conversationNewEmpty({actions,extra,composer});
}

function conversationPanelPlaceholderCopy(panel){
  const fallback={key:'composer.prompt',text:'说说你想做什么'};
  if(!panel)return fallback;
  if(panel.placeholderCopy)return panel.placeholderCopy();
  if(panel.context?.source_pipeline_workspace)return {key:'pipelineBoard.chatPrompt',text:'交办任务，或询问团队进展'};
  if(typeof conversationEmployeeAssetMissing==='function'&&conversationEmployeeAssetMissing(panel))return {key:'employeeChat.unavailable',text:'员工暂不可用。你仍可以查看已保存的工作。'};
  if(panel.kind==='employee_design'&&panel.context?.creator_local_source_id&&panel.identity?.name)return {key:'employeeChat.design',text:'交办工作，或调整员工'};
  if(conversationEmployeeCreation(panel)||conversationIs(panel,'worker','create'))return {key:'employeeCreate.prompt',text:'描述员工要负责的工作'};
  const type=conversationContextType(panel),intent=conversationIntent(panel);
  if(type==='worker'&&['chat','work'].includes(intent)){
    const name=(typeof RunTeamsEmployeeDirectory==='undefined'?null:RunTeamsEmployeeDirectory.forPanel(panel)?.record?.name)||panel.context?.worker_name||panel.context?.label;
    return name?{key:'employeeChat.assignNamed',text:`给${name}交办工作`,vars:{name}}:{key:'employeeChat.assign',text:'交办工作'};
  }
  if(type==='card')return intent==='repair'
    ?{key:'conversationStarter.cardRepairPrompt',text:'描述任务遇到的问题'}
    :{key:'conversationStarter.cardPrompt',text:'告诉助手接下来怎么做'};
  if(type==='worker')return intent==='repair'
    ?{key:'conversationStarter.workerRepairPrompt',text:'描述遇到的问题'}
    :{key:'conversationStarter.workerPrompt',text:'描述你想改变的地方'};
  if(type==='standard')return intent==='create'
    ?{key:'conversationStarter.standardCreatePrompt',text:'描述团队要共同遵守的规则'}
    :{key:'conversationStarter.standardPrompt',text:'描述规范内容或适用范围的变化'};
  if(type==='pipeline')return intent==='create'
    ?{key:'conversationStarter.pipelineCreatePrompt',text:'描述一项持续发生的工作'}
    :{key:'conversationStarter.pipelinePrompt',text:'描述你想调整的地方'};
  return fallback;
}
function conversationPanelPlaceholder(panel=S.conversationPanel,copy=conversationPanelPlaceholderCopy(panel)){
  return globalThis.RunTeamsLocale?.t(copy.key,copy.vars,copy.text)??copy.text;
}

function adoptCreatedEmployeeConversation(panel,session,expectedGeneration){
  if(expectedGeneration!==undefined&&typeof _workspaceBusinessGeneration!=="undefined"&&expectedGeneration!==_workspaceBusinessGeneration)return false;
  if(!panel||Number(panel.id)!==Number(session?.id)||!session.context?.creator_local_source_id)return false;
  Object.assign(panel,{kind:session.kind,storage_scope:session.storage_scope,context:session.context,title:session.title,status:session.status,identity:session.identity});
  if(session.employee)RunTeamsEmployeeDirectory.accept(session.employee);
  deviceChatRemember(session);rememberConversationPanel(panel);
  return true;
}

function conversationPanelConfig(panel=S.conversationPanel){
  if(!panel)return {};
  const channel=S.channels.find(c=>String(c.id)===String(panel.channel_id));
  const config={channel_id:panel.channel_id,model:panel.model,reasoning_effort:catalogModel(channel,panel.model)?normalizedEffort(channel,panel.model,panel.reasoning_effort):panel.reasoning_effort,extensions_enabled:false};
  // Existing team conversations keep their server-owned workspace and discussion binding.
  if(panel.kind==="general"&&!(panel.id&&panel.context?.source_pipeline_workspace))config.context=conversationContext(panel);
  return config;
}

function conversationPanelModelItems(panel=S.conversationPanel){normalizeConversationModelConfig(panel);return chatModelItems(conversationPanelConfig(panel));}

function conversationPanelRouteValue(panel=S.conversationPanel){return chatRouteValue(conversationPanelConfig(panel));}

function conversationPanelLoadingState(options={}){const cfg={...defaultChatConfig(null,chatRuntimeScopeOf({context:options.context})),...(options.runtime||{})};return conversationPanelFromSession({...cfg,id:options.id||null,kind:options.kind||"general",title:options.title||"正在准备",context:options.context||{},messages:[]},{newDraftKey:Date.now(),railHosted:!!options.railHosted});}

function applyConversationRuntimeChoice(panel,choice){
  const modelChanged=String(panel.channel_id)!==String(choice.channel_id)||panel.model!==choice.model;
  panel.runtimeSelected=true;
  panel.channel_id=choice.channel_id;panel.model=choice.model;panel.reasoning_effort=choice.reasoning_effort;
  const channel=S.channels.find(item=>String(item.id)===String(choice.channel_id));
  rememberChatModel(channel,choice.model,choice.reasoning_effort);
  rememberPageRuntime(chatRuntimeScopeOf(panel),choice);
  if(!modelChanged)return;
  if(S.conversationPanel===panel){
    clearConversationCapabilities("panel");
    updateCsel("conversation_effort",effortItems(channel,choice.model,choice.reasoning_effort,true),choice.reasoning_effort);
    refreshConversationDraftItems("panel");
  }else{
    panel.capabilities=[];
    panel.input=String(panel.input||'').replace(CAPABILITY_MARKER_RE,'');
  }
}
async function saveConversationRuntimeChoice(panel,choice){
  if(!panel.id){applyConversationRuntimeChoice(panel,choice);return;}
  const generation=_workspaceBusinessGeneration;
  // Show the choice now; a rejected save puts the saved one back.
  const previous={channel_id:panel.channel_id,model:panel.model,reasoning_effort:panel.reasoning_effort,selected:panel.runtimeSelected};
  applyConversationRuntimeChoice(panel,choice);
  panel.runtimeSaving=true;
  const menu=document.getElementById('popmenu');
  runtimeSetBusy(['conversation_runtime','overview_runtime'],true);
  conversationSyncSendState('panel');
  try{
    const saved=await api(`/api/chat/${panel.id}/config`,'POST',conversationPanelConfig({...panel,...choice}));
    if(saved?.error)throw Object.assign(Error(saved.error),{code:saved.code,status:saved.status});
    if(!saved||(S.localLibrary?saved.ok!==true:saved.ok===false))throw Error('Unconfirmed conversation settings');
  }catch(error){
    if(generation!==_workspaceBusinessGeneration)return;
    if(error.status>=400&&error.status<500&&![408,429].includes(error.status)&&!['mutation_outcome_unknown','operation_unknown'].includes(error.code)){
      applyConversationRuntimeChoice(panel,previous);panel.runtimeSelected=previous.selected;
      if(!menu?.isConnected){
        if(S.conversationPanel===panel){render();toast('设置未能保存。仍使用上次保存的设置。','err','runtimeSelector.saveRejected');}
        return;
      }
      throw Object.assign(error,{runtimeRejected:true});
    }
    panel.runtimeUnconfirmed=true;
    if(S.conversationPanel===panel){
      const focus=document.getElementById('popmenu')?.contains(document.activeElement)||document.activeElement===document.body;
      closePop();render();
      if(focus)document.getElementById('conversation_runtime_recheck')?.focus({preventScroll:true});
    }
    setTimeout(()=>{if(S.conversationPanel===panel)void checkSavedConversationRuntime();},0);
  }finally{
    panel.runtimeSaving=false;
    if(generation===_workspaceBusinessGeneration&&S.conversationPanel===panel){
      runtimeSetBusy(['conversation_runtime','overview_runtime'],false);
      conversationSyncSendState('panel');
    }
  }
}
async function checkSavedConversationRuntime({refresh=false}={}){
  const panel=S.conversationPanel,generation=_workspaceBusinessGeneration,button=document.getElementById('conversation_runtime_recheck');
  if(!panel?.id||!refresh&&!panel.runtimeUnconfirmed||panel.runtimeSaving)return;
  panel.runtimeSaving=true;
  button?.setAttribute('aria-busy','true');button?.setAttribute('aria-disabled','true');
  try{
    const saved=await api(`/api/chat/${panel.id}`,undefined,undefined,{readCurrent:true});
    if(generation!==_workspaceBusinessGeneration)return;
    if(saved?.error||String(saved?.id)!==String(panel.id)||!Object.hasOwn(saved,'channel_id')||typeof saved.model!=='string'||typeof saved.reasoning_effort!=='string')throw Error('Unavailable conversation settings');
    panel.runtimeUnconfirmed=false;
    applyConversationRuntimeChoice(panel,saved);
    if(S.conversationPanel===panel){
      const focus=document.activeElement===button;render();
      if(focus)document.getElementById('conversation_runtime')?.focus({preventScroll:true});
    }
  }catch{
    if(generation===_workspaceBusinessGeneration&&S.conversationPanel===panel)
      toast('暂时无法读取已保存的设置。请重试。','err','runtimeSelector.recheckFailed');
  }finally{
    panel.runtimeSaving=false;
    button?.removeAttribute('aria-busy');button?.removeAttribute('aria-disabled');
    if(generation===_workspaceBusinessGeneration&&S.conversationPanel===panel)conversationSyncSendState('panel');
  }
}

async function conversationPanelRouteChanged(value){
  const panel=S.conversationPanel,split=String(value||"").indexOf("::");
  if(!panel||panel.busy||panel.loading||panel.runtimeSaving||panel.runtimeUnconfirmed||split<0)return;
  const id=String(value).slice(0,split),model=String(value).slice(split+2),channel=S.channels.find(item=>String(item.id)===id);
  if(!channel)return;
  const issue=agentSelectionIssue(channel.id,model);
  if(issue){openModelChannelGuide({issue,continuation:()=>{if(S.conversationPanel===panel)return conversationPanelRouteChanged(value);}});return;}
  await saveConversationRuntimeChoice(panel,{channel_id:channel.id,model,reasoning_effort:normalizedEffort(channel,model,panel.reasoning_effort)});
}

async function conversationPanelEffortChanged(value){
  const panel=S.conversationPanel;
  if(!panel||panel.busy||panel.loading||panel.runtimeSaving||panel.runtimeUnconfirmed)return;
  const channel=S.channels.find(item=>String(item.id)===String(panel.channel_id));
  await saveConversationRuntimeChoice(panel,{channel_id:panel.channel_id,model:panel.model,reasoning_effort:normalizedEffort(channel,panel.model,value)});
}

function conversationWorkspaceMain(options={}){
  const route=parseAppRoute(),newChat=route.kind==='chat-new'&&route.purpose!=='create-employee';
  const employee=RunTeamsAssetOverview.employeeEligible(S.conversationPanel)||bootSkeletonKind(route)==='employee-examples';
  const view=railConversation({...options,employee});
  return `<main class="conversation-workspace-main${employee?' is-employee-chat':newChat?' is-new-chat':''}" aria-label="对话工作区" data-app-i18n-aria-label="newConversation.workspace"><div class="conversation-main-frame">${view.replace('class="rail-assistant','class="rail-assistant conversation-main')}</div></main>`;
}

function conversationScrollNearBottom(scroll){
  // Allow rounding between fractional scrollTop and integer layout heights only.
  return !scroll||scroll.clientHeight<=0||scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<=1;
}

/* Local helpers compose existing host data and controls; no duplicate state. */
function conversationMessageDate(message,previous){
  if(message.role!=="user")return "";
  const date=docParseTime(message.ts),prior=docParseTime(previous?.ts);if(!date)return "";
  if(previous&&prior&&date.toDateString()===prior.toDateString()&&date-prior<30*60*1000)return "";
  const today=date.toDateString()===new Date().toDateString();
  const key=today?'conversationDetail.timelineToday':'conversationDetail.messageDate';
  const vars=today?{timeZh:conversationMessageTimeFormats.timeZh.format(date),timeEn:conversationMessageTimeFormats.timeEn.format(date)}:
    {dateZh:conversationMessageTimeFormats.dateZh.format(date),dateEn:conversationMessageTimeFormats.dateEn.format(date)};
  const fallback=today?`今天 ${vars.timeZh}`:vars.dateZh;
  return `<div class="conversation-date-divider" role="separator" data-app-i18n="${key}" data-app-i18n-vars="${esc(JSON.stringify(vars))}">${esc(globalThis.RunTeamsLocale?.t(key,vars,fallback)??fallback)}</div>`;
}
function conversationMessageIdentity(surface,options={}){return '';}
function conversationProgressLabel(label,waiting=false,key=""){
  // Keep the same phase when streaming or a surface refresh replaces this node.
  const clock=typeof document!=='undefined'&&Number.isFinite(document.timeline?.currentTime)?document.timeline.currentTime:Date.now(),delay=Math.round(clock%3000);
  return `<span class="${waiting?'cthinking-label ':''}conversation-progress-label" style="animation-delay:-${delay}ms"${key?` data-app-i18n="${esc(key)}"`:""}>${esc(label)}</span>`;
}
function conversationWaitingMarkup(label='',startedAt=Date.now(),key=''){
  const status=String(label||'正在思考'),statusKey=label?key:'conversationDetail.thinking';
  return `<div class="cthinking conversation-waiting" role="status" aria-live="polite" aria-label="${esc(status)}"${statusKey?` data-app-i18n-aria-label="${esc(statusKey)}"`:""} data-thinking-started-at="${Number(startedAt)||Date.now()}" data-thinking-label="${esc(status)}">${conversationProgressLabel(status,true,statusKey)}</div>`;
}
function conversationProviderError(message){
  const trace=message?.trace;
  if(message?.streaming||message?.stopped||message?.systemNotice?.code==='reply_stream_interrupted'||trace?.cancelled||
    trace?.providerError?.willRetry===true||!(trace?.failed||message?.ephemeral||message?.systemNotice))return null;
  return ['serverOverloaded','usageLimitExceeded'].includes(trace?.providerError?.code)?trace.providerError:null;
}
function conversationQuotaReset(message){
  const windows=message?.trace?.rateLimits||[];const blocked=windows.filter(w=>typeof w.usedPercent==='number'&&w.usedPercent>=100);
  if(!blocked.length||blocked.some(w=>typeof w.resetsAt!=='number'||!Number.isFinite(w.resetsAt)||w.resetsAt*1000<=Date.now()))return '';
  return Math.max(...blocked.map(w=>w.resetsAt))*1000;
}
function conversationQuotaDate(timestamp){
  return new Intl.DateTimeFormat(window.RunTeamsLocale?.language||'zh-CN',{month:'long',day:'numeric',hour:'numeric',minute:'2-digit'}).format(timestamp);
}
globalThis.RunTeamsLocale?.onChange(()=>{
  for(const node of document.querySelectorAll('[data-conversation-quota-reset]')){
    node.dataset.appI18nVars=JSON.stringify({date:conversationQuotaDate(Number(node.dataset.conversationQuotaReset))});
    window.RunTeamsLocale.apply(node);
  }
});
function conversationProviderNotice(message){
  const error=conversationProviderError(message);if(!error)return '';
  if(error.code==='serverOverloaded')return `<div class="conversation-provider-busy" role="status">${ICON('info')}<span data-app-i18n="conversationDetail.modelBusy">所选模型当前繁忙。请试试其他模型。</span></div>`;
  const reset=conversationQuotaReset(message),date=reset?conversationQuotaDate(reset):'';
  return `<div class="conversation-provider-quota" role="status"><strong data-app-i18n="conversationDetail.quotaUsed">Codex 使用额度已用完</strong>${reset?`<span data-conversation-quota-reset="${reset}" data-app-i18n="conversationDetail.quotaReset" data-app-i18n-vars="${esc(JSON.stringify({date}))}">额度将于 ${esc(date)} 重置。</span>`:''}</div>`;
}
function conversationProviderBanner(surface){
  const messages=surface==='panel'?S.conversationPanel?.messages:S.chatMsgs,last=messages?.[messages.length-1];
  return conversationProviderError(last)?.code==='usageLimitExceeded'?conversationProviderNotice(last):'';
}

function conversationMarkdown(value){
  const html=renderMarkdown(value,{replyFiles:true});if(!document.createElement)return html;
  const template=document.createElement('template');template.innerHTML=html;
  template.content.querySelectorAll('pre>code').forEach(code=>{
    const pre=code.parentElement,block=document.createElement('div'),bar=document.createElement('div');block.className='conversation-code-block';bar.className='conversation-code-toolbar';
    const label=document.createElement('span');label.textContent=(code.className.match(/language-([\w+-]+)/)||[])[1]||'';bar.appendChild(label);
    const copy=document.createElement('button');copy.type='button';copy.setAttribute('aria-label','复制代码');copy.setAttribute('onclick','copyConversationCode(this)');copy.textContent='复制';copy.dataset.appI18n='conversationDetail.copy';copy.dataset.appI18nAriaLabel='conversationDetail.copyCode';bar.appendChild(copy);
    pre.replaceWith(block);block.append(bar,pre);
    if(code.textContent.split('\n').length>13){block.classList.add('is-long');const toggle=document.createElement('button');toggle.type='button';toggle.className='conversation-code-expand';toggle.setAttribute('aria-expanded','false');toggle.setAttribute('onclick','toggleConversationCode(this)');toggle.dataset.appI18n='conversationDetail.expandCode';toggle.textContent='展开全部';block.appendChild(toggle);}
  });
  template.content.querySelectorAll('table').forEach(table=>{const wrap=document.createElement('div');wrap.className='conversation-table-scroll';wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','表格，横向滚动查看');table.replaceWith(wrap);wrap.appendChild(table);});
  return template.innerHTML;
}
function conversationCopied(button){
  if(!button||button.dataset.copied)return;
  const original=button.innerHTML,label=button.getAttribute('aria-label'),key=button.dataset.appI18nAriaLabel,textKey=button.dataset.appI18n;
  delete button.dataset.appI18n;
  button.innerHTML=ICON('check');button.setAttribute('aria-label','已复制');button.dataset.appI18nAriaLabel='conversationDetail.copied';button.dataset.copied='true';window.RunTeamsLocale?.apply(button);
  setTimeout(()=>{
    if(!button.isConnected)return;
    button.innerHTML=original;
    if(label===null)button.removeAttribute('aria-label');else button.setAttribute('aria-label',label);
    if(key)button.dataset.appI18nAriaLabel=key;else delete button.dataset.appI18nAriaLabel;
    if(textKey)button.dataset.appI18n=textKey;
    delete button.dataset.copied;window.RunTeamsLocale?.apply(button);
  },2000);
}
async function copyConversationCode(button){const text=button.closest('.conversation-code-block')?.querySelector('pre>code')?.textContent;if(text==null)return;try{await navigator.clipboard.writeText(text);conversationCopied(button);}catch(error){toast('无法复制。请手动选择要复制的文字。','err','conversationDetail.copyFailed');}}
function toggleConversationCode(button){const expanded=button.getAttribute('aria-expanded')!=='true';button.setAttribute('aria-expanded',String(expanded));button.dataset.appI18n=expanded?'conversationDetail.collapseCode':'conversationDetail.expandCode';button.textContent=expanded?'收起':'展开全部';globalThis.RunTeamsLocale?.apply(button);button.closest('.conversation-code-block').classList.toggle('is-expanded',expanded);}

/* Welcome shortcuts only insert visible text; the editor is the sole request. */
function conversationNewRoute(purpose=''){return purpose==='create-employee'?'/chat/new?purpose=create-employee':'/chat/new';}
function conversationNewWindowKey(purpose=''){return purpose==='create-employee'?'chat:new:create-employee':'chat:new';}
function conversationEmployeeCreation(panel=S.conversationPanel){return !!panel&&!panel.context?.source_pipeline_workspace&&!panel.context?.creator_local_source_id&&((conversationContextType(panel)==='general'&&conversationContext(panel).purpose==='create-employee')||conversationIs(panel,'worker','create'));}
function conversationHomeItems(panel=S.conversationPanel){
 if(conversationEmployeeCreation(panel))return [
  ['content','内容创作','创建一名内容创作员工，主要负责：','撰写文章、打磨文案，完成日常创作。','edit'],
  ['research','资料研究','创建一名研究助理，帮我研究以下主题：','查找资料、核对信息，整理研究结论。','search-rail'],
  ['analysis','数据分析','创建一名数据分析员工，帮我分析以下数据或问题：','整理数据、分析变化，生成清晰的报告。','file-table'],
 ];
 return [
 ['employee','创建员工','创建一名员工，帮我完成以下工作：','定义职责和工作方式，让 AI 负责一类工作。','users'],
 ['pipeline','新建团队','创建一个团队，处理以下工作：','安排员工岗位，让成员独立工作或相互交接。','flow'],
 ['resource','查找资源','查找适合以下工作的员工、技能或团队：','根据你的需求，查找合适的员工、技能或团队。','search-rail'],
];}
function conversationHomeAvailable(panel){return !!panel&&!panel.messages?.length&&!panel.work?.length&&!panel.busy&&!panel.context?.source_pipeline_workspace&&!conversationEmployeeGuidance(panel)&&(conversationContextType(panel)==='general'||conversationEmployeeCreation(panel));}
function conversationHomeInsertChoice(key){
 const panel=S.conversationPanel;if(S.conversationDebugType||!conversationHomeAvailable(panel))return;
 const employee=conversationEmployeeCreation(panel),prefix=employee?'employeeCreate':'newConversation';
 const choices=conversationHomeItems(panel).map(([name,,prompt])=>[name,prompt]);
 const entry=choices.find(([name])=>name===key);if(!entry)return;
 const prompt=globalThis.RunTeamsLocale?.t(`${prefix}.${key}Prompt`,{},entry[1])??entry[1];
 const prompts=choices.flatMap(([name,fallback])=>[fallback,...['zh-CN','en'].map(locale=>globalThis.RUNTEAMS_LOCALES?.[locale]?.[`${prefix}.${name}Prompt`])]).filter(Boolean);
 const box=document.getElementById('conversation_box'),draft=box?conversationInputValue(box):String(panel.input||''),text=draft.trimStart(),previous=prompts.find(value=>text.startsWith(value));
 const body=previous?text.slice(previous.length):draft,tail=body.trim()?body:'';
 const value=previous?prompt+tail:prompt+(tail?'\n'+tail:'');
 conversationPanelStarter(value,panel.example_materials||null);
}

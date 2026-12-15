/* Conversation messages: failures, app authorization, feedback, actions, local turns and live reply patching. */

function conversationMessageFailure(message,index,surface,chatId=null){
  const notice=message?.systemNotice,kind=notice?.kind;
  if(message?.streaming)return '';
  const provider=conversationProviderError(message);
  if(provider){
    const messages=surface==='panel'?S.conversationPanel?.messages:S.chatMsgs;
    // The displayed row may be projected from the session message. Its index still points to the source.
    if(provider.code==='usageLimitExceeded'&&(surface==='panel'||surface==='chat')&&messages?.length&&index===messages.length-1)return '';
    return conversationProviderNotice(message);
  }
  if(['plan_cancelled','work_state','action_result'].includes(kind))return '';
  const text=notice?.text||(message.ephemeral?message.text:'');
  if(!text)return '';
  const systemError=message.role!=='user'&&(kind==='error'||message.ephemeral);
  const noticeKey=conversationSystemNoticeKey(message);
  const upstream=systemError&&/^「(.+)」需要上游交付，请从上游岗位新建任务。$/u.exec(text);
  const occupied=systemError&&/^资源键「(.+)」只能由一张卡负责，已分给「(.+)」。$/u.exec(text);
  const key=noticeKey||message.errorLocaleKey||(upstream?'conversationDetail.pipelineUpstreamRequired':
   occupied?'conversationDetail.pipelineResourceAssigned':systemError?window.RunTeamsLocale?.errorKey?.(text):'');
  const vars=key==='conversationDetail.codexRunFailed'?conversationWorkInputErrorVars():
   key==='conversationDetail.pipelineUpstreamRequired'&&upstream?{name:upstream[1]}:
   key==='conversationDetail.pipelineResourceAssigned'&&occupied?{resource:occupied[1],task:occupied[2]}:null;
  const label=key?RunTeamsLocale.t(key,vars||{},text):text;
  return `<div class="conversation-system-error" role="status" aria-label="系统提示" data-app-i18n-aria-label="conversationDetail.systemNotice">${ICON('info')}<span${key?` data-app-i18n="${esc(key)}"`:""}${vars?` data-app-i18n-vars="${esc(JSON.stringify(vars))}"`:""}>${esc(label)}</span></div>`;
}

function conversationSystemNoticeKey(message){
  const notice=message.systemNotice;
  if(!notice||message.role==='user')return '';
  if(notice.code==='reply_stream_interrupted'||(notice.kind==='error'&&
     ['回复中断。请检查对话后再试。','Reply interrupted. Check the conversation before retrying.'].includes(notice.text)))
    return 'conversationDetail.replyInterrupted';
  if(notice.kind==='stopped'){
    if(notice.code==='response_generation_stopped')return 'conversationDetail.responseGenerationStopped';
    if(notice.code==null&&(notice.text==='回复已停止。'||notice.text==='Reply stopped.'))return 'conversationDetail.replyStopped';
  }
  if(notice.kind==='error'){
    if(notice.code==='pipeline_intake_contract_changed')return 'conversationDetail.pipelineContractChanged';
    if(notice.code==='invalid_work_input_envelope'||(notice.code==null&&message.metadata?.failed===true&&
      notice.text==='Codex 运行失败：工作输入只声明业务参数，不能再包一层任务信封'))return 'conversationDetail.codexRunFailed';
  }
  return '';
}

function conversationWorkInputErrorVars(){
  return {reason:RunTeamsLocale.t('conversationDetail.invalidWorkInputEnvelope')};
}

globalThis.RunTeamsLocale?.onChange(()=>{
  for(const node of document.querySelectorAll('.conversation-system-error [data-app-i18n="conversationDetail.codexRunFailed"]')){
    node.dataset.appI18nVars=JSON.stringify(conversationWorkInputErrorVars());
    RunTeamsLocale.apply(node);
  }
});

function conversationAppAuthorization(message,surface){
  const auth=message.trace?.employeeAppAuthorization;
  if(!auth||auth.state==='interrupted'||message.stopping||message.stopped||auth.state==='waiting'&&!message.streaming)return '';
  const {state,app,opened,url}=auth;
  const [label,detail]=state==='connected'?['已连接','']:
    state==='expired'?['授权超时','可重新发起授权，再继续刚才的任务。']:
    opened?['等待授权','已打开授权页，请在浏览器中确认。']:
    ['等待授权','请打开授权页，在浏览器中确认。'];
  const detailKey=state==='expired'?'expiredHint':opened?'openedHint':'waitingHint';
  const action=state==='waiting'?
    `<a class="agent-question-reopen" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${ICON('link')}<span data-app-i18n="conversationApp.${opened?'reopen':'open'}">${opened?'重新打开':'打开授权页'}</span></a>`:
    state==='expired'&&surface!=='mock'?
    `<button type="button" class="agent-question-reopen" data-authorization-app="${esc(app)}" onclick="conversationRetryAppAuthorization('${surface}',this)" data-app-i18n="conversationApp.retry">重新授权</button>`:'';
  return `<section class="agent-question-entry conversation-app-auth">
    <div class="conversation-app-auth-copy" role="status"><div class="conversation-app-auth-heading">${ICON(state==='connected'?'check':'link')}<strong>${esc(app)}</strong><span data-app-i18n="conversationApp.${state}">${label}</span></div>
    ${detail?`<p data-app-i18n="conversationApp.${detailKey}">${detail}</p>`:''}</div>${action}</section>`;
}

function conversationRetryAppAuthorization(surface,button){
  const app=button.dataset.authorizationApp;
  const input=conversationInputElement(surface);
  if(!app||!input)return;
  if(surface==='panel'?S.conversationPanel?.busy:S.chatBusy)
    return toast('请等员工完成当前工作后再试。','info','conversationDetail.retryBusy');
  if(conversationInputValue(input).trim()){
    input.focus();
    return toast('请先发送或清空当前草稿。','info','conversationApp.draft');
  }
  const fallback=`请重新连接 ${app}，授权后继续刚才的任务。`;
  _sendConversationText(surface,globalThis.RunTeamsLocale?.t('conversationApp.retryRequest',{app},fallback)||fallback);
}

// Keep terminal errors visible at the end of a long tool history.
function conversationTraceAndReply(message,trace,answer,notice){
  const interrupted=message.systemNotice?.kind==='runtime_interrupted'||(message.trace?.failed&&message.trace.steps?.length);
  return interrupted?trace+answer+notice:notice+trace+answer;
}

function botConversationBody(m,index,surface,chatId=null){
  const appCard=conversationAppAuthorization(m,surface);
  const waitingForAuthorization=appCard&&m.trace.employeeAppAuthorization.state==='waiting';
  const trace=waitingForAuthorization?'':agentTraceMarkup(agentTraceBesideReply(m.trace,m.text),!!m.streaming,surface,!!m.stopping,!!m.text,m.id||m.localId||`${surface}:${index}`);
  const answer=m.text?(typeof RunTeamsReplyContent!=='undefined'?RunTeamsReplyContent.markup(m.text,{key:[typeof workspaceAccountCacheToken==='function'?workspaceAccountCacheToken():'preview',chatId||conversationChatId(surface)||surface,m.localId||m.id||index].join(':'),streaming:!!m.streaming},conversationMarkdown):`<div class="cmessage-markdown">${conversationMarkdown(m.text)}</div>`):'';
  const work=Number(m.workReference)||0,link=work?`<p class="cmessage-markdown"><a href="#" onclick="event.preventDefault();workItemOpenTask(${work})">${esc(m.workTitle||'查看工作')}</a></p>`:'';
  const body=conversationTraceAndReply(m,trace,answer,conversationMessageFailure(m,index,surface,chatId));
  return `${body}${link}${appCard}${conversationQuestionCard(m,index,surface)}`;
}

async function copyConversationMessage(surface,index,button){const message=_conversationMsg(surface,index),text=String(message?.text||'');if(!text)return;try{await navigator.clipboard.writeText(message.role==='bot'&&typeof RunTeamsReplyContent!=='undefined'?RunTeamsReplyContent.plainText(text):text);conversationCopied(button);}catch(error){toast('无法复制。请手动选择要复制的文字。','err','conversationDetail.copyFailed');}}

function editConversationMessage(surface,index){const message=_conversationMsg(surface,index);if(!message)return;const panel=surface==="panel"?S.conversationPanel:null;if(panel?.localTurnRecovery)return toast("请先检查上一条消息。","info","conversationDetail.checkPreviousFirst");if(surface==="chat"?S.chatBusy:panel?.busy)return toast("请等助手完成当前工作后再编辑。","info","conversationDetail.editBusy");if(!message.id)return toast("这条消息尚未保存，暂时无法从这里重新开始。","info","conversationDetail.editUnsaved");confirmModal("从这条消息重新开始？","重新发送时，这条消息及后续对话会被替换。已执行的任务和团队，以及文件改动都会保留。",()=>{const capabilities=(message.capabilities||[]).map(item=>({...item})),restored=conversationDraftFromMessage(message.text,capabilities,message.metadata?.folder_refs),draft=restored.text,attachments=[...(message.attachments||[]).map(item=>({...item,localId:`rewind-${surface}-${item.id}`,reuseId:item.id})),...restored.folders];clearConversationAttachments(surface);setConversationAttachments(surface,attachments);setConversationCapabilities(surface,capabilities);setConversationDraftValue(surface,draft);if(surface==="panel"){panel.messages=panel.messages.slice(0,index);panel.editRewind={messageId:message.id};}else{S.chatMsgs=S.chatMsgs.slice(0,index);S.chatRewind={messageId:message.id};}render();toast("修改消息，然后重新发送。","info","conversationDetail.editReady");requestAnimationFrame(()=>{const box=conversationInputElement(surface);if(box){setConversationInputValue(box,draft,capabilities);box.focus();restoreConversationSelection(surface,draft.length);}});},false,{
  titleKey:"conversationDetail.rewindTitle",messageKey:"conversationDetail.rewindMessage",
  action:"编辑消息",actionKey:"conversationDetail.editMessage",cancelKey:"trash.cancel",closeKey:"conversationDetail.close"
});}

const conversationFeedbackWrites=new Set();
function conversationFeedbackLabelKey(rating,pending){return 'conversationDetail.'+(rating==='up'?'removeUp':rating==='down'?'removeDown':'rate')+(pending?'Pending':'');}
function conversationFeedbackValue(message){return ['up','down'].includes(message?.metadata?.response_feedback)?message.metadata.response_feedback:null;}
function conversationReplyFeedback(event,surface,index,messageId){
  event.stopPropagation();
  const message=_conversationMsg(surface,index),chatId=conversationChatId(surface);
  if(!message||Number(message.id)!==Number(messageId)||message.role!=='bot'||message.streaming||!deviceChatKnown(chatId))return;
  const scope=workspaceAccountCacheToken(),key=scope+':'+chatId+':'+message.id;
  if(conversationFeedbackWrites.has(key))return;
  const anchor=event.currentTarget,selected=conversationFeedbackValue(message);
  const save=rating=>saveConversationReplyFeedback(surface,chatId,message,rating,scope,anchor);
  if(selected)return save(null);
  openMenu(anchor,[{label:'回复优秀',labelKey:'conversationDetail.helpful',icon:'response-thumb-up',fn:()=>save('up')},
    {label:'回复不佳',labelKey:'conversationDetail.unhelpful',icon:'response-thumb-down',fn:()=>save('down')}],{variant:'railItem',placement:'above'});
}
async function saveConversationReplyFeedback(surface,chatId,message,rating,scope,anchor){
  const current=()=>scope===workspaceAccountCacheToken(),visible=()=>current()&&String(conversationChatId(surface))===String(chatId);
  if(!visible())return;
  const key=scope+':'+chatId+':'+message.id;if(conversationFeedbackWrites.has(key))return;
  const buttons=()=>[...new Set([anchor,...(visible()?Array.from(document.querySelectorAll?.('[data-response-feedback-message]')||[]).filter(button=>String(button.dataset.responseFeedbackMessage)===String(message.id)&&String(button.dataset.responseFeedbackChat)===String(chatId)):[])])];
  conversationFeedbackWrites.add(key);anchor.disabled=true;anchor.setAttribute('aria-busy','true');
  try{
    const result=await api(`/api/chat/${chatId}/message-feedback`,'POST',{message_id:Number(message.id),rating});
    if(!current())return;
    if(result.error)throw Object.assign(Error(result.error),{feedbackRejected:true});
    if(Number(result.message_id)!==Number(message.id)||result.rating!==rating)throw Error('回复评价尚未确认');
    const apply=target=>{target.metadata={...(target.metadata||{})};if(rating)target.metadata.response_feedback=rating;else delete target.metadata.response_feedback;if(result.case?.case_id)target.metadata.response_feedback_case=result.case;};
    apply(message);
    if(visible()){
      const messages=surface==='panel'?S.conversationPanel?.messages:S.chatMsgs;
      const latest=messages?.find(row=>String(row.id)===String(message.id));if(latest)apply(latest);
      const label=(rating==='up'?'取消回复优秀评价':rating==='down'?'取消回复不佳评价':'评价回复')+(result.case?.sync_status==='pending'?'，案例待上传':'');
      const labelKey=conversationFeedbackLabelKey(rating,result.case?.sync_status==='pending');
      for(const button of buttons()){
        button.dataset.appI18nTitle=labelKey;button.dataset.appI18nAriaLabel=labelKey;
        button.innerHTML=ICON('response-thumb-'+(rating||'mixed'));button.title=label;button.setAttribute('aria-label',label);button.setAttribute('aria-pressed',String(!!rating));
        if(rating)button.removeAttribute('aria-haspopup');else button.setAttribute('aria-haspopup','menu');
        window.RunTeamsLocale?.apply(button);
      }
    }
  }catch(error){if(visible())toast(error.feedbackRejected?'无法保存评价。请重试。':'无法确认评价是否已保存。请刷新对话后查看。','err',error.feedbackRejected?'conversationDetail.feedbackFailed':'conversationDetail.feedbackUnconfirmed');}
  finally{conversationFeedbackWrites.delete(key);for(const button of buttons())if(button.isConnected){button.disabled=false;button.removeAttribute('aria-busy');}}
}

const conversationMessageTimeFormats={
  timeZh:new Intl.DateTimeFormat('zh-CN',{timeStyle:'short'}),
  timeEn:new Intl.DateTimeFormat('en',{timeStyle:'short'}),
  dateZh:new Intl.DateTimeFormat('zh-CN',{dateStyle:'long',timeStyle:'short'}),
  dateEn:new Intl.DateTimeFormat('en',{dateStyle:'long',timeStyle:'short'})
};

function conversationMessageActions(message,index,surface,options={}){
  if(message.workNotice||message.streaming)return "";
  // Preserve the reply's position when the server acknowledges the user message.
  if(message.state==="sending")return options.user?'<div class="cmessage-actions" aria-hidden="true"></div>':"";
  const copy=message.text?`<button type="button" title="复制" data-app-i18n-title="conversationDetail.copy" aria-label="复制消息" data-app-i18n-aria-label="conversationDetail.copyMessage" onclick="copyConversationMessage('${surface}',${index},this)">${ICON("message-copy")}</button>`:"",
    edit=options.user?`<button type="button" title="编辑并重新发送" data-app-i18n-title="conversationDetail.editResend" aria-label="编辑并重新发送" data-app-i18n-aria-label="conversationDetail.editResend" onclick="editConversationMessage('${surface}',${index})">${ICON("message-edit")}</button>`:"";
  const date=docParseTime(message.ts);
  let time="";
  if(date){
    const vars=Object.fromEntries(Object.entries(conversationMessageTimeFormats).map(([key,formatter])=>[key,formatter.format(date)]));
    time=`<time class="cmessage-time" datetime="${esc(date.toISOString())}" title="${esc(vars.dateZh)}" aria-label="${esc('发送于 '+vars.dateZh)}" data-app-i18n="conversationDetail.messageClock" data-app-i18n-title="conversationDetail.messageDate" data-app-i18n-aria-label="conversationDetail.messageTime" data-app-i18n-vars="${esc(JSON.stringify(vars))}">${esc(vars.timeZh)}</time>`;
  }
  const rating=conversationFeedbackValue(message),chatId=conversationChatId(surface),
    rateable=!options.user&&message.role==='bot'&&message.id&&message.text&&!message.ephemeral&&!message.systemNotice&&typeof deviceChatKnown==='function'&&deviceChatKnown(chatId),
    label=(rating==='up'?'取消回复优秀评价':rating==='down'?'取消回复不佳评价':'评价回复')+(message.metadata?.response_feedback_case?.sync_status==='pending'?'，案例待上传':''),
    labelKey=conversationFeedbackLabelKey(rating,message.metadata?.response_feedback_case?.sync_status==='pending'),
    busy=rateable&&conversationFeedbackWrites.has(workspaceAccountCacheToken()+':'+chatId+':'+message.id),
    feedback=rateable?`<button type="button" data-response-feedback-message="${Number(message.id)}" data-response-feedback-chat="${esc(chatId)}" title="${label}" aria-label="${label}" data-app-i18n-title="${labelKey}" data-app-i18n-aria-label="${labelKey}" aria-pressed="${!!rating}" ${rating?'':'aria-haspopup="menu"'} ${busy?'disabled aria-busy="true"':''} onclick="conversationReplyFeedback(event,'${surface}',${index},${Number(message.id)})">${ICON('response-thumb-'+(rating||'mixed'))}</button>`:"";
  return copy||edit||time?`<div class="cmessage-actions" role="toolbar" aria-label="消息操作" data-app-i18n-aria-label="conversationDetail.actions">${options.user?time:""}${copy}${edit}${feedback}${options.user?"":time}</div>`:"";
}

function conversationFailureCopy(text,copyOverride=''){
  const raw=String(text||"").trim();
  let copy="这次没有完成，请重试。";
  if(copyOverride)copy=copyOverride;else if(/本地服务(?:没有返回结果|没有响应)|connection refused|ECONNREFUSED/i.test(raw))copy="暂时无法连接服务，请稍后重试。";
  else if(/用量已达上限|rate.?limit|quota|429/i.test(raw))copy="当前模型暂时无法继续，请稍后重试或换个模型。";
  else if(/响应超时|timed?\s*out|timeout/i.test(raw))copy="等待时间过长，请重试。";
  else if(/连接暂时中断|network|fetch failed/i.test(raw))copy="连接已中断，回复未生成完整。";
  else if(/未登录|需要登录|认证失败|unauthori[sz]ed|invalid.api.key/i.test(raw))copy="模型连接需要重新登录，请检查设置。";
  else if(raw&&raw.length<=80&&!/[\n{}\[\]\/\\]|(?:Error|Exception|Traceback|http|api|cli|token|model_id)/i.test(raw))copy=raw;
  return `${esc(copy)}${raw&&raw!==copy?`<span class="cerror-details"><code translate="no">${esc(raw)}</code></span>`:""}`;
}

function conversationConfirmedReply(messages,sent,turnMessages=[]){
  const index=messages.findIndex(message=>message.role==='user'&&sent.id!=null&&String(message.id)===String(sent.id));
  if(index<0)return null;
  const turnUsers=new Set(turnMessages.filter(message=>message.role==='user').map(message=>String(message.id)));
  for(const message of messages.slice(index+1)){
    if(message.role==='user'){
      if(message.metadata?.question_request_id||turnUsers.has(String(message.id)))continue;
      break;
    }
    if(message.id&&(message.trace?.complete===true||message.metadata?.trace?.complete===true||
      message.systemNotice?.kind==='runtime_interrupted'||message.stopped))return message;
  }
  return null;
}

function finalizeInterruptedAgentReply(message){
  if(!message.text?.trim())return false;
  message.streaming=false;
  message.stopping=false;
  message.systemNotice={kind:'runtime_interrupted',code:'reply_stream_interrupted',text:'回复中断。请检查对话后再试。'};
  Object.assign(message.trace,{complete:true,failed:true,finishedAt:Date.now()});
  return true;
}

function conversationRetainInterruptedReply(messages,live,reply){
  if(live?.systemNotice?.code!=='reply_stream_interrupted')return;
  if(!reply){messages.push(live);return;}
  if(!reply.stopped&&(reply.trace?.failed||reply.systemNotice?.kind==='runtime_interrupted')){
    if(!reply.text||live.text.startsWith(reply.text))reply.text=live.text;
    if(!reply.systemNotice?.text)reply.systemNotice=live.systemNotice;
  }
}

function conversationReadAfterTurnFailure(saved,current,sent,live){
  if(saved.error||!Array.isArray(saved.messages)||sent.id!=null&&!saved.messages.some(message=>message.role==='user'&&String(message.id)===String(sent.id)))
    throw Error(saved.error||'Conversation history unavailable');
  const messages=saved.messages.map(storedConversationMessage);
  const turnMessages=current.slice(current.indexOf(sent),current.indexOf(live));
  conversationRetainInterruptedReply(messages,live,conversationConfirmedReply(messages,sent,turnMessages));
  return messages;
}

function conversationLocalTurnMarkup(recovery){
  if(!recovery)return "";
  const {checking,absent}=recovery;
  const [key,copy]=checking?["employeeWork.checkingMessage","正在读取上一条消息"]
    :absent?["conversationDetail.previousNotSent","上一条消息未发送。当前草稿已保留。"]
    :recovery.readFailed?["employeeWork.messageCheckFailed","无法读取上一条消息。"]
    :recovery.accepted?["conversationDetail.previousReplyPending","上一条消息已发送，回复尚未确认。"]
    :["employeeWork.sendingUnconfirmed","尚未确认上一条消息是否已发送。"];
  const status=`<span role="status" data-app-i18n="${key}">${copy}</span>`;
  const actions=absent
    ?`<button type="button" class="btn ghost sm" data-recovery-action="restore" data-app-i18n="conversationDetail.restorePreviousDraft" onclick="checkConversationLocalTurn(this)">恢复原草稿</button>
       <button type="button" class="btn ghost sm" data-recovery-action="discard" data-app-i18n="conversationDetail.discardPreviousDraft" onclick="checkConversationLocalTurn(this)">舍弃原草稿</button>`
    :`<button type="button" class="btn ghost sm" data-recovery-action="check" aria-disabled="${!!checking}" data-app-i18n="employeeWork.checkMessage" onclick="checkConversationLocalTurn(this)">重试</button>`;
  return `<div class="creator-send-pending" data-local-turn-recovery="${esc(recovery.operationId)}">${status}${actions}</div>`;
}

async function checkConversationLocalTurn(button){
  const panel=S.conversationPanel,recovery=panel?.localTurnRecovery;
  if(!recovery||panel.busy||recovery.checking||button&&(!button.isConnected
    ||button.closest("[data-local-turn-recovery]")?.dataset.localTurnRecovery!==recovery.operationId))return;
  const generation=conversationQueueGeneration(),action=button?.dataset.recoveryAction;
  const current=()=>conversationQueueGeneration()===generation&&panel.localTurnRecovery===recovery;
  const visible=()=>S.conversationPanel===panel;
  const notice=()=>document.querySelector("[data-local-turn-recovery]");
  const updateNotice=()=>{
    if(!visible())return;
    const old=notice(),action=old?.contains(document.activeElement)&&document.activeElement.dataset.recoveryAction;
    if(!old)return;
    old.outerHTML=conversationLocalTurnMarkup(recovery);
    const next=notice();
    RunTeamsLocale.apply(next);
    if(action)(next.querySelector(`[data-recovery-action="${action}"]`)||next.querySelector("button"))?.focus({preventScroll:true});
  };
  if(!recovery.absent){
    recovery.checking=true;updateNotice();
    try{
      const saved=await api(`/api/chat/${panel.id}?withdrawal_operation_id=${encodeURIComponent(recovery.operationId)}`,"GET",undefined,{readCurrent:true});
      if(!current())return;
      if(!Array.isArray(saved.messages)||typeof saved.active_turn?.active!=="boolean")throw new Error("Invalid conversation history");
      recovery.readFailed=false;
      if(saved.turn_withdrawal?.withdrawn){
        panel.messages=saved.messages.map(storedConversationMessage);
        if(recovery.queuedId)conversationQueueAccepted('panel',panel,recovery.queuedId);
        restoreConversationSendDraft('panel',panel,saved.turn_withdrawal.withdrawn);
        delete panel.localTurnRecovery;
        captureConversationPanelDraft({panel,fromState:true});
        if(visible()){render();conversationInputElement('panel')?.focus();}
        return;
      }
      const matches=message=>message.metadata?.local_turn_id===recovery.operationId;
      const user=saved.messages.find(message=>message.role==="user"&&matches(message));
      const reply=saved.messages.find(message=>message.role==="bot"&&matches(message));
      if(!user&&(recovery.accepted||saved.active_turn.active))return;
      const partial=recovery.interruptedReply&&panel.messages.find(message=>message.localId===recovery.interruptedReply);
      panel.messages=saved.messages.map(storedConversationMessage);
      if(user)conversationRetainInterruptedReply(panel.messages,partial,panel.messages.find(message=>message.id===reply?.id));
      panel.draft=saved.draft||panel.draft;
      panel.identity=saved.context?.identity||panel.identity;
      panel.status=saved.status||panel.status;
      if(user&&!recovery.accepted){
        recovery.accepted=true;
        if(recovery.queuedId){conversationQueueAccepted("panel",panel,recovery.queuedId);delete recovery.queuedId;}
        else panel.editRewind=null;
        recovery.draft?.attachments.forEach(item=>{if(item.preview)URL.revokeObjectURL(item.preview);});
        recovery.draft=null;
      }else if(!user){
        recovery.absent=true;
        const queued=panel.messageQueue?.items.find(item=>item.id===recovery.queuedId);
        if(queued){queued.uncertain=false;conversationQueueSave("panel",panel);}
      }
      recovery.hasReply=!!reply;
    }catch(error){
      if(current())recovery.readFailed=true;
      return;
    }finally{
      recovery.checking=false;
      if(current())updateNotice();
    }
  }
  if(!current())return;
  const editor=visible()?conversationInputElement("panel"):null;
  const active=document.activeElement,editorFocused=active===editor,buttonFocused=notice()?.contains(active);
  const selection=editorFocused?conversationSelectionOffsets(editor):null;
  const draft=recovery.absent?recovery.draft:null;
  const hasDraft=!!(panel.input?.trim()||panel.attachments?.length||panel.capabilities?.length||panel.example_materials);
  if(draft&&action!=="discard"&&hasDraft){
    if(action==="restore")toast("请清空当前草稿后再恢复原草稿。","info","conversationDetail.clearBeforeRestore");
  }else if(recovery.absent||recovery.hasReply){
    if(draft&&action!=="discard"){
      const {missingAttachments,...restored}=draft;
      Object.assign(panel,restored);
      if(missingAttachments&&visible())toast("部分附件需要重新添加。","info","conversationDetail.restorePreviousAttachments");
    }
    else if(draft){
      draft.attachments.forEach(item=>{if(item.preview)URL.revokeObjectURL(item.preview);});
      panel.editRewind=null;
    }
    delete panel.localTurnRecovery;
  }
  captureConversationPanelDraft({panel,fromState:true});
  if(visible()){
    render();
    const box=conversationInputElement("panel");
    if(editorFocused||buttonFocused&&!panel.localTurnRecovery)box?.focus({preventScroll:true});
    else if(buttonFocused){
      const next=notice();
      (next?.querySelector(`[data-recovery-action="${action}"]`)||next?.querySelector("button"))?.focus({preventScroll:true});
    }
    if(selection)restoreConversationSelection("panel",selection.start,selection.end);
    if(recovery.hasReply){RunTeamsAssetOverview.refreshKnowledgeAfterTurn(panel);void syncConversationWork(true);}
  }
}

function retryFailedConversationMessage(surface,index){
  const panel=surface==="panel"?S.conversationPanel:null,messages=surface==="panel"?(panel?.messages||[]):S.chatMsgs;
  if(surface==="panel"?panel?.busy:S.chatBusy)return toast("助手完成当前工作后再试","info","conversationDetail.retryBusy");
  const failed=messages[index];if(!failed||!failed.ephemeral)return toast("这条失败记录已经更新","info","conversationDetail.retryStale");
  if(failed.retryDraft){const retry=failed.retryDraft;clearConversationAttachments(surface);setConversationAttachments(surface,(retry.attachments||[]).slice());setConversationCapabilities(surface,(retry.capabilities||[]).map(item=>({...item})));setConversationDraftValue(surface,retry.text||"");messages.splice(index,1);render();requestAnimationFrame(()=>conversationSubmit(surface,()=>(surface==="panel"?sendConversationPanel():sendChat())));return;}
  // A rejected preflight has no persisted user message; preserve the restored draft.
  if(!failed.retryAccepted&&!failed.ts&&(surface==="panel"?panel?.input:S.chatDraft)){messages.splice(index,1);render();requestAnimationFrame(()=>conversationSubmit(surface,()=>(surface==="panel"?sendConversationPanel():sendChat())));return;}
  let userIndex=index-1;while(userIndex>=0&&messages[userIndex]?.role!=="user")userIndex--;
  if(userIndex<0){messages.splice(index,1);render();requestAnimationFrame(()=>conversationSubmit(surface,()=>(surface==="panel"?sendConversationPanel():sendChat())));return;}
  const message=messages[userIndex],capabilities=(message.capabilities||[]).map(item=>({...item})),restored=conversationDraftFromMessage(message.text,capabilities,message.metadata?.folder_refs),draft=restored.text,attachments=[...(message.attachments||[]).map(item=>({...item,localId:`retry-${surface}-${item.id||userIndex}`,reuseId:item.id})),...restored.folders];
  clearConversationAttachments(surface);setConversationAttachments(surface,attachments);setConversationCapabilities(surface,capabilities);setConversationDraftValue(surface,draft);
  if(surface==="panel"){panel.messages=panel.messages.slice(0,userIndex);panel.editRewind=message.id?{messageId:message.id}:null;panel.input=draft;}
  else{S.chatMsgs=S.chatMsgs.slice(0,userIndex);S.chatRewind=message.id?{messageId:message.id}:null;S.chatDraft=draft;}
  render();requestAnimationFrame(()=>conversationSubmit(surface,()=>(surface==="panel"?sendConversationPanel():sendChat())));
}

function conversationMessages(messages,options={}){
  const chatId=options.chatId,surface=options.surface||"chat",showActions=options.showActions!==false;
  let previous=null,hasUser=false;
  return (messages||[]).map((m,displayIndex)=>{
    const index=m.originalIndex??displayIndex,failure=m.role==='user'?'':conversationMessageFailure(m,index,surface,chatId);
    if(m.role==='bot'&&!m.text&&!m.streaming&&!m.ephemeral&&!m.workReference&&!failure&&!agentTraceHasDetails(m.trace)&&!m.trace?.employeeAppAuthorization&&!(m.trace?.requests||[]).length&&!m.stopped&&!m.trace?.cancelled)return '';
    const date=conversationMessageDate(m,hasUser?previous:null);if(m.role==="user")hasUser=true;if(!m.transientQuestionSegment&&!['debug','debug-draft'].includes(m.role))previous=m;
    if(m.role==="debug")return `<div class="conversation-debug-state-label" role="separator"><span>${esc(m.text)}</span></div>`;
    if(m.role==="user"){
      const capabilities=m.capabilities||[],{text,paths}=conversationSplitFolders(m.text,m.metadata?.folder_refs);
      const files=chatMessageAttachments([...(m.attachments||[]),...paths.map(path=>({kind:"folder_path",path,name:conversationFolderName(path)}))],chatId,m.state==="sending");
      const extensions=chatMessageCapabilities(capabilities),summary=m.metadata?.question_summary;
      const content=[
        summary?`<div class="cmessage-question-summary" title="${esc(summary)}">${esc(summary)}</div>`:"",
        text?`<div class="cmessage-text">${chatMessageText(text,capabilities)}</div>`:"",
        extensions?`<div class="cmessage-context">${extensions}</div>`:""
      ].join("");
      const bubble=content?`<div class="cbubble ${extensions?"has-context":"text-only"}">${content}</div>`:"";
      return `${date}<div class="cmsg user ${esc(m.state||'')}" role="article" aria-label="你的消息" data-app-i18n-aria-label="conversationDetail.userMessage" ${m.localId?`data-local-message="${esc(m.localId)}"`:""}><div class="cmessage-stack">${files}${bubble}${showActions?conversationMessageActions(m,index,surface,{user:true}):""}</div></div>`;
    }
    const waiting=!!m.streaming&&!m.text&&!agentTraceHasDetails(m.trace,m.streaming)&&!(m.trace?.requests||[]).some(item=>item.status==='pending'),identity=conversationMessageIdentity(surface,{waiting});
    if(m.ephemeral){
      const unconfirmed=typeof m.retryAccepted==='boolean';
      const answer=m.systemNotice&&m.text?`<div class="cmessage-markdown">${conversationMarkdown(m.text)}</div>`:'';
      const body=conversationTraceAndReply(m,agentTraceMarkup(m.trace,false),answer,failure);
      return `<div class="cmsg bot" ${unconfirmed?'data-reply-unknown="true"':''} role="article" aria-label="${unconfirmed?'回复结果待确认':'回复失败'}" data-app-i18n-aria-label="conversationDetail.${unconfirmed?'replyUnknown':'replyFailed'}">${identity}<div class="cmessage-stack"><div class="cbubble">${body}</div></div></div>`;
    }
    return `<div data-reply-chat="${Number(chatId||conversationChatId(surface))||''}" class="cmsg bot${m.streaming?' streaming':''}${waiting?' is-waiting':''}" role="article" aria-label="${m.systemNotice&&!m.text?'系统提示':'助手消息'}" data-app-i18n-aria-label="conversationDetail.${m.systemNotice&&!m.text?'systemNotice':'assistantMessage'}" ${m.localId?`data-live-agent="${esc(m.localId)}"`:''}>${identity}<div class="cmessage-stack"><div class="cbubble">${botConversationBody(m,index,surface,chatId)}</div>${showActions?conversationMessageActions(m,index,surface):''}</div></div>`;
  }).join("");
}

function conversationThinkingElapsed(startedAt){const started=Number(startedAt)||Date.now(),seconds=Math.max(0,Math.floor((Date.now()-started)/1000));return {seconds,label:`正在处理 ${agentTraceDuration({durationSec:seconds})}`};}

function refreshSentConversationMessage(message,index,surface,chatId){
  const row=document.querySelector(`[data-local-message="${message.localId}"]`);
  if(!row||index<0)return;
  const template=document.createElement("template");
  template.innerHTML=conversationMessages([{...message,originalIndex:index}],{chatId,surface});
  const replacement=template.content.querySelector("[data-local-message]");
  row.replaceWith(replacement);
  RunTeamsLocale.apply(replacement);
}

/* The turn's reply is done; the panel stays busy only while follow-up reads finish. */
function conversationReplyFinished(messages){
  const last=(messages||[]).at(-1);
  return last?.role==='bot'&&!last.streaming&&last.trace?.complete===true;
}

function conversationThinking(label="",startedAt=Date.now()){
  const surface=S.conversationPanel?"panel":"chat";
  return `<div class="cmsg bot thinking is-waiting">${conversationMessageIdentity(surface,{waiting:true})}<div class="cmessage-stack"><div class="cbubble">${conversationWaitingMarkup(label,startedAt)}</div></div></div>`;
}

function liveAgentMessageRenderKey(message){const trace=message.trace||{};return JSON.stringify([message.text||"",message.systemNotice||null,!!message.streaming,!!message.stopped,!!message.stopping,trace.current||"",trace.currentKey||"",trace.runtimeStatus||null,trace.providerError||null,trace.rateLimits||[],!!trace.complete,!!trace.cancelled,trace.reasoning||"",trace.plan||"",trace.steps||[],trace.activity||[],trace.requests||[],trace.employeeAppAuthorization||null,message.questionDraft||null,message.applied||[]]);}

function conversationPatchMarkdown(parent,fresh){
  let current=parent.firstChild;
  for(const next of [...fresh.childNodes]){
    if(!current){parent.append(next);continue;}
    const following=current.nextSibling;
    if(!current.isEqualNode(next)){
      if(current.nodeType!==next.nodeType||current.nodeName!==next.nodeName)current.replaceWith(next);
      else if(current.nodeType!==Node.ELEMENT_NODE)current.nodeValue=next.nodeValue;
      else{
        for(const name of current.getAttributeNames())if(!next.hasAttribute(name))current.removeAttribute(name);
        for(const {name,value} of next.attributes)if(current.getAttribute(name)!==value)current.setAttribute(name,value);
        conversationPatchMarkdown(current,next);
      }
    }
    current=following;
  }
  while(current){const following=current.nextSibling;current.remove();current=following;}
}

function conversationPatchLiveAgentBody(row,html){
  const template=document.createElement('template');template.innerHTML=html;
  const markdownSelector='div.cmessage-markdown';
  const previous=[...row.children];
  const markdown=previous.filter(node=>node.matches(markdownSelector));
  const views=new Map(previous.filter(node=>node.dataset.replyView).map(node=>[node.dataset.replyView,node]));
  let index=0;
  const desired=[...template.content.children].map(next=>{
    if(next.matches(markdownSelector)){
      const live=markdown[index++];
      if(live){conversationPatchMarkdown(live,next);return live;}
    }
    // A stable view token owns the mounted widget and its interaction state.
    return views.get(next.dataset.replyView)||next;
  });
  const keep=new Set(desired);
  for(const child of [...row.childNodes])if(!keep.has(child))child.remove();
  let current=row.firstChild;
  for(const child of desired){
    if(child===current)current=current.nextSibling;
    else row.insertBefore(child,current);
  }
  window.RunTeamsReplyContent?.mountReady(row);
}

function refreshLiveAgentMessage(message,surface,panel=null){
  if(typeof refreshRailChatActivity==='function')refreshRailChatActivity();
  const key=message.localId;if(_liveAgentRenderPending.has(key))return;_liveAgentRenderPending.add(key);
  requestAnimationFrame(()=>{
    if(typeof RunTeamsEmployeeDirectory!=='undefined')RunTeamsEmployeeDirectory.paintStatus?.();
    if(typeof botListPaintActivity==='function')botListPaintActivity(panel);
    _liveAgentRenderPending.delete(key);const visible=surface!=="panel"||!panel||S.conversationPanel===panel,scroll=visible&&surface==="panel"?document.getElementById("conversation_scroll"):null,followLatest=conversationScrollNearBottom(scroll),row=visible?document.querySelector(`[data-live-agent="${key}"] .cbubble`):null,renderKey=liveAgentMessageRenderKey(message),messages=panel?(panel.messages||[]):(S.chatMsgs||[]),messageIndex=messages.indexOf(message);
    if(row&&row.__liveAgentRenderKey!==renderKey){
      const processState=conversationCaptureProcessState(row);
      const active=document.activeElement,card=row.querySelector('.agent-question-card'),sameFocus=card?.contains(active),controls=card?[...card.querySelectorAll('button,textarea')]:[],focusIndex=sameFocus?controls.indexOf(active):-1,selection=sameFocus&&['TEXTAREA','INPUT'].includes(active.tagName)?[active.selectionStart,active.selectionEnd]:null,oldQuestion=card?.dataset.questionId,oldPage=card?.dataset.questionPage;
      conversationPatchLiveAgentBody(row,botConversationBody(message,messageIndex,surface));
      conversationRestoreProcessState(row,processState);
      // The reply is final here; its actions must not wait for the list reads that end the send.
      const stack=row.parentElement;
      if(!message.streaming&&stack&&!stack.querySelector('.cmessage-actions'))stack.insertAdjacentHTML('beforeend',conversationMessageActions(message,messageIndex,surface));
      const waiting=!!message.streaming&&!message.text&&!agentTraceHasDetails(message.trace,message.streaming)&&!(message.trace?.requests||[]).some(item=>item.status==='pending'),article=row.closest('.cmsg');article?.classList.toggle('is-waiting',waiting);article?.classList.toggle('streaming',!!message.streaming);
      const nextCard=row.querySelector('.agent-question-card');
      if(nextCard&&sameFocus&&oldQuestion===nextCard.dataset.questionId&&oldPage===nextCard.dataset.questionPage){const control=nextCard.querySelectorAll('button,textarea')[focusIndex];control?.focus({preventScroll:true});if(selection&&['TEXTAREA','INPUT'].includes(control?.tagName))control.setSelectionRange(...selection);}
      else if(nextCard&&(sameFocus||!oldQuestion&&(!active||active===document.body||active.id==='conversation_box'||active.id==='cbox')))nextCard.querySelector('[role="radio"],[role="checkbox"],textarea,input')?.focus({preventScroll:true});
      row.__liveAgentRenderKey=renderKey;
    }else if(!row&&visible)render();
    if(visible)conversationRefreshQuestionDock(surface);
    if(surface==="panel"){if(!visible)return;if(followLatest)scrollConversationPanel();else syncConversationScrollState(scroll);}else scrollChat();
  });
}

function conversationResultText(live,result){
  if(result.system_notice?.code==='response_generation_stopped'&&result.reply==='')return live.text;
  return typeof result.reply==='string'?result.reply:live.text;
}

function finalizeStoppedAgentMessage(message,ordinaryChat=false){if(!message)return;const trace=message.trace||(message.trace=newAgentTrace());message.text=message.text||"";message.systemNotice={kind:"stopped",text:"已停止。",...(ordinaryChat?{code:"response_generation_stopped"}:{})};message.streaming=false;message.stopped=true;message.stopping=false;trace.complete=true;trace.cancelled=true;setAgentTraceCurrent(trace,"已停止");trace.finishedAt=Date.now();(trace.steps||[]).forEach(step=>{if(step.status==="running")step.status="cancelled";});}

function stopLiveAgentMessageImmediately(messages){const message=[...(messages||[])].reverse().find(item=>item&&item.role!=="user"&&item.streaming);if(!message)return null;const snapshot={message,text:message.text,streaming:message.streaming,stopped:message.stopped,stopping:message.stopping,trace:JSON.parse(JSON.stringify(message.trace||newAgentTrace()))};message.stopping=true;setAgentTraceCurrent(message.trace,"正在停止");return snapshot;}

function restoreOptimisticallyStoppedMessage(snapshot){if(!snapshot?.message)return;const message=snapshot.message;message.text=snapshot.text;message.streaming=snapshot.streaming;message.stopped=snapshot.stopped;message.stopping=snapshot.stopping;message.trace=snapshot.trace;}

function _sendConversationText(surface,text){
  if(surface==="mock")return;
  ;
  if(surface==="chat"){S.chatDraft=text;const box=document.getElementById("cbox");if(box)setConversationInputValue(box,text,S.chatCapabilities);conversationSubmit(surface,()=>sendChat());return;}
  const panel=S.conversationPanel;if(!panel||panel.busy)return;panel.input=text;const box=document.getElementById("conversation_box");if(box)setConversationInputValue(box,text,panel.capabilities||[]);conversationSubmit(surface,()=>sendConversationPanel());
}

function _conversationMsg(surface,index){const msgs=(surface==="chat"?S.chatMsgs:(S.conversationPanel&&S.conversationPanel.messages));return msgs&&msgs[index];}

function chatModelItems(){
  return runtimeModelListItems(RunTeamsModelChannels.selectableChannels(S));
}

function chatRouteValue(cfg){ const c=cfg&&S.channels.find(x=>String(x.id)===String(cfg.channel_id));return cfg&&cfg.channel_id!=null&&cfg.model?String(cfg.channel_id)+"::"+effectiveModelValue(c,cfg.model):""; }

function chatAttachmentUrl(item,chatId=S.chatId){ if(item.kind==="local_asset")return "";return item.preview||((chatId&&chatId!=="new"&&item.id)?`/api/chat/${chatId}/attachment/${item.id}`:""); }

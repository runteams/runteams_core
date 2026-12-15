/* Questions an employee asks during a turn: the question dock, answers and detached interactions. */

function conversationApplyInteractionEvent(message,event){
  const trace=message.trace||(message.trace=newAgentTrace());
  if(event.kind==='runtime_status'){
    if(event.active)trace.runtimeStatus={phase:event.phase,id:event.id};
    else if(trace.runtimeStatus?.id===event.id){trace.runtimeStatus=null;setAgentTraceCurrent(trace,'');}
    return true;
  }
  if(event.kind==='employee_app_authorization'){
    try{
      const url=new URL(event.url);
      if(['https://connect.composio.dev','https://app.composio.dev'].includes(url.origin)&&
         url.pathname.startsWith('/link/')&&!url.username&&!url.password&&typeof event.app==='string')
        trace.employeeAppAuthorization={id:event.id,app:event.app,url:url.href,state:'waiting',opened:event.opened===true};
    }catch{}
    return true;
  }
  if(event.kind==='employee_app_authorization_closed'){
    if(['connected','expired','interrupted'].includes(event.state)&&typeof event.app==='string')
      trace.employeeAppAuthorization={id:event.id,app:event.app,state:event.state};
    else if(trace.employeeAppAuthorization?.id===event.id)trace.employeeAppAuthorization=null;
    return true;
  }
  if(event.kind==='provider_error'){trace.providerError={code:event.code,willRetry:event.will_retry===true};return true;}
  if(event.kind==='rate_limits'){trace.rateLimits=event.windows||[];return true;}
  if(event.kind==='provider_error_cleared'){trace.providerError=null;return true;}
  if(event.kind==='reasoning_delta'&&!trace.runtimeStatus)trace.runtimeStatus={phase:'thinking',id:'reasoning-delta'};
  if(['reply_delta','work_delta','step'].includes(event.kind)&&trace.runtimeStatus?.phase!=='compacting')trace.runtimeStatus=null;
  if(!['user_input','user_input_resolved','user_input_expired','reply_reset'].includes(event.kind))return false;
  if(event.kind==='reply_reset'){message.text=String(event.text||'');return true;}
  trace.requests=trace.requests||[];
  if(event.kind==='user_input'){
    const request=event.request;if(!request?.id||!Array.isArray(request.questions))return true;
    if(!trace.requests.some(item=>item.id===request.id))trace.requests.push({...request});
    if(request.isBlocking!==false)setAgentTraceCurrent(trace,'等待你的回答');
  }else{
    const request=trace.requests.find(item=>item.id===event.id);
    if(request){request.status=event.kind==='user_input_expired'?'expired':'answered';request.answers=event.answers||{};}
    if(event.kind!=='user_input_expired')setAgentTraceCurrent(trace,'正在继续处理','conversationDetail.continuing');
  }
  return true;
}

function conversationQuestionImmediate(request){
  const question=request.questions[0];
  return request.questions.length===1&&!question.multiSelect&&!!question.options?.length;
}

function conversationQuestionState(message,request){
  message.questionDrafts=message.questionDrafts||{};
  if(!message.questionDrafts[request.id]){
    const defaults=request.isBlocking===false&&!conversationQuestionImmediate(request)
      ?request.questions.filter(q=>q.options?.length&&!q.multiSelect).map(q=>[q.id,[0]])
      :[];
    message.questionDrafts[request.id]={id:request.id,page:0,selected:Object.fromEntries(defaults),custom:{},error:'',sending:false,collapsed:false};
  }
  message.questionDraft=message.questionDrafts[request.id];
  return message.questionDraft;
}

function conversationQuestionText(q){
  if(q.id!=='external-app-action')return q.question;
  const raw=String(q.question||''),heading=raw.split(/\r?\n/,1)[0];
  const separator=heading.indexOf(' · ');
  const app=separator>0?heading.slice(0,separator).trim().slice(0,120):'';
  const action=separator>0?heading.slice(separator+3).trim():'';
  const label=(key,vars,fallback)=>globalThis.RunTeamsLocale?.t('conversationQuestion.'+key,vars,fallback)??fallback;
  if(app&&action==='List repositories for the authenticated user'){
    let args;
    try{args=JSON.parse(raw.slice(heading.length).trim());}catch{}
    const count=args?.per_page;
    if(Number.isInteger(count)&&count>0&&count<=100&&args.sort==='updated'&&args.direction==='desc'&&args.type==='all')
      return label('appListRecentRepositories',{app,count},`查看 ${app} 可访问的仓库，按最近更新时间取前 ${count} 个`);
    return label('appListRepositories',{app},`查看 ${app} 可访问的仓库`);
  }
  return app?label('appOperation',{app},`使用 ${app} 执行操作`):label('appOperationGeneric',{},'执行应用操作');
}

function conversationQuestionPrompt(q){
  return q.id==='external-app-action'?esc(conversationQuestionText(q)):renderMarkdown(q.question);
}

function conversationQuestionCard(message,index,surface){
  return (message.trace?.requests||[]).map(request=>{
    if(request.status!=='pending'||!message.streaming)return '';
    return `<div class="agent-question-entry"><div class="agent-question-prompt">${request.questions.map(conversationQuestionPrompt).join('')}</div><button type="button" class="agent-question-reopen" onclick="conversationQuestionOpen('${surface}','${esc(request.id)}')">${ICON('question')}<span data-app-i18n="conversationQuestion.answer">回答问题</span></button></div>`;
  }).join('');
}

function conversationHasLiveQuestion(surface){return (surface==='panel'?(S.conversationPanel?.messages||[]):(S.chatMsgs||[])).some(message=>message.streaming&&!message.stopping&&(message.trace?.requests||[]).some(request=>request.status==='pending'&&!message.questionDrafts?.[request.id]?.collapsed));}

function conversationQuestionDock(surface,placement='composer'){
  const attrs=`class="agent-question-dock" data-question-surface="${surface}" data-question-placement="${placement}"`;
  const messages=surface==='panel'?(S.conversationPanel?.messages||[]):(S.chatMsgs||[]);
  for(let index=messages.length-1;index>=0;index--){
    const message=messages[index];if(!message.streaming||message.stopping)continue;
    for(const request of message.trace?.requests||[]){
      if(request.status!=='pending'||message.questionDrafts?.[request.id]?.collapsed)continue;
      const overview=conversationQuestionInOverview(surface,message.questionDrafts?.[request.id]);
      if(overview!==(placement==='overview'))return `<div ${attrs} hidden></div>`;
      return `<div ${attrs}>${conversationDockCard(message,index,surface,request)}</div>`;
    }
  }
  return `<div ${attrs} hidden></div>`;
}

function conversationQuestionInOverview(surface,state){
  return surface==='panel'&&!!window.RunTeamsAssetOverview?.employee()&&!state?.inComposer;
}

function conversationDockCard(message,index,surface,request){
  const state=conversationQuestionState(message,request),page=Math.min(state.page,request.questions.length-1),q=request.questions[page],options=q.options||[],selected=state.selected[q.id]||[],locked=state.sending,count=request.questions.length,valid=!!(selected.length||String(state.custom[q.id]||'').trim());
  const overview=conversationQuestionInOverview(surface,state),immediate=conversationQuestionImmediate(request);
  const immediateClass=immediate?' is-immediate-choice':'',sendingOption=immediate&&locked&&selected.length;
  const typed=!!String(state.custom[q.id]||'').trim();
  const submitButton=(label,key,complete)=>{
    if(sendingOption)return `<span class="agent-question-choice-status" role="status">${conversationProgressLabel('发送中',false,'conversationQuestion.sending')}</span>`;
    return `<button type="button" class="agent-question-submit" ${locked||!complete?'disabled':''} aria-busy="${locked}" onclick="conversationQuestionSubmit('${surface}',${index})">${locked?conversationProgressLabel('发送中',false,'conversationQuestion.sending'):`<span data-app-i18n="${key}">${label}</span>`}</button>`;
  };
  const optionRows=(q,page)=>{
    const options=q.options||[],selected=state.selected[q.id]||[];
    return options.map((option,oi)=>{
      const checked=selected.includes(oi),semantics=immediate?`aria-pressed="${checked}"`:`role="${q.multiSelect?'checkbox':'radio'}" aria-checked="${checked}"`;
      return `<button type="button" class="agent-question-option${q.multiSelect?'':' is-single-option'}${checked?' selected':''}" ${semantics} ${locked?'disabled':''} onclick="conversationQuestionSelect('${surface}',${index},${oi},${page},this.closest('[data-question-id]').dataset.questionId)"><span class="agent-question-number" aria-hidden="true">${oi+1}</span><span class="agent-question-option-copy"><b>${esc(option.label)}</b>${option.description?`<small>${esc(option.description)}</small>`:''}</span><span class="agent-question-check" aria-hidden="true">${checked||immediate?ICON(q.multiSelect||immediate&&checked?'check':'arrow'):''}</span></button>`;
    }).join('');
  };
  const groupRole=q=>q.multiSelect||immediate?'group':'radiogroup';
  const rows=optionRows(q,page);
  const retry=state.error?.retry&&immediate&&selected.length
    ?`<button type="button" class="agent-question-back" onclick="conversationQuestionSubmit('${surface}',${index},this.closest('[data-question-id]').dataset.questionId)" data-app-i18n="shell.retry">重试</button>`:'';
  const errorMarkup=state.error?`<div class="agent-question-error-row"><p class="agent-question-error" role="alert"${state.error.key?` data-app-i18n="conversationQuestion.${state.error.key}"`:""}>${esc(state.error.key?state.error.text:window.RunTeamsLocale?.errorText?.(state.error.text)??state.error.text)}</p>${retry}</div>`:"";
  if(overview){
    const groups=request.questions.map((question,i)=>{
      const options=optionRows(question,i);
      const field=conversationQuestionInput(question,state.custom[question.id]||'',surface,index,locked,i);
      return `<div class="overview-question" data-answer-index="${i}"><div class="agent-question-title">${conversationQuestionPrompt(question)}</div>${options?`<div class="agent-question-options" role="${groupRole(question)}" aria-label="${esc(conversationQuestionText(question))}">${options}</div>`:''}<label class="agent-question-custom${options?' is-inline':''}">${field}</label></div>`;
    }).join('');
    const complete=request.questions.every(item=>state.selected[item.id]?.length||String(state.custom[item.id]||'').trim());
    return `<section class="agent-question-card agent-question-docked${immediateClass}" data-question-id="${esc(request.id)}">${groups}${errorMarkup}<footer class="agent-question-foot">${submitButton('提交此项','assetOverview.submit',immediate?typed:complete)}</footer></section>`;
  }
  const next=page<count-1;
  const submit=submitButton(next?'下一步':'发送',`conversationQuestion.${next?'next':'send'}`,immediate?typed:valid);
  return `<section class="agent-question-card agent-question-docked ${options.length?'has-options':'is-free-input'}${immediateClass}" data-question-id="${esc(request.id)}" data-question-page="${page}" aria-label="问题" data-app-i18n-aria-label="conversationQuestion.title" onkeydown="conversationQuestionKeydown(event,'${surface}',${index})"><header class="agent-question-head">${ICON('question')}<span><span data-app-i18n="conversationQuestion.title">问题</span>${count>1?` ${page+1} / ${count}`:''}</span><button type="button" class="agent-question-dismiss" aria-label="收起问题" data-app-i18n-aria-label="conversationQuestion.dismiss" ${locked?'disabled':''} onclick="conversationQuestionCollapse('${surface}',${index})">${ICON('x')}</button></header><div class="agent-question-scroll"><div class="agent-question-title">${conversationQuestionPrompt(q)}</div>${rows?`<div class="agent-question-options" role="${groupRole(q)}" aria-label="${esc(conversationQuestionText(q))}">${rows}</div>`:''}${!options.length?`<label class="agent-question-custom">${conversationQuestionInput(q,state.custom[q.id]||'',surface,index,locked)}</label>`:''}</div>${errorMarkup}<footer class="agent-question-foot">${options.length?`<label class="agent-question-custom is-inline">${ICON('edit')}${conversationQuestionInput(q,state.custom[q.id]||'',surface,index,locked)}</label>`:'<span></span>'}<div>${page>0?`<button type="button" class="agent-question-back" ${locked?'disabled':''} onclick="conversationQuestionPage('${surface}',${index},${page-1})" data-app-i18n="conversationQuestion.back">上一步</button>`:''}<button type="button" class="agent-question-back" ${locked?'disabled':''} onclick="conversationQuestionCollapse('${surface}',${index})" data-app-i18n="conversationQuestion.skip">跳过</button>${submit}</div></footer></section>`;
}

function conversationQuestionOpen(surface,id){
  const messages=surface==='panel'?S.conversationPanel?.messages:S.chatMsgs;
  const message=messages?.find(item=>item.streaming&&!item.stopping&&item.trace?.requests?.some(request=>request.id===id&&request.status==='pending'));
  if(!message)return;
  const index=messages.indexOf(message);
  const request=message.trace.requests.find(item=>item.id===id);
  for(const other of messages)for(const pending of other.trace?.requests||[])if(pending.status==='pending')conversationQuestionState(other,pending).collapsed=true;
  const active=document.activeElement,state=conversationQuestionState(message,request);
  state.inComposer=true;state.collapsed=false;conversationQuestionRefresh(message,surface);
  requestAnimationFrame(()=>{if(_conversationMsg(surface,index)!==message||conversationQuestionState(message,request).collapsed||document.activeElement!==active&&document.activeElement!==document.body)return;document.querySelector(`[data-question-surface="${surface}"][data-question-placement="composer"] [data-question-id="${CSS.escape(id)}"] :is(textarea,input)`)?.focus();});
}

function conversationQuestionCollapse(surface,index){const message=_conversationMsg(surface,index),request=message&&conversationQuestionRequest(message,index);if(!request)return;const state=conversationQuestionState(message,request);if(state.sending)return;const active=document.activeElement;state.collapsed=true;conversationQuestionRefresh(message,surface);requestAnimationFrame(()=>{if(_conversationMsg(surface,index)===message&&state.collapsed&&(document.activeElement===active||document.activeElement===document.body))conversationInputElement(surface)?.focus({preventScroll:true});});}

/* Keep the active answer's ancestor chain mounted. Restoring focus after a
 * replacement still cancels IME composition, so only siblings may be replaced. */
function conversationPatchQuestionFocus(root,html){
 const field=document.activeElement,card=field?.closest?.('.agent-question-card'),dock=card?.closest('.agent-question-dock');
 if(!root?.contains(field)||!dock||!['INPUT','TEXTAREA'].includes(field.tagName))return false;
 const template=document.createElement('template');template.innerHTML=html;const next=template.content.firstElementChild;
 const nextDock=next?.matches('.agent-question-dock')?next:[...next?.querySelectorAll('.agent-question-dock')||[]].find(node=>node.dataset.questionSurface===dock.dataset.questionSurface);
 const nextCard=nextDock?.querySelector('.agent-question-card'),replacement=nextCard?.querySelectorAll('textarea,input')[[...card.querySelectorAll('textarea,input')].indexOf(field)];
 if(!replacement||dock.dataset.questionSurface!==nextDock.dataset.questionSurface||card.dataset.questionId!==nextCard.dataset.questionId||card.dataset.questionPage!==nextCard.dataset.questionPage||field.tagName!==replacement.tagName||field.type!==replacement.type)return false;
 const path=(node,end)=>{const nodes=[];for(;node;node=node.parentElement){nodes.unshift(node);if(node===end)return nodes;}return [];},before=path(field,root),after=path(replacement,next);
 if(!before.length||before.length!==after.length||before.some((node,i)=>node.tagName!==after[i].tagName||node.id!==after[i].id))return false;
 const attributes=(node,target)=>{for(const attr of [...node.attributes])if(!target.hasAttribute(attr.name))node.removeAttribute(attr.name);for(const attr of target.attributes)if(node.getAttribute(attr.name)!==attr.value)node.setAttribute(attr.name,attr.value);};
 for(let i=0;i<before.length-1;i++){
  const node=before[i],target=after[i],keep=before[i+1],nextKeep=after[i+1];attributes(node,target);
  const siblings=(parent,child,leading)=>{const nodes=[...parent.childNodes],index=nodes.indexOf(child);return leading?nodes.slice(0,index):nodes.slice(index+1);};
  for(const leading of [true,false]){const old=siblings(node,keep,leading),fresh=siblings(target,nextKeep,leading);if(old.length===fresh.length&&old.every((item,j)=>item.isEqualNode(fresh[j])))continue;old.forEach(item=>item.remove());fresh.forEach(item=>node.insertBefore(item.cloneNode(true),leading?keep:null));}
 }
 // Preserve the live value, selection, scroll and native composition state.
 for(const name of ['disabled','readonly','aria-label','placeholder','maxlength']){if(replacement.hasAttribute(name))field.setAttribute(name,replacement.getAttribute(name));else field.removeAttribute(name);}
 return true;
}

function conversationRefreshQuestionDock(surface){
  const docks=document.querySelectorAll(`[data-question-surface="${surface}"]`);
  for(const dock of docks)conversationUpdateQuestionDock(dock,conversationQuestionDock(surface,dock.dataset.questionPlacement));
}

function conversationUpdateQuestionDock(dock,html){
  if(dock.__questionMarkup===html)return;
  if(conversationPatchQuestionFocus(dock,html)){dock.__questionMarkup=html;return;}
  const active=document.activeElement,same=dock.contains(active),id=dock.querySelector('[data-question-id]')?.dataset.questionId,fields=[...dock.querySelectorAll('button,textarea,input')],focusIndex=same?fields.indexOf(active):-1,selection=same&&['INPUT','TEXTAREA'].includes(active.tagName)?[active.selectionStart,active.selectionEnd]:null;
  const template=document.createElement('template');template.innerHTML=html;const next=template.content.firstElementChild;next.__questionMarkup=html;dock.replaceWith(next);next.querySelectorAll('textarea').forEach(conversationQuestionResize);
  if(same&&id===next.querySelector('[data-question-id]')?.dataset.questionId){const control=next.querySelectorAll('button,textarea,input')[focusIndex];control?.focus({preventScroll:true});if(selection)control?.setSelectionRange?.(...selection);}
}

function conversationQuestionAnswerMessage(surface,saved,panel=null,prefix=null){
  if(!saved?.id)return;const messages=surface==='panel'?(panel||S.conversationPanel)?.messages:S.chatMsgs;if(!messages||messages.some(m=>String(m.id)===String(saved.id)))return;
  const live=messages.find(m=>m.streaming),index=live?messages.indexOf(live):messages.length;
  if(prefix?.id){
    const pending=(live?.trace?.requests||[]).filter(request=>request.status==='pending'&&request.id!==saved.metadata?.question_request_id);
    const before=messages.some(message=>String(message.id)===String(prefix.id))?[]:[storedConversationMessage(prefix)];
    messages.splice(index,0,...before,storedConversationMessage(saved));
    if(live){live.text='';live.trace={...newAgentTrace(),requests:pending,current:'正在继续处理',currentKey:'conversationDetail.continuing'};live.ts=new Date(Math.max(Date.now(),new Date(saved.ts||saved.created_at||0).getTime()+1)).toISOString();delete live.questionDraft;delete live.questionDrafts;}
  }else messages.splice(live?index+1:index,0,storedConversationMessage(saved));
  if(surface!=='panel'||!panel||S.conversationPanel===panel)render();
}

function conversationQuestionInput(question,value,surface,index,locked,page){
  const options=question.options||[],attrs=`${locked?'disabled':''} aria-label="${options.length?'其他答案':'你的回答'}" data-app-i18n-aria-label="conversationQuestion.${options.length?'other':'your'}" placeholder="${options.length?'或输入自己的答案':'输入答案'}" data-app-i18n-placeholder="conversationQuestion.${options.length?'otherPrompt':'prompt'}" maxlength="8000" onfocus="conversationQuestionBindComposition(this)" oncompositionstart="this.dataset.composing='true'" oncompositionend="this.dataset.composing='false'" oninput="conversationQuestionResize(this);conversationQuestionCustom('${surface}',${index},this.value${page===undefined?'':','+page})"`;
  return question.isSecret?`<input type="password" autocomplete="off" ${attrs} value="${esc(value)}">`:`<textarea ${attrs} rows="1">${esc(value)}</textarea>`;
}

function conversationQuestionBindComposition(field){
 if(field.__questionCompositionBound)return;field.__questionCompositionBound=true;
 field.addEventListener('compositionstart',()=>{field.dataset.composing='true';});
 field.addEventListener('compositionend',()=>{field.dataset.composing='false';});
}

function conversationQuestionResize(field){if(field?.tagName!=='TEXTAREA')return;field.style.height='auto';field.style.height=Math.min(148,Math.max(field.closest?.('.is-inline')?32:44,field.scrollHeight+2))+'px';}

function conversationQuestionRequest(message,index){return (message.trace?.requests||[]).find(item=>item.status==='pending'&&item.id===message.questionDraft?.id)||(message.trace?.requests||[]).find(item=>item.status==='pending');}

function conversationQuestionSelect(surface,index,option,page,requestId){
  const message=_conversationMsg(surface,index),request=message&&conversationQuestionRequest(message,index);
  if(!request||requestId&&request.id!==requestId)return;
  const state=conversationQuestionState(message,request),q=request.questions[page??state.page];
  if(!q?.options?.[option]||state.sending||message.stopping)return;
  const previous=state.selected[q.id]||[];state.selected[q.id]=q.multiSelect?(previous.includes(option)?previous.filter(value=>value!==option):[...previous,option]):[option];if(!q.multiSelect)state.custom[q.id]='';state.error='';
  if(conversationQuestionImmediate(request))return conversationQuestionSubmit(surface,index);
  conversationQuestionRefresh(message,surface);
}

function conversationQuestionCustom(surface,index,value,page){
  const message=_conversationMsg(surface,index),request=message&&conversationQuestionRequest(message,index);if(!request)return;
  const state=conversationQuestionState(message,request);if(state.sending||message.stopping)return;
  const q=request.questions[page??state.page];if(!q)return;
  const immediate=conversationQuestionImmediate(request),filled=!!value.trim();
  state.custom[q.id]=value;
  if(filled&&!q.multiSelect)state.selected[q.id]=[];
  state.error='';
  const mounted=document.querySelector?.(`[data-question-id="${request.id}"]`),dock=mounted?.closest('.agent-question-dock');
  if(dock)dock.__questionMarkup=conversationQuestionDock(surface,dock.dataset.questionPlacement);
  const send=mounted?.querySelector('.agent-question-submit');
  if(send)send.disabled=immediate?!filled:!(page===undefined
    ?state.selected[q.id]?.length||filled
    :request.questions.every(item=>state.selected[item.id]?.length||String(state.custom[item.id]||'').trim()));
  mounted?.querySelector('.agent-question-error-row')?.remove();
  if(q.multiSelect||immediate&&!filled)return;
  const group=page===undefined?mounted:mounted?.querySelector(`[data-answer-index="${page}"]`);
  group?.querySelectorAll('.agent-question-option').forEach(option=>{
    option.classList.remove('selected');
    option.setAttribute(immediate?'aria-pressed':'aria-checked','false');
    option.querySelector('.agent-question-check').innerHTML=immediate?ICON('arrow'):'';
  });
}

function conversationQuestionRefresh(message,surface,panel=null){if(surface==='panel'&&panel&&S.conversationPanel!==panel)return;if(message.streaming)refreshLiveAgentMessage(message,surface,surface==='panel'?(panel||S.conversationPanel):null);else render();}

function conversationQuestionPage(surface,index,page){const message=_conversationMsg(surface,index),request=message&&conversationQuestionRequest(message,index);if(!request)return;const state=conversationQuestionState(message,request);if(state.sending)return;state.page=Math.max(0,Math.min(request.questions.length-1,page));state.error='';conversationQuestionRefresh(message,surface);}

async function conversationQuestionSubmit(surface,index,requestId){
  const panel=surface==='panel'?S.conversationPanel:null,message=_conversationMsg(surface,index),request=message&&conversationQuestionRequest(message,index);
  if(!request||requestId&&request.id!==requestId)return;
  const state=conversationQuestionState(message,request);if(state.sending||message.stopping)return;
  const values=q=>{const custom=String(state.custom[q.id]||'').trim(),selected=(state.selected[q.id]||[]).map(oi=>q.options[oi]?.label).filter(Boolean);return custom?(q.multiSelect?[...selected,custom]:[custom]):selected;};
  if(!values(request.questions[state.page]).length){state.error={key:'required',text:'请先选择或填写答案'};conversationQuestionRefresh(message,surface);return;}
  if(!conversationQuestionInOverview(surface,state)&&state.page<request.questions.length-1){conversationQuestionPage(surface,index,state.page+1);return;}
  const missing=request.questions.findIndex(q=>!values(q).length);if(missing>=0){state.page=missing;state.error={key:'missing',text:'请回答这个问题'};conversationQuestionRefresh(message,surface);return;}
  const chatId=surface==='panel'?panel?.id:S.chatId,answers=Object.fromEntries(request.questions.map(q=>[q.id,{answers:values(q)}]));state.sending=true;state.error='';conversationQuestionRefresh(message,surface);
  try{let result=await api(`/api/chat/${chatId}/interaction`,'POST',{request_id:request.id,answers});for(let attempt=0;result.pending&&attempt<12;attempt++){if(request.status==='answered'){state.sending=false;return;}await new Promise(resolve=>setTimeout(resolve,500));result=await api(`/api/chat/${chatId}/interaction`,'POST',{request_id:request.id,answers});}if(result.error)throw Error(result.error);if(!result.accepted){state.sending=false;state.error={key:'unknown',text:'暂时无法确认答案是否已提交，可原样重试。',retry:true};if(surface==='panel'||S.chatId===chatId)conversationQuestionRefresh(message,surface,panel);return;}request.status='answered';request.answers=Object.fromEntries(request.questions.map(q=>[q.id,{answers:q.isSecret?['已填写']:values(q)}]));state.sending=false;setAgentTraceCurrent(message.trace,'正在继续处理','conversationDetail.continuing');if(surface==='panel'||S.chatId===chatId)conversationQuestionAnswerMessage(surface,result.message,panel,result.prefix_message);if(surface==='panel'||S.chatId===chatId)conversationQuestionRefresh(message,surface,panel);}
  catch(error){state.sending=false;state.error=error.message?{text:error.message,retry:true}:{key:'unknown',text:'暂时无法确认答案是否已提交，可原样重试。',retry:true};if(surface==='panel'||S.chatId===chatId)conversationQuestionRefresh(message,surface,panel);}
}

function conversationQuestionKeydown(event,surface,index){
  if(event.isComposing||event.keyCode===229||event.target?.dataset?.composing==='true'||event.repeat)return;
  const card=event.currentTarget,immediate=card?.classList.contains('is-immediate-choice');
  const editing=['TEXTAREA','INPUT'].includes(event.target?.tagName);
  if(editing){
    if(event.key!=='Enter'||event.shiftKey)return;
    if(typeof accountSettingsPrefs==='function'&&accountSettingsPrefs().send_mode==='meta-enter'&&!event.metaKey&&!event.ctrlKey)return;
    event.preventDefault();event.stopPropagation?.();
    if(!immediate||event.target.value.trim())conversationQuestionSubmit(surface,index);
    return;
  }
  const message=_conversationMsg(surface,index),request=message&&conversationQuestionRequest(message,index);if(!request)return;const state=conversationQuestionState(message,request),q=request.questions[state.page],count=(q.options||[]).length;
  if(state.sending||message.stopping||event.metaKey||event.ctrlKey||event.altKey)return;
  if(/^[1-9]$/.test(event.key)&&Number(event.key)<=count){event.preventDefault();conversationQuestionSelect(surface,index,Number(event.key)-1,undefined,card?.dataset.questionId);}
  else if(['ArrowDown','ArrowUp'].includes(event.key)&&count){
    event.preventDefault();
    const down=event.key==='ArrowDown';
    if(immediate){
      const buttons=[...card.querySelectorAll('.agent-question-option:not(:disabled)')];
      const current=buttons.indexOf(event.target),next=current<0?(down?0:buttons.length-1):(current+(down?1:-1)+buttons.length)%buttons.length;
      buttons[next]?.focus();
      return;
    }
    const previous=(state.selected[q.id]||[])[0]??(down?-1:0),next=(previous+(down?1:-1)+count)%count;
    conversationQuestionSelect(surface,index,next);
  }
  else if(event.key==='Enter'&&!immediate){event.preventDefault();conversationQuestionSubmit(surface,index);}
}

function conversationRestoreLiveInteraction(message,state){
  const holder={text:'',trace:newAgentTrace()};for(const item of state.events||[])if(item.type==='agent_event')applyAgentStreamEvent(holder,item.event);
  for(const request of state.requests||[])conversationApplyInteractionEvent(holder,{kind:'user_input',request});
  message.trace=holder.trace;message.text=state.reply??holder.text;
}

async function conversationWatchDetachedInteraction(panel,message){
  const account=typeof workspaceAccountCacheToken==='function'?workspaceAccountCacheToken():'';
  while(panel.interactionDetached){
    if(typeof workspaceAccountCacheToken==='function'&&account!==workspaceAccountCacheToken())return;
    try{
      const state=await api(`/api/chat/${panel.id}/interaction`);if(state.error)throw Error(state.error);
      if(typeof workspaceAccountCacheToken==='function'&&account!==workspaceAccountCacheToken())return;
      if(!state.active){
        const operation=panel.sentTurn?.operation_id;
        const saved=await api(`/api/chat/${panel.id}${operation?`?withdrawal_operation_id=${encodeURIComponent(operation)}`:''}`);
        if(saved.error)throw Error(saved.error);
        panel.messages=(saved.messages||[]).map(storedConversationMessage);
        panel.busy=false;panel.interactionDetached=false;panel.stopping=false;panel.stopRequested=false;delete panel.sentTurn;
        if(saved.turn_withdrawal?.withdrawn){
          restoreConversationSendDraft('panel',panel,saved.turn_withdrawal.withdrawn);
          captureConversationPanelDraft({panel,fromState:true});
        }
        if(S.conversationPanel===panel){render();if(saved.turn_withdrawal?.withdrawn)conversationInputElement('panel')?.focus();}
        return;
      }
      for(const receipt of state.answers||[])conversationQuestionAnswerMessage('panel',receipt.message,panel,receipt.prefix_message);
      conversationRestoreLiveInteraction(message,state);refreshLiveAgentMessage(message,'panel',panel);
    }catch(error){message.interactionReadError=error.message;}
    await new Promise(resolve=>setTimeout(resolve,1200));
  }
}

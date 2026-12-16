/* Steering and the send queue while a reply is running, and submitting a turn. */

function conversationCanSteer(surface){
  if(typeof accountSettingsPrefs==='function'&&conversationQueueEnabled())return false;const owner=(surface==="panel"?S.conversationPanel:S);return !!(surface!=="chat"?owner?.canSteer&&!owner.stopping:owner.chatCanSteer&&!owner.chatStopping);}
// Queued text stays a local draft until the original sender confirms acceptance.
// Restoring a window never authorizes an automatic replay.
function conversationQueueEnabled(){return typeof accountSettingsPrefs==='function'&&accountSettingsPrefs().allow_supplement===false;}
function conversationQueueGeneration(){return typeof _workspaceBusinessGeneration==='number'?_workspaceBusinessGeneration:0;}
function conversationQueueOwner(surface){
  if(surface==='panel')return S.conversationPanel;
  S.chatMessageQueues=S.chatMessageQueues||{};
  const key=String(S.chatId);if(!S.chatMessageQueues[key]){const owner=S.chatMessageQueues[key]={id:S.chatId};conversationQueueRestore(owner,S.conversationPanelDrafts?.[`chat:${key}`]?.queue);}return S.chatMessageQueues[key];
}
function conversationQueueState(surface,owner=conversationQueueOwner(surface)){
  return owner?(owner.messageQueue||(owner.messageQueue={items:[],paused:false,generation:conversationQueueGeneration()})):null;
}
function conversationQueueSnapshot(owner){
  const q=owner?.messageQueue;return q?.items?.length?{items:q.items.map(item=>({id:item.id,text:item.text,folders:item.folders,uncertain:!!(item.uncertain||q.sending===item.id)}))}:null;
}
function conversationQueueRestore(owner,saved){
  if(!owner||!Array.isArray(saved?.items))return;
  const items=saved.items.filter(item=>typeof item.id==='string'&&/^queue-[A-Za-z0-9_-]+$/.test(item.id)&&typeof item.text==='string').map(item=>{
    const folders=Array.isArray(item.folders)?item.folders.map(serializableConversationDraftAttachment).filter(Boolean):[];
    return {id:item.id,text:item.text,folders:conversationFolderAttachments(folders),uncertain:!!item.uncertain};
  }).filter(item=>item.text.trim()||item.folders.length);
  owner.messageQueue={items,paused:true,generation:conversationQueueGeneration()};
}
function conversationQueueSave(surface,owner=conversationQueueOwner(surface)){
  if(!owner||owner.messageQueue?.generation!==conversationQueueGeneration())return;
  const key=surface==='panel'?conversationPanelDraftKey(owner):`chat:${owner.id}`,queue=conversationQueueSnapshot(owner),saved=S.conversationPanelDrafts[key]||{};
  if(surface==='panel'){saved.input=owner.input||'';saved.attachments=(owner.attachments||[]).map(serializableConversationDraftAttachment).filter(Boolean);saved.capabilities=serializableConversationDraftValue(owner.capabilities||[],[]);}
  if(queue)S.conversationPanelDrafts[key]={...saved,queue,saved_at:Date.now()};
  else if(saved.queue){delete saved.queue;if(!saved.input&&!saved.attachments?.length&&!saved.capabilities?.length&&!saved.localTurnRecovery)delete S.conversationPanelDrafts[key];}
  saveConversationPanelDrafts();
}
function conversationQueuePreviewText(value){return String(value||'').replace(/[ \t\r\n]+$/,'');}
function conversationQueueMarkup(surface){
  const q=conversationQueueState(surface);if(!q?.items.length)return '';
  const busy=surface==='panel'?S.conversationPanel?.busy:S.chatBusy,blocked=q.items.some(item=>item.uncertain)||!!conversationQueueOwner(surface)?.localTurnRecovery;
  const items=q.items.map((item,index)=>{
    const sending=q.sending===item.id,vars=esc(JSON.stringify({index:index+1}));
    const editText=q.editText??item.text;
    const folders=item.folders||[],text=conversationQueuePreviewText(item.text);
    const folderLabels=chatMessageAttachments(folders);
    const input=`<textarea data-queue-editor aria-label="编辑排队消息" data-app-i18n-aria-label="conversationQueue.editQueued" oninput="conversationQueueEditInput('${surface}',this.value)">${esc(editText)}</textarea>`;
    const editor=`<div class="conversation-queue-edit">${input}${folderLabels}<div><button type="button" data-queue-save data-queue-action="save" ${editText.trim()||folders.length?'':'disabled'} onclick="conversationQueueEditSave('${surface}')" data-app-i18n="conversationQueue.save">保存</button><button type="button" data-queue-action="cancel" onclick="conversationQueueEditCancel('${surface}')" data-app-i18n="conversationQueue.cancel">取消</button></div></div>`;
    const status=item.uncertain?'<small role="status" data-app-i18n="conversationQueue.sendUnknown">发送结果待确认，请先查看对话。</small>':sending?'<small role="status" data-app-i18n="conversationQueue.sending">正在发送</small>':'';
    const preview=`<div class="conversation-queue-copy"><div class="conversation-queue-text">${esc(text)}</div>${folderLabels}${status}</div><div class="conversation-queue-actions"><button type="button" data-queue-action="edit" aria-label="编辑第 ${index+1} 条排队消息" data-app-i18n-aria-label="conversationQueue.editNth" data-app-i18n-vars="${vars}" title="编辑" data-app-i18n-title="conversationQueue.edit" onclick="conversationQueueEdit('${surface}','${item.id}')" ${sending||item.uncertain?'disabled':''}>${ICON('edit')}</button><button type="button" data-queue-action="remove" aria-label="从队列移除第 ${index+1} 条消息" data-app-i18n-aria-label="conversationQueue.removeNth" data-app-i18n-vars="${vars}" title="从队列移除" data-app-i18n-title="conversationQueue.remove" onclick="conversationQueueDelete('${surface}','${item.id}')" ${sending?'disabled':''}>${ICON('trash')}</button></div>`;
    return `<div class="conversation-queue-item" data-queue-id="${esc(item.id)}">${q.editing===item.id?editor:preview}</div>`;
  }).join('');
  const resume=!busy&&q.paused?`<div class="conversation-queue-resume">${blocked?'':'<small role="status" data-app-i18n="conversationQueue.paused">发送已暂停。</small>'}<button type="button" data-queue-action="resume" onclick="conversationQueueResume('${surface}')" ${blocked?'disabled':''} data-app-i18n="conversationQueue.resume">继续发送</button></div>`:'';
  return `<section class="conversation-queue" aria-label="待发送消息" data-app-i18n-aria-label="conversationQueue.queued"><div class="conversation-queue-list">${items}</div>${resume}</section>`;
}
function conversationQueuePaint(surface){
  const host=document.querySelector?.(`[data-conversation-queue="${surface}"]`);
  if(host){
    const active=document.activeElement,focused=host.contains(active);
    const row=focused?active.closest('[data-queue-id]'):null,action=focused?active.dataset.queueAction:'';
    const editing=focused&&active.matches('[data-queue-editor]'),selection=editing?[active.selectionStart,active.selectionEnd,active.selectionDirection]:null;
    const list=host.querySelector('.conversation-queue-list'),scroll=list?.scrollTop??0;
    const index=row?[...list.children].indexOf(row):0;
    host.innerHTML=conversationQueueMarkup(surface);globalThis.RunTeamsLocale?.apply(host);
    const updated=host.querySelector('.conversation-queue-list');if(updated)updated.scrollTop=scroll;
    if(focused){
      const same=row?host.querySelector(`[data-queue-id="${row.dataset.queueId}"]`):host;
      const target=editing?same?.querySelector('[data-queue-editor]'):action?same?.querySelector(`[data-queue-action="${action}"]:not(:disabled)`):null;
      const nearby=row?(same||updated?.children[Math.min(index,updated.children.length-1)]):null;
      const next=target||nearby?.querySelector('button:not(:disabled)')||host.querySelector('[data-queue-action="resume"]:not(:disabled)')||conversationInputElement(surface);
      next?.focus({preventScroll:true});
      if(target&&selection)target.setSelectionRange(...selection);
    }
  }
  conversationSyncSendState(surface);
}
function conversationQueueHasAttachments(surface,value){
  return !!(conversationAttachments(surface).some(item=>item.kind!=="folder_path")||conversationCapabilitiesForSend(surface,value).length);
}
function conversationQueueEnqueue(surface){
  const owner=conversationQueueOwner(surface),q=conversationQueueState(surface),box=conversationInputElement(surface),value=conversationInputValue(box);
  const folders=conversationFolderAttachments(conversationAttachments(surface));
  if(!q||(!value.trim()&&!folders.length)||owner.steerSending||(surface==='panel'?owner.stopping:S.chatStopping))return;
  if(conversationQueueHasAttachments(surface,value))return toast('排队消息仅支持文字。请先移除附件和技能。','err','conversationQueue.textOnly');
  q.items.push({id:`queue-${Date.now()}-${Math.random().toString(36).slice(2)}`,text:value,folders});
  if(surface==='panel'&&S.surface==='source-pipeline')RunTeamsSourcePipelines.revealOnSend(owner);
  if(folders.length)setConversationAttachments(surface,[]);
  setConversationDraftValue(surface,'');setConversationInputValue(box,'',[]);
  if(surface==='panel')captureConversationPanelDraft({fromState:true});
  conversationQueueSave(surface,owner);if(folders.length)refreshConversationDraftItems(surface);conversationQueuePaint(surface);return true;
}
function conversationQueueEdit(surface,id){
  const q=conversationQueueState(surface),item=q?.items.find(item=>item.id===id);if(!item||item.uncertain||q.sending===id)return;
  q.editing=id;q.editText=item.text;conversationQueuePaint(surface);document.querySelector?.(`[data-conversation-queue="${surface}"] [data-queue-editor]`)?.focus();
}
function conversationQueueEditInput(surface,value){
  const q=conversationQueueState(surface);if(!q)return;
  q.editText=value;
  const save=document.querySelector?.(`[data-conversation-queue="${surface}"] [data-queue-save]`);
  if(save)save.disabled=!value.trim()&&!q.items.find(item=>item.id===q.editing)?.folders?.length;
}
function conversationQueueEditSave(surface){
  const q=conversationQueueState(surface),item=q?.items.find(item=>item.id===q.editing);if(!item||(!q.editText?.trim()&&!item.folders?.length))return;
  item.text=q.editText;delete q.editing;delete q.editText;conversationQueueSave(surface);conversationQueuePaint(surface);
  if(!q.paused)void conversationQueueDrain(surface);
}
function conversationQueueEditCancel(surface){const q=conversationQueueState(surface);if(!q)return;delete q.editing;delete q.editText;conversationQueuePaint(surface);if(!q.paused)void conversationQueueDrain(surface);}
function conversationQueueDelete(surface,id){
  const q=conversationQueueState(surface);if(!q||q.sending===id)return;q.items=q.items.filter(item=>item.id!==id);
  if(q.editing===id){delete q.editing;delete q.editText;}conversationQueueSave(surface);conversationQueuePaint(surface);if(!q.paused)void conversationQueueDrain(surface);
}
function conversationQueueResume(surface){const owner=conversationQueueOwner(surface),q=conversationQueueState(surface,owner);if(!q||owner.localTurnRecovery||q.items.some(item=>item.uncertain))return;q.paused=false;void conversationQueueDrain(surface,owner);}
function conversationQueueAccepted(surface,owner,id){
  const q=conversationQueueState(surface,owner);q.items=q.items.filter(item=>item.id!==id);q.accepted=id;
  conversationQueueSave(surface,owner);if(surface!=='panel'||S.conversationPanel===owner)conversationQueuePaint(surface);
}
async function conversationQueueDrain(surface,owner=conversationQueueOwner(surface)){
  const q=conversationQueueState(surface,owner),busy=surface==='panel'?owner?.busy:S.chatBusy;
  if(!q||q.generation!==conversationQueueGeneration()||q.paused||q.sending||q.editing||busy||!q.items.length||S.workspaceStartup?.pending||owner?.localTurnRecovery)return;
  if(typeof RunTeamsCreatorWork!=='undefined'&&RunTeamsCreatorWork.hasPending(owner.id)){q.paused=true;return;}
  if(surface!=='panel'&&String(S.chatId)!==String(owner.id))return;
  if(q.items[0].uncertain){q.paused=true;return;}
  const item=q.items[0],generation=conversationQueueGeneration();q.sending=item.id;delete q.accepted;
  conversationQueueSave(surface,owner);if(surface!=='panel'||S.conversationPanel===owner)conversationQueuePaint(surface);
  let result;
  try{result=await (surface==='panel'?sendConversationPanel({panel:owner,queued:item}):sendChat({queued:item}));}
  catch(error){q.paused=true;if(generation===conversationQueueGeneration())toast(error.message||'发送已暂停，消息仍在队列中。','err',error.message?undefined:'conversationQueue.pausedWithDraft');}
  finally{
    if(q.items.includes(item)&&result?.attempted)item.uncertain=true;
    delete q.sending;
    if(!result?.completed||generation!==conversationQueueGeneration())q.paused=true;
    if(generation===conversationQueueGeneration()){conversationQueueSave(surface,owner);if(surface!=='panel'||S.conversationPanel===owner)conversationQueuePaint(surface);if(!q.paused)queueMicrotask(()=>void conversationQueueDrain(surface,owner));}
  }
}
function conversationQueueFinished(surface,owner,completed){
  const q=conversationQueueState(surface,owner);if(!q?.items.length)return;
  if(!completed)q.paused=true;
  conversationQueueSave(surface,owner);if(completed&&!q.sending)queueMicrotask(()=>void conversationQueueDrain(surface,owner));
}
// All idle send entry points use the same confirmed channel/model metadata.
function conversationRuntimeReady(surface,panel=null){
  const cfg=surface==='panel'?(panel||S.conversationPanel):S.chatCfg;
  // The team core picks the models, so a team's panel has no runtime to confirm.
  if(cfg?.hostRuntime&&!cfg.loading)return true;
  if(!cfg||cfg.loading||cfg.saving||cfg.runtimeSaving||cfg.runtimeUnconfirmed||S.workspaceStartup?.pending||S.workspaceStartup?.channelsPending||S.workspaceStartup?.channelsError||!S.modelCatalogReady)return false;
  if(RunTeamsModelChannels.selectionIssue(S,cfg.channel_id,cfg.model))return false;
  const channel=(S.channels||[]).find(row=>String(row.id)===String(cfg.channel_id)),model=RunTeamsModelChannels.catalog(S,channel).models.find(row=>String(row.value)===String(cfg.model));
  // An empty confirmed effort list means model default; absent metadata is unknown.
  return Array.isArray(model?.efforts);
}
function conversationSendDisabled(surface,busy,value){
  const owner=(surface==="panel"?S.conversationPanel:S),hasText=!!String(value||"").replace(CAPABILITY_MARKER_RE,"").trim();
  if(S.workspaceStartup?.pending||owner?.steerSending||owner?.localTurnRecovery)return true;
  if(!busy&&surface==='panel'&&conversationEmployeeGuidance(owner)?.unconfirmed)return true;
  if(!busy&&surface==='panel'&&typeof conversationEmployeeAssetMissing==='function'&&conversationEmployeeAssetMissing(owner))return true;
  if(!busy&&!conversationRuntimeReady(surface))return true;
  if(busy&&surface==='panel'&&window.RunTeamsTeams?.ownsPanel(owner))return !hasText;
  if(busy)return (!conversationQueueEnabled()&&!conversationCanSteer(surface))||!!(surface==='panel'?owner?.stopping:S.chatStopping)||(!hasText&&!conversationFolderAttachments(conversationAttachments(surface)).length)||conversationQueueHasAttachments(surface,value);
  return !hasText&&!conversationAttachments(surface).length;
}
function conversationSteerMatchesDraft(request,text,attachments){
  if(!request||request.text!==text)return false;
  const folderIds=conversationFolderAttachments(attachments).map(item=>item.localId);
  return JSON.stringify(folderIds)===JSON.stringify(request.folderIds||[]);
}
function conversationSteerAccepted(surface,event,panel=null){
  const owner=(surface==="panel"?(panel||S.conversationPanel):S),messages=surface!=="chat"?owner?.messages:S.chatMsgs;
  if(event.request_id&&owner?.steerRequest?.key===event.request_id){
    owner.steerAcknowledged=event.request_id;
    const visible=(surface!=="panel"||S.conversationPanel===owner),box=visible?conversationInputElement(surface):null;
    const request=owner.steerRequest,draft=visible?conversationInputValue(box):owner.input;
    const attachments=visible?conversationAttachments(surface):owner.attachments;
    if(conversationSteerMatchesDraft(request,String(draft||"").trim(),attachments)){
      if(visible){setConversationDraftValue(surface,"");setConversationInputValue(box,"",[]);}
      else owner.input="";
    }
    if(request.folderIds?.length){
      const remaining=(attachments||[]).filter(item=>!request.folderIds.includes(item.localId));
      if(visible){setConversationAttachments(surface,remaining);if(remaining.length!==attachments.length)refreshConversationDraftItems(surface);}
      else owner.attachments=remaining;
    }
    if(surface==="panel"&&visible)captureConversationPanelDraft({fromState:true});
  }
  if(!messages||messages.some(message=>Number(message.id)===Number(event.message_id)))return;
  const live=messages.find(message=>message.streaming),index=live?messages.indexOf(live):messages.length;
  const message={role:"user",id:event.message_id,text:event.text,metadata:{folder_refs:event.folder_refs},ts:event.ts||new Date().toISOString()};messages.splice(index,0,message);
  if(live)live.ts=new Date(Math.max(Date.now(),new Date(message.ts).getTime()+1)).toISOString();
  if((surface==="panel"&&S.conversationPanel!==owner))return;
  const article=live&&document.querySelector(`[data-live-agent="${live.localId}"]`);
  if(article){
    const template=document.createElement("template");template.innerHTML=conversationMessages([{...message,originalIndex:index}],{surface});
    if(!conversationMessageDate(message,messages[index-1]))template.content.querySelector('.conversation-date-divider')?.remove();
    article.before(template.content);
  }else render();
  if(surface==="panel")rememberConversationPanel(owner);
}
async function conversationSteer(surface,recovering=false){
  const owner=(surface==="panel"?S.conversationPanel:S),box=conversationInputElement(surface),text=conversationInputValue(box).trim(),id=conversationChatId(surface);
  if((!recovering&&conversationSendDisabled(surface,true,text))||owner.steerSending||!id)return;
  const attachments=conversationAttachments(surface),folders=conversationFolderAttachments(attachments);
  const folderRefs=[],message=conversationMessageFromDraft(text,[],folderRefs,folders);
  const request=conversationSteerMatchesDraft(owner.steerRequest,text,attachments)?owner.steerRequest:{
    text,folderIds:folders.map(item=>item.localId),key:`steer-${Date.now()}-${Math.random().toString(36).slice(2)}`
  };
  owner.steerRequest=request;owner.steerSending=true;conversationSyncSendState(surface);
  if(surface==='panel'&&S.surface==='source-pipeline')RunTeamsSourcePipelines.revealOnSend(owner);
  try{
    let result;
    do{
      result=await api(`/api/chat/${id}/steer`,"POST",{message,...conversationFolderSendFields(folderRefs),request_id:request.key});
      if(result.error){delete owner.steerRequest;throw new Error(result.error);}
      if(result.pending)await new Promise(resolve=>setTimeout(resolve,300));
    }while(result.pending);
    if(!result.accepted||!result.message_id)throw Object.assign(new Error("接收状态待确认。输入已保留，请刷新对话。"),{messageKey:"conversationDetail.steerUnknown"});
    conversationSteerAccepted(surface,{...result,request_id:request.key},surface!=="chat"?owner:null);delete owner.steerRequest;
  }catch(error){if(owner.steerAcknowledged===request.key)delete owner.steerRequest;else toast(error.message||"暂时无法确认是否已接收。输入已保留，请先刷新对话。","err",error.messageKey||(!error.message?"conversationDetail.steerUnknown":undefined));}
  finally{owner.steerSending=false;if((surface!=="panel"||S.conversationPanel===owner))conversationSyncSendState(surface);}
}
function conversationSyncSendState(surface){
  const box=conversationInputElement(surface),button=box?.closest('.ccomposer')?.querySelector('.sendbtn'),busy=(surface==="panel"?S.conversationPanel?.busy:S.chatBusy);
  if(!button)return;
  button.disabled=box.dataset.composing==='true'||conversationSendDisabled(surface,!!busy,conversationInputValue(box));
  const [key,fallback]=conversationSendLabel(surface,!!busy);
  button.dataset.appI18nTitle=key;
  button.dataset.appI18nAriaLabel=key;
  const label=globalThis.RunTeamsLocale?.t(key,{},fallback)??fallback;
  button.title=label;
  button.setAttribute('aria-label',label);
}

function conversationCompositionContext(surface){
  return [surface==='panel'?S.conversationPanel:S.chatId,mainViewIdentity(),activeRailMode(),S.activeWorkspaceKey,_routeSequence,_workspaceBusinessGeneration];
}

function conversationCompositionCurrent(composition){
  const current=conversationCompositionContext(composition.surface);
  return composition.context.every((value,index)=>value===current[index]);
}

function conversationComposerDeferRender(){
  const composition=document.activeElement?.__conversationComposition;
  if(!composition||!conversationCompositionCurrent(composition))return false;
  composition.deferredRender=true;
  return true;
}

function conversationComposerFocused(box,surface){
  if(!box.__conversationCompositionBound){
    box.__conversationCompositionBound=true;
    box.addEventListener('compositionstart',()=>{
      box.__conversationComposition={surface,context:conversationCompositionContext(surface)};
      box.dataset.composing='true';
      conversationSyncSendState(surface);
    });
    const finish=()=>{
      const composition=box.__conversationComposition;
      if(!composition)return;
      delete box.__conversationComposition;
      delete box.dataset.composing;
      if(box.isConnected&&conversationCompositionCurrent(composition))conversationInputChanged(box,surface);
      if(composition.deferredRender)requestAnimationFrame(()=>{
        const focused=document.activeElement===box&&!box.__conversationComposition&&conversationCompositionCurrent(composition);
        const selection=focused?conversationSelectionOffsets(box):null;
        render();
        if(!focused||document.activeElement!==document.body||!conversationCompositionCurrent(composition))return;
        const next=conversationInputElement(surface);
        if(!next?.isContentEditable)return;
        next.focus({preventScroll:true});
        if(selection)restoreConversationSelection(surface,selection.start,selection.end);
      });
    };
    box.addEventListener('compositionend',finish);
    box.addEventListener('blur',()=>{
      if(box.__conversationComposition)requestAnimationFrame(()=>{if(document.activeElement!==box)finish();});
    });
  }
  captureConversationSelection(surface);
}

// The host owns requests/session lifecycle. This UI adapter only restores a
// rejected preflight's exact draft after the host captures its cleared editor.
async function conversationSubmit(surface,send){
  const panel=(surface==="panel"?S.conversationPanel:null),busy=panel?panel.busy:S.chatBusy;
  if(!send||S.workspaceStartup?.pending||conversationInputElement(surface)?.dataset.composing==='true')return;
  const owner=panel||S;
  if(conversationSteerMatchesDraft(owner?.steerRequest,conversationInputValue(conversationInputElement(surface)).trim(),conversationAttachments(surface))){if(conversationCanSteer(surface))return conversationSteer(surface,true);return;}
  if(conversationSendDisabled(surface,!!busy,conversationInputValue(conversationInputElement(surface)))){conversationSyncSendState(surface);return;}
  if(panel?.example_materials&&!validateConversationExampleMaterials(panel))return;
  // A message to a team's lead goes straight to the team, not behind the running turn.
  if(busy&&!(panel&&window.RunTeamsTeams?.ownsPanel(panel))){if(conversationQueueEnabled())return conversationQueueEnqueue(surface);if(conversationCanSteer(surface))return conversationSteer(surface);return;}
  const queue=conversationQueueState(surface);if(queue?.items.length){if(!conversationQueueEnqueue(surface))return;return conversationQueueResume(surface);}
  const messages=panel?(panel.messages||[]):(S.chatMsgs||[]),beforeCount=messages.length,previousFailure=messages.at(-1);
  const text=conversationInputValue(conversationInputElement(surface)),attachments=conversationAttachments(surface).slice(),capabilities=conversationCapabilities(surface).map(item=>({...item}));
  await send();
  if((surface==="panel"&&S.conversationPanel!==panel))return;
  const after=panel?(panel.messages||[]):(S.chatMsgs||[]),added=after.slice(beforeCount),failure=added.find(message=>message.ephemeral);
  const retry=previousFailure?.retryAccepted===false&&previousFailure.retryDraft;
  if(retry&&after[beforeCount-1]===previousFailure&&added.some(message=>message.role==="user"&&message.id)
    &&retry.text.trim()===text.trim()&&retry.attachments.length===attachments.length
    &&retry.attachments.every((item,index)=>item===attachments[index])
    &&JSON.stringify(retry.capabilities)===JSON.stringify(capabilities)){
    after.splice(beforeCount-1,1);
    render();
  }
  if(!failure)return;
  if(added.some(message=>message.role==="user")){failure.retryAccepted=true;return;}
  failure.retryDraft={text,attachments,capabilities};
  const current=conversationDraftValue(surface),value=current.trim()?current:text;
  setConversationDraftValue(surface,value);
  const box=conversationInputElement(surface);if(box)setConversationInputValue(box,value,conversationCapabilities(surface));
  if(surface==="panel")captureConversationPanelDraft();
  render();
  requestAnimationFrame(()=>{const editor=conversationInputElement(surface);if(editor){editor.focus();restoreConversationSelection(surface,value.length);}});
}

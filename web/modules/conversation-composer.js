/* Conversation input: drafts, attachments, capabilities and model choice. */
const EFFORT_LABELS={off:"关闭",on:"开启",minimal:"最少",low:"低",medium:"中",high:"高",xhigh:"超高",max:"最大",ultra:"超强"};
function refreshModelCatalogInBackground(catalog){
  if(!catalog?.revalidating)return;
  const before=JSON.stringify(S.modelCatalog),context=workspaceAccountCacheToken();
  const paint=()=>{if(context===workspaceAccountCacheToken()&&!S.booting&&before!==JSON.stringify(S.modelCatalog))render();};
  void refreshModelCatalog(false,{background:true,wait:true}).then(paint).catch(paint);
}
async function refreshModelCatalog(force,options={}){
  const sequence=(S.modelCatalogReadSequence||0)+1;S.modelCatalogReadSequence=sequence;const mutation=S.channelMutationVersion||0,context=workspaceAccountCacheToken(),before=JSON.stringify(S.modelCatalog);S.modelCatalogLoading=!options.background;const retained=S.modelCatalogReady&&S.modelCatalog.some(row=>row.status==='ready');if(!options.background&&!retained){S.modelCatalogReady=false;if(typeof conversationSyncSendState==='function'){conversationSyncSendState('chat');conversationSyncSendState('panel');}if(typeof accountRefreshModelDefaults==='function')accountRefreshModelDefaults();}
  try{const r=await modelChannelData().models(force,options);if(!r)return S.modelCatalog;if(r.error||!Array.isArray(r.channels))throw new Error(r.error||'模型目录不可用');if(sequence!==S.modelCatalogReadSequence||mutation!==(S.channelMutationVersion||0)||context!==workspaceAccountCacheToken())return S.modelCatalog;S.modelCatalog=r.channels;S.modelCatalogReadState='ready';S.modelCatalogError=r.channels.some(row=>row.error&&(!row.status||row.status==='error'))?'模型目录暂时无法更新':'';saveModelCatalogSnapshot(S.modelCatalog);window.dispatchEvent(new Event('runteams:model-catalog-updated'));
    if(S.chatCfg&&!S.chatCfg.model)normalizeConversationModelConfig(S.chatCfg);
    const panels=new Set([S.conversationPanel,...Object.values(S.conversationPanelsByWorkspace||{}),...Object.values(S.conversationPanelsByChat||{})].filter(Boolean));let activeChanged=false;
    panels.forEach(panel=>{const changed=normalizeConversationModelConfig(panel);if(panel===S.conversationPanel&&changed)activeChanged=true;});
    if(activeChanged&&S.conversationPanel?.id&&!S.conversationPanel.loading&&!S.conversationPanel.runtimeSaving&&!S.conversationPanel.runtimeUnconfirmed)persistConversationPanelConfig().catch(()=>{});if(!options.wait&&r.revalidating)refreshModelCatalogInBackground(r);return S.modelCatalog;
  }catch(error){if(sequence===S.modelCatalogReadSequence&&mutation===(S.channelMutationVersion||0)&&context===workspaceAccountCacheToken()&&!S.modelCatalog.some(row=>row.status==='ready')){S.modelCatalogReadState='error';S.modelCatalogError='模型目录暂时无法更新';}throw error;}finally{if(sequence===S.modelCatalogReadSequence&&context===workspaceAccountCacheToken()){S.modelCatalogReady=true;S.modelCatalogLoading=false;if(typeof conversationSyncSendState==='function'){conversationSyncSendState('chat');conversationSyncSendState('panel');}if((!options.background||before!==JSON.stringify(S.modelCatalog))&&typeof accountRefreshModelDefaults==='function')accountRefreshModelDefaults();}}
}
function channelCatalog(channel){return RunTeamsModelChannels.catalog(S,channel);}
function effectiveModelValue(channel,value){return String(value||'');}
function catalogModel(c,value){ const actual=effectiveModelValue(c,value);return (channelCatalog(c).models||[]).find(x=>String(x.value||"")===String(actual)); }


function effortItems(c,model,current,compact){
  const item=catalogModel(c,model),values=[...((item&&item.efforts)||[])];
  if(!item)return [{value:"",label:compact?"模型默认":"思考：模型默认"}];
  if(!values.length)return [{value:"",label:compact?"模型默认":"思考：模型默认"}];
  return values.map(value=>({value,label:(compact?"":"思考：")+(EFFORT_LABELS[value]||value)}));
}
function defaultEffort(c,model){
  const item=catalogModel(c,model),values=(item&&item.efforts)||[];if(!values.length)return "";
  if(['kimi-code','antigravity'].includes(c?.provider)&&values.includes(item.default_effort))return item.default_effort;
  if(values.includes("high"))return "high";
  return values[Math.floor(values.length/2)];
}
function normalizedEffort(c,model,current){ const item=catalogModel(c,model),values=(item&&item.efforts)||[];if(!values.length)return "";return values.includes(current)?current:defaultEffort(c,model); }
function modelChannelAvailable(channel){return RunTeamsModelChannels.connected(S,channel);}
function preferredModelChannel(preferredId){
  const available=S.channels.filter(channel=>modelChannelAvailable(channel)&&latestFlagshipModel(channel));
  return available.find(channel=>String(channel.id)===String(preferredId))
    ||(S.providerCatalog||[]).map(provider=>available.find(channel=>channel.provider===provider.id)).find(Boolean)
    ||available[0]||null;
}
function normalizeConversationModelConfig(panel){
  if(!panel||panel.busy||panel.loading||panel.runtimeSaving||panel.runtimeUnconfirmed||S.settingsPreferencesState!=='ready')return false;
  if(S._modelCatalogPendingIds?.size)return false;
  const currentView=panel.model?RunTeamsModelChannels.composer(S,panel):null;
  const unavailable=!!(currentView&&['removed','disconnected'].includes(currentView.status));
  if(panel.model&&!unavailable)return false;
  if(unavailable){
    if(!S.modelCatalogReady||!RunTeamsModelChannels.hasSelectableModels(S))return false;
    const config=defaultChatConfig(panel.scope_pipeline_id??null,chatRuntimeScopeOf(panel));
    if(!config.model)return false;
    const selected=S.channels.find(c=>String(c.id)===String(config.channel_id));
    panel.channel_id=config.channel_id;panel.model=config.model;
    panel.reasoning_effort=panel.reasoning_effort?normalizedEffort(selected,config.model,panel.reasoning_effort):config.reasoning_effort;
    return true;
  }
  const originalChannelId=panel.channel_id,originalEffort=panel.reasoning_effort||'';
  // Device storage can assign a channel before a pipeline or downloaded employee chat has a model.
  const deviceChat=panel.kind==='general'&&(panel.work_storage_scope==='device'||panel.storage_scope==='device');
  const useDeviceDefault=deviceChat&&(panel.context?.source_pipeline_workspace||
    (panel.subject_type==='employee'&&!panel.context?.local_employee_package));
  if(useDeviceDefault){
    if(panel.busy||panel.loading||!S.modelCatalogReady)return false;
    const preferredId=String(accountSettingsPrefs().default_model||'').split('::')[0];
    const preferred=S.channels.find(channel=>String(channel.id)===preferredId);
    if(preferred?.enabled&&channelCatalog(preferred).status==='unknown')return false;
  }
  if(panel.kind==='employee_design'||useDeviceDefault){
    const config=defaultChatConfig(panel.scope_pipeline_id??null,chatRuntimeScopeOf(panel));
    if(!config.model)return false;
    const selected=S.channels.find(c=>String(c.id)===String(config.channel_id));
    panel.channel_id=config.channel_id;panel.model=config.model;
    panel.reasoning_effort=originalEffort?normalizedEffort(selected,config.model,originalEffort):config.reasoning_effort;
    return true;
  }
  let channel=S.channels.find(c=>String(c.id)===String(originalChannelId));
  if(!modelChannelAvailable(channel)&&(panel.id||(panel.kind&&panel.kind!=='general')))return false;
  if(channel&&!agentChannelState(channel).known)return false;
  if(!modelChannelAvailable(channel))channel=preferredModelChannel(S.chatModelPrefs&&S.chatModelPrefs.channel_id);
  // A failed refresh cannot erase an explicit saved selection.
  if(!channel)return false;
  const frozen=panel.context?.local_employee_package?.runtime,defaults=accountSettingsPrefs();
  const choice=String(defaults.default_model||'').split('::'),models=channelCatalog(channel).models||[];
  const model=String(frozen?.channel_id)===String(channel.id)&&models.some(item=>item.value===frozen.model)?frozen.model:
    choice[0]===String(channel.id)&&models.some(item=>item.value===choice[1])?choice[1]:latestFlagshipModel(channel);
  if(!model)return false;
  const preferred=originalEffort||frozen?.effort||defaults.default_effort||'';
  panel.channel_id=channel.id;panel.model=model;panel.reasoning_effort=normalizedEffort(channel,model,preferred);
  return true;
}
function rememberChatModel(c,model,effort){if(!c)return;const id=String(c.id),actualModel=effectiveModelValue(c,model),actualEffort=normalizedEffort(c,actualModel,effort),next={channel_id:c.id,by_channel:{...(S.chatModelPrefs&&S.chatModelPrefs.by_channel||{})}};next.by_channel[id]={model:actualModel,reasoning_effort:actualEffort};S.chatModelPrefs=next;try{localStorage.setItem(CHAT_MODEL_PREFS_KEY,JSON.stringify(next));}catch(e){}if(S.modelDisplaySnapshot&&S.modelDisplaySnapshot.scope===RunTeamsHost.session.displayScope(S)){const prefs=accountSettingsPrefs(),chosen=String(prefs.default_model||'').split('::'),configured=S.channels.find(item=>String(item.id)===chosen[0]);if(!(configured&&modelChannelAvailable(configured)&&channelCatalog(configured).models.some(item=>item.value===chosen[1]))){const autoModel=latestFlagshipModel(c)||actualModel;S.modelDisplaySnapshot={...S.modelDisplaySnapshot,selection:{channel_id:c.id,model:autoModel,reasoning_effort:normalizedEffort(c,autoModel,prefs.default_effort)}};}}if(S.modelCatalogReady&&!S._modelCatalogPendingIds?.size)saveModelCatalogSnapshot(S.modelCatalog);}

function formatFileSize(bytes){ const n=Number(bytes)||0;return n<1024?n+" B":(n<1048576?(n/1024).toFixed(n<10240?1:0)+" KB":(n/1048576).toFixed(1)+" MB"); }
const CHAT_FILE_EXTENSIONS=".png .jpg .jpeg .webp .pdf .txt .md .markdown .csv .tsv .json .jsonl .yaml .yml .xml .html .htm .css .scss .less .js .jsx .ts .tsx .mjs .cjs .py .rb .php .java .kt .kts .swift .go .rs .c .h .cc .cpp .hpp .cs .sh .zsh .fish .sql .toml .ini .cfg .conf .log .ipynb".split(" ");
const CHAT_FILE_ACCEPT=CHAT_FILE_EXTENSIONS.join(",");
function setConversationAttachments(surface,items){;if(surface==="panel"){if(S.conversationPanel){S.conversationPanel.attachments=items;scheduleConversationPanelDraftSave();}}else S.chatAttachments=items;}
function setConversationCapabilities(surface,items){;if(surface==="panel"){if(S.conversationPanel){S.conversationPanel.capabilities=items;scheduleConversationPanelDraftSave();}}else S.chatCapabilities=items;}
function setConversationDraftValue(surface,value){;if(surface==="panel"){if(S.conversationPanel){S.conversationPanel.input=value;S.conversationPanel.draft_restored=false;scheduleConversationPanelDraftSave();}}else S.chatDraft=value;}
function rerenderConversation(surface){;if(surface==="panel")render();else rerenderChatKeepingDraft();}
const CAPABILITY_MARKER_OPEN="\uE000",CAPABILITY_MARKER_CLOSE="\uE001",CAPABILITY_MARKER_RE=/\uE000([A-Za-z0-9_-]+)\uE001/g;
let _conversationMentionSeq=0;
const _conversationSelections={chat:null,panel:null};
const _conversationCapabilityInsertions={chat:null,panel:null};
function setConversationInputValue(box,value,items){if(!box)return;if(box.dataset)box.dataset.empty=String(!String(value||"").trim());if(box.classList?.contains("ccomposer-editor"))box.innerHTML=conversationEditorHtml(value,items||[]);else box.value=value;autoSizeChatInput(box);}
function restoreConversationSelection(surface,start,end=start){const box=conversationInputElement(surface);if(!box)return;const a=conversationDomPoint(box,start),b=conversationDomPoint(box,end),range=document.createRange(),selection=window.getSelection();try{range.setStart(a.node,a.offset);range.setEnd(b.node,b.offset);selection.removeAllRanges();selection.addRange(range);_conversationSelections[surface]={start,end};}catch(e){}}
function captureConversationSelection(surface){const box=conversationInputElement(surface),value=conversationSelectionOffsets(box);if(value)_conversationSelections[surface]=value;}
function refreshConversationDraftItems(surface){
  const box=conversationInputElement(surface),composer=box&&box.closest(".ccomposer");if(!composer)return;
  const items=composer.querySelector(".cfoot-left > .cattachments");
  const restoreDraftPreview=items?.contains(document.activeElement)?conversationDraftPreviewTarget(document.activeElement):null;
  const materials=composer.querySelector('.conversation-materials');
  if(materials){
    materials.innerHTML=conversationMaterialChips();
    composer.dataset.localReferences=String(conversationSupportsLocalReferences(surface));
  }
  if(items)items.innerHTML=conversationDraftItemsHtml(surface);
  conversationSyncSendState(surface);
  if(document.activeElement===document.body)restoreDraftPreview?.()?.focus({preventScroll:true});
}
function addConversationCapability(surface,item){
  let items=conversationCapabilities(surface),stored=items.find(x=>conversationCapabilityKey(x)===conversationCapabilityKey(item));if(!stored){stored={...item,mention_id:conversationMentionId()};items=[...items,stored];setConversationCapabilities(surface,items);}else if(!stored.mention_id){stored={...stored,mention_id:conversationMentionId()};items=items.map(value=>value===items.find(x=>conversationCapabilityKey(x)===conversationCapabilityKey(item))?stored:value);setConversationCapabilities(surface,items);}
  const box=conversationInputElement(surface);if(!box)return;const selected=_conversationCapabilityInsertions[surface]||_conversationSelections[surface]||{start:conversationInputValue(box).length,end:conversationInputValue(box).length};_conversationCapabilityInsertions[surface]=null;box.focus();restoreConversationSelection(surface,selected.start,selected.end);const selection=window.getSelection(),range=selection&&selection.rangeCount?selection.getRangeAt(0):null;if(!range)return;range.deleteContents();const template=document.createElement("template");template.innerHTML=conversationCapabilityMentionHtml(stored);const chip=template.content.firstChild;range.insertNode(chip);range.setStartAfter(chip);range.collapse(true);selection.removeAllRanges();selection.addRange(range);conversationInputChanged(box,surface);
}
function clearConversationCapabilities(surface){const value=conversationDraftValue(surface).replace(CAPABILITY_MARKER_RE,"");setConversationCapabilities(surface,[]);setConversationDraftValue(surface,value);const box=conversationInputElement(surface);if(box)setConversationInputValue(box,value,[]);}
function addConversationFiles(surface,files){
  const next=[...conversationAttachments(surface)],uploads=next.filter(item=>item.kind!=="folder_path");let total=uploads.reduce((n,x)=>n+x.size,0),count=uploads.length;
  for(const file of Array.from(files||[])){
    if(count>=10){toast("最多可添加 10 个附件。","err","composer.attachmentCount");break;}
    if(!acceptedChatFile(file)){toast("不支持「"+file.name+"」的格式。","err","composer.fileFormat",{name:file.name});continue;}
    if(file.size>10*1024*1024){toast("「"+file.name+"」超过 10 MB。","err","composer.fileSize",{name:file.name});continue;}
    if(total+file.size>25*1024*1024){toast("附件总大小不能超过 25 MB。","err","composer.attachmentSize");break;}
    const kind=/^image\//.test(file.type)||/\.(png|jpe?g|webp)$/i.test(file.name)?"image":"file";
    next.push({localId:(surface==="panel"?"pf":"f")+Date.now()+Math.random().toString(16).slice(2),name:file.name,size:file.size,mime_type:file.type||"application/octet-stream",kind,file,preview:kind==="image"?URL.createObjectURL(file):""});total+=file.size;count++;
  }
  setConversationAttachments(surface,next);refreshConversationDraftItems(surface);
}
async function openConversationAttachmentPicker(surface){
  closePop();
  if(!(S.appInfo&&S.appInfo.native_attachment_picker)){document.getElementById(surface==="panel"?"conversation_files":"chat_files")?.click();return;}
  const panel=surface==="panel"?S.conversationPanel:null;
  const chatId=S.chatId,windowKey=S.activeWorkspaceKey,generation=_workspaceBusinessGeneration;
  const ownsSelection=()=>{
    if(generation!==_workspaceBusinessGeneration)return false;
    if(surface!=="panel")return S.chatId===chatId&&S.activeWorkspaceKey===windowKey;
    if(!panel)return false;
    const windows=S.workspaceWindows||[];
    if(S.conversationPanel===panel&&(!windowKey||windows.some(row=>row.key===windowKey)))return true;
    return windows.some(row=>_workspaceStateByKey.get(row.key)?.conversationPanel===panel);
  };
  try{
    const result=await api("/api/attachments/pick","POST",{});
    if(!ownsSelection())return;
    if(result.error){toast(result.error,"err");return;}
    addConversationPickedAttachments(surface,result.items||[],panel);
  }catch(e){if(ownsSelection())toast("无法打开文件选择器，请重试。","err","composer.pickerFailed");}
}
function addConversationPickedAttachments(surface,items,panel=S.conversationPanel){
  const additions=items.map(item=>({localId:(surface==="panel"?"pp":"p")+item.token,pickToken:item.token,name:item.name,size:item.size,kind:item.kind,file_count:item.file_count||1,mime_type:item.kind==="folder"?"inode/directory":"application/octet-stream"}));
  if(!additions.length)return;
  if(surface==="panel"&&panel!==S.conversationPanel){
    panel.attachments=[...(panel.attachments||[]),...additions];
    captureConversationPanelDraft({panel,fromState:true});
    return;
  }
  setConversationAttachments(surface,[...conversationAttachments(surface),...additions]);
  refreshConversationDraftItems(surface);
}
function removeConversationAttachment(surface,id){const items=conversationAttachments(surface),item=items.find(x=>x.localId===id);if(item&&item.preview)URL.revokeObjectURL(item.preview);setConversationAttachments(surface,items.filter(x=>x.localId!==id));if(item?.kind==="folder_path")refreshConversationDraftItems(surface);else rerenderConversation(surface);}
function clearConversationAttachments(surface){conversationAttachments(surface).forEach(x=>{if(x.preview)URL.revokeObjectURL(x.preview);});setConversationAttachments(surface,[]);}
function addConversationLocalReferences(surface,items,panel=S.conversationPanel){
  if(surface==="panel"&&S.conversationPanel!==panel)return;
  const next=conversationAttachments(surface).slice();
  for(const item of items){if(!next.some(x=>x.kind==="local_asset"&&x.grant_id===item.grant_id))next.push({...item,localId:`ref-${item.grant_id}`});}
  if(next.filter(item=>item.kind!=="folder_path").length>10){toast("每次最多添加 10 项内容。","err","localReference.limit");return;}
  setConversationAttachments(surface,next);refreshConversationDraftItems(surface);
}
async function prepareConversationLocalReferences(surface,out,panel,isCurrent=()=>true,{selectOnly=false}={}){
  if(!isCurrent()||(surface==="panel"&&(S.conversationPanel!==panel||panel?.busy)))return;
  if(out.error){toast(out.error,"err",out.error==="无法读取本地路径，请从＋选择文件或文件夹"?"localReference.pathMissing":undefined);return;}
  const ready=out.references||[],pending=out.pending||[];
  const current=conversationAttachments(surface);
  if(!selectOnly&&current.filter(item=>item.kind!=="folder_path").length+ready.filter(ref=>!current.some(item=>item.grant_id===ref.grant_id)).length+pending.length>10){toast("每次最多添加 10 项内容。","err","localReference.limit");return;}
  if(pending.length){
    // Choosing, dropping or pasting is the user's explicit selection.
    // Register only identities here; task confirmation still gates content use.
    const confirmed=await api("/api/local-references/confirm","POST",{tokens:pending.map(item=>item.token)});
    if(!isCurrent()||(surface==="panel"&&(S.conversationPanel!==panel||panel?.busy)))return;
    if(confirmed.error){toast(confirmed.error,"err");return;}
    ready.push(...(confirmed.references||[]));S.localAssetGrants=null;
  }
  if(!isCurrent()||(surface==="panel"&&(S.conversationPanel!==panel||panel?.busy)))return;
  if(selectOnly)return ready;
  addConversationLocalReferences(surface,ready,panel);
}
function prepareWindowsReferenceDrop(bridge,files,library){
  const id=crypto.randomUUID();
  return new Promise((resolve,reject)=>{
    const cleanup=()=>{clearTimeout(timer);bridge.removeEventListener('message',receive);};
    const fail=()=>{cleanup();reject(new Error(RunTeamsLocale.t('localReference.pathMissing')));};
    const receive=event=>{
      if(event.data?.kind!=='reference-drop'||event.data.id!==id)return;
      if(!event.data.result){fail();return;}
      cleanup();resolve(event.data.result);
    };
    const timer=setTimeout(fail,365000);
    bridge.addEventListener('message',receive);
    try{bridge.postMessageWithAdditionalObjects('reference-drop:'+id+':'+library.library_id+':'+library.generation,Array.from(files));}
    catch(error){fail();}
  });
}
async function readConversationLocalReferenceEvent(surface,source,files){
  const panel=S.conversationPanel;if(panel?.busy)return;
  const library=S.localLibrary;
  const current=()=>S.conversationPanel===panel&&S.localLibrary===library&&!panel?.busy;
  try{
    const bridge=window.chrome?.webview;
    const out=source==='drop'&&files&&bridge?.postMessageWithAdditionalObjects
      ?await prepareWindowsReferenceDrop(bridge,files,library)
      :await api(`/api/local-references/${source}`,"POST",{});
    if(!current())return;
    if(out.empty){
      toast("找不到本地路径。请重新复制，或点按加号选择文件。","err","localReference.pathMissing");
      return;
    }
    await prepareConversationLocalReferences(surface,out,panel,current);
  }
  catch(error){if(current())toast(error.message||"无法添加本地引用。请重试。","err",error.message?undefined:"localReference.addFailed");}
}
async function openConversationLocalReferencePicker(surface){
  closePop();const panel=S.conversationPanel;
  if(!S.appInfo?.native_attachment_picker){toast("请在这台电脑上的 RunTeams 桌面端选择本地文件。","info","localReference.desktopOnly");return;}
  try{await prepareConversationLocalReferences(surface,await api("/api/local-references/pick","POST",{}),panel);}catch(error){toast(error.message||"无法打开本地文件选择器。请重试。","err",error.message?undefined:"localReference.pickerFailed");}
}
function applyConversationPaste(surface,box,files,text){
  if(files.length){addConversationFiles(surface,files);return;}
  if(box?.isContentEditable)document.execCommand("insertText",false,text);
}
function syncChatEmptyState(box){
  const cards=document.querySelector(".cscroll .cegs");if(!cards)return;
  const hidden=!!conversationInputValue(box).replace(CAPABILITY_MARKER_RE,"").trim();cards.classList.toggle("is-hidden",hidden);cards.setAttribute("aria-hidden",hidden?"true":"false");
}
function latestFlagshipModel(channel){return RunTeamsModelChannels.automaticModel(channelCatalog(channel));}

// A new chat opens with the model and thinking level last chosen on the same page: the left panel, one team's page, one employee.
const CHAT_RUNTIME_BY_PAGE_KEY="runteams_chat_runtime_by_page_v1";
function chatRuntimeByPage(){try{const value=JSON.parse(localStorage.getItem(CHAT_RUNTIME_BY_PAGE_KEY)||"null");return value&&typeof value==="object"&&!Array.isArray(value)?value:{};}catch(e){return {};}}
function chatRuntimeScopeOf(panel){
  const context=panel?.context||{};
  if(context.source_pipeline_workspace)return "pipeline:"+(RunTeamsSourcePipelines.referenceKey(context.source_pipeline_workspace)||"");
  const employee=typeof RunTeamsEmployeeDirectory!=="undefined"?RunTeamsEmployeeDirectory.forPanel?.(panel)?.key:"";
  return employee?"employee:"+employee:"rail";
}
function rememberPageRuntime(scope,choice){
  if(!scope||scope.endsWith(":")||!choice?.channel_id||!choice.model)return;
  const all=chatRuntimeByPage();delete all[scope];
  all[scope]={channel_id:choice.channel_id,model:choice.model,reasoning_effort:choice.reasoning_effort||""};
  const keys=Object.keys(all);for(const key of keys.slice(0,Math.max(0,keys.length-100)))delete all[key];
  try{localStorage.setItem(CHAT_RUNTIME_BY_PAGE_KEY,JSON.stringify(all));}catch(e){}
}
function pageRuntime(scope){
  const saved=scope&&!scope.endsWith(":")?chatRuntimeByPage()[scope]:null;
  const channel=saved&&S.channels.find(item=>String(item.id)===String(saved.channel_id));
  if(!channel||!modelChannelAvailable(channel)||!channelCatalog(channel).models.some(item=>item.value===saved.model))return null;
  return {channel_id:channel.id,model:saved.model,reasoning_effort:normalizedEffort(channel,saved.model,saved.reasoning_effort)};
}
function defaultChatConfig(scopePipelineId=null,pageScope=""){
  const remembered=pageRuntime(pageScope);
  if(remembered)return {...remembered,scope_pipeline_id:scopePipelineId||null,extensions_enabled:false};
  const defaults=accountSettingsPrefs(),chosen=String(defaults.default_model||'').split('::'),configured=S.channels.find(item=>String(item.id)===chosen[0]);
  if(configured&&modelChannelAvailable(configured)&&channelCatalog(configured).models.some(item=>item.value===chosen[1]))return {channel_id:configured.id,model:chosen[1],reasoning_effort:normalizedEffort(configured,chosen[1],defaults.default_effort),scope_pipeline_id:scopePipelineId||null,extensions_enabled:false};
  const channel=preferredModelChannel(S.chatModelPrefs?.channel_id),model=channel?latestFlagshipModel(channel):'',effort=channel?normalizedEffort(channel,model,defaults.default_effort):'';
  return {channel_id:channel?.id??null,model,reasoning_effort:effort,scope_pipeline_id:scopePipelineId||null,extensions_enabled:false};
}
function initializeNewConversationModel(panel=S.conversationPanel){
  if(!panel||panel.busy||panel.loading||panel.kind&&panel.kind!=='general'||!S.modelCatalogReady||S.settingsPreferencesState!=='ready')return false;
  if(S._modelCatalogPendingIds?.size)return false;
  if(panel.id!=null){
    const changed=normalizeConversationModelConfig(panel);
    if(changed&&panel===S.conversationPanel&&!panel.runtimeSaving&&!panel.runtimeUnconfirmed&&typeof persistConversationPanelConfig==='function')void persistConversationPanelConfig().catch(()=>{});
    return changed;
  }
  if(panel.model)return false;
  Object.assign(panel,defaultChatConfig(panel.scope_pipeline_id??null,chatRuntimeScopeOf(panel)));return Boolean(panel.model);
}

function pluginIdentity(item){return String(item&&item.id||item&&item.name||"").trim().toLowerCase();}
function channelEnvironment(channelId){
  const id=String(channelId??""),environment=S.environment||{},installed=(environment.plugins||[]).filter(x=>String(x.channel_id)===id&&x.enabled!==false),installedIds=new Set(installed.map(pluginIdentity));
  const available=(environment.available_plugins||[]).filter(x=>String(x.channel_id)===id&&!installedIds.has(pluginIdentity(x)));
  return {plugins:installed,available_plugins:available};
}
function capabilityFromPlugin(item){return {kind:item.kind||"plugin",id:item.id||item.name,label:item.display_name||item.name||item.id,description:item.description||"",icon_url:item.icon_url||"",channel_id:item.channel_id,...(item.kind==="skill"?{trigger_name:item.trigger_name||item.id,plugin_id:item.plugin_id||""}:{})};}
function capabilityMenuItemsFor(channelId,openPicker,addCapability,installCapability){const env=channelEnvironment(channelId),extensions=[...env.plugins.map(x=>({...x,_installed:true})),...env.available_plugins.map(x=>({...x,_installed:false}))].sort((a,b)=>String(a.display_name||a.name||a.id).localeCompare(String(b.display_name||b.name||b.id),"zh-CN",{sensitivity:"base"})),items=[{head:true,label:"添加",labelKey:"composer.addHeading"},{label:"文件和文件夹",labelKey:"composer.files",icon:"paperclip",fn:openPicker},{head:true,label:"技能",labelKey:"composer.skills"}];
  extensions.forEach(x=>{const c=capabilityFromPlugin(x);items.push({label:c.label,description:c.description,iconUrl:c.icon_url,icon:"package",capability:true,searchText:[c.label,c.description,x.id,x.name].filter(Boolean).join(" "),keepOpen:!x._installed,fn:x._installed?()=>addCapability(c):(row=>installCapability(x,row,addCapability))});});
  items.push({empty:true,label:extensions.length?"没有匹配的技能":"暂无已安装扩展",labelKey:extensions.length?"composer.noMatches":"composer.noExtensions",labelKey:extensions.length?"composer.noMatches":"composer.noExtensions",labelKey:extensions.length?"composer.noMatches":"composer.noExtensions",labelKey:extensions.length?"composer.noMatches":"composer.noExtensions",labelKey:extensions.length?"composer.noMatches":"composer.noExtensions",labelKey:extensions.length?"composer.noMatches":"composer.noExtensions",hidden:extensions.length>0});
  return items;}
let _conversationCapabilitySearch=null;
function beginConversationCapabilitySearch(surface,session=null){const box=conversationInputElement(surface);if(!box)return;const selected=conversationSelectionOffsets(box)||_conversationSelections[surface]||{start:conversationInputValue(box).length,end:conversationInputValue(box).length};const search=_conversationCapabilitySearch=session&&session.surface===surface?session:{surface,baseValue:conversationInputValue(box),start:selected.start,end:selected.end,query:""};_conversationCapabilityInsertions[surface]={start:search.start,end:search.end};filterConversationCapabilityMenu(search.query||"");if(search.trigger==='mention')return;requestAnimationFrame(()=>{if(_conversationCapabilitySearch===search&&box.isConnected){box.focus();restoreConversationSelection(surface,search.start,search.end);}});}
function endConversationCapabilitySearch(restore=true){
  const session=_conversationCapabilitySearch;if(!session)return;
  if(session.page){if(!conversationCapabilityPageContext(session.page))restore=false;session.page.closed=true;clearTimeout(session.page.timer);}
  _conversationCapabilitySearch=null;
  if(!restore){_conversationCapabilityInsertions[session.surface]=null;return;}
  // @ searches are real draft text. Closing the menu must not roll back edits.
  if(session.trigger==='mention')return;
  const box=conversationInputElement(session.surface);setConversationDraftValue(session.surface,session.baseValue);
  if(box){setConversationInputValue(box,session.baseValue,conversationCapabilities(session.surface));box.focus();restoreConversationSelection(session.surface,session.start,session.end);if(session.surface==="chat")syncChatEmptyState(box);}
}
function updateConversationCapabilitySearch(box,surface){
  const session=_conversationCapabilitySearch,menu=document.getElementById("popmenu");if(!session||session.surface!==surface||!menu||!menu.classList.contains("chat-add-menu"))return false;
  if(session.page&&!conversationCapabilityPageContext(session.page)){endConversationCapabilitySearch(false);closePop();return false;}
  if(box.dataset.composing==='true')return session.trigger!=='mention';
  const value=conversationInputValue(box),prefix=session.baseValue.slice(0,session.start),suffix=session.baseValue.slice(session.end);
  if(session.trigger==='mention'){
    const mention=conversationMentionQuery(value,conversationSelectionOffsets(box));
    if(!mention||mention.start!==session.start||value.slice(0,mention.start)!==prefix||value.slice(mention.end)!==suffix){endConversationCapabilitySearch(false);closePop();return false;}
    Object.assign(session,mention,{baseValue:value});_conversationCapabilityInsertions[surface]={start:mention.start,end:mention.end};filterConversationCapabilityMenu(mention.query);return false;
  }
  let query=value;if(value.startsWith(prefix)&&(!suffix||value.endsWith(suffix))){const suffixLength=suffix.length;query=value.slice(prefix.length,suffixLength?value.length-suffixLength:value.length);}session.query=query;filterConversationCapabilityMenu(query);return true;
}
function alignConversationCapabilityMenu(){
  const menu=document.getElementById("popmenu"),box=_conversationCapabilitySearch&&conversationInputElement(_conversationCapabilitySearch.surface),composer=box&&box.closest(".ccomposer");
  if(!menu?.classList.contains("chat-add-menu")||!composer)return;
  const composerTop=composer.getBoundingClientRect().top;
  if(menu._capabilityPage){
    menu.style.maxHeight=Math.max(0,Math.min(280,innerHeight*0.4,composerTop-14))+"px";
    menu.style.left=Math.max(8,Math.min(menu._capabilityPage.anchor.getBoundingClientRect().left,innerWidth-menu.offsetWidth-8))+"px";
  }
  menu.style.top=Math.max(8,composerTop-menu.offsetHeight-6)+"px";
}
function filterConversationCapabilityMenu(value){const menu=document.getElementById("popmenu");if(!menu||!menu.classList.contains("chat-add-menu"))return;if(menu._capabilityPage){filterConversationCapabilityPages(menu._capabilityPage,value);return;}const query=String(value||"").trim().toLowerCase(),rows=[...menu.querySelectorAll("a[data-i]")];rows.forEach(row=>{row.hidden=!!query&&!String(row.dataset.search||"").includes(query);if(row.hidden)row.classList.remove("active");});const empty=menu.querySelector(".chat-capability-empty");if(empty)empty.hidden=rows.some(row=>!row.hidden);alignConversationCapabilityMenu();}

function setCapabilityInstallDetail(row,text,state,key){let detail=row.querySelector(".menu-copy small");if(!detail){detail=document.createElement("small");row.querySelector(".menu-copy")?.appendChild(detail);}detail.textContent=text;detail.className="install-detail "+state;if(key){detail.dataset.appI18n=key;window.RunTeamsLocale?.apply(detail);}}

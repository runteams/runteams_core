/* Composer input: runtime control, keyboard, paste and drop, and the capability menu. */

/* One shared runtime entry reads live state while retaining the originating draft. */
function conversationRuntimeControl(surface,disabled=false,pendingMarkup){
  const startup=S.workspaceStartup,origin=S.conversationPanel;
  if(origin?.runtimeUnconfirmed)return `<button type="button" class="conversation-runtime-retry" id="conversation_runtime_recheck" data-app-i18n="runtimeSelector.checkSaved" aria-describedby="conversation_runtime_unconfirmed" onclick="checkSavedConversationRuntime()">重试</button><span id="conversation_runtime_unconfirmed" class="sr-only" data-app-i18n="runtimeSelector.unconfirmed">暂时无法确认设置是否已保存，请重试。</span>`;
  if(origin&&!origin.busy&&!origin.loading&&S.modelCatalogReady&&S.settingsPreferencesState==='ready'&&!startup?.channelsPending&&normalizeConversationModelConfig(origin)&&origin.id&&!origin.runtimeSaving&&!origin.runtimeUnconfirmed)void persistConversationPanelConfig().catch(()=>{});
  const state=()=>{
    const current=S.conversationPanel,cfg=origin||{},view=RunTeamsModelChannels.composer(S,cfg),channel=S.channels.find(c=>String(c.id)===String(cfg.channel_id));
    const hasOwnModel=!!cfg.model;
    const efforts=hasOwnModel&&view.status==='ready'?effortItems(channel,cfg.model,cfg.reasoning_effort,true):[],effort=hasOwnModel&&view.status==='ready'?normalizedEffort(channel,cfg.model,cfg.reasoning_effort):cfg.reasoning_effort||view.effort||'';
    return {models:chatModelItems(cfg),value:chatRouteValue(cfg),modelLabel:view.label,modelLabelKey:!view.label&&S.settingsPreferencesState==='error'?'runtimeSelector.modelSettingsFailed':'',preview:view.selected,loading:!view.selected&&view.loading,saving:!!cfg.runtimeSaving,effort,efforts,effortLabel:EFFORT_LABELS[effort]||'模型默认',defaultEffort:defaultEffort(channel,cfg.model),disabled:disabled||!origin||current!==origin||!!(cfg.busy||cfg.loading||cfg.saving)||view.displayOnly&&!RunTeamsModelChannels.hasSelectableModels(S),failed:view.failed||!!startup?.channelsError,status:view.status};
  };
  const view=state();
  if(conversationEmployeeCreation(origin)&&(!view.models.length||view.failed)){
    const catalogUnavailable=S.channels.some(channel=>{
      if(!RunTeamsModelChannels.connection(S,channel).ready)return false;
      const catalog=channelCatalog(channel);
      return catalog.status==='error'||!!catalog.error||!!catalog.refresh_error||S.modelCatalogReadState==='error';
    });
    if(catalogUnavailable||S.modelCatalogLoading){
      const feedback=RunTeamsLoadFailure.sectionStatus({
        loading:S.modelCatalogLoading,loadingLabel:'正在读取模型目录',loadingKey:'composer.runtimeLoading',
        title:'模型目录读取失败',titleKey:'employeeCreate.catalogFailed',key:'employee-create-catalog',
        retry:'retryEmployeeCreationCatalog()',focusFallback:'#conversation_runtime'
      });
      return '<span class="conversation-runtime-control employee-create-runtime-status">'+feedback+
        '<span data-app-i18n="employeeCreate.modelLabel">模型</span></span>';
    }
  }
  if(!view.preview&&(!origin?.model&&S.settingsPreferencesState==='error'||!S.modelCatalogReady&&S.modelCatalogReadState==='error'))return RunTeamsLoadFailure.button({variant:'local',compact:true,label:'无法更新模型状态。重试',labelKey:'runtimeSelector.refreshRetry',busyLabelKey:'composer.runtimeLoading',retry:'conversationRefreshRuntime()',buttonClassName:'csel runtime-csel'});
  if(startup?.channelsPending&&!view.preview)return pendingMarkup??RunTeamsStaticPages.runtimePending();
  if(startup?.channelsError&&!view.preview)return RunTeamsLoadFailure.button({variant:'local',compact:true,label:'无法读取模型渠道，输入已保留。重试',labelKey:'runtimeSelector.channelRetry',busyLabelKey:'composer.runtimeLoading',retry:'conversationRefreshRuntime()',buttonClassName:'csel runtime-csel'});
  const control=runtimeCsel(surface==='overview'?'overview_runtime':'conversation_runtime',{
    getState:state,disabled:view.disabled,pendingMarkup,
    settleInBackground:true,
    onModel:value=>{if(state().disabled)return;return conversationPanelRouteChanged(value);},
    onEffort:value=>{if(state().disabled||state().status!=='ready')return;return conversationPanelEffortChanged(value);}
  });
  return view.failed&&view.status!=='ready'?`<span class="conversation-runtime-control">${control}<button type="button" class="conversation-runtime-retry" data-app-i18n="runtimeSelector.refreshRetry" onclick="conversationRefreshRuntime()">无法更新模型状态。重试</button></span>`:control;
}

async function retryEmployeeCreationCatalog(){
  const panel=S.conversationPanel,scope=workspaceAccountCacheToken();
  try{
    await refreshModelCatalog(true,{wait:true});
    if(panel===S.conversationPanel&&scope===workspaceAccountCacheToken()&&!panel.model)initializeNewConversationModel(panel);
  }catch(error){}
  finally{if(panel===S.conversationPanel&&scope===workspaceAccountCacheToken())render();}
}

async function conversationRefreshRuntime(){
  const token=workspaceAccountCacheToken(),panel=S.conversationPanel;
  const paint=()=>{
    if(token!==workspaceAccountCacheToken()||panel!==S.conversationPanel)return;
    if(!panel?.model&&S.settingsPreferencesState==='ready'&&!S._modelCatalogPendingIds?.size)initializeNewConversationModel(panel);
    if(S.workspaceStartup){S.workspaceStartup.channelsError=S.settingsPreferencesState==='error'&&!panel?.model?'对话偏好暂时无法读取，请重试。':'';if(!S._modelCatalogPendingIds?.size){S.workspaceStartup.channelsPending=false;S.workspaceStartup.pending=false;}}
    if(S.settingsPreferencesState==='ready'&&!S._modelCatalogPendingIds?.size)saveModelCatalogSnapshot(S.modelCatalog);render();
  };
  try{
    await Promise.all([accountSettingsReadPreferences(S.settingsPreferencesState==='error'),modelChannelData().configuration(true,{progressive:true,force:true,onCatalog:paint})]);
    paint();
  }catch(error){if(token===workspaceAccountCacheToken()){S.modelCatalogReadState='error';render();}}
}

function conversationSendLabel(surface,busy){
  if(busy){
    if(conversationQueueEnabled())return ["composer.queue","加入队列（仅文字）"];
    if(conversationCanSteer(surface))return ["composer.steer","补充要求（仅文字）"];
    return ["composer.wait","回复完成后可发送"];
  }
  if(surface==="panel"){
    const panel=S.conversationPanel;
    if(conversationEmployeeGuidance(panel)?.unconfirmed)return ["employeeChat.sendWaitForEmployee","员工信息待确认，暂时无法发送"];
    if(typeof conversationEmployeeAssetMissing==="function"&&conversationEmployeeAssetMissing(panel))return ["employeeChat.sendRestoreEmployee","请先恢复这名员工，再发送消息"];
  }
  if(conversationQueueState(surface)?.items.some(item=>item.uncertain))return ["composer.queue","加入队列（仅文字）"];
  return ["composer.send","发送"];
}

function conversationComposer(options){
  const connecting=!!S.workspaceStartup?.pending;
  const surface=options.surface,draftItems=conversationDraftItemsHtml(surface),docked=(surface==="panel"),value=conversationDraftValue(surface);
  if(!options.busy&&!connecting&&conversationChannelId(surface)){
    modelChannelData().warmCapabilityPage(conversationChannelId(surface),conversationChatId(surface));
  }
  const keydown=(docked?"conversationPanelKeydown":"chatKeydown"),stopAction=docked?"stopConversationPanel":"stopChat",stopping=!!options.stopping,action=options.sendAction;
  const [sendKey,title]=conversationSendLabel(surface,!!options.busy);
  const placeholder=options.placeholder||"说说你想做什么";
  const promptKey=options.placeholderCopy?.key||(placeholder==="说说你想做什么"?"composer.prompt":placeholder==="描述员工要负责的工作"?"employeeCreate.prompt":"");
  const promptMarkers=promptKey?` data-app-i18n-aria-label="${promptKey}" data-app-i18n-data-placeholder="${promptKey}"${options.placeholderCopy?.vars?` data-app-i18n-vars="${esc(JSON.stringify(options.placeholderCopy.vars))}"`:""}`:"";
  const runtimeControls=options.hideRuntime?'':options.runtimeControl!=null?`<div class="copt runtime" ${options.busy?'inert aria-disabled="true"':''}>${options.runtimeControl}</div>`:`<div class="copt route" ${options.busy?'inert aria-disabled="true"':''}>${options.modelControl}</div><div class="copt effort" ${options.busy?'inert aria-disabled="true"':''}><span class="copt-label" data-app-i18n="composer.thinking">思考</span>${options.effortControl}</div>`;
  const content=`${options.scopeControl||""}${options.contextControl||""}<div class="ccomposer-editor" id="${options.inputId}" role="textbox" aria-multiline="true" aria-label="${esc(placeholder)}" data-placeholder="${esc(placeholder)}" ${promptMarkers} data-empty="${String(!String(value).trim())}" contenteditable="true" oninput="conversationInputChanged(this,'${surface}',event)" onbeforeinput="conversationBeforeInput(event)" onpaste="conversationPaste(event,'${surface}')" onkeydown="${keydown}(event)" onkeyup="conversationComposerSelectionChanged('${surface}')" onmouseup="conversationComposerSelectionChanged('${surface}')" onfocus="conversationComposerFocused(this,'${surface}')">${conversationEditorHtml(value,conversationCapabilities(surface))}</div><div class="cfoot"><div class="cfoot-left"${options.busy?" inert":""}><input id="${options.fileInputId}" class="cfile-input" type="file" multiple accept="${CHAT_FILE_ACCEPT}" onchange="conversationFilesPicked('${surface}',this.files);this.value=''"><button class="cattach-btn" type="button" data-menu-trigger="quiet" aria-haspopup="menu" aria-expanded="false" title="添加内容" aria-label="添加内容" data-app-i18n-title="composer.add" data-app-i18n-aria-label="composer.add" onpointerdown="event.preventDefault();captureConversationSelection('${surface}')" onclick="conversationAddMenu(event,'${surface}')" ${options.busy||connecting?"disabled":""}>${ICON("plus")}</button>${docked?`<div class="conversation-materials">${conversationMaterialChips()}</div>`:''}${typeof RunTeamsWorkFolders!=="undefined"?RunTeamsWorkFolders.markup(surface,!!options.busy):""}<div class="cattachments" aria-label="已添加资料" data-app-i18n-aria-label="composer.attachments">${draftItems}</div>${runtimeControls}</div><div class="cfoot-right">${options.busy?`<button type="button" class="conversation-composer-stop" aria-label="${stopping?'正在停止':'停止回复'}" data-app-i18n-aria-label="composer.${stopping?'stopping':'stop'}" ${stopping?'disabled':''} onclick="${stopAction}()">${ICON('stop')}</button>`:''}<button class="sendbtn" title="${esc(title)}" aria-label="${esc(title)}" data-app-i18n-title="${sendKey}" data-app-i18n-aria-label="${sendKey}" ${connecting&&S.workspaceStartup?.profilePending?'aria-busy="true"':""} onclick="conversationSubmit('${surface}',()=>${action}())" ${conversationSendDisabled(surface,!!options.busy,value)?"disabled":""}>${ICON("arrow")}</button></div></div>${connecting?workspaceStartupNotice():""}`;
  return `${conversationProviderBanner(surface)}<div data-conversation-queue="${surface}">${conversationQueueMarkup(surface)}</div>${conversationQuestionDock(surface)}${RunTeamsStaticPages.composer(content,{surface,busy:options.busy,attributes:`data-local-references="${conversationSupportsLocalReferences(surface)}" ondragover="conversationDragOver(event)" ondragleave="this.classList.remove('dragging')" ondrop="conversationDrop(event,'${surface}')"`})}`;
}

function conversationComposerKeydown(event,surface){if(event.key!=="Enter")return;const capabilityMenu=document.getElementById("popmenu")?.classList.contains("chat-add-menu");if(event.isComposing||event.keyCode===229||event.currentTarget?.dataset?.composing==="true"){if(capabilityMenu)event.stopPropagation();return;}if(event.shiftKey)return;if(capabilityMenu)return;if(typeof accountSettingsPrefs==='function'&&accountSettingsPrefs().send_mode==='meta-enter'&&!event.metaKey&&!event.ctrlKey)return;event.preventDefault();event.stopPropagation();if(event.repeat)return;conversationSubmit(surface,()=>(surface==="panel"?sendConversationPanel():sendChat()));}

function chatKeydown(event){conversationComposerKeydown(event,"chat");}

function conversationPanelKeydown(event){conversationComposerKeydown(event,"panel");}

function conversationBeforeInput(event){if(!event.isComposing&&event.currentTarget?.dataset?.composing!=='true'&&event.inputType==="insertParagraph"){event.preventDefault();document.execCommand("insertLineBreak",false,null);}}

function conversationInputChanged(box,surface,event){
  if(event?.isComposing||box.dataset.composing==='true')return;
  const value=conversationInputValue(box),visibleValue=value.replace(CAPABILITY_MARKER_RE,"");box.dataset.empty=String(!value.trim());autoSizeChatInput(box);conversationSyncSendState(surface);captureConversationSelection(surface);const filtering=updateConversationCapabilitySearch(box,surface);if(filtering)return;setConversationDraftValue(surface,value);if(surface==="panel"&&!visibleValue.trim())clearConversationExampleMaterials();refreshConversationDraftItems(surface);if(surface==="chat")syncChatEmptyState(box);conversationOpenMentionSearch(box,surface);
}

function conversationMentionQuery(value,selection){
  if(!selection||selection.start!==selection.end)return null;
  const before=String(value).slice(0,selection.start),match=/(?:^|[ \n])@([^\s@\uE000-\uE003]*)$/.exec(before);
  if(!match)return null;
  const tail=String(value).slice(selection.start).match(/^[^\s@\uE000-\uE003]*/)[0],query=match[1]+tail;
  if(query.length>240)return null;
  return {start:before.lastIndexOf('@'),end:selection.start+tail.length,query};
}

function conversationOpenMentionSearch(box,surface){
  if(box.dataset.composing==='true'||S.workspaceStartup?.pending||(surface==='panel'?S.conversationPanel?.busy:S.chatBusy))return;
  const value=conversationInputValue(box);if(!value.includes('@')||document.getElementById('popmenu'))return;const mention=conversationMentionQuery(value,conversationSelectionOffsets(box));if(!mention)return;
  showConversationCapabilityMenu(box,surface,{surface,trigger:'mention',baseValue:value,...mention});
}

function conversationComposerSelectionChanged(surface){
  const box=conversationInputElement(surface);
  if(!box||box.dataset.composing==='true')return;
  captureConversationSelection(surface);
  if(_conversationCapabilitySearch?.surface===surface&&_conversationCapabilitySearch.trigger==='mention')updateConversationCapabilitySearch(box,surface);
}

function conversationFilesPicked(surface,files){if(S.workspaceStartup?.pending)return Promise.resolve();const result=addConversationFiles(surface,files);conversationSyncSendState(surface);return Promise.resolve(result).then(()=>conversationSyncSendState(surface));}

function conversationDragOver(event){event.preventDefault();event.currentTarget.classList.add("dragging");}

function conversationSupportsLocalReferences(surface){
  const panel=S.conversationPanel;
  if(surface!=='panel'||!panel)return false;
  if(panel.context?.source_pipeline_workspace)return !!panel.example_materials?.requirements?.length;
  return conversationContextType(panel)==='worker'&&['chat','work'].includes(conversationIntent(panel));
}

async function conversationDrop(event,surface){
  event.preventDefault();event.currentTarget.classList.remove("dragging");
  if(S.workspaceStartup?.pending)return;
  if(conversationSupportsLocalReferences(surface)){
    if(event.isTrusted)await readConversationLocalReferenceEvent(surface,"drop",event.dataTransfer?.files);
    return;
  }
  addConversationFiles(surface,event.dataTransfer&&event.dataTransfer.files);
}

async function conversationNativeLocalDrop(paths,x,y,isCurrent=()=>true){
  if(!isCurrent())return;
  const composer=document.elementFromPoint(x,y)?.closest('.ccomposer[data-local-references="true"]');if(!composer)return;
  const surface=composer.dataset.conversationSurface,panel=S.conversationPanel;if(panel?.busy)return;
  try{await prepareConversationLocalReferences(surface,await api("/api/local-references/prepare","POST",{paths}),panel,isCurrent);}catch(error){if(isCurrent())toast(error.message||"无法添加本地引用。请重试。","err",error.message?undefined:"localReference.addFailed");}
}

function addConversationFolderDraftAttachments(surface,paths){
  const items=conversationAttachments(surface).slice(),existing=new Set(items.filter(item=>item.kind==="folder_path").map(item=>item.path));
  for(const path of paths){
    if(existing.has(path))continue;
    items.push(conversationFolderDraftAttachment(path));
    existing.add(path);
  }
  setConversationAttachments(surface,items);
  refreshConversationDraftItems(surface);
}

async function conversationPaste(event,surface){
  const box=event.currentTarget,clipboard=event.clipboardData;
  let files=Array.from(clipboard?.files||[]);
  const items=Array.from(clipboard?.items||[]),text=clipboard?.getData("text/plain")||"";
  const types=Array.from(clipboard?.types||[]);
  const hasDirectory=items.some(item=>item.kind==="file"&&item.webkitGetAsEntry?.()?.isDirectory);
  const hasFileUrl=types.includes("public.file-url");
  if(!files.length&&!hasDirectory&&!hasFileUrl){
    files=items.filter(item=>item.kind==="file"&&item.type.startsWith("image/")).map(item=>item.getAsFile()).filter(Boolean);
  }
  const hasLocalFiles=hasDirectory||files.length>0||types.includes("Files")||hasFileUrl;
  const local=conversationSupportsLocalReferences(surface),panel=S.conversationPanel;
  if(local&&(panel?.busy||(!event.isTrusted&&hasLocalFiles))){event.preventDefault();return;}
  // Clipboard image data already has the bytes needed for an attachment.
  if(!hasDirectory&&!hasFileUrl&&files.length&&files.every(file=>file.type.startsWith("image/"))){
    event.preventDefault();
    addConversationFiles(surface,files);
    return;
  }
  const native=event.isTrusted&&(local||!hasLocalFiles)&&window.webkit?.messageHandlers?.runteamsLocalReferencePaste;
  if(!native&&!(event.isTrusted&&hasLocalFiles)){
    if(hasDirectory){
      event.preventDefault();
      toast("请在本机的 RunTeams 桌面端选择文件。","info","localReference.desktopOnly");
    }else if(files.length||box?.isContentEditable){
      event.preventDefault();
      applyConversationPaste(surface,box,files,text);
    }
    return;
  }

  event.preventDefault();
  const owner=surface==="panel"?panel:S.chatId;
  const isCurrent=()=>box.isConnected&&(surface==="panel"?S.conversationPanel:S.chatId)===owner&&(!local||!panel?.busy);
  const selected=conversationSelectionOffsets(box),draft=conversationInputValue(box);
  const canInsert=()=>{
    if(!box.isContentEditable||document.activeElement!==box||conversationInputValue(box)!==draft)return false;
    const current=conversationSelectionOffsets(box);
    return !!selected&&current?.start===selected.start&&current.end===selected.end;
  };
  try{
    let result;
    if(native&&local){
      const paths=await native.postMessage({});
      if(!isCurrent())return;
      result=paths.length?await api("/api/local-references/prepare","POST",{paths,paste:true}):{empty:true};
    }else if(native){
      try{
        result={folder_paths:await native.postMessage({folderPathsOnly:true})};
      }catch{
        // Older desktop shells have the bridge, but only allow worker composers.
        if(!isCurrent())return;
        const fallback=await api("/api/attachments/paste","POST",{}).catch(()=>null);
        result=fallback&&!fallback.error?fallback:{};
      }
    }else{
      result=await api(local?"/api/local-references/paste":"/api/attachments/paste","POST",{});
    }
    if(!isCurrent())return;
    if(result.error){
      if(local)await prepareConversationLocalReferences(surface,result,panel);
      else toast(result.error,"err");
      return;
    }
    const folders=result.folder_paths||[];
    if(folders.length)addConversationFolderDraftAttachments(surface,folders);
    if(local&&(result.references?.length||result.pending?.length)){
      await prepareConversationLocalReferences(surface,result,panel);
      return;
    }
    if(!local&&result.items?.length){
      addConversationPickedAttachments(surface,result.items);
      return;
    }
    if(folders.length)return;
    if(!hasDirectory){
      if(native){
        if(canInsert())applyConversationPaste(surface,box,files,text);
        return;
      }
      if(files.length&&(!local||files.every(file=>String(file.type||"").startsWith("image/")))){
        addConversationFiles(surface,files);
        return;
      }
    }
    toast("找不到文件。请重新复制路径，或用加号选择文件。","err","localReference.pathMissing");
  }catch(error){
    if(isCurrent())toast("无法粘贴。请重试，或点按加号添加本地引用。","err","localReference.pasteFailed");
  }
}

function readChatFile(item){return new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve({name:item.name,mime_type:item.mime_type,size:item.size,data:String(r.result||"").split(",",2)[1]||""});r.onerror=()=>reject(Object.assign(new Error("无法读取「"+item.name+"」。请重新添加。"),{messageKey:"composer.fileRead",messageVars:{name:item.name}}));r.readAsDataURL(item.file);});}

function autoSizeChatInput(box){
  if(!box)return;
  box.style.height="auto";
  const compact=!!box.closest?.(".conversation-main");
  const minHeight=compact?82:72;
  const maxHeight=compact?180:190;
  box.style.height=Math.min(maxHeight,Math.max(minHeight,box.scrollHeight))+"px";
}

function scrollChat(){ const s=document.getElementById("cscroll"); if(s) s.scrollTop=s.scrollHeight; }

function rerenderChatKeepingDraft(){ const old=document.getElementById("cbox"),draft=old?conversationInputValue(old):S.chatDraft,selection=old?conversationSelectionOffsets(old):null;S.chatDraft=draft;render();const box=document.getElementById("cbox");if(box){syncChatEmptyState(box);box.focus();if(selection)restoreConversationSelection("chat",selection.start,selection.end);} }

async function persistChatConfig(){if(S.chatId==="new"||S.chatId==null)return;const result=await api("/api/chat/"+S.chatId+"/config","POST",S.chatCfg);if(result.error&&!handleAgentChannelError(result.error,{channelId:S.chatCfg.channel_id,model:S.chatCfg.model}))toast(result.error,"err");}

async function ensureChatEnvironment(){if(RunTeamsModelChannels.extensionsReady(S,S.environment))return true;try{const result=await modelChannelData().extensions(false);if(!result)return false;if(result.error)throw new Error(result.error);S.environment=result;saveEnvironmentSnapshot(result);return true;}catch(e){toast("模型能力没有载入。请确认 Agent CLI 已连接","err","modelChannel.capabilitiesUnavailable");return false;}}

function conversationCapabilityMenuItems(surface,staticOnly=false){const items=staticOnly?[{head:true,label:"添加",labelKey:"composer.addHeading"},{label:"文件和文件夹",labelKey:"composer.files",icon:"paperclip",fn:()=>openConversationAttachmentPicker(surface)},{head:true,label:"技能",labelKey:"composer.skills"}]:capabilityMenuItemsFor(conversationChannelId(surface),()=>openConversationAttachmentPicker(surface),item=>addConversationCapability(surface,item),(plugin,row,add)=>installConversationCapability(surface,plugin,row,add));if(conversationSupportsLocalReferences(surface)){items.splice(1,1,{label:"本地文件和文件夹",labelKey:"composer.localFiles",icon:"folder",fn:()=>openConversationLocalReferencePicker(surface)});items.splice(2,0,{label:"上传附件",labelKey:"composer.upload",icon:"paperclip",fn:()=>openConversationAttachmentPicker(surface)});}if(surface==="panel"&&S.conversationPanel&&!conversationFixedContext(S.conversationPanel)&&conversationContext(S.conversationPanel).ambient_disabled&&currentPageContext()?.surface!=="chat")items.splice(2,0,{label:"参考当前页面",labelKey:"composer.referencePage",description:currentPageContext().label||"将当前页面添加为参考",descriptionKey:currentPageContext().label?undefined:"composer.pageHint",icon:"panel-right-open",fn:restoreConversationAmbientContext});const panel=surface==="panel"?S.conversationPanel:null;
  if(panel?.example_materials)items.unshift(...conversationExampleMaterialMenuItems(panel));
  if(panel?.storage_scope==="device"&&panel.kind==="general"&&(panel.context?.source_pipeline_workspace||
    (panel.subject_type==="employee"&&conversationIntent(panel)==="chat"&&!panel.context?.pipeline_work&&!panel.context?.employee_work))){
    const upload=items.find(item=>item.labelKey==="composer.upload"||item.labelKey==="composer.files");
    if(upload){upload.description="新会话可引用文本 PDF、MD、TXT";upload.descriptionKey="composer.assetSourcesHint";}
  }
  return items;}

function conversationInputElement(surface){return document.getElementById((surface==="panel"?"conversation_box":"cbox"));}

async function installConversationCapability(surface,plugin,row,addCapability){
  if(!row||row.dataset.installing==="1")return;row.dataset.installing="1";row.classList.remove("install-error");row.classList.add("installing");row.setAttribute("aria-busy","true");setCapabilityInstallDetail(row,"正在安装","installing","composer.installing");
  let completed=false;modelChannelData().invalidate();
  try{
    const result=await api("/api/environment/plugin/install","POST",{channel_id:plugin.channel_id||conversationChannelId(surface),plugin_id:plugin.id||plugin.name});if(result.error)throw Object.assign(new Error(result.error),{code:result.code});
    completed=true;const environment=await modelChannelData().extensions(true);
    if(!environment||environment.error)throw Error('安装结果尚未确认。');
    const found=environment.plugins.find(item=>String(item.channel_id)===String(plugin.channel_id||conversationChannelId(surface))&&pluginIdentity(item)===pluginIdentity(plugin));
    if(!found||found.enabled!==true)throw Error('安装或启用状态尚未确认。');
    S.environment=environment;saveEnvironmentSnapshot(environment);
    row.classList.remove("installing");row.classList.add("install-success");row.removeAttribute("aria-busy");setCapabilityInstallDetail(row,"安装完成","success","composer.installed");toast(`已安装并启用「${capabilityFromPlugin(plugin).label}」`,"info","composer.installedEnabled",{name:capabilityFromPlugin(plugin).label});await new Promise(resolve=>setTimeout(resolve,320));closePop();addCapability(capabilityFromPlugin(found));
  }catch(error){if(completed||error.code==='mutation_outcome_unknown'){row.dataset.installing='1';row.classList.remove('installing');row.removeAttribute('aria-busy');setCapabilityInstallDetail(row,'安装结果待确认','','composer.installUnknown');toast('暂时无法确认安装结果。请刷新技能与工具列表后再试。','info','composer.installCheck');return;}row.dataset.installing="";row.classList.remove("installing");row.classList.add("install-error");row.removeAttribute("aria-busy");row.title=error.message||"安装失败";const titleKey=error.message?window.RunTeamsLocale?.errorKey?.(error.message):"composer.installFailed";if(titleKey){row.dataset.appI18nTitle=titleKey;window.RunTeamsLocale?.apply(row);}else delete row.dataset.appI18nTitle;setCapabilityInstallDetail(row,"安装失败，点按重试","error","composer.installRetry");toast(error.message||"无法安装技能。","err",error.message?undefined:"composer.skillInstallFailed");}
}

function showConversationCapabilityMenu(anchor,surface,session=null){
 openMenu(anchor,conversationCapabilityMenuItems(surface,true),{variant:"chatAdd",positionAnchor:anchor.closest(".ccomposer")||anchor,placement:"above",
  onClose:()=>window.removeEventListener('resize',alignConversationCapabilityMenu)});
 if(_popAnchor!==anchor)return;
 const menu=document.getElementById("popmenu");if(!menu)return;
 window.addEventListener('resize',alignConversationCapabilityMenu);
 const state={anchor,surface,menu,channel:conversationChannelId(surface),scope:workspaceAccountCacheToken(),owner:surface==="panel"?S.conversationPanel:S.chatId,query:"",version:0,items:[],seen:new Set(),next:null,pending:false,error:"",closed:false};
 state.configuration=conversationCapabilityConfiguration(state.channel);menu._capabilityPage=state;menu.dataset.capabilityPaged="true";
 const list=document.createElement('div'),footer=document.createElement('div');list.className='chat-capability-list';footer.className='chat-capability-footer';menu.append(list,footer);state.list=list;state.footer=footer;
 menu.addEventListener('mouseover',event=>{const row=event.target.closest('a[data-i],.chat-capability-retry');if(row)menu.querySelectorAll('.active').forEach(node=>{if(node!==row)node.classList.remove('active');});});
 menu.addEventListener('scroll',()=>{if(menu.scrollHeight-menu.scrollTop-menu.clientHeight<=40)loadConversationCapabilityPage(state);},{passive:true});
 beginConversationCapabilitySearch(surface,session);if(_conversationCapabilitySearch)_conversationCapabilitySearch.page=state;
 loadConversationCapabilityPage(state,true);
}
function conversationCapabilityConfiguration(id){const c=(S.channels||[]).find(row=>String(row.id)===String(id));return JSON.stringify(c&&[c.id,c.provider,c.enabled,c.config_dir,c.executable,c.changeSequence]);}
function conversationCapabilityPageContext(state){return state.scope===workspaceAccountCacheToken()&&String(state.channel)===String(conversationChannelId(state.surface))&&state.owner===(state.surface==="panel"?S.conversationPanel:S.chatId)&&state.configuration===conversationCapabilityConfiguration(state.channel);}
function conversationCapabilityPageCurrent(state){return !state.closed&&state.menu.isConnected&&_popAnchor===state.anchor&&state.anchor.isConnected&&conversationCapabilityPageContext(state);}
function conversationCapabilitySkeleton(count){return `<div class="chat-capability-skeleton" role="status" aria-label="正在读取技能" data-app-i18n-aria-label="composer.skillsLoading" aria-busy="true" inert>${Array.from({length:count},()=>'<div class="chat-capability-skeleton-row" aria-hidden="true"><i class="skeleton-block capability-skeleton-icon"></i><i class="skeleton-block capability-skeleton-name"></i><i class="skeleton-block capability-skeleton-description"></i></div>').join('')}</div>`;}
function paintConversationCapabilityFooter(state){
 const footer=state.footer,pinned=state.pending&&state.items.length&&state.menu.scrollHeight-state.menu.scrollTop-state.menu.clientHeight<=40;footer.replaceChildren();
 if(state.pending)footer.innerHTML=conversationCapabilitySkeleton(state.items.length?3:5);
 else if(state.error){const text=document.createElement('span'),retry=document.createElement('button');text.textContent=state.error;const key=new Map([['技能列表暂时无法读取','skillsFailed'],['模型渠道尚未连接','channelDisconnected'],['技能分页位置未更新，请重试','skillsCursor']]).get(state.error);if(key)text.dataset.appI18n='composer.'+key;text.setAttribute('role','status');retry.type='button';retry.className='chat-capability-retry';retry.textContent='重试';retry.dataset.appI18n='composer.retry';retry.onclick=event=>{event.stopPropagation();if(state.restart){state.items=[];state.seen.clear();state.list.replaceChildren();state.next=null;}state.error='';loadConversationCapabilityPage(state,!state.items.length);};footer.append(text,retry);}
 else if(!state.items.length){const empty=document.createElement('div');empty.className='menu-empty';empty.textContent=state.query?'没有匹配的技能':'暂无可用技能';empty.dataset.appI18n=state.query?'composer.noMatches':'composer.noSkills';footer.append(empty);}
 alignConversationCapabilityMenu();if(pinned)state.menu.scrollTop=state.menu.scrollHeight;
}
function appendConversationCapabilityRows(state,items){
 for(const plugin of items){const key=String(plugin.channel_id)+':'+String(plugin.id||plugin.name);if(state.seen.has(key))continue;state.seen.add(key);state.items.push(plugin);
  const capability=capabilityFromPlugin(plugin),entry={label:capability.label,description:capability.description,iconUrl:capability.icon_url,icon:'package',capability:true};
  const holder=document.createElement('div');holder.innerHTML=menuItemsMarkup([entry]);const row=holder.firstElementChild;row.dataset.capabilityKey=key;
  const image=row.querySelector('img.menu-icon');
  if(image)image.addEventListener('error',()=>{image.outerHTML=ICON('package');},{once:true});
  row.querySelectorAll('b,small').forEach(label=>label.lang=/[\u3400-\u9fff]/.test(label.textContent)?'zh':'en');
  row.onmousedown=event=>event.preventDefault();row.onmouseenter=()=>{state.menu.querySelectorAll('.active').forEach(node=>node.classList.remove('active'));row.classList.add('active');};
  row.onclick=event=>{event.stopPropagation();if(!conversationCapabilityPageCurrent(state))return;if(!RunTeamsModelChannels.connected(S,(S.channels||[]).find(channel=>String(channel.id)===String(state.channel)))){state.error='模型渠道尚未连接';state.items=[];state.next=null;state.list.replaceChildren();paintConversationCapabilityFooter(state);return;}if(plugin._installed){closePop();addConversationCapability(state.surface,capability);}else installConversationCapability(state.surface,plugin,row,item=>addConversationCapability(state.surface,item));};state.list.append(row);
 }
}
async function loadConversationCapabilityPage(state,initial=false){
 if(!conversationCapabilityPageCurrent(state)||state.pending||state.error&&!initial||!initial&&!state.next)return;
 const version=state.version,cursor=initial?'':state.next;state.pending=true;state.error='';state.restart=false;paintConversationCapabilityFooter(state);
 try{
  const result=await modelChannelData().capabilityPage(state.channel,{after:cursor,query:state.query,limit:40,chatId:conversationChatId(state.surface)});
  if(!conversationCapabilityPageCurrent(state)){if(document.getElementById('popmenu')===state.menu&&_popAnchor===state.anchor)closePop();return;}if(version!==state.version)return;
  if(!result)throw Error('技能列表暂时无法读取');if(result.error){state.restart=result.code==='catalog_changed';throw Error(result.error);}
  if(result.next_cursor&&result.next_cursor===cursor)throw Error('技能分页位置未更新，请重试');
  appendConversationCapabilityRows(state,result.items);state.next=result.next_cursor;
 }catch(error){if(conversationCapabilityPageCurrent(state)&&version===state.version)state.error=error.message||'技能列表暂时无法读取';}
 finally{if(conversationCapabilityPageCurrent(state)&&version===state.version){state.pending=false;paintConversationCapabilityFooter(state);}}
}
function filterConversationCapabilityPages(state,value){
 const query=String(value||'').trim().slice(0,240);if(query===state.query)return;
 clearTimeout(state.timer);state.query=query;state.version++;state.pending=true;state.error='';state.items=[];state.seen.clear();state.next=null;state.list.replaceChildren();state.menu.scrollTop=0;paintConversationCapabilityFooter(state);
 state.timer=setTimeout(()=>{if(!conversationCapabilityPageCurrent(state))return;state.pending=false;loadConversationCapabilityPage(state,true);},160);
}
function conversationAddMenu(event,surface){showConversationCapabilityMenu(event.currentTarget,surface);}

async function stopChat(){
  if(!S.chatBusy||S.chatStopping)return;S.chatStopping=true;if(typeof RunTeamsCreatorWork!=='undefined'&&RunTeamsCreatorWork.requestStop(S.chatId)){S.chatStopRequested=true;render();return;}S.chatStopRequested=true;conversationQueueState('chat').paused=true;const snapshot=stopLiveAgentMessageImmediately(S.chatMsgs);render();
  if(S.chatId==null||S.chatId==="new"||!S.chatTurn)return;
  try{await requestConversationStop(S.chatId,S.chatTurn);}catch(error){S.chatStopping=false;S.chatStopRequested=false;restoreOptimisticallyStoppedMessage(snapshot);render();toast(error.message||"暂时无法确认是否已停止，请刷新任务状态。","err",!error.message?"conversationDetail.stopUnknown":undefined);}
}

function chatMenu(e,cid){ openMenu(e.currentTarget,[
  {label:railChatPinned(cid)?"取消置顶":"置顶",labelKey:railChatPinned(cid)?"conversationDetail.unpin":"conversationDetail.pin",icon:railChatPinned(cid)?"pin-off":"pin",fn:()=>togglePinnedChat(cid)},
  {label:"重命名",labelKey:"conversationDetail.rename",icon:"edit",fn:()=>renameChatSession(cid)},
  {label:"删除对话",labelKey:"conversationDetail.delete",icon:"trash",fn:()=>deleteChatSession(cid)},
],{variant:"railItem",...(e.type==="contextmenu"?{at:{x:e.clientX,y:e.clientY}}:{})}); }

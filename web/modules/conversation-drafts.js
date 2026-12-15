/* Attachments and the draft editor: files, folders, capability mentions and restoring a draft. */

function conversationAttachmentFolderCopy(item){
  const count=Number(item.file_count)||0,size=formatFileSize(item.size);
  return {key:count===1?"conversationAttachment.folderFile":"conversationAttachment.folderFiles",vars:{count,size},text:`${count} 个文件 ${size}`};
}

async function revealChatAttachment(button){
  button.disabled=true;
  try {
    const result=await api(button.dataset.revealAttachment,"POST",{});
    if(!result?.revealed)throw new Error(result?.error||"无法定位附件，请重试。");
  } catch(error){toast(error.message||"无法定位附件，请重试。","err");}
  finally{button.disabled=false;}
}

function chatFileCard(item,chatId,body,extraClass=""){
  const classes="cmessage-file"+(extraClass?" "+extraClass:"");
  const saved=/^[1-9]\d*$/.test(chatId)&&/^(?:[a-f0-9]{24}|asset-[1-9]\d*)$/.test(item.id);
  if(!saved||item.kind==="folder"||item.local_kind==="folder")return `<span class="${classes}">${body}</span>`;
  return `<button type="button" class="${classes}" data-reveal-attachment="/api/chat/${chatId}/attachment/${item.id}/reveal" onclick="revealChatAttachment(this)">${body}</button>`;
}

function conversationDraftPreviewTarget(button){
  const id=button?.dataset?.draftAttachmentPreview;
  if(!id)return null;
  const surface=button.closest('.ccomposer')?.dataset.conversationSurface;
  if(!surface)return null;
  const context=conversationCompositionContext(surface);
  return ()=>{
    if(!conversationCompositionCurrent({surface,context}))return null;
    return conversationInputElement(surface)?.closest('.ccomposer')
      ?.querySelector(`[data-draft-attachment-preview="${CSS.escape(id)}"]`);
  };
}

function previewChatImageAttachment(button){
  const source=button.querySelector("img");
  if(!source)return;
  button.focus({preventScroll:true});
  const title=source.alt||RunTeamsLocale.t('workRecordDetail.imagePreview',{},'图片预览');
  const returnFocus=conversationDraftPreviewTarget(button);
  const host=openChildDialog({className:'conversation-image-preview',title,
    attrs:`role="dialog" aria-modal="true" aria-label="${esc(title)}"`,
    closeLabelKey:'workRecordDetail.closePreview',manageFocus:true,
    returnFocus:returnFocus||undefined,
    body:'<div data-image-read-failure hidden>'+RunTeamsLoadFailure.markup({variant:'section',
      title:'无法读取文件',titleKey:'workRecordDetail.fileFailed'})+'</div>'});
  const image=document.createElement('img'),error=host.querySelector('[data-image-read-failure]');
  image.alt=source.alt;
  image.addEventListener('error',()=>{image.hidden=true;error.hidden=false;},{once:true});
  host.querySelector('.conversation-image-preview .mb').prepend(image);
  image.src=source.currentSrc||source.src;
  host.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.isComposing||event.defaultPrevented)return;
    event.preventDefault();event.stopPropagation();closeChildDialog();
  });
  RunTeamsLocale.apply(host);
}

function chatMessageAttachments(items,chatId=S.chatId,pending=false){
  if(!items.length)return "";
  const markup=items.map(item=>{
    if(item.kind==="folder_path")return `<span class="cmessage-file folder" title="${esc(item.path)}">${ICON("folder")}<span><b>${esc(item.name)}</b></span></span>`;
    if(item.kind==="local_asset"){
      const folder=item.local_kind==="folder";
      return chatFileCard(item,chatId,`${ICON(folder?"folder":"doc")}<span><b lang="${/[\u3400-\u9fff]/.test(item.name)?"zh":"en"}">${esc(item.name)}</b><small data-app-i18n="localReference.${folder?"folderDetail":"fileDetail"}">${folder?"文件夹":"文件"} · 仅在这台电脑使用</small></span>`,"local-reference");
    }
    const url=pending?(item.preview||""):chatAttachmentUrl(item,chatId);
    if(item.kind==="image"&&url){
      const name=esc(item.name||''),imageUrl=esc(url);
      const thumbnail=`<img src="${imageUrl}" alt="${name}" hidden onload="this.hidden=false" onerror="this.parentElement.hidden=true;this.parentElement.nextElementSibling.hidden=false">`;
      const preview=globalThis.chrome?.webview
        ?`<button type="button" class="cmessage-image" aria-label="${name}" aria-haspopup="dialog" onclick="previewChatImageAttachment(this)">${thumbnail}</button>`
        :`<a class="cmessage-image" aria-label="${name}" href="${imageUrl}" target="_blank" rel="noopener noreferrer">${thumbnail}</a>`;
      return `${preview}<span class="cmessage-file unavailable" data-chat-image-unavailable hidden title="${name}">${ICON('image')}<span><b>${name}</b><small data-app-i18n="workRecordDetail.fileFailed">无法读取文件</small></span></span>`;
    }
    const folder=item.kind==="folder",copy=folder?conversationAttachmentFolderCopy(item):null;
    const detail=copy?`<small data-app-i18n="${copy.key}" data-app-i18n-vars="${esc(JSON.stringify(copy.vars))}">${esc(copy.text)}</small>`
      :url?`<small>${esc(formatFileSize(item.size))}</small>`
      :pending?'<small data-app-i18n="conversationQueue.sending">正在发送</small>'
      :`<small data-app-i18n="conversationAttachment.unavailable" data-app-i18n-vars="${esc(JSON.stringify({size:formatFileSize(item.size)}))}">附件不可用 · ${esc(formatFileSize(item.size))}</small>`;
    const body=`${ICON(folder?"folder":"doc")}<span><b>${esc(item.name)}</b>${detail}</span>`;
    return chatFileCard(item,chatId,body,folder?"folder":url||pending?"":"unavailable");
  }).join("");
  return `<div class="cmessage-files">${markup}</div>`;
}

function chatMessageCapabilities(items){const global=(items||[]).filter(item=>!item.mention_token&&!item.mention_id);if(!global.length)return "";return `<div class="cmessage-capabilities">${global.map(item=>`<span>${conversationCapabilityIcon(item)}<b>${esc(item.label||item.id)}</b></span>`).join("")}</div>`;}

function chatMessageText(text,items){
  let html=esc(text);
  (items||[]).filter(item=>item.mention_token).forEach(item=>{const token=esc(item.mention_token),chip=`<span class="cmessage-capability-ref">${conversationCapabilityIcon(item)}<b lang="${/[\u3400-\u9fff]/.test(item.label||item.id)?"zh":"en"}">${esc(item.label||item.id)}</b></span>`;html=html.split(token).join(chip);});
  return html;
}

function conversationSplitFolders(text,refs){
  const value=String(text||"");
  if(!Array.isArray(refs)||!refs.length)return {text:value,paths:[]};
  const characters=Array.from(value),paths=[];
  let body="",at=0;
  for(const ref of refs){
    const {start,end}=ref||{};
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<at||start>=end||end>characters.length)continue;
    const path=characters.slice(start,end).join("");
    if(!conversationIsFolderPath(path))continue;
    const gap=characters.slice(at,start).join("");
    if(!paths.length||gap!=="\n")body+=gap;
    paths.push(path);
    at=end;
  }
  if(!paths.length)return {text:value,paths};
  body+=characters.slice(at).join("");
  if(at===characters.length&&body.endsWith("\n"))body=body.slice(0,-1);
  return {text:body,paths};
}

function conversationFolderAttachments(items){
  return (items||[]).filter(item=>item.kind==="folder_path");
}

function conversationFolderSendFields(refs,prefixLength=0){
  if(!refs.length)return {};
  return {folder_refs:prefixLength?refs.map(({start,end})=>({start:start+prefixLength,end:end+prefixLength})):refs};
}

function acceptedChatFile(file){ const ext=(file.name.match(/\.[^.]+$/)||[""])[0].toLowerCase();return CHAT_FILE_EXTENSIONS.includes(ext); }

function conversationAttachments(surface){return (surface==="panel"?((S.conversationPanel&&S.conversationPanel.attachments)||[]):S.chatAttachments);}

function conversationCapabilities(surface){return (surface==="panel"?((S.conversationPanel&&S.conversationPanel.capabilities)||[]):S.chatCapabilities);}

function conversationDraftValue(surface){return (surface==="panel"?((S.conversationPanel&&S.conversationPanel.input)||""):(S.chatDraft||""));}

function conversationChatId(surface){return (surface==="panel"?(S.conversationPanel&&S.conversationPanel.id):S.chatId);}

function conversationChannelId(surface){return (surface==="panel"?(S.conversationPanel&&S.conversationPanel.channel_id):(S.chatCfg&&S.chatCfg.channel_id));}

function conversationCapabilityKey(item){return `${item.kind}:${item.id}`;}

function conversationCapabilityIcon(item){return item.icon_url?`<img src="${esc(item.icon_url)}" alt="">`:ICON(item.kind==="mcp"?"flow":"package");}

function conversationMentionId(){return `m${Date.now().toString(36)}${(++_conversationMentionSeq).toString(36)}`;}

function conversationCapabilityMarker(id){return CAPABILITY_MARKER_OPEN+id+CAPABILITY_MARKER_CLOSE;}

function conversationIsFolderPath(path){
  return !path.includes("\0") && /^(?:\/|[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i.test(path);
}

function conversationFolderName(path){
  const separator = path.startsWith("/") ? "/" : /[\\/]/;
  return path.split(separator).filter(Boolean).pop() || path;
}

function conversationFolderDraftAttachment(path){
  return {kind:"folder_path",path,name:conversationFolderName(path),localId:`folder-${Date.now()}-${Math.random().toString(36).slice(2)}`};
}

function conversationInlineMarker(node){
  const data=node.dataset;
  if(data?.capabilityMention)return conversationCapabilityMarker(data.capabilityMention);
  return "";
}

function conversationCanonicalFromNode(root){
  const walk=node=>{if(node.nodeType===Node.TEXT_NODE)return node.nodeValue||"";if(node.nodeType!==Node.ELEMENT_NODE&&node.nodeType!==Node.DOCUMENT_FRAGMENT_NODE)return "";const marker=node.nodeType===Node.ELEMENT_NODE&&conversationInlineMarker(node);if(marker)return marker;if(node.nodeType===Node.ELEMENT_NODE&&node.tagName==="BR")return "\n";let value="";const block=node.nodeType===Node.ELEMENT_NODE&&/^(DIV|P)$/.test(node.tagName);for(const child of node.childNodes){const childBlock=child.nodeType===Node.ELEMENT_NODE&&/^(DIV|P)$/.test(child.tagName);if(childBlock&&value&&!value.endsWith("\n"))value+="\n";value+=walk(child);if(childBlock&&child.nextSibling&&!value.endsWith("\n"))value+="\n";}return value+(block&&node.nextSibling&&!value.endsWith("\n")?"\n":"");};
  return walk(root).replace(/\u00a0/g," ");
}

function conversationInputValue(box){
  return box&&box.classList?.contains("ccomposer-editor")?conversationCanonicalFromNode(box):String((box&&box.value)||"");
}

function conversationCapabilityMentionHtml(item){const label=String(item.label||item.id);return `<span class="cinline-capability" contenteditable="false" data-capability-mention="${esc(item.mention_id)}" title="${esc(item.description||label)}">${conversationCapabilityIcon(item)}<b lang="${/[\u3400-\u9fff]/.test(label)?"zh":"en"}">${esc(label.startsWith("$")?label:"$"+label)}</b></span>`;}

function conversationEditorHtml(value,items){
  const text=String(value||""),byId=new Map((items||[]).filter(item=>item.mention_id).map(item=>[item.mention_id,item]));
  const plain=part=>esc(part).replace(/\n/g,"<br>");
  let at=0,out="";
  for(const match of text.matchAll(CAPABILITY_MARKER_RE)){
    const [marker,id]=match;
    const item=byId.get(id);
    out+=plain(text.slice(at,match.index));
    if(item)out+=conversationCapabilityMentionHtml(item);
    at=match.index+marker.length;
  }
  return out+plain(text.slice(at));
}

function conversationSelectionOffsets(box){
  const selection=window.getSelection();
  if(!box||!selection||!selection.rangeCount||!box.contains(selection.anchorNode)||!box.contains(selection.focusNode))return null;
  const range=selection.getRangeAt(0);
  const measure=node=>{
    if(node.nodeType===Node.TEXT_NODE)return node.length;
    if(node.nodeType!==Node.ELEMENT_NODE)return 0;
    const marker=conversationInlineMarker(node);
    if(marker)return marker.length;
    if(node.tagName==="BR")return 1;
    return [...node.childNodes].reduce((sum,child)=>sum+measure(child),0);
  };
  const boundary=(target,targetOffset)=>{
    let total=0,done=false;
    const visit=node=>{
      if(done)return;
      const marker=conversationInlineMarker(node);
      if(marker){
        if(node!==target||targetOffset>0)total+=marker.length;
        done=node.contains(target);
        return;
      }
      if(node===target){
        if(node.nodeType===Node.TEXT_NODE)total+=Math.min(targetOffset,node.length);
        else for(let i=0;i<Math.min(targetOffset,node.childNodes.length);i++)total+=measure(node.childNodes[i]);
        done=true;
      }else if(node.nodeType===Node.TEXT_NODE||node.tagName==="BR"){
        total+=measure(node);
      }else if(node.nodeType===Node.ELEMENT_NODE){
        for(const child of node.childNodes)visit(child);
      }
    };
    visit(box);
    return total;
  };
  return {start:boundary(range.startContainer,range.startOffset),end:boundary(range.endContainer,range.endOffset)};
}

function conversationDomPoint(box,target){let remaining=Math.max(0,target),found=null;const visit=parent=>{for(let index=0;index<parent.childNodes.length&&!found;index++){const node=parent.childNodes[index];if(node.nodeType===Node.TEXT_NODE){const length=(node.nodeValue||"").length;if(remaining<=length){found={node,offset:remaining};return;}remaining-=length;continue;}if(node.nodeType!==Node.ELEMENT_NODE)continue;const marker=conversationInlineMarker(node);if(marker){const length=marker.length;if(remaining===0){found={node:parent,offset:index};return;}if(remaining<=length){found={node:parent,offset:index+1};return;}remaining-=length;continue;}if(node.tagName==="BR"){if(remaining===0){found={node:parent,offset:index};return;}if(remaining===1){found={node:parent,offset:index+1};return;}remaining-=1;continue;}visit(node);}};visit(box);return found||{node:box,offset:box.childNodes.length};}

function conversationMessageFromDraft(value,items,folderRefs,folders=[]){
  let text=String(value||"");
  (items||[]).filter(item=>item.mention_id).forEach(item=>{text=text.split(conversationCapabilityMarker(item.mention_id)).join(`[[capability:${item.mention_id}]]`);});
  let offset=Array.from(text).length;
  for(const {path} of folders){
    if(text){text+="\n";offset++;}
    const start=offset;
    text+=path;
    offset+=Array.from(path).length;
    folderRefs.push({start,end:offset});
  }
  return text;
}

function conversationDraftFromMessage(text,items,folderRefs){
  const {text:body,paths}=conversationSplitFolders(text,folderRefs);
  let value=body;
  (items||[]).filter(item=>item.mention_id).forEach(item=>{
    const token=item.mention_token||`[[capability:${item.mention_id}]]`;
    value=value.split(token).join(conversationCapabilityMarker(item.mention_id));
  });
  return {text:value,folders:paths.map(conversationFolderDraftAttachment)};
}

function restoreConversationSendDraft(surface,panel,message,original){
  const capabilities=message.capabilities||original?.capabilities||[];
  const saved=conversationDraftFromMessage(message.text||'',capabilities,message.folder_refs);
  const text=original?.text??saved.text;
  const restored=message.id?[...(message.attachments||[]).map(item=>({...item,localId:`withdrawn-${item.id}`,reuseId:item.id})),...saved.folders]:original?.attachments||[];
  const attachments=panel?(panel.attachments||[]):S.chatAttachments;
  const selected=panel?(panel.capabilities||[]):S.chatCapabilities;
  const input=panel?panel.input:S.chatDraft;
  const value=[text,input].filter(part=>part?.length).join('\n\n');
  const items=[...restored,...attachments.filter(item=>!restored.some(saved=>saved.localId===item.localId||item.reuseId&&saved.reuseId===item.reuseId||item.kind==='folder_path'&&saved.path===item.path))];
  const skills=[...capabilities,...selected.filter(item=>!capabilities.some(saved=>saved.mention_id?item.mention_id===saved.mention_id:!item.mention_id&&item.id===saved.id&&item.kind===saved.kind))];
  if(panel){
    Object.assign(panel,{input:value,attachments:items,capabilities:skills});
    if(!panel.example_materials&&original?.example)panel.example_materials=original.example;
  }else Object.assign(S,{chatDraft:value,chatAttachments:items,chatCapabilities:skills});
}

async function requestConversationStop(chatId,turn){
  const result=await api(`/api/chat/${chatId}/cancel`,'POST',turn?.message_id?{message_id:turn.message_id,withdraw:!!turn.operation_id}:{});
  if(result.error)throw new Error(result.error);
}

async function prepareConversationTurn(surface,chatId,files,current,includeFolder=true){
  if(!current())return null;
  const folder=includeFolder&&typeof RunTeamsWorkFolders!=='undefined'?await RunTeamsWorkFolders.prepare(surface):null;
  if(folder===false||!current())return null;
  try{
    const uploads=(typeof RunTeamsCreatorWork==='undefined'?null:RunTeamsCreatorWork.pendingInput(chatId)?.attachments)||await Promise.all(files.filter(item=>item.file).map(readChatFile));
    return current()?{folder,uploads}:null;
  }catch(error){
    if(current())toast(error.message||'无法读取附件。请重新添加。','err',error.messageKey||(!error.message?'composer.attachmentRead':undefined),error.messageVars);
    return null;
  }
}

function conversationCapabilitiesForSend(surface,value){return conversationCapabilities(surface).filter(item=>!item.mention_id||String(value).includes(conversationCapabilityMarker(item.mention_id))).map(item=>item.mention_id?{...item,mention_token:`[[capability:${item.mention_id}]]`}:item);}

function conversationDraftAttachment(surface,item){
  const url=chatAttachmentUrl(item,conversationChatId(surface)),local=item.kind==="local_asset",folderPath=item.kind==="folder_path",folder=item.local_kind==="folder"||folderPath;
  const copy=item.kind==="folder"?conversationAttachmentFolderCopy(item):null;
  const detail=local?`${folder?"文件夹":"文件"} · 仅在这台电脑使用`:folderPath?"":copy?.text||formatFileSize(item.size);
  const path=item.path||item.name||"",title=[path,detail].filter(Boolean).join(" ");
  const titleMarkers=local?` data-app-i18n-title="localReference.${folder?"folderTitle":"fileTitle"}" data-app-i18n-vars="${esc(JSON.stringify({path}))}"`:copy?` data-app-i18n-title="${copy.key}Title" data-app-i18n-vars="${esc(JSON.stringify({...copy.vars,path}))}"`:"";
  const label=`<span><b lang="${/[\u3400-\u9fff]/.test(item.name||"")?"zh":"en"}">${esc(item.name)}</b><small${local?` data-app-i18n="localReference.${folder?"folderDetail":"fileDetail"}"`:copy?` data-app-i18n="${copy.key}" data-app-i18n-vars="${esc(JSON.stringify(copy.vars))}"`:""}>${esc(detail)}</small></span>`;
  const content=item.kind==="image"&&url
    ?`<button type="button" class="cattachment-preview" data-draft-attachment-preview="${esc(item.localId)}" aria-haspopup="dialog" onclick="previewChatImageAttachment(this)"><img src="${esc(url)}" alt="${esc(item.name)}" aria-hidden="true">${label}</button>`
    :ICON(item.kind==="folder"||folder?"folder":"doc")+label;
  return `<div class="cattachment draft" title="${esc(title)}"${titleMarkers}>${content}<button type="button" class="cattachment-remove" title="移除" aria-label="移除 ${esc(item.name)}" data-app-i18n-title="localReference.remove" data-app-i18n-aria-label="localReference.removeNamed" data-app-i18n-vars="${esc(JSON.stringify({name:item.name||""}))}" onclick="removeConversationAttachment('${surface}','${item.localId}');conversationSyncSendState('${surface}')">${ICON("x")}</button></div>`;
}

function conversationDraftItemsHtml(surface){
  const bound=new Set(surface==='panel'?conversationExampleMaterialRows().map(row=>row.selected).filter(Boolean):[]);
  return conversationAttachments(surface).filter(item=>!bound.has(item)).map(item=>conversationDraftAttachment(surface,item)).join('');
}

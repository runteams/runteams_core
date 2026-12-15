/* Markdown rendering and the links inside it. */
// Markdown 数据契约（仅阅读态渲染）：cards.facts、runs.summary/body/error、
// human_requests.question/context、interventions.reason/context/recovery、
// workers.instructions、skills.instructions，以及 textarea 类型的岗位产出。
// 编辑控件保留原始 Markdown；事件流、状态和短参数值保持纯文本。
// 文档正文中的内部链接使用 runteams://document/<id>，
// 最终转换为当前应用内的 /docs?document=<id>，在应用窗口中打开。
function markdownLinkTarget(value,replyFiles=false){
  const raw=String(value||'').trim();
  const delivery=raw.match(/^\/api\/device\/work\/chats\/([1-9][0-9]*)\/submitted-deliveries\/[a-f0-9]{64}\.zip$/);
  if(delivery&&Number.isSafeInteger(Number(delivery[1])))return {kind:'delivery',chatId:Number(delivery[1]),href:raw};
  const setup=raw.match(/^(?:runteams:\/\/configuration\/|#runteams-configuration\/)([1-9][0-9]*)(?:\?position=([a-z][a-z0-9-]{0,79}))?$/);
  if(setup&&Number.isSafeInteger(Number(setup[1])))return {kind:'configuration',chatId:Number(setup[1]),position:setup[2]||'',href:raw};
  if(/^runteams:\/\/document\/[1-9][0-9]*(?:\?revision=[1-9][0-9]*)?(?:#[a-zA-Z0-9._:-]+)?$/.test(raw))return {kind:'document',href:raw};
  try{
    if(replyFiles && /^[a-z]:(?:\/(?!\/)|\\|%5c)/i.test(raw)){
      if(raw.includes('?'))return null;
      const path='/'+decodeURIComponent(raw.split('#')[0]).replaceAll('\\','/');
      if(/[\\\u0000]/.test(path)||path.split('/').includes('..')||path.includes('//'))return null;
      return {kind:'file',path,href:path.split('/').map(encodeURIComponent).join('/')};
    }
    if(replyFiles && !/^(?:[a-z][a-z0-9+.-]*:|[/?#])/i.test(raw) && !raw.includes('?')){
      const path=decodeURIComponent(raw.split('#')[0]);
      if(!/[\\\u0000]/.test(path) && !path.startsWith('/') && !path.split('/').includes('..') && /\.[\w-]+(?::[\d:-]+)?$/.test(path))
        return {kind:'file',path,href:raw};
    }
    const url=new URL(raw,location.origin);
    if(url.username||url.password)return null;
    const file=url.protocol==='file:'&&(!url.hostname||url.hostname==='localhost');
    if(!file&&(url.origin!==location.origin||!['http:','https:'].includes(url.protocol)))return null;
    const path=decodeURIComponent(url.pathname);
    if(file||/^\/(?:[A-Za-z]:|Users|Volumes|private|tmp|var|home|mnt|media|opt|etc|usr|Library|Applications|System)\//.test(path)){
      if(url.search||path.includes('\u0000'))return null;
      return {kind:'file',path,href:path.split('/').map(encodeURIComponent).join('/')};
    }
    const local=new URL(RunTeamsRoutes.unmount(url.href),location.origin);
    if(/^\/documents\/(?:local-[a-f0-9]{32}|[a-z][a-z0-9]{7})\/?$/.test(local.pathname)||local.pathname==='/docs'&&/^[1-9][0-9]*$/.test(local.searchParams.get('document')||''))return {kind:'document',href:url.href};
  }catch(error){}
  return null;
}
function markdownDefaultLinkTitle(link,key,fallback){
  if(link.hasAttribute('title'))return;
  link.setAttribute('data-app-i18n-title',key);
  link.setAttribute('title',globalThis.RunTeamsLocale?.t(key,{},fallback)??fallback);
}
function prepareMarkdownLink(link,replyFiles=false){
  const href=link.getAttribute('href')||'',target=markdownLinkTarget(href,replyFiles);
  if(target){
    if(target.kind==='file')link.setAttribute('href',target.href);
    link.removeAttribute('target');link.removeAttribute('rel');
    link.setAttribute('data-runteams-link',target.kind);
    if(target.kind==='delivery')markdownDefaultLinkTitle(link,'workRecordDetail.downloadArchive','下载压缩包');
    else if(target.kind==='file')markdownDefaultLinkTitle(link,'conversationDetail.showInFileManager','在文件管理器中显示');
    else if(target.kind!=='configuration')markdownDefaultLinkTitle(link,'conversationDetail.openDocumentInApp','在应用内打开文档');
  }else if(!href.startsWith('#')){link.target='_blank';link.rel='noopener noreferrer';}
}
async function openMarkdownLink(value,options={}){
  const target=markdownLinkTarget(value,!!options.replyChatId);if(!target)return false;
  const sequence=++_markdownLinkSequence,generation=_workspaceBusinessGeneration,scope=workspaceAccountCacheToken(),routeSequence=_routeSequence,switchSequence=_workspaceSwitchSequence,source=location.href;
  const currentRoute=()=>sequence===_markdownLinkSequence&&generation===_workspaceBusinessGeneration&&scope===workspaceAccountCacheToken()&&routeSequence===_routeSequence&&switchSequence===_workspaceSwitchSequence;
  const current=()=>currentRoute()&&(!options.isCurrent||options.isCurrent());
  try{
    if(target.kind==='delivery'){
      if(options.replyChatId!==target.chatId)return false;
      return RunTeamsRichDocuments.downloadSaved(target.href);
    }
    if(target.kind==='configuration'){
      const panel=S.conversationPanel||S.chatCfg;
      if(options.replyChatId!==target.chatId||Number(panel?.id)!==target.chatId)return false;
      if(panel.context?.source_pipeline_workspace){
        return await RunTeamsSourcePipelinePanels.configureChat(panel,target.position,current);
      }
      if(target.position)return false;
      const entry=RunTeamsEmployeeDirectory.forPanel(panel);
      if(!entry)return false;
      await RunTeamsEmployeeConfiguration.open(entry);
      return true;
    }
    if(target.kind==='file'){
      const result=await api('/api/local-files/reveal','POST',{path:target.path,chat_id:options.replyChatId??S.conversationPanel?.id??(S.chatId==='new'?null:S.chatId)});
      if(result.error)throw new Error(result.error);
      return true;
    }
    let id=documentInternalLinkId(target.href);
    let known=false;try{RunTeamsRoutes.toInternal(documentInternalLinkHref(id));known=!!id;}catch(error){}
    if(!id||!known){
      const local=target.href.startsWith('runteams:')?'/docs?document='+id:RunTeamsRoutes.unmount(target.href);
      if((/^\/documents\/local-/.test(local)||id)&&!RunTeamsHost.session.workspace(S)){
        await refreshDeviceDirectory({identityOnly:true,isCurrent:current});
      }else await RunTeamsHost.routes.readIndex?.({force:true});
      if(!current()||location.href!==source)return false;
      id=documentInternalLinkId(target.href);
    }
    if(!id)throw new Error('文档链接无效，或当前账户无法访问这份文档。');
    documentInternalLinkHref(id); // Confirm the index before changing the visible window.
    const anchor=decodeURIComponent(new URL(target.href,location.origin).hash.slice(1));
    if(!current()||location.href!==source)return false;
    const revisionId=RunTeamsRoutes.documentRevision(new URL(target.href,location.origin).searchParams);
    return await openDocumentReaderById(id,{anchor,revisionId,isCurrent:currentRoute,returnToPipelineTask:options.returnToPipelineTask});
  }catch(error){if(current()&&location.href===source)toast(error.message||'链接暂时无法打开，请重试。','err');return false;}
}
function markdownLinkClick(event){
  if(event.defaultPrevented||event.button>1)return;
  const link=event.target.closest?.('a[href]');
  if(!link||!link.closest('[data-runteams-link],.cmessage-markdown,.agent-work-text,.doc-reader-prose,.markdown-compact'))return;
  const replyChatId=Number(link.closest('.cmsg.bot[data-reply-chat]')?.dataset?.replyChat)||null;
  const href=link.getAttribute('href');if(!markdownLinkTarget(href,!!replyChatId))return;
  event.preventDefault();event.stopPropagation();
  void openMarkdownLink(href,{replyChatId});
}
let _markdownLinkSequence=0;
function documentInternalLinkId(value){
  const raw=String(value||"").trim();
  const match=raw.match(/^runteams:\/\/document\/([1-9][0-9]*)(?:\?revision=[1-9][0-9]*)?(?:#[a-zA-Z0-9._:-]+)?$/);
  if(match)return Number.isSafeInteger(Number(match[1]))?Number(match[1]):0;
  try{
    let url=new URL(raw,location.origin);
    if(url.origin===location.origin){const local=new URL(RunTeamsRoutes.unmount(url.href),location.origin);url=local.pathname.startsWith("/documents/")?RunTeamsRoutes.toInternal(url.href):local;}
    if(url.origin===location.origin&&url.pathname.replace(/\/+$/g,"")==="/docs"){
      const id=url.searchParams.get("document")||"";
      return /^[1-9][0-9]*$/.test(id)&&Number.isSafeInteger(Number(id))?Number(id):0;
    }
  }catch(error){}
  return 0;
}
function documentInternalLinkHref(id,anchor="",revisionId=0){const safe=String(anchor||"").replace(/^#/ ,"").replace(/[^a-zA-Z0-9._:-]/g,"");return publicAppRoute(`/docs?document=${encodeURIComponent(Number(id))}${revisionId?`&revision=${revisionId}`:""}${safe?`#${encodeURIComponent(safe)}`:""}`);}
function renderMarkdown(value,options={}){
  const source=String(value||"");
  const fallback=()=>options.plainText?source:`<pre class="md-fallback">${esc(source)}</pre>`;
  if(!window.marked||!window.DOMPurify||window.DOMPurify.isSupported===false)return fallback();
  try{
    const rendered=window.marked.parse(source,{gfm:true,breaks:true,pedantic:false});
    // A native drive looks like a URL scheme to the sanitizer. Make reply
    // drive links root-relative first, preserving Marked's attribute escaping.
    const driveLinks=options.replyFiles?String(rendered).replace(/href="([a-z]:(?:\/(?!\/)|\\|%5c)[^"]*)"/gi,(full,href)=>markdownLinkTarget(href,true)?.kind==='file'?`href="/${href.replace(/\\|%5c/gi,'/')}"`:full):String(rendered);
    const localLinks=driveLinks.replace(/href="(file:[^"]+)"/gi,(full,href)=>{const target=markdownLinkTarget(href);return target?.kind==='file'?`href="${esc(target.href)}"`:full;});
    const setupLinks=localLinks.replace(/href="runteams:\/\/configuration\/([1-9][0-9]*(?:\?position=[a-z][a-z0-9-]{0,79})?)"/gi,(_,target)=>`href="#runteams-configuration/${target}"`);
    const normalized=setupLinks.replace(/href="(runteams:\/\/document\/[^" ]+)"/gi,(full,href)=>{
      const id=documentInternalLinkId(href);
      const anchor=String(href).match(/#([^\s]+)$/)?.[1]||"";
      if(!id)return full;
      const revisionId=RunTeamsRoutes.documentRevision(new URL(href).searchParams);
      let destination;try{destination=documentInternalLinkHref(id,anchor,revisionId);}catch(error){destination=`${RunTeamsRoutes.base||''}/docs?document=${id}${revisionId?`&revision=${revisionId}`:''}${anchor?`#${encodeURIComponent(anchor)}`:''}`;}
      return `href="${esc(destination)}" data-runteams-document-id="${id}"`;
    });
    const clean=window.DOMPurify.sanitize(normalized,{USE_PROFILES:{html:true},FORBID_TAGS:["style"],FORBID_ATTR:["style"]});
    const template=document.createElement("template");template.innerHTML=clean;
    if(options.plainText){
      for(const node of template.content.querySelectorAll("br,img")){
        node.replaceWith(node.tagName==="IMG"?(node.getAttribute("alt")||" "):" ");
      }
      return template.content.textContent;
    }
    template.content.querySelectorAll("img[src]").forEach(image=>{
      const source=image.getAttribute("src");let target=options.imageUrls?.[source];
      if(!target&&options.imageUrls){try{target=options.imageUrls[decodeURI(source)];}catch(error){}}
      if(target){image.setAttribute("src",target);image.removeAttribute("srcset");image.setAttribute("referrerpolicy","no-referrer");}
    });
    template.content.querySelectorAll("a:not([href]):not([id]):not([name])").forEach(link=>link.replaceWith(...link.childNodes));
    template.content.querySelectorAll("a[href]").forEach(link=>{
      link.removeAttribute("data-app-i18n-title");
      const internalId=documentInternalLinkId(link.getAttribute("href"))||Number(link.getAttribute("data-runteams-document-id")||0);
      if(internalId>0){
        // Template anchors have an inert owner document; read the literal
        // fragment so a relative href does not lose its original block target.
        let anchor="";
        try{anchor=decodeURIComponent(String(link.getAttribute("href")||"").match(/#(.*)$/)?.[1]||"");}catch(error){}
        try{
          const revisionId=RunTeamsRoutes.documentRevision(new URL(link.getAttribute("href"),location.origin).searchParams);
          link.setAttribute("href",documentInternalLinkHref(internalId,anchor,revisionId));
        }catch(error){/* Resolve newly created document identities on click. */}
        link.dataset.runteamsDocumentId=String(internalId);
        link.classList.add("doc-internal-link");
        markdownDefaultLinkTitle(link,'conversationDetail.openRunTeamsDocument','打开 RunTeams 文档');
      }
      prepareMarkdownLink(link,options.replyFiles);
    });
    return template.innerHTML;
  }catch(error){return fallback();}
}

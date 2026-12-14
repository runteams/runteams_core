/* Platform drawer chrome: one UI Kit component for work, settings and automation. */
(()=>{
 'use strict';
 const mounts=new Map();
 function collapseCopy(button,label='关闭详情',key=label==='关闭详情'?'shell.closeDetails':''){
  button.setAttribute('aria-label',label);
  button.title=label;
  for(const marker of ['data-app-i18n-aria-label','data-app-i18n-title']){
   if(key)button.setAttribute(marker,key);else button.removeAttribute(marker);
  }
 }
 function create({onCollapse,kind='work'}){
  const view=RunTeamsUIComponents.createDrawerHeader({onCollapse});
  view.element.classList.add('employee-drawer-header');view.element.dataset.employeeHeader=kind;
  collapseCopy(view.collapseButton);
  const text=view.element.querySelector('.rt-drawer-text');
  const setExtras=view.setExtras.bind(view);
  let backButton;
  view.setExtras=(extras={})=>{
   const back=extras.back;
   setExtras(extras);
   if(back){
    if(!backButton){
     backButton=document.createElement('button');
     backButton.type='button';backButton.className='run-back';
     backButton.innerHTML=ICON('back');
    }
    backButton.title=back.label;
    backButton.setAttribute('aria-label',back.label);
    backButton.setAttribute('data-app-i18n-aria-label',back.labelKey);
    backButton.setAttribute('data-app-i18n-title',back.labelKey);
    backButton.onclick=back.onPress;
    if(!backButton.parentElement)text.before(backButton);
    text.parentElement.hidden=false;
   }else if(backButton){
    backButton.remove();
    backButton.onclick=null;
   }
   if(text)for(const marker of ['data-app-i18n','data-app-i18n-title']){
    if(extras.textKey)text.setAttribute(marker,extras.textKey);else text.removeAttribute(marker);
   }
   const nodes=view.element.querySelector('.rt-drawer-actions').children;
   (extras.actions||[]).forEach((action,index)=>{
    const node=nodes[index],primary=kind!=='settings'&&action.primary===true;node.classList.toggle('is-primary',primary);node.classList.toggle('rt-primary-button',primary);
    node.toggleAttribute('data-read-pending',action.readPending===true);
    for(const marker of ['data-app-i18n','data-app-i18n-title']){
     if(action.labelKey)node.setAttribute(marker,action.labelKey);else node.removeAttribute(marker);
    }
    if(action.platformId)node.id=action.platformId;
    if(action.popup)node.setAttribute('aria-haspopup',action.popup);else node.removeAttribute('aria-haspopup');
    if(typeof action.expanded==='boolean')node.setAttribute('aria-expanded',String(action.expanded));else node.removeAttribute('aria-expanded');
    if(action.icon==='plus'){
     const glyph=document.createElement('span');glyph.className='employee-drawer-action-icon';glyph.setAttribute('aria-hidden','true');glyph.innerHTML=ICON('plus');
     node.replaceChildren(glyph,document.createTextNode(action.label));
    }
   });
  };
  return view;
 }
 const markup=kind=>`<div class="employee-drawer-header-host" data-rt-ui data-employee-header-host="${kind}"></div>`;
 function mount(kind,owner,options){
  const node=document.querySelector(`#rgDrawer [data-employee-header-host="${kind}"]`);
  if(!node||!owner||!window.RunTeamsUIComponents)return;
  let entry=mounts.get(kind);
  if(!entry||entry.owner!==owner){entry?.view.dispose();entry={owner,view:create({kind,...options})};mounts.set(kind,entry);}
  if(node.firstChild!==entry.view.element)node.replaceChildren(entry.view.element);
  collapseCopy(entry.view.collapseButton,options.collapseLabel,options.collapseLabelKey);
  entry.view.setExtras(options.extras);
  window.RunTeamsLocale?.apply(entry.view.element);
 }
 let scrollRegion=null;
 const scrollObserver=new ResizeObserver(()=>updateScrollFade());
 function updateScrollFade(){
  if(!scrollRegion?.isConnected)return;
  const {scrollTop,scrollHeight,clientHeight}=scrollRegion;
  scrollRegion.toggleAttribute('data-fade-top',scrollTop>1);
  scrollRegion.toggleAttribute('data-fade-bottom',scrollHeight-clientHeight-scrollTop>1);
 }
 function decorateScrollFade(){
  const region=document.querySelector('#rgDrawer > .right-detail-drawer > :is(.right-detail-scroll, .right-detail-body:not(.creator-author-body))');
  if(region!==scrollRegion){
   scrollObserver.disconnect();
   scrollRegion?.removeEventListener('scroll',updateScrollFade);
   scrollRegion=region;
   if(region){
    region.addEventListener('scroll',updateScrollFade,{passive:true});
    scrollObserver.observe(region);
    for(const child of region.children)scrollObserver.observe(child);
   }
  }
  updateScrollFade();
 }
 function decorate(){
  decorateScrollFade();
  const input=document.querySelector('#rgDrawer .drawer-description-input');
  if(input)fitDescription(input);
  for(const [kind,entry] of mounts)if(!document.querySelector(`#rgDrawer [data-employee-header-host="${kind}"]`)){entry.view.dispose();mounts.delete(kind);}
  window.RunTeamsCreatorAuthor?.decorateHeader();
  window.RunTeamsEmployeeConfiguration?.decorateHeader();
 }
 const sectionAnimations=new WeakMap();
 function animateSection(body,collapsed){
  const start=body.getBoundingClientRect().height;
  sectionAnimations.get(body)?.cancel();
  sectionAnimations.delete(body);
  body.hidden=false;
  body.inert=collapsed;
  const end=collapsed?0:body.getBoundingClientRect().height;
  const duration=Number(getComputedStyle(body).getPropertyValue('--settings-section-motion-ms'));
  if(!duration||start===end||window.matchMedia('(prefers-reduced-motion: reduce)').matches){
   body.hidden=collapsed;
   body.classList.remove('is-animating');
   return;
  }
  body.classList.add('is-animating');
  const animation=body.animate([{height:start+'px'},{height:end+'px'}],{duration,easing:'ease-in-out',fill:'both'});
  sectionAnimations.set(body,animation);
  animation.onfinish=()=>{
   if(sectionAnimations.get(body)!==animation)return;
   body.hidden=collapsed;
   body.classList.remove('is-animating');
   sectionAnimations.delete(body);
   animation.cancel();
  };
 }
 function section({id,title,body,footer='',headerActions='',collapsedSections,stateKey=id,action,heading='h3',className='',showChevron=true,disabled=false}){
  const collapsed=collapsedSections?.has(stateKey);
  const button=`<button type="button" class="settings-section-toggle" aria-expanded="${!collapsed}" aria-controls="${esc(id)}" data-settings-section-key="${esc(stateKey)}"${disabled?' disabled':''} onclick="${action}(this)">
   <span class="settings-section-title">${title}</span>${showChevron?ICON('chev'):''}
  </button>`;
  return `<section class="drawer-settings-section ${className}">
   ${headerActions?'<div class="settings-section-bar">':''}<${heading} class="settings-section-heading">${button}</${heading}>${headerActions?headerActions+'</div>':''}
   <div class="settings-section-body" id="${esc(id)}"${collapsed?' hidden':''}><div class="settings-section-content">${body}${footer}</div></div>
  </section>`;
 }
 function inlineToggle({id,label,labelKey,action,expanded=false,disabled=false,stateKey=id,className=''}){
  const caption=esc(window.RunTeamsLocale?.t(labelKey,{},label)??label);
  return `<button type="button" class="detail-drawer-inline-toggle${className?' '+className:''}" aria-label="${caption}" title="${caption}" data-app-i18n-aria-label="${labelKey}" data-app-i18n-title="${labelKey}" aria-expanded="${expanded}" aria-controls="${esc(id)}" data-settings-section-key="${esc(stateKey)}"${disabled?' disabled':''} onclick="${action}(this)">${ICON('chev')}</button>`;
 }
 // Keep edits tied to the source even when a different drawer opens during the request.
 const drafts=new Map();
 // Keep the last confirmed text visible if the catalog is still showing the previous revision.
 const confirmed=new WeakMap();
 const descriptionScope=()=>RunTeamsHost.employeeConfiguration.scope(S);
 function fitDescription(input){
  if(CSS.supports('field-sizing:content'))return;
  input.style.height='auto';
  input.style.height=input.scrollHeight+'px';
 }
 function holdDescription(){
  const input=document.activeElement;
  if(!input?.matches?.('#rgDrawer .drawer-description-input'))return false;
  const owner=S.sel;
  return RunTeamsConfigurationForm.holdInput(input,()=>S.sel===owner,render);
 }
 function toggleDescription(button){
  if(!S.sel||!button.isConnected)return;
  S.sel.expandedDescription=button.getAttribute('aria-controls');
  render();
 }
 function editDescription(event){
  const button=event.currentTarget,id=button.getAttribute('aria-controls');
  if(!button.isConnected||!S.sel)return;
  const {clientX:x,clientY:y}=event;
  const position=event.detail&&document.caretPositionFromPoint?.(x,y);
  const range=event.detail&&!position&&document.caretRangeFromPoint?.(x,y);
  const node=position?.offsetNode??range?.startContainer;
  const offset=node?.nodeType===Node.TEXT_NODE&&button.contains(node)?(position?.offset??range.startOffset):0;
  toggleDescription(button);
  const input=document.getElementById(id);
  if(input?.matches('.drawer-description-input')){
   input.focus({preventScroll:true});
   input.setSelectionRange(offset,offset);
  }
 }
 function descriptionError(draft,key){
  draft.error=key;
  const input=draft.input;
  if(!input.isConnected){if(key)render();return;}
  const error=input.nextElementSibling;
  error.hidden=!key;
  error.querySelector('span').textContent=key?RunTeamsLocale.t(key):'';
  input.setAttribute('aria-invalid',String(!!key));
 }
 async function refreshDescription(draft){
  const {kind,id,entry}=draft;
  window.RunTeamsAssetMarketVersion?.invalidate(kind,id,entry);
  window.RunTeamsMarketPublish?.forgetEmployeeOverview?.();
  const pipelines=window.RunTeamsSourcePipelines;
  const workspace=pipelines?.taskWorkspace();
  if(workspace?.reference?.source_id===id){
   // The board starts a separate settings read on revision changes.
   await pipelines.refresh({afterEdit:true});
   await workspace.panels?.loading?.result;
  }else await RunTeamsEmployeeDirectory.refreshAfterMutation();
 }
 async function saveDescription(draft){
  const {key,scope,kind,id,entry,value}=draft;
  if(draft.saving||draft.composing||drafts.get(key)!==draft||scope!==descriptionScope()||value===draft.saved&&!draft.error)return;
  draft.saving=true;
  try{
   const body={kind,entry,description:value,base_revision:draft.revision,operation_key:crypto.randomUUID()};
   const result=await RunTeamsHost.employeeConfiguration.request('/api/creator-source/drafts/'+id+'/identity','POST',body,scope);
   if(scope!==descriptionScope())return;
   if(!result?.revision)throw Error();
   if(draft.owner)confirmed.set(draft.owner,{key,base:draft.base,revision:result.revision,value});
   draft.revision=result.revision;
   draft.saved=value;
   draft.input.dataset.revision=result.revision;
   draft.input.defaultValue=value;
   descriptionError(draft,'');
  }catch(error){
   if(scope===descriptionScope())descriptionError(draft,error.status===409?'drawerDescription.conflict':'drawerDescription.failed');
   return;
  }finally{draft.saving=false;}
  if(draft.value!==value){
   if(!draft.timer)void saveDescription(draft);
   return;
  }
  try{await refreshDescription(draft);}catch{/* A failed directory read does not undo a confirmed write. */}
  if(scope!==descriptionScope()||drafts.get(key)!==draft||draft.saving||draft.value!==value)return;
  drafts.delete(key);
  render();
 }
 function updateDescription(event){
  const input=event.currentTarget,key=input.dataset.descriptionSource;
  const [scope,kind,id,entry]=JSON.parse(key);
  if(scope!==descriptionScope())return;
  const draft=drafts.get(key)||{key,scope,kind,id,entry,base:input.dataset.revision,revision:input.dataset.revision,saved:input.defaultValue};
  draft.owner=S.sel;
  const previous=confirmed.get(S.sel);
  if(previous?.key===key&&previous.revision===draft.base)draft.base=previous.base;
  draft.input=input;
  draft.value=input.value;
  clearTimeout(draft.timer);
  draft.timer=null;
  fitDescription(input);
  if(!draft.saving&&!draft.error&&draft.value===draft.saved){drafts.delete(key);return;}
  drafts.set(key,draft);
  draft.composing=event.isComposing||event.type==='compositionstart';
  if(draft.composing||draft.error&&event.type==='blur')return;
  if(event.type==='blur')void saveDescription(draft);
  else draft.timer=setTimeout(()=>{draft.timer=null;void saveDescription(draft);},600);
 }
 function reloadDescription(button){
  const input=button.parentElement.previousElementSibling;
  const draft=drafts.get(input.dataset.descriptionSource);
  if(!draft||draft.saving)return;
  clearTimeout(draft.timer);
  confirmed.delete(S.sel);
  drafts.delete(draft.key);
  void refreshDescription(draft).then(()=>render(),()=>{
   if(!drafts.has(draft.key))drafts.set(draft.key,draft);
   render();
  });
 }
 window.addEventListener('beforeunload',event=>{
  for(const draft of drafts.values()){
   if(draft.scope!==descriptionScope())continue;
   if(!draft.saving&&!draft.error&&draft.value===draft.saved)continue;
   if(!draft.error)void saveDescription(draft);
   event.preventDefault();event.returnValue='';
  }
 });
 function descriptionMarkup(id,text,source){
  const key=source&&JSON.stringify([descriptionScope(),source.kind,source.id,source.entry]);
  const previous=confirmed.get(S.sel);
  const saved=key&&previous?.key===key&&previous.base===source.revision?previous:null;
  if(previous?.key===key&&!saved)confirmed.delete(S.sel);
  const draft=key&&drafts.get(key);
  const value=draft?.value??saved?.value??text??'';
  const expanded=S.sel?.expandedDescription===id||!!draft?.error;
  const label='aria-label="编辑说明" data-app-i18n-aria-label="pipelineSettings.editDescription"';
  const empty='<span data-app-i18n="pipelineSettings.descriptionEmpty">尚未填写说明。</span>';
  if(expanded&&source){
   const update='RunTeamsEmployeeDrawerHeader.updateDescription(event)';
   const error=draft?.error;
   return `<textarea id="${esc(id)}" class="drawer-description-input" rows="1" ${label}
    placeholder="尚未填写说明。" data-app-i18n-placeholder="pipelineSettings.descriptionEmpty"
    data-description-source="${esc(key)}" data-revision="${esc(draft?.revision||saved?.revision||source.revision)}"
    aria-invalid="${!!error}" aria-describedby="${esc(id)}-error" oninput="${update}" oncompositionstart="${update}" oncompositionend="${update}" onblur="${update}">\n${esc(value)}</textarea>
    <div class="field-error" role="alert" id="${esc(id)}-error"${error?'':' hidden'}>
     <span>${error?esc(RunTeamsLocale.t(error)):''}</span>
     <button type="button" class="btn" data-app-i18n="employeeSettings.reload" onclick="RunTeamsEmployeeDrawerHeader.reloadDescription(this)">重新加载</button>
    </div>`;
  }
  if(expanded)return `<span id="${esc(id)}" class="drawer-description-full">${esc(value)}</span>`;
  const content=source?`<button type="button" class="drawer-description-edit" ${label} aria-controls="${esc(id)}" onclick="RunTeamsEmployeeDrawerHeader.editDescription(event)">${value?esc(value):empty}</button>`:esc(value);
  return `<span id="${esc(id)}">${content}</span>`+(value.trim()?inlineToggle({
   id,label:'说明',labelKey:'pipelineSettings.description',
   action:'RunTeamsEmployeeDrawerHeader.toggleDescription',className:'detail-drawer-description-toggle'
  }):'');
 }
 function identity({title='',titleKey,avatar,description='',descriptionId='',descriptionSource=null,descriptionControl='',runtime='',descriptionDetails='',namePlaceholder=''}){
  const descriptionRow=descriptionId?descriptionMarkup(descriptionId,description,descriptionSource):descriptionControl||`<span>${esc(description)}</span>`;
  return `<header class="detail-drawer-identity">
   <span class="detail-drawer-identity-icon" aria-hidden="true">${avatar}</span>
   <h2 title="${esc(title)}"${titleKey?` data-app-i18n="${esc(titleKey)}" data-app-i18n-title="${esc(titleKey)}"`:''}>${title?esc(title):namePlaceholder}</h2>
   <div class="detail-drawer-identity-action">${runtime}</div>
   ${description||descriptionSource||descriptionControl?`<div class="detail-drawer-identity-meta detail-drawer-inline-row"${description&&!descriptionId?` title="${esc(description)}"`:''}>${descriptionRow}</div>`:''}
   ${descriptionDetails}</header>`;
 }
 function toggleSection(button,collapsedSections){
  const body=document.getElementById(button.getAttribute('aria-controls'));
  if(!body)return;
  const collapsed=button.getAttribute('aria-expanded')==='true';
  button.setAttribute('aria-expanded',String(!collapsed));
  const key=button.dataset.settingsSectionKey;
  if(collapsed)collapsedSections.add(key);else collapsedSections.delete(key);
  animateSection(body,collapsed);
 }
 function sectionAction({label,action,disabled=false,className='',attributes=''}){
  return `<button type="button" class="settings-section-action${className?' '+className:''}"${attributes?' '+attributes:''}${disabled?' disabled':''} onclick="${action}">${label}</button>`;
 }
 const listLabel=expanded=>expanded?['workRecords.hideEarlierExecutions','收起']:['workRecords.showAllExecutions','查看全部'];
 function listToggle({expanded,controls,action,disabled=false,attributes=''}){
  const [key,fallback]=listLabel(expanded);
  const label=window.RunTeamsLocale?.t(key,{},fallback)??fallback;
  return sectionAction({label:esc(label),action,disabled,className:'settings-section-footer-action',
   attributes:`aria-expanded="${!!expanded}" aria-controls="${esc(controls)}" data-app-i18n="${key}"${attributes?' '+attributes:''}`});
 }
 function updateListToggle(button,expanded){
  const [key,fallback]=listLabel(expanded);
  button.setAttribute('aria-expanded',String(expanded));
  button.setAttribute('data-app-i18n',key);
  button.textContent=window.RunTeamsLocale?.t(key,{},fallback)??fallback;
 }
 window.RunTeamsEmployeeDrawerHeader=Object.freeze({create,markup,mount,decorate,identity,section,inlineToggle,toggleDescription,editDescription,updateDescription,holdDescription,reloadDescription,toggleSection,sectionAction,listToggle,updateListToggle});
 window.addEventListener('runteams-ui-ready',decorate);
 for(const event of ['runteams:business-scope-will-change','pagehide'])window.addEventListener(event,()=>{for(const entry of mounts.values())entry.view.dispose();mounts.clear();});
})();

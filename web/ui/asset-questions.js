/* Editable local sources only. Installed assets keep the chat starter action. */
(()=>{
 'use strict';
 const icons=['spark','search','edit','message-circle-more','doc','clipboard-check','file-table','file-code','clock','briefcase','globe','wrench'];
 const t=key=>RunTeamsLocale.t('drawerQuestions.'+key);
 const scope=()=>RunTeamsHost.employeeConfiguration.scope(S);
 const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
 const deletions=new WeakMap();
 function markup(kind,id,entry,revision,questions){
  if(!id||!entry||!revision)return '';
  const data=JSON.stringify({kind,id,entry,revision,questions});
  return `<rt-questions data-source="${esc(data)}"></rt-questions>`;
 }
 function button(action,content,attrs=''){
  return `<button type="button" data-action="${action}" ${attrs}>${content}</button>`;
 }
 function reveal(node){
  const scroll=node.closest('.overview-scroll');
  if(!scroll)return node.scrollIntoView({block:'nearest',behavior:reduced()?'instant':'smooth'});
  const rect=node.getBoundingClientRect(),view=scroll.getBoundingClientRect();
  const delta=Math.min(rect.top-view.top-8,Math.max(0,rect.bottom-view.bottom+8));
  if(delta)scroll.scrollBy({top:delta,behavior:reduced()?'instant':'smooth'});
 }
 async function resize(row,from,to,open){
  if(reduced()||Math.abs(from-to)<1)return;
  const clip=row.animate([{height:from+'px',overflow:'hidden'},{height:to+'px',overflow:'hidden'}],
   {duration:open?230:185,easing:'cubic-bezier(.22,.8,.25,1)',fill:'both'});
  const fade=row.querySelector('.dq-body').animate([{opacity:0,transform:'translateY(-5px)'},{opacity:1,transform:'none'}],
   {duration:open?175:130,delay:open?40:0,easing:'ease-out',fill:'both',direction:open?'normal':'reverse'});
  await clip.finished.catch(()=>{});
  clip.cancel();fade.cancel();
 }
 class Questions extends HTMLElement{
  connectedCallback(){
   this.info??=JSON.parse(this.dataset.source);
   this.token=scope();
   this.owner=this.saveSource?this:S.sel;
   this.draw();
   this.onclick=e=>{
    const control=e.target.closest('button[data-action]');
    if(control&&!this.busy)void this.act(control.dataset.action,control.dataset.value);
   };
   this.oninput=e=>{
    this.querySelector('.dq-error').textContent='';
    if(this.edit&&e.target.closest('.dq-materials'))this.edit.materialsChanged=true;
   };
   this.onkeydown=e=>{
    if(!this.edit||this.busy||e.isComposing)return;
    if(e.key==='Enter'&&e.target===this.nameInput){e.preventDefault();this.promptInput.focus();}
    if(e.key==='Escape'){
     e.preventDefault();e.stopPropagation();
     if(this.palette.hidden)void this.close();else this.pick();
    }
   };
   this.languageChange=()=>{if(!this.edit&&!this.busy)this.draw();};
   if(!this.saveSource)window.addEventListener('runteams:languagechange',this.languageChange);
  }
  disconnectedCallback(){window.removeEventListener('runteams:languagechange',this.languageChange);}
  sync(info){
   if(this.busy)return;
   if(this.info.revision===info.revision&&this.language===RunTeamsLocale.language)return;
   // Other source edits (e.g. the usage guide) can advance the same revision.
   if(this.edit){
    if(JSON.stringify(this.info.questions)===JSON.stringify(info.questions))this.info=info;
    return;
   }
   this.info=info;
   this.draw();
  }
  icon(key){
   const name=conversationExampleIcon(key),doc=this.ownerDocument;
   if(doc!==document&&!doc.getElementById('i-'+name)){
    const symbol=document.getElementById('i-'+name);
    if(symbol)this.symbols.appendChild(doc.importNode(symbol,true));
   }
   return ICON(name);
  }
  get undo(){
   const d=deletions.get(this.owner),s=this.info;
   return d?.id===s.id&&d.entry===s.entry&&d.revision===s.revision?d:null;
  }
  trigger(item,index){
   const title=esc(conversationWorkExampleText(item).title);
   const edit=this.picking?'':`<span class="dq-edit-action" aria-hidden="true">${t('editQuestion')}</span>`;
   const icon=this.icon(item.icon);
   const label=this.saveSource?icon+`<span class="dq-title" translate="no">${title}</span>`:
    `<span class="dq-title" translate="no"><span class="overview-example-icon" aria-hidden="true">${icon}</span>${title}</span>`;
   return button('open',label+edit,`class="dq-trigger" data-value="${index}" title="${title}"`);
  }
  draw(){
   this.language=RunTeamsLocale.language;
   const title=t('title'),add=button('add',t(this.picking?'cancel':'add'),'class="settings-section-action"');
   const body=`<div class="dq-notice" role="status">${this.picking?t('limit'):''}</div>
    <div class="dq-list">${this.info.questions.map((q,i)=>'<div class="dq-row">'+this.trigger(q,i)+'</div>').join('')}</div>
    ${this.undo&&!this.picking&&!this.edit?'<div class="dq-notice">'+t('removed')+' '+button('undo',t('undo'))+'</div>':''}`;
   this.innerHTML=this.saveSource?
    `<div class="settings-section-bar"><h3 class="settings-section-title">${title}</h3>${add}</div>${body}`:
    RunTeamsAssetOverview.section(title,add,body,'overview-questions',{id:'overview-questions-section',showChevron:false});
  }
  warn(message){
   const target=this.querySelector('.dq-error')||this.querySelector('.dq-notice');
   target.textContent=message;
   reveal(target);
  }
  canLeave(){
   if(this.busy)return false;
   if(!this.edit)return true;
   const {base,icon}=this.edit;
   if(!this.first&&!this.edit.materialsChanged&&base.icon===icon&&base.title===this.nameInput.value&&base.prompt===this.promptInput.value)return true;
   this.warn(t('pending'));
   return false;
  }
  async act(action,value){
   if(action==='add'){
    const collapsed=this.querySelector('.settings-section-toggle[aria-expanded="false"]');
    if(collapsed)RunTeamsAssetOverview.toggleSection(collapsed);
   }
   if(action==='addMaterial'||action==='removeMaterial')return this.changeMaterials(action,value);
   if(action==='cancel')return this.close();
   if(action==='pick'||action==='icon')return this.pick(value);
   if(action==='save'||action==='delete')return this.save(action);
   if(action==='undo')return this.send('undo',this.undo.index,[]);
   if(this.edit){
    if(!this.canLeave())return;
    await this.close();
   }
   if(action==='add'&&this.info.questions.length>=3){
    this.picking=!this.picking;this.draw();
    this.querySelector(this.picking?'.dq-trigger':'[data-action=add]').focus({preventScroll:true});
    return;
   }
   this.open(action==='add'?-1:Number(value));
  }
  materialRow(item){
   const label=item.labels?.[this.edit.language]||item.label||item.name;
   return `<div class="dq-material" data-name="${esc(item.key)}">
    <span title="${t(item.type)}">${this.icon(item.type==='folder'?'folder':'doc')}</span>
    <input type="text" maxlength="160" aria-label="${t('materialLabel')}" placeholder="${t('materialLabel')}" value="${esc(label)}">
    <label><input type="checkbox" ${item.required?'checked':''}>${t('materialRequired')}</label>
    ${button('removeMaterial',this.icon('x'),`data-value="${esc(item.key)}" aria-label="${t('removeMaterial')}"`)}
   </div>`;
  }
  changeMaterials(action,type){
   const edit=this.edit,list=this.row.querySelector('.dq-materials');
   if(action==='removeMaterial'){
    const row=Array.from(list.children).find(node=>node.dataset.name===type);
    if(!row)return;
    row.remove();edit.materials=edit.materials.filter(item=>item.key!==type);
   }else{
    if(edit.materials.length>=10)return this.warn(t('materialLimit'));
    const item={type,key:String(edit.nextKey++),label:'',required:true};
    edit.materials.push(item);
    list.insertAdjacentHTML('beforeend',this.materialRow(item));
    list.lastElementChild.querySelector('input').focus();
   }
   edit.materialsChanged=true;
   this.row.querySelector('.dq-error').textContent='';
   reveal(this.row);
  }
  readMaterials(){
   const labels=new Set(),items=[];
   for(const [index,row] of Array.from(this.row.querySelectorAll('.dq-material')).entries()){
    const input=row.querySelector('input[type=text]'),label=input.value.trim();
    if(!label||labels.has(label)){
     input.focus();this.warn(t('materialInvalid'));return null;
    }
    labels.add(label);
    const {name,type,labels:translations,label:original}=this.edit.materials[index];
    const item={...(name?{name}:{}),type,label,required:row.querySelector('[type=checkbox]').checked};
    if(translations){
     item.labels={...translations};
     if(translations[this.edit.language]){item.labels[this.edit.language]=label;item.label=original;}
    }
    items.push(item);
   }
   return items;
  }
  async open(index){
   const item=this.info.questions[index],fresh=!item||this.picking;
   const base=fresh?{icon:'spark',title:'',prompt:''}:{icon:icons.includes(item.icon)?item.icon:'spark',...conversationWorkExampleText(item)};
   this.edit={index,base,icon:base.icon,action:!item?'add':fresh?'replace':'edit',language:RunTeamsLocale.language};
   this.edit.materials=fresh?[]:(item.materials??item.requirements??[]).map((material,i)=>({...material,key:String(i)}));
   this.edit.nextKey=this.edit.materials.length;
   this.picking=false;
   this.draw();
   const list=this.querySelector('.dq-list');
   const row=this.row=item?list.children[index]:list.appendChild(this.ownerDocument.createElement('div'));
   const from=row.offsetHeight;
   this.closedHeight=from;
   const translate=fresh||!item.translations;
   row.className='dq-row dq-edit';
   row.innerHTML=`<div class="dq-head">
     ${button('pick',this.icon(base.icon),`aria-label="${t('choose')}" title="${t('choose')}" aria-expanded="false"`)}
     <input aria-label="${t('name')}" maxlength="80" placeholder="${t('placeholder')}" value="${esc(base.title)}">
    </div><div class="dq-body">
     <div hidden class="dq-icons">${icons.map(icon=>button('icon',this.icon(icon),
      `data-value="${icon}" aria-label="${t(icon)}" title="${t(icon)}" aria-pressed="${icon===base.icon}"`)).join('')}</div>
     <label>${t('prompt')}<textarea maxlength="2000" placeholder="${t('content')}">${esc(base.prompt)}</textarea></label>
     ${this.saveSource?'':`<div class="dq-materials">${this.edit.materials.map(item=>this.materialRow(item)).join('')}</div>
     <div class="dq-material-actions">${['file','folder'].map(type=>button('addMaterial',this.icon('plus')+t(type),`data-value="${type}"`)).join('')}</div>`}
     ${fresh&&item?'<div class="dq-notice">'+t('replace')+'</div>':''}
     ${translate?'<div class="dq-notice">'+t('translate')+'</div>':''}
     <div class="dq-error" role="alert"></div>
     <div class="dq-actions">${fresh?'':button('delete',t('delete'))}${button('cancel',t('cancel'))}
     ${button('save',t(this.info.questions.length?'save':'next'))}</div></div>`;
   this.nameInput=row.querySelector('input');
   this.promptInput=row.querySelector('textarea');
   this.palette=row.querySelector('.dq-icons');
   const animation=resize(row,from,row.offsetHeight,true);
   this.focusTitle();
   await animation;
   if(this.row===row&&!this.busy)reveal(row);
  }
  focusTitle(){
   this.nameInput.focus({preventScroll:true});
   this.nameInput.setSelectionRange(0,0);
  }
  pick(value){
   const button=this.row.querySelector('[data-action=pick]');
   if(value){
    this.edit.icon=value;
    button.innerHTML=this.icon(value);
    for(const el of this.palette.children)el.setAttribute('aria-pressed',String(el.dataset.value===value));
   }
   this.palette.hidden=!this.palette.hidden;
   button.setAttribute('aria-expanded',String(!this.palette.hidden));
   if(this.palette.hidden)button.focus({preventScroll:true});else reveal(this.row);
  }
  async close(target=this.edit.index){
   this.busy=true;
   const row=this.row,from=row.getBoundingClientRect().height;
   for(const a of row.getAnimations({subtree:true}))a.cancel();
   row.inert=true;
   await resize(row,from,target<0?0:this.closedHeight,false);
   this.row=this.first=this.edit=null;
   this.busy=false;
   this.draw();
   (this.querySelector(`.dq-trigger[data-value="${target}"]`)||this.querySelector('[data-action=add]')).focus({preventScroll:true});
  }
  save(action){
   const {index,icon}=this.edit,questions=this.info.questions;
   if(action==='delete'){
    if(questions.length<=2)return this.warn(t('minimum'));
    return this.send('delete',index,[]);
   }
   const value={icon,title:this.nameInput.value.trim(),prompt:this.promptInput.value.trim()};
   for(const key of ['title','prompt']){
    const duplicate=this.first?.[key]===value[key]||questions.some((q,i)=>i!==index&&(q.translations?.[this.edit.language]||q)[key].trim()===value[key]);
    if(!value[key]||duplicate){
     (key==='title'?this.nameInput:this.promptInput).focus();
     return this.warn(t(!value[key]?'required':'duplicate'));
    }
   }
   if(this.edit.materialsChanged){
    value.materials=this.readMaterials();
    if(!value.materials)return;
   }
   if(!questions.length&&!this.first){
    this.edit.materials=[];this.edit.materialsChanged=false;
    this.row.querySelector('.dq-materials')?.replaceChildren();
    this.first=value;
    this.nameInput.value=this.promptInput.value='';
    this.row.querySelector('[data-action=save]').textContent=t('save');
    this.querySelector('.dq-notice').textContent=t('second');
    this.focusTitle();return;
   }
   return this.send(this.edit.action,index,this.first?[this.first,value]:[value]);
  }
  async send(action,index,values){
   const {id,entry,kind,revision}=this.info;
   if(this.token!==scope())return this.warn(t('conflict'));
   this.busy=true;
   this.setAttribute('aria-busy','true');
   this.querySelectorAll('button,input,textarea').forEach(el=>el.disabled=true);
   const saveButton=this.querySelector('[data-action=save]');
   if(saveButton)saveButton.textContent=t('saving');
   const body={kind,entry,base_revision:revision,operation_key:crypto.randomUUID(),action,index,
    values,language:this.edit?.language||RunTeamsLocale.language};
   let result;
   try{
    result=this.saveSource?await this.saveSource(body):
     await RunTeamsHost.employeeConfiguration.request('/api/creator-source/drafts/'+id+'/questions','POST',
      {...body,selection:(kind==='team'?globalThis.RunTeamsTeams?.authoringSelection?.(id,entry):null)||conversationAuthoringSelection(kind,id,entry)},this.token);
    if(!result?.revision)throw Error();
   }catch(error){
    this.busy=false;
    this.removeAttribute('aria-busy');
    this.querySelectorAll('button,input,textarea').forEach(el=>el.disabled=false);
    if(saveButton)saveButton.textContent=t('save');
    this.warn(error.status===409?t('conflict'):error.status===400&&RunTeamsLocale.language==='zh-CN'?error.message:t(error.status?'failed':'unknown'));
    return;
   }
   if(scope()!==this.token)return;
   this.info={...this.info,...result};
   if(action==='delete')deletions.set(this.owner,{id,entry,index,revision:result.revision});
   else deletions.delete(this.owner);
   this.removeAttribute('aria-busy');
   if(this.edit)await this.close(action==='delete'?-1:index);
   else{this.busy=false;this.draw();}
   if(this.saveSource)return;
   window.RunTeamsAssetMarketVersion?.invalidate(kind,id,entry);
   window.RunTeamsMarketPublish?.forgetEmployeeOverview?.();
   if(this.owner!==S.sel)return;
   try{
    if(kind==='pipeline'){
     if(!await RunTeamsSourcePipelines.refresh({afterEdit:true})&&this.isConnected)this.warn(t('refresh'));
    }
    else{
     await refreshCoreTeam();
     if(this.owner!==S.sel)return;
     if(S.conversationPanel?.id&&S.conversationPanel.kind==='general')await ensureConversationEmployeeGuidance(true);
     else render();
    }
   }catch{if(this.isConnected)this.warn(t('refresh'));}
  }
 }
 customElements.define('rt-questions',Questions);
 function create(info,saveSource,symbols){
  // Create in the registered realm, then attach to the host's document.
  const element=document.createElement('rt-questions');
  return Object.assign(element,{info,saveSource,symbols});
 }
 window.RunTeamsAssetQuestions={markup,create};
})();

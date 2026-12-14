/* Versioned source editor. Preview never uses a consumer session. */
(()=>{
'use strict';
const G=window.RunTeamsUsageGuide,{t,button,owner,fields,authored,app}=G;
const scope=()=>RunTeamsHost.employeeConfiguration.scope(S);
const I=(name,angle=0)=>`<span style="display:inline-flex;transform:rotate(${angle}deg)">${ICON(name)}</span>`;
const book=`<span class="ug-book" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="M12 6.4c-2.5-1.9-6-2.1-9.5-1v13c3.4-1.1 7-.9 9.5 1 2.5-1.9 6.1-2.1 9.5-1v-13c-3.5-1.1-7-.9-9.5 1Zm0 0v13"/><path d="M5.8 8.7c1.1-.1 2.1 0 3 .3m-3 3c1.1-.1 2.1 0 3 .3"/></svg></span>`;
function section(kind,id,entry){
 if(!id||!entry)return '';
 return `<rt-guide-setting class="ug-setting" data-kind="${kind}" data-source="${esc(id)}" data-entry="${esc(entry)}"></rt-guide-setting>`;
}
async function request(id,token,path,body){
 if(scope()!==token)throw Error();
 const data=await RunTeamsHost.employeeConfiguration.request('/api/creator-source/drafts/'+id+'/'+path,body?'POST':'GET',body,token);
 if(scope()!==token||!data||data.error)throw Object.assign(Error(),{status:data?.status});
 return data;
}
const read=(kind,id,entry,token)=>request(id,token,'guide?'+new URLSearchParams({kind,entry}));
async function commit(id,token,info,guide,operation_key){
 const {kind,entry,revision:base_revision}=info;
 const saved=await request(id,token,'guide',{kind,entry,guide,base_revision,operation_key});
 window.RunTeamsAssetMarketVersion?.invalidate(kind,id,entry);
 window.RunTeamsMarketPublish?.forgetEmployeeOverview?.();
 return saved;
}
async function refresh(kind,id){
 if(kind==='pipeline'&&window.RunTeamsSourcePipelines?.taskWorkspace()?.reference?.source_id===id)await RunTeamsSourcePipelines.refresh({afterEdit:true});
 else if(typeof refreshCoreTeam==='function')await refreshCoreTeam();
}
function toggle(id,info){
 const guide=G.normalize(info);
 guide.enabled=!guide.enabled;
 return commit(id,scope(),info,guide,crypto.randomUUID());
}
function switchMarkup(enabled,locked=false){
 return `<button class="ug-toggle" type="button" role="switch" aria-label="${esc(t('enabled'))}" aria-checked="${enabled}" data-guide-action="toggle" ${locked?'disabled':''}><span></span></button>`;
}
function subtitle(info,d){
 if(!d.enabled)return t('off');
 const count=G.plan(info,d).length;
 return count?t(count===1?'oneStep':'count',{count}):t('welcome');
}
function panel(state){
 const {info,busy=false,error,locked=false,problem='',details=''}=state;
 const d=info&&G.normalize(info);
 const status=problem||(error?t(error):busy?t('saving'):info?subtitle(info,d):t('loading'));
 const action=(key,icon,label,disabled)=>`<button type="button" data-guide-action="${key}" ${disabled?'disabled':''}>${icon?ICON(icon):''}${esc(t(label))}</button>`;
 const actions=!info&&error?action('retry','','retry',false):
  action('edit','square-pen','edit',!info||busy||locked)+action('preview','eye','previewShort',!info||busy||problem);
 return `<div class="ug-panel" aria-busy="${busy||!info&&!error}">
  <div class="ug-heading">${book}<div class="ug-grow"><b>${esc(t('title'))}</b>
   <small role="status" ${error||problem?'class="ug-warning"':''}>${esc(status)}</small></div>
   ${info?switchMarkup(d.enabled,busy||locked):error?'':'<span class="ug-wait"></span>'}
  </div>
  ${details}
  <div class="ug-tools">${actions}</div>
 </div>`;
}
// The drawer may replace the identity header while a source request is in flight.
let currentView;
function paint(state){
 const el=state.element;
 if(!el.isConnected||state!==currentView||state.token!==scope())return;
 const focused=el.contains(document.activeElement)&&document.activeElement.dataset.guideAction;
 if(focused)state.focus=focused;
 el.innerHTML=panel(state);
 if(state.focus&&!state.busy&&(state.info||state.error)){
  const target=state.info?(state.focus==='retry'?'toggle':state.focus):'retry';
  if(document.activeElement===document.body)el.querySelector(`[data-guide-action="${target}"]`)?.focus({preventScroll:true});
  state.focus=null;
 }
}
async function readView(state){
 const request=state.request=Symbol();
 state.info=null;state.error='';paint(state);
 try{
  const info=await read(state.kind,state.id,state.entry,state.token);
  if(state.request!==request)return;
  state.info=info;
 }catch{if(state.request!==request)return;state.error='loadError';}
 paint(state);
}
async function handle(state,action){
 if(state!==currentView||state.token!==scope()||state.busy)return;
 const {info,id,kind,entry}=state;
 if(action==='retry')return readView(state);
 if(!info)return;
 if(action==='preview')return G.preview(info,{...G.normalize(info),enabled:true});
 const saved=async result=>{
  state.error='';
  state.info={...info,...result,legacy:[]};
  paint(state);
  await refresh(kind,id);
 };
 if(action==='edit')return open(kind,id,entry,saved);
 if(action!=='toggle')return;
 state.busy=true;state.error='';paint(state);
 try{
  const result=await toggle(id,info);
  state.busy=false;
  return saved(result);
 }catch(e){
  state.busy=false;
  await readView(state);
  if(state.info&&G.normalize(state.info).enabled===G.normalize(info).enabled){
   state.error=e.status===409?'updated':'toggleError';
   paint(state);
  }
 }
}
class GuideSetting extends HTMLElement{
 connectedCallback(){
  const {kind,source:id,entry}=this.dataset,token=scope(),selection=S.sel;
  const view=currentView;
  if(view&&view.selection===selection&&view.token===token&&view.id===id&&view.entry===entry&&view.kind===kind){
   view.element=this;paint(view);
  }else{
   currentView={element:this,kind,id,entry,token,selection,busy:false};
   void readView(currentView);
  }
 }
 disconnectedCallback(){
  queueMicrotask(()=>{if(!this.isConnected&&currentView?.element===this)currentView=null;});
 }
 constructor(){
  super();
  this.addEventListener('click',e=>{
   const button=e.target.closest('[data-guide-action]');
   if(button&&currentView?.element===this)void handle(currentView,button.dataset.guideAction);
  });
 }
}
customElements.define('rt-guide-setting',GuideSetting);
window.addEventListener('runteams:business-scope-will-change',()=>{currentView=null;});


async function generate(id,info,current,selection){
 const token=scope(),{kind,entry,revision}=info;
 if(info.guide||info.legacy?.length)throw Error();
 const result=await request(id,token,'guide-draft',{kind,entry,revision,selection});
 const guide={...result.guide,enabled:true,finish:'',hint:'',tasks:[]};
 if(!current())throw Error();
 if(G.check(info,guide))throw Object.assign(Error(),{code:'guide_output_invalid'});
 try{return await commit(id,token,info,guide,crypto.randomUUID());}
 catch(error){throw Object.assign(Error(),{status:error.status,code:'guide_save_failed'});}
}
async function open(kind,id,entry,onSaved,options={}){
 const token=scope();
 let info=options.info;
 try{info||=await read(kind,id,entry,token);}
 catch{if(token===scope())toast(t('unavailable'),'err');return;}
 if(scope()!==token||document.getElementById('guide-studio'))return;
 const d=G.normalize(info),enabled=options.enable??d.enabled;
 d.enabled=true;
 const base=JSON.stringify(d);
 const modal=G.openDialog(t('title'),'ug-flow guide-sheet');
 modal.id='guide-studio';
 modal.innerHTML=`  <div class="guide-window">
  <header class="guide-mode">
   <button type="button" class="return-intro" aria-label="${esc(t('backIntro'))}">${I('chev',180)}${esc(t('backIntro'))}</button>
   <div role="group" aria-label="${esc(t('modeLabel'))}">
    <button type="button" data-mode="edit">${esc(t('editShort'))}</button>
    <button type="button" data-mode="preview">${esc(t('previewShort'))}</button>
   </div>
   <button type="button" class="dismiss modal-x" aria-label="${esc(t('dismiss'))}">${I('x')}</button>
  </header>
  <div id="guide-desk" aria-describedby="guide-edit-help" hidden></div>
  <div class="try-host" hidden></div>
  </div>
   <small class="edit-help" id="guide-edit-help" hidden>${esc(t('editHelp'))}</small>
  <dialog class="leave-guide remove-step-dialog" aria-labelledby="remove-heading" aria-describedby="remove-note">
   <h3 id="remove-heading"></h3><p id="remove-note"></p>
   <div class="row"><button class="btn" data-stay autofocus>${esc(t('cancel'))}</button><button class="btn pri" data-confirm>${esc(t('deleteStep'))}</button></div>
  </dialog>
  <dialog class="leave-guide" aria-labelledby="leave-heading">
   <h3 id="leave-heading">${esc(t('discardGuide'))}</h3>
   <div class="row"><button class="btn" data-leave="resume" autofocus>${esc(t('keep'))}</button><button class="btn pri" data-leave="discard">${esc(t('discard'))}</button></div>
  </dialog>
`;
 const el=modal.querySelector('#guide-desk'),preview=modal.querySelector('.try-host');
 const back=modal.querySelector('.return-intro'),ask=modal.querySelector('[aria-labelledby=leave-heading]');
 const current=()=>modal.open&&scope()===token;
 let index=-1,busy=false,trial=null,pending;
 const typesByStep=new WeakMap();
 const stepType=s=>typesByStep.get(s)||G.type(s);
 const selected=()=>d.steps[index];
 const kindOf=()=>index<0?'intro':stepType(selected());
 const available=o=>fields(o).filter(field=>authored(field)&&!d.steps.some(step=>
  owner(info,step)===o&&step.questions.some(q=>q.field===field.key)));
 function issueAt(){
  if(!d.title.trim())return [-1,'title',t('needIntro')]
  for(const [i,s] of d.steps.entries()){
   if(!s.title.trim())return [i,'title',t('needStep')]
   if(stepType(s)==='note'&&!s.description.trim())return [i,'description',t('needNote')]
   if(stepType(s)==='form'&&!s.questions.length)return [i,'field:',t('needSetting')]
   if(stepType(s)==='app'&&!s.application)return [i,'app',t('needApp')]
   const q=s.questions.find(q=>!q.prompt.trim())
   if(q)return [i,'prompt:'+q.field,t('needPrompt')]
  }
  const text=G.check(info,d)
  return text?[index,'title',text]:null
 }
 function showProblem(){
  const issue=issueAt()
  if(!issue)return false
  index=issue[0];draw();alignForm()
  const field=Array.from(el.querySelectorAll('[data-edit]')).find(n=>n.dataset.edit===issue[1])
  const target=field||el.querySelector('.more-questions')||el.querySelector('.ug-issue')
  target.focus({preventScroll:true});target.scrollIntoView({block:'center'})
  return true
 }
 function stepActions(i,list){
  const counter=(i+1)+'/'+list.length
  if(list.length<2)return '<small>'+counter+'</small>'
  const jumps=list.map((s,n)=>n>=d.steps.length?`<small>${n+1}　${esc(s.title)} · ${esc(t('auto'))}</small>`:`<button type="button" data-ug="select:${n}" ${n===i?'aria-current="step"':''}>
   <span>${n+1}</span><b>${esc(s.title.trim()||t('unnamedStep'))}</b>${i===n?ICON('check'):''}</button>`).join('')
  return `<button type="button" class="jump-step" popovertarget="step-jump" aria-label="${esc(t('jump'))} · ${esc(t('progress',{current:i+1,total:list.length}))}" title="${esc(t('moveSteps'))}">${counter}${I('chev',90)}</button>
   <div popover="auto" class="add-choices" id="step-jump" role="group" aria-label="${esc(t('jump'))}">
    ${jumps}<div class="move-step" ${d.steps.length<2?"hidden":""}>
    ${i>0?'<button type="button" data-ug="up">'+I('chev',-90)+esc(t('moveEarlier'))+'</button>':''}
    ${i+1<d.steps.length?'<button type="button" data-ug="down">'+I('chev',90)+esc(t('moveLater'))+'</button>':''}
    </div>
   </div>`
 }
 function requestRemoval(){
  const step=selected(),o=owner(info,step)
  const required=fields(o).filter(f=>f.required&&step.questions.some(q=>q.field===f.key)).map(f=>f.label)
  const notes=[]
  if(required.length)notes.push(t('removeRequired',{fields:required.join(' / ')}))
  if(step.application)notes.push(t('removeApp',{name:app(o,step.application)?.label||step.application}))
  const confirm=el.closest('dialog').querySelector('.remove-step-dialog')
  confirm.querySelector('h3').textContent=t('deleteHeading',{name:step.title.trim()||t('unnamedStep')})
  confirm.querySelector('p').textContent=notes.join('')||t('removeNote')
  confirm.querySelector('[data-confirm]').onclick=()=>{
   confirm.close()
   if(step===selected())void act('remove')
  }
  confirm.querySelector('[data-stay]').onclick=()=>confirm.close()
  confirm.showModal()
 }
 function newStepOptions(){
  const choices=[]
  for(const o of info.owners){
   const own=d.steps.filter(s=>owner(info,s)===o)
   for(const f of fields(o).filter(authored)){
    if(!own.some(s=>s.questions.some(q=>q.field===f.key)))
     choices.push({kind:'form',o,item:f,label:t('askField')+f.label})
   }
   for(const app of o.application_requirements||[]){
    if(!own.some(s=>s.application===app.key))
     choices.push({kind:'app',o,item:app,label:t('connectLabel')+app.label})
   }
  }
  return choices
 }
 function renderInsert(position){
  const choices=newStepOptions(),full=d.steps.length>=8
  const slot=el.querySelector('.step-insert')
  const hint=full?t('limit'):index<0?t('append'):t('insertStep',{n:position})
  const options=choices.map(({label,o,kind},i)=>{
   const name=o.id?label+' · '+o.name:label
   return `<button type="button" data-ug="create:${i}">${ICON(kind==='app'?'link':'message-circle-more')}<span>${esc(name)}</span></button>`
  }).join('')
  slot.innerHTML=`<button type="button" class="rail-add" title="${hint}" ${full?'disabled':choices.length?'popovertarget="guide-new-step"':'data-ug="create:note"'}>${full?t('atLimit'):ICON('plus')+t('add')}</button>`+
   (!full&&choices.length?`<div id="guide-new-step" class="add-choices" role="group" aria-label="${hint}" popover="auto">
    <small>${hint}</small>${options}
    <button type="button" data-ug="create:note">${ICON('align-left')}${esc(t('addNote'))}</button>
   </div>`:'')
 }
 function inlineUpdate(){
  const issue=issueAt(),box=el.querySelector('.ug-issue')
  if(box){
   box.textContent=issue&&issue[0]===index?issue[2]:''
   for(const n of el.querySelectorAll('[data-edit]'))n.toggleAttribute('data-invalid',!!box.textContent&&n.dataset.edit===issue[1])
  }
 }
 function editable(key,value,label,limit,placeholder){
  return `<textarea class="ink" rows="1" data-edit="${esc(key)}" aria-label="${esc(label)}" maxlength="${limit}" placeholder="${esc(placeholder||label)}">${esc(value||'')}</textarea>`
 }
 function resizeCopy(node){
  if(!node.matches('.ink')||CSS.supports('field-sizing:content'))return
  node.style.height='auto'
  node.style.height=node.scrollHeight+'px'
 }
 function draw(){
  back.hidden=index<0;
  const key=kindOf(),step=selected(),value=step||d
  const list=G.plan(info,d),f=G.previewState(info,d,false)
  // Use the consumer card itself. Only the author's controls differ.
  el.innerHTML=G.contents({...f,list,i:index,inline:true})
  const card=el.querySelector('.ug-card'),body=el.querySelector('.ug-body'),foot=el.querySelector('.ug-foot')
  card.dataset.section=key
  card.querySelector('.ug-x').remove()
  const heading=body.querySelector('h2')
  heading.innerHTML=editable('title',value.title,step?t('stepName'):t('welcomeTitle'),100)
  heading.querySelector('textarea').id='flow-heading'
  let desc=body.querySelector('p')
  if(!desc){desc=document.createElement('p');heading.after(desc)}
  desc.innerHTML=editable('description',value.description,step?t('stepText'):t('introText'),600,key==='note'?t('noteText'):step?t('optionalStep'):t('optionalIntro'))
  body.querySelector('.ug-error').classList.add('ug-issue')
  body.querySelector('.ug-error').tabIndex=-1
  const spacer='<span class="ug-grow"></span>'
  if(!step){
   const plan=body.querySelector('.guide-plan')
   plan.querySelectorAll('.ug-row').forEach((row,i)=>{
    const extra=i>=d.steps.length
    if(extra&&(d.steps.length>=8||list[i].native||list[i].questions.length>8||list[i].questions.some(q=>!authored(fields(owner(info,list[i])).find(f=>f.key===q.field)))))return
    const btn=document.createElement('button')
    btn.type='button';btn.className='ug-row'
    btn.dataset.ug=(extra?'customize:':'select:')+i
    btn.innerHTML=row.innerHTML+'<span class="step-entry">'+(extra?t('customStep'):t('editShort'))+ICON('chev')+'</span>'
    if(extra)btn.title=t('customAuto')
    row.replaceWith(btn)
   })
   plan.insertAdjacentHTML('beforeend','<div class="step-insert"></div>')
   foot.innerHTML=spacer+button('cancelEdit',t('cancel'),'ghost')+button('finishEdit',t('save'),'pri')
  }else{
   const head=body.querySelector('.ug-step')
   head.querySelector('small').outerHTML=stepActions(index,list)+'<div class="step-insert"></div>'
   const o=owner(info,step)
   if(step.questions.length||key==='form'){
    const options=available(o)
    const rows=[...body.querySelectorAll('.field')]
    rows.forEach((row,i)=>{
     const q=step.questions[i],field=fields(o).find(f=>f.key===q.field)
     row.innerHTML=`<div class="prompt-line">${editable('prompt:'+q.field,q.prompt,field.label+t('fieldQuestion'),160,field.label)}
       ${field.required?`<span aria-label="${esc(t('requiredLabel'))}">*</span>`:''}<span class="bound-name"></span>
       <button class="erase" type="button" data-ug="unassign:${i}" title="${esc(t('removeField'))}${esc(field.label)}" aria-label="${esc(t('removeField'))}${esc(field.label)}">${ICON('x')}</button></div>
       ${['text','textarea'].includes(field.type)?`<div class="sample-input">${editable('placeholder:'+q.field,q.placeholder,field.label+t('fieldExample'),80,t('examplePlaceholder'))}<span>${esc(t('exampleTag'))}</span></div>`:''}`
     const prompt=row.querySelector('.prompt-line textarea')
     const updateName=()=>row.querySelector('.bound-name').textContent=prompt.value===field.label?'':field.label
     prompt.oninput=updateName
     updateName()
    })
    if(options.length&&step.questions.length<8){
     const choices=options.map(f=>`<button type="button" data-ug="assign:${esc(f.key)}">${esc(f.label)}${f.required?t('requiredSuffix'):''}</button>`).join('')
     body.querySelector('.ug-issue').insertAdjacentHTML('beforebegin',`<button type="button" class="more-questions" popovertarget="available-questions">${ICON('plus')}${esc(t('addQuestion'))}</button><div class="add-choices" id="available-questions" popover>${choices}</div>`)
    }
   }
   if(step.application){
    const connect=body.querySelector('[data-ug=connect]')
    if(connect){connect.disabled=true;connect.title=t('simulate')}
   }
   foot.innerHTML=button('ask-remove',t('deleteStep'),'ghost delete-step')+spacer+
    (index?button('retreat',t('previous'),'ghost'):'')+
    (index<d.steps.length-1?button('advance',t('next'),'pri'):button('overview',t('finishStep'),'pri'))
  }
  renderInsert(step?index+1:d.steps.length)
  for(const node of el.querySelectorAll('.ink'))resizeCopy(node)
  inlineUpdate()
 }
 function alignForm(){
  el.closest('.guide-window').scrollTop=0
 }

 function exit(){
  if(busy)return;
  if(JSON.stringify(d)===base)modal.close();
  else if(!ask.open)ask.showModal();
 }
 function mode(edit){
  if(busy||!edit&&!el.hidden&&showProblem())return;
  el.hidden=!edit;preview.hidden=edit;
  modal.querySelector('.edit-help').hidden=!edit;
  for(const b of modal.querySelectorAll('[data-mode]'))b.setAttribute('aria-pressed',String(edit===(b.dataset.mode==='edit')));
  if(edit){
   if(trial)index=trial.i<d.steps.length?trial.i:-1;
   trial=null;preview.replaceChildren();draw();
  }else{
   back.hidden=true;
   const f=G.previewState(info,structuredClone(d),false);
   f.list=G.plan(f.info,f.d);
   f.i=index;f.intro=true;
   trial=f;
   preview.innerHTML='<div id="guide-trial"></div>';
   f.host=preview.firstElementChild;f.inline=true;f.walkthrough=true;
   f.onExit=()=>{if(JSON.stringify(d)===base)return exit();f.i=-1;mode(true)};
   G.run(f);
  }
  alignForm();
 }
 async function save(){
  if(showProblem())return;
  const content=JSON.stringify(d);
  if(pending?.content!==content)pending={content,key:crypto.randomUUID()};
  busy=true;modal.querySelector('.guide-window').inert=true;
  el.querySelector('.ug-issue').textContent=t('saving');
  let saved;
  try{saved=await commit(id,token,info,{...d,enabled},pending.key);}
  catch(e){
   if(current())el.querySelector('.ug-issue').textContent=t(e.status===409?'conflict':'saveError');
   return;
  }finally{busy=false;modal.querySelector('.guide-window').inert=false;}
  if(!current())return;
  modal.close();
  if(onSaved)await onSaved(saved);
  else await refresh(kind,id);
 }
 function change(node){
  const [key,k]=node.dataset.edit.split(':'),v=node.value,s=selected()||d;
  if(key==='title'||key==='description')s[key]=v;
  if(key==='prompt'||key==='placeholder'){
   const q=s.questions.find(q=>q.field===k);
   if(key==='placeholder'&&!v.trim())delete q.placeholder;else q[key]=v;
  }
  inlineUpdate();
 }
 function act(a,n){
  if(busy||!current())return;
  if(a==='cancelEdit')return exit();
  if(a==='finishEdit')return save();
  if(a==='ask-remove'){requestRemoval();return}
   if(a==='overview'){
    if(issueAt()?.[0]===index&&showProblem())return
    a='select';n=-1
   }
   if(a==='assign'||a==='unassign'){
    const s=selected()
    if(a==='assign'){
     const f=available(owner(info,s)).find(f=>f.key===n)
     if(!f||s.questions.length>=8||s.questions.some(q=>q.field===n))return
     s.questions.push({field:n,prompt:f.label})
    }else s.questions.splice(Number(n),1)
    draw()
    if(a==='assign')el.querySelectorAll('.prompt-line textarea')[s.questions.length-1]?.select()
    return
   }
   if(a==='customize'){
    const s=G.plan(info,d)[Number(n)]
    if(!s?.auto||s.native||d.steps.length>=8)return
    delete s.native;delete s.auto
    typesByStep.set(s,G.type(s));d.steps.push(s)
    n=d.steps.length-1;a='select'
   }
  if(a==='advance'||a==='retreat'){
   const forward=a==='advance'
   if(forward&&issueAt()?.[0]===index&&showProblem())return
   n=index+(forward?1:-1)
   if(n< -1||n>=d.steps.length)return
   a='select'
  }

  if(a==='select')index=Number(n);
  if(a==='up'||a==='down'){
   const next=index+(a==='up'?-1:1);
   d.steps.splice(next,0,...d.steps.splice(index,1));index=next;
  }
  if(a==='remove'){d.steps.splice(index,1);index=-1;}
  if(a==='create'){
   if(issueAt()?.[0]===index&&showProblem()||d.steps.length>=8)return;
   const choice=n!=='note'?newStepOptions()[Number(n)]:null;
   if(n!=='note'&&!choice)return;
   index=index>=0?index+1:d.steps.length;
   if(choice)n=choice.kind
   const s={title:t(n),description:'',questions:[]};
   if(choice){
    const {o,item}=choice
    if(o.id)s.member=o.id
    s.title=(n==='app'?t('connectLabel'):t('fillLabel'))+item.label
    s.title=s.title.slice(0,100)
    if(n==='app')s.application=item.key
    else s.questions.push({field:item.key,prompt:item.label})
   }
   typesByStep.set(s,n);d.steps.splice(index,0,s);
  }
  draw();alignForm();
  if(a==='create')el.querySelector('[data-edit=title]')?.select();
 }
  el.addEventListener('keydown',e=>{
   if(e.isComposing)return
   if(e.key==='Enter'&&e.target.matches('textarea[data-edit]:not([data-edit=description])')){e.preventDefault();e.target.blur();return}
   if(!['ArrowDown','ArrowUp'].includes(e.key))return
   const trigger=e.target.closest('[popovertarget]')
   const menu=trigger?.popoverTargetElement||e.target.closest('[popover]')
   if(!menu)return
   e.preventDefault()
   if(!menu.matches(':popover-open'))trigger.click()
   const items=[...menu.querySelectorAll('button')],pos=items.indexOf(e.target)
   items[pos<0?(e.key==='ArrowDown'?0:items.length-1):(pos+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus()
  })
 el.addEventListener('input',e=>{if(e.target.dataset.edit){
    if(e.target.dataset.edit!=='description'&&!e.isComposing&&e.target.value.includes('\n'))e.target.value=e.target.value.replace(/\n/g,' ')
    resizeCopy(e.target)
   change(e.target)
  }});
 el.addEventListener('click',e=>{const op=e.target.closest('[data-ug]')?.dataset.ug;if(op)void act(...op.split(':'));});

 for(const b of modal.querySelectorAll('[data-mode]'))b.onclick=()=>{if(b.getAttribute('aria-pressed')!=='true')mode(b.dataset.mode==='edit');};
 back.onclick=()=>{index=-1;draw();alignForm();};
 modal.querySelector('.dismiss').onclick=exit;
 ask.querySelector('[data-leave=resume]').onclick=()=>ask.close();
 ask.querySelector('[data-leave=discard]').onclick=()=>{ask.close();modal.close();};
 modal.addEventListener('cancel',e=>{if(e.target===modal){e.preventDefault();exit();}});
 modal.showModal();mode(!options.preview);
}
window.RunTeamsLocale?.onChange?.(()=>{if(currentView)paint(currentView);});
function refreshAfterEdit(sourceId){
 if(currentView?.id===sourceId&&!currentView.busy&&currentView.token===scope())void readView(currentView);
}
window.RunTeamsGuideEditor={open,section,toggle,panel,generate,switchMarkup,refreshAfterEdit};
})();

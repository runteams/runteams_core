/* One renderer for source previews, publication previews and real, scoped setup. */
(()=>{
'use strict';
const t=(key,vars={})=>RunTeamsLocale.t('usageGuide.'+key,vars);
const button=(action,text,style='',disabled=false)=>`<button type="button" class="btn ${style}" data-ug="${action}" ${disabled?'disabled':''}>${esc(text)}</button>`;
const x=()=>`<button type="button" class="modal-x ug-x" data-ug="close" aria-label="${esc(t('close'))}">${ICON('x')}</button>`;
const fields=o=>o.groups.flatMap(g=>g.fields);
const editable=f=>['text','textarea','select','multiselect','checklist','date','number','checkbox'].includes(f.type);
const authored=f=>['text','textarea','select','multiselect','checklist'].includes(f.type);
const owner=(info,s)=>info.owners.find(o=>o.id===(s.member||''));
const field=(o,key)=>fields(o).find(f=>f.key===key);
const app=(o,key)=>o.application_requirements?.find(a=>a.key===key);
const type=s=>s.application?'app':s.questions.length?'form':'note';
const scope=()=>RunTeamsHost.employeeConfiguration.scope(S);
const sessions=new WeakMap();
let active=null;
function normalize(info){
 if(info.guide)return structuredClone(info.guide);
 const steps=structuredClone(info.legacy||[]);
 const intro=steps.length&&type(steps[0])==='note'?steps.shift():null;
 return {enabled:!!(intro||steps.length),title:intro?.title||t('introDefault',{name:info.name}),
  description:intro?.description||info.description||'',steps,finish:'',hint:'',tasks:[]};
}
function check(info,d){
 if(!d.title.trim()||d.steps.length>8||d.tasks.some(v=>!v.trim())||new Set(d.tasks.map(v=>v.trim())).size!==d.tasks.length)return t('check');
 const used=new Set();
 for(const step of d.steps){
  if(!step.title.trim()||step.questions.length>8||(!step.application&&!step.questions.length&&!step.description.trim()))return t('check');
  const o=owner(info,step);
  if(!o||step.application&&!app(o,step.application)||step.questions.some(q=>!q.prompt.trim()||!field(o,q.field)||!authored(field(o,q.field))))return t('invalid');
  for(const k of [...step.questions.map(q=>'f:'+q.field),...(step.application?['a:'+step.application]:[])]){
   const id=JSON.stringify([o.id,k]);if(used.has(id))return t('invalid');used.add(id);
  }
 }
 return '';
}
function plan(info,d){
 const list=d.enabled?structuredClone(d.steps):[];
 for(const o of info.owners){
  const own=list.filter(s=>(s.member||'')===o.id);
  const extra=fields(o).filter(f=>f.required&&!own.some(s=>s.questions.some(q=>q.field===f.key)));
  const add=(items,native)=>{if(items.length)list.push({member:o.id,title:native?t('inSettings'):t('prepare'),description:native?t('secure'):'',
   questions:items.map(f=>({field:f.key,prompt:f.label})),native,auto:true});};
  add(extra.filter(editable),false);add(extra.filter(f=>!editable(f)),true);
  for(const a of o.application_requirements||[])if(!own.some(s=>s.application===a.key))
   list.push({member:o.id,title:a.label,description:'',questions:[],application:a.key,auto:true});
 }
 return list;
}
function remaining(list,info,review=false){
 const visible=[];
 for(const step of list){
  const o=owner(info,step);if(!o)continue;
  const questions=step.questions.filter(q=>field(o,q.field)&&(review||o.states?.[q.field]!=='configured'));
  const application=step.application&&app(o,step.application)&&(review||!o.connected?.has(step.application))?step.application:null;
  if(questions.length||application||type(step)==='note')visible.push({...step,questions,application});
 }
 return visible;
}
function summary(info,list,titlesOnly=false){
 return list.map(s=>{
  const o=owner(info,s),a=o&&app(o,s.application);
  const detail=titlesOnly?[]:[o?.id?o.name:'',...s.questions.map(q=>o&&field(o,q.field)?.label||q.prompt),a?.label,s.auto?t('auto'):''].filter(Boolean);
  return `<div class="ug-row"><span class="ug-tile ${a?'app':''}">${ICON(a?'link':s.questions.length?'square-pen':'info')}</span><div class="ug-grow"><b>${esc(s.title)}</b>${detail.length?`<small>${esc(detail.join(' · '))}</small>`:''}</div></div>`;
 }).join('');
}
function openDialog(label,cls=''){
 const el=document.createElement('dialog');el.className='ug-dialog '+cls;el.setAttribute('aria-label',label);
 document.body.append(el);el.addEventListener('close',()=>el.remove(),{once:true});return el;
}
function controls(idPrefix='ug_'){
 return RunTeamsConfigurationFields.create({icon:ICON,idPrefix,
  singleSelect:(id,items,value,change,{disabled,required,accessibleAttrs})=>
   `<select class="inp" id="${esc(id)}" data-key="${esc(id.slice(idPrefix.length))}" ${accessibleAttrs} ${disabled?'disabled':''} ${required?'required':''}><option value="">${esc(RunTeamsLocale.t('employeeOnboarding.choose'))}</option>${items.map(item=>`<option value="${esc(item.value)}" ${item.value===value?'selected':''}>${esc(item.label)}</option>`).join('')}</select>`});
}
function stepFields(o,s){return s.questions.map(q=>({...field(o,q.field),label:q.prompt,placeholder:q.placeholder,helpTooltip:false,showRequiredHint:false}));}
function permissions(a){
 const keys={'mail.read':'mailRead','mail.draft':'mailDraft','search.sites.read':'sites','search.performance.read':'performance'};
 return (a.operations||[]).map(k=>keys[k]?t(keys[k]):k).join(' · ');
}
function accountRow(a,connected){
 return `<div class="ug-row"><span class="ug-tile app">${ICON('link')}</span><div class="ug-grow"><b>${esc(a.label)}</b><small>${esc(connected?connected.account?.name||t('connected'):permissions(a))}</small></div>${button('connect',connected?t('connected'):t('connect'),connected?'ghost':'pri',!!connected)}</div>`;
}
const copyBlock=(title,desc)=>`<h2>${esc(title)}</h2>${desc?`<p>${esc(desc)}</p>`:''}`;
function contents(f){
 const walkthrough=f.preview&&f.walkthrough;
 const {info,d,list,i}=f,s=list[i],o=s&&owner(info,s),a=o&&app(o,s.application),connected=a&&o.connected?.get(a.key);
 const notesOnly=list.every(step=>type(step)==='note');
 const nav=`<div class="ug-line ug-name"><span class="welcome-avatar">${info.avatar||ICON(info.kind==='pipeline'?'flow':'user-guide')}</span><b>${esc(info.name)}</b></div>`;
 let body='',actions='',back=button('back',t('previous'),'ghost');
 if(f.choices){
  body=nav+copyBlock(t('choose'),permissions(a))+f.choices.map(({row,account},n)=>`<button type="button" data-ug="account:${n}" class="ug-row"><b>${esc(row.name)}</b><span class="ug-grow">${esc(account?.name||t('newAccount'))}</span>${ICON('chev')}</button>`).join('')+'<div data-auth role="status"></div>';
  actions=back;
 }else if(i<0){
  body=nav+copyBlock(d.title,d.description)+'<div class="guide-plan">'+summary(info,list,true)+'</div>';
  const start=notesOnly?'open':f.review?'review':'start';
  actions=(walkthrough?'':button('close',t(notesOnly||f.review?'close':'later'),'ghost'))+'<span class="ug-grow"></span>'+button('next',t(start),'pri').replace('</button>',ICON('arrow')+'</button>');
 }else if(!s){
  body=nav+copyBlock(d.enabled?d.title:info.name,d.enabled?d.description:t('disabled'));
  actions='<span class="ug-grow"></span>'+button('close',t('close'),'pri');
 }else{
  const position=t('progress',{current:i+1,total:list.length});
  body=`<div class="ug-line ug-step">${info.avatar||''}<b class="ug-grow">${esc(o.name)}</b><small>${esc(position)}</small></div><progress value="${i+1}" max="${list.length}" aria-label="${esc(position)}"></progress>`+copyBlock(s.title,s.description);
  if(s.native){
   body+=`<p>${esc(s.questions.map(q=>q.prompt).join(' · '))}</p>`;
  }else{
   body+=stepFields(o,s).map(item=>controls(f.inline?'ug_live_':'ug_').field(item,o.values?.[item.key],f.errors?.[item.key])).join('');
   if(a)body+=accountRow(a,connected);
  }
  const required=!!a||s.questions.some(q=>field(o,q.field).required);
  const next=i<list.length-1?'next':notesOnly?'finishStep':'done';
  actions=(i||f.intro?back:'')+'<span class="ug-grow"></span>'+
   (!walkthrough&&!f.review&&(s.questions.length||a)&&!connected?button(required?'close':'skip',t(required?'later':'skip'),'ghost'):'')+
   (s.native&&!walkthrough?button('settings',t('settings'),'pri'):a&&!connected&&!walkthrough?'':button('next',t(next),'pri'));
 }
 const scene=f.choices?'account':i<0||!s?'intro':'prepare'
 return `<div class="ug-card" data-scene="${scene}">${x()}<div class="ug-body">${body}<div class="ug-error" role="alert">${esc(f.error||'')}</div></div><div class="ug-foot">${actions}</div></div>`;
}
function example(info,d,partial=false){
 let filled=false;
 return {...info,owners:info.owners.map(o=>{
  const states={};
  for(const f of fields(o)){
   if(!empty(f.default))states[f.key]='configured';
   else if(partial&&!filled&&f.required){states[f.key]='configured';filled=true;}
  }
  return {...o,states,values:{},connected:new Map()};
 })};
}
function previewState(data,d,partial){
 const info=example(data,d,partial);
 const list=remaining(plan(info,d),info);
 const intro=d.enabled&&list.length>0;
 return {info,d,list,i:intro?-1:list.length,preview:true,intro};
}
function preview(data,d=normalize(data),partial=false,index){
 const f=previewState(data,d,partial);
 if(index!==undefined&&index>=-1&&index<=f.list.length)f.i=index;
 f.data=data;f.partial=partial;
 run(f);
}
const empty=value=>value==null||typeof value==='string'&&!value.trim()||Array.isArray(value)&&!value.length;
function run(f){
 const {info,d,preview}=f;
 const el=f.host||openDialog(t('title'),'ug-flow');
 const current=()=>el.isConnected&&(!!f.host||el.open)&&(!f.context||f.context.current());
 const valid=()=>{if(current())return true;if(!f.host)el.close();return false;};
 const step=()=>f.list[f.i];
 const cur=()=>step()&&owner(info,step());
 function capture(){
  if(!cur()||step().native||f.choices)return;
  for(const n of el.querySelectorAll('select[data-key]'))n.dataset.value=n.value;
  cur().values=controls().collect(stepFields(cur(),step()),el,cur().values);
 }
 function paint(){
  const switcher=preview?`<div class="ug-line ug-preview"><b class="ug-grow">${esc(t('preview'))}</b>${button('first',t('first'),!f.partial?'soft':'ghost')}${button('partial',t('partial'),f.partial?'soft':'ghost')}</div>`:'';
  if(f.host){
   el.innerHTML=contents(f)
   if(f.errors)el.querySelector('[aria-invalid=true]')?.focus({preventScroll:true})
   return
  }
  el.innerHTML=switcher+contents(f)+(preview?`<small class="ug-preview-note">${esc(t('previewNote'))}</small>`:'');
  if(!el.open)el.showModal();
  (el.querySelector('[aria-invalid=true],input:not([type=hidden]),textarea,select')||el.querySelector('.pri'))?.focus({preventScroll:true});
 }
 function saveDraft(){
  if(!preview&&f.context.current())f.context.keep();
 }
 function exit(){
  capture();saveDraft();if(f.host){f.onExit();return}el.close();
  if(!preview&&f.context.current()){f.context.changed();render();}
 }
 function advance(){
  f.i++;f.choices=null;f.errors=null;f.error='';
  if(f.i>=f.list.length){exit();return;}
  paint();
 }
 async function bind(row,account){
  const o=cur(),key=step().application;
  const saved=preview?{row,account}:await o.target.bind(row,account);
  if(!valid())return;
  o.connected.set(key,saved);f.choices=null;paint();
 }
 function authorize(row){
  const status=el.querySelector('[data-auth]');
  cur().target.connect(row,{
   current:()=>current()&&status.isConnected,
   complete:account=>bind(row,account),
   error:msg=>{if(status.isConnected)status.textContent=msg;},
   status:state=>{
    if(!status.isConnected)return;
    for(const n of el.querySelectorAll('[data-ug^="account:"]'))n.disabled=!!state;
    if(!state)return;
    status.textContent=t('waiting');
    if(state.url){
     const link=document.createElement('a');link.target='_blank';link.rel='noopener noreferrer';link.href=state.url;link.textContent=t('authorize');status.append(' ',link);
    }
   }
  });
 }
 async function act(a,n){
  if(!valid()||f.busy)return;
  capture();f.error='';f.errors=null;
  if(a==='close'){exit();return;}
  if(a==='partial'||a==='first'){el.close();previewAgain(a==='partial');return;}
  if(a==='back'){if(f.choices)f.choices=null;else f.i--;paint();return;}
  if(a==='settings'){if(preview){advance();return;}const target=cur().target;exit();await target.settings();return;}
  // In the publish walkthrough, answers are optional and never submitted.
  if(a==='skip'||!step()||(preview&&f.walkthrough&&a==='next')){advance();return;}
  const o=cur(),s=step();
  if(a==='account'&&!f.choices[n].account){authorize(f.choices[n].row);return;}
  f.busy=true;
  for(const node of el.querySelectorAll('button,input,textarea,select'))node.disabled=true;
  el.setAttribute('aria-busy','true');
  try{
   if(a==='connect'){
    const requirement=app(o,s.application);
    if(preview)f.choices=[{row:{name:requirement.label},account:{name:t('previewAccount')}}];
    else{
     const choices=await o.target.choices(requirement);
     if(!valid())return;
     f.choices=choices.flatMap(({row,accounts})=>[...accounts.map(account=>({row,account})),{row}]);
    }
    if(!f.choices.length)f.error=t('noApps');
    paint();return;
   }
   if(a==='account'){const {row,account}=f.choices[n];await bind(row,account);return;}
   const touched={};
   for(const {field:key} of s.questions){
    const v=o.values[key],before=o.base?.[key];
    if(empty(v)&&field(o,key).required){(f.errors||={})[key]=t('missing');continue;}
    if(JSON.stringify(v)!==JSON.stringify(before)&&!(empty(v)&&empty(before)))touched[key]=empty(v)?null:v;
   }
   if(f.errors){f.error=t('missing');paint();return;}
   if(!preview&&Object.keys(touched).length){
    const signature=JSON.stringify([o.revision,touched]);
    if(o.pending?.signature!==signature)o.pending={signature,id:crypto.randomUUID()};
    const saved=await o.target.save({operation_id:o.pending.id,expected_revision:o.revision,definition_sha256:o.definition_sha256,values:touched});
    if(!valid())return;
    o.pending=null;o.revision=saved.revision;o.states=saved.states;o.base=structuredClone(saved.values||{});
    for(const key of Object.keys(touched))o.values[key]=o.base[key];
    saveDraft();
   }
   advance();
  }catch(error){
   if(valid()){
    f.error=error.status===409?t('changed'):t(a==='next'?'saveError':'appsError');
    f.errors=error.fields;paint();
   }
  }finally{f.busy=false;el.removeAttribute('aria-busy');}
 }
 function previewAgain(partial){window.RunTeamsUsageGuide.preview(f.data,d,partial);}
 el.addEventListener('cancel',e=>{e.preventDefault();if(!f.busy)exit();});
 el.addEventListener('click',e=>{const b=e.target.closest('[data-ug]');if(b){const [a,n]=b.dataset.ug.split(':');void act(a,Number(n));}});
 el.addEventListener('input',()=>{capture();saveDraft();});
 el.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.isComposing&&e.target.matches('input[type=text]')&&el.querySelector('[data-ug=next]')){e.preventDefault();void act('next');}
 });
 if(!preview){active=el;el.addEventListener('close',()=>{if(active===el)active=null;});}
 paint();
}
function targetFor(which){
 if(which==='team')return window.RunTeamsTeams?.guideWorkspace?.();
 if(which==='pipeline')return window.RunTeamsSourcePipelines?.taskWorkspace?.();
 return S.conversationPanel;
}
function contextFor(subject){
 const team=!!subject?.teamKey&&subject===targetFor('team');
 const pipeline=!team&&!!subject?.reference&&subject===targetFor('pipeline');
 if(!subject||RunTeamsHost.session.readOnly(S))return;
 if(pipeline&&(!subject.data||subject.data.ui?.mode==='creator'||subject.recovering))return;
 if(team&&!subject.team)return;
 const entry=pipeline||team?null:RunTeamsEmployeeConfiguration.workTarget(subject);
 if(!pipeline&&!team&&!entry)return;
 const ref=team?subject.teamKey:pipeline?subject.reference:entry.reference,token=scope();
 const kind=team?'team':pipeline?'pipeline':'employee';
 const identity=team?subject.teamKey+':'+(subject.team.definition?.market?.version||subject.team.revision||0):
  pipeline?RunTeamsSourcePipelines.referenceKey?.(ref):RunTeamsEmployeeDirectory.referenceKey(ref);
 const id=JSON.stringify([kind,identity||ref]);
 const current=()=>scope()===token&&targetFor(kind)===subject&&(team?subject.teamKey===ref:pipeline?subject.reference===ref:RunTeamsEmployeeConfiguration.workTarget(subject)?.key===entry.key);
 return {subject,entry,kind,current,scope:token,key:'runteams.usageGuide.'+id};
}
function deviceKey(key){
 if(!S.localLibrary&&!RunTeamsHost.session.workspace?.(S)){
  const device=RunTeamsHost.session.storageScope(S);
  if(device)return JSON.stringify([device,key]);
 }
}
function readLocal(key){
 try{const device=deviceKey(key);return JSON.parse((device?localStorage.getItem(device):RunTeamsBusinessStorage.getItem(key))||'null');}catch{return null;}
}
function store(key,value){
 try{
  const device=deviceKey(key),storage=device?localStorage:RunTeamsBusinessStorage;
  if(value===null)storage.removeItem(device||key);else storage.setItem(device||key,JSON.stringify(value));
 }catch{}
}
async function loadOwner(o,entry,appEntry,model){
 const target=RunTeamsEmployeeConfiguration.guideTarget(entry,appEntry);
 model=model||await target.read();
 if(entry.chat_id&&(RunTeamsEmployeeDirectory.referenceKey(model.reference)!==RunTeamsEmployeeDirectory.referenceKey(entry.reference)||
    model.definition_revision!==entry.definition_revision))throw Error(t('changed'));
 const definition=model.definition;
 const values=Object.fromEntries(fields(definition).filter(editable).filter(f=>Object.hasOwn(model.values||{},f.key)).map(f=>[f.key,model.values[f.key]]));
 const result={...o,...definition,target,base:structuredClone(values),values,states:model.states,revision:model.revision,definition_sha256:model.definition_sha256,connected:new Map()};
 if(definition.application_requirements?.length&&appEntry){
  try{
   const rows=await target.bindings();
   await Promise.all(definition.application_requirements.map(async a=>{
    const match=rows.filter(r=>r.provider==='composio'&&r.account?.id&&(!a.toolkit||a.toolkit===r.id));
    if(!match.length)return;
    const candidates=await target.choices(a);
    const saved=match.find(r=>candidates.some(c=>c.row.id===r.id&&c.accounts.some(item=>item.id===r.account.id)));
    if(saved)result.connected.set(a.key,saved);
   }));
  }catch{/* A failed check never counts as a successful authorization. */}
 }
 return result;
}
async function readInfo(c){
 const s=c.subject;
 let owners,name,avatar;
 if(c.entry){
  const appEntry=RunTeamsEmployeeDirectory.forPanel(s)||c.entry;
  name=c.entry.record.name||appEntry?.record?.name||'';
  owners=[await loadOwner({id:'',name},c.entry,appEntry)];
  if(typeof workerAvatarMarkup==='function')avatar=workerAvatarMarkup({...appEntry?.record,...s.employee_binding});
 }else if(c.kind==='team'){
  const item=s.team,def=item.definition;
  name=def.name;
  avatar=s.avatarMarkup||'';
  const base={id:'',name,groups:[],application_requirements:[],target:null,base:{},values:{},states:{},revision:item.revision||0,definition_sha256:def.key,connected:new Map(),usage_guide:item.usage_guide};
  const members=(s.memberEntries||[]).filter(m=>m.entry);
  owners=[base,...await Promise.all(members.map(m=>loadOwner({id:m.member.key,name:m.member.name},m.entry,m.entry)))];
 }else{
  const snapshot=await RunTeamsSourcePipelines.request('settings',{reference:s.reference,include_configuration:true});
  if(!c.current())return;
  const panels=RunTeamsSourcePipelinePanels;
  name=s.data.name;
  avatar=RunTeamsSourcePipelines.pipelineIcon(s,false);
  const own=snapshot.asset.configuration||{groups:[]};
  const data=snapshot.configuration_states||{};
  const base=data['']||(!fields(own).length?{definition:own,states:{},values:{}}:null);
  const members=snapshot.employees.filter(e=>e.positions?.length&&(e.field_count||e.application_requirements?.length)&&!e.error);
  owners=await Promise.all([loadOwner({id:'',name},panels.ownConfigurationEntry(s),null,base),
   ...members.map(e=>{
    const entry=panels.memberConfigurationEntry(s,e);
    const model=data[e.source]||(!e.field_count?{definition:{groups:[],application_requirements:e.application_requirements},states:{},values:{}}:null);
    return loadOwner({id:e.member_ref,name:e.positions.join(' / ')},entry,entry,model);
   })]);
  owners[0].application_requirements=[];
 }
 return {name,avatar,kind:c.kind,owners,guide:owners[0].usage_guide,legacy:owners[0].onboarding};
}
function setup(c,info){
 const d=normalize(info),list=plan(info,d);
 const storageKey=c.key+'.draft';
 const drafts=readLocal(storageKey);
 for(const o of info.owners){
  const saved=Array.isArray(drafts)&&drafts.find(row=>row?.id===o.id&&row.sha===o.definition_sha256&&row.revision===o.revision);
  if(saved)Object.assign(o.values,saved.values);
 }
 c.keep=()=>{
  const records=[];
  for(const o of info.owners){
   const values=Object.fromEntries(fields(o).filter(f=>editable(f)&&Object.hasOwn(o.values,f.key)&&JSON.stringify(o.base[f.key])!==JSON.stringify(o.values[f.key])).map(f=>[f.key,o.values[f.key]]));
   if(Object.keys(values).length)records.push({id:o.id,sha:o.definition_sha256,revision:o.revision,values});
  }
  store(storageKey,records.length?records:null);
 };
 c.info=info;c.d=d;c.list=list;
 c.changed=()=>{
  c.remaining=remaining(list,info);
  c.count=c.remaining.reduce((n,s)=>n+s.questions.filter(q=>field(owner(info,s),q.field).required).length+Number(!!s.application),0);
 };
 c.changed();
}
function enter(c,review){
 if(active?.open||!c.current())return;
 const list=review?remaining(c.list,c.info,true):c.remaining;
 const intro=c.d.enabled&&list.length>0&&(review||!readLocal(c.key));
 run({context:c,info:c.info,d:c.d,list,i:intro?-1:0,review,intro});
 store(c.key,true);
}
async function load(subject,auto=false,action=''){
 const c=contextFor(subject);
 if(!c)return;
 let state=sessions.get(subject);
 if(!state?.pending||!state.current()){
  state=c;sessions.set(subject,state);
  c.pending=readInfo(c).then(info=>{if(info&&c.current())setup(c,info);}).catch(()=>{c.failed=true;}).finally(()=>{c.pending=null;});
 }
 await state.pending;
 if(!state.current()||state!==sessions.get(subject))return;
 if(state.failed){if(action&&action!=='required')toast(t('unavailable'),'err');return;}
 if(!state.info)return;
 const seen=readLocal(state.key);
 const legacy=state.entry&&'runteams.employee.onboarding:'+JSON.stringify([RunTeamsEmployeeDirectory.referenceKey(state.entry.reference),state.entry.definition_revision]);
 if(legacy&&!seen)try{
  if(RunTeamsBusinessStorage.getItem(legacy)==='1'||localStorage.getItem(JSON.stringify([RunTeamsHost.session.storageScope(S),legacy]))==='1')store(state.key,true);
 }catch{}
 if(action==='required'&&(!state.d.enabled||!state.count))return false;
 if(action){enter(state,action==='review'||!state.count);return true;}
 // On wide screens the board opens its overview by default. Keep explicit
 // work, position and activity views free of automatic dialogs.
 const overview=(state.kind==='pipeline'&&window.RunTeamsAssetOverview?.pipeline()&&!S.sel.activityExpanded)||(state.kind==='team'&&S.sel?.type==='team-overview');
 if(auto&&state.d.enabled&&!readLocal(state.key)&&!subject.busy&&!subject.messages?.length&&(!S.sel||overview)&&
  !document.querySelector('dialog[open],#modalHost,#childModalHost'))enter(state,false);
 if(state.current())render();
}
function refresh(){
 const subject=targetFor('team')||targetFor('pipeline')||targetFor('employee');
 const state=sessions.get(subject);
 if(state?.current()&&!active?.open)void load(subject);
}
function trigger(subject){
 const c=contextFor(subject);if(!c)return '';
 let state=sessions.get(subject);
 if(state&&!state.current()){sessions.delete(subject);state=null;}
 if(!state)queueMicrotask(()=>{if(c.current()&&!sessions.has(subject))void load(subject,false);});
 if(!state?.current()||!state.count)return '';
 return `<button type="button" class="btn ghost ug-reminder" data-guide-open="${c.kind}" title="${esc(t('needs',{count:state.count}))}">${ICON('clipboard-check')}${esc(t(readLocal(c.key)?'continue':'start'))}</button>`;
}
function section(subject){
 const c=contextFor(subject);if(!c)return '';
 const state=sessions.get(subject);
 if(state?.info&&!state.list.length&&!state.d.enabled)return '';
 return `<div class="ug-section"><b>${esc(t('title'))}</b><button type="button" class="btn ghost" data-guide-open="${c.kind}" data-review>${esc(t('open'))}${ICON('chev')}</button></div>`;
}
function home(panel,composer){
 const subject=panel?.context?.source_pipeline_workspace?targetFor('pipeline'):(S.surface==='team-goals'?targetFor('team'):null)||panel;
 const c=sessions.get(subject);
 if(!c?.info||!c.current()||!c.d.enabled||!c.count)return '';
 const {title,description:notice}=c.d;
 const extra=`<button type="button" class="btn" data-guide-open="${c.kind}">${esc(t('needs',{count:c.count}))} · ${esc(t('continue'))}</button>`;
 return conversationNewEmpty({title,notice,actions:'',extra,composer});
}
document.addEventListener('click',e=>{
 const node=e.target.closest?.('[data-guide-open]');
 if(node)void load(targetFor(node.dataset.guideOpen),false,node.hasAttribute('data-review')?'review':'resume');
});
window.addEventListener('runteams:business-scope-will-change',()=>{active?.close();document.querySelectorAll('dialog.ug-dialog').forEach(el=>el.close());});
window.RunTeamsUsageGuide={load,refresh,home,trigger,section,preview,run,normalize,plan,remaining,summary,check,contents,previewState,openDialog,owner,app,fields,authored,type,t,button,x};
})();

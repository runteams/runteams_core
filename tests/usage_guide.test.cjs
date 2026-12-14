const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const context = {
 window: {addEventListener() {}}, document: {addEventListener() {}}, structuredClone,
 RunTeamsLocale: {t: key => key}, ICON: () => '', esc: s => String(s).replaceAll('<', '&lt;')
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/ui/usage-guide.js'), 'utf8'), context);
const guide = context.window.RunTeamsUsageGuide;
const fields = [
 {key:'brand', label:'Brand', type:'text', required:true},
 {key:'key', label:'Account', type:'secret', required:true}
];
const owner = id => ({id, name:id, groups:[{fields}], states:{}, connected:new Map(),
 application_requirements:[{key:'mail',label:'Gmail'}]});
const intro = {title:'Start',description:'Overview',questions:[]};
const step = {title:'Brand',description:'',questions:[{field:'brand',prompt:'Your brand'}]};
const info = {name:'Guide',legacy:[intro,step],owners:[owner('')]};

test('legacy intros are preserved without mutating the source, and missing requirements get a fallback', () => {
 const d = guide.normalize(info);
 assert.equal(d.title,'Start');
 assert.equal(d.steps.length,1);
 assert.equal(info.legacy.length,2);
 const plan = guide.plan(info,d);
 assert.equal(plan.length,3);
 assert.equal(plan[1].native,true);
 assert.equal(plan[2].application,'mail');
 assert.equal(guide.plan(info,{...d,enabled:false})[0].auto,true);
});

test('team fields and connections belong to the correct member, even with identical keys', () => {
 const team={owners:[owner('a'),owner('b')]};
 const d = {...guide.normalize(info),steps:['a','b'].map(member=>({...step,member}))};
 assert.equal(guide.check(team,d),'');
 const plan = guide.plan(team,d);
 team.owners[0].states.brand='configured';
 team.owners[1].connected.set('mail',{});
 const remaining=guide.remaining(plan,team);
 assert.equal(remaining.find(s=>s.application).member,'a');
 assert.equal(remaining.find(s=>!s.native&&s.questions.length).member,'b');
 assert.equal(guide.remaining(plan,team,true).length,6);
 assert.ok(guide.check(team,{...d,steps:[d.steps[0],d.steps[0]]}));
 assert.ok(guide.check(team,{...d,steps:[{...step,member:'removed'}]}));
});

test('the preview uses fictional state, protects native fields and escapes creator copy', () => {
 const d=guide.normalize(info);
 const full=guide.previewState(info,d,false);
 const partial=guide.previewState(info,d,true);
 assert.equal(full.list.length,3);
 assert.equal(partial.list.length,2);
 assert.equal(partial.info.owners[0].states.brand,'configured');
 assert.equal(info.owners[0].states.brand,undefined);
 assert.ok(guide.check(info,{...d,steps:[{...step,questions:[{field:'key',prompt:'Key'}]}]}));
 assert.doesNotMatch(guide.summary(info,[{...step,title:'<img onerror=bad()>'}]),/<img/);
});

function creatorControls(request){
 const ctx = {...context, S:{}, crypto:require('node:crypto').webcrypto,
  HTMLElement:class {}, customElements:{define(){}},
  RunTeamsHost:{employeeConfiguration:{scope:()=> 'device',request}},
  window:{addEventListener(){},RunTeamsUsageGuide:guide}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/ui/usage-guide-editor.js'),'utf8'),ctx);
 return ctx.window.RunTeamsGuideEditor;
}

test('the drawer switch changes only the enabled flag on the reviewed revision',async()=>{
 const calls=[];
 const editor=creatorControls(async(path,method,body,scope)=>{
  calls.push({path,method,body,scope});
  return {revision:'updated',guide:body.guide};
 });
 for(const kind of ['employee','pipeline']){
  const asset={...info,kind,entry:'main.json',revision:'original',guide:structuredClone(guide.normalize(info))};
  assert.match(editor.panel({info:asset}),/role="switch".*aria-checked="true"/);
  const off=await editor.toggle('source',asset);
  const {path,body,method,scope}=calls.at(-1);
  assert.equal(path,'/api/creator-source/drafts/source/guide');
  assert.equal(method,'POST');
  assert.equal(scope,'device');
  assert.equal(body.kind,kind);
  assert.equal(body.base_revision,'original');
  assert.deepEqual(body.guide,{...asset.guide,enabled:false});
  assert.equal(asset.guide.enabled,true);
  const paused={...asset,...off};
  const markup=editor.panel({info:paused});
  assert.match(markup,/aria-checked="false"/);
  assert.doesNotMatch(markup,/data-guide-action="(edit|preview)" disabled/);
  const on=await editor.toggle('source',paused);
  assert.equal(calls.at(-1).body.base_revision,'updated');
  assert.deepEqual(on.guide,asset.guide);
 }
});

test('no switch until load succeeds, and a rejected change leaves the original intact',async()=>{
 const editor=creatorControls(async()=>{throw Object.assign(Error('conflict'),{status:409});});
 assert.doesNotMatch(editor.panel({}),/role="switch"/);
 assert.match(editor.panel({error:'loadError'}),/data-guide-action="retry"/);
 const asset={...info,kind:'employee',guide:guide.normalize(info)};
 await assert.rejects(editor.toggle('source',asset),{status:409});
 assert.equal(asset.guide.enabled,true);
 assert.match(editor.panel({info:asset,busy:true}),/data-guide-action="toggle" disabled/);
});

test('only a new guide may be generated and committed on its original revision', async()=>{
 for(const kind of ['employee','pipeline']){
  const current={...info,legacy:[],kind,entry:'entry.json',revision:'r1'};
  const calls=[];
  const editor=creatorControls(async(path,method,body)=>{
   calls.push({path,method,body});
   if(path.endsWith('/guide-draft'))return {guide:{...guide.normalize(info),tasks:['Do this'],finish:'End'}};
   return {guide:body.guide,revision:'r2'};
  });
  const saved=await editor.generate('source',current,()=>true);
  assert.equal(calls.length,2);
  assert.equal(calls[0].body.revision,'r1');
  assert.equal(calls[1].body.base_revision,'r1');
  assert.equal(saved.guide.enabled,true);
  assert.equal(saved.guide.tasks.length,0);
  assert.equal(saved.guide.finish,'');
  await assert.rejects(editor.generate('source',{...current,...saved},()=>true));
  await assert.rejects(editor.generate('source',info,()=>true));
  assert.equal(calls.length,2);
  await assert.rejects(editor.generate('source',current,()=>false));
  assert.equal(calls.length,3);
  assert.ok(calls.at(-1).path.endsWith('/guide-draft'));
 }
});

test('an installed team opens its guide once with or without the default overview',async()=>{
 const settings={type:'source-pipeline',id:'settings'};
 const S={sel:settings};
 const saved=new Map(),dialogs=[];
 let board;
 const pipelines={taskWorkspace:()=>board,referenceKey:ref=>ref.id,pipelineIcon:()=>'',
  request:async()=>({asset:{configuration:{groups:[],usage_guide:{enabled:true,title:'Welcome',steps:[intro]}}},employees:[]})};
 const env={...context,S,render(){},RunTeamsSourcePipelines:pipelines,
  RunTeamsSourcePipelinePanels:{ownConfigurationEntry:()=>({})},
  RunTeamsEmployeeConfiguration:{guideTarget:()=>({})},
  RunTeamsHost:{session:{readOnly:()=>false,storageScope:()=>'device'},employeeConfiguration:{scope:()=>'account'}},
  localStorage:{getItem:key=>saved.get(key),setItem:(key,value)=>saved.set(key,value)},
  window:{addEventListener(){},RunTeamsSourcePipelines:pipelines,
   RunTeamsAssetOverview:{pipeline:()=>S.sel?.type==='source-pipeline'&&S.sel.id==='settings'}},
  document:{addEventListener(){},querySelector:()=>null,body:{append(){}},
   createElement:()=>({setAttribute(){},addEventListener(){},querySelector:()=>null,
    showModal(){this.open=true;dialogs.push(this);}})}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../web/ui/usage-guide.js'),'utf8'),env);
 const visit=async(id,sel)=>{
  S.sel=sel;
  board={reference:{id},data:{name:'Team',ui:{mode:'renter'}}};
  await env.window.RunTeamsUsageGuide.load(board,true);
 };
 await visit('one',{...settings,id:'work'});
 await visit('one',{...settings,activityExpanded:true});
 assert.equal(dialogs.length,0);
 await visit('one',settings);
 assert.equal(dialogs.length,1);
 assert.match(dialogs[0].innerHTML,/Welcome/);
 dialogs[0].open=false;
 await visit('one',null);
 assert.equal(dialogs.length,1);
 await visit('two',null);
 assert.equal(dialogs.length,2);
});

test('informational guides use reading actions without fields or setup prompts',()=>{
 for(const kind of ['employee','pipeline']){
  const data={kind,name:'Research',owners:[{id:'',name:'Research',groups:[]}]};
  const d={...guide.normalize(data),enabled:true,steps:[intro,{...intro,title:'Read the results'}]};
  const f=guide.previewState(data,d,false);
  assert.equal(f.list.length,2);
  for(const preview of [true,false]){
   const render=i=>guide.contents({...f,preview,walkthrough:preview,i});
   assert.match(render(-1),/usageGuide.open/);
   assert.match(render(0),/usageGuide.next/);
   assert.match(render(1),/usageGuide.finishStep/);
   assert.doesNotMatch(render(-1)+render(0)+render(1),/<input|usageGuide\.(start|later|done|connect|skip)/);
  }
 }
});

test('walkthrough skips blank fields and connections without bypassing real required checks', async()=>{
 const data={name:'Test',owners:[owner('')]};
 const d=guide.normalize(info);
 const render=preview=>{
  const flow=guide.previewState(data,d,false);
  const events={};
  flow.host={isConnected:true,addEventListener(key,handler){events[key]=handler;},
   querySelectorAll(){return [];},querySelector(){return null;},setAttribute(){},removeAttribute(){}};
  Object.assign(flow,{preview,walkthrough:true,context:{current:()=>true,keep(){}},onExit(){flow.exited=true;}});
  guide.run(flow);
  flow.next=()=>events.click({target:{closest:()=>({dataset:{ug:'next'}})}});
  return flow;
 };
 context.RunTeamsConfigurationFields={create:()=>({field:()=>'<input>',collect:()=>({})})};
 const trial=render(true);
 assert.doesNotMatch(trial.host.innerHTML,/usageGuide.later|usageGuide.skip/);
 trial.next();
 assert.doesNotMatch(trial.host.innerHTML,/usageGuide.later|usageGuide.skip/);
 trial.next();
 assert.equal(trial.list[trial.i].native,true);
 trial.next();
 assert.equal(trial.list[trial.i].application,'mail');
 assert.match(trial.host.innerHTML,/data-ug="next"/);
 trial.next();
 assert.equal(trial.exited,true);
 const live=render(false);
 live.next();
 assert.match(live.host.innerHTML,/usageGuide.later/);
 live.next();
 assert.equal(live.i,0);
 assert.match(live.host.innerHTML,/usageGuide.missing/);
});

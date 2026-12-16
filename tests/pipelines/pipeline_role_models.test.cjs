const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');

const settle = () => new Promise(resolve => setImmediate(resolve));
async function fixture(shared=false,team=null) {
  const positions = ['research','review','archive'].map(key => ({key, name:key, kind:key==='review'?'approval':'employee'}));
  if(shared)for(const row of positions)if(row.kind==='employee')row.employee_ref='same';
  const s = {reference:{source_id:'local'}, data:{source_revision:'v1', workflows:[],
    pipeline:{positions, states:[{key:'end',kind:'done'}]}}, boardPreferences:{hidden:['archive']}};
  const pickers = new Map(), reads = [], writes = [];
  const previous = {channel_id:1,model:'old',effort:'low'};
  const selected = {research:previous,archive:null};
  const body = {querySelector:()=>({focus(){}})}, footer = {}, panel = {focus(){}};
  const style = new Map(), attributes = new Map();
  const trigger = {getBoundingClientRect:()=>({bottom:68,right:970}),focus(){},
    setAttribute:(key,value)=>attributes.set(key,value)};
  const dialog = {isConnected:true,firstElementChild:{style:{setProperty:(k,v)=>style.set(k,v)}},
    addEventListener(key,handler){this[key]=handler;},contains:()=>false,
    querySelector:key=>({'.mb':body,'.mf':footer,'.pipeline-models':panel})[key]};
  const context = vm.createContext({
    S:{},window:{addEventListener(){}},document:{querySelector:selector=>selector==='.pipeline-models-trigger'?trigger:null},
    ResizeObserver:class {
      constructor(callback){this.callback=callback;}
      observe(){trigger.resize=this.callback;}
      disconnect(){delete trigger.resize;}
    },
    RunTeamsConfigurationFields:{bindCredentialEditor(){}},
    RunTeamsLocale:{t:key=>key,apply(){},errorText:String},
    RunTeamsModelChannels:{selectableChannels:()=>[]},
    RunTeamsSourcePipelines:{taskWorkspace:()=>s},
    RunTeamsHost:{pipeline:{positionRuntime:async (_,request)=>{
      const key=request.position_key;
      if ('selection' in request) {
        writes.push(request);
        if (s.reject===key) throw Error('conflict');
        selected[key]=request.selection;
      } else reads.push(key);
      return {source_revision:'v1',selection:selected[key],effective:selected[key]||previous,
        channels:[{id:2,models:[{value:'new::model',default_effort:'medium'}]}]};
    }}},
    openDialog:options=>{dialog.options=options;return dialog;},closeModal:()=>{dialog.isConnected=false;},
    _runtimeCselConfigs:pickers,runtimeCsel(id,options){pickers.set(id,options);return '';},
    esc:String,ICON:()=>'',
  });
  vm.runInContext(fs.readFileSync('web/ui/static-pages.js','utf8'),context);
  context.RunTeamsStaticPages=context.window.RunTeamsStaticPages;
  vm.runInContext(fs.readFileSync('web/ui/source-pipeline-panels.js','utf8'),context);
  context.window.RunTeamsSourcePipelinePanels.roleModels(team);
  const initial=body.innerHTML;
  await settle();
  const pick = (index='all')=>pickers.get('pipeline_role_model_'+index);
  const all = ()=>body.onchange({target:{id:'role_check_all',checked:true}});
  const save = async ()=>{footer.onclick({target:{closest:()=>true}});await settle();};
  return {s,dialog,body,footer,initial,trigger,style,attributes,reads,writes,previous,pick,all,save};
}

test('role model menu starts with the toolbar and shows model and effort skeletons while loading',async()=>{
  const {dialog,body,initial}=await fixture();
  assert.equal(dialog.options.title,undefined);
  assert.equal(dialog.options.titleKey,undefined);
  assert.match(dialog.options.attrs,/aria-label="员工模型"/);
  assert.match(initial,/pipeline-model-tools/);
  for(const name of ['sk-runtime-model','sk-runtime-effort']){
    assert.equal(initial.split(name).length-1,2);
    assert.ok(!body.innerHTML.includes(name));
  }
});

test('outside click discards unsaved edits and the footer only offers Save without a count',async()=>{
  const {dialog,pick,footer,writes,all}=await fixture();
  all();
  pick().onModel('2::new::model');
  assert.match(footer.innerHTML,/id="role_save"[^>]*>pipelineRuntime\.save<\/button>/);
  assert.doesNotMatch(footer.innerHTML,/role_cancel|disabled/);
  dialog.firstElementChild.onclick({target:dialog.firstElementChild});
  assert.equal(dialog.isConnected,false);
  assert.deepEqual(writes,[]);
});

test('role models include hidden employees, skip approval and status columns, and stage changes until save',async()=>{
  const {reads,writes,previous,pick,all,save,dialog}=await fixture();
  assert.deepEqual(reads,['research','archive']);
  all();
  pick().onModel('2::new::model');
  pick().onEffort('high');
  assert.equal(writes.length,0);
  await save();
  assert.deepEqual(writes.map(x=>x.position_key),reads);
  for (const change of writes) {
    assert.deepEqual({...change.selection},{channel_id:2,model:'new::model',effort:'high'});
    assert.equal(change.source_revision,'v1');
    assert.equal(change.expected_selection,change.position_key==='research'?previous:null);
  }
  assert.equal(dialog.isConnected,false);
});

test('reset clears only saved overrides and leaves default roles untouched',async()=>{
  const {all,body,save,writes}=await fixture();
  all();
  await body.onclick({target:{closest:()=>({id:'role_reset',dataset:{}})}});
  await save();
  assert.deepEqual(writes.map(x=>[x.position_key,x.selection]),[['research',null]]);
});

test('single edits do not write through a changed revision or on dismissal',async()=>{
  const {s,pick,save,writes,dialog,footer}=await fixture();
  pick(1).onModel('2::new::model');
  s.data.source_revision='v2';
  await save();
  assert.match(footer.innerHTML,/pipelineRuntime.changed/);
  dialog.keydown({key:'Escape',preventDefault(){},stopPropagation(){}});
  assert.equal(dialog.isConnected,false);
  assert.equal(writes.length,0);
});

test('a conflict leaves confirmed rows saved and re-reads the affected role before another edit',async()=>{
  const {s,all,dialog,pick,save,writes,body,reads,footer}=await fixture();
  s.reject='research';
  all();pick().onModel('2::new::model');
  await save();
  assert.equal(dialog.isConnected,true);
  assert.match(footer.innerHTML,/pipelineRuntime.unconfirmed/);
  assert.match(body.innerHTML,/conflict/);
  assert.equal(s.positionRuntimes.get('archive').data.effective.model,'new::model');
  await body.onclick({target:{closest:()=>({dataset:{retry:'0'}})}});
  assert.deepEqual(reads,['research','archive','research']);
  s.reject=null;pick(0).onModel('2::new::model');
  await save();
  assert.deepEqual(writes.map(x=>x.position_key),['research','archive','research']);
  assert.equal(dialog.isConnected,false);
});

test('role model panel follows the header button and releases its observer on outside dismissal',async()=>{
  const {trigger,style,attributes,dialog}=await fixture();
  assert.equal(attributes.get('aria-expanded'),'true');
  assert.equal(style.get('--button-bottom'),'68px');
  assert.equal(style.get('--button-right'),'970px');
  trigger.getBoundingClientRect=()=>({bottom:54,right:510});
  trigger.resize();
  assert.equal(style.get('--button-bottom'),'54px');
  assert.equal(style.get('--button-right'),'510px');
  dialog.firstElementChild.onclick({target:dialog.firstElementChild});
  assert.equal(dialog.isConnected,false);
  assert.equal(attributes.get('aria-expanded'),'false');
  assert.equal(trigger.resize,undefined);
});

test('multiple positions held by one employee share one picker, write and cached model',async()=>{
  const {s,reads,writes,pick,save}=await fixture(true);
  assert.deepEqual(reads,['research']);
  pick(0).onModel('2::new::model');
  await save();
  assert.equal(writes.length,1);
  assert.equal(s.positionRuntimes.get('archive').data.effective.model,'new::model');
});

test('team model changes use the team adapter for the lead and members without editing pipeline positions',async()=>{
  const loaded=[],saved=[];
  const team={
    columns:[{key:'lead',name:'Lead'},{key:'review',name:'Reviewer'}],
    active:()=>true,stale:()=>false,avatar:()=>'',hint:'New task conversations',
    async load(key){loaded.push(key);return {selection:null};},
    async save(key,original,choice){saved.push([key,original.selection,choice.model]);return {selection:choice};}
  };
  const {reads,writes,all,pick,save,footer,dialog}=await fixture(false,team);
  assert.deepEqual(loaded,['lead','review']);
  assert.match(footer.innerHTML,/New task conversations/);
  all();
  pick().onModel('2::new');
  assert.deepEqual(saved,[]);
  await save();
  assert.deepEqual(saved,[['lead',null,'new'],['review',null,'new']]);
  assert.equal(dialog.isConnected,false);
  assert.deepEqual([reads,writes],[[],[]]);
});

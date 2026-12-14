// Native task-panel save protocol: drafts, conflicts, and unknown receipts.
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('web/index.html','utf8');assert.ok(html.indexOf('/ui/configuration-fields.js?')<html.indexOf('/ui/source-pipeline-panels.js?'),'Credential event owner must load before task adapter');
const source=fs.readFileSync('web/ui/source-pipeline-panels.js','utf8');
const part=source.slice(source.indexOf('const taskConfigurationKey='),source.indexOf('function pipelineTaskSections('));
const store=new Map(),calls=[],timers=new Map();let reply,fail,showing=true;
const s={storageScope:'device',reference:{source_id:'fixture'}},selection={id:'work',workflow:{id:1,snapshot_json:{pipeline_visit:1}},taskConfiguration:{editable:true,revision:'a'.repeat(64),values:{backend_url:'https://example.test'},fields:[{key:'app_id',type:'text'},{key:'backend_url',type:'text',visible_to:['build']}]}};
const input={dataset:{key:'app_id'},value:'app-a'};
const form={querySelector:()=>null,querySelectorAll:selector=>selector==='[data-key]'?[input]:[]};
const c={console,structuredClone,requestAnimationFrame:()=>{},ICON:()=>'',csel:()=>'',S:{sel:selection},current:()=>showing?s:null,owned:x=>showing&&x===s,render:()=>{},workText:(_k,f)=>f,
 setTimeout:fn=>{const id=Symbol();timers.set(id,fn);return id;},clearTimeout:id=>timers.delete(id),
 document:{addEventListener(){},getElementById:()=>form},addEventListener(){},readCoreTaskParameters:()=>({app_id:'app-a'}),crypto:{randomUUID:()=>String(calls.length+1)},
 RunTeamsWorkState:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
 host:()=>({sameScope:x=>x===s,request:async(action,data)=>{calls.push({action,data:structuredClone(data)});if(typeof reply==='function')return reply(data);if(fail)throw fail;return reply;}})};
c.window=c;vm.createContext(c);
for(const name of ['configuration-form','configuration-fields'])vm.runInContext(fs.readFileSync('web/ui/'+name+'.js','utf8'),c);
const tasks=fs.readFileSync('web/modules/tasks.js','utf8');vm.runInContext(tasks.slice(tasks.indexOf('function requiredTaskInputMark('),tasks.indexOf('function workflowDetailState(')),c);
// The task adapter reads the same frozen feedback/visit state as the full panel.
vm.runInContext(source.slice(source.indexOf('const flowKey='),source.indexOf('async function flow(')),c);
vm.runInContext(part,c);
const grouping=c.taskConfigurationGroups([{key:'a',label:'A',type:'text'},{key:'b',label:'B',type:'text',group:'Pinned title'},{key:'c',label:'C',type:'number'}],{parameters:[{key:'a',type:'text',source:'user',display:'setup',group:'User defined service'},{key:'b',type:'text',source:'user',display:'setup',group:'New title'},{key:'c',type:'text',source:'user',display:'setup',group:'Wrong type'}]});
assert.deepEqual(JSON.parse(JSON.stringify(grouping.map(g=>g.label))),['User defined service','Pinned title','C']);
assert.equal(grouping.flatMap(g=>g.fields).length,3,'Grouping must not add fields from the current pipeline');
c.workLabel=(_key,fallback)=>fallback;
c.esc=String;
c.detailDrawerActions=()=> '';
c.RunTeamsWorkRecords={taskSection:(_selection,key,title,body,open)=>`<section data-section="${key}" data-open="${open}"><h3>${title}</h3>${body}</section>`};
Object.assign(selection.taskConfiguration.fields[0],{label:'Application ID',required:true,note:'Use the published app identifier.'});
const visibleTaskConfiguration=c.taskConfigurationMarkup(selection,{key:'build',kind:'employee'},false);
assert.match(visibleTaskConfiguration,/<section data-section="configuration-field-app_id" data-open="false"><h3><span>Application ID <span data-app-i18n="pipelineWork.feedbackRequiredMark">（必填）/);
assert.match(visibleTaskConfiguration,/<label class="sr-only" id="source_task_configuration_app_id-label" for="source_task_configuration_app_id">Application ID/);
assert.match(visibleTaskConfiguration,/Use the published app identifier\./);
assert.match(visibleTaskConfiguration,/<\/section><section data-section="configuration-field-backend_url"/);
assert.doesNotMatch(visibleTaskConfiguration,/任务配置|补充配置/);
selection.taskConfiguration.fields[1].group='Service';
const groupedTaskConfiguration=c.taskConfigurationMarkup(selection,{key:'build',kind:'employee'},true);
assert.match(groupedTaskConfiguration,/<\/section><section data-section="configuration-group-Service" data-open="true"><h3>Service<\/h3>/);
delete selection.taskConfiguration.fields[1].group;
(async()=>{
 c.taskConfigurationDraft(form);assert.equal(JSON.parse([...store.values()][0]).draft.app_id,'app-a');
 assert.equal(timers.size,0,'Typing keeps a draft until the change is committed');
 c.taskConfigurationDraft(form,true);
 c.taskConfigurationDraft(form,true);
 assert.equal(timers.size,1,'A second change coalesces with the scheduled save');
 const [timer,save]=[...timers][0];timers.delete(timer);c.S.sel=null;showing=false;
 fail=Error('network lost');await save();assert.deepEqual(calls.slice(-2).map(call=>call.data.action),['save','receipt'],'A lost reply is looked up at once');const op=calls.at(-1).data.operation_id;
 c.S.sel=selection;showing=true;
 assert.equal(calls.at(-1).data.values.backend_url,'https://example.test','Hidden fields retain their saved values');
 fail=null;reply={status:'unknown'};await c.saveTaskConfiguration();assert.equal(calls.at(-1).data.action,'receipt');assert.equal(calls.at(-1).data.operation_id,op);
 reply={status:'committed',configuration:{...selection.taskConfiguration,revision:'b'.repeat(64),values:calls[0].data.values}};await c.saveTaskConfiguration();assert.equal(calls.at(-1).data.action,'save');assert.equal(calls.at(-1).data.operation_id,op);assert.equal(selection.taskConfiguration.values.app_id,'app-a');
 assert.equal(store.size,0,'A committed configuration releases its recovery slot');
 const key='runteams.pipeline-flow:device:'+JSON.stringify(s.reference)+':1:configuration';
 input.value='changed';
 const stale=Object.assign(Error('stale'),{confirmedReply:true,code:'task_configuration_conflict'});
 const latest={...selection.taskConfiguration,revision:'c'.repeat(64),
   values:{app_id:'other-editor',backend_url:'https://updated.example.test'}};
 c.taskConfigurationDraft(form);
 reply=data=>{if(data.action==='save')throw stale;return {configuration:latest};};
 const beforeConflict=calls.length;
 assert.equal(await c.saveTaskConfiguration(),true,'The caller must allow review before continuing');
 assert.deepEqual(calls.slice(beforeConflict).map(call=>call.data.action),['save','read']);
 assert.equal(selection.taskConfiguration.values.app_id,'other-editor');
 assert.equal(s.taskConfigurationStates[1].draft.app_id,'changed');
 assert.equal(s.taskConfigurationStates[1].draft.backend_url,'https://updated.example.test');
 assert.equal(s.taskConfigurationStates[1].pending,null);
 const updatedMarkup=c.taskConfigurationMarkup(selection,{kind:'employee',key:'build'},true);
 assert.match(updatedMarkup,/配置已更新，请检查后继续/);
 assert.match(updatedMarkup,/最新保存值/);
 assert.ok(!('notice' in JSON.parse(store.get(key))),'The review hint stays in this drawer only');
 assert.doesNotMatch(updatedMarkup,/重新读取配置|reloadTaskConfiguration/);
 const countAfterRefresh=calls.length;
 c.taskConfigurationDraft(form,true);
 assert.equal(timers.size,0,'An overlapping change needs explicit confirmation');
 assert.equal(calls.length,countAfterRefresh,'Refresh never rewrites the newer saved value');
 reply=data=>({status:'committed',configuration:{...latest,revision:'d'.repeat(64),values:data.values}});
 await c.saveTaskConfiguration();
 assert.equal(calls.at(-1).data.expected_revision,latest.revision);
 assert.equal(selection.taskConfiguration.values.app_id,'changed');
 assert.equal(store.size,0);

 input.value='second-edit';
 c.taskConfigurationDraft(form);
 reply=data=>{if(data.action==='save')throw stale;throw Error('offline');};
 assert.equal(await c.saveTaskConfiguration(),true);
 assert.equal(s.taskConfigurationStates[1].draft.app_id,'second-edit');
 assert.equal(s.taskConfigurationStates[1].needsRefresh,true);
 const beforeRetry=calls.length;
 reply={configuration:{...latest,revision:'e'.repeat(64),values:{app_id:'other-editor-again'}}};
 assert.equal(await c.saveTaskConfiguration(),true);
 assert.deepEqual(calls.slice(beforeRetry).map(call=>call.data.action),['read']);
 assert.equal(selection.taskConfiguration.values.app_id,'other-editor-again');
 assert.equal(s.taskConfigurationStates[1].draft.app_id,'second-edit');

 delete s.taskConfigurationStates[1];
 store.set(key,'damaged-json');
 assert.match(c.taskConfigurationMarkup(selection,{kind:'employee',key:'build'},true),/other-editor-again/);
 assert.equal(store.has(key),false);
 // Credential saves use their own endpoint and never join durable drafts or pending requests.
 const credentialOwner={s,selection,w:selection.workflow,c:selection.taskConfiguration,state:s.taskConfigurationStates[1]};
 reply={configuration:{...selection.taskConfiguration,revision:'d'.repeat(64),credential_fields:{APP_RC_SECRET_KEY:{state:'configured',selected:true}}}};
 await c.saveTaskCredential(credentialOwner,'APP_RC_SECRET_KEY','test-secret-not-for-storage',{});
 assert.equal(calls.at(-1).data.action,'credential');
 assert.equal(calls.at(-1).data.field,'APP_RC_SECRET_KEY');
 assert.equal(selection.taskConfiguration.revision,'d'.repeat(64));
 assert.ok(!JSON.stringify([...store.values()]).includes('test-secret-not-for-storage'));
 assert.ok(!JSON.stringify(s.taskConfigurationStates).includes('test-secret-not-for-storage'));
 const count=calls.length;credentialOwner.state.draft={app_id:'changed-project'};
 await c.saveTaskCredential(credentialOwner,'APP_RC_SECRET_KEY','blocked-secret',{});
 assert.equal(calls.length,count,'Unsaved project edits must be saved before credential binding');
 credentialOwner.state.draft=null;
 console.log('Task configuration draft / uncertain save / same-operation retry / conflict / automatic refresh passed.');
})().catch(error=>{console.error(error);process.exitCode=1;});

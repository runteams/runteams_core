const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const test=require('node:test');
const source=fs.readFileSync('web/ui/source-pipelines.js','utf8');
const recovery=source.slice(source.indexOf(' const recoveryBlocked='),source.indexOf(' function taskWorkspace('));
function fixture(){
 const columns=['employee','approval','done','dropped','pool'].map(kind=>({key:kind,kind,name:kind,tone:'gray'}));
 const state={reference:{},data:{ui:{mode:'installed'},runtime:{status:'running'},workflows:[]}};
 const context=vm.createContext({S:{sel:null},current:()=>state,captureComposer(){},
  RunTeamsSourcePipelinePanels:{columns:()=>columns,columnAvatar:()=>'',flowPhase:()=>''},
  boardWorkflows:()=>state.data.workflows,esc:String,ICON:kind=>`<svg data-icon="${kind}"></svg>`,coreWorkflowCard:()=>'<article class="card"></article>',
  composeCard:(_s,c)=>`<section data-compose="${c.key}"></section>`,queuedComposeCard:()=>''});
 vm.runInContext(recovery+source.slice(source.indexOf(' function boardStatusRows('),source.indexOf(' function boardWorkflows('))+
  source.slice(source.indexOf(' function board(){'),source.indexOf(' function workspace(){')),context);
 return {context,state,columns};
}
test('board columns omit the creation button and still render an opened inline draft',()=>{
 const {context,state}=fixture();const html=context.board();
 assert.doesNotMatch(html,/core-add-task|pipelineBoard\.newTask/);
 assert.equal((html.match(/column-status core-state-column/g)||[]).length,3);
 state.composer={position:'employee'};
 assert.match(context.board(),/data-node-id="employee"><section data-compose="employee"/);
});

test('the compact role status appears only in columns without a task, draft or recovery action',()=>{
 const {context,state}=fixture();
 const count=()=>[...context.board().matchAll(/class="source-pipeline-column-empty"/g)].length;
 assert.equal(count(),2);
 assert.match(context.board(),/<p class="source-pipeline-column-empty" data-app-i18n="pipelineBoard\.emptyRole">暂无任务<\/p>/);
 state.data.workflows=[{cursor_key:'approval'}];
 assert.equal(count(),1);
 state.pending={start_column_key:'employee'};
 assert.equal(count(),0);
 delete state.pending;
 state.composer={position:'employee'};
 assert.equal(count(),0);
});
test('hidden columns keep the group action without a board-wide empty message',()=>{
 const {context,state,columns}=fixture();
 state.data.workflows=[{cursor_key:'employee'}];
 context.RunTeamsSourcePipelinePanels.columns=(_state,all)=>all?columns:[];
 const html=context.board();
 assert.match(html,/source-pipeline-group-tools/);
 assert.match(html,/pipelineEditor\.editGroup/);
 assert.doesNotMatch(html,/source-pipeline-empty|pipelineBoard\.emptyHiddenTasks/);
});
test('pending state admission keeps one recovery action on the original column while paused',()=>{
 const {context,state}=fixture();state.data.runtime.status='paused';
 assert.doesNotMatch(context.board(),/core-add-task/);
 state.pending={start_column_key:'done'};const html=context.board();
 assert.equal((html.match(/core-add-task/g)||[]).length,1);
 assert.match(html,/data-position="done" onclick="RunTeamsSourcePipelines\.compose\(this\.dataset\.position\)"><svg data-icon="check"><\/svg><span data-app-i18n="pipelineBoard\.unsentTask"/);
});

test('column menu opens the original inline draft only while creation is available',async()=>{
 const panels=fs.readFileSync('web/ui/source-pipeline-panels.js','utf8');
 const column={key:'done',kind:'done'};
 const state={data:{ui:{mode:'installed'},runtime:{status:'running'}}};
 let menu,detail=false;
 const created=[];
 const context=vm.createContext({
  S:{},current:()=>state,owned:s=>s===state,columns:()=>[column],
  RunTeamsSourcePipelines:{compose:key=>created.push(key)},
  document:{getElementById:()=>null},COLUMN_COLOR_OPTIONS:[],
  openMenu:(_anchor,items)=>{menu=items;},
 });
 vm.runInContext(panels.slice(panels.indexOf('async function columnMenu('),panels.indexOf('async function removePosition(')),context);
 const event={preventDefault(){},stopPropagation(){},currentTarget:{closest:()=>detail}};
 const creation=()=>menu.find(item=>item.labelKey==='pipelineBoard.newTask');
 await context.columnMenu(event,'done');creation().fn();
 assert.deepEqual(created,['done']);
 state.pending={};creation().fn();
 assert.deepEqual(created,['done']);
 await context.columnMenu(event,'done');assert.equal(creation(),undefined);
 delete state.pending;
 state.data.runtime.status='paused';
 await context.columnMenu(event,'done');assert.equal(creation(),undefined);
 state.data.runtime.status='running';detail=true;
 await context.columnMenu(event,'done');assert.equal(creation(),undefined);
});

test('the board opens before local action recovery and only sends writes after recovery succeeds', async () => {
 const reference={source_id:'fixture',pipeline_source:'pipelines/main.json'};
 const data={reference,name:'Review team',runtime:{status:'running'},workflows:[{id:12,title:'Existing task'}]};
 let rejectRecovery;
 const unavailable=new Promise((resolve,reject)=>{rejectRecovery=reject;});
 const requests=[];
 const context={
  S:{},_workspaceBusinessGeneration:0,workspaceAccountCacheToken:()=> 'account',workspaceDeviceStorageScope:()=> 'library',
  location:{search:'',hash:''},URLSearchParams,workspaceCaptureCurrent(){},captureConversationPanelDraft(){},
  saveRailLayout(){},cancelPageTransition(){},resetDetailWorkspace(){},render(){},setAppUrl:async()=>{},
  RunTeamsHost:{pipeline:{referenceFields:()=>['source_id','pipeline_source'],readCreationMode(){}}},
  RunTeamsWorkState:{ready:false,connect:()=>unavailable,getItem:()=>null},
  defaultChatConfig:()=>({}),document:{addEventListener(){}},setInterval(){},addEventListener(){},
  api:async(path)=>{
   const action=path.split('/').at(-1);requests.push(action);
   if(action==='conversation')throw Error('Mock only the startup receipt');
   return {};
  },
 };
 context.window=context;
 vm.runInNewContext(source,context);
 const board=context.RunTeamsSourcePipelines;
 const opening=board.openRoute({pageId:'1a234567'},{
  catalog:[{page_id:'1a234567',reference,name:data.name}],workspace:data,
 });
 await new Promise(setImmediate);
 assert.equal(board.current().data,data);
 assert.equal(board.current().recovering,true);
 assert.deepEqual(requests,[]);
 await assert.rejects(board.request('dispatch',{reference}),/操作记录/);
 await board.request('work',{reference,workflow_id:12});
 rejectRecovery(Error('Store unavailable'));
 await opening;
 assert.equal(board.current().data,data);
 assert.equal(board.current().errorKey,'pipelineBoard.recoveryReadFailed');
 await assert.rejects(board.request('control',{reference}),/操作记录/);
 context.RunTeamsWorkState.connect=async()=>{};
 await board.retryRecovery();
 assert.equal(board.current().errorKey,undefined);
 await board.request('control',{reference});
 assert.deepEqual(requests,['work','conversation','control']);
});

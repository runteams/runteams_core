const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../web/ui/employee-directory.js'), 'utf8');
const workStatus = fs.readFileSync(path.join(__dirname, '../web/ui/work-status.js'), 'utf8');

test('global and employee searches keep their results during IME selection and cancellation', () => {
 const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
 const functions = ['bindSearchInput', 'searchKeyComposing', 'railSearchInput', 'botListSearchInput', 'botListSearchKeydown'];
 let searches = 0;
 const context = {S: {railQuery: ''}, _botListQuery: '', document: {querySelector: () => null},
  searchRailDocuments: () => searches++, refreshBotList: () => searches++};
 for (const name of functions) {
  const start = html.indexOf('function ' + name + '(');
  assert.notEqual(start, -1);
  vm.runInNewContext(html.slice(start, html.indexOf('\n}', start) + 2), context);
 }
 for (const update of [context.railSearchInput, context.botListSearchInput]) {
  searches = 0;
  const input = Object.assign(new EventTarget(), {value: '', dataset: {}});
  context.bindSearchInput(input, update);
  context.bindSearchInput(input, update);
  input.dispatchEvent(new Event('compositionstart'));
  input.value = "ni'hao";
  input.dispatchEvent(new Event('input'));
  assert.equal(context.searchKeyComposing({target: input}), true);
  context.botListSearchKeydown({key: 'Escape', target: input});
  assert.equal(searches, 0);
  input.value = '你好';
  input.dispatchEvent(new Event('compositionend'));
  input.dispatchEvent(new Event('input'));
  assert.equal(searches, 1);
  input.dispatchEvent(new Event('compositionstart'));
  input.value += 'zai';
  input.dispatchEvent(new Event('input'));
  input.value = '你好';
  input.dispatchEvent(new Event('compositionend'));
  assert.equal(searches, 1);
  assert.equal(context.searchKeyComposing({keyCode: 229, target: input}), true);
  input.value = '';
  input.dispatchEvent(new Event('input'));
  assert.equal(searches, 2);
 }
});

for (const organization of [false, true]) {
 test(`background employee refresh is scoped and throttled (${organization ? 'organization' : 'personal'})`, async () => {
  let now = 0, scope = 'first', fullReads = 0, localReads = 0, unavailable = false;
  const context = {
   Date: {now: () => now}, S: {booting: true}, _workspaceBusinessGeneration: 1,
   workspaceAccountCacheToken: () => scope, refreshBotList() {}, deviceChatRemember() {}, addEventListener() {},
   RunTeamsHost: {session: {workspace: () => organization, actor: () => scope}},
   api: async url => {
    const local = url.includes('?view=');
    if (local) localReads++;
    else fullReads++;
    return {schema: 'runteams.employee-directory/v1', items: [], activity: {chats: [], workflows: []},
     errors: !local && unavailable ? {assets: {error: 'offline'}} : {}};
   },
  };
  context.window = context;
  vm.runInNewContext(source, context);
  const {refresh} = context.RunTeamsEmployeeDirectory;
  const poll = async () => {
   await refresh({readPriority: 'background'});
   await new Promise(setImmediate);
  };

  await poll();
  now = 60_000;
  await poll();
  assert.equal(fullReads, 1);
  assert.equal(localReads, organization ? 0 : 2);

  await refresh();
  assert.equal(fullReads, 2, 'explicit refresh bypasses the background interval');
  now += 300_000;
  unavailable = true;
  await poll();
  assert.equal(fullReads, 3);
  now += 59_000;
  await poll();
  assert.equal(fullReads, 3);
  now += 1000;
  unavailable = false;
  await poll();
  assert.equal(fullReads, 4, 'failed cloud reads retry after one minute');

  scope = 'second';
  await poll();
  assert.equal(fullReads, 5, 'another account or workspace gets its own initial read');
 });
}

test('employee link waits for the existing cloud directory read', async () => {
 let releaseCloud, fullReads = 0;
 const reference = (id, workspace_id = 'example-workspace') => ({
  schema: 'runteams.business-reference/v1', deployment_id: 'https://example.invalid/auth/v1',
  workspace_id, data_epoch: 'example-epoch', resource: 'employees', id,
 });
 const employee = {key: 'employee:51', record: {name: 'Target employee'}, asset: {id: 51, reference: reference(51)}, open: {employee_id: 51}};
 const local = {key: 'work:51', record: {name: 'Different employee'}, work: {id: 51}, open: {employee_id: 51}};
 const receipt = (items, errors = {}) => ({
  schema: 'runteams.employee-directory/v1', items, errors, activity: {chats: [], workflows: []},
 });
 const context = {
  S: {booting: true}, _workspaceBusinessGeneration: 1, workspaceAccountCacheToken: () => 'actor',
  deviceChatRemember() {}, addEventListener() {}, refreshBotList() {},
  RunTeamsHost: {assets: {remember() {}}, session: {workspace: () => false, actor: () => 'actor', ready: () => true}},
  api: async url => {
   if (url.includes('?view=')) return receipt([]);
   fullReads++;
   return new Promise(resolve => { releaseCloud = resolve; });
  },
 };
 context.window = context;
 vm.runInNewContext(source, context);
 const directory = context.RunTeamsEmployeeDirectory;

 await directory.refresh({localFirst: true});
 let resolved = false;
 const route = directory.resolveAsset(reference(51)).then(entry => { resolved = true; return entry; });
 await new Promise(setImmediate);
 assert.equal(resolved, false);
 assert.equal(fullReads, 1);
 releaseCloud(receipt([local, employee]));
 assert.equal(await route, employee);
 assert.equal(await directory.resolveAsset(reference(51)), employee);
 assert.equal(fullReads, 1);

 const unavailable = directory.resolveAsset(reference(52));
 releaseCloud(receipt([employee], {assets: {error: 'offline'}}));
 await assert.rejects(unavailable, /offline/);
 const retry = directory.resolveAsset(reference(51, 'different-workspace'));
 releaseCloud(receipt([employee]));
 assert.equal(await retry, null);

 const previousAccount = directory.resolveAsset(reference(52));
 context._workspaceBusinessGeneration++;
 directory.reset();
 releaseCloud(receipt([{...employee, asset: {id: 52, reference: reference(52)}}]));
 assert.equal(await previousAccount, null);
 assert.equal(directory.current().length, 0);
});

test('installation labels require a directory that includes downloads for this account', async () => {
 let account = 'first', errors = {downloads: {error: 'offline'}};
 const context = {
  S: {booting: true, localLibrary: {library_id: 'library'}}, _workspaceBusinessGeneration: 1,
  workspaceAccountCacheToken: () => account, deviceChatRemember() {}, addEventListener() {},
  RunTeamsHost: {session: {workspace: () => false}},
  api: async () => ({schema: 'runteams.employee-directory/v1', items: [], activity: {chats: [], workflows: []}, errors}),
 };
 context.window = context;
 vm.runInNewContext(source, context);
 const directory = context.RunTeamsEmployeeDirectory;
 assert.equal(directory.downloadsReady(), false);
 await directory.refresh();
 assert.equal(directory.downloadsReady(), false);
 errors = {};
 await directory.refresh();
 assert.equal(directory.downloadsReady(), true, 'a confirmed empty directory counts');
 account = 'second';
 assert.equal(directory.downloadsReady(), false);
});

test('employee sidebar waits for a confirmed directory outcome', () => {
 const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
 const render = html.slice(html.indexOf('function botListReadState('), html.indexOf('function botListMarkup()'));
 const startup = html.slice(html.indexOf('function botListStartupError()'), html.indexOf('async function retryBotList()'));
 let reading = false;
 const context = {
  S: {coreTeamLoaded: false, coreTeamError: ''},
  RunTeamsEmployeeDirectory: {current: () => [], pinnedKeys: () => [], isLoading: () => reading},
  RunTeamsHost: {}, botListVisibleEmployees: () => [], botListEmployeeRows: () => '',
  botListSearchQuery: () => '',
  RunTeamsEmptyStates: {markup: () => 'empty'},
  RunTeamsLoadFailure: {sectionPlaceholder: () => 'placeholder'},
 };
 vm.runInNewContext(startup + render, context);
 assert.equal(context.botListReadState(false).loading, true);
 assert.equal(context.botListRowsMarkup(), 'placeholder');
 reading = true;
 assert.equal(context.botListReadState(false).loading, true);
 assert.equal(context.botListRowsMarkup(), 'placeholder');
 reading = false;
 context.S.coreTeamError = 'offline';
 assert.equal(context.botListReadState(false).loading, false);
 assert.equal(context.botListReadState(false).titleKey, 'shell.employeesFailed');
 assert.equal(context.botListRowsMarkup(), '');
 context.S.coreTeamError = '';
 context.S.workspaceStartup = {pending: true, errorStage: 'account', error: 'session unavailable'};
 assert.equal(context.botListReadState(false).title, '无法读取员工列表');
 assert.equal(context.botListRowsMarkup(), '');
 context.S.workspaceStartup = null;
 context.S.coreTeamLoaded = true;
 assert.equal(context.botListReadState(false).title, '');
 assert.equal(context.botListRowsMarkup(), 'empty');
 reading = true;
 assert.equal(context.botListRowsMarkup(), 'empty', 'a refresh after the first read keeps the confirmed list');
});

test('first personal roster includes cloud employees before painting or revalidating', async () => {
 const asset = {key:'cloud', record:{name:'Cloud'}, asset:{}, open:{}};
 const local = {key:'local', record:{name:'Local'}, open:{}};
 for (const checked of [true, false]) {
  const paths = [];
  const context = {S:{booting:true}, _workspaceBusinessGeneration:1, workspaceAccountCacheToken:()=>'account',
   RunTeamsHost:{session:{workspace:()=>false,actor:()=>'account'}}, deviceChatRemember(){}, addEventListener(){},
   api:async url=>{
    paths.push(url);
    const startup = url.endsWith('?view=startup');
    return {schema:'runteams.employee-directory/v1', items:startup?[local,asset]:[local], catalog_refresh_in_ms:checked?10000:null,
     activity:{chats:[],workflows:[]}, errors:startup?{}:{assets:{error:'offline'}}};
   }};
  context.window=context;
  vm.runInNewContext(source,context);
  await context.RunTeamsEmployeeDirectory.refresh({localFirst:true});
  await new Promise(setImmediate);
  assert.equal(paths[0],'/api/employee-directory?view=startup');
  assert.equal(paths.length,checked?1:2);
  assert.deepEqual(Array.from(context.RunTeamsEmployeeDirectory.current(),row=>row.key),['local','cloud']);
  if (!checked) assert.equal(context.S.coreTeamError,'offline');
 }
});

test('employee home overlaps the saved read but opens the conversation selected by the live directory', async () => {
 const page = '/employees/3example', ref = {schema:'runteams.business-reference/v1', resource:'employees',
  id:51, deployment_id:'example', workspace_id:'one', data_epoch:'epoch'};
 for (const scenario of ['match','new conversation','wrong owner','account changed']) {
  let releaseDirectory, actor='one', opened;
  const calls=[], selected=scenario==='new conversation'?53:52;
  const entry={key:'worker',page_id:'3example',reference:ref,record:{name:'Employee'},work:{id:51},open:{employee_id:51}};
  const host={S:{booting:true,workspaceWindows:[{key:'chat:52',route:page,employeeReference:ref}]},
   _workspaceBusinessGeneration:1, workspaceAccountCacheToken:()=>actor,
   RunTeamsHost:{session:{workspace:()=>false,actor:()=>actor}},
   api:()=>new Promise(resolve=>{releaseDirectory=resolve;}),
   readConversationSession:async id=>{
    calls.push(String(id));return {id:Number(id),kind:'general',subject_type:'employee',storage_scope:'device',
     context:{employee_reference:ref},owner_path:scenario==='wrong owner'&&calls.length===1?'/employees/other':page};
   },
   workspaceBeginEmployeeOpen:()=>({employeeOpen:{},token:1}),_detailOpenSequence:0,
   openBotConversation:async (_,options)=>{
    if(scenario==='account changed')actor='two';
    opened=await options.savedHome.readSession(selected,entry);
   },
   deviceChatRemember(){}, addEventListener(){},
  };
  host.window=host;vm.runInNewContext(source,host);
  const work=host.RunTeamsEmployeeDirectory.openPage('3example',()=>true);
  assert.deepEqual(calls,['52']);assert.equal(opened,undefined);
  releaseDirectory({schema:'runteams.employee-directory/v1',items:[entry],errors:{},activity:{chats:[],workflows:[]},catalog_refresh_in_ms:300000});
  await work;
  if(scenario==='account changed'){assert.equal(opened,undefined);}
  else {assert.equal(opened.id,selected);assert.equal(opened.owner_path,page);}
  assert.deepEqual(calls,scenario==='new conversation'?['52','53']:scenario==='wrong owner'?['52','52']:['52']);
 }
});

test('a shared employee can be busy without showing that assignment under another team', async () => {
 const ref={schema:'runteams.local-employee-reference/1',storage_kind:'local',library_id:'local',source_id:'employee-project',employee_source:'employees/translator.json'};
 const employee={key:'employee-a',record:{name:'Translator'},open:{},source:{reference:ref,id:'employee-project',path:'employees/translator.json'}};
 const team={source_id:'first-project',pipeline_source:'pipelines/localization.json'};
 const workflow={id:42,employee_reference:ref,state:'running',task_title:'Review translated labels',pipeline_reference:team};
 const activity={chats:[],workflows:[workflow],pipeline_chats:[]};
 const state={booting:true,localLibrary:{library_id:'local'}};
 const context={S:state,_workspaceBusinessGeneration:1,workspaceAccountCacheToken:()=>'local',
  RunTeamsHost:{session:{workspace:()=>false}},deviceChatRemember(){},addEventListener(){},
  api:async()=>({schema:'runteams.employee-directory/v1',items:[employee],activity,errors:{}})};
 context.window=context;
 vm.runInNewContext(workStatus,context);
 vm.runInNewContext(source,context);
 const directory=context.RunTeamsEmployeeDirectory;
 await directory.refresh();
 const first=directory.groupKey(team),second=directory.groupKey({...team,source_id:'another-project'});
 const [assignment]=directory.groupStatuses(first,[]);
 assert.equal(assignment.taskTitle,workflow.task_title);
 assert.equal(directory.groupStatuses(second,[assignment]).length,0);

 const panel={id:41,kind:'employee_design',context:{creator_local_source_id:employee.source.id,creator_employee_source:employee.source.path}};
 activity.chats=[{...panel,awaiting_reply:true,last_message_id:88,title:'Translator',task_title:'Check the navigation copy'}];
 assert.equal(directory.status(employee).taskTitle,'Check the navigation copy');
 assert.deepEqual(Array.from(directory.statuses(employee),item=>item.kind),['talking','working']);
 state.conversationPanel={...panel,busy:true,messages:[{streaming:true,trace:{runtimeStatus:{phase:'thinking'},requests:[{status:'pending'}]}}]};
 assert.deepEqual(Array.from(directory.statuses(employee),item=>item.kind),['waiting','working']);
 activity.workflows.push({...workflow,id:43,state:'failed'}, {...workflow,id:44,state:'interrupted'},
  {...workflow,id:45,state:'needs_human',task_indicator_state:'blocked'}, {...workflow,id:46,state:'completed'},
  {...workflow,id:47,state:'blocked',task_indicator_state:'attention'});
 const tasks=directory.statuses(employee).filter(item=>'workflowId' in item);
 assert.deepEqual(Array.from(tasks,item=>item.state),['running','blocked','blocked','blocked','attention']);
 assert.equal(tasks[2].textKey,'pipelineBoard.taskStatus.blocked');
 assert.equal(directory.status(employee).state,'attention');
 activity.workflows=[];
 state.conversationPanel={...panel,messages:[{id:89,role:'bot',text:'Done'}]};
 assert.equal(directory.status(employee).kind,'idle');
 assert.equal(directory.groupStatuses(first,[directory.status(employee)]).length,0);
});

test('reply indicators appear beside the name while the previous description stays visible', () => {
 const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
 const start = html.indexOf('function botListActivityCopy(');
 let recent = 'Previous reply';
 const context = {
  esc: String,
  ICON: glyph => `<svg data-glyph="${glyph}"/>`,
  RunTeamsLocale: {t: (_key,_vars,fallback) => fallback},
  RunTeamsEmployeeDirectory: {recentText: () => recent},
  RunTeamsChatActivity: {runningMarkup: () => '<spinner/>', waitingMarkup: () => '<question/>'},
 };
 context.window=context;
 vm.runInNewContext(workStatus,context);
 vm.runInNewContext(html.slice(start, html.indexOf('function botListDeskRow(', start)), context);
 const render = kind => context.botListRowCopy('<b>Employee</b>',context.botListActivityCopy(kind ? [{chatId: 1, kind}] : [], 'worker'));
 for(const [kind,icon] of [[null,''],['talking','<spinner/>'],['waiting','<question/>']]){
  const row=render(kind);
  assert.ok(row.includes(`<b>Employee</b><span class="bot-list-status-icons">${icon}</span></span>`));
  assert.match(row, /<small[^>]*>Previous reply<\/small>/);
 }
 recent = 'New reply';
 assert.match(render(), /<small[^>]*>New reply<\/small>/);
 const {icons}=context.botListActivityCopy([
  {workflowId:1,state:'running',taskTitle:'Running task'}, {workflowId:2,state:'failed',text:'运行失败'},
  {workflowId:1,state:'running',taskTitle:'Running task'}, {chatId:1,kind:'waiting'},
 ], 'worker');
 assert.match(icons,/data-work-status-icon="blocked".*<question\/>/);
 assert.match(icons,/data-rail-status-id="1" data-rail-status-text="Running task"[^>]* hidden[^>]*><svg[^>]*data-work-status-icon="running"/);
 assert.equal((icons.match(/data-rail-status-id="1"/g)||[]).length,1);
});

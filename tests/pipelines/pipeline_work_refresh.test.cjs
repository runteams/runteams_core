const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const {conversationSource} = require('../page_source.cjs');

const workspace = fs.readFileSync('web/ui/source-pipelines.js', 'utf8');
const panels = fs.readFileSync('web/ui/source-pipeline-panels.js', 'utf8');
const workRecords = fs.readFileSync('web/ui/work-records.js', 'utf8');
const workReaders = workspace.slice(workspace.indexOf(' let activityConnection;'),
  workspace.indexOf(' const operationErrorFallback='));
const flow = panels.slice(panels.indexOf('const flowKey='), panels.indexOf('function inputDraft('));

test('pipeline cards expose six icon-only states and omit the status for discarded cards', () => {
  const tasks = fs.readFileSync('web/modules/tasks.js', 'utf8');
  const context = vm.createContext({esc: String, ICON: name => `<svg data-glyph="${name}"></svg>`,
    RunTeamsLocale: {register() {}, t: (_key, _vars, fallback) => fallback}});
  context.window = context;
  vm.runInContext(fs.readFileSync('web/ui/work-status.js', 'utf8'), context);
  vm.runInContext(tasks.slice(tasks.indexOf('function coreWorkflowCardStatus('), tasks.indexOf('function coreWorkflowCard(')), context);
  const render = context.coreWorkflowCardStatus;
  for (const [state, label, icon] of [['ready', '等待开始', 'data-work-status-icon="ready"'],
    ['running', '进行中', 'data-work-status-animated'], ['paused', '已暂停', 'pipeline-card-paused-dot'],
    ['attention', '待处理', 'data-work-status-icon="needs_human"'], ['blocked', '暂时无法继续', 'data-work-status-icon="blocked"'],
    ['completed', '已完成', 'data-glyph="check"']]) {
    const html = render(state);
    assert.ok(html.includes(`aria-label="${label}"`));
    assert.ok(html.includes(icon));
    assert.doesNotMatch(html, new RegExp(`>${label}<`));
  }
  assert.match(render('blocked', 'resuming'), /data-task-list-state="running".*aria-label="正在恢复工作"/);
  assert.equal(render(null), '');
  assert.equal(render(null, 'resuming'), '');
});

test('the selected card and header share confirmed detail status through a stale board poll', () => {
  const owner = {type:'source-pipeline', id:'work', workflowId:42,
    workflow:{id:42, state:'running', cursor_key:'review'}};
  const stale = {id:42, state:'paused', list_state:'paused', cursor_key:'draft',
    card_actions:{resume:true}};
  const other = {id:43, state:'paused', list_state:'paused'};
  const team = {data:{runtime:{status:'running'}, workflows:[stale,other]}};
  const context = vm.createContext({S:{sel:owner}, recoveryBlocked:() => false,
    RunTeamsSourcePipelinePanels:{flowPhase:() => ''}, taskCardControl:() => ({}),
    RunTeamsWorkRecords:{taskPhase:selection => selection.taskControlPending||''},
    RunTeamsHeaderStatus:{markup:(_key,items) => items},referenceKey:() => 'team'});
  context.window=context;
  vm.runInContext(fs.readFileSync('web/ui/work-status.js','utf8'),context);
  context.RunTeamsSourcePipelinePanels.taskControlPhase=vm.runInContext(
    panels.slice(panels.indexOf('function retiredTeamPause('),panels.indexOf('function pausedTaskProblem('))+
    panels.slice(panels.indexOf('function stoppedWithTeam('),panels.indexOf('function taskView('))+'\ntaskControlPhase',context);
  vm.runInContext(workspace.slice(workspace.indexOf(' function boardStatusRows('),workspace.indexOf(' function editName(')),context);
  const [running,unrelated] = context.boardStatusRows(team);
  assert.equal(running.state,'running');
  assert.equal(running.list_state,'running');
  assert.equal(running.cursor_key,'review');
  assert.equal(running.card_actions,stale.card_actions);
  assert.equal(unrelated,other);
  assert.equal(team.data.workflows[0],stale);
  assert.equal(context.statusMarkup(team)[0].id,42);
  owner.workflow={id:42,state:'paused',cursor_key:'review'};
  owner.taskControlPending='resuming';
  assert.equal(context.boardStatusRows(team)[0].phase,'resuming');
  owner.taskControlPending='';
  assert.equal(context.boardStatusRows(team)[0].list_state,'paused');
  assert.equal(context.statusMarkup(team).length,0);
  team.data.runtime.workflows=[{id:42,state:'running'}];
  assert.equal(context.boardStatusRows(team)[0].phase,'resuming');
  owner.error='unconfirmed';
  assert.equal(context.boardStatusRows(team),team.data.workflows);
});

test('a system handoff animates the same task from its old position and restores the live card', async () => {
  const classes = () => {const entries = new Set(); return {
    add: key => entries.add(key), remove: key => entries.delete(key), contains: key => entries.has(key)
  };};
  const box = (left, top, width = 200, height = 60) => ({left, top, width, height, right:left + width, bottom:top + height});
  const body = {}, host = {getBoundingClientRect: () => box(0, 0, 720, 400), append() {}};
  const plays = [];
  const copy = () => ({style:{}, classList:classes(), removeAttribute() {}, querySelectorAll: () => [],
    animate(frames, options) {
      let finish;
      const handle = {currentTime:0, cancel() {}, finished:new Promise(resolve => finish = resolve)};
      plays.push({frames, options, finish, handle}); return handle;
    }, getBoundingClientRect: () => box(180, 92)});
  const card = (key, left, top) => ({dataset:{workflowId:'42'}, parentElement:{dataset:{nodeId:key}, scrollTop:0,
    getBoundingClientRect: () => box(left, 50, 200, 300)}, classList:classes(), contains: node => node === old,
    getBoundingClientRect: () => box(left, top), cloneNode: copy, animate() {},
    focus: () => {context.document.activeElement = next;}});
  const board = item => ({matches: () => true, isConnected:true, getBoundingClientRect:host.getBoundingClientRect,
    querySelectorAll: () => item?[item]:[], querySelector: () => item, closest: () => host, scrollLeft:0, scrollTop:0,
    addEventListener() {}, removeEventListener() {}});
  const old = card('draft', 18, 70), next = card('review', 258, 120);
  const team = {data:{}}, rows = [{id:42,cursor_key:'draft'}];
  let reduced = false;
  const context = vm.createContext({document:{body, activeElement:old,
    createElement: () => ({style:{}, setAttribute() {}, append() {}, remove() {}})},
    current: () => team, matches: value => value === team, boardStatusRows: () => rows,
    matchMedia: () => ({matches:reduced}), getComputedStyle: () => ({})});
  vm.runInContext(workspace.slice(workspace.indexOf(' const boardCardSelector='), workspace.indexOf(' const trashMotionDuration=')), context);

  assert.equal(context.captureCardMoves(board(old)), undefined, 'unchanged position');
  assert.equal(context.captureCardMoves(board(null)), undefined, 'new card');
  rows[0].cursor_key = 'review';
  const restore = context.captureCardMoves(board(old));
  context.document.activeElement = body;
  restore(board(next));
  assert.equal(plays[0].frames[0].transform, 'translate(-240px,-50px)');
  assert.equal(plays[0].frames[1].transform, 'none');
  assert.equal(context.document.activeElement, next);
  assert.ok(next.classList.contains('source-pipeline-card-arriving'));

  plays[0].handle.currentTime = 85;
  const duringRefresh = context.captureCardMoves(board(next));
  const latest = card('review', 258, 120);
  duringRefresh(board(latest));
  assert.equal(plays[1].frames[0].transform, 'translate(-78px,-28px)');
  assert.equal(plays[1].options.duration, plays[0].options.duration - 85);
  plays[1].finish();
  await Promise.resolve();
  assert.ok(!latest.classList.contains('source-pipeline-card-arriving'));

  reduced = true;
  context.document.activeElement = body;
  assert.equal(context.captureCardMoves(board(old)), undefined, 'reduce motion');
});

test('the embedded task continues its team with the existing control receipt', async () => {
  const reference={source_id:'team'};
  const team={reference,embeddedTask:true,data:{runtime:{status:'paused',revision:8}}};
  const selection={type:'source-pipeline',id:'work',workflowId:42};
  const receipts=[],requests=[],reads=[];
  const context=vm.createContext({
    S:{sel:selection},taskWorkspace:()=>team,ownsTask:s=>s===team,
    recoveryBlocked:()=>false,warnRoutingIssues:()=>false,
    runtimeLabelKey:()=> 'paused',controlKey:()=> 'team-control',loadControl:s=>s===team?null:assert.fail(),
    render(){},document:{},crypto:{randomUUID:()=> 'same-operation'},
    RunTeamsWorkState:{setItem(_key,value){receipts.push(JSON.parse(value));},removeItem(){},pending:false},
    request:async (action,command)=>{
      requests.push([action,command]);
      if(requests.length===1)throw Object.assign(Error('lost receipt'),{code:'operation_unknown'});
      if(action==='control-operation'&&requests.length===2)throw Error('still offline');
      return {operation_id:command.operation_id,status:'committed',receipt:{action:'start'},state:{status:'running',revision:9}};
    },
    refresh:async options=>reads.push(['workspace',options.afterEdit]),
    refreshOpenWork:async (workspace,owner,options)=>reads.push(['task',workspace===team,owner===selection,options.force]),
  });
  vm.runInContext(workspace.slice(workspace.indexOf(' async function deliver('),
    workspace.indexOf(' async function retryRecovery(')),context);
  vm.runInContext(workspace.slice(workspace.indexOf(' async function control('),
    workspace.indexOf(' const controlKey=')),context);
  await context.control('start');
  assert.equal(team.controlError.key,'controlUnconfirmed');
  await context.retryControl();
  assert.deepEqual(requests.map(([action])=>action),['control','control-operation','control-operation']);
  assert.equal(requests[0][1],requests[2][1]);
  const receipt={operation_id:'same-operation',reference,action:'start',expected_revision:8};
  assert.deepEqual(receipts,[receipt,receipt]);
  assert.deepEqual(reads,[['task',true,true,true],['workspace',true]]);
  assert.equal(team.data.runtime.status,'running');
  assert.equal(team.controlPending,null);
});

test('startup recovery allows the knowledge list and continues to fence knowledge operations', async () => {
  const reference = {source_id: 'team'};
  const board = {data: {}, reference, recovering: true};
  const requests = [];
  const context = vm.createContext({
    current: () => board, scope: () => 'library',
    referenceKey: ref => ref?.source_id,
    api: async (path, method, body) => {
      requests.push({path, method, body});
      return {sources: [], total: 0};
    },
  });
  context.window = context;
  vm.runInContext(fs.readFileSync('web/ui/requests.js', 'utf8'), context);
  vm.runInContext(workspace.slice(workspace.indexOf(' const recoveryBlocked='),
    workspace.indexOf(' async function readCatalog(')), context);
  await context.request('asset-knowledge', {reference});
  await context.request('asset-knowledge', {reference, expanded: true});
  await assert.rejects(context.request('asset-knowledge', {reference, upload: 'upload'}), /上次的操作记录/);
  await assert.rejects(context.request('asset-knowledge', {reference, source: 1, export: true}), /上次的操作记录/);
  assert.equal(requests.length, 2);
  assert.ok(requests.every(({path, method}) => path.endsWith('/asset-knowledge')&&method==='POST'));
});

test('a team discussion retries its original creation and selects the new row in the dock', async () => {
  const team = {data: {}, reference: {source_id: 'team'}, routeEntry: {page_id: '1atest00'}};
  const attempts = [], opened = [];
  let finish;
  const create = vm.runInNewContext(workspace.slice(workspace.indexOf(' async function newDiscussion('),
    workspace.indexOf(' function sessionMenu(')) + '\nnewDiscussion', {
    current: () => team, matches: s => s === team, recoveryBlocked: () => false, navigationTicket: () => () => true,
    defaultChatConfig: () => ({}), crypto: require('node:crypto'), render() {}, toast() {},
    request: async (_, body) => {
      attempts.push(body.discussion_id);
      if (attempts.length === 1) throw Error('Receipt lost');
      return new Promise(resolve => { finish = resolve; });
    },
    referenceKey: ref => ref.source_id,
    switchDockConversation: (workspace, row) => opened.push([workspace, row.id]),
  });
  await create();
  const retry = create();
  await create();
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0], attempts[1]);
  finish({session: {id: 12, public_id: '2btest00', owner_path: '/pipelines/1atest00', storage_scope: 'device',
    context: {source_pipeline_workspace: team.reference, source_pipeline_discussion: attempts[0]}}});
  await retry;
  assert.deepEqual(opened, [[team, 12]]);
  assert.deepEqual(Array.from(team.data.discussions, row => row.id), [12]);
  assert.equal(team.discussionId, undefined);
});

test('changing a started team conversation’s workspace preserves the current discussion', async () => {
  const reference = {source_id: 'team'};
  const initial = {id: 10, kind: 'general', context: {source_pipeline_workspace: reference}};
  const discussion = {...initial, id: 11};
  const draft = 'Draft for this discussion';
  const attachments = [{name: 'notes.md'}];
  const capabilities = [{name: 'review'}];
  Object.assign(initial, {input:draft, attachments, capabilities, messages:[{text:'history'}]});
  const managed = {id: 'managed', path: '/managed', display_path: '/managed', available: true, custom: false};
  const selected = {id: 'chosen', path: '/project', display_path: '/project', name: 'project', available: true, custom: true};
  const S = {surface: 'source-pipeline', conversationPanel: initial, localLibrary: {library_id: 'library'}};
  const window = {addEventListener() {}};
  const picks = [];
  let newDiscussions = 0, generalChats = 0;
  vm.runInNewContext(fs.readFileSync('web/ui/work-folder.js', 'utf8'), {
    window, S, esc: text => text, ICON: () => '', document: {querySelectorAll: () => [], body: {}},
    _workspaceBusinessGeneration: 1, workspaceAccountCacheToken: () => 'library',
    RunTeamsHost: {session: {workspace: () => false}},
    RunTeamsSourcePipelines: {dockPanel: () => initial, newDiscussion: async () => {
      newDiscussions++;
      S.conversationPanel = discussion;
      return discussion;
    }},
    newRailChat: async () => { generalChats++; },
    conversationDraftValue: () => draft, conversationAttachments: () => attachments,
    conversationCapabilities: () => capabilities, closePop() {}, render() {},
    api: async (path, method, payload) => {
      if (path === '/api/work-folders/pick') {
        picks.push(payload.chat_id);
        return {folder: selected, new_conversation: false};
      }
      assert.equal(path, '/api/work-folders?chat_id=10');
      assert.equal(method, undefined);
      return {folder: managed};
    },
  });
  const folders = window.RunTeamsWorkFolders;
  await folders.prepare('panel');
  await folders.menu({currentTarget: {}}, 'panel');
  assert.deepEqual(picks, [initial.id]);
  assert.equal(newDiscussions, 0);
  assert.equal(generalChats, 0);
  assert.equal(S.surface, 'source-pipeline');
  assert.equal(S.conversationPanel, initial);
  assert.equal(initial.input, draft);
  assert.equal(initial.attachments, attachments);
  assert.equal(initial.capabilities, capabilities);
  assert.equal(initial.messages[0].text, 'history');
  assert.equal((await folders.prepare('panel')).selection_id, selected.id);
});

test('the pipeline conversation menu shares titles and creation with the active team', () => {
  const board = {id: 10, title: 'Old team name', title_source: 'system', kind: 'general', storage_scope: 'device'};
  const team = {data: {name: 'Team'}, reference: {source_id: 'team'}, routeEntry: {page_id: '1atest00'}, workPanel: board};
  const ownerPath = '/pipelines/1atest00';
  const discussion = {id: 11, kind: 'general', storage_scope: 'device',
    context: {source_pipeline_workspace: team.reference, source_pipeline_discussion: 'discussion'}};
  const state = {chats: [
    discussion,
    {...discussion, id: 12, owner_path: '/pipelines/other'},
    {...discussion, id: 13, context: {...discussion.context, source_pipeline_workspace: {source_id: 'other'}}},
    {...discussion, id: 14, storage_scope: 'cloud'},
  ]};
  let boardActive = true, menu;
  const opened = [], titles = [], visibility = [];
  let created = 0;
  const show = vm.runInNewContext(workspace.slice(workspace.indexOf(' function sessionMenu('),
    workspace.indexOf(' function header(')) + '\nsessionMenu', {
    S: state, current: () => team, dockPanel: () => board, matches: () => boardActive,
    recoveryBlocked: () => false, referenceKey: ref => ref?.source_id,
    openConversationSessionMenu: (_, options) => { menu = options; },
    RunTeamsEmployeeDirectory: {sessionTitle: (row, panel, owner) => titles.push([row.id, panel.id, owner])},
    newDiscussion: () => { created++; },
    setMessagesCollapsed: (workspace, collapsed) => visibility.push([workspace.routeEntry.page_id, collapsed]),
    switchDockConversation: (workspace, row, options) => opened.push([workspace.routeEntry.page_id, row.id, options.reveal]),
  });
  show({stopPropagation() {}});
  assert.deepEqual(Array.from(menu.rows, row => row.id), [10, 11]);
  assert.equal(menu.selectedId, 10);
  menu.rows.forEach(menu.titleFor);
  assert.deepEqual(titles, [[10, 10, 'Old team name'], [11, 10, 'Team']]);
  menu.create();
  assert.equal(created, 1);
  menu.select(board, true);
  menu.select(discussion, false);
  assert.deepEqual(visibility, [['1atest00', false]]);
  assert.deepEqual(opened, [['1atest00', 11, true]]);
  boardActive = false;
  assert.equal(menu.isCurrent(), false);
});

test('changing the model in a team discussion sends only runtime settings', () => {
  const host = vm.createContext({S: {channels: []}, catalogModel: () => null,
    normalizedConversationContext: panel => ({...panel.context, context_type: 'general', intent: 'general'})});
  vm.runInContext(conversationSource(), host);
  const panel = {kind: 'general', id: 27, channel_id: 4, model: 'fixture', reasoning_effort: 'low',
    context: {source_pipeline_workspace: {source_id: 'team'}, source_pipeline_discussion: 'planning'}};
  assert.deepEqual({...host.conversationPanelConfig(panel)},
    {channel_id: 4, model: 'fixture', reasoning_effort: 'low', extensions_enabled: false});
  assert.equal(host.conversationPanelConfig({...panel, context: {}}).context.intent, 'general');
});

test('a failed team pause can be retried after active work stops', () => {
  const source = workspace.slice(workspace.indexOf(' function runtimeLabelKey('), workspace.indexOf(' function boardWorkflows('));
  const render = vm.runInNewContext(source + '\nruntimeAction', {ICON: () => ''});
  const runtime = {status: 'pausing', active_workflow_ids: [], pause_error: 'workspace unavailable'};
  const board = {data: {runtime}};
  const retry = render(board, false);
  assert.match(retry, /pipelineBoard\.retryPause/);
  assert.match(retry, /control\('pause'\)/);
  assert.doesNotMatch(retry, /disabled/);
  runtime.active_workflow_ids = [17];
  assert.match(render(board, false), /disabled/);
  runtime.active_workflow_ids = [];
  runtime.pause_error = '';
  assert.match(render(board, false), /disabled/);
  runtime.status = 'paused';
  assert.match(render(board, false), /control\('start'\)/);
  board.controlBusy = 'submitting';
  board.controlPending = {action:'start'};
  const starting = render(board, false);
  assert.match(starting, /disabled[^>]*aria-busy="true"/);
  assert.match(starting, /aria-label="正在启动" title="正在启动"/);
  assert.match(starting, /data-app-i18n="pipelineBoard\.starting">正在启动</);
  board.controlPending = null;
  runtime.status = 'running';
  assert.match(render(board, false), /data-app-i18n="pipelineBoard\.runtimeRunning">运行中</);
  assert.doesNotMatch(render(board, false), /正在启动|aria-busy="true"/);
  board.controlPending = {action:'pause'};
  board.controlBusy = 'submitting';
  const pausing = render(board, false);
  assert.match(pausing, /正在暂停/);
  assert.match(pausing, /aria-busy="true"/);
});

test('only the exact execution that supplied the current pending result moves to the heading', () => {
  const env = vm.createContext({window: {addEventListener() {}}});
  vm.runInContext(fs.readFileSync('web/ui/work-records.js', 'utf8'), env);
  const currentExecution = env.window.RunTeamsWorkRecords.currentExecutionOutsideHistory;
  const source = {id: 10, state: 'completed', position_key: 'store', output_json: {summary: 'Draft saved'}};
  const older = {id: 9, state: 'completed', position_key: 'store'};
  const work = {state: 'needs_human', cursor_key: 'store', employee_runs: [source, older], snapshot_json: {
    pipeline_waiting: {kind: 'result', state: 'needs_human', position_key: 'store', source_run_id: 10,
      result: {summary: 'Draft saved'}}}};
  assert.equal(currentExecution(work), source);
  const waitingSource = {...source, state: 'needs_human'};
  assert.equal(currentExecution({...work, employee_runs: [waitingSource, older]}), waitingSource);
  assert.equal(currentExecution({...work, cursor_key: 'review'}), null);
  assert.equal(currentExecution({...work, employee_runs: [older]}), null);
  assert.equal(currentExecution({...work, state: 'needs_approval'}), null);
});

function fixture() {
  const work = {id: 42, state: 'needs_human', updated_at: 'old',
    snapshot_json: {pipeline_visit: 5, pipeline_waiting: {configuration_before: 'original'}}};
  const owner = {type: 'source-pipeline', id: 'work', workflowId: 42, workflow: work, workScroll: 140,
    returnToRecords: {id: 'records'}, workSections: {deliveries: true}};
  const pipeline = {scope: 'fixture', reference: {source_id: 'fixture'}};
  const state = {sel: owner};
  const requests = [];
  const store = new Map();
  const context = {
    S: state,
    current: () => pipeline,
    workText: (_key, fallback) => fallback,
    taskWorkspace: () => pipeline,
    ownsTask: candidate => candidate === pipeline,
    owned: candidate => candidate === pipeline,
    matches: candidate => candidate === pipeline,
    activeTaskConfiguration: () => null,
    render() {},
    refresh: async () => true,
    select: (id, properties) => { state.sel = {id, ...properties}; },
    RunTeamsSourcePipelinePanels: {mountSigningConfiguration() {}, recoverPendingTaskActions() {}},
    recoverPendingCards: async () => {},
    RunTeamsWorkRecords: {refreshOpenAttempt() {}, currentExecutionOutsideHistory() {}},
    RunTeamsWorkState: {
      getItem: key => store.get(key),
      setItem: (key, value) => store.set(key, value),
      removeItem: key => store.delete(key),
    },
    crypto: {randomUUID: () => 'test-operation'},
    document: {getElementById: () => null, querySelector: () => null},
    request: async (action, data) => {
      requests.push(action);
      return context.reply(action, data);
    },
    host: () => ({
      workCommitted() {},
      request: context.request,
      refresh: context.refresh,
      applyWorkReply: context.applyWorkReply,
      openWork: context.openWork,
    }),
  };
  vm.createContext(context);
  vm.runInContext(workReaders + flow, context);
  return {context, owner, work, pipeline, requests};
}

test('restored task detail cannot submit a pending decision or response', async () => {
  const {context, work, requests} = fixture();
  work.execution_blocked_by_restore = true;
  for (const [state, action] of [['needs_approval', 'decide'], ['needs_human', 'respond']]) {
    work.state = state;
    await context.flow(action, 'approved');
  }
  assert.deepEqual(requests, []);
});

test('a recovery attempt exposes its phase only for the task being resumed and clears it on save failure', async () => {
  const {context, pipeline, work, requests} = fixture();
  let failSave;
  context.RunTeamsWorkState.pending = true;
  context.RunTeamsWorkState.flush = () => new Promise((resolve, reject) => { failSave = reject; });

  const attempt = context.flow('continue');
  assert.equal(context.flowPhase(pipeline, work.id), 'resuming');
  assert.equal(context.flowPhase(pipeline, work.id + 1), '');
  failSave(new Error('Could not save the operation'));
  await attempt;

  assert.equal(context.flowPhase(pipeline, work.id), '');
  assert.equal(pipeline.flowStates[work.id].error.key, 'controlNotSent');
  assert.deepEqual(requests, []);
});

test('a confirmed continue keeps the drawer and applies the receipt before background reads', async () => {
  const {context, owner, work, pipeline, requests} = fixture();
  const ready = {...work, state: 'ready', updated_at: 'submitted', snapshot_json: {pipeline_visit: 6}};
  context.reply = action => {
    assert.equal(action, 'flow');
    return {status: 'committed', result: {workflow: ready, task_configuration: {editable: true}}};
  };
  await context.flow('respond');
  assert.deepEqual(requests, ['flow']);
  assert.equal(context.S.sel, owner);
  assert.equal(owner.workflow, ready);
  assert.equal(owner.workScroll, 140);
  assert.equal(owner.returnToRecords.id, 'records');
  assert.equal(owner.workSections.deliveries, true);
  assert.equal(owner.taskConfiguration.editable, true);

  context.reply = () => { throw Error('temporary read failure'); };
  await context.refreshOpenWork(pipeline, owner);
  assert.equal(owner.workflow, ready);
  assert.equal(owner.error, '');

  const running = {...ready, state: 'running', updated_at: 'claimed'};
  context.reply = () => ({workflow: running});
  await context.refreshOpenWork(pipeline, owner);
  assert.equal(owner.workflow, running);
  assert.equal(owner.error, '');
});

test('one approval choice submits either the selected topic ID or the return decision and note', async () => {
  const {context, work, requests} = fixture();
  work.state = 'needs_approval';
  work.cursor_key = 'choose-topic';
  work.snapshot_json.pipeline_work = {asset: {pipeline: {}}};
  work.snapshot_json.pipeline_waiting = {kind: 'approval', source_run_id: 10,
    approval_request:{options:[{decision:'approved'},{decision:'rejected'}]}};
  work.approval_note_choices = [
    {id:'A', label:'A · 首推题', recommended:true}, {id:'B', label:'B · 另一个题', recommended:false},
  ];
  context.workText = (_key, fallback) => fallback;
  const choices = context.approvalChoices(work,{});
  assert.deepEqual(Array.from(choices, choice => [choice.value, choice.label]), [
    ['topic:A', '通过 · A · 首推题'], ['topic:B', '通过 · B · 另一个题'], ['decision:rejected', '退回'],
  ]);
  context.document.getElementById = () => ({value: '退回时再改'});
  await context.flow('decide');
  assert.deepEqual(requests, []);

  let command;
  context.reply = (_action, data) => {
    command = data;
    return {status: 'committed', result: {workflow: {...work, updated_at: 'decided'}}};
  };
  context.document.querySelector = () => ({value: 'topic:B'});
  await context.flow('decide');
  assert.equal(command.note, 'B');
  assert.equal(command.decision, 'approved');
  context.document.querySelector = () => ({value: 'decision:rejected'});
  await context.flow('decide');
  assert.equal(command.note, '退回时再改');
  assert.equal(command.decision, 'rejected');
});

test('an older read cannot overwrite a newer confirmed drawer state', async () => {
  const {context, owner, work, pipeline} = fixture();
  owner.workflow = {...work, state: 'ready'};
  let respond;
  context.reply = () => new Promise(resolve => { respond = resolve; });
  const pending = context.refreshOpenWork(pipeline, owner);
  const latest = {...work, state: 'completed', updated_at: 'finished'};
  context.applyWorkReply(owner, {workflow: latest});
  respond({workflow: {...work, state: 'running', updated_at: 'stale'}});
  await pending;
  assert.equal(owner.workflow, latest);
});

test('a post-start task read supersedes a poll that still reports the old pause', async () => {
  const {context, owner, work, pipeline} = fixture();
  owner.workflow={...work,state:'paused'};
  const reads=[];
  context.reply=()=>new Promise(resolve=>reads.push(resolve));
  const oldRead=context.refreshOpenWork(pipeline,owner,{force:true});
  const afterStart=context.refreshOpenWork(pipeline,owner,{force:true});
  assert.equal(reads.length,1);
  reads[0]({workflow:{...work,state:'paused',updated_at:'stale'}});
  await oldRead;
  assert.notEqual(owner.workflow.updated_at,'stale');
  assert.equal(reads.length,2);
  assert.ok(owner.refreshingWork);
  const resumed={...work,state:'running'};
  reads[1]({workflow:resumed});
  await afterStart;
  assert.equal(owner.workflow,resumed);
  assert.ok(!owner.refreshingWork);
});

test('a running drawer applies new activity and saved revisions without a workflow timestamp change', async () => {
  const {context, owner, work, pipeline} = fixture();
  owner.workflow = {...work, state: 'running', snapshot_json: {employee_run_id: 6},
    employee_runs: [{id: 6, state: 'running'}], artifacts: []};
  let paints = 0;
  context.render = () => { paints++; };
  context.refresh = () => assert.fail('A detail-only change does not need a board read');
  const active = {...owner.workflow, employee_runs: [{id: 6, state: 'running',
    live_activity: {notes: ['Checked the store requirements']}}]};
  context.reply = () => ({workflow: active});
  await context.refreshOpenWork(pipeline, owner);
  await context.refreshOpenWork(pipeline, owner);
  assert.equal(owner.workflow, active);
  assert.equal(paints, 1);
  const saved = {...active, artifacts: [{id: 23, meta_json: {revision: 1}}]};
  context.reply = () => ({workflow: saved});
  await context.refreshOpenWork(pipeline, owner);
  assert.equal(owner.workflow, saved);
  assert.equal(paints, 2);
});

test('the initial open still offers a retry when no task details have loaded', async () => {
  const {context} = fixture();
  context.reply = () => { throw Error('initial read failed'); };
  await context.openWork(42);
  assert.equal(context.S.sel.loading, false);
  assert.equal(context.S.sel.error, 'initial read failed');
  assert.equal(context.S.sel.workflow, undefined);
});

test('pipeline task details return to the overview only when opened from its work record', async () => {
  const {context, work, pipeline} = fixture();
  const index = fs.readFileSync('web/modules/detail-drawer.js', 'utf8');
  const overview = {type: 'source-pipeline', id: 'settings'};
  pipeline.data = {};
  Object.assign(context, {
    window: context,
    location: new URL('http://localhost/pipelines/test'),
    ICON: () => '',
    detailWorkspaceController: () => ({select: value => { context.S.sel = value; }}),
    reply: () => { throw Error('temporary read failure'); },
  });
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js', 'utf8'), context);
  context.RunTeamsSourcePipelines = {openWork: context.openWork};
  vm.runInContext(index.slice(index.indexOf('function selectDetailWorkspace('),
    index.indexOf('function updateDetailWorkspace(')), context);
  const selectStart = workspace.indexOf(' function select(kind,');
  vm.runInContext(workspace.slice(selectStart, workspace.indexOf('\n', selectStart)), context);
  const ui = context.window.RunTeamsAssetOverview;

  context.S.sel = overview;
  await context.openWork(42);
  assert.equal(context.S.sel.overviewReturn, undefined);
  assert.equal(ui.backMarkup(context.S.sel), '');

  context.S.sel = overview;
  await ui.openRow('workflow-42');
  assert.equal(context.S.sel.overviewReturn, overview);
  assert.match(ui.backMarkup(context.S.sel), /返回概览/);
  assert.equal(overview.overviewOrigin.key, 'workflow-42');

  context.reply = () => ({workflow: work});
  await context.retryWork();
  assert.equal(context.S.sel.workflow, work);
  assert.equal(context.S.sel.overviewReturn, overview);

  await context.openWork(42);
  assert.equal(context.S.sel.overviewReturn, undefined);
});

const poll = workspace.slice(workspace.indexOf(' async function pollWorkspace('),
  workspace.indexOf(' setInterval(()=>void pollWorkspace()'));
const refresh = workspace.slice(workspace.indexOf(' function paintBoardRefresh('),
  workspace.indexOf(' // The board uses the same immutable workspace chat'));

test('board polling keeps running with task, records and settings drawers open', async () => {
  for (const selected of [null, {type: 'source-pipeline', id: 'settings'},
    {type: 'core-results'}, {type: 'source-pipeline', id: 'work'}]) {
    const {context, pipeline} = fixture();
    context.opening = false;
    context.S.sel = selected;
    pipeline.view = 'board';
    pipeline.data = {runtime: {status: 'running'}, workflows: []};
    let reads = 0;
    context.refresh = async options => {
      reads++;
      assert.equal(options.silent, true);
    };
    vm.runInContext(poll, context);
    await context.pollWorkspace();
    assert.equal(reads, 1);
    assert.equal(context.S.sel, selected);
    assert.equal(pipeline.pollingWorkspace, false);
  }
});

test('a waiting drawer follows a task resumed from another entry point', async () => {
  const {context, pipeline, owner, work} = fixture();
  context.opening = false;
  pipeline.view = 'board';
  pipeline.data = {runtime: {status: 'running'}, workflows: []};
  let updates = 0;
  context.refresh = async () => {
    updates++;
    pipeline.data.workflows = [{id: 42, state: 'running', cursor_key: 'store'}];
  };
  const running = {...work, state: 'running', cursor_key: 'store', updated_at: 'resumed'};
  context.reply = () => ({workflow: running});
  vm.runInContext(poll, context);
  await context.pollWorkspace();
  assert.equal(owner.workflow, running);
  assert.ok(updates >= 1);
  assert.equal(context.S.sel, owner);
});

test('a settled drawer does not stop later board synchronization', async () => {
  const {context, pipeline, owner, work} = fixture();
  context.opening = false;
  pipeline.view = 'board';
  pipeline.data = {runtime: {status: 'running'}, workflows: []};
  owner.workflow = {...work, state: 'running', cursor_key: 'store'};
  let reads = 0;
  context.refresh = async () => {
    reads++;
    if (reads === 1) return false;
    pipeline.data.workflows = [{id: 42, state: 'needs_human', cursor_key: 'store'}];
    return true;
  };
  const blocked = {...work, cursor_key: 'store', updated_at: 'waiting'};
  context.reply = () => ({workflow: blocked});
  vm.runInContext(poll, context);
  await context.pollWorkspace();
  assert.equal(owner.workflow, blocked);
  await context.pollWorkspace();
  assert.equal(pipeline.data.workflows[0].state, 'needs_human');
  assert.equal(owner.workflow, blocked);
});

test('a new team source revision refreshes employee portraits and the team icon together', async () => {
  const {context, pipeline} = fixture();
  const updates = [];
  context.RunTeamsEmployeeDirectory = {refresh: async () => updates.push('employees')};
  context.refreshCatalog = async () => updates.push('teams');
  pipeline.data = {source_revision: 'old', runtime: {status: 'running'}, discussions: [{id: 3}]};
  context.reply = () => ({source_revision: 'new', runtime: {status: 'running'}, avatar_src: 'new-icon'});
  vm.runInContext(refresh, context);
  assert.equal(await context.refresh({silent: true}), true);
  assert.equal(pipeline.data.avatar_src, 'new-icon');
  assert.equal(pipeline.data.discussions[0].id, 3);
  await context.refresh({silent: true});
  assert.deepEqual(updates, ['employees', 'teams']);
});

test('background workspace reads retain cards, report failures and clear the warning on recovery', async () => {
  const {context, pipeline} = fixture();
  context.reading = false;
  context.window = {RunTeamsWorkRecords: {updateTaskList() {}}};
  pipeline.data = {runtime: {status: 'running'}, workflows: [{id: 42, state: 'running'}]};
  let paints = 0;
  const observed = [];
  context.recoveryBlocked = state => !!state.errorKey;
  context.render = () => { paints++; observed.push([pipeline.error, pipeline.refreshReading]); };
  context.reply = () => { throw Error('temporary read failure'); };
  vm.runInContext(refresh, context);
  await context.refresh({silent: true});
  assert.equal(pipeline.data.workflows[0].state, 'running');
  assert.deepEqual(observed, [['temporary read failure', false]]);

  context.reply = () => structuredClone(pipeline.data);
  await context.refresh({silent: true});
  assert.deepEqual(observed, [['temporary read failure', false], ['temporary read failure', true], ['', false]]);
  await context.refresh({silent: true});
  assert.equal(paints, 3);
  context.reply = () => ({runtime: {status: 'running'}, workflows: [{id: 42, state: 'needs_human'}]});
  await context.refresh({silent: true});
  assert.equal(pipeline.data.workflows[0].state, 'needs_human');
  assert.equal(paints, 4);
});

test('only the current pipeline visit can restore a tagged feedback draft', () => {
  const {context} = fixture();
  const start = panels.indexOf('function feedbackDraftText(');
  vm.runInContext(panels.slice(start, panels.indexOf('\n}', start) + 2), context);
  const draft = {response: 'Draft for the input role', feedbackVisit: 1};
  assert.equal(context.feedbackDraftText(draft, 1), draft.response);
  assert.equal(context.feedbackDraftText(draft, 5), '');
  assert.equal(context.feedbackDraftText({response:'Draft without a visit'}, 5), '');
});

test('typing a note keeps the selected option and choosing an option keeps the note', () => {
  const {context, owner} = fixture();
  const notes = panels.slice(panels.indexOf('function answer('), panels.indexOf('function handoffMarkup('));
  context.requestAnimationFrame = callback => callback();
  vm.runInContext(notes, context);
  context.answer('这里有新的政策网址', '先补政策和支持页');
  context.answer('这里有新的政策网址和补充说明');
  assert.equal(context.flowState(context.current(), 42).choice, '先补政策和支持页');
  context.answer('这里有新的政策网址和补充说明', '补齐全部材料后继续复核');
  const saved = context.flowState(context.current(), 42);
  assert.equal(saved.choice, '补齐全部材料后继续复核');
  assert.equal(saved.response, '这里有新的政策网址和补充说明');
  assert.equal(saved.feedbackVisit, owner.workflow.snapshot_json.pipeline_visit);
});

test('typed options keep separate text drafts and merge route and option fields', () => {
  const {context, owner, work} = fixture();
  owner.humanRequest = {options: [
    {label: '提交核验资料', input_mode: 'fields_and_text', configuration_fields: ['extra']},
    {label: '仅确认', input_mode: 'none'},
  ]};
  work.snapshot_json.pipeline_waiting.configuration_fields = ['required'];
  context.requestAnimationFrame = callback => callback();
  vm.runInContext(panels.slice(panels.indexOf('function answer('), panels.indexOf('function handoffMarkup(')), context);
  context.answer('', '提交核验资料');
  context.answer('刚核验的记录');
  assert.deepEqual(Array.from(context.feedbackConfigurationFields(owner)), ['required', 'extra']);
  context.answer('刚核验的记录', '仅确认');
  assert.deepEqual(Array.from(context.feedbackConfigurationFields(owner)), ['required']);
  const state = context.flowState(context.current(), 42);
  assert.equal(state.response, '');
  context.answer('', '提交核验资料');
  assert.equal(state.response, '刚核验的记录');
});

test('a choice-based wait shows configuration only within its selected response', () => {
  const {context, owner, work} = fixture();
  context.window = {addEventListener() {}};
  context.renderMarkdown = String;
  vm.runInContext(workRecords, context);
  context.RunTeamsWorkRecords = context.window.RunTeamsWorkRecords;
  context.workLabel = (_key, fallback) => fallback;
  context.detailDrawerActions = () => '';
  context.taskConfigurationMarkup = () => '<all-configuration-fields>';
  context.feedbackConfigurationFields = () => [];
  context.esc = value => value;
  vm.runInContext(panels.slice(panels.indexOf('function feedbackBlocker('), panels.indexOf('function taskView(')), context);
  owner.humanRequest = {question: '补哪一项？', options: [{label: '政策', configuration_fields: ['privacy_url']}]};
  const definition = {positions: []};
  const sections = response => context.pipelineTaskSections(owner, work, definition, new Map(), response, null, null,
    undefined, false, false, false, 'running', false, {awaitingInput:true});
  assert.doesNotMatch(sections('<choice-inputs>').progress.content, /all-configuration-fields/);
  assert.match(sections('<selected-policy-field>').progress.content, /selected-policy-field/);
  work.snapshot_json.pipeline_waiting.result = {summary: '登录已失效'};
  const form = context.pipelineTaskSections(owner, work, definition, new Map(), '<choice-inputs>', null, null,
    undefined, true, false, false, 'running', false, {awaitingInput:true});
  assert.match(form.progress.content, /id="source_pipeline_question">[^]*登录已失效/);
  assert.match(form.progress.content, /<choice-inputs>/);
  assert.doesNotMatch(form.progress.content, /查看原问题|source-work-feedback-context/);
  owner.humanRequest = null;
  assert.match(sections('').progress.content, /all-configuration-fields/);
});

test('a task uses its current description to open the execution and falls back to history without a description', () => {
  const {context, owner} = fixture();
  const no = () => '';
  context.window = {addEventListener() {}};
  vm.runInContext(workRecords, context);
  Object.assign(context, {esc: String, renderMarkdown: String, ICON: name => `<i>${name}</i>`, workLabel: (_key, fallback) => fallback,
    detailDrawerActions: no, taskConfigurationMarkup: no, agentWorkTextVisible: () => true,
    RunTeamsWorkRecords: {...context.window.RunTeamsWorkRecords, executionSummary: run => run.summary, prose: value => `<p>${value}</p>`},
  });
  vm.runInContext(panels.slice(panels.indexOf('function feedbackBlocker('), panels.indexOf('function taskView(')), context);
  const run = {id: 17, state: 'running'};
  const work = {id: 42, state: 'running', cursor_key: 'review', employee_runs: [run]};
  const definition = {positions: [{key: 'review'}]};
  const sections = current => context.pipelineTaskSections(owner, work, definition, new Map(), '<textarea></textarea>', current, null);
  const button = /class="sr-only" data-attempt-focus="current-17" onclick="RunTeamsWorkRecords\.openAttempt\(17\)"><span[^>]*>查看执行/;
  const initial = sections(run);
  assert.match(initial.progress.content, /data-pipeline-activity="17" hidden><\/div>/);
  assert.equal(initial.history[0],run);
  assert.doesNotMatch(initial.progress.content, button);
  context.renderMarkdown = value => `<p>${value}</p>`;
  run.live_activity = {notes:['正在复核样本。']};
  assert.match(sections(run).progress.content, /data-pipeline-activity="17"><div class="source-work-execution-description"[^>]*>\s*<button[^>]*data-attempt-focus="activity-0-17"[^>]*openAttempt\(17\)[^]*?<\/button><p>正在复核样本。<\/p><\/div>/);
  assert.doesNotMatch(context.RunTeamsWorkRecords.liveActivityMarkup(run), /source-work-execution-description/);
  run.summary = '已核对样本。';
  const described = sections(run);
  assert.match(described.progress.content, button);
  assert.match(described.progress.content, /class="source-work-execution-description"[^]*已核对样本。<\/p><\/div><\/div><div class="[^"]*source-work-response"><textarea>/);
  assert.equal(described.history,null);
  assert.doesNotMatch(sections(null).progress.content, button);
});

test('a paused task links its notice to the recorded current execution only', () => {
  const context = vm.createContext({window: {addEventListener() {}}, esc: String});
  vm.runInContext(workRecords, context);
  const ui = context.window.RunTeamsWorkRecords;
  const work = {state:'paused', cursor_key:'review', snapshot_json:{employee_run_id:17},
    employee_runs:[{id:18, position_key:'review'}, {id:17, position_key:'review'}, {id:16, position_key:'draft'}]};
  const notice = ui.taskNotice(work, {noNextStep:true});
  assert.match(notice, /<button[^>]*data-attempt-focus="notice-17"[^>]*openAttempt\(17\)[^>]*>这项任务已暂停。<\/button>/);
  assert.match(notice, /<p data-app-i18n="pipelineWork.continueUnavailable">这项任务当前无法继续。<\/p>/);
  for(const id of [undefined, 16, 99]){
    const unavailable = ui.taskNotice({...work, snapshot_json:{employee_run_id:id}});
    assert.match(unavailable, /<p data-app-i18n="workflowDetail.taskPaused">这项任务已暂停。<\/p>/);
    assert.doesNotMatch(unavailable, /<button/);
  }
});

test('clicking the current description preserves inline links and text selection', () => {
  let selected = '';
  const context = vm.createContext({window: {addEventListener() {}, getSelection: () => selected}});
  vm.runInContext(fs.readFileSync('web/ui/work-records.js', 'utf8'), context);
  const events = [];
  const control = {focus() { events.push('focus'); }, click() { events.push('open'); }};
  const event = {
    target: {closest: () => null}, currentTarget: {querySelector: () => control},
  };
  const open = context.window.RunTeamsWorkRecords.openAttemptFromDescription;
  open({...event, target: {closest: () => ({tagName: 'A'})}});
  selected = 'report text';
  open(event);
  assert.deepEqual(events, []);
  selected = '';
  open(event);
  assert.deepEqual(events, ['focus', 'open']);
});

test('a parked result shows its summary once and retains the execution and earlier summaries', () => {
  const no = () => '';
  const env = vm.createContext({
    window: {addEventListener() {}}, S: {sel: {type: 'source-pipeline', workflowId: 42}}, esc: String,
    renderMarkdown: String, ICON: no, workLabel: (_key, fallback, vars = {}) =>
      fallback.replace(/\{(\w+)\}/g, (_, key) => String(vars[key])),
    detailDrawerActions: no, taskConfigurationMarkup: no,
    workRecordStateCopy: state => ({key: state, label: state}), coreWorkflowStateClass: no,
    ResizeObserver: class {},
  });
  vm.runInContext(fs.readFileSync('web/ui/employee-drawer-header.js', 'utf8'), env);
  env.RunTeamsEmployeeDrawerHeader = env.window.RunTeamsEmployeeDrawerHeader;
  vm.runInContext(workRecords, env);
  env.RunTeamsWorkRecords = env.window.RunTeamsWorkRecords;
  Object.assign(env,{requestAnimationFrame() {}, detailDrawerShell: options=>options, detailDrawerHeader:no,
    RunTeamsAssetOverview:{backMarkup:no}});
  vm.runInContext(panels.slice(panels.indexOf('function parkedExecution('), panels.indexOf('function taskView(')), env);
  const summary = '公开隐私政策仍需补充核验。';
  const run = {id: 7, state: 'completed', position_key: 'review', work_name: '复核资料',
    output_json: {schema: 'runteams.work-result/v1', summary}};
  const prior = {...run, id: 6, output_json: {...run.output_json, title: '上次核验', summary: '已经读取应用资料。'}};
  const definition = {positions: [{key: 'review'}], states: [{key: 'pool', kind: 'pool'}]};
  const work = {id: 42, state: 'blocked', cursor_key: 'pool', employee_runs: [run, prior],
    snapshot_json: {employee_run_id: 7, pipeline_applied_result: true, pipeline_work: {position_key: 'review'}}};
  const selection=env.S.sel;
  selection.workflow=work;
  env.RunTeamsSourcePipelinePanels={taskReportDelivery:no,taskView:()=>({sections:env.pipelineTaskSections(selection,work,definition,new Map(),'',null,env.parkedExecution(work,definition))})};
  const render = () => env.RunTeamsWorkRecords.taskDetail(selection).body;
  const markup = render();
  assert.equal(markup.replace(/<[^>]*>/g, '').split(summary).length - 1, 1);
  assert.match(markup, /data-attempt-id="7".*复核资料/);
  assert.match(markup, /data-attempt-id="6".*已经读取应用资料。/);
  work.launch_error = '运行环境不可用';
  assert.match(render(), /data-attempt-id="7".*公开隐私政策仍需补充核验/);
  delete work.launch_error;
  run.state = 'blocked';
  work.stop_detail = {kind: 'recorded', text: '缺少审核范围', run_id: run.id};
  assert.match(render(), /source-work-context[^]*data-attempt-focus="current-7"[^]*缺少审核范围/);
  work.cursor_key = 'review';
  work.stop_detail = {kind: 'visit_limit', limit: 50};
  assert.match(render(), /source-work-context.*已达 50 次上限，任务停在当前岗位/);
  assert.equal(env.stopDescription({kind:'team_paused'}),'');
  assert.equal(env.stopDescription({kind:'canceled'}),'');
  delete work.stop_detail;
  assert.match(render(), /这项任务当前无法继续/);
  assert.doesNotMatch(render(), /source-work-execution-actions/);
  work.employee_runs.push({...prior, id: 5}, {...prior, id: 4});
  assert.match(render(), />查看全部<\/button>/);
  env.S.sel.showAllExecutions = true;
  assert.match(render(), />收起<\/button>/);
});

test('a rejected operation on an old visit reloads the current task without resubmitting', async () => {
  const {context, owner, work, requests} = fixture();
  const updated = {...work, state: 'ready', snapshot_json: {pipeline_visit: 6}};
  context.reply = action => {
    if (action === 'flow') {
      throw Object.assign(Error('rejected'), {code: 'workflow_visit_changed', confirmedReply: true});
    }
    assert.equal(action, 'work');
    return {workflow: updated};
  };
  await context.flow('respond');
  assert.deepEqual(requests, ['flow', 'work']);
  assert.equal(context.S.sel, owner);
  assert.equal(owner.workflow, updated);
  assert.equal(context.flowState(context.current(), work.id).error.key, 'flowMoved');
});

test('a missing response checks the original operation receipt without issuing another write', async () => {
  const {context, owner, work, requests} = fixture();
  const updated = {...work, state: 'ready', snapshot_json: {pipeline_visit: 6}};
  let submitted;
  context.reply = (action, data) => {
    if (action === 'flow') {
      submitted = data;
      throw Error('connection closed');
    }
    assert.equal(action, 'flow-operation');
    assert.equal(data, submitted);
    return {status: 'committed', result: {workflow: updated}};
  };
  await context.flow('respond');
  assert.deepEqual(requests, ['flow', 'flow-operation']);
  assert.equal(owner.workflow, updated);
  assert.equal(context.flowState(context.current(), work.id).pending, null);
});

test('reopening a task recovers its pending operation and only resends the original command if no receipt exists', async () => {
  const {context, work, pipeline, requests} = fixture();
  const command = {operation_id:'saved-operation',workflow_id:42,expected_visit:5,action:'respond',response:'Use the saved plan'};
  const stored = context.flowState(pipeline, work.id);
  Object.assign(stored,{pending:command,unknown:true});
  context.RunTeamsSourcePipelinePanels.recoverPendingTaskActions=context.recoverPendingTaskActions;
  const recovered={...work,state:'ready',snapshot_json:{pipeline_visit:6}};
  context.reply=(action,data)=>{
    if(action==='work')return {workflow:work};
    if(action==='workspace')return {runtime:{status:'running'},workflows:[work]};
    assert.equal(data,command);
    return action==='flow-operation'?{status:'unknown'}:{status:'committed',result:{workflow:recovered}};
  };
  await context.openWork(42);
  assert.deepEqual(requests,['work','workspace','flow-operation','flow']);
  assert.equal(context.S.sel.workflow,recovered);
  assert.equal(stored.pending,null);
});

test('opening a task recovers an uncertain configuration save through the same background path', async () => {
  const {context, owner, work, requests} = fixture();
  const configuration={state:{pending:{operation_id:'config-save'}}};
  context.activeTaskConfiguration=()=>configuration;
  let calls=0;
  context.saveTaskConfiguration=async loaded=>{
    assert.equal(loaded.state.pending.operation_id,'config-save');
    loaded.state.pending=null;
    calls++;
  };
  context.RunTeamsSourcePipelinePanels.recoverPendingTaskActions=context.recoverPendingTaskActions;
  context.reply=action=>action==='work'?{workflow:work}:{runtime:{status:'running'},workflows:[work]};
  await context.openWork(owner.workflowId);
  assert.equal(calls,1);
  assert.deepEqual(requests,['work','workspace']);
});

function deliveryFixture(selection) {
  const reference = {source_id: 'team'};
  const S = {sel: selection};
  const requests = [], previews = [];
  const env = vm.createContext({
    window: {addEventListener() {}}, S, esc: String, ICON: () => '',
    current: () => ({reference}), owned: () => true, workText: (_key, fallback) => fallback,
    workspaceAccountCacheToken: () => 'account', _workspaceBusinessGeneration: 1, workspaceDeviceStorageScope: () => 'device',
    resultEvidenceIcon: () => 'doc', resultEvidencePreviewKind: () => 'video',
    RunTeamsEmployeeDrawerHeader: {section: ({body}) => body},
    host: () => ({request: async (action, data) => {
      requests.push([action, data.reference, data.workflow_id]);
      return {document_id: 61};
    }}),
    openResultEvidenceFile: (id, files, options) => { previews.push({id, files, options}); },
  });
  vm.runInContext(panels.slice(panels.indexOf('function taskReportDelivery('), panels.indexOf('function signingEntry(')), env);
  env.RunTeamsSourcePipelinePanels = {taskReportDelivery: env.taskReportDelivery};
  vm.runInContext(fs.readFileSync('web/ui/work-records.js', 'utf8'), env);
  return {records: env.window.RunTeamsWorkRecords, S, reference, requests, previews, env};
}

test('task delivery rows preserve when the pipeline offers a report', () => {
  const selection = {type: 'source-pipeline', id: 'work', workflow: {id: 42, task: {title: 'Original card'}}};
  const {records} = deliveryFixture(selection);
  const markup = () => records.taskDeliveriesMarkup(selection, true);
  for (const state of ['running', 'completed', 'canceled']) {
    selection.workflow.state = state;
    assert.match(markup(), /data-delivery-file="task-report-42"/);
    assert.match(markup(), /Original card/);
  }
  Object.assign(selection.workflow, {state: 'completed', delivery_files: [{id: 60, name: 'final.mp4'}]});
  assert.doesNotMatch(markup(), /task-report-42/);
  assert.match(markup(), /final\.mp4/);
  selection.workflow.artifacts = [{id: 70, purpose: 'document'}];
  assert.match(markup(), /task-report-42/);
});

test('either task delivery opens the same file list at the item clicked', async () => {
  const selection = {type: 'source-pipeline', id: 'work', workflow: {
    id: 42, state: 'completed', task: {title: 'Task report'},
    delivery_files: [{id: 60, filename: 'final.mp4'}], artifacts: [{id: 70, purpose: 'document'}],
  }};
  const {records, S, reference, requests, previews} = deliveryFixture(selection);
  for (const selected of ['60', 'task-report-42']) {
    const button = {isConnected: true, dataset: {deliveryFile: selected}};
    records.openTaskFile(button);
    const preview = previews.at(-1);
    assert.equal(String(preview.id), selected);
    assert.deepEqual(Array.from(preview.files, item => item.name), ['final.mp4', 'Task report']);
    assert.equal(preview.files[1].storage_scope, 'device');
    assert.equal(preview.options.trigger, button);
    assert.equal(preview.options.isCurrent(), true);
  }
  assert.equal(requests.length, 0);
  assert.equal(await previews[0].files[1].resolveDocumentId(), 61);
  assert.deepEqual(requests, [['task-report', reference, 42]]);
  S.sel = {type: 'source-pipeline', id: 'work', workflow: {id: 43}};
  assert.equal(previews[1].options.isCurrent(), false);
  assert.equal(await previews[1].files[1].resolveDocumentId(), null);
});

test('registered HTML and CSV open in the same file browser with scoped read and download actions', async () => {
  const files = [
    {id:'external:catalog', key:'catalog', external:true, available:true, name:'catalog.html'},
    {id:'external:ranking', key:'ranking', external:true, available:true, name:'ranking.csv'},
    {id:'external:video', key:'video', external:true, available:true, name:'video.mp4'},
  ];
  const {records, env, previews, reference} = deliveryFixture({type:'source-pipeline', id:'work', workflow:{
    id:42, state:'completed', task:{title:'Product ranking'}, task_delivery:{files},
  }});
  const sent=[];
  env.resultEvidencePreviewKind=file=>({'catalog.html':'html','ranking.csv':'table'})[file.name]||'video';
  env.RunTeamsSourcePipelines={taskWorkspace:()=>({reference}),request:async (operation,data)=>{
    sent.push([operation,data.action,data.workflow_id,data.delivery_key,data.reference]);
    return {ok:true,text:'SKU,Name'};
  }};
  const markup=records.taskDeliveriesMarkup(env.S.sel,true);
  assert.match(markup, /data-delivery-file="external:catalog" aria-haspopup="dialog"/);
  assert.match(markup, /data-delivery-file="external:ranking" aria-haspopup="dialog"/);
  assert.match(markup, /data-external-key="video"[^>]*externalTaskAction/);
  records.openTaskFile({isConnected:true,dataset:{deliveryFile:'external:ranking'}});
  const [preview]=previews;
  assert.equal(preview.id,'external:ranking');
  assert.deepEqual(Array.from(preview.files,file=>file.name),['catalog.html','ranking.csv']);
  assert.equal((await preview.files[1].readExternalPreview()).text,'SKU,Name');
  await preview.files[0].downloadExternal();
  assert.deepEqual(sent,[['external-delivery','preview',42,'ranking',reference],
    ['external-delivery','download',42,'catalog',reference]]);
});

test('repainting task deliveries leaves the shared file list unchanged', () => {
  const taskDelivery = {files: [{id: 60, name: 'final.mp4'}], show_report: true};
  const selection = {type: 'source-pipeline', id: 'work', workflow: {
    id: 42, state: 'completed', task: {title: 'Task report'}, task_delivery: taskDelivery,
  }};
  const {records} = deliveryFixture(selection);
  for (let repeat = 0; repeat < 3; repeat++) {
    const markup = records.taskDeliveriesMarkup(selection, true);
    assert.equal([...markup.matchAll(/data-result-key="delivery-task-report-42"/g)].length, 1);
    assert.match(markup, /work-delivery-more[^>]+data-delivery-file="task-report-42"/);
  }
  assert.deepEqual(taskDelivery.files, [{id: 60, name: 'final.mp4'}]);
});

test('independent task documents are listed alongside files from the same task', () => {
  const selection = {employeeTask: true, taskScope: JSON.stringify(['account', 1, 'device']), workflow: {
    id: 42, delivery_files: [{id: 60, name: 'final.mp4'}], artifacts: [
      {id: 61, name: 'Task report', purpose: 'document'},
      {id: 62, name: 'Supporting material', purpose: 'evidence'},
    ],
  }};
  const {records, previews} = deliveryFixture(selection);
  for (const id of [60, 61]) {
    records.openTaskFile({isConnected: true, dataset: {deliveryFile: String(id)}});
    const preview = previews.at(-1);
    assert.equal(preview.id, id);
    assert.deepEqual(Array.from(preview.files, item => item.id), [60, 61]);
  }
});

test('both task drawers remove a report attachment through the same request and show it after a fresh restore', async () => {
  const key = `attachment:61:${'a'.repeat(64)}`;
  const attachment = {id: key, asset_id: 'a'.repeat(64), document_id: 61, name: 'proof.pdf'};
  for (const pipeline of [false, true]) {
    const restored = {id: 42, state: 'completed', snapshot_json: {schema: 'runteams.employee-chat-work/v1'},
      delivery_files: [attachment]};
    const selection = pipeline
      ? {type: 'source-pipeline', id: 'work', workflow: restored}
      : {employeeTask: true, id: 42, taskScope: JSON.stringify(['account', 1, 'device']), workflow: restored};
    const {records, env} = deliveryFixture(selection);
    let remove, hidden = false;
    env.openMenu = (_button, actions) => { remove = actions.find(action => action.labelKey === 'documentList.trash').fn; };
    env.toast = (_message, kind) => assert.equal(kind, 'ok');
    env.render = () => {};
    const latest = () => ({...restored, delivery_files: hidden ? [] : [attachment]});
    env.api = async (path, method, body) => {
      if (!method) return latest();
      assert.equal(path, '/api/device/work/workflows/42/delivery-attachments/trash');
      assert.equal(method, 'POST');
      assert.equal(body.key, key);
      hidden = true;
      return {ok: true};
    };
    env.RunTeamsSourcePipelines = {
      taskWorkspace: () => ({}),
      refreshOpenWork: (_workspace, owner) => { owner.workflow = latest(); },
    };
    records.taskFileMenu({isConnected: true, dataset: {deliveryFile: key}});
    await remove();
    assert.doesNotMatch(records.taskDeliveriesMarkup(selection, true), /proof\.pdf/);
    hidden = false;
    await records.refreshTaskDeliveries(selection);
    assert.match(records.taskDeliveriesMarkup(selection, true), /proof\.pdf/);
  }
});

test('the original answer form passes natural language changes without a special scope picker', async () => {
  const {context, work, requests} = fixture();
  work.snapshot_json.pipeline_quota_remaining = {one: 3, two: 1};
  context.document.querySelector = () => null;
  context.document.getElementById = id => id === 'source_pipeline_response' ? {value:'Skip one'} : null;
  let command;
  context.reply = (action, data) => {
    command = data;
    return {status:'committed',result:{workflow:{...work,state:'ready',snapshot_json:{pipeline_visit:6}}}};
  };
  await context.flow('respond');
  assert.deepEqual(requests, ['flow']);
  assert.equal(command.response, 'Skip one');
  assert.equal(command.change, undefined);
});

test('a model-written revision option uses the original text response without accepting the proposal', async () => {
  const {context, owner, work, requests} = fixture();
  owner.humanRequest = {question:'Continue?', options:[
    {label:'Use the smaller scope',input_mode:'none'},
    {label:'Revise the format',input_mode:'text',response_prompt:'Which formats should we keep?'}]};
  context.document.querySelector = () => ({value:'Revise the format'});
  context.document.getElementById = id => id === 'source_pipeline_response' ? {value:'Keep both formats'} : null;
  let command;
  context.reply = (_action,data) => {
    command = data;
    return {status:'committed',result:{workflow:{...work,state:'ready',snapshot_json:{pipeline_visit:6}}}};
  };
  await context.flow('respond');
  assert.deepEqual(requests, ['flow']);
  assert.equal(command.response, 'Keep both formats');
  assert.equal(command.choice, 'Revise the format');
  assert.equal(command.change, undefined);
});

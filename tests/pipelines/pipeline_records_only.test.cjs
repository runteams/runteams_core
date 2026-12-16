const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');
const panels = fs.readFileSync('web/ui/source-pipeline-panels.js', 'utf8');
const workspace = fs.readFileSync('web/ui/source-pipelines.js', 'utf8');

function fixture() {
  const env = vm.createContext({esc: String});
  vm.runInContext(panels.slice(panels.indexOf('const defaultTone='), panels.indexOf('function groupMenu(')), env);
  env.RunTeamsSourcePipelinePanels = {columns: env.columns};
  vm.runInContext(workspace.slice(workspace.indexOf(' function boardWorkflows('), workspace.indexOf(' function statusMarkup(')), env);
  const state = {boardPreferences: {}, data: {pipeline: {
    positions: [{key: 'scout', kind: 'employee'}],
    states: [{key: 'empty', kind: 'done', records_only: true},
      {key: 'done', kind: 'done'}, {key: 'dropped', kind: 'dropped'}],
  }, workflows: [
    {id: 1, state: 'completed', cursor_key: 'empty'},
    {id: 2, state: 'running', cursor_key: 'scout'},
    {id: 3, state: 'completed', cursor_key: 'done'},
    {id: 4, state: 'canceled', cursor_key: 'dropped'},
  ]}};
  return {env, state};
}

test('record-only completion has no board card or column, without deleting the record', () => {
  const {env, state} = fixture();
  const before = JSON.stringify(state.data);
  assert.deepEqual(Array.from(env.columns(state), x => x.key), ['scout', 'done', 'dropped']);
  assert.deepEqual(Array.from(env.boardWorkflows(state), x => x.id), [2, 3, 4]);
  assert.equal(JSON.stringify(state.data), before, 'Records and reports keep the original ledger');
  const records = {window: {addEventListener() {}}};
  vm.createContext(records);
  vm.runInContext(fs.readFileSync('web/ui/work-records.js', 'utf8'), records);
  assert.deepEqual(Array.from(records.window.RunTeamsWorkRecords.taskResults(state.data.workflows, {}).results,
    x => x.workflow_id), [4, 3, 2, 1], 'The existing execution-record entry still opens the completed run');
  state.boardPreferences.hidden = ['scout'];
  assert.deepEqual(Array.from(env.columns(state, true), x => x.key), ['scout', 'done', 'dropped'], 'Show all cannot reveal record-only completions');
});

test('creator order survives a fresh board, while personal order and reset are local', async () => {
  const {env, state} = fixture();
  const graph = state.data.pipeline;
  graph.board_order = ['empty', 'done', 'scout', 'dropped'];
  state.data.ui = {mode: 'creator'};
  const panel = {data: {source_revision: 'a'}};
  state.data.source_revision = 'a';
  let saved;
  Object.assign(env, {
    owned: s => s === state, state: () => panel, draft: () => ({pipeline: graph}),
    queueSave: () => {saved = structuredClone(graph);},
  });
  assert.ok(await env.saveGroupOrder(state, ['dropped', 'scout', 'done']));
  assert.deepEqual(Array.from(saved.board_order), ['empty', 'dropped', 'scout', 'done']);
  assert.deepEqual(saved.positions.map(row => row.key), ['scout']);
  const buyer = {data: {...state.data, pipeline: saved, ui: {mode: 'renter'}}, boardPreferences: {}};
  const keys = () => Array.from(env.columns(buyer), row => row.key);
  assert.deepEqual(keys(), ['dropped', 'scout', 'done']);
  buyer.boardPreferences = {sort: 'manual', order: ['scout', 'done', 'dropped']};
  assert.deepEqual(keys(), ['scout', 'done', 'dropped']);
  buyer.boardPreferences.sort = 'default';
  assert.deepEqual(keys(), ['dropped', 'scout', 'done']);
});

test('an unfinished or failed execution is never concealed by a record-only destination', () => {
  for (const status of ['running', 'needs_human', 'failed', 'canceled']) {
    const {env, state} = fixture();
    state.data.workflows.push({id: 5, state: status, cursor_key: 'empty'});
    assert.ok(env.columns(state).some(x => x.key === 'empty'));
    assert.deepEqual(Array.from(env.boardWorkflows(state), x => x.id), [2, 3, 4, 5]);
  }
});

test('ordinary completions remain visible and the setting is reversible', () => {
  const {env, state} = fixture();
  delete state.data.pipeline.states[0].records_only;
  assert.equal(env.columns(state).length, 4);
  assert.equal(env.boardWorkflows(state).length, 4);
});

test('header rotates all task states before showing more of each state', () => {
  const context = {S:{}, referenceKey: () => 'team', RunTeamsHeaderStatus: {
    markup: (_owner, items) => items,
  }};
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('web/ui/work-status.js', 'utf8'), context);
  vm.runInContext(workspace.slice(workspace.indexOf(' function boardStatusRows('), workspace.indexOf(' function editName(')), context);
  const state = {reference: {}, data: {runtime: {status: 'running'}, pipeline: {positions: [], states: []},
    workflows: [
      {id: 1, cursor_key: 'old-position', state: 'running', title: 'Original work'},
      {id: 2, state: 'needs_human', task_indicator_state: 'attention'}, {id: 4, state: 'failed'},
      {id: 5, state: 'completed'}, {id: 6, state: 'paused'}, {id: 7, state: 'ready'},
      {id: 8, state: 'needs_approval', task_indicator_state: 'attention'},
    ]}};
  assert.deepEqual(Array.from(context.statusMarkup(state), row => [row.id,row.state]), [
    [2,'attention'],[4,'blocked'],[1,'running'],[7,'ready'],[8,'attention'],
  ]);
  state.data.workflows = state.data.workflows.filter(row => ![2,4,8].includes(row.id));
  assert.deepEqual(Array.from(context.statusMarkup(state), row => row.id), [1,7]);
  state.data.runtime.status = 'paused';
  state.data.workflows = [{id: 7, state: 'paused'}, {id: 9, state: 'interrupted'}];
  assert.deepEqual(Array.from(context.statusMarkup(state), row => row.state), ['blocked']);
  state.data.workflows.pop();
  assert.equal(context.statusMarkup(state).length, 0);
});

test('sidebar keeps installed-team status on its own row and labels each group', () => {
  const team = {source_id: 'team'};
  const context = vm.createContext({
    rows: [
      {reference: team, name: 'Team', page_id: '1ateam00', work_states: {running: 2}},
      {reference: {source_id: 'installed'}, creator_reference: team, name: 'Installed', page_id: 'installed00', work_states: {attention: 1}},
    ],
    scope: () => 'library', catalogScope: 'library', current: () => null,
    referenceKey: ref => ref?.source_id, sidebarPins: () => [], catalogFailure: () => null,
    pageRoute: () => '/pipelines/1ateam00', document: {getElementById: () => null},
    RunTeamsHost: {}, esc: String, ICON: () => '',
    RunTeamsLocale: {register() {}, formatNumber: String, t: (_key, {count}, fallback) => count===undefined ? fallback : fallback.replace('{count}', count)},
  });
  context.window = context;
  vm.runInContext(fs.readFileSync('web/ui/work-status.js', 'utf8'), context);
  vm.runInContext(workspace.slice(workspace.indexOf(' function sidebarAvatar('), workspace.indexOf(' async function openFromLink(')), context);
  const view = context.sidebar({active: false}).markup;
  assert.match(view, /aria-describedby="rail-pipeline-status-1ateam00 rail-pipeline-status-1ateam00-reply"/);
  assert.match(view, /data-pipeline-row="team"[\s\S]*?title="2 项进行中"/);
  assert.match(view, /data-pipeline-row="installed"[\s\S]*?title="1 项待处理"/);
  assert.match(view, /data-work-status-icon="needs_human"/);
  assert.doesNotMatch(view, /data-status-notice/);
  assert.match(context.sidebarStatus('status', {running: 1, failed: 1, interrupted: 2}), /data-work-status-icon="blocked"/);
  assert.match(context.sidebarStatus('status', {needs_human: 1}), /data-work-status-icon="blocked"/);
  assert.match(context.sidebarStatus('status', {blocked: 1, interrupted: 2, running: 1}), /title="3 项需要协助, 1 项进行中"/);
  assert.match(context.sidebarStatus('status', {interrupted: 1, running: 1}), /data-work-status-icon="blocked"/);
  assert.match(context.sidebarStatus('status', {running: 1, ready: 1}), /data-work-status-icon="running"/);
  assert.match(context.sidebarStatus('status', {ready: 1}), /data-work-status-icon="ready"/);
  assert.equal(context.sidebarStatus('status', {paused: 1, completed: 1, canceled: 1}), '<span class="rail-pipeline-status" id="status" hidden></span>');
});

test('pipeline conversation status follows local and device questions independently of task status', () => {
  const team = {source_id: 'team'}, installed = {source_id: 'installed'};
  const slot = id => ({innerHTML: '', get firstElementChild() {
    const classes = this.innerHTML.match(/class="([^"]+)"/)?.[1].split(' ');
    return classes ? {classList: {contains: kind => classes.includes(kind)}} : null;
  },
    closest: () => ({dataset: {pipelineRow: id}})});
  const [active, other] = ['installed', 'team'].map(slot);
  const remote = {id: 25, last_message_id: 40, awaiting_reply: true, awaiting_user_input: false,
    context: {source_pipeline_workspace: installed}};
  let turns = [remote];
  const state = {};
  const context = vm.createContext({S: state, ICON: name => `<svg data-icon="${name}"></svg>`,
    rows: [{reference: installed, creator_reference: team}, {reference: team}],
    document: {querySelectorAll: () => [active, other]}, referenceKey: ref => ref?.source_id,
    RunTeamsHost: {session: {activityIdentity: () => 'library', activityKey: () => '', epoch: () => 'same'}},
    RunTeamsLocale: {apply() {}}, RunTeamsEmployeeDirectory: {pipelineChats: () => turns},
  });
  context.window = context;
  vm.runInContext(fs.readFileSync('web/ui/chat-activity.js', 'utf8'), context);
  vm.runInContext(workspace.slice(workspace.indexOf(' function syncSidebarReplyActivity('), workspace.indexOf(' const sidebarMotion=')), context);
  const update = panels => {
    context.RunTeamsChatActivity.sync(state, [], panels);
    context.syncSidebarReplyActivity(panels);
  };
  update([]);
  assert.equal(active.innerHTML, context.RunTeamsChatActivity.runningMarkup());
  assert.equal(other.innerHTML, '');
  remote.awaiting_user_input = true;
  turns.push({...remote, id: 26, awaiting_user_input: false, context: {source_pipeline_workspace: team}});
  update([]);
  assert.match(active.innerHTML, /rail-chat-status waiting.*title="等待你回复".*data-icon="question"/);
  assert.equal(other.innerHTML, context.RunTeamsChatActivity.runningMarkup());
  turns.reverse();
  update([]);
  assert.equal(active.innerHTML, context.RunTeamsChatActivity.waitingMarkup());
  assert.equal(other.innerHTML, context.RunTeamsChatActivity.runningMarkup());

  turns = [];
  const message = {role: 'bot', streaming: true};
  const panel = {id: 25, storage_scope: 'device', kind: 'general', context: remote.context, busy: true, messages: [message]};
  update([panel]);
  assert.match(active.innerHTML, /rail-chat-status running/);
  message.trace = {requests: [{status: 'pending'}]};
  update([panel]);
  assert.equal(active.innerHTML, context.RunTeamsChatActivity.waitingMarkup());
  panel.stopRequested = true;
  update([panel]);
  assert.equal(active.innerHTML, '');
  panel.stopRequested = false;
  message.trace.requests[0].status = 'answered';
  update([panel]);
  assert.equal(active.innerHTML, context.RunTeamsChatActivity.runningMarkup());

  panel.busy = false;
  Object.assign(message, {id: 41, streaming: false, failed: true});
  remote.awaiting_user_input = false;
  turns = [remote];
  update([panel]);
  assert.equal(active.innerHTML, '', 'A finished local reply supersedes the cached active turn');
  assert.equal(other.innerHTML, '');
});

test('sidebar applies shared motion to every visible status and releases detached icons', () => {
  const icon = state => ({state, getClientRects: () => [1]});
  const [bell, running, clock, failed, blocked] = ['needs_human', 'running', 'ready', 'failed', 'blocked'].map(icon);
  let visible = [bell, running, clock, failed, blocked];
  const mounted = [], stopped = [];
  const rail = {querySelectorAll: selector => selector==='[data-rail-status-owner]'?[]:visible};
  const context = vm.createContext({
    document: {hidden: false, getElementById: () => rail},
    getComputedStyle: () => ({visibility: 'visible'}),
    window: {RunTeamsWorkStatus: {mountMotion(node) {
      mounted.push(node.state);
      return node === blocked ? undefined : () => stopped.push(node.state);
    }}},
  });
  vm.runInContext(workspace.slice(workspace.indexOf(' const sidebarMotion='), workspace.indexOf(' async function openFromLink(')), context);
  context.syncSidebarMotion();
  context.syncSidebarMotion();
  assert.deepEqual(mounted, visible.map(node => node.state));
  visible = [running];
  context.syncSidebarMotion();
  assert.deepEqual(stopped, ['needs_human', 'ready', 'failed']);
  context.getComputedStyle = () => ({visibility: 'hidden'});
  context.syncSidebarMotion();
  assert.deepEqual(stopped, ['needs_human', 'ready', 'failed', 'running']);
  context.getComputedStyle = () => ({visibility: 'visible'});
  context.syncSidebarMotion();
  context.document.hidden = true;
  context.syncSidebarMotion();
  assert.deepEqual(stopped.slice(4), ['running']);
});

test('sidebar rotation keeps the employee description in sync across directory refreshes', () => {
  const description = {textContent:''};
  let hovered=false,reduced=false,tick,stopped=0;
  const row={closest:()=>null,matches:()=>hovered,querySelector:()=>description};
  const slide=(id,text)=>{
    const classes=new Set(['rail-task-slide']),attributes=new Map([['role','img']]);
    return {hidden:false,dataset:{railStatusId:id,railStatusText:text},attributes,
      classList:{add:key=>classes.add(key),remove:key=>classes.delete(key),contains:key=>classes.has(key)},
      hasAttribute:key=>attributes.has(key),removeAttribute:key=>attributes.delete(key),
      setAttribute:(key,value)=>attributes.set(key,value)};
  };
  let slides=[slide('failed','Blocked task'),slide('running','Active task')];
  const slot={dataset:{railStatusOwner:'employee-list:team'},closest:()=>row,
    querySelectorAll:()=>slides,getClientRects:()=>[1]};
  const rail={querySelectorAll:selector=>selector==='[data-rail-status-owner]'?[slot]:[]};
  const context=vm.createContext({
    document:{hidden:false,getElementById:()=>rail},getComputedStyle:()=>({visibility:'visible'}),
    matchMedia:()=>({matches:reduced}),
    setInterval:callback=>{tick=callback;return 1;},clearInterval:()=>stopped++,
    window:{RunTeamsWorkStatus:{}},
  });
  vm.runInContext(workspace.slice(workspace.indexOf(' const sidebarMotion='),workspace.indexOf(' const cardMotion=')),context);
  context.syncSidebarMotion();
  assert.equal(description.textContent,'Blocked task');
  tick();
  assert.equal(description.textContent,'Active task');
  assert.deepEqual(slides.map(item=>item.hidden),[false,false]);
  assert.equal(slides[0].attributes.get('aria-hidden'),'true');
  assert.equal(slides[1].attributes.has('aria-hidden'),false);
  assert.ok(slides[0].classList.contains('is-leaving'));
  assert.ok(slides[1].classList.contains('is-entering'));
  context.finishSidebarSlide({target:slides[0],animationName:'header-status-out'});
  context.finishSidebarSlide({target:slides[1],animationName:'header-status-in'});
  assert.deepEqual(slides.map(item=>item.hidden),[true,false]);
  slides=[slide('failed','Blocked task'),slide('running','Updated active task')];
  context.syncSidebarMotion();
  assert.equal(description.title,'Updated active task');
  hovered=true;
  tick();
  assert.deepEqual(slides.map(item=>item.hidden),[true,false]);
  hovered=false;
  reduced=true;
  tick();
  assert.deepEqual(slides.map(item=>item.hidden),[false,true]);
  assert.ok(slides.every(item=>!item.classList.contains('is-entering')&&!item.classList.contains('is-leaving')));
  context.document.hidden=true;
  context.syncSidebarMotion();
  assert.equal(stopped,1);
});

test('board starts shared status motion only on visible cards and disposes it when they leave', () => {
  const bell = {state: 'needs_human'}, clock = {state: 'ready'};
  let icons = [bell, clock], report;
  const observed = new Set(), mounted = [], stopped = [];
  const context = vm.createContext({
    document: {hidden: false, getElementById: () => ({querySelectorAll: () => icons})},
    IntersectionObserver: class {
      constructor(callback) { report = callback; }
      observe(icon) { observed.add(icon); }
      unobserve(icon) { observed.delete(icon); }
    },
    window: {RunTeamsWorkStatus: {mountMotion(icon) {
      mounted.push(icon);
      return () => stopped.push(icon);
    }}},
  });
  vm.runInContext(workspace.slice(workspace.indexOf(' const cardMotion='), workspace.indexOf(' async function openFromLink(')), context);
  context.syncCardMotion();
  assert.deepEqual([...observed], [bell, clock]);
  assert.deepEqual(mounted, []);
  report([{target: bell, isIntersecting: true}, {target: clock, isIntersecting: false}]);
  context.syncCardMotion();
  assert.deepEqual(mounted, [bell]);
  report([{target: bell, isIntersecting: false}, {target: clock, isIntersecting: true}]);
  assert.deepEqual(stopped, [bell]);
  assert.deepEqual(mounted, [bell, clock]);
  icons = [bell];
  context.syncCardMotion();
  report([{target: clock, isIntersecting: true}]);
  assert.deepEqual(stopped, [bell, clock]);
  assert.deepEqual(mounted, [bell, clock]);
  context.syncCardMotion(true);
  assert.equal(observed.size, 0);
});

test('paused and failed records show their own execution previews', async () => {
  const reference = {source_id: 'pipeline'};
  const workspace = {reference, data: {workflows: [
    {id: 1, state: 'paused'}, {id: 2, state: 'failed', summary: 'Older task summary'},
    {id: 3, state: 'completed', summary: 'Submitted result'}, {id: 4, state: 'failed'},
    {id: 5, state: 'paused', summary: 'Saved progress'},
  ]}};
  const selection = {type: 'source-pipeline', id: 'settings', activityExpanded: true};
  const attempts = new Map([
    [1, [{id: 3, state: 'completed', output_json: {summary: 'Latest completed step'}},
      {id: 4, state: 'failed', failure_reason: 'Previous failure'}]],
    [2, [{id: 7, state: 'failed', failure_reason: 'Connection interrupted'},
      {id: 6, state: 'completed', output_json: {summary: 'Previous success'}}]],
    [4, [{id: 8, state: 'failed', output_json: {issues: ['请查看原工作对话。']}}]],
  ]);
  const requests = [];
  const replies = new Map();
  let paints = 0;
  const context = vm.createContext({
    window: {addEventListener() {}}, S: {sel: selection}, render() { paints++; }, esc: String, ICON: () => '', renderMarkdown: String,
    workRecordStateCopy: value => ({key: 'state.' + value, label: value}), coreWorkflowStateClass: String,
    RunTeamsSourcePipelines: {
      taskWorkspace: () => workspace, referenceKey: ref => ref.source_id,
      request(action, {workflow_id: id}) {
        assert.equal(action, 'work');
        requests.push(id);
        return new Promise(resolve => replies.set(id, () => resolve({pipeline_reference: reference, workflow: {
          id, state: workspace.data.workflows.find(row => row.id === id).state, employee_runs: attempts.get(id),
        }})));
      },
    },
  });
  vm.runInContext(fs.readFileSync('web/ui/work-records.js', 'utf8'), context);
  const records = context.window.RunTeamsWorkRecords;
  let rows;
  function draw(){
    rows=records.taskResults(workspace.data.workflows,reference).results;
    records.activityPreviews(selection,workspace,rows);
  }
  const row = id => records.rowMarkup(rows.find(item => item.workflow_id === id),'open()');
  draw();
  assert.deepEqual(requests, [4, 2, 1]);
  replies.get(1)();
  replies.get(4)();
  await new Promise(setImmediate);
  assert.equal(selection.data, undefined);
  assert.equal(paints, 0);
  replies.get(2)();
  await new Promise(setImmediate);
  assert.equal(paints, 1);
  draw();
  assert.match(row(1), /上次进展：Latest completed step/);
  assert.match(row(2), /Connection interrupted/);
  assert.doesNotMatch(row(2), /Older task summary|Previous success/);
  assert.match(row(3), /Submitted result/);
  assert.doesNotMatch(row(4), /result-delivery-conclusion/);
  assert.match(row(5), /上次进展：Saved progress/);

  draw();
  assert.match(row(1), /上次进展：Latest completed step/);
  assert.deepEqual(requests, [4, 2, 1]);
  workspace.data.workflows[0] = {id: 1, state: 'running'};
  draw();
  assert.doesNotMatch(row(1), /Latest completed step/);
});

test('a linked employee follows the live directory name without mutating the pinned role', () => {
  const {state} = fixture();
  const row = state.data.pipeline.positions[0];
  Object.assign(row, {name:'Historical label', employee_ref:'author'});
  state.data.linked_employees = {author:'team-a/employee.json'};
  const entry = {reference:'team-a/employee.json', record:{name:'Current'}};
  const directory = {referenceKey:String, references:item=>[item.reference],
    current:()=>[{reference:'team-b/employee.json',record:{name:'Wrong'}}, entry]};
  const env = {window:{addEventListener(){}, RunTeamsEmployeeDirectory:directory},
    RunTeamsConfigurationFields:{bindCredentialEditor(){}}};
  vm.runInNewContext(panels, env);
  const {columns} = env.window.RunTeamsSourcePipelinePanels;
  assert.equal(columns(state)[0].name, 'Current');
  entry.record.name = 'Renamed';
  assert.equal(columns(state)[0].name, 'Renamed');
  assert.equal(row.name, 'Historical label');
  assert.equal(columns(state)[1].key, 'done');
});

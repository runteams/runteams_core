const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function fixture() {
  const context = vm.createContext({
    window: {addEventListener() {}}, S: {sel: null},
    document: {addEventListener() {}, getElementById: () => null}, requestAnimationFrame() {},
    esc: value => String(value ?? ''), ICON: () => '', renderMarkdown: String,
    workspaceAccountCacheToken: () => 'owner', _workspaceBusinessGeneration: 1, workspaceDeviceStorageScope: () => 'library',
    workRecordStateCopy: value => ({key: 'state.' + value, label: value}), coreWorkflowStateClass: value => value,
    detailDrawerHeading: (title, description, metadata, details) => `<h2>${title}</h2>${metadata}${details}`,
    RunTeamsAssetOverview: {backMarkup: () => ''},
    detailDrawerHeader: (heading, className, actions, back) => heading + back + actions,
    detailDrawerShell: options => options, detailDrawerActions: actions => `<actions>${actions}</actions>`,
    RunTeamsSkeletons: {shapes: {line: kind => `<span class="skeleton-block route-sk-${kind}"></span>`}, region: () => 'loading body'},
    RunTeamsEmployeeDrawerHeader: {section: options => `<section id="${options.id}">${options.title}${options.body}</section>`},
    ResizeObserver: class {},
    RunTeamsLoadFailure: {markup: options => 'retry:' + options.retry},
  });
  vm.runInContext(fs.readFileSync('web/ui/employee-drawer-header.js', 'utf8'), context);
  context.RunTeamsEmployeeDrawerHeader = {...context.window.RunTeamsEmployeeDrawerHeader,...context.RunTeamsEmployeeDrawerHeader};
  vm.runInContext(fs.readFileSync('web/ui/work-status.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('web/ui/work-records.js', 'utf8'), context);
  return {context, ui: context.window.RunTeamsWorkRecords};
}

function task(state, runs = []) {
  return {type: 'core-workflow', id: 42, workflow: {id: 42, state,
    task: {title: 'Original task', payload_json: {objective: 'Original instructions'}},
    snapshot_json: {schema: 'runteams.employee-chat-work/v1', work_chat_id: 7}, employee_runs: runs, artifacts: []}};
}

test('opening an execution by keyboard and returning while it loads restores the original control', async () => {
  const {context, ui} = fixture();
  const reference = {source_id: 'pipeline'};
  const parent = {type: 'source-pipeline', id: 'work', workflow: {id: 42,
    snapshot_json: {pipeline_work: {reference}}, employee_runs: [{id: 7}]}};
  let finishRead;
  const doc = context.document;
  const button = key => ({dataset: {attemptFocus: key}, getClientRects: () => [1], focus() { doc.activeElement = this; }});
  const entry = button('record-7'), back = button('back-7');
  doc.body = {}; doc.activeElement = entry;
  doc.querySelector = selector => selector.includes('"back-7"') ? back : entry;
  Object.assign(context, {
    S: {sel: parent}, CSS: {escape: String}, location: {pathname: '/pipelines/test', search: '', hash: ''},
    selectDetailWorkspace(selection) { context.S.sel = selection; }, setAppUrl() {},
    render() { doc.activeElement = doc.body; },
    RunTeamsSourcePipelines: {taskWorkspace: () => ({reference}), referenceKey: ref => ref.source_id,
      request: () => new Promise(resolve => { finishRead = resolve; }), refreshOpenWork() {}},
  });
  const pending = ui.openAttempt(7);
  assert.equal(doc.activeElement, back);
  ui.returnFromAttempt();
  assert.equal(context.S.sel, parent);
  assert.equal(doc.activeElement, entry);
  const elsewhere = {}; doc.activeElement = elsewhere;
  finishRead({workflow: parent.workflow});
  await pending;
  ui.focusAttemptControl('record-7');
  assert.equal(doc.activeElement, elsewhere);
});

test('when a running execution moves into history, focus follows its row or the control that reveals it', () => {
  const {context, ui} = fixture();
  const doc = context.document;
  const control = () => ({visible: true, getClientRects() { return this.visible ? [1] : []; },
    focus() { doc.activeElement = this; }});
  const row = control(), earlier = control(), heading = control();
  row.closest = () => ({querySelector: selector => selector === '[data-execution-toggle]' ? earlier : heading});
  doc.querySelector = selector => selector.endsWith('[data-attempt-id="7"]') ? row : null;
  context.S = {sel: {workflow: {id: 42}}}; context.CSS = {escape: String}; doc.body = {};
  for (const target of [row, earlier, heading]) {
    doc.activeElement = doc.body;
    ui.focusAttemptControl('current-7');
    assert.equal(doc.activeElement, target);
    target.visible = false;
  }
});

test('independent and pipeline tasks use the same task shell while loading', () => {
  const {context, ui} = fixture();
  const independent = ui.employeeTaskDrawer({type: 'core-workflow', id: 42, loading: true, recordTitle: 'Original task'});
  const panels = fs.readFileSync('web/ui/source-pipeline-panels.js', 'utf8');
  Object.assign(context, {
    RunTeamsSourcePipelines: {taskWorkspace: () => ({})},
    RunTeamsWorkRecords: ui,
    RunTeamsConfigurationFields: {bindCredentialEditor() {}},
  });
  vm.runInContext(panels, context);
  const pipeline = context.window.RunTeamsSourcePipelinePanels.workDrawer({type: 'source-pipeline', id: 'work', workflowId: 42, loading: true, recordTitle: 'Original task'});
  assert.equal(independent.className, pipeline.className);
  assert.equal(independent.bodyClass, pipeline.bodyClass);
  assert.equal(independent.attrs, pipeline.attrs);
  for(const view of [independent,pipeline]){
    assert.match(view.header,/<header class="detail-drawer-identity">[^]*<h2 title="Original task">Original task<\/h2>/);
    assert.match(view.header,/task-loading-meta" aria-hidden="true"/);
  }
  assert.match(independent.header,/detail-drawer-identity-icon" aria-hidden="true"><span class="av skeleton-block"/);
  assert.match(pipeline.header,/detail-drawer-identity-icon" aria-hidden="true"><\/span>/);
  const unknown=ui.employeeTaskDrawer({type:'core-workflow',id:43,loading:true});
  assert.match(unknown.header,/<h2 title=""><span class="skeleton-block route-sk-name"/);
  assert.doesNotMatch(unknown.header,/未命名工作/);
  assert.equal(independent.body, pipeline.body);
});

test('a completed independent task shows the latest result with no conversation or continue action', () => {
  const {ui} = fixture();
  const selection = task('completed', [
    {id: 1, state: 'completed', output_json: {summary: 'Older result'}},
    {id: 2, state: 'completed', output_json: {summary: 'Current result'}},
  ]);
  const view = ui.employeeTaskDrawer(selection);
  assert.match(view.className, /unified-task-detail-drawer/);
  assert.match(view.body, /source-work-context.*Current result/);
  assert.match(view.header, /class="detail-drawer-identity-icon"[^]*<h2 title="Original task">Original task<\/h2>[^]*class="detail-drawer-identity-meta detail-drawer-inline-row"[^]*class="work-record-meta source-work-progress"[^]*<\/div><button[^>]*aria-expanded="false" aria-controls="task-description-42"/);
  assert.match(view.header, /aria-label="任务说明" title="任务说明"/);
  assert.doesNotMatch(view.header, /<span data-app-i18n="pipelineWork.objective"/);
  assert.match(view.header, /id="task-description-42" hidden[^]*Original instructions/);
  assert.doesNotMatch(view.body, /pipelineWork.objective|Original instructions/);
  selection.workSections = {objective:true};
  const expanded = ui.employeeTaskDrawer(selection);
  assert.match(expanded.header, /aria-expanded="true" aria-controls="task-description-42"/);
  assert.doesNotMatch(expanded.header, /id="task-description-42" hidden/);
  delete selection.workflow.task.payload_json.objective;
  assert.doesNotMatch(ui.employeeTaskDrawer(selection).header, /task-description-42/);
  assert.doesNotMatch(view.body, /查看对话|继续处理|确认并继续|continueEmployeeTask/);
});

test('task headers and drawers share the status icon rules', () => {
  const {context, ui} = fixture();
  context.ICON = name => `<svg><use href="#i-${name}"></use></svg>`;
  context.window.matchMedia = () => ({matches: false, addEventListener() {}});
  vm.runInContext(fs.readFileSync('web/ui/header-status.js', 'utf8'), context);
  const header = context.window.RunTeamsHeaderStatus;
  const status = context.window.RunTeamsWorkStatus;
  const indicator = status.icon('running',{animated:true});
  assert.equal((indicator.match(/<circle /g) || []).length, 9);
  assert.match(indicator, /aria-hidden="true"/);
  for (const [state, glyph] of Object.entries({needs_approval:'bell', needs_human:'bell', blocked:'alert',
    interrupted:'alert', failed:'octagon-alert', ready:'clock', waiting_retry:'refresh', paused:'pause'})) {
    assert.ok(status.icon(state).includes(`href="#i-${glyph}"`));
    assert.ok(header.markup('team', [{state, text: 'Review'}]).includes(status.icon(state)));
  }
  const attributes = new Set();
  const stopFailureMotion = status.mountMotion({dataset: {workStatusIcon: 'failed'},
    setAttribute: name => attributes.add(name), removeAttribute: name => attributes.delete(name)});
  assert.ok(attributes.has('data-work-status-animated'));
  stopFailureMotion();
  assert.equal(attributes.size, 0);
  assert.equal(status.icon('completed'), '');
  assert.ok(header.markup('team', [{state: 'running', text: 'Review'}]).includes(status.icon('running')));
  assert.ok(ui.employeeTaskDrawer(task('running')).header.includes(indicator));
  assert.ok(!ui.employeeTaskDrawer(task('paused')).header.includes(indicator));

  const panels = fs.readFileSync('web/ui/source-pipeline-panels.js', 'utf8');
  context.RunTeamsWorkRecords = ui;
  context.workLabel = (_key, fallback) => fallback;
  vm.runInContext(panels.slice(panels.indexOf('function workProgress('), panels.indexOf('function taskReportDelivery(')), context);
   const workflow = {state: 'running', cursor_key: 'review'};
  const metadata = context.workProgress({workflow}, workflow, '', null);
  assert.ok(metadata.includes(indicator));
  assert.ok(metadata.includes('data-app-i18n="state.running">running</span>'+indicator));
  assert.ok(!context.workProgress({workflow}, {...workflow, state: 'completed'}, '', null).includes(indicator));
});

test('task progress shows employee updates and questions without appending tool status', () => {
  const {context, ui} = fixture();
  context.agentWorkTextVisible = () => true;
  context.window.RunTeamsLocale = {t: (_key, vars, fallback) => fallback.replace('{step}', vars.step ?? '')};
  const run = {state: 'running', live_activity: {notes: ['正在复核样本。'],
    steps: [{kind: 'command', status: 'running'}, {kind: 'search', status: 'completed'}]}};
  assert.equal(ui.liveActivityMarkup(run, true), '<p>正在复核样本。</p>');
  assert.match(ui.liveActivityMarkup(run), /命令进行中/);
  run.live_activity.notes = [];
  assert.equal(ui.liveActivityMarkup(run, true), '');
  run.live_activity.questions = ['要复核哪一个样本？'];
  assert.equal(ui.liveActivityMarkup(run, true), '<p>要复核哪一个样本？</p>');
});

test('failed execution rows preserve diagnostic identifiers and Windows filenames in the preview and tooltip', () => {
  const {ui} = fixture();
  const reason = String.raw`Missing approval_request in C:\QA_资料\工单#2\*.json`;
  const run = {id: 17, state: 'failed', failure_reason: reason};
  const row = ui.attemptsMarkup({snapshot_json: {}}, [run]);
  assert.ok(row.includes(`title="${reason}">${reason}</span>`));
});

test('pipeline attempt titles preserve the original recorded text', () => {
  const {ui} = fixture();
  const work = {id:42,task:{title:'Translate',payload_json:{context:{project_name:'Travel'}}},
    snapshot_json:{pipeline_work:{}}};
  const attempt={id:17,state:'completed',output_json:{title:'Travel · Review translations',summary:'Five items passed.'}};
  const row=ui.attemptsMarkup(work,[attempt]);
  assert.match(row,/<b title="Travel · Review translations">Travel · Review translations<\/b>/);
  assert.doesNotMatch(row,/work-record-project/);
  attempt.output_json.title='Checklist · Review translations';
  assert.match(ui.attemptsMarkup(work,[attempt]),/>Checklist · Review translations<\/b>/);
});

test('interrupted execution rows show the detail empty state or the saved report description', () => {
  const {context, ui} = fixture();
  const work = {id: 42, snapshot_json: {}};
  const run = {id: 17, state: 'interrupted', output_json: {summary: ''}};
  assert.match(ui.attemptsMarkup(work, [run]), /result-delivery-conclusion[^>]*>这项工作还没有汇报。<\/span>/);
  context.window.RunTeamsLocale = {t: (key, vars, fallback) => key === 'workRecordDetail.noReport' ? 'There’s no report for this work yet.' : fallback};
  assert.match(ui.attemptsMarkup(work, [run]), /result-delivery-conclusion[^>]*>There’s no report for this work yet\.<\/span>/);
  const report = {id: 3, purpose: 'document', name: '审计汇报', meta_json: {work_report: {workflow_id: 42, employee_run_id: 17}}};
  assert.match(ui.attemptsMarkup(work, [{...run, artifacts: [report]}]), /result-delivery-conclusion[^>]*>审计汇报<\/span>/);
});

test('execution badges follow the current team’s position names and preserve retired positions', () => {
  const {context, ui} = fixture();
  const reference = {source_id: 'audit-team'};
  const original = [{key: 'review', name: '旧复核岗位'}, {key: 'audit', name: '旧审计岗位'}];
  const work = {id: 42, snapshot_json: {pipeline_work: {reference, asset: {pipeline: {positions: original}}}},
    events: [{type: 'workflow.routed', data_json: {employee_run_id: 17, from: 'review', to: 'audit', when: 'revise'}}]};
  const run = {id: 17, position_key: 'review', state: 'completed', employee_name: '复核员工',
    input_json: {pipeline_work: work.snapshot_json.pipeline_work}, output_json: {title: '复核完成'}};
  const workspace = {reference, data: {pipeline: {positions: [
    {key: 'review', name: '审计独立复核'}, {key: 'audit', name: '本地化审计'},
  ]}}};
  context.window.RunTeamsSourcePipelines = {taskWorkspace: () => workspace, referenceKey: ref => ref?.source_id};

  const row = ui.attemptsMarkup(work, [run]);
  assert.match(row, /work-record-role" title="审计独立复核">审计独立复核/);
  assert.match(row, /已退回本地化审计/);
  assert.doesNotMatch(row, /旧复核岗位|复核员工/);
  const overview = {execution_position: {key: 'review', name: '旧复核岗位'}};
  assert.equal(ui.overviewExecutionRole(overview, reference), '审计独立复核');
  assert.equal(ui.overviewExecutionRole({contributions:[run]},reference), '审计独立复核');
  assert.equal(ui.overviewExecutionRole({contributions:[]}), '');
  workspace.data.pipeline.positions.shift();
  assert.match(ui.attemptsMarkup(work, [run]), /work-record-role" title="旧复核岗位"/);
  assert.equal(ui.overviewExecutionRole(overview, reference), '旧复核岗位');
  workspace.reference = {source_id: 'other-team'};
  assert.match(ui.attemptsMarkup(work, [run]), /已退回旧审计岗位/);
  assert.doesNotMatch(ui.attemptsMarkup(work, [{...run, position_key: 'missing', input_json: {}}]), /复核员工/);
  assert.match(ui.attemptsMarkup({snapshot_json: {}}, [{...run, input_json: {}}]), /work-record-role" title="复核员工"/);
});

test('failed task diagnostics preserve literal text instead of passing paths through Markdown', () => {
  const {context, ui} = fixture();
  context.renderMarkdown = value => '[Markdown] ' + value;
  context.esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const reason = String.raw`Missing C:\输入 QA\_待复核_\工单 #2.json` + '\nExpected <input> & metadata';
  const view = ui.employeeTaskDrawer(task('failed', [{id: 17, state: 'failed', failure_reason: reason}]));
  const escaped = context.esc(reason);
  assert.ok(view.body.includes('<p class="work-record-failure-reason">' + escaped + '</p>'));
  assert.ok(!view.body.includes('[Markdown] ' + reason));
});

test('formatted execution previews use the Markdown reader’s plain text, including punctuation within code', () => {
  const {context, ui} = fixture();
  const path = String.raw`C:\输入 QA\_待复核_\工单 #2.json`;
  const summary = '**已读入** `' + path + '`';
  context.renderMarkdown = (source, options) => {
    assert.equal(source, summary);
    assert.equal(options.plainText, true);
    return '已读入 ' + path;
  };
  const run = {id: 18, state: 'completed', work_name: '读取文件', output_json: {summary}};
  const row = ui.attemptsMarkup({snapshot_json: {}}, [run]);
  assert.ok(row.includes('title="已读入 ' + path + '">已读入 ' + path + '</span>'));
});

test('pipeline execution badges follow the recorded result regardless of column order', () => {
  const {ui} = fixture();
  const positions = [
    {key: 'design', name: '能量提示物设计'},
    {key: 'review', name: '免费审稿'},
    {key: 'script', name: '口播稿生成器'},
  ];
  const run = {id: 17, position_key: 'review', state: 'completed', output_json: {}};
  const snapshot_json = {pipeline_work: {asset: {pipeline: {positions}}}};
  const badge = (to, when) => {
    const events = to ? [{type: 'workflow.routed', data_json: {employee_run_id: 17, from: 'review', to, when}}] : [];
    return ui.attemptsMarkup({snapshot_json, events}, [run]);
  };

  assert.match(badge('design', 'outcome:locked'), /data-work-state="handed_off"[^>]*>已交接<\/span>/);
  assert.match(badge('script', 'outcome:revise'), /data-work-state="returned"[^>]*>已退回口播稿生成器<\/span>/);
  assert.match(badge('script', 'completed'), /data-work-state="handed_off"/);
  assert.match(badge('script', 'revise'), /data-work-state="returned"/);
  assert.match(badge('abandoned', 'outcome:rejected'), /data-work-state="completed"/);
  assert.match(badge(), /data-work-state="completed"/);
});

test('running and waiting independent tasks expose only their actual supported actions', () => {
  const {ui} = fixture();
  const running = ui.employeeTaskDrawer(task('running', [{id: 1, state: 'running', output_json: {}}]));
  assert.match(running.body, /cancelCoreWorkflow\(42/);
  assert.doesNotMatch(running.body, /等待员工发出首条工作进展|等待员工开始工作|continueEmployeeTask|确认并继续/);
  const waiting = ui.employeeTaskDrawer(task('needs_human', [{id: 1, state: 'needs_human', output_json: {issues: ['Need source material']}}]));
  assert.match(waiting.body, /Need source material/);
  assert.match(waiting.body, /continueEmployeeTask/);
  assert.doesNotMatch(waiting.body, /source_pipeline_choice|确认并继续|cancelCoreWorkflow/);
});

test('task title offers Pause or Resume only once the current transition settles', () => {
  const {ui} = fixture();
  const selection = task('running');
  const draw = () => ui.employeeTaskDrawer(selection);
  assert.match(draw().header, /detail-drawer-identity-action[^]*controlTask\('pause'\)/);
  selection.workflow.state = 'paused';
  selection.workflow.snapshot_json.task_pause = {settling: true};
  assert.match(draw().header, /正在暂停/);
  assert.doesNotMatch(draw().header, /class="btn sm task-title-control/);
  selection.workflow.snapshot_json.task_pause.settling = false;
  assert.match(draw().header, /controlTask\('resume'\)/);
  selection.workflow.state = 'ready';
  selection.workflow.snapshot_json.task_resume_pending = true;
  assert.match(draw().header, /正在恢复工作/);
  assert.doesNotMatch(draw().header, /class="btn sm task-title-control/);
});

test('a team-paused board card resumes the team from the execution footer and hides the action during transitions', () => {
  const {context,ui} = fixture();
  const team = {data:{runtime:{status:'paused'},pipeline:{positions:[],states:[]}},flowStates:{42:{}}};
  const selection = task('paused');
  Object.assign(selection,{type:'source-pipeline',id:'work',workflowId:42});
  Object.assign(selection.workflow.snapshot_json,{pipeline_work:{},pipeline_pause:{previous_state:'ready'}});
  selection.workflow.stop_detail = {kind:'team_paused'};
  selection.workflow.task.payload_json.context = {project_name:'RunTeams Core'};
  context.S.sel = selection;
  Object.assign(context,{
    RunTeamsSourcePipelines:{taskWorkspace:()=>team,taskCardControl:()=>({})},
    RunTeamsWorkRecords:ui,RunTeamsConfigurationFields:{bindCredentialEditor() {}},
  });
  vm.runInContext(fs.readFileSync('web/ui/source-pipeline-panels.js','utf8'),context);
  context.RunTeamsSourcePipelinePanels = context.window.RunTeamsSourcePipelinePanels;
  const draw = () => context.RunTeamsSourcePipelinePanels.workDrawer(selection);
  const paused = draw();
  assert.match(paused.body,/source-work-state-control[^>]*control\('start'\)[^>]*aria-label="继续运行团队"[^>]*>[^]*?>paused<\/span>/);
  assert.match(paused.header, /<h2 title="Original task">Original task<\/h2>[^]*source-work-objective[^]*Original instructions/);
  assert.doesNotMatch(paused.header, /RunTeams Core|control\('start'\)|task-description-42/);
  assert.match(paused.body, /source-work-project[^]*RunTeams Core/);
  assert.doesNotMatch(paused.body,/source-work-role|<time[^>]*>11:30/);
  team.controlPending = {action:'start'};
  team.controlBusy = 'submitting';
  assert.match(draw().body,/正在恢复工作/);
  assert.doesNotMatch(draw().body,/source-work-state-control/);
  team.controlBusy = false;
  team.controlPending = null;
  team.data.runtime.status='running';
  for(const state of ['ready','running']){
    team.data.runtime.workflows=[{id:42,state}];
    assert.match(draw().body,/正在恢复工作/);
    assert.doesNotMatch(draw().body,/source-work-state-control/);
  }
  team.data.runtime.workflows=[{id:42,state:'paused'},{id:43,state:'running'}];
  assert.doesNotMatch(draw().body,/正在恢复工作/);
  team.data.runtime.status = 'pausing';
  assert.match(draw().body,/正在暂停/);
  assert.doesNotMatch(draw().body,/source-work-state-control/);
  team.data.runtime.status='running';
  team.data.runtime.applied_revision='active';team.data.runtime.positions=[];
  selection.workflow.snapshot_json.pipeline_work.position_key='removed';
  for(const status of ['running','paused']){
    team.data.runtime.status=status;
    const retired=draw();
    assert.match(retired.body,/原岗位已移除/);
    assert.doesNotMatch(retired.body,/团队已暂停/);
    assert.doesNotMatch(retired.body,/source-work-state-control/);
  }
  team.data.runtime.status='pausing';team.data.runtime.positions=[{kind:'employee',key:'removed'}];
  selection.workflow.state='running';
  assert.match(draw().body,/正在暂停/);
  assert.doesNotMatch(draw().body,/source-work-state-control/);
  team.data.runtime.status='running';
  team.controlBusy='submitting';team.controlPending={action:'pause'};
  assert.match(draw().body,/正在暂停/);
  assert.doesNotMatch(draw().body,/source-work-state-control/);
  team.controlBusy=false;team.controlPending=null;
  selection.workflow.state='interrupted';selection.workflow.can_continue_execution=true;
  const interrupted=draw();
  assert.match(interrupted.body,/source-work-state-control[^>]*flow\('continue'\)[^>]*data-stage-recovery[^]*?>interrupted<\/span>/);
  assert.doesNotMatch(interrupted.header,/flow\('continue'\)/);
  team.flowStates[42]={busy:'submitting',pending:{action:'continue'}};
  assert.match(draw().body,/正在恢复工作/);
  assert.doesNotMatch(draw().body,/source-work-state-control/);
  assert.doesNotMatch(draw().body,/flow\('continue'\)/);
  team.flowStates[42]={};selection.workflow.can_continue_execution=false;
  selection.workflow.state='ready';selection.workflow.snapshot_json.employee_followup={action:'continue_work'};
  assert.match(draw().body,/正在恢复工作/);
  assert.doesNotMatch(draw().body,/source-work-state-control/);

});

test('an outdated independent task read cannot replace a newer selection', async () => {
  const {context, ui} = fixture();
  const selection = task('running');selection.employeeTask = true;
  context.S.sel = selection;ui.employeeTaskDrawer(selection);
  let finish;
  context.api = () => new Promise(resolve => {finish = resolve;});
  const pending = ui.refreshEmployeeTask(selection);
  const next = context.S.sel = {type: 'employee-configuration'};
  finish({...selection.workflow, state: 'completed'});
  await pending;
  assert.equal(context.S.sel, next);
  assert.equal(selection.workflow.state, 'running');
});

test('reopening a report reuses its saved version and loads a newer one when available', async () => {
  const {context, ui} = fixture();
  const html = fs.readFileSync('web/index.html', 'utf8');
  const report = {id: 1, revision: 2, document_key: 'report'};
  const data = () => ({results: [{key: 'report-1', report_document: {...report}}]});
  const selection = context.S.sel = {type: 'core-results', scope: {employee_id: 1},
    status: 'ready', resultKey: 'report-1', data: data()};
  const reads = [];
  const paints = [];
  Object.assign(context, {
    URL, location: {href: 'http://localhost/chats/1'}, RunTeamsWorkRecords: ui,
    RunTeamsEmployeeDirectory: {forPanel: () => ({record: {id: 1}}), employeePanel: () => true, panelReference: () => null},
    selectDetailWorkspace: value => {context.S.sel = value;},
    appRouteLocation: () => new URL(context.location.href), setAppUrl() {}, scheduleResultActionProgress() {},
    closeContextResults() {context.S.sel = null;},
    render() {paints.push(selection.reportDocuments?.[1]?.status);},
    async api(path) {
      reads.push(path);
      return path.startsWith('/api/core/results?') ? data() : {...report, content: 'Saved report'};
    },
  });
  context.S.conversationPanel = {id: 1};
  context.document.querySelector = () => null;
  vm.runInContext(html.slice(html.indexOf('let _contextResultsSequence='), html.indexOf('function revealContextResultReference(')), context);
  await ui.loadReport(selection);
  reads.length = 0;
  paints.length = 0;

  await ui.toggle();
  await ui.toggle();
  assert.equal(context.S.sel, selection);
  assert.deepEqual(reads, ['/api/core/results?employee_id=1']);
  assert.ok(paints.every(status => status === 'ready'));

  report.revision = 3;
  await ui.toggle();
  await ui.toggle();
  assert.equal(selection.reportDocuments[1].doc.revision, 3);
  assert.equal(reads.filter(path => path === '/api/core/documents/1').length, 1);
});

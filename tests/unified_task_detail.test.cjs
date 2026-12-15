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
  vm.runInContext(fs.readFileSync('web/ui/empty-states.js', 'utf8'), context);
  context.RunTeamsEmptyStates = context.window.RunTeamsEmptyStates;
  vm.runInContext(fs.readFileSync('web/ui/work-status.js', 'utf8'), context);
  vm.runInContext(fs.readFileSync('web/ui/work-records.js', 'utf8'), context);
  return {context, ui: context.window.RunTeamsWorkRecords};
}

function task(state, runs = []) {
  return {type: 'core-workflow', id: 42, workflow: {id: 42, state, task_control_action:state==='running'?'pause':null,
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

test('an open run can finish while its draft report is still loading', async () => {
  const {context, ui} = fixture();
  const reference = {source_id: 'pipeline'};
  const documents = [];
  const run = (state, revision) => ({
    id: 7, state, output_json: {summary: 'Reviewed'},
    artifacts: [{id: 12, name: 'Run report', purpose: 'document', meta_json: {
      revision, document_key: 'report',
      work_report: {schema: 'runteams.work-report/v1', workflow_id: 42, employee_run_id: 7},
    }}],
  });
  const stage = (state, revision) => ({
    id: 42, state, snapshot_json: {pipeline_work: {reference}},
    employee_runs: [run(state, revision)],
  });
  let work = stage('running', 1);
  Object.assign(context, {
    location: {pathname: '/pipelines/test', search: '', hash: ''},
    render() {}, selectDetailWorkspace: selection => { context.S.sel = selection; },
    api() { return new Promise(resolve => documents.push(resolve)); },
    RunTeamsSourcePipelines: {
      taskWorkspace: () => ({reference}), referenceKey: value => value.source_id,
      request: async () => ({workflow: work}), retainActivity() {},
    },
  });
  context.document.querySelector = () => null;
  context.S.sel = {type: 'source-pipeline', id: 'work', workflow: work};
  await ui.openAttempt(7);
  const selection = context.S.sel;
  assert.equal(selection.readingAttempt, false);
  assert.equal(selection.reportDocuments[12].status, 'loading');

  work = stage('completed', 2);
  await ui.refreshOpenAttempt();
  assert.equal(selection.data.results[0].state, 'completed');
  assert.equal(documents.length, 2);
  documents[1]({document_key: 'report', revision: 2, content: 'Final report'});
  await Promise.resolve();
  documents[0]({document_key: 'report', revision: 1, content: 'Old draft'});
  await Promise.resolve();
  assert.equal(selection.reportDocuments[12].doc.content, 'Final report');
});

test('independent and pipeline tasks use the same task shell while loading', () => {
  const {context, ui} = fixture();
  const independent = ui.taskDetail({type: 'core-workflow', id: 42, loading: true, recordTitle: 'Original task'});
  const panels = fs.readFileSync('web/ui/source-pipeline-panels.js', 'utf8');
  Object.assign(context, {
    RunTeamsSourcePipelines: {taskWorkspace: () => ({})},
    RunTeamsWorkRecords: ui,
    RunTeamsConfigurationFields: {bindCredentialEditor() {}},
  });
  vm.runInContext(panels, context);
  context.RunTeamsSourcePipelinePanels = context.window.RunTeamsSourcePipelinePanels;
  const pipeline = ui.taskDetail({type: 'source-pipeline', id: 'work', workflowId: 42, loading: true, recordTitle: 'Original task'});
  assert.equal(independent.className, pipeline.className);
  assert.equal(independent.bodyClass, pipeline.bodyClass);
  assert.equal(independent.attrs, pipeline.attrs);
  for(const view of [independent,pipeline]){
    assert.match(view.header,/<header class="detail-drawer-identity">[^]*<h2 title="Original task">Original task<\/h2>/);
    assert.match(view.header,/route-sk-task-description" aria-hidden="true"/);
  }
  assert.equal(independent.header,pipeline.header);
  assert.match(independent.header,/detail-drawer-identity-icon" aria-hidden="true"><\/span>/);
  const unknown=ui.taskDetail({type:'core-workflow',id:43,loading:true});
  assert.match(unknown.header,/<h2 title=""><span class="skeleton-block route-sk-name"/);
  assert.doesNotMatch(unknown.header,/未命名工作/);
  assert.equal(independent.body, pipeline.body);
  const errors=[];
  context.RunTeamsLoadFailure.markup=options=>{errors.push(options);return 'shared failure';};
  for(const selection of [{type:'core-workflow',id:42},{type:'source-pipeline',id:'work',workflowId:42}]){
    assert.equal(ui.taskDetail({...selection,error:'offline'}).body,'shared failure');
  }
  assert.deepEqual(errors.map(error=>error.retry),['RunTeamsWorkRecords.refreshEmployeeTask()','RunTeamsSourcePipelines.retryWork()']);
  assert.equal(errors[0].titleKey,errors[1].titleKey);
});

test('a completed independent task shows the latest result with no conversation or continue action', () => {
  const {ui} = fixture();
  const selection = task('completed', [
    {id: 1, state: 'completed', output_json: {summary: 'Older result'}},
    {id: 2, state: 'completed', output_json: {summary: 'Current result'}},
  ]);
  const view = ui.taskDetail(selection);
  assert.match(view.className, /unified-task-detail-drawer/);
  assert.match(view.body, /source-work-context[^]*data-attempt-focus="current-2"[^]*Current result/);
  assert.equal((view.body.match(/Current result/g)||[]).length,1);
  assert.match(view.header, /class="detail-drawer-identity-icon" aria-hidden="true"><\/span>[^]*<h2 title="Original task">Original task<\/h2>[^]*source-work-objective[^]*Original instructions/);
  assert.doesNotMatch(view.header, /task-description-|aria-expanded=/);
  assert.doesNotMatch(view.body, /pipelineWork.objective|Original instructions/);
  selection.workSections = {objective:false};
  assert.equal(ui.taskDetail(selection).header, view.header);
  selection.workflow.task.payload_json.objective = selection.workflow.task.title;
  assert.doesNotMatch(ui.taskDetail(selection).header, /source-work-objective/);
  delete selection.workflow.task.payload_json.objective;
  assert.doesNotMatch(ui.taskDetail(selection).header, /source-work-objective/);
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
  assert.deepEqual(Array.from(indicator.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="1\.65"\/>/g),
    ([, x, y]) => [Number(x), Number(y)]), [[4.5, 4.5], [11.5, 4.5], [4.5, 11.5], [11.5, 11.5]]);
  assert.match(indicator, /aria-hidden="true"/);
  for (const [state, glyph] of Object.entries({needs_approval:'bell', needs_human:'bell', blocked:'alert',
    interrupted:'alert', failed:'octagon-alert', ready:'clock', paused:'pause'})) {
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
  const runningTask = task('running');
  const drawerIndicator = status.icon('running',{animated:true,key:`task-detail:${runningTask.workflow.id}:running`});
  assert.ok(ui.taskDetail(runningTask).body.includes(drawerIndicator));
  assert.ok(!ui.taskDetail(task('paused')).body.includes(indicator));

  const workflow = {state: 'running', cursor_key: 'review'};
  const metadata = ui.taskStatus(workflow);
  assert.ok(metadata.includes(indicator));
  assert.ok(metadata.includes('data-app-i18n="workRecords.state.running">进行中</span>'+indicator));
  assert.ok(!ui.taskStatus({...workflow, state: 'completed'}).includes(indicator));
  const queued = {...workflow, state: 'ready'};
  const queuedStatus = ui.taskStatus(queued);
  assert.ok(queuedStatus.includes('data-app-i18n="state.ready">ready</span>'+indicator));
  assert.doesNotMatch(queuedStatus, /<button/);
  const independentQueue=ui.taskDetail(task('ready')).body;
  assert.ok(independentQueue.includes(ui.taskStatus(task('ready').workflow)));
  assert.match(independentQueue,/运行记录[^]*data-empty-state="records"[^]*rt-empty-state-art"><svg[^]*尚无运行记录/);
  assert.doesNotMatch(independentQueue,/等待员工开始工作/);
  const queuedWithHistory=ui.taskDetail(task('ready',[{id:16,state:'completed',output_json:{summary:'Previous execution summary'}}])).body;
  assert.match(queuedWithHistory,/运行记录[^]*Previous execution summary/);
  assert.doesNotMatch(queuedWithHistory.split('data-app-i18n="workRecords.executions"')[0],/Previous execution summary/);
});

test('a replacement keeps the same task status node and restores the animation start time', () => {
  const {context} = fixture();
  const {capture} = context.window.RunTeamsWorkStatus;
  const dot = {};
  const previousAnimation = {animationName: 'work-status-dot', effect: {target: dot}, startTime: 100};
  const restartedAnimation = {...previousAnimation, startTime: 450};
  const running = {
    dataset: {workStatusKey: 'board:42', workStatusIcon: 'running'}, isConnected: true,
    hasAttribute: () => true, getAnimations: () => [previousAnimation],
  };
  const ready = {dataset: {workStatusKey: 'board:43', workStatusIcon: 'ready'}, isConnected: true, hasAttribute: () => false};
  let icons = [running, ready];
  const root = {querySelectorAll: () => icons};
  const restore = capture(root);
  running.isConnected = ready.isConnected = false;
  running.getAnimations = () => [restartedAnimation];
  const replaced = [];
  icons = [
    {dataset: running.dataset, replaceWith: node => replaced.push(node)},
    {dataset: {...ready.dataset, workStatusIcon: 'running'}, replaceWith: node => replaced.push(node)},
  ];
  restore();
  assert.deepEqual(replaced, [running]);
  assert.equal(restartedAnimation.startTime, 100);
});

test('task detail uses one presentation for terminal, paused, and unknown states', () => {
  const {ui} = fixture();
  const draw = workflow => ui.taskStatus(workflow);
  const stop_detail = {kind:'recorded', text:'Needs input'};
  for (const state of ['needs_approval', 'needs_human', 'blocked', 'failed', 'interrupted', 'paused']) {
    assert.equal(ui.taskDetailState({state}), 'paused');
    assert.equal(draw({state, stop_detail}), '');
  }
  assert.equal(draw({state:'needs_human'}),draw({state:'blocked'}));
  assert.equal(draw({state:'needs_human', snapshot_json:{send_admitted:true}}),draw({state:'blocked'}));
  const failed = draw({state:'failed'});
  assert.equal(failed, '');
  assert.equal(draw({state:'paused'}), '');
  assert.equal(draw({state:'blocked', launch_error:'Missing settings'}),failed);
  assert.equal(draw({state:'interrupted'}),failed);
  assert.equal(draw({state:'needs_human', next_step:{kind:'continue'}}),failed);
  assert.equal(draw({state:'unrecognized'}), '');
  assert.equal(draw({state:'needs_human', snapshot_json:{pipeline_waiting:{kind:'result'}}}), '');
  const ended = draw({state:'canceled'});
  assert.match(ended, /data-app-i18n="pipelineWork.ended">已结束/);
  assert.equal(draw({state:'canceled', cursor_key:'other', stop_detail:{kind:'dropped_in_column',name:'不采用'}}),ended);
  assert.equal(ui.taskStatus({state:'canceled'},'resuming'),ended);
  assert.doesNotMatch(draw({state:'completed'}), /pipelineWork.ended/);
});

test('pipeline detail keeps reply and confirmation beside their content', () => {
  const {context, ui} = fixture();
  context.ICON = icon => `<svg><use href="#i-${icon}"></use></svg>`;
  const selection = {...task('needs_approval'), type:'source-pipeline', id:'work', workflowId:42};
  const work = selection.workflow;
  work.cursor_key='review';
  work.snapshot_json.pipeline_visit=2;
  work.task.payload_json.context={project_name:'RunTeams iOS'};
  const team = {data:{runtime:{status:'running'},pipeline:{positions:[],states:[]}},flowStates:{42:{}}};
  Object.assign(context,{
    RunTeamsSourcePipelines:{taskWorkspace:()=>team,taskCardControl:()=>({}), operationError:()=>''},
    RunTeamsWorkRecords:ui,RunTeamsConfigurationFields:{bindCredentialEditor() {}},
  });
  const tasks=fs.readFileSync('web/modules/tasks.js','utf8');
  vm.runInContext(tasks.slice(tasks.indexOf('function workflowDetailCopy('),tasks.indexOf('function workflowHumanChoiceMarkup(')),context);
  vm.runInContext(fs.readFileSync('web/ui/source-pipeline-panels.js','utf8'),context);
  context.RunTeamsSourcePipelinePanels=context.window.RunTeamsSourcePipelinePanels;
  context.S.sel=selection;
  const view=()=>ui.taskDetail(selection);
  const draw=()=>view().body;
  const footerAction=()=>draw().match(/class="source-work-execution-actions">([^]*?)<\/div>/)?.[1]||'';

  const wait={kind:'approval',approval_request:{question:'请决定是否采用。',options:[{decision:'approved'}]}};
  work.next_step={kind:'approve'};
  work.snapshot_json.pipeline_waiting=wait;
  assert.match(footerAction(),/flow\('decide'\)" disabled[^]*>确认并继续<\/span>/);
  assert.match(footerAction(),/class="btn task-action pri"[^]*aria-hidden="true"[^]*href="#i-check"/);
  // A decision is when help is most likely to be needed.
  assert.match(footerAction(),/openTaskRepair[^]*flow\('decide'\)/);
  assert.match(draw(),/value="decision:approved"/);
  team.flowStates[42]={choice:'decision:approved',feedbackVisit:work.snapshot_json.pipeline_visit};
  assert.match(footerAction(),/flow\('decide'\)"[^]*>通过并继续<\/span>/);
  assert.doesNotMatch(footerAction(),/disabled/);
  assert.match(draw(),/value="decision:approved" checked/);
  team.flowStates[42]={pending:{action:'decide',expected_visit:2,decision:'approved',note:'批准上线。'},busy:'submitting'};
  assert.match(draw(),/<fieldset[^>]*disabled[^]*value="decision:approved" checked/);
  assert.match(draw(),/<textarea[^>]*disabled[^]*>批准上线。<\/textarea>/);
  assert.match(footerAction(),/flow\('decide'\)" disabled[^]*>通过并继续<\/span>/);
  assert.doesNotMatch(draw(),/正在提交|source_form_submission_status/);
  assert.match(footerAction(),/aria-busy="true"/);
  assert.match(footerAction(),/openTaskRepair\(\)" disabled/);
  team.flowStates[42]={choice:'decision:approved',feedbackVisit:work.snapshot_json.pipeline_visit};
  team.data.runtime.status='paused';
  assert.match(footerAction(),/task-action pri" onclick="RunTeamsWorkRecords\.openTaskRepair/);
  assert.doesNotMatch(draw(),/value="decision:approved"|flow\('decide'\)/);
  assert.match(draw(),/团队已暂停/);
  team.data.runtime.status='running';
  wait.approval_request.options=[];
  assert.match(footerAction(),/task-action pri" onclick="RunTeamsWorkRecords\.openTaskRepair/);
  assert.match(draw(),/当前没有可选的审批操作/);
  assert.doesNotMatch(draw(),/<textarea/);
  work.state='needs_human';
  work.snapshot_json.pipeline_waiting={kind:'result',result:{status:'needs_human',summary:'请补充资料。'}};
  work.next_step={kind:'answer'};
  assert.match(footerAction(),/openTaskRepair[^]*flow\('respond'\)[^]*>确认并继续<\/span>/);
  assert.match(footerAction(),/class="btn task-action"[^]*href="#i-message-circle-more"[^]*>AI协助<[^]*class="btn task-action pri"[^]*href="#i-check"/);
  assert.match(draw(),/<textarea[^>]*id="source_pipeline_response"/);
  selection.humanRequest={options:[{label:'补充',input_mode:'text'}]};
  assert.match(footerAction(),/openTaskRepair[^]*flow\('respond'\)[^]*>确认并继续<\/span>/);
  assert.equal(draw().match(/type="radio"/g).length,1);
  work.snapshot_json.pipeline_submission={proposed_change:{diff:[{label:'份数',before:5,after:3}]}};
  work.snapshot_json.pipeline_waiting.result.summary='只做三份吗？';
  selection.humanRequest={question:'只做三份吗？', options:[
    {label:'改做三份',description:'其他要求不变。',input_mode:'none'},
    {label:'另定数量',description:'先不调整。',input_mode:'text',response_prompt:'需要多少份？'}]};
  assert.equal(draw().match(/type="radio"/g).length,2);
  assert.match(draw(),/只做三份吗？[^]*改做三份[^]*其他要求不变。[^]*另定数量/);
  work.snapshot_json.pipeline_waiting.result.summary='进度已更新。';
  assert.match(draw(),/进度已更新。[^]*只做三份吗？[^]*改做三份/);
  work.snapshot_json.pipeline_waiting.result.summary='只做三份吗？';
  assert.doesNotMatch(draw(),/写回复|查看变更详情|已确认的变更|source-task-changes|5 → 3|补充说明或调整任务要求|按新要求继续/);
  team.flowStates[42]={choice:'另定数量',feedbackVisit:2};
  assert.match(draw(),/需要多少份？/);
  delete work.snapshot_json.pipeline_submission;
  work.snapshot_json.pipeline_waiting.result.summary='请补充资料。';
  selection.humanRequest={options:[{label:'补充',input_mode:'text'}]};
  team.flowStates[42]={};
  assert.match(footerAction(),/flow\('respond'\)" disabled/);
  team.flowStates[42]={pending:{action:'respond',expected_visit:2,choice:'补充',response:'已上传截图。'},busy:'submitting'};
  assert.match(draw(),/<fieldset[^>]*disabled[^]*value="补充" checked/);
  assert.match(draw(),/<textarea[^>]*disabled[^]*>已上传截图。<\/textarea>/);
  assert.match(footerAction(),/flow\('respond'\)" disabled[^]*>确认并继续<\/span>/);
  assert.doesNotMatch(draw(),/正在提交|source_form_submission_status/);
  assert.match(footerAction(),/aria-busy="true"/);
  assert.match(footerAction(),/openTaskRepair\(\)" disabled/);
  selection.humanRequest=null;
  team.flowStates[42]={pending:{action:'respond',expected_visit:2,response:'已上传截图。'},busy:'submitting'};
  assert.match(draw(),/<textarea[^>]*disabled[^]*>已上传截图。<\/textarea>/);
  assert.match(footerAction(),/openTaskRepair\(\)" disabled[^]*flow\('respond'\)" disabled[^]*>确认并继续<\/span>/);
  assert.doesNotMatch(draw(),/正在提交|source_form_submission_status/);
  assert.match(footerAction(),/aria-busy="true"/);
  Object.assign(team.flowStates[42],{busy:false,unknown:true});
  assert.match(draw(),/<textarea[^>]*disabled[^]*>已上传截图。<\/textarea>/);
  assert.match(footerAction(),/flow\('respond'\)" aria-describedby="source_form_submission_status"[^]*>重试<\/span>/);
  assert.match(draw(),/没有收到提交结果，请重试/);
  team.flowStates[42]={};
  work.snapshot_json.pipeline_waiting.configuration_before='original';
  assert.match(draw(),/source-work-response[^]*<textarea/);
  assert.match(draw(),/补充信息[^]*（必填）[^]*<textarea[^>]* required/);
  assert.match(footerAction(),/openTaskRepair[^]*flow\('respond'\)[^]*>确认并继续<\/span>/);
  work.state='blocked';
  work.next_step=null;
  work.snapshot_json.pipeline_waiting={kind:'result',result:{status:'blocked',summary:'没有可用真机。'}};
  work.stop_detail={kind:'recorded',text:'没有可用真机。'};
  assert.match(footerAction(),/task-action pri" onclick="RunTeamsWorkRecords\.openTaskRepair/);
  assert.match(draw(),/这项任务已暂停。[^]*没有可用真机/);
  assert.doesNotMatch(draw(),/id="source_pipeline_response"|确认并继续/);
  delete work.snapshot_json.pipeline_waiting;
  work.next_step={kind:'recheck'};
  assert.match(footerAction(),/openTaskRepair[^]*flow\('retry',false\)[^]*href="#i-check"[^]*>重新检查<\/span>/);
  assert.match(draw(),/给员工的指示（选填）[^]*<textarea[^>]*id="source_pipeline_response"/);
  assert.doesNotMatch(draw(),/这项任务已暂停/);
  const priorRuns=work.employee_runs;
  work.employee_runs=[{id:91,state:'blocked',position_key:'review',output_json:{status:'blocked',summary:'已核对。'}}];
  work.turn_feedback={run_id:91,reply:'第一段。\n\n最终结论仍需核对。',issues:['录音需复核','未取得许可','保存失败'],
    questions:[{question:'是否允许调用？',options:[{label:'允许调用'},{label:'自行提供'}]}]};
  assert.match(draw(),/第一段。[^]*最终结论仍需核对。[^]*录音需复核[^]*未取得许可[^]*保存失败/);
  assert.match(draw(),/是否允许调用？[^]*允许调用[^]*自行提供/);
  assert.doesNotMatch(draw(),/name="source_recheck_choice"[^>]*checked/);
  assert.match(footerAction(),/回复并继续/);
  const opened=[];
  Object.assign(context,{resultEvidenceIcon:()=> 'audio',resultEvidencePreviewKind:()=> 'audio',
    openResultEvidenceFile:(id,files)=>opened.push([id,files.map(f=>f.name).join(',')])});
  work.review_materials=[{id:'attachment:1:a',name:'旁白版'},{id:'attachment:1:b',name:'对照版'},
    {id:25,name:'复核说明',purpose:'document',review_revision:2}];
  work.task_delivery={files:[work.review_materials[0]],show_report:true};
  const review=draw();
  assert.match(review,/保存失败[^]*相关材料[^]*旁白版[^]*对照版[^]*复核说明[^]*是否允许调用/);
  assert.equal((review.match(/data-review-file=/g)||[]).length,3);
  assert.doesNotMatch(review,/data-delivery-file="attachment:1:a"|data-delivery-media/);
  const trigger={dataset:{reviewFile:'attachment:1:b'},isConnected:true};
  ui.openTaskFile(trigger);
  assert.deepEqual(opened,[['attachment:1:b','旁白版,对照版,复核说明']]);
  assert.match(ui.reviewMaterialsMarkup({...work,state:'needs_approval'}),/相关材料/);
  assert.equal(ui.reviewMaterialsMarkup({...work,state:'completed'}),'');
  work.review_materials.push({id:26,name:'图1'},{id:27,name:'图2'});
  assert.match(draw(),/<details>[^]*其余 2 项材料[^]*图2/);
  delete work.review_materials;
  delete work.task_delivery;
  ui.openTaskFile(trigger);
  assert.equal(opened.length,1);
  assert.doesNotMatch(draw(),/work-review-materials/);
  delete work.turn_feedback;
  work.employee_runs=priorRuns;
  team.data.runtime.status='paused';
  assert.match(footerAction(),/task-action pri" onclick="RunTeamsWorkRecords\.openTaskRepair/);
  assert.match(draw(),/团队已暂停/);
  assert.doesNotMatch(draw(),/id="source_pipeline_response"/);
  team.data.runtime.status='running';
  team.flowStates[42]={pending:{action:'retry',expected_visit:2,response:'已补齐真机。'},busy:'submitting'};
  assert.match(footerAction(),/openTaskRepair\(\)" disabled[^]*flow\('retry',false\)" disabled data-stage-recovery/);
  assert.match(draw(),/id="source_pipeline_response" maxlength="4000" disabled[^>]*>已补齐真机。<\/textarea>/);
  assert.doesNotMatch(draw(),/正在提交|source_form_submission_status/);
  Object.assign(team.flowStates[42],{busy:false,unknown:true});
  assert.match(footerAction(),/flow\('retry',false\)" data-stage-recovery aria-describedby="source_form_submission_status"/);
  assert.match(draw(),/没有收到提交结果，请重试/);
  team.flowStates[42].pending.expected_visit=1;
  assert.doesNotMatch(footerAction(),/flow\('retry',false\)/);
  assert.doesNotMatch(draw(),/id="source_pipeline_response"/);
  team.flowStates[42]={};
  work.next_step={kind:'continue'};
  assert.match(footerAction(),/openTaskRepair[^]*flow\('continue'\)/);
  work.execution_blocked_by_restore=true;
  assert.match(footerAction(),/task-action pri" onclick="RunTeamsWorkRecords\.openTaskRepair/);
  assert.doesNotMatch(draw(),/flow\('continue'\)/);
  work.execution_blocked_by_restore=false;
  work.next_step={kind:'repair_input'};
  selection.inputContract={input_schema:{type:'object',required:['language'],properties:{
    language:{type:'string',title:'验收语言',description:'用于记录验收范围。'},
  }},values:{}};
  vm.runInContext(tasks.slice(tasks.indexOf('const _TASK_SCHEMA_ENVELOPE_LABELS='),tasks.indexOf('async function loadCoreWorkflowTaskInputs(')),context);
  vm.runInContext(tasks.slice(tasks.indexOf('function coreTaskParameterField('),tasks.indexOf('function coreTaskParameterValue(')),context);
  const repair=draw();
  assert.match(repair,/source-work-feedback-prompt[^]*验收语言<\/span> <span data-app-i18n="pipelineWork.feedbackRequiredMark">（必填）<\/span><\/span><textarea[^>]* required>/);
  assert.match(repair,/<small>用于记录验收范围。<\/small>/);
  assert.match(repair,/class="source-work-execution-footer"[^]*RunTeams iOS[^]*class="source-work-execution-actions"/);
  assert.match(footerAction(),/openTaskRepair[^]*flow\('input'\)[^]*href="#i-check"[^]*>确认并继续<\/span>/);
  team.flowStates[42]={busy:'submitting',pending:{action:'input',expected_visit:2,parameters:{language:'中英双语'}}};
  assert.match(draw(),/<fieldset disabled>[^]*<textarea[^>]*>中英双语<\/textarea>[^]*<\/fieldset>/);
  assert.match(footerAction(),/openTaskRepair\(\)" disabled[^]*flow\('input'\)" disabled/);
  Object.assign(team.flowStates[42],{busy:false,unknown:true});
  assert.match(footerAction(),/flow\('input'\)" aria-describedby="source_form_submission_status"[^]*>重试<\/span>/);
  assert.match(draw(),/没有收到提交结果，请重试/);
  team.flowStates[42]={};
  work.state='needs_human';
  work.next_step={kind:'answer'};
  work.snapshot_json.pipeline_waiting={kind:'result',configuration_fields:['language'],result:{status:'needs_human'}};
  delete selection.inputContract;
  assert.match(draw(),/当前无法在这里填写所需配置/);
  assert.match(footerAction(),/openTaskRepair/);
  assert.doesNotMatch(footerAction(),/flow\('respond'\)/);
});

test('pipeline preparation embeds application configuration or a directory field in the task', () => {
  const {context,ui}=fixture();
  const tasks=fs.readFileSync('web/modules/tasks.js','utf8');
  vm.runInContext(tasks.slice(tasks.indexOf('function coreTaskParameterField('),tasks.indexOf('function coreTaskParameterValue(')),context);
  const reference={source_id:'pipeline'}, employee={source_id:'employee'};
  const work=task('blocked').workflow;
  Object.assign(work.snapshot_json,{pipeline_work:{reference},pipeline_visit:2,package:{reference:employee},
    pipeline_setup_required:{chat_id:7,reason:'connection_required',message:'账号连接缺失。'}});
  work.next_step={kind:'connection'};
  const selection={type:'source-pipeline',id:'work',workflowId:42,workflow:work};
  const team={reference,data:{runtime:{status:'running'},pipeline:{positions:[],states:[]}},flowStates:{42:{}}};
  let connected=false;
  Object.assign(context,{
    RunTeamsSourcePipelines:{taskWorkspace:()=>team,referenceKey:v=>v?.source_id,taskCardControl:()=>({}),operationError:()=> ''},
    requiredTaskInputMark:()=>'<span>（必填）</span>',
    RunTeamsWorkRecords:ui,RunTeamsWorkState:{getItem:()=>null},RunTeamsConfigurationFields:{bindCredentialEditor() {}},
    RunTeamsEmployeeDirectory:{entryFor:ref=>ref===employee?{key:'registered-employee'}:null},
    RunTeamsEmployeeConfiguration:{taskApplications:(entry,selected,locked)=>{
      assert.equal(entry.key,'registered-employee');
      assert.equal(selected,selection);
      return {ready:connected,body:locked?'锁定的应用连接':'第三方应用连接'};
    }},
  });
  vm.runInContext(fs.readFileSync('web/ui/source-pipeline-panels.js','utf8'),context);
  context.RunTeamsSourcePipelinePanels=context.window.RunTeamsSourcePipelinePanels;
  context.S.sel=selection;
  const rendered=()=>ui.taskDetail(selection).body;
  assert.match(rendered(),/data-task-applications>第三方应用连接/);
  assert.match(rendered(),/openTaskRepair[^]*flow\('recover'\)" disabled[^]*>确认并继续/);
  connected=true;
  assert.doesNotMatch(rendered(),/flow\('recover'\)" disabled/);
  team.flowStates[42]={pending:{action:'recover',expected_visit:2},busy:'checking'};
  assert.match(rendered(),/data-task-applications>锁定的应用连接/);
  assert.doesNotMatch(rendered(),/正在提交|source_form_submission_status/);
  team.flowStates[42]={};
  work.snapshot_json.pipeline_setup_required.reason='workspace_required';
  assert.match(rendered(),/data-key="directory"[^]*工作区目录[^]*（必填）[^]*<input id="source_pipeline_workspace_directory"[^>]* required/);
  assert.match(rendered(),/data-confirm-workspace-directory[^]*>确认并继续/);
  assert.doesNotMatch(rendered(),/data-task-applications|选择工作区/);
  team.flowStates[42]={pending:{action:'recover',expected_visit:2,workspace_directory:'~/Projects/RunTeams'},busy:'submitting'};
  assert.match(rendered(),/value="~\/Projects\/RunTeams"[^>]* disabled/);
  assert.doesNotMatch(rendered(),/正在提交|source_form_submission_status/);
  team.flowStates[42]={workspaceDraft:{visit:2,value:'/missing',invalid:true}};
  assert.match(rendered(),/value="\/missing"[^>]* aria-invalid="true"/);
  assert.match(rendered(),/source_pipeline_workspace_error" role="alert"/);
  team.flowStates[42]={};
  work.snapshot_json.pipeline_setup_required={chat_id:7,reason:'program_disabled',message:'启用员工程序'};
  assert.match(rendered(),/flow\('recover'\)[^]*>继续/);
  assert.doesNotMatch(rendered(),/启用员工程序|打开本机功能|openPreparationSetting/);
});

test('task progress shows employee updates and questions without appending tool status', () => {
  const {context, ui} = fixture();
  context.agentWorkTextVisible = () => true;
  context.renderMarkdown = value => `<p>${value}</p>`;
  context.window.RunTeamsLocale = {t: (_key, vars, fallback) => fallback.replace('{step}', vars.step ?? '')};
  const run = {state: 'running', live_activity: {notes: ['正在复核样本。'],
    steps: [{kind: 'command', status: 'running'}, {kind: 'search', status: 'completed'}]}};
  assert.equal(ui.liveActivityMarkup(run, true), '<p>正在复核样本。</p>');
  assert.match(ui.liveActivityMarkup(run), /命令进行中/);
  run.live_activity.notes = [];
  assert.match(ui.liveActivityMarkup(run, true), /搜索已完成|命令进行中/);
  run.live_activity.steps = [];
  assert.equal(ui.liveActivityMarkup(run, true), '');
  run.live_activity.questions = ['要复核哪一个样本？'];
  assert.equal(ui.liveActivityMarkup(run, true), '<p>要复核哪一个样本？</p>');
  run.id = 17;
  run.input_json = {chat_id: 42};
  run.live_activity.approval_pending = true;
  for (const compact of [true, false]) {
    const markup = ui.liveActivityMarkup(run, compact);
    assert.match(markup, /要复核哪一个样本？/);
    assert.doesNotMatch(markup, /打开工作对话|>确认操作<|WorkAuthorization/);
  }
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
  assert.match(row, /class="result-delivery-title"><b title="复核完成">复核完成<\/b>/);
  assert.match(row, /class="work-record-meta-line"><span class="work-record-state work-record-role" title="审计独立复核">审计独立复核<\/span>/);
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
  const view = ui.taskDetail(task('failed', [{id: 17, state: 'failed', failure_reason: reason}]));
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
  const selection = task('running', [{id: 1, state: 'running', output_json: {}}]);
  selection.workflow.task.payload_json.context = {project_name:'RunTeams iOS'};
  const running = ui.taskDetail(selection);
  assert.match(running.body, /source-work-execution is-current[^]*source-work-project[^]*RunTeams iOS[^]*source-work-execution-actions[^]*controlTask\('pause'\)[^]*data-work-state="running"[^]*进行中[^]*运行记录/);
  assert.doesNotMatch(running.header, /controlTask/);
  assert.doesNotMatch(running.header + running.body, /停止任务|cancelCoreWorkflow/);
  assert.doesNotMatch(running.body, /等待员工发出首条工作进展|等待员工开始工作|continueEmployeeTask|确认并继续/);
  const queued = ui.taskDetail(task('ready'));
  assert.doesNotMatch(queued.header + queued.body, /停止任务|cancelCoreWorkflow/);
  const waiting = ui.taskDetail(task('needs_human', [{id: 1, state: 'needs_human', output_json: {issues: ['Need source material']}}]));
  assert.match(waiting.body, /Need source material/);
  assert.match(waiting.body, /continueEmployeeTask/);
  assert.doesNotMatch(waiting.body, /source_pipeline_choice|确认并继续|cancelCoreWorkflow/);
});

test('an independent task shows Resume once the pause settles', () => {
  const {ui} = fixture();
  const selection = task('running');
  const draw = () => ui.taskDetail(selection);
  assert.match(draw().body, /source-work-execution-actions[^]*controlTask\('pause'\)/);
  assert.doesNotMatch(draw().header, /controlTask/);
  selection.workflow.state = 'paused';
  selection.workflow.task_control_action = null;
  selection.workflow.snapshot_json.task_pause = {settling: true};
  assert.match(draw().body, /正在暂停/);
  assert.doesNotMatch(draw().body,/controlTask/);
  selection.workflow.snapshot_json.task_pause.settling = false;
  selection.workflow.task_control_action = 'resume';
  assert.doesNotMatch(draw().header, /controlTask\('resume'\)/);
  assert.match(draw().body, /source-work-execution-actions[^]*controlTask\('resume'\)/);
  assert.doesNotMatch(draw().body, /openTaskRepair|停止任务|cancelCoreWorkflow/);
  selection.workflow.state = 'ready';
  selection.workflow.task_control_action = null;
  selection.workflow.snapshot_json.task_resume_pending = true;
  assert.match(draw().body, /正在恢复工作/);
  assert.doesNotMatch(draw().body,/controlTask/);
});

test('a paused independent task cannot navigate to its work conversation through the recovery action', async () => {
  const {context,ui} = fixture();
  const selection=task('paused');
  selection.workflow.snapshot_json.work_chat_id=7;
  context.S.sel=selection;
  const body=ui.taskDetail(selection).body;
  assert.match(body,/这项任务已暂停。/);
  assert.doesNotMatch(body,/openTaskRepair|continueEmployeeTask|controlTask\('resume'\)/);
  assert.equal(ui.continueEmployeeTask(),undefined);
  assert.equal(await ui.openTaskRepair(),undefined);
});

test('task menus offer conversation or editing and trash without a stop action', () => {
  const {context} = fixture();
  const tasks = fs.readFileSync('web/modules/tasks.js', 'utf8');
  let labels;
  Object.assign(context, {
    RunTeamsSourcePipelines: {current: () => null},
    accountWorkspaceReadOnly: () => false,
    openMenu: (_anchor, items) => { labels = Array.from(items, item => item.labelKey); },
  });
  vm.runInContext(tasks.slice(tasks.indexOf('function coreWorkflowMenu('), tasks.indexOf('\n}', tasks.indexOf('function coreWorkflowMenu(')) + 2), context);
  const event = {type: 'contextmenu', preventDefault() {}, stopPropagation() {}};
  for (const state of ['running', 'paused']) {
    context.S.coreWorkflows = [task(state).workflow];
    context.coreWorkflowMenu(event, 42);
    assert.deepEqual(labels, ['workflowDetail.openConversation', 'workflowDetail.trashTask']);
  }
  const legacy = task('failed').workflow;
  legacy.snapshot_json = {};
  context.S.coreWorkflows = [legacy];
  context.coreWorkflowMenu(event, 42);
  assert.deepEqual(labels, ['workflowDetail.editTask', 'workflowDetail.retry', 'workflowDetail.trashTask']);
});

test('repair opens an unsent draft with the current task and keeps the team conversation when available', async () => {
  const {context,ui} = fixture();
  const selection = task('failed', [{id:1,state:'failed',failure_reason:'No accessible input file'}]);
  selection.workflow.snapshot_json.configuration={private_config:'never copy this'};
  const drafts=[];
  Object.assign(context,{
    RunTeamsLocale:{t:(key,vars={},fallback)=>String(fallback??key).replace(/\{(\w+)\}/g,(_,name)=>vars[name]??'')},
    requestDetailWorkspaceLeave:()=>false,
    newRailChat:opts=>{drafts.push(opts.draft);},
  });
  context.S.sel=selection;
  ui.taskDetail(selection);
  await ui.openTaskRepair();
  assert.match(drafts[0],/Original task[^]*No accessible input file/);
  assert.doesNotMatch(drafts[0],/private_config|never copy this/);
  const failed=ui.taskDetail(selection).body.split('data-app-i18n="workRecords.executions"')[0];
  assert.match(failed,/这项任务已暂停。[^]*No accessible input file[^]*continueEmployeeTask/);
  assert.doesNotMatch(failed,/openTaskRepair/);
  assert.doesNotMatch(failed,/data-work-state="failed"/);
  delete selection.workflow.snapshot_json.work_chat_id;
  assert.match(ui.taskDetail(selection).body,/task-action pri" onclick="RunTeamsWorkRecords\.openTaskRepair/);
  assert.doesNotMatch(ui.taskDetail(selection).body,/continueEmployeeTask/);
  selection.workflow.state='running';
  await ui.openTaskRepair();
  assert.equal(drafts.length,1);

  const stateCopy=context.workRecordStateCopy;
  context.workRecordStateCopy=state=>state==='unrecognized'?{key:'workRecords.state.unknown',label:'状态未知'}:stateCopy(state);
  selection.workflow.state='unrecognized';
  const unknown=ui.taskDetail(selection).body;
  assert.match(unknown,/暂时无法确认任务状态[^]*openTaskRepair/);
  assert.doesNotMatch(unknown,/这项任务已暂停|continueEmployeeTask|data-work-state="unrecognized"/);
  await ui.openTaskRepair();
  assert.match(drafts[1],/Original task[^]*状态未知/);
  assert.equal(ui.employeeTaskRecord({task_kind:'employee',workflow_id:42,state:'unrecognized'},
    {type:'core-results',scope:{employee_id:1}}),true);

  const pipeline={...task('blocked'),type:'source-pipeline',id:'work',workflowId:42};
  pipeline.workflow.stop_detail={kind:'recorded',text:'Missing handoff'};
  const team={};
  let conversation;
  context.S.sel=pipeline;
  context.RunTeamsSourcePipelines={taskWorkspace:()=>team,current:()=>team,conversation:async (_board,options)=>{
    conversation=options;
    return true;
  }};
  await ui.openTaskRepair();
  assert.match(conversation.draft,/Original task[^]*Missing handoff/);
  assert.equal(drafts.length,2);
  context.RunTeamsSourcePipelines.current=()=>null;
  await ui.openTaskRepair();
  assert.equal(drafts[2],conversation.draft);
  context.RunTeamsSourcePipelines.current=()=>team;
  context.RunTeamsSourcePipelines.conversation=async ()=>{context.S.sel=null;};
  await ui.openTaskRepair();
  assert.equal(drafts.length,3);
});

test('running pipeline details place Pause to the left of the status badge', async () => {
  const {context,ui} = fixture();
  const reference = {source_id:'team'};
  const team = {reference,data:{runtime:{status:'running'},pipeline:{positions:[],states:[]}},flowStates:{42:{}}};
  const selection = {...task('running'),type:'source-pipeline',id:'work',workflowId:42};
  Object.assign(selection.workflow.snapshot_json,{pipeline_work:{reference},pipeline_visit:4,employee_run_id:12,task_control_revision:'before'});
  selection.workflow.task.payload_json.context={project_name:'RunTeams iOS'};
  context.S.sel=selection;
  let card={}, request, accept, refreshed=0;
  Object.assign(context,{
    api:(path,method,data)=>{request={path,method,...data};return new Promise(resolve=>{accept=resolve;});},
    render(){},toast(message){assert.fail(message);},
    RunTeamsSourcePipelines:{taskWorkspace:()=>team,taskCardControl:()=>card,
      refreshOpenWork:(_workspace,open,{force})=>{
        assert.equal(force,true);refreshed++;
        open.workflow.state='paused';open.workflow.snapshot_json.task_pause={settling:false};
        open.workflow.task_control_action='resume';
      }},
    RunTeamsWorkRecords:ui,RunTeamsConfigurationFields:{bindCredentialEditor() {}},
  });
  vm.runInContext(fs.readFileSync('web/ui/source-pipeline-panels.js','utf8'),context);
  context.RunTeamsSourcePipelinePanels=context.window.RunTeamsSourcePipelinePanels;
  const draw=()=>ui.taskDetail(selection);
  const pause=/controlTask\('pause'\)/;
  const running=draw();
  assert.equal((running.body.match(/controlTask\('pause'\)/g)||[]).length,1);
  assert.doesNotMatch(running.header,pause);
  assert.match(running.body,/source-work-project[^]*source-work-execution-actions"><button[^>]*controlTask\('pause'\)[^]*<\/button><span[^>]*data-work-state="running"[^]*进行中<\/span><svg/);
  card={locked:true};
  assert.match(draw().body,/source-work-execution-actions"><span[^>]*data-work-state="running"/);
  assert.doesNotMatch(draw().body,pause);
  for(const busy of [false,'checking']){
    team.flowStates[42]={pending:{action:'retry'},unknown:true,busy,error:{key:'flowReceiptUnavailable'}};
    assert.match(draw().body,/source-work-execution-actions"><span[^>]*data-work-state="running"/);
    assert.doesNotMatch(draw().body,/检查操作状态|正在核对|重试操作|flow\('retry'\)/);
  }
  team.flowStates[42]={};
  card={};
  team.recovering=true;assert.doesNotMatch(draw().body,pause);team.recovering=false;
  team.controlPending={action:'pause'};assert.doesNotMatch(draw().body,pause);team.controlPending=null;
  const command=ui.controlTask('pause');
  assert.equal(JSON.stringify(request),JSON.stringify({path:'/api/device/work/workflows/42/pause',method:'POST',reference,visit:4,attempt:12,revision:'before'}));
  assert.match(draw().body,/正在暂停<\/span><svg/);
  assert.doesNotMatch(draw().body,pause);
  await ui.controlTask('pause');
  accept({state:'paused'});await command;
  assert.equal(refreshed,1);
  assert.match(draw().body,/task-action pri[^>]*controlTask\('resume'\)/);
  assert.doesNotMatch(draw().body,/openTaskRepair/);
});

test('a paused task has one detail presentation for task and team pauses', () => {
  const {context, ui} = fixture();
  const team = {data:{runtime:{status:'running'},pipeline:{positions:[],states:[]}},flowStates:{42:{}}};
  Object.assign(context,{
    RunTeamsSourcePipelines:{taskWorkspace:()=>team,taskCardControl:()=>({})},
    RunTeamsWorkRecords:ui,RunTeamsConfigurationFields:{bindCredentialEditor() {}},
  });
  vm.runInContext(fs.readFileSync('web/ui/source-pipeline-panels.js','utf8'),context);
  context.RunTeamsSourcePipelinePanels = context.window.RunTeamsSourcePipelinePanels;

  for (const runs of [[], [{id:16,state:'completed',output_json:{title:'Completed step',summary:'Execution summary'}}]]) {
    team.data.runtime.status='running';
    const selection = task('paused',runs);
    selection.workflow.task.payload_json.context = {project_name:'RunTeams Core'};
    selection.workflow.snapshot_json.task_pause = {settling:false};
    selection.workflow.task_control_action = 'resume';
    selection.workflow.task_delivery = {files:[],show_report:false};
    const draw = selected => {context.S.sel=selected; return ui.taskDetail(selected);};
    const independent = draw(selection);
    const pipelineSelection = {...selection,type:'source-pipeline',id:'work',workflowId:42,employeeTask:false,
      workflow:{...selection.workflow,stop_detail:{kind:'card_paused'},
        snapshot_json:{...selection.workflow.snapshot_json,pipeline_work:{}}}};
    const pipeline = draw(pipelineSelection);
    assert.equal(independent.header,pipeline.header);
    assert.equal(independent.body,pipeline.body);
    assert.match(independent.body,/这项任务已暂停。[^]*controlTask\('resume'\)[^]*运行记录/);
    assert.doesNotMatch(independent.body,/openTaskRepair/);
    team.data.runtime.status='paused';
    const frozen=pipelineSelection.workflow.snapshot_json;
    delete frozen.task_pause;
    pipelineSelection.workflow.task_control_action=null;
    frozen.pipeline_pause={previous_state:'ready'};
    pipelineSelection.workflow.stop_detail={kind:'team_paused'};
    const teamPaused=draw(pipelineSelection);
    assert.equal(teamPaused.header,independent.header);
    assert.equal(teamPaused.body
      .replace('RunTeamsSourcePipelinePanels.resumePausedTeam()',"RunTeamsWorkRecords.controlTask('resume')")
      .replace(' title="继续运行团队" data-app-i18n-title="pipelineBoard.startPipeline"',''),independent.body);
    if (runs.length) {
      assert.match(independent.body,/运行记录[^]*Execution summary/);
      assert.doesNotMatch(independent.body.split('data-app-i18n="workRecords.executions"')[0],/Execution summary/);
      assert.doesNotMatch(independent.body,/data-empty-state="records"/);
    } else assert.match(independent.body,/data-empty-state="records"/);
  }
});

test('matching tasks share the ended, completed, and read-only detail at both entry points', () => {
  const {context,ui}=fixture();
  const team={data:{runtime:{status:'running'},pipeline:{positions:[],states:[]}},flowStates:{42:{}}};
  Object.assign(context,{
    RunTeamsSourcePipelines:{taskWorkspace:()=>team,taskCardControl:()=>({})},
    RunTeamsWorkRecords:ui,RunTeamsConfigurationFields:{bindCredentialEditor() {}},
  });
  vm.runInContext(fs.readFileSync('web/ui/source-pipeline-panels.js','utf8'),context);
  context.RunTeamsSourcePipelinePanels=context.window.RunTeamsSourcePipelinePanels;
  for(const state of ['completed','canceled','paused','unrecognized']){
    const selection=task(state,[{id:16,state:'completed',output_json:{title:'Step',summary:'The latest result'}}]);
    const workflow=selection.workflow;
    workflow.task_delivery={files:[],show_report:false};
    workflow.updated_at='2026-12-04T09:17:00Z';
    if(state==='paused')workflow.execution_blocked_by_restore=true;
    if(state==='canceled')selection.taskControlPending='resuming';
    context.S.sel=selection;
    const independent=ui.taskDetail(selection);
    const pipeline={...selection,type:'source-pipeline',id:'work',workflowId:42,employeeTask:false,
      workflow:{...workflow,snapshot_json:{...workflow.snapshot_json,pipeline_work:{}}}};
    context.S.sel=pipeline;
    assert.equal(ui.taskDetail(pipeline).body,independent.body,state);
    if(state==='paused')assert.match(independent.body,/任务已从备份恢复。[^]*openTaskRepair/);
    if(state==='canceled')assert.match(independent.body,/已结束/);
  }
});

test('a pipeline task shows Continue or progress feedback in place of a stale badge', () => {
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
  const draw = () => ui.taskDetail(selection);
  const commands=[];
  context.RunTeamsSourcePipelines.control=action=>commands.push(action);
  const assertTransition = label => {
    const body = draw().body;
    const badge = body.match(/<div class="source-work-execution-actions">([^]*?)<\/div>/)?.[1] || '';
    assert.match(badge, /role="status"/);
    assert.ok(badge.includes(label+'</span><svg'), badge);
    assert.equal((badge.match(/<circle /g) || []).length,4);
    assert.match(badge,/data-work-status-animated/);
    assert.doesNotMatch(badge,/<button|data-work-state=/);
    assert.doesNotMatch(body,/class="btn task-action/);
    assert.doesNotMatch(body,/这项任务已暂停|团队已暂停|团队正在暂停/);
    assert.equal(body.split(label+'</span><svg').length,2);
  };

  const paused = draw();
  assert.match(paused.body,/这项任务已暂停。/);
  assert.match(paused.body,/resumePausedTeam\(\)[^>]*title="继续运行团队"[^]*>继续<\/span>/);
  assert.doesNotMatch(paused.body,/打开团队看板|openTaskRepair|controlTask\('resume'\)/);
  context.RunTeamsSourcePipelinePanels.resumePausedTeam();
  assert.deepEqual(commands,['start']);
  assert.doesNotMatch(paused.body,/data-work-state="paused"|<actions>/);
  assert.match(paused.header, /<h2 title="Original task">Original task<\/h2>[^]*source-work-objective[^]*Original instructions/);
  assert.doesNotMatch(paused.header, /RunTeams Core|control\('start'\)|task-description-42/);
  assert.match(paused.body, /source-work-project[^]*RunTeams Core/);
  assert.doesNotMatch(paused.body,/source-work-role|<time[^>]*>11:30/);
  team.controlPending = {action:'start'};
  team.controlBusy = 'submitting';
  assertTransition('正在恢复工作');
  team.controlBusy = false;
  team.controlPending = null;
  team.data.runtime.status='running';
  for(const state of ['ready','running']){
    team.data.runtime.workflows=[{id:42,state}];
    assertTransition('正在恢复工作');
  }
  team.data.runtime.workflows=[{id:42,state:'paused'},{id:43,state:'running'}];
  assert.doesNotMatch(draw().body,/正在恢复工作/);
  team.data.runtime.status = 'pausing';
  assertTransition('正在暂停');
  team.data.runtime.status='running';
  team.data.runtime.applied_revision='active';team.data.runtime.positions=[];
  selection.workflow.snapshot_json.pipeline_work.position_key='removed';
  for(const status of ['running','paused']){
    team.data.runtime.status=status;
    const retired=draw();
    assert.match(retired.body,/原岗位已移除/);
    assert.doesNotMatch(retired.body,/团队已暂停/);
    assert.match(retired.body,/task-action pri" onclick="RunTeamsWorkRecords\.openTaskRepair/);
    assert.doesNotMatch(retired.body,/resumePausedTeam/);
    context.RunTeamsSourcePipelinePanels.resumePausedTeam();
  }
  assert.deepEqual(commands,['start']);
  team.data.runtime.status='pausing';team.data.runtime.positions=[{kind:'employee',key:'removed'}];
  selection.workflow.state='running';
  assertTransition('正在暂停');
  team.data.runtime.status='running';
  team.controlBusy='submitting';team.controlPending={action:'pause'};
  assertTransition('正在暂停');
  team.controlBusy=false;team.controlPending=null;
  selection.workflow.state='interrupted';selection.workflow.next_step={kind:'continue'};
  const interrupted=draw();
  assert.match(interrupted.body,/task-recovery-actions"><button[^>]*openTaskRepair[^]*<button[^>]*task-action pri[^>]*flow\('continue'\)[^>]*data-stage-recovery[^]*?>继续<\/span>/);
  assert.match(interrupted.body,/这项任务已暂停/);
  assert.doesNotMatch(interrupted.body,/pipelineBoard.cardException|<actions>/);
  assert.doesNotMatch(interrupted.header,/flow\('continue'\)/);
  team.flowStates[42]={busy:'submitting',pending:{action:'continue'}};
  assertTransition('正在恢复工作');
  assert.doesNotMatch(draw().body,/flow\('continue'\)/);
  team.flowStates[42]={};selection.workflow.next_step=null;
  selection.workflow.state='ready';selection.workflow.snapshot_json.employee_followup={action:'continue_work'};
  assertTransition('正在恢复工作');
  delete selection.workflow.snapshot_json.employee_followup;
  selection.workflow.state='unrecognized';
  assert.match(draw().body,/暂时无法确认任务状态/);
  assert.match(draw().body,/task-action pri" onclick="RunTeamsWorkRecords\.openTaskRepair/);
  selection.workflow.state='needs_human';
  delete selection.workflow.stop_detail;
  assert.match(draw().body,/这项任务当前无法继续/);
  selection.workflow.snapshot_json.send_admitted=true;
  assert.match(draw().body,/这项任务当前无法继续/);
  selection.workflow.state='failed';
  selection.workflow.next_step={kind:'retry'};
  assert.match(draw().body,/task-recovery-actions"><button[^>]*openTaskRepair[^]*<button[^>]*flow\('retry',false\)[^>]*title="重试当前步骤"[^]*?>继续<\/span>/);
  team.data.runtime.status='paused';
  assert.match(draw().body,/团队已暂停，这项任务暂时无法处理/);
  assert.doesNotMatch(draw().body,/data-stage-recovery/);
  team.data.runtime.status='running';
  selection.workflow.next_step=null;
  delete selection.workflow.snapshot_json.send_admitted;
  assert.match(draw().body,/这项任务当前无法继续/);
  assert.match(draw().body,/task-action pri" onclick="RunTeamsWorkRecords\.openTaskRepair/);
  selection.workflow.state='canceled';
  selection.taskControlPending='resuming';
  assert.match(draw().body,/source-work-execution-actions[^>]*><span[^>]*data-app-i18n="pipelineWork.ended">已结束/);
  assert.doesNotMatch(draw().body,/正在恢复工作|task-action|openTaskRepair/);


});

test('a settled pipeline task pause resumes through the task endpoint', async () => {
  const {context,ui}=fixture();
  const selection={...task('paused'),type:'source-pipeline',id:'work',workflowId:42};
  const reference={source_id:'team'};
  selection.workflow.snapshot_json.pipeline_work={reference};
  selection.workflow.snapshot_json.task_pause={settling:false,previous_state:'ready'};
  selection.workflow.task_control_action='resume';
  selection.workflow.task_delivery={files:[],show_report:false};
  const team={data:{runtime:{status:'running'},pipeline:{positions:[],states:[]}},flowStates:{42:{}}};
  const requests=[];
  Object.assign(context,{
    RunTeamsSourcePipelines:{taskWorkspace:()=>team,current:()=>team,taskCardControl:()=>({}),
      refreshOpenWork:()=>{}},
    RunTeamsWorkRecords:ui,RunTeamsConfigurationFields:{bindCredentialEditor() {}},
    RunTeamsLocale:{t:(_key,vars,fallback)=>String(fallback??'').replace(/\{(\w+)\}/g,(_,name)=>vars[name]??'')},
    requestDetailWorkspaceLeave:()=>false,
    api:async (path,method,data)=>{requests.push({path,method,data});return {state:'ready'};},render(){},
  });
  context.S.sel=selection;
  vm.runInContext(fs.readFileSync('web/ui/source-pipeline-panels.js','utf8'),context);
  context.RunTeamsSourcePipelinePanels=context.window.RunTeamsSourcePipelinePanels;
  const draw=()=>ui.taskDetail(selection).body;
  assert.match(draw(),/这项任务已暂停。[^]*controlTask\('resume'\)[^]*>继续<\/span>/);
  assert.doesNotMatch(draw(),/openTaskRepair\(\)/);
  await ui.controlTask('resume');
  assert.equal(requests[0].path,'/api/device/work/workflows/42/resume');
  assert.equal(requests[0].data.reference,reference);
  delete selection.workflow.snapshot_json.task_pause;
  selection.workflow.task_control_action=null;
  assert.doesNotMatch(draw(),/openTaskRepair\(\)|controlTask\('resume'\)/);
});

test('an outdated independent task read cannot replace a newer selection', async () => {
  const {context, ui} = fixture();
  const selection = task('running');selection.employeeTask = true;
  context.S.sel = selection;ui.taskDetail(selection);
  let finish;
  context.api = () => new Promise(resolve => {finish = resolve;});
  const pending = ui.refreshEmployeeTask(selection);
  const next = context.S.sel = {type: 'employee-configuration'};
  finish({...selection.workflow, state: 'completed'});
  await pending;
  assert.equal(context.S.sel, next);
  assert.equal(selection.workflow.state, 'running');
});

test('task images request only thumbnails and a slow first image does not block the second', async () => {
  const {context, ui} = fixture();
  const selection = task('completed');
  const identifier = 'a'.repeat(64);
  selection.workflow.task_delivery = {files: [
    {id: 'attachment:12:' + identifier, document_id: 12, asset_id: identifier, name: 'report.png'},
    {id: 21, name: 'artifact.webp'},
  ]};
  const rows = selection.workflow.task_delivery.files.map(file => {
    const img = {hidden: true, parentElement: {classList: {add() {}}}};
    return {img, isConnected: true, dataset: {deliveryFile: String(file.id), deliveryMedia: 'image'},
      querySelector: key => key === 'img' ? img : null};
  });
  let notify;
  const requests = new Map();
  class Observer {
    constructor(callback) { notify = () => callback(rows.map(target => ({target, isIntersecting: true})), this); }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  context.window.IntersectionObserver = context.IntersectionObserver = Observer;
  context.document.querySelector = () => ({querySelectorAll: () => rows});
  Object.assign(context, {
    requestAnimationFrame: run => run(), resultEvidenceScope: () => 'scope', resultEvidenceIcon: () => 'image',
    resultEvidencePreviewKind: () => 'image', deviceWorkPath: path => path.replace('/api/core/', '/api/device/work/'),
    api: path => new Promise(resolve => requests.set(path, resolve)),
  });
  context.S.sel = selection;
  ui.taskDetail(selection);
  notify();
  const paths = ['/api/device/work/documents/12/assets/' + identifier + '/thumbnail', '/api/device/work/artifacts/21/thumbnail'];
  assert.deepEqual([...requests.keys()], paths);

  const result = {width: 600, height: 300, thumbnail: 'data:image/webp;base64,AAAA'};
  requests.get(paths[1])(result);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(rows[0].img.hidden, true);
  assert.equal(rows[1].img.src, result.thumbnail);
  requests.get(paths[0])(result);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(rows[0].img.src, result.thumbnail);
});

test('reopening a report reuses its saved version and loads a newer one when available', async () => {
  const {context, ui} = fixture();
  const results = fs.readFileSync('web/modules/results.js', 'utf8');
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
  vm.runInContext(results.slice(results.indexOf('let _contextResultsSequence='), results.indexOf('function revealContextResultReference(')), context);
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

test('completed pipeline task delivery prefers report_name and run rows keep role badges off the title line', () => {
  const {ui} = fixture();
  const row = ui.rowMarkup({
    key: 'workflow-9',
    title: '去重归档 6 条 GitHub 与 B 站条目',
    summary: '去重归档 6 条 GitHub 与 B 站条目：GitHub 前三均为 14 万 Star 以上框架。',
    executionRole: '去重清洗与归档',
    state: 'completed',
  }, 'void 0');
  assert.match(row, /<span class="result-delivery-title"><b title="去重归档 6 条 GitHub 与 B 站条目">去重归档 6 条 GitHub 与 B 站条目<\/b><\/span>/);
  assert.match(row, /class="result-delivery-conclusion"[^>]*>GitHub 前三均为 14 万 Star 以上框架。<\/span>/);
  assert.match(row, /class="work-record-meta-line"><span class="work-record-state work-record-role" title="去重清洗与归档">去重清洗与归档<\/span>/);

  const panelsSource = fs.readFileSync('web/ui/source-pipeline-panels.js', 'utf8');
  const fnSource = panelsSource.match(/function taskReportDelivery\([^]*?\n}/)[0];
  const panelCtx = vm.createContext({
    current: () => ({reference: {source_id: 'p1'}}),
    owned: () => true,
    host: () => ({request: async () => ({document_id: 88})}),
    S: {},
    workText: (_k, fallback) => fallback,
  });
  vm.runInContext(fnSource, panelCtx);
  const delivery = panelCtx.taskReportDelivery({
    workflow: {
      id: 9,
      state: 'completed',
      task: {title: 'GitHub 与 B 站各 3 条'},
      task_delivery: {show_report: true, report_name: 'openclaw 39 万 Star 领跑，B 站实操破百万播放'},
      artifacts: [],
    },
  }, false);
  assert.equal(delivery.name, 'openclaw 39 万 Star 领跑，B 站实操破百万播放');
});

test('run rows suppress work_name boilerplate duplicating the position and number retries clearly', () => {
  const {context, ui} = fixture();
  const reference = {source_id: 'reach-pipeline'};
  const positions = [{key: 'curate', name: '去重清洗与归档'}];
  const pipelineWork = {reference, asset: {pipeline: {positions}}};
  const work = {id: 99, state: 'running', snapshot_json: {pipeline_work: pipelineWork}, events: []};
  context.window.RunTeamsSourcePipelines = {
    taskWorkspace: () => ({reference, data: {pipeline: {positions}}}),
    referenceKey: ref => ref?.source_id,
  };
  const retryRun = {
    id: 25, attempt: 5, position_key: 'curate', state: 'running',
    work_name: '去重清洗并归档结构化采集报告',
    input_json: {pipeline_work: pipelineWork}, output_json: {},
  };
  const firstRun = {...retryRun, id: 21, attempt: 1, state: 'failed', failure_reason: 'Tool action failed'};
  const markup = ui.attemptsMarkup(work, [retryRun, firstRun]);
  assert.doesNotMatch(markup, /去重清洗并归档结构化采集报告/);
  assert.match(markup, /data-attempt-id="25"[^]*?<b title="第 5 次">第 5 次<\/b>/);
  assert.match(markup, /data-attempt-id="21"[^]*?<b title="运行详情">运行详情<\/b>/);
  assert.match(markup, /work-record-role" title="去重清洗与归档">去重清洗与归档<\/span>/);
});

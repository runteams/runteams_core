const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const {conversationSource} = require('./page_source.cjs');

function bindDrawerSections(context) {
  context.render ??= () => {};
  context.window.addEventListener = () => {};
  context.ResizeObserver = class {};
  vm.runInContext(fs.readFileSync('web/ui/employee-drawer-header.js', 'utf8'), context);
  context.RunTeamsEmployeeDrawerHeader = context.window.RunTeamsEmployeeDrawerHeader;
  vm.runInContext(fs.readFileSync('web/ui/load-failure.js', 'utf8'), context);
  context.RunTeamsLoadFailure = context.window.RunTeamsLoadFailure;
  vm.runInContext(fs.readFileSync('web/ui/work-records.js', 'utf8'), context);
  context.RunTeamsWorkRecords = {...context.window.RunTeamsWorkRecords,...context.RunTeamsWorkRecords};
}

test('quick questions hide the chevron but still collapse independently of Add', () => {
  let Questions;
  const context = vm.createContext({
    window:{}, S:{sel:{type:'source-pipeline',id:'settings'}}, esc:String, ICON:name=>`<svg data-icon="${name}"></svg>`,
    RunTeamsLocale:{t:key=>key}, HTMLElement:class {}, customElements:{define:(_,ctor)=>{ Questions=ctor; }},
  });
  bindDrawerSections(context);
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),context);
  context.RunTeamsAssetOverview=context.window.RunTeamsAssetOverview;
  vm.runInContext(fs.readFileSync('web/ui/asset-questions.js','utf8'),context);
  const questions=new Questions();
  questions.info={id:1,kind:'pipeline',questions:[]};
  questions.draw();
  assert.match(questions.innerHTML, /aria-expanded="true" aria-controls="overview-questions-section".*<\/button><\/h3><button [^>]*data-action="add"/s);
  assert.doesNotMatch(questions.innerHTML, /data-icon="chev"/);
  context.S.sel.overviewCollapsed=new Set(['overview-questions-section']);
  questions.draw();
  assert.match(questions.innerHTML, /aria-expanded="false".*data-action="add".*id="overview-questions-section" hidden.*class="dq-list"/s);
  assert.doesNotMatch(questions.innerHTML, /data-icon="chev"/);
  // During the exit animation the cloned questions reconnect after selection clears.
  context.S.sel=null;
  questions.draw();
  assert.match(questions.innerHTML, /overview-questions-section/);
  questions.saveSource=()=>{};
  questions.draw();
  assert.doesNotMatch(questions.innerHTML, /settings-section-toggle|overview-questions-section/);
});

test('pipeline quick questions replace the live draft even when it already contains the question', () => {
  const question = {title:'检查翻译',prompt:'检查项目漏译。'};
  const other = {title:'扩展语言',prompt:'给项目增加一种语言。'};
  const folder = {kind:'folder_path',path:'/project'};
  const panel = {id:7,input:'旧草稿',attachments:[folder]};
  const workspace = {workPanel:panel,data:{pipeline:{quick_questions:[question,other]}}};
  const editor = {isContentEditable:true,textContent:panel.input,style:{},scrollHeight:82,focus() {},closest:() => null};
  const context = vm.createContext({
    S:{conversationPanel:panel},document:{getElementById:() => editor},
    current:() => workspace,recoveryBlocked:() => false,
    setConversationDraftValue:(_surface,value) => {panel.input = value;},
    setConversationInputValue:(box,value) => {box.textContent = value;},
    render() {},restoreConversationSelection() {},
  });
  vm.runInContext(conversationSource(), context);
  const pipelines = fs.readFileSync('web/ui/source-pipelines.js', 'utf8');
  vm.runInContext(pipelines.slice(pipelines.indexOf(' function dockPanel('), pipelines.indexOf(' function dockSessionKey(')), context);
  const click = item => context.insertQuickQuestion({dataset:{workExample:JSON.stringify(item)}});

  click(question);
  assert.equal(panel.input, question.prompt);
  assert.equal(editor.textContent, question.prompt);
  panel.input = editor.textContent = question.prompt + '\n后来补的文字';
  click(question);
  assert.equal(panel.input, question.prompt);
  assert.equal(editor.textContent, question.prompt);
  click(other);
  assert.equal(panel.input, other.prompt);
  assert.equal(editor.textContent, other.prompt);
  assert.deepEqual(panel.attachments, [folder]);
});

test('employee overview answers one request, including all its questions, in one submission', async () => {
  const request = {id: 'meeting', status: 'pending', questions: [
    {id: 'time', question: '时段', options: [{label: '上午'}, {label: '下午'}]},
    {id: 'room', question: '会议室', options: [{label: '一楼'}]},
  ]};
  const other = {id: 'reply', status: 'pending', questions: [{id: 'reply', question: '回复', options: []}]};
  const message = {streaming: true, trace: {requests: [request, other]}};
  const panel = {id: 7, messages: [message]};
  const sent = [];
  const context = vm.createContext({
    window: {RunTeamsAssetOverview: {employee: () => true}},
    S: {conversationPanel: panel}, ICON: () => '', esc: String, renderMarkdown: String,
    api: async (url, method, body) => {sent.push({url, method, body});return {accepted: true};},
  });
  vm.runInContext(conversationSource(), context);
  context.conversationQuestionRefresh = () => {};
  const show = () => context.conversationQuestionDock('panel','overview');
  assert.match(show(), /会议室/);
  assert.doesNotMatch(show(), /下一步|上一步|data-question-id="reply"/);
  context.conversationQuestionSelect('panel', 0, 1, 0);
  await context.conversationQuestionSubmit('panel', 0);
  assert.equal(sent.length, 0);
  context.conversationQuestionSelect('panel', 0, 0, 1);
  await context.conversationQuestionSubmit('panel', 0);
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0])), {
    url: '/api/chat/7/interaction', method: 'POST',
    body: {request_id: 'meeting', answers: {time: {answers: ['下午']}, room: {answers: ['一楼']}}},
  });
  assert.equal(other.status, 'pending');
  assert.match(show(), /data-question-id="reply"/);
});

function choiceCard({overview=false,multiSelect=false}={}) {
  const question={id:'scope',question:'要怎么继续？',multiSelect,options:[{label:'恢复团队'},{label:'保持暂停'}]};
  const request={id:'choice',status:'pending',isBlocking:false,questions:[question]};
  const message={streaming:true,trace:{requests:[request]}};
  const sent=[];
  const context=vm.createContext({
    window:{RunTeamsAssetOverview:{employee:()=>overview}},document:{querySelector:()=>null},
    S:overview?{conversationPanel:{id:7,messages:[message]}}:{chatId:7,chatMsgs:[message]},
    ICON:()=>'',esc:String,renderMarkdown:String,
    api:(url,method,body)=>new Promise(resolve=>sent.push({url,method,body,resolve})),
  });
  vm.runInContext(conversationSource(),context);
  context.conversationQuestionRefresh=()=>{};
  return {context,request,message,sent,surface:overview?'panel':'chat'};
}

test('one click submits a standalone choice in either surface and blocks duplicate sends', async () => {
  for(const overview of [false,true]){
    const {context,request,message,sent,surface}=choiceCard({overview});
    const show=()=>context.conversationDockCard(message,0,surface,request);
    assert.doesNotMatch(show(),/role="radio"|is-single-option selected/);
    assert.match(show(),/class="agent-question-submit" disabled/);
    assert.equal(context.conversationQuestionSelect(surface,0,0,0,'stale'),undefined);
    const first=context.conversationQuestionSelect(surface,0,1,0,request.id);
    context.conversationQuestionSelect(surface,0,0,0,request.id);
    assert.equal(sent.length,1);
    assert.equal(sent[0].body.answers.scope.answers[0],'保持暂停');
    assert.match(show(),/agent-question-choice-status/);
    sent[0].resolve({error:'连接中断'});
    await first;
    assert.match(show(),/连接中断/);
    const retry=context.conversationQuestionSelect(surface,0,1,0,request.id);
    assert.deepEqual(sent[1].body,sent[0].body);
    sent[1].resolve({accepted:true});
    await retry;
    assert.equal(request.status,'answered');
  }
});

test('arrow navigation does not submit and typed or multiple answers still wait for Send', async () => {
  const {context,message,request,surface,sent}=choiceCard();
  let focused;
  const buttons=[{focus:()=>{focused=0;}},{focus:()=>{focused=1;}}];
  context.conversationQuestionKeydown({key:'ArrowDown',target:buttons[0],preventDefault(){},
    currentTarget:{classList:{contains:()=>true},querySelectorAll:()=>buttons}},surface,0);
  assert.equal(focused,1);
  context.conversationQuestionCustom(surface,0,'先确认范围');
  assert.equal(sent.length,0);
  assert.doesNotMatch(context.conversationDockCard(message,0,surface,request),/class="agent-question-submit" disabled/);
  const custom=context.conversationQuestionSubmit(surface,0);
  assert.equal(sent[0].body.answers.scope.answers[0],'先确认范围');
  sent[0].resolve({accepted:true});
  await custom;

  const many=choiceCard({multiSelect:true});
  many.context.conversationQuestionSelect(many.surface,0,0);
  many.context.conversationQuestionSelect(many.surface,0,1);
  assert.equal(many.sent.length,0);
  const multiple=many.context.conversationQuestionSubmit(many.surface,0);
  assert.equal(many.sent[0].body.answers.scope.answers.join(','),'恢复团队,保持暂停');
  many.sent[0].resolve({accepted:true});
  await multiple;
});

test('reopening a question from an employee chat moves it from the overview into the composer', async () => {
  const request = {id:'choice',status:'pending',questions:[
    {id:'a',question:'Which task?',options:[{label:'Audit'}]},
    {id:'b',question:'Which file?',options:[]},
  ]};
  const message = {streaming:true,trace:{requests:[request]}};
  const panel = {id:7,messages:[{role:'user',text:'Please check'},message]};
  const context = vm.createContext({
    window:{RunTeamsAssetOverview:{employee:()=>true}},document:{activeElement:null},
    S:{conversationPanel:panel},ICON:()=>'',esc:String,renderMarkdown:String,requestAnimationFrame:()=>{},
  });
  vm.runInContext(conversationSource(),context);
  context.conversationQuestionRefresh=()=>{};
  const dock=placement=>context.conversationQuestionDock('panel',placement);
  assert.match(dock('overview'),/data-question-id="choice"/);
  assert.doesNotMatch(dock('composer'),/data-question-id/);
  context.conversationQuestionOpen('panel','choice');
  assert.doesNotMatch(dock('overview'),/data-question-id/);
  assert.match(dock('composer'),/Which task\?/);
  context.conversationQuestionSelect('panel',1,0);
  await context.conversationQuestionSubmit('panel',1);
  assert.match(dock('composer'),/Which file\?/);
});

test('late activity reads cannot replace the next asset’s records', async () => {
  const first = {type: 'employee-overview', id: 1};
  const second = {type: 'employee-overview', id: 2};
  const state = {sel: first};
  let finish;
  const context = vm.createContext({
    window: {}, S: state, RunTeamsSourcePipelines: {current: () => null},
    RunTeamsWorkRecords: {scopeForPanel: () => ({employee_id: 1}), readResults: data => data},
    api: () => new Promise(resolve => {finish = resolve;}), render() {},
  });
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js', 'utf8'), context);
  const pending = context.window.RunTeamsAssetOverview.load();
  state.sel = second;
  finish({results: [{key: 'private-to-first'}]});
  await pending;
  assert.equal(second.overviewRecords, undefined);
  assert.equal(first.overviewRecords, undefined);
});

test('employee and pipeline tools start expanded and preserve a manual collapse across renders', () => {
  const context = vm.createContext({
    window: {}, S: {}, ICON: () => '', esc: String,
    RunTeamsHost: {session: {workspace: () => true}},
    RunTeamsSourcePipelines: {current: () => null},
    RunTeamsEmptyStates: {markup: () => ''},
    RunTeamsEmployeeAutomation: {overviewSection: () => ''},
  });
  bindDrawerSections(context);
  for (const name of ['asset-interfaces','asset-overview']) {
    vm.runInContext(fs.readFileSync('web/ui/'+name+'.js','utf8'),context);
  }
  context.window.RunTeamsAssetInterfaces=context.RunTeamsAssetInterfaces;
  const overview=context.window.RunTeamsAssetOverview;
  const needs=[{ref:'service:github',via:'tool:browser',optional:true},
    {ref:'tool:browser'},{ref:'service:web'}, {ref:'model:codex'}];
  const interfaces=overview.pipelineInterfaces({
    employees:[{member_ref:'one',skills:[{key:'unused',needs:[{ref:'tool:shell'}]}, {key:'selected',needs}]}],
    asset:{pipeline:{positions:Array(2).fill({employee_ref:'one',skill_key:'selected'})}},
  });
  const draw=interfaces=>overview.shell({title:'Demo',interfaces});
  for (const type of ['source-pipeline','employee-overview']) {
    context.S.sel={type,id:'settings',overviewRecords:[]};
    assert.doesNotMatch(draw({needs:[{ref:'model:codex'}]}),/class="overview-tools-count"/);
    const data=type==='source-pipeline'?interfaces:{needs};
    const html=draw(data);
    assert.deepEqual([...html.matchAll(/<!--overview:([a-z-]+)-->/g)].map(match=>match[1]), [
      'identity','questions','sample','pending','deliveries','activity','automation','knowledge',
      'standard','configuration','extras','tools','version',
    ]);
    const tools=html.match(/<!--overview:tools-->(.*?)<!--\/overview:tools-->/s)[1];
    assert.match(tools,/aria-expanded="true" aria-controls="overview-tools-section".*overview-tools-count">3</s);
    assert.equal(tools.match(/<ul>/g).length,1);
    assert.equal(tools.match(/<li /g).length,3);
    assert.match(tools,/<ul>.*GitHub · 按需使用.*浏览器控制.*网页.*<\/ul>/s);
    assert.doesNotMatch(tools,/<h4|运行代码|Codex|is-compact/);
    context.S.sel.overviewCollapsed=new Set(['overview-tools-section']);
    assert.match(draw(data),/aria-expanded="false" aria-controls="overview-tools-section".*id="overview-tools-section" hidden/s);
  }
  const inputs=context.RunTeamsAssetInterfaces.list({needs:[{ref:'input:file',name:'<file>'}]});
  assert.match(inputs.html,/&lt;file&gt;/);
  assert.doesNotMatch(inputs.html,/<file>/);
});

test('overview lists finalized documents and files directly, with overflow only above two items', async () => {
  const selection = {type: 'employee-overview', overviewLoading: true};
  const context = vm.createContext({
    RunTeamsHost: {session: {workspace: () => true}},
    window: {}, S: {sel: selection}, esc: String, ICON: () => '',
    RunTeamsEmptyStates: {markup: kind => `<figure data-kind="${kind}"></figure>`},
    RunTeamsSkeletons: {region: () => '<div aria-busy="true"></div>'},
    RunTeamsEmployeeAutomation: {overviewSection: () => ''},
    RunTeamsWorkRecords: {rowMarkup: row => `<button>${row.key}</button>`},
  });
  bindDrawerSections(context);
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js', 'utf8'), context);
  const opened=[];
  context.openDocumentReaderById=()=>assert.fail('deliverables open in the file browser dialog');
  context.openResultEvidenceFile=(id,files)=>opened.push([id,files[0].name,files[0].purpose,files[0].storage_scope]);
  const hostSource=fs.readFileSync('web/modules/results.js','utf8');
  for(const name of ['resultEvidencePreviewKind','resultEvidenceIcon']){
    vm.runInContext(hostSource.match(new RegExp('function '+name+'\\([^]*?\\n}'))[0],context);
  }
  const render = () => context.window.RunTeamsAssetOverview.shell({title:'Employee',avatar:''});
  assert.match(render(), /overview-loading-bar/);
  assert.match(render(), /settings-section-bar.*workRecords\.executions.*rail-section-loading-mark.*overview-activity-section/s);
  assert.doesNotMatch(render(), /settings-section-footer-action|<figure/);
  assert.doesNotMatch(render(), /overview-delivery-section/);
  selection.overviewLoading = false;
  selection.overviewError = true;
  assert.match(render(), /settings-section-bar.*data-read-retry="RunTeamsAssetOverview.load\(\)".*title="重新加载 · 无法读取工作记录"/s);
  assert.doesNotMatch(render(), /data-load-failure|<figure/);
  selection.overviewError = false;
  selection.overviewRecords = [];
  assert.match(render(), /<figure data-kind="records"/);
  assert.match(render(), /workRecords\.executions/);
  assert.doesNotMatch(render(), /settings-section-footer-action/);
  assert.doesNotMatch(render(), /overview-delivery-section/);
  for(const count of [1,2]){
    selection.overviewRecords=Array.from({length:count},(_,i)=>({key:'finished-'+i,outputs:[]}));
    assert.doesNotMatch(render(), /settings-section-footer-action/);
  }
  assert.doesNotMatch(render(), /overview-delivery-section/);
  const file={id:33,name:'final.pdf',purpose:'deliverable'};
  selection.overviewRecords = [
    {key:'waiting',state:'needs_human',report_document:{id:4,name:'Progress only'}},
    {key:'one',state:'completed',delivery_document:{id:10,name:'Final document'},report_document:{id:9,name:'Draft'}},
    {key:'two',state:'completed',contributions:[{artifacts:[file,file,{id:44,name:'Evidence',purpose:'evidence'}]}]},
  ];
  const sections=()=>[...render().matchAll(/<section class="drawer-settings-section overview-section[^"]*">.*?<\/section>/gs)].map(match=>match[0]);
  assert.match(sections()[0],/data-app-i18n="workRecordDetail\.deliverables">成果<\/span>.*aria-label="成果" data-app-i18n-aria-label="workRecordDetail\.deliverables"/s);
  assert.match(sections()[0],/class="work-deliverable-title".*Final document.*>任务报告<.*final.pdf.*>PDF</s);
  assert.doesNotMatch(sections()[0],/Progress only|Draft|Evidence|settings-section-footer-action/);
  const actionRows=[...sections()[0].matchAll(/<div class="work-delivery-file-row[^"]*" role="listitem">([\s\S]*?)<\/div>/g)];
  assert.equal(actionRows.length,2);
  for(const [,row] of actionRows){
    assert.match(row,/<button[^>]+work-delivery-file[^>]+onclick="RunTeamsAssetOverview.openDelivery/);
    assert.match(row,/<button[^>]+work-delivery-more[^>]+onclick="RunTeamsAssetOverview.deliveryMenu/);
  }
  assert.match(sections()[1],/data-app-i18n="workRecords\.executions">运行记录<\/span>.*settings-section-footer-action.*aria-label="运行记录" data-app-i18n-aria-label="workRecords\.executions"/s);
  for(const [filename,icon] of [
    ['cover.png','image'],['take.mp3','audio'],['cut.mp4','video'],
    ['bundle.zip','package'],['unknown.bin','file'],
  ]){
    context.ICON=name=>`<svg data-icon="${name}"></svg>`;
    const row=context.RunTeamsWorkRecords.overviewDeliveryRowMarkup({name:filename},'file');
    for(const token of [`data-icon="${icon}"`,filename,'aria-haspopup="dialog"'])assert.ok(row.includes(token));
  }
  await context.window.RunTeamsAssetOverview.openDelivery('doc-10');
  context.window.RunTeamsAssetOverview.openDelivery('file-33');
  assert.deepEqual(JSON.parse(JSON.stringify(opened)),[[10,'Final document','document','device'],[33,'final.pdf','deliverable',null]]);
  const revealed=[];
  let reveal;
  context.openMenu=(_button,[action])=>{assert.equal(action.labelKey,'pipelineWork.deliveryReveal');reveal=action.fn;};
  context.api=async route=>{
    revealed.push(route);
    return {ok:true};
  };
  for(const key of ['doc-10','file-33']){
    context.window.RunTeamsAssetOverview.deliveryMenu({isConnected:true,dataset:{deliveryFile:key}});
    await reveal();
  }
  assert.deepEqual(revealed,['/api/device/work/artifacts/10/reveal','/api/device/work/artifacts/33/reveal']);
  selection.overviewRecords.push({key:'three',state:'recorded',report_document:{id:77,name:'Third document'}});
  assert.match(sections()[0],/settings-section-footer-action/);
  assert.doesNotMatch(sections()[0],/Third document/);
  context.render=render;
  context.document={querySelector:()=>null};
  const overview=context.window.RunTeamsAssetOverview;
  overview.toggleDeliveries();
  assert.match(sections()[0], /settings-section-footer-action[^>]*aria-expanded="true".*收起.*Third document/s);
  assert.match(sections()[1], /workRecords\.executions/);
  overview.openDelivery('doc-77');
  assert.equal(opened.at(-1)[0],77);
  overview.toggleDeliveries();
  assert.match(sections()[0], /settings-section-footer-action[^>]*aria-expanded="false".*查看全部/s);
  assert.doesNotMatch(sections()[0], /Third document/);
  overview.toggleActivity();
  assert.match(sections()[1], /settings-section-footer-action[^>]*aria-expanded="true".*收起.*<button>three<\/button>/s);
  assert.doesNotMatch(sections()[0], /Third document/);
  overview.toggleActivity();
  assert.match(sections()[1], /aria-expanded="false"/);
  assert.doesNotMatch(sections()[1], /<button>three<\/button>/);
});

test('overview restores module choices before layout without requesting manual motion', () => {
  const stored = new Map();
  const source = fs.readFileSync('web/ui/asset-overview.js', 'utf8');
  function visit(width, kind, query = '') {
    const url = new URL('http://localhost/workspace' + query);
    const panel = {id: 5}, workspace = {data: {}};
    const state = {surface: kind === 'pipeline' ? 'source-pipeline' : 'team', conversationPanel: panel};
    const context = vm.createContext({
      window: {innerWidth: width}, S: state, location: url, URL,
      activeRailWidth: () => 280, activeRightDetailWidth: () => 360, RIGHT_DETAIL_MAIN_MIN: 360,
      appRouteLocation: () => url, detailWorkspaceContext: () => kind,
      RunTeamsSourcePipelines: {current: () => kind === 'pipeline' ? workspace : null},
      RunTeamsEmployeeDirectory: {employeePanel: value => value === panel},
      localStorage: {getItem: k => stored.get(k), setItem: (k,v) => stored.set(k,v)},
      sessionStorage: {setItem() {}}, queueMicrotask() {},
      selectDetailWorkspace: next => state.sel = next,
    });
    vm.runInContext(source, context);
    const overview = context.window.RunTeamsAssetOverview;
    overview.prepare(kind === 'pipeline', kind === 'employee');
    assert.equal(overview.takeManualMotion(), false);
    return {state, overview};
  }
  const {overview, state} = visit(1100, 'employee');
  assert.equal(state.sel.type, 'employee-overview');
  overview.closed();
  assert.equal(overview.takeManualMotion(), true);
  assert.equal(visit(1440, 'employee').state.sel, undefined);
  assert.equal(visit(1099, 'pipeline').state.sel, undefined);
  stored.clear();
  assert.equal(visit(1440, 'pipeline', '?workflow=9').state.sel, undefined);
  assert.equal(visit(1440, 'pipeline').overview.pipeline(), true);
  stored.set('runteams.overview.open.pipeline', 'open');
  assert.equal(visit(820, 'pipeline').overview.pipeline(), false);
  assert.equal(stored.get('runteams.overview.open.pipeline'), 'open');
  assert.equal(visit(1440, 'pipeline').overview.pipeline(), true);
});

test('the header toggle closes a nested drawer and reopens the overview', () => {
  const state = {sel:{type:'source-pipeline',id:'work'},_selKey:'source-pipeline:work'};
  const preferences = new Map();
  const context = vm.createContext({
    S:state, window:{}, ICON:String,
    RunTeamsShell:{headerAction:options=>options},
    RunTeamsSourcePipelines:{current:()=>({})},
    RunTeamsSourcePipelinePanels:{settings:()=>{state.sel={type:'source-pipeline',id:'settings'};state._selKey='source-pipeline:settings';}},
    localStorage:{setItem:(key,value)=>preferences.set(key,value)},
    requestDetailWorkspaceLeave:()=>false,selectDetailWorkspace:selection=>{state.sel=selection;},
    render:()=>{state._selKey='';},
  });
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),context);
  const overview=context.window.RunTeamsAssetOverview;
  assert.equal(overview.active(),false);
  assert.equal(overview.trigger().selected,true);
  overview.toggle();
  assert.equal(state.sel,null);
  assert.equal(overview.trigger().selected,false);
  assert.equal(preferences.get('runteams.overview.open.pipeline'),'closed');
  overview.toggle();
  assert.equal(overview.pipeline(),true);
  assert.equal(overview.trigger().selected,true);
});

test('open drawers reserve description and employee shortcuts in both startup renders', () => {
  for (const kind of ['employee', 'pipeline']) {
    const url = new URL('http://localhost/workspace');
    const context = vm.createContext({
      window:{innerWidth:1440,RunTeamsHost:{pages:{}}}, location:url, URL, S:{surface:'team'},
      appRouteLocation:()=>url, loadRightDetailWidth:()=>360,
      activeRailWidth:()=>280, activeRightDetailWidth:()=>360, RIGHT_DETAIL_MAIN_MIN:360,
      RunTeamsSourcePipelines:{current:()=>null},
      RunTeamsRoutes:{preview:()=>({kind:kind==='employee'?'bot':'source-pipeline'})},
      RunTeamsLocale:{t:key=>key},esc:String,
    });
    bindDrawerSections(context);
    vm.runInContext(fs.readFileSync('web/ui/page-skeletons.js','utf8'),context);
    context.RunTeamsSkeletons=context.window.RunTeamsSkeletons;
    vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),context);
    const overview=context.window.RunTeamsAssetOverview;
    const cold=overview.pendingPage('<main></main>',{});
    const hydrating=overview.prepare(kind==='pipeline',kind==='employee').content();
    for(const markup of [cold,hydrating]){
      assert.equal((markup.match(/overview-loading-bar/g)||[]).length,3);
      assert.match(markup,/overview-deliveries[\s\S]+overview-activity[\s\S]+overview-automation[\s\S]+overview-configuration/);
      assert.match(markup,/data-skeleton-region="overview-activity"/);
      assert.match(markup,/data-skeleton-region="overview-automation"/);
      for(const list of ['overview-deliveries','overview-activity','overview-automation']){
        const section=markup.split('data-skeleton-region="'+list+'"')[1].split('</section>')[0];
        assert.equal((section.match(/data-skeleton-row/g)||[]).length,2);
      }
      assert.doesNotMatch(markup,/<h3>|<button/);
      assert.equal(markup.includes('data-skeleton-region="overview-runtime"'),kind==='employee');
      assert.match(markup,/data-skeleton-region="overview-description"/);
      assert.equal(markup.includes('data-skeleton-region="overview-examples"'),kind==='employee');
    }
  }
});

test('refresh keeps the employee chat drawer open while restoring its session', () => {
  const url=new URL('http://localhost/employees/1a000001/chats/2b000002');
  const placeholder={kind:'general'}, restored={id:42,kind:'general',context:{context_type:'worker'}};
  const startup={deferChrome:true,chromeReady:false,panel:placeholder};
  const state={surface:'team',conversationPanel:placeholder,workspaceStartup:startup};
  let preference='open';
  const context=vm.createContext({
    window:{},S:state,location:url,URL,
    RunTeamsRoutes:{preview:()=>({kind:'chat',ownerPath:'/employees/1a000001'})},
    RunTeamsEmployeeDirectory:{employeePanel:p=>p===restored},
    localStorage:{getItem:()=>preference,setItem(){}},
    appRouteLocation:()=>url,detailWorkspaceContext:()=>'chat:42',
    selectDetailWorkspace:next=>state.sel=next,
  });
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),context);
  const prepare=()=>context.window.RunTeamsAssetOverview.prepare(false,true);
  assert.equal(prepare().key,'overview-pending:employee');
  preference='closed';
  assert.equal(prepare(),null);
  preference='open';
  startup.navigationDetached=true;
  assert.equal(prepare(),null);
  startup.navigationDetached=false;
  state.conversationPanel=restored;
  prepare();
  assert.equal(state.sel.type,'employee-overview');
  assert.equal(state.sel.id,42);
});

test('pipeline activity uses the matching work record and keeps new board tasks visible', () => {
  const records = [
    {key:'new',state:'ready',title:'GitHub 与 B 站各 3 条',objective:'New task objective',updated_at:'2026-12-01T12:00:00Z'},
    {key:'waiting',state:'needs_human',title:'GitHub 与 B 站深挖',summary:''},
  ];
  const selection = {
    type:'source-pipeline',id:'settings',
    overviewWorkRevision:JSON.stringify(records.map(row=>[row.key,row.state,row.updated_at])),
    overviewRecords:[
      {key:'unrelated',state:'needs_human',summary:'Another task'},
      {key:'waiting',state:'needs_human',execution_title:'B 站接口返回 412 待确认',summary:'Waiting for the editor to sign in',execution_position:{key:'review',name:'Review'}},
    ],
  };
  const context = vm.createContext({
    RunTeamsHost: {session: {workspace: () => true}},
    window:{},S:{sel:selection},esc:String,ICON:()=>'',RunTeamsEmployeeAutomation:{overviewSection:()=>''},
    RunTeamsSourcePipelines:{current:()=>null},
    RunTeamsWorkRecords:{rowMarkup:row=>[row.title,row.summary,row.executionRole,row.updated_at,row.previousTime].filter(Boolean).join('|')},
  });
  bindDrawerSections(context);
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),context);
  const render = () => context.window.RunTeamsAssetOverview.shell({title:'Pipeline',avatar:'',records});
  assert.match(render(),/GitHub 与 B 站各 3 条\|New task objective\|2026-12-01T12:00:00Z/);
  assert.match(render(),/B 站接口返回 412 待确认\|Waiting for the editor to sign in\|Review\|2026-12-01T12:00:00Z/);
  assert.doesNotMatch(render(),/Another task/);
  selection.overviewRecords[1].state='completed';
  assert.doesNotMatch(render(),/Waiting for the editor to sign in|B 站接口返回 412 待确认/);
});

test('asset overviews share collapsible sections and the knowledge file row', async () => {
  const rows = [1,2,3].map(id => ({
    key:'workflow-'+id,state:'completed',title:'Work '+id,summary:'Summary '+id,
    delivery_document:{id,name:'Report '+id},
  }));
  rows[0].project_name='Travel';
  const selection = {type:'source-pipeline',id:'settings',overviewWorkRevision:JSON.stringify(rows.map(row=>[row.key,row.state,row.updated_at])),
    overviewRecords:rows};
  const context = vm.createContext({
    window:{}, S:{sel:selection}, esc:String, ICON:name=>`<svg data-icon="${name}"></svg>`,
    renderMarkdown:String, workRecordStateCopy:state=>({key:state,label:state}),coreWorkflowStateClass:state=>state,
    RunTeamsHost:{session:{workspace:()=>true}},
    RunTeamsEmployeeAutomation:{overviewSection:()=>''}, document:{querySelector:()=>null}, render(){},
  });
  bindDrawerSections(context);
  context.RunTeamsWorkRecords = {...context.window.RunTeamsWorkRecords,activityPreviews(){}};
  context.RunTeamsSourcePipelines = {current:()=>({})};
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),context);
  const overview = context.window.RunTeamsAssetOverview;
  const render = () => overview.shell({title:'Overview',avatar:'',records:rows});
  const withStandard = overview.shell({title:'Overview',avatar:'',records:rows,standardSection:'Guidelines'});
  assert.match(withStandard, /<!--\/overview:knowledge--><!--overview:standard-->Guidelines<!--\/overview:standard--><!--overview:configuration-->/);
  const section = name => render().match(new RegExp('<!--overview:'+name+'-->(.*?)<!--/overview:'+name+'-->','s'))[1];
  const deliveries = section('deliveries');
  assert.match(deliveries,/settings-section-toggle[^>]*aria-expanded="true"[^>]*>[\s\S]*data-icon="chev"/);
  assert.match(deliveries,/work-delivery-file-row is-document[\s\S]*data-result-key="doc-1"[\s\S]*Report 1[\s\S]*任务报告[\s\S]*work-delivery-more/);
  assert.match(deliveries,/<b class="work-deliverable-title" title="Report 1">Report 1<\/b><small data-app-i18n="pipelineWork.deliveryReport">任务报告<\/small>/);
  assert.doesNotMatch(deliveries,/Travel/);
  const ordinaryDocument=context.RunTeamsWorkRecords.overviewDeliveryRowMarkup(
    {id:4,name:'Notes · Report',purpose:'document'},'doc-4');
  assert.match(ordinaryDocument,/>Notes · Report<\/b>/);
  assert.doesNotMatch(ordinaryDocument,/work-record-project/);
  assert.match(deliveries,/settings-section-footer-action[^>]*aria-controls="overview-delivery-files"[^>]*>.*查看全部/s);
  assert.doesNotMatch(deliveries,/Report 3/);
  overview.toggleDeliveries();
  assert.match(section('deliveries'),/settings-section-footer-action[^>]*aria-expanded="true"[^>]*>.*收起[\s\S]*Report 3/);
  selection.overviewCollapsed = new Set(['overview-deliveries-section']);
  assert.match(section('deliveries'),/id="overview-deliveries-section" hidden/);

  assert.match(section('activity'),/settings-section-footer-action[^>]*aria-controls="overview-activity-records"[^>]*>.*查看全部[\s\S]*work-execution-list[\s\S]*result-delivery-summary/);
  assert.match(section('activity'),/<b title="Work 1">Work 1<\/b><\/span><span class="result-delivery-line"><span class="result-delivery-conclusion"[^>]*>Summary 1<\/span>/);
  assert.doesNotMatch(section('activity'),/Travel/);
  assert.doesNotMatch(section('activity'),/Work 3/);
  overview.toggleActivity();
  assert.match(section('activity'),/settings-section-footer-action[^>]*>.*收起[\s\S]*Work 3/);

  const reference = {source_id:'pipeline'};
  context.RunTeamsHost.session.workspace = () => false;
  context.RunTeamsSourcePipelines.current = () => ({reference});
  context.workspaceAccountCacheToken = () => 'account';
  context.workspaceDeviceStorageScope = () => 'device';
  context.RunTeamsLocale = {t:key=>key};
  context.S.conversationPanel={id:7};
  const hostSource=fs.readFileSync('web/modules/results.js','utf8');
  for(const name of ['resultEvidencePreviewKind','resultEvidenceIcon']){
    vm.runInContext(hostSource.match(new RegExp('function '+name+'\\([^]*?\\n}'))[0],context);
  }
  context.formatFileSize=size=>size+' B';
  for(const [type,owner] of [['source-pipeline',{reference}],['employee-overview',{chat:7}]]){
    selection.type=type;
    selection.knowledge={key:JSON.stringify(['account','device',owner]),owner,request:1,total:0,items:[]};
    const empty=section('knowledge');
    assert.match(empty,/settings-section-title">assetKnowledge.title<.*assetKnowledge.import.*type="file"/s);
    assert.doesNotMatch(empty,/settings-section-toggle|settings-section-body|overview-knowledge-files|assetKnowledge.empty/);
    selection.knowledge.error='failed';
    assert.match(section('knowledge'),/RunTeamsAssetOverview.retryKnowledge/);
    selection.knowledge={key:JSON.stringify(['account','device',owner]),owner,request:1,total:2,
      items:[{id:1,name:'Source 1.png',size:312},{id:2,name:'Source 2.xlsx',size:80}]};
    assert.match(render(),/<!--overview:deliveries-->[\s\S]+<!--overview:activity-->[\s\S]+<!--overview:automation-->[\s\S]+<!--overview:knowledge-->[\s\S]+<!--overview:configuration-->/);
    const knowledge=section('knowledge');
    assert.doesNotMatch(knowledge,/settings-section-footer-action/);
    assert.match(knowledge,/data-knowledge-image[^]*<img alt="" hidden>[^]*Source 1\.png[^]*<span>PNG<\/span> <span>312 B<\/span>/);
    assert.match(knowledge,/work-delivery-more[^>]*onclick="RunTeamsAssetOverview\.knowledgeMenu/);
    assert.match(knowledge,/data-icon="file-table"[^]*Source 2\.xlsx[^]*<span>XLSX<\/span> <span>80 B<\/span>/);
    assert.doesNotMatch(knowledge,/work-deliverable-action/);
    const calls=[];
    context.RunTeamsSourcePipelines.request=async(action,data)=>{
      calls.push([action,JSON.parse(JSON.stringify(data))]);
      return {ok:true,thumbnail:'data:image/webp;base64,AAAA'};
    };
    let menu;
    context.openMenu=(_button,items)=>{menu=items;};
    overview.knowledgeMenu({isConnected:true,dataset:{deliveryFile:'1'}});
    assert.deepEqual(menu.map(option=>option.labelKey).join(','),'pipelineWork.deliveryReveal,documentList.trash');
    await menu[0].fn();
    const image={hidden:true,parentElement:{classList:{add(){}}}};
    const target={isConnected:true,dataset:{source:'1'},querySelector:()=>image};
    overview.observeKnowledgeImages({querySelectorAll:()=>[target]});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(image.src,'data:image/webp;base64,AAAA');
    image.onload();
    assert.equal(image.hidden,false);
    assert.deepEqual(calls,[['asset-knowledge',{...owner,source:1,reveal:true}],['asset-knowledge',{...owner,source:1,thumbnail:true}]]);
    selection.knowledge.items.push({id:3,name:'Source 3'});
    selection.knowledge.total=3;
    assert.match(section('knowledge'),/settings-section-footer-action[^>]*aria-controls="overview-knowledge-files"[^>]*>.*查看全部[\s\S]*Source 2/);
    assert.doesNotMatch(section('knowledge'),/Source 3/);
    overview.toggleKnowledge();
    assert.match(section('knowledge'),/settings-section-footer-action[^>]*>.*收起[\s\S]*Source 3/);
  }
});

test('employee and pipeline settings share the same version toolbar in each state', () => {
  const state = {};
  const context = vm.createContext({
    window: {}, S: state, esc: String, ICON: () => '',
    RunTeamsSourcePipelines: {current: () => null},
    RunTeamsHost: {session: {workspace: () => true}},
    RunTeamsEmployeeAutomation: {overviewSection: () => ''},
    RunTeamsEmptyStates: {markup: () => ''},
    RunTeamsSkeletons: {statusAttrs: () => 'role="status"'},
  });
  bindDrawerSections(context);
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js', 'utf8'), context);
  const toolbar = (sel, props) => {
    state.sel = {...sel, overviewRecords: []};
    const html = context.window.RunTeamsAssetOverview.shell({title: 'Asset', avatar: '', ...props});
    return html.match(/<footer\b[^]*?<\/footer>/)?.[0] || '';
  };
  const render = props => {
    const employee = toolbar({type: 'employee-overview'}, props);
    assert.equal(toolbar({type: 'source-pipeline', id: 'settings'}, props), employee);
    return employee;
  };
  const publication = {id: 'versions', labelKey: 'versions', label: 'Versions', action: 'openVersions()',
    popup: 'dialog', expanded: false, disabled: true};
  const ready = render({version: '1.2.3', publication});
  assert.doesNotMatch(ready, /role="switch"/);
  assert.match(ready, /v1\.2\.3<\/span><button[^>]*onclick="openVersions\(\)"[^>]* disabled[^>]*aria-haspopup="dialog" aria-expanded="false"/);
  assert.doesNotMatch(render({version:'v2.0'}), /button|vv2/);
  assert.match(render({publication, versionLoading:true}), /overview-version-action/);
  assert.equal(render({}), '');
});

test('a pending model leaves the bound employee identity and examples visible', () => {
  const panel = {guidanceReading: true, employee_binding: {name: 'SEO 助理', description: '诊断网站'}};
  const context = vm.createContext({
    window: {}, S: {conversationPanel: panel, sel: {type: 'employee-overview', overviewRecords: []}},
    RunTeamsHost: {assets: {}, session: {workspace: () => true}},
    RunTeamsEmployeeDirectory: {overviewEntry: () => null, isLoading: () => true},
    RunTeamsSkeletons: {statusAttrs: () => 'role="status"'},
    RunTeamsEmptyStates: {markup: () => ''},
    RunTeamsEmployeeAutomation: {overviewSection: () => ''},
    workerAvatarMarkup: () => '<img>', esc: String, ICON: name => '<svg data-icon="'+name+'"></svg>',
    document: {getElementById: id => id === 'i-search' ? {localName:'symbol'} : null},
  });
  vm.runInContext(conversationSource(), context);
  context.conversationEmployeeExamples = () => [{title: '检查页面', prompt: '请检查这个页面。', icon: 'search'}];
  context.conversationRuntimeControl = (_surface, _disabled, pending) => pending;
  context.conversationQuestionDock = () => '';
  bindDrawerSections(context);
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js', 'utf8'), context);
  const drawer = context.window.RunTeamsAssetOverview.employeeDrawer();
  assert.match(drawer, /<h2[^>]*>SEO 助理<\/h2>/);
  assert.match(drawer, /诊断网站/);
  assert.match(drawer, /aria-expanded="false" aria-controls="employee-overview-description"/);
  const button = descriptionButton('employee-overview-description');
  context.RunTeamsEmployeeDrawerHeader.toggleDescription(button);
  assert.match(context.window.RunTeamsAssetOverview.employeeDrawer(), /class="drawer-description-full">诊断网站/);
  assert.doesNotMatch(context.window.RunTeamsAssetOverview.employeeDrawer(), /detail-drawer-description-toggle|textarea/);
  panel.employee_binding.description = '';
  assert.doesNotMatch(context.window.RunTeamsAssetOverview.employeeDrawer(), /detail-drawer-description-toggle/);
  assert.match(drawer, /aria-hidden="true"><svg data-icon="search"><\/svg><\/span><span data-work-example-label>检查页面<\/span><\/button>/);
  assert.match(drawer, /data-skeleton-region="overview-runtime"/);
  assert.doesNotMatch(drawer, /data-skeleton-region="overview-name"/);
});

test('employee overview edits the current source, including a cleared bio, without reviving the chat snapshot', () => {
  const source={id:'project',path:'employees/a.json',revision:'base',description:'',
    reference:{schema:'runteams.local-employee-reference/1'}};
  const panel={employee_binding:{name:'Ana',description:'Stale bio'}};
  const entry={source};
  const context=vm.createContext({
    window:{},S:{conversationPanel:panel,sel:{type:'employee-overview',overviewRecords:[]}},
    RunTeamsHost:{assets:{},employeeConfiguration:{scope:()=>1},session:{workspace:()=>true}},
    RunTeamsEmployeeDirectory:{overviewEntry:()=>entry},RunTeamsAssetQuestions:{markup:()=>''},
    RunTeamsSkeletons:{statusAttrs:()=>''},requestAnimationFrame:()=>{},
    RunTeamsEmployeeConfiguration:{workTarget:()=>null,inlineParts:()=>null},
    RunTeamsEmployeeAutomation:{overviewSection:()=>''},RunTeamsEmptyStates:{markup:()=>''},
    conversationRuntimeControl:()=>'',workerAvatarMarkup:()=>'',conversationQuestionDock:()=>'',
    conversationEmployeeExamples:()=>[],workExampleItems:()=>[],esc:String,ICON:()=>'',document:{getElementById:()=>null},
  });
  bindDrawerSections(context);
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),context);
  const draw=context.window.RunTeamsAssetOverview.employeeDrawer;
  context.window.RunTeamsMarketPublish={};
  context.window.RunTeamsWorkSample={markup:({kind,entry})=>'<div data-work-sample="'+kind+'/'+entry+'"></div>'};
  context.RunTeamsHost.assets.employeePublicationAction=()=>({label:'Publish',action:'publish()'});
  assert.match(draw(),/data-work-sample="employee\/employees\/a.json"/);
  assert.doesNotMatch(draw(),/Stale bio|detail-drawer-description-toggle/);
  assert.match(draw(),/drawer-description-edit/);
  context.S.sel.expandedDescription='employee-overview-description';
  assert.match(draw(),/drawer-description-input[\s\S]*employees\/a.json/);
  entry.work={history_only:true};
  assert.doesNotMatch(draw(),/drawer-description-input|drawer-description-edit|data-work-sample/);
});

function descriptionButton(id) {
  const attrs = new Map([['aria-controls', id], ['aria-expanded', 'false']]);
  return {isConnected: true, getAttribute: key => attrs.get(key), setAttribute: (key, value) => attrs.set(key, value)};
}

test('position descriptions expand only for the current selection and leave empty placeholders alone', () => {
  const source = fs.readFileSync('web/ui/source-pipeline-panels.js', 'utf8');
  const node = {kind:'employee', key:'review', name:'Reviewer', description:'Role note'};
  const asset = {pipeline:{positions:[node]}};
  const member = {description:'First line\nSecond line'};
  const ctx = vm.createContext({
    window:{}, S:{sel:{id:'position', positionKey:'review'}}, esc:String, ICON:()=>'', state:()=>({}),
    memberFor:()=>member, columnName:(_,row)=>row.name, columnAvatar:()=>'', positionRuntimeHeader:()=>'',
    detailDrawerHeader:html=>html, stageCopy:(_,fallback)=>fallback,
  });
  bindDrawerSections(ctx);
  vm.runInContext(source.slice(source.indexOf('function positionHeader('), source.indexOf('const positionSectionsKey=')), ctx);
  const render = () => ctx.positionHeader({}, asset, node.key);
  assert.match(render(), /aria-expanded="false" aria-controls="position-description-review"/);
  ctx.RunTeamsEmployeeDrawerHeader.toggleDescription(descriptionButton('position-description-review'));
  assert.match(render(), /class="drawer-description-full"/);
  assert.doesNotMatch(render(), /detail-drawer-description-toggle/);
  assert.equal(render().split(member.description).length, 2);
  ctx.S.sel = {id:'position', positionKey:node.key};
  assert.match(render(), /aria-expanded="false"/);
  member.description = '';
  assert.doesNotMatch(render(), /Role note/);
  const source_id='project',path='employees/a.json';
  Object.assign(member,{reference:{schema:'runteams.local-employee-reference/1',employee_source:path,source_id},revision:'r'});
  asset.employees=[{ref:'a',source:path}];
  node.employee_ref='a';
  ctx.RunTeamsHost={employeeConfiguration:{scope:()=>1}};
  const editable=()=>ctx.positionHeader({data:{ui:{mode:'creator'}},reference:{source_id}},asset,node.key);
  assert.match(editable(), /drawer-description-edit/);
  ctx.S.sel.expandedDescription='position-description-review';
  assert.match(editable(), /drawer-description-input/);
  assert.match(editable(), /employees\/a.json/);
  asset.employees=[{ref:'a',dependency:{}}];
  assert.doesNotMatch(editable(), /drawer-description-input|drawer-description-edit/);
  node.description = '';
  assert.doesNotMatch(render(), /detail-drawer-description-toggle/);
});

test('unconfigured device employee and pipeline chats use the verified conversation default', () => {
  const state = {
    channels: [{id: 1, enabled: true}, {id: 2, enabled: true}],
    modelCatalogReady: true, settingsPreferencesState: 'ready',
  };
  const catalogs = {
    1: {status: 'ready', models: [{value: 'first'}], automatic_model: 'first'},
    2: {status: 'unknown', models: []},
  };
  const host = {session: {workspace: () => false, displayScope: () => 'local'}};
  const context = vm.createContext({
    window: {RunTeamsHost: host},
    RunTeamsHost: host,
    chatRuntimeByPage: () => ({}), RunTeamsSourcePipelines: {referenceKey: ref => ref.schema},
    S: state, accountSettingsPrefs: () => ({default_model: '2::chosen', default_effort: 'high'}),
    channelCatalog: channel => catalogs[channel.id],
    modelChannelAvailable: channel => catalogs[channel.id].status === 'ready',
    normalizedEffort: (_channel, _model, effort) => effort,
  });
  vm.runInContext(fs.readFileSync('web/ui/model-channels.js', 'utf8'), context);
  context.RunTeamsModelChannels = context.window.RunTeamsModelChannels;
  const shell = require('./page_source.cjs').pageSource();
  for (const name of ['chatRuntimeScopeOf', 'pageRuntime', 'defaultChatConfig', 'normalizeConversationModelConfig']) {
    vm.runInContext(shell.match(new RegExp('function '+name+'\\([^]*?\\n}'))[0], context);
  }
  const employee = {id: 3, kind: 'general', subject_type: 'employee', storage_scope: 'device',
    channel_id: 1, model: '', context: {}};
  const pipeline = { ...employee, subject_type: 'workspace' };
  const panels = [employee, ...['local', 'rented'].map(source => ({
    ...pipeline, context: {source_pipeline_workspace: {schema: 'runteams.'+source+'-pipeline-reference/1'}},
  }))];
  for (const panel of panels) assert.equal(context.normalizeConversationModelConfig(panel), false);
  catalogs[2] = {status: 'ready', models: [{value: 'chosen'}]};
  for (const panel of panels) {
    assert.equal(context.normalizeConversationModelConfig({...panel, busy: true}), false);
    assert.equal(context.normalizeConversationModelConfig(panel), true);
    assert.deepEqual([panel.channel_id, panel.model, panel.reasoning_effort], [2, 'chosen', 'high']);
    const saved = {...panel, channel_id: 1, model: 'first'};
    assert.equal(context.normalizeConversationModelConfig(saved), false);
    assert.equal(saved.model, 'first');
  }
});

test('employee startup retries invalidated preferences only in the same account', async () => {
  const source = fs.readFileSync('web/modules/account.js', 'utf8')
    .match(/async function accountSettingsReadPreferences\([^]*?\n}/)[0];
  for (const changeAccount of [false, true]) {
    let account = 'first', calls = 0;
    const state = {localLibrary: true};
    const context = vm.createContext({
      S: state, settingsContext: () => account, accountSettingsPaint() {},
      accountSettingsStartRuntimeMonitor() {}, accountSettingsSyncInteraction() {},
      RunTeamsHost: {settings: {async read() {
        if (++calls === 1) {
          if (changeAccount) account = 'second';
          throw Object.assign(new Error(), {code: 'workspace_scope_changed'});
        }
        return {settings: {default_model: '2::chosen'}};
      }}},
    });
    vm.runInContext(source, context);
    await context.accountSettingsReadPreferences();
    assert.equal(calls, changeAccount ? 1 : 2);
    assert.equal(state.settingsPreferences?.default_model, changeAccount ? undefined : '2::chosen');
  }
});

test('saved employee activity matches the live employee, chat and account only', async () => {
  let account='one', generation=1, requests=0;
  const context=vm.createContext({
    window:{innerWidth:1440}, S:{}, URL, location:{href:'http://localhost/employees/employee'},
    detailLink:()=>null, RunTeamsHost:{session:{workspace:()=>false}},
    workspaceAccountCacheToken:()=>account, get _workspaceBusinessGeneration(){return generation;},
    RunTeamsEmployeeDirectory:{referenceKey:ref=>ref.id}, api:async()=>({revision:++requests}),
  });
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),context);
  const overview=context.window.RunTeamsAssetOverview;
  const saved=overview.prefetchEmployeeActivity({id:'employee'},7);
  assert.equal((await saved('employee','7')).revision,1);
  assert.equal(saved('other',7),null);
  assert.equal(saved('employee',8),null);
  account='two';
  assert.equal(saved('employee',7),null);
  account='one';generation++;
  assert.equal(saved('employee',7),null);
  assert.equal(requests,1);
  context.window.innerWidth=500;
  assert.equal(overview.prefetchEmployeeActivity({id:'employee'},7),undefined);
  assert.equal(requests,1);
});

test('pipeline overview keeps the description separate from collapsible Markdown guidelines', () => {
  const source = fs.readFileSync('web/ui/source-pipeline-panels.js', 'utf8');
  const marked = require('../web/vendor/marked.js');
  for (const description of ['', 'Team handoff']) {
    const data = {ui: {mode: 'creator'}, pipeline: {name: 'Team'}, description};
    const panel = {};
    const ctx = vm.createContext({
      current: () => ({data,reference:{schema:'runteams.local-pipeline-reference/1',source_id:'s',pipeline_source:'team.json'}}), state: () => panel,
      stageCopy:(_,fallback)=>fallback,RunTeamsAssetQuestions:{markup:()=>''}, S: {sel: {id: 'settings'}},
      RunTeamsAssetOverview: {pipelineInterfaces:()=>({}),shell: args => ctx.RunTeamsEmployeeDrawerHeader.identity(args)+args.examples+args.standardSection+args.sample},
      renderMarkdown: text => marked.parse(text),
      RunTeamsSkeletons: {region: () => ''},
      RunTeamsHost: {employeeConfiguration:{scope:()=>1}}, RunTeamsWorkRecords: {taskResults: () => ({results: []})},
      host: () => ({pipelineIcon: () => '', quickQuestionChips: () => '<button>Check the handoff</button>'}), window: {}, settingsActions: () => '',
      settingsContent: () => '', esc: String, ICON: () => '',
    });
    bindDrawerSections(ctx);
    vm.runInContext(source.slice(source.indexOf('function standardMarkdown('),source.indexOf('function settingsContent(')), ctx);
    vm.runInContext(source.slice(source.indexOf('function drawer()'), source.indexOf('const settingsBusyCopy')), ctx);
    ctx.window.RunTeamsMarketPublish={};
    ctx.window.RunTeamsWorkSample={markup:({kind,entry})=>'<div data-work-sample="'+kind+'/'+entry+'"></div>'};
    const loading = ctx.drawer();
    panel.data = {source_revision:'base',asset: {pipeline: data.pipeline, description}};
    const ready = ctx.drawer();
    for (const markup of [loading, ready]) {
      assert.match(markup, /data-work-sample="pipeline\/team.json"/);
      assert.ok(markup.includes(description || '尚未填写说明。'));
      assert.doesNotMatch(markup.split('</header>')[0], /overview-team-standard|团队规范/);
      assert.match(markup, /<section class="drawer-settings-section overview-section overview-team-standard">/);
      assert.match(markup, /aria-expanded="false" aria-controls="overview-team-standard"/);
      assert.match(markup, /id="overview-team-standard" hidden/);
      assert.match(markup, /pipelineSettings.standards">团队规范/);
      assert.match(markup, /<button>Check the handoff<\/button>/);
    }
    assert.doesNotMatch(loading, /drawer-description-edit/);
    assert.match(ready, /drawer-description-edit/);
    assert.match(ready, /尚未填写团队规范/);
    if (description) {
      const id = 'pipeline-overview-description';
      const button = descriptionButton(id);
      assert.match(ready, /aria-expanded="false" aria-controls="pipeline-overview-description"/);
      assert.match(ready, /id="pipeline-overview-description"><button[^>]+class="drawer-description-edit"/);
      ctx.RunTeamsEmployeeDrawerHeader.toggleDescription(button);
      assert.doesNotMatch(ctx.drawer(), /source-pipeline-field-actions/);
      assert.match(ctx.drawer(), /id="overview-team-standard" hidden/);
      assert.match(ctx.drawer(), /<textarea id="pipeline-overview-description" class="drawer-description-input" rows="1"/);
      assert.doesNotMatch(ctx.drawer(), /detail-drawer-description-toggle/);
      ctx.S.sel = {id:'settings'};
      assert.match(ctx.drawer(), /aria-expanded="false" aria-controls="pipeline-overview-description"/);
    } else {
      assert.doesNotMatch(ready, /detail-drawer-description-toggle/);
    }
    data.pipeline.team_standard = '## Delivery\n\n- **Verify** sources';
    ctx.S.sel.standardSections.delete('overview-team-standard');
    const expanded = ctx.drawer();
    assert.match(expanded, /aria-expanded="true" aria-controls="overview-team-standard"/);
    assert.match(expanded, /<h2>Delivery<\/h2>[\s\S]*<li><strong>Verify<\/strong> sources<\/li>/);
    assert.match(expanded, /id="source_pipeline_edit_standard"/);
    panel.settingsEdit = {formatted:true,value:data.pipeline.team_standard};
    const editing = ctx.drawer();
    assert.match(editing, /data-settings-section-key="overview-team-standard" disabled/);
    assert.match(editing, /contenteditable="plaintext-only"[^>]*><h2>Delivery<\/h2><ul><li><strong>Verify<\/strong> sources<\/li>/);
    assert.match(editing, /onblur="RunTeamsSourcePipelinePanels.finishStandard\(true\)"/);
    assert.doesNotMatch(editing, /source-pipeline-field-actions|pipelineSettings.saveField|<textarea/);
    panel.settingsEdit = {formatted:false,value:'[Link](https://example.org)'};
    assert.match(ctx.drawer(), /<textarea[^>]*class="overview-standard overview-standard-input"[^>]*>\s*\[Link\]/);
    panel.settingsEdit = null;
    data.ui.mode = 'renter';
    ctx.window.RunTeamsUsageGuide = {section: () => '<div class="ug-section"></div>'};
    const installed = ctx.drawer();
    if (description) assert.match(installed, /aria-expanded="false" aria-controls="pipeline-overview-description"/);
    assert.doesNotMatch(installed, /drawer-description-edit/);
    assert.match(installed, /<h2>Delivery<\/h2>/);
    assert.doesNotMatch(installed, /source_pipeline_edit_standard/);
    assert.doesNotMatch(installed, /ug-section/);
    assert.match(installed, /Check the handoff/);
    delete data.pipeline.team_standard;
    assert.doesNotMatch(ctx.drawer(), /overview-team-standard/);
  }
});

test('team standard editing keeps Markdown intact, clears empty values and guards stale revisions', async () => {
  const source=fs.readFileSync('web/ui/source-pipeline-panels.js','utf8');
  const workspace={data:{ui:{mode:'creator'}}};
  const base={source_revision:'v1',asset:{pipeline:{name:'T',team_standard:'Original'}}};
  const panel={data:base},saved=[];
  const ctx=vm.createContext({
    S:{sel:{id:'settings'}},Node:{TEXT_NODE:3},structuredClone,document:{getElementById:()=>null},
    current:()=>workspace,state:()=>panel,owned:()=>true,persist(){},render(){},
    save(){saved.push(panel.draft);panel.draft=null;},
  });
  vm.runInContext(source.slice(source.indexOf('function standardMarkdown('),source.indexOf('function settingsContent(')),ctx);
  const node=(tagName,...children)=>({tagName,children,childNodes:children,matches:()=>tagName==='UL'});
  const text=data=>({nodeType:3,data});
  const root=node('DIV',node('H2',text('Delivery')),node('UL',node('LI',node('STRONG',text('Verify')),text(' sources'))));
  panel.settingsEdit={base,formatted:true};
  ctx.updateStandard(root);
  await ctx.finishStandard(true);
  assert.equal(saved[0].pipeline.team_standard,'## Delivery\n\n- **Verify** sources');
  assert.equal(base.asset.pipeline.team_standard,'Original');
  for(const [value,submit] of [['Original',true],['Discard',false],['  ',true]]){
    panel.settingsEdit={base,value};
    await ctx.finishStandard(submit);
  }
  assert.equal(saved.length,2);
  assert.equal(Object.hasOwn(saved[1].pipeline,'team_standard'),false);
  panel.settingsEdit={base,value:'Keep this draft'};
  panel.data={...base,source_revision:'v2'};
  await ctx.finishStandard(true);
  assert.equal(saved.length,2);
  assert.equal(panel.conflict,true);
  assert.equal(panel.draft.pipeline.team_standard,'Keep this draft');
});

test('one drawer autosave queue follows the source, debounces IME and flushes on blur', async () => {
  let timer,resolve,scope=1;
  const calls=[];
  const ctx=vm.createContext({
    S:{sel:{}}, window:{}, esc:String, ICON:()=>'', CSS:{supports:()=>false}, crypto:{randomUUID:()=> 'unique-id'},
    clearTimeout:()=>{timer=null;},setTimeout:fn=>{timer=fn;return 1;},
    RunTeamsHost:{employeeConfiguration:{scope:()=>scope,request:(path,method,body)=>{
      calls.push({path,method,...body});
      return new Promise(done=>{resolve=done;});
    }}},RunTeamsEmployeeDirectory:{refreshAfterMutation:async()=>{}},
  });
  bindDrawerSections(ctx);
  const api=ctx.RunTeamsEmployeeDrawerHeader;
  const field={dataset:{descriptionSource:JSON.stringify([1,'employee','project','person.json']),revision:'base'},
    defaultValue:'old',style:{},scrollHeight:92};
  const fire=(type,value,isComposing=false)=>{
    field.value=value;
    api.updateDescription({currentTarget:field,type,isComposing});
  };
  fire('blur','old');
  fire('input','first');
  assert.ok(timer);
  fire('input','first p',true);
  assert.equal(timer,null);
  assert.equal(calls.length,0);
  fire('compositionend','first 拼');
  timer();
  ctx.S.sel={id:'another drawer'};
  fire('input','first 拼\nsecond');
  fire('blur','first 拼\nsecond');
  assert.equal(field.style.height,'92px');
  assert.equal(calls.length,1);
  assert.equal(calls[0].description,'first 拼');
  resolve({revision:'new'});
  await new Promise(setImmediate);
  assert.equal(calls.length,2);
  assert.equal(calls[1].base_revision,'new');
  assert.equal(calls[1].description,'first 拼\nsecond');
  assert.equal(calls[1].path,'/api/creator-source/drafts/project/identity');
  assert.equal(calls[1].entry,'person.json');
  resolve({revision:'latest'});
  await new Promise(setImmediate);
  const source={kind:'employee',id:'project',entry:'person.json',revision:'base'};
  ctx.S.sel.expandedDescription='bio';
  const draw=()=>api.identity({description:'old',descriptionId:'bio',descriptionSource:source});
  assert.match(draw(),/first 拼\nsecond/);
  source.revision='unrelated-update';
  assert.doesNotMatch(draw(),/first 拼/);
  fire('blur',field.value);
  assert.equal(calls.length,2);
  fire('input','');
  fire('blur','');
  assert.equal(calls[2].description,'');
  resolve({revision:'clear'});
  await new Promise(setImmediate);
  scope=2;
  fire('blur','not mine');
  assert.equal(calls.length,3);
});

test('a rejected drawer edit keeps the draft for its source and leaves installed assets read only', async () => {
  const ctx=vm.createContext({
    S:{sel:{}},window:{},esc:String,ICON:()=>'',CSS:{supports:()=>true},crypto:{randomUUID:()=> 'unique-id'},
    RunTeamsLocale:{t:key=>key},clearTimeout,RunTeamsHost:{employeeConfiguration:{scope:()=>1,
      request:async()=>{throw Object.assign(Error(),{status:409});}}},
  });
  bindDrawerSections(ctx);
  const api=ctx.RunTeamsEmployeeDrawerHeader;
  const source={kind:'pipeline',id:'one',entry:'team.json',revision:'base'};
  const field={dataset:{descriptionSource:JSON.stringify([1,'pipeline','one','team.json']),revision:'base'},defaultValue:'old',value:'my draft'};
  api.updateDescription({type:'blur',currentTarget:field});
  await new Promise(setImmediate);
  const draw=descriptionSource=>api.identity({description:'old',descriptionId:'bio',descriptionSource});
  assert.match(draw(source),/my draft[\s\S]*drawerDescription.conflict/);
  assert.doesNotMatch(draw({...source,id:'two'}),/my draft/);
  assert.doesNotMatch(draw(null),/my draft|drawer-description-edit/);
});

test('employee model tools refresh the owning panel only after a change', () => {
  const team={context:{source_pipeline_workspace:{source_id:'project',pipeline_source:'team.json'}}};
  const employee={id:2,context:{creator_employee_source:'employees/main.json'}};
  const events=[];
  const ctx=vm.createContext({S:{conversationPanel:team},
    checkSavedConversationRuntime:options=>events.push(options.refresh?'employee':'wrong'),
    window:{RunTeamsSourcePipelinePanels:{refreshModels:()=>events.push('team')}}});
  bindDrawerSections(ctx);
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),ctx);
  const refresh=ctx.window.RunTeamsAssetOverview.refreshDrawerAfterTurn;
  const step=operation=>({meta:{tool:'mcp__team__runteams_pipeline_position_models',arguments:{operation}}});
  refresh(team,[step('inspect')]);
  refresh(team,[step('set'),step('set')]);
  ctx.S.conversationPanel=employee;
  refresh(team,[step('reset')]);
  refresh(employee,[step('reset')]);
  assert.deepEqual(events,['team','employee']);
});

test('drawer tool saves refresh the corresponding source and sample caches once', async () => {
  const panel={context:{source_pipeline_workspace:{source_id:'project',pipeline_source:'team.json'}}};
  const events=[];
  const ctx=vm.createContext({S:{conversationPanel:panel},window:{},render:()=>events.push('render'),
    RunTeamsEmployeeDirectory:{refreshAfterMutation:async()=>events.push('profiles')}});
  bindDrawerSections(ctx);
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),ctx);
  ctx.window.RunTeamsGuideEditor={refreshAfterEdit:id=>events.push('guide '+id)};
  ctx.window.RunTeamsWorkSample={refreshAfterEdit:(...args)=>events.push(args.join(' '))};
  const refresh=ctx.window.RunTeamsAssetOverview.refreshDrawerAfterTurn;
  const step=operation=>({meta:{tool:'mcp__team__runteams_edit_profiles',arguments:{operation}}});
  refresh(panel,[step('inspect_section')]);
  assert.deepEqual(events,[]);
  refresh(panel,[step('save_section'),step('save_section'),{meta:{arguments:{
    tool_id:'runteams_manage_market_contents',arguments:{operation:'remove_sample'}}}}]);
  await new Promise(setImmediate);
  assert.deepEqual(events,['pipeline project team.json','guide project','profiles','render']);
  ctx.window.RunTeamsEmployeeConfiguration={refreshAfterTurn:({configuration,applications})=>events.push([configuration,applications])};
  refresh(panel,[{meta:{tool:'runteams_configure_work',arguments:{operation:'read_credential'}}}]);
  assert.equal(events.length,4);
  refresh(panel,[{meta:{tool:'runteams_configure_work',arguments:{operation:'save_credential'}}},
    {meta:{tool:'runteams_employee_apps',arguments:{operation:'connect'}}}]);
  assert.deepEqual(events.at(-1),[true,true]);
  refresh(panel,[{meta:{tool:'runteams_configure_work',arguments:{operation:'disconnect_app'}}}]);
  assert.deepEqual(events.at(-1),[false,true]);
});

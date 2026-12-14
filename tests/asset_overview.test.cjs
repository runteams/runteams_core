const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');

function bindDrawerSections(context) {
  context.window.addEventListener = () => {};
  context.ResizeObserver = class {};
  vm.runInContext(fs.readFileSync('web/ui/employee-drawer-header.js', 'utf8'), context);
  context.RunTeamsEmployeeDrawerHeader = context.window.RunTeamsEmployeeDrawerHeader;
  vm.runInContext(fs.readFileSync('web/ui/load-failure.js', 'utf8'), context);
  context.RunTeamsLoadFailure = context.window.RunTeamsLoadFailure;
  vm.runInContext(fs.readFileSync('web/ui/work-records.js', 'utf8'), context);
  context.RunTeamsWorkRecords = {...context.window.RunTeamsWorkRecords,...context.RunTeamsWorkRecords};
}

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
  vm.runInContext(fs.readFileSync('web/modules/conversation.js', 'utf8'), context);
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
  vm.runInContext(fs.readFileSync('web/modules/conversation.js', 'utf8'), context);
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
  vm.runInContext(fs.readFileSync('web/modules/conversation.js','utf8'),context);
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
  vm.runInContext(fs.readFileSync('web/modules/conversation.js','utf8'),context);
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

test('overview lists finalized documents and files directly, with overflow only above two items', async () => {
  const selection = {type: 'employee-overview', overviewLoading: true};
  const context = vm.createContext({
    RunTeamsHost: {session: {workspace: () => true}},
    RunTeamsEnvironment: {markup: () => ''},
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
    RunTeamsEnvironment: {markup: () => ''},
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
    RunTeamsHost:{session:{workspace:()=>true}}, RunTeamsEnvironment:{markup:()=>''},
    RunTeamsEmployeeAutomation:{overviewSection:()=>''}, document:{querySelector:()=>null}, render(){},
  });
  bindDrawerSections(context);
  context.RunTeamsWorkRecords = {...context.window.RunTeamsWorkRecords,activityPreviews(){}};
  context.RunTeamsSourcePipelines = {current:()=>({})};
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),context);
  const overview = context.window.RunTeamsAssetOverview;
  const render = () => overview.shell({title:'Overview',avatar:'',records:rows});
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

test('media repair keeps the warning through approval until the device probe succeeds', async () => {
  const selection = {}, stored = new Map(), requests = [];
  let status = 'missing', release, start;
  const started = new Promise(resolve => {start = resolve;});
  const context = vm.createContext({
    window:{}, S:{sel:selection}, esc:String, render(){}, document:{addEventListener(){}},
    workspaceAccountCacheToken:()=>1, workspaceDeviceStorageScope:()=>2,
    localStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)},
    setTimeout:()=>1, clearTimeout(){}, navigator:{},
    RunTeamsLocale:{t:(k,v)=>k+Object.values(v||{}).join(',')},
    RunTeamsSourcePipelines:{request:async()=>({checks:{ffprobe:status}})},
    defaultChatConfig:()=>({channel_id:2,model:'configured'}),
    api:async(path,method,body)=>{requests.push({path,body});return {session:{id:'repair-chat'}};},
    streamApi:async(path,body,event)=>{
      requests.push({path,body});event({type:'agent_event',event:{kind:'user_input'}});
      start();await new Promise(resolve=>{release=resolve;});event({type:'result'});
    },
  });
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js','utf8'),context);
  context.window.RunTeamsAssetOverview.active=()=>true;
  const env=vm.runInContext('RunTeamsEnvironment',context);
  const rows=env.pipelineRows({asset:{pipeline:{positions:[
    {employee_ref:'employee',skill_key:'draft',name:'Write'},
    {employee_ref:'employee',skill_key:'record',name:'Voice'},
    {employee_ref:'employee',skill_key:'record',name:'Export'},
  ]}},employees:[{member_ref:'employee',skills:[{key:'record',environment_tools:['ffprobe']}]}]});
  assert.equal(env.markup(rows),'');
  await env.retry();
  assert.match(env.markup(rows),/Voice、Export/);
  assert.doesNotMatch(env.markup(rows),/Write|aria-expanded/);
  const done=env.repair();await started;await env.repair();
  assert.match(env.markup(rows),/environmentCheck.approval/);
  assert.deepEqual(requests.map(item=>item.path),['/api/conversations','/api/chat/repair-chat/stream']);
  release();await done;
  assert.match(env.markup(rows),/environmentCheck.missing/);
  status='ready';await env.retry();
  assert.equal(env.markup(rows),'');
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
  vm.runInContext(fs.readFileSync('web/modules/conversation.js', 'utf8'), context);
  context.conversationEmployeeExamples = () => [{title: '检查页面', prompt: '请检查这个页面。', icon: 'search'}];
  context.conversationRuntimeControl = (_surface, _disabled, pending) => pending;
  context.conversationQuestionDock = () => '';
  bindDrawerSections(context);
  vm.runInContext(fs.readFileSync('web/ui/asset-overview.js', 'utf8'), context);
  const drawer = context.window.RunTeamsAssetOverview.employeeDrawer();
  assert.match(drawer, /<h2[^>]*>SEO 助理<\/h2>/);
  assert.match(drawer, /诊断网站/);
  assert.match(drawer, /aria-hidden="true"><svg data-icon="search"><\/svg><\/span><span data-work-example-label>检查页面<\/span><\/button>/);
  assert.match(drawer, /data-skeleton-region="overview-runtime"/);
  assert.doesNotMatch(drawer, /data-skeleton-region="overview-name"/);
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

test('pipeline overview keeps the description visible before its editor is ready', () => {
  const source = fs.readFileSync('web/ui/source-pipeline-panels.js', 'utf8');
  for (const description of ['', 'Team handoff']) {
    const data = {ui: {mode: 'creator'}, pipeline: {name: 'Team'}, description};
    const panel = {};
    const ctx = vm.createContext({
      current: () => ({data}), state: () => panel, S: {sel: {id: 'settings'}},
      RunTeamsAssetOverview: {shell: args => args.descriptionControl + args.examples + args.sample},
      RunTeamsSkeletons: {region: () => ''}, RunTeamsEnvironment: {pipelineRows: () => [], pipelineInterfaces: () => ({})},
      RunTeamsHost: {}, RunTeamsWorkRecords: {taskResults: () => ({results: []})},
      host: () => ({pipelineIcon: () => '', quickQuestionChips: () => '<button>Check the handoff</button>'}), window: {}, settingsActions: () => '',
      settingsContent: () => '', esc: String, ICON: () => '',
    });
    bindDrawerSections(ctx);
    vm.runInContext(source.slice(source.indexOf('function drawer()'), source.indexOf('const settingsBusyCopy')), ctx);
    const loading = ctx.drawer();
    panel.data = {asset: {pipeline: data.pipeline, description}};
    const ready = ctx.drawer();
    for (const markup of [loading, ready]) {
      assert.ok(markup.includes(description || '尚未填写说明。'));
      assert.match(markup, /overview-standard-toggle/);
      assert.match(markup, /<button>Check the handoff<\/button>/);
    }
    assert.doesNotMatch(loading, /source_pipeline_edit_description/);
    assert.match(ready, /source_pipeline_edit_description/);
    data.ui.mode = 'renter';
    ctx.window.RunTeamsUsageGuide = {section: () => '<div class="ug-section"></div>'};
    const installed = ctx.drawer();
    assert.doesNotMatch(installed, /ug-section/);
    assert.match(installed, /Check the handoff/);
  }
});

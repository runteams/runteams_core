const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');

async function board(goals) {
  const noop = () => {};
  const definition = {key:'news', lead:{name:'林舟'}, members:[
    {key:'find', name:'检索员'}, {key:'read', name:'深挖与正文提取员'}
  ]};
  const calls = [];
  const context = vm.createContext({
    S:{}, window:{}, document:{querySelector:noop, querySelectorAll:()=>[], getElementById:noop},
    cancelPageTransition:noop, leaveConversationModeForPage:noop, resetDetailWorkspace:noop,
    render:noop, clearTimeout:noop, setTimeout:noop, esc:String, ICON:()=>'', workerAvatarMarkup:()=>'',
    coreWorkflowCardStatus:()=>'', railConversation:()=>'', newRailConversationPanel:()=>({}),
    RunTeamsEmployeeDirectory:{refresh:async()=>{}}, RunTeamsAssetOverview:{preferred:()=>false},
    RunTeamsLocale:{t:(_key,vars,label)=>label.replace('{count}',vars.count)},
    api:async path=>{
      calls.push(path);
      if(path==='/api/teams')return {teams:[{definition,revision:1}]};
      if(path==='/api/teams/goals?team=news')return {goals};
      throw Error(path);
    }
  });
  vm.runInContext(fs.readFileSync('web/ui/team-goals.js','utf8'),context);
  const ui = context.window.RunTeamsTeams;
  await ui.openRoute({kind:'team',teamKey:'news'});
  return {ui,calls};
}

test('one goal per card, one avatar per role and one board read for all summaries',async()=>{
  const job = {owner_kind:'member',owner_key:'find',status:'working'};
  const {ui,calls} = await board([{id:1,title:'周报',status:'waiting',progress_summary:'正在核对来源',children:[
    {...job,id:10,title:'检索项目'}, {...job,id:11,title:'查找演示'},
    {...job,id:12,title:'提取原文',owner_key:'read'}
  ]}]);
  const html = ui.workspace();
  assert.equal(html.match(/data-goal=/g).length,1);
  assert.equal(html.match(/class="team-position bot-list-group-avatar"/g).length,2);
  assert.match(html,/正在核对来源/);
  assert.match(html,/检索项目、查找演示/);
  assert.match(html,/data-name="深挖与正文提取员"/);
  assert.match(html,/>2 人正在处理</);
  assert.doesNotMatch(html,/class="team-role-name"/);
  assert.doesNotMatch(html,/\d+\/\d+/);
  assert.deepEqual(calls,['/api/teams','/api/teams/goals?team=news']);
});

test('paused and completed goals take precedence over open questions, member issues stay local',async()=>{
  const base = {title:'周报',status:'waiting',open_questions:1,question:'保留吗？',question_task_ids:[23]};
  const task = {owner_kind:'member',owner_key:'find',id:23,status:'done',outcome:'partial',title:'检索',summary:'缺少原文'};
  const {ui} = await board([
    {...base,id:1,paused:'user'}, {...base,id:2,children:[task]}, {...base,id:3,status:'done',delivery:'weekly.md'},
    {...base,id:4,open_questions:0,question_task_ids:[],children:[task]}
  ]);
  for(const [index,kind] of ['paused','attention','done','active'].entries()){
    ui.filterBoard(kind);
    const html = ui.workspace();
    assert.deepEqual([...html.matchAll(/data-goal="(\d+)"/g)].map(m=>Number(m[1])),[index+1]);
    if(kind==='attention')assert.match(html,/保留吗？.*data-state="answer"/s);
    if(kind==='active')assert.match(html,/缺少原文.*data-state="partial"/s);
    if(kind==='done')assert.match(html,/weekly\.md/);
  }
});

test('a single role keeps its label without a stack or a count',async()=>{
  const {ui}=await board([{id:1,title:'周报',status:'waiting',children:[
    {id:2,owner_kind:'member',owner_key:'read',status:'working',title:'提取原文'}
  ]}]);
  const html=ui.workspace();
  assert.match(html,/>提取员</);
  assert.doesNotMatch(html,/bot-list-group-avatars|team-role-count/);
});

test('the stack includes all twelve portraits with questions and failures first',async()=>{
  const children=Array.from({length:12},(_,i)=>({
    id:i+1,title:'核查资料',owner_kind:'member',owner_key:'role-'+i,status:'working'
  }));
  children[10].status='done';
  children[10].outcome='failed';
  const {ui}=await board([{id:100,title:'周报',status:'waiting',children,question_task_ids:[12],open_questions:1}]);
  const html=ui.workspace();
  assert.equal(html.match(/class="team-position bot-list-group-avatar"/g).length,12);
  assert.match(html,/rt-team-avatars data-state="answer"/);
  assert.deepEqual([...html.matchAll(/data-name="([^"]+)"/g)].map(match=>match[1]).slice(0,3),['role-11','role-10','role-0']);
  assert.match(html,/>等你回复</);
  assert.doesNotMatch(html,/team-more/);
});

test('captions count working roles and incomplete assignments independently',async()=>{
  const job={owner_kind:'member',status:'working',title:'核对来源'};
  const goal={id:100,title:'周报',status:'waiting'};
  const children=[{...job,id:1,owner_key:'read'},{...job,id:2,owner_key:'find'}];
  const failed={...children[0],status:'done',outcome:'failed'};
  const partial={...children[1],status:'done',outcome:'partial'};
  for(const [example,caption] of [
    [{children},'2 人正在处理'],
    [{children,paused:'user'},'已暂停'],
    [{children,open_questions:1},'等你回复'],
    [{children:children.map(x=>({...x,status:'pending'}))},'等待开始'],
    [{children:children.map(x=>({...x,status:'waiting'}))},'等待结果'],
    [{children:[children[0],{...children[1],status:'waiting'}]},'1 人正在处理'],
    [{children:[failed,children[1]]},'1 项未完成'],
    [{children:[failed,children[1],{...failed,id:3}]},'2 项未完成'],
    [{children:[failed,partial]},'2 项未完成']
  ]){
    const {ui}=await board([{...goal,...example}]);
    assert.ok(ui.workspace().includes(`class="team-role-count">${caption}</span>`),caption);
  }
});

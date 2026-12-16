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
    RunTeamsLocale:{t:(_key,_vars,label)=>label},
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

test('one goal per card, one chip per role and one board read for all summaries',async()=>{
  const job = {owner_kind:'member',owner_key:'find',status:'working'};
  const {ui,calls} = await board([{id:1,title:'周报',status:'waiting',progress_summary:'正在核对来源',children:[
    {...job,id:10,title:'检索项目'}, {...job,id:11,title:'查找演示'},
    {...job,id:12,title:'提取原文',owner_key:'read'}
  ]}]);
  const html = ui.workspace();
  assert.equal(html.match(/data-goal=/g).length,1);
  assert.equal(html.match(/class="team-position"/g).length,2);
  assert.match(html,/正在核对来源/);
  assert.match(html,/检索项目、查找演示/);
  assert.match(html,/>提取员</);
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

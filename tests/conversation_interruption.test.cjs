const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const shell = readFileSync(join(__dirname, '../web/index.html'), 'utf8');
const moduleSource = readFileSync(join(__dirname, '../web/modules/conversation.js'), 'utf8');
function conversation() {
  const host = vm.createContext({
    esc:String, ICON:()=>'', renderMarkdown:String, docParseTime:()=>null,
    RunTeamsLocale:{t:(key, vars, fallback)=>fallback, onChange(){}},
  });
  host.window = host;
  vm.runInContext(moduleSource, host);
  host.conversationMarkdown = String;
  vm.runInContext(shell.slice(shell.indexOf('function newAgentTrace('),
    shell.indexOf('const _liveAgentRenderPending=')), host);
  return host;
}

test('a failed tool turn ends with one visible error after the last action', () => {
  const host = conversation();
  const event = {kind:'step', id:'inspect', step_kind:'tool', status:'running',
    label:'inspect', meta:{tool:'runteams_manage_market_contents', arguments:{operation:'inspect'}}};
  const saved = {id:9, role:'bot', text:'', metadata:{
    failed:true, system_notice:{kind:'error', text:'Reply interrupted'},
    trace:{complete:true, failed:true, events:[{type:'agent_event', event}]},
  }};
  const message = host.storedConversationMessage(saved);
  const before = JSON.stringify(message);
  for (const html of [host.conversationMessages([message], {surface:'panel',chatId:1}),
                      host.botConversationBody(message, 0, 'panel', 1)]) {
    assert.match(html, /agent-work-action cancelled[^]*conversationTrace.inspectPublication[^]*Reply interrupted/);
    assert.doesNotMatch(html, /agent-work-action running|conversation-progress-label/);
    assert.equal(html.match(/Reply interrupted/g).length, 1);
  }
  assert.equal(JSON.stringify(message), before);
});

test('an interrupted partial reply retains the saved reason and falls back to a localized notice', () => {
  const host = conversation();
  const live = {role:'bot', text:'partial answer', streaming:true, trace:host.newAgentTrace()};
  assert.equal(host.finalizeInterruptedAgentReply(live), true);
  assert.match(host.botConversationBody(live, 0, 'panel', 1), /partial answer[^]*conversationDetail.replyInterrupted/);
  const saved = {role:'bot', text:'partial', trace:{failed:true}, systemNotice:{kind:'error', text:'Storage busy'}};
  host.conversationRetainInterruptedReply([saved], live, saved);
  assert.equal(saved.text, live.text);
  assert.equal(saved.systemNotice.text, 'Storage busy');
});

test('browser, profile, avatar and flow failures identify the operation once per call', () => {
  const host = conversation();
  for (const [tool, operation, key, section] of [
    ['runteams_control_pipeline_runtime', 'save_draft', 'draftSave'],
    ['runteams_edit_profiles', 'save', 'profileSave'],
    ['runteams_edit_profiles', 'save_section', 'standardSave', 'team_standard'],
    ['runteams_edit_profiles', 'inspect_section', 'usageGuideRead', 'usage_guide'],
    ['runteams_edit_profiles', 'save_section', 'startersSave', 'quick_questions'],
    ['runteams_manage_market_contents', 'inspect_sample', 'sampleRead'],
    ['runteams_manage_market_contents', 'save_sample', 'sampleSave'],
    ['runteams_manage_market_contents', 'remove_sample', 'sampleRemove'],
    ['runteams_pipeline_avatars', 'save', 'avatarSave'],
    ['js', undefined, 'browserAction'],
  ]) {
    const meta = {tool, arguments:{operation,section}, server:tool==='js'?'cua_repl':''};
    const event = {kind:'step', id:'one', step_kind:'tool', status:'failed', label:tool, meta};
    const message = host.storedConversationMessage({role:'bot', metadata:{trace:{complete:true,
      events:[event,event].map(event=>({type:'agent_event',event}))}}});
    assert.equal(message.trace.steps.length, 1);
    const html = host.botConversationBody(message, 0, 'panel', 1);
    assert.ok(html.includes('conversationTrace.'+key), html);
    assert.ok(html.includes('failed'));
  }
});

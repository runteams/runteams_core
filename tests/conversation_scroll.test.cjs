const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const moduleSource = readFileSync(join(__dirname, '../web/modules/conversation.js'), 'utf8');
const shell = readFileSync(join(__dirname, '../web/index.html'), 'utf8');

function setup() {
  const frames = [], jump = {hidden:true};
  const scroll = {
    clientHeight:320, scrollHeight:1000, dataset:{}, top:680,
    get scrollTop(){ return this.top; },
    set scrollTop(value){ this.top = Math.min(value, this.scrollHeight - this.clientHeight); },
    closest:()=>({querySelector:()=>jump}),
  };
  const panel = {id:1, messages:[], busy:true};
  const row = {querySelector:()=>null, closest:()=>null};
  const host = vm.createContext({
    S:{conversationPanel:panel}, _liveAgentRenderPending:new Set(),
    requestAnimationFrame:fn=>frames.push(fn), matchMedia:()=>({matches:false}),
    document:{
      getElementById:id=>id==='conversation_scroll'?scroll:null,
      querySelector:()=>row,
    },
  });
  vm.runInContext(moduleSource, host);
  vm.runInContext(shell.slice(shell.indexOf('function syncConversationScrollState('),
    shell.indexOf('function conversationPanelSendConfig(')), host);
  Object.assign(host, {
    conversationCaptureProcessState(){}, conversationRestoreProcessState(){},
    botConversationBody:()=>'', conversationRefreshQuestionDock(){},
    conversationPatchLiveAgentBody(){ scroll.scrollHeight += 50; },
  });
  const message = {localId:'reply', streaming:true, text:'reply'};
  panel.messages.push(message);
  const update = () => { message.text += '.'; host.refreshLiveAgentMessage(message, 'panel', panel); };
  return {host, panel, scroll, jump, update, paint:()=>frames.splice(0).forEach(fn=>fn())};
}

test('a small scroll up before the next stream frame pauses following until the reader returns', () => {
  const {scroll, jump, update, paint} = setup();
  update();
  scroll.scrollTop -= 12;
  paint();
  assert.equal(scroll.scrollTop, 668);
  assert.equal(jump.hidden, false);
  update();
  paint();
  assert.equal(scroll.scrollTop, 668);
  scroll.scrollTop = scroll.scrollHeight;
  update();
  paint();
  assert.equal(scroll.scrollTop, 830);
  assert.equal(jump.hidden, true);
});

test('the conversation follows at a fractional bottom and resumes on jump to latest', () => {
  const {host, scroll, update, paint} = setup();
  scroll.scrollTop -= 0.5;
  update();
  paint();
  assert.equal(scroll.scrollTop, 730);
  scroll.scrollTop = 100;
  update();
  paint();
  assert.equal(scroll.scrollTop, 100);
  host.scrollConversationPanel({smooth:true});
  update();
  paint();
  assert.equal(scroll.scrollTop, 830);
});

test('a queued send and its final render leave the reader in history', async () => {
  const {host, panel, scroll, paint} = setup();
  panel.busy = false;
  panel.messages = [];
  scroll.scrollTop = 200;
  host.S.conversationPanelDrafts = {};
  Object.assign(host, {
    _workspaceBusinessGeneration:1, _conversationPanelDraftSaveTimer:null,
    clearTimeout, CAPABILITY_MARKER_RE:/unused/g,
    conversationEmployeeAssetMissing:()=>false, conversationEmployeeGuidance:()=>null,
    conversationRuntimeReady:()=>true, conversationPanelSendConfig:()=>({}),
    conversationViewContext:()=>({}), captureConversationPanelDraft(){},
    conversationPanelDraftKey:()=>'test', rememberConversationPanel(){},
    newAgentTrace:()=>({}), render(){}, conversationQueueFinished(){},
    api:async()=>({}), syncConversationWork:async()=>{}, conversationChatDirectory:async()=>({error:true}),
    RunTeamsSourcePipelines:{dockPanel:()=>null},
    streamApi:async (url, body, emit)=>{
      paint();
      assert.equal(scroll.scrollTop, 200);
      emit({type:'result', reply:'done'});
    },
  });
  vm.runInContext(shell.match(/async function sendConversationPanel\(options=\{\}\)\{[^]*?\n\}/)[0], host);
  const result = await host.sendConversationPanel({panel, queued:{text:'next'}});
  assert.equal(result.completed, true);
  scroll.scrollTop = 100;
  paint();
  assert.equal(scroll.scrollTop, 100);
});

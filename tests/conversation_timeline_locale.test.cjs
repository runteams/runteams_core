const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../web/modules/conversation.js'), 'utf8');
const formats = source.slice(source.indexOf('const conversationMessageTimeFormats='),
  source.indexOf('/* module-function:conversationMessageActions */'));
const divider = source.slice(source.indexOf('function conversationMessageDate('),
  source.indexOf('function conversationMessageIdentity('));

function render(language) {
  const date = value => value ? new Date(value) : null;
  const esc = value => String(value).replaceAll('"', '&quot;');
  const context = vm.createContext({docParseTime: date, esc});
  vm.runInContext("globalThis.RUNTEAMS_LOCALES={};", context);
  for (const file of ['locale-zh-cn.js', 'locale-en.js']) {
    vm.runInContext(readFileSync(join(__dirname, '../web/ui', file), 'utf8'), context);
  }
  context.RunTeamsLocale = {t(key, vars) {
    return context.RUNTEAMS_LOCALES[language][key].replace(/\{(\w+)\}/g, (_, name) => vars[name]);
  }};
  vm.runInContext(formats + divider, context);
  return context.conversationMessageDate;
}

test('the conversation divider uses today or a full date in the current language', () => {
  const today = new Date();
  today.setHours(13, 37, 0, 0);
  const previousDate = new Date(2021, 5, 23, 13, 37);
  const zh = render('zh-CN');
  const en = render('en');
  const message = ts => ({role: 'user', ts: ts.toISOString()});

  assert.match(zh(message(today)), />今天 13:37</);
  assert.match(en(message(today)), />Today, 1:37 PM</);
  assert.match(zh(message(previousDate)), />2021年6月23日 13:37</);
  assert.match(en(message(previousDate)), />June 23, 2021 at 1:37 PM</);

  const recent = new Date(today.getTime() - 15 * 60 * 1000);
  assert.equal(en(message(today), message(recent)), '');
  assert.equal(en({role: 'bot', ts: today.toISOString()}), '');
});

test('a new assistant reply renders thinking and reserves space for pending user actions', () => {
  const host = vm.createContext({esc: String, newAgentTrace: () => ({startedAt: Date.now()})});
  vm.runInContext(source, host);

  const reply = host.newLiveAgentMessage();
  const initial = host.agentTraceMarkup(reply.trace, reply.streaming);
  assert.match(initial, /data-app-i18n="conversationDetail\.thinking"/);
  assert.doesNotMatch(initial, /conversationQueue\.sending/);
  reply.trace.runtimeStatus = {phase: 'thinking'};
  assert.match(host.agentTraceMarkup(reply.trace, reply.streaming), /data-app-i18n="conversationDetail\.thinking"/);

  const pending = {role: 'user', state: 'sending'};
  assert.equal(host.conversationMessageActions(pending, 0, 'chat', {user: true}),
    '<div class="cmessage-actions" aria-hidden="true"></div>');
});

test('browser completion markers stay out of live and saved conversation activity', () => {
  const host = vm.createContext({});
  vm.runInContext(source, host);
  const marker = '::browser-complete{title="Checked \\"workspace\\" navigation"}';
  const text = value => ({type: 'text', text: value});

  for (let length = 1; length <= marker.length; length++) {
    const trace = {activity: [text(marker.slice(0, length))]};
    assert.equal(host.agentTraceHasDetails(trace, true), false, `prefix length ${length}`);
  }

  const steps = ['before', 'after'].map(id => ({id, label: 'Read', stepKind: 'tool', status: 'completed'}));
  const activity = [
    {type: 'step', id: 'before'},
    text('::browser-complete{title="Checked live workspace navigation"}\n'),
    {type: 'step', id: 'after'},
    text('已检查本机预览。'),
    text('`' + marker + '`'),
    text('    ' + marker),
    text('::browser-complete{title="检查中'),
  ];
  const groups = host.agentTraceGroups({steps, activity, complete: true});
  assert.equal(groups.length, 5);
  assert.deepEqual(Array.from(groups[0].steps, step => step.id), ['before', 'after']);
  assert.deepEqual(Array.from(groups.slice(1), item => item.text), activity.slice(3).map(item => item.text));
  assert.equal(host.agentTraceHasDetails({activity: [text(marker)]}), false);
});

test('task and execution drawers filter browser controls before limiting work notes', () => {
  const host = vm.createContext({window: {addEventListener() {}}, RUNTEAMS_LOCALES: {}, esc: String,
    renderMarkdown: value => `<p>${value}</p>`});
  vm.runInContext(readFileSync(join(__dirname, '../web/ui/locale-zh-cn.js'), 'utf8'), host);
  host.window.RunTeamsLocale = {t(key, vars, fallback) {
    return (host.RUNTEAMS_LOCALES['zh-CN'][key] ?? fallback).replace(/\{(\w+)\}/g, (_, name) => vars[name]);
  }};
  vm.runInContext(source, host);
  vm.runInContext(readFileSync(join(__dirname, '../web/ui/work-records.js'), 'utf8'), host);
  const {liveActivityMarkup} = host.window.RunTeamsWorkRecords;
  const marker = '::browser-complete{title="已核对预览导航入口"}';
  const progress = '已核对设置入口。';
  const steps = [{kind: 'command', status: 'completed'}, {kind: 'command', status: 'running'}];
  const run = {state: 'running', live_activity: {notes: [progress, marker, '::browser-comp'], steps}};

  for (const compact of [true, false]) {
    const html = liveActivityMarkup(run, compact);
    assert.equal(html, compact ? `<p>${progress}</p>` : `<p>${progress}</p><p>命令进行中</p><p>命令已完成</p>`);
    assert.equal(liveActivityMarkup({state: 'running', live_activity: {steps: [steps[1]]}}, compact),
      compact ? '' : '<p>命令进行中</p>');
    assert.equal(liveActivityMarkup({state: 'running'}, compact),
      compact ? '' : '<p class="source-work-muted" data-app-i18n="workRecords.liveAwaitingProgress">等待员工发出首条工作进展。</p>');
    assert.match(liveActivityMarkup({state: 'completed', live_activity: {notes: [marker]}}, compact), /^$/);
    const example = '示例：' + marker;
    assert.equal(liveActivityMarkup({state: 'running', live_activity: {notes: [example]}}, compact), `<p>${example}</p>`);
  }
});

test('historical contract failures localize only the matching system notice', () => {
  const text = '✗ 操作未完成：智能体团队已更新，请按当前接单合同重新检查。';
  const key = 'conversationDetail.pipelineContractChanged';
  const notice = {kind: 'action_failed', text};
  const historical = {
    role: 'bot',
    text: '原始回复',
    applied: [text],
    metadata: {notification_kind: 'failure', system_notice: notice},
  };
  const host = vm.createContext({
    esc: String,
    ICON: () => '',
    restoredAgentTrace: () => null,
    RunTeamsLocale: {t: localeKey => localeKey, onChange() {}},
  });
  vm.runInContext(source, host);
  const {storedConversationMessage, conversationSystemNoticeKey, conversationMessageFailure} = host;
  const message = storedConversationMessage(historical);
  assert.equal(conversationSystemNoticeKey(message), key);
  const markup = conversationMessageFailure(message, 0);
  assert.doesNotMatch(markup, /<details\b/);
  assert.equal(markup.split(`data-app-i18n="${key}"`).length - 1, 1);
  assert.equal(message.text, historical.text);
  assert.equal(message.applied[0], text);
  assert.equal(message.systemNotice.text, text);

  for (const variation of [
    {role: 'user'},
    {metadata: {system_notice: notice}},
    {applied: []},
    {applied: {0: text}},
    {metadata: {...historical.metadata, system_notice: {...notice, text: text + '附加诊断'}}},
    {metadata: {...historical.metadata, system_notice: {...notice, code: 'other_failure'}}},
    {metadata: {}, text},
  ]) {
    const other = storedConversationMessage({...historical, ...variation});
    assert.equal(conversationSystemNoticeKey(other), '');
    assert.ok(!conversationMessageFailure(other, 0).includes(`data-app-i18n="${key}"`));
  }

  const coded = storedConversationMessage({
    role: 'bot',
    metadata: {system_notice: {kind: 'error', code: 'pipeline_intake_contract_changed'}},
  });
  assert.equal(conversationSystemNoticeKey(coded), key);
});

test('only the continuing product state localizes across interaction and stream updates', () => {
  const html = readFileSync(join(__dirname, '../web/index.html'), 'utf8');
  const stream = html.slice(html.indexOf('function applyAgentStreamEvent('),
    html.indexOf('const _liveAgentRenderPending='));
  const host = vm.createContext({esc: String, ICON: () => '', newAgentTrace: () => ({steps: [], activity: []})});
  vm.runInContext(source + stream, host);
  host.conversationMarkdown = String;
  const reply = {text: '', streaming: true, trace: host.newAgentTrace()};
  const label = '正在继续处理';
  const key = 'conversationDetail.continuing';
  const waiting = () => host.agentTraceMarkup(reply.trace, true, null, false, !!reply.text);
  const assertContinuing = () => {
    assert.ok(waiting().includes(`data-app-i18n="${key}"`));
    assert.ok(waiting().includes(`data-app-i18n-aria-label="${key}"`));
  };

  host.applyAgentStreamEvent(reply, {kind: 'user_input', request: {id: 'q', questions: [], status: 'pending'}});
  assert.doesNotMatch(waiting(), /conversation-waiting/);
  host.applyAgentStreamEvent(reply, {kind: 'user_input_resolved', id: 'q'});
  assertContinuing();
  host.applyAgentStreamEvent(reply, {kind: 'step_output', id: 'tool', delta: label});
  assert.equal(reply.trace.steps[0].output, label);
  assert.doesNotMatch(waiting(), /conversationDetail\.continuing/);
  host.applyAgentStreamEvent(reply, {kind: 'step', id: 'tool', label: 'Read', status: 'completed'});
  // The finished action keeps the heading; a waiting line under it would blink at every call.
  assert.doesNotMatch(waiting(), /conversation-waiting/);
  host.applyAgentStreamEvent(reply, {kind: 'work_delta', id: 'work', delta: 'tool path /tmp/example.md'});
  assertContinuing();
  host.applyAgentStreamEvent(reply, {kind: 'reply_delta', delta: label});
  assert.equal(reply.text, label);
  assert.doesNotMatch(waiting(), /conversation-waiting/);
  host.setAgentTraceCurrent(reply.trace, label);
  assert.match(host.agentTraceMarkup(reply.trace, true), /正在继续处理/);
  assert.doesNotMatch(host.agentTraceMarkup(reply.trace, true), /conversationDetail\.continuing/);
  host.finalizeStoppedAgentMessage(reply);
  assert.equal(reply.trace.currentKey, '');
  assert.doesNotMatch(host.agentTraceMarkup(reply.trace, false), /conversation-waiting/);
});

test('a live reply keeps one action heading between tool calls instead of flipping to a summary', () => {
  const host = vm.createContext({esc: String, ICON: () => '', conversationProgressLabel: value => `~${value}`,
    conversationMarkdown: value => value, conversationWaitingMarkup: value => `<waiting>${value}</waiting>`});
  vm.runInContext(source.slice(source.indexOf('function agentWorkStepDescription('),
    source.indexOf('/* module-function:conversationSyncActionList */')) +
    source.slice(source.indexOf('function agentTraceSeconds('),
      source.indexOf('/* module-function:conversationApplyInteractionEvent */')), host);
  const step = (id, tool, status) => ({id, label: tool, stepKind: 'tool', status, meta: {tool}});
  const trace = {steps: [step('a', 'runteams_pipeline_workspace', 'running')], current: '正在继续处理'};
  const headings = html => [...html.matchAll(/<span class="agent-work-label">([^<]*)<\/span><\/summary>|<span class="agent-work-label">(~[^<]*)<\/span>/g)]
    .map(match => match[1] || match[2]);
  const live = (hasReply = false) => host.agentTraceMarkup(trace, true, null, false, hasReply);

  assert.deepEqual(headings(live()), ['~正在查看团队任务']);
  trace.steps[0].status = 'completed';
  assert.deepEqual(headings(live()), ['~正在查看团队任务']);
  assert.doesNotMatch(live(), /<waiting>/);

  trace.steps.push(step('b', 'runteams_propose_pipeline_work', 'completed'));
  assert.deepEqual(headings(live()), ['~正在安排团队任务']);
  assert.doesNotMatch(live(), /<waiting>/);
  // Compaction and stopping still announce themselves, with the actions summarized.
  assert.match(host.agentTraceMarkup(trace, true, null, true), /<waiting>正在停止/);

  // Once the reply text starts, or the turn ends, the same actions read as a summary.
  assert.match(live(true), /查看团队任务、安排团队任务/);
  assert.doesNotMatch(live(true), /正在/);
  trace.complete = true;
  assert.doesNotMatch(host.agentTraceMarkup(trace, false), /正在/);
});

test('an answer streamed as work text is shown once after it arrives as the reply', () => {
  const host = vm.createContext({});
  vm.runInContext(source, host);
  const text = (id, value) => ({type: 'text', id, text: value});
  const trace = {steps: [], activity: [text('note', 'Checking the board.'), {type: 'step', id: 'a'}, text('answer', 'Done.\n')]};
  const ids = value => Array.from(value.activity, item => item.id);

  assert.deepEqual(ids(host.agentTraceBesideReply(trace, 'Done.')), ['note', 'a']);
  // The saved trace is untouched, and different or absent reply text hides nothing.
  assert.deepEqual(ids(trace), ['note', 'a', 'answer']);
  assert.equal(host.agentTraceBesideReply(trace, 'Something else'), trace);
  assert.equal(host.agentTraceBesideReply(trace, ''), trace);
});

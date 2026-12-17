const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const test = require('node:test');

async function teamPage(market) {
  const noop = () => {};
  const definition = {key: 'crew', name: 'Crew', lead: {name: 'Lead'}, members: [{key: 'a', name: 'A'}],
    ...(market ? {market: {listing_id: 'crew', version: '1.0.0', author_id: 'x', expires_at: null}} : {})};
  const context = vm.createContext({
    openMenu: noop, S: {}, window: {}, document: {querySelector: noop, querySelectorAll: () => [], getElementById: noop},
    cancelPageTransition: noop, leaveConversationModeForPage: noop, resetDetailWorkspace: noop,
    render: noop, clearTimeout: noop, setTimeout: noop, esc: String, ICON: () => '', workerAvatarMarkup: () => '',
    coreWorkflowCardStatus: () => '', railConversation: () => '', newRailConversationPanel: () => ({}),
    RunTeamsEmployeeDirectory: {refresh: async () => {}}, RunTeamsAssetOverview: {preferred: () => false, trigger: () => ''},
    RunTeamsShell: {headerAction: () => '', pageHeader: heading => heading,
      workspaceHeading: (title, attributes, _trailing, editable) => `<h1${attributes}>${title}</h1><!--editable:${editable}-->`},
    RunTeamsLocale: {t: (_key, vars, label) => (label || '').replace(/\{(\w+)\}/g, (_, key) => vars[key])},
    api: async path => {
      if (path === '/api/teams') return {teams: [{definition, revision: 1}]};
      if (path === '/api/teams/goals?team=crew') return {goals: []};
      throw Error(path);
    }
  });
  vm.runInContext(fs.readFileSync('web/ui/team-goals.js', 'utf8'), context);
  const ui = context.window.RunTeamsTeams;
  await ui.openRoute({kind: 'team', teamKey: 'crew'});
  return ui;
}

test('a team the user made can be renamed from its header', async () => {
  const header = (await teamPage(false)).header();
  assert.match(header, /onclick="RunTeamsTeams.rename\(event\)"/);
  assert.match(header, /editable:true/);
});

test('a team installed from the market is not offered for renaming', async () => {
  const header = (await teamPage(true)).header();
  assert.doesNotMatch(header, /RunTeamsTeams.rename/);
  assert.match(header, /editable:false/);
});

test('sidebar delegates expired rented teams to the market rail rows and syncs local publish sources', async () => {
  const noop = () => {};
  const local = {key: 'authored', name: 'Authored Team', lead: {name: 'Lead'}, members: [{key: 'a', name: 'A'}]};
  const rented = {key: 'rented', name: 'Rented Team', lead: {name: 'Lead'}, members: [{key: 'a', name: 'A'}],
    market: {listing_id: 'paid-team', version: '1.0.0', author_id: 'owner', expires_at: '2026-01-01T00:00:00Z'}};
  let expired = false;
  const sourceCalls = [];
  const context = vm.createContext({
    openMenu: noop, S: {}, window: {}, document: {querySelector: noop, querySelectorAll: () => [], getElementById: noop},
    cancelPageTransition: noop, leaveConversationModeForPage: noop, resetDetailWorkspace: noop,
    render: noop, clearTimeout: noop, setTimeout: noop, esc: String, ICON: () => '', workerAvatarMarkup: () => '',
    coreWorkflowCardStatus: () => '', railConversation: () => '', newRailConversationPanel: () => ({}),
    RunTeamsEmployeeDirectory: {refresh: async () => {}}, RunTeamsAssetOverview: {preferred: () => false, trigger: () => ''},
    RunTeamsHost: {assets: {
      placeholderPipeline: entry => expired && entry.asset_type === 'team' && entry.listing_id === 'paid-team',
      marketRows: kind => kind === 'team' && expired ? '<div data-expired-team="paid-team"></div>' : ''
    }},
    RunTeamsLocale: {t: (_key, vars, label) => (label || '').replace(/\{(\w+)\}/g, (_, key) => vars[key])},
    api: async (path, method) => {
      if (path === '/api/teams') return {teams: [{definition: local, revision: 1}, {definition: rented, revision: 1}]};
      if (method === 'POST' && path.endsWith('/source')) {
        sourceCalls.push(path);
        return {reference: {schema: 'runteams.local-team-reference/1', source_id: 'a'.repeat(64), team_source: 'teams/team.json'}};
      }
      throw Error(path);
    }
  });
  context.globalThis = context;
  vm.runInContext(fs.readFileSync('web/ui/team-goals.js', 'utf8'), context);
  const ui = context.window.RunTeamsTeams;
  assert.deepEqual({...ui.catalogState()}, {ready: false, failed: false});
  await ui.ensurePublishSources();
  assert.deepEqual({...ui.catalogState()}, {ready: true, failed: false});
  assert.deepEqual(sourceCalls, ['/api/teams/t/authored/source']);
  assert.equal(ui.items()[0].definition.source.team_source, 'teams/team.json');
  assert.match(ui.sidebar(), /Authored Team[\s\S]*Rented Team/);
  expired = true;
  const expiredSidebar = ui.sidebar();
  assert.match(expiredSidebar, /Authored Team/);
  assert.doesNotMatch(expiredSidebar, /href="\/teams\/rented"/);
  assert.match(expiredSidebar, /data-expired-team="paid-team"/);
});

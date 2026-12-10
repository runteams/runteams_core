const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const controlsSource = fs.readFileSync(path.join(__dirname, '../web/ui/controls.js'), 'utf8');

function createElement(tag, id = '') {
  const attrs = new Map();
  const classes = new Set();
  const el = {
    tagName: tag.toUpperCase(),
    id,
    dataset: {},
    style: {},
    hidden: false,
    disabled: false,
    textContent: '',
    innerHTML: '',
    offsetWidth: 200,
    offsetHeight: 160,
    focused: false,
    scrolled: false,
    isConnected: true,
    children: [],
    classList: {
      add: (...names) => names.forEach(n => classes.add(n)),
      remove: (...names) => names.forEach(n => classes.delete(n)),
      contains: name => classes.has(name),
      toggle: (name, force) => (force === undefined ? (classes.has(name) ? classes.delete(name) : classes.add(name)) : (force ? classes.add(name) : classes.delete(name))),
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
      if (name === 'id') this.id = String(value);
      if (name === 'class') {
        classes.clear();
        String(value).split(/\s+/).filter(Boolean).forEach(n => classes.add(n));
      }
    },
    getAttribute: name => attrs.get(name) ?? null,
    hasAttribute: name => attrs.has(name),
    removeAttribute: name => attrs.delete(name),
    getBoundingClientRect: () => ({ left: 100, right: 260, top: 240, bottom: 272 }),
    focus() { this.focused = true; },
    scrollIntoView() { this.scrolled = true; },
    remove() { this.isConnected = false; },
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; },
    querySelectorAll(selector) {
      if (selector === '.runtime-model') return [this._modelNode].filter(Boolean);
      if (selector === '.runtime-effort') return [this._effortNode].filter(Boolean);
      if (selector === '[data-model-index]') return this._modelButtons || [];
      if (selector === '.runtime-model-option.selected:not(:disabled)') return (this._modelButtons || []).filter(b => b.classList.contains('selected') && !b.disabled);
      if (selector === '.runtime-model-option:not(:disabled)') return (this._modelButtons || []).filter(b => !b.disabled);
      if (selector === '.runtime-model-switch') return this._switchButton ? [this._switchButton] : [];
      if (selector === '.runtime-range,.runtime-model-switch') return [this._rangeInput || this._switchButton].filter(Boolean);
      if (selector === '.runtime-range') return this._rangeInput ? [this._rangeInput] : [];
      if (selector === '.runtime-reset') return [];
      if (selector === '.runtime-more-models') return [];
      if (selector === '.runtime-strength-value') return this._strengthNode ? [this._strengthNode] : [];
      if (selector === '.runtime-track-fill') return [{ style: {} }];
      if (selector === '.runtime-slider-thumb') return [{ style: {} }];
      if (selector === '.runtime-slider-tick') return [];
      if (selector === 'button,input') return [...(this._modelButtons || []), this._switchButton, this._rangeInput].filter(Boolean);
      return [];
    },
  };
  let html = '';
  Object.defineProperty(el, 'innerHTML', {
    get: () => html,
    set: value => {
      html = String(value);
      el._modelButtons = [];
      el._switchButton = null;
      el._rangeInput = null;
      el._strengthNode = null;
      const optionRegex = /<button type="button" class="runtime-model-option([^"]*)" data-model-index="(\d+)"([^>]*)>/g;
      let match;
      while ((match = optionRegex.exec(html))) {
        const btn = createElement('button');
        btn.setAttribute('class', 'runtime-model-option' + match[1]);
        btn.dataset.modelIndex = match[2];
        if (match[3].includes(' disabled')) btn.disabled = true;
        if (match[3].includes('data-fixed-disabled="true"')) btn.dataset.fixedDisabled = 'true';
        el._modelButtons.push(btn);
      }
      if (html.includes('class="runtime-model-switch"')) {
        el._switchButton = createElement('button');
        el._strengthNode = createElement('span');
      }
      if (html.includes('class="runtime-range"')) {
        el._rangeInput = createElement('input');
      }
    },
  });
  return el;
}

function setupRuntimeSelector(getState, overrides = {}) {
  let activeMenu = null;
  const trigger = createElement('button', 'pipeline_position_runtime');
  trigger._modelNode = createElement('span', 'pipeline_position_runtime_model');
  trigger._effortNode = createElement('span', 'pipeline_position_runtime_effort');
  const listeners = [];
  const doc = {
    activeElement: null,
    body: {
      appendChild(node) {
        activeMenu = node;
        return node;
      },
    },
    getElementById(id) {
      if (id === 'popmenu') return activeMenu && activeMenu.isConnected ? activeMenu : null;
      if (id === 'pipeline_position_runtime') return trigger;
      return null;
    },
    createElement: tag => createElement(tag),
    addEventListener: (...args) => listeners.push(args),
    removeEventListener() {},
  };
  const win = {
    innerWidth: 1200,
    innerHeight: 800,
    addEventListener() {},
    removeEventListener() {},
    RunTeamsLocale: {
      t: (_key, _vars, fallback) => fallback,
      apply() {},
    },
  };
  class FakeMutationObserver {
    observe() {}
    disconnect() {}
  }
  const host = vm.createContext({
    S: { modelCatalogReady: true },
    EFFORT_LABELS: { low: '低', medium: '中', high: '高' },
    MENU_VARIANTS: { default: '' },
    _popAnchor: null,
    _popKey: null,
    _conversationCapabilitySearch: null,
    document: doc,
    window: win,
    MutationObserver: FakeMutationObserver,
    ICON: () => '',
    esc: s => String(s ?? ''),
    providerBrandIcon: () => '',
    allSupportedAgentChannelsReady: () => true,
    openModelChannelGuide() {},
    openAgentChannels() {},
    setMenuTriggerActive() {},
    popMenuOutsidePointer() {},
    createMenuSurface({ id }) {
      const m = createElement('div', id);
      return m;
    },
  });
  vm.runInContext(controlsSource, host);
  host.runtimeCsel('pipeline_position_runtime', {
    getState,
    onModel: overrides.onModel || (() => {}),
    onEffort: overrides.onEffort || (() => {}),
  });
  const open = () => host.runtimeCselOpen(
    { preventDefault() {}, stopPropagation() {}, currentTarget: trigger },
    'pipeline_position_runtime',
  );
  return { host, trigger, open, getMenu: () => doc.getElementById('popmenu') };
}

test('skips reasoning effort menu and opens model list directly when selected model is unavailable', () => {
  const { trigger, open, getMenu } = setupRuntimeSelector(() => ({
    models: [
      { head: true, label: 'Codex 订阅' },
      { value: '1::gpt-6-luna', label: 'GPT-6-Luna' },
      { value: '1::gpt-5.6-luna', label: 'GPT-5.6-Luna' },
    ],
    value: '1::gpt-6.2-sol',
    modelLabel: 'GPT-6.2-Sol',
    status: 'removed',
    efforts: [{ value: 'high', label: 'High' }],
    effort: 'high',
    defaultEffort: 'high',
  }));

  open();

  const menu = getMenu();
  assert.ok(menu, 'popover menu should open');
  assert.equal(menu.classList.contains('runtime-model-list-view'), true);
  assert.equal(menu.innerHTML.includes('runtime-model-title'), false);
  assert.equal(menu.innerHTML.includes('runtime-model-list'), true);
  assert.equal(menu.innerHTML.includes('runtime-model-switch'), false);
  assert.equal(trigger._modelNode.getAttribute('data-app-i18n'), 'runtimeSelector.unavailableModel');
  assert.equal(menu._modelButtons[0].focused, true);
});

test('skips reasoning effort menu when selected model is disconnected or disabled', () => {
  for (const state of [
    {
      models: [{ value: '2::gpt-6-luna', label: 'GPT-6-Luna' }],
      value: '1::gpt-6.2-sol',
      modelLabel: 'GPT-6.2-Sol',
      status: 'disconnected',
      efforts: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }],
      effort: 'high',
    },
    {
      models: [
        { value: '1::gpt-6.2-sol', label: 'GPT-6.2-Sol', disabled: true },
        { value: '1::gpt-6-luna', label: 'GPT-6-Luna' },
      ],
      value: '1::gpt-6.2-sol',
      modelLabel: 'GPT-6.2-Sol',
      status: 'ready',
      efforts: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }],
      effort: 'high',
    },
  ]) {
    const { open, getMenu } = setupRuntimeSelector(() => state);
    open();
    const menu = getMenu();
    assert.equal(menu.classList.contains('runtime-model-list-view'), true);
    assert.equal(menu.innerHTML.includes('runtime-model-switch'), false);
  }
});

test('opens reasoning effort menu when selected model is available and has efforts', () => {
  const { trigger, open, getMenu } = setupRuntimeSelector(() => ({
    models: [
      { head: true, label: 'Codex 订阅' },
      { value: '1::gpt-6-luna', label: 'GPT-6-Luna' },
    ],
    value: '1::gpt-6-luna',
    modelLabel: 'GPT-6-Luna',
    status: 'ready',
    efforts: [
      { value: 'low', label: 'Low' },
      { value: 'high', label: 'High' },
    ],
    effort: 'high',
    defaultEffort: 'high',
  }));

  open();

  const menu = getMenu();
  assert.ok(menu, 'popover menu should open');
  assert.equal(menu.classList.contains('runtime-model-list-view'), false);
  assert.equal(menu.innerHTML.includes('runtime-model-switch'), true);
  assert.equal(trigger._modelNode.getAttribute('data-app-i18n'), 'runtimeSelector.chooseEffort');
});

test('runtimeModelListItems and runtimeEffortListItems standardize channel headers, icons, and efforts', () => {
  const { host } = setupRuntimeSelector(() => ({ models: [], efforts: [] }));
  host.providerDefinition = id => ({
    codex: { id: 'codex', label: 'Codex', ui_order: 10 },
    'minimax-code': { id: 'minimax-code', label: 'MiniMax Code', ui_order: 30 },
    antigravity: { id: 'antigravity', label: 'Antigravity CLI', ui_order: 50 },
  }[id] || null);
  host.S.channels = [{ id: 3, provider: 'minimax-code', name: 'MiniMax Code' }];
  const items = host.runtimeModelListItems([
    { id: 5, name: 'Antigravity', provider: 'antigravity', models: [{ value: 'gemini-4-neon', label: 'Gemini 4 Neon' }] },
    { id: 2, name: 'Codex 订阅', provider: 'codex', models: [{ value: 'gpt-6-luna', label: 'GPT-6-Luna' }] },
    { id: 3, name: 'MiniMax', models: [{ value: 'minimax/m2.5', display_name: 'MiniMax M2.5' }] },
    { id: 4, name: 'Empty Channel', provider: 'kimi-code', models: [] },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(items)), [
    { head: true, label: 'Codex', provider: 'codex' },
    { value: '2::gpt-6-luna', label: 'GPT-6-Luna' },
    { head: true, label: 'MiniMax Code', provider: 'minimax-code' },
    { value: '3::minimax/m2.5', label: 'MiniMax M2.5' },
    { head: true, label: 'Antigravity CLI', provider: 'antigravity' },
    { value: '5::gemini-4-neon', label: 'Gemini 4 Neon' },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(host.runtimeEffortListItems(['low', 'high']))), [
    { value: 'low', label: '低' },
    { value: 'high', label: '高' },
  ]);
});

test('shows saved effort on button when pending or unavailable, and hides effort for ready models without efforts', () => {
  const { host } = setupRuntimeSelector(() => ({ models: [], efforts: [] }));
  const pendingHtml = host.runtimeCsel('conversation_runtime', {
    getState: () => ({
      models: [{ value: '2::gpt-6-luna', label: 'GPT-6-Luna' }],
      value: '2::gpt-6.2-sol',
      modelLabel: 'GPT-6.2-Sol',
      status: 'pending',
      preview: true,
      efforts: [],
      effort: 'high',
    }),
  });
  assert.equal(pendingHtml.includes('id="conversation_runtime_effort" hidden'), false);
  assert.equal(pendingHtml.includes('runtimeSelector.level.high'), true);

  const noEffortModelHtml = host.runtimeCsel('conversation_runtime', {
    getState: () => ({
      models: [{ value: '5::gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)' }],
      value: '5::gemini-pro-orchestrator-neon',
      modelLabel: 'Orchestrator (Neon)',
      status: 'ready',
      preview: true,
      efforts: [],
      effort: 'high',
    }),
  });
  assert.equal(noEffortModelHtml.includes('id="conversation_runtime_effort" hidden'), true);
});

test('RunTeamsModelChannels.selectableChannels provides one canonical channel/model list', () => {
  const modelChannelsSource = fs.readFileSync(path.join(__dirname, '../web/ui/model-channels.js'), 'utf8');
  const ctx = vm.createContext({ window: {} });
  vm.runInContext(modelChannelsSource, ctx);
  const api = ctx.window.RunTeamsModelChannels;
  const state = {
    modelCatalogReady: true,
    channels: [
      { id: 1, name: 'Claude 订阅', provider: 'claude-code', provider_label: 'Claude Code', enabled: 1, probe: { status: 'missing', installed: false } },
      { id: 2, name: 'Codex 订阅', provider: 'codex', provider_label: 'Codex', enabled: 1, probe: { status: 'ready', installed: true, authenticated: true, compatible: true, connection_verified: true } },
      { id: 5, name: 'Antigravity CLI', provider: 'antigravity', provider_label: 'Antigravity CLI', enabled: 1, probe: { status: 'ready', installed: true, authenticated: true, compatible: true, connection_verified: true } },
    ],
    modelCatalog: [
      { channel_id: 1, status: 'error', models: [] },
      { channel_id: 2, status: 'ready', models: [{ value: 'gpt-6-luna', display_name: 'GPT-6-Luna', efforts: ['low', 'high'], default_effort: 'high' }] },
      { channel_id: 5, status: 'ready', models: [{ value: 'gemini-4-neon', display_name: 'Gemini 4 Neon', efforts: ['high'], default_effort: 'high' }] },
    ],
  };
  const selectable = JSON.parse(JSON.stringify(api.selectableChannels(state)));
  assert.equal(selectable.length, 2);
  assert.deepEqual(selectable.map(c => c.provider), ['codex', 'antigravity']);
  assert.equal(selectable[0].models[0].label, 'GPT-6-Luna');
});

test('open model menu live-updates in place when runteams:model-catalog-updated fires', () => {
  const winListeners = new Map();
  let models = [
    { head: true, label: 'Codex', provider: 'codex' },
    { value: '2::gpt-6-luna', label: 'GPT-6-Luna' },
  ];
  let pending = [{ id: 5, name: 'Antigravity CLI', provider: 'antigravity', provider_label: 'Antigravity CLI' }];
  const { host, open, getMenu } = setupRuntimeSelector(() => ({
    models,
    value: '2::gpt-6.2-sol',
    modelLabel: 'GPT-6.2-Sol',
    status: 'removed',
    efforts: [],
    effort: 'high',
  }));
  host.window.addEventListener = (type, fn) => {
    if (!winListeners.has(type)) winListeners.set(type, new Set());
    winListeners.get(type).add(fn);
  };
  host.window.removeEventListener = (type, fn) => winListeners.get(type)?.delete(fn);
  host.RunTeamsModelChannels = { pendingChannels: () => pending };

  open();
  const menu = getMenu();
  assert.ok(menu, 'menu should be open');
  assert.equal(menu.innerHTML.includes('runtime-model-channel-loading'), true);
  assert.equal(menu.innerHTML.includes('Gemini 4 Neon'), false);

  // Antigravity finishes loading while menu is open
  models = [
    ...models,
    { head: true, label: 'Antigravity CLI', provider: 'antigravity' },
    { value: '5::gemini-4-neon', label: 'Gemini 4 Neon' },
  ];
  pending = [];
  for (const fn of winListeners.get('runteams:model-catalog-updated') || []) fn();

  assert.strictEqual(getMenu(), menu, 'menu should stay open in place');
  assert.equal(menu.innerHTML.includes('runtime-model-channel-loading'), false);
  assert.equal(menu.innerHTML.includes('Gemini 4 Neon'), true);
});

test('progressive catalog loading never flashes Codex GPT-6-Luna when user preferred channel is Antigravity Gemini 4 Neon', async () => {
  const modelChannelsSource = fs.readFileSync(path.join(__dirname, '../web/ui/model-channels.js'), 'utf8');
  const ctx = vm.createContext({
    window: {},
    RunTeamsHost: { session: { displayScope: () => 'scope-user-1' } },
  });
  ctx.globalThis = ctx;
  vm.runInContext(modelChannelsSource, ctx);
  const api = ctx.window.RunTeamsModelChannels;

  const codexChannel = { id: 2, provider: 'codex', enabled: 1, config_dir: '/codex' };
  const agyChannel = { id: 5, provider: 'antigravity', enabled: 1, config_dir: '/agy' };
  const codexRow = {
    channel_id: 2,
    provider: 'codex',
    status: 'ready',
    automatic_model: 'gpt-6-luna',
    models: [{ value: 'gpt-6-luna', display_name: 'GPT-6-Luna', efforts: ['low', 'high'], default_effort: 'high' }],
  };
  const agyRow = {
    channel_id: 5,
    provider: 'antigravity',
    status: 'ready',
    automatic_model: 'gemini-4-neon',
    models: [{ value: 'gemini-4-neon', display_name: 'Gemini 4 Neon', efforts: ['low', 'high'], default_effort: 'high' }],
  };

  // Case 1: Poisoned or partial snapshot in localStorage (only had Codex or selection=GPT-6-Luna),
  // retired account default_model='2::gpt-6.2-sol', and chatModelPrefs.channel_id=5 (Antigravity).
  let resolveAgy;
  const S = {
    channels: [],
    providerCatalog: [
      { id: 'codex', ui_order: 10 },
      { id: 'antigravity', ui_order: 50 },
    ],
    settingsPreferencesState: 'ready',
    settingsPreferences: { default_model: '2::gpt-6.2-sol', default_effort: 'high' },
    chatModelPrefs: { channel_id: 5, by_channel: { '5': { model: 'gemini-4-neon', reasoning_effort: 'high' } } },
    modelCatalog: [],
    modelCatalogReady: false,
    conversationPanel: { id: null, kind: 'general', channel_id: null, model: '', reasoning_effort: '' },
  };
  // Even if localStorage had an old partial snapshot with ONLY Codex and selection=gpt-6-luna:
  S.modelDisplaySnapshot = {
    scope: 'scope-user-1',
    definitions: JSON.stringify([['2', 'codex', true, '', '/codex'], ['5', 'antigravity', true, '', '/agy']]),
    default_model: '2::gpt-6.2-sol',
    default_effort: 'high',
    channels: [codexRow],
    names: { '2::gpt-6-luna': 'GPT-6-Luna' },
    selection: { channel_id: 2, model: 'gpt-6-luna', reasoning_effort: 'high' },
  };

  const observed = [];
  const record = (stage) => {
    const view = api.composer(S, S.conversationPanel);
    observed.push({ stage, selected: view.selected, loading: view.loading, label: view.label || '', status: view.status || '' });
  };

  record('before-fetch');
  const client = api.create(S, reqPath => {
    if (reqPath === '/api/channels') {
      return Promise.resolve({ channels: [codexChannel, agyChannel], providers: S.providerCatalog });
    }
    if (reqPath.includes('channel_ids=2')) {
      return Promise.resolve({ channels: [codexRow] });
    }
    return new Promise(r => { resolveAgy = r; });
  }, () => 'scope-user-1');

  const configPromise = client.configuration(true, {
    progressive: true,
    onCatalog: () => {
      if (S.modelCatalogReady && !S._modelCatalogPendingIds?.size) {
        S.conversationPanel.channel_id = 5;
        S.conversationPanel.model = 'gemini-4-neon';
        S.conversationPanel.reasoning_effort = 'high';
        S.modelDisplaySnapshot = api.displaySnapshot(S, S.modelCatalog);
      }
      record('onCatalog');
    },
  });

  await new Promise(setImmediate);
  record('after-codex-before-agy');
  // Must NOT show GPT-6-Luna while Antigravity is still pending!
  assert.equal(observed.some(item => item.label === 'GPT-6-Luna'), false);

  resolveAgy({ channels: [agyRow] });
  await configPromise;
  record('settled');
  assert.equal(observed.some(item => item.label === 'GPT-6-Luna'), false);
  assert.equal(observed.at(-1).label, 'Gemini 4 Neon');
  assert.equal(observed.at(-1).status, 'ready');

  // Case 2: Subsequent reload with full snapshot (even if snapshot.selection was stale GPT-6-Luna)
  // must render Gemini 4 Neon from frame 0 through completion with zero model jumps.
  const S2 = {
    ...S,
    modelCatalog: [],
    modelCatalogReady: false,
    conversationPanel: { id: null, kind: 'general', channel_id: null, model: '', reasoning_effort: '' },
    modelDisplaySnapshot: {
      ...S.modelDisplaySnapshot,
      selection: { channel_id: 2, model: 'gpt-6-luna', reasoning_effort: 'high' },
    },
  };
  const firstFrame = api.composer(S2, S2.conversationPanel);
  assert.equal(firstFrame.selected, true);
  assert.equal(firstFrame.label, 'Gemini 4 Neon');

  // Case 3: Existing saved chat / pipeline dock chat with retired GPT-6.2-Sol shows skeleton
  // while progressive channels are still settling, rather than flashing GPT-6.2-Sol.
  S2._modelCatalogPendingIds = new Set(['5']);
  const retiredPanel = { id: 12, kind: 'general', channel_id: 2, model: 'gpt-6.2-sol', reasoning_effort: 'high' };
  const settlingRetired = api.composer(S2, retiredPanel);
  assert.equal(settlingRetired.selected, false);
  assert.equal(settlingRetired.loading, true);
});

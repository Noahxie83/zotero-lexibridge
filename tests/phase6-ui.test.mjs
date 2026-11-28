/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { mountEnhancements } from '../src/preferences-panel.js';
import { preferencesCSS } from '../src/preferences-appearance.js';
import { createCard } from '../src/render.js';
import { queryControls, querySourceStatus } from '../src/query-controls.js';
import { createReaderSessions } from '../src/reader-session.js';
import { defaultOnlineSource } from '../src/online-engine-catalog.js';
import { UI_LANGUAGES, createI18n } from '../src/i18n.js';
import { api, makeDictionary } from './fixtures.mjs';
import { formatFS } from './format-fixtures.mjs';

const descendants = node => [node, ...(node.children || []).flatMap(descendants)];

function matchesSimple(node, simple) {
  let rest = simple.trim();
  if (!rest) return false;
  const tagMatch = rest.match(/^[a-z0-9-]+/i);
  if (tagMatch) {
    if (String(node.tagName || '').toLowerCase() !== tagMatch[0].toLowerCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  while (rest.length) {
    if (rest.startsWith('.')) {
      const clsMatch = rest.match(/^\.([a-z0-9_-]+)/i);
      if (!clsMatch) return false;
      const classes = String(node.className || '').split(/\s+/).filter(Boolean);
      if (!classes.includes(clsMatch[1])) return false;
      rest = rest.slice(clsMatch[0].length);
    } else if (rest.startsWith('[')) {
      const attrMatch = rest.match(/^\[([^\]=]+)(?:="([^"]*)")?\]/);
      if (!attrMatch) return false;
      const [, attr, expected] = attrMatch;
      const value = node.getAttribute(attr);
      if (value === null) return false;
      if (expected !== undefined && value !== expected) return false;
      rest = rest.slice(attrMatch[0].length);
    } else {
      return false;
    }
  }
  return true;
}

function matchesSelector(node, selector) {
  return selector.split(',').some(part => {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length || !matchesSimple(node, tokens.at(-1))) return false;
    let current = node.parentNode;
    for (let i = tokens.length - 2; i >= 0; i--) {
      while (current && !matchesSimple(current, tokens[i])) current = current.parentNode;
      if (!current) return false;
      current = current.parentNode;
    }
    return true;
  });
}

class DomNode extends EventTarget {
  children = [];
  dataset = {};
  attributes = {};
  style = {};
  parentNode = null;
  isConnected = true;
  hidden = false;
  open = false;
  disabled = false;
  checked = false;
  value = '';
  focused = 0;
  scrollCalls = [];
  #text = '';

  constructor(doc, tag) {
    super();
    this.ownerDocument = doc;
    this.tagName = tag;
    this.classList = {
      add: (...names) => {
        const set = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
        for (const name of names) set.add(name);
        this.className = [...set].join(' ');
      },
      contains: name => String(this.className || '').split(/\s+/).includes(name),
    };
  }

  get firstChild() { return this.children[0] || null; }
  get parentElement() { return this.parentNode; }

  _detach(node) {
    if (node.parentNode) {
      const idx = node.parentNode.children.indexOf(node);
      if (idx >= 0) node.parentNode.children.splice(idx, 1);
    }
    node.parentNode = this;
  }

  append(...nodes) {
    for (const node of nodes) {
      this._detach(node);
      this.children.push(node);
    }
  }
  appendChild(node) { this.append(node); return node; }
  prepend(...nodes) {
    for (const node of [...nodes].reverse()) {
      this._detach(node);
      this.children.unshift(node);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.#text = '';
    this.append(...nodes);
  }
  insertBefore(node, next) {
    this._detach(node);
    const idx = next ? this.children.indexOf(next) : -1;
    if (idx < 0) this.children.push(node);
    else this.children.splice(idx, 0, node);
  }
  remove() {
    if (this.parentNode) {
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    this.isConnected = false;
  }
  get textContent() { return this.#text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.#text = String(value); }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[key] = String(value);
    }
  }
  getAttribute(name) {
    if (Object.hasOwn(this.attributes, name)) return this.attributes[name];
    if (name === 'type' && typeof this.type === 'string') return this.type;
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      if (Object.hasOwn(this.dataset, key)) return String(this.dataset[key]);
    }
    return null;
  }
  removeAttribute(name) {
    delete this.attributes[name];
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      delete this.dataset[key];
    }
  }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) {
      if (matchesSelector(node, selector)) return node;
    }
    return null;
  }
  attachShadow() { return this.shadowRoot = new DomNode(this.ownerDocument, '#shadow'); }
  querySelector(selector) { return descendants(this).slice(1).find(node => matchesSelector(node, selector)) || null; }
  querySelectorAll(selector) { return descendants(this).slice(1).filter(node => matchesSelector(node, selector)); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 540, height: 420 }; }
  scrollIntoView(options) { this.scrollCalls.push(options); }
  focus() { this.focused++; this.ownerDocument.activeElement = this; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}

function makeDoc() {
  const win = Object.assign(new EventTarget(), {
    innerWidth: 1000, innerHeight: 800, PDFViewerApplication: {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} }, Blob,
  });
  const doc = Object.assign(new EventTarget(), { defaultView: win, activeElement: null });
  doc.createElementNS = (_, tag) => {
    const el = new DomNode(doc, tag);
    el.style.setProperty = (k, v) => { el.style[k] = v; };
    return el;
  };
  doc.createDocumentFragment = () => new DomNode(doc, '#fragment');
  doc.createTextNode = text => Object.assign(new DomNode(doc, '#text'), { textContent: text });
  doc.body = new DomNode(doc, 'body');
  doc.head = new DomNode(doc, 'head');
  doc.documentElement = new DomNode(doc, 'html');
  doc.getElementById = id => descendants(doc.body).find(node => node.id === id || node.getAttribute('id') === id) || null;
  win.document = doc;
  return { doc, win };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

function mountTestPreferences({ store = new Map(), secrets = new Map(), rows = [], i18n, hostLocale } = {}) {
  const { doc } = makeDoc();
  const host = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  host.setAttribute('id', 'local-mdx-enhancements');
  doc.body.append(host);
  const reads = [], writes = [], secretReads = [], secretWrites = [];
  let records = rows.slice();
  const refresh = mountEnhancements({ document: doc }, {
    get: key => { reads.push(key); return store.get(key); },
    set: (key, value) => { writes.push([key, value]); store.set(key, value); },
    getSecret: key => { secretReads.push(key); return secrets.get(key); },
    setSecret: (key, value) => { secretWrites.push([key, value]); secrets.set(key, value); },
    vocabulary: { list: () => records, remove: id => { records = records.filter(row => row.id !== id); } },
    dictionaries: () => [],
    folders: () => [],
    sources: () => [defaultOnlineSource('google'), defaultOnlineSource('ai')],
    onSources: () => {},
    i18n,
    hostLocale,
  });
  return { doc, host, refresh, store, secrets, reads, writes, secretReads, secretWrites };
}

test('Task 6.4: preferences panel adds uiLanguage select in appearance section synced with store', () => {
  const store = new Map();
  const { host, writes, refresh } = mountTestPreferences({ store });

  const appearanceSection = host.querySelectorAll('.settings-section')
    .find(section => section.querySelector('h3')?.textContent === '阅读外观与发音');
  assert.ok(appearanceSection, 'appearance section must exist');

  const langSelect = appearanceSection.querySelector('select[data-setting="uiLanguage"]');
  assert.ok(langSelect, 'uiLanguage select must live inside 阅读外观与发音');
  assert.match(langSelect.closest('label').textContent, /界面语言/);
  assert.deepEqual(
    langSelect.querySelectorAll('option').map(o => [o.value, o.textContent]),
    [
      ['auto', '跟随 Zotero（默认）'],
      ['zh-CN', '简体中文'],
      ['en-US', 'English'],
    ],
  );
  assert.deepEqual(langSelect.querySelectorAll('option').map(o => o.value), [...UI_LANGUAGES]);
  assert.equal(langSelect.value, 'auto');

  langSelect.value = 'en-US';
  langSelect.dispatchEvent(new Event('change'));
  assert.deepEqual(writes, [['uiLanguage', 'en-US']]);

  store.set('uiLanguage', 'zh-CN');
  refresh();
  assert.equal(langSelect.value, 'zh-CN');
});

test('Task 6.4: AI configuration validates endpoint/model, fills local Ollama preset, and strictly isolates API key secrets', async () => {
  const store = new Map();
  const secrets = new Map();
  const { host, reads, writes, secretReads, secretWrites, refresh } = mountTestPreferences({ store, secrets });

  const aiSection = host.querySelectorAll('.settings-section')
    .find(section => section.querySelector('h3')?.textContent === 'AI 语境释义（BYOK / Ollama）');
  assert.ok(aiSection, 'AI configuration section must exist');

  const endpointInput = aiSection.querySelector('input[data-setting="aiEndpoint"]');
  const modelInput = aiSection.querySelector('input[data-setting="aiModel"]');
  const ollamaBtn = aiSection.querySelectorAll('button').find(btn => btn.textContent === '填入本地 Ollama');
  const keyInput = aiSection.querySelector('input[type="password"][data-ai-api-key]');
  const saveKeyBtn = aiSection.querySelectorAll('button').find(btn => btn.textContent === '保存密钥');
  const clearKeyBtn = aiSection.querySelectorAll('button').find(btn => btn.textContent === '清除密钥');
  const status = host.querySelector('[role="status"]');

  assert.ok(endpointInput, 'aiEndpoint input must exist');
  assert.equal(endpointInput.placeholder, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.ok(modelInput, 'aiModel input must exist');
  assert.match(modelInput.placeholder, /qwen|gpt|deepseek/i);
  assert.ok(ollamaBtn, 'Ollama quick preset button must exist');
  assert.ok(keyInput, 'password input[type="password"][data-ai-api-key] must exist');
  assert.equal(keyInput.getAttribute('data-setting'), null, 'API key input must never register as an ordinary data-setting');
  assert.ok(saveKeyBtn, '保存密钥 button must exist');
  assert.ok(clearKeyBtn, '清除密钥 button must exist');
  assert.match(aiSection.textContent, /仅保存在本机.*绝不写入设置备份/);
  assert.ok(secretReads.includes('aiApiKey'), 'initial mount inspects saved state via getSecret');

  // Invalid non-loopback HTTP endpoint shows friendly error and does NOT write
  endpointInput.value = 'http://example.com/v1/chat/completions';
  endpointInput.dispatchEvent(new Event('change'));
  assert.equal(writes.some(([key]) => key === 'aiEndpoint'), false, 'invalid endpoint must not be written');
  assert.equal(endpointInput.getAttribute('aria-invalid'), 'true');
  assert.equal(status.className, 'settings-danger');
  assert.match(status.textContent, /https:\/\/|本机|无效/);

  // Valid HTTPS endpoint writes and clears error state
  endpointInput.value = ' https://api.openai.com/v1/chat/completions ';
  endpointInput.dispatchEvent(new Event('change'));
  assert.deepEqual(writes.at(-1), ['aiEndpoint', 'https://api.openai.com/v1/chat/completions']);
  assert.equal(endpointInput.getAttribute('aria-invalid'), null);
  assert.notEqual(status.className, 'settings-danger');

  // Local Ollama preset writes default local URL and focuses model input
  const focusBefore = modelInput.focused;
  ollamaBtn.click();
  await settle();
  assert.equal(endpointInput.value, 'http://127.0.0.1:11434/v1/chat/completions');
  assert.deepEqual(writes.at(-1), ['aiEndpoint', 'http://127.0.0.1:11434/v1/chat/completions']);
  assert.equal(modelInput.focused, focusBefore + 1, 'Ollama preset must focus model input');

  // Model name rejects control chars and saves trimmed valid value
  modelInput.value = 'bad\x00model';
  modelInput.dispatchEvent(new Event('change'));
  assert.equal(writes.some(([key]) => key === 'aiModel'), false);
  assert.equal(modelInput.getAttribute('aria-invalid'), 'true');

  modelInput.value = ' qwen2.5:7b ';
  modelInput.dispatchEvent(new Event('change'));
  assert.deepEqual(writes.at(-1), ['aiModel', 'qwen2.5:7b']);
  assert.equal(modelInput.getAttribute('aria-invalid'), null);

  // API key save goes ONLY through setSecret, never set(), and never leaks secret into DOM/status
  const secret = 'sk-test-secret-12345';
  keyInput.value = ' ' + secret + ' ';
  saveKeyBtn.click();
  await settle();
  assert.deepEqual(secretWrites, [['aiApiKey', secret]]);
  assert.equal(keyInput.value, '', 'password box clears after saving so secret does not linger in DOM');
  assert.doesNotMatch(status.textContent, /sk-test-secret-12345/);
  assert.doesNotMatch(aiSection.textContent, /sk-test-secret-12345/);

  // Refresh updates state indicator without leaking raw secret into input.value
  refresh();
  assert.equal(keyInput.value, '');

  // Clear API key calls setSecret('aiApiKey', '') and never touches ordinary set()
  clearKeyBtn.click();
  await settle();
  assert.deepEqual(secretWrites.at(-1), ['aiApiKey', '']);
  assert.equal(reads.includes('aiApiKey'), false, 'ordinary get() must never be called with aiApiKey');
  assert.equal(writes.some(([key]) => key === 'aiApiKey'), false, 'ordinary set() must never be called with aiApiKey');

  // Preferences CSS covers text/url/password inputs
  assert.match(preferencesCSS, /input\[type="password"\]/);
  assert.match(preferencesCSS, /input\[type="url"\]/);
  assert.match(preferencesCSS, /input\[type="text"\]/);
});

test('Task 6.4: createCard, queryControls and querySourceStatus preserve zh-CN defaults and switch cleanly to en-US', () => {
  const { doc } = makeDoc();

  // Default (omitted i18n) matches existing zh-CN strings 100%
  const zhCard = createCard(doc, 10, 10, 'research', () => {});
  queryControls(doc, zhCard, {
    query: { text: 'research', translationText: 'research', candidates: ['research'] },
    history: { canBack: true, canForward: true },
    onQuery() {}, onHistory() {}, onPin() {}, onCollect() {}, onNote() {}, onBrowse() {},
  });
  const zhRoot = zhCard.host.shadowRoot;
  assert.equal(zhRoot.querySelector('header h2').textContent, '词译桥');
  assert.equal(zhRoot.querySelector('.card').getAttribute('aria-label'), '词译桥：research');
  assert.equal(zhCard.closeButton.getAttribute('aria-label'), '关闭释义');
  assert.equal(zhCard.closeButton.getAttribute('title'), '关闭');
  assert.equal(zhCard.queryInput.placeholder, '输入单词、词组或短句');
  assert.equal(zhCard.queryInput.getAttribute('aria-label'), '查询单词、词组或短句');
  assert.equal(zhRoot.querySelector('.query-submit').textContent, '查询');
  assert.equal(zhRoot.querySelector('.browse-action').textContent, '浏览词目');
  assert.equal(zhCard.collectButton.textContent, '收藏');
  assert.equal(zhCard.noteButton.textContent, '写入笔记');
  assert.equal(zhCard.audioButton.textContent, '发音');
  assert.equal(zhCard.replayButton.textContent, '重播');
  assert.equal(querySourceStatus({ status: 'ready' }), '已完成');

  // Explicit en-US switches all header, input, action, diagnostics and source-status strings
  const en = createI18n('en-US');
  const enCard = createCard(doc, 10, 10, 'research', () => {}, { i18n: en });
  queryControls(doc, enCard, {
    query: { text: 'research', translationText: 'research', candidates: ['research'] },
    history: { canBack: true, canForward: true },
    onQuery() {}, onHistory() {}, onPin() {}, onCollect() {}, onNote() {}, onBrowse() {},
    i18n: en,
  });
  const enRoot = enCard.host.shadowRoot;
  assert.equal(enRoot.querySelector('header h2').textContent, 'LexiBridge');
  assert.equal(enRoot.querySelector('.card').getAttribute('aria-label'), 'LexiBridge: research');
  assert.equal(enCard.closeButton.getAttribute('aria-label'), 'Close definition');
  assert.equal(enCard.closeButton.getAttribute('title'), 'Close');
  assert.equal(enCard.selector.getAttribute('aria-label'), 'Select query source');
  assert.equal(enRoot.querySelector('.dictionary-label').textContent, 'Sources');
  assert.equal(enCard.sourcePills.getAttribute('aria-label'), 'Jump to a source');
  assert.equal(enCard.body.textContent, 'Searching sources…');

  const headerButtons = enRoot.querySelector('header').querySelectorAll('button');
  assert.ok(headerButtons.find(btn => btn.getAttribute('aria-label') === 'Back' && btn.textContent === '←'));
  assert.ok(headerButtons.find(btn => btn.getAttribute('aria-label') === 'Forward' && btn.textContent === '→'));
  const pin = headerButtons.find(btn => btn.className === 'header-pin');
  assert.equal(pin.textContent, 'Pin');
  assert.equal(pin.getAttribute('title'), 'Pin popup');
  pin.click();
  assert.equal(pin.textContent, 'Unpin');
  assert.equal(pin.getAttribute('title'), 'Unpin popup');

  assert.equal(enCard.queryInput.placeholder, 'Enter a word, phrase, or short sentence');
  assert.equal(enCard.queryInput.getAttribute('aria-label'), 'Look up a word, phrase, or short sentence');
  assert.equal(enRoot.querySelector('.query-submit').textContent, 'Look up');
  assert.equal(enRoot.querySelector('.browse-action').textContent, 'Browse entries');
  assert.equal(enCard.collectButton.textContent, 'Save word');
  assert.equal(enCard.noteButton.textContent, 'Add to note');
  assert.equal(enCard.audioButton.textContent, 'Pronounce');
  assert.equal(enCard.replayButton.textContent, 'Replay');

  enCard.setDiagnostics([{ name: 'Alpha', group: { status: 'empty' }, text: '' }]);
  assert.equal(enRoot.querySelector('.query-diagnostics summary').textContent, 'Query and resource diagnostics (1 sources failed)');
  assert.match(enRoot.querySelector('.query-diagnostics pre').textContent, /No results found\./);

  assert.equal(querySourceStatus({ status: 'queued' }, 1000, en), 'Waiting to search…');
  assert.equal(querySourceStatus({ status: 'running' }, 1000, en), 'Searching…');
  assert.equal(querySourceStatus({ status: 'ready' }, 1000, en), 'Complete');
  assert.equal(querySourceStatus({ status: 'empty' }, 1000, en), 'No results');
  assert.equal(querySourceStatus({ status: 'error' }, 1000, en), 'Query failed');
  assert.equal(querySourceStatus({ status: 'cancelled' }, 1000, en), 'Cancelled');
  assert.equal(querySourceStatus({ status: 'cooldown', retryAt: 43000 }, 1000, en), 'Cooling down · retry manually in 42 s');
  assert.equal(querySourceStatus({ status: 'cooldown', retryAt: 1000 }, 1000, en), 'Cooldown ended. You can retry manually. Service recovery is unconfirmed.');
});

test('Task 6.4: popup controller and reader toolbar switch between en-US and zh-CN via uiLanguage', async t => {
  const { doc, win } = makeDoc();
  const reader = { type: 'pdf', _internalReader: { _primaryView: { _iframeWindow: win } } };
  const prefs = new Map([
    ['localMDXClick.displayMode', 'text'],
    ['localMDXClick.queryMode', 'fallback'],
    ['localMDXClick.uiLanguage', 'en-US'],
  ]);
  const copied = [];
  const env = {
    Zotero: {
      Prefs: { get: key => prefs.get(key), set: (key, value) => prefs.set(key, value) },
      HTTP: {
        request: async () => ({ status: 200, responseText: JSON.stringify([[['研究']], null, 'en']) }),
      },
      Reader: { _readers: [reader], unregisterEventListener() {} },
      Utilities: { Internal: { copyTextToClipboard: text => copied.push(text) } },
      logError: error => { throw error; },
    },
    IOUtils: formatFS({
      '/dict/A.mdx': makeDictionary([['other', '<p>A</p>']]),
      '/dict/B.mdx': makeDictionary([['research', '<p>B hit</p>']]),
    }),
    Cu: { unwaiveXrays: v => v },
    clearInterval() {},
  };
  const app = api.createApp(env, 'phase6-ui-i18n-test');
  t.after(() => app.stop());
  await app.scanFolder('/dict');

  // Fallback query in en-US
  await app.queryReader(reader, 'research');
  const enRoot = doc.body.children.at(-1).shadowRoot;
  assert.equal(enRoot.querySelector('header h2').textContent, 'LexiBridge');
  assert.equal(enRoot.querySelector('.fallback-skipped summary').textContent, 'Skipped 1 sources with no results');
  assert.equal(enRoot.querySelector('.query-source[data-source-id="local:/dict/B.mdx"] .source-status').textContent, 'Complete');
  assert.equal(enRoot.querySelector('.source').textContent, 'Sources 2/2 · 1 results');

  // Online source copy button in en-US
  const onlineSources = app.getSources().map(source => ({ ...source, enabled: source.id === 'online:google' }));
  prefs.set('localMDXClick.sources', JSON.stringify(onlineSources));
  prefs.set('localMDXClick.queryMode', 'single');
  await app.selectSource('online:google');
  await app.queryReader(reader, 'research');
  const onlineRoot = doc.body.children.at(-1).shadowRoot;
  const copyBtn = onlineRoot.querySelectorAll('.query-source button').find(btn => btn.className !== 'source-retry');
  assert.equal(copyBtn.textContent, 'Copy');
  copyBtn.click();
  assert.deepEqual(copied, ['研究']);
  assert.equal(onlineRoot.querySelector('.source-footer').textContent, 'Translation copied');

  // Switch back to zh-CN
  prefs.set('localMDXClick.uiLanguage', 'zh-CN');
  await app.queryReader(reader, 'research');
  const zhRoot = doc.body.children.at(-1).shadowRoot;
  assert.equal(zhRoot.querySelector('header h2').textContent, '词译桥');
  assert.equal(zhRoot.querySelector('.query-source .source-status').textContent, '已完成');
  assert.equal(zhRoot.querySelectorAll('.query-source button').find(btn => btn.className !== 'source-retry').textContent, '复制');

  // Reader toolbar bilingual switching
  let currentLocale = 'en-US';
  const toolbarNodes = [];
  const toolbarDoc = makeDoc().doc;
  const sessions = createReaderSessions({
    Zotero: { Reader: { _readers: [] }, Prefs: { get: key => key === 'localMDXClick.uiLanguage' ? currentLocale : undefined } },
    Cu: { unwaiveXrays: v => v },
    isStopped: () => false,
    enabled: () => true,
    clickEnabled: () => true,
    selectionEnabled: () => true,
    integratedMenu: () => true,
    getSources: () => [defaultOnlineSource('google')].map(s => ({ ...s, enabled: true })),
    fillSelect() {},
    chooseDictionary: async () => {},
    setEnabled() {},
    selectSource: async () => true,
    createPopup: () => ({ show: async () => {}, close() {}, currentCard: () => null, cancelQuery() {} }),
    log: error => { throw error; },
  });
  sessions.toolbar({ reader: { type: 'pdf' }, doc: toolbarDoc, append: (...nodes) => toolbarNodes.push(...nodes) });
  const [toggleBtn, sourceSelect, queryBtn] = toolbarNodes;
  assert.equal(toggleBtn.textContent, 'LexiBridge ✓');
  assert.equal(toggleBtn.title, 'Click to toggle lookup. Right-click to add a local dictionary folder.');
  assert.equal(sourceSelect.getAttribute('aria-label'), 'Select query source');
  assert.equal(queryBtn.textContent, 'Look up');
  assert.equal(queryBtn.title, 'Type a query or look up selected text (Ctrl/⌘+Alt+D)');

  currentLocale = 'zh-CN';
  sessions.refreshToolbar();
  assert.equal(toggleBtn.textContent, '词译桥 ✓');
  assert.equal(toggleBtn.title, '单击切换查询总开关；右键添加本地词典目录');
  assert.equal(sourceSelect.getAttribute('aria-label'), '选择查询来源');
  assert.equal(queryBtn.textContent, '查询');
  assert.equal(queryBtn.title, '手动输入或查询选中文字（Ctrl/⌘+Alt+D）');
  sessions.clear();
});

test('Task 6.4: preferences panel live-switches all enhanced sections between zh-CN and en-US', () => {
  const store = new Map([['uiLanguage', 'zh-CN']]);
  const { host, refresh } = mountTestPreferences({
    store,
    rows: [{ id: 'v1', word: 'research', headwords: ['research'], dictionaries: ['Dict'], definition: 'study', context: { title: 'Paper A', pageIndex: 0, sentence: '' } }],
  });

  const headings = () => host.querySelectorAll('h3').map(node => node.textContent);
  assert.ok(headings().includes('阅读外观与发音'));
  assert.ok(headings().includes('AI 语境释义（BYOK / Ollama）'));
  assert.ok(headings().includes('生词记录'));

  // Live switch via uiLanguage select to en-US
  const langSelect = host.querySelector('select[data-setting="uiLanguage"]');
  langSelect.value = 'en-US';
  langSelect.dispatchEvent(new Event('change'));

  assert.ok(headings().includes('Reading appearance and pronunciation'));
  assert.ok(headings().includes('Lookup and translation'));
  assert.ok(headings().includes('AI contextual definitions (BYOK / Ollama)'));
  assert.ok(headings().includes('Query sources and order'));
  assert.ok(headings().includes('Saved vocabulary'));
  assert.match(langSelect.closest('label').textContent, /Interface language/);
  assert.equal(host.querySelector('[data-ai-preset="ollama"]').textContent, 'Use local Ollama');
  assert.equal(host.querySelector('[data-ai-save-key]').textContent, 'Save API key');
  assert.equal(host.querySelector('[data-ai-clear-key]').textContent, 'Clear API key');
  assert.match(host.textContent, /excluded from settings backups/i);
  assert.equal(host.querySelector('input[data-vocab-search]').placeholder, 'Search words, definitions, or titles…');
  assert.equal(host.querySelector('select[data-vocab-paper] option').textContent, 'All publications');

  // Invalid AI endpoint in en-US reports English status
  const endpointInput = host.querySelector('input[data-setting="aiEndpoint"]');
  endpointInput.value = 'http://insecure.example.com/v1';
  endpointInput.dispatchEvent(new Event('change'));
  assert.match(host.querySelector('[role="status"]').textContent, /Invalid AI endpoint/i);

  // Switch back to zh-CN
  store.set('uiLanguage', 'zh-CN');
  refresh();
  assert.ok(headings().includes('阅读外观与发音'));
  assert.ok(headings().includes('AI 语境释义（BYOK / Ollama）'));
  assert.equal(host.querySelector('[data-ai-preset="ollama"]').textContent, '填入本地 Ollama');
  assert.equal(host.querySelector('input[data-vocab-search]').placeholder, '搜索单词、释义或文献…');
  assert.equal(host.querySelector('select[data-vocab-paper] option').textContent, '全部文献');

  // Explicit i18n option works even when uiLanguage pref is unset
  const enMounted = mountTestPreferences({ i18n: createI18n('en-US') });
  assert.ok(enMounted.host.querySelectorAll('h3').map(n => n.textContent).includes('AI contextual definitions (BYOK / Ollama)'));
});

test('Task 6.4: interface-preview wires AI config, secret isolation, live uiLanguage switching, and bundles with zero speex/wasm', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const previewSource = await readFile(path.join(root, 'examples/interface-preview.js'), 'utf8');
  assert.match(previewSource, /uiLanguage/);
  assert.match(previewSource, /aiEndpoint/);
  assert.match(previewSource, /aiModel/);
  assert.match(previewSource, /getSecret/);
  assert.match(previewSource, /setSecret/);
  assert.match(previewSource, /createI18n/);
  assert.match(previewSource, /127\.0\.0\.1:11434/);

  const result = await build({
    entryPoints: [path.join(root, 'examples/interface-preview.js')],
    write: false,
    bundle: true,
    metafile: true,
    format: 'iife',
    target: ['firefox140'],
  });
  const inputs = Object.keys(result.metafile.inputs);
  assert.equal(
    inputs.some(file => /speex/i.test(file) || file.endsWith('.wasm')),
    false,
    'interface-preview must never transitively import speex.js or .wasm',
  );
  const bundle = result.outputFiles[0].text;
  assert.ok(bundle.includes('data-ai-api-key'));
  assert.ok(bundle.includes('data-ai-preset'));
  assert.ok(bundle.includes('uiLanguage'));
  assert.ok(bundle.includes('Use local Ollama'));

  // Browser-safe UI modules we touched must remain free of Zotero/Gecko host APIs
  for (const rel of ['src/render.js', 'src/query-controls.js', 'src/preferences-panel.js', 'src/preferences-appearance.js']) {
    const source = await readFile(path.join(root, rel), 'utf8');
    assert.doesNotMatch(source, /\b(?:Zotero|IOUtils|ChromeUtils|Services|Cu)\s*(?:\?\.|\.)/, `${rel} must remain browser-safe`);
  }
});

test('Phase 7 mounted settings and toolbars follow host locale and refresh on a UI language preference change', async t => {
  const { doc, win } = makeDoc();
  for (const [id, tag] of [
    ['enhancements', 'div'], ['path', 'p'], ['folder', 'p'], ['select', 'select'], ['status', 'p'],
    ['enabled', 'input'], ['selection-enabled', 'input'], ['selection-menu', 'select'], ['mode', 'select'],
    ['resource-folder', 'p'], ['extra-mdd', 'p'], ['resource-status', 'p'],
    ...['choose', 'choose-file', 'refresh', 'choose-resource-folder', 'choose-mdd', 'reset-resources'].map(id => [id, 'button']),
  ]) {
    const node = doc.createElementNS('', tag);
    node.id = 'local-mdx-' + id;
    doc.body.append(node);
  }
  const values = new Map([
    ['localMDXClick.uiLanguage', 'auto'],
    ['localMDXClick.sources', JSON.stringify([{ ...defaultOnlineSource('google'), enabled: true }])],
    ['localMDXClick.aiEndpoint', 'https://first.example.test/v1/chat/completions'],
  ]);
  const observers = new Map();
  const Prefs = {
    get: key => values.get(key),
    set(key, value) {
      if (values.get(key) === value) return;
      values.set(key, value);
      observers.get(key)?.();
    },
    registerObserver(key, callback) { observers.set(key, callback); return key; },
    unregisterObserver: key => observers.delete(key),
  };
  let toolbar;
  const env = {
    Zotero: {
      locale: 'en-US', Prefs, PreferencePanes: { async register() {} },
      Reader: {
        _readers: [],
        registerEventListener(_event, listener) { toolbar = listener; },
        unregisterEventListener() {},
      },
      logError: error => { throw error; },
    },
    IOUtils: formatFS({ '/dict/A.mdx': makeDictionary([['research', '<p>A hit</p>']]) }),
    setInterval() {}, clearInterval() {},
  };
  const app = api.createApp(env, 'phase7-locale');
  t.after(() => app.stop());
  await app.start();
  await app.scanFolder('/dict');
  app.mountPreferences(win);

  const controls = [];
  toolbar({ reader: { type: 'pdf' }, doc, append: (...nodes) => controls.push(...nodes) });
  const [toggle, source, query] = controls;
  const host = doc.getElementById('local-mdx-enhancements');
  const settingsSource = doc.getElementById('local-mdx-select');
  const labels = select => select.children.map(option => option.textContent);
  assert.equal(toggle.textContent, 'LexiBridge ✓');
  assert.equal(query.textContent, 'Look up');
  assert.match(host.textContent, /Reading appearance and pronunciation/);
  assert.ok(labels(source).some(label => label.endsWith(' · Experimental')));
  assert.ok(labels(source).some(label => label.endsWith(' · Local')));
  assert.deepEqual(labels(settingsSource), labels(source));

  Prefs.set('localMDXClick.uiLanguage', 'zh-CN');
  assert.equal(toggle.textContent, '词译桥 ✓');
  assert.equal(query.textContent, '查询');
  assert.match(host.textContent, /阅读外观与发音/);
  assert.ok(labels(source).some(label => label.endsWith(' · 实验性翻译')));
  assert.ok(labels(source).some(label => label.endsWith(' · 本地')));
  assert.deepEqual(labels(settingsSource), labels(source));

  const keyStatus = host.querySelector('[data-ai-key-status]');
  const key = host.querySelector('[data-ai-api-key]');
  const save = () => { key.value = 'locally-stored-key'; host.querySelector('[data-ai-save-key]').click(); return settle(); };
  const endpoint = host.querySelector('input[data-setting="aiEndpoint"]');
  assert.match(keyStatus.textContent, /未保存/);
  await save();
  assert.match(keyStatus.textContent, /已在本机保存/);
  endpoint.value = 'https://second.example.test/v1/chat/completions';
  endpoint.dispatchEvent(new Event('change'));
  assert.equal(keyStatus.textContent, '当前状态：接口地址已变更，当前接口不会发送旧密钥，请重新保存或清除。');
  Prefs.set('localMDXClick.uiLanguage', 'en-US');
  assert.equal(keyStatus.textContent, 'Status: Endpoint changed. The saved key will not be sent until you re-save or clear it.');
  await save();
  assert.match(keyStatus.textContent, /saved locally/);
  host.querySelector('[data-ai-preset="ollama"]').click();
  assert.match(keyStatus.textContent, /Endpoint changed/);
  host.querySelector('[data-ai-clear-key]').click();
  await settle();
  assert.match(keyStatus.textContent, /Not saved/);

  Prefs.set('localMDXClick.sources', JSON.stringify(app.getSources().map(item => ({ ...item, enabled: false }))));
  Prefs.set('localMDXClick.uiLanguage', 'zh-CN');
  assert.deepEqual(labels(source), ['请先启用查询来源']);
  Prefs.set('localMDXClick.uiLanguage', 'auto');
  assert.deepEqual(labels(source), ['Enable a query source first']);
});

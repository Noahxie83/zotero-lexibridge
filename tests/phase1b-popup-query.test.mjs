/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPopupController } from '../src/popup-controller.js';
import { querySourceStatus, shouldShowQueryDiagnostics, canRetrySource } from '../src/query-controls.js';
import * as queryControlsModule from '../src/query-controls.js';
import { createI18n } from '../src/i18n.js';
import { api, makeDictionary } from './fixtures.mjs';
import { formatFS } from './format-fixtures.mjs';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const flush = async (turns = 12) => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
};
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
  value = '';
  rectCalls = 0;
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
  attachShadow() { return this.shadowRoot = new DomNode(this.ownerDocument, '#shadow'); }
  querySelector(selector) { return descendants(this).slice(1).find(node => matchesSelector(node, selector)) || null; }
  querySelectorAll(selector) { return descendants(this).slice(1).filter(node => matchesSelector(node, selector)); }
  getBoundingClientRect() { this.rectCalls++; return { left: 0, top: 0, width: 540, height: 420 }; }
  focus() { this.ownerDocument.activeElement = this; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}

function makeDoc({ withRaf = false } = {}) {
  const rafQueue = new Map();
  const cancelledFrames = [];
  let nextFrameId = 1;
  const win = Object.assign(new EventTarget(), {
    innerWidth: 1000, innerHeight: 800, PDFViewerApplication: {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} }, Blob,
  });
  if (withRaf) {
    win.requestAnimationFrame = cb => {
      const id = nextFrameId++;
      rafQueue.set(id, cb);
      return id;
    };
    win.cancelAnimationFrame = id => {
      cancelledFrames.push(id);
      rafQueue.delete(id);
    };
  }
  const flushRaf = () => {
    const batch = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of batch) cb(Date.now());
    return batch.length;
  };
  const doc = Object.assign(new EventTarget(), { defaultView: win, activeElement: null });
  doc.createElementNS = (_, tag) => new DomNode(doc, tag);
  doc.createDocumentFragment = () => new DomNode(doc, '#fragment');
  doc.createTextNode = text => Object.assign(new DomNode(doc, '#text'), { textContent: text });
  doc.body = new DomNode(doc, 'body');
  doc.head = new DomNode(doc, 'head');
  doc.documentElement = new DomNode(doc, 'html');
  win.document = doc;
  return { doc, win, rafQueue, cancelledFrames, flushRaf };
}

function makeController({
  sources,
  selectedSource,
  getSources,
  prefs = {},
  acquire,
  translate,
  withRaf = false,
  i18n,
} = {}) {
  const { doc, win, rafQueue, cancelledFrames, flushRaf } = makeDoc({ withRaf });
  const prefMap = new Map(Object.entries({ displayMode: 'text', queryMode: 'single', wordForms: false, ...prefs }));
  let request = 0;
  const controller = createPopupController({
    Zotero: { Utilities: { Internal: { copyTextToClipboard() {} } } },
    Cu: { unwaiveXrays: v => v },
    view: {},
    win,
    internal: {},
    readerWindow: win,
    reader: { type: 'pdf' },
    staticPool: {},
    advanceRequest: () => ++request,
    getRequest: () => request,
    getSession: () => ({}),
    isStopped: () => false,
    getPref: key => prefMap.get(key),
    setPref: (key, value) => prefMap.set(key, value),
    savePopupSize() {},
    getSources: getSources || (() => sources),
    selectedSource: selectedSource || (resolved => (Array.isArray(resolved) ? resolved : sources)[0]),
    selectSource: async () => true,
    fillSelect() {},
    dictionaryPool: {
      acquire: acquire || (async path => ({
        dictionary: { lookup: async word => [{ headword: word, html: `<p>${path}</p>` }], stats: {} },
        release() {},
      })),
    },
    resourcePool: { acquire: async () => ({ close() {} }) },
    translate: translate || (async () => []),
    vocabulary: { add: row => row },
    getMode: () => 'text',
    log: error => { throw error; },
    i18n,
  });
  return { controller, doc, win, rafQueue, cancelledFrames, flushRaf };
}

test('Stage 1B: single mode with 50 enabled sources resolves getSources and selectedSource only once', async () => {
  const fiftySources = Array.from({ length: 50 }, (_, index) => ({
    id: `local:/dict/D${index}.mdx`,
    kind: 'local',
    path: `/dict/D${index}.mdx`,
    name: `Dict ${index}`,
    enabled: true,
  }));
  const target = fiftySources[37];
  const queriedPaths = [];

  // Test 1: selectedSource accepts resolvedSources
  let getSourcesCalls = 0;
  let selectedSourceCalls = 0;
  let receivedResolvedArg = null;
  const first = makeController({
    getSources: () => { getSourcesCalls++; return fiftySources; },
    selectedSource: resolved => {
      selectedSourceCalls++;
      receivedResolvedArg = resolved;
      return target;
    },
    acquire: async path => {
      queriedPaths.push(path);
      return {
        dictionary: { lookup: async word => [{ headword: word, html: '<p>hit</p>' }], stats: {} },
        release() {},
      };
    },
  });
  await first.controller.show('research', 20, 20);
  assert.equal(getSourcesCalls, 1, 'getSources must be called once per single-mode query');
  assert.equal(selectedSourceCalls, 1, 'selectedSource must be called once outside .filter()');
  assert.equal(Array.isArray(receivedResolvedArg), true, 'selectedSource should receive resolved enabled sources');
  assert.deepEqual(queriedPaths, [target.path]);

  // Test 2: legacy 0-arg selectedSource stub remains compatible and is still called only once
  let legacyGetCalls = 0;
  let legacySelectCalls = 0;
  const legacyQueried = [];
  const second = makeController({
    getSources: () => { legacyGetCalls++; return fiftySources; },
    selectedSource: () => { legacySelectCalls++; return target; },
    acquire: async path => {
      legacyQueried.push(path);
      return {
        dictionary: { lookup: async word => [{ headword: word, html: '<p>hit</p>' }], stats: {} },
        release() {},
      };
    },
  });
  await second.controller.show('research', 20, 20);
  assert.equal(legacyGetCalls, 1);
  assert.equal(legacySelectCalls, 1);
  assert.deepEqual(legacyQueried, [target.path]);
});

test('Stage 1B: createApp single mode with 50 dictionaries resolves sources in O(1) and preserves selection priority', async t => {
  const dictBytes = makeDictionary([['research', '<p>definition</p>']]);
  const files = Object.fromEntries(
    Array.from({ length: 50 }, (_, index) => [`/dict/Dict${String(index).padStart(2, '0')}.mdx`, dictBytes]),
  );
  const { doc, win } = makeDoc();
  const reader = { type: 'pdf', _internalReader: { _primaryView: { _iframeWindow: win } } };
  const prefs = new Map([
    ['localMDXClick.displayMode', 'text'],
    ['localMDXClick.queryMode', 'single'],
    ['localMDXClick.wordForms', false],
  ]);
  let sourcePrefReads = 0;
  const env = {
    Zotero: {
      Prefs: {
        get: key => {
          if (key === 'localMDXClick.sources') sourcePrefReads++;
          return prefs.get(key);
        },
        set: (key, value) => prefs.set(key, value),
      },
      Reader: { _readers: [reader], unregisterEventListener() {} },
      Utilities: { Internal: { copyTextToClipboard() {} } },
      logError: error => { throw error; },
    },
    IOUtils: formatFS(files),
    Cu: { unwaiveXrays: v => v },
    clearInterval() {},
  };
  const app = api.createApp(env, 'stage1b-50-sources');
  t.after(() => app.stop());
  await app.scanFolder('/dict');

  // Force fallback to first enabled source (worst case: previously triggered 3x getSources() per selectedSource() x 50 items = 150+)
  prefs.delete('localMDXClick.selectedSource');
  prefs.set('localMDXClick.path', '/dict/NonExistent.mdx');
  sourcePrefReads = 0;
  await app.queryReader(reader, 'research');
  assert.ok(sourcePrefReads <= 2, `Expected O(1) source resolutions in single mode, got ${sourcePrefReads}`);
  const firstRoot = doc.body.children.at(-1).shadowRoot;
  assert.equal(firstRoot.querySelector('.query-source').dataset.sourceId, 'local:/dict/Dict00.mdx');

  // Priority 2: path preference matches an enabled local dictionary when selectedSource pref is unset
  prefs.set('localMDXClick.path', '/dict/Dict25.mdx');
  sourcePrefReads = 0;
  await app.queryReader(reader, 'research');
  assert.ok(sourcePrefReads <= 2, `Expected O(1) source resolutions for path fallback, got ${sourcePrefReads}`);
  const pathRoot = doc.body.children.at(-1).shadowRoot;
  assert.equal(pathRoot.querySelector('.query-source').dataset.sourceId, 'local:/dict/Dict25.mdx');

  // Priority 1: explicit selectedSource preference takes precedence over path
  prefs.set('localMDXClick.selectedSource', 'local:/dict/Dict49.mdx');
  sourcePrefReads = 0;
  await app.queryReader(reader, 'research');
  assert.ok(sourcePrefReads <= 2, `Expected O(1) source resolutions for selectedSource, got ${sourcePrefReads}`);
  const explicitRoot = doc.body.children.at(-1).shadowRoot;
  assert.equal(explicitRoot.querySelector('.query-source').dataset.sourceId, 'local:/dict/Dict49.mdx');
});

test('Stage 1B: completed counter excludes queued/running/skipped/cancelled, tracks terminal states, and updates on manual retry', async () => {
  assert.equal(typeof queryControlsModule.isCompletedSourceStatus, 'function', 'isCompletedSourceStatus must be exported');
  for (const status of ['ready', 'empty', 'error', 'cooldown']) {
    assert.equal(queryControlsModule.isCompletedSourceStatus(status), true, `${status} must count as completed`);
  }
  for (const status of ['idle', 'queued', 'running', 'skipped', 'cancelled']) {
    assert.equal(queryControlsModule.isCompletedSourceStatus(status), false, `${status} must not count as completed`);
  }
  assert.equal(querySourceStatus({ status: 'skipped' }), '未查询（前序来源已命中）');
  assert.equal(querySourceStatus({ status: 'skipped' }, 1000, createI18n('en-US')), 'Skipped after an earlier match');
  assert.equal(shouldShowQueryDiagnostics({ status: 'skipped' }), false);
  assert.equal(canRetrySource({ status: 'skipped' }), false);

  const sources = [
    { id: 'local:/dict/A.mdx', kind: 'local', path: '/dict/A.mdx', name: 'Dict A', enabled: true },
    { id: 'local:/dict/B.mdx', kind: 'local', path: '/dict/B.mdx', name: 'Dict B', enabled: true },
    { id: 'local:/dict/C.mdx', kind: 'local', path: '/dict/C.mdx', name: 'Dict C', enabled: true },
    { id: 'online:google', kind: 'online', engineId: 'google', name: 'Google', enabled: true },
  ];
  const gates = {
    '/dict/A.mdx': deferred(),
    '/dict/B.mdx': deferred(),
    '/dict/C.mdx': deferred(),
    google: deferred(),
  };
  let retryGate = null;
  let cAttempts = 0;
  let googleRetryGate = null;
  let googleAttempts = 0;

  const { controller } = makeController({
    sources,
    prefs: { queryMode: 'all', smartRouting: false },
    acquire: async path => {
      if (path === '/dict/C.mdx') {
        cAttempts++;
        if (cAttempts === 1) return gates[path].promise;
        return retryGate.promise;
      }
      return gates[path].promise;
    },
    translate: async () => {
      googleAttempts++;
      if (googleAttempts === 1) return gates.google.promise;
      return googleRetryGate.promise;
    },
  });

  const pending = controller.show('research', 20, 20);
  await flush();
  const card = controller.currentCard();
  assert.equal(card.footer.textContent, '来源 0/4 · 0 条结果', 'queued/running sources must report 0 completed');
  assert.equal(card.body.dataset.state, 'loading');

  // 1) A -> ready (1 result)
  gates['/dict/A.mdx'].resolve({
    dictionary: { lookup: async () => [{ headword: 'research', html: '<p>A def</p>' }], stats: {} },
    release() {},
  });
  await flush();
  assert.equal(card.footer.textContent, '来源 1/4 · 1 条结果');
  assert.equal(card.body.dataset.state, 'ready');

  // 2) B -> empty (0 results)
  gates['/dict/B.mdx'].resolve({
    dictionary: { lookup: async () => [], stats: {} },
    release() {},
  });
  await flush();
  assert.equal(card.footer.textContent, '来源 2/4 · 1 条结果');

  // 3) C -> error
  gates['/dict/C.mdx'].reject(new Error('disk error'));
  await flush();
  assert.equal(card.footer.textContent, '来源 3/4 · 1 条结果');

  // 4) D -> cooldown (already expired retryAt so retry is enabled)
  gates.google.reject(Object.assign(new Error('rate limited'), { code: 'COOLDOWN', retryAt: Date.now() - 1000 }));
  await pending;
  assert.equal(card.footer.textContent, '来源 4/4 · 1 条结果');

  // 5) Manual retry on failed source C: completed drops to 3 while in-flight, then returns to 4 with 2 results
  const root = card.host.shadowRoot;
  const cSection = root.querySelector('.query-source[data-source-id="local:/dict/C.mdx"]');
  const retryBtn = cSection.querySelector('.source-retry');
  assert.equal(retryBtn.hidden, false, 'failed source should expose retry button');
  retryGate = deferred();
  retryBtn.click();
  await flush();
  assert.equal(card.footer.textContent, '来源 3/4 · 1 条结果', 'retrying source leaves terminal state while queued/running');

  retryGate.resolve({
    dictionary: { lookup: async () => [{ headword: 'research', html: '<p>C recovered</p>' }], stats: {} },
    release() {},
  });
  await flush(30);
  assert.equal(card.footer.textContent, '来源 4/4 · 2 条结果', 'completed and result count update accurately after retry');

  // 6) Manual retry on expired cooldown source D: completed drops to 3 while in-flight, then returns to 4 with 3 results
  const dSection = root.querySelector('.query-source[data-source-id="online:google"]');
  const dRetryBtn = dSection.querySelector('.source-retry');
  assert.equal(dRetryBtn.hidden, false, 'expired cooldown source should expose retry button');
  googleRetryGate = deferred();
  dRetryBtn.click();
  await flush();
  assert.equal(card.footer.textContent, '来源 3/4 · 2 条结果', 'retrying cooldown source leaves terminal state while queued/running');

  googleRetryGate.resolve([{ text: '研究', engineId: 'google' }]);
  await flush(30);
  assert.equal(card.footer.textContent, '来源 4/4 · 3 条结果', 'completed and result count update accurately after cooldown retry');
});

test('Stage 1B: fallback mode converges unexecuted trailing sources and pills to skipped in zh-CN and en-US', async () => {
  const sources = [
    { id: 'local:/dict/A.mdx', kind: 'local', path: '/dict/A.mdx', name: 'Dict A', enabled: true },
    { id: 'local:/dict/B.mdx', kind: 'local', path: '/dict/B.mdx', name: 'Dict B', enabled: true },
    { id: 'local:/dict/C.mdx', kind: 'local', path: '/dict/C.mdx', name: 'Dict C', enabled: true },
  ];

  // zh-CN: first source hits, B and C must converge to skipped and not count as completed
  const zh = makeController({
    sources,
    prefs: { queryMode: 'fallback', uiLanguage: 'zh-CN' },
    acquire: async path => ({
      dictionary: {
        lookup: async () => path === '/dict/A.mdx' ? [{ headword: 'research', html: '<p>A hit</p>' }] : [],
        stats: {},
      },
      release() {},
    }),
  });
  await zh.controller.show('research', 20, 20);
  const zhRoot = zh.controller.currentCard().host.shadowRoot;
  assert.equal(zhRoot.querySelector('.query-source[data-source-id="local:/dict/A.mdx"] .source-status').textContent, '已完成');
  assert.equal(zhRoot.querySelector('.query-source[data-source-id="local:/dict/B.mdx"] .source-status').textContent, '未查询（前序来源已命中）');
  assert.equal(zhRoot.querySelector('.query-source[data-source-id="local:/dict/C.mdx"] .source-status').textContent, '未查询（前序来源已命中）');

  const zhPills = zhRoot.querySelectorAll('.source-pill');
  assert.equal(zhPills.length, 3);
  assert.equal(zhPills[0].dataset.status, 'ready');
  assert.equal(zhPills[1].dataset.status, 'skipped');
  assert.equal(zhPills[2].dataset.status, 'skipped');
  assert.match(zhPills[1].getAttribute('title'), /未查询（前序来源已命中）/);
  assert.match(zhPills[2].getAttribute('title'), /未查询（前序来源已命中）/);
  assert.equal(zh.controller.currentCard().footer.textContent, '来源 1/3 · 1 条结果');
  assert.equal(zhRoot.querySelector('.query-diagnostics').hidden, true);

  // en-US: A empty (collapsed), B hits, C skipped -> completed is 2/3
  const en = makeController({
    sources,
    prefs: { queryMode: 'fallback', uiLanguage: 'en-US' },
    acquire: async path => ({
      dictionary: {
        lookup: async () => path === '/dict/B.mdx' ? [{ headword: 'research', html: '<p>B hit</p>' }] : [],
        stats: {},
      },
      release() {},
    }),
  });
  await en.controller.show('research', 20, 20);
  const enRoot = en.controller.currentCard().host.shadowRoot;
  assert.equal(enRoot.querySelector('.query-source[data-source-id="local:/dict/B.mdx"] .source-status').textContent, 'Complete');
  assert.equal(enRoot.querySelector('.query-source[data-source-id="local:/dict/C.mdx"] .source-status').textContent, 'Skipped after an earlier match');
  const enPills = enRoot.querySelectorAll('.source-pill');
  assert.equal(enPills[0].dataset.status, 'empty');
  assert.equal(enPills[1].dataset.status, 'ready');
  assert.equal(enPills[2].dataset.status, 'skipped');
  assert.match(enPills[2].getAttribute('title'), /Skipped after an earlier match/);
  assert.equal(en.controller.currentCard().footer.textContent, 'Sources 2/3 · 1 results');
});

test('Stage 1B: renderUpdate batches current.position() per animation frame and cancels pending frame on close or cancel', async () => {
  const sources = Array.from({ length: 6 }, (_, index) => ({
    id: `local:/dict/S${index}.mdx`,
    kind: 'local',
    path: `/dict/S${index}.mdx`,
    name: `Source ${index}`,
    enabled: true,
  }));
  const gates = new Map(sources.map(source => [source.path, deferred()]));

  const { controller, rafQueue, cancelledFrames, flushRaf } = makeController({
    sources,
    prefs: { queryMode: 'all', smartRouting: false },
    withRaf: true,
    acquire: async path => gates.get(path).promise,
  });

  // 1) High-frequency synchronous burst (6 queued updates + 2 running updates) schedules only 1 rAF
  const pending = controller.show('research', 20, 20);
  const card = controller.currentCard();
  let positionCalls = 0;
  const originalPosition = card.position;
  card.position = (...args) => { positionCalls++; return originalPosition(...args); };

  await flush();
  assert.equal(rafQueue.size, 1, 'burst of queued/running updates must coalesce into a single animation frame');
  assert.equal(positionCalls, 0, 'position must wait for the scheduled animation frame');

  // Flush the first animation frame -> runs once
  assert.equal(flushRaf(), 1);
  assert.equal(positionCalls, 1);

  // Resolve all 6 sources in one burst -> schedules at most 1 frame
  for (const [, gate] of gates) {
    gate.resolve({
      dictionary: { lookup: async () => [{ headword: 'research', html: '<p>def</p>' }], stats: {} },
      release() {},
    });
  }
  await pending;
  assert.equal(rafQueue.size, 1, 'completion burst must coalesce into a single animation frame');
  assert.equal(positionCalls, 1, 'position must not fire synchronously before frame flush when rAF is available');
  assert.equal(flushRaf(), 1);
  assert.equal(positionCalls, 2);

  // 2) Close before rAF fires cancels frame and suppresses any delayed callback
  const gates2 = new Map(sources.map(source => [source.path, deferred()]));
  const closeRun = makeController({
    sources,
    prefs: { queryMode: 'all', smartRouting: false },
    withRaf: true,
    acquire: async path => gates2.get(path).promise,
  });
  const pendingClose = closeRun.controller.show('research', 20, 20);
  const card2 = closeRun.controller.currentCard();
  let posAfterClose = 0;
  const origPos2 = card2.position;
  card2.position = (...args) => { posAfterClose++; return origPos2(...args); };
  assert.equal(closeRun.rafQueue.size, 1);
  const [frameId2, capturedCb2] = [...closeRun.rafQueue.entries()][0];
  closeRun.controller.close();
  await pendingClose;
  assert.ok(closeRun.cancelledFrames.includes(frameId2), 'close() must cancel pending animation frame');
  assert.equal(closeRun.rafQueue.size, 0);
  capturedCb2(Date.now());
  assert.equal(posAfterClose, 0, 'position must never run after close() even if callback fires late');

  // 3) cancelQuery before rAF fires also cancels frame and suppresses delayed callback
  const gates3 = new Map(sources.map(source => [source.path, deferred()]));
  const cancelRun = makeController({
    sources,
    prefs: { queryMode: 'all', smartRouting: false },
    withRaf: true,
    acquire: async path => gates3.get(path).promise,
  });
  const pendingCancel = cancelRun.controller.show('research', 20, 20);
  const card3 = cancelRun.controller.currentCard();
  let posAfterCancel = 0;
  const origPos3 = card3.position;
  card3.position = (...args) => { posAfterCancel++; return origPos3(...args); };
  assert.equal(cancelRun.rafQueue.size, 1);
  const [frameId3, capturedCb3] = [...cancelRun.rafQueue.entries()][0];
  cancelRun.controller.cancelQuery();
  await pendingCancel;
  assert.ok(cancelRun.cancelledFrames.includes(frameId3), 'cancelQuery() must cancel pending animation frame');
  assert.equal(cancelRun.rafQueue.size, 0);
  capturedCb3(Date.now());
  assert.equal(posAfterCancel, 0, 'position must never run after cancelQuery() even if callback fires late');

  // 4) Fallback without requestAnimationFrame invokes current.position() synchronously
  const syncRun = makeController({
    sources: sources.slice(0, 2),
    prefs: { queryMode: 'all', smartRouting: false },
    withRaf: false,
    acquire: async () => ({
      dictionary: { lookup: async () => [{ headword: 'research', html: '<p>sync</p>' }], stats: {} },
      release() {},
    }),
  });
  const syncPending = syncRun.controller.show('research', 20, 20);
  const syncCard = syncRun.controller.currentCard();
  let syncPositionCalls = 0;
  const origSyncPos = syncCard.position;
  syncCard.position = (...args) => { syncPositionCalls++; return origSyncPos(...args); };
  await syncPending;
  assert.ok(syncPositionCalls >= 1, 'without requestAnimationFrame, current.position() must still run synchronously');
});

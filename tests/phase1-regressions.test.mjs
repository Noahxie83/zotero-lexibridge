import test from 'node:test';
import assert from 'node:assert/strict';
import { api } from './fixtures.mjs';
import * as controls from '../src/query-controls.js';
import { defaultOnlineSource } from '../src/online-engine-catalog.js';
import { popupCSS } from '../src/appearance.js';
import { mountEnhancements } from '../src/preferences-panel.js';

test('A source can be retried only after an error or when its cooldown permits it', () => {
  const now = 100000;
  assert.equal(controls.canRetrySource({ status: 'error', retryAt: now + 1 }, now), true);
  for (const retryAt of [now, now - 1, undefined, NaN, Infinity]) {
    assert.equal(controls.canRetrySource({ status: 'cooldown', retryAt }, now), true);
  }
  assert.equal(controls.canRetrySource({ status: 'cooldown', retryAt: now + 1 }, now), false);
  for (const status of ['ready', 'idle', 'queued', 'running', 'empty', 'cancelled']) {
    assert.equal(controls.canRetrySource({ status }, now), false, status);
  }
  assert.equal(controls.canRetrySource(undefined, now), false);
});

test('Preferred audio follows configured order when a higher-priority player arrives late', () => {
  const sources = [{ id: 'first' }, { id: 'second' }, { id: 'third' }];
  const second = { keys: ['second.mp3'] };
  const third = { keys: ['third.mp3'] };
  const players = new Map([['outside', { keys: ['outside.mp3'] }], ['first', { keys: [] }]]);
  assert.equal(controls.selectPreferredAudioPlayer(sources, players), undefined);
  players.set('third', third);
  assert.equal(controls.selectPreferredAudioPlayer(sources, players), third);
  players.set('second', second);
  assert.equal(controls.selectPreferredAudioPlayer(sources, players), second);
  const first = { keys: ['first.mp3'] };
  players.set('first', first);
  assert.equal(controls.selectPreferredAudioPlayer(sources, players), first);
});

class MockNode extends EventTarget {
  children = [];
  dataset = {};
  style = {};
  classList = { add() {} };
  attributes = {};
  isConnected = true;
  #text = '';

  constructor(doc, tag) {
    super();
    this.ownerDocument = doc;
    this.tagName = tag;
  }

  append(...nodes) { this.children.push(...nodes); }
  prepend(...nodes) { this.children.unshift(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; this.#text = ''; }
  insertBefore(node, next) { this.children.splice(this.children.indexOf(next), 0, node); }
  get textContent() { return this.#text + this.children.map(node => node.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.#text = value; }
  setAttribute(name, value) { this.attributes[name] = value; }
  closest() { return this; }
  attachShadow() { return this.shadowRoot = new MockNode(this.ownerDocument, '#shadow'); }
  querySelector(selector) { return descendants(this).find(node => node.className === selector.slice(1)); }
  getBoundingClientRect() { return { width: 400, height: 300 }; }
  remove() { this.isConnected = false; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}

const descendants = node => [node, ...node.children.flatMap(descendants)];
const onlineSource = id => ({ ...defaultOnlineSource(id), enabled: true });

function makeApp(engineIds, request) {
  const sources = engineIds.map(onlineSource);
  const prefs = new Map([
    ['localMDXClick.sources', JSON.stringify(sources)],
    ['localMDXClick.queryMode', 'all'],
  ]);
  let refreshes = 0;
  const env = { Zotero: {
    Prefs: {
      get(key) { if (key === 'localMDXClick.vocabulary') refreshes++; return prefs.get(key); },
      set(key, value) { prefs.set(key, value); },
    },
    HTTP: { request },
    Reader: { _readers: [], unregisterEventListener() {} },
    logError(error) { throw error; },
  }, Cu: { unwaiveXrays: win => win }, clearInterval() {} };
  return { app: api.createApp(env, 'phase1-test'), env, refreshCount: () => refreshes };
}

function preferencesWindow() {
  const win = new EventTarget();
  const controls = new Map();
  const doc = { createElementNS: (_, tag) => new MockNode(doc, tag) };
  const getElementById = id => {
    if (!controls.has(id)) controls.set(id, new MockNode(doc, 'div'));
    return controls.get(id);
  };
  doc.getElementById = getElementById;
  win.document = doc;
  return { win, doc, getElementById };
}

for (const evict of ['closed', 'missing path', 'dead document', 'unload']) {
  test(`Preference cleanup removes a ${evict} window and its panel refresh callback`, async t => {
    const { app, refreshCount } = makeApp(['google']);
    t.after(() => app.stop());
    const { win, doc, getElementById } = preferencesWindow();
    const listener = t.mock.method(win, 'addEventListener');
    app.mountPreferences(win);
    await app.selectSource('online:google');
    assert.equal(refreshCount(), 2, 'the live panel refreshes on a source change');

    let lookups = 0;
    doc.getElementById = id => {
      lookups++;
      if (evict === 'dead document') throw new TypeError("can't access dead object");
      if (evict === 'missing path' && id === 'local-mdx-path') return null;
      return getElementById(id);
    };
    if (evict === 'closed') win.closed = true;
    if (evict === 'unload') win.dispatchEvent(new Event('unload'));
    await app.selectSource('online:google');
    assert.equal(refreshCount(), 2, 'the stale panel never refreshes');
    if (evict === 'unload') {
      assert.equal(lookups, 0, 'an unloaded window is removed even while closed is false');
      assert.deepEqual(listener.mock.calls[0].arguments.slice(2), [{ once: true }]);
    }

    // Reuse the same window so a stale refresh stored in the map is observable.
    doc.getElementById = getElementById;
    win.closed = false;
    app.mountPreferences(win);
    assert.equal(refreshCount(), 3, 'only the newly mounted panel refreshes');
  });
}

function readerWindow(env) {
  const intervals = new Map();
  let nextInterval = 0;
  const win = Object.assign(new EventTarget(), {
    innerWidth: 1000, innerHeight: 800, PDFViewerApplication: {},
    setInterval(fn) { intervals.set(++nextInterval, fn); return nextInterval; },
    clearInterval(id) { intervals.delete(id); },
    setTimeout, clearTimeout,
  });
  const doc = { defaultView: win, createElementNS: (_, tag) => new MockNode(doc, tag) };
  doc.body = new MockNode(doc, 'body');
  win.document = doc;
  const reader = { type: 'pdf', _internalReader: { _primaryView: { _iframeWindow: win } } };
  env.Zotero.Reader._readers.push(reader);
  return { doc, reader, intervals };
}

const googleResponse = text => ({ status: 200, responseText: JSON.stringify([[[text]]]) });
const edgeResponse = { status: 200, responseText: JSON.stringify([{ translations: [{ text: '微软译文', to: 'zh-Hans' }] }]) };
const settle = () => new Promise(resolve => setImmediate(resolve));

test('Cooldown expiry only reveals retry and a click refreshes one source and hides its diagnostics on success', async t => {
  let now = 100000, googleCalls = 0, edgeCalls = 0;
  t.mock.method(Date, 'now', () => now);
  const { app, env } = makeApp(['google', 'bing'], async (_, url) => {
    if (new URL(url).hostname === 'edge.microsoft.com') { edgeCalls++; return edgeResponse; }
    if (++googleCalls === 1) return { status: 429, getResponseHeader: () => '1' };
    return googleResponse('重试译文');
  });
  t.after(() => app.stop());
  const { doc, reader, intervals } = readerWindow(env);
  await app.queryReader(reader, 'hello');
  const popup = doc.body.children[0].shadowRoot;
  const google = descendants(popup).find(node => node.dataset.sourceId === 'online:google');
  const retry = google.querySelector('.source-retry');
  const diagnostic = google.querySelector('.source-diagnostic');
  const summary = popup.querySelector('.query-diagnostics');
  assert.equal(retry.type, 'button');
  assert.equal(retry.textContent, '重试');
  assert.equal(retry.hidden, true);
  assert.equal(diagnostic.hidden, false);
  assert.equal(summary.hidden, false);

  now += 1000;
  for (const tick of intervals.values()) tick();
  await settle();
  assert.equal(retry.hidden, false);
  assert.equal(googleCalls, 1, 'the timer never sends a request');
  assert.equal(intervals.size, 0);

  retry.click();
  retry.click();
  assert.equal(retry.hidden, true);
  assert.equal(summary.hidden, true, 'queued/running hides the old diagnostic');
  await settle();
  assert.equal(googleCalls, 2, 'only one manual retry was sent');
  assert.equal(edgeCalls, 1, 'the other source was preserved');
  assert.match(google.textContent, /重试译文/);
  assert.equal(retry.hidden, true);
  assert.equal(diagnostic.hidden, true);
  assert.equal(summary.hidden, true);
});

test('Closing a popup aborts in-flight manual retry and ignores a late response', async t => {
  let googleCalls = 0, aborts = 0, resolveRetry;
  const retryResponse = new Promise(resolve => { resolveRetry = resolve; });
  const { app, env } = makeApp(['google'], (_, __, options) => {
    if (++googleCalls === 1) throw new Error('offline');
    options.requestObserver({ abort: () => aborts++ });
    return retryResponse;
  });
  t.after(() => app.stop());
  const { doc, reader } = readerWindow(env);
  await app.queryReader(reader, 'hello');
  const popup = doc.body.children[0].shadowRoot;
  const retry = popup.querySelector('.source-retry');
  assert.equal(retry.hidden, false);
  retry.click();
  await settle();
  assert.equal(googleCalls, 2);
  descendants(popup).find(node => node.attributes['aria-label'] === '关闭释义').click();
  assert.equal(aborts, 1);
  resolveRetry(googleResponse('迟到的译文'));
  await settle();
  assert.doesNotMatch(popup.textContent, /迟到的译文/);
});

test('Source retry button styles match popup tokens and prevent narrow-screen overflow', () => {
  const retryRule = popupCSS.match(/\.source-retry\s*\{([^}]+)\}/)?.[1] || '';
  assert.ok(retryRule, 'popupCSS should define a .source-retry rule');
  assert.match(retryRule, /border-radius\s*:\s*8px\b/);
  assert.match(retryRule, /var\(--control-border\)/);
  assert.match(retryRule, /var\(--surface\)/);
  assert.match(retryRule, /var\(--ink\)/);
  assert.match(retryRule, /max-width\s*:\s*100%/);
  assert.match(retryRule, /overflow-wrap\s*:\s*anywhere/);
  assert.match(popupCSS, /\[hidden\]\s*\{\s*display\s*:\s*none\s*!important\s*;?\s*\}/);
});

function enhancementsHost(options) {
  const host = new MockNode(null, 'div');
  const doc = {
    getElementById: id => id === 'local-mdx-enhancements' ? host : null,
    createElementNS: (_, tag) => new MockNode(doc, tag),
  };
  host.ownerDocument = doc;
  const refresh = mountEnhancements({ document: doc }, {
    get: () => undefined,
    set() {},
    vocabulary: { list: () => [] },
    dictionaries: () => [],
    folders: () => [],
    ...options,
  });
  return { host, refresh };
}

test('mountEnhancements hides duplicate legacy dictionary ordering when sources and onSources are provided', async () => {
  const dictionaries = [
    { name: 'A', path: '/dict/A.mdx' },
    { name: 'B', path: '/dict/B.mdx' },
  ];
  let currentSources = [
    { id: 'local:/dict/A.mdx', kind: 'local', path: '/dict/A.mdx', name: 'A', enabled: true },
    { id: 'local:/dict/B.mdx', kind: 'local', path: '/dict/B.mdx', name: 'B', enabled: true },
    defaultOnlineSource('google'),
  ];
  let orderCalls = 0;
  const sourceUpdates = [];
  const { host } = enhancementsHost({
    dictionaries: () => dictionaries.slice(),
    onOrder: () => { orderCalls++; },
    sources: () => currentSources,
    onSources: next => { sourceUpdates.push(next); currentSources = next; },
  });

  const headings = descendants(host)
    .filter(node => node.tagName === 'h3' || node.tagName === 'summary')
    .map(node => node.textContent);
  assert.ok(headings.includes('查询来源与顺序'));
  assert.equal(headings.includes('词典查询顺序'), false);
  assert.equal(host.textContent.includes('词典查询顺序'), false);

  const secondCheckbox = descendants(host).find(node => node.tagName === 'input' && node.dataset.sourceId === 'local:/dict/B.mdx');
  assert.ok(secondCheckbox, 'second local dictionary checkbox should exist in unified source list');
  const secondRow = descendants(host).find(node => node.className === 'settings-row' && descendants(node).includes(secondCheckbox));
  assert.ok(secondRow, 'second local dictionary row should wrap its checkbox');
  const moveUp = descendants(secondRow).find(node => node.tagName === 'button' && node.textContent === '↑');
  assert.ok(moveUp, 'move-up button should exist in unified source row');

  moveUp.click();
  await settle();
  assert.equal(orderCalls, 0);
  assert.equal(sourceUpdates.length, 1);
  assert.deepEqual(sourceUpdates[0].map(source => source.id), ['local:/dict/B.mdx', 'local:/dict/A.mdx', 'online:google']);
  const renderedIds = descendants(host)
    .filter(node => node.tagName === 'input' && node.dataset.sourceId)
    .map(node => node.dataset.sourceId);
  assert.deepEqual(renderedIds, ['local:/dict/B.mdx', 'local:/dict/A.mdx', 'online:google']);
});

test('mountEnhancements keeps legacy dictionary ordering fallback when sources or onSources is omitted', async () => {
  const dictionaries = [
    { name: 'A', path: '/dict/A.mdx' },
    { name: 'B', path: '/dict/B.mdx' },
  ];
  const sampleSources = [
    { id: 'local:/dict/A.mdx', kind: 'local', path: '/dict/A.mdx', name: 'A', enabled: true },
  ];
  const orderCalls = [];
  const { host } = enhancementsHost({
    dictionaries: () => dictionaries.slice(),
    onOrder: (index, delta) => { orderCalls.push([index, delta]); },
  });
  const headings = descendants(host)
    .filter(node => node.tagName === 'h3' || node.tagName === 'summary')
    .map(node => node.textContent);
  assert.equal(headings.includes('查询来源与顺序'), false);
  assert.ok(headings.includes('词典查询顺序'));

  const moveUp = descendants(host).find(node => node.tagName === 'button' && node.attributes['aria-label'] === '上移 B');
  assert.ok(moveUp, 'legacy dictionary move-up button should exist');
  moveUp.click();
  await settle();
  assert.deepEqual(orderCalls, [[1, -1]]);

  for (const partial of [{ sources: () => sampleSources }, { onSources: () => {} }]) {
    const fallback = enhancementsHost({ dictionaries: () => dictionaries.slice(), onOrder() {}, ...partial });
    const fallbackHeadings = descendants(fallback.host)
      .filter(node => node.tagName === 'h3' || node.tagName === 'summary')
      .map(node => node.textContent);
    assert.equal(fallbackHeadings.includes('查询来源与顺序'), false);
    assert.ok(fallbackHeadings.includes('词典查询顺序'));
  }
});

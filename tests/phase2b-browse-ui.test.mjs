/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPopupController } from '../src/popup-controller.js';
import { createI18n } from '../src/i18n.js';
import { api, makeDictionary, source } from './fixtures.mjs';

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const flush = async (turns = 16) => {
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
  getBoundingClientRect() { return { left: 0, top: 0, width: 540, height: 420 }; }
  focus() { this.ownerDocument.activeElement = this; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}

function makeDoc() {
  const win = Object.assign(new EventTarget(), {
    innerWidth: 1000, innerHeight: 800, PDFViewerApplication: {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} }, Blob,
  });
  const doc = Object.assign(new EventTarget(), { defaultView: win, activeElement: null });
  doc.createElementNS = (_, tag) => new DomNode(doc, tag);
  doc.createDocumentFragment = () => new DomNode(doc, '#fragment');
  doc.createTextNode = text => Object.assign(new DomNode(doc, '#text'), { textContent: text });
  doc.body = new DomNode(doc, 'body');
  doc.head = new DomNode(doc, 'head');
  doc.documentElement = new DomNode(doc, 'html');
  win.document = doc;
  return { doc, win };
}

function makeController({
  sources = [{ id: 'local:/dict/A.mdx', kind: 'local', path: '/dict/A.mdx', name: 'Dict A', enabled: true }],
  selectedSource,
  selectSource = async () => true,
  prefs = {},
  acquire,
  i18n,
} = {}) {
  const { doc, win } = makeDoc();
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
    getSources: () => sources,
    selectedSource: selectedSource || (resolved => (Array.isArray(resolved) ? resolved : sources)[0]),
    selectSource,
    fillSelect() {},
    dictionaryPool: {
      acquire: acquire || (async () => ({
        dictionary: { lookup: async () => [], browseWords: () => ({ words: [], more: false }), stats: {} },
        release() {},
      })),
    },
    resourcePool: { acquire: async () => ({ close() {} }) },
    translate: async () => [],
    vocabulary: { add: row => row },
    getMode: () => 'text',
    log: error => { throw error; },
    i18n,
  });
  return { controller, doc, win };
}

const numbered = (count, prefix = 'term') => Array.from({ length: count }, (_, i) => [
  prefix + String(i).padStart(3, '0'), `<p>definition ${i}</p>`,
]);

const openLazyMdx = (rows, options = {}) => api.MDXDictionary.open(source(makeDictionary(rows, {
  keyBlockSize: 1, ...options,
})), { lazyThreshold: 0 });

const browseButton = card => card.host.shadowRoot.querySelector('.browse-action');
const prevButton = card => card.body.querySelector('button[data-browse-action="prev"]');
const nextButton = card => card.body.querySelector('button[data-browse-action="next"]');
const entryWords = card => card.body.querySelectorAll('button.load-more')
  .filter(btn => !btn.getAttribute('data-browse-action'))
  .map(btn => btn.textContent);

test('Stage 2B: real 700-entry lazy MDX pages through all entries via nextCursor and navigates back from cache without rescanning', async () => {
  const rows = numbered(700);
  const dictionary = await openLazyMdx(rows);
  const calls = [];
  const originalBrowse = dictionary.browseWordsAsync.bind(dictionary);
  dictionary.browseWordsAsync = async (prefix, offset, limit, options) => {
    const result = await originalBrowse(prefix, offset, limit, options);
    calls.push({ prefix, offset, limit, options, result });
    return result;
  };

  let activeLeases = 0;
  const { controller } = makeController({
    acquire: async () => {
      activeLeases++;
      let released = false;
      return {
        dictionary,
        release() {
          if (!released) { released = true; activeLeases--; }
        },
      };
    },
  });

  await controller.show({ text: '', translationText: '', candidates: [] }, 20, 20);
  const card = controller.currentCard();
  card.queryInput.value = 'term';
  browseButton(card).click();

  // Wait for first page (up to 700 blocks via setTimeout(0) yields)
  const waitUntil = async (predicate, label) => {
    for (let i = 0; i < 400; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    assert.fail(`Timed out waiting for: ${label}`);
  };

  await waitUntil(() => calls.length === 1 && entryWords(card).length === 30, 'page 1');
  assert.equal(calls[0].prefix, 'term');
  assert.equal(calls[0].offset, 0);
  assert.equal(calls[0].limit, 30);
  assert.equal(calls[0].options?.cursor ?? null, null);
  assert.equal(typeof calls[0].options?.cancelled, 'function');
  assert.equal(calls[0].options.cancelled(), false);
  assert.equal(prevButton(card).disabled, true);
  assert.equal(nextButton(card).disabled, false);
  assert.equal(prevButton(card).textContent, '上一页');
  assert.equal(nextButton(card).textContent, '下一页');
  assert.match(card.footer.textContent, /第 1 页/);
  assert.match(card.footer.textContent, /前缀：term/);

  const collected = [...entryWords(card)];
  const totalPages = Math.ceil(rows.length / 30); // 24 pages
  for (let pageNo = 2; pageNo <= totalPages; pageNo++) {
    const prevCall = calls.at(-1);
    const beforeCalls = calls.length;
    nextButton(card).click();
    await waitUntil(() => calls.length === beforeCalls + 1 && card.body.dataset.state !== 'loading', `page ${pageNo}`);
    const currentCall = calls.at(-1);
    assert.equal(currentCall.options.cursor, prevCall.result.nextCursor, `page ${pageNo} must pass exact previous nextCursor`);
    assert.equal(typeof currentCall.options.cancelled, 'function');
    collected.push(...entryWords(card));
  }

  assert.equal(calls.length, totalPages);
  assert.deepEqual(collected, rows.map(([word]) => word), 'must traverse all 700 headwords without truncation');
  assert.equal(dictionary.lookupStats.keyBlocksDecompressed, 700, 'each block decompressed at most once across all 24 pages');
  assert.equal(nextButton(card).disabled, true, 'Next button must be disabled at end of dictionary');
  assert.equal(prevButton(card).disabled, false, 'Previous button must be enabled on last page');
  assert.match(card.footer.textContent, /第 24 页/);
  assert.match(card.footer.textContent, /已到末尾/);

  // Navigate backward across 3 pages -> strictly from cache, 0 extra backend calls
  const callsAfterEnd = calls.length;
  const blocksAfterEnd = dictionary.lookupStats.keyBlocksDecompressed;
  prevButton(card).click();
  assert.equal(calls.length, callsAfterEnd);
  assert.deepEqual(entryWords(card), rows.slice(22 * 30, 23 * 30).map(([w]) => w));
  assert.match(card.footer.textContent, /第 23 页/);
  assert.equal(nextButton(card).disabled, false);

  prevButton(card).click();
  assert.equal(calls.length, callsAfterEnd);
  assert.deepEqual(entryWords(card), rows.slice(21 * 30, 22 * 30).map(([w]) => w));
  assert.match(card.footer.textContent, /第 22 页/);

  // Navigate forward back to page 23 -> also from cache, 0 extra backend calls
  nextButton(card).click();
  assert.equal(calls.length, callsAfterEnd);
  assert.equal(dictionary.lookupStats.keyBlocksDecompressed, blocksAfterEnd);
  assert.deepEqual(entryWords(card), rows.slice(22 * 30, 23 * 30).map(([w]) => w));
  assert.match(card.footer.textContent, /第 23 页/);

  assert.equal(activeLeases, 1);
  controller.close();
  assert.equal(activeLeases, 0, 'closing popup must release active browse lease');
});

test('Stage 2B: budgetReached with empty page shows continue-scanning prompt (not empty error) and can continue to entries in zh-CN and en-US', async () => {
  // Real unordered lazy MDX with 75 single-entry blocks (> default 64-block budget):
  // first call returns { words: [], more: true, nextCursor, exhausted: false, budgetReached: true }
  const unorderedRows = Array.from({ length: 75 }, (_, i) => [
    `word${String(74 - i).padStart(3, '0')}`, `<p>def ${i}</p>`,
  ]);
  const dictionary = await openLazyMdx(unorderedRows);
  const zh = makeController({
    prefs: { uiLanguage: 'zh-CN' },
    acquire: async () => ({ dictionary, release() {} }),
  });

  await zh.controller.show({ text: '', translationText: '', candidates: [] }, 20, 20);
  const zhCard = zh.controller.currentCard();
  zhCard.queryInput.value = '';
  browseButton(zhCard).click();

  const waitUntil = async (predicate, label) => {
    for (let i = 0; i < 400; i++) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    assert.fail(`Timed out waiting for: ${label}`);
  };

  await waitUntil(() => nextButton(zhCard) !== null, 'unordered batch 1 rendered');
  assert.equal(entryWords(zhCard).length, 0);
  assert.notEqual(zhCard.body.dataset.state, 'empty', 'budget-paused empty page must not enter empty state');
  assert.doesNotMatch(zhCard.body.textContent, /没有该前缀的词目/, 'must not falsely show popup-browse-empty');
  assert.match(zhCard.body.textContent, /继续扫描/);
  assert.equal(nextButton(zhCard).disabled, false);
  assert.equal(nextButton(zhCard).textContent, '继续扫描');
  assert.match(zhCard.footer.textContent, /第 1 页/);
  assert.match(zhCard.footer.textContent, /已达上限/);

  // Click Continue scanning -> batch 2 finishes sorting and returns first 30 sorted entries
  nextButton(zhCard).click();
  await waitUntil(() => entryWords(zhCard).length === 30, 'unordered batch 2 words');
  assert.equal(zhCard.body.dataset.state, 'ready');
  assert.equal(entryWords(zhCard)[0], 'word000');
  assert.equal(entryWords(zhCard)[29], 'word029');
  assert.equal(nextButton(zhCard).textContent, '下一页');
  assert.equal(nextButton(zhCard).disabled, false);
  assert.equal(prevButton(zhCard).disabled, false);

  // Also test all boundary states explicitly in en-US with a controlled cursor mock
  const c1 = Object.freeze({ id: 1 });
  const c2 = Object.freeze({ id: 2 });
  const c3 = Object.freeze({ id: 3 });
  const pages = [
    { words: [], more: true, nextCursor: c1, exhausted: false, budgetReached: true },
    { words: ['alpha', 'beta'], more: true, nextCursor: c2, exhausted: false, budgetReached: true },
    { words: ['gamma'], more: true, nextCursor: c3, exhausted: false, budgetReached: false },
    { words: [], more: false, nextCursor: null, exhausted: true, budgetReached: false },
  ];
  let idx = 0;
  const seenCursors = [];
  const en = makeController({
    prefs: { uiLanguage: 'en-US' },
    i18n: createI18n('en-US'),
    acquire: async () => ({
      dictionary: {
        lookup: async () => [],
        browseWordsAsync: async (_prefix, _offset, _limit, options) => {
          seenCursors.push(options?.cursor ?? null);
          return pages[idx++];
        },
        stats: {},
      },
      release() {},
    }),
  });

  await en.controller.show({ text: '', translationText: '', candidates: [] }, 20, 20);
  const enCard = en.controller.currentCard();
  enCard.queryInput.value = 'a';
  browseButton(enCard).click();
  await flush();

  // Page 1: budgetReached + words: [] + more: true
  assert.equal(enCard.body.dataset.state, 'ready');
  assert.doesNotMatch(enCard.body.textContent, /No entries match this prefix/);
  assert.match(enCard.body.textContent, /Continue scanning/);
  assert.equal(prevButton(enCard).textContent, 'Previous');
  assert.equal(prevButton(enCard).disabled, true);
  assert.equal(nextButton(enCard).textContent, 'Continue scanning');
  assert.equal(nextButton(enCard).disabled, false);
  assert.match(enCard.footer.textContent, /Page 1/);
  assert.match(enCard.footer.textContent, /Batch scan limit reached/);

  // Page 2: budgetReached + words > 0 + more: true
  nextButton(enCard).click();
  await flush();
  assert.deepEqual(entryWords(enCard), ['alpha', 'beta']);
  assert.equal(enCard.body.dataset.state, 'ready');
  assert.equal(nextButton(enCard).textContent, 'Next');
  assert.equal(nextButton(enCard).disabled, false);
  assert.match(enCard.footer.textContent, /Page 2/);
  assert.match(enCard.footer.textContent, /Batch scan limit reached/);

  // Page 3: normal page with more: true
  nextButton(enCard).click();
  await flush();
  assert.deepEqual(entryWords(enCard), ['gamma']);
  assert.match(enCard.footer.textContent, /Page 3/);
  assert.doesNotMatch(enCard.footer.textContent, /Batch scan limit reached|End of entries/);

  // Page 4: duplicate tail (words: [] + more: false + exhausted: true after earlier words)
  nextButton(enCard).click();
  await flush();
  assert.equal(entryWords(enCard).length, 0);
  assert.doesNotMatch(enCard.body.textContent, /No entries match this prefix/);
  assert.match(enCard.body.textContent, /Reached the end of the dictionary/);
  assert.equal(nextButton(enCard).disabled, true);
  assert.equal(prevButton(enCard).disabled, false);
  assert.match(enCard.footer.textContent, /Page 4/);
  assert.match(enCard.footer.textContent, /End of entries/);
  assert.deepEqual(seenCursors, [null, c1, c2, c3]);

  // Truly empty prefix (first page has words: [] and more: false)
  const emptyEn = makeController({
    prefs: { uiLanguage: 'en-US' },
    i18n: createI18n('en-US'),
    acquire: async () => ({
      dictionary: {
        lookup: async () => [],
        browseWordsAsync: async () => ({ words: [], more: false, nextCursor: null, exhausted: true, budgetReached: false }),
        stats: {},
      },
      release() {},
    }),
  });
  await emptyEn.controller.show({ text: '', translationText: '', candidates: [] }, 20, 20);
  const emptyCard = emptyEn.controller.currentCard();
  emptyCard.queryInput.value = 'zzz';
  browseButton(emptyCard).click();
  await flush();
  assert.equal(emptyCard.body.dataset.state, 'empty');
  assert.match(emptyCard.body.textContent, /No entries match this prefix/);
  assert.equal(nextButton(emptyCard).disabled, true);
  assert.match(emptyCard.footer.textContent, /End of entries/);
});

test('Stage 2B: new prefix browse, source switch, cancelQuery, and close invalidate old cursors, cancel in-flight scans, and release old leases immediately', async () => {
  const leases = [];
  const pendingScans = [];
  const cursorsByPrefix = [];
  let currentSelectResult = true;

  const { controller } = makeController({
    sources: [
      { id: 'local:/dict/A.mdx', kind: 'local', path: '/dict/A.mdx', name: 'Dict A', enabled: true },
      { id: 'local:/dict/B.mdx', kind: 'local', path: '/dict/B.mdx', name: 'Dict B', enabled: true },
    ],
    selectSource: async () => currentSelectResult,
    acquire: async path => {
      const record = { path, released: 0 };
      leases.push(record);
      return {
        dictionary: {
          lookup: async () => [],
          browseWordsAsync: (prefix, offset, _limit, options) => {
            cursorsByPrefix.push({ prefix, offset, cursor: options?.cursor ?? null });
            const gate = deferred();
            pendingScans.push({ prefix, offset, cancelled: options.cancelled, gate });
            return gate.promise;
          },
          stats: {},
        },
        release() { record.released++; },
      };
    },
  });

  await controller.show({ text: '', translationText: '', candidates: [] }, 20, 20);
  const card = controller.currentCard();

  // 1) Start browse for 'a', resolve page 1 with cursorA1, start page 2 (in-flight)
  card.queryInput.value = 'a';
  browseButton(card).click();
  await flush();
  assert.equal(leases.length, 1);
  assert.equal(leases[0].released, 0);
  const cursorA1 = Object.freeze({ tag: 'a1' });
  pendingScans[0].gate.resolve({ words: ['apple'], more: true, nextCursor: cursorA1, exhausted: false, budgetReached: false });
  await flush();
  assert.deepEqual(entryWords(card), ['apple']);

  // Click Next -> starts page 2 scan with cursorA1
  nextButton(card).click();
  await flush();
  assert.equal(pendingScans.length, 2);
  assert.equal(cursorsByPrefix[1].cursor, cursorA1);
  assert.equal(pendingScans[1].cancelled(), false);

  // 2) Click Browse with new prefix 'b' while page 2 of 'a' is still in-flight
  card.queryInput.value = 'b';
  browseButton(card).click();
  await flush();
  assert.equal(pendingScans[1].cancelled(), true, 'switching prefix must cancel in-flight browseWordsAsync');
  assert.equal(leases[0].released, 1, 'previous browse lease must be released immediately on new browse');
  assert.equal(leases.length, 2);
  assert.equal(leases[1].released, 0);
  assert.equal(cursorsByPrefix[2].prefix, 'b');
  assert.equal(cursorsByPrefix[2].offset, 0);
  assert.equal(cursorsByPrefix[2].cursor, null, 'new prefix must not reuse old cursor');

  // Late resolution of cancelled 'a' page 2 must be ignored
  pendingScans[1].gate.resolve({ words: ['apricot'], more: false, nextCursor: null, exhausted: true, budgetReached: false });
  await flush();
  assert.deepEqual(entryWords(card), [], 'stale cancelled browse page must not overwrite new browse session');

  // Resolve 'b' page 1
  const cursorB1 = Object.freeze({ tag: 'b1' });
  pendingScans[2].gate.resolve({ words: ['banana'], more: true, nextCursor: cursorB1, exhausted: false, budgetReached: false });
  await flush();
  assert.deepEqual(entryWords(card), ['banana']);

  // Click Next on 'b', then click Previous while page 2 is still in-flight -> cancels page 2 and shows cached page 1
  nextButton(card).click();
  await flush();
  assert.equal(pendingScans.length, 4);
  assert.equal(pendingScans[3].cancelled(), false);
  // Wait: on page 1, prevButton is disabled, so let's resolve page 2 and test Prev during page 3
  const cursorB2 = Object.freeze({ tag: 'b2' });
  pendingScans[3].gate.resolve({ words: ['berry'], more: true, nextCursor: cursorB2, exhausted: false, budgetReached: false });
  await flush();
  assert.deepEqual(entryWords(card), ['berry']);

  nextButton(card).click();
  await flush();
  assert.equal(pendingScans.length, 5);
  assert.equal(pendingScans[4].cancelled(), false);
  prevButton(card).click();
  assert.equal(pendingScans[4].cancelled(), true, 'clicking Previous must cancel in-flight Next scan');
  assert.deepEqual(entryWords(card), ['banana'], 'Previous renders cached page 1 immediately');
  pendingScans[4].gate.resolve({ words: ['blueberry'], more: false, nextCursor: null, exhausted: true, budgetReached: false });
  await flush();
  assert.deepEqual(entryWords(card), ['banana'], 'late resolution of cancelled Next scan must not clobber cached Previous page');

  // 3) Source selector change while browsing releases lease and cancels in-flight scan
  nextButton(card).click(); // page 2 from cache
  assert.deepEqual(entryWords(card), ['berry']);
  nextButton(card).click(); // page 3 in-flight
  await flush();
  assert.equal(pendingScans.length, 6);
  assert.equal(pendingScans[5].cancelled(), false);
  currentSelectResult = false;
  card.selector.dispatchEvent(new Event('change'));
  await flush();
  assert.equal(pendingScans[5].cancelled(), true, 'switching source must cancel in-flight browse scan');
  assert.equal(leases[1].released, 1, 'switching source must release active browse lease immediately');

  // 4) Repeated browses do not accumulate leases, and cancelQuery releases active browse lease
  for (const prefix of ['c', 'd', 'e']) {
    card.queryInput.value = prefix;
    browseButton(card).click();
    await flush();
  }
  assert.equal(leases.length, 5);
  assert.equal(leases[2].released, 1);
  assert.equal(leases[3].released, 1);
  assert.equal(leases[4].released, 0);
  const lastScan = pendingScans.at(-1);
  assert.equal(lastScan.cancelled(), false);
  controller.cancelQuery();
  assert.equal(lastScan.cancelled(), true, 'cancelQuery must cancel active browse scan');
  assert.equal(leases[4].released, 1, 'cancelQuery must release active browse lease');

  // 5) Closing popup does not double-release and cleans up cleanly
  controller.close();
  assert.deepEqual(leases.map(l => l.released), [1, 1, 1, 1, 1]);
});

test('Stage 2B: backward compatible with sync-only browseWords (StarDict/DSL) and cursorless browseWordsAsync', async () => {
  // 1) Sync-only dictionary (no browseWordsAsync)
  const syncWords = Array.from({ length: 65 }, (_, i) => `item${String(i).padStart(2, '0')}`);
  const syncCalls = [];
  const syncRun = makeController({
    acquire: async () => ({
      dictionary: {
        lookup: async () => [],
        browseWords(prefix, offset, limit) {
          syncCalls.push({ prefix, offset, limit });
          const slice = syncWords.slice(offset, offset + limit);
          return { words: slice, more: offset + slice.length < syncWords.length };
        },
        stats: {},
      },
      release() {},
    }),
  });

  await syncRun.controller.show({ text: '', translationText: '', candidates: [] }, 20, 20);
  const syncCard = syncRun.controller.currentCard();
  syncCard.queryInput.value = 'item';
  browseButton(syncCard).click();
  await flush();

  assert.equal(syncCalls.length, 1);
  assert.deepEqual(syncCalls[0], { prefix: 'item', offset: 0, limit: 30 });
  assert.equal(entryWords(syncCard).length, 30);
  assert.equal(prevButton(syncCard).disabled, true);
  assert.equal(nextButton(syncCard).disabled, false);

  nextButton(syncCard).click();
  await flush();
  assert.equal(syncCalls.length, 2);
  assert.deepEqual(syncCalls[1], { prefix: 'item', offset: 30, limit: 30 });
  assert.equal(entryWords(syncCard)[0], 'item30');

  nextButton(syncCard).click();
  await flush();
  assert.equal(syncCalls.length, 3);
  assert.deepEqual(syncCalls[2], { prefix: 'item', offset: 60, limit: 30 });
  assert.equal(entryWords(syncCard).length, 5);
  assert.equal(nextButton(syncCard).disabled, true);
  assert.match(syncCard.footer.textContent, /已到末尾/);

  // Going back uses cached history without calling browseWords again
  prevButton(syncCard).click();
  assert.equal(syncCalls.length, 3);
  assert.equal(entryWords(syncCard)[0], 'item30');
  prevButton(syncCard).click();
  assert.equal(syncCalls.length, 3);
  assert.equal(entryWords(syncCard)[0], 'item00');

  // 2) Cursorless async dictionary returning only { words, more }
  const asyncCalls = [];
  const asyncRun = makeController({
    prefs: { uiLanguage: 'en-US' },
    i18n: createI18n('en-US'),
    acquire: async () => ({
      dictionary: {
        lookup: async () => [],
        browseWordsAsync: async (prefix, offset, limit) => {
          asyncCalls.push({ prefix, offset, limit });
          const slice = syncWords.slice(offset, offset + limit);
          return { words: slice, more: offset + slice.length < syncWords.length };
        },
        stats: {},
      },
      release() {},
    }),
  });

  await asyncRun.controller.show({ text: '', translationText: '', candidates: [] }, 20, 20);
  const asyncCard = asyncRun.controller.currentCard();
  asyncCard.queryInput.value = 'item';
  browseButton(asyncCard).click();
  await flush();
  nextButton(asyncCard).click();
  await flush();
  nextButton(asyncCard).click();
  await flush();
  assert.deepEqual(asyncCalls.map(c => c.offset), [0, 30, 60]);
  assert.equal(nextButton(asyncCard).disabled, true);
  assert.match(asyncCard.footer.textContent, /Page 3/);
  assert.match(asyncCard.footer.textContent, /End of entries/);
});

test('Stage 2B: sparse budget-paused prefix converging to empty, superseded pending acquire, and clicking a browsed entry all behave cleanly', async () => {
  // 1) Sparse prefix: page 1 budgetReached+empty -> continue -> page 2 exhausted+empty => popup-browse-empty + state=empty
  const sparseCursor = Object.freeze({ sparse: true });
  const sparsePages = [
    { words: [], more: true, nextCursor: sparseCursor, exhausted: false, budgetReached: true },
    { words: [], more: false, nextCursor: null, exhausted: true, budgetReached: false },
  ];
  let sparseIdx = 0;
  const sparse = makeController({
    acquire: async () => ({
      dictionary: {
        lookup: async () => [],
        browseWordsAsync: async () => sparsePages[sparseIdx++],
        stats: {},
      },
      release() {},
    }),
  });
  await sparse.controller.show({ text: '', translationText: '', candidates: [] }, 20, 20);
  const sparseCard = sparse.controller.currentCard();
  sparseCard.queryInput.value = 'qzx';
  browseButton(sparseCard).click();
  await flush();
  assert.equal(sparseCard.body.dataset.state, 'ready');
  assert.equal(nextButton(sparseCard).textContent, '继续扫描');
  nextButton(sparseCard).click();
  await flush();
  assert.equal(sparseCard.body.dataset.state, 'empty');
  assert.match(sparseCard.body.textContent, /没有该前缀的词目/);
  assert.equal(nextButton(sparseCard).disabled, true);
  assert.equal(prevButton(sparseCard).disabled, false);

  // 2) Superseded pending acquire releases the late lease immediately, and clicking a browsed headword releases the active browse lease
  const gate1 = deferred();
  const gate2 = deferred();
  const lease1 = { released: 0 };
  const lease2 = { released: 0 };
  const lookedUp = [];
  let acquireCall = 0;
  const { controller } = makeController({
    acquire: async () => {
      acquireCall++;
      if (acquireCall === 1) return gate1.promise;
      if (acquireCall === 2) return gate2.promise;
      return {
        dictionary: {
          lookup: async word => { lookedUp.push(word); return [{ headword: word, html: `<p>${word} def</p>` }]; },
          stats: {},
        },
        release() {},
      };
    },
  });
  await controller.show({ text: '', translationText: '', candidates: [] }, 20, 20);
  const card = controller.currentCard();
  card.queryInput.value = 'first';
  browseButton(card).click();
  card.queryInput.value = 'second';
  browseButton(card).click();

  gate1.resolve({
    dictionary: { browseWordsAsync: async () => ({ words: ['stale'], more: false, nextCursor: null, exhausted: true, budgetReached: false }), stats: {} },
    release() { lease1.released++; },
  });
  await flush();
  assert.equal(lease1.released, 1, 'late lease from superseded browse acquire must be released immediately');

  gate2.resolve({
    dictionary: { browseWordsAsync: async () => ({ words: ['second-word'], more: false, nextCursor: null, exhausted: true, budgetReached: false }), stats: {} },
    release() { lease2.released++; },
  });
  await flush();
  assert.deepEqual(entryWords(card), ['second-word']);
  assert.equal(lease2.released, 0);

  // Clicking the browsed entry opens lookup and releases browse lease2
  const entryBtn = card.body.querySelectorAll('button.load-more').find(btn => btn.textContent === 'second-word');
  entryBtn.click();
  await flush(30);
  assert.equal(lease2.released, 1, 'clicking a browsed headword must release the browse lease');
  assert.deepEqual(lookedUp, ['second-word']);
});

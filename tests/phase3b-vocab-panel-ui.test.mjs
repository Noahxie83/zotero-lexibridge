/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mountEnhancements } from '../src/preferences-panel.js';
import { VocabularyStore } from '../src/vocabulary.js';
import { defaultOnlineSource } from '../src/online-engine-catalog.js';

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
  querySelector(selector) { return descendants(this).slice(1).find(node => matchesSelector(node, selector)) || null; }
  querySelectorAll(selector) { return descendants(this).slice(1).filter(node => matchesSelector(node, selector)); }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}

function makeDoc() {
  const doc = Object.assign(new EventTarget(), { activeElement: null });
  doc.createElementNS = (_, tag) => {
    const el = new DomNode(doc, tag);
    el.style.setProperty = (k, v) => { el.style[k] = v; };
    return el;
  };
  doc.body = new DomNode(doc, 'body');
  doc.getElementById = id => descendants(doc.body).find(node => node.id === id || node.getAttribute('id') === id) || null;
  return doc;
}

const settle = () => new Promise(resolve => setImmediate(resolve));

const vocabRow = (id, word, { headwords = [word], definition = '释义', title = 'Paper One', sentence = 'Example sentence.', pageIndex = 0 } = {}) => ({
  id,
  word,
  headwords,
  dictionaries: ['Dict'],
  definition,
  context: { ...(title === undefined ? {} : { title }), sentence, pageIndex },
});

function createTrackedVocabulary(initialRows) {
  let payload = JSON.stringify(initialRows);
  const store = new VocabularyStore({
    read: () => payload,
    write: value => { payload = value; },
  });
  let listCalls = 0;
  const queryCalls = [];
  const wrapped = {
    query(options) {
      queryCalls.push(options);
      return store.query(options);
    },
    list() {
      listCalls++;
      return store.list();
    },
    remove(id) {
      return store.remove(id);
    },
    save(rows) {
      return store.save(rows);
    },
    get revision() {
      return store.revision;
    },
  };
  return {
    vocabulary: wrapped,
    store,
    get listCalls() { return listCalls; },
    queryCalls,
  };
}

function mountPanel({
  rows = [],
  useQuery = true,
  withSources = true,
  store = new Map([
    ['path', '/dict/A.mdx'],
    ['resources', JSON.stringify({ '/dict/A.mdx': { extraArchives: ['/dict/A.1.mdd', '/dict/A.2.mdd'] } })],
  ]),
} = {}) {
  const doc = makeDoc();
  const host = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  host.setAttribute('id', 'local-mdx-enhancements');
  doc.body.append(host);

  let legacyRecords = rows.slice();
  const tracked = useQuery ? createTrackedVocabulary(rows) : null;
  const vocabulary = useQuery
    ? tracked.vocabulary
    : {
        list: () => legacyRecords,
        remove: id => { legacyRecords = legacyRecords.filter(r => r.id !== id); },
      };

  const exportCalls = [];
  const counts = { sources: 0, dictionaries: 0, folders: 0 };
  const currentSources = [
    { id: 'local:/dict/A.mdx', kind: 'local', path: '/dict/A.mdx', name: 'Dict A', enabled: true },
    defaultOnlineSource('google'),
  ];
  const currentDictionaries = [{ name: 'Dict A', path: '/dict/A.mdx' }];
  const currentFolders = ['/dict'];

  const refresh = mountEnhancements({ document: doc }, {
    get: key => store.get(key),
    set: (key, value) => { store.set(key, value); },
    vocabulary,
    onExport: (format, options) => { exportCalls.push([format, options]); },
    onBackup: () => {},
    onImport: () => {},
    onResourceOrder: () => {},
    dictionaries: () => { counts.dictionaries++; return currentDictionaries.slice(); },
    onOrder: () => {},
    folders: () => { counts.folders++; return currentFolders.slice(); },
    onFolders: () => {},
    onRemoveFolder: () => {},
    onRefresh: () => {},
    ...(withSources ? {
      sources: () => { counts.sources++; return currentSources.slice(); },
      onSources: () => {},
    } : {}),
  });

  const sectionByHeading = pattern => host.querySelectorAll('.settings-section')
    .find(node => pattern.test(node.children[0]?.textContent || ''));

  const resourcesContainer = sectionByHeading(/手动 MDD|Manual MDD/).children[1];
  const sourceSection = sectionByHeading(/查询来源与顺序|Query sources/);
  const sourceListContainer = sourceSection ? sourceSection.children[2] : null;
  const dictionarySection = sectionByHeading(/词典查询顺序|Dictionary lookup/);
  const dictionaryListContainer = dictionarySection ? dictionarySection.children[1] : null;
  const folderListContainer = sectionByHeading(/词典目录|Dictionary folders/).children[1];
  const vocabSection = sectionByHeading(/生词记录|Saved vocabulary/);
  const recordsContainer = vocabSection.children[2];

  return {
    doc,
    host,
    refresh,
    store,
    tracked,
    exportCalls,
    counts,
    currentSources,
    currentFolders,
    resourcesContainer,
    sourceListContainer,
    dictionaryListContainer,
    folderListContainer,
    vocabSection,
    recordsContainer,
    setLegacyRows: next => { legacyRecords = next.slice(); },
  };
}

test('Stage 3B: query-backed vocabulary search, filter, paging and deletion never call list() or rebuild non-vocab DOM', async t => {
  const rows = [
    ...Array.from({ length: 24 }, (_, i) => vocabRow(`p1-${i}`, `alpha-${String(i + 1).padStart(2, '0')}`, {
      definition: `definition ${i + 1}`,
      title: 'Paper One',
    })),
    vocabRow('p2-0', 'beta-01', { definition: 'second paper term', title: 'Paper Two' }),
  ];
  const panel = mountPanel({ rows, useQuery: true, withSources: true });
  const {
    doc, host, tracked, counts,
    resourcesContainer, sourceListContainer, folderListContainer,
  } = panel;

  assert.equal(tracked.listCalls, 0, 'mount must use vocabulary.query() instead of list()');
  assert.ok(tracked.queryCalls.length >= 1, 'mount must query vocabulary');

  const initialResourceChildren = resourcesContainer.children.slice();
  const initialSourceChildren = sourceListContainer.children.slice();
  const initialFolderChildren = folderListContainer.children.slice();
  assert.ok(initialResourceChildren.length > 0);
  assert.ok(initialSourceChildren.length > 0);
  assert.ok(initialFolderChildren.length > 0);

  const search = host.querySelector('input[type="search"][data-vocab-search]');
  const paper = host.querySelector('select[data-vocab-paper]');
  const ankiToggle = host.querySelector('input[type="checkbox"][data-vocab-anki-context-key]');
  assert.ok(search && paper && ankiToggle);

  const assertNonVocabPreserved = label => {
    assert.equal(resourcesContainer.children.length, initialResourceChildren.length, `${label}: resources child count`);
    initialResourceChildren.forEach((child, i) => assert.ok(resourcesContainer.children[i] === child, `${label}: resources[${i}] identity`));
    assert.equal(sourceListContainer.children.length, initialSourceChildren.length, `${label}: sourceList child count`);
    initialSourceChildren.forEach((child, i) => assert.ok(sourceListContainer.children[i] === child, `${label}: sourceList[${i}] identity`));
    assert.equal(folderListContainer.children.length, initialFolderChildren.length, `${label}: folderList child count`);
    initialFolderChildren.forEach((child, i) => assert.ok(folderListContainer.children[i] === child, `${label}: folderList[${i}] identity`));
  };

  const sourcesCallsBefore = counts.sources;
  const foldersCallsBefore = counts.folders;

  // Monitor JSON.stringify so full rows are never serialized for signatures
  const stringifySpy = t.mock.method(JSON, 'stringify');

  // Keep searchInput focused while typing multiple characters
  doc.activeElement = search;
  for (const text of ['a', 'al', 'alp', 'alpha']) {
    search.value = text;
    search.dispatchEvent(new Event('input'));
    assert.ok(doc.activeElement === search, 'searchInput must retain focus across typing');
    assertNonVocabPreserved(`typing "${text}"`);
  }
  assert.equal(tracked.listCalls, 0, 'typing must never call list()');
  assert.equal(counts.sources, sourcesCallsBefore, 'typing must not re-read sources');
  assert.equal(counts.folders, foldersCallsBefore, 'typing must not re-read folders');

  // Pagination: Next -> Previous
  const pageButton = label => host.querySelectorAll('button').find(btn => btn.textContent === label);
  pageButton('下一页').click();
  await settle();
  assert.deepEqual(
    panel.recordsContainer.querySelectorAll('.settings-row strong').map(n => n.textContent),
    ['alpha-21', 'alpha-22', 'alpha-23', 'alpha-24'],
  );
  assertNonVocabPreserved('after next page');

  pageButton('上一页').click();
  await settle();
  assert.equal(panel.recordsContainer.querySelectorAll('.settings-row strong').length, 20);
  assert.equal(panel.recordsContainer.querySelectorAll('.settings-row strong')[0].textContent, 'alpha-01');
  assertNonVocabPreserved('after previous page');

  // Switch paper filter
  paper.value = 'Paper Two';
  paper.dispatchEvent(new Event('change'));
  assertNonVocabPreserved('after paper change');

  // Clear search to see Paper Two row, then delete it
  search.value = '';
  search.dispatchEvent(new Event('input'));
  assert.deepEqual(
    panel.recordsContainer.querySelectorAll('.settings-row strong').map(n => n.textContent),
    ['beta-01'],
  );
  const deleteBtn = panel.recordsContainer.querySelectorAll('.settings-row button').find(b => b.textContent === '删除记录');
  deleteBtn.click();
  await settle();
  assert.deepEqual(panel.recordsContainer.querySelectorAll('.settings-row strong').map(n => n.textContent), []);
  assertNonVocabPreserved('after deleting record');

  // Toggle Anki context key checkbox
  ankiToggle.checked = true;
  ankiToggle.dispatchEvent(new Event('change'));
  assertNonVocabPreserved('after toggling Anki checkbox');

  assert.equal(tracked.listCalls, 0, 'no vocab interaction may ever call list()');
  assert.equal(counts.sources, sourcesCallsBefore, 'no vocab interaction may call sources()');
  assert.equal(counts.folders, foldersCallsBefore, 'no vocab interaction may call folders()');

  // Ensure JSON.stringify never serialized an array of vocabulary record objects
  for (const call of stringifySpy.mock.calls) {
    const arg = call.arguments[0];
    if (Array.isArray(arg)) {
      const hasVocabRowArray = arg.some(item => Array.isArray(item) && item.some(el => el && typeof el === 'object' && 'headwords' in el));
      assert.equal(hasVocabRowArray, false, 'vocab signature must never include full rows');
    }
  }
  t.mock.restoreAll();

  // Also verify dictionaryList fallback mode (when sources/onSources omitted) preserves child identity
  const legacyDictPanel = mountPanel({ rows: rows.slice(0, 5), useQuery: true, withSources: false });
  const initialDictChildren = legacyDictPanel.dictionaryListContainer.children.slice();
  assert.ok(initialDictChildren.length > 0);
  const s2 = legacyDictPanel.host.querySelector('input[type="search"][data-vocab-search]');
  s2.value = 'alpha-01';
  s2.dispatchEvent(new Event('input'));
  assert.ok(legacyDictPanel.dictionaryListContainer.children[0] === initialDictChildren[0], 'dictionaryList child identity');
});

test('Stage 3B: paperSelect does not redraw options while typing search terms in the same revision, and updates when titles change', async () => {
  const rows = [
    vocabRow('r1', 'network', { title: 'Paper A' }),
    vocabRow('r2', 'gradient', { title: 'Paper B' }),
  ];
  const panel = mountPanel({ rows, useQuery: true });
  const { host, tracked, refresh } = panel;
  const search = host.querySelector('input[type="search"][data-vocab-search]');
  const paper = host.querySelector('select[data-vocab-paper]');

  const initialOptions = paper.children.slice();
  assert.deepEqual(initialOptions.map(o => o.value), ['', 'Paper A', 'Paper B']);

  for (const query of ['net', 'grad', 'zzz', '']) {
    search.value = query;
    search.dispatchEvent(new Event('input'));
    assert.equal(paper.children.length, initialOptions.length);
    initialOptions.forEach((opt, i) => assert.ok(paper.children[i] === opt, `option[${i}] must not redraw for search "${query}"`));
  }

  // External vocab update adding a new paper title redraws paperSelect
  tracked.vocabulary.save([...rows, vocabRow('r3', 'tensor', { title: 'Paper C' })]);
  refresh();
  assert.deepEqual(paper.children.map(o => o.value), ['', 'Paper A', 'Paper B', 'Paper C']);

  // Select Paper C, delete its only record -> Paper C option stays while selected; clearing selection drops it
  paper.value = 'Paper C';
  paper.dispatchEvent(new Event('change'));
  const deleteBtn = panel.recordsContainer.querySelectorAll('.settings-row button').find(b => b.textContent === '删除记录');
  deleteBtn.click();
  await settle();
  assert.equal(paper.value, 'Paper C');
  assert.deepEqual(paper.children.map(o => o.value), ['', 'Paper A', 'Paper B', 'Paper C']);

  paper.value = '';
  paper.dispatchEvent(new Event('change'));
  assert.deepEqual(paper.children.map(o => o.value), ['', 'Paper A', 'Paper B']);
});

test('Stage 3B: filtered export labels, option forwarding, Anki uniqueContextKey toggle, and bilingual switching', async () => {
  const rows = [
    vocabRow('r1', 'network', { definition: '网络', title: 'Paper A' }),
    vocabRow('r2', 'neural', { definition: '神经', title: 'Paper A' }),
    vocabRow('r3', 'gradient', { definition: '梯度', title: 'Paper B' }),
  ];
  const panel = mountPanel({ rows, useQuery: true });
  const { host, exportCalls, store, refresh } = panel;

  const search = host.querySelector('input[type="search"][data-vocab-search]');
  const paper = host.querySelector('select[data-vocab-paper]');
  const csvBtn = host.querySelector('button[data-vocab-export="csv"]');
  const ankiBtn = host.querySelector('button[data-vocab-export="anki"]');
  const ankiToggle = host.querySelector('input[type="checkbox"][data-vocab-anki-context-key]');

  assert.ok(csvBtn && ankiBtn && ankiToggle);
  assert.equal(ankiToggle.checked, false, 'Anki uniqueContextKey toggle must default to false');
  assert.match(ankiToggle.closest('label').textContent, /Anki 导出按文献\/页码区分同词卡片/);

  // Unfiltered default labels
  assert.equal(csvBtn.textContent, '导出 CSV…');
  assert.equal(ankiBtn.textContent, '导出 Anki TSV…');

  csvBtn.click();
  await settle();
  ankiBtn.click();
  await settle();
  assert.deepEqual(exportCalls, [
    ['csv', { search: '', title: '', uniqueContextKey: false }],
    ['anki', { search: '', title: '', uniqueContextKey: false }],
  ]);

  // Apply search filter -> button labels show filtered count
  search.value = 'ne';
  search.dispatchEvent(new Event('input'));
  assert.equal(csvBtn.textContent, '导出筛选 CSV（2 条）…');
  assert.equal(ankiBtn.textContent, '导出筛选 Anki TSV（2 条）…');

  // Combine paper filter + check Anki context key toggle
  paper.value = 'Paper A';
  paper.dispatchEvent(new Event('change'));
  ankiToggle.checked = true;
  ankiToggle.dispatchEvent(new Event('change'));

  ankiBtn.click();
  await settle();
  assert.deepEqual(exportCalls.at(-1), ['anki', { search: 'ne', title: 'Paper A', uniqueContextKey: true }]);

  csvBtn.click();
  await settle();
  assert.deepEqual(exportCalls.at(-1), ['csv', { search: 'ne', title: 'Paper A', uniqueContextKey: true }]);

  // Live switch to en-US while filter is active
  store.set('uiLanguage', 'en-US');
  refresh();
  assert.match(ankiToggle.closest('label').textContent, /Distinguish same-word Anki cards by publication\/page/);
  assert.equal(csvBtn.textContent, 'Export filtered CSV (2)…');
  assert.equal(ankiBtn.textContent, 'Export filtered Anki TSV (2)…');

  // Deleting a matching record updates the filtered export button counts immediately
  const deleteMatching = panel.recordsContainer.querySelectorAll('.settings-row button').find(b => b.textContent === 'Delete');
  deleteMatching.click();
  await settle();
  assert.equal(csvBtn.textContent, 'Export filtered CSV (1)…');
  assert.equal(ankiBtn.textContent, 'Export filtered Anki TSV (1)…');

  // Clear filters via search event in en-US -> restores default unfiltered English labels
  search.value = '';
  search.dispatchEvent(new Event('search'));
  paper.value = '';
  paper.dispatchEvent(new Event('change'));
  assert.equal(csvBtn.textContent, 'Export CSV…');
  assert.equal(ankiBtn.textContent, 'Export Anki TSV…');
});

test('Stage 3B: legacy list()-only mock store continues to search, paginate, delete and export without rebuilding non-vocab DOM', async () => {
  const rows = Array.from({ length: 22 }, (_, i) => vocabRow(`l-${i}`, `word-${String(i + 1).padStart(2, '0')}`, {
    title: i < 21 ? 'Legacy Paper' : 'Other Paper',
  }));
  const panel = mountPanel({ rows, useQuery: false });
  const { host, exportCalls, sourceListContainer, recordsContainer } = panel;
  const initialSourceChild = sourceListContainer.children[0];

  const search = host.querySelector('input[type="search"][data-vocab-search]');
  const paper = host.querySelector('select[data-vocab-paper]');
  const csvBtn = host.querySelector('button[data-vocab-export="csv"]');
  const ankiBtn = host.querySelector('button[data-vocab-export="anki"]');
  const ankiToggle = host.querySelector('input[type="checkbox"][data-vocab-anki-context-key]');

  // Pagination on legacy store
  const nextBtn = () => host.querySelectorAll('button').find(btn => btn.textContent === '下一页');
  nextBtn().click();
  await settle();
  assert.deepEqual(recordsContainer.querySelectorAll('.settings-row strong').map(n => n.textContent), ['word-21', 'word-22']);
  assert.ok(sourceListContainer.children[0] === initialSourceChild, 'sourceList must not redraw on pagination');

  // Filter by paper + search
  paper.value = 'Legacy Paper';
  paper.dispatchEvent(new Event('change'));
  search.value = 'word-21';
  search.dispatchEvent(new Event('input'));
  assert.deepEqual(recordsContainer.querySelectorAll('.settings-row strong').map(n => n.textContent), ['word-21']);
  assert.equal(csvBtn.textContent, '导出筛选 CSV（1 条）…');

  ankiToggle.checked = true;
  ankiToggle.dispatchEvent(new Event('change'));
  ankiBtn.click();
  await settle();
  assert.deepEqual(exportCalls.at(-1), ['anki', { search: 'word-21', title: 'Legacy Paper', uniqueContextKey: true }]);
  assert.ok(sourceListContainer.children[0] === initialSourceChild, 'sourceList must not redraw on export/filter');
});

test('Stage 3B: full refresh isolates settings domain from vocabulary domain', () => {
  const rows = [vocabRow('r1', 'network', { title: 'Paper A' })];
  const panel = mountPanel({ rows, useQuery: true });
  const { refresh, tracked, currentFolders, sourceListContainer, folderListContainer, recordsContainer } = panel;

  const initialSourceChild = sourceListContainer.children[0];
  const initialRecordRow = recordsContainer.querySelector('.settings-row');

  // Mutate ONLY folders (non-vocab settings) and refresh -> vocab records stay untouched
  currentFolders.push('/extra-dict');
  refresh();
  assert.equal(folderListContainer.children.length, 2);
  assert.ok(recordsContainer.querySelector('.settings-row') === initialRecordRow, 'unchanged vocab must not redraw on settings change');

  // Mutate ONLY vocabulary (new revision) and refresh -> sourceList and folderList stay untouched
  const folderChildrenAfter = folderListContainer.children.slice();
  const sourceChildAfter = sourceListContainer.children[0];
  tracked.vocabulary.save([...rows, vocabRow('r2', 'gradient', { title: 'Paper A' })]);
  refresh();
  assert.equal(recordsContainer.querySelectorAll('.settings-row').length, 2);
  assert.ok(sourceListContainer.children[0] === sourceChildAfter, 'unchanged sourceList must not redraw on vocab change');
  folderChildrenAfter.forEach((child, i) => assert.ok(folderListContainer.children[i] === child, 'unchanged folderList must not redraw on vocab change'));
  assert.ok(initialSourceChild !== null);
});

/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { renderSelectionTools } from '../src/selection-menu.js';
import { popupCSS } from '../src/appearance.js';
import { mountEnhancements } from '../src/preferences-panel.js';
import { preferencesCSS } from '../src/preferences-appearance.js';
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

test('Task 5.4B: renderSelectionTools renders attach-comment toggle, forwards { attachComment }, keeps 2-arg compatibility, and respects pointerdown and readOnly', async () => {
  const doc = makeDoc();
  const target = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  target.className = 'selection-tools';
  doc.body.append(target);

  const toggled = [];
  const addCalls = [];
  const statuses = [];
  renderSelectionTools(doc, target, {
    color: '#2ea8e5',
    setColor() {},
    attachComment: false,
    setAttachComment: value => toggled.push(value),
    add: async (type, color, options) => { addCalls.push([type, color, options]); },
    onStatus: message => statuses.push(message),
  });

  const actionButtons = target.querySelectorAll('.annotation-actions button');
  assert.equal(actionButtons.length, 2, '.annotation-actions must still contain only the 2 action buttons');
  const toggleLabel = target.querySelector('.annotation-comment-toggle');
  assert.ok(toggleLabel, 'compact attach-comment label must be rendered');
  assert.equal(toggleLabel.tagName.toLowerCase(), 'label');
  assert.match(toggleLabel.textContent, /附带释义/);

  const checkbox = toggleLabel.querySelector('input[type="checkbox"]');
  assert.ok(checkbox, 'attach-comment checkbox must exist');
  assert.equal(checkbox.checked, false);
  assert.equal(checkbox.disabled, false);

  // pointerdown on checkbox, label, or its span must NOT preventDefault (so native checkbox click works)
  const labelChild = toggleLabel.children.find(child => child !== checkbox) || toggleLabel;
  for (const node of [checkbox, toggleLabel, labelChild]) {
    const ev = new Event('pointerdown', { cancelable: true });
    Object.defineProperty(ev, 'target', { value: node });
    target.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, false, `pointerdown on ${node.tagName} must not be prevented`);
  }

  // pointerdown on action buttons, color swatches, or toolbar background MUST still preventDefault to preserve PDF selection
  for (const node of [actionButtons[0], target.querySelector('.annotation-color'), target]) {
    const ev = new Event('pointerdown', { cancelable: true });
    Object.defineProperty(ev, 'target', { value: node });
    target.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true, `pointerdown on ${node.tagName} must be prevented to preserve PDF selection`);
  }

  // Toggle checkbox on and click highlight
  checkbox.checked = true;
  checkbox.dispatchEvent(new Event('change'));
  assert.deepEqual(toggled, [true]);

  actionButtons[0].click();
  await settle();
  assert.deepEqual(addCalls, [['highlight', '#2ea8e5', { attachComment: true }]]);
  assert.equal(statuses.at(-1), '已保存高亮批注');
  assert.equal(checkbox.disabled, true, 'checkbox should be disabled after annotation is saved');

  // Failing save re-enables actions and checkbox, and toggling off passes { attachComment: false }
  const target2 = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  let failOnce = true;
  const calls2 = [];
  renderSelectionTools(doc, target2, {
    color: '#ffd400',
    setColor() {},
    attachComment: true,
    setAttachComment: value => toggled.push(value),
    add: async (type, color, options) => {
      calls2.push([type, color, options]);
      if (failOnce) { failOnce = false; throw new Error('暂不可用'); }
    },
    onStatus() {},
  });
  const cb2 = target2.querySelector('.annotation-comment-toggle input[type="checkbox"]');
  const btns2 = target2.querySelectorAll('.annotation-actions button');
  assert.equal(cb2.checked, true);
  btns2[1].click();
  await settle();
  assert.equal(cb2.disabled, false, 'checkbox must re-enable after failed save');
  cb2.checked = false;
  cb2.dispatchEvent(new Event('change'));
  btns2[1].click();
  await settle();
  assert.deepEqual(calls2, [
    ['underline', '#ffd400', { attachComment: true }],
    ['underline', '#ffd400', { attachComment: false }],
  ]);

  // Legacy 2-arg caller without attachComment/setAttachComment continues to work
  const legacyTarget = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  const legacyCalls = [];
  renderSelectionTools(doc, legacyTarget, {
    color: '#5fb236',
    setColor() {},
    add: async (type, color) => { legacyCalls.push([type, color]); },
    onStatus() {},
  });
  legacyTarget.querySelectorAll('.annotation-actions button')[0].click();
  await settle();
  assert.deepEqual(legacyCalls, [['highlight', '#5fb236']]);

  // Read-only mode disables checkbox along with buttons
  const roTarget = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  renderSelectionTools(doc, roTarget, {
    color: '#ffd400',
    setColor() {},
    readOnly: true,
    attachComment: true,
    setAttachComment() {},
    add: async () => {},
    onStatus() {},
  });
  assert.equal(roTarget.querySelector('.annotation-comment-toggle input[type="checkbox"]').disabled, true);
  assert.ok(roTarget.querySelectorAll('.annotation-actions button').every(btn => btn.disabled));

  assert.match(popupCSS, /\.annotation-comment-toggle\b/);
});

function mountTestPreferences({ store = new Map(), rows = [], writes = [] } = {}) {
  const doc = makeDoc();
  const host = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  host.setAttribute('id', 'local-mdx-enhancements');
  doc.body.append(host);
  let records = rows.slice();
  const refresh = mountEnhancements({ document: doc }, {
    get: key => store.get(key),
    set: (key, value) => { writes.push([key, value]); store.set(key, value); },
    vocabulary: {
      list: () => records,
      remove: id => { records = records.filter(row => row.id !== id); },
    },
    dictionaries: () => [],
    folders: () => [],
    sources: () => [defaultOnlineSource('google')],
    onSources: () => {},
  });
  return { doc, host, refresh, store, writes, setRows: next => { records = next.slice(); } };
}

test('Task 5.4B: mountEnhancements exposes noteMergeMode and annotationIncludeComment controls synced with fields', () => {
  const store = new Map();
  const writes = [];
  const { doc, host, refresh } = mountTestPreferences({ store, writes });

  const noteMergeMode = host.querySelector('[data-setting="noteMergeMode"]');
  const includeComment = host.querySelector('[data-setting="annotationIncludeComment"]');
  assert.ok(noteMergeMode, 'noteMergeMode select must exist');
  assert.ok(includeComment, 'annotationIncludeComment select must exist');

  assert.match(noteMergeMode.closest('label').textContent, /写入文献笔记方式/);
  assert.deepEqual(noteMergeMode.querySelectorAll('option').map(o => o.value), ['merge', 'separate']);
  assert.equal(noteMergeMode.value, 'merge');

  assert.match(includeComment.closest('label').textContent, /高亮\/下划线默认附带释义/);
  assert.deepEqual(includeComment.querySelectorAll('option').map(o => o.value), ['false', 'true']);
  assert.equal(includeComment.value, 'false');

  noteMergeMode.value = 'separate';
  noteMergeMode.dispatchEvent(new Event('change'));
  includeComment.value = 'true';
  includeComment.dispatchEvent(new Event('change'));
  assert.deepEqual(writes, [['noteMergeMode', 'separate'], ['annotationIncludeComment', true]]);

  store.set('noteMergeMode', 'merge');
  store.set('annotationIncludeComment', false);
  refresh();
  assert.equal(noteMergeMode.value, 'merge');
  assert.equal(includeComment.value, 'false');

  // Respects activeElement guard during refresh
  doc.activeElement = noteMergeMode;
  store.set('noteMergeMode', 'separate');
  refresh();
  assert.equal(noteMergeMode.value, 'merge');
  doc.activeElement = null;
  refresh();
  assert.equal(noteMergeMode.value, 'separate');
});

const vocabRow = (id, word, { headwords = [word], definition = '释义', title, sentence = '', pageIndex = 0 } = {}) => ({
  id,
  word,
  headwords,
  dictionaries: ['Dict'],
  definition,
  context: { ...(title === undefined ? {} : { title }), sentence, pageIndex },
});

test('Task 5.4B: vocabulary filters search word/headwords/definition/sentence/title, filter by paper, and display match count and empty prompt', () => {
  const rows = [
    vocabRow('r1', 'network', { headwords: ['network', 'networked'], definition: '网络；互连系统', title: 'Attention Is All You Need', sentence: 'Self-attention connects positions.' }),
    vocabRow('r2', 'research', { headwords: ['research', 'researched'], definition: '研究；调查', title: 'Attention Is All You Need', sentence: 'Empirical ablation study results.' }),
    vocabRow('r3', 'gradient', { headwords: ['gradient'], definition: '梯度；变化率', title: 'Deep Residual Learning', sentence: 'Skip connections preserve signal flow.' }),
    vocabRow('r4', 'lemma', { headwords: ['lemmata'], definition: '词元；引理', sentence: 'Manual lookup without paper title.' }),
  ];
  const { host } = mountTestPreferences({ rows });

  const filterBar = host.querySelector('.vocabulary-filters');
  assert.ok(filterBar, '.vocabulary-filters container must exist');
  const search = filterBar.querySelector('input[type="search"][data-vocab-search]');
  const paper = filterBar.querySelector('select[data-vocab-paper]');
  assert.ok(search, 'search input[type="search"][data-vocab-search] must exist');
  assert.equal(search.placeholder, '搜索单词、释义或文献…');
  assert.ok(search.getAttribute('aria-label'), 'search input must have aria-label');
  assert.ok(paper, 'paper select[data-vocab-paper] must exist');
  assert.ok(paper.getAttribute('aria-label'), 'paper select must have aria-label');

  assert.deepEqual(
    paper.querySelectorAll('option').map(o => [o.value, o.textContent]),
    [
      ['', '全部文献'],
      ['Attention Is All You Need', 'Attention Is All You Need'],
      ['Deep Residual Learning', 'Deep Residual Learning'],
    ],
  );

  const visibleWords = () => host.querySelectorAll('.settings-row strong').map(node => node.textContent);
  const countText = () => host.querySelector('.settings-count').textContent;

  // Unfiltered keeps exact original format
  assert.equal(countText(), '共 4 条；显示 1-4 条');
  assert.deepEqual(visibleWords(), ['network', 'research', 'gradient', 'lemma']);

  // Match by word (case-insensitive)
  search.value = 'NETW';
  search.dispatchEvent(new Event('input'));
  assert.equal(countText(), '匹配 1 / 共 4 条');
  assert.deepEqual(visibleWords(), ['network']);

  // Match by headwords
  search.value = 'LEMMATA';
  search.dispatchEvent(new Event('input'));
  assert.equal(countText(), '匹配 1 / 共 4 条');
  assert.deepEqual(visibleWords(), ['lemma']);

  // Match by definition
  search.value = '梯度';
  search.dispatchEvent(new Event('input'));
  assert.equal(countText(), '匹配 1 / 共 4 条');
  assert.deepEqual(visibleWords(), ['gradient']);

  // Match by context.sentence
  search.value = 'ablation';
  search.dispatchEvent(new Event('input'));
  assert.equal(countText(), '匹配 1 / 共 4 条');
  assert.deepEqual(visibleWords(), ['research']);

  // Match by context.title
  search.value = 'residual';
  search.dispatchEvent(new Event('input'));
  assert.equal(countText(), '匹配 1 / 共 4 条');
  assert.deepEqual(visibleWords(), ['gradient']);

  // No match shows friendly empty message and 匹配 0 / 共 4 条
  search.value = 'nonexistent-xyz';
  search.dispatchEvent(new Event('input'));
  assert.equal(countText(), '匹配 0 / 共 4 条');
  assert.deepEqual(visibleWords(), []);
  const emptyPrompt = host.querySelectorAll('.settings-empty').at(-1).textContent;
  assert.match(emptyPrompt, /没有匹配/);

  // Clear search restores all rows
  search.value = '';
  search.dispatchEvent(new Event('input'));
  assert.equal(countText(), '共 4 条；显示 1-4 条');
  assert.deepEqual(visibleWords(), ['network', 'research', 'gradient', 'lemma']);

  // Filter by paper title
  paper.value = 'Attention Is All You Need';
  paper.dispatchEvent(new Event('change'));
  assert.equal(countText(), '匹配 2 / 共 4 条');
  assert.deepEqual(visibleWords(), ['network', 'research']);

  // Combine paper + search
  search.value = '调查';
  search.dispatchEvent(new Event('input'));
  assert.equal(countText(), '匹配 1 / 共 4 条');
  assert.deepEqual(visibleWords(), ['research']);

  // Reset both restores all rows
  search.value = '';
  search.dispatchEvent(new Event('input'));
  paper.value = '';
  paper.dispatchEvent(new Event('change'));
  assert.equal(countText(), '共 4 条；显示 1-4 条');
  assert.equal(visibleWords().length, 4);

  assert.match(preferencesCSS, /\.vocabulary-filters\b/);
  assert.match(preferencesCSS, /input\[type="search"\]/);
});

test('Task 5.4B: vocabulary pagination resets on filter change and preserves active filter across paging and deletions', async () => {
  const rows = [
    ...Array.from({ length: 22 }, (_, i) => vocabRow(`p1-${i}`, `alpha-${String(i + 1).padStart(2, '0')}`, {
      definition: '第一篇定义',
      title: 'Paper One',
    })),
    vocabRow('p2-0', 'beta-01', { definition: '第二篇定义', title: 'Paper Two' }),
  ];
  const { host } = mountTestPreferences({ rows });
  const search = host.querySelector('input[type="search"][data-vocab-search]');
  const paper = host.querySelector('select[data-vocab-paper]');
  const visibleWords = () => host.querySelectorAll('.settings-row strong').map(node => node.textContent);
  const countText = () => host.querySelector('.settings-count').textContent;
  const pageButton = label => host.querySelectorAll('button').find(btn => btn.textContent === label);

  // Filter to Paper One (22 items -> 2 pages)
  paper.value = 'Paper One';
  paper.dispatchEvent(new Event('change'));
  assert.match(countText(), /匹配 22 \/ 共 23 条/);
  assert.equal(visibleWords().length, 20);
  assert.equal(visibleWords()[0], 'alpha-01');

  // Go to page 2 while keeping paper filter
  pageButton('下一页').click();
  await settle();
  assert.equal(paper.value, 'Paper One');
  assert.deepEqual(visibleWords(), ['alpha-21', 'alpha-22']);
  assert.match(countText(), /匹配 22 \/ 共 23 条/);

  // Delete one item on page 2 -> filter remains active, still on page 2 with 1 remaining item
  const deleteButtons = () => host.querySelectorAll('.settings-row button').filter(btn => btn.textContent === '删除记录');
  deleteButtons()[0].click();
  await settle();
  assert.equal(paper.value, 'Paper One');
  assert.deepEqual(visibleWords(), ['alpha-22']);
  assert.match(countText(), /匹配 21 \/ 共 22 条/);

  // Delete the remaining item on page 2 -> offset clamps back to page 1, filter remains active
  deleteButtons()[0].click();
  await settle();
  assert.equal(paper.value, 'Paper One');
  assert.equal(visibleWords().length, 20);
  assert.equal(visibleWords()[0], 'alpha-01');
  assert.match(countText(), /匹配 20 \/ 共 21 条/);

  // Go to page 2 on unfiltered list, then type search -> offset resets to 0
  paper.value = '';
  paper.dispatchEvent(new Event('change'));
  pageButton('下一页').click();
  await settle();
  assert.deepEqual(visibleWords(), ['beta-01']);

  search.value = 'alpha-01';
  search.dispatchEvent(new Event('input'));
  assert.deepEqual(visibleWords(), ['alpha-01']);
  assert.equal(countText(), '匹配 1 / 共 21 条');

  // Filter to Paper Two (single item) and delete it -> filter stays set and shows 0 matches
  search.value = '';
  search.dispatchEvent(new Event('input'));
  paper.value = 'Paper Two';
  paper.dispatchEvent(new Event('change'));
  assert.deepEqual(visibleWords(), ['beta-01']);
  deleteButtons()[0].click();
  await settle();
  assert.equal(paper.value, 'Paper Two');
  assert.equal(countText(), '匹配 0 / 共 20 条');
  assert.deepEqual(visibleWords(), []);
});

test('Task 5.4B: interface-preview syncs multi-paper vocabulary, new controls, attach-comment toggle, and bundles with zero speex/wasm', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const previewSource = await readFile(path.join(root, 'examples/interface-preview.js'), 'utf8');
  assert.match(previewSource, /noteMergeMode/);
  assert.match(previewSource, /annotationIncludeComment/);
  assert.match(previewSource, /attachComment/);
  assert.match(previewSource, /setAttachComment/);

  const titles = new Set([...previewSource.matchAll(/title:\s*'([^']+)'/g)].map(match => match[1]));
  const sampleIds = [...previewSource.matchAll(/id:\s*'sample[^']*'/g)];
  assert.ok(sampleIds.length >= 3, `expected >= 3 sample vocabulary records, found ${sampleIds.length}`);
  assert.ok(titles.size >= 2, `expected >= 2 distinct paper titles in preview records, found ${titles.size}`);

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
  assert.ok(result.outputFiles[0].text.includes('annotation-comment-toggle'));
  assert.ok(result.outputFiles[0].text.includes('data-vocab-search'));
  assert.ok(result.outputFiles[0].text.includes('data-vocab-paper'));
});

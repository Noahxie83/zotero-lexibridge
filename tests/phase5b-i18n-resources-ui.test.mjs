/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ONLINE_ENGINE_CATALOG,
  ONLINE_ENGINE_IDS,
  defaultOnlineSource,
  onlineEngine,
  onlineEngineName,
  onlineEngineDisclosure,
} from '../src/online-engine-catalog.js';
import { ANNOTATION_COLORS, renderSelectionTools } from '../src/selection-menu.js';
import { mountEnhancements, sanitizeDiagnosticText, formatResourceDiagnosticsSummary } from '../src/preferences-panel.js';
import { createPreferencesController } from '../src/preferences-controller.js';
import { createPopupController } from '../src/popup-controller.js';
import { createI18n } from '../src/i18n.js';
import { api, makeDictionary } from './fixtures.mjs';
import { formatFS } from './format-fixtures.mjs';

const HAN = /[\u4e00-\u9fff]/;
const descendants = node => [node, ...(node.children || []).flatMap(descendants)];

function matchesSimple(node, simple) {
  let rest = simple.trim();
  if (!rest) return false;
  const tagMatch = rest.match(/^[a-z0-9-]+/i);
  if (tagMatch) {
    const nodeTag = String(node.localName || node.tagName || '').toLowerCase();
    if (nodeTag !== tagMatch[0].toLowerCase()) return false;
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
  childNodes = [];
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
  #text = '';

  constructor(doc, tag) {
    super();
    this.ownerDocument = doc;
    this.tagName = tag;
    this.localName = tag.startsWith('#') ? undefined : tag.replace(/^html:/i, '').toLowerCase();
    this.nodeType = tag === '#text' ? 3 : 1;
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
  get nodeValue() { return this.#text; }
  set nodeValue(value) { this.#text = String(value); }

  _syncChildNodes() { this.childNodes = this.children.slice(); }

  _detach(node) {
    if (node.parentNode) {
      const idx = node.parentNode.children.indexOf(node);
      if (idx >= 0) node.parentNode.children.splice(idx, 1);
      node.parentNode._syncChildNodes();
    }
    node.parentNode = this;
  }

  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        const text = this.ownerDocument.createTextNode(node);
        this._detach(text);
        this.children.push(text);
      } else {
        this._detach(node);
        this.children.push(node);
      }
    }
    this._syncChildNodes();
  }
  appendChild(node) { this.append(node); return node; }
  prepend(...nodes) {
    for (const node of [...nodes].reverse()) {
      this._detach(node);
      this.children.unshift(node);
    }
    this._syncChildNodes();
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
    this._syncChildNodes();
  }
  remove() {
    if (this.parentNode) {
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode._syncChildNodes();
      this.parentNode = null;
    }
    this.isConnected = false;
  }
  get textContent() { return this.#text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.#text = String(value); }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'id') this.id = String(value);
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[key] = String(value);
    }
  }
  getAttribute(name) {
    if (Object.hasOwn(this.attributes, name)) return this.attributes[name];
    if (name === 'id' && this.id) return this.id;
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
  focus() { this.focused++; this.ownerDocument.activeElement = this; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}

function makeDoc({ clipboard } = {}) {
  const win = Object.assign(new EventTarget(), {
    innerWidth: 1000, innerHeight: 800,
    setTimeout, clearTimeout, setInterval, clearInterval,
    navigator: clipboard ? { clipboard } : {},
  });
  const doc = Object.assign(new EventTarget(), { defaultView: win, activeElement: null });
  doc.createElementNS = (_, tag) => {
    const el = new DomNode(doc, tag);
    el.style.setProperty = (k, v) => { el.style[k] = v; };
    return el;
  };
  doc.createDocumentFragment = () => new DomNode(doc, '#fragment');
  doc.createTextNode = text => {
    const node = new DomNode(doc, '#text');
    node.nodeValue = text;
    return node;
  };
  doc.body = new DomNode(doc, 'body');
  doc.head = new DomNode(doc, 'head');
  doc.documentElement = new DomNode(doc, 'html');
  doc.getElementById = id => descendants(doc.body).find(node => node.id === id || node.getAttribute('id') === id) || null;
  win.document = doc;
  return { doc, win };
}

function buildStaticPreferencesDom(doc, { xulPrefix = false } = {}) {
  const el = (tag, text, attrs = {}) => {
    const node = doc.createElementNS('http://www.w3.org/1999/xhtml', xulPrefix ? `html:${tag}` : tag);
    if (xulPrefix) {
      node.tagName = `html:${tag}`;
      node.localName = tag.toLowerCase();
    }
    if (text) node.textContent = text;
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k === 'id') node.id = v;
      else if (k === 'value') node.value = v;
      else node.setAttribute(k, v);
    }
    return node;
  };
  const labelWithControl = (className, control, text, before = false) => {
    const label = el('label', '', { class: className });
    if (before) label.append(doc.createTextNode(text), control);
    else label.append(control, doc.createTextNode(text));
    return label;
  };
  const root = el('div', '', { class: 'dictionary-settings' });
  root.append(
    el('h2', 'LexiBridge · 词译桥'),
    el('p', '添加本地词典，在阅读中查询、听发音和记录生词；也可选择开启实验性在线翻译。', { class: 'settings-intro' }),
  );
  const s1 = el('section', '', { class: 'settings-section' });
  const selMenu = el('select', '', { id: 'local-mdx-selection-menu' });
  selMenu.append(el('option', '插件查词与批注菜单', { value: 'integrated' }), el('option', 'Zotero 自带菜单', { value: 'native' }));
  const help1 = el('details', '', { class: 'settings-help' });
  help1.append(
    el('summary', '划选与批注说明'),
    el('p', '说明1'), el('p', '说明2'), el('p', '说明3'), el('p', '说明4'),
  );
  s1.append(
    el('h3', '查词方式'),
    labelWithControl('settings-toggle', el('input', '', { id: 'local-mdx-enabled', type: 'checkbox' }), '启用查词与翻译（总开关）'),
    labelWithControl('settings-toggle', el('input', '', { id: 'local-mdx-click-enabled', type: 'checkbox' }), '点击单词后自动查询'),
    labelWithControl('settings-toggle', el('input', '', { id: 'local-mdx-selection-enabled', type: 'checkbox' }), '划选单词或词组后自动查询'),
    labelWithControl('settings-field', selMenu, '划选菜单', true),
    help1,
  );
  const s2 = el('section', '', { class: 'settings-section' });
  const actions2 = el('div', '', { class: 'settings-actions' });
  actions2.append(
    el('button', '选择词典文件夹…', { id: 'local-mdx-choose', type: 'button' }),
    el('button', '选择词典文件…', { id: 'local-mdx-choose-file', type: 'button' }),
    el('button', '刷新词典列表', { id: 'local-mdx-refresh', type: 'button' }),
  );
  const help2 = el('details', '', { class: 'settings-help' });
  help2.append(el('summary', '支持的格式与索引'), el('p', '格式说明1'), el('p', '格式说明2'));
  s2.append(
    el('h3', '词典库'),
    el('p', '添加本地词典目录，选择当前词典；可查询当前词典、依次回退，或联合查询。', { class: 'settings-help' }),
    actions2,
    el('p', '', { id: 'local-mdx-folder', class: 'settings-path' }),
    labelWithControl('settings-field', el('select', '', { id: 'local-mdx-select' }), '当前查询来源', true),
    el('p', '', { id: 'local-mdx-path', class: 'settings-path' }),
    el('p', '', { id: 'local-mdx-status' }),
    help2,
  );
  const s3 = el('section', '', { class: 'settings-section' });
  const qMode = el('select', '', { id: 'local-mdx-query-mode' });
  qMode.append(el('option', '当前来源', { value: 'single' }), el('option', '未命中时按顺序查其他来源', { value: 'fallback' }), el('option', '联合查询所有已启用来源', { value: 'all' }));
  const dMode = el('select', '', { id: 'local-mdx-mode' });
  dMode.append(el('option', '词典原有排版（样式、图片、字体与发音）', { value: 'original' }), el('option', '简洁文字排版', { value: 'text' }));
  const s3Grid = el('div', '', { class: 'settings-grid' });
  s3Grid.append(
    labelWithControl('settings-field', qMode, '查询范围', true),
    labelWithControl('settings-field', dMode, '显示方式', true),
  );
  s3.append(
    el('h3', '查询与显示'),
    labelWithControl('settings-toggle', el('input', '', { id: 'local-mdx-word-forms', type: 'checkbox' }), '原词未命中时尝试词形还原'),
    s3Grid,
  );
  const resDetails = el('details', '', { class: 'settings-section' });
  const resActions = el('div', '', { class: 'settings-actions' });
  resActions.append(
    el('button', '添加 MDD 文件 / 分卷…', { id: 'local-mdx-choose-mdd', type: 'button' }),
    el('button', '选择外置资源文件夹…', { id: 'local-mdx-choose-resource-folder', type: 'button' }),
    el('button', '恢复自动关联', { id: 'local-mdx-reset-resources', type: 'button' }),
  );
  resDetails.append(
    el('summary', '当前词典的配套资源'),
    el('p', '自动关联说明', { class: 'settings-help' }),
    resActions,
    el('p', '', { id: 'local-mdx-extra-mdd', class: 'settings-path' }),
    el('p', '', { id: 'local-mdx-resource-folder', class: 'settings-path' }),
    el('p', '', { id: 'local-mdx-resource-status' }),
    el('p', '资源选择按词典分别保存。', { class: 'settings-help' }),
  );
  const host = el('div', '', { id: 'local-mdx-enhancements' });
  root.append(s1, s2, s3, resDetails, host);
  if (xulPrefix) {
    const vbox = new DomNode(doc, 'vbox');
    vbox.append(root);
    doc.body.append(vbox);
  } else {
    doc.body.append(root);
  }
  return { root, host };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('Stage 5B: onlineEngineName and onlineEngineDisclosure localize all 5 engines while keeping zh-CN catalog compatibility', () => {
  const en = createI18n('en-US');
  const zh = createI18n('zh-CN');
  assert.deepEqual([...ONLINE_ENGINE_IDS], ['google', 'bing', 'youdao', 'mymemory', 'ai']);

  for (const id of ONLINE_ENGINE_IDS) {
    // Existing Chinese catalog fields remain intact for backward compatibility
    assert.equal(onlineEngineName(id), ONLINE_ENGINE_CATALOG[id].name);
    assert.equal(onlineEngineDisclosure(id), ONLINE_ENGINE_CATALOG[id].disclosure);
    assert.equal(onlineEngineName(id, zh), ONLINE_ENGINE_CATALOG[id].name);
    assert.equal(onlineEngineDisclosure(id, zh), ONLINE_ENGINE_CATALOG[id].disclosure);
    assert.equal(defaultOnlineSource(id).name, ONLINE_ENGINE_CATALOG[id].name);
    assert.match(onlineEngine(id).disclosure, /1200 字符/);

    // en-US localized names and disclosures contain zero Chinese characters
    const enName = onlineEngineName(id, en);
    const enDisclosure = onlineEngineDisclosure(id, en);
    assert.ok(enName.length > 0, `${id} en-US name must be non-empty`);
    assert.ok(enDisclosure.length > 0, `${id} en-US disclosure must be non-empty`);
    assert.doesNotMatch(enName, HAN, `${id} en-US name leaked Chinese: ${enName}`);
    assert.doesNotMatch(enDisclosure, HAN, `${id} en-US disclosure leaked Chinese: ${enDisclosure}`);
    assert.match(enDisclosure, /1,200 characters/i, `${id} en-US disclosure must mention 1,200 characters`);
  }
  assert.match(onlineEngineDisclosure('ai', en), /excluded from settings backups/i);
});

test('Stage 5B: en-US preferences panel and controller status fields have zero Chinese leakage across all 5 online sources and static controls', () => {
  const { doc, win } = makeDoc();
  const { root, host } = buildStaticPreferencesDom(doc);
  const prefs = new Map([['uiLanguage', 'en-US']]);
  let loadedResources = null;
  let currentPath = '';
  let currentFolder = '';
  let resourceConfig = {};

  const controller = createPreferencesController(
    {
      Zotero: { locale: 'en-US', Utilities: { Internal: { copyTextToClipboard() {} } } },
      IOUtils: {},
      ChromeUtils: {},
    },
    {
      isStopped: () => false,
      getPref: key => key === 'resources' ? JSON.stringify(resourceConfig) : prefs.get(key),
      setPref: (key, value) => prefs.set(key, value),
      getSecret: () => '',
      getSecretState: () => 'none',
      setSecret: () => {},
      getPath: () => currentPath,
      getFolder: () => currentFolder,
      getFolders: () => [],
      getMode: () => 'original',
      enabled: () => true,
      clickEnabled: () => true,
      selectionEnabled: () => true,
      integratedMenu: () => true,
      fillSelect: () => {},
      getStatus: () => '',
      getResources: () => loadedResources,
      configurations: () => resourceConfig,
      resourceOptions: () => resourceConfig[currentPath] || {},
      currentDictionaries: () => [],
      getSources: () => ONLINE_ENGINE_IDS.map(defaultOnlineSource),
      vocabulary: { list: () => [], remove: () => {} },
      log: err => { throw err; },
      updateUI: () => controller.refreshWindows(),
      setEnabled: () => {},
      selectSource: async () => true,
      selectDictionary: async () => true,
      loadDictionary: async () => {},
      scanLibrary: async () => [],
      beginLibraryImport: () => ({ selectionEpoch: 1, folderEpoch: 1, cancelled: () => false }),
      importVocabulary: async () => {},
      refreshResources: () => {},
      dismissAll: () => {},
      refreshMenus: () => {},
    },
  );

  controller.mountPreferences(win);

  // Check all 5 online source labels, disclosures and aria-labels in en-US
  for (const id of ONLINE_ENGINE_IDS) {
    const checkbox = host.querySelector(`input[data-source-id="online:${id}"]`);
    assert.ok(checkbox, `online:${id} checkbox must exist`);
    const label = checkbox.closest('label');
    assert.doesNotMatch(label.textContent, HAN, `online:${id} label leaked Chinese: ${label.textContent}`);
    const disclosure = doc.getElementById(`local-mdx-${id}-disclosure`);
    assert.ok(disclosure, `online:${id} disclosure must exist`);
    assert.doesNotMatch(disclosure.textContent, HAN, `online:${id} disclosure leaked Chinese: ${disclosure.textContent}`);
  }
  const sourceSection = host.querySelectorAll('.settings-section')
    .find(sec => sec.querySelector('h3')?.textContent === 'Query sources and order');
  assert.ok(sourceSection, 'Query sources and order section must exist in en-US');
  for (const btn of sourceSection.querySelectorAll('button')) {
    const aria = btn.getAttribute('aria-label') || '';
    assert.doesNotMatch(aria, HAN, `source button aria-label leaked Chinese: ${aria}`);
  }

  // Export/backup help and overall host text (excluding language endonym options in uiLanguage/targetLanguage)
  const languageOptions = new Set([
    ...host.querySelector('select[data-setting="uiLanguage"]').querySelectorAll('option'),
    ...host.querySelector('select[data-setting="targetLanguage"]').querySelectorAll('option'),
  ]);
  const nonEndonymText = node => {
    if (languageOptions.has(node) || node.localName === 'style') return '';
    if (node.tagName === '#text') return node.nodeValue;
    const parts = [];
    if (node.nodeValue) parts.push(node.nodeValue);
    for (const child of node.children || []) parts.push(nonEndonymText(child));
    return parts.join(' ');
  };
  assert.doesNotMatch(nonEndonymText(root), HAN, `en-US preferences page leaked Chinese:\n${nonEndonymText(root)}`);

  // Static status elements controlled by preferences-controller.js in en-US
  for (const id of ['local-mdx-path', 'local-mdx-folder', 'local-mdx-resource-folder', 'local-mdx-extra-mdd', 'local-mdx-resource-status']) {
    const text = doc.getElementById(id).textContent;
    assert.ok(text.length > 0, `${id} must have status text`);
    assert.doesNotMatch(text, HAN, `${id} leaked Chinese in en-US: ${text}`);
  }

  // Loaded resources status in en-US
  loadedResources = { archives: ['/d/a.mdd', '/d/b.mdd'] };
  controller.refreshWindows();
  const loadedEnText = doc.getElementById('local-mdx-resource-status').textContent;
  assert.match(loadedEnText, /2/);
  assert.doesNotMatch(loadedEnText, HAN, `loaded resource status leaked Chinese: ${loadedEnText}`);

  // Switching to zh-CN restores exact original Chinese status strings
  prefs.set('uiLanguage', 'zh-CN');
  loadedResources = null;
  controller.refreshWindows();
  assert.equal(doc.getElementById('local-mdx-path').textContent, '未选择词典');
  assert.equal(doc.getElementById('local-mdx-folder').textContent, '未选择文件夹');
  assert.equal(doc.getElementById('local-mdx-resource-folder').textContent, '使用词典同目录的资源');
  assert.equal(doc.getElementById('local-mdx-extra-mdd').textContent, '未手动添加分卷（同名 MDD 会自动关联）');
  assert.equal(doc.getElementById('local-mdx-resource-status').textContent, '查询时自动查找配套 MDD 和文件夹资源。');

  loadedResources = { archives: ['/d/a.mdd', '/d/b.mdd'] };
  controller.refreshWindows();
  assert.equal(doc.getElementById('local-mdx-resource-status').textContent, '已关联 2 个 MDD 文件，按需读取其中资源。');
});

test('Stage 5B: renderSelectionTools localizes all colors, labels, statuses and read-only notice in en-US while keeping zh-CN default compatibility', async () => {
  const { doc } = makeDoc();

  // 1. Default omitted i18n preserves exact zh-CN behavior
  const zhTarget = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  const zhStatuses = [];
  renderSelectionTools(doc, zhTarget, {
    color: '#ffd400',
    setColor() {},
    add: async () => {},
    onStatus: msg => zhStatuses.push(msg),
  });
  assert.deepEqual(
    zhTarget.querySelectorAll('.annotation-color').map(btn => btn.getAttribute('aria-label')),
    ANNOTATION_COLORS.map(([label]) => label),
  );
  assert.equal(zhTarget.querySelector('.annotation-comment-toggle span').textContent, '附带释义');
  assert.deepEqual(
    zhTarget.querySelectorAll('.annotation-actions button').map(btn => btn.textContent),
    ['高亮选区', '添加下划线'],
  );
  zhTarget.querySelectorAll('.annotation-actions button')[0].click();
  await settle();
  assert.equal(zhStatuses.at(-1), '已保存高亮批注');

  // 2. en-US i18n translates all 8 colors, toggle, action buttons, save/fail status, and read-only notice
  const en = createI18n('en-US');
  const enTarget = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  const enStatuses = [];
  let mode = 'highlight';
  renderSelectionTools(doc, enTarget, {
    color: '#ffd400',
    setColor() {},
    i18n: en,
    add: async type => {
      if (mode === 'fail') throw new Error('disk full');
      mode = type;
    },
    onStatus: msg => enStatuses.push(msg),
  });
  const enColors = enTarget.querySelectorAll('.annotation-color');
  assert.deepEqual(
    enColors.map(btn => btn.getAttribute('aria-label')),
    ['Yellow', 'Red', 'Green', 'Blue', 'Purple', 'Magenta', 'Orange', 'Gray'],
  );
  assert.deepEqual(
    enColors.map(btn => btn.title),
    ['Yellow', 'Red', 'Green', 'Blue', 'Purple', 'Magenta', 'Orange', 'Gray'],
  );
  assert.equal(enTarget.querySelector('.annotation-comment-toggle span').textContent, 'Include definition');
  assert.deepEqual(
    enTarget.querySelectorAll('.annotation-actions button').map(btn => btn.textContent),
    ['Highlight', 'Underline'],
  );
  assert.doesNotMatch(enTarget.textContent, HAN);

  // Failure status in en-US
  mode = 'fail';
  enTarget.querySelectorAll('.annotation-actions button')[0].click();
  await settle();
  assert.equal(enStatuses.at(-1), 'Failed to save annotation: disk full');
  assert.doesNotMatch(enStatuses.at(-1), HAN);

  // Highlight success in en-US
  mode = 'ok';
  enTarget.querySelectorAll('.annotation-actions button')[0].click();
  await settle();
  assert.equal(enStatuses.at(-1), 'Highlight saved');

  // Underline success in en-US
  const enUnderlineTarget = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  const underlineStatuses = [];
  renderSelectionTools(doc, enUnderlineTarget, {
    color: '#ffd400',
    setColor() {},
    i18n: en,
    add: async () => {},
    onStatus: msg => underlineStatuses.push(msg),
  });
  enUnderlineTarget.querySelectorAll('.annotation-actions button')[1].click();
  await settle();
  assert.equal(underlineStatuses.at(-1), 'Underline saved');

  // Read-only notice in en-US
  const roTarget = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  renderSelectionTools(doc, roTarget, {
    color: '#ffd400',
    setColor() {},
    readOnly: true,
    i18n: en,
    add: async () => {},
    onStatus() {},
  });
  assert.equal(roTarget.querySelector('small').textContent, 'Read-only item; annotations cannot be saved.');
  assert.doesNotMatch(roTarget.textContent, HAN);
});

test('Stage 5B: popup-controller passes active en-US i18n to renderSelectionTools', async () => {
  const { doc, win } = makeDoc();
  const prefs = new Map([['uiLanguage', 'en-US'], ['displayMode', 'text']]);
  let request = 0;
  const popup = createPopupController({
    Zotero: { locale: 'en-US', Utilities: { Internal: { copyTextToClipboard() {} } } },
    Cu: { cloneInto: v => v },
    view: { _onAddAnnotation: async () => true },
    win,
    internal: { _annotationManager: { _readOnly: true } },
    readerWindow: win,
    reader: { type: 'pdf' },
    staticPool: { close() {} },
    advanceRequest: () => ++request,
    getRequest: () => request,
    getSession: () => ({}),
    isStopped: () => false,
    getPref: key => prefs.get(key),
    setPref: (key, value) => prefs.set(key, value),
    savePopupSize() {},
    getSources: () => [],
    selectedSource: () => null,
    selectSource: async () => true,
    fillSelect() {},
    dictionaryPool: {},
    resourcePool: {},
    translate: async () => [],
    vocabulary: { add: r => r },
    getMode: () => 'text',
    log: err => { throw err; },
  });

  await popup.show({ text: '', translationText: '', candidates: [], source: 'selection' }, 20, 20, {
    text: 'sample',
    sortIndex: '00001|000001|00001',
    position: { pageIndex: 0, rects: [[0, 0, 10, 10]] },
  });

  const card = popup.currentCard();
  assert.ok(card, 'popup card must be created');
  const tools = card.selectionTools;
  assert.equal(tools.hidden, false);
  assert.doesNotMatch(tools.textContent, HAN, `popup selection tools leaked Chinese: ${tools.textContent}`);
  assert.deepEqual(
    tools.querySelectorAll('.annotation-actions button').map(btn => btn.textContent),
    ['Highlight', 'Underline'],
  );
  assert.equal(tools.querySelector('.annotation-comment-toggle span').textContent, 'Include definition');
  assert.equal(tools.querySelector('small').textContent, 'Read-only item; annotations cannot be saved.');
  popup.close(false);
});

test('Stage 5B: manual resource integrity check reports dictionary, folders, MDD order/status, hints, and strictly redacts Unix and Windows absolute paths', async () => {
  const { doc, win } = makeDoc();
  const { host } = buildStaticPreferencesDom(doc);
  const dictPath = '/home/alice/secret-dir/dict.mdx';
  const autoMdd0 = '/home/alice/secret-dir/dict.mdd';
  const autoMdd2 = '/home/alice/secret-dir/dict.2.mdd';
  const bonusMdd = '/home/alice/secret-dir/bonus.mdd';
  const missingWinMdd = 'C:\\Users\\alice\\secret\\extra.mdd';
  const missingExtFolder = '/Users/alice/private-resources';

  const existingFiles = new Set([dictPath, autoMdd0, autoMdd2, bonusMdd]);
  const existingDirs = new Set(['/home/alice/secret-dir']);
  const dirChildren = new Map([
    ['/home/alice/secret-dir', [dictPath, autoMdd0, autoMdd2, bonusMdd]],
  ]);
  let statCalls = 0;
  const copied = [];

  const prefs = new Map([
    ['uiLanguage', 'en-US'],
    ['resources', JSON.stringify({
      [dictPath]: {
        folder: missingExtFolder,
        extraArchives: [missingWinMdd, bonusMdd],
      },
    })],
  ]);

  const controller = createPreferencesController(
    {
      Zotero: {
        locale: 'en-US',
        Utilities: { Internal: { copyTextToClipboard: text => copied.push(text) } },
      },
      IOUtils: {
        stat: async target => {
          statCalls++;
          if (existingFiles.has(target)) return { type: 'regular', size: 1024 };
          if (existingDirs.has(target)) return { type: 'directory' };
          const error = new Error('Not found: ' + target);
          error.name = 'NotFoundError';
          throw error;
        },
        getChildren: async dir => {
          if (dirChildren.has(dir)) return dirChildren.get(dir);
          const error = new Error('Not found: ' + dir);
          error.name = 'NotFoundError';
          throw error;
        },
      },
      ChromeUtils: {},
    },
    {
      isStopped: () => false,
      getPref: key => prefs.get(key),
      setPref: (key, value) => prefs.set(key, value),
      getSecret: () => '',
      getSecretState: () => 'none',
      setSecret: () => {},
      getPath: () => dictPath,
      getFolder: () => '/home/alice/secret-dir',
      getFolders: () => ['/home/alice/secret-dir'],
      getMode: () => 'original',
      enabled: () => true,
      clickEnabled: () => true,
      selectionEnabled: () => true,
      integratedMenu: () => true,
      fillSelect: () => {},
      getStatus: () => '',
      getResources: () => null,
      configurations: () => JSON.parse(prefs.get('resources') || '{}'),
      resourceOptions: () => JSON.parse(prefs.get('resources') || '{}')[dictPath] || {},
      currentDictionaries: () => [{ name: 'dict', path: dictPath }],
      getSources: () => [{ id: 'local:' + dictPath, kind: 'local', path: dictPath, name: 'dict', enabled: true }],
      vocabulary: { list: () => [], remove: () => {} },
      log: err => { throw err; },
      updateUI: () => controller.refreshWindows(),
      setEnabled: () => {},
      selectSource: async () => true,
      selectDictionary: async () => true,
      loadDictionary: async () => {},
      scanLibrary: async () => [],
      beginLibraryImport: () => ({ selectionEpoch: 1, folderEpoch: 1, cancelled: () => false }),
      importVocabulary: async () => {},
      refreshResources: () => {},
      dismissAll: () => {},
      refreshMenus: () => {},
    },
  );

  controller.mountPreferences(win);

  // Strictly manual: no IOUtils.stat call and report stays hidden until clicked
  assert.equal(statCalls, 0, 'resource inspection must not run automatically on mount');
  const inspectBtn = host.querySelector('[data-resource-inspect]');
  const copyBtn = host.querySelector('[data-resource-copy-summary]');
  const reportEl = host.querySelector('[data-resource-report]');
  assert.ok(inspectBtn, 'Check resources button must exist');
  assert.equal(inspectBtn.textContent, 'Check resources');
  assert.ok(copyBtn, 'Copy diagnostic summary button must exist');
  assert.equal(copyBtn.hidden, true, 'copy button stays hidden before inspection');
  assert.ok(reportEl, 'resource report container must exist');
  assert.equal(reportEl.hidden, true, 'report container stays hidden before inspection');

  // Click Check resources
  inspectBtn.click();
  await settle();

  assert.ok(statCalls > 0, 'manual inspection must inspect files via IOUtils.stat');
  assert.equal(reportEl.hidden, false, 'report container must become visible after inspection');
  assert.equal(copyBtn.hidden, false, 'copy summary button must become visible after inspection');

  const reportText = reportEl.textContent;
  assert.doesNotMatch(reportText, HAN, `en-US resource report leaked Chinese: ${reportText}`);
  assert.match(reportText, /dict\.mdx/);
  assert.match(reportText, /dict\.mdd/);
  assert.match(reportText, /dict\.2\.mdd/);
  assert.match(reportText, /extra\.mdd/);
  assert.match(reportText, /bonus\.mdd/);
  assert.match(reportText, /Missing/i);
  assert.match(reportText, /OK/i);

  // Order verification: auto-linked dict.mdd & dict.2.mdd precede manual extra.mdd & bonus.mdd
  assert.ok(reportText.indexOf('dict.mdd') < reportText.indexOf('dict.2.mdd'));
  assert.ok(reportText.indexOf('dict.2.mdd') < reportText.indexOf('extra.mdd'));
  assert.ok(reportText.indexOf('extra.mdd') < reportText.indexOf('bonus.mdd'));

  // Click Copy diagnostic summary and assert strict path redaction across Unix & Windows paths
  copyBtn.click();
  await settle();
  assert.equal(copied.length, 1, 'diagnostic summary must be copied via clipboard callback');
  const summary = copied[0];
  assert.doesNotMatch(summary, HAN, `en-US diagnostic summary leaked Chinese: ${summary}`);
  for (const forbidden of [
    '/home/alice',
    'secret-dir',
    '/Users/alice',
    'private-resources',
    'C:\\Users\\alice',
    '\\secret\\',
  ]) {
    assert.equal(summary.includes(forbidden), false, `diagnostic summary leaked path fragment "${forbidden}":\n${summary}`);
    assert.equal(reportText.includes(forbidden), false, `rendered report leaked path fragment "${forbidden}":\n${reportText}`);
  }
  assert.match(summary, /dict\.mdx/);
  assert.match(summary, /dict\.mdd/);
  assert.match(summary, /dict\.2\.mdd/);
  assert.match(summary, /extra\.mdd/);
  assert.match(summary, /bonus\.mdd/);
  assert.match(summary, /Missing/i);

  // Live-switching UI language to zh-CN re-renders the open resource report in Chinese
  prefs.set('uiLanguage', 'zh-CN');
  controller.refreshWindows();
  assert.equal(inspectBtn.textContent, '检查配套资源');
  assert.equal(copyBtn.textContent, '复制诊断摘要');
  assert.match(reportEl.textContent, /dict\.mdx/);
  assert.match(reportEl.textContent, /缺失/);
});

test('Stage 5B: resource check handles no-dictionary state and lightweight browser-preview fallback without onInspectResources', async () => {
  const clipboardWrites = [];
  const { doc, win } = makeDoc({
    clipboard: { writeText: async text => { clipboardWrites.push(text); } },
  });
  const host = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  host.id = 'local-mdx-enhancements';
  doc.body.append(host);

  const store = new Map([['uiLanguage', 'en-US'], ['path', ''], ['resources', '{}']]);
  const refresh = mountEnhancements(win, {
    get: key => store.get(key),
    set: (key, value) => store.set(key, value),
    vocabulary: { list: () => [], remove: () => {} },
    dictionaries: () => [],
    folders: () => [],
    sources: () => [],
    onSources: () => {},
  });

  const inspectBtn = host.querySelector('[data-resource-inspect]');
  const copyBtn = host.querySelector('[data-resource-copy-summary]');
  const reportEl = host.querySelector('[data-resource-report]');

  // Empty dictionary path returns clear message
  inspectBtn.click();
  await settle();
  assert.equal(reportEl.hidden, false);
  assert.match(reportEl.textContent, /No local dictionary selected/i);
  assert.doesNotMatch(reportEl.textContent, HAN);

  // Set dictionary and manual extra archive with absolute paths -> fallback lists basenames only
  store.set('path', '/home/alice/secret-dir/dict.mdx');
  store.set('resources', JSON.stringify({
    '/home/alice/secret-dir/dict.mdx': {
      folder: '/Users/alice/private-folder',
      extraArchives: ['C:\\Users\\alice\\secret\\extra.mdd'],
    },
  }));
  refresh();
  assert.equal(reportEl.hidden, true, 'changing dictionary/resource config clears stale report');

  inspectBtn.click();
  await settle();
  assert.equal(reportEl.hidden, false);
  assert.match(reportEl.textContent, /dict\.mdx/);
  assert.match(reportEl.textContent, /extra\.mdd/);
  assert.equal(reportEl.textContent.includes('/home/alice'), false);
  assert.equal(reportEl.textContent.includes('C:\\Users\\alice'), false);

  copyBtn.click();
  await settle();
  assert.equal(clipboardWrites.length, 1);
  assert.match(clipboardWrites[0], /dict\.mdx/);
  assert.match(clipboardWrites[0], /extra\.mdd/);
  assert.equal(clipboardWrites[0].includes('/home/alice'), false);
  assert.equal(clipboardWrites[0].includes('/Users/alice'), false);
  assert.equal(clipboardWrites[0].includes('C:\\Users\\alice'), false);
  assert.doesNotMatch(clipboardWrites[0], HAN);
});

test('Stage 5B: sanitizeDiagnosticText redacts Unix, Windows and UNC paths while preserving benign diagnostic labels', () => {
  assert.equal(
    sanitizeDiagnosticText('Failed at /home/alice/secret-dir/dict.mdx and C:\\Users\\alice\\secret\\extra.mdd and \\\\server\\share\\a.mdd'),
    'Failed at [redacted-path] and [redacted-path] and [redacted-path]',
  );
  assert.equal(
    sanitizeDiagnosticText('Dictionary: dict.mdx [mdx] · BYOK / Ollama · publication/page'),
    'Dictionary: dict.mdx [mdx] · BYOK / Ollama · publication/page',
  );
  const en = createI18n('en-US');
  const summary = formatResourceDiagnosticsSummary({
    hasDictionary: true,
    dictionary: { name: '/Users/bob/private/Oxford.mdx', format: 'mdx', status: 'ok' },
    folders: [{ kind: 'dictionary', order: 1, status: 'ok' }],
    archives: [
      { name: 'C:\\Users\\bob\\private\\Oxford.2.mdd', origin: 'manual', order: 1, status: 'ok' },
      { name: '/Users/bob/private/Oxford.1.mdd', origin: 'manual', order: 2, status: 'missing' },
    ],
    hintCodes: ['missing-archive', 'volume-order'],
    hints: ['Check /Users/bob/private/Oxford.1.mdd on disk'],
  }, en);
  assert.match(summary, /Oxford\.mdx/);
  assert.match(summary, /Oxford\.2\.mdd/);
  assert.match(summary, /Oxford\.1\.mdd/);
  assert.equal(summary.includes('/Users/bob'), false);
  assert.equal(summary.includes('C:\\Users\\bob'), false);
  assert.doesNotMatch(summary, HAN);
});

test('Stage 5B: inspectResources reports no-mdd-found, all-ok, and out-of-order manual volumes accurately', async () => {
  const makeController = (dictPath, files, config = {}) => createPreferencesController(
    {
      Zotero: { locale: 'en-US' },
      IOUtils: {
        stat: async target => {
          if (files.has(target)) return { type: 'regular', size: 512 };
          if (target === '/safe-dir') return { type: 'directory' };
          const err = new Error('Not found'); err.name = 'NotFoundError'; throw err;
        },
        getChildren: async dir => [...files].filter(f => f.startsWith(dir + '/')),
      },
      ChromeUtils: {},
    },
    {
      isStopped: () => false,
      getPref: key => key === 'uiLanguage' ? 'en-US' : undefined,
      setPref() {},
      getSecret: () => '',
      getSecretState: () => 'none',
      setSecret() {},
      getPath: () => dictPath,
      getFolder: () => '/safe-dir',
      getFolders: () => ['/safe-dir'],
      getMode: () => 'original',
      enabled: () => true,
      clickEnabled: () => true,
      selectionEnabled: () => true,
      integratedMenu: () => true,
      fillSelect() {},
      getStatus: () => '',
      getResources: () => null,
      configurations: () => config,
      resourceOptions: () => config[dictPath] || {},
      currentDictionaries: () => [],
      getSources: () => [],
      vocabulary: { list: () => [], remove() {} },
      log(e) { throw e; },
      updateUI() {},
      setEnabled() {},
      selectSource: async () => true,
      selectDictionary: async () => true,
      loadDictionary: async () => {},
      scanLibrary: async () => [],
      beginLibraryImport: () => ({ selectionEpoch: 1, folderEpoch: 1, cancelled: () => false }),
      importVocabulary: async () => {},
      refreshResources() {},
      dismissAll() {},
      refreshMenus() {},
    },
  );

  // MDX with no companion MDD -> hints include no-mdd-found
  const noMdd = await makeController('/safe-dir/Alpha.mdx', new Set(['/safe-dir/Alpha.mdx'])).inspectResources();
  assert.equal(noMdd.dictionary.status, 'ok');
  assert.equal(noMdd.archives.length, 0);
  assert.ok(noMdd.hintCodes.includes('no-mdd-found'));

  // Healthy MDX + matching MDD -> hints include all-ok
  const healthy = await makeController('/safe-dir/Alpha.mdx', new Set(['/safe-dir/Alpha.mdx', '/safe-dir/Alpha.mdd'])).inspectResources();
  assert.equal(healthy.archives.length, 1);
  assert.equal(healthy.archives[0].name, 'Alpha.mdd');
  assert.equal(healthy.archives[0].status, 'ok');
  assert.deepEqual(healthy.hintCodes, ['all-ok']);

  // Out-of-order manual MDDs (2 before 1) -> hints include volume-order
  const disordered = await makeController(
    '/safe-dir/Beta.mdx',
    new Set(['/safe-dir/Beta.mdx', '/other/Extra.2.mdd', '/other/Extra.1.mdd']),
    { '/safe-dir/Beta.mdx': { extraArchives: ['/other/Extra.2.mdd', '/other/Extra.1.mdd'] } },
  ).inspectResources();
  assert.deepEqual(disordered.archives.map(a => a.name), ['Extra.2.mdd', 'Extra.1.mdd']);
  assert.ok(disordered.hintCodes.includes('volume-order'));
});

test('Stage 6A: dictionary status follows the settings language in each load, switch, and scan state', async t => {
  const { doc, win } = makeDoc();
  const { host } = buildStaticPreferencesDom(doc);
  const path = '/dict/Good.mdx', invalid = '/dict/Invalid.mdx';
  const IOUtils = formatFS({
    [path]: makeDictionary([['first', 'one'], ['second', 'two']]),
    [invalid]: new Uint8Array(64),
    '/empty/readme.txt': new Uint8Array(1),
  });
  const values = new Map([['localMDXClick.uiLanguage', 'zh-CN']]);
  const observers = new Map();
  const Prefs = {
    get: key => values.get(key),
    set(key, value) { values.set(key, value); observers.get(key)?.(); },
    registerObserver(key, callback) { observers.set(key, callback); return key; },
    unregisterObserver: key => observers.delete(key),
  };
  const app = api.createApp({
    Zotero: {
      locale: 'zh-CN', Prefs, PreferencePanes: { async register() {} },
      Reader: { _readers: [], registerEventListener() {}, unregisterEventListener() {} },
      logError: error => assert.fail(error),
    },
    IOUtils, setInterval() {}, clearInterval() {},
  }, 'phase6a-dictionary-status');
  t.after(() => app.stop());
  await app.start();
  app.mountPreferences(win);

  const status = doc.getElementById('local-mdx-status');
  const language = host.querySelector('select[data-setting="uiLanguage"]');
  const assertBilingual = (zh, en) => {
    for (const [locale, expected] of [['zh-CN', zh], ['en-US', en]]) {
      language.value = locale;
      language.dispatchEvent(new Event('change'));
      assert.equal(status.textContent, expected, locale);
    }
    assert.doesNotMatch(status.textContent, HAN);
  };

  assertBilingual('尚未选择词典。', 'No dictionary selected.');
  Prefs.set('localMDXClick.path', path);
  const initialLoad = app.loadDictionary();
  assertBilingual('正在建立词目索引…', 'Building the headword index…');
  await initialLoad;
  assertBilingual('词典已就绪（2 个词目）。', 'Dictionary ready (2 entries).');

  Prefs.set('localMDXClick.path', '/unavailable.mdx');
  await assert.rejects(app.loadDictionary(), /missing: \/unavailable\.mdx/);
  assertBilingual('读取失败：missing: /unavailable.mdx', 'Failed to read dictionary: missing: /unavailable.mdx');

  const scan = app.scanFolder('/dict', path);
  assertBilingual('正在读取词典文件夹…', 'Scanning dictionary folders…');
  await scan;
  assertBilingual('词典已就绪（MDX · 2 个词目）。', 'Dictionary ready (MDX · 2 entries).');

  const select = app.selectDictionary(invalid);
  assertBilingual('正在验证词典并建立索引…', 'Validating the dictionary and building its index…');
  await assert.rejects(select, /MDX 文件头无效/);
  assertBilingual('切换失败，保留原词典：MDX: MDX 文件头无效',
    'Could not switch dictionaries. The previous dictionary is still active. Check that the file is readable and in a supported format.');
  assert.equal(app.getPath(), path);

  await app.scanFolder('/empty');
  assertBilingual('此文件夹未找到支持的词典（MDX / StarDict / DSL）。', 'No supported dictionaries (MDX / StarDict / DSL) were found in this folder.');
  await assert.rejects(app.scanFolder('/unavailable'), /missing: \/unavailable/);
  assertBilingual('无法读取文件夹：missing: /unavailable', 'Could not read dictionary folder: missing: /unavailable');
  await assert.rejects(app.scanLibrary(Array(33).fill('/dict')), { message: 'You can manage up to 32 dictionary folders.' });
  assertBilingual('无法读取文件夹：最多管理 32 个词典目录。', 'Could not read dictionary folder: You can manage up to 32 dictionary folders.');
});

test('Stage 6A: the preferences pane registers its title in the startup UI language', async t => {
  for (const [locale, hostLocale, expected] of [
    ['en-US', 'zh-CN', 'LexiBridge'],
    ['zh-CN', 'en-US', '词译桥'],
    ['auto', 'en-GB', 'LexiBridge'],
    ['auto', 'zh-CN', '词译桥'],
  ]) {
    const panes = [];
    const app = api.createApp({
      Zotero: {
        locale: hostLocale, Prefs: { get: key => key === 'localMDXClick.uiLanguage' ? locale : undefined },
        PreferencePanes: { async register(pane) { panes.push(pane); } },
        Reader: { _readers: [], registerEventListener() {}, unregisterEventListener() {} },
      },
      IOUtils: {}, setInterval() {}, clearInterval() {},
    }, 'phase6a-pane-label');
    t.after(() => app.stop());
    await app.start();
    assert.deepEqual(panes.map(pane => pane.label), [expected], [locale, hostLocale].join(' / '));
  }
});

test('Stage 6B: real Gecko XUL html:-prefixed preferences DOM and role="status" switch cleanly from zh-CN to en-US with zero Chinese leakage', async () => {
  const { doc, win } = makeDoc();
  const { root, host } = buildStaticPreferencesDom(doc, { xulPrefix: true });

  // Verify test fixture genuinely models Gecko XUL DOM (html: prefix in tagName, unprefixed localName)
  assert.equal(root.tagName, 'html:div');
  assert.equal(root.localName, 'div');
  const rawStaticSections = [...root.children].filter(node => node.tagName === 'html:section');
  assert.equal(rawStaticSections.length, 3);
  assert.equal(rawStaticSections[0].localName, 'section');
  const rawStaticDetails = [...root.children].find(node => node.tagName === 'html:details');
  assert.ok(rawStaticDetails);
  assert.equal(rawStaticDetails.localName, 'details');
  assert.equal(doc.getElementById('local-mdx-enabled').parentNode.tagName, 'html:label');
  assert.equal(doc.getElementById('local-mdx-enabled').parentNode.localName, 'label');

  const prefs = new Map([
    ['uiLanguage', 'zh-CN'],
    ['path', '/dicts/English.mdx'],
    ['resources', '{}'],
  ]);
  let currentSources = [
    { id: 'local:/dicts/English.mdx', kind: 'local', path: '/dicts/English.mdx', name: 'English', enabled: true },
    ...ONLINE_ENGINE_IDS.map(defaultOnlineSource),
  ];
  let failRefresh = false;

  const refresh = mountEnhancements(win, {
    get: key => prefs.get(key),
    set: (key, value) => prefs.set(key, value),
    getSecret: () => '',
    getSecretState: () => 'none',
    setSecret: async () => {},
    vocabulary: { list: () => [], remove: () => {} },
    dictionaries: () => [{ name: 'English', path: '/dicts/English.mdx' }],
    folders: () => ['/dicts'],
    sources: () => currentSources,
    onSources: async next => { currentSources = next; },
    onRefresh: async () => { if (failRefresh) throw new Error('模拟中文错误：无法刷新'); },
    onFolders: async () => {},
    onRemoveFolder: async () => {},
    onExport: async () => {},
    onBackup: async () => {},
    onImport: async () => {},
    onResourceOrder: async () => {},
    hostLocale: 'zh-CN',
  });

  // 1. In zh-CN mode, click Refresh folders so <p role="status"> shows "操作完成。"
  const statusEl = host.querySelector('p[role="status"]');
  assert.ok(statusEl, 'enhancements status element must exist');
  const refreshFoldersBtn = host.querySelectorAll('button').find(btn => btn.textContent === '刷新全部目录');
  assert.ok(refreshFoldersBtn, 'zh-CN refresh folders button must exist');
  refreshFoldersBtn.click();
  await settle();
  assert.equal(statusEl.textContent, '操作完成。');

  // 2. Switch uiLanguage in place from zh-CN to en-US
  const languageSelect = host.querySelector('select[data-setting="uiLanguage"]');
  assert.ok(languageSelect);
  languageSelect.value = 'en-US';
  languageSelect.dispatchEvent(new Event('change'));
  await settle();

  // Status text must immediately re-evaluate to English
  assert.equal(statusEl.textContent, 'Done.');
  assert.doesNotMatch(statusEl.textContent, HAN);

  // All 4 static section titles and heading/intro must be English
  const en = createI18n('en-US');
  assert.equal(root.querySelector('h2').textContent, en.t('settings-title'));
  assert.equal(root.querySelector('.settings-intro').textContent, en.t('settings-intro'));
  assert.deepEqual(
    rawStaticSections.map(sec => sec.querySelector('h3').textContent),
    [en.t('settings-lookup'), en.t('settings-library'), en.t('settings-query-display')],
  );
  assert.equal(rawStaticDetails.querySelector('summary').textContent, en.t('settings-resources'));

  // All static collapsible summaries and help paragraphs must be English
  const selDetails = rawStaticSections[0].querySelector('details.settings-help');
  assert.equal(selDetails.querySelector('summary').textContent, en.t('settings-selection-help-summary'));
  assert.equal(selDetails.querySelectorAll('p').length, 4);
  for (const p of selDetails.querySelectorAll('p')) {
    assert.ok(p.textContent.trim().length > 0);
    assert.doesNotMatch(p.textContent, HAN, `selection help paragraph leaked Chinese: ${p.textContent}`);
  }

  const libDirectHelp = [...rawStaticSections[1].children].find(node => node.tagName === 'html:p' && String(node.className || '').includes('settings-help'));
  assert.ok(libDirectHelp);
  assert.equal(libDirectHelp.textContent, en.t('settings-library-help'));
  assert.doesNotMatch(libDirectHelp.textContent, HAN, `library help leaked Chinese: ${libDirectHelp.textContent}`);
  const fmtDetails = rawStaticSections[1].querySelector('details.settings-help');
  assert.equal(fmtDetails.querySelector('summary').textContent, en.t('settings-formats-help-summary'));
  assert.equal(fmtDetails.querySelectorAll('p').length, 2);
  for (const p of fmtDetails.querySelectorAll('p')) {
    assert.ok(p.textContent.trim().length > 0);
    assert.doesNotMatch(p.textContent, HAN, `format help paragraph leaked Chinese: ${p.textContent}`);
  }

  const resHelpParagraphs = [...rawStaticDetails.children].filter(node => node.tagName === 'html:p' && String(node.className || '').includes('settings-help'));
  assert.equal(resHelpParagraphs.length, 2);
  assert.equal(resHelpParagraphs[0].textContent, en.t('settings-resources-help-top'));
  assert.equal(resHelpParagraphs[1].textContent, en.t('settings-resources-help-bottom'));
  for (const p of resHelpParagraphs) {
    assert.ok(p.textContent.trim().length > 0);
    assert.doesNotMatch(p.textContent, HAN, `resource help paragraph leaked Chinese: ${p.textContent}`);
  }

  // Whole preferences tree (excluding uiLanguage/targetLanguage endonym options) must have ZERO Chinese characters
  const languageOptions = new Set([
    ...host.querySelector('select[data-setting="uiLanguage"]').querySelectorAll('option'),
    ...host.querySelector('select[data-setting="targetLanguage"]').querySelectorAll('option'),
  ]);
  const nonEndonymText = node => {
    if (languageOptions.has(node) || node.localName === 'style') return '';
    if (node.tagName === '#text') return node.nodeValue;
    const parts = [];
    if (node.nodeValue) parts.push(node.nodeValue);
    for (const child of node.children || []) parts.push(nonEndonymText(child));
    return parts.join(' ');
  };
  assert.doesNotMatch(nonEndonymText(root), HAN, `XUL en-US preferences page leaked Chinese:\n${nonEndonymText(root)}`);

  // 3. Also verify other built-in status messages re-translate on locale switch, and raw locale-specific errors clear on switch
  languageSelect.value = 'zh-CN';
  languageSelect.dispatchEvent(new Event('change'));
  await settle();
  assert.equal(statusEl.textContent, '操作完成。');

  // Toggle an online source in zh-CN -> "查询来源已更新。" -> switch to en-US -> "Query sources updated."
  const bingCheckbox = host.querySelector('input[data-source-id="online:bing"]');
  assert.ok(bingCheckbox);
  bingCheckbox.checked = true;
  bingCheckbox.dispatchEvent(new Event('change'));
  await settle();
  assert.equal(statusEl.textContent, '查询来源已更新。');

  languageSelect.value = 'en-US';
  languageSelect.dispatchEvent(new Event('change'));
  await settle();
  assert.equal(statusEl.textContent, 'Query sources updated.');
  assert.doesNotMatch(statusEl.textContent, HAN);

  // Trigger Ollama preset in zh-CN -> switch to en-US -> translated without Chinese
  languageSelect.value = 'zh-CN';
  languageSelect.dispatchEvent(new Event('change'));
  await settle();
  host.querySelector('[data-ai-preset="ollama"]').click();
  await settle();
  assert.match(statusEl.textContent, /Ollama/);
  assert.match(statusEl.textContent, HAN);

  languageSelect.value = 'en-US';
  languageSelect.dispatchEvent(new Event('change'));
  await settle();
  assert.match(statusEl.textContent, /Ollama/);
  assert.doesNotMatch(statusEl.textContent, HAN);

  // Trigger a raw Chinese error in zh-CN -> switch to en-US -> stale Chinese error is cleared
  languageSelect.value = 'zh-CN';
  languageSelect.dispatchEvent(new Event('change'));
  await settle();
  failRefresh = true;
  const zhRefreshBtn = host.querySelectorAll('button').find(btn => btn.textContent === '刷新全部目录');
  zhRefreshBtn.click();
  await settle();
  assert.equal(statusEl.textContent, '模拟中文错误：无法刷新');
  assert.equal(statusEl.className, 'settings-danger');

  languageSelect.value = 'en-US';
  languageSelect.dispatchEvent(new Event('change'));
  await settle();
  assert.equal(statusEl.textContent, '');
  assert.equal(statusEl.className, '');
  assert.doesNotMatch(statusEl.textContent, HAN);
  refresh();
});

test('Stage 6B: applyStaticPreferences, setLabelText, and setOptionTexts fall back to tagNameOf when simplified DOM selectors do not strip html: prefix', () => {
  const { doc, win } = makeDoc();
  const { root } = buildStaticPreferencesDom(doc, { xulPrefix: true });

  // Simulate a strict selector engine that cannot match unprefixed tag selectors against html:* nodes
  for (const node of descendants(root)) {
    const origQS = node.querySelector.bind(node);
    const origQSA = node.querySelectorAll.bind(node);
    const origClosest = node.closest.bind(node);
    node.querySelector = sel => (/^[a-z0-9]+/i.test(sel.trim()) ? null : origQS(sel));
    node.querySelectorAll = sel => (/^[a-z0-9]+/i.test(sel.trim()) ? [] : origQSA(sel));
    node.closest = sel => (/^[a-z0-9]+/i.test(sel.trim()) ? null : origClosest(sel));
  }

  const prefs = new Map([['uiLanguage', 'en-US']]);
  mountEnhancements(win, {
    get: key => prefs.get(key),
    set: (key, value) => prefs.set(key, value),
    vocabulary: { list: () => [], remove: () => {} },
    dictionaries: () => [],
    folders: () => [],
    sources: () => [],
    onSources: async () => {},
    hostLocale: 'en-US',
  });

  const nonEndonymText = node => {
    if (node.localName === 'style') return '';
    if (node.localName === 'option' && (node.parentNode?.dataset?.setting === 'uiLanguage' || node.parentNode?.dataset?.setting === 'targetLanguage')) return '';
    if (node.tagName === '#text') return node.nodeValue;
    const parts = [];
    if (node.nodeValue) parts.push(node.nodeValue);
    for (const child of node.children || []) parts.push(nonEndonymText(child));
    return parts.join(' ');
  };
  assert.doesNotMatch(nonEndonymText(root), HAN, `strict html:-prefixed static DOM leaked Chinese:\n${nonEndonymText(root)}`);
});

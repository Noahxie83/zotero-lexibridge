import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createCard } from '../src/render.js';
import { queryControls, sourceShortName } from '../src/query-controls.js';
import { popupCSS } from '../src/appearance.js';
import { nativeAppearanceCSS } from '../src/appearance-settings.js';
import { mountEnhancements } from '../src/preferences-panel.js';
import { defaultOnlineSource, TARGET_LANGUAGES } from '../src/online-engine-catalog.js';
import { api, makeDictionary } from './fixtures.mjs';
import { formatFS } from './format-fixtures.mjs';

const descendants = node => [node, ...(node.children || []).flatMap(descendants)];

function matchesSelector(node, selector) {
  return selector.split(',').some(part => {
    const s = part.trim();
    if (!s) return false;
    if (s.startsWith('.')) {
      const classes = String(node.className || '').split(/\s+/).filter(Boolean);
      return classes.includes(s.slice(1));
    }
    const attrMatch = s.match(/^([a-z0-9-]*)?\[([^\]=]+)(?:="([^"]*)")?\]$/i);
    if (attrMatch) {
      const [, tag, attr, expected] = attrMatch;
      if (tag && String(node.tagName || '').toLowerCase() !== tag.toLowerCase()) return false;
      const value = node.getAttribute(attr);
      if (value === null) return false;
      return expected === undefined ? true : value === expected;
    }
    return String(node.tagName || '').toLowerCase() === s.toLowerCase();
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
  scrollCalls = [];
  #text = '';

  constructor(doc, tag) {
    super();
    this.ownerDocument = doc;
    this.tagName = tag;
    this.classList = {
      add: (...names) => {
        const set = new Set(String(this.className || '').split(/\s+/).filter(Boolean));
        for (const n of names) set.add(n);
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
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}

function makeDoc() {
  const win = Object.assign(new EventTarget(), {
    innerWidth: 1000, innerHeight: 800, PDFViewerApplication: {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} }, Blob,
  });
  const doc = Object.assign(new EventTarget(), { defaultView: win });
  doc.createElementNS = (_, tag) => {
    const el = new DomNode(doc, tag);
    if (tag === 'iframe') el.contentDocument = makeFrameDoc();
    if (tag === 'audio') Object.assign(el, { play: async () => {}, pause() {} });
    return el;
  };
  doc.createDocumentFragment = () => new DomNode(doc, '#fragment');
  doc.createTextNode = text => Object.assign(new DomNode(doc, '#text'), { textContent: text });
  doc.body = new DomNode(doc, 'body');
  doc.head = new DomNode(doc, 'head');
  doc.documentElement = new DomNode(doc, 'html');
  win.document = doc;
  return { doc, win };
}

function makeFrameDoc() {
  const win = Object.assign(new EventTarget(), {
    ResizeObserver: class { observe() {} disconnect() {} },
    getSelection: () => ({ toString: () => '' }),
  });
  const doc = Object.assign(new EventTarget(), { defaultView: win });
  doc.createElementNS = (_, tag) => new DomNode(doc, tag);
  doc.createTextNode = text => Object.assign(new DomNode(doc, '#text'), { textContent: text });
  doc.body = new DomNode(doc, 'body');
  doc.body.scrollHeight = 200;
  doc.head = new DomNode(doc, 'head');
  doc.querySelectorAll = selector => doc.body.querySelectorAll(selector);
  doc.getElementById = id => descendants(doc.body).find(node => node.getAttribute('id') === id) || null;
  win.document = doc;
  return doc;
}

function makePopupApp({ files = {}, settings = {}, request } = {}) {
  const { doc, win } = makeDoc();
  const reader = { type: 'pdf', _internalReader: { _primaryView: { _iframeWindow: win } } };
  const prefs = new Map(Object.entries({ displayMode: 'text', ...settings }).map(([k, v]) => ['localMDXClick.' + k, v]));
  const env = {
    Zotero: {
      Prefs: { get: key => prefs.get(key), set: (key, value) => prefs.set(key, value) },
      HTTP: { request },
      Reader: { _readers: [reader], unregisterEventListener() {} },
      Utilities: { Internal: { copyTextToClipboard() {} } },
      logError: error => { throw error; },
    },
    IOUtils: formatFS(files),
    Cu: { unwaiveXrays: v => v },
    clearInterval() {},
  };
  const app = api.createApp(env, 'phase4-ui-test');
  return { app, reader, doc, win, prefs };
}

test('Task 4.3: compact header consolidates navigation, pin and close; search input supports 1200 chars without block label', () => {
  const { doc } = makeDoc();
  let closed = 0, historyDelta = 0, pinnedValue = null, browsed = null, queried = null;
  const card = createCard(doc, 20, 20, 'research', () => { closed++; });
  queryControls(doc, card, {
    query: { text: 'research', translationText: 'research', candidates: ['research'] },
    history: { canBack: true, canForward: false },
    onQuery: value => { queried = value; },
    onHistory: delta => { historyDelta = delta; },
    onPin: value => { pinnedValue = value; },
    onCollect: () => {},
    onNote: () => {},
    onBrowse: prefix => { browsed = prefix; },
  });

  const root = card.host.shadowRoot;
  const header = root.querySelector('header');
  assert.ok(header, 'header must exist');
  assert.equal(root.querySelector('.query-navigation'), null, 'separate query-navigation row should be removed');
  assert.equal(root.querySelector('.query-label'), null, 'block query-label should be removed');

  const headerButtons = header.querySelectorAll('button');
  const back = headerButtons.find(btn => btn.getAttribute('aria-label') === '返回');
  const forward = headerButtons.find(btn => btn.getAttribute('aria-label') === '前进');
  const pin = headerButtons.find(btn => btn.textContent === '固定');
  const close = headerButtons.find(btn => btn.getAttribute('aria-label') === '关闭释义');
  assert.ok(back && back.textContent === '←' && back.getAttribute('title'), 'compact back button with aria-label and title');
  assert.ok(forward && forward.textContent === '→' && forward.getAttribute('title'), 'compact forward button with aria-label and title');
  assert.equal(back.disabled, false);
  assert.equal(forward.disabled, true);
  assert.ok(pin, 'pin button lives in compact header');
  assert.ok(close && close.textContent === '×', 'close button lives in compact header');

  back.click();
  assert.equal(historyDelta, -1);
  pin.click();
  assert.equal(pinnedValue, true);
  assert.equal(pin.getAttribute('aria-pressed'), 'true');
  assert.equal(pin.textContent, '取消固定');
  close.click();
  assert.equal(closed, 1);

  assert.equal(card.queryInput.maxLength, 1200);
  assert.equal(card.queryInput.placeholder, '输入单词、词组或短句');
  assert.ok(card.queryInput.getAttribute('aria-label'));
  assert.ok(card.collectButton && card.noteButton && card.audioButton && card.replayButton);
  assert.equal(typeof card.setDiagnostics, 'function');

  const browse = root.querySelectorAll('button').find(btn => btn.textContent === '浏览词目');
  assert.ok(browse, 'browse button remains accessible');
  browse.click();
  assert.equal(browsed, 'research');

  const form = root.querySelector('.query-form');
  card.queryInput.value = 'neural network';
  form.dispatchEvent(new Event('submit'));
  assert.equal(queried, 'neural network');

  const diagnostics = root.querySelector('.query-diagnostics');
  assert.equal(diagnostics.hidden, true);
  for (const status of ['ready', 'idle', 'queued', 'running', 'cancelled']) {
    card.setDiagnostics([{ name: 'A', group: { status }, text: 'ignored' }]);
    assert.equal(diagnostics.hidden, true, `diagnostics must remain hidden in ${status}`);
  }
  assert.match(popupCSS, /\[hidden\]\s*\{\s*display\s*:\s*none\s*!important\s*;?\s*\}/);
});

test('Task 4.3: multi-source queries render scrollable source pills with status dots, smooth scroll and aria-current', async t => {
  const { app, reader, doc, prefs } = makePopupApp({
    files: {
      '/dict/Alpha.mdx': makeDictionary([['research', '<p>Alpha def</p>']]),
      '/dict/Beta.mdx': makeDictionary([['research', '<p>Beta def</p>']]),
    },
    settings: { queryMode: 'all' },
  });
  t.after(() => app.stop());
  await app.scanFolder('/dict');

  await app.queryReader(reader, 'research');
  const root = doc.body.children.at(-1).shadowRoot;
  const pillsBar = root.querySelector('.source-pills');
  assert.ok(pillsBar, '.source-pills container must exist');
  assert.equal(pillsBar.hidden, false, 'pills bar visible for >= 2 sources');
  const pills = pillsBar.querySelectorAll('button');
  assert.equal(pills.length, 2);
  assert.equal(pills[0].dataset.targetSource, 'local:/dict/Alpha.mdx');
  assert.equal(pills[1].dataset.targetSource, 'local:/dict/Beta.mdx');
  assert.equal(pills[0].dataset.status, 'ready');
  assert.equal(pills[1].dataset.status, 'ready');
  assert.ok(pills[0].querySelector('.source-pill-dot'), 'pill displays status dot');

  const sections = root.querySelectorAll('.query-source');
  pills[1].click();
  assert.equal(pills[1].getAttribute('aria-current'), 'true');
  assert.notEqual(pills[0].getAttribute('aria-current'), 'true');
  assert.equal(sections[1].scrollCalls.length, 1);
  assert.equal(sections[1].scrollCalls[0].block, 'nearest');

  pills[0].click();
  assert.equal(pills[0].getAttribute('aria-current'), 'true');
  assert.notEqual(pills[1].getAttribute('aria-current'), 'true');
  assert.equal(sections[0].scrollCalls.length, 1);

  assert.equal(sourceShortName(defaultOnlineSource('google')), 'Google 翻译');

  prefs.set('localMDXClick.queryMode', 'single');
  await app.queryReader(reader, 'research');
  const singleRoot = doc.body.children.at(-1).shadowRoot;
  assert.equal(singleRoot.querySelector('.source-pills').hidden, true, 'single-source query hides pills bar');
});

test('Task 4.3: fallback mode collapses leading consecutive empty sources into .fallback-skipped and restores when all miss', async t => {
  const { app, reader, doc } = makePopupApp({
    files: {
      '/dict/A.mdx': makeDictionary([['other', '<p>A</p>'], ['network', '<p>Net</p>']]),
      '/dict/B.mdx': makeDictionary([['other', '<p>B</p>']]),
      '/dict/C.mdx': makeDictionary([['research', '<p>C hit</p>']]),
    },
    settings: { queryMode: 'fallback' },
  });
  t.after(() => app.stop());
  await app.scanFolder('/dict');

  await app.queryReader(reader, 'research');
  const root = doc.body.children.at(-1).shadowRoot;
  const skipped = root.querySelector('.fallback-skipped');
  assert.ok(skipped, 'fallback-skipped details should exist when leading sources are empty and a later source hits');
  assert.equal(skipped.tagName.toLowerCase(), 'details');
  assert.equal(skipped.open, false);
  assert.match(skipped.querySelector('summary').textContent, /已跳过\s*2\s*个未命中来源/);
  const skippedSections = skipped.querySelectorAll('.query-source');
  assert.deepEqual(skippedSections.map(s => s.dataset.sourceId), ['local:/dict/A.mdx', 'local:/dict/B.mdx']);
  const bodyDirectSections = root.querySelector('.body').children.filter(node => node.classList.contains('query-source'));
  assert.deepEqual(bodyDirectSections.map(s => s.dataset.sourceId), ['local:/dict/C.mdx']);

  // Clicking a skipped source's pill expands .fallback-skipped before scrolling
  const firstPill = root.querySelector('.source-pills').querySelectorAll('button')[0];
  firstPill.click();
  assert.equal(skipped.open, true);
  assert.equal(skippedSections[0].scrollCalls.length, 1);

  // When ALL sources miss, do not keep them collapsed; show empty results & spelling suggestions normally
  await app.queryReader(reader, 'netwrok');
  const missRoot = doc.body.children.at(-1).shadowRoot;
  assert.equal(missRoot.querySelector('.fallback-skipped'), null, 'all-miss fallback must not hide sources in fallback-skipped');
  const allDirect = missRoot.querySelector('.body').children.filter(node => node.classList.contains('query-source'));
  assert.equal(allDirect.length, 3);
  assert.match(missRoot.querySelector('.body').textContent, /你可能想查|network/);
});

test('Task 4.4: native iframe dblclick triggers chained lookup while ignoring audio/entry/anchor links and invalid selections', async t => {
  const { app, reader, doc } = makePopupApp({
    files: {
      '/dict/A.mdx': makeDictionary([
        ['research', '<p class="def">network analysis</p><a href="sound://pron.mp3"><span>UK</span></a><a href="entry://other">other</a><a href="#sec1">top</a>'],
        ['network', '<p class="def">connected nodes</p>'],
        ['café', '<p class="def">coffee shop</p>'],
      ]),
    },
    settings: { displayMode: 'original', queryMode: 'single' },
  });
  t.after(() => app.stop());
  await app.scanFolder('/dict');
  await app.queryReader(reader, 'research');

  const firstRoot = doc.body.children.at(-1).shadowRoot;
  const iframe = firstRoot.querySelector('iframe');
  assert.ok(iframe, 'native iframe must mount in original display mode');
  iframe.dispatchEvent(new Event('load'));
  const frameDoc = iframe.contentDocument;
  let selectedText = '  network  ';
  frameDoc.defaultView.getSelection = () => ({ toString: () => selectedText });

  const dispatchDblclick = target => {
    const ev = new Event('dblclick');
    Object.defineProperty(ev, 'target', { value: target });
    frameDoc.dispatchEvent(ev);
  };

  // Double-click inside audio / entry / anchor links is ignored
  for (const node of [
    frameDoc.body.querySelector('[data-mdx-audio]').children[0],
    frameDoc.body.querySelector('[data-mdx-entry]'),
    frameDoc.body.querySelector('[data-mdx-anchor]'),
  ]) {
    dispatchDblclick(node);
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(doc.body.children.at(-1).shadowRoot, firstRoot, 'links must not trigger dblclick lookup');

  // Empty, punctuation-only, or >80 char selections are ignored
  for (const invalid of ['', '   ', '12345!!!', 'a'.repeat(81)]) {
    selectedText = invalid;
    dispatchDblclick(frameDoc.body.querySelector('p'));
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(doc.body.children.at(-1).shadowRoot, firstRoot, 'invalid selections must not trigger lookup');

  // Valid double-click on plain text triggers chained lookup and records history
  selectedText = '  network  ';
  dispatchDblclick(frameDoc.body.querySelector('p'));
  await new Promise(resolve => setImmediate(resolve));
  const secondRoot = doc.body.children.at(-1).shadowRoot;
  assert.notEqual(secondRoot, firstRoot, 'valid dblclick should open chained popup');
  assert.match(secondRoot.querySelector('.card').getAttribute('aria-label'), /network/);

  // History back returns to the original entry
  const back = secondRoot.querySelector('header').querySelectorAll('button').find(b => b.getAttribute('aria-label') === '返回');
  assert.equal(back.disabled, false);
  back.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(doc.body.children.at(-1).shadowRoot.querySelector('.card').getAttribute('aria-label'), /research/);
});

test('Task 4.4: nativeAppearanceCSS uses color-preserving dark invert filter with media double-invert', () => {
  assert.equal(nativeAppearanceCSS({ theme: 'original', fontSize: 16 }), '');
  const dark = nativeAppearanceCSS({ theme: 'dark', fontSize: 18 });
  assert.ok(dark.includes('color-scheme:dark'), 'must preserve color-scheme:dark');
  assert.ok(dark.includes('font-size:18px!important'), 'preserves fontSize');
  assert.match(dark, /html\{[^}]*min-height:100%;background:#eef1f5!important;filter:invert/);
  assert.doesNotMatch(dark, /html\{[^}]*background:#1c2128/);
  assert.match(dark, /invert\(\.?92\)/);
  assert.match(dark, /hue-rotate\(180deg\)/);
  assert.match(dark, /img,video,canvas,picture\{filter:invert\(1\) hue-rotate\(180deg\)\}/);
  assert.ok(!dark.includes('color:inherit!important'), 'must not flatten dictionary colors to monochrome');
  assert.match(popupCSS, /header\s*\{[^}]*cursor\s*:\s*grab/);
  assert.match(popupCSS, /\.resize-handle\s*\{[^}]*cursor\s*:\s*nwse-resize/);
});

test('Native iframe starts with the correct background before the definition loads', async t => {
  const { app, reader, doc, prefs } = makePopupApp({
    files: { '/dict/A.mdx': makeDictionary([['research', '<p>A</p>']]) },
    settings: { displayMode: 'original', theme: 'dark' },
  });
  t.after(() => app.stop());
  await app.scanFolder('/dict');
  for (const [theme, background] of [['dark', '#1c2128'], ['original', 'white'], ['light', 'white']]) {
    prefs.set('localMDXClick.theme', theme);
    await app.queryReader(reader, 'research');
    const frame = doc.body.children.at(-1).shadowRoot.querySelector('iframe');
    assert.match(frame.style.cssText, new RegExp('background:' + background + ';'));
  }
});

test('Task 4.4: corner resize in popup controller persists popupWidth and popupHeight preferences', async t => {
  const { app, reader, doc, win, prefs } = makePopupApp({
    files: { '/dict/A.mdx': makeDictionary([['research', '<p>A</p>']]) },
    settings: { queryMode: 'single' },
  });
  t.after(() => app.stop());
  await app.scanFolder('/dict');
  await app.queryReader(reader, 'research');
  const root = doc.body.children.at(-1).shadowRoot;
  const handle = root.querySelector('[data-mdx-resize]');
  assert.ok(handle, 'resize handle must be rendered in popup');
  const down = Object.assign(new Event('pointerdown'), { button: 0, isPrimary: true, pointerId: 11, clientX: 540, clientY: 420 });
  handle.dispatchEvent(down);
  const move = Object.assign(new Event('pointermove'), { pointerId: 11, clientX: 660, clientY: 500 });
  win.dispatchEvent(move);
  const up = Object.assign(new Event('pointerup'), { pointerId: 11, clientX: 660, clientY: 500 });
  win.dispatchEvent(up);
  assert.equal(prefs.get('localMDXClick.popupWidth'), 660);
  assert.equal(prefs.get('localMDXClick.popupHeight'), 500);
});

test('Task 4.5: preferences panel exposes targetLanguage, autoPronounce and smartRouting synced with fields', () => {
  const { doc } = makeDoc();
  const host = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
  host.setAttribute('id', 'local-mdx-enhancements');
  doc.body.append(host);
  doc.getElementById = id => id === 'local-mdx-enhancements' ? host : null;
  const store = new Map();
  const writes = [];
  const refresh = mountEnhancements({ document: doc }, {
    get: key => store.get(key),
    set: (key, value) => { writes.push([key, value]); store.set(key, value); },
    vocabulary: { list: () => [] },
    dictionaries: () => [],
    folders: () => [],
    sources: () => [defaultOnlineSource('google')],
    onSources: () => {},
  });

  const headings = host.querySelectorAll('h3').map(node => node.textContent);
  assert.ok(headings.includes('阅读外观与发音'));
  assert.ok(headings.includes('查询与翻译'));

  const targetLang = host.querySelector('[data-setting="targetLanguage"]');
  const autoPronounce = host.querySelector('[data-setting="autoPronounce"]');
  const smartRouting = host.querySelector('[data-setting="smartRouting"]');
  assert.ok(targetLang, 'targetLanguage control must exist');
  assert.ok(autoPronounce, 'autoPronounce control must exist');
  assert.ok(smartRouting, 'smartRouting control must exist');

  assert.deepEqual(targetLang.querySelectorAll('option').map(o => o.value), [...TARGET_LANGUAGES]);
  assert.equal(targetLang.value, 'zh-CN');
  assert.equal(autoPronounce.value, 'false');
  assert.equal(smartRouting.value, 'true');
  assert.match(smartRouting.closest('label').textContent, /仅使用已启用的在线来源/);

  targetLang.value = 'ja';
  targetLang.dispatchEvent(new Event('change'));
  autoPronounce.value = 'true';
  autoPronounce.dispatchEvent(new Event('change'));
  smartRouting.value = 'false';
  smartRouting.dispatchEvent(new Event('change'));
  assert.deepEqual(writes, [['targetLanguage', 'ja'], ['autoPronounce', true], ['smartRouting', false]]);

  store.set('targetLanguage', 'de');
  store.set('autoPronounce', false);
  store.set('smartRouting', true);
  refresh();
  assert.equal(targetLang.value, 'de');
  assert.equal(autoPronounce.value, 'false');
  assert.equal(smartRouting.value, 'true');
});

test('Task 4.5: preferences.xhtml documents 256/16 local limit and 1200-char online limit; interface-preview avoids speex.js', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const xhtml = await readFile(path.join(root, 'addon/content/preferences.xhtml'), 'utf8');
  assert.match(xhtml, /256\s*字符.*16\s*个?词/);
  assert.match(xhtml, /1200\s*字符/);

  const previewSource = await readFile(path.join(root, 'examples/interface-preview.js'), 'utf8');
  assert.match(previewSource, /targetLanguage/);
  assert.match(previewSource, /autoPronounce/);
  assert.match(previewSource, /smartRouting/);
  assert.match(previewSource, /sourcePills/);
  assert.match(previewSource, /onResizeEnd/);

  // Bundle with the exact same loader-less config as build-interface-preview.mjs
  const result = await build({
    entryPoints: [path.join(root, 'examples/interface-preview.js')],
    write: false,
    bundle: true,
    metafile: true,
    format: 'iife',
    target: ['firefox140'],
  });
  const inputs = Object.keys(result.metafile.inputs);
  assert.equal(inputs.some(file => file.includes('speex') || file.endsWith('.wasm')), false, 'interface-preview must never transitively import speex.js or wasm');
});

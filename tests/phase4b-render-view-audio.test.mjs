/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Tokenizer } from 'parse5';
import { displayResults } from '../src/definition-view.js';
import { createPopupController } from '../src/popup-controller.js';
import { mountNativeDefinition, prepareNativeDefinition, ResourceScope } from '../src/native-render.js';
import { setSpeexLoader } from '../src/speex.js';
import { createI18n } from '../src/i18n.js';
import { speexSilence } from './fixtures.mjs';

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
  #text = '';

  constructor(doc, tag) {
    super();
    this.ownerDocument = doc;
    this.tagName = tag;
    this.localName = tag;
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
      if (node.tagName === '#fragment') {
        const kids = [...node.children];
        node.children = [];
        for (const child of kids) { child.parentNode = null; this.append(child); }
        continue;
      }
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
    if (name === 'src') delete this.src;
    if (name.startsWith('data-')) {
      const key = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      delete this.dataset[key];
    }
  }
  matches(selector) { return matchesSelector(this, selector); }
  closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest?.(selector) || null; }
  attachShadow() { return this.shadowRoot = new DomNode(this.ownerDocument, '#shadow'); }
  querySelector(selector) { return descendants(this).slice(1).find(node => matchesSelector(node, selector)) || null; }
  querySelectorAll(selector) { return descendants(this).slice(1).filter(node => matchesSelector(node, selector)); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 540, height: 120 }; }
  focus() { this.ownerDocument.activeElement = this; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}

function makeEnv({ withRaf = false, onAudioPlay = async () => {}, brokenFrame = false } = {}) {
  const rafQueue = new Map();
  const cancelledFrames = [];
  const iframes = [];
  const media = [];
  const blobs = [];
  const revoked = [];
  let nextFrameId = 1;

  const win = Object.assign(new EventTarget(), {
    innerWidth: 1000,
    innerHeight: 800,
    PDFViewerApplication: {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    crypto: { getRandomValues: bytes => bytes.fill(0) },
    ResizeObserver: class { observe() {} disconnect() {} },
    Blob,
    URL: {
      createObjectURL: blob => 'blob:' + blobs.push(blob),
      revokeObjectURL: url => revoked.push(url),
    },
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

  const makeFrameDoc = () => {
    const frameDoc = Object.assign(new EventTarget(), { defaultView: win, activeElement: null });
    frameDoc.createElementNS = (_, tag) => new DomNode(frameDoc, tag);
    frameDoc.createDocumentFragment = () => new DomNode(frameDoc, '#fragment');
    frameDoc.createTextNode = text => Object.assign(new DomNode(frameDoc, '#text'), { textContent: text });
    frameDoc.head = new DomNode(frameDoc, 'head');
    frameDoc.body = brokenFrame ? null : Object.assign(new DomNode(frameDoc, 'body'), { scrollHeight: 120 });
    frameDoc.querySelectorAll = selector => frameDoc.body ? frameDoc.body.querySelectorAll(selector) : [];
    return frameDoc;
  };

  const doc = Object.assign(new EventTarget(), { defaultView: win, activeElement: null });
  doc.createElementNS = (_, tag) => {
    const node = new DomNode(doc, tag);
    if (tag === 'iframe') {
      node.contentDocument = makeFrameDoc();
      iframes.push(node);
    } else if (tag === 'audio') {
      media.push(node);
      node.play = () => onAudioPlay(node);
      node.pause = () => { node.paused = true; };
    }
    return node;
  };
  doc.createDocumentFragment = () => new DomNode(doc, '#fragment');
  doc.createTextNode = text => Object.assign(new DomNode(doc, '#text'), { textContent: text });
  doc.body = new DomNode(doc, 'body');
  doc.head = new DomNode(doc, 'head');
  doc.documentElement = new DomNode(doc, 'html');
  win.document = doc;

  return { doc, win, rafQueue, cancelledFrames, flushRaf, iframes, media, blobs, revoked };
}

function makeResults(count, { html = i => `<p>def-${i}</p>` } = {}) {
  return Array.from({ length: count }, (_, i) => ({
    dictionaryName: 'Dict',
    dictionaryPath: '/dict/test.mdx',
    headword: `word-${i}`,
    kind: 'exact',
    html: html(i),
  }));
}

function makeResourceLease(files = {}) {
  const reads = [];
  const lease = {
    resources: {
      folders: ['/dict'],
      archives: [],
      errors: [],
      async read(key) {
        reads.push(key);
        return Object.hasOwn(files, key) ? { key, ...files[key] } : null;
      },
    },
    released: false,
    release() { this.released = true; },
  };
  return { lease, reads };
}

test('Stage 4B: displayResults mounts only entry 1 synchronously with rAF, streams remaining entries, and cancels rAF on close()', async () => {
  const { doc, win, rafQueue, cancelledFrames, flushRaf } = makeEnv({ withRaf: true });
  const body = new DomNode(doc, 'div');
  let positionCalls = 0;
  const current = { body, position: () => { positionCalls++; }, close() {} };
  const results = makeResults(8);

  const display = displayResults({
    doc,
    current,
    results,
    win,
    original: false,
    acquireResources: async () => makeResourceLease().lease,
    isCurrent: () => true,
    onEntry() {},
  });

  // Immediately after call: only the first entry is mounted and positioned
  const mountedSync = body.querySelectorAll('.result-section');
  assert.equal(mountedSync.length, 1, 'only the first entry should mount synchronously when rAF is available');
  assert.match(mountedSync[0].textContent, /word-0/);
  assert.match(mountedSync[0].textContent, /def-0/);
  assert.equal(positionCalls, 1, 'first entry mount must trigger current.position() immediately');
  assert.equal(rafQueue.size, 1, 'remaining entries must be scheduled via requestAnimationFrame');

  // Flush first frame -> mounts next chunk (still leaving remaining entries for subsequent frame)
  assert.equal(flushRaf(), 1);
  const mountedAfterFrame1 = body.querySelectorAll('.result-section');
  assert.ok(mountedAfterFrame1.length > 1 && mountedAfterFrame1.length < 8,
    `first animation frame should mount a partial batch (got ${mountedAfterFrame1.length})`);
  assert.equal(rafQueue.size, 1, 'another animation frame should be scheduled for the remaining entries');

  const [pendingId, capturedCb] = [...rafQueue.entries()][0];
  const countBeforeClose = mountedAfterFrame1.length;
  display.close();

  assert.ok(cancelledFrames.includes(pendingId), 'close() must cancel the pending animation frame immediately');
  assert.equal(rafQueue.size, 0);

  // Even if the cancelled callback somehow fires late, no DOM may be appended
  capturedCb(Date.now());
  assert.equal(body.querySelectorAll('.result-section').length, countBeforeClose,
    'cancelled frame must never append remaining entries after close()');

  await display.ready;
});

test('Stage 4B: displayResults stops on isCurrent()=false, appends load-more after batch, and falls back synchronously without rAF', async () => {
  // 1) isCurrent() becomes false before remaining frames fire
  {
    const { doc, win, rafQueue, flushRaf } = makeEnv({ withRaf: true });
    const body = new DomNode(doc, 'div');
    let active = true;
    const display = displayResults({
      doc,
      current: { body, position() {}, close() {} },
      results: makeResults(8),
      win,
      original: false,
      acquireResources: async () => makeResourceLease().lease,
      isCurrent: () => active,
      onEntry() {},
    });

    assert.equal(body.querySelectorAll('.result-section').length, 1);
    assert.equal(rafQueue.size, 1);

    active = false;
    flushRaf();
    assert.equal(body.querySelectorAll('.result-section').length, 1,
      'no further entries may mount once isCurrent() returns false');
    assert.equal(rafQueue.size, 0, 'no new frame may be scheduled once isCurrent() is false');
    await display.ready;
  }

  // 2) Full streamed batch (>12 entries) mounts all 12 in order and places load-more button at the end
  {
    const { doc, win, rafQueue, flushRaf } = makeEnv({ withRaf: true });
    const body = new DomNode(doc, 'div');
    const display = displayResults({
      doc,
      current: { body, position() {}, close() {} },
      results: makeResults(14),
      win,
      original: false,
      acquireResources: async () => makeResourceLease().lease,
      isCurrent: () => true,
      onEntry() {},
    });

    assert.equal(body.querySelectorAll('.result-section').length, 1);
    assert.equal(body.querySelector('.load-more'), null, 'load-more should not appear before the batch finishes mounting');

    let guard = 0;
    while (rafQueue.size > 0 && guard++ < 20) flushRaf();
    await display.ready;

    const sections = body.querySelectorAll('.result-section');
    assert.equal(sections.length, 12);
    assert.deepEqual(sections.map(s => s.querySelector('.query-match').textContent),
      Array.from({ length: 12 }, (_, i) => `Dict · word-${i}`));
    const more = body.querySelector('.load-more');
    assert.ok(more, 'load-more button must be appended when more than 12 results exist');
    assert.equal(body.children.at(-1), more, 'load-more button must stay at the end after all 12 entries');
    assert.equal(more.disabled, false);

    // Click load-more for batch 2 (2 remaining entries: 1 sync + 1 via rAF)
    more.click();
    assert.equal(body.querySelectorAll('.result-section').length, 13, 'batch 2 must mount its first entry synchronously');
    assert.equal(rafQueue.size, 1);
    flushRaf();
    await flush();
    assert.equal(body.querySelectorAll('.result-section').length, 14);
    assert.equal(body.querySelector('.load-more'), null, 'load-more must disappear once all results are shown');
  }

  // 3) Environment without requestAnimationFrame keeps synchronous mounting compatibility
  {
    const { doc, win } = makeEnv({ withRaf: false });
    const body = new DomNode(doc, 'div');
    const display = displayResults({
      doc,
      current: { body, position() {}, close() {} },
      results: makeResults(8),
      win,
      original: false,
      acquireResources: async () => makeResourceLease().lease,
      isCurrent: () => true,
      onEntry() {},
    });

    assert.equal(body.querySelectorAll('.result-section').length, 8,
      'without requestAnimationFrame, all entries in the batch must mount synchronously');
    await display.ready;
  }
});

test('Stage 4B: displayResults parses each entry HTML once across text preview, native prep, and onError fallback, and starts entry 1 native prep immediately', async t => {
  const writeSpy = t.mock.method(Tokenizer.prototype, 'write');

  // 1) Entry 1 native prep starts immediately before rAF mounts entries 2..8, and each entry parses HTML only once
  {
    const { doc, win, rafQueue, flushRaf, iframes } = makeEnv({ withRaf: true });
    const body = new DomNode(doc, 'div');
    let resourceAcquires = 0;
    const { lease } = makeResourceLease();
    const display = displayResults({
      doc,
      current: { body, position() {}, close() {} },
      results: makeResults(8, { html: i => `<div class="def">definition-${i}</div>` }),
      win,
      original: true,
      acquireResources: async () => { resourceAcquires++; return lease; },
      isCurrent: () => true,
      onEntry() {},
    });

    // Before flushing any rAF, entry 0's native preparation must already run
    await flush();
    assert.equal(body.querySelectorAll('.result-section').length, 1, 'only entry 1 should be mounted before rAF');
    assert.equal(resourceAcquires, 1, 'native worker should start acquiring resources for entry 1 before remaining frames');
    assert.equal(iframes.length, 1, 'entry 1 native iframe should mount before entries 2..8 are even created');
    assert.equal(writeSpy.mock.callCount(), 1, 'entry 1 text preview + native preparation must share one parse5 parse');

    // Drain remaining frames and wait for full batch
    let guard = 0;
    while (rafQueue.size > 0 && guard++ < 20) {
      flushRaf();
      await flush();
    }
    await display.ready;

    assert.equal(body.querySelectorAll('.result-section').length, 8);
    assert.equal(iframes.length, 8);
    assert.equal(writeSpy.mock.callCount(), 8, '8 entries across text + native must parse HTML exactly 8 times total');
    display.close();
  }

  // 2) onError fallback reuses the same parsed AST without reparsing, and oversized HTML keeps error message
  {
    writeSpy.mock.resetCalls();
    const { doc, win, iframes } = makeEnv({ withRaf: false, brokenFrame: true });
    const body = new DomNode(doc, 'div');
    const statuses = [];
    const diagnostics = [];
    const { lease } = makeResourceLease();
    const display = displayResults({
      doc,
      current: { body, position() {}, close() {} },
      results: [
        { dictionaryName: 'Dict', dictionaryPath: '/dict/test.mdx', headword: 'ok', kind: 'exact', html: '<p>safe fallback text</p>' },
        { dictionaryName: 'Dict', dictionaryPath: '/dict/test.mdx', headword: 'huge', kind: 'exact', html: 'x'.repeat(4_000_001) },
      ],
      win,
      original: true,
      acquireResources: async () => lease,
      isCurrent: () => true,
      onEntry() {},
      onStatus: msg => statuses.push(msg),
      onDiagnostics: details => diagnostics.push(...details),
    });

    await display.ready;
    assert.equal(writeSpy.mock.callCount(), 1, 'only the valid entry is parsed once; oversized entry rejects before parsing');
    assert.equal(iframes.length, 1);

    // Trigger broken iframe load -> mountNativeDefinition invokes onError -> fallback text render reuses parsed AST
    iframes[0].dispatchEvent(new Event('load'));
    assert.equal(writeSpy.mock.callCount(), 1, 'onError fallback renderDefinition must reuse parsed AST without reparsing');

    const contents = body.querySelectorAll('.result-content');
    assert.match(contents[0].textContent, /safe fallback text/);
    assert.ok(statuses.some(msg => msg.startsWith('原有排版显示失败，已保留文字释义：')), 'onError must report fallback status');
    assert.match(contents[1].textContent, /词条过大/);
    assert.ok(diagnostics.some(item => item.includes('词条过大')), 'oversized entry must still report diagnostic');
    display.close();
  }
});

test('Stage 4B: popup end-to-end with native <audio>/<source> defers reads when autoPronounce=false and plays with fallback on click', async t => {
  const mp3 = { bytes: Uint8Array.of(1, 2, 3), mime: 'audio/mpeg' };
  const spx = { bytes: speexSilence(4, 1), mime: 'audio/ogg' };
  const files = { 'ok.mp3': mp3, 'a.spx': spx };
  let wasmLoads = 0;
  setSpeexLoader(() => {
    wasmLoads++;
    return readFile(new URL('../src/vendor/speex/decoder.wasm', import.meta.url));
  });
  t.after(() => setSpeexLoader(undefined));
  const { lease, reads } = makeResourceLease(files);
  const playedSrcs = [];
  let waitPlayResolve;
  const waitForPlayCount = count => new Promise(resolve => {
    if (playedSrcs.length >= count) { resolve(); return; }
    waitPlayResolve = () => { if (playedSrcs.length >= count) { waitPlayResolve = undefined; resolve(); } };
  });

  const env = makeEnv({
    withRaf: false,
    onAudioPlay: async node => {
      playedSrcs.push(node.src);
      waitPlayResolve?.();
    },
  });
  const audioURLSpy = t.mock.method(ResourceScope.prototype, 'audioURL');

  const source = { id: 'local:/dict/d.mdx', kind: 'local', path: '/dict/d.mdx', name: 'TestDict', enabled: true };
  let request = 0;
  const controller = createPopupController({
    Zotero: { Utilities: { Internal: { copyTextToClipboard() {} } } },
    Cu: { unwaiveXrays: v => v },
    view: {},
    win: env.win,
    internal: {},
    readerWindow: env.win,
    reader: { type: 'pdf' },
    staticPool: undefined,
    advanceRequest: () => ++request,
    getRequest: () => request,
    getSession: () => 1,
    isStopped: () => false,
    getPref: key => ({ displayMode: 'original', queryMode: 'single', wordForms: false, autoPronounce: false, pronunciation: 'first' }[key]),
    setPref() {},
    savePopupSize() {},
    getSources: () => [source],
    selectedSource: () => source,
    selectSource: async () => true,
    fillSelect() {},
    dictionaryPool: {
      acquire: async () => ({
        dictionary: {
          lookup: async () => [{
            headword: 'hello',
            html: '<audio><source src="missing.spx"><source src="ok.mp3"></audio><audio src="a.spx"></audio>',
          }],
          stats: {},
        },
        release() {},
      }),
    },
    resourcePool: { acquire: async () => lease },
    translate: async () => { throw new Error('unexpected online'); },
    vocabulary: { add: row => row },
    getMode: () => 'original',
    log: error => { throw error; },
    i18n: createI18n('zh-CN'),
  });
  t.after(() => controller.close());

  await controller.show('hello', 20, 20);
  assert.equal(env.iframes.length, 1);
  env.iframes[0].dispatchEvent(new Event('load'));
  await flush();

  // autoPronounce=false: 0 audioURL calls, 0 resource reads, and 0 WASM loads after full mount
  assert.equal(audioURLSpy.mock.callCount(), 0, 'mounting native <audio> with autoPronounce=false must call audioURL 0 times');
  assert.deepEqual(reads, []);
  assert.equal(wasmLoads, 0);

  const card = controller.currentCard();
  assert.equal(card.audioButton.disabled, false, 'Pronounce button must be enabled for native <audio> controls');
  assert.equal(card.replayButton.disabled, true, 'Replay button stays disabled before playback');

  // Click popup Pronounce button -> loads on demand, falls back missing.spx -> ok.mp3, enables Replay
  card.audioButton.click();
  await flush(20);
  assert.deepEqual(reads, ['missing.spx', 'ok.mp3']);
  assert.equal(playedSrcs.length, 1);
  assert.equal(card.replayButton.disabled, false, 'Replay button must be enabled after fallback playback succeeds');

  // Click Replay -> replays ok.mp3 from cached URL without re-reading
  card.replayButton.click();
  await flush(20);
  assert.equal(playedSrcs.length, 2);
  assert.equal(playedSrcs[1], playedSrcs[0]);
  assert.deepEqual(reads, ['missing.spx', 'ok.mp3']);

  // Click second inline control (a.spx) -> lazily reads and decodes Speex
  const frameDoc = env.iframes[0].contentDocument;
  const controls = frameDoc.querySelectorAll('[data-mdx-audio]');
  assert.equal(controls.length, 2);
  const playedThird = waitForPlayCount(3);
  const clickEvent = new Event('click', { cancelable: true });
  Object.defineProperty(clickEvent, 'target', { value: controls[1] });
  frameDoc.dispatchEvent(clickEvent);
  await playedThird;
  assert.ok(reads.includes('a.spx'), 'clicking inline a.spx control must load Speex audio on demand');
  assert.equal(wasmLoads, 1, 'Speex WASM must load only when a.spx is explicitly played');
  assert.equal(playedSrcs.length, 3);
});

async function verifyPronunciationPermission(t, locale) {
  const mp3 = { bytes: Uint8Array.of(1, 2, 3), mime: 'audio/mpeg' };
  const { lease } = makeResourceLease({ 'ok.mp3': mp3 });
  let blocked = true;
  let attempts = 0;

  const env = makeEnv({
    withRaf: false,
    onAudioPlay: async () => {
      attempts++;
      if (blocked) throw new DOMException('autoplay denied', 'NotAllowedError');
    },
  });

  const source = { id: 'local:/dict/d.mdx', kind: 'local', path: '/dict/d.mdx', name: 'TestDict', enabled: true };
  let request = 0;
  const controller = createPopupController({
    Zotero: { Utilities: { Internal: { copyTextToClipboard() {} } } },
    Cu: { unwaiveXrays: v => v },
    view: {},
    win: env.win,
    internal: {},
    readerWindow: env.win,
    reader: { type: 'pdf' },
    staticPool: undefined,
    advanceRequest: () => ++request,
    getRequest: () => request,
    getSession: () => 1,
    isStopped: () => false,
    getPref: key => ({ displayMode: 'original', queryMode: 'single', wordForms: false, autoPronounce: true, pronunciation: 'first' }[key]),
    setPref() {},
    savePopupSize() {},
    getSources: () => [source],
    selectedSource: () => source,
    selectSource: async () => true,
    fillSelect() {},
    dictionaryPool: {
      acquire: async () => ({
        dictionary: {
          lookup: async () => [{
            headword: 'hello',
            html: '<audio><source src="missing.spx"><source src="ok.mp3"></audio>',
          }],
          stats: {},
        },
        release() {},
      }),
    },
    resourcePool: { acquire: async () => lease },
    translate: async () => { throw new Error('unexpected online'); },
    vocabulary: { add: row => row },
    getMode: () => 'original',
    log: error => { throw error; },
    i18n: createI18n(locale),
  });
  t.after(() => controller.close());

  await controller.show('hello', 20, 20);
  env.iframes[0].dispatchEvent(new Event('load'));
  await flush(30);

  const card = controller.currentCard();
  const root = card.host.shadowRoot;
  const slotFooter = root.querySelector('.source-footer');
  const slotDiagnostic = root.querySelector('.source-diagnostic');
  const queryDiagnostics = root.querySelector('.query-diagnostics');
  const [control] = env.iframes[0].contentDocument.querySelectorAll('[data-mdx-audio]');
  assert.equal(control.textContent, locale === 'en-US' ? 'Play audio' : '播放发音');

  // Autoplay attempt ran once and failed with NotAllowedError -> completely silenced, no diagnostic residue
  assert.equal(attempts, 1);
  assert.match(slotFooter.textContent, locale === 'en-US' ? /^TestDict · 1 results/ : /^TestDict · 1 条结果/);
  assert.doesNotMatch(slotDiagnostic.textContent, /autoplay denied|missing\.spx/);
  assert.equal(queryDiagnostics.hidden, true);
  assert.equal(card.audioButton.disabled, false);
  assert.equal(card.replayButton.disabled, true);

  // Manual click while STILL blocked -> surfaces explicit permission error to the user
  card.audioButton.click();
  await flush(30);
  assert.equal(attempts, 2);
  assert.match(slotFooter.textContent, locale === 'en-US'
    ? /^Pronunciation failed: Playback permission was blocked/
    : /^发音播放失败：播放权限被阻止/);
  assert.match(slotDiagnostic.textContent, /autoplay denied/);
  if (locale === 'en-US') assert.doesNotMatch(slotFooter.textContent + slotDiagnostic.textContent, /\p{Script=Han}/u);
  assert.equal(card.replayButton.disabled, true);

  // Manual click after unblocking -> plays cleanly and enables Replay
  blocked = false;
  card.audioButton.click();
  await flush(30);
  assert.equal(attempts, 3);
  assert.equal(slotFooter.textContent, locale === 'en-US' ? 'Playing pronunciation' : '正在播放发音');
  assert.equal(card.replayButton.disabled, false);
}

test('Stage 4B: popup end-to-end with autoPronounce=true silences NotAllowedError with zero diagnostic residue and supports manual retry',
  t => verifyPronunciationPermission(t, 'zh-CN'));
test('Stage 6A: English autoplay silences NotAllowedError and manual playback still shows the permission error',
  t => verifyPronunciationPermission(t, 'en-US'));

test('Stage 4B: CONTROLS_STYLE styles span[data-mdx-audio-candidates] as a compact focusable button across themes', async t => {
  for (const theme of ['original', 'light', 'dark']) {
    const env = makeEnv();
    const scope = new ResourceScope({ read: async () => null }, env.win);
    t.after(() => scope.close());
    const plan = await prepareNativeDefinition('<audio src="voice.spx"></audio>', scope);
    const dispose = mountNativeDefinition(env.doc, env.doc.body, plan, scope, {
      appearance: { theme, fontSize: 16 },
      onError: err => assert.fail(err),
    });
    t.after(() => dispose());

    env.iframes[0].dispatchEvent(new Event('load'));
    const frameDoc = env.iframes[0].contentDocument;
    // Structure and theme live in separate style elements.
    const style = { textContent: frameDoc.head.querySelectorAll('style').map(node => node.textContent).join('\n') };
    assert.ok(style.textContent, `style element must exist in ${theme} theme`);
    assert.match(style.textContent, /span\[data-mdx-audio-candidates\]\s*\{[^}]*display:\s*inline-flex/s);
    assert.match(style.textContent, /span\[data-mdx-audio-candidates\]\s*\{[^}]*align-items:\s*center/s);
    assert.match(style.textContent, /span\[data-mdx-audio-candidates\]\s*\{[^}]*border-radius:/s);
    assert.match(style.textContent, /span\[data-mdx-audio-candidates\]\s*\{[^}]*padding:/s);
    assert.match(style.textContent, /span\[data-mdx-audio-candidates\]\s*\{[^}]*border:/s);
    assert.match(style.textContent, /span\[data-mdx-audio-candidates\]\s*\{[^}]*font-size:/s);
    assert.match(style.textContent, /span\[data-mdx-audio-candidates\]:focus-visible\s*\{[^}]*outline:/s);
    if (theme === 'dark') {
      assert.match(style.textContent, /filter:\s*invert\(\.92\)\s*hue-rotate\(180deg\)/);
    }

    const [button] = frameDoc.querySelectorAll('span[data-mdx-audio-candidates]');
    assert.ok(button, `controlled audio button must mount in ${theme} theme`);
    assert.equal(button.getAttribute('role'), 'button');
    assert.equal(button.getAttribute('tabindex'), '0');
    assert.equal(button.getAttribute('aria-label'), '播放发音');
    assert.equal(button.getAttribute('title'), 'SPX/Speex 发音（插件离线解码）');
    assert.equal(env.iframes[0].getAttribute('title'), '词典原有排版');
  }
});

test('Stage 4B: popup end-to-end multi-entry rAF streaming cancels cleanly on cancelQuery() without hanging show()', async t => {
  const env = makeEnv({ withRaf: true });
  const { lease } = makeResourceLease();
  const source = { id: 'local:/dict/d.mdx', kind: 'local', path: '/dict/d.mdx', name: 'TestDict', enabled: true };
  let request = 0;
  const controller = createPopupController({
    Zotero: { Utilities: { Internal: { copyTextToClipboard() {} } } },
    Cu: { unwaiveXrays: v => v },
    view: {},
    win: env.win,
    internal: {},
    readerWindow: env.win,
    reader: { type: 'pdf' },
    staticPool: undefined,
    advanceRequest: () => ++request,
    getRequest: () => request,
    getSession: () => 1,
    isStopped: () => false,
    getPref: key => ({ displayMode: 'original', queryMode: 'single', wordForms: false, autoPronounce: false }[key]),
    setPref() {},
    savePopupSize() {},
    getSources: () => [source],
    selectedSource: () => source,
    selectSource: async () => true,
    fillSelect() {},
    dictionaryPool: {
      acquire: async () => ({
        dictionary: {
          lookup: async () => Array.from({ length: 8 }, (_, i) => ({ headword: `w-${i}`, html: `<p>body-${i}</p>` })),
          stats: {},
        },
        release() {},
      }),
    },
    resourcePool: { acquire: async () => lease },
    translate: async () => { throw new Error('unexpected online'); },
    vocabulary: { add: row => row },
    getMode: () => 'original',
    log: error => { throw error; },
    i18n: createI18n('zh-CN'),
  });
  t.after(() => controller.close());

  const showPromise = controller.show('w', 20, 20);
  await flush(20);

  const card = controller.currentCard();
  assert.equal(card.body.querySelectorAll('.result-section').length, 1, 'only first result mounts synchronously');
  assert.ok(env.rafQueue.size >= 1, 'pending animation frames must be scheduled');

  const queuedIds = [...env.rafQueue.keys()];
  controller.cancelQuery();
  await showPromise;

  assert.equal(env.rafQueue.size, 0, 'cancelQuery() must cancel all pending animation frames');
  for (const id of queuedIds) {
    assert.ok(env.cancelledFrames.includes(id), `frame ${id} must be cancelled on cancelQuery()`);
  }
  assert.equal(card.body.querySelectorAll('.result-section').length, 1, 'no remaining entries may mount after cancelQuery()');
});

test('Stage 6A: word form and load-more labels use the requested UI language and default to Chinese', async t => {
  for (const [options, matchLabel, moreLabel] of [
    [{}, 'Dict · word-0（词形命中）', '显示更多释义（12/13）'],
    [{ i18n: createI18n('en-US') }, 'Dict · word-0 (word form)', 'Show more definitions (12/13)'],
  ]) {
    const { doc, win } = makeEnv();
    const body = new DomNode(doc, 'div');
    const results = makeResults(13);
    results[0].kind = 'form';
    const display = displayResults({
      doc, win, current: { body, position() {}, close() {} }, results,
      original: false, isCurrent: () => true, ...options,
    });
    t.after(() => display.close());
    await display.ready;
    assert.equal(body.querySelector('.query-match').textContent, matchLabel);
    const more = body.querySelector('.load-more');
    assert.equal(more.textContent, moreLabel);
    more.click();
    await flush();
    assert.equal(body.querySelectorAll('.result-section').length, 13);
  }
});

test('Stage 6A: English native layout errors retain the plain text definition and localize resource details', async t => {
  const { doc, win, iframes } = makeEnv({ brokenFrame: true });
  const body = new DomNode(doc, 'div');
  const { lease } = makeResourceLease();
  const statuses = [];
  let diagnostics;
  const display = displayResults({
    doc, win, current: { body, position() {}, close() {} },
    results: makeResults(1, { html: () => '<p>safe fallback text</p>' }), original: true,
    acquireResources: async () => lease, isCurrent: () => true, i18n: createI18n('en-US'),
    onStatus: message => statuses.push(message),
    onDiagnostics: (details, sources) => { diagnostics = [...details, ...sources]; },
  });
  t.after(() => display.close());
  await display.ready;
  iframes[0].dispatchEvent(new Event('load'));
  assert.match(body.querySelector('.result-content').textContent, /safe fallback text/);
  assert.deepEqual(statuses, [
    'Could not display the original layout: Could not create the dictionary display area.',
    'Could not display the original layout. The text definition is still available: Could not create the dictionary display area.',
  ]);
  assert.deepEqual(diagnostics, ['/dict/test.mdx\nResource folder candidates: /dict\nMDD search order: None']);
});

test('Stage 6A: native controls and media statuses are English, including missing and failed playback', async t => {
  let playError;
  const { doc, win, iframes, media } = makeEnv({
    onAudioPlay: async () => { if (playError) throw playError; },
  });
  const i18n = createI18n('en-US');
  const { lease } = makeResourceLease({
    'voice.mp3': { bytes: Uint8Array.of(1, 2, 3), mime: 'audio/mpeg' },
    'broken.spx': { bytes: Uint8Array.of(1), mime: 'audio/ogg' },
  });
  const scope = new ResourceScope(lease.resources, win);
  t.after(() => scope.close());
  const plan = await prepareNativeDefinition(
    '<img src="missing.png"><audio src="voice.mp3"></audio><audio src="broken.spx"></audio>' +
    '<a href="sound://missing.mp3">Another recording</a>', scope, { i18n });
  const statuses = [];
  let play;
  const dispose = mountNativeDefinition(doc, doc.body, plan, scope, {
    i18n, onStatus: message => statuses.push(message),
    onAudio: event => { if (event.keys) play = event.play; },
    onError: error => assert.fail(error),
  });
  t.after(dispose);
  const [iframe] = iframes;
  iframe.dispatchEvent(new Event('load'));
  const frame = iframe.contentDocument;
  const [image] = frame.querySelectorAll('img');
  const [mp3, spx, link] = frame.querySelectorAll('[data-mdx-audio]');
  assert.equal(iframe.getAttribute('title'), 'Original dictionary layout');
  assert.equal(image.getAttribute('alt'), 'Image not found');
  assert.equal(image.getAttribute('title'), 'Not found: missing.png');
  assert.equal(mp3.textContent, 'Play audio');
  assert.equal(mp3.getAttribute('aria-label'), 'Play audio');
  assert.equal(mp3.getAttribute('title'), 'MP3 pronunciation');
  assert.equal(spx.getAttribute('title'), 'SPX/Speex pronunciation (decoded offline by LexiBridge)');
  assert.equal(link.getAttribute('aria-label'), 'Play audio');
  assert.deepEqual(statuses, []);

  await play('voice.mp3');
  media.at(-1).dispatchEvent(new Event('ended'));
  await play('missing.mp3');
  playError = new DOMException('Unsupported encoding', 'NotSupportedError');
  await play('voice.mp3');
  playError = undefined;
  await play('voice.mp3');
  media.at(-1).dispatchEvent(new Event('error'));
  await play('broken.spx');
  assert.deepEqual(statuses, [
    'Loading pronunciation…', 'Playing pronunciation', 'Pronunciation finished',
    'Loading pronunciation…', 'Pronunciation failed: Audio not found: missing.mp3',
    'Loading pronunciation…', 'Pronunciation failed: Unsupported encoding',
    'Loading pronunciation…', 'Playing pronunciation',
    'Audio playback failed: The file may be damaged or in an unsupported format.',
    'Loading pronunciation…', 'Pronunciation failed: Could not decode the Speex audio: broken.spx',
  ]);
  assert.doesNotMatch([...statuses, ...scope.missing].join('\n'), /\p{Script=Han}/u);
});

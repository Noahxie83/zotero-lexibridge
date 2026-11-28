import test from 'node:test';
import assert from 'node:assert/strict';
import * as selection from '../src/selection-query.js';
import { createQueryScope, querySources } from '../src/query-sources.js';
import { createOnlineTranslator } from '../src/online-translators.js';
import * as catalog from '../src/online-engine-catalog.js';
import { settingsBackup, validateSettings } from '../src/settings-backup.js';

import { api, makeDictionary } from './fixtures.mjs';
import { formatFS } from './format-fixtures.mjs';
const local = id => ({ id, kind: 'local', name: id, path: id, enabled: true });
const online = (id, engineId = id, enabled = true) => ({ id, kind: 'online', name: id, engineId, enabled });
const sentence = { text: 'x'.repeat(600), translationText: 'x'.repeat(600), candidates: [], kind: 'sentence' };
const ok = data => ({ status: 200, responseText: JSON.stringify(data) });

test('Query classification keeps local candidates bounded and preserves up to 1200 translation characters', () => {
  for (const [value, kind] of [
    ['analysis', 'word'], ['neural network', 'phrase'], ['two words.', 'phrase'],
    ['This works well.', 'sentence'], ['one two three four five', 'sentence'],
  ]) {
    const query = selection.queryFromText(value);
    assert.equal(query.kind, kind);
    assert.equal(selection.classifyQuery(query), kind);
  }
  for (const value of ['x'.repeat(257), 'word '.repeat(17).trim(), 'x'.repeat(1200)]) {
    assert.deepEqual(selection.queryFromText(value, 'selection'),
      { text: value, candidates: [], translationText: value, source: 'selection', kind: 'sentence' });
  }
  assert.equal(selection.queryFromText('x'.repeat(1201)), null);
  assert.equal(selection.queryFromText(' \u200b '), null);
  assert.equal(selection.queryFromText('nul\0query'), null);
  const query = selection.queryFromText('  Cafe\u0301\u00ad  results. ');
  assert.equal(query.translationText, 'Café results.');
});

test('Reader selection rebuilds more than 1024 glyphs and uses the normalized online limit', () => {
  const chars = Array.from({ length: 1150 }, (_, i) => ({ c: i === 1100 ? 'β' : 'a' }));
  const view = { _pdfPages: [{ chars }], _selectionRanges: [{ pageIndex: 0, anchorOffset: 0, headOffset: chars.length }] };
  const { query } = selection.readSelection({}, view);
  assert.equal(query.translationText.length, 1150);
  assert.equal(query.translationText[1100], 'β');
  assert.deepEqual(query.candidates, []);
  view._selectionRanges[0].text = query.translationText.repeat(2);
  assert.ok(selection.selectionSignature({}, view).endsWith(view._selectionRanges[0].text.slice(0, 1200)));
});

test('Long queries promote enabled online sources while single and disabled routing remain strict', async () => {
  const sources = [local('one'), online('disabled', 'bing', false), online('g', 'google'), local('two'), online('y', 'youdao')];
  const calls = [];
  const options = {
    targetLanguage: 'ja',
    load: async id => assert.fail('a long text must not load ' + id),
    translate: async (_query, source, _scope, language) => {
      calls.push([source.id, language]);
      return [{ text: '訳', engineId: source.engineId }];
    },
  };
  const all = await querySources(sentence, sources, { ...options, mode: 'all' });
  assert.deepEqual(all.groups.map(g => [g.sourceId, g.status]), [['g', 'ready'], ['y', 'ready'], ['one', 'empty'], ['two', 'empty']]);
  assert.deepEqual(calls, [['g', { targetLanguage: 'ja' }], ['y', { targetLanguage: 'ja' }]]);
  assert.deepEqual(all.errors, []);
  assert.match(all.groups[2].warnings[0], /256 字符.*16 词/);
  const fallback = await querySources(sentence, sources, { ...options, mode: 'fallback' });
  assert.deepEqual(fallback.groups.map(g => g.sourceId), ['g']);
  const disabled = await querySources(sentence, sources, { ...options, mode: 'fallback', smartRouting: false });
  assert.deepEqual(disabled.groups.map(g => g.sourceId), ['one', 'g']);
  const single = await querySources(sentence, sources, options);
  assert.deepEqual(single.groups.map(g => [g.sourceId, g.status]), [['one', 'empty']]);
  const noSilentSwitch = await querySources(sentence, sources.slice(1), options);
  assert.deepEqual(noSilentSwitch.groups, []);
});

test('Short inputs keep configured source order even when the user put online first', async () => {
  const query = { text: 'word', translationText: 'word', candidates: ['word'], kind: 'word' };
  const sources = [online('y', 'youdao'), local('one'), online('g', 'google')];
  const options = { mode: 'all',
    load: async () => ({ lookup: async () => [] }), translate: async () => [],
  };
  const result = await querySources(query, sources, options);
  assert.deepEqual(result.groups.map(g => g.sourceId), ['y', 'one', 'g']);
});

const languages = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de'];
const edgeLanguage = value => ({ 'zh-CN': 'zh-Hans', 'zh-TW': 'zh-Hant' }[value] || value);
const youdaoLanguage = value => ({ 'zh-CN': 'zh-CHS', 'zh-TW': 'zh-CHT' }[value] || value);
const byProvider = {
  google: { send: language => language, body: (word) => [[[word]], null, 'en'] },
  bing: { send: edgeLanguage, body: (word, to) => [{ translations: [{ text: word, to }] }] },
  youdao: { send: youdaoLanguage, body: (word, to) => ({ errorCode: 0, translation: [word], to }) },
  mymemory: { send: language => language, body: word => ({ responseStatus: 200, responseData: { translatedText: word } }) },
};

for (const [engine, provider] of Object.entries(byProvider)) {
  test(engine + ' sends seven mapped targets and separates cached results by target', async () => {
    const payload = '長'.repeat(1200), seen = [];
    const translate = createOnlineTranslator({ HTTP: { request: async (method, rawURL, options) => {
      const url = new URL(rawURL), params = url.searchParams;
      const form = new URLSearchParams(options.body);
      const pair = params.get('langpair');
      const sent = params.get('tl') ?? params.get('to') ?? form.get('to') ?? pair.split('|')[1];
      if (engine === 'mymemory') assert.equal(pair, (sent === 'en' ? 'zh-CN' : 'en') + '|' + sent);
      const text = engine === 'bing' ? JSON.parse(options.body)[0] : params.get('q') ?? form.get('q');
      assert.equal(text, payload);
      assert.equal(options.anon, true);
      seen.push([method, sent]);
      return ok(provider.body('translation ' + sent, sent));
    } } });
    for (const language of languages) {
      const args = [{ translationText: payload }, online(engine), createQueryScope(), { targetLanguage: language }];
      const [result] = await translate(...args);
      assert.equal(result.targetLanguage, provider.send(language));
      assert.equal(result.text, 'translation ' + provider.send(language));
      if (engine === 'mymemory') assert.equal(result.sourceLanguage, language === 'en' ? 'zh-CN' : 'en');
      await translate(...args);
    }
    assert.deepEqual(seen.map(([, sent]) => sent), languages.map(provider.send));
    assert.equal((await translate({ translationText: payload }, online(engine), createQueryScope()))[0].targetLanguage, provider.send('zh-CN'));
    for (const text of ['', ' ', 'x'.repeat(1201), 'x\0y']) {
      await assert.rejects(translate({ translationText: text }, online(engine), createQueryScope()), { code: 'INVALID_QUERY' });
    }
    await assert.rejects(translate({ translationText: 'word' }, online(engine), createQueryScope(), { targetLanguage: 'es' }), { code: 'UNSUPPORTED_LANGUAGE' });
    assert.equal(seen.length, 7);
  });
}

test('MyMemory rejects English-only input when translating into English without sending it', async () => {
  const translate = createOnlineTranslator({ HTTP: { request: () => assert.fail('never send an English-to-English request') } });
  await assert.rejects(translate({ translationText: 'Hello world!' }, online('mymemory'), createQueryScope(), { targetLanguage: 'en' }),
    { code: 'UNSUPPORTED_LANGUAGE', message: 'MyMemory 英译英不支持，请切换目标语言或翻译源' });
});

test('Non-default targets are validated against the exact provider response language', async () => {
  for (const [engine, target] of [['bing', 'zh-Hans'], ['youdao', 'zh-CHS']]) {
    const translate = createOnlineTranslator({ HTTP: { request: async () => ok(byProvider[engine].body('translation', target)) } });
    await assert.rejects(translate({ translationText: 'word' }, online(engine), createQueryScope(), { targetLanguage: 'zh-TW' }), { code: 'MALFORMED_RESPONSE' });
  }
});

test('Backup v1 keeps the three new settings optional and validates their types and enums', () => {
  const settings = { targetLanguage: 'fr', smartRouting: false, autoPronounce: true };
  const backup = JSON.parse(settingsBackup(key => settings[key]));
  assert.equal(backup.version, 1);
  assert.deepEqual({ ...validateSettings(backup) }, settings);
  const old = { ...backup, settings: { enabled: false } };
  assert.deepEqual({ ...validateSettings(old) }, { enabled: false });
  for (const invalid of [{ targetLanguage: 'es' }, { smartRouting: 'false' }, { autoPronounce: 1 }]) {
    assert.throws(() => validateSettings({ ...backup, settings: invalid }));
  }
  assert.deepEqual(catalog.TARGET_LANGUAGES, languages);
  for (const engine of catalog.ONLINE_ENGINE_IDS) assert.match(catalog.onlineEngine(engine).disclosure, /1200 字符/);
});

const descendants = node => [node, ...node.children.flatMap(descendants)];
class Element extends EventTarget {
  children = [];
  dataset = {};
  attributes = {};
  style = {};
  classList = { add() {} };
  isConnected = true;
  valueText = '';

  constructor(doc, tag) { super(); this.ownerDocument = doc; this.tagName = tag; }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.append(node); }
  replaceChildren(...nodes) { this.children = nodes; this.valueText = ''; }
  insertBefore(node, next) { this.children.splice(this.children.indexOf(next), 0, node); }
  get textContent() { return this.valueText + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.valueText = String(value); }
  setAttribute(key, value) {
    this.attributes[key] = value;
    if (key === 'data-mdx-audio') this.dataset.mdxAudio = value;
  }
  removeAttribute(key) { delete this.attributes[key]; }
  attachShadow() { return this.shadowRoot = new Element(this.ownerDocument, '#shadow'); }
  querySelector(selector) { return descendants(this).find(node => node.className === selector.slice(1)); }
  getBoundingClientRect() { return { width: 400, height: 300 }; }
  remove() { this.isConnected = false; }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}

function popupApp({ settings = {}, request, play = () => {} } = {}) {
  const files = {
    '/dict/A.mdx': makeDictionary([['word', '<a href="sound://pron.mp3">play</a>']]),
    '/dict/B.mdx': makeDictionary([['word', '<a href="sound://pron.mp3">play</a>']]),
    '/dict/pron.mp3': Uint8Array.of(1, 2, 3),
  };
  const win = Object.assign(new EventTarget(), {
    innerWidth: 1000, innerHeight: 800, PDFViewerApplication: {}, setTimeout, clearTimeout, setInterval, clearInterval,
    URL: { createObjectURL: () => 'blob:audio', revokeObjectURL() {} }, Blob,
  });
  function createDocument(defaultView) {
    const doc = Object.assign(new EventTarget(), { defaultView });
    doc.createElementNS = (_, tag) => {
      const el = new Element(doc, tag);
      if (tag === 'iframe') el.contentDocument = createDocument({ ResizeObserver: class { observe() {} disconnect() {} } });
      if (tag === 'audio') Object.assign(el, { play, pause() {} });
      return el;
    };
    doc.createDocumentFragment = () => new Element(doc, '#fragment');
    doc.createTextNode = text => Object.assign(new Element(doc, '#text'), { textContent: text });
    doc.body = new Element(doc, 'body');
    doc.body.scrollHeight = 300;
    doc.head = new Element(doc, 'head');
    doc.querySelectorAll = selector => selector === '[data-mdx-audio]' ? descendants(doc.body).filter(node => node.dataset.mdxAudio) : [];
    return doc;
  }
  const doc = createDocument(win);
  win.document = doc;
  const reader = { type: 'pdf', _internalReader: { _primaryView: { _iframeWindow: win } } };
  const prefs = new Map(Object.entries({ queryMode: 'all', ...settings }).map(([key, value]) => ['localMDXClick.' + key, value]));
  const env = { Zotero: {
    Prefs: { get: key => prefs.get(key), set: (key, value) => prefs.set(key, value) },
    HTTP: { request },
    Reader: { _readers: [reader], unregisterEventListener() {} },
    logError: error => { throw error; },
  }, IOUtils: formatFS(files), Cu: { unwaiveXrays: value => value }, clearInterval() {} };
  const app = api.createApp(env, 'phase4-test');
  return { app, reader, doc, prefs };
}

test('A translation-only popup routes a long query and keeps it in history', async t => {
  const calls = [];
  const { app, reader, doc, prefs } = popupApp({
    settings: { queryMode: 'fallback', targetLanguage: 'fr' },
    request: async (_, url) => {
      const params = new URL(url).searchParams;
      calls.push([params.get('q'), params.get('tl')]);
      return ok([[['bonjour']]]);
    },
  });
  t.after(() => app.stop());
  await app.scanFolder('/dict');
  prefs.set('localMDXClick.sources', JSON.stringify(app.getSources().map(source =>
    source.engineId === 'google' ? { ...source, enabled: true } : source)));
  await app.queryReader(reader, sentence.text);
  const root = doc.body.children.at(-1).shadowRoot;
  assert.deepEqual(calls, [[sentence.text, 'fr']]);
  assert.match(root.querySelector('.body').textContent, /bonjour/);
  assert.equal(descendants(root).find(node => node.dataset.sourceId).dataset.sourceId, 'online:google');
  await app.queryReader(reader, 'word');
  const latest = doc.body.children.at(-1).shadowRoot;
  const back = descendants(latest).find(node => node.tagName === 'button' && (node.attributes['aria-label'] === '返回' || node.textContent === '返回'));
  assert.equal(back.disabled, false);
  back.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match(doc.body.children.at(-1).shadowRoot.querySelector('.body').textContent, /bonjour/);
  assert.equal(calls.length, 1, 'returning uses the same target-aware cache');
});

test('Automatic pronunciation runs once per popup and permission denial leaves manual playback available', async t => {
  let attempts = 0, blocked = true;
  const { app, reader, doc } = popupApp({ settings: { autoPronounce: true }, play: async () => {
    attempts++;
    if (blocked) throw new DOMException('autoplay denied', 'NotAllowedError');
  } });
  t.after(() => app.stop());
  await app.scanFolder('/dict');
  await app.queryReader(reader, 'word');
  const root = doc.body.children.at(-1).shadowRoot;
  const frames = descendants(root).filter(node => node.tagName === 'iframe');
  assert.equal(frames.length, 2);
  for (const frame of frames.reverse()) frame.dispatchEvent(new Event('load'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 1);
  assert.doesNotMatch(root.querySelector('.body').textContent, /播放权限|autoplay denied|正在读取发音/);
  assert.equal(root.querySelector('.query-diagnostics').hidden, true);
  const pronounce = descendants(root).find(node => node.tagName === 'button' && node.textContent === '发音');
  const replay = descendants(root).find(node => node.tagName === 'button' && node.textContent === '重播');
  assert.equal(pronounce.disabled, false);
  assert.equal(replay.disabled, true);
  blocked = false;
  pronounce.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 2);
  assert.equal(replay.disabled, false);
});

test('Default requests retain their exact URL and body bytes', async () => {
  const text = 'Hello, world!';
  const expected = {
    google: ['GET', 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=zh-CN&dt=t&q=Hello%2C%20world!', undefined],
    bing: ['POST', 'https://edge.microsoft.com/translate/translatetext?to=zh-Hans&isEnterpriseClient=false', '["Hello, world!"]'],
    youdao: ['POST', 'https://aidemo.youdao.com/trans', 'from=auto&to=zh-CHS&q=Hello%2C+world%21'],
    mymemory: ['GET', 'https://api.mymemory.translated.net/get?q=Hello%2C+world%21&langpair=en%7Czh-CN', undefined],
  };
  for (const [engine, provider] of Object.entries(byProvider)) {
    let request;
    const translate = createOnlineTranslator({ HTTP: { request: async (method, url, options) => {
      request = [method, url, options.body];
      return ok(provider.body('译文', provider.send('zh-CN')));
    } } });
    await translate({ translationText: text }, online(engine), createQueryScope());
    assert.deepEqual(request, expected[engine]);
  }
});

test('The split application exposes the same public API', t => {
  const { app } = popupApp();
  t.after(() => app.stop());
  assert.deepEqual(Object.keys(app).sort(), [
    'backupSettings', 'chooseDictionary', 'chooseFile', 'chooseResources', 'exportWords',
    'getDictionaries', 'getPath', 'getSources', 'importSettings', 'loadDictionary', 'loadResources',
    'mountPreferences', 'queryReader', 'resetResources', 'scanFolder', 'scanLibrary', 'scanReaders',
    'selectDictionary', 'selectSource', 'start', 'stop', 'vocabulary',
  ].sort());
});

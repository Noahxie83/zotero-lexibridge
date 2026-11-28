import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

test('manifest admits Zotero 10 minor releases and matches the package version', async () => {
  const manifest = JSON.parse(await read('addon/manifest.json'));
  const pkg = JSON.parse(await read('package.json'));
  assert.equal(manifest.applications.zotero.strict_max_version, '10.*');
  assert.equal(manifest.version, pkg.version);
});

test('legacy source settings retain order, identities and flags when AI is appended', async () => {
  const { defaultOnlineSource, onlineEngine, MAX_QUERY_SOURCES } = await import('../src/online-engine-catalog.js');
  const { resolveSources } = await import('../src/source-settings.js');
  const legacy = ['bing', 'google', 'youdao', 'mymemory'].map((id, index) => ({
    ...defaultOnlineSource(id), id: 'legacy:' + id, enabled: index === 0,
  }));
  const sources = resolveSources(JSON.stringify(legacy), []);
  assert.deepEqual(sources.slice(0, -1), legacy);
  assert.deepEqual(sources.at(-1), {
    id: 'online:ai', kind: 'online', engineId: 'ai', name: 'AI 语境释义（BYOK / Ollama）', enabled: false,
  });
  assert.match(onlineEngine('ai').disclosure, /查询词、当前上下文句与文献标题/);
  assert.match(onlineEngine('ai').disclosure, /不会写入设置备份/);
  assert.equal(MAX_QUERY_SOURCES, 5005);
});

test('AI endpoints allow HTTPS or explicit loopback HTTP without credentials', async () => {
  const { validateAiEndpoint } = await import('../src/ai-translate.js');
  for (const endpoint of ['', 'https://example.test/api', 'http://localhost:11434/', 'http://127.0.0.1:11434/api/chat', 'http://[::1]:11434/']) {
    assert.equal(validateAiEndpoint(endpoint), true, endpoint);
  }
  for (const endpoint of [null, 'http://example.test/', 'http://192.168.1.5/', 'http://127.1/', 'http://localhost.evil.test/',
    'https://user:secret@example.test/', 'https://@example.test/', 'https://example.test/\u0085', 'https://example.test/a b',
    'https:///example.test/', 'file:///tmp/a', 'javascript:1', 'chrome://browser/', 'https://example.test/' + 'x'.repeat(512)]) {
    assert.equal(validateAiEndpoint(endpoint), false, String(endpoint));
  }
});

const aiSource = { id: 'online:ai', kind: 'online', name: 'AI', engineId: 'ai', enabled: true };
const mockBody = (body, status = 200) => ({ status, responseText: JSON.stringify(body) });
const aiReply = text => mockBody({ choices: [{ message: { content: text } }] });

test('AI dispatch sends bounded academic context using anonymous, single-attempt HTTP and returns text', async () => {
  const { createOnlineTranslator } = await import('../src/online-translators.js');
  const { querySources } = await import('../src/query-sources.js');
  const calls = [];
  const text = '<b>Academic meaning</b>';
  const Zotero = { HTTP: { request: async (...args) => { calls.push(args); return aiReply(text); } } };
  const endpoint = 'https://example.test/v1/chat/completions';
  const translate = createOnlineTranslator(Zotero, { getAiConfig: () => ({ endpoint, model: 'mini', apiKey: ' key-for-test ' }) });
  const query = { translationText: 'w'.repeat(1200) };
  const context = { sentence: 's'.repeat(601), title: 't'.repeat(201), sourceURL: 'private URL', itemID: 321 };
  const result = await querySources(query, [aiSource], { translate, targetLanguage: 'de', context });
  assert.deepEqual(result.results, [{ type: 'online', sourceId: 'online:ai', engineId: 'ai', targetLanguage: 'de', text }]);
  assert.equal(calls.length, 1);
  const [method, url, options] = calls[0];
  assert.equal(method, 'POST');
  assert.equal(url, endpoint);
  assert.deepEqual(options.headers, { 'Content-Type': 'application/json', Authorization: 'Bearer key-for-test' });
  for (const [key, value] of Object.entries({ responseType: 'text', timeout: 25000, errorDelayMax: 0, noRetryOnThrottle: true,
    logBodyLength: 0, anon: true, followRedirects: false, successCodes: false })) assert.equal(options[key], value, key);
  const payload = JSON.parse(options.body);
  assert.equal(payload.model, 'mini');
  assert.equal(payload.stream, false);
  assert.match(payload.messages[0].content, /de/);
  assert.match(payload.messages[0].content, /plain text/i);
  assert.deepEqual(JSON.parse(payload.messages[1].content), { text: query.translationText, sentence: 's'.repeat(600), title: 't'.repeat(200) });
  assert.doesNotMatch(options.body, /private URL|key-for-test/);
});

test('AI validates configuration before sending and supports native Ollama payloads without a key', async () => {
  const { createAiTranslator } = await import('../src/ai-translate.js');
  const { createQueryScope } = await import('../src/query-sources.js');
  const calls = [];
  const Zotero = { HTTP: { request: async (...args) => { calls.push(args); return mockBody({ message: { content: '释义' } }); } } };
  let config;
  const translate = createAiTranslator(Zotero, { getConfig: () => config, timeout: 90000 });
  const run = () => translate({ translationText: 'research' }, aiSource, createQueryScope());
  const endpoint = 'http://127.0.0.1:11434/api/chat';
  for (config of [undefined, { endpoint: '', model: 'test' }, { endpoint: 'http://example.test', model: 'test' },
    { endpoint, model: ' ' }, { endpoint, model: 'a\0b' }, { endpoint, model: 'test', apiKey: 'bad\nheader' }]) {
    await assert.rejects(run(), { code: 'CONFIGURATION_ERROR' });
  }
  assert.equal(calls.length, 0);
  config = { endpoint, model: 'local', apiKey: ' ' };
  assert.equal((await run())[0].text, '释义');
  assert.equal(calls[0][2].timeout, 60000);
  assert.equal(Object.hasOwn(calls[0][2].headers, 'Authorization'), false);
});

test('AI cancels the actual XHR and strips transport errors and invalid response bodies', async () => {
  const { createAiTranslator } = await import('../src/ai-translate.js');
  const { createQueryScope } = await import('../src/query-sources.js');
  const key = 'secret-for-test';
  let aborted = 0, transport;
  const Zotero = { HTTP: { request: (...args) => transport(...args) } };
  const translate = createAiTranslator(Zotero, { getConfig: () => ({ endpoint: 'https://example.test', model: 'mini', apiKey: key }) });
  const run = (scope = createQueryScope()) => translate({ translationText: 'research' }, aiSource, scope);
  const scope = createQueryScope();
  transport = (_method, _url, { requestObserver }) => {
    requestObserver({ abort() { aborted++; } });
    return new Promise(() => {});
  };
  const pending = run(scope);
  scope.cancel();
  await assert.rejects(pending, { code: 'CANCELLED' });
  assert.equal(aborted, 1);
  const noLeak = code => error => error.code === code && !String(error).includes(key) && !String(error).includes('raw-body') && !error.cause;
  transport = async () => { throw Object.assign(new Error(key + ' raw-body'), { status: 401 }); };
  await assert.rejects(run(), noLeak('HTTP_ERROR'));
  transport = async () => mockBody({ error: key + ' raw-body' }, 401);
  await assert.rejects(run(), noLeak('HTTP_ERROR'));
  for (const output of [null, [], ' ', 'raw-body\0' + key, 'a'.repeat(32769)]) {
    transport = async () => aiReply(output);
    await assert.rejects(run(), noLeak('MALFORMED_RESPONSE'));
  }
  transport = async () => ({ status: 200, responseText: key + ' raw-body' });
  await assert.rejects(run(), noLeak('MALFORMED_RESPONSE'));
  transport = async () => mockBody({ choices: { 0: { message: { content: 'not a choices array' } } } });
  await assert.rejects(run(), noLeak('MALFORMED_RESPONSE'));
});

test('AI keeps independent 429 backoff and caches successes by query, language, context and endpoint/model', async () => {
  const { createAiTranslator } = await import('../src/ai-translate.js');
  const { createGoogleTranslator } = await import('../src/google-translate.js');
  const { createQueryScope } = await import('../src/query-sources.js');
  let time = 100, calls = 0, status = 200;
  const config = { endpoint: 'https://example.test', model: 'mini' };
  const Zotero = { HTTP: { request: async (_method, url) => {
    if (url.startsWith('https://translate.googleapis.com/')) return mockBody([[['谷歌']], null, 'en']);
    calls++;
    return status === 200 ? aiReply('result ' + calls) : mockBody({ error: 'private' }, status);
  } } };
  const translate = createAiTranslator(Zotero, { getConfig: () => config, now: () => time });
  const run = ({ text = 'research', targetLanguage = 'en', sentence = 'first', title = 'paper' } = {}) =>
    translate({ translationText: text }, aiSource, createQueryScope(), { targetLanguage, context: { sentence, title } });
  assert.equal((await run())[0].text, 'result 1');
  assert.equal((await run())[0].text, 'result 1');
  for (const options of [{ text: 'gradient' }, { targetLanguage: 'ja' }, { sentence: 'second' }, { title: 'other paper' }]) await run(options);
  assert.equal(calls, 5);
  config.model = 'other';
  await run();
  config.endpoint = 'https://other.example.test';
  assert.equal((await run())[0].text, 'result 7');
  time += 300000;
  status = 429;
  await assert.rejects(run(), { code: 'COOLDOWN', retryAt: time + 60000, httpStatus: 429 });
  await assert.rejects(run(), { code: 'COOLDOWN', retryAt: time + 60000 });
  assert.equal(calls, 8);
  const google = await createGoogleTranslator(Zotero)({ translationText: 'research' }, { id: 'online:google' }, createQueryScope());
  assert.equal(google[0].text, '谷歌');
  time += 60000;
  await assert.rejects(run(), { code: 'COOLDOWN', retryAt: time + 120000 });
  assert.equal(calls, 9);
});

test('Backup v1 round-trips AI settings while ignoring attempts to read or import the secret', async () => {
  const { SETTING_KEYS, settingsBackup, validateSettings } = await import('../src/settings-backup.js');
  const values = { aiEndpoint: 'http://[::1]:11434/api/chat', aiModel: '学术-model' };
  const payload = JSON.parse(settingsBackup(key => {
    assert.notEqual(key, 'aiApiKey');
    return values[key];
  }));
  assert.equal(SETTING_KEYS.includes('aiApiKey'), false);
  assert.deepEqual(payload.settings, values);
  payload.settings.aiApiKey = 'must-never-import';
  assert.deepEqual({ ...validateSettings(payload) }, values);
  assert.deepEqual({ ...validateSettings({ ...payload, settings: { enabled: true } }) }, { enabled: true });
  for (const settings of [{ aiEndpoint: 'http://example.test' }, { aiModel: 'a\0b' }, { aiModel: 'a'.repeat(129) }]) {
    assert.throws(() => validateSettings({ ...payload, settings }));
  }
});

function textReaderFixture(readerType, { caretRange = false } = {}) {
  const text = 'First observation. Contextual research improves recall. Final sentence.';
  const body = {}, parent = { nodeType: 1, closest: () => null };
  const node = { nodeType: 3, data: text, parentElement: parent };
  body.contains = candidate => [body, parent, node].includes(candidate);
  const rect = { left: 1, top: 2, right: 20, bottom: 12, width: 19, height: 10 };
  const offset = text.indexOf('research') + 3;
  const doc = { body, elementFromPoint: () => parent,
    createRange: () => ({ setStart() {}, setEnd() {}, getClientRects: () => [rect] }) };
  if (caretRange) doc.caretRangeFromPoint = () => ({ startContainer: node, startOffset: offset });
  else doc.caretPositionFromPoint = () => ({ offsetNode: node, offset });
  const selection = { isCollapsed: false, rangeCount: 1, anchorNode: node, focusNode: node, toString: () => 'research improves recall' };
  const win = { document: doc, getSelection: () => selection };
  const view = { _iframeWindow: win, get _pdfPages() { assert.fail('PDF glyphs accessed for an HTML reader'); },
    get _selectionRanges() { assert.fail('PDF selections accessed for an HTML reader'); } };
  const reader = { type: readerType, itemID: 10, _iframeWindow: {}, _internalReader: {
    _primaryView: view, _secondaryView: { get _iframeWindow() { throw new Error('disposed view'); } },
  } };
  return { body, parent, node, doc, selection, win, view, reader };
}

test('EPUB and Snapshot reader views, input and context avoid PDF APIs and links', async () => {
  const { SUPPORTED_READER_TYPES, readerViews, readerContext, readerInput } = await import('../src/reader-adapter.js');
  assert.deepEqual(SUPPORTED_READER_TYPES, ['pdf', 'epub', 'snapshot']);
  const Zotero = { Items: { get: id => id === 10 ? { id, key: 'TEST', libraryID: 1, parentItemID: 2 } : { getField: () => 'Fixture title' } } };
  const Cu = { unwaiveXrays: value => value };
  for (const type of ['epub', 'snapshot']) {
    const { reader, view, win } = textReaderFixture(type);
    assert.deepEqual(readerViews(reader, Cu), [{ reader, view, win, readerType: type, internal: reader._internalReader, readerWindow: reader._iframeWindow }]);
    const input = readerInput(Zotero, reader, view, win);
    assert.equal(input.query.text, 'research improves recall');
    assert.deepEqual(input.context, { itemID: 10, itemKey: 'TEST', libraryID: 1, title: 'Fixture title', parentID: 2,
      pageIndex: null, sentence: 'research improves recall', sourceURL: '' });
    assert.equal(readerContext(Zotero, reader, view, { position: { pageIndex: 2 } }, { sentence: 'clicked sentence' }).pageIndex, 2);
    assert.equal(readerContext(Zotero, reader, view, { position: { pageIndex: '-1' } }, { sentence: 'clicked sentence' }).sentence, 'clicked sentence');
  }
  assert.deepEqual(readerViews({ type: 'other' }, Cu), []);
  const pdfWindow = { document: { body: {} }, wrappedJSObject: { PDFViewerApplication: {} } };
  const pdfReader = { type: 'pdf', _internalReader: { _primaryView: { _iframeWindow: pdfWindow }, _secondaryView: { _iframeWindow: { document: { body: {} } } } } };
  assert.deepEqual(readerViews(pdfReader, Cu).map(entry => [entry.readerType, entry.win]), [['pdf', pdfWindow]]);
});

test('HTML reader caret and selection accept body text and reject controls, popup content and margins', async () => {
  const { readSelection, selectionSignature } = await import('../src/selection-query.js');
  const { wordAtPoint } = await import('../src/word-at-point.js');
  for (const readerType of ['epub', 'snapshot']) {
    const { node, parent, selection, win, view } = textReaderFixture(readerType, { caretRange: readerType === 'snapshot' });
    const options = { readerType };
    let context;
    const word = (x, y) => wordAtPoint(win, x, y, view, value => { context = value; }, options);
    assert.equal(word(10, 7), 'research');
    assert.deepEqual(context, { sentence: 'Contextual research improves recall.' });
    assert.equal(word(40, 40), '');
    assert.equal(readSelection(win, view, options).query.text, 'research improves recall');
    assert.equal(selectionSignature(win, view, options), 'research improves recall');
    selection.focusNode = { nodeType: 3, parentElement: {} };
    assert.equal(readSelection(win, view, options).query, null);
    selection.focusNode = node;
    for (const selector of ['a', '[data-local-mdx-popup]', '[contenteditable="true"]']) {
      parent.closest = selectors => selectors.includes(selector) ? parent : null;
      assert.equal(word(10, 7), '');
      assert.equal(readSelection(win, view, options).query, null);
    }
  }
});

test('non-PDF toolbar and reader sessions open manual, click, drag-selection and keyboard queries', async () => {
  const { createReaderSessions } = await import('../src/reader-session.js');
  for (const readerType of ['epub', 'snapshot']) {
    const { reader, win, doc, parent, selection } = textReaderFixture(readerType);
    const callbacks = new Map(), calls = [], buttons = [];
    Object.assign(win, { setTimeout, clearTimeout,
      addEventListener: (name, fn) => callbacks.set(name, fn), removeEventListener: name => callbacks.delete(name),
    });
    doc.createElementNS = () => ({ style: {}, isConnected: true, addEventListener() {}, setAttribute() {}, remove() {} });
    const sessions = createReaderSessions({
      Zotero: { Reader: { _readers: [reader] } }, Cu: { unwaiveXrays: w => w }, isStopped: () => false,
      enabled: () => true, clickEnabled: () => true, selectionEnabled: () => true, integratedMenu: () => true,
      getSources: () => [aiSource], fillSelect() {}, log: error => assert.fail(error),
      createPopup: () => ({ show: async (...args) => { calls.push(args); }, close() {}, currentCard: () => null }),
    });
    sessions.toolbar({ reader, doc, append: (...nodes) => buttons.push(...nodes) });
    assert.equal(buttons.length, 3);
    await sessions.queryReader(reader);
    assert.equal(calls.at(-1)[0].text, 'research improves recall');
    const event = { button: 0, pointerId: 1, target: parent, clientX: 10, clientY: 7 };
    selection.isCollapsed = true;
    callbacks.get('pointerdown')(event);
    await callbacks.get('pointerup')(event);
    assert.equal(calls.at(-1)[0], 'research');
    assert.equal(calls.at(-1)[4].anchor.sentence, 'Contextual research improves recall.');
    callbacks.get('pointerdown')(event);
    selection.isCollapsed = false;
    await callbacks.get('pointerup')({ ...event, clientX: 16 });
    assert.equal(calls.at(-1)[0].text, 'research improves recall');
    callbacks.get('keydown')({ key: 'd', ctrlKey: true, altKey: true, preventDefault() {}, stopPropagation() {} });
    assert.equal(calls.at(-1)[4].focus, true);
    sessions.clear();
    assert.equal(callbacks.size, 0);
  }
});

test('Speex loads only for valid decoding, compiles once across concurrent calls, and retries failed loads', async () => {
  const { speexSilence } = await import('./fixtures.mjs');
  const { decodeSpeex, setSpeexLoader, resetSpeexCache } = await import('../src/speex.js');
  const asset = new URL('../src/vendor/speex/decoder.wasm', import.meta.url);
  const bytes = speexSilence(12, 1), options = { randomFill: buffer => buffer.fill(0) };
  let calls = 0, fail = true;
  const loader = async () => {
    calls++;
    if (fail) return new Uint8Array([1, 2, 3]);
    return readFile(asset);
  };
  try {
    await assert.rejects(decodeSpeex(bytes, options), /Speex 解码器资源未就绪/);
    setSpeexLoader(loader);
    assert.equal(calls, 0);
    await assert.rejects(decodeSpeex(new Uint8Array(), options), /SPX 文件为空/);
    await assert.rejects(decodeSpeex(bytes, { ...options, cancelled: () => true }), /关闭/);
    assert.equal(calls, 0);
    await assert.rejects(decodeSpeex(bytes, options), WebAssembly.CompileError);
    assert.equal(calls, 1);
    fail = false;
    const results = await Promise.all([decodeSpeex(bytes, options), decodeSpeex(bytes, options)]);
    assert.equal(calls, 2);
    assert.deepEqual(results[0], results[1]);
    assert.equal(Buffer.from(results[0].subarray(0, 4)).toString(), 'RIFF');
    await decodeSpeex(bytes, options);
    assert.equal(calls, 2);
    let overrides = 0;
    const loadWasm = async () => { overrides++; return (await readFile(asset)).buffer; };
    await decodeSpeex(bytes, { ...options, loadWasm });
    await decodeSpeex(bytes, { ...options, loadWasm });
    assert.equal(overrides, 1);
    assert.equal(calls, 2);
    resetSpeexCache();
    await decodeSpeex(bytes, options);
    assert.equal(calls, 3);
  } finally {
    setSpeexLoader(undefined);
    resetSpeexCache();
  }
});

test('plugin.js builds without a binary loader or WASM bytes and keeps all five E2E injection anchors', async () => {
  const { build } = await import('esbuild');
  const { outputFiles, metafile } = await build({
    entryPoints: ['src/main.js'], outfile: 'plugin.js', bundle: true, format: 'iife', globalName: 'LocalDictionaryModule',
    platform: 'browser', target: ['firefox140'], legalComments: 'inline', write: false, metafile: true,
  });
  const bundle = outputFiles[0].text;
  const decoder = await readFile(new URL('../src/vendor/speex/decoder.wasm', import.meta.url));
  assert.equal(Object.keys(metafile.inputs).some(path => path.endsWith('.wasm')), false);
  assert.equal(bundle.includes(decoder.toString('base64').slice(0, 256)), false);
  assert.match(bundle, /content\/speex-decoder\.wasm/);
  const verifier = await read('scripts/prepare-zotero-verification.mjs');
  const anchors = [...verifier.matchAll(/\.replace\('([^']+)', 'Zotero\.__localQueryTrace/g)].map(match => match[1]);
  assert.equal(anchors.length, 5);
  for (const anchor of anchors) assert.ok(bundle.includes(anchor), anchor);
});

test('Fluent resources and the ESM catalog match exactly in both directions', async () => {
  const { I18N_CATALOG } = await import('../src/i18n-catalog.js');
  const { createI18n, parseFtl } = await import('../src/i18n.js');
  assert.deepEqual(Object.keys(I18N_CATALOG).sort(), ['en-US', 'zh-CN']);
  const keys = {};
  for (const locale of Object.keys(I18N_CATALOG)) {
    const ftl = await read(`addon/locale/${locale}/lexibridge.ftl`);
    assert.equal(ftl, I18N_CATALOG[locale]);
    const messages = parseFtl(ftl);
    keys[locale] = Object.keys(messages).sort();
    const { t } = createI18n(locale);
    for (const [key, value] of Object.entries(messages)) assert.equal(t(key), value);
  }
  assert.deepEqual(keys['zh-CN'], keys['en-US']);
  assert.equal(createI18n('zh-CN').t('popup-title'), '词译桥');
  assert.equal(createI18n('en-US').t('popup-title'), 'LexiBridge');
  assert.equal(createI18n('en-US').t('source-cooldown-seconds', { seconds: 0 }), 'Cooling down · retry manually in 0 s');
  assert.equal(createI18n('en-US').t('missing-key'), 'missing-key');
});

test('UI language resolves explicit and host preferences and round-trips the optional Backup v1 setting', async () => {
  const { UI_LANGUAGES, resolveUiLocale, createI18n, parseFtl } = await import('../src/i18n.js');
  const { validateSettings, settingsBackup } = await import('../src/settings-backup.js');
  assert.deepEqual(UI_LANGUAGES, ['auto', 'zh-CN', 'en-US']);
  assert.deepEqual(parseFtl('# ignored\r\n\r\nhello = Hello {$name}\r\n## comment\r\n'), { hello: 'Hello {$name}' });
  assert.equal(resolveUiLocale('auto'), 'zh-CN');
  assert.equal(resolveUiLocale('auto', 'en-GB'), 'en-US');
  assert.equal(resolveUiLocale('auto', 'ja-JP'), 'zh-CN');
  assert.equal(resolveUiLocale('zh-CN', 'en-US'), 'zh-CN');
  assert.equal(resolveUiLocale('en-US', 'zh-CN'), 'en-US');
  assert.equal(createI18n('unknown').locale, 'zh-CN');
  for (const value of UI_LANGUAGES) {
    assert.equal(validateSettings(JSON.parse(settingsBackup(key => key === 'uiLanguage' ? value : undefined))).uiLanguage, value);
  }
  assert.throws(() => validateSettings({ format: 'local-dictionary-settings', version: 1, settings: { uiLanguage: 'fr' } }));
  const prefs = await read('addon/prefs.js');
  for (const [key, value] of Object.entries({ uiLanguage: 'auto', aiEndpoint: 'http://127.0.0.1:11434/v1/chat/completions', aiModel: '', aiApiKey: '' })) {
    assert.ok(prefs.includes(`pref("extensions.zotero.localMDXClick.${key}", "${value}");`));
  }
});

test('pageless vocabulary notes preserve the same word previously saved from PDF page one', async () => {
  const { mergeVocabularyNoteHTML, vocabularyNote } = await import('../src/vocabulary.js');
  const link = 'zotero://open-pdf/library/items/PDF?with=0&page=1';
  const pdf = { word: 'research', headwords: ['research'], definition: 'PDF definition',
    context: { title: 'Paper', pageIndex: 0, sourceURL: link } };
  const ebook = { ...pdf, definition: 'EPUB definition', context: { title: 'Paper', pageIndex: null, sourceURL: '' } };
  const first = mergeVocabularyNoteHTML('', pdf);
  const both = mergeVocabularyNoteHTML(first, ebook);
  assert.match(both, /PDF definition/);
  assert.ok(both.includes('zotero://open-pdf/library/items/PDF?with=0&amp;page=1'));
  assert.match(both, /<h2>research<\/h2><blockquote><p>释义：EPUB definition/);
  assert.doesNotMatch(vocabularyNote(ebook), /第 1 页|zotero:\/\/open-pdf\//);
  const updated = mergeVocabularyNoteHTML(both, { ...ebook, definition: 'Updated definition' });
  assert.match(updated, /Updated definition/);
  assert.doesNotMatch(updated, /EPUB definition/);
});

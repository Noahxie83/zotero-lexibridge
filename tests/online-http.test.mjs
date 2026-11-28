import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleTranslator } from '../src/google-translate.js';
import { createEdgeTranslator } from '../src/edge-translate.js';
import { createYoudaoTranslator } from '../src/youdao-translate.js';
import { createMyMemoryTranslator } from '../src/mymemory-translate.js';
import { createQueryScope } from '../src/query-sources.js';

const engines = [
  ['google', createGoogleTranslator, 'translate.googleapis.com', text => [[[text]], null, 'en']],
  ['bing', createEdgeTranslator, 'edge.microsoft.com', text => [{ translations: [{ text, to: 'zh-Hans' }] }]],
  ['youdao', createYoudaoTranslator, 'aidemo.youdao.com', text => ({ errorCode: 0, translation: [text] })],
  ['mymemory', createMyMemoryTranslator, 'api.mymemory.translated.net', text => ({
    responseStatus: 200, quotaFinished: false, responseData: { translatedText: text },
  })],
];
const response = value => ({ status: 200, responseText: JSON.stringify(value) });
const source = engineId => ({ id: 'online:' + engineId, engineId });
const query = translationText => ({ translationText });

for (const [engineId, create, , body] of engines) {
  test(`${engineId} caches validated results for five minutes within one host and copies them at both boundaries`, async () => {
    let calls = 0, clock = 100000;
    const HTTP = { request: async () => { calls++; return response(body('译文')); } };
    const host = { HTTP };
    const options = { now: () => clock };
    const first = create(host, options);
    const second = create(host, options);
    const input = query('phrase');
    const original = await first(input, source(engineId), createQueryScope());
    original[0].text = 'modified on return';
    clock += 299999;
    const hit = await second(input, { ...source(engineId), id: 'another-id' }, createQueryScope());
    assert.equal(calls, 1);
    assert.equal(hit[0].text, '译文');
    assert.equal(hit[0].sourceId, 'another-id');
    hit[0].text = 'modified after cache hit';
    const reused = await first(input, source(engineId), createQueryScope());
    assert.equal(reused[0].text, '译文');
    assert.equal(reused[0].sourceId, source(engineId).id);
    assert.equal(calls, 1);

    const cancelled = createQueryScope();
    cancelled.cancel();
    await assert.rejects(second(input, source(engineId), cancelled), { code: 'CANCELLED' });
    assert.equal(calls, 1);

    await create({ HTTP }, options)(input, source(engineId), createQueryScope());
    assert.equal(calls, 2, 'a different host cannot read a cached result');
    clock++;
    await second(input, source(engineId), createQueryScope());
    assert.equal(calls, 3, 'the original entry expires at exactly five minutes');
  });
}

for (const [engineId, create, , body] of engines) {
  const translateFor = (request, now = () => 100000) => {
    const translate = create({ HTTP: { request } }, { now });
    return (text, scope = createQueryScope()) => translate(query(text), source(engineId), scope);
  };

  test(`${engineId} cache evicts old results at the entry and character limits`, async () => {
    for (const [count, text] of [[65, '译文'], [4, 'x'.repeat(32768)]]) {
      let calls = 0;
      const translate = translateFor(async () => { calls++; return response(body(text)); });
      for (let index = 0; index < count; index++) await translate(String(index));
      await translate(String(count - 1));
      assert.equal(calls, count, 'newest entry stays cached');
      await translate('0');
      assert.equal(calls, count + 1, 'oldest entry was evicted');
    }
  });

  test(`${engineId} keeps invalid HTTP, malformed and cancelled results out of the cache`, async () => {
    let calls = 0, reply, cancel;
    const translate = translateFor(async () => { calls++; cancel?.(); return reply; });
    for (const [invalid, code] of [
      [{ ...response(body('译文')), status: undefined }, 'HTTP_ERROR'],
      [{ ...response(body('译文')), status: 0 }, 'HTTP_ERROR'],
      [{ ...response(body('译文')), status: 200.5 }, 'HTTP_ERROR'],
      [response({}), engineId === 'youdao' || engineId === 'mymemory' ? 'PROVIDER_ERROR' : 'MALFORMED_RESPONSE'],
      [response(body('译\0文')), 'MALFORMED_RESPONSE'],
    ]) {
      const before = calls;
      reply = invalid;
      await assert.rejects(translate('phrase'), { code });
      await assert.rejects(translate('phrase'), { code });
      assert.equal(calls, before + 2);
    }
    const scope = createQueryScope();
    reply = response(body('late'));
    cancel = scope.cancel;
    await assert.rejects(translate('phrase', scope), { code: 'CANCELLED' });
    cancel = undefined;
    reply = response(body('fresh'));
    assert.equal((await translate('phrase'))[0].text, 'fresh');
    assert.equal(calls, 12);
  });

  test(`${engineId} leaves the cooldown in force after a cache hit and validates input before using it`, async () => {
    let calls = 0;
    const translate = translateFor(async () => ++calls === 1 ? response(body('cached')) : { status: 429 });
    await translate('cached');
    await assert.rejects(translate('uncached'), { code: 'COOLDOWN', retryAt: 160000, httpStatus: 429 });
    assert.equal((await translate('cached'))[0].text, 'cached');
    await assert.rejects(translate('x'.repeat(1201)), { code: 'INVALID_QUERY' });
    await assert.rejects(translate('another uncached query'), { code: 'COOLDOWN', retryAt: 160000, httpStatus: 429 });
    assert.equal(calls, 2);
  });

  test(`${engineId} caps exponential backoff, honors Retry-After and resets after a successful request`, async () => {
    let now = 100000, calls = 0, header = '0', success = false;
    const translate = translateFor(async () => {
      calls++;
      if (success) return response(body('恢复'));
      throw Object.assign(Error('private request URL'), { xmlhttp: { status: 429, getResponseHeader: () => header } });
    }, () => now);
    for (const delay of [60000, 120000, 240000, 480000, 900000, 900000]) {
      const retryAt = now + delay;
      await assert.rejects(translate('probe'), { code: 'COOLDOWN', retryAt, httpStatus: 429 });
      now = retryAt;
      header = null;
    }
    header = '1200';
    await assert.rejects(translate('probe'), { code: 'COOLDOWN', retryAt: now + 1200000, httpStatus: 429 });
    now += 1200000;
    header = new Date(now + 30000).toUTCString();
    await assert.rejects(translate('probe'), { code: 'COOLDOWN', retryAt: now + 30000, httpStatus: 429 });
    now += 30000;
    success = true;
    await translate('probe');
    success = false; header = new Date(now - 1000).toUTCString();
    await assert.rejects(translate('other'), { code: 'COOLDOWN', retryAt: now + 60000, httpStatus: 429 });
    assert.equal(calls, 10);
  });
}

test('Google does not cache empty results', async () => {
  let calls = 0;
  const translate = createGoogleTranslator({ HTTP: { request: async () => response([[[(++calls === 1 ? ' ' : 'fresh')]]]) } });
  assert.deepEqual(await translate(query('phrase'), source('google'), createQueryScope()), []);
  assert.equal((await translate(query('phrase'), source('google'), createQueryScope()))[0].text, 'fresh');
  assert.equal(calls, 2);
});

test('Each provider has its own cache and cooldown even when sharing a Zotero host', async () => {
  for (const [limited] of engines) {
    const calls = [];
    const host = { HTTP: { request: async (_method, url, options) => {
      const [engineId, , , body] = engines.find(([, , domain]) => new URL(url).hostname === domain);
      const key = new URL(url).searchParams.get('q') ??
        (engineId === 'bing' ? JSON.parse(options.body)[0] : new URLSearchParams(options.body).get('q'));
      calls.push(engineId);
      if (engineId === limited && key === 'limit') {
        if (engineId === 'mymemory') return response({ quotaFinished: true });
        return { status: 429 };
      }
      return response(body(engineId + ' translation'));
    } } };
    const translators = new Map(engines.map(([id, create]) => [id, create(host, { now: () => 100000 })]));
    const run = (id, text) => translators.get(id)(query(text), source(id), createQueryScope());
    assert.equal((await run(limited, 'same'))[0].text, limited + ' translation');
    await assert.rejects(run(limited, 'limit'), error =>
      error.code === 'COOLDOWN' && error.retryAt === 160000 &&
      error.httpStatus === (limited === 'mymemory' ? undefined : 429));
    for (const [id] of engines.filter(([id]) => id !== limited)) {
      assert.equal((await run(id, 'same'))[0].text, id + ' translation');
      assert.equal((await run(id, 'same'))[0].engineId, id);
    }
    assert.equal((await run(limited, 'same'))[0].text, limited + ' translation');
    await assert.rejects(run(limited, 'uncached'), { code: 'COOLDOWN', retryAt: 160000 });
    assert.equal(calls.length, 5);
  }
});

test('MyMemory responses without quotaFinished do not start a cooldown', async () => {
  const replies = [{}, { responseStatus: 403 }, { responseStatus: 200, responseData: { translatedText: '译文' } }];
  let calls = 0;
  const translate = createMyMemoryTranslator({ HTTP: { request: async () => response(replies[calls++]) } }, { now: () => 100000 });
  const run = () => translate(query('phrase'), source('mymemory'), createQueryScope());
  await assert.rejects(run(), { code: 'PROVIDER_ERROR' });
  await assert.rejects(run(), { code: 'PROVIDER_ERROR' });
  assert.equal((await run())[0].text, '译文');
  assert.equal(calls, 3);
});

test('Youdao reports a bounded safe business code and omits other response fields', async () => {
  for (const [errorCode, message] of [
    [50, '有道翻译服务返回错误（50）。'],
    ['<CODE-1234_abcdefghijk>', '有道翻译服务返回错误（CODE-1234_abcdef）。'],
    ['<>!?', '有道翻译服务返回错误。'],
    [{ code: 50 }, '有道翻译服务返回错误。'],
  ]) {
    const translate = createYoudaoTranslator({ HTTP: { request: async () => response({ errorCode, translation: ['private response'] }) } });
    await assert.rejects(translate(query('phrase'), source('youdao'), createQueryScope()), { code: 'PROVIDER_ERROR', message });
  }
});

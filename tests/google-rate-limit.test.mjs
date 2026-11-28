import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleTranslator } from '../src/google-translate.js';
import { createQueryScope, querySources } from '../src/query-sources.js';
import * as controls from '../src/query-controls.js';

const source = { id: 'online:google', engineId: 'google', kind: 'online', name: 'Google' };
const query = text => ({ translationText: text });
const ok = text => ({ status: 200, responseText: JSON.stringify([[[text]], null, 'en']) });
const limited = header => Object.assign(Error('private response must not escape'), {
  status: 429, xmlhttp: { getResponseHeader: () => header },
});

test('Google reuses short-lived successful translations across instances without leaking result mutations or source IDs', async () => {
  let calls = 0, now = 100000;
  const Zotero = { HTTP: { request: async () => { calls++; return ok('你好'); } } };
  const a = createGoogleTranslator(Zotero, { now: () => now });
  const first = await a(query('hello'), source, createQueryScope()); first[0].text = 'mutated';
  const b = createGoogleTranslator(Zotero, { now: () => now });
  const second = await b(query('hello'), { ...source, id: 'another-id' }, createQueryScope());
  assert.equal(calls, 1); assert.equal(second[0].text, '你好'); assert.equal(second[0].sourceId, 'another-id');
  now += 300001;
  await a(query('hello'), source, createQueryScope()); assert.equal(calls, 2);
  await a(query('Hello'), source, createQueryScope()); assert.equal(calls, 3, 'case is part of the cache key');
  const cancelled = createQueryScope(); cancelled.cancel();
  await assert.rejects(a(query('hello'), source, cancelled), { code: 'CANCELLED' });
});

test('Google cache is bounded, isolated by host context, and never caches malformed responses', async () => {
  let calls = 0;
  const Zotero = { HTTP: { request: async () => { calls++; return ok('x'.repeat(32768)); } } };
  const translate = createGoogleTranslator(Zotero);
  for (let i = 0; i < 5; i++) await translate(query(String(i)), source, createQueryScope());
  await translate(query('4'), source, createQueryScope()); assert.equal(calls, 5);
  await translate(query('0'), source, createQueryScope()); assert.equal(calls, 6, 'text budget evicts oldest translations');
  const other = createGoogleTranslator({ HTTP: Zotero.HTTP });
  await other(query('0'), source, createQueryScope()); assert.equal(calls, 7);
  let badCalls = 0;
  const bad = createGoogleTranslator({ HTTP: { request: async () => { badCalls++; return { status: 200, responseText: '{}' }; } } });
  for (let i = 0; i < 2; i++) await assert.rejects(bad(query('bad'), source, createQueryScope()), { code: 'MALFORMED_RESPONSE' });
  assert.equal(badCalls, 2);
});

test('Google keeps cached successes usable during a cooldown, preserves HTTP 429 evidence, and makes no automatic retries', async () => {
  let calls = 0, now = 100000;
  const Zotero = { HTTP: { request: async () => { if (++calls === 1) return ok('你好'); throw limited(null); } } };
  const translate = createGoogleTranslator(Zotero, { now: () => now });
  await translate(query('hello'), source, createQueryScope());
  const result = await querySources(query('new'), [source], { translate });
  assert.equal(result.groups[0].status, 'cooldown'); assert.equal(result.groups[0].httpStatus, 429);
  assert.equal(result.groups[0].errorCode, 'COOLDOWN'); assert.equal(result.groups[0].retryAt, 160000);
  assert.match(result.groups[0].errors[0], /HTTP 429/); assert.doesNotMatch(result.groups[0].errors[0], /private/);
  assert.equal((await translate(query('hello'), source, createQueryScope()))[0].text, '你好');
  await assert.rejects(translate(query('another'), source, createQueryScope()), { code: 'COOLDOWN', httpStatus: 429 });
  assert.equal(calls, 2);
});

test('Google repeated headerless 429 responses back off, respect server deadlines, and reset after a real success', async () => {
  let now = 100000, calls = 0, header = null, success = false;
  const Zotero = { HTTP: { request: async () => { calls++; if (success) return ok('恢复'); throw limited(header); } } };
  const translate = createGoogleTranslator(Zotero, { now: () => now });
  for (const delay of [60000, 120000, 240000, 480000, 900000, 900000]) {
    const expected = now + delay;
    await assert.rejects(translate(query('probe'), source, createQueryScope()), e => e.retryAt === expected);
    now = expected;
  }
  header = '1200';
  await assert.rejects(translate(query('probe'), source, createQueryScope()), e => e.retryAt === now + 1200000);
  now += 1200000; success = true;
  await translate(query('probe'), source, createQueryScope());
  success = false; header = null;
  await assert.rejects(translate(query('different'), source, createQueryScope()), e => e.retryAt === now + 60000);
  assert.equal(calls, 9);
});

test('Google count-based cache limit evicts old entries even when translations are tiny', async () => {
  let calls = 0;
  const translate = createGoogleTranslator({ HTTP: { request: async () => { calls++; return ok('好'); } } });
  for (let i = 0; i < 65; i++) await translate(query(String(i)), source, createQueryScope());
  await translate(query('64'), source, createQueryScope()); assert.equal(calls, 65);
  await translate(query('0'), source, createQueryScope()); assert.equal(calls, 66);
});

test('Cooldown UI distinguishes time remaining from permission to retry and never claims provider recovery', () => {
  assert.equal(typeof controls.querySourceStatus, 'function');
  const group = { status: 'cooldown', retryAt: 160000 };
  assert.match(controls.querySourceStatus(group, 100000), /60 秒/);
  assert.match(controls.querySourceStatus(group, 160000), /手动.*重试/);
  assert.doesNotMatch(controls.querySourceStatus(group, 160000), /已恢复/);
  assert.equal(controls.querySourceStatus({ status: 'ready' }), '已完成');
});

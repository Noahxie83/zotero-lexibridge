import test from 'node:test';
import assert from 'node:assert/strict';
import { mountEnhancements } from '../src/preferences-panel.js';
import { makeDoc } from './dom-fixture.mjs';

const settle = () => new Promise(resolve => setImmediate(resolve));
const result = rows => ({ revision: rows.length, total: 3, filteredTotal: rows.length, offset: 0, limit: 20, rows, titles: ['Paper'] });
const row = word => ({ id: word, word, headwords: [word], dictionaries: ['D'], definition: 'd', context: { title: 'Paper' } });

function mountPanel(vocabulary, options = {}) {
  const { doc, win } = makeDoc();
  const timers = new Map(); let nextTimer = 1;
  win.setTimeout = (callback, delay) => { timers.set(nextTimer, { callback, delay }); return nextTimer++; };
  win.clearTimeout = id => timers.delete(id);
  const host = doc.createElementNS('', 'div'); host.id = 'local-mdx-enhancements'; doc.body.append(host);
  mountEnhancements(win, { get: () => undefined, set() {}, vocabulary, dictionaries: () => [], folders: () => [],
    onExport() {}, ...options });
  const runTimers = () => { for (const [id, { callback }] of [...timers]) { timers.delete(id); callback(); } };
  return { host, timers, runTimers, search: host.querySelector('input[data-vocab-search]') };
}
const type = (input, value, event = new Event('input')) => { input.value = value; input.dispatchEvent(event); };

test('Vocabulary search waits for a pause in typing and queries once', () => {
  const queries = [];
  const { search, timers, runTimers } = mountPanel({ query: ({ search }) => { queries.push(search); return result([row('one')]); } });
  queries.length = 0;
  for (const value of ['r', 're', 'res']) type(search, value);
  assert.deepEqual(queries, []); assert.equal(timers.size, 1);
  assert.ok([...timers.values()][0].delay >= 120 && [...timers.values()][0].delay <= 150);
  runTimers();
  assert.deepEqual(queries, ['res']);
  type(search, 'rest'); search.dispatchEvent(new Event('search'));
  assert.deepEqual(queries, ['res', 'rest'], 'Enter or the clear button applies at once'); assert.equal(timers.size, 0);
});

test('Vocabulary search ignores unfinished input-method text and applies it when composition ends', () => {
  const queries = [];
  const { search, timers } = mountPanel({ query: ({ search }) => { queries.push(search); return result([row('one')]); } });
  queries.length = 0;
  type(search, 'a'); search.dispatchEvent(new Event('compositionstart'));
  assert.equal(timers.size, 0, 'a pending search is suspended');
  for (const value of ['y', 'ya', 'yan']) type(search, value, Object.assign(new Event('input'), { isComposing: true }));
  search.dispatchEvent(new Event('search'));
  assert.deepEqual(queries, []); assert.equal(timers.size, 0);
  search.value = '研究'; search.dispatchEvent(new Event('compositionend'));
  assert.deepEqual(queries, ['研究']);
});

test('Exporting right after typing uses the text shown in the search field', async () => {
  const exported = [];
  const { host, search } = mountPanel({ query: () => result([row('one')]) }, { onExport: (format, options) => exported.push([format, options.search]) });
  type(search, 'net'); host.querySelector('[data-vocab-export="csv"]').click(); await settle();
  assert.deepEqual(exported, [['csv', 'net']]);
});

test('The vocabulary list recovers by itself after a temporary read failure', async () => {
  let failed = true, retries = 0;
  const { host } = mountPanel({
    get failed() { return failed; },
    async ready() { retries++; failed = false; },
    query() { if (failed) throw new Error('EBUSY'); return result([row('restored')]); },
  });
  await settle();
  assert.equal(retries, 1);
  assert.ok(host.querySelectorAll('strong').some(node => node.textContent === 'restored'));
  assert.doesNotMatch(host.querySelector('p[role="status"]').textContent, /EBUSY/);
});

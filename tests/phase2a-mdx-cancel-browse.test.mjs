/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import { api, makeDictionary, source } from './fixtures.mjs';
import { lookupWithForms } from '../src/morphology.js';
import { createQueryScope, querySources } from '../src/query-sources.js';

const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};
const numbered = (count, prefix = 'term') => Array.from({ length: count }, (_, i) => [
  prefix + String(i).padStart(3, '0'), `definition ${i}`,
]);
const lazy = (rows, options = {}) => api.MDXDictionary.open(source(makeDictionary(rows, {
  keyBlockSize: 1, ...options,
})), { lazyThreshold: 0 });

test('Cancelling a cold MDX miss bounds decompression and a retry covers all blocks before caching absence', async t => {
  const dictionary = await lazy(numbered(300));
  let cancelled = false, atCancellation;
  const missing = 'zzz';
  assert.deepEqual(await dictionary.lookup(missing, {
    cancelled: () => cancelled,
    yieldControl: async () => { atCancellation = dictionary.lookupStats.keyBlocksDecompressed; cancelled = true; },
  }), []);
  const stopped = dictionary.lookupStats.keyBlocksDecompressed;
  t.diagnostic(`Cancelled at ${stopped} of ${dictionary.stats.keyBlocks} key blocks`);
  assert.ok(stopped > 0 && stopped <= 16);
  assert.equal(stopped, atCancellation);
  assert.equal(dictionary._lookupCache.has(missing), false);
  assert.deepEqual(await dictionary.lookup(missing), []);
  assert.equal(dictionary.lookupStats.keyBlocksDecompressed, 300);
  assert.equal(dictionary._lookupCache.get(missing)?.entry, null);
  const before = dictionary.lookupStats.cacheHits;
  assert.deepEqual(await dictionary.lookup(missing), []);
  assert.equal(dictionary.lookupStats.cacheHits, before + 1);
});

test('A cold fallback without a custom yield gives a timer a chance to cancel', async () => {
  const dictionary = await lazy(numbered(80));
  let cancelled = false;
  const timer = setTimeout(() => { cancelled = true; }, 0);
  try {
    assert.deepEqual(await dictionary.lookup('zzz', { cancelled: () => cancelled }), []);
    assert.equal(cancelled, true);
    assert.ok(dictionary.lookupStats.keyBlocksDecompressed <= 16);
    assert.equal(dictionary._lookupCache.has('zzz'), false);
  } finally { clearTimeout(timer); }
});

test('Cancelling one consumer lets a concurrent MDX lookup finish the same pending block', async () => {
  const input = source(makeDictionary([['apple', 'fruit']]));
  const read = input.read, started = deferred(), resume = deferred();
  const dictionary = await api.MDXDictionary.open(input, { lazyThreshold: 0 });
  const keyOffset = dictionary._keyBlocks[0].at;
  let sharedReads = 0, cancelled = false;
  input.read = async (offset, length) => {
    if (offset === keyOffset) { sharedReads++; started.resolve(); await resume.promise; }
    return read(offset, length);
  };
  const first = dictionary.lookup('apple', { cancelled: () => cancelled });
  await started.promise;
  const second = dictionary.lookup('apple');
  cancelled = true;
  resume.resolve();
  assert.deepEqual(await Promise.all([first, second]), [[], [{ headword: 'apple', html: 'fruit' }]]);
  assert.equal(sharedReads, 1);
  assert.equal(dictionary.lookupStats.keyBlocksDecompressed, 1);
});

test('A cancelled record-end probe leaves the full MDX lookup available for retry', async () => {
  const input = source(makeDictionary([['apple', 'fruit'], ['apple', null], ['apple', null], ['tree', 'wood']], {
    keyBlockSize: 1,
  }));
  const dictionary = await api.MDXDictionary.open(input, { lazyThreshold: 0 });
  const read = input.read, nextOffset = dictionary._keyBlocks[1].at;
  let cancelled = false;
  input.read = async (offset, length) => {
    if (offset === nextOffset) cancelled = true;
    return read(offset, length);
  };
  assert.deepEqual(await dictionary.lookup('apple', { cancelled: () => cancelled }), []);
  assert.equal(dictionary.lookupStats.keyBlocksDecompressed, 2);
  assert.equal(dictionary._lookupCache.has('apple'), false);
  assert.deepEqual(await dictionary.lookup('apple'), [{ headword: 'apple', html: 'fruit' }]);
});

test('An MDX alias whose record arrives after cancellation does not follow its link', async () => {
  const link = '@@@LINK=target';
  const input = source(makeDictionary([['alias', link], ['target', 'definition']], { recordChunk: link.length + 1 }));
  const dictionary = await api.MDXDictionary.open(input);
  const read = input.read, aliasOffset = dictionary._records[0].at;
  let cancelled = false, reads = 0;
  input.read = async (offset, length) => {
    reads++;
    if (offset === aliasOffset) cancelled = true;
    return read(offset, length);
  };
  assert.deepEqual(await dictionary.lookup('alias', { cancelled: () => cancelled }), []);
  assert.equal(reads, 1);
  assert.deepEqual(await dictionary.lookup('alias'), [{ headword: 'target', html: 'definition' }]);
});

test('Lookup with a live cancellation predicate preserves sorted and nonstandard MDX results', async () => {
  const rows = [['alias', '@@@LINK=apple'], ['apple', 'one'], ['Apple', 'two'], ['apple', 'three'],
    ['c', 'c'], ['zebra', 'misplaced'], ['e', 'e'], ['f', 'f'], ['g', 'g']];
  for (const entries of [rows, [...rows].sort(([a], [b]) => a.toLowerCase().localeCompare(b.toLowerCase()))]) {
    const bytes = makeDictionary(entries, { keyBlockSize: 3 });
    const eager = await api.MDXDictionary.open(source(bytes));
    const dictionary = await api.MDXDictionary.open(source(bytes), { lazyThreshold: 0 });
    for (const word of ['alias', 'APPLE', 'apple', 'zebra', 'missing']) {
      assert.deepEqual(await dictionary.lookup(word, { cancelled: () => false }), await eager.lookup(word), word);
    }
  }
});

test('querySources cancellation reaches the MDX scan and releases its lease without a diagnostic', async () => {
  const dictionary = await lazy(numbered(80));
  const scope = createQueryScope(), released = deferred();
  const result = await querySources({ candidates: ['missing'] }, [{
    id: 'book', path: '/book.mdx', name: 'Book', kind: 'local',
  }], {
    scope, yieldControl: async () => scope.cancel(),
    load: async () => ({ dictionary, release: released.resolve }),
  });
  await released.promise;
  assert.equal(result.groups[0].status, 'cancelled');
  assert.deepEqual(result.groups[0].attempts, []);
  assert.deepEqual(result.results, []);
  assert.deepEqual(result.errors, []);
  assert.ok(dictionary.lookupStats.keyBlocksDecompressed > 0 && dictionary.lookupStats.keyBlocksDecompressed <= 16);
  assert.equal(dictionary._lookupCache.has('missing'), false);
});

test('lookupWithForms suppresses a late read error and stops trying candidates after cancellation', async () => {
  let cancelled = false;
  const calls = [];
  const dictionary = { lookup: async word => {
    calls.push(word);
    cancelled = true;
    throw new Error('file read finished after cancellation');
  } };
  const result = await lookupWithForms(dictionary, { candidates: ['went', 'go'] }, { cancelled: () => cancelled });
  assert.deepEqual(result, { results: [], attempts: [], errors: [] });
  assert.deepEqual(calls, ['went']);
});

async function mddVolumes(guard) {
  const paths = ['/d/book.mdd', '/d/book.2.mdd'];
  return api.LocalResources.open({ mdxPath: '/d/book.mdx', fs: {
    dirname: () => '/d', basename: path => path.split('/').at(-1), list: async () => paths, guard,
    source: async path => source(makeDictionary(numbered(40, path === paths[0] ? 'a' : 'b'), {
      binary: true, keyBlockSize: 1,
    })),
  } });
}

test('A multi-volume MDD miss stops the active fallback and caches absence only after retry', async t => {
  const resources = await mddVolumes();
  t.after(() => resources.close());
  let cancelled = false;
  await assert.rejects(resources.read('missing', {
    cancelled: () => cancelled, yieldControl: async () => { cancelled = true; },
  }), { code: 'LOCAL_MDX_CANCELLED' });
  const [first, second] = await Promise.all(resources.archivePromises.values());
  t.diagnostic(`Cancelled MDD volume reads: ${first.lookupStats.keyBlocksDecompressed}, ${second.lookupStats.keyBlocksDecompressed}`);
  assert.ok(first.lookupStats.keyBlocksDecompressed > 0 && first.lookupStats.keyBlocksDecompressed <= 16);
  assert.equal(second.lookupStats.keyBlocksDecompressed, 0);
  assert.equal(resources.locations.has('missing'), false);
  assert.equal(first._lookupCache.has('missing'), false);
  assert.equal(second._lookupCache.has('missing'), false);
  assert.equal(resources.errors.size, 0);
  assert.equal(await resources.read('missing'), null);
  for (const archive of [first, second]) {
    assert.equal(archive.lookupStats.keyBlocksDecompressed, 40);
    assert.equal(archive._lookupCache.get('missing')?.entry, null);
  }
  assert.equal(resources.locations.get('missing'), null);
});

test('Closing or invalidating resources stops MDD fallback between batches', async () => {
  for (const close of [true, false]) {
    let valid = true;
    const resources = await mddVolumes(() => { if (!valid) throw Object.assign(new Error('expired'), { name: 'AbortError' }); });
    let archives;
    try {
      await assert.rejects(resources.read('missing', { yieldControl: async () => {
        archives = await Promise.all(resources.archivePromises.values());
        if (close) resources.close();
        else valid = false;
      } }), { name: 'AbortError' });
      assert.ok(archives[0].lookupStats.keyBlocksDecompressed <= 16);
      assert.equal(archives[1].lookupStats.keyBlocksDecompressed, 0);
      assert.equal(resources.locations.has('missing'), false);
      assert.equal(resources.errors.size, 0);
    } finally { resources.close(); }
  }
});

test('A standalone MDD fallback miss cannot hide an unscanned candidate block', async () => {
  const archive = await api.MDDArchive.open(source(makeDictionary([['first', 'one'], ['later', 'two']], {
    binary: true, keyBlockSize: 1,
  })));
  assert.equal(await archive.lookupBytes('first', { phase: 'fallback' }), null);
  assert.equal(archive._lookupCache.has('first'), false);
  assert.equal(new TextDecoder().decode(await archive.lookupBytes('first')), 'one');
});

test('Monotonic MDX can page through 700 single-entry blocks without rereading earlier pages', async () => {
  const rows = numbered(700);
  const dictionary = await lazy(rows);
  const words = [];
  let cursor = null;
  for (let offset = 0; offset < rows.length; offset += 30) {
    const before = dictionary.lookupStats.keyBlocksDecompressed;
    const page = await dictionary.browseWordsAsync('term', offset, 30, { cursor });
    const last = offset + 30 >= rows.length;
    assert.deepEqual(page.words, rows.slice(offset, offset + 30).map(([word]) => word));
    assert.equal(page.budgetReached, false);
    assert.equal(page.exhausted, last);
    assert.equal(page.more, !last);
    assert.ok(dictionary.lookupStats.keyBlocksDecompressed - before <= 31);
    cursor = page.nextCursor;
    if (last) assert.equal(cursor, null);
    else assert.ok(cursor && typeof cursor === 'object');
    words.push(...page.words);
  }
  assert.deepEqual(words, rows.map(([word]) => word));
});

test('Browse budget pauses preserve skipped offsets, and a duplicate tail is exhausted', async () => {
  const dictionary = await lazy([['a', 'one'], ['b', 'two'], ['c', 'three'], ['d', 'first'], ['D', 'again'], ['d', 'last']]);
  const first = await dictionary.browseWordsAsync('', 3, 2, { maxBlocks: 2 });
  assert.deepEqual(first.words, []);
  assert.equal(first.more, true);
  assert.equal(first.exhausted, false);
  assert.equal(first.budgetReached, true);
  assert.ok(first.nextCursor);
  const second = await dictionary.browseWordsAsync('', 99, 2, { cursor: first.nextCursor, maxBlocks: 2 });
  assert.deepEqual(second.words, ['d']);
  assert.equal(second.budgetReached, true);
  const last = await dictionary.browseWordsAsync('', 0, 2, { cursor: second.nextCursor, maxBlocks: 2 });
  assert.deepEqual(last, { words: [], more: false, nextCursor: null, exhausted: true, budgetReached: false });
});

test('Raw-sorted and unordered browse cursor pages retain normalized ordering and earliest spellings', async () => {
  const raw = ['a-000', 'a-zzz', 'aa', 'ab', 'az-zz', 'azzz', 'b-a', 'b-y', 'b-z', 'ba', 'bb', 'z'];
  const unordered = ['az', 'aa', 'c', 'ab', 'aba', 'z', 'a-z', 'aA', 'xx', 'Aa', 'ac', 'd'];
  for (const headwords of [raw, raw.slice(0, 6), unordered]) {
    const bytes = makeDictionary(headwords.map(word => [word, word]), { keyBlockSize: 3 });
    const dictionary = await api.MDXDictionary.open(source(bytes), { lazyThreshold: 0 });
    const eager = await api.MDXDictionary.open(source(bytes));
    for (const prefix of ['', 'a', 'azzz']) {
      let cursor;
      const words = [];
      for (let batch = 0; batch < 16; batch++) {
        const page = await dictionary.browseWordsAsync(prefix, 0, 2, { cursor, maxBlocks: 1 });
        words.push(...page.words);
        cursor = page.nextCursor;
        if (!page.more) { assert.equal(page.exhausted, true); assert.equal(cursor, null); break; }
        assert.ok(cursor);
      }
      assert.equal(cursor, null, `pagination completed for ${prefix}`);
      assert.deepEqual(words, eager.browseWords(prefix).words, `${headwords[0]} with prefix ${prefix}`);
    }
  }
});

test('Browse cursor is replayable and invalidated by prefix, dictionary, or cache epoch', async () => {
  const rows = numbered(8);
  const dictionary = await lazy(rows), other = await lazy(rows);
  const first = await dictionary.browseWordsAsync('term', 0, 2);
  const cursor = first.nextCursor;
  assert.ok(cursor);
  const next = () => dictionary.browseWordsAsync('term', 0, 2, { cursor });
  assert.deepEqual((await next()).words, ['term002', 'term003']);
  assert.deepEqual((await next()).words, ['term002', 'term003']);
  assert.deepEqual((await dictionary.browseWordsAsync('term00', 0, 2, { cursor })).words, first.words);
  assert.deepEqual((await other.browseWordsAsync('term', 0, 2, { cursor })).words, first.words);
  dictionary.clearCache();
  assert.deepEqual((await next()).words, first.words);
});

test('Browse cancellation drops the partial page and keeps the input cursor reusable', async () => {
  const rows = numbered(70);
  const dictionary = await lazy(rows);
  const { nextCursor } = await dictionary.browseWordsAsync('', 0, 10);
  const before = dictionary.lookupStats.keyBlocksDecompressed;
  let cancelled = false;
  const stopped = await dictionary.browseWordsAsync('', 0, 30, {
    cursor: nextCursor, cancelled: () => cancelled, yieldControl: async () => { cancelled = true; },
  });
  assert.deepEqual(stopped, { words: [], more: false, nextCursor: null, exhausted: false, budgetReached: false });
  assert.ok(dictionary.lookupStats.keyBlocksDecompressed - before <= 16);
  assert.deepEqual((await dictionary.browseWordsAsync('', 0, 30, { cursor: nextCursor })).words,
    rows.slice(10, 40).map(([word]) => word));
});

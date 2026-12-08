import test from 'node:test';
import assert from 'node:assert/strict';
import { api, makeDictionary, source } from './fixtures.mjs';

import { DSLDictionary } from '../src/dsl.js';
import { spellingSuggestions } from '../src/word-search.js';
import { dictzip, formatFS } from './format-fixtures.mjs';
import { gzipSync } from 'node:zlib';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
test('Literal and unknown backticks leave the next recognized MDX macro available', async () => {
  const dictionary = await api.MDXDictionary.open(source(makeDictionary([
    ['a', 'a ` note `1`bold'], ['b', '`unknown``1`bold'], ['c', '`unknown` text `1`bold'],
  ], { styleSheet: '1\n<b>\n</b>' })));
  for (const [word, prefix] of [['a', 'a ` note '], ['b', '`unknown`'], ['c', '`unknown` text ']]) {
    assert.equal((await dictionary.lookup(word))[0].html, prefix + '<b>bold</b>');
  }
});

async function volumes(first, second) {
  const paths = ['/d/book.mdd', '/d/book.2.mdd'];
  const files = new Map(paths.map((path, index) => [path, makeDictionary(index ? second : first, {
    binary: true, keyBlockSize: 3, recordChunk: 256,
  })]));
  return api.LocalResources.open({ mdxPath: '/d/book.mdx', fs: {
    dirname: () => '/d', basename: path => path.split('/').at(-1),
    list: async () => paths, stat: async () => ({ type: 'regular', size: 0 }),
    source: async path => source(files.get(path)),
  } });
}

test('Multivolume MDD checks the next volume before decompressing out-of-range keys', async () => {
  const resources = await volumes([['a', 'a'], ['b', 'b'], ['c', 'c']], [['target', 'yes']]);
  assert.equal(Buffer.from((await resources.read('target')).bytes).toString(), 'yes');
  const [first, second] = await Promise.all(resources.archivePromises.values());
  assert.equal(first.lookupStats.keyBlocksDecompressed, 0);
  assert.equal(second.lookupStats.keyBlocksDecompressed, 1);
  assert.equal(resources.locations.get('target').archive, '/d/book.2.mdd');
  resources.close();
});

test('Multivolume fallback still finds a key outside its recorded block range', async () => {
  const resources = await volumes([['x', 'a'], ['target', 'yes'], ['z', 'b']], [['a', 'missing']]);
  assert.equal(Buffer.from((await resources.read('target')).bytes).toString(), 'yes');
  const [first, second] = await Promise.all(resources.archivePromises.values());
  assert.equal(first.lookupStats.keyBlocksDecompressed, 1);
  assert.equal(first.lookupStats.lookups, 1);
  assert.equal(second.lookupStats.lookups, 1);
  resources.close();
});

test('MDD candidate misses stay provisional and shared block boundaries are included', async () => {
  const archive = new api.MDDArchive({});
  archive._keyBlocks = [{ first: 'a', last: 'x' }, { first: 'X', last: 'z' }, { first: 'za', last: 'zz' }];
  archive._rawTotal = 2;
  const read = [];
  archive._resourceKeys = async index => {
    read.push(index);
    return index === 1 ? [{ headword: 'x', key: 'x', start: 0 }, { start: 1 }] :
      index === 2 ? [{ headword: 'custom', key: 'custom', start: 1 }] : [];
  };
  archive._entryBytes = async entry => Uint8Array.of(entry.start);
  assert.deepEqual(await archive.lookupBytes('x', { phase: 'candidates' }), Uint8Array.of(0));
  assert.deepEqual(read, [0, 1]);
  assert.equal(await archive.lookupBytes('custom', { phase: 'candidates' }), null);
  assert.equal(archive._lookupCache.has('custom'), false);
  assert.deepEqual(await archive.lookupBytes('custom', { phase: 'fallback' }), Uint8Array.of(1));
});

function resourceFixture(items) {
  const resources = new api.LocalResources({ mdxPath: '/d/book.mdx', fs: { dirname: () => '/d' } });
  const reads = new Map();
  resources.read = async key => {
    reads.set(key, (reads.get(key) || 0) + 1);
    const data = items[key];
    return data && { key, bytes: typeof data === 'string' ? new TextEncoder().encode(data) : data, mime:
      key.endsWith('.woff2') ? 'font/woff2' : key.endsWith('.mp3') ? 'audio/mpeg' : key.endsWith('.png') ? 'image/png' : 'text/css' };
  };
  return { resources, reads };
}

function urlWindow() {
  const created = [], revoked = [];
  const win = { Blob, URL: {
    createObjectURL(blob) { created.push(blob.size); return 'blob:' + created.length; },
    revokeObjectURL(url) { revoked.push(url); },
  } };
  return { win, created, revoked };
}

test('External CSS templates reuse reads while instantiating imports, fonts and URLs per scope', async () => {
  const { resources, reads } = resourceFixture({
    'style.css': '@import "sub.css" layer(theme) supports(display:grid) screen;@font-face{font-family:test;src:local(test),url(missing.woff2)}xhtml|p{background:url(icon.png);filter:url(#same)}',
    'sub.css': 'p{color:red}', 'icon.png': Uint8Array.of(1),
  });
  const html = '<link rel="stylesheet" href="style.css"><p>word</p>';
  for (const suffix of ['one', 'two']) {
    const scope = new api.ResourceScope(resources, null, () => 'blob:space (' + suffix + ')');
    const plan = await api.prepareNativeDefinition(html, scope);
    assert.match(plan.css[0], /@layer theme\{@supports \(display:grid\)\{@media screen\{p\{color:red\}/);
    assert.ok(plan.css[0].includes('url("blob:space (' + suffix + ')")'));
    assert.match(plan.css[0], /url\(#same\)/);
    assert.deepEqual([...scope.missing], []);
    assert.deepEqual([...scope.optionalMissing], ['missing.woff2']);
    scope.close();
  }
  assert.equal(reads.get('style.css'), 1);
  assert.equal(reads.get('sub.css'), 1);
  resources.close();
  const scope = new api.ResourceScope(resources, null, () => 'blob:after-close');
  await assert.rejects(api.prepareNativeDefinition(html, scope));
  scope.close();
});

test('Static pool shares only eligible assets, charges the popup and revokes on either owner closing', async () => {
  const { resources, reads } = resourceFixture({
    'small.png': Uint8Array.of(1), 'font.woff2': Uint8Array.of(2),
    'large.png': new Uint8Array(256 * 1024 + 1), 'audio.mp3': Uint8Array.of(3),
  });
  const { win, created, revoked } = urlWindow();
  const pool = new api.StaticAssetPool(win);
  const budget = { bytes: 0, count: 0 };
  const open = () => new api.ResourceScope(resources, win, undefined, budget, { staticPool: pool });
  for (let i = 0; i < 2; i++) {
    const scope = open();
    assert.equal(await scope.url('small.png'), 'blob:1');
    assert.equal(await scope.url('small.png'), 'blob:1');
    assert.equal(await scope.url('font.woff2'), 'blob:2');
    await scope.url('large.png');
    await scope.audioURL('audio.mp3');
    assert.equal(budget.count, 4);
    scope.close();
    assert.deepEqual(budget, { bytes: 0, count: 0 });
  }
  assert.equal(created.length, 6);
  assert.deepEqual([...reads.values()], [1, 1, 2, 2]);
  resources.close();
  pool.close();
  assert.equal(new Set(revoked).size, 6);
  assert.equal(revoked.length, 6);
});

test('Static pool evicts only idle entries, falls back for active capacity, and separates resources', async () => {
  const a = resourceFixture({ 'icon.png': Uint8Array.of(1) }).resources;
  const b = resourceFixture({ 'icon.png': Uint8Array.of(2) }).resources;
  const { win, revoked } = urlWindow();
  const pool = new api.StaticAssetPool(win, { maxEntries: 1, maxBytes: 1 });
  const scope = resources => new api.ResourceScope(resources, win, undefined, undefined, { staticPool: pool });
  const first = scope(a), second = scope(b);
  assert.equal(await first.url('icon.png'), 'blob:1');
  assert.equal(await second.url('icon.png'), 'blob:2');
  assert.deepEqual(revoked, []);
  second.close(); first.close();
  assert.deepEqual(revoked, ['blob:2']);
  const third = scope(b);
  assert.equal(await third.url('icon.png'), 'blob:3');
  assert.deepEqual(revoked, ['blob:2', 'blob:1']);
  pool.close(); third.close(); b.close(); a.close();
  assert.deepEqual(revoked, ['blob:2', 'blob:1', 'blob:3']);
});

test('Lazy MDX matches eager lookup for case, shared offsets, duplicates, aliases, macros and unusual collation', async () => {
  const rows = [
    ['a-z', 'hyphen'], ['aa', 'letters'], ['apple', '`1`apple'], ['Apple', 'capital'],
    ['apple', 'second sense'], ['apple', null], ['alias', '@@@LINK=apple'],
    ['loop', '@@@LINK=loop'], ['r', 'r'], ['stray', 'out of order'], ['rzz', 'rzz'],
  ];
  const bytes = makeDictionary(rows, { keyBlockSize: 2, styleSheet: '1\n<b>\n</b>' });
  const eager = await api.MDXDictionary.open(source(bytes), { lazyThreshold: Infinity });
  const lazy = await api.MDXDictionary.open(source(bytes), { lazyThreshold: 10 });
  assert.equal(eager.stats.lazy, false);
  assert.equal(lazy.stats.lazy, true);
  assert.equal(lazy.lookupStats.keyBlocksDecompressed, 0);
  for (const word of ['Apple', 'apple', 'aa', 'az', 'alias', 'stray', 'missing']) {
    assert.deepEqual(await lazy.lookup(word), await eager.lookup(word), word);
  }
  await assert.rejects(lazy.lookup('loop'), /循环/);
  eager.browseWords();
  eager.clearCache(); lazy.clearCache();
  assert.equal(eager._sortedKeys, undefined);
  for (const cache of ['_keyCache', '_keyPending', '_lookupCache', '_filters']) assert.equal(lazy[cache].size, 0);
});

test('Sorted lazy MDX looks up and paginates using bounded key-block reads', async () => {
  const words = Array.from({ length: 120 }, (_, i) => ['term' + String(i).padStart(3, '0'), 'definition' + i]);
  const dictionary = await api.MDXDictionary.open(source(makeDictionary(words, { keyBlockSize: 3 })), { lazyThreshold: 10 });
  assert.equal(dictionary.stats.lazy, true);
  assert.deepEqual(dictionary.browseWords(), { words: [], more: false });
  assert.equal((await dictionary.lookup('term090'))[0].html, 'definition90');
  assert.ok(dictionary.lookupStats.keyBlocksDecompressed <= 2);
  const before = dictionary.lookupStats.keyBlocksDecompressed;
  const { nextCursor, ...page } = await dictionary.browseWordsAsync('term0', 3, 2, { maxBlocks: 2 });
  assert.deepEqual(page, { words: ['term003', 'term004'], more: true, exhausted: false, budgetReached: false });
  assert.ok(nextCursor);
  assert.ok(dictionary.lookupStats.keyBlocksDecompressed - before <= 2);
  assert.deepEqual(await dictionary.browseWordsAsync('term119', 0, 1),
    { words: ['term119'], more: false, nextCursor: null, exhausted: true, budgetReached: false });
});

test('Lazy spelling never probes synchronous Edit-1, restricts both prefix scans and aborts after awaiting', async () => {
  let cancelled = false;
  const calls = [];
  const dictionary = {
    _lazy: true, exactHeadword: () => assert.fail('lazy Edit-1'),
    browseWords: () => assert.fail('synchronous browse'),
    async browseWordsAsync(prefix, offset, size, options) {
      calls.push([prefix, offset, size, options.maxBlocks]);
      return { words: prefix === 'ne' ? ['network'] : ['network', 'networks'] };
    },
  };
  assert.deepEqual(await spellingSuggestions(dictionary, 'netwrok', { limit: 2 }), ['network', 'networks']);
  assert.deepEqual(calls, [['ne', 0, 2000, 16], ['n', 0, 2000, 16]]);
  dictionary.browseWordsAsync = async () => { cancelled = true; return { words: ['network'] }; };
  assert.deepEqual(await spellingSuggestions(dictionary, 'netwrok', { cancelled: () => cancelled }), []);
});

test('DSL decodes only matched byte ranges without retaining the source text', async () => {
  const raw = '#NAME "DSL"\r\nroot\r  Root {{ hidden\r\ncomment }}β\r\n  @~ sub\r\n    meaning\r\n  @\r\nlast\n  other\n';
  for (const [bytes, width, bom] of [
    [Buffer.from(raw), 1, 0],
    [Buffer.concat([Buffer.from([255, 254]), Buffer.from(raw, 'utf16le')]), 2, 2],
    [Buffer.concat([Buffer.from([254, 255]), Buffer.from(raw, 'utf16le').swap16()]), 2, 2],
  ]) {
    const path = '/dict/Book.dsl', fs = formatFS({ [path]: bytes }), reads = [];
    const read = fs.read;
    fs.read = async (file, options) => { reads.push(options); return read(file, options); };
    const dictionary = await DSLDictionary.open(fs, path);
    assert.equal(dictionary.text, undefined);
    reads.length = 0;
    const [result] = await dictionary.lookup('root');
    assert.match(result.html, /Root β/);
    assert.doesNotMatch(result.html, /hidden|comment/);
    const from = Buffer.byteLength(raw.slice(0, raw.indexOf('  Root')), width === 2 ? 'utf16le' : 'utf8') + bom;
    const to = Buffer.byteLength(raw.slice(0, raw.indexOf('last')), width === 2 ? 'utf16le' : 'utf8') + bom;
    assert.deepEqual(reads, [{ offset: from, maxBytes: to - from }]);
    assert.match((await dictionary.lookup('root sub'))[0].html, /meaning/);
    dictionary.browseWords();
    dictionary.clearCache();
    assert.equal(dictionary.sorted, undefined);
  }
  for (const packed of [dictzip(Buffer.from(raw)), gzipSync(Buffer.from(raw))]) {
    const path = '/dict/Book.dsl.dz';
    const dictionary = await DSLDictionary.open(formatFS({ [path]: packed }), path);
    assert.equal(dictionary.text, undefined);
    assert.match((await dictionary.lookup('root sub'))[0].html, /meaning/);
  }
});

test('Performance report preserves query medians and records all three Phase 3 synthetic workloads', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lexibridge-phase3-report-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const reportPath = join(directory, 'report.json');
  await promisify(execFile)(process.execPath, ['scripts/benchmark-query-sources.mjs', '--output', reportPath], { timeout: 30000 });
  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  assert.equal(report.medians.length, 4);
  for (const key of ['multiVolumeMddMiss', 'nativeStyleAndPool', 'largeMdxLazy']) {
    assert.equal(report[key].synthetic, true);
    assert.ok(report[key].scope);
  }
  assert.equal(report.multiVolumeMddMiss.volume1KeyBlocksDecompressed, 0);
  assert.equal(report.nativeStyleAndPool.createObjectURLCalls, 2);
  assert.ok(report.largeMdxLazy.lazy.keyBlocksDecompressed < report.largeMdxLazy.eager.keyBlocksDecompressed);
});

test('Scopes borrowing the same static entry charge a shared popup budget only once', async () => {
  const { resources } = resourceFixture({ 'icon.png': Uint8Array.of(1, 2) });
  const { win, revoked } = urlWindow();
  const budget = { bytes: 0, count: 0 }, pool = new api.StaticAssetPool(win);
  const a = new api.ResourceScope(resources, win, undefined, budget, { staticPool: pool });
  const b = new api.ResourceScope(resources, win, undefined, budget, { staticPool: pool });
  assert.equal(await a.url('icon.png'), await b.url('icon.png'));
  assert.deepEqual(budget, { bytes: 2, count: 1 });
  a.close();
  assert.deepEqual(budget, { bytes: 2, count: 1 });
  b.close();
  assert.deepEqual(budget, { bytes: 0, count: 0 });
  resources.close();
  assert.deepEqual(revoked, ['blob:1']);
  pool.close();
});

test('External CSS keeps at most 32 templates and charges a cache hit to each import budget', async () => {
  const sheets = Object.fromEntries(Array.from({ length: 33 }, (_, index) => [index + '.css', 'p{color:red}']));
  const { resources, reads } = resourceFixture(sheets);
  const link = key => '<link rel="stylesheet" href="' + key + '">';
  const scope = new api.ResourceScope(resources, null, () => 'blob:css');
  await api.prepareNativeDefinition(Object.keys(sheets).map(link).join(''), scope);
  const repeat = new api.ResourceScope(resources, null, () => 'blob:css');
  const plan = await api.prepareNativeDefinition(link('0.css').repeat(65), repeat);
  assert.equal(reads.get('0.css'), 2, 'the oldest stylesheet was evicted and read once again');
  assert.equal(plan.css.length, 64);
  assert.match([...repeat.missing].join(), /样式导入超过限额/);
  repeat.close(); scope.close(); resources.close();
});

test('DSL keeps offsets when a UTF-8 surrogate pair and comment opener straddle scan chunks', async () => {
  const prefix = '#NAME "DSL"\r\nhead\r\n  ';
  const lead = prefix + 'a'.repeat(256 * 1024 - 1 - prefix.length) + '😀';
  const text = lead + 'z'.repeat(512 * 1024 - 1 - Buffer.byteLength(lead)) + '{{hidden\ncomment}}tail\r\nnext\r\n  finish';
  const path = '/dict/Chunks.dsl', fs = formatFS({ [path]: Buffer.from(text) });
  const dictionary = await DSLDictionary.open(fs, path);
  const [found] = await dictionary.lookup('head');
  assert.match(found.html, /😀z+tail<br>$/);
  assert.doesNotMatch(found.html, /hidden|comment/);
  assert.equal((await dictionary.lookup('next'))[0].html, 'finish');
});

test('Raw sorted StripKey MDX avoids scanning unrelated key blocks for a folded hit or a browse page', async () => {
  const rows = [['a-z', 'punctuation'], ['aa', 'letters'], ['ab', 'second'],
    ...Array.from({ length: 120 }, (_, i) => ['term' + String(i).padStart(3, '0'), 'definition' + i])];
  const bytes = makeDictionary(rows, { keyBlockSize: 3 });
  const open = lazyThreshold => api.MDXDictionary.open(source(bytes), { lazyThreshold });
  const eager = await open(Infinity), lazy = await open(10);
  assert.equal(lazy._headBounds.monotonic, false);
  assert.equal(lazy._rawBounds.monotonic, true);
  assert.deepEqual(await lazy.lookup('term090'), await eager.lookup('term090'));
  assert.ok(lazy.lookupStats.keyBlocksDecompressed <= 2);
  for (const word of ['a-z', 'az', 'aa']) assert.deepEqual(await lazy.lookup(word), await eager.lookup(word));
  lazy.clearCache();
  const { words, more } = await lazy.browseWordsAsync('term', 3, 2);
  assert.deepEqual({ words, more }, eager.browseWords('term', 3, 2));
  assert.ok(lazy._keyCache.size <= 4);
  const prefix = await lazy.browseWordsAsync('a', 0, 3);
  assert.deepEqual({ words: prefix.words, more: prefix.more }, eager.browseWords('a', 0, 3));
});

test('Raw sorted browsing checks a later block that sorts earlier after stripping punctuation', async () => {
  const rows = ['a-z0', 'a-z1', 'a-z2', 'aa', 'ab', 'ac', 'az0', 'term1', 'term2'].map(word => [word, word]);
  const bytes = makeDictionary(rows, { keyBlockSize: 3 });
  const eager = await api.MDXDictionary.open(source(bytes));
  const lazy = await api.MDXDictionary.open(source(bytes), { lazyThreshold: 0 });
  const { words, more } = await lazy.browseWordsAsync('a', 0, 2);
  assert.deepEqual({ words, more }, eager.browseWords('a', 0, 2));
  for (const word of ['a-z0', 'az0', 'a-z0']) assert.deepEqual(await lazy.lookup(word), await eager.lookup(word));
});

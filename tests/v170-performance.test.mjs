import test from 'node:test';
import assert from 'node:assert/strict';
import { api, makeDictionary } from './fixtures.mjs';
import { formatFS, makeStarDict } from './format-fixtures.mjs';
import { pluginBundle } from '../scripts/plugin-bundle.mjs';
import { ResourcePool } from '../src/resource-pool.js';
import { cooperativeTicker } from '../src/cooperative.js';
import { StarDictDictionary } from '../src/stardict.js';
import { DSLDictionary } from '../src/dsl.js';
import { TemplateCache } from '../src/native-render.js';
import { scanDirectories } from '../src/directory-library.js';
import { FileVocabularyStore } from '../src/vocabulary-file-store.js';

const settle = () => new Promise(resolve => setImmediate(resolve));

test('ResourcePool keeps six idle sources by default and evicts the least recently used one', async () => {
  const closed = [];
  const pool = new ResourcePool(async path => ({ close: () => closed.push(path) }));
  for (const path of 'ABCDEF') await pool.load(path);
  await settle();
  assert.deepEqual(closed, []);
  await pool.load('A'); await pool.load('G'); await settle();
  assert.deepEqual(closed, ['B']);
  assert.equal(pool.entries.size, 6);
});

test('ResourcePool enforces a total byte cap on idle sources without closing a leased one', async () => {
  const closed = [], cleared = [], opened = new Map();
  const pool = new ResourcePool(async path => {
    const resources = { memoryBytes: 10, close: () => closed.push(path), clearCache() { cleared.push(path); this.memoryBytes = 1; } };
    opened.set(path, resources); return resources;
  }, 6, { maxBytes: 45 });
  const leased = await pool.acquire('leased');
  for (const path of ['A', 'B', 'C']) await pool.load(path);
  assert.equal(pool.bytes, 40);
  leased.resources.memoryBytes = 30;
  const again = await pool.acquire('C'); again.release(); await settle();
  assert.deepEqual(closed, ['A', 'B'], 'only idle sources close');
  opened.get('C').memoryBytes = 60;
  (await pool.acquire('C')).release(); await settle();
  assert.deepEqual(cleared, ['C'], 'the latest source drops decoded blocks but stays open');
  assert.ok(pool.bytes <= 45);
  assert.deepEqual(closed, ['A', 'B']);
  leased.release();
});

test('Invalidating one path closes only that source and tells its pending reads', async () => {
  const closed = [], signals = new Map();
  const pool = new ResourcePool(async (path, isClosed) => { signals.set(path, isClosed); return { close: () => closed.push(path) }; });
  await pool.load('A'); await pool.load('B');
  pool.invalidate('A'); pool.invalidate('missing'); await settle();
  assert.deepEqual(closed, ['A']);
  assert.equal(signals.get('A')(), true); assert.equal(signals.get('B')(), false);
  assert.equal(pool.peek('A'), undefined); assert.ok(pool.peek('B'));
});

function appHost(files, initial = {}, { modified } = {}) {
  const prefs = new Map(Object.entries(initial).map(([key, value]) => ['localMDXClick.' + key, value]));
  const reads = new Map(), io = formatFS(files);
  const idle = [], errors = [];
  const env = {
    Zotero: {
      locale: 'en-US',
      Prefs: { get: key => prefs.get(key), set: (key, value) => prefs.set(key, value) },
      PreferencePanes: { async register() {} },
      Reader: { _readers: [], registerEventListener() {}, unregisterEventListener() {} },
      getMainWindow: () => ({ requestIdleCallback: callback => idle.push(callback) }),
      logError: error => errors.push(error),
    },
    IOUtils: { ...io,
      stat: async path => ({ ...await io.stat(path), ...(modified ? { lastModified: modified(path) } : {}) }),
      read: async (path, options) => { reads.set(path, (reads.get(path) || 0) + 1); return io.read(path, { offset: 0, ...options }); } },
    setInterval() { return 1; }, clearInterval() {},
  };
  return { app: api.createApp(env, 'v170'), prefs, reads, idle, errors };
}
const library = () => ({
  '/dict/A.mdx': makeDictionary([['alpha', 'a']]), '/dict/B.mdx': makeDictionary([['beta', 'b']]),
  '/dict/C.mdx': makeDictionary([['gamma', 'c']]),
});

test('Startup lists dictionaries without opening one; the first load builds the index and updates the status', async () => {
  const { app, prefs, reads, idle } = appHost(library(), { directories: '["/dict"]', selectedSource: 'local:/dict/B.mdx', path: '/dict/B.mdx' });
  await app.start();
  assert.deepEqual(app.getDictionaries().map(item => item.name), ['A', 'B', 'C']);
  assert.equal(app.getPath(), '/dict/B.mdx');
  assert.equal(prefs.get('localMDXClick.selectedSource'), 'local:/dict/B.mdx');
  assert.equal([...reads.values()].length, 0, 'no dictionary bytes are read during startup');
  assert.equal((await app.loadDictionary()).count, 1);
  assert.ok(reads.get('/dict/B.mdx') > 0); assert.equal(reads.has('/dict/A.mdx'), false);
  assert.equal(idle.length, 1);
  const before = reads.get('/dict/B.mdx'); idle[0](); await settle();
  assert.equal(reads.get('/dict/B.mdx'), before, 'an idle callback does not reopen a loaded dictionary');
  app.stop();
});

test('Idle time opens the selected local dictionary, while an online selection schedules nothing', async () => {
  const local = appHost(library(), { directories: '["/dict"]', selectedSource: 'local:/dict/C.mdx', path: '/dict/C.mdx' });
  await local.app.start(); local.idle[0]();
  await local.app.loadDictionary();
  assert.deepEqual([...local.reads.keys()], ['/dict/C.mdx']);
  local.app.stop();
  const google = { id: 'online:google', kind: 'online', engineId: 'google', name: 'Google', enabled: true };
  const online = appHost(library(), { directories: '["/dict"]', selectedSource: 'online:google', sources: JSON.stringify([google]) });
  await online.app.start();
  assert.equal(online.idle.length, 0); assert.equal(online.reads.size, 0);
  online.app.stop();
  const stopped = appHost(library(), { directories: '["/dict"]', selectedSource: 'local:/dict/C.mdx', path: '/dict/C.mdx' });
  await stopped.app.start(); stopped.app.stop(); stopped.idle[0](); await settle();
  assert.equal(stopped.reads.size, 0);
});

test('A damaged dictionary no longer hides the rest of the library at startup', async () => {
  const { app, errors } = appHost({ ...library(), '/dict/A.mdx': new Uint8Array(64) }, { directories: '["/dict"]', path: '/dict/A.mdx' });
  await app.start();
  assert.equal(app.getDictionaries().length, 3); assert.deepEqual(errors, []);
  await assert.rejects(app.loadDictionary(), /文件头/);
  assert.equal(await app.selectDictionary('/dict/B.mdx'), true);
  app.stop();
});

test('Switching dictionaries keeps opened resources and a settings change closes only the affected source', async () => {
  const { app, prefs } = appHost(library());
  await app.scanFolder('/dict');
  const a = await app.loadResources('/dict/A.mdx'), b = await app.loadResources('/dict/B.mdx');
  await app.selectDictionary('/dict/B.mdx'); await app.selectDictionary('/dict/C.mdx'); await settle();
  assert.equal(a.closed, false); assert.equal(b.closed, false);
  assert.equal(await app.loadResources('/dict/A.mdx'), a);
  prefs.set('localMDXClick.resources', JSON.stringify({ '/dict/A.mdx': { folder: '/extra' } }));
  await app.selectDictionary('/dict/B.mdx'); await settle();
  assert.equal(a.closed, true); assert.equal(b.closed, false);
  assert.deepEqual((await app.loadResources('/dict/A.mdx')).folders, ['/extra', '/dict']);
  await app.scanFolder('/dict'); await settle();
  assert.equal(b.closed, true, 'an explicit refresh rereads resources from disk');
});

const link = '<link rel="stylesheet" href="style.css"><p>word</p>';
const styleResources = (css, mtime, reads = []) => new api.LocalResources({ mdxPath: '/css/book.mdx', fs: {
  dirname: () => '/css', basename: path => path.split('/').at(-1), list: async () => ['/css/style.css'],
  stat: async () => ({ type: 'regular', size: css().length, lastModified: mtime() }),
  readFile: async () => { reads.push(1); return new TextEncoder().encode(css()); },
} });
async function render(resources) {
  const scope = new api.ResourceScope(resources, null, () => 'blob:x');
  try { return (await api.prepareNativeDefinition(link, scope)).css[0]; } finally { scope.close(); }
}

test('A compiled style sheet survives its dictionary and is keyed by path, size and modification time', async () => {
  let css = 'p{color:red}', mtime = 1;
  const first = styleResources(() => css, () => mtime); assert.equal(await render(first), 'p{color:red}'); first.close();
  // Same path, size and time: the compiled template is reused even though the bytes differ.
  css = 'p{color:tan}';
  const reused = styleResources(() => css, () => mtime); assert.equal(await render(reused), 'p{color:red}'); reused.close();
  mtime = 2;
  const updated = styleResources(() => css, () => mtime); assert.equal(await render(updated), 'p{color:tan}'); updated.close();
  css = 'p{color:blue}';
  const resized = styleResources(() => css, () => mtime); assert.equal(await render(resized), 'p{color:blue}'); resized.close();
});

test('Style sheets without a modification time are never shared between opened dictionaries', async () => {
  let css = 'p{color:red}';
  const first = styleResources(() => css, () => undefined); assert.equal(await render(first), 'p{color:red}'); first.close();
  css = 'p{color:tan}';
  const second = styleResources(() => css, () => undefined); assert.equal(await render(second), 'p{color:tan}'); second.close();
});

test('Template caches stay within entry and byte limits and refresh recently used items', () => {
  const cache = new TemplateCache({ maxEntries: 2, maxBytes: 10 });
  cache.set('a', { bytes: 4 }); cache.set('b', { bytes: 4 }); cache.get('a'); cache.set('c', { bytes: 4 });
  assert.deepEqual([...cache.entries.keys()], ['a', 'c']); assert.equal(cache.bytes, 8);
  cache.set('d', { bytes: 9 }); assert.deepEqual([...cache.entries.keys()], ['d']);
  cache.set('huge', { bytes: 11 }); assert.deepEqual([...cache.entries.keys()], ['d']); assert.equal(cache.bytes, 9);
});

test('Repeated inline styles reuse one template but resolve URLs for each popup', async () => {
  const html = '<p style="color:red;background:url(icon.png)">one</p>'.repeat(3);
  for (const url of ['blob:one', 'blob:two']) {
    const resources = { read: async key => ({ key, bytes: Uint8Array.of(1), mime: 'image/png' }) };
    const scope = new api.ResourceScope(resources, null, () => url);
    const { nodes } = await api.prepareNativeDefinition(html, scope);
    assert.deepEqual(nodes.map(node => node.attrs.style), Array(3).fill(`color:red;background:url(${url})`));
    scope.close();
  }
});

test('The parsing ticker yields only after its time slice and reports cancellation', async () => {
  let time = 0, yields = 0, cancelled = false;
  const tick = cooperativeTicker({ budgetMs: 8, checkEvery: 1, now: () => time, yieldControl: () => { yields++; time += 100; }, cancelled: () => cancelled });
  time = 7; assert.equal(tick(), undefined);
  time = 8; await tick(); assert.equal(yields, 1);
  assert.equal(tick(), undefined, 'a new slice begins after yielding');
  time += 8; cancelled = true; assert.throws(tick, { code: 'CANCELLED', name: 'AbortError' });
  const controller = new AbortController();
  const aborting = cooperativeTicker({ budgetMs: 0, checkEvery: 1, signal: controller.signal, yieldControl: () => controller.abort() });
  await assert.rejects(aborting(), { code: 'CANCELLED' });
});

const rows = Array.from({ length: 400 }, (_, index) => ['word' + index, 'meaning ' + index]);
const dslBytes = Buffer.from('#NAME "Large"\n' + rows.map(([word, meaning]) => `${word}\n  ${meaning}\n`).join(''));
for (const [name, open] of [
  ['StarDict', options => StarDictDictionary.open(formatFS(makeStarDict('/dict/Large', rows, { synonyms: rows.map((_, index) => ['other' + index, index]) })), '/dict/Large.ifo', options.guard, options)],
  ['DSL', options => DSLDictionary.open(formatFS({ '/dict/Large.dsl': dslBytes }), '/dict/Large.dsl', options.guard, options)],
]) {
  test(`${name} indexing yields to the event loop, keeps its result and stops when cancelled`, async () => {
    let yields = 0;
    const dictionary = await open({ budgetMs: 0, yieldControl: () => { yields++; } });
    assert.ok(yields >= 6, `expected several pauses, got ${yields}`);
    assert.equal(dictionary.count, 400);
    assert.match((await dictionary.lookup('word399'))[0].html, /meaning 399/);
    let pauses = 0;
    await assert.rejects(open({ budgetMs: 0, yieldControl: () => { pauses++; }, cancelled: () => pauses >= 2 }), { code: 'CANCELLED' });
    assert.equal(pauses, 2, 'no further work follows the cancelled pause');
    await assert.rejects(open({ budgetMs: 0, yieldControl() {}, guard: (() => { let calls = 0; return () => { if (++calls > 12) throw new Error('closed'); }; })() }), /closed/);
  });
}

test('Directory scans read at most eight file states at once and keep order, limits and the first error', async () => {
  let active = 0, peak = 0;
  const paths = Array.from({ length: 40 }, (_, index) => `/d/${String(index).padStart(2, '0')}.mdx`);
  const fs = { getChildren: async () => paths, stat: async path => {
    if (path === '/d') return { type: 'directory' };
    peak = Math.max(peak, ++active); await settle(); active--; return { type: 'regular' };
  } };
  assert.deepEqual((await scanDirectories(fs, ['/d'])).map(item => item.path), paths);
  assert.equal(peak, 8);
  const failing = { ...fs, stat: async path => {
    if (path === '/d') return { type: 'directory' };
    if (path === paths[5]) { await settle(); await settle(); throw new Error('first'); }
    if (path === paths[6]) throw new Error('second');
    return { type: 'regular' };
  } };
  await assert.rejects(scanDirectories(failing, ['/d']), /first/);
  let calls = 0;
  await assert.rejects(scanDirectories({ ...fs, stat: async path => { calls++; return { type: path === '/d' ? 'directory' : 'regular' }; } },
    ['/d'], { cancelled: () => calls >= 3 }), /取消/);
  assert.ok(calls <= 11);
  await assert.rejects(scanDirectories({ ...fs, getChildren: async () => Array(50001).fill('/d/readme.txt') }, ['/d']), /50000/);
});

test('Vocabulary initialization retries after a transient disk error without a restart', async () => {
  let failures = 1;
  const text = JSON.stringify([{ id: 'one', word: 'one', headwords: ['one'], dictionaries: ['D'], definition: 'd', context: {} }]);
  const store = new FileVocabularyStore({ dataDir: '/data', IOUtils: {
    readUTF8: async () => { if (failures-- > 0) throw new Error('EBUSY'); return text; }, writeUTF8: async () => {}, makeDirectory: async () => {},
  } });
  const both = [store.init(), store.ready()];
  for (const attempt of both) await assert.rejects(attempt, /EBUSY/);
  assert.throws(() => store.list(), /EBUSY/, 'the original error is still reported before a retry');
  await store.ready();
  assert.deepEqual(store.list().map(row => row.word), ['one']);
  const settled = store.init(); assert.equal(store.init(), settled); await settled;
});

test('The release build minifies whitespace and syntax but keeps identifiers readable', () => {
  const { minifyWhitespace, minifySyntax, minifyIdentifiers, legalComments } = pluginBundle;
  assert.deepEqual({ minifyWhitespace, minifySyntax, minifyIdentifiers, legalComments },
    { minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: false, legalComments: 'inline' });
});

// Original generated fixtures only; engine timings, not production-library claims.
import assert from 'node:assert/strict';
import { api, makeDictionary, source } from '../tests/fixtures.mjs';
import { queryDictionaries, querySources, createQueryScope } from '../src/query-engine.js';
import { mkdtemp, writeFile, open, stat, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(import.meta.url);
if (!global.gc) {
  const run = spawnSync(process.execPath, ['--expose-gc', script, ...process.argv.slice(2)], { stdio: 'inherit' });
  if (run.error) throw run.error;
  process.exit(run.status ?? 1);
}

const output = process.argv[2] === '--output' ? path.resolve(process.argv[3]) :
  fileURLToPath(new URL('../docs/archive/verification/query-performance.json', import.meta.url));
const round = value => +value.toFixed(3);

async function multiVolumeMddMiss() {
  const first = '/synthetic/book.mdd', second = '/synthetic/book.2.mdd';
  const volumes = new Map([
    [first, makeDictionary(Array.from({ length: 2000 }, (_, i) => ['icons/a' + String(i).padStart(4, '0') + '.png', Uint8Array.of(i)]),
      { binary: true, keyBlockSize: 100, recordChunk: 8192 })],
    [second, makeDictionary([['target.png', Uint8Array.of(7)]], { binary: true })],
  ]);
  const resources = await api.LocalResources.open({ mdxPath: '/synthetic/book.mdx', fs: {
    dirname: path.posix.dirname, basename: path.posix.basename,
    list: async () => [...volumes.keys()], source: async file => source(volumes.get(file)),
  } });
  try {
    const start = performance.now();
    const resource = await resources.read('target.png');
    const elapsedMs = round(performance.now() - start);
    assert.deepEqual(resource.bytes, Uint8Array.of(7));
    const [a, b] = await Promise.all([first, second].map(file => resources.archivePromises.get(file)));
    assert.equal(a.lookupStats.keyBlocksDecompressed, 0);
    return { synthetic: true, scope: 'In-memory MDD sources, 2,000 keys in volume 1 and a cold hit in volume 2',
      elapsedMs, volume1KeyBlocksDecompressed: a.lookupStats.keyBlocksDecompressed,
      volume2KeyBlocksDecompressed: b.lookupStats.keyBlocksDecompressed };
  } finally { resources.close(); }
}

async function nativeStyleAndPool() {
  const css = '@font-face{font-family:demo;src:url(demo.woff2)}' +
    Array.from({ length: 120 }, (_, i) => '.label' + i + '{background-image:url(icon.png);color:#444}').join('');
  const files = new Map([
    ['style.css', { bytes: new TextEncoder().encode(css), mime: 'text/css' }],
    ['demo.woff2', { bytes: new Uint8Array(8192), mime: 'font/woff2' }],
    ['icon.png', { bytes: new Uint8Array(256), mime: 'image/png' }],
  ]);
  const resources = new api.LocalResources({ mdxPath: '/synthetic/book.mdx', fs: { dirname: path.posix.dirname } });
  let cssReads = 0, createObjectURLCalls = 0, revokeObjectURLCalls = 0;
  resources.read = async key => {
    if (key === 'style.css') cssReads++;
    return { key, ...files.get(key) };
  };
  const win = { Blob, URL: {
    createObjectURL: () => 'blob:synthetic-' + ++createObjectURLCalls,
    revokeObjectURL: () => { revokeObjectURLCalls++; },
  } };
  const pool = new api.StaticAssetPool(win), times = [];
  try {
    for (let i = 0; i < 20; i++) {
      const scope = new api.ResourceScope(resources, win, undefined, undefined, { staticPool: pool });
      try {
        const start = performance.now();
        const plan = await api.prepareNativeDefinition('<link rel="stylesheet" href="style.css"><p class="label0">word</p>', scope);
        times.push(performance.now() - start);
        assert.match(plan.css[0], /blob:synthetic-2/);
      } finally { scope.close(); }
    }
  } finally { pool.close(); resources.close(); }
  assert.equal(cssReads, 1);
  assert.equal(createObjectURLCalls, 2);
  assert.equal(revokeObjectURLCalls, 2);
  return { synthetic: true, scope: '120 CSS rules, one font and one small image, 20 preparations with fresh scopes in one mock window',
    coldMs: round(times[0]), warmAvgMs: round(times.slice(1).reduce((sum, ms) => sum + ms, 0) / 19),
    cssReads, createObjectURLCalls, revokeObjectURLCalls };
}

async function largeMdxLazy() {
  const input = source(makeDictionary(Array.from({ length: 60000 }, (_, i) => [
    'word' + String(i).padStart(5, '0'), '<p>Meaning ' + i + '</p>',
  ]), { keyBlockSize: 200, recordChunk: 8192 }));
  async function measure(options) {
    global.gc();
    const heapBefore = process.memoryUsage().heapUsed, start = performance.now();
    const dictionary = await api.MDXDictionary.open(input, options);
    const openMs = round(performance.now() - start);
    global.gc();
    const retainedHeapDeltaBytes = process.memoryUsage().heapUsed - heapBefore;
    const openKeyBlocksDecompressed = dictionary.lookupStats.keyBlocksDecompressed;
    const lookup = async () => {
      const started = performance.now();
      const [result] = await dictionary.lookup('word30000');
      const elapsed = round(performance.now() - started);
      assert.equal(result.html, '<p>Meaning 30000</p>');
      return elapsed;
    };
    try {
      const coldLookupMs = await lookup(), hotLookupMs = await lookup();
      return { openMs, retainedHeapDeltaBytes, coldLookupMs, hotLookupMs,
        openKeyBlocksDecompressed, keyBlocksDecompressed: dictionary.lookupStats.keyBlocksDecompressed };
    } finally { dictionary.clearCache(); }
  }
  return { synthetic: true, scope: '60,000 sorted MDX words, 300 blocks, retained JS heap after open and forced GC',
    eager: await measure({ lazyThreshold: Infinity }), lazy: await measure() };
}

const directory = await mkdtemp(path.join(tmpdir(), 'query-benchmark-'));
const report = { date: new Date().toISOString().slice(0, 10), node: process.version, synthetic: true, scope: 'Node engine microbenchmarks with generated dictionaries and a mock window', baseline: '764da04 sequential API, idle index capacity 3', current: 'bounded concurrency 2, idle index capacity 6', runs: [] };
try {
  const descriptors = [];
  for (let i = 0; i < 5; i++) {
    const file = path.join(directory, `${i}.mdx`);
    await writeFile(file, makeDictionary(Array.from({ length: 2000 }, (_, j) => [`word${String(j).padStart(5, '0')}`, `<p>Definition ${i}/${j}</p>`]), { keyBlockSize: 100, recordChunk: 8192 }));
    descriptors.push({ path: file, name: `Fixture ${i}` });
  }
  for (const implementation of ['baseline', 'current']) for (let repetition = 0; repetition < 3; repetition++) {
    let builds = 0, reads = 0;
    const fs = {
      stat: async file => { builds++; const value = await stat(file); return { type: 'regular', size: value.size }; },
      read: async (file, { offset, maxBytes }) => {
        reads++; const handle = await open(file); const bytes = new Uint8Array(maxBytes);
        try { const result = await handle.read(bytes, 0, maxBytes, offset); return bytes.subarray(0, result.bytesRead); } finally { await handle.close(); }
      },
    };
    const pool = new api.DictionaryPool(fs, implementation === 'baseline' ? 3 : 6);
    pool.activePath = descriptors[0].path;
    global.gc?.(); const before = process.memoryUsage();
    for (const phase of ['cold', 'hot']) {
      const buildStart = builds, readStart = reads, start = performance.now(); let first;
      const query = api.queryFromText('word01000', 'manual');
      const result = implementation === 'baseline'
        ? await queryDictionaries(query, descriptors, { mode: 'all', load: file => pool.load(file) })
        : await querySources(query, descriptors.map((source, i) => ({ ...source, id: `local:${i}`, kind: 'local', enabled: true })), {
          mode: 'all', scope: createQueryScope(), load: file => pool.acquire(file),
          onUpdate: group => { if (first == null && group.results.length) first = performance.now() - start; },
        });
      const total = performance.now() - start;
      global.gc?.(); const memory = process.memoryUsage();
      report.runs.push({ implementation, repetition, phase, firstMs: +(first ?? total).toFixed(2), totalMs: +total.toFixed(2), indexBuilds: builds - buildStart, reads: reads - readStart, cachedIndexes: pool.cache.size, results: result.results.length, retainedHeapDeltaBytes: memory.heapUsed - before.heapUsed, arrayBufferDeltaBytes: memory.arrayBuffers - before.arrayBuffers });
    }
    pool.clear();
  }
  const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  report.medians = [];
  for (const implementation of ['baseline', 'current']) for (const phase of ['cold', 'hot']) {
    const rows = report.runs.filter(row => row.implementation === implementation && row.phase === phase);
    report.medians.push({ implementation, phase, ...Object.fromEntries(['firstMs', 'totalMs', 'indexBuilds', 'cachedIndexes', 'retainedHeapDeltaBytes', 'arrayBufferDeltaBytes'].map(key => [key, median(rows.map(row => row[key]))])) });
  }
  report.multiVolumeMddMiss = await multiVolumeMddMiss();
  report.nativeStyleAndPool = await nativeStyleAndPool();
  report.largeMdxLazy = await largeMdxLazy();
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 2) + '\n');
  const { medians, multiVolumeMddMiss: mdd, nativeStyleAndPool: native, largeMdxLazy: mdx } = report;
  console.log(JSON.stringify({ medians, multiVolumeMddMiss: mdd, nativeStyleAndPool: native, largeMdxLazy: mdx }, null, 2));
} finally { await rm(directory, { recursive: true, force: true }); }

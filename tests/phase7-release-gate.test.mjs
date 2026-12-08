/* SPDX-License-Identifier: GPL-3.0-or-later */
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { validateAiEndpoint } from '../src/ai-translate.js';
import { I18N_CATALOG } from '../src/i18n-catalog.js';
import { parseFtl } from '../src/i18n.js';
import { NATIVE_CSP } from '../src/native-render.js';
import { defaultOnlineSource, ONLINE_ENGINE_IDS } from '../src/online-engine-catalog.js';
import { createOnlineTranslator } from '../src/online-translators.js';
import { shouldShowQueryDiagnostics } from '../src/query-controls.js';
import { createQueryScope } from '../src/query-sources.js';
import { SETTING_KEYS, settingsBackup, validateSettings } from '../src/settings-backup.js';

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');

test('Backup v1 keeps both credential preferences outside the import and export allowlist', () => {
  const privateKeys = ['aiApiKey', 'aiApiKeyEndpoint'];
  for (const key of privateKeys) assert.ok(!SETTING_KEYS.includes(key), key);
  const endpoint = 'https://example.test/api/chat';
  const payload = JSON.parse(settingsBackup(key => {
    assert.ok(!privateKeys.includes(key), key);
    return key === 'aiEndpoint' ? endpoint : undefined;
  }));
  assert.equal(payload.version, 1);
  assert.deepEqual(payload.settings, { aiEndpoint: endpoint });
  Object.assign(payload.settings, { aiApiKey: 'secret', aiApiKeyEndpoint: endpoint });
  assert.deepEqual({ ...validateSettings(payload) }, { aiEndpoint: endpoint });
});

const responses = {
  google: [[['gate']], null, 'en'],
  bing: [{ translations: [{ text: 'gate', to: 'zh-Hans' }] }],
  youdao: { errorCode: 0, translation: ['gate'] },
  mymemory: { responseStatus: 200, responseData: { translatedText: 'gate' } },
  ai: { choices: [{ message: { content: 'gate' } }] },
};

test('all five offline-by-default engines share the anonymous one-attempt HTTP policy', async () => {
  assert.deepEqual([...ONLINE_ENGINE_IDS], Object.keys(responses));
  const endpoint = 'https://example.test/v1/chat/completions';
  for (const id of ONLINE_ENGINE_IDS) {
    const source = defaultOnlineSource(id);
    assert.equal(source.enabled, false, id);
    const calls = [];
    const Zotero = { HTTP: { async request(method, url, options) {
      calls.push({ method, url, options });
      return { status: 200, responseText: JSON.stringify(responses[id]) };
    } } };
    const translate = createOnlineTranslator(Zotero, { getAiConfig: () => ({ endpoint, model: 'gate', apiKey: 'fixture' }) });
    const results = await translate({ translationText: 'word' }, source, createQueryScope());
    assert.equal(results[0]?.text, 'gate', id);
    assert.equal(calls.length, 1, id);
    const { options } = calls[0];
    for (const [key, value] of Object.entries({ errorDelayMax: 0, noRetryOnThrottle: true, logBodyLength: 0, anon: true })) {
      assert.equal(options[key], value, id + ' ' + key);
    }
    assert.equal(typeof options.requestObserver, 'function', id);
    assert.ok(!Object.keys(options.headers || {}).some(name => /^(user-agent|cookie)$/i.test(name)), id);
    if (id === 'ai') {
      assert.equal(options.followRedirects, false);
      assert.equal(options.successCodes, false);
      assert.equal(options.headers.Authorization, 'Bearer fixture');
    }
  }
  for (const url of ['http://example.test', 'http://192.168.1.5', 'https://user:pass@example.test', 'http://user@localhost']) {
    assert.equal(validateAiEndpoint(url), false, url);
  }
  for (const url of ['https://example.test', 'http://localhost:11434', 'http://127.0.0.1:11434', 'http://[::1]:11434']) {
    assert.equal(validateAiEndpoint(url), true, url);
  }
});

test('native definitions remain script-free and local, and annotations cross compartments by cloning', async () => {
  const native = await read('src/native-render.js');
  assert.match(native, /iframe\.setAttribute\('sandbox', 'allow-same-origin'\)/);
  assert.match(native, /iframe\.srcdoc[^\n]+Content-Security-Policy[^\n]+NATIVE_CSP/);
  assert.match(native, /audio = element\(doc, 'audio'\)/);
  const policy = Object.fromEntries(NATIVE_CSP.split(';').map(text => text.trim().split(/\s+/)).map(([name, ...sources]) => [name, sources]));
  for (const name of ['default-src', 'script-src', 'connect-src', 'object-src', 'frame-src', 'base-uri', 'form-action']) {
    assert.deepEqual(policy[name], ["'none'"], name);
  }
  for (const name of ['img-src', 'font-src', 'media-src']) assert.deepEqual(policy[name], ['blob:', 'data:'], name);
  assert.deepEqual(policy['style-src'], ["'unsafe-inline'"]);
  const selectionMenu = await read('src/selection-menu.js');
  assert.match(selectionMenu, /const payload = Cu\.cloneInto\(data, readerWindow\)/);
  assert.match(selectionMenu, /view\._onAddAnnotation\(payload, false\)/);
  for (const status of ['ready', 'idle', 'queued', 'running', 'cancelled']) {
    assert.equal(shouldShowQueryDiagnostics({ status }), false, status);
  }
});

async function sourceModules(dir = 'src/') {
  const modules = [];
  for (const entry of await readdir(new URL(dir, root), { withFileTypes: true })) {
    const path = dir + entry.name;
    if (entry.isDirectory()) modules.push(...await sourceModules(path + '/'));
    else if (/\.[cm]?[jt]s$/.test(entry.name)) modules.push(path);
  }
  return modules;
}

test('production modules prohibit dynamic script execution and persistence of dictionary indexes', async () => {
  const fileWriters = new Set(['src/preferences-controller.js', 'src/vocabulary-file-store.js']);
  for (const path of await sourceModules()) {
    const code = await read(path);
    assert.doesNotMatch(code, /\b(?:eval|Function)\s*(?:\?\.)?\s*\(/, path);
    assert.doesNotMatch(code, /<script\b[^>]*\bsrc\s*=|\b(?:createElement(?:NS)?|element)\s*\(\s*(?:[^,()\n]+,\s*)?['"`]script['"`]/i, path);
    assert.doesNotMatch(code, /\b(?:localStorage|sessionStorage|indexedDB)\b|\bcaches\s*\./, path);
    if (!fileWriters.has(path)) {
      assert.doesNotMatch(code, /\b(?:write(?:UTF8|File|Atomic)|createWriteStream|appendFile)\s*\(/, path);
    }
    if (path !== 'src/online-http.js') {
      assert.doesNotMatch(code, /\.(?:HTTP\s*\.\s*request)\s*\(|\b(?:fetch|XMLHttpRequest)\s*\(/, path);
    }
  }
});

test('browser-safe modules have no ambient Zotero, Gecko or Node imports', async () => {
  const modules = [
    'mdx.js', 'block-filter.js', 'vendor/lzo1x.ts', 'vendor/ripemd128.ts', 'resources.js', 'native-render.js', 'definition-view.js',
    'speex.js', 'render.js', 'appearance.js', 'ui-theme.js', 'popup-position.js', 'selection-query.js',
    'selection-menu.js', 'appearance-settings.js', 'query-controls.js', 'online-engine-catalog.js',
    'preferences-panel.js', 'preferences-appearance.js', 'source-settings.js', 'i18n.js', 'i18n-catalog.js',
  ];
  for (const path of modules) {
    let code = await read('src/' + path);
    if (path === 'selection-menu.js') {
      // Annotation saving accepts an injected Cu capability. The rest of this module is browser-safe.
      assert.match(code, /saveSelectionAnnotation\(\{[^}]*\bCu\b[^}]*\}/);
      code = code.replace('typeof Cu?.cloneInto', '').replace('Cu.cloneInto(data, readerWindow)', '');
    }
    assert.doesNotMatch(code, /\b(?:Zotero|IOUtils|ChromeUtils|Services|Cu)\s*(?:\?\.|\.)\s*\w|['"`]node:/, path);
  }
});

test('Fluent files match the ESM catalog byte-for-byte and align all keys and placeholders', async () => {
  const catalogs = [];
  for (const locale of ['zh-CN', 'en-US']) {
    const bytes = await readFile(new URL(`addon/locale/${locale}/lexibridge.ftl`, root));
    assert.deepEqual(bytes, Buffer.from(I18N_CATALOG[locale]), locale);
    const catalog = parseFtl(bytes.toString());
    const keys = Object.keys(catalog);
    assert.ok(keys.length > 0);
    assert.equal(bytes.toString().split(/\r?\n/).filter(line => /^[\w-]+\s*=/.test(line)).length, keys.length, locale);
    const variables = value => [...value.matchAll(/\{\s*\$([\w-]+)\s*\}/g)].map(match => match[1]).sort();
    catalogs.push(Object.fromEntries(keys.map(key => [key, variables(catalog[key])])));
  }
  assert.deepEqual(catalogs[0], catalogs[1]);
});

test('release metadata, build and source packaging settings stay in sync', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const manifest = JSON.parse(await read('addon/manifest.json'));
  const lock = JSON.parse(await read('package-lock.json'));
  assert.equal(manifest.version, pkg.version);
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.deepEqual(manifest.applications.zotero, {
    id: 'local-mdx-click@noahx.local',
    update_url: 'https://raw.githubusercontent.com/Noahxie83/zotero-lexibridge/main/updates.json',
    strict_min_version: '10.0',
    strict_max_version: '10.*',
  });
  const buildScript = await read('scripts/build.mjs');
  assert.match(buildScript, /src\/vendor\/speex\/decoder\.wasm[^\n]*addon\/content\/speex-decoder\.wasm/);
  assert.doesNotMatch(buildScript, /['"]\.wasm['"]\s*:\s*['"]binary['"]/);
  const pack = await read('scripts/package-source.mjs');
  assert.match(pack, /const generated = new Set\(\[[^\]]*'addon\/content\/speex-decoder\.wasm'/);
  assert.ok(pack.includes("name.startsWith('docs/tasks/')"));
});

test('a fresh plugin bundle contains all six isolated verification anchors and no inlined WASM', async () => {
  const { outputFiles, metafile } = await build({
    absWorkingDir: fileURLToPath(root), entryPoints: ['src/main.js'], outfile: 'plugin.js',
    bundle: true, format: 'iife', globalName: 'LocalDictionaryModule', platform: 'browser',
    target: ['firefox140'], legalComments: 'inline', write: false, metafile: true,
  });
  const bundle = outputFiles[0].text;
  assert.ok(!Object.keys(metafile.inputs).some(path => path.endsWith('.wasm')));
  assert.doesNotMatch(bundle, /AGFzbQ/);
  const preparer = await read('scripts/prepare-zotero-verification.mjs');
  const interactions = [...preparer.matchAll(/\.replace\('([^']+)', 'Zotero\.__localQueryTrace/g)].map(match => match[1]);
  const picker = 'async function pick(parent, title, extension, save = true) {';
  assert.equal(new Set(interactions).size, 5);
  assert.ok(preparer.includes(`const backupPicker = '${picker}'`));
  for (const anchor of [...interactions, picker]) assert.equal(bundle.split(anchor).length - 1, 1, anchor);
});

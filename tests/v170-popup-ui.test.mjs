/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { popupCSS } from '../src/appearance.js';
import { appearanceSettings, effectiveTheme, nativeAppearanceCSS, nativeBackground, DARK_FILTER, DARK_PAGE } from '../src/appearance-settings.js';
import { displayResults } from '../src/definition-view.js';
import { createI18n } from '../src/i18n.js';
import { ONLINE_ENGINE_IDS, defaultOnlineSource, sourceDisplayName } from '../src/online-engine-catalog.js';
import { createPopupController } from '../src/popup-controller.js';
import { preferencesCSS } from '../src/preferences-appearance.js';
import { querySourceStatus } from '../src/query-controls.js';
import { DARK_SURFACE, FONT_UI, themeCSS } from '../src/ui-theme.js';
import { settingsBackup, validateSettings } from '../src/settings-backup.js';
import * as vocabulary from '../src/vocabulary.js';
import { descendants, makeDoc } from './dom-fixture.mjs';

const HAN = /\p{Script=Han}/u;
const settle = async (turns = 12) => { for (let i = 0; i < turns; i++) await new Promise(resolve => setImmediate(resolve)); };
const press = (node, key) => {
  const event = Object.assign(new Event('keydown', { cancelable: true, bubbles: true }), { key });
  let stopped = false; event.stopPropagation = () => { stopped = true; };
  // EventTarget doubles do not bubble, so walk up like a browser does.
  for (let at = node; at && !stopped; at = at.parentNode) {
    Object.defineProperty(event, 'target', { configurable: true, value: node });
    at.dispatchEvent(event);
  }
  return event;
};

function systemScheme(win, dark = false) {
  const listeners = new Set();
  const scheme = { matches: dark, addEventListener: (_, fn) => listeners.add(fn), removeEventListener: (_, fn) => listeners.delete(fn) };
  let reduced = false;
  win.matchMedia = query => query.includes('color-scheme') ? scheme : { matches: reduced };
  return { listeners, reduce: value => { reduced = value; }, set: value => { scheme.matches = value; for (const fn of listeners) fn(); } };
}

const local = (id, path = `/d/${id}.mdx`) => ({ id: 'local:' + id, kind: 'local', path, name: id, enabled: true });
const online = id => ({ ...defaultOnlineSource(id), enabled: true });

function makePopup({ prefs = {}, sources = [local('Alpha')], entries = {}, dictionary = {}, translate = async () => [], dark = false } = {}) {
  const { doc, win } = makeDoc();
  const scheme = systemScheme(win, dark), store = new Map(Object.entries({ displayMode: 'text', queryMode: 'all', ...prefs }));
  const lookups = [];
  let request = 0;
  const controller = createPopupController({
    Zotero: { Utilities: { Internal: { copyTextToClipboard() {} } } }, Cu: { unwaiveXrays: value => value }, view: {}, win, internal: {},
    readerWindow: win, reader: { type: 'pdf' }, advanceRequest: () => ++request, getRequest: () => request, getSession: () => 1,
    isStopped: () => false, getPref: key => store.get(key), setPref: (key, value) => store.set(key, value), savePopupSize() {},
    getSources: () => sources, selectedSource: list => list[0], selectSource: async () => true, fillSelect() {},
    dictionaryPool: { acquire: async path => {
      const found = entries[path];
      if (found instanceof Error) throw found;
      return { release() {}, dictionary: { stats: {}, lookup: async word => { lookups.push(word); return found?.[word] || []; }, ...dictionary } };
    } },
    resourcePool: { acquire: async () => ({ resources: { folders: [], archives: [], errors: [], read: async () => null }, release() {} }) },
    translate, vocabulary: { add: row => row }, getMode: () => store.get('displayMode'), log: error => { throw error; },
  });
  const root = () => controller.currentCard().host.shadowRoot;
  return { controller, doc, win, store, scheme, lookups, root, card: () => root().querySelector('.card') };
}
const hit = (word, html = `<p>${word}</p>`) => ({ [word]: [{ headword: word, html }] });

const ENTRY = '<div class="entry"><pron-gs><pron-g-blk><brelabel></brelabel><phon>/a/</phon></pron-g-blk>'
  + '<pron-g-blk><namelabel></namelabel><phon>/b/</phon></pron-g-blk></pron-gs>'
  + '<vp-gs><vp-g><vp>researches</vp></vp-g></vp-gs></div>';

test('the English popup has no Chinese outside dictionary content', async t => {
  const failures = { bing: ['NETWORK_ERROR', '网络连接失败'], youdao: ['TIMEOUT', '请求超时'], mymemory: ['COOLDOWN', '请求过于频繁'] };
  const popup = makePopup({
    prefs: { uiLanguage: 'en-US' },
    sources: [local('Alpha'), local('Beta'), local('Broken'), ...ONLINE_ENGINE_IDS.map(online)],
    entries: { '/d/Alpha.mdx': hit('research', ENTRY), '/d/Broken.mdx': new Error('词典文件已损坏') },
    translate: async (_, source) => {
      const [code, message] = failures[source.engineId] || [];
      if (code) throw Object.assign(new Error(message), { code, ...(code === 'COOLDOWN' ? { retryAt: Date.now() + 40_000 } : {}) });
      return [{ type: 'online', engineId: source.engineId, text: 'recherche' }];
    },
  });
  t.after(() => popup.controller.close());
  await popup.controller.show('research', 300, 200); await settle();
  const root = popup.root();
  const seen = new Set(root.querySelectorAll('.query-source').map(node => node.dataset.status));
  for (const status of ['ready', 'empty', 'error', 'cooldown']) assert.ok(seen.has(status), 'covers ' + status);
  assert.equal(root.querySelector('.query-diagnostics').hidden, false);
  assert.ok(root.querySelectorAll('.source-diagnostic').some(node => !node.hidden && node.textContent));
  const titles = descendants(root).map(node => node.getAttribute?.('title'));
  assert.ok(titles.includes(createI18n('en-US').t('definition-phonetic-uk')) && titles.includes(createI18n('en-US').t('definition-phonetic-us')));
  assert.ok(descendants(root).some(node => node.dataset?.label === createI18n('en-US').t('definition-forms')));
  const found = [];
  for (const node of descendants(root)) {
    if (node.tagName === 'style') continue;
    const values = [node.tagName === '#text' || !node.children.length ? node.textContent : '', node.placeholder, node.title, ...Object.values(node.attributes), ...Object.values(node.dataset)];
    for (const value of values) if (HAN.test(value || '')) found.push(value);
  }
  assert.deepEqual(found, []);
  assert.doesNotMatch(popupCSS, HAN);
});

test('source names follow the interface language and MyMemory no longer names one language pair', () => {
  const en = createI18n('en-US'), zh = createI18n('zh-CN');
  for (const id of ONLINE_ENGINE_IDS) {
    assert.doesNotMatch(sourceDisplayName(online(id), en), HAN);
    assert.match(sourceDisplayName(online(id), zh), HAN);
  }
  assert.doesNotMatch(sourceDisplayName(online('mymemory'), zh), /英|简中/);
  assert.equal(sourceDisplayName(local('牛津'), en), '牛津', 'a dictionary keeps its own name');
});

test('every query status has a localized label and unknown ones never leak', () => {
  for (const locale of ['zh-CN', 'en-US']) {
    const i18n = createI18n(locale);
    for (const status of ['idle', 'queued', 'running', 'ready', 'empty', 'error', 'cooldown', 'cancelled', 'skipped', 'future-status']) {
      const label = querySourceStatus({ status }, 0, i18n);
      assert.ok(label && !label.includes('source-') && label !== status, `${locale} ${status}`);
      assert.equal(HAN.test(label), locale === 'zh-CN');
    }
  }
});

test('automatic is the default theme, while saved choices and old backups keep working', async () => {
  const defaults = await readFile(new URL('../addon/prefs.js', import.meta.url), 'utf8');
  assert.match(defaults, /pref\("[^"]*\.theme", "auto"\);/);
  assert.equal(appearanceSettings(() => undefined).theme, 'auto');
  for (const theme of ['original', 'light', 'dark', 'auto']) {
    assert.equal(appearanceSettings(key => key === 'theme' ? theme : undefined).theme, theme);
    const backup = settingsBackup(key => key === 'theme' ? theme : undefined);
    assert.equal(validateSettings(JSON.parse(backup)).theme, theme);
  }
  assert.throws(() => validateSettings({ format: 'local-mdx-settings', version: 1, settings: { theme: 'neon' } }));
  const { win } = makeDoc(), scheme = systemScheme(win);
  assert.equal(effectiveTheme('auto', win), 'original');
  scheme.set(true);
  assert.equal(effectiveTheme('auto', win), 'dark');
  assert.equal(effectiveTheme('original', win), 'original');
});

test('the theme button switches in place, keeps results and restores the automatic choice', async t => {
  const popup = makePopup({ prefs: { theme: 'auto', uiLanguage: 'en-US' }, entries: { '/d/Alpha.mdx': hit('research') } });
  t.after(() => popup.controller.close());
  await popup.controller.show('research', 300, 200); await settle();
  const button = popup.root().querySelector('[data-theme-toggle]'), host = popup.controller.currentCard().host;
  const content = popup.root().querySelector('.result-content');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.ok(button.getAttribute('aria-label') && !HAN.test(button.getAttribute('aria-label') + button.getAttribute('title')));
  const title = button.getAttribute('title');
  button.click();
  assert.equal(popup.store.get('theme'), 'dark');
  assert.equal(popup.card().dataset.theme, 'dark');
  assert.equal(popup.card().dataset.switching, undefined, 'button transitions are back on afterwards');
  assert.match(popupCSS, /\.card\[data-switching\] button \{ transition:none; \}/);
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.notEqual(button.getAttribute('title'), title);
  button.click();
  assert.equal(popup.store.get('theme'), 'auto', 'following the system survives a round trip');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(popup.controller.currentCard().host, host);
  assert.equal(popup.root().querySelector('.result-content'), content);
  assert.deepEqual(popup.lookups, ['research'], 'switching does not look the word up again');
  popup.scheme.set(true);
  assert.equal(button.getAttribute('aria-pressed'), 'true', 'follows a system change while open');
  popup.controller.close();
  assert.equal(popup.scheme.listeners.size, 0);
});

function frameEnvironment({ broken = false } = {}) {
  const env = makeDoc(), frames = [];
  env.win.ResizeObserver = class { observe() {} disconnect() {} };
  env.win.crypto = { getRandomValues: bytes => bytes.fill(0) };
  env.win.URL = { createObjectURL: () => 'blob:1', revokeObjectURL() {} }; env.win.Blob = Blob;
  const create = env.doc.createElementNS;
  env.doc.createElementNS = (namespace, tag) => {
    const node = create(namespace, tag);
    if (tag === 'iframe') {
      const inner = makeDoc().doc; inner.defaultView = env.win;
      inner.body.scrollHeight = 900;
      inner.querySelectorAll = selector => inner.body.querySelectorAll(selector);
      if (broken) inner.body = null;
      node.contentDocument = inner; frames.push(node);
    }
    return node;
  };
  const body = env.doc.createElementNS('', 'div'); env.doc.body.append(body);
  const status = [];
  let positions = 0;
  const open = (html, appearance = {}) => displayResults({
    doc: env.doc, win: env.win, current: { body, position() { positions++; } }, original: true, appearance,
    results: [{ dictionaryName: 'Dict', dictionaryPath: '/d/a.mdx', headword: 'research', kind: 'exact', html }],
    acquireResources: async () => ({ resources: { folders: [], archives: [], errors: [], read: async () => null }, release() {} }),
    isCurrent: () => true, onEntry() {}, onStatus: message => status.push(message), i18n: createI18n('en-US'),
  });
  return { ...env, frames, body, status, open, positions: () => positions };
}

test('the text definition stays visible until the original layout has its real height', async t => {
  const env = frameEnvironment();
  const image = '<p>meaning</p><img src="a.png">';
  const view = env.open(image); t.after(() => view.close()); await view.ready;
  const [frame] = env.frames, content = env.body.querySelector('.result-content');
  assert.match(frame.style.cssText, /position:absolute.*visibility:hidden/);
  assert.match(content.querySelector('.result-text').textContent, /meaning/);
  // An unfinished image keeps the frame hidden, because its height is unknown.
  const createInner = frame.contentDocument.createElementNS;
  let picture;
  frame.contentDocument.createElementNS = (namespace, tag) => {
    const node = createInner(namespace, tag);
    if (tag === 'img') { node.complete = false; picture = node; }
    return node;
  };
  frame.dispatchEvent(new Event('load'));
  assert.equal(frame.style.height, '900px');
  assert.ok(picture);
  assert.ok(content.querySelector('.result-text'), 'text remains while an image loads');
  picture.dispatchEvent(new Event('load'));
  await settle(3);
  assert.equal(content.querySelector('.result-text'), null);
  assert.equal(frame.style.visibility, '');
  assert.equal(frame.style.position, '');
  assert.equal(content.style.overflow ?? '', '');
  assert.ok(env.positions() > 0);
});

test('a layout that cannot load leaves the text definition untouched', async t => {
  const env = frameEnvironment({ broken: true });
  const view = env.open('<p>meaning</p>'); t.after(() => view.close()); await view.ready;
  env.frames[0].dispatchEvent(new Event('load')); await settle(2);
  const content = env.body.querySelector('.result-content');
  assert.match(content.textContent, /meaning/);
  assert.equal(content.querySelector('iframe'), null);
  assert.ok(env.status.length); assert.doesNotMatch(env.status.join(), HAN);
});

test('a theme change restyles mounted dictionary pages without reloading them', async t => {
  const env = frameEnvironment();
  const view = env.open('<p>meaning</p>', { theme: 'original' }); t.after(() => view.close()); await view.ready;
  const [frame] = env.frames;
  frame.dispatchEvent(new Event('load')); await settle(2);
  const styles = () => frame.contentDocument.head.querySelectorAll('style').map(node => node.textContent).join('\n');
  assert.doesNotMatch(styles(), /invert\(\.92\)/);
  view.setAppearance({ theme: 'dark', fontSize: 16 });
  assert.match(styles(), /invert\(\.92\)/);
  assert.equal(env.frames.length, 1);
});

test('browse rows and suggestions work with arrow keys and Enter', async t => {
  const words = ['research', 'researcher', 'researches'];
  const popup = makePopup({ entries: { '/d/Alpha.mdx': { ...hit('research'), ...hit('researcher') } }, dictionary: { browseWords: () => ({ words, more: false }) } });
  t.after(() => popup.controller.close());
  await popup.controller.show('research', 300, 200); await settle();
  popup.root().querySelector('.browse-action').click(); await settle();
  const rows = popup.root().querySelectorAll('.word-row'), input = popup.controller.currentCard().queryInput;
  assert.deepEqual(rows.map(node => node.textContent), words);
  assert.deepEqual(rows.map(node => node.getAttribute('tabindex')), ['0', '-1', '-1']);
  const focused = () => popup.doc.activeElement?.textContent;
  input.focus();
  assert.equal(press(input, 'ArrowDown').defaultPrevented, true); assert.equal(focused(), 'research');
  assert.equal(press(rows[0], 'ArrowDown').defaultPrevented, true); assert.equal(focused(), 'researcher');
  assert.deepEqual(rows.map(node => node.getAttribute('tabindex')), ['-1', '0', '-1']);
  press(rows[1], 'End'); assert.equal(focused(), 'researches');
  press(rows[2], 'ArrowDown'); assert.equal(focused(), 'researches');
  press(rows[2], 'ArrowLeft'); assert.equal(focused(), 'researcher');
  press(rows[1], 'Home'); press(rows[0], 'ArrowUp'); assert.equal(popup.doc.activeElement, input);
  assert.equal(press(rows[0], 'a').defaultPrevented, false);
  rows[1].click(); await settle(); // Enter activates a focused button.
  assert.equal(popup.lookups.at(-1), 'researcher');
});

test('spelling suggestions are chips in one keyboard group', async t => {
  const popup = makePopup({ dictionary: { browseWords: () => ({ words: ['research', 'researcher'], more: false }) } });
  t.after(() => popup.controller.close());
  await popup.controller.show('reserch', 300, 200); await settle(30);
  const list = popup.root().querySelector('.suggestion-list');
  const chips = list.querySelectorAll('.suggestion-chip');
  assert.ok(chips.length); assert.ok(list.getAttribute('aria-label'));
  assert.equal(chips.filter(node => node.getAttribute('tabindex') === '0').length, 1);
});

test('source sections collapse, and only short outcomes are announced', async t => {
  const popup = makePopup({ sources: [local('Alpha'), local('Beta')], entries: { '/d/Alpha.mdx': hit('research') } });
  t.after(() => popup.controller.close());
  await popup.controller.show('research', 300, 200); await settle();
  const root = popup.root();
  assert.deepEqual(descendants(root).filter(node => node.getAttribute?.('aria-live')).map(node => node.className), ['announcer']);
  assert.equal(root.querySelector('.body').getAttribute('aria-live'), null);
  assert.ok(root.querySelector('.announcer').textContent);
  const toggle = root.querySelector('.source-toggle'), panel = root.querySelector('.source-panel');
  assert.equal(toggle.getAttribute('aria-controls'), panel.id);
  toggle.click(); assert.equal(panel.hidden, true); assert.equal(toggle.getAttribute('aria-expanded'), 'false');
  const [pill] = root.querySelectorAll('.source-pill');
  popup.scheme.reduce(true); pill.click();
  assert.equal(panel.hidden, false, 'jumping to a source opens it');
  assert.equal(root.querySelector('.query-source').scrollCalls.at(-1).behavior, 'auto');
  popup.scheme.reduce(false); pill.click();
  assert.equal(root.querySelector('.query-source').scrollCalls.at(-1).behavior, 'smooth');
  const marks = root.querySelectorAll('.source-pill-dot');
  assert.ok(marks.every(node => node.getAttribute('role') === 'img' && node.getAttribute('aria-label')));
  assert.equal(new Set(marks.map(node => node.getAttribute('aria-label'))).size, 2);
});

test('only a new popup fades in, not a follow-up lookup', async t => {
  const popup = makePopup({ entries: { '/d/Alpha.mdx': { ...hit('research'), ...hit('network') } } });
  t.after(() => popup.controller.close());
  await popup.controller.show('research', 300, 200);
  assert.equal(popup.card().dataset.entering, 'true');
  await popup.controller.show('network', 300, 200, undefined, { preservePosition: true });
  assert.equal(popup.card().dataset.entering, undefined);
});

// Colours and layout live in CSS, so these check the rules themselves.
const channel = value => { value /= 255; return value <= .03928 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4; };
const rgb = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));
const luminance = hex => { const [r, g, b] = rgb(hex).map(channel); return .2126 * r + .7152 * g + .0722 * b; };
const contrast = (a, b) => { const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y); return (high + .05) / (low + .05); };

test('text and status colours reach 4.5:1 on every surface of both themes', () => {
  const css = themeCSS('.x'), palettes = css.split(/\n\s*color-scheme:/).slice(1);
  assert.ok(palettes.length >= 3);
  for (const palette of palettes) {
    const token = name => new RegExp(`--${name}:(#[0-9a-f]{6})`).exec(palette)?.[1];
    for (const surface of ['surface', 'chrome', 'accent-soft']) for (const name of ['ink', 'muted', 'blue', 'success', 'warning', 'symbol', 'danger']) {
      const ratio = contrast(token(name), token(surface));
      assert.ok(ratio >= 4.5, `${palette.slice(0, 5)} --${name} on --${surface}: ${ratio.toFixed(2)}`);
    }
    assert.ok(contrast(token('danger'), token('error-bg')) >= 4.5);
  }
  for (const old of ['#ed714b', '#2e8b57', '#c57d00', '#aebbc9']) assert.ok(!popupCSS.includes(old), old);
});

test('the dark filter turns the page colour into the popup surface', () => {
  assert.match(DARK_FILTER, /^invert\(\.92\) hue-rotate\(180deg\)$/);
  const invert = value => 255 * .92 - value * .84;
  const [r, g, b] = rgb(DARK_PAGE).map(invert);
  // hue-rotate(180deg) from the Filter Effects specification.
  const rotated = [-.574 * r + 1.43 * g + .144 * b, .426 * r + .43 * g + .144 * b, .426 * r + 1.43 * g - .856 * b];
  rgb(DARK_SURFACE).forEach((value, i) => assert.ok(Math.abs(value - rotated[i]) <= 2, `${rotated.map(Math.round)}`));
  assert.ok(nativeAppearanceCSS({ theme: 'dark' }).includes(DARK_PAGE));
  assert.equal(nativeBackground({ theme: 'dark' }), DARK_SURFACE);
  assert.ok(themeCSS('.x').includes('--surface:' + DARK_SURFACE));
});

test('popup rules: sticky source bars, scalable text, shared font and reduced motion', () => {
  const rule = selector => {
    const at = popupCSS.indexOf(selector + ' {'); assert.ok(at >= 0, selector);
    return popupCSS.slice(at, popupCSS.indexOf('}', at));
  };
  assert.match(rule('  .source-header'), /position:sticky; top:0/);
  assert.doesNotMatch(popupCSS, /\.body section \+ section/);
  const definitions = popupCSS.slice(popupCSS.indexOf('.body h1, .body h2 {'));
  assert.doesNotMatch(definitions, /font(?:-size)?:[^;}]*\d+px/);
  const heading = /\.dict-headword[^{]*\{[^}]*letter-spacing[^}]*\}/.exec(popupCSS)[0];
  assert.equal(heading.match(/letter-spacing/g).length, 1);
  for (const css of [popupCSS, preferencesCSS]) {
    assert.ok(css.includes(FONT_UI));
    assert.doesNotMatch(css.replaceAll(FONT_UI, ''), /Segoe UI|YaHei|PingFang/);
  }
  const still = popupCSS.slice(popupCSS.indexOf('@media (prefers-reduced-motion:reduce)'));
  assert.match(still, /\.card\[data-entering\] \{ animation:none/);
  const [, duration] = /\.card\[data-entering\] \{ animation:lexibridge-enter (\d+)ms/.exec(popupCSS);
  assert.ok(duration >= 120 && duration <= 160);
  assert.match(popupCSS, /@media \(prefers-reduced-motion:no-preference\) \{[^@]*lexibridge-pulse/);
  for (const status of ['queued', 'running', 'ready', 'empty', 'error', 'cooldown', 'skipped', 'cancelled']) {
    assert.match(popupCSS, new RegExp(`\\.source-status[^{]*\\[data-status="${status}"\\][^{]*::before`), status + ' has its own shape');
  }
});

test('the add-on icon uses the brand blue and leaves the lens transparent', async () => {
  const icon = await readFile(new URL('../addon/icons/local-mdx.svg', import.meta.url), 'utf8');
  assert.match(icon, /stroke="#246a96"/);
  assert.doesNotMatch(icon, /#087bd0|#fcfcf9/);
});

const noteRow = (word, definition) => ({ id: '', word, headwords: [word], dictionaries: ['A'], definition,
  context: { title: 'Paper', sentence: 'A sentence.', pageIndex: 0, itemKey: 'PDF', sourceURL: 'zotero://open-pdf/library/items/PDF?page=1' } });

test('a vocabulary note continues in either language without a second heading or lost text', () => {
  const zh = { i18n: createI18n('zh-CN') }, en = { i18n: createI18n('en-US') };
  const { mergeVocabularyNoteHTML: merge } = vocabulary;
  for (const [first, second] of [[zh, en], [en, zh]]) {
    let html = merge('', noteRow('research', 'old meaning'), first);
    // Notes from early versions have only the visible title, no marker.
    html = html.replace(' data-lexibridge-vocab-note="1"', '').replace(/ data-lexibridge-entry-id="[^"]*"/g, '') + '<p>my own words</p>';
    html = merge(html, noteRow('network', 'second'), second);
    html = merge(html, noteRow('research', 'new meaning'), second);
    assert.equal(html.match(/<h1>/g).length, 1);
    assert.equal(html.match(/<h2/g).length, 2);
    assert.match(html, /new meaning/); assert.doesNotMatch(html, /old meaning/); assert.match(html, /my own words/);
  }
  assert.match(merge('', noteRow('a', 'b'), en), /<h1>LexiBridge Vocabulary<\/h1>/);
  assert.doesNotMatch(merge('', noteRow('a', 'b'), en), HAN);
  assert.match(merge('', noteRow('a', 'b')), /<h1>词译桥生词本<\/h1>/, 'the default stays compatible');
});

test('exports have headings in the interface language', () => {
  const rows = [noteRow('research', 'meaning')];
  assert.doesNotMatch(vocabulary.exportVocabulary(rows, 'csv', { i18n: createI18n('en-US') }), HAN);
  assert.match(vocabulary.exportVocabulary(rows, 'csv'), /单词/);
});

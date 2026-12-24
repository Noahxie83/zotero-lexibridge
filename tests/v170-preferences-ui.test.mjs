/* SPDX-License-Identifier: GPL-3.0-or-later */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseFragment } from 'parse5';
import { ONLINE_ENGINE_IDS, defaultOnlineSource } from '../src/online-engine-catalog.js';
import { preferencesCSS } from '../src/preferences-appearance.js';
import { mountEnhancements } from '../src/preferences-panel.js';
import { createI18n } from '../src/i18n.js';
import { descendants, makeDoc } from './dom-fixture.mjs';

const HAN = /\p{Script=Han}/u;
const xhtml = await readFile(new URL('../addon/content/preferences.xhtml', import.meta.url), 'utf8');

// Builds the page that ships in the add-on, so its sections are the real ones.
function buildPage(doc) {
  const html = xhtml.replace(/<(html:[\w]+)([^>]*)\/>/g, (all, tag, attributes) => tag === 'html:input' ? `<input${attributes}>` : `<${tag}${attributes}></${tag}>`).replace(/<(\/?)html:/g, '<$1');
  const add = (parent, node) => {
    if (node.nodeName === '#text') { if (node.value.trim()) parent.append(doc.createTextNode(node.value)); return; }
    if (!node.tagName) return;
    const target = doc.createElementNS('', node.tagName);
    for (const { name, value } of node.attrs) {
      target.setAttribute(name, value);
      if (name === 'class') target.className = value;
      if (name === 'type' || name === 'value') target[name] = value;
    }
    for (const child of node.childNodes) add(target, child);
    if (node.tagName === 'select') target.options = target.querySelectorAll('option');
    parent.append(target);
  };
  for (const node of parseFragment(html).childNodes) add(doc.body, node);
}

function openPreferences({ prefs = {}, dark = false, reduced = false } = {}) {
  const { doc, win } = makeDoc();
  const scheme = { matches: dark, listeners: new Set(), addEventListener(_, fn) { this.listeners.add(fn); }, removeEventListener(_, fn) { this.listeners.delete(fn); } };
  win.matchMedia = query => query.includes('color-scheme') ? scheme : { matches: reduced };
  buildPage(doc);
  const store = new Map(Object.entries(prefs)), writes = [];
  const sources = [{ id: 'local:a', kind: 'local', path: '/d/A.mdx', name: 'Alpha', enabled: true }, ...ONLINE_ENGINE_IDS.map(defaultOnlineSource)];
  const mount = () => mountEnhancements(win, {
    get: key => store.get(key), set: (key, value) => { writes.push([key, value]); store.set(key, value); },
    vocabulary: { list: () => [] }, dictionaries: () => [], folders: () => ['/d'], sources: () => sources, onSources() {},
  });
  const refresh = mount();
  const setting = key => doc.body.querySelector(`[data-setting="${key}"]`);
  const change = (key, value, type = 'change') => {
    const input = setting(key);
    if (input.type === 'checkbox') input.checked = value; else input.value = value;
    input.dispatchEvent(new Event(type));
  };
  return { doc, win, store, writes, mount, refresh, setting, change, scheme, all: selector => doc.body.querySelectorAll(selector), one: selector => doc.body.querySelector(selector) };
}
const groupOf = node => node.closest('.settings-group')?.id.replace('local-mdx-group-', '');

test('preferences have five groups with matching navigation in both languages', () => {
  for (const [locale, names] of [['en-US', ['Lookup', 'Sources', 'Appearance', 'Vocabulary', 'Advanced']], ['zh-CN', ['查词', '来源', '外观', '生词', '高级']]]) {
    const page = openPreferences({ prefs: { uiLanguage: locale } });
    assert.deepEqual(page.all('.settings-nav button').map(node => node.textContent), names);
    assert.deepEqual(page.all('.settings-group-title').map(node => node.textContent), names);
    assert.equal(page.one('.settings-nav').tagName, 'nav');
    assert.equal(HAN.test(page.one('.settings-nav').getAttribute('aria-label')), locale === 'zh-CN');
  }
  assert.match(preferencesCSS, /\.settings-toolbar \{ position:sticky; top:0/);
});

test('every control keeps its id or key and appears once in the expected group', () => {
  const page = openPreferences();
  const ids = [...xhtml.matchAll(/ id="(local-mdx-[\w-]+)"/g)].map(match => match[1]);
  assert.ok(ids.length > 15);
  for (const id of ids) assert.equal(page.all(`[id="${id}"]`).length, 1, id);
  const expected = {
    lookup: ['targetLanguage', 'smartRouting'], sources: ['recursive', 'aiEndpoint', 'aiModel'],
    appearance: ['uiLanguage', 'theme', 'fontSize', 'popupWidth', 'popupHeight', 'pronunciation', 'autoPronounce'],
    vocabulary: ['noteMergeMode', 'annotationIncludeComment'],
  };
  for (const [group, keys] of Object.entries(expected)) for (const key of keys) {
    assert.equal(page.all(`[data-setting="${key}"]`).length, 1, key);
    assert.equal(groupOf(page.setting(key)), group, key);
  }
  for (const [id, group] of [['enabled', 'lookup'], ['mode', 'lookup'], ['choose', 'sources'], ['choose-mdd', 'advanced']]) {
    assert.equal(groupOf(page.one(`[id="local-mdx-${id}"]`)), group, id);
  }
  // The page is parsed as XUL, where only html: elements are HTML.
  assert.equal([...xhtml.matchAll(/<\/?([\w:]+)/g)].some(([, tag]) => tag !== 'vbox' && !tag.startsWith('html:')), false);
});

test('mounting again keeps the page sections and does not duplicate anything', () => {
  const page = openPreferences();
  const enabled = page.one('[id="local-mdx-enabled"]'), count = page.all('.settings-section').length;
  page.mount();
  assert.equal(page.all('.settings-section').length, count);
  assert.equal(page.all('.settings-nav').length, 1);
  assert.equal(page.one('[id="local-mdx-enabled"]'), enabled);
  assert.equal(groupOf(enabled), 'lookup');
});

test('on/off settings are checkboxes that store booleans', () => {
  const page = openPreferences();
  for (const [key, initial] of [['autoPronounce', false], ['recursive', false], ['smartRouting', true], ['annotationIncludeComment', false]]) {
    const input = page.setting(key);
    assert.equal(input.type, 'checkbox', key); assert.equal(input.checked, initial, key);
    page.change(key, !initial);
    assert.deepEqual(page.writes.at(-1), [key, !initial]);
    page.store.set(key, initial); page.refresh();
    assert.equal(input.checked, initial, key + ' follows the saved value');
  }
});

test('section links scroll, mark the section and respect reduced motion', () => {
  for (const reduced of [false, true]) {
    const page = openPreferences({ reduced });
    const current = () => page.all('.settings-nav button').filter(node => node.getAttribute('aria-current') === 'true').map(node => node.dataset.settingsNav);
    assert.deepEqual(current(), ['lookup']);
    page.one('[data-settings-nav="vocabulary"]').click();
    assert.deepEqual(current(), ['vocabulary']);
    assert.equal(page.one('#local-mdx-group-vocabulary'.replace('#', '[id="') + '"]').scrollCalls.at(-1).behavior, reduced ? 'auto' : 'smooth');
  }
});

test('the active section follows scrolling, and the end of the page marks the last one', () => {
  const page = openPreferences();
  const names = ['lookup', 'sources', 'appearance', 'vocabulary', 'advanced'];
  const scroller = { scrollHeight: 5000, clientHeight: 800, scrollTop: 0 };
  page.one('.settings-toolbar').getBoundingClientRect = () => ({ bottom: 42 });
  names.forEach((name, i) => { page.one(`[id="local-mdx-group-${name}"]`).getBoundingClientRect = () => ({ top: 42 + i * 1000 - scroller.scrollTop }); });
  const scroll = top => {
    scroller.scrollTop = top;
    page.doc.dispatchEvent(Object.defineProperty(new Event('scroll'), 'target', { value: scroller }));
    return page.all('.settings-nav button').find(node => node.getAttribute('aria-current')).dataset.settingsNav;
  };
  assert.equal(scroll(10), 'lookup');
  assert.equal(scroll(1000), 'sources');
  assert.equal(scroll(2500), 'appearance');
  assert.equal(scroll(4200), 'advanced');
});

test('an outer page or a nested list at its end does not mark the last section', () => {
  const page = openPreferences(), toolbar = page.one('.settings-toolbar');
  toolbar.getBoundingClientRect = () => ({ bottom: 42 });
  ['lookup', 'sources', 'appearance', 'vocabulary', 'advanced'].forEach((name, i) => {
    page.one(`[id="local-mdx-group-${name}"]`).getBoundingClientRect = () => ({ top: i <= 3 ? 40 : 900 });
  });
  const box = (contains, scrollTop) => ({ scrollHeight: 1000, clientHeight: 500, scrollTop, contains });
  const panel = box(node => node === toolbar || node === panel, 300);
  const outer = box(node => node === toolbar || node === panel, 500), list = box(() => false, 500);
  for (const target of [panel, outer, list]) {
    page.doc.dispatchEvent(Object.defineProperty(new Event('scroll'), 'target', { value: target }));
    assert.equal(page.all('.settings-nav button').find(node => node.getAttribute('aria-current')).dataset.settingsNav, 'vocabulary');
  }
});

test('the preview follows unsaved appearance changes at once', () => {
  const page = openPreferences({ prefs: { uiLanguage: 'en-US' } });
  const preview = page.one('.appearance-preview'), sheet = page.one('.preview-page');
  assert.equal(groupOf(preview), 'appearance');
  assert.deepEqual([preview.dataset.theme, preview.dataset.effective, sheet.style.fontSize], ['auto', 'original', '16px']);
  page.change('fontSize', '22', 'input'); assert.equal(sheet.style.fontSize, '22px');
  page.change('popupWidth', '400', 'input'); assert.equal(preview.style.maxWidth, '400px');
  assert.match(page.one('.preview-bar').textContent, /400/);
  assert.deepEqual(page.writes, [], 'typing previews without saving');
  for (const theme of ['dark', 'light', 'original']) {
    page.change('theme', theme);
    assert.deepEqual([preview.dataset.theme, preview.dataset.effective], [theme, theme]);
    assert.deepEqual(page.writes.at(-1), ['theme', theme]);
  }
  page.change('theme', 'auto');
  page.scheme.matches = true; for (const fn of page.scheme.listeners) fn();
  assert.equal(preview.dataset.effective, 'dark', 'automatic follows the system');
  page.store.set('displayMode', 'text'); page.refresh();
  assert.equal(preview.dataset.mode, 'text');
  assert.deepEqual(page.setting('theme').querySelectorAll('option').map(node => node.value), ['auto', 'original', 'light', 'dark']);
});

test('English preferences show Chinese only in the product and language names', () => {
  const page = openPreferences({ prefs: { uiLanguage: 'en-US' } });
  const found = new Set();
  for (const node of descendants(page.doc.body)) {
    if (node.tagName === 'style') continue;
    const values = [node.tagName === '#text' || !node.children.length ? node.textContent : '', node.placeholder, node.title, node.attributes['aria-label'], node.attributes.title];
    for (const value of values) if (HAN.test(value || '')) found.add(value.trim());
  }
  const languages = page.all('option').filter(node => ['targetLanguage', 'uiLanguage'].includes(node.closest('select').dataset.setting)).map(node => node.textContent.trim());
  assert.deepEqual([...found].filter(value => !languages.includes(value) && value !== 'LexiBridge · 词译桥'), []);
});

test('both message files define every key used by the new interface', () => {
  for (const locale of ['zh-CN', 'en-US']) {
    const { t } = createI18n(locale);
    for (const key of ['settings-nav', 'settings-group-lookup', 'settings-group-advanced', 'settings-theme-auto', 'settings-preview', 'settings-preview-size', 'popup-theme-toggle', 'popup-source-collapse', 'popup-browse-list']) {
      assert.notEqual(t(key), key); assert.equal(HAN.test(t(key)), locale === 'zh-CN', key);
    }
  }
});

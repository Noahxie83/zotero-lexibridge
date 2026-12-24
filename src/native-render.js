/* SPDX-License-Identifier: GPL-3.0-or-later */
import parseCSS from 'css-tree/parser';
import walkCSS from 'css-tree/walker';
import generateCSS from 'css-tree/generator';
import { localReference, decodeStyle, mimeType } from './resources.js';
import { resourceKey } from './mdx.js';
import { element, parseDefinitionFragment } from './render.js';
import { decodeSpeex, isOggSpeex } from './speex.js';
import { nativeAppearanceCSS, nativeBackground } from './appearance-settings.js';
import { FONT_UI } from './ui-theme.js';
import { createI18n } from './i18n.js';

const defaultI18n = createI18n('zh-CN');
const BLOCKED = new Set('script meta base iframe frame frameset object embed applet template noscript svg math form input button select textarea portal'.split(' '));
const VOID = new Set('area br col hr img source track wbr'.split(' '));
const BASE_STYLE = `
  html { color-scheme: light; background: white; color: #222; }
  body { margin: 0; padding: 12px 14px; font: 16px/1.5 ${FONT_UI}; overflow-wrap: break-word; }
  img { max-width: 100%; } a { color: inherit; text-decoration: none; }
  [data-mdx-audio],a[data-mdx-entry] { cursor: pointer; }
  [data-mdx-audio]:focus-visible,[data-mdx-entry]:focus-visible { outline: 2px solid #0088d6; }
`;
export const NATIVE_CSP = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; media-src blob: data:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
// Some dictionaries hide pronunciation images until their own script starts.
// Show the already-resolved image of a playable link without running that script.
const CONTROLS_STYLE = `
  a[data-mdx-audio] img { display: inline-block !important; }
  span[data-mdx-audio-candidates] {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin: 2px 4px 2px 0;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid #c5cdd6;
    background: #f4f6f8;
    color: #1f2937;
    font-size: 0.85em;
    line-height: 1.4;
    white-space: nowrap;
    vertical-align: middle;
    user-select: none;
    cursor: pointer;
    transition: background-color 120ms, border-color 120ms;
  }
  span[data-mdx-audio-candidates]:hover {
    background: #e8eef5;
    border-color: #8fa3b8;
  }
  span[data-mdx-audio-candidates]:active {
    background: #dce6f0;
  }
  span[data-mdx-audio-candidates]:focus-visible {
    outline: 2px solid #0077cc;
    outline-offset: 2px;
  }
  ol[data-mdx-native-number]::before { content: none !important; display: none !important; }
  ol[data-mdx-native-number] > li::marker {
    color: var(--mdx-number-color, currentColor);
    font-weight: var(--mdx-number-weight, normal);
    font-size: var(--mdx-number-size, inherit);
  }
`;

function isListNumberContent(content, start) {
  if (!content || content === 'none' || content === 'normal') return false;
  // CSSOM may return either the resolved string or the original attr/counter
  // expression. Use the CSS parser to handle quoted strings and CSS escapes.
  let value;
  try { value = parseCSS(content, { context: 'value' }); } catch { return false; }
  let dynamic = false, uncertain = false;
  const text = [];
  value.children.forEach(part => {
    if (part.type === 'String') text.push(part.value);
    else if (part.type === 'WhiteSpace') return;
    else if (part.type === 'Function') {
      const name = part.name.toLowerCase();
      const argument = part.children.first;
      if (argument?.type === 'Identifier' &&
          ((name === 'attr' && argument.name.toLowerCase() === 'start') ||
           (name === 'counter' && argument.name.toLowerCase() === 'list-item'))) dynamic = true;
      else uncertain = true;
    } else uncertain = true;
  });
  if (uncertain) return false;
  if (dynamic) return /^[\s.()\[\]、:：]*$/.test(text.join(''));
  const number = text.join('').match(/^[\s(\[]*([+-]?\d+)[\s.)\]、:：]*$/);
  return !!number && Number(number[1]) === start;
}

function normalizeListNumbers(doc) {
  // A prefixed legacy list has no browser list markers in its source form.
  // Converting it to HTML <ol>/<li> adds markers. Only suppress its generated
  // number when an actual native numbered marker is also present.
  for (const list of doc.querySelectorAll('ol[data-mdx-prefixed-list]')) {
    const first = [...list.children].find(child => child.localName === 'li');
    if (!first) continue;
    const win = doc.defaultView;
    const itemStyle = win.getComputedStyle(first);
    if (!itemStyle.display.includes('list-item') ||
        !['decimal', 'decimal-leading-zero'].includes(itemStyle.listStyleType)) continue;
    const marker = win.getComputedStyle(first, '::marker').content;
    if (marker === 'none' || marker === '""' || marker === "''") continue;
    const before = win.getComputedStyle(list, '::before');
    if (before.display === 'none' || before.visibility === 'hidden' ||
        !isListNumberContent(before.content, list.start)) continue;
    // Retain the dictionary's color and emphasis on the remaining number.
    const color = before.color, weight = before.fontWeight, size = before.fontSize;
    list.style.setProperty('--mdx-number-color', color);
    list.style.setProperty('--mdx-number-weight', weight);
    list.style.setProperty('--mdx-number-size', size);
    list.setAttribute('data-mdx-native-number', '');
  }
}

export class StaticAssetPool {
  constructor(win, { maxEntries = 128, maxBytes = 24 * 1024 * 1024,
    maxImageBytes = 256 * 1024, maxFontBytes = 4 * 1024 * 1024 } = {}) {
    this.win = win;
    this.maxEntries = maxEntries; this.maxBytes = maxBytes;
    this.maxImageBytes = maxImageBytes; this.maxFontBytes = maxFontBytes;
    this.entries = new Set(); this.sources = new Map(); this.bytes = 0; this.closed = false;
  }

  borrow(resources, key) {
    const entry = this.sources.get(resources)?.entries.get(key);
    if (!entry) return;
    this.entries.delete(entry); this.entries.add(entry);
    entry.refs++;
    return entry;
  }

  acquire(resources, key, resource) {
    if (this.closed || resources.closed) return;
    const bytes = resource.bytes.length, mime = resource.mime || '';
    const font = mime.startsWith('font/') || /\.(?:ttf|otf|woff2?)$/i.test(resource.key);
    const limit = mime.startsWith('audio/') ? -1 :
      font ? this.maxFontBytes : mime.startsWith('image/') ? this.maxImageBytes : -1;
    if (bytes > limit || bytes > this.maxBytes || this.maxEntries < 1) return;
    const cached = this.borrow(resources, key);
    if (cached) return cached;
    while (this.entries.size >= this.maxEntries || this.bytes + bytes > this.maxBytes) {
      const idle = [...this.entries].find(entry => entry.refs === 0);
      if (!idle) return;
      this.evict(idle);
    }
    const url = this.win.URL.createObjectURL(new this.win.Blob([resource.bytes], { type: mime }));
    let owner = this.sources.get(resources);
    if (!owner) {
      owner = { entries: new Map(), off: resources.onClose?.(() => this.closeSource(resources)) };
      this.sources.set(resources, owner);
    }
    const entry = { resources, key, url, bytes, refs: 1, budgets: new WeakMap() };
    owner.entries.set(key, entry); this.entries.add(entry); this.bytes += bytes;
    return entry;
  }

  evict(entry) {
    this.entries.delete(entry); this.bytes -= entry.bytes;
    const owner = this.sources.get(entry.resources);
    owner.entries.delete(entry.key);
    if (!owner.entries.size) { this.sources.delete(entry.resources); owner.off?.(); }
    try { this.win.URL.revokeObjectURL(entry.url); } catch {}
  }

  closeSource(resources) {
    for (const entry of this.sources.get(resources)?.entries.values() || []) this.evict(entry);
  }

  close() {
    this.closed = true;
    for (const entry of this.entries) this.evict(entry);
  }
}

// A popup owns private URLs and borrows reusable static URLs within its budget.
export class ResourceScope {
  constructor(resources, win, makeURL, budget = { bytes: 0, count: 0 }, { staticPool, i18n = defaultI18n } = {}) {
    this.resources = resources;
    this.win = win;
    this.makeURL = makeURL;
    this.budget = budget;
    this.i18n = i18n;
    this.staticPool = makeURL ? undefined : staticPool;
    this.borrowed = new Map();
    this.urls = new Map(); this.pending = new Map(); this.missing = new Set();
    this.optionalMissing = new Set();
    this.audioPending = new Map();
    this.readPending = new Map();
    this.bytes = 0; this.closed = false;
  }

  _resourceURL(normalized, resource, allowPool = true) {
    if (this.closed) throw new Error(this.i18n.t('definition-window-closed'));
    const speex = isOggSpeex(resource.bytes);
    if (this.urls.has(normalized)) return { url: this.urls.get(normalized), speex };
    const pool = allowPool && !speex ? this.staticPool : undefined;
    const borrowed = pool?.borrow(this.resources, normalized);
    if (borrowed) return this._pooledURL(normalized, resource.key, borrowed);
    if (!this.canAllocate(resource.bytes.length)) {
      return { url: '', reason: this.i18n.t('definition-resource-limit', { name: resource.key }) };
    }
    const entry = pool?.acquire(this.resources, normalized, resource);
    if (entry) return this._pooledURL(normalized, resource.key, entry);
    const url = this.makeURL ? this.makeURL(resource) :
      this.win.URL.createObjectURL(new this.win.Blob([resource.bytes], { type: resource.mime }));
    this.bytes += resource.bytes.length; this.budget.bytes += resource.bytes.length; this.budget.count++;
    this.urls.set(normalized, url);
    return { url, speex };
  }

  canAllocate(bytes) {
    return this.budget.count < 256 && this.budget.bytes + bytes <= 96 * 1024 * 1024;
  }

  _pooledURL(normalized, key, entry) {
    const users = entry.budgets.get(this.budget) || 0;
    if (!users) {
      if (!this.canAllocate(entry.bytes)) {
        entry.refs--;
        return { url: '', reason: this.i18n.t('definition-resource-limit', { name: key }) };
      }
      this.budget.bytes += entry.bytes; this.budget.count++;
    }
    entry.budgets.set(this.budget, users + 1);
    this.borrowed.set(normalized, entry);
    this.urls.set(normalized, entry.url);
    return { url: entry.url, speex: false };
  }

  _readResource(key) {
    const normalized = resourceKey(key);
    if (!this.readPending.has(normalized)) {
      const pending = Promise.resolve().then(() => {
        if (this.closed) throw new Error(this.i18n.t('definition-window-closed'));
        return this.resources.read(key);
      });
      this.readPending.set(normalized, pending);
      const release = () => { if (this.readPending.get(normalized) === pending) this.readPending.delete(normalized); };
      pending.then(release, release);
    }
    return this.readPending.get(normalized);
  }
  async url(reference, base = '', { required = true } = {}) {
    if (this.closed) throw new Error(this.i18n.t('definition-window-closed'));
    if (/^data:(image\/(?:png|jpeg|gif|webp|svg\+xml)|font\/[^;,]+|application\/(?:font-woff|font-woff2|vnd.ms-fontobject|x-font-ttf|x-font-woff|x-font-opentype));/i.test(reference)) {
      return reference.length <= 4_000_000 ? reference : '';
    }
    const key = localReference(reference, base);
    if (!key) return '';
    const normalized = resourceKey(key);
    if (!this.pending.has(normalized)) {
      this.pending.set(normalized, (async () => {
        const entry = this.staticPool?.borrow(this.resources, normalized);
        if (entry) return this._pooledURL(normalized, key, entry);
        const resource = await this._readResource(key);
        if (!resource) return { url: '', reason: key };
        return this._resourceURL(normalized, resource);
      })());
    }
    const result = await this.pending.get(normalized);
    if (!result.url && required) this.missing.add(result.reason);
    return result.url;
  }
  async audioURL(reference, { required = true, i18n = this.i18n } = {}) {
    const { t } = i18n;
    if (this.closed) throw new Error(t('definition-window-closed'));
    const key = localReference(reference);
    if (!key) return '';
    const normalized = 'audio:' + resourceKey(key);
    // A prior regular resource request already owns the same bytes/URL.
    const original = resourceKey(key);
    if (!/\.spx$/i.test(key) && this.pending.has(original)) {
      const result = await this.pending.get(original);
      if (this.closed) throw new Error(t('definition-window-closed'));
      if (!result.speex) {
        if (!result.url && required) this.missing.add(result.reason || key);
        return result.url;
      }
    }
    if (!this.audioPending.has(normalized)) {
      this.audioPending.set(normalized, (async () => {
        const resource = await this._readResource(key);
        if (this.closed) throw new Error(t('definition-window-closed'));
        if (!resource) return { url: '', reason: key };
        if (!/\.spx$/i.test(key) && !isOggSpeex(resource.bytes)) {
          const result = this._resourceURL(original, resource, false);
          this.pending.set(original, Promise.resolve(result));
          return result;
        }
        const bytes = await decodeSpeex(resource.bytes, {
          cancelled: () => this.closed,
          yieldControl: this.win ? () => new Promise(resolve => this.win.setTimeout(resolve, 0)) : undefined,
          randomFill: this.win ? buffer => this.win.crypto.getRandomValues(buffer) : undefined,
        }).catch(error => {
          if (i18n.locale !== 'en-US') throw error;
          throw new Error(t('audio-decode-failed', { name: key }), { cause: error });
        });
        const result = this._resourceURL(normalized, { key, bytes, mime: 'audio/wav' });
        if (!result.url) throw new Error(t('audio-decode-limit'));
        return result;
      })());
    }
    const result = await this.audioPending.get(normalized);
    if (!result.url && required && !this.closed) this.missing.add(result.reason);
    return result.url;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    if (!this.makeURL) for (const [key, url] of this.urls) {
      const entry = this.borrowed.get(key);
      if (entry) {
        entry.refs--;
        const users = entry.budgets.get(this.budget) - 1;
        if (users) entry.budgets.set(this.budget, users);
        else {
          entry.budgets.delete(this.budget);
          this.budget.bytes -= entry.bytes; this.budget.count--;
        }
      }
      else { try { this.win.URL.revokeObjectURL(url); } catch {} }
    }
    this.budget.bytes -= this.bytes; this.budget.count -= this.urls.size - this.borrowed.size; this.bytes = 0;
    this.borrowed.clear();
    this.urls.clear(); this.pending.clear(); this.audioPending.clear(); this.readPending.clear();
  }
}

const MAX_STYLE_BYTES = 4 * 1024 * 1024;

export class TemplateCache {
  constructor({ maxEntries, maxBytes }) { this.maxEntries = maxEntries; this.maxBytes = maxBytes; this.entries = new Map(); this.bytes = 0; }
  get(key) {
    const value = this.entries.get(key);
    if (value) { this.entries.delete(key); this.entries.set(key, value); }
    return value;
  }
  set(key, value) {
    this.delete(key);
    if (value.bytes > this.maxBytes) return;
    this.entries.set(key, value); this.bytes += value.bytes;
    while (this.entries.size > this.maxEntries || this.bytes > this.maxBytes) this.delete(this.entries.keys().next().value);
  }
  delete(key) {
    const value = this.entries.get(key);
    if (value) { this.entries.delete(key); this.bytes -= value.bytes; }
  }
  clear() { this.entries.clear(); this.bytes = 0; }
}

// Compiled style sheets contain no blob URLs or popup state. They outlive an
// evicted dictionary and are keyed by the file path, size and modification time.
const sheetTemplates = new TemplateCache({ maxEntries: 32, maxBytes: 8 * 1024 * 1024 });
// Dictionaries repeat the same short style attributes thousands of times.
const inlineTemplates = new TemplateCache({ maxEntries: 512, maxBytes: 512 * 1024 });
const MAX_INLINE_KEY = 4096;
const styleIndexes = new WeakMap();
let styleIndexCount = 0;

function styleIndex(resources) {
  let index = styleIndexes.get(resources);
  if (!index) {
    index = { id: ++styleIndexCount, keys: new Map(), pending: new Map() };
    styleIndexes.set(resources, index);
    resources.onClose?.(() => {
      // Private templates have no verifiable file version and end with their source.
      for (const { key, shared } of index.keys.values()) if (!shared) sheetTemplates.delete(key);
      index.keys.clear(); index.pending.clear();
      styleIndexes.delete(resources);
    });
  }
  return index;
}

function importSlot(node) {
  const pieces = node.prelude?.children?.toArray() || [];
  const first = pieces.shift();
  if (!first || !['Url', 'String'].includes(first.type)) return;
  const wrappers = [];
  for (const piece of pieces) {
    if (piece.type === 'MediaQueryList') wrappers.push('@media ' + generateCSS(piece));
    else if (piece.type === 'Function' && piece.name.toLowerCase() === 'supports') wrappers.push('@supports (' + generateCSS(piece.children.first) + ')');
    else if (piece.type === 'Function' && piece.name.toLowerCase() === 'layer') wrappers.push('@layer ' + piece.children.toArray().map(child => generateCSS(child)).join(''));
    else if (piece.type === 'Identifier' && piece.name.toLowerCase() === 'layer') wrappers.push('@layer');
    else return;
  }
  return Object.freeze({ href: first.value, wrappers: Object.freeze(wrappers) });
}

function compileStyles(css, context) {
  if (css.length > 4_000_000) return { issue: 'definition-style-inline-limit' };
  let ast;
  try { ast = parseCSS(css, { context, parseCustomProperty: true }); }
  catch { return { issue: 'definition-style-inline-invalid' }; }
  const fontGroups = [], fontSources = new Map(), locations = new Map();
  walkCSS(ast, {
    enter(node) {
      if (node.type === 'Atrule' && ['import', 'charset', 'namespace'].includes(node.name.toLowerCase())) {
        const slot = node.name.toLowerCase() === 'import' ? importSlot(node) : undefined;
        if (slot) locations.set(node, slot);
        node.type = 'Raw'; node.value = '';
        return walkCSS.skip;
      }
      if (node.type === 'Declaration' && node.property.toLowerCase() === 'src' && this.atrule?.name.toLowerCase() === 'font-face') {
        fontSources.set(node, fontGroups.length);
        fontGroups.push({ local: false });
      }
      const group = fontSources.get(this.declaration);
      if (group !== undefined && node.type === 'Function' && node.name.toLowerCase() === 'local') fontGroups[group].local = true;
      if (node.type === 'Url' && !node.value.startsWith('#')) {
        locations.set(node, Object.freeze({ reference: node.value, group }));
        node.value = 'data:,';
      }
      if (node.type === 'TypeSelector') node.name = node.name.replace(/^xhtml(?:\\:|\|)/i, '');
    },
  });
  const chunks = [], slots = [];
  let chunk = '', activeURL;
  const slotInto = slot => { chunks.push(chunk); slots.push(slot); chunk = ''; };
  // Bind slots by AST node identity so source CSS can never mimic a sentinel.
  generateCSS(ast, { decorator: handlers => ({
    ...handlers,
    node(node) {
      const slot = locations.get(node);
      if (slot?.href !== undefined) return slotInto(slot);
      activeURL = slot;
      handlers.node(node);
      activeURL = undefined;
    },
    emit(value, _type, automatic) {
      if (activeURL && !automatic) slotInto(activeURL);
      else chunk += value;
    },
  }) });
  chunks.push(chunk);
  return Object.freeze({ chunks: Object.freeze(chunks), slots: Object.freeze(slots),
    fontGroups: Object.freeze(fontGroups.map(Object.freeze)) });
}

function cssURL(url) {
  if (!/[\s"'()\\\0-\x1f\x7f]/u.test(url)) return 'url(' + url + ')';
  const escaped = url.replace(/["\\\0-\x1f\x7f]/g, char => {
    if (char === '"' || char === '\\') return '\\' + char;
    return '\\' + (char.charCodeAt(0) || 0xfffd).toString(16) + ' ';
  });
  return 'url("' + escaped + '")';
}

async function externalStyle(resources, key, t) {
  if (resources.closed) throw new Error(t('definition-resource-read-ended'));
  const index = styleIndex(resources);
  const normalized = resourceKey(key);
  const known = index.keys.has(normalized) && sheetTemplates.get(index.keys.get(normalized).key);
  if (known) return known;
  if (!index.pending.has(normalized)) {
    const pending = (async () => {
      const resource = await resources.read(key);
      if (resources.closed) throw new Error(t('definition-resource-read-ended'));
      if (!resource) return;
      const bytes = resource.bytes.length;
      if (bytes > MAX_STYLE_BYTES) return { bytes };
      const version = resources.versionKey?.(key, bytes);
      const cacheKey = version || index.id + '\0' + normalized;
      let value = version && sheetTemplates.get(cacheKey);
      if (!value) {
        value = { bytes, template: compileStyles(decodeStyle(resource.bytes), 'stylesheet') };
        sheetTemplates.set(cacheKey, value);
      }
      index.keys.set(normalized, { key: cacheKey, shared: !!version });
      return value;
    })();
    index.pending.set(normalized, pending);
    const release = () => { if (index.pending.get(normalized) === pending) index.pending.delete(normalized); };
    pending.then(release, release);
  }
  return index.pending.get(normalized);
}

function inlineTemplate(css) {
  if (css.length > MAX_INLINE_KEY) return compileStyles(css, 'declarationList');
  let value = inlineTemplates.get(css);
  if (!value) {
    value = { bytes: css.length * 2, template: compileStyles(css, 'declarationList') };
    inlineTemplates.set(css, value);
  }
  return value.template;
}

class DictionaryStyles {
  constructor(scope, t) { this.scope = scope; this.t = t; this.total = 0; this.loaded = 0; }
  async external(reference, base = '', ancestors = new Set()) {
    const key = localReference(reference, base);
    const normalized = key && resourceKey(key);
    if (!key || ancestors.has(normalized)) return '';
    if (ancestors.size >= 12 || this.loaded >= 64) {
      this.scope.missing.add(this.t('definition-style-import-limit', { name: key }));
      return '';
    }
    this.loaded++;
    const sheet = await externalStyle(this.scope.resources, key, this.t);
    if (this.scope.closed) throw new Error(this.t('definition-window-closed'));
    if (!sheet) { this.scope.missing.add(key); return ''; }
    if (sheet.bytes > MAX_STYLE_BYTES || this.total + sheet.bytes > 12 * 1024 * 1024) {
      this.scope.missing.add(this.t('definition-style-file-limit', { name: key }));
      return '';
    }
    this.total += sheet.bytes;
    return this.instantiate(sheet.template, key, new Set([...ancestors, normalized]));
  }

  rewrite(css) { return this.instantiate(compileStyles(css, 'stylesheet'), '', new Set()); }

  inline(css) { return this.instantiate(inlineTemplate(css), '', new Set()); }

  async instantiate(template, base, ancestors) {
    if (template.issue) {
      this.scope.missing.add(base || this.t(template.issue));
      return '';
    }
    const { chunks, slots, fontGroups } = template;
    const values = [], groups = fontGroups.map(({ local }) => ({ available: local, missing: [] }));
    for (let i = 0; i < slots.length; i++) {
      const { href, wrappers } = slots[i];
      if (href === undefined) continue;
      const css = await this.external(href, base, ancestors);
      values[i] = wrappers.map(wrapper => wrapper + '{').join('') + css + '}'.repeat(wrappers.length);
    }
    for (let i = 0; i < slots.length; i++) {
      const { reference, group } = slots[i];
      if (reference === undefined) continue;
      const font = groups[group];
      const url = await this.scope.url(reference, base, { required: !font });
      if (font) {
        if (url) font.available = true;
        else {
          const key = localReference(reference, base);
          if (key) font.missing.push(key);
        }
      }
      values[i] = cssURL(url || 'data:,');
    }
    for (const group of groups) {
      const target = group.available ? this.scope.optionalMissing : this.scope.missing;
      for (const key of group.missing) target.add(key);
    }
    return chunks.map((chunk, i) => chunk + (values[i] ?? '')).join('');
  }
}

function entryReference(href) {
  const match = href.match(/^(?:entry:\/\/|[dx]:)(.+)$/i);
  if (!match) return null;
  try { return decodeURIComponent(match[1]); } catch { return match[1]; }
}

function nodeAttributes(node) {
  return Object.fromEntries((node.attrs || []).filter(a => !a.namespace && !a.prefix).map(a => [a.name, a.value]));
}

function audioHint(key, t) {
  const extension = key.match(/\.([a-z\d]+)$/i)?.[1].toUpperCase();
  if (extension === 'SPX') return t('audio-speex-hint');
  return extension ? t('audio-format-hint', { ext: extension }) : t('audio-play');
}

function markAudioControl(attrs, key, label, hint) {
  attrs['data-mdx-audio'] = key;
  attrs.tabindex = '0';
  attrs.role = 'button';
  attrs['aria-label'] ||= label;
  attrs.title = attrs.title ? attrs.title + ' · ' + hint : hint;
}

// Build a neutral plan with no DOM/network access. Keep source classes, IDs,
// custom tags and CSS selectors rather than assigning a dictionary template.
export async function prepareNativeDefinition(html, scope, options = {}) {
  const { i18n = defaultI18n } = options;
  const { t } = i18n;
  let source;
  try { source = parseDefinitionFragment(html, options); }
  catch (error) {
    if (i18n.locale !== 'en-US' || !/\p{Script=Han}/u.test(error.message)) throw error;
    throw new Error(t('definition-entry-too-large'), { cause: error });
  }
  const styles = new DictionaryStyles(scope, t);
  const audioLabel = t('audio-play');
  const css = [];
  let count = 0;
  async function children(parent, depth) {
    if (depth > 100) return [];
    const result = [];
    for (const node of parent.childNodes || []) {
      if (++count > 60000) throw new Error(t('definition-entry-complex'));
      if (scope.closed) throw new Error(t('definition-window-closed'));
      if (node.nodeName === '#text') { result.push({ text: node.value }); continue; }
      const tag = node.tagName?.replace(/^xhtml:/i, '');
      if (!tag || !/^[a-z][a-z\d-]*$/.test(tag) || BLOCKED.has(tag)) continue;
      const attributes = nodeAttributes(node);
      if (tag === 'link') {
        if ((attributes.rel || '').toLowerCase().split(/\s+/).includes('stylesheet') && attributes.href) {
          const value = await styles.external(attributes.href);
          if (value) css.push(attributes.media ? `@media ${attributes.media}{${value}}` : value);
        }
        continue;
      }
      if (tag === 'style') {
        const value = await styles.rewrite((node.childNodes || []).map(part => part.value || '').join(''));
        if (value) css.push(attributes.media ? `@media ${attributes.media}{${value}}` : value);
        continue;
      }
      const attrs = {};
      for (const [key, value] of Object.entries(attributes)) {
        if (/^on/i.test(key) || !/^[a-z_][a-z\d_.-]*$/i.test(key) || /^data-mdx-/i.test(key)) continue;
        if (['src', 'srcset', 'href', 'poster', 'background', 'action', 'formaction', 'ping', 'is', 'autofocus', 'autoplay', 'contenteditable', 'xmlns', 'slot'].includes(key)) continue;
        if (key === 'style') {
          const style = await styles.inline(value);
          if (style) attrs.style = style;
        } else attrs[key] = value.slice(0, 10000);
      }
      if (tag === 'ol' && node.tagName !== tag) attrs['data-mdx-prefixed-list'] = '';
      if (tag === 'img' && attributes.src) {
        const url = await scope.url(attributes.src);
        if (url) attrs.src = url;
        else {
          attrs.alt ||= t('definition-image-missing');
          attrs.title = t('definition-image-missing-title', { name: attributes.src });
        }
      }
      if (tag === 'audio') {
        const candidates = [];
        const addCandidate = ({ src, type }) => {
          const key = src && localReference(src);
          if (key) candidates.push({ key, type: type?.trim().slice(0, 10000) || mimeType(key) });
        };
        addCandidate(attributes);
        if (depth < 100) {
          const sources = node.childNodes || [];
          count += sources.length;
          if (count > 60000) throw new Error(t('definition-entry-complex'));
          for (const child of sources) {
            if (child.tagName?.replace(/^xhtml:/i, '') === 'source') addCandidate(nodeAttributes(child));
          }
        }
        delete attrs.controls;
        delete attrs.preload;
        if (candidates.length) {
          const hint = [...new Set(candidates.map(({ key }) => audioHint(key, t)))].join(' / ');
          markAudioControl(attrs, candidates[0].key, audioLabel, hint);
          attrs['data-mdx-audio-candidates'] = JSON.stringify(candidates);
          result.push({ tag: 'span', attrs, children: [{ text: audioLabel }] });
        } else {
          // MDict also uses empty <audio name="..."> tags as metadata.
          result.push({ tag, attrs, children: [] });
        }
        continue;
      }
      if (tag === 'source' && attributes.src) {
        try {
          const url = await scope.url(attributes.src);
          if (url) attrs.src = url;
        } catch (error) { scope.missing.add(t('definition-resource-error', { name: attributes.src, error: error.message })); }
      }
      if (tag === 'a' && attributes.href) {
        if (/^sound:\/\//i.test(attributes.href)) {
          const key = localReference(attributes.href);
          if (key) markAudioControl(attrs, key, audioLabel, audioHint(key, t));
        } else {
          const entry = entryReference(attributes.href);
          if (entry) { attrs['data-mdx-entry'] = entry; attrs.tabindex = '0'; attrs.role = 'link'; }
          else if (attributes.href.startsWith('#')) attrs['data-mdx-anchor'] = attributes.href.slice(1);
        }
      }
      // The StarDict and DSL readers label their own sound links.
      const generated = attrs['data-mdx-audio'] && attributes.class === 'lexibridge-audio';
      const nested = VOID.has(tag) ? [] : generated ? [{ text: audioLabel }] : await children(node, depth + 1);
      result.push({ tag, attrs, children: nested });
    }
    return result;
  }
  const nodes = await children(source, 0);
  return { nodes, css, styled: css.length > 0 };
}

export function appendNativeNodes(doc, target, plans) {
  for (const plan of plans) {
    if (plan.text != null) { target.append(doc.createTextNode(plan.text)); continue; }
    const node = element(doc, plan.tag);
    for (const [name, value] of Object.entries(plan.attrs)) node.setAttribute(name, value);
    // Creating the DOM directly preserves nested dictionary link tags without
    // HTML reparsing rearranging the outer pronunciation link.
    appendNativeNodes(doc, node, plan.children); target.append(node);
  }
}

// Images and fonts change the height after the first layout. Wait for them
// briefly, so a slow resource cannot keep the original layout hidden.
const SETTLE_TIMEOUT = 300;
const LIGHT_PAGE = 'data-mdx-light-page';

function whenSettled(frameDoc, win, run) {
  const images = [...frameDoc.querySelectorAll('img')].filter(image => image.complete === false);
  const waiting = images.map(image => new Promise(resolve => {
    image.addEventListener('load', resolve, { once: true });
    image.addEventListener('error', resolve, { once: true });
  }));
  if (frameDoc.fonts?.status === 'loading') waiting.push(frameDoc.fonts.ready);
  if (!waiting.length || typeof win?.setTimeout !== 'function') { run(); return; }
  const timer = win.setTimeout(run, SETTLE_TIMEOUT);
  void Promise.all(waiting).then(() => { win.clearTimeout?.(timer); run(); });
}

function markLightPage(frameDoc) {
  const colour = frameDoc.defaultView?.getComputedStyle?.(frameDoc.body)?.backgroundColor || '';
  const [red, green, blue, alpha = 1] = (colour.match(/[\d.]+/g) || []).map(Number);
  if (alpha > 0 && red * .299 + green * .587 + blue * .114 > 128) frameDoc.documentElement?.setAttribute(LIGHT_PAGE, '');
}

// The frame lays out invisibly over the text definition in the container.
// onReady runs once, when its height is known and it can replace that text.
export function mountNativeDefinition(doc, container, plan, scope, {
  onEntry, onStatus, onResize, onReady, onClose, onError, appearance, onAudio, onShortcut, onResourceStatus, i18n = defaultI18n,
} = {}) {
  const { t } = i18n;
  const iframe = element(doc, 'iframe');
  iframe.setAttribute('title', t('definition-native-title'));
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.style.cssText = 'display:block;position:absolute;top:0;left:0;visibility:hidden;width:100%;height:420px;border:0;background:'
    + nativeBackground(appearance) + ';';
  // Clip the hidden frame, or it would add scroll space below the text.
  const clip = { position: container.style.position, overflow: container.style.overflow };
  container.style.position = 'relative'; container.style.overflow = 'hidden';
  const unclip = () => Object.assign(container.style, clip);
  let disposed = false, revealed = false, observer, audio, audioRequest = 0, themeStyle;
  const reveal = () => {
    if (disposed || revealed) return;
    revealed = true;
    onReady?.();
    iframe.style.position = ''; iframe.style.visibility = '';
    unclip();
    onResize?.();
  };
  const stopAudio = () => {
    const media = audio;
    audio = undefined;
    try { media?.pause(); media?.removeAttribute('src'); } catch {}
  };
  const dispose = () => {
    disposed = true; audioRequest++; observer?.disconnect();
    stopAudio();
    try { for (const media of iframe.contentDocument?.querySelectorAll('audio,video') || []) { media.pause(); media.removeAttribute('src'); } } catch {}
    iframe.remove();
    if (!revealed) unclip();
  };
  iframe.addEventListener('load', () => {
    if (disposed || scope.closed) return;
    try {
      const frameDoc = iframe.contentDocument;
      if (!frameDoc?.body) throw new Error(t('definition-native-frame-missing'));
      const style = element(frameDoc, 'style');
      style.textContent = BASE_STYLE + '\n' + plan.css.join('\n') + '\n' + CONTROLS_STYLE;
      // Separate, so changing the theme leaves dictionary styles loaded.
      themeStyle = element(frameDoc, 'style');
      themeStyle.textContent = nativeAppearanceCSS(appearance);
      frameDoc.head.append(style);
      appendNativeNodes(frameDoc, frameDoc.body, plan.nodes);
      markLightPage(frameDoc);
      frameDoc.head.append(themeStyle);
      normalizeListNumbers(frameDoc);
      const resize = () => {
        if (disposed) return;
        // The outer popup supplies scrolling; do not clamp content height.
        const height = Math.max(70, Math.ceil(frameDoc.body.scrollHeight), Math.ceil(frameDoc.body.getBoundingClientRect().height));
        const next = Math.min(height, 100000) + 'px';
        if (iframe.style.height !== next) { iframe.style.height = next; if (revealed) onResize?.(); }
      };
      const win = frameDoc.defaultView;
      observer = new win.ResizeObserver(resize); observer.observe(frameDoc.body);
      frameDoc.fonts?.ready.then(resize); frameDoc.addEventListener('load', resize, true);
      const audioControls = new Map(), audioKeys = new Map();
      for (const control of frameDoc.querySelectorAll('[data-mdx-audio]')) {
        const { mdxAudio: key, mdxAudioCandidates } = control.dataset;
        const candidates = mdxAudioCandidates ? JSON.parse(mdxAudioCandidates).map(({ key }) => key) : [key];
        audioControls.set(control, candidates);
        // A sound link may share its key with a native control that has fallbacks.
        if (!audioKeys.has(key) || audioKeys.get(key).length === 1) audioKeys.set(key, candidates);
      }
      const play = async (keyOrCandidates, { automatic = false } = {}) => {
        if (disposed || scope.closed) return;
        const candidates = Array.isArray(keyOrCandidates) ? keyOrCandidates : audioKeys.get(keyOrCandidates) || [keyOrCandidates];
        const ticket = ++audioRequest;
        const isCurrent = () => !disposed && !scope.closed && ticket === audioRequest;
        stopAudio();
        onStatus?.(t('audio-loading'), { key: 'audio-loading', automatic });
        try {
          for (const [i, key] of candidates.entries()) {
            const last = i === candidates.length - 1;
            try {
              // Preserve literal separators in already-decoded dictionary filenames.
              const reference = key.replace(/[%?#]|^\s+|\s+$/g, encodeURIComponent);
              const url = await scope.audioURL(reference, { required: last, i18n });
              if (!isCurrent()) return;
              if (!url) throw new Error(t('audio-not-found', { name: key }));
              // User activation flows to the parent reader document, which owns playback.
              audio = element(doc, 'audio');
              const media = audio;
              let started = false;
              const playbackError = new Promise((_, reject) => {
                media.addEventListener('error', () => {
                  if (!isCurrent() || audio !== media) return;
                  const message = t('audio-unplayable');
                  if (started) onStatus?.(t('audio-playback-failed', { error: message }));
                  else reject(new Error(message));
                }, { once: true });
              });
              media.addEventListener('ended', () => {
                if (isCurrent() && audio === media) onStatus?.(t('audio-ended'));
              }, { once: true });
              media.src = url;
              await Promise.race([media.play(), playbackError]);
              if (!isCurrent()) return;
              started = true;
            } catch (error) {
              if (!isCurrent()) return;
              stopAudio();
              const blocked = error?.name === 'NotAllowedError';
              if (!blocked && !last) continue;
              const message = String(error?.message || error);
              // Policy denial on autoplay does not mean the resource is missing.
              if (!blocked || !automatic) {
                scope.missing.add(t('definition-resource-error', { name: blocked ? candidates[0] : key, error: message }));
              }
              const status = blocked ? 'audio-permission-blocked' : 'audio-pronunciation-failed';
              onStatus?.(t(status, { error: message }), { key: status, automatic });
              return;
            }
            onStatus?.(t('audio-playing')); onAudio?.({ played: key, play });
            return;
          }
        } finally {
          if (isCurrent()) onResourceStatus?.();
        }
      };
      onAudio?.({ keys: [...audioKeys.keys()], play });
      const activate = event => {
        const anchor = event.target.closest?.('[data-mdx-audio],[data-mdx-entry],[data-mdx-anchor]');
        if (!anchor) return;
        event.preventDefault(); event.stopPropagation();
        if (anchor.dataset.mdxAudio) void play(audioControls.get(anchor));
        else if (anchor.dataset.mdxEntry) onEntry?.(anchor.dataset.mdxEntry);
        else { let id = anchor.dataset.mdxAnchor; try { id = decodeURIComponent(id); } catch {} frameDoc.getElementById(id)?.scrollIntoView(); }
      };
      frameDoc.addEventListener('click', activate);
      frameDoc.addEventListener('dblclick', event => {
        const target = event.target?.closest ? event.target : event.target?.parentElement;
        if (disposed || target?.closest?.('[data-mdx-audio],[data-mdx-entry],[data-mdx-anchor]')) return;
        const word = frameDoc.defaultView?.getSelection?.()?.toString().trim();
        if (word && word.length <= 80 && /\p{L}/u.test(word)) onEntry?.(word);
      });
      frameDoc.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); onClose?.(); }
        else if ((event.ctrlKey || event.metaKey) && event.altKey && event.key.toLowerCase() === 'd') { event.preventDefault(); onShortcut?.(); }
        else if (event.key === 'Enter' || event.key === ' ') activate(event);
      });
      resize();
      whenSettled(frameDoc, doc.defaultView, () => { resize(); reveal(); });
    } catch (error) {
      dispose();
      onStatus?.(t('definition-native-failed', { error: error.message }));
      onError?.(error);
    }
  }, { once: true });
  // Only our empty document is parsed. Dictionary markup is inserted as fresh
  // filtered nodes after the sandbox and strict CSP are already active.
  iframe.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + NATIVE_CSP + '"></head><body></body></html>';
  container.append(iframe);
  dispose.setAppearance = next => {
    if (disposed) return;
    appearance = next;
    iframe.style.background = nativeBackground(next);
    if (themeStyle) themeStyle.textContent = nativeAppearanceCSS(next);
  };
  return dispose;
}

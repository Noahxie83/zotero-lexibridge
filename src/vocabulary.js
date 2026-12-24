/* SPDX-License-Identifier: GPL-3.0-or-later */
import { parseFragment } from 'parse5';
import { createI18n, UI_LANGUAGES } from './i18n.js';

const defaultI18n = createI18n('zh-CN');
// Notes and headings written in either language stay recognizable.
const noteLanguages = UI_LANGUAGES.filter(language => language !== 'auto').map(createI18n);
export function validVocabulary(rows, { maxRows = 1000 } = {}) {
  const string = (value, limit) => typeof value === 'string' && value.length <= limit;
  const strings = (values, limit) => Array.isArray(values) && values.length <= 5000 && values.every(value => string(value, limit));
  const contextValid = context => context == null || (typeof context === 'object' && !Array.isArray(context)
    && ['title', 'sentence', 'sourceURL', 'itemKey'].every(key => context[key] == null || string(context[key], key === 'sentence' ? 2000 : 4096))
    && ['itemID', 'libraryID', 'parentID', 'pageIndex'].every(key => context[key] == null || (Number.isSafeInteger(context[key]) && context[key] >= (key === 'pageIndex' ? 0 : 1))));
  return Array.isArray(rows) && rows.length <= maxRows && rows.every(row => row && typeof row === 'object'
    && string(row.id, 4096) && string(row.word, 256) && string(row.definition, 4000)
    && strings(row.headwords, 256) && strings(row.dictionaries, 2048) && contextValid(row.context)
    && (row.createdAt == null || string(row.createdAt, 64)));
}
export function plainDefinition(html, limit = 4000) {
  const stack = [...parseFragment(String(html).slice(0, 4_000_000)).childNodes].reverse(); let text = '';
  while (stack.length && text.length < limit) {
    const node = stack.pop(); if (['script', 'style', 'template'].includes(node.tagName)) continue;
    if (node.nodeName === '#text') text += node.value + ' ';
    else for (let i = (node.childNodes?.length || 0) - 1; i >= 0; i--) stack.push(node.childNodes[i]);
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, limit);
}
const normalizeVocabularyText = text => text.normalize('NFC').toLowerCase();
const vocabularyID = (word, context) => JSON.stringify([
  context.libraryID || null, context.itemKey || '', context.pageIndex ?? -1, normalizeVocabularyText(word),
]);
const vocabularyTitle = row => typeof row.context?.title === 'string' ? row.context.title.trim() : '';
const cloneRow = row => JSON.parse(JSON.stringify(row));

export function filterVocabularyRows(rows, { search = '', title = '' } = {}) {
  const needle = search.trim().toLowerCase();
  const paper = title.trim();
  if (!needle && !paper) return rows;
  const includesNeedle = value => typeof value === 'string' && value.toLowerCase().includes(needle);
  return rows.filter(row => (!paper || vocabularyTitle(row) === paper) && (!needle
    || includesNeedle(row.word)
    || (Array.isArray(row.headwords) && row.headwords.some(includesNeedle))
    || includesNeedle(row.definition)
    || includesNeedle(row.context?.title)
    || includesNeedle(row.context?.sentence)));
}

export class VocabularyStore {
  constructor({ read, write, limit = 1000 }) {
    this.read = read; this.write = write; this.limit = limit;
    this._revision = 0;
  }

  get revision() {
    this._getRows();
    return this._revision;
  }

  _getRows() {
    const text = this.read() || '[]';
    if (text !== this._preferenceText) {
      const rows = JSON.parse(text);
      if (!validVocabulary(rows)) throw new Error('生词记录格式损坏，请先备份设置。');
      this._preferenceText = text;
      this._replaceRows(rows);
    }
    return this._rows;
  }

  _replaceRows(rows) {
    this._rows = rows;
    this._revision++;
    this._titles = undefined;
  }

  query({ search = '', title = '', offset = 0, limit = 20 } = {}) {
    const rows = this._getRows();
    this._titles ??= Object.freeze([...new Set(rows.map(vocabularyTitle).filter(Boolean))]);
    const filtered = filterVocabularyRows(rows, { search, title });
    const pageSize = Number.isSafeInteger(limit) && limit > 0 ? limit : 20;
    const page = Number.isFinite(offset) ? Math.floor(offset / pageSize) : 0;
    const lastPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
    const start = Math.max(0, Math.min(page, lastPage)) * pageSize;
    return {
      revision: this._revision, total: rows.length, filteredTotal: filtered.length,
      offset: start, limit: pageSize, rows: filtered.slice(start, start + pageSize).map(cloneRow), titles: this._titles,
    };
  }

  list() {
    this._getRows();
    return JSON.parse(this._preferenceText);
  }

  save(rows) { return this._saveRows(rows); }

  _saveRows(rows, { owned = false } = {}) {
    if (!validVocabulary(rows)) throw new Error('生词记录无效。');
    const text = JSON.stringify(rows); if (text.length > 2_000_000) throw new Error('生词记录超过存储限额，请先导出或删除部分记录。');
    const saved = owned ? rows : JSON.parse(text);
    this.write(text);
    this._preferenceText = text;
    this._replaceRows(saved);
  }

  add({ word, results, context = {} }) {
    if (!word || word.length > 256 || !results?.length) throw new Error('请先查询并获得释义，再收藏。');
    const id = vocabularyID(word, context);
    const rows = this._getRows(), old = rows.find(row => row.id === id);
    const row = { id, word, headwords: [...new Set(results.map(result => result.headword))],
      dictionaries: [...new Set(results.map(result => result.dictionaryName))],
      definition: results.slice(0, 3).map(result => `${result.dictionaryName} · ${result.headword}: ${plainDefinition(result.html, 1200)}`).join('\n').slice(0, 4000),
      context: JSON.parse(JSON.stringify(context)), createdAt: old?.createdAt || new Date().toISOString() };
    if (!old && rows.length >= this.limit) throw new Error(`生词记录已达 ${Math.max(1000, this.limit)} 条，请先导出或删除部分记录。`);
    this._saveRows([row, ...rows.filter(record => record.id !== id)], { owned: true });
    return cloneRow(row);
  }

  remove(id) { return this._saveRows(this._getRows().filter(row => row.id !== id), { owned: true }); }

  importRows(rows) {
    return this.save(mergeVocabularyRows(rows, this._getRows()));
  }
}
export function mergeVocabularyRows(preferred, other) {
  const merged = new Map();
  for (const rows of [preferred, other]) for (const row of rows) {
    const current = merged.get(row.id);
    if (!current) { merged.set(row.id, row); continue; }
    const date = Date.parse(row.createdAt), currentDate = Date.parse(current.createdAt);
    const earlier = Number.isFinite(date) && (!Number.isFinite(currentDate) || date < currentDate);
    merged.set(row.id, { ...row, ...current, ...(earlier ? { createdAt: row.createdAt } : {}) });
  }
  return [...merged.values()];
}
const spreadsheetCell = value => {
  let text = String(value ?? ''); if (/^[\s]*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
};
// This text identifies an Anki card, so it does not follow the interface
// language: a later import must still match the cards exported before.
function ankiContextWord(row) {
  const { word, context } = row;
  if (!context) return word;
  const source = pdfSource(context.sourceURL);
  const pageIndex = context.pageIndex ?? source?.pageIndex;
  const itemKey = context.itemKey || source?.itemKey;
  const library = context.libraryID ?? source?.route;
  const scope = library == null ? '' : library + '/';
  // Quote string metadata to distinguish a title containing separators from a title with a page.
  let location = '';
  if (itemKey) location = `附件 ${scope}${JSON.stringify(itemKey)}`;
  else if (context.itemID != null) location = `附件 ${scope}#${context.itemID}`;
  else if (context.sourceURL) location = `来源 ${JSON.stringify(context.sourceURL)}`;
  else if (context.parentID != null) location = `文献 ${scope}#${context.parentID}`;
  const title = vocabularyTitle(row);
  const details = [title && JSON.stringify(title), pageIndex == null ? '' : `第 ${pageIndex + 1} 页`, location].filter(Boolean);
  return details.length ? `${word} [${details.join(' · ')}]` : word;
}

export function exportVocabulary(rows, format = 'csv', options = {}) {
  const contextKey = format === 'anki' && options.uniqueContextKey === true;
  const cells = row => [contextKey ? ankiContextWord(row) : row.word, row.headwords.join(' / '), row.definition, row.context?.sentence || '', row.context?.title || '', row.context?.pageIndex == null ? '' : row.context.pageIndex + 1, row.context?.sourceURL || '', row.dictionaries.join(' / ')];
  if (format === 'anki') return rows.map(row => cells(row).map(value => String(value).replace(/[\t\r\n]/g, ' ')).join('\t')).join('\n') + '\n';
  const { t } = options.i18n || defaultI18n;
  const header = ['word', 'headwords', 'definition', 'context', 'publication', 'page', 'link', 'dictionaries'].map(name => t('vocabulary-column-' + name));
  return '\ufeff' + [header, ...rows.map(cells)].map(row => row.map(spreadsheetCell).join(',')).join('\r\n') + '\r\n';
}
export const escapeHTML = value => String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const notePage = (context, { t }) => context?.pageIndex === null ? '' : ' · ' + t('vocabulary-note-page', { page: (context?.pageIndex ?? 0) + 1 });
const pdfSourcePrefix = 'zotero://open-pdf/';
export function vocabularyNote(row, { i18n = defaultI18n } = {}) {
  const url = row.context?.sourceURL || '';
  return `<h2>${escapeHTML(row.word)}</h2><p>${escapeHTML(row.headwords.join(' / '))}</p><p>${escapeHTML(row.definition).replace(/\n/g, '<br>')}</p><blockquote>${escapeHTML(row.context?.sentence)}</blockquote><p>${escapeHTML(row.context?.title)}${notePage(row.context, i18n)}</p>`
    + (url.startsWith(pdfSourcePrefix) ? `<p><a href="${escapeHTML(url)}">${escapeHTML(i18n.t('vocabulary-note-link'))}</a></p>` : '');
}
const noteTitles = noteLanguages.map(({ t }) => t('vocabulary-note-title'));
const noteLabels = ({ t }) => ['definition', 'headwords', 'context', 'publication'].map(name => t('vocabulary-note-' + name));
const knownLabels = noteLanguages.map(noteLabels);
const isEntryText = text => knownLabels.some(([definition, ...others]) => text.startsWith(definition) && others.every(label => text.includes(label)));
const entryIDAttribute = 'data-lexibridge-entry-id';
const visibleNodes = node => (node.childNodes || []).filter(child => child.tagName || (child.nodeName === '#text' && child.value.trim()));

function findVocabularyNote(tree) {
  const stack = visibleNodes(tree).reverse();
  let headingSeen = false, titleContainer;
  while (stack.length) {
    const node = stack.pop();
    if (node.attrs?.some(attr => attr.name === 'data-lexibridge-vocab-note' && attr.value === '1')) return node;
    if (!headingSeen && /^h[1-6]$/.test(node.tagName || '')) {
      headingSeen = true;
      if (node.tagName === 'h1' && noteTitles.includes(plainNodeText(node).trim())) titleContainer = node.parentNode;
    }
    for (const child of visibleNodes(node).reverse()) stack.push(child);
  }
  return titleContainer;
}

function plainNodeText(node) {
  const stack = [node], parts = [];
  while (stack.length) {
    const next = stack.pop();
    if (next.nodeName === '#text') parts.push(next.value);
    const children = next.childNodes || [];
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return parts.join('');
}

function findEntryBody(children, start) {
  for (let i = start; i < children.length; i++) {
    const block = children[i];
    if (block.tagName === 'h1' || block.tagName === 'h2') break;
    if (block.tagName !== 'blockquote') continue;
    for (const paragraph of visibleNodes(block)) {
      if (paragraph.tagName !== 'p' || !paragraph.sourceCodeLocation) continue;
      if (isEntryText(plainNodeText(paragraph))) return { block, paragraph };
    }
  }
}

function findPDFLink(paragraph) {
  // The generated paragraph contains the source link. Handwritten paragraphs can cite other attachments.
  const stack = [...(paragraph?.childNodes || [])];
  while (stack.length) {
    const node = stack.pop();
    if (node.tagName === 'a') {
      const href = node.attrs.find(attr => attr.name === 'href')?.value;
      if (href?.startsWith(pdfSourcePrefix)) return href;
    }
    for (const child of node.childNodes || []) stack.push(child);
  }
}

function pdfSource(href) {
  if (!href?.startsWith(pdfSourcePrefix)) return;
  try {
    const { pathname, searchParams } = new URL(href);
    const path = /^\/(library|groups\/\d+)\/items\/([^/]+)$/.exec(pathname);
    if (!path) return;
    const page = Number(searchParams.get('page'));
    return { route: path[1], itemKey: decodeURIComponent(path[2]),
      pageIndex: Number.isSafeInteger(page) && page > 0 ? page - 1 : undefined };
  } catch {
    return undefined;
  }
}

function entryIDMatchesAttachment(id, libraryID, itemKey) {
  try {
    const [storedLibrary, storedKey] = JSON.parse(id);
    return storedLibrary === (libraryID || null) && storedKey === itemKey;
  } catch {
    return false;
  }
}

function matchingEntries(container, headings, entryID, context) {
  const target = pdfSource(context.sourceURL);
  const itemKey = context.itemKey || target?.itemKey;
  const { libraryID, pageIndex = 0 } = context;
  const headingKeys = headings.map(normalizeVocabularyText);
  const children = visibleNodes(container), matches = [], legacy = [];
  let ambiguousLegacy = false;
  for (let i = 0; i < children.length; i++) {
    const node = children[i], location = node.sourceCodeLocation;
    if (node.tagName !== 'h2' || !location) continue;
    const id = node.attrs.find(attr => attr.name === entryIDAttribute)?.value;
    const sameHeading = headingKeys.includes(normalizeVocabularyText(plainNodeText(node).trim()));
    const body = findEntryBody(children, i + 1);
    if (id) {
      if (id === entryID) matches.push({ location, body });
      else if (sameHeading || (itemKey && !entryIDMatchesAttachment(id, libraryID, itemKey))) ambiguousLegacy = true;
      continue;
    }

    const href = findPDFLink(body?.paragraph);
    if (!href) {
      if (sameHeading) legacy.push({ location, body });
      continue;
    }
    const source = pdfSource(href);
    const sameAttachment = source && source.itemKey === itemKey && (!target || target.route === source.route);
    if (sameHeading && sameAttachment && source.pageIndex === pageIndex) {
      matches.push({ location, body, route: source.route });
    } else if (sameHeading || (itemKey && !sameAttachment)) {
      ambiguousLegacy = true;
    }
  }
  // With no incoming PDF route, distinct routes leave only marked matches certain.
  if (!target && new Set(matches.map(entry => entry.route)).size > 1) return matches.filter(entry => !entry.route);
  if (matches.length) return matches;
  return !ambiguousLegacy && legacy.length === 1 ? legacy : [];
}

export function mergeVocabularyNoteHTML(existingHTML, row, { i18n = defaultI18n } = {}) {
  const html = existingHTML || '';
  const context = row.context || {};
  const entryID = row.id || (context.itemKey ? vocabularyID(row.word, context) : '');
  const headingIn = language => row.word.trim() + notePage(context, language);
  const marker = entryID ? ` ${entryIDAttribute}="${escapeHTML(entryID)}"` : '';
  const heading = `<h2${marker}>${escapeHTML(headingIn(i18n))}</h2>`;
  const url = context.sourceURL || '';
  const link = url.startsWith(pdfSourcePrefix) ? `<br><a href="${escapeHTML(url)}">${escapeHTML(i18n.t('vocabulary-note-link'))}</a>` : '';
  const labels = noteLabels(i18n);
  const line = (index, html) => labels[index] + (labels[index].endsWith('：') ? '' : ' ') + html;
  const paragraph = `<p>${line(0, escapeHTML(row.definition).replace(/\n/g, '<br>'))}<br>${line(1, escapeHTML(row.headwords.join(' / ')))}<br>${line(2, escapeHTML(context.sentence))}<br>${line(3, escapeHTML(context.title))}${link}</p>`;
  const entryBody = `<blockquote>${paragraph}</blockquote>`;
  const tree = parseFragment(html, { sourceCodeLocationInfo: true });
  const container = findVocabularyNote(tree);
  if (!container) return html + `<div data-lexibridge-vocab-note="1"><h1>${escapeHTML(i18n.t('vocabulary-note-title'))}</h1>${heading}${entryBody}</div>`;
  const changes = [];
  for (const { location, body } of matchingEntries(container, noteLanguages.map(headingIn), entryID, context)) {
    const first = changes.length === 0;
    changes.push({ location, value: first ? heading + (body ? '' : entryBody) : '' });
    if (body) {
      // Preserve additional paragraphs written by the user inside the entry.
      const removeBlock = !first && body.block.childNodes.length === 1 && body.block.sourceCodeLocation;
      changes.push({ location: removeBlock || body.paragraph.sourceCodeLocation, value: first ? paragraph : '' });
    }
  }
  if (!changes.length) {
    const end = container.sourceCodeLocation?.endTag?.startOffset ?? html.length;
    return html.slice(0, end) + heading + entryBody + html.slice(end);
  }
  let index = 0, updated = '';
  for (const { location, value } of changes) {
    updated += html.slice(index, location.startOffset) + value;
    index = location.endOffset;
  }
  return updated + html.slice(index);
}

const pendingNoteSaves = new WeakMap();
export async function saveVocabularyNote(Zotero, row, { merge = true, i18n = defaultI18n } = {}) {
  const attachment = row.context?.itemID && Zotero.Items.get(row.context.itemID);
  if (!attachment || attachment.key !== row.context.itemKey || attachment.libraryID !== row.context.libraryID) throw new Error('找不到对应文献，请重新从阅读器查询。');
  const library = Zotero.Libraries.get(attachment.libraryID);
  if (!library?.editable || attachment.isEditable?.() === false) throw new Error('此文献库只读，不能写入笔记。');
  const parentID = attachment.parentItemID;
  const create = () => {
    const note = new Zotero.Item('note'); note.libraryID = attachment.libraryID;
    if (parentID) note.parentID = parentID;
    note.setNote(merge ? mergeVocabularyNoteHTML('', row, { i18n }) : vocabularyNote(row, { i18n }));
    return note.saveTx();
  };
  const parent = merge && parentID ? Zotero.Items.get(parentID) : undefined;
  if (typeof parent?.getNotes !== 'function') return create();

  let pending = pendingNoteSaves.get(Zotero);
  if (!pending) { pending = new Map(); pendingNoteSaves.set(Zotero, pending); }
  const update = async () => {
    const notes = await parent.getNotes();
    for (const id of Array.isArray(notes) ? notes : []) {
      const note = Zotero.Items.get(id);
      if (!note || note.deleted || typeof note.getNote !== 'function' || typeof note.setNote !== 'function'
          || typeof note.saveTx !== 'function' || note.isEditable?.() === false) continue;
      const html = note.getNote() || '';
      if (!findVocabularyNote(parseFragment(html))) continue;
      note.setNote(mergeVocabularyNoteHTML(html, row, { i18n }));
      return note.saveTx();
    }
    return create();
  };
  const save = (pending.get(parentID) || Promise.resolve()).then(update, update);
  pending.set(parentID, save);
  try { return await save; }
  finally { if (pending.get(parentID) === save) pending.delete(parentID); }
}

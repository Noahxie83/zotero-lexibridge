/* SPDX-License-Identifier: GPL-3.0-or-later */
import assert from 'node:assert/strict';
import test from 'node:test';
import { api, makeDictionary } from './fixtures.mjs';
import { validateSettings } from '../src/settings-backup.js';
import * as selection from '../src/selection-menu.js';
import * as vocabulary from '../src/vocabulary.js';
import { FileVocabularyStore } from '../src/vocabulary-file-store.js';

const backup = settings => ({ format: 'local-dictionary-settings', version: 1, settings });
const row = (word, pageIndex = 0, definition = '释义：' + word,
  { itemID = 10, itemKey = 'PDF', libraryID = 1, route = 'library' } = {}) => ({
  id: JSON.stringify([libraryID, itemKey, pageIndex ?? -1, word.normalize('NFC').toLowerCase()]),
  word, headwords: [word], dictionaries: ['Dict'], definition,
  context: { itemID, libraryID, itemKey, pageIndex, title: 'Paper', sentence: 'Usage example',
    sourceURL: pageIndex === null ? '' : `zotero://open-pdf/${route}/items/${itemKey}?page=${pageIndex + 1}` },
  createdAt: '2026-01-01T00:00:00.000Z',
});
const sibling = { itemID: 11, itemKey: 'PDFB' };
const stripEditorAttributes = html => html.replace(/ data-[\w-]+="[^"]*"/g, '');
const mergedEntry = html => html.slice(html.indexOf('<h2'), html.lastIndexOf('</div>'));
const lookup = (word, context = {}) => ({
  word, context, results: [{ headword: word, dictionaryName: 'Dict', html: '<p>definition</p>' }],
});

test('A plain optional annotation comment is present before the complete payload is cloned', async () => {
  const readerWindow = {};
  const cloned = [];
  const args = {
    readerWindow, type: 'highlight', color: '#ffd400',
    annotation: { sortIndex: '00000|000000|00000', position: { pageIndex: 0, rects: [[0, 1, 2, 3]] } },
    Cu: { cloneInto(data, scope) {
      assert.equal(scope, readerWindow);
      cloned.push(structuredClone(data));
      return { ...data, cloned: true };
    } },
    view: { _onAddAnnotation(data, select) {
      assert.equal(select, false);
      assert.equal(data.cloned, true);
      return data;
    } },
  };
  await selection.saveSelectionAnnotation(args);
  assert.equal(Object.hasOwn(cloned[0], 'comment'), false);
  await selection.saveSelectionAnnotation({ ...args, comment: '<b>Definition</b>\0  &amp;\n example <script>hidden</script>' });
  assert.equal(cloned[1].comment, 'Definition & example');
  await selection.saveSelectionAnnotation({ ...args, comment: 'x'.repeat(2050) });
  assert.equal(cloned[2].comment.length, 2000);
  assert.equal(Object.hasOwn(args.annotation, 'comment'), false);
  await assert.rejects(selection.saveSelectionAnnotation({ ...args, readOnly: true, comment: 'read-only' }), /只读/);
  assert.equal(cloned.length, 3);
});

test('Annotation comments prefer ready local definitions and use an online translation as a fallback', () => {
  const online = { kind: 'online', status: 'ready', source: { name: 'Google' }, results: [{ text: '<b>在线</b>\0 译文 &lt;i&gt;' }] };
  const local = { kind: 'local', status: 'ready', results: [
    { headword: 'study', html: '<script>hidden</script>' },
    { headword: '<em>research</em>', html: '<p>careful <strong>study</strong></p>' },
  ] };
  const snapshots = new Map([['online', online], ['local', local]]);
  const { annotationCommentFromPopup } = selection;
  assert.equal(annotationCommentFromPopup({ text: 'research' }, snapshots), 'research：careful study');
  local.status = 'loading';
  assert.equal(annotationCommentFromPopup({ text: 'research' }, snapshots), 'Google：在线 译文');
  online.results = [{ text: '字'.repeat(700) }];
  assert.equal(annotationCommentFromPopup({}, snapshots).length, 600);
  online.status = 'empty';
  assert.equal(annotationCommentFromPopup({}, snapshots), '');
});

test('Backup v1 round-trips optional annotation and note preferences', () => {
  const settings = { annotationIncludeComment: true, noteMergeMode: 'separate' };
  assert.deepEqual({ ...validateSettings(backup(settings)) }, settings);
  assert.deepEqual({ ...validateSettings(backup({})) }, {});
  assert.throws(() => validateSettings(backup({ annotationIncludeComment: 'true' })), /类型/);
  assert.throws(() => validateSettings(backup({ noteMergeMode: 'unknown' })), /未知/);
});

test('Merged HTML updates a normalized word on the same page in place and escapes entry fields', () => {
  const { mergeVocabularyNoteHTML } = vocabulary;
  let html = mergeVocabularyNoteHTML('', row('Élan', 2, 'old definition'));
  assert.match(html, /^<div data-lexibridge-vocab-note="1"><h1>词译桥生词本<\/h1>/);
  html = mergeVocabularyNoteHTML(html, row('second', 2));
  html = mergeVocabularyNoteHTML(html, row('Élan', 3, 'other page'));
  const manual = '<p class="manual">A &amp; B</p>';
  html = stripEditorAttributes(html).replace('<h2>second', manual + '<h2>second');
  html = '<div data-schema-version="9">' + html + '</div>';
  const dangerous = row('E\u0301LAN', 2, '<script>alert(1)</script> & "text"');
  dangerous.context.title = '<em>title</em>';
  dangerous.context.sentence = 'An <example>';
  dangerous.context.sourceURL = 'javascript:alert(1)';
  const updated = mergeVocabularyNoteHTML(html, dangerous);
  assert.equal(updated.match(/<h2\b/g).length, 3);
  assert.equal(updated.match(/<h1>词译桥生词本<\/h1>/g).length, 1);
  assert.doesNotMatch(updated, /old definition|<script>|javascript:/);
  assert.match(updated, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;text&quot;/);
  assert.match(updated, /An &lt;example&gt;/);
  assert.match(updated, /&lt;em&gt;title&lt;\/em&gt;/);
  assert.ok(updated.indexOf('alert(1)') < updated.indexOf(manual));
  assert.ok(updated.indexOf(manual) < updated.indexOf('>second · 第 3 页</h2>'));
  assert.match(updated, /other page/);
  assert.match(updated, /href="zotero:\/\/open-pdf\/library\/items\/PDF\?page=4"/);
});

test('Deduplication preserves handwritten paragraphs around and inside established entries', () => {
  const { mergeVocabularyNoteHTML } = vocabulary;
  const first = '<p class="manual">before definition</p>';
  const inside = '<p class="manual">inside the quote</p>';
  const after = '<p class="manual">after duplicate</p>';
  const generated = mergeVocabularyNoteHTML('', row('research', 0, 'stale text'));
  const entry = mergedEntry(generated);
  const html = generated.replace(entry, entry.replace('<blockquote>', first + '<blockquote>').replace('</blockquote>', inside + '</blockquote>') + entry + after);
  const updated = mergeVocabularyNoteHTML(html, row('research', 0, 'new text'));
  assert.equal(updated.match(/<h2\b/g).length, 1);
  assert.equal(updated.match(/new text/g).length, 1);
  assert.doesNotMatch(updated, /stale text/);
  assert.ok(updated.indexOf(first) < updated.indexOf('new text'));
  assert.ok(updated.includes(inside));
  assert.ok(updated.includes(after));
});

test('Saving the same attachment updates the entry in place and preserves handwritten paragraphs', () => {
  const { mergeVocabularyNoteHTML } = vocabulary;
  const record = row('research', 2, 'Old definition');
  const before = '<p><em>My introduction</em></p>';
  const after = '<p>My follow-up with <strong>formatting</strong></p>';
  const original = mergeVocabularyNoteHTML('', record)
    .replace('research · 第 3 页</h2>', 'My heading</h2>')
    .replace('<blockquote>', '<blockquote>' + before)
    .replace('</blockquote>', after + '</blockquote>');
  const updated = mergeVocabularyNoteHTML(original, { ...record, definition: 'New definition' });
  assert.equal(updated.match(/<h2\b/g).length, 1);
  assert.doesNotMatch(updated, /Old definition/);
  assert.ok(updated.includes(`<blockquote>${before}<p>释义：New definition`));
  assert.ok(updated.includes(`${after}</blockquote>`));
});

test('PDF links identify each attachment after Zotero strips entry attributes', () => {
  const { mergeVocabularyNoteHTML } = vocabulary;
  const group = { libraryID: 3, route: 'groups/123' };
  const a = row('Élan', 2, 'First attachment old definition', group);
  const b = row('Élan', 2, 'Second attachment old definition', { ...group, ...sibling });
  const original = mergeVocabularyNoteHTML(mergeVocabularyNoteHTML('', a), b);
  const edited = stripEditorAttributes(original).replaceAll('?page=3"', '?with=0&amp;page=3"');
  const updatedA = mergeVocabularyNoteHTML(edited, { ...a, word: 'E\u0301LAN', definition: 'First attachment new definition' });
  assert.match(updatedA, /First attachment new definition/);
  assert.match(updatedA, /Second attachment old definition/);
  assert.doesNotMatch(updatedA, /First attachment old definition/);
  const updatedBoth = mergeVocabularyNoteHTML(stripEditorAttributes(updatedA), { ...b, definition: 'Second attachment new definition' });
  assert.equal(updatedBoth.match(/<h2\b/g).length, 2);
  assert.match(updatedBoth, /First attachment new definition[^]*?href="zotero:\/\/open-pdf\/groups\/123\/items\/PDF\?page=3"/);
  assert.match(updatedBoth, /Second attachment new definition[^]*?href="zotero:\/\/open-pdf\/groups\/123\/items\/PDFB\?page=3"/);
  assert.doesNotMatch(updatedBoth, /old definition/);
});

const legacyNoteTitle = '<h1>词译桥生词本</h1>';
const legacyEntryTitle = '<h2>research · 第 3 页</h2>';
const legacyEntryBody = '<blockquote><p>释义：Legacy definition<br>命中词：research<br>上下文：Usage example<br>文献：Paper</p></blockquote>';

test('A single unmarked legacy entry or heading gains a stable identity in place', () => {
  const { mergeVocabularyNoteHTML } = vocabulary;
  const record = row('research', 2, 'Upgraded definition');
  for (const body of ['', legacyEntryBody]) {
    const updated = mergeVocabularyNoteHTML(legacyNoteTitle + legacyEntryTitle + body, record);
    assert.equal(updated.match(/<h2\b/g).length, 1);
    assert.match(updated, /data-lexibridge-entry-id="\[1,&quot;PDF&quot;,2,&quot;research&quot;\]"/);
    assert.match(updated, /Upgraded definition/);
    assert.doesNotMatch(updated, /Legacy definition/);
  }
});

test('A legacy entry stays intact when a different attachment is already in the note', () => {
  const { mergeVocabularyNoteHTML } = vocabulary;
  const record = row('research', 2, 'New attachment definition');
  for (const word of ['research', 'network']) {
    const other = row(word, 2, 'Other attachment definition', sibling);
    const otherEntry = stripEditorAttributes(mergedEntry(mergeVocabularyNoteHTML('', other)));
    const html = legacyNoteTitle + legacyEntryTitle + legacyEntryBody + otherEntry;
    const updated = mergeVocabularyNoteHTML(html, record);
    assert.ok(updated.startsWith(html));
    assert.equal(updated.match(/<h2\b/g).length, 3);
    assert.match(updated, /New attachment definition/);
  }
});

test('Pageless EPUB and Snapshot entries each keep their identity alongside PDF page one', () => {
  const { mergeVocabularyNoteHTML } = vocabulary;
  const pdf = row('research', 0, 'PDF definition');
  const epub = row('research', null, 'EPUB definition', { itemID: 11, itemKey: 'EPUB' });
  const snapshot = row('research', null, 'Snapshot definition', { itemID: 12, itemKey: 'SNAPSHOT' });
  const initial = [pdf, epub, snapshot].reduce(mergeVocabularyNoteHTML, '');
  const updated = mergeVocabularyNoteHTML(initial, { ...epub, definition: 'Updated ebook definition' });
  assert.equal(updated.match(/<h2\b/g).length, 3);
  assert.equal(updated.match(/第 1 页<\/h2>/g).length, 1);
  assert.match(updated, /PDF definition/);
  assert.match(updated, /Snapshot definition/);
  assert.match(updated, /Updated ebook definition/);
  assert.doesNotMatch(updated, /EPUB definition/);
});

function noteHost({ parentID = 20, getNotes = true } = {}) {
  const notes = [];
  const library = { editable: true };
  const attachment = { key: 'PDF', libraryID: 1, parentItemID: parentID, isEditable: () => true };
  const otherAttachment = { ...attachment, key: sibling.itemKey };
  const parent = getNotes ? { getNotes: () => notes.filter(note => note.parentID === parentID).map(note => note.id) } : {};
  let id = 30;
  const Zotero = {
    Items: { get(key) {
      if (key === 10) return attachment;
      if (key === sibling.itemID) return otherAttachment;
      return key === 20 ? parent : notes.find(note => key === note.id);
    } },
    Libraries: { get: () => library },
    Item: class {
      constructor(type) { assert.equal(type, 'note'); this.id = id++; }
      getNote() { return this.html; }
      setNote(html) { this.html = html; }
      async saveTx() {
        await Promise.resolve();
        if (!notes.includes(this)) notes.push(this);
        return this.id;
      }
    },
  };
  return { Zotero, notes, attachment, library };
}

test('Concurrent child note saves share a single note, replace duplicate entries, and keep unrelated notes', async () => {
  const { Zotero, notes } = noteHost();
  for (const heading of ['<h1>Unrelated</h1><h1>词译桥生词本</h1>', '<div data-lexibridge-vocab-note="1">Deleted</div>']) {
    const note = new Zotero.Item('note');
    note.parentID = 20;
    note.deleted = heading.includes('Deleted');
    note.setNote(heading);
    await note.saveTx();
  }
  const first = row('research', 0, 'before');
  const [one, two] = await Promise.all([
    vocabulary.saveVocabularyNote(Zotero, first),
    vocabulary.saveVocabularyNote(Zotero, row('network')),
  ]);
  assert.equal(one, two);
  assert.equal(notes.length, 3);
  assert.equal(notes[2].parentID, 20);
  await vocabulary.saveVocabularyNote(Zotero, { ...first, definition: 'after' });
  assert.equal(notes[2].html.match(/<h2\b/g).length, 2);
  assert.match(notes[2].html, /after[\s\S]*network/);
  assert.doesNotMatch(notes[2].html, /before/);
  await vocabulary.saveVocabularyNote(Zotero, first, { merge: false });
  await vocabulary.saveVocabularyNote(Zotero, first, { merge: false });
  assert.equal(notes.length, 5);
  assert.match(notes[3].html, /^<h2>research<\/h2>/);
});

test('Concurrent child note saves keep the same word and page from both attachments', async () => {
  const { Zotero, notes } = noteHost();
  const [one, two] = await Promise.all([
    vocabulary.saveVocabularyNote(Zotero, row('research', 2, 'First attachment definition')),
    vocabulary.saveVocabularyNote(Zotero, row('research', 2, 'Second attachment definition', sibling)),
  ]);
  assert.equal(one, two);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].parentID, 20);
  assert.equal(notes[0].html.match(/>research · 第 3 页<\/h2>/g).length, 2);
  assert.match(notes[0].html, /First attachment definition[^]*?href="zotero:\/\/open-pdf\/library\/items\/PDF\?page=3"/);
  assert.match(notes[0].html, /Second attachment definition[^]*?href="zotero:\/\/open-pdf\/library\/items\/PDFB\?page=3"/);
});

test('Vocabulary notes preserve read-only and identity checks and fall back when a parent cannot be queried', async () => {
  for (const options of [{ parentID: null }, { getNotes: false }]) {
    const { Zotero, notes, library, attachment } = noteHost(options);
    library.editable = false;
    await assert.rejects(vocabulary.saveVocabularyNote(Zotero, row('research')), /只读/);
    library.editable = true;
    attachment.isEditable = () => false;
    await assert.rejects(vocabulary.saveVocabularyNote(Zotero, row('research')), /只读/);
    attachment.isEditable = () => true;
    await assert.rejects(vocabulary.saveVocabularyNote(Zotero, { ...row('research'), context: { ...row('research').context, itemKey: 'OTHER' } }), /找不到/);
    assert.equal(notes.length, 0);
    await vocabulary.saveVocabularyNote(Zotero, row('research'));
    assert.equal(notes[0].parentID, options.parentID === null ? undefined : 20);
    assert.match(notes[0].html, /data-lexibridge-vocab-note="1"/);
  }
});

const dataDir = '/data', dir = dataDir + '/lexibridge', file = dir + '/vocabulary.json';
const pref = 'localMDXClick.';
const notFound = () => Object.assign(new Error('missing'), { name: 'NotFoundError' });
function fileHost(data = {}, legacy = '[]') {
  const files = new Map(Object.entries(data)), writes = [], dirs = [];
  const prefs = new Map([[pref + 'vocabulary', legacy]]);
  const exists = async path => files.has(path);
  const IOUtils = {
    exists,
    readUTF8: async path => { if (!files.has(path)) throw notFound(); return files.get(path); },
    makeDirectory: async (path, options) => { dirs.push([path, options]); },
    writeUTF8: async (path, content, options) => { writes.push([path, options]); files.set(path, content); },
    stat: async path => {
      if (await exists(path)) return { type: 'regular', size: Buffer.byteLength(files.get(path)) };
      throw notFound();
    },
  };
  const PathUtils = { join: (...parts) => parts.join('/') };
  const makeStore = overrides => new FileVocabularyStore({ dataDir, IOUtils, PathUtils,
    legacyRead: () => prefs.get(pref + 'vocabulary'), legacyClear: () => prefs.set(pref + 'vocabulary', '[]'), ...overrides,
  });
  return { files, writes, dirs, prefs, IOUtils, PathUtils, makeStore };
}

test('Both stores query by the settings filters, clamp pages, and isolate returned records', async () => {
  const paper = (word, fields = {}) => {
    const record = row(word);
    return { ...record, ...fields, context: { ...record.context, title: ' Paper A ', ...fields.context } };
  };
  const records = [
    paper('needle'), paper('alias', { headwords: ['NEEDLE'] }), paper('meaning', { definition: 'A needle' }),
    paper('example', { context: { sentence: 'Thread a NEEDLE' } }),
    paper('publication', { context: { title: 'Needle Study' } }),
    paper('unrelated', { context: { title: '  ' } }),
  ];
  let preference = JSON.stringify(records);
  const fallback = new vocabulary.VocabularyStore({ read: () => preference, write: value => { preference = value; } });
  const fileStore = fileHost({ [file]: preference }).makeStore();
  assert.equal(fileStore.revision, 0);
  await fileStore.init();

  for (const store of [fileStore, fallback]) {
    const revision = store.revision;
    assert.equal(revision, 1);
    const all = store.query();
    assert.deepEqual(all, {
      revision, total: 6, filteredTotal: 6, offset: 0, limit: 20,
      rows: records, titles: ['Paper A', 'Needle Study'],
    });
    const matches = store.query({ search: ' nEeDlE ' });
    assert.deepEqual(matches.rows.map(record => record.word), ['needle', 'alias', 'meaning', 'example', 'publication']);
    const page = store.query({ search: 'NEEDLE', title: 'Paper A', offset: 100, limit: 2 });
    assert.deepEqual(page, {
      revision, total: 6, filteredTotal: 4, offset: 2, limit: 2,
      rows: records.slice(2, 4), titles: ['Paper A', 'Needle Study'],
    });
    assert.equal(store.query({ title: 'paper a', offset: 20 }).offset, 0);
    assert.equal(store.query({ title: 'paper a' }).filteredTotal, 0);
    assert.ok(Object.isFrozen(all.titles));
    assert.strictEqual(page.titles, all.titles);
    page.rows[0].headwords.push('external');
    page.rows[0].context.title = 'external';
    const listed = store.list();
    listed[2].dictionaries[0] = 'external';
    assert.deepEqual(store.query().rows, records);

    const external = paper('saved', { context: { title: 'Paper B', extra: { location: [42] } } });
    await store.save([external]);
    external.context.extra.location[0] = 99;
    const saved = store.query();
    assert.equal(saved.revision, revision + 1);
    assert.deepEqual(saved.titles, ['Paper B']);
    assert.notStrictEqual(saved.titles, all.titles);
    assert.deepEqual(saved.rows[0].context.extra.location, [42]);
    const input = { title: 'Paper C' };
    const added = store.add(lookup('added', input));
    input.title = added.context.title = 'external';
    assert.deepEqual(store.query().titles, ['Paper C', 'Paper B']);
    assert.equal(store.revision, revision + 2);
    await store.remove(added.id);
    assert.equal(store.revision, revision + 3);
    await store.importRows([paper('imported')]);
    assert.equal(store.revision, revision + 4);
    assert.deepEqual(store.query().titles, ['Paper A', 'Paper B']);
    assert.throws(() => store.save([{ id: 'invalid' }]), /无效/);
    assert.equal(store.revision, revision + 4);
  }
});

test('The preference store refreshes its query and revision after an external preference change', () => {
  let preference = '[]';
  const store = new vocabulary.VocabularyStore({ read: () => preference, write: value => { preference = value; } });
  const initial = store.query();
  preference = JSON.stringify([row('external')]);
  assert.equal(store.revision, initial.revision + 1);
  const updated = store.query({ search: 'EXTERNAL' });
  assert.equal(updated.revision, store.revision);
  assert.deepEqual(updated.titles, ['Paper']);
  assert.deepEqual(updated.rows, [row('external')]);
  assert.strictEqual(store.query().titles, updated.titles);
  preference = '{bad';
  assert.throws(() => store.query());
  assert.throws(() => store.list());
  assert.equal(preference, '{bad');
});

test('Searching 10,000 records copies only a page and file mutations avoid reparsing the whole store', async t => {
  const records = Array.from({ length: 10000 }, (_, i) => row('word-' + i, 0, 'Research definition '.repeat(6)));
  const payload = JSON.stringify(records);
  const store = fileHost({ [file]: payload }).makeStore();
  await store.init();
  const options = { search: ' WORD-1 ', offset: 80, limit: 20 };
  const parse = t.mock.method(JSON, 'parse');
  const stringify = t.mock.method(JSON, 'stringify');
  const page = store.query(options);
  assert.equal(page.filteredTotal, 1111);
  assert.deepEqual(page.rows, records.slice(169, 189));
  assert.ok(parse.mock.calls.every(call => call.arguments[0].length < 10_000), 'query must not parse the full payload');
  assert.ok(stringify.mock.calls.every(call => !Array.isArray(call.arguments[0]) || call.arguments[0].length <= 20),
    'query must not serialize the full row array');
  parse.mock.resetCalls();
  const last = records.at(-1);
  store.remove(last.id);
  store.add(lookup(last.word, last.context));
  assert.ok(parse.mock.calls.every(call => call.arguments[0].length < 10_000), 'add and remove must not parse the full payload');
  t.mock.restoreAll();
  await store.flush();

  const oldPage = () => store.list().filter(record => [
    record.word, ...record.headwords, record.definition, record.context?.title, record.context?.sentence,
  ].some(value => value?.toLowerCase().includes('word-1'))).slice(80, 100);
  const queryPage = () => store.query(options);
  const timed = run => { const start = performance.now(); run(); return performance.now() - start; };
  const median = times => times.sort((a, b) => a - b)[Math.floor(times.length / 2)];
  queryPage();
  oldPage();
  const previousTimes = [], queryTimes = [];
  for (let run = 0; run < 7; run++) {
    queryTimes.push(timed(queryPage));
    previousTimes.push(timed(oldPage));
  }
  const previous = median(previousTimes), current = median(queryTimes);
  t.diagnostic(`10,000 rows, ${Buffer.byteLength(payload)} UTF-8 bytes, median of 7: list/filter ${previous.toFixed(2)} ms, query ${current.toFixed(2)} ms`);
  assert.ok(current < previous / 2, 'paged query should take less than half the time of list/filter');
});

test('File migration atomically keeps every ID and the earliest dates, then clears the legacy preference once', async () => {
  const existing = row('research', 0, 'current file definition');
  const older = { ...existing, definition: 'legacy definition', createdAt: '2020-01-01T00:00:00.000Z' };
  const legacy = JSON.stringify([older, row('legacy-only')]);
  const host = fileHost({ [file]: JSON.stringify([existing, row('file-only')]) }, legacy);
  const { writes, dirs, prefs, files, IOUtils } = host;
  const write = IOUtils.writeUTF8;
  IOUtils.writeUTF8 = async (...args) => {
    assert.equal(prefs.get(pref + 'vocabulary'), legacy, 'the legacy copy must remain until the write completes');
    await write(...args);
  };
  const store = host.makeStore();
  await Promise.all([store.init(), store.init(), store.ready()]);
  await store.flush();
  assert.deepEqual(writes, [[file, { tmpPath: file + '.tmp' }]]);
  assert.deepEqual(dirs, [[dir, { ignoreExisting: true }]]);
  assert.equal(prefs.get(pref + 'vocabulary'), '[]');
  assert.deepEqual(store.list(), [{ ...existing, createdAt: older.createdAt }, row('file-only'), row('legacy-only')]);
  assert.deepEqual(JSON.parse(files.get(file)), store.list());
  await host.makeStore().init();
  assert.equal(writes.length, 1);
});

test('Ten file mutations coalesce to two ordered atomic writes and flush waits for the latest state', async t => {
  const kept = row('kept');
  const old = Array.from({ length: 5 }, (_, i) => row('old-' + i));
  const host = fileHost({ [file]: JSON.stringify([kept, ...old]) });
  const { files, writes, IOUtils } = host;
  const original = IOUtils.writeUTF8;
  let resume, begin;
  const started = new Promise(resolve => { begin = resolve; });
  const paused = new Promise(resolve => { resume = resolve; });
  let requests = 0;
  IOUtils.writeUTF8 = async (...args) => {
    if (++requests === 1) { begin(); await paused; }
    await original(...args);
  };
  const store = host.makeStore();
  await store.init();
  const added = [store.add(lookup('new-0'))], removals = [];
  await started;
  for (const [i, record] of old.entries()) {
    removals.push(store.remove(record.id));
    if (i < 4) added.unshift(store.add(lookup('new-' + (i + 1))));
  }
  const expected = [...added, kept];
  let flushed = false;
  const flush = store.flush().then(() => { flushed = true; });
  assert.equal(requests, 1);
  assert.equal(flushed, false);
  assert.deepEqual(store.list(), expected);
  store.list()[0].word = 'unintended mutation';
  resume();
  await Promise.all([...removals, flush]);
  t.diagnostic(`10 mutations, ${requests} actual writeUTF8 calls`);
  assert.equal(requests, 2);
  assert.ok(writes.every(([, options]) => options.tmpPath === file + '.tmp'));
  assert.deepEqual(JSON.parse(files.get(file)), expected);
});

test('Failed migration leaves the legacy pref intact, and a corrupt existing JSON file cannot be overwritten', async () => {
  const legacy = JSON.stringify([row('legacy')]);
  const host = fileHost({}, legacy);
  const write = host.IOUtils.writeUTF8;
  host.IOUtils.writeUTF8 = async () => { throw new Error('disk full'); };
  const failed = host.makeStore();
  await assert.rejects(failed.init(), /disk full/);
  assert.equal(host.prefs.get(pref + 'vocabulary'), legacy);
  assert.equal(host.files.has(file), false);
  host.IOUtils.writeUTF8 = write;
  await host.makeStore().init();
  assert.equal(host.prefs.get(pref + 'vocabulary'), '[]');

  const corrupt = '{ "not complete": ';
  host.files.set(file, corrupt);
  host.prefs.set(pref + 'vocabulary', legacy);
  const store = host.makeStore();
  await assert.rejects(store.init(), /损坏/);
  assert.throws(() => store.save([row('replacement')]), /损坏/);
  await assert.rejects(store.flush(), /损坏/);
  assert.equal(host.files.get(file), corrupt);
  assert.equal(host.prefs.get(pref + 'vocabulary'), legacy);
});

test('A failed ordinary write leaves the last committed file intact and the queue can write later changes', async () => {
  const host = fileHost({ [file]: JSON.stringify([row('saved')]) });
  const store = host.makeStore();
  await store.init();
  const write = host.IOUtils.writeUTF8;
  host.IOUtils.writeUTF8 = async () => { throw new Error('disk full'); };
  await assert.rejects(store.save([row('pending'), ...store.list()]), /disk full/);
  await assert.rejects(store.flush(), /disk full/);
  assert.deepEqual(JSON.parse(host.files.get(file)), [row('saved')]);
  host.IOUtils.writeUTF8 = write;
  store.remove(row('saved').id);
  await store.flush();
  assert.deepEqual(JSON.parse(host.files.get(file)), [row('pending')]);
});

test('A flush captures its calling revision and rejects its write error even with a newer save in the same turn', async () => {
  const host = fileHost();
  const store = host.makeStore();
  await store.init();
  const failure = new Error('permission denied');
  const write = host.IOUtils.writeUTF8;
  let attempts = 0;
  host.IOUtils.writeUTF8 = async (...args) => {
    if (++attempts === 1) throw failure;
    await write(...args);
  };
  const first = store.save([row('first')]);
  const firstFlush = store.flush();
  const latest = store.save([row('first'), row('latest')]);
  const latestFlush = store.flush();
  const outcomes = await Promise.allSettled([first, firstFlush, latest, latestFlush]);
  assert.deepEqual(outcomes.map(result => result.status), ['rejected', 'rejected', 'fulfilled', 'fulfilled']);
  assert.strictEqual(outcomes[0].reason, failure);
  assert.strictEqual(outcomes[1].reason, failure);
  assert.deepEqual(JSON.parse(host.files.get(file)), store.list());
});

test('Superseded pending saves report the winning write failure, and saving the in-memory rows retries it', async () => {
  const host = fileHost();
  const store = host.makeStore();
  await store.init();
  const failure = new Error('disk full');
  const write = host.IOUtils.writeUTF8;
  let attempts = 0;
  host.IOUtils.writeUTF8 = async (...args) => {
    if (++attempts === 2) throw failure;
    await write(...args);
  };
  const first = store.save([row('first')]);
  const replaced = store.save([row('replaced')]);
  const replacedFlush = store.flush();
  const lastRows = [row('last')];
  const latest = store.save(lastRows);
  const latestFlush = store.flush();
  const outcomes = await Promise.allSettled([first, replaced, replacedFlush, latest, latestFlush]);
  assert.equal(outcomes[0].status, 'fulfilled');
  for (const outcome of outcomes.slice(1)) {
    assert.equal(outcome.status, 'rejected');
    assert.strictEqual(outcome.reason, failure);
  }
  assert.equal(attempts, 2);
  assert.deepEqual(JSON.parse(host.files.get(file)), [row('first')]);
  assert.deepEqual(store.list(), lastRows);
  await assert.rejects(store.flush(), error => error === failure);
  await store.save(store.list());
  await store.flush();
  assert.equal(attempts, 3);
  assert.deepEqual(JSON.parse(host.files.get(file)), lastRows);
});

test('File mode and Backup v1 use 10,000 entries and count the 16 MiB limit in UTF-8 bytes', async () => {
  const host = fileHost();
  const store = host.makeStore();
  await store.init();
  const rows = Array.from({ length: 10000 }, (_, i) => row('word-' + i));
  assert.equal(vocabulary.validVocabulary(rows), false);
  assert.equal(vocabulary.validVocabulary(rows, { maxRows: 10000 }), true);
  await store.save(rows);
  assert.equal(JSON.parse(validateSettings(backup({ vocabulary: JSON.stringify(rows) })).vocabulary).length, 10000);
  const tooMany = [...rows, row('overflow')];
  assert.throws(() => store.save(tooMany), /10000|10,000/);
  assert.throws(() => validateSettings(backup({ vocabulary: JSON.stringify(tooMany) })), /10000|10,000/);
  const wide = rows.slice(0, 1500).map(record => ({ ...record, definition: '字'.repeat(4000) }));
  const large = JSON.stringify(wide);
  assert.ok(large.length < 16 * 1024 * 1024 && Buffer.byteLength(large) > 16 * 1024 * 1024);
  assert.throws(() => store.save(wide), /16 MiB/);
  assert.throws(() => validateSettings(backup({ vocabulary: large })), /16 MiB/);
  assert.deepEqual(JSON.parse(host.files.get(file)), rows);
});

test('File store supports Windows paths and a host without PathUtils or IOUtils.exists', async () => {
  const host = fileHost();
  delete host.IOUtils.exists;
  const store = host.makeStore({ dataDir: 'C:\\data\\', PathUtils: undefined });
  await store.init();
  await store.save([row('word')]);
  assert.deepEqual(host.writes, [['C:\\data\\lexibridge\\vocabulary.json', { tmpPath: 'C:\\data\\lexibridge\\vocabulary.json.tmp' }]]);
});

function appHost(host, choices) {
  const { IOUtils, PathUtils, prefs } = host;
  const Zotero = {
    DataDirectory: { dir: dataDir },
    Prefs: { get: key => prefs.get(key), set: (key, value) => prefs.set(key, value) },
    PreferencePanes: { register() {} },
    Reader: { _readers: [], registerEventListener() {}, unregisterEventListener() {} },
    logError: error => { throw error; },
  };
  const ChromeUtils = { importESModule: () => ({ FilePicker: class {
    constructor() { this.modeSave = 1; this.modeOpen = 2; this.returnOK = 0; this.returnReplace = 1; }
    init() {} appendFilter() {}
    async show() { this.file = choices.shift(); return this.file ? this.returnOK : 2; }
  } }) };
  return { IOUtils, PathUtils, Zotero, ChromeUtils, setInterval() {}, clearInterval() {} };
}

test('Default vocabulary exports preserve the exact eight-column CSV and Anki formats', () => {
  const record = row('=word', 0, 'a, "quote"\nline');
  const url = 'zotero://open-pdf/library/items/PDF?page=1';
  const csv = '\ufeff"单词","命中词","释义","上下文","文献","页码","原文链接","词典"\r\n'
    + `"'=word","'=word","a, ""quote""\nline","Usage example","Paper","1","${url}","Dict"\r\n`;
  const anki = ['=word', '=word', 'a, "quote" line', 'Usage example', 'Paper', 1, url, 'Dict'].join('\t') + '\n';
  assert.equal(vocabulary.exportVocabulary([record]), csv);
  assert.equal(vocabulary.exportVocabulary([record], 'csv', { uniqueContextKey: true }), csv);
  assert.equal(vocabulary.exportVocabulary([record], 'anki'), anki);
  assert.equal(vocabulary.exportVocabulary([record], 'anki', { uniqueContextKey: false }), anki);
});

test('Optional Anki first fields are stable across exports and distinguish papers, pages, and sibling attachments', () => {
  const context = { parentID: 20, title: 'Current\tPaper\r\nTitle' };
  const withContext = record => ({ ...record, context: { ...record.context, ...context } });
  const records = [
    withContext(row('research', 0)),
    withContext(row('research', 2)),
    withContext(row('research', 0, 'Sibling', sibling)),
    { ...row('research', 0, 'Another paper', { itemID: 12, itemKey: 'PDFC' }),
      context: { title: 'Other Paper', pageIndex: 0, parentID: 21 } },
    { ...row('research'), context: {} },
  ];
  const options = { uniqueContextKey: true };
  const fields = rows => vocabulary.exportVocabulary(rows, 'anki', options).trimEnd().split('\n').map(line => line.split('\t'));
  const exported = fields(records), first = exported.map(cells => cells[0]);
  assert.ok(exported.every(cells => cells.length === 8));
  assert.ok(first.every(word => word.startsWith('research') && !/[\t\r\n]/.test(word)));
  assert.equal(new Set(first).size, records.length);
  assert.match(first[0], /Current.*Paper.*Title/);
  assert.match(first[3], /Other Paper/);
  assert.equal(first.at(-1), 'research');
  const revised = records.map(record => ({ ...record, definition: 'A changed definition' })).reverse();
  assert.deepEqual(fields(revised).map(cells => cells[0]), first.slice().reverse());
  const legacy = records.slice(0, 3).map(record => ({
    ...record, context: { title: 'Legacy Paper', sourceURL: record.context.sourceURL },
  }));
  assert.equal(new Set(fields(legacy).map(cells => cells[0])).size, 3);
  const similarTitles = [
    { ...records[0], context: { title: 'Appendix · 第 1 页' } },
    { ...records[0], context: { title: 'Appendix', pageIndex: 0 } },
  ];
  const [wholeTitle, titleAndPage] = fields(similarTitles).map(cells => cells[0]);
  assert.notEqual(wholeTitle, titleAndPage);
});

test('The preferences controller exports the matching subset and reports an empty filter before opening the picker', async t => {
  const matching = row('network', 1, 'A NEURON');
  matching.context.title = ' Paper ';
  const otherPaper = row('other-paper', 1, 'A neuron');
  otherPaper.context.title = 'Another Paper';
  const excluded = row('unmatched');
  const host = fileHost({ [file]: JSON.stringify([matching, otherPaper, excluded]) });
  const choices = ['/filtered.tsv', '/all.csv'];
  const app = api.createApp(appHost(host, choices), 'export-filter');
  t.after(() => app.stop());
  await app.start();

  await app.exportWords({}, 'anki', { search: ' neuron ', title: 'Paper', uniqueContextKey: true });
  const exported = host.files.get('/filtered.tsv').trimEnd().split('\n');
  assert.equal(exported.length, 1);
  const cells = exported[0].split('\t');
  assert.equal(cells.length, 8);
  assert.match(cells[0], /^network .+Paper/);
  assert.equal(cells[2], 'A NEURON');
  await assert.rejects(app.exportWords({}, 'anki', { search: 'missing' }), /当前筛选条件下没有可导出的生词记录/);
  assert.deepEqual(choices, ['/all.csv']);
  await app.exportWords({}, 'csv');
  assert.equal(host.files.get('/all.csv').trimEnd().split('\r\n').length, 4);
});

test('App Backup v1 round-trips file records above the old pref and backup size limits and preserves omitted settings', async t => {
  const rows = Array.from({ length: 1300 }, (_, i) => row('vocab-' + i, 0, '字'.repeat(1350)));
  const origin = fileHost({ [file]: JSON.stringify(rows) });
  const app = api.createApp(appHost(origin, ['/backup.json']), 'origin');
  t.after(() => app.stop());
  await app.start();
  await app.backupSettings({});
  const exported = origin.files.get('/backup.json');
  assert.ok(Buffer.byteLength(exported) > 4 * 1024 * 1024);
  assert.equal(JSON.parse(exported).version, 1);
  const duplicate = { ...rows[0], definition: 'old destination text', createdAt: '2019-01-01T00:00:00.000Z' };
  const local = row('destination-only');
  const destination = fileHost({ '/backup.json': exported, [file]: JSON.stringify([duplicate, local]) });
  destination.prefs.set(pref + 'annotationIncludeComment', true);
  destination.prefs.set(pref + 'noteMergeMode', 'separate');
  const target = api.createApp(appHost(destination, ['/backup.json']), 'destination');
  await target.start();
  await target.importSettings({});
  assert.equal(destination.prefs.get(pref + 'annotationIncludeComment'), true);
  assert.equal(destination.prefs.get(pref + 'noteMergeMode'), 'separate');
  assert.equal(destination.prefs.get(pref + 'vocabulary'), '[]');
  const last = row('final-save-before-stop');
  target.vocabulary.save([...target.vocabulary.list(), last]);
  await target.stop();
  const persisted = JSON.parse(destination.files.get(file));
  assert.equal(persisted.length, rows.length + 2);
  assert.deepEqual(persisted.find(record => record.id === duplicate.id), { ...rows[0], createdAt: duplicate.createdAt });
  assert.ok(persisted.some(record => record.id === local.id));
  assert.deepEqual(persisted.at(-1), last);
});

test('An invalid dictionary backup leaves file-backed vocabulary and current settings intact', async t => {
  const existing = JSON.stringify([row('existing')]);
  const host = fileHost({ [file]: existing, '/backup.json': JSON.stringify(backup({
    directories: '["/dict"]', theme: 'dark', vocabulary: JSON.stringify([row('new')]),
  })) });
  const stat = host.IOUtils.stat;
  const broken = new Uint8Array(makeDictionary([['bad', 'broken']]).length);
  host.IOUtils.stat = async path => path === '/dict' ? { type: 'directory' }
    : path === '/dict/bad.mdx' ? { type: 'regular', size: broken.length } : stat(path);
  host.IOUtils.getChildren = async () => ['/dict/bad.mdx'];
  host.IOUtils.read = async (path, { offset, maxBytes }) => broken.slice(offset, offset + maxBytes);
  const app = api.createApp(appHost(host, ['/backup.json']), 'corrupt-backup');
  t.after(() => app.stop());
  await app.start();
  await assert.rejects(app.importSettings({}), /文件头/);
  assert.equal(host.files.get(file), existing);
  assert.equal(host.prefs.get(pref + 'theme'), undefined);
});

test('A file-mode backup imports late legacy records and clears them only after a successful write', async t => {
  const host = fileHost({ [file]: JSON.stringify([row('existing')]),
    '/backup.json': JSON.stringify(backup({ vocabulary: JSON.stringify([row('backup')]), theme: 'dark' })),
  });
  const app = api.createApp(appHost(host, ['/backup.json', '/backup.json']), 'late-legacy');
  t.after(() => app.stop());
  await app.start();
  const oldPref = JSON.stringify([row('late-legacy')]);
  host.prefs.set(pref + 'vocabulary', oldPref);
  const write = host.IOUtils.writeUTF8;
  host.IOUtils.writeUTF8 = async () => { throw new Error('write failed'); };
  await assert.rejects(app.importSettings({}), /write failed/);
  assert.equal(host.prefs.get(pref + 'vocabulary'), oldPref);
  assert.equal(host.prefs.get(pref + 'theme'), undefined);
  host.IOUtils.writeUTF8 = write;
  await app.importSettings({});
  assert.deepEqual(JSON.parse(host.files.get(file)), [row('backup'), row('existing'), row('late-legacy')]);
  assert.equal(host.prefs.get(pref + 'vocabulary'), '[]');
  assert.equal(host.prefs.get(pref + 'theme'), 'dark');
});

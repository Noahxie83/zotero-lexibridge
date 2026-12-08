import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupWithForms } from '../src/morphology.js';
import { createOnlineTranslator } from '../src/online-translators.js';
import { querySources } from '../src/query-sources.js';
import { readerContext, readerInput } from '../src/reader-adapter.js';
import { queryFromText } from '../src/selection-query.js';
import { wordAtPoint } from '../src/word-at-point.js';
import { api, makeDictionary, source } from './fixtures.mjs';

const pdf = { type: 'pdf' };
const selectedWord = 'resign';
const sentence = 'The director plans to resign tomorrow.';
const text = 'There was a vote. ' + sentence + ' The board meets next week.';

function pdfSelection(selection = selectedWord) {
  const chars = [...text].map(c => ({ c }));
  const start = text.indexOf(selection), end = start + selection.length;
  const pageIndex = 2;
  const range = { text: selection, pageIndex, anchorOffset: end, headOffset: start };
  const view = { _pdfPages: { [pageIndex]: { chars } }, _selectionRanges: [range] };
  return { view, range, anchor: { pageIndex, start, end }, annotation: { text: selection, position: { pageIndex } } };
}

function htmlSelection(selectionText = selectedWord, documentText = text) {
  const node = { nodeType: 3, data: documentText, parentElement: { closest: () => null } };
  const offset = documentText.indexOf(selectionText);
  const selection = {
    isCollapsed: false, rangeCount: 1, anchorNode: node, focusNode: node,
    anchorOffset: offset + selectionText.length, focusOffset: offset, toString: () => selectionText,
  };
  const win = { document: { body: { contains: item => item === node } }, getSelection: () => selection };
  return { win, node, selection, view: { _iframeWindow: win } };
}

test('PDF caret lookup supplies the sentence and the page hit by the click', () => {
  const node = { nodeType: 3, data: text, parentElement: { closest: selector => selector === '.textLayer' } };
  const page = { dataset: { pageNumber: '3' }, contains: child => child === node };
  const rect = { left: 0, right: 30, top: 0, bottom: 30, width: 30, height: 30 };
  const doc = {
    elementFromPoint: () => ({ closest: () => page }),
    caretPositionFromPoint: () => ({ offsetNode: node, offset: text.indexOf(selectedWord) + 2 }),
    createRange: () => ({ setStart() {}, setEnd() {}, getClientRects: () => [rect] }),
  };
  let anchor;
  assert.equal(wordAtPoint({ document: doc }, 10, 10, {}, value => { anchor = value; }), selectedWord);
  assert.deepEqual(anchor, { pageIndex: 2, sentence });
  const context = readerContext({ Items: { get: () => ({ id: 1, key: 'PDF', libraryID: 1 }) } },
    { ...pdf, itemID: 1 }, {}, undefined, anchor);
  assert.equal(context.sentence, sentence);
  assert.equal(context.sourceURL, 'zotero://open-pdf/library/items/PDF?page=3');
});

test('PDF short selections use the matching reverse range or explicit glyph offsets', () => {
  for (const selection of [selectedWord, 'plans to resign']) {
    const { view, anchor, annotation } = pdfSelection(selection);
    assert.equal(readerContext({}, pdf, view, annotation).sentence, sentence);
    const input = readerInput({}, pdf, view, {});
    assert.equal(input.context.sentence, sentence);
    assert.equal(input.context.pageIndex, 2);
    assert.equal(input.query.translationText, selection);
    assert.deepEqual(input.query.candidates, [selection]);

    delete view._selectionRanges;
    assert.equal(readerContext({}, pdf, view, annotation, anchor).sentence, sentence);
    assert.equal(readerContext({}, pdf, view, annotation, { ...anchor, pageIndex: 0 }).sentence, selection);
  }
});

test('PDF whole sentences and selections without trustworthy offsets preserve their text', () => {
  const full = pdfSelection(sentence);
  assert.equal(readerInput({}, pdf, full.view, {}).context.sentence, sentence);
  assert.equal(readerContext({}, pdf, full.view, full.annotation, full.anchor).sentence, sentence);

  const { view, range, annotation } = pdfSelection();
  view._selectionRanges = [{ ...range, anchorOffset: 0, headOffset: selectedWord.length }];
  assert.equal(readerContext({}, pdf, view, annotation).sentence, selectedWord);
  assert.equal(readerContext({}, pdf, {}, annotation).sentence, selectedWord);
  view._selectionRanges = [range, { ...range, pageIndex: 3 }];
  assert.equal(readerContext({}, pdf, view, annotation).sentence, selectedWord);
  assert.equal(readerInput({}, pdf, view, {}, 'manual query').context.sentence, '');
});

test('EPUB and Snapshot toolbar and popup input recover the sentence from a reverse DOM selection', () => {
  for (const type of ['epub', 'snapshot']) {
    const reader = { type };
    const { win, view, selection } = htmlSelection();
    const input = readerInput({}, reader, view, win);
    assert.equal(input.query.translationText, selectedWord);
    assert.equal(input.context.sentence, sentence);
    assert.equal(readerContext({}, reader, view, undefined, { sentence: selectedWord }).sentence, sentence);
    assert.equal(readerContext({}, reader, {}, { text: selectedWord }, { sentence }).sentence, sentence);
    assert.equal(readerContext({}, reader, view, { text: 'Another sentence.' }, { sentence }).sentence, 'Another sentence.');
    assert.equal(selection.anchorOffset - selection.focusOffset, selectedWord.length);

    const full = htmlSelection(sentence);
    assert.equal(readerInput({}, reader, full.view, full.win).context.sentence, sentence);
    assert.equal(readerContext({}, reader, view, { text: 'a different word' }).sentence, 'a different word');
    assert.equal(readerContext({}, reader, {}, { text: selectedWord }).sentence, selectedWord);
  }
});

test('Context extraction stays near the selection and cleans and bounds retained text', () => {
  const distant = 'A'.repeat(2200);
  const { win, view } = htmlSelection(selectedWord, distant + '. ' + sentence + ' ' + distant);
  assert.equal(readerInput({}, { type: 'snapshot' }, view, win).context.sentence, sentence);
  const context = readerContext({}, pdf, {}, { text: ' \u200b' + 'x'.repeat(2200) });
  assert.equal(context.sentence, 'x'.repeat(2000));
});

test('Missing offsets do not point to the start of otherwise matching reader text', () => {
  const documentText = 'resign before the board meets.';
  const chars = [...documentText].map(c => ({ c }));
  const view = { _pdfPages: [{ chars }], _selectionRanges: [{ pageIndex: 0, anchorOffset: null, headOffset: 6 }] };
  assert.equal(readerContext({}, pdf, view, { text: selectedWord }).sentence, selectedWord);
  const html = htmlSelection(selectedWord, documentText);
  html.selection.focusOffset = null;
  assert.equal(readerInput({}, { type: 'epub' }, html.view, html.win).context.sentence, selectedWord);
});

test('Only the AI source receives an expanded sentence from reader input', async () => {
  const { view } = pdfSelection();
  const Zotero = { Items: { get: () => ({ id: 1, key: 'PDF', libraryID: 1, getField: () => 'Meeting notes' }) } };
  const { query, context } = readerInput(Zotero, { ...pdf, itemID: 1 }, view, {});
  const endpoint = 'http://127.0.0.1:11434/api/chat';
  const payloads = new Map();
  const replies = {
    'translate.googleapis.com': [[['meaning']]],
    'edge.microsoft.com': [{ translations: [{ text: 'meaning', to: 'zh-Hans' }] }],
    'aidemo.youdao.com': { errorCode: 0, translation: ['meaning'] },
    'api.mymemory.translated.net': { responseStatus: 200, responseData: { translatedText: 'meaning' } },
    '127.0.0.1': { message: { content: 'meaning' } },
  };
  const translate = createOnlineTranslator({ HTTP: { request: async (_method, url, options) => {
    const { hostname, searchParams } = new URL(url);
    payloads.set(hostname, options.body || searchParams.get('q'));
    return { status: 200, responseText: JSON.stringify(replies[hostname]) };
  } } }, { getAiConfig: () => ({ endpoint, model: 'test' }) });
  const sources = ['google', 'bing', 'youdao', 'mymemory', 'ai'].map(engineId => ({
    id: engineId, kind: 'online', engineId, enabled: true,
  }));
  const result = await querySources(query, sources, { mode: 'all', translate, context });
  assert.deepEqual(result.errors, []);
  assert.equal(result.results.length, 5);
  assert.equal(payloads.get('translate.googleapis.com'), selectedWord);
  assert.deepEqual(JSON.parse(payloads.get('edge.microsoft.com')), [selectedWord]);
  assert.equal(new URLSearchParams(payloads.get('aidemo.youdao.com')).get('q'), selectedWord);
  assert.equal(payloads.get('api.mymemory.translated.net'), selectedWord);
  const ai = JSON.parse(payloads.get('127.0.0.1'));
  assert.deepEqual(JSON.parse(ai.messages[1].content), { text: selectedWord, sentence, title: 'Meeting notes' });
});

test('MDX lookup keeps re-sign first and labels the joined spelling for both regular and wrapped input', async () => {
  const dict = await api.MDXDictionary.open(source(makeDictionary([['resign', 'quit'], ['re-sign', 'sign again']])));
  for (const text of ['re-sign', 're-\nsign']) {
    const result = await lookupWithForms(dict, queryFromText(text, 'selection'));
    assert.deepEqual(result.results.map(({ headword, matchKind, kind, matches }) => [headword, matchKind, kind, matches]), [
      ['re-sign', 'exact', 'original', ['re-sign']],
      ['resign', 'dehyphenated', 'original', ['resign']],
    ]);
  }
});

test('Normalized dictionary hits still rank the original headword first and retain all matching candidates', async () => {
  const entries = [{ headword: 'resign', html: 'quit' }, { headword: 're-sign', html: 'sign again' }];
  const result = await lookupWithForms({ lookup: async () => entries }, queryFromText('re-sign'));
  assert.deepEqual(result.results.map(({ headword, matchKind, kind, matches }) => [headword, matchKind, kind, matches]), [
    ['re-sign', 'exact', 'original', ['re-sign', 'resign']],
    ['resign', 'dehyphenated', 'original', ['re-sign', 'resign']],
  ]);
});

test('Missed English phrases can match a bounded inflected final word or the fixed granted idiom', async () => {
  const pairs = [['neural networks', 'neural network'], ['edge cases', 'edge case'],
    ['rapid edge cases', 'rapid edge case'], ['taken for granted', 'take for granted']];
  const dict = { lookup: async word => pairs.some(([, lemma]) => word === lemma) ? [{ headword: word, html: 'definition' }] : [] };
  for (const [input, lemma] of pairs) {
    const result = await lookupWithForms(dict, queryFromText(input));
    assert.deepEqual(result.results.map(({ headword, matchKind, kind, matches }) => [headword, matchKind, kind, matches]),
      [[lemma, 'form', 'form', [lemma]]]);
    assert.ok(result.attempts.filter(attempt => attempt.kind === 'form').length <= 8);
  }
  const miss = { lookup: async () => [] };
  const bounded = await lookupWithForms(miss, queryFromText('models using several small axes'));
  const forms = bounded.attempts.filter(attempt => attempt.kind === 'form').map(attempt => attempt.word);
  assert.ok(forms.includes('models using several small axis'));
  assert.ok(forms.length <= 8 && new Set(forms).size === forms.length);
  assert.ok(forms.every(form => form.startsWith('models using several small ')));
  for (const input of ['one two three four five axes', 'mixed café networks', 'edge 3 cases', "edge case's"]) {
    const result = await lookupWithForms(miss, queryFromText(input));
    assert.deepEqual(result.attempts.map(attempt => attempt.word), [input]);
  }
});

test('Exact phrase hits, disabled forms and entry links skip phrase inflection', async () => {
  const dict = { lookup: async word => [{ headword: word, html: 'definition' }] };
  const query = queryFromText('neural networks');
  const exact = await lookupWithForms(dict, query);
  assert.deepEqual(exact.attempts.map(({ word }) => word), ['neural networks']);
  assert.equal(exact.results[0].matchKind, 'exact');
  const miss = { lookup: async () => [] };
  for (const result of [
    await lookupWithForms(miss, query, { forms: false }),
    await lookupWithForms(miss, queryFromText('neural networks', 'entry')),
  ]) assert.deepEqual(result.attempts.map(({ word }) => word), ['neural networks']);
});

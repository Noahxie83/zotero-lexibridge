import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupWithForms, wordForms } from '../src/morphology.js';
import { wordAtPoint } from '../src/word-at-point.js';
import { queryFromText } from '../src/selection-query.js';
import { renderDefinition } from '../src/render.js';
import { IndexedDictionary } from '../src/indexed-dictionary.js';
import { editDistance, spellingSuggestions } from '../src/word-search.js';
import { api, makeDictionary, source } from './fixtures.mjs';

test('Possessives are stripped before inflection and only two-part compounds are inflected', () => {
  assert.equal(wordForms("Newton's")[0], 'newton');
  assert.equal(wordForms('model’s')[0], 'model');
  assert.deepEqual(wordForms("authors's").slice(0, 2), ['authors', 'author']);
  assert.ok(wordForms('models').includes('model'));
  for (const [word, lemma] of [
    ['fine-tuned', 'fine-tune'], ['cross-validated', 'cross-validate'], ['self-supervised', 'self-supervise'],
    ["fine-tuned's", 'fine-tune'],
  ]) assert.ok(wordForms(word).includes(lemma), word);
  for (const word of ['state-of-the-art', "state-of-the-art's", 'neural networks', 'a-tuned', 'fine--tuned', 'constructor']) {
    assert.deepEqual(wordForms(word), [], word);
  }
});

test('Comparatives, superlatives, adverbs and verbs ending in c produce base forms', () => {
  for (const [word, lemma] of [
    ['larger', 'large'], ['heavier', 'heavy'], ['bigger', 'big'], ['simplest', 'simple'], ['easiest', 'easy'],
    ['empirically', 'empirical'], ['statistically', 'statistical'], ['easily', 'easy'], ['rapidly', 'rapid'],
    ['mimicked', 'mimic'], ['panicking', 'panic'],
  ]) {
    const forms = wordForms(word);
    assert.ok(forms.includes(lemma), word);
    assert.equal(forms.length, new Set(forms).size, word);
    assert.ok(forms.length <= 8, word);
  }
});

test('Academic plurals and irregular verbs put known roots first', () => {
  const plurals = {
    hypotheses: 'hypothesis', theses: 'thesis', syntheses: 'synthesis', parentheses: 'parenthesis', bases: 'basis',
    crises: 'crisis', diagnoses: 'diagnosis', foci: 'focus', radii: 'radius', stimuli: 'stimulus', nuclei: 'nucleus',
    loci: 'locus', formulae: 'formula', appendices: 'appendix', vertices: 'vertex', vortices: 'vortex', spectra: 'spectrum',
    strata: 'stratum', bacteria: 'bacterium', media: 'medium', errata: 'erratum', addenda: 'addendum',
    corrigenda: 'corrigendum', alumni: 'alumnus', fungi: 'fungus', larvae: 'larva', vertebrae: 'vertebra',
  };
  const verbs = {
    held: 'hold', led: 'lead', fed: 'feed', met: 'meet', meant: 'mean', built: 'build', spent: 'spend', sent: 'send',
    lent: 'lend', bent: 'bend', dealt: 'deal', drawn: 'draw', drew: 'draw', grown: 'grow', grew: 'grow', shown: 'show',
    thrown: 'throw', threw: 'throw', driven: 'drive', drove: 'drive', chosen: 'choose', chose: 'choose',
    broken: 'break', broke: 'break', spoken: 'speak', spoke: 'speak', frozen: 'freeze', froze: 'freeze', proven: 'prove',
    arisen: 'arise', arose: 'arise', risen: 'rise', rose: 'rise', fallen: 'fall', fell: 'fall', borne: 'bear', bore: 'bear',
    bound: 'bind', ground: 'grind', wound: 'wind', struck: 'strike', stuck: 'stick', spun: 'spin', sought: 'seek', taught: 'teach',
    caught: 'catch', fought: 'fight', understood: 'understand', stood: 'stand', lost: 'lose', paid: 'pay', laid: 'lay',
    lain: 'lie', sat: 'sit', undergone: 'undergo', underwent: 'undergo', withstood: 'withstand', overcame: 'overcome',
  };
  for (const [word, lemma] of Object.entries({ ...plurals, ...verbs })) assert.equal(wordForms(word)[0], lemma, word);
  assert.deepEqual(wordForms('bases').slice(0, 2), ['basis', 'base']);
});

test('Lookup tries the exact compound before its root and labels a root match as a form', async () => {
  const query = { candidates: ['fine-tuned'], source: 'click' };
  let hasExact = true;
  const dictionary = { lookup: async word => word === 'fine-tune' || (hasExact && word === 'fine-tuned')
    ? [{ headword: word, html: 'definition' }] : [] };
  const exact = await lookupWithForms(dictionary, query);
  assert.deepEqual(exact.attempts.map(attempt => attempt.word), ['fine-tuned']);
  assert.equal(exact.results[0].kind, 'original');
  hasExact = false;
  const fallback = await lookupWithForms(dictionary, query);
  assert.deepEqual(fallback.results.map(({ headword, kind }) => [headword, kind]), [['fine-tune', 'form']]);
});

function pdfText(lines) {
  const width = 1200, height = 700;
  const chars = lines.flatMap(({ text, x, y, overrides = {} }) => [...text].map((c, index) => ({
    c, ignorable: c === '\u00ad', rect: [x + index * 6, height - y - 10, x + index * 6 + 6, height - y],
    ...overrides[index],
  })));
  const page = { dataset: { pageNumber: '1' }, querySelector: () => ({
    getBoundingClientRect: () => ({ left: 0, top: 0, right: width, bottom: height, width, height }),
  }) };
  const win = { document: { elementFromPoint: () => ({ closest: () => page }) }, PDFViewerApplication: {
    pdfViewer: { getPageView: () => ({ viewport: {
      width, height, convertToPdfPoint: (x, y) => [x, height - y], convertToViewportPoint: (x, y) => [x, height - y],
    } }) },
  } };
  return index => {
    const [left, bottom, right, top] = chars[index].rect;
    let context;
    const word = wordAtPoint(win, (left + right) / 2, height - (top + bottom) / 2,
      { _pdfPages: [{ chars }] }, value => { context = value; });
    return { word, context };
  };
}

test('Either half of a line-wrapped word preserves the explicit hyphen for both query candidates', () => {
  for (const hyphen of ['-', '\u2010', '\u2011']) {
    const click = pdfText([
      { text: 'transfor' + hyphen, x: 20, y: 30, overrides: {
        7: { wordBreakAfter: true }, 8: { lineBreakAfter: true, ignorable: true },
      } },
      { text: 'mation', x: 12, y: 44 },
    ]);
    for (const position of [2, 8, 11]) {
      const { word, context } = click(position);
      assert.equal(word, 'transfor-\nmation');
      assert.deepEqual(queryFromText(word).candidates, ['transfor-mation', 'transformation']);
      assert.deepEqual(context, { pageIndex: 0, start: 0, end: 15 });
    }
  }
});

test('Soft hyphens disappear across lines and within a line', () => {
  const wrapped = pdfText([
    { text: 'transfor\u00ad\u200b ', x: 12, y: 30, overrides: { 8: { lineBreakAfter: true }, 9: { ignorable: true } } },
    { text: 'mation', x: 12, y: 45 },
  ]);
  for (const position of [2, 11]) assert.deepEqual(wrapped(position), {
    word: 'transformation', context: { pageIndex: 0, start: 0, end: 17 },
  });
  const sameLine = pdfText([{ text: 'trans\u00adformation', x: 12, y: 30 }]);
  assert.equal(sameLine(7).word, 'transformation');
});

test('A line break marked on the preceding letter can precede the rendered hyphen', () => {
  const click = pdfText([
    { text: 'transfor-', x: 20, y: 30, overrides: { 7: { lineBreakAfter: true } } },
    { text: 'mation', x: 12, y: 44 },
  ]);
  assert.equal(click(2).word, 'transfor-\nmation');
  assert.equal(click(11).word, 'transfor-\nmation');
});

test('Click extraction keeps separate words across paragraphs, columns and oversized joins', () => {
  for (const [firstX, nextX, nextY, mark] of [
    [20, 20, 44, { lineBreakAfter: true, paragraphBreakAfter: true }],
    [20, 300, 44, { lineBreakAfter: true }],
    [300, 20, 44, { lineBreakAfter: true }],
    [20, 20, 61, { lineBreakAfter: true }],
    [20, 20, 14, { lineBreakAfter: true }],
    [20, 20, 44, {}],
  ]) {
    const click = pdfText([
      { text: 'transfor-', x: firstX, y: 30, overrides: { 8: mark } },
      { text: 'mation', x: nextX, y: nextY },
    ]);
    assert.equal(click(2).word, 'transfor');
    assert.equal(click(11).word, 'mation');
  }
  const long = pdfText([
    { text: 'a'.repeat(64) + '-', x: 20, y: 30, overrides: { 64: { lineBreakAfter: true } } },
    { text: 'b'.repeat(63), x: 20, y: 44 },
  ]);
  assert.equal(long(3).word, 'a'.repeat(64));
  assert.equal(long(66).word, 'b'.repeat(63));
  const invalid = pdfText([
    { text: 'transfor-', x: 20, y: 30, overrides: { 8: { lineBreakAfter: true } } },
    { text: '123', x: 20, y: 44 },
  ]);
  assert.equal(invalid(2).word, 'transfor');
});

const openMDX = (entries, options) => api.MDXDictionary.open(source(makeDictionary(entries, options)));

test('MDX StyleSheet switches and closes styles, preserving unknown and unmatched backticks', async () => {
  const dictionary = await openMDX([
    ['alias', '@@@LINK=literal`1`'], ['literal`1`', '`1`单条'], ['multi', 'before`1`bold`99``2`italic`dangling'],
    ['plain', 'word'],
  ], { styleSheet: '1\r\n<b>\r\n</b>\r\n2\r\n<i>\r\n</i>\r\n\r\n' });
  assert.deepEqual(await dictionary.lookup('alias'), [{ headword: 'literal`1`', html: '<b>单条</b>' }]);
  assert.equal((await dictionary.lookup('multi'))[0].html, 'before<b>bold`99`</b><i>italic`dangling</i>');
  assert.equal((await dictionary.lookup('plain'))[0].html, 'word');
  const unstyled = await openMDX([['plain', '`1`word']]);
  assert.equal((await unstyled.lookup('plain'))[0].html, '`1`word');
});

test('MDX StyleSheet skips invalid triples and obeys per-rule and rule-count bounds', async () => {
  const invalid = ['', '<x>', '</x>', 'bad`key', '<x>', '</x>', 'begin', 'x'.repeat(4097), 'end',
    'end', 'begin', 'y'.repeat(4097)];
  const rules = Array.from({ length: 1025 }, (_, i) => [String(i + 1), '<b>', '</b>']).flat();
  const dictionary = await openMDX([['word', '`begin``end``1`one`1024`last`1025`extra']],
    { styleSheet: [...invalid, ...rules, 'incomplete'].join('\n') });
  assert.equal((await dictionary.lookup('word'))[0].html, '`begin``end`<b>one</b><b>last`1025`extra</b>');

  const emptyEnd = await openMDX([['word', '`1`text']], { styleSheet: '1\n<hr>\n' });
  assert.equal((await emptyEnd.lookup('word'))[0].html, '<hr>text');
});

test('MDX StyleSheet bounds expansion before assembling the final HTML', async () => {
  const tag = 'x'.repeat(4096);
  const dictionary = await openMDX([['word', '`1`x'.repeat(2049)]],
    { styleSheet: ['1', tag, tag].join('\n'), recordChunk: 16384 });
  await assert.rejects(dictionary.lookup('word'), /StyleSheet.*大小限制/);
});

test('Expanded MDX macros use the existing text and native HTML filters', async () => {
  const dictionary = await openMDX([['word', '`1`safe']], {
    styleSheet: '1\n<p onclick="alert(1)"><script>unsafe()</script><img src="https://example.test/x">\n</p>',
  });
  const [{ html }] = await dictionary.lookup('word');

  const node = (tag, text) => ({
    tag, text, attrs: {}, children: [], classList: { add() {} },
    appendChild(child) { this.children.push(child); },
    setAttribute(key, value) { this.attrs[key] = value; },
  });
  const text = renderDefinition({
    createDocumentFragment: () => node('fragment'),
    createElementNS: (_ns, tag) => node(tag),
    createTextNode: text => node('#text', text),
  }, html);
  assert.equal(text.children[0].tag, 'p');
  assert.deepEqual(text.children[0].attrs, {});
  assert.deepEqual(text.children[0].children.map(child => child.text), ['safe']);

  const scope = new api.ResourceScope({ read: () => assert.fail('A remote URL must never reach dictionary resource I/O') }, null);
  try {
    const plan = await api.prepareNativeDefinition(html, scope);
    assert.equal(plan.nodes[0].tag, 'p');
    assert.deepEqual(plan.nodes[0].attrs, {});
    assert.deepEqual(plan.nodes[0].children.map(child => child.tag || child.text), ['img', 'safe']);
    assert.equal(plan.nodes[0].children[0].attrs.src, undefined);
  } finally { scope.close(); }
});

test('Restricted Damerau–Levenshtein charges one edit for an adjacent transposition', () => {
  assert.equal(editDistance('recieve', 'receive'), 1);
  assert.equal(editDistance('netwrok', 'network', 1), 1);
  assert.equal(editDistance('cat', 'cut'), 1);
  assert.equal(editDistance('cat', 'scat'), 1);
  assert.equal(editDistance('scat', 'cat'), 1);
  assert.equal(editDistance('cat', 'cat'), 0);
  assert.equal(editDistance('CA', 'ABC'), 3, 'the same substring cannot be edited twice in OSA');
  assert.equal(editDistance('cat', 'elephant'), 3);
});

test('MDX Edit-1 finds wrong or missing initial letters beyond the browse window without sorting', async t => {
  const words = Array.from({ length: 2500 }, (_, index) => ['a' + index.toString().padStart(4, '0'), 'filler']);
  const dictionary = await openMDX([...words, ['Knowledge', 'definition'], ['Psychology', 'definition']],
    { keyBlockSize: 100, recordChunk: 8192 });
  const browse = t.mock.method(dictionary, 'browseWords', () => assert.fail('Edit-1 found enough results'));
  assert.equal(dictionary.exactHeadword('  KNOWLEDGE  '), 'Knowledge');
  assert.equal(dictionary.exactHeadword('missing'), undefined);
  assert.deepEqual(await spellingSuggestions(dictionary, 'xsychology', { limit: 1 }), ['Psychology']);
  assert.deepEqual(await spellingSuggestions(dictionary, 'sychology', { limit: 1 }), ['Psychology']);
  assert.deepEqual(await spellingSuggestions(dictionary, 'phychology', { limit: 1 }), ['Psychology']);
  assert.deepEqual(await spellingSuggestions(dictionary, 'knowledg', { limit: 1 }), ['Knowledge']);
  assert.equal(browse.mock.callCount(), 0);
  assert.equal(dictionary._sortedKeys, undefined);
});

test('Indexed Edit-1 probes all four operations, deduplicates and ranks ties alphabetically', async () => {
  const dictionary = new IndexedDictionary();
  for (const headword of ['CAT', 'cet', 'cast', 'at', 'act']) dictionary.addKey(headword, { headword });
  assert.equal(dictionary.exactHeadword(' cat '), 'CAT');
  assert.deepEqual(await spellingSuggestions(dictionary, 'cat', { limit: 4 }), ['act', 'at', 'cast', 'cet']);
  assert.deepEqual(await spellingSuggestions(dictionary, 'CAT', { limit: 3 }), ['act', 'at', 'cast']);
  assert.equal(dictionary.sorted, undefined);
});

test('Spelling fills a short Edit-1 result with bounded browse hits and supports browse-only dictionaries', async () => {
  const dictionary = new IndexedDictionary();
  for (const headword of ['apple', 'angle', 'apply', 'aptitude']) dictionary.addKey(headword, { headword });
  const expected = ['apple', 'angle', 'apply'];
  assert.deepEqual(await spellingSuggestions(dictionary, 'aple', { limit: 3 }), expected);
  assert.deepEqual(await spellingSuggestions({ browseWords: dictionary.browseWords.bind(dictionary) }, 'aple', { limit: 3 }), expected);
});

test('Spelling honours cancellation before sorting and during a yielding fallback scan', async () => {
  let probes = 0;
  const exact = { exactHeadword: () => { probes++; }, browseWords: () => assert.fail('cancelled before browse') };
  assert.deepEqual(await spellingSuggestions(exact, 'recieve', { cancelled: () => probes >= 5 }), []);
  assert.equal(probes, 5);

  let cancelled = false;
  const fallback = { browseWords: () => ({ words: ['receive'] }) };
  assert.deepEqual(await spellingSuggestions(fallback, 'recieve', {
    cancelled: () => cancelled,
    yieldControl: async () => { cancelled = true; },
  }), []);
});

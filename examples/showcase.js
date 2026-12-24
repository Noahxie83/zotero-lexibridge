/* SPDX-License-Identifier: GPL-3.0-or-later */
import { MDXDictionary } from '../src/mdx.js';
import { LocalResources } from '../src/resources.js';
import { createPopupController } from '../src/popup-controller.js';
import { defaultOnlineSource } from '../src/online-engine-catalog.js';
import { queryFromText, readSelection } from '../src/selection-query.js';
import { wordAtPoint } from '../src/word-at-point.js';
import { createI18n } from '../src/i18n.js';

// The extension's own popup, MDX reader and resource code run here on original
// miniature dictionaries held in memory. No Zotero data or network is used.
const data = window.localMDXDemoData, files = new Map();
for (const [name, encoded] of Object.entries(data.files)) files.set(name, Uint8Array.from(atob(encoded), c => c.charCodeAt(0)));
const fs = {
  dirname: path => path.slice(0, path.lastIndexOf('/')), basename: path => path.split('/').pop(),
  list: async directory => [...files.keys()].filter(name => name.startsWith(directory + '/') && !name.slice(directory.length + 1).includes('/')),
  stat: async name => {
    if (name === 'demo') return { type: 'directory', size: 0 };
    if (!files.has(name)) throw new Error('Missing sample file: ' + name);
    return { type: 'regular', size: files.get(name).length };
  },
  source: async name => {
    const bytes = files.get(name); if (!bytes) throw new Error('Missing sample file: ' + name);
    return { size: bytes.length, read: async (offset, length) => bytes.subarray(offset, offset + length) };
  },
  readFile: async name => files.get(name),
};

const english = () => document.documentElement.lang.startsWith('en');
const text = {
  cases: [
    ['点击正文里的词，弹窗会避开它。', 'Click a word in the page. The popup stays clear of it.'],
    ['断行词会分别尝试保留连字符和拼接两种写法。', 'A word split across lines is looked up with and without its hyphen.'],
    ['划选词组后，可以在同一个弹窗里高亮或加下划线。', 'Select a phrase, then highlight or underline it from the same popup.'],
    ['拼错时，弹窗会给出词典里相近的词。', 'After a misspelling, the popup offers close matches from the dictionary.'],
    ['按词头浏览词典，方向键可以在列表里移动。', 'Browse headwords from the dictionary. Arrow keys move through the list.'],
  ],
  sample: ['页面内置的示例文字，没有发送请求。', 'Sample text stored in this page. No request was sent.'],
  saved: ['已加入本页的生词记录。安装插件后会保存在 Zotero。', 'Added to this page’s vocabulary. The extension saves it in Zotero.'],
  annotated: ['已在示例页面标注。安装插件后会写入 Zotero 批注。', 'Marked in the sample page. The extension saves it as a Zotero annotation.'],
  frame: ['示例阅读器', 'Sample reader'],
};
const say = pair => pair[english() ? 1 : 0];
const translations = {
  network: ['网络', '这里指由相连单元组成的模型，单元之间传递信息。', 'Here, a model made of connected units that pass information to one another.'],
  'neural network': ['神经网络', '本句指把前述变换组合起来的模型，参数由训练得到。', 'In this sentence, the model that combines the transformations above. Training sets its parameters.'],
  transformation: ['变换', '指模型学到的映射，把输入变成输出。', 'The mapping the model learns, which turns inputs into outputs.'],
  perturbation: ['扰动', '指对输入所做的细微改动，用来检验预测是否稳定。', 'A slight change to the input, used to test whether the prediction is stable.'],
  representation: ['表示', '指各层对输入信息的编码形式。', 'The form in which each layer encodes the input.'],
};

const PAPER = `<article><p class="kicker">Working paper</p><h1>How Representations Change Across Layers</h1>
<p>A <mark>network</mark> connects units that exchange information. A <mark>neural network</mark> learns how each layer should encode its input, and we ask why a small <mark>perturbation</mark> can alter the final prediction.</p>
<p>The model learns a <mark data-split>transfor-<br>mation</mark> from inputs to outputs. Every parameter follows the gradient until the loss converges, and the intermediate representations are recorded after each step.</p>
<h2>Method</h2>
<p>We inspect the pre-softmax values before normalization. An attention weight is assigned to each token, so the context of a word shapes its representation.</p>
<p>The same measurement is repeated for each layer. A stable representation should survive a slight perturbation, while an unstable one changes the prediction.</p>
<p>Two networks are compared. The first keeps its weights fixed, and the second adjusts every parameter as the loss falls.</p></article>`;
const FRAME_CSS = `*{box-sizing:border-box}html{color-scheme:light;--desk:#e4eaef;--paper:#fdfefe;--ink:#253440;--muted:#536575;--mark:#246a96}
html[data-theme=dark]{color-scheme:dark;--desk:#151d25;--paper:#1f2b35;--ink:#dfe8ee;--muted:#adbdc9;--mark:#96c8e9}
body{margin:0;min-height:100vh;background:var(--desk);color:var(--ink);cursor:text}
article{width:min(780px,calc(100% - 24px));margin:14px auto;padding:30px 64px 64px;background:var(--paper);box-shadow:0 1px 3px #1c30401f,0 10px 30px #1c304014;font:18px/1.75 'Iowan Old Style','Palatino Linotype',Palatino,P052,Georgia,serif}
.kicker{margin:0 0 6px;color:var(--muted);font-size:14px}h1{margin:0 0 16px;font-size:28px;line-height:1.3;font-weight:600}h2{margin:26px 0 8px;font-size:19px}p{margin:0 0 14px}
mark{background:none;color:inherit;border-bottom:1.5px solid color-mix(in srgb,var(--mark) 60%,transparent);cursor:pointer}
.annotation{color:inherit;border-radius:2px}.annotation[data-type=underline]{background:none!important;text-decoration:underline 2px var(--annotation);text-underline-offset:3px}
::selection{background:#9cc7e4;color:#14222d}@media(max-width:560px){article{padding:26px 20px 48px;font-size:17px}h1{font-size:24px}}`;

const target = document.getElementById('reader'), hint = document.getElementById('hint');
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
// "auto" follows the system. After a manual choice, follow this page instead.
const themePreference = () => {
  const chosen = document.documentElement.dataset.theme;
  return !chosen ? 'auto' : chosen === 'dark' ? 'dark' : systemDark.matches ? 'light' : 'original';
};
const pageDark = () => (document.documentElement.dataset.theme || (systemDark.matches ? 'dark' : 'light')) === 'dark';
const preferences = new Map([['theme', themePreference()], ['queryMode', 'all'], ['targetLanguage', 'zh-CN'], ['popupWidth', 540], ['popupHeight', 560]]);
const sources = () => [
  ...data.dictionaries.map((item, index) => ({ id: 'local:demo:' + index, kind: 'local', path: item.path, name: english() ? item.nameEn : item.name, enabled: true })),
  ...['google', 'ai'].map(id => ({ ...defaultOnlineSource(id), enabled: true })),
];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const opened = new Map(), resources = new Map();
const once = (cache, key, open) => { if (!cache.has(key)) cache.set(key, open()); return cache.get(key); };

function mountReader() {
  const frame = document.createElement('iframe');
  frame.title = say(text.frame);
  frame.srcdoc = '<!doctype html><html lang="en"><head><meta charset="utf-8"><style>' + FRAME_CSS + '</style></head><body>' + PAPER + '</body></html>';
  return new Promise(resolve => {
    frame.addEventListener('load', () => resolve(frame), { once: true });
    target.replaceChildren(frame); target.removeAttribute('aria-busy');
  });
}

async function start() {
  const frame = await mountReader(), win = frame.contentWindow, doc = win.document;
  const saved = [];
  let request = 0, selected = sources()[0].id, activeCase = 0, last;
  // Highlights are drawn in the sample page only, where the plugin would save
  // a Zotero annotation.
  const view = { _onAddAnnotation: async annotation => {
    const mark = doc.createElement('span'); mark.className = 'annotation'; mark.dataset.type = annotation.type;
    mark.style.setProperty('--annotation', annotation.color); mark.style.background = annotation.color + '66';
    if (last.range) { mark.append(last.range.extractContents()); last.range.insertNode(mark); win.getSelection().removeAllRanges(); }
    hint.textContent = say(text.annotated);
    return annotation;
  } };
  const popup = createPopupController({
    Zotero: { Utilities: { Internal: { copyTextToClipboard: value => navigator.clipboard?.writeText(value) } } },
    Cu: { cloneInto: value => value }, view, win, internal: {}, readerWindow: win, reader: { type: 'pdf' },
    advanceRequest: () => ++request, getRequest: () => request, getSession: () => 1, isStopped: () => false,
    getPref: key => preferences.get(key), setPref: (key, value) => preferences.set(key, value),
    savePopupSize: (width, height) => { preferences.set('popupWidth', width); preferences.set('popupHeight', height); },
    getSources: sources, selectedSource: list => list.find(source => source.id === selected) || list[0],
    selectSource: async id => { selected = id; return true; },
    fillSelect: select => { select.replaceChildren(...sources().map(source => { const option = document.createElement('option'); option.value = source.id; option.textContent = source.name; return option; })); select.value = selected; },
    dictionaryPool: { acquire: async path => ({ release() {}, dictionary: await once(opened, path, async () => MDXDictionary.open(await fs.source(path))) }) },
    resourcePool: { acquire: async path => ({ release() {}, resources: await once(resources, path, () => LocalResources.open({ mdxPath: path, fs })) }) },
    translate: async (query, source) => {
      // Results arrive at different times, as they do from real services.
      await wait(source.engineId === 'ai' ? 1300 : 600);
      const found = [query.text, ...query.candidates].map(word => translations[word.toLowerCase().replace(/s$/, '')]).find(Boolean);
      if (!found) return [];
      return [{ type: 'online', engineId: source.engineId, text: (source.engineId === 'ai' ? found[english() ? 2 : 1] : found[0]) + '\n' + say(text.sample) }];
    },
    vocabulary: { add: record => { saved.push(record); hint.textContent = say(text.saved); return record; } },
    getMode: () => 'original', log: error => console.error(error), i18n: () => createI18n(english() ? 'en-US' : 'zh-CN'),
  });

  const box = range => { const { left, top, right, bottom } = range.getBoundingClientRect(); return { left, top, right, bottom }; };
  const annotation = range => ({ type: 'highlight', text: String(range), sortIndex: '00000|000000|00000', position: { pageIndex: 0, rects: [[0, 0, 1, 1]] } });
  function show(query, { rect, range, point }) {
    last = { query, rect, range, point };
    const x = point?.x ?? rect.left, y = point?.y ?? rect.bottom;
    return popup.show(query, x, y, range && annotation(range), { anchorRect: rect });
  }
  const repeat = () => { if (popup.currentCard() && last) void show(last.query, last); };
  const over = event => popup.currentCard() && event.composedPath().includes(popup.currentCard().host);

  let down;
  doc.addEventListener('pointerdown', event => {
    down = undefined;
    if (over(event)) return;
    if (!popup.currentCard()?.pinned) popup.close();
    if (event.button === 0) down = { x: event.clientX, y: event.clientY };
  }, true);
  doc.addEventListener('pointerup', async event => {
    const origin = down; down = undefined;
    if (!origin) return;
    await wait(0);
    const selection = readSelection(win, view, { readerType: 'snapshot' });
    if (selection.selected) {
      const range = win.getSelection().getRangeAt(0);
      if (selection.query) void show(selection.query, { rect: box(range), range: range.cloneRange(), point: { x: event.clientX, y: event.clientY } });
      return;
    }
    let rect;
    const word = wordAtPoint(win, event.clientX, event.clientY, view, undefined, { readerType: 'snapshot', onRect: value => { rect = value; } });
    if (word) void show(queryFromText(word), { rect, point: { x: event.clientX, y: event.clientY } });
  }, true);
  doc.addEventListener('keydown', event => { if (event.key === 'Escape' && popup.currentCard()) { popup.close(); event.stopPropagation(); } }, true);
  win.addEventListener('scroll', event => { if (event.target === doc && !popup.currentCard()?.pinned) popup.close(); }, true);

  const findMark = word => [...doc.querySelectorAll('mark')].find(node => node.textContent === word);
  function lookupMark(node, query, annotate) {
    const range = doc.createRange(); range.selectNodeContents(node);
    // Selecting inside the frame must not move the visitor's own focus.
    if (annotate) { const selection = win.getSelection(); selection.removeAllRanges(); selection.addRange(range); }
    return show(query, { rect: box(range), range: annotate ? range : undefined });
  }
  async function activate(index) {
    activeCase = index;
    document.querySelectorAll('[data-case]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.case) === index)));
    hint.textContent = say(text.cases[index]);
    win.scrollTo(0, 0); win.getSelection().removeAllRanges();
    if (index === 1) return lookupMark(doc.querySelector('[data-split]'), queryFromText('transfor-\nmation', 'selection'));
    if (index === 2) return lookupMark(findMark('neural network'), queryFromText('neural network', 'selection'), true);
    if (index === 3) return lookupMark(findMark('network'), queryFromText('netwrok', 'manual'));
    const shown = lookupMark(findMark('network'), queryFromText('network'));
    if (index === 4) {
      const card = popup.currentCard(); card.queryInput.value = '';
      card.host.shadowRoot.querySelector('.browse-action').click();
    }
    return shown;
  }
  document.querySelectorAll('[data-case]').forEach(button => button.addEventListener('click', () => { void activate(Number(button.dataset.case)); }));

  function followTheme() {
    doc.documentElement.dataset.theme = pageDark() ? 'dark' : 'light';
    preferences.set('theme', themePreference()); popup.refreshTheme();
  }
  window.addEventListener('local-dictionary-theme', followTheme);
  window.addEventListener('lexibridge-language', () => {
    frame.title = say(text.frame);
    hint.textContent = say(text.cases[activeCase]); repeat();
  });
  window.addEventListener('pagehide', () => popup.close(false));
  followTheme();
  await activate(0);
  target.dataset.ready = 'true';
}
start().catch(error => { console.error(error); hint.textContent = error.message; });

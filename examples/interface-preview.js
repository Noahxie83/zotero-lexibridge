/* SPDX-License-Identifier: GPL-3.0-or-later */
import { defaultOnlineSource, ONLINE_ENGINE_IDS, sourceDisplayName } from '../src/online-engine-catalog.js';
import { createCard, renderDefinition, element } from '../src/render.js';
import { createSourcePill, createSourceSection, createWordList, queryControls, querySourceStatus } from '../src/query-controls.js';
import { queryFromText } from '../src/selection-query.js';
import { appearanceSettings, applyAppearance, effectiveTheme, systemDark, watchSystemTheme } from '../src/appearance-settings.js';
import { mountEnhancements } from '../src/preferences-panel.js';
import { renderSelectionTools } from '../src/selection-menu.js';
import { createI18n } from '../src/i18n.js';

// The popup and settings below are the extension's own components. Only the
// entries, preferences and file actions are replaced with in-memory samples.
const parameters = new URLSearchParams(location.search), $ = id => document.getElementById(id);
const wantsEnglish = !/^zh/i.test(parameters.get('lang') || navigator.language || 'zh');
const preferences = new Map([
  ['uiLanguage', wantsEnglish ? 'en-US' : 'zh-CN'],
  ['theme', 'auto'],
  ['displayMode', 'text'],
  ['queryMode', 'all'],
  ['resources', '{}'],
  ['popupWidth', 540],
  ['popupHeight', 580],
  ['fontSize', 16],
  ['targetLanguage', 'zh-CN'],
  ['autoPronounce', false],
  ['smartRouting', true],
  ['noteMergeMode', 'merge'],
  ['annotationIncludeComment', false],
  ['aiEndpoint', 'http://127.0.0.1:11434/v1/chat/completions'],
  ['aiModel', 'qwen2.5:7b'],
]);
// Preview secrets live in a separate in-memory map, never in ordinary preferences or backups.
const secrets = new Map();
const ui = () => createI18n(preferences.get('uiLanguage'));
const english = () => ui().locale === 'en-US';
const say = (zh, en) => english() ? en : zh;

const dictionaries = [
  { path: '/dictionaries/Learner.mdx', zh: '英语学习示例', en: 'Learner sample' },
  { path: '/dictionaries/Concise.ifo', zh: '英汉简明示例', en: 'Concise sample' },
  { path: '/dictionaries/Academic.dsl', zh: '学术词汇示例', en: 'Academic sample' },
];
let sources = [...dictionaries.map((item, index) => ({ id: 'local:preview:' + index, kind: 'local', path: item.path, enabled: index < 2 })),
  ...ONLINE_ENGINE_IDS.map(id => ({ ...defaultOnlineSource(id), enabled: id === 'google' || id === 'ai' }))];
let selected = sources[0].id;
const nameOf = path => { const item = dictionaries.find(entry => entry.path === path); return item ? say(item.zh, item.en) : path; };
const namedSources = () => sources.map(source => source.kind === 'local' ? { ...source, name: nameOf(source.path) } : source);
const folders = ['/dictionaries'];
const samples = [
  {
    id: 'sample-network', word: 'network', headwords: ['network'], source: 0,
    definition: ['网络；相互连接的系统', 'a group of connected people or things'],
    context: { title: 'Attention Is All You Need', pageIndex: 3, sentence: 'The network connects researchers across the world.' },
  },
  {
    id: 'sample-research', word: 'research', headwords: ['research', 'researched'], source: 0,
    definition: ['研究；调查', 'a careful study of a subject'],
    context: { title: 'Attention Is All You Need', pageIndex: 1, sentence: 'The results of the research were published.' },
  },
  {
    id: 'sample-gradient', word: 'gradient', headwords: ['gradient'], source: 2,
    definition: ['梯度；变化率', 'the rate at which a value changes'],
    context: { title: 'Deep Residual Learning for Image Recognition', pageIndex: 4, sentence: 'Residual connections ease gradient flow during optimization.' },
  },
  {
    id: 'sample-neural-network', word: 'neural network', headwords: ['neural network'], source: 2,
    definition: ['神经网络', 'a model built from connected units'],
    context: { title: 'Deep Residual Learning for Image Recognition', pageIndex: 0, sentence: 'Deeper neural networks are more difficult to train.' },
  },
];
const records = () => samples.map(({ source, definition, ...record }) => ({ ...record, dictionaries: [nameOf(dictionaries[source].path)], definition: say(...definition) }));

// Chinese glosses belong to the Chinese preview, so English shows none.
const gloss = text => english() ? '' : `<span class="chn">${text}</span>`;
const example = (sentence, text) => `<div class="x-g"><span class="x">${sentence}${english() ? '' : '<br>' + gloss(text)}</span></div>`;
const sense = (definition, text) => `<span class="def">${definition}</span> ${gloss(text)}`;
const entries = {
  research: [
    () => `<h2 class="headword">research</h2><p class="phon">/rɪˈsɜːtʃ/</p><div class="pos-g"><span class="pos">noun</span></div><ol><li>${sense('a careful study of a subject to discover new facts', '研究；调查')}${example('The results of the research were published.', '研究结果已经发表。')}</li></ol><div class="pos-g"><span class="pos">verb</span></div><p>${sense('to study something carefully and in detail', '研究；探讨')}</p>`,
    () => `<h2 class="headword">research</h2><p>${say('n. 研究，调查　v. 研究，探究', 'n. study, inquiry; v. to study, to investigate')}</p>`,
    () => `<h2 class="headword">research</h2><p>${sense('systematic inquiry that adds to what is known', '增进知识的系统探究')}</p>`,
    ['研究', 'investigación'],
    ['本句中指已经完成并发表的一项研究工作。', 'In this sentence, a completed study whose results were published.'],
  ],
  network: [
    () => `<h2 class="headword">network</h2><p class="phon">/ˈnetwɜːk/</p><div class="pos-g"><span class="pos">noun</span></div><p>${sense('a group of connected people or things', '网络；相互连接的系统')}</p>${example('The network connects researchers across the world.', '这个网络把世界各地的研究者联系起来。')}`,
    () => `<h2 class="headword">network</h2><p>${say('n. 网络，网状系统', 'n. a connected system')}</p>`,
    () => `<h2 class="headword">network</h2><p>${sense('nodes joined by links', '由连接相连的节点')}</p>`,
    ['网络', 'red'],
    ['本句中指研究者之间的合作关系。', 'In this sentence, the working ties between researchers.'],
  ],
  'neural network': [
    () => `<h2 class="headword">neural network</h2><div class="pos-g"><span class="pos">noun</span></div><p>${sense('a computing system with interconnected processing units', '神经网络')}</p>`,
    () => `<h2 class="headword">neural network</h2><p>${say('神经网络', 'a model of connected units')}</p>`,
    () => `<h2 class="headword">neural network</h2><p>${sense('a model whose parameters are learned from data', '参数由数据学得的模型')}</p>`,
    ['神经网络', 'red neuronal'],
    ['指由训练得到参数的模型。', 'A model whose parameters come from training.'],
  ],
};
const headwords = ['neural network', 'network', 'networked', 'networking', 'research', 'research assistant', 'research centre', 'researched', 'researcher', 'researches', 'researching'];

const shell = {
  heading: ['词译桥界面预览', 'LexiBridge interface preview'],
  intro: ['这里运行插件的弹窗与设置组件，词条为自制示例。操作只影响本页。', 'The extension’s own popup and settings, with original sample entries. Changes stay on this page.'],
  view: ['界面', 'View'], viewPopup: ['查词弹窗', 'Lookup popup'], viewSettings: ['设置页', 'Settings'],
  theme: ['主题', 'Theme'], themeAuto: ['跟随系统', 'Follow system'], themeOriginal: ['词典原样', 'Dictionary colors'], themeLight: ['浅色', 'Light'], themeDark: ['深色', 'Dark'],
  state: ['查询状态', 'Lookup state'], stateReady: ['释义', 'Results'], stateSelection: ['划选与批注', 'Selection and annotation'], stateLoading: ['查询中', 'Searching'],
  stateBrowse: ['浏览词目', 'Browse entries'], stateEmpty: ['拼写建议', 'Spelling suggestions'], stateError: ['读取失败', 'Read error'],
  language: ['语言', 'Language'], reopen: ['重新打开弹窗', 'Reopen popup'],
  title: ['词译桥界面预览 | LexiBridge', 'LexiBridge interface preview'],
};
const hint = () => $('preview-view').value === 'settings' ? say('改动外观时，预览会立即变化。切换到“查词弹窗”可以看到同样的设置。', 'Appearance changes show in the preview at once. The lookup popup uses the same settings.')
  : say('可以查询 research、network 或 neural network，试试历史、固定和收藏。发音为自制提示音。',
  'Look up research, network or neural network, then try history, pin and save. Audio is a synthesized tone.');
const notice = text => { $('preview-notice').textContent = text; };

let current, history = ['research'], cursor = 0, pinned = false, themeBeforeToggle, refreshSettings = () => {};
const theme = () => appearanceSettings(key => preferences.get(key)).theme;
const looksDark = value => value === 'dark' || (value !== 'light' && systemDark(window));
function syncTheme() {
  const value = theme(), root = document.documentElement;
  if (value === 'light' || value === 'dark') root.dataset.theme = value; else delete root.dataset.theme;
  $('preview-theme').value = value;
  if (!current) return;
  current.host.shadowRoot.querySelector('.card').dataset.theme = value;
  current.syncTheme?.(looksDark(value));
}
function toggleTheme() {
  const previous = theme(), dark = looksDark(previous);
  const next = [themeBeforeToggle, ...(dark ? ['original', 'light'] : ['dark'])].find(value => value && looksDark(value) !== dark);
  themeBeforeToggle = previous;
  preferences.set('theme', next); syncTheme(); refreshSettings();
}
function playTone() {
  const audio = new AudioContext(), oscillator = audio.createOscillator(), volume = audio.createGain();
  volume.gain.value = 0.04; oscillator.connect(volume); volume.connect(audio.destination);
  oscillator.start(); oscillator.stop(audio.currentTime + 0.12); oscillator.onended = () => audio.close();
}

function fillSection(slot, source, word) {
  const position = source.kind === 'local' ? dictionaries.findIndex(item => item.path === source.path) : source.engineId === 'ai' ? 4 : 3;
  const value = entries[word][position];
  if (source.kind === 'local') slot.content.append(renderDefinition(document, value(), { i18n: ui() }));
  else {
    const target = preferences.get('targetLanguage');
    slot.content.append(element(document, 'p', say(...value)));
    slot.footer.textContent = source.engineId === 'ai'
      ? say(`示例文字 · ${preferences.get('aiModel')}`, `Sample text · ${preferences.get('aiModel')}`)
      : say(`示例文字 · 目标语言 ${target}`, 'Sample text');
  }
}

function show(word = history[cursor], add = false) {
  if (add) { history = history.slice(0, cursor + 1); history.push(word); cursor++; }
  current?.cleanup(); current?.host.remove();
  const i18n = ui(), { t } = i18n, state = $('preview-state').value;
  const query = queryFromText(state === 'empty' ? 'reserch' : word, 'manual');
  const card = current = createCard(document, 0, 0, query.text, () => { card.cleanup(); card.host.remove(); }, {
    i18n,
    onResizeEnd: (width, height) => { preferences.set('popupWidth', width); preferences.set('popupHeight', height); refreshSettings(); },
  });
  card.host.style.cssText = 'all:initial;display:block;position:relative;max-width:100%;';
  $('popup-preview').append(card.host);
  card.pinned = pinned;
  applyAppearance(card, appearanceSettings(key => preferences.get(key)));
  card.addCleanup(watchSystemTheme(window, syncTheme));
  const enabled = namedSources().filter(source => source.enabled);
  for (const source of enabled) { const option = element(document, 'option', sourceDisplayName(source, i18n)); option.value = source.id; card.selector.append(option); }
  card.selector.value = selected;
  card.selector.addEventListener('change', () => { selected = card.selector.value; });

  const browse = prefix => {
    const words = headwords.filter(value => value.startsWith(prefix.trim().toLowerCase()));
    card.sourcePills.hidden = true; delete card.body.dataset.layout; card.body.replaceChildren();
    card.setState(words.length ? 'ready' : 'empty');
    if (words.length) {
      card.wordList = createWordList(document, words, { className: 'word-list', itemClass: 'word-row', label: t('popup-browse-list'),
        onPick: value => { $('preview-state').value = 'ready'; show(value, true); }, onLeave: () => card.queryInput.focus() });
      card.body.append(card.wordList.list);
    } else card.body.textContent = t('popup-browse-empty');
    card.report(t('popup-browse-footer-end', { page: 1, prefix: prefix.trim() || t('popup-browse-all') }));
  };
  queryControls(document, card, {
    query, history: { canBack: cursor > 0, canForward: cursor < history.length - 1 }, i18n, onTheme: toggleTheme, onBrowse: browse,
    onQuery: text => { $('preview-state').value = 'ready'; show(text.trim().toLowerCase(), true); },
    onHistory: delta => { cursor += delta; show(); }, onPin: value => { pinned = value; },
    onCollect: () => {
      if (!samples.some(record => record.word === word)) samples.push({ id: word, word, headwords: [word], source: 0, definition: [card.body.textContent, card.body.textContent], context: { title: 'LexiBridge', pageIndex: 0, sentence: '' } });
      card.collectButton.textContent = t('popup-collected'); card.report(t('popup-word-saved-detail')); refreshSettings();
    },
    onNote: () => { card.noteButton.textContent = t('popup-note-saved'); card.report(say('预览不会写入 Zotero。', 'The preview does not write to Zotero.')); },
  });

  if (state === 'browse') browse('');
  else {
    const found = Object.hasOwn(entries, query.text);
    const slots = enabled.map((source, index) => {
      const slot = createSourceSection(document, source, index, i18n), entry = createSourcePill(document, source, i18n);
      const status = state === 'loading' ? (index === 1 ? 'ready' : 'running') : state === 'error' && !index ? 'error' : found ? 'ready' : 'empty';
      const label = querySourceStatus({ status }, Date.now(), i18n);
      slot.setStatus(status, label); entry.setStatus(status, label);
      slot.toggle.addEventListener('click', () => slot.setExpanded(!slot.expanded()));
      entry.pill.addEventListener('click', () => {
        for (const other of slots) if (other.entry === entry) entry.pill.setAttribute('aria-current', 'true'); else other.entry.pill.removeAttribute('aria-current');
        slot.setExpanded(true); slot.section.scrollIntoView({ block: 'nearest' });
      });
      if (status === 'ready') fillSection(slot, source, query.text);
      if (status === 'empty' && source.kind === 'local') { slot.diagnostic.hidden = false; slot.diagnostic.textContent = t('popup-attempt-not-found', { word: query.text }); }
      if (status === 'error') { slot.retry.hidden = false; slot.diagnostic.hidden = false; slot.diagnostic.textContent = t('popup-dictionary-error'); slot.retry.addEventListener('click', () => { $('preview-state').value = 'ready'; show(); }); }
      return { ...slot, entry, source, status };
    });
    card.body.replaceChildren(); card.body.dataset.layout = 'sources';
    card.body.append(...slots.map(slot => slot.section)); card.sourcePills.append(...slots.map(slot => slot.entry.pill));
    card.sourcePills.hidden = slots.length < 2;
    if (!slots.length) card.body.textContent = t('popup-no-sources');
    const ready = slots.filter(slot => slot.status === 'ready').length, finished = slots.filter(slot => slot.status !== 'running').length;
    card.setState(ready ? 'ready' : 'empty');
    card.footer.textContent = t('popup-sources-summary', { completed: finished, total: slots.length, count: ready });
    card.setDiagnostics(slots.map(slot => ({ name: sourceDisplayName(slot.source, i18n), group: { status: slot.status }, text: slot.diagnostic.textContent })));
    if (!found && slots.length) {
      const label = element(document, 'p', t('popup-suggestion-label')); label.className = 'suggestion-label';
      card.wordList = createWordList(document, ['research', 'researched', 'researcher'], { className: 'suggestion-list', itemClass: 'suggestion-chip', label: t('popup-suggestion-label'),
        onPick: () => { $('preview-state').value = 'ready'; show('research', true); }, onLeave: () => card.queryInput.focus() });
      slots[0].content.append(label, card.wordList.list);
    }
    if (ready) {
      card.collectButton.disabled = card.noteButton.disabled = card.audioButton.disabled = false;
      card.playPreferred = card.replay = () => { playTone(); card.replayButton.disabled = false; };
    }
  }
  if (state === 'selection') renderSelectionTools(document, card.selectionTools, {
    color: '#ffd400', setColor() {}, i18n,
    attachComment: preferences.get('annotationIncludeComment') === true,
    setAttachComment: value => { preferences.set('annotationIncludeComment', value); refreshSettings(); },
    add: async () => {}, onStatus: card.report,
  });
  syncTheme();
}

function syncLanguage() {
  document.documentElement.lang = english() ? 'en' : 'zh-CN';
  document.title = say(...shell.title);
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = say(...shell[node.dataset.text]);
  $('preview-language').value = ui().locale;
  const select = $('local-mdx-select');
  select.replaceChildren(...namedSources().filter(source => source.enabled).map(source => {
    const option = element(document, 'option', sourceDisplayName(source, ui())); option.value = source.id; return option;
  }));
  select.value = selected;
  $('local-mdx-folder').textContent = '/dictionaries';
  $('local-mdx-path').textContent = sources.find(source => source.id === selected)?.path || '';
  $('local-mdx-status').textContent = say(`已找到 ${dictionaries.length} 部示例词典。`, `Found ${dictionaries.length} sample dictionaries.`);
  notice(hint());
}
function setPreference(key, value) {
  preferences.set(key, value);
  if (key === 'uiLanguage') syncLanguage();
  if (key === 'theme') themeBeforeToggle = undefined;
  show();
}

refreshSettings = mountEnhancements(window, {
  get: key => preferences.get(key), set: setPreference,
  getSecret: key => key === 'aiApiKey' ? secrets.get(key) || '' : undefined,
  setSecret: (key, value) => {
    if (key !== 'aiApiKey' || typeof value !== 'string') return;
    secrets.set(key, value);
    notice(value ? say('预览密钥只保存在内存中，不会进入设置备份。', 'The preview key stays in memory and is never part of a backup.') : say('已清除预览密钥。', 'The preview key was cleared.'));
  },
  vocabulary: { list: records, remove: id => { const index = samples.findIndex(record => record.id === id); if (index >= 0) samples.splice(index, 1); } },
  sources: namedSources, onSources: next => { sources = next; syncLanguage(); refreshSettings(); show(); },
  dictionaries: () => dictionaries.map(item => ({ path: item.path, name: nameOf(item.path) })), folders: () => folders.slice(),
  onFolders: () => { if (!folders.includes('/more-dictionaries')) folders.push('/more-dictionaries'); },
  onRemoveFolder: path => { folders.splice(folders.indexOf(path), 1); },
  onRefresh: () => {}, onOrder: () => {}, onResourceOrder: () => {},
  onExport: () => notice(say('在 Zotero 中，这里会保存导出文件。', 'In Zotero, this saves the exported file.')),
  onBackup: () => notice(say('在 Zotero 中，这里会保存设置与生词备份，不含 API 密钥。', 'In Zotero, this saves your settings and vocabulary, without API keys.')),
  onImport: () => notice(say('在 Zotero 中，这里会选择备份文件。', 'In Zotero, this opens a backup file.')),
});

for (const id of ['local-mdx-enabled', 'local-mdx-click-enabled', 'local-mdx-selection-enabled', 'local-mdx-word-forms']) $(id).checked = true;
$('local-mdx-query-mode').value = 'all'; $('local-mdx-mode').value = 'text';
$('local-mdx-select').addEventListener('change', event => { selected = event.target.value; syncLanguage(); show(); });
$('settings-preview').addEventListener('click', event => {
  if (event.target.id?.startsWith('local-mdx-') && event.target.tagName === 'BUTTON') notice(say('在 Zotero 中，此按钮会打开文件选择窗口。', 'In Zotero, this button opens a file picker.'));
});
function setView(view) {
  $('preview-view').value = view;
  const settings = view === 'settings';
  $('settings-preview').hidden = !settings; $('popup-preview').hidden = settings;
  $('preview-state-label').hidden = settings; $('preview-reopen').hidden = settings;
  notice(hint());
}
$('preview-view').addEventListener('change', event => setView(event.target.value));
$('preview-theme').addEventListener('change', event => { setPreference('theme', event.target.value); refreshSettings(); });
$('preview-language').addEventListener('change', event => { setPreference('uiLanguage', event.target.value); refreshSettings(); });
$('preview-state').addEventListener('change', () => show());
$('preview-reopen').addEventListener('click', () => show());

const allowed = (name, select, fallback) => [...$(select).options].some(option => option.value === parameters.get(name)) ? parameters.get(name) : fallback;
preferences.set('theme', allowed('theme', 'preview-theme', 'auto'));
$('preview-state').value = allowed('state', 'preview-state', 'ready');
setView(allowed('view', 'preview-view', 'popup'));
syncLanguage(); refreshSettings(); show();

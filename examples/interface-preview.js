/* SPDX-License-Identifier: GPL-3.0-or-later */
import { defaultOnlineSource, ONLINE_ENGINE_IDS } from '../src/online-engine-catalog.js';
import { createCard, renderDefinition, element } from '../src/render.js';
import { queryControls, sourceShortName } from '../src/query-controls.js';
import { queryFromText } from '../src/selection-query.js';
import { applyAppearance } from '../src/appearance-settings.js';
import { mountEnhancements } from '../src/preferences-panel.js';
import { renderSelectionTools } from '../src/selection-menu.js';

const preferences = new Map([
  ['theme', 'light'],
  ['path', '/dictionaries/English.mdx'],
  ['resources', '{}'],
  ['popupWidth', 540],
  ['popupHeight', 580],
  ['targetLanguage', 'zh-CN'],
  ['autoPronounce', false],
  ['smartRouting', true],
  ['noteMergeMode', 'merge'],
  ['annotationIncludeComment', false],
]);
const dictionaries = [{ name: 'English Learner', path: '/dictionaries/English.mdx' },
  { name: '英汉简明词典', path: '/dictionaries/Chinese.ifo' }, { name: 'Academic English', path: '/dictionaries/Academic.dsl' }];
let previewSources = [...dictionaries.map((d,i)=>({id:'local:preview:'+i,kind:'local',path:d.path,name:d.name,enabled:true})), ...ONLINE_ENGINE_IDS.map(defaultOnlineSource)];
const folders = ['/dictionaries'];
const records = [
  {
    id: 'sample-network',
    word: 'network',
    headwords: ['network'],
    dictionaries: ['English Learner'],
    definition: '网络；相互连接的系统',
    context: { title: 'Attention Is All You Need', pageIndex: 3, sentence: 'The network connects researchers across the world.' },
  },
  {
    id: 'sample-research',
    word: 'research',
    headwords: ['research', 'researched'],
    dictionaries: ['English Learner'],
    definition: '研究；调查',
    context: { title: 'Attention Is All You Need', pageIndex: 1, sentence: 'The results of the research were published.' },
  },
  {
    id: 'sample-gradient',
    word: 'gradient',
    headwords: ['gradient'],
    dictionaries: ['Academic English'],
    definition: '梯度；坡度；变化率',
    context: { title: 'Deep Residual Learning for Image Recognition', pageIndex: 4, sentence: 'Residual connections ease gradient flow during optimization.' },
  },
  {
    id: 'sample-neural-network',
    word: 'neural network',
    headwords: ['neural network'],
    dictionaries: ['Academic English'],
    definition: '神经网络',
    context: { title: 'Deep Residual Learning for Image Recognition', pageIndex: 0, sentence: 'Deeper neural networks are more difficult to train.' },
  },
];
const entries = {
  research: '<div class="entry"><h2 class="headword">research</h2><p class="phon">/rɪˈsɜːtʃ/</p><div class="pos-g"><span class="pos">noun</span></div><ol><li><span class="def">a careful study of a subject to discover new facts</span><div class="chn">研究；调查</div><div class="x-g"><span class="x">The results of the research were published.<br><span class="chn">研究结果已经发表。</span></span></div></li></ol><div class="pos-g"><span class="pos">verb</span></div><p class="def">to study something carefully and in detail</p><p class="chn">研究；探讨</p></div>',
  network: '<h2 class="headword">network</h2><p class="phon">/ˈnetwɜːk/</p><div class="pos-g"><span class="pos">noun</span></div><p class="def">a group of connected people or things</p><p class="chn">网络；相互连接的系统</p><div class="x-g"><span class="x">The network connects researchers across the world.<br><span class="chn">这个网络将世界各地的研究者联系起来。</span></span></div>',
  'neural network': '<h2 class="headword">neural network</h2><div class="pos-g"><span class="pos">noun</span></div><p class="def">a computing system with interconnected processing units</p><p class="chn">神经网络</p>'
};
let current, pinned = false, history = ['research'], cursor = 0, refreshSettings;
const notice = text => { document.getElementById('preview-notice').textContent = text; };
function show(word = history[cursor], add = false) {
  if (add) { history = history.slice(0, cursor + 1); history.push(word); cursor++; }
  current?.cleanup?.();
  current?.host.remove();
  current = createCard(document, 0, 0, word, () => { current.cleanup?.(); current.host.remove(); }, {
    onResizeEnd: (width, height) => {
      preferences.set('popupWidth', width);
      preferences.set('popupHeight', height);
      refreshSettings();
      notice(`已调整弹窗尺寸为 ${width}×${height} px（预览）`);
    },
  });
  const card = current;
  card.host.style.cssText = 'all:initial;display:block;position:relative;width:100%;';
  document.getElementById('popup-preview').append(card.host);
  card.pinned = pinned;
  applyAppearance(card, { theme: preferences.get('theme'), fontSize: Number(preferences.get('fontSize')) || 16,
    width: Number(preferences.get('popupWidth')) || 540, height: Number(preferences.get('popupHeight')) || 580 });
  card.host.shadowRoot.querySelector('.card').style.maxWidth = '100%';
  for (const dictionary of dictionaries) { const option = element(document, 'option', dictionary.name); option.value = dictionary.path; card.selector.append(option); }
  card.selector.value = preferences.get('path');
  card.selector.addEventListener('change', () => { preferences.set('path', card.selector.value); show(word); });
  const parsed = queryFromText(word, 'manual') || { text: word, translationText: word, candidates: [] };
  queryControls(document, card, {
    query: parsed, history: { canBack: cursor > 0, canForward: cursor < history.length - 1 },
    onQuery: text => show(text.trim().toLowerCase(), true),
    onHistory: delta => { cursor += delta; show(); }, onPin: value => { pinned = value; },
    onCollect: () => {
      if (!records.some(record => record.word === word)) records.push({ id: word, word, headwords: [word], dictionaries: ['English Learner'], definition: card.body.textContent, context: { title: '界面预览', pageIndex: 0, sentence: '' } });
      card.collectButton.textContent = '已收藏'; card.footer.textContent = '已加入预览中的生词记录'; refreshSettings();
    },
    onNote: () => {
      const modeText = preferences.get('noteMergeMode') === 'separate' ? '独立笔记模式' : '按文献合并模式';
      card.noteButton.textContent = '已写入笔记'; card.footer.textContent = `此预览仅演示笔记状态（${modeText}）；未写入 Zotero`;
    },
    onBrowse: prefix => {
      if (card.sourcePills) { card.sourcePills.hidden = true; card.sourcePills.replaceChildren(); }
      card.setState?.('ready'); card.body.replaceChildren();
      for (const value of Object.keys(entries).filter(value => value.startsWith(prefix.trim()))) {
        const button = element(document, 'button', value); button.type = 'button'; button.className = 'load-more';
        button.addEventListener('click', () => show(value, true)); card.body.append(button);
      }
      if (!card.body.childNodes.length) { card.setState?.('empty'); card.body.textContent = '示例词典中没有该前缀。清空输入后再次浏览词目。'; }
      card.footer.textContent = '示例词典词目';
    }
  });
  const state = document.getElementById('preview-state').value;
  const enabledSources = previewSources.filter(source => source.enabled);
  const mountPills = sourceStates => {
    if (!card.sourcePills) return;
    card.sourcePills.replaceChildren();
    card.sourcePills.hidden = sourceStates.length < 2;
    if (sourceStates.length < 2) return;
    const pills = [];
    for (const { source, status, section } of sourceStates) {
      const pill = element(document, 'button'); pill.type = 'button'; pill.className = 'source-pill';
      pill.dataset.targetSource = source.id; pill.dataset.status = status; pill.title = source.name;
      const dot = element(document, 'span'); dot.className = 'source-pill-dot'; dot.setAttribute('aria-hidden', 'true');
      const name = element(document, 'span', sourceShortName(source)); name.className = 'source-pill-name';
      pill.append(dot, name);
      pill.addEventListener('click', () => {
        for (const other of pills) {
          if (other === pill) other.setAttribute('aria-current', 'true');
          else other.removeAttribute('aria-current');
        }
        section?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      });
      pills.push(pill);
      card.sourcePills.append(pill);
    }
    pills[0]?.setAttribute('aria-current', 'true');
  };
  if (state === 'loading') {
    card.setState?.('loading'); card.body.textContent = '正在查询本地词典…';
    mountPills(enabledSources.map(source => ({ source, status: 'running', section: null })));
  } else if (state === 'error') {
    card.setState?.('error'); card.body.textContent = '词典读取失败。请在设置中检查文件路径，再刷新词典列表。';
    mountPills([]);
  } else if (state === 'empty' || !entries[word]) {
    card.setState?.('empty'); card.body.textContent = `未找到“${word}”。可修改查询词或切换词典。`;
    mountPills([]);
  } else {
    card.setState?.('ready');
    card.body.replaceChildren();
    const sections = enabledSources.map((source, index) => {
      const section = element(document, 'section'); section.className = 'query-source'; section.dataset.sourceId = source.id;
      const heading = element(document, 'h3', source.name);
      const status = element(document, 'p', '已完成'); status.className = 'source-status';
      const content = element(document, 'div');
      if (source.kind === 'online') {
        const translated = element(document, 'p', `示例在线翻译（目标语言：${preferences.get('targetLanguage')}）：${word}`);
        content.append(translated);
      } else if (index === 0) {
        content.append(renderDefinition(document, entries[word]));
      } else {
        content.append(element(document, 'p', `${source.name} 示例词条：${word}`));
      }
      section.append(heading, status, content);
      card.body.append(section);
      return { source, status: 'ready', section };
    });
    if (!sections.length) card.body.textContent = '未启用预览来源，请在设置页勾选来源。';
    mountPills(sections);
    card.collectButton.disabled = false; card.noteButton.disabled = false;
    card.audioButton.disabled = false;
    card.playPreferred = () => {
      const audio = new AudioContext(), oscillator = audio.createOscillator(), gain = audio.createGain();
      gain.gain.value = 0.04; oscillator.connect(gain); gain.connect(audio.destination); oscillator.start(); oscillator.stop(audio.currentTime + 0.12);
      oscillator.onended = () => audio.close(); card.replayButton.disabled = false; card.footer.textContent = '已播放自制提示音';
    };
    card.replay = () => card.playPreferred();
  }
  if (state === 'selection') {
    let lastAttachComment = preferences.get('annotationIncludeComment') === true;
    renderSelectionTools(document, card.selectionTools, {
      color: '#ffd400',
      setColor() {},
      attachComment: lastAttachComment,
      setAttachComment: value => {
        lastAttachComment = Boolean(value);
        preferences.set('annotationIncludeComment', lastAttachComment);
        refreshSettings();
      },
      add: async (_type, _color, options) => {
        lastAttachComment = Boolean(options?.attachComment);
      },
      onStatus: text => {
        card.footer.textContent = text + (lastAttachComment ? '（含释义评论，预览）' : '（预览）');
      },
    });
  }
  const targetLang = preferences.get('targetLanguage');
  const routingHint = preferences.get('smartRouting') ? '长句优先在线' : '按列表顺序';
  const pronounceHint = preferences.get('autoPronounce') ? '自动朗读已开' : '手动朗读';
  card.footer.textContent = `English Learner · 目标 ${targetLang} · ${routingHint} · ${pronounceHint}`;
  card.setDiagnostics(state === 'error' || state === 'empty' ? [{name:'English Learner',group:{status:state === 'error'?'error':'empty'},text:state === 'error'?'示例：词典文件读取失败。':'示例：未找到词条。'}] : []);
}
refreshSettings = mountEnhancements(window, {
  get: key => preferences.get(key), set: (key, value) => { preferences.set(key, value); if (key === 'theme') setTheme(value); else show(); },
  vocabulary: { list: () => records, remove: id => { const index = records.findIndex(record => record.id === id); if (index >= 0) records.splice(index, 1); } },
  sources:()=>previewSources, onSources: next=>{previewSources=next;refreshSettings();show();},
  dictionaries: () => dictionaries.slice(), folders: () => folders.slice(),
  onFolders: () => { if (!folders.includes('/additional-dictionaries')) folders.push('/additional-dictionaries'); },
  onRemoveFolder: path => { folders.splice(folders.indexOf(path), 1); }, onRefresh: () => notice('预览目录列表已刷新。'),
  onOrder: (index, delta) => { const target = index + delta; if (target >= 0 && target < dictionaries.length) [dictionaries[index], dictionaries[target]] = [dictionaries[target], dictionaries[index]]; },
  onResourceOrder: () => {}, onExport: format => notice(`预览包含 ${records.length} 条记录；实际插件可导出 ${format === 'csv' ? 'CSV' : 'Anki TSV'}。`),
  onBackup: () => notice('实际插件会保存设置与生词备份。此预览不访问本机词典文件。'),
  onImport: () => notice('实际插件可选择备份文件。此预览不访问本机词典文件。')
});
function setTheme(theme) {
  preferences.set('theme', theme); document.documentElement.dataset.theme = theme;
  document.getElementById('preview-theme').value = theme; refreshSettings(); show();
}
for (const [id, text] of [['local-mdx-folder', '词典目录：/dictionaries'], ['local-mdx-path', '当前文件：/dictionaries/English.mdx'], ['local-mdx-status', '已找到 3 部示例词典。']]) document.getElementById(id).textContent = text;
document.getElementById('local-mdx-enabled').checked = true;
document.getElementById('local-mdx-click-enabled').checked = true;
document.getElementById('local-mdx-selection-enabled').checked = true;
for (const dictionary of dictionaries) { const option = element(document, 'option', dictionary.name); option.value = dictionary.path; document.getElementById('local-mdx-select').append(option); }
document.getElementById('local-mdx-select').onchange = event => { preferences.set('path', event.target.value); refreshSettings(); show(); };
document.getElementById('settings-preview').addEventListener('click', event => {
  if (event.target.id?.startsWith('local-mdx-') && event.target.tagName === 'BUTTON') notice('此按钮在 Zotero 中打开本地文件选择窗口。');
});
document.getElementById('preview-view').onchange = event => {
  const settings = event.target.value === 'settings';
  document.getElementById('settings-preview').hidden = !settings; document.getElementById('popup-preview').hidden = settings;
  document.getElementById('preview-state-label').hidden = settings; document.getElementById('preview-reopen').hidden = settings;
};
document.getElementById('preview-theme').onchange = event => setTheme(event.target.value);
document.getElementById('preview-state').onchange = () => show();
document.getElementById('preview-reopen').onclick = () => show();
setTheme('light');

/* SPDX-License-Identifier: GPL-3.0-or-later */
import { element } from './render.js';
import { preferencesCSS } from './preferences-appearance.js';
import { validateSources } from './source-settings.js';
import { onlineEngine } from './online-engine-catalog.js';

export function mountEnhancements(win, { get, set, vocabulary, onExport, onBackup, onImport, onResourceOrder, dictionaries, onOrder, onFolders, onRemoveFolder, folders, onRefresh, sources, onSources }) {
  const doc = win.document, host = doc.getElementById('local-mdx-enhancements');
  if (!host) return () => {};
  const container = host.closest('.dictionary-settings') || host;
  container.classList.add('dictionary-settings');
  if (!doc.getElementById('local-dictionary-preferences-style')) {
    const style = element(doc, 'style'); style.id = 'local-dictionary-preferences-style';
    style.textContent = preferencesCSS; container.prepend(style);
  }
  host.replaceChildren();
  const status = element(doc, 'p'); status.setAttribute('role', 'status');
  const fields = new Map();
  const button = (parent, label, action) => {
    const node = element(doc, 'button', label); node.type = 'button';
    node.addEventListener('click', async () => {
      const disabled = node.disabled; node.disabled = true; status.className = ''; status.textContent = '正在处理…';
      try { await action(); status.textContent = '操作完成。'; refresh(); }
      catch (error) { status.className = 'settings-danger'; status.textContent = error.message; }
      finally { node.disabled = disabled; }
    });
    parent.append(node); return node;
  };
  const section = (label, collapsed = false) => {
    const node = element(doc, collapsed ? 'details' : 'section'); node.className = 'settings-section';
    node.append(element(doc, collapsed ? 'summary' : 'h3', label)); host.append(node); return node;
  };
  const actionRow = parent => { const row = element(doc, 'div'); row.className = 'settings-actions'; parent.append(row); return row; };
  const appearance = section('阅读外观与发音');
  const grid = element(doc, 'div'); grid.className = 'settings-grid'; appearance.append(grid);
  const field = (label, key, input, fallback, helper, parent = grid) => {
    const row = element(doc, 'label'); row.className = 'settings-field';
    row.append(element(doc, 'span', label), input);
    if (helper) row.append(element(doc, 'small', helper));
    input.dataset.setting = key; fields.set(key, { input, fallback }); parent.append(row);
  };
  const select = (label, key, options, { parent = grid, boolean = false, helper } = {}) => {
    const input = element(doc, 'select');
    for (const [value, text] of options) { const option = element(doc, 'option', text); option.value = value; input.append(option); }
    input.value = String(get(key) ?? options[0][0]);
    input.addEventListener('change', () => set(key, boolean ? input.value === 'true' : input.value));
    field(label, key, input, options[0][0], helper, parent);
  };
  const number = (label, key, fallback, min, max) => {
    const input = element(doc, 'input'); input.type = 'number'; input.min = min; input.max = max; input.value = get(key) || fallback;
    input.addEventListener('change', () => {
      const value = Number(input.value); if (!Number.isFinite(value)) return;
      input.value = Math.round(Math.max(min, Math.min(max, value))); set(key, Number(input.value));
    });
    field(label, key, input, fallback, `${min}-${max} px`);
  };
  select('主题', 'theme', [['original', '保持词典原样'], ['light', '浅色'], ['dark', '深色阅读']]);
  number('字号', 'fontSize', 16, 12, 28);
  number('弹窗宽度', 'popupWidth', 540, 320, 1000);
  number('弹窗最大高度', 'popupHeight', 580, 240, 1000);
  select('发音按钮优先使用', 'pronunciation', [['first', '词典首个发音'], ['uk', '英式（无法识别时用首个）'], ['us', '美式（无法识别时用首个）']]);
  select('查到词时自动朗读首选发音', 'autoPronounce', [['false', '关闭（手动点击发音）'], ['true', '开启（自动朗读首选发音）']], { boolean: true });
  select('扫描子目录', 'recursive', [['false', '只扫描当前层'], ['true', '递归扫描（最多 8 层）']], { boolean: true });
  const translation = section('查询与翻译');
  const translationGrid = element(doc, 'div'); translationGrid.className = 'settings-grid'; translation.append(translationGrid);
  select('在线翻译目标语言', 'targetLanguage', [
    ['zh-CN', '简体中文 (zh-CN)'],
    ['zh-TW', '繁體中文 (zh-TW)'],
    ['en', 'English (en)'],
    ['ja', '日本語 (ja)'],
    ['ko', '한국어 (ko)'],
    ['fr', 'Français (fr)'],
    ['de', 'Deutsch (de)'],
  ], { parent: translationGrid });
  select('长句自动优先在线翻译', 'smartRouting', [
    ['true', '开启（长句优先在线来源）'],
    ['false', '关闭（按来源顺序查询）'],
  ], { parent: translationGrid, boolean: true, helper: '仅使用已启用的在线来源' });
  select('写入文献笔记方式', 'noteMergeMode', [
    ['merge', '按文献合并到同一生词笔记（推荐）'],
    ['separate', '每次新建独立笔记'],
  ], { parent: translationGrid });
  select('高亮/下划线默认附带释义', 'annotationIncludeComment', [
    ['false', '关闭（仅保存纯批注）'],
    ['true', '开启（将释义/译文写入批注评论）'],
  ], { parent: translationGrid, boolean: true });
  const resourcesSection = section('当前词典的手动 MDD 顺序', true);
  const resources = element(doc, 'div'); resourcesSection.append(resources);
  const sourceSection = sources && onSources ? section('查询来源与顺序') : null;
  const sourceList = sourceSection ? element(doc, 'div') : null;
  if (sourceSection) {
    const sourceHelp = element(doc, 'p', '勾选需要的查询来源，并用上下箭头调整回退与联合查询顺序。当前来源可在上方选择。');
    sourceHelp.className = 'settings-help'; sourceSection.append(sourceHelp, sourceList);
  }
  const dictionarySection = sourceSection ? null : section('词典查询顺序', true);
  const dictionaryList = dictionarySection ? element(doc, 'div') : null;
  if (dictionarySection) dictionarySection.append(dictionaryList);
  const foldersSection = section('词典目录', true);
  const folderList = element(doc, 'div'); foldersSection.append(folderList);
  const folderActions = actionRow(foldersSection);
  button(folderActions, '添加词典目录…', onFolders); button(folderActions, '刷新全部目录', onRefresh);
  const vocabularySection = section('生词记录');
  const vocabularyFilters = element(doc, 'div'); vocabularyFilters.className = 'vocabulary-filters';
  const searchInput = element(doc, 'input');
  searchInput.type = 'search'; searchInput.setAttribute('type', 'search');
  searchInput.placeholder = '搜索单词、释义或文献…';
  searchInput.setAttribute('aria-label', '搜索生词记录');
  searchInput.setAttribute('data-vocab-search', ''); searchInput.dataset.vocabSearch = '';
  const paperSelect = element(doc, 'select');
  paperSelect.setAttribute('aria-label', '按文献筛选生词');
  paperSelect.setAttribute('data-vocab-paper', ''); paperSelect.dataset.vocabPaper = '';
  vocabularyFilters.append(searchInput, paperSelect);
  const records = element(doc, 'div'); vocabularySection.append(vocabularyFilters, records);
  const exports = actionRow(vocabularySection);
  button(exports, '导出 CSV…', () => onExport('csv')); button(exports, '导出 Anki TSV…', () => onExport('anki'));
  const exportHelp = element(doc, 'p', 'Anki TSV 导入时选择制表符分隔，并关闭 HTML 字段解释。'); exportHelp.className = 'settings-help'; vocabularySection.append(exportHelp);
  const migration = section('设置迁移', true), backupActions = actionRow(migration);
  button(backupActions, '备份设置与生词…', onBackup); button(backupActions, '导入备份…', onImport);
  const backupHelp = element(doc, 'p', '备份包含本地路径与生词上下文。'); backupHelp.className = 'settings-help'; migration.append(backupHelp);
  const help = element(doc, 'p', '查询快捷键：Ctrl/⌘+Alt+D。生词只在点击收藏或写入笔记时保存。'); help.className = 'settings-help';
  host.append(help, status);
  const listRow = (parent, name) => {
    const row = element(doc, 'p'); row.className = 'settings-row';
    const main = element(doc, 'span', name + ' '); main.className = 'settings-row-main';
    const actions = element(doc, 'span'); actions.className = 'settings-row-actions'; row.append(main, actions); parent.append(row);
    return { row, main, actions };
  };
  const empty = (parent, text) => { const node = element(doc, 'p', text); node.className = 'settings-empty'; parent.append(node); };
  const ordering = (actions, name, index, length, callback) => {
    for (const [label, delta, disabled] of [['↑', -1, index === 0], ['↓', 1, index === length - 1]]) {
      const node = button(actions, label, () => callback(index, delta)); node.disabled = disabled;
      node.setAttribute('aria-label', (delta < 0 ? '上移 ' : '下移 ') + name);
    }
  };
  const recordPaper = record => (typeof record?.context?.title === 'string' ? record.context.title.trim() : '');
  const matchesVocabulary = (record, needle, paper) => {
    if (paper && recordPaper(record) !== paper) return false;
    if (!needle) return true;
    const values = [
      record.word,
      ...(Array.isArray(record.headwords) ? record.headwords : []),
      record.definition,
      record.context?.title,
      record.context?.sentence,
    ];
    return values.some(value => typeof value === 'string' && value.toLowerCase().includes(needle));
  };
  let signature = '', paperSignature = '', offset = 0, searchQuery = '', selectedPaper = '';
  const onFilterChange = () => {
    const nextQuery = searchInput.value || '';
    const nextPaper = paperSelect.value || '';
    if (nextQuery === searchQuery && nextPaper === selectedPaper) return;
    searchQuery = nextQuery; selectedPaper = nextPaper; offset = 0; refresh();
  };
  searchInput.addEventListener('input', onFilterChange);
  searchInput.addEventListener('search', onFilterChange);
  paperSelect.addEventListener('change', onFilterChange);
  const refresh = () => {
    for (const [key, { input, fallback }] of fields) if (doc.activeElement !== input) input.value = String(get(key) ?? fallback);
    const dicts = dictionaryList ? dictionaries() : [], directories = folders(), config = get('resources') || '{}';
    let sourceRows = [];
    if (sourceList) try { sourceRows = validateSources(sources()); } catch (error) { status.className = 'settings-danger'; status.textContent = error.message; }
    let rows;
    try { rows = vocabulary.list(); } catch (error) { status.textContent = error.message; rows = []; }
    const needle = searchQuery.trim().toLowerCase(), filtering = Boolean(needle || selectedPaper);
    const papers = [], seenPapers = new Set();
    for (const record of rows) {
      const title = recordPaper(record);
      if (title && !seenPapers.has(title)) { seenPapers.add(title); papers.push(title); }
    }
    if (selectedPaper && !seenPapers.has(selectedPaper)) papers.push(selectedPaper);
    const nextPaperSignature = JSON.stringify(papers);
    if (nextPaperSignature !== paperSignature) {
      paperSignature = nextPaperSignature;
      paperSelect.replaceChildren();
      const allOption = element(doc, 'option', '全部文献'); allOption.value = ''; paperSelect.append(allOption);
      for (const title of papers) { const option = element(doc, 'option', title); option.value = title; paperSelect.append(option); }
      paperSelect.value = selectedPaper;
    } else if (doc.activeElement !== paperSelect) {
      paperSelect.value = selectedPaper;
    }
    const filtered = filtering ? rows.filter(record => matchesVocabulary(record, needle, selectedPaper)) : rows;
    offset = Math.max(0, Math.min(offset, Math.max(0, Math.ceil(filtered.length / 20) - 1) * 20));
    const next = JSON.stringify([dicts, directories, config, get('path'), sourceRows, rows, offset, needle, selectedPaper]);
    if (next === signature) return; signature = next;
    resources.replaceChildren();
    let options = {}; try { options = JSON.parse(config)[get('path')] || {}; } catch { status.textContent = '资源设置格式错误。'; }
    const archives = options.extraArchives || [];
    for (const [index, path] of archives.entries()) {
      const name = path.split(/[\\/]/).pop(), { actions, main } = listRow(resources, name); main.title = path;
      ordering(actions, name, index, archives.length, onResourceOrder);
      button(actions, '移除', () => onResourceOrder(index, 0));
    }
    if (!archives.length) empty(resources, '未手动添加 MDD。自动关联的分卷按编号排序。');
    if (sourceList) {
      sourceList.replaceChildren();
      sourceRows.forEach((source, index) => {
        const name = source.name;
        const { main, actions } = listRow(sourceList, '');
        if (source.kind === 'local') main.title = source.path;
        const label = element(doc, 'label'); label.className = 'settings-toggle';
        const checkbox = element(doc, 'input'); checkbox.type = 'checkbox'; checkbox.checked = source.enabled; checkbox.dataset.sourceId = source.id;
        label.append(checkbox, element(doc, 'span', '启用 ' + name));
        if (source.kind === 'online') {
          const disclosure = element(doc, 'small', onlineEngine(source.engineId)?.disclosure || '开启后，查询文本会发送给此在线翻译服务。');
          disclosure.className = 'settings-help'; disclosure.id = 'local-mdx-' + source.engineId + '-disclosure';
          checkbox.setAttribute('aria-describedby', disclosure.id); label.append(disclosure);
        }
        main.replaceChildren(label);
        checkbox.addEventListener('change', async () => {
          checkbox.disabled = true;
          try {
            const next = validateSources(sources()).map(item => item.id === source.id ? { ...item, enabled: checkbox.checked } : item);
            await onSources(next); status.className = ''; status.textContent = '查询来源已更新。'; refresh();
          } catch (error) { checkbox.checked = source.enabled; status.className = 'settings-danger'; status.textContent = error.message; }
          finally { checkbox.disabled = false; }
        });
        ordering(actions, name, index, sourceRows.length, async (_index, delta) => {
          const next = validateSources(sources()), current = next.findIndex(item => item.id === source.id), target = current + delta;
          if (current < 0 || target < 0 || target >= next.length) return;
          [next[current], next[target]] = [next[target], next[current]]; await onSources(next);
        });
      });
      if (!sourceRows.length) empty(sourceList, '还没有可用查询来源。请刷新词典列表。');
    }
    if (dictionaryList) {
      dictionaryList.replaceChildren();
      dicts.forEach((dictionary, index) => {
        const { main, actions } = listRow(dictionaryList, dictionary.name); main.title = dictionary.path;
        ordering(actions, dictionary.name, index, dicts.length, onOrder);
      });
      if (!dicts.length) empty(dictionaryList, '还没有词典。请先选择词典文件或文件夹。');
    }
    folderList.replaceChildren();
    directories.forEach(path => { const { actions } = listRow(folderList, path); button(actions, '从列表移除', () => onRemoveFolder(path)); });
    if (!directories.length) empty(folderList, '还没有词典目录。添加目录后可统一刷新词典列表。');
    records.replaceChildren();
    const countText = filtering
      ? (filtered.length > 20
        ? `匹配 ${filtered.length} / 共 ${rows.length} 条；显示 ${offset + 1}-${Math.min(offset + 20, filtered.length)} 条`
        : `匹配 ${filtered.length} / 共 ${rows.length} 条`)
      : `共 ${rows.length} 条；显示 ${rows.length ? offset + 1 : 0}-${Math.min(offset + 20, rows.length)} 条`;
    const count = element(doc, 'p', countText); count.className = 'settings-count'; records.append(count);
    if (!rows.length) empty(records, '还没有生词。查到释义后点击“收藏”，即可保留单词和文献上下文。');
    else if (!filtered.length) empty(records, '没有匹配的生词记录。可修改搜索词或切换文献筛选。');
    for (const record of filtered.slice(offset, offset + 20)) {
      const { row, main, actions } = listRow(records, ''); main.replaceChildren(element(doc, 'strong', record.word));
      main.append(element(doc, 'small', (record.context?.title || '手动查询') + (record.context?.pageIndex == null ? '' : ` · 第 ${record.context.pageIndex + 1} 页`)));
      row.title = record.definition + '\n' + (record.context?.sentence || '');
      if (record.context?.sourceURL?.startsWith('zotero://open-pdf/')) { const link = element(doc, 'a', '原文'); link.href = record.context.sourceURL; actions.append(link); }
      button(actions, '删除记录', () => vocabulary.remove(record.id)).className = 'settings-danger';
    }
    if (filtered.length > 20) {
      const pagination = actionRow(records);
      const previous = button(pagination, '上一页', () => { offset -= 20; signature = ''; }); previous.disabled = offset === 0;
      const nextPage = button(pagination, '下一页', () => { offset += 20; signature = ''; }); nextPage.disabled = offset + 20 >= filtered.length;
    }
  };
  refresh(); return refresh;
}

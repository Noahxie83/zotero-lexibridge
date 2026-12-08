/* SPDX-License-Identifier: GPL-3.0-or-later */
import { basename, dirname } from './local-path.js';
import { exportVocabulary } from './vocabulary.js';
import { VOCABULARY_MAX_BYTES, VOCABULARY_MAX_ROWS } from './vocabulary-file-store.js';
import { mountEnhancements } from './preferences-panel.js';
import { folderList, scanDirectories, orderedDictionaries } from './directory-library.js';
import { SETTING_KEYS, settingsBackup, validateSettings, relocateSettings } from './settings-backup.js';
import { dictionaryFormat } from './dictionary-formats.js';

export function createPreferencesController(env, { isStopped, getPref, setPref, getSecret, getSecretState, setSecret, getPath, getFolder, getFolders, getMode,
  enabled, clickEnabled, selectionEnabled, integratedMenu, fillSelect, getStatus, getResources, configurations, resourceOptions,
  currentDictionaries, getSources, vocabulary, log, updateUI, setEnabled, selectSource, selectDictionary,
  loadDictionary, scanLibrary, beginLibraryImport, importVocabulary, refreshResources, dismissAll, refreshMenus }) {
  const { Zotero, IOUtils, ChromeUtils } = env;
  const preferenceWindows = new Set(), preferencePanels = new Map();
  const errorText = error => String(error?.message || error);

  function forgetPreferenceWindow(win) {
    preferenceWindows.delete(win);
    preferencePanels.delete(win);
  }

  function onPreferenceUnload(event) {
    forgetPreferenceWindow(event.currentTarget);
  }

  function refreshWindows() {
    for (const win of preferenceWindows) {
      try {
        if (win.closed) { forgetPreferenceWindow(win); continue; }
        const doc = win.document;
        const path = doc.getElementById('local-mdx-path');
        if (!path) { forgetPreferenceWindow(win); continue; }
        path.textContent = getPath() || '未选择词典';
        doc.getElementById('local-mdx-folder').textContent = getFolder() || '未选择文件夹';
        fillSelect(doc.getElementById('local-mdx-select'));
        doc.getElementById('local-mdx-status').textContent = getStatus();
        doc.getElementById('local-mdx-enabled').checked = enabled();
        const clickControl = doc.getElementById('local-mdx-click-enabled'); if (clickControl) clickControl.checked = clickEnabled();
        doc.getElementById('local-mdx-selection-enabled').checked = selectionEnabled();
        doc.getElementById('local-mdx-selection-menu').value = integratedMenu() ? 'integrated' : 'native';
        doc.getElementById('local-mdx-selection-enabled').disabled = !integratedMenu();
        doc.getElementById('local-mdx-mode').value = getMode();
        if (doc.getElementById('local-mdx-word-forms')) doc.getElementById('local-mdx-word-forms').checked = getPref('wordForms') !== false;
        if (doc.getElementById('local-mdx-query-mode')) doc.getElementById('local-mdx-query-mode').value = getPref('queryMode') || 'single';
        const options = resourceOptions();
        doc.getElementById('local-mdx-resource-folder').textContent = options.folder || '使用词典同目录的资源';
        doc.getElementById('local-mdx-extra-mdd').textContent = options.extraArchives?.length ? options.extraArchives.map(basename).join('、') : '未手动添加分卷（同名 MDD 会自动关联）';
        const loadedResources = getResources();
        doc.getElementById('local-mdx-resource-status').textContent = loadedResources ? `已关联 ${loadedResources.archives.length} 个 MDD 文件，按需读取其中资源。` : '查询时自动查找配套 MDD 和文件夹资源。';
        preferencePanels.get(win)?.();
      } catch { forgetPreferenceWindow(win); }
    }
  }

  async function chooseDictionary(parent) {
    const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
    const picker = new FilePicker();
    picker.init(parent || Zotero.getMainWindow(), '选择词典文件夹', picker.modeGetFolder);
    if (await picker.show() !== picker.returnOK || isStopped()) return;
    try { await scanLibrary([...new Set([...getFolders(), picker.file])]); setEnabled(true); }
    catch (e) { log(e); env.Services.prompt.alert(parent, '词译桥', errorText(e)); }
  }

  async function chooseFile(parent) {
    const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
    const picker = new FilePicker();
    picker.init(parent || Zotero.getMainWindow(), '选择本地词典入口文件', picker.modeOpen);
    picker.appendFilter('本地词典（MDX / StarDict / DSL）', '*.mdx; *.ifo; *.dsl; *.dsl.dz');
    if (await picker.show() !== picker.returnOK || isStopped()) return;
    const path = picker.file;
    if (!dictionaryFormat(path)) throw new Error('请选择 .mdx、.ifo、.dsl 或 .dsl.dz。');
    const folder = dirname(path);
    try { await scanLibrary([...new Set([...getFolders(), folder])], path); }
    catch (e) { log(e); env.Services.prompt.alert(parent, '词译桥', errorText(e)); }
  }

  async function chooseResources(parent, type) {
    if (!getPath()) { await chooseFile(parent); if (!getPath()) return; }
    const targetPath = getPath();
    const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
    const picker = new FilePicker();
    picker.init(parent || Zotero.getMainWindow(), type === 'folder' ? '选择当前词典的外置资源文件夹' : '选择额外 MDD 文件或分卷（可多选）', type === 'folder' ? picker.modeGetFolder : picker.modeOpenMultiple);
    if (type !== 'folder') picker.appendFilter('MDD 资源文件', '*.mdd');
    if (await picker.show() !== picker.returnOK || isStopped()) return;
    const config = configurations(), options = config[targetPath] || {};
    if (type === 'folder') options.folder = picker.file;
    else options.extraArchives = [...new Set([...(options.extraArchives || []), ...picker.files])];
    config[targetPath] = options;
    setPref('resources', JSON.stringify(config));
    if (getPath() === targetPath) refreshResources();
  }

  function resetResources() {
    const config = configurations(); delete config[getPath()];
    setPref('resources', JSON.stringify(config)); refreshResources();
  }
  async function pick(parent, title, extension, save = true) {
    const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
    const picker = new FilePicker(); picker.init(parent || Zotero.getMainWindow(), title, save ? picker.modeSave : picker.modeOpen);
    picker.appendFilter(extension.toUpperCase(), '*.' + extension); if (save) picker.defaultString = 'local-dictionary-' + (extension === 'json' ? 'settings' : 'vocabulary') + '.' + extension;
    const response = await picker.show(); if (response !== picker.returnOK && response !== picker.returnReplace) return null; return picker.file;
  }
  async function exportWords(parent, format, { search = '', title = '', uniqueContextKey = false } = {}) {
    await vocabulary.flush?.();
    const filtering = Boolean(search.trim() || title.trim());
    const rows = filtering ? vocabulary.query({ search, title, limit: VOCABULARY_MAX_ROWS }).rows : vocabulary.list();
    if (!rows.length) throw new Error(filtering ? '当前筛选条件下没有可导出的生词记录。' : '还没有生词记录。');
    const path = await pick(parent, '导出生词', format === 'anki' ? 'tsv' : 'csv');
    if (path && !isStopped()) await IOUtils.writeUTF8(path, exportVocabulary(rows, format, { uniqueContextKey }));
  }
  async function backupSettings(parent) {
    const path = await pick(parent, '备份设置与生词', 'json'); if (!path || isStopped()) return;
    await vocabulary.flush?.();
    if (!isStopped()) await IOUtils.writeUTF8(path, settingsBackup(key => key === 'vocabulary' ? JSON.stringify(vocabulary.list()) : getPref(key)));
  }
  async function importSettings(parent) {
    const path = await pick(parent, '导入词译桥备份', 'json', false); if (!path || isStopped()) return;
    // Vocabulary is a JSON string inside the Backup v1 JSON, so its content
    // can grow when it is escaped again.
    const maxBackupBytes = 4 * 1024 * 1024 + 2 * VOCABULARY_MAX_BYTES;
    if ((await IOUtils.stat(path)).size > maxBackupBytes) throw new Error('备份文件超过 36 MiB。');
    let settings = validateSettings(JSON.parse(await IOUtils.readUTF8(path)));
    if (isStopped()) return;
    const libraryKeys = ['path', 'folder', 'directories', 'dictionaryOrder', 'recursive'];
    if (!libraryKeys.some(key => Object.hasOwn(settings, key))) {
      if (settings.vocabulary != null) await importVocabulary(settings.vocabulary);
      if (isStopped()) return;
      for (const [key, value] of Object.entries(settings)) if (key !== 'vocabulary') setPref(key, value);
      refreshMenus();
      refreshResources(); updateUI(); return;
    }
    settings = { ...Object.fromEntries(SETTING_KEYS.filter(key => key !== 'vocabulary').map(key => [key, getPref(key)]).filter(([, value]) => value != null)), ...settings };
    const { selectionEpoch, folderEpoch, cancelled } = beginLibraryImport();
    const replacements = [];
    for (const folder of folderList(settings.directories, settings.folder || '')) {
      if (cancelled()) return;
      let exists = false; try { exists = (await IOUtils.stat(folder)).type === 'directory'; } catch {}
      if (!exists) {
        const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
        const picker = new FilePicker(); picker.init(parent || Zotero.getMainWindow(), '重新定位备份中的词典目录：' + folder, picker.modeGetFolder);
        if (await picker.show() !== picker.returnOK || cancelled()) return;
        replacements.push([folder, picker.file]);
      }
    }
    settings = relocateSettings(settings, replacements);
    const folders = folderList(settings.directories, settings.folder || '');
    const list = orderedDictionaries(await scanDirectories(IOUtils, folders, { recursive: settings.recursive === true, cancelled }), settings.dictionaryOrder);
    const target = list.find(dictionary => dictionary.path === settings.path) || list[0];
    if (cancelled()) return;
    if (folders.length && !target) throw new Error('所选目录未找到支持的词典，导入已取消，保留原设置。');
    if (await selectDictionary(target?.path || '', undefined, { list, folder: folders[0] || '', folders, settings, reload: true, selectionEpoch, folderEpoch })) {
      dismissAll(); updateUI();
    }
  }

  function mountPreferences(win) {
    preferenceWindows.add(win); updateUI();
    if (!preferenceWindows.has(win)) return;
    if (typeof win.addEventListener === 'function') win.addEventListener('unload', onPreferenceUnload, { once: true });
    win.document.getElementById('local-mdx-choose').onclick = () => chooseDictionary(win).catch(log);
    win.document.getElementById('local-mdx-choose-file').onclick = () => chooseFile(win).catch(log);
    win.document.getElementById('local-mdx-refresh').onclick = () => scanLibrary().catch(log);
    win.document.getElementById('local-mdx-select').onchange = event => selectSource(event.target.value).catch(log);
    const clickControl = win.document.getElementById('local-mdx-click-enabled');
    if (clickControl) clickControl.onchange = event => { setPref('clickEnabled', event.target.checked); dismissAll(); updateUI(); };
    win.document.getElementById('local-mdx-enabled').onchange = event => setEnabled(event.target.checked);
    win.document.getElementById('local-mdx-selection-enabled').onchange = event => {
      setPref('selectionEnabled', event.target.checked); dismissAll(); updateUI();
    };
    win.document.getElementById('local-mdx-selection-menu').onchange = event => {
      setPref('selectionMenu', event.target.value); dismissAll();
      refreshMenus();
      updateUI();
    };
    win.document.getElementById('local-mdx-mode').onchange = event => {
      setPref('displayMode', event.target.value); dismissAll(); updateUI();
    };
    for (const [id, key, checkbox] of [['local-mdx-word-forms', 'wordForms', true], ['local-mdx-query-mode', 'queryMode', false]]) {
      const control = win.document.getElementById(id);
      if (control) control.onchange = event => { setPref(key, checkbox ? event.target.checked : event.target.value); dismissAll(); updateUI(); };
    }
    win.document.getElementById('local-mdx-choose-resource-folder').onclick = () => chooseResources(win, 'folder').catch(log);
    win.document.getElementById('local-mdx-choose-mdd').onclick = () => chooseResources(win, 'mdd').catch(log);
    win.document.getElementById('local-mdx-reset-resources').onclick = resetResources;
    if (getPath()) loadDictionary().catch(log);
    preferencePanels.set(win, mountEnhancements(win, {
      get: getPref, getSecret, getSecretState, setSecret, hostLocale: Zotero?.locale,
      set: (key, value) => { setPref(key, value); dismissAll(); },
      sources: getSources, onSources: sources => {
        setPref('sources', JSON.stringify(sources));
        const dictionaries = currentDictionaries();
        const positions = new Map(sources.filter(source => source.kind === 'local').map((source, index) => [source.path, index]));
        dictionaries.sort((a, b) => positions.get(a.path) - positions.get(b.path));
        setPref('dictionaryOrder', JSON.stringify(dictionaries.map(dictionary => dictionary.path)));
        dismissAll(); updateUI();
      },
      vocabulary, onExport: (format, options) => exportWords(win, format, options), onBackup: () => backupSettings(win), onImport: () => importSettings(win),
      dictionaries: () => currentDictionaries().slice(), folders: getFolders, onFolders: () => chooseDictionary(win),
      onRemoveFolder: path => scanLibrary(getFolders().filter(folder => folder !== path)), onRefresh: () => scanLibrary(),
      onOrder: (index, delta) => {
        const dictionaries = currentDictionaries();
        const next = index + delta; if (next < 0 || next >= dictionaries.length) return;
        [dictionaries[index], dictionaries[next]] = [dictionaries[next], dictionaries[index]];
        setPref('dictionaryOrder', JSON.stringify(dictionaries.map(dictionary => dictionary.path)));
        const sources = getSources(), locals = dictionaries.map(dictionary => sources.find(source => source.kind === 'local' && source.path === dictionary.path)); let i = 0;
        setPref('sources', JSON.stringify(sources.map(source => source.kind === 'local' ? locals[i++] : source))); dismissAll(); updateUI();
      },
      onResourceOrder: (index, delta) => {
        const config = configurations(), options = config[getPath()] || {}, archives = (options.extraArchives || []).slice();
        if (!delta) archives.splice(index, 1);
        else if (index + delta >= 0 && index + delta < archives.length) [archives[index], archives[index + delta]] = [archives[index + delta], archives[index]];
        config[getPath()] = { ...options, extraArchives: archives }; setPref('resources', JSON.stringify(config)); refreshResources();
      },
    }));
  }

  function clear() {
    for (const win of preferenceWindows) {
      try { win.removeEventListener?.('unload', onPreferenceUnload); } catch {}
    }
    preferenceWindows.clear();
    preferencePanels.clear();
  }

  return { refreshWindows, clear, mountPreferences, chooseDictionary, chooseFile, chooseResources,
    resetResources, exportWords, backupSettings, importSettings };
}

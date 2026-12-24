/* SPDX-License-Identifier: GPL-3.0-or-later */
import { basename, dirname } from './local-path.js';
import { exportVocabulary } from './vocabulary.js';
import { VOCABULARY_MAX_BYTES, VOCABULARY_MAX_ROWS } from './vocabulary-file-store.js';
import { mountEnhancements } from './preferences-panel.js';
import { folderList, scanDirectories, orderedDictionaries } from './directory-library.js';
import { SETTING_KEYS, settingsBackup, validateSettings, relocateSettings } from './settings-backup.js';
import { dictionaryFormat } from './dictionary-formats.js';
import { createI18n, resolveUiLocale } from './i18n.js';

export function createPreferencesController(env, { isStopped, getPref, setPref, getSecret, getSecretState, setSecret, getPath, getFolder, getFolders, getMode,
  enabled, clickEnabled, selectionEnabled, integratedMenu, fillSelect, getStatus, getResources, configurations, resourceOptions,
  currentDictionaries, getSources, vocabulary, log, updateUI, setEnabled, selectSource, selectDictionary,
  loadDictionary, scanLibrary, beginLibraryImport, importVocabulary, refreshResources, dismissAll, refreshMenus }) {
  const { Zotero, IOUtils, ChromeUtils } = env;
  const preferenceWindows = new Set(), preferencePanels = new Map();
  const errorText = error => String(error?.message || error);
  const activeUi = () => createI18n(resolveUiLocale(getPref('uiLanguage'), Zotero?.locale));
  // Older validators provide display text. Keep their detail in the original error.
  const localizedError = (error, key) => {
    const ui = activeUi();
    if (ui.locale === 'en-US' && (error?.name === 'SyntaxError' || /\p{Script=Han}/u.test(errorText(error)))) {
      return new Error(ui.t(key), { cause: error });
    }
    return error;
  };
  const alertDictionaryError = (parent, error) => {
    log(error);
    env.Services.prompt.alert(parent, activeUi().t('settings-pane-title'), errorText(localizedError(error, 'settings-picker-dictionary-failed')));
  };

  async function statEntry(path, expectedType) {
    if (!path || typeof IOUtils?.stat !== 'function') return { status: 'error' };
    try {
      const info = await IOUtils.stat(path);
      if (expectedType && info?.type !== expectedType) return { status: 'missing' };
      return { status: 'ok', size: typeof info?.size === 'number' ? info.size : undefined };
    } catch (error) {
      const name = String(error?.name || '');
      const code = String(error?.code || '');
      const msg = String(error?.message || error || '');
      if (name === 'NotFoundError' || code === 'ENOENT' || /not\s*found|enoent|no such file|missing/i.test(msg)) {
        return { status: 'missing' };
      }
      return { status: 'error' };
    }
  }

  function hasVolumeNumberIssue(archives) {
    const numbers = [];
    for (const item of archives) {
      const match = /\.(\d+)\.mdd$/i.exec(item.name || '');
      if (match) numbers.push(Number(match[1]));
    }
    if (!numbers.length) return false;
    for (let i = 1; i < numbers.length; i++) {
      if (numbers[i] < numbers[i - 1]) return true;
    }
    const unique = [...new Set(numbers)].sort((a, b) => a - b);
    if (unique[0] > 1) return true;
    for (let i = 1; i < unique.length; i++) {
      if (unique[i] !== unique[i - 1] + 1) return true;
    }
    return false;
  }

  async function inspectResources() {
    const mdxPath = getPath();
    if (!mdxPath) {
      return { hasDictionary: false, dictionary: null, folders: [], archives: [], hintCodes: ['no-dictionary'] };
    }
    const format = dictionaryFormat(mdxPath) || 'unknown';
    const dictStat = await statEntry(mdxPath, 'regular');
    const options = resourceOptions() || {};
    const root = dirname(mdxPath);
    const companionPath = /\.ifo$/i.test(mdxPath)
      ? root + '/res'
      : /\.dsl(?:\.dz)?$/i.test(mdxPath)
        ? mdxPath.replace(/\.dz$/i, '') + '.files'
        : '';

    const candidateFolders = [];
    const seenFolders = new Set();
    const pushFolder = (folderPath, kind, optional = false) => {
      if (!folderPath) return;
      const key = folderPath.replace(/\\/g, '/').replace(/\/+$/, '');
      if (seenFolders.has(key)) return;
      seenFolders.add(key);
      candidateFolders.push({ path: folderPath, kind, optional });
    };
    if (options.folder) pushFolder(options.folder, 'external', false);
    if (companionPath) pushFolder(companionPath, 'companion', true);
    if (root) pushFolder(root, 'dictionary', false);

    const folders = [];
    const readableFolders = [];
    for (const candidate of candidateFolders) {
      const result = await statEntry(candidate.path, 'directory');
      if (candidate.optional && result.status === 'missing') continue;
      folders.push({
        kind: candidate.kind,
        label: candidate.kind === 'companion' ? basename(candidate.path) : '',
        order: folders.length + 1,
        status: result.status,
      });
      if (result.status === 'ok') readableFolders.push(candidate.path);
    }

    const autoMatches = [];
    if (/\.mdx$/i.test(mdxPath) && typeof IOUtils?.getChildren === 'function') {
      const stem = basename(mdxPath).replace(/\.mdx$/i, '');
      const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pattern = new RegExp('^' + escaped + '(?:\\.(\\d+))?\\.mdd$', 'i');
      for (const dir of readableFolders) {
        let children;
        try { children = await IOUtils.getChildren(dir); }
        catch { continue; }
        for (const child of children || []) {
          const match = basename(child).match(pattern);
          if (match) autoMatches.push({ path: child, number: match[1] ? Number(match[1]) : -1 });
        }
      }
      autoMatches.sort((a, b) => a.number - b.number);
    }

    const extraArchives = Array.isArray(options.extraArchives) ? options.extraArchives : [];
    const extraSet = new Set(extraArchives);
    const loaded = getResources();
    const loadedArchives = loaded?.mdxPath === mdxPath && Array.isArray(loaded.archives) ? loaded.archives : [];
    const orderedArchiveEntries = [];
    const seenArchives = new Set();
    const addArchive = (archivePath, origin) => {
      if (!archivePath || seenArchives.has(archivePath)) return;
      seenArchives.add(archivePath);
      orderedArchiveEntries.push({ path: archivePath, origin });
    };
    for (const item of autoMatches) addArchive(item.path, 'auto');
    for (const archivePath of loadedArchives) addArchive(archivePath, extraSet.has(archivePath) ? 'manual' : 'auto');
    for (const archivePath of extraArchives) addArchive(archivePath, 'manual');

    const archives = [];
    for (const entry of orderedArchiveEntries) {
      const result = await statEntry(entry.path, 'regular');
      archives.push({
        name: basename(entry.path),
        origin: entry.origin,
        order: archives.length + 1,
        status: result.status,
        size: result.size,
      });
    }

    const hintCodes = [];
    if (dictStat.status === 'missing') hintCodes.push('dictionary-missing');
    else if (dictStat.status === 'error') hintCodes.push('dictionary-error');
    if (folders.some(item => item.kind === 'external' && item.status !== 'ok')) hintCodes.push('missing-external-folder');
    if (archives.some(item => item.status === 'missing' || item.status === 'error')) hintCodes.push('missing-archive');
    if (format.toLowerCase() === 'mdx' && archives.length === 0) hintCodes.push('no-mdd-found');
    if (hasVolumeNumberIssue(archives)) hintCodes.push('volume-order');
    if (!hintCodes.length) hintCodes.push('all-ok');

    return {
      hasDictionary: true,
      dictionary: { name: basename(mdxPath), format, status: dictStat.status, size: dictStat.size },
      folders,
      archives,
      hintCodes,
    };
  }

  function forgetPreferenceWindow(win) {
    preferenceWindows.delete(win);
    preferencePanels.delete(win);
  }

  function onPreferenceUnload(event) {
    forgetPreferenceWindow(event.currentTarget);
  }

  function refreshWindows() {
    const ui = activeUi(), isEn = ui.locale === 'en-US';
    for (const win of preferenceWindows) {
      try {
        if (win.closed) { forgetPreferenceWindow(win); continue; }
        const doc = win.document;
        const path = doc.getElementById('local-mdx-path');
        if (!path) { forgetPreferenceWindow(win); continue; }
        path.textContent = getPath() || ui.t('settings-no-dictionary');
        doc.getElementById('local-mdx-folder').textContent = getFolder() || ui.t('settings-no-folder');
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
        doc.getElementById('local-mdx-resource-folder').textContent = options.folder || ui.t('settings-resource-folder-default');
        doc.getElementById('local-mdx-extra-mdd').textContent = options.extraArchives?.length ? options.extraArchives.map(basename).join(isEn ? ', ' : '、') : ui.t('settings-extra-mdd-empty');
        const loadedResources = getResources();
        doc.getElementById('local-mdx-resource-status').textContent = loadedResources
          ? ui.t('settings-resource-status-loaded', { count: loadedResources.archives.length })
          : ui.t('settings-resource-status-auto');
        preferencePanels.get(win)?.();
      } catch { forgetPreferenceWindow(win); }
    }
  }

  async function chooseDictionary(parent) {
    const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
    const picker = new FilePicker();
    picker.init(parent || Zotero.getMainWindow(), activeUi().t('settings-picker-dictionary-folder'), picker.modeGetFolder);
    if (await picker.show() !== picker.returnOK || isStopped()) return;
    try { await scanLibrary([...new Set([...getFolders(), picker.file])]); setEnabled(true); }
    catch (error) { alertDictionaryError(parent, error); }
  }

  async function chooseFile(parent) {
    const { t } = activeUi();
    const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
    const picker = new FilePicker();
    picker.init(parent || Zotero.getMainWindow(), t('settings-picker-dictionary-file'), picker.modeOpen);
    picker.appendFilter(t('settings-picker-filter-dictionary'), '*.mdx; *.ifo; *.dsl; *.dsl.dz');
    if (await picker.show() !== picker.returnOK || isStopped()) return;
    const path = picker.file;
    if (!dictionaryFormat(path)) throw new Error(activeUi().t('settings-picker-invalid-dictionary'));
    const folder = dirname(path);
    try { await scanLibrary([...new Set([...getFolders(), folder])], path); }
    catch (error) { alertDictionaryError(parent, error); }
  }

  async function chooseResources(parent, type) {
    if (!getPath()) { await chooseFile(parent); if (!getPath()) return; }
    const targetPath = getPath();
    const { t } = activeUi();
    const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
    const picker = new FilePicker();
    const folder = type === 'folder';
    picker.init(parent || Zotero.getMainWindow(), t(folder ? 'settings-picker-resource-folder' : 'settings-picker-mdd'), folder ? picker.modeGetFolder : picker.modeOpenMultiple);
    if (!folder) picker.appendFilter(t('settings-picker-filter-mdd'), '*.mdd');
    if (await picker.show() !== picker.returnOK || isStopped()) return;
    const config = configurations(), options = config[targetPath] || {};
    if (folder) options.folder = picker.file;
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
    const { t } = activeUi();
    const { FilePicker } = ChromeUtils.importESModule('chrome://zotero/content/modules/filePicker.mjs');
    const picker = new FilePicker(); picker.init(parent || Zotero.getMainWindow(), t(title), save ? picker.modeSave : picker.modeOpen);
    picker.appendFilter(t('settings-picker-filter-' + extension), '*.' + extension);
    if (save) picker.defaultString = 'local-dictionary-' + (extension === 'json' ? 'settings' : 'vocabulary') + '.' + extension;
    const response = await picker.show(); if (response !== picker.returnOK && response !== picker.returnReplace) return null; return picker.file;
  }
  async function exportWords(parent, format, { search = '', title = '', uniqueContextKey = false } = {}) {
    const filtering = Boolean(search.trim() || title.trim());
    let rows;
    try {
      await vocabulary.flush?.();
      rows = filtering ? vocabulary.query({ search, title, limit: VOCABULARY_MAX_ROWS }).rows : vocabulary.list();
    } catch (error) {
      throw localizedError(error, 'settings-export-vocabulary-failed');
    }
    if (!rows.length) throw new Error(activeUi().t(filtering ? 'settings-export-no-matches' : 'settings-export-empty'));
    const path = await pick(parent, 'settings-picker-export-vocabulary', format === 'anki' ? 'tsv' : 'csv');
    if (path && !isStopped()) await IOUtils.writeUTF8(path, exportVocabulary(rows, format, { uniqueContextKey, i18n: activeUi() }));
  }
  async function backupSettings(parent) {
    const path = await pick(parent, 'settings-picker-backup', 'json'); if (!path || isStopped()) return;
    try {
      await vocabulary.flush?.();
      if (!isStopped()) await IOUtils.writeUTF8(path, settingsBackup(key => key === 'vocabulary' ? JSON.stringify(vocabulary.list()) : getPref(key)));
    } catch (error) {
      throw localizedError(error, 'settings-backup-failed');
    }
  }
  async function importSettings(parent) {
    const path = await pick(parent, 'settings-picker-import', 'json', false); if (!path || isStopped()) return;
    // Vocabulary is a JSON string inside the Backup v1 JSON, so its content
    // can grow when it is escaped again.
    const maxBackupBytes = 4 * 1024 * 1024 + 2 * VOCABULARY_MAX_BYTES;
    if ((await IOUtils.stat(path)).size > maxBackupBytes) throw new Error(activeUi().t('settings-import-too-large'));
    const contents = await IOUtils.readUTF8(path);
    let settings;
    try { settings = validateSettings(JSON.parse(contents)); }
    catch (error) { throw localizedError(error, 'settings-import-invalid-backup'); }
    if (isStopped()) return;
    const libraryKeys = ['path', 'folder', 'directories', 'dictionaryOrder', 'recursive'];
    if (!libraryKeys.some(key => Object.hasOwn(settings, key))) {
      if (settings.vocabulary != null) {
        try { await importVocabulary(settings.vocabulary); }
        catch (error) { throw localizedError(error, 'settings-import-vocabulary-failed'); }
      }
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
        const picker = new FilePicker();
        picker.init(parent || Zotero.getMainWindow(), activeUi().t('settings-picker-relocate-folder', { folder }), picker.modeGetFolder);
        if (await picker.show() !== picker.returnOK || cancelled()) return;
        replacements.push([folder, picker.file]);
      }
    }
    try {
      settings = relocateSettings(settings, replacements);
      const folders = folderList(settings.directories, settings.folder || '');
      const list = orderedDictionaries(await scanDirectories(IOUtils, folders, { recursive: settings.recursive === true, cancelled }), settings.dictionaryOrder);
      const target = list.find(dictionary => dictionary.path === settings.path) || list[0];
      if (cancelled()) return;
      if (folders.length && !target) throw new Error(activeUi().t('settings-import-no-dictionaries'));
      if (await selectDictionary(target?.path || '', undefined, { list, folder: folders[0] || '', folders, settings, reload: true, selectionEpoch, folderEpoch })) {
        dismissAll(); updateUI();
      }
    } catch (error) {
      throw localizedError(error, 'settings-import-dictionary-failed');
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
      set: (key, value) => { setPref(key, value); if (key !== 'theme') dismissAll(); if (key === 'uiLanguage') refreshWindows(); },
      onInspectResources: () => inspectResources(),
      onCopyText: text => {
        if (typeof Zotero?.Utilities?.Internal?.copyTextToClipboard === 'function') {
          Zotero.Utilities.Internal.copyTextToClipboard(text);
          return;
        }
        if (typeof win.navigator?.clipboard?.writeText === 'function') {
          return win.navigator.clipboard.writeText(text);
        }
        throw new Error(activeUi().t('settings-resource-summary-copy-failed'));
      },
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
    resetResources, inspectResources, exportWords, backupSettings, importSettings };
}

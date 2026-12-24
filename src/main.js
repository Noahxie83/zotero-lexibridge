/* SPDX-License-Identifier: GPL-3.0-or-later */
import { DictionaryPool } from './dictionary-pool.js';
import { element } from './render.js';
import { LocalResources, MAX_RESOURCE, ResourceCancelledError } from './resources.js';
import { createOnlineTranslator } from './online-translators.js';
import { resolveSources } from './source-settings.js';
import { sourcePlainName } from './online-engine-catalog.js';
import { basename, dirname } from './local-path.js';
import { ResourcePool } from './resource-pool.js';
import { mergeVocabularyRows, VocabularyStore } from './vocabulary.js';
import { FileVocabularyStore, parseVocabularyPayload } from './vocabulary-file-store.js';
import { folderList, scanDirectories, orderedDictionaries } from './directory-library.js';
import { SETTING_KEYS } from './settings-backup.js';
import { createReaderSessions } from './reader-session.js';
import { createPopupController } from './popup-controller.js';
import { createPreferencesController } from './preferences-controller.js';
import { setSpeexLoader } from './speex.js';
import { createI18n, resolveUiLocale } from './i18n.js';

export function createApp(env, pluginID) {
  const { Zotero, IOUtils, Cu, PathUtils } = env;
  if (typeof env.loadAsset === 'function') setSpeexLoader(() => env.loadAsset('content/speex-decoder.wasm'));
  const pref = 'localMDXClick.';
  const secretKey = 'aiApiKey';
  const secretEndpointKey = 'aiApiKeyEndpoint';
  const isPrivate = key => key === secretKey || key === secretEndpointKey;
  const getPref = key => !isPrivate(key) ? Zotero.Prefs.get(pref + key) : undefined;
  const uiLocale = () => resolveUiLocale(getPref('uiLanguage'), Zotero?.locale);
  const activeUi = () => createI18n(uiLocale());
  const setPref = (key, value) => { if (!isPrivate(key)) Zotero.Prefs.set(pref + key, value); };
  const getSecret = key => key === secretKey ? Zotero.Prefs.get(pref + key) : undefined;
  const getSecretState = key => {
    const value = getSecret(key);
    if (typeof value !== 'string' || !value.trim()) return 'none';
    return Zotero.Prefs.get(pref + secretEndpointKey) === getPref('aiEndpoint') ? 'bound' : 'unbound';
  };
  const bindSecretEndpoint = () => {
    // Restoring an endpoint from a backup must not send the existing key to that endpoint.
    const key = getSecret(secretKey);
    const endpoint = typeof key === 'string' && key.trim() ? getPref('aiEndpoint') || '' : '';
    if (Zotero.Prefs.get(pref + secretEndpointKey) !== endpoint) Zotero.Prefs.set(pref + secretEndpointKey, endpoint);
  };
  const setSecret = (key, value) => {
    if (key !== secretKey || typeof value !== 'string') return;
    Zotero.Prefs.set(pref + key, value);
    bindSecretEndpoint();
  };
  const getAiConfig = () => {
    const endpoint = getPref('aiEndpoint');
    const apiKey = getSecretState(secretKey) === 'bound' ? getSecret(secretKey) : '';
    return { endpoint, model: getPref('aiModel'), apiKey };
  };
  let stopped = false, timer, dictionaryPromise, dictionaryPath, generation = 0, folderEpoch = 0;
  let dictionaries = [], loadedDictionary, loadedResources, deferredPath;
  let status = ui => ui.t('dictionary-status-unselected');
  let selectionEpoch = 0, writingPopupSize = false;
  const dictionaryPool = new DictionaryPool(IOUtils, 6);
  const resourcePool = new ResourcePool(openResources);
  // The resource settings each cached source was opened with.
  const resourceSettings = new Map();
  const preferenceObservers = [];
  const dataDir = Zotero.DataDirectory?.dir;
  const fileVocabulary = !!dataDir && ['writeUTF8', 'readUTF8', 'makeDirectory'].every(key => typeof IOUtils?.[key] === 'function');
  const readVocabularyPref = () => getPref('vocabulary');
  const vocabulary = fileVocabulary
    ? new FileVocabularyStore({ dataDir, IOUtils, PathUtils, legacyRead: readVocabularyPref, legacyClear: () => setPref('vocabulary', '[]') })
    : new VocabularyStore({ read: readVocabularyPref, write: value => setPref('vocabulary', value) });
  const getPath = () => getPref('path') || '';
  const getFolder = () => getPref('folder') || '';
  const getFolders = () => folderList(getPref('directories'), getFolder());
  const enabled = () => getPref('enabled') !== false;
  const clickEnabled = () => getPref('clickEnabled') !== false;
  const getSources = () => resolveSources(getPref('sources'), dictionaries);
  const selectedSource = resolvedSources => {
    const sources = Array.isArray(resolvedSources) ? resolvedSources : getSources();
    const preferredId = getPref('selectedSource');
    const byId = sources.find(source => source.id === preferredId && source.enabled);
    if (byId) return byId;
    const preferredPath = getPath();
    return sources.find(source => source.kind === 'local' && source.path === preferredPath && source.enabled)
      || sources.find(source => source.enabled);
  };
  const translate = createOnlineTranslator(Zotero, { getAiConfig });
  const selectionEnabled = () => getPref('selectionEnabled') !== false;
  const integratedMenu = () => getPref('selectionMenu') !== 'native';
  const errorText = e => String(e?.message || e);
  const failureStatus = (key, error, hint) => {
    const detail = errorText(error);
    return ui => ui.t(key, { error: ui.locale === 'en-US' && /\p{Script=Han}/u.test(detail) ? ui.t(hint) : detail });
  };
  const getStatus = () => status(activeUi());
  const log = e => Zotero.logError(e);
  const getMode = () => getPref('displayMode') === 'text' ? 'text' : 'original';
  const configurations = () => {
    try { return JSON.parse(getPref('resources') || '{}'); } catch { return {}; }
  };
  const resourceOptions = () => configurations()[getPath()] || {};
  const resourceSignature = (path, config = configurations()) => JSON.stringify(config[path] || {});

  const isStopped = () => stopped;
  const readers = createReaderSessions({
    Zotero, Cu, isStopped, enabled, clickEnabled, selectionEnabled, integratedMenu, getPref, getSources, fillSelect,
    chooseDictionary: parent => preferences.chooseDictionary(parent), setEnabled, selectSource, log,
    createPopup: session => createPopupController({
      ...session, Zotero, Cu, getPref, setPref, savePopupSize, getSources, selectedSource, selectSource, fillSelect,
      dictionaryPool, resourcePool, translate, vocabulary, getMode, log,
    }),
  });
  const preferences = createPreferencesController(env, {
    isStopped, getPref, setPref, getSecret, getSecretState, setSecret, getPath, getFolder, getFolders, getMode, enabled, clickEnabled, selectionEnabled, integratedMenu,
    fillSelect, getStatus, getResources: () => loadedResources, configurations, resourceOptions,
    currentDictionaries: () => dictionaries, getSources, vocabulary, log, updateUI, setEnabled, selectSource, selectDictionary,
    loadDictionary, scanLibrary, beginLibraryImport, importVocabulary, refreshResources, dismissAll, refreshMenus: readers.refreshMenus,
  });

  function updateUI() {
    readers.refreshToolbar();
    preferences.refreshWindows();
  }

  function beginLibraryImport() {
    const selection = ++selectionEpoch, folder = ++folderEpoch;
    return { selectionEpoch: selection, folderEpoch: folder,
      cancelled: () => stopped || selection !== selectionEpoch || folder !== folderEpoch };
  }

  async function importVocabulary(payload, cancelled = isStopped) {
    if (fileVocabulary) await vocabulary.ready();
    if (cancelled()) return;
    const rows = parseVocabularyPayload(payload);
    if (fileVocabulary) await vocabulary.importRows(rows);
    else vocabulary.save(mergeVocabularyRows(rows, vocabulary.list()));
  }

  function savePopupSize(width, height) {
    writingPopupSize = true;
    try {
      if (getPref('popupWidth') !== width) setPref('popupWidth', width);
      if (getPref('popupHeight') !== height) setPref('popupHeight', height);
    } finally { writingPopupSize = false; }
  }

  function fillSelect(select) {
    const sources = getSources().filter(source => source.enabled);
    const locale = uiLocale();
    const signature = JSON.stringify([locale, sources]);
    if (select.dataset.list !== signature) {
      const ui = createI18n(locale), { t } = ui;
      select.replaceChildren();
      for (const source of sources) {
        const suffix = t(source.kind === 'online' ? 'source-kind-experimental' : 'source-kind-local');
        const option = element(select.ownerDocument, 'option', sourcePlainName(source, ui) + ' · ' + suffix);
        option.value = source.id; select.append(option);
      }
      if (!sources.length) select.append(element(select.ownerDocument, 'option', t('source-enable-first')));
      select.dataset.list = signature;
    }
    select.value = selectedSource(sources)?.id || '';
    select.disabled = !sources.length;
  }

  async function selectSource(id, keepSession) {
    const epoch = ++selectionEpoch;
    const source = getSources().find(source => source.id === id && source.enabled);
    if (!source) throw new Error(activeUi().t('source-unavailable'));
    if (source.kind === 'local' && !await selectDictionary(source.path, keepSession, { selectionEpoch: epoch })) return false;
    if (stopped || epoch !== selectionEpoch) return false;
    setPref('selectedSource', id);
    readers.closeOthers(keepSession);
    updateUI(); return true;
  }

  function loadResources(path = getPath()) { return resourcePool.load(path); }
  async function openResources(path, closed = () => false) {
    const guard = () => { if (stopped || closed()) throw new ResourceCancelledError('词典或资源配置已变更。'); };
    const config = configurations();
    resourceSettings.set(path, resourceSignature(path, config));
    const fs = {
      dirname, basename, guard,
      list: async path => { guard(); const result = await IOUtils.getChildren(path); guard(); return result; },
      stat: async path => { guard(); const result = await IOUtils.stat(path); guard(); return result; },
      source: async path => {
        guard(); const stat = await IOUtils.stat(path); guard();
        if (stat.type !== 'regular') throw new Error('资源包不是可读取的文件。');
        return { size: stat.size, mtime: stat.lastModified, read: async (offset, length) => { guard(); const result = await IOUtils.read(path, { offset, maxBytes: length }); guard(); return result; } };
      },
      readFile: async path => {
        guard(); const stat = await IOUtils.stat(path); guard();
        if (stat.type !== 'regular' || stat.size > MAX_RESOURCE) throw new Error('资源文件过大或无法读取。');
        const result = await IOUtils.read(path, { maxBytes: MAX_RESOURCE }); guard(); return result;
      },
    };
    const resources = await LocalResources.open({ mdxPath: path, ...(config[path] || {}), fs });
    try { guard(); } catch (error) { resources.close(); throw error; }
    if (path === getPath()) loadedResources = resources;
    updateUI(); return resources;
  }

  async function loadDictionary() {
    const path = getPath();
    if (!path) throw new Error(activeUi().t('dictionary-choose-first'));
    if (dictionaryPromise && dictionaryPath === path) return dictionaryPromise;
    dictionaryPath = path;
    const token = generation;
    status = ui => ui.t('dictionary-status-indexing');
    updateUI();
    const pending = (async () => {
      const result = await dictionaryPool.load(path);
      if (!stopped && token === generation && dictionaryPath === path) {
        loadedDictionary = result;
        const count = result.count ?? result.stats?.entries ?? '';
        status = ui => ui.t('dictionary-status-ready', { count });
        updateUI();
      }
      return result;
    })();
    dictionaryPromise = pending;
    pending.catch(e => {
      if (!stopped && dictionaryPromise === pending) {
        dictionaryPromise = undefined;
        status = failureStatus('dictionary-status-read-failed', e, 'dictionary-check-file');
        updateUI();
      }
    });
    return pending;
  }

  // Startup lists dictionaries without opening one. The first lookup, or an
  // idle moment, builds the index and then replaces the provisional status.
  const dictionaryReady = ({ stats: { format }, count }) => ui => ui.t('dictionary-status-ready-format', { format, count });
  const isDeferred = path => !stopped && path === deferredPath && path === getPath();
  dictionaryPool.onOpened = (path, dictionary) => {
    if (!isDeferred(path)) return;
    deferredPath = undefined; loadedDictionary = dictionary;
    status = dictionaryReady(dictionary);
    updateUI();
  };
  dictionaryPool.onOpenFailed = (path, error) => {
    if (!isDeferred(path)) return;
    status = failureStatus('dictionary-status-read-failed', error, 'dictionary-check-file');
    updateUI();
  };
  function openWhenIdle() {
    if (selectedSource()?.kind !== 'local') return;
    Zotero.getMainWindow?.()?.requestIdleCallback?.(() => {
      if (deferredPath && isDeferred(deferredPath)) void loadDictionary().catch(log);
    });
  }

  function dismissAll() { readers.closeOthers(); }
  function setEnabled(value) {
    setPref('enabled', !!value);
    if (!value) dismissAll();
    readers.refreshMenus();
    updateUI();
  }

  async function selectDictionary(path, keepSession, options = {}) {
    const list = options.list || dictionaries;
    if (path && !list.some(d => d.path === path)) throw new Error(activeUi().t('dictionary-refresh-first'));
    const epoch = options.selectionEpoch ?? ++selectionEpoch;
    let prepared;
    try {
      if (path && !options.defer) {
        status = ui => ui.t('dictionary-status-validating');
        updateUI();
        prepared = await dictionaryPool.load(path, { reload: !!options.reload });
      }
    } catch (error) {
      if (!stopped && epoch === selectionEpoch) {
        status = failureStatus('dictionary-status-switch-failed', error, 'dictionary-check-file');
        updateUI();
      }
      throw error;
    }
    const cancelled = () => stopped || epoch !== selectionEpoch || (options.folderEpoch != null && options.folderEpoch !== folderEpoch);
    if (cancelled()) return false;
    if (options.settings?.vocabulary != null) await importVocabulary(options.settings.vocabulary, cancelled);
    if (cancelled()) return false;
    generation++;
    dictionaryPool.activePath = path;
    if (options.settings) for (const [key, value] of Object.entries(options.settings)) if (key !== 'vocabulary') setPref(key, value);
    loadedDictionary = prepared;
    deferredPath = path && !prepared ? path : undefined;
    dictionaryPromise = prepared ? Promise.resolve(prepared) : undefined; dictionaryPath = path || undefined;
    if (options.list) dictionaries = options.list;
    const sources = getSources(); setPref('sources', JSON.stringify(sources));
    const selected = sources.find(source => source.kind === 'local' && source.path === path && source.enabled);
    if (selected && (!options.list || !sources.some(source => source.enabled && source.id === getPref('selectedSource')))) setPref('selectedSource', selected.id);
    if (options.folder != null) setPref('folder', options.folder);
    if (options.folders) setPref('directories', JSON.stringify(options.folders));
    setPref('path', path || '');
    // An explicit refresh rereads every file. Switching keeps opened sources.
    invalidateResources({ all: !!options.reload });
    readers.closeOthers(keepSession);
    if (options.settings) readers.refreshMenus();
    if (prepared) status = dictionaryReady(prepared);
    else if (path) {
      const format = list.find(item => item.path === path).format || 'MDX';
      status = ui => ui.t('dictionary-status-listed', { format, count: list.length });
    } else {
      status = ui => ui.t('dictionary-status-no-supported-files');
    }
    updateUI();
    return true;
  }

  // Close only sources whose settings changed, unless the caller asks for more.
  function invalidateResources({ all = false, path } = {}) {
    const config = configurations();
    for (const [key, signature] of [...resourceSettings]) {
      if (!all && key !== path && resourcePool.entries.has(key) && signature === resourceSignature(key, config)) continue;
      resourcePool.invalidate(key); resourceSettings.delete(key);
    }
    loadedResources = resourcePool.peek(getPath());
  }

  function refreshResources() {
    invalidateResources({ path: getPath() }); dismissAll(); updateUI();
  }

  async function scanFolder(folder = getFolder(), preferredPath = getPath(), options) {
    return scanLibrary(folder ? [folder] : [], preferredPath, options);
  }
  async function scanLibrary(folders = getFolders(), preferredPath = getPath(), { defer = false } = {}) {
    const epoch = ++folderEpoch;
    status = ui => ui.t('dictionary-status-scanning');
    updateUI();
    const tooManyFolders = folders?.length > 32;
    try {
      if (tooManyFolders) throw new Error(activeUi().t('dictionary-folder-limit'));
      const found = orderedDictionaries(await scanDirectories(IOUtils, folders, { recursive: getPref('recursive') === true, cancelled: () => stopped || epoch !== folderEpoch }), getPref('dictionaryOrder'));
      if (stopped || epoch !== folderEpoch) return dictionaries.slice();
      const next = found.find(d => d.path === preferredPath) || found[0];
      // Refresh invalidates an index too: the same file may have been replaced.
      await selectDictionary(next?.path || '', undefined, { list: found, folder: folders[0] || '', folders, folderEpoch: epoch, reload: true, defer });
      return dictionaries.slice();
    } catch (e) {
      if (!stopped && epoch === folderEpoch) {
        // Nothing was committed before a complete scan. Keep the last valid
        // folder, list, selected MDX and its index when a new scan fails.
        status = tooManyFolders
          ? ui => ui.t('dictionary-status-folder-failed', { error: ui.t('dictionary-folder-limit') })
          : failureStatus('dictionary-status-folder-failed', e, 'dictionary-check-folder');
        updateUI();
      }
      throw e;
    }
  }

  return {
    async start() {
      if (fileVocabulary) await vocabulary.init().catch(log);
      if (stopped) return;
      if (getSecret(secretKey) && !Zotero.Prefs.get(pref + secretEndpointKey)) bindSecretEndpoint();
      if (Zotero.Prefs.registerObserver) for (const key of [...SETTING_KEYS, secretKey]) if (!['vocabulary', 'annotationColor', 'annotationIncludeComment', 'noteMergeMode'].includes(key)) {
        preferenceObservers.push(Zotero.Prefs.registerObserver(pref + key, () => {
          if (key === secretKey) bindSecretEndpoint();
          if (writingPopupSize && (key === 'popupWidth' || key === 'popupHeight')) return;
          // Recolour open popups in place so their results stay.
          if (key === 'theme') { readers.refreshTheme(); preferences.refreshWindows(); return; }
          readers.cancelQueries();
          if (!enabled()) dismissAll();
          if (key === 'uiLanguage') updateUI();
        }));
      }
      await Zotero.PreferencePanes.register({ pluginID, id: 'local-mdx-click-preferences', label: activeUi().t('settings-pane-title'), src: 'content/preferences.xhtml' });
      Zotero.Reader.registerEventListener('renderToolbar', readers.toolbar, pluginID);
      timer = env.setInterval(readers.scanReaders, 1000);
      readers.scanReaders();
      if (getFolders().length) await scanLibrary(undefined, undefined, { defer: true }).catch(log);
      else if (getPath()) {
        // Preserve a configuration from an earlier single-file build.
        const path = getPath();
        await scanFolder(dirname(path), path, { defer: true }).catch(log);
      }
      if (!stopped) openWhenIdle();
    },
    stop() {
      stopped = true;
      for (const observer of preferenceObservers.splice(0)) Zotero.Prefs.unregisterObserver(observer);
      generation++; folderEpoch++; selectionEpoch++; dictionaryPool.clear();
      env.clearInterval(timer);
      Zotero.Reader.unregisterEventListener('renderToolbar', readers.toolbar);
      readers.clear(); preferences.clear();
      loadedDictionary?.clearCache(); loadedDictionary = undefined;
      resourcePool.clear(); resourceSettings.clear(); loadedResources = undefined; dictionaryPromise = undefined;
      if (fileVocabulary) return vocabulary.flush().catch(log);
    },
    mountPreferences: preferences.mountPreferences,
    loadDictionary, loadResources, chooseDictionary: preferences.chooseDictionary, chooseFile: preferences.chooseFile,
    chooseResources: preferences.chooseResources, resetResources: preferences.resetResources, scanReaders: readers.scanReaders,
    scanFolder, selectDictionary, vocabulary, scanLibrary,
    exportWords: preferences.exportWords, backupSettings: preferences.backupSettings, importSettings: preferences.importSettings,
    queryReader: readers.queryReader, getDictionaries: () => dictionaries.slice(), getPath, getSources, selectSource,
  };
}

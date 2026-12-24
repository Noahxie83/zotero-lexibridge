/* SPDX-License-Identifier: GPL-3.0-or-later */
import { element } from './render.js';
import { preferencesCSS } from './preferences-appearance.js';
import { validateSources } from './source-settings.js';
import { onlineEngineDisclosure, sourceDisplayName } from './online-engine-catalog.js';
import { appearanceSettings, effectiveTheme, watchSystemTheme } from './appearance-settings.js';
import { validateAiEndpoint, validateAiModel } from './ai-translate.js';
import { createI18n, resolveUiLocale } from './i18n.js';

const DEFAULT_OLLAMA_ENDPOINT = 'http://127.0.0.1:11434/v1/chat/completions';
const CONTROL_CHARS = /\p{Cc}/u;
const VOCABULARY_PAGE_SIZE = 20;
const VOCABULARY_SEARCH_DELAY = 140;

const SETTING_GROUPS = ['lookup', 'sources', 'appearance', 'vocabulary', 'advanced'];
// The page supplies three sections and the resource details, in this order.
const STATIC_GROUPS = ['lookup', 'sources', 'lookup'];

const safeBasename = value => String(value || '').split(/[\\/]/).filter(Boolean).pop() || '';
const tagNameOf = node => String(node?.localName || node?.tagName || '').replace(/^html:/i, '').toLowerCase();

function findAncestorByTag(node, tag) {
  for (let current = node?.parentNode; current; current = current.parentNode) {
    if (tagNameOf(current) === tag) return current;
  }
  return null;
}

function findDescendantsByTag(root, tag) {
  const matched = [];
  const walk = parent => {
    for (const child of parent?.children || []) {
      if (tagNameOf(child) === tag) matched.push(child);
      walk(child);
    }
  };
  walk(root);
  return matched;
}

function inferDictionaryFormat(path) {
  const lower = String(path || '').toLowerCase();
  if (lower.endsWith('.mdx')) return 'MDX';
  if (lower.endsWith('.ifo')) return 'StarDict';
  if (lower.endsWith('.dsl') || lower.endsWith('.dsl.dz')) return 'DSL';
  return 'unknown';
}

export function sanitizeDiagnosticText(text) {
  return String(text || '')
    .replace(/[A-Za-z]:[\\/][^\s,;()[\]'"<>|]+/g, '[redacted-path]')
    .replace(/\\\\[^\s\\]+\\[^\s,;()[\]'"<>|]+/g, '[redacted-path]')
    .replace(/(^|[\s(:：=])\/(?:[^/\s,:：;()[\]'"<>|]+\/)+[^/\s,:：;()[\]'"<>|]*/g, '$1[redacted-path]');
}

function hasVolumeNumberIssue(archives) {
  const numbers = [];
  for (const item of archives || []) {
    const match = /\.(\d+)\.mdd$/i.exec(item?.name || '');
    if (match) numbers.push(Number(match[1]));
  }
  if (!numbers.length) return false;
  for (let i = 1; i < numbers.length; i++) {
    if (numbers[i] < numbers[i - 1]) return true;
  }
  const unique = [...new Set(numbers)].sort((a, b) => a - b);
  const start = unique[0];
  if (start > 1) return true;
  for (let i = 1; i < unique.length; i++) {
    if (unique[i] !== unique[i - 1] + 1) return true;
  }
  return false;
}

function normalizeResourceReport(raw) {
  if (!raw || raw.hasDictionary === false || !raw.dictionary) {
    return {
      hasDictionary: false,
      dictionary: null,
      folders: [],
      archives: [],
      hintCodes: Array.isArray(raw?.hintCodes) && raw.hintCodes.length ? [...new Set(raw.hintCodes)] : ['no-dictionary'],
      hints: Array.isArray(raw?.hints) ? raw.hints.map(sanitizeDiagnosticText).filter(Boolean) : [],
    };
  }
  const folders = (Array.isArray(raw.folders) ? raw.folders : []).map((item, index) => ({
    kind: item?.kind === 'external' || item?.kind === 'companion' ? item.kind : 'dictionary',
    label: item?.kind === 'companion' ? safeBasename(item?.label || '') : '',
    order: Number.isInteger(item?.order) ? item.order : index + 1,
    status: ['ok', 'missing', 'error', 'configured'].includes(item?.status) ? item.status : 'error',
  }));
  const archives = (Array.isArray(raw.archives) ? raw.archives : []).map((item, index) => ({
    name: safeBasename(item?.name || ''),
    origin: item?.origin === 'auto' ? 'auto' : 'manual',
    order: Number.isInteger(item?.order) ? item.order : index + 1,
    status: ['ok', 'missing', 'error', 'configured'].includes(item?.status) ? item.status : 'error',
  }));
  return {
    hasDictionary: true,
    dictionary: {
      name: safeBasename(raw.dictionary.name || ''),
      format: String(raw.dictionary.format || 'unknown'),
      status: ['ok', 'missing', 'error', 'configured'].includes(raw.dictionary.status) ? raw.dictionary.status : 'error',
    },
    folders,
    archives,
    hintCodes: Array.isArray(raw.hintCodes) ? [...new Set(raw.hintCodes)] : [],
    hints: Array.isArray(raw.hints) ? raw.hints.map(sanitizeDiagnosticText).filter(Boolean) : [],
  };
}

function folderDisplayLabel(folder, ui) {
  if (folder.kind === 'external') return ui.t('settings-resource-folder-external');
  if (folder.kind === 'companion') {
    const base = ui.t('settings-resource-folder-companion');
    return folder.label ? `${base} (${folder.label})` : base;
  }
  return ui.t('settings-resource-folder-dictionary');
}

function resourceStatusLabel(status, ui) {
  return ui.t('settings-resource-status-' + (['ok', 'missing', 'error', 'configured'].includes(status) ? status : 'error'));
}

function resourceHintText(code, ui) {
  const key = 'settings-resource-hint-' + code;
  const text = ui.t(key);
  return text === key ? '' : text;
}

export function formatResourceDiagnosticsSummary(report, ui) {
  const normalized = normalizeResourceReport(report);
  const { t } = ui, isEn = ui.locale === 'en-US';
  const sep = isEn ? ': ' : '：';
  const lines = [t('settings-resource-summary-title')];
  if (!normalized.hasDictionary || !normalized.dictionary) {
    lines.push(`${t('settings-resource-report-dictionary')}${sep}${t('settings-no-dictionary')}`);
  } else {
    const dict = normalized.dictionary;
    lines.push(`${t('settings-resource-report-dictionary')}${sep}${dict.name} [${dict.format}] - ${resourceStatusLabel(dict.status, ui)}`);
    lines.push(`${t('settings-resource-report-folders')}${sep}`);
    if (normalized.folders.length) {
      for (const folder of normalized.folders) {
        lines.push(`  ${folder.order}. ${folderDisplayLabel(folder, ui)} - ${resourceStatusLabel(folder.status, ui)}`);
      }
    } else {
      lines.push(`  - ${t('settings-resource-report-none')}`);
    }
    lines.push(`${t('settings-resource-report-archives')}${sep}`);
    if (normalized.archives.length) {
      for (const archive of normalized.archives) {
        const origin = t(archive.origin === 'auto' ? 'settings-resource-origin-auto' : 'settings-resource-origin-manual');
        const originTag = isEn ? ` (${origin})` : `（${origin}）`;
        lines.push(`  ${archive.order}. ${archive.name}${originTag} - ${resourceStatusLabel(archive.status, ui)}`);
      }
    } else {
      lines.push(`  - ${t('settings-resource-report-none')}`);
    }
  }
  const notes = [
    ...normalized.hintCodes.map(code => resourceHintText(code, ui)).filter(Boolean),
    ...normalized.hints,
  ];
  if (notes.length) {
    lines.push(`${t('settings-resource-report-hints')}${sep}`);
    for (const note of notes) lines.push(`  - ${note}`);
  }
  return sanitizeDiagnosticText(lines.join('\n'));
}

function setLabelText(control, text) {
  const label = control?.closest?.('label') || findAncestorByTag(control, 'label');
  if (!label?.childNodes) return;
  for (const node of [...label.childNodes]) {
    if (node.nodeType === 3 && node.nodeValue?.trim()) { node.nodeValue = text; return; }
  }
}

function setOptionTexts(select, entries) {
  if (!select) return;
  const queried = select.querySelectorAll ? [...select.querySelectorAll('option')] : [];
  const options = queried.length ? queried : findDescendantsByTag(select, 'option');
  for (const [value, text] of entries) {
    const option = options.find(item => item.value === value);
    if (option) option.textContent = text;
  }
}

export function mountEnhancements(win, { get, set, getSecret, getSecretState, setSecret, vocabulary, onExport, onBackup, onImport, onResourceOrder, onInspectResources, onCopyText, dictionaries, onOrder, onFolders, onRemoveFolder, folders, onRefresh, sources, onSources, i18n, hostLocale }) {
  const doc = win.document, host = doc.getElementById('local-mdx-enhancements');
  if (!host) return () => {};
  const container = host.closest('.dictionary-settings') || host;
  container.classList.add('dictionary-settings');
  if (!doc.getElementById('local-dictionary-preferences-style')) {
    const style = element(doc, 'style'); style.id = 'local-dictionary-preferences-style';
    style.textContent = preferencesCSS; container.prepend(style);
  }
  const hasClass = (node, name) => String(node?.className || '').split(/\s+/).includes(name);
  // A second mount finds the page's own sections inside the previous groups.
  for (const node of [...findDescendantsByTag(host, 'section'), ...findDescendantsByTag(host, 'details')]) {
    if (node.dataset?.settingsStatic) container.insertBefore(node, host);
  }
  const staticNodes = container === host ? [] : [...container.children].filter(node => hasClass(node, 'settings-section'));
  const staticSections = staticNodes.filter(node => tagNameOf(node) === 'section');
  const staticDetails = staticNodes.find(node => tagNameOf(node) === 'details');
  host.replaceChildren();
  const resolveI18n = () => {
    if (typeof i18n === 'function') return i18n();
    const pref = get('uiLanguage');
    if (i18n && pref !== 'zh-CN' && pref !== 'en-US') return i18n;
    return createI18n(resolveUiLocale(pref, hostLocale));
  };
  let ui = resolveI18n();
  const textOf = (value, current = ui) => typeof value === 'function' ? value(current) : value;
  const localizers = [];
  const registerLocalizer = fn => { localizers.push(fn); fn(ui); };
  const status = element(doc, 'p'); status.setAttribute('role', 'status');
  let statusResolver = null;
  let statusLocale = ui.locale;
  const clearStatus = () => {
    statusResolver = null;
    statusLocale = ui.locale;
    status.className = '';
    status.textContent = '';
  };
  const setStatus = (resolverOrText, { danger = false, active = resolveI18n() } = {}) => {
    status.className = danger ? 'settings-danger' : '';
    if (typeof resolverOrText === 'function') {
      statusResolver = resolverOrText;
      statusLocale = active.locale;
      status.textContent = resolverOrText(active);
      return;
    }
    statusResolver = null;
    statusLocale = active.locale;
    status.textContent = String(resolverOrText ?? '');
  };
  const fields = new Map();
  const button = (parent, label, action, onAfter) => {
    const node = element(doc, 'button', textOf(label)); node.type = 'button';
    if (typeof label === 'function') registerLocalizer(current => { node.textContent = label(current); });
    node.addEventListener('click', async () => {
      const disabled = node.disabled; node.disabled = true;
      setStatus(current => current.t('settings-working'));
      try { await action(); setStatus(current => current.t('settings-done')); (onAfter || refresh)(); }
      catch (error) { setStatus(error?.message || '', { danger: true }); }
      finally { node.disabled = disabled; }
    });
    parent.append(node); return node;
  };
  const toolbar = element(doc, 'div'); toolbar.className = 'settings-toolbar';
  const nav = element(doc, 'nav'); nav.className = 'settings-nav';
  registerLocalizer(current => { nav.setAttribute('aria-label', current.t('settings-nav')); });
  // Results of an action stay in view beside the navigation.
  toolbar.append(nav, status); host.append(toolbar);
  const groups = new Map(), links = new Map();
  let chosenGroup;
  const markActive = name => {
    for (const [key, link] of links) {
      if (key === name) link.setAttribute('aria-current', 'true');
      else link.removeAttribute?.('aria-current');
    }
  };
  for (const name of SETTING_GROUPS) {
    const label = current => current.t('settings-group-' + name);
    const group = element(doc, 'div'); group.className = 'settings-group'; group.id = 'local-mdx-group-' + name;
    const title = element(doc, 'h2'); title.className = 'settings-group-title'; group.append(title);
    const link = element(doc, 'button'); link.type = 'button'; link.setAttribute('data-settings-nav', name);
    registerLocalizer(current => { title.textContent = label(current); link.textContent = label(current); });
    link.addEventListener('click', () => {
      chosenGroup = name; markActive(name);
      const reduced = !!win.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      group.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
    });
    nav.append(link); host.append(group);
    groups.set(name, group); links.set(name, link);
  }
  markActive(SETTING_GROUPS[0]);
  const releaseChoice = () => { chosenGroup = undefined; };
  // The innermost scrolling box around the panel. A page outside it, or a list
  // inside it, can reach its own end without the settings being at theirs.
  let panelScroller;
  const trackScroll = event => {
    if (!toolbar.isConnected) {
      doc.removeEventListener?.('scroll', trackScroll, true);
      for (const type of ['scrollend', 'wheel']) doc.removeEventListener?.(type, releaseChoice, true);
      return;
    }
    // The last groups may be too short to reach the top, so keep a clicked one.
    if (chosenGroup) return;
    const scroller = event.target?.scrollHeight ? event.target : doc.scrollingElement;
    if (scroller?.contains?.(toolbar) === false) return;
    if (!panelScroller?.contains?.(toolbar) || panelScroller.contains(scroller)) panelScroller = scroller;
    if (scroller !== panelScroller) return;
    const line = toolbar.getBoundingClientRect().bottom + 32;
    let active = SETTING_GROUPS[0];
    for (const [name, group] of groups) if (group.getBoundingClientRect().top <= line) active = name;
    const atEnd = scroller?.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
    markActive(atEnd ? SETTING_GROUPS.at(-1) : active);
  };
  doc.addEventListener?.('scroll', trackScroll, true);
  for (const type of ['scrollend', 'wheel']) doc.addEventListener?.(type, releaseChoice, { capture: true, passive: true });
  for (const [index, node] of staticSections.entries()) {
    node.dataset.settingsStatic = 'true';
    groups.get(node.getAttribute?.('data-settings-group') || STATIC_GROUPS[index] || 'advanced').append(node);
  }
  if (staticDetails) { staticDetails.dataset.settingsStatic = 'true'; groups.get('advanced').append(staticDetails); }
  const section = (group, label, collapsed = false) => {
    const node = element(doc, collapsed ? 'details' : 'section'); node.className = 'settings-section';
    const heading = element(doc, collapsed ? 'summary' : 'h3', textOf(label));
    if (typeof label === 'function') registerLocalizer(current => { heading.textContent = label(current); });
    node.append(heading); groups.get(group).append(node); return node;
  };
  const actionRow = parent => { const row = element(doc, 'div'); row.className = 'settings-actions'; parent.append(row); return row; };
  const localizedText = (tag, resolver, className) => {
    const node = element(doc, tag, resolver(ui));
    if (className) node.className = className;
    registerLocalizer(current => { node.textContent = resolver(current); });
    return node;
  };
  const appearance = section('appearance', current => current.t('settings-appearance'));
  const preview = element(doc, 'div'); preview.className = 'appearance-preview'; preview.setAttribute('role', 'group');
  const grid = element(doc, 'div'); grid.className = 'settings-grid'; appearance.append(preview, grid);
  const field = (label, key, input, fallback, helper, parent = grid) => {
    const row = element(doc, 'label'); row.className = 'settings-field';
    const labelNode = element(doc, 'span', textOf(label));
    if (typeof label === 'function') registerLocalizer(current => { labelNode.textContent = label(current); });
    row.append(labelNode, input);
    if (helper) {
      const helperNode = element(doc, 'small', textOf(helper));
      if (typeof helper === 'function') registerLocalizer(current => { helperNode.textContent = helper(current); });
      row.append(helperNode);
    }
    input.dataset.setting = key; fields.set(key, { input, fallback }); parent.append(row);
    return row;
  };
  const checkbox = (label, key, fallback, { parent = grid, helper } = {}) => {
    const row = element(doc, 'label'); row.className = 'settings-toggle';
    const input = element(doc, 'input'); input.type = 'checkbox'; input.setAttribute('type', 'checkbox');
    input.dataset.setting = key; input.checked = get(key) ?? fallback;
    input.addEventListener('change', () => set(key, Boolean(input.checked)));
    const text = element(doc, 'span'); text.append(localizedText('span', label));
    if (helper) text.append(localizedText('small', helper));
    row.append(input, text); parent.append(row);
    fields.set(key, { input, fallback, checkbox: true });
    return input;
  };
  const select = (label, key, options, { parent = grid, helper, onChange } = {}) => {
    const input = element(doc, 'select');
    const optionNodes = options.map(([value, text]) => {
      const option = element(doc, 'option', textOf(text));
      option.value = value;
      input.append(option);
      return [option, text];
    });
    if (optionNodes.some(([, text]) => typeof text === 'function')) {
      registerLocalizer(current => {
        for (const [option, text] of optionNodes) if (typeof text === 'function') option.textContent = text(current);
      });
    }
    input.value = String(get(key) ?? options[0][0]);
    input.addEventListener('change', () => {
      set(key, input.value);
      onChange?.(input.value);
    });
    field(label, key, input, options[0][0], helper, parent);
    return input;
  };
  const number = (label, key, fallback, min, max) => {
    const input = element(doc, 'input'); input.type = 'number'; input.min = min; input.max = max; input.value = get(key) || fallback;
    input.addEventListener('change', () => {
      const value = Number(input.value); if (!Number.isFinite(value)) return;
      input.value = Math.round(Math.max(min, Math.min(max, value))); set(key, Number(input.value));
    });
    field(label, key, input, fallback, `${min}-${max} px`);
    input.addEventListener('input', () => syncPreview());
    input.addEventListener('change', () => syncPreview());
    return input;
  };
  select(current => current.t('settings-ui-language'), 'uiLanguage', [
    ['auto', current => current.t('settings-ui-language-auto')],
    ['zh-CN', current => current.t('settings-ui-language-zh-cn')],
    ['en-US', current => current.t('settings-ui-language-en-us')],
  ], { onChange: () => refresh() });
  const themeInput = select(current => current.t('settings-theme'), 'theme', [
    ['auto', current => current.t('settings-theme-auto')],
    ['original', current => current.t('settings-theme-original')],
    ['light', current => current.t('settings-theme-light')],
    ['dark', current => current.t('settings-theme-dark')],
  ], { onChange: () => syncPreview() });
  const sizeInputs = {
    fontSize: number(current => current.t('settings-font-size'), 'fontSize', 16, 12, 28),
    popupWidth: number(current => current.t('settings-popup-width'), 'popupWidth', 540, 320, 1000),
    popupHeight: number(current => current.t('settings-popup-height'), 'popupHeight', 580, 240, 1000),
  };
  registerLocalizer(current => { preview.setAttribute('aria-label', current.t('settings-preview')); });
  const previewBar = element(doc, 'div'); previewBar.className = 'preview-bar';
  const previewSize = element(doc, 'span');
  previewBar.append(localizedText('strong', current => current.t('popup-title')), previewSize);
  const previewPage = element(doc, 'div'); previewPage.className = 'preview-page';
  const previewWord = element(doc, 'p'); previewWord.className = 'preview-word';
  const phonetic = element(doc, 'span', '/rɪˈsɜːtʃ/'); phonetic.className = 'preview-phonetic';
  previewWord.append(element(doc, 'strong', 'research'), phonetic);
  const example = element(doc, 'p', 'The results of the research were published.'); example.className = 'preview-example';
  previewPage.append(previewWord, localizedText('p', current => current.t('settings-preview-part'), 'preview-part'),
    localizedText('p', current => current.t('settings-preview-definition')), example);
  preview.append(previewBar, previewPage);
  // Reads the controls, so the preview follows typing before a value is saved.
  const syncPreview = () => {
    const shown = appearanceSettings(key => key === 'theme' ? themeInput.value : sizeInputs[key].value);
    preview.dataset.theme = shown.theme;
    preview.dataset.effective = effectiveTheme(shown.theme, win);
    preview.dataset.mode = get('displayMode') === 'text' ? 'text' : 'original';
    preview.style.maxWidth = shown.width + 'px';
    previewPage.style.fontSize = shown.fontSize + 'px';
    previewSize.textContent = ui.t('settings-preview-size', { width: shown.width, height: shown.height });
  };
  watchSystemTheme(win, syncPreview);
  select(current => current.t('settings-pronunciation'), 'pronunciation', [
    ['first', current => current.t('settings-pronunciation-first')],
    ['uk', current => current.t('settings-pronunciation-uk')],
    ['us', current => current.t('settings-pronunciation-us')],
  ]);
  checkbox(current => current.t('settings-auto-pronounce'), 'autoPronounce', false, { parent: appearance });
  const translation = section('lookup', current => current.t('settings-translation'));
  const translationGrid = element(doc, 'div'); translationGrid.className = 'settings-grid'; translation.append(translationGrid);
  select(current => current.t('settings-target-language'), 'targetLanguage', [
    ['zh-CN', '简体中文 (zh-CN)'],
    ['zh-TW', '繁體中文 (zh-TW)'],
    ['en', 'English (en)'],
    ['ja', '日本語 (ja)'],
    ['ko', '한국어 (ko)'],
    ['fr', 'Français (fr)'],
    ['de', 'Deutsch (de)'],
  ], { parent: translationGrid });
  checkbox(current => current.t('settings-smart-routing'), 'smartRouting', true, {
    parent: translation,
    helper: current => current.locale === 'en-US' ? 'Uses enabled online sources only' : '仅使用已启用的在线来源',
  });
  const aiSection = section('sources', current => current.t('settings-ai'));
  const aiGrid = element(doc, 'div'); aiGrid.className = 'settings-grid'; aiSection.append(aiGrid);
  const endpointInput = element(doc, 'input');
  endpointInput.type = 'url'; endpointInput.setAttribute('type', 'url');
  endpointInput.placeholder = DEFAULT_OLLAMA_ENDPOINT;
  endpointInput.spellcheck = false;
  endpointInput.addEventListener('change', () => {
    const active = resolveI18n();
    const value = endpointInput.value.trim();
    if (!validateAiEndpoint(value)) {
      endpointInput.setAttribute('aria-invalid', 'true');
      setStatus(current => current.locale === 'en-US'
        ? 'Invalid AI endpoint URL. Use https:// or a local loopback address (http://localhost, http://127.0.0.1, or http://[::1]) without embedded credentials.'
        : 'AI 接口地址无效：仅支持 https:// 或本机地址（http://localhost / http://127.0.0.1 / http://[::1]），且不能包含用户名或密码。', { danger: true, active });
      return;
    }
    endpointInput.removeAttribute?.('aria-invalid');
    endpointInput.value = value;
    clearStatus();
    set('aiEndpoint', value);
    syncSecretState(active);
  });
  const endpointRow = field(current => current.t('settings-ai-endpoint'), 'aiEndpoint', endpointInput, '', undefined, aiGrid);
  endpointRow.classList?.add?.('settings-field-wide');
  const modelInput = element(doc, 'input');
  modelInput.type = 'text'; modelInput.setAttribute('type', 'text');
  modelInput.placeholder = 'qwen2.5:7b / gpt-4o-mini / deepseek-chat';
  modelInput.maxLength = 128; modelInput.spellcheck = false;
  modelInput.addEventListener('change', () => {
    const active = resolveI18n();
    const value = modelInput.value.trim();
    if (!validateAiModel(value)) {
      modelInput.setAttribute('aria-invalid', 'true');
      setStatus(current => current.locale === 'en-US'
        ? 'Invalid AI model name. Use up to 128 characters without control characters.'
        : 'AI 模型名称无效：最多 128 个字符，不能包含控制字符。', { danger: true, active });
      return;
    }
    modelInput.removeAttribute?.('aria-invalid');
    modelInput.value = value;
    clearStatus();
    set('aiModel', value);
  });
  field(current => current.t('settings-ai-model'), 'aiModel', modelInput, '', undefined, aiGrid);
  const aiPresetActions = actionRow(aiSection);
  const ollamaButton = localizedText('button', current => current.t('settings-ai-use-ollama'));
  ollamaButton.type = 'button'; ollamaButton.setAttribute('data-ai-preset', 'ollama');
  ollamaButton.addEventListener('click', () => {
    const active = resolveI18n();
    endpointInput.value = DEFAULT_OLLAMA_ENDPOINT;
    endpointInput.removeAttribute?.('aria-invalid');
    set('aiEndpoint', DEFAULT_OLLAMA_ENDPOINT);
    syncSecretState(active);
    setStatus(current => current.locale === 'en-US'
      ? 'Filled the local Ollama endpoint URL. Enter a model name.'
      : '已填入本地 Ollama 接口地址，请填写模型名称。', { active });
    modelInput.focus?.();
  });
  aiPresetActions.append(ollamaButton);
  const keyField = element(doc, 'div'); keyField.className = 'settings-field';
  const keyLabel = localizedText('label', current => current.t('settings-ai-key'));
  const keyControls = element(doc, 'div'); keyControls.className = 'ai-key-controls';
  const keyInput = element(doc, 'input');
  keyInput.type = 'password'; keyInput.setAttribute('type', 'password');
  keyInput.setAttribute('data-ai-api-key', ''); keyInput.dataset.aiApiKey = '';
  keyInput.autocomplete = 'off'; keyInput.spellcheck = false;
  registerLocalizer(current => { keyInput.setAttribute('aria-label', current.t('settings-ai-key')); });
  const saveKeyButton = localizedText('button', current => current.t('settings-ai-save-key'));
  saveKeyButton.type = 'button'; saveKeyButton.setAttribute('data-ai-save-key', '');
  const clearKeyButton = localizedText('button', current => current.t('settings-ai-clear-key'));
  clearKeyButton.type = 'button'; clearKeyButton.setAttribute('data-ai-clear-key', '');
  const keyStatus = element(doc, 'small'); keyStatus.setAttribute('data-ai-key-status', '');
  const keyPrivacy = localizedText('p', current => current.t('settings-ai-key-privacy'), 'settings-help');
  const hasSavedSecret = () => {
    try { const current = getSecret?.('aiApiKey'); return typeof current === 'string' && current.trim().length > 0; }
    catch { return false; }
  };
  const syncSecretState = (active = ui) => {
    const state = getSecretState?.('aiApiKey') ?? (hasSavedSecret() ? 'bound' : 'none');
    const saved = state !== 'none', isEn = active.locale === 'en-US';
    keyInput.placeholder = saved
      ? (isEn ? 'Saved locally (enter a new key to replace)' : '已保存在本机（输入新密钥可覆盖）')
      : (isEn ? 'Optional for local Ollama' : '本地 Ollama 可留空');
    keyStatus.textContent = active.t('settings-ai-key-status-' + state);
  };
  saveKeyButton.addEventListener('click', async () => {
    const active = resolveI18n();
    const value = keyInput.value.trim();
    if (!value) {
      setStatus(current => current.locale === 'en-US'
        ? 'Enter an API key, or select Clear API key to remove the saved key.'
        : '请输入 API 密钥，或点击“清除密钥”移除已保存密钥。', { danger: true, active });
      return;
    }
    if (CONTROL_CHARS.test(value)) {
      setStatus(current => current.locale === 'en-US'
        ? 'The API key cannot contain control characters.'
        : 'API 密钥不能包含控制字符。', { danger: true, active });
      return;
    }
    try {
      await setSecret?.('aiApiKey', value);
      keyInput.value = '';
      syncSecretState(active);
      setStatus(current => current.locale === 'en-US' ? 'API key saved locally.' : 'API 密钥已保存在本机。', { active });
    } catch {
      setStatus(current => current.locale === 'en-US' ? 'Failed to save API key.' : '保存 API 密钥失败。', { danger: true, active });
    }
  });
  clearKeyButton.addEventListener('click', async () => {
    const active = resolveI18n();
    try {
      await setSecret?.('aiApiKey', '');
      keyInput.value = '';
      syncSecretState(active);
      setStatus(current => current.locale === 'en-US' ? 'Cleared the locally saved API key.' : '已清除本机保存的 API 密钥。', { active });
    } catch {
      setStatus(current => current.locale === 'en-US' ? 'Failed to clear API key.' : '清除 API 密钥失败。', { danger: true, active });
    }
  });
  keyControls.append(keyInput, saveKeyButton, clearKeyButton);
  keyField.append(keyLabel, keyControls, keyStatus);
  aiSection.append(keyField, keyPrivacy);
  const resourcesSection = section('advanced', current => current.t('settings-resource-order'), true);
  const resources = element(doc, 'div'); resourcesSection.append(resources);
  const resourceInspectActions = actionRow(resourcesSection);
  const resourceReport = element(doc, 'div');
  resourceReport.className = 'resource-inspect-report';
  resourceReport.setAttribute('data-resource-report', '');
  resourceReport.hidden = true;
  let lastResourceReport = null, lastResourceKey = '';
  const fallbackInspectResources = () => {
    const path = get('path') || '';
    if (!path) return { hasDictionary: false, dictionary: null, folders: [], archives: [], hintCodes: ['no-dictionary'] };
    let options = {};
    try { options = JSON.parse(get('resources') || '{}')[path] || {}; } catch {}
    const folderRows = [];
    if (options.folder) folderRows.push({ kind: 'external', order: 1, status: 'configured' });
    folderRows.push({ kind: 'dictionary', order: folderRows.length + 1, status: 'configured' });
    const archiveRows = (Array.isArray(options.extraArchives) ? options.extraArchives : []).map((item, index) => ({
      name: safeBasename(item), origin: 'manual', order: index + 1, status: 'configured',
    }));
    const hintCodes = ['fallback-preview'];
    if (hasVolumeNumberIssue(archiveRows)) hintCodes.push('volume-order');
    return {
      hasDictionary: true,
      dictionary: { name: safeBasename(path), format: inferDictionaryFormat(path), status: 'configured' },
      folders: folderRows,
      archives: archiveRows,
      hintCodes,
    };
  };
  const renderResourceReport = (active = ui) => {
    if (!lastResourceReport) {
      resourceReport.hidden = true;
      resourceReport.replaceChildren();
      copySummaryButton.hidden = true;
      return;
    }
    const { t } = active, isEn = active.locale === 'en-US';
    const sep = isEn ? ': ' : '：';
    resourceReport.hidden = false;
    copySummaryButton.hidden = false;
    resourceReport.replaceChildren();
    const title = element(doc, 'p', t('settings-resource-summary-title'));
    title.className = 'settings-count';
    resourceReport.append(title);
    if (!lastResourceReport.hasDictionary || !lastResourceReport.dictionary) {
      empty(resourceReport, t('settings-resource-hint-no-dictionary'));
    } else {
      const dict = lastResourceReport.dictionary;
      const dictRow = listRow(resourceReport, '');
      dictRow.main.replaceChildren(
        element(doc, 'strong', `${t('settings-resource-report-dictionary')}${sep}${dict.name}`),
        element(doc, 'small', `[${dict.format}] · ${resourceStatusLabel(dict.status, active)}`),
      );
      if (dict.status === 'missing' || dict.status === 'error') dictRow.main.className = 'settings-row-main settings-danger';
      const foldersHeader = element(doc, 'p', t('settings-resource-report-folders'));
      foldersHeader.className = 'settings-count';
      resourceReport.append(foldersHeader);
      if (lastResourceReport.folders.length) {
        for (const folder of lastResourceReport.folders) {
          const itemRow = listRow(resourceReport, '');
          itemRow.main.replaceChildren(
            element(doc, 'strong', `${folder.order}. ${folderDisplayLabel(folder, active)}`),
            element(doc, 'small', resourceStatusLabel(folder.status, active)),
          );
          if (folder.status === 'missing' || folder.status === 'error') itemRow.main.className = 'settings-row-main settings-danger';
        }
      } else {
        empty(resourceReport, t('settings-resource-report-none'));
      }
      const archivesHeader = element(doc, 'p', t('settings-resource-report-archives'));
      archivesHeader.className = 'settings-count';
      resourceReport.append(archivesHeader);
      if (lastResourceReport.archives.length) {
        for (const archive of lastResourceReport.archives) {
          const origin = t(archive.origin === 'auto' ? 'settings-resource-origin-auto' : 'settings-resource-origin-manual');
          const itemRow = listRow(resourceReport, '');
          itemRow.main.replaceChildren(
            element(doc, 'strong', `${archive.order}. ${archive.name}`),
            element(doc, 'small', `${origin} · ${resourceStatusLabel(archive.status, active)}`),
          );
          if (archive.status === 'missing' || archive.status === 'error') itemRow.main.className = 'settings-row-main settings-danger';
        }
      } else {
        empty(resourceReport, t('settings-resource-report-none'));
      }
      const notes = [
        ...lastResourceReport.hintCodes.map(code => resourceHintText(code, active)).filter(Boolean),
        ...lastResourceReport.hints,
      ];
      if (notes.length) {
        const hintsHeader = element(doc, 'p', t('settings-resource-report-hints'));
        hintsHeader.className = 'settings-count';
        resourceReport.append(hintsHeader);
        for (const note of notes) {
          const item = element(doc, 'p', note);
          item.className = 'settings-help';
          resourceReport.append(item);
        }
      }
    }
  };
  const inspectButton = localizedText('button', current => current.t('settings-resource-inspect'));
  inspectButton.type = 'button';
  inspectButton.setAttribute('data-resource-inspect', '');
  inspectButton.addEventListener('click', async () => {
    const active = resolveI18n();
    const disabled = inspectButton.disabled;
    inspectButton.disabled = true;
    setStatus(current => current.t('settings-working'), { active });
    try {
      const raw = typeof onInspectResources === 'function' ? await onInspectResources() : fallbackInspectResources();
      lastResourceReport = normalizeResourceReport(raw);
      renderResourceReport(resolveI18n());
      setStatus(current => current.t('settings-done'));
    } catch (error) {
      setStatus(error?.message || '', { danger: true });
    } finally {
      inspectButton.disabled = disabled;
    }
  });
  const copySummaryButton = localizedText('button', current => current.t('settings-resource-copy-summary'));
  copySummaryButton.type = 'button';
  copySummaryButton.setAttribute('data-resource-copy-summary', '');
  copySummaryButton.hidden = true;
  copySummaryButton.addEventListener('click', async () => {
    if (!lastResourceReport) return;
    const active = resolveI18n();
    const summary = formatResourceDiagnosticsSummary(lastResourceReport, active);
    try {
      if (typeof onCopyText === 'function') await onCopyText(summary);
      else if (typeof win?.navigator?.clipboard?.writeText === 'function') await win.navigator.clipboard.writeText(summary);
      else {
        setStatus(current => current.t('settings-resource-summary-copy-failed'), { danger: true, active });
        return;
      }
      setStatus(current => current.t('settings-resource-summary-copied'), { active });
    } catch (error) {
      if (error?.message) setStatus(error.message, { danger: true, active });
      else setStatus(current => current.t('settings-resource-summary-copy-failed'), { danger: true, active });
    }
  });
  resourceInspectActions.append(inspectButton, copySummaryButton);
  resourcesSection.append(resourceReport);
  const sourceSection = sources && onSources ? section('sources', current => current.t('settings-sources')) : null;
  const sourceList = sourceSection ? element(doc, 'div') : null;
  if (sourceSection) {
    const sourceHelp = localizedText('p', current => current.locale === 'en-US'
      ? 'Enable query sources and reorder fallback or combined lookup priority. Select the active source above.'
      : '勾选需要的查询来源，并用上下箭头调整回退与联合查询顺序。当前来源可在上方选择。', 'settings-help');
    sourceSection.append(sourceHelp, sourceList);
  }
  const dictionarySection = sourceSection ? null : section('sources', current => current.t('settings-dictionary-order'), true);
  const dictionaryList = dictionarySection ? element(doc, 'div') : null;
  if (dictionarySection) dictionarySection.append(dictionaryList);
  const foldersSection = section('sources', current => current.t('settings-folders'), true);
  const folderList = element(doc, 'div'); foldersSection.append(folderList);
  checkbox(current => current.t('settings-recursive'), 'recursive', false, {
    parent: foldersSection, helper: current => current.t('settings-recursive-help'),
  });
  const folderActions = actionRow(foldersSection);
  button(folderActions, current => current.t('settings-add-folder'), onFolders);
  button(folderActions, current => current.t('settings-refresh-folders'), onRefresh);
  const vocabularySection = section('vocabulary', current => current.t('settings-vocabulary'));
  const vocabularyFilters = element(doc, 'div'); vocabularyFilters.className = 'vocabulary-filters';
  const searchInput = element(doc, 'input');
  searchInput.type = 'search'; searchInput.setAttribute('type', 'search');
  searchInput.setAttribute('data-vocab-search', ''); searchInput.dataset.vocabSearch = '';
  registerLocalizer(current => {
    searchInput.placeholder = current.t('settings-vocabulary-search');
    searchInput.setAttribute('aria-label', current.t('settings-vocabulary-search-label'));
  });
  const paperSelect = element(doc, 'select');
  paperSelect.setAttribute('data-vocab-paper', ''); paperSelect.dataset.vocabPaper = '';
  registerLocalizer(current => { paperSelect.setAttribute('aria-label', current.t('settings-vocabulary-filter')); });
  vocabularyFilters.append(searchInput, paperSelect);
  const records = element(doc, 'div'); vocabularySection.append(vocabularyFilters, records);
  let offset = 0, searchQuery = '', selectedPaper = '', ankiContextKey = false;
  let filterTimer, composing = false;
  const exportOptions = () => {
    // Export what the field shows, even while the filter is still pending.
    if (filterTimer !== undefined) applyFilter();
    return { search: searchQuery, title: selectedPaper, uniqueContextKey: ankiContextKey };
  };
  const exports = actionRow(vocabularySection);
  const exportCsvButton = button(exports, ui.t('settings-export-csv'), () => onExport('csv', exportOptions()), () => refreshVocabulary());
  exportCsvButton.setAttribute('data-vocab-export', 'csv');
  const exportAnkiButton = button(exports, ui.t('settings-export-anki'), () => onExport('anki', exportOptions()), () => refreshVocabulary());
  exportAnkiButton.setAttribute('data-vocab-export', 'anki');
  const ankiContextLabel = element(doc, 'label'); ankiContextLabel.className = 'settings-toggle';
  const ankiContextCheckbox = element(doc, 'input');
  ankiContextCheckbox.type = 'checkbox'; ankiContextCheckbox.setAttribute('type', 'checkbox');
  ankiContextCheckbox.checked = false;
  ankiContextCheckbox.setAttribute('data-vocab-anki-context-key', '');
  ankiContextCheckbox.dataset.vocabAnkiContextKey = '';
  ankiContextCheckbox.addEventListener('change', () => {
    ankiContextKey = Boolean(ankiContextCheckbox.checked);
    refreshVocabulary();
  });
  ankiContextLabel.append(ankiContextCheckbox, localizedText('span', current => current.t('settings-export-anki-context-key')));
  const exportHelp = localizedText('p', current => current.locale === 'en-US'
    ? 'When importing Anki TSV, choose Tab as separator and disable HTML interpretation.'
    : 'Anki TSV 导入时选择制表符分隔，并关闭 HTML 字段解释。', 'settings-help');
  vocabularySection.append(ankiContextLabel, exportHelp);
  const notes = element(doc, 'div'); notes.className = 'settings-grid'; vocabularySection.append(notes);
  select(current => current.t('settings-note-mode'), 'noteMergeMode', [
    ['merge', current => current.locale === 'en-US' ? 'Merge into one vocabulary note per item (recommended)' : '按文献合并到同一生词笔记（推荐）'],
    ['separate', current => current.locale === 'en-US' ? 'Create a new note each time' : '每次新建独立笔记'],
  ], { parent: notes });
  checkbox(current => current.t('settings-annotation-comment'), 'annotationIncludeComment', false, {
    parent: vocabularySection, helper: current => current.t('settings-annotation-comment-help'),
  });
  const migration = section('advanced', current => current.t('settings-backup'), true), backupActions = actionRow(migration);
  button(backupActions, current => current.t('settings-export-backup'), onBackup);
  button(backupActions, current => current.t('settings-import-backup'), onImport);
  const backupHelp = localizedText('p', current => current.locale === 'en-US'
    ? 'Backups include local paths and vocabulary context. API keys are never included.'
    : '备份包含本地路径与生词上下文。', 'settings-help');
  migration.append(backupHelp);
  const help = localizedText('p', current => current.locale === 'en-US'
    ? 'Lookup shortcut: Ctrl/⌘+Alt+D. Words are saved only when you click Save word or Add to note.'
    : '查询快捷键：Ctrl/⌘+Alt+D。生词只在点击收藏或写入笔记时保存。', 'settings-help');
  groups.get('lookup').append(help);
  // Sources come first, then where they are found, then the optional service.
  groups.get('sources').append(aiSection);
  const applyStaticPreferences = current => {
    if (container === host || !container.querySelectorAll) return;
    const { t } = current;
    const title = container.querySelector('h2') || findDescendantsByTag(container, 'h2')[0];
    if (title) title.textContent = t('settings-title');
    const intro = container.querySelector('.settings-intro');
    if (intro) intro.textContent = t('settings-intro');
    const headingKeys = ['settings-lookup', 'settings-library', 'settings-query-display'];
    staticSections.forEach((node, index) => {
      const heading = node.querySelector?.('h3') || findDescendantsByTag(node, 'h3')[0];
      if (heading && headingKeys[index]) heading.textContent = t(headingKeys[index]);
    });
    if (staticSections[0]) {
      const details = staticSections[0].querySelector?.('details.settings-help')
        || findDescendantsByTag(staticSections[0], 'details').find(node => hasClass(node, 'settings-help'));
      const summary = details?.querySelector?.('summary') || findDescendantsByTag(details, 'summary')[0];
      if (summary) summary.textContent = t('settings-selection-help-summary');
      const queried = details?.querySelectorAll ? [...details.querySelectorAll('p')] : [];
      const paragraphs = queried.length ? queried : findDescendantsByTag(details, 'p');
      ['settings-selection-help-1', 'settings-selection-help-2', 'settings-selection-help-3', 'settings-selection-help-4']
        .forEach((key, idx) => { if (paragraphs[idx]) paragraphs[idx].textContent = t(key); });
    }
    if (staticSections[1]) {
      const directHelp = (staticSections[1].children ? [...staticSections[1].children] : [])
        .find(node => tagNameOf(node) === 'p' && hasClass(node, 'settings-help'));
      if (directHelp) directHelp.textContent = t('settings-library-help');
      const details = staticSections[1].querySelector?.('details.settings-help')
        || findDescendantsByTag(staticSections[1], 'details').find(node => hasClass(node, 'settings-help'));
      const summary = details?.querySelector?.('summary') || findDescendantsByTag(details, 'summary')[0];
      if (summary) summary.textContent = t('settings-formats-help-summary');
      const queried = details?.querySelectorAll ? [...details.querySelectorAll('p')] : [];
      const paragraphs = queried.length ? queried : findDescendantsByTag(details, 'p');
      ['settings-formats-help-1', 'settings-formats-help-2']
        .forEach((key, idx) => { if (paragraphs[idx]) paragraphs[idx].textContent = t(key); });
    }
    const resourceSummary = staticDetails?.querySelector?.('summary') || findDescendantsByTag(staticDetails, 'summary')[0];
    if (resourceSummary) resourceSummary.textContent = t('settings-resources');
    if (staticDetails) {
      const helpParagraphs = (staticDetails.children ? [...staticDetails.children] : [])
        .filter(node => tagNameOf(node) === 'p' && hasClass(node, 'settings-help'));
      if (helpParagraphs[0]) helpParagraphs[0].textContent = t('settings-resources-help-top');
      if (helpParagraphs[1]) helpParagraphs[1].textContent = t('settings-resources-help-bottom');
    }
    setLabelText(doc.getElementById('local-mdx-enabled'), t('settings-enabled'));
    setLabelText(doc.getElementById('local-mdx-click-enabled'), t('settings-click-enabled'));
    setLabelText(doc.getElementById('local-mdx-selection-enabled'), t('settings-selection-enabled'));
    setLabelText(doc.getElementById('local-mdx-selection-menu'), t('settings-selection-menu'));
    setOptionTexts(doc.getElementById('local-mdx-selection-menu'), [
      ['integrated', t('settings-selection-integrated')],
      ['native', t('settings-selection-native')],
    ]);
    setLabelText(doc.getElementById('local-mdx-select'), t('settings-current-source'));
    const chooseBtn = doc.getElementById('local-mdx-choose');
    if (chooseBtn) chooseBtn.textContent = t('settings-choose-folder');
    const chooseFileBtn = doc.getElementById('local-mdx-choose-file');
    if (chooseFileBtn) chooseFileBtn.textContent = t('settings-choose-file');
    const refreshBtn = doc.getElementById('local-mdx-refresh');
    if (refreshBtn) refreshBtn.textContent = t('settings-refresh-dictionaries');
    const chooseMddBtn = doc.getElementById('local-mdx-choose-mdd');
    if (chooseMddBtn) chooseMddBtn.textContent = t('settings-choose-mdd');
    const chooseResFolderBtn = doc.getElementById('local-mdx-choose-resource-folder');
    if (chooseResFolderBtn) chooseResFolderBtn.textContent = t('settings-choose-resource-folder');
    const resetResBtn = doc.getElementById('local-mdx-reset-resources');
    if (resetResBtn) resetResBtn.textContent = t('settings-reset-resources');
    setLabelText(doc.getElementById('local-mdx-word-forms'), t('settings-word-forms'));
    setLabelText(doc.getElementById('local-mdx-query-mode'), t('settings-query-mode'));
    setOptionTexts(doc.getElementById('local-mdx-query-mode'), [
      ['single', t('settings-query-single')],
      ['fallback', t('settings-query-fallback')],
      ['all', t('settings-query-all')],
    ]);
    setLabelText(doc.getElementById('local-mdx-mode'), t('settings-display-mode'));
    setOptionTexts(doc.getElementById('local-mdx-mode'), [
      ['original', t('settings-display-original')],
      ['text', t('settings-display-text')],
    ]);
  };
  const listRow = (parent, name) => {
    const row = element(doc, 'p'); row.className = 'settings-row';
    const main = element(doc, 'span', name + ' '); main.className = 'settings-row-main';
    const actions = element(doc, 'span'); actions.className = 'settings-row-actions'; row.append(main, actions); parent.append(row);
    return { row, main, actions };
  };
  const empty = (parent, text) => { const node = element(doc, 'p', text); node.className = 'settings-empty'; parent.append(node); };
  const ordering = (actions, name, index, length, callback, current) => {
    for (const [label, delta, disabled] of [['↑', -1, index === 0], ['↓', 1, index === length - 1]]) {
      const node = button(actions, label, () => callback(index, delta)); node.disabled = disabled;
      node.setAttribute('aria-label', current.t(delta < 0 ? 'settings-source-move-up' : 'settings-source-move-down', { name }));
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
  let settingsSignature = '', vocabSignature = '', paperSignature = '', activeLocale = ui.locale;
  let lastTitlesRef = null, lastPaperLocale = '', lastPaperSelected = '';
  const queryVocabulary = () => {
    if (typeof vocabulary?.query === 'function') {
      const result = vocabulary.query({ search: searchQuery, title: selectedPaper, offset, limit: VOCABULARY_PAGE_SIZE });
      return {
        mode: 'query',
        revision: result.revision,
        total: result.total,
        filteredTotal: result.filteredTotal,
        offset: result.offset,
        limit: result.limit || VOCABULARY_PAGE_SIZE,
        rows: result.rows,
        titles: Array.isArray(result.titles) ? result.titles : [],
      };
    }
    const allRows = vocabulary.list();
    const needle = searchQuery.trim().toLowerCase(), filtering = Boolean(needle || selectedPaper);
    const titles = [], seenPapers = new Set();
    for (const record of allRows) {
      const title = recordPaper(record);
      if (title && !seenPapers.has(title)) { seenPapers.add(title); titles.push(title); }
    }
    const filtered = filtering ? allRows.filter(record => matchesVocabulary(record, needle, selectedPaper)) : allRows;
    const clampedOffset = Math.max(0, Math.min(offset, Math.max(0, Math.ceil(filtered.length / VOCABULARY_PAGE_SIZE) - 1) * VOCABULARY_PAGE_SIZE));
    return {
      mode: 'legacy',
      allRows,
      total: allRows.length,
      filteredTotal: filtered.length,
      offset: clampedOffset,
      limit: VOCABULARY_PAGE_SIZE,
      rows: filtered.slice(clampedOffset, clampedOffset + VOCABULARY_PAGE_SIZE),
      titles,
    };
  };
  const refreshVocabulary = (active = ui) => {
    const { t } = active, isEn = active.locale === 'en-US';
    let result;
    try { result = queryVocabulary(); }
    catch (error) {
      setStatus(error?.message || '', { active });
      // Try the file again instead of requiring a restart after a disk error.
      if (vocabulary?.failed) vocabulary.ready().then(() => { clearStatus(); refreshVocabulary(); }, () => {});
      result = {
        mode: 'error',
        revision: 'error:' + error.message,
        total: 0,
        filteredTotal: 0,
        offset: 0,
        limit: VOCABULARY_PAGE_SIZE,
        rows: [],
        titles: [],
      };
    }
    const pageSize = result.limit || VOCABULARY_PAGE_SIZE;
    offset = result.offset;
    const needle = searchQuery.trim().toLowerCase(), filtering = Boolean(needle || selectedPaper);
    const sameTitlesRef = result.mode === 'query' && result.titles === lastTitlesRef;
    if (!(sameTitlesRef && active.locale === lastPaperLocale && selectedPaper === lastPaperSelected)) {
      const papers = !selectedPaper || result.titles.includes(selectedPaper)
        ? result.titles
        : [...result.titles, selectedPaper];
      const nextPaperSignature = JSON.stringify([active.locale, papers]);
      if (nextPaperSignature !== paperSignature) {
        paperSignature = nextPaperSignature;
        paperSelect.replaceChildren();
        const allOption = element(doc, 'option', t('settings-vocabulary-all')); allOption.value = ''; paperSelect.append(allOption);
        for (const title of papers) { const option = element(doc, 'option', title); option.value = title; paperSelect.append(option); }
        paperSelect.value = selectedPaper;
      } else if (doc.activeElement !== paperSelect) {
        paperSelect.value = selectedPaper;
      }
      lastTitlesRef = result.mode === 'query' ? result.titles : null;
      lastPaperLocale = active.locale;
      lastPaperSelected = selectedPaper;
    } else if (doc.activeElement !== paperSelect) {
      paperSelect.value = selectedPaper;
    }
    const nextVocabSignature = result.mode === 'legacy'
      ? JSON.stringify([active.locale, 'legacy', result.allRows, offset, needle, selectedPaper, ankiContextKey])
      : JSON.stringify([active.locale, result.revision, offset, needle, selectedPaper, ankiContextKey]);
    if (nextVocabSignature === vocabSignature) return;
    vocabSignature = nextVocabSignature;
    exportCsvButton.textContent = filtering
      ? t('settings-export-csv-filtered', { count: result.filteredTotal })
      : t('settings-export-csv');
    exportAnkiButton.textContent = filtering
      ? t('settings-export-anki-filtered', { count: result.filteredTotal })
      : t('settings-export-anki');
    records.replaceChildren();
    const countText = isEn
      ? (filtering
        ? (result.filteredTotal > pageSize
          ? `${result.filteredTotal} matched of ${result.total} · showing ${offset + 1}-${Math.min(offset + pageSize, result.filteredTotal)}`
          : `${result.filteredTotal} matched of ${result.total}`)
        : `${result.total} total · showing ${result.total ? offset + 1 : 0}-${Math.min(offset + pageSize, result.total)}`)
      : (filtering
        ? (result.filteredTotal > pageSize
          ? `匹配 ${result.filteredTotal} / 共 ${result.total} 条；显示 ${offset + 1}-${Math.min(offset + pageSize, result.filteredTotal)} 条`
          : `匹配 ${result.filteredTotal} / 共 ${result.total} 条`)
        : `共 ${result.total} 条；显示 ${result.total ? offset + 1 : 0}-${Math.min(offset + pageSize, result.total)} 条`);
    const count = element(doc, 'p', countText); count.className = 'settings-count'; records.append(count);
    if (!result.total) empty(records, isEn ? 'No saved words yet. Click Save word after a lookup to keep the word and context.' : '还没有生词。查到释义后点击“收藏”，即可保留单词和文献上下文。');
    else if (!result.filteredTotal) empty(records, isEn ? 'No matching vocabulary entries. Adjust the search or publication filter.' : '没有匹配的生词记录。可修改搜索词或切换文献筛选。');
    for (const record of result.rows) {
      const { row, main, actions } = listRow(records, ''); main.replaceChildren(element(doc, 'strong', record.word));
      main.append(element(doc, 'small', (record.context?.title || (isEn ? 'Manual lookup' : '手动查询')) + (record.context?.pageIndex == null ? '' : (isEn ? ` · Page ${record.context.pageIndex + 1}` : ` · 第 ${record.context.pageIndex + 1} 页`))));
      row.title = record.definition + '\n' + (record.context?.sentence || '');
      if (record.context?.sourceURL?.startsWith('zotero://open-pdf/')) { const link = element(doc, 'a', isEn ? 'Source' : '原文'); link.href = record.context.sourceURL; actions.append(link); }
      button(actions, isEn ? 'Delete' : '删除记录', () => vocabulary.remove(record.id), () => refreshVocabulary()).className = 'settings-danger';
    }
    if (result.filteredTotal > pageSize) {
      const pagination = actionRow(records);
      const previous = button(pagination, isEn ? 'Previous' : '上一页', () => { offset = Math.max(0, offset - pageSize); }, () => refreshVocabulary());
      previous.disabled = offset === 0;
      const nextPage = button(pagination, isEn ? 'Next' : '下一页', () => { offset += pageSize; }, () => refreshVocabulary());
      nextPage.disabled = offset + pageSize >= result.filteredTotal;
    }
  };
  const applyFilter = () => {
    win?.clearTimeout?.(filterTimer); filterTimer = undefined;
    const nextQuery = searchInput.value || '';
    const nextPaper = paperSelect.value || '';
    if (nextQuery === searchQuery && nextPaper === selectedPaper) return;
    searchQuery = nextQuery; selectedPaper = nextPaper; offset = 0; refreshVocabulary();
  };
  const scheduleFilter = event => {
    // An input method reports every keystroke of an unfinished word.
    if (composing || event?.isComposing) return;
    if (typeof win?.setTimeout !== 'function') { applyFilter(); return; }
    win.clearTimeout?.(filterTimer);
    filterTimer = win.setTimeout(applyFilter, VOCABULARY_SEARCH_DELAY);
  };
  searchInput.addEventListener('input', scheduleFilter);
  searchInput.addEventListener('compositionstart', () => { composing = true; win?.clearTimeout?.(filterTimer); filterTimer = undefined; });
  searchInput.addEventListener('compositionend', () => { composing = false; applyFilter(); });
  searchInput.addEventListener('search', () => { if (!composing) applyFilter(); });
  paperSelect.addEventListener('change', applyFilter);
  applyStaticPreferences(ui);
  const refresh = () => {
    ui = resolveI18n();
    const { t } = ui, isEn = ui.locale === 'en-US';
    if (ui.locale !== activeLocale) {
      activeLocale = ui.locale;
      for (const apply of localizers) apply(ui);
      applyStaticPreferences(ui);
      if (lastResourceReport) renderResourceReport(ui);
      if (statusResolver) {
        statusLocale = ui.locale;
        status.textContent = statusResolver(ui);
      } else if (status.textContent && statusLocale !== ui.locale) {
        clearStatus();
      }
    }
    for (const [key, { input, fallback, checkbox }] of fields) {
      if (doc.activeElement === input) continue;
      if (checkbox) input.checked = Boolean(get(key) ?? fallback);
      else input.value = String(get(key) ?? fallback);
    }
    syncPreview();
    syncSecretState(ui);
    const dicts = dictionaryList ? dictionaries() : [], directories = folders(), config = get('resources') || '{}';
    const currentPath = get('path') || '';
    const nextResourceKey = JSON.stringify([currentPath, config]);
    if (lastResourceKey && nextResourceKey !== lastResourceKey && lastResourceReport) {
      lastResourceReport = null;
      renderResourceReport(ui);
    }
    lastResourceKey = nextResourceKey;
    let sourceRows = [];
    if (sourceList) try { sourceRows = validateSources(sources()); } catch (error) { setStatus(error?.message || '', { danger: true, active: ui }); }
    const nextSettings = JSON.stringify([ui.locale, dicts, directories, config, currentPath, sourceRows]);
    if (nextSettings !== settingsSignature) {
      settingsSignature = nextSettings;
      resources.replaceChildren();
      let options = {}; try { options = JSON.parse(config)[currentPath] || {}; } catch { setStatus(current => current.locale === 'en-US' ? 'Invalid resource settings format.' : '资源设置格式错误。', { active: ui }); }
      const archives = options.extraArchives || [];
      for (const [index, path] of archives.entries()) {
        const name = safeBasename(path), { actions, main } = listRow(resources, name); main.title = path;
        ordering(actions, name, index, archives.length, onResourceOrder, ui);
        button(actions, isEn ? 'Remove' : '移除', () => onResourceOrder(index, 0));
      }
      if (!archives.length) empty(resources, isEn ? 'No manual MDD files added. Auto-linked volumes are ordered by number.' : '未手动添加 MDD。自动关联的分卷按编号排序。');
      if (sourceList) {
        sourceList.replaceChildren();
        sourceRows.forEach((source, index) => {
          const name = sourceDisplayName(source, ui);
          const { main, actions } = listRow(sourceList, '');
          if (source.kind === 'local') main.title = source.path;
          const label = element(doc, 'label'); label.className = 'settings-toggle';
          const checkbox = element(doc, 'input'); checkbox.type = 'checkbox'; checkbox.checked = source.enabled; checkbox.dataset.sourceId = source.id;
          label.append(checkbox, element(doc, 'span', t('settings-source-enable', { name })));
          if (source.kind === 'online') {
            const disclosure = element(doc, 'small', onlineEngineDisclosure(source.engineId, ui) || (isEn ? 'When enabled, query text is sent to this online translation service.' : '开启后，查询文本会发送给此在线翻译服务。'));
            disclosure.className = 'settings-help'; disclosure.id = 'local-mdx-' + source.engineId + '-disclosure';
            checkbox.setAttribute('aria-describedby', disclosure.id); label.append(disclosure);
          }
          main.replaceChildren(label);
          checkbox.addEventListener('change', async () => {
            checkbox.disabled = true;
            try {
              const next = validateSources(sources()).map(item => item.id === source.id ? { ...item, enabled: checkbox.checked } : item);
              await onSources(next);
              setStatus(current => current.locale === 'en-US' ? 'Query sources updated.' : '查询来源已更新。');
              refresh();
            } catch (error) { checkbox.checked = source.enabled; setStatus(error?.message || '', { danger: true }); }
            finally { checkbox.disabled = false; }
          });
          ordering(actions, name, index, sourceRows.length, async (_index, delta) => {
            const next = validateSources(sources()), current = next.findIndex(item => item.id === source.id), target = current + delta;
            if (current < 0 || target < 0 || target >= next.length) return;
            [next[current], next[target]] = [next[target], next[current]]; await onSources(next);
          }, ui);
        });
        if (!sourceRows.length) empty(sourceList, isEn ? 'No query sources available yet. Refresh the dictionary list.' : '还没有可用查询来源。请刷新词典列表。');
      }
      if (dictionaryList) {
        dictionaryList.replaceChildren();
        dicts.forEach((dictionary, index) => {
          const { main, actions } = listRow(dictionaryList, dictionary.name); main.title = dictionary.path;
          ordering(actions, dictionary.name, index, dicts.length, onOrder, ui);
        });
        if (!dicts.length) empty(dictionaryList, isEn ? 'No dictionaries yet. Choose a dictionary file or folder first.' : '还没有词典。请先选择词典文件或文件夹。');
      }
      folderList.replaceChildren();
      directories.forEach(path => { const { actions } = listRow(folderList, path); button(actions, isEn ? 'Remove from list' : '从列表移除', () => onRemoveFolder(path)); });
      if (!directories.length) empty(folderList, isEn ? 'No dictionary folders yet. Add a folder to refresh all dictionaries together.' : '还没有词典目录。添加目录后可统一刷新词典列表。');
    }
    refreshVocabulary(ui);
  };
  refresh(); return refresh;
}

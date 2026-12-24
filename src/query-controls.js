/* SPDX-License-Identifier: GPL-3.0-or-later */
import { element } from './render.js';
import { createI18n } from './i18n.js';
import { sourceDisplayName, sourcePlainName } from './online-engine-catalog.js';

const defaultI18n = createI18n('zh-CN');
const STATUS_KEYS = {
  idle: 'source-idle',
  queued: 'source-queued',
  running: 'source-running',
  ready: 'source-ready',
  empty: 'source-empty',
  error: 'source-error',
  cooldown: 'source-cooldown',
  cancelled: 'source-cancelled',
  skipped: 'source-skipped',
};
const COMPLETED_STATUSES = new Set(['ready', 'empty', 'error', 'cooldown']);

export function isCompletedSourceStatus(status) {
  return COMPLETED_STATUSES.has(status);
}

export function shouldShowQueryDiagnostics(group) {
  return !!group && ['empty', 'error', 'cooldown'].includes(group.status);
}
export function canRetrySource(group, now = Date.now()) {
  return group?.status === 'error' ||
    (group?.status === 'cooldown' && (!Number.isFinite(group.retryAt) || group.retryAt <= now));
}
export function selectPreferredAudioPlayer(sources, audioPlayers) {
  for (const { id } of sources) {
    const player = audioPlayers.get(id);
    if (player?.keys?.length > 0) return player;
  }
}
export function querySourceStatus(group, now = Date.now(), i18n = defaultI18n) {
  const { t } = i18n || defaultI18n;
  if (group.status === 'cooldown' && Number.isFinite(group.retryAt)) {
    const seconds = Math.max(0, Math.ceil((group.retryAt - now) / 1000));
    return seconds ? t('source-cooldown-seconds', { seconds }) : t('source-cooldown-ended');
  }
  return t(STATUS_KEYS[group.status] || STATUS_KEYS.idle);
}

export function sourceShortName(source, i18n = defaultI18n) {
  const name = sourcePlainName(source, i18n);
  return name.length > 20 ? name.slice(0, 19) + '…' : name;
}

// CSS draws a different shape for every status, so colour is never the only
// difference. The label carries the same meaning for screen readers.
export function createSourcePill(doc, source, i18n = defaultI18n) {
  const pill = element(doc, 'button'); pill.type = 'button'; pill.className = 'source-pill';
  pill.dataset.targetSource = source.id;
  const mark = element(doc, 'span'); mark.className = 'source-pill-dot'; mark.setAttribute('role', 'img');
  const label = element(doc, 'span', sourceShortName(source, i18n)); label.className = 'source-pill-name';
  pill.append(mark, label);
  return { pill, setStatus(status, text) {
    pill.dataset.status = status;
    pill.setAttribute('title', `${sourceDisplayName(source, i18n)} · ${text}`);
    mark.setAttribute('aria-label', text);
  } };
}

export function createSourceSection(doc, source, index, i18n = defaultI18n) {
  const { t } = i18n;
  const name = sourceDisplayName(source, i18n);
  const section = element(doc, 'section'); section.className = 'query-source'; section.dataset.sourceId = source.id;
  const header = element(doc, 'div'); header.className = 'source-header';
  const title = element(doc, 'h3');
  const toggle = element(doc, 'button', name); toggle.type = 'button'; toggle.className = 'source-toggle';
  const state = element(doc, 'p'); state.className = 'source-status';
  const retry = element(doc, 'button', t('popup-retry')); retry.className = 'source-retry'; retry.type = 'button'; retry.hidden = true;
  title.append(toggle); header.append(title, state, retry);
  const panel = element(doc, 'div'); panel.className = 'source-panel'; panel.id = 'source-panel-' + index;
  const content = element(doc, 'div'); content.className = 'source-content';
  const diagnostic = element(doc, 'pre'); diagnostic.className = 'source-diagnostic'; diagnostic.hidden = true;
  const footer = element(doc, 'div'); footer.className = 'source-footer';
  panel.append(content, diagnostic, footer);
  section.append(header, panel);
  toggle.setAttribute('aria-controls', panel.id);
  const setExpanded = expanded => {
    panel.hidden = !expanded;
    toggle.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('title', t(expanded ? 'popup-source-collapse' : 'popup-source-expand', { name }));
  };
  setExpanded(true);
  const setStatus = (status, text) => { section.dataset.status = status; state.dataset.status = status; state.textContent = text; };
  return { section, toggle, state, retry, content, diagnostic, footer, setExpanded, setStatus, expanded: () => !panel.hidden };
}

// A list of words with one tab stop. Arrow keys move inside the list and are
// kept away from the reader, which would turn or scroll the page.
export function createWordList(doc, words, { className, itemClass, label, onPick, onLeave }) {
  const list = element(doc, 'div'); list.className = className;
  list.setAttribute('role', 'group'); list.setAttribute('aria-label', label);
  const items = words.map((word, index) => {
    const item = element(doc, 'button', word); item.type = 'button'; item.className = 'load-more ' + itemClass;
    item.setAttribute('tabindex', index ? '-1' : '0');
    item.addEventListener('click', () => onPick(word));
    return item;
  });
  const focus = index => {
    const target = items[index];
    if (!target) return;
    for (const item of items) item.setAttribute('tabindex', item === target ? '0' : '-1');
    target.focus();
  };
  list.addEventListener('keydown', event => {
    const at = items.indexOf(event.target);
    if (at < 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    const next = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault(); event.stopPropagation();
    if (next < 0 && event.key === 'ArrowUp') onLeave?.();
    else focus(Math.max(0, Math.min(items.length - 1, next)));
  });
  list.append(...items);
  return { list, focusFirst: () => focus(0) };
}

export function queryControls(doc, current, { query, history, onQuery, onHistory, onPin, onCollect, onNote, onBrowse, onTheme, i18n }) {
  const { t } = i18n || defaultI18n;
  const root = current.host.shadowRoot, card = root.querySelector('.card');
  const header = current.header || card.children?.find?.(node => node.tagName?.toLowerCase() === 'header') || root.querySelector('header');
  const closeButton = current.closeButton || header?.children?.find?.(node => node.tagName?.toLowerCase() === 'button');
  const form = element(doc, 'form'); form.className = 'query-form';
  const input = element(doc, 'input'); input.type = 'search';
  input.value = query.translationText || (query.candidates.length ? query.text : '');
  input.maxLength = 1200; input.placeholder = t('popup-query-placeholder'); input.setAttribute('aria-label', t('popup-query-label'));
  input.spellcheck = false;
  const submit = element(doc, 'button', t('popup-query')); submit.type = 'submit'; submit.className = 'query-submit';
  form.append(input, submit);
  input.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown' || event.isComposing || !current.wordList) return;
    event.preventDefault(); event.stopPropagation();
    current.wordList.focusFirst();
  });
  form.addEventListener('submit', event => { event.preventDefault(); if (input.value.trim()) onQuery(input.value); });
  const tools = element(doc, 'div'); tools.className = 'query-actions';
  const saved = element(doc, 'div'); saved.className = 'action-group';
  const audio = element(doc, 'div'); audio.className = 'action-group'; tools.append(saved, audio);
  const action = (parent, label, handler, disabled = false) => {
    const button = element(doc, 'button', label); button.type = 'button'; button.disabled = disabled; button.addEventListener('click', handler); parent.append(button); return button;
  };
  const headerButton = (label, accessibleName, handler, disabled = false) => {
    const button = element(doc, 'button', label); button.type = 'button'; button.disabled = disabled;
    button.className = 'header-action';
    if (accessibleName) { button.setAttribute('aria-label', accessibleName); button.setAttribute('title', accessibleName); }
    button.addEventListener('click', handler);
    if (header && closeButton) header.insertBefore(button, closeButton);
    else header?.append(button);
    return button;
  };
  headerButton('←', t('popup-back'), () => onHistory(-1), !history.canBack);
  headerButton('→', t('popup-forward'), () => onHistory(1), !history.canForward);
  if (onTheme) {
    const theme = headerButton('◐', t('popup-theme-toggle'), onTheme);
    theme.setAttribute('data-theme-toggle', '');
    current.syncTheme = dark => {
      theme.setAttribute('title', t(dark ? 'popup-theme-original' : 'popup-theme-dark'));
      theme.setAttribute('aria-pressed', String(dark));
    };
  }
  const pin = headerButton(current.pinned ? t('popup-unpin') : t('popup-pin'), '', () => {
    current.pinned = !current.pinned;
    pin.textContent = current.pinned ? t('popup-unpin') : t('popup-pin');
    pin.setAttribute('aria-pressed', String(current.pinned));
    pin.setAttribute('title', current.pinned ? t('popup-unpin-tooltip') : t('popup-pin-tooltip'));
    onPin?.(current.pinned);
  });
  pin.className = 'header-pin';
  pin.setAttribute('aria-pressed', String(current.pinned));
  pin.setAttribute('title', current.pinned ? t('popup-unpin-tooltip') : t('popup-pin-tooltip'));
  if (onBrowse) {
    const browse = action(form, t('popup-browse'), () => onBrowse(input.value));
    browse.className = 'browse-action';
  }
  if (onCollect) current.collectButton = action(saved, t('popup-collect'), onCollect, true);
  if (onNote) current.noteButton = action(saved, t('popup-note'), onNote, true);
  current.audioButton = action(audio, t('popup-pronounce'), () => current.playPreferred?.(), true);
  current.replayButton = action(audio, t('popup-replay'), () => current.replay?.(), true);
  const details = element(doc, 'details'); details.className = 'query-diagnostics';
  details.hidden = true;
  const summary = element(doc, 'summary', t('popup-diagnostics')); const diagnosticText = element(doc, 'pre'); details.append(summary, diagnosticText);
  current.setDiagnostics = failures => {
    const entries = (failures || []).filter(item => shouldShowQueryDiagnostics(item.group));
    details.hidden = entries.length === 0;
    summary.textContent = t('popup-diagnostics-summary', { count: entries.length });
    diagnosticText.textContent = entries.map(({ name, group, text }) => `${name} · ${querySourceStatus(group, Date.now(), i18n || defaultI18n)}\n${text || (group.status === 'empty' ? t('popup-diagnostics-empty') : t('popup-diagnostics-error'))}`).join('\n\n');
  };
  card.insertBefore(form, current.selectionTools);
  card.insertBefore(tools, current.footer); card.insertBefore(details, current.footer);
  current.queryInput = input;
}

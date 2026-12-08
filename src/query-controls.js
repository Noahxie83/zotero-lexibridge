/* SPDX-License-Identifier: GPL-3.0-or-later */
import { element } from './render.js';
import { createI18n } from './i18n.js';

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
  const key = STATUS_KEYS[group.status];
  return key ? t(key) : group.status;
}

export function sourceShortName(source) {
  const raw = String(source?.name || source?.id || '').replace(/（[^）]*实验性[^）]*）/g, '').trim()
    || String(source?.name || source?.id || '');
  return raw.length > 16 ? raw.slice(0, 15) + '…' : raw;
}

export function queryControls(doc, current, { query, history, onQuery, onHistory, onPin, onCollect, onNote, onBrowse, i18n }) {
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
    diagnosticText.textContent = entries.map(({ name, group, text }) => `${name} · ${group.status}\n${text || (group.status === 'empty' ? t('popup-diagnostics-empty') : t('popup-diagnostics-error'))}`).join('\n\n');
  };
  card.insertBefore(form, current.selectionTools);
  card.insertBefore(tools, current.footer); card.insertBefore(details, current.footer);
  current.queryInput = input;
}

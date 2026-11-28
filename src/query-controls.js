/* SPDX-License-Identifier: GPL-3.0-or-later */
import { element } from './render.js';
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
export function querySourceStatus(group, now = Date.now()) {
  if (group.status === 'cooldown' && Number.isFinite(group.retryAt)) {
    const seconds = Math.max(0, Math.ceil((group.retryAt - now) / 1000));
    return seconds ? `服务冷却中 · ${seconds} 秒后可手动重试` : '冷却已结束，可手动重试（尚未确认恢复）';
  }
  const labels = { queued: '等待查询…', running: '正在查询…', ready: '已完成', empty: '未找到结果', error: '查询失败', cooldown: '服务冷却中', cancelled: '已取消' };
  return labels[group.status] || group.status;
}

export function sourceShortName(source) {
  const raw = String(source?.name || source?.id || '').replace(/（[^）]*实验性[^）]*）/g, '').trim()
    || String(source?.name || source?.id || '');
  return raw.length > 16 ? raw.slice(0, 15) + '…' : raw;
}

export function queryControls(doc, current, { query, history, onQuery, onHistory, onPin, onCollect, onNote, onBrowse }) {
  const root = current.host.shadowRoot, card = root.querySelector('.card');
  const header = current.header || card.children?.find?.(node => node.tagName?.toLowerCase() === 'header') || root.querySelector('header');
  const closeButton = current.closeButton || header?.children?.find?.(node => node.tagName?.toLowerCase() === 'button');
  const form = element(doc, 'form'); form.className = 'query-form';
  const input = element(doc, 'input'); input.type = 'search';
  input.value = query.translationText || (query.candidates.length ? query.text : '');
  input.maxLength = 1200; input.placeholder = '输入单词、词组或短句'; input.setAttribute('aria-label', '查询单词、词组或短句');
  input.spellcheck = false;
  const submit = element(doc, 'button', '查询'); submit.type = 'submit'; submit.className = 'query-submit';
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
  headerButton('←', '返回', () => onHistory(-1), !history.canBack);
  headerButton('→', '前进', () => onHistory(1), !history.canForward);
  const pin = headerButton(current.pinned ? '取消固定' : '固定', '', () => {
    current.pinned = !current.pinned;
    pin.textContent = current.pinned ? '取消固定' : '固定';
    pin.setAttribute('aria-pressed', String(current.pinned));
    pin.setAttribute('title', current.pinned ? '取消固定弹窗' : '固定弹窗');
    onPin?.(current.pinned);
  });
  pin.className = 'header-pin';
  pin.setAttribute('aria-pressed', String(current.pinned));
  pin.setAttribute('title', current.pinned ? '取消固定弹窗' : '固定弹窗');
  if (onBrowse) {
    const browse = action(form, '浏览词目', () => onBrowse(input.value));
    browse.className = 'browse-action';
  }
  if (onCollect) current.collectButton = action(saved, '收藏', onCollect, true);
  if (onNote) current.noteButton = action(saved, '写入笔记', onNote, true);
  current.audioButton = action(audio, '发音', () => current.playPreferred?.(), true);
  current.replayButton = action(audio, '重播', () => current.replay?.(), true);
  const details = element(doc, 'details'); details.className = 'query-diagnostics';
  details.hidden = true;
  const summary = element(doc, 'summary', '查询与资源诊断'); const diagnosticText = element(doc, 'pre'); details.append(summary, diagnosticText);
  current.setDiagnostics = failures => {
    const entries = (failures || []).filter(item => shouldShowQueryDiagnostics(item.group));
    details.hidden = entries.length === 0;
    summary.textContent = `查询与资源诊断（${entries.length} 个失败来源）`;
    diagnosticText.textContent = entries.map(({ name, group, text }) => `${name} · ${group.status}\n${text || (group.status === 'empty' ? '未找到结果。' : '查询未能完成。')}`).join('\n\n');
  };
  card.insertBefore(form, current.selectionTools);
  card.insertBefore(tools, current.footer); card.insertBefore(details, current.footer);
  current.queryInput = input;
}

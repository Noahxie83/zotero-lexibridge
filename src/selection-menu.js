/* SPDX-License-Identifier: GPL-3.0-or-later */
import { element } from './render.js';
import { plainDefinition } from './vocabulary.js';
import { createI18n } from './i18n.js';
import { sourceDisplayName } from './online-engine-catalog.js';

const defaultI18n = createI18n('zh-CN');

export const ANNOTATION_COLORS = [
  ['黄色', '#ffd400'], ['红色', '#ff6666'], ['绿色', '#5fb236'], ['蓝色', '#2ea8e5'],
  ['紫色', '#a28ae5'], ['洋红', '#e56eee'], ['橙色', '#f19837'], ['灰色', '#aaaaaa'],
];

const ANNOTATION_COLOR_KEYS = [
  'annotation-color-yellow', 'annotation-color-red', 'annotation-color-green', 'annotation-color-blue',
  'annotation-color-purple', 'annotation-color-magenta', 'annotation-color-orange', 'annotation-color-gray',
];

function plainComment(value, limit) {
  if (typeof value !== 'string' || !value) return '';
  return plainDefinition(value.replace(/\0/g, ''), limit * 2)
    .replace(/\0|<\/?[a-z][^<>]*>/gi, '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

export function annotationCommentFromPopup(query, snapshots, i18n = defaultI18n) {
  const limit = 600;
  let translation = '';
  for (const group of snapshots.values()) {
    if (group.status !== 'ready') continue;
    if (group.kind === 'local') {
      for (const result of group.results) {
        const definition = plainComment(result.html, limit);
        if (!definition) continue;
        const headword = plainComment(result.headword, limit / 2) || plainComment(query?.text, limit / 2);
        return (headword ? i18n.t('annotation-comment-entry', { name: headword, text: definition }) : definition).slice(0, limit);
      }
    } else if (group.kind === 'online' && !translation) {
      for (const result of group.results) {
        const text = plainComment(result.text, limit);
        if (!text) continue;
        const source = plainComment(sourceDisplayName(group.source, i18n), limit / 2);
        translation = (source ? i18n.t('annotation-comment-entry', { name: source, text }) : text).slice(0, limit);
        break;
      }
    }
  }
  return translation;
}

export async function saveSelectionAnnotation({ view, readerWindow, Cu, annotation, type, color, comment = '', readOnly = false, i18n = defaultI18n }) {
  const { t } = i18n;
  if (readOnly) throw new Error(t('annotation-error-read-only'));
  if (!['highlight', 'underline'].includes(type)) throw new Error(t('annotation-error-type'));
  if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)) throw new Error(t('annotation-error-color'));
  if (!readerWindow || typeof Cu?.cloneInto !== 'function' || typeof view?._onAddAnnotation !== 'function') {
    throw new Error(t('annotation-error-reader'));
  }
  // The plugin and reader execute in different Gecko compartments. A plain
  // plugin object can hide even its color property from the reader. Follow
  // Zotero's host bridge: clone the complete data into the reader window.
  const data = JSON.parse(JSON.stringify(annotation));
  data.type = type; data.color = color;
  const normalizedComment = plainComment(comment, 2000);
  if (normalizedComment) data.comment = normalizedComment;
  if (!data.sortIndex || !data.position || !Number.isInteger(data.position.pageIndex)
      || !Array.isArray(data.position.rects) || !data.position.rects.length) {
    throw new Error(t('annotation-error-position'));
  }
  const payload = Cu.cloneInto(data, readerWindow);
  const saved = await view._onAddAnnotation(payload, false);
  if (!saved) throw new Error(t('annotation-error-save'));
  return saved;
}

// Intercept only the reader's text-selection popup callback, never its
// annotation storage, highlight tool or other popup callbacks.
export function replaceSelectionMenu(view, { enabled, onPopup, onError }) {
  const original = view._onSetSelectionPopup;
  if (typeof original !== 'function' || typeof view._onAddAnnotation !== 'function') return null;
  let popup = view._selectionPopup || null, disposed = false, previousEnabled = enabled();
  function callback(value) {
    popup = value || null;
    if (!disposed && enabled() && popup?.annotation) {
      original.call(view, null);
      try { onPopup(popup); }
      catch (e) { original.call(view, popup); onError?.(e); }
      return;
    }
    return original.call(view, value);
  }
  view._onSetSelectionPopup = callback;
  if (enabled() && popup?.annotation) callback(popup);
  return {
    get popup() { return popup; },
    refresh() {
      const currentEnabled = enabled();
      if (currentEnabled === previousEnabled) return;
      previousEnabled = currentEnabled;
      if (currentEnabled && popup?.annotation) callback(popup);
      else original.call(view, currentEnabled ? null : popup);
    },
    dispose() {
      disposed = true;
      // Another extension may have wrapped our callback after attachment.
      // Leave its wrapper intact; ours becomes a transparent pass-through.
      if (view._onSetSelectionPopup === callback) view._onSetSelectionPopup = original;
      if (popup?.annotation) original.call(view, popup);
      popup = null;
    },
  };
}

export function renderSelectionTools(doc, target, { color, setColor, add, readOnly = false, onStatus, attachComment = false, setAttachComment, i18n }) {
  const ui = typeof i18n === 'function'
    ? i18n()
    : (typeof i18n === 'string' ? createI18n(i18n) : (i18n || defaultI18n));
  const { t } = ui;
  target.hidden = false;
  const palette = element(doc, 'div'); palette.className = 'annotation-colors';
  const buttons = [];
  let selectedColor = ANNOTATION_COLORS.some(([, value]) => value === color) ? color : ANNOTATION_COLORS[0][1];
  const update = () => buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.color === selectedColor)));
  ANNOTATION_COLORS.forEach(([fallbackLabel, value], index) => {
    const label = t(ANNOTATION_COLOR_KEYS[index]) || fallbackLabel;
    const button = element(doc, 'button'); button.type = 'button'; button.className = 'annotation-color';
    button.title = label; button.setAttribute('aria-label', label); button.dataset.color = value;
    button.style.setProperty('--annotation-color', value); button.disabled = readOnly;
    button.addEventListener('click', () => { selectedColor = value; setColor(value); update(); });
    buttons.push(button); palette.append(button);
  });
  update();
  const actions = element(doc, 'div'); actions.className = 'annotation-actions';
  let includeComment = Boolean(attachComment);
  const commentToggle = element(doc, 'label'); commentToggle.className = 'annotation-comment-toggle';
  const commentInput = element(doc, 'input'); commentInput.type = 'checkbox';
  commentInput.checked = includeComment; commentInput.disabled = readOnly;
  commentInput.addEventListener('change', () => {
    includeComment = Boolean(commentInput.checked);
    setAttachComment?.(includeComment);
  });
  commentToggle.append(commentInput, element(doc, 'span', t('annotation-attach-comment')));
  let saved = false;
  for (const [type, labelKey] of [['highlight', 'annotation-highlight'], ['underline', 'annotation-underline']]) {
    const button = element(doc, 'button', t(labelKey)); button.type = 'button'; button.disabled = readOnly;
    button.addEventListener('click', async () => {
      if (saved) return;
      saved = true; for (const action of actions.children) action.disabled = true; commentInput.disabled = true;
      try { await add(type, selectedColor, { attachComment: includeComment }); onStatus(t(type === 'highlight' ? 'annotation-saved-highlight' : 'annotation-saved-underline')); }
      catch (e) { saved = false; for (const action of actions.children) action.disabled = readOnly; commentInput.disabled = readOnly; onStatus(t('annotation-save-failed', { error: e?.message ?? String(e) })); }
    });
    actions.append(button);
  }
  // Clicking our toolbar should not collapse the PDF selection before the
  // annotation action receives its captured position/text, while still letting
  // the native attach-comment checkbox toggle normally.
  const isToggle = node => !!(node?.closest?.('input,label')
    || ['input', 'label'].includes(String(node?.tagName || '').toLowerCase()));
  target.addEventListener('pointerdown', event => { if (!isToggle(event.target)) event.preventDefault(); });
  target.append(palette, actions, commentToggle);
  if (readOnly) target.append(element(doc, 'small', t('annotation-read-only')));
}

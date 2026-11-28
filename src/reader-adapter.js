/* SPDX-License-Identifier: GPL-3.0-or-later */
import { readSelection, queryFromText } from './selection-query.js';

export const SUPPORTED_READER_TYPES = Object.freeze(['pdf', 'epub', 'snapshot']);
const isTextReader = type => type === 'epub' || type === 'snapshot';

export function readerInput(Zotero, reader, view, win, text = '') {
  const selected = text ? null : readSelection(win, view, { readerType: reader?.type });
  const query = text ? queryFromText(text, 'manual') : selected.query || { text: '', candidates: [], source: 'manual' };
  const range = isTextReader(reader?.type) ? undefined :
    view?._selectionRanges?.find(range => !range.collapsed && range.anchorOffset !== range.headOffset);
  const annotation = selected?.query ? { text: selected.query.text, position: { pageIndex: range?.position?.pageIndex ?? range?.pageIndex } } : undefined;
  return { query, context: readerContext(Zotero, reader, view, annotation) };
}
// Internal reader fields are inspected here and are optional. Callers can keep
// the native selection menu and manual query when a capability is unavailable.
export function readerViews(reader, Cu) {
  const readerType = reader?.type;
  if (!SUPPORTED_READER_TYPES.includes(readerType)) return [];
  const internal = reader._internalReader;
  return [internal?._primaryView, internal?._secondaryView].flatMap(view => {
    try {
      const win = view?._iframeWindow && Cu.unwaiveXrays(view._iframeWindow);
      return win?.document?.body && (readerType !== 'pdf' || (win.wrappedJSObject || win).PDFViewerApplication)
        ? [{ view, win, internal, readerWindow: reader._iframeWindow, reader, readerType }] : [];
    } catch { return []; }
  });
}
export function readerContext(Zotero, reader, view, annotation, anchor = {}) {
  const item = reader?.itemID && Zotero.Items?.get(reader.itemID);
  const parent = item?.parentItemID && Zotero.Items?.get(item.parentItemID);
  const identity = {
    itemID: item?.id || null, itemKey: item?.key || '', libraryID: item?.libraryID || null,
    title: parent?.getField?.('title') || item?.getField?.('title') || '', parentID: item?.parentItemID || null,
  };
  const cleanSentence = text => text.replace(/[\u00ad\u200b]/g, '').replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (isTextReader(reader?.type)) {
    const page = annotation?.position?.pageIndex;
    return { ...identity, pageIndex: Number.isInteger(page) && page >= 0 ? page : null,
      sentence: cleanSentence(annotation?.text || anchor.sentence || ''), sourceURL: '' };
  }
  const library = item && Zotero.Libraries?.get(item.libraryID);
  const pageWindow = view?._iframeWindow?.wrappedJSObject || view?._iframeWindow;
  const pageIndex = annotation?.position?.pageIndex ?? anchor.pageIndex ?? Math.max(0, (pageWindow?.PDFViewerApplication?.pdfViewer?.currentPageNumber || 1) - 1);
  let sentence = annotation?.text || '';
  const chars = view?._pdfPages?.[pageIndex]?.chars;
  if (!sentence && Number.isInteger(anchor.start) && Array.isArray(chars)) {
    const before = chars.slice(Math.max(0, anchor.start - 180), anchor.start).map(char => char.c + (char.spaceAfter ? ' ' : '')).join('');
    const after = chars.slice(anchor.start, Math.min(chars.length, (anchor.end || anchor.start) + 180)).map(char => char.c + (char.spaceAfter ? ' ' : '')).join('');
    sentence = before.split(/[.!?。！？]\s+/).at(-1) + after.split(/[.!?。！？]\s+/)[0];
  }
  let groupID;
  if (library?.libraryType === 'group') groupID = Zotero.Groups?.getGroupIDFromLibraryID?.(item.libraryID);
  const route = library?.libraryType === 'group' ? groupID ? 'groups/' + groupID : '' : 'library';
  const sourceURL = item?.key && route ? `zotero://open-pdf/${route}/items/${encodeURIComponent(item.key)}?page=${pageIndex + 1}` : '';
  return {
    ...identity, pageIndex, sentence: cleanSentence(sentence), sourceURL,
  };
}

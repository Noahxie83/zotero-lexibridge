/* SPDX-License-Identifier: GPL-3.0-or-later */
import { MAX_TRANSLATION_TEXT, activePdfRanges, isReaderBodyContent, isShortSelection, pdfContextSentence,
  queryFromText, readSelection, sentenceAround } from './selection-query.js';

export const SUPPORTED_READER_TYPES = Object.freeze(['pdf', 'epub', 'snapshot']);
const isTextReader = type => type === 'epub' || type === 'snapshot';
const isPageIndex = value => Number.isInteger(value) && value >= 0;
const cleanSentence = text => typeof text === 'string'
  ? text.replace(/[\u00ad\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, 2000) : '';

export function readerInput(Zotero, reader, view, win, text = '') {
  const selected = text ? null : readSelection(win, view, { readerType: reader?.type });
  const query = text ? queryFromText(text, 'manual') : selected?.query || { text: '', candidates: [], source: 'manual' };
  const annotation = selected?.query && { text: selected.query.translationText };
  return { query, context: readerContext(Zotero, reader, view, annotation, undefined, win) };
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

function textSelectionSentence(view, win, text) {
  try {
    const contentWindow = win ?? view?._iframeWindow;
    const selection = contentWindow?.getSelection?.();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return '';
    const { anchorNode, focusNode, anchorOffset, focusOffset } = selection;
    if (anchorNode !== focusNode || anchorNode?.nodeType !== 3
        || !isReaderBodyContent(anchorNode, contentWindow.document)
        || !Number.isInteger(anchorOffset) || !Number.isInteger(focusOffset)) return '';
    const start = Math.min(anchorOffset, focusOffset), end = Math.max(anchorOffset, focusOffset);
    const data = anchorNode.data;
    if (start < 0 || end > data.length || end <= start || end - start > MAX_TRANSLATION_TEXT
        || cleanSentence(data.slice(start, end)).normalize('NFC') !== text.normalize('NFC')) return '';
    return sentenceAround(data, start, end);
  } catch {
    // The reader can dispose of its content window while handling a selection.
    return '';
  }
}

export function readerContext(Zotero, reader, view, annotation, anchor = {}, win) {
  const item = reader?.itemID && Zotero.Items?.get(reader.itemID);
  const parent = item?.parentItemID && Zotero.Items?.get(item.parentItemID);
  const identity = {
    itemID: item?.id || null, itemKey: item?.key || '', libraryID: item?.libraryID || null,
    title: parent?.getField?.('title') || item?.getField?.('title') || '', parentID: item?.parentItemID || null,
  };
  const selected = cleanSentence(annotation?.text);
  const anchoredSentence = cleanSentence(anchor.sentence);
  let sentence = selected || anchoredSentence;
  if (isTextReader(reader?.type)) {
    const page = annotation?.position?.pageIndex ?? anchor.pageIndex;
    if (isShortSelection(sentence)) {
      sentence = anchoredSentence.length > sentence.length ? anchoredSentence
        : cleanSentence(textSelectionSentence(view, win, sentence)) || sentence;
    }
    return { ...identity, pageIndex: isPageIndex(page) ? page : null, sentence, sourceURL: '' };
  }
  const library = item && Zotero.Libraries?.get(item.libraryID);
  const pageWindow = view?._iframeWindow?.wrappedJSObject || view?._iframeWindow;
  const ranges = selected ? activePdfRanges(view) : [];
  const range = ranges[0];
  const rangePage = range?.position?.pageIndex ?? range?.pageIndex;
  const pageIndex = [annotation?.position?.pageIndex, anchor.pageIndex, rangePage,
    (pageWindow?.PDFViewerApplication?.pdfViewer?.currentPageNumber || 1) - 1].find(isPageIndex) ?? 0;
  if (!sentence || (isShortSelection(selected) && !annotation?.position?.nextPageRects?.length)) {
    const chars = view?._pdfPages?.[pageIndex]?.chars;
    const anchored = anchor.pageIndex == null || anchor.pageIndex === pageIndex
      ? pdfContextSentence(chars, anchor.start, anchor.end, selected) : '';
    if (anchored) sentence = anchored;
    else if (ranges.length === 1 && rangePage === pageIndex
        && Number.isInteger(range.anchorOffset) && Number.isInteger(range.headOffset)) {
      const { anchorOffset, headOffset } = range;
      sentence = pdfContextSentence(chars, Math.min(anchorOffset, headOffset), Math.max(anchorOffset, headOffset), selected) || sentence;
    }
  }
  let groupID;
  if (library?.libraryType === 'group') groupID = Zotero.Groups?.getGroupIDFromLibraryID?.(item.libraryID);
  const route = library?.libraryType === 'group' ? groupID ? 'groups/' + groupID : '' : 'library';
  const sourceURL = item?.key && route ? `zotero://open-pdf/${route}/items/${encodeURIComponent(item.key)}?page=${pageIndex + 1}` : '';
  return {
    ...identity, pageIndex, sentence: cleanSentence(sentence), sourceURL,
  };
}

/*
 * Original click-to-word implementation for Zotero's PDF reader.
 * Coordinates are CSS client coordinates in the PDF view's own window.
 * The optional view argument is Zotero's _primaryView or _secondaryView.
 * No selection, annotation, page state, or DOM style is changed.
 */
import { isReaderBodyContent, sentenceAround } from './selection-query.js';

const WORD = /[\p{L}\p{M}\p{N}\u00ad\u200b]+(?:['’\u2010\u2011-][\p{L}\p{M}\p{N}\u00ad\u200b]+)*/gu;
const TOKEN_CHARACTER = /^[\p{L}\p{M}\p{N}'’\u2010\u2011\u00ad\u200b-]+$/u;
const INVISIBLE = /^[\u00ad\u200b]+$/u;
const WRAP_HYPHEN = /^[-\u00ad\u2010\u2011]$/u;
const MAX_WORD_LENGTH = 128;

function normalizeWord(value) {
  const word = value.normalize("NFKC")
    .replace(/[\u00ad\u200b]/g, "")
    .replace(/’/g, "'")
    .replace(/[\u2010\u2011]/g, "-")
    .replace(/^['-]+|['-]+$/g, "");
  return word.length <= MAX_WORD_LENGTH && /\p{L}/u.test(word) ? word : "";
}

function contains(rect, x, y) {
  return rect && rect.width > 0 && rect.height > 0
    && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function pageAtPoint(doc, x, y) {
  const element = doc.elementFromPoint(x, y);
  const page = element?.closest?.(".page[data-page-number]");
  if (page) return page;
  // Overlay elements can occupy a separate branch of the PDF document.
  for (const candidate of doc.querySelectorAll(".page[data-page-number]")) {
    if (contains(candidate.getBoundingClientRect(), x, y)) return candidate;
  }
  return null;
}

function caretAtPoint(doc, x, y) {
  if (typeof doc.caretPositionFromPoint === "function") {
    const caret = doc.caretPositionFromPoint(x, y);
    return { node: caret?.offsetNode, offset: caret?.offset };
  } else if (typeof doc.caretRangeFromPoint === "function") {
    const caret = doc.caretRangeFromPoint(x, y);
    return { node: caret?.startContainer, offset: caret?.startOffset };
  }
  return {};
}

function fromCaret(doc, x, y, acceptsNode, onContext, pageIndex, onRect) {
  const { node, offset } = caretAtPoint(doc, x, y);
  if (node?.nodeType !== 3 || !acceptsNode(node)) return "";

  // A caret may land beside the glyph, so offset alone is insufficient.
  // The Range rectangle check rejects margins, line gaps, and punctuation.
  for (const match of node.data.matchAll(WORD)) {
    const end = match.index + match[0].length;
    if (offset < match.index || offset > end) continue;
    const range = doc.createRange();
    range.setStart(node, match.index);
    range.setEnd(node, end);
    const hit = Array.from(range.getClientRects()).find(rect => contains(rect, x, y));
    if (hit) {
      const word = normalizeWord(match[0]);
      if (word) onRect?.({ left: hit.left, top: hit.top, right: hit.right, bottom: hit.bottom });
      if (word && onContext) {
        const context = { sentence: sentenceAround(node.data, match.index, end) };
        if (Number.isInteger(pageIndex) && pageIndex >= 0) context.pageIndex = pageIndex;
        onContext(context);
      }
      return word;
    }
  }
  return "";
}

function validRect(rect) {
  return Array.isArray(rect) && rect.length >= 4 && Number.isFinite(rect[0]) && Number.isFinite(rect[1])
    && Number.isFinite(rect[2]) && Number.isFinite(rect[3]);
}

function validCharacter(char) {
  return char && (!char.ignorable || INVISIBLE.test(char.c || '')) && typeof char.c === "string"
    && TOKEN_CHARACTER.test(char.c) && validRect(char.rect);
}

function box(rect) {
  return {
    left: Math.min(rect[0], rect[2]),
    right: Math.max(rect[0], rect[2]),
    bottom: Math.min(rect[1], rect[3]),
    top: Math.max(rect[1], rect[3]),
  };
}

function adjacent(left, right) {
  if (!validCharacter(left) || !validCharacter(right)) return false;
  if (left.wordBreakAfter || left.spaceAfter || left.lineBreakAfter
      || left.paragraphBreakAfter) return false;
  // Most PDFs provide word-boundary flags. Geometry also protects against
  // joining different columns or lines when a PDF lacks useful spacing.
  const a = box(left.inlineRect || left.rect);
  const b = box(right.inlineRect || right.rect);
  const minHeight = Math.min(a.top - a.bottom, b.top - b.bottom);
  const minWidth = Math.min(a.right - a.left, b.right - b.left);
  const verticalOverlap = Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom);
  const horizontalOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const horizontalGap = Math.max(0, a.left - b.right, b.left - a.right);
  const verticalGap = Math.max(0, a.bottom - b.top, b.bottom - a.top);
  return (verticalOverlap >= minHeight * 0.3 && horizontalGap <= minHeight * 0.5)
    || (horizontalOverlap >= minWidth * 0.3 && verticalGap <= minWidth * 0.5);
}

function wordStart(chars, at) {
  let start = at;
  while (start > 0 && at - start < MAX_WORD_LENGTH && adjacent(chars[start - 1], chars[start])) start--;
  return start;
}

function wordEnd(chars, at, start) {
  let end = at + 1;
  while (end < chars.length && end - start < MAX_WORD_LENGTH && adjacent(chars[end - 1], chars[end])) end++;
  return end;
}

function significantGlyph(chars, at, direction) {
  for (let skipped = 0; at >= 0 && at < chars.length && skipped < MAX_WORD_LENGTH; at += direction, skipped++) {
    const glyph = chars[at];
    if (!glyph || WRAP_HYPHEN.test(glyph.c) ||
        !(glyph.ignorable || /^\s*$/u.test(glyph.c) || INVISIBLE.test(glyph.c))) return at;
  }
  return -1;
}

function viewportBox(rect, viewport) {
  if (typeof viewport.convertToViewportPoint !== "function") return box(rect);
  const a = viewport.convertToViewportPoint(rect[0], rect[1]);
  const b = viewport.convertToViewportPoint(rect[2], rect[3]);
  return box([...a, ...b]);
}

const centerY = rect => (rect.bottom + rect.top) / 2;

function sameColumn(chars, left, hyphen, right, viewport) {
  const prev = viewportBox(chars[left].rect, viewport), next = viewportBox(chars[right].rect, viewport);
  const lineHeight = Math.max(prev.top - prev.bottom, next.top - next.bottom);
  const prevY = centerY(prev), down = centerY(next) - prevY;
  if (!(lineHeight > 0 && down >= lineHeight / 2 && down <= 3 * lineHeight)) return false;
  let lineRight = prev.right;
  const markRect = chars[hyphen].rect;
  if (validRect(markRect)) {
    const mark = viewportBox(markRect, viewport);
    if (mark.right > mark.left && mark.top > mark.bottom) {
      if (Math.abs(centerY(mark) - prevY) > lineHeight / 2 ||
          mark.left > prev.right + lineHeight / 2 || mark.right < prev.left) return false;
      lineRight = Math.max(lineRight, mark.right);
    }
  }
  if (next.left > lineRight) return false;

  // Find the previous line's left edge so a column jump to the left is
  // rejected too. Allow a modest change in indentation on the next line.
  const indent = 3 * lineHeight;
  let lineLeft = prev.left;
  for (let at = left - 1; at >= 0; at--) {
    const glyph = chars[at];
    if (!glyph || glyph.lineBreakAfter || glyph.paragraphBreakAfter) break;
    if (!validCharacter(glyph)) continue;
    const rect = viewportBox(glyph.rect, viewport);
    if (Math.abs(centerY(rect) - prevY) > lineHeight / 2 ||
        rect.right < lineLeft - indent || rect.left > lineRight) break;
    lineLeft = Math.min(lineLeft, rect.left);
  }
  return next.left >= lineLeft - indent;
}

function wrappedWord(chars, hyphen, viewport, hit) {
  if (!WRAP_HYPHEN.test(chars[hyphen]?.c)) return;
  const left = significantGlyph(chars, hyphen - 1, -1);
  const right = significantGlyph(chars, hyphen + 1, 1);
  if (!validCharacter(chars[left]) || !/[\p{L}\p{M}\p{N}]$/u.test(chars[left].c) ||
      !validCharacter(chars[right]) || !/^\p{L}/u.test(chars[right].c)) return;
  if (left !== hyphen - 1 && chars.slice(left + 1, hyphen).some(glyph => /\s/u.test(glyph.c))) return;
  if (chars[left].spaceAfter) return;
  const boundary = chars.slice(left, right);
  if (boundary.some(glyph => glyph.paragraphBreakAfter) || !boundary.some(glyph => glyph.lineBreakAfter) ||
      !sameColumn(chars, left, hyphen, right, viewport)) return;
  const start = wordStart(chars, left);
  const end = wordEnd(chars, right, right);
  if (hit < start || hit >= end || adjacent(chars[start - 1], chars[start]) || adjacent(chars[end - 1], chars[end])) return;
  const first = normalizeWord(chars.slice(start, left + 1).map(glyph => glyph.c).join(""));
  const second = normalizeWord(chars.slice(right, end).map(glyph => glyph.c).join(""));
  const word = first + (chars[hyphen].c === "\u00ad" ? "" : "-\n") + second;
  if (first && second && word.length <= MAX_WORD_LENGTH) return { word, start, end };
}

// The word's box in client coordinates, so the popup can stay clear of it.
function clientBox(chars, start, end, viewport, surface) {
  if (typeof viewport.convertToViewportPoint !== "function") return;
  const boxes = chars.slice(start, end).filter(char => validRect(char?.rect)).map(char => viewportBox(char.rect, viewport));
  const scaleX = surface.width / viewport.width, scaleY = surface.height / viewport.height;
  return {
    left: surface.left + Math.min(...boxes.map(item => item.left)) * scaleX,
    right: surface.left + Math.max(...boxes.map(item => item.right)) * scaleX,
    top: surface.top + Math.min(...boxes.map(item => item.bottom)) * scaleY,
    bottom: surface.top + Math.max(...boxes.map(item => item.top)) * scaleY,
  };
}

function fromCharacterGeometry(win, page, pageIndex, view, x, y, onContext, onRect) {
  if (!Number.isInteger(pageIndex) || pageIndex < 0) return "";
  const chars = view?._pdfPages?.[pageIndex]?.chars;
  if (!Array.isArray(chars) || !chars.length) return "";

  const contentWindow = win.wrappedJSObject || win;
  const viewer = contentWindow.PDFViewerApplication?.pdfViewer;
  const pageView = viewer?.getPageView?.(pageIndex) || viewer?._pages?.[pageIndex];
  const viewport = pageView?.viewport;
  if (typeof viewport?.convertToPdfPoint !== "function") return "";

  // The canvas wrapper measures the displayed page without its border.
  // Mapping through the viewport covers PDF rotation, zoom, and HiDPI.
  const surface = page.querySelector(".canvasWrapper") || page;
  const rect = surface.getBoundingClientRect();
  if (!contains(rect, x, y) || !viewport.width || !viewport.height) return "";
  const localX = (x - rect.left) * viewport.width / rect.width;
  const localY = (y - rect.top) * viewport.height / rect.height;
  const [pdfX, pdfY] = viewport.convertToPdfPoint(localX, localY);

  let hit = -1;
  let bestDistance = Infinity;
  for (let index = 0; index < chars.length; index++) {
    const char = chars[index];
    const wrapMark = char?.ignorable && (char.lineBreakAfter || chars[index - 1]?.lineBreakAfter)
      && WRAP_HYPHEN.test(char.c) && validRect(char.rect);
    if ((!validCharacter(char) && !wrapMark) || INVISIBLE.test(char.c)) continue;
    const r = box(char.rect);
    if (pdfX < r.left || pdfX > r.right || pdfY < r.bottom || pdfY > r.top) continue;
    const distance = Math.hypot(pdfX - (r.left + r.right) / 2, pdfY - (r.bottom + r.top) / 2);
    if (distance < bestDistance) {
      hit = index;
      bestDistance = distance;
    }
  }
  if (hit < 0) return "";

  const start = wordStart(chars, hit);
  const end = wordEnd(chars, hit, start);
  const last = significantGlyph(chars, end - 1, -1);
  const trailing = WRAP_HYPHEN.test(chars[last]?.c) ? last : significantGlyph(chars, end, 1);
  const leading = significantGlyph(chars, start - 1, -1);
  const wrapped = wrappedWord(chars, trailing, viewport, hit) || wrappedWord(chars, leading, viewport, hit);
  if (wrapped) {
    onContext?.({ pageIndex, start: wrapped.start, end: wrapped.end });
    onRect?.(clientBox(chars, wrapped.start, wrapped.end, viewport, rect));
    return wrapped.word;
  }
  const word = normalizeWord(chars.slice(start, end).map(char => char.c).join(""));
  if (word) {
    onContext?.({ pageIndex, start, end });
    onRect?.(clientBox(chars, start, end, viewport, rect));
  }
  return word;
}

/**
 * Get a word at a single reader click, without changing Zotero's selection.
 *
 * @param {Window} win Content iframe window (not the outer reader window).
 * @param {number} x MouseEvent.clientX in that same window.
 * @param {number} y MouseEvent.clientY in that same window.
 * @param {object} [view] The corresponding Zotero PDF view, if accessible.
 * @returns {string} A normalized word, or an empty string for a non-word hit.
 */
export function wordAtPoint(win, x, y, view, onContext, { readerType = 'pdf', onRect } = {}) {
  if (!win || !Number.isFinite(x) || !Number.isFinite(y)) return "";
  try {
    if (readerType !== 'pdf') {
      const { document: doc } = win;
      if (!isReaderBodyContent(doc.elementFromPoint(x, y), doc)) return "";
      return fromCaret(doc, x, y, node => isReaderBodyContent(node, doc), onContext, undefined, onRect);
    }
    const page = pageAtPoint(win.document, x, y);
    if (!page) return "";
    const pageIndex = Number(page.dataset?.pageNumber) - 1;
    // Cached character geometry can join a word fragmented across font spans
    // and still works when an annotation overlay blocks the DOM caret API.
    try {
      const geometricWord = fromCharacterGeometry(win, page, pageIndex, view, x, y, onContext, onRect);
      if (geometricWord) return geometricWord;
    } catch {
      // Internal reader fields can disappear while a tab is being closed.
    }
    return fromCaret(win.document, x, y, node => page.contains(node) && node.parentElement?.closest(".textLayer"),
      onContext, pageIndex, onRect);
  } catch {
    return "";
  }
}

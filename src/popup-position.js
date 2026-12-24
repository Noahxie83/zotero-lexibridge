/* SPDX-License-Identifier: GPL-3.0-or-later */

// Coordinates belong to the reader iframe's viewport, just like position:fixed.
const MARGIN = 8;
const GAP = 8;
// Without a word rectangle, keep this far from the clicked point.
const POINT_X = 60;
const POINT_Y = 18;
// Below these sizes a popup shows its toolbars but hardly any definition.
const COMFORTABLE_HEIGHT = 240;
const COMFORTABLE_WIDTH = 320;
const MINIMUM_HEIGHT = 160;

function wordZone(rect) {
  const values = [rect?.left, rect?.top, rect?.right, rect?.bottom];
  if (!values.every(Number.isFinite)) return;
  const [left, top, right, bottom] = values;
  return { left: Math.min(left, right) - GAP, right: Math.max(left, right) + GAP,
    top: Math.min(top, bottom) - GAP, bottom: Math.max(top, bottom) + GAP };
}

// The side depends only on the viewport and the word, never on the size of the
// popup, so growing content cannot flip the popup or push it over the word.
export function choosePlacement({ width, height, x, y, rect }) {
  const point = { left: x - POINT_X, right: x + POINT_X, top: y - POINT_Y, bottom: y + POINT_Y };
  const vertical = zone => {
    const above = zone.top - MARGIN, below = height - MARGIN - zone.bottom;
    return below >= above ? { side: 'below', zone, height: below } : { side: 'above', zone, height: above };
  };
  const word = wordZone(rect);
  // A long selection may leave no room around it. Then avoid only its end.
  for (const zone of word ? [word, point] : [point]) {
    const choice = vertical(zone);
    if (choice.height >= COMFORTABLE_HEIGHT) return choice;
    const before = zone.left - MARGIN, after = width - MARGIN - zone.right;
    if (Math.max(before, after) >= COMFORTABLE_WIDTH) {
      return { side: after >= before ? 'right' : 'left', zone, height: height - 2 * MARGIN, width: Math.max(before, after) };
    }
  }
  const choice = vertical(point);
  // A tiny viewport cannot show both, so keep the popup usable.
  return { ...choice, height: Math.max(choice.height, Math.min(MINIMUM_HEIGHT, height - 2 * MARGIN)) };
}

export function createPopupPosition({ host, header, win, x, y, anchorRect, state, resizeHandle, resizeTarget, onResizeEnd }) {
  const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
  const anchorX = finite(state?.x, finite(x, 0));
  const anchorY = finite(state?.y, finite(y, 0));
  const rect = state ? state.rect : anchorRect;
  let mode = state?.mode === 'manual' && Number.isFinite(state.left) && Number.isFinite(state.top)
    ? 'manual' : 'auto';
  let left = finite(state?.left, anchorX + 12);
  let top = finite(state?.top, anchorY + POINT_Y);
  let disposed = false;
  let drag;
  let resizing;
  const doc = host.ownerDocument || win.document;

  const isInteractive = target => {
    if (!target) return true;
    if (typeof target.closest === 'function' &&
        target.closest('button,input,select,textarea,a,[role="button"]')) return true;
    for (let node = target; node && node !== header; node = node.parentNode) {
      if (/^(button|input|select|textarea|a)$/i.test(node.tagName || '') ||
          node.role === 'button' || node.getAttribute?.('role') === 'button') return true;
    }
    return false;
  };

  // The card's own CSS combines these limits with the configured size.
  const limit = (name, value) => {
    const text = Number.isFinite(value) ? Math.max(0, Math.floor(value)) + 'px' : '';
    if (host.style.setProperty) host.style.setProperty(name, text);
    else host.style[name] = text;
  };
  const clamp = () => {
    const rect = host.getBoundingClientRect();
    left = Math.max(MARGIN, Math.min(left, win.innerWidth - rect.width - MARGIN));
    top = Math.max(MARGIN, Math.min(top, win.innerHeight - rect.height - MARGIN));
    host.style.left = left + 'px';
    host.style.top = top + 'px';
    host.style.bottom = 'auto';
  };
  const place = () => {
    const choice = choosePlacement({ width: win.innerWidth, height: win.innerHeight, x: anchorX, y: anchorY, rect });
    const { side, zone } = choice;
    limit('--popup-space', choice.height);
    limit('--popup-room', choice.width);
    const size = host.getBoundingClientRect();
    left = side === 'right' ? zone.right : side === 'left' ? zone.left - size.width : anchorX + 12;
    const wanted = side === 'below' ? zone.bottom : side === 'above' ? zone.top - size.height : zone.top;
    top = wanted;
    clamp();
    if (side === 'above' && top === wanted) {
      // Anchor the lower edge so content grows upward without a visible jump.
      host.style.top = 'auto';
      host.style.bottom = win.innerHeight - zone.top + 'px';
    }
  };
  const position = () => {
    if (disposed || drag || resizing) return;
    if (mode === 'auto') { place(); return; }
    // Grow downward from the chosen corner instead of moving it.
    limit('--popup-space', Math.max(COMFORTABLE_HEIGHT, win.innerHeight - top - MARGIN));
    limit('--popup-room');
    clamp();
  };
  // Pointer gestures work from the upper-left corner at its current size.
  const holdCorner = () => {
    const rect = host.getBoundingClientRect();
    left = rect.left; top = rect.top;
    limit('--popup-space', rect.height);
    host.style.top = top + 'px';
    host.style.bottom = 'auto';
  };
  const suppress = event => {
    event.preventDefault?.();
    event.stopPropagation?.();
  };
  const lockSelection = () => {
    const selectionStyle = doc?.documentElement?.style;
    const saved = {
      selectionStyle,
      selectionValue: selectionStyle?.getPropertyValue
        ? selectionStyle.getPropertyValue('user-select') : selectionStyle?.userSelect,
      selectionPriority: selectionStyle?.getPropertyPriority?.('user-select') || '',
    };
    if (selectionStyle?.setProperty) selectionStyle.setProperty('user-select', 'none', 'important');
    else if (selectionStyle) selectionStyle.userSelect = 'none';
    return saved;
  };
  const restoreSelection = saved => {
    if (!saved?.selectionStyle) return;
    const { selectionStyle, selectionValue, selectionPriority } = saved;
    if (selectionStyle.setProperty) {
      if (selectionValue) selectionStyle.setProperty('user-select', selectionValue, selectionPriority);
      else selectionStyle.removeProperty('user-select');
    } else selectionStyle.userSelect = selectionValue;
  };
  const preventSelection = event => { if (drag || resizing) event.preventDefault?.(); };
  const end = event => {
    if (!drag || (event?.pointerId != null && event.pointerId !== drag.pointerId)) return;
    const finished = drag;
    drag = undefined;
    if (header.dataset) delete header.dataset.dragging;
    win.removeEventListener('pointermove', move, true);
    win.removeEventListener('pointerup', end, true);
    win.removeEventListener('pointercancel', end, true);
    win.removeEventListener('blur', end, true);
    win.removeEventListener('selectstart', preventSelection, true);
    restoreSelection(finished);
    // Capture may already have been released by cancellation, DOM removal or
    // window teardown. Selection and listeners must still be restored.
    try { header.releasePointerCapture?.(finished.pointerId); } catch (_) { /* already released */ }
    position();
    if (event?.type === 'pointerup' || event?.type === 'pointercancel') suppress(event);
  };
  const move = event => {
    if (!drag || event.pointerId !== drag.pointerId ||
        !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    left = drag.left + event.clientX - drag.x;
    top = drag.top + event.clientY - drag.y;
    mode = 'manual';
    clamp();
    suppress(event);
  };
  const start = event => {
    if (disposed || drag || resizing || isInteractive(event.target) || event.button !== 0 || event.isPrimary === false ||
        !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    holdCorner();
    drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left, top, ...lockSelection() };
    if (header.dataset) header.dataset.dragging = 'true';
    win.addEventListener('pointermove', move, true);
    win.addEventListener('pointerup', end, true);
    win.addEventListener('pointercancel', end, true);
    win.addEventListener('blur', end, true);
    win.addEventListener('selectstart', preventSelection, true);
    try { header.setPointerCapture?.(event.pointerId); } catch (_) { /* window listeners are the fallback */ }
    suppress(event);
  };

  const endResize = event => {
    if (!resizing || (event?.pointerId != null && event.pointerId !== resizing.pointerId)) return;
    const finished = resizing;
    resizing = undefined;
    win.removeEventListener('pointermove', moveResize, true);
    win.removeEventListener('pointerup', endResize, true);
    win.removeEventListener('pointercancel', endResize, true);
    win.removeEventListener('blur', endResize, true);
    win.removeEventListener('selectstart', preventSelection, true);
    restoreSelection(finished);
    try { resizeHandle?.releasePointerCapture?.(finished.pointerId); } catch (_) { /* already released */ }
    if (event?.type === 'pointerup' || event?.type === 'pointercancel') suppress(event);
    position();
    if (!disposed && finished.moved && event?.type !== 'pointercancel') {
      onResizeEnd?.(Math.round(finished.currentWidth), Math.round(finished.currentHeight));
    }
  };
  const moveResize = event => {
    if (!resizing || event.pointerId !== resizing.pointerId ||
        !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    const maxWidth = Math.min(1000, Math.max(320, win.innerWidth - left - 8));
    const maxHeight = Math.min(1000, Math.max(240, win.innerHeight - top - 8));
    const width = Math.max(320, Math.min(maxWidth, resizing.width + event.clientX - resizing.x));
    const height = Math.max(240, Math.min(maxHeight, resizing.height + event.clientY - resizing.y));
    resizing.currentWidth = width;
    resizing.currentHeight = height;
    resizing.moved = true;
    mode = 'manual';
    const surface = resizing.surface;
    if (surface?.style) {
      surface.style.width = Math.round(width) + 'px';
      surface.style.height = Math.round(height) + 'px';
      surface.style.maxHeight = Math.round(height) + 'px';
    }
    suppress(event);
  };
  const startResize = event => {
    if (disposed || drag || resizing || event.button !== 0 || event.isPrimary === false ||
        !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY)) return;
    holdCorner();
    const surface = resizeTarget || host.shadowRoot?.querySelector?.('.card') || host;
    const rect = surface.getBoundingClientRect?.() || host.getBoundingClientRect();
    resizing = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      width: rect.width, height: rect.height,
      currentWidth: rect.width, currentHeight: rect.height,
      moved: false, surface, ...lockSelection(),
    };
    win.addEventListener('pointermove', moveResize, true);
    win.addEventListener('pointerup', endResize, true);
    win.addEventListener('pointercancel', endResize, true);
    win.addEventListener('blur', endResize, true);
    win.addEventListener('selectstart', preventSelection, true);
    try { resizeHandle.setPointerCapture?.(event.pointerId); } catch (_) { /* window listeners are the fallback */ }
    suppress(event);
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    end();
    endResize();
    header.removeEventListener('pointerdown', start);
    header.removeEventListener('lostpointercapture', end);
    if (resizeHandle) {
      resizeHandle.removeEventListener('pointerdown', startResize);
      resizeHandle.removeEventListener('lostpointercapture', endResize);
    }
    win.removeEventListener('resize', position);
    win.removeEventListener('unload', cleanup);
  };
  header.addEventListener('pointerdown', start);
  header.addEventListener('lostpointercapture', end);
  if (resizeHandle) {
    resizeHandle.addEventListener('pointerdown', startResize);
    resizeHandle.addEventListener('lostpointercapture', endResize);
  }
  win.addEventListener('resize', position);
  win.addEventListener('unload', cleanup);
  try { position(); } catch (error) { cleanup(); throw error; }
  const snapshot = () => ({ mode, left, top, x: anchorX, y: anchorY, ...(rect ? { rect } : {}) });
  return { position, snapshot, cleanup };
}

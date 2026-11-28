/* SPDX-License-Identifier: GPL-3.0-or-later */

// Coordinates belong to the reader iframe's viewport, just like position:fixed.
export function createPopupPosition({ host, header, win, x, y, state, resizeHandle, resizeTarget, onResizeEnd }) {
  const finite = (value, fallback) => Number.isFinite(value) ? value : fallback;
  const anchorX = finite(state?.x, finite(x, 0));
  const anchorY = finite(state?.y, finite(y, 0));
  const restored = (state?.mode === 'manual' || state?.mode === 'auto') &&
    Number.isFinite(state.left) && Number.isFinite(state.top);
  let mode = state?.mode === 'manual' && Number.isFinite(state.left) && Number.isFinite(state.top)
    ? 'manual' : 'auto';
  let left = finite(state?.left, anchorX + 12);
  let top = finite(state?.top, anchorY + 18);
  let positioned = restored;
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

  const clamp = () => {
    const rect = host.getBoundingClientRect();
    left = Math.max(8, Math.min(left, win.innerWidth - rect.width - 8));
    top = Math.max(8, Math.min(top, win.innerHeight - rect.height - 8));
    host.style.left = left + 'px';
    host.style.top = top + 'px';
  };
  const position = ({ clampOnly = false } = {}) => {
    if (disposed) return;
    if (!positioned && mode === 'auto' && !clampOnly) {
      const rect = host.getBoundingClientRect();
      left = anchorX + 12;
      top = anchorY + 18 + rect.height <= win.innerHeight - 8
        ? anchorY + 18 : anchorY - rect.height - 12;
    }
    clamp();
    positioned = true;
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

  const resize = () => position({ clampOnly: true });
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
    win.removeEventListener('resize', resize);
    win.removeEventListener('unload', cleanup);
  };
  header.addEventListener('pointerdown', start);
  header.addEventListener('lostpointercapture', end);
  if (resizeHandle) {
    resizeHandle.addEventListener('pointerdown', startResize);
    resizeHandle.addEventListener('lostpointercapture', endResize);
  }
  win.addEventListener('resize', resize);
  win.addEventListener('unload', cleanup);
  try { position(); } catch (error) { cleanup(); throw error; }
  return { position, snapshot: () => ({ mode, left, top, x: anchorX, y: anchorY }), cleanup };
}

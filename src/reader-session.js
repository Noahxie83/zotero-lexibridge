/* SPDX-License-Identifier: GPL-3.0-or-later */
import { wordAtPoint } from './word-at-point.js';
import { isReaderBodyContent, readSelection, selectionSignature } from './selection-query.js';
import { replaceSelectionMenu } from './selection-menu.js';
import { element } from './render.js';
import { StaticAssetPool } from './native-render.js';
import { readerViews, readerInput, SUPPORTED_READER_TYPES } from './reader-adapter.js';
import { createI18n, resolveUiLocale } from './i18n.js';

export function createReaderSessions({ Zotero, Cu, isStopped, enabled, clickEnabled, selectionEnabled,
  integratedMenu, getSources, fillSelect, chooseDictionary, setEnabled, selectSource, createPopup, log, i18n, getPref }) {
  const sessions = new Map(), toolbarButtons = new Set(), selectors = new Set(), extraToolbar = new Set();
  const currentI18n = () => {
    if (typeof i18n === 'function') return i18n();
    if (i18n) return i18n;
    const prefLang = getPref ? getPref('uiLanguage') : Zotero?.Prefs?.get?.('localMDXClick.uiLanguage');
    return createI18n(resolveUiLocale(prefLang, Zotero?.locale));
  };

  function attach(view, win, internal, readerWindow, reader, readerType = 'pdf') {
    if (!win?.document?.body || sessions.has(win) || isStopped()) return;
    const pdf = readerType === 'pdf';
    const selectionOptions = { readerType };
    const readCurrentSelection = () => readSelection(win, view, selectionOptions);
    const currentSelectionSignature = () => selectionSignature(win, view, selectionOptions);
    const staticPool = new StaticAssetPool(win);
    let down, request = 0, moved = false, selectionTimer, menu, passthroughSelection = false, stopped = false;
    const { show, close, currentCard, cancelQuery, refreshTheme } = createPopup({ view, win, internal, readerWindow, reader, staticPool,
      advanceRequest: () => ++request, getRequest: () => request,
      getSession: () => sessions.get(win), isStopped: () => stopped || isStopped(),
    });
    const listeners = [];
    const on = (target, name, fn, capture = false) => {
      target.addEventListener(name, fn, capture);
      listeners.push(() => target.removeEventListener(name, fn, capture));
    };
    const inside = event => {
      const card = currentCard();
      return card && event.composedPath().includes(card.host);
    };
    // The popup keeps clear of this rectangle, not only of the pointer.
    const selectedRect = () => {
      if (pdf) {
        const [left, top, right, bottom] = menu?.popup?.rect || [];
        return { left, top, right, bottom };
      }
      const selection = win.getSelection?.();
      const box = selection?.rangeCount ? selection.getRangeAt?.(0)?.getBoundingClientRect?.() : undefined;
      return box?.height ? { left: box.left, top: box.top, right: box.right, bottom: box.bottom } : undefined;
    };
    const showSelection = (selected, x, y) => {
      if (!integratedMenu() || (pdf && !menu)) return;
      const annotation = menu?.popup?.annotation;
      const query = selectionEnabled() && getSources().some(source => source.enabled) ? selected.query : null;
      if (!query && !annotation) return;
      const input = query || { text: annotation.text?.slice(0, 80) || currentI18n().t('popup-selected-text'), candidates: [], source: 'selection' };
      if (currentCard()?.selectionSignature === currentSelectionSignature()) return;
      const options = { anchorRect: selectedRect(), ...(pdf ? {} : { anchor: { sentence: input.translationText } }) };
      void show(input, x, y, annotation, options).catch(log);
    };
    if (pdf) menu = replaceSelectionMenu(view, {
      enabled: () => enabled() && integratedMenu() && !stopped && !passthroughSelection && view._tool?.type === 'pointer',
      onError: log,
      onPopup: popup => {
        win.clearTimeout(selectionTimer);
        selectionTimer = win.setTimeout(() => {
          if (down || stopped || passthroughSelection || !enabled() || !integratedMenu() || view._tool?.type !== 'pointer') return;
          const selected = readCurrentSelection();
          if (!selected.selected) return;
          const rect = popup.rect || [30, 30, 30, 30];
          showSelection(selected, rect[2], rect[3]);
        }, 0);
      },
    });
    on(win, 'pointerdown', event => {
      down = undefined; moved = false;
      if (inside(event)) return;
      if (!currentCard()?.pinned) close();
      const inContent = pdf ? event.target.closest?.('.page')
        && !event.target.closest?.('input,textarea,button,a,select,[contenteditable="true"],.annotationLayer,.textAnnotation')
        : isReaderBodyContent(event.target, win.document);
      passthroughSelection = event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !inContent;
      if (passthroughSelection || !enabled()) return;
      if (view._tool?.type && view._tool.type !== 'pointer') return;
      down = { x: event.clientX, y: event.clientY, id: event.pointerId, time: Date.now(), selection: currentSelectionSignature() };
    }, true);
    on(win, 'pointermove', event => {
      if (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5) moved = true;
    }, true);
    on(win, 'pointerup', async event => {
      const origin = down; down = undefined;
      if (!origin || event.button !== 0 || event.pointerId !== origin.id) return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !enabled()) return;
      const wasMoved = moved || Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 5;
      const ticket = request;
      // Zotero's native text selection may stop bubbling pointerup. Capture it,
      // then wait a task so all reader handlers finish updating the selection.
      await new Promise(resolve => win.setTimeout(resolve, 0));
      if (stopped || ticket !== request || !enabled()) return;
      const selected = readCurrentSelection();
      if (selected.selected) {
        if (wasMoved || currentSelectionSignature() !== origin.selection) showSelection(selected, event.clientX, event.clientY);
        return;
      }
      if (view.action?.type === 'drag' || !clickEnabled() || !getSources().some(source => source.enabled) || wasMoved || Date.now() - origin.time > 650 || (pdf && view._isSelectionCollapsed?.() === false)) return;
      const anchor = {};
      let anchorRect;
      const word = wordAtPoint(win, event.clientX, event.clientY, view, info => Object.assign(anchor, info),
        { ...selectionOptions, onRect: rect => { anchorRect = rect; } });
      if (word) void show(word, event.clientX, event.clientY, undefined, { anchor, anchorRect }).catch(log);
    }, true);
    on(win, 'pointercancel', () => { down = undefined; win.clearTimeout(selectionTimer); });
    on(win, 'keydown', event => {
      if (event.key === 'Escape' && currentCard()) { close(); event.stopPropagation(); }
      else if ((event.ctrlKey || event.metaKey) && event.altKey && event.key.toLowerCase() === 'd' && enabled()) {
        event.preventDefault(); event.stopPropagation();
        const input = readerInput(Zotero, reader, view, win);
        void show(input.query, 30, 30, undefined, { focus: true, context: input.context }).catch(log);
      }
    }, true);
    on(win, 'scroll', event => { if (!inside(event) && !currentCard()?.pinned) close(); }, true);
    on(win, 'resize', () => currentCard()?.position());
    const cleanup = () => {
      if (stopped) return;
      stopped = true;
      close(); staticPool.close();
      try { win.clearTimeout(selectionTimer); } catch {}
      try { menu?.dispose(); } catch {}
      listeners.forEach(f => { try { f(); } catch {} }); sessions.delete(win);
    };
    on(win, 'unload', cleanup);
    sessions.set(win, { close, cleanup, show, view, menu, cancelQuery, refreshTheme });
  }

  function scanReaders() {
    if (isStopped()) return;
    for (const [win, session] of sessions) {
      try { if (win.closed) session.cleanup(); } catch { session.cleanup(); }
    }
    for (const reader of Zotero.Reader._readers || []) {
      try {
        for (const entry of readerViews(reader, Cu)) attach(entry.view, entry.win, entry.internal, entry.readerWindow, reader, entry.readerType);
      } catch { /* A reader may be destroyed during the scan. */ }
    }
  }
  async function queryReader(reader, text = '') {
    const isEn = currentI18n().locale === 'en-US';
    if (!enabled()) throw new Error(isEn ? 'Local lookup is paused.' : '本地查词已暂停。');
    scanReaders(); const views = readerViews(reader, Cu);
    const primary = (!text && views.find(entry => readSelection(entry.win, entry.view, { readerType: entry.readerType }).query)) || views[0];
    const session = primary && sessions.get(primary.win);
    if (!session) throw new Error(isEn
      ? (reader?.type === 'pdf' ? 'Reader is not ready. Reopen the PDF.' : 'Reader is not ready. Reopen the item.')
      : (reader?.type === 'pdf' ? '阅读器尚未准备好，请重新打开 PDF。' : '阅读器尚未准备好，请重新打开文献。'));
    const input = readerInput(Zotero, reader, primary.view, primary.win, text);
    return session.show(input.query, 30, 30, undefined, { focus: !text, context: input.context });
  }
  function toolbar(event) {
    if (!SUPPORTED_READER_TYPES.includes(event.reader?.type) || isStopped()) return;
    const { t } = currentI18n();
    const button = element(event.doc, 'button');
    button.type = 'button'; button.className = 'toolbar-button';
    button.style.cssText = 'width:auto;padding:0 8px;font-size:12px;white-space:nowrap;';
    button.addEventListener('click', () => {
      if (!getSources().some(source => source.enabled)) void chooseDictionary(Zotero.getMainWindow()).catch(log);
      else setEnabled(!enabled());
    });
    button.addEventListener('contextmenu', e => { e.preventDefault(); void chooseDictionary(Zotero.getMainWindow()).catch(log); });
    const select = element(event.doc, 'select');
    select.setAttribute('aria-label', t('toolbar-source'));
    select.style.cssText = 'max-width:200px;min-width:100px;font-size:12px;';
    select.addEventListener('change', () => selectSource(select.value).catch(log));
    selectors.add(select);
    toolbarButtons.add(button); event.append(button, select); refreshToolbar();
    const queryButton = element(event.doc, 'button', t('toolbar-query')); queryButton.type = 'button'; queryButton.className = 'toolbar-button';
    queryButton.title = t('toolbar-query-tooltip');
    queryButton.addEventListener('click', () => {
      void queryReader(event.reader).catch(log);
    });
    extraToolbar.add(queryButton); event.append(queryButton);
    queryButton.disabled = !enabled();
    scanReaders();
  }

  function refreshToolbar() {
    const { t } = currentI18n();
    for (const button of extraToolbar) {
      try {
        if (!button.isConnected) { extraToolbar.delete(button); continue; }
        button.disabled = !enabled();
        button.textContent = t('toolbar-query');
        button.title = t('toolbar-query-tooltip');
      } catch { extraToolbar.delete(button); }
    }
    for (const button of toolbarButtons) {
      try {
        if (!button.isConnected) { toolbarButtons.delete(button); continue; }
        button.textContent = enabled() ? t('toolbar-title-enabled') : t('toolbar-title');
        button.setAttribute('aria-pressed', String(enabled()));
        button.title = getSources().some(source => source.enabled) ? t('toolbar-toggle-tooltip') : t('toolbar-add-dictionary-tooltip');
      } catch { toolbarButtons.delete(button); }
    }
    for (const select of selectors) {
      try {
        if (!select.isConnected) { selectors.delete(select); continue; }
        select.setAttribute('aria-label', t('toolbar-source'));
        fillSelect(select);
      } catch { selectors.delete(select); }
    }
  }

  function closeOthers(keepSession) {
    for (const session of sessions.values()) if (session !== keepSession) { try { session.close(); } catch {} }
  }

  function refreshMenus() {
    for (const session of sessions.values()) session.menu?.refresh();
  }

  function cancelQueries() {
    for (const session of sessions.values()) session.cancelQuery();
  }

  function refreshTheme() {
    for (const session of sessions.values()) session.refreshTheme?.();
  }

  function clear() {
    for (const session of [...sessions.values()]) session.cleanup();
    for (const controls of [toolbarButtons, selectors, extraToolbar]) {
      for (const control of controls) { try { control.remove(); } catch {} }
      controls.clear();
    }
  }

  return { scanReaders, queryReader, toolbar, refreshToolbar, closeOthers, refreshMenus, cancelQueries, refreshTheme, clear };
}

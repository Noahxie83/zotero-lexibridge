/* SPDX-License-Identifier: GPL-3.0-or-later */
import { queryFromText, selectionSignature } from './selection-query.js';
import { annotationCommentFromPopup, renderSelectionTools, saveSelectionAnnotation } from './selection-menu.js';
import { createCard, element } from './render.js';
import { querySources, createQueryScope, orderQuerySources } from './query-sources.js';
import { TARGET_LANGUAGES } from './online-engine-catalog.js';
import { displayResults } from './definition-view.js';
import { QueryHistory } from './history.js';
import { queryControls, shouldShowQueryDiagnostics, querySourceStatus, canRetrySource, selectPreferredAudioPlayer, sourceShortName, isCompletedSourceStatus } from './query-controls.js';
import { readerContext } from './reader-adapter.js';
import { saveVocabularyNote } from './vocabulary.js';
import { appearanceSettings, applyAppearance, preferredAudio } from './appearance-settings.js';
import { spellingSuggestions } from './word-search.js';
import { createI18n, resolveUiLocale } from './i18n.js';

export function createPopupController({ Zotero, Cu, view, win, internal, readerWindow, reader, staticPool,
  advanceRequest, getRequest, getSession, isStopped, getPref, setPref, savePopupSize, getSources, selectedSource, selectSource,
  fillSelect, dictionaryPool, resourcePool, translate, vocabulary, getMode, log, i18n }) {
  const doc = win.document;
  const history = new QueryHistory();
  const errorText = error => String(error?.message || error);
  const resolveI18n = () => typeof i18n === 'function' ? i18n() : (i18n || createI18n(resolveUiLocale(getPref?.('uiLanguage'), Zotero?.locale)));
  let card, returnFocus;
  const close = (restoreFocus = true) => {
    advanceRequest();
    try { card?.cleanup?.(); } catch {}
    try { card?.host.remove(); } catch {}
    card = undefined;
    if (restoreFocus !== false) { try { if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true }); } catch {} returnFocus = undefined; }
  };
  const show = async (input, x, y, annotation, options = {}) => {
    const query = typeof input === 'string' ? queryFromText(input) : input;
    if (!query || isStopped()) return;
    const word = query.text;
    const hasQuery = !!query.translationText || query.candidates.length > 0;
    const pinned = card?.pinned || false;
    const positionState = options.preservePosition ? card?.positionState?.() : undefined;
    if (!card) returnFocus = doc.activeElement;
    close(false); const ticket = getRequest();
    const onResizeEnd = (width, height) => {
      if (isStopped() || ticket !== getRequest() || !Number.isFinite(width) || !Number.isFinite(height)) return;
      savePopupSize(Math.max(320, Math.min(1000, Math.round(width))), Math.max(240, Math.min(1000, Math.round(height))));
    };
    const ui = resolveI18n();
    const { t } = ui;
    const isEn = ui.locale === 'en-US';
    card = createCard(doc, x, y, word, close, { positionState, onResizeEnd, i18n: ui });
    const current = card;
    current.pinned = pinned;
    if ((reader?.type === 'epub' || reader?.type === 'snapshot') && query.source === 'selection') {
      current.selectionSignature = selectionSignature(win, view, { readerType: reader.type });
    }
    const appearance = appearanceSettings(getPref); applyAppearance(current, appearance);
    const context = options.context || readerContext(Zotero, reader, view, annotation, options.anchor);
    if (options.record !== false && hasQuery) history.add({ query, annotation, preferredPath: options.preferredPath, context });
    const makeRecord = () => vocabulary.add({ word, results: (current.results || []).filter(result => result.type === 'local').map(result => ({ ...result })), context });
    const allSources = getSources().filter(source => source.enabled);
    const BROWSE_PAGE_SIZE = 30;
    const normalizeBrowsePage = (raw, offset) => {
      const words = Array.isArray(raw?.words) ? raw.words : [];
      const more = !!raw?.more;
      const nextCursor = raw?.nextCursor ?? null;
      const budgetReached = !!raw?.budgetReached;
      const exhausted = raw?.exhausted !== undefined ? !!raw.exhausted : !more;
      return { words, more, nextCursor, exhausted, budgetReached, offset };
    };
    let browseRequest = 0;
    let activeBrowseSession = null;
    const resetBrowseSession = () => {
      browseRequest++;
      const session = activeBrowseSession;
      activeBrowseSession = null;
      if (!session) return;
      session.pages.length = 0;
      const lease = session.lease;
      session.lease = null;
      if (lease) {
        try { lease.release(); } catch {}
      }
    };
    current.addCleanup(resetBrowseSession);
    queryControls(doc, current, {
      query, history, i18n: ui,
      onQuery: text => { const next = queryFromText(text, 'manual'); if (next) void show(next, x, y, undefined, { preservePosition: true, context: readerContext(Zotero, reader, view) }).catch(log); else current.footer.textContent = t('popup-query-limit'); },
      onHistory: delta => { const entry = history.move(delta); if (entry) void show(entry.query, x, y, entry.annotation, { preservePosition: true, record: false, preferredPath: entry.preferredPath, context: entry.context }).catch(log); },
      onCollect: async () => {
        try {
          makeRecord();
          if (vocabulary.flush) await vocabulary.flush();
          if (current.host.isConnected) {
            current.collectButton.textContent = t('popup-collected');
            current.footer.textContent = isEn ? 'Saved word and context; export in settings.' : '已保存生词与文献上下文；可在设置中导出。';
          }
        } catch (error) { if (current.host.isConnected) current.footer.textContent = errorText(error); }
      },
      onNote: async () => {
        current.noteButton.disabled = true;
        try {
          const row = makeRecord();
          if (vocabulary.flush) await vocabulary.flush();
          await saveVocabularyNote(Zotero, row, { merge: getPref('noteMergeMode') !== 'separate' });
          current.noteButton.textContent = t('popup-note-saved'); current.footer.textContent = isEn ? 'Saved to the current library.' : '已保存至当前文献库。';
        }
        catch (error) { current.footer.textContent = errorText(error); current.noteButton.disabled = false; }
      },
      onBrowse: allSources.some(source => source.kind === 'local') ? async prefix => {
        resetBrowseSession();
        const browse = browseRequest;
        const normalizedPrefix = String(prefix ?? '');
        const session = { prefix: normalizedPrefix, pages: [], pageIndex: -1, pageRequest: 0, lease: null };
        activeBrowseSession = session;
        const active = () => browse === browseRequest && activeBrowseSession === session && ticket === getRequest() && current.host.isConnected;
        const onBrowseError = error => {
          if (active()) { current.setState('error'); current.body.textContent = errorText(error); current.position(); }
        };
        current.browsing = true; scope.cancel(); displays.forEach(display => display.close()); current.audioButton.disabled = true; current.replayButton.disabled = true; current.collectButton.disabled = true; current.noteButton.disabled = true; current.body.hidden = false; current.body.textContent = t('popup-browse-loading');
        if (current.sourcePills) { current.sourcePills.hidden = true; current.sourcePills.replaceChildren(); }
        current.setDiagnostics?.([]);
        current.setState('loading');
        current.footer.textContent = t('popup-browse-loading');
        try {
          const browseSources = getSources().filter(source => source.enabled);
          const currentSelected = selectedSource(browseSources);
          const browseSource = currentSelected?.kind === 'local' ? currentSelected : browseSources.find(source => source.kind === 'local');
          if (!browseSource) {
            if (active()) { current.setState('empty'); current.body.textContent = t('popup-no-sources'); current.position(); }
            return;
          }
          const lease = await dictionaryPool.acquire(browseSource.path);
          if (!active()) { lease.release(); return; }
          session.lease = lease;
          const dictionary = lease.dictionary;
          const displayPrefix = normalizedPrefix.trim() || t('popup-browse-all');
          let nextNavButton = null;
          const renderPageView = pageIndex => {
            const page = session.pages[pageIndex];
            if (!page || !active()) return;
            session.pageIndex = pageIndex;
            const hasPriorWords = session.pages.slice(0, pageIndex).some(item => item.words.length > 0);
            const isBudgetEmpty = !page.words.length && page.more;
            const isEnd = page.exhausted || !page.more;
            current.body.replaceChildren();
            current.setState(page.words.length || isBudgetEmpty ? 'ready' : 'empty');
            for (const headword of page.words) {
              const button = element(doc, 'button', headword); button.type = 'button'; button.className = 'load-more';
              button.addEventListener('click', () => { void show(queryFromText(headword, 'entry'), x, y, undefined, { preservePosition: true, preferredPath: browseSource.path, context }).catch(log); }); current.body.append(button);
            }
            if (!page.words.length) {
              const notice = element(doc, 'p', isBudgetEmpty ? t('popup-browse-budget-empty') : hasPriorWords ? t('popup-browse-end-empty') : t('popup-browse-empty'));
              notice.className = 'browse-notice';
              current.body.append(notice);
            }
            const canPrev = pageIndex > 0;
            const canNext = pageIndex + 1 < session.pages.length || page.more;
            const nextLabel = isBudgetEmpty ? t('popup-browse-continue') : t('popup-browse-next');
            const prev = element(doc, 'button', t('popup-browse-prev'));
            prev.type = 'button'; prev.className = 'load-more'; prev.disabled = !canPrev;
            prev.setAttribute('data-browse-action', 'prev');
            prev.addEventListener('click', () => { if (session.pageIndex > 0) void showPage(session.pageIndex - 1).catch(onBrowseError); });
            const next = element(doc, 'button', nextLabel);
            next.type = 'button'; next.className = 'load-more'; next.disabled = !canNext;
            next.setAttribute('data-browse-action', 'next');
            next.addEventListener('click', () => { void showPage(session.pageIndex + 1).catch(onBrowseError); });
            nextNavButton = next;
            current.body.append(prev, next);
            const footerKey = isEnd ? 'popup-browse-footer-end'
              : page.budgetReached && page.more ? (page.words.length ? 'popup-browse-footer-budget' : 'popup-browse-footer-budget-empty')
              : 'popup-browse-footer';
            current.footer.textContent = t(footerKey, { page: pageIndex + 1, prefix: displayPrefix });
            current.position();
          };
          const showPage = async targetIndex => {
            if (!active() || targetIndex < 0) return;
            const turn = ++session.pageRequest;
            if (targetIndex < session.pages.length) {
              renderPageView(targetIndex);
              return;
            }
            const prevPage = targetIndex > 0 ? session.pages[targetIndex - 1] : null;
            if (targetIndex > 0 && (!prevPage || !prevPage.more)) return;
            const nextOffset = prevPage ? prevPage.offset + prevPage.words.length : 0;
            const cursor = prevPage?.nextCursor ?? null;
            const isCancelled = () => turn !== session.pageRequest || !active();
            if (nextNavButton) nextNavButton.disabled = true;
            current.setState('loading');
            current.footer.textContent = t('popup-browse-loading');
            let raw;
            try {
              raw = dictionary.browseWordsAsync
                ? await dictionary.browseWordsAsync(normalizedPrefix, nextOffset, BROWSE_PAGE_SIZE, { cursor, cancelled: isCancelled })
                : dictionary.browseWords(normalizedPrefix, nextOffset, BROWSE_PAGE_SIZE);
            } catch (error) {
              if (!isCancelled()) onBrowseError(error);
              return;
            }
            if (isCancelled()) return;
            session.pages.push(normalizeBrowsePage(raw, nextOffset));
            renderPageView(session.pages.length - 1);
          };
          await showPage(0);
        } catch (error) { onBrowseError(error); }
      } : undefined,
    });
    if (query.translationText) current.queryInput.value = query.translationText;
    if (options.focus) current.queryInput.focus();
    const snapshots = new Map();
    if (annotation) {
      current.selectionSignature = selectionSignature(win, view);
      const snapshot = JSON.parse(JSON.stringify(annotation));
      renderSelectionTools(doc, current.selectionTools, {
        color: getPref('annotationColor') || '#ffd400',
        setColor: color => setPref('annotationColor', color),
        readOnly: !!internal?._annotationManager?._readOnly,
        attachComment: getPref('annotationIncludeComment') === true,
        setAttachComment: value => setPref('annotationIncludeComment', !!value),
        i18n: ui,
        add: (type, color, options) => saveSelectionAnnotation({
          view, readerWindow, Cu, annotation: snapshot, type, color,
          comment: (options?.attachComment ?? (getPref('annotationIncludeComment') === true))
            ? annotationCommentFromPopup(query, snapshots) : '',
          readOnly: !!internal?._annotationManager?._readOnly,
        }),
        onStatus: message => { if (current.host.isConnected) current.footer.textContent = message; },
      });
    }
    const scope = createQueryScope(), displays = [];
    current.cancelQuery = () => { resetBrowseSession(); scope.cancel(); displays.forEach(display => display.close()); };
    current.addCleanup(() => scope.cancel());
    current.addCleanup(() => displays.forEach(display => display.close()));
    fillSelect(current.selector);
    current.selector.addEventListener('change', async () => {
      resetBrowseSession();
      try { if (await selectSource(current.selector.value, getSession()) && ticket === getRequest() && current.host.isConnected) await show(query, x, y, annotation, { preservePosition: true, record: false, context }); }
      catch (error) { if (current.host.isConnected) { current.footer.textContent = (isEn ? 'Switch failed: ' : '切换失败：') + errorText(error); fillSelect(current.selector); } }
    });
    if (!hasQuery) {
      current.setState('idle');
      current.body.hidden = true;
      current.footer.textContent = annotation ? (isEn ? 'Choose a color, then highlight or underline to save to Zotero.' : '选择颜色后点击高亮或下划线，保存至 Zotero') : t('popup-manual-hint');
      current.position(); return;
    }
    const isCurrent = () => !isStopped() && !scope.cancelled() && !current.browsing && ticket === getRequest() && current.host.isConnected;
    let positionFrame;
    const cancelScheduledPosition = () => {
      if (positionFrame === undefined) return;
      const id = positionFrame;
      positionFrame = undefined;
      try { win.cancelAnimationFrame?.(id); } catch {}
    };
    const schedulePosition = () => {
      if (typeof win.requestAnimationFrame !== 'function') {
        if (isCurrent()) current.position();
        return;
      }
      if (positionFrame !== undefined) return;
      let fired = false;
      const id = win.requestAnimationFrame(() => {
        fired = true;
        positionFrame = undefined;
        if (isCurrent()) current.position();
      });
      if (!fired) positionFrame = id;
    };
    current.addCleanup(cancelScheduledPosition);
    scope.onCancel(cancelScheduledPosition);
    try {
      const mode = options.preferredPath ? 'single' : (getPref('queryMode') || 'single');
      const smartRouting = getPref('smartRouting') !== false;
      const language = getPref('targetLanguage');
      const targetLanguage = TARGET_LANGUAGES.includes(language) ? language : 'zh-CN';
      let hasSelectedId = false;
      let selectedId;
      const resolveSelectedId = () => {
        if (!hasSelectedId) {
          hasSelectedId = true;
          selectedId = selectedSource(allSources)?.id;
        }
        return selectedId;
      };
      let selectableSources;
      if (options.preferredPath) {
        selectableSources = allSources.filter(source => source.kind === 'local' && source.path === options.preferredPath);
      } else if (mode === 'single') {
        const targetId = allSources.length ? resolveSelectedId() : undefined;
        selectableSources = targetId === undefined ? [] : allSources.filter(source => source.id === targetId);
      } else {
        selectableSources = allSources;
      }
      const sources = orderQuerySources(query, selectableSources, { mode, smartRouting });
      const slots = new Map(), rendered = new Set(), resourceDiagnostics = new Map();
      const audioPlayers = new Map(), pills = new Map();
      const pillsBar = current.sourcePills;
      if (pillsBar) { pillsBar.replaceChildren(); pillsBar.hidden = sources.length < 2; }
      let fallbackDetails = null, fallbackSummary = null;
      const collapsedIds = new Set();
      let automaticPronunciationStarted = false;
      const load = path => dictionaryPool.acquire(path);
      const forms = getPref('wordForms') !== false;
      let cooldownTimer;
      const stopCooldownTimer = () => { if (cooldownTimer !== undefined) { win.clearInterval(cooldownTimer); cooldownTimer = undefined; } };
      current.addCleanup(stopCooldownTimer);
      const refreshCooldowns = () => {
        if (!isCurrent()) { stopCooldownTimer(); return; }
        const now = Date.now();
        let waiting = false;
        for (const group of snapshots.values()) if (group.status === 'cooldown' && Number.isFinite(group.retryAt)) {
          const slot = slots.get(group.sourceId);
          slot.state.textContent = querySourceStatus(group, now, ui);
          const pill = pills.get(group.sourceId);
          if (pill) pill.setAttribute('title', `${group.source.name} · ${slot.state.textContent}`);
          slot.retry.hidden = !canRetrySource(group, now);
          if (slot.retry.hidden) waiting = true;
        }
        if (!waiting) stopCooldownTimer();
      };
      const syncFallbackSkipped = () => {
        if (mode !== 'fallback' || sources.length < 2) return;
        let leadingEmpty = 0;
        while (leadingEmpty < sources.length && snapshots.get(sources[leadingEmpty].id)?.status === 'empty') leadingEmpty++;
        const shouldCollapse = leadingEmpty > 0 && sources.slice(leadingEmpty).some(source => {
          const status = snapshots.get(source.id)?.status;
          return status === 'running' || status === 'ready';
        });
        if (!shouldCollapse) {
          if (fallbackDetails) {
            for (const source of sources) {
              if (!collapsedIds.has(source.id)) continue;
              const section = slots.get(source.id)?.section;
              if (section) current.body.insertBefore(section, fallbackDetails);
            }
            collapsedIds.clear();
            fallbackDetails.remove();
            if (Array.isArray(current.body.children)) {
              const idx = current.body.children.indexOf(fallbackDetails);
              if (idx >= 0) current.body.children.splice(idx, 1);
            }
            fallbackDetails = null;
            fallbackSummary = null;
          }
          return;
        }
        if (!fallbackDetails) {
          fallbackDetails = element(doc, 'details');
          fallbackDetails.className = 'fallback-skipped';
          fallbackSummary = element(doc, 'summary', '');
          fallbackDetails.append(fallbackSummary);
          const first = current.body.firstChild || current.body.children?.[0];
          if (first) current.body.insertBefore(fallbackDetails, first);
          else current.body.append(fallbackDetails);
        }
        fallbackSummary.textContent = t('popup-fallback-summary', { count: leadingEmpty });
        for (let i = 0; i < leadingEmpty; i++) {
          const source = sources[i];
          if (collapsedIds.has(source.id)) continue;
          const section = slots.get(source.id)?.section;
          if (section) {
            if (Array.isArray(current.body.children) && !section.parentNode) {
              const idx = current.body.children.indexOf(section);
              if (idx >= 0) current.body.children.splice(idx, 1);
            }
            fallbackDetails.append(section);
            collapsedIds.add(source.id);
          }
        }
      };
      const resourceBudget = { bytes: 0, count: 0 };
      current.body.replaceChildren(); current.results = [];
      for (const source of sources) {
        const section = element(doc, 'section'); section.className = 'query-source'; section.dataset.sourceId = source.id;
        const title = element(doc, 'h3', source.name), state = element(doc, 'p', t('source-queued')), content = element(doc, 'div'), diagnostic = element(doc, 'pre'), footer = element(doc, 'div');
        state.className = 'source-status'; diagnostic.className = 'source-diagnostic'; diagnostic.hidden = true; footer.className = 'source-footer';
        const retry = element(doc, 'button', t('popup-retry')); retry.className = 'source-retry'; retry.type = 'button'; retry.hidden = true;
        section.append(title, state, retry, content, diagnostic, footer); current.body.append(section);
        slots.set(source.id, { section, state, content, diagnostic, footer, retry });
        if (pillsBar && sources.length >= 2) {
          const pill = element(doc, 'button'); pill.type = 'button'; pill.className = 'source-pill';
          pill.dataset.targetSource = source.id; pill.dataset.status = 'queued';
          pill.setAttribute('title', source.name);
          const dot = element(doc, 'span'); dot.className = 'source-pill-dot'; dot.setAttribute('aria-hidden', 'true');
          const label = element(doc, 'span', sourceShortName(source)); label.className = 'source-pill-name';
          pill.append(dot, label);
          pill.addEventListener('click', () => {
            if (!isCurrent()) return;
            for (const other of pills.values()) {
              if (other === pill) other.setAttribute('aria-current', 'true');
              else other.removeAttribute?.('aria-current');
            }
            if (fallbackDetails && collapsedIds.has(source.id)) fallbackDetails.open = true;
            section.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
          });
          pillsBar.append(pill);
          pills.set(source.id, pill);
        }
        let activeRetry;
        retry.addEventListener('click', async () => {
          if (!isCurrent() || !canRetrySource(snapshots.get(source.id))) return;
          activeRetry?.cancel();
          retry.hidden = true;
          const retryScope = createQueryScope();
          activeRetry = retryScope;
          current.addCleanup(retryScope.cancel);
          const off = scope.onCancel(retryScope.cancel);
          rendered.delete(source.id);
          resourceDiagnostics.delete(source.id);
          try {
            await querySources(query, [source], { load, mode: 'single', forms, targetLanguage, context, scope: retryScope, onUpdate: renderUpdate, translate });
          } catch (error) {
            if (isCurrent() && !retryScope.cancelled()) log(error);
          } finally {
            off();
            if (activeRetry === retryScope) activeRetry = undefined;
          }
        });
      }
      const refreshDiagnostics = () => {
        const failures = sources.flatMap(source => {
          const group = snapshots.get(source.id);
          if (!shouldShowQueryDiagnostics(group)) return [];
          const slot = slots.get(source.id), extra = resourceDiagnostics.get(source.id) || [];
          return [{ name: source.name, group, text: slot.diagnostic.textContent || extra.join('\n') }];
        });
        current.setDiagnostics?.(failures);
      };
      const renderSourceDiagnostics = (sourceId, group) => {
        const slot = slots.get(sourceId); if (!slot) return;
        const extra = resourceDiagnostics.get(sourceId) || [];
        slot.diagnostic.textContent = [...(group?.attempts || []).map(attempt => attempt.word + (attempt.found ? ' ✓' : (isEn ? ' (not found)' : '（未收录）'))), ...(group?.errors || []), ...(group?.warnings || []), ...extra].join('\n');
        slot.diagnostic.hidden = !shouldShowQueryDiagnostics(group);
      };
      const isActiveStatus = status => status === 'queued' || status === 'running';
      let completedCount = 0, activeCount = 0, totalResultCount = 0;
      const applySnapshot = group => {
        const prev = snapshots.get(group.sourceId);
        const prevCompleted = prev ? isCompletedSourceStatus(prev.status) : false;
        const nextCompleted = isCompletedSourceStatus(group.status);
        if (prevCompleted !== nextCompleted) completedCount += nextCompleted ? 1 : -1;
        const prevActive = prev ? isActiveStatus(prev.status) : false;
        const nextActive = isActiveStatus(group.status);
        if (prevActive !== nextActive) activeCount += nextActive ? 1 : -1;
        const prevCount = prev?.results?.length || 0;
        const nextCount = group.results?.length || 0;
        if (prevCount !== nextCount) totalResultCount += nextCount - prevCount;
        snapshots.set(group.sourceId, group);
        return prev;
      };
      const syncSummary = () => {
        current.setState(totalResultCount > 0 ? 'ready' : activeCount > 0 ? 'loading' : 'empty');
        current.footer.textContent = t('popup-sources-summary', {
          completed: completedCount,
          total: sources.length,
          count: totalResultCount,
        });
      };
      const renderUpdate = group => {
        if (!isCurrent()) return;
        const slot = slots.get(group.sourceId); if (!slot) return;
        const prev = applySnapshot(group);
        const now = Date.now();
        slot.state.textContent = querySourceStatus(group, now, ui);
        const pill = pills.get(group.sourceId);
        if (pill) {
          pill.dataset.status = group.status;
          pill.setAttribute('title', `${group.source.name} · ${slot.state.textContent}`);
        }
        slot.retry.hidden = !canRetrySource(group, now);
        if (group.status === 'cooldown' && slot.retry.hidden && cooldownTimer === undefined) {
          cooldownTimer = win.setInterval(refreshCooldowns, 1000);
        }
        renderSourceDiagnostics(group.sourceId, group);
        syncFallbackSkipped();
        slot.footer.textContent = isEn
          ? `${group.source.name} · ${group.results.length} results${group.elapsedMs == null ? '' : ' · ' + group.elapsedMs + ' ms'}`
          : group.source.name + ' · ' + group.results.length + ' 条结果' + (group.elapsedMs == null ? '' : ' · ' + group.elapsedMs + ' ms');
        if (mode === 'single' && group.kind === 'local' && group.status === 'empty' && !query.candidates.length) {
          slot.footer.textContent = isEn ? 'Switch to an enabled online source or enable online translation in settings.' : '可切换到已启用的在线来源，或在设置中启用在线翻译。';
        }
        const localChanged = (prev?.results?.some(result => result.type === 'local') || false)
          || (group.results?.some(result => result.type === 'local') || false);
        if (localChanged) {
          current.results = sources.flatMap(source => snapshots.get(source.id)?.results || []).filter(result => result.type === 'local');
          current.collectButton.disabled = !current.results.length;
          current.noteButton.disabled = !current.results.length || !context.itemID || !!internal?._annotationManager?._readOnly;
        }
        syncSummary();
        if (shouldShowQueryDiagnostics(prev) || shouldShowQueryDiagnostics(group)) refreshDiagnostics();
        if (group.results.length && !rendered.has(group.sourceId)) {
          rendered.add(group.sourceId); slot.content.replaceChildren();
          if (group.kind === 'online') {
            for (const result of group.results) {
              const text = element(doc, 'p', result.text); text.style.whiteSpace = 'pre-wrap';
              const copy = element(doc, 'button', t('popup-copy')); copy.type = 'button';
              copy.addEventListener('click', () => { if (isCurrent()) { try { Zotero.Utilities.Internal.copyTextToClipboard(result.text); slot.footer.textContent = t('popup-copied'); } catch (error) { slot.footer.textContent = errorText(error); } } });
              slot.content.append(text, copy);
            }
          } else {
            let automaticPlayback;
            const display = displayResults({
              doc, current: { ...current, body: slot.content, position: schedulePosition }, results: group.results, win, staticPool, budget: resourceBudget, original: getMode() === 'original', acquireResources: path => resourcePool.acquire(path), isCurrent,
              onEntry: (entry, path) => { void show(queryFromText(entry, 'entry'), x, y, undefined, { preservePosition: true, preferredPath: path, context }).catch(log); },
              onStatus: message => {
                if (!isCurrent()) return;
                // Native playback reports policy failures through its status
                // and resource diagnostics. Keep those quiet only for autoplay.
                if (automaticPlayback && message === '正在读取发音…') {
                  if (!automaticPlayback.started) { automaticPlayback.started = true; return; }
                  automaticPlayback = undefined;
                }
                if (automaticPlayback && message.startsWith('发音播放失败：播放权限被阻止')) {
                  const { key, missing, previous } = automaticPlayback;
                  for (const issue of missing || []) {
                    if (!previous.has(issue) && issue.startsWith(key + '（')) missing.delete(issue);
                  }
                  return;
                }
                slot.footer.textContent = message;
              },
              onDiagnostics: (details, resources = []) => {
                if (!isCurrent()) return;
                resourceDiagnostics.set(group.sourceId, [...details, ...resources]);
                renderSourceDiagnostics(group.sourceId, snapshots.get(group.sourceId));
                refreshDiagnostics();
              }, appearance,
              onAudio: player => {
                if (!isCurrent()) return;
                if (player.keys?.length && !audioPlayers.has(group.sourceId)) {
                  const play = async (key, automatic) => {
                    if (!isCurrent()) return;
                    const missing = automatic ? display.scopes.get(group.source.path)?.missing : undefined;
                    const attempt = automatic ? { key, missing, previous: new Set(missing) } : undefined;
                    automaticPlayback = attempt;
                    try { await player.play(key); }
                    catch (error) {
                      if (isCurrent() && (!automatic || error?.name !== 'NotAllowedError')) slot.footer.textContent = (isEn ? 'Pronunciation failed: ' : '发音播放失败：') + errorText(error);
                    } finally {
                      if (automaticPlayback === attempt) automaticPlayback = undefined;
                    }
                  };
                  audioPlayers.set(group.sourceId, { keys: player.keys, play });
                  const preferred = selectPreferredAudioPlayer(sources, audioPlayers);
                  current.audioButton.disabled = false;
                  current.playPreferred = (automatic = false) => preferred.play(preferredAudio(preferred.keys, getPref('pronunciation') || 'first'), automatic);
                  if (!automaticPronunciationStarted && getPref('autoPronounce') === true) {
                    automaticPronunciationStarted = true;
                    void current.playPreferred(true);
                  }
                }
                if (player.played) { current.replayButton.disabled = false; current.replay = () => player.play(player.played); }
              },
            }); displays.push(display); current.addCleanup(display.close);
          }
        }
        schedulePosition();
      };
      if (!sources.length) { current.setState('empty'); current.body.textContent = t('popup-no-sources'); }
      const found = await querySources(query, sources, { load, mode, forms, smartRouting, targetLanguage, context, scope, onUpdate: renderUpdate, translate });
      if (!isCurrent()) return;
      if (mode === 'fallback') {
        const now = Date.now();
        let skippedUpdated = false;
        for (const source of sources) {
          const existing = snapshots.get(source.id);
          if (existing && (isCompletedSourceStatus(existing.status) || existing.status === 'cancelled' || existing.status === 'skipped')) continue;
          const skippedGroup = existing
            ? { ...existing, status: 'skipped' }
            : {
              queryId: scope.id, sourceId: source.id, source: { ...source }, kind: source.kind,
              status: 'skipped', results: [], attempts: [], errors: [], warnings: [],
            };
          applySnapshot(skippedGroup);
          const statusText = querySourceStatus(skippedGroup, now, ui);
          const slot = slots.get(source.id);
          if (slot) {
            slot.state.textContent = statusText;
            slot.retry.hidden = true;
          }
          const pill = pills.get(source.id);
          if (pill) {
            pill.dataset.status = 'skipped';
            pill.setAttribute('title', `${source.name} · ${statusText}`);
          }
          skippedUpdated = true;
        }
        if (skippedUpdated) syncSummary();
      }
      await Promise.all(displays.map(display => display.ready));
      if (query.candidates.length && !found.results.length && !found.errors.length && isCurrent()) {
        const preferredId = resolveSelectedId();
        const local = sources.find(source => source.kind === 'local' && source.id === preferredId) || sources.find(source => source.kind === 'local');
        if (local) {
          const lease = await dictionaryPool.acquire(local.path);
          try {
            const suggestions = await spellingSuggestions(lease.dictionary, word, { cancelled: () => !isCurrent(), yieldControl: () => new Promise(resolve => win.setTimeout(resolve, 0)) });
            if (isCurrent() && suggestions.length) {
              const slot = slots.get(local.id); slot.content.append(element(doc, 'p', isEn ? 'Did you mean:' : '你可能想查：'));
              for (const suggestion of suggestions) {
                const button = element(doc, 'button', suggestion); button.type = 'button'; button.className = 'load-more';
                button.addEventListener('click', () => { void show(queryFromText(suggestion, 'entry'), x, y, undefined, { preservePosition: true, context, preferredPath: local.path }).catch(log); }); slot.content.append(button);
              }
            }
          } finally { lease.release(); }
        }
      }
    } catch (error) {
      if (!scope.cancelled() && ticket === getRequest() && current.host.isConnected) { current.setState('error'); current.footer.textContent = errorText(error); log(error); }
    }
    if (isCurrent()) schedulePosition();
  };
  return { show, close, currentCard: () => card, cancelQuery: () => card?.cancelQuery?.() };
}

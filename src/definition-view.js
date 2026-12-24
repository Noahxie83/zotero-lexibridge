/* SPDX-License-Identifier: GPL-3.0-or-later */
import { element, parseDefinitionFragment, renderDefinition } from './render.js';
import { ResourceScope, prepareNativeDefinition, mountNativeDefinition } from './native-render.js';
import { createI18n, localizedMessage } from './i18n.js';

const FRAME_BATCH_SIZE = 3;
const defaultI18n = createI18n('zh-CN');

// Text appears before any resource I/O. Only two entries prepare concurrently;
// every entry retains its own dictionary's resource root and cancellation scope.
export function displayResults({
  doc, current, results, win, original, acquireResources, isCurrent, onEntry, onStatus, onDiagnostics,
  appearance = {}, onAudio, staticPool, budget = { bytes: 0, count: 0 }, i18n = defaultI18n,
}) {
  const { t } = i18n;
  const scopes = new Map(), jobs = new Map(), frames = [], leases = [];
  const pendingFrames = new Map();
  let closed = false, shown = 0;
  const active = () => !closed && isCurrent();
  const renderErrorText = error => localizedMessage(error, i18n, 'definition-entry-unrenderable');
  const resourceErrorText = error => localizedMessage(error, i18n, 'definition-resource-unreadable');
  const cancelPendingFrames = () => {
    if (!pendingFrames.size) return;
    const entries = [...pendingFrames.entries()];
    pendingFrames.clear();
    for (const [id, abort] of entries) {
      try { win?.cancelAnimationFrame?.(id); } catch (_) { /* keep cancelling remaining frames */ }
      abort();
    }
  };
  const scheduleFrame = (run, abort) => {
    let fired = false;
    let id;
    id = win.requestAnimationFrame(() => {
      fired = true;
      if (id !== undefined) pendingFrames.delete(id);
      run();
    });
    if (!fired) pendingFrames.set(id, abort);
  };
  const close = () => {
    if (closed) return; closed = true;
    cancelPendingFrames();
    for (const cleanup of [...frames, ...[...scopes.values()].map(scope => () => scope.close()), ...leases.map(lease => () => lease.release())]) {
      try { cleanup(); } catch (_) { /* All scopes and leases still need closing. */ }
    }
  };
  const scopeFor = path => {
    if (!jobs.has(path)) jobs.set(path, (async () => {
      const lease = await acquireResources(path);
      if (!active()) { lease.release(); throw new Error(t('definition-query-ended')); }
      leases.push(lease);
      const scope = new ResourceScope(lease.resources, win, undefined, budget, { staticPool, i18n }); scopes.set(path, scope); return scope;
    })());
    return jobs.get(path);
  };
  const diagnostics = () => {
    const details = [], sources = [];
    for (const [path, scope] of scopes) {
      const name = path.split(/[\\/]/).pop();
      details.push(...[...scope.missing, ...scope.resources.errors].map(error => t('definition-diagnostic', { name, error: resourceErrorText(error) })));
      const folders = t('definition-resource-folders', { folders: scope.resources.folders.join(' → ') });
      const archives = t('definition-resource-archives', { archives: scope.resources.archives.join(' → ') || t('definition-resource-none') });
      sources.push([path, folders, archives].join('\n'));
    }
    onDiagnostics?.(details, sources);
  };
  const mountEntry = result => {
    const section = element(doc, 'section'); section.className = 'result-section';
    const match = result.dictionaryName + ' · ' + result.headword;
    const label = element(doc, 'div', result.kind === 'form' ? t('definition-word-form', { match }) : match);
    label.className = 'query-match'; section.append(label);
    const content = element(doc, 'div'); content.className = 'result-content';
    const text = element(doc, 'div'); text.className = 'result-text';
    let parsed;
    try {
      parsed = parseDefinitionFragment(result.html);
      text.append(renderDefinition(doc, result.html, { parsed, i18n }));
    } catch (error) {
      text.textContent = renderErrorText(error);
    }
    content.append(text); section.append(content); current.body.append(section);
    return { result, content, text, parsed };
  };
  const more = element(doc, 'button', t('definition-more')); more.type = 'button'; more.className = 'load-more';
  const batch = async () => {
    if (!active()) return;
    more.disabled = true; more.remove();
    const entries = results.slice(shown, shown + 12); shown += entries.length;
    if (!entries.length) {
      if (active()) { diagnostics(); current.position(); }
      return;
    }

    const sections = [];
    let mountingDone = false;
    const waiters = [];
    const notifyWorkers = () => { while (waiters.length) waiters.shift()(); };
    const waitForSection = () => new Promise(resolve => { waiters.push(resolve); });

    let resolveMounting;
    const mountingComplete = new Promise(resolve => { resolveMounting = resolve; });
    const finishMounting = () => {
      if (mountingDone) return;
      mountingDone = true;
      notifyWorkers();
      resolveMounting();
    };
    const appendLoadMore = () => {
      if (active() && shown < results.length) {
        more.textContent = t('definition-more-count', { shown, total: results.length });
        current.body.append(more);
      }
    };

    // Mount the first entry synchronously so first paint is immediate.
    sections.push(mountEntry(entries[0]));
    notifyWorkers();

    const hasRaf = typeof win?.requestAnimationFrame === 'function';
    if (entries.length === 1 || !hasRaf) {
      for (let i = 1; i < entries.length; i++) {
        if (!active()) break;
        sections.push(mountEntry(entries[i]));
        notifyWorkers();
      }
      appendLoadMore();
      if (active()) current.position();
      finishMounting();
    } else {
      if (active()) current.position();
      if (!active()) {
        finishMounting();
      } else {
        let nextIndex = 1;
        const mountNextFrame = () => {
          if (!active()) { cancelPendingFrames(); finishMounting(); return; }
          const end = Math.min(nextIndex + FRAME_BATCH_SIZE, entries.length);
          while (nextIndex < end) {
            if (!active()) { cancelPendingFrames(); finishMounting(); return; }
            sections.push(mountEntry(entries[nextIndex++]));
            notifyWorkers();
          }
          if (!active()) { cancelPendingFrames(); finishMounting(); return; }
          if (nextIndex < entries.length) {
            current.position();
            scheduleFrame(mountNextFrame, finishMounting);
          } else {
            appendLoadMore();
            current.position();
            finishMounting();
          }
        };
        scheduleFrame(mountNextFrame, finishMounting);
      }
    }

    if (original && active()) {
      let cursor = 0;
      const worker = async () => {
        while (active()) {
          if (cursor >= sections.length) {
            if (mountingDone) return;
            await waitForSection();
            continue;
          }
          const { result, content, text, parsed } = sections[cursor++];
          try {
            const scope = await scopeFor(result.dictionaryPath);
            if (!active()) { cancelPendingFrames(); return; }
            const plan = await prepareNativeDefinition(result.html, scope, { parsed, i18n });
            if (!active()) { cancelPendingFrames(); return; }
            // The text stays readable until the original layout can replace
            // it at its final height, and remains if that layout fails.
            frames.push(mountNativeDefinition(doc, content, plan, scope, {
              onEntry: entry => onEntry(entry, result.dictionaryPath), onStatus, onResize: () => { if (active()) current.position(); }, onClose: current.close,
              appearance, onAudio, onResourceStatus: diagnostics, onShortcut: () => current.queryInput?.focus(), i18n,
              onReady: () => text.remove(),
              onError: error => { if (active()) onStatus?.(t('definition-native-text-fallback', { error: renderErrorText(error) })); },
            }));
          } catch (error) {
            if (!active()) { cancelPendingFrames(); return; }
            onDiagnostics?.([t('definition-diagnostic', { name: result.dictionaryName, error: renderErrorText(error) })]);
          }
        }
        cancelPendingFrames();
      };
      await Promise.all([mountingComplete, worker(), worker()]);
    } else {
      await mountingComplete;
    }

    if (active()) { more.disabled = false; diagnostics(); current.position(); }
  };
  more.addEventListener('click', () => { void batch().catch(error => onStatus?.(error.message)); });
  const setAppearance = next => {
    appearance = next;
    for (const frame of frames) frame.setAppearance(next);
  };
  return { close, ready: batch(), diagnostics, scopes, setAppearance };
}

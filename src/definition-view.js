/* SPDX-License-Identifier: GPL-3.0-or-later */
import { element, parseDefinitionFragment, renderDefinition } from './render.js';
import { ResourceScope, prepareNativeDefinition, mountNativeDefinition } from './native-render.js';

const FRAME_BATCH_SIZE = 3;

// Text appears before any resource I/O. Only two entries prepare concurrently;
// every entry retains its own dictionary's resource root and cancellation scope.
export function displayResults({ doc, current, results, win, original, acquireResources, isCurrent, onEntry, onStatus, onDiagnostics, appearance = {}, onAudio, staticPool, budget = { bytes: 0, count: 0 } }) {
  const scopes = new Map(), jobs = new Map(), disposers = [], leases = [];
  const pendingFrames = new Map();
  let closed = false, shown = 0;
  const active = () => !closed && isCurrent();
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
    for (const cleanup of [...disposers, ...[...scopes.values()].map(scope => () => scope.close()), ...leases.map(lease => () => lease.release())]) {
      try { cleanup(); } catch (_) { /* All scopes and leases still need closing. */ }
    }
  };
  const scopeFor = path => {
    if (!jobs.has(path)) jobs.set(path, (async () => {
      const lease = await acquireResources(path);
      if (!active()) { lease.release(); throw new Error('查询已结束。'); }
      leases.push(lease);
      const scope = new ResourceScope(lease.resources, win, undefined, budget, { staticPool }); scopes.set(path, scope); return scope;
    })());
    return jobs.get(path);
  };
  const diagnostics = () => {
    const details = [], sources = [];
    for (const [path, scope] of scopes) {
      details.push(...[...scope.missing, ...scope.resources.errors].map(issue => path.split(/[\\/]/).pop() + '：' + issue));
      sources.push(path + '\n资源目录候选：' + scope.resources.folders.join(' → ') + '\nMDD 优先顺序：' + (scope.resources.archives.join(' → ') || '无'));
    }
    onDiagnostics?.(details, sources);
  };
  const mountEntry = result => {
    const section = element(doc, 'section'); section.className = 'result-section';
    const label = element(doc, 'div', result.dictionaryName + ' · ' + result.headword + (result.kind === 'form' ? '（词形命中）' : ''));
    label.className = 'query-match'; section.append(label);
    const content = element(doc, 'div'); content.className = 'result-content';
    let parsed;
    try {
      parsed = parseDefinitionFragment(result.html);
      content.append(renderDefinition(doc, result.html, { parsed }));
    } catch (error) {
      content.textContent = error.message;
    }
    section.append(content); current.body.append(section);
    return { result, content, parsed };
  };
  const more = element(doc, 'button', '显示更多释义'); more.type = 'button'; more.className = 'load-more';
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
        more.textContent = `显示更多释义（${shown}/${results.length}）`;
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
          const { result, content, parsed } = sections[cursor++];
          try {
            const scope = await scopeFor(result.dictionaryPath);
            if (!active()) { cancelPendingFrames(); return; }
            const plan = await prepareNativeDefinition(result.html, scope, { parsed });
            if (!active()) { cancelPendingFrames(); return; }
            content.replaceChildren(); content.style.padding = '0';
            disposers.push(mountNativeDefinition(doc, content, plan, scope, {
              onEntry: entry => onEntry(entry, result.dictionaryPath), onStatus, onResize: () => { if (active()) current.position(); }, onClose: current.close,
              appearance, onAudio, onResourceStatus: diagnostics, onShortcut: () => current.queryInput?.focus(),
              onError: error => {
                if (active()) {
                  try { content.replaceChildren(renderDefinition(doc, result.html, { parsed })); }
                  catch (renderError) { content.textContent = renderError.message; }
                  onStatus?.('原有排版显示失败，已保留文字释义：' + error.message);
                }
              },
            }));
          } catch (error) {
            if (!active()) { cancelPendingFrames(); return; }
            onDiagnostics?.([result.dictionaryName + '：' + error.message]);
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
  return { close, ready: batch(), diagnostics, scopes };
}

/* SPDX-License-Identifier: GPL-3.0-or-later */
const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const MAX_RESPONSE = 262144, MAX_TEXT = 32768;
const states = new WeakMap();
const CACHE_TTL = 300000, CACHE_ENTRIES = 64, CACHE_CHARS = 131072;
const failure = (message, code, details = {}) => Object.assign(new Error(message), { code, ...details });
function cooldownFailure(retryAt) {
  const time = new Date(retryAt).toLocaleTimeString('zh-CN', { hour12: false });
  return failure(`Google 上次请求收到 HTTP 429（请求受限）。最早可于 ${time} 手动重试；冷却结束不代表服务已恢复。可在来源设置中选择其他翻译服务。`,
    'COOLDOWN', { retryAt, httpStatus: 429 });
}
function pruneCache(state, now) {
  for (const [key, entry] of state.cache) if (entry.expiresAt <= now) {
    state.cache.delete(key); state.cacheChars -= entry.chars;
  }
}
function cacheResult(state, text, results, now) {
  pruneCache(state, now);
  const previous = state.cache.get(text);
  if (previous) { state.cache.delete(text); state.cacheChars -= previous.chars; }
  const chars = text.length + results.reduce((n, result) => n + result.text.length, 0);
  state.cache.set(text, { results: results.map(result => ({ ...result })), expiresAt: now + CACHE_TTL, chars });
  state.cacheChars += chars;
  while (state.cache.size > CACHE_ENTRIES || state.cacheChars > CACHE_CHARS) {
    const oldest = state.cache.keys().next().value;
    state.cacheChars -= state.cache.get(oldest).chars; state.cache.delete(oldest);
  }
}
function parseResponse(xhr, source) {
  const body = xhr.responseText;
  if (typeof body !== 'string' || body.length > MAX_RESPONSE) throw failure('Invalid Google response', 'MALFORMED_RESPONSE');
  let data;
  try { data = JSON.parse(body); } catch (_) { throw failure('Invalid Google response', 'MALFORMED_RESPONSE'); }
  if (!Array.isArray(data) || !Array.isArray(data[0]) || !data[0].length || data[0].length > 1024) throw failure('Invalid Google response segments', 'MALFORMED_RESPONSE');
  let text = '';
  for (const segment of data[0]) {
    if (!Array.isArray(segment) || typeof segment[0] !== 'string' || (segment[1] !== undefined && segment[1] !== null && typeof segment[1] !== 'string')) throw failure('Invalid Google response segment', 'MALFORMED_RESPONSE');
    text += segment[0];
    if (text.length > MAX_TEXT) throw failure('Google translation is too long', 'MALFORMED_RESPONSE');
  }
  if (data[2] !== undefined && data[2] !== null && (typeof data[2] !== 'string' || data[2].length > 64)) throw failure('Invalid Google source language', 'MALFORMED_RESPONSE');
  if (!text.trim()) return [];
  return [{ type: 'online', sourceId: source.id, text, engineId: 'google',
    ...(typeof data[2] === 'string' ? { sourceLanguage: data[2] } : {}), targetLanguage: 'zh-CN' }];
}
export function createGoogleTranslator(Zotero, { now = Date.now, timeout = 10000 } = {}) {
  const boundedTimeout = Number.isFinite(timeout) && timeout > 0 ? Math.min(30000, Math.max(1, timeout)) : 10000;
  if (!states.has(Zotero)) states.set(Zotero, { retryAt: 0, strikes: 0, cache: new Map(), cacheChars: 0 });
  const state = states.get(Zotero);
  return async (query, source, scope) => {
    if (scope.cancelled()) throw failure('Query cancelled', 'CANCELLED');
    const text = query.translationText;
    if (typeof text !== 'string' || text.length > 256 || text.trim().split(/\s+/u).filter(Boolean).length > 16) throw failure('Invalid translation query', 'INVALID_QUERY');
    if (!text.trim()) return [];
    pruneCache(state, now());
    const cached = state.cache.get(text);
    // Only validated successes are cached, in memory, for this host context.
    // Reading a cached result never clears a provider's outstanding cooldown.
    if (cached) return cached.results.map(result => ({ ...result, sourceId: source.id }));
    if (state.retryAt > now()) throw cooldownFailure(state.retryAt);
    const url = ENDPOINT + '?client=gtx&sl=auto&tl=zh-CN&dt=t&q=' + encodeURIComponent(text);
    let xhr, aborted = false, timedOut = false, timer, off = () => {};
    const abort = () => { if (xhr && !aborted) { aborted = true; try { xhr.abort(); } catch (_) {} } };
    try {
      const result = await new Promise((resolve, reject) => {
        off = scope.onCancel(() => { abort(); reject(failure('Query cancelled', 'CANCELLED')); });
        if (scope.cancelled()) return;
        timer = setTimeout(() => { timedOut = true; abort(); reject(failure('Google request timed out', 'TIMEOUT')); }, boundedTimeout);
        let request;
        try {
          request = Zotero.HTTP.request('GET', url, {
            responseType: 'text', timeout: boundedTimeout, errorDelayMax: 0,
            anon: true,
            // Zotero checks Retry-After before errorDelayMax, so both are needed.
            noRetryOnThrottle: true, logBodyLength: 0,
            requestObserver(value) { xhr = value; if (scope.cancelled() || timedOut) abort(); },
          });
        } catch (error) { reject(error); return; }
        Promise.resolve(request).then(resolve, reject);
      });
      if (scope.cancelled()) throw failure('Query cancelled', 'CANCELLED');
      if (result?.status === 429) throw Object.assign(new Error('Google rate limit'), { status: 429, xmlhttp: result });
      if (!Number.isInteger(result?.status) || result.status < 200 || result.status >= 300) {
        throw failure('Google HTTP ' + (Number.isInteger(result?.status) ? result.status : 'unknown'), 'HTTP_ERROR');
      }
      const results = parseResponse(result, source);
      state.strikes = 0;
      if (results.length) cacheResult(state, text, results, now());
      return results;
    } catch (error) {
      if (scope.cancelled()) throw failure('Query cancelled', 'CANCELLED');
      if (error.status === 429 || error.xmlhttp?.status === 429) {
        let header;
        try { header = error.xmlhttp?.getResponseHeader('Retry-After'); } catch (_) {}
        const current = now();
        const seconds = typeof header === 'string' && /^\s*\d+(?:\.\d+)?\s*$/.test(header) ? Number(header) : NaN;
        const date = typeof header === 'string' ? Date.parse(header) : NaN;
        state.strikes = Math.min(state.strikes + 1, 6);
        const backoff = Math.min(900000, 60000 * 2 ** (state.strikes - 1));
        const next = Number.isFinite(seconds) && Number.isFinite(current + seconds * 1000)
          ? current + seconds * 1000 : Number.isFinite(date) && date > current ? date : current + backoff;
        state.retryAt = Math.max(state.retryAt, next);
        throw cooldownFailure(state.retryAt);
      }
      if (['HTTP_ERROR', 'MALFORMED_RESPONSE', 'TIMEOUT', 'INVALID_QUERY', 'COOLDOWN', 'CANCELLED'].includes(error?.code)) throw error;
      if (Number.isInteger(error?.status)) throw failure('Google HTTP ' + error.status, 'HTTP_ERROR');
      throw failure('Google request failed; check network or proxy settings.', 'NETWORK_ERROR');
    } finally { clearTimeout(timer); off(); }
  };
}

/* SPDX-License-Identifier: GPL-3.0-or-later */
import { TARGET_LANGUAGES } from './online-engine-catalog.js';
import { MAX_TRANSLATION_TEXT } from './selection-query.js';

const CACHE_TTL = 300000, CACHE_ENTRIES = 64, CACHE_CHARS = 131072;
const INITIAL_COOLDOWN = 60000, MAX_BACKOFF = 900000;
const HTTP_DATES = [
  /^[a-z]{3}, \d{2} [a-z]{3} \d{4} \d{2}:\d{2}:\d{2} GMT$/i,
  /^[a-z]+, \d{2}-[a-z]{3}-\d{2} \d{2}:\d{2}:\d{2} GMT$/i,
  /^[a-z]{3} [a-z]{3} {1,2}\d{1,2} \d{2}:\d{2}:\d{2} \d{4}$/i,
];

export const onlineFailure = (message, code, details = {}) => Object.assign(new Error(message), { code, ...details });

function removeCached(state, key, entry) {
  state.cache.delete(key);
  state.cacheChars -= entry.chars;
}

function pruneCache(state, now) {
  for (const [key, entry] of state.cache) {
    if (entry.expiresAt <= now) removeCached(state, key, entry);
  }
}

function cacheResult(state, key, results, now) {
  pruneCache(state, now);
  const previous = state.cache.get(key);
  if (previous) removeCached(state, key, previous);
  const chars = key.length + results.reduce((n, result) => n + result.text.length, 0);
  state.cache.set(key, { results: results.map(result => ({ ...result })), expiresAt: now + CACHE_TTL, chars });
  state.cacheChars += chars;
  while (state.cache.size > CACHE_ENTRIES || state.cacheChars > CACHE_CHARS) {
    const [key, entry] = state.cache.entries().next().value;
    removeCached(state, key, entry);
  }
}

function retryAfterDeadline(xhr, now) {
  let header;
  try { header = xhr?.getResponseHeader('Retry-After'); } catch (_) {}
  if (typeof header !== 'string') return;
  const value = header.trim();
  if (/^\d+(?:\.\d+)?$/.test(value)) {
    const seconds = Number(value), deadline = now + seconds * 1000;
    if (seconds > 0 && Number.isFinite(deadline)) return deadline;
    return;
  }
  // HTTP dates are UTC, including the older asctime format without a zone.
  if (!HTTP_DATES.some(format => format.test(value))) return;
  const date = Date.parse(/ GMT$/i.test(value) ? value : value + ' GMT');
  if (Number.isFinite(date) && date > now) return date;
}

function cooldownFailure(state, messages) {
  const { retryAt, httpStatus, message } = state.cooldown;
  return onlineFailure(message ?? messages.cooldown(retryAt), 'COOLDOWN', {
    retryAt, ...(httpStatus === undefined ? {} : { httpStatus }),
  });
}

function startCooldown(state, cooldown) {
  if (cooldown.retryAt >= state.cooldown.retryAt) state.cooldown = cooldown;
}

async function requestOnce(Zotero, scope, makeRequest, timeout, messages) {
  let xhr, aborted = false, timedOut = false, timer, off = () => {};
  const abort = () => {
    if (!xhr || aborted) return;
    aborted = true;
    try { xhr.abort(); } catch (_) {}
  };
  try {
    return await new Promise((resolve, reject) => {
      off = scope.onCancel(() => { abort(); reject(onlineFailure(messages.cancelled, 'CANCELLED')); });
      if (scope.cancelled()) return;
      timer = setTimeout(() => {
        timedOut = true;
        abort();
        reject(onlineFailure(messages.timeout, 'TIMEOUT'));
      }, timeout);
      const [method, url, options] = makeRequest();
      const request = Zotero.HTTP.request(method, url, {
        ...options, responseType: 'text', timeout, errorDelayMax: 0,
        // Zotero checks Retry-After before errorDelayMax, so both flags are needed.
        noRetryOnThrottle: true, logBodyLength: 0, anon: true,
        requestObserver(value) { xhr = value; if (scope.cancelled() || timedOut) abort(); },
      });
      Promise.resolve(request).then(resolve, reject);
    });
  } finally {
    clearTimeout(timer);
    off();
  }
}

export function createOnlineAdapter({ provider, request, parseResponse, messages, validateQuery,
  cacheKeyFor = (text, language) => language + '\0' + text, defaultTimeout = 10000, maxTimeout = 30000 }) {
  // Each provider creates its own factory, and each Zotero host has its own state.
  const states = new WeakMap();
  const httpFailure = status => onlineFailure(provider + ' HTTP ' + (Number.isInteger(status) ? status : 'unknown'), 'HTTP_ERROR');
  return (Zotero, { now = Date.now, timeout = defaultTimeout } = {}) => {
    const boundedTimeout = Number.isFinite(timeout) && timeout > 0 ? Math.min(maxTimeout, Math.max(1, timeout)) : defaultTimeout;
    if (!states.has(Zotero)) states.set(Zotero, { cooldown: { retryAt: 0 }, strikes: 0, cache: new Map(), cacheChars: 0 });
    const state = states.get(Zotero);
    const rateLimit = xhr => {
      const current = now();
      state.strikes = Math.min(state.strikes + 1, 6);
      const backoff = Math.min(MAX_BACKOFF, INITIAL_COOLDOWN * 2 ** (state.strikes - 1));
      startCooldown(state, { retryAt: retryAfterDeadline(xhr, current) ?? current + backoff, httpStatus: 429 });
      return cooldownFailure(state, messages);
    };
    const providerCooldown = message => {
      startCooldown(state, { retryAt: now() + INITIAL_COOLDOWN, message });
      return cooldownFailure(state, messages);
    };

    return async (query, source, scope, { targetLanguage = 'zh-CN', context } = {}) => {
      if (scope.cancelled()) throw onlineFailure(messages.cancelled, 'CANCELLED');
      const text = query?.translationText;
      if (typeof text !== 'string' || text.length > MAX_TRANSLATION_TEXT || !text.trim() || text.includes('\0')) {
        throw onlineFailure(messages.invalidQuery, 'INVALID_QUERY');
      }
      if (!TARGET_LANGUAGES.includes(targetLanguage)) throw onlineFailure('不支持此翻译目标语言。', 'UNSUPPORTED_LANGUAGE');
      validateQuery?.(text, targetLanguage);
      const cacheKey = cacheKeyFor(text, targetLanguage, context);
      const current = now();
      pruneCache(state, current);
      // Cached successes stay available during a cooldown and leave its state intact.
      const cached = state.cache.get(cacheKey);
      if (cached) {
        state.cache.delete(cacheKey);
        state.cache.set(cacheKey, cached);
        return cached.results.map(result => ({ ...result, sourceId: source.id }));
      }
      if (state.cooldown.retryAt > current) throw cooldownFailure(state, messages);

      let result;
      try {
        result = await requestOnce(Zotero, scope, () => request(text, targetLanguage, context), boundedTimeout, messages);
      } catch (error) {
        if (scope.cancelled()) throw onlineFailure(messages.cancelled, 'CANCELLED');
        const status = error?.status ?? error?.xmlhttp?.status;
        if (error?.status === 429 || error?.xmlhttp?.status === 429) throw rateLimit(error.xmlhttp ?? error);
        if (Number.isInteger(status)) throw httpFailure(status);
        if (error?.code === 'TIMEOUT') throw onlineFailure(messages.timeout, 'TIMEOUT');
        throw onlineFailure(messages.network, 'NETWORK_ERROR');
      }
      if (scope.cancelled()) throw onlineFailure(messages.cancelled, 'CANCELLED');
      if (result?.status === 429) throw rateLimit(result);
      if (!Number.isInteger(result?.status) || result.status < 200 || result.status >= 300) throw httpFailure(result?.status);

      const results = parseResponse(result, source, providerCooldown, targetLanguage);
      if (results.length) {
        state.strikes = 0;
        cacheResult(state, cacheKey, results, now());
      }
      return results;
    };
  };
}

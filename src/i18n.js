/* SPDX-License-Identifier: GPL-3.0-or-later */
import { I18N_CATALOG } from './i18n-catalog.js';

export const UI_LANGUAGES = Object.freeze(['auto', 'zh-CN', 'en-US']);

export function parseFtl(text) {
  const entries = [];
  for (const line of text.split(/\r?\n/u)) {
    const match = /^([A-Za-z][\w-]*)[ \t]*=[ \t]*(.*)$/u.exec(line);
    if (match) entries.push([match[1], match[2].trimEnd()]);
  }
  return Object.fromEntries(entries);
}

export function resolveUiLocale(prefValue, hostLocale) {
  if (prefValue === 'zh-CN' || prefValue === 'en-US') return prefValue;
  return typeof hostLocale === 'string' && /^en/i.test(hostLocale) ? 'en-US' : 'zh-CN';
}

const catalogs = Object.fromEntries(Object.entries(I18N_CATALOG).map(([locale, text]) => [locale, parseFtl(text)]));

const ERROR_KEYS = {
  TIMEOUT: 'online-error-timeout', NETWORK_ERROR: 'online-error-network', INVALID_QUERY: 'online-error-query',
  UNSUPPORTED_LANGUAGE: 'online-error-language', PROVIDER_ERROR: 'online-error-provider',
  MALFORMED_RESPONSE: 'online-error-response', COOLDOWN: 'online-error-cooldown', CONFIGURATION_ERROR: 'online-error-configuration',
};

// Readers and network adapters describe problems in Chinese. An English
// interface shows its own sentence for the error code, or the fallback.
export function localizedMessage(error, { t, locale }, fallback, code = error?.code) {
  const message = String(error?.message ?? error);
  if (locale !== 'en-US' || !/\p{Script=Han}/u.test(message)) return message;
  return t(Object.hasOwn(ERROR_KEYS, code) ? ERROR_KEYS[code] : fallback);
}

export function createI18n(locale) {
  locale = resolveUiLocale(locale);
  const messages = catalogs[locale], fallback = catalogs['zh-CN'];
  return {
    locale,
    t(key, vars = {}) {
      const message = Object.hasOwn(messages, key) ? messages[key] : Object.hasOwn(fallback, key) ? fallback[key] : key;
      return message.replace(/\{\s*\$([A-Za-z][\w-]*)\s*\}/gu, (placeholder, name) =>
        Object.hasOwn(vars, name) ? String(vars[name]) : placeholder);
    },
  };
}

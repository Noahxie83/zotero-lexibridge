/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createOnlineAdapter, onlineFailure as failure } from './online-http.js';

const ENDPOINT = 'https://edge.microsoft.com/translate/translatetext';
const edgeTarget = language => ({ 'zh-CN': 'zh-Hans', 'zh-TW': 'zh-Hant' }[language] ?? language);
const MAX_RESPONSE = 262144, MAX_TEXT = 32768;

function parseResponse(xhr, source, _cooldown, targetLanguage) {
  const target = edgeTarget(targetLanguage);
  const body = xhr.responseText;
  if (typeof body !== 'string' || body.length > MAX_RESPONSE) throw failure('Microsoft returned an invalid response', 'MALFORMED_RESPONSE');
  let data;
  try { data = JSON.parse(body); } catch (_) { throw failure('Microsoft returned an invalid response', 'MALFORMED_RESPONSE'); }
  if (!Array.isArray(data) || data.length !== 1 || !data[0] || typeof data[0] !== 'object' || Array.isArray(data[0]) ||
      Object.hasOwn(data[0], 'error') || (data[0].to !== undefined && data[0].to !== target) || !Array.isArray(data[0].translations) ||
      data[0].translations.length !== 1) throw failure('Microsoft returned an invalid translation structure or target language', 'MALFORMED_RESPONSE');
  const translation = data[0].translations[0];
  if (!translation || typeof translation !== 'object' || Array.isArray(translation) ||
      typeof translation.text !== 'string' || translation.text.length > MAX_TEXT || !translation.text.trim() ||
      (translation.to !== undefined && translation.to !== target) || translation.text.includes('\0')) {
    throw failure('Microsoft returned invalid translation text', 'MALFORMED_RESPONSE');
  }
  if (data[0].to !== target && translation.to !== target) throw failure('Microsoft returned the wrong target language', 'MALFORMED_RESPONSE');
  const detected = data[0].detectedLanguage;
  if (detected !== undefined && (!detected || typeof detected.language !== 'string' || detected.language.length > 64)) {
    throw failure('Microsoft returned an invalid detected language', 'MALFORMED_RESPONSE');
  }
  return [{ type: 'online', sourceId: source.id, text: translation.text, engineId: 'bing',
    ...(detected?.language ? { sourceLanguage: detected.language } : {}), targetLanguage: target }];
}

export const createEdgeTranslator = createOnlineAdapter({
  provider: 'Microsoft',
  request: (text, targetLanguage) => ['POST', ENDPOINT + '?to=' + edgeTarget(targetLanguage) + '&isEnterpriseClient=false',
    { body: JSON.stringify([text]), headers: { 'Content-Type': 'application/json' } }],
  parseResponse,
  messages: {
    cancelled: 'Query cancelled',
    invalidQuery: 'Invalid translation query',
    timeout: 'Microsoft request timed out',
    network: 'Microsoft request failed; check network or proxy settings.',
    cooldown: () => 'Microsoft translation is temporarily rate limited',
  },
});

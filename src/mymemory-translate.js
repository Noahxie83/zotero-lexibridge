/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createOnlineAdapter, onlineFailure as failure } from './online-http.js';

const ENDPOINT = 'https://api.mymemory.translated.net/get';
const MAX_RESPONSE = 262144, MAX_TEXT = 32768;

function parseResponse(xhr, source, cooldown) {
  const body = xhr?.responseText;
  if (typeof body !== 'string' || body.length > MAX_RESPONSE) throw failure('MyMemory returned an invalid response.', 'MALFORMED_RESPONSE');
  let data;
  try { data = JSON.parse(body); } catch (_) { throw failure('MyMemory returned an invalid response.', 'MALFORMED_RESPONSE'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw failure('MyMemory returned an invalid response.', 'MALFORMED_RESPONSE');
  if (data.quotaFinished !== undefined && data.quotaFinished !== false) throw cooldown('MyMemory translation quota is exhausted.');
  if (data.responseStatus !== 200) throw failure('MyMemory returned a service error.', 'PROVIDER_ERROR');
  const text = data.responseData?.translatedText;
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT || text.includes('\0')) throw failure('MyMemory returned invalid translation text.', 'MALFORMED_RESPONSE');
  return [{ type: 'online', sourceId: source.id, text, engineId: 'mymemory', sourceLanguage: 'en', targetLanguage: 'zh-CN' }];
}

export const createMyMemoryTranslator = createOnlineAdapter({
  provider: 'MyMemory',
  request: text => ['GET', ENDPOINT + '?' + new URLSearchParams({ q: text, langpair: 'en|zh-CN' }).toString()],
  parseResponse,
  messages: {
    cancelled: 'Query cancelled.',
    invalidQuery: 'Query exceeds translation limits.',
    timeout: 'MyMemory request timed out.',
    network: 'MyMemory request failed; check network or proxy settings.',
    cooldown: () => 'MyMemory translation is temporarily rate limited.',
  },
});

/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createOnlineAdapter, onlineFailure as failure } from './online-http.js';

const ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const MAX_RESPONSE = 262144, MAX_TEXT = 32768;

function parseResponse(xhr, source, _cooldown, targetLanguage) {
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
  if (text.includes('\0')) throw failure('Invalid Google translation text', 'MALFORMED_RESPONSE');
  if (!text.trim()) return [];
  return [{ type: 'online', sourceId: source.id, text, engineId: 'google',
    ...(typeof data[2] === 'string' ? { sourceLanguage: data[2] } : {}), targetLanguage }];
}

export const createGoogleTranslator = createOnlineAdapter({
  provider: 'Google',
  request: (text, targetLanguage) => ['GET', ENDPOINT + '?client=gtx&sl=auto&tl=' + targetLanguage + '&dt=t&q=' + encodeURIComponent(text)],
  parseResponse,
  messages: {
    cancelled: 'Query cancelled',
    invalidQuery: 'Invalid translation query',
    timeout: 'Google request timed out',
    network: 'Google request failed; check network or proxy settings.',
    cooldown(retryAt) {
      const time = new Date(retryAt).toLocaleTimeString('zh-CN', { hour12: false });
      return `Google 上次请求收到 HTTP 429（请求受限）。最早可于 ${time} 手动重试；冷却结束不代表服务已恢复。可在来源设置中选择其他翻译服务。`;
    },
  },
});

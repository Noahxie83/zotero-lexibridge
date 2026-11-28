/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createOnlineAdapter, onlineFailure as failure } from './online-http.js';

const ENDPOINT = 'https://aidemo.youdao.com/trans';
const youdaoTarget = language => ({ 'zh-CN': 'zh-CHS', 'zh-TW': 'zh-CHT' }[language] ?? language);
const MAX_RESPONSE = 262144, MAX_TEXT = 32768;

function parseResponse(xhr, source, _cooldown, targetLanguage) {
  const target = youdaoTarget(targetLanguage);
  const body = xhr?.responseText;
  if (typeof body !== 'string' || body.length > MAX_RESPONSE) throw failure('有道返回了无效响应。', 'MALFORMED_RESPONSE');
  let data;
  try { data = JSON.parse(body); } catch (_) { throw failure('有道返回了无效响应。', 'MALFORMED_RESPONSE'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw failure('有道返回了无效响应。', 'MALFORMED_RESPONSE');
  if (data.errorCode !== '0' && data.errorCode !== 0) {
    const code = typeof data.errorCode === 'string' || typeof data.errorCode === 'number'
      ? String(data.errorCode).replace(/[^\w-]/g, '').slice(0, 16) : '';
    throw failure(code ? '有道翻译服务返回错误（' + code + '）。' : '有道翻译服务返回错误。', 'PROVIDER_ERROR');
  }
  if (!Array.isArray(data.translation) || !data.translation.length || data.translation.length > 16 ||
      data.translation.some(text => typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT || text.includes('\0'))) {
    throw failure('有道返回了无效译文。', 'MALFORMED_RESPONSE');
  }
  if (data.to !== undefined && data.to !== target) throw failure('有道返回了非预期目标语言。', 'MALFORMED_RESPONSE');
  const text = data.translation.join('\n');
  if (text.length > MAX_TEXT) throw failure('有道译文超出长度限制。', 'MALFORMED_RESPONSE');
  const from = typeof data.from === 'string' && /^[a-z]{2,3}(?:-[A-Z]{2,4})?$/.test(data.from) ? data.from : undefined;
  return [{ type: 'online', sourceId: source.id, text, engineId: 'youdao',
    ...(from ? { sourceLanguage: from } : {}), targetLanguage: target }];
}

export const createYoudaoTranslator = createOnlineAdapter({
  provider: '有道',
  request: (text, targetLanguage) => ['POST', ENDPOINT, {
    body: new URLSearchParams({ from: 'auto', to: youdaoTarget(targetLanguage), q: text }).toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  }],
  parseResponse,
  messages: {
    cancelled: '查询已取消。',
    invalidQuery: '查询文本超出翻译范围。',
    timeout: '有道请求超时。',
    network: '有道请求失败，请检查网络或代理设置。',
    cooldown: () => '有道翻译服务暂时限流。',
  },
});

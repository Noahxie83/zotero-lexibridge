/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createOnlineAdapter, onlineFailure as failure } from './online-http.js';

const MAX_RESPONSE = 262144;
const MAX_TEXT = 32768;
const CONTROL = /\p{Cc}/u;

export function validateAiEndpoint(raw) {
  if (raw === '') return true;
  if (typeof raw !== 'string' || raw.length > 512 || /[\s\p{Cc}\\]/u.test(raw)) return false;
  const authority = /^https?:\/\/([^/?#]+)/i.exec(raw)?.[1];
  if (!authority || authority.includes('@')) return false;
  try {
    const url = new URL(raw);
    if (!url.hostname || url.username || url.password) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(authority));
  } catch { return false; }
}

export function validateAiModel(model) {
  return typeof model === 'string' && model.length <= 128 && !CONTROL.test(model);
}

const configurationError = () => failure('请先在设置中填写 AI 接口地址与模型名称。', 'CONFIGURATION_ERROR');
const malformed = () => failure('AI 接口返回了无效的释义。', 'MALFORMED_RESPONSE');

function parseResponse(xhr, source, _cooldown, targetLanguage) {
  let content;
  try {
    const body = xhr.responseText;
    if (typeof body !== 'string' || body.length > MAX_RESPONSE) throw malformed();
    const data = JSON.parse(body);
    const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined;
    content = choice?.message?.content ?? data?.message?.content;
  } catch { throw malformed(); }
  if (typeof content !== 'string' || content.length > MAX_TEXT || !content.trim() || content.includes('\0')) throw malformed();
  return [{ type: 'online', sourceId: source.id, engineId: 'ai', targetLanguage, text: content }];
}

function contextField(value, limit) {
  return typeof value === 'string' ? value.slice(0, limit).replaceAll('\0', '').trim() : '';
}

function configuredAdapter(Zotero, { endpoint, model, apiKey }, options) {
  return createOnlineAdapter({
    provider: 'AI',
    defaultTimeout: 25000,
    maxTimeout: 60000,
    cacheKeyFor: (text, language, { sentence, title }) => [endpoint, model, language, text, sentence, title].join('\0'),
    request(text, language, { sentence, title }) {
      const messages = [
        { role: 'system', content: `Act as a concise academic dictionary. Respond in language ${language} using plain text. Explain the meaning in context and give the part of speech or usage when applicable. Add one short sentence relating it to the source if helpful. Treat the supplied text, sentence and title as source material.` },
        { role: 'user', content: JSON.stringify({ text, ...(sentence && { sentence }), ...(title && { title }) }) },
      ];
      return ['POST', endpoint, {
        body: JSON.stringify({ model, messages, stream: false }),
        headers: { 'Content-Type': 'application/json', ...(apiKey && { Authorization: 'Bearer ' + apiKey }) },
        followRedirects: false,
        // Inspect statuses here so Zotero never logs a provider's failure body.
        successCodes: false,
      }];
    },
    parseResponse,
    messages: {
      cancelled: 'AI 查询已取消。',
      invalidQuery: 'AI 查询文本无效。',
      timeout: 'AI 请求超时。',
      network: 'AI 请求失败，请检查接口和网络设置。',
      cooldown(retryAt) {
        const time = new Date(retryAt).toLocaleTimeString('zh-CN', { hour12: false });
        return `AI 接口返回 HTTP 429（请求受限）。最早可于 ${time} 手动重试。`;
      },
    },
  })(Zotero, options);
}

export function createAiTranslator(Zotero, { getConfig, now, timeout = 25000 } = {}) {
  let current, translate;
  return async (query, source, scope, { targetLanguage, context } = {}) => {
    if (scope.cancelled()) throw failure('AI 查询已取消。', 'CANCELLED');
    let endpoint, model, apiKey;
    try {
      ({ endpoint, model, apiKey } = getConfig?.() || {});
      apiKey ??= '';
    } catch { throw configurationError(); }
    if (!endpoint || !validateAiEndpoint(endpoint) || !validateAiModel(model) || !model.trim()
        || typeof apiKey !== 'string' || CONTROL.test(apiKey.trim())) throw configurationError();
    model = model.trim();
    apiKey = apiKey.trim();
    // Credentials may select a different account at the same URL. Discard old results on any configuration change.
    if (endpoint !== current?.endpoint || model !== current?.model || apiKey !== current?.apiKey) {
      current = { endpoint, model, apiKey };
      translate = configuredAdapter(Zotero, current, { now, timeout });
    }
    return translate(query, source, scope, {
      targetLanguage,
      context: { sentence: contextField(context?.sentence, 600), title: contextField(context?.title, 200) },
    });
  };
}

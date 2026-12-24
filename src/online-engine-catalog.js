/* SPDX-License-Identifier: GPL-3.0-or-later */
import { createI18n } from './i18n.js';

export const TARGET_LANGUAGES = Object.freeze(['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'fr', 'de']);

const definitions = {
  google: {
    engineId: 'google', sourceId: 'online:google', name: 'Google 翻译（实验性）', recipient: 'Google',
    disclosure: '开启后，最多 1200 字符的查询文本会发送给 Google；实验性服务可能不可用或限流。',
  },
  bing: {
    engineId: 'bing', sourceId: 'online:bing', name: 'Microsoft 翻译（Edge，实验性）', recipient: 'Microsoft',
    disclosure: '开启后，最多 1200 字符的查询文本会发送给 Microsoft 翻译服务；实验性服务可能不可用或限流。',
  },
  youdao: {
    engineId: 'youdao', sourceId: 'online:youdao', name: '有道翻译（网页体验，实验性）', recipient: '有道',
    disclosure: '开启后，最多 1200 字符的查询文本会发送给有道翻译网页体验服务；接口可能变化或限流。',
  },
  mymemory: {
    engineId: 'mymemory', sourceId: 'online:mymemory', name: 'MyMemory 翻译（实验性）', recipient: 'MyMemory',
    disclosure: '开启后，最多 1200 字符的查询文本会发送给 MyMemory。默认从英语翻译到目标语言，目标为英语时按简体中文到英语查询。不发送邮箱。',
  },
  ai: {
    engineId: 'ai', sourceId: 'online:ai', name: 'AI 语境释义（BYOK / Ollama）', recipient: '自定义 AI 接口 / 本地 Ollama',
    disclosure: '开启后，查询词、当前上下文句与文献标题会发送至您配置的自定义接口或本地 Ollama；API 密钥仅保存在本机，不会写入设置备份。查询文本最多 1200 字符。',
  },
};

export const ONLINE_ENGINE_CATALOG = Object.freeze(Object.fromEntries(
  Object.entries(definitions).map(([id, item]) => [id, Object.freeze(item)]),
));
export const ONLINE_ENGINE_IDS = Object.freeze(Object.keys(ONLINE_ENGINE_CATALOG));
export const MAX_QUERY_SOURCES = 5000 + ONLINE_ENGINE_IDS.length;

export function onlineEngine(engineId) { return ONLINE_ENGINE_CATALOG[engineId]; }

function resolveTranslator(i18n) {
  if (!i18n) return null;
  if (typeof i18n === 'function') return i18n();
  if (typeof i18n === 'string') return createI18n(i18n);
  if (typeof i18n.t === 'function') return i18n;
  return null;
}

export function onlineEngineName(engineId, i18n) {
  const definition = onlineEngine(engineId);
  if (!definition) return '';
  const translator = resolveTranslator(i18n);
  if (translator) {
    const key = 'online-source-name-' + engineId;
    const translated = translator.t(key);
    if (translated && translated !== key) return translated;
  }
  return definition.name;
}

// Saved online sources keep the name they were created with, so show the
// catalog's name in the interface language. Local names are dictionary titles.
export function sourceDisplayName(source, i18n) {
  const saved = String(source?.name || source?.id || '');
  return source?.kind === 'online' ? onlineEngineName(source.engineId, i18n) || saved : saved;
}

// For places that already mark the source as experimental in another way.
export function sourcePlainName(source, i18n) {
  const name = sourceDisplayName(source, i18n);
  if (source?.kind !== 'online') return name;
  return name.replace(/\s*[（(][^（()）]*(?:实验性|Experimental)[^（()）]*[)）]/gu, '').trim() || name;
}

export function onlineEngineDisclosure(engineId, i18n) {
  const definition = onlineEngine(engineId);
  if (!definition) return '';
  const translator = resolveTranslator(i18n);
  if (translator) {
    const key = 'online-source-disclosure-' + engineId;
    const translated = translator.t(key);
    if (translated && translated !== key) return translated;
  }
  return definition.disclosure;
}

export function defaultOnlineSource(engineId) {
  const definition = onlineEngine(engineId);
  if (!definition) throw new Error('未知在线翻译引擎。');
  return { id: definition.sourceId, kind: 'online', engineId, name: definition.name, enabled: false };
}

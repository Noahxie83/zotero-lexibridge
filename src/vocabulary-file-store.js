/* SPDX-License-Identifier: GPL-3.0-or-later */
import { mergeVocabularyRows, validVocabulary, VocabularyStore } from './vocabulary.js';

export const VOCABULARY_MAX_ROWS = 10000;
export const VOCABULARY_MAX_BYTES = 16 * 1024 * 1024;
export function parseVocabularyPayload(text) {
  if (typeof text !== 'string') throw new Error('生词记录必须是 JSON 字符串。');
  checkPayloadSize(text);
  const rows = JSON.parse(text);
  validateRows(rows);
  return rows;
}

function checkPayloadSize(text) {
  if (text.length > VOCABULARY_MAX_BYTES || new TextEncoder().encode(text).length > VOCABULARY_MAX_BYTES) {
    throw new Error('生词记录超过 16 MiB，请先导出或删除部分记录。');
  }
}

function validateRows(rows) {
  if (Array.isArray(rows) && rows.length > VOCABULARY_MAX_ROWS) throw new Error('生词记录超过 10000 条，请先导出或删除部分记录。');
  if (!validVocabulary(rows, { maxRows: VOCABULARY_MAX_ROWS })) throw new Error('生词记录无效。');
}

function fallbackJoin(root, ...parts) {
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  return [root.replace(/[\\/]+$/, ''), ...parts].join(separator);
}

export class FileVocabularyStore extends VocabularyStore {
  constructor({ dataDir, IOUtils, PathUtils, legacyRead = () => '', legacyClear = () => {} }) {
    super({ limit: VOCABULARY_MAX_ROWS });
    const join = typeof PathUtils?.join === 'function' ? (...parts) => PathUtils.join(...parts) : fallbackJoin;
    this.dir = join(dataDir, 'lexibridge');
    this.filePath = join(dataDir, 'lexibridge', 'vocabulary.json');
    this.io = IOUtils;
    this.legacyRead = legacyRead;
    this.legacyClear = legacyClear;
    this._writeQueue = Promise.resolve();
  }

  init() {
    return this._initPromise ??= this._load().catch(error => {
      this._initError = error;
      throw error;
    });
  }

  ready() { return this.init(); }

  async _load() {
    const rows = await this._readFile();
    const legacy = this.legacyRead();
    const oldRows = this._parseLegacy(legacy);
    if (!oldRows.length) {
      this._rows = rows;
      return;
    }
    const merged = mergeVocabularyRows(rows, oldRows);
    await this._enqueue(this._encode(merged));
    await this._clearLegacy(legacy);
    this._rows = merged;
  }

  _parseLegacy(legacy) {
    if (!legacy || legacy === '[]') return [];
    try { return parseVocabularyPayload(legacy); }
    catch (error) { throw new Error('旧生词记录损坏，已保留原偏好。', { cause: error }); }
  }

  async _clearLegacy(legacy) {
    // Keep the preference if another caller updated it during the write.
    if (legacy !== '[]' && this.legacyRead() === legacy) await this.legacyClear();
  }

  async _readFile() {
    const io = this.io, path = this.filePath;
    if (typeof io.exists === 'function' && !await io.exists(path)) return [];
    let text;
    try {
      if (typeof io.stat === 'function' && (await io.stat(path)).size > VOCABULARY_MAX_BYTES) {
        throw new Error('生词本文件超过 16 MiB，已保留原文件。');
      }
      text = await io.readUTF8(path);
    } catch (error) {
      if (error.name === 'NotFoundError' || error.code === 'ENOENT') return [];
      throw error;
    }
    try { return parseVocabularyPayload(text); }
    catch (error) { throw new Error('生词本文件损坏，已保留原文件。', { cause: error }); }
  }

  _requireReady() {
    if (this._initError) throw this._initError;
    if (!this._rows) throw new Error('生词本尚未就绪。');
  }

  list() {
    this._requireReady();
    return JSON.parse(JSON.stringify(this._rows));
  }

  _encode(rows) {
    validateRows(rows);
    const text = JSON.stringify(rows);
    checkPayloadSize(text);
    return text;
  }

  save(rows) {
    this._requireReady();
    const text = this._encode(rows);
    this._rows = JSON.parse(text);
    return this._enqueue(text);
  }

  async importRows(rows) {
    this._requireReady();
    const legacy = this.legacyRead();
    const current = mergeVocabularyRows(this._rows, this._parseLegacy(legacy));
    await this.save(mergeVocabularyRows(rows, current));
    await this._clearLegacy(legacy);
  }

  _enqueue(text) {
    const write = async () => {
      await this.io.makeDirectory(this.dir, { ignoreExisting: true });
      await this.io.writeUTF8(this.filePath, text, { tmpPath: this.filePath + '.tmp' });
    };
    const pending = this._writeQueue.then(write, write);
    // Existing synchronous add() callers receive the record. flush() reports
    // a disk error, and every later mutation writes a complete new snapshot.
    pending.catch(() => {});
    this._writeQueue = pending;
    return pending;
  }

  async flush() {
    await this.ready();
    return this._writeQueue;
  }
}

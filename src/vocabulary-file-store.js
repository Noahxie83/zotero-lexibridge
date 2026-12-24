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
  // Each UTF-16 code unit can account for at most three bytes in UTF-8.
  if (text.length > VOCABULARY_MAX_BYTES
      || (text.length * 3 > VOCABULARY_MAX_BYTES && new TextEncoder().encode(text).length > VOCABULARY_MAX_BYTES)) {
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
  }

  get revision() { return this._revision; }

  init() {
    // A transient disk error must not disable the vocabulary until a restart.
    return this._initPromise ??= this._load().then(
      () => { this._initError = undefined; },
      error => { this._initError = error; this._initPromise = undefined; throw error; },
    );
  }

  ready() { return this.init(); }

  // The last load failed; ready() tries again.
  get failed() { return !!this._initError; }

  async _load() {
    const rows = await this._readFile();
    const legacy = this.legacyRead();
    const oldRows = this._parseLegacy(legacy);
    if (!oldRows.length) {
      this._replaceRows(rows);
      return;
    }
    const merged = mergeVocabularyRows(rows, oldRows);
    await this._enqueue(this._encode(merged));
    await this._clearLegacy(legacy);
    this._replaceRows(merged);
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

  _getRows() {
    this._requireReady();
    return this._rows;
  }

  list() { return JSON.parse(JSON.stringify(this._getRows())); }

  _encode(rows) {
    validateRows(rows);
    const text = JSON.stringify(rows);
    checkPayloadSize(text);
    return text;
  }

  _saveRows(rows, { owned = false } = {}) {
    this._requireReady();
    const text = this._encode(rows);
    this._replaceRows(owned ? rows : JSON.parse(text));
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
    if (this._pendingWrite) {
      // The pending callers share the outcome of the newest snapshot in this batch.
      this._pendingWrite.text = text;
      return this._latestWrite;
    }
    let resolve, reject;
    const completion = new Promise((accept, fail) => { resolve = accept; reject = fail; });
    // Synchronous add() callers receive the record and observe disk errors through flush().
    completion.catch(() => {});
    this._latestWrite = completion;
    this._pendingWrite = { text, resolve, reject };
    if (!this._writing) void this._drainWrites();
    return completion;
  }

  async _drainWrites() {
    this._writing = true;
    while (this._pendingWrite) {
      const { text, resolve, reject } = this._pendingWrite;
      this._pendingWrite = undefined;
      try {
        await this.io.makeDirectory(this.dir, { ignoreExisting: true });
        await this.io.writeUTF8(this.filePath, text, { tmpPath: this.filePath + '.tmp' });
        resolve();
      } catch (error) {
        reject(error);
      }
    }
    this._writing = false;
  }

  async flush() {
    // Capture the current write before yielding so a later save cannot mask its error.
    return this._rows ? this._latestWrite : this.ready();
  }
}

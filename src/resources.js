/* SPDX-License-Identifier: GPL-3.0-or-later */
import { MDDArchive, resourceKey } from './mdx.js';

export const MAX_RESOURCE = 64 * 1024 * 1024;
export class ResourceCancelledError extends Error {
  constructor(message = '资源读取已结束。') { super(message); this.name = 'AbortError'; this.code = 'LOCAL_MDX_CANCELLED'; }
}
const MIME = {
  css: 'text/css', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
  ico: 'image/x-icon', avif: 'image/avif', ttf: 'font/ttf', otf: 'font/otf',
  woff: 'font/woff', woff2: 'font/woff2', mp3: 'audio/mpeg', wav: 'audio/wav',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', spx: 'audio/ogg',
  m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
};

export function mimeType(key) {
  return MIME[key.split('.').pop().toLowerCase()] || 'application/octet-stream';
}

// Paths in a dictionary are relative to its resource root, never arbitrary
// computer paths. A leading slash/backslash is an MDict archive root marker.
export function localReference(reference, base = '') {
  let value = String(reference).trim();
  if (!value || value.startsWith('#')) return null;
  value = value.replace(/^(sound|res):\/\//i, '');
  if (/^[a-z][a-z\d+.-]*:/i.test(value) || value.startsWith('//')) return null;
  value = value.split(/[?#]/, 1)[0];
  try { value = decodeURIComponent(value); } catch { /* Literal % is legal. */ }
  value = value.replace(/\\/g, '/');
  if (/[\0-\x1f:]/.test(value)) return null;
  const root = value.startsWith('/');
  const parts = root ? [] : base.split('/').slice(0, -1);
  for (const part of value.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!parts.length) return null; parts.pop(); }
    else parts.push(part);
  }
  return parts.length ? parts.join('/') : null;
}

export function decodeStyle(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  const probe = new TextDecoder().decode(bytes.subarray(0, 256));
  const charset = probe.match(/^\s*@charset\s+["']([^"']+)/i)?.[1] || 'utf-8';
  try { return new TextDecoder(charset).decode(bytes); }
  catch { return new TextDecoder().decode(bytes); }
}

export class LocalResources {
  static async open(options) {
    const result = new LocalResources(options);
    await result.discover(); return result;
  }

  constructor({ mdxPath, folder = '', extraArchives = [], fs }) {
    this.fs = fs;
    this.mdxPath = mdxPath;
    this.root = fs.dirname(mdxPath);
    const extraRoots = /\.ifo$/i.test(mdxPath) ? [this.root + '/res'] : /\.dsl(?:\.dz)?$/i.test(mdxPath) ? [mdxPath.replace(/\.dz$/i, '') + '.files'] : [];
    this.optionalFolders = extraRoots;
    this.folders = [...new Set([folder, ...extraRoots, this.root].filter(Boolean))];
    this.extraArchives = extraArchives;
    this.archives = [];
    this.archivePromises = new Map();
    this.openArchives = new Map();
    this.locations = new Map();
    this.directoryMaps = new Map();
    this.errors = new Set();
    this._errorCount = 0;
    this.closed = false;
    this.closeCallbacks = new Set();
  }

  _checkActive(cancelled) {
    if (this.closed || cancelled?.()) throw new ResourceCancelledError();
    this.fs.guard?.();
  }

  _failure(path, error, cancelled) {
    this._checkActive(cancelled);
    if (error?.name === 'AbortError' || error?.code === 'LOCAL_MDX_CANCELLED') throw error;
    this._errorCount++;
    this.errors.add(path + '：' + String(error?.message || error));
  }

  async discover() {
    if (!/\.mdx$/i.test(this.mdxPath)) {
      for (const folder of this.optionalFolders) {
        let exists = false; try { this._checkActive(); exists = (await this.fs.stat(folder)).type === 'directory'; this._checkActive(); }
        catch (error) { this._checkActive(); if (error.name === 'AbortError') throw error; }
        if (!exists) this.folders = this.folders.filter(path => path !== folder);
      }
      this.archives = [...new Set(this.extraArchives)]; return;
    }
    const stem = this.fs.basename(this.mdxPath).replace(/\.mdx$/i, '');
    const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp('^' + escaped + '(?:\\.(\\d+))?\\.mdd$', 'i');
    const files = [];
    for (const folder of this.folders) {
      let paths;
      try { this._checkActive(); paths = await this.fs.list(folder); this._checkActive(); }
      catch (e) { this._failure(folder, e); continue; }
      for (const path of paths) {
        const match = this.fs.basename(path).match(pattern);
        if (match) files.push({ path, number: match[1] ? Number(match[1]) : -1 });
      }
    }
    files.sort((a, b) => a.number - b.number);
    this.archives = [...new Set([...files.map(item => item.path), ...this.extraArchives])];
  }

  async _archive(path) {
    this._checkActive();
    if (!this.archivePromises.has(path)) {
      this.archivePromises.set(path, (async () => {
        try {
          const source = await this.fs.source(path), archive = await MDDArchive.open(source);
          if (!this.closed) this.openArchives.set(path, { archive, size: source.size, mtime: source.mtime });
          return archive;
        }
        catch (e) { this._failure(path, e); return null; }
      })());
    }
    const pending = this.archivePromises.get(path);
    try {
      const archive = await pending; this._checkActive();
      if (!archive && this.archivePromises.get(path) === pending) this.archivePromises.delete(path);
      return archive;
    } catch (e) {
      if (this.archivePromises.get(path) === pending) this.archivePromises.delete(path);
      throw e;
    }
  }

  async _loose(folder, key, cancelled) {
    // Resolve one directory at a time, including case differences on systems
    // whose filesystem is case sensitive. Do not scan unrelated subfolders.
    let directory = folder;
    const segments = key.split('/');
    for (let i = 0; i < segments.length; i++) {
      this._checkActive(cancelled);
      if (!this.directoryMaps.has(directory)) {
        const pending = Promise.resolve().then(() => this.fs.list(directory)).then(paths => {
          this._checkActive(); return new Map(paths.map(path => [this.fs.basename(path).normalize('NFC').toLowerCase(), path]));
        });
        this.directoryMaps.set(directory, pending);
      }
      const pending = this.directoryMaps.get(directory);
      let names;
      try { names = await pending; }
      catch (e) {
        if (this.directoryMaps.get(directory) === pending) this.directoryMaps.delete(directory);
        this._failure(directory, e, cancelled); return null;
      }
      this._checkActive(cancelled);
      const path = names.get(segments[i].normalize('NFC').toLowerCase());
      if (!path) return null;
      let stat;
      try { stat = await this.fs.stat(path); }
      catch (e) { this._failure(path, e, cancelled); return null; }
      this._checkActive(cancelled);
      if (i === segments.length - 1) {
        if (stat.type !== 'regular' || stat.size > MAX_RESOURCE) return null;
        return { file: path, size: stat.size, mtime: stat.lastModified };
      }
      if (stat.type !== 'directory') return null;
      directory = path;
    }
    return null;
  }

  async read(key, options = {}) {
    const { cancelled } = options;
    this._checkActive(cancelled);
    const normalized = resourceKey(key);
    const failedBefore = this._errorCount, tried = new Set();
    if (this.locations.has(normalized)) {
      const location = this.locations.get(normalized);
      if (!location) return null;
      tried.add(location.file ? 'file:' + location.file : 'archive:' + location.archive);
      const resource = await this._readLocation(location, key, options);
      this._checkActive(cancelled);
      if (resource) return resource;
      if (this.locations.get(normalized) === location) this.locations.delete(normalized);
    }
    for (const folder of this.folders) {
      const location = await this._loose(folder, key, cancelled);
      this._checkActive(cancelled);
      if (!location || tried.has('file:' + location.file)) continue;
      tried.add('file:' + location.file);
      const resource = await this._readLocation(location, key, options);
      this._checkActive(cancelled);
      if (resource) { this._remember(normalized, location); return resource; }
    }
    const volumes = this.archives.filter(path => !tried.has('archive:' + path));
    const fallback = [];
    for (const path of volumes) {
      const location = { archive: path };
      const resource = volumes.length === 1 ? await this._readLocation(location, key, options) :
        await this._readLocation(location, key, options, 'candidates', fallback);
      this._checkActive(cancelled);
      if (resource) { this._remember(normalized, location); return resource; }
    }
    for (const location of fallback) {
      const resource = await this._readLocation(location, key, options, 'fallback');
      this._checkActive(cancelled);
      if (resource) { this._remember(normalized, location); return resource; }
    }
    this._checkActive(cancelled);
    // Transient I/O failures should be retried rather than cached as absence.
    if (failedBefore === this._errorCount) this._remember(normalized, null);
    return null;
  }

  async _readLocation(location, key, { cancelled, yieldControl }, phase, fallback) {
    const path = location.file || location.archive;
    try {
      this._checkActive(cancelled);
      const archive = location.file ? undefined : await this._archive(path);
      this._checkActive(cancelled);
      const staged = phase && archive instanceof MDDArchive;
      const bytes = location.file ? await this.fs.readFile(path) :
        await archive?.lookupBytes(key, {
          phase: staged ? phase : undefined,
          // Resource consumers must distinguish a cancelled read from a miss.
          cancelled: () => { this._checkActive(cancelled); return false; },
          yieldControl,
        });
      this._checkActive(cancelled);
      if (!bytes) {
        if (staged && fallback) fallback.push(location);
        return null;
      }
      if (bytes.byteLength > MAX_RESOURCE) throw new Error('资源文件超过读取大小限制。');
      return { key, bytes, mime: mimeType(key) };
    } catch (e) { this._failure(path, e, cancelled); return null; }
  }

  _remember(key, location) {
    this.locations.set(key, location);
    if (this.locations.size > 2048) this.locations.delete(this.locations.keys().next().value);
  }

  // Identify the exact file version behind a resource that was just read.
  // Without a modification time the version is unknown and must not be shared.
  versionKey(key, byteLength) {
    const normalized = resourceKey(key), location = this.locations.get(normalized);
    if (!location) return undefined;
    const { file, archive } = location;
    const { size, mtime } = file ? location : this.openArchives.get(archive) || {};
    if (!Number.isFinite(mtime) || !Number.isFinite(size) || (file && size !== byteLength)) return undefined;
    return JSON.stringify([file || archive, size, mtime, file ? '' : normalized]);
  }

  get memoryBytes() {
    let total = 0;
    for (const { archive } of this.openArchives.values()) total += archive.memoryBytes;
    return total;
  }

  clearCache() {
    for (const { archive } of this.openArchives.values()) archive.clearCache();
  }

  onClose(callback) {
    if (this.closed) callback();
    else this.closeCallbacks.add(callback);
    return () => this.closeCallbacks.delete(callback);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const callback of this.closeCallbacks) { try { callback(); } catch {} }
    this.closeCallbacks.clear();
    for (const pending of this.archivePromises.values()) pending.then(archive => archive?.clearCache()).catch(() => {});
    this.archivePromises.clear(); this.openArchives.clear(); this.locations.clear(); this.directoryMaps.clear();
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// MDX/MDD v1/v2 container reader. No dictionary HTML or JS is evaluated here.
import { Inflate } from "pako";
import lzo from "./vendor/lzo1x.ts";
import { ripemd128 } from "./vendor/ripemd128.ts";
import { createBlockFilter, blockMayContain } from './block-filter.js';

const MAX_HEADER = 16 * 1024 * 1024;
const MAX_BLOCK = 128 * 1024 * 1024;
const MAX_ENTRY = 16 * 1024 * 1024;
const MAX_ENTRIES = 10_000_000;
const MAX_CACHE_BYTES = 8 * 1024 * 1024;
const MAX_STYLE_RULES = 1024;
const MAX_STYLE_FRAGMENT = 4096;
const STRIPPED_HEADWORD_CHARACTERS = "()., '-&/\\@_$";
const SCAN_BATCH_SIZE = 16;
const SCAN_CANCELLED = Symbol("MDict scan cancelled");
const stripHeadword = word => word.replace(/[()., '\-&/\\@_$]/g, "");

function checkCancelled(cancelled) {
  if (cancelled?.()) throw SCAN_CANCELLED;
}

const yieldToEventLoop = () => new Promise(resolve => setTimeout(resolve, 0));

function blockScan({ cancelled, yieldControl = yieldToEventLoop }) {
  let blocks = 0;
  return () => {
    checkCancelled(cancelled);
    const position = blocks++;
    if (position && position % SCAN_BATCH_SIZE === 0) {
      return Promise.resolve(yieldControl()).then(() => checkCancelled(cancelled));
    }
  };
}

function ensure(ok, message) {
  if (!ok) throw new Error(`MDX: ${message}`);
}

class Cursor {
  constructor(bytes) {
    this.bytes = bytes;
    this.at = 0;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  take(n) {
    ensure(Number.isSafeInteger(n) && n >= 0 && this.at + n <= this.bytes.length, "词典结构不完整或长度无效");
    const bytes = this.bytes.subarray(this.at, this.at + n);
    this.at += n;
    return bytes;
  }
  num(width) {
    const at = this.at;
    this.take(width);
    let value;
    if (width === 1) value = this.view.getUint8(at);
    else if (width === 2) value = this.view.getUint16(at, false);
    else if (width === 4) value = this.view.getUint32(at, false);
    else if (width === 8) value = this.view.getUint32(at, false) * 4294967296 + this.view.getUint32(at + 4, false);
    else throw new Error("MDX: 无效的数字宽度");
    ensure(Number.isSafeInteger(value), "词典偏移超过 JavaScript 可安全读取范围");
    return value;
  }
  zeroTerminated(unit) {
    const start = this.at;
    for (; this.at + unit <= this.bytes.length; this.at += unit) {
      if (this.bytes[this.at] === 0 && (unit === 1 || this.bytes[this.at + 1] === 0)) {
        const result = this.bytes.subarray(start, this.at);
        this.at += unit;
        return result;
      }
    }
    throw new Error("MDX: 词条索引缺少结束符");
  }
}

function adler32(bytes) {
  let a = 1;
  let b = 0;
  for (let begin = 0; begin < bytes.length; begin += 5552) {
    const end = Math.min(begin + 5552, bytes.length);
    for (let i = begin; i < end; i++) { a += bytes[i]; b += a; }
    a %= 65521;
    b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function unpack(bytes, expected) {
  ensure(bytes.length >= 8, "压缩块长度不足");
  ensure(Number.isSafeInteger(expected) && expected >= 0 && expected <= MAX_BLOCK, "词典数据块过大");
  ensure(bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 0, "未知压缩格式");
  const checksum = new DataView(bytes.buffer, bytes.byteOffset + 4, 4).getUint32(0, false);
  let result;
  if (bytes[0] === 0) result = bytes.subarray(8);
  else if (bytes[0] === 2) {
    // Bound output while inflating, before a corrupt block can allocate arbitrarily.
    result = new Uint8Array(expected);
    let written = 0;
    const decoder = new Inflate({ chunkSize: 65536 });
    decoder.onData = chunk => {
      ensure(written + chunk.length <= expected, "压缩块展开超过声明长度");
      result.set(chunk, written);
      written += chunk.length;
    };
    decoder.push(bytes.subarray(8), true);
    ensure(!decoder.err && decoder.ended && written === expected, "zlib 数据块解压失败或长度不符");
  }
  else if (bytes[0] === 1) {
    result = lzo.decompress({ inputBuffer: bytes.subarray(8), maxOutputLength: expected });
    ensure(result instanceof Uint8Array, "LZO 数据块解压失败");
  } else throw new Error(`MDX: 不支持压缩类型 ${bytes[0]}`);
  ensure(result.length === expected, "解压后的数据长度与索引不一致");
  ensure(adler32(result) === checksum, "数据块校验失败，词典可能损坏");
  return result;
}

function xmlEntities(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (whole, code) => {
    if (code[0] === "#") {
      const cp = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return cp <= 0x10ffff && cp >= 0 && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : whole;
    }
    return { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" }[code.toLowerCase()];
  });
}

function attributes(header) {
  const result = Object.create(null);
  for (const m of header.matchAll(/([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) result[m[1]] = xmlEntities(m[2] ?? m[3]);
  return result;
}

function parseStyleSheet(value) {
  const rules = new Map();
  let cursor = 0;
  const readLine = () => {
    if (cursor > value.length) return undefined;
    const newline = value.indexOf("\n", cursor);
    const end = newline === -1 ? value.length : newline;
    const line = value.slice(cursor, end - (value[end - 1] === "\r" ? 1 : 0));
    cursor = end + 1;
    return line;
  };
  while (cursor < value.length && rules.size < MAX_STYLE_RULES) {
    const key = readLine()?.trim(), begin = readLine(), end = readLine();
    if (end === undefined) break;
    if (!key || key.includes("`") || begin.length > MAX_STYLE_FRAGMENT || end.length > MAX_STYLE_FRAGMENT) continue;
    rules.set(key, { begin, end });
  }
  return rules;
}

function expandStyleSheet(html, rules) {
  if (!rules?.size) return html;
  let marker = html.indexOf("`");
  if (marker === -1) return html;
  const parts = [];
  let cursor = 0, length = 0, closing = "";
  const append = part => {
    length += part.length;
    ensure(length <= MAX_ENTRY, "StyleSheet 展开后超过词条大小限制");
    if (part) parts.push(part);
  };
  while (marker !== -1) {
    const end = html.indexOf("`", marker + 1);
    if (end === -1) break;
    const rule = rules.get(html.slice(marker + 1, end));
    if (rule) {
      append(html.slice(cursor, marker));
      append(closing);
      append(rule.begin);
      closing = rule.end;
      cursor = end + 1;
    }
    marker = rule ? html.indexOf("`", end + 1) : end;
  }
  if (!cursor) return html;
  append(html.slice(cursor));
  append(closing);
  return parts.join("");
}

// MDX 2's Encrypted=2 obfuscates the key-info payload only. The block checksum
// remains readable and supplies the RIPEMD-128 seed; record contents are plain.
function decodeKeyInfo(bytes) {
  ensure(bytes.length >= 8, "关键词信息块长度不足");
  const seed = new Uint8Array(8);
  seed.set(bytes.subarray(4, 8)); seed[4] = 0x95; seed[5] = 0x36;
  const key = ripemd128(seed);
  const out = bytes.slice();
  let previous = 0x36;
  for (let i = 8; i < out.length; i++) {
    const original = bytes[i];
    out[i] = (((original >>> 4) | (original << 4)) & 255) ^ previous ^ ((i - 8) & 255) ^ key[(i - 8) % 16];
    previous = original;
  }
  return out;
}

class MDictContainer {
  static async open(source, options) {
    ensure(source && typeof source.read === "function" && Number.isSafeInteger(source.size) && source.size >= 24, "无法读取词典文件");
    const dict = new this(source, options);
    await dict._open();
    return dict;
  }

  constructor(source) {
    this.source = source;
    this.title = "本地 MDX 词典";
    this.count = 0;
    this.stats = {};
    this._keys = new Map();
    this._records = [];
    this._cache = new Map();
    this._pending = new Map();
    this._cacheBytes = 0;
    this._cacheEpoch = 0;
  }

  async _read(offset, length) {
    ensure(Number.isSafeInteger(offset) && Number.isSafeInteger(length) && offset >= 0 && length >= 0 && length <= MAX_BLOCK && offset + length <= this.source.size, "读取位置超出词典文件范围");
    const result = await this.source.read(offset, length);
    ensure(ArrayBuffer.isView(result) && result.BYTES_PER_ELEMENT === 1 && result.byteLength === length, "词典文件读取不完整");
    if (this.lookupStats) { this.lookupStats.sourceReads++; this.lookupStats.bytesRead += result.byteLength; }
    // IOUtils may return a Uint8Array from a different Firefox compartment.
    return new Uint8Array(result.buffer, result.byteOffset, result.byteLength);
  }

  _normalize(word) {
    let value = String(word).normalize("NFC").trim();
    if (!this._caseSensitive) value = value.toLowerCase();
    if (this._stripKey) value = stripHeadword(value);
    return value;
  }

  async _open() {
    const size = new Cursor(await this._read(0, 4)).num(4);
    ensure(size >= 2 && size <= MAX_HEADER && size % 2 === 0, "MDX 文件头无效");
    const headerBytes = await this._read(4, size);
    const checkBytes = await this._read(4 + size, 4);
    const headerChecksum = new DataView(checkBytes.buffer, checkBytes.byteOffset, 4).getUint32(0, true);
    ensure(adler32(headerBytes) === headerChecksum, "词典文件头校验失败");
    this.header = attributes(new TextDecoder("utf-16le").decode(headerBytes));
    if (!this._binary && this.header.StyleSheet) this._styleSheet = parseStyleSheet(this.header.StyleSheet);
    const version = Number.parseFloat(this.header.GeneratedByEngineVersion || this.header.RequiredEngineVersion);
    ensure(Number.isFinite(version) && version >= 1 && version < 3, "目前仅支持 MDX 1.x / 2.x 词典");
    const encryption = this.header.Encrypted || "0";
    const encryptionBits = encryption.toLowerCase() === "no" ? 0 : Number(encryption);
    ensure(encryptionBits === 0 || (encryptionBits === 2 && version >= 2), "暂不支持需要密码的 MDX 词典");
    // MDD key names are UTF-16LE even when its header advertises UTF-8.
    const encoding = (this._binary ? "UTF-16LE" : this.header.Encoding || "UTF-8").toUpperCase().replaceAll("_", "-");
    const decoderName = encoding === "UTF-16" ? "utf-16le" : ["GBK", "GB2312"].includes(encoding) ? "gb18030" : encoding;
    try { this._decoder = new TextDecoder(decoderName); } catch { throw new Error(`MDX: 不支持词典编码 ${encoding}`); }
    this._unit = decoderName.toLowerCase().startsWith("utf-16") ? 2 : 1;
    this._caseSensitive = this.header.KeyCaseSensitive === "Yes";
    this._stripKey = !this._binary && this.header.StripKey !== "No";
    this.title = (this.header.Title || "").replace(/<[^>]*>/g, "").trim() || "本地 MDX 词典";

    const modern = version >= 2;
    const width = modern ? 8 : 4;
    let at = 4 + size + 4;
    const keyHeaderBytes = await this._read(at, modern ? 40 : 16);
    const kh = new Cursor(keyHeaderBytes);
    const keyBlockCount = kh.num(width);
    this.count = kh.num(width);
    const keyInfoUnpackedSize = modern ? kh.num(width) : null;
    const keyInfoSize = kh.num(width);
    const keyBlocksSize = kh.num(width);
    ensure(keyBlockCount > 0 && keyBlockCount <= MAX_ENTRIES && this.count > 0 && this.count <= MAX_ENTRIES, "词典索引数量无效或过大");
    at += keyHeaderBytes.length;
    if (modern) {
      const checksum = new Cursor(await this._read(at, 4)).num(4);
      ensure(adler32(keyHeaderBytes) === checksum, "关键词文件头校验失败");
      at += 4;
    }
    const keyInfoRaw = await this._read(at, keyInfoSize);
    const ki = new Cursor(modern ? unpack(encryptionBits === 2 ? decodeKeyInfo(keyInfoRaw) : keyInfoRaw, keyInfoUnpackedSize) : keyInfoRaw);
    at += keyInfoSize;
    const keyBlocksAt = at;
    const keyBlocks = [];
    let keyPackedSum = 0;
    let keyEntrySum = 0;
    for (let i = 0; i < keyBlockCount; i++) {
      const entries = ki.num(width);
      const bounds = [];
      for (let j = 0; j < 2; j++) {
        const chars = ki.num(modern ? 2 : 1);
        bounds.push(this._decoder.decode(ki.take(chars * this._unit)));
        if (modern) ki.take(this._unit);
      }
      const packed = ki.num(width);
      const unpacked = ki.num(width);
      ensure(packed >= 8 && packed <= MAX_BLOCK && unpacked <= MAX_BLOCK, "关键词块长度无效");
      keyBlocks.push({ entries, packed, unpacked, at: keyBlocksAt + keyPackedSum, first: bounds[0], last: bounds[1] });
      keyPackedSum += packed;
      keyEntrySum += entries;
    }
    ensure(ki.at === ki.bytes.length && keyPackedSum === keyBlocksSize && keyEntrySum === this.count, "关键词索引总数或长度不一致");

    at = keyBlocksAt + keyBlocksSize;
    const rh = new Cursor(await this._read(at, width * 4));
    const recordBlockCount = rh.num(width);
    const recordEntries = rh.num(width);
    const recordInfoSize = rh.num(width);
    const recordPackedSize = rh.num(width);
    ensure(recordBlockCount > 0 && recordBlockCount <= MAX_ENTRIES && recordEntries === this.count && recordInfoSize === recordBlockCount * width * 2, "释义索引无效");
    at += width * 4;
    const ri = new Cursor(await this._read(at, recordInfoSize));
    at += recordInfoSize;
    let packedTotal = 0;
    let rawTotal = 0;
    for (let i = 0; i < recordBlockCount; i++) {
      const packed = ri.num(width);
      const unpacked = ri.num(width);
      ensure(packed >= 8 && packed <= MAX_BLOCK && unpacked > 0 && unpacked <= MAX_BLOCK, "释义块长度无效");
      this._records.push({ at: at + packedTotal, packed, unpacked, start: rawTotal, end: rawTotal + unpacked });
      packedTotal += packed;
      rawTotal += unpacked;
      ensure(Number.isSafeInteger(rawTotal), "释义数据超过安全读取范围");
    }
    ensure(packedTotal === recordPackedSize && at + packedTotal <= this.source.size, "释义数据总长度不一致");
    this._rawTotal = rawTotal;
    this._keyBlocks = keyBlocks;
    this._width = width;
    this.stats = { version, encoding, entries: this.count, keyBlocks: keyBlockCount, recordBlocks: recordBlockCount, fileSize: this.source.size };
    // Resource archives can contain hundreds of thousands of audio paths.
    // Retain only block metadata until a resource in that block is requested.
    if (this._binary) return;

    this._lazy = this.count > this._lazyThreshold;
    this.stats.lazy = this._lazy;
    if (this._lazy) {
      this._initKeyCache();
      this._headBounds = blockBounds(keyBlocks, value => this._normalize(value));
      if (this._stripKey) {
        this._rawBounds = blockBounds(keyBlocks, rawHeadword);
        if (this._rawBounds.monotonic && !this._caseSensitive) {
          // StripKey can reorder a raw-sorted block's interior even when its
          // normalized endpoints happen to line up with those of its neighbors.
          const strippedBounds = this._rawBounds.ranges.some(({ firstKey, lastKey }, index) => {
            const normalized = this._headBounds.ranges[index];
            return firstKey !== normalized.firstKey || lastKey !== normalized.lastKey;
          });
          if (strippedBounds || !this._headBounds.monotonic) this._rawBrowseBounds = this._rawBounds.ranges.map(rawBrowseRange);
        }
      }
      return;
    }
    const entries = [];
    let previous = -1;
    for (const block of keyBlocks) {
      const cur = new Cursor(unpack(await this._read(block.at, block.packed), block.unpacked));
      this.lookupStats.keyBlocksDecompressed++; this.lookupStats.keyBytesUnpacked += block.unpacked;
      for (let i = 0; i < block.entries; i++) {
        const offset = cur.num(width);
        const headword = this._decoder.decode(cur.zeroTerminated(this._unit));
        ensure(offset >= previous && offset < rawTotal, "释义偏移无效或未按顺序排列");
        previous = offset;
        const entry = { headword, start: offset, end: 0 };
        entries.push(entry);
        const key = this._normalize(headword);
        if (!this._keys.has(key)) this._keys.set(key, []);
        this._keys.get(key).push(entry);
      }
      ensure(cur.at === cur.bytes.length, "关键词块包含未识别数据");
    }
    let end = rawTotal;
    for (let i = entries.length - 1; i >= 0; i--) {
      if (i + 1 < entries.length && entries[i].start < entries[i + 1].start) end = entries[i + 1].start;
      entries[i].end = end;
    }
  }

  _initKeyCache() {
    this._keyCache = new Map();
    this._keyPending = new Map();
    this._keyCacheBytes = 0;
    this._lookupCache = new Map(); this._lookupCacheBytes = 0;
    this._filters = new Map(); this._filterBytes = 0;
  }

  async _readKeyBlock(index, epoch = this._cacheEpoch) {
    const active = epoch === this._cacheEpoch;
    if (active && this._keyCache.has(index)) {
      const cached = this._keyCache.get(index);
      this._keyCache.delete(index); this._keyCache.set(index, cached);
      return cached;
    }
    if (active && this._keyPending.has(index)) return this._keyPending.get(index);
    const pending = (async () => {
      const block = this._keyBlocks[index];
      const cur = new Cursor(unpack(await this._read(block.at, block.packed), block.unpacked));
      this.lookupStats.keyBlocksDecompressed++; this.lookupStats.keyBytesUnpacked += block.unpacked;
      const entries = [], indexByKey = this._binary ? undefined : new Map();
      let previous = -1;
      for (let i = 0; i < block.entries; i++) {
        const start = cur.num(this._width);
        const headword = this._decoder.decode(cur.zeroTerminated(this._unit));
        ensure(start >= previous && start < this._rawTotal, this._binary ? "MDD 资源偏移无效" : "释义偏移无效或未按顺序排列");
        previous = start;
        const key = this._binary ? resourceKey(headword) : this._normalize(headword);
        const entry = { headword, key, start, end: 0 };
        entries.push(entry);
        if (indexByKey) {
          if (!indexByKey.has(key)) indexByKey.set(key, []);
          indexByKey.get(key).push(entry);
        }
      }
      ensure(cur.at === cur.bytes.length, this._binary ? "MDD 资源索引含未识别数据" : "关键词块包含未识别数据");
      if (epoch === this._cacheEpoch && !this._filters.has(index)) {
        const filter = createBlockFilter(entries);
        this._filters.set(index, filter); this._filterBytes += filter.byteLength;
        while (this._filterBytes > 4 * 1024 * 1024) {
          const oldest = this._filters.keys().next().value;
          this._filterBytes -= this._filters.get(oldest).byteLength; this._filters.delete(oldest);
        }
      }
      const decoded = { entries, indexByKey };
      // Bound decoded strings, entry objects, and the per-block word index.
      const cost = block.unpacked * 4 + (indexByKey ? entries.length * 160 : 0);
      if (cost <= MAX_CACHE_BYTES && epoch === this._cacheEpoch) {
        this._keyCache.set(index, { ...decoded, cost }); this._keyCacheBytes += cost;
        while (this._keyCacheBytes > MAX_CACHE_BYTES) {
          const oldest = this._keyCache.keys().next().value;
          this._keyCacheBytes -= this._keyCache.get(oldest).cost;
          this._keyCache.delete(oldest);
        }
      }
      return decoded;
    })();
    if (active) this._keyPending.set(index, pending);
    try { return await pending; } finally { if (this._keyPending.get(index) === pending) this._keyPending.delete(index); }
  }

  _rememberLookup(key, entry) {
    const entries = Array.isArray(entry) ? entry : entry ? [entry] : [];
    const cost = key.length * 2 + entries.reduce((bytes, row) => bytes + row.headword.length * 2 + 128, 128);
    if (cost > 1024 * 1024) return;
    if (this._lookupCache.has(key)) this._lookupCacheBytes -= this._lookupCache.get(key).cost;
    this._lookupCache.delete(key); this._lookupCache.set(key, { entry, cost }); this._lookupCacheBytes += cost;
    while (this._lookupCache.size > 2048 || this._lookupCacheBytes > 1024 * 1024) {
      const oldest = this._lookupCache.keys().next().value;
      this._lookupCacheBytes -= this._lookupCache.get(oldest).cost; this._lookupCache.delete(oldest);
    }
  }
  async _recordBlock(index) {
    if (this._cache.has(index)) {
      const bytes = this._cache.get(index);
      this._cache.delete(index);
      this._cache.set(index, bytes);
      return bytes;
    }
    if (this._pending.has(index)) return this._pending.get(index);
    const epoch = this._cacheEpoch;
    const job = (async () => {
      const block = this._records[index];
      const bytes = unpack(await this._read(block.at, block.packed), block.unpacked);
      if (bytes.length > MAX_CACHE_BYTES || epoch !== this._cacheEpoch) return bytes;
      this._cache.set(index, bytes);
      this._cacheBytes += bytes.length;
      while (this._cacheBytes > MAX_CACHE_BYTES && this._cache.size > 1) {
        const oldest = this._cache.keys().next().value;
        this._cacheBytes -= this._cache.get(oldest).length;
        this._cache.delete(oldest);
      }
      return bytes;
    })();
    this._pending.set(index, job);
    try { return await job; } finally { if (this._pending.get(index) === job) this._pending.delete(index); }
  }

  async _entryBytes(entry, limit = MAX_ENTRY, options = {}) {
    const { cancelled } = options;
    checkCancelled(cancelled);
    const length = entry.end - entry.start;
    ensure(length >= 0 && length <= limit, "单个词条或资源超过读取大小限制");
    let lo = 0;
    let hi = this._records.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this._records[mid].end <= entry.start) lo = mid + 1;
      else hi = mid;
    }
    const result = new Uint8Array(length);
    let written = 0;
    const beforeBlock = blockScan(options);
    for (let i = lo; i < this._records.length && this._records[i].start < entry.end; i++) {
      const pause = beforeBlock();
      if (pause) await pause;
      const block = this._records[i];
      const bytes = await this._recordBlock(i);
      checkCancelled(cancelled);
      const slice = bytes.subarray(Math.max(0, entry.start - block.start), Math.min(bytes.length, entry.end - block.start));
      result.set(slice, written);
      written += slice.length;
    }
    ensure(written === length, "词条释义跨块读取不完整");
    return result;
  }

  async _entryHTML(entry, options) {
    return this._decoder.decode(await this._entryBytes(entry, MAX_ENTRY, options)).replace(/\0+$/, "");
  }

  async lookup(word, options = {}) {
    const started = Date.now();
    this.lookupStats.lookups++;
    try {
      const results = await this._lookup(String(word).trim(), new Set(), 0, options);
      return options.cancelled?.() ? [] : results;
    } catch (error) {
      if (error === SCAN_CANCELLED || options.cancelled?.()) return [];
      throw error;
    }
    finally { this.lookupStats.totalLookupMs += Math.max(0, Date.now() - started); }
  }
  browseWords(prefix = '', offset = 0, limit = 30) {
    if (this._binary || this._lazy) return { words: [], more: false };
    if (!this._sortedKeys) this._sortedKeys = [...this._keys.keys()].sort();
    const keys = this._sortedKeys, normalized = this._normalize(String(prefix).slice(0, 256));
    let lo = 0, hi = keys.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (keys[mid] < normalized) lo = mid + 1; else hi = mid; }
    const words = [], size = Math.min(8000, Math.max(1, Math.floor(Number(limit)) || 30)); let at = lo + Math.max(0, Math.floor(Number(offset)) || 0);
    for (; at < keys.length && keys[at].startsWith(normalized) && words.length < size; at++) words.push(this._keys.get(keys[at])[0].headword);
    return { words, more: at < keys.length && keys[at].startsWith(normalized) };
  }

  async _lookup(word, visited, depth, options = {}) {
    const { cancelled } = options;
    checkCancelled(cancelled);
    if (!word) return [];
    const key = this._normalize(word);
    ensure(depth < 20, "词典内部跳转形成循环或跳转过多");
    let entries = this._lazy ? await this._lazyEntries(word, key, options) : this._keys.get(key) || [];
    checkCancelled(cancelled);
    // Prefer the word as written: "be" should not also show "Be" or "be-".
    // Duplicate exact headwords remain available because MDX uses them for senses.
    const exact = entries.filter(entry => entry.headword.normalize("NFC") === word.normalize("NFC"));
    if (exact.length) entries = exact;
    else {
      const folded = entries.filter(entry => entry.headword.normalize("NFC").toLowerCase() === word.normalize("NFC").toLowerCase());
      if (folded.length) entries = folded;
    }
    const results = [];
    const seenOffsets = new Set();
    for (const entry of entries) {
      checkCancelled(cancelled);
      if (seenOffsets.has(entry.start)) continue;
      seenOffsets.add(entry.start);
      // Normalization merges valid spellings such as Apple/apple or be-/be.
      // A cycle revisits a record, not a normalized search key. Keep ancestry
      // local to this branch so different aliases may share a terminal entry.
      ensure(!visited.has(entry.start), "词典内部跳转形成循环或跳转过多");
      const nextVisited = new Set(visited); nextVisited.add(entry.start);
      const html = await this._entryHTML(entry, options);
      checkCancelled(cancelled);
      const link = html.trim().match(/^@@@LINK=([^\r\n\0]+)\s*$/);
      if (link) results.push(...await this._lookup(link[1].trim(), nextVisited, depth + 1, options));
      else results.push({ headword: entry.headword, html: expandStyleSheet(html, this._styleSheet) });
    }
    const unique = new Map();
    for (const result of results) unique.set(`${result.headword}\0${result.html}`, result);
    return [...unique.values()];
  }

  // Decoded blocks have exact sizes; block metadata is a rounded estimate.
  get memoryBytes() {
    return this._cacheBytes + (this._keyCacheBytes || 0) + (this._lookupCacheBytes || 0) + (this._filterBytes || 0)
      + (this._keyBlocks?.length || 0) * 256 + this._records.length * 64;
  }

  clearCache() {
    this._cacheEpoch++; this._pending.clear();
    this._cache.clear();
    this._cacheBytes = 0;
    this._sortedKeys = undefined;
    this._keyCache?.clear(); this._keyPending?.clear(); this._keyCacheBytes = 0;
    this._lookupCache?.clear(); this._lookupCacheBytes = 0;
    this._filters?.clear(); this._filterBytes = 0;
  }
}

export class MDXDictionary extends MDictContainer {
  constructor(source, { lazyThreshold = 50_000 } = {}) {
    super(source);
    this._lazyThreshold = lazyThreshold;
    this._browseCursors = new WeakMap();
    this.lookupStats = { lookups: 0, cacheHits: 0, blocksInspected: 0, keyBlocksDecompressed: 0, keyBytesUnpacked: 0, sourceReads: 0, bytesRead: 0, totalLookupMs: 0 };
  }

  exactHeadword(word) {
    const key = /^[a-z]+$/.test(word) ? word : this._normalize(word);
    return this._keys.get(key)?.[0]?.headword;
  }

  _headwordBlocks(word, key) {
    const blocks = matchingBlocks(this._headBounds, key);
    if (!this._rawBounds) return blocks;
    const raw = matchingBlocks(this._rawBounds, rawHeadword(word));
    return [...new Set([...blocks, ...raw])].sort((a, b) => a - b);
  }

  async _lazyEntries(word, key, options = {}) {
    const { cancelled } = options;
    checkCancelled(cancelled);
    const epoch = this._cacheEpoch;
    const raw = rawHeadword(word);
    // In a raw-sorted dictionary a folded hit can leave other spellings of
    // the same StripKey value unvisited. Cache these searches separately.
    const rawSorted = this._rawBounds?.monotonic && !this._headBounds.monotonic;
    const cacheKey = rawSorted ? key + "\0" + raw : key;
    const cached = this._lookupCache.get(cacheKey);
    if (cached) {
      this._lookupCache.delete(cacheKey); this._lookupCache.set(cacheKey, cached);
      this.lookupStats.cacheHits++;
      return cached.entry || [];
    }
    const candidates = this._headwordBlocks(word, key), found = [], ends = new Map();
    const beforeBlock = blockScan(options);
    const inspect = async indices => {
      for (const index of indices) {
        const pause = beforeBlock();
        if (pause) await pause;
        if (this._filters.has(index) && !blockMayContain(this._filters.get(index), key)) continue;
        this.lookupStats.blocksInspected++;
        // The block read and its cache are shared with other queries.
        const block = await this._readKeyBlock(index, epoch);
        checkCancelled(cancelled);
        for (const entry of block.indexByKey.get(key) || []) {
          if (!ends.has(entry.start)) ends.set(entry.start, await this._recordEnd(index, entry.start, block.entries, epoch, options));
          found.push({ index, entry: { ...entry, end: ends.get(entry.start) } });
        }
      }
    };
    await inspect(candidates);
    checkCancelled(cancelled);
    // Nonstandard ordering can scatter equal normalized headwords.
    const foldedHit = rawSorted && found.some(({ entry }) => rawHeadword(entry.headword) === raw);
    if (!found.length || (!this._headBounds.monotonic && !foldedHit)) {
      await inspect(remainingBlocks(this._keyBlocks.length, candidates));
      checkCancelled(cancelled);
      found.sort((a, b) => a.index - b.index);
    }
    const locations = found.map(item => item.entry);
    if (epoch === this._cacheEpoch) this._rememberLookup(cacheKey, locations.length ? locations : null);
    return locations;
  }

  async _recordEnd(index, start, entries, epoch, options = {}) {
    const { cancelled } = options;
    checkCancelled(cancelled);
    let end = nextRecordOffset(entries, start);
    const beforeBlock = blockScan(options);
    for (let next = index + 1; end === undefined && next < this._keyBlocks.length; next++) {
      const pause = beforeBlock();
      if (pause) await pause;
      const block = await this._readKeyBlock(next, epoch);
      checkCancelled(cancelled);
      ensure(!block.entries.length || block.entries[0].start >= start, "释义偏移无效或未按顺序排列");
      end = nextRecordOffset(block.entries, start);
    }
    return end ?? this._rawTotal;
  }

  clearCache() {
    super.clearCache();
    this._browseCursors = new WeakMap();
  }

  _browsePage(words, progress, budgetReached = false) {
    const nextCursor = progress ? Object.freeze({}) : null;
    if (nextCursor) this._browseCursors.set(nextCursor, progress);
    return { words, more: !!nextCursor, nextCursor, exhausted: !nextCursor, budgetReached };
  }

  // Pass nextCursor unchanged to continue after the last emitted word or
  // budget pause. Offset starts a fresh scan when the cursor is absent or stale.
  async browseWordsAsync(prefix = '', offset = 0, limit = 30, { cursor, maxBlocks = 64, cancelled, yieldControl } = {}) {
    const key = this._normalize(String(prefix).slice(0, 256));
    const previous = this._browseCursors.get(cursor);
    const skip = Math.max(0, Math.floor(Number(offset)) || 0);
    const size = Math.min(8000, Math.max(1, Math.floor(Number(limit)) || 30));
    const budget = Math.max(0, Math.floor(Number(maxBlocks)) || 0);
    const epoch = this._cacheEpoch;
    const stopped = () => epoch !== this._cacheEpoch || cancelled?.();
    try {
      checkCancelled(stopped);
      const progress = previous?.key === key ? { ...previous } : { key, skip };
      if (!this._lazy) {
        const { words, more } = this.browseWords(prefix, progress.skip, size);
        return this._browsePage(words, more ? { key, skip: progress.skip + words.length } : null);
      }
      const options = { cancelled: stopped, yieldControl };
      const page = this._headBounds.monotonic || this._rawBrowseBounds ?
        await this._browseBoundedPage(progress, size, budget, epoch, options) :
        await this._browseUnorderedPage(progress, size, budget, epoch, options);
      checkCancelled(stopped);
      return page;
    } catch (error) {
      if (error !== SCAN_CANCELLED && !stopped()) throw error;
      return { words: [], more: false, nextCursor: null, exhausted: false, budgetReached: false };
    }
  }

  async _browseUnorderedPage(progress, size, budget, epoch, options) {
    const { key } = progress;
    if (!progress.ordered) {
      let blockAt = progress.blockAt ?? 0;
      const end = Math.min(blockAt + budget, this._keyBlocks.length);
      const batch = new Map(), beforeBlock = blockScan(options);
      for (; blockAt < end; blockAt++) {
        const pause = beforeBlock();
        if (pause) await pause;
        const { entries } = await this._readKeyBlock(blockAt, epoch);
        checkCancelled(options.cancelled);
        for (const entry of entries) {
          if (entry.key.startsWith(key) && !batch.has(entry.key)) batch.set(entry.key, entry.headword);
        }
      }
      if (batch.size) progress.batches = { batch, previous: progress.batches };
      // With no trustworthy bounds, later blocks can sort before an entire
      // decoded batch. Keep the batches until their global order is known.
      if (blockAt < this._keyBlocks.length) {
        progress.blockAt = blockAt;
        return this._browsePage([], progress, true);
      }
      const matches = new Map();
      for (let cursor = progress.batches; cursor; cursor = cursor.previous) {
        for (const [word, headword] of cursor.batch) matches.set(word, headword);
      }
      progress.ordered = [...matches.keys()].sort().map(word => matches.get(word));
      progress.batches = undefined;
    }
    const words = progress.ordered.slice(progress.skip, progress.skip + size);
    progress.skip += words.length;
    return this._browsePage(words, progress.skip < progress.ordered.length ? progress : null);
  }

  async _browseBoundedPage(progress, size, budget, epoch, options) {
    const { key } = progress;
    const { ranges } = this._headBounds;
    const monotonic = !this._rawBrowseBounds;
    const upper = prefixEnd(key);
    if (progress.blockAt === undefined) {
      progress.blockAt = monotonic ? firstMatchingBlock(ranges, key) : 0;
      progress.buffer = [];
      progress.wordAt = 0;
      if (this._rawBrowseBounds) {
        // Raw-sorted blocks can interleave after StripKey normalization.
        // Their raw common prefixes still bound which normalized keys can fit.
        progress.plan = this._rawBrowseBounds.flatMap(({ prefix, floor }, index) =>
          (upper === undefined || floor < upper) && (key.startsWith(prefix) || prefix.startsWith(key)) ? [{ index, floor }] : []);
        progress.plan.sort((a, b) => a.floor < b.floor ? -1 : a.floor > b.floor ? 1 : a.index - b.index);
      }
    }

    const beforeBlock = blockScan(options), words = [];
    let matches, leastKey;
    const sortMatches = () => {
      progress.buffer = [...matches].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      progress.wordAt = 0;
      matches = undefined;
    };
    for (let inspected = 0; ; inspected++) {
      const next = progress.plan?.[progress.blockAt];
      const index = progress.plan ? next?.index : progress.blockAt;
      const range = monotonic ? ranges[index] : undefined;
      const unread = index !== undefined && index < ranges.length && (!range || upper === undefined || range.firstKey < upper);
      // A raw-sorted block at the same floor can still contain an earlier spelling.
      const floor = unread ? range?.firstKey ?? next.floor : undefined;
      const stable = word => floor === undefined || word < floor || (monotonic && word === floor);
      if (matches && stable(leastKey)) sortMatches();
      while (progress.wordAt < progress.buffer.length && stable(progress.buffer[progress.wordAt][0])) {
        if (!progress.skip && words.length === size) return this._browsePage(words, progress);
        const [word, { headword }] = progress.buffer[progress.wordAt++];
        progress.after = word;
        if (progress.skip) progress.skip--;
        else words.push(headword);
      }
      if (!unread) return this._browsePage(words, null);
      if (range && words.length === size && (
        (range.firstKey > progress.after && range.firstKey.startsWith(key)) ||
        (range.lastKey > progress.after && range.lastKey.startsWith(key))
      )) {
        if (matches) sortMatches();
        return this._browsePage(words, progress);
      }
      if (inspected >= budget) {
        if (matches) sortMatches();
        return this._browsePage(words, progress, true);
      }

      const pause = beforeBlock();
      if (pause) await pause;
      const { entries } = await this._readKeyBlock(index, epoch);
      checkCancelled(options.cancelled);
      for (const entry of entries) {
        if (!entry.key.startsWith(key) || (progress.after !== undefined && entry.key <= progress.after)) continue;
        if (!matches) {
          matches = new Map(progress.buffer.slice(progress.wordAt));
          leastKey = progress.buffer[progress.wordAt]?.[0];
          progress.buffer = [];
          progress.wordAt = 0;
        }
        const previous = matches.get(entry.key);
        if (!previous || index < previous.index) matches.set(entry.key, { index, headword: entry.headword });
        if (leastKey === undefined || entry.key < leastKey) leastKey = entry.key;
      }
      progress.blockAt++;
    }
  }
}

// Slash, root-marker and case differences are common between HTML and MDD.
// Keep punctuation and directories; dictionary headword normalization must not
// be applied to a resource name.
export function resourceKey(path) {
  return String(path).normalize('NFC').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

const rawHeadword = word => word.normalize("NFC").trim().toLowerCase();

function rawBrowseRange({ firstKey, lastKey }) {
  let at = 0;
  while (at < firstKey.length && firstKey[at] === lastKey[at]) at++;
  const first = firstKey[at], last = lastKey[at];
  const couldStrip = [...STRIPPED_HEADWORD_CHARACTERS].some(char => char >= first && char <= last);
  return {
    prefix: stripHeadword(firstKey.slice(0, at)),
    floor: stripHeadword(firstKey.slice(0, first && !couldStrip ? at + 1 : at)),
  };
}

function prefixEnd(prefix) {
  for (let i = prefix.length - 1; i >= 0; i--) {
    const last = prefix.charCodeAt(i);
    if (last < 0xffff) return prefix.slice(0, i) + String.fromCharCode(last + 1);
  }
}

function blockBounds(blocks, normalize) {
  const ranges = blocks.map(({ first, last }) => ({ firstKey: normalize(first), lastKey: normalize(last) }));
  return { ranges, monotonic: ranges.every(({ firstKey, lastKey }, i) =>
    firstKey <= lastKey && (!i || ranges[i - 1].lastKey <= firstKey)) };
}

function firstMatchingBlock(ranges, key) {
  let lo = 0, hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ranges[mid].lastKey < key) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function matchingBlocks({ ranges, monotonic }, key) {
  const matches = [];
  if (!monotonic) {
    for (let i = 0; i < ranges.length; i++) {
      const { firstKey, lastKey } = ranges[i];
      if (firstKey <= key && key <= lastKey) matches.push(i);
    }
    return matches;
  }
  for (let i = firstMatchingBlock(ranges, key); i < ranges.length && ranges[i].firstKey <= key; i++) matches.push(i);
  return matches;
}

function* remainingBlocks(count, candidates) {
  const excluded = new Set(candidates);
  for (let i = 0; i < count; i++) if (!excluded.has(i)) yield i;
}

function nextRecordOffset(entries, start) {
  let lo = 0, hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (entries[mid].start <= start) lo = mid + 1;
    else hi = mid;
  }
  return entries[lo]?.start;
}

export class MDDArchive extends MDictContainer {
  constructor(source) {
    super(source);
    this._binary = true;
    this._initKeyCache();
    this.lookupStats = { lookups: 0, cacheHits: 0, blocksInspected: 0, keyBlocksDecompressed: 0, keyBytesUnpacked: 0, sourceReads: 0, bytesRead: 0, totalLookupMs: 0 };
  }

  async _resourceKeys(index, epoch) {
    return (await this._readKeyBlock(index, epoch)).entries;
  }

  _prepareBlockBounds() {
    if (this._boundsSource === this._keyBlocks) return;
    this._blockBounds = blockBounds(this._keyBlocks, resourceKey);
    this._boundsSource = this._keyBlocks;
    this._blocksMonotonic = this._blockBounds.monotonic;
  }

  async lookupBytes(path, { phase = 'all', cancelled, yieldControl } = {}) {
    const key = resourceKey(path);
    const started = Date.now(), epoch = this._cacheEpoch;
    if (phase !== 'fallback') this.lookupStats.lookups++;
    try {
      const bytes = await this._lookupBytesKey(key, epoch, phase, { cancelled, yieldControl });
      return cancelled?.() ? null : bytes;
    } catch (error) {
      if (error === SCAN_CANCELLED || cancelled?.()) return null;
      throw error;
    }
    finally { this.lookupStats.totalLookupMs += Math.max(0, Date.now() - started); }
  }

  async _lookupBytesKey(key, epoch, phase = 'all', options = {}) {
    const { cancelled } = options;
    checkCancelled(cancelled);
    if (this._lookupCache.has(key)) {
      const cached = this._lookupCache.get(key);
      this._lookupCache.delete(key); this._lookupCache.set(key, cached);
      this.lookupStats.cacheHits++;
      return cached.entry ? this._entryBytes(cached.entry, 64 * 1024 * 1024, options) : null;
    }
    // Bounds prioritize likely blocks. A second pass also supports archives
    // whose producer uses a different collation from JavaScript string order.
    this._prepareBlockBounds();
    const candidates = matchingBlocks(this._blockBounds, key);
    const count = this._keyBlocks.length;
    function* indices() {
      if (phase !== 'fallback') yield* candidates;
      if (phase !== 'candidates') yield* remainingBlocks(count, candidates);
    }
    const beforeBlock = blockScan(options);
    for (const index of indices()) {
      const pause = beforeBlock();
      if (pause) await pause;
      if (this._filters.has(index) && !blockMayContain(this._filters.get(index), key)) {
        this.lookupStats.filterSkips = (this.lookupStats.filterSkips || 0) + 1; continue;
      }
      this.lookupStats.blocksInspected++;
      const entries = await this._resourceKeys(index, epoch);
      checkCancelled(cancelled);
      const entry = entries.find(item => item.key === key);
      if (!entry) continue;
      let end = nextRecordOffset(entries, entry.start);
      for (let next = index + 1; end == null && next < this._keyBlocks.length; next++) {
        const probePause = beforeBlock();
        if (probePause) await probePause;
        const nextEntries = await this._resourceKeys(next, epoch);
        checkCancelled(cancelled);
        end = nextRecordOffset(nextEntries, entry.start);
      }
      const location = { ...entry, end: end ?? this._rawTotal };
      const bytes = await this._entryBytes(location, 64 * 1024 * 1024, options);
      checkCancelled(cancelled);
      if (epoch === this._cacheEpoch) this._rememberLookup(key, location);
      return bytes;
    }
    checkCancelled(cancelled);
    // A staged miss needs evidence that the blocks omitted from this pass
    // also cannot contain the key.
    const complete = phase === 'candidates' ? candidates.length === count : phase !== 'fallback' ||
      candidates.every(index => this._filters.has(index) && !blockMayContain(this._filters.get(index), key));
    if (epoch === this._cacheEpoch && complete) this._rememberLookup(key, null);
    return null;
  }
}

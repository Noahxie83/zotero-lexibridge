/* SPDX-License-Identifier: GPL-3.0-or-later */
import { fileSource, gzipSource, MAX_TEXT_FILE, check } from './compressed-source.js';
import { IndexedDictionary } from './indexed-dictionary.js';
import { escapeHTML } from './vocabulary.js';
import { cooperativeTicker } from './cooperative.js';
export function dslHeadwords(heading) {
  const escapes = [], protectedText = heading.replace(/\\(.)/g, (_, char) => { escapes.push(char); return '\uE000' + (escapes.length - 1) + '\uE001'; }).replace(/\{[^{}]*\}/g, '');
  let variants = [protectedText];
  for (let count = 0; count < 5 && variants.some(word => /\([^()]*\)/.test(word)); count++) {
    variants = variants.flatMap(word => { const match = word.match(/\(([^()]*)\)/); return match ? [word.replace(match[0], match[1]), word.replace(match[0], '')] : [word]; }).slice(0, 32);
  }
  return [...new Set(variants.map(word => word.replace(/\uE000(\d+)\uE001/g, (_, at) => escapes[at]).trim()).filter(Boolean))];
}
function expandTilde(text, heading) {
  return text.replace(/\\[\s\S]|\^?~/g, value => value.startsWith('\\') ? value : value === '^~' ? (heading[0]?.toUpperCase() === heading[0] ? heading[0]?.toLowerCase() : heading[0]?.toUpperCase()) + heading.slice(1) : heading);
}
export function dslMeaning(body, heading, warnings = new Set()) {
  const escaped = [];
  // Protect escaped characters before recognizing resource/link tags. Also
  // protect literal placeholder characters so source text cannot mimic a token.
  const protect = value => { escaped.push(value); return '\uE004' + (escaped.length - 1) + '\uE005'; };
  const insertions = [];
  const insert = html => { insertions.push(html); return '\uE002' + (insertions.length - 1) + '\uE003'; };
  const restore = text => text.replace(/\uE004(\d+)\uE005/g, (_, index) => escaped[Number(index)]);
  const unescape = text => restore(expandTilde(text, heading)).trim();
  let text = body.replace(/\\([\s\S])|([\uE002-\uE005])/g, (_, char, literal) => protect(char ?? literal))
    .replace(/^[ \t]+/gm, '').replace(/^@\s*(.*)$/gm, (_, value) => value ? '[b]' + value + '[/b]' : '');
  text = text.replace(/\[s\]([\s\S]*?)\[\/s\]/gi, (_, value) => {
    const file = unescape(value);
    if (/\.(?:png|jpe?g|gif|webp|bmp|svg)$/i.test(file)) return insert('<img src="' + escapeHTML(file) + '" alt="' + escapeHTML(file) + '">');
    if (/\.(?:wav|mp3|ogg|oga|spx|flac|m4a|aac)$/i.test(file)) return insert('<a href="sound://' + escapeHTML(file) + '" class="lexibridge-audio">播放发音</a>');
    warnings.add('DSL 资源暂不显示：' + file); return insert('<span>' + escapeHTML(file) + '</span>');
  });
  text = text.replace(/\[ref([^\]]*)\]([\s\S]*?)\[\/ref\]|<<([^<>\n]+)>>/gi, (_, attributes, value, shorthand) => {
    const target = unescape((value || shorthand || '').replace(/\[[^\]]*\]/g, ''));
    if (attributes && /\bdict\s*=/i.test(attributes)) { warnings.add('DSL 跨词典引用仅显示文字：' + target); return insert(escapeHTML(target)); }
    return insert('<a href="entry://' + encodeURIComponent(target) + '">' + escapeHTML(target) + '</a>');
  });
  const html = [], stack = [], tags = { b: 'b', i: 'i', u: 'u', sub: 'sub', sup: 'sup', trn: 'span', ex: 'i', com: 'span', t: 'span', p: 'span', lang: 'span', '*': 'span' };
  const tokens = /\uE002(\d+)\uE003|\uE004(\d+)\uE005|\[([^\]\n]{1,512})\]|\^?~/g; let at = 0, match;
  const appendText = value => html.push(escapeHTML(value).replace(/\n/g, '<br>'));
  while ((match = tokens.exec(text))) {
    appendText(text.slice(at, match.index)); at = tokens.lastIndex;
    if (match[1] != null) { html.push(insertions[Number(match[1])] || ''); continue; }
    if (match[2] != null) { appendText(escaped[Number(match[2])]); continue; }
    if (match[3] == null) { appendText(expandTilde(match[0], heading)); continue; }
    const token = match[3].trim(), closing = token.startsWith('/'), name = token.replace(/^\//, '').split(/\s/)[0].toLowerCase().replace(/^m\d$/, 'm');
    if (closing) {
      const index = stack.map(frame => frame.name).lastIndexOf(name);
      if (index >= 0) while (stack.length > index) html.push('</' + stack.pop().tag + '>');
      continue;
    }
    let tag = tags[name], attributes = '';
    if (name === 'm') { tag = 'div'; const depth = token.match(/^m(\d)/i)?.[1] || 0; attributes = ' style="margin-left:' + Number(depth) * 10 + 'px"'; }
    if (name === 'c') { tag = 'span'; const color = token.slice(1).trim(); if (/^(?:[a-z]{1,20}|#[\da-f]{3,8})$/i.test(color)) attributes = ' style="color:' + color + '"'; }
    if (tag) { check(stack.length < 100, 'DSL 标记嵌套过深。'); html.push('<' + tag + attributes + '>'); stack.push({ name, tag }); }
    else if (!['!trs', 'url'].includes(name)) warnings.add('DSL 标记按文字内容显示：' + name);
  }
  appendText(text.slice(at)); while (stack.length) html.push('</' + stack.pop().tag + '>'); return html.join('');
}
const MAX_DEFINITION = 4 * 1024 * 1024;
const SCAN_BYTES = 256 * 1024;
const cleanDefinition = text => text.replace(/(?<!\\)\{\{[\s\S]*?\}\}/g, '').replace(/\r\n?/g, '\n');

function dslEncoding(bytes) {
  if (bytes[0] === 255 && bytes[1] === 254) return { encoding: 'UTF-16LE', bom: 2 };
  if (bytes[0] === 254 && bytes[1] === 255) return { encoding: 'UTF-16BE', bom: 2 };
  if (bytes[0] === 35 && bytes[1] === 0) return { encoding: 'UTF-16LE', bom: 0 };
  const page = new TextDecoder().decode(bytes).match(/^#SOURCE_CODE_PAGE\s+"([^"]+)"/m)?.[1];
  const encoding = { Cyrillic: 'windows-1251', Latin: 'windows-1252', EasternEuropean: 'windows-1250' }[page] || 'utf-8';
  check(!page || ['Cyrillic', 'Latin', 'EasternEuropean', 'UTF-8', 'Unicode'].includes(page), '不支持此 DSL 代码页：' + page);
  return { encoding, bom: bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191 ? 3 : 0 };
}

function characterBytes(character, encoding) {
  if (encoding.startsWith('UTF-16')) return character.length * 2;
  if (encoding !== 'utf-8') return 1;
  const code = character.codePointAt(0);
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

// Decode in bounded chunks, carrying one character so delimiters and CRLF
// can cross reads. Line positions refer to the uncompressed source bytes.
async function* dslLines(source, format, guard, literalFrom) {
  const decoder = new TextDecoder(format.encoding, { fatal: true, ignoreBOM: true });
  let byte = format.bom, lineByte = byte, textPosition = 0;
  let pending = '', previous = '', commentAt, crEnd, line = '';
  const finishLine = (end, separator = 1) => {
    const result = { line, byteStart: lineByte, byteEnd: end, position: textPosition };
    textPosition += line.length + separator;
    result.nextPosition = textPosition;
    lineByte = end; line = '';
    return result;
  };
  function emit(character, end) {
    let row;
    if (crEnd !== undefined) {
      row = finishLine(character === '\n' ? end : crEnd);
      crEnd = undefined;
      if (character === '\n') return row;
    }
    if (character === '\r') crEnd = end;
    else if (character === '\n') return finishLine(end);
    else {
      line += character;
      check(line.length <= MAX_DEFINITION, 'DSL 词条过大或词目过多。');
    }
    return row;
  }
  function* consume(text) {
    for (const character of text) {
      const start = byte;
      byte += characterBytes(character, format.encoding);
      if (pending === '}' && character === '}' && commentAt !== undefined) {
        commentAt = undefined;
        pending = ''; previous = character;
        continue;
      }
      if (pending === '{' && character === '{' && previous !== '\\' && commentAt === undefined &&
          start - characterBytes(pending, format.encoding) < literalFrom) {
        commentAt = start - characterBytes(pending, format.encoding);
        pending = ''; previous = character;
        continue;
      }
      if (pending && commentAt === undefined) {
        const row = emit(pending, start);
        if (row) yield row;
      }
      if (pending) previous = pending;
      pending = character;
    }
  }
  for (let offset = format.bom; offset < source.size; offset += SCAN_BYTES) {
    const bytes = await source.read(offset, Math.min(SCAN_BYTES, source.size - offset));
    guard();
    yield* consume(decoder.decode(bytes, { stream: true }));
  }
  yield* consume(decoder.decode());
  if (commentAt !== undefined) { yield { commentAt }; return; }
  if (pending) {
    const row = emit(pending, byte);
    if (row) yield row;
  }
  if (crEnd !== undefined) yield finishLine(crEnd);
  if (line) yield finishLine(byte, 0);
}

async function indexDSL(source, format, guard, tick, literalFrom = Infinity) {
  const dictionary = new DSLDictionary();
  let heads = [], start, sub, textEnd = 0, includes = false, indexError;
  const add = (names, begin, end, base) => {
    if (!names.length || !begin) return;
    check(end.position - begin.position <= MAX_DEFINITION && end.byteStart - begin.byteStart <= MAX_TEXT_FILE &&
      dictionary.count < 2000000, 'DSL 词条过大或词目过多。');
    for (const heading of names) {
      const variants = dslHeadwords(expandTilde(heading, base || heading));
      for (const headword of variants) dictionary.addKey(headword, {
        headword, byteStart: begin.byteStart, byteEnd: end.byteStart, base: base || variants[0],
      });
    }
    dictionary.count++;
  };
  const finishSub = end => {
    if (sub) add([sub.headword], sub.start, end, dslHeadwords(heads[0] || '')[0]);
    sub = undefined;
  };
  const finish = end => {
    check(!heads.length || start, 'DSL 词目缺少释义。');
    finishSub(end); add(heads, start, end); heads = []; start = undefined;
  };
  for await (const row of dslLines(source, format, guard, literalFrom)) {
    if (row.commentAt !== undefined) {
      // The previous parser treated an unclosed opener as literal text.
      return indexDSL(source, format, guard, tick, row.commentAt);
    }
    const pause = tick(); if (pause) await pause;
    const { line } = row;
    textEnd = row.nextPosition;
    if (!line.trim()) continue;
    if (/^#INCLUDE\b/.test(line)) includes = true;
    if (!dictionary.bookname) dictionary.bookname = line.match(/^#NAME\s+"([^"]+)"/)?.[1];
    if (indexError) continue;
    try {
      if (line.startsWith('#')) check(!heads.length && !start, 'DSL 文件头不能位于词条中。');
      else if (/^[ \t]/.test(line)) {
        check(heads.length, 'DSL 释义缺少词目。');
        start ||= row;
        const marker = line.trimStart();
        if (marker.startsWith('@')) {
          finishSub(row);
          if (marker.slice(1).trim()) sub = { headword: marker.slice(1).trim(),
            start: { byteStart: row.byteEnd, position: row.nextPosition } };
        }
      } else {
        if (start) finish(row);
        heads.push(line.trim());
      }
    } catch (error) { indexError = error; }
  }
  check(dictionary.bookname, 'DSL 缺少 #NAME 词典名称。');
  check(!includes, 'DSL #INCLUDE 暂不支持，请先合并源文件。');
  if (indexError) throw indexError;
  finish({ byteStart: source.size, position: textEnd });
  check(dictionary.count > 0, 'DSL 未找到有效词条。');
  return dictionary;
}

export class DSLDictionary extends IndexedDictionary {
  static async open(fs, path, guard = () => {}, options = {}) {
    let source = await fileSource(fs, path, guard);
    if (/\.(?:dz|gz)$/i.test(path)) source = await gzipSource(source);
    const format = dslEncoding(await source.read(0, Math.min(4096, source.size)));
    guard();
    const dictionary = await indexDSL(source, format, guard, cooperativeTicker({ ...options, guard }));
    dictionary._source = source;
    dictionary._decoder = new TextDecoder(format.encoding, { fatal: true, ignoreBOM: true });
    dictionary.stats = { entries: dictionary.count, format: 'DSL', encoding: format.encoding };
    guard();
    return dictionary;
  }

  async lookup(word) {
    const results = [];
    for (const entry of this.entriesFor(word)) {
      const bytes = await this._source.read(entry.byteStart, entry.byteEnd - entry.byteStart);
      const body = cleanDefinition(this._decoder.decode(bytes));
      check(body.length <= MAX_DEFINITION, 'DSL 词条过大或词目过多。');
      const warnings = new Set();
      results.push({ headword: entry.headword, html: dslMeaning(body, entry.base, warnings), warnings: [...warnings] });
    }
    return results;
  }

  clearCache() { this._source?.clearCache?.(); super.clearCache(); }
}

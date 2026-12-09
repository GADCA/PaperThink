import fs from 'node:fs/promises';
import { findCommentStart } from './util.js';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const gb18030 = new TextDecoder('gb18030', { fatal: true });
let legacyPairs;

function declaredEncoding(prefix) {
  const documentStart = /\\begin\s*\{\s*document\s*\}/;
  const lines = prefix.split(/\r\n?|\n/);
  const code = lines.map(line => {
    const comment = findCommentStart(line);
    return comment < 0 ? line : line.slice(0, comment);
  });
  const bodyStart = code.findIndex(line => documentStart.test(line));
  const header = (bodyStart < 0 ? lines : lines.slice(0, bodyStart)).join('\n');
  const directive = /^[ \t]*%[ \t]*![ \t]*tex[ \t]+encoding[ \t]*=[ \t]*(gbk|gb2312|gb18030|utf-?8)\b/im.exec(header)?.[1];
  if (directive) return /^utf/i.test(directive) ? 'utf8' : 'gbk';

  const active = code.join('\n').replace(/\\begin\s*\{(verbatim\*?|lstlisting|minted)\}[\s\S]*?(?:\\end\s*\{\1\}|$)/g, '');
  const preamble = active.split(documentStart, 1)[0];
  if (/\\(?:documentclass|usepackage|RequirePackage)\s*\[[^\]]*\bGBK\b/i.test(preamble) ||
      /\\begin\s*\{CJK\*?\}\s*(?:\[[^\]]*\]\s*)?\{(?:GBK|GB2312)\}/i.test(active)) return 'gbk';
  return 'utf8';
}

export function decodeSource(bytes) {
  const data = Buffer.from(bytes);
  const bom = data[0] === 0xef && data[1] === 0xbb && data[2] === 0xbf;
  const preferred = bom ? 'utf8' : declaredEncoding(data.toString('latin1', 0, 8192));
  for (const encoding of preferred === 'gbk' ? ['gbk', 'utf8'] : ['utf8', 'gbk']) {
    try {
      const text = (encoding === 'gbk' ? gb18030 : utf8).decode(data);
      if (!text.includes('\0')) return { text, encoding };
    } catch { /* Try the other supported encoding. */ }
  }
  throw Object.assign(new Error('无法识别源文件编码。请检查文件，或另存为 UTF-8。'), { code: 'WRITING_ENCODING' });
}

export async function readSourceText(file) {
  return decodeSource(await fs.readFile(file)).text;
}

function pairs() {
  if (legacyPairs) return legacyPairs;
  const table = new Map();
  const bytes = Uint8Array.of(0, 0);
  for (let lead = 0x81; lead <= 0xfe; lead += 1) {
    bytes[0] = lead;
    for (let trail = 0x40; trail <= 0xfe; trail += 1) {
      if (trail === 0x7f) continue;
      bytes[1] = trail;
      try {
        const char = gb18030.decode(bytes);
        if (!table.has(char)) table.set(char, (lead << 8) | trail);
      } catch { /* unassigned character */ }
    }
  }
  legacyPairs = table;
  return table;
}

/** Preserve the source charset and exact bytes around the edited range. */
export function encodeSourceEdit(bytes, source, updated) {
  if (source.encoding === 'utf8') return Buffer.from(updated, 'utf8');
  if (source.text === updated) return bytes;
  let first = 0;
  let oldEnd = source.text.length;
  let newEnd = updated.length;
  while (first < oldEnd && first < newEnd && source.text[first] === updated[first]) first++;
  while (oldEnd > first && newEnd > first && source.text[oldEnd - 1] === updated[newEnd - 1]) { oldEnd--; newEnd--; }
  // The common prefix or suffix may end between the surrogates of one character.
  if (/[\uDC00-\uDFFF]/.test(source.text[first] || updated[first] || '')) first--;
  if (/[\uDC00-\uDFFF]/.test(source.text[oldEnd] || updated[newEnd] || '')) { oldEnd++; newEnd++; }

  const offsets = new Map([[0, 0]]);
  const originals = new Map();
  let offset = 0;
  let index = 0;
  for (const char of source.text) {
    const lead = bytes[offset];
    const width = lead <= 0x80 ? 1 : bytes[offset + 1] >= 0x30 && bytes[offset + 1] <= 0x39 ? 4 : 2;
    originals.set(char, bytes.subarray(offset, offset + width));
    offset += width;
    index += char.length;
    if (index === first || index === oldEnd) offsets.set(index, offset);
  }

  const replacement = [];
  for (const char of updated.slice(first, newEnd)) {
    const old = originals.get(char);
    if (old) { replacement.push(...old); continue; }
    const code = char.codePointAt(0);
    if (code < 0x80) { replacement.push(code); continue; }
    const pair = pairs().get(char);
    if (pair !== undefined) { replacement.push(pair >> 8, pair & 0xff); continue; }
    throw Object.assign(new Error(`源文件使用旧中文编码，无法安全写入“${char}”。可将工程另存为 UTF-8 后重试。`), { code: 'WRITING_ENCODING' });
  }
  if (!offsets.has(first) || !offsets.has(oldEnd)) throw new Error('Invalid source character boundary');
  return Buffer.concat([bytes.subarray(0, offsets.get(first)), Buffer.from(replacement), bytes.subarray(offsets.get(oldEnd))]);
}

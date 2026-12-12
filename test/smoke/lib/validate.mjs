// File checks of the real smoke test (test/smoke/real.mjs), with node:zlib only: PNG (signature, IHDR with its
// CRC, IEND), PDF (header, %%EOF, pages, text in plain or Flate streams), DOCX (zip central directory, the text in
// word/document.xml) and MP4 (top level boxes: ftyp, moov, mdat). Also a small PNG writer for test pictures and
// the word count heuristic that tells Portuguese from English. Each check returns { ok, ...facts, error? }.
import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** An RGB PNG of w x h: a diagonal gradient between two colors, so frames differ and are not blank. */
export function makePng(w, h, from = [200, 40, 40], to = [40, 40, 200]) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const k = (x + y) / (w + h - 2 || 1);
      for (let c = 0; c < 3; c++) raw[row + 1 + x * 3 + c] = Math.round(from[c] + (to[c] - from[c]) * k);
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([PNG_SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** PNG: signature, IHDR first with a good CRC, IEND at the end, optional expected size. */
export function checkPng(buf, expect = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 45) return { ok: false, error: `too small (${buf?.length || 0} bytes)` };
  if (!buf.subarray(0, 8).equals(PNG_SIG)) return { ok: false, error: 'no PNG signature' };
  const len = buf.readUInt32BE(8);
  const type = buf.toString('latin1', 12, 16);
  if (type !== 'IHDR' || len !== 13) return { ok: false, error: `first chunk is ${type} (${len} bytes), not IHDR` };
  const crc = buf.readUInt32BE(16 + len);
  if (crc !== crc32(buf.subarray(12, 16 + len))) return { ok: false, error: 'IHDR CRC mismatch' };
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const out = { ok: true, width, height, bitDepth: buf[24], colorType: buf[25], bytes: buf.length };
  if (!width || !height) return { ...out, ok: false, error: 'zero width or height' };
  if (buf.toString('latin1', buf.length - 8, buf.length - 4) !== 'IEND') return { ...out, ok: false, error: 'no IEND chunk at the end (truncated?)' };
  if (expect.width && expect.width !== width) return { ...out, ok: false, error: `width ${width}, expected ${expect.width}` };
  if (expect.height && expect.height !== height) return { ...out, ok: false, error: `height ${height}, expected ${expect.height}` };
  return out;
}

/** Unescapes a PDF literal string body (without the parentheses). */
function pdfUnescape(s) {
  return s.replace(/\\([nrtbf()\\]|[0-7]{1,3}|\r?\n)/g, (_, e) => {
    if (/^[0-7]+$/.test(e)) return String.fromCharCode(parseInt(e, 8));
    return { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[e] ?? '';
  });
}

/** Literal strings of a content stream (text shown with Tj, TJ, ' and "). Nested balanced parentheses are kept. */
function pdfStrings(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '(') continue;
    let depth = 1;
    let j = i + 1;
    let s = '';
    for (; j < text.length && depth > 0; j++) {
      const c = text[j];
      if (c === '\\') { s += c + (text[j + 1] ?? ''); j++; continue; }
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (!depth) break; }
      s += c;
    }
    out.push(pdfUnescape(s));
    i = j;
  }
  return out;
}

/** Text of a PDF: the strings of every stream, plain or FlateDecode (latin1, WinAnsi is close enough for checks). */
export function pdfText(buf) {
  const src = buf.toString('latin1');
  const parts = [];
  const re = /<<([\s\S]*?)>>\s*stream\r?\n/g;
  let m;
  while ((m = re.exec(src))) {
    const dict = m[1];
    const start = m.index + m[0].length;
    const lenM = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
    let end = lenM ? start + Number(lenM[1]) : src.indexOf('endstream', start);
    if (end < start || end > src.length) end = src.indexOf('endstream', start);
    if (end < 0) break;
    let body = buf.subarray(start, end);
    if (/\/FlateDecode/.test(dict)) {
      try { body = zlib.inflateSync(body); } catch { try { body = zlib.inflateRawSync(body); } catch { continue; } }
    } else if (/\/Filter/.test(dict)) continue; // images and other filters hold no text
    if (/\/Subtype\s*\/Image/.test(dict)) continue;
    const t = body.toString('latin1');
    if (/\b(BT|Tj|TJ)\b/.test(t)) parts.push(pdfStrings(t).join(''));
    re.lastIndex = end;
  }
  return parts.join('\n');
}

const squash = (s) => String(s).normalize('NFC').replace(/\s+/g, '');

/** PDF: %PDF- header, %%EOF near the end, at least one page, and every needle in the text. */
export function checkPdf(buf, needles = []) {
  if (!Buffer.isBuffer(buf) || buf.length < 64) return { ok: false, error: `too small (${buf?.length || 0} bytes)` };
  const head = buf.toString('latin1', 0, 8);
  if (!head.startsWith('%PDF-')) return { ok: false, error: `no %PDF- header (starts with ${JSON.stringify(head)})` };
  const tail = buf.toString('latin1', Math.max(0, buf.length - 1024));
  if (!/%%EOF\s*$/.test(tail)) return { ok: false, error: 'no %%EOF at the end (truncated?)' };
  const src = buf.toString('latin1');
  const pages = (src.match(/\/Type\s*\/Page(?![a-zA-Z])/g) || []).length;
  const text = pdfText(buf);
  const out = { ok: true, version: head.slice(5, 8), pages, bytes: buf.length, textChars: text.length };
  if (pages < 1) return { ...out, ok: false, error: 'no /Type /Page object' };
  const flat = squash(text);
  const missing = needles.filter((n) => !flat.includes(squash(n)));
  if (missing.length) return { ...out, ok: false, error: `text not found in the PDF streams: ${missing.join(' | ')}`, sample: text.slice(0, 300) };
  return out;
}

/** Entries of a zip from its central directory: { name, method, size, csize, offset }. */
export function zipEntries(buf) {
  const min = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('no end of central directory record (not a zip, or truncated)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const list = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`bad central directory entry ${n}`);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nl = buf.readUInt16LE(p + 28);
    const xl = buf.readUInt16LE(p + 30);
    const cl = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    list.push({ name: buf.toString('utf8', p + 46, p + 46 + nl), method, size, csize, offset });
    p += 46 + nl + xl + cl;
  }
  return list;
}

/** The bytes of one zip entry (stored or deflate), checked against the size in the directory. */
export function zipRead(buf, entry) {
  const p = entry.offset;
  if (buf.readUInt32LE(p) !== 0x04034b50) throw new Error(`bad local header for ${entry.name}`);
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const raw = buf.subarray(start, start + entry.csize);
  const data = entry.method === 0 ? raw : entry.method === 8 ? zlib.inflateRawSync(raw) : null;
  if (!data) throw new Error(`${entry.name}: compression method ${entry.method} is not supported`);
  if (data.length !== entry.size) throw new Error(`${entry.name}: ${data.length} bytes, the directory says ${entry.size}`);
  return data;
}

/** DOCX: a zip with [Content_Types].xml and word/document.xml that holds every needle (runs joined). */
export function checkDocx(buf, needles = []) {
  if (!Buffer.isBuffer(buf) || buf.length < 64) return { ok: false, error: `too small (${buf?.length || 0} bytes)` };
  if (buf.readUInt32LE(0) !== 0x04034b50) return { ok: false, error: 'not a zip (no PK header)' };
  let entries;
  try { entries = zipEntries(buf); } catch (err) { return { ok: false, error: err.message }; }
  const names = entries.map((e) => e.name);
  const out = { ok: true, entries: names.length, bytes: buf.length };
  if (!names.includes('[Content_Types].xml')) return { ...out, ok: false, error: 'no [Content_Types].xml' };
  const doc = entries.find((e) => e.name === 'word/document.xml');
  if (!doc) return { ...out, ok: false, error: `no word/document.xml (entries: ${names.slice(0, 12).join(', ')})` };
  let xml;
  try { xml = zipRead(buf, doc).toString('utf8'); } catch (err) { return { ...out, ok: false, error: err.message }; }
  const text = xml.replace(/<w:tab\/>/g, ' ').replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  out.textChars = text.length;
  const flat = squash(text);
  const missing = needles.filter((n) => !flat.includes(squash(n)));
  if (missing.length) return { ...out, ok: false, error: `text not found in word/document.xml: ${missing.join(' | ')}`, sample: text.slice(0, 300) };
  return out;
}

/** MP4: top level boxes, ftyp first (after an optional free/skip), moov and mdat present, sizes add up. */
export function checkMp4(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 32) return { ok: false, error: `too small (${buf?.length || 0} bytes)` };
  const boxes = [];
  let p = 0;
  while (p + 8 <= buf.length) {
    let size = buf.readUInt32BE(p);
    const type = buf.toString('latin1', p + 4, p + 8);
    let head = 8;
    if (size === 1) {
      if (p + 16 > buf.length) return { ok: false, boxes, error: `truncated 64 bit size of ${type}` };
      size = Number(buf.readBigUInt64BE(p + 8));
      head = 16;
    } else if (size === 0) size = buf.length - p;
    if (size < head || !/^[\x20-\x7e]{4}$/.test(type)) return { ok: false, boxes, error: `bad box at ${p}: ${JSON.stringify(type)} size ${size}` };
    boxes.push({ type, size });
    if (p + size > buf.length) return { ok: false, boxes, error: `box ${type} runs past the end of the file (truncated?)` };
    p += size;
  }
  const types = boxes.map((b) => b.type);
  const out = { ok: true, boxes: types, bytes: buf.length };
  const first = types.find((t) => t !== 'free' && t !== 'skip');
  if (first !== 'ftyp') return { ...out, ok: false, error: `first box is ${first}, not ftyp` };
  out.brand = buf.toString('latin1', boxes[0].type === 'ftyp' ? 8 : 8 + boxes[0].size, (boxes[0].type === 'ftyp' ? 8 : 8 + boxes[0].size) + 4);
  if (!types.includes('moov')) return { ...out, ok: false, error: 'no moov box' };
  const mdat = boxes.find((b) => b.type === 'mdat');
  if (!mdat || mdat.size <= 8) return { ...out, ok: false, error: 'no mdat box with media data' };
  return out;
}

// Function words that only one of the two languages uses (no "a", "capital", "no", shared or ambiguous).
const PT = new Set(['é', 'da', 'do', 'das', 'dos', 'de', 'em', 'na', 'nas', 'nos', 'uma', 'um', 'que', 'com', 'para', 'não', 'cidade', 'país', 'sua', 'seu', 'ela', 'ele', 'também', 'mais', 'está', 'são', 'pela', 'pelo', 'fica', 'localizada', 'conhecida']);
const EN = new Set(['the', 'of', 'is', 'and', 'in', 'to', 'it', 'city', 'its', 'country', 'with', 'for', 'that', 'this', 'also', 'are', 'was', 'by', 'known', 'located', 'which']);

/** Counts Portuguese and English function words: { pt, en, lang: 'pt'|'en'|'unknown' }. */
export function languageOf(text) {
  const words = String(text || '').toLowerCase().normalize('NFC').match(/[\p{L}]+/gu) || [];
  let pt = 0;
  let en = 0;
  for (const w of words) { if (PT.has(w)) pt++; if (EN.has(w)) en++; }
  return { pt, en, lang: pt > en ? 'pt' : en > pt ? 'en' : 'unknown' };
}

/**
 * Text for comparing what the chat shows with what it stored: letters and digits only (markdown marks, list
 * numbers, bullets and white space do not count), Unicode NFC.
 */
export function comparable(s, { markdown = false } = {}) {
  let t = String(s || '');
  if (markdown) t = t.replace(/^\s{0,3}\d+[.)]\s+/gm, '').replace(/^\s{0,3}[-*+]\s+/gm, '');
  return t.normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Where two strings first differ, with a little context of each. */
export function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  if (i === n && a.length === b.length) return null;
  return { at: i, a: a.slice(Math.max(0, i - 20), i + 40), b: b.slice(Math.max(0, i - 20), i + 40), lengths: [a.length, b.length] };
}

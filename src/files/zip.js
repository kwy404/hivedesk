// ZIP writer and reader in plain JavaScript (PKWARE APPNOTE 6.3): STORED entries, which every Office
// program and unzip tool reads, UTF-8 names (general purpose flag bit 11), CRC-32 on every entry.
// zipAsync() can DEFLATE with CompressionStream('deflate-raw') where the runtime has it.
// unzip() reads STORED entries and, given an inflate function, DEFLATE ones; unzipAsync() uses
// DecompressionStream('deflate-raw') when available. No node: imports (the Android WebView runs this).
import { utf8, fromUtf8, concat } from './util.js';

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** CRC-32 (IEEE 802.3, the one ZIP and PNG use). */
export function crc32(bytes, crc = 0) {
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

/** MS-DOS time and date of a Date (local time, 2 second steps, 1980 or later). */
function dosTime(d) {
  const y = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  };
}

const u16 = (v) => [v & 255, (v >>> 8) & 255];
const u32 = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];

/**
 * @typedef {{ name: string, data: Uint8Array|string, date?: Date }} ZipInput
 * @typedef {{ name: string, raw: Uint8Array, size: number, crc: number, method: number, date: Date }} Prepared
 */

function prepare(entries) {
  const seen = new Set();
  return entries.map((e) => {
    const name = String(e.name).replace(/\\/g, '/').replace(/^\/+/, '');
    if (!name || name.split('/').some((p) => p === '..')) throw new Error(`bad zip entry name: ${e.name}`);
    if (seen.has(name)) throw new Error(`duplicate zip entry: ${name}`);
    seen.add(name);
    const data = typeof e.data === 'string' ? utf8(e.data) : e.data;
    return { name, data, date: e.date || new Date() };
  });
}

function assemble(items) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const it of items) {
    const nameBytes = utf8(it.name);
    const { time, date } = dosTime(it.date);
    const common = [...u16(20), ...u16(0x0800), ...u16(it.method), ...u16(time), ...u16(date), ...u32(it.crc), ...u32(it.raw.length), ...u32(it.size), ...u16(nameBytes.length), ...u16(0)];
    const local = new Uint8Array([...u32(0x04034b50), ...common]);
    chunks.push(local, nameBytes, it.raw);
    central.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...common, ...u16(0), ...u16(0), ...u16(0), ...u32(it.name.endsWith('/') ? 0x10 : 0), ...u32(offset)]), nameBytes);
    offset += local.length + nameBytes.length + it.raw.length;
  }
  const cd = concat(central);
  if (items.length > 0xffff || offset > 0xffffffff) throw new Error('zip too large (no ZIP64 support)');
  const end = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(items.length), ...u16(items.length), ...u32(cd.length), ...u32(offset), ...u16(0)]);
  return concat([...chunks, cd, end]);
}

/**
 * A ZIP archive with STORED entries (synchronous).
 * @param {ZipInput[]} entries
 * @returns {Uint8Array}
 */
export function zip(entries) {
  return assemble(prepare(entries).map((e) => ({ ...e, raw: e.data, size: e.data.length, crc: crc32(e.data), method: 0 })));
}

async function streamBytes(data, stream) {
  const out = new Response(new Blob([data]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/**
 * A ZIP archive, DEFLATE compressed where CompressionStream('deflate-raw') exists and it helps, STORED otherwise.
 * @param {ZipInput[]} entries
 * @param {{ deflate?: boolean }} [opts]
 */
export async function zipAsync(entries, opts = {}) {
  const can = opts.deflate !== false && typeof CompressionStream === 'function';
  const items = [];
  for (const e of prepare(entries)) {
    let raw = e.data;
    let method = 0;
    if (can && e.data.length > 64) {
      try {
        const z = await streamBytes(e.data, new CompressionStream('deflate-raw'));
        if (z.length < e.data.length) { raw = z; method = 8; }
      } catch { /* deflate-raw unsupported: keep STORED */ }
    }
    items.push({ ...e, raw, size: e.data.length, crc: crc32(e.data), method });
  }
  return assemble(items);
}

/**
 * Reads a ZIP archive from its central directory.
 * @param {Uint8Array} bytes
 * @param {{ inflate?: (raw: Uint8Array) => Uint8Array }} [opts] a raw DEFLATE inflater for method 8 entries
 * @returns {Array<{ name: string, data: Uint8Array|null, method: number, crc: number, size: number, crcOk: boolean, offset: number }>}
 */
export function unzip(bytes, opts = {}) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file (no end of central directory)');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('bad central directory entry');
    const method = dv.getUint16(p + 10, true);
    const crc = dv.getUint32(p + 16, true);
    const csize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const offset = dv.getUint32(p + 42, true);
    const name = fromUtf8(bytes.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (dv.getUint32(offset, true) !== 0x04034b50) throw new Error(`bad local header for ${name}`);
    const start = offset + 30 + dv.getUint16(offset + 26, true) + dv.getUint16(offset + 28, true);
    const raw = bytes.subarray(start, start + csize);
    let data = null;
    if (method === 0) data = raw;
    else if (method === 8 && opts.inflate) data = opts.inflate(raw);
    out.push({ name, data, raw, method, crc, size, crcOk: data ? crc32(data) === crc && data.length === size : false, offset });
  }
  return out;
}

/** Like unzip(), inflating DEFLATE entries with DecompressionStream('deflate-raw') when the runtime has it. */
export async function unzipAsync(bytes) {
  const entries = unzip(bytes);
  for (const e of entries) {
    if (e.method === 8 && !e.data && typeof DecompressionStream === 'function') {
      try {
        e.data = await streamBytes(e.raw, new DecompressionStream('deflate-raw'));
        e.crcOk = crc32(e.data) === e.crc && e.data.length === e.size;
      } catch { /* unreadable entry stays null */ }
    }
  }
  return entries;
}

/** The entries of a ZIP as a name to text map (UTF-8), for previews and tests. */
export async function zipTexts(bytes) {
  const map = {};
  for (const e of await unzipAsync(bytes)) if (e.data) map[e.name] = fromUtf8(e.data);
  return map;
}

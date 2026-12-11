// A tiny ZIP reader for the office formats and EPUB: central directory based (so entries written with
// data descriptors have their real sizes), STORED and DEFLATED entries, ZIP64 sizes, and a scan of the
// local headers when the central directory is missing or broken.
import zlib from 'node:zlib';

export const MAX_ENTRY_BYTES = 64 * 1024 * 1024;
const MAX_TOTAL_BYTES = 192 * 1024 * 1024;

export class ZipError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

function findEocd(buf) {
  const stop = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 5 && buf[i + 3] === 6) return i;
  }
  return -1;
}

function readZip64Extra(extra, e) {
  for (let p = 0; p + 4 <= extra.length;) {
    const id = extra.readUInt16LE(p);
    const len = extra.readUInt16LE(p + 2);
    if (id === 1) {
      let q = p + 4;
      const big = () => { const v = Number(extra.readBigUInt64LE(q)); q += 8; return v; };
      if (e.size === 0xffffffff && q + 8 <= p + 4 + len) e.size = big();
      if (e.csize === 0xffffffff && q + 8 <= p + 4 + len) e.csize = big();
      if (e.offset === 0xffffffff && q + 8 <= p + 4 + len) e.offset = big();
      return;
    }
    p += 4 + len;
  }
}

function centralEntries(buf) {
  const eocd = findEocd(buf);
  if (eocd < 0) return null;
  let count = buf.readUInt16LE(eocd + 10);
  let cdOffset = buf.readUInt32LE(eocd + 16);
  // ZIP64: the locator sits right before the end record.
  const loc = eocd - 20;
  if ((count === 0xffff || cdOffset === 0xffffffff) && loc >= 0 && buf.readUInt32LE(loc) === 0x07064b50) {
    const z64 = Number(buf.readBigUInt64LE(loc + 8));
    if (z64 + 56 <= buf.length && buf.readUInt32LE(z64) === 0x06064b50) {
      count = Number(buf.readBigUInt64LE(z64 + 32));
      cdOffset = Number(buf.readBigUInt64LE(z64 + 48));
    }
  }
  // Data in front of the archive (a self extracting stub) shifts every offset by the same amount.
  const cdSize = buf.readUInt32LE(eocd + 12);
  let shift = 0;
  if (buf.readUInt32LE(cdOffset) !== 0x02014b50 && cdSize !== 0xffffffff && eocd - cdSize >= 0 && buf.readUInt32LE(eocd - cdSize) === 0x02014b50) shift = eocd - cdSize - cdOffset;
  const out = [];
  let p = cdOffset + shift;
  for (let i = 0; i < Math.min(count, 100000) && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const flags = buf.readUInt16LE(p + 8);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const nameBuf = buf.subarray(p + 46, p + 46 + nameLen);
    const e = {
      name: (flags & 0x800) ? nameBuf.toString('utf8') : nameBuf.toString('latin1'),
      method: buf.readUInt16LE(p + 10),
      flags,
      csize: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      offset: buf.readUInt32LE(p + 42)
    };
    readZip64Extra(buf.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen), e);
    e.offset += shift;
    out.push(e);
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out.length ? out : null;
}

// Without a central directory: walk the local headers. Entries with a data descriptor have no sizes
// in their header, so their data runs to the next local header signature.
function localEntries(buf) {
  const out = [];
  let p = buf.indexOf(Buffer.from([0x50, 0x4b, 3, 4]));
  while (p >= 0 && p + 30 <= buf.length) {
    const flags = buf.readUInt16LE(p + 6);
    const nameLen = buf.readUInt16LE(p + 26);
    const extraLen = buf.readUInt16LE(p + 28);
    const nameBuf = buf.subarray(p + 30, p + 30 + nameLen);
    const dataStart = p + 30 + nameLen + extraLen;
    let csize = buf.readUInt32LE(p + 18);
    const next = buf.indexOf(Buffer.from([0x50, 0x4b, 3, 4]), dataStart);
    if ((flags & 8) || csize === 0 || csize === 0xffffffff) csize = (next < 0 ? buf.length : next) - dataStart;
    out.push({ name: (flags & 0x800) ? nameBuf.toString('utf8') : nameBuf.toString('latin1'), method: buf.readUInt16LE(p + 8), flags, csize, size: buf.readUInt32LE(p + 22), offset: p, local: true });
    p = next;
  }
  return out;
}

/**
 * Opens a ZIP archive held in memory.
 * @param {Buffer} buf
 * @returns {{ names: string[], has(name: string): boolean, read(name: string): Buffer|null, text(name: string): string|null }}
 */
export function openZip(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  const list = centralEntries(buf) || localEntries(buf);
  if (!list.length) throw new ZipError('corrupt', 'this archive could not be opened');
  const byName = new Map();
  for (const e of list) {
    if (e.name.endsWith('/')) continue;
    byName.set(e.name, e);
    const lower = e.name.toLowerCase();
    if (!byName.has(lower)) byName.set(lower, e);
  }
  let total = 0;
  const find = (name) => {
    const n = String(name).replace(/^\/+/, '');
    return byName.get(n) || byName.get(n.toLowerCase()) || null;
  };
  const read = (name) => {
    const e = find(name);
    if (!e) return null;
    if (e.flags & 1) throw new ZipError('encrypted', 'this file is protected with a password');
    const p = e.offset;
    if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) return null;
    const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
    const data = buf.subarray(start, Math.min(buf.length, start + e.csize));
    if (e.size > MAX_ENTRY_BYTES) throw new ZipError('too_large', 'a part of this file is too large to read');
    let out;
    if (e.method === 0) out = data;
    else if (e.method === 8) {
      const limit = Math.min(MAX_ENTRY_BYTES, MAX_TOTAL_BYTES - total);
      try { out = zlib.inflateRawSync(data, { maxOutputLength: limit }); } catch (err) {
        // A truncated stream still gives what it had.
        try { out = zlib.inflateRawSync(data, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: limit }); } catch { throw new ZipError(err.code === 'ERR_BUFFER_TOO_LARGE' ? 'too_large' : 'corrupt', 'a part of this file could not be unpacked'); }
      }
    } else throw new ZipError('unsupported', `compression method ${e.method} is not supported`);
    total += out.length;
    return out;
  };
  return {
    names: list.map((e) => e.name).filter((n) => !n.endsWith('/')),
    has: (name) => !!find(name),
    read,
    text: (name) => { const b = read(name); return b ? decodeXmlBytes(b) : null; }
  };
}

/** UTF-8 (or UTF-16 with a byte order mark) bytes of an XML part to a string. */
export function decodeXmlBytes(b) {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) { const c = Buffer.from(b.subarray(2, 2 + ((b.length - 2) & ~1))); c.swap16(); return c.toString('utf16le'); }
  const s = b.toString('utf8');
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

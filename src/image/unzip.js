// A small zip extractor (stored and deflate entries), so the release zips unpack the same way on every OS
// without an unzip program (GNU tar cannot read zip on Linux). Entry by entry, streamed, never a whole
// archive in memory. Names that would leave the target folder are refused.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;

function readAt(fd, pos, len) {
  const b = Buffer.alloc(len);
  let off = 0;
  while (off < len) {
    const n = fs.readSync(fd, b, off, len - off, pos + off);
    if (!n) break;
    off += n;
  }
  return b.subarray(0, off);
}

/** The entries of a zip from its central directory. */
export function listZip(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 65557);
    const tail = readAt(fd, size - tailLen, tailLen);
    let e = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === EOCD) { e = i; break; }
    if (e < 0) throw Object.assign(new Error('not a zip file'), { code: 'bad_build' });
    const count = tail.readUInt16LE(e + 10);
    const cdSize = tail.readUInt32LE(e + 12);
    const cdOff = tail.readUInt32LE(e + 16);
    if (cdOff === 0xffffffff || count === 0xffff) throw Object.assign(new Error('zip64 archives are not supported'), { code: 'bad_build' });
    const cd = readAt(fd, cdOff, cdSize);
    const out = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (cd.readUInt32LE(p) !== CEN) throw Object.assign(new Error('broken zip directory'), { code: 'bad_build' });
      const madeBy = cd.readUInt16LE(p + 4) >> 8;
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const compSize = cd.readUInt32LE(p + 20);
      const size2 = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      const attrs = cd.readUInt32LE(p + 38);
      const local = cd.readUInt32LE(p + 42);
      const name = cd.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLen);
      const mode = madeBy === 3 ? (attrs >>> 16) & 0xffff : 0;
      out.push({ name, method, compSize, size: size2, local, mode, encrypted: !!(flags & 1) });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return out;
  } finally {
    fs.closeSync(fd);
  }
}

/** The target path of an entry inside dir, or null when the name would leave it. */
export function safeTarget(dir, name) {
  const clean = String(name).replace(/\\/g, '/');
  if (!clean || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean)) return null;
  const parts = clean.split('/').filter((s) => s && s !== '.');
  if (!parts.length || parts.some((s) => s === '..')) return null;
  const target = path.resolve(dir, ...parts);
  const root = path.resolve(dir);
  return target === root || !target.startsWith(root + path.sep) ? null : target;
}

/**
 * Unpacks a zip into dir.
 * @param {string} file
 * @param {string} dir
 * @returns {Promise<number>} the number of files written
 */
export async function unzip(file, dir) {
  const entries = listZip(file);
  fs.mkdirSync(dir, { recursive: true });
  const fd = fs.openSync(file, 'r');
  const links = [];
  let written = 0;
  try {
    for (const en of entries) {
      const target = safeTarget(dir, en.name);
      if (!target) throw Object.assign(new Error(`unsafe name in the archive: ${en.name}`), { code: 'bad_build' });
      if (en.name.endsWith('/')) { fs.mkdirSync(target, { recursive: true }); continue; }
      if (en.encrypted) throw Object.assign(new Error('encrypted archive'), { code: 'bad_build' });
      if (en.method !== 0 && en.method !== 8) throw Object.assign(new Error(`unsupported zip method ${en.method}`), { code: 'bad_build' });
      const head = readAt(fd, en.local, 30);
      if (head.readUInt32LE(0) !== LOC) throw Object.assign(new Error('broken zip entry'), { code: 'bad_build' });
      const start = en.local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const isLink = (en.mode & 0o170000) === 0o120000;
      if (isLink) {
        const raw = readAt(fd, start, en.compSize);
        const linkTo = (en.method === 8 ? zlib.inflateRawSync(raw) : raw).toString('utf8');
        links.push({ target, linkTo });
        continue;
      }
      const src = en.compSize ? fs.createReadStream(file, { start, end: start + en.compSize - 1 }) : null;
      const out = fs.createWriteStream(target);
      if (!src) out.end();
      else if (en.method === 8) await pipeline(src, zlib.createInflateRaw(), out);
      else await pipeline(src, out);
      if (!src) await new Promise((r) => out.on('close', r));
      if (en.mode & 0o111) { try { fs.chmodSync(target, 0o755); } catch { /* Windows */ } }
      written += 1;
    }
  } finally {
    fs.closeSync(fd);
  }
  // Symbolic links (shared libraries on macOS): only to a file inside the folder; a copy when links are not allowed.
  for (const l of links) {
    const real = path.resolve(path.dirname(l.target), l.linkTo);
    if (!real.startsWith(path.resolve(dir) + path.sep)) continue;
    try { fs.rmSync(l.target, { force: true }); fs.symlinkSync(l.linkTo, l.target); } catch {
      try { fs.copyFileSync(real, l.target); } catch { /* the target is missing */ }
    }
    written += 1;
  }
  return written;
}

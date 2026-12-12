// Whole folders in a remote desktop session: zipped on the fly on the sending side, unpacked on arrival
// (owner goal: "whole folders sent compressed (zip on the fly, unpacked on arrival)"). The ZIP goes through
// the normal file transfer (src/remote/transfer.js: Accept, 64 KB chunks, resume, SHA-256 of the archive);
// this module only packs and unpacks.
//   zipFolder(dir, outFile)       DEFLATE entries streamed through node:zlib, UTF-8 names, CRC-32 per entry,
//                                 empty folders kept, symbolic links and special files skipped (never followed)
//   unpackFolder(zipFile, dir)    every entry's CRC-32 and size checked; names that would leave the folder,
//                                 encrypted entries, too many files or too many bytes refuse the whole archive
// No ZIP64: a folder over 4 GB or 65535 entries is refused before anything is sent.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32 } from '../files/zip.js';
import { listZip, safeTarget } from '../image/unzip.js';

export const MAX_ENTRIES = 20_000;
export const MAX_UNPACKED = 8 * 1024 ** 3;
const MAX_ZIP = 0xffffffff;

const err = (code, message) => Object.assign(new Error(message), { code });

/** The files and folders under dir, depth first, relative with "/" (links and special files left out). */
export async function walkFolder(dir, { max = MAX_ENTRIES } = {}) {
  const root = path.resolve(dir);
  const st = await fsp.lstat(root).catch(() => null);
  if (!st || !st.isDirectory()) throw err('not_found', 'no such folder');
  const out = [];
  const visit = async (abs, rel) => {
    const items = (await fsp.readdir(abs, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    if (!items.length && rel) out.push({ rel: `${rel}/`, dir: true });
    for (const it of items) {
      const r = rel ? `${rel}/${it.name}` : it.name;
      const a = path.join(abs, it.name);
      if (it.isSymbolicLink()) continue;
      if (it.isDirectory()) await visit(a, r);
      else if (it.isFile()) {
        const s = await fsp.stat(a);
        out.push({ rel: r, abs: a, size: s.size, mtime: s.mtime });
      }
      if (out.length > max) throw err('too_large', `the folder has more than ${max} files`);
    }
  };
  await visit(root, '');
  return out;
}

function dos(d) {
  const t = d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date();
  const y = Math.max(1980, Math.min(2107, t.getFullYear()));
  return { time: (t.getHours() << 11) | (t.getMinutes() << 5) | Math.floor(t.getSeconds() / 2), date: ((y - 1980) << 9) | ((t.getMonth() + 1) << 5) | t.getDate() };
}

function crcTap(state) {
  return new Transform({
    transform(chunk, _enc, cb) { state.crc = crc32(chunk, state.crc); state.size += chunk.length; cb(null, chunk); }
  });
}

/**
 * Zips a folder into outFile. Resolves { files, folders, bytes (unpacked), zipBytes }.
 * The archive's top level is the folder's own name, so it unpacks as one folder.
 */
export async function zipFolder(dir, outFile, { level = 6, signal } = {}) {
  const root = path.resolve(dir);
  const top = path.basename(root) || 'folder';
  const entries = await walkFolder(root);
  if (entries.length + 1 > 0xffff) throw err('too_large', 'the folder has too many files for one archive');
  const fh = await fsp.open(outFile, 'w');
  const central = [];
  let offset = 0;
  let bytes = 0;
  let files = 0;
  let folders = 0;
  const write = async (buf) => { await fh.write(buf, 0, buf.length, offset); offset += buf.length; };
  const header = (name, method, time, date, flags) => {
    const n = Buffer.from(name, 'utf8');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(flags, 6); h.writeUInt16LE(method, 8);
    h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12); h.writeUInt16LE(n.length, 26); h.writeUInt16LE(0, 28);
    return { h, n };
  };
  try {
    for (const e of [{ rel: `${top}/`, dir: true }, ...entries.map((x) => ({ ...x, rel: `${top}/${x.rel}` }))]) {
      if (signal?.aborted) throw err('cancelled', 'cancelled');
      const { time, date } = dos(e.mtime);
      const method = e.dir || !e.size ? 0 : 8;
      const { h, n } = header(e.rel, method, time, date, 0x0800);
      const at = offset;
      await write(h);
      await write(n);
      const st = { crc: 0, size: 0 };
      let csize = 0;
      if (!e.dir && e.size) {
        const start = offset;
        const sink = fs.createWriteStream(null, { fd: fh.fd, start, autoClose: false });
        await pipeline(fs.createReadStream(e.abs), crcTap(st), zlib.createDeflateRaw({ level }), sink, ...(signal ? [{ signal }] : []));
        csize = sink.bytesWritten;
        offset = start + csize;
        if (st.size !== e.size) throw err('file_changed', `${e.rel} changed while it was being packed`);
      }
      if (offset > MAX_ZIP) throw err('too_large', 'the folder is larger than 4 GB packed');
      const fix = Buffer.alloc(12);
      fix.writeUInt32LE(st.crc >>> 0, 0); fix.writeUInt32LE(csize, 4); fix.writeUInt32LE(st.size, 8);
      await fh.write(fix, 0, 12, at + 14);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE((3 << 8) | 20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
      c.writeUInt16LE(method, 10); c.writeUInt16LE(time, 12); c.writeUInt16LE(date, 14);
      c.writeUInt32LE(st.crc >>> 0, 16); c.writeUInt32LE(csize, 20); c.writeUInt32LE(st.size, 24);
      c.writeUInt16LE(n.length, 28);
      c.writeUInt32LE(e.dir ? ((0o40755 << 16) | 0x10) >>> 0 : (0o100644 << 16) >>> 0, 38);
      c.writeUInt32LE(at, 42);
      central.push(c, n);
      if (e.dir) folders++; else { files++; bytes += st.size; }
    }
    const cd = Buffer.concat(central);
    const cdAt = offset;
    await write(cd);
    const end = Buffer.alloc(22);
    const count = central.length / 2;
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
    end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(cdAt, 16);
    await write(end);
    if (offset > MAX_ZIP) throw err('too_large', 'the folder is larger than 4 GB packed');
    return { name: top, files, folders, bytes, zipBytes: offset };
  } catch (e) {
    await fh.close().catch(() => {});
    await fsp.rm(outFile, { force: true }).catch(() => {});
    throw e;
  } finally {
    await fh.close().catch(() => {});
  }
}

/**
 * Unpacks an archive made by zipFolder (or any plain ZIP) into dir, checking everything first.
 * Resolves { files, folders, bytes, top } where top is the single top level folder name when there is one.
 */
export async function unpackFolder(zipFile, dir, { maxEntries = MAX_ENTRIES, maxBytes = MAX_UNPACKED } = {}) {
  let entries;
  try { entries = listZip(zipFile); } catch (e) { throw err('bad_archive', `the folder archive is broken: ${e.message}`); }
  if (entries.length > maxEntries) throw err('too_large', `the archive has more than ${maxEntries} entries`);
  let total = 0;
  for (const en of entries) {
    if (!safeTarget(dir, en.name)) throw err('bad_archive', `unsafe name in the archive: ${en.name}`);
    if (en.encrypted) throw err('bad_archive', 'encrypted archives are not unpacked');
    if (en.method !== 0 && en.method !== 8) throw err('bad_archive', `unsupported packing method ${en.method}`);
    if ((en.mode & 0o170000) === 0o120000) throw err('bad_archive', 'the archive holds a link');
    total += en.size;
  }
  if (total > maxBytes) throw err('too_large', 'the folder would be too large unpacked');
  const tops = new Set(entries.map((e) => e.name.replace(/\\/g, '/').split('/')[0]));
  await fsp.mkdir(dir, { recursive: true });
  const fd = fs.openSync(zipFile, 'r');
  let files = 0;
  let folders = 0;
  let bytes = 0;
  try {
    for (const en of entries) {
      const target = safeTarget(dir, en.name);
      if (en.name.endsWith('/')) { await fsp.mkdir(target, { recursive: true }); folders++; continue; }
      const head = Buffer.alloc(30);
      fs.readSync(fd, head, 0, 30, en.local);
      if (head.readUInt32LE(0) !== 0x04034b50) throw err('bad_archive', `broken entry ${en.name}`);
      const start = en.local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const st = { crc: 0, size: 0 };
      const out = fs.createWriteStream(target);
      if (!en.compSize) { out.end(); await new Promise((r, j) => { out.on('close', r); out.on('error', j); }); }
      else {
        const src = fs.createReadStream(zipFile, { start, end: start + en.compSize - 1 });
        const limit = new Transform({ transform(c, _e, cb) { if (st.size + c.length > en.size) cb(err('bad_archive', `${en.name} is larger than it says`)); else cb(null, c); } });
        if (en.method === 8) await pipeline(src, zlib.createInflateRaw(), limit, crcTap(st), out);
        else await pipeline(src, limit, crcTap(st), out);
      }
      const want = listCrc(fd, en);
      if (st.size !== en.size || (st.crc >>> 0) !== want) throw err('bad_archive', `${en.name} did not arrive whole (checksum)`);
      files++;
      bytes += st.size;
    }
  } catch (e) {
    throw e.code ? e : err('bad_archive', e.message);
  } finally {
    fs.closeSync(fd);
  }
  return { files, folders, bytes, top: tops.size === 1 ? [...tops][0] : null };
}

/** The CRC-32 the central directory gives for an entry (listZip does not return it). */
function listCrc(fd, en) {
  if (en._crc !== undefined) return en._crc;
  // the local header holds the same CRC when no data descriptor is used (bit 3); read both and prefer the central one
  const head = Buffer.alloc(30);
  fs.readSync(fd, head, 0, 30, en.local);
  const flags = head.readUInt16LE(6);
  if (!(flags & 8)) return head.readUInt32LE(14);
  return centralCrc(fd, en);
}

function centralCrc(fd, en) {
  const size = fs.fstatSync(fd).size;
  const tailLen = Math.min(size, 65557);
  const tail = Buffer.alloc(tailLen);
  fs.readSync(fd, tail, 0, tailLen, size - tailLen);
  let e = -1;
  for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  const count = tail.readUInt16LE(e + 10);
  const cdSize = tail.readUInt32LE(e + 12);
  const cdOff = tail.readUInt32LE(e + 16);
  const cd = Buffer.alloc(cdSize);
  fs.readSync(fd, cd, 0, cdSize, cdOff);
  let p = 0;
  for (let i = 0; i < count; i++) {
    const local = cd.readUInt32LE(p + 42);
    if (local === en.local) return cd.readUInt32LE(p + 16);
    p += 46 + cd.readUInt16LE(p + 28) + cd.readUInt16LE(p + 30) + cd.readUInt16LE(p + 32);
  }
  return -1;
}

/** SHA-256 of every file under dir by relative path, for checks (tests and the smoke stage). */
export async function treeDigest(dir) {
  const { createHash } = await import('node:crypto');
  const out = {};
  for (const e of await walkFolder(dir)) {
    if (e.dir) { out[e.rel] = 'dir'; continue; }
    const h = createHash('sha256');
    await pipeline(fs.createReadStream(e.abs), async function* (src) { for await (const c of src) h.update(c); });
    out[e.rel] = h.digest('hex');
  }
  return out;
}

// A reader for Kiwix ZIM files (openZIM format, major versions 5 and 6), written for HiveDesk from the public
// format description (https://wiki.openzim.org/wiki/ZIM_file_format). It reads the header, the MIME type list,
// the URL and title pointer lists, directory entries and clusters (uncompressed, zlib, xz or zstd) straight from
// the file with positional reads, so a 100 GB Wikipedia never has to fit in memory.
//
//   const zim = await openZim(file);
//   zim.searchTitles('Mitocondria', { limit: 10 })  -> [{ index, title, url, ns }]
//   await zim.article('C', 'Mitocondria')           -> { title, url, mime, content: Uint8Array } (redirects followed)
//   zim.close()
import fs from 'node:fs';
import zlib from 'node:zlib';
import { zstdDecompress } from './zstd.js';
import { xzDecompress } from './xz.js';

export const ZIM_MAGIC = 72173914;
const NO_PAGE = 0xffffffff;
const REDIRECT = 0xffff;
const LINKTARGET = 0xfffe;
const DELETED = 0xfffd;
const MAX_CLUSTER = 256 * 1024 * 1024;
const MAX_DIRENT = 4096;

export class ZimError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const nativeZstd = typeof zlib.zstdDecompressSync === 'function' ? zlib.zstdDecompressSync : null;

/**
 * Decompresses a cluster body by its compression type.
 * @param {number} type 0 or 1 none, 2 zlib, 3 bzip2, 4 xz, 5 zstd
 * @param {Uint8Array} data
 * @param {{ js?: boolean }} [o] js: always the plain JavaScript decoders (tests)
 */
export function decompressCluster(type, data, o = {}) {
  if (type === 0 || type === 1) return data;
  if (type === 2) return new Uint8Array(zlib.inflateSync(data));
  if (type === 4) return xzDecompress(data);
  if (type === 5) {
    if (nativeZstd && !o.js) { try { return new Uint8Array(nativeZstd(data)); } catch { /* the JavaScript decoder says what is wrong */ } }
    return zstdDecompress(data);
  }
  if (type === 3) throw new ZimError('unsupported', 'This ZIM file uses bzip2, which is not supported. Download a newer version of it.');
  throw new ZimError('corrupt', `Unknown cluster compression ${type}.`);
}

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * Opens a ZIM file.
 * @param {string} file
 * @param {{ clusterCache?: number, js?: boolean, scanLimit?: number }} [o]
 *   scanLimit: files with at most this many entries get a word search over every title (kept in memory)
 */
export async function openZim(file, o = {}) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    const read = async (pos, len) => {
      const buf = Buffer.alloc(len);
      let got = 0;
      while (got < len) {
        const { bytesRead } = await fh.read(buf, got, len - got, pos + got);
        if (!bytesRead) break;
        got += bytesRead;
      }
      if (got < len) throw new ZimError('corrupt', 'The ZIM file ends too early (an incomplete download?).');
      return buf;
    };
    const h = await read(0, 80);
    if (h.readUInt32LE(0) !== ZIM_MAGIC) throw new ZimError('not_zim', 'This is not a ZIM file.');
    const u64 = (b, at) => Number(b.readBigUInt64LE(at));
    const header = {
      major: h.readUInt16LE(4), minor: h.readUInt16LE(6), uuid: h.subarray(8, 24).toString('hex'),
      entryCount: h.readUInt32LE(24), clusterCount: h.readUInt32LE(28),
      urlPtrPos: u64(h, 32), titlePtrPos: u64(h, 40), clusterPtrPos: u64(h, 48), mimeListPos: u64(h, 56),
      mainPage: h.readUInt32LE(64), layoutPage: h.readUInt32LE(68), checksumPos: u64(h, 72)
    };
    if (header.major !== 5 && header.major !== 6) throw new ZimError('unsupported', `ZIM version ${header.major} is not supported.`);
    for (const k of ['urlPtrPos', 'clusterPtrPos', 'mimeListPos']) if (header[k] > size) throw new ZimError('corrupt', 'The ZIM file is damaged (a pointer past its end).');
    // MIME types: zero-terminated strings until an empty one
    const mimeBuf = await read(header.mimeListPos, Math.min(65536, size - header.mimeListPos));
    const mimes = [];
    for (let i = 0; i < mimeBuf.length;) {
      const end = mimeBuf.indexOf(0, i);
      if (end < 0 || end === i) break;
      mimes.push(mimeBuf.toString('utf8', i, end));
      i = end + 1;
    }
    const zim = new Zim(file, fh, size, header, mimes, read, o);
    await zim.init();
    return zim;
  } catch (err) {
    await fh.close().catch(() => {});
    throw err;
  }
}

class Zim {
  constructor(file, fh, size, header, mimes, read, o) {
    Object.assign(this, { file, fh, size, header, mimes, read, o });
    this.clusters = new Map(); // cluster number -> decompressed info (small LRU)
    this.dirents = new Map(); // entry index -> dirent (LRU)
    this.titles = null; // all titles of the content namespace for small files
  }

  async init() {
    // the content namespace: "C" since minor version 1 (2021 files), "A" before
    const c = await this.findByUrl('C', '', { prefix: true });
    this.contentNs = c != null || this.header.minor >= 1 ? 'C' : 'A';
    // the title order: the header list, or in newer files (no header list) the listing entries, the articles only
    // list (v1) first, the list of every entry (v0) otherwise
    this.titleCount = this.header.entryCount;
    if (!(this.header.titlePtrPos + this.header.entryCount * 4 <= this.size)) {
      let list = null;
      for (const name of ['listing/titleOrdered/v1', 'listing/titleOrdered/v0']) {
        const idx = await this.findByUrl('X', name);
        if (idx != null) { list = (await this.content(await this.entry(idx))).bytes; break; }
      }
      if (!list) throw new ZimError('corrupt', 'This ZIM file has no title index.');
      this.titleList = Buffer.from(list);
      this.titleCount = this.titleList.length >> 2;
    }
    this.meta = {};
    for (const k of ['Title', 'Description', 'Language', 'Creator', 'Publisher', 'Date', 'Name', 'Flavour', 'Source', 'License', 'Tags', 'Counter']) {
      try { const v = await this.metadata(k); if (v) this.meta[k] = v; } catch { /* optional */ }
    }
  }

  get entryCount() { return this.header.entryCount; }

  /** The directory entry at a URL index. */
  async entry(index) {
    if (!(index >= 0 && index < this.header.entryCount)) throw new ZimError('not_found', 'No such entry.');
    const hit = this.dirents.get(index);
    if (hit) return hit;
    const ptr = await this.read(this.header.urlPtrPos + index * 8, 8);
    const at = Number(ptr.readBigUInt64LE(0));
    const b = await this.read(at, Math.min(MAX_DIRENT, this.size - at));
    const mime = b.readUInt16LE(0);
    const ns = String.fromCharCode(b[3]);
    let p;
    const e = { index, ns, mime: mime < this.mimes.length ? this.mimes[mime] : null };
    if (mime === REDIRECT) { e.redirect = b.readUInt32LE(8); p = 12; } else if (mime === LINKTARGET || mime === DELETED) { p = 8; e.mime = null; } else {
      e.cluster = b.readUInt32LE(8);
      e.blob = b.readUInt32LE(12);
      p = 16;
    }
    const z1 = b.indexOf(0, p);
    const z2 = b.indexOf(0, z1 + 1);
    if (z1 < 0 || z2 < 0) throw new ZimError('corrupt', 'A directory entry is damaged.');
    e.url = b.toString('utf8', p, z1);
    e.title = b.toString('utf8', z1 + 1, z2) || e.url;
    if (this.dirents.size > 4000) this.dirents.delete(this.dirents.keys().next().value);
    this.dirents.set(index, e);
    return e;
  }

  /** The entry index at a position of the title list. */
  async titleAt(pos) {
    if (this.titleList) return this.titleList.readUInt32LE(pos * 4);
    const b = await this.read(this.header.titlePtrPos + pos * 4, 4);
    return b.readUInt32LE(0);
  }

  /**
   * Binary search over the URL list (sorted by namespace, then URL). Returns the index or null; with
   * prefix, the first entry whose URL starts with `url`.
   */
  async findByUrl(ns, url, { prefix = false } = {}) {
    const key = ns + url;
    let lo = 0;
    let hi = this.header.entryCount;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const e = await this.entry(mid);
      if (Buffer.compare(Buffer.from(e.ns + e.url), Buffer.from(key)) < 0) lo = mid + 1; else hi = mid;
    }
    if (lo >= this.header.entryCount) return null;
    const e = await this.entry(lo);
    if (e.ns !== ns) return null;
    if (prefix ? e.url.startsWith(url) : e.url === url) return lo;
    return null;
  }

  /** Entries whose title starts with `prefix` (exact case), from the title list. */
  async titlePrefix(ns, prefix, limit = 20) {
    const key = Buffer.from(ns + prefix);
    let lo = 0;
    let hi = this.titleCount;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const e = await this.entry(await this.titleAt(mid));
      if (Buffer.compare(Buffer.from(e.ns + e.title), key) < 0) lo = mid + 1; else hi = mid;
    }
    const out = [];
    for (let pos = lo; pos < this.titleCount && out.length < limit; pos++) {
      const e = await this.entry(await this.titleAt(pos));
      if (e.ns !== ns || !e.title.startsWith(prefix)) break;
      out.push(e);
    }
    return out;
  }

  /** Every article title of a small file, for the word search (loaded once). */
  async allTitles() {
    if (this.titles) return this.titles;
    const list = [];
    for (let pos = 0; pos < this.titleCount; pos++) {
      const e = await this.entry(await this.titleAt(pos));
      if (e.ns !== this.contentNs) continue;
      if (e.redirect == null && !/html/.test(e.mime || '')) continue;
      list.push({ index: e.index, title: e.title, url: e.url, ns: e.ns, mime: e.mime, ...(e.redirect != null ? { redirectTo: e.redirect } : {}), f: fold(e.title) });
    }
    this.dirents.clear();
    this.titles = list;
    return list;
  }

  /**
   * Title search: prefix matches (as typed, capitalized, every word capitalized) and, for files up to scanLimit
   * entries, every title that has all the words. Articles only (HTML pages and redirects to them).
   * @returns {Promise<Array<{ index: number, title: string, url: string }>>}
   */
  async searchTitles(query, { limit = 10 } = {}) {
    const q = String(query || '').trim().replace(/\s+/g, ' ');
    if (!q) return [];
    const seen = new Map();
    // a redirect ("Mitocondria") counts as the article it leads to ("Mitocôndria")
    const add = async (e) => {
      let t = e;
      if (e.redirect != null || e.redirectTo != null) { try { t = await this.entry(e.redirect ?? e.redirectTo); } catch { return; } }
      if (t.ns !== this.contentNs || (t.redirect == null && !/html/.test(t.mime || ''))) return;
      if (!seen.has(t.url) && seen.size < limit * 3) seen.set(t.url, { index: t.index, title: t.title, url: t.url });
    };
    const cap = (s) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
    const variants = [...new Set([q, cap(q), q.split(' ').map(cap).join(' '), q.toLocaleLowerCase(), cap(q.toLocaleLowerCase())])];
    for (const v of variants) for (const e of await this.titlePrefix(this.contentNs, v, limit)) if (e.redirect != null || /html/.test(e.mime || '')) await add(e);
    if (this.titleCount <= (this.o.scanLimit ?? 300_000) && seen.size < limit) {
      const words = fold(q).split(/[^a-z0-9À-￿]+/).filter(Boolean);
      for (const t of await this.allTitles()) {
        if (words.every((w) => t.f.includes(w))) await add(t);
        if (seen.size >= limit * 3) break;
      }
    }
    // exact title first, then titles that start with the query, then the shorter ones
    const fq = fold(q);
    return [...seen.values()].sort((a, b) => rank(a, fq) - rank(b, fq) || a.title.length - b.title.length).slice(0, limit);
  }

  /** The decompressed blobs of a cluster (cached, a few at a time). */
  async cluster(n) {
    if (this.clusters.has(n)) { const c = this.clusters.get(n); this.clusters.delete(n); this.clusters.set(n, c); return c; }
    if (!(n >= 0 && n < this.header.clusterCount)) throw new ZimError('corrupt', 'A cluster number is out of range.');
    const ptrs = await this.read(this.header.clusterPtrPos + n * 8, n + 1 < this.header.clusterCount ? 16 : 8);
    const start = Number(ptrs.readBigUInt64LE(0));
    const end = n + 1 < this.header.clusterCount ? Number(ptrs.readBigUInt64LE(8)) : (this.header.checksumPos || this.size);
    if (end <= start || end - start > MAX_CLUSTER) throw new ZimError('corrupt', 'A cluster is damaged.');
    const raw = await this.read(start, end - start);
    const info = raw[0];
    const data = decompressCluster(info & 0x0f, raw.subarray(1), { js: this.o.js });
    const ext = (info & 0x10) !== 0;
    const w = ext ? 8 : 4;
    const off = (i) => (ext ? Number(Buffer.from(data.buffer, data.byteOffset + i * 8, 8).readBigUInt64LE(0)) : (data[i * 4] | (data[i * 4 + 1] << 8) | (data[i * 4 + 2] << 16) | (data[i * 4 + 3] << 24)) >>> 0);
    const first = off(0);
    const count = first / w - 1;
    const c = { data, off, count };
    this.clusters.set(n, c);
    while (this.clusters.size > (this.o.clusterCache ?? 4)) this.clusters.delete(this.clusters.keys().next().value);
    return c;
  }

  /** The bytes of an entry (redirects followed, at most 8 hops). */
  async content(e) {
    let cur = e;
    for (let hop = 0; cur.redirect != null; hop++) {
      if (hop > 8) throw new ZimError('corrupt', 'Too many redirects.');
      cur = await this.entry(cur.redirect);
    }
    if (cur.cluster == null) throw new ZimError('not_found', 'This entry has no content.');
    const c = await this.cluster(cur.cluster);
    if (cur.blob >= c.count) throw new ZimError('corrupt', 'A blob number is out of range.');
    const a = c.off(cur.blob);
    const b = c.off(cur.blob + 1);
    if (b < a || b > c.data.length) throw new ZimError('corrupt', 'A blob is damaged.');
    return { entry: cur, bytes: c.data.subarray(a, b) };
  }

  /**
   * An article by namespace and URL, or by entry index.
   * @returns {Promise<{ index: number, title: string, url: string, mime: string, content: Uint8Array } | null>}
   */
  async article(ns, url) {
    const idx = typeof ns === 'number' ? ns : await this.findByUrl(ns, url);
    if (idx == null) return null;
    const { entry, bytes } = await this.content(await this.entry(idx));
    return { index: entry.index, title: entry.title, url: entry.url, ns: entry.ns, mime: entry.mime, content: bytes };
  }

  /** A metadata value (M/Title, M/Language...) as text, or null. */
  async metadata(name) {
    const idx = await this.findByUrl('M', name);
    if (idx == null) return null;
    const { bytes } = await this.content(await this.entry(idx));
    return Buffer.from(bytes).toString('utf8');
  }

  /** The main page entry, or null. */
  async mainPage() {
    if (this.header.mainPage !== NO_PAGE) return this.article(this.header.mainPage);
    const w = await this.findByUrl('W', 'mainPage');
    return w == null ? null : this.article(w);
  }

  close() { return this.fh.close().catch(() => {}); }
}

function rank(e, fq) {
  const f = fold(e.title);
  if (f === fq) return 0;
  if (f.startsWith(fq)) return 1;
  return 2;
}

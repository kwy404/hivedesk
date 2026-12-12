// A minimal ZIM writer for the tests (openZIM format 6): MIME list, URL and title pointer lists, directory entries
// (articles, redirects, metadata), clusters (uncompressed, zlib, or bytes compressed elsewhere for xz and zstd,
// with normal or extended offsets) and the MD5 checksum. Enough to build tiny valid files the reader must open.
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const COMP = { none: 1, zlib: 2, xz: 4, zstd: 5 };

/** The uncompressed body of a cluster: the offset table then the blobs. */
export function clusterBody(blobs, extended = false) {
  const w = extended ? 8 : 4;
  const head = Buffer.alloc((blobs.length + 1) * w);
  let at = head.length;
  for (let i = 0; i <= blobs.length; i++) {
    if (extended) head.writeBigUInt64LE(BigInt(at), i * w); else head.writeUInt32LE(at, i * w);
    if (i < blobs.length) at += blobs[i].length;
  }
  return Buffer.concat([head, ...blobs]);
}

/**
 * @param {{ entries: Array<{ ns: string, url: string, title?: string, mime?: string, content?: string|Buffer, redirect?: string }>,
 *   compression?: 'none'|'zlib'|'xz'|'zstd', compress?: (body: Buffer) => Buffer, perCluster?: number, extended?: boolean,
 *   mainPage?: string, minor?: number, titleListing?: boolean }} o
 *   titleListing: like newer files, no title list in the header but X/listing/titleOrdered/v1 (the articles)
 *   compress: makes the xz or zstd bytes of a cluster body (the tests read them from fixture files)
 * @returns {Buffer}
 */
export function writeZim(o) {
  const comp = o.compression || 'none';
  const pack = comp === 'none' ? (b) => b : comp === 'zlib' ? (b) => zlib.deflateSync(b) : o.compress;
  const list = o.titleListing ? [...o.entries, { ns: 'X', url: 'listing/titleOrdered/v1', mime: 'application/octet-stream+zimlisting', content: '' }] : o.entries;
  const entries = list.map((e) => ({ ...e, title: e.title || '', key: Buffer.from(e.ns + e.url) }))
    .sort((a, b) => Buffer.compare(a.key, b.key));
  const tkey = (e) => Buffer.from(e.ns + (e.title || e.url));
  if (o.titleListing) {
    const front = entries.map((e, i) => i).filter((i) => entries[i].ns === 'C' && entries[i].redirect == null && /html/.test(entries[i].mime || 'text/html'))
      .sort((a, b) => Buffer.compare(tkey(entries[a]), tkey(entries[b])));
    const buf = Buffer.alloc(front.length * 4);
    front.forEach((idx, i) => buf.writeUInt32LE(idx, i * 4));
    entries.find((e) => e.ns === 'X').content = buf;
  }
  const byUrl = new Map(entries.map((e, i) => [e.ns + e.url, i]));
  const mimes = [...new Set(entries.filter((e) => e.redirect == null).map((e) => e.mime || 'text/html'))];
  // clusters
  const per = o.perCluster || 3;
  const clusters = [];
  let cur = [];
  for (const e of entries) {
    if (e.redirect != null) continue;
    if (cur.length >= per) { clusters.push(cur); cur = []; }
    e.cluster = clusters.length;
    e.blob = cur.length;
    cur.push(Buffer.isBuffer(e.content) ? e.content : Buffer.from(String(e.content ?? '')));
  }
  if (cur.length) clusters.push(cur);
  const clusterBytes = clusters.map((blobs) => Buffer.concat([Buffer.of(COMP[comp] | (o.extended ? 0x10 : 0)), pack(clusterBody(blobs, o.extended))]));
  // directory entries
  const dirents = entries.map((e) => {
    const strings = Buffer.from(`${e.url}\0${e.title === e.url ? '' : e.title}\0`);
    if (e.redirect != null) {
      const b = Buffer.alloc(12);
      b.writeUInt16LE(0xffff, 0); b[2] = 0; b[3] = e.ns.charCodeAt(0); b.writeUInt32LE(0, 4);
      const target = byUrl.get(e.redirect);
      if (target == null) throw new Error(`redirect to a missing entry ${e.redirect}`);
      b.writeUInt32LE(target, 8);
      return Buffer.concat([b, strings]);
    }
    const b = Buffer.alloc(16);
    b.writeUInt16LE(mimes.indexOf(e.mime || 'text/html'), 0); b[2] = 0; b[3] = e.ns.charCodeAt(0); b.writeUInt32LE(0, 4);
    b.writeUInt32LE(e.cluster, 8); b.writeUInt32LE(e.blob, 12);
    return Buffer.concat([b, strings]);
  });
  const titleOrder = entries.map((e, i) => i).sort((a, b) => Buffer.compare(Buffer.from(entries[a].ns + (entries[a].title || entries[a].url)), Buffer.from(entries[b].ns + (entries[b].title || entries[b].url))));
  const mimeList = Buffer.from(mimes.map((m) => `${m}\0`).join('') + '\0');
  // layout
  const n = entries.length;
  const mimeListPos = 80;
  const urlPtrPos = mimeListPos + mimeList.length;
  const titlePtrPos = urlPtrPos + n * 8;
  let at = titlePtrPos + n * 4;
  const direntPos = dirents.map((d) => { const p = at; at += d.length; return p; });
  const clusterPtrPos = at;
  at += clusters.length * 8;
  const clusterPos = clusterBytes.map((c) => { const p = at; at += c.length; return p; });
  const checksumPos = at;
  const header = Buffer.alloc(80);
  header.writeUInt32LE(72173914, 0);
  header.writeUInt16LE(6, 4);
  header.writeUInt16LE(o.minor ?? 1, 6);
  crypto.createHash('md5').update('hivedesk-test').digest().copy(header, 8);
  header.writeUInt32LE(n, 24);
  header.writeUInt32LE(clusters.length, 28);
  header.writeBigUInt64LE(BigInt(urlPtrPos), 32);
  header.writeBigUInt64LE(o.titleListing ? 0xffffffffffffffffn : BigInt(titlePtrPos), 40);
  header.writeBigUInt64LE(BigInt(clusterPtrPos), 48);
  header.writeBigUInt64LE(BigInt(mimeListPos), 56);
  header.writeUInt32LE(o.mainPage ? byUrl.get(o.mainPage) : 0xffffffff, 64);
  header.writeUInt32LE(0xffffffff, 68);
  header.writeBigUInt64LE(BigInt(checksumPos), 72);
  const urlPtrs = Buffer.alloc(n * 8);
  direntPos.forEach((p, i) => urlPtrs.writeBigUInt64LE(BigInt(p), i * 8));
  const titlePtrs = Buffer.alloc(n * 4);
  titleOrder.forEach((idx, i) => titlePtrs.writeUInt32LE(idx, i * 4));
  const clusterPtrs = Buffer.alloc(clusters.length * 8);
  clusterPos.forEach((p, i) => clusterPtrs.writeBigUInt64LE(BigInt(p), i * 8));
  const body = Buffer.concat([header, mimeList, urlPtrs, titlePtrs, ...dirents, clusterPtrs, ...clusterBytes]);
  return Buffer.concat([body, crypto.createHash('md5').update(body).digest()]);
}

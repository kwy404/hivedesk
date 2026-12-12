// Files sent between the phone and this computer ("Send to the computer" / "Send to the phone"). Both
// directions go through this box on the computer, in parts small enough for the phone's encrypted session:
//   begin { name, mime, size, sha256, to }  -> { fileId, chunk }
//   chunk { fileId, index, data (base64) }  -> { received }
//   end   { fileId }                        -> the entry, once the size and SHA-256 match
//   list  { to }                            -> entries waiting for (or delivered to) that side
//   read  { fileId, offset, length }        -> { data (base64), done }
//   done  { fileId }                        -> marks it delivered
// Files live in <home>/sync/files/<fileId>/<name> with meta.json; the oldest go once there are more than
// `keep` or they pass `maxBytes` in all. Nothing leaves this computer except to the paired phone that asks.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const FILE_LIMITS = Object.freeze({ size: 512 * 2 ** 20, chunk: 192 * 1024, keep: 200, maxBytes: 4 * 2 ** 30, open: 8 });
const ID = /^sf_[a-f0-9]{16}$/;
const SIDES = new Set(['pc', 'phone']);

const fail = (code, message) => Object.assign(new Error(message), { code });

/** A file name safe on every system, keeping the extension. */
export function safeName(name) {
  const base = String(name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]+/g, '_').replace(/^\.+/, '').trim();
  const s = base.slice(-120) || 'file';
  return /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(s) ? `_${s}` : s;
}

/**
 * @param {{ dir: string, now?: () => number, keep?: number, maxBytes?: number, onChange?: (e: any) => void }} o
 */
export function createFileBox(o) {
  const now = o.now || (() => Date.now());
  const keep = o.keep ?? FILE_LIMITS.keep;
  const maxBytes = o.maxBytes ?? FILE_LIMITS.maxBytes;
  const open = new Map(); // fileId -> { meta, hash, received, next }
  fs.mkdirSync(o.dir, { recursive: true });

  const metaPath = (id) => path.join(o.dir, id, 'meta.json');
  const readMeta = (id) => { try { return JSON.parse(fs.readFileSync(metaPath(id), 'utf8')); } catch { return null; } };
  const writeMeta = (m) => fs.writeFileSync(metaPath(m.fileId), JSON.stringify(m));
  const view = (m) => ({ fileId: m.fileId, name: m.name, mime: m.mime, size: m.size, sha256: m.sha256, from: m.from, to: m.to, at: m.at, delivered: !!m.delivered });

  function all() {
    let ids = [];
    try { ids = fs.readdirSync(o.dir).filter((n) => ID.test(n)); } catch { return []; }
    return ids.map(readMeta).filter((m) => m && m.complete).sort((a, b) => b.at - a.at);
  }

  function prune() {
    const list = all();
    let total = 0;
    list.forEach((m, i) => {
      total += m.size;
      if (i >= keep || total > maxBytes) fs.rmSync(path.join(o.dir, m.fileId), { recursive: true, force: true });
    });
  }

  function begin(d = {}, from = 'pc') {
    const to = d.to === 'pc' ? 'pc' : d.to === 'phone' ? 'phone' : from === 'phone' ? 'pc' : 'phone';
    if (!SIDES.has(from) || to === from) throw fail('bad_request', 'a file goes from one device to the other');
    const size = Number(d.size);
    if (!Number.isInteger(size) || size < 0) throw fail('bad_request', 'size is required');
    if (size > FILE_LIMITS.size) throw fail('too_large', `files up to ${FILE_LIMITS.size / 2 ** 20} MB can be sent`);
    const sha256 = String(d.sha256 || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw fail('bad_request', 'sha256 is required');
    if (open.size >= FILE_LIMITS.open) {
      // The oldest unfinished transfer gives way.
      const [first] = open.keys();
      abort(first);
    }
    const fileId = `sf_${crypto.randomBytes(8).toString('hex')}`;
    const name = safeName(d.name);
    const mime = typeof d.mime === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(d.mime) ? d.mime : 'application/octet-stream';
    fs.mkdirSync(path.join(o.dir, fileId), { recursive: true });
    const meta = { fileId, name, mime, size, sha256, from, to, at: now(), complete: false, delivered: false };
    writeMeta(meta);
    fs.writeFileSync(path.join(o.dir, fileId, name), Buffer.alloc(0));
    open.set(fileId, { meta, hash: crypto.createHash('sha256'), received: 0, next: 0 });
    return { fileId, chunk: FILE_LIMITS.chunk };
  }

  function chunk(d = {}) {
    const fileId = String(d.fileId || '');
    const t = open.get(fileId);
    if (!t) throw fail('not_found', 'no such transfer (it may have expired); send the file again');
    const index = Number(d.index);
    if (index !== t.next) throw fail('bad_request', `expected part ${t.next}`);
    if (typeof d.data !== 'string') throw fail('bad_request', 'data is required');
    const buf = Buffer.from(d.data, 'base64');
    if (buf.length > FILE_LIMITS.chunk || t.received + buf.length > t.meta.size) { abort(fileId); throw fail('too_large', 'more data than announced'); }
    fs.appendFileSync(path.join(o.dir, fileId, t.meta.name), buf);
    t.hash.update(buf);
    t.received += buf.length;
    t.next += 1;
    return { received: t.received };
  }

  function end(d = {}) {
    const fileId = String(d.fileId || '');
    const t = open.get(fileId);
    if (!t) throw fail('not_found', 'no such transfer');
    open.delete(fileId);
    const sha = t.hash.digest('hex');
    if (t.received !== t.meta.size || sha !== t.meta.sha256) {
      fs.rmSync(path.join(o.dir, fileId), { recursive: true, force: true });
      throw fail('bad_checksum', 'the file arrived damaged; send it again');
    }
    const meta = { ...t.meta, complete: true, at: now() };
    writeMeta(meta);
    prune();
    o.onChange?.({ type: 'file', file: view(meta) });
    return view(meta);
  }

  function abort(fileId) {
    const t = open.get(fileId);
    if (!t) return false;
    open.delete(fileId);
    fs.rmSync(path.join(o.dir, fileId), { recursive: true, force: true });
    return true;
  }

  const get = (fileId) => {
    if (!ID.test(String(fileId || ''))) return null;
    const m = readMeta(fileId);
    return m && m.complete ? m : null;
  };

  return {
    dir: o.dir,
    begin,
    chunk,
    end,
    abort,
    /** Complete files, newest first; `to` filters by the side they were sent to. */
    list(d = {}) {
      const to = SIDES.has(d.to) ? d.to : null;
      return all().filter((m) => !to || m.to === to).map(view);
    },
    get: (fileId) => { const m = get(fileId); return m ? view(m) : null; },
    /** The file's path on this computer (for the window's download link). */
    pathOf(fileId) { const m = get(fileId); return m ? path.join(o.dir, m.fileId, m.name) : null; },
    read(d = {}) {
      const m = get(d.fileId);
      if (!m) throw fail('not_found', 'no such file');
      const offset = Math.max(0, Number(d.offset) || 0);
      const length = Math.min(FILE_LIMITS.chunk, Math.max(1, Number(d.length) || FILE_LIMITS.chunk));
      if (offset > m.size) throw fail('bad_request', 'offset is past the end');
      const fd = fs.openSync(path.join(o.dir, m.fileId, m.name), 'r');
      try {
        const buf = Buffer.alloc(Math.min(length, m.size - offset));
        const n = buf.length ? fs.readSync(fd, buf, 0, buf.length, offset) : 0;
        return { fileId: m.fileId, offset, data: buf.subarray(0, n).toString('base64'), done: offset + n >= m.size, size: m.size };
      } finally {
        fs.closeSync(fd);
      }
    },
    done(d = {}) {
      const m = get(d.fileId);
      if (!m) throw fail('not_found', 'no such file');
      if (!m.delivered) { m.delivered = true; writeMeta(m); o.onChange?.({ type: 'delivered', file: view(m) }); }
      return view(m);
    },
    remove(d = {}) {
      const m = get(d.fileId);
      if (!m) return { removed: false };
      fs.rmSync(path.join(o.dir, m.fileId), { recursive: true, force: true });
      return { removed: true };
    }
  };
}

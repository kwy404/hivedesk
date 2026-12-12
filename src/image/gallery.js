// The picture gallery: every result is <home>/images/<id>.png with <id>.json next to it (prompt, seed, size,
// model, time). Uploaded pictures the user edits are kept the same way, marked fromPhoto, so the content
// check of every later edit knows a real photo is the input.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ID_RE = /^img_[a-z0-9]{6,40}$/;
export const validId = (id) => typeof id === 'string' && ID_RE.test(id);

export function newId(prefix = 'img') {
  return `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(5).toString('hex')}`;
}

/** Fields a gallery record keeps (anything else in a metadata object is dropped). */
const FIELDS = ['id', 'kind', 'mode', 'prompt', 'negative', 'seed', 'width', 'height', 'steps', 'cfg', 'strength', 'model', 'modelName', 'parent', 'fromPhoto', 'ms', 'createdAt', 'bytes', 'grow', 'refs', 'words', 'editKind', 'route', 'region'];

export class Gallery {
  /** @param {string} home */
  constructor(home) {
    this.dir = path.join(home, 'images');
    this.tmp = path.join(this.dir, 'tmp');
  }

  ensure() {
    fs.mkdirSync(this.tmp, { recursive: true });
    return this;
  }

  filePath(id) {
    if (!validId(id)) return null;
    const f = path.join(this.dir, `${id}.png`);
    return fs.existsSync(f) ? f : null;
  }

  get(id) {
    if (!validId(id)) return null;
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, `${id}.json`), 'utf8')); } catch { return null; }
  }

  /**
   * Moves a finished PNG into the gallery and writes its metadata.
   * @param {string} id
   * @param {string | Buffer} png a file path to move, or the bytes
   * @param {object} meta
   */
  add(id, png, meta) {
    if (!validId(id)) throw Object.assign(new Error('bad picture id'), { code: 'bad_request' });
    this.ensure();
    const target = path.join(this.dir, `${id}.png`);
    if (Buffer.isBuffer(png)) fs.writeFileSync(target, png);
    else {
      try { fs.renameSync(png, target); } catch { fs.copyFileSync(png, target); fs.rmSync(png, { force: true }); }
    }
    const rec = { id, kind: 'image', createdAt: new Date().toISOString() };
    for (const k of FIELDS) if (meta[k] !== undefined && k !== 'id') rec[k] = meta[k];
    rec.bytes = fs.statSync(target).size;
    fs.writeFileSync(path.join(this.dir, `${id}.json`), JSON.stringify(rec, null, 1) + '\n');
    return rec;
  }

  /** Newest first. */
  list({ limit = 60, offset = 0, includeUploads = false } = {}) {
    let names = [];
    try { names = fs.readdirSync(this.dir).filter((n) => n.endsWith('.json') && validId(n.slice(0, -5))); } catch { return { items: [], total: 0 }; }
    const items = [];
    for (const n of names) {
      const rec = this.get(n.slice(0, -5));
      if (!rec || (!includeUploads && rec.mode === 'upload')) continue;
      if (!fs.existsSync(path.join(this.dir, `${rec.id}.png`))) continue;
      items.push(rec);
    }
    items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    const lim = Math.max(1, Math.min(500, Number(limit) || 60));
    const off = Math.max(0, Number(offset) || 0);
    return { items: items.slice(off, off + lim), total: items.length };
  }

  remove(id) {
    if (!validId(id)) return false;
    let had = false;
    for (const ext of ['png', 'json']) {
      const f = path.join(this.dir, `${id}.${ext}`);
      if (fs.existsSync(f)) { fs.rmSync(f, { force: true }); had = true; }
    }
    return had;
  }

  clearTmp() {
    try { fs.rmSync(this.tmp, { recursive: true, force: true }); } catch { /* in use */ }
  }
}

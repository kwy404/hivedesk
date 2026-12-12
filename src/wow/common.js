// Shared parts of the wow features: the error type, ids, a folder per item under <home>/wow/<kind>/<id>/ with an
// item.json written atomically, plain-text sources cut into numbered excerpts, and the word overlap used to check
// that a line really comes from the person's files (the citation check of the podcast and the course).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export class WowError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

export const str = (v, max = 4000) => String(v ?? '').slice(0, max);
export const newId = (prefix) => `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
const ID = /^[a-z]{2,4}_[a-z0-9]{6,40}$/;

/** A folder of items, one sub folder each with item.json. */
export function itemStore(home, kind, prefix) {
  const dir = path.join(home, 'wow', kind);
  const folder = (id) => path.join(dir, id);
  const ok = (id) => ID.test(String(id || '')) && String(id).startsWith(`${prefix}_`);
  return {
    dir, folder,
    file: (id, name) => path.join(folder(id), name),
    create(data = {}) {
      const item = { id: newId(prefix), created: Date.now(), ...data };
      this.save(item);
      return item;
    },
    get(id) {
      if (!ok(id)) return null;
      try { return JSON.parse(fs.readFileSync(path.join(folder(id), 'item.json'), 'utf8')); } catch { return null; }
    },
    save(item) {
      fs.mkdirSync(folder(item.id), { recursive: true });
      const f = path.join(folder(item.id), 'item.json');
      fs.writeFileSync(`${f}.tmp`, JSON.stringify(item));
      fs.renameSync(`${f}.tmp`, f);
      return item;
    },
    list() {
      let names = [];
      try { names = fs.readdirSync(dir); } catch { return []; }
      return names.map((n) => this.get(n)).filter(Boolean).sort((a, b) => b.created - a.created);
    },
    remove(id) {
      if (!ok(id)) return false;
      fs.rmSync(folder(id), { recursive: true, force: true });
      return true;
    }
  };
}

/** Words of a text for overlap checks: lower case, no accents, 4 letters or more. */
export function words(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || [];
}

/** Share of the words of `line` that appear in `source` (0..1). */
export function overlap(line, source) {
  const a = words(line);
  if (!a.length) return 0;
  const b = new Set(Array.isArray(source) ? source : words(source));
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n / a.length;
}

/**
 * Sources cut into numbered excerpts of about `size` characters at sentence ends.
 * @param {Array<{ name: string, text: string }>} sources
 * @returns {Array<{ n: number, source: string, text: string }>}
 */
export function excerpts(sources, size = 700, max = 400) {
  const out = [];
  for (const s of sources) {
    const text = String(s.text || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim();
    if (!text) continue;
    const sentences = text.split(/(?<=[.!?。])\s+|\n{2,}/).map((x) => x.trim()).filter(Boolean);
    let cur = '';
    const push = () => { if (cur.trim()) out.push({ n: out.length + 1, source: str(s.name, 200) || 'text', text: cur.trim() }); cur = ''; };
    for (const sen of sentences) {
      if (cur && cur.length + sen.length > size) push();
      cur += (cur ? ' ' : '') + sen.slice(0, size * 2);
      if (out.length >= max) break;
    }
    push();
    if (out.length >= max) break;
  }
  return out.slice(0, max);
}

/**
 * Citations of each line checked against the excerpts: a cited number must exist and share words with the
 * line; a line the model left without a valid citation gets the excerpt it overlaps most (when it overlaps
 * enough). `grounded` is false for a line that matches no excerpt: the UI says so instead of hiding it.
 */
export function ground(lines, list, minShare = 0.2) {
  const byN = new Map(list.map((e) => [e.n, { ...e, w: words(e.text) }]));
  return lines.map((l) => {
    const said = (Array.isArray(l.cites) ? l.cites : []).map(Number).filter((n) => byN.has(n));
    const valid = said.filter((n) => overlap(l.text, byN.get(n).w) >= minShare / 2);
    let cites = valid;
    if (!cites.length) {
      let best = 0;
      let bestN = 0;
      for (const e of byN.values()) { const o = overlap(l.text, e.w); if (o > best) { best = o; bestN = e.n; } }
      cites = best >= minShare ? [bestN] : [];
    }
    return { ...l, cites: [...new Set(cites)].slice(0, 4), grounded: cites.length > 0 };
  });
}

/** The excerpts most related to a question (word overlap), best first. */
export function related(question, list, k = 4) {
  const q = new Set(words(question));
  return list.map((e) => {
    const w = words(e.text);
    let n = 0;
    for (const x of w) if (q.has(x)) n++;
    return { e, s: n / Math.sqrt(w.length + 1) };
  }).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.e);
}

/** The JSON object in a model answer (a fenced block, text around it, a think block before it). */
export function parseJson(text) {
  let s = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1];
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

/** Reads a request body up to `limit` bytes. */
export function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers?.['content-length']) > limit) { req.resume(); reject(new WowError('too_large', 'the file is too large')); return; }
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > limit) { over = true; chunks.length = 0; reject(new WowError('too_large', 'the file is too large')); return; }
      chunks.push(c);
    });
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

export function sendJson(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}

export function sendFile(res, file, mime, download = '') {
  let st;
  try { st = fs.statSync(file); } catch { sendJson(res, 404, { error: { code: 'not_found' } }); return; }
  res.writeHead(200, { 'content-type': mime, 'content-length': st.size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...(download ? { 'content-disposition': `attachment; filename="${download.replace(/[^\w.-]+/g, '_')}"` } : {}) });
  fs.createReadStream(file).pipe(res);
}

export const STATUS = { bad_request: 400, not_found: 404, conflict: 409, needs_install: 409, too_large: 413, forbidden: 403, refused: 422 };

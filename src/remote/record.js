// Session recording to a local file (owner goal: "session recording to a local file"). The viewer's window
// records what it shows (MediaRecorder on the remote video, WebM, ui/remote/record.js) and streams the pieces
// here; the file is written under <home>/remote/recordings and nowhere else. The host is told that the
// session is being recorded (desk.setRecording: its banner says so). Only a granted, live view may be
// recorded, and only the person at this computer starts, stops or removes a recording.
//   begin({ sessionId, name, mime }) -> { id, file }
//   append(id, bytes)                 in order; at most MAX_BYTES per file
//   end(id)                           -> { id, path, bytes, mime, seconds, valid }
//   list(), remove(id), path(id)
// valid: the first bytes are a WebM (EBML) or MP4 (ftyp) header, checked when the recording ends.

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { safeName } from './transfer.js';

export const MAX_BYTES = 4 * 1024 ** 3;
export const MAX_OPEN = 4;
export const MIMES = { 'video/webm': '.webm', 'video/mp4': '.mp4' };

const err = (code, message) => Object.assign(new Error(message), { code });

/** What a file starts with: 'webm' (EBML header with the webm doc type), 'mp4' (an ftyp box) or null. */
export function videoKind(head) {
  const b = Buffer.isBuffer(head) ? head : Buffer.from(head || []);
  if (b.length >= 4 && b.readUInt32BE(0) === 0x1a45dfa3) {
    // the DocType element (0x4282) names the format inside the EBML header
    const i = b.indexOf(Buffer.from([0x42, 0x82]));
    if (i > 0 && i < 64) {
      const len = b[i + 2] & 0x7f;
      const doc = b.toString('latin1', i + 3, i + 3 + len);
      return doc === 'webm' ? 'webm' : doc === 'matroska' ? 'matroska' : null;
    }
    return null;
  }
  if (b.length >= 12 && b.toString('latin1', 4, 8) === 'ftyp') return 'mp4';
  return null;
}

/** Checks a whole WebM file: EBML header, then a Segment (0x18538067) that holds at least one Cluster (0x1F43B675). */
export function checkWebm(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf || []);
  if (videoKind(b) !== 'webm') return { ok: false, error: 'no WebM (EBML) header' };
  const seg = b.indexOf(Buffer.from([0x18, 0x53, 0x80, 0x67]));
  if (seg < 0) return { ok: false, error: 'no Segment element' };
  const tracks = b.indexOf(Buffer.from([0x16, 0x54, 0xae, 0x6b]), seg);
  const cluster = b.indexOf(Buffer.from([0x1f, 0x43, 0xb6, 0x75]), seg);
  if (tracks < 0) return { ok: false, error: 'no Tracks element' };
  if (cluster < 0) return { ok: false, error: 'no Cluster (no video frames)' };
  return { ok: true, bytes: b.length, segment: seg, tracks, cluster };
}

export class Recordings {
  /** @param {{ dir: string, now?: () => number, allowed?: (sessionId: string) => ({ name: string } | null) }} o */
  constructor({ dir, now = () => Date.now(), allowed = () => null }) {
    this.dir = dir;
    this.now = now;
    this.allowed = allowed;
    this.open = new Map();
  }

  async begin({ sessionId, mime = 'video/webm' } = {}) {
    const sid = String(sessionId || '');
    const who = this.allowed(sid);
    if (!who) throw err('forbidden', 'only a live remote screen session can be recorded');
    const type = String(mime).split(';')[0].trim().toLowerCase();
    if (!MIMES[type]) throw err('bad_request', 'recordings are WebM or MP4 video');
    if (this.open.size >= MAX_OPEN) throw err('conflict', 'too many recordings at once');
    await fsp.mkdir(this.dir, { recursive: true });
    const stamp = new Date(this.now()).toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const base = safeName(`remote-${stamp}-${who.name || 'peer'}`).slice(0, 100);
    let file = path.join(this.dir, `${base}${MIMES[type]}`);
    for (let i = 1; fs.existsSync(file) && i < 1000; i++) file = path.join(this.dir, `${base} (${i})${MIMES[type]}`);
    const id = `rec_${crypto.randomBytes(6).toString('hex')}`;
    const fh = await fsp.open(file, 'wx', 0o600);
    this.open.set(id, { id, sessionId: sid, file, fh, bytes: 0, mime: type, startedAt: this.now(), chain: Promise.resolve() });
    return { id, file, name: path.basename(file) };
  }

  /** Appends one piece, in arrival order. */
  append(id, bytes) {
    const r = this.open.get(String(id));
    if (!r) return Promise.reject(err('not_found', 'no such recording'));
    const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
    if (r.bytes + buf.length > MAX_BYTES) return Promise.reject(err('too_large', 'the recording reached its size limit'));
    r.bytes += buf.length;
    r.chain = r.chain.then(() => r.fh.write(buf, 0, buf.length, null));
    return r.chain.then(() => ({ bytes: r.bytes }));
  }

  async end(id) {
    const r = this.open.get(String(id));
    if (!r) throw err('not_found', 'no such recording');
    this.open.delete(r.id);
    await r.chain.catch(() => {});
    await r.fh.close().catch(() => {});
    const head = Buffer.alloc(64);
    let n = 0;
    try { const fd = fs.openSync(r.file, 'r'); n = fs.readSync(fd, head, 0, 64, 0); fs.closeSync(fd); } catch { n = 0; }
    const kind = videoKind(head.subarray(0, n));
    if (!r.bytes) { await fsp.rm(r.file, { force: true }).catch(() => {}); return { id: r.id, path: null, bytes: 0, mime: r.mime, valid: false }; }
    return { id: r.id, path: r.file, name: path.basename(r.file), bytes: r.bytes, mime: r.mime, seconds: Math.round((this.now() - r.startedAt) / 1000), valid: kind === 'webm' || kind === 'mp4' };
  }

  async list() {
    let names = [];
    try { names = await fsp.readdir(this.dir); } catch { return []; }
    const busy = new Set([...this.open.values()].map((r) => path.basename(r.file)));
    const out = [];
    for (const n of names) {
      if (!/\.(webm|mp4)$/i.test(n)) continue;
      const st = await fsp.stat(path.join(this.dir, n)).catch(() => null);
      if (st?.isFile()) out.push({ name: n, bytes: st.size, at: st.mtimeMs, recording: busy.has(n) });
    }
    return out.sort((a, b) => b.at - a.at).slice(0, 200);
  }

  /** The path of a finished recording by its file name (no folders), or null. */
  path(name) {
    const n = String(name || '');
    if (!n || n !== path.basename(n) || !/\.(webm|mp4)$/i.test(n)) return null;
    const p = path.join(this.dir, n);
    return fs.existsSync(p) ? p : null;
  }

  async remove(name) {
    const p = this.path(name);
    if (!p) throw err('not_found', 'no such recording');
    if ([...this.open.values()].some((r) => r.file === p)) throw err('conflict', 'that recording is still running');
    await fsp.rm(p, { force: true });
    return { removed: true };
  }

  async close() {
    for (const id of [...this.open.keys()]) await this.end(id).catch(() => {});
  }
}

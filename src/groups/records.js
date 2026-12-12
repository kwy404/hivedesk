// Group chat records: what a group is made of, kept the same on every member's computer.
// A record is one message, picture or file, a join or leave notice, or an answer of someone's local model.
// Each one is signed by its author's p2p identity (Ed25519, src/p2p/identity.js) and, on the wire, sealed
// with the group key (ChaCha20-Poly1305, src/p2p/primitives.js), so a member who forwards it can neither read
// it without being in the group nor change it.
//
// Merge rule (the same everywhere): one record per id; the copy with the larger `u` (update stamp) wins,
// ties broken by the signature text, so every member ends with the same history and never a duplicate.
// Members are folded from the join and leave records in order.

import crypto from 'node:crypto';
import { canonical, b64u, fromB64u } from '../p2p/encoding.js';
import { seal, open, sign, verify } from '../p2p/primitives.js';
import { peerIdOf, isPeerId } from '../p2p/identity.js';

export const KINDS = Object.freeze(['create', 'text', 'file', 'join', 'leave', 'ai']);
export const LIMITS = Object.freeze({ text: 8000, name: 60, fileName: 160, fileBytes: 50 * 1024 * 1024, records: 5000 });

const ID_RE = /^gm_[0-9a-f]{16}$/;
const GROUP_RE = /^gr_[0-9a-f]{16}$/;
const FILE_RE = /^gf_[0-9a-f]{16}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const MIME_RE = /^[\w.+-]{1,60}\/[\w.+-]{1,80}$/;

export const newId = (p) => `${p}_${crypto.randomBytes(8).toString('hex')}`;
export const isGroupId = (s) => typeof s === 'string' && GROUP_RE.test(s);
export const isFileId = (s) => typeof s === 'string' && FILE_RE.test(s);
export const isRecordId = (s) => typeof s === 'string' && ID_RE.test(s);

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
/** A display name: one line, no control characters, at most 60 characters. */
export function cleanName(v, fallback = 'friend') {
  const s = str(v, 200).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LIMITS.name);
  return s || fallback;
}
/** A file name with no path parts. */
export function cleanFileName(v) {
  const s = str(v, 400).replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_').trim().slice(-LIMITS.fileName);
  return s && s !== '.' && s !== '..' ? s : 'file';
}

/** The fields of a record that are signed, in a fixed shape. Unknown fields are dropped. */
function body(r) {
  const out = { id: r.id, g: r.g, kind: r.kind, from: r.from, pk: r.pk, name: r.name, ts: r.ts, u: r.u };
  if (r.text) out.text = r.text;
  if (r.re) out.re = r.re;
  if (r.deleted) out.deleted = true;
  if (r.file) out.file = { fileId: r.file.fileId, name: r.file.name, mime: r.file.mime, size: r.file.size, sha256: r.file.sha256 };
  if (r.member) out.member = { peerId: r.member.peerId, pk: r.member.pk, name: r.member.name, ...(r.member.lan ? { lan: r.member.lan } : {}) };
  if (r.group) out.group = { name: r.group.name };
  return out;
}

/**
 * Checks a record that came from anywhere. Returns a clean copy, or null when anything is off:
 * a bad shape, an author whose key does not match its PeerId, or a bad signature.
 */
export function readRecord(raw, g) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isRecordId(raw.id) || raw.g !== g || !KINDS.includes(raw.kind) || !isPeerId(raw.from)) return null;
  if (!Number.isFinite(raw.ts) || !Number.isFinite(raw.u) || raw.u < raw.ts - 1) return null;
  let pk;
  try { pk = fromB64u(raw.pk, 32); } catch { return null; }
  if (peerIdOf(pk) !== raw.from) return null;
  const r = { id: raw.id, g, kind: raw.kind, from: raw.from, pk: raw.pk, name: cleanName(raw.name), ts: Math.round(raw.ts), u: Math.round(raw.u) };
  if (raw.name !== r.name) return null;
  if (typeof raw.text === 'string') { if (raw.text.length > LIMITS.text) return null; r.text = raw.text; }
  if (raw.re !== undefined) { if (!isRecordId(raw.re)) return null; r.re = raw.re; }
  if (raw.deleted === true) r.deleted = true;
  if (raw.file) {
    const f = raw.file;
    if (!isFileId(f.fileId) || !SHA_RE.test(f.sha256 || '') || !Number.isInteger(f.size) || f.size < 0 || f.size > LIMITS.fileBytes) return null;
    if (typeof f.mime !== 'string' || !MIME_RE.test(f.mime) || cleanFileName(f.name) !== f.name) return null;
    r.file = { fileId: f.fileId, name: f.name, mime: f.mime, size: f.size, sha256: f.sha256 };
  }
  if (raw.member) {
    const m = raw.member;
    let mpk;
    try { mpk = fromB64u(m.pk, 32); } catch { return null; }
    if (!isPeerId(m.peerId) || peerIdOf(mpk) !== m.peerId || cleanName(m.name) !== m.name) return null;
    r.member = { peerId: m.peerId, pk: m.pk, name: m.name };
    if (m.lan !== undefined) { if (typeof m.lan !== 'string' || !/^[\w.:[\]-]{3,80}$/.test(m.lan)) return null; r.member.lan = m.lan; }
  }
  if (raw.group) r.group = { name: cleanName(raw.group.name, 'Group') };
  if (r.kind === 'file' && !r.file && !r.deleted) return null;
  if ((r.kind === 'join' || r.kind === 'leave') && !r.member) return null;
  if (typeof raw.sig !== 'string') return null;
  let sig;
  try { sig = fromB64u(raw.sig, 64); } catch { return null; }
  if (!verify(pk, sig, canonical(body(r)))) return null;
  r.sig = raw.sig;
  return r;
}

/** Signs a record with this computer's identity ({ peerId, publicKey, sign() } from src/p2p/identity.js). */
export function signRecord(identity, fields) {
  const r = { ...fields, from: identity.peerId, pk: identity.publicKey };
  r.name = cleanName(r.name);
  const b = body(r);
  return { ...b, sig: b64u(identity.sign(canonical(b))) };
}

/** True when record a should replace record b (same id). */
export function newer(a, b) {
  if (!b) return true;
  if (a.u !== b.u) return a.u > b.u;
  return a.sig > b.sig;
}

/** Order of a history: by the author's time, then by id, so every member shows the same order. */
export const byTime = (a, b) => a.ts - b.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Merges incoming records into a map (id -> record). Returns the records that changed the map.
 * @param {Map<string, any>} map
 * @param {any[]} incoming clean records (readRecord)
 */
export function mergeInto(map, incoming) {
  const changed = [];
  for (const r of incoming) {
    if (!r) continue;
    if (newer(r, map.get(r.id))) {
      map.set(r.id, r);
      changed.push(r);
    }
  }
  return changed;
}

/**
 * The members of a group from its history: who joined (and was let in by a member), minus who left after.
 * Returns Map(peerId -> { peerId, pk, name, since, left, lan? }).
 */
export function membersOf(records) {
  const out = new Map();
  for (const r of [...records].sort(byTime)) {
    if (r.deleted) continue;
    if (r.kind === 'create') out.set(r.from, { peerId: r.from, pk: r.pk, name: r.name, since: r.ts, left: false });
    else if (r.kind === 'join' && r.member) out.set(r.member.peerId, { peerId: r.member.peerId, pk: r.member.pk, name: r.member.name, since: r.ts, left: false, ...(r.member.lan ? { lan: r.member.lan } : {}) });
    else if (r.kind === 'leave' && r.member && r.from === r.member.peerId) {
      const m = out.get(r.member.peerId);
      if (m) m.left = true;
    }
  }
  // A name a member used later wins (they may rename their profile).
  for (const r of [...records].sort(byTime)) {
    const m = out.get(r.from);
    if (m && r.kind !== 'join') m.name = r.name;
  }
  return out;
}

// ---- the group key: records travel sealed ----

/** Seals one record for the wire: { id, u, n, c } (nonce and ciphertext in base64url). */
export function sealRecord(key, r) {
  const nonce = crypto.randomBytes(12);
  return { id: r.id, u: r.u, n: b64u(nonce), c: b64u(seal(key, nonce, Buffer.from(JSON.stringify(r)), Buffer.from(r.g))) };
}

/** Opens and checks one sealed record; null when it does not open or does not check. */
export function openRecord(key, g, item) {
  try {
    if (!item || typeof item.c !== 'string' || typeof item.n !== 'string') return null;
    const plain = open(key, fromB64u(item.n, 12), fromB64u(item.c), Buffer.from(g));
    const r = readRecord(JSON.parse(plain.toString('utf8')), g);
    return r && r.id === item.id ? r : null;
  } catch {
    return null;
  }
}

/** Seals a piece of a file with the group key; the file id and the index are bound to it. */
export function sealPart(key, g, fileId, i, bytes) {
  const nonce = crypto.randomBytes(12);
  return { n: b64u(nonce), c: b64u(seal(key, nonce, bytes, Buffer.from(`${g}|${fileId}|${i}`))) };
}

export function openPart(key, g, fileId, i, part) {
  return open(key, fromB64u(part.n, 12), fromB64u(part.c), Buffer.from(`${g}|${fileId}|${i}`));
}

/** The ticket a joiner shows after pairing: proves it holds the words of a group invite, without sending them. */
export function ticketOf(words) {
  return crypto.createHash('sha256').update(`hivedesk group ticket v1|${words.join(' ')}`).digest('hex');
}

export const sha256Hex = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

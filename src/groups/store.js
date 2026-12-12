// Where a member keeps their groups, on their own computer only:
//   <home>/groups/<groupId>/group.json   { v, id, name, key, createdAt, left, addrs, records }
//   <home>/groups/<groupId>/files/<fileId>   the pictures and files, checked by SHA-256
// The key never leaves this file except inside an encrypted p2p session to a new member.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { b64u, fromB64u } from '../p2p/encoding.js';
import { readRecord, mergeInto, membersOf, byTime, isGroupId, isFileId, LIMITS } from './records.js';

const fail = (code, message) => Object.assign(new Error(message), { code });

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export class Group {
  constructor(dir, data) {
    this.dir = dir;
    this.id = data.id;
    this.name = data.name;
    this.key = data.key; // Buffer(32)
    this.createdAt = data.createdAt;
    this.left = !!data.left;
    this.addrs = { ...(data.addrs || {}) }; // peerId -> LAN address this computer reached them at
    this.records = new Map();
    for (const r of data.records || []) {
      const clean = readRecord(r, this.id);
      if (clean) this.records.set(clean.id, clean);
    }
  }

  history() { return [...this.records.values()].sort(byTime); }
  members() { return membersOf(this.records.values()); }
  isMember(peerId) { const m = this.members().get(peerId); return !!m && !m.left; }
  /** Adds records; returns the ones that changed the history. Old text is dropped past the limit, notices stay. */
  merge(list) {
    const changed = mergeInto(this.records, list);
    if (this.records.size > LIMITS.records) {
      const drop = this.history().filter((r) => r.kind === 'text' || r.kind === 'ai').slice(0, this.records.size - LIMITS.records);
      for (const r of drop) this.records.delete(r.id);
    }
    return changed;
  }

  /** { id: u } of every record, for a sync. */
  have() {
    const out = {};
    for (const r of this.records.values()) out[r.id] = r.u;
    return out;
  }

  filePath(fileId) {
    if (!isFileId(fileId)) throw fail('bad_request', 'bad file id');
    return path.join(this.dir, 'files', fileId);
  }
  hasFile(fileId) { try { return fs.statSync(this.filePath(fileId)).isFile(); } catch { return false; } }

  toJSON() {
    return { v: 1, id: this.id, name: this.name, key: b64u(this.key), createdAt: this.createdAt, left: this.left, addrs: this.addrs, records: this.history() };
  }
}

/** All groups of this computer. */
export class GroupStore {
  constructor({ home, saveMs = 300 }) {
    this.root = path.join(home, 'groups');
    this.saveMs = saveMs;
    this.groups = new Map();
    this.dirty = new Set();
    this.timer = null;
    let names = [];
    try { names = fs.readdirSync(this.root); } catch { names = []; }
    for (const n of names) {
      if (!isGroupId(n)) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(this.root, n, 'group.json'), 'utf8'));
        if (raw?.id !== n) continue;
        this.groups.set(n, new Group(path.join(this.root, n), { ...raw, key: fromB64u(raw.key, 32) }));
      } catch { /* a broken file is skipped, never fatal */ }
    }
  }

  list() { return [...this.groups.values()]; }
  get(id) { return this.groups.get(id) || null; }
  need(id) {
    const g = this.get(String(id || ''));
    if (!g) throw fail('not_found', 'no such group');
    return g;
  }

  add({ id, name, key, createdAt, left = false }) {
    if (!isGroupId(id)) throw fail('bad_request', 'bad group id');
    const existing = this.groups.get(id);
    if (existing) return existing;
    const g = new Group(path.join(this.root, id), { id, name, key, createdAt, left, records: [] });
    this.groups.set(id, g);
    this.save(g, true);
    return g;
  }

  /** Writes a group soon (now = true: at once). */
  save(g, now = false) {
    this.dirty.add(g.id);
    if (now) return this.flush();
    this.timer ??= setTimeout(() => this.flush(), this.saveMs);
    this.timer.unref?.();
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    for (const id of [...this.dirty]) {
      const g = this.groups.get(id);
      this.dirty.delete(id);
      if (g) writeAtomic(path.join(g.dir, 'group.json'), JSON.stringify(g.toJSON()));
    }
  }

  /** Stores the bytes of a file after checking them against the record. */
  putFile(g, file, bytes) {
    const sum = crypto.createHash('sha256').update(bytes).digest('hex');
    if (sum !== file.sha256 || bytes.length !== file.size) throw fail('bad_file', 'the file does not match its checksum');
    const p = g.filePath(file.fileId);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(`${p}.tmp`, bytes);
    fs.renameSync(`${p}.tmp`, p);
  }

  readFile(g, fileId, offset = 0, length = Infinity) {
    const p = g.filePath(fileId);
    const fd = fs.openSync(p, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const n = Math.max(0, Math.min(length, size - offset));
      const buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, offset);
      return buf;
    } finally {
      fs.closeSync(fd);
    }
  }

  close() { this.flush(); }
}

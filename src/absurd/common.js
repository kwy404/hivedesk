// Shared parts of the "absurd level" features (src/absurd): the error type, ids, a folder per item under
// <home>/absurd/<kind>/<id>/ with item.json written atomically, a small JSON settings file, the chat model call
// with a JSON answer, and a tiny WAV writer. The HTTP helpers and the file text reader come from src/wow.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export { readBody, sendJson, sendFile } from '../wow/common.js';

export class AbsurdError extends Error {
  constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); }
}

export const PASS = ['bad_request', 'not_found', 'conflict', 'forbidden', 'needs_install', 'too_large', 'unavailable', 'cancelled', 'disabled', 'not_allowed', 'refused', 'busy', 'unsupported'];
export const STATUS = { bad_request: 400, not_found: 404, conflict: 409, needs_install: 409, busy: 409, too_large: 413, forbidden: 403, not_allowed: 403, disabled: 403, refused: 422, unsupported: 501, unavailable: 503 };

export const str = (v, max = 4000) => String(v ?? '').slice(0, max);
export const clamp = (v, lo, hi, d = lo) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
export const newId = (prefix) => `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(4).toString('hex')}`;
const ID = /^[a-z]{2,4}_[a-z0-9]{6,40}$/;

/** Writes a file atomically (temp file then rename). */
export function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/** A JSON file with defaults: get() always returns a fresh merged copy, set(patch) merges and saves. */
export function jsonFile(file, defaults = {}) {
  let cache = null;
  const read = () => {
    if (cache) return cache;
    try { cache = { ...structuredClone(defaults), ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { cache = structuredClone(defaults); }
    return cache;
  };
  return {
    file,
    get: () => structuredClone(read()),
    set(patch) { cache = { ...read(), ...patch }; writeAtomic(file, JSON.stringify(cache, null, 1)); return structuredClone(cache); },
    replace(v) { cache = { ...structuredClone(defaults), ...v }; writeAtomic(file, JSON.stringify(cache, null, 1)); return structuredClone(cache); }
  };
}

/** A folder of items, one sub folder each with item.json (under <home>/absurd/<kind>/). */
export function itemStore(home, kind, prefix) {
  const dir = path.join(home, 'absurd', kind);
  const folder = (id) => path.join(dir, id);
  const ok = (id) => ID.test(String(id || '')) && String(id).startsWith(`${prefix}_`);
  return {
    dir, folder, ok,
    file: (id, name) => path.join(folder(id), name),
    create(data = {}) { return this.save({ id: newId(prefix), created: Date.now(), ...data }); },
    get(id) {
      if (!ok(id)) return null;
      try { return JSON.parse(fs.readFileSync(path.join(folder(id), 'item.json'), 'utf8')); } catch { return null; }
    },
    must(id, what = 'item') { const it = this.get(id); if (!it) throw new AbsurdError('not_found', `no such ${what}`); return it; },
    save(item) { writeAtomic(path.join(folder(item.id), 'item.json'), JSON.stringify(item)); return item; },
    list() {
      let names = [];
      try { names = fs.readdirSync(dir); } catch { return []; }
      return names.map((n) => this.get(n)).filter(Boolean).sort((a, b) => b.created - a.created);
    },
    remove(id) { if (!ok(id)) return false; fs.rmSync(folder(id), { recursive: true, force: true }); return true; }
  };
}

/** Pulls the first JSON object or array out of a model answer (code fences and chatter around it are fine). */
export function parseJson(text) {
  if (text && typeof text === 'object') return text;
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  for (const [open, close] of [['{', '}'], ['[', ']']]) {
    const a = s.indexOf(open);
    if (a < 0) continue;
    let depth = 0, inStr = false, esc = false;
    for (let i = a; i < s.length; i++) {
      const c = s[i];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === open) depth++;
      else if (c === close && --depth === 0) { try { return JSON.parse(s.slice(a, i + 1)); } catch { break; } }
    }
  }
  return null;
}

/**
 * The chat model as one function: ask({ system, user, schema?, maxTokens?, temperature?, signal? }) -> { text, json }.
 * `turn` is scheduler.turn-like: ({ messages, options, signal }) -> { text, json? }.
 */
export function makeAsk(turn) {
  if (typeof turn !== 'function') return null;
  return async ({ system, user, messages, schema, maxTokens = 600, temperature = 0.6, signal }) => {
    const msgs = messages || [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: user }];
    const r = await turn({ messages: msgs, options: { maxTokens, temperature, ...(schema ? { schema } : {}) }, signal });
    const text = String(r?.text ?? r ?? '').trim();
    return { text, json: schema ? (r?.json ?? parseJson(text)) : null };
  };
}

/** 16 bit mono WAV from float samples in -1..1. */
export function wavFromSamples(samples, rate = 22050) {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0, 'latin1'); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8, 'latin1');
  buf.write('fmt ', 12, 'latin1'); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'latin1'); buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return buf;
}

/** Lower case words without accents, 3 letters or more. */
export function words(text) {
  return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
}

export const LANG_NAMES = { en: 'English', 'pt-BR': 'Brazilian Portuguese', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', ja: 'Japanese', ko: 'Korean', 'zh-CN': 'Simplified Chinese', ru: 'Russian' };
export const langOf = (l) => (LANG_NAMES[l] ? l : 'en');
export const langName = (l) => LANG_NAMES[langOf(l)];

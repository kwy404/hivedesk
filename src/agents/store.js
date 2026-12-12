// The person's custom assistants, saved on this computer: <home>/agents/<id>.json, the text of their knowledge
// files in <home>/agents/files/<fileId>.txt. Export and import as one JSON file ("hivedesk-agent") to share.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildIndex, searchIndex } from './search.js';

export const AGENT_TOOLS = ['web', 'code', 'image', 'files', 'mcp', 'browser', 'control'];
export const AGENT_ICONS = ['spark', 'book', 'pen', 'code', 'globe', 'image', 'music', 'people', 'tools', 'check', 'file', 'speaker', 'cube', 'search'];
export const AGENT_EFFORTS = ['auto', 'fast', 'balanced', 'think', 'max'];
export const FORMAT = 'hivedesk-agent';
const MAX_FILE_CHARS = 2_000_000;
const MAX_FILES = 20;

export class AgentError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const str = (v, max) => String(v ?? '').replace(/\u0000/g, '').trim().slice(0, max);
export const newAgentId = () => `ag_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;

/** A clean agent record from anything (a form, an imported file). Throws bad_request without a name. */
export function normalizeAgent(a = {}, prev = null) {
  const name = str(a.name ?? prev?.name, 60);
  if (!name) throw new AgentError('bad_request', 'the assistant needs a name');
  const now = Date.now();
  return {
    id: prev?.id || (typeof a.id === 'string' && /^ag_[\w-]{4,40}$/.test(a.id) ? a.id : newAgentId()),
    name,
    icon: AGENT_ICONS.includes(a.icon) ? a.icon : prev?.icon || 'spark',
    description: str(a.description ?? prev?.description, 200),
    instructions: str(a.instructions ?? prev?.instructions, 8000),
    starters: (Array.isArray(a.starters) ? a.starters : prev?.starters || []).map((s) => str(s, 200)).filter(Boolean).slice(0, 6),
    tools: (Array.isArray(a.tools) ? a.tools : prev?.tools || ['files']).filter((t) => AGENT_TOOLS.includes(t)),
    model: a.model === null ? null : str(a.model ?? prev?.model, 120) || null,
    effort: AGENT_EFFORTS.includes(a.effort) ? a.effort : prev?.effort || 'auto',
    files: prev?.files || [],
    from: str(a.from ?? prev?.from, 48) || null,
    created: prev?.created || now,
    updated: now
  };
}

/**
 * @param {{ home: string }} o
 */
export function createAgentStore({ home }) {
  const dir = path.join(home, 'agents');
  const filesDir = path.join(dir, 'files');
  const indexCache = new Map();
  const file = (id) => {
    if (!/^ag_[\w-]{4,40}$/.test(String(id || ''))) throw new AgentError('not_found', 'no such assistant');
    return path.join(dir, `${id}.json`);
  };
  const ensure = () => fs.mkdirSync(filesDir, { recursive: true });
  const writeJson = (p, v) => { ensure(); const tmp = `${p}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify(v, null, 1)); fs.renameSync(tmp, p); };

  function list() {
    let names = [];
    try { names = fs.readdirSync(dir).filter((n) => /^ag_[\w-]+\.json$/.test(n)); } catch { return []; }
    const out = [];
    for (const n of names) { try { out.push(JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'))); } catch { /* a broken file is skipped */ } }
    return out.sort((a, b) => b.updated - a.updated);
  }

  function get(id) {
    try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch (err) { if (err.code === 'not_found') throw err; return null; }
  }

  function must(id) {
    const a = get(id);
    if (!a) throw new AgentError('not_found', 'no such assistant');
    return a;
  }

  function save(input) {
    const prev = input?.id ? get(input.id) : null;
    const a = normalizeAgent(input, prev);
    writeJson(file(a.id), a);
    return a;
  }

  function remove(id) {
    const a = get(id);
    if (!a) return false;
    for (const f of a.files || []) { try { fs.rmSync(path.join(filesDir, `${f.id}.txt`), { force: true }); } catch { /* gone */ } }
    fs.rmSync(file(id), { force: true });
    indexCache.delete(id);
    return true;
  }

  function addFile(id, { name, text }) {
    const a = must(id);
    const body = String(text || '').replace(/\u0000/g, '');
    if (!body.trim()) throw new AgentError('bad_request', 'the file has no text');
    if ((a.files || []).length >= MAX_FILES) throw new AgentError('bad_request', `at most ${MAX_FILES} files per assistant`);
    const f = { id: `kf_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`, name: str(name, 120) || 'file.txt', chars: Math.min(body.length, MAX_FILE_CHARS), added: Date.now() };
    ensure();
    fs.writeFileSync(path.join(filesDir, `${f.id}.txt`), body.slice(0, MAX_FILE_CHARS));
    a.files = [...(a.files || []), f];
    a.updated = Date.now();
    writeJson(file(id), a);
    indexCache.delete(id);
    return f;
  }

  function removeFile(id, fileId) {
    const a = must(id);
    const before = (a.files || []).length;
    a.files = (a.files || []).filter((f) => f.id !== fileId);
    if (a.files.length === before) return false;
    try { fs.rmSync(path.join(filesDir, `${String(fileId).replace(/[^\w-]/g, '')}.txt`), { force: true }); } catch { /* gone */ }
    a.updated = Date.now();
    writeJson(file(id), a);
    indexCache.delete(id);
    return true;
  }

  function fileText(fileId) {
    try { return fs.readFileSync(path.join(filesDir, `${String(fileId).replace(/[^\w-]/g, '')}.txt`), 'utf8'); } catch { return ''; }
  }

  /** The best passages of the assistant's files for a question. */
  function search(id, query, k = 4) {
    const a = must(id);
    if (!a.files?.length) return [];
    let idx = indexCache.get(id);
    if (!idx || idx.at !== a.updated) {
      idx = { at: a.updated, index: buildIndex(a.files.map((f) => ({ id: f.id, name: f.name, text: fileText(f.id) }))) };
      indexCache.set(id, idx);
    }
    return searchIndex(idx.index, query, k);
  }

  /** The file to share: the assistant with the text of its knowledge files. */
  function exportAgent(id) {
    const a = must(id);
    const { files, created, updated, ...rest } = a;
    return { format: FORMAT, version: 1, agent: rest, files: (files || []).map((f) => ({ name: f.name, text: fileText(f.id) })) };
  }

  /** A shared file becomes a new assistant (a new id, never over one that exists). */
  function importAgent(data) {
    const d = typeof data === 'string' ? safeJson(data) : data;
    if (!d || d.format !== FORMAT || !d.agent) throw new AgentError('bad_request', 'this is not a hivedesk assistant file');
    const { id, files, ...rest } = d.agent;
    const a = save(rest);
    for (const f of (Array.isArray(d.files) ? d.files : []).slice(0, MAX_FILES)) {
      if (f && typeof f.text === 'string' && f.text.trim()) addFile(a.id, { name: f.name, text: f.text });
    }
    return must(a.id);
  }

  return { dir, list, get, must, save, remove, addFile, removeFile, fileText, search, exportAgent, importAgent };
}

function safeJson(s) { try { return JSON.parse(s); } catch { return null; } }

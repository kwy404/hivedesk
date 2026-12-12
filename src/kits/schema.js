// The shape of a knowledge kit (one field of study: Medicina, Direito, Engenharia Civil...). Bundled kits are
// JSON files in src/kits/packs/; kits the person creates ("criar meu kit") are written by the
// chat model and saved under <home>/kits/. Both pass through validatePack, which also normalizes them (trims,
// cuts long text, drops empty items). Isomorphic, no node: imports.
//
// A pack:
// {
//   id: 'medicina',                          lowercase letters, digits and hyphens
//   version: 1,
//   category: 'saude',                       one of CATEGORIES
//   names: { 'pt-BR': 'Medicina', en: 'Medicine', ... },   pt-BR and en required, other locales optional
//   summary: { 'pt-BR': '...', en: '...' },  one line for the list, pt-BR required
//   note: 'health' | 'law' | null,           the short study note shown by the window (kits.note.<note>)
//   system: '...',                           the instructions added to the chat's system prompt (pt-BR)
//   prompts: ['...'],                        suggested first messages (3 to 12)
//   exams: [{ id, name, banca, style }],     exam styles; banca is a format of src/study/quiz.js (BANCA_IDS)
//   templates: [{ id, title, body }],        Markdown templates with [placeholders]
//   glossary: [{ term, def }],               a short glossary (3 to 60 entries)
//   tools: ['bmi', ...],                     calculator ids of src/kits/tools
//   flows?: [{ id, title, steps: [...], prompt }],   structured chat flows (clinical case, lei seca drills)
//   links?: [{ title, url, source, license }],       openly licensed references only (https)
//   web?: { when: 'regex' },                 questions that match use the web search tool with sources
//   keywords?: ['...'],                      extra words for the search box
//   custom?: true                            made by the person (deletable)
// }
import { TOOL_IDS } from './tools/index.js';
import { BANCA_IDS } from '../study/quiz.js';

export const CATEGORIES = ['saude', 'exatas', 'humanas', 'direito', 'negocios', 'linguagens', 'tecnologia'];
export const NOTES = ['health', 'law'];
export const PACK_VERSION = 1;
export const ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;

const LIMITS = { name: 80, summary: 240, system: 6000, prompt: 400, title: 120, body: 8000, term: 80, def: 600, style: 600, url: 500, keyword: 40 };

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const cut = (s, n) => (s.length > n ? s.slice(0, n).trimEnd() : s);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/** A lowercase id from any text ("Engenharia de Pesca" -> "engenharia-de-pesca"). */
export function slugId(text) {
  const s = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return s.length >= 2 ? s : '';
}

/** The JSON schema the chat model answers "criar meu kit" with (the same rules as validatePack, looser types). */
export const PACK_JSON_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    category: { type: 'string', enum: CATEGORIES },
    names: { type: 'object', properties: { 'pt-BR': { type: 'string' }, en: { type: 'string' } }, required: ['pt-BR', 'en'] },
    summary: { type: 'object', properties: { 'pt-BR': { type: 'string' }, en: { type: 'string' } }, required: ['pt-BR'] },
    note: { type: ['string', 'null'] },
    system: { type: 'string' },
    prompts: { type: 'array', items: { type: 'string' } },
    exams: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, name: { type: 'string' }, banca: { type: 'string' }, style: { type: 'string' } }, required: ['name', 'style'] } },
    templates: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' } }, required: ['title', 'body'] } },
    glossary: { type: 'array', items: { type: 'object', properties: { term: { type: 'string' }, def: { type: 'string' } }, required: ['term', 'def'] } },
    tools: { type: 'array', items: { type: 'string' } },
    keywords: { type: 'array', items: { type: 'string' } }
  },
  required: ['category', 'names', 'summary', 'system', 'prompts', 'glossary']
};

function names(v, errors, field, required) {
  const out = {};
  if (!isObj(v)) { errors.push(`${field}: object expected`); return out; }
  for (const [k, raw] of Object.entries(v)) {
    const s = cut(str(raw), field === 'summary' ? LIMITS.summary : LIMITS.name);
    if (s && /^[a-z]{2}(-[A-Z]{2})?$/.test(k)) out[k] = s;
  }
  for (const k of required) if (!out[k]) errors.push(`${field}.${k}: required`);
  return out;
}

function list(v, field, errors, { min = 0, max = 50, item }) {
  if (v == null) v = [];
  if (!Array.isArray(v)) { errors.push(`${field}: array expected`); return []; }
  const out = [];
  v.forEach((x, i) => { const r = item(x, `${field}[${i}]`); if (r) out.push(r); });
  if (out.length < min) errors.push(`${field}: at least ${min}`);
  return out.slice(0, max);
}

/**
 * Checks and normalizes a pack.
 * @param {any} input
 * @param {{ custom?: boolean }} [o] custom: a pack made by the person (marked custom, note and links ignored when bad)
 * @returns {{ ok: boolean, errors: string[], pack: object|null }}
 */
export function validatePack(input, o = {}) {
  const errors = [];
  if (!isObj(input)) return { ok: false, errors: ['pack: object expected'], pack: null };
  const p = {};
  p.id = str(input.id);
  if (!ID_RE.test(p.id)) errors.push('id: lowercase letters, digits and hyphens (2 to 48)');
  p.version = Number.isInteger(input.version) ? input.version : PACK_VERSION;
  p.category = str(input.category);
  if (!CATEGORIES.includes(p.category)) errors.push(`category: one of ${CATEGORIES.join(', ')}`);
  p.names = names(input.names, errors, 'names', ['pt-BR', 'en']);
  p.summary = names(input.summary, errors, 'summary', ['pt-BR']);
  p.note = input.note == null || input.note === '' ? null : str(input.note);
  if (p.note !== null && !NOTES.includes(p.note)) errors.push(`note: null or one of ${NOTES.join(', ')}`);
  p.system = cut(str(input.system), LIMITS.system);
  if (p.system.length < 40) errors.push('system: at least 40 characters');
  p.prompts = list(input.prompts, 'prompts', errors, { min: 3, max: 12, item: (x) => cut(str(x), LIMITS.prompt) || null });
  const ids = new Set();
  const uniq = (raw, fallback) => {
    let id = slugId(raw) || slugId(fallback) || 'item';
    let n = 2;
    const base = id;
    while (ids.has(id)) id = `${base}-${n++}`;
    ids.add(id);
    return id;
  };
  p.exams = list(input.exams, 'exams', errors, {
    max: 16,
    item: (x, at) => {
      if (!isObj(x)) { errors.push(`${at}: object expected`); return null; }
      const name = cut(str(x.name), LIMITS.title);
      const style = cut(str(x.style), LIMITS.style);
      if (!name || !style) { errors.push(`${at}: name and style required`); return null; }
      const banca = BANCA_IDS.includes(str(x.banca)) ? str(x.banca) : 'generic';
      return { id: uniq(x.id, name), name, banca, style };
    }
  });
  ids.clear();
  p.templates = list(input.templates, 'templates', errors, {
    max: 16,
    item: (x, at) => {
      if (!isObj(x)) { errors.push(`${at}: object expected`); return null; }
      const title = cut(str(x.title), LIMITS.title);
      const body = cut(str(x.body), LIMITS.body);
      if (!title || !body) { errors.push(`${at}: title and body required`); return null; }
      return { id: uniq(x.id, title), title, body };
    }
  });
  p.glossary = list(input.glossary, 'glossary', errors, {
    min: 3, max: 60,
    item: (x) => {
      if (!isObj(x)) return null;
      const term = cut(str(x.term), LIMITS.term);
      const def = cut(str(x.def), LIMITS.def);
      return term && def ? { term, def } : null;
    }
  });
  p.tools = list(input.tools, 'tools', errors, {
    max: 20,
    item: (x, at) => {
      const id = str(x);
      if (TOOL_IDS.includes(id)) return id;
      if (!o.custom) errors.push(`${at}: unknown tool "${id}"`);
      return null;
    }
  }).filter((x, i, a) => a.indexOf(x) === i);
  ids.clear();
  if (input.flows != null) {
    p.flows = list(input.flows, 'flows', errors, {
      max: 8,
      item: (x, at) => {
        if (!isObj(x)) { errors.push(`${at}: object expected`); return null; }
        const title = cut(str(x.title), LIMITS.title);
        const prompt = cut(str(x.prompt), LIMITS.system);
        const steps = Array.isArray(x.steps) ? x.steps.map((s) => cut(str(s), LIMITS.title)).filter(Boolean).slice(0, 12) : [];
        if (!title || prompt.length < 20 || !steps.length) { errors.push(`${at}: title, steps and prompt required`); return null; }
        return { id: uniq(x.id, title), title, steps, prompt };
      }
    });
  }
  if (input.links != null && !o.custom) {
    p.links = list(input.links, 'links', errors, {
      max: 20,
      item: (x, at) => {
        if (!isObj(x)) { errors.push(`${at}: object expected`); return null; }
        const l = { title: cut(str(x.title), LIMITS.title), url: cut(str(x.url), LIMITS.url), source: cut(str(x.source), LIMITS.title), license: cut(str(x.license), LIMITS.title) };
        if (!l.title || !/^https:\/\/[^\s]+$/.test(l.url) || !l.source || !l.license) { errors.push(`${at}: title, https url, source and license required`); return null; }
        return l;
      }
    });
  }
  if (input.web != null) {
    const when = isObj(input.web) ? str(input.web.when) : '';
    try { new RegExp(when, 'i'); p.web = { when }; } catch { errors.push('web.when: a valid regular expression'); }
    if (!when) errors.push('web.when: required');
  }
  p.keywords = list(input.keywords, 'keywords', errors, { max: 30, item: (x) => cut(str(x), LIMITS.keyword) || null });
  if (o.custom || input.custom === true) p.custom = true;
  return { ok: errors.length === 0, errors, pack: errors.length ? null : p };
}

/** The short form of a pack for the list (no prompts, templates or glossary). */
export function packSummary(p) {
  return {
    id: p.id, category: p.category, names: p.names, summary: p.summary, note: p.note, custom: !!p.custom,
    tools: p.tools.length, exams: p.exams.map((e) => e.name), keywords: p.keywords || []
  };
}

/** The pack's name in a locale (pt-BR, then en, then the id). */
export function packName(p, lang) {
  const n = p?.names || {};
  const l = String(lang || '');
  return n[l] || n[l.split('-')[0]] || (l.startsWith('pt') ? n['pt-BR'] : null) || n.en || n['pt-BR'] || p?.id || '';
}

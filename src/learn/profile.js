// What the assistant knows about the person: long-term memories (preferences and facts they told it, editable)
// and the writing style it learned (tone, format, length, language level). Stored in one JSON file under the
// learn folder; nothing leaves the machine. The pure helpers (detecting "remember that..." and style signals)
// are isomorphic; only the store touches the disk.
import fs from 'node:fs';
import path from 'node:path';
import { terms } from '../assist/bm25.js';

export const PROFILE_LIMITS = Object.freeze({ memories: 300, text: 400 });
export const STYLE_KEYS = Object.freeze({
  tone: ['auto', 'friendly', 'neutral', 'formal'],
  length: ['auto', 'short', 'medium', 'long'],
  format: ['auto', 'prose', 'lists'],
  level: ['auto', 'simple', 'standard', 'expert']
});
const KINDS = new Set(['preference', 'fact']);
const fail = (code, message) => Object.assign(new Error(message), { code });
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, PROFILE_LIMITS.text);

// "lembre que eu sou vegetariano", "remember that I live in Lisbon", "prefiro respostas curtas", "me chame de Ana".
const REMEMBER = [
  /^(?:por favor,?\s*)?(?:lembr[ea](?:-se)?|guarde|anote|grave|memorize|n[aã]o esque[cç][ae])\s+(?:que|de que|disso:?|isto:?|isso:?)\s+(.{3,})$/i,
  /^(?:please\s+)?(?:remember|keep in mind|note|don'?t forget)\s+(?:that\s+)?(.{3,})$/i,
  /^(?:recuerda|recuerde|ten en cuenta)\s+(?:que\s+)?(.{3,})$/i,
  /^(?:souviens-toi|rappelle-toi|retiens)\s+(?:que\s+|qu')?(.{3,})$/i,
  /^(?:merk dir|denk daran),?\s+(?:dass\s+)?(.{3,})$/i,
  /^(?:ricorda(?:ti)?)\s+(?:che\s+)?(.{3,})$/i
];
const PREFER = /^(?:(?:eu\s+)?prefiro|(?:eu\s+)?gosto (?:mais )?de|(?:sempre|nunca)\s+(?:responda|escreva|use|fale|me (?:responda|chame))|responda sempre|i prefer|(?:always|never)\s+(?:answer|reply|write|use|call me)|please always|me chame de|call me|meu nome (?:e|é)|my name is)(?=[\s,.:!]|$)/i;
const FORGET = /^(?:esque[cç]a|apague|forget|olvida|oublie|vergiss|dimentica)\s+(?:que\s+|o que eu disse sobre\s+|that\s+|about\s+)?(.{3,})$/i;

/**
 * Finds an explicit memory request in a user message ("lembre que...", "prefiro...", "esqueca que...").
 * Only explicit requests: the assistant never stores things the person did not ask it to keep.
 * @returns {{ op: 'add', text: string, kind: 'preference'|'fact' } | { op: 'forget', text: string } | null}
 */
export function detectMemory(message) {
  const s = String(message || '').trim().replace(/[.!]+$/, '');
  if (!s || s.length > 400 || s.includes('\n')) return null;
  const f = FORGET.exec(s);
  if (f) return { op: 'forget', text: clean(f[1]) };
  for (const re of REMEMBER) {
    const m = re.exec(s);
    // "Lembre que X. Agora faca Y": only the first sentence is the thing to remember.
    if (m) m[1] = m[1].split(/(?<=[.!?])\s+(?=\p{Lu})/u)[0].replace(/[.!?]+$/, '');
    if (m) return { op: 'add', text: clean(m[1]), kind: PREFER.test(m[1]) || /\b(prefir|prefer|gost|sempre|nunca|always|never)/i.test(m[1]) ? 'preference' : 'fact' };
  }
  if (PREFER.test(s) && s.split(/\s+/).length <= 30) return { op: 'add', text: clean(s), kind: 'preference' };
  return null;
}

// Style requests inside normal messages ("mais curto", "em topicos", "sem enrolacao").
const STYLE_SIGNALS = [
  [/\b(mais curt[oa]|sem enrola[cç][aã]o|direto ao ponto|curto e grosso|shorter|be brief|too long|muito longo|tl;?dr|briefer|concis[oe])/i, ['length', 'short']],
  [/\b(mais detalh|detalhad[oa]|explique melhor|more detail|in depth|mais completo|longer|aprofunde)/i, ['length', 'long']],
  [/\b(em t[oó]picos|em lista|bullet points?|as a list|in bullets|em itens)/i, ['format', 'lists']],
  [/\b(sem t[oó]picos|sem lista|em par[aá]grafos|no bullet|in prose|texto corrido)/i, ['format', 'prose']],
  [/\b(mais formal|formalmente|tom formal|more formal|formal tone)/i, ['tone', 'formal']],
  [/\b(mais informal|descontra[ií]d|casual|less formal|como amigo)/i, ['tone', 'friendly']],
  [/\b(mais simples|linguagem simples|explique como se eu tivesse|like i'?m (5|five)|for a beginner|para leigo|n[aã]o entendi nada|simpler)/i, ['level', 'simple']],
  [/\b(t[eé]cnico|tecnicamente|technical(ly)?|como especialista|expert level|sem simplificar)/i, ['level', 'expert']]
];

/** Style signals in one user message: [['length','short'], ...]. */
export function styleSignals(message) {
  const s = String(message || '');
  if (s.length > 2000) return [];
  return STYLE_SIGNALS.filter(([re]) => re.test(s)).map(([, v]) => v);
}

/** The style signal of an edit the person made to an answer: much shorter or much longer, lists added or removed. */
export function editSignals(before, after) {
  const a = String(before || ''), b = String(after || '');
  const out = [];
  if (a.length > 200 && b.length < a.length * 0.6) out.push(['length', 'short']);
  else if (b.length > a.length * 1.6 && b.length > 200) out.push(['length', 'long']);
  const lists = (x) => (x.match(/^\s*([-*]|\d+[.)])\s+/gm) || []).length;
  if (lists(a) >= 3 && lists(b) === 0) out.push(['format', 'prose']);
  else if (lists(b) >= 3 && lists(a) === 0) out.push(['format', 'lists']);
  return out;
}

/** The style lines for the system prompt. */
export function styleLines(style = {}) {
  const lines = [];
  if (style.tone === 'friendly') lines.push('Use a warm, relaxed, friendly tone.');
  if (style.tone === 'neutral') lines.push('Use a neutral, matter of fact tone.');
  if (style.tone === 'formal') lines.push('Use a formal, polite register.');
  if (style.length === 'short') lines.push('Keep answers short and direct: the key point first, no filler.');
  if (style.length === 'medium') lines.push('Keep answers of moderate length.');
  if (style.length === 'long') lines.push('Give thorough, detailed answers with examples.');
  if (style.format === 'prose') lines.push('Prefer flowing paragraphs over bullet lists.');
  if (style.format === 'lists') lines.push('Prefer short sections and bullet lists.');
  if (style.level === 'simple') lines.push('Use simple words and explain any technical term.');
  if (style.level === 'expert') lines.push('The person is an expert: use precise technical language, skip the basics.');
  return lines;
}

const emptyStyle = () => ({ tone: 'auto', length: 'auto', format: 'auto', level: 'auto' });

/**
 * @param {{ file?: string | null, now?: () => number }} o  file: null keeps everything in memory (tests)
 */
export function createProfile(o = {}) {
  const now = o.now || Date.now;
  let data = { memories: [], style: emptyStyle(), styleSet: {}, signals: {} };
  if (o.file) {
    try {
      const d = JSON.parse(fs.readFileSync(o.file, 'utf8'));
      if (Array.isArray(d.memories)) data = { ...data, ...d, style: { ...emptyStyle(), ...(d.style || {}) } };
    } catch { /* a new profile */ }
  }
  let seq = 0;
  const iso = () => new Date(now()).toISOString();

  function save() {
    if (!o.file) return;
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    const tmp = `${o.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 1));
    fs.renameSync(tmp, o.file);
  }

  /** @param {{ text: string, kind?: 'preference'|'fact', source?: 'user'|'chat' }} spec */
  function add(spec) {
    const text = clean(spec?.text);
    if (!text) throw fail('bad_request', 'The memory is empty.');
    const same = data.memories.find((m) => m.text.toLowerCase() === text.toLowerCase());
    if (same) { same.updatedAt = iso(); save(); return { ...same }; }
    if (data.memories.length >= PROFILE_LIMITS.memories) throw fail('full', `At most ${PROFILE_LIMITS.memories} memories. Remove some first.`);
    const m = { id: `p${now().toString(36)}${(++seq).toString(36)}`, text, kind: KINDS.has(spec.kind) ? spec.kind : 'fact', source: spec.source === 'chat' ? 'chat' : 'user', createdAt: iso() };
    data.memories.push(m);
    save();
    return { ...m };
  }

  function update(id, patch = {}) {
    const m = data.memories.find((x) => x.id === id);
    if (!m) throw fail('not_found', 'That memory does not exist.');
    if (typeof patch.text === 'string') { const t = clean(patch.text); if (!t) throw fail('bad_request', 'The memory is empty.'); m.text = t; }
    if (KINDS.has(patch.kind)) m.kind = patch.kind;
    m.updatedAt = iso();
    save();
    return { ...m };
  }

  function remove(id) {
    const n = data.memories.length;
    data.memories = data.memories.filter((m) => m.id !== id);
    if (n === data.memories.length) return false;
    save();
    return true;
  }

  /** Removes the memory that best matches a text ("esqueca que eu moro em Lisboa"). */
  function forget(text) {
    const q = new Set(terms(text));
    let best = null, bestScore = 0;
    for (const m of data.memories) {
      const t = terms(m.text);
      if (!t.length) continue;
      const hit = t.filter((w) => q.has(w)).length / Math.min(t.length, q.size || 1);
      if (hit > bestScore) { best = m; bestScore = hit; }
    }
    if (!best || bestScore < 0.5) return null;
    remove(best.id);
    return best;
  }

  /** Sets style fields by hand (they then win over learned signals). 'auto' gives a field back to learning. */
  function setStyle(patch = {}) {
    for (const [k, allowed] of Object.entries(STYLE_KEYS)) {
      if (patch[k] === undefined) continue;
      if (!allowed.includes(patch[k])) throw fail('bad_request', `Unknown ${k}.`);
      data.style[k] = patch[k];
      if (patch[k] === 'auto') { delete data.styleSet[k]; data.style[k] = learned(k) || 'auto'; } else data.styleSet[k] = true;
    }
    save();
    return { ...data.style };
  }

  /** The learned value of one style field: the value seen about 3 times (older signals fade) and twice as often as any other. */
  function learned(k) {
    const counts = Object.entries(data.signals[k] || {}).sort((a, b) => b[1] - a[1]);
    if (!counts.length || counts[0][1] < 2.5) return null;
    if (counts[1] && counts[0][1] < counts[1][1] * 2) return null;
    return counts[0][0];
  }

  /** Records style signals; a field set by hand is never overridden. Returns the fields that changed. */
  function learn(signals) {
    const changed = [];
    for (const [k, v] of signals || []) {
      if (!STYLE_KEYS[k]?.includes(v)) continue;
      const c = (data.signals[k] ||= {});
      // Older signals fade so the style follows the person.
      for (const x of Object.keys(c)) c[x] = Math.round(c[x] * 0.9 * 100) / 100;
      c[v] = (c[v] || 0) + 1;
      if (data.styleSet[k]) continue;
      const l = learned(k);
      if (l && data.style[k] !== l) { data.style[k] = l; changed.push(k); }
    }
    if (signals?.length) save();
    return changed;
  }

  /**
   * The lines for the system prompt: the style and the memories that matter for this request (all of them
   * when there are few, otherwise preferences plus the facts that share words with the request).
   */
  function forPrompt(query = '', { limit = 12 } = {}) {
    const style = styleLines(data.style);
    let mems = data.memories;
    if (mems.length > limit) {
      const q = new Set(terms(query));
      const score = (m) => (m.kind === 'preference' ? 1 : 0) + terms(m.text).filter((w) => q.has(w)).length * 2;
      mems = [...mems].sort((a, b) => score(b) - score(a)).slice(0, limit);
    }
    const lines = [];
    if (mems.length) lines.push('What you know about the person (they asked you to remember it; use it when relevant, do not repeat it back):', ...mems.map((m) => `- ${m.text}`));
    if (style.length) lines.push('Their preferred style:', ...style.map((s) => `- ${s}`));
    return { text: lines.join('\n'), memories: mems.map((m) => m.id), style: style.length > 0 };
  }

  return {
    add, update, remove, forget, setStyle, learn, forPrompt,
    list: () => data.memories.map((m) => ({ ...m })),
    style: () => ({ ...data.style }),
    styleSource: () => Object.fromEntries(Object.keys(STYLE_KEYS).map((k) => [k, data.styleSet[k] ? 'you' : data.style[k] !== 'auto' ? 'learned' : 'auto'])),
    clear(what = 'all') {
      if (what === 'all' || what === 'memory') data.memories = [];
      if (what === 'all' || what === 'style') { data.style = emptyStyle(); data.styleSet = {}; data.signals = {}; }
      save();
    },
    export: () => JSON.parse(JSON.stringify({ memories: data.memories, style: data.style, styleSet: data.styleSet, signals: data.signals }))
  };
}

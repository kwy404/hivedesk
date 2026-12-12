// The second brain: a local timeline of what the person studied, read and talked about (chats only when they
// opted that chat in), with the topics of each entry, a small topic graph, questions in plain words ("o que eu
// estudei de bioquimica mes passado?") answered by a time range plus a BM25 search, export to Markdown or JSON and
// erase. Off until the person turns it on. Stored in <home>/learn/timeline.json; nothing leaves the machine.
import fs from 'node:fs';
import path from 'node:path';
import { createIndex, terms, fold } from '../assist/bm25.js';

export const KINDS = ['study', 'read', 'chat', 'note'];
export const BRAIN_DEFAULTS = Object.freeze({ enabled: false, study: true, reading: true, chats: true });
const MAX_ENTRIES = 20000;
const MAX_TEXT = 4000;
const DAY = 86400000;
const fail = (code, message) => Object.assign(new Error(message), { code });

// words that say when, what kind, or only ask: never topics, never search terms
const QUESTION = new Set(('o que quais qual quando onde quanto quantas quantos eu me meu minha voce estudei estudou estudar estudo estudos '
  + 'aprendi aprender li ler leu lido lidos lendo leitura leituras conversei conversa conversas falei chat chats anotei anotacao anotacoes nota notas '
  + 'mes mês meses semana semanas ano anos dia dias hoje ontem passado passada ultimo ultima ultimos ultimas este esta esse essa nesse nessa neste nesta '
  + 'what did study studied studying learn learned learnt read reading talk talked chatted note notes last past this week weeks month months year years day days today yesterday ago '
  + 'que estudie semana pasada mes pasado ano pasado sobre about de da do em in on').split(' ').map((w) => fold(w)));
const MONTHS = [
  ['janeiro', 'january', 'enero', 'jan'], ['fevereiro', 'february', 'febrero', 'fev', 'feb'], ['marco', 'march', 'marzo', 'mar'], ['abril', 'april', 'abr', 'apr'],
  ['maio', 'may', 'mayo', 'mai'], ['junho', 'june', 'junio', 'jun'], ['julho', 'july', 'julio', 'jul'], ['agosto', 'august', 'ago', 'aug'],
  ['setembro', 'september', 'septiembre', 'set', 'sep'], ['outubro', 'october', 'octubre', 'out', 'oct'], ['novembro', 'november', 'noviembre', 'nov'], ['dezembro', 'december', 'diciembre', 'dez', 'dec']
];

/** Topic words of a text: the most frequent meaningful terms (title words count three times). */
export function topicsOf(title, text, extra = [], max = 4) {
  // counted by stem ("celulas" meets "celula"), shown as the most frequent written form
  const counts = new Map();
  const forms = new Map();
  const add = (s, n) => {
    for (const w of fold(s).split(/[^\p{L}\p{N}]+/u)) {
      const t = terms(w)[0];
      if (!t || t.length < 4 || QUESTION.has(t) || QUESTION.has(w) || /^\d+$/.test(t)) continue;
      counts.set(t, (counts.get(t) || 0) + n);
      const f = forms.get(t) || new Map();
      f.set(w, (f.get(w) || 0) + 1);
      forms.set(t, f);
    }
  };
  add(title, 3);
  add(String(text || '').slice(0, 6000), 1);
  const label = (t) => [...forms.get(t).entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0][0];
  const fixed = extra.map((x) => fold(x).trim()).filter(Boolean);
  const fixedStems = new Set(fixed.map((x) => terms(x)[0] || x));
  const ranked = [...counts.entries()].filter(([t]) => !fixedStems.has(t)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => label(t));
  return [...new Set([...fixed, ...ranked])].slice(0, max);
}

const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const startOfMonth = (y, m) => new Date(y, m, 1).getTime();

/**
 * The time range, kind and search words of a question in Portuguese, English or Spanish.
 * @param {string} q
 * @param {number} now
 * @returns {{ from: number|null, to: number|null, range: string|null, kind: string|null, words: string }}
 */
export function parseQuestion(q, now = Date.now()) {
  const f = ` ${fold(q).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const d = new Date(now);
  const y = d.getFullYear();
  const m = d.getMonth();
  let from = null;
  let to = null;
  let range = null;
  const set = (a, b, r) => { from = a; to = b; range = r; };
  const weekStart = (t) => { const s = startOfDay(t); const wd = (new Date(s).getDay() + 6) % 7; return s - wd * DAY; };
  let n;
  if (/ (hoje|today|hoy) /.test(f)) set(startOfDay(now), now, 'today');
  else if (/ (ontem|yesterday|ayer) /.test(f)) set(startOfDay(now) - DAY, startOfDay(now), 'yesterday');
  else if ((n = / (?:ultimos|ultimas|last|past|ultimos) (\d{1,3}) (?:dias|days)/.exec(f))) set(now - Number(n[1]) * DAY, now, `days:${n[1]}`);
  else if (/ (semana passada|last week|semana pasada) /.test(f)) set(weekStart(now) - 7 * DAY, weekStart(now), 'last_week');
  else if (/ (esta semana|essa semana|nesta semana|this week) /.test(f)) set(weekStart(now), now, 'this_week');
  else if (/ (mes passado|last month|mes pasado) /.test(f)) set(startOfMonth(y, m - 1), startOfMonth(y, m), 'last_month');
  else if (/ (este mes|esse mes|neste mes|this month|este mes) /.test(f)) set(startOfMonth(y, m), now, 'this_month');
  else if (/ (ano passado|last year|ano pasado) /.test(f)) set(new Date(y - 1, 0, 1).getTime(), new Date(y, 0, 1).getTime(), 'last_year');
  else if (/ (este ano|esse ano|this year) /.test(f)) set(new Date(y, 0, 1).getTime(), now, 'this_year');
  else {
    for (let i = 0; i < 12; i++) {
      if (MONTHS[i].some((w) => w.length > 3 && f.includes(` ${w} `)) || MONTHS[i].some((w) => w.length === 3 && new RegExp(` (?:em|in|en|de) ${w} `).test(f))) {
        const yy = i > m ? y - 1 : y;
        set(startOfMonth(yy, i), startOfMonth(yy, i + 1), `month:${yy}-${String(i + 1).padStart(2, '0')}`);
        break;
      }
    }
  }
  let kind = null;
  if (/ (estud\w*|studi\w*|study|aprend\w*|learn\w*|revis\w*) /.test(f)) kind = 'study';
  else if (/ (li|leu|lido|lidos|ler|lendo|leitura\w*|read|reading) /.test(f)) kind = 'read';
  else if (/ (convers\w*|chat\w*|fal\w*|talk\w*) /.test(f)) kind = 'chat';
  else if (/ (anot\w*|notas?|notes?) /.test(f)) kind = 'note';
  const monthWords = new Set(MONTHS.flat());
  const words = f.trim().split(' ').filter((w) => w.length > 1 && !QUESTION.has(w) && !monthWords.has(w) && !/^\d+$/.test(w)).join(' ');
  return { from, to, range, kind, words };
}

/**
 * @param {{ file?: string|null, now?: () => number }} [o]
 */
export function createTimeline(o = {}) {
  const now = o.now || Date.now;
  let data = { settings: { ...BRAIN_DEFAULTS }, entries: [], removed: [] };
  if (o.file) {
    try {
      const d = JSON.parse(fs.readFileSync(o.file, 'utf8'));
      if (Array.isArray(d.entries)) data = { settings: { ...BRAIN_DEFAULTS, ...(d.settings || {}) }, entries: d.entries, removed: Array.isArray(d.removed) ? d.removed : [] };
    } catch { /* a new timeline */ }
  }
  const index = createIndex();
  const removed = new Set(data.removed);
  for (const e of data.entries) index.add(e);
  let seq = 0;

  function save() {
    if (!o.file) return;
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    data.removed = [...removed].slice(-50000);
    fs.writeFileSync(`${o.file}.tmp`, JSON.stringify(data));
    fs.renameSync(`${o.file}.tmp`, o.file);
  }

  /** Adds an entry, or updates the one with the same key. Returns null for a key the person erased. */
  function put(spec, { persist = true } = {}) {
    const key = spec.key ? String(spec.key).slice(0, 300) : null;
    if (key && removed.has(key)) return null;
    const kind = KINDS.includes(spec.kind) ? spec.kind : 'note';
    const title = String(spec.title || '').trim().slice(0, 300) || kind;
    const text = String(spec.text || '').slice(0, MAX_TEXT);
    const at = Number.isFinite(+spec.at) && +spec.at > 0 ? +spec.at : now();
    const old = key ? data.entries.find((e) => e.key === key) : null;
    const given = [...(spec.subject ? [spec.subject] : []), ...(Array.isArray(spec.topics) ? spec.topics.map(String) : [])].slice(0, 6);
    const topics = topicsOf(title, text, given, Math.max(4, given.length));
    const e = { id: old?.id || `t${now().toString(36)}${(++seq).toString(36)}`, key: key || undefined, kind, title, text, at, topics, ...(spec.subject ? { subject: String(spec.subject).slice(0, 120) } : {}), ...(spec.source ? { source: spec.source } : {}) };
    if (old) {
      if (old.title === e.title && old.text === e.text && old.at === e.at) return old;
      Object.assign(old, e);
      index.add(old);
    } else {
      data.entries.push(e);
      index.add(e);
      if (data.entries.length > MAX_ENTRIES) { const gone = data.entries.shift(); index.remove(gone.id); }
    }
    if (persist) save();
    return old || e;
  }

  const inRange = (e, f) => (f.from == null || e.at >= f.from) && (f.to == null || e.at < f.to) && (!f.kind || e.kind === f.kind || (f.loose && e.kind === 'note')) && (!f.topic || e.topics.includes(fold(f.topic)));

  /** Entries newest first, filtered. */
  function list(f = {}) {
    const out = data.entries.filter((e) => inRange(e, f)).sort((a, b) => b.at - a.at);
    const off = Math.max(0, Number(f.offset) || 0);
    return { total: out.length, entries: out.slice(off, off + Math.max(1, Math.min(500, Number(f.limit) || 100))) };
  }

  /** The topic graph: topics with counts and the pairs that appear together. */
  function graph(f = {}) {
    const nodes = new Map();
    const edges = new Map();
    for (const e of data.entries) {
      if (!inRange(e, f)) continue;
      const ts = e.topics.slice(0, 5);
      for (const t of ts) {
        const n = nodes.get(t) || { id: t, label: t, count: 0, last: 0, kinds: {} };
        n.count++;
        n.last = Math.max(n.last, e.at);
        n.kinds[e.kind] = (n.kinds[e.kind] || 0) + 1;
        nodes.set(t, n);
      }
      for (let i = 0; i < ts.length; i++) for (let j = i + 1; j < ts.length; j++) {
        const k = [ts[i], ts[j]].sort().join('\u0000');
        edges.set(k, (edges.get(k) || 0) + 1);
      }
    }
    const top = [...nodes.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, Math.max(1, Math.min(200, Number(f.limit) || 60)));
    const keep = new Set(top.map((n) => n.id));
    const links = [...edges.entries()].map(([k, w]) => { const [a, b] = k.split('\u0000'); return { a, b, w }; }).filter((x) => keep.has(x.a) && keep.has(x.b)).sort((x, y) => y.w - x.w).slice(0, 400);
    return { nodes: top, edges: links };
  }

  /**
   * A question in plain words: the time range and kind it names, then a search over what is left.
   * @returns {{ question: object, total: number, hits: object[], topics: Array<{ topic: string, count: number }> }}
   */
  function ask(question, so = {}) {
    const q = parseQuestion(question, now());
    // the person's own notes count as studied and as read
    const f = { from: q.from, to: q.to, kind: q.kind, loose: true };
    let hits;
    if (q.words.trim()) {
      hits = index.search(q.words, { limit: so.limit || 20, filter: (e) => inRange(e, f) }).map((h) => ({ ...h.item, score: Math.round(h.score * 1000) / 1000 }));
      // a topic word the search folded differently still finds its entries
      if (!hits.length) { const ws = terms(q.words); hits = data.entries.filter((e) => inRange(e, f) && ws.some((w) => e.topics.some((t) => t.startsWith(w) || w.startsWith(t)))).sort((a, b) => b.at - a.at).slice(0, so.limit || 20); }
    } else hits = list({ ...f, limit: so.limit || 20 }).entries;
    const tc = new Map();
    for (const e of hits) for (const t of e.topics) tc.set(t, (tc.get(t) || 0) + 1);
    return { question: q, total: hits.length, hits, topics: [...tc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([topic, count]) => ({ topic, count })) };
  }

  function remove(id) {
    const e = data.entries.find((x) => x.id === id);
    if (!e) return false;
    data.entries = data.entries.filter((x) => x !== e);
    index.remove(e.id);
    if (e.key) removed.add(e.key);
    save();
    return true;
  }

  /** Erases a range, a kind, or everything (all: true also forgets what was erased, so sources may come back). */
  function erase(f = {}) {
    if (f.all) {
      const n = data.entries.length;
      for (const e of data.entries) { index.remove(e.id); if (e.key) removed.add(e.key); }
      data.entries = [];
      save();
      return n;
    }
    const gone = data.entries.filter((e) => inRange(e, f));
    for (const e of gone) { index.remove(e.id); if (e.key) removed.add(e.key); }
    const ids = new Set(gone.map((e) => e.id));
    data.entries = data.entries.filter((e) => !ids.has(e.id));
    save();
    return gone.length;
  }

  /** The timeline as Markdown (by day, newest first) or JSON. */
  function exportAs(format = 'md', f = {}, labels = {}) {
    const entries = data.entries.filter((e) => inRange(e, f)).sort((a, b) => b.at - a.at);
    if (format === 'json') return JSON.stringify({ app: 'hivedesk', kind: 'second-brain', version: 1, exportedAt: new Date(now()).toISOString(), entries: entries.map(({ key, ...e }) => ({ ...e, at: new Date(e.at).toISOString() })) }, null, 1);
    const L = { title: 'Second brain', topics: 'Topics', study: 'Study', read: 'Reading', chat: 'Chat', note: 'Note', ...labels };
    const out = [`# ${L.title}`, ''];
    let day = '';
    for (const e of entries) {
      const d = new Date(e.at).toISOString().slice(0, 10);
      if (d !== day) { out.push(`## ${d}`, ''); day = d; }
      out.push(`### ${L[e.kind] || e.kind}: ${e.title}`, '');
      if (e.topics.length) out.push(`*${L.topics}: ${e.topics.join(', ')}*`, '');
      if (e.text) out.push(e.text.trim(), '');
    }
    return out.join('\n');
  }

  return {
    put, list, graph, ask, remove, erase, exportAs,
    has: (key) => data.entries.some((e) => e.key === key),
    settings: () => ({ ...data.settings }),
    setSettings(patch = {}) {
      for (const k of Object.keys(BRAIN_DEFAULTS)) if (typeof patch[k] === 'boolean') data.settings[k] = patch[k];
      save();
      return { ...data.settings };
    },
    stats() {
      const byKind = {};
      for (const e of data.entries) byKind[e.kind] = (byKind[e.kind] || 0) + 1;
      return { entries: data.entries.length, byKind, first: data.entries.reduce((m, e) => Math.min(m, e.at), Infinity) === Infinity ? null : data.entries.reduce((m, e) => Math.min(m, e.at), Infinity) };
    },
    save
  };
}

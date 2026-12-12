// Deep research of the chat: a question becomes a few smaller questions, each one is looked up in the person's
// files, the offline encyclopedias and (only when the person turns it on) the web, and the model writes a report
// that cites every source by number, with the list of sources at the end. Each step is reported for the
// progress view. Pure: the model and the searches are passed in (the plug-in gives the real ones, tests fakes).
import { buildIndex, searchIndex } from '../agents/search.js';

const strip = (s) => String(s || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();

/** The smaller questions a planning answer lists (numbered or bulleted lines), at most `max`, never empty. */
export function parsePlan(text, question, max = 3) {
  const lines = strip(text).split(/\r?\n/).map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').replace(/\*\*/g, '').trim())
    .filter((l) => l.length > 8 && l.length < 240 && !/^(?:here|aqui|sub-?questions?|perguntas?)\b.*:$/i.test(l));
  const seen = new Set();
  const out = [];
  for (const l of lines) { const k = l.toLowerCase(); if (!seen.has(k)) { seen.add(k); out.push(l); } if (out.length >= max) break; }
  return out.length ? out : [String(question).trim()];
}

/** A source of the person's files: [{ name, text }] searched with the same BM25 as the custom assistants. */
export function filesSource(files) {
  const list = (Array.isArray(files) ? files : []).filter((f) => f && typeof f.text === 'string' && f.text.trim()).slice(0, 30);
  if (!list.length) return null;
  const index = buildIndex(list.map((f, i) => ({ id: `f${i}`, name: String(f.name || `file ${i + 1}`).slice(0, 120), text: f.text.slice(0, 2_000_000) })));
  return { id: 'files', search: async (q) => searchIndex(index, q, 3).filter((h) => h.score > 0).map((h) => ({ title: h.file, file: h.file, text: h.text })) };
}

/** Numbers the sources once each (same title and start of text = same source). */
export function collect(found) {
  const out = [];
  const key = (x) => `${x.title}|${String(x.text).slice(0, 80)}`;
  const seen = new Map();
  for (const x of found) {
    const k = key(x);
    if (seen.has(k)) continue;
    seen.set(k, out.length + 1);
    out.push({ n: out.length + 1, kind: x.kind, title: String(x.title || '').slice(0, 200), url: x.url || null, file: x.file || null, text: String(x.text || '').replace(/\s+/g, ' ').trim() });
  }
  return out;
}

/** The writing prompt: the question, the numbered sources (cut to fit) and the rules of the report. */
export function reportMessages({ question, sources, lang = 'en', budget = 6000 }) {
  const per = Math.max(300, Math.floor(budget / Math.max(1, sources.length)));
  const block = sources.map((s) => `[${s.n}] ${s.title}${s.url ? ` (${s.url})` : ''}\n${s.text.slice(0, per)}`).join('\n\n');
  const system = 'You write research reports for a student. Use only the numbered sources below for facts, cite them inline as [1], [2] right after each fact, '
    + 'organize the report with a short introduction, sections with headings and a conclusion, and say plainly when the sources do not answer a part. '
    + `Write in the language of this locale: ${lang}. Do not add a list of sources at the end; it is added for you.`;
  const user = `Question: ${question}\n\nSources:\n${block || '(no sources were found)'}`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

/** The list of sources under the report. */
export function sourcesList(sources, heading = 'Sources') {
  if (!sources.length) return '';
  return `\n\n## ${heading}\n\n${sources.map((s) => `${s.n}. ${s.title}${s.url ? ` - ${s.url}` : ''}${s.kind ? ` (${s.kind})` : ''}`).join('\n')}\n`;
}

/**
 * Runs one research.
 * @param {{ question: string, lang?: string, ask: (o: { messages: any[], maxTokens?: number, temperature?: number, signal?: AbortSignal, onToken?: (t: string) => void }) => Promise<{ text: string }>,
 *   sources: Array<{ id: 'files'|'wiki'|'web', search: (q: string) => Promise<Array<{ title: string, text: string, url?: string, file?: string }>> } | null>,
 *   onStep?: (s: object) => void, onToken?: (t: string) => void, signal?: AbortSignal, maxSub?: number, heading?: string, budget?: number }} o
 * @returns {Promise<{ text: string, report: string, sources: object[], questions: string[] }>}
 */
export async function runResearch(o) {
  const question = String(o.question || '').trim();
  if (!question) throw Object.assign(new Error('Say what to research.'), { code: 'bad_request' });
  const step = (s) => { try { o.onStep?.(s); } catch { /* the view */ } };
  const live = (o.sources || []).filter(Boolean);
  // 1. plan
  step({ phase: 'plan' });
  let questions = [question];
  try {
    const r = await o.ask({
      messages: [
        { role: 'system', content: `Split the research question into at most ${o.maxSub || 3} short search questions that together answer it. One per line, no numbering, no other text. Language: ${o.lang || 'en'}.` },
        { role: 'user', content: question }
      ],
      maxTokens: 160, temperature: 0.3, signal: o.signal
    });
    questions = parsePlan(r?.text, question, o.maxSub || 3);
  } catch (err) { if (o.signal?.aborted) throw err; }
  if (!questions.some((q) => q.toLowerCase() === question.toLowerCase())) questions = [question, ...questions].slice(0, (o.maxSub || 3) + 1);
  step({ phase: 'plan', questions });
  // 2. look up every question in every source
  const found = [];
  for (const q of questions) {
    for (const src of live) {
      if (o.signal?.aborted) throw Object.assign(new Error('stopped'), { code: 'stopped' });
      step({ phase: 'search', question: q, source: src.id });
      let hits = [];
      try { hits = (await src.search(q)) || []; } catch (err) { step({ phase: 'search', question: q, source: src.id, error: String(err?.message || err).slice(0, 200) }); }
      for (const h of hits.slice(0, 3)) found.push({ ...h, kind: src.id });
      step({ phase: 'found', question: q, source: src.id, count: hits.length });
    }
  }
  const sources = collect(found).slice(0, 12);
  step({ phase: 'read', sources: sources.map(({ n, kind, title, url }) => ({ n, kind, title, url })) });
  // 3. write the report
  step({ phase: 'write' });
  let report = '';
  const r = await o.ask({ messages: reportMessages({ question, sources, lang: o.lang, budget: o.budget }), maxTokens: 1400, temperature: 0.4, signal: o.signal, onToken: (t) => { report += t; o.onToken?.(t); } });
  report = strip(r?.text || report);
  const tail = sourcesList(sources, o.heading);
  o.onToken?.(tail);
  step({ phase: 'done', sources: sources.length });
  return { text: report + tail, report, sources, questions };
}

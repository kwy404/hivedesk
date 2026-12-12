// The second brain plug-in: brain.* commands over the timeline (src/learn/timeline.js). When the person turns it
// on, it gathers what they studied (flashcards made and reviewed, quizzes and simulados, paper projects from
// src/study), what they read (files added to the personal knowledge base of src/learn/kb.js, offline encyclopedia
// articles opened in src/knowledge) and the chats they opted in to the knowledge base (the same per chat switch
// as "What I learned about you"), and their own notes. Nothing is gathered while it is off.
//
//   brain.state {}                                   -> { settings, stats, topics }
//   brain.settings { enabled?, study?, reading?, chats? }
//   brain.timeline { from?, to?, kind?, topic?, limit?, offset? } -> { total, entries }
//   brain.search { query, limit? }                   plain words, with when and what -> { question, hits, topics }
//   brain.graph { from?, to?, limit? }               -> { nodes, edges }
//   brain.add { title, text?, kind?, topics?, at? }  -> { entry }
//   brain.remove { id } / brain.erase { from?, to?, kind?, all? }
//   brain.export { format: 'md'|'json', from?, to? } -> { name, mime, text }
import path from 'node:path';
import { createTimeline } from './timeline.js';
import { createStudyStore } from '../study/store.js';

const fail = (code, message) => Object.assign(new Error(message), { code });
const day = (t) => new Date(t).toISOString().slice(0, 10);

/**
 * @param {{ home: string, kb?: object|null, now?: () => number, study?: ReturnType<typeof createStudyStore>|null }} o
 */
export function createSecondBrain(o) {
  const tl = createTimeline({ file: o.home ? path.join(o.home, 'learn', 'timeline.json') : null, now: o.now });
  let study = o.study;
  const studyStore = () => {
    if (study === undefined) { try { study = o.home ? createStudyStore(o.home) : null; } catch { study = null; } }
    return study;
  };

  /** Gathers the sources the person allowed (idempotent: every source has a stable key). */
  function sync() {
    const s = tl.settings();
    if (!s.enabled) return 0;
    let n = 0;
    const put = (spec) => { if (tl.put(spec, { persist: false })) n++; };
    const st = s.study ? studyStore() : null;
    if (st) {
      const cards = new Map();
      for (const c of st.cards.all()) {
        const k = `${c.subject || ''}|${day(c.created || 0)}`;
        if (!cards.has(k)) cards.set(k, { subject: c.subject || '', at: c.created || 0, fronts: [] });
        cards.get(k).fronts.push(c.front);
      }
      for (const [k, g] of cards) put({ key: `cards:${k}`, kind: 'study', subject: g.subject || undefined, title: `Flashcards${g.subject ? `: ${g.subject}` : ''} (${g.fronts.length})`, text: g.fronts.slice(0, 40).join('\n'), at: g.at, source: { type: 'cards' } });
      const reviews = new Map();
      for (const r of st.reviews.all()) {
        const k = `${r.subject || ''}|${day(r.at || 0)}`;
        const g = reviews.get(k) || { subject: r.subject || '', at: r.at, n: 0 };
        g.n++;
        g.at = Math.max(g.at, r.at);
        reviews.set(k, g);
      }
      for (const [k, g] of reviews) put({ key: `reviews:${k}`, kind: 'study', subject: g.subject || undefined, title: `Review${g.subject ? `: ${g.subject}` : ''} (${g.n})`, text: '', at: g.at, source: { type: 'reviews' } });
      for (const r of st.results.all()) {
        const subjects = Object.keys(r.bySubject || {}).filter(Boolean);
        put({ key: `result:${r.at}`, kind: 'study', subject: subjects[0] || r.topic || undefined, topics: subjects.slice(1), title: `Quiz${r.topic ? `: ${r.topic}` : ''} ${r.right}/${r.total}`, text: [r.topic, r.banca !== 'generic' ? r.banca : '', ...subjects].filter(Boolean).join(', '), at: r.at, source: { type: 'quiz' } });
      }
      for (const p of st.projects.list()) {
        const text = [(p.chapters || []).map((c) => c.title).join(', '), ...(p.chapters || []).map((c) => String(c.markdown || '').slice(0, 600))].join('\n').slice(0, 3000);
        put({ key: `project:${p.id}`, kind: 'study', title: p.title || 'Project', text, at: p.updated || p.created || 0, source: { type: 'project', id: p.id } });
      }
    }
    const kb = o.kb;
    if (kb) {
      for (const d of kb.list()) {
        const isChat = d.kind === 'chat';
        if (isChat ? !s.chats : !s.reading) continue;
        const text = (kb.chunksOf(d.id) || []).slice(0, 3).map((c) => c.text).join('\n').slice(0, 3000);
        put({ key: `kb:${d.key || d.id}`, kind: isChat ? 'chat' : d.kind === 'note' ? 'note' : 'read', title: d.name, text, at: Date.parse(d.addedAt) || 0, source: { type: 'kb', id: d.id, ...(d.chatId ? { chatId: d.chatId } : {}) } });
      }
    }
    if (n) tl.save();
    return n;
  }

  const need = () => { if (!tl.settings().enabled) throw fail('disabled', 'The second brain is off. Turn it on first.'); };

  return {
    timeline: tl,
    sync,
    state() {
      sync();
      return { settings: tl.settings(), stats: tl.stats(), topics: tl.graph({ limit: 12 }).nodes.map((x) => ({ topic: x.label, count: x.count })) };
    },
    settings(p) { const r = tl.setSettings(p); sync(); return r; },
    list(f = {}) { sync(); return tl.list(f); },
    search(d = {}) { sync(); return tl.ask(String(d.query || '').slice(0, 500), { limit: Math.min(50, Number(d.limit) || 20) }); },
    graph(f = {}) { sync(); return tl.graph(f); },
    add(d = {}) {
      need();
      if (!String(d.title || d.text || '').trim()) throw fail('bad_request', 'Write something to keep.');
      return { entry: tl.put({ kind: d.kind || 'note', title: d.title || String(d.text).slice(0, 80), text: d.text, topics: d.topics, subject: d.subject, at: d.at }) };
    },
    /** An offline article the person opened (src/knowledge), when reading is on. */
    recordRead(a) {
      const s = tl.settings();
      if (!s.enabled || !s.reading || !a?.title) return null;
      return tl.put({ key: `zim:${a.pack}:${a.url}:${day((o.now || Date.now)())}`, kind: 'read', title: `${a.title} (${a.packTitle || a.pack})`, text: String(a.text || '').slice(0, 1500), source: { type: 'offline', pack: a.pack, url: a.url } });
    },
    remove: (d = {}) => ({ removed: tl.remove(String(d.id || '')) }),
    erase: (d = {}) => ({ erased: tl.erase({ from: d.from ?? null, to: d.to ?? null, kind: d.kind || null, all: d.all === true }) }),
    export(d = {}) {
      const fmt = d.format === 'json' ? 'json' : 'md';
      const text = tl.exportAs(fmt, { from: d.from ?? null, to: d.to ?? null }, d.labels || {});
      return { name: `second-brain-${day((o.now || Date.now)())}.${fmt}`, mime: fmt === 'json' ? 'application/json' : 'text/markdown', text };
    },
    /** The chat tool: the person's own timeline. */
    chatToolset() {
      return {
        list: () => (tl.settings().enabled && tl.stats().entries ? [{
          name: 'my_timeline',
          description: 'Searches what the person studied, read and talked about over time on this computer (their second brain). Use it for questions like "what did I study about biochemistry last month?". Pass their question as it is.',
          params: { question: 'string' }
        }] : []),
        run: async (call) => {
          sync();
          const r = tl.ask(String(call?.args?.question || ''), { limit: 8 });
          if (!r.hits.length) return { text: 'Nothing in the timeline for that.' };
          return { sources: r.hits.map((e) => ({ kind: 'doc', title: e.title, doc: `Timeline ${day(e.at)}: ${e.title}`, text: `${e.kind}; topics: ${e.topics.join(', ')}\n${String(e.text || '').slice(0, 800)}` })) };
        }
      };
    }
  };
}

/** The plug-in entry. */
export default function secondBrainPlugin({ bus, server, config = {}, learn = null }) {
  if (!config.home || !server) return null;
  const b = createSecondBrain({ home: config.home, kb: learn?.kb || null });
  const changed = () => { try { bus?.live?.('brain.changed', {}); } catch { /* fine */ } };
  const cmd = (name, fn, mutates = false) => server.command(name, async (d, client, ctx) => {
    const kind = ctx?.origin?.kind || 'user';
    if (kind !== 'user' || (d && typeof d === 'object' && d.as)) throw fail('forbidden', 'This is for the person at this computer.');
    const r = await fn(d || {});
    if (mutates) changed();
    return r;
  }, { local: true });
  cmd('brain.state', () => b.state());
  cmd('brain.settings', (d) => b.settings(d), true);
  cmd('brain.timeline', (d) => b.list(d));
  cmd('brain.search', (d) => b.search(d));
  cmd('brain.graph', (d) => b.graph(d));
  cmd('brain.add', (d) => b.add(d), true);
  cmd('brain.remove', (d) => b.remove(d), true);
  cmd('brain.erase', (d) => b.erase(d), true);
  cmd('brain.export', (d) => b.export(d));
  return b;
}

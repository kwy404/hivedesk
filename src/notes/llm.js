// Notes of a class or a meeting by the local chat model: summary, decisions, tasks, key terms and flashcards as
// JSON (grammar constrained where the backend supports a schema). A long transcript is read in parts and the
// part notes are merged in a last call. Anything the model gets wrong falls back to src/notes/rules.js.
import { LANGS } from '../../ui/listen/text.js';
import { rulesNotes } from './rules.js';

export const NOTES_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    decisions: { type: 'array', items: { type: 'string' } },
    tasks: { type: 'array', items: { type: 'object', properties: { task: { type: 'string' }, who: { type: 'string' }, when: { type: 'string' } }, required: ['task'] } },
    terms: { type: 'array', items: { type: 'object', properties: { term: { type: 'string' }, meaning: { type: 'string' } }, required: ['term', 'meaning'] } },
    flashcards: { type: 'array', items: { type: 'object', properties: { front: { type: 'string' }, back: { type: 'string' } }, required: ['front', 'back'] } }
  },
  required: ['summary', 'decisions', 'tasks', 'terms', 'flashcards']
};

const KIND = { class: 'a class or lecture', meeting: 'a meeting' };

/** The transcript as plain lines "Speaker 1: text" for the prompt, cut into parts of about maxChars. */
export function transcriptParts(lines, maxChars = 6000) {
  const parts = [];
  let cur = '';
  for (const l of lines || []) {
    const row = `${l.speaker ? `${l.speaker}: ` : ''}${String(l.text || '').trim()}\n`;
    if (cur && cur.length + row.length > maxChars) { parts.push(cur); cur = ''; }
    cur += row.length > maxChars ? `${row.slice(0, maxChars)}\n` : row;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

export function notesMessages(text, { kind = 'class', lang = 'en', part = 0, parts = 1 } = {}) {
  const language = LANGS[lang] || 'the language of the transcript';
  return [
    { role: 'system', content: [
      `You turn the transcript of ${KIND[kind] || KIND.class} into study and work notes. Write everything in ${language}.`,
      parts > 1 ? `This is part ${part + 1} of ${parts} of the transcript.` : '',
      'Answer ONLY with JSON: {"title": short title, "summary": 3 to 6 sentences, "decisions": [what was decided], "tasks": [{"task", "who" if said, "when" if said}],',
      '"terms": [{"term", "meaning": one sentence}], "flashcards": [{"front": a question, "back": the short answer}]}.',
      'Use only what the transcript says; an empty list when there is nothing (a class often has no decisions). 4 to 12 flashcards about the content.',
      'The transcript comes from automatic speech recognition: fix obvious recognition mistakes silently. Speaker names are guesses from the sound.'
    ].filter(Boolean).join(' ') },
    { role: 'user', content: text }
  ];
}

export function mergeMessages(partNotes, { kind = 'class', lang = 'en' } = {}) {
  const language = LANGS[lang] || 'the language of the notes';
  return [
    { role: 'system', content: `Merge the notes of the parts of ${KIND[kind] || KIND.class} into one set of notes in ${language}. Remove repeats, keep every decision and task. Answer ONLY with JSON in the same shape: {"title","summary","decisions","tasks","terms","flashcards"}. The summary has 4 to 8 sentences about the whole.` },
    { role: 'user', content: JSON.stringify(partNotes).slice(0, 14000) }
  ];
}

/** The JSON object in a model answer (a fenced block, extra text around it, a think block before it). */
export function parseJson(text) {
  let s = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1];
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

const str = (v, max = 600) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** A model answer as clean notes, or null when it has no usable summary. */
export function cleanNotes(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const list = (v) => (Array.isArray(v) ? v : []);
  const summary = str(raw.summary, 4000);
  if (summary.length < 10) return null;
  return {
    title: str(raw.title, 120),
    summary,
    decisions: list(raw.decisions).map((d) => str(typeof d === 'string' ? d : d?.decision || d?.text)).filter(Boolean).slice(0, 30),
    tasks: list(raw.tasks).map((x) => (typeof x === 'string' ? { task: str(x) } : { task: str(x?.task || x?.text), ...(str(x?.who, 80) ? { who: str(x.who, 80) } : {}), ...(str(x?.when, 80) ? { when: str(x.when, 80) } : {}) })).filter((x) => x.task).slice(0, 40),
    terms: list(raw.terms).map((x) => ({ term: str(x?.term, 120), meaning: str(x?.meaning || x?.definition) })).filter((x) => x.term).slice(0, 40),
    flashcards: list(raw.flashcards).map((x) => ({ front: str(x?.front || x?.question), back: str(x?.back || x?.answer) })).filter((x) => x.front && x.back).slice(0, 60)
  };
}

/**
 * Notes for a transcript: by the model when `ask` is given and answers well, else by the rules.
 * @param {Array<{ t0: number, text: string, speaker?: string }>} lines
 * @param {{ ask?: Function|null, kind?: string, lang?: string, onPart?: (i: number, n: number) => void, signal?: AbortSignal }} o
 */
export async function makeNotes(lines, { ask = null, kind = 'class', lang = 'en', onPart = () => {}, signal } = {}) {
  const fallback = (why) => ({ ...rulesNotes(lines, { lang }), ...(why ? { note: why } : {}) });
  if (!ask) return fallback('no_model');
  const parts = transcriptParts(lines);
  if (!parts.length) return fallback('empty');
  const results = [];
  try {
    for (let i = 0; i < parts.length; i++) {
      onPart(i, parts.length);
      const r = await ask({ messages: notesMessages(parts[i], { kind, lang, part: i, parts: parts.length }), schema: NOTES_SCHEMA, maxTokens: 1500, temperature: 0.2, signal });
      const n = cleanNotes(parseJson(r?.text));
      if (n) results.push(n);
    }
    if (!results.length) return fallback('model_unusable');
    if (results.length === 1) return { ...results[0], by: 'model' };
    const merged = cleanNotes(parseJson((await ask({ messages: mergeMessages(results, { kind, lang }), schema: NOTES_SCHEMA, maxTokens: 2000, temperature: 0.2, signal }))?.text));
    if (merged) return { ...merged, by: 'model' };
    // the merge failed: join the parts as they are
    return {
      title: results[0].title, summary: results.map((x) => x.summary).join(' '),
      decisions: results.flatMap((x) => x.decisions), tasks: results.flatMap((x) => x.tasks),
      terms: results.flatMap((x) => x.terms).slice(0, 40), flashcards: results.flatMap((x) => x.flashcards).slice(0, 60), by: 'model'
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return fallback('model_failed');
  }
}

/** The notes as Markdown (also the source of the DOCX and PDF exports through files.make). */
export function notesMarkdown(note, L = {}) {
  const n = note.notes || {};
  const label = (k, d) => L[k] || d;
  const out = [`# ${note.title || label('untitled', 'Notes')}`, ''];
  if (note.created) out.push(`_${new Date(note.created).toISOString().slice(0, 10)}${note.duration ? ` · ${Math.round(note.duration / 60)} min` : ''}_`, '');
  if (n.summary) out.push(`## ${label('summary', 'Summary')}`, '', n.summary, '');
  if (n.decisions?.length) out.push(`## ${label('decisions', 'Decisions')}`, '', ...n.decisions.map((d) => `- ${d}`), '');
  if (n.tasks?.length) out.push(`## ${label('tasks', 'Tasks')}`, '', ...n.tasks.map((x) => `- [ ] ${x.task}${x.who ? ` (${x.who})` : ''}${x.when ? `, ${x.when}` : ''}`), '');
  if (n.terms?.length) out.push(`## ${label('terms', 'Key terms')}`, '', ...n.terms.map((x) => `- **${x.term}**${x.meaning ? `: ${x.meaning}` : ''}`), '');
  if (n.flashcards?.length) out.push(`## ${label('flashcards', 'Flashcards')}`, '', `| ${label('front', 'Question')} | ${label('back', 'Answer')} |`, '|---|---|', ...n.flashcards.map((c) => `| ${c.front.replace(/\|/g, '/')} | ${c.back.replace(/\|/g, '/')} |`), '');
  if (note.transcript?.length) {
    out.push(`## ${label('transcript', 'Transcript')}`, '');
    for (const l of note.transcript) {
      const s = Math.floor(l.t0 || 0);
      out.push(`**${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}** ${l.speaker ? `${l.speaker}: ` : ''}${l.text}`, '');
    }
  }
  return out.join('\n');
}

// Understanding short, vague or misspelled requests in every mode: the brief pass of src/learn/brief.js
// (deterministic abbreviation and typo fixes, then one short model turn that writes the brief) for the paths
// that do not go through the assisted answer: the fast chat answer, study tools, files, and the requests the
// chat hands to the video maker, the developer crew and computer control (assist.understand).
// Isomorphic, no node imports.
import { expandRequest, normalizePrompt, needsBrief, briefToPrompt } from '../learn/brief.js';

export { briefToPrompt, normalizePrompt, needsBrief };

export const MODES = Object.freeze(['chat', 'study', 'files', 'image', 'video', 'dev', 'control']);

const STUDY_TASKS = new Set(['explain', 'summarize', 'quiz', 'flashcards', 'solve', 'essay', 'references', 'slides', 'planner', 'redacao', 'translate', 'formal']);

/**
 * The brief mode of a chat turn.
 * @param {{ task?: string, file?: string|boolean, mode?: string }} o
 */
export function modeOf(o = {}) {
  if (MODES.includes(o.mode)) return o.mode;
  if (o.task === 'code') return 'dev';
  if (o.file) return 'files';
  if (STUDY_TASKS.has(o.task)) return 'study';
  return 'chat';
}

/** A brief the person edited in the chat: only known fields, short strings. */
export function cleanBrief(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  const s = (v, n = 600) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
  const l = (v) => (Array.isArray(v) ? v.map((x) => s(x, 200)).filter(Boolean).slice(0, 8) : []);
  const out = { request: s(b.request, 1500), goal: s(b.goal), audience: s(b.audience), format: s(b.format), length: s(b.length), style: s(b.style), constraints: l(b.constraints), assumptions: l(b.assumptions), question: null, edited: true };
  return out.request || out.goal ? out : null;
}

/**
 * The brief of one request.
 * @param {{ turn: Function, text: string, mode?: string, lang?: string, history?: any[], profile?: string, today?: string,
 *   signal?: AbortSignal, brief?: object|null, enabled?: boolean, allowQuestion?: boolean, strict?: boolean, task?: string }} o
 *   brief: a brief the person edited (used as it is); enabled false: only the deterministic fixes;
 *   strict: only a request that looksSloppy gets the model turn (the fast answer)
 * @returns {Promise<{ brief: object|null, question: string|null, fixes: Array<[string,string]>, normalized: string, used: boolean }>}
 */
export async function understandRequest(o) {
  const edited = cleanBrief(o.brief);
  if (edited) return { brief: edited, question: null, fixes: [], normalized: edited.request || o.text, used: true };
  if (o.enabled === false) {
    const n = normalizePrompt(o.text);
    return { brief: null, question: null, fixes: n.fixes, normalized: n.text, used: n.fixes.length > 0 };
  }
  if (o.strict && !looksSloppy(o.text, o.mode, o.task)) {
    const n = normalizePrompt(o.text);
    return { brief: null, question: null, fixes: n.fixes, normalized: n.text, used: false };
  }
  const r = await expandRequest({ turn: o.turn, text: o.text, mode: modeOf({ mode: o.mode }), lang: o.lang, history: o.history || [], profile: o.profile, today: o.today, signal: o.signal, allowQuestion: o.allowQuestion });
  return { brief: r.brief, question: r.question, fixes: r.fixes, normalized: r.normalized, used: r.used };
}

const QUESTION = /\?\s*$|^(?:qual|quais|que|o que|como|por ?que|quando|onde|quem|quanto|what|which|how|why|when|where|who|cu[aá]l|c[oó]mo|qu[eé]|quel|comment|was|wie|warum|cosa|come|perch[eé])\b/i;

// Tasks whose message is the material to work on (an essay to grade, a text to translate), not a request.
const CONTENT_TASKS = new Set(['redacao', 'translate', 'formal', 'summarize', 'references']);

/**
 * The fast answer's test: a request that really is short or sloppy (chat abbreviations, typos, a few words).
 * A clear request of normal length goes straight to the answer, without the extra model turn.
 */
export function looksSloppy(text, mode, task) {
  if (CONTENT_TASKS.has(task)) return false;
  const s = String(text || '').trim();
  const n = normalizePrompt(s);
  if (!needsBrief(s, { mode, fixes: n.fixes.length })) return false;
  // A question ("qual o codigo?", "what is a cell?") is answered as it is, unless it is full of chat shorthand.
  if (QUESTION.test(s) && n.fixes.length < 2) return false;
  return n.fixes.length >= 1 || s.split(/\s+/).length <= 6;
}

/** The request to hand to a feature: the corrected request of the brief, else the text with the fixes. */
export function requestOf(u, text) {
  return (u?.brief?.request || u?.normalized || text || '').trim();
}

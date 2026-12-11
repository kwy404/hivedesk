// Learning from feedback: thumbs up and down and the person's edits of answers become examples. For a new
// request, the most similar past examples are retrieved and given to the model as guidance (what the person
// liked, what they corrected, what to avoid). Approved examples (thumbs up and edits) are also the dataset for
// the optional local fine-tune (lora.js). One JSON file under the learn folder; nothing leaves the machine.
import fs from 'node:fs';
import path from 'node:path';
import { createIndex, similarity } from '../assist/bm25.js';

export const FEEDBACK_LIMITS = Object.freeze({ examples: 2000, prompt: 4000, answer: 8000, note: 500 });
const fail = (code, message) => Object.assign(new Error(message), { code });
const cut = (s, n) => String(s ?? '').slice(0, n);

/**
 * @param {{ file?: string | null, now?: () => number }} o  file: null keeps everything in memory (tests)
 */
export function createFeedback(o = {}) {
  const now = o.now || Date.now;
  let data = { examples: [] };
  if (o.file) { try { const d = JSON.parse(fs.readFileSync(o.file, 'utf8')); if (Array.isArray(d.examples)) data = d; } catch { /* new */ } }
  const index = createIndex();
  const reindex = () => { for (const it of index.items()) index.remove(it.id); for (const e of data.examples) index.add({ id: e.id, text: e.prompt }); };
  reindex();
  let seq = 0;

  function save() {
    if (!o.file) return;
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    const tmp = `${o.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, o.file);
  }

  /**
   * Records a rating or an edit of one answer. The same answer (msgId) rated again replaces the old record.
   * @param {{ msgId?: string, chatId?: string, prompt: string, answer: string, rating?: 1|-1|0, edited?: string, note?: string }} spec
   *   rating 0 with no edit removes the record (the person took the thumb back).
   */
  function record(spec = {}) {
    const prompt = cut(spec.prompt, FEEDBACK_LIMITS.prompt).trim();
    const answer = cut(spec.answer, FEEDBACK_LIMITS.answer).trim();
    if (!prompt || !answer) throw fail('bad_request', 'Feedback needs the request and the answer.');
    const msgId = spec.msgId ? cut(spec.msgId, 80) : null;
    const old = msgId ? data.examples.find((e) => e.msgId === msgId) : null;
    const rating = spec.rating === 1 || spec.rating === -1 ? spec.rating : 0;
    const edited = spec.edited != null ? cut(spec.edited, FEEDBACK_LIMITS.answer).trim() : old?.edited || '';
    if (old) { data.examples = data.examples.filter((e) => e !== old); index.remove(old.id); }
    if (!rating && !edited) { save(); return null; }
    if (data.examples.length >= FEEDBACK_LIMITS.examples) {
      // Over the cap: the oldest plain ratings go first, edits are kept longer.
      const victim = data.examples.find((e) => !e.edited) || data.examples[0];
      data.examples = data.examples.filter((e) => e !== victim);
      index.remove(victim.id);
    }
    const ex = {
      id: `f${now().toString(36)}${(++seq).toString(36)}`, ...(msgId ? { msgId } : {}), ...(spec.chatId ? { chatId: cut(spec.chatId, 80) } : {}),
      prompt, answer, rating: edited && !rating ? 1 : rating, ...(edited && edited !== answer ? { edited } : {}),
      ...(spec.note ? { note: cut(spec.note, FEEDBACK_LIMITS.note).trim() } : {}), at: new Date(now()).toISOString()
    };
    data.examples.push(ex);
    index.add({ id: ex.id, text: ex.prompt });
    save();
    return { ...ex };
  }

  function remove(id) {
    const n = data.examples.length;
    data.examples = data.examples.filter((e) => e.id !== id);
    if (n === data.examples.length) return false;
    index.remove(id);
    save();
    return true;
  }

  /**
   * The past examples most similar to a request.
   * @param {string} prompt
   * @param {{ limit?: number, minScore?: number }} [so]
   */
  function similar(prompt, so = {}) {
    const byId = new Map(data.examples.map((e) => [e.id, e]));
    // BM25 scores are small while there are few examples (every word is common), so a clear word overlap counts too.
    const min = so.minScore ?? 1.2;
    return index.search(prompt, { limit: (so.limit || 3) * 3 })
      .map((h) => ({ ...byId.get(h.item.id), score: Math.round(h.score * 100) / 100 }))
      .filter((e) => e.id && (e.score >= min || similarity(prompt, e.prompt) >= 0.34))
      .slice(0, so.limit || 3);
  }

  /**
   * The guidance block for the system prompt: up to `limit` similar examples, each cut short.
   * @returns {{ text: string, ids: string[] }}
   */
  function guidance(prompt, { limit = 2, chars = 900 } = {}) {
    const hits = similar(prompt, { limit });
    if (!hits.length) return { text: '', ids: [] };
    const lines = ['Feedback the person gave on similar requests before (follow what they liked, avoid what they disliked):'];
    for (const e of hits) {
      lines.push(`Request: ${e.prompt.slice(0, 300)}`);
      if (e.edited) lines.push(`They rewrote your answer to (follow this shape and style):\n${e.edited.slice(0, chars)}`);
      else if (e.rating > 0) lines.push(`They liked this answer:\n${e.answer.slice(0, chars)}`);
      else lines.push(`They disliked this answer${e.note ? ` (their reason: ${e.note})` : ''}; do it differently:\n${e.answer.slice(0, Math.floor(chars / 2))}`);
    }
    return { text: lines.join('\n'), ids: hits.map((e) => e.id) };
  }

  /** The approved pairs (liked answers and the person's edits) for fine-tuning, oldest first. */
  function approved() {
    return data.examples.filter((e) => e.rating > 0 || e.edited).map((e) => ({ id: e.id, prompt: e.prompt, answer: e.edited || e.answer }));
  }

  return {
    record, remove, similar, guidance, approved,
    list: () => data.examples.map((e) => ({ ...e })),
    get size() { return data.examples.length; },
    stats: () => ({ total: data.examples.length, up: data.examples.filter((e) => e.rating > 0 && !e.edited).length, down: data.examples.filter((e) => e.rating < 0).length, edits: data.examples.filter((e) => e.edited).length }),
    clear() { data = { examples: [] }; reindex(); save(); },
    export: () => JSON.parse(JSON.stringify(data.examples))
  };
}

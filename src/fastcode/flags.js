// The speed settings of the local model for code: which speculative decoding to use and how the KV cache of the
// project context is kept between turns. Pure decisions (table tested); src/brain/runtime-server.js turns them
// into llama-server flags and src/brain/local.js into node-llama-cpp token predictors.
//
//   draft model   a tiny model of the same family (it must share the tokenizer, src/brain/catalog/families.js
//                 DRAFTS) guesses the next tokens and the big model checks them in one pass. Only when that tiny
//                 model is already installed (nothing is downloaded for this).
//   n-gram        prompt lookup: the next tokens are guessed from text already in the prompt. An edit repeats most
//                 of the file it changes, so this is the big win for edits, and it needs no second model.
//   KV reuse      cache_prompt on every request and the same slot for the same project, so the project context
//                 (the instructions and the files read) is evaluated once and reused on the next turn.
import { DRAFTS } from '../brain/catalog/families.js';
import { llamaServerArgs } from '../brain/runtime-server.js';

/** Tasks that repeat text of the prompt in the answer (prompt lookup helps most there). */
export const LOOKUP_TASKS = Object.freeze(['edit', 'code', 'refactor', 'fix']);

/** The arch type of a catalog entry, from the entry or a model id like "qwen2.5-coder-7b". */
export function archOf(entry) {
  if (entry?.arch?.type) return entry.arch.type;
  const id = String(entry?.id || entry || '').toLowerCase();
  if (/qwen3\.[5-9]/.test(id)) return /a\d+b/.test(id) ? 'qwen35moe' : 'qwen35';
  if (/qwen3/.test(id)) return /a\d+b/.test(id) ? 'qwen3moe' : 'qwen3';
  if (/qwen2/.test(id)) return 'qwen2';
  if (/llama-3/.test(id)) return 'llama';
  if (/gemma-3/.test(id)) return 'gemma3';
  return null;
}

/**
 * The draft model for a model: an installed tiny model of the same tokenizer family, at most a quarter of its
 * size; a coder draft for a coder model when there is one.
 * @param {{ id: string, params?: number, family?: string, arch?: { type?: string } }} model
 * @param {Array<{ id: string, path?: string, params?: number, vocab?: number }>} installed catalog ids on disk (with their file and vocabulary size)
 * @returns {{ id: string, path: string | null } | null}
 */
export function draftFor(model, installed = []) {
  if (!model?.id) return null;
  const type = archOf(model);
  const options = DRAFTS[type] || [];
  if (!options.length) return null;
  const have = new Map(installed.map((m) => [String(m.id).replace(/:.*$/, ''), m]));
  const coder = /coder/.test(model.id) || /coder/.test(model.family || '');
  const order = [...options].sort((a, b) => (coder ? (/coder/.test(b) ? 1 : 0) - (/coder/.test(a) ? 1 : 0) : 0));
  for (const id of order) {
    if (id === model.id.replace(/:.*$/, '')) continue;
    const m = have.get(id);
    if (!m) continue;
    const small = Number(m.params) || Number(/(\d+(?:\.\d+)?)b\b/i.exec(id)?.[1]) || 1;
    const big = Number(model.params) || Number(/(\d+(?:\.\d+)?)b\b/i.exec(model.id)?.[1]) || 0;
    if (big && small * 4 > big) continue;
    // the same arch is not always the same tokenizer (DeepSeek Coder is a llama arch with its own 32k vocabulary):
    // llama-server takes a draft only when the vocabularies differ by at most 128 tokens
    const vb = Number(model.arch?.vocab) || 0;
    const vd = Number(m.vocab) || 0;
    if (vb && vd && Math.abs(vb - vd) > 128) continue;
    return { id, path: m.path || null };
  }
  return null;
}

/**
 * The speed configuration for one kind of work.
 * @param {{ task?: string, model: { id: string, params?: number, family?: string, arch?: object }, installed?: Array<{ id: string, path?: string, params?: number }>,
 *   slots?: number, freeRam?: number | null, draftBytes?: number, ngramSupported?: boolean }} o
 * @returns {{ draft: string | null, draftId: string | null, ngram: boolean, promptLookup: boolean, cacheReuse: number, cachePrompt: true, slots: number, why: string[] }}
 */
export function speedConfig(o) {
  const why = [];
  const task = String(o.task || 'chat');
  const lookupFits = LOOKUP_TASKS.includes(task);
  let draft = draftFor(o.model, o.installed || []);
  // a draft model costs its own RAM: skip it when the machine is short
  if (draft && o.freeRam != null && o.draftBytes && o.freeRam < o.draftBytes * 1.5) { why.push('draft_no_ram'); draft = null; }
  if (draft) why.push('draft_same_family');
  // llama-server takes one kind of speculation: a draft model when there is one, else n-gram lookup for code
  const ngram = !draft && lookupFits && o.ngramSupported !== false;
  if (ngram) why.push('ngram_for_edits');
  return {
    draft: draft?.path || null,
    draftId: draft?.id || null,
    ngram,
    promptLookup: !draft && lookupFits,
    cacheReuse: 256,
    cachePrompt: true,
    slots: Math.max(1, Math.min(4, Math.floor(Number(o.slots) || 2))),
    why: [...why, 'kv_reuse']
  };
}

/**
 * The llama-server command line for code work, from a base configuration (the tuned profile) and the speed one.
 * @param {object} base what llamaServerArgs takes (model, port, ctx, ngl ...)
 * @param {ReturnType<typeof speedConfig>} speed
 */
export function codeServerArgs(base, speed) {
  return llamaServerArgs({ ...base, draft: speed.draft || null, ngram: speed.ngram, slots: speed.slots, cacheReuse: speed.cacheReuse });
}

export { slotFor, cacheFields } from './cache.js';

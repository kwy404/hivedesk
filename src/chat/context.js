// Fits a conversation into the model's context window: the system prompt and the newest messages always
// stay, older turns are dropped first, and a single huge message (a pasted book) is cut in the middle with a
// visible marker. Isomorphic, no imports.

/** Conservative token estimate: about 3.5 characters per token across languages (CJK counts more). */
export function tokens(text) {
  const s = String(text || '');
  let cjk = 0;
  for (const ch of s) { const c = ch.codePointAt(0); if (c >= 0x3000 && c <= 0x9fff) cjk++; else if (c >= 0xac00 && c <= 0xd7af) cjk++; }
  return Math.ceil((s.length - cjk) / 3.5 + cjk * 1.1) + 4;
}

export const CUT_MARK = '\n\n[...]\n\n';

/** Cuts the middle of a text so it is at most maxTok tokens (keeps the start, which usually matters most). */
export function cutMiddle(text, maxTok) {
  const s = String(text || '');
  if (tokens(s) <= maxTok) return s;
  const keep = Math.max(200, Math.floor(maxTok * 3.5) - CUT_MARK.length);
  const head = Math.floor(keep * 0.7);
  return s.slice(0, head) + CUT_MARK + s.slice(s.length - (keep - head));
}

/**
 * @param {{ system: string, messages: Array<{role:'user'|'assistant', content:string}>, ctx: number, reply: number }} o
 *   ctx: context size in tokens; reply: tokens kept free for the answer.
 * @returns {{ messages: Array<{role:string, content:string}>, dropped: number, cut: boolean }}
 */
export function fitContext(o) {
  const ctx = Math.max(1024, o.ctx || 4096);
  const reply = Math.min(Math.max(256, o.reply || 1024), Math.floor(ctx * 0.6));
  let budget = ctx - reply - tokens(o.system) - 16;
  const list = (o.messages || []).filter((m) => m && (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim());
  const out = [];
  let cut = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    const need = tokens(m.content);
    if (need <= budget) { out.unshift({ role: m.role, content: m.content }); budget -= need; continue; }
    // The newest user message must stay: cut it to fit. Older ones are dropped.
    if (!out.length) {
      out.unshift({ role: m.role, content: cutMiddle(m.content, Math.max(64, budget)) });
      cut = true;
      budget = 0;
    }
    break;
  }
  // A conversation must start with the user for most chat templates.
  while (out.length && out[0].role !== 'user') out.shift();
  return { messages: [{ role: 'system', content: o.system }, ...out], dropped: list.length - out.length, cut };
}

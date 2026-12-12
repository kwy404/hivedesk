// KV cache reuse across turns on llama-server: cache_prompt on every request and the same slot for the same
// project or chat, so its context (instructions, files read so far) is evaluated once. No imports, so the
// brain's HTTP client can use it without a cycle.

/** A stable slot for a cache key (the project or chat id), so its prefix stays in the same KV slot. */
export function slotFor(key, slots) {
  const n = Math.max(1, Math.floor(Number(slots) || 1));
  const s = String(key || '');
  if (!s || n === 1) return 0;
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h % n;
}

/** Extra fields of a llama-server request that keep the project context cached between turns. */
export function cacheFields({ cacheKey, slots } = {}) {
  const out = { cache_prompt: true };
  if (cacheKey && slots > 1) out.id_slot = slotFor(cacheKey, slots);
  return out;
}

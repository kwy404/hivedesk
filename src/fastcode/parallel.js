// Parallel sub-agents: implementers that write different files run at the same time when the machine can hold
// the extra work. With one local model each turn waits for the KV slot it gets; with two or more slots (or a
// second model in RAM) the turns really overlap. How many at once follows the free RAM.

/**
 * How many sub-agents may write at once.
 * @param {{ freeRam?: number | null, perAgentBytes?: number, slots?: number, max?: number }} o
 * @returns {{ limit: number, why: 'ram'|'slots'|'max' }}
 */
export function parallelLimit(o = {}) {
  const max = Math.max(1, Math.floor(Number(o.max) || 4));
  const slots = Math.max(1, Math.floor(Number(o.slots) || 1));
  const per = Number(o.perAgentBytes) || 400e6;
  const free = o.freeRam == null ? Infinity : Number(o.freeRam);
  // keep 1 GB for the system and the window
  const byRam = Math.max(1, Math.floor((free - 1e9) / per));
  const limit = Math.max(1, Math.min(max, slots, byRam));
  const why = limit === max ? 'max' : limit === slots && slots <= byRam ? 'slots' : 'ram';
  return { limit, why };
}

/**
 * Splits tasks so no two at the same time change the same file. Returns waves; each wave may run at once.
 * @param {Array<{ files?: string[] }>} tasks
 */
export function independentWaves(tasks) {
  const waves = [];
  for (const t of tasks || []) {
    const files = new Set((t.files || []).map((f) => String(f).replace(/\\/g, '/')));
    let wave = waves.find((w) => ![...files].some((f) => w.files.has(f)));
    if (!wave) { wave = { tasks: [], files: new Set() }; waves.push(wave); }
    wave.tasks.push(t);
    for (const f of files) wave.files.add(f);
  }
  return waves.map((w) => w.tasks);
}

/**
 * Runs fn over items with at most `limit` running at once; results keep the input order.
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, i: number) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
export async function runLimited(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return out;
}

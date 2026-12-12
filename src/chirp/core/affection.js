// The affection meters: every character keeps five numbers (0..100) toward every other character and toward
// the user ('me'): affection, trust, attraction, respect, irritation. They rise and fall with each interaction
// and drive who talks to whom, who defends or insults whom, who dates whom.
export const METERS = ['affection', 'trust', 'attraction', 'respect', 'irritation'];
const BASE = Object.freeze({ affection: 35, trust: 35, attraction: 8, respect: 40, irritation: 10 });
const clamp = (n) => Math.max(0, Math.min(100, Math.round(n * 10) / 10));

/** One word for how a character feels about someone, used in prompts and templates. */
export function feeling(m) {
  if (!m) return 'neutral';
  if (m.irritation >= 70) return 'hostile';
  if (m.attraction >= 65 && m.affection >= 55) return 'crush';
  if (m.affection >= 75 && m.trust >= 60) return 'close';
  if (m.irritation >= 45 && m.irritation > m.affection) return 'annoyed';
  if (m.affection >= 55) return 'friendly';
  if (m.respect >= 70) return 'respectful';
  return 'neutral';
}

export function createAffection({ store, emit }) {
  /** @type {Record<string, any>} key "from>to" */
  let table = store.get('affection', {}) || {};
  const key = (a, b) => `${a}>${b}`;
  const save = () => store.set('affection', table);

  function get(fromId, toId) {
    return { ...BASE, ...(table[key(fromId, toId)] || {}) };
  }

  /**
   * Moves the meters. delta: a number (affection, with trust and irritation following a little) or an object
   * of meter deltas. Returns the new meters.
   */
  function bump(fromId, toId, delta, reason = '') {
    if (!fromId || !toId || fromId === toId) return get(fromId, toId);
    const cur = get(fromId, toId);
    const d = typeof delta === 'number'
      ? { affection: delta, trust: delta * 0.4, irritation: -delta * 0.6, respect: delta * 0.2 }
      : delta || {};
    const next = { ...cur };
    for (const m of METERS) if (Number.isFinite(Number(d[m]))) next[m] = clamp(cur[m] + Number(d[m]));
    table[key(fromId, toId)] = next;
    save();
    emit?.('affection', { from: fromId, to: toId, meters: next, delta: d, reason: String(reason || '').slice(0, 120) });
    return next;
  }

  /** Sets meters outright (seeding relationships). */
  function set(fromId, toId, meters) {
    table[key(fromId, toId)] = { ...get(fromId, toId), ...meters };
    save();
  }

  /** Every pair with meters, for the relationship graph. */
  function pairs() {
    return Object.entries(table).map(([k, m]) => { const [from, to] = k.split('>'); return { from, to, ...m, feeling: feeling({ ...BASE, ...m }) }; });
  }

  /** Who a character likes most and least (ids), among the given ids. */
  function ranked(fromId, ids) {
    return ids.filter((id) => id !== fromId).map((id) => ({ id, m: get(fromId, id) }))
      .sort((a, b) => (b.m.affection - b.m.irritation) - (a.m.affection - a.m.irritation));
  }

  return { get, bump, set, pairs, ranked, feeling: (a, b) => feeling(get(a, b)), dump: () => table, load(t) { table = { ...(t || {}) }; save(); } };
}

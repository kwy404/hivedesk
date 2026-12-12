// Real world info in Chirp: when the computer is online and live info is on (src/world), the news junkie,
// the finance bro and others react to real headlines and prices now and then. Offline, the last headlines
// stay with a note that they are old; nothing breaks. Characters comment on the news; they never speak as or
// pretend to be the people in it.
const EVERY_MS = 30 * 60e3;

export function createRealWorld({ chirp, world = null, now = Date.now }) {
  let lastFetch = 0;
  let busy = false;
  const state = () => chirp.store.get('worldNews', null);

  async function refresh() {
    if (!world?.lookup || busy) return state();
    busy = true;
    try {
      const lang = String(chirp.settings.lang || 'en');
      const r = await world.lookup('news', {}, { lang });
      const items = (r?.card?.list || []).slice(0, 10).map((x) => ({ title: String(x.title || '').slice(0, 200), source: x.source || '' })).filter((x) => x.title);
      if (items.length) chirp.store.set('worldNews', { items, at: now(), stale: false });
      lastFetch = now();
    } catch {
      const s = state();
      if (s) chirp.store.set('worldNews', { ...s, stale: true });
      lastFetch = now() - EVERY_MS / 2;
    } finally { busy = false; }
    return state();
  }

  async function tick() {
    if (!chirp.settings.world || !world) return;
    if (now() - lastFetch > EVERY_MS) await refresh();
    const s = state();
    if (!s?.items?.length || s.stale) return;
    // about one reaction per real 15 minutes
    if (chirp.rnd() > 3000 / (15 * 60e3)) return;
    const fans = chirp.characters.list().filter((c) => ['news', 'finance', 'conspiracy', 'oldman', 'journalist', 'philosopher'].includes(c.archetype));
    const c = fans[Math.floor(chirp.rnd() * fans.length)];
    if (!c) return;
    const item = s.items[Math.floor(chirp.rnd() * s.items.length)];
    if ((s.used || []).includes(item.title)) return;
    chirp.store.set('worldNews', { ...s, used: [...(s.used || []), item.title].slice(-50) });
    const text = await chirp.say({ characterId: c.id, kind: 'post', context: `A real headline from the outside world just came out: "${item.title}" (${item.source}). Comment on it as yourself, without pretending to be anyone in it.`, maxTokens: 80 });
    chirp.post({ authorId: c.id, text, meta: { realWorld: { title: item.title, source: item.source } } });
  }

  return { name: 'realworld', tick, refresh, state: () => { const s = state(); return s ? { ...s, used: undefined } : null; } };
}

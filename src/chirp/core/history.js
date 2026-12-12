// Time travel: at the end of every simulated day the world is saved as a snapshot (the people, feelings,
// follows and the chirps of the last three days). The user can browse any past day, and branch a "what if"
// world from a snapshot, for example without one of their own chirps: the branch starts at that moment with
// everything after it gone, and lives in its own folder (the main world is never touched).
const DAY_MS = 24 * 3600e3;

/** The state kept for a day: everything but old chirps. */
export function snapshotOf(chirp, day) {
  const s = chirp.dump();
  const [y, m, d] = day.split('-').map(Number);
  const end = new Date(y, m - 1, d).getTime() + DAY_MS;
  const posts = s.posts.filter((p) => p.at >= end - 3 * DAY_MS && p.at < end);
  return { day, savedAt: Date.now(), ...s, posts, notifs: (s.notifs || []).filter((n) => n.at < end).slice(-200), end };
}

/**
 * The state of a branch: the snapshot, without one chirp and its replies and quotes, cut at that chirp's moment
 * (or at the end of the day when nothing is removed).
 */
export function branchState(snap, { without = null } = {}) {
  if (!snap) return null;
  const drop = without ? snap.posts.find((p) => p.id === without) : null;
  const cut = drop ? drop.at : snap.end || Infinity;
  const gone = new Set(drop ? [drop.id] : []);
  const posts = [];
  for (const p of [...snap.posts].sort((a, b) => a.at - b.at)) {
    if (p.at >= cut && drop) continue;
    if (gone.has(p.replyTo) || gone.has(p.rootId) || gone.has(p.quoteOf)) { gone.add(p.id); continue; }
    posts.push({ ...p, likes: [...p.likes], reposts: [...p.reposts] });
  }
  return { ...snap, posts, notifs: (snap.notifs || []).filter((n) => !gone.has(n.postId) && n.at < cut), clock: { ...(snap.clock || {}), now: drop ? cut - 1000 : snap.clock?.now } };
}

export function createHistory({ chirp }) {
  const offs = [];
  offs.push(chirp.on('day', ({ prev }) => { try { chirp.store.snapshot(prev, snapshotOf(chirp, prev)); } catch { /* next day */ } }));

  return {
    name: 'history',
    days: () => chirp.store.listSnapshots(),
    /** Saves the current day now (so today can be branched too). */
    saveToday() { const d = chirp.day(); chirp.store.snapshot(d, snapshotOf(chirp, d)); return d; },
    /** One past day: its chirps (newest first) and the people as they were. */
    day(day, { limit = 200 } = {}) {
      const s = chirp.store.readSnapshot(day);
      if (!s) return null;
      const [y, m, d] = day.split('-').map(Number);
      const start = new Date(y, m - 1, d).getTime();
      const posts = s.posts.filter((p) => p.at >= start && p.at < start + DAY_MS).sort((a, b) => b.at - a.at);
      return { day, posts: posts.filter((p) => !p.replyTo).slice(0, limit), replies: posts.filter((p) => p.replyTo).slice(0, limit * 2), characters: s.characters, me: s.me, count: posts.length };
    },
    branchState: (day, o) => branchState(chirp.store.readSnapshot(day), o),
    close() { for (const off of offs) off(); }
  };
}

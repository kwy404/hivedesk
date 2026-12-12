// Character sheets of the Chirp world: every account except the user ('me') is a fictional adult AI character
// with a fixed identity sheet. A sheet is checked and normalized here (age at least 21, traits 0..1, short lists).
const clamp01 = (n, d = 0.5) => (Number.isFinite(Number(n)) ? Math.max(0, Math.min(1, Number(n))) : d);
const str = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const list = (v, max = 12, len = 80) => (Array.isArray(v) ? v : String(v || '').split(','))
  .map((x) => str(x, len)).filter(Boolean).slice(0, max);

export const MIN_AGE = 21;
export const ROUTINE_ACTIVITIES = ['sleep', 'work', 'study', 'commute', 'gym', 'cook', 'game', 'online', 'out', 'music', 'read'];

/** A handle from a name: lower case letters, digits and underscores, 3 to 20 characters. */
export function handleOf(name) {
  const s = String(name || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return (s || 'someone').slice(0, 20).padEnd(3, '0');
}

/** A small stable number from a string (for seeds and colors). */
export function hashOf(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function routineOf(v) {
  const out = [];
  for (const r of Array.isArray(v) ? v : []) {
    const from = Math.max(0, Math.min(24, Math.round(Number(r?.from) || 0)));
    const to = Math.max(0, Math.min(24, Math.round(Number(r?.to) || 0)));
    const activity = ROUTINE_ACTIVITIES.includes(r?.activity) ? r.activity : 'online';
    if (from !== to) out.push({ from, to, activity });
  }
  return out.length ? out : [{ from: 0, to: 8, activity: 'sleep' }, { from: 8, to: 12, activity: 'work' }, { from: 12, to: 24, activity: 'online' }];
}

/**
 * Checks and fills a sheet. Throws on an age under 21 (every character is an adult).
 * @param {any} s
 * @param {any} [base]  the current sheet when patching
 */
export function normalizeSheet(s = {}, base = {}) {
  const m = { ...base, ...s };
  const name = str(m.name, 60);
  if (!name) throw Object.assign(new Error('A character needs a name.'), { code: 'bad_request' });
  const age = Math.round(Number(m.age));
  if (!Number.isFinite(age) || age < MIN_AGE) throw Object.assign(new Error(`Every character is an adult (${MIN_AGE} or older).`), { code: 'bad_request' });
  const handle = handleOf(m.handle || name);
  const id = str(m.id || handle, 40).replace(/[^a-z0-9_]/gi, '_').toLowerCase();
  if (id === 'me') throw Object.assign(new Error('That id belongs to you.'), { code: 'bad_request' });
  const t = m.traits || {};
  const look = m.look || {};
  return {
    ...m,
    id, handle, name,
    age: Math.min(age, 99),
    origin: str(m.origin, 80),
    job: str(m.job, 80),
    bio: str(m.bio, 240),
    traits: { o: clamp01(t.o), c: clamp01(t.c), e: clamp01(t.e), a: clamp01(t.a), n: clamp01(t.n) },
    quirks: list(m.quirks), values: list(m.values), likes: list(m.likes), dislikes: list(m.dislikes),
    topics: list(m.topics || m.likes, 12, 40),
    style: str(m.style, 240),
    voice: str(m.voice, 60),
    look: {
      height: str(look.height, 20), build: str(look.build, 40), hair: str(look.hair, 60), style: str(look.style, 80),
      clothes: str(look.clothes, 120), seed: Number.isInteger(look.seed) ? look.seed : hashOf(id) % 2 ** 31
    },
    archetype: str(m.archetype, 40) || 'custom',
    tz: str(m.tz, 40),
    routine: routineOf(m.routine),
    lang: str(m.lang, 10) || '',
    ai: true,
    createdAt: Number(m.createdAt) || Date.now()
  };
}

/** The activity of a character at an hour of its day (0..23). */
export function activityAt(sheet, hour) {
  for (const r of sheet.routine || []) {
    const inside = r.from < r.to ? hour >= r.from && hour < r.to : hour >= r.from || hour < r.to;
    if (inside) return r.activity;
  }
  return 'online';
}

/** The local hour of a time zone at a moment, 0..23 (this computer's zone when empty, UTC when unknown). */
export function hourIn(tz, at) {
  if (!tz) return new Date(at).getHours();
  try {
    const s = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date(at));
    return Number(s) % 24;
  } catch { return new Date(at).getUTCHours(); }
}

/** How likely a character is to be on the network for an activity, 0..1. */
export const ONLINE = { sleep: 0.02, work: 0.25, study: 0.3, commute: 0.6, gym: 0.2, cook: 0.3, game: 0.55, online: 0.9, out: 0.35, music: 0.45, read: 0.3 };

export function createCharacters({ store, emit }) {
  /** @type {Map<string, any>} */
  const byId = new Map();
  for (const c of store.get('characters', []) || []) byId.set(c.id, c);
  const save = () => store.set('characters', [...byId.values()]);

  return {
    list: () => [...byId.values()].filter((c) => !c.removed),
    all: () => [...byId.values()],
    get: (id) => byId.get(String(id || '')) || null,
    byHandle: (h) => [...byId.values()].find((c) => c.handle === String(h || '').replace(/^@/, '').toLowerCase()) || null,
    has: (id) => byId.has(String(id || '')),
    add(sheet) {
      let c = normalizeSheet(sheet);
      let n = 2;
      while (byId.has(c.id)) c = { ...c, id: `${c.id.slice(0, 36)}_${n}`, handle: `${c.handle.slice(0, 17)}${n++}` };
      byId.set(c.id, c);
      save();
      emit?.('character', { action: 'add', character: c });
      return c;
    },
    update(id, patch = {}) {
      const cur = byId.get(String(id || ''));
      if (!cur) throw Object.assign(new Error('No such character.'), { code: 'not_found' });
      const next = normalizeSheet({ ...patch, id: cur.id, handle: patch.handle || cur.handle, traits: { ...cur.traits, ...(patch.traits || {}) }, look: { ...cur.look, ...(patch.look || {}) } }, cur);
      byId.set(cur.id, next);
      save();
      emit?.('character', { action: 'update', character: next });
      return next;
    },
    remove(id) {
      const cur = byId.get(String(id || ''));
      if (!cur) return false;
      byId.set(cur.id, { ...cur, removed: true });
      save();
      emit?.('character', { action: 'remove', character: { id: cur.id } });
      return true;
    },
    /** Replaces every sheet (time travel). */
    load(list) { byId.clear(); for (const c of list || []) byId.set(c.id, c); save(); }
  };
}

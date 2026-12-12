// Shared pieces of the Chirp society parts (dark side, justice, the Kaway faith, truthers and conspiracies,
// vices): one persistent state under the store key 'society', the extra cast they need, cheap template text in
// Portuguese and English, and quiet wrappers around the core (posts, notifications) and the economy hooks.
// Everything here is fiction inside the simulation: fictional money, fictional people, no real methods.
import { ME, castOf, sheetOf, feel, bump, pick, chance, rng, fail, nowOf, liveOf, post as corePost, speak, HOUR, DAY } from '../social/util.js';

export { ME, castOf, sheetOf, feel, bump, pick, chance, rng, fail, nowOf, HOUR, DAY, speak };

export const VERSION = 1;

/** The extra people of the society parts (all adults, all fictional). role -> sheet. */
export const SOCIETY_CAST = [
  { role: 'mod', id: 'mod_lia', name: 'Lia Moderacao', handle: 'lia_moderacao', age: 34, job: 'head of the Chirp trust and safety team', archetype: 'moderator', bio: 'Equipe de moderacao do Chirp. Denuncias sao lidas, prometo.', traits: { o: 0.5, c: 0.9, e: 0.4, a: 0.6, n: 0.3 } },
  { role: 'mod2', id: 'mod_rui', name: 'Rui Tavares', handle: 'rui_modera', age: 29, job: 'content moderator, night shift', archetype: 'moderator', bio: 'Moderador. Ja vi de tudo. Nao me marquem.', traits: { o: 0.4, c: 0.7, e: 0.3, a: 0.5, n: 0.6 } },
  { role: 'judge', id: 'juiza_helena', name: 'Helena Taveira', handle: 'juiza_helena', age: 58, job: 'judge of the Chirp city court', archetype: 'judge', bio: 'Juiza. Aqui so falo de processo encerrado.', traits: { o: 0.5, c: 0.95, e: 0.3, a: 0.5, n: 0.2 } },
  { role: 'police', id: 'delegado_ivo', name: 'Ivo Marques', handle: 'delegado_ivo', age: 47, job: 'police chief of the cyber crimes desk', archetype: 'police', bio: 'Delegado. Golpe no Chirp? Denuncie.', traits: { o: 0.4, c: 0.8, e: 0.5, a: 0.4, n: 0.4 } },
  { role: 'lawyerGood', id: 'adv_caetano', name: 'Caetano Brito', handle: 'caetano_adv', age: 52, job: 'criminal lawyer, expensive and good', archetype: 'lawyer', bio: 'Advogado criminalista. Honorarios sob consulta. Resultados tambem.', traits: { o: 0.6, c: 0.9, e: 0.7, a: 0.4, n: 0.2 } },
  { role: 'lawyerBad', id: 'adv_wesley', name: 'Wesley Paiva', handle: 'wesley_adv_top', age: 31, job: 'lawyer who advertises a lot', archetype: 'lawyer', bio: 'Advogado. Resolvo tudo. Chama no direct. Preco camarada.', traits: { o: 0.5, c: 0.2, e: 0.9, a: 0.6, n: 0.6 } },
  { role: 'defender', id: 'defensora_rosa', name: 'Rosa Amaral', handle: 'defensora_rosa', age: 44, job: 'public defender', archetype: 'lawyer', bio: 'Defensora publica. Fila grande, trabalho serio.', traits: { o: 0.6, c: 0.8, e: 0.4, a: 0.8, n: 0.4 } },
  { role: 'pastor', id: 'pastor_abel', name: 'Abel Santana', handle: 'pastor_abel', age: 49, job: 'pastor of the First Church of Kaway', archetype: 'pastor', bio: 'Pastor. Kaway criou o mundo e nos ve. Culto todo domingo.', traits: { o: 0.4, c: 0.7, e: 0.8, a: 0.7, n: 0.3 } },
  { role: 'sect', id: 'profeta_dario', name: 'Dario Luz', handle: 'profeta_dario', age: 41, job: 'self proclaimed prophet of a Kaway sect', archetype: 'prophet', bio: 'Kaway fala comigo nos sonhos. A Igreja oficial nao entendeu nada.', traits: { o: 0.9, c: 0.3, e: 0.8, a: 0.3, n: 0.8 } },
  { role: 'atheist', id: 'prof_otto', name: 'Otto Lins', handle: 'prof_otto_lins', age: 61, job: 'retired physics teacher, atheist and debunker', archetype: 'skeptic', bio: 'Professor aposentado. Kaway? Mostre os dados. Notas da comunidade sao meu hobby.', traits: { o: 0.8, c: 0.8, e: 0.5, a: 0.3, n: 0.3 } },
  { role: 'scam1', id: 'promo_premiada', name: 'Promo Premiada', handle: 'promo_premiada', age: 30, job: 'giveaway page', archetype: 'scammer', bio: 'Sorteios todo dia. Siga e ganhe.', traits: { o: 0.3, c: 0.2, e: 0.9, a: 0.2, n: 0.5 } },
  { role: 'scam2', id: 'coach_lucro', name: 'Thiago Lucro', handle: 'coach_lucro', age: 33, job: 'sells online courses about getting rich', archetype: 'scammer', bio: 'Do zero ao primeiro milhao. Turma nova abrindo. Vagas limitadas.', traits: { o: 0.5, c: 0.3, e: 0.95, a: 0.3, n: 0.4 } },
  { role: 'scam3', id: 'lojinha_vip', name: 'Lojinha VIP', handle: 'lojinha_vip_ofc', age: 27, job: 'shady seller', archetype: 'scammer', bio: 'Produtos importados. Preco que ninguem cobre. Chama no privado.', traits: { o: 0.3, c: 0.1, e: 0.7, a: 0.2, n: 0.6 } },
  { role: 'catfish', id: 'bela_viajante', name: 'Bela Viajante', handle: 'bela_viajante', age: 28, job: 'travel photographer (or so the profile says)', archetype: 'catfish', bio: 'Viajo o mundo. Procuro alguem especial. Fotos meio perfeitas demais.', traits: { o: 0.6, c: 0.2, e: 0.8, a: 0.4, n: 0.5 } },
];

/** pt when the world speaks Portuguese, en otherwise (in-world template text). */
export const langOf = (chirp) => (String(chirp?.settings?.lang || 'en').startsWith('pt') ? 'pt' : 'en');

/** Fills {name} slots. */
export const fill = (s, p = {}) => String(s || '').replace(/\{(\w+)\}/g, (_, k) => (p[k] === undefined || p[k] === null ? '' : String(p[k])));

/** One line from a { pt: [...], en: [...] } table. */
export function line(chirp, table, r = Math.random, params = {}) {
  const list = table?.[langOf(chirp)] || table?.en || [];
  return fill(pick(list, r) || '', params);
}

/** Money with two decimals, as F$ text. */
export const fmoney = (n) => `F$ ${Math.round(Number(n) || 0).toLocaleString('pt-BR')}`;

/**
 * The context the parts share.
 * @param {any} chirp
 * @param {{ bus?: any, random?: () => number, seed?: number }} o
 */
export function createKit(chirp, o = {}) {
  const r = o.random || (o.seed !== undefined ? rng(o.seed) : Math.random);
  const live = liveOf(chirp, o.bus);
  const now = () => nowOf(chirp);
  let S = null;
  try { S = chirp?.store?.get?.('society', null) || null; } catch { S = null; }
  if (!S || S.v !== VERSION) S = { v: VERSION, roles: {}, seeded: false };
  let saveTimer = null;
  const k = {
    chirp, r, live, now, S,
    save() {
      if (saveTimer) return;
      saveTimer = setTimeout(() => { saveTimer = null; k.saveNow(); }, 50);
      saveTimer.unref?.();
    },
    saveNow() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; } try { chirp?.store?.set?.('society', S); } catch { /* no store */ } },
    /** The id of a society role (judge, pastor, mod...), or null when that person is gone. */
    role(name) { const id = S.roles[name]; return id && sheetOf(chirp, id) ? id : null; },
    roleOf(id) { return Object.entries(S.roles).find(([, v]) => v === id)?.[0] || null; },
    name: (id) => (id === ME ? (chirp?.me?.()?.name || 'me') : sheetOf(chirp, id)?.name || id),
    handle: (id) => (id === ME ? (chirp?.me?.()?.handle || 'me') : sheetOf(chirp, id)?.handle || id),
    /** Ordinary cast (not the society staff): the people of the world. */
    people() { const staff = new Set(Object.values(S.roles)); return castOf(chirp).filter((c) => !staff.has(c.id)); },
    /** A post that never throws; meta.society marks it for the views. */
    async post(authorId, text, extra = {}) {
      if (!authorId || !text) return null;
      return corePost(chirp, { authorId, text, kind: extra.kind || 'text', tab: 'feed', replyTo: extra.replyTo || null, quoteOf: extra.quoteOf || null, meta: { ...(extra.meta || {}), society: { area: extra.area || 'society', ...(extra.society || {}) } } });
    },
    notify(n) { try { if (typeof chirp?.notify === 'function') chirp.notify({ kind: 'society', ...n }); else live('chirp.notify', { kind: 'society', ...n }); } catch { /* no window */ } },
    /** In character text: the model only when asked (what the person opened), templates otherwise. */
    async say(characterId, context, fallback, { model = false, maxTokens = 90 } = {}) {
      if (model && typeof chirp?.canUseModel === 'function' && chirp.canUseModel()) {
        const t = await speak(chirp, { characterId, kind: 'society.reply', context, maxTokens }).catch(() => null);
        if (t) return t;
      }
      return fallback;
    },
    /* ---------- the economy (src/chirp/econ), all optional ---------- */
    econ() { return chirp?.econ?.economy || null; },
    balance() { return Number(chirp?.econ?.balanceOf?.(ME) ?? NaN); },
    /** Takes fictional money from the user (a scam, a fine, a fee). Returns the amount taken. */
    charge(amount, cat, data = {}) {
      const e = k.econ();
      const a = Math.max(0, Math.round(Number(amount) || 0));
      if (!e || !a) return 0;
      try { e.L.move(ME, -a, cat, data); chirp.store.set('econ', e.S); } catch { return 0; }
      return a;
    },
    /** Gives fictional money to someone (a tithe to the church, a miracle, damages won). */
    give(id, amount, cat, data = {}) {
      const e = k.econ();
      const a = Math.max(0, Math.round(Number(amount) || 0));
      if (!e || !a) return 0;
      try { e.L.move(id, a, cat, data); chirp.store.set('econ', e.S); } catch { return 0; }
      return a;
    },
    /** Moves the user's credit score (Favo) by delta. */
    score(delta, why) {
      const w = k.econ()?.S?.wallets?.[ME];
      if (!w || !Number.isFinite(w.score)) return null;
      w.score = Math.max(0, Math.min(1000, Math.round(w.score + delta)));
      (w.scoreLog ||= []).push({ at: now(), delta, why: `society.${why}` });
      if (w.scoreLog.length > 100) w.scoreLog.splice(0, w.scoreLog.length - 100);
      return w.score;
    },
    /** Blocks the Favo card (fraud check) until a sim time. */
    blockCard(until) {
      const w = k.econ()?.S?.wallets?.[ME];
      if (!w?.card) return false;
      w.card.blocked = true;
      S.cardBlockUntil = Math.max(S.cardBlockUntil || 0, until);
      try { k.econ().L.notify(ME, 'favo.n.blocked'); } catch { /* fine */ }
      return true;
    },
    unblockCardIfDue() {
      if (!S.cardBlockUntil || now() < S.cardBlockUntil) return false;
      S.cardBlockUntil = 0;
      const w = k.econ()?.S?.wallets?.[ME];
      if (!w?.card || w.card.collections || (w.card.invoices || []).some((i) => i.status === 'late')) return false;
      w.card.blocked = false;
      try { k.econ().L.notify(ME, 'favo.n.unblocked'); } catch { /* fine */ }
      return true;
    },
    /** Everyone's respect for someone moves (reputation in the core is built on it). */
    reputation(id, delta, why) { for (const c of castOf(chirp)) if (c.id !== id) bump(chirp, c.id, id, { respect: delta, trust: Math.round(delta / 2) }, why); },
    chance: (p) => chance(p, r),
    pick: (a) => pick(a, r),
    fail,
  };
  return k;
}

/** What the staff talk about when the simulation makes them post like anyone else. */
const TOPICS = {
  mod: ['online safety', 'community rules'], mod2: ['night shifts', 'community rules'], judge: ['the law', 'patience'], police: ['online scams', 'city safety'],
  lawyerGood: ['the law', 'good wine'], lawyerBad: ['marketing', 'success'], defender: ['public service', 'rights'], pastor: ['faith', 'community'],
  sect: ['prophecy', 'dreams'], atheist: ['science', 'evidence'], scam1: ['giveaways', 'prizes'], scam2: ['money', 'success'], scam3: ['imported goods', 'deals'], catfish: ['travel', 'romance'],
};

/** Adds the society staff to the cast once per world (they are ordinary members afterwards). */
export function seedSocietyCast(k) {
  const { chirp, S } = k;
  if (!chirp?.characters?.add) return 0;
  let n = 0;
  for (const s of SOCIETY_CAST) {
    if (S.roles[s.role] && chirp.characters.get(S.roles[s.role])) continue;
    const { role, ...sheet } = s;
    try {
      const topics = TOPICS[role] || ['the city', 'the news'];
      const c = chirp.characters.get(sheet.id) || chirp.characters.add({ ...sheet, origin: 'Chirp city', quirks: [], values: [], likes: topics, topics, dislikes: [], look: { seed: 1000 + n } });
      S.roles[role] = c.id;
      n++;
    } catch { /* a world that refuses the sheet keeps going without that role */ }
  }
  S.seeded = true;
  k.save();
  return n;
}

/** A whole fictional amount between lo and hi. */
export const clampAmount = (n, lo = 1, hi = 1e6) => Math.max(lo, Math.min(hi, Math.round(Number(n) || 0)));

export const ids = { n: 0 };
export const newId = (p) => `${p}_${Date.now().toString(36)}${(ids.n++).toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`;

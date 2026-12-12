// Families: characters marry and have children. Children never have accounts and never speak; they appear
// only as family members in their parents' posts (birthdays, school, costs), raise the parents' expenses,
// change their routines, and grow up over in-world years into adult characters (21 or older).
// Hard block: any post that mentions a minor is marked meta.minor and is kept out of adult mode entirely.
import { unit, rngOf, seedOf, pick, fold, hash32 } from './seed.js';

const YEAR = 365 * 24 * 3600e3;
const DAY = 24 * 3600e3;
export const ADULT_AGE = 21;
/** Words that mean a child in the posts (pt and en), for the adult mode guard. */
export const MINOR_WORDS = /\b(filh[oa]s?|crian[cç]as?|beb[eê]s?|nen[eé]m|menin[oa]s?|escola|creche|ber[cç][aá]rio|enteado|enteada|sobrinh[oa]s?|netinh[oa]|kids?|child(ren)?|baby|babies|toddler|son|daughter|school|daycare|minor|teen|underage)\b/iu;
const COST = (age) => (age < 4 ? 1450 : age < 11 ? 1850 : 2300);

const T = {
  pt: {
    birth: ['Chegou {kid}. Nasceu hoje, nossa vida mudou pra sempre.', 'Bem vindo ao mundo, {kid}. Pai e mãe de primeira viagem aqui, sem dormir e muito felizes.'],
    birthday: ['Hoje {kid} faz {age} anos. Como passa rápido.', '{age} anos de {kid} hoje. Bolo, bagunça e o coração cheio.', 'Aniversário de {kid}: {age} anos. Festa simples em casa, do jeito que deu.'],
    school: ['Reunião de pais na escola de {kid} hoje. Saí com três recados e uma lista nova.', 'Lista de material escolar de {kid}: F$ {cost}. Alguém me explica por que três colas?', 'Levar {kid} na escola às 7h virou meu novo despertador.', 'Feira de ciências da escola de {kid}. O vulcão de bicarbonato vive.'],
    costs: ['Fechei as contas do mês: só com {kid} foram F$ {cost}. Ninguém avisa isso no chá de bebê.', 'Fralda, remédio, consulta. {kid} custa mais que meu aluguel e vale cada centavo.', 'Planilha da família atualizada. A linha de {kid} cresce mais rápido que a criança.'],
    routine: ['Rotina nova: acordo 6h, café, deixo {kid}, trabalho, busco {kid}, janta, banho, cama. Repete.', 'Saudade de dormir até tarde. {kid} acorda antes do sol.'],
    grown: ['{kid} fez {age} anos e agora tem a própria conta aqui. Vai com calma, mundo.'],
    wedding: ['Casei com {partner}. Família nova começando hoje.']
  },
  en: {
    birth: ['{kid} arrived today. Our life changed forever.', 'Welcome to the world, {kid}. First time parents here, no sleep and very happy.'],
    birthday: ['{kid} turns {age} today. Time flies.', '{age} years of {kid} today. Cake, mess and a full heart.'],
    school: ['Parents meeting at {kid}\'s school today. Came out with three notes and a new list.', 'School supplies for {kid}: F$ {cost}. Why three glue sticks?', 'Dropping {kid} at school at 7 is my new alarm clock.'],
    costs: ['Closed the month: {kid} alone was F$ {cost}. Nobody tells you this at the baby shower.', 'Diapers, medicine, doctor. {kid} costs more than my rent and is worth every cent.'],
    routine: ['New routine: up at 6, coffee, drop {kid}, work, pick up {kid}, dinner, bath, bed. Repeat.'],
    grown: ['{kid} turned {age} and has an account here now. Go easy, world.'],
    wedding: ['Married {partner} today. A new family starts now.']
  }
};

export function createFamilies({ chirp, names, worldSeed, store, lang = () => 'pt', onGrown = null }) {
  const key = 'people.families';
  let F = store.get(key, null) || { parents: {}, kids: {}, seeded: false, lastMonth: null };
  const save = () => store.set(key, F);
  const now = () => chirp.clock.now();
  const L = () => (String(lang()).startsWith('pt') ? 'pt' : 'en');
  const fillT = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v[k] != null ? String(v[k]) : ''));

  const ageOf = (kid, at = now()) => Math.floor((at - kid.bornAt) / YEAR);
  const kidsOf = (parentId) => (F.parents[parentId]?.kids || []).map((id) => F.kids[id]).filter(Boolean);
  const minorsOf = (parentId) => kidsOf(parentId).filter((k) => !k.grownId && ageOf(k) < ADULT_AGE);

  /** A first name for a new child that nobody in the family already has. */
  function kidName(parentId, salt) {
    const parent = chirp.characters.get(parentId);
    const taken = new Set([fold(String(parent?.name || '').split(' ')[0]), ...kidsOf(parentId).map((k) => fold(k.first)), fold(String(F.parents[parentId]?.partner?.name || '').split(' ')[0])]);
    for (let t = 0; t < 60; t++) {
      const n = names.at(Math.floor(unit('kid', parentId, salt, t) * names.size));
      if (n.gen !== 'young' || n.country !== 'BR') continue;
      if (taken.has(fold(n.first))) continue;
      const last = String(parent?.name || '').split(' ').slice(-1)[0] || n.last;
      return { first: n.first, last, sex: n.sex };
    }
    return { first: 'Alex', last: '', sex: 'm' };
  }

  function addKid(parentId, bornAt, salt) {
    const fam = (F.parents[parentId] ||= { partner: null, kids: [], marriedAt: null });
    const n = kidName(parentId, salt);
    const id = `kid_${hash32(`${parentId}:${salt}:${bornAt}`).toString(36)}`;
    F.kids[id] = { id, first: n.first, last: n.last, sex: n.sex, bornAt, parents: [parentId], grownId: null };
    fam.kids.push(id);
    // a child changes the routine: an earlier morning and the evening at home
    try {
      const c = chirp.characters.get(parentId);
      if (c && !c.familyRoutine) {
        const routine = (c.routine || []).map((x) => ({ ...x }));
        routine.push({ from: 6, to: 7, activity: 'cook' }, { from: 19, to: 21, activity: 'cook' });
        chirp.characters.update(parentId, { routine: routine.slice(-12), familyRoutine: true });
      }
    } catch { /* the routine stays */ }
    return F.kids[id];
  }

  /** The first time: some adults of the cast already have partners and children (deterministic). */
  function seed() {
    if (F.seeded) return;
    for (const c of chirp.characters.list()) {
      if (c.age < 27 || c.age > 70) continue;
      const u = unit('fam', c.id);
      if (u < 0.45) continue;
      const fam = (F.parents[c.id] ||= { partner: null, kids: [], marriedAt: null });
      const p = names.at(Math.floor(unit('partner', c.id) * names.size));
      fam.partner = { name: p.full, crowdIndex: p.index };
      fam.marriedAt = now() - Math.floor(unit('mar', c.id) * 8 * YEAR);
      const kids = u > 0.85 ? 2 : 1;
      for (let k = 0; k < kids; k++) {
        const maxAge = Math.min(c.age - 22, 17);
        if (maxAge <= 0) break;
        const age = unit('kidage', c.id, k) * maxAge;
        addKid(c.id, now() - Math.floor(age * YEAR), k);
      }
    }
    F.seeded = true;
    save();
  }

  /** A family post by a parent: always marked as mentioning a minor, never with a picture. */
  function familyPost(parentId, kind, kid, extra = {}) {
    const list = T[L()][kind] || T.pt[kind];
    const r = rngOf(seedOf(worldSeed, hash32(`${parentId}:${kind}:${now()}`)));
    const age = kid ? ageOf(kid) : 0;
    const text = fillT(pick(r, list), { kid: kid?.first || '', age, cost: extra.cost || COST(age), partner: extra.partner || '' });
    try {
      return chirp.post({ authorId: parentId, text, kind: 'text', tab: 'feed', meta: { family: true, minor: kind !== 'wedding' && kind !== 'grown', kidIds: kid ? [kid.id] : [] } });
    } catch { return null; }
  }

  /** One simulated day: weddings, births, birthdays, school and costs, children growing up. */
  function day() {
    seed();
    const at = now();
    const month = new Date(at).toISOString().slice(0, 7);
    const newMonth = F.lastMonth !== month;
    F.lastMonth = month;
    let posted = 0;
    for (const c of chirp.characters.list()) {
      if (c.removed) continue;
      const fam = F.parents[c.id];
      const day = Math.floor(at / DAY);
      if (!fam?.partner && c.age >= 25 && c.age <= 50 && unit('wed', c.id, day) < 0.0015) {
        const p = names.at(Math.floor(unit('partner', c.id, day) * names.size));
        F.parents[c.id] = { ...(fam || { kids: [] }), partner: { name: p.full, crowdIndex: p.index }, marriedAt: at };
        if (posted++ < 3) familyPost(c.id, 'wedding', null, { partner: p.first });
      } else if (fam?.partner && c.age >= 23 && c.age <= 46 && minorsOf(c.id).length < 3 && unit('born', c.id, day) < 0.0012) {
        const kid = addKid(c.id, at, `d${day}`);
        if (posted++ < 3) familyPost(c.id, 'birth', kid);
      }
      for (const kid of kidsOf(c.id)) {
        if (kid.grownId) continue;
        const age = ageOf(kid, at);
        if (age >= ADULT_AGE) { grow(kid); continue; }
        const born = new Date(kid.bornAt); const today = new Date(at);
        if (age > 0 && born.getUTCMonth() === today.getUTCMonth() && born.getUTCDate() === today.getUTCDate() && posted++ < 4) familyPost(c.id, 'birthday', kid);
        else if (age >= 4 && age < 18 && unit('school', kid.id, day) < 0.04 && posted++ < 4) familyPost(c.id, 'school', kid, { cost: Math.round(180 + unit('sc', kid.id, day) * 600) });
        else if (unit('fp', kid.id, day) < 0.02 && posted++ < 4) familyPost(c.id, unit('fk', kid.id, day) < 0.5 ? 'costs' : 'routine', kid);
        if (newMonth) charge(c.id, COST(age), kid.id);
      }
    }
    save();
  }

  /** The monthly cost of a child goes out of the parent's wallet when the economy is there. */
  function charge(parentId, amount, kidId) {
    try { const L2 = chirp.econ?.economy?.E?.L; if (L2 && chirp.econ.economy.S?.wallets?.[parentId]) L2.move(parentId, -amount, 'family', { kid: kidId }); } catch { /* no economy */ }
  }

  /** A child turns 21: an adult character with their own account (never before). */
  function grow(kid) {
    const parent = chirp.characters.get(kid.parents[0]);
    const sheet = onGrown?.(kid, parent);
    if (!sheet) return;
    try {
      const c = chirp.characters.add({ ...sheet, age: Math.max(ADULT_AGE, ageOf(kid)) });
      kid.grownId = c.id;
      familyPost(kid.parents[0], 'grown', kid);
    } catch { /* stays a family member */ }
  }

  /** True when a text or post mentions a minor: a family post, a child of the author by name, or words for children. */
  function mentionsMinor(text, authorId = null, meta = null) {
    if (meta?.minor) return true;
    const s = String(text || '');
    if (MINOR_WORDS.test(s)) return true;
    const ids = authorId ? [authorId] : Object.keys(F.parents);
    for (const id of ids) for (const k of minorsOf(id)) if (new RegExp(`\\b${k.first.replace(/[^\p{L}]/gu, '')}\\b`, 'iu').test(s)) return true;
    return false;
  }

  function view(parentId) {
    const fam = F.parents[parentId];
    if (!fam) return null;
    return {
      partner: fam.partner ? { name: fam.partner.name, id: fam.partner.crowdIndex != null ? `cr${fam.partner.crowdIndex.toString(36)}` : null } : null, marriedAt: fam.marriedAt,
      kids: kidsOf(parentId).map((k) => ({ first: k.first, age: ageOf(k), grownId: k.grownId || null, monthlyCost: k.grownId ? 0 : COST(ageOf(k)) })),
      monthlyCost: minorsOf(parentId).reduce((a, k) => a + COST(ageOf(k)), 0)
    };
  }

  return { seed, day, view, mentionsMinor, minorsOf, kidsOf, ageOf, state: () => F, YEAR };
}

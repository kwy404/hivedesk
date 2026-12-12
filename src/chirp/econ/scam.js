// How characters judge money asks in the Chirp world (fictional F$): their money traits (gullibility, greed,
// loneliness, financial literacy, suspicion, trust in the user), what kind of ask the user made (a fair charge
// backed by a real debt, a plain favor, or a deceptive story), and what they do about it. The user always writes
// their own words; the app only reads the signs a real person would notice. Pure functions, tested alone.
import { clamp, hash } from './util.js';

/** Money traits of a character (0..1), from the personality sheet plus a stable per-character spread. */
export function moneyTraits(c = {}) {
  const t = c.traits || {};
  const o = t.o ?? 0.5; const co = t.c ?? 0.5; const e = t.e ?? 0.5; const a = t.a ?? 0.5; const n = t.n ?? 0.5;
  const job = `${c.job || ''} ${c.archetype || ''} ${c.bio || ''}`.toLowerCase();
  const h = (k) => (hash(`${c.id || c.name || ''}:${k}`) % 1000) / 1000;
  const savvy = /financ|bank|trader|account|contad|lawyer|advog|polic|journal|jornal|dev|program|engineer/.test(job) ? 0.3 : /student|estud|retired|aposent|old|velh/.test(job) ? -0.15 : 0;
  const literacy = clamp(0.25 + co * 0.35 + o * 0.1 + savvy + (h('lit') - 0.5) * 0.3, 0, 1);
  return {
    gullibility: clamp(0.15 + a * 0.4 + (1 - co) * 0.2 - literacy * 0.25 + (h('gul') - 0.5) * 0.3, 0, 1),
    greed: clamp(0.2 + (1 - a) * 0.3 + (/trader|hustl|bro|crypto|influenc/.test(job) ? 0.25 : 0) + (h('greed') - 0.5) * 0.3, 0, 1),
    loneliness: clamp(0.15 + (1 - e) * 0.45 + n * 0.25 + (h('lone') - 0.5) * 0.2, 0, 1),
    literacy,
    suspicion: clamp(0.1 + n * 0.25 + (1 - a) * 0.3 + literacy * 0.3 + (h('sus') - 0.5) * 0.2, 0, 1)
  };
}

/** Words that real scams lean on (Portuguese and English). Each hit is a warning sign the UI can explain. */
export const SIGNS = {
  urgency: /\b(urgente|urgent|agora|right now|hoje ainda|today only|rapido|asap|corre)\b/i,
  prize: /\b(premio|prize|ganhou|you won|sorteio|raffle|heranca|inheritance|lottery|loteria)\b/i,
  fee_to_release: /\b(taxa|fee|liberar|release|desbloque|unlock)\b/i,
  new_number: /\b(troquei de numero|novo numero|new number|changed my number|meu numero novo)\b/i,
  impersonation: /\b(sou eu|it'?s me|sua mae|your mom|seu pai|your dad|do banco|from the bank|central|gerente|manager|suporte|support)\b/i,
  emergency: /\b(hospital|acidente|accident|sequestr|kidnap|preso|jail|arrested|emergencia|emergency)\b/i,
  wrong_pix: /\b(pix errado|por engano|by mistake|wrong pix|sem querer|devolve|send it back)\b/i,
  easy_money: /\b(garantid|guaranteed|dobr|double|rende|retorno|return|lucro certo|investimento|investment|piramide)\b/i,
  secrecy: /\b(nao conta|don'?t tell|segredo|secret|so entre nos|between us)\b/i,
  debt_claim: /\b(me deve|you owe|deve pra mim|sua divida|your debt|cobranca|pagar o que)\b/i
};

/** The warning signs found in a text. */
export function signsIn(text = '') {
  const s = String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
  return Object.keys(SIGNS).filter((k) => SIGNS[k].test(s));
}

/**
 * What kind of ask this is: 'fair' (backed by money the character really owes), 'favor' (an honest ask for help)
 * or 'scam' (a story with deception signs, or a debt claim with no debt behind it).
 * @param {{ amount: number, owed: number, text: string }} a
 */
export function classifyAsk({ amount, owed = 0, text = '' }) {
  const signs = signsIn(text);
  if (owed > 0 && amount <= owed + 0.5) return { kind: 'fair', signs };
  const lies = signs.filter((s) => s !== 'debt_claim');
  if ((signs.includes('debt_claim') && owed <= 0) || lies.length >= 1) return { kind: 'scam', signs: signs.length ? signs : ['debt_claim'] };
  return { kind: 'favor', signs };
}

/**
 * A fair charge or a favor: the character pays, haggles, pays late, pays half, ghosts or refuses,
 * by personality, feelings and balance. r is a random number 0..1.
 */
export function decideCharge({ traits, sheet = {}, affection = 50, trust = 50, balance = 0, amount, kind = 'fair' }, r = Math.random()) {
  const t = sheet.traits || {};
  const co = t.c ?? 0.5; const a = t.a ?? 0.5;
  if (balance < amount * 0.5) return r < 0.5 + (1 - co) * 0.3 ? { action: 'ghost' } : { action: 'late', days: 7 + Math.round(r * 14) };
  if (kind === 'favor') {
    const will = affection / 100 * 0.5 + trust / 100 * 0.2 + a * 0.2 + (1 - traits.greed) * 0.1 - (amount > balance * 0.3 ? 0.25 : 0);
    return r < will ? { action: 'pay' } : { action: 'refuse' };
  }
  const honesty = co * 0.45 + a * 0.2 + affection / 100 * 0.25 + trust / 100 * 0.1;
  if (balance < amount) return { action: 'half', paid: Math.round(Math.min(balance * 0.8, amount / 2) * 100) / 100 };
  if (r < honesty * 0.75) return { action: 'pay' };
  if (r < honesty * 0.75 + traits.greed * 0.25) return { action: 'haggle', offer: Math.round(amount * (0.6 + (1 - traits.greed) * 0.25) * 100) / 100 };
  if (r < 0.8) return { action: 'late', days: 3 + Math.round(r * 10) };
  if (r < 0.9 && amount >= 20) return { action: 'half', paid: Math.round(amount / 2 * 100) / 100 };
  return affection < 30 ? { action: 'refuse' } : { action: 'ghost' };
}

/**
 * The user asks a character for money with a deceptive story. Returns what the character does:
 * 'pay' | 'questions' | 'ask_friends' | 'check_history' | 'call_out' | 'report' | 'refuse'.
 * rep: { scams, uncovered, distrust } of the user in this world.
 */
export function decideScam({ traits, affection = 50, trust = 50, amount = 0, balance = 0, signs = [], rep = {}, asked = 0 }, r = Math.random()) {
  const known = (rep.uncovered || 0) + (rep.distrust || 0) * 0.5;
  // after a few uncovered stories everyone has heard of them, even the most trusting people check first
  if (known >= 3 || (known >= 1 && traits.literacy + traits.suspicion > 0.7 - Math.min(0.4, known * 0.1))) return { action: 'check_history' };
  const lure = signs.includes('prize') || signs.includes('easy_money') ? traits.greed * 0.3 : 0;
  const heart = signs.includes('emergency') || signs.includes('new_number') ? traits.loneliness * 0.2 + affection / 100 * 0.15 : traits.loneliness * 0.1;
  const fall = traits.gullibility * 0.4 + lure + heart + trust / 100 * 0.25 - traits.literacy * 0.35 - traits.suspicion * 0.3 - Math.min(0.3, known * 0.08)
    - (amount > balance * 0.5 ? 0.2 : 0) - Math.min(0.2, signs.length * 0.04) + asked * 0.05;
  if (balance < amount) return { action: 'refuse', why: 'no_money' };
  if (r < fall) return { action: 'pay' };
  const alarm = traits.suspicion + traits.literacy * 0.5 - affection / 200;
  if (alarm > 0.85 && r > 0.6) return { action: 'report' };
  if (alarm > 0.7 && r > 0.4) return { action: 'call_out' };
  if (asked === 0 && r < fall + 0.3) return { action: 'questions' };
  if (asked <= 1 && traits.loneliness < 0.6 && r < fall + 0.5) return { action: 'ask_friends' };
  return { action: 'refuse' };
}

/** Days until a victim notices the lie (sharper people notice sooner). */
export function daysToUncover(traits, r = Math.random()) {
  return Math.max(1, Math.round(2 + (1 - traits.literacy) * 12 + (1 - traits.suspicion) * 6 + r * 4));
}

/** What a victim does once they know: always posts; may warn others and report (police hook). */
export function afterUncover(traits, r = Math.random()) {
  return { post: true, warn: traits.suspicion + r * 0.4 > 0.45, report: traits.literacy * 0.6 + traits.suspicion * 0.4 + r * 0.3 > 0.55 };
}

/** The real warning signs to explain on the "uncovered" card and on suspicious codes. */
export const LESSON = ['story_pressure', 'check_name', 'call_back', 'no_fee_prizes', 'statement_first', 'med'];

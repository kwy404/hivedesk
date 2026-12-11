// Spaced repetition for flashcards: SM-2 (SuperMemo 2, 1987) and FSRS-5 (Free Spaced Repetition Scheduler,
// default parameters of the open FSRS project), a daily review queue with limits for new cards, interval
// previews for the answer buttons, and card import from Markdown tables, CSV/TSV and "Q:/A:" text.
// Isomorphic, no imports. Times are epoch milliseconds; intervals are days.
//
// Card: { id, front, back, subject?, tags?: string[], created, due, algo: 'fsrs'|'sm2',
//   reps, lapses, last?: number, state: 'new'|'learning'|'review'|'relearning',
//   fsrs?: { s, d }, sm2?: { ef, n, interval } }
// Grades: 1 again, 2 hard, 3 good, 4 easy.

export const DAY = 86_400_000;
export const GRADES = [1, 2, 3, 4];
export const ALGOS = ['fsrs', 'sm2'];

/* ---------- FSRS-5 ---------- */

export const FSRS_WEIGHTS = Object.freeze([0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192,
  1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621]);
const DECAY = -0.5;
const FACTOR = 19 / 81;
const clampD = (d) => Math.min(10, Math.max(1, d));

/** The chance to recall after t days with stability s (FSRS forgetting curve). */
export const retrievability = (t, s) => Math.pow(1 + FACTOR * Math.max(0, t) / Math.max(0.01, s), DECAY);

/** The interval in days that brings the recall chance down to `retention`. */
export function fsrsInterval(s, retention = 0.9, maxDays = 36500) {
  const days = (s / FACTOR) * (Math.pow(retention, 1 / DECAY) - 1);
  return Math.min(maxDays, Math.max(1, Math.round(days)));
}

const initD = (g, w) => clampD(w[4] - Math.exp(w[5] * (g - 1)) + 1);

/**
 * The next FSRS memory state.
 * @param {{ s: number, d: number }|null} mem  null for a new card
 * @param {1|2|3|4} g
 * @param {number} elapsedDays
 * @param {number[]} [w]
 */
export function fsrsNext(mem, g, elapsedDays, w = FSRS_WEIGHTS) {
  if (!mem) return { s: Math.max(0.1, w[g - 1]), d: initD(g, w) };
  const { s, d } = mem;
  const dDelta = -w[6] * (g - 3);
  const dDamped = d + dDelta * (10 - d) / 9;
  const nd = clampD(w[7] * initD(4, w) + (1 - w[7]) * dDamped);
  if (elapsedDays < 1) {
    // Reviewed again the same day: the short term stability formula of FSRS-5.
    return { s: Math.max(0.1, s * Math.exp(w[17] * (g - 3 + w[18]))), d: nd };
  }
  const r = retrievability(elapsedDays, s);
  if (g === 1) {
    const sf = w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp(w[14] * (1 - r));
    return { s: Math.max(0.1, Math.min(sf, s)), d: nd };
  }
  const hard = g === 2 ? w[15] : 1;
  const easy = g === 4 ? w[16] : 1;
  const ns = s * (Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) * (Math.exp(w[10] * (1 - r)) - 1) * hard * easy + 1);
  return { s: ns, d: nd };
}

/* ---------- SM-2 ---------- */

const SM2_Q = { 1: 1, 2: 3, 3: 4, 4: 5 };

/**
 * The next SM-2 state (quality 0..5; grades map again 1, hard 3, good 4, easy 5).
 * @param {{ ef: number, n: number, interval: number }|null} st
 * @param {1|2|3|4} g
 */
export function sm2Next(st, g) {
  const q = SM2_Q[g] ?? 4;
  const cur = st || { ef: 2.5, n: 0, interval: 0 };
  const ef = Math.max(1.3, cur.ef + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
  if (q < 3) return { ef, n: 0, interval: 1 };
  const n = cur.n + 1;
  const interval = n === 1 ? 1 : n === 2 ? 6 : Math.round(cur.interval * ef);
  return { ef, n, interval };
}

/* ---------- cards ---------- */

let seq = 0;
const newId = () => `c${Date.now().toString(36)}${(seq++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A new card, due now. */
export function newCard(o = {}, now = Date.now()) {
  return {
    id: o.id || newId(), front: String(o.front ?? '').trim(), back: String(o.back ?? '').trim(),
    subject: o.subject ? String(o.subject).trim() : '', tags: Array.isArray(o.tags) ? o.tags.map(String) : [],
    created: now, due: now, algo: ALGOS.includes(o.algo) ? o.algo : 'fsrs', reps: 0, lapses: 0, state: 'new'
  };
}

/**
 * Applies a review. Returns the updated card (a copy) and the log entry.
 * @param {object} card
 * @param {1|2|3|4} grade
 * @param {number} [now]
 * @param {{ retention?: number, maxDays?: number }} [o]
 */
export function review(card, grade, now = Date.now(), o = {}) {
  const g = GRADES.includes(+grade) ? +grade : 3;
  const c = { ...card };
  const elapsed = c.last ? (now - c.last) / DAY : 0;
  let days;
  if (c.algo === 'sm2') {
    c.sm2 = sm2Next(c.sm2 || null, g);
    days = c.sm2.interval;
    // Again shows the card once more today.
    if (g === 1) days = 10 / 1440;
  } else {
    c.fsrs = fsrsNext(c.state === 'new' ? null : c.fsrs || null, g, elapsed);
    if (g === 1) days = 10 / 1440;
    else if (c.state === 'new' && g === 2) days = 1;
    else days = fsrsInterval(c.fsrs.s, o.retention ?? 0.9, o.maxDays);
  }
  if (g === 1 && c.state !== 'new') c.lapses = (c.lapses || 0) + 1;
  c.state = g === 1 ? (c.state === 'new' || c.state === 'learning' ? 'learning' : 'relearning') : 'review';
  c.reps = (c.reps || 0) + 1;
  c.last = now;
  c.due = now + Math.round(days * DAY);
  const log = { card: c.id, subject: c.subject || '', grade: g, at: now, elapsed: Math.round(elapsed * 100) / 100, interval: Math.round(days * 100) / 100 };
  return { card: c, log };
}

/** The interval each answer button would give (days, fractions for minutes), for the button labels. */
export function previewIntervals(card, now = Date.now(), o = {}) {
  const out = {};
  for (const g of GRADES) out[g] = (review(card, g, now, o).card.due - now) / DAY;
  return out;
}

/** A short human label for an interval in days: "10 min", "3 d", "2 mo", "1.5 y" (numbers only, unit codes). */
export function intervalLabel(days) {
  if (days < 1 / 24) return { n: Math.max(1, Math.round(days * 1440)), unit: 'min' };
  if (days < 1) return { n: Math.round(days * 24), unit: 'h' };
  if (days < 30) return { n: Math.round(days), unit: 'd' };
  if (days < 365) return { n: Math.round(days / 30), unit: 'mo' };
  return { n: Math.round(days / 36.5) / 10, unit: 'y' };
}

/**
 * The review queue of the day: due cards first (most overdue first), then new cards up to the limit.
 * @param {object[]} cards
 * @param {{ now?: number, newPerDay?: number, maxReviews?: number, subject?: string, newToday?: number }} [o]
 */
export function dueQueue(cards, o = {}) {
  const now = o.now ?? Date.now();
  const pool = (cards || []).filter((c) => !o.subject || c.subject === o.subject);
  const due = pool.filter((c) => c.state !== 'new' && c.due <= now).sort((a, b) => a.due - b.due).slice(0, o.maxReviews ?? 200);
  const fresh = pool.filter((c) => c.state === 'new').sort((a, b) => a.created - b.created).slice(0, Math.max(0, (o.newPerDay ?? 20) - (o.newToday ?? 0)));
  return [...due, ...fresh];
}

/** Counts per state, and how many are due today and in the next 7 days. */
export function deckStats(cards, now = Date.now()) {
  const s = { total: 0, new: 0, learning: 0, review: 0, dueToday: 0, dueWeek: 0, mature: 0 };
  const endOfDay = now + DAY;
  for (const c of cards || []) {
    s.total++;
    if (c.state === 'new') s.new++;
    else if (c.state === 'review') s.review++;
    else s.learning++;
    if (c.state !== 'new' && c.due <= endOfDay) s.dueToday++;
    if (c.state !== 'new' && c.due <= now + 7 * DAY) s.dueWeek++;
    const ivl = c.algo === 'sm2' ? c.sm2?.interval || 0 : c.fsrs ? fsrsInterval(c.fsrs.s) : 0;
    if (c.state === 'review' && ivl >= 21) s.mature++;
  }
  return s;
}

/* ---------- import and export ---------- */

function splitRow(line, sep) {
  if (sep === '|') return line.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((x) => x.trim());
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
    } else if (ch === '"' && !cur.trim()) q = true;
    else if (ch === sep) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

const HEADER = /^(front|frente|pergunta|question|termo|term|anverso|vorderseite|recto|fronte|表|앞면|正面|лицевая|вопрос)$/i;

/**
 * Cards from text: a Markdown table (Front | Back), CSV or TSV lines, "Q: ... / A: ..." pairs or
 * "term :: definition" / "term - definition" lines.
 * @param {string} text
 * @param {{ subject?: string, algo?: string, now?: number }} [o]
 */
export function parseCards(text, o = {}) {
  const lines = String(text ?? '').replace(/\r/g, '').split('\n');
  const pairs = [];
  let q = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^\|?\s*:?-{2,}/.test(line)) continue;
    const qa = /^(?:q|p|pergunta|question|frente|front)\s*[:.)]\s*(.+)$/i.exec(line);
    const an = /^(?:a|r|resposta|answer|verso|back)\s*[:.)]\s*(.+)$/i.exec(line);
    if (qa) { q = qa[1]; continue; }
    if (an && q) { pairs.push([q, an[1]]); q = null; continue; }
    let cells = null;
    if (line.includes('|')) cells = splitRow(line, '|');
    else if (line.includes('\t')) cells = splitRow(line, '\t');
    else if (line.includes('::')) cells = line.split('::').map((x) => x.trim());
    else if (/;/.test(line) && !/,/.test(line)) cells = splitRow(line, ';');
    else if (/,/.test(line) && /^"|",|,"/.test(line)) cells = splitRow(line, ',');
    else if (/\s[-=]\s/.test(line)) { const i = line.search(/\s[-=]\s/); cells = [line.slice(0, i), line.slice(i + 3)]; }
    if (cells && cells.length >= 2 && cells[0] && cells[1]) {
      if (HEADER.test(cells[0].replace(/\*/g, ''))) continue;
      pairs.push([cells[0], cells.slice(1).join(' | ')]);
    }
  }
  const strip = (s) => s.replace(/^\d+[.)]\s+/, '').replace(/\*\*/g, '').trim();
  return pairs.map(([f, b]) => newCard({ front: strip(f), back: strip(b), subject: o.subject, algo: o.algo }, o.now));
}

/** Cards as tab separated text (Anki "Import file" with Front, Back, Tags). */
export function cardsToTsv(cards) {
  const esc = (s) => String(s ?? '').replace(/[\t\n]+/g, ' ');
  return (cards || []).map((c) => [esc(c.front), esc(c.back), esc([c.subject, ...(c.tags || [])].filter(Boolean).map((t) => t.replace(/\s+/g, '_')).join(' '))].join('\t')).join('\n') + '\n';
}

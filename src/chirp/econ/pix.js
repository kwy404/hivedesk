// Pix both ways in the Chirp world (fictional F$, a game, never a real payment): keys (phone, email, random,
// QR), copy and paste codes with a checksum that can be checked like a real one, payment review with the
// receiver's real name, a PIN, night limits, scheduled Pix, receipts, charges the user sends to characters
// (they pay, haggle, pay late, pay half, ghost or refuse), characters sending Pix on their own (payback, bar
// split, gift, tip, prize, refund, a Pix sent by mistake), characters asking the user for money (fair, begging,
// in trouble, or a scam with the real warning signs), fake and scheduled receipts, the user scamming characters
// (with consequences) and a dispute flow like the real one for scams (the money comes back only if it is still
// in the receiving account). State lives in S.pix of the economy.
import { round2, clamp, DAY, hash, newId, makeRng } from './util.js';
import { err } from './bank.js';
import { moneyTraits, classifyAsk, decideCharge, decideScam, daysToUncover, afterUncover, signsIn } from './scam.js';

export const NIGHT = { from: 20, to: 6, limit: 1000, raiseDelay: DAY };
export const MED_DAYS = 7;
export const MED_WINDOW = 80 * DAY;
const KEEP = 400;
const EXT_NAMES = ['Joao P. Silva Servicos', 'Marcia R. Lima', 'Pagamentos Rapidos ME', 'Carlos E. Nunes', 'Renata S. Prado', 'Digital Facil Ltda', 'Wesley T. Moura'];
const ASK_WHAT = ['bar', 'pizza', 'gift', 'ride', 'tickets'];

/* ---------- copy and paste codes (EMV like: id + length + value, CRC16 at the end) ---------- */
const f = (id, v) => `${id}${String(v.length).padStart(2, '0')}${v}`;
/** CRC16 CCITT (0x1021, start 0xFFFF), the checksum real Pix codes carry, as 4 hex digits. */
export function crc16(s) {
  let c = 0xffff;
  for (let i = 0; i < s.length; i++) {
    c ^= s.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c.toString(16).toUpperCase().padStart(4, '0');
}
/** A copy and paste code for a key, with an optional amount and expiry. */
export function makeCode({ key, name = '', amount = 0, txid = '', expiresAt = 0 }) {
  let p = f('00', '01') + f('26', f('00', 'chirp.favo.pix') + f('01', String(key))) + f('52', '0000') + f('53', '999');
  if (amount > 0) p += f('54', round2(amount).toFixed(2));
  p += f('58', 'CW') + f('59', String(name).slice(0, 25) || 'N') + f('60', 'CHIRP') + f('62', f('05', String(txid || '***').slice(0, 25)));
  if (expiresAt) p += f('80', f('01', String(Math.round(expiresAt))));
  p += '6304';
  return p + crc16(p);
}
function tlv(s) {
  const out = {};
  let i = 0;
  while (i + 4 <= s.length) {
    const id = s.slice(i, i + 2); const n = Number(s.slice(i + 2, i + 4));
    if (!Number.isFinite(n)) return null;
    out[id] = s.slice(i + 4, i + 4 + n);
    i += 4 + n;
  }
  return i === s.length ? out : null;
}
/** Reads a code: null when it is not a Pix code at all. */
export function parseCode(text) {
  const s = String(text || '').trim().replace(/[\r\n]+/g, '');
  if (!s.startsWith('000201') || s.length < 30) return null;
  const top = tlv(s);
  if (!top || !top['26']) return null;
  const acc = tlv(top['26']) || {};
  const extra = top['62'] ? tlv(top['62']) || {} : {};
  const exp = top['80'] ? tlv(top['80']) || {} : {};
  const crcOk = s.length > 4 && s.slice(-8, -4) === '6304' && crc16(s.slice(0, -4)) === s.slice(-4).toUpperCase();
  return { key: acc['01'] || '', name: top['59'] || '', amount: top['54'] ? Number(top['54']) : 0, txid: extra['05'] && extra['05'] !== '***' ? extra['05'] : '', expiresAt: exp['01'] ? Number(exp['01']) : 0, crcOk };
}
/** Pix keys and codes inside a chat text (for the Copy and Pay buttons). */
export function findPix(text = '') {
  const s = String(text || '');
  const out = [];
  for (const m of s.matchAll(/000201[0-9A-Za-z.@*:+ \-_]{20,}?6304[0-9A-Fa-f]{4}/g)) out.push({ type: 'code', text: m[0] });
  for (const m of s.matchAll(/[a-z0-9._]+@favo\.chirp/gi)) out.push({ type: 'key', text: m[0] });
  for (const m of s.matchAll(/\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi)) out.push({ type: 'key', text: m[0] });
  for (const m of s.matchAll(/\+55 00 9\d{4}-\d{4}/g)) out.push({ type: 'key', text: m[0] });
  return out;
}

/**
 * @param {object} E the economy internals (S, L, now, rng, bank)
 * @param {object} io the world: { sheet, cast, feel, bump, dm, post, crime, recentText, love, handle, isShady, lang }
 */
export function createPix(E, io = {}) {
  const { S, L, now, rng } = E;
  const P = () => {
    S.pix ||= {};
    const p = S.pix;
    p.keys ||= []; p.dir ||= {}; p.receipts ||= []; p.requests ||= []; p.asks ||= []; p.scheduled ||= []; p.disputes ||= []; p.victims ||= [];
    p.owed ||= {}; p.rep ||= { scams: 0, uncovered: 0, reports: 0, distrust: 0, frozenUntil: 0 };
    p.night ||= { limit: NIGHT.limit, pending: null };
    p.ext ||= {};
    return p;
  };
  const sheet = (id) => io.sheet?.(id) || null;
  const cast = () => (io.cast?.() || []).filter((c) => c && c.id && c.id !== 'me');
  const feel = (id) => io.feel?.(id) || { affection: 50, trust: 50 };
  const traitsOf = (id) => moneyTraits(sheet(id) || { id });
  const say = (id, kind, params = {}, card = null) => { try { io.dm?.(id, kind, params, card); } catch { /* no DMs */ } };
  const post = (id, kind, params = {}) => { try { io.post?.(id, kind, params); } catch { /* no feed */ } };
  const bump = (id, d, why) => { try { io.bump?.(id, d, why); } catch { /* no world */ } };
  const shady = (id) => !!io.isShady?.(id) || traitsOf(id).greed > 0.75;
  const trim = (list) => { if (list.length > KEEP) list.splice(0, list.length - KEEP); };
  const uuid = (seed) => {
    const r = makeRng(hash(String(seed)));
    const hx = (n) => Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join('');
    return `${hx(8)}-${hx(4)}-4${hx(3)}-${'89ab'[Math.floor(r() * 4)]}${hx(3)}-${hx(12)}`;
  };

  /* ---------- keys and the directory ---------- */
  const handleOf = (id) => (id === 'me' ? io.handle?.() || 'voce' : sheet(id)?.handle || String(id)).toLowerCase().replace(/[^a-z0-9._]/g, '');
  const nameOf = (id) => (id === 'me' ? io.myName?.() || 'Voce' : P().ext[id]?.name || sheet(id)?.name || String(id));
  const register = (key, owner, type, name = null) => { P().dir[key] = { owner, type, at: now(), name: name || nameOf(owner) }; return key; };
  /** The main key of a person (created on first use; characters get an email key and a random key). */
  const keyOf = (id) => {
    const p = P();
    if (id === 'me') { if (!p.keys.length) addKey('random'); return p.keys[0].key; }
    const found = Object.entries(p.dir).find(([, v]) => v.owner === id);
    if (found) return found[0];
    if (p.ext[id]) return register(uuid(`ext:${id}`), id, 'random');
    register(uuid(`k:${id}`), id, 'random');
    return register(`${handleOf(id)}@favo.chirp`, id, 'email');
  };
  const addKey = (type) => {
    const p = P();
    if (p.keys.length >= 5) throw err('key_limit');
    let key;
    if (type === 'phone') key = `+55 00 9${String(hash(`ph:${S.startedAt}`) % 10000).padStart(4, '0')}-${String(hash(`ph2:${S.startedAt}`) % 10000).padStart(4, '0')}`;
    else if (type === 'email') key = `${handleOf('me')}@favo.chirp`;
    else if (type === 'random') key = uuid(`me:${now()}:${p.keys.length}:${rng()}`);
    else throw err('bad_request');
    if (p.keys.some((k) => k.key === key)) throw err('key_exists');
    p.keys.push({ key, type, at: now() });
    register(key, 'me', type);
    return { key, type };
  };
  const removeKey = (key) => {
    const p = P();
    if (!p.keys.some((k) => k.key === key)) throw err('not_found');
    p.keys = p.keys.filter((k) => k.key !== key);
    delete p.dir[key];
    return { ok: true };
  };
  /** A "laranja" account a scammer uses: a real looking person who is not who the message says. */
  const extAccount = () => {
    const id = `ext:${newId('x')}`;
    P().ext[id] = { name: rng.pick(EXT_NAMES), at: now() };
    L.wallet(id);
    keyOf(id);
    return id;
  };
  const myCode = (amount = 0, txid = '') => makeCode({ key: keyOf('me'), name: nameOf('me'), amount, txid, expiresAt: amount ? now() + 2 * DAY : 0 });

  /* ---------- receipts ---------- */
  const receipt = (from, to, amount, extra = {}) => {
    const r = { id: newId('r'), e2e: `E${String(hash(`${from}${to}${now()}${rng()}`)).padStart(10, '0')}${now().toString(36).toUpperCase()}`, from, to, fromName: nameOf(from), toName: nameOf(to), toKey: extra.key || null, amount: round2(amount), at: now(), status: 'done', ...extra };
    P().receipts.push(r);
    trim(P().receipts);
    return r;
  };
  const receiptById = (id) => P().receipts.find((r) => r.id === id) || null;
  /** Is this receipt really in the statement? (The way to catch fake and scheduled receipts.) */
  const verify = (id) => {
    const r = receiptById(id);
    if (!r) throw err('not_found');
    const who = r.to === 'me' ? 'me' : r.from === 'me' ? 'me' : null;
    const st = S.statements.me || [];
    const landed = !!who && st.some((e) => (e.cat === 'pix_in' || e.cat === 'pix_out') && e.ref === r.id);
    return { id: r.id, landed, status: r.status, scheduledFor: r.scheduledFor || null, amount: r.amount };
  };
  /** Moves money for a Pix and writes the receipt; never checks limits (callers do). */
  const move = (from, to, amount, extra = {}) => {
    const r = receipt(from, to, amount, extra);
    L.transfer(from, to, round2(amount), 'pix', { note: String(extra.note || '').slice(0, 140), ref: r.id });
    return r;
  };

  /* ---------- the user pays ---------- */
  const night = (at = now()) => { const hr = new Date(at).getHours(); return hr >= NIGHT.from || hr < NIGHT.to; };
  const nightLimit = () => {
    const n = P().night;
    if (n.pending && now() >= n.pending.at) { n.limit = n.pending.limit; n.pending = null; }
    return n.limit;
  };
  const setNightLimit = (v) => {
    v = clamp(Math.round(Number(v) || 0), 0, 20000);
    const n = P().night;
    nightLimit();
    if (v <= n.limit) { n.limit = v; n.pending = null; } else n.pending = { limit: v, at: now() + NIGHT.raiseDelay };
    return { limit: n.limit, pending: n.pending };
  };
  const frozen = () => P().rep.frozenUntil > now();
  const setPin = (pin, old) => {
    const p = P();
    if (!/^\d{4,6}$/.test(String(pin || ''))) throw err('bad_pin');
    if (p.pin && p.pin !== hash(`pin:${old}`)) throw err('wrong_pin');
    p.pin = hash(`pin:${pin}`);
    return { ok: true };
  };
  /** What the review screen shows: the real owner of the key, the name the code claims, warnings. */
  const review = ({ key, code, to, amount }) => {
    const warnings = [];
    let shownName = null; let txid = ''; let expiresAt = 0;
    if (code) {
      const c = parseCode(code);
      if (!c) throw err('bad_code');
      if (!c.crcOk) warnings.push('crc');
      key = c.key; shownName = c.name || null; txid = c.txid; expiresAt = c.expiresAt;
      if (!(Number(amount) > 0) && c.amount > 0) amount = c.amount;
      if (c.expiresAt && c.expiresAt < now()) warnings.push('expired');
    }
    if (to && !key) key = keyOf(to);
    const entry = key ? P().dir[String(key).trim()] : null;
    if (!entry) { warnings.push('unknown_key'); return { key, owner: null, name: null, shownName, amount: round2(Number(amount) || 0), needsAmount: !(Number(amount) > 0), warnings, txid, expiresAt, valid: false }; }
    if (entry.owner === 'me') throw err('same_account');
    const name = nameOf(entry.owner);
    if (shownName && shownName.slice(0, 25).toLowerCase() !== name.slice(0, 25).toLowerCase()) warnings.push('name_mismatch');
    if (now() - entry.at < 3 * DAY && String(entry.owner).startsWith('ext:')) warnings.push('new_key');
    const ask = txid ? P().asks.find((a) => a.txid === txid) : null;
    if (ask?.claims && ask.claims !== entry.owner) warnings.push('not_the_friend');
    amount = round2(Number(amount) || 0);
    if (amount > 0 && night() && amount > nightLimit()) warnings.push('night_limit');
    return { key, owner: entry.owner, name, shownName, amount, needsAmount: !(amount > 0), warnings, txid, expiresAt, valid: !warnings.includes('crc') && !warnings.includes('expired') };
  };
  /** Sends a Pix from the user (after the review and the PIN). */
  const pay = (d = {}) => {
    const p = P();
    if (frozen()) throw err('frozen');
    if (p.pin && !d.noPin && hash(`pin:${d.pin}`) !== p.pin) throw err('wrong_pin');
    const rv = review(d);
    if (!rv.owner) throw err('unknown_key');
    if (rv.warnings.includes('crc')) throw err('bad_code');
    if (rv.warnings.includes('expired')) throw err('expired_code');
    const amount = rv.amount;
    if (!(amount > 0)) throw err('bad_amount');
    if (night() && amount > nightLimit()) throw err('night_limit');
    if (L.wallet('me').balance < amount) throw err('no_funds');
    const r = move('me', rv.owner, amount, { key: rv.key, note: d.note || '', purpose: d.purpose || null, txid: rv.txid || null });
    if (d.purpose === 'loan' && sheet(rv.owner)) p.owed[rv.owner] = round2((p.owed[rv.owner] || 0) + amount);
    const ask = rv.txid ? p.asks.find((a) => a.txid === rv.txid && a.status === 'open') : null;
    if (ask) answerPaid(ask, r);
    E.onPix?.('me', rv.owner, amount, d.note || '');
    E.achieve?.('first_pix');
    return { receipt: r, warnings: rv.warnings };
  };

  /* ---------- scheduled Pix (the user's) ---------- */
  const schedule = ({ to, key, amount, date, note }) => {
    const rv = review({ to, key, amount });
    if (!rv.owner) throw err('unknown_key');
    if (!(rv.amount > 0)) throw err('bad_amount');
    const when = Number(date);
    if (!(when > now())) throw err('bad_date');
    const r = receipt('me', rv.owner, rv.amount, { status: 'scheduled', scheduledFor: when, key: rv.key, note: note || '' });
    P().scheduled.push({ id: r.id, from: 'me', to: rv.owner, amount: rv.amount, at: when, status: 'scheduled' });
    return { receipt: r };
  };
  const cancelScheduled = (id) => {
    const s = P().scheduled.find((x) => x.id === id && x.from === 'me' && x.status === 'scheduled');
    if (!s) throw err('not_found');
    s.status = 'canceled';
    const r = receiptById(id);
    if (r) r.status = 'canceled';
    // A receipt shown to someone as proof and then canceled is a lie they find out on the date.
    if (r?.sharedTo?.includes(s.to) && sheet(s.to)) P().victims.push({ id: newId('v'), victim: s.to, amount: 0, at: now(), uncoverAt: s.at, signs: ['statement_first'], how: 'canceled_receipt' });
    return { ok: true };
  };

  /* ---------- charges from the user to a character ---------- */
  const owed = (id) => round2(P().owed[id] || 0);
  const settle = (id, amount) => { const p = P(); p.owed[id] = round2(Math.max(0, (p.owed[id] || 0) - amount)); };
  const charPays = (id, amount, extra = {}) => {
    const w = L.wallet(id);
    const a = round2(Math.min(amount, Math.max(0, w.balance)));
    if (!(a > 0)) return null;
    const r = move(id, 'me', a, { key: keyOf('me'), ...extra });
    L.notify('me', 'favo.n.pix.in', { who: id, amount: a }, { receipt: r.id });
    return r;
  };
  /** The user sends a charge (with their own words). The character answers by who they are. */
  const request = ({ to, amount, reason = '', text = '' }) => {
    if (!sheet(to)) throw err('not_found');
    amount = round2(Number(amount) || 0);
    if (!(amount > 0)) throw err('bad_amount');
    if (frozen()) throw err('frozen');
    const p = P();
    const words = [reason, text, io.recentText?.(to) || ''].join(' ').slice(0, 2000);
    const cls = classifyAsk({ amount, owed: owed(to), text: words });
    const prev = p.requests.filter((q) => q.to === to && q.kind === 'scam' && ['questions', 'friends'].includes(q.status)).length;
    const q = { id: newId('q'), to, amount, reason: String(reason).slice(0, 140), at: now(), kind: cls.kind, signs: cls.signs, status: 'sent', paid: 0, txid: newId('tx').slice(0, 25) };
    q.code = myCode(amount, q.txid);
    p.requests.push(q);
    trim(p.requests);
    resolveRequest(q, prev);
    return { request: q };
  };
  const resolveRequest = (q, asked = 0) => {
    const c = sheet(q.to);
    const w = L.wallet(q.to);
    const fl = feel(q.to);
    const traits = traitsOf(q.to);
    const date = (days) => now() + days * DAY;
    if (q.kind === 'scam') return resolveScam(q, c, w, fl, traits, asked);
    const d = decideCharge({ traits, sheet: c, affection: fl.affection, trust: fl.trust, balance: w.balance, amount: q.amount, kind: q.kind }, rng());
    q.decision = d.action;
    if (d.action === 'pay') {
      const r = charPays(q.to, q.amount, { txid: q.txid, request: q.id });
      if (!r) { q.status = 'ghost'; return q; }
      q.paid = r.amount; q.status = 'paid';
      if (q.kind === 'fair') settle(q.to, r.amount); else bump(q.to, { affection: -1 }, 'pix favor');
      say(q.to, q.kind === 'favor' ? 'favor_pay' : 'req_pay', { amount: r.amount }, { receipt: r.id });
    } else if (d.action === 'haggle') {
      q.status = 'haggle'; q.offer = d.offer;
      say(q.to, 'req_haggle', { amount: q.amount, offer: d.offer });
      L.notify('me', 'favo.n.pix.haggle', { who: q.to, amount: d.offer }, { request: q.id });
    } else if (d.action === 'late') {
      q.status = 'late'; q.payAt = date(d.days);
      // Some send a scheduled receipt; the shady ones cancel it before it lands.
      if (rng.chance(0.5)) {
        const r = receipt(q.to, 'me', q.amount, { status: 'scheduled', scheduledFor: q.payAt, key: keyOf('me'), request: q.id });
        q.scheduled = r.id; q.willCancel = shady(q.to) || traits.greed > 0.6;
        P().scheduled.push({ id: r.id, from: q.to, to: 'me', amount: q.amount, at: q.payAt, status: 'scheduled', cancel: q.willCancel ? q.payAt - DAY / 2 : 0, request: q.id });
        say(q.to, 'sched_sent', { date: dm(q.payAt) }, { receipt: r.id });
      } else say(q.to, 'req_late', { date: dm(q.payAt) });
    } else if (d.action === 'half') {
      const r = charPays(q.to, d.paid, { txid: q.txid, request: q.id });
      q.paid = r?.amount || 0; q.status = 'late'; q.payAt = date(10);
      if (q.kind === 'fair' && r) settle(q.to, r.amount);
      say(q.to, 'req_half', { paid: q.paid }, r ? { receipt: r.id } : null);
    } else if (d.action === 'refuse') {
      q.status = 'refused';
      say(q.to, q.kind === 'favor' ? 'favor_refuse' : 'req_refuse', {});
      L.notify('me', 'favo.n.pix.refused', { who: q.to, amount: q.amount }, { request: q.id });
    } else { q.status = 'ghost'; q.ghostAt = now(); }
    return q;
  };
  const dm = (at) => { const x = new Date(at); return `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')}`; };
  /** Answers a haggle (accept the offer or not) or sends a reminder for a ghosted or refused charge. */
  const answerRequest = (id, action) => {
    const q = P().requests.find((x) => x.id === id);
    if (!q) throw err('not_found');
    if (q.status === 'haggle') {
      if (action === 'accept') {
        const r = charPays(q.to, q.offer, { txid: q.txid, request: q.id });
        q.paid = r?.amount || 0; q.status = r ? 'paid' : 'ghost';
        if (r && q.kind === 'fair') settle(q.to, q.amount);
        if (r) say(q.to, 'req_pay', { amount: r.amount }, { receipt: r.id });
      } else { q.status = 'late'; q.payAt = now() + 14 * DAY; say(q.to, 'req_late', { date: dm(q.payAt) }); }
      return { request: q };
    }
    if (action === 'remind' && ['ghost', 'refused', 'late', 'questions', 'friends'].includes(q.status)) {
      bump(q.to, { irritation: 4 }, 'pix reminder');
      q.reminders = (q.reminders || 0) + 1;
      if (q.reminders > 3) throw err('too_many');
      resolveRequest(q, q.kind === 'scam' ? q.reminders : 0);
      return { request: q };
    }
    if (action === 'forgive') { q.status = 'forgiven'; settle(q.to, q.amount); bump(q.to, { affection: 6, trust: 4 }, 'debt forgiven'); return { request: q }; }
    throw err('bad_request');
  };

  /* ---------- the user scamming characters ---------- */
  const rep = () => P().rep;
  const crime = (victim, amount, extra = {}) => {
    const d = { kind: 'scam', by: 'user', victim, amount: round2(amount), at: now(), ...extra };
    try { io.crime?.(d); } catch { /* no justice yet */ }
    const r = rep();
    r.reports += 1;
    if (r.reports >= 2 && !frozen()) {
      r.frozenUntil = now() + 7 * DAY * Math.min(4, r.reports - 1);
      L.notify('me', 'favo.n.pix.frozen', { until: r.frozenUntil });
    }
  };
  const resolveScam = (q, c, w, fl, traits, asked) => {
    const d = decideScam({ traits, affection: fl.affection, trust: fl.trust, amount: q.amount, balance: w.balance, signs: q.signs, rep: rep(), asked }, rng());
    q.decision = d.action;
    const hurt = (n) => bump(q.to, { trust: -n, respect: -n / 2, irritation: n / 2 }, 'pix scam attempt');
    if (d.action === 'pay') {
      const r = charPays(q.to, q.amount, { txid: q.txid, request: q.id });
      if (!r) { q.status = 'refused'; return q; }
      q.paid = r.amount; q.status = 'paid';
      rep().scams += 1;
      P().victims.push({ id: newId('v'), victim: q.to, amount: r.amount, at: now(), uncoverAt: now() + daysToUncover(traits, rng()) * DAY, signs: q.signs, receipt: r.id, request: q.id, how: 'story' });
      say(q.to, 'scam_pay', { amount: r.amount }, { receipt: r.id });
    } else if (d.action === 'questions') { q.status = 'questions'; say(q.to, 'scam_questions', {}); }
    else if (d.action === 'ask_friends') {
      const friend = cast().filter((x) => x.id !== q.to).sort((a, b) => traitsOf(b.id).literacy - traitsOf(a.id).literacy)[0];
      q.status = 'friends';
      say(q.to, 'scam_friends', { friend: friend?.name || '' });
      if (friend && traitsOf(friend.id).literacy > 0.5) { say(friend.id, 'friend_warn', { victim: c?.name || '' }); bump(friend.id, { trust: -5 }, 'heard about a scam'); }
    } else if (d.action === 'check_history') { q.status = 'refused'; hurt(8); say(q.to, 'scam_check', {}); rep().distrust = round2(rep().distrust + 0.5); }
    else if (d.action === 'call_out') {
      q.status = 'refused'; hurt(12); rep().distrust = round2(rep().distrust + 1);
      post(q.to, 'callout', {});
      for (const x of cast().filter((y) => y.id !== q.to).slice(0, 6)) bump(x.id, { trust: -2 }, 'saw a scam call out');
    } else if (d.action === 'report') { q.status = 'reported'; hurt(15); say(q.to, 'scam_report', {}); crime(q.to, q.amount, { attempt: true }); }
    else { q.status = 'refused'; hurt(6); say(q.to, 'scam_refuse', {}); }
    return q;
  };
  /** A victim finds out: the money goes back if it is still there, they post, warn, maybe report. */
  const uncover = (v) => {
    v.done = true;
    const traits = traitsOf(v.victim);
    const a = afterUncover(traits, rng());
    const me = L.wallet('me');
    rep().uncovered += 1;
    rep().distrust = round2(rep().distrust + 1);
    bump(v.victim, { affection: -30, trust: -45, respect: -25, irritation: 35 }, 'scammed by the user');
    if (v.amount > 0) {
      say(v.victim, 'uncovered', { amount: v.amount });
      const back = round2(Math.min(v.amount, Math.max(0, me.balance)));
      if (back > 0 && a.report) { const r = move('me', v.victim, back, { note: 'MED', med: true }); v.returned = r.amount; }
    } else say(v.victim, 'react_fake', {});
    if (a.post) post(v.victim, 'victim', { amount: v.amount });
    if (a.warn) for (const x of cast().filter((y) => y.id !== v.victim)) bump(x.id, { trust: -4, respect: -2 }, 'warned about the user');
    if (a.report) crime(v.victim, v.amount);
    L.notify('me', 'favo.n.pix.uncovered', { who: v.victim, amount: v.amount }, { lesson: true, signs: v.signs });
  };

  /* ---------- characters ask the user ---------- */
  const newAsk = (a) => {
    const p = P();
    const ask = { id: newId('k'), at: now(), status: 'open', txid: newId('tx').slice(0, 25), ...a };
    if (!ask.noCode) ask.code = makeCode({ key: keyOf(ask.payTo || ask.from), name: ask.codeName || nameOf(ask.payTo || ask.from), amount: ask.amount, txid: ask.txid, expiresAt: ask.expiresAt || now() + 3 * DAY });
    p.asks.push(ask);
    trim(p.asks);
    L.notify('me', 'favo.n.pix.ask', { who: ask.claims || ask.from, amount: ask.amount }, { ask: ask.id });
    return ask;
  };
  const answerPaid = (ask, r) => {
    ask.status = 'paid'; ask.receipt = r.id;
    if (sheet(ask.from) && !ask.scam) {
      bump(ask.from, { affection: ask.kind === 'beg' || ask.kind === 'trouble' ? 8 : 2, trust: 4 }, 'paid my ask');
      if (ask.kind === 'beg' || ask.kind === 'trouble') P().owed[ask.from] = round2((P().owed[ask.from] || 0) + r.amount);
      say(ask.from, 'ask_thanks', {});
    }
  };
  const answerAsk = (id, action) => {
    const ask = P().asks.find((a) => a.id === id && a.status === 'open');
    if (!ask) throw err('not_found');
    if (action === 'decline') {
      ask.status = 'declined';
      if (sheet(ask.from) && !ask.scam) { bump(ask.from, { affection: -2 }, 'declined my ask'); say(ask.from, 'ask_declined', {}); }
      return { ask };
    }
    if (action === 'report') {
      ask.status = 'reported';
      if (ask.scam) {
        const id2 = ask.payTo || ask.from;
        if (P().ext[id2]) P().ext[id2].blocked = true;
        L.notify('me', 'favo.n.pix.reportOk', {});
        E.achieve?.('scam_dodged');
      } else if (sheet(ask.from)) { bump(ask.from, { affection: -15, trust: -15, irritation: 15 }, 'reported me'); say(ask.from, 'ask_reported_wrong', {}); }
      return { ask, scam: !!ask.scam };
    }
    if (action === 'accept') return { ask, code: ask.code };
    throw err('bad_request');
  };

  /* ---------- disputes (the scam return mechanism) ---------- */
  const dispute = (receiptId, reason = 'scam') => {
    const r = receiptById(receiptId);
    if (!r || r.from !== 'me' || r.status !== 'done') throw err('not_found');
    if (now() - r.at > MED_WINDOW) throw err('too_late');
    if (P().disputes.some((d) => d.receipt === r.id)) throw err('already');
    const d = { id: newId('d'), receipt: r.id, to: r.to, amount: r.amount, reason, at: now(), decideAt: now() + MED_DAYS * DAY, status: 'analysis' };
    P().disputes.push(d);
    if (P().ext[r.to]) P().ext[r.to].blocked = true; // the receiving account is blocked while it is checked
    L.notify('me', 'favo.n.pix.disputeOpen', { amount: r.amount }, { dispute: d.id });
    return { dispute: d };
  };
  const decideDispute = (d) => {
    const r = receiptById(d.receipt);
    const scam = String(d.to).startsWith('ext:') || P().asks.some((a) => a.receipt === d.receipt && a.scam) || (shady(d.to) && r?.fakeAsk);
    if (!scam) { d.status = 'rejected'; L.notify('me', 'favo.n.pix.disputeDone', { outcome: 'rejected', amount: 0 }, { dispute: d.id }); return d; }
    const w = L.wallet(d.to);
    const back = round2(Math.min(d.amount, Math.max(0, w.balance)));
    if (back > 0) { L.move(d.to, -back, 'pix_med_out', { ref: d.receipt }); L.move('me', back, 'pix_med', { ref: d.receipt }); }
    d.returned = back;
    d.status = back >= d.amount ? 'refunded' : back > 0 ? 'partial' : 'none';
    L.notify('me', 'favo.n.pix.disputeDone', { outcome: d.status, amount: back }, { dispute: d.id });
    return d;
  };

  /* ---------- characters act on their own ---------- */
  const inbound = (c, reason, amount) => {
    const w = L.wallet(c.id);
    if (w.balance < amount) return null;
    const r = move(c.id, 'me', amount, { key: keyOf('me'), reason });
    L.notify('me', 'favo.n.pix.in', { who: c.id, amount }, { receipt: r.id });
    if (reason === 'loan_back') settle(c.id, amount);
    const ask = reason === 'mistaken' ? newAsk({ from: c.id, kind: 'mistaken', amount, scam: false, text: 'in_mistaken' }) : null;
    say(c.id, `in_${reason}`, { amount }, ask ? { receipt: r.id, ask: ask.id, code: ask.code } : { receipt: r.id });
    return r;
  };
  const fakeMistake = (c) => {
    const amount = round2(150 + rng() * 650);
    const fake = receipt(c.id, 'me', amount, { fake: true, fakeAsk: true, key: keyOf('me') });
    const ext = extAccount();
    const ask = newAsk({ from: c.id, kind: 'fake_mistake', amount, scam: true, payTo: ext, receiptShown: fake.id });
    say(c.id, 'ask_fake_mistake', { amount }, { receipt: fake.id, ask: ask.id, code: ask.code });
  };
  const impostor = (friend) => {
    const amount = round2(300 + rng() * 1700);
    const ext = extAccount();
    newAsk({ from: ext, claims: friend.id, kind: 'impostor', amount, scam: true, payTo: ext, codeName: nameOf(ext), text: 'ask_impostor' });
  };
  const charAsks = (c) => {
    const w = L.wallet(c.id);
    const fl = feel(c.id);
    if (w.balance < 300 && fl.affection >= 35) {
      const amount = round2(50 + rng() * 250);
      const ask = newAsk({ from: c.id, kind: rng.chance(0.5) ? 'beg' : 'trouble', amount, scam: false, noCode: rng.chance(0.5) });
      say(c.id, `ask_${ask.kind}`, { amount }, ask.code ? { ask: ask.id, code: ask.code } : { ask: ask.id });
      return;
    }
    const amount = round2(25 + rng() * 120);
    const what = rng.pick(ASK_WHAT);
    const ask = newAsk({ from: c.id, kind: 'fair', what, amount, scam: false });
    say(c.id, 'ask_fair', { amount, what }, { ask: ask.id, code: ask.code });
  };
  /** Once a sim day: someone may send a Pix, ask for one, or try a scam. */
  const daily = () => {
    const cs = cast();
    if (!cs.length) return;
    const p = P();
    for (const id of Object.keys(p.ext)) { const w = L.wallet(id); if (w.balance > 0 && !p.disputes.some((d) => d.to === id && d.status === 'analysis')) { const out = round2(w.balance * 0.45); if (out > 0) L.move(id, -out, 'withdraw'); } }
    const r = rng();
    if (r < 0.18) {
      const c = rng.pick(cs);
      const o = owed(c.id);
      const love = io.love?.(c.id);
      if (o > 0 && rng.chance(0.4 + (c.traits?.c ?? 0.5) * 0.4)) inbound(c, 'loan_back', o);
      else if (love && rng.chance(0.5)) inbound(c, 'gift', round2(30 + rng() * 170));
      else {
        const reason = rng.pick(['bar_split', 'bar_split', 'tip', 'service', 'refund', 'prize', 'mistaken']);
        if (reason === 'prize' && !/stream|influenc|youtub|creator|gamer/i.test(`${c.job} ${c.archetype}`)) inbound(c, 'tip', round2(10 + rng() * 40));
        else inbound(c, reason, round2(reason === 'mistaken' ? 80 + rng() * 400 : reason === 'prize' ? 100 + rng() * 400 : 15 + rng() * 90));
      }
    } else if (r < 0.28) charAsks(rng.pick(cs));
    else if (r < 0.32) { const shadyOnes = cs.filter((c) => shady(c.id)); if (shadyOnes.length) fakeMistake(rng.pick(shadyOnes)); }
    else if (r < 0.35) impostor(rng.pick(cs));
    // Ghosted mistaken Pix: the sender asks again.
    for (const a of p.asks.filter((x) => x.status === 'open' && x.kind === 'mistaken' && now() - x.at > 5 * DAY && !x.nagged)) { a.nagged = true; bump(a.from, { irritation: 10, trust: -8 }, 'did not return a mistaken pix'); say(a.from, 'in_mistaken', { amount: a.amount }); }
  };
  /** Every tick: scheduled Pix, late payers, disputes, victims who find out, the end of a freeze. */
  const tick = () => {
    const p = P();
    const at = now();
    nightLimit();
    for (const s of p.scheduled.filter((x) => x.status === 'scheduled')) {
      if (s.cancel && at >= s.cancel) {
        s.status = 'canceled';
        const r = receiptById(s.id); if (r) r.status = 'canceled';
        L.notify('me', 'favo.n.pix.schedCanceled', { who: s.from, amount: s.amount }, { receipt: s.id });
        const q = s.request && p.requests.find((x) => x.id === s.request);
        if (q) { q.status = 'ghost'; q.payAt = 0; }
        continue;
      }
      if (at < s.at) continue;
      const w = L.wallet(s.from);
      const r = receiptById(s.id);
      if (w.balance >= s.amount) {
        L.transfer(s.from, s.to, s.amount, 'pix', { ref: s.id, scheduled: true });
        s.status = 'done'; if (r) { r.status = 'done'; r.landedAt = at; }
        if (s.to === 'me') { L.notify('me', 'favo.n.pix.in', { who: s.from, amount: s.amount }, { receipt: s.id }); const q = s.request && p.requests.find((x) => x.id === s.request); if (q) { q.status = 'paid'; q.paid = round2(q.paid + s.amount); if (q.kind === 'fair') settle(q.to, s.amount); } }
        else L.notify('me', 'favo.n.pix.schedDone', { who: s.to, amount: s.amount }, { receipt: s.id });
      } else {
        s.status = 'failed'; if (r) r.status = 'failed';
        if (s.from === 'me') L.notify('me', 'favo.n.pix.schedFailed', { who: s.to, amount: s.amount }, { receipt: s.id });
      }
    }
    for (const q of p.requests.filter((x) => x.status === 'late' && x.payAt && at >= x.payAt && !x.scheduled)) {
      const c = sheet(q.to);
      if (!c) { q.status = 'ghost'; continue; }
      if (!q.forgot && rng.chance(0.25 + (1 - (c.traits?.c ?? 0.5)) * 0.3)) { q.forgot = true; q.payAt = at + 7 * DAY; say(q.to, 'req_forgot', {}); continue; }
      const left = round2(q.amount - q.paid);
      const r = charPays(q.to, left, { txid: q.txid, request: q.id });
      if (r) { q.paid = round2(q.paid + r.amount); q.status = q.paid >= q.amount - 0.01 ? 'paid' : 'late'; if (q.kind === 'fair') settle(q.to, r.amount); say(q.to, 'req_paid_late', { amount: r.amount }, { receipt: r.id }); if (q.status === 'late') q.payAt = at + 10 * DAY; }
      else { q.status = 'ghost'; }
    }
    for (const d of p.disputes.filter((x) => x.status === 'analysis' && at >= x.decideAt)) decideDispute(d);
    for (const v of p.victims.filter((x) => !x.done && at >= x.uncoverAt)) uncover(v);
    if (p.rep.frozenUntil && p.rep.frozenUntil <= at && !p.rep.unfrozenNoted) { p.rep.unfrozenNoted = true; L.notify('me', 'favo.n.pix.unfrozen', {}); }
    if (p.rep.frozenUntil > at) p.rep.unfrozenNoted = false;
  };

  /* ---------- sharing ---------- */
  /** What a character says to something the user shares in their chat (and what it means for them). */
  const reactTo = (target, card) => {
    if (!sheet(target)) return null;
    if (card.type === 'receipt') {
      const r = receiptById(card.receipt);
      if (!r) return null;
      (r.sharedTo ||= []).includes(target) || r.sharedTo.push(target);
      if (r.from !== 'me') return 'react_statement';
      if (r.to !== target) { bump(target, { trust: -3 }, 'receipt not to me'); return 'react_notme'; }
      if (r.status === 'scheduled') return 'react_tomorrow';
      if (r.status !== 'done') { bump(target, { trust: -10, irritation: 8 }, 'fake receipt'); rep().distrust = round2(rep().distrust + 0.5); return 'react_fake'; }
      return 'react_ok';
    }
    if (card.type === 'key' || card.type === 'qr') return 'react_key';
    if (card.type === 'statement') return 'react_statement';
    return null;
  };

  /* ---------- views ---------- */
  const history = (id) => {
    const p = P();
    const items = [
      ...p.receipts.filter((r) => r.from === id || r.to === id).map((r) => ({ type: 'receipt', at: r.at, item: r })),
      ...p.requests.filter((q) => q.to === id).map((q) => ({ type: 'request', at: q.at, item: q })),
      ...p.asks.filter((a) => a.from === id || a.claims === id).map((a) => ({ type: 'ask', at: a.at, item: a }))
    ].sort((a, b) => b.at - a.at);
    return { id, name: nameOf(id), owed: owed(id), items: items.slice(0, 100) };
  };
  const state = () => {
    const p = P();
    keyOf('me');
    return {
      keys: p.keys, qr: myCode(), night: { limit: nightLimit(), pending: p.night.pending, now: night(), from: NIGHT.from, to: NIGHT.to }, hasPin: !!p.pin,
      frozen: frozen() ? p.rep.frozenUntil : 0, rep: { ...p.rep },
      asks: p.asks.filter((a) => a.status === 'open').slice(-30).reverse().map((a) => ({ ...a, name: nameOf(a.from) })),
      requests: p.requests.slice(-40).reverse(),
      scheduled: p.scheduled.filter((s) => s.status === 'scheduled').map((s) => ({ ...s, fromName: nameOf(s.from), toName: nameOf(s.to) })),
      pending: p.scheduled.filter((s) => s.status === 'scheduled' && s.to === 'me').map((s) => ({ ...s, fromName: nameOf(s.from) })),
      disputes: p.disputes.slice(-20).reverse(),
      receipts: p.receipts.slice(-60).reverse(),
      owed: Object.entries(p.owed).filter(([, v]) => v > 0).map(([id, amount]) => ({ id, amount, name: nameOf(id) })),
      clipboard: p.clipboard || null
    };
  };
  const copy = (text) => { P().clipboard = { text: String(text || '').slice(0, 600), at: now() }; return P().clipboard; };

  return {
    P, keyOf, addKey, removeKey, nameOf, myCode, review, pay, schedule, cancelScheduled, request, answerRequest, answerAsk, dispute, verify, receiptById,
    setPin, setNightLimit, nightLimit, night, frozen, daily, tick, history, state, copy, reactTo, owed, extAccount, newAsk, uncover, inbound, fakeMistake, impostor, charAsks,
    signsIn
  };
}

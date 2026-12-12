// Services the user sells in Chirp: the user posts offers (design, code, music, video, tutoring, consulting,
// art), characters with budgets and needs ask for them, haggle, pay into escrow, judge the delivered work
// (real files made in the app), leave reviews, ask for refunds, come back as repeat clients or trash the
// user publicly. Fictional money only.
import { round2, newId, clamp, DAY } from './util.js';
import { err } from './bank.js';

export const KINDS = ['design', 'code', 'music', 'video', 'tutoring', 'consulting', 'art', 'writing'];
/** File types that fit each kind of service. */
const FITS = {
  design: /image|svg|pdf/, art: /image|svg/, code: /zip|javascript|json|text|html|x-/, music: /audio/, video: /video/,
  tutoring: /pdf|text|presentation|document/, consulting: /pdf|sheet|document|presentation|text/, writing: /pdf|document|text|markdown/
};

export function createServices(E) {
  const { S, L, now, rng } = E;
  const deal = (id) => {
    const d = S.services.deals.find((x) => x.id === id);
    if (!d) throw err('not_found');
    return d;
  };

  /** Posts a new offer. */
  const offer = ({ title, kind, price, description = '', days = 5 }) => {
    title = String(title || '').trim().slice(0, 80);
    if (!title) throw err('bad_title');
    if (!KINDS.includes(kind)) kind = 'consulting';
    price = round2(Number(price) || 0);
    if (!(price >= 10)) throw err('bad_amount');
    const o = { id: newId('s'), at: now(), title, kind, price, description: String(description).slice(0, 600), days: clamp(Math.round(days) || 5, 1, 60), open: true, rating: null, reviews: 0 };
    S.services.offers.push(o);
    E.userPost?.('offer', { title, price, kind });
    return o;
  };
  const closeOffer = (id) => { const o = S.services.offers.find((x) => x.id === id); if (!o) throw err('not_found'); o.open = false; return o; };

  /** Daily: characters who want an open offer ask for it (or come back as repeat clients). */
  const daily = (characters) => {
    for (const o of S.services.offers.filter((x) => x.open)) {
      if (!rng.chance(0.18)) continue;
      const busy = new Set(S.services.deals.filter((d) => d.offerId === o.id && !['done', 'refunded', 'declined', 'cancelled'].includes(d.status)).map((d) => d.client));
      const pool = characters.filter((c) => !busy.has(c.id));
      if (!pool.length) continue;
      const repeat = pool.filter((c) => S.services.deals.some((d) => d.client === c.id && d.status === 'done' && d.score >= 0.6));
      const c = repeat.length && rng.chance(0.5) ? rng.pick(repeat) : rng.pick(pool);
      const w = L.wallet(c.id);
      const like = E.affection?.(c.id) ?? 50;
      const budget = round2(Math.max(0, Math.min(w.balance * 0.4, o.price * (0.6 + rng() * 0.6 + (like - 50) / 250))));
      if (budget < o.price * 0.45) continue;
      const counter = budget < o.price ? round2(Math.floor(budget / 5) * 5) : null;
      const d = { id: newId('d'), offerId: o.id, title: o.title, kind: o.kind, client: c.id, at: now(), price: o.price, counter, status: counter ? 'haggle' : 'requested', deadline: null, messages: [], repeat: repeat.includes(c) };
      S.services.deals.push(d);
      if (S.services.deals.length > 300) S.services.deals.splice(0, S.services.deals.length - 300);
      L.notify('me', counter ? 'favo.n.haggle' : 'favo.n.hire', { who: c.id, title: o.title, price: counter || o.price }, { deal: d.id });
      E.dm?.(c, counter ? 'haggle' : 'hire', { title: o.title, price: counter || o.price, original: o.price });
    }
    // Deals past the deadline: the client gets annoyed.
    for (const d of S.services.deals.filter((x) => x.status === 'accepted' && x.deadline && now() > x.deadline && !x.lateNoted)) {
      d.lateNoted = true;
      E.bumpAffection?.(d.client, -6, 'late_delivery');
      E.dm?.({ id: d.client }, 'late', { title: d.title });
    }
  };

  /** The user answers a request: accept (at the asked or the counter price), counter, or decline. */
  const respond = (id, { action, price }) => {
    const d = deal(id);
    if (!['requested', 'haggle'].includes(d.status)) throw err('bad_state');
    if (action === 'decline') { d.status = 'declined'; E.bumpAffection?.(d.client, -2, 'declined'); return d; }
    if (action === 'counter') {
      const p = round2(Number(price) || 0);
      const w = L.wallet(d.client);
      const max = round2(Math.min(w.balance * 0.5, (d.counter || d.price) * (1.05 + rng() * 0.25)));
      if (p <= max) { d.counter = p; d.agreed = true; } else { d.counter = round2(Math.floor((max + (d.counter || 0)) / 10) * 5); }
      d.messages.push({ at: now(), from: 'me', price: p }, { at: now(), from: d.client, price: d.counter, agreed: !!d.agreed });
      E.dm?.({ id: d.client }, d.agreed ? 'agree' : 'haggle', { title: d.title, price: d.counter });
      if (!d.agreed) return d;
    }
    const agreed = d.counter || d.price;
    const w = L.wallet(d.client);
    if (w.balance < agreed) { d.status = 'cancelled'; d.reason = 'client_broke'; return d; }
    L.move(d.client, -agreed, 'service_escrow', { deal: d.id });
    d.escrow = agreed; d.status = 'accepted'; d.acceptedAt = now();
    const o = S.services.offers.find((x) => x.id === d.offerId);
    d.deadline = now() + (o?.days || 5) * DAY;
    return d;
  };

  /** How a character judges the work: a 0..1 score from the file, its type, timing, mood and luck. */
  const judge = (d, file) => {
    let s = 0.45;
    if (file?.id || file?.url) s += 0.15;
    if (file?.mime && FITS[d.kind]?.test(file.mime)) s += 0.15;
    if (file?.bytes > 20000) s += 0.05;
    if (d.deadline && now() > d.deadline) s -= 0.2;
    const like = E.affection?.(d.client) ?? 50;
    s += (like - 50) / 300 + (rng() - 0.5) * 0.4;
    return clamp(Math.round(s * 100) / 100, 0, 1);
  };

  /** The user delivers (a file made in the app, or a note); the client judges and pays or asks for a refund. */
  const deliver = (id, { file = null, note = '' } = {}) => {
    const d = deal(id);
    if (d.status !== 'accepted') throw err('bad_state');
    d.file = file ? { id: file.id, name: String(file.name || '').slice(0, 120), mime: file.mime, url: file.url, bytes: file.bytes } : null;
    d.note = String(note).slice(0, 400);
    d.deliveredAt = now();
    d.score = judge(d, d.file);
    const stars = d.score >= 0.8 ? 5 : d.score >= 0.6 ? 4 : d.score >= 0.45 ? 3 : d.score >= 0.3 ? 2 : 1;
    d.stars = stars;
    if (stars >= 3) {
      pay(d);
      E.bumpAffection?.(d.client, stars >= 4 ? 6 : 1, 'good_work');
      if (stars >= 4 && rng.chance(0.6)) E.characterMoment?.({ id: d.client }, 'review_good', { title: d.title, stars });
    } else {
      d.status = 'refund_asked';
      L.notify('me', 'favo.n.refundAsked', { who: d.client, title: d.title }, { deal: d.id });
    }
    E.dm?.({ id: d.client }, stars >= 3 ? 'happy' : 'unhappy', { title: d.title, stars });
    review(d);
    return d;
  };
  const pay = (d) => {
    L.move('me', d.escrow, 'service', { deal: d.id, who: d.client });
    d.status = 'done'; d.paidAt = now();
    E.achieve?.('first_client');
  };
  const review = (d) => {
    const o = S.services.offers.find((x) => x.id === d.offerId);
    if (!o) return;
    o.rating = round2(((o.rating || 0) * o.reviews + d.stars) / (o.reviews + 1));
    o.reviews += 1;
  };

  /** Refund decision: refund (client calms down) or refuse (the client trashes the user publicly). */
  const refund = (id, accept) => {
    const d = deal(id);
    if (d.status !== 'refund_asked') throw err('bad_state');
    if (accept) {
      L.move(d.client, d.escrow, 'refund', { deal: d.id });
      d.status = 'refunded';
      E.bumpAffection?.(d.client, 2, 'refunded');
    } else {
      pay(d);
      d.trashed = true;
      E.bumpAffection?.(d.client, -15, 'refund_refused');
      E.characterMoment?.({ id: d.client }, 'trash', { title: d.title });
    }
    return d;
  };

  const list = () => ({ offers: S.services.offers.slice().reverse(), deals: S.services.deals.slice().reverse().slice(0, 80), kinds: KINDS });
  return { offer, closeOffer, daily, respond, deliver, refund, judge, list };
}

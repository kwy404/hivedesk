// The Chirp marketplace (simulation, fictional money and fictional brands only): houses, apartments, land, cars,
// motorcycles, electronics and art listed by characters and the user, with original generated photos (queued
// on the image engine), haggling in DMs, scams by shady sellers, inspections, Favo financing, property tax,
// insurance, maintenance, depreciation or appreciation and renting out.
import { round2, newId, clamp } from './util.js';
import { err } from './bank.js';

/** Fictional models and places (no real brand names). */
export const KINDS = {
  house: { base: 680000, spread: 0.5, monthly: 0.004, tax: 0.01 / 12, insure: 0.003 / 12, maint: 0.0008, financing: 'property', rentYield: 0.0045, names: ['Casa 3 quartos, Vila Aurora', 'Sobrado com quintal, Jardim Seriema', 'Casa terrea, Parque das Acacias', 'Casa com piscina, Alto do Ipe'] },
  apartment: { base: 430000, spread: 0.5, monthly: 0.003, tax: 0.01 / 12, insure: 0.003 / 12, maint: 0.0006, financing: 'property', rentYield: 0.005, names: ['Apartamento 2 quartos, Centro Novo', 'Studio perto do metro, Bela Rocha', 'Cobertura duplex, Mirante Azul', 'Apartamento 3 quartos, Porto Claro'] },
  land: { base: 190000, spread: 0.6, monthly: 0.005, tax: 0.008 / 12, insure: 0, maint: 0, financing: 'property', rentYield: 0, names: ['Terreno 300 m2, Recanto Verde', 'Lote de esquina, Vale do Sol', 'Chacara 2.000 m2, Serra Mansa'] },
  car: { base: 98000, spread: 0.6, monthly: -0.011, tax: 0.04 / 12, insure: 0.045 / 12, maint: 0.003, financing: 'vehicle', rentYield: 0, names: ['Veltra Sedan 2.0 2024', 'Kaori Hatch 1.0 2022', 'Montera SUV turbo 2025', 'Ferrin Picape diesel 2021', 'Auren Eletrico 2026'] },
  motorcycle: { base: 24000, spread: 0.6, monthly: -0.013, tax: 0.02 / 12, insure: 0.06 / 12, maint: 0.004, financing: 'vehicle', rentYield: 0, names: ['Rasko 300 2023', 'Vorta 160 2024', 'Trilha X 450 2022'] },
  electronics: { base: 5200, spread: 0.8, monthly: -0.03, tax: 0, insure: 0, maint: 0, financing: null, rentYield: 0, names: ['Lumio Phone 14 Pro', 'Nordwave notebook 16', 'Kestra console de video game', 'Orbit TV 65 polegadas', 'Sonal fone sem fio'] },
  art: { base: 9000, spread: 1.4, monthly: 0.002, tax: 0, insure: 0.002 / 12, maint: 0, financing: null, rentYield: 0, names: ['Oleo sobre tela, serie Mares', 'Escultura em bronze, Vento', 'Gravura numerada, Cidade Lenta', 'Fotografia de autor, Neblina'] }
};
export const KIND_LIST = Object.keys(KINDS);

export function createMarket(E) {
  const { S, L, now, rng } = E;
  const listing = (id) => {
    const l = S.market.listings.find((x) => x.id === id);
    if (!l) throw err('not_found');
    return l;
  };

  /** A new listing from a seller (a character id, 'agency' or 'me'). */
  const list = ({ kind, name, price, seller, value, asset = null, description = '' }) => {
    const k = KINDS[kind];
    if (!k) throw err('bad_kind');
    const shady = seller !== 'me' && seller !== 'agency' && (E.isShady?.(seller) || rng.chance(0.1));
    const v = round2(value ?? k.base * S.cpi.index * (1 - k.spread / 2 + rng() * k.spread));
    const l = {
      id: newId('m'), at: now(), kind, name: name || rng.pick(k.names), seller, value: v,
      price: round2(price ?? v * (shady ? 0.72 + rng() * 0.1 : 0.95 + rng() * 0.2)),
      floor: 0, open: true, photo: { status: 'queued' }, asset, description: String(description).slice(0, 600),
      // Hidden truth: a scam never delivers, a lemon is worth much less than it looks.
      hidden: shady ? (rng.chance(0.5) ? 'scam' : 'lemon') : rng.chance(0.08) ? 'defect' : null,
      inspected: null, offers: []
    };
    l.floor = round2(l.price * (shady ? 0.85 : 0.88 + rng() * 0.08));
    S.market.listings.push(l);
    if (S.market.listings.length > 160) S.market.listings.splice(0, S.market.listings.length - 160);
    E.queuePhoto?.(l);
    return l;
  };

  /** Fills the market at the start and with a few new listings each week. */
  const restock = (characters, n = 3) => {
    for (let i = 0; i < n; i++) {
      const kind = rng.pick(KIND_LIST);
      const seller = characters.length && rng.chance(0.7) ? rng.pick(characters).id : 'agency';
      list({ kind, seller });
    }
  };

  /** A haggling offer by the user; the seller accepts, counters or refuses (and answers in a DM). */
  const offer = (id, price) => {
    const l = listing(id);
    if (!l.open || l.seller === 'me') throw err('bad_state');
    price = round2(Number(price) || 0);
    if (!(price > 0)) throw err('bad_amount');
    let answer;
    if (price >= l.floor) { answer = { status: 'accepted', price }; l.agreed = price; } else if (price >= l.floor * 0.85) {
      const counter = round2((price + l.price) / 2 >= l.floor ? Math.max(l.floor, (price + l.price) / 2) : l.floor);
      answer = { status: 'counter', price: counter }; l.agreed = counter;
    } else answer = { status: 'refused', price: l.price };
    l.offers.push({ at: now(), price, answer });
    if (l.seller !== 'agency') E.dm?.({ id: l.seller }, `market_${answer.status}`, { item: l.name, price: answer.price });
    return { listing: l, answer };
  };

  /** Paid inspection: reveals scams, lemons and defects before buying. */
  const inspect = (id) => {
    const l = listing(id);
    const fee = round2(Math.max(150, l.price * 0.004));
    const me = L.wallet('me');
    if (me.balance < fee) throw err('no_funds');
    L.move('me', -fee, 'fee', { kind: 'inspection', listing: id });
    l.inspected = { at: now(), fee, found: l.hidden || 'ok' };
    if (l.hidden === 'scam') E.achieve?.('scam_dodged');
    return l;
  };

  /** Buys with cash or with Favo financing (down payment at least 20%). */
  const buy = (id, { financing = false, down = 0, months = 0, livesIn = false } = {}) => {
    const l = listing(id);
    if (!l.open || l.seller === 'me') throw err('bad_state');
    const price = l.agreed || l.price;
    const k = KINDS[l.kind];
    const me = L.wallet('me');
    let loan = null;
    if (financing) {
      if (!k.financing) throw err('no_financing');
      down = round2(Math.max(Number(down) || 0, price * 0.2));
      if (me.balance < down) throw err('no_funds');
      const limit = E.bank.targetLimit(me) * (k.financing === 'property' ? 60 : 14);
      if (price - down > limit) throw err('financing_denied');
      L.move('me', -down, 'asset_buy', { listing: id, down: true });
      loan = E.bank.borrow('me', price - down, months || (k.financing === 'property' ? 240 : 48), { kind: k.financing, purpose: l.name, credit: false });
    } else {
      if (me.balance < price) throw err('no_funds');
      L.move('me', -price, 'asset_buy', { listing: id });
    }
    if (l.seller !== 'agency') L.move(l.seller, price, 'asset_sale', { listing: id });
    l.open = false; l.soldTo = 'me'; l.soldAt = now();
    if (l.hidden === 'scam') {
      // The seller disappears with the money; the feed hears about it.
      L.notify('me', 'favo.n.scammed', { item: l.name, amount: price });
      E.characterMoment?.({ id: l.seller }, 'scam', { item: l.name });
      E.achieve?.('scammed');
      return { listing: l, scammed: true, loan };
    }
    const value = l.hidden === 'lemon' ? round2(l.value * 0.45) : l.hidden === 'defect' ? round2(l.value * 0.85) : l.value;
    const a = { id: newId('a'), kind: l.kind, name: l.name, photo: l.photo, boughtAt: now(), price, value, insured: false, rent: null, livesIn: !!livesIn && (l.kind === 'house' || l.kind === 'apartment'), loanId: loan?.id || null, problem: l.hidden };
    me.assets.push(a);
    if (a.kind === 'house' || a.kind === 'apartment') E.achieve?.('first_home');
    if (a.kind === 'car') E.achieve?.('first_car');
    return { listing: l, asset: a, loan };
  };

  const assetOf = (id) => {
    const a = L.wallet('me').assets.find((x) => x.id === id);
    if (!a) throw err('not_found');
    return a;
  };
  const setInsured = (id, on) => { const a = assetOf(id); a.insured = !!on; return a; };
  const setLivesIn = (id, on) => { const a = assetOf(id); a.livesIn = !!on && (a.kind === 'house' || a.kind === 'apartment'); if (a.livesIn) a.rent = null; return a; };
  /** Puts a property up for rent at a monthly price; tenants appear with a chance that falls with the price. */
  const rentOut = (id, amount) => {
    const a = assetOf(id);
    if (!KINDS[a.kind].rentYield) throw err('bad_kind');
    amount = round2(Number(amount) || 0);
    a.rent = amount > 0 ? { amount, tenant: null, since: now() } : null;
    if (a.rent) a.livesIn = false;
    return a;
  };
  /** The user sells an asset on the marketplace. */
  const sell = (id, price) => {
    const a = assetOf(id);
    if (L.wallet('me').assets.length === 0) throw err('not_found');
    if (S.market.listings.some((l) => l.open && l.asset === a.id)) throw err('bad_state');
    return list({ kind: a.kind, name: a.name, price: round2(Number(price) || a.value), seller: 'me', value: a.value, asset: a.id });
  };

  /** Month: values move, taxes, insurance, maintenance, rent, and characters buying the user's listings. */
  const month = () => {
    const me = L.wallet('me');
    for (const a of me.assets) {
      const k = KINDS[a.kind];
      a.value = round2(Math.max(a.kind === 'electronics' ? 50 : 0, a.value * (1 + k.monthly + (rng() - 0.5) * (a.kind === 'art' ? 0.08 : 0.01))));
      const tax = round2(a.value * k.tax);
      if (tax > 0) E.life.payBill({ id: `tax:${a.kind}`, amount: tax }, 'tax');
      if (a.insured && k.insure) E.life.payBill({ id: `insurance:${a.kind}`, amount: round2(a.value * k.insure) }, 'insurance');
      if (k.maint && rng.chance(0.35)) {
        const m = round2(a.value * k.maint * (0.5 + rng() * 2) * (a.problem === 'lemon' ? 3 : 1));
        E.life.payBill({ id: `maint:${a.kind}`, amount: m }, 'maintenance');
      }
      if (a.rent) {
        const fair = a.value * k.rentYield;
        if (!a.rent.tenant && rng.chance(clamp(0.7 - (a.rent.amount / Math.max(1, fair) - 1) * 1.2, 0.05, 0.9))) a.rent.tenant = E.randomCharacterId?.() || 'tenant';
        else if (a.rent.tenant && rng.chance(0.05)) a.rent.tenant = null;
        if (a.rent.tenant) L.move('me', a.rent.amount, 'rent_income', { asset: a.id, tenant: a.rent.tenant });
      }
    }
    for (const l of S.market.listings.filter((x) => x.open && x.seller === 'me')) {
      const chance = clamp(0.55 - (l.price / Math.max(1, l.value) - 1) * 2, 0.03, 0.8);
      if (!rng.chance(chance)) continue;
      const buyer = E.randomCharacterId?.();
      if (!buyer) continue;
      L.move('me', l.price, 'asset_sale', { listing: l.id, buyer });
      if (L.wallet(buyer).balance >= l.price) L.move(buyer, -l.price, 'asset_buy', { listing: l.id });
      l.open = false; l.soldTo = buyer; l.soldAt = now();
      const i = me.assets.findIndex((x) => x.id === l.asset);
      if (i >= 0) me.assets.splice(i, 1);
      L.notify('me', 'favo.n.sold', { item: l.name, amount: l.price, who: buyer });
    }
  };

  const view = () => ({ listings: S.market.listings.filter((l) => l.open).slice().reverse().map(publicListing), mine: L.wallet('me').assets, kinds: KIND_LIST });
  return { list, restock, offer, inspect, buy, setInsured, setLivesIn, rentOut, sell, month, view, listing };
}

/** A listing without the hidden truth (unless inspected). */
export function publicListing(l) {
  const { hidden, floor, ...rest } = l;
  return rest;
}

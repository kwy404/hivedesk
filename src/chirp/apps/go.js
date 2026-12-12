// Rumo (rides) and Panela (food and grocery delivery): two original in-world apps of Chirp, paid in fictional F$
// through the Favo bank. Restaurants of characters with menus (food photos from the image engine when it is
// installed, placeholders otherwise), prices, ratings, delivery time, promo codes, a delivery fee, surge at rush
// hour and in the in-world rain, order tracking on a stylized city map, couriers who DM "to chegando", wrong
// orders, cold food, cancellations, refunds, tips and reviews. Drivers and couriers are characters with vehicles
// from the marketplace catalog who complain about fees and fuel and go on strike. The user can work as a driver
// or courier (accept or refuse, earnings minus fees and fuel, ratings, deactivation) or open a restaurant or a
// dark kitchen that receives orders. Places, brands and plates are fictional.
import { ME, DAY, HOUR, round2, clamp, fail, newId, pick, hash, makeRng, weatherAt, rushAt } from './util.js';
import { KINDS } from '../econ/market.js';

export const PLACES = [
  { id: 'centro', name: 'Centro Novo', x: 50, y: 50 }, { id: 'aurora', name: 'Vila Aurora', x: 22, y: 30 }, { id: 'seriema', name: 'Jardim Seriema', x: 78, y: 26 },
  { id: 'rocha', name: 'Bela Rocha', x: 30, y: 74 }, { id: 'mirante', name: 'Mirante Azul', x: 82, y: 70 }, { id: 'porto', name: 'Porto Claro', x: 60, y: 88 },
  { id: 'acacias', name: 'Parque das Acacias', x: 12, y: 56 }, { id: 'ipe', name: 'Alto do Ipe', x: 46, y: 14 }, { id: 'sol', name: 'Vale do Sol', x: 90, y: 46 }
];
export const FEES = { platform: 0.25, restaurant: 0.23, base: 4.99, perKm: 0.9, ride: { base: 5, perKm: 2.1, perMin: 0.35 }, fuelPerKm: { car: 0.62, motorcycle: 0.24, bike: 0 } };
export const CODES = { PANELA10: { pct: 10, app: 'food' }, FOMEZERO: { pct: 25, app: 'food', min: 40 }, RUMO15: { pct: 15, app: 'ride' } };
const CUISINES = ['burger', 'pizza', 'japanese', 'brazilian', 'vegan', 'bakery', 'grocery', 'acai'];
const MENU = {
  burger: [['Smash duplo', 32], ['Batata rustica', 16], ['Burger de cogumelo', 34], ['Milkshake de baunilha', 19]],
  pizza: [['Margherita', 49], ['Calabresa com cebola', 52], ['Quatro queijos', 58], ['Brotinho de chocolate', 29]],
  japanese: [['Combo 20 pecas', 69], ['Temaki de salmao', 32], ['Hot roll', 28], ['Yakisoba', 41]],
  brazilian: [['PF de frango grelhado', 27], ['Feijoada individual', 39], ['Moqueca de peixe', 58], ['Pudim', 14]],
  vegan: [['Bowl de grao de bico', 36], ['Wrap de falafel', 31], ['Brownie sem lactose', 15]],
  bakery: [['Pao de queijo (6)', 14], ['Croissant', 12], ['Bolo de cenoura', 18], ['Cafe com leite', 9]],
  grocery: [['Cesta da semana', 119], ['Frutas da estacao', 34], ['Leite (6 un)', 33], ['Ovos (30)', 26]],
  acai: [['Acai 500 ml', 24], ['Acai 700 ml com frutas', 31], ['Creme de cupuacu', 22]]
};
const NAMES = { burger: ['Brasa do Bairro', 'Duplo Smash'], pizza: ['Forno de Pedra', 'Pizzaria Nonna Lu'], japanese: ['Sakura Leve', 'Hashi Porto'], brazilian: ['Panela de Barro', 'Cozinha da Dona'], vegan: ['Raiz Verde'], bakery: ['Padaria Trigo Bom'], grocery: ['Mercadinho Seriema'], acai: ['Acai do Porto'] };
const LINES = {
  pt: { coming: 'to chegando!', near: 'to na portaria, pode descer?', late: 'foi mal a demora, transito ta osso', complainFee: ['a taxa do app subiu de novo e o repasse caiu. assim nao da', 'gasolina a F$ 6,90 e o Rumo pagando F$ 1,80 o km. conta nao fecha'], strike: 'amanha ninguem roda: paralisacao dos entregadores e motoristas. #ParalisacaoRumo', strikeEnd: 'paralisacao acabou, voltamos a rodar. a luta continua', thanksTip: 'valeu pela gorjeta!', review: ['chegou quentinho, nota 5', 'veio errado de novo, decepcao', 'motorista gente boa, carro limpo'] },
  en: { coming: 'almost there!', near: 'at the lobby, can you come down?', late: 'sorry for the delay, traffic is brutal', complainFee: ['the app fee went up again and our cut went down. not ok', 'fuel at F$ 6.90 and Rumo paying F$ 1.80 a km. the math does not work'], strike: 'tomorrow nobody drives: couriers and drivers strike. #RumoStrike', strikeEnd: 'strike is over, back on the road. the fight goes on', thanksTip: 'thanks for the tip!', review: ['arrived hot, 5 stars', 'wrong order again, disappointed', 'nice driver, clean car'] }
};

export const placeOf = (id) => PLACES.find((p) => p.id === id) || PLACES[0];
export const km = (a, b) => round2(Math.hypot(a.x - b.x, a.y - b.y) * 0.12 + 0.6);

/** The surge multiplier at a sim time: rush hour, rain and a strike stack. */
export function surgeAt(at, { strike = false } = {}) {
  const wx = weatherAt(at);
  let m = 1;
  if (rushAt(at)) m += 0.3;
  if (wx.raining) m += 0.5;
  if (strike) m += 0.5;
  return { mult: round2(m), rush: rushAt(at), rain: wx.raining, strike, weather: wx };
}
/** Prices of a food order. */
export function foodQuote({ items, distance, at, code = null, tip = 0, strike = false }) {
  const subtotal = round2(items.reduce((s, x) => s + x.price * (x.qty || 1), 0));
  const s = surgeAt(at, { strike });
  const fee = round2((FEES.base + FEES.perKm * distance) * s.mult);
  const c = code ? CODES[String(code).toUpperCase()] : null;
  const discount = c && c.app === 'food' && subtotal >= (c.min || 0) ? round2(subtotal * c.pct / 100) : 0;
  return { subtotal, fee, surge: s, discount, tip: round2(Math.max(0, tip)), total: round2(subtotal + fee - discount + Math.max(0, tip)), code: c ? String(code).toUpperCase() : null, codeOk: !!c && discount > 0 };
}
/** Price of a ride. */
export function rideQuote({ from, to, at, code = null, strike = false, kind = 'car' }) {
  const d = km(placeOf(from), placeOf(to));
  const mins = Math.round(d * 2.6 + 3);
  const s = surgeAt(at, { strike });
  const base = (FEES.ride.base + FEES.ride.perKm * d + FEES.ride.perMin * mins) * (kind === 'motorcycle' ? 0.7 : 1);
  const c = code ? CODES[String(code).toUpperCase()] : null;
  const price = round2(base * s.mult);
  const discount = c && c.app === 'ride' ? round2(price * c.pct / 100) : 0;
  return { km: d, mins, surge: s, price, discount, total: round2(price - discount), kind };
}
/** What a driver keeps from a trip: pay minus the platform fee and the fuel. */
export function driverNet(pay, distance, vehicle = 'car') {
  const fee = round2(pay * FEES.platform);
  const fuel = round2(distance * (FEES.fuelPerKm[vehicle] ?? 0.5));
  return { pay: round2(pay), fee, fuel, net: round2(pay - fee - fuel) };
}
/** Order status from the time that passed (minutes since it was placed). */
export function phaseOf(o, at) {
  if (['cancelled', 'refunded', 'delivered', 'done'].includes(o.status)) return o.status;
  const m = (at - o.placedAt) / 60e3;
  if (o.kind === 'ride') return m < o.pickupMin ? 'coming' : m < o.pickupMin + o.mins ? 'onroute' : 'done';
  if (o.waitKitchen && !o.kitchenReady) return m < 1 ? 'placed' : 'preparing';
  const prep = o.kitchenReady ? (o.readyAt - o.placedAt) / 60e3 : o.prepMin;
  return m < 1 ? 'placed' : m < prep ? 'preparing' : m < prep + 4 ? 'pickup' : m < prep + 4 + o.rideMin ? 'onroute' : 'delivered';
}

export function createGo(ctx) {
  const { S, now, rnd } = ctx;
  const G = (S.go ||= { restaurants: [], couriers: [], orders: [], me: { home: 'centro', driver: null, kitchen: null }, strike: null, offers: [], last: 0, seeded: false });
  const L = () => (ctx.pt() ? LINES.pt : LINES.en);
  const VEH = { car: KINDS?.car?.names || ['Veltra Sedan'], motorcycle: KINDS?.motorcycle?.names || ['Rasko 300'], bike: ['Bicicleta urbana'] };
  const plate = (seed) => { const r = makeRng(seed); const A = 'ABCDEFGHJKLMNPRSTUVWXYZ'; return `${A[Math.floor(r() * 23)]}${A[Math.floor(r() * 23)]}${A[Math.floor(r() * 23)]}${Math.floor(r() * 10)}${A[Math.floor(r() * 23)]}${Math.floor(r() * 90 + 10)}`; };

  function seed() {
    if (G.seeded && G.restaurants.length) return;
    const cast = ctx.cast();
    if (!cast.length) return;
    const sorted = cast.slice().sort((a, b) => hash(`go${a.id}`) - hash(`go${b.id}`));
    CUISINES.forEach((cu, i) => {
      const owner = sorted[i % sorted.length];
      const r = makeRng(hash(`rest${cu}`));
      G.restaurants.push({ id: `r_${cu}`, ownerId: owner.id, name: (NAMES[cu] || ['Cozinha'])[0], cuisine: cu, place: PLACES[1 + (i % (PLACES.length - 1))].id, rating: round2(3.9 + r() * 1.05), ratings: 40 + Math.floor(r() * 900), prepMin: 12 + Math.floor(r() * 20), dark: false, open: true,
        menu: (MENU[cu] || []).map(([name, price], k) => ({ id: `${cu}_${k}`, name, price, imageId: null, seed: hash(`${cu}${k}`) % 997 })) });
    });
    sorted.slice(-6).forEach((c, i) => {
      const kind = i % 3 === 0 ? 'car' : i % 3 === 1 ? 'motorcycle' : 'bike';
      G.couriers.push({ id: c.id, vehicle: { kind, name: kind === 'bike' ? VEH.bike[0] : pick(VEH[kind], makeRng(hash(c.id))), plate: kind === 'bike' ? '' : plate(hash(c.id)) }, rating: round2(4.5 + makeRng(hash(`rt${c.id}`))() * 0.49), trips: 200 + (hash(c.id) % 3000), striking: false });
    });
    G.seeded = true;
    ctx.save();
  }
  const rest = (id) => { const r = G.restaurants.find((x) => x.id === id); if (!r) throw fail('not_found', 'No such restaurant.'); return r; };
  const order = (id) => { const o = G.orders.find((x) => x.id === id); if (!o) throw fail('not_found', 'No such order.'); return o; };
  const nameOf = (id) => (id === ME ? ctx.chirp.me?.()?.name || 'me' : ctx.sheet(id)?.name || id);
  const freeCourier = (kind = null) => {
    const busy = new Set(G.orders.filter((o) => !['delivered', 'done', 'cancelled', 'refunded'].includes(phaseOf(o, now()))).map((o) => o.courierId));
    const pool = G.couriers.filter((c) => !c.striking && !busy.has(c.id) && (!kind || (kind === 'ride' ? c.vehicle.kind !== 'bike' : true)));
    return pool.length ? pick(pool, rnd) : null;
  };
  const strikeOn = () => !!(G.strike && G.strike.until > now());

  const restView = (r) => ({ ...r, ownerName: nameOf(r.ownerId), mine: r.ownerId === ME, eta: r.prepMin + Math.round(km(placeOf(r.place), placeOf(G.me.home)) * 3 + 6), fee: foodQuote({ items: [], distance: km(placeOf(r.place), placeOf(G.me.home)), at: now(), strike: strikeOn() }).fee });
  const orderView = (o) => {
    const at = now();
    const phase = phaseOf(o, at);
    const c = G.couriers.find((x) => x.id === o.courierId);
    const total = o.kind === 'ride' ? o.pickupMin + o.mins : (o.kitchenReady ? (o.readyAt - o.placedAt) / 60e3 : o.prepMin) + 4 + o.rideMin;
    const progress = clamp((at - o.placedAt) / 60e3 / Math.max(1, total), 0, 1);
    return { ...o, phase, progress, courier: c ? { id: c.id, name: nameOf(c.id), vehicle: c.vehicle, rating: c.rating, avatarImageId: ctx.sheet(c.id)?.avatarImageId || null } : null, etaAt: o.placedAt + total * 60e3, restaurantName: o.restaurantId ? G.restaurants.find((r) => r.id === o.restaurantId)?.name : null };
  };

  function state() {
    seed();
    const at = now();
    const s = surgeAt(at, { strike: strikeOn() });
    return { balance: ctx.balance(ME), surge: s, places: PLACES, home: G.me.home, strike: strikeOn() ? G.strike : null,
      restaurants: G.restaurants.filter((r) => r.open && r.ownerId !== ME).map(restView), couriers: G.couriers.map((c) => ({ id: c.id, name: nameOf(c.id), vehicle: c.vehicle, rating: c.rating, striking: c.striking })),
      orders: G.orders.filter((o) => o.userId === ME).slice(-20).reverse().map(orderView),
      driver: G.me.driver ? { ...G.me.driver, offers: G.offers.filter((x) => x.expiresAt > at && !x.taken) } : null,
      kitchen: G.me.kitchen ? { ...restView(rest(G.me.kitchen)), incoming: G.orders.filter((o) => o.restaurantId === G.me.kitchen).slice(-20).reverse().map(orderView) } : null,
      codes: Object.entries(CODES).map(([code, c]) => ({ code, ...c })) };
  }
  function menu({ id }) {
    seed();
    const r = rest(id);
    // food photos for the first dishes, a few at a time when the picture engine is there
    for (const m of r.menu.slice(0, 3)) if (!m.imageId && !m.pending) m.pending = ctx.picture(`appetizing food photo of ${m.name}, ${r.cuisine} cuisine, plated, top view, natural light`, (img) => { m.imageId = img; m.pending = false; ctx.live('apps.go', { restaurant: r.id }); }, { seed: m.seed });
    return { restaurant: restView(r), reviews: (r.reviews || []).slice(-10).reverse() };
  }
  function quote({ restaurantId, items = [], code, tip = 0 }) {
    const r = rest(restaurantId);
    const list = (Array.isArray(items) ? items : []).map((x) => { const m = r.menu.find((y) => y.id === x.id); return m ? { id: m.id, name: m.name, price: m.price, qty: clamp(Math.round(Number(x.qty) || 1), 1, 20) } : null; }).filter(Boolean);
    if (!list.length) throw fail('empty', 'Pick something first.');
    return { items: list, ...foodQuote({ items: list, distance: km(placeOf(r.place), placeOf(G.me.home)), at: now(), code, tip: Number(tip) || 0, strike: strikeOn() }) };
  }
  function placeFood({ restaurantId, items, code, tip = 0 }) {
    const r = rest(restaurantId);
    if (r.ownerId === ME) throw fail('bad_request', 'That is your own kitchen.');
    const q = quote({ restaurantId, items, code, tip });
    const courier = freeCourier();
    if (!courier) throw fail('no_courier', 'No courier free right now.');
    if (ctx.balance(ME) < q.total) throw fail('no_funds');
    ctx.pay(ME, r.ownerId, q.subtotal - q.discount, 'panela_order', { app: 'panela', restaurant: r.name });
    ctx.adjust(ME, -q.fee, 'panela_fee', { app: 'panela' });
    if (q.tip > 0) ctx.pay(ME, courier.id, q.tip, 'panela_tip', { app: 'panela' });
    const d = km(placeOf(r.place), placeOf(G.me.home));
    // what can go wrong, decided now so the story is consistent: a wrong order, cold food, a late courier
    const roll = rnd();
    const problem = roll < 0.08 ? 'wrong' : roll < 0.15 ? 'cold' : roll < 0.22 ? 'late' : null;
    const o = { id: newId('od'), kind: 'food', userId: ME, restaurantId: r.id, items: q.items, subtotal: q.subtotal, fee: q.fee, discount: q.discount, tip: q.tip, total: q.total, surge: q.surge.mult, code: q.code,
      courierId: courier.id, from: r.place, to: G.me.home, distance: d, prepMin: r.prepMin, rideMin: Math.round(d * 3 + 4 + (problem === 'late' ? 15 : 0)), placedAt: now(), status: 'active', problem, chat: [], said: {}, review: null, refund: null };
    G.orders.push(o);
    if (G.orders.length > 200) G.orders.splice(0, G.orders.length - 200);
    ctx.save();
    return orderView(o);
  }
  function placeRide({ from, to, code, kind = 'car' }) {
    if (from === to) throw fail('same_place', 'Pick another destination.');
    const q = rideQuote({ from, to, at: now(), code, strike: strikeOn(), kind });
    const driver = freeCourier('ride');
    if (!driver) throw fail('no_driver', 'No driver free right now.');
    if (ctx.balance(ME) < q.total) throw fail('no_funds');
    ctx.pay(ME, driver.id, round2(q.total * (1 - FEES.platform)), 'rumo_ride', { app: 'rumo' });
    ctx.adjust(ME, -round2(q.total * FEES.platform), 'rumo_fee', { app: 'rumo' });
    const o = { id: newId('rd'), kind: 'ride', userId: ME, from, to, distance: q.km, mins: q.mins, price: q.price, discount: q.discount, total: q.total, surge: q.surge.mult, courierId: driver.id, pickupMin: 3 + Math.floor(rnd() * 6), placedAt: now(), status: 'active', chat: [], said: {}, review: null };
    G.orders.push(o);
    ctx.save();
    return orderView(o);
  }
  function cancel({ id }) {
    const o = order(id);
    const ph = phaseOf(o, now());
    if (['delivered', 'done', 'cancelled', 'refunded'].includes(ph)) throw fail('too_late', 'This one is finished.');
    // free before the kitchen starts or the driver arrives; afterwards the fee stays
    const early = ph === 'placed' || (o.kind === 'ride' && (now() - o.placedAt) / 60e3 < 2);
    const back = o.kind === 'ride' ? (early ? o.total : round2(o.total - 7)) : early ? round2(o.subtotal - o.discount + o.fee) : round2((o.subtotal - o.discount) * 0.5);
    if (back > 0) ctx.adjust(ME, back, o.kind === 'ride' ? 'rumo_refund' : 'panela_refund', { app: o.kind === 'ride' ? 'rumo' : 'panela' });
    o.status = 'cancelled'; o.refund = { amount: back, at: now() };
    ctx.save();
    return orderView(o);
  }
  /** A complaint about a delivered order: wrong items or cold food get a refund, other things a coupon. */
  function complain({ id, reason }) {
    const o = order(id);
    if (o.refund) throw fail('already', 'Already handled.');
    const fair = reason === o.problem || (reason === 'missing' && o.problem === 'wrong');
    const amount = fair ? round2(o.subtotal - o.discount) : round2((o.subtotal - o.discount) * 0.2);
    ctx.adjust(ME, amount, 'panela_refund', { app: 'panela' });
    o.status = 'refunded'; o.refund = { amount, reason, fair, at: now() };
    ctx.save();
    return orderView(o);
  }
  function rate({ id, stars, text = '', tip = 0 }) {
    const o = order(id);
    const st = clamp(Math.round(Number(stars) || 5), 1, 5);
    o.review = { stars: st, text: String(text).slice(0, 280), at: now() };
    if (Number(tip) > 0) { ctx.pay(ME, o.courierId, round2(Number(tip)), o.kind === 'ride' ? 'rumo_tip' : 'panela_tip', { app: o.kind === 'ride' ? 'rumo' : 'panela' }); o.tip = round2((o.tip || 0) + Number(tip)); o.chat.push({ from: o.courierId, text: L().thanksTip, at: now() }); }
    const c = G.couriers.find((x) => x.id === o.courierId);
    if (c) { c.rating = round2((c.rating * 50 + st) / 51); try { ctx.chirp.affection?.bump?.(c.id, ME, st >= 4 ? 1 : -2, 'rated'); } catch { /* fine */ } }
    if (o.restaurantId) { const r = G.restaurants.find((x) => x.id === o.restaurantId); if (r) { r.rating = round2((r.rating * r.ratings + st) / (r.ratings + 1)); r.ratings++; (r.reviews ||= []).push({ from: ME, stars: st, text: o.review.text, at: now() }); } }
    ctx.save();
    return orderView(o);
  }
  function chat({ id, text }) {
    const o = order(id);
    const body = String(text || '').trim().slice(0, 300);
    if (!body) throw fail('bad_request', 'Write something.');
    o.chat.push({ from: ME, text: body, at: now() });
    o.chat.push({ from: o.courierId, text: phaseOf(o, now()) === 'onroute' ? L().coming : L().late, at: now() + 30e3 });
    ctx.save();
    return orderView(o);
  }
  function setHome({ place }) { G.me.home = placeOf(place).id; ctx.save(); return state(); }

  /* ---------- the user as a driver or courier ---------- */
  function driverOn({ on = true, vehicle = 'motorcycle' }) {
    const d = (G.me.driver ||= { on: false, vehicle: 'motorcycle', rating: 5, ratings: 0, trips: 0, offered: 0, refused: 0, earnings: 0, fuel: 0, fees: 0, deactivated: false });
    if (d.deactivated) throw fail('deactivated', 'Your account was deactivated.');
    d.on = !!on;
    if (['car', 'motorcycle', 'bike'].includes(vehicle)) d.vehicle = vehicle;
    ctx.save();
    return state();
  }
  function offerFor(at) {
    const from = pick(PLACES, rnd).id;
    let to = pick(PLACES, rnd).id;
    if (to === from) to = PLACES[(PLACES.findIndex((p) => p.id === from) + 3) % PLACES.length].id;
    const food = rnd() < 0.55 || G.me.driver.vehicle === 'bike';
    const q = rideQuote({ from, to, at, strike: strikeOn(), kind: G.me.driver.vehicle });
    const pay = food ? round2((FEES.base + FEES.perKm * q.km) * q.surge.mult * 0.9 + 2) : q.price;
    const client = pick(ctx.cast(), rnd);
    return { id: newId('of'), kind: food ? 'food' : 'ride', from, to, km: q.km, mins: q.mins, pay, surge: q.surge.mult, clientId: client?.id || null, clientName: client?.name || '', expiresAt: at + 3 * 60e3, ...driverNet(pay, q.km, G.me.driver.vehicle) };
  }
  function answerOffer({ id, accept }) {
    const d = G.me.driver;
    if (!d?.on) throw fail('offline', 'Go online first.');
    const of = G.offers.find((x) => x.id === id && !x.taken);
    if (!of) throw fail('gone', 'This offer is gone.');
    of.taken = true;
    d.offered++;
    if (!accept) { d.refused++; checkDeactivation(d); ctx.save(); return state(); }
    // the trip runs on the sim clock; the money lands at the end of it
    G.orders.push({ id: newId('tr'), kind: of.kind === 'ride' ? 'ride' : 'food', userId: of.clientId, driverIsMe: true, from: of.from, to: of.to, distance: of.km, mins: of.mins, pickupMin: 4, prepMin: 4, rideMin: of.mins, placedAt: now(), status: 'active', pay: of.pay, net: of.net, fee: of.fee, fuel: of.fuel, courierId: ME, chat: [], said: {} });
    ctx.save();
    return state();
  }
  function checkDeactivation(d) {
    const acc = d.offered >= 8 ? 1 - d.refused / d.offered : 1;
    if ((d.ratings >= 8 && d.rating < 4.4) || acc < 0.25) { d.deactivated = true; d.on = false; ctx.notify('apps.n.deactivated', {}, { app: 'rumo' }); }
  }
  function finishTrip(o) {
    const d = G.me.driver;
    o.status = 'done';
    if (!d) return;
    if (o.userId && ctx.sheet(o.userId)) { try { ctx.pay(o.userId, ME, o.pay, 'rumo_earning', { app: 'rumo' }); } catch { ctx.adjust(ME, o.pay, 'rumo_earning', { app: 'rumo' }); } } else ctx.adjust(ME, o.pay, 'rumo_earning', { app: 'rumo' });
    ctx.adjust(ME, -o.fee, 'rumo_fee', { app: 'rumo' });
    if (o.fuel > 0) ctx.adjust(ME, -o.fuel, 'fuel', { app: 'rumo' });
    const stars = rnd() < 0.82 ? 5 : rnd() < 0.6 ? 4 : rnd() < 0.5 ? 3 : 1;
    d.rating = round2((d.rating * Math.max(5, d.ratings) + stars) / (Math.max(5, d.ratings) + 1));
    d.ratings++; d.trips++; d.earnings = round2(d.earnings + o.net); d.fuel = round2(d.fuel + o.fuel); d.fees = round2(d.fees + o.fee);
    o.stars = stars;
    if (stars <= 2) ctx.notify('apps.n.lowRating', { stars }, { app: 'rumo' });
    checkDeactivation(d);
  }

  /* ---------- the user's restaurant or dark kitchen ---------- */
  function openKitchen({ name, cuisine = 'brazilian', dark = true, menu: items = [] }) {
    const id = G.me.kitchen || `r_me_${Date.now().toString(36)}`;
    let r = G.restaurants.find((x) => x.id === id);
    const list = (Array.isArray(items) && items.length ? items : (MENU[cuisine] || MENU.brazilian).map(([n, p]) => ({ name: n, price: p }))).slice(0, 20)
      .map((x, k) => ({ id: `${id}_${k}`, name: String(x.name || '').slice(0, 60) || `#${k + 1}`, price: round2(clamp(Number(x.price) || 10, 1, 9999)), imageId: x.imageId || null, seed: k * 37 }));
    if (!r) { r = { id, ownerId: ME, name: '', cuisine, place: G.me.home, rating: 5, ratings: 0, prepMin: 20, dark: true, open: true, menu: [] }; G.restaurants.push(r); }
    Object.assign(r, { name: String(name || r.name || 'Minha Cozinha').slice(0, 50), cuisine: CUISINES.includes(cuisine) ? cuisine : 'brazilian', dark: !!dark, menu: list, open: true });
    G.me.kitchen = id;
    ctx.save();
    return state();
  }
  function kitchenAct({ id, action }) {
    const o = order(id);
    if (o.restaurantId !== G.me.kitchen) throw fail('forbidden', 'Not your kitchen.');
    if (action === 'reject') {
      o.status = 'cancelled'; o.refund = { amount: o.received || 0, at: now() };
      if (o.received) { try { ctx.pay(ME, o.userId, o.received, 'panela_refund', { app: 'panela' }); } catch { /* the person is short of money */ } }
      try { ctx.chirp.affection?.bump?.(o.userId, ME, -2, 'order rejected'); } catch { /* fine */ }
    }
    if (action === 'accept') o.accepted = true;
    if (action === 'ready') { o.kitchenReady = true; o.readyAt = now(); o.accepted = true; }
    ctx.save();
    return state();
  }
  function kitchenOrder(at) {
    const r = G.restaurants.find((x) => x.id === G.me.kitchen);
    if (!r?.open || !r.menu.length) return;
    const c = pick(ctx.cast(), rnd);
    const courier = freeCourier();
    if (!c || !courier) return;
    const items = [pick(r.menu, rnd)].map((m) => ({ id: m.id, name: m.name, price: m.price, qty: 1 + Math.floor(rnd() * 2) }));
    const subtotal = round2(items.reduce((s, x) => s + x.price * x.qty, 0));
    const received = round2(subtotal * (1 - FEES.restaurant));
    try { ctx.pay(c.id, ME, received, 'panela_sale', { app: 'panela', restaurant: r.name }); } catch { return; }
    const d = km(placeOf(r.place), placeOf(PLACES[Math.floor(rnd() * PLACES.length)].id));
    G.orders.push({ id: newId('od'), kind: 'food', userId: c.id, restaurantId: r.id, items, subtotal, fee: 0, discount: 0, tip: 0, total: subtotal, courierId: courier.id, from: r.place, to: pick(PLACES, rnd).id, distance: d, prepMin: r.prepMin, rideMin: Math.round(d * 3 + 4), placedAt: at, status: 'active', waitKitchen: true, received, chat: [], said: {} });
    ctx.notify('apps.n.kitchenOrder', { name: c.name, amount: subtotal }, { from: c.id, app: 'panela' });
  }

  /* ---------- the world ---------- */
  function tick(at) {
    seed();
    // orders move: couriers say they are close, trips end, problems surface, kitchens that never answer lose the order
    for (const o of G.orders) {
      if (['cancelled', 'refunded', 'done', 'delivered'].includes(o.status)) continue;
      const ph = phaseOf(o, at);
      if (o.waitKitchen && !o.kitchenReady && at - o.placedAt > 45 * 60e3) { o.status = 'cancelled'; if (G.me.kitchen) { const r = G.restaurants.find((x) => x.id === G.me.kitchen); if (r) { r.rating = round2((r.rating * Math.max(5, r.ratings) + 1) / (Math.max(5, r.ratings) + 1)); r.ratings++; } } continue; }
      if (o.userId === ME && ph === 'onroute' && !o.said.coming) { o.said.coming = true; o.chat.push({ from: o.courierId, text: o.problem === 'late' ? L().late : L().coming, at }); ctx.notify('apps.n.coming', { name: nameOf(o.courierId) }, { from: o.courierId, app: o.kind === 'ride' ? 'rumo' : 'panela', target: o.id }); }
      if (ph === 'delivered' || ph === 'done') {
        if (o.driverIsMe) finishTrip(o);
        else {
          o.status = ph;
          if (o.userId === ME && o.problem) ctx.notify(`apps.n.${o.problem}`, {}, { app: 'panela', target: o.id });
          if (o.waitKitchen && ctx.sheet(o.userId) && rnd() < 0.4) { const r = G.restaurants.find((x) => x.id === o.restaurantId); const st = rnd() < 0.75 ? 5 : rnd() < 0.5 ? 3 : 1; if (r) { r.rating = round2((r.rating * Math.max(5, r.ratings) + st) / (Math.max(5, r.ratings) + 1)); r.ratings++; (r.reviews ||= []).push({ from: o.userId, stars: st, text: pick(L().review, rnd), at }); } }
        }
      }
    }
    // offers for the user while online
    const d = G.me.driver;
    G.offers = G.offers.filter((x) => x.expiresAt > at && !x.taken);
    if (d?.on && !d.deactivated) {
      const busy = G.orders.some((o) => o.driverIsMe && o.status === 'active');
      if (!busy && G.offers.length < 2 && rnd() < 0.7) { const of = offerFor(at); G.offers.push(of); ctx.live('apps.go', { offer: of.id }); }
      for (const x of G.offers) if (x.expiresAt - at < 30e3 && !x.taken && !x.missed) { x.missed = true; d.offered++; d.refused++; }
    }
    if (G.me.kitchen && rnd() < 0.25) kitchenOrder(at);
    if (at - (G.last || 0) < 30 * 60e3) { ctx.save(); return; }
    G.last = at;
    // couriers complain about fees and fuel, and sometimes strike for a day
    const c = pick(G.couriers, rnd);
    if (c && rnd() < 0.25) ctx.post(c.id, pick(L().complainFee, rnd), { go: true });
    if (!strikeOn() && rnd() < 0.03) {
      G.strike = { from: at, until: at + DAY, leader: c?.id || null };
      for (const x of G.couriers) x.striking = rnd() < 0.7;
      if (c) ctx.post(c.id, L().strike, { go: true, strike: true });
    } else if (G.strike && G.strike.until <= at && !G.strike.over) {
      G.strike.over = true;
      for (const x of G.couriers) x.striking = false;
      if (G.strike.leader) ctx.post(G.strike.leader, L().strikeEnd, { go: true });
    }
    ctx.save();
  }

  return { state, menu, quote, placeFood, placeRide, cancel, complain, rate, chat, setHome, driverOn, answerOffer, openKitchen, kitchenAct, tick, seed, G, rideQuote: (d) => rideQuote({ ...d, at: now(), strike: strikeOn() }) };
}

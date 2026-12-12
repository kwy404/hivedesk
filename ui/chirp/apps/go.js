// Rumo (rides) and Panela (food and grocery delivery) in the Chirp window. Panela: restaurants of characters with
// menus, ratings, delivery time and fee, surge at rush hour and in the rain, promo codes, a cart, tracking on a
// stylized city map with the courier's messages, cancel, complain (wrong order, cold food), rate and tip, and the
// user's own restaurant or dark kitchen. Rumo: a ride with a quote and live tracking, the trips, and work as a
// driver or courier (offers to accept or refuse, earnings minus fees and fuel, rating, deactivation).
import { h, icon, clear } from '../../js/dom.js';
import { t, fmtTime } from '../../js/i18n.js';
import { run, cmd, frame, load, pic, btn, empty, note, pill, sec, field, input, select, sheet, row, face, money, toast, stars } from './kit.js';

const PANELA = [{ id: 'food', key: 'apps.panela.food', icon: 'search' }, { id: 'orders', key: 'apps.go.orders', icon: 'list' }, { id: 'kitchen', key: 'apps.panela.kitchen', icon: 'office' }];
const RUMO = [{ id: 'ride', key: 'apps.rumo.ride', icon: 'compass' }, { id: 'orders', key: 'apps.go.trips', icon: 'list' }, { id: 'drive', key: 'apps.rumo.drive', icon: 'hire' }];
const CUISINES = ['burger', 'pizza', 'japanese', 'brazilian', 'vegan', 'bakery', 'grocery', 'acai'];
const ACTIVE = new Set(['placed', 'preparing', 'pickup', 'onroute', 'coming']);

/** The stylized city: blocks, a river, roads between places, the route and the courier on it. */
export function cityMap(places, { from = null, to = null, progress = null, home = null } = {}) {
  const P = (id) => places.find((p) => p.id === id);
  const a = from && P(from); const b = to && P(to);
  const roads = [];
  for (let i = 0; i < places.length; i++) for (let j = i + 1; j < places.length; j++) { const p = places[i]; const q = places[j]; if (Math.hypot(p.x - q.x, p.y - q.y) < 42) roads.push(h('svg:line', { attrs: { x1: p.x, y1: p.y, x2: q.x, y2: q.y, class: 'ap-road' } })); }
  const kids = [h('svg:rect', { attrs: { x: 0, y: 0, width: 100, height: 100, class: 'ap-map-bg' } }), h('svg:path', { attrs: { d: 'M0 64 C 20 58, 36 70, 54 62 S 84 52, 100 58', class: 'ap-river' } }), ...roads];
  if (a && b) {
    kids.push(h('svg:line', { attrs: { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: 'ap-route' } }));
    if (progress != null) { const k = Math.max(0, Math.min(1, progress)); kids.push(h('svg:circle', { attrs: { cx: a.x + (b.x - a.x) * k, cy: a.y + (b.y - a.y) * k, r: 2.8, class: 'ap-mover' } })); }
  }
  for (const p of places) {
    const on = p.id === from || p.id === to || p.id === home;
    kids.push(h('svg:circle', { attrs: { cx: p.x, cy: p.y, r: on ? 2.2 : 1.4, class: on ? 'ap-pin is-on' : 'ap-pin' } }), h('svg:text', { attrs: { x: p.x, y: p.y - 3.2, class: 'ap-pin-l', 'font-size': '3.1' } }, p.name));
  }
  return h('svg', { class: 'ap-map', attrs: { viewBox: '0 0 100 100', role: 'img', 'aria-label': t('apps.go.map') } }, ...kids);
}

/** Mounts Panela (mode 'panela') or Rumo (mode 'rumo'). */
export function renderGo(host, o = {}) {
  const mode = o.mode === 'rumo' ? 'rumo' : 'panela';
  let st = null;
  let timer = null;
  const f = frame(mode, mode === 'rumo' ? RUMO : PANELA, (id) => show(id));
  clear(host).append(f.el);
  const refresh = async () => { st = await cmd('go.state', {}); f.setBalance(st.balance); return st; };
  const placeName = (id) => st?.places.find((p) => p.id === id)?.name || id;
  const surgeLine = () => {
    const s = st.surge;
    const bits = [s.rush ? 'apps.go.rush' : null, s.rain ? 'apps.go.rain' : null, s.strike ? 'apps.go.strikeOn' : null].filter(Boolean);
    return h('div', { class: ['ap-surge', s.mult > 1 ? 'is-up' : ''] }, icon(s.rain ? 'cc' : 'clock'), h('span', { tx: s.mult > 1 ? 'apps.go.surge' : 'apps.go.noSurge', txArgs: { x: s.mult } }), ...bits.map((k) => pill(k, 'ap-pill-warn')));
  };

  async function show(tab, arg) {
    clearInterval(timer); timer = null;
    const b = f.body;
    if (tab === 'food') return load(b, async () => { await refresh(); return food(); }, 4);
    if (tab === 'menu') return load(b, () => menu(arg), 4);
    if (tab === 'orders') { await load(b, async () => { await refresh(); return orders(); }, 3, 'row'); timer = setInterval(() => { if (!f.el.isConnected) { clearInterval(timer); return; } if (!document.querySelector('.ap-sheet-back')) show('orders'); }, 8000); return null; }
    if (tab === 'track') { await load(b, () => track(arg), 2); timer = setInterval(() => { if (!f.el.isConnected) { clearInterval(timer); return; } load(b, () => track(arg), 1); }, 5000); return null; }
    if (tab === 'kitchen') return load(b, async () => { await refresh(); return kitchen(); });
    if (tab === 'ride') return load(b, async () => { await refresh(); return ride(); }, 2);
    if (tab === 'drive') { await load(b, async () => { await refresh(); return drive(); }); timer = setInterval(() => { if (!f.el.isConnected) { clearInterval(timer); return; } if (!document.querySelector('.ap-sheet-back')) load(b, async () => { await refresh(); return drive(); }, 1); }, 7000); return null; }
    return null;
  }

  /* ---------- Panela ---------- */
  function food() {
    const home = select(st.places.map((p) => ({ value: p.id, text: p.name })), st.home);
    home.addEventListener('change', async () => { if (await run('go.home', { place: home.value })) show('food'); });
    return [surgeLine(), field('apps.go.deliverTo', home),
      h('div', { class: 'ap-codes' }, h('span', { class: 'ap-muted', tx: 'apps.go.codes' }), ...st.codes.filter((c) => c.app === 'food').map((c) => h('span', { class: 'ap-chip ap-mono', text: `${c.code} · ${c.pct}%` }))),
      h('div', { class: 'ap-grid' }, st.restaurants.map((r) => h('button', { type: 'button', class: 'ap-card ap-rest', on: { click: () => show('menu', r.id) } },
        pic(r.menu[0]?.imageId, r.menu[0]?.seed || 1, { cls: 'ap-cover' }),
        h('b', { text: r.name }), h('span', { class: 'ap-muted', tx: `apps.go.cuisine.${r.cuisine}` }),
        h('span', { class: 'ap-rest-f' }, stars(r.rating), h('span', { tx: 'apps.go.mins', txArgs: { n: r.eta } }), h('span', { text: money(r.fee) })))))];
  }
  async function menu(id) {
    const m = await cmd('go.menu', { id });
    const r = m.restaurant;
    const cart = new Map();
    const code = input('', { tp: 'apps.go.codePh', max: 20 });
    const tip = input('0', { type: 'number', min: 0 });
    const sum = h('div', { class: 'ap-cart' });
    const paintCart = async () => {
      const items = [...cart.entries()].map(([iid, qty]) => ({ id: iid, qty }));
      if (!items.length) { clear(sum).append(empty('apps.go.cartEmpty')); return; }
      let q;
      try { q = await cmd('go.quote', { restaurantId: r.id, items, code: code.value.trim(), tip: Number(tip.value) || 0 }); } catch { return; }
      clear(sum).append(...[
        row({ title: t('apps.go.subtotal'), value: money(q.subtotal) }),
        row({ title: t('apps.go.fee'), sub: q.surge.mult > 1 ? t('apps.go.surge', { x: q.surge.mult }) : null, value: money(q.fee) }),
        q.discount ? row({ title: t('apps.go.discount', { code: q.code }), value: `-${money(q.discount)}` }) : null,
        q.tip ? row({ title: t('apps.go.tip'), value: money(q.tip) }) : null,
        row({ title: h('b', { tx: 'apps.go.total' }), value: h('b', { text: money(q.total) }) }),
        btn('apps.go.place', async () => { const o = await run('go.order', { restaurantId: r.id, items, code: code.value.trim(), tip: Number(tip.value) || 0 }); if (o) { toast(t('apps.go.placed')); show('track', o.id); } }, { kind: 'primary', ic: 'check' })].filter(Boolean));
    };
    code.addEventListener('change', paintCart); tip.addEventListener('change', paintCart);
    const item = (x) => {
      const qty = h('span', { class: 'ap-qty', text: '0' });
      const set = (d) => { const n = Math.max(0, (cart.get(x.id) || 0) + d); if (n) cart.set(x.id, n); else cart.delete(x.id); qty.textContent = String(n); paintCart(); };
      return h('div', { class: 'ap-dish' }, pic(x.imageId, x.seed, { cls: 'ap-dish-pic' }), h('span', { class: 'ap-row-main' }, h('b', { text: x.name }), h('span', { text: money(x.price) })),
        h('span', { class: 'ap-stepper' }, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'apps.go.less', on: { click: () => set(-1) } }, icon('x')), qty, h('button', { type: 'button', class: 'btn btn-sm btn-quiet', ta: 'apps.go.more', on: { click: () => set(1) } }, icon('plus'))));
    };
    paintCart();
    return [btn('apps.back', () => f.setTab('food'), { ic: 'chevronL' }),
      h('div', { class: 'ap-hero' }, h('div', { class: 'ap-row-main' }, h('h2', { class: 'ap-h2', text: r.name }), h('span', { class: 'ap-muted', tx: 'apps.go.by', txArgs: { name: r.ownerName } }),
        h('div', { class: 'ap-chips' }, stars(r.rating), pill('apps.go.ratingsN', '', { n: r.ratings }), pill('apps.go.mins', '', { n: r.eta }), r.dark ? pill('apps.go.dark') : null))),
      sec('apps.go.menu', ...r.menu.map(item)), sec('apps.go.cart', field('apps.go.code', code), field('apps.go.tip', tip), sum),
      m.reviews.length ? sec('apps.go.reviews', ...m.reviews.map((x) => row({ title: x.text || '', sub: x.from === 'me' ? t('apps.you') : '', value: stars(x.stars) }))) : null];
  }

  /* ---------- orders and trips ---------- */
  function orders() {
    const mine = st.orders.filter((x) => (mode === 'rumo' ? x.kind === 'ride' : x.kind === 'food'));
    if (!mine.length) return empty(mode === 'rumo' ? 'apps.go.noTrips' : 'apps.go.noOrders');
    return mine.map((x) => row({ lead: h('span', { class: 'ap-row-ic' }, icon(x.kind === 'ride' ? 'compass' : 'tag')), title: x.kind === 'ride' ? `${placeName(x.from)} → ${placeName(x.to)}` : x.restaurantName || '', sub: t(`apps.go.phase.${x.phase}`), value: money(x.total), on: () => show('track', x.id) }));
  }
  async function track(id) {
    await refresh();
    const x = st.orders.find((y) => y.id === id);
    if (!x) return empty('apps.go.gone');
    const active = ACTIVE.has(x.phase);
    const steps = x.kind === 'ride' ? ['coming', 'onroute', 'done'] : ['placed', 'preparing', 'pickup', 'onroute', 'delivered'];
    const idx = steps.indexOf(x.phase);
    const chatIn = input('', { tp: 'apps.go.chatPh', max: 300 });
    const out = [btn('apps.back', () => f.setTab('orders'), { ic: 'chevronL' }),
      h('div', { class: 'ap-track-h' }, h('b', { text: x.kind === 'ride' ? `${placeName(x.from)} → ${placeName(x.to)}` : x.restaurantName || '' }), h('span', { class: 'ap-muted', tx: active ? 'apps.go.eta' : `apps.go.phase.${x.phase}`, txArgs: { time: fmtTime(x.etaAt) } })),
      h('ol', { class: 'ap-steps' }, steps.map((s, i) => h('li', { class: i <= idx ? 'is-done' : '', tx: `apps.go.phase.${s}` }))),
      cityMap(st.places, { from: x.from, to: x.to, progress: x.kind === 'ride' ? (x.phase === 'coming' ? 0 : x.progress) : (x.phase === 'onroute' ? x.progress : x.phase === 'delivered' ? 1 : 0) })];
    if (x.courier) out.push(row({ lead: face(x.courier), title: x.courier.name, sub: `${x.courier.vehicle.name}${x.courier.vehicle.plate ? ` · ${x.courier.vehicle.plate}` : ''}`, value: stars(x.courier.rating) }));
    out.push(sec('apps.go.chat', h('div', { class: 'ap-chat' }, x.chat.length ? x.chat.map((m) => h('div', { class: ['ap-msg', m.from === 'me' ? 'is-me' : ''] }, h('span', { text: m.text }))) : empty('apps.go.noChat')),
      active ? h('div', { class: 'ap-send' }, chatIn, btn('apps.send', async () => { if (chatIn.value.trim() && await run('go.chat', { id: x.id, text: chatIn.value })) show('track', x.id); }, { kind: 'primary', ic: 'arrow' })) : null));
    const acts = h('div', { class: 'ap-actions' });
    if (active) acts.append(btn('apps.go.cancel', async () => { const r = await run('go.cancel', { id: x.id }); if (r) { toast(t('apps.go.cancelled', { amount: money(r.refund?.amount || 0) })); show('track', x.id); } }, { kind: 'danger' }));
    if (x.problem && x.phase === 'delivered' && !x.refund) out.push(note(`apps.go.problem.${x.problem}`));
    if ((x.phase === 'delivered' || x.phase === 'done') && !x.refund && x.kind === 'food') acts.append(btn('apps.go.complain', () => complain(x), { ic: 'approval' }));
    if ((x.phase === 'delivered' || x.phase === 'done') && !x.review) acts.append(btn('apps.go.rate', () => rate(x), { kind: 'primary', ic: 'star' }));
    if (x.refund) out.push(note('apps.go.refunded', { amount: money(x.refund.amount) }));
    out.push(acts);
    return out;
  }
  function complain(x) {
    sheet('apps.go.complainTitle', (body, close) => {
      const reason = select(['wrong', 'cold', 'missing', 'late'].map((k) => ({ value: k, key: `apps.go.reason.${k}` })), x.problem || 'wrong');
      body.append(field('apps.go.reason', reason), btn('apps.go.send', async () => { const r = await run('go.complain', { id: x.id, reason: reason.value }); if (r) { close(); toast(t(r.refund?.fair ? 'apps.go.refundFull' : 'apps.go.refundPart', { amount: money(r.refund.amount) })); show('track', x.id); } }, { kind: 'primary' }));
    });
  }
  function rate(x) {
    sheet('apps.go.rateTitle', (body, close) => {
      const s = select([5, 4, 3, 2, 1].map((n) => ({ value: String(n), key: 'apps.go.starsN', args: { n } })), '5');
      const text = input('', { tp: 'apps.go.reviewPh', max: 280 });
      const tip = input('0', { type: 'number', min: 0 });
      body.append(field('apps.go.stars', s), field('apps.go.review', text), field('apps.go.tip', tip), btn('apps.go.send', async () => { if (await run('go.rate', { id: x.id, stars: Number(s.value), text: text.value, tip: Number(tip.value) || 0 })) { close(); toast(t('apps.go.thanks')); show('track', x.id); } }, { kind: 'primary' }));
    });
  }

  /* ---------- the user's kitchen ---------- */
  function kitchen() {
    if (!st.kitchen) {
      const name = input('', { tp: 'apps.panela.kitchenName', max: 50 });
      const cu = select(CUISINES.map((c) => ({ value: c, key: `apps.go.cuisine.${c}` })), 'brazilian');
      const dark = h('input', { type: 'checkbox', checked: true });
      return sec('apps.panela.openTitle', note('apps.panela.openNote'), field('apps.panela.kitchenName', name), field('apps.go.cuisineL', cu), h('label', { class: 'ap-check' }, dark, h('span', { tx: 'apps.panela.dark' })),
        btn('apps.panela.open', async () => { if (await run('go.kitchen.open', { name: name.value, cuisine: cu.value, dark: dark.checked })) show('kitchen'); }, { kind: 'primary' }));
    }
    const k = st.kitchen;
    return [h('div', { class: 'ap-hero' }, h('div', { class: 'ap-row-main' }, h('h2', { class: 'ap-h2', text: k.name }), h('div', { class: 'ap-chips' }, stars(k.rating), pill('apps.go.ratingsN', '', { n: k.ratings }), k.dark ? pill('apps.go.dark') : null))),
      note('apps.panela.feeNote'),
      sec('apps.panela.incoming', ...(k.incoming.length ? k.incoming.map((x) => row({ title: x.items.map((i) => `${i.qty}x ${i.name}`).join(', '), sub: t(x.status === 'cancelled' ? 'apps.go.phase.cancelled' : x.kitchenReady ? `apps.go.phase.${x.phase}` : 'apps.panela.waiting'), value: money(x.subtotal),
        extra: x.status === 'active' && !x.kitchenReady ? h('span', { class: 'ap-actions' }, btn('apps.panela.ready', async () => { if (await run('go.kitchen.act', { id: x.id, action: 'ready' })) show('kitchen'); }, { kind: 'primary' }), btn('apps.panela.reject', async () => { if (await run('go.kitchen.act', { id: x.id, action: 'reject' })) show('kitchen'); }, { kind: 'danger' })) : null })) : [empty('apps.panela.noIncoming')])),
      sec('apps.go.menu', ...k.menu.map((x) => row({ lead: pic(x.imageId, x.seed, { cls: 'ap-dish-pic' }), title: x.name, value: money(x.price) })))];
  }

  /* ---------- Rumo ---------- */
  function ride() {
    const opts = st.places.map((p) => ({ value: p.id, text: p.name }));
    const from = select(opts, st.home);
    const to = select(opts, st.places.find((p) => p.id !== st.home)?.id);
    const kind = select([{ value: 'car', key: 'apps.rumo.car' }, { value: 'motorcycle', key: 'apps.rumo.moto' }], 'car');
    const code = input('', { tp: 'apps.go.codePh', max: 20 });
    const q = h('div', { class: 'ap-cart' });
    const mapHost = h('div');
    const paint = async () => {
      clear(mapHost).append(cityMap(st.places, { from: from.value, to: to.value, home: st.home }));
      if (from.value === to.value) { clear(q).append(note('apps.rumo.same')); return; }
      let r;
      try { r = await cmd('go.ride.quote', { from: from.value, to: to.value, kind: kind.value, code: code.value.trim() }); } catch { return; }
      clear(q).append(...[row({ title: t('apps.rumo.dist', { km: r.km, mins: r.mins }), sub: r.surge.mult > 1 ? t('apps.go.surge', { x: r.surge.mult }) : null, value: money(r.price) }),
        r.discount ? row({ title: t('apps.go.discount', { code: code.value.trim().toUpperCase() }), value: `-${money(r.discount)}` }) : null,
        row({ title: h('b', { tx: 'apps.go.total' }), value: h('b', { text: money(r.total) }) }),
        btn('apps.rumo.request', async () => { const o = await run('go.ride', { from: from.value, to: to.value, kind: kind.value, code: code.value.trim() }); if (o) { toast(t('apps.rumo.requested', { name: o.courier?.name || '' })); show('track', o.id); } }, { kind: 'primary', ic: 'check' })].filter(Boolean));
    };
    for (const el of [from, to, kind]) el.addEventListener('change', paint);
    code.addEventListener('change', paint);
    paint();
    return [surgeLine(), h('div', { class: 'ap-ride' }, mapHost, h('div', {}, field('apps.rumo.from', from), field('apps.rumo.to', to), field('apps.rumo.kind', kind), field('apps.go.code', code), q))];
  }
  function drive() {
    const d = st.driver;
    const veh = select([{ value: 'car', key: 'apps.rumo.car' }, { value: 'motorcycle', key: 'apps.rumo.moto' }, { value: 'bike', key: 'apps.rumo.bike' }], d?.vehicle || 'motorcycle');
    if (d?.deactivated) return [note('apps.rumo.deactivated'), stats(d)];
    const toggle = btn(d?.on ? 'apps.rumo.goOff' : 'apps.rumo.goOn', async () => { if (await run('go.driver', { on: !d?.on, vehicle: veh.value })) show('drive'); }, { kind: d?.on ? 'danger' : 'primary', ic: 'power' });
    const out = [surgeLine(), note('apps.rumo.driveNote'), h('div', { class: 'ap-actions' }, field('apps.rumo.vehicle', veh), toggle)];
    if (d) out.push(stats(d));
    if (d?.on) {
      out.push(sec('apps.rumo.offers', ...(d.offers.length ? d.offers.map((x) => h('div', { class: 'ap-card ap-offer' },
        h('div', { class: 'ap-row-main' }, h('b', { text: `${placeName(x.from)} → ${placeName(x.to)}` }), h('span', { class: 'ap-muted', tx: x.kind === 'ride' ? 'apps.rumo.offerRide' : 'apps.rumo.offerFood', txArgs: { km: x.km, mins: x.mins, name: x.clientName } })),
        h('div', { class: 'ap-offer-n' }, row({ title: t('apps.rumo.pay'), value: money(x.pay) }), row({ title: t('apps.rumo.feeL'), value: `-${money(x.fee)}` }), row({ title: t('apps.rumo.fuel'), value: `-${money(x.fuel)}` }), row({ title: h('b', { tx: 'apps.rumo.net' }), value: h('b', { text: money(x.net) }) })),
        h('div', { class: 'ap-actions' }, btn('apps.rumo.accept', async () => { if (await run('go.offer', { id: x.id, accept: true })) { toast(t('apps.rumo.accepted')); show('drive'); } }, { kind: 'primary' }), btn('apps.rumo.refuse', async () => { if (await run('go.offer', { id: x.id, accept: false })) show('drive'); })))) : [note('apps.rumo.waiting')])));
    }
    return out;
  }
  const stats = (d) => h('div', { class: 'ap-stats' }, stat('apps.rumo.earnings', money(d.earnings)), stat('apps.rumo.trips', String(d.trips)), stat('apps.rumo.rating', String(d.rating)), stat('apps.rumo.accRate', `${d.offered ? Math.round((1 - d.refused / d.offered) * 100) : 100}%`), stat('apps.rumo.fuelSpent', money(d.fuel)), stat('apps.rumo.feesPaid', money(d.fees)));
  const stat = (key, value) => h('div', { class: 'ap-stat' }, h('span', { class: 'ap-stat-l', tx: key }), h('b', { class: 'ap-stat-v', text: value }));

  show(o.target ? 'track' : mode === 'rumo' ? 'ride' : 'food', o.target);
  return { dispose: () => { clearInterval(timer); f.el.remove(); } };
}

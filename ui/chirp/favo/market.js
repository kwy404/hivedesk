// The Chirp marketplace inside Favo: listings with original generated photos (or a calm placeholder),
// haggling with the seller (who answers in a DM), paid inspections that reveal scams and defects, buying with
// cash or Favo financing, and the user's own assets: live in, rent out, insure, sell.
import { h, icon, clear } from '../../js/dom.js';
import { t } from '../../js/i18n.js';
import { cmd, run, money, date, nameOf, remember, section, stat, btn, empty, note, simLine, field, numInput, select, sheet, row, load, toast, linkOf } from './kit.js';

const KIND_ICON = { house: 'folder', apartment: 'office', land: 'globe', car: 'plane', motorcycle: 'plane', electronics: 'phone', art: 'image' };
const photo = (l) => (l.photo?.status === 'ready' && l.photo.imageId
  ? h('img', { class: 'fv-photo', src: linkOf().imageUrl(l.photo.imageId), alt: '', loading: 'lazy' })
  : h('span', { class: ['fv-photo', 'fv-photo-ph', l.photo?.status === 'queued' ? 'is-wait' : ''] }, icon(KIND_ICON[l.kind] || 'image'), l.photo?.status === 'queued' ? h('span', { tx: 'favo.mk.photoWait' }) : null));

export function marketView(host, go) {
  return load(host, 'market', async () => {
    const r = await cmd('chirp.market.list', {});
    remember(Object.values(r.sellers || {}));
    let kind = 'all';
    const chips = h('div', { class: 'fv-chips', role: 'tablist' });
    const grid = h('div', { class: 'fv-grid' });
    const draw = () => {
      clear(chips).append(...['all', ...r.kinds].map((k) => h('button', { type: 'button', role: 'tab', class: ['fv-chip', k === kind ? 'is-on' : ''], 'aria-selected': String(k === kind), tx: `favo.kind.${k}`, on: { click: () => { kind = k; draw(); } } })));
      const items = r.listings.filter((l) => kind === 'all' || l.kind === kind);
      clear(grid).append(...(items.length ? items.map((l) => h('button', { type: 'button', class: 'fv-tile', on: { click: () => listingSheet(l, () => go('market')) } },
        photo(l),
        h('span', { class: 'fv-tile-t', text: l.name }),
        h('span', { class: 'fv-tile-p', text: money(l.price) }),
        h('span', { class: 'fv-tile-s' }, l.seller === 'me' ? t('favo.mk.yours') : t('favo.mk.by', { who: nameOf(l.seller) })))) : [empty('favo.mk.none')]));
    };
    draw();
    return [
      section('favo.mk.title', note('favo.mk.desc'), chips, grid),
      section('favo.mk.mine', r.mine.length ? h('div', { class: 'fv-list' }, r.mine.map((a) => row({
        lead: h('span', { class: 'fv-cat' }, icon(KIND_ICON[a.kind] || 'image')),
        title: a.name,
        sub: [t(`favo.kind.${a.kind}`), a.livesIn ? t('favo.mk.livesIn') : '', a.rent ? (a.rent.tenant ? t('favo.mk.rentedTo', { who: nameOf(a.rent.tenant), amount: money(a.rent.amount) }) : t('favo.mk.forRent', { amount: money(a.rent.amount) })) : '', a.insured ? t('favo.mk.insured') : ''].filter(Boolean).join(' . '),
        value: money(a.value),
        on: () => assetSheet(a, () => go('market'))
      }))) : empty('favo.mk.noAssets')),
      simLine()
    ];
  });
}

function listingSheet(l, after) {
  sheet('favo.plain', (body, close) => {
    const out = h('div', { class: 'fv-answer', role: 'status' });
    const offer = numInput(String(Math.round(l.price * 0.9)), { min: 1, step: '1' });
    const fin = h('input', { type: 'checkbox' });
    const down = numInput(String(Math.round(l.price * 0.2)), { min: 0, step: '100' });
    const months = select([12, 24, 36, 48, 60, 120, 240, 360].map((m) => ({ value: String(m), key: 'favo.loan.months', args: { n: m } })), ['house', 'apartment', 'land'].includes(l.kind) ? '240' : '48');
    const live = h('input', { type: 'checkbox' });
    const finBox = h('div', { class: 'fv-form', hidden: true }, field('favo.mk.down', down, 'favo.mk.downHint'), field('favo.loan.term', months));
    fin.addEventListener('change', () => { finBox.hidden = !fin.checked; });
    const financeable = ['house', 'apartment', 'land', 'car', 'motorcycle'].includes(l.kind);
    body.append(
      ...[photo(l),
      h('div', { class: 'fv-stats' }, stat('favo.mk.price', money(l.agreed || l.price)), stat('favo.mk.seller', nameOf(l.seller)), stat('favo.mk.listed', date(l.at))),
      l.description ? h('p', { text: l.description }) : null,
      l.inspected ? h('div', { class: ['fv-alert', l.inspected.found === 'ok' ? 'fv-alert-ok' : 'fv-alert-bad'] }, icon('approval'), h('span', { tx: `favo.mk.found.${l.inspected.found}` })) : note('favo.mk.inspectDesc'),
      l.seller !== 'me' ? h('div', { class: 'fv-form' }, field('favo.mk.yourOffer', offer)) : null, out,
      l.seller !== 'me' ? h('div', { class: 'fv-btns' },
        btn('favo.mk.offer', async () => {
          const r = await run('chirp.market.offer', { id: l.id, price: Number(offer.value) });
          if (!r) return;
          Object.assign(l, r.listing);
          clear(out).append(h('p', { tx: `favo.mk.answer.${r.answer.status}`, txArgs: { price: money(r.answer.price), who: nameOf(l.seller) } }));
        }),
        !l.inspected ? btn('favo.mk.inspect', async () => { const r = await run('chirp.market.inspect', { id: l.id }); if (r) { close(); listingSheet(r, after); } }) : null) : null,
      l.seller !== 'me' && financeable ? h('label', { class: 'fv-switch' }, fin, h('span', { tx: 'favo.mk.finance' })) : null, finBox,
      l.seller !== 'me' && ['house', 'apartment'].includes(l.kind) ? h('label', { class: 'fv-switch' }, live, h('span', { tx: 'favo.mk.willLive' })) : null,
      l.seller !== 'me' ? h('div', { class: 'fv-btns' }, btn('favo.mk.buy', async () => {
        const r = await run('chirp.market.buy', { id: l.id, financing: fin.checked, down: Number(down.value), months: Number(months.value), livesIn: live.checked });
        if (!r) return;
        if (r.scammed) toast('favo.mk.scammed', { item: l.name });
        else toast('favo.mk.bought', { item: l.name });
        close(); after?.();
      }, { kind: 'primary' })) : note('favo.mk.yourListing'),
      simLine()].filter((x) => x != null && x !== false));
  }, { text: l.name });
}

function assetSheet(a, after) {
  sheet('favo.plain', (body, close) => {
    const rent = numInput(String(a.rent?.amount || Math.round(a.value * 0.005)), { min: 0, step: '50' });
    const price = numInput(String(Math.round(a.value)), { min: 1, step: '100' });
    const prop = ['house', 'apartment'].includes(a.kind);
    body.append(...[photo(a),
      h('div', { class: 'fv-stats' }, stat('favo.mk.value', money(a.value)), stat('favo.mk.paid', money(a.price)), stat('favo.mk.since', date(a.boughtAt))),
      a.problem ? h('div', { class: 'fv-alert fv-alert-warn' }, icon('bell'), h('span', { tx: `favo.mk.problem.${a.problem}` })) : null,
      note(`favo.mk.costs.${a.kind}`),
      h('label', { class: 'fv-switch' }, h('input', { type: 'checkbox', checked: a.insured, on: { change: async (e) => { await run('chirp.market.insure', { assetId: a.id, on: e.target.checked }); after?.(); } } }), h('span', { tx: 'favo.mk.insure' })),
      prop ? h('label', { class: 'fv-switch' }, h('input', { type: 'checkbox', checked: a.livesIn, on: { change: async (e) => { await run('chirp.market.livesIn', { assetId: a.id, on: e.target.checked }); after?.(); } } }), h('span', { tx: 'favo.mk.willLive' })) : null,
      ['house', 'apartment'].includes(a.kind) ? section('favo.mk.rentOut', h('div', { class: 'fv-form' }, field('favo.mk.rentAmount', rent, 'favo.mk.rentHint')), h('div', { class: 'fv-btns' }, btn('favo.mk.rentOut', async () => { if (await run('chirp.market.rent', { assetId: a.id, amount: Number(rent.value) })) { toast('favo.mk.rentListed'); close(); after?.(); } }), a.rent ? btn('favo.mk.rentStop', async () => { if (await run('chirp.market.rent', { assetId: a.id, amount: 0 })) { close(); after?.(); } }) : null)) : null,
      section('favo.mk.sell', h('div', { class: 'fv-form' }, field('favo.mk.askPrice', price)), h('div', { class: 'fv-btns' }, btn('favo.mk.list', async () => { if (await run('chirp.market.sell', { assetId: a.id, price: Number(price.value) })) { toast('favo.mk.listedOk'); close(); after?.(); } }, { kind: 'primary' }))),
      simLine()].filter((x) => x != null && x !== false));
  }, { text: a.name });
}


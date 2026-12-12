import { describe, it, expect } from 'vitest';
import { createEconomy } from '../../../src/chirp/econ/econ.js';
import { strategyFor, TOKEN } from '../../../src/chirp/econ/broker.js';
import { DAY } from '../../../src/chirp/econ/util.js';

const CAST = [
  { id: 'vini', name: 'Vinicius', handle: 'vini', job: 'self proclaimed trader', archetype: 'finance' },
  { id: 'osvaldo', name: 'Osvaldo', handle: 'seu_osvaldo', job: 'retired railway engineer', archetype: 'oldman' },
  { id: 'ferris', name: 'Dmitri', handle: 'ferro', job: 'systems programmer', archetype: 'rust' },
  { id: 'nico', name: 'Nicolau', handle: 'glitch', job: 'night security guard', archetype: 'conspiracy' },
  { id: 'lena', name: 'Lena', handle: 'lena', job: 'backend engineer', archetype: 'programmer' },
  { id: 'celeste', name: 'Celeste', handle: 'chef', job: 'chef and bistro owner', archetype: 'chef' },
  { id: 'theo', name: 'Theo', handle: 'theo', job: 'brand designer', archetype: 'designer' }
];

function world({ seed = 7, start = Date.UTC(2026, 0, 1, 12) } = {}) {
  let t = start;
  const posts = []; const dms = []; const notes = [];
  const econ = createEconomy({
    now: () => t, seed, cdi: 0.149,
    emit: (type, d) => { if (type === 'chirp.notify') notes.push(d); },
    hooks: {
      characters: () => CAST,
      affection: () => 60,
      moment: (c, kind, p) => posts.push({ who: c.id, kind, p }),
      dm: (c, kind, p) => dms.push({ who: c.id, kind, p }),
      makePdf: async (text, name) => ({ id: 'f1', name, url: '/api/files/file?id=f1', bytes: text.length })
    }
  });
  return { econ, posts, dms, notes, advance: async (days) => { while (days > 0) { const n = Math.min(30, days); t += n * DAY; days -= n; await econ.tick(t, { refresh: false }); } }, at: () => t };
}

describe('Favo bank', () => {
  it('opens with a welcome balance, a card and the default score', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    const h = w.econ.home();
    expect(h.balance).toBe(3500);
    expect(h.card.limit).toBe(800);
    expect(h.score).toBe(520);
    expect(h.simulation).toBe(true);
  });

  it('Pix moves money to a character with both statements', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    const before = w.econ.S.wallets.lena.balance;
    w.econ.pix('lena', 100, 'pizza');
    expect(w.econ.home().balance).toBe(3400);
    expect(w.econ.S.wallets.lena.balance).toBe(before + 100);
    expect(w.econ.S.statements.me.at(-1)).toMatchObject({ cat: 'pix_out', amount: -100, other: 'lena' });
    expect(() => w.econ.pix('lena', 1e9)).toThrow('no_funds');
  });

  it('an invoice paid in full on time raises the score; a late one adds fees, blocks the card and goes to collections', async () => {
    const good = world();
    await good.econ.tick(good.at(), { refresh: false });
    good.econ.E.bank.cardBuy('me', 300, 'shopping');
    await good.advance(31); // Feb 1: invoice closes, due Feb 10
    const inv = good.econ.home().card.invoices[0];
    expect(inv.due).toBe(300);
    const s0 = good.econ.home().score;
    good.econ.S.wallets.me.balance += 1000;
    good.econ.payInvoice(300);
    expect(good.econ.home().score).toBe(s0 + 12);

    const bad = world();
    await bad.econ.tick(bad.at(), { refresh: false });
    bad.econ.E.bank.cardBuy('me', 500, 'shopping');
    bad.econ.S.wallets.me.balance = 0;
    await bad.advance(31);
    const s1 = bad.econ.home().score;
    await bad.advance(12);
    const late = bad.econ.home().card.invoices[0];
    expect(late.status).toBe('late');
    expect(late.fees).toBeGreaterThan(10);
    expect(bad.econ.home().score).toBeLessThan(s1 - 40);
    await bad.advance(30);
    expect(bad.econ.home().card.blocked).toBe(true);
    expect(() => bad.econ.E.bank.cardBuy('me', 1, 'x')).toThrow('card_blocked');
    await bad.advance(32);
    expect(bad.econ.home().card.collections).toBe(true);
    expect(bad.notes.some((n) => n.key === 'favo.n.collections')).toBe(true);
  });

  it('asking for a raise is denied with a reason when there is no income, and the score screen explains factors', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    const r = w.econ.askRaise(5000);
    expect(r.approved).toBe(false);
    expect(['income', 'score']).toContain(r.reason);
    expect(w.econ.askRaise(6000).reason).toBe('cooldown');
    const s = w.econ.scoreView();
    expect(s.factors.map((f) => f.id)).toContain('payments');
  });

  it('savings yield with the CDI and the regressive tax on withdrawal', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    w.econ.deposit(1000);
    await w.advance(100);
    const bal = w.econ.home().savings;
    expect(bal).toBeGreaterThan(1035);
    expect(bal).toBeLessThan(1045);
    const out = w.econ.withdraw(bal);
    expect(out.tax).toBeCloseTo((bal - 1000) * 0.225, 1);
  });

  it('loans follow a Price table and installments are debited', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    const q = w.econ.loanQuote(1000, 10);
    expect(q.table).toHaveLength(10);
    expect(q.total).toBeGreaterThan(1000);
    w.econ.S.wallets.me.income.push({ at: w.at(), amount: 5000, cat: 'salary' });
    const loan = w.econ.borrow(1000, 10);
    await w.advance(31);
    expect(loan.table[0].paid).toBe(true);
  });
});

describe('brokerage', () => {
  it('market orders fill with fees; limit and stop orders wait for the price', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    const S = w.econ.S;
    S.prices['PETR4.SA'] = { price: 40, cur: 'BRL', at: w.at(), source: 'test', stale: false };
    const o = w.econ.order({ side: 'buy', symbol: 'PETR4.SA', qty: 10 });
    expect(o.status).toBe('filled');
    expect(o.fee).toBe(3.02); // F$ 2,90 brokerage on the Favo tier + 0,03% B3
    expect(w.econ.home().balance).toBe(3500 - 400 - 3.02);
    const lim = w.econ.order({ side: 'buy', symbol: 'PETR4.SA', qty: 5, type: 'limit', limit: 35 });
    const stop = w.econ.order({ side: 'sell', symbol: 'PETR4.SA', qty: 10, type: 'stop', stop: 36 });
    expect(lim.status).toBe('open');
    expect(stop.status).toBe('open');
    S.prices['PETR4.SA'].price = 34.5;
    w.econ.E.broker.matchAll();
    expect(lim.status).toBe('filled');
    expect(stop.status).toBe('filled');
    expect(stop.gain).toBeLessThan(0);
    expect(() => w.econ.order({ side: 'sell', symbol: 'PETR4.SA', qty: 999 })).toThrow('no_position');
  });

  it('characters invest by personality and the token pumps then crashes', async () => {
    expect(strategyFor(CAST[0])).toBe('degen');
    expect(strategyFor(CAST[1])).toBe('bonds');
    expect(strategyFor(CAST[2])).toBe('tech');
    expect(strategyFor(CAST[3])).toBe('gold');
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    expect(w.econ.S.world[TOKEN].owner).toBe('vini');
    for (let i = 0; i < 40; i++) await w.advance(1);
    const hist = w.econ.S.world[TOKEN].hist.map((x) => x.c);
    expect(Math.max(...hist)).toBeGreaterThan(0.5);
    expect(w.econ.S.tokenLife.phase).not.toBe('pump');
    expect(w.posts.some((p) => ['buy', 'gain', 'loss', 'panic'].includes(p.kind))).toBe(true);
    expect(w.econ.leaderboard().length).toBeGreaterThan(1);
  });
});

describe('a few months of life', () => {
  it('bills, inflation, jobs with payslips, a company, the marketplace and the monthly report', async () => {
    const w = world({ seed: 11 });
    const { econ } = w;
    await econ.tick(w.at(), { refresh: false });
    // a CLT job from a character company, signed in the app
    const offer = econ.E.work.view().offers.find((o) => o.regime === 'clt') || econ.E.work.view().offers[0];
    expect(offer).toBeTruthy();
    let r = { hired: false };
    for (let i = 0; i < 20 && !r.hired; i++) { econ.S.jobs.offers.forEach((o) => { delete o.refused; }); r = await econ.E.work.apply(offer.id).catch(() => ({ hired: false })); }
    expect(r.hired).toBe(true);
    expect(r.contract.doc.file.url).toContain('/api/files/file');
    await econ.E.work.sign(r.contract.id, 'Ana Souza');
    expect(econ.S.docs[0].text).toContain('Ana Souza');
    // the user opens a company and hires someone
    econ.S.wallets.me.balance += 50000;
    const co = econ.E.company.open('me', { name: 'Atelier Norte', sector: 'design', capital: 30000 });
    const h = econ.E.company.hire(co.id, CAST[6], { role: 'designer', salary: 9000, regime: 'clt' });
    expect(h.hired).toBe(true);
    // a listing bought after inspection
    const l = econ.S.market.listings.find((x) => x.kind === 'electronics' || x.kind === 'art') || econ.E.market.list({ kind: 'electronics', seller: 'agency' });
    econ.E.market.inspect(l.id);
    expect(l.inspected.found).toBeTruthy();
    econ.S.wallets.me.balance += l.price;
    econ.E.market.buy(l.id);
    await w.advance(95);
    const home = econ.home();
    const cats = new Set(econ.S.statements.me.map((e) => e.cat));
    for (const c of ['salary', 'rent', 'food']) expect(cats.has(c)).toBe(true);
    expect(econ.S.cpi.index).toBeGreaterThan(1);
    expect(Object.keys(econ.S.reports).length).toBeGreaterThanOrEqual(3);
    expect(econ.S.companies.find((c) => c.id === co.id).months.length).toBeGreaterThanOrEqual(3);
    expect(home.worth.total).toBeTypeOf('number');
    const slip = econ.S.jobs.contracts.find((c) => c.who === 'me').slips[0];
    if (slip.kind === 'clt') expect(slip.deductions.map((d) => d.code)).toContain('inss');
    const dash = econ.dashboard();
    expect(dash.history.length).toBeGreaterThan(90);
    expect(dash.achievements.find((a) => a.id === 'first_job').at).toBeTruthy();
    expect(JSON.parse(JSON.stringify(econ.S)).v).toBe(1);
  });
});

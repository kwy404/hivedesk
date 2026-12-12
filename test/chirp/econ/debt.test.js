import { describe, it, expect } from 'vitest';
import { createEconomy } from '../../../src/chirp/econ/econ.js';
import { createDebt, kindOf, stageOf, settlementOffer } from '../../../src/chirp/econ/debt.js';
import { DAY } from '../../../src/chirp/econ/util.js';

const CAST = [
  { id: 'vini', name: 'Vinicius', handle: 'vini', job: 'self proclaimed trader', archetype: 'finance' },
  { id: 'osvaldo', name: 'Osvaldo', handle: 'seu_osvaldo', job: 'retired railway engineer', archetype: 'oldman' }
];

function world() {
  let t = Date.UTC(2026, 0, 2, 12);
  const said = []; const posts = []; const events = [];
  const econ = createEconomy({ now: () => t, seed: 5, cdi: 0.149, hooks: { characters: () => CAST, affection: () => 50 } });
  const debt = createDebt(econ.E, { dm: (id, kind, p) => said.push({ id, kind, p }), post: (id, kind) => posts.push({ id, kind }), cast: () => CAST, bump: () => {}, event: (type, d) => events.push({ type, d }), landlord: () => 'osvaldo' });
  return { econ, debt, said, posts, events, at: () => t, advance: (days) => { for (let i = 0; i < days; i++) { t += DAY; debt.daily(); } } };
}

describe('Debt rules', () => {
  it('maps bills to kinds and days to stages', () => {
    expect(kindOf('rent')).toBe('rent');
    expect(kindOf('tax:car')).toBe('tax');
    expect(kindOf('sub:stream')).toBe('other');
    expect(stageOf('rent', 0)).toBe(0);
    expect(stageOf('rent', 12)).toBe(2);
    expect(stageOf('rent', 61)).toBe(5);
  });
  it('gives bigger discounts to old, sold debts and in the campaign', () => {
    const a = settlementOffer(1000, { days: 10 });
    const b = settlementOffer(1000, { days: 200, sold: true, campaign: true });
    expect(a.offer).toBe(1000);
    expect(b.offer).toBeLessThan(400);
    expect(b.discount).toBeLessThanOrEqual(90);
  });
});

describe('Late bills and their consequences', () => {
  it('follows a late rent from the polite DM to eviction and keeps wallet debts in step', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    const me = w.econ.S.wallets.me;
    me.balance = 0;
    w.econ.E.life.payBill({ id: 'rent', amount: 1000 }, 'rent');
    w.debt.sync();
    const item = w.debt.view().items[0];
    expect(item.kind).toBe('rent');
    w.advance(65);
    const kinds = w.said.map((s) => s.kind);
    expect(kinds).toEqual(expect.arrayContaining(['landlord_polite', 'landlord_firm', 'landlord_angry', 'landlord_notice']));
    expect(w.debt.view().flags.evicted).toBeTruthy();
    expect(w.debt.view().registry.listed).toBe(true);
    const total = w.debt.view().items.filter((i) => i.source === 'life').reduce((s, i) => s + i.amount, 0);
    expect(Math.abs(total - me.debts)).toBeLessThan(0.05);
  });
  it('negotiates a cash discount or installments and pays a debt off', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    const me = w.econ.S.wallets.me;
    me.balance = 0;
    w.econ.E.life.payBill({ id: 'utilities', amount: 400 }, 'bills');
    w.advance(40);
    expect(w.debt.view().flags.utilitiesCut).toBeTruthy();
    const id = w.debt.view().items[0].id;
    const n = w.debt.negotiate(id);
    expect(n.plans.map((p) => p.n)).toEqual([3, 6, 12]);
    me.balance = 5000;
    w.debt.payItem(id);
    expect(w.debt.view().flags.utilitiesCut).toBeFalsy();
    expect(me.debts).toBeLessThan(0.05);
  });
  it('an unpaid employee files a labor suit', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    w.debt.addItem({ source: 'debt', bill: 'payroll', kind: 'payroll', creditor: 'vini', amount: 3000 });
    w.advance(31);
    expect(w.events.some((e) => e.type === 'chirp.legal' && e.d.kind === 'labor_suit')).toBe(true);
    expect(w.posts.some((p) => p.kind === 'labor')).toBe(true);
  });
  it('allows a personal bankruptcy only when the debt is far above the income', async () => {
    const w = world();
    await w.econ.tick(w.at(), { refresh: false });
    expect(w.debt.bankruptcyCheck().allowed).toBe(false);
    w.debt.addItem({ source: 'debt', bill: 'other', kind: 'other', amount: 90000 });
    expect(w.debt.bankruptcyCheck().allowed).toBe(true);
    const r = w.debt.bankruptcy();
    expect(r.plan).toBeGreaterThan(0);
    expect(w.econ.S.wallets.me.score).toBe(150);
  });
});

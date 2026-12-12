import { describe, it, expect } from 'vitest';
import { createChirp } from '../../../src/chirp/core/world.js';
import { seedCast } from '../../../src/chirp/core/cast.js';
import createEcon from '../../../src/chirp/econ/index.js';

const DAY = 86400000;

async function setup() {
  let t = Date.UTC(2026, 2, 1, 12);
  const chirp = createChirp({ now: () => t });
  seedCast(chirp);
  chirp.setSettings({ brain: 'templates' });
  const mod = await createEcon({ chirp, config: { home: null } }, { markets: null, seed: 5, makePdf: async (text, name) => ({ id: 'fx', name, url: '/api/files/file?id=fx', bytes: text.length }) });
  chirp.use(mod);
  const registered = new Map();
  mod.commands((name, fn) => registered.set(name, fn));
  await mod.tick(chirp, t);
  return { chirp, mod, registered, advance: async (days) => { for (let i = 0; i < days; i++) { t += DAY; await mod.tick(chirp, t); } await mod.flush(); } };
}

describe('econ module in the Chirp world', () => {
  it('registers its commands and exposes chirp.econ for the social side', async () => {
    const { chirp, registered } = await setup();
    for (const n of ['favo.state', 'favo.pix', 'broker.order', 'chirp.market.buy', 'company.open', 'job.sign', 'job.service.offer']) expect(registered.has(n)).toBe(true);
    expect(chirp.econ.balanceOf('me')).toBe(3500);
    expect(chirp.econ.companies().length).toBeGreaterThan(0);
    const owner = chirp.econ.companies()[0].ownerId;
    expect(chirp.econ.jobsOf(owner)[0].role).toBe('owner');
  });

  it('runs the Favo app through commands: state, Pix, order, offer, company, chart', async () => {
    const { chirp, mod } = await setup();
    const s = await mod.call('favo.state', {});
    expect(s.simulation).toBe(true);
    expect(s.people.length).toBeGreaterThan(5);
    const to = s.people[0].id;
    await mod.call('favo.pix', { to, amount: 50, note: 'cafe' });
    await expect(mod.call('favo.pix', { to: 'nobody', amount: 5 })).rejects.toThrow();
    await expect(mod.call('favo.pix', { to, amount: 1e9 })).rejects.toMatchObject({ code: 'no_funds' });
    const o = await mod.call('broker.order', { side: 'buy', symbol: 'MXRF11.SA', qty: 10 });
    expect(o.status).toBe('filled');
    const chart = await mod.call('broker.chart', { symbol: 'MXRF11.SA' });
    expect(chart.points.length).toBeGreaterThan(30);
    expect(chart.source).toBe('illustrative');
    expect(chart.indicators.reading).toHaveProperty('rsiZone');
    const offer = await mod.call('job.service.offer', { title: 'Logo design', kind: 'design', price: 400 });
    expect(offer.open).toBe(true);
    const co = await mod.call('company.open', { name: 'Atelier Norte', sector: 'design', capital: 1500 });
    const iv = await mod.call('company.interview', { id: co.id, characterId: s.people[1].id, question: 'Why this job?' });
    expect(iv.answer.length).toBeGreaterThan(10);
    const calc = await mod.call('favo.calc', { salary: 6000 });
    expect(calc.payslip.net).toBeGreaterThan(4000);
    await mod.flush();
    expect(chirp.posts().some((p) => p.authorId === 'me' && p.meta?.econ === 'offer')).toBe(true);
  });

  it('a month passes: bills, character posts about money and Favo notifications', async () => {
    const { chirp, advance } = await setup();
    await advance(35);
    expect(chirp.posts().some((p) => p.meta?.econ)).toBe(true);
    expect(chirp.notifications(200).some((n) => n.kind === 'favo')).toBe(true);
    expect(chirp.store.get('econ').v).toBe(1);
  });
});

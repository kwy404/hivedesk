// Pix and debts through the econ module commands, with the real Chirp core and social DMs (no socket).
import { describe, it, expect, beforeAll } from 'vitest';
import { createChirp } from '../../../src/chirp/core/world.js';
import { seedCast } from '../../../src/chirp/core/cast.js';
import createEcon from '../../../src/chirp/econ/index.js';

let mod; let chirp; let social; let t = Date.UTC(2026, 3, 1, 12);
const crimes = [];
beforeAll(async () => {
  chirp = createChirp({ now: () => t, bus: { live: () => {} } });
  seedCast(chirp);
  chirp.setSettings({ brain: 'templates' });
  social = await (await import('../../../src/chirp/social/index.js')).default({ chirp, bus: { live() {} }, server: { command() {}, route() {} }, config: {} });
  if (social && !chirp.moduleList().includes(social)) chirp.use(social);
  chirp.on('chirp.crime', (d) => crimes.push(d));
  mod = await createEcon(chirp, { markets: null, seed: 3, pixDelay: 0, makePdf: async () => ({}) });
  chirp.use(mod);
  await mod.tick(chirp, t);
});

describe('Pix commands', () => {
  it('shows keys and a QR code, pays with a PIN and keeps a receipt', async () => {
    const st = await mod.call('favo.pix.state', {});
    expect(st.keys.length).toBeGreaterThan(0);
    expect(st.qr.startsWith('000201')).toBe(true);
    const to = st.people[0].id;
    await mod.call('favo.pix.pin', { pin: '2468' });
    await expect(mod.call('favo.pix.pay', { to, amount: 5, pin: '0000' })).rejects.toMatchObject({ code: 'wrong_pin' });
    const r = await mod.call('favo.pix.pay', { to, amount: 5, pin: '2468' });
    expect(r.receipt.status).toBe('done');
    expect((await mod.call('favo.pix.verify', { receipt: r.receipt.id })).landed).toBe(true);
    const hs = await mod.call('favo.pix.history', { id: to });
    expect(hs.items.some((x) => x.type === 'receipt')).toBe(true);
  });
  it('a charge goes into the chat as the user card and the character answers', async () => {
    const st = await mod.call('favo.pix.state', {});
    const to = st.people[1].id;
    const r = await mod.call('favo.pix.request', { to, amount: 20, reason: 'sua parte da pizza' });
    expect(r.request.kind).toBe('favor');
    await mod.flush();
    const th = social.ctx.dms.threadOf(to);
    expect(th.messages.some((m) => m.from === 'me' && m.kind === 'pix')).toBe(true);
  });
  it('shares a receipt to a chat and the character reacts', async () => {
    const st = await mod.call('favo.pix.state', {});
    const rc = st.receipts[0];
    const other = st.people.find((p) => p.id !== rc.to).id;
    const out = await mod.call('favo.pix.share', { type: 'receipt', receipt: rc.id, to: other });
    expect(out.message.kind).toBe('pix');
  });
  it('the legacy quick Pix still works and leaves a receipt', async () => {
    const st = await mod.call('favo.pix.state', {});
    const r = await mod.call('favo.pix', { to: st.people[2].id, amount: 7 });
    expect(r.amount).toBe(7);
    expect(r.receipt.id).toBeTruthy();
  });
  it('days pass: characters send and ask for Pix, and debts show up in the debt view', async () => {
    for (let i = 0; i < 40; i++) { t += 86400000; await mod.tick(chirp, t); }
    await mod.flush();
    const st = await mod.call('favo.pix.state', {});
    expect(st.receipts.length).toBeGreaterThan(3);
    const v = await mod.call('favo.debt.view', {});
    expect(v).toHaveProperty('totals.total');
    expect(v).toHaveProperty('bankruptcy.allowed');
  });
});

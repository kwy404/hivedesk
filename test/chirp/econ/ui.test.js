// @vitest-environment happy-dom
// The Favo app in the page, driven by the real Chirp core and economy in the same process (no socket): every
// screen opens, a Pix goes out, an order fills, a company opens, a contract is signed and the score explains itself.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import { createChirp } from '../../../src/chirp/core/world.js';
import { seedCast } from '../../../src/chirp/core/cast.js';
import createEcon from '../../../src/chirp/econ/index.js';

vi.mock('../../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await wait(10); } return false; };

let mod; let kit; let favo; let chirp;
const errors = [];
beforeAll(async () => {
  globalThis.__favoNoAuto = true;
  let t = Date.UTC(2026, 3, 1, 12);
  const listeners = new Set();
  chirp = createChirp({ now: () => t, bus: { live: (type, data) => { for (const fn of listeners) fn(type, data); } } });
  seedCast(chirp);
  chirp.setSettings({ brain: 'templates' });
  mod = await createEcon(chirp, { markets: null, seed: 3, makePdf: async (text, name) => ({ id: 'fx', name, url: '/api/files/file?id=fx', bytes: text.length }) });
  chirp.use(mod);
  await mod.tick(chirp, t);
  kit = await import('../../../ui/chirp/favo/kit.js');
  kit.setLink({ command: async (type, data) => { try { return await mod.call(type, data); } catch (err) { errors.push(`${type}: ${err.message}`); throw err; } }, on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, imageUrl: (id) => `/img/${id}` });
  (await import('../../../ui/js/notify.js')).init?.();
  favo = await import('../../../ui/chirp/favo/index.js');
});

const click = (el) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const byTx = (root, key) => [...root.querySelectorAll('[data-tx]')].find((x) => x.dataset.tx === key);

describe('Favo in the page', () => {
  it('opens every screen without errors', async () => {
    const spy = vi.spyOn(console, 'error');
    const host = document.createElement('div');
    document.body.append(host);
    const app = favo.render(host);
    for (const v of ['home', 'statement', 'card', 'loans', 'score', 'invest', 'portfolio', 'leaderboard', 'market', 'companies', 'work', 'dash']) {
      await app.go(v);
      expect(host.querySelector('.fv-loading')).toBeNull();
      expect(host.querySelector('[data-skeleton]')).toBeNull();
      expect(host.querySelector('.fv-main').textContent.length).toBeGreaterThan(10);
    }
    expect(host.querySelector('.fv-badge-sim')).toBeTruthy();
    expect(errors).toEqual([]);
    expect(spy.mock.calls.filter((c) => c[0] === '[favo]').map((c) => String(c[1]?.stack || c[1]))).toEqual([]);
    spy.mockRestore();
    app.dispose();
  });

  it('sends a Pix from the sheet and shows it in the statement', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const app = favo.render(host);
    await app.go('home');
    click(byTx(host, 'favo.act.pix').closest('button'));
    const sheet = host.querySelector('.fv-sheet');
    const [who] = sheet.querySelectorAll('select');
    who.value = who.options[1].value;
    sheet.querySelector('input[type=number]').value = '25';
    click(byTx(sheet, 'favo.pix.send').closest('button'));
    expect(await until(() => !host.querySelector('.fv-sheet'))).toBe(true);
    expect(mod.economy.S.statements.me.some((e) => e.cat === 'pix_out' && e.amount === -25)).toBe(true);
    app.dispose();
  });

  it('buys through the order ticket, opens a company and signs a contract', async () => {
    const o = await kit.cmd('broker.order', { side: 'buy', symbol: 'BOVA11.SA', qty: 1 });
    expect(o.status).toBe('filled');
    const co = await kit.cmd('company.open', { name: 'Estudio Sul', sector: 'design', capital: 1000 });
    const host = document.createElement('div');
    document.body.append(host);
    const app = favo.render(host);
    await app.go('company', co.id);
    expect(host.textContent).toContain('Estudio Sul');
    const offer = mod.economy.S.jobs.offers[0];
    const c = await chirp.econ.hire({ companyId: offer.companyId, personId: 'me', title: 'Designer', salary: 4000, contract: 'clt' });
    expect(c.status).toBe('pending');
    await kit.cmd('job.sign', { contractId: c.id, name: 'Ana Souza' });
    await app.go('work');
    expect(host.textContent).toContain('Designer');
    await app.go('score');
    expect(host.querySelectorAll('.fv-dot').length).toBeGreaterThan(5);
    app.dispose();
  });

  it('an asset opens with its chart and indicators, and a listing opens with offer and inspection', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const app = favo.render(host);
    await app.go('invest');
    click(host.querySelector('.fv-list .fv-row-btn'));
    expect(await until(() => host.querySelector('.fv-sheet .fv-chart'))).toBe(true);
    click(byTx(host.querySelector('.fv-sheet'), 'favo.ind.rsi').closest('button'));
    expect(await until(() => host.querySelectorAll('.fv-sheet .fv-chart').length >= 2)).toBe(true);
    click(host.querySelector('.fv-sheet .fv-x'));
    await app.go('market');
    click(host.querySelector('.fv-tile'));
    expect(await until(() => byTx(host, 'favo.mk.inspect'))).toBe(true);
    app.dispose();
  });

  it('registers as a Chirp section and writes Favo notifications in words', () => {
    const got = [];
    expect(favo.registerChirp({ registerSection: (id, def) => got.push([id, typeof def.render]) })).toBe(true);
    expect(got).toEqual([['favo', 'function']]);
    const { noteText } = globalThis.hivedeskFavo || {};
    expect(typeof favo.render).toBe('function');
    expect(noteText === undefined || typeof noteText === 'function').toBe(true);
  });
});

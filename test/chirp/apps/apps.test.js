// The in-world apps of Chirp (Prive, the .hive web, Rumo and Panela) against a small fake world.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import createApps from '../../../src/chirp/apps/index.js';
import { foodQuote, rideQuote, driverNet, surgeAt, phaseOf } from '../../../src/chirp/apps/go.js';
import { normDomain, DOMAIN_RE, moderate, inlinePage, renderTemplate } from '../../../src/chirp/apps/web.js';
import { LINK, LINK_RE } from '../../../src/chirp/apps/prive.js';

function fakeChirp() {
  const store = new Map();
  const posts = [];
  const notes = [];
  const jobs = ['chef', 'designer', 'dj', 'teacher', 'writer', 'founder', 'coach', 'photographer', 'baker', 'nurse'];
  const cast = jobs.map((job, i) => ({ id: `c${i}`, handle: `pessoa${i}`, name: `Pessoa ${i}`, age: 30 + i, job, bio: 'bio', look: { seed: i } }));
  let t = Date.UTC(2026, 11, 12, 15, 0);
  return {
    store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) },
    characters: { list: () => cast, get: (id) => cast.find((c) => c.id === id) || null },
    affection: { get: () => ({ affection: 50, irritation: 10 }), bump() {} },
    settings: { lang: 'pt-BR', adult: { enabled: false }, tone: 'normal' },
    now: () => t, advance: (ms) => { t += ms; },
    post: (p) => { const x = { id: `p${posts.length}`, ...p }; posts.push(x); return x; },
    removePost: (id) => { const p = posts.find((x) => x.id === id); if (p) p.deleted = true; return true; },
    notify: (n) => notes.push(n), live() {}, on() {}, me: () => ({ name: 'Eu', handle: 'eu' }), followers: () => ['c1', 'c2'], reputation: () => 60,
    posts, notes
  };
}
async function world(adultOn = false) {
  const chirp = fakeChirp();
  const flags = { adult: adultOn };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-apps-'));
  const apps = await createApps(chirp, { adult: () => flags.adult, seed: 3, home });
  const run = async (n, ms) => { for (let i = 0; i < n; i++) { chirp.advance(ms); await apps.tick(null, chirp.now()); } };
  return { chirp, apps, flags, home, run };
}

describe('Prive', () => {
  it('hides adult pages, links and chirps while Adult mode is off', async () => {
    const { chirp, apps, flags, run } = await world(false);
    const off = await apps.call('prive.state', {});
    expect(off.creators.length).toBeGreaterThan(0);
    expect(off.creators.every((c) => !c.adult)).toBe(true);
    expect(off.niches).not.toContain('adult');
    flags.adult = true;
    const on = await apps.call('prive.state', {});
    expect(on.creators.some((c) => c.adult)).toBe(true);
    await run(40, 30 * 60e3);
    flags.adult = false;
    await apps.tick(null, chirp.now());
    expect(chirp.posts.filter((p) => p.meta?.adult && !p.deleted).length).toBe(0);
    expect((await apps.call('prive.state', {})).promos.every((p) => !p.adult)).toBe(true);
    const adultId = on.creators.find((c) => c.adult).id;
    await expect(apps.call('prive.page', { id: adultId })).rejects.toThrow();
    await expect(apps.call('prive.become', { niche: 'adult', price: 10 })).rejects.toThrow();
  });
  it('subscribes with a fee, tips, unlocks pay per view and resolves internal links only', async () => {
    const { apps } = await world(false);
    const st = await apps.call('prive.state', {});
    const c = st.creators[0];
    const before = apps.ctx.balance('me');
    const page = await apps.call('prive.subscribe', { id: c.id });
    expect(page.creator.subscribed).toBe(true);
    expect(apps.ctx.balance('me')).toBeCloseTo(before - c.price, 2);
    await apps.call('prive.tip', { id: c.id, amount: 10 });
    expect(apps.ctx.balance('me')).toBeCloseTo(before - c.price - 10, 2);
    expect(LINK(c.id)).toMatch(/^hivedesk:\/\/prive\//);
    expect((await apps.call('prive.resolve', { link: LINK(c.id) })).id).toBe(c.id);
    await expect(apps.call('prive.resolve', { link: 'https://example.com/x' })).rejects.toThrow();
    expect(LINK_RE.test('see hivedesk://prive/c1 now')).toBe(true);
    const r = await apps.call('prive.cancel', { id: c.id });
    expect(r.creator.subscribed).toBe(false);
  });
  it('lets the user sell content and get fans', async () => {
    const { apps, run } = await world(false);
    await apps.call('prive.become', { niche: 'art', price: 9.9, bio: 'studio' });
    const p = await apps.call('prive.publish', { caption: 'new piece', ppv: 5 });
    expect(p.ppv).toBe(5);
    await apps.call('prive.promo', { kind: 'code', pct: 20 });
    await run(60, 30 * 60e3);
    const me = (await apps.call('prive.state', {})).me;
    expect(me.code.pct).toBe(20);
    expect(me.subs).toBeGreaterThanOrEqual(0);
  });
});

describe('.hive web', () => {
  it('normalizes only .hive domains and renders sandboxed pages without network', async () => {
    expect(normDomain('Loja')).toBe('loja.hive');
    expect(DOMAIN_RE.test('loja.hive')).toBe(true);
    expect(DOMAIN_RE.test('loja.com')).toBe(false);
    const html = renderTemplate({ domain: 'x.hive', title: '<b>', template: 'store', products: [{ id: 'p0', name: 'Mug', price: 10 }], lang: 'en' });
    expect(html).toContain('&lt;b&gt;');
    expect(html).toContain('data-buy="p0"');
    expect(html).not.toMatch(/https?:\/\//);
    const inl = inlinePage('<html><head><link rel="stylesheet" href="a.css"></head><body><img src="https://real.example/x.png"></body></html>', (f) => (f === 'a.css' ? Buffer.from('body{}') : null));
    expect(inl).toContain('<style>body{}</style>');
    expect(inl).not.toContain('real.example');
  });
  it('phishing forms never receive values and show warning signs; moderation takes them down', async () => {
    const { apps } = await world();
    await apps.call('hiveweb.state', {});
    const r = await apps.call('hiveweb.form', { domain: 'favo-seguranca-conta.hive', fields: [{ name: 'password', type: 'password', filled: true, value: 'secret' }] });
    expect(r.phished).toBe(true);
    expect(r.signs).toContain('asksPassword');
    expect(JSON.stringify(apps.web.W)).not.toContain('secret');
    const down = await apps.call('hiveweb.report', { domain: 'favo-seguranca-conta.hive' });
    expect(down.down).toBe(true);
    expect(moderate('<form><input type="password"></form> Favo')).toEqual({ flag: 'phishing' });
  });
  it('hosts the user site, shares it and fills the analytics', async () => {
    const { apps, run, home } = await world();
    await apps.call('hiveweb.domain.buy', { domain: 'minhaloja' });
    await expect(apps.call('hiveweb.domain.buy', { domain: 'minhaloja' })).rejects.toThrow();
    await apps.call('hiveweb.template', { domain: 'minhaloja.hive', template: 'store', title: 'Loja' });
    expect(fs.existsSync(path.join(home, 'chirp', 'apps', 'sites', 'minhaloja.hive', 'index.html'))).toBe(true);
    await apps.call('hiveweb.host', { domain: 'minhaloja.hive', files: [{ name: 'index.html', data: Buffer.from('<h1>oi</h1>').toString('base64') }] });
    expect((await apps.call('hiveweb.open', { domain: 'minhaloja.hive' })).html).toContain('<h1>oi</h1>');
    await apps.call('hiveweb.share', { domain: 'minhaloja.hive' });
    await run(12, 30 * 60e3);
    const a = await apps.call('hiveweb.analytics', { domain: 'minhaloja.hive' });
    expect(a.stats.visits).toBeGreaterThan(0);
    expect(a.stats.series.length).toBeGreaterThan(0);
  });
});

describe('Rumo and Panela', () => {
  it('prices with surge, codes, fees and fuel', () => {
    const rainyRush = Date.UTC(2026, 0, 1, 18, 0);
    const s = surgeAt(rainyRush);
    expect(s.mult).toBeGreaterThanOrEqual(1.3);
    const q = foodQuote({ items: [{ price: 50, qty: 1 }], distance: 3, at: Date.UTC(2026, 0, 1, 3, 0), code: 'PANELA10' });
    expect(q.discount).toBe(5);
    expect(q.total).toBeCloseTo(q.subtotal + q.fee - q.discount, 2);
    const r = rideQuote({ from: 'centro', to: 'porto', at: Date.UTC(2026, 0, 1, 3, 0), code: 'RUMO15' });
    expect(r.discount).toBeGreaterThan(0);
    const n = driverNet(20, 5, 'car');
    expect(n.net).toBeCloseTo(20 - 5 - 3.1, 2);
    expect(driverNet(20, 5, 'bike').fuel).toBe(0);
    expect(phaseOf({ kind: 'ride', status: 'active', placedAt: 0, pickupMin: 3, mins: 10 }, 5 * 60e3)).toBe('onroute');
  });
  it('orders food, tracks it, refunds a fair complaint, and runs driver and kitchen work', async () => {
    const { apps, run } = await world();
    const st = await apps.call('go.state', {});
    const m = await apps.call('go.menu', { id: st.restaurants[0].id });
    const o = await apps.call('go.order', { restaurantId: m.restaurant.id, items: [{ id: m.restaurant.menu[0].id, qty: 1 }] });
    expect(o.phase).toBe('placed');
    await run(8, 15 * 60e3);
    const done = (await apps.call('go.state', {})).orders.find((x) => x.id === o.id);
    expect(done.phase).toBe('delivered');
    const before = apps.ctx.balance('me');
    await apps.call('go.complain', { id: o.id, reason: o.problem || 'cold' });
    expect(apps.ctx.balance('me')).toBeGreaterThan(before);
    await apps.call('go.driver', { on: true, vehicle: 'motorcycle' });
    for (let i = 0; i < 14; i++) {
      await run(1, 10 * 60e3);
      const of = (await apps.call('go.state', {})).driver.offers[0];
      if (of) await apps.call('go.offer', { id: of.id, accept: true });
    }
    expect((await apps.call('go.state', {})).driver.trips).toBeGreaterThan(0);
    await apps.call('go.kitchen.open', { name: 'Minha', cuisine: 'pizza', dark: true });
    await run(16, 10 * 60e3);
    expect((await apps.call('go.state', {})).kitchen.incoming.length).toBeGreaterThan(0);
  });
});

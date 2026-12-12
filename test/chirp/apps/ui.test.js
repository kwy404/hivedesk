// @vitest-environment happy-dom
// The in-world apps in the page, driven by the real apps engine on a small fake world (no socket): every tab of
// Prive, the .hive web, Panela and Rumo opens without errors, a creator page and an order tracking map render.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import createApps from '../../../src/chirp/apps/index.js';

vi.mock('../../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
function fakeChirp() {
  const store = new Map();
  const posts = [];
  const jobs = ['chef', 'designer', 'dj', 'teacher', 'writer', 'founder', 'coach', 'photographer', 'baker', 'nurse'];
  const cast = jobs.map((job, i) => ({ id: `c${i}`, handle: `pessoa${i}`, name: `Pessoa ${i}`, age: 30 + i, job, bio: 'bio', look: { seed: i } }));
  let t = Date.UTC(2026, 11, 12, 15, 0);
  return {
    store: { get: (k, d) => (store.has(k) ? store.get(k) : d), set: (k, v) => store.set(k, v) },
    characters: { list: () => cast, get: (id) => cast.find((c) => c.id === id) || null },
    affection: { get: () => ({ affection: 50, irritation: 10 }), bump() {} },
    settings: { lang: 'en', adult: { enabled: false }, tone: 'normal' },
    now: () => t, advance: (ms) => { t += ms; },
    post: (p) => { const x = { id: `p${posts.length}`, ...p }; posts.push(x); return x; }, removePost: () => true,
    notify() {}, live() {}, on() {}, me: () => ({ name: 'Me', handle: 'me' }), followers: () => [], reputation: () => 50
  };
}

let apps; let chirp; const errors = [];
beforeAll(async () => {
  chirp = fakeChirp();
  apps = await createApps(chirp, { adult: () => false, seed: 3 });
  const kit = await import('../../../ui/chirp/apps/kit.js');
  kit.setLink({ command: async (type, data) => { try { return await apps.call(type, data); } catch (err) { errors.push(`${type}: ${err.message}`); throw err; } }, on: () => () => {}, imageUrl: (id) => `/img/${id}` });
});

async function allTabs(host) {
  for (const b of [...host.querySelectorAll('.ap-tab')]) { b.click(); await wait(80); expect(host.querySelector('.ap-body').children.length).toBeGreaterThan(0); }
}

describe('Chirp apps in the page', () => {
  it('opens every tab of every app', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    (await import('../../../ui/chirp/apps/prive.js')).renderPrive(host, {});
    await wait(80);
    await allTabs(host);
    host.querySelector('.ap-tab').click();
    await wait(80);
    host.querySelector('.ap-creator')?.click();
    await wait(80);
    expect(host.querySelector('.ap-hero')).toBeTruthy();
    (await import('../../../ui/chirp/apps/web.js')).renderWeb(host, {});
    await wait(120);
    expect(host.querySelector('iframe')).toBeNull();
    expect(host.querySelectorAll('.ap-start .ap-chip').length).toBeGreaterThan(0);
    await allTabs(host);
    const { renderGo } = await import('../../../ui/chirp/apps/go.js');
    renderGo(host, { mode: 'panela' });
    await wait(80);
    await allTabs(host);
    renderGo(host, { mode: 'rumo' });
    await wait(80);
    await allTabs(host);
    expect(errors).toEqual([]);
  });
  it('tracks an order on the city map', async () => {
    const st = await apps.call('go.state', {});
    const m = await apps.call('go.menu', { id: st.restaurants[1].id });
    const o = await apps.call('go.order', { restaurantId: m.restaurant.id, items: [{ id: m.restaurant.menu[0].id, qty: 1 }] });
    const host = document.createElement('div');
    document.body.append(host);
    (await import('../../../ui/chirp/apps/go.js')).renderGo(host, { mode: 'panela', target: o.id });
    await wait(150);
    expect(host.querySelector('.ap-map')).toBeTruthy();
    expect(host.querySelectorAll('.ap-steps li').length).toBe(5);
  });
  it('only parses .hive addresses', async () => {
    const { parseAddress } = await import('../../../ui/chirp/apps/web.js');
    expect(parseAddress('loja.hive')).toEqual({ domain: 'loja.hive', path: '/' });
    expect(parseAddress('/about', 'loja.hive')).toEqual({ domain: 'loja.hive', path: '/about' });
    expect(parseAddress('https://example.com').outside).toBe(true);
  });
});

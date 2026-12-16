// @vitest-environment happy-dom
// The Chirp window (ui/chirp) against the real Chirp engine in the same process: it opens on the feed, a chirp
// the person posts gets replies that stream in live, the thread shows them, and every view opens.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EN = { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8')), ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'parts', 'chirp.en.json'), 'utf8')) };
const live = new Set();
const cmds = new Map();
let wall = new Date(2026, 5, 1, 14, 0, 0).getTime();

vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    command: async (type, data) => { const fn = cmds.get(type); if (!fn) throw new Error(`no command ${type}`); return structuredClone(await fn(structuredClone(data || {}), null, { origin: { kind: 'user' } })); },
    on: (kind, fn) => { if (kind === 'live') live.add(fn); return () => live.delete(fn); },
    isOpen: () => true
  };
});
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const tick = () => new Promise((r) => setTimeout(r, 0));
const ticks = async (n = 8) => { for (let i = 0; i < n; i++) await tick(); };
let plugin;
let ui;
const errors = [];

beforeAll(async () => {
  globalThis.fetch = async (url) => {
    if (/\/i18n\/en\.json/.test(String(url))) return new Response(JSON.stringify(EN), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  document.documentElement.dataset.appMode = 'chat';
  window.hivedeskChat = { mode: () => 'chat', addFeatures: () => {} };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chirp-ui-'));
  const { default: chirpPlugin } = await import('../../src/chirp/plugin.js');
  plugin = await chirpPlugin({
    bus: { live: (type, data) => { for (const fn of live) fn({ type, data: structuredClone(data) }); } },
    server: { command: (n, fn) => cmds.set(n, fn), route: () => {} }, config: { home }, autostart: false, now: () => wall
  });
  const orig = console.error;
  // happy-dom does not load stylesheets; that is not an error of the window
  console.error = (...a) => { const s = a.map(String).join(' '); if (!/CSS file loading is disabled/.test(s)) errors.push(s); orig(...a); };
  ui = await import('../../ui/chirp/index.js');
  ui.install();
});

describe('Chirp window', () => {
  it('opens on the feed, posts, and shows live replies in the thread', async () => {
    ui.open();
    await ticks(20);
    const root = document.querySelector('.chp');
    expect(root).toBeTruthy();
    expect(root.querySelectorAll('.chp-navb').length).toBeGreaterThanOrEqual(5);
    expect(root.querySelectorAll('.chp-navb').length).toBeLessThanOrEqual(7);
    expect(root.querySelector('.chp-logo')).toBeTruthy();
    expect(root.querySelectorAll('.chp-tab').length).toBe(3);
    const area = root.querySelector('.chp-compose textarea');
    area.value = 'hello @kaito_rates, best anime this season? #anime';
    area.dispatchEvent(new Event('input'));
    root.querySelector('.chp-compose .chp-btn-p').click();
    await ticks(10);
    const mine = root.querySelector('.chp-card.mine');
    expect(mine).toBeTruthy();
    expect(mine.querySelector('.chp-human')).toBeTruthy();
    mine.click();
    await ticks(10);
    expect(root.querySelector('.chp-thread')).toBeTruthy();
    for (let i = 0; i < 15; i++) { wall += 10e3; await plugin.sim.tick(); await plugin.sim.settle(); await ticks(2); }
    const replies = root.querySelectorAll('.chp-replies .chp-card');
    expect(replies.length).toBeGreaterThan(0);
    expect(replies[0].querySelector('.chp-ai')).toBeTruthy();
    expect(Number(root.querySelector('.chp-badge-n')?.textContent || 0)).toBeGreaterThan(0);
  });

  it('opens every view without errors', async () => {
    const root = document.querySelector('.chp');
    errors.length = 0;
    for (const b of [...root.querySelectorAll('.chp-navb')]) {
      const label = b.title;
      root.querySelector(`.chp-navb[title="${label}"]`).click();
      await ticks(12);
      expect(root.querySelector('.chp-view').children.length, label).toBeGreaterThan(0);
    }
    // and every place in the More sheet
    const moreBtn = () => root.querySelector('.chp-navb[aria-haspopup="dialog"]');
    moreBtn().click();
    await ticks(4);
    const n = root.querySelectorAll('.chp-more-t').length;
    expect(n).toBeGreaterThanOrEqual(6);
    const labels = [...root.querySelectorAll('.chp-more-t')].map((x) => x.textContent);
    for (let i = 0; i < n; i++) {
      // every tile from a fresh sheet: close what is open (sheets of the view before), then open More again
      for (const x of [...root.querySelectorAll('.chp-sheet [aria-label]')].filter((b) => b.matches('button') && b.closest('.chp-sheet-h'))) x.click();
      await ticks(4);
      moreBtn().click();
      await ticks(4);
      // a view can leave the More button as a toggle that just closed the sheet: open it again
      for (let k = 0; k < 2 && root.querySelectorAll('.chp-more-t').length <= i; k++) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await ticks(2);
        moreBtn().click();
        await ticks(4);
      }
      // by position: a tile label can carry a live unread count that changes between openings
      const tile = root.querySelectorAll('.chp-more-t')[i];
      // the apps list can shrink when a lazy section is replaced: a missing tail tile is fine while the sheet is full
      if (!tile) { expect(root.querySelectorAll('.chp-more-t').length, `More tile ${labels[i]}`).toBeGreaterThanOrEqual(6); continue; }
      const label = tile.textContent;
      tile.click();
      await ticks(12);
      expect(root.querySelector('.chp-view').children.length, label).toBeGreaterThan(0);
    }
    expect(errors).toEqual([]);
    // a profile with affection meters (Characters, in the More sheet)
    moreBtn().click();
    await ticks(4);
    [...root.querySelectorAll('.chp-more-t')].find((x) => x.textContent === EN['chirp.nav.cast']).click();
    await ticks(12);
    root.querySelector('.chp-person').click();
    await ticks(12);
    expect(root.querySelectorAll('.chp-meter').length).toBe(10);
    expect(root.querySelector('.chp-hearts')).toBeTruthy();
  });

  it('lets other parts add tabs', async () => {
    // an Escape in the view before can close the whole window: open it again
    if (!document.querySelector('.chp')) { ui.open(); await ticks(20); }
    const root = document.querySelector('.chp');
    globalThis.hivedeskChirp.registerTab('carreira', (host, api) => { host.append(Object.assign(document.createElement('p'), { className: 'from-social', textContent: api.character('kaito').name })); });
    root.querySelectorAll('.chp-navb')[0].click();
    await ticks(10);
    [...root.querySelectorAll('.chp-tab')][1].click();
    await ticks(10);
    expect(root.querySelector('.from-social').textContent).toBe('Kaito Mirasol');
    plugin.close();
  });
});

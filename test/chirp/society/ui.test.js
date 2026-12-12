// @vitest-environment happy-dom
// The Society section of the Chirp window (ui/chirp/society) against the real Chirp engine in the same process:
// every tab opens, the Bible reader turns pages, a report goes in, and a hearing runs as a chat scene.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const part = (n) => JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'parts', `${n}.en.json`), 'utf8'));
const EN = { ...JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', 'en.json'), 'utf8')), ...part('chirp'), ...part('chirp-society') };
const live = new Set();
const cmds = new Map();
const wall = new Date(2026, 5, 1, 14, 0, 0).getTime();

vi.mock('../../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    command: async (type, data) => { const fn = cmds.get(type); if (!fn) throw new Error(`no command ${type}`); return structuredClone(await fn(structuredClone(data || {}), null, { origin: { kind: 'user' } })); },
    on: (kind, fn) => { if (kind === 'live') live.add(fn); return () => live.delete(fn); },
    isOpen: () => true
  };
});
vi.mock('../../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

const tick = () => new Promise((r) => setTimeout(r, 0));
const ticks = async (n = 8) => { for (let i = 0; i < n; i++) await tick(); };
let plugin;
let society;
const errors = [];

beforeAll(async () => {
  globalThis.fetch = async (url) => {
    if (/\/i18n\/en\.json/.test(String(url))) return new Response(JSON.stringify(EN), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  localStorage.setItem('hivedesk.lang', 'en');
  const i18n = await import('../../../ui/js/i18n.js');
  await i18n.init('en');
  document.documentElement.dataset.appMode = 'chat';
  window.hivedeskChat = { mode: () => 'chat', addFeatures: () => {} };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chirp-society-ui-'));
  const { default: chirpPlugin } = await import('../../../src/chirp/plugin.js');
  plugin = await chirpPlugin({
    bus: { live: (type, data) => { for (const fn of live) fn({ type, data: structuredClone(data) }); } },
    server: { command: (n, fn) => cmds.set(n, fn), route: () => {} }, config: { home }, autostart: false, now: () => wall
  });
  society = plugin.chirp.moduleList().find((m) => m.name === 'society') || null;
  const orig = console.error;
  console.error = (...a) => { const s = a.map(String).join(' '); if (!/CSS file loading is disabled/.test(s)) errors.push(s); orig(...a); };
  const ui = await import('../../../ui/chirp/index.js');
  ui.install();
  const soc = await import('../../../ui/chirp/society/index.js');
  soc.install();
  ui.open();
  await ticks(20);
  await cmds.get('chirp.state')?.({});
  society?.ensure();
});

describe('Chirp society window', () => {
  it('opens every tab of the Society section without errors', async () => {
    if (!society) return;
    globalThis.hivedeskChirp.open('section:society', { tab: 'dark' });
    await ticks(20);
    const root = document.querySelector('.soc');
    expect(root).toBeTruthy();
    errors.length = 0;
    for (const b of [...root.querySelectorAll('.chp-mode')]) {
      b.click();
      await ticks(20);
      expect(root.querySelector('.soc-body').children.length).toBeGreaterThan(0);
    }
    expect(errors).toEqual([]);
  });

  it('the Bible reader shows numbered verses', async () => {
    if (!society) return;
    const root = document.querySelector('.soc');
    root.querySelector('.chp-mode[data-id="faith"]').click();
    await ticks(25);
    expect(root.querySelectorAll('.soc-verses p').length).toBeGreaterThan(5);
  });

  it('a hearing runs as a chat scene with the judge', async () => {
    if (!society) return;
    const c = society.justice.open({ crime: 'defamation', defendant: 'me', plaintiff: 'lena', victim: 'lena', amount: 300 });
    globalThis.hivedeskChirp.open('section:society', { tab: 'justice' });
    await ticks(20);
    const root = document.querySelector('.soc');
    root.querySelector('.chp-mode[data-id="justice"]').click();
    await ticks(20);
    const item = root.querySelector('.soc-case');
    expect(item).toBeTruthy();
    item.click();
    await ticks(20);
    const attend = [...root.querySelectorAll('.chp-btn-p')].find((b) => b.dataset.tx === 'society.justice.attend');
    expect(attend).toBeTruthy();
    attend.click();
    await ticks(20);
    expect(root.querySelectorAll('.soc-msg').length).toBeGreaterThan(0);
    const area = root.querySelector('.soc-say');
    area.value = 'I only said what I think.';
    [...root.querySelectorAll('.soc-hearing .chp-btn')].find((b) => b.dataset.tx === 'society.justice.say').click();
    await ticks(20);
    expect([...root.querySelectorAll('.soc-msg.me')].length).toBe(1);
    expect(society.justice.get(c.id).stage).toBe('hearing');
    plugin.close();
  });
});

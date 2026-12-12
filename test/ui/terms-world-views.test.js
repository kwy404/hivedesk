// @vitest-environment happy-dom
// The terms and privacy screen, the brief of a sloppy request and the live data cards in the chat: they build,
// show translated text in every language (never a raw key), and the brief opens collapsed.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCALES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const RAW = /\b(?:legal|world|und)\.[a-zA-Z]+(?:\.[a-zA-Z0-9_]+)*\b/;

vi.mock('../../ui/js/net.js', async (importOriginal) => ({ ...(await importOriginal()), command: async () => ({}), isOpen: () => true }));
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, onLive: () => () => {} }));

let i18n, legal, views;
beforeAll(async () => {
  globalThis.fetch = async (url) => {
    const m = /\/i18n\/([\w-]+)\.json/.exec(String(url));
    if (m) return new Response(fs.readFileSync(path.join(ROOT, 'i18n', `${m[1]}.json`), 'utf8'), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  i18n = await import('../../ui/js/i18n.js');
  legal = await import('../../ui/legal/index.js');
  views = await import('../../ui/chat/understand-view.js');
});

const CARDS = [
  { kind: 'weather', place: 'Lisboa', now: { temp: 18, feels: 17, humidity: 60, wind: 12, group: 'partly' }, days: [{ date: '2026-12-12', min: 11, max: 19, group: 'rain', rainChance: 40, sunrise: '07:44', sunset: '17:14' }], source: { name: 'Open-Meteo', url: 'https://open-meteo.com' }, at: '2026-12-12T10:00' },
  { kind: 'currency', from: 'USD', to: 'BRL', amount: 1, rate: 5.4, value: 5.4, date: '2026-12-11', source: { name: 'Frankfurter (ECB)' } },
  { kind: 'crypto', list: [{ coin: 'bitcoin', label: 'Bitcoin', price: 90000, vs: 'USD', change24h: -1.2 }] },
  { kind: 'time', places: [{ name: 'tokyo', tz: 'Asia/Tokyo', time: '19:00', date: '2026-12-12', offset: 'UTC+09:00' }] },
  { kind: 'holidays', country: 'BR', list: [{ date: '2026-12-25', name: 'Natal' }] },
  { kind: 'quakes', count: 1, list: [{ mag: 5.1, place: 'Chile', time: '2026-12-12T01:00:00Z', tsunami: 1 }] },
  { kind: 'news', topic: 'ciencia', list: [{ title: 'A headline', url: 'https://example.org', source: 'X' }] },
  { kind: 'air', place: 'Lisboa', aqi: 30, level: 'good', pm25: 5, pm10: 9 },
  { kind: 'location', name: 'Lisboa', country: 'Portugal', via: 'ip' },
  { kind: 'weather', failed: true, code: 'offline' },
  { kind: 'weather', failed: true, code: 'needs_place' }
];

function shown(el) {
  const parts = [el.textContent || ''];
  for (const x of el.querySelectorAll('*')) for (const a of ['aria-label', 'placeholder', 'title']) if (x.getAttribute(a)) parts.push(x.getAttribute(a));
  return parts.join('\n');
}

describe('terms, brief and live cards in every language', () => {
  for (const loc of LOCALES) {
    it(loc, async () => {
      await i18n.init(loc);
      document.body.replaceChildren();
      const terms = legal.textView('terms');
      const privacy = legal.textView('privacy');
      const brief = views.briefView({ request: 'Trabalho de biologia sobre a celula', goal: 'g', format: 'f', constraints: ['c'] }, { fixes: [['trab', 'trabalho']], onApply: () => {} });
      const cards = views.worldView(CARDS, { onSettings: () => {} });
      document.body.append(terms, privacy, brief, cards);
      const text = shown(document.body);
      expect(text).not.toMatch(RAW);
      expect(terms.querySelectorAll('section')).toHaveLength(legal.TERMS.length);
      expect(privacy.querySelectorAll('section')).toHaveLength(legal.PRIVACY.length);
      expect(text).not.toMatch(/[\u2013\u2014]/);
      expect(cards.querySelectorAll('.und-card')).toHaveLength(9);
      expect(cards.querySelectorAll('.und-fail')).toHaveLength(2);
    });
  }

  it('the brief starts collapsed and an edited brief goes back to the chat', async () => {
    await i18n.init('en');
    let got = null;
    const box = views.briefView({ request: 'old', goal: 'g' }, { onApply: (b) => { got = b; } });
    document.body.replaceChildren(box);
    expect(box.tagName).toBe('DETAILS');
    expect(box.open).toBe(false);
    box.querySelector('.und-acts button').click();
    box.querySelector('textarea').value = 'new request';
    box.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }));
    expect(got).toMatchObject({ request: 'new request', edited: true });
  });

  it('the site link follows the language', () => {
    expect(legal.siteUrl('terms', 'en')).toBe('https://kwy404.github.io/hivedesk/terms/');
    expect(legal.siteUrl('privacy', 'zh-CN')).toBe('https://kwy404.github.io/hivedesk/zh-Hans/privacy/');
  });
});

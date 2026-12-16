// @vitest-environment happy-dom
// No screen shows "undefined", "null", "NaN" or "[object Object]" when data is missing or partial, in any of the
// ten languages:
//   - every string of every language, formatted with missing, broken and object parameters,
//   - the element builder (ui/js/dom.js h, append, safeText) fed null, undefined, NaN and objects,
//   - Chirp feed cards (ui/chirp/feed/card.js) and names from empty and partial posts and people,
//   - Favo building blocks (ui/chirp/favo/kit.js: rows, stats, money, months, names, avatars) with holes,
//   - the global guard (ui/js/text-guard.js) scrubs late text and attributes but leaves answers and code alone.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOCALES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const TABLES = Object.fromEntries(LOCALES.map((c) => [c, JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', `${c}.json`), 'utf8'))]));
const BAD = /\[object Object\]|\b(?:undefined|null|NaN)\b/;

vi.mock('../../ui/js/net.js', async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    command: async () => { throw new Error('offline in this test'); },
    on: () => () => {},
    isOpen: () => false,
    withToken: (u) => u
  };
});
vi.mock('../../ui/js/store.js', () => ({ ui: {}, rev: {}, S: {}, extra: {}, onLive: () => () => {}, onEvent: () => () => {} }));

const tick = () => new Promise((r) => setTimeout(r, 30));

/** Everything a person can read or hear from a tree: its text and its placeholder, title and aria-label. */
function readable(root) {
  const parts = [root.textContent || ''];
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const a of ['placeholder', 'title', 'aria-label', 'alt']) { const v = el.getAttribute?.(a); if (v) parts.push(v); }
  }
  return parts.join('\n');
}
const expectClean = (root, what) => {
  const text = readable(root);
  const m = BAD.exec(text);
  expect(m ? `${what}: "${text.slice(Math.max(0, m.index - 40), m.index + 40)}"` : '').toBe('');
};

let i18n;
let dom;

beforeAll(async () => {
  globalThis.fetch = async (url) => {
    const m = /\/i18n\/([\w-]+)\.json/.exec(String(url));
    if (m && TABLES[m[1]]) return new Response(JSON.stringify(TABLES[m[1]]), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  localStorage.setItem('hivedesk.lang', 'en');
  i18n = await import('../../ui/js/i18n.js');
  await i18n.init('en');
  dom = await import('../../ui/js/dom.js');
});

describe('language files', () => {
  it('no string of any language says null, undefined or NaN by itself', () => {
    const bad = [];
    for (const c of LOCALES) for (const [k, v] of Object.entries(TABLES[c])) if (typeof v === 'string' && BAD.test(v)) bad.push(`${c} ${k}`);
    expect(bad).toEqual([]);
  });

  it('every string formats cleanly with missing, NaN and object parameters in all ten languages', async () => {
    const { format } = await import('../../i18n/index.js');
    const bad = [];
    for (const c of LOCALES) {
      for (const [k, msg] of Object.entries(TABLES[c])) {
        if (typeof msg !== 'string' || !msg.includes('{')) continue;
        const names = [...msg.matchAll(/\{\s*([\w.]+)/g)].map((m) => m[1]);
        const variants = [
          undefined, {},
          Object.fromEntries(names.map((n) => [n, undefined])),
          Object.fromEntries(names.map((n) => [n, null])),
          Object.fromEntries(names.map((n) => [n, NaN])),
          Object.fromEntries(names.map((n) => [n, { a: 1 }]))
        ];
        for (const p of variants) {
          let out = '';
          try { out = format(c, msg, p); } catch (err) { bad.push(`${c} ${k}: throws ${err.message}`); break; }
          if (BAD.test(out)) { bad.push(`${c} ${k}: ${out.slice(0, 80)}`); break; }
        }
      }
    }
    expect(bad.slice(0, 20)).toEqual([]);
  });
});

for (const code of LOCALES) {
  describe(`views with empty and partial data (${code})`, () => {
    beforeAll(async () => { await i18n.setLocale(code, { save: false }); });

    it('the element builder never prints missing values', () => {
      const { h, safeText } = dom;
      const box = h('div', {},
        h('span', { text: undefined }), h('span', { text: null }), h('span', { text: NaN }), h('span', { text: { a: 1 } }),
        h('b', {}, undefined, null, NaN, { a: 1 }, [undefined, [null, NaN]]),
        h('span', { text: '@undefined' }), h('span', { text: 'Total: NaN items' }),
        h('span', { tx: 'chirp.replyingTo', txArgs: { handle: undefined } }),
        h('button', { type: 'button', ta: 'chirp.act.like', title: safeText(undefined) }, h('span', { tx: 'chirp.poll.votes', txArgs: { n: NaN } })),
        h('input', { tp: 'chirp.compose.placeholder', txArgs: { name: null } }));
      expectClean(box, 'h()');
      expect(safeText(0)).toBe('0');
      expect(safeText('ok')).toBe('ok');
      expect(safeText(undefined, '?')).toBe('?');
      // code keeps what it says
      expect(h('code', { text: 'null' }).textContent).toBe('null');
    });

    it('formatters return nothing for missing dates and numbers', () => {
      const box = document.createElement('div');
      box.textContent = [i18n.fmtNumber(undefined), i18n.fmtNumber(NaN), i18n.fmtTime(undefined), i18n.fmtDate('nope'), i18n.fmtAgo(undefined),
        i18n.fmtBytes(undefined), i18n.fmtBytes(NaN), i18n.fmtDuration(NaN), dom.fmtBytes(null), dom.ago(NaN)].join(' | ');
      expectClean(box, 'formatters');
    });

    it('Chirp cards and names from empty and partial posts', async () => {
      const kit = await import('../../ui/chirp/feed/kit.js');
      const { card } = await import('../../ui/chirp/feed/card.js');
      kit.S.people.set('half', { id: 'half' });
      const posts = [
        { id: 'e1' },
        { id: 'e2', authorId: 'half', text: undefined, likes: undefined, at: undefined },
        { id: 'e3', authorId: 'ghost', text: '', at: NaN, replyTo: 'missing', community: undefined, crowd: {} },
        { id: 'e4', authorId: 'half', kind: 'audio', meta: { newspaper: true }, text: undefined },
        { id: 'e5', authorId: 'me', poll: { options: [{ label: undefined }, {}] }, media: { type: 'chart', points: [0, NaN, undefined] } },
        { id: 'e6', authorId: 'half', quoteOf: 'e1', media: { type: 'image', status: 'pending' } }
      ];
      const box = document.createElement('div');
      document.body.append(box);
      for (const p of posts) box.append(card(p));
      box.append(kit.nameRow(undefined), kit.nameRow('half'), kit.avatar(undefined), kit.empty('chirp.empty.feed'));
      expectClean(box, 'chirp');
      box.remove();
    });

    it('Favo rows, stats and money with holes', async () => {
      const fv = await import('../../ui/chirp/favo/kit.js');
      const box = document.createElement('div');
      box.append(
        fv.row({ title: undefined, sub: NaN, value: NaN }),
        fv.row({ title: fv.joinDot(undefined, 'Acme'), sub: fv.monthName(undefined), value: fv.money(undefined) }),
        fv.row({ lead: fv.avatar(undefined), title: fv.nameOf(undefined), value: fv.pct(NaN) }),
        fv.stat('favo.bank.balance', undefined, { sub: fv.date(undefined) }),
        fv.stat('favo.bank.balance', fv.money(NaN), { sub: fv.day(NaN) }),
        fv.btn('favo.pix.send', () => {}, { args: { n: undefined } }),
        fv.note('favo.pix.pick', { name: { a: 1 } }));
      expectClean(box, 'favo');
    });

    it('the guard scrubs late text and labels but not answers or code', async () => {
      const { installTextGuard, scrubNow } = await import('../../ui/js/text-guard.js');
      const root = document.createElement('section');
      document.body.append(root);
      installTextGuard(document.documentElement);
      const label = document.createElement('p');
      label.textContent = 'Score: NaN points';
      const field = document.createElement('input');
      field.setAttribute('placeholder', 'Search undefined');
      const answer = document.createElement('div');
      answer.className = 'cx-body';
      answer.textContent = 'In JSON, null means no value.';
      const code = document.createElement('code');
      code.textContent = 'let x = undefined;';
      root.append(label, field, answer, code);
      await tick();
      scrubNow(root);
      expect(label.textContent).toBe('Score: points');
      expect(field.getAttribute('placeholder')).toBe('Search');
      expect(answer.textContent).toContain('null');
      expect(code.textContent).toContain('undefined');
      root.remove();
    });
  });
}

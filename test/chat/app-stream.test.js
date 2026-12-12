// @vitest-environment happy-dom
// The whole chat window (ui/chat/app.js mountChat) with a backend that streams tricky answers in small pieces,
// the way the engine's assist.token frames arrive: while it streams the page never shows a word twice or a
// broken character, at the end the message shows what a reload of the history shows, the saved message is the
// exact text received, and copy, edit and regenerate keep the full text (line breaks, accents, emoji).
import { describe, it, expect, beforeAll } from 'vitest';
import { mountChat } from '../../ui/chat/app.js';
import { highlight } from '../../ui/js/highlight.js';
import * as store from '../../ui/chat/store.js';

const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
const squash = (s) => String(s).replace(/\s+/g, '');
const BROKEN = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|�/;

const ANSWER = [
  '## Resumo rápido \u{1F4DA}',
  '',
  'A fotossíntese é o processo em que a planta usa luz.',
  'Segunda linha do mesmo parágrafo.',
  '',
  '- clorofila \u{1F33F}',
  '- água e gás carbônico',
  '',
  '| Etapa | Onde |',
  '|---|---|',
  '| fase clara | tilacoides |',
  '',
  'Equação: $6CO_2 + 6H_2O \\to C_6H_{12}O_6 + 6O_2$',
  '',
  '$$',
  '\\Delta G = \\Delta H - T\\Delta S',
  '$$',
  '',
  '```python',
  'print("olá \u{1F600}")',
  '```',
  '',
  `Fonte: https://example.org/${'muito-longo/'.repeat(25)}fim`,
  '',
  'Família \u{1F468}‍\u{1F469}‍\u{1F467} encerrando.'
].join('\n');
const QUESTION = 'Explique a fotossíntese\ncom emoji \u{1F33F} e acentos: ação';

/** UTF-16 pieces of 1 to 6 units, so surrogate pairs are cut in half too. */
function pieces(s) {
  const out = [];
  let i = 0;
  let k = 0;
  while (i < s.length) { const n = 1 + (k++ % 6); out.push(s.slice(i, i + n)); i += n; }
  return out;
}

let root;
let chat;
const calls = [];
const seen = [];
let copied = '';

beforeAll(async () => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (s) => { copied = s; } }, configurable: true });
  root = document.createElement('div');
  document.body.append(root);
  const backend = {
    kind: 'fake',
    async status() { return { ready: true }; },
    async chat(o) {
      calls.push(o.messages.map((m) => ({ ...m })));
      let acc = '';
      let k = 0;
      for (const p of pieces(ANSWER)) {
        // A repaint of the thread in the middle (a language switch, a feature message) must not freeze the answer.
        if (++k === 40 && calls.length === 1) chat.refresh();
        o.onToken(p);
        acc += p;
        await frame();
        const body = root.querySelector('.cx-a:last-of-type .cx-body');
        seen.push({ acc, text: body ? body.textContent : '' });
      }
      return { text: ANSWER };
    }
  };
  chat = mountChat({ root, backend, mode: 'desktop', highlight: (c, l) => highlight(c, `x.${l || 'txt'}`) });
  await wait(10);
  await chat.send(QUESTION);
  await wait(10);
}, 30000);

describe('chat window streaming', () => {
  it('never shows a word twice or a broken character while it streams', () => {
    expect(seen.length).toBeGreaterThan(50);
    const words = ['Resumo', 'fotossíntese', 'Segunda', 'clorofila', 'tilacoides', 'encerrando'];
    for (const s of seen) {
      for (const w of words) expect(s.text.split(w).length - 1, `${w} after ${JSON.stringify(s.acc.slice(-20))}`).toBeLessThanOrEqual(1);
      expect(BROKEN.test(s.text), `broken character after ${JSON.stringify(s.acc.slice(-10))}`).toBe(false);
    }
  });

  it('the final message equals a fresh render of the saved history, which is the exact text received', async () => {
    const live = root.querySelector('.cx-a .cx-body');
    const conv = (await store.list())[0];
    expect(conv.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(conv.messages[0].content).toBe(QUESTION);
    expect(conv.messages[1].content).toBe(ANSWER);
    // A second window opening the conversation (history reload) shows the same thing.
    const other = document.createElement('div');
    document.body.append(other);
    const again = mountChat({ root: other, backend: { kind: 'fake', status: async () => ({ ready: true }), chat: async () => ({ text: '' }) }, mode: 'desktop', highlight: (c, l) => highlight(c, `x.${l || 'txt'}`) });
    await again.openConv(conv.id);
    const reloaded = other.querySelector('.cx-a .cx-body');
    expect(reloaded.innerHTML).toBe(live.innerHTML);
    expect(other.querySelector('.cx-u .cx-bubble').textContent).toBe(QUESTION);
    again.destroy();
    for (const w of ['Resumo rápido \u{1F4DA}', 'Segunda linha do mesmo parágrafo.', 'fase clara', 'print("olá \u{1F600}")', 'Família \u{1F468}‍\u{1F469}‍\u{1F467} encerrando.']) {
      expect(live.textContent).toContain(w);
    }
    expect(live.querySelectorAll('math').length).toBe(2);
    expect(live.querySelector('table')).toBeTruthy();
    expect(live.querySelector('a[href^="https://example.org/"]').getAttribute('href')).toBe(`https://example.org/${'muito-longo/'.repeat(25)}fim`);
  });

  it('the last piece of the stream is what stays: the incremental render ends as the full render', () => {
    const last = seen[seen.length - 1];
    expect(last.acc).toBe(ANSWER);
    expect(squash(last.text)).toBe(squash(root.querySelector('.cx-a .cx-body').textContent));
  });

  it('copy keeps the full text of the answer and of the question', async () => {
    root.querySelector('.cx-a .cx-act').click();
    await wait(5);
    expect(copied).toBe(ANSWER);
    root.querySelector('.cx-u .cx-act').click();
    await wait(5);
    expect(copied).toBe(QUESTION);
    root.querySelector('.cx-a [data-copy-code]').click();
    await wait(5);
    expect(copied).toBe('print("olá \u{1F600}")');
  });

  it('regenerate sends the same history and replaces the answer', async () => {
    const before = calls.length;
    root.querySelector('.cx-a .cx-act[data-ta="cx.regenerate"]').click();
    for (let i = 0; i < 400 && calls.length === before; i++) await wait(5);
    for (let i = 0; i < 2000 && root.querySelector('.cx-typing'); i++) await wait(5);
    await wait(10);
    expect(calls[before]).toEqual(calls[0]);
    expect(calls[0]).toEqual([{ role: 'user', content: QUESTION }]);
    expect(root.querySelectorAll('.cx-a').length).toBe(1);
    expect(chat.current.messages[1].content).toBe(ANSWER);
  });

  it('edit puts the whole question back in the box, line breaks included', () => {
    root.querySelector('.cx-u .cx-act[data-ta="cx.edit"]').click();
    expect(root.querySelector('.cx-input').value).toBe(QUESTION);
  });
});

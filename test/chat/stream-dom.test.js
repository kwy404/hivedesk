// @vitest-environment happy-dom
// Streamed answers through the real chat rendering code (ui/chat/markdown.js, stream-render.js, math.js and the
// code highlighter), in a DOM: tricky texts arrive in pieces of every size, split in the middle of accented
// letters and emoji (as bytes decoded with TextDecoder stream:true, the way the engine reads the model, and as
// UTF-16 halves), long URLs, tables, code fences opened mid-stream, inline and block LaTeX. After every piece
// the incremental render never shows a word twice, and at the end it shows exactly what the whole answer shows.
import { describe, it, expect } from 'vitest';
import { renderMarkdown } from '../../ui/chat/markdown.js';
import { createStreamRenderer } from '../../ui/chat/stream-render.js';
import { highlight } from '../../ui/js/highlight.js';

const hl = (code, lang) => highlight(code, `x.${lang || 'txt'}`);
const render = (src, growing) => renderMarkdown(src, { highlight: hl, copyLabel: 'Copy', streaming: growing });
const squash = (s) => String(s).replace(/\s+/g, '');

/** Pieces of `str` of `n` UTF-16 units: surrogate pairs and joiner sequences are cut in half on purpose. */
const unitChunks = (str, n) => { const out = []; for (let i = 0; i < str.length; i += n) out.push(str.slice(i, i + n)); return out; };
/** Pieces as the engine produces them: the UTF-8 bytes cut every `n` bytes, decoded with stream:true. */
function byteChunks(str, n) {
  const bytes = new TextEncoder().encode(str);
  const dec = new TextDecoder('utf-8');
  const out = [];
  for (let i = 0; i < bytes.length; i += n) out.push(dec.decode(bytes.subarray(i, i + n), { stream: true }));
  out.push(dec.decode());
  return out.filter((s) => s !== '');
}

const EMOJI = 'Ol\u00e1 \u{1F600}\u{1F44D}\u{1F3FD} fam\u00edlia \u{1F468}\u200D\u{1F469}\u200D\u{1F467} bandeira \u{1F1E7}\u{1F1F7} pronto \u2764\uFE0F fim.';
const ACCENTS = 'A\u00e7\u00e3o e cora\u00e7\u00e3o: est\u00e1 \u00f3timo, n\u00e3o \u00e9? \u00dcber stra\u00dfe, gar\u00e7on, na\u00efve, \u00f1and\u00fa, \u0434\u043e\u0431\u0440\u043e, \u4f60\u597d, \u3053\u3093\u306b\u3061\u306f.';
const URL = `https://example.com/${'caminho/'.repeat(30)}arquivo.html?consulta=${'x'.repeat(120)}`;

const CASES = {
  accents: { src: ACCENTS, text: ACCENTS },
  emoji: { src: EMOJI, text: EMOJI },
  'long url': { src: `Veja ${URL} e depois volte.`, text: `Veja ${URL} e depois volte.` },
  'line breaks and lists': {
    src: 'Linha um\nLinha dois\n\nPar\u00e1grafo dois.\n\n- item alfa\n- item beta\n\n1. primeiro\n2. segundo\n3. terceiro\n\nTexto final.',
    text: 'Linha umLinha doisPar\u00e1grafo dois.item alfaitem betaprimeirosegundoterceiroTexto final.'
  },
  table: {
    src: 'Tabela:\n\n| Nome | Cidade | Nota |\n|:--|:--:|--:|\n| Jo\u00e3o | S\u00e3o Paulo | 9,5 |\n| Ana \u{1F600} | Bras\u00edlia | 10 |\n\nDepois da tabela.',
    text: 'Tabela:NomeCidadeNotaJo\u00e3oS\u00e3o Paulo9,5Ana \u{1F600}Bras\u00edlia10Depois da tabela.'
  },
  'code fence': {
    src: 'Antes do c\u00f3digo:\n\n```js\nconst s = \'ol\u00e1 \u{1F600}\';\nif (a < b && c > d) { return "<b>"; }\n\n// coment\u00e1rio\n```\n\nDepois do c\u00f3digo.',
    text: 'Antes do c\u00f3digo:jsCopyconst s = \'ol\u00e1 \u{1F600}\';if (a < b && c > d) { return "<b>"; }// coment\u00e1rioDepois do c\u00f3digo.'
  },
  'code fence without a language and an unclosed tail': {
    src: 'Exemplo:\n```\nlinha 1\nlinha 2',
    text: 'Exemplo:textCopylinha 1linha 2'
  },
  latex: {
    src: 'A f\u00f3rmula $E = mc^2$ e \\(a^2 + b^2 = c^2\\) valem.\n\n$$\n\\frac{1}{2} + \\sqrt{x}\n$$\n\nE tamb\u00e9m \\[ \\sum_{i=1}^{n} i \\] no fim.\n\nFim do texto.'
  },
  'mixed answer': {
    src: '## T\u00edtulo\n\nTexto com **negrito**, *it\u00e1lico* e `c\u00f3digo`.\n\n> cita\u00e7\u00e3o\n\n- [x] feito\n- [ ] por fazer\n\n---\n\n```python\nprint("ol\u00e1")\n```\n\nFim.'
  }
};

/** Words of the source that appear once and outside markup: a word seen twice in the DOM is a duplicate. */
function markers(src) {
  const words = src.replace(/https?:\/\/\S+/g, ' ').split(/[^\p{L}]+/u).filter((w) => w.length >= 5);
  const count = new Map();
  for (const w of words) count.set(w, (count.get(w) || 0) + 1);
  return [...count].filter(([, n]) => n === 1).map(([w]) => w);
}
const occurrences = (hay, needle) => hay.split(needle).length - 1;

function stream(src, pieces) {
  const root = document.createElement('div');
  const r = createStreamRenderer(root, render);
  let acc = '';
  const marks = markers(src);
  for (const p of pieces) {
    acc += p;
    r.update(acc);
    const text = root.textContent;
    for (const m of marks) if (occurrences(text, m) > 1) throw new Error(`"${m}" shown twice after ${JSON.stringify(acc.slice(-30))}`);
    // A half emoji never reaches the page: no lone surrogate and no replacement character.
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]|\uFFFD/.test(text)) throw new Error(`broken character after ${JSON.stringify(acc.slice(-12))}`);
  }
  expect(acc).toBe(src);
  return root;
}

describe('streamed chat answers in the DOM', () => {
  for (const [name, c] of Object.entries(CASES)) {
    it(`${name}: every piece size and byte split renders once and ends as the whole answer`, () => {
      const whole = document.createElement('div');
      whole.innerHTML = render(c.src, false);
      if (c.text) expect(squash(whole.textContent)).toBe(squash(c.text));
      const splits = [
        ...[1, 2, 3, 5, 8, 13].map((n) => unitChunks(c.src, n)),
        ...[1, 2, 3, 7].map((n) => byteChunks(c.src, n)),
        [c.src]
      ];
      for (const pieces of splits) {
        const root = stream(c.src, pieces);
        expect(squash(root.textContent)).toBe(squash(whole.textContent));
      }
    });
  }

  it('the byte splitter itself never breaks a character (as the engine reads the model)', () => {
    for (const n of [1, 2, 3, 5]) expect(byteChunks(EMOJI + ACCENTS, n).join('')).toBe(EMOJI + ACCENTS);
  });

  it('long URLs and words can wrap, code and tables scroll in their own box', () => {
    const root = document.createElement('div');
    root.innerHTML = render(CASES['long url'].src + '\n\n' + CASES.table.src + '\n\n' + CASES['code fence'].src, false);
    expect(root.querySelector('a').getAttribute('href')).toBe(URL);
    expect(root.querySelector('.cx-table > table')).toBeTruthy();
    expect(root.querySelector('.cx-code pre code')).toBeTruthy();
  });

  it('display math written on one line with text after it keeps that text', () => {
    const root = document.createElement('div');
    root.innerHTML = render('$$x^2$$ e depois o resto da frase.', false);
    expect(root.querySelector('math')).toBeTruthy();
    expect(root.textContent).toContain('e depois o resto da frase.');
  });

  it('inline $$...$$ inside a sentence renders as math', () => {
    const root = document.createElement('div');
    root.innerHTML = render('A conta $$1 + 1 = 2$$ est\u00e1 certa.', false);
    expect(root.querySelector('math')).toBeTruthy();
    expect(root.textContent).not.toContain('$$');
    expect(root.textContent).toContain('est\u00e1 certa.');
  });

  it('single newlines are line breaks, blank lines are paragraphs', () => {
    const root = document.createElement('div');
    root.innerHTML = render(CASES['line breaks and lists'].src, false);
    expect(root.querySelectorAll('p').length).toBe(3);
    expect(root.querySelector('p').innerHTML).toBe('Linha um<br>Linha dois');
    expect(root.querySelectorAll('ul > li').length).toBe(2);
    expect(root.querySelectorAll('ol > li').length).toBe(3);
  });
});

describe('math in a sentence', () => {
  it('\\[...\\] inside a sentence renders as math', () => {
    const root = document.createElement('div');
    root.innerHTML = render('E também \\[ \\sum_{i=1}^{n} i \\] no fim.', false);
    expect(root.querySelector('math')).toBeTruthy();
    expect(root.textContent).not.toContain('\\[');
    expect(root.textContent).toContain('no fim.');
  });
});

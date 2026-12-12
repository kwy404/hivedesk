// The human writing style pass: dashes, emoji and filler openers out, code, ranges and math untouched, and the
// streamed text equal to the whole text pass for any chunking.
import { describe, it, expect } from 'vitest';
import { humanize, humanizeText, humanizeStream, styleRule, isEmoji } from '../../src/style/humanize.js';

const EM = '\u2014';
const EN = '\u2013';
const h = (s, o) => humanizeText(s, o);

/** Streams text in pieces of the given sizes and returns what reached the callback. */
function streamed(text, sizes, o) {
  let got = '';
  const s = humanizeStream((t) => { got += t; }, o);
  let i = 0, k = 0;
  while (i < text.length) { const n = sizes[k++ % sizes.length]; s.push(text.slice(i, i + n)); i += n; }
  const end = s.end();
  expect(end).toBe(got);
  return got;
}

describe('dashes', () => {
  it('replaces em and en dashes with commas, colons or periods', () => {
    expect(h(`A fotossintese ${EM} que acontece nas folhas ${EM} produz glicose.`)).toBe('A fotossintese, que acontece nas folhas, produz glicose.');
    expect(h(`isso${EM}aquilo`)).toBe('isso, aquilo');
    expect(h(`**RAM** ${EM} guarda os dados em uso`)).toBe('**RAM**: guarda os dados em uso');
    expect(h(`- Mitocondria ${EM} produz energia\n- Ribossomo ${EN} faz proteinas`)).toBe('- Mitocondria: produz energia\n- Ribossomo: faz proteinas');
    expect(h(`Ela respondeu, ${EM} sem pensar`)).toBe('Ela respondeu, sem pensar');
    expect(h(`Fim ${EM}\nNovo`)).toBe('Fim.\nNovo');
    expect(h(`${EM} Oi, tudo bem?\n${EM} Tudo.`)).toBe('- Oi, tudo bem?\n- Tudo.');
  });

  it('keeps ranges, minus signs and hyphens, and turns en dash ranges into hyphens', () => {
    expect(h(`paginas 10${EN}20 e anos 1990 ${EN} 2000`)).toBe('paginas 10-20 e anos 1990 - 2000');
    expect(h('de 10-20 graus, x = -3, 5 - 2 = 3, bem-vindo, --force')).toBe('de 10-20 graus, x = -3, 5 - 2 = 3, bem-vindo, --force');
  });

  it('never touches code blocks, inline code or display math', () => {
    const code = `Veja:\n\n\`\`\`js\nconst a = 'x ${EM} y'; // ${EM} \u{1F389}\n\`\`\`\n\nDepois ${EM} pronto.`;
    expect(h(code)).toBe(`Veja:\n\n\`\`\`js\nconst a = 'x ${EM} y'; // ${EM} \u{1F389}\n\`\`\`\n\nDepois, pronto.`);
    expect(h(`Use \`a ${EM} b\` aqui ${EM} ok`)).toBe(`Use \`a ${EM} b\` aqui, ok`);
    expect(h(`$$a ${EN} b$$ e c ${EM} d`)).toBe(`$$a ${EN} b$$ e c, d`);
    expect(h(`~~~\n${EM}\n~~~\n${EM} x`)).toBe(`~~~\n${EM}\n~~~\n- x`);
  });
});

describe('emoji and filler', () => {
  it('removes emoji unless allowed, keeping symbols used in text', () => {
    expect(h('Pronto! \u{1F389}')).toBe('Pronto!');
    expect(h('- \u{1F680} Rapido\n- \u2705 Simples')).toBe('- Rapido\n- Simples');
    expect(h('Obrigado \u{1F44D}\u{1F3FD} de novo \u2764\uFE0F')).toBe('Obrigado de novo');
    expect(h('Passo 1\uFE0F\u20E3 feito')).toBe('Passo 1 feito');
    expect(h('\u{A9} 2026 Marca\u2122 A \u2192 B, \u2713 ok')).toBe('\u{A9} 2026 Marca\u2122 A \u2192 B, \u2713 ok');
    expect(h('Bandeira \u{1F1E7}\u{1F1F7} aqui')).toBe('Bandeira aqui');
    expect(h('Pronto! \u{1F389}', { emoji: true })).toBe('Pronto! \u{1F389}');
    expect(isEmoji('\u{1F600}')).toBe(true);
    expect(isEmoji('\u{A9}')).toBe(false);
  });

  it('drops filler openers only when an answer follows', () => {
    expect(h('Claro! Aqui esta o resumo:')).toBe('Aqui esta o resumo:');
    expect(h('Otima pergunta! A resposta e 4.')).toBe('A resposta e 4.');
    expect(h('Ótima pergunta! \u{1F60A} A resposta e 4.')).toBe('A resposta e 4.');
    expect(h('Com certeza, a capital e Paris.')).toBe('A capital e Paris.');
    expect(h('Great question! It is 4.')).toBe('It is 4.');
    expect(h('Claro!')).toBe('Claro!');
    expect(h('Claro e o nome de uma operadora.')).toBe('Claro e o nome de uma operadora.');
    expect(h('A resposta: claro! sim.')).toBe('A resposta: claro! sim.');
    expect(h('Claro! Aqui', { filler: false })).toBe('Claro! Aqui');
    expect(humanize(`Claro! A ${EM} B \u{1F389}`).changes).toEqual({ dashes: 1, emoji: 1, filler: 1 });
  });
});

describe('streaming', () => {
  const samples = [
    `Claro! A fotossintese ${EM} nas folhas ${EM} produz glicose \u{1F331}.\n\n**RAM** ${EM} memoria\n\n\`\`\`py\nx = 'a ${EM} b'  # \u{1F389}\n\`\`\`\nPaginas 10${EN}20, \`c ${EM} d\` e $$x ${EN} y$$ fim ${EM}\n${EM} Oi`,
    `Sure! Done \u{1F44D}\u{1F3FD} now.\n- \u{1F680} Fast ${EM} really\n~~~\n${EM}\n~~~`,
    'Texto simples sem nada para mudar, com 10-20 e -3.'
  ];
  for (const [i, text] of samples.entries()) {
    it(`gives the same text as the whole pass for any chunk size (sample ${i + 1})`, () => {
      const whole = h(text);
      for (const sizes of [[1], [2], [3, 1, 7], [5], [11, 2], [text.length]]) expect(streamed(text, sizes)).toBe(whole);
    });
  }

  it('matches the whole pass on random texts and random chunking, and stays fast on long answers', () => {
    let seed = 7;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const parts = ['Claro! ', 'texto ', EM, EN, ' ', '\n', '\n```js\nx ' + EM + ' y\n```\n', '`a ' + EM + '`', '$$1' + EN + '2$$', '10', '-', '\u{1F389}', '\u{1F44D}\u{1F3FD}', '1\uFE0F\u20E3', '**B** ', '- item ', ', ', '.', 'é', '\u{1F1E7}\u{1F1F7}'];
    for (let n = 0; n < 150; n++) {
      let text = '';
      for (let i = 0; i < 25; i++) text += parts[rnd(parts.length)];
      const whole = h(text);
      expect(whole).not.toMatch(/[\u{1f389}\u{1f44d}]/u);
      expect(streamed(text, [1 + rnd(6), 1 + rnd(3)])).toBe(whole);
    }
    const long = `Paragrafo com ${EM} travessao e 10${EN}20 e \`code\` \u{1F389}.\n`.repeat(500);
    const t0 = Date.now();
    streamed(long, [4]);
    expect(Date.now() - t0).toBeLessThan(1500);
  });

  it('streams text early instead of holding it to the end', () => {
    const got = [];
    const s = humanizeStream((t) => got.push(t));
    s.push('A capital da Franca e Paris, ');
    s.push('uma cidade grande');
    expect(got.join('')).toContain('A capital da Franca e Paris,');
    s.reset();
    s.push('Novo');
    expect(s.end()).toBe('Novo');
  });
});

describe('rule', () => {
  it('names the rules for the system prompt and follows the emoji setting', () => {
    expect(styleRule()).toMatch(/em dash/);
    expect(styleRule()).toMatch(/No emoji/);
    expect(styleRule({ emoji: true })).toMatch(/Emoji are fine/);
    expect(styleRule()).not.toMatch(/[\u2013\u2014]/);
  });
});

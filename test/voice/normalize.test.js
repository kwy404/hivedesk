// What the voices say for what is written: pt-BR and English numbers, dates, money, percentages, times, ordinals,
// abbreviations, English words in Portuguese, and Markdown, code, tables, lists, links and e-mails turned into
// speech instead of being read symbol by symbol. Also the breath groups of long sentences and the word error rate.
import { describe, it, expect } from 'vitest';
import { normalizePtBR, normalizeEn, normalizeForSpeech, stripForSpeech, numberEn, ordinalEn, yearEn, roman, numberPt } from '../../src/talk/normalize.js';
import { breathGroups, breathMs, prosodyFor } from '../../src/talk/prosody.js';
import { wordErrorRate, werWords, editDistance, pooledWer } from '../../src/voice/wer.js';

describe('pt-BR: numbers, money, dates and percentages', () => {
  const cases = [
    ['R$ 1.899,90', 'mil oitocentos e noventa e nove reais e noventa centavos'],
    ['R$ 0,50', 'cinquenta centavos'],
    ['R$ 1,5 mil', 'um vírgula cinco mil reais'],
    ['R$ 3 bilhões', 'três bilhões de reais'],
    ['€ 20', 'vinte euros'],
    ['US$ 1', 'um dólar'],
    ['25/12/2025', 'vinte e cinco de dezembro de dois mil e vinte e cinco'],
    ['01/01/2000', 'primeiro de janeiro de dois mil'],
    ['3/4/99', 'três de abril de mil novecentos e noventa e nove'],
    ['em 2025-03-12', 'em doze de março de dois mil e vinte e cinco'],
    ['15%', 'quinze por cento'],
    ['0,5%', 'zero vírgula cinco por cento'],
    ['100%', 'cem por cento'],
    ['às 14h30', 'às catorze e trinta'],
    ['às 14:30h', 'às catorze e trinta'],
    ['às 00:00', 'às meia-noite'],
    ['2h', 'duas horas'],
    ['12 °C', 'doze graus'],
    ['2ª feira', 'segunda feira'],
    ['3º andar', 'terceiro andar'],
    ['203 milhões', 'duzentos e três milhões'],
    ['1.000.000', 'um milhão'],
    ['3,14', 'três vírgula catorze'],
    ['-3', 'menos três'],
    ['de 10-20 anos', 'de dez a vinte anos'],
    ['3x por dia', 'três vezes por dia'],
    ['1x', 'uma vez'],
    ['5 km', 'cinco quilômetros'],
    ['1 kg', 'um quilo'],
    ['10 GB', 'dez gigas']
  ];
  it.each(cases)('%s', (written, said) => expect(normalizePtBR(written)).toBe(said));

  it('agrees in gender with what is counted', () => {
    expect(normalizePtBR('2 semanas e 2 meses')).toBe('duas semanas e dois meses');
    expect(normalizePtBR('1 vez')).toBe('uma vez');
    expect(normalizePtBR('200 pessoas')).toBe('duzentas pessoas');
    expect(normalizePtBR('22 problemas')).toBe('vinte e dois problemas');
  });

  it('reads roman numerals of centuries, chapters, kings and popes', () => {
    expect(normalizePtBR('Século XXI')).toBe('Século vinte e um');
    expect(normalizePtBR('no séc. XIX')).toBe('no século dezenove');
    expect(normalizePtBR('Capítulo IV')).toBe('Capítulo quatro');
    expect(normalizePtBR('Dom Pedro II')).toBe('Dom Pedro segundo');
    expect(normalizePtBR('Papa Bento XVI')).toBe('Papa Bento dezesseis');
    expect(normalizePtBR('Rainha Elizabeth II')).toBe('Rainha Elizabeth segunda');
    expect(roman('MMXXV')).toBe(0);
    expect(roman('XIV')).toBe(14);
    expect(roman('IIII')).toBe(0);
  });

  it('spells documents and phones digit by digit', () => {
    expect(normalizePtBR('(11) 98765-4321')).toBe('(onze) nove oito sete seis cinco quatro três dois um');
    expect(normalizePtBR('CEP 01310-100')).toMatch(/^cép /);
  });

  it('says abbreviations, chat shorthand, acronyms and English words like a Brazilian', () => {
    expect(normalizePtBR('A Dra. Ana e o Sr. João')).toBe('A doutora Ana e o senhor João');
    expect(normalizePtBR('pq vc n veio hj?')).toBe('porque você n veio hoje?');
    expect(normalizePtBR('Manda o link do YouTube pelo WhatsApp')).toBe('Manda o línqui do iutúbi pelo uótsap');
    expect(normalizePtBR('o INSS e o IBGE')).toBe('o i ene ésse ésse e o i bê gê é');
    expect(normalizePtBR('a NASA e a FIFA')).toBe('a Nasa e a Fifa');
    expect(normalizePtBR('baixa o PDF')).toBe('baixa o pê dê éfe');
  });

  it('keeps the feeling marks the voice uses for intonation', () => {
    expect(normalizePtBR('Parabéns! Você passou no ENEM com 780 pontos!')).toBe('Parabéns! Você passou no Enem com setecentos e oitenta pontos!');
    expect(normalizePtBR('Tudo bem?')).toBe('Tudo bem?');
  });
});

describe('no robotic reading of Markdown, code, tables, lists or links', () => {
  it('a code block becomes one sentence in the voice language', () => {
    expect(normalizePtBR('Rode isto:\n```js\nconsole.log(1)\n```\nPronto.')).toBe('Rode isto: o código está na tela. Pronto.');
    expect(normalizeEn('Run:\n```\nnpm test\n```')).toBe('Run: the code is on the screen.');
    expect(stripForSpeech('```py\nprint(1)', 'es')).toBe('el código está en la pantalla.');
    expect(normalizePtBR('use `npm install`')).toBe('use npm install');
  });

  it('a web address is said as its site, an e-mail with arroba', () => {
    expect(normalizePtBR('Veja https://www.exemplo.com.br/a/b?c=1 agora')).toBe('Veja exemplo ponto com ponto br agora');
    expect(normalizeEn('Go to https://github.com/x/y.')).toBe('Go to github dot com.');
    expect(normalizePtBR('Escreve para joao.silva@gmail.com')).toBe('Escreve para joao silva arroba gmail ponto com');
    expect(normalizePtBR('[a página](https://x.com) tem tudo')).toBe('a página tem tudo');
    expect(normalizePtBR('![foto](a.png) legal')).toBe('legal');
  });

  it('a table is read row by row, cells with commas', () => {
    expect(normalizePtBR('| Item | Preço |\n|---|---:|\n| Arroz | R$ 5,00 |\n| Feijão | R$ 8,50 |')).toBe('Item, Preço. Arroz, cinco reais. Feijão, oito reais e cinquenta centavos.');
  });

  it('short list items in one breath, long ones each as a sentence, headings with a pause', () => {
    expect(normalizePtBR('Você vai precisar de:\n- arroz\n- feijão\n- ovos')).toBe('Você vai precisar de: arroz, feijão e ovos.');
    expect(normalizeEn('Bring:\n* water\n* a hat')).toBe('Bring: water and a hat.');
    expect(normalizePtBR('## Passos\n1. Abra o aplicativo e entre na sua conta agora\n2. Toque em Salvar\n\nPronto!')).toBe('Passos. Abra o aplicativo e entre na sua conta agora. Toque em Salvar. Pronto!');
  });

  it('bold, italics, quotes, emoji and stray symbols go', () => {
    expect(normalizePtBR('**Atenção**: _isso_ é ~~velho~~ \u{1F600}\u{1F44D}')).toBe('Atenção: isso é velho');
    expect(normalizePtBR('> uma citação')).toBe('uma citação');
    expect(stripForSpeech('# Titre *gras*', 'fr')).toBe('Titre gras');
  });
});

describe('English: numbers, money, dates, times and percentages', () => {
  it('numbers, ordinals and years', () => {
    expect(numberEn(0)).toBe('zero');
    expect(numberEn(15)).toBe('fifteen');
    expect(numberEn(42)).toBe('forty-two');
    expect(numberEn(1299)).toBe('one thousand two hundred ninety-nine');
    expect(numberEn(8300000)).toBe('eight million three hundred thousand');
    expect(ordinalEn(1)).toBe('first');
    expect(ordinalEn(12)).toBe('twelfth');
    expect(ordinalEn(23)).toBe('twenty-third');
    expect(ordinalEn(40)).toBe('fortieth');
    expect(yearEn(1999)).toBe('nineteen ninety-nine');
    expect(yearEn(2005)).toBe('two thousand five');
    expect(yearEn(2024)).toBe('twenty twenty-four');
    expect(yearEn(1905)).toBe('nineteen oh five');
    expect(yearEn(1900)).toBe('nineteen hundred');
  });

  const cases = [
    ['$1,299.99', 'one thousand two hundred ninety-nine dollars and ninety-nine cents'],
    ['$1', 'one dollar'],
    ['$0.25', 'twenty-five cents'],
    ['$2.5 million', 'two point five million dollars'],
    ['€30', 'thirty euros'],
    ['20% off', 'twenty percent off'],
    ['on 12/25/2025', 'on December twenty-fifth, twenty twenty-five'],
    ['by 2025-03-12', 'by March twelfth, twenty twenty-five'],
    ['March 5, 2024', 'March fifth, twenty twenty-four'],
    ['at 3:30 pm', 'at three thirty p m'],
    ['at 9am', 'at nine a m'],
    ['at 10:05', 'at ten oh five'],
    ['at 7:00', "at seven o'clock"],
    ['the 21st floor', 'the twenty-first floor'],
    ['in 1999', 'in nineteen ninety-nine'],
    ['8.3 million', 'eight point three million'],
    ['-4 degrees', 'minus four degrees'],
    ['Dr. Smith & Mr. Jones', 'Doctor Smith and Mister Jones']
  ];
  it.each(cases)('%s', (written, said) => expect(normalizeEn(written)).toBe(said));

  it('other languages keep their own words and only lose the Markdown', () => {
    expect(normalizeForSpeech('**Hola** https://ejemplo.es', 'es')).toBe('Hola ejemplo punto es');
    expect(normalizeForSpeech('Visite https://a.fr', 'fr')).toBe('Visite a point fr');
  });
});

describe('breath groups', () => {
  it('short sentences stay whole', () => {
    expect(breathGroups('Oi, tudo bem?')).toEqual(['Oi, tudo bem?']);
    expect(breathGroups('')).toEqual([]);
  });

  it('a long sentence breathes at commas, then before a joining word, never three words alone', () => {
    const long = 'Ontem eu fui ao mercado com a minha irmã, compramos frutas, verduras e pão fresco, e depois voltamos para casa caminhando devagar porque estava um dia lindo de sol.';
    const g = breathGroups(long);
    expect(g.length).toBeGreaterThan(1);
    expect(g.join(' ')).toBe(long);
    for (const x of g) expect(x.split(' ').length).toBeGreaterThanOrEqual(3);
    const en = breathGroups('I think the best plan is to start early in the morning and finish the hardest part before lunch because the afternoon is always busy here.');
    expect(en[0]).toBe('I think the best plan is to start early in the morning');
    expect(breathGroups('Custa 1,5 mil reais e vale cada centavo que você vai pagar por ele hoje mesmo na loja do centro da cidade.').some((x) => /^5 mil/.test(x))).toBe(false);
  });

  it('the breath is shorter than the pause after a sentence and steady for the same text', () => {
    const b = breathMs('uma parte qualquer,', 'amigavel');
    expect(b).toBeGreaterThan(100);
    expect(b).toBeLessThan(prosodyFor('Uma frase comum de oito palavras aqui mesmo.', { style: 'amigavel' }).pauseMs);
    expect(breathMs('uma parte qualquer,', 'amigavel')).toBe(b);
    expect(breathMs('x', 'serio')).toBeGreaterThan(breathMs('x', 'motivador'));
  });
});

describe('word error rate', () => {
  it('compares spoken words, not spelling: digits and words, accents, case and punctuation match', () => {
    expect(wordErrorRate('O celular custa R$ 1.899,90 e está com 15% de desconto.', 'o celular custa mil oitocentos e noventa e nove reais e noventa centavos e esta com quinze por cento de desconto', 'pt-BR').wer).toBe(0);
    expect(wordErrorRate('Your appointment is at 3:30 pm.', 'Your appointment is at three thirty PM', 'en').wer).toBe(0);
    expect(werWords("I'm here!", 'en')).toEqual(['im', 'here']);
  });

  it('counts substitutions, deletions and insertions', () => {
    expect(editDistance(['a', 'b', 'c'], ['a', 'x', 'c'])).toBe(1);
    expect(editDistance(['a', 'b', 'c'], ['a', 'c'])).toBe(1);
    expect(editDistance(['a', 'b'], ['a', 'b', 'c', 'd'])).toBe(2);
    expect(editDistance([], ['a'])).toBe(1);
    const r = wordErrorRate('um dois três quatro', 'um dois três', 'pt-BR');
    expect(r).toEqual({ wer: 0.25, errors: 1, words: 4 });
    expect(wordErrorRate('', 'algo', 'pt-BR').wer).toBe(1);
    expect(wordErrorRate('', '', 'pt-BR').wer).toBe(0);
  });

  it('pools by words, so a long sentence weighs more', () => {
    expect(pooledWer([{ errors: 1, words: 10 }, { errors: 1, words: 2 }])).toBeCloseTo(2 / 12);
    expect(pooledWer([])).toBe(0);
  });
});

describe('the existing number reader still holds', () => {
  it('pt-BR cardinal', () => expect(numberPt(780)).toBe('setecentos e oitenta'));
});

// Text to speech normalization: what a voice should SAY for what is written. Piper reads text through
// espeak-ng, which gets Brazilian numbers, dates, money, times, abbreviations and English words wrong
// ("1.500" as one point five, "R$ 10,50" letter by letter, "WhatsApp" with Portuguese letters). This turns
// them into plain words before the voice sees them. Pure, isomorphic (no node: imports), so the window
// and the Android app can use it too.

const UNITS = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const TENS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const HUNDREDS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const fem = (w) => w.replace(/\bum$/, 'uma').replace(/\bdois$/, 'duas').replace(/entos$/, 'entas');

/** 0..999 in words. */
function upTo999(n, f) {
  if (n === 100) return 'cem';
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts = [];
  if (h) parts.push(f ? fem(HUNDREDS[h]) : HUNDREDS[h]);
  if (r) {
    if (r < 20) parts.push(f ? fem(UNITS[r]) : UNITS[r]);
    else {
      const u = r % 10;
      parts.push(u ? `${TENS[Math.floor(r / 10)]} e ${f ? fem(UNITS[u]) : UNITS[u]}` : TENS[Math.floor(r / 10)]);
    }
  }
  return parts.join(' e ') || 'zero';
}

/**
 * A whole number in Brazilian Portuguese words.
 * @param {number|string} value  0 .. 999 999 999 999 999 (larger numbers are read digit by digit)
 * @param {{ feminine?: boolean }} [o]  "duas", "uma", "duzentas" (duas horas, uma pessoa)
 */
export function numberPt(value, o = {}) {
  const s = String(value).replace(/^0+(?=\d)/, '');
  if (!/^\d+$/.test(s)) return String(value);
  if (s.length > 15) return digitsPt(s);
  let n = Number(s);
  if (n === 0) return 'zero';
  const f = !!o.feminine;
  const scales = [['', ''], ['mil', 'mil'], ['milhão', 'milhões'], ['bilhão', 'bilhões'], ['trilhão', 'trilhões']];
  const groups = [];
  for (let i = 0; n > 0; i++, n = Math.floor(n / 1000)) groups.push({ v: n % 1000, i });
  const words = [];
  const nonZero = groups.filter((g) => g.v);
  for (const g of groups.slice().reverse()) {
    if (!g.v) continue;
    // the thousands group agrees in gender with the thing counted (duzentas mil pessoas), millions are masculine
    const gf = f && g.i <= 1;
    let w;
    if (g.i === 0) w = upTo999(g.v, gf);
    else if (g.i === 1) w = g.v === 1 ? 'mil' : `${upTo999(g.v, gf)} mil`;
    else w = `${upTo999(g.v, false)} ${g.v === 1 ? scales[g.i][0] : scales[g.i][1]}`;
    words.push({ w, g });
  }
  // "e" before the last group when it is below one hundred or a round hundred: mil e quinhentos, dois mil e um
  let out = '';
  words.forEach(({ w, g }, k) => {
    if (k === 0) { out = w; return; }
    const last = g === nonZero[0];
    const joinE = last && (g.v < 100 || g.v % 100 === 0);
    out += joinE ? ` e ${w}` : ` ${w}`;
  });
  // "um milhão de reais": the caller adds "de"; here only the number
  return out;
}

/** Digits read one by one (phone numbers, codes): "9 8 7". */
export function digitsPt(s) {
  return String(s).replace(/\D/g, '').split('').map((d) => UNITS[Number(d)]).join(' ');
}

/** 1 to 99 ordinal: primeiro, vigésima segunda. */
export function ordinalPt(n, feminine = false) {
  const U = ['', 'primeiro', 'segundo', 'terceiro', 'quarto', 'quinto', 'sexto', 'sétimo', 'oitavo', 'nono'];
  const T = ['', 'décimo', 'vigésimo', 'trigésimo', 'quadragésimo', 'quinquagésimo', 'sexagésimo', 'septuagésimo', 'octogésimo', 'nonagésimo'];
  const v = Number(n);
  if (!Number.isInteger(v) || v < 1 || v > 99) return numberPt(v);
  const w = [T[Math.floor(v / 10)], U[v % 10]].filter(Boolean).join(' ');
  return feminine ? w.replace(/o\b/g, 'a') : w;
}

/** A decimal written the Brazilian way ("3,5", "1.500,25") in words. */
function decimalPt(intPart, frac, feminine) {
  const i = numberPt(intPart.replace(/\./g, ''), { feminine });
  if (!frac) return i;
  // "3,05" is "três vírgula zero cinco"; "3,5" is "três vírgula cinco"; "3,25" is "três vírgula vinte e cinco"
  const lead = frac.match(/^0+/)?.[0].length || 0;
  const rest = frac.slice(lead);
  return `${i} vírgula ${[...Array(lead).fill('zero'), rest ? numberPt(rest) : ''].filter(Boolean).join(' ')}`;
}

const CURRENCY = {
  'R$': ['real', 'reais'], 'US$': ['dólar', 'dólares'], 'U$': ['dólar', 'dólares'], $: ['dólar', 'dólares'], '€': ['euro', 'euros'], '£': ['libra', 'libras']
};

function moneyPt(sym, amount) {
  const [one, many] = CURRENCY[sym] || CURRENCY.$;
  const m = amount.match(/^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/);
  if (!m) return null;
  const whole = m[1].replace(/\./g, '');
  const cents = m[2] ? Number(m[2].padEnd(2, '0')) : 0;
  const n = Number(whole);
  const fem = sym === '£';
  // "um milhão de reais", "dois mil reais"
  const de = n >= 1e6 && n % 1e6 === 0 ? ' de' : '';
  const parts = [];
  if (n || !cents) parts.push(`${numberPt(whole, { feminine: fem })}${de} ${n === 1 ? one : many}`);
  if (cents) parts.push(`${numberPt(cents)} ${cents === 1 ? 'centavo' : 'centavos'}`);
  return parts.join(' e ');
}

function timePt(h, m) {
  const hh = Number(h);
  const mm = Number(m || 0);
  if (hh > 23 || mm > 59) return null;
  const hw = numberPt(hh, { feminine: true });
  if (!mm) return hh === 0 ? 'meia-noite' : hh === 12 ? 'meio-dia' : `${hw} ${hh === 1 ? 'hora' : 'horas'}`;
  return `${hh === 0 ? 'zero' : hw} e ${numberPt(mm)}`;
}

function datePt(d, m, y) {
  const dd = Number(d);
  const mm = Number(m);
  if (dd < 1 || dd > 31 || mm < 1 || mm > 12) return null;
  let s = `${dd === 1 ? 'primeiro' : numberPt(dd)} de ${MONTHS[mm - 1]}`;
  if (y) {
    let yy = Number(y);
    if (y.length === 2) yy += yy > 50 ? 1900 : 2000;
    s += ` de ${numberPt(yy)}`;
  }
  return s;
}

const MASC_A = new Set(['dia', 'dias', 'problema', 'problemas', 'sistema', 'sistemas', 'programa', 'programas', 'mapa', 'mapas', 'tema', 'temas', 'idioma', 'idiomas', 'planeta', 'planetas', 'clima', 'cinema', 'drama', 'esquema', 'esquemas', 'poema', 'poemas', 'telefonema', 'sofá', 'sofás', 'guarda', 'atleta', 'atletas', 'mil', 'milhões', 'bilhões']);
const FEM_OTHER = new Set(['vez', 'vezes', 'mulher', 'mulheres', 'cor', 'cores', 'flor', 'flores', 'mão', 'mãos', 'opção', 'opções', 'questão', 'questões', 'lição', 'lições', 'canção', 'canções', 'imagem', 'imagens', 'viagem', 'viagens', 'mensagem', 'mensagens', 'página', 'páginas', 'noite', 'noites', 'tarde', 'tardes', 'parte', 'partes', 'gente', 'chave', 'chaves', 'aula', 'aulas']);

/** A noun after a number that makes it feminine (pessoas, horas, vezes). */
function isFeminine(next) {
  const w = String(next || '').trim().toLowerCase();
  if (!w) return false;
  if (FEM_OTHER.has(w)) return true;
  if (MASC_A.has(w)) return false;
  return /(?:a|as|ção|ções|dade|dades)$/.test(w);
}

/** Written abbreviations and chat shorthand, as said. Keys are lower case, matched as whole words. */
export const ABBREV_PT = {
  'sr.': 'senhor', 'sra.': 'senhora', 'srta.': 'senhorita', 'dr.': 'doutor', 'dra.': 'doutora', 'prof.': 'professor', 'profa.': 'professora',
  'etc.': 'etcétera', 'ex.': 'exemplo', 'p.ex.': 'por exemplo', 'obs.': 'observação', 'pág.': 'página', 'págs.': 'páginas', 'tel.': 'telefone',
  'av.': 'avenida', 'aprox.': 'aproximadamente', 'cap.': 'capítulo', 'vol.': 'volume', 'depto.': 'departamento', 'ltda.': 'limitada', 'cia.': 'companhia',
  'vc': 'você', 'vcs': 'vocês', 'tb': 'também', 'tbm': 'também', 'pq': 'porque', 'q': 'que', 'qdo': 'quando', 'qto': 'quanto', 'hj': 'hoje', 'msg': 'mensagem',
  'blz': 'beleza', 'vlw': 'valeu', 'obg': 'obrigado', 'qtd': 'quantidade', 'qtde': 'quantidade', 'cel': 'celular', 'n.º': 'número', 'nº': 'número', 'n°': 'número'
};

/** Letters as said in pt-BR, for acronyms read letter by letter (PDF, USB, CPF). */
const LETTERS = { a: 'á', b: 'bê', c: 'cê', d: 'dê', e: 'é', f: 'éfe', g: 'gê', h: 'agá', i: 'i', j: 'jóta', k: 'cá', l: 'éle', m: 'ême', n: 'ene', o: 'ó', p: 'pê', q: 'quê', r: 'érre', s: 'ésse', t: 'tê', u: 'u', v: 'vê', w: 'dáblio', x: 'xis', y: 'ípsilon', z: 'zê' };

/** Acronyms said as a word, not spelled. */
const SAID_AS_WORD = new Set(['OI', 'EU', 'AI', 'OU', 'UM', 'EM', 'NO', 'NA', 'DE', 'DO', 'DA', 'SE', 'JA', 'TE', 'ME', 'SO', 'VI', 'HA', 'SESC', 'SENAI', 'DETRAN', 'PROCON', 'ANVISA']);
const SPELL_FIX = { IBGE: 'i bê gê é', INSS: 'i ene ésse ésse', CEP: 'cép', EUA: 'é u á', IA: 'i á', UE: 'u é', OAB: 'ó á bê' };
const CONS = 'B-DF-HJ-NP-TV-Z';
// consonant and vowel turns (ONU, PIB, ENEM, FIFA, NASA) read as a word; clusters (PDF, USB, IPTU, FGTS) are spelled
const WORDLIKE = new RegExp(`^(?:[${CONS}]?[AEIOU]){2,}[${CONS}]?$|^[${CONS}][AEIOU][${CONS}]$`);

/**
 * English words common in Brazilian speech, respelled so a Portuguese voice says them like a Brazilian
 * would. Keys lower case; the match is a whole word, case insensitive.
 */
export const ENGLISH_PT = {
  'e-mail': 'iméiu', email: 'iméiu', 'e-mails': 'iméius', emails: 'iméius', whatsapp: 'uótsap', zap: 'zap', youtube: 'iutúbi', google: 'gúgou',
  windows: 'uíndous', online: 'onláine', offline: 'ófláine', download: 'daunlôude', downloads: 'daunlôudes', upload: 'aplôude', app: 'ép', apps: 'éps',
  site: 'sáite', sites: 'sáites', wifi: 'uaifai', 'wi-fi': 'uaifai', software: 'sóftuer', hardware: 'rárduer', login: 'lóguin', logout: 'logáute',
  feedback: 'fídbéqui', ok: 'oquêi', okay: 'oquêi', show: 'xôu', mouse: 'máuse', notebook: 'nôutibuqui', chrome: 'crôume', instagram: 'instagrã',
  facebook: 'feicibúqui', iphone: 'aifône', netflix: 'nétiflics', startup: 'startâpi', deadline: 'dédiláine', meeting: 'míting', link: 'línqui', links: 'línquis',
  print: 'prínti', post: 'pôsti', stories: 'stóris', story: 'stóri', reels: 'ríous', playlist: 'pleilísti', podcast: 'pódiquésti', spotify: 'spótifai',
  marketing: 'márquetin', freelancer: 'frilâncer', home: 'rôume', office: 'ófis', delivery: 'delíveri', shopping: 'xópin', game: 'guêimi', games: 'guêimis',
  smartphone: 'ismártifone', tablet: 'táblete', bluetooth: 'blutúfi', backup: 'becápi', browser: 'bráuzer', firefox: 'fáierfox', linux: 'línucs', mac: 'méqui',
  zoom: 'zum', teams: 'tíms', word: 'uôrdi', excel: 'écsel', powerpoint: 'páuerpoint', pendrive: 'pendráive', hivedesk: 'ráiv désqui', github: 'guit rãbi',
  layout: 'leiáute', design: 'dizáine', designer: 'dizáiner', update: 'apdêiti', chat: 'tchét', bug: 'bâgui', bugs: 'bâguis', cloud: 'cláudi', web: 'uébi',
  weekend: 'uiquênde', happy: 'répi', hour: 'áuer', top: 'tópi', cool: 'cúu', crush: 'crâsh', fake: 'fêiqui', news: 'níus', like: 'láique', likes: 'láiques'
};

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (keys) => new RegExp(`(?<![\\p{L}\\p{N}])(${keys.sort((a, b) => b.length - a.length).map(esc).join('|')})(?![\\p{L}\\p{N}])`, 'giu');
const ABBREV_RE = wordRe(Object.keys(ABBREV_PT));
const ENGLISH_RE = wordRe(Object.keys(ENGLISH_PT));

// What a voice says instead of a code block, the word for the dot of a web address and the "at" of an e-mail.
const SAY = {
  pt: { and: 'e', code: 'o código está na tela', dot: 'ponto', at: 'arroba' },
  en: { and: 'and', code: 'the code is on the screen', dot: 'dot', at: 'at' },
  es: { and: 'y', code: 'el código está en la pantalla', dot: 'punto', at: 'arroba' },
  fr: { and: 'et', code: "le code est à l'écran", dot: 'point', at: 'arobase' },
  de: { and: 'und', code: 'der Code steht auf dem Bildschirm', dot: 'Punkt', at: 'at' },
  it: { and: 'e', code: 'il codice è sullo schermo', dot: 'punto', at: 'chiocciola' },
  ru: { and: 'и', code: 'код на экране', dot: 'точка', at: 'собака' },
  ja: { and: 'と', code: 'コードは画面に表示しています', dot: 'ドット', at: 'アット' },
  ko: { and: '그리고', code: '코드는 화면에 있어요', dot: '닷', at: '골뱅이' },
  zh: { and: '和', code: '代码在屏幕上', dot: '点', at: '艾特' }
};
const sayFor = (lang) => SAY[String(lang || 'en').slice(0, 2).toLowerCase()] || SAY.en;

/** A web address as a person says it: the site, without the protocol, www and the path ("github ponto com"). */
function spokenHost(url, w) {
  const host = String(url).replace(/^[a-z]+:\/\//i, '').replace(/^www\./i, '').split(/[/?#:]/)[0].replace(/[.,;!?)]+$/, '');
  return host ? host.split('.').filter(Boolean).join(` ${w.dot} `) : '';
}

const LIST_ITEM = /^[ \t]{0,3}(?:[-*+•]|\d+[.)])[ \t]+(.*)$/;

/**
 * Lists said like a person reads them: short items of one list in one breath ("arroz, feijão e ovos."), longer items
 * each as its own sentence.
 */
function speakLists(text, w) {
  const out = [];
  let group = [];
  const close = () => {
    if (!group.length) return;
    const bare = group.map((g) => g.replace(/[.;,]+$/, '').trim()).filter(Boolean);
    const short = bare.length > 1 && bare.every((g) => g.split(/\s+/).length <= 5 && !/[.!?:]/.test(g));
    if (short) out.push(`${bare.slice(0, -1).join(', ')} ${w.and} ${bare[bare.length - 1]}.`);
    else for (const g of group) out.push(/[.!?:;…]$/.test(g) ? g : `${g}.`);
    group = [];
  };
  for (const line of text.split('\n')) {
    const m = LIST_ITEM.exec(line);
    if (m && m[1].trim()) { group.push(m[1].trim()); continue; }
    close();
    out.push(line);
  }
  close();
  return out.join('\n');
}

/**
 * Removes what must never be read aloud and turns the rest of Markdown into speech: a code block becomes one short
 * sentence, a table row becomes its cells, a heading or a list item ends with a pause, a web address is said as its
 * site, an e-mail with "arroba", and Markdown marks, emoji and pictographs go.
 * @param {string} text
 * @param {string} [lang]  locale code: the words for code, dot and at
 */
export function stripForSpeech(text, lang = 'en') {
  const w = sayFor(lang);
  const noCode = String(text || '').replace(/\r\n?/g, '\n').replace(/```[\s\S]*?(```|$)/g, `\n${w.code}.\n`);
  return speakLists(noCode, w)
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    // a table: the separator row goes, each row is said as its cells
    .replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, '')
    .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (all, row) => `${row.split('|').map((c) => c.trim()).filter(Boolean).join(', ')}.`)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, (m) => { const [u, h] = m.split('@'); return `${u.replace(/[._-]+/g, ' ')} ${w.at} ${spokenHost(h, w)}`; })
    .replace(/\b(?:https?:\/\/|www\.)[^\s)>\]]*[^\s)>\].,;:!?]/gi, (m) => spokenHost(m, w))
    // a heading or a list item ends with a pause when it has no punctuation of its own
    .replace(/^[ \t]{0,3}(?:#{1,6}|>)[ \t]+/gm, '')
    // a line that ends without punctuation before the next one (a heading, a list item, a table row) gets a pause
    .replace(/([^\s.!?:;,…])[ \t]*\n+(?=[ \t]*\S)/g, '$1.\n')
    .replace(/(\*\*|__|\*|~~)(?=\S)([^*_~]*?\S)\1/g, '$2')
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '')
    .replace(/[|#*_~^]+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .replace(/([.!?])\.+/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A Roman numeral's value (I..CCCXCIX), or 0 when it is not a well formed one. */
export function roman(r) {
  const V = { I: 1, V: 5, X: 10, L: 50, C: 100 };
  const s = String(r || '').toUpperCase();
  if (!/^C{0,3}(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(s) || !s) return 0;
  let n = 0;
  for (let i = 0; i < s.length; i++) n += V[s[i]] < (V[s[i + 1]] || 0) ? -V[s[i]] : V[s[i]];
  return n;
}

/**
 * What a Brazilian Portuguese voice should say for a written text.
 * @param {string} text
 * @returns {string}
 */
export function normalizePtBR(text) {
  let s = stripForSpeech(text, 'pt-BR');
  // ISO dates (2025-03-12) as the Brazilian day/month/year read below
  s = s.replace(/(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-])/g, (all, y, m, d) => `${d}/${m}/${y}`);
  // roman numerals after a century, a chapter or a name of a king or pope: século XXI, Dom Pedro II
  s = s.replace(/\b(séc(?:ulo|\.)|cap(?:ítulo|\.)|parte|volume|tomo)\s+([IVXLC]{1,7})\b/giu, (all, w, r) => (roman(r) ? `${/^séc\./i.test(w) ? 'século' : /^cap\./i.test(w) ? 'capítulo' : w} ${numberPt(roman(r))}` : all));
  s = s.replace(/\b(Dom|Dona|Papa|Rei|Rainha|Pedro|João|Paulo|Luís|Henrique|Carlos|Elizabeth|Bento|Pio|Leão)\s+([IVX]{1,5})\b/gu, (all, w, r) => (roman(r) && roman(r) < 100 ? `${w} ${roman(r) <= 10 ? ordinalPt(roman(r), /^(Dona|Rainha|Elizabeth)$/.test(w)) : numberPt(roman(r))}` : all));
  // ranges and times: "de 10 a 20", "10-20 anos" -> "dez a vinte"; "3x" -> "três vezes"
  s = s.replace(/(?<![\d.,/-])(\d{1,4})\s?[-\u2013]\s?(\d{1,4})(?=\s+\p{L})(?![\d-])/gu, '$1 a $2');
  s = s.replace(/(?<![\p{L}\d])(\d+)\s?x(?![\p{L}\d])/gu, (all, n) => `${numberPt(n, { feminine: true })} ${n === '1' ? 'vez' : 'vezes'}`);
  // "14:30h" is a time like "14h30"
  s = s.replace(/(\d{1,2}:\d{2})\s?h(?![\p{L}\d])/gu, '$1');
  // money before numbers: "R$ 1.234,56", "US$ 5", "€ 10"
  s = s.replace(/(R\$|US\$|U\$|€|£|\$)\s?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)(?:\s?(milhões|milhão|bilhões|bilhão|mil)(?!\p{L}))?/gu, (all, sym, amt, big) => {
    if (big) return `${decimalPt(...amt.split(','), false)} ${big}${big === 'mil' ? '' : ' de'} ${(CURRENCY[sym] || CURRENCY.$)[1]}`;
    return moneyPt(sym, amt) ?? all;
  });
  // dates: 25/12/2024, 1/5, 03/04/25
  s = s.replace(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/g, (all, d, m, y) => datePt(d, m, y) ?? all);
  // times: 14h30, 14:30, 9h, 9 h
  s = s.replace(/(?<![\d:])(\d{1,2})(?::(\d{2})|\s?h(\d{2})?(?:min)?)(?![\p{L}\d:])/gu, (all, h, m1, m2) => timePt(h, m1 ?? m2) ?? all);
  // percent: 15%, 2,5 %
  s = s.replace(/(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d+))?\s?%/g, (all, i, f) => `${decimalPt(i, f, false)} por cento`);
  // temperature
  s = s.replace(/(-?\d+(?:,\d+)?)\s?°\s?C\b/g, (all, v) => `${v.startsWith('-') ? 'menos ' : ''}${decimalPt(...v.replace('-', '').split(','), false)} graus`);
  // ordinals: 1º, 2ª, 3o lugar
  s = s.replace(/(?<!\d)(\d{1,2})\s?([ºª°])(?!\s?C)/g, (all, n, k) => ordinalPt(Number(n), k === 'ª'));
  // units after a number
  const UNITS_AFTER = { km: 'quilômetros', 'km/h': 'quilômetros por hora', kg: 'quilos', g: 'gramas', mg: 'miligramas', cm: 'centímetros', mm: 'milímetros', ml: 'mililitros', l: 'litros', gb: 'gigas', mb: 'megas', tb: 'terabytes', min: 'minutos', s: 'segundos', seg: 'segundos', hrs: 'horas', h: 'horas', m: 'metros' };
  s = s.replace(/(\d+(?:,\d+)?)\s?(km\/h|km|kg|mg|cm|mm|ml|gb|mb|tb|min|seg|hrs|g|l|m|s)(?![\p{L}\d/])/giu, (all, v, u) => {
    const word = UNITS_AFTER[u.toLowerCase()];
    return `${v} ${v === '1' ? word.replace(/s( por hora)?$/, '$1') : word}`;
  });
  // phone numbers and documents (98765-4321, 123.456.789-00) digit by digit
  s = s.replace(/(?<![\d.])(\d{3}\.\d{3}\.\d{3}-\d{2}|\d{4,5}-\d{4})(?![\d.])/g, (all) => digitsPt(all));
  // long digit runs (phones, codes) digit by digit, in small groups
  s = s.replace(/(?<![\d.,])(\d[\d\s-]{10,}\d)(?![\d.,])/g, (all) => digitsPt(all));
  // negative numbers
  s = s.replace(/(^|[\s(])-(\d)/g, '$1menos $2');
  // Brazilian numbers: 1.500, 1.500,25, 3,5, 42
  // the counted word decides the gender: duas pessoas, uma semana, vinte e uma horas (not dois dias, problemas)
  s = s.replace(/(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?(?![\d]|[.,]\d)(?=(\s+\p{L}+)?)/gu, (all, i, f, next) => decimalPt(i, f, !f && isFeminine(next)));
  // an English style decimal left over (3.5): "três ponto cinco" would be odd in pt-BR, say vírgula
  s = s.replace(/(\d+)\.(\d+)/g, (all, i, f) => decimalPt(i, f, false));
  // abbreviations and chat shorthand
  s = s.replace(ABBREV_RE, (w) => ABBREV_PT[w.toLowerCase()] || w);
  // English words
  s = s.replace(ENGLISH_RE, (w) => ENGLISH_PT[w.toLowerCase()] || w);
  // acronyms: spelled, unless said as a word
  s = s.replace(/(?<![\p{L}\d])([A-Z]{2,5})s?(?![\p{L}\d])/gu, (all, a) => {
    if (SPELL_FIX[a]) return SPELL_FIX[a];
    if (SAID_AS_WORD.has(a)) return all;
    // said as a word (ONU, ENEM, NASA): written like a word, so no voice spells it letter by letter
    if (a.length >= 3 && WORDLIKE.test(a)) return all.charAt(0) + all.slice(1).toLowerCase();
    return a.toLowerCase().split('').map((c) => LETTERS[c]).join(' ');
  });
  // symbols said as words
  s = s.replace(/\s&\s/g, ' e ').replace(/\s\+\s/g, ' mais ').replace(/\s=\s/g, ' igual a ').replace(/\s\/\s/g, ' ou ');
  return s.replace(/\s+/g, ' ').trim();
}

const EN_UNITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function en999(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const t = r < 20 ? (r ? EN_UNITS[r] : '') : `${EN_TENS[Math.floor(r / 10)]}${r % 10 ? `-${EN_UNITS[r % 10]}` : ''}`;
  return [h ? `${EN_UNITS[h]} hundred` : '', t].filter(Boolean).join(' ') || 'zero';
}

/** A whole number in English words (up to the trillions; longer runs digit by digit). */
export function numberEn(value) {
  const s = String(value).replace(/^0+(?=\d)/, '');
  if (!/^\d+$/.test(s)) return String(value);
  if (s.length > 15) return s.split('').map((d) => EN_UNITS[Number(d)]).join(' ');
  let n = Number(s);
  if (!n) return 'zero';
  const scales = ['', 'thousand', 'million', 'billion', 'trillion'];
  const out = [];
  for (let i = 0; n > 0; i++, n = Math.floor(n / 1000)) if (n % 1000) out.unshift(`${en999(n % 1000)}${scales[i] ? ` ${scales[i]}` : ''}`);
  return out.join(' ');
}

/** 1st, 2nd, 23rd as words. */
export function ordinalEn(n) {
  const w = numberEn(n);
  const IRR = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };
  return w.replace(/(\w+)$/, (last) => IRR[last] || (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`));
}

/** A year as said: 1999 "nineteen ninety-nine", 2005 "two thousand five", 2024 "twenty twenty-four". */
export function yearEn(y) {
  const n = Number(y);
  if (n >= 2000 && n <= 2009) return numberEn(n);
  if (n < 1100 || n > 2099) return numberEn(n);
  const hi = Math.floor(n / 100);
  const lo = n % 100;
  return `${numberEn(hi)} ${lo === 0 ? 'hundred' : lo < 10 ? `oh ${EN_UNITS[lo]}` : numberEn(lo)}`;
}

const decimalEn = (i, f) => `${numberEn(String(i).replace(/,/g, ''))}${f ? ` point ${f.split('').map((d) => EN_UNITS[Number(d)]).join(' ')}` : ''}`;

/**
 * English: Markdown out, then money, dates, times, percent, ordinals, years and numbers as words (the natural voices
 * read characters, not numbers), and a few abbreviations.
 */
export function normalizeEn(text) {
  let s = stripForSpeech(text, 'en');
  const CUR = { $: ['dollar', 'dollars'], '€': ['euro', 'euros'], '£': ['pound', 'pounds'] };
  s = s.replace(/(US\$|\$|€|£)\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?:\s?(million|billion|thousand|k)\b)?/g, (all, sym, whole, cents, big) => {
    const [one, many] = CUR[sym === 'US$' ? '$' : sym];
    if (big) return `${decimalEn(whole, cents)} ${big === 'k' ? 'thousand' : big} ${many}`;
    const n = Number(whole.replace(/,/g, ''));
    const c = cents ? Number(cents.padEnd(2, '0')) : 0;
    const parts = [];
    if (n || !c) parts.push(`${numberEn(n)} ${n === 1 ? one : many}`);
    if (c) parts.push(`${numberEn(c)} ${c === 1 ? 'cent' : 'cents'}`);
    return parts.join(' and ');
  });
  // ISO and US dates: 2025-03-12, 12/25/2024, 3/5
  s = s.replace(/(?<![\d-])(\d{4})-(\d{2})-(\d{2})(?![\d-])/g, (all, y, m, d) => (Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31 ? `${EN_MONTHS[Number(m) - 1]} ${ordinalEn(Number(d))}, ${yearEn(y)}` : all));
  s = s.replace(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])/g, (all, m, d, y) => {
    if (Number(m) < 1 || Number(m) > 12 || Number(d) < 1 || Number(d) > 31) return all;
    const yy = y ? (y.length === 2 ? 2000 + Number(y) : Number(y)) : null;
    return `${EN_MONTHS[Number(m) - 1]} ${ordinalEn(Number(d))}${yy ? `, ${yearEn(yy)}` : ''}`;
  });
  // "March 5, 2024" and "5 March 2024": the day as an ordinal, the year as a year
  s = s.replace(new RegExp(`\\b(${EN_MONTHS.join('|')})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, 'g'), (all, m, d, y) => `${m} ${ordinalEn(Number(d))}${y ? `, ${yearEn(y)}` : ''}`);
  // times: 3:30 pm, 15:05, 9am
  s = s.replace(/(?<![\d:])(\d{1,2})(?::(\d{2}))?\s?([ap])\.?m\.?(?![a-z])/gi, (all, h, m, ap) => `${numberEn(Number(h))}${m && m !== '00' ? ` ${Number(m) < 10 ? `oh ${numberEn(Number(m))}` : numberEn(Number(m))}` : ''} ${ap.toLowerCase() === 'a' ? 'a m' : 'p m'}`);
  s = s.replace(/(?<![\d:])(\d{1,2}):(\d{2})(?![\d:])/g, (all, h, m) => (Number(h) > 23 || Number(m) > 59 ? all : `${numberEn(Number(h))} ${m === '00' ? "o'clock" : Number(m) < 10 ? `oh ${numberEn(Number(m))}` : numberEn(Number(m))}`));
  s = s.replace(/(\d+(?:\.\d+)?)\s?%/g, (all, v) => `${decimalEn(...v.split('.'))} percent`);
  s = s.replace(/(?<![\d.,])(\d+)(st|nd|rd|th)\b/g, (all, n) => ordinalEn(n));
  // a lone year after "in", "since", "by", "of", "from" or before "AD"
  s = s.replace(/\b(in|since|by|of|from|until|year)\s+(1[1-9]\d\d|20\d\d)\b/gi, (all, w, y) => `${w} ${yearEn(y)}`);
  s = s.replace(/(^|[\s(])-(\d)/g, '$1minus $2');
  s = s.replace(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![\d]|[.,]\d)/g, (all, i, f) => decimalEn(i, f));
  return s
    .replace(/\bDr\.(?=\s)/g, 'Doctor').replace(/\bMr\.(?=\s)/g, 'Mister').replace(/\bMrs\.(?=\s)/g, 'Missus').replace(/\be\.g\./gi, 'for example')
    .replace(/\bi\.e\./gi, 'that is').replace(/\betc\./gi, 'et cetera').replace(/\bvs\.?(?=\s)/gi, 'versus')
    .replace(/\s&\s/g, ' and ').replace(/\s\+\s/g, ' plus ').replace(/\s=\s/g, ' equals ')
    .replace(/\s+/g, ' ').trim();
}

/**
 * The text a voice of this locale should say.
 * @param {string} text
 * @param {string} lang  locale code (pt-BR, pt-PT, en, ...)
 */
export function normalizeForSpeech(text, lang = 'en') {
  const l = String(lang || 'en');
  if (/^pt/i.test(l)) return normalizePtBR(text);
  if (/^en/i.test(l)) return normalizeEn(text);
  return stripForSpeech(text, l);
}

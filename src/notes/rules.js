// Notes of a class or a meeting without a model: an extractive summary (the sentences that carry the most
// frequent words, in their order), decisions and tasks found by their usual words, key terms by frequency and
// flashcards that ask for a term from the sentence where it shows up. Used when no chat model is ready or when it
// fails, so the person always gets notes. Pure (no node: imports).

const fold = (w) => w.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const STOP = new Set(`a o as os um uma uns umas de da do das dos em no na nos nas por para pra com sem que se e é ou mas mais
menos muito muita muitos muitas já não sim ao aos à às isso isto esse essa este esta esses essas aquele aquela eu tu ele ela nós vós
eles elas você vocês me te lhe nos vos lhes meu minha seu sua nosso nossa foi ser era são está estão estava tem têm ter há
vai vamos então aqui ali lá também quando como onde porque pois sobre entre até depois antes agora hoje gente tá né ok tipo assim
coisa coisas bem bom boa dia aula fazer feito vez
the a an of to in on at for with by from and or but not no yes is are was were be been being it its this that these those
i you he she we they me him her us them my your his our their there here then than so as if do does did have has had will
would can could should just also very okay ok well like really get got go going know think say said thing things
el la los las un una unos unas del al en y o pero es son fue ser está están con por para como más muy ya sí lo le les se su sus
nuestro nuestra hay`.split(/\s+/).map(fold));

const wordsOf = (s) => (String(s).match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) || []);

/** Sentences of a text (also splits long run-ons at about 40 words). */
export function sentences(text) {
  const out = [];
  for (const s of String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?。！？])\s+/)) {
    const w = s.trim().split(' ');
    for (let i = 0; i < w.length; i += 40) { const part = w.slice(i, i + 40).join(' ').trim(); if (part) out.push(part); }
  }
  return out;
}

const DECISION = /\b(decid\w*|ficou (definido|decidido|combinado)|combinamos|aprova\w*|vamos (usar|seguir|adotar|manter|fazer)|fica (definido|decidido)|escolhemos|decided|agreed|we will (use|go|keep|adopt)|approved|let'?s go with|acordamos|se decidi[oó]|vamos a (usar|hacer))\b/i;
const TASK = /\b(precisa(mos)?|tem que|temos que|tenho que|fica respons[aá]vel|respons[aá]vel por|at[eé] (segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo|amanh[aã]|o fim|a pr[oó]xima)|prazo|entregar|enviar|mandar|lembrar de|n[aã]o esquecer|para casa|li[cç][aã]o de casa|exerc[ií]cio|ler o cap[ií]tulo|need to|have to|must|action item|will send|by (monday|tuesday|wednesday|thursday|friday|tomorrow|next week)|deadline|homework|hay que|tenemos que|para el (lunes|martes|mi[eé]rcoles|jueves|viernes))\b/i;
const WHEN = /\b(at[eé] [\p{L}\s]{3,20}?(?=[,.;]|$)|amanh[aã]|segunda|ter[cç]a|quarta|quinta|sexta|pr[oó]xima semana|by \w+|tomorrow|next week|monday|tuesday|wednesday|thursday|friday|\d{1,2}\/\d{1,2})/iu;

/** Word frequencies without stop words (folded), and the most common written form of each. */
function frequencies(text) {
  const freq = new Map();
  const form = new Map();
  for (const w of wordsOf(text)) {
    const f = fold(w);
    if (f.length < 4 || STOP.has(f) || /^\d+$/.test(f)) continue;
    freq.set(f, (freq.get(f) || 0) + 1);
    const forms = form.get(f) || new Map();
    forms.set(w, (forms.get(w) || 0) + 1);
    form.set(f, forms);
  }
  const best = (f) => [...form.get(f).entries()].sort((a, b) => b[1] - a[1])[0][0];
  return { freq, best };
}

/**
 * Notes from a transcript.
 * @param {Array<{ text: string, speaker?: string }>|string} transcript
 * @returns {{ summary: string, decisions: string[], tasks: Array<{ task: string, who?: string, when?: string }>, terms: Array<{ term: string, meaning: string }>, flashcards: Array<{ front: string, back: string }>, by: 'rules' }}
 */
export function rulesNotes(transcript, { maxSummary = 6, maxTerms = 10, lang = 'en' } = {}) {
  const lines = typeof transcript === 'string' ? [{ text: transcript }] : (transcript || []);
  const text = lines.map((l) => l.text).join(' ');
  const sents = [];
  const seen = new Set();
  for (const l of lines) {
    for (const s of sentences(l.text)) {
      // a sentence said twice (or read twice across two pieces of audio) counts once
      const key = fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      sents.push({ s, speaker: l.speaker || '' });
    }
  }
  const { freq, best } = frequencies(text);
  const score = (s) => {
    const ws = wordsOf(s).map(fold).filter((w) => freq.has(w));
    if (!ws.length) return 0;
    return ws.reduce((n, w) => n + freq.get(w), 0) / Math.sqrt(wordsOf(s).length + 4);
  };
  const ranked = sents.map((x, i) => ({ ...x, i, sc: score(x.s) })).filter((x) => wordsOf(x.s).length >= 4);
  const top = [...ranked].sort((a, b) => b.sc - a.sc).slice(0, Math.max(1, Math.min(maxSummary, Math.ceil(ranked.length / 3) || 1))).sort((a, b) => a.i - b.i);
  const summary = (top.length ? top : sents.slice(0, 3)).map((x) => x.s).join(' ').trim();
  const decisions = [...new Set(sents.filter((x) => DECISION.test(x.s)).map((x) => x.s))].slice(0, 12);
  const tasks = sents.filter((x) => TASK.test(x.s)).slice(0, 15).map((x) => {
    const when = (x.s.match(WHEN) || [])[0];
    return { task: x.s, ...(x.speaker ? { who: x.speaker } : {}), ...(when ? { when: when.trim() } : {}) };
  });
  const terms = [...freq.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, maxTerms).map(([f]) => {
    const term = best(f);
    const where = sents.find((x) => fold(x.s).includes(f));
    return { term, meaning: where ? where.s : '' };
  });
  const blank = lang === 'pt-BR' ? 'Complete' : lang === 'es' ? 'Completa' : 'Fill in';
  const flashcards = terms.filter((x) => x.meaning && x.meaning.length < 300).slice(0, 10).map((x) => ({
    front: `${blank}: ${x.meaning.replace(new RegExp(x.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), '_____')}`,
    back: x.term
  }));
  return { summary, decisions, tasks, terms, flashcards, by: 'rules' };
}

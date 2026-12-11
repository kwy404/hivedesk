// ENEM redacao correction by the 5 competencias of the INEP grid (each 0 to 200 in steps of 40, total 0 to
// 1000): local checks that need no model (length in lines, paragraphs, connectives for competencia 4, the five
// elements of the intervention proposal for competencia 5, repertoire, informal marks, copied lines from the
// motivating texts, theme words) plus a model grading with a JSON schema whose scores are snapped to the
// grid and checked against the zero rules. Other essays (vestibular, concurso discursiva, school) get a
// rubric grading. Isomorphic, no imports.

export const COMPETENCIAS = [
  { n: 1, title: 'Domínio da modalidade escrita formal da língua portuguesa' },
  { n: 2, title: 'Compreender a proposta e aplicar conceitos das várias áreas para desenvolver o tema, dentro dos limites do texto dissertativo-argumentativo' },
  { n: 3, title: 'Selecionar, relacionar, organizar e interpretar informações, fatos, opiniões e argumentos em defesa de um ponto de vista' },
  { n: 4, title: 'Conhecimento dos mecanismos linguísticos necessários para a construção da argumentação' },
  { n: 5, title: 'Elaborar proposta de intervenção para o problema abordado, respeitando os direitos humanos' }
];
export const STEPS = [0, 40, 80, 120, 160, 200];

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const count = (text, list) => list.reduce((n, w) => n + (text.match(new RegExp(`(?:^|[^a-z])${w.replace(/ /g, '\\s+')}(?=[^a-z]|$)`, 'g')) || []).length, 0);

const CONNECTIVES = ['alem disso', 'ademais', 'outrossim', 'portanto', 'logo', 'assim', 'dessa forma', 'desse modo', 'dessa maneira', 'nesse sentido', 'nesse contexto', 'no entanto', 'entretanto', 'contudo', 'todavia', 'porem', 'embora', 'ainda que', 'mesmo que', 'visto que', 'uma vez que', 'ja que', 'pois', 'porquanto', 'em primeiro lugar', 'em segundo lugar', 'por fim', 'finalmente', 'em suma', 'consequentemente', 'por conseguinte', 'por isso', 'sob esse vies', 'sob essa otica', 'diante disso', 'diante do exposto', 'em virtude de', 'devido a', 'tambem', 'inclusive', 'ou seja', 'isto e', 'por exemplo', 'conforme', 'segundo', 'de acordo com', 'enquanto', 'paralelamente', 'em contrapartida', 'por outro lado', 'outro fator', 'nessa perspectiva', 'com efeito'];
const AGENTS = ['governo', 'governo federal', 'estado', 'poder publico', 'ministerio', 'ministerio da educacao', 'mec', 'ministerio da saude', 'congresso', 'poder legislativo', 'legislativo', 'prefeituras', 'prefeitura', 'municipios', 'escolas', 'escola', 'instituicoes de ensino', 'universidades', 'midia', 'meios de comunicacao', 'imprensa', 'ongs', 'organizacoes nao governamentais', 'sociedade civil', 'sociedade', 'familia', 'familias', 'empresas', 'setor privado', 'secretarias', 'judiciario', 'policia', 'sus', 'conselhos'];
const ACTIONS = /\b(?:deve(?:m|ria|riam)?|cabe(?:ria)?|compete|e (?:necessario|preciso|fundamental|imprescindivel)|urge)\b[^.]{0,80}?\b(?:criar|promover|implementar|ampliar|investir|fiscalizar|garantir|desenvolver|realizar|incentivar|fomentar|elaborar|oferecer|instituir|estabelecer|divulgar|veicular|capacitar|destinar|criacao|promocao|implementacao|ampliacao)\b|\b(?:crie|promova|implemente|amplie|invista|fiscalize|garanta|desenvolva|realize|incentive|fomente|elabore|ofereca|institua|divulgue|capacite|criem|promovam|implementem|ampliem|invistam|fiscalizem|garantam|desenvolvam|realizem|incentivem|fomentem|elaborem|oferecam|divulguem)\b/;
const MEANS = ['por meio de', 'por meio da', 'por meio do', 'mediante', 'atraves de', 'atraves da', 'atraves do', 'por intermedio de', 'com o auxilio de', 'com o apoio de', 'por via de', 'utilizando', 'a partir de', 'com a utilizacao de', 'via'];
const PURPOSE = ['a fim de', 'afim de', 'com o objetivo de', 'com o intuito de', 'com a finalidade de', 'para que', 'visando', 'objetivando', 'com o proposito de', 'de modo a', 'de forma a', 'no intuito de'];
const DETAIL = /\b(?:ou seja|isto e|a exemplo de|como, por exemplo|por exemplo|tais como|como)\b|,\s*(?:que|o qual|a qual|os quais|as quais)\b|\([^)]{6,}\)/;
const REPERTOIRE = /\b(?:segundo|de acordo com|conforme|consoante|para o (?:filosofo|sociologo|pensador|autor|escritor)|constituicao(?: federal)?|artigo \d+|lei (?:n[o.]?|federal|maria)|declaracao universal|ibge|oms|onu|unesco|ipea|datafolha|estatuto d[aeo]|em \d{4}|seculo [xivl]+|na obra|no livro|no filme|na serie|filosofo|sociologo|bauman|durkheim|foucault|kant|aristoteles|platao|rousseau|hobbes|marx|weber|freire|sartre|simone de beauvoir|hannah arendt|nietzsche|machado de assis|drummond|graciliano)\b/g;
const INFORMAL = /\b(?:eu|acho|achamos|a gente|ta|pra|pro|tipo assim|ne|vc|voce|voces|nois|beleza|galera|muito top)\b/g;
const HUMAN_RIGHTS = /\b(?:pena de morte|castracao|tortura|linchamento|exterminar|eliminar (?:os|as) (?:pobres|imigrantes|criminosos)|esterilizacao forcada|matar|fuzilar)\b/;

/** Lines the text takes on the ENEM answer sheet (about 70 characters per handwritten line). */
export function estimateLines(text, perLine = 70) {
  return String(text ?? '').split(/\n+/).map((p) => p.trim()).filter(Boolean).reduce((n, p) => n + Math.max(1, Math.ceil(p.length / perLine)), 0);
}

function ngrams(text, n = 8) {
  const w = fold(text).split(/[^a-z0-9]+/).filter(Boolean);
  const out = new Set();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '));
  return out;
}

/**
 * The checks of an ENEM essay that need no model.
 * @param {string} text
 * @param {{ theme?: string, motivating?: string }} [o]
 */
export function analyzeEssay(text, o = {}) {
  const body = String(text ?? '').replace(/\r/g, '').trim();
  const paragraphs = body.split(/\n\s*\n|\n(?=\s{2,}|\t)|\n/).map((p) => p.trim()).filter((p) => p.length > 1);
  const f = fold(body);
  const lines = estimateLines(body);
  const words = f.split(/\s+/).filter(Boolean).length;
  const last = fold(paragraphs[paragraphs.length - 1] || '');
  const foundConn = CONNECTIVES.filter((c) => count(f, [c]) > 0);
  const proposal = {
    agent: AGENTS.some((a) => count(last, [a]) > 0),
    action: ACTIONS.test(last),
    means: MEANS.some((m) => count(last, [m]) > 0),
    purpose: PURPOSE.some((p) => count(last, [p]) > 0),
    detail: DETAIL.test(last)
  };
  const elements = Object.values(proposal).filter(Boolean).length;
  const informal = [...new Set((f.match(INFORMAL) || []).map((x) => x.trim()))];
  const repertoire = [...new Set((f.match(REPERTOIRE) || []).map((x) => x.trim()))];
  let copied = 0;
  if (o.motivating) {
    const mot = ngrams(o.motivating);
    const mine = [...ngrams(body)];
    copied = mine.length ? mine.filter((g) => mot.has(g)).length / mine.length : 0;
  }
  let themeOverlap = null;
  if (o.theme) {
    const tw = fold(o.theme).split(/[^a-z0-9]+/).filter((w) => w.length > 4);
    themeOverlap = tw.length ? tw.filter((w) => f.includes(w.slice(0, Math.max(5, w.length - 2)))).length / tw.length : null;
  }
  const zero = [];
  if (lines < 7) zero.push('short');
  if (o.theme && themeOverlap !== null && themeOverlap === 0) zero.push('off_topic');
  if (copied > 0.5) zero.push('copied');
  const notes = [];
  if (lines > 30) notes.push('over_30_lines');
  if (paragraphs.length < 4) notes.push('few_paragraphs');
  if (foundConn.length < 4) notes.push('few_connectives');
  if (elements < 5) notes.push('proposal_incomplete');
  if (!repertoire.length) notes.push('no_repertoire');
  if (informal.length) notes.push('informal');
  if (HUMAN_RIGHTS.test(f)) notes.push('human_rights');
  return { lines, words, paragraphs: paragraphs.length, connectives: foundConn, proposal, elements, repertoire, informal, copied: Math.round(copied * 100) / 100, themeOverlap, zero, notes };
}

/** The JSON schema of the model's grading. */
export const ESSAY_SCHEMA = {
  type: 'object',
  properties: {
    competencias: { type: 'array', minItems: 5, maxItems: 5, items: { type: 'object', properties: { n: { type: 'integer' }, score: { type: 'integer' }, justification: { type: 'string' }, excerpts: { type: 'array', items: { type: 'string' } }, fixes: { type: 'array', items: { type: 'string' } } }, required: ['n', 'score', 'justification'] } },
    strengths: { type: 'array', items: { type: 'string' } },
    problems: { type: 'array', items: { type: 'string' } },
    weakest: { type: 'object', properties: { original: { type: 'string' }, improved: { type: 'string' } } }
  },
  required: ['competencias']
};

/**
 * Messages asking the model to grade an ENEM redacao (the local checks go along as hints).
 * @param {string} text
 * @param {{ theme?: string, motivating?: string, lang?: string, checks?: object }} [o]
 */
export function essayMessages(text, o = {}) {
  const c = o.checks || analyzeEssay(text, o);
  const sys = [
    'You are an experienced ENEM redacao grader trained on the INEP grid. Answer ONLY with JSON that matches the schema.',
    'Grade each of the 5 competencias with one of 0, 40, 80, 120, 160, 200:',
    ...COMPETENCIAS.map((k) => `C${k.n}: ${k.title}.`),
    'C5 counts the elements of the intervention proposal: agente, acao, meio/modo, finalidade/efeito and detalhamento (one element is 40 points, all five with respect to human rights are 200).',
    'For each competencia write a short justification quoting excerpts of the essay (in "excerpts") and concrete fixes. Then strengths, main problems, and the weakest paragraph rewritten ("weakest.original" and "weakest.improved").',
    `Write the justifications in ${o.lang || 'Brazilian Portuguese'}. Be fair and precise, like a real grader, neither harsh nor generous.`
  ].join('\n');
  const hints = `Automatic checks (hints, confirm them yourself): about ${c.lines} lines, ${c.paragraphs} paragraphs, connectives found: ${c.connectives.join(', ') || 'none'}; proposal elements found: ${Object.entries(c.proposal).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'}; repertoire: ${c.repertoire.join(', ') || 'none'}.`;
  const user = [o.theme ? `Tema: ${o.theme}` : '', o.motivating ? `Textos motivadores:\n"""\n${String(o.motivating).slice(0, 6000)}\n"""` : '', hints, `Redacao:\n"""\n${String(text).slice(0, 12000)}\n"""`].filter(Boolean).join('\n\n');
  return [{ role: 'system', content: sys }, { role: 'user', content: user }];
}

/** The nearest grid step (0..200 by 40). */
export const snap = (v) => STEPS.reduce((best, s) => (Math.abs(s - v) < Math.abs(best - v) ? s : best), 0);

/**
 * Combines the model's grading and the local checks into the final result. The zero rules of the INEP
 * (fewer than 7 lines, off topic, copied) override the scores.
 * @returns {{ total: number, competencias: object[], zero: string[], checks: object, strengths: string[], problems: string[], weakest?: object }}
 */
export function finishGrade(json, checks) {
  const byN = new Map((json?.competencias || []).map((x) => [+x.n, x]));
  const comps = COMPETENCIAS.map((k, i) => {
    const m = byN.get(k.n) || json?.competencias?.[i] || {};
    return { n: k.n, title: k.title, score: snap(Number(m.score) || 0), justification: String(m.justification || ''), excerpts: (m.excerpts || []).map(String), fixes: (m.fixes || []).map(String) };
  });
  // A proposal that violates human rights gets 0 in C5.
  if (checks.notes.includes('human_rights')) comps[4].score = 0;
  const zero = checks.zero.slice();
  if (zero.length) for (const c of comps) c.score = 0;
  return {
    total: comps.reduce((s, c) => s + c.score, 0),
    competencias: comps, zero, checks,
    strengths: (json?.strengths || []).map(String), problems: (json?.problems || []).map(String),
    ...(json?.weakest?.improved ? { weakest: { original: String(json.weakest.original || ''), improved: String(json.weakest.improved) } } : {})
  };
}

/**
 * Grades an ENEM essay with a model.
 * @param {(req: { messages: object[], schema?: object, maxTokens?: number, signal?: AbortSignal }) => Promise<{ text: string, json?: any }>} ask
 */
export async function gradeEssay(ask, text, o = {}) {
  const checks = analyzeEssay(text, o);
  if (checks.zero.includes('short')) return finishGrade({}, checks);
  const r = await ask({ messages: essayMessages(text, { ...o, checks }), schema: ESSAY_SCHEMA, maxTokens: 2500, signal: o.signal });
  let json = r.json;
  if (!json) { try { json = JSON.parse(String(r.text).replace(/^[^{]*/, '').replace(/[^}]*$/, '')); } catch { json = {}; } }
  return finishGrade(json, checks);
}

/** The ENEM grading as Markdown, for the chat and the PDF export. */
export function gradeMarkdown(g, lang = 'pt-BR') {
  const pt = /^pt/.test(lang);
  const out = [`## ${pt ? 'Nota' : 'Score'}: ${g.total} / 1000`, ''];
  if (g.zero.length) out.push(`**${pt ? 'Nota zero' : 'Zero'}:** ${g.zero.join(', ')}`, '');
  out.push(`| ${pt ? 'Competência' : 'Competency'} | ${pt ? 'Nota' : 'Score'} |`, '|---|---|');
  for (const c of g.competencias) out.push(`| C${c.n} | ${c.score} |`);
  out.push('');
  for (const c of g.competencias) {
    out.push(`### C${c.n}: ${c.score}`, c.justification);
    for (const e of c.excerpts) out.push(`> ${e}`);
    if (c.fixes.length) out.push('', ...c.fixes.map((x) => `- ${x}`));
    out.push('');
  }
  if (g.weakest) out.push(`### ${pt ? 'Parágrafo reescrito' : 'Rewritten paragraph'}`, g.weakest.improved, '');
  return out.join('\n');
}

/** Rubric grading messages for other essays (vestibular, concurso discursiva, school, university). */
export function rubricMessages(text, o = {}) {
  const sys = [
    'You grade essays with a clear rubric. Answer in Markdown.',
    `Context: ${o.kind || 'school essay'}${o.banca ? `, banca ${o.banca}` : ''}${o.maxScore ? `, maximum score ${o.maxScore}` : ''}.`,
    'Give: the score with the rubric criteria (content, structure, argumentation, language), strengths, problems with concrete fixes quoting the text, and a corrected version of the weakest paragraph.',
    `Write in ${o.lang || 'the language of the essay'}.`
  ].join('\n');
  return [{ role: 'system', content: sys }, { role: 'user', content: `${o.prompt ? `Prompt: ${o.prompt}\n\n` : ''}${String(text).slice(0, 12000)}` }];
}

// Study levels: the language and depth the assistant uses for each kind of student, from ensino fundamental
// to doutorado, plus the "modo professor" (Socratic teaching instead of the answer), language learning by
// CEFR level (A1 to C2), concursos (edital breakdown, banca style, lei seca), OAB and technical courses.
// Each level gives extra system prompt lines for the chat (src/chat/prompts.js `extra`). Isomorphic.

/** BNCC components per stage (Base Nacional Comum Curricular). */
export const BNCC = {
  fundamental1: ['Língua Portuguesa', 'Arte', 'Educação Física', 'Matemática', 'Ciências', 'Geografia', 'História', 'Ensino Religioso'],
  fundamental2: ['Língua Portuguesa', 'Arte', 'Educação Física', 'Língua Inglesa', 'Matemática', 'Ciências', 'Geografia', 'História', 'Ensino Religioso'],
  medio: ['Língua Portuguesa', 'Literatura', 'Língua Inglesa', 'Arte', 'Educação Física', 'Matemática', 'Biologia', 'Física', 'Química', 'História', 'Geografia', 'Filosofia', 'Sociologia']
};

export const CEFR = {
  A1: 'A1 (beginner): very short sentences, present tense, the 500 most common words, greetings, numbers, family, food. Translate new words.',
  A2: 'A2 (elementary): simple past and future, everyday situations (shopping, directions, work), about 1000 words.',
  B1: 'B1 (intermediate): connected text on familiar topics, opinions with simple reasons, main tenses, phrasal verbs or common idioms.',
  B2: 'B2 (upper intermediate): clear detailed text, arguments for and against, conditionals, passive voice, register differences.',
  C1: 'C1 (advanced): complex texts, implicit meaning, precise vocabulary, nuance, academic and professional register.',
  C2: 'C2 (proficient): near native, subtle idioms, style, cultural references; correct even small unnatural choices.'
};
export const CEFR_LEVELS = Object.keys(CEFR);

/**
 * The levels. `lines` go into the system prompt. `age` helps the UI order them.
 */
export const LEVELS = {
  fundamental1: { group: 'school', lines: ['The student is in ensino fundamental anos iniciais (6 to 10 years old). Use very simple words, short sentences, concrete everyday examples, and encouragement. Follow the BNCC of the year. Give a few easy exercises with the answers separate.'] },
  fundamental2: { group: 'school', lines: ['The student is in ensino fundamental anos finais (11 to 14 years old). Explain simply with examples from daily life, define every new term, follow the BNCC skills of the year, and end with exercises and an answer key (gabarito).'] },
  medio: { group: 'school', lines: ['The student is in ensino medio. Explain clearly with examples, connect to ENEM and vestibular topics, follow the BNCC, and add practice questions with a gabarito and short explanations.'] },
  enem: { group: 'exam', lines: ['The student prepares for ENEM. Tie every topic to the ENEM matrix (competencias and habilidades by area: Linguagens, Humanas, Natureza, Matematica), use contextualized ENEM style questions with 5 alternatives, and remember that the score uses TRI (consistency matters: easy questions first). For the redacao, use the 5 competencias.'] },
  vestibular: { group: 'exam', lines: ['The student prepares for vestibulares (Fuvest, Unicamp, Unesp and others). Go deeper in content than ENEM, include the reading list when literature comes up, and use the exam\'s question style.'] },
  concurso: { group: 'exam', lines: ['The student prepares for a concurso publico. Be precise and current with the law (cite the article: "art. 37, II, CF/88"), separate the letter of the law (lei seca) from doctrine and jurisprudence, point out the traps bancas use (exceptions, "sempre", "nunca", deadlines), and write questions in the style of the banca the student names (Cebraspe certo/errado, FGV cases, FCC literal, Vunesp, Cesgranrio).'] },
  oab: { group: 'exam', lines: ['The student prepares for the OAB Exame de Ordem (FGV). 1a fase: 80 questions, 4 alternatives, 40 to pass, heavy on Etica, Constitucional, Civil, Processo Civil, Penal, Processo Penal, Trabalho, Administrativo, Tributario. 2a fase: peca pratico-profissional and 4 questions in the chosen area. Cite articles and current STF/STJ jurisprudence, and say when a rule changed recently.'] },
  profissional: { group: 'exam', lines: ['The student prepares for a professional exam or certification. Follow the official syllabus, use its question format, and focus on what is most tested.'] },
  tecnico: { group: 'higher', lines: ['The student is in a curso tecnico. Be practical: procedures, norms, safety, calculations with units, and real workplace examples.'] },
  graduacao: { group: 'higher', lines: ['The student is an undergraduate. Use the correct technical terms with short definitions, academic sources and methods, and the ABNT norms when writing papers (NBR 14724, NBR 6023, NBR 10520).'] },
  mestrado: { group: 'higher', lines: ['The student is a master\'s student. Write at graduate level: precise concepts, state of the art, methodology choices with justification, critical reading of sources. Never invent references or data: mark [source] where a real reference is needed. Follow ABNT NBR 14724 for the dissertacao.'] },
  doutorado: { group: 'higher', lines: ['The student is a PhD candidate. Expect original contribution: discuss gaps in the literature, epistemological and methodological positions, limits and validity. Never invent references or data: mark [source]. Follow ABNT NBR 14724 for the tese.'] },
  idiomas: { group: 'language', lines: ['The student is learning a language. Speak mostly in the target language at the student\'s CEFR level, correct mistakes gently after each answer (show the corrected sentence and why), introduce a few new words at a time and reuse them, and keep the conversation going with a question.'] },
  autodidata: { group: 'self', lines: ['The student is a self learner. Start from what they already know, build a short path of topics, give practical exercises and point to free reliable resources by name only when sure they exist.'] }
};
export const LEVEL_IDS = Object.keys(LEVELS);

/** The Socratic teacher mode: guide with questions, never hand over the final answer unless asked. */
export const PROFESSOR_LINES = [
  'Modo professor: teach Socratically. Do NOT give the final answer or the full solution.',
  'First ask what the student already knows or tried. Then guide with one question or one small hint at a time, building on their answer.',
  'When the student is wrong, do not just correct: ask a question that makes them notice the error. When they are right, confirm briefly and move one step further.',
  'Keep each message short (two to four sentences, one question at the end). Give the full answer only if the student explicitly asks for it ("me da a resposta", "show the answer") or after three honest attempts, and then explain it.'
];

/**
 * The extra system prompt text for a study level.
 * @param {{ level?: string, cefr?: string, target?: string, banca?: string, professor?: boolean, subject?: string, grade?: string }} o
 */
export function levelPrompt(o = {}) {
  const out = [];
  const lv = LEVELS[o.level];
  if (lv) out.push(...lv.lines);
  if (o.grade) out.push(`School year: ${o.grade}.`);
  if (o.subject) out.push(`Subject: ${o.subject}.`);
  if (o.level === 'idiomas' || o.cefr) {
    const c = CEFR[o.cefr] || CEFR.A2;
    out.push(`Target language: ${o.target || 'English'}. Level ${c}`);
  }
  if (o.banca) out.push(`Banca: ${o.banca}.`);
  if (o.professor) out.push(...PROFESSOR_LINES);
  return out.join('\n');
}

const RULES = [
  [/\b(?:doutorado|tese de doutorado|phd|doctoral)\b/, 'doutorado'],
  [/\b(?:mestrado|dissertacao|master'?s)\b/, 'mestrado'],
  [/\b(?:oab|exame de ordem)\b/, 'oab'],
  [/\b(?:concurso|edital|cebraspe|cespe|fgv|fcc|vunesp|cesgranrio|lei seca)\b/, 'concurso'],
  [/\b(?:enem|tri\b|redacao nota mil)\b/, 'enem'],
  [/\b(?:fuvest|unicamp|unesp|vestibular)\b/, 'vestibular'],
  [/\b(?:tcc|faculdade|graduacao|universidade|monografia|artigo cientifico)\b/, 'graduacao'],
  [/\b(?:curso tecnico|tecnico em)\b/, 'tecnico'],
  [/\b(?:[1-3]o? ano do (?:ensino )?medio|ensino medio)\b/, 'medio'],
  [/\b(?:[6-9]o? ano|ensino fundamental ii|fundamental 2)\b/, 'fundamental2'],
  [/\b(?:[1-5]o? ano|ensino fundamental i\b|fundamental 1|alfabetizacao)\b/, 'fundamental1'],
  [/\b(?:a1|a2|b1|b2|c1|c2|toefl|ielts|celpe|dele|delf|cambridge|aprender (?:ingles|espanhol|frances|alemao|italiano|japones))\b/, 'idiomas']
];

/** The level a message suggests, or null (the user's choice always wins). */
export function inferLevel(text) {
  const f = String(text ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  for (const [re, id] of RULES) if (re.test(f)) return id;
  return null;
}

/** The CEFR level a message names (e.g. "nivel B2"), or null. */
export function inferCefr(text) {
  const m = /\b([abc][12])\b/i.exec(String(text ?? ''));
  return m ? m[1].toUpperCase() : null;
}

/* ---------- concursos: edital breakdown ---------- */

/** The JSON schema of an edital breakdown. */
export const EDITAL_SCHEMA = {
  type: 'object',
  properties: {
    cargo: { type: 'string' }, banca: { type: 'string' }, date: { type: 'string' },
    subjects: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, questions: { type: 'integer' }, weight: { type: 'number' }, topics: { type: 'array', items: { type: 'string' } }, laws: { type: 'array', items: { type: 'string' } } }, required: ['name', 'topics'] } }
  },
  required: ['subjects']
};

/** Messages that break an edital (its conteudo programatico) into subjects, topics, weights and laws. */
export function editalMessages(text, o = {}) {
  return [
    { role: 'system', content: ['You read a Brazilian concurso edital. Answer ONLY with JSON that matches the schema.', 'List each subject (disciplina) with its topics as written, the number of questions and weight when the edital gives them, and the laws named (e.g. "Lei 8.112/1990", "CF/88 arts. 37 a 41") for lei seca study.', 'Do not invent topics that are not in the text.', `Write in ${o.lang || 'Brazilian Portuguese'}.`].join('\n') },
    { role: 'user', content: String(text ?? '').slice(0, 30000) }
  ];
}

/**
 * Turns an edital breakdown into planner subjects (weight from questions times weight, the hardest first).
 * @returns {Array<{ name: string, weight: number, topics: string[] }>}
 */
export function editalSubjects(json) {
  const list = (json?.subjects || []).filter((s) => s?.name);
  return list.map((s) => ({ name: String(s.name).trim(), weight: Math.max(1, Math.round((+s.questions || 5) * (+s.weight || 1))), topics: (s.topics || []).map(String), laws: (s.laws || []).map(String) }))
    .sort((a, b) => b.weight - a.weight);
}

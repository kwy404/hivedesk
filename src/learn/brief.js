// Understanding sloppy requests: "faz um trab de bio sobre celula pra amanha", "img gato astronauta".
// Two layers: a deterministic pass that expands common Portuguese chat abbreviations and fixes frequent typos
// (instant, no model), then one short model turn that rewrites the request into a complete brief (goal,
// audience, format, length, style, constraints) with at most one clarifying question when the request is truly
// ambiguous. The brief goes into the system prompt and is shown collapsed so the person can tweak it.
// Works for every mode: chat, study, files, image, video, dev and control. Isomorphic, no node imports.
import { looseJson } from '../assist/protocol.js';

/** Whole word abbreviations and slang of Brazilian chat writing, folded to lower case. */
export const ABBREVIATIONS = Object.freeze({
  vc: 'você', vcs: 'vocês', voce: 'você', q: 'que', pq: 'porque', tb: 'também', tbm: 'também', tmb: 'também',
  hj: 'hoje', amanha: 'amanhã', agr: 'agora', dps: 'depois', mt: 'muito', mto: 'muito', mta: 'muita', mts: 'muitos',
  n: 'não', nao: 'não', ñ: 'não', qdo: 'quando', qnd: 'quando', qto: 'quanto', cmg: 'comigo', ctg: 'contigo',
  ctz: 'certeza', msg: 'mensagem', msgs: 'mensagens', img: 'imagem', imgs: 'imagens', pfv: 'por favor', pf: 'por favor',
  pls: 'por favor', obg: 'obrigado', vlw: 'valeu', td: 'tudo', tds: 'todos', oq: 'o que', oque: 'o que', msm: 'mesmo',
  eh: 'é', ta: 'está', tá: 'está', to: 'estou', tô: 'estou', tava: 'estava', pra: 'para', pro: 'para o', pros: 'para os',
  trab: 'trabalho', trabs: 'trabalhos', facul: 'faculdade', prof: 'professor', profa: 'professora', apresent: 'apresentação',
  bio: 'biologia', geo: 'geografia', hist: 'história', mat: 'matemática', fisica: 'física', quimica: 'química',
  filo: 'filosofia', socio: 'sociologia', info: 'informação', infos: 'informações',
  vdd: 'verdade', blz: 'beleza', flw: 'falou', dnv: 'de novo', sla: 'sei lá', tlgd: 'tá ligado',
  bjs: 'beijos', fds: 'fim de semana', qq: 'qualquer', qlq: 'qualquer', vid: 'vídeo', video: 'vídeo',
  celula: 'célula', celulas: 'células', redacao: 'redação', resumao: 'resumão', ingles: 'inglês', espanhol: 'espanhol',
  numero: 'número', pagina: 'página', paginas: 'páginas', historia: 'história', matematica: 'matemática', apresentacao: 'apresentação',
  licao: 'lição', funcao: 'função', questao: 'questão', questoes: 'questões', exercicio: 'exercício', exercicios: 'exercícios',
  ate: 'até', tambem: 'também', entao: 'então', sao: 'são', voces: 'vocês', analise: 'análise', ultimo: 'último'
});

/** Frequent typos (letter swaps and missing letters) of common request words. */
export const TYPOS = Object.freeze({
  qeu: 'que', uqe: 'que', fazr: 'fazer', faze: 'fazer', fazee: 'fazer', esceva: 'escreva', escrva: 'escreva', esreva: 'escreva',
  resuno: 'resumo', reusmo: 'resumo', rseumo: 'resumo', expique: 'explique', explcia: 'explica', expica: 'explica',
  trabaho: 'trabalho', trabalo: 'trabalho', trablho: 'trabalho', biologa: 'biologia', biolgia: 'biologia', matematca: 'matemática',
  imgem: 'imagem', imagme: 'imagem', iamgem: 'imagem', ftoo: 'foto', gatu: 'gato', cahorro: 'cachorro', cachoro: 'cachorro',
  apresentaçao: 'apresentação', apresentasao: 'apresentação', redaçao: 'redação', redasao: 'redação', planilia: 'planilha', planiha: 'planilha',
  porfavor: 'por favor', obrigadu: 'obrigado', tbem: 'também', hje: 'hoje', amanah: 'amanhã', amnha: 'amanhã', amanhaa: 'amanhã',
  teh: 'the', adn: 'and', waht: 'what', hwo: 'how', wirte: 'write', wrtie: 'write', summery: 'summary', reciept: 'receipt', definately: 'definitely'
});

const WORD = /[\p{L}\p{N}_]+/gu;

/**
 * Expands abbreviations and fixes known typos, keeping everything else as written. Only for Portuguese and
 * English looking text; code blocks and addresses are left alone.
 * @param {string} text
 * @returns {{ text: string, fixes: Array<[string, string]> }}
 */
export function normalizePrompt(text) {
  const s = String(text ?? '');
  if (!s.trim() || /```|https?:\/\/|[{};<>]/.test(s)) return { text: s, fixes: [] };
  const fixes = [];
  const out = s.replace(WORD, (w, at) => {
    const low = w.toLowerCase();
    // Single letters are abbreviations only when the sentence around them reads as chat ("q", "n", "s").
    if (low.length === 1 && !/^(q|n|ñ)$/.test(low)) return w;
    if (low === 'to' && /\b(want|need|how|going|have|from|is|are|was)\s*$/i.test(s.slice(0, at))) return w;
    const rep = TYPOS[low] || ABBREVIATIONS[low];
    if (!rep || rep === low) return w;
    // Keep English words that look like Portuguese abbreviations in English text.
    if (['to', 'pro', 'ta', 'ate', 'info', 'video', 'hist', 'mat', 'geo', 'bio', 'prof', 'n'].includes(low) && looksEnglish(s)) return w;
    const fixed = w[0] === w[0].toUpperCase() && w[0] !== w[0].toLowerCase() ? rep[0].toUpperCase() + rep.slice(1) : rep;
    fixes.push([w, fixed]);
    return fixed;
  });
  return { text: out, fixes };
}

const EN = /\b(the|and|what|how|please|write|make|about|with|for|this|that|is|are|can|you|my)\b/gi;
const PT = /\b(o|a|os|as|um|uma|de|do|da|que|para|pra|com|sobre|faz|faça|fazer|me|meu|minha|e|é|nao|não|vc|você)\b/gi;
function looksEnglish(s) { return (s.match(EN) || []).length > (s.match(PT) || []).length; }

// Verb stems match any ending (resum-o, explic-a); short nouns need a word end, so "fotossintese" is not "foto".
const TASK = /\b(?:faz|faça|fazer|faze|cria|crie|criar|escreve|escreva|gera|gere|gerar|monta|monte|resum|explic|traduz|corrig|make|write|create|draw|desenh|apresenta|configura|instala)|\b(?:img|imagem|image|fotos?|photos?|v[ií]deos?|trab|trabalho|reda[cç][aã]o|slides?|planilha|tabela|lista|plano|roteiro|c[oó]digo|code|site|app|script|landing|logo|post|email|e-mail|carta|curr[ií]culo|resume|cv|abre|abrir|open)\b/i;

/**
 * Whether a request deserves the brief pass: short or sloppy task requests. Greetings, questions with a clear
 * single answer and long detailed requests go straight to the answer.
 * @param {string} text
 * @param {{ mode?: string, fixes?: number }} [o]
 */
export function needsBrief(text, o = {}) {
  const s = String(text || '').trim();
  if (!s || s.length > 600 || /```/.test(s)) return false;
  const words = s.split(/\s+/).length;
  if (words < 2) return false;
  if (/^(oi+|ol[aá]|bom dia|boa tarde|boa noite|obrigad|valeu|ok|hi|hello|thanks)\b/i.test(s) && words <= 4) return false;
  const task = TASK.test(s);
  if (['image', 'video'].includes(o.mode)) return words <= 25;
  if (!task) return false;
  // A task with few words, or with chat abbreviations and typos, is the target.
  return words <= 18 || (o.fixes || 0) >= 2;
}

const MODE_FIELDS = {
  chat: 'goal, audience, format, length, style, constraints',
  study: 'goal, audience (school level), format (for example ABNT paper, summary, slides, flashcards), length (pages or words), style, constraints (deadline, teacher rules)',
  files: 'goal, audience, format (pdf, docx, xlsx, pptx, csv, md), length, style, constraints',
  image: 'goal (the subject), format (aspect and size), style (photo, illustration, 3D, painting), constraints (composition, lighting, colors, mood, what to avoid)',
  video: 'goal (the topic or story), audience, format (aspect and length in seconds), style, constraints (scenes, narration, music)',
  dev: 'goal (what to build or fix), audience (who uses it), format (stack, for example React with Vite and Tailwind), length (scope), style (look and feel), constraints',
  control: 'goal (what to do on the computer), format (the app or site), constraints (what must not happen), length (steps)'
};

/**
 * The prompt of the brief turn.
 * @param {{ text: string, normalized?: string, mode?: string, lang?: string, history?: Array<{role:string, content:string}>, profile?: string, today?: string }} o
 */
export function briefMessages(o) {
  const mode = MODE_FIELDS[o.mode] ? o.mode : 'chat';
  const recent = (o.history || []).slice(-4).map((m) => `${m.role === 'user' ? 'Person' : 'Assistant'}: ${String(m.content || '').slice(0, 400)}`).join('\n');
  const system = [
    'You turn short, vague or misspelled requests into a complete brief for an assistant. You never answer the request itself.',
    `Fill these fields: ${MODE_FIELDS[mode]}. Infer sensible defaults from the request, the conversation and what is known about the person; never leave a field empty when a reasonable default exists.`,
    'Fix typos and expand slang and abbreviations in "request" (the corrected request, same language as the person, same meaning).',
    'Ask a question ONLY when the request cannot be done well without the answer and no default is reasonable (for example "translate this" with no text). Then set "question" to ONE short question in the person\'s language. Otherwise "question" is null. Most requests need no question.',
    'Reply with JSON only: {"request": "...", "goal": "...", "audience": "...", "format": "...", "length": "...", "style": "...", "constraints": ["..."], "assumptions": ["..."], "question": null}'
  ].join('\n');
  const user = [
    o.today ? `Today: ${o.today}` : '',
    o.lang ? `Language of the person: ${o.lang}` : '',
    o.profile ? `Known about the person:\n${String(o.profile).slice(0, 1200)}` : '',
    recent ? `Conversation so far:\n${recent}` : '',
    `Mode: ${mode}`,
    `Request: ${String(o.text || '').slice(0, 1500)}`,
    o.normalized && o.normalized !== o.text ? `Request with abbreviations expanded: ${o.normalized.slice(0, 1500)}` : ''
  ].filter(Boolean).join('\n\n');
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

const str = (v, n = 300) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const list = (v, n = 6) => (Array.isArray(v) ? v : typeof v === 'string' && v ? [v] : []).map((x) => str(x, 200)).filter(Boolean).slice(0, n);

/**
 * Reads the brief the model wrote. Returns null when it is not usable (the answer then goes on with the
 * normalized request only).
 * @returns {Brief|null}
 */
export function parseBrief(text, fallbackRequest = '') {
  const j = looseJson(String(text || '').replace(/^[\s\S]*?(\{)/, '$1').replace(/\}[^}]*$/, '}'));
  if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const b = {
    request: str(j.request, 1500) || str(fallbackRequest, 1500),
    goal: str(j.goal), audience: str(j.audience), format: str(j.format), length: str(j.length), style: str(j.style),
    constraints: list(j.constraints), assumptions: list(j.assumptions, 4),
    question: str(j.question, 200) || null
  };
  if (b.question && !/\?\s*$/.test(b.question)) b.question += '?';
  if (!b.goal && !b.request) return null;
  return b;
}

/**
 * @typedef {{ request: string, goal: string, audience: string, format: string, length: string, style: string,
 *   constraints: string[], assumptions: string[], question: string|null }} Brief
 */

/** The brief as lines for the system prompt of the answer. */
export function briefToPrompt(b) {
  if (!b) return '';
  const lines = ['The person\'s request, understood and expanded into a brief (follow it; the person can see and change it):'];
  if (b.request) lines.push(`Request: ${b.request}`);
  for (const k of ['goal', 'audience', 'format', 'length', 'style']) if (b[k]) lines.push(`${k[0].toUpperCase()}${k.slice(1)}: ${b[k]}`);
  if (b.constraints?.length) lines.push(`Constraints: ${b.constraints.join('; ')}`);
  if (b.assumptions?.length) lines.push(`Assumptions made (mention them in one short line at the start only if they change the result a lot): ${b.assumptions.join('; ')}`);
  return lines.join('\n');
}

/** True when the assistant's last message was already a clarifying question (never ask twice in a row). */
export function askedLastTurn(history = []) {
  const last = [...history].reverse().find((m) => m.role === 'assistant');
  return !!last && (last.clarify === true || (String(last.content || '').trim().length < 240 && /\?\s*$/.test(String(last.content || '').trim())));
}

/**
 * The whole brief pass.
 * @param {{
 *   turn: (messages: any[], o: { maxTokens?: number, temperature?: number, signal?: AbortSignal }) => Promise<{ text: string }>,
 *   text: string, mode?: string, lang?: string, history?: Array<{role:string, content:string, clarify?: boolean}>,
 *   profile?: string, today?: string, signal?: AbortSignal, force?: boolean, allowQuestion?: boolean
 * }} o
 * @returns {Promise<{ used: boolean, normalized: string, fixes: Array<[string,string]>, brief: Brief|null, question: string|null }>}
 */
export async function expandRequest(o) {
  const { text: normalized, fixes } = normalizePrompt(o.text);
  const base = { used: false, normalized, fixes, brief: null, question: null };
  if (!o.force && !needsBrief(o.text, { mode: o.mode, fixes: fixes.length })) return base;
  let out = '';
  try {
    const r = await o.turn(briefMessages({ ...o, normalized }), { maxTokens: 360, temperature: 0.2, signal: o.signal });
    out = String(r?.text || '');
  } catch { return { ...base, used: fixes.length > 0 }; }
  const brief = parseBrief(out, normalized);
  if (!brief) return { ...base, used: fixes.length > 0 };
  const mayAsk = o.allowQuestion !== false && !askedLastTurn(o.history);
  const question = mayAsk && brief.question ? brief.question : null;
  if (!mayAsk) brief.question = null;
  return { used: true, normalized, fixes, brief, question };
}

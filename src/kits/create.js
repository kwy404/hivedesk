// "Criar meu kit": the chat model writes a new pack for any field the person names. The answer is parsed
// leniently (code fences, text around the JSON, trailing commas, typographic quotes), normalized and checked
// with the same schema as the bundled packs; when it fails, the model gets the problems and one more try.
// Isomorphic, no node: imports (the store saves the result).
import { CATEGORIES, NOTES, PACK_JSON_SCHEMA, validatePack, slugId } from './schema.js';
import { TOOLS, TOOL_IDS } from './tools/index.js';
import { BANCA_IDS } from '../study/quiz.js';

const LANGS = { 'pt-BR': 'português do Brasil', en: 'English', es: 'español', fr: 'français', de: 'Deutsch', it: 'italiano', ja: '日本語', ko: '한국어', 'zh-CN': '简体中文', ru: 'русский' };

/** The messages that ask the model for a pack. */
export function createMessages(field, o = {}) {
  const lang = LANGS[o.lang] ? o.lang : 'pt-BR';
  const tools = TOOL_IDS.map((id) => `${id} (${TOOLS[id].group})`).join(', ');
  const system = [
    'Você cria "kits de conhecimento": um modo de estudo para uma área ou profissão. Responda SOMENTE com um objeto JSON válido, sem texto antes ou depois, sem blocos de código.',
    'Campos:',
    '- "id": identificador curto em minúsculas com hífens (ex.: "engenharia-de-pesca").',
    `- "category": uma de ${CATEGORIES.join(', ')}.`,
    '- "names": { "pt-BR", "en", e se souber também "es", "fr", "de", "it", "ja", "ko", "zh-CN", "ru" } com o nome da área.',
    '- "summary": { "pt-BR", "en" } com uma frase curta sobre o que o kit faz.',
    `- "note": "health" para áreas de saúde, "law" para áreas jurídicas, senão null (valores possíveis: ${NOTES.join(', ')}, null).`,
    '- "system": instruções em português para o assistente nesse modo (5 a 10 frases): papel, como explicar, que tipo de exercício propor, referências e normas que costuma citar só pelo nome. Tom natural e técnico, sem sermão e sem avisos desnecessários.',
    '- "prompts": 5 a 8 mensagens sugeridas que um estudante mandaria, em português.',
    `- "exams": 1 a 4 estilos de prova reais da área { "name", "banca", "style" }; "banca" é o formato de questão, um de ${BANCA_IDS.join(', ')}.`,
    '- "templates": 1 a 3 modelos de documento da área { "title", "body" } em Markdown com [campos] para preencher.',
    '- "glossary": 8 a 15 termos { "term", "def" } com definições curtas e corretas.',
    `- "tools": ids de calculadoras que servem para a área, só destes: ${tools}. Lista vazia se nenhuma servir.`,
    '- "keywords": 3 a 8 palavras para busca.',
    'Não invente leis, números de normas ou fatos de que não tem certeza: prefira descrições gerais.'
  ].join('\n');
  const user = `Área: ${String(field).slice(0, 200)}\nEscreva os textos voltados ao estudante em ${LANGS[lang]} quando não forem os campos pt-BR/en.`;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

/**
 * The first JSON object in a model answer. Tolerates code fences, text around it, trailing commas and
 * typographic quotes used as JSON quotes. Returns null when nothing parses.
 */
export function parsePackJson(text) {
  if (text && typeof text === 'object') return text;
  let s = String(text || '').replace(/^\uFEFF/, '');
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1];
  const start = s.indexOf('{');
  if (start < 0) return null;
  // The matching closing brace, skipping strings.
  let depth = 0;
  let end = -1;
  let inStr = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { end = i; break; }
  }
  const body = end > 0 ? s.slice(start, end + 1) : s.slice(start);
  const tries = [
    body,
    body.replace(/,\s*([}\]])/g, '$1'),
    body.replace(/[\u201C\u201D]/g, '"').replace(/,\s*([}\]])/g, '$1')
  ];
  if (end < 0) {
    // A cut answer: close what is open.
    const open = [];
    let q = false;
    for (let i = 0; i < body.length; i++) {
      const c = body[i];
      if (q) { if (c === '\\') i++; else if (c === '"') q = false; continue; }
      if (c === '"') q = true; else if (c === '{' || c === '[') open.push(c); else if (c === '}' || c === ']') open.pop();
    }
    let fixed = body.replace(/,\s*"[^"]*"?\s*:?\s*"?[^"{}[\],]*$/, '');
    if (q && fixed === body) fixed += '"';
    fixed += open.reverse().map((c) => (c === '{' ? '}' : ']')).join('');
    tries.push(fixed.replace(/,\s*([}\]])/g, '$1'));
  }
  for (const t of tries) {
    try { const v = JSON.parse(t); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* next */ }
  }
  return null;
}

/** Fixes what a model usually gets slightly wrong before the schema check. */
export function normalizeGenerated(raw, field, o = {}) {
  const p = raw && typeof raw === 'object' ? { ...raw } : {};
  const fieldName = String(field || '').trim().slice(0, 80);
  if (typeof p.names === 'string') p.names = { 'pt-BR': p.names, en: p.names };
  if (!p.names || typeof p.names !== 'object') p.names = {};
  p.names = { ...p.names };
  if (!p.names['pt-BR']) p.names['pt-BR'] = p.names.pt || fieldName;
  if (!p.names.en) p.names.en = p.names['pt-BR'];
  if (typeof p.summary === 'string') p.summary = { 'pt-BR': p.summary };
  if (!p.summary || typeof p.summary !== 'object') p.summary = { 'pt-BR': p.names['pt-BR'] };
  const cat = slugId(p.category).replace(/-/g, '');
  p.category = CATEGORIES.includes(cat) ? cat : CATEGORIES.find((c) => cat.startsWith(c.slice(0, 4))) || 'humanas';
  if (p.note && !NOTES.includes(p.note)) p.note = /sa[uú]de|health|med/i.test(String(p.note)) ? 'health' : /law|direito|jur/i.test(String(p.note)) ? 'law' : null;
  if (Array.isArray(p.prompts)) p.prompts = p.prompts.map((x) => (typeof x === 'string' ? x : x?.text || x?.prompt || '')).filter(Boolean);
  if (Array.isArray(p.glossary)) p.glossary = p.glossary.map((g) => (typeof g === 'string' ? { term: g.split(/[:=]/)[0], def: g.split(/[:=]/).slice(1).join(':') } : { term: g?.term || g?.termo, def: g?.def || g?.definition || g?.definicao }));
  else if (p.glossary && typeof p.glossary === 'object') p.glossary = Object.entries(p.glossary).map(([term, def]) => ({ term, def: String(def) }));
  if (Array.isArray(p.exams)) p.exams = p.exams.map((e) => (typeof e === 'string' ? { name: e, style: e } : { ...e, banca: BANCA_IDS.includes(e?.banca) ? e.banca : 'generic', style: e?.style || e?.name }));
  if (Array.isArray(p.templates)) p.templates = p.templates.filter((x) => x && typeof x === 'object').map((x) => ({ ...x, body: x.body || x.content }));
  if (Array.isArray(p.tools)) p.tools = p.tools.filter((t) => TOOL_IDS.includes(t));
  // Kits the person makes are plain study modes: no flows, links or web rules from the model.
  delete p.flows;
  delete p.links;
  delete p.web;
  delete p.custom;
  p.id = slugId(p.id) || slugId(fieldName) || 'meu-kit';
  if (o.taken?.(p.id)) p.id = o.freeId ? o.freeId(p.id) : `${p.id}-2`;
  p.version = 1;
  return p;
}

/**
 * Asks the model for a pack, with one retry that lists the problems.
 * @param {{ ask: (req: { messages: any[], schema?: object, maxTokens?: number, temperature?: number, signal?: AbortSignal }) => Promise<{ text?: string, json?: any }>,
 *   field: string, lang?: string, taken?: (id: string) => boolean, freeId?: (id: string) => string, signal?: AbortSignal }} o
 * @returns {Promise<{ pack: object, tries: number }>}
 * @throws err.code 'bad_output' with err.errors when both answers fail the schema
 */
export async function generateKit(o) {
  const field = String(o.field || '').trim();
  if (!field) throw Object.assign(new Error('name a field first'), { code: 'bad_request' });
  const messages = createMessages(field, { lang: o.lang });
  let errors = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await o.ask({ messages, schema: PACK_JSON_SCHEMA, maxTokens: 3500, temperature: attempt === 1 ? 0.4 : 0.2, signal: o.signal });
    const raw = r?.json && typeof r.json === 'object' ? r.json : parsePackJson(r?.text);
    if (!raw) errors = ['the answer was not a JSON object'];
    else {
      const v = validatePack(normalizeGenerated(raw, field, o), { custom: true });
      if (v.ok) return { pack: v.pack, tries: attempt };
      errors = v.errors;
    }
    messages.push({ role: 'assistant', content: String(r?.text || JSON.stringify(r?.json || '')).slice(0, 12000) });
    messages.push({ role: 'user', content: `O JSON não passou na verificação: ${errors.slice(0, 8).join('; ')}. Responda de novo com o objeto JSON completo e corrigido, só o JSON.` });
  }
  throw Object.assign(new Error(`the model did not write a valid kit: ${errors.slice(0, 4).join('; ')}`), { code: 'bad_output', errors });
}

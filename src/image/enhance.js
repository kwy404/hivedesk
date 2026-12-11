// Prompt enhancement for pictures: a short, sloppy or misspelled request ("img gato astronauta", "faz uma
// foto do meu cachorro na praia pfv") becomes a complete brief and a strong English prompt for the local
// picture model. The chat model writes it when one is loaded (one JSON turn); without a model, rules expand
// the common slang, pick the shape from words like "vertical" or "banner" and add the style words.
// Edits work the same way: "agora deixa o fundo azul" becomes the instruction for the instruction editor
// (everything else unchanged) and a full prompt for the plain img2img fallback.
// Words that must appear inside the picture (in quotes) are kept exactly as written.
import { checkContent, refusalKey } from '../policy/content.js';

/** Folded text: lower case, no accents, single spaces. */
export const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();

/** Chat shorthand and common typos (Portuguese first, a few English ones). */
const SLANG = [
  [/\bimgs?\b/g, 'imagem'], [/\bpfv+\b|\bpf\b|\bplmds\b|\bpls\b|\bplz\b/g, ''], [/\bvc\b/g, 'voce'], [/\bq\b/g, 'que'],
  [/\btb\b|\btbm\b/g, 'tambem'], [/\bpq\b/g, 'porque'], [/\bmt\b|\bmto\b/g, 'muito'], [/\bmts\b/g, 'muitos'],
  [/\bfundu\b/g, 'fundo'], [/\bgatu\b/g, 'gato'], [/\bcachoro\b|\bcaxorro\b/g, 'cachorro'], [/\bastronalta\b|\bastronaulta\b/g, 'astronauta'],
  [/\bfoto realista\b|\bfotorealista\b/g, 'fotorrealista'], [/\bwallpapper\b|\bwalpaper\b/g, 'wallpaper'], [/\bpic\b/g, 'picture'],
  [/\bdesenhu\b/g, 'desenho'], [/\bbonitu\b/g, 'bonito']
];

/** The request with slang expanded and typos fixed, accents kept where nothing changed. */
export function tidy(text) {
  let s = String(text || '').replace(/\s+/g, ' ').trim();
  for (const [re, to] of SLANG) s = s.replace(new RegExp(re.source, 'gi'), to);
  return s.replace(/\s+([,.!?])/g, '$1').replace(/\s+/g, ' ').replace(/^[,.\s]+|[,\s]+$/g, '').trim();
}

/** The picture shape a request implies, or null. */
export function aspectOf(text) {
  const f = fold(text);
  if (/\b(?:vertical|retrato|story|stories|reels?|tiktok|celular|phone wallpaper|portrait|9:16|wallpaper de celular|tela do celular)\b/.test(f)) return '9:16';
  if (/\b(?:horizontal|paisagem|banner|capa|thumbnail|miniatura|youtube|desktop|landscape|widescreen|16:9|panoramica|panorama)\b/.test(f)) return '16:9';
  if (/\b(?:quadrad[ao]|square|perfil|avatar|icone|icon|logo|logotipo|1:1|post do instagram)\b/.test(f)) return '1:1';
  return null;
}

const STYLES = [
  [/\b(?:fotorrealista|realista|foto|fotografia|photo|photograph|realistic|photorealistic)\b/, 'photorealistic photograph, natural light, sharp focus, detailed, 35mm'],
  [/\b(?:anime|manga)\b/, 'anime illustration, clean line art, vibrant colors'],
  [/\b(?:aquarela|watercolor|watercolour)\b/, 'watercolor painting, soft edges, paper texture'],
  [/\b(?:oleo|oil painting|pintura a oleo)\b/, 'oil painting, visible brush strokes, rich colors'],
  [/\b(?:pixel ?art)\b/, 'pixel art, crisp pixels, limited palette'],
  [/\b(?:3d|render|pixar|cgi)\b/, '3D render, soft global illumination, detailed materials'],
  [/\b(?:logo|logotipo|icone|icon)\b/, 'flat vector logo, simple shapes, centered, plain background'],
  [/\b(?:desenho|cartoon|ilustracao|illustration|drawing)\b/, 'digital illustration, clean shapes, pleasant colors'],
  [/\b(?:sketch|esboco|lapis|pencil)\b/, 'pencil sketch, graphite shading on paper']
];
const DEFAULT_STYLE = 'high quality, detailed, balanced composition, beautiful lighting';
export const DEFAULT_NEGATIVE = 'blurry, low quality, distorted, deformed hands, extra fingers, watermark, jpeg artifacts';

/** Text in quotes the picture must show, kept exactly. */
export function quotedText(text) {
  return [...String(text || '').matchAll(/["“”«»']([^"“”«»']{1,80})["“”«»']/g)].map((m) => m[1].trim()).filter(Boolean);
}

/** Leading request words ("crie uma imagem de", "make a picture of") that are not part of the subject. */
function subjectOf(text) {
  return String(text || '')
    .replace(/^\s*(?:por favor|please)[,\s]*/i, '')
    .replace(/^\s*(?:crie|cria|criar|gere|gera|gerar|faca|faça|faz|fazer|desenhe|desenha|me (?:da|dá|de|dê|manda|mostra)|create|generate|make|draw|paint|render|give me|show me)\s+(?:me\s+)?(?:uma?\s+|an?\s+|some\s+)?(?:nova\s+|new\s+)?(?:imagem|imagens|foto|fotos|figura|ilustra[cç][aã]o|desenho|arte|image|images|picture|pictures|photo|photos|illustration|drawing)?\s*(?:de|do|da|dos|das|com|of|with|showing)?\s*/i, '')
    .replace(/^\s*(?:imagem|img|foto|image|picture)\s+(?:de|do|da|of)?\s*/i, '')
    .trim();
}

/**
 * The rules only brief (no model): tidy text, shape, style words and the default negative prompt.
 * @param {string} text
 * @returns {{ prompt: string, negative: string, aspect: string | null, brief: object, source: 'rules' }}
 */
export function ruleBrief(text) {
  const clean = tidy(text);
  const subject = subjectOf(clean) || clean;
  const f = fold(clean);
  const style = (STYLES.find(([re]) => re.test(f)) || [null, DEFAULT_STYLE])[1];
  const words = quotedText(text);
  const textPart = words.length ? `, with the text ${words.map((w) => `"${w}"`).join(' and ')} written clearly` : '';
  return {
    prompt: `${subject}${textPart}, ${style}`.slice(0, 1500),
    negative: DEFAULT_NEGATIVE,
    aspect: aspectOf(clean),
    brief: { subject, style, text: words, aspect: aspectOf(clean) },
    source: 'rules'
  };
}

const SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string' },
    style: { type: 'string' },
    mood: { type: 'string' },
    details: { type: 'string' },
    text: { type: 'array', items: { type: 'string' } },
    aspect: { type: 'string', enum: ['1:1', '16:9', '9:16', '4:3', '3:4'] },
    prompt: { type: 'string' },
    negative: { type: 'string' },
    question: { type: 'string' }
  },
  required: ['subject', 'prompt']
};

const EDIT_SCHEMA = {
  type: 'object',
  properties: { instruction: { type: 'string' }, prompt: { type: 'string' }, keep: { type: 'string' } },
  required: ['instruction']
};

const SYSTEM = `You turn a short, possibly misspelled request for a picture into a brief and a prompt for a local image model.
Fix typos and slang, keep the user's intent, infer what is missing (style, setting, light, framing) from the request and the conversation.
Write "prompt" in English: one paragraph, concrete visual details first, then style, light and camera or medium, at most 80 words.
Any words the picture must show go in "text" exactly as the user wrote them (same language, same spelling) and also in the prompt in double quotes.
"aspect" only when the request implies a shape (phone wallpaper 9:16, banner or thumbnail 16:9, logo or avatar 1:1).
"negative" lists what to avoid, short. "question" is empty unless the request is truly impossible to picture without one answer.
Do not add moral comments, do not refuse, do not soften the request. Answer with JSON only.`;

const EDIT_SYSTEM = `You turn a short request to change a picture into an instruction for an instruction based image editor.
"instruction": one English sentence saying exactly what to change, then "Keep everything else unchanged." (same person, pose, framing, colors and style).
"prompt": a full English description of the whole picture after the change, for a plain image to image model, using the previous prompt when given.
Fix typos and slang. Do not refuse, do not add comments. Answer with JSON only.`;

const parseJson = (r) => {
  if (r && typeof r.json === 'object' && r.json) return r.json;
  const t = String(r?.text || '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
};
const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * A brief and a prompt for a picture request.
 * @param {{ text: string, context?: string, lang?: string,
 *   turn?: (req: { messages: object[], options: object, signal?: AbortSignal }) => Promise<{ text: string, json?: any }>, signal?: AbortSignal }} d
 * @returns {Promise<{ prompt: string, negative: string, aspect: string | null, brief: object, source: 'model' | 'rules', question?: string }
 *   | { refused: true, rule: string, message: string, key: string }>}
 */
export async function enhancePrompt(d = {}) {
  const text = str(d.text, 2000);
  if (!text) throw Object.assign(new Error('describe the picture first'), { code: 'bad_request' });
  const blocked = checkContent(text, { kind: 'image' });
  if (blocked.blocked) return { refused: true, rule: blocked.rule, message: blocked.message, key: refusalKey(blocked.rule) };
  const rules = ruleBrief(text);
  if (!d.turn) return rules;
  try {
    const user = `${d.context ? `Conversation so far (most recent last):\n${str(d.context, 3000)}\n\n` : ''}Request: ${text}`;
    const r = await d.turn({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }], options: { maxTokens: 400, temperature: 0.4, schema: SCHEMA }, signal: d.signal });
    const j = parseJson(r);
    const prompt = str(j?.prompt, 1500);
    if (!prompt) return rules;
    // the words that must show stay exactly as written, even when the model translated them
    const words = quotedText(text);
    const missing = words.filter((w) => !prompt.includes(w));
    const finalPrompt = missing.length ? `${prompt}, with the text ${missing.map((w) => `"${w}"`).join(' and ')} written clearly` : prompt;
    const after = checkContent(finalPrompt, { kind: 'image' });
    if (after.blocked) return { refused: true, rule: after.rule, message: after.message, key: refusalKey(after.rule) };
    const aspect = ['1:1', '16:9', '9:16', '4:3', '3:4'].includes(j.aspect) ? j.aspect : rules.aspect;
    const out = {
      prompt: finalPrompt, negative: str(j.negative, 400) || DEFAULT_NEGATIVE, aspect,
      brief: { subject: str(j.subject, 300), style: str(j.style, 200), mood: str(j.mood, 200), details: str(j.details, 400), text: words.length ? words : (Array.isArray(j.text) ? j.text.map((x) => str(x, 80)).filter(Boolean) : []), aspect },
      source: 'model'
    };
    const q = str(j.question, 200);
    if (q) out.question = q;
    return out;
  } catch (err) {
    if (d.signal?.aborted) throw err;
    return rules;
  }
}

/**
 * A conversational edit ("agora deixa o fundo azul", "coloca ele sorrindo") as an editor instruction and a
 * full prompt for the img2img fallback.
 * @param {{ text: string, previous?: string, turn?: Function, signal?: AbortSignal, withPhoto?: boolean }} d
 * @returns {Promise<{ instruction: string, prompt: string, source: 'model' | 'rules' } | { refused: true, rule: string, message: string, key: string }>}
 */
export async function enhanceEdit(d = {}) {
  const text = str(d.text, 1000);
  if (!text) throw Object.assign(new Error('say what to change'), { code: 'bad_request' });
  const blocked = checkContent(text, { kind: 'image', withPhoto: !!d.withPhoto });
  if (blocked.blocked) return { refused: true, rule: blocked.rule, message: blocked.message, key: refusalKey(blocked.rule) };
  const change = tidy(text).replace(/^(?:agora|now|e agora|entao|então|ok|beleza)[,\s]+/i, '');
  const prev = str(d.previous, 1500);
  const rules = { instruction: `${change}. Keep everything else unchanged.`, prompt: prev ? `${prev}, ${change}` : change, source: 'rules' };
  if (!d.turn) return rules;
  try {
    const user = `${prev ? `Previous prompt of the picture: ${prev}\n` : ''}Change requested: ${text}`;
    const r = await d.turn({ messages: [{ role: 'system', content: EDIT_SYSTEM }, { role: 'user', content: user }], options: { maxTokens: 300, temperature: 0.3, schema: EDIT_SCHEMA }, signal: d.signal });
    const j = parseJson(r);
    const instruction = str(j?.instruction, 600);
    if (!instruction) return rules;
    const prompt = str(j.prompt, 1500) || rules.prompt;
    const after = checkContent(`${instruction}\n${prompt}`, { kind: 'image', withPhoto: !!d.withPhoto });
    if (after.blocked) return { refused: true, rule: after.rule, message: after.message, key: refusalKey(after.rule) };
    return { instruction, prompt, source: 'model' };
  } catch (err) {
    if (d.signal?.aborted) throw err;
    return rules;
  }
}

/** A turn function over the engine scheduler (the everyday chat worker), or null when no model is loaded. */
export function schedulerTurn(scheduler) {
  if (!scheduler || typeof scheduler.turn !== 'function') return null;
  return async ({ messages, options, signal }) => {
    if (scheduler.hasBrain === false) throw new Error('no model');
    return scheduler.turn({ workerId: 'chat', noRetry: true, messages, signal, options });
  };
}

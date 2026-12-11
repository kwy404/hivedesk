// A video plan from a short request ("faz um video sobre o ciclo da agua"): scenes with a picture prompt,
// a short caption and a length, plus an optional narration, written by the chat model as JSON. Without a
// model, rules make a plain plan from the topic (one to four scenes) that the user edits before rendering.
import { checkContent, refusalKey } from '../policy/content.js';
import { tidy, aspectOf } from '../image/enhance.js';

const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    size: { type: 'string', enum: ['landscape', 'portrait', 'square'] },
    narration: { type: 'string' },
    scenes: {
      type: 'array', minItems: 1, maxItems: 12,
      items: { type: 'object', properties: { prompt: { type: 'string' }, caption: { type: 'string' }, seconds: { type: 'number' } }, required: ['prompt'] }
    }
  },
  required: ['title', 'scenes']
};

const SYSTEM = `You plan a short video made of still pictures with slow camera motion, captions and an optional narration.
Fix typos and slang and infer what the user wants. Plan 3 to 8 scenes (more only when asked), 3 to 6 seconds each.
For every scene: "prompt" is an English description of one picture (subject, setting, style, light; at most 50 words, the same visual style in every scene),
"caption" is a short on-screen text in the user's language (at most 10 words, may be empty).
"narration" is what a voice says over the whole video, in the user's language, about 2.5 words per second of video, or empty when the user did not ask for a voice or narration.
"size": portrait for phone formats (reels, stories, tiktok, shorts), square for posts, else landscape.
Do not refuse, do not add comments. Answer with JSON only.`;

const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const parseJson = (r) => {
  if (r && typeof r.json === 'object' && r.json) return r.json;
  const t = String(r?.text || '');
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
};

/** The video size a request implies. */
export function sizeOf(text) {
  const a = aspectOf(text);
  return a === '9:16' ? 'portrait' : a === '1:1' ? 'square' : 'landscape';
}

/** Whether the request asks for a voice over. */
export const wantsVoice = (text) => /\b(?:narra|narrac|narrad|narration|narrator|voice ?over|locu[cç]|com voz|with voice|falando|narrated)/i.test(String(text || ''));

/** A plain plan without a model: the topic as one to four scenes split on commas and "e"/"and". */
export function rulePlan(text) {
  const topic = tidy(text)
    .replace(/^\s*(?:crie|cria|criar|gere|gera|faca|faça|faz|fazer|monte|monta|create|make|generate)\s+(?:me\s+)?(?:uma?\s+|an?\s+)?(?:video|vídeo|clipe|clip|filme|animac\w*|animation)\s*(?:de|do|da|sobre|about|of|on)?\s*/i, '')
    .replace(/\b(?:com narra\w*|with narration|narrado)\b/gi, '').trim() || tidy(text);
  const parts = topic.split(/\s*(?:,|;|\bdepois\b|\bthen\b|\be depois\b)\s*/i).map((x) => x.trim()).filter((x) => x.length > 2).slice(0, 4);
  const list = parts.length > 1 ? parts : [topic];
  return {
    title: topic.slice(0, 80),
    size: sizeOf(text),
    narration: '',
    scenes: list.map((p) => ({ prompt: `${p}, cinematic still, beautiful light, detailed`, caption: p.slice(0, 60), seconds: 4 })),
    source: 'rules'
  };
}

/**
 * @param {{ text: string, context?: string, turn?: Function, signal?: AbortSignal }} d
 * @returns {Promise<{ title: string, size: string, narration: string, scenes: Array<{ prompt: string, caption: string, seconds: number }>, source: 'model' | 'rules' }
 *   | { refused: true, rule: string, message: string, key: string }>}
 */
export async function planVideo(d = {}) {
  const text = str(d.text, 2000);
  if (!text) throw Object.assign(new Error('say what the video is about'), { code: 'bad_request' });
  const blocked = checkContent(text, { kind: 'image' });
  if (blocked.blocked) return { refused: true, rule: blocked.rule, message: blocked.message, key: refusalKey(blocked.rule) };
  const rules = rulePlan(text);
  if (!d.turn) return rules;
  try {
    const user = `${d.context ? `Conversation so far:\n${str(d.context, 3000)}\n\n` : ''}Request: ${text}`;
    const r = await d.turn({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }], options: { maxTokens: 1200, temperature: 0.5, schema: SCHEMA }, signal: d.signal });
    const j = parseJson(r);
    const scenes = (Array.isArray(j?.scenes) ? j.scenes : []).slice(0, 12)
      .map((s) => ({ prompt: str(s?.prompt, 600), caption: str(s?.caption, 120), seconds: Math.min(10, Math.max(2, Math.round(Number(s?.seconds) || 4))) }))
      .filter((s) => s.prompt);
    if (!scenes.length) return rules;
    const plan = {
      title: str(j.title, 80) || rules.title,
      size: ['landscape', 'portrait', 'square'].includes(j.size) ? j.size : rules.size,
      narration: wantsVoice(text) || d.narration ? str(j.narration, 5000) : '',
      scenes,
      source: 'model'
    };
    const all = [plan.narration, ...scenes.map((s) => `${s.prompt}\n${s.caption}`)].join('\n');
    const after = checkContent(all, { kind: 'image' });
    if (after.blocked) return { refused: true, rule: after.rule, message: after.message, key: refusalKey(after.rule) };
    return plan;
  } catch (err) {
    if (d.signal?.aborted) throw err;
    return rules;
  }
}

// Camera that explains the world: one frame of the webcam (or the phone's camera, or a still picture) goes to the
// local vision model (src/vision) with a question; the answer is a short explanation, labels pointing at parts of
// the picture (x, y from 0 to 1000, drawn over the live image by ui/wow/camera.js) and steps when the thing asks
// for them (homework, a plant to care for, a sign, a label, an engine). A model that answers in plain text instead
// of JSON still gives its words as the explanation; nothing is added that the model did not say.
import { LANGS } from '../../ui/listen/text.js';
import { WowError, str, parseJson } from './common.js';

export const EXPLAIN_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    labels: { type: 'array', items: { type: 'object', properties: { x: { type: 'integer' }, y: { type: 'integer' }, text: { type: 'string' } }, required: ['x', 'y', 'text'] } },
    steps: { type: 'array', items: { type: 'string' } }
  },
  required: ['title', 'summary', 'labels', 'steps']
};

export function explainPrompt({ lang = 'en', question = '' } = {}) {
  const language = LANGS[lang] || 'English';
  return {
    system: `You look through the camera of a student and explain what you see in ${language}, in plain words. Say what it is and what matters. If it is homework, explain how to solve it step by step; a plant, how to care for it; a sign or a label, what it says and means; an engine or a machine, its main parts. Point to at most five parts of the picture with x and y from 0 (left, top) to 1000 (right, bottom) and a label of one to four words. Answer with JSON only: {"title":"...","summary":"...","labels":[{"x":500,"y":500,"text":"..."}],"steps":["..."]}`,
    prompt: question ? `The student asks: ${question}` : 'What is this? Explain it.'
  };
}

/** The model answer as { title, summary, labels, steps }, or null when it said nothing usable. */
export function cleanExplain(text) {
  const j = parseJson(text);
  const clamp = (v) => Math.max(0, Math.min(1000, Math.round(Number(v))));
  if (j && typeof j === 'object' && (j.summary || j.title)) {
    const labels = (Array.isArray(j.labels) ? j.labels : [])
      .filter((l) => l && Number.isFinite(Number(l.x)) && Number.isFinite(Number(l.y)) && str(l.text, 80).trim())
      .slice(0, 6).map((l) => ({ x: clamp(l.x), y: clamp(l.y), text: str(l.text, 60).trim() }));
    const steps = (Array.isArray(j.steps) ? j.steps : []).map((s) => str(typeof s === 'string' ? s : s?.text, 300).trim()).filter(Boolean).slice(0, 10);
    const summary = str(j.summary, 2000).trim() || str(j.title, 200).trim();
    return { title: str(j.title, 120).trim(), summary, labels, steps, json: true };
  }
  const plain = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```[\s\S]*?```/g, '').trim();
  if (plain.length < 3) return null;
  return { title: '', summary: plain.slice(0, 2000), labels: [], steps: [], json: false };
}

/**
 * @param {{ vision: { ask: Function, status: Function } | null, check?: (text: string) => { blocked: boolean, rule?: string } }} o
 */
export function createCamera(o) {
  return {
    async explain({ image, question = '', lang = 'en', signal }) {
      if (!o.vision) throw new WowError('needs_install', 'the vision model is not part of this app', { what: 'vision' });
      const st = o.vision.status();
      if (!st.ready) throw new WowError('needs_install', 'the vision model is not installed yet', { what: 'vision', size: st.download?.size });
      const img = typeof image === 'string' ? image : '';
      if (!/^data:image\/(png|jpeg|webp);base64,/.test(img)) throw new WowError('bad_request', 'send one camera frame as a PNG or JPEG data URL');
      const q = str(question, 1000).trim();
      const c = o.check?.(q);
      if (c?.blocked) return { refused: true, rule: c.rule };
      const p = explainPrompt({ lang, question: q });
      const t0 = Date.now();
      const r = await o.vision.ask({ images: [img], prompt: p.prompt, system: p.system, schema: EXPLAIN_SCHEMA, maxTokens: 700, temperature: 0.2, signal });
      const out = cleanExplain(r?.text);
      if (!out) throw new WowError('model_unusable', 'the vision model gave no explanation');
      return { ...out, ms: Date.now() - t0, model: st.model?.id || null };
    }
  };
}

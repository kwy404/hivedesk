// The tutor prompt of live mode and the checks on what the vision model answers.
// The model sees the current screen and answers JSON:
//   { say, steps: [{ n, x, y, label, shape: 'circle'|'rect'|'arrow', box? }], wait_for_change, done }
// x, y and box are normalized 0..1000 to the screenshot (contracts.md, Vision).
import { cleanText } from './protocol.js';

export const TUTOR_SCHEMA = Object.freeze({
  type: 'object',
  properties: {
    say: { type: 'string' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'integer' },
          x: { type: 'number' },
          y: { type: 'number' },
          label: { type: 'string' },
          shape: { type: 'string', enum: ['circle', 'rect', 'arrow'] },
          box: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } } }
        },
        required: ['n', 'x', 'y', 'label', 'shape']
      }
    },
    wait_for_change: { type: 'boolean' },
    done: { type: 'boolean' }
  },
  required: ['say', 'steps', 'wait_for_change', 'done']
});

const LANG_NAME = { en: 'English', 'pt-BR': 'Brazilian Portuguese', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', ja: 'Japanese', ko: 'Korean', 'zh-CN': 'Simplified Chinese', ru: 'Russian' };

/** The system prompt of the tutor, in the user's language. */
export function tutorSystem(lang = 'en') {
  return [
    'You are the live screen tutor of hivedesk. You see the user\'s screen and teach them, step by step, how to do what they asked, the way a patient person sitting next to them would.',
    `Answer in ${LANG_NAME[lang] || 'English'}, in plain words for people who are not technical.`,
    'Reply with JSON only: { "say": string, "steps": [{ "n": number, "x": number, "y": number, "label": string, "shape": "circle"|"rect"|"arrow", "box"?: { "x", "y", "w", "h" } }], "wait_for_change": boolean, "done": boolean }.',
    'Coordinates are 0 to 1000, relative to the screenshot: x from the left edge, y from the top edge. Point at the exact center of the button, menu or field to use. Give "box" around it when you can see its edges.',
    '"say" is one or two short spoken sentences. "label" is two to five words that name what to click (for example the button text as it appears on the screen).',
    'Only give steps you can see on this screen now. When the next thing to click will appear only after the user acts, give the first step, set "wait_for_change" to true and "done" to false: you will see the new screen and continue.',
    'When the question is only about what is on the screen, answer in "say" with an empty "steps" list and "done" true. When the task is finished, say so and set "done" true.',
    'Never invent buttons that are not visible. If you cannot find the place, say what to look for and give no steps.'
  ].join('\n');
}

/** The user turn: the goal, what was done so far, and what changed. */
export function tutorPrompt({ goal, history = [], note = '' }) {
  const lines = [`The user asked: ${String(goal || '').slice(0, 600)}`];
  if (history.length) lines.push(`Steps already done: ${history.slice(-8).map((h, i) => `${i + 1}. ${h}`).join(' ')}`);
  if (note) lines.push(note);
  lines.push('Look at the screenshot and answer with the JSON.');
  return lines.join('\n');
}

const fin = (v) => Number.isFinite(+v);
const clamp = (v) => Math.max(0, Math.min(1000, +v));

/** Pulls the first JSON object out of a text answer. */
export function extractJson(text) {
  const s = String(text || '');
  const i = s.indexOf('{');
  const j = s.lastIndexOf('}');
  if (i < 0 || j <= i) return null;
  try { return JSON.parse(s.slice(i, j + 1)); } catch { return null; }
}

/**
 * An answer that was cut off in the middle of its JSON (the token limit, a small model repeating a step):
 * only its "say" is kept, so the person never reads raw JSON. Plain text that is not JSON returns null.
 */
function cutJson(text) {
  const s = String(text || '').trim();
  if (!/^\{|^```/.test(s) && !/"say"\s*:/.test(s)) return null;
  const m = /"say"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(s);
  let say = '';
  if (m) { try { say = JSON.parse(`"${m[1]}"`); } catch { say = m[1]; } }
  return { say, steps: [] };
}

/**
 * The model's answer, checked: steps with valid coordinates only, numbered in order, at most 8.
 * @returns {{ say: string, steps: any[], wait_for_change: boolean, done: boolean }}
 */
export function normalizeAnswer(raw) {
  const a = raw && typeof raw === 'object' ? raw : extractJson(raw) || cutJson(raw) || { say: String(raw || '').slice(0, 400) };
  const steps = (Array.isArray(a.steps) ? a.steps : [])
    .filter((s) => s && fin(s.x) && fin(s.y))
    .slice(0, 8)
    .map((s, i) => {
      const step = { n: i + 1, x: clamp(s.x), y: clamp(s.y), label: cleanText(s.label || '', 60), shape: ['circle', 'rect', 'arrow'].includes(s.shape) ? s.shape : 'circle' };
      if (s.box && [s.box.x, s.box.y, s.box.w, s.box.h].every(fin) && +s.box.w > 0 && +s.box.h > 0) {
        step.box = { x: clamp(s.box.x), y: clamp(s.box.y), w: Math.min(1000, +s.box.w), h: Math.min(1000, +s.box.h) };
      }
      return step;
    });
  return {
    say: cleanText(a.say || '', 400),
    steps,
    wait_for_change: a.wait_for_change !== false && steps.length > 0,
    done: a.done === true || (!steps.length && a.done !== false)
  };
}

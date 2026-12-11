// The "plan" step of computer control: the vision model looks at the screenshot and answers with one action
// as JSON, constrained by a schema. Coordinates are 0..1000 relative to the screenshot (see coords.js).
import { decodePng, encodePng, scaleDown } from './png.js';

export const ACTION_TYPES = ['click', 'double_click', 'right_click', 'type', 'key', 'scroll', 'open', 'wait', 'done', 'ask'];

/** The JSON schema the vision model fills: one action per turn. */
export const ACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['type', 'say'],
  properties: {
    type: { type: 'string', enum: ACTION_TYPES },
    x: { type: 'integer', minimum: 0, maximum: 1000 },
    y: { type: 'integer', minimum: 0, maximum: 1000 },
    text: { type: 'string', maxLength: 2000 },
    keys: { type: 'string', maxLength: 60 },
    dx: { type: 'integer', minimum: -20, maximum: 20 },
    dy: { type: 'integer', minimum: -20, maximum: 20 },
    target: { type: 'string', maxLength: 300 },
    screen: { type: 'string', maxLength: 300 },
    say: { type: 'string', maxLength: 200 },
    irreversible: { type: 'boolean' }
  }
};

export const SYSTEM_PROMPT = [
  'You operate a computer for the person, one small step at a time, by looking at screenshots.',
  'Answer with exactly one JSON action and nothing else.',
  'Coordinates x and y are integers from 0 to 1000 relative to the screenshot: 0,0 is the top left corner, 1000,1000 the bottom right.',
  'Actions: click, double_click, right_click (x, y and target: what you click), type (text), key (keys, like "ctrl+c", "enter", "alt+tab"),',
  'scroll (dy: notches, positive goes down; dx for sideways), open (target: an app name, a file path or a web address), wait (when something is loading),',
  'done (the goal is reached; say what you did), ask (you need something from the person; say the question).',
  'Always fill "say" with one short sentence in the language of the goal, telling the person what you do now.',
  'Fill "screen" with a few words about what is on the screen around the step (for example "email draft to Ana with a Send button").',
  'Set "irreversible" to true when the step deletes files, sends a message or an email, pays or buys, installs software or changes system settings.',
  'Prefer keyboard shortcuts and "open" over long chains of clicks. Click the center of buttons and fields.',
  'If the last step did not change the screen, try something else instead of repeating it.'
].join('\n');

/** The user prompt for one step: the goal and a short history. */
export function buildPrompt({ goal, history = [], width, height, platform }) {
  const recent = history.slice(-8).map((h, i) => {
    const a = h.action || {};
    const what = [a.type, a.target ? `"${String(a.target).slice(0, 80)}"` : '', a.type === 'type' ? `"${String(a.text || '').slice(0, 60)}"` : '', a.keys || ''].filter(Boolean).join(' ');
    const result = h.error ? `failed: ${String(h.error).slice(0, 80)}` : h.changed === false ? 'the screen did not change' : 'the screen changed';
    return `${i + 1}. ${what} (${result})`;
  });
  return [
    `Goal: ${String(goal || '').slice(0, 1000)}`,
    width && height ? `The screenshot is ${width}x${height} pixels.` : '',
    platform === 'darwin' ? 'The computer runs macOS: shortcuts use cmd (for example cmd+c, cmd+space to search apps).' : platform === 'win32' ? 'The computer runs Windows: the Start menu opens with the win key.' : platform === 'linux' ? 'The computer runs Linux.' : '',
    recent.length ? `Steps so far:\n${recent.join('\n')}` : 'No steps yet.',
    'What is the next single action? Answer with JSON only.'
  ].filter(Boolean).join('\n\n');
}

function firstJson(text) {
  const s = String(text || '');
  const start = s.indexOf('{');
  if (start === -1) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

const ALIASES = { doubleclick: 'double_click', double: 'double_click', rightclick: 'right_click', press: 'key', hotkey: 'key', write: 'type', finish: 'done', finished: 'done', question: 'ask', launch: 'open' };
const int = (v, lo, hi) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : undefined; };

/**
 * Normalizes what the model answered into an action, or null when it is not usable.
 * @returns {null | { type: string, x?: number, y?: number, text?: string, keys?: string, dx?: number, dy?: number, target?: string, screen?: string, say: string, irreversible?: boolean }}
 */
export function parseAction(answer) {
  const raw = answer && typeof answer === 'object' && !Array.isArray(answer) ? answer : firstJson(answer);
  if (!raw || typeof raw !== 'object') return null;
  let type = String(raw.type || raw.action || '').toLowerCase().replace(/[\s-]+/g, '_');
  type = ALIASES[type.replace(/_/g, '')] || ALIASES[type] || type;
  if (!ACTION_TYPES.includes(type)) return null;
  const a = { type, say: String(raw.say || '').slice(0, 200) };
  if (['click', 'double_click', 'right_click'].includes(type)) {
    a.x = int(raw.x, 0, 1000);
    a.y = int(raw.y, 0, 1000);
    if (a.x === undefined || a.y === undefined) return null;
  }
  if (type === 'type') { a.text = String(raw.text ?? ''); if (!a.text) return null; }
  if (type === 'key') { a.keys = String(raw.keys || raw.text || '').trim().toLowerCase(); if (!a.keys) return null; }
  if (type === 'scroll') {
    a.dx = int(raw.dx, -20, 20) || 0;
    a.dy = int(raw.dy, -20, 20) || 0;
    if (!a.dx && !a.dy) a.dy = 3;
    if (raw.x != null && raw.y != null) { a.x = int(raw.x, 0, 1000); a.y = int(raw.y, 0, 1000); }
  }
  if (type === 'open') { a.target = String(raw.target || raw.text || '').trim(); if (!a.target) return null; }
  if (type === 'wait') a.ms = int(raw.ms, 200, 5000) || 1000;
  if (raw.target != null && a.target === undefined) a.target = String(raw.target).slice(0, 300);
  if (raw.screen != null) a.screen = String(raw.screen).slice(0, 300);
  if (raw.irreversible === true) a.irreversible = true;
  if ((type === 'done' || type === 'ask') && raw.text && !a.say) a.say = String(raw.text).slice(0, 200);
  return a;
}

/** A smaller copy of a screenshot for the model (the coordinates stay normalized, so nothing else changes). */
export function shrinkForModel(png, maxWidth) {
  if (!maxWidth) return png;
  try {
    const img = decodePng(png);
    if (img.width <= maxWidth) return png;
    return encodePng(scaleDown(img, maxWidth));
  } catch {
    return png;
  }
}

/**
 * A decide() for runControl that asks the vision model (src/vision, contracts.md).
 * @param {{ ask: (o: object) => Promise<{ text: string, json?: any }> }} vision
 * @param {{ maxTokens?: number, maxWidth?: number, retries?: number, system?: string }} [opts]
 */
export function decideWithVision(vision, opts = {}) {
  const retries = opts.retries ?? 1;
  return async function decide({ goal, screenshot, history = [], signal }) {
    const image = shrinkForModel(screenshot.png, opts.maxWidth ?? 1600);
    let lastText = '';
    for (let attempt = 0; attempt <= retries; attempt++) {
      const prompt = buildPrompt({ goal, history, width: screenshot.width, height: screenshot.height, platform: opts.platform }) +
        (attempt ? `\n\nYour last answer was not a valid action: ${lastText.slice(0, 200)}\nAnswer again with one JSON object that follows the schema.` : '');
      const r = await vision.ask({ images: [image], prompt, system: opts.system || SYSTEM_PROMPT, schema: ACTION_SCHEMA, maxTokens: opts.maxTokens ?? 300, signal });
      const action = parseAction(r?.json ?? r?.text);
      if (action) return action;
      lastText = String(r?.text || JSON.stringify(r?.json ?? ''));
    }
    throw Object.assign(new Error('the vision model did not answer with a usable action'), { code: 'bad_answer' });
  };
}

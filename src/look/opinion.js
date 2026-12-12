// "Olha essa tela": a real opinion about what is on the screen, by kind (a design, an error, an essay or a
// spreadsheet, a form, a deal that may be a scam, a game position, a chart), with the places it talks about
// as boxes the live overlay draws arrows and highlights on. The vision model reads the picture with the OCR
// text beside it; without a vision model, the chat model answers from the OCR text alone (no boxes then).
import { LANGUAGE } from '../vision/prompts.js';

export const KINDS = Object.freeze(['design', 'error', 'essay', 'sheet', 'form', 'scam', 'game', 'chart', 'other']);

/** How to judge each kind: what a good opinion covers. */
export const KIND_TEXT = Object.freeze({
  design: 'It is a design (a site, an app screen or a slide). Critique it like a senior designer: visual hierarchy (what the eye sees first and whether that is right), contrast and legibility (text or buttons that are too faint, with a likely contrast problem), spacing and alignment, consistency, and the call to action. Say the 2 or 3 changes that would help most, concretely.',
  error: 'It shows an error or a warning. Say in plain words what it means, the most likely cause, and the fix as numbered steps naming the exact buttons or menus on the screen.',
  essay: 'It shows a piece of writing (an essay, a report, an email). Give honest feedback: the main point and whether it is clear, structure, the strongest and the weakest parts, and 2 or 3 concrete fixes with the exact sentence to change.',
  sheet: 'It shows a spreadsheet or a table. Say what the numbers show, any formula or value that looks wrong (totals that do not add up, a cell out of pattern), and what to check or change.',
  form: 'It shows a form or a choice. Say which option you would pick and why, and anything risky in it (fine print, a pre-checked box, a field that asks for more than it needs).',
  scam: 'It may be a deal, a listing, a message or a payment request. Judge whether it looks like a scam: name the warning signs you can see (pressure, price far below market, payment outside the platform, odd links or sender, spelling) and the safe next step. Give a clear verdict: looks safe, be careful, or likely a scam.',
  game: 'It shows a game position (chess, checkers, cards or another game). Read the position, say who is better and why, and suggest the best next move or plan with the reason.',
  chart: 'It shows a chart or a dashboard. Say what it means in two or three sentences: the trend, the biggest change, anything surprising, and one caution about reading it.',
  other: 'Give your honest opinion of what is on the screen and what the person should do next.'
});

/** A first guess of the kind from the OCR text and the window, so the model gets the right brief. */
export function guessKind(text, win = {}) {
  const t = `${win?.app || ''} ${win?.title || ''}\n${text || ''}`.toLowerCase();
  if (/\b(?:error|erro|exception|failed|falhou|traceback|fatal|denied|negado|not found|nao encontrad|warning|aviso|crash|stack trace|errno|undefined is not)\b/.test(t)) return 'error';
  if (/\b(?:pix|boleto|transfer\w*|wire|gift card|cart[aã]o presente|western union|crypto|bitcoin|urgente|urgent|prize|pr[eê]mio|you won|voce ganhou|limited time|tempo limitado|seller|vendedor|listing|anuncio|frete gr[aá]tis|whatsapp)\b/.test(t)) return 'scam';
  if (/\b(?:excel|sheets|calc|planilha|spreadsheet|=sum|=soma|total geral)\b/.test(t)) return 'sheet';
  if (/\b(?:chess|xadrez|lichess|chess\.com|checkmate|xeque|poker|truco|damas)\b/.test(t)) return 'game';
  if (/\b(?:chart|gr[aá]fico|dashboard|axis|eixo|trend|tend[eê]ncia|analytics|kpi)\b/.test(t)) return 'chart';
  if (/\b(?:word|docs|reda[cç][aã]o|essay|ensaio|introdu[cç][aã]o|conclus[aã]o|par[aá]grafo|paragraph)\b/.test(t)) return 'essay';
  if (/\b(?:submit|enviar|checkbox|aceito|i agree|concordo|select|selecione|option|op[cç][aã]o|formul[aá]rio|form|plano|plan)\b/.test(t)) return 'form';
  if (/\b(?:figma|canva|powerpoint|keynote|slides|landing|homepage|button|bot[aã]o|header|menu|login|sign up|cadastr)\b/.test(t)) return 'design';
  return 'other';
}

export const OPINION_SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: [...KINDS] },
    title: { type: 'string' },
    opinion: { type: 'string' },
    verdict: { type: 'string' },
    points: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' },
          label: { type: 'string' },
          tone: { type: 'string', enum: ['problem', 'good', 'pick', 'info'] }
        },
        required: ['x', 'y', 'label']
      }
    }
  },
  required: ['kind', 'opinion', 'points']
};

/**
 * The system and user text of one look.
 * @param {{ kind?: string, question?: string, lang?: string, ocr?: string, window?: { app?: string, title?: string } | null, vision?: boolean }} o
 */
export function buildLookPrompt(o) {
  const lang = LANGUAGE[o.lang] || 'the language of the question';
  const kind = KINDS.includes(o.kind) ? o.kind : 'other';
  const system = [
    'You look at a picture of the person\'s screen and give a real, honest opinion, like a friend who is an expert. No flattery, no filler, no moralizing.',
    'Only talk about what you can really see. Never invent buttons, numbers or messages.',
    `Answer in ${lang}, in plain words, short paragraphs or a short list, at most about 180 words.`,
    o.vision === false
      ? 'You only have the text of the screen (read by OCR), not the picture: say so briefly if a visual detail matters. Leave points empty.'
      : 'For each thing you talk about that has a place on the screen, add a point: the center x and y of it and its width w and height h, all from 0 to 1000 relative to the picture (0,0 is the top left), a label of 2 to 5 words, and a tone (problem, good, pick or info). At most 5 points.',
    'Reply with JSON: kind (design, error, essay, sheet, form, scam, game, chart or other), title (a few words), opinion (the answer text), verdict (one short line, or empty), points.'
  ].join(' ');
  const where = o.window?.app || o.window?.title ? `The window in front: ${[o.window.app, o.window.title].filter(Boolean).join(': ')}.\n` : '';
  const ocr = o.ocr ? `Text on the screen (read by OCR, may have small errors; hidden parts were removed for privacy):\n${String(o.ocr).slice(0, 3500)}\n` : '';
  const ask = o.question && o.question.trim() ? `The person asks: ${o.question.trim().slice(0, 1000)}\n` : 'The person asks for your opinion of this screen.\n';
  const user = `${ask}${where}Likely kind: ${kind}. ${KIND_TEXT[kind]} If it is clearly another kind, use that kind's brief instead:\n${KINDS.filter((k) => k !== kind && k !== 'other').map((k) => `- ${k}: ${KIND_TEXT[k]}`).join('\n')}\n${ocr}`;
  return { system, user };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** Cleans the points the model gave (0..1000), dropping broken ones. */
export function cleanPoints(points) {
  const out = [];
  for (const p of Array.isArray(points) ? points : []) {
    const x = Number(p?.x);
    const y = Number(p?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const w = clamp(Number(p.w) || 80, 10, 1000);
    const h = clamp(Number(p.h) || 60, 10, 1000);
    out.push({ x: clamp(x, 0, 1000), y: clamp(y, 0, 1000), w, h, label: String(p.label || '').slice(0, 60), tone: ['problem', 'good', 'pick', 'info'].includes(p.tone) ? p.tone : 'info' });
    if (out.length >= 5) break;
  }
  return out;
}

/**
 * Overlay commands (physical screen pixels) for the points: a box around each place, an arrow coming from the
 * side with more room, and its label.
 * @param {ReturnType<typeof cleanPoints>} points
 * @param {{ origin: { x: number, y: number }, width: number, height: number }} frame where the picture is on the screen
 */
export function pointsToOverlay(points, frame) {
  const cmds = [];
  const sx = frame.width / 1000;
  const sy = frame.height / 1000;
  for (const p of points) {
    const cx = frame.origin.x + p.x * sx;
    const cy = frame.origin.y + p.y * sy;
    const w = Math.max(16, p.w * sx);
    const h = Math.max(16, p.h * sy);
    const box = { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w: Math.round(w), h: Math.round(h) };
    cmds.push({ t: 'rect', ...box });
    // the arrow starts in the emptier half of the picture and ends at the box edge
    const fromLeft = p.x > 500;
    const fromTop = p.y > 500;
    const len = Math.min(220, Math.max(90, Math.min(frame.width, frame.height) * 0.12));
    const tx = fromLeft ? box.x - 4 : box.x + box.w + 4;
    const ty = fromTop ? box.y - 4 : box.y + box.h + 4;
    const from = [Math.round(tx + (fromLeft ? -len : len)), Math.round(ty + (fromTop ? -len * 0.6 : len * 0.6))];
    cmds.push({ t: 'arrow', from, to: [Math.round(tx), Math.round(ty)] });
    if (p.label) cmds.push({ t: 'label', x: from[0], y: from[1] + (fromTop ? -10 : 18), text: p.label });
  }
  return cmds;
}

/** Reads the model's JSON answer, or makes one from plain text. */
export function readOpinion(r, fallbackKind) {
  const j = r?.json && typeof r.json === 'object' ? r.json : null;
  if (j && typeof j.opinion === 'string') {
    return { kind: KINDS.includes(j.kind) ? j.kind : fallbackKind, title: String(j.title || '').slice(0, 80), opinion: j.opinion.trim(), verdict: String(j.verdict || '').slice(0, 160), points: cleanPoints(j.points) };
  }
  let text = String(r?.text || '').trim();
  try { const p = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '')); if (p && typeof p.opinion === 'string') return readOpinion({ json: p }, fallbackKind); } catch { /* plain text */ }
  text = text.replace(/^```\w*\s*|\s*```$/g, '');
  return { kind: fallbackKind, title: '', opinion: text, verdict: '', points: [] };
}

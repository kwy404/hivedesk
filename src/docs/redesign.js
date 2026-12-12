// "Redesign this slide": the same content of a deck slide laid out again in a designed arrangement. The
// content (title, points, pictures, a table or a chart) is read from the slide; a layout is chosen from a
// small set made for that content (cards, big statement, picture beside the points, numbers, two columns,
// quote); each press of the button gives the next design. When the local model is available it first makes
// the points short and clear (same language, same meaning); without it the slide's own words are used.
// Import free apart from the model module (the editor also uses designFor in tests).
import { uid, DECK_W, DECK_H, runsText, markdownToRuns } from './model.js';

/** The design names, in the order the button goes through them. */
export const DESIGNS = ['cards', 'statement', 'picture', 'numbers', 'columns', 'quote'];

const textOf = (e) => (e.paras || []).map((p) => runsText(p.runs)).join('\n').trim();

/**
 * The content of a slide: title, points (one per paragraph of the other text boxes), pictures and any
 * table or chart (kept as they are).
 */
export function contentOf(slide) {
  const els = slide.elements || [];
  const titleEl = els.find((e) => e.role === 'title' && textOf(e)) || els.find((e) => e.type === 'text' && textOf(e));
  const points = [];
  for (const e of els) {
    if (e === titleEl || !(e.type === 'text' || (e.type === 'shape' && e.paras))) continue;
    for (const p of e.paras || []) { const s = runsText(p.runs).trim(); if (s) points.push(s); }
  }
  return {
    title: titleEl ? textOf(titleEl).replace(/\s*\n\s*/g, ' ') : '',
    points,
    images: els.filter((e) => e.type === 'image'),
    keep: els.filter((e) => e.type === 'table' || e.type === 'chart')
  };
}

/** The designs that fit this content (pictures enable "picture", numbers in the points enable "numbers"). */
export function designsFor(c) {
  const out = [];
  const n = c.points.length;
  if (n >= 2 && n <= 6 && !c.keep.length) out.push('cards');
  if (n <= 1 && !c.keep.length) out.push('statement');
  if (c.images.length) out.push('picture');
  if (n >= 2 && n <= 4 && c.points.filter((p) => /\d/.test(p)).length >= Math.ceil(n / 2)) out.push('numbers');
  if (n >= 4 || (n >= 2 && c.keep.length)) out.push('columns');
  if (n === 1 && c.points[0].length > 40) out.push('quote');
  if (!out.length) out.push('columns');
  return DESIGNS.filter((d) => out.includes(d));
}

/** A paragraph; o.color goes on every run (paragraphs have no color of their own). */
const para = (text, size, o = {}) => {
  const { color, ...rest } = o;
  const runs = (typeof text === 'string' ? markdownToRuns(text) : text).map((r) => (color && !r.color ? { ...r, color } : r));
  return { runs, size, ...rest };
};
/** Near white on a dark fill, the theme's text color on a light one. */
const inkOn = (hex, dark) => {
  const n = parseInt(String(hex).slice(1), 16);
  const l = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return l < 0.55 ? '#ffffff' : dark;
};
const textEl = (o) => ({ id: uid(), type: 'text', valign: 'top', ...o });
const shapeEl = (o) => ({ id: uid(), type: 'shape', shape: 'rect', ...o });

/** "43% fewer errors" -> { big: '43%', rest: 'fewer errors' }; null when the point has no number. */
function splitNumber(p) {
  const m = /^(.*?)((?:R\$|US\$|\$|EUR|€)?\s?\d[\d.,]*\s?(?:%|x|k|mil|mi|bi|M|K)?)(.*)$/i.exec(p);
  if (!m) return null;
  const rest = `${m[1]} ${m[3]}`.replace(/\s+/g, ' ').replace(/^[\s:,.-]+|[\s:,]+$/g, '').trim();
  return { big: m[2].trim(), rest: rest || p };
}

/**
 * The slide laid out in a design. Returns a new slide object (same id, notes, transition and background).
 * @param {object} slide
 * @param {{ colors: object }} theme
 * @param {string} design one of DESIGNS
 * @param {{ title?: string, points?: string[] }} [words] shorter words from the model, when there are any
 * @param {{ w?: number, h?: number }} [size]
 */
export function designFor(slide, theme, design, words = {}, size = {}) {
  const W = size.w || DECK_W;
  const H = size.h || DECK_H;
  const c = contentOf(slide);
  const title = (words.title || c.title || '').trim();
  const points = words.points?.length ? words.points : c.points;
  const col = theme.colors;
  const M = Math.round(W * 0.0625);
  const els = [];
  const addTitle = (o = {}) => { if (title) els.push(textEl({ role: 'title', x: M, y: o.y ?? 36, w: o.w ?? W - 2 * M, h: o.h ?? 80, valign: o.valign || 'middle', paras: [para(title, o.size || 32, o.align ? { align: o.align } : {})] })); };
  const accentBar = (x, y, w = 56, hh = 4) => els.push(shapeEl({ x, y, w, h: hh, fill: col.accent }));
  const body = (x, y, w, hh, list, sizePt = 20) => els.push(textEl({ role: 'body', x, y, w, h: hh, paras: list.map((p) => para(p, sizePt, list.length > 1 ? { bullet: true } : {})) }));

  if (design === 'cards') {
    addTitle();
    accentBar(M, 120);
    const n = points.length;
    const perRow = n <= 3 ? n : n === 4 ? 2 : 3;
    const rows = Math.ceil(n / perRow);
    const gap = 20;
    const top = 146;
    const cw = Math.floor((W - 2 * M - gap * (perRow - 1)) / perRow);
    const ch = Math.floor((H - top - 40 - gap * (rows - 1)) / rows);
    points.forEach((p, i) => {
      const x = M + (i % perRow) * (cw + gap);
      const y = top + Math.floor(i / perRow) * (ch + gap);
      els.push(shapeEl({ x, y, w: cw, h: ch, fill: col.surface, line: { color: col.line, width: 1 } }));
      els.push(shapeEl({ x, y, w: 4, h: ch, fill: col.accent }));
      els.push(textEl({ x: x + 20, y: y + 16, w: cw - 36, h: ch - 32, valign: 'middle', paras: [para(p, n > 4 ? 16 : 18, { color: col.text })] }));
    });
  } else if (design === 'statement') {
    els.push(shapeEl({ x: 0, y: 0, w: W, h: H, fill: col.primary }));
    const ink = inkOn(col.primary, col.text);
    els.push(textEl({ role: 'title', x: M, y: Math.round(H * 0.28), w: W - 2 * M, h: Math.round(H * 0.3), valign: 'bottom', paras: [para(title || points[0] || '', 40, { align: 'left', color: ink })] }));
    els.push(shapeEl({ x: M, y: Math.round(H * 0.6), w: 72, h: 4, fill: col.accent }));
    const sub = title ? points[0] : '';
    if (sub) els.push(textEl({ x: M, y: Math.round(H * 0.64), w: W - 2 * M, h: 90, paras: [para(sub, 20, { color: ink })] }));
  } else if (design === 'picture') {
    const img = c.images[0];
    const half = Math.round(W * 0.46);
    els.push({ ...img, id: uid(), x: W - half, y: 0, w: half, h: H });
    addTitle({ w: W - half - 2 * M, y: 48, h: 100, valign: 'bottom', size: 30 });
    accentBar(M, 160);
    body(M, 184, W - half - 2 * M, H - 224, points, points.length > 4 ? 16 : 18);
    for (const extra of c.images.slice(1, 3)) els.push({ ...extra, id: uid(), x: M, y: H - 130, w: 160, h: 100 });
  } else if (design === 'numbers') {
    addTitle();
    accentBar(M, 120);
    const n = points.length;
    const gap = 24;
    const cw = Math.floor((W - 2 * M - gap * (n - 1)) / n);
    points.forEach((p, i) => {
      const x = M + i * (cw + gap);
      const s = splitNumber(p) || { big: String(i + 1).padStart(2, '0'), rest: p };
      els.push(textEl({ x, y: 170, w: cw, h: 110, valign: 'bottom', paras: [para([{ text: s.big, b: true, color: col.primary }], 54)] }));
      els.push(shapeEl({ x, y: 292, w: cw, h: 1, fill: col.line }));
      els.push(textEl({ x, y: 306, w: cw, h: H - 346, paras: [para(s.rest, 18, { color: col.muted })] }));
    });
  } else if (design === 'quote') {
    els.push(shapeEl({ x: 0, y: 0, w: 12, h: H, fill: col.accent }));
    els.push(textEl({ x: M + 20, y: Math.round(H * 0.18), w: W - 2 * M - 40, h: Math.round(H * 0.5), valign: 'middle', paras: [para([{ text: `"${points[0] || title}"`, i: true }], 30)] }));
    if (title && points[0]) els.push(textEl({ role: 'title', x: M + 20, y: Math.round(H * 0.72), w: W - 2 * M - 40, h: 50, paras: [para(title, 18, { color: col.muted })] }));
  } else {
    // columns: points split in two columns, or points beside the kept table or chart
    addTitle();
    accentBar(M, 120);
    const top = 146;
    const colW = Math.floor((W - 2 * M - 40) / 2);
    if (c.keep.length) {
      body(M, top, colW, H - top - 40, points, 18);
      const k = c.keep[0];
      const kw = colW;
      const kh = Math.min(H - top - 40, Math.round(kw * (k.h / Math.max(1, k.w))) || H - top - 40);
      els.push({ ...k, id: uid(), x: M + colW + 40, y: top, w: kw, h: kh });
    } else {
      const half = Math.ceil(points.length / 2);
      body(M, top, colW, H - top - 40, points.slice(0, half), 18);
      body(M + colW + 40, top, colW, H - top - 40, points.slice(half), 18);
    }
  }
  // Tables and charts the design did not place go under it, so nothing is lost.
  const placed = new Set(els.filter((e) => e.type === 'table' || e.type === 'chart').map((e) => e.type));
  for (const k of c.keep) if (!placed.has(k.type)) { els.push({ ...k, id: uid(), x: M, y: Math.max(146, H - k.h - 30), w: Math.min(k.w, W - 2 * M), h: k.h }); placed.add(k.type); }
  return { ...slide, layout: 'blank', design, elements: els };
}

/** The model prompt that shortens the words of a slide (same language, no new facts). */
export function wordsPrompt(c) {
  return [
    { role: 'system', content: 'You tighten the words of one presentation slide. Keep the language of the slide and its meaning; never add facts. Title: at most 8 words. Points: at most 12 words each, no ending period, keep any numbers. Answer only with JSON {"title": string, "points": string[]}.' },
    { role: 'user', content: JSON.stringify({ title: c.title, points: c.points }) }
  ];
}

/** The model's answer as { title, points } when it kept the same number of points, else null. */
export function parseWords(text, c) {
  try {
    const m = /\{[\s\S]*\}/.exec(String(text || ''));
    const j = JSON.parse(m ? m[0] : '');
    const points = Array.isArray(j.points) ? j.points.map((p) => String(p).trim()).filter(Boolean) : [];
    if (points.length !== c.points.length) return null;
    return { title: String(j.title || c.title).trim().slice(0, 120), points: points.map((p) => p.slice(0, 160)) };
  } catch { return null; }
}

/** The design after the current one for this content (the first when the slide has none yet). */
export function nextDesign(slide, c = contentOf(slide)) {
  const list = designsFor(c);
  const i = list.indexOf(slide.design);
  return list[(i + 1) % list.length];
}

/**
 * Redesigns a slide: the next fitting design, with shorter words from the model when `turn` is given and
 * answers in time. Never throws because of the model; without it the slide's own words are used.
 * @param {object} slide
 * @param {object} theme
 * @param {{ turn?: Function, design?: string, size?: object, check?: (text: string) => { blocked: boolean }, timeoutMs?: number }} [o]
 */
export async function redesign(slide, theme, o = {}) {
  const c = contentOf(slide);
  const design = o.design && designsFor(c).includes(o.design) ? o.design : nextDesign(slide, c);
  let words = {};
  let rewritten = false;
  const text = [c.title, ...c.points].join('\n');
  if (o.turn && c.points.length && !(o.check && o.check(text).blocked)) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), o.timeoutMs ?? 45000);
    try {
      const r = await o.turn({ messages: wordsPrompt(c), options: { maxTokens: 400, temperature: 0.3 }, signal: ac.signal });
      const w = parseWords(r?.text, c);
      if (w) { words = w; rewritten = true; }
    } catch { /* the slide's own words */ } finally { clearTimeout(timer); }
  }
  return { slide: designFor(slide, theme, design, words, o.size), design, designs: designsFor(c), rewritten };
}

export { DECK_W, DECK_H };

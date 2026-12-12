// Notebook photo to digital notes: a photo of handwritten notes becomes organized notes with headings, math as
// LaTeX and the drawings kept as pictures, plus a summary and flashcards.
//   1. The local vision model (src/vision, offline once downloaded) reads the page into blocks: heading, text,
//      list, math (with LaTeX) and diagram (with its box on the page). When it answers in plain text instead of
//      JSON, the lines are sorted into blocks by simple rules and plain math is turned into LaTeX here.
//   2. Each diagram box is cut out of the photo as its own PNG (when the photo is a PNG; the window sends PNG).
//   3. The local chat model writes the summary and the flashcards from the text that was read, never from
//      outside it; the flashcards can go to the study deck (study.cards.add).
// The quality of the reading depends on the vision model chosen: the smallest one reads neat print, messy
// handwriting needs a bigger one. The window says so.
// Item: <home>/absurd/notebooks/<nb_id>/ (item.json, page.png|jpg, diagram-<n>.png, notes.md).
import fs from 'node:fs';
import { AbsurdError, str, langName, langOf, parseJson } from './common.js';
import { decodePng, encodePng, cropImage } from '../control/png.js';

const BLOCK_SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string' }, blocks: { type: 'array', items: { type: 'object', properties: {
    kind: { type: 'string', enum: ['heading', 'text', 'list', 'math', 'diagram'] }, text: { type: 'string' }, latex: { type: 'string' },
    box: { type: 'array', items: { type: 'number' } } }, required: ['kind'] } } },
  required: ['blocks']
};
const STUDY_SCHEMA = { type: 'object', properties: { summary: { type: 'string' }, cards: { type: 'array', items: { type: 'object', properties: { front: { type: 'string' }, back: { type: 'string' } }, required: ['front', 'back'] } } }, required: ['summary', 'cards'] };

const GREEK = { alpha: '\\alpha', beta: '\\beta', gamma: '\\gamma', delta: '\\delta', theta: '\\theta', lambda: '\\lambda', pi: '\\pi', sigma: '\\sigma', omega: '\\omega', mu: '\\mu' };

/** Plain math as written in a notebook to LaTeX: powers, roots, simple fractions, comparisons, Greek letters. */
export function toLatex(s) {
  let t = String(s || '').trim();
  t = t.replace(/sqrt\s*\(([^()]+)\)/gi, '\\sqrt{$1}').replace(/√\s*\(?([\w.]+)\)?/g, '\\sqrt{$1}');
  t = t.replace(/\(([^()]+)\)\s*\/\s*\(([^()]+)\)/g, '\\frac{$1}{$2}').replace(/\b([\w.]+)\s*\/\s*([\w.]+)\b/g, '\\frac{$1}{$2}');
  t = t.replace(/\^\s*\(([^()]+)\)/g, '^{$1}').replace(/\^\s*(-?[\w.]+)/g, '^{$1}').replace(/[²]/g, '^{2}').replace(/[³]/g, '^{3}');
  t = t.replace(/<=|≤/g, '\\le ').replace(/>=|≥/g, '\\ge ').replace(/!=|≠/g, '\\ne ').replace(/\*|×/g, '\\cdot ').replace(/->|→/g, '\\to ');
  t = t.replace(/\b(alpha|beta|gamma|delta|theta|lambda|pi|sigma|omega|mu)\b/gi, (m) => GREEK[m.toLowerCase()]);
  t = t.replace(/π/g, '\\pi ').replace(/Δ/g, '\\Delta ').replace(/α/g, '\\alpha ').replace(/β/g, '\\beta ');
  return t.replace(/\s+/g, ' ').trim();
}

const MATHY = /(=|\^|sqrt|√|²|³|\\frac|\d\s*[+\-*/x×]\s*\d|[a-z]\s*\(\s*x\s*\))/i;

/** Plain text of a page into blocks by simple rules (used when the vision model gives no JSON). */
export function linesToBlocks(text) {
  const blocks = [];
  for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const md = /^#{1,3}\s+(.+)/.exec(line);
    if (md) { blocks.push({ kind: 'heading', text: md[1] }); continue; }
    if (/^([-*•]|\d+[.)])\s+/.test(line)) { blocks.push({ kind: 'list', text: line.replace(/^([-*•]|\d+[.)])\s+/, '') }); continue; }
    if (/^\[(diagram|drawing|figure|desenho|figura)/i.test(line)) { blocks.push({ kind: 'diagram', text: line.replace(/^\[|\]$/g, '') }); continue; }
    if (MATHY.test(line) && line.split(/\s+/).length <= 12 && /[=<>]/.test(line)) { blocks.push({ kind: 'math', text: line, latex: toLatex(line) }); continue; }
    if ((line.length <= 40 && /:$/.test(line)) || (line.length <= 40 && line === line.toUpperCase() && /\p{L}/u.test(line))) { blocks.push({ kind: 'heading', text: line.replace(/:$/, '') }); continue; }
    blocks.push({ kind: 'text', text: line });
  }
  return blocks;
}

/** Cleans the blocks a model returned. */
export function cleanBlocks(list) {
  const out = [];
  for (const b of Array.isArray(list) ? list : []) {
    const kind = ['heading', 'text', 'list', 'math', 'diagram'].includes(b?.kind) ? b.kind : 'text';
    const text = str(b?.text, 2000).trim();
    const latex = str(b?.latex, 600).trim();
    const box = Array.isArray(b?.box) && b.box.length === 4 && b.box.every((v) => Number.isFinite(Number(v))) ? b.box.map((v) => Math.max(0, Math.min(1000, Number(v)))) : null;
    if (!text && !latex && kind !== 'diagram') continue;
    out.push({ kind, text, ...(kind === 'math' ? { latex: latex || toLatex(text) } : {}), ...(box ? { box } : {}) });
  }
  return out;
}

/** The organized notes as Markdown: headings, lists, $$ math $$, diagram pictures. */
export function notesMarkdown(title, blocks, diagrams = []) {
  const out = [`# ${title}`, ''];
  let d = 0;
  for (const b of blocks) {
    if (b.kind === 'heading') out.push(`## ${b.text}`, '');
    else if (b.kind === 'list') out.push(`- ${b.text}`);
    else if (b.kind === 'math') out.push('', `$$${b.latex}$$`, '');
    else if (b.kind === 'diagram') { const f = diagrams[d++]; out.push('', f ? `![${b.text || 'Diagram'}](${f})` : `*${b.text || 'Diagram'} (kept on the page photo)*`, ''); } else out.push(b.text, '');
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function imageBytes(image) {
  const s = String(image || '');
  const m = /^data:image\/(png|jpe?g|webp);base64,(.+)$/i.exec(s);
  if (m) return { buf: Buffer.from(m[2], 'base64'), ext: m[1].toLowerCase() === 'png' ? 'png' : m[1].toLowerCase() === 'webp' ? 'webp' : 'jpg' };
  if (/^[A-Za-z0-9+/=\s]+$/.test(s) && s.length > 100) { const buf = Buffer.from(s, 'base64'); return { buf, ext: buf[0] === 0x89 ? 'png' : 'jpg' }; }
  return null;
}

/**
 * @param {{ store: any, vision?: any, ask?: Function|null, check?: Function, live?: Function }} o
 */
export function createNotebooks(o) {
  const live = o.live || (() => {});

  async function make({ image, name, lang } = {}) {
    const pic = imageBytes(image);
    if (!pic || pic.buf.length < 100) throw new AbsurdError('bad_request', 'add a photo of the page');
    if (pic.buf.length > 15 * 1024 * 1024) throw new AbsurdError('too_large', 'the photo is too large');
    const st = o.vision?.status?.();
    if (!o.vision?.ask || !st?.ready) throw new AbsurdError('needs_install', 'the model that reads pictures is not installed', { what: 'vision', size: st?.download?.size || st?.model?.size || null });
    const l = langOf(lang);
    const item = o.store.create({ name: str(name, 200) || 'Notes', lang: l, state: 'reading' });
    fs.writeFileSync(o.store.file(item.id, `page.${pic.ext}`), pic.buf);
    const progress = (phase) => live('notebook.progress', { id: item.id, phase });
    try {
      // 1. read the page
      progress('read');
      const r = await o.vision.ask({
        images: [pic.buf], schema: BLOCK_SCHEMA, maxTokens: 1500,
        prompt: 'Read this handwritten notebook page exactly as written, top to bottom. Answer only JSON: {"title":"...","blocks":[{"kind":"heading|text|list|math|diagram","text":"...","latex":"...","box":[x0,y0,x1,y1]}]}. Use kind math with LaTeX for formulas, kind diagram with its box (0 to 1000 on the image) for drawings, charts and figures. Do not add anything that is not on the page.'
      });
      const j = r.json || parseJson(r.text);
      let blocks = cleanBlocks(j?.blocks);
      let readBy = 'blocks';
      if (!blocks.length) { blocks = linesToBlocks(r.text); readBy = 'lines'; }
      if (!blocks.length) throw new AbsurdError('unavailable', 'no writing was found on this photo');
      const c = o.check?.(blocks.map((b) => b.text).join('\n'));
      if (c?.blocked) { o.store.remove(item.id); return { refused: true, rule: c.rule, key: c.key }; }
      // 2. the drawings as their own pictures
      progress('diagrams');
      const diagrams = [];
      let img = null;
      if (pic.ext === 'png') { try { img = decodePng(pic.buf); } catch { img = null; } }
      blocks.filter((b) => b.kind === 'diagram').forEach((b, i) => {
        if (!img || !b.box) { diagrams.push(null); return; }
        const [x0, y0, x1, y1] = b.box;
        const box = { x: (Math.min(x0, x1) / 1000) * img.width, y: (Math.min(y0, y1) / 1000) * img.height, w: (Math.abs(x1 - x0) / 1000) * img.width, h: (Math.abs(y1 - y0) / 1000) * img.height };
        if (box.w < 8 || box.h < 8) { diagrams.push(null); return; }
        const f = `diagram-${i + 1}.png`;
        fs.writeFileSync(o.store.file(item.id, f), encodePng(cropImage(img, box)));
        diagrams.push(f);
      });
      const title = str(j?.title, 120).trim() || blocks.find((b) => b.kind === 'heading')?.text || item.name;
      const markdown = notesMarkdown(title, blocks, diagrams);
      // 3. summary and flashcards from the text that was read
      progress('study');
      let summary = '', cards = [], studyBy = 'none';
      const plain = blocks.map((b) => (b.kind === 'math' ? b.latex : b.text)).filter(Boolean).join('\n');
      if (o.ask && plain.length > 20) {
        try {
          const s = await o.ask({
            system: `From these class notes only (do not add facts), write a summary of 2 to 4 sentences and 3 to 8 flashcards (question on the front, short answer on the back), in ${langName(l)}. Answer only JSON: {"summary":"...","cards":[{"front":"...","back":"..."}]}`,
            user: plain.slice(0, 6000), schema: STUDY_SCHEMA, maxTokens: 700, temperature: 0.3
          });
          summary = str(s.json?.summary, 1500).trim();
          cards = (Array.isArray(s.json?.cards) ? s.json.cards : []).map((x) => ({ front: str(x?.front, 300).trim(), back: str(x?.back, 600).trim() })).filter((x) => x.front && x.back).slice(0, 12);
          studyBy = 'model';
        } catch { /* the notes stay without a summary */ }
      }
      if (!summary) summary = blocks.filter((b) => b.kind === 'text').map((b) => b.text).join(' ').slice(0, 400);
      if (!cards.length) cards = blocks.filter((b) => b.kind === 'math').map((b) => ({ front: b.text, back: `$${b.latex}$` })).slice(0, 8);
      const full = `${markdown}\n## Summary\n\n${summary}\n${cards.length ? `\n## Flashcards\n\n${cards.map((x) => `- **${x.front}**: ${x.back}`).join('\n')}\n` : ''}`;
      fs.writeFileSync(o.store.file(item.id, 'notes.md'), full);
      Object.assign(item, { state: 'done', title, blocks, diagrams: diagrams.filter(Boolean), summary, cards, readBy, studyBy, model: st?.model?.id || null, ext: pic.ext, ended: Date.now() });
      o.store.save(item);
      live('notebook.done', { id: item.id });
      return { id: item.id, notebook: item, markdown: full };
    } catch (err) {
      item.state = 'failed'; item.error = String(err.message || err).slice(0, 300); o.store.save(item);
      throw err;
    }
  }

  return { make };
}

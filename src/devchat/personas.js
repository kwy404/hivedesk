// Virtual test users: three people with different needs go through the site page by page (every link, every
// form, every picture) on a phone and on a computer, and write down what stops them: broken links, a page that
// does not fit a phone, pictures without a description, form fields without a label, buttons without words, text
// too small or too faint, pages too heavy for a slow connection. Each visit is kept as a replay (the steps and
// what happened). What can be fixed safely is fixed (with a backup in .hivedesk/personas): the phone viewport,
// the page language, picture descriptions, field labels. Reads the files; no browser is needed.
import fs from 'node:fs';
import path from 'node:path';
import { previewRoot } from '../tools/preview.js';
import { parseHtml, textOf, setAttr } from './html.js';

export const PERSONAS = [
  { id: 'ana', name: 'Ana', device: 'phone', width: 390, needs: ['phone', 'contact'], speed: 'normal' },
  { id: 'carlos', name: 'Carlos', device: 'desktop', width: 1280, needs: ['keyboard', 'links', 'forms'], speed: 'fast' },
  { id: 'lucia', name: 'Lucia', device: 'phone', width: 360, needs: ['vision', 'slow'], speed: 'slow' }
];

const tagsOf = (src, name) => { const out = []; const walk = (n) => { for (const c of n.children) { if (c.tag === name) out.push(c); walk(c); } }; walk(parseHtml(src)); return out; };
const attr = (src, node, name) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(src.slice(node.start, node.openEnd));
  return m ? (m[2] ?? m[3] ?? m[4] ?? '') : null;
};

/** WCAG contrast ratio of two #rgb or #rrggbb colors. */
export function contrast(a, b) {
  const lum = (hex) => {
    let h = String(hex).replace('#', '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const [r, g, bl] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Problems in CSS text: tiny fonts, faint text on its own background, fixed widths wider than a phone. */
export function cssProblems(css) {
  const out = [];
  for (const m of String(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim().slice(0, 60);
    const body = m[2];
    const fs_ = /(?:^|;)\s*font-size\s*:\s*(\d+(?:\.\d+)?)px/i.exec(body);
    if (fs_ && Number(fs_[1]) < 12) out.push({ kind: 'small_text', where: sel, value: `${fs_[1]}px` });
    const col = /(?:^|;)\s*color\s*:\s*(#[0-9a-f]{3,6})\b/i.exec(body);
    const bg = /(?:^|;)\s*background(?:-color)?\s*:\s*(#[0-9a-f]{3,6})\b/i.exec(body);
    if (col && bg && contrast(col[1], bg[1]) < 4.5) out.push({ kind: 'low_contrast', where: sel, value: `${contrast(col[1], bg[1]).toFixed(1)}:1` });
    const w = /(?:^|;)\s*(?:min-)?width\s*:\s*(\d+)px/i.exec(body);
    if (w && Number(w[1]) > 400 && !/max-width/i.test(body)) out.push({ kind: 'too_wide', where: sel, value: `${w[1]}px` });
  }
  return out;
}

/**
 * Visits the site as each persona.
 * @param {string} root the project folder
 * @param {{ fix?: boolean, personas?: string[], now?: () => number }} [o]
 * @returns {{ pages: string[], personas: Array<{ id, name, device, width, steps: any[], findings: any[] }>, fixed: any[], replay: string, total: number }}
 */
export function runPersonas(root, o = {}) {
  const pr = previewRoot(root);
  const base = pr.dir;
  if (!fs.existsSync(path.join(base, 'index.html'))) throw Object.assign(new Error('there is no page to visit yet'), { code: 'no_page' });
  const read = (rel) => { try { return fs.readFileSync(path.join(base, rel), 'utf8'); } catch { return null; } };
  const size = (rel) => { try { return fs.statSync(path.join(base, rel)).size; } catch { return -1; } };
  const norm = (from, href) => {
    const h = String(href || '').split('#')[0].split('?')[0];
    if (!h || /^(https?:|mailto:|tel:|data:|javascript:|\/\/)/i.test(h)) return null;
    const p = path.posix.normalize(path.posix.join(path.posix.dirname(from), decodeURI(h))).replace(/^\/+/, '');
    return p.endsWith('/') || p === '' ? `${p}index.html` : p;
  };
  // crawl the pages from index.html
  const pages = [];
  const facts = new Map();
  const queue = ['index.html'];
  while (queue.length && pages.length < 40) {
    const p = queue.shift();
    if (pages.includes(p)) continue;
    const src = read(p);
    if (src === null) continue;
    pages.push(p);
    const links = tagsOf(src, 'a').map((n) => ({ href: attr(src, n, 'href'), text: textOf(src, n), aria: attr(src, n, 'aria-label'), node: n }));
    const imgs = tagsOf(src, 'img').map((n) => ({ src: attr(src, n, 'src'), alt: attr(src, n, 'alt'), node: n }));
    const fields = [...tagsOf(src, 'input'), ...tagsOf(src, 'textarea'), ...tagsOf(src, 'select')].map((n) => ({ tag: n.tag, type: (attr(src, n, 'type') || '').toLowerCase(), id: attr(src, n, 'id'), name: attr(src, n, 'name'), placeholder: attr(src, n, 'placeholder'), aria: attr(src, n, 'aria-label'), node: n }));
    const labelled = new Set(tagsOf(src, 'label').map((n) => attr(src, n, 'for')).filter(Boolean));
    const wrapped = new Set();
    for (const l of tagsOf(src, 'label')) { const walk = (n) => { for (const c of n.children) { wrapped.add(c.start); walk(c); } }; walk(l); }
    const buttons = tagsOf(src, 'button').map((n) => ({ text: textOf(src, n), aria: attr(src, n, 'aria-label'), node: n }));
    const css = [...tagsOf(src, 'style').map((n) => src.slice(n.openEnd, n.closeStart)), ...tagsOf(src, 'link').filter((n) => /stylesheet/i.test(attr(src, n, 'rel') || '')).map((n) => read(norm(p, attr(src, n, 'href'))) || '')].join('\n');
    const assets = [...imgs.map((i) => i.src), ...tagsOf(src, 'script').map((n) => attr(src, n, 'src')), ...tagsOf(src, 'link').map((n) => attr(src, n, 'href'))].map((h) => norm(p, h)).filter(Boolean);
    const weight = Buffer.byteLength(src) + assets.reduce((s, a) => s + Math.max(0, size(a)), 0);
    facts.set(p, { src, links, imgs, fields, labelled, wrapped, buttons, css, assets, weight, viewport: /<meta[^>]+name=["']?viewport/i.test(src), lang: /<html[^>]*\slang=["']?[\w-]+/i.test(src), forms: tagsOf(src, 'form').length });
    for (const l of links) { const n = norm(p, l.href); if (n && /\.html?$/i.test(n) && !pages.includes(n)) queue.push(n); }
  }

  const people = PERSONAS.filter((x) => !o.personas || o.personas.includes(x.id));
  const result = [];
  for (const who of people) {
    const steps = [];
    const findings = [];
    const add = (f) => { if (!findings.some((x) => x.kind === f.kind && x.page === f.page && x.where === f.where)) findings.push(f); };
    for (const p of pages) {
      const f = facts.get(p);
      steps.push({ do: 'open', page: p, width: who.width });
      if (who.device === 'phone' && !f.viewport) add({ kind: 'no_viewport', page: p, fix: 'viewport' });
      if (who.speed === 'slow' && f.weight > 1_500_000) add({ kind: 'heavy_page', page: p, value: `${Math.round(f.weight / 1024)} KB` });
      for (const a of f.assets) if (size(a) < 0) add({ kind: 'missing_file', page: p, where: a });
      for (const l of f.links) {
        const n = norm(p, l.href);
        steps.push({ do: 'click', page: p, link: l.text || l.href });
        if (!l.text && !l.aria && !l.node.children.some((c) => c.tag === 'img')) add({ kind: 'link_no_words', page: p, where: l.href || '(no href)' });
        if (n && size(n) < 0) add({ kind: 'broken_link', page: p, where: l.href });
        if (!l.href && who.needs.includes('keyboard')) add({ kind: 'not_keyboard', page: p, where: l.text || 'a' });
      }
      for (const b of f.buttons) if (!b.text && !b.aria) add({ kind: 'button_no_words', page: p, where: 'button' });
      if (who.needs.includes('forms') || who.needs.includes('contact')) {
        for (const fl of f.fields) {
          if (['hidden', 'submit', 'button'].includes(fl.type)) continue;
          steps.push({ do: 'fill', page: p, field: fl.name || fl.id || fl.tag });
          if (!fl.aria && !(fl.id && f.labelled.has(fl.id)) && !f.wrapped.has(fl.node.start)) add({ kind: 'field_no_label', page: p, where: fl.name || fl.id || fl.tag, fix: 'label' });
        }
      }
      if (who.needs.includes('vision')) {
        if (!f.lang) add({ kind: 'no_language', page: p, fix: 'lang' });
        for (const i of f.imgs) if (i.alt === null) add({ kind: 'image_no_alt', page: p, where: i.src || 'img', fix: 'alt' });
        for (const c of cssProblems(f.css)) if (c.kind !== 'too_wide') add({ ...c, page: p });
      }
      if (who.device === 'phone') for (const c of cssProblems(f.css)) if (c.kind === 'too_wide') add({ ...c, page: p });
    }
    result.push({ id: who.id, name: who.name, device: who.device, width: who.width, steps, findings });
  }

  // safe fixes, with a backup of each file first
  const fixed = [];
  if (o.fix) {
    const stamp = new Date((o.now || Date.now)()).toISOString().replace(/[:.]/g, '-');
    const backup = path.join(root, '.hivedesk', 'personas', `backup-${stamp}`);
    const want = new Map();
    for (const r of result) for (const f of r.findings) if (f.fix) { const s = want.get(f.page) || new Set(); s.add(f.fix); want.set(f.page, s); }
    for (const [p, kinds] of want) {
      const f = facts.get(p);
      let src = f.src;
      const before = src;
      if (kinds.has('viewport') && !/<meta[^>]+name=["']?viewport/i.test(src)) src = /<head[^>]*>/i.test(src) ? src.replace(/<head[^>]*>/i, (m) => `${m}\n<meta name="viewport" content="width=device-width, initial-scale=1">`) : `<meta name="viewport" content="width=device-width, initial-scale=1">\n${src}`;
      if (kinds.has('lang') && !/<html[^>]*\slang=/i.test(src)) src = src.replace(/<html\b/i, '<html lang="en"');
      // attribute fixes from the end of the file backwards, so earlier offsets stay right
      const edits = [];
      const cur = parseHtml(src);
      const all = (name) => { const out = []; const walk = (n) => { for (const c of n.children) { if (c.tag === name) out.push(c); walk(c); } }; walk(cur); return out; };
      if (kinds.has('alt')) for (const n of all('img')) if (attr(src, n, 'alt') === null) { const s = attr(src, n, 'src') || ''; edits.push([n, 'alt', path.basename(s).replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' ').trim()]); }
      if (kinds.has('label')) {
        const labelled = new Set(all('label').map((n) => attr(src, n, 'for')).filter(Boolean));
        const wrapped = new Set();
        for (const l of all('label')) { const walk = (n) => { for (const c of n.children) { wrapped.add(c.start); walk(c); } }; walk(l); }
        for (const n of [...all('input'), ...all('textarea'), ...all('select')]) {
          const type = (attr(src, n, 'type') || '').toLowerCase();
          if (['hidden', 'submit', 'button'].includes(type) || attr(src, n, 'aria-label') || wrapped.has(n.start) || labelled.has(attr(src, n, 'id'))) continue;
          edits.push([n, 'aria-label', attr(src, n, 'placeholder') || attr(src, n, 'name') || n.tag]);
        }
      }
      edits.sort((a, b) => b[0].start - a[0].start);
      for (const [n, k, v] of edits) src = src.slice(0, n.start) + setAttr(src.slice(n.start, n.openEnd), k, v) + src.slice(n.openEnd);
      if (src !== before) {
        fs.mkdirSync(path.join(backup, path.dirname(p)), { recursive: true });
        fs.writeFileSync(path.join(backup, p), before);
        fs.writeFileSync(path.join(base, p), src);
        fixed.push({ page: path.relative(root, path.join(base, p)).split(path.sep).join('/'), kinds: [...kinds] });
      }
    }
  }
  const dir = path.join(root, '.hivedesk', 'personas');
  fs.mkdirSync(dir, { recursive: true });
  const replay = path.join(dir, `replay-${new Date((o.now || Date.now)()).toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(replay, `${JSON.stringify({ pages, personas: result, fixed }, null, 2)}\n`);
  return { pages, personas: result, fixed, replay, total: result.reduce((s, r) => s + r.findings.length, 0) };
}

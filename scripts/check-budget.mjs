// Performance budget of the home page in every language. Fails (exit 1) when it grows past the limits:
//   critical: the page HTML plus the stylesheets and scripts it loads, gzip compressed, at most 100 KB
//   total:    critical plus every local image, icon and font the page loads, at most 600 KB
// It also keeps the owner's rules for the landing: no gradients, no web fonts or scripts from other
// hosts, every <img> with width and height (no layout shift), demos that respect reduced motion.
//   node scripts/check-budget.mjs          check and print a table
//   node scripts/check-budget.mjs --json   the same numbers as JSON
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS = path.join(ROOT, 'docs');
const KB = 1024;
export const LIMITS = { critical: 100 * KB, total: 600 * KB };
const LANGS = ['', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-Hans', 'ru'];

const gz = (buf) => zlib.gzipSync(buf, { level: 9 }).length;
const read = (p) => fs.readFileSync(p);

function local(page, ref) {
  const clean = decodeURIComponent(ref.split('#')[0].split('?')[0]);
  if (!clean || /^(https?:|data:|mailto:|\/\/)/i.test(clean)) return null;
  const base = clean.startsWith('/') ? DOCS : path.dirname(page);
  return path.join(base, clean.replace(/^\/(hivedesk\/)?/, ''));
}

export function measure(lang) {
  const page = path.join(DOCS, lang, 'index.html');
  const html = read(page);
  const text = html.toString('utf8');
  const problems = [];
  const crit = [], rest = [];
  // what the browser fetches: stylesheets, scripts, icons, images and preloads (links to other pages are not fetched)
  for (const m of text.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    const rel = (tag.match(/\brel=["']([^"']+)/i) || [])[1] || '';
    const href = (tag.match(/\bhref=["']([^"']+)/i) || [])[1];
    if (!href || /canonical|alternate/i.test(rel)) continue;
    if (/^https?:/i.test(href) && /stylesheet|preload|font/i.test(rel)) problems.push(`${lang || 'en'}: loads ${href} from another host`);
    const f = local(page, href);
    if (f) (/stylesheet/i.test(rel) ? crit : rest).push(f);
  }
  for (const m of text.matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)) {
    if (/^https?:/i.test(m[1])) problems.push(`${lang || 'en'}: script from another host ${m[1]}`);
    const f = local(page, m[1]);
    if (f) crit.push(f);
  }
  for (const m of text.matchAll(/<img\b[^>]*>/gi)) {
    if (!/\bwidth=/.test(m[0]) || !/\bheight=/.test(m[0])) problems.push(`${lang || 'en'}: an <img> without width and height: ${m[0].slice(0, 80)}`);
    const src = (m[0].match(/\bsrc=["']([^"']+)/i) || [])[1];
    const f = src && local(page, src);
    if (f) rest.push(f);
  }
  // module scripts the page script imports
  for (const f of [...crit]) {
    if (!f.endsWith('.js') || !fs.existsSync(f)) continue;
    for (const m of read(f).toString('utf8').matchAll(/\bimport\s*(?:[^'"]*from\s*)?\(?\s*['"](\.[^'"]+)['"]/g)) crit.push(path.join(path.dirname(f), m[1].split('?')[0]));
  }
  for (const f of [...crit, ...rest]) if (!fs.existsSync(f)) problems.push(`${lang || 'en'}: missing ${path.relative(DOCS, f)}`);
  const files = (list) => [...new Set(list)].filter((f) => fs.existsSync(f));
  const critical = gz(html) + files(crit).reduce((n, f) => n + gz(read(f)), 0);
  const total = critical + files(rest).reduce((n, f) => n + (/\.(png|jpe?g|webp|avif|woff2?)$/i.test(f) ? read(f).length : gz(read(f))), 0);
  // the owner's look: flat colors only, except the assistant glow and the ribbon orb (the owner's Siri direction)
  const glow = (sel) => /\.(?:edge|orb|kicker)\b|\.edge-|\.orb-/.test(sel);
  for (const f of [page, ...files(crit)]) {
    const text = read(f).toString('utf8').replace(/([^{}]*)\{[^{}]*\}/g, (all, sel) => (glow(sel) ? '' : all));
    if (/\.(html|css)$/.test(f) && /(?:linear|radial|conic)-gradient\s*\(|<(?:linear|radial)Gradient\b/i.test(text)) {
      problems.push(`${path.relative(DOCS, f)}: uses a gradient (the landing uses flat colors only)`);
    }
  }
  return { lang: lang || 'en', html: html.length, critical, total, problems };
}

export function check() {
  const rows = LANGS.filter((l) => fs.existsSync(path.join(DOCS, l, 'index.html'))).map(measure);
  const problems = rows.flatMap((r) => r.problems);
  for (const r of rows) {
    if (r.critical > LIMITS.critical) problems.push(`${r.lang}: critical HTML+CSS+JS is ${(r.critical / KB).toFixed(1)} KB compressed, over ${LIMITS.critical / KB} KB`);
    if (r.total > LIMITS.total) problems.push(`${r.lang}: the page loads ${(r.total / KB).toFixed(1)} KB, over ${LIMITS.total / KB} KB`);
  }
  // reduced motion: the stylesheet must stop every animation and transition
  const css = fs.existsSync(path.join(DOCS, 'assets', 'home.css')) ? read(path.join(DOCS, 'assets', 'home.css')).toString('utf8') : '';
  if (css && !/@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*animation:\s*none/.test(css)) problems.push('home.css: no prefers-reduced-motion rule that stops the animations');
  return { rows, problems };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { rows, problems } = check();
  if (process.argv.includes('--json')) console.log(JSON.stringify({ limits: LIMITS, rows }, null, 1));
  else {
    for (const r of rows) console.log(`${r.lang.padEnd(8)} html ${(r.html / KB).toFixed(1).padStart(6)} KB   critical ${(r.critical / KB).toFixed(1).padStart(5)} KB gz   total ${(r.total / KB).toFixed(1).padStart(5)} KB`);
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    console.error(`\n${problems.length} budget problems`);
    process.exit(1);
  }
  console.log(`budget: ${rows.length} pages within ${LIMITS.critical / KB} KB critical and ${LIMITS.total / KB} KB total`);
}

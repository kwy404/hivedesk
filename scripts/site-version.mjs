// The site's version comes from one place: package.json. The pages carry it as plain text (download links,
// file names, the hero eyebrow, the version badge, meta titles and softwareVersion) so they work without
// script and in search results; this script moves every one of those to the package version, in
// docs/**/*.html and in the translation sources docs/_i18n/*.json. The changelog block (<div class="log">) and
// changelog units are left alone, since they name older versions on purpose.
// The version the site carries now is read from "softwareVersion" in docs/index.html.
// Usage: node scripts/site-version.mjs [--check]   (check-site.mjs runs the check)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = path.join(ROOT, 'docs');

export const packageVersion = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
export function siteVersion() {
  const m = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8').match(/"softwareVersion":\s*"([^"]+)"/);
  return m ? m[1] : null;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// the old version as a whole token: not part of a longer version such as 1.5.20 or 11.5.2
const token = (v) => new RegExp(`(?<![\\d.])${esc(v)}(?![\\d]|\\.\\d)`, 'g');

/** Replaces the version in an HTML page, outside the changelog block. */
export function bumpHtml(text, from, to) {
  const at = text.indexOf('<div class="log">');
  const end = at < 0 ? -1 : text.indexOf('</section>', at);
  if (at < 0 || end < 0) return text.replace(token(from), to);
  return text.slice(0, at).replace(token(from), to) + text.slice(at, end) + text.slice(end).replace(token(from), to);
}

const isLogUnit = (s) => /^\s*\d+\.\d+\.\d+\s*<x\d+>/.test(s) || /^\s*\d+\.\d+\.\d+\s*$/.test(s);

/** Replaces the version in a translation file (docs/_i18n/<lang>.json), skipping changelog units. */
export function bumpJson(text, from, to) {
  const j = JSON.parse(text);
  const walk = (o) => {
    if (Array.isArray(o)) return o.map(walk);
    if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) {
        const v = o[k];
        if (typeof v === 'string') { if (!isLogUnit(v) && !(o.log === true)) o[k] = v.replace(token(from), to); } else o[k] = walk(v);
      }
      return o;
    }
    return o;
  };
  const next = JSON.stringify(walk(j), null, 1) + '\n';
  return next === JSON.stringify(JSON.parse(text), null, 1) + '\n' ? text : next;
}

function files() {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (!['beta', 'node_modules', '__pycache__', '1.0'].includes(e.name)) walk(p); } else if (e.name.endsWith('.html') || (d.endsWith('_i18n') && e.name.endsWith('.json'))) out.push(p);
    }
  };
  walk(DOCS);
  return out;
}

/** [file, wanted text] for every file that still carries another version. */
export function staleVersion(to = packageVersion(), from = siteVersion()) {
  if (!from || from === to) return [];
  const out = [];
  for (const f of files()) {
    const have = fs.readFileSync(f, 'utf8');
    if (!have.includes(from)) continue;
    const next = f.endsWith('.json') ? bumpJson(have, from, to) : bumpHtml(have, from, to);
    if (next !== have) out.push([f, next]);
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const from = siteVersion();
  const to = packageVersion();
  const list = staleVersion(to, from);
  if (check) {
    if (from !== to) { console.error(`site: the pages say ${from}, package.json says ${to}: run node scripts/site-version.mjs`); process.exit(1); }
    console.log(`site: version ${to} everywhere`);
  } else {
    for (const [f, t] of list) fs.writeFileSync(f, t);
    console.log(`site: ${from} -> ${to}, ${list.length} files written`);
  }
}

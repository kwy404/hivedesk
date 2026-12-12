// One version for every script and stylesheet the site pages load: the first 10 hex characters of
// a sha256 over the asset sources. Pages and modules ask for their files with ?v=<version>, so a
// browser that cached an old site.js or app.js never runs it against new markup. Existing ?v=
// stamps and CRLF line endings are ignored while hashing, so the result does not depend on what
// is stamped already or on how a checkout converts lines.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DOCS = join(ROOT, 'docs');
const STAMP = /\?v=[0-9a-f]{10}/g;
let cached;

function walk(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/** The files the version covers: the site assets, the lend page script and the whole phone page. */
export function assetFiles() {
  const list = ['assets/home.css', 'assets/home.js', 'assets/site.js', 'assets/v1.js', 'assets/sub.js', 'assets/monsoon.css', 'assets/arcology.css', 'lend/lend.js', 'remote/app.css', 'remote/viewer.css'].map((rel) => join(DOCS, rel));
  for (const file of walk(join(DOCS, 'remote', 'js'))) if (file.endsWith('.js')) list.push(file);
  return list.filter((f) => existsSync(f));
}

export function assetVersion() {
  if (cached) return cached;
  const h = createHash('sha256');
  for (const file of assetFiles()) h.update(readFileSync(file, 'utf8').replace(/\r\n/g, '\n').replace(STAMP, ''));
  cached = h.digest('hex').slice(0, 10);
  return cached;
}

/** Adds ?v= to the relative module imports of a script: from './x.js', import('./x.js'), new URL('./x.js', import.meta.url). */
export function stampImports(text, v = assetVersion()) {
  return text
    .replace(/(\bfrom\s*['"]|\bimport\s*\(\s*['"])(\.{1,2}\/[^'"?]+\.js)(\?v=[0-9a-f]{10})?(['"])/g, `$1$2?v=${v}$4`)
    .replace(/(new URL\(\s*['"])(\.{1,2}\/[^'"?]+\.js)(\?v=[0-9a-f]{10})?(['"]\s*,\s*import\.meta\.url)/g, `$1$2?v=${v}$4`);
}

/** Adds ?v= to the local scripts and stylesheets of a page. */
export function stampHtml(html, v = assetVersion()) {
  return html.replace(/(<script\b[^>]*\ssrc="|<link\b[^>]*\shref=")(?!https?:|\/\/|data:)([^"?#]+\.(?:js|css))(\?v=[0-9a-f]{10})?"/g, `$1$2?v=${v}"`);
}

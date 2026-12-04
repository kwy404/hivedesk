// Stamps the asset version (scripts/asset-version.mjs) on what the site loads, in place:
//   docs/**/*.html          local script and stylesheet URLs get ?v=
//   docs/remote/js/**/*.js  relative imports get ?v= (the phone page and its copies of shared code)
//   docs/remote/sw.js       the cache name and the precached URLs follow the version
// The pages are written by hand (and by docs/_i18n/build.py), so run this after editing a site
// script or stylesheet, or a shared module copied by scripts/phone-page.mjs.
// Usage: node scripts/stamp-site.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, assetVersion, stampHtml, stampImports } from './asset-version.mjs';

const DOCS = path.join(ROOT, 'docs');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== '_i18n' && e.name !== 'node_modules') walk(full, out);
    } else out.push(full);
  }
  return out;
}

/** The files that need a different content, as [file, wanted text]. */
export function stale(v = assetVersion()) {
  const out = [];
  const want = (file, fn) => {
    const have = fs.readFileSync(file, 'utf8');
    const next = fn(have);
    if (next !== have) out.push([file, next]);
  };
  for (const file of walk(DOCS)) {
    const rel = path.relative(DOCS, file).split(path.sep).join('/');
    if (file.endsWith('.html')) want(file, (t) => stampHtml(t, v));
    else if (rel.startsWith('remote/js/') && file.endsWith('.js')) want(file, (t) => stampImports(t, v));
  }
  want(path.join(DOCS, 'remote', 'sw.js'), (t) => {
    const next = t.replace(/const ASSET_VERSION = '[0-9a-f]{10}';/, `const ASSET_VERSION = '${v}';`);
    if (!next.includes(`const ASSET_VERSION = '${v}';`)) throw new Error('docs/remote/sw.js ASSET_VERSION line changed: update scripts/stamp-site.mjs');
    return next;
  });
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const list = stale();
  if (check && list.length) {
    console.error(`site: asset version stamps are out of date in ${list.length} files, run node scripts/stamp-site.mjs\n${list.map(([f]) => path.relative(ROOT, f)).join('\n')}`);
    process.exit(1);
  }
  if (!check) for (const [file, text] of list) fs.writeFileSync(file, text);
  console.log(check ? `site: asset version ${assetVersion()} is stamped everywhere` : `site: asset version ${assetVersion()}, ${list.length} files written`);
}

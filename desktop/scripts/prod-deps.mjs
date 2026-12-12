// Which node_modules folders go into a desktop package: the production dependencies of package.json and
// their own dependencies, read from package-lock.json (lockfileVersion 2 or 3), never devDependencies and
// never optional ones (node-pty is native and built per machine, it stays out as before).
// Pure functions, so test/desktop/prod-deps.test.js can check the skip and include rules without a build.
import fs from 'node:fs';
import path from 'node:path';

/**
 * The lock entries ("node_modules/a", "node_modules/a/node_modules/b", "node_modules/@s/c") a package needs.
 * @param {{ packages?: Record<string, { dev?: boolean, optional?: boolean, devOptional?: boolean, link?: boolean }> }} lock
 * @returns {string[]} sorted, forward slashes
 */
export function prodPackages(lock) {
  const out = [];
  for (const [key, e] of Object.entries(lock?.packages || {})) {
    if (!key.startsWith('node_modules/') || !e) continue;
    if (e.dev || e.optional || e.devOptional || e.link) continue;
    out.push(key);
  }
  return out.sort();
}

// Files inside a package that only matter to its authors: maps, type declarations, markdown docs, tests,
// examples. Other folders stay, since a package may read them at run time.
const JUNK_FILE = /(\.map|\.d\.ts|\.d\.mts|\.d\.cts|\.tsbuildinfo)$/i;
const DOC_FILE = /\.(md|markdown)$/i;
const KEEP_DOC = /^(licen[sc]e|notice|copying)/i;
const JUNK_DIR = new Set(['test', 'tests', '__tests__', 'example', 'examples', 'bench', 'benchmark', '.github', 'coverage', 'node_modules']);

/**
 * Whether a path inside one package folder is copied. `rel` is relative to the package root.
 * Nested node_modules are left out here: the lock lists them as their own entries.
 */
export function keepInPackage(rel) {
  const parts = rel.split(/[\\/]/).filter(Boolean);
  if (!parts.length) return true;
  for (const dir of parts.slice(0, -1)) if (JUNK_DIR.has(dir.toLowerCase())) return false;
  const base = parts[parts.length - 1];
  if (JUNK_FILE.test(base)) return false;
  if (DOC_FILE.test(base) && !KEEP_DOC.test(base)) return false;
  // A last part may be a folder too (fs.cpSync asks for folders before their files).
  if (JUNK_DIR.has(base.toLowerCase())) return false;
  return true;
}

/**
 * Copies every production dependency from `root/node_modules` to `dest/node_modules`.
 * Throws when one is missing (run npm ci first). Returns { packages, bytes }.
 */
export function copyProdDeps(root, dest, lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))) {
  const list = prodPackages(lock);
  let bytes = 0;
  for (const key of list) {
    const src = path.join(root, ...key.split('/'));
    if (!fs.existsSync(path.join(src, 'package.json'))) throw new Error(`package: ${key} is missing, run npm ci first`);
    fs.cpSync(src, path.join(dest, ...key.split('/')), {
      recursive: true,
      filter: (s) => {
        const keep = keepInPackage(path.relative(src, s));
        if (keep) { try { const st = fs.statSync(s); if (st.isFile()) bytes += st.size; } catch { /* gone */ } }
        return keep;
      }
    });
  }
  return { packages: list, bytes };
}

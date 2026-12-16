#!/usr/bin/env node
// Every translation key the UI uses with a literal name must exist in every language file, so no screen ever
// shows a raw key like "chirp.nav.home" or an English fallback in a translated app.
// Looks in ui/ and android/web for: tx: 'k', ta: 'k', tp: 'k', tt: 'k', tip: 'k' (k.title), t('k'), data-tx="k"
// (also data-ta, data-tp, data-tt); a tip passes with k.title or k itself. Keys built at run time (template
// literals, concatenation) are skipped.
// Usage: node scripts/check-i18n-used.mjs [--list]   exit 1 when a key is missing somewhere.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIRS = ['ui', 'android/web'];
const SKIP_DIR = new Set(['vendor', 'node_modules', 'vs', 'screenshots']);
const LOCALES = ['en', 'pt-BR', 'es', 'fr', 'de', 'it', 'ja', 'ko', 'zh-CN', 'ru'];
const KEY = String.raw`([a-zA-Z][\w-]*(?:\.[\w-]+)+)`;
const PATTERNS = [
  [new RegExp(String.raw`(?<![\w.$])(tx|ta|tp|tt|tip)\s*:\s*['"]${KEY}['"]`, 'g'), 2],
  [new RegExp(String.raw`(?<![\w.$])(t)\(\s*['"]${KEY}['"]\s*[,)]`, 'g'), 2],
  [new RegExp(String.raw`data-(tx|ta|tp|tt)\s*=\s*\\?["']${KEY}\\?["']`, 'g'), 2],
];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIR.has(e.name)) walk(p, out); }
    else if (/\.(m?js|html)$/.test(e.name) && !/\.min\./.test(e.name)) out.push(p);
  }
  return out;
}

// A file with its own translate function (a local table, not the app's i18n) is not checked for t('...').
const ownT = (src) => /(?:const|let|function)\s+t\s*[=(]/.test(src) && !/import\s*\{[^}]*\bt\b[^}]*\}\s*from\s*['"][^'"]*i18n\.js['"]/.test(src);

const used = new Map(); // key -> first place
for (const d of DIRS) {
  for (const file of walk(path.join(ROOT, d))) {
    const src = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const own = ownT(src);
    for (const [re, g] of PATTERNS) {
      re.lastIndex = 0;
      for (let m; (m = re.exec(src));) {
        if (m[1] === 't' && own) continue;
        const lineStart = src.lastIndexOf('\n', m.index) + 1;
        if (/^\s*(?:\/\/|\/?\*)/.test(src.slice(lineStart, m.index))) continue; // an example in a comment
        // a rich tooltip reads <key>.title and falls back to <key> itself (ui/js/tooltip.js)
        const key = m[1] === 'tip' ? `tip:${m[g]}` : m[g];
        if (!used.has(key)) used.set(key, `${rel}:${src.slice(0, lineStart).split('\n').length}`);
      }
    }
  }
}

const tables = {};
for (const code of LOCALES) {
  const f = path.join(ROOT, 'i18n', `${code}.json`);
  tables[code] = JSON.parse(fs.readFileSync(f, 'utf8'));
}

const missing = [];
for (const [key, where] of used) {
  const has = (c) => (key.startsWith('tip:') ? `${key.slice(4)}.title` in tables[c] || key.slice(4) in tables[c] : key in tables[c]);
  const lacking = LOCALES.filter((c) => !has(c));
  if (lacking.length) missing.push({ key, where, lacking });
}

if (process.argv.includes('--list')) for (const m of missing) console.log(`${m.key}\t${m.where}\t${m.lacking.join(',')}`);
if (missing.length) {
  if (!process.argv.includes('--list')) for (const m of missing.slice(0, 60)) console.error(`missing ${m.key} (${m.where}) in ${m.lacking.length === LOCALES.length ? 'every language' : m.lacking.join(', ')}`);
  console.error(`check-i18n-used: ${missing.length} of ${used.size} keys used by the UI are missing in a language file`);
  process.exit(1);
}
console.log(`check-i18n-used: ok, ${used.size} keys used by the UI exist in all ${LOCALES.length} languages`);

// Checks that every text the user can see is translated, in the 10 languages:
//   parts      every i18n/parts/<stream>.en.json has a file for each locale, and the merged
//              i18n/<code>.json files carry every part key (the app reads only the merged files)
//   locales    no key missing, no empty value, no extra key, the same {placeholders} as English,
//              messages that format, and no English sentence left in a non English locale
//   used keys  every key the code asks for (t('a.b'), tx: / ta: / tp: / tip: props, data-tx in
//              HTML, the module translators tr / tw / vt / T ...) exists in English, so the app never
//              shows a raw key like "chat.send"
//   hardcoded  text set straight in UI code (text: 'Some words', placeholder: '...', .textContent =
//              '...') instead of through a key; a line may opt out with the comment i18n-ok
//   phone page docs/remote reads its own docs/remote/i18n/<code>.json: the same checks there
// The parts are read the way scripts/merge-i18n.mjs merges them, so strings other helpers add in
// i18n/parts are checked before the merge too.
// Usage: node scripts/check-i18n.mjs [--json]      exit 1 when anything is found
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CODES, format, placeholders } from '../i18n/index.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DASH = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`);

/**
 * Values that may be the same as English in every locale: brand and product names, formats,
 * key names, examples of input. Matched against the English value.
 */
export const SAME_OK = [
  /^https?:\/\//, /^[\w.-]+@[\w.-]+$/, /^[A-Z0-9 +./:-]+$/, // URLs, mail, codes and key names like "Ctrl+Alt+Del"
  /^(hivedesk|HiveDesk)\b[\w .-]*$/, /^(GitHub|Hugging Face|Ollama|Stable Diffusion|FLUX|Monsoon|Voodoo\.js|Matrix)\b/,
  /^\{[^}]*\}( \{[^}]*\})*$/, // only placeholders
  /^Picture in picture( \(\w\))?$/ // the name of the mode in most languages
];
/** Keys whose value may equal English (proper names, file paths, examples, code). Keep it small. */
export const SAME_KEYS = new Set([
  'about.monsoon', 'about.voodoo', 'vs.mix.target.youtube', 'extensions.add.folderPlaceholder', 'extensions.add.urlPlaceholder', 'settings.endpoint.urlPlaceholder'
]);

const SKIP_DIR = /^(vendor|vs|node_modules|screenshots|www|native|\.cache)$/;
const SKIP_FILE = /(\.min\.js|\.test\.js)$/;

function walk(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIR.test(e.name)) walk(p, exts, out); } else if (exts.test(e.name) && !SKIP_FILE.test(e.name)) out.push(p);
  }
  return out;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const rel = (root, f) => path.relative(root, f).split(path.sep).join('/');

/**
 * The tables the app will have once the parts are merged: i18n/<code>.json with every complete
 * part on top (same rules as merge-i18n). Also returns the part problems.
 */
export function loadTables(root = ROOT) {
  const dir = path.join(root, 'i18n');
  const partsDir = path.join(dir, 'parts');
  const merged = Object.fromEntries(CODES.map((c) => [c, readJson(path.join(dir, `${c}.json`))]));
  const tables = Object.fromEntries(CODES.map((c) => [c, { ...merged[c] }]));
  const problems = [];
  const streams = fs.existsSync(partsDir) ? fs.readdirSync(partsDir).filter((f) => f.endsWith('.en.json')).map((f) => f.slice(0, -'.en.json'.length)).sort() : [];
  for (const stream of streams) {
    const missing = CODES.filter((c) => !fs.existsSync(path.join(partsDir, `${stream}.${c}.json`)));
    const en = readJson(path.join(partsDir, `${stream}.en.json`));
    if (missing.length) {
      problems.push({ kind: 'parts', at: `i18n/parts/${stream}`, msg: `no translation file for ${missing.join(', ')}: these ${Object.keys(en).length} strings are not merged, so the app shows their raw keys` });
    }
    for (const [k, v] of Object.entries(en)) {
      if (k in merged.en && merged.en[k] !== v && !missing.length) problems.push({ kind: 'parts', at: `i18n/parts/${stream}.en.json`, msg: `${k}: the merged en.json has another English text (run node scripts/merge-i18n.mjs, or rename the key)` });
    }
    if (missing.length) continue;
    for (const c of CODES) {
      const part = readJson(path.join(partsDir, `${stream}.${c}.json`));
      for (const k of Object.keys(en)) {
        if (typeof part[k] === 'string' && part[k].trim()) {
          if (merged[c][k] !== part[k]) problems.push({ kind: 'stale', at: `i18n/${c}.json`, msg: `${k}: not merged from i18n/parts/${stream}.${c}.json (run node scripts/merge-i18n.mjs)` });
          tables[c][k] = part[k];
        } else if (!(k in tables[c])) {
          problems.push({ kind: 'parts', at: `i18n/parts/${stream}.${c}.json`, msg: `${k}: no translation` });
        }
      }
      for (const k of Object.keys(part)) if (!(k in en)) problems.push({ kind: 'parts', at: `i18n/parts/${stream}.${c}.json`, msg: `${k}: not in ${stream}.en.json` });
    }
  }
  return { tables, problems, streams };
}

const sample = (msg) => Object.fromEntries(placeholders(msg).map((n) => [n, 2]));

/** Number of words a reader sees (placeholders and markup left out). */
const words = (s) => String(s).replace(/\{[^{}]*\}/g, ' ').replace(/<[^>]+>/g, ' ').split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w)).length;

/** True when a locale value is still the English text. */
export function untranslated(key, enValue, value) {
  if (value !== enValue || SAME_KEYS.has(key)) return false;
  if (SAME_OK.some((re) => re.test(enValue.trim()))) return false;
  let shown = enValue;
  try { shown = format('en', enValue, sample(enValue)); } catch { /* the format check reports it */ }
  return words(shown) >= 3;
}

/** Missing, empty, extra, placeholder, format and English-left problems of one set of tables. */
export function checkLocales(tables, where = 'i18n') {
  const problems = [];
  const en = tables.en;
  for (const [k, v] of Object.entries(en)) if (typeof v !== 'string' || !v.trim()) problems.push({ kind: 'empty', at: `${where}/en.json`, msg: `${k}: empty` });
  for (const c of CODES) {
    if (c === 'en') continue;
    const m = tables[c] || {};
    const at = `${where}/${c}.json`;
    for (const k of Object.keys(en)) {
      const v = m[k];
      if (!(k in m)) { problems.push({ kind: 'missing', at, msg: `${k}: missing` }); continue; }
      if (typeof v !== 'string' || !v.trim()) { problems.push({ kind: 'empty', at, msg: `${k}: empty` }); continue; }
      const want = placeholders(en[k]).join(', ');
      const got = placeholders(v).join(', ');
      if (want !== got) problems.push({ kind: 'placeholders', at, msg: `${k}: placeholders {${got}} instead of {${want}}` });
      let out = '';
      try { out = format(c, v, sample(en[k])); } catch (err) { problems.push({ kind: 'format', at, msg: `${k}: ${err.message}` }); }
      if (/[{}]/.test(out)) problems.push({ kind: 'format', at, msg: `${k}: unbalanced braces` });
      if (DASH.test(v)) problems.push({ kind: 'format', at, msg: `${k}: en or em dash` });
      if (untranslated(k, en[k], v)) problems.push({ kind: 'english', at, msg: `${k}: still English ("${en[k].slice(0, 60)}")` });
    }
    for (const k of Object.keys(m)) if (!(k in en)) problems.push({ kind: 'extra', at, msg: `${k}: not in en.json` });
  }
  return problems;
}

/* ------------------------------------------------------------------ keys used in code */

const KEY = /^[a-z][a-zA-Z0-9_-]*(\.[a-zA-Z0-9_-]+)+$/;
// Functions that take a key as their first argument (the shared t and the module translators).
const CALLERS = ['t', 'tr', 'tw', 'vt', 'pt', 'T', 'tx', 'tt', 'coreT', 'tmap', 'ti', 'libT', 'trCity', 'plain', 'speakLine', 'keyBtn', 'setTipKey'];
const CALL = new RegExp(`(?:^|[^\\w.$])(?:${CALLERS.join('|')})\\(\\s*(?:[\\w.]+\\s*,\\s*)?$`);
// Props and attributes whose value is a key (ternaries included: tx: a ? 'x.y' : 'x.z').
const PROP = /(?:\b(?:tx|ta|tp|tip|titleKey|labelKey|placeholderKey|textKey|helpKey|bodyKey)\s*:|\bdata-(?:tx|ta|tp|tip|i18n)\s*=)\s*[^,;]*$/;

/**
 * Keys the code asks for. Template keys (t(`a.b.${x}`)) are returned as prefixes ("a.b.").
 * @returns {{ key: string, at: string, prefix?: boolean }[]}
 */
export function usedKeys(files, root = ROOT) {
  const out = [];
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      const at = `${rel(root, f)}:${i + 1}`;
      for (const m of line.matchAll(/(['"])([a-z][a-zA-Z0-9_.-]*)\1/g)) {
        if (!KEY.test(m[2])) continue;
        const before = line.slice(0, m.index);
        if (CALL.test(before) || PROP.test(before)) out.push({ key: m[2], at });
      }
      for (const m of line.matchAll(/`([a-z][a-zA-Z0-9_-]*\.[a-zA-Z0-9_.-]*\.)\$\{/g)) {
        const before = line.slice(0, m.index);
        if (CALL.test(before) || PROP.test(before)) out.push({ key: m[1], at, prefix: true });
      }
    });
  }
  return out;
}

/* ------------------------------------------------------------------ hardcoded text */

const HARD = /(?:\b(?:text|placeholder|title|label|alt|'aria-label'|"aria-label")\s*:\s*|\bbtn\(\s*|\.(?:textContent|innerText|placeholder|title|alt)\s*=\s*|setAttribute\(\s*'(?:aria-label|placeholder|title|alt)'\s*,\s*)(['"`])((?:(?!\1)[^$\\])*?)\1/g;

/** Text set straight in UI code: a literal of two words or more where a key belongs. */
export function hardcoded(files, root = ROOT) {
  const out = [];
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line) || /i18n-ok/.test(line)) return;
      for (const m of line.matchAll(HARD)) {
        const s = m[2].trim();
        if (m[0].startsWith('btn') && !/^[A-Z]/.test(s)) continue; // a class name, not a label
        // Two words or more, or one capitalized word ("Memory", "Save").
        if (s.split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w)).length < 2 && !/^[A-Z][a-z]{2,}$/.test(s)) continue;
        if (/^[a-z][\w-]*(\.[\w-]+)+$/.test(s) || /^[\w.-]+( [\w.-]+)*\.(js|css|html|json)$/.test(s)) continue;
        out.push({ at: `${rel(root, f)}:${i + 1}`, text: s });
      }
    });
  }
  return out;
}

/* ------------------------------------------------------------------ the whole check */

/** UI code that shows text: the desktop, the chat, the Android app. */
export function uiFiles(root = ROOT) {
  return [
    ...walk(path.join(root, 'ui'), /\.(js|mjs)$/),
    ...walk(path.join(root, 'android', 'web'), /\.(js|mjs)$/)
  ].filter((f) => !/[\\/](strings|library-strings|p2p-text)\.js$|[\\/]city[\\/]mock\.js$/.test(f));
}

export function htmlFiles(root = ROOT) {
  return [...walk(path.join(root, 'ui'), /\.html$/), ...walk(path.join(root, 'android', 'web'), /\.html$/)];
}

export function checkI18n(root = ROOT) {
  const { tables, problems: partProblems } = loadTables(root);
  const problems = [...partProblems, ...checkLocales(tables)];
  const en = tables.en;
  const keys = Object.keys(en);
  const has = (k, prefix) => (prefix ? keys.some((x) => x.startsWith(k)) : k in en || keys.some((x) => x.startsWith(`${k}.`)));
  const code = [...uiFiles(root), ...htmlFiles(root), ...walk(path.join(root, 'src'), /\.(js|mjs)$/), ...walk(path.join(root, 'desktop'), /\.(js|mjs)$/)];
  const nsKnown = new Set(keys.map((k) => k.split('.')[0]));
  const seen = new Set();
  for (const u of usedKeys(code, root)) {
    if (has(u.key, u.prefix)) continue;
    // src/ and desktop/ speak to the terminal and the desktop shell with tables of their own; there only
    // namespaces the shared tables own are checked.
    if (/^(src|desktop)\//.test(u.at) && !nsKnown.has(u.key.split('.')[0])) continue;
    const id = `${u.key}@${u.at}`;
    if (seen.has(id)) continue;
    seen.add(id);
    problems.push({ kind: 'raw key', at: u.at, msg: `${u.key}${u.prefix ? '*' : ''}: not in en.json, the app shows the raw key` });
  }
  for (const hc of hardcoded(uiFiles(root), root)) problems.push({ kind: 'hardcoded', at: hc.at, msg: `"${hc.text.slice(0, 70)}": text set in code, use a key` });

  // The phone page (GitHub Pages) has its own tables next to it, loaded with a relative URL.
  const remoteDir = path.join(root, 'docs', 'remote', 'i18n');
  if (fs.existsSync(remoteDir)) {
    const rt = Object.fromEntries(CODES.map((c) => [c, fs.existsSync(path.join(remoteDir, `${c}.json`)) ? readJson(path.join(remoteDir, `${c}.json`)) : {}]));
    problems.push(...checkLocales(rt, 'docs/remote/i18n'));
    const rkeys = Object.keys(rt.en);
    for (const u of usedKeys(walk(path.join(root, 'docs', 'remote', 'js'), /\.js$/).concat(walk(path.join(root, 'docs', 'remote'), /\.html$/)), root)) {
      if (u.prefix ? rkeys.some((x) => x.startsWith(u.key)) : u.key in rt.en || rkeys.some((x) => x.startsWith(`${u.key}.`))) continue;
      problems.push({ kind: 'raw key', at: u.at, msg: `${u.key}: not in docs/remote/i18n/en.json` });
    }
  }
  return { problems, keys: keys.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { problems, keys } = checkI18n();
  if (process.argv.includes('--json')) console.log(JSON.stringify(problems, null, 2));
  else if (problems.length) {
    const byKind = {};
    for (const p of problems) byKind[p.kind] = (byKind[p.kind] || 0) + 1;
    console.error(problems.map((p) => `${p.at}: [${p.kind}] ${p.msg}`).join('\n'));
    console.error(`\ni18n: ${problems.length} problems (${Object.entries(byKind).map(([k, n]) => `${n} ${k}`).join(', ')})`);
  }
  if (problems.length) process.exit(1);
  console.log(`i18n: ${keys} keys in ${CODES.length} languages, every key the code uses exists, nothing left in English`);
}

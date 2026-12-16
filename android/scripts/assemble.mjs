// Builds android/www, the Capacitor webDir, from the repository at build time, so the APK always carries
// the same chat UI and helpers as the desktop release:
//   www/index.html, www/android/**      the Android entry page and the built in chat (android/web)
//   www/chat, www/files-out, www/imagine, www/screen, www/legal, www/js, www/css   from ui/ (same URLs as the desktop)
//   www/phone/core, www/lend/core       the phone pairing and session code (connected mode)
//   www/i18n/                           index.js and the locale files, with the android.* strings merged in, and
//                                       <code>.core.json: only the keys the start of the app uses (coreStrings)
//   www/assets/                         icons and illustrations (not the big marketing images)
//   www/src/files, www/src/policy       the isomorphic file generators and the content check
//   www/src/chat/prompts.js             the system prompts of the chat (the on-device model uses them)
//   www/src/player/sprite.js            the video player's pure helpers (subtitles, transcript search)
//   www/update/                         the update signing public key and version compare (desktop/update)
//   www/chirp, www/routines, www/markets  Chirp (with its social and Favo parts), routines and markets: the same
//                                       modules as the desktop, run against the paired computer (android/web/everyday.js)
//   www/matrix/sheet.*                  the panel over the chat those modules open in
//   www/android/vendor/capacitor-core.js  @capacitor/core (ESM) for registerPlugin
// Folders that do not exist yet are skipped with a note. Run from anywhere: node android/scripts/assemble.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ANDROID = path.resolve(HERE, '..');
const ROOT = path.resolve(ANDROID, '..');
const WWW = path.join(ANDROID, 'www');

/** [from (repository relative), to (www relative), required] */
export const MAP = [
  ['android/web', 'android', true],
  ['ui/chat', 'chat', false],
  ['ui/files-out', 'files-out', false],
  ['ui/imagine', 'imagine', false],
  ['ui/screen', 'screen', false],
  ['ui/legal', 'legal', false],
  ['ui/chirp', 'chirp', false],
  ['ui/routines', 'routines', false],
  ['ui/markets', 'markets', false],
  ['ui/matrix/sheet.js', 'matrix/sheet.js', false],
  ['ui/matrix/sheet.css', 'matrix/sheet.css', false],
  ['ui/js', 'js', true],
  ['ui/css', 'css', true],
  ['ui/phone/core', 'phone/core', true],
  ['ui/lend/core', 'lend/core', true],
  ['ui/favicon.svg', 'favicon.svg', true],
  ['src/files', 'src/files', false],
  ['src/chat/prompts.js', 'src/chat/prompts.js', true],
  ['src/policy/content.js', 'src/policy/content.js', true],
  ['src/image/args.js', 'src/image/args.js', true],
  ['src/image/wordedit.js', 'src/image/wordedit.js', true],
  ['src/image/progress.js', 'src/image/progress.js', true],
  ['src/player/sprite.js', 'src/player/sprite.js', false],
  ['desktop/update/pubkey.js', 'update/pubkey.js', true],
  ['desktop/update/version.js', 'update/version.js', true],
  ['assets/icons', 'assets/icons', false],
  ['assets/illustrations', 'assets/illustrations', false],
  ['assets/logo.svg', 'assets/logo.svg', false]
];

const SKIP = /(^|\/)(\.DS_Store|.*\.test\.js|.*\.map)$/;

function copy(from, to) {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const e of fs.readdirSync(from)) copy(path.join(from, e), path.join(to, e));
  } else if (!SKIP.test(from)) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
}

/** The android parts: android.<code>.json and any android-<name>.<code>.json (the app's own strings). */
export function androidStreams(partsDir) {
  const names = new Set();
  for (const f of fs.existsSync(partsDir) ? fs.readdirSync(partsDir) : []) {
    const m = /^(android(?:-[\w]+)?)\.en\.json$/.exec(f);
    if (m) names.add(m[1]);
  }
  return [...names].sort();
}

/** Locale files with the android parts merged in (keys the merged file does not have yet). */
export function mergeStrings(i18nDir, outDir) {
  const CODES = fs.readdirSync(i18nDir).filter((f) => /^[a-zA-Z]{2}(-[a-zA-Z]{2})?\.json$/.test(f)).map((f) => f.slice(0, -5));
  fs.mkdirSync(outDir, { recursive: true });
  fs.copyFileSync(path.join(i18nDir, 'index.js'), path.join(outDir, 'index.js'));
  const streams = androidStreams(path.join(i18nDir, 'parts'));
  let added = 0;
  for (const code of CODES) {
    const table = readJson(path.join(i18nDir, `${code}.json`)) || {};
    for (const stream of streams) {
      const enPart = readJson(path.join(i18nDir, 'parts', `${stream}.en.json`)) || {};
      const part = readJson(path.join(i18nDir, 'parts', `${stream}.${code}.json`)) || {};
      for (const k of Object.keys(enPart)) {
        if (!(k in table)) { table[k] = part[k] || enPart[k]; added += 1; }
      }
    }
    fs.writeFileSync(path.join(outDir, `${code}.json`), JSON.stringify(table));
  }
  return added;
}

// npm packages (bare specifiers like 'deadlynx') do not exist in the WebView: android/www has no node_modules.
const BARE = /(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

/** The bare (npm package) import specifiers of one module's source, comments left out. */
export function bareImports(text) {
  const code = String(text).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const out = [];
  for (const m of code.matchAll(BARE)) {
    const spec = m[1] || m[2] || m[3];
    if (spec && !/^(\.|\/|node:|https?:|data:)/.test(spec)) out.push(spec);
  }
  return out;
}

/** Every copied .js/.mjs file under `www` that imports an npm package: [[file, spec], ...]. */
export function findBareImports(www) {
  const found = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'vendor') walk(p); continue; }
      if (!/\.m?js$/.test(e.name)) continue;
      for (const spec of bareImports(fs.readFileSync(p, 'utf8'))) found.push([path.relative(www, p).split(path.sep).join('/'), spec]);
    }
  };
  walk(www);
  return found;
}

// Static imports (not import()): what the WebView loads before the composer is usable.
const STATIC = /(?:^|[\s;}])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]/g;

/** Every file the entry module loads at start (static imports, followed through www): [absolute path]. */
export function startupFiles(www, entry = 'android/app.js') {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file) || !fs.existsSync(file)) return;
    seen.add(file);
    const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of code.matchAll(STATIC)) {
      const spec = m[1] || m[2];
      if (!spec || !/^(\.|\/)/.test(spec)) continue;
      walk(spec.startsWith('/') ? path.join(www, spec) : path.resolve(path.dirname(file), spec));
    }
  };
  walk(path.join(www, entry));
  return [...seen];
}

/** The first segments of the translation keys a set of modules names ('cx', 'android', ...), from their quoted strings. */
export function keyPrefixes(files) {
  const out = new Set();
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    // the pairing protocol has no screen text: its op names ('chirp.read', 'routines.list') are not keys
    if (/[\\/](phone|lend)[\\/]core[\\/]/.test(f)) continue;
    for (const m of text.matchAll(/['"`]([a-z][\w-]*)\.[\w${}-]/g)) out.add(m[1]);
  }
  return out;
}

/**
 * Writes <code>.core.json next to every locale file: the keys whose first segment one of the startup modules
 * names (the chat, the phone's own screens, the errors). The phone shows the chat with these and loads the full
 * file right after (ui/js/i18n.js init core, whenComplete). Returns { prefixes, bytes: { code: [core, full] } }.
 */
export function coreStrings(www) {
  const prefixes = keyPrefixes(startupFiles(www).filter((f) => /\.m?js$/.test(f)));
  const dir = path.join(www, 'i18n');
  const bytes = {};
  for (const f of fs.readdirSync(dir).filter((x) => /^[a-zA-Z]{2}(-[a-zA-Z]{2})?\.json$/.test(x))) {
    const table = readJson(path.join(dir, f)) || {};
    const core = {};
    for (const [k, v] of Object.entries(table)) if (prefixes.has(k.split('.')[0])) core[k] = v;
    const text = JSON.stringify(core);
    fs.writeFileSync(path.join(dir, f.replace(/\.json$/, '.core.json')), text);
    bytes[f.slice(0, -5)] = [text.length, fs.statSync(path.join(dir, f)).size];
  }
  return { prefixes: [...prefixes].sort(), bytes };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/**
 * Fills `www` from the repository. `vendor: false` skips @capacitor/core (tests, where android/node_modules
 * is not installed). Returns { version, added, has }.
 * @param {{ www?: string, root?: string, vendor?: boolean, log?: (s: string) => void }} [o]
 */
export function assemble(o = {}) {
  const www = o.www || WWW;
  const root = o.root || ROOT;
  const log = o.log || ((s) => console.log(s));
  fs.rmSync(www, { recursive: true, force: true });
  fs.mkdirSync(www, { recursive: true });
  for (const [from, to, required] of MAP) {
    const abs = path.join(root, from);
    if (!fs.existsSync(abs)) {
      if (required) throw new Error(`assemble: ${from} is missing`);
      log(`assemble: ${from} is not in this checkout yet, skipped`);
      continue;
    }
    copy(abs, path.join(www, to));
  }
  // A runtime npm dependency would be missing on the phone: fail the build instead (vendor a copy instead).
  const bare = findBareImports(www);
  if (bare.length) throw new Error(`assemble: npm imports do not work in the APK, vendor them: ${bare.map(([f, s]) => `${f} -> ${s}`).join(', ')}`);
  // The entry page sits at the web root.
  fs.renameSync(path.join(www, 'android', 'index.html'), path.join(www, 'index.html'));
  const added = mergeStrings(path.join(root, 'i18n'), path.join(www, 'i18n'));
  const core = coreStrings(www);
  log(`assemble: core strings ${core.bytes.en ? `${core.bytes.en[0]} of ${core.bytes.en[1]} bytes (en)` : ''}, ${core.prefixes.length} key groups`);
  if (o.vendor !== false) {
    const core = path.join(ANDROID, 'node_modules', '@capacitor', 'core', 'dist', 'index.js');
    if (!fs.existsSync(core)) throw new Error('assemble: run npm ci in android/ first (@capacitor/core is missing)');
    fs.mkdirSync(path.join(www, 'android', 'vendor'), { recursive: true });
    fs.copyFileSync(core, path.join(www, 'android', 'vendor', 'capacitor-core.js'));
  }
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const has = Object.fromEntries(['chat', 'files-out', 'imagine', 'screen', 'src/files'].map((d) => [d, fs.existsSync(path.join(www, d))]));
  fs.writeFileSync(path.join(www, 'android', 'build.json'), JSON.stringify({ version, has }, null, 2) + '\n');
  return { version, added, has };
}

function main() {
  const r = assemble();
  console.log(`assemble: android/www ready for ${r.version} (${r.added} android strings merged in, modules: ${JSON.stringify(r.has)})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

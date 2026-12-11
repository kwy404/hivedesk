// Builds android/www, the Capacitor webDir, from the repository at build time, so the APK always carries
// the same chat UI and helpers as the desktop release:
//   www/index.html, www/android/**      the Android entry page and the built in chat (android/web)
//   www/chat, www/files-out, www/imagine, www/screen, www/js, www/css   from ui/ (same URLs as the desktop)
//   www/phone/core, www/lend/core       the phone pairing and session code (connected mode)
//   www/i18n/                           index.js and the locale files, with the android.* strings merged in
//   www/assets/                         icons and illustrations (not the big marketing images)
//   www/src/files, www/src/policy       the isomorphic file generators and the content check
//   www/update/                         the update signing public key and version compare (desktop/update)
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
  ['ui/js', 'js', true],
  ['ui/css', 'css', true],
  ['ui/phone/core', 'phone/core', true],
  ['ui/lend/core', 'lend/core', true],
  ['ui/favicon.svg', 'favicon.svg', true],
  ['src/files', 'src/files', false],
  ['src/policy/content.js', 'src/policy/content.js', true],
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

/** Locale files with the android.* part merged in (keys the merged file does not have yet). */
export function mergeStrings(i18nDir, outDir) {
  const CODES = fs.readdirSync(i18nDir).filter((f) => /^[a-zA-Z]{2}(-[a-zA-Z]{2})?\.json$/.test(f)).map((f) => f.slice(0, -5));
  fs.mkdirSync(outDir, { recursive: true });
  fs.copyFileSync(path.join(i18nDir, 'index.js'), path.join(outDir, 'index.js'));
  const enPart = readJson(path.join(i18nDir, 'parts', 'android.en.json')) || {};
  let added = 0;
  for (const code of CODES) {
    const table = readJson(path.join(i18nDir, `${code}.json`)) || {};
    const part = readJson(path.join(i18nDir, 'parts', `android.${code}.json`)) || {};
    for (const k of Object.keys(enPart)) {
      if (!(k in table)) { table[k] = part[k] || enPart[k]; added += 1; }
    }
    fs.writeFileSync(path.join(outDir, `${code}.json`), JSON.stringify(table));
  }
  return added;
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function main() {
  fs.rmSync(WWW, { recursive: true, force: true });
  fs.mkdirSync(WWW, { recursive: true });
  for (const [from, to, required] of MAP) {
    const abs = path.join(ROOT, from);
    if (!fs.existsSync(abs)) {
      if (required) throw new Error(`assemble: ${from} is missing`);
      console.log(`assemble: ${from} is not in this checkout yet, skipped`);
      continue;
    }
    copy(abs, path.join(WWW, to));
  }
  // The entry page sits at the web root.
  fs.renameSync(path.join(WWW, 'android', 'index.html'), path.join(WWW, 'index.html'));
  const added = mergeStrings(path.join(ROOT, 'i18n'), path.join(WWW, 'i18n'));
  const core = path.join(ANDROID, 'node_modules', '@capacitor', 'core', 'dist', 'index.js');
  if (!fs.existsSync(core)) throw new Error('assemble: run npm ci in android/ first (@capacitor/core is missing)');
  fs.mkdirSync(path.join(WWW, 'android', 'vendor'), { recursive: true });
  fs.copyFileSync(core, path.join(WWW, 'android', 'vendor', 'capacitor-core.js'));
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const has = Object.fromEntries(['chat', 'files-out', 'imagine', 'screen', 'src/files'].map((d) => [d, fs.existsSync(path.join(WWW, d))]));
  fs.writeFileSync(path.join(WWW, 'android', 'build.json'), JSON.stringify({ version, has }, null, 2) + '\n');
  console.log(`assemble: android/www ready for ${version} (${added} android strings merged in, modules: ${JSON.stringify(has)})`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

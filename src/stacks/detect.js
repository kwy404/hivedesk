// Which stack recipe a request asks for (words in English and Portuguese, a few in Spanish), or which one
// an existing project already uses (its package.json, pubspec.yaml, go.mod, Python files). A request that
// names no stack gets no recipe: the domain defaults of the crew stay as they are.
import { recipeOf } from './recipes.js';

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** [recipe id, pattern, needs (a second pattern that must also match, for common words)] */
const WORDS = [
  ['raiko', /\braiko(\.?js)?\b|\bcreate-raiko\b/],
  ['next', /\bnext\.?js\b|\bnext (app router|13|14|15|16)\b/],
  ['expo', /\bexpo\b|\breact[- ]native\b|\brn app\b/],
  ['flutter', /\bflutter\b/],
  ['svelte', /\bsvelte(kit)?\b/],
  ['vue', /\bvue(\.?js)?\b|\bnuxt\b/],
  ['astro', /\bastro(\.build|js)?\b/, /\b(site|blog|framework|docs|documentacao|pagina|landing|astro\.build|astrojs)\b/],
  ['tauri', /\btauri\b/],
  ['electron', /\belectron\b/],
  ['phaser', /\bphaser\b/],
  ['three', /\bthree\.?js\b/],
  ['fastapi', /\bfast ?api\b/],
  ['django', /\bdjango\b/],
  ['fastify', /\bfastify\b/],
  ['express', /\bexpress(\.?js)?\b/, /\b(api|server|servidor|backend|node|rota|rotas|route|routes|endpoint)/],
  ['go', /\bgolang\b|\b(in|em|com|with|using|usando|en) go\b|\bgo (api|backend|server|servidor|service|servico|program|programa|cli|module|modulo)\b/],
  ['react-vite', /\breact\b(?![- ]native)|\bvite\b/],
  ['python-script', /\bpython\b|\bpy script\b/, /\b(script|automat\w*|bot|scraper|raspagem|planilha|csv|tarefa|task)\b/],
  ['node-script', /\b(node(\.?js)?|javascript) (script|automation|automacao|bot)\b|\bscript (em|in|en) (node|javascript)\b/],
  ['fullstack-node', /\bfull[- ]?stack\b/]
];

const ADDONS = [
  ['postgres', /\bpostgres(ql)?\b|\bpsql\b/],
  ['sqlite', /\bsqlite\b/]
];

/** Recipes that are the same project seen from two words: the first one wins. */
const PRIORITY = ['raiko', 'next', 'expo', 'flutter', 'svelte', 'vue', 'astro', 'tauri', 'electron', 'phaser', 'three', 'fastapi', 'django', 'fastify', 'express', 'go', 'fullstack-node', 'react-vite', 'python-script', 'node-script'];

/**
 * The stack a request names.
 * @param {string} text
 * @returns {{ recipe: string | null, addons: string[], words: string[], also: string[] }}
 */
export function detectFromText(text) {
  const t = fold(text);
  const hits = [];
  const words = [];
  for (const [id, re, needs] of WORDS) {
    const m = re.exec(t);
    if (!m || (needs && !needs.test(t))) continue;
    hits.push(id);
    words.push(m[0].trim());
  }
  const addons = [];
  for (const [id, re] of ADDONS) {
    const m = re.exec(t);
    if (m) { addons.push(id); words.push(m[0]); }
  }
  hits.sort((a, b) => PRIORITY.indexOf(a) - PRIORITY.indexOf(b));
  // Tauri and Electron wrap a web UI; a game named with Phaser beats the React that may come with it.
  let recipe = hits[0] || null;
  // "full-stack with React" is the full-stack recipe; a database alone means a backend with that database.
  if (recipe === 'react-vite' && hits.includes('fullstack-node')) recipe = 'fullstack-node';
  if (!recipe && addons.length && /\b(api|backend|servidor|server|app|aplicativo|sistema|system)\b/.test(t)) recipe = 'fullstack-node';
  return { recipe, addons: addons.filter((a) => a !== recipe), words, also: hits.filter((h) => h !== recipe) };
}

/**
 * The stack an existing project already uses.
 * @param {string[]} files workspace paths
 * @param {(p: string) => string | null} read
 * @returns {{ recipe: string | null, addons: string[], files: string[] }}
 */
export function detectFromFiles(files, read) {
  const have = new Set(files || []);
  const safe = (p) => { try { return read(p); } catch { return null; } };
  const out = (recipe, why, addons = []) => ({ recipe, addons, files: why });
  if (have.has('pubspec.yaml')) return out('flutter', ['pubspec.yaml']);
  if (have.has('go.mod')) return out('go', ['go.mod']);
  if (have.has('manage.py')) return out('django', ['manage.py']);
  const py = ['requirements.txt', 'pyproject.toml'].find((f) => have.has(f));
  if (py && /\bfastapi\b/i.test(safe(py) || '')) return out('fastapi', [py]);
  if (have.has('app/package.json') && /"raiko\.js"/.test(safe('app/package.json') || '')) return out('raiko', ['app/package.json (raiko.js)']);
  if (have.has('src-tauri/tauri.conf.json') || have.has('src-tauri/Cargo.toml')) return out('tauri', ['src-tauri/']);
  if (have.has('package.json')) {
    let pkg = {};
    try { pkg = JSON.parse(safe('package.json') || '{}'); } catch { pkg = {}; }
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const addons = [deps.pg || deps.postgres ? 'postgres' : null, deps['better-sqlite3'] || have.has('migrations/001_init.sql') ? 'sqlite' : null].filter(Boolean);
    const order = [['next', 'next'], ['expo', 'expo'], ['react-native', 'expo'], ['@sveltejs/kit', 'svelte'], ['astro', 'astro'], ['vue', 'vue'], ['electron', 'electron'], ['phaser', 'phaser'], ['three', 'three'], ['fastify', 'fastify'], ['express', 'express'], ['react', 'react-vite']];
    for (const [dep, id] of order) if (deps[dep]) return out(id, [`package.json (${dep})`], addons);
    if (have.has('src/db.js') && have.has('src/server.js')) return out('fullstack-node', ['src/server.js', 'src/db.js'], addons);
  }
  return out(null, []);
}

/**
 * The recipe of a job: an existing project keeps its stack (unless the request names another one for an
 * empty folder), else what the request names.
 * @param {{ text: string, files?: string[], read?: (p: string) => string | null }} o
 * @returns {{ recipe: import('./recipes.js').Recipe | null, addons: import('./recipes.js').Recipe[], source: 'files'|'words'|null, words: string[], files: string[] }}
 */
export function detectStack({ text, files = [], read = () => null }) {
  const f = detectFromFiles(files, read);
  const w = detectFromText(text);
  const pick = f.recipe ? { id: f.recipe, source: 'files' } : w.recipe ? { id: w.recipe, source: 'words' } : null;
  const addons = [...new Set([...(f.addons || []), ...w.addons])].map(recipeOf).filter((r) => r && r.id !== pick?.id);
  return { recipe: pick ? recipeOf(pick.id) : null, addons, source: pick?.source || null, words: w.words, files: f.files };
}

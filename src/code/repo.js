// Opens an existing folder or git repository and indexes it for the coding agent: the file tree,
// the symbols of each source file (functions, classes, types, exports) found with light per
// language patterns, a BM25 index over paths, symbols and file chunks for questions, and text
// search through ripgrep when it is installed (with a pure JS fallback that honors .gitignore).
//
//   const repo = await openRepo('/path/to/project');
//   repo.tree({ depth: 2 }); repo.symbols('createUser'); await repo.search('TODO'); repo.relevant('how is login checked?');
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { walkFiles } from '../workbench/walk.js';
import { buildRegex, findInText } from '../workbench/match.js';
import { createIndex } from '../assist/bm25.js';

export const MAX_INDEX_FILES = 20000;
export const MAX_SOURCE_BYTES = 512 * 1024;

const LANGS = {
  js: ['.js', '.mjs', '.cjs', '.jsx'],
  ts: ['.ts', '.tsx', '.mts', '.cts'],
  py: ['.py'],
  go: ['.go'],
  rs: ['.rs'],
  java: ['.java', '.kt', '.kts', '.scala'],
  c: ['.c', '.h', '.cc', '.cpp', '.hpp', '.cxx', '.hh'],
  cs: ['.cs'],
  rb: ['.rb'],
  php: ['.php'],
  swift: ['.swift'],
  dart: ['.dart'],
  vue: ['.vue', '.svelte'],
  css: ['.css', '.scss', '.less'],
  md: ['.md', '.mdx'],
  sh: ['.sh', '.bash', '.zsh']
};
const EXT_LANG = new Map(Object.entries(LANGS).flatMap(([k, exts]) => exts.map((e) => [e, k])));
const TEXT_EXT = new Set([...EXT_LANG.keys(), '.json', '.yml', '.yaml', '.toml', '.txt', '.html', '.htm', '.xml', '.sql', '.ini', '.cfg', '.env.example', '.gradle', '.lock']);

/** The language key of a file name, or null. */
export function languageOf(file) {
  const base = path.basename(file).toLowerCase();
  if (base === 'dockerfile' || base === 'makefile') return 'sh';
  return EXT_LANG.get(path.extname(base)) || null;
}

const JS_RULES = [
  [/^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, 'function'],
  [/^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, 'class'],
  [/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/, 'function'],
  [/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\b/, 'function'],
  [/^\s*(?:export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/, 'interface'],
  [/^\s*(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^>]*>)?\s*=/, 'type'],
  [/^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/, 'enum'],
  [/^\s*export\s+const\s+([A-Za-z_$][\w$]*)\s*=/, 'constant'],
  [/^ {2}(?:static\s+)?(?:async\s+)?(?:get\s+|set\s+)?(?!if\b|for\b|while\b|switch\b|return\b|catch\b|function\b)([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{\s*$/, 'method']
];
const RULES = {
  js: JS_RULES,
  ts: JS_RULES,
  vue: JS_RULES,
  py: [[/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, 'function'], [/^\s*class\s+([A-Za-z_]\w*)/, 'class'], [/^([A-Z][A-Z0-9_]+)\s*=/, 'constant']],
  go: [[/^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, 'function'], [/^type\s+([A-Za-z_]\w*)\s+(?:struct|interface)/, 'type'], [/^type\s+([A-Za-z_]\w*)\b/, 'type']],
  rs: [[/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)/, 'function'], [/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|union)\s+([A-Za-z_]\w*)/, 'type'], [/^\s*impl(?:<[^>]*>)?\s+(?:[\w:]+\s+for\s+)?([A-Za-z_]\w*)/, 'impl']],
  java: [[/^\s*(?:public|private|protected|internal|abstract|final|static|open|data|sealed|\s)*(?:class|interface|enum|record|object)\s+([A-Za-z_]\w*)/, 'class'], [/^\s*(?:public|private|protected|static|final|abstract|synchronized|override|suspend|\s)+[\w<>[\],\s]*?\s([a-z_]\w*)\s*\([^;]*\)\s*(?:throws [\w, ]+)?\{?\s*$/, 'method'], [/^\s*(?:private\s+|public\s+|override\s+|suspend\s+)*fun\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)/, 'function']],
  c: [[/^(?:static\s+|inline\s+|extern\s+)*[A-Za-z_][\w\s*&:<>]*?\b([A-Za-z_]\w*)\s*\([^;]*\)\s*\{?\s*$/, 'function'], [/^\s*(?:typedef\s+)?(?:struct|class|enum|union)\s+([A-Za-z_]\w*)/, 'type'], [/^#define\s+([A-Za-z_]\w*)/, 'macro']],
  cs: [[/^\s*(?:public|private|protected|internal|static|abstract|sealed|partial|\s)*(?:class|interface|enum|struct|record)\s+([A-Za-z_]\w*)/, 'class'], [/^\s*(?:public|private|protected|internal|static|async|override|virtual|\s)+[\w<>[\],\s]*?\s([A-Z]\w*)\s*\([^;]*\)\s*\{?\s*$/, 'method']],
  rb: [[/^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!]?)/, 'function'], [/^\s*(?:class|module)\s+([A-Z]\w*)/, 'class']],
  php: [[/^\s*(?:public|private|protected|static|\s)*function\s+([A-Za-z_]\w*)/, 'function'], [/^\s*(?:abstract\s+|final\s+)?(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/, 'class']],
  swift: [[/^\s*(?:public\s+|private\s+|internal\s+|static\s+|override\s+)*func\s+([A-Za-z_]\w*)/, 'function'], [/^\s*(?:public\s+|final\s+)*(?:class|struct|enum|protocol|extension)\s+([A-Za-z_]\w*)/, 'class']],
  dart: [[/^\s*(?:abstract\s+)?class\s+([A-Za-z_]\w*)/, 'class'], [/^\s*(?:Future<[^>]*>|void|[A-Z]\w*(?:<[^>]*>)?|int|double|bool|String)\s+([a-z_]\w*)\s*\([^;]*\)\s*(?:async\s*)?\{?\s*$/, 'function']],
  md: [[/^#{1,3}\s+(.+?)\s*#*$/, 'heading']],
  sh: [[/^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{/, 'function'], [/^([A-Za-z_][\w-]*):(?!=)/, 'target']],
  css: [[/^\s*(--[\w-]+)\s*:/, 'variable']]
};
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'return', 'catch', 'else', 'do', 'try', 'new', 'sizeof', 'typeof', 'await', 'yield']);

/**
 * Symbols of one source text, by language patterns (no parser). Lines are 1 based.
 * @param {string} text
 * @param {string} lang a key of LANGS
 * @returns {Array<{ name: string, kind: string, line: number }>}
 */
export function extractSymbols(text, lang) {
  const rules = RULES[lang];
  if (!rules) return [];
  const out = [];
  const lines = String(text).split('\n');
  let inBlockComment = false;
  for (let i = 0; i < lines.length && out.length < 2000; i++) {
    const line = lines[i];
    if (line.length > 400) continue;
    if (lang !== 'py' && lang !== 'md' && lang !== 'rb' && lang !== 'sh') {
      if (inBlockComment) { if (line.includes('*/')) inBlockComment = false; continue; }
      if (/^\s*\/\*/.test(line) && !line.includes('*/')) { inBlockComment = true; continue; }
      if (/^\s*(\/\/|\*)/.test(line)) continue;
    }
    for (const [re, kind] of rules) {
      const m = re.exec(line);
      if (m && m[1] && !KEYWORDS.has(m[1])) {
        out.push({ name: m[1].trim(), kind, line: i + 1 });
        break;
      }
    }
  }
  return out;
}

/** Runs a program without a shell; resolves { code, stdout, stderr } (code -1 when it is missing). */
export function runProgram(file, args, { cwd, timeoutMs = 30_000, maxBuffer = 8 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    execFile(file, args, { cwd, timeout: timeoutMs, maxBuffer, windowsHide: true }, (err, stdout, stderr) => {
      if (err && err.code === 'ENOENT') return resolve({ code: -1, stdout: '', stderr: `${file} is not installed` });
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

/**
 * Parses `rg --json` output into hits.
 * @returns {Array<{ path: string, line: number, col: number, text: string }>}
 */
export function parseRipgrepJson(out, limit = 500) {
  const hits = [];
  for (const line of String(out).split('\n')) {
    if (!line.startsWith('{')) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type !== 'match') continue;
    const d = ev.data;
    const text = String(d.lines?.text ?? '').replace(/\r?\n$/, '');
    for (const sm of d.submatches || [{ start: 0 }]) {
      hits.push({ path: String(d.path?.text ?? '').replace(/\\/g, '/').replace(/^\.\//, ''), line: d.line_number, col: (sm.start || 0) + 1, text: text.slice(0, 300) });
      if (hits.length >= limit) return hits;
    }
  }
  return hits;
}

/** True when the file looks like text we should index. */
function indexable(rel, bytes) {
  if (bytes > MAX_SOURCE_BYTES) return false;
  const base = path.basename(rel).toLowerCase();
  if (/\.min\.(js|css)$/.test(base) || base === 'package-lock.json' || base === 'yarn.lock' || base === 'pnpm-lock.yaml') return false;
  return !!languageOf(rel) || TEXT_EXT.has(path.extname(base)) || ['dockerfile', 'makefile', 'license', 'readme'].includes(base);
}

/**
 * Opens and indexes a folder.
 * @param {string} dir absolute folder
 * @param {{ maxFiles?: number, rg?: string | null, run?: typeof runProgram }} [o] rg: path of ripgrep ('rg' by default, null to never use it)
 */
export async function openRepo(dir, o = {}) {
  const root = fs.realpathSync.native(path.resolve(dir));
  if (!fs.statSync(root).isDirectory()) throw Object.assign(new Error('that is a file, not a folder'), { code: 'bad_request' });
  const run = o.run || runProgram;
  const started = Date.now();
  const walked = walkFiles(root, { maxFiles: o.maxFiles ?? MAX_INDEX_FILES });
  /** @type {Map<string, { rel: string, bytes: number, lang: string | null, symbols: Array<{ name: string, kind: string, line: number }> }>} */
  const files = new Map();
  const bm = createIndex();
  let symbolCount = 0;
  for (const f of walked.files) {
    const entry = { rel: f.rel, bytes: f.bytes, lang: languageOf(f.rel), symbols: [] };
    files.set(f.rel, entry);
    bm.add({ id: `p:${f.rel}`, path: f.rel, line: 1, title: f.rel.replace(/[/._-]/g, ' '), text: '' });
    if (!indexable(f.rel, f.bytes)) continue;
    let text;
    try { text = fs.readFileSync(f.abs, 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    if (entry.lang) entry.symbols = extractSymbols(text, entry.lang);
    symbolCount += entry.symbols.length;
    // Chunks of about 60 lines, so an answer can cite path:line.
    const lines = text.split('\n');
    for (let start = 0; start < lines.length && start < 4000; start += 60) {
      const body = lines.slice(start, start + 60).join('\n');
      const syms = entry.symbols.filter((s) => s.line > start && s.line <= start + 60).map((s) => s.name).join(' ');
      bm.add({ id: `c:${f.rel}:${start + 1}`, path: f.rel, line: start + 1, endLine: Math.min(lines.length, start + 60), title: `${f.rel.replace(/[/._-]/g, ' ')} ${syms}`, text: body.slice(0, 6000) });
    }
  }
  const isGit = fs.existsSync(path.join(root, '.git'));
  let rgBin = o.rg === undefined ? 'rg' : o.rg;
  let rgChecked = false;

  const repo = {
    root,
    isGit,
    stats: { files: files.size, symbols: symbolCount, truncated: walked.truncated, ms: Date.now() - started },
    /** Every indexed file path. */
    paths: () => [...files.keys()],
    has: (rel) => files.has(rel),
    file: (rel) => files.get(rel) || null,
    /**
     * The tree as nested nodes, cut at a depth.
     * @returns {{ name: string, dir: true, children: any[] }}
     */
    tree({ depth = 3, under = '' } = {}) {
      const top = { name: under || path.basename(root), dir: true, children: [] };
      const prefix = under ? `${under.replace(/\/+$/, '')}/` : '';
      for (const rel of files.keys()) {
        if (prefix && !rel.startsWith(prefix)) continue;
        const parts = rel.slice(prefix.length).split('/');
        let node = top;
        for (let i = 0; i < parts.length; i++) {
          const last = i === parts.length - 1;
          if (i >= depth) { node.more = (node.more || 0) + 1; break; }
          let child = node.children.find((c) => c.name === parts[i]);
          if (!child) { child = last ? { name: parts[i] } : { name: parts[i], dir: true, children: [] }; node.children.push(child); }
          node = child;
        }
      }
      return top;
    },
    /** The tree as indented text for a prompt. */
    treeText({ depth = 3, max = 300 } = {}) {
      const out = [];
      const walk = (n, ind) => {
        for (const c of n.children || []) {
          if (out.length >= max) return;
          out.push(`${ind}${c.name}${c.dir ? '/' : ''}${c.more ? ` (+${c.more})` : ''}`);
          if (c.dir) walk(c, `${ind}  `);
        }
      };
      walk(repo.tree({ depth }), '');
      if (out.length >= max) out.push(`... (${files.size} files in all)`);
      return out.join('\n');
    },
    /**
     * Symbols by name (exact first, then prefix, then substring), or all symbols of one file.
     * @returns {Array<{ name: string, kind: string, line: number, path: string }>}
     */
    symbols(query = '', { file, limit = 50 } = {}) {
      if (file) return (files.get(file)?.symbols || []).map((s) => ({ ...s, path: file }));
      const q = String(query).toLowerCase();
      const scored = [];
      for (const f of files.values()) {
        for (const s of f.symbols) {
          const n = s.name.toLowerCase();
          const score = n === q ? 3 : n.startsWith(q) ? 2 : q && n.includes(q) ? 1 : 0;
          if (score) scored.push({ score, ...s, path: f.rel });
        }
      }
      scored.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
      return scored.slice(0, limit).map(({ score, ...s }) => s);
    },
    /**
     * Text search: ripgrep when installed, else the JS walker.
     * @returns {Promise<{ engine: 'ripgrep' | 'js', hits: Array<{ path: string, line: number, col: number, text: string }> }>}
     */
    async search(query, { regex = false, caseSensitive = false, glob, limit = 200 } = {}) {
      if (rgBin && !rgChecked) {
        const v = await run(rgBin, ['--version'], { cwd: root, timeoutMs: 5000 });
        rgChecked = true;
        if (v.code !== 0) rgBin = null;
      }
      if (rgBin) {
        const args = ['--json', '--max-count', '50', '--max-filesize', '2M'];
        if (!regex) args.push('--fixed-strings');
        if (!caseSensitive) args.push('--ignore-case');
        if (glob) args.push('--glob', String(glob));
        args.push('--', String(query), '.');
        const r = await run(rgBin, args, { cwd: root, timeoutMs: 30_000 });
        if (r.code === 0 || r.code === 1) return { engine: 'ripgrep', hits: parseRipgrepJson(r.stdout, limit) };
      }
      const re = buildRegex({ query, regex, caseSensitive });
      const hits = [];
      for (const f of walked.files) {
        if (hits.length >= limit) break;
        if (f.bytes > MAX_SOURCE_BYTES) continue;
        if (glob && !globLike(glob, f.rel)) continue;
        let text;
        try { text = fs.readFileSync(f.abs, 'utf8'); } catch { continue; }
        if (text.includes('\0')) continue;
        for (const m of findInText(text, re, limit - hits.length)) hits.push({ path: f.rel, line: m.line, col: m.col, text: m.preview.text });
      }
      return { engine: 'js', hits };
    },
    /**
     * The places most related to a question (paths, symbols and chunks by BM25).
     * @returns {Array<{ path: string, line: number, endLine?: number, score: number }>}
     */
    relevant(question, { limit = 8 } = {}) {
      const seen = new Set();
      const out = [];
      for (const s of repo.symbols(String(question).split(/\W+/).filter((w) => w.length > 3).sort((a, b) => b.length - a.length)[0] || '', { limit: 3 })) {
        const key = `${s.path}:${s.line}`;
        if (!seen.has(key)) { seen.add(key); out.push({ path: s.path, line: s.line, score: 99 }); }
      }
      for (const r of bm.search(question, { limit: limit * 2 })) {
        const key = `${r.item.path}:${r.item.line}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ path: r.item.path, line: r.item.line, endLine: r.item.endLine, score: Math.round(r.score * 100) / 100 });
        if (out.length >= limit) break;
      }
      return out.slice(0, limit);
    },
    /** Reads a file of the project (inside the root only). */
    read(rel, { from = 1, to } = {}) {
      const abs = resolveInside(root, rel);
      const text = fs.readFileSync(abs, 'utf8');
      if (from <= 1 && to === undefined) return text;
      return text.split('\n').slice(Math.max(0, from - 1), to).join('\n');
    }
  };
  return repo;
}

/** The absolute path of a project file, refusing anything outside the root or inside .git. */
export function resolveInside(root, rel) {
  const r = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!r || r.split('/').includes('..')) throw Object.assign(new Error(`not a path inside the project: ${rel}`), { code: 'bad_request' });
  if (r === '.git' || r.startsWith('.git/')) throw Object.assign(new Error('the .git folder is off limits'), { code: 'forbidden' });
  const abs = path.resolve(root, r);
  const back = path.relative(root, abs);
  if (back.startsWith('..') || path.isAbsolute(back)) throw Object.assign(new Error(`not a path inside the project: ${rel}`), { code: 'bad_request' });
  return abs;
}

function globLike(glob, rel) {
  const re = new RegExp(`^${String(glob).split('**').map((p) => p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*')}$`);
  return re.test(rel) || re.test(path.basename(rel));
}

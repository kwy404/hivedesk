// Per-project setup of the coding agent:
// - HIVEDESK.md (or .hivedesk/HIVEDESK.md): project instructions the agent always reads first.
// - Settings kept on this computer (never in the project): commit automatico, push automatico, the
//   branches push may reach, the commands for tests, lint and type checks, trusted hooks.
// - Slash commands: built in ones plus the project's own in .hivedesk/commands/<name>.md.
// - Hooks before and after tools: commands that run around a tool call. Hooks written in the project
//   folder run only after the person trusts them (a cloned repository must not run code by itself).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { projectKey } from './checkpoints.js';

export const INSTRUCTION_FILES = ['HIVEDESK.md', '.hivedesk/HIVEDESK.md', 'hivedesk.md'];
const MAX_INSTRUCTIONS = 24 * 1024;

/**
 * The project instructions, or null.
 * @returns {{ file: string, text: string, truncated: boolean } | null}
 */
export function readInstructions(root) {
  for (const f of INSTRUCTION_FILES) {
    let text;
    try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    return { file: f, text: text.slice(0, MAX_INSTRUCTIONS), truncated: text.length > MAX_INSTRUCTIONS };
  }
  return null;
}

export const DEFAULT_SETTINGS = Object.freeze({
  autoCommit: false,
  autoPush: false,
  // Branches push may reach even when they are the default or protected branch (the person allowed it for this project).
  allowPushTo: [],
  protectedBranches: ['main', 'master', 'develop', 'production', 'release'],
  mode: 'plan',
  checks: null, // { test, lint, typecheck, a11y? } commands; null means detect (a11y is only on when chosen)
  maxFixRounds: 3,
  hooks: [],
  trustedHooksHash: null
});

/**
 * The project settings, kept in <home>/code/projects/<key>.json.
 * @param {{ root: string, home: string }} o
 */
export function projectSettings(o) {
  const file = path.join(o.home, 'code', 'projects', `${projectKey(o.root)}.json`);
  const get = () => {
    try { return { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(file, 'utf8')), root: o.root }; } catch { return { ...DEFAULT_SETTINGS, root: o.root }; }
  };
  return {
    file,
    get,
    patch(p) {
      const cur = get();
      const next = { ...cur };
      for (const k of Object.keys(DEFAULT_SETTINGS)) if (p && k in p) next[k] = clean(k, p[k]);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const { root, ...save } = next;
      fs.writeFileSync(file, JSON.stringify(save, null, 2));
      return { ...next, root };
    }
  };
}

function clean(k, v) {
  if (['autoCommit', 'autoPush'].includes(k)) return !!v;
  if (k === 'allowPushTo' || k === 'protectedBranches') return Array.isArray(v) ? v.map(String).filter(Boolean).slice(0, 50) : [];
  if (k === 'mode') return v === 'act' ? 'act' : 'plan';
  if (k === 'maxFixRounds') return Math.min(10, Math.max(0, Number(v) || 0));
  if (k === 'checks') return v && typeof v === 'object' ? { test: str(v.test), lint: str(v.lint), typecheck: str(v.typecheck), a11y: str(v.a11y), ci: str(v.ci) } : null;
  if (k === 'hooks') return normalizeHooks(v);
  return v ?? null;
}
const str = (x) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 500) : null);

/**
 * The optional accessibility check of a site (the owner's a11ymedic over its HTML pages, serious problems fail),
 * offered when the project has pages; null otherwise. It runs only once the person turns it on (checks.a11y).
 * @returns {string | null}
 */
export function a11yCheckFor(root) {
  const dir = ['dist', 'build', 'out', 'public', '.'].find((d) => fs.existsSync(path.join(root, d, 'index.html')));
  if (!dir) return null;
  return `npx --yes a11ymedic@0.2.0 "${dir === '.' ? '*.html' : `${dir}/**/*.html`}" --fail-on serious`;
}

/**
 * The test, lint and type check commands of a project, from its files.
 * @returns {{ test: string | null, lint: string | null, typecheck: string | null }}
 */
export function detectChecks(root) {
  const has = (f) => fs.existsSync(path.join(root, f));
  const out = { test: null, lint: null, typecheck: null };
  if (has('package.json')) {
    let pkg = {};
    try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { /* broken */ }
    const s = pkg.scripts || {};
    const pm = has('pnpm-lock.yaml') ? 'pnpm' : has('yarn.lock') ? 'yarn' : has('bun.lockb') ? 'bun' : 'npm';
    const runS = (name) => (pm === 'npm' ? (name === 'test' ? 'npm test' : `npm run ${name}`) : `${pm} ${name === 'test' ? 'test' : `run ${name}`}`);
    if (s.test && !/no test specified/.test(s.test)) out.test = runS('test');
    if (s.lint) out.lint = runS('lint');
    if (s.typecheck) out.typecheck = runS('typecheck');
    else if (s['type-check']) out.typecheck = runS('type-check');
    else if (has('tsconfig.json')) out.typecheck = 'npx tsc --noEmit';
  } else if (has('pyproject.toml') || has('setup.py') || has('requirements.txt')) {
    out.test = 'python -m pytest -q';
    const py = has('pyproject.toml') ? fs.readFileSync(path.join(root, 'pyproject.toml'), 'utf8') : '';
    if (/\[tool\.ruff/.test(py)) out.lint = 'python -m ruff check .';
    if (/\[tool\.mypy/.test(py)) out.typecheck = 'python -m mypy .';
  } else if (has('go.mod')) {
    out.test = 'go test ./...';
    out.lint = 'go vet ./...';
  } else if (has('Cargo.toml')) {
    out.test = 'cargo test';
    out.lint = 'cargo clippy';
    out.typecheck = 'cargo check';
  } else if (has('pom.xml')) out.test = 'mvn -q test';
  else if (has('build.gradle') || has('build.gradle.kts')) out.test = 'gradle test';
  return out;
}

/* ---------------------------------------------------------------- hooks */

/**
 * A hook: { when: 'before' | 'after', tools: string[] ('*' for all), command: string, source?: 'project' | 'user' }.
 */
export function normalizeHooks(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 30).map((h) => ({
    when: h?.when === 'after' ? 'after' : 'before',
    tools: Array.isArray(h?.tools) && h.tools.length ? h.tools.map(String).slice(0, 20) : ['*'],
    command: String(h?.command || '').trim().slice(0, 500)
  })).filter((h) => h.command);
}

/** Hooks the project folder defines in .hivedesk/hooks.json, with a hash the person trusts. */
export function projectHooks(root) {
  let raw;
  try { raw = fs.readFileSync(path.join(root, '.hivedesk', 'hooks.json'), 'utf8'); } catch { return { hooks: [], hash: null }; }
  let data;
  try { data = JSON.parse(raw); } catch { return { hooks: [], hash: null, error: '.hivedesk/hooks.json is not valid JSON' }; }
  const hooks = normalizeHooks(Array.isArray(data) ? data : data.hooks);
  return { hooks, hash: crypto.createHash('sha256').update(JSON.stringify(hooks)).digest('hex').slice(0, 24) };
}

/**
 * Every hook that may run: the person's own, plus the project's when their exact content is trusted.
 * @returns {{ hooks: Array<any>, untrusted: Array<any>, hash: string | null }}
 */
export function activeHooks(root, settings) {
  const own = normalizeHooks(settings.hooks).map((h) => ({ ...h, source: 'user' }));
  const p = projectHooks(root);
  const trusted = p.hash && settings.trustedHooksHash === p.hash;
  return { hooks: [...own, ...(trusted ? p.hooks.map((h) => ({ ...h, source: 'project' })) : [])], untrusted: trusted ? [] : p.hooks, hash: p.hash };
}

/**
 * Runs the hooks for one moment of a tool call. A failing before hook blocks the tool.
 * @param {Array<any>} hooks
 * @param {'before' | 'after'} when
 * @param {string} tool
 * @param {(command: string) => Promise<{ exitCode: number | null, stdout: string, stderr: string }>} run
 * @returns {Promise<{ blocked: boolean, output: string, ran: number }>}
 */
export async function runHooks(hooks, when, tool, run) {
  let output = '';
  let ran = 0;
  for (const h of hooks) {
    if (h.when !== when || !(h.tools.includes('*') || h.tools.includes(tool))) continue;
    ran++;
    let r;
    try { r = await run(h.command); } catch (err) { r = { exitCode: 1, stdout: '', stderr: String(err.message || err) }; }
    const text = `${r.stdout || ''}${r.stderr || ''}`.trim().slice(-2000);
    output += `[hook ${when} ${tool}: ${h.command} -> exit ${r.exitCode}]${text ? `\n${text}` : ''}\n`;
    if (when === 'before' && r.exitCode !== 0) return { blocked: true, output, ran };
  }
  return { blocked: false, output, ran };
}

/* ---------------------------------------------------------------- slash commands */

export const BUILTIN_COMMANDS = Object.freeze({
  help: 'list the commands',
  plan: 'switch to plan mode: show a plan first and wait for approval',
  act: 'switch to act mode: make the changes right away',
  ask: 'answer a question about the code without changing anything',
  explore: 'map the project: structure, entry points, how to run and test it',
  review: 'review the pending changes or the last commit and list problems',
  test: 'run the tests, lint and type checks, and fix failures in a loop',
  diff: 'show the pending changes',
  accept: 'accept every pending change',
  reject: 'reject every pending change',
  undo: 'undo the last step (or a checkpoint id)',
  checkpoints: 'list the checkpoints',
  status: 'git status and branch',
  branch: 'create and switch to a branch',
  commit: 'commit the changes with a generated message',
  push: 'push the current branch (never forced)',
  pr: 'open a pull request for this branch with a generated title and description',
  ci: 'watch CI on the pull request and fix failures (without a pull request: the local CI command, checks.ci)',
  watch: 'run a CI-like command (or checks.ci) and fix the code until it passes, then commit when commit automatico is on',
  comments: 'answer the review comments on the pull request',
  tasks: 'list background tasks',
  init: 'write a HIVEDESK.md with the project instructions',
  settings: 'show or change commit automatico and push automatico'
});

/** The project's own commands from .hivedesk/commands/*.md (the file text is the prompt; $ARGUMENTS is replaced). */
export function customCommands(root) {
  const dir = path.join(root, '.hivedesk', 'commands');
  const out = {};
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')); } catch { return out; }
  for (const n of names.slice(0, 100)) {
    const name = n.slice(0, -3).toLowerCase();
    if (!/^[a-z][a-z0-9-]{0,30}$/.test(name) || name in BUILTIN_COMMANDS) continue;
    try {
      const text = fs.readFileSync(path.join(dir, n), 'utf8').slice(0, 8000);
      const first = text.split('\n').find((l) => l.trim()) || name;
      out[name] = { summary: first.replace(/^#+\s*/, '').slice(0, 100), prompt: text };
    } catch { /* unreadable */ }
  }
  return out;
}

/**
 * Parses a line typed by the person.
 * @returns {{ kind: 'command', name: string, args: string, custom?: { prompt: string } } | { kind: 'text', text: string } | { kind: 'unknown', name: string }}
 */
export function parseSlash(line, custom = {}) {
  const t = String(line || '').trim();
  const m = /^\/([a-z][a-z0-9-]*)\b\s*([\s\S]*)$/i.exec(t);
  if (!m) return { kind: 'text', text: t };
  const name = m[1].toLowerCase();
  if (name in BUILTIN_COMMANDS) return { kind: 'command', name, args: m[2].trim() };
  if (custom[name]) return { kind: 'command', name, args: m[2].trim(), custom: { prompt: custom[name].prompt.split('$ARGUMENTS').join(m[2].trim()) } };
  return { kind: 'unknown', name };
}

// The stack step of a developer job (called from the domain step, src/crew/domains/flow.js, through
// hive.stackStep): when the request names a stack (or the project already has one), the crew
//   1. checks the toolchains the stack needs and says plainly what is missing, with install guidance;
//   2. researches first: the latest stable versions in the registries and the official docs (src/research/);
//   3. scaffolds an empty project with the official CLI in the developer terminal, its version pinned;
//   4. pins the manifest to the verified versions and hands the planner and the workers the recipe:
//      layout, commands (install, build, test, prove it compiles), versions with sources and current practices.
// Nothing is silent: a CLI that fails is reported and the crew writes the files by hand from the recipe.
import { detectStack } from './detect.js';
import { testCommand, devCommand, verifyCommands } from './recipes.js';
import { detectToolchains, missingFor } from './toolchains.js';
import { research, researchNotes, versionsOf, pinPackageJson, pinRequirements } from '../research/index.js';
import { stackText } from './text.js';
import { ownerOptions, ownerNotes } from './owner.js';

/**
 * @typedef {{
 *   hive: any, cache?: import('../research/cache.js').ResearchCache, fetch?: Function, read?: Function,
 *   platform?: string, toolRunner?: Function, toolchains?: (ids: string[]) => any[], online?: () => boolean,
 *   live?: (type: string, data: any) => void
 * }} StepCtx
 */

function pythonOf(detected) {
  return detected.find((d) => d.id === 'python' && d.found)?.command || (process.platform === 'win32' ? 'python' : 'python3');
}

/** Says a line in the job's language (crew chat, with its i18n key). */
function sayLine(hive, job, from, key, params, english) {
  const lang = job.lang || 'en';
  hive.chat(from, stackText(lang, key, params, english), undefined, 'general', job.id, { i18n: { key, params } });
}

const fill = (s, p) => String(s).replace(/\{(\w+)\}/g, (_, k) => (p[k] ?? `{${k}}`));

/**
 * Runs the stack step. Returns null when the job names no stack (the domain defaults stay).
 * @param {StepCtx} ctx
 * @param {{ job: any, run: any, domain: string, files: string[], signal?: AbortSignal }} a
 * @returns {Promise<null | { recipe: string | null, label: string, replaces: boolean, notes: string[], scaffolded: string[], missing: any[], research: any, test: string, verify: string[] }>}
 */
export async function stackStep(ctx, { job, run, files, signal }) {
  const { hive } = ctx;
  const ws = hive.toolbox.ws;
  const read = (p) => { try { return ws.read(p); } catch { return null; } };
  const det = detectStack({ text: `${job.request} ${job.brief || ''}`, files, read });
  // The owner's libraries the request names (used) or that fit it (offered beside the official choice).
  const owner = ownerNotes(ownerOptions({ text: `${job.request} ${job.brief || ''}`, recipe: det.recipe?.id || null, addons: det.addons.map((a) => a.id) }));
  if (!det.recipe && !det.addons.length) {
    return owner.length ? { recipe: null, label: '', replaces: false, notes: owner, scaffolded: [], missing: [], research: null, test: '', verify: [] } : null;
  }
  const recipe = det.recipe;
  const all = [recipe, ...det.addons].filter(Boolean);
  const from = 'mel';
  const live = ctx.live || ((t, d) => { try { hive.bus.live(t, { jobId: job.id, ...d }); } catch { /* no listeners */ } });
  const label = all.map((r) => r.label).join(' + ');
  sayLine(hive, job, from, 'stacks.say.picked', { label }, fill('Stack: {label}. First I check the tools on this computer and the current versions and docs.', { label }));

  // 1. Toolchains.
  const ids = [...new Set(all.flatMap((r) => r.toolchains))];
  const detected = (ctx.toolchains ? ctx.toolchains(ids) : detectToolchains(ids, { runner: ctx.toolRunner })) || [];
  const platform = ctx.platform || process.platform;
  const missing = all.flatMap((r) => missingFor(r, detected, platform)).filter((m, i, arr) => arr.findIndex((x) => x.id === m.id) === i);
  live('stacks.toolchains', { detected, missing: missing.map((m) => ({ id: m.id, label: m.guide.label, found: m.found, version: m.version, min: m.min, guide: m.guide })) });
  for (const m of missing) {
    const g = m.guide;
    const params = { tool: g.label, why: m.why || '', version: m.version || '', min: m.min || '', url: g.url, command: g.command || '' };
    if (m.found) sayLine(hive, job, from, 'stacks.say.tooOld', params, fill('{tool} {version} is older than {min}, which this stack needs. Update it: {url}', params));
    else if (g.oneClick) sayLine(hive, job, from, 'stacks.say.missingOneClick', params, fill('{tool} is not installed ({why}). Install it with one click in Developer tools, or run: {command}. Official page: {url}', params));
    else sayLine(hive, job, from, 'stacks.say.missing', params, fill('{tool} is not installed ({why}). Install it from {url}{command}', { ...params, command: g.command ? ` or with: ${g.command}` : '' }));
  }
  const ctxRun = { platform, python: pythonOf(detected) };

  // 2. Research first.
  const packages = all.flatMap((r) => r.packages);
  const docs = [...new Set(all.flatMap((r) => r.docs))];
  const online = ctx.online ? ctx.online() : true;
  live('stacks.research', { phase: 'start', packages: packages.length, docs: docs.length });
  const res = await research({
    packages, docs, cache: ctx.cache, fetch: ctx.fetch, read: ctx.read, signal, online,
    onProgress: (p) => live('stacks.research', { phase: 'progress', ...p })
  });
  live('stacks.research', { phase: 'done', at: res.at, online: res.online, found: res.found.map((f) => ({ ecosystem: f.ecosystem, name: f.name, version: f.version, from: f.from, source: f.source, checkedAt: f.checkedAt })), docs: res.docs.map((d) => ({ id: d.id, url: d.url, checkedAt: d.checkedAt, from: d.from })), failed: res.failed });
  const verified = res.found.filter((f) => f.from === 'registry' || f.from === 'cache');
  const shown = res.found.slice(0, 8).map((f) => `${f.name} ${f.version}`).join(', ');
  if (res.found.length) {
    if (verified.length === res.found.length) sayLine(hive, job, from, 'stacks.say.researched', { count: verified.length, list: shown, docs: res.docs.length }, fill('Checked {count} package versions in the official registries ({list}) and {docs} official docs pages; the crew pins these versions.', { count: verified.length, list: shown, docs: res.docs.length }));
    else sayLine(hive, job, from, 'stacks.say.researchedOffline', { count: verified.length, total: res.found.length, list: shown }, fill('Only {count} of {total} versions could be checked online now; the others come from the last known list ({list}). Check again when you are online.', { count: verified.length, total: res.found.length, list: shown }));
  }
  if (signal?.aborted) return null;

  // 3. Scaffold an empty project with the official CLI.
  const scaffolded = [];
  const v = versionsOf(res);
  const worker = 'dev';
  let cliFailed = null;
  let ran = false;
  const blockedTools = new Set(missing.map((m) => m.id));
  const canRun = typeof hive.toolbox.devTerminal === 'function' ? hive.toolbox.devTerminal({ jobId: job.id }) : false;
  // HiveDesk's own notes (.hivedesk/: research cache, long project board) do not make a project.
  const fresh = !files.some((f) => !/^\.hivedesk\//.test(f));
  if (fresh && canRun) {
    for (const r of all) {
      if (r.toolchains.some((t) => blockedTools.has(t))) continue;
      const commands = r.scaffold ? r.scaffold(v, ctxRun) : [];
      if (commands.length && r.cli) sayLine(hive, job, worker, 'stacks.say.scaffold', { cli: r.cli, version: v('npm', r.cli) === 'latest' ? '' : v('npm', r.cli) }, fill('Creating the project with the official {cli} {version} in the terminal.', { cli: r.cli, version: v('npm', r.cli) === 'latest' ? '' : v('npm', r.cli) }));
      for (const command of commands) {
        if (signal?.aborted) return null;
        ran = true;
        const out = await hive.toolbox.execute('run', { command }, { jobId: job.id, workerId: worker, signal, preexisting: new Set() });
        const exit = /^exit code (\d+)/.exec(String(out.result || ''));
        if (!out.ok || (exit && exit[1] !== '0')) {
          cliFailed = { command, error: String(out.error || out.result || '').split('\n').slice(-4).join(' ').slice(0, 300) };
          break;
        }
      }
      if (cliFailed) break;
      for (const f of r.files ? r.files(v, ctxRun) : []) {
        if (ws.exists(f.path) && !f.replace) continue;
        const { before, after } = ws.write(f.path, f.content);
        if (before !== after) { hive.toolbox.fileEvent(f.path, before, after, { jobId: job.id, workerId: worker }); scaffolded.push(f.path); }
      }
      if (r.scripts || r.module) mergeScripts(hive, ws, job, worker, r, scaffolded);
    }
    if (cliFailed) sayLine(hive, job, worker, 'stacks.say.cliFailed', cliFailed, fill('The command "{command}" did not work ({error}). The crew writes the project files by hand following the same recipe and versions.', cliFailed));
  }
  // 4. Pin the manifests to the verified versions (a new project) or report what is behind (an existing one).
  const outdated = pinManifests(hive, ws, job, worker, res, { write: fresh, scaffolded });
  if (outdated.length) sayLine(hive, job, from, 'stacks.say.outdated', { list: outdated.slice(0, 6).map((o) => `${o.name} ${o.have} (now ${o.latest})`).join(', ') }, fill('This project uses older major versions: {list}. I keep them unless you ask to upgrade, since a major upgrade can need code changes.', { list: outdated.slice(0, 6).map((o) => `${o.name} ${o.have} (now ${o.latest})`).join(', ') }));

  const notes = [...recipeNotes(all, { ctx: ctxRun, research: res, docs, missing, cliFailed, scaffolded: ran && !cliFailed, existing: det.source === 'files' }), ...owner];
  const test = testCommand(recipe, ctxRun);
  const verify = all.flatMap((r) => verifyCommands(r, ctxRun));
  if (run) run.stack = { recipe: recipe?.id || null, addons: det.addons.map((a) => a.id), test, verify, dev: devCommand(recipe, ctxRun) };
  for (const r of all) if (r.honest) sayLine(hive, job, from, `stacks.honest.${r.id}`, {}, r.honest);
  return {
    recipe: recipe?.id || det.addons[0].id, label, replaces: !!recipe, notes, scaffolded, missing: missing.map((m) => m.id), research: res, test, verify
  };
}

function mergeScripts(hive, ws, job, worker, r, scaffolded) {
  if (!ws.exists('package.json')) return;
  let pkg;
  const before = ws.read('package.json');
  try { pkg = JSON.parse(before); } catch { return; }
  if (r.module) pkg.type = 'module';
  pkg.scripts = { ...(pkg.scripts || {}), ...(r.scripts || {}) };
  const text = `${JSON.stringify(pkg, null, 2)}\n`;
  if (text === before) return;
  const w = ws.write('package.json', text);
  hive.toolbox.fileEvent('package.json', w.before, w.after, { jobId: job.id, workerId: worker });
  if (!scaffolded.includes('package.json')) scaffolded.push('package.json');
}

function pinManifests(hive, ws, job, worker, res, { write }) {
  const outdated = [];
  const pins = [['package.json', pinPackageJson], ['requirements.txt', pinRequirements]];
  for (const [file, pin] of pins) {
    if (!ws.exists(file)) continue;
    let r;
    try { r = pin(ws.read(file), res.found, { upgrade: false }); } catch { continue; }
    outdated.push(...r.outdated);
    if (write && r.changed.length) {
      const w = ws.write(file, r.text);
      hive.toolbox.fileEvent(file, w.before, w.after, { jobId: job.id, workerId: worker });
    }
  }
  return outdated;
}

/**
 * The planner and worker notes of the stack.
 * @returns {string[]}
 */
export function recipeNotes(all, { ctx, research: res, docs, missing = [], cliFailed = null, scaffolded = false, existing = false }) {
  const main = all.find((r) => !r.addon) || all[0];
  const out = [`This is a ${main.label} project${all.length > 1 ? ` with ${all.filter((r) => r !== main).map((r) => r.label).join(', ')}` : ''}. Use this stack, not plain HTML.`];
  if (existing) out.push('The project already exists: keep its structure and its versions, change only what the request needs.');
  else if (scaffolded) out.push(`The project was just created with the official ${main.cli || 'setup'} commands: edit those files for the request, do not start over and do not delete them.`);
  else if (cliFailed) out.push(`The official setup command failed (${cliFailed.command}); create the project files by hand with the same layout, versions and scripts.`);
  for (const r of all) out.push(...r.guidance);
  const cmd = [];
  const test = testCommand(main, ctx);
  if (main.install) cmd.push(`install: ${main.install}`);
  if (main.build) cmd.push(`build: ${main.build}`);
  if (test) cmd.push(`test: ${test}`);
  const dev = devCommand(main, ctx);
  if (dev) cmd.push(`dev server (start_server): ${dev}`);
  if (cmd.length) out.push(`Commands: ${cmd.join('; ')}.`);
  const verify = all.flatMap((r) => verifyCommands(r, ctx));
  if (verify.length) out.push(`Before finishing, run ${verify.map((c) => `"${c}"`).join(' and ')} and fix every error until they pass.`);
  out.push('Write tests for each module as you build it and run them.');
  out.push(...researchNotes(res, { docs }));
  for (const m of missing) out.push(`${m.guide?.label || m.id} is not available on this computer: do not run commands that need it; write the files so they work once it is installed.`);
  return out;
}

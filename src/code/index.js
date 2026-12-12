// Engine plug-in of the coding agent on existing projects (src/code/): one session per opened folder,
// the commands the window uses, and live frames while the agent works. Every command is for the
// person at this computer only (peers never reach it).
//
// Commands (all take { root } except code.tasks, code.task, code.task.stop and code.answer):
//   code.open { root }                         -> { root, stats, instructions, settings, git, checks }
//   code.close { root }                        -> { closed }
//   code.run { root, line, background?, live? } -> { kind, text, data }   (slash commands and plain requests)
//   code.tree { root, depth?, under? }         -> tree node { name, path, dir, children }
//   code.search { root, query, regex?, glob? } -> { hits: [{ path, line, text }], engine }
//   code.symbols { root, query?, file? }       -> { symbols: [{ name, kind, path, line }] }
//   code.read { root, path, from?, to? }       -> { path, text }
//   code.write { root, path, text, review? }   -> { path, bytes, checkpoint } the person's edit, saved with a checkpoint
//                                                (review: true proposes it in the change set instead: code.changes shows it)
//   code.exec { root, command }                -> { command, exitCode, stdout, stderr, refused, timedOut, ms } (the window's Run;
//                                                output also as code.event output frames; code.stop ends it)
//   code.ask { root, question }                -> { answer, sources }
//   code.plan { root, task }                   -> plan { task, summary, steps, state }
//   code.plan.edit { root, summary?, steps? }  -> plan
//   code.act { root, task?, approved?, live?, background? } -> act result or { taskId }
//   code.stop { root }                         -> { stopped }
//   code.changes { root }                      -> change set view { id, title, applied, files: [{ path, kind, hunks, added, removed, patch }] }
//   code.decide { root, file, hunk?, decision } -> file view   (decision: accept | reject | pending)
//   code.apply { root }                        -> { written, deleted, skipped, checkpoint }
//   code.checkpoints { root }                  -> { checkpoints: [{ id, label, at, files }] }
//   code.undo { root, id? }                    -> { restored, removed, redo, checkpoint }
//   code.git.status / code.git.commit { message? } / code.git.branch { name } / code.git.push / code.git.pr { task? }
//   code.settings { root, patch? }             -> settings
//   code.tasks {} / code.task { id } / code.task.stop { id }
//   code.answer { id, yes }                    -> { ok }  (the answer to a code.confirm frame)
//   code.longrun.start { root, request, replace? } -> long project view (src/longrun: plan, board, works in the background)
//   code.longrun.status / code.longrun.pause / code.longrun.resume / code.longrun.stop { root } -> long project view
// Live frames: code.event { root, ...event } (indexed, thinking, step, result, change, command, output,
// checks, fix, plan, act, subagent, git, hook), code.task { task }, code.confirm { id, root, kind, text },
// code.longrun { root, status, counts, current, milestones, log } after every change of a long project.
import fs from 'node:fs';
import path from 'node:path';
import { createSession } from './agent.js';
import { createController } from './commands.js';
import { createTaskManager } from './tasks.js';
import { readInstructions, detectChecks } from './project.js';
import { resolveInside } from './repo.js';
import { createLongRun } from '../longrun/index.js';
import { checkContent } from '../policy/content.js';
import { availableMemory } from '../brain/hardware.js';

const WORKER = 'code';
const CONFIRM_MS = 5 * 60_000;
const MAX_WRITE = 4 * 1024 * 1024;
const MAX_OUTPUT = 64 * 1024;
const tail = (s) => { const t = String(s || ''); return t.length > MAX_OUTPUT ? t.slice(t.length - MAX_OUTPUT) : t; };

const fail = (code, message) => Object.assign(new Error(message), { code });

/**
 * The model call a session uses, through the scheduler queue.
 * @param {{ turn: Function }} scheduler
 */
export function schedulerChat(scheduler) {
  return (messages, options = {}) => {
    const { signal, ...rest } = options;
    return scheduler.turn({ workerId: WORKER, messages, options: rest, signal, noRetry: false });
  };
}

/**
 * @param {{ bus: any, scheduler?: any, server: { command: Function, route?: Function }, config: { home: string, dir?: string },
 *           chat?: Function, mcp?: any, runCommand?: Function }} ctx
 */
export default function codePlugin(ctx) {
  const { bus, server, config } = ctx;
  const chat = ctx.chat || schedulerChat(ctx.scheduler);
  const live = (type, data) => { try { bus?.live?.(type, data); } catch { /* no window */ } };
  const tasks = createTaskManager({ home: config.home, onChange: (task) => live('code.task', { task }) });
  /** @type {Map<string, { session: any, controller: any, ctrl: AbortController | null }>} */
  const open = new Map();
  const pending = new Map();
  let confirmSeq = 0;
  let mcpTools = null;

  async function mcpToolset() {
    if (mcpTools !== null || !ctx.mcp?.listEnabledTools) return mcpTools || undefined;
    try {
      const { createLiveMcpToolset } = await import('../mcp/chat-tools.js');
      mcpTools = createLiveMcpToolset({ mcp: ctx.mcp, confirm: (req) => ask('mcp', null, `${req?.title || req?.tool || 'An MCP tool'} wants to run.`) });
    } catch { mcpTools = false; }
    return mcpTools || undefined;
  }

  /** Asks the person in the window; no answer in five minutes counts as no. */
  function ask(kind, root, text) {
    const id = `cf_${(++confirmSeq).toString(36)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { pending.delete(id); resolve(false); }, CONFIRM_MS);
      timer.unref?.();
      pending.set(id, (yes) => { clearTimeout(timer); pending.delete(id); resolve(!!yes); });
      live('code.confirm', { id, root, kind, text });
    });
  }

  function rootOf(d) {
    const raw = String(d?.root || config.dir || '').trim();
    if (!raw) throw fail('bad_request', 'root is required');
    let root;
    try { root = fs.realpathSync.native(path.resolve(raw)); } catch { throw fail('not_found', `${raw} does not exist`); }
    if (!fs.statSync(root).isDirectory()) throw fail('bad_request', `${raw} is not a folder`);
    return root;
  }

  /** The long project runner of a folder (made on first use; a project left running before a restart waits as interrupted). */
  function longrunOf(e) {
    if (!e.longrun) {
      const root = e.session.root;
      e.longrun = createLongRun({
        root,
        chat,
        act: (task, { signal }) => e.session.act(task, { signal, live: true }),
        live: (v) => live('code.longrun', { root, ...v })
      });
    }
    return e.longrun;
  }

  async function entry(d) {
    const root = rootOf(d);
    let e = open.get(root);
    if (!e) {
      const session = await createSession({
        root, home: config.home, chat, mcp: await mcpToolset(), runCommand: ctx.runCommand, freeRam: () => availableMemory(),
        onEvent: (ev) => live('code.event', { root, ...ev }),
        allowOutside: (command, reasons) => ask('command', root, `Run "${command}"? It reaches outside the project: ${reasons.join('; ')}.`)
      });
      e = { session, controller: createController({ session, tasks }), ctrl: null };
      open.set(root, e);
    }
    return e;
  }

  const policy = (text) => {
    const c = checkContent(String(text || ''), { kind: 'text' });
    if (c.blocked) throw Object.assign(fail('refused', c.message), { rule: c.rule });
  };

  /** A foreground act that the stop command can end. */
  async function foreground(e, fn) {
    e.ctrl?.abort();
    const ctrl = new AbortController();
    e.ctrl = ctrl;
    try { return await fn(ctrl.signal); } finally { if (e.ctrl === ctrl) e.ctrl = null; }
  }

  const cmd = (type, fn) => server.command(type, async (d, client, c) => {
    const kind = c?.origin?.kind || 'user';
    if (kind !== 'user') throw fail('forbidden', `${type} is for the person at this computer`);
    return fn(d && typeof d === 'object' ? d : {});
  }, { local: true });

  cmd('code.open', async (d) => {
    const e = await entry(d);
    const s = e.session;
    const repo = await s.index({ refresh: !!d.refresh });
    let git = null;
    try { git = await s.gitflow.status(); } catch { git = { isRepo: false }; }
    const ins = readInstructions(s.root);
    const longrun = fs.existsSync(path.join(s.root, '.hivedesk', 'longrun', 'state.json')) ? longrunOf(e).status() : null;
    return { root: s.root, name: path.basename(s.root), longrun, stats: repo.stats, instructions: ins ? { file: ins.file, truncated: ins.truncated } : null, settings: s.settings.get(), git, checks: s.settings.get().checks || detectChecks(s.root) };
  });
  cmd('code.close', (d) => {
    const root = rootOf(d);
    const e = open.get(root);
    e?.ctrl?.abort();
    if (e?.longrun?.running) return { closed: false, reason: 'a long project is being built here' };
    return { closed: open.delete(root) };
  });
  cmd('code.run', async (d) => {
    const e = await entry(d);
    policy(d.line);
    e.live = null; // the controller knows whether its last act wrote as it went
    if (d.background) return e.controller.run(String(d.line || ''), { background: true, live: d.live !== false });
    return foreground(e, (signal) => e.controller.run(String(d.line || ''), { live: d.live !== false, signal }));
  });
  cmd('code.tree', async (d) => (await (await entry(d)).session.index()).tree({ depth: Math.min(8, Number(d.depth) || 3), under: String(d.under || '') }));
  cmd('code.search', async (d) => {
    const r = await (await entry(d)).session.index();
    if (!String(d.query || '').trim()) throw fail('bad_request', 'query is required');
    return r.search(String(d.query), { regex: !!d.regex, caseSensitive: !!d.caseSensitive, glob: d.glob ? String(d.glob) : undefined, limit: Math.min(500, Number(d.limit) || 200) });
  });
  cmd('code.symbols', async (d) => {
    const r = await (await entry(d)).session.index();
    return { symbols: d.file ? r.symbols('', { file: String(d.file) }) : r.symbols(String(d.query || ''), { limit: Math.min(200, Number(d.limit) || 50) }) };
  });
  cmd('code.read', async (d) => {
    const r = await (await entry(d)).session.index();
    return { path: String(d.path || ''), text: r.read(String(d.path || ''), { from: Number(d.from) || 1, to: Number(d.to) || undefined }) };
  });
  cmd('code.write', async (d) => {
    const e = await entry(d);
    const s = e.session;
    const rel = String(d.path || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (!rel) throw fail('bad_request', 'path is required');
    if (typeof d.text !== 'string') throw fail('bad_request', 'text is required');
    if (Buffer.byteLength(d.text) > MAX_WRITE) throw fail('too_large', 'the file is too large to save from the window');
    const abs = resolveInside(s.root, rel);
    if (d.review) {
      e.live = false;
      const file = s.changes.propose(rel, d.text);
      live('code.event', { root: s.root, at: Date.now(), type: 'change', path: rel, file: file ? { path: rel, added: file.added, removed: file.removed } : null });
      return { path: rel, review: true, file };
    }
    const existed = fs.existsSync(abs);
    const ck = await s.checkpoints.create([rel], { label: `edit ${rel}` });
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, d.text);
    if (!existed) s.invalidate();
    live('code.event', { root: s.root, at: Date.now(), type: 'saved', path: rel });
    return { path: rel, bytes: Buffer.byteLength(d.text), checkpoint: ck.id, created: !existed };
  });
  cmd('code.exec', async (d) => {
    const e = await entry(d);
    const command = String(d.command || '').trim();
    if (!command) throw fail('bad_request', 'command is required');
    return foreground(e, async (signal) => {
      const t0 = Date.now();
      const r = await e.session.exec(command, { signal });
      e.session.invalidate();
      return { command, exitCode: r.exitCode ?? null, stdout: tail(r.stdout), stderr: tail(r.stderr || r.error), refused: !!r.refused, timedOut: !!r.timedOut, background: !!r.background, url: r.url || null, ms: r.ms ?? Date.now() - t0 };
    });
  });
  cmd('code.ask', async (d) => {
    const e = await entry(d);
    policy(d.question);
    return foreground(e, (signal) => e.session.ask(String(d.question || ''), { signal }));
  });
  cmd('code.plan', async (d) => {
    const e = await entry(d);
    policy(d.task);
    return foreground(e, (signal) => e.session.makePlan(String(d.task || ''), { signal }));
  });
  cmd('code.plan.edit', async (d) => (await entry(d)).session.editPlan({ summary: d.summary, steps: d.steps }));
  cmd('code.act', async (d) => {
    const e = await entry(d);
    const s = e.session;
    const plan = d.approved ? s.plan : null;
    if (d.approved && !plan) throw fail('not_found', 'there is no plan to approve');
    const task = plan ? plan.task : String(d.task || '');
    if (!task.trim()) throw fail('bad_request', 'task is required');
    policy(task);
    // Whether the changes are on disk already (live) or kept for review decides what a reject does.
    e.live = d.live !== false;
    const run = (signal) => s.act(task, { signal, live: d.live !== false, approvedPlan: plan || undefined });
    if (d.background) return { taskId: tasks.start('act', task, ({ signal }) => run(signal), { root: s.root }) };
    return foreground(e, run);
  });
  cmd('code.stop', (d) => {
    const e = open.get(rootOf(d));
    if (!e?.ctrl) return { stopped: false };
    e.ctrl.abort();
    return { stopped: true };
  });
  cmd('code.changes', async (d) => (await entry(d)).session.changes.view());
  cmd('code.decide', async (d) => {
    const e = await entry(d);
    const decision = String(d.decision || '');
    const hunk = d.hunk === undefined || d.hunk === null ? null : Number(d.hunk);
    const live = (typeof e.live === 'boolean' ? e.live : e.controller.live) || !!e.session.changes.view().applied;
    return e.session.decide(String(d.file || ''), hunk, decision, { live });
  });
  cmd('code.apply', async (d) => (await entry(d)).session.applyReviewed());
  cmd('code.checkpoints', async (d) => ({ checkpoints: (await entry(d)).session.checkpoints.list() }));
  cmd('code.undo', async (d) => (await entry(d)).session.undo(d.id ? String(d.id) : undefined));
  cmd('code.git.status', async (d) => (await entry(d)).session.gitflow.status());
  cmd('code.git.commit', async (d) => (await entry(d)).session.gitflow.commit({ message: d.message ? String(d.message) : undefined, task: d.task }));
  cmd('code.git.branch', async (d) => (await entry(d)).session.gitflow.branch(String(d.name || '')));
  cmd('code.git.push', async (d) => (await entry(d)).session.gitflow.push());
  cmd('code.git.pr', async (d) => {
    const s = (await entry(d)).session;
    return s.gitflow.openPr({ task: d.task || s.plan?.task });
  });
  cmd('code.settings', async (d) => {
    const s = (await entry(d)).session;
    return d.patch && typeof d.patch === 'object' ? s.settings.patch(d.patch) : s.settings.get();
  });
  cmd('code.longrun.start', async (d) => {
    const e = await entry(d);
    policy(d.request);
    return longrunOf(e).start({ request: String(d.request || ''), replace: !!d.replace, stack: d.stack && typeof d.stack === 'object' ? d.stack : undefined });
  });
  cmd('code.longrun.status', async (d) => longrunOf(await entry(d)).status());
  cmd('code.longrun.pause', async (d) => longrunOf(await entry(d)).pause('person'));
  cmd('code.longrun.resume', async (d) => longrunOf(await entry(d)).resume());
  cmd('code.longrun.stop', async (d) => longrunOf(await entry(d)).stop());
  cmd('code.tasks', () => ({ tasks: tasks.list() }));
  cmd('code.task', (d) => {
    const t = tasks.get(String(d.id || ''));
    if (!t) throw fail('not_found', 'no such task');
    return t;
  });
  cmd('code.task.stop', (d) => ({ stopped: tasks.stop(String(d.id || '')) }));
  cmd('code.answer', (d) => {
    const fn = pending.get(String(d.id || ''));
    if (!fn) throw fail('not_found', 'that question was already answered or expired');
    fn(!!d.yes);
    return { ok: true };
  });

  return {
    tasks,
    sessions: open,
    close() {
      for (const e of open.values()) { e.ctrl?.abort(); e.longrun?.close(); }
      for (const fn of pending.values()) fn(false);
      open.clear();
      tasks.close();
    }
  };
}

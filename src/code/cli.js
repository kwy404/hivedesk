// `hivedesk code`: the coding agent in the terminal only, without the window. It works on the folder
// it is started in (or --dir): plain requests, slash commands (/help lists them), plan mode and act
// mode, review of changes, undo, git, pull requests and background tasks, through the same controller
// the window uses (src/code/commands.js).
//
// Where the model comes from: when an engine is already running on this machine, the requests go to it
// (so a second model is never loaded); otherwise a headless engine starts in this process for the
// session and stops when it ends.
//
//   hivedesk code                       interactive session (type /exit or press Ctrl+D to leave)
//   hivedesk code "fix the failing test" one request, then exit (exit code 1 when it failed)
//   hivedesk code --plan "add dark mode" only show the plan
//   hivedesk code --json "..."           print the result as JSON
import path from 'node:path';
import readline from 'node:readline';
import { createSession } from './agent.js';
import { createController } from './commands.js';
import { createTaskManager } from './tasks.js';
import { schedulerChat } from './index.js';
import { checkContent } from '../policy/content.js';

const short = (s, n = 160) => {
  const one = String(s ?? '').replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n - 3)}...` : one;
};

/**
 * One terminal line for a live event of the session, or null when it is not worth a line.
 * @param {any} ev
 * @returns {string | null}
 */
export function formatEvent(ev) {
  if (!ev || typeof ev !== 'object') return null;
  const who = ev.role && ev.role !== 'main' ? `[${ev.role}] ` : '';
  switch (ev.type) {
    case 'indexed': return `  indexed ${ev.stats?.files ?? 0} files, ${ev.stats?.symbols ?? 0} symbols`;
    case 'plan': return null;
    case 'act': return `  working on: ${short(ev.task, 120)}`;
    case 'step': return `  ${who}${ev.tool}${ev.args ? ` ${short(typeof ev.args === 'string' ? ev.args : JSON.stringify(ev.args), 100)}` : ''}${ev.thought ? `  (${short(ev.thought, 80)})` : ''}`;
    case 'result': return ev.error ? `  ${who}${ev.tool} failed: ${short(ev.text, 200)}` : null;
    case 'change': return ev.file ? `  changed ${ev.file.path} (+${ev.file.added} -${ev.file.removed})` : `  changed ${ev.path}`;
    case 'command': return `  $ ${short(ev.command, 200)}`;
    case 'output': return null;
    case 'checks': return `  checks ${ev.ok ? 'passing' : 'failing'}: ${(ev.results || []).map((r) => `${r.kind} ${r.ok ? 'ok' : 'failed'}`).join(', ')}`;
    case 'fix': return `  fixing the failures, round ${ev.round}`;
    case 'subagent': return ev.phase === 'start' ? `  sub-agent ${ev.role} started: ${short(ev.task, 100)}` : `  sub-agent ${ev.role} finished`;
    case 'git': {
      const out = [];
      if (ev.committed) out.push(`  committed ${String(ev.committed.sha).slice(0, 8)}: ${ev.committed.message}`);
      if (ev.pushed) out.push(ev.pushed.pushed ? `  pushed to ${ev.pushed.remote}/${ev.pushed.branch}` : `  not pushed: ${ev.pushed.reason}`);
      return out.join('\n') || null;
    }
    case 'hook': return ev.blocked ? `  a ${ev.when} hook blocked ${ev.tool}` : null;
    default: return null;
  }
}

/**
 * A local runner: a session and its controller in this process.
 * @param {{ root: string, home: string, chat: Function, onEvent?: Function, confirm?: (text: string) => Promise<boolean>, runCommand?: Function, mcp?: any }} o
 * @returns {Promise<{ run(line: string, opts?: any): Promise<{ kind: string, text: string, data?: any }>, stop(): void, close(): void, root: string }>}
 */
export async function localRunner(o) {
  const tasks = createTaskManager({ home: o.home, onChange: (task) => o.onEvent?.({ type: 'task', task }) });
  const session = await createSession({
    root: o.root, home: o.home, chat: o.chat, mcp: o.mcp, runCommand: o.runCommand,
    onEvent: o.onEvent,
    allowOutside: (command, reasons) => (o.confirm ? o.confirm(`Run "${command}"? It reaches outside the project: ${reasons.join('; ')}.`) : Promise.resolve(false))
  });
  const controller = createController({ session, tasks });
  let ctrl = null;
  return {
    root: session.root,
    async run(line, opts = {}) {
      ctrl = new AbortController();
      try { return await controller.run(line, { ...opts, signal: ctrl.signal }); } finally { ctrl = null; }
    },
    stop() { ctrl?.abort(); },
    close() { ctrl?.abort(); tasks.close(); }
  };
}

/**
 * A runner that sends each line to an engine already running on this machine (code.run).
 * Live steps are not streamed over this path: the result comes when the request ends.
 * @param {{ root: string, command: (type: string, data: any) => Promise<any> }} o
 */
export function engineRunner(o) {
  return {
    root: o.root,
    async run(line, opts = {}) { return o.command('code.run', { root: o.root, line, background: !!opts.background }); },
    stop() { o.command('code.stop', { root: o.root }).catch(() => {}); },
    close() {}
  };
}

/**
 * The terminal loop. With `line`, runs one request and returns; else reads lines until /exit or end of input.
 * @param {{ runner: { run: Function, stop: Function }, line?: string, plan?: boolean, json?: boolean,
 *           input?: NodeJS.ReadableStream, out?: (s: string) => void, err?: (s: string) => void, rl?: any }} o
 * @returns {Promise<number>} exit code
 */
export async function runLoop(o) {
  const out = o.out || ((s) => process.stdout.write(`${s}\n`));
  const err = o.err || ((s) => process.stderr.write(`${s}\n`));
  const once = async (text) => {
    const c = checkContent(String(text || ''), { kind: 'text' });
    if (c.blocked) { err(c.message); return { kind: 'error', text: c.message }; }
    try {
      return await o.runner.run(text);
    } catch (e) {
      const msg = e?.message === 'cancelled' || e?.name === 'AbortError' ? 'Stopped.' : `Error: ${e?.message || e}`;
      err(msg);
      return { kind: 'error', text: msg };
    }
  };
  const show = (r) => {
    if (o.json) out(JSON.stringify(r));
    else if (r?.text) out(r.text);
  };

  if (o.line !== undefined) {
    const first = o.plan && !String(o.line).startsWith('/') ? `/plan ${o.line}` : String(o.line);
    const r = await once(first);
    if (r.kind !== 'error') show(r);
    return r.kind === 'error' || (r.kind === 'act' && r.data?.checks?.ran && !r.data.checks.ok) ? 1 : 0;
  }

  const rl = o.rl || readline.createInterface({ input: o.input || process.stdin, output: process.stdout, terminal: !!(o.input || process.stdin).isTTY });
  out('hivedesk code: type a request, or /help for the commands. /exit leaves.');
  if (o.plan) show(await once('/plan'));
  let busy = false;
  rl.on?.('SIGINT', () => {
    if (busy) { o.runner.stop(); err('  stopping...'); } else rl.close();
  });
  try {
    for await (const raw of rl) {
      const text = String(raw).trim();
      if (!text) continue;
      if (text === '/exit' || text === '/quit') break;
      busy = true;
      const r = await once(text);
      busy = false;
      if (r.kind !== 'error') show(r);
    }
  } finally { rl.close?.(); }
  return 0;
}

/** A yes or no question on the terminal; no terminal (pipes, CI) means no unless --yes. */
function terminalConfirm({ yes, interactive }) {
  return (text) => {
    if (yes) return Promise.resolve(true);
    if (!interactive) { process.stderr.write(`  ${text} Not run (no terminal to ask; --yes allows it).\n`); return Promise.resolve(false); }
    return new Promise((resolve) => {
      const q = readline.createInterface({ input: process.stdin, output: process.stderr });
      q.question(`  ${text} [y/N] `, (a) => { q.close(); resolve(/^y(es)?$|^s(im)?$/i.test(a.trim())); });
    });
  };
}

export const subcommands = {
  code: {
    summary: 'the coding agent in the terminal: questions, plans, changes, tests, git and pull requests on this folder',
    usage: [
      'Usage: hivedesk code [request] [--dir <folder>] [--plan] [--json] [--yes] [--brain <kind>] [--model <name>]',
      '',
      'Without a request, starts an interactive session (/help lists the commands, /exit leaves).',
      'With a request, does it and exits (exit code 1 when it failed or the checks still fail).',
      '  --plan   show a plan first instead of changing the code',
      '  --json   print the result as JSON',
      '  --yes    allow commands that reach outside the folder without asking'
    ].join('\n'),
    options: { plan: 'boolean', yes: 'boolean', brain: 'string', model: 'string' },
    async run(ctx) {
      const root = path.resolve(ctx.dir);
      const line = ctx.positionals.length ? ctx.positionals.join(' ') : undefined;
      const interactive = !!process.stdin.isTTY;
      const printer = (ev) => { if (ctx.flags.json) return; const s = formatEvent(ev); if (s) ctx.err(s); };
      let runner;
      let app = null;
      const quick = await ctx.findEngine({ timeoutMs: 1500 }).catch(() => null);
      if (quick) {
        const engine = await ctx.findEngine({ timeoutMs: 6 * 60 * 60_000 });
        runner = engineRunner({ root, command: engine.command });
        if (!ctx.flags.json) ctx.err('  using the engine already running on this machine');
      } else {
        if (!ctx.flags.json) ctx.err('  starting the local model (this can take a moment)...');
        app = await ctx.startHive({
          dir: root, port: 0, token: ctx.loadToken(false), city: false, log: () => {}, progress: () => {},
          flags: { brain: ctx.flags.brain, model: ctx.flags.model }
        });
        runner = await localRunner({ root, home: app.home || ctx.home, chat: schedulerChat(app.scheduler), onEvent: printer, confirm: terminalConfirm({ yes: !!ctx.flags.yes, interactive }) });
      }
      try {
        return await runLoop({ runner, line, plan: !!ctx.flags.plan, json: !!ctx.flags.json, out: ctx.out, err: ctx.err });
      } finally {
        runner.close();
        if (app) await app.close().catch(() => {});
      }
    }
  }
};

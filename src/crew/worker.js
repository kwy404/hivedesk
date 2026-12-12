// One worker doing one task: a loop of model turns, each producing exactly one JSON action.
import { devText } from './dev/text.js';
import { TOOLS, actionSchema, toolsOf } from '../tools/index.js';
import { checkWorkspace } from '../tools/check.js';
import { assembleTaskPrompt, estimateTokens, FAMILY, replyTokensFor } from './prompts/index.js';

export const MAX_TURNS = 10;
const HISTORY_PAIRS = 6;
const RESULT_CAP = 2500;
const RUN_CAP = 3200;
/** How many times one file may be continued after a cut off answer. */
const MAX_CONTINUE = 10;
const READ_CAP = 6000;

function reportAction() {
  return {
    type: 'object',
    properties: {
      tool: { const: 'report' },
      args: {
        type: 'object',
        properties: {
          passed: { type: 'boolean' },
          findings: {
            type: 'array',
            maxItems: 8,
            items: {
              type: 'object',
              properties: { severity: { enum: ['high', 'medium', 'low'] }, file: { type: 'string' }, problem: { type: 'string' }, fix: { type: 'string' } },
              required: ['severity', 'file', 'problem', 'fix'],
              additionalProperties: false
            }
          }
        },
        required: ['passed', 'findings'],
        additionalProperties: false
      }
    },
    required: ['tool', 'args'],
    additionalProperties: false
  };
}

/** The action schema for a worker: its allowed tools, say, and done (or report for QA tasks). */
const noteAction = () => ({
  type: 'object',
  properties: { tool: { const: 'note' }, args: { type: 'object', properties: { text: { type: 'string', description: 'a short decision to remember' } }, required: ['text'], additionalProperties: false } },
  required: ['tool', 'args'],
  additionalProperties: false
});

export function workerSchema(worker, task) {
  const schema = actionSchema(toolsOf(worker));
  schema.oneOf.push(noteAction());
  if (task.kind === 'qa') {
    schema.oneOf = schema.oneOf.filter((o) => o.properties.tool.const !== 'done');
    schema.oneOf.push(reportAction());
  }
  // A short scratch plan before the call ("thought"), first in every action. Grammar engines make it
  // mandatory (they require every property); the validator accepts actions without it.
  for (const o of schema.oneOf) o.properties = { thought: { type: 'string', maxLength: 300 }, ...o.properties };
  return schema;
}

/** QA findings to issue lines; only high and medium findings fail the review. */
export function findingsToReport(args = {}) {
  const findings = Array.isArray(args.findings) ? args.findings : [];
  const legacy = Array.isArray(args.issues) ? args.issues.map((i) => ({ severity: 'high', file: '', problem: String(i), fix: '' })) : [];
  const all = [...findings, ...legacy].filter((f) => f && String(f.problem || '').trim() && !/^(none|no issues?\.?)$/i.test(String(f.problem).trim()));
  const blocking = all.filter((f) => f.severity !== 'low');
  const line = (f) => `${f.file ? f.file + ': ' : ''}${f.problem}${f.fix ? ` Fix: ${f.fix}` : ''}`;
  return {
    passed: !!args.passed && blocking.length === 0 ? true : blocking.length === 0 && !!args.passed,
    issues: blocking.map(line).slice(0, 8),
    notes: all.filter((f) => f.severity === 'low').map(line).slice(0, 8),
    findings: all.slice(0, 8)
  };
}

export function systemPrompt(worker, task) {
  const lines = [
    worker.prompt,
    '',
    'You work with a crew in a shared workspace folder. Each turn you answer with exactly one JSON action: {"tool": "<name>", "args": {...}}.',
    'Actions you can use:'
  ];
  for (const name of toolsOf(worker)) {
    const t = TOOLS[name];
    if (!t) continue;
    const args = Object.keys(t.parameters.properties).join(', ');
    lines.push(`- ${name} {${args}}: ${t.description}`);
  }
  lines.push('- say {text}: post a short message to the crew chat.');
  lines.push('- note {text}: write a short decision in your scratchpad (for example "colors: #2b1d12 on #fff8ef").');
  if (task.kind === 'qa') lines.push('- report {passed, issues}: finish your check. passed is true only when there are no real problems; each issue names the file, the problem and the fix.');
  else lines.push('- done {summary}: finish your task when the files are written.');
  lines.push('', 'Rules: relative paths only (index.html, css/style.css). Always write complete files, never placeholders. One action per turn. Do not repeat an action that already worked.');
  return lines.join('\n');
}

function planLines(job, graph, task, crewById) {
  return graph.order().map((t, i) => {
    const who = crewById.get(t.assignee)?.name || t.assignee;
    const mark = t.id === task.id ? ' <- your task' : t.status === 'done' ? ' (done)' : '';
    return `${i + 1}. [${who}] ${t.title}${mark}`;
  }).join('\n');
}

export function firstMessage({ job, task, graph, crewById, files, notes, userNotes, extra, scratchpad }) {
  const parts = [job.brief ? `Job brief:\n${job.brief}` : `Job: ${job.request}`];
  if (graph) parts.push(`Plan:\n${planLines(job, graph, task, crewById)}`);
  parts.push(`Your task: ${task.title}${task.detail ? '\n' + task.detail : ''}`);
  parts.push(`Files now: ${files.length ? files.join(', ') : '(none yet)'}`);
  if (notes.length) parts.push(`Crew notes:\n${notes.join('\n')}`);
  if (scratchpad && scratchpad.length) parts.push(`Your scratchpad (decisions you noted):\n${scratchpad.map((n) => `- ${n}`).join('\n')}`);
  if (userNotes.length) parts.push(`Messages from the user:\n${userNotes.join('\n')}`);
  if (extra) parts.push(extra);
  parts.push('What is your first action?');
  return parts.join('\n\n');
}

/** Shortens an action for the history, so whole files are not repeated in every prompt. */
export function compactAction(action) {
  if (action.tool === 'write_file' && typeof action.args?.content === 'string' && action.args.content.length > 300) {
    return { tool: 'write_file', args: { path: action.args.path, content: `[${action.args.content.length} chars written]` } };
  }
  if (action.tool === 'edit_file' && action.args) {
    const cut = (s) => (typeof s === 'string' && s.length > 200 ? s.slice(0, 200) + '...' : s);
    return { tool: 'edit_file', args: { path: action.args.path, search: cut(action.args.search), replace: cut(action.args.replace) } };
  }
  return action;
}

function capResult(tool, text) {
  const s = String(text ?? '');
  // A command's error is at the end of its output: keep the first line (the exit code) and the tail.
  if (tool === 'run' || tool === 'start_server') {
    const cap = RUN_CAP;
    if (s.length <= cap) return s;
    const nl = s.indexOf('\n');
    const first = nl === -1 ? '' : s.slice(0, Math.min(nl, 300));
    return `${first}\n[... ${s.length - cap} characters cut ...]\n${s.slice(s.length - (cap - first.length))}`;
  }
  const cap = tool === 'read_file' ? READ_CAP : RESULT_CAP;
  return s.length > cap ? s.slice(0, cap) + `\n[cut, ${s.length - cap} more chars]` : s;
}

const UNESCAPE = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' };

/**
 * The file a cut off answer was writing, read from the JSON text so far: the reply limit ended the answer
 * in the middle of write_file (or append_file). Returns { tool, path, content, complete } or null.
 * @param {string} text
 */
export function salvageWrite(text) {
  const s = String(text || '');
  const tool = /"tool"\s*:\s*"(write_file|append_file)"/.exec(s);
  if (!tool) return null;
  const rest = s.slice(tool.index);
  const p = /"path"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(rest);
  const c = /"content"\s*:\s*"/.exec(rest);
  if (!p || !c) return null;
  let path;
  try { path = JSON.parse(`"${p[1]}"`); } catch { return null; }
  let out = '';
  let i = tool.index + c.index + c[0].length;
  let complete = false;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '"') { complete = true; break; }
    if (ch === '\\') {
      const n = s[i + 1];
      if (n === undefined) break;
      if (n === 'u') {
        const hex = s.slice(i + 2, i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) break;
        out += String.fromCharCode(parseInt(hex, 16));
        i += 6;
        continue;
      }
      out += UNESCAPE[n] ?? n;
      i += 2;
      continue;
    }
    out += ch;
    i++;
  }
  if (!path || !out) return null;
  return { tool: tool[1], path, content: out, complete };
}

/** Why a model turn failed, in plain words for the user (never a stack trace or a schema error). */
export function plainModelError(err) {
  const msg = String(err?.message || err || '');
  if (err?.truncated || /cut off|maxTokens|reply limit/i.test(msg)) return 'its answers were cut off before they were complete (the reply limit is too small for what it tried to write)';
  if (err?.code === 'invalid_json' || /schema|JSON/i.test(msg)) return 'its answers were not in the format the crew can read';
  if (/abort|timed? ?out|cancel/i.test(msg)) return 'it took too long to answer';
  if (/busy|no brain|no model|not loaded/i.test(msg)) return 'no model was ready to answer';
  if (/memory|VRAM|out of/i.test(msg)) return 'the computer ran out of memory while the model answered';
  return `the model stopped with an error (${msg.slice(0, 160)})`;
}

/** The build script a project in the workspace has (build, else test), with the folder it is in. */
function buildScript(ws) {
  for (const dir of ['', ...ws.list().map((f) => f.path).filter((p) => /^[^/]+\/package\.json$/.test(p)).map((p) => p.split('/')[0] + '/')].slice(0, 4)) {
    let pkg = null;
    try { pkg = JSON.parse(ws.read(`${dir}package.json`)); } catch { continue; }
    const scripts = pkg?.scripts || {};
    const name = scripts.build ? 'build' : scripts.test && !/no test specified/.test(scripts.test) ? 'test' : null;
    if (!name) continue;
    const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }).length > 0;
    return { dir, name, deps, installed: ws.exists(`${dir}node_modules`) };
  }
  return null;
}

/**
 * For a top level path that does not exist: the one existing file with the same name inside a folder
 * (www/index.html for index.html), or null.
 * @param {string} target @param {{ exists: (p: string) => boolean, list: () => Array<{ path: string }> }} ws
 */
export function folderTwin(target, ws) {
  if (!target || target.includes('/') || ws.exists(target)) return null;
  const same = ws.list().map((f) => f.path).filter((p) => p.includes('/') && p.split('/').pop() === target && !/^(test|tests|node_modules)\//.test(p));
  return same.length === 1 ? same[0] : null;
}

/**
 * Keeps a worker's turn inside the model's context: an older read of a file that is read again later is
 * shortened (the newer copy is the one that counts), then the oldest steps go and the longest results are
 * cut until the prompt and the reply fit. A local model on a 6 GB card is reloaded with a longer context
 * (and slows down to about 1 token per second) when a turn does not fit, so this matters for speed too.
 * @param {Array<{ role: string, content: string }>} messages system, first user message, then assistant/user pairs
 * @param {number} limit the prompt tokens allowed
 * @returns {Array<{ role: string, content: string }>}
 */
export function fitHistory(messages, limit) {
  const out = messages.map((m) => ({ ...m }));
  const readAt = new Map();
  for (let i = 2; i < out.length - 1; i += 2) {
    let a = null;
    try { a = JSON.parse(out[i].content); } catch { /* not an action */ }
    // Only a read that really returned the file counts (a repeated read gets "you already did this").
    if (a?.tool !== 'read_file' || typeof a.args?.path !== 'string' || !String(out[i + 1].content).startsWith('Result:')) continue;
    const prev = readAt.get(a.args.path);
    if (prev !== undefined && out[prev].content.length > 200) out[prev].content = `[the content of ${a.args.path} is shown again further down]`;
    readAt.set(a.args.path, i + 1);
  }
  const cost = () => out.reduce((n, m) => n + estimateTokens(m.content) + 4, 0);
  // The oldest pairs go first; the last two steps always stay.
  while (cost() > limit && out.length > 6) out.splice(2, 2);
  for (let guard = 0; cost() > limit && guard < 20; guard++) {
    let longest = -1;
    for (let i = 3; i < out.length; i += 2) if (longest === -1 || out[i].content.length > out[longest].content.length) longest = i;
    if (longest === -1 || out[longest].content.length < 400) break;
    const over = Math.ceil((cost() - limit) * 3.5) + 100;
    const keep = Math.max(300, out[longest].content.length - over);
    out[longest].content = `${out[longest].content.slice(0, keep)}
[cut to fit the context]`;
  }
  return out;
}

/**
 * Runs a task to the end.
 * @param {{
 *   job: any, task: any, worker: any, graph?: import('./taskgraph.js').TaskGraph, crewById: Map<string, any>,
 *   scheduler: import('./scheduler.js').Scheduler, toolbox: import('../tools/index.js').ToolBox, memory: import('./memory.js').Memory,
 *   bus: import('../bus.js').EventBus, signal?: AbortSignal, maxTurns?: number, extra?: string,
 *   userNotes?: () => string[], preexisting?: Set<string>, chat: (from: string, text: string, taskId?: string) => void,
 *   verify?: (wrote: string[]) => string[]
 * }} ctx
 * @returns {Promise<{ status: 'done' | 'failed', summary: string, report?: { passed: boolean, issues: string[] }, wrote: string[] }>}
 */
export async function runTask(ctx) {
  const { job, task, worker, scheduler, toolbox, memory, bus, signal } = ctx;
  const maxTurns = ctx.maxTurns || MAX_TURNS;
  const schema = workerSchema(worker, task);
  const legacySystem = systemPrompt(worker, task);
  /** @type {Array<{ action: any, result: string }>} */
  const steps = [];
  const wrote = new Set();
  let invalid = 0;
  let lastKey = '';
  let repeats = 0;
  let rejected = 0;
  const jobOpt = { jobId: job.id };
  const finish = task.kind === 'qa' ? 'report' : 'done';

  /** Files this worker read or created in this task: changing any other existing file needs a read first. */
  const known = new Set();
  // Untrusted origin: a worker brought by a guest, or any turn of this task that a friend's machine
  // answered. Its writes and runs then always wait for the host (src/tools/index.js, STRICT_TOOLS).
  let origin = worker.origin && typeof worker.origin === 'object' ? worker.origin : null;
  let hint = '';
  let nothingAsked = false;
  const tools = toolsOf(worker);
  /** path -> how many times a cut off write of it was saved and continued */
  const continued = new Map();
  let lastWriteTurn = 0;
  let lastGoodBuildTurn = -1;
  let buildAsked = 0;
  const dev = !!toolbox.devTerminal?.({ jobId: job.id, ...(worker.origin ? { origin: worker.origin } : {}) });
  for (let n = 1; n <= maxTurns; n++) {
    if (signal?.aborted) throw new Error('cancelled');
    if (ctx.budget) {
      if (ctx.budget.turns >= ctx.budget.max) return { status: 'failed', summary: `stopped by Mel: the job used its ${ctx.budget.max} model turns`, wrote: [...wrote] };
      ctx.budget.turns++;
    }
    // Rebuilt every turn: the files, the notes and the user's messages change while the task runs.
    const listed = toolbox.ws.list();
    const assembled = assembleTaskPrompt({
      worker, task, job, family: ctx.family || 'small', contextTokens: ctx.contextTokens, replyTokens: replyTokensFor(ctx.family, ctx.contextTokens),
      dev, domain: ctx.domain,
      files: listed, readFile: (p) => { try { return toolbox.ws.read(p); } catch { return ''; } },
      recent: [...wrote, ...(ctx.recent ? ctx.recent() : [])], memories: ctx.memories || [],
      previous: memory.crew(6), scratchpad: memory.get(`pad:${worker.id}`),
      userNotes: ctx.userNotes ? ctx.userNotes() : [], extra: ctx.extra,
      plan: ctx.graph ? planLines(job, ctx.graph, task, ctx.crewById) : ''
    });
    const system = ctx.legacyPrompts ? legacySystem : assembled.system;
    const first = ctx.legacyPrompts ? firstMessage({
      job, task, graph: ctx.graph, crewById: ctx.crewById, files: listed.map((f) => f.path),
      notes: memory.crew(6), userNotes: ctx.userNotes ? ctx.userNotes() : [], extra: ctx.extra,
      scratchpad: memory.get(`pad:${worker.id}`)
    }) : assembled.user;
    const messages = [{ role: 'system', content: system }, { role: 'user', content: first }];
    const older = steps.slice(0, Math.max(0, steps.length - HISTORY_PAIRS));
    if (older.length) {
      messages[1] = { role: 'user', content: `${first}\n\nEarlier steps: ${older.map((s) => `${s.action.tool}${s.action.args?.path ? ' ' + s.action.args.path : ''}`).join('; ')}` };
    }
    for (const s of steps.slice(-HISTORY_PAIRS)) {
      messages.push({ role: 'assistant', content: JSON.stringify(compactAction(s.action)) });
      messages.push({ role: 'user', content: s.result });
    }
    if (n === maxTurns) messages[messages.length - 1].content += `\n\nThis is your last turn: finish with ${task.kind === 'qa' ? 'report' : 'done'}.`;

    let result;
    try {
      if (hint) messages[messages.length - 1] = { ...messages[messages.length - 1], content: `${messages[messages.length - 1].content}\n\n${hint}` };
      // The reply budget the prompt was assembled for, and the history trimmed to fit next to it.
      const fam = FAMILY[ctx.family] || FAMILY.small;
      const maxTokens = replyTokensFor(ctx.family, ctx.contextTokens);
      const fitted = ctx.family === 'cloud' ? messages : fitHistory(messages, (ctx.contextTokens || fam.contextTokens) - maxTokens - 100);
      result = await scheduler.turn({ workerId: worker.id, taskId: task.id, jobId: job.id, messages: fitted, options: { schema, maxTokens, temperature: 0.2 }, budget: assembled.budget, signal });
      hint = '';
      // A brain without a grammar may answer with text that is no action at all.
      if (!result?.json || typeof result.json !== 'object' || typeof result.json.tool !== 'string') {
        const bad = Object.assign(new Error('the model answer is not a JSON action'), { code: 'invalid_json', text: String(result?.text || '') });
        if (/^\s*\{/.test(bad.text)) bad.truncated = true;
        throw bad;
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      // The reply limit cut a file in the middle: save what was written and let the model continue it.
      const cut = err?.text ? salvageWrite(err.text) : null;
      const times = cut ? continued.get(cut.path) || 0 : 0;
      if (cut && times < MAX_CONTINUE && tools.includes(cut.tool)) {
        let content = cut.content;
        if (!cut.complete) { const nl = content.lastIndexOf('\n'); if (nl > 0) content = content.slice(0, nl + 1); }
        const saveTool = cut.tool === 'append_file' || times > 0 ? 'append_file' : 'write_file';
        const blocked = saveTool === 'write_file' && toolbox.ws.exists(cut.path) && !known.has(cut.path.replace(/^\.\//, ''));
        if (!blocked) {
          const out = await toolbox.execute(saveTool, { path: cut.path, content }, {
            jobId: job.id, taskId: task.id, workerId: worker.id, allowed: tools, preexisting: ctx.preexisting, approval: job.approval, signal, ...(origin ? { origin } : {})
          });
          if (out.ok) {
            const rel = cut.path.replace(/^\.\//, '');
            wrote.add(rel);
            known.add(rel);
            lastWriteTurn = n;
            continued.set(cut.path, times + 1);
            invalid = 0;
            const lines = content.split('\n');
            const lastLine = lines.filter((l) => l.trim()).pop() || '';
            const action = { thought: 'the answer was cut off by the reply limit', tool: saveTool, args: { path: cut.path, content } };
            steps.push({
              action,
              result: cut.complete
                ? `Result: saved ${cut.path} (your answer ended early, but the file was complete).`
                : `Result: your answer was cut off at the reply limit while writing ${cut.path}. The first ${lines.length - 1} lines are saved, ending with:\n${lastLine.slice(0, 200)}\nContinue ${cut.path} with append_file: send only the lines that come after that one, in parts of at most 120 lines. Do not write the start again.`
            });
            bus.emit('worker.status', { workerId: worker.id, status: 'tool', detail: `${saveTool} ${cut.path} (continued)`, taskId: task.id }, jobOpt);
            continue;
          }
        }
      }
      invalid++;
      bus.emit('worker.status', { workerId: worker.id, status: 'error', detail: String(err.message).slice(0, 200), taskId: task.id }, jobOpt);
      if (invalid >= 3) return { status: 'failed', summary: `the model failed 3 times in a row: ${plainModelError(err)}`, modelError: plainModelError(err), wrote: [...wrote] };
      // Tell the model what went wrong: most often the answer ran too long (a whole file, or a loop).
      hint = err?.truncated
        ? 'Your last answer was cut off before the JSON ended. Keep the thought to one sentence. Write a long file in parts: write_file with the first part, then append_file with the rest.'
        : 'Your last answer was not one valid JSON action. Answer with exactly one JSON object: {"thought": "...", "tool": "<name>", "args": {...}}.';
      continue;
    }
    invalid = 0;
    if (result?.remote && (!origin || origin.kind !== 'remote')) origin = { kind: 'remote', brainId: result.remote.brainId, label: result.remote.label, ...(result.remote.peerId ? { peerId: result.remote.peerId } : {}) };
    const action = result.json;
    const key = JSON.stringify(compactAction(action));
    repeats = key === lastKey ? repeats + 1 : 0;
    lastKey = key;

    if (action.tool === 'done') {
      // Do not take "done" at face value when the static checks still fail on this task's files.
      const remaining = ctx.verify ? ctx.verify([...wrote]) : [];
      // "Done" without a single file written is asked about once: often the model just forgot to write.
      if (!wrote.size && !nothingAsked && task.kind !== 'qa') {
        nothingAsked = true;
        steps.push({ action, result: 'You have not written or changed any file in this task. If the task needs a file, write it now with write_file (or edit_file). If nothing needs to change, answer with done again and say why.' });
        continue;
      }
      if (remaining.length && rejected < 2) {
        rejected++;
        const list = remaining.map((i) => `- ${i}`).join('\n');
        steps.push({ action, result: `Not done yet. These problems remain:\n${list}\nFix them (read the file, then write it again), then answer with done.` });
        continue;
      }
      // A project with a build: done only after the build (or the tests) ran clean since the last change.
      const build = dev && tools.includes('run') && wrote.size && task.kind !== 'qa' && buildAsked < 2 && lastGoodBuildTurn < lastWriteTurn ? buildScript(toolbox.ws) : null;
      if (build) {
        buildAsked++;
        const cd = build.dir ? `cd ${build.dir.replace(/\/$/, '')} && ` : '';
        const install = build.deps && !build.installed ? `${cd}npm install && npm run ${build.name}` : `${cd}npm run ${build.name}`;
        steps.push({ action, result: `Not done yet: this project has a ${build.name} script and it has not run cleanly since your last change. Run it with run {"command": "${install}"}, read the output, fix every error in the files, and run it again until it passes. Then answer with done.` });
        continue;
      }
      const summary = String(action.args?.summary || 'done').slice(0, 300);
      memory.add(worker.id, `${task.title}: ${summary}${wrote.size ? ` (files: ${[...wrote].join(', ')})` : ''}`);
      return { status: 'done', summary, wrote: [...wrote] };
    }
    if (action.tool === 'report') {
      const report = findingsToReport(action.args);
      // A model that says "not passed" with no blocking finding is taken at its word, with a generic finding.
      if (!action.args?.passed && !report.issues.length) report.issues.push('QA did not pass the work but gave no finding');
      report.passed = !!action.args?.passed && report.issues.length === 0;
      memory.add(worker.id, `${task.title}: ${report.passed ? 'passed' : 'found ' + report.issues.length + ' issues'}`);
      return { status: 'done', summary: report.passed ? 'all checks passed' : `${report.issues.length} issues`, report, wrote: [...wrote] };
    }
    if (action.tool === 'note') {
      const text = String(action.args?.text || '').trim().slice(0, 240);
      if (text) {
        memory.add(`pad:${worker.id}`, text);
        bus.emit('worker.note', { workerId: worker.id, taskId: task.id, text }, jobOpt);
      }
      steps.push({ action, result: 'Noted. Now do the next step.' });
      continue;
    }
    if (action.tool === 'say') {
      ctx.chat(worker.id, String(action.args?.text || '').slice(0, 600), task.id);
      steps.push({ action, result: `Posted. If your task is complete, answer with ${finish}. Otherwise do the next step.` });
      continue;
    }
    if (repeats >= 4) break; // Mel stops the loop: the same action five times in a row
    if (repeats >= 2) {
      steps.push({ action, result: `You already did exactly this. Do the next step of your task, or finish with ${finish}.` });
      continue;
    }
    // Read before you change: an existing file must be read (or created) by this worker in this task first.
    const target = typeof action.args?.path === 'string' ? action.args.path.trim().replace(/\\/g, '/').replace(/^\.\//, '') : '';
    if ((action.tool === 'edit_file' || action.tool === 'write_file') && target && !known.has(target) && toolbox.ws.exists(target)) {
      steps.push({ action, result: `Error: ${target} already exists and you have not read it. Read it first with read_file, then change it with a small edit_file.` });
      continue;
    }
    // A new top level file next to a project file of the same name in a folder (index.html when the
    // skeleton has www/index.html): the model forgot the folder, so it is told which file to change.
    const twin = ['edit_file', 'write_file', 'read_file'].includes(action.tool) ? folderTwin(target, toolbox.ws) : null;
    if (twin) {
      steps.push({ action, result: `Error: there is no ${target} at the top of the project; the project's file is ${twin}. Read ${twin} with read_file, then change ${twin}.` });
      continue;
    }
    // The action's short thought goes with it, so the live build canvas shows what the agent is thinking.
    const thought = typeof action.thought === 'string' ? action.thought.trim().slice(0, 240) : '';
    bus.emit('worker.status', { workerId: worker.id, status: 'tool', detail: `${action.tool}${action.args?.path ? ' ' + action.args.path : ''}`, taskId: task.id, ...(thought ? { thought } : {}) }, jobOpt);
    const out = await toolbox.execute(action.tool, action.args, {
      jobId: job.id, taskId: task.id, workerId: worker.id, allowed: tools,
      preexisting: ctx.preexisting, approval: job.approval, signal, ...(origin ? { origin } : {})
    });
    if (out.ok && ['write_file', 'edit_file', 'append_file', 'delete_file'].includes(action.tool)) { lastWriteTurn = n; if (action.tool !== 'delete_file') wrote.add(String(action.args.path).replace(/^\.\//, '')); }
    if (out.ok && target && ['read_file', 'write_file', 'edit_file', 'append_file'].includes(action.tool)) known.add(target);
    // A clean run of the build or the tests (or a dev server that started) counts as verified.
    if (out.ok && (action.tool === 'run' || action.tool === 'start_server') && /^(exit code 0|started in the background)/.test(String(out.result))) lastGoodBuildTurn = n;
    let observation = out.ok ? `Result: ${capResult(action.tool, out.result)}` : `Error: ${out.error}`;
    // After each change, the checks run on the changed file and the exact result goes back to the worker.
    if (out.ok && (action.tool === 'write_file' || action.tool === 'edit_file') && target) {
      const r = checkWorkspace(toolbox.ws, [target]);
      const own = r.issues.filter((i) => !/ links to /.test(i) || task.kind === 'fix');
      observation += own.length ? `\nChecks on ${target} found problems:\n- ${own.join('\n- ')}` : `\nChecks on ${target}: ok.`;
    }
    // Small models often keep polishing; remind them how to finish after every change.
    if (out.ok && ['write_file', 'edit_file', 'append_file', 'delete_file', 'preview', 'check'].includes(action.tool)) observation += `\nIf your task is complete, answer with ${finish}.`;
    if (!out.ok && action.tool === 'edit_file') observation += '\nRead the file first, or write the whole file with write_file.';
    steps.push({ action, result: observation });
  }
  // Out of turns, or stopped in a loop. QA reports what the checks say.
  if (task.kind === 'qa') {
    const r = checkWorkspace(toolbox.ws);
    return { status: 'done', summary: 'QA stopped before its report; the checks decide', report: { passed: r.passed, issues: r.passed ? [] : r.issues.slice(0, 8) }, wrote: [...wrote] };
  }
  if (wrote.size) {
    memory.add(worker.id, `${task.title}: wrote ${[...wrote].join(', ')}`);
    return { status: 'done', summary: `wrote ${[...wrote].join(', ')} (stopped after ${maxTurns} turns)`, wrote: [...wrote] };
  }
  return { status: 'failed', summary: devText(job.lang, 'dev.task.noResult', { turns: maxTurns }, `no result after ${maxTurns} turns`), wrote: [...wrote] };
}

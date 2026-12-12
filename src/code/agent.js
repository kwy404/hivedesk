// The coding agent on an existing project: questions about the code, plan mode (a plan the person
// approves or edits) and act mode (a tool loop that reads, searches, edits several files, runs
// commands, then runs the tests, linters and type checks and fixes failures in a loop). Every
// change goes through a change set (reviewable diffs with accept or reject per hunk) and a
// checkpoint, so any step can be undone. Hooks run before and after each tool; MCP tools and
// sub-agents (explore, implement, review) are tools too. HIVEDESK.md is always in the prompt.
import fs from 'node:fs';
import path from 'node:path';
import { runDevCommand, planDevCommand } from '../tools/run.js';
import { openRepo, resolveInside } from './repo.js';
import { createChangeSet } from './review.js';
import { createCheckpoints } from './checkpoints.js';
import { projectSettings, readInstructions, detectChecks, activeHooks, runHooks, a11yCheckFor } from './project.js';
import { createGitFlow } from './gitflow.js';
import { failurePlaces } from '../libs/errors.js';
import { createDraftStream } from '../fastcode/stream.js';
import { classifyCodeTask, profileOf } from '../fastcode/route.js';
import { parallelLimit, runLimited } from '../fastcode/parallel.js';

const MAX_RESULT = 6000;
const DEFAULT_BUDGET = 28_000; // characters of history kept for the model

export const TOOLS = Object.freeze({
  list: { args: '{ "dir": string }', about: 'list files and folders under a folder of the project ("" for the top)', read: true },
  read: { args: '{ "path": string, "from"?: number, "to"?: number }', about: 'read a file (with line numbers); use from/to for long files', read: true },
  search: { args: '{ "query": string, "regex"?: boolean, "glob"?: string }', about: 'search text in every file (like ripgrep)', read: true },
  symbols: { args: '{ "query"?: string, "file"?: string }', about: 'find functions, classes and types by name, or list the symbols of a file', read: true },
  edit: { args: '{ "path": string, "search": string, "replace": string }', about: 'replace an exact piece of a file (copy it exactly, include enough lines to make it unique)', write: true },
  write: { args: '{ "path": string, "content": string }', about: 'create a new file or rewrite a whole small file', write: true },
  delete: { args: '{ "path": string }', about: 'delete a file', write: true },
  run: { args: '{ "command": string }', about: 'run a command in the project folder (tests, builds, scripts); no shell operators except &&' },
  check: { args: '{}', about: 'run the project tests, linter and type checks and show failures' },
  delegate: { args: '{ "role": "explore" | "implement" | "review", "task": string, "files"?: string[] }', about: 'hand a subtask to a sub-agent (explore: find facts; implement: change only the listed files; review: check the pending changes)' },
  parallel: { args: '{ "tasks": [{ "role": string, "task": string, "files"?: string[] }] }', about: 'run several sub-agents at the same time and get all their reports' },
  done: { args: '{ "summary": string }', about: 'finish: say in two or three plain sentences what changed' }
});

const ROLE_TOOLS = {
  explore: ['list', 'read', 'search', 'symbols', 'done'],
  review: ['list', 'read', 'search', 'symbols', 'done'],
  implement: ['list', 'read', 'search', 'symbols', 'edit', 'write', 'delete', 'run', 'check', 'done'],
  main: Object.keys(TOOLS)
};

const ACTION_SCHEMA = {
  type: 'object',
  properties: { thought: { type: 'string' }, tool: { type: 'string' }, args: { type: 'object' } },
  required: ['thought', 'tool', 'args']
};
const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string' },
    steps: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, files: { type: 'array', items: { type: 'string' } }, detail: { type: 'string' } }, required: ['title'] } }
  },
  required: ['summary', 'steps']
};

/** The first JSON object in a model answer (a fenced block or bare). */
export function parseJsonAnswer(text) {
  const t = String(text || '');
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  const src = fenced ? fenced[1] : t;
  const start = src.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try { return JSON.parse(src.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

const clip = (s, n = MAX_RESULT) => {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, Math.floor(n * 0.6))}\n...[${t.length - n} characters cut]...\n${t.slice(-Math.floor(n * 0.4))}` : t;
};
const numbered = (text, from = 1) => text.split('\n').map((l, i) => `${String(i + from).padStart(4)}  ${l}`).join('\n');

/**
 * A coding session on one project folder.
 * @param {{
 *   root: string, home: string,
 *   chat: (messages: any[], options?: any) => Promise<{ text: string, json?: any }>,
 *   onEvent?: (ev: any) => void, mcp?: { list(): any[], has(name: string): boolean, run(call: any, ctx?: any): Promise<{ error?: boolean, text: string }>, prepare?: Function },
 *   runCommand?: (command: string, o: { cwd: string, signal?: AbortSignal, onOutput?: Function }) => Promise<{ exitCode: number | null, stdout: string, stderr: string, timedOut?: boolean }>,
 *   allowOutside?: (command: string, reasons: string[]) => Promise<boolean>,
 *   budgetChars?: number, maxSteps?: number, gitflow?: any, repo?: any
 * }} o
 */
export async function createSession(o) {
  const root = fs.realpathSync.native(path.resolve(o.root));
  const settingsStore = projectSettings({ root, home: o.home });
  const checkpoints = createCheckpoints({ root, home: o.home });
  const gitflow = o.gitflow || createGitFlow({ root, settings: settingsStore.get, chat: o.chat });
  let repo = o.repo || null;
  let changes = createChangeSet({ root });
  let lastPlan = null;
  const emit = (ev) => { try { o.onEvent?.({ at: Date.now(), ...ev }); } catch { /* a listener failed */ } };

  async function index({ refresh = false } = {}) {
    if (!repo || refresh) {
      repo = await openRepo(root);
      emit({ type: 'indexed', stats: repo.stats });
    }
    return repo;
  }

  const runCmd = o.runCommand || ((command, ro) => runDevCommand(command, { cwd: root, signal: ro.signal, onOutput: ro.onOutput, timeout: 300_000 }));

  async function runChecked(command, { signal } = {}) {
    if (!o.runCommand) {
      let plan;
      try { plan = planDevCommand(command, root); } catch (err) { return { exitCode: null, stdout: '', stderr: String(err.message), refused: true }; }
      if (plan.outside.length) {
        const ok = o.allowOutside ? await o.allowOutside(command, plan.outside) : false;
        if (!ok) return { exitCode: null, stdout: '', stderr: `Not run without the person's yes: ${plan.outside.join('; ')}.`, refused: true };
      }
    }
    emit({ type: 'command', command });
    return runCmd(command, { signal, onOutput: (stream, text) => emit({ type: 'output', stream, text }) });
  }

  function checksOf() {
    const s = settingsStore.get();
    return s.checks || detectChecks(root);
  }

  /** Runs tests, lint and type checks. */
  async function check({ signal } = {}) {
    const c = checksOf();
    const results = [];
    for (const kind of ['typecheck', 'lint', 'test', 'a11y']) {
      if (!c[kind]) continue;
      const r = await runChecked(c[kind], { signal });
      const all = `${r.stdout}\n${r.stderr}`.trim();
      // Where a failure points (stack frames, compiler and linter lines), so a fix starts at the right line.
      const places = r.exitCode === 0 ? [] : await failurePlaces(all, { root }).catch(() => []);
      results.push({ kind, command: c[kind], ok: r.exitCode === 0, exitCode: r.exitCode, output: clip(all, 3000), places });
    }
    const ok = results.every((r) => r.ok);
    // A site whose accessibility check is off gets it offered (a11ymedic), never run without a yes.
    const offer = c.a11y ? null : a11yCheckFor(root);
    emit({ type: 'checks', ok, results: results.map(({ output, ...r }) => r), ...(offer ? { offer: { a11y: offer } } : {}) });
    return { ok, ran: results.length, results, ...(offer ? { offer: { a11y: offer } } : {}) };
  }

  function systemPrompt(role, extra = '') {
    const ins = readInstructions(root);
    const allowed = ROLE_TOOLS[role] || ROLE_TOOLS.main;
    const toolLines = allowed.map((n) => `- ${n} ${TOOLS[n].args}: ${TOOLS[n].about}`);
    for (const t of (role === 'main' || role === 'implement') && o.mcp ? o.mcp.list() : []) toolLines.push(`- ${t.name} ${JSON.stringify(t.params || {})}: ${t.description}`);
    const roleText = {
      main: 'You are a senior software engineer working in an existing project on this computer. Make precise, minimal changes that fit the project style.',
      explore: 'You are an explorer sub-agent. Find facts in the code and report them with file:line references. Do not change files.',
      review: 'You are a reviewer sub-agent. Look for bugs, missing tests, broken edge cases and style problems in the changes. Report concrete problems with file:line, or say it looks right. Do not change files.',
      implement: 'You are an implementer sub-agent. Change only the files you were given, then check your work.'
    }[role];
    return [
      roleText,
      'Answer with one JSON object per turn: {"thought": "short reason", "tool": "<tool name>", "args": {...}}. One tool per turn. Read a file before you edit it. Use edit for small changes and write for new files. When the work is complete and checked, use done.',
      'Never ask the person questions you can answer by reading the code. Never replace working code with placeholders or skeletons.',
      `Tools:\n${toolLines.join('\n')}`,
      ins ? `Project instructions from ${ins.file} (always follow them):\n${ins.text}` : '',
      repo ? `Project files (${repo.stats.files}):\n${repo.treeText({ depth: 2, max: 120 })}` : '',
      extra
    ].filter(Boolean).join('\n\n');
  }

  /** Keeps the history inside the budget: the first user message stays, older tool results shrink first. */
  function fit(messages, budget) {
    const size = () => messages.reduce((s, m) => s + m.content.length, 0);
    for (let i = 2; i < messages.length - 4 && size() > budget; i++) {
      if (messages[i].role === 'user' && messages[i].content.length > 400) messages[i] = { role: 'user', content: `${messages[i].content.slice(0, 300)}\n...[older result shortened]` };
    }
    while (size() > budget && messages.length > 6) messages.splice(2, 2);
    return messages;
  }

  async function decide(messages, { signal, budget, profile }) {
    for (let attempt = 0; attempt < 3; attempt++) {
      // the file being written streams to the editor and preview while the model still writes it
      const draft = createDraftStream({ onDraft: (d) => emit({ type: 'draft', path: d.path, tool: d.tool, field: d.field, text: d.text.slice(0, 400000), closed: d.closed }) });
      const r = await o.chat(fit(messages, budget), { schema: ACTION_SCHEMA, maxTokens: 2048, temperature: 0.2, signal, onToken: (t) => draft.push(t), ...(profile ? { profile } : {}) });
      const j = r.json && typeof r.json === 'object' ? r.json : parseJsonAnswer(r.text);
      if (j && typeof j.tool === 'string') return { action: { thought: String(j.thought || ''), tool: j.tool, args: j.args && typeof j.args === 'object' ? j.args : {} }, raw: r.text };
      messages.push({ role: 'assistant', content: clip(r.text, 1000) }, { role: 'user', content: 'That was not one JSON object with thought, tool and args. Answer again with only the JSON object.' });
    }
    return { action: { thought: 'no valid answer', tool: 'done', args: { summary: 'Stopped: the model did not give a valid action three times.' } }, invalid: true };
  }

  /**
   * One tool call, with hooks around it.
   * @returns {Promise<{ text: string, error?: boolean, changed?: string[] }>}
   */
  async function callTool(action, ctx) {
    const { tool, args } = action;
    const allowed = ROLE_TOOLS[ctx.role] || ROLE_TOOLS.main;
    const isMcp = !TOOLS[tool] && o.mcp?.has(tool) && (ctx.role === 'main' || ctx.role === 'implement');
    if (!allowed.includes(tool) && !isMcp) return { error: true, text: `There is no tool "${tool}" here. Use one of: ${allowed.join(', ')}.` };
    if (ctx.scope && TOOLS[tool]?.write && !ctx.scope.includes(String(args.path || '').replace(/\\/g, '/'))) return { error: true, text: `You may only change these files: ${ctx.scope.join(', ')}.` };
    const hooks = activeHooks(root, settingsStore.get()).hooks;
    const hookRun = (command) => runChecked(command, { signal: ctx.signal });
    const before = await runHooks(hooks, 'before', tool, hookRun);
    if (before.blocked) {
      emit({ type: 'hook', when: 'before', tool, blocked: true });
      return { error: true, text: `A hook before ${tool} stopped it:\n${clip(before.output, 2000)}` };
    }
    let res;
    try {
      res = isMcp ? await o.mcp.run({ tool, args }, { signal: ctx.signal }) : await builtin(tool, args, ctx);
    } catch (err) {
      res = { error: true, text: String(err?.message || err) };
    }
    const after = await runHooks(hooks, 'after', tool, hookRun);
    if (after.ran) res = { ...res, text: `${res.text}\n${clip(after.output, 2000)}` };
    return res;
  }

  async function writeLive(ctx, rel, label, fn) {
    const p = String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '');
    resolveInside(root, p);
    if (ctx.live) {
      const ck = await checkpoints.create([p], { label: `${label} ${p}`, step: ctx.step });
      ctx.checkpointIds.push(ck.id);
    }
    const r = fn(p);
    if (r && r.ok === false) return { error: true, text: r.error };
    if (ctx.live) {
      const text = changes.current(p);
      const abs = resolveInside(root, p);
      if (text == null) { try { fs.rmSync(abs); } catch { /* gone */ } } else { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, text); }
    }
    ctx.changed.add(p);
    emit({ type: 'change', path: p, file: changes.fileView(p) ? { path: p, added: changes.fileView(p).added, removed: changes.fileView(p).removed } : null });
    return { text: `${label} ${p}: done.` };
  }

  async function builtin(tool, a, ctx) {
    const r = await index();
    switch (tool) {
      case 'list': {
        const dir = String(a.dir || '').replace(/^\.?\/?/, '').replace(/\/+$/, '');
        const t = r.tree({ depth: 1, under: dir });
        if (!t.children.length) return { error: true, text: `No files under "${dir || '.'}".` };
        return { text: t.children.map((c) => `${c.name}${c.dir ? '/' : ''}`).join('\n') };
      }
      case 'read': {
        const p = String(a.path || '');
        const text = changes.current(p);
        if (text == null) return { error: true, text: `${p} does not exist.` };
        const lines = text.split('\n');
        const from = Math.max(1, Number(a.from) || 1);
        const to = Math.min(lines.length, Number(a.to) || (lines.length > 400 ? from + 399 : lines.length));
        return { text: `${p} (lines ${from}-${to} of ${lines.length})\n${numbered(lines.slice(from - 1, to).join('\n'), from)}` };
      }
      case 'search': {
        const s = await r.search(String(a.query || ''), { regex: !!a.regex, glob: a.glob, limit: 60 });
        return { text: s.hits.length ? s.hits.map((h) => `${h.path}:${h.line}: ${h.text.trim()}`).join('\n') : 'No matches.' };
      }
      case 'symbols': {
        const list = a.file ? r.symbols('', { file: String(a.file) }) : r.symbols(String(a.query || ''), { limit: 40 });
        return { text: list.length ? list.map((s) => `${s.path}:${s.line} ${s.kind} ${s.name}`).join('\n') : 'No symbols found.' };
      }
      case 'edit': return writeLive(ctx, a.path, 'edit', (p) => changes.proposeEdit(p, String(a.search ?? ''), String(a.replace ?? '')));
      case 'write': return writeLive(ctx, a.path, 'write', (p) => { changes.propose(p, String(a.content ?? '')); return { ok: true }; });
      case 'delete': return writeLive(ctx, a.path, 'delete', (p) => { if (changes.current(p) == null) return { ok: false, error: `${p} does not exist` }; changes.propose(p, null); return { ok: true }; });
      case 'run': {
        if (!ctx.live) return { error: true, text: 'The changes are waiting for review, so commands are not run yet.' };
        const res = await runChecked(String(a.command || ''), { signal: ctx.signal });
        return { error: res.exitCode !== 0, text: `exit ${res.exitCode}${res.timedOut ? ' (timed out)' : ''}\n${clip(`${res.stdout}\n${res.stderr}`.trim())}` };
      }
      case 'check': {
        if (!ctx.live) return { error: true, text: 'The changes are waiting for review, so checks are not run yet.' };
        const c = await check({ signal: ctx.signal });
        const offered = c.offer?.a11y ? `\n\nAn accessibility check of the pages is available but off: ${c.offer.a11y} (a11ymedic). Suggest it to the person; it runs once they turn it on.` : '';
        if (!c.ran) return { text: `This project has no tests, linter or type check configured.${offered}` };
        return { error: !c.ok, text: c.results.map((x) => `${x.kind} (${x.command}): ${x.ok ? 'passed' : `FAILED${placesLine(x.places)}\n${x.output}`}`).join('\n\n') + offered };
      }
      case 'delegate': {
        const rep = await subagent({ role: a.role, task: a.task, files: a.files }, ctx);
        return { text: rep.summary };
      }
      case 'parallel': {
        const list = Array.isArray(a.tasks) ? a.tasks.slice(0, 4) : [];
        if (!list.length) return { error: true, text: 'tasks is empty.' };
        const reps = await runSubagents(list, ctx);
        return { text: reps.map((x, i) => `[${i + 1}. ${x.role}] ${x.summary}`).join('\n\n') };
      }
      default: return { error: true, text: `Unknown tool ${tool}.` };
    }
  }

  /**
   * The tool loop. Ends with done (after the checks pass or the fix rounds run out), the step limit or a stop.
   * @returns {Promise<{ summary: string, steps: number, changed: string[], checks: any, stoppedBy?: string, checkpoints: string[] }>}
   */
  async function loop({ task, role = 'main', scope = null, live = true, signal, maxSteps = o.maxSteps ?? 40, extra = '', parentCtx = null }) {
    await index();
    const ctx = { role, scope, live, signal, step: 0, changed: parentCtx ? parentCtx.changed : new Set(), checkpointIds: parentCtx ? parentCtx.checkpointIds : [] };
    const messages = [{ role: 'system', content: systemPrompt(role, extra) }, { role: 'user', content: task }];
    // a simple edit goes to a fast coder model, hard reasoning to the strongest one (src/fastcode/route.js)
    const codeProfile = o.route === false ? null : profileOf(classifyCodeTask(task, { files: scope ? scope.length : 0 }));
    const budget = o.budgetChars ?? DEFAULT_BUDGET;
    const s = settingsStore.get();
    let fixRounds = 0;
    let lastChecks = null;
    for (let step = 1; step <= maxSteps; step++) {
      if (signal?.aborted) return finish('Stopped by the person.', 'user');
      ctx.step = step;
      emit({ type: 'thinking', role, step });
      const { action } = await decide(messages, { signal, budget, profile: codeProfile });
      emit({ type: 'step', role, step, tool: action.tool, thought: action.thought, args: summarizeArgs(action.args) });
      messages.push({ role: 'assistant', content: JSON.stringify(action) });
      if (action.tool === 'done') {
        const wrote = [...ctx.changed].length > 0;
        if (role !== 'main' || !live || !wrote) return finish(String(action.args.summary || 'Done.'));
        lastChecks = await check({ signal });
        if (lastChecks.ok || !lastChecks.ran) return finish(String(action.args.summary || 'Done.'));
        if (fixRounds >= s.maxFixRounds) return finish(`${action.args.summary || 'Done.'} The checks still fail after ${fixRounds} fix rounds.`, 'checks');
        fixRounds++;
        emit({ type: 'fix', round: fixRounds });
        messages.push({ role: 'user', content: `The checks failed (fix round ${fixRounds} of ${s.maxFixRounds}). Read the errors, fix the cause, then use done again.\n${lastChecks.results.filter((x) => !x.ok).map((x) => `${x.kind} (${x.command}):${placesLine(x.places)}\n${x.output}`).join('\n\n')}` });
        continue;
      }
      const res = await callTool(action, ctx);
      emit({ type: 'result', role, step, tool: action.tool, error: !!res.error, text: clip(res.text, 600) });
      messages.push({ role: 'user', content: `${res.error ? 'ERROR from' : 'Result of'} ${action.tool}:\n${clip(res.text)}` });
    }
    return finish(`Stopped after ${maxSteps} steps without finishing.`, 'limit');

    function finish(summary, stoppedBy) {
      return { summary, steps: ctx.step, changed: [...ctx.changed], checks: lastChecks, checkpoints: ctx.checkpointIds, ...(stoppedBy ? { stoppedBy } : {}) };
    }
  }

  async function subagent({ role, task, files }, parent) {
    const r = ['explore', 'implement', 'review'].includes(role) ? role : 'explore';
    emit({ type: 'subagent', role: r, task: String(task || '').slice(0, 300), phase: 'start' });
    let extra = '';
    if (r === 'review') extra = `Pending changes to review:\n${clip(changes.view().files.map((f) => f.patch).join('\n'), 12_000) || '(none)'}`;
    const scope = r === 'implement' ? (Array.isArray(files) ? files.map((f) => String(f).replace(/\\/g, '/')) : []) : null;
    if (r === 'implement' && !scope.length) return { role: r, summary: 'An implement sub-agent needs the list of files it may change.' };
    const out = await loop({ task: String(task || ''), role: r, scope, live: parent ? parent.live : true, signal: parent?.signal, maxSteps: 20, extra, parentCtx: r === 'implement' ? parent : null });
    emit({ type: 'subagent', role: r, phase: 'end', summary: out.summary.slice(0, 500) });
    return { role: r, summary: out.summary, changed: out.changed };
  }

  /** Several sub-agents at once. Implementers must have files that do not overlap. */
  async function runSubagents(list, parent) {
    const seen = new Set();
    for (const t of list) {
      if (t.role !== 'implement') continue;
      for (const f of t.files || []) {
        if (seen.has(f)) return list.map((x) => ({ role: x.role, summary: `Not started: two implementers would both change ${f}. Give each one its own files.` }));
        seen.add(f);
      }
    }
    // as many at once as the free RAM and the model's KV slots allow (src/fastcode/parallel.js)
    const { limit } = parallelLimit({ freeRam: o.freeRam ? o.freeRam() : null, slots: o.slots ? o.slots() : list.length, max: 4 });
    return runLimited(list, limit, (t) => subagent(t, parent));
  }

  /* ---------------------------------------------------------------- public */

  const session = {
    root,
    settings: settingsStore,
    checkpoints,
    gitflow,
    index,
    check,
    get changes() { return changes; },
    get plan() { return lastPlan; },
    /** Runs one command in the project (the window's Run): asks before anything that reaches outside it. */
    exec: (command, { signal } = {}) => runChecked(command, { signal }),
    /** Forgets the index (a file was added or removed outside the agent); the next use rebuilds it. */
    invalidate() { repo = null; },

    /** Answers a question about the code with file:line sources. Changes nothing. */
    async ask(question, { signal } = {}) {
      const r = await index();
      const places = r.relevant(question, { limit: 6 });
      const snippets = [];
      let size = 0;
      for (const p of places) {
        let text;
        try { text = r.read(p.path, { from: p.line, to: (p.endLine || p.line + 40) }); } catch { continue; }
        const block = `--- ${p.path}:${p.line}\n${numbered(text.slice(0, 3000), p.line)}`;
        if (size + block.length > (o.budgetChars ?? DEFAULT_BUDGET) * 0.6) break;
        size += block.length;
        snippets.push(block);
      }
      const ins = readInstructions(root);
      const messages = [
        { role: 'system', content: `You answer questions about a software project using the code excerpts given. Cite places as path:line. If the excerpts do not show the answer, say what is missing and which file to look at. Plain words.${ins ? `\n\nProject instructions (${ins.file}):\n${ins.text.slice(0, 4000)}` : ''}` },
        { role: 'user', content: `Project files:\n${r.treeText({ depth: 2, max: 80 })}\n\nExcerpts:\n${snippets.join('\n\n') || '(nothing matched)'}\n\nQuestion: ${question}` }
      ];
      const out = await o.chat(messages, { maxTokens: 1200, temperature: 0.2, signal });
      return { answer: String(out.text || '').trim(), sources: places.map((p) => ({ path: p.path, line: p.line })) };
    },

    /** Plan mode: a plan to show; nothing changes until it is approved. */
    async makePlan(task, { signal } = {}) {
      const r = await index();
      const places = r.relevant(task, { limit: 8 }).map((p) => `${p.path}:${p.line}`);
      const ins = readInstructions(root);
      const out = await o.chat([
        { role: 'system', content: `You plan changes to an existing software project. Answer as JSON {"summary": string, "steps": [{"title": string, "files": string[], "detail": string}]}. Three to eight concrete steps, each naming the files it touches, ending with a step that runs the tests and checks.${ins ? `\n\nProject instructions (${ins.file}):\n${ins.text.slice(0, 4000)}` : ''}` },
        { role: 'user', content: `Project files:\n${r.treeText({ depth: 3, max: 150 })}\n\nPlaces that look related: ${places.join(', ') || 'none'}\n\nTask: ${task}` }
      ], { schema: PLAN_SCHEMA, maxTokens: 1500, temperature: 0.2, signal });
      const j = out.json && typeof out.json === 'object' ? out.json : parseJsonAnswer(out.text);
      const plan = normalizePlan(j, task);
      lastPlan = { task, ...plan, state: 'proposed', at: new Date().toISOString() };
      emit({ type: 'plan', plan: lastPlan });
      return lastPlan;
    },

    /** The person edits the plan (steps replaced) before approving it. */
    editPlan(edit) {
      if (!lastPlan) throw Object.assign(new Error('there is no plan to edit'), { code: 'not_found' });
      const p = normalizePlan({ summary: edit.summary ?? lastPlan.summary, steps: edit.steps ?? lastPlan.steps }, lastPlan.task);
      lastPlan = { ...lastPlan, ...p, state: 'edited' };
      return lastPlan;
    },

    /**
     * Act mode: does the task (or the approved plan). live: false keeps every change waiting for
     * review on disk untouched; live: true writes as it goes with a checkpoint per change.
     */
    async act(task, { signal, live = true, approvedPlan, maxSteps, commit = true } = {}) {
      const plan = approvedPlan || null;
      if (plan) lastPlan = { ...plan, state: 'approved' };
      const planText = plan ? `\n\nThe approved plan (follow it):\n${plan.steps.map((st, i) => `${i + 1}. ${st.title}${st.files?.length ? ` [${st.files.join(', ')}]` : ''}${st.detail ? `: ${st.detail}` : ''}`).join('\n')}` : '';
      changes = createChangeSet({ root, title: String(task).slice(0, 120) });
      emit({ type: 'act', task, live });
      const out = await loop({ task: `${task}${planText}`, live, signal, maxSteps });
      let git = null;
      if (live && commit && out.changed.length && !out.stoppedBy) {
        try { git = await gitflow.afterStep({ task, passing: !out.checks || out.checks.ok || !out.checks.ran }); } catch (err) { git = { error: String(err.message || err) }; }
        if (git) emit({ type: 'git', ...git });
      }
      if (plan) lastPlan = { ...lastPlan, state: out.stoppedBy ? 'stopped' : 'done' };
      return { ...out, review: changes.view(), git };
    },

    /** Accept or reject hunks of the current change set. In live mode a reject puts that hunk back on disk. */
    async decide(file, hunk, decision, { live = true } = {}) {
      const v = changes.decide(file, hunk, decision);
      if (live && decision === 'reject') await changes.apply({ checkpoints, pendingAs: 'accept', label: `reject in ${file}` });
      return v;
    },

    /** Writes the accepted hunks of changes kept for review (live: false). */
    async applyReviewed() {
      return changes.apply({ checkpoints, pendingAs: 'reject', label: changes.title || 'reviewed changes' });
    },

    async undo(id) {
      const r = id ? await checkpoints.undo(id) : await checkpoints.undoLast();
      if (repo) repo = null;
      return r;
    },

    runSubagents: (list, { signal } = {}) => runSubagents(list, { live: true, signal, changed: new Set(), checkpointIds: [] }),
    review: ({ signal } = {}) => subagent({ role: 'review', task: 'Review the pending changes and list concrete problems with file:line, or say they look right.' }, { live: true, signal, changed: new Set(), checkpointIds: [] }),

    /** Writes a starting HIVEDESK.md from what the project shows (never overwrites one). */
    async init() {
      if (readInstructions(root)) return { created: false, reason: 'the project already has instructions' };
      const r = await index();
      const c = checksOf();
      const lines = ['# Project instructions', '', 'The coding agent reads this file before every task. Edit it freely.', '', '## Commands', ''];
      if (c.test) lines.push(`- Tests: \`${c.test}\``);
      if (c.lint) lines.push(`- Lint: \`${c.lint}\``);
      if (c.typecheck) lines.push(`- Type check: \`${c.typecheck}\``);
      if (c.a11y) lines.push(`- Accessibility: \`${c.a11y}\``);
      else if (a11yCheckFor(root)) lines.push(`- Accessibility (optional, turn it on in the project settings): \`${a11yCheckFor(root)}\``);
      if (!c.test && !c.lint && !c.typecheck) lines.push('- (no test command found yet)');
      lines.push('', '## Layout', '', '```', r.treeText({ depth: 2, max: 60 }), '```', '', '## Rules', '', '- Keep changes small and in the style of the nearby code.', '- Run the tests before finishing.', '');
      fs.writeFileSync(path.join(root, 'HIVEDESK.md'), lines.join('\n'));
      return { created: true, file: 'HIVEDESK.md' };
    }
  };
  return session;
}

function summarizeArgs(a) {
  const out = {};
  for (const [k, v] of Object.entries(a || {})) out[k] = typeof v === 'string' && v.length > 160 ? `${v.slice(0, 160)}...` : v;
  return out;
}

/** The line "Where it fails: a.js:12, b.ts:4" for the model, or nothing. */
function placesLine(places) {
  return places?.length ? `\nWhere it fails: ${places.map((p) => `${p.file}:${p.line}`).join(', ')}` : '';
}

/** A plan in a fixed shape (bad model output becomes a one-step plan). */
export function normalizePlan(j, task) {
  const steps = Array.isArray(j?.steps) ? j.steps.slice(0, 12).map((s) => ({
    title: String(s?.title || s || '').slice(0, 300),
    files: Array.isArray(s?.files) ? s.files.map(String).slice(0, 20) : [],
    detail: String(s?.detail || '').slice(0, 1000)
  })).filter((s) => s.title) : [];
  return { summary: String(j?.summary || task || '').slice(0, 1000), steps: steps.length ? steps : [{ title: String(task).slice(0, 300), files: [], detail: '' }] };
}

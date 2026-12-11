// Matrix missions, one sub-agent: runs a step with its role, a few model turns, and actions in JSON: call a tool
// (MCP servers and the built in tools), do something on the computer (the screen control loop), or finish with
// the result and the files it made. Every action that writes, sends, deletes, pays or installs goes through
// the same confirmation rule as the rest of the app (the tool layer and the control loop ask the person).
import { parseJsonLoose, safeFileName } from './plan.js';

export const MAX_TURNS = 6;
const MAX_RESULT = 6000;
const MAX_INPUT = 5000;

export const ROLE_PROMPTS = {
  researcher: 'You are the researcher of the team. Find facts with the tools you have and summarize them clearly, with the source (address or document) of each fact. Never invent sources.',
  writer: 'You are the writer of the team. Write complete, well organized text in plain language, ready to use, in the language of the goal.',
  coder: 'You are the programmer of the team. Write complete, working code or data files, never placeholders or skeletons. Keep each file self-contained.',
  reviewer: 'You are the reviewer of the team. Check the results you are given against the goal. List concrete problems, or say it is fine. Be short and specific.'
};

export const ACTION_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['tool', 'computer', 'finish'] },
    say: { type: 'string' },
    tool: { type: 'string' },
    args: { type: 'object' },
    goal: { type: 'string' },
    result: { type: 'string' },
    verdict: { type: 'string', enum: ['ok', 'revise'] },
    files: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, content: { type: 'string' } }, required: ['name', 'content'] } }
  },
  required: ['action']
};

/** The system message of a step. */
export function stepSystem({ role, tools = [], computer = false, file = '' }) {
  const lines = [ROLE_PROMPTS[role] || ROLE_PROMPTS.writer, '', 'You work on your own: do not ask the person questions; make sensible choices and say which ones you made.'];
  if (tools.length) {
    lines.push('', 'Tools you may call:');
    for (const t of tools) lines.push(`- ${t.id}: ${String(t.description || t.title || '').slice(0, 200)}${t.mode === 'ask' ? ' (the person is asked first)' : ''}`);
  }
  if (computer) lines.push('', 'You may also act on the computer screen (open apps, click, type) with {"action":"computer","goal":"what to do on the screen"}. Use it only when no tool can do it.');
  lines.push('', 'Answer each turn with one JSON object:');
  if (tools.length) lines.push('{"action":"tool","tool":"<tool id>","args":{...},"say":"one short sentence"}');
  lines.push('{"action":"finish","result":"your full result","files":[{"name":"file.ext","content":"..."}]' + (role === 'reviewer' ? ',"verdict":"ok" or "revise"' : '') + '}');
  if (file) lines.push(`Save your main result as the file "${file}".`);
  return lines.join('\n');
}

/** The user message of a step: the goal, the task, and the results of the steps it needs. */
export function stepInput({ goal, step, inputs = [], notes = '' }) {
  const parts = [`Mission goal: ${goal}`, '', `Your step: ${step.title}`, step.task];
  for (const x of inputs) parts.push('', `Result of "${x.title}" (${x.role}):`, String(x.output || '').slice(0, MAX_INPUT), ...(x.files?.length ? [`Files: ${x.files.join(', ')}`] : []));
  if (notes) parts.push('', `The reviewer asked for these changes, fix them: ${notes}`);
  return parts.join('\n');
}

/**
 * Runs one step to its result.
 * @param {{ goal: string, step: object, inputs?: object[], notes?: string,
 *   turn: (messages: object[], options: object) => Promise<{ text: string, json?: any, promptTokens?: number, completionTokens?: number }>,
 *   tools?: object[], callTool?: (id: string, args: object) => Promise<{ ok: boolean, refused?: boolean, text: string }>,
 *   computer?: ((goal: string) => Promise<{ done: boolean, say?: string, stoppedBy?: string }>) | null,
 *   gate?: () => Promise<void>, log?: (kind: string, text: string, extra?: object) => void, signal?: AbortSignal, maxTurns?: number }} o
 * @returns {Promise<{ output: string, files: Array<{ name: string, content: string }>, verdict: 'ok'|'revise'|null, turns: number, toolCalls: number, tokens: number }>}
 */
export async function runStep(o) {
  const log = o.log || (() => {});
  const tools = o.tools || [];
  const known = new Set(tools.map((t) => t.id));
  const messages = [
    { role: 'system', content: stepSystem({ role: o.step.role, tools, computer: !!o.computer, file: o.step.file }) },
    { role: 'user', content: stepInput(o) }
  ];
  let turns = 0;
  let toolCalls = 0;
  let tokens = 0;
  let last = '';
  const max = o.maxTurns ?? MAX_TURNS;
  while (turns < max) {
    if (o.signal?.aborted) throw abortError();
    if (o.gate) await o.gate();
    const r = await o.turn(messages, { schema: ACTION_SCHEMA, maxTokens: 2500, temperature: 0.4, signal: o.signal });
    turns++;
    tokens += (r?.promptTokens || 0) + (r?.completionTokens || 0);
    last = String(r?.text || '');
    const a = r?.json && typeof r.json === 'object' ? r.json : parseJsonLoose(last);
    if (!a || !a.action) {
      // Plain text: take it as the result (saved as the step's file when it has one).
      return finish({ result: last }, o.step, { turns, toolCalls, tokens });
    }
    if (a.say) log('say', String(a.say).slice(0, 300));
    const lastTurn = turns >= max;
    if (a.action === 'tool' && !lastTurn) {
      const id = String(a.tool || '');
      let text;
      if (!known.has(id) || !o.callTool) text = `There is no tool called ${id}. Use one of: ${[...known].join(', ') || 'none'}, or finish.`;
      else {
        toolCalls++;
        log('tool', id, { args: a.args || {} });
        try {
          const res = await o.callTool(id, a.args && typeof a.args === 'object' ? a.args : {});
          text = res.refused ? 'The person said no, so this did not run. Continue without it.' : String(res.text || (res.ok ? 'Done.' : 'The tool failed.')).slice(0, MAX_RESULT);
          log(res.refused ? 'refused' : res.ok === false ? 'tool_error' : 'tool_done', id);
        } catch (err) {
          text = `The tool failed: ${String(err?.message || err).slice(0, 300)}`;
          log('tool_error', id);
        }
      }
      messages.push({ role: 'assistant', content: JSON.stringify(a).slice(0, 3000) }, { role: 'user', content: `Tool result:\n${text}\n\nContinue: another action, or finish.` });
      continue;
    }
    if (a.action === 'computer' && !lastTurn) {
      let text;
      if (!o.computer) text = 'Acting on the screen is not available here. Continue without it.';
      else {
        toolCalls++;
        log('computer', String(a.goal || '').slice(0, 300));
        try {
          const res = await o.computer(String(a.goal || ''));
          text = res.done ? `Done on the screen. ${res.say || ''}` : `Stopped on the screen (${res.stoppedBy || 'not finished'}). ${res.say || ''}`;
        } catch (err) { text = `Acting on the screen failed: ${String(err?.message || err).slice(0, 300)}`; }
      }
      messages.push({ role: 'assistant', content: JSON.stringify(a).slice(0, 3000) }, { role: 'user', content: `${text}\n\nContinue: another action, or finish.` });
      continue;
    }
    if (a.action !== 'finish') {
      // A tool or screen action on the last turn: ask for the result instead.
      messages.push({ role: 'assistant', content: JSON.stringify(a).slice(0, 3000) }, { role: 'user', content: 'No more actions: finish now with your result.' });
      if (lastTurn) {
        const f = await o.turn(messages, { schema: ACTION_SCHEMA, maxTokens: 2500, temperature: 0.3, signal: o.signal });
        tokens += (f?.promptTokens || 0) + (f?.completionTokens || 0);
        const b = f?.json && typeof f.json === 'object' ? f.json : parseJsonLoose(f?.text);
        return finish(b || { result: String(f?.text || '') }, o.step, { turns: turns + 1, toolCalls, tokens });
      }
      continue;
    }
    return finish(a, o.step, { turns, toolCalls, tokens });
  }
  return { output: last.trim(), files: [], verdict: null, turns, toolCalls, tokens };
}

function finish(a, step, counts) {
  const files = [];
  for (const f of Array.isArray(a.files) ? a.files.slice(0, 20) : []) {
    const name = safeFileName(f?.name);
    if (name && typeof f.content === 'string' && f.content.trim()) files.push({ name, content: f.content.slice(0, 2_000_000) });
  }
  const output = String(a.result || '').trim();
  // A writer or coder step with a file name and no file: its result is the file.
  if (!files.length && step.file && output && step.role !== 'reviewer') files.push({ name: step.file, content: output });
  const verdict = a.verdict === 'revise' ? 'revise' : a.verdict === 'ok' ? 'ok' : null;
  return { output: output || (files.length ? `Files: ${files.map((f) => f.name).join(', ')}` : ''), files, verdict, ...counts };
}

function abortError() { return Object.assign(new Error('cancelled'), { code: 'cancelled' }); }

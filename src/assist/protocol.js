// The tool protocol of the chat model. It works with any local model, no native function calling needed:
// the model answers with a fenced block
//   ```tool
//   {"tool": "calculator", "args": {"expression": "2*(3+4)"}}
//   ```
// and gets the result back as a message that starts with "TOOL RESULT". The parser is lenient: it also takes
// <tool_call>{...}</tool_call> (the tag many open models are trained on), ```json blocks with a "tool" or
// "name" key, single quotes, trailing commas and unquoted keys. Isomorphic, no imports.

export const MAX_CALLS_DEFAULT = 4;

/** Lenient JSON: the strict parse first, then common repairs of what small models write. */
export function looseJson(src) {
  const s = String(src ?? '').trim();
  if (!s) return undefined;
  try { return JSON.parse(s); } catch { /* repair below */ }
  let r = s
    .replace(/^[^{[]*/, '').replace(/[^}\]]*$/, '')
    .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/,\s*([}\]])/g, '$1');
  try { return JSON.parse(r); } catch { /* more repairs */ }
  // Single quoted strings to double quoted, unquoted keys quoted.
  r = r.replace(/'((?:[^'\\]|\\.)*)'/g, (_, body) => JSON.stringify(body.replace(/\\'/g, "'")))
    .replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":');
  try { return JSON.parse(r); } catch { return undefined; }
}

/** The JSON object that starts at s[i] (balanced braces, strings respected), or null. */
export function balancedObject(s, i) {
  if (s[i] !== '{') return null;
  let depth = 0, str = null, esc = false;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (str) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === str) str = null;
      continue;
    }
    if (c === '"' || c === "'") str = c;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return s.slice(i, j + 1);
  }
  return null;
}

function normalize(obj, known) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const fn = obj.function && typeof obj.function === 'object' ? obj.function : null;
  const name = String(obj.tool ?? obj.name ?? fn?.name ?? '').trim();
  // MCP tools are named <server id>__<tool>: server ids have hyphens and the whole name can be long.
  if (!name || !/^[a-z][\w.-]{1,120}$/i.test(name)) return null;
  if (known && !known.has(name)) return { tool: name, args: {}, unknown: true };
  let args = obj.args ?? obj.arguments ?? obj.parameters ?? obj.input ?? fn?.arguments ?? {};
  if (typeof args === 'string') args = looseJson(args) ?? { input: args };
  if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
  return { tool: name, args };
}

/**
 * Finds the tool calls in a model answer.
 * @param {string} text
 * @param {{ known?: Iterable<string> }} [o] the tool names that exist (others come back with unknown: true)
 * @returns {{ calls: Array<{ tool: string, args: object, unknown?: boolean }>, before: string }}
 *   before: the text before the first call (some models think aloud first).
 */
export function parseToolCalls(text, o = {}) {
  const s = String(text ?? '');
  const known = o.known ? new Set(o.known) : null;
  const calls = [];
  let first = -1;
  const add = (raw, at) => {
    const obj = looseJson(raw);
    const list = Array.isArray(obj) ? obj : [obj];
    let ok = false;
    for (const it of list) { const c = normalize(it, known); if (c) { calls.push(c); ok = true; } }
    if (ok && (first < 0 || at < first)) first = at;
    return ok;
  };
  const fence = /```[ \t]*(tool|tool_call|json|tool_code)?[ \t]*\n([\s\S]*?)(?:```|$)/g;
  let m;
  while ((m = fence.exec(s))) {
    const lang = (m[1] || '').toLowerCase();
    const body = m[2];
    if (lang === 'json' || !lang) { if (!/"(tool|name)"\s*:/.test(body) || !/"(args|arguments|parameters)"|"tool"\s*:/.test(body)) continue; }
    add(body, m.index);
  }
  const tag = /<(tool_call|tool)>([\s\S]*?)(?:<\/\1>|$)/g;
  while ((m = tag.exec(s))) add(m[2], m.index);
  if (!calls.length) {
    // A bare object at the very start: {"tool": ...}
    const t = s.trimStart();
    if (t.startsWith('{') && /^\{\s*["']?(tool|name)["']?\s*:/.test(t)) {
      const obj = balancedObject(t, 0);
      if (obj) add(obj, s.length - t.length);
    }
  }
  return { calls, before: first > 0 ? s.slice(0, first).trim() : '' };
}

/**
 * Decides early whether a streamed answer is a tool call, so tool JSON is never shown to the person.
 * Returns 'tool', 'text' or 'wait' (not enough characters yet).
 */
export function streamKind(prefix) {
  const s = String(prefix ?? '').trimStart();
  if (!s) return 'wait';
  const markers = ['```tool', '<tool_call>', '<tool>', '{"tool"', '{ "tool"', '```json\n{"tool"', '```json\n{ "tool"', '```tool_call'];
  for (const m of markers) {
    if (s.startsWith(m)) return 'tool';
    if (m.startsWith(s)) return 'wait';
  }
  return 'text';
}

/**
 * The tool instructions added to the system prompt.
 * @param {Array<{ name: string, description: string, params: Record<string, string> }>} tools
 * @param {{ maxCalls?: number }} [o]
 */
export function toolInstructions(tools, o = {}) {
  if (!tools?.length) return '';
  const lines = [
    'You can use tools. Use one when it gives a better answer than guessing: exact math, statistics, code to run, the user\'s documents, or current facts.',
    'To call a tool, answer with ONLY this block and nothing else, then wait for the result:',
    '```tool',
    '{"tool": "<name>", "args": {<arguments>}}',
    '```',
    'Tools:'
  ];
  for (const t of tools) {
    const params = Object.entries(t.params || {}).map(([k, v]) => `"${k}": ${v}`).join(', ');
    lines.push(`- ${t.name}: ${t.description} Args: {${params}}`);
  }
  lines.push(`At most ${o.maxCalls || MAX_CALLS_DEFAULT} tool calls per answer. When you have what you need, write the final answer for the person (no tool block).`);
  lines.push('When you use information from a numbered source, cite it as [1], [2] right after the sentence. Never invent sources or numbers.');
  return lines.join('\n');
}

/** The message that gives a tool result back to the model. */
export function resultMessage(call, result) {
  const body = String(result?.text ?? '').slice(0, 6000);
  const head = result?.error ? `TOOL RESULT (${call.tool}, failed)` : `TOOL RESULT (${call.tool})`;
  return { role: 'user', content: `${head}:\n${body}\n\nContinue: call another tool if you must, or write the final answer.` };
}

// One assisted answer: the tool loop (the model calls tools in ```tool blocks, gets numbered results back,
// then answers citing [1], [2]) and the self-check pass (draft, verify against the tool results and sources,
// then a corrected answer when the check finds problems). What runs comes from the effort plan:
//   plan = { tools: boolean, selfCheck: boolean, rounds: number, web?: boolean, maxCalls?: number }
// (see briefs/contracts.md "Assisted turn"). Isomorphic apart from the toolset passed in.
import { parseToolCalls, streamKind, toolInstructions, resultMessage, looseJson, MAX_CALLS_DEFAULT } from './protocol.js';

/** A plan with every field set and within bounds. */
export function normalizePlan(p = {}) {
  return {
    tools: p.tools === true,
    selfCheck: p.selfCheck === true,
    rounds: Math.max(0, Math.min(3, Math.floor(Number(p.rounds ?? (p.selfCheck ? 1 : 0)) || 0))),
    web: p.web === true,
    maxCalls: Math.max(1, Math.min(8, Math.floor(Number(p.maxCalls) || MAX_CALLS_DEFAULT)))
  };
}

/** The text a source shows the model, with its number. */
export function sourceBlock(n, s) {
  const where = s.kind === 'doc' ? `${s.doc || s.title}${s.page ? `, page ${s.page}` : ''}` : `${s.title} (${s.url})`;
  return `[${n}] ${where}\n${String(s.text || '').slice(0, 2500)}`;
}

/** Removes tool blocks the model left in a final answer. */
export function stripToolBlocks(text) {
  return String(text || '')
    .replace(/```[ \t]*(tool|tool_call)[ \t]*\n[\s\S]*?(```|$)/g, '')
    .replace(/<(tool_call|tool)>[\s\S]*?(<\/\1>|$)/g, '')
    .replace(/^\s*TOOL RESULT[^\n]*\n/gm, '')
    .trim();
}

/** The [n] numbers cited in a text. */
export function citedNumbers(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(/\[(\d{1,2})(?:\s*[,;]\s*(\d{1,2}))*\]/g)) {
    for (const n of m[0].match(/\d+/g)) out.add(Number(n));
  }
  return out;
}

/** Reads the verdict of a check turn: { ok, problems }. Anything unreadable counts as ok (no blind rewrite). */
export function parseVerdict(text) {
  const j = looseJson(String(text || '').replace(/^[\s\S]*?(\{)/, '$1'));
  if (j && typeof j === 'object') {
    const problems = (Array.isArray(j.problems) ? j.problems : []).map((p) => String(p).slice(0, 400)).filter(Boolean).slice(0, 8);
    return { ok: j.ok !== false || !problems.length, problems };
  }
  return { ok: true, problems: [] };
}

/**
 * @param {{
 *   turn: (messages: Array<{role:string, content:string}>, o: { maxTokens?: number, temperature?: number, onToken?: (t: string) => void, signal?: AbortSignal }) => Promise<{ text: string }>,
 *   messages: Array<{role:string, content:string}>,   // the fitted conversation, the system message first
 *   plan?: object, toolset?: { list: Function, run: Function } | null,
 *   onToken?: (t: string) => void, onReset?: () => void, onEvent?: (e: object) => void,
 *   signal?: AbortSignal, maxTokens?: number, temperature?: number,
 *   sources?: Array<object>,  // sources found before the answer (documents retrieved up front), numbered [1], [2] first
 *   ttc?: { name: string, run: (messages: any[], o: { onToken?: Function }) => Promise<{ text: string }> }  // test-time compute
 * }} o
 * @returns {Promise<{ text: string, sources: Array<object>, toolCalls: Array<object>, check: { rounds: number, revised: boolean, problems: string[] } }>}
 */
export async function runAssisted(o) {
  const plan = normalizePlan(o.plan);
  const emit = (e) => { try { o.onEvent?.(e); } catch { /* the UI is optional */ } };
  // Test-time compute (src/chat/ttc.js, "Think more" and "Maximum"): the strategy writes the answer with its own
  // tool checks (recomputed math, code run in the sandbox) instead of the tool loop.
  const ttc = o.ttc && typeof o.ttc.run === 'function' ? o.ttc : null;
  const tools = plan.tools && o.toolset && !ttc ? o.toolset.list(plan) : [];
  const names = tools.map((t) => t.name);
  const base = o.messages.map((m) => ({ role: m.role, content: m.content }));
  if (tools.length) {
    const extra = toolInstructions(tools, { maxCalls: plan.maxCalls });
    if (base[0]?.role === 'system') base[0] = { role: 'system', content: `${base[0].content}\n\n${extra}` };
    else base.unshift({ role: 'system', content: extra });
  }
  const sources = [];
  const toolCalls = [];
  const evidence = [];
  if (o.sources?.length) {
    const blocks = o.sources.slice(0, 8).map((x) => { sources.push(x); return sourceBlock(sources.length, x); });
    const extra = `Sources from the person's own documents that may help (cite them as [n] when you use them, ignore them when they do not fit):\n\n${blocks.join('\n\n')}`;
    if (base[0]?.role === 'system') base[0] = { role: 'system', content: `${base[0].content}\n\n${extra}` };
    else base.unshift({ role: 'system', content: extra });
    evidence.push(`documents: ${blocks.join('\n\n').slice(0, 3000)}`);
  }
  const convo = [...base];
  let shown = false; // whether any text of this answer reached the person
  let text = '';

  /** One model turn whose stream is held back while it might be a tool call. */
  async function streamedTurn(msgs, allowTools) {
    let buf = '', mode = allowTools ? 'wait' : 'text';
    const onToken = (t) => {
      if (mode === 'tool') return;
      if (mode === 'text') { shown = true; o.onToken?.(t); return; }
      buf += t;
      mode = streamKind(buf);
      if (mode === 'text') { shown = true; o.onToken?.(buf); buf = ''; }
    };
    const r = await o.turn(msgs, { maxTokens: o.maxTokens, temperature: o.temperature, onToken, signal: o.signal });
    const out = String(r?.text ?? '');
    if (mode === 'wait' && buf && !parseToolCalls(out, { known: names }).calls.length) { shown = true; o.onToken?.(buf); }
    return out;
  }

  let calls = 0;
  if (ttc) {
    emit({ type: 'ttc', phase: 'start', strategy: ttc.name || '' });
    const r = await ttc.run(convo, { onToken: (t) => { shown = true; o.onToken?.(t); } });
    text = String(r?.text ?? '');
  }
  for (let step = 0; !ttc && step <= plan.maxCalls; step++) {
    const allow = tools.length > 0 && calls < plan.maxCalls;
    const out = await streamedTurn(convo, allow);
    const parsed = allow ? parseToolCalls(out, { known: names }) : { calls: [] };
    if (!parsed.calls.length) { text = out; break; }
    if (shown) { o.onReset?.(); shown = false; }
    convo.push({ role: 'assistant', content: out.slice(0, 4000) });
    const results = [];
    for (const call of parsed.calls.slice(0, plan.maxCalls - calls)) {
      calls++;
      emit({ type: 'tool', phase: 'start', tool: call.tool, args: call.args });
      const r = call.unknown ? { error: true, text: `There is no tool called ${call.tool}. Use one of: ${names.join(', ')}.` } : await o.toolset.run(call, { plan, signal: o.signal });
      let body = r.text || '';
      if (r.sources?.length) {
        const blocks = r.sources.map((s) => { sources.push(s); return sourceBlock(sources.length, s); });
        body = [body, ...blocks].filter(Boolean).join('\n\n');
      }
      toolCalls.push({ tool: call.tool, args: call.args, ok: !r.error });
      evidence.push(`${call.tool}: ${body.slice(0, 3000)}`);
      emit({ type: 'tool', phase: 'done', tool: call.tool, ok: !r.error, sources: r.sources?.length || 0 });
      results.push(resultMessage(call, { text: body, error: r.error }).content);
    }
    convo.push({ role: 'user', content: results.join('\n\n') + (calls >= plan.maxCalls ? '\n\nNo more tool calls are allowed: write the final answer now.' : '') });
    if (o.signal?.aborted) break;
  }
  text = stripToolBlocks(text);
  if (!text.trim() && !o.signal?.aborted) {
    // A broken tool block or an empty answer: ask once more for a plain answer.
    if (shown) { o.onReset?.(); shown = false; }
    text = stripToolBlocks(await streamedTurn([...convo, { role: 'user', content: 'Write the final answer for the person now, in plain text, without any tool block.' }], false));
  }

  // Self-check: verify the draft, rewrite only when the check names concrete problems.
  const check = { rounds: 0, revised: false, problems: [] };
  if (plan.selfCheck && plan.rounds > 0 && text && !o.signal?.aborted) {
    const question = [...o.messages].reverse().find((m) => m.role === 'user')?.content || '';
    for (let r = 0; r < plan.rounds; r++) {
      emit({ type: 'check', phase: 'start', round: r + 1 });
      const verdictText = await o.turn([
        { role: 'system', content: 'You are a careful fact checker. Check the draft answer against the question and the evidence (tool results and sources). Look for wrong numbers, wrong math, claims the sources contradict, invented citations, and parts of the question left unanswered. Reply with JSON only: {"ok": true} or {"ok": false, "problems": ["..."]}.' },
        { role: 'user', content: `QUESTION:\n${question.slice(0, 6000)}\n\nEVIDENCE:\n${evidence.join('\n\n').slice(0, 8000) || '(no tools were used)'}\n\nDRAFT:\n${text.slice(0, 8000)}` }
      ], { maxTokens: 400, temperature: 0, signal: o.signal, purpose: 'check' }).then((x) => String(x?.text || '')).catch(() => '');
      check.rounds++;
      const v = parseVerdict(verdictText);
      emit({ type: 'check', phase: 'done', round: r + 1, ok: v.ok, problems: v.problems });
      if (v.ok) break;
      check.problems.push(...v.problems);
      if (shown) { o.onReset?.(); shown = false; }
      const fixed = await streamedTurn([
        ...convo,
        { role: 'assistant', content: text },
        { role: 'user', content: `A check of your answer found these problems:\n- ${v.problems.join('\n- ')}\n\nWrite the corrected final answer for the person (the whole answer, not a list of changes). Keep correct parts and the [n] citations.` }
      ], false);
      text = stripToolBlocks(fixed) || text;
      check.revised = true;
      if (o.signal?.aborted) break;
    }
  }

  const cited = citedNumbers(text);
  const numbered = sources.map((s, i) => ({ n: i + 1, kind: s.kind, title: s.title, ...(s.url ? { url: s.url } : {}), ...(s.doc ? { doc: s.doc } : {}), ...(s.page ? { page: s.page } : {}), snippet: String(s.text || '').slice(0, 280), cited: cited.has(i + 1) }));
  return { text, sources: numbered, toolCalls, check };
}

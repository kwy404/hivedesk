// Self-made tools: when practice in one area keeps failing, the loop asks the model for a small JavaScript tool
// (a pure function) with unit tests, runs the tests in the sandbox (src/assist/sandbox.js: no files, no network,
// no processes, a small heap and a timeout) and keeps the tool only when every test passes AND the person
// approves it. Approved tools run in the same sandbox. Stored in <home>/evolve/tools.json.
import fs from 'node:fs';
import path from 'node:path';
import { guardChange, HARD_CAPS } from './limits.js';
import { harness } from './verify.js';

export const TOOL_SCHEMA = {
  type: 'object',
  properties: {
    name: { type: 'string' },
    description: { type: 'string' },
    fn: { type: 'string' },
    code: { type: 'string' },
    tests: { type: 'array', items: { type: 'array' } }
  },
  required: ['name', 'description', 'fn', 'code', 'tests']
};

// a tool is a pure function: no modules, no host objects, no dynamic code
const FORBIDDEN = /\b(?:require|import|process|globalThis|global|fetch|XMLHttpRequest|WebSocket|eval|Function|child_process|Deno|Bun|setInterval)\b/;

/** Why a tool's code is refused before it runs, or null. */
export function staticCheck(code, fn) {
  const c = String(code || '');
  if (!c.trim()) return 'no code';
  if (c.length > HARD_CAPS.toolCodeChars) return 'the code is too long';
  const m = FORBIDDEN.exec(c);
  if (m) return `the code uses ${m[0]}, which a tool may not use`;
  if (!/^[A-Za-z_$][\w$]{0,40}$/.test(String(fn || ''))) return 'bad function name';
  if (!new RegExp(`\\bfunction\\s+${fn}\\b|\\b(?:const|let|var)\\s+${fn}\\s*=`).test(c)) return `the code does not define ${fn}`;
  return null;
}

/**
 * @param {{ file?: string | null, runJs: (code: string) => Promise<{ ok: boolean, output?: string, result?: any, error?: string }>, now?: () => number }} o
 */
export function createToolShop(o) {
  const now = o.now || Date.now;
  let list = [];
  if (o.file) { try { const d = JSON.parse(fs.readFileSync(o.file, 'utf8')); if (Array.isArray(d)) list = d; } catch { /* new */ } }
  const save = () => {
    if (!o.file) return;
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    fs.writeFileSync(`${o.file}.tmp`, JSON.stringify(list, null, 1));
    fs.renameSync(`${o.file}.tmp`, o.file);
  };
  const find = (id) => list.find((t) => t.id === id);

  /** Runs a tool's tests in the sandbox. */
  async function test(t) {
    const why = staticCheck(t.code, t.fn);
    if (why) return { ok: false, passed: 0, total: (t.tests || []).length, why };
    const n = (t.tests || []).length;
    if (n < 2) return { ok: false, passed: 0, total: n, why: 'a tool needs at least two tests' };
    const r = await o.runJs(harness(t.code, t.fn, t.tests));
    if (!r?.ok) return { ok: false, passed: 0, total: n, why: String(r?.error || 'error').slice(0, 200) };
    const passed = Number(String(r.output || '').match(/__pass=(\d+)/)?.[1]) || 0;
    return { ok: passed === n, passed, total: n, ...(passed === n ? {} : { why: `${passed} of ${n} tests passed` }) };
  }

  return {
    list: () => list.map((t) => ({ ...t })),
    /**
     * Asks the model for a tool for an area that keeps failing, tests it, and keeps it waiting for approval.
     * @param {{ turn: Function, area: string, failures: string[], meter?: any, signal?: AbortSignal }} q
     */
    async propose(q) {
      q.meter?.turn();
      const r = await q.turn({
        workerId: 'evolve', purpose: 'tool', noRetry: true, signal: q.signal,
        messages: [
          { role: 'system', content: 'You write one small pure JavaScript function that helps with a kind of task, plus tests as [[args], expected] pairs. No modules, no network, no files, no global objects. Reply with JSON only.' },
          { role: 'user', content: `Area: ${q.area}. These practice answers failed their checks:\n${q.failures.slice(0, 6).map((f) => `- ${String(f).slice(0, 200)}`).join('\n')}\nWrite a tool function that would make these right.` }
        ],
        options: { schema: TOOL_SCHEMA, maxTokens: 1400, temperature: 0.3 }
      });
      const j = r?.json || {};
      const name = String(j.name || j.fn || '').slice(0, 40);
      guardChange({ kind: 'tool', set: { name } });
      const t = { id: `t${now().toString(36)}`, at: now(), area: String(q.area).slice(0, 40), name, description: String(j.description || '').slice(0, 300), fn: String(j.fn || ''), code: String(j.code || ''), tests: Array.isArray(j.tests) ? j.tests.slice(0, 20) : [] };
      const res = await test(t);
      t.test = res;
      t.status = res.ok ? 'waiting' : 'failed';
      list.push(t);
      if (list.length > 60) list = list.slice(-60);
      save();
      return { ...t };
    },
    /** The person's yes: only a tool whose tests passed can be approved. */
    approve(id) {
      const t = find(id);
      if (!t) throw Object.assign(new Error('no such tool'), { code: 'not_found' });
      if (!t.test?.ok) throw Object.assign(new Error('only a tool whose tests passed can be added'), { code: 'conflict' });
      t.status = 'approved';
      t.approvedAt = now();
      save();
      return { ...t };
    },
    reject(id) {
      const t = find(id);
      if (!t) throw Object.assign(new Error('no such tool'), { code: 'not_found' });
      t.status = 'rejected';
      save();
      return { ...t };
    },
    /** Runs an approved tool in the sandbox. */
    async run(name, args = []) {
      const t = list.find((x) => x.name === name && x.status === 'approved');
      if (!t) throw Object.assign(new Error('no approved tool with that name'), { code: 'not_found' });
      const r = await o.runJs(`${t.code}\n;console.log('__out=' + JSON.stringify(${t.fn}(...${JSON.stringify(Array.isArray(args) ? args : [args])})));`);
      if (!r?.ok) throw Object.assign(new Error(String(r?.error || 'the tool failed')), { code: 'tool_failed' });
      const m = String(r.output || '').match(/__out=(.*)/);
      return m ? JSON.parse(m[1]) : null;
    },
    test
  };
}

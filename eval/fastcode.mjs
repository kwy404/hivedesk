#!/usr/bin/env node
// Fast code writing, before and after, on a fixed set of edit tasks (eval/sets/coding-speed.json).
//   before: the model writes the whole file again (the old way)
//   after:  the model answers with SEARCH/REPLACE blocks, merged without a model by src/fastcode/apply.js
// The same brain runs both; each answer is checked by running the item's tests in the sandbox.
//   node eval/fastcode.mjs --brain fake
//   node eval/fastcode.mjs --brain gguf:/models/qwen2.5-coder-1.5b.gguf --out speed.json
// Prints one JSON line per item and mode, and a summary with time and tokens per mode and the speedup.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openBrain } from './brains.mjs';
import { parseBlocks, applyBlocks } from '../src/fastcode/apply.js';
import { harness, firstCode } from '../src/evolve/verify.js';
import { runSandboxed } from '../src/assist/sandbox.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const spec = arg('brain', 'fake');
const only = arg('only', '');
const set = JSON.parse(fs.readFileSync(path.join(here, 'sets', 'coding-speed.json'), 'utf8'));
const items = set.items.filter((it) => !only || only.split(',').includes(it.id));

const SYSTEM_WHOLE = 'You edit code. Reply with the complete new file in one js code block and nothing else.';
const SYSTEM_DIFF = [
  'You edit code. Reply only with SEARCH/REPLACE blocks, no other text:',
  'utils.js', '<<<<<<< SEARCH', '(exact lines from the file)', '=======', '(the new lines)', '>>>>>>> REPLACE',
  'Copy the SEARCH lines exactly, and keep them short: only the lines that change plus one line of context.'
].join('\n');

const prompt = (it) => `File utils.js:\n\`\`\`js\n${it.source}\`\`\`\n\nTask: ${it.task}`;

// The fake brain answers with the reference edit, so the pipeline (merge, tests, counting) runs without a model.
const byTask = new Map(items.map((it) => [it.task, it]));
const fakeAnswer = (messages) => {
  const sys = String(messages[0]?.content || '');
  const user = String(messages.at(-1)?.content || '');
  const it = [...byTask.values()].find((x) => user.includes(x.task));
  if (!it) return 'ok';
  if (sys.startsWith('You edit code. Reply only')) return `utils.js\n<<<<<<< SEARCH\n${it.edit.search}\n=======\n${it.edit.replace}\n>>>>>>> REPLACE\n`;
  return `\`\`\`js\n${it.source.replace(it.edit.search, it.edit.replace)}\`\`\``;
};
const brain = await openBrain(spec, { respond: fakeAnswer, tokenDelayMs: 2 });

async function test(code, it) {
  const r = await runSandboxed(harness(String(code).replace(/^export\s+/gm, ''), it.fn, it.tests), { timeoutMs: 3000 });
  const m = /__pass=(\d+)/.exec(String(r.output || ''));
  return m ? Number(m[1]) / it.tests.length : 0;
}

async function run(it, mode) {
  const t0 = Date.now();
  const r = await brain.chat([{ role: 'system', content: mode === 'diff' ? SYSTEM_DIFF : SYSTEM_WHOLE }, { role: 'user', content: prompt(it) }], {
    maxTokens: mode === 'diff' ? 600 : 1400, temperature: 0, cacheKey: `fastcode:${it.id}`, onToken: () => {}
  });
  const ms = Date.now() - t0;
  const text = String(r.text || '');
  let code = '';
  let merged = null;
  if (mode === 'diff') {
    const { blocks } = parseBlocks(text);
    const out = applyBlocks({ 'utils.js': it.source }, blocks.map((b) => ({ ...b, path: b.path || 'utils.js' })));
    merged = out.results.map((x) => (x.ok ? x.how : `failed: ${x.error}`));
    code = out.files['utils.js'] || '';
  } else code = firstCode(text) || '';
  const score = code ? await test(code, it) : 0;
  return { id: it.id, mode, ms, tokens: r.completionTokens || Math.round(text.length / 3.5), tps: r.tps ?? null, score, merged };
}

const rows = [];
for (const it of items) {
  for (const mode of ['whole', 'diff']) {
    const row = await run(it, mode);
    rows.push(row);
    console.log(JSON.stringify(row));
  }
}
const total = (mode, k) => rows.filter((r) => r.mode === mode).reduce((a, r) => a + (r[k] || 0), 0);
const n = items.length || 1;
const summary = {
  brain: spec, items: items.length,
  before: { ms: total('whole', 'ms'), tokens: total('whole', 'tokens'), score: Math.round((total('whole', 'score') / n) * 100) / 100 },
  after: { ms: total('diff', 'ms'), tokens: total('diff', 'tokens'), score: Math.round((total('diff', 'score') / n) * 100) / 100 },
  date: new Date().toISOString()
};
// tokens per second of each mode: the median of the turns that reported it, else tokens over time
const tpsOf = (mode) => {
  const list = rows.filter((r) => r.mode === mode && Number.isFinite(r.tps) && r.tps > 0).map((r) => r.tps).sort((a, b) => a - b);
  if (list.length) return list[Math.floor(list.length / 2)];
  const ms = total(mode, 'ms');
  return ms ? Math.round((total(mode, 'tokens') / (ms / 1000)) * 10) / 10 : null;
};
summary.before.tps = tpsOf('whole');
summary.after.tps = tpsOf('diff');
summary.speedup = summary.after.ms ? Math.round((summary.before.ms / summary.after.ms) * 100) / 100 : null;
summary.tokensSaved = summary.before.tokens - summary.after.tokens;
console.log(JSON.stringify(summary, null, 1));
if (arg('out')) fs.writeFileSync(arg('out'), JSON.stringify({ summary, rows }, null, 1) + '\n');
await brain.close?.();

// Smoke stage "fastcode": fast code writing in the PACKAGED app (src/fastcode).
//   apply        fastcode.apply merges search and replace edits without a model: an exact edit, one whose search
//                lines differ only in indentation (a tab for four spaces), SEARCH/REPLACE text blocks as a model writes them, and a search
//                that is not in the file (refused with a reason, the file unchanged)
//   speculative  for every model family of the catalog that has a draft model (src/brain/catalog DRAFTS), a
//                big model of that family with its draft installed gets -md <draft> --draft-max in its
//                llama-server command line, a model of the same arch with another tokenizer (DeepSeek Coder on
//                llama) never gets that draft, and without a draft an edit gets n-gram lookup (--spec-type
//                ngram-simple); checked with the packaged modules
//   fim          ghost text: when this PC has the llama.cpp server and a small coder model, fastcode.fim answers
//                a completion; otherwise it says why (reported, not a failure: nothing is downloaded for it)
//   eval         eval/fastcode.mjs (from the checkout) runs two edit tasks before and after on the tiny real model
//                (or the scripted brain without --gguf) and reports tokens per second for both modes
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { tools, runChild, appFile } from '../lib/stage.mjs';

const SOURCE = [
  'export function total(items) {',
  '  let sum = 0;',
  '  for (const it of items) sum += it.price;',
  '  return sum;',
  '}',
  '',
  'export function label(name) {',
  "    return 'Item: ' + name;",
  '}',
  ''
].join('\n');

const BLOCKS = [
  'utils.js',
  '<<<<<<< SEARCH',
  'export function total(items) {',
  '  let sum = 0;',
  '=======',
  'export function total(items, tax = 0) {',
  '  let sum = 0;',
  '>>>>>>> REPLACE',
  ''
].join('\n');

const SPEC = `
import { DRAFTS } from ${JSON.stringify('$CATALOG_FAMILIES')};
import { loadCatalog, catalogModel } from ${JSON.stringify('$CATALOG')};
import { speedConfig, codeServerArgs, archOf } from ${JSON.stringify('$FLAGS')};
const cat = loadCatalog();
const models = Array.isArray(cat.models) ? cat.models : Object.values(cat.models || {});
const out = { families: [], ngram: null };
for (const [type, drafts] of Object.entries(DRAFTS)) {
  const draft = drafts.map((id) => catalogModel(id, cat)).find(Boolean);
  if (!draft) { out.families.push({ type, draft: null, why: 'no draft model in the catalog' }); continue; }
  const vd = Number(draft.arch?.vocab) || 0;
  const fits = (m) => !vd || !m.arch?.vocab || Math.abs(m.arch.vocab - vd) <= 128;
  const bigs = models.filter((m) => archOf(m) === type && m.id !== draft.id && Number(m.params) >= Number(draft.params) * 4).sort((a, b) => a.params - b.params);
  const installed = [{ id: draft.id, path: '/models/' + draft.id + '.gguf', params: draft.params, vocab: draft.arch?.vocab }];
  const argsFor = (m) => codeServerArgs({ model: '/models/' + m.id + '.gguf', port: 8080, ctx: 8192 }, speedConfig({ task: 'edit', model: { id: m.id, params: m.params, family: m.family, arch: m.arch }, installed, freeRam: 16e9, draftBytes: 6e8 })).join(' ');
  const big = bigs.find(fits);
  const other = bigs.find((m) => !fits(m));
  out.families.push({ type, draft: draft.id, big: big ? big.id : null, args: big ? argsFor(big) : null, ...(other ? { otherTokenizer: other.id, otherArgs: argsFor(other) } : {}) });
}
const lone = models.find((m) => archOf(m) === 'qwen2') || models[0];
const sp = speedConfig({ task: 'edit', model: { id: lone.id, params: lone.params, arch: lone.arch }, installed: [], freeRam: 16e9, draftBytes: 6e8 });
out.ngram = { model: lone.id, args: codeServerArgs({ model: '/models/x.gguf', port: 8080 }, sp).join(' ') };
console.log(JSON.stringify(out));
`;

function runEval(ctx, args, env, ms = 20 * 60_000) {
  return new Promise((resolve) => {
    const child = spawn(ctx.node || process.execPath, [path.join(ctx.repo, 'eval', 'fastcode.mjs'), ...args], { cwd: ctx.repo, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, ms);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(err.message) }); });
  });
}

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const log = ctx.log || (() => {});
  const detail = {};
  const bad = [];

  /* ---------- apply ---------- */
  const exact = await cmd('fastcode.apply', { source: SOURCE, edits: [{ search: '  for (const it of items) sum += it.price;', replace: '  for (const it of items) sum += it.price * it.qty;' }] });
  const indent = await cmd('fastcode.apply', { source: SOURCE, edits: [{ search: "\treturn 'Item: ' + name;", replace: '\treturn `Item: ${name}`;' }] });
  const blocks = await cmd('fastcode.apply', { source: SOURCE, text: BLOCKS });
  const missing = await cmd('fastcode.apply', { source: SOURCE, edits: [{ search: 'function nowhere() {}', replace: 'x' }] });
  detail.apply = { exact: exact.results, indent: indent.results, blocks: blocks.results, missing: missing.results };
  if (!exact.results[0]?.ok || exact.results[0].how !== 'exact' || !exact.text.includes('it.price * it.qty') || exact.text.split('\n').length !== SOURCE.split('\n').length) bad.push(`exact edit: ${JSON.stringify(exact.results)}`);
  // the search used a tab where the file has four spaces: merged with the file's own indentation
  if (!indent.results[0]?.ok || indent.results[0].how !== 'indent' || !indent.text.includes('\n    return `Item: ${name}`;\n') || indent.text.includes("'Item: ' + name")) bad.push(`indented edit: ${JSON.stringify(indent.results)}`);
  if (!blocks.results[0]?.ok || !blocks.text.startsWith('export function total(items, tax = 0) {')) bad.push(`SEARCH/REPLACE blocks: ${JSON.stringify(blocks.results)}`);
  if (missing.results[0]?.ok !== false || !missing.results[0]?.error || missing.text !== SOURCE) bad.push(`a search that is not in the file: ${JSON.stringify(missing.results)}`);

  /* ---------- speculative decoding flags ---------- */
  const code = SPEC.replace('$CATALOG_FAMILIES', appFile(ctx, 'src/brain/catalog/families.js')).replace('$CATALOG', appFile(ctx, 'src/brain/catalog/index.js')).replace('$FLAGS', appFile(ctx, 'src/fastcode/flags.js'));
  const spec = await runChild(ctx, { name: 'fastcode-flags', code, timeoutMs: 60000 });
  if (!spec.json) fail(`the flags check did not run: ${String(spec.stderr).slice(0, 300)}`);
  detail.speculative = spec.json;
  const withDraft = spec.json.families.filter((f) => f.args);
  if (!withDraft.length) bad.push('no catalog family has a draft model and a big model to use it');
  for (const f of withDraft) if (!f.args.includes(`-md /models/${f.draft}.gguf`) || !/--draft-max \d+/.test(f.args) || /--spec-type/.test(f.args)) bad.push(`${f.type}: ${f.big} with its draft ${f.draft} runs without the draft flags: ${f.args}`);
  for (const f of spec.json.families.filter((x) => x.otherArgs)) if (/-md /.test(f.otherArgs)) bad.push(`${f.otherTokenizer} (another tokenizer) was given the ${f.draft} draft: ${f.otherArgs}`);
  if (!/--spec-type ngram-simple/.test(spec.json.ngram?.args || '') || /-md /.test(spec.json.ngram?.args || '')) bad.push(`an edit without a draft model has no n-gram lookup: ${spec.json.ngram?.args}`);
  const st = await cmd('fastcode.status');
  detail.plan = { model: st.plan?.model || null, code: st.plan?.code || null, fimModel: st.plan?.fimModel || null, parallel: st.parallel };

  /* ---------- ghost text through /infill ---------- */
  if (st.fim?.available) {
    const f = await cmd('fastcode.fim', { prefix: 'function add(a, b) {\n  return ', suffix: '\n}\n', maxTokens: 24 }, 300000);
    detail.fim = { available: true, text: f.text, ms: f.ms, reason: f.reason || null };
    if (!String(f.text || '').trim()) bad.push(`the FIM endpoint gave no completion (${f.reason || 'empty'})`);
  } else {
    const f = await cmd('fastcode.fim', { prefix: 'function add(a, b) {\n  return ', suffix: '\n}\n' });
    detail.fim = { available: false, reason: st.fim?.reason || f.reason || null, answer: f };
    if (f.text || !f.reason) bad.push(`without a FIM runtime fastcode.fim must answer empty with a reason: ${JSON.stringify(f)}`);
  }

  /* ---------- eval/fastcode.mjs ---------- */
  const outFile = path.join(ctx.out, 'fastcode-eval.json');
  const brain = ctx.gguf ? `gguf:${ctx.gguf},ctx=4096` : 'fake';
  const t0 = Date.now();
  const ev = await runEval(ctx, ['--brain', brain, '--only', 's01,s02', '--out', outFile], ctx.home ? { HIVEDESK_HOME: ctx.home } : {});
  fs.writeFileSync(path.join(ctx.out, 'fastcode-eval.log'), `${ev.stdout}\n--- stderr ---\n${ev.stderr}`);
  let report = null;
  try { report = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { report = null; }
  const s = report?.summary;
  detail.eval = { brain: ctx.gguf ? 'gguf' : 'fake', seconds: Math.round((Date.now() - t0) / 1000), code: ev.code, summary: s || null, rows: (report?.rows || []).map((r) => ({ id: r.id, mode: r.mode, tokens: r.tokens, tps: r.tps, score: r.score })), stderr: ev.code ? String(ev.stderr).slice(-400) : undefined };
  if (ev.code !== 0 || !s) bad.push(`eval/fastcode.mjs failed (exit ${ev.code}): ${String(ev.stderr).split('\n').filter(Boolean).slice(-2).join(' ')}`);
  else {
    if (s.items !== 2 || (report.rows || []).length !== 4) bad.push(`the eval ran ${s.items} items and ${report.rows?.length} rows (2 and 4 expected)`);
    if (!(s.before?.tps > 0) || !(s.after?.tps > 0)) bad.push(`the eval did not report tokens per second (before ${s.before?.tps}, after ${s.after?.tps})`);
    if (!(s.before?.tokens > 0) || !(s.after?.tokens > 0)) bad.push('the eval counted no tokens');
  }

  if (bad.length) fail(`${bad.length} fast code checks failed: ${bad.join(' | ')}`, detail);
  log(`apply ok (exact, indent, blocks, refused), draft flags for ${withDraft.length} families, fim ${detail.fim.available ? 'answered' : `not available (${detail.fim.reason})`}, eval ${s.before.tps} and ${s.after.tps} tokens/s`);
  return { ok: true, detail };
}

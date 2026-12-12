// Smoke stage "hfdownload": giant model downloads (src/brain/hf) of the PACKAGED app, run with its bundled Node.js.
// A model split in three GGUF parts (random bytes, 5.8 MB in all) is served by this driver on 127.0.0.1 with HTTP
// Range pieces, slowly, so a pause lands in the middle. The app's own download queue (createDownloads) fetches it
// from https://huggingface.co/... addresses that a fetch wrapper sends to the local server (the app's rule that
// only huggingface.co files are downloaded stays on). It checks:
//   1. the parts come down in parallel Range pieces (more than one request at a time);
//   2. a pause in the middle stops the job with some bytes kept on disk (.part and .part.json);
//   3. a NEW process (an app restart) finds the job paused in its saved list, resumes it, and finishes all three
//      parts without fetching again what was kept (bytes served stay close to the file size);
//   4. every finished part has the SHA-256 this driver computed, and no .part file is left;
//   5. a part whose bytes do not match its SHA-256 ends in a checksum error and is deleted;
//   6. too little free disk stops a job before it starts, with no_disk.
// Then, when the network allows, models.hf.variants of the engine reads a real Hugging Face repository (the tiny
// model CI already uses) and must list its quantizations with their SHA-256 and size; offline this part is
// reported as not checked, nothing else is skipped.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { tools, appFile, runChild } from '../lib/stage.mjs';

const REPO = 'smoke-owner/Smoke-Giant-GGUF';
const BASE = 'Smoke-Giant-Q4_K_M';
const SIZES = [2_500_000, 2_000_000, 1_300_000];
const CHUNK = 256 * 1024;
const RATE = 600 * 1024; // bytes per second per connection

const CHILD = `
const [dlUrl, modelsDir, stateFile, port, variantJson, mode, freeArg] = process.argv.slice(2);
const { createDownloads } = await import(dlUrl);
const variant = JSON.parse(variantJson);
const say = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
const fetchImpl = (url, opts) => fetch(String(url).replace('https://huggingface.co/', 'http://127.0.0.1:' + port + '/'), opts);
let last = null;
const dl = createDownloads({ modelsDir, stateFile, fetchImpl, chunk: ${CHUNK}, segments: 4, retryDelayMs: 200,
  freeBytes: freeArg ? () => Number(freeArg) : undefined, onEvent: (job) => { last = job; say({ ev: job.state, received: job.received, total: job.total, part: job.part }); } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(50); } return null; };
const out = {};
if (mode === 'pause') {
  const j = dl.add('${REPO}', variant);
  out.id = j.id;
  await until(() => last && last.received >= last.total * 0.3, 60000);
  out.before = last;
  dl.pause(j.id);
  await until(() => dl.get(j.id)?.state === 'paused', 30000);
  out.job = dl.get(j.id);
} else if (mode === 'resume') {
  out.restored = dl.list();
  const j = out.restored.find((x) => x.repo === '${REPO}');
  if (j) {
    dl.resume(j.id);
    await until(() => ['done', 'error'].includes(dl.get(j.id)?.state), 120000);
    out.job = dl.get(j.id);
  }
} else {
  const j = dl.add('${REPO}', variant);
  await until(() => ['done', 'error'].includes(dl.get(j.id)?.state), 60000);
  out.job = dl.get(j.id);
}
say({ result: out });
`;

/** A Range capable, throttled file server; counts bytes and requests in flight. */
function serve(files) {
  const stats = { requests: 0, bytes: 0, maxConcurrent: 0, now: 0, ranges: 0, plain: 0 };
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).split('/').pop();
    const data = files.get(name);
    if (!data) { res.writeHead(404); res.end(); return; }
    stats.requests++;
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
    let start = 0;
    let end = data.length - 1;
    if (m) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), data.length - 1) : end; stats.ranges++; } else stats.plain++;
    res.writeHead(m ? 206 : 200, { 'content-length': end - start + 1, ...(m ? { 'content-range': `bytes ${start}-${end}/${data.length}` } : {}), 'accept-ranges': 'bytes', 'content-type': 'application/octet-stream' });
    stats.now++;
    stats.maxConcurrent = Math.max(stats.maxConcurrent, stats.now);
    let pos = start;
    let open = true;
    const finish = () => { if (open) { open = false; stats.now--; } };
    const slice = 16 * 1024;
    const step = () => {
      if (!open) return;
      if (res.destroyed || pos > end) { finish(); if (!res.destroyed) res.end(); return; }
      const next = Math.min(end + 1, pos + slice);
      stats.bytes += next - pos;
      res.write(data.subarray(pos, next));
      pos = next;
      setTimeout(step, Math.round((slice / RATE) * 1000));
    };
    res.on('close', finish);
    step();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, stats })));
}

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

export default async function stage(ctx) {
  const { fail, cmd } = tools(ctx);
  const detail = {};
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-smoke-hf-'));
  const files = new Map();
  const parts = SIZES.map((n, i) => {
    const bytes = crypto.randomBytes(n);
    bytes.write('GGUF', 0, 'latin1');
    const file = `${BASE}-0000${i + 1}-of-0000${SIZES.length}.gguf`;
    files.set(file, bytes);
    return { file, bytes: n, sha256: sha(bytes), url: `https://huggingface.co/${REPO}/resolve/main/${file}` };
  });
  const total = SIZES.reduce((a, b) => a + b, 0);
  const variant = { id: BASE, name: BASE, quant: 'Q4_K_M', parts: parts.length, bytes: total, complete: true, verified: true, files: parts };
  const bad = { file: 'Smoke-Bad-Q8_0.gguf', bytes: 300_000, data: crypto.randomBytes(300_000) };
  files.set(bad.file, bad.data);
  const { server, port, stats } = await serve(files);
  const modelsDir = path.join(work, 'models');
  const stateFile = path.join(modelsDir, 'hf', 'jobs.json');
  const dl = appFile(ctx, 'src/brain/hf/download.js');
  const run = (name, mode, v = variant, free = '') => runChild(ctx, { name, code: CHILD, args: [dl, modelsDir, stateFile, port, JSON.stringify(v), mode, free], timeoutMs: 240000 });
  const result = (r) => r.stdout.trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).find((x) => x.result)?.result || null;
  const dir = path.join(modelsDir, 'hf', REPO.replace('/', '__'));
  try {
    /* 1 and 2: start, pause in the middle */
    const a = await run('hf-pause', 'pause');
    const ra = result(a);
    if (!ra?.job) fail(`the download did not start or pause (exit ${a.code})`, { stderr: a.stderr.slice(-1200), stdout: a.stdout.slice(-800) });
    detail.pause = { state: ra.job.state, received: ra.job.received, total: ra.job.total, part: ra.job.part, servedSoFar: stats.bytes, parallel: stats.maxConcurrent };
    if (ra.job.state !== 'paused') fail(`after pause the job is ${ra.job.state}`, detail.pause);
    if (!(ra.job.received > 0 && ra.job.received < total)) fail(`the paused job kept ${ra.job.received} of ${total} bytes`, detail.pause);
    if (stats.maxConcurrent < 2) fail(`the parts did not come down in parallel pieces (at most ${stats.maxConcurrent} request at a time)`, detail.pause);
    if (stats.plain) fail(`${stats.plain} requests asked for a whole file instead of a piece`, detail.pause);
    const kept = fs.readdirSync(dir).filter((n) => /\.part(\.json)?$/.test(n));
    detail.pause.keptOnDisk = kept;
    if (!kept.some((n) => n.endsWith('.part.json'))) fail('no .part.json was kept on disk at the pause', { files: fs.readdirSync(dir) });
    if (!fs.existsSync(stateFile)) fail('the job list was not saved for the next start');
    const servedAtPause = stats.bytes;

    /* 3 and 4: a new process resumes it */
    const b = await run('hf-resume', 'resume');
    const rb = result(b);
    if (!rb) fail(`the resume process failed (exit ${b.code})`, { stderr: b.stderr.slice(-1200) });
    const restored = (rb.restored || []).find((j) => j.repo === REPO);
    detail.restart = { restoredState: restored?.state || null, restoredReceived: restored?.received ?? null };
    if (!restored || restored.state !== 'paused' || !(restored.received > 0)) fail('after a restart the job did not come back paused with its bytes', { restored: rb.restored });
    detail.resume = { state: rb.job?.state, error: rb.job?.error || null, served: stats.bytes, servedAfterPause: stats.bytes - servedAtPause, total, requests: stats.requests };
    if (rb.job?.state !== 'done') fail(`the resumed download ended ${rb.job?.state}: ${rb.job?.error?.message || ''}`, detail.resume);
    // what was kept is not fetched again: at most the pieces in flight at the pause (4 segments) come twice
    const slack = 4 * CHUNK + 64 * 1024;
    if (stats.bytes > total + slack) fail(`the resume fetched ${stats.bytes} bytes for a ${total} byte model (kept pieces were downloaded again)`, detail.resume);
    for (const p of parts) {
      const f = path.join(dir, p.file);
      if (!fs.existsSync(f)) fail(`${p.file} is missing after the download`);
      const got = sha(fs.readFileSync(f));
      if (got !== p.sha256) fail(`${p.file} does not match its SHA-256`, { want: p.sha256, got });
    }
    const left = fs.readdirSync(dir).filter((n) => /\.part/.test(n));
    if (left.length) fail(`pieces were left after the download: ${left.join(', ')}`);
    if (!String(rb.job.path || '').endsWith(parts[0].file)) fail('the finished job does not point at the first part (llama.cpp loads the first part)', { path: rb.job.path });
    detail.verified = parts.map((p) => `${p.file} ${p.sha256.slice(0, 12)}`);

    /* 5: a corrupt file */
    const wrong = { id: 'Smoke-Bad-Q8_0', name: 'Smoke-Bad-Q8_0', quant: 'Q8_0', complete: true, files: [{ file: bad.file, bytes: bad.bytes, sha256: '0'.repeat(64), url: `https://huggingface.co/${REPO}/resolve/main/${bad.file}` }] };
    const c = await run('hf-corrupt', 'once', wrong);
    const rc = result(c);
    detail.corrupt = { state: rc?.job?.state, code: rc?.job?.error?.code || null };
    if (rc?.job?.state !== 'error' || rc.job.error?.code !== 'checksum') fail('a file that does not match its SHA-256 was not refused with a checksum error', detail.corrupt);
    if (fs.existsSync(path.join(dir, bad.file)) || fs.existsSync(path.join(dir, `${bad.file}.part`))) fail('the corrupt file was kept on disk');

    /* 6: no disk */
    const d = await run('hf-nodisk', 'once', { ...wrong, id: 'Smoke-Disk', files: [{ ...wrong.files[0], sha256: sha(bad.data) }] }, '1000');
    const rd = result(d);
    detail.noDisk = { state: rd?.job?.state, code: rd?.job?.error?.code || null };
    if (rd?.job?.state !== 'error' || rd.job.error?.code !== 'no_disk') fail('a download bigger than the free disk was not stopped with no_disk', detail.noDisk);
  } finally {
    server.close();
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* temp folder */ }
  }

  /* the real Hugging Face listing, when the network allows */
  try {
    const v = await cmd('models.hf.variants', { repo: 'Qwen/Qwen2.5-0.5B-Instruct-GGUF' }, 60000);
    const q4 = (v.variants || []).find((x) => /q4_k_m/i.test(x.id));
    detail.huggingFace = { variants: (v.variants || []).length, q4: q4 ? { bytes: q4.bytes, verified: q4.verified, parts: q4.parts, fitsDisk: q4.fitsDisk, plan: q4.plan ? { verdict: q4.plan.verdict, tps: q4.plan.predictedTps ?? q4.plan.tps } : null } : null };
    if (!q4 || !q4.verified || !(q4.bytes > 1e8)) fail('models.hf.variants did not list the Q4_K_M file with its SHA-256 and size', detail.huggingFace);
  } catch (err) {
    const offline = /fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|network|offline|429|rate/i.test(`${err.code || ''} ${err.message}`);
    if (!offline) throw err;
    detail.huggingFace = { checked: false, reason: `no answer from huggingface.co: ${err.message.slice(0, 160)}` };
  }
  ctx.log(`3 parts paused at ${detail.pause.received} of ${total} bytes, resumed after a restart, ${detail.resume.served} bytes served, SHA-256 checked; Hugging Face listing: ${detail.huggingFace.checked === false ? 'not checked (Hugging Face offline or rate limited)' : `${detail.huggingFace.variants} variants`}`);
  return { ok: true, detail };
}
